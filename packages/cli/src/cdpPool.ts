import { openCdpSession, type CdpSessionAdapter } from './cdp.js';

export const DEFAULT_WARM_IDLE_TTL_MS = 120_000;
export const DEFAULT_MAX_WARM_SESSIONS = 4;
const LIVENESS_TIMEOUT_MS = 3_000;

export interface WarmSessionOptions {
  url: string;
  width: number;
  height: number;
  perfDpr?: number;
  chromePath?: string;
  /** When false, opens an unpooled session that closes on release() (default: true). */
  reuse?: boolean;
  /** Idle TTL in ms before an unused pooled session is evicted and closed (default: 120_000). */
  idleTtlMs?: number;
  /** Maximum number of warm sessions kept in the pool (default: STAGEBLOCK_CDP_POOL_MAX or 4). */
  maxSessions?: number;
  /** Injectable CDP opener for tests; defaults to `openCdpSession`. */
  openSessionImpl?: typeof openCdpSession;
}

export interface WarmSessionLease {
  session: CdpSessionAdapter;
  reused: boolean;
  key: string;
  release: () => Promise<void>;
}

interface PooledEntry {
  key: string;
  session: CdpSessionAdapter;
  inUse: boolean;
  idleTimer: NodeJS.Timeout | null;
  idleTtlMs: number;
  lastUsedAt: number;
  waiters: Array<() => void>;
  closed: boolean;
}

interface InFlightOpen {
  promise: Promise<void>;
  resolve: () => void;
  canceled: boolean;
}

const pool = new Map<string, PooledEntry>();
const inFlightOpens = new Map<string, InFlightOpen>();
let cleanupHooksRegistered = false;

export function buildWarmSessionKey(opts: {
  url: string;
  width: number;
  height: number;
  perfDpr?: number;
  chromePath?: string;
}): string {
  const dpr = Math.max(1, Math.min(3, opts.perfDpr ?? 2));
  const chrome = opts.chromePath ? opts.chromePath.trim() : '';
  return `${opts.url}|${opts.width}x${opts.height}|dpr=${dpr}|chrome=${chrome}`;
}

function clearIdleTimer(entry: PooledEntry): void {
  if (entry.idleTimer !== null) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
}

function scheduleIdleEviction(entry: PooledEntry): void {
  clearIdleTimer(entry);
  if (entry.closed || entry.inUse) return;
  const ttl = Math.max(10, entry.idleTtlMs);
  const timer = setTimeout(() => {
    entry.idleTimer = null;
    if (!entry.inUse && !entry.closed && pool.get(entry.key) === entry) {
      pool.delete(entry.key);
      entry.closed = true;
      void entry.session.close().catch(() => {});
    }
  }, ttl);
  timer.unref();
  entry.idleTimer = timer;
}

function wakeAllWaiters(entry: PooledEntry): void {
  while (entry.waiters.length > 0) {
    const wake = entry.waiters.shift();
    if (wake) wake();
  }
}

async function isSessionAlive(session: CdpSessionAdapter): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const evalPromise = session.evaluate<unknown>('1');
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('CDP liveness probe timed out')), LIVENESS_TIMEOUT_MS);
      timer.unref();
    });
    const res = await Promise.race([evalPromise, timeoutPromise]);
    return res === 1;
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function registerCleanupHooksOnce(): void {
  if (cleanupHooksRegistered) return;
  cleanupHooksRegistered = true;

  const handleSignal = (signal: NodeJS.Signals): void => {
    void closeAllWarmSessions().finally(() => {
      if (process.listenerCount(signal) === 0) {
        process.kill(process.pid, signal);
      }
    });
  };

  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
  process.once('beforeExit', () => {
    if (pool.size > 0) {
      void closeAllWarmSessions();
    }
  });
}

function createLease(entry: PooledEntry, reused: boolean): WarmSessionLease {
  let released = false;
  return {
    session: entry.session,
    reused,
    key: entry.key,
    release: async () => {
      if (released) return;
      released = true;

      if (entry.closed || pool.get(entry.key) !== entry) {
        entry.inUse = false;
        clearIdleTimer(entry);
        wakeAllWaiters(entry);
        if (!entry.closed) {
          entry.closed = true;
          await entry.session.close().catch(() => {});
        }
        return;
      }

      entry.lastUsedAt = Date.now();
      const nextWaiter = entry.waiters.shift();
      if (nextWaiter) {
        // Keep entry.inUse = false briefly so waiter can re-verify liveness cleanly
        entry.inUse = false;
        nextWaiter();
      } else {
        entry.inUse = false;
        scheduleIdleEviction(entry);
      }
    },
  };
}

/**
 * Acquires a persistent warm CDP browser session keyed by `(url, width, height, perfDpr)`.
 * Verifies liveness via `session.evaluate('1')` before returning a cached entry; dead sessions
 * are evicted and reopened transparently. Concurrent cold opens for the same key are serialized
 * so only a single browser instance is launched per key.
 */
export async function acquireWarmSession(opts: WarmSessionOptions): Promise<WarmSessionLease> {
  const perfDpr = Math.max(1, Math.min(3, opts.perfDpr ?? 2));
  const reuse = opts.reuse !== false;
  const idleTtlMs = opts.idleTtlMs ?? DEFAULT_WARM_IDLE_TTL_MS;
  const envMaxRaw = process.env.STAGEBLOCK_CDP_POOL_MAX?.trim();
  const envMaxParsed = envMaxRaw ? Number(envMaxRaw) : NaN;
  const rawMaxSessions =
    opts.maxSessions !== undefined
      ? opts.maxSessions
      : Number.isFinite(envMaxParsed) && envMaxParsed > 0
        ? envMaxParsed
        : DEFAULT_MAX_WARM_SESSIONS;
  const maxSessions = Math.max(1, Math.floor(rawMaxSessions));
  const openImpl = opts.openSessionImpl ?? openCdpSession;
  const key = buildWarmSessionKey({
    url: opts.url,
    width: opts.width,
    height: opts.height,
    perfDpr,
    chromePath: opts.chromePath,
  });

  if (!reuse) {
    const session = await openImpl(opts.url, opts.width, opts.height, opts.chromePath, perfDpr);
    let released = false;
    return {
      session,
      reused: false,
      key,
      release: async () => {
        if (released) return;
        released = true;
        await session.close();
      },
    };
  }

  registerCleanupHooksOnce();

  while (true) {
    const existing = pool.get(key);
    if (existing) {
      if (existing.inUse) {
        await new Promise<void>((resolve) => {
          existing.waiters.push(resolve);
        });
        continue;
      }

      // Claim entry before awaiting liveness probe so concurrent callers queue cleanly
      clearIdleTimer(existing);
      existing.inUse = true;
      existing.idleTtlMs = idleTtlMs;

      const alive = await isSessionAlive(existing.session);
      if (alive && !existing.closed && pool.get(key) === existing) {
        // Clear previous invocation error buffers so each reuse reports fresh errors
        existing.session.consoleErrors.length = 0;
        existing.session.pageErrors.length = 0;
        existing.lastUsedAt = Date.now();
        return createLease(existing, true);
      }

      // Evict dead session and transparently reopen
      if (pool.get(key) === existing) {
        pool.delete(key);
      }
      existing.closed = true;
      existing.inUse = false;
      wakeAllWaiters(existing);
      await existing.session.close().catch(() => {});
      continue;
    }

    // Serialize concurrent cold opens for the same key so duplicate Chrome instances never spawn
    const pendingOpen = inFlightOpens.get(key);
    if (pendingOpen) {
      await pendingOpen.promise;
      continue;
    }

    let resolveOpen!: () => void;
    const openPromise = new Promise<void>((resolve) => {
      resolveOpen = resolve;
    });
    const slot: InFlightOpen = {
      promise: openPromise,
      resolve: resolveOpen,
      canceled: false,
    };
    inFlightOpens.set(key, slot);

    try {
      const session = await openImpl(opts.url, opts.width, opts.height, opts.chromePath, perfDpr);
      const entry: PooledEntry = {
        key,
        session,
        inUse: true,
        idleTimer: null,
        idleTtlMs,
        lastUsedAt: Date.now(),
        waiters: [],
        closed: false,
      };
      if (!slot.canceled) {
        const superseded = pool.get(key);
        if (superseded && superseded !== entry && !superseded.inUse && !superseded.closed) {
          clearIdleTimer(superseded);
          superseded.closed = true;
          wakeAllWaiters(superseded);
          void superseded.session.close().catch(() => {});
        }
        while (pool.size >= maxSessions) {
          let oldestIdle: PooledEntry | null = null;
          for (const candidate of pool.values()) {
            if (candidate.inUse || candidate.closed || candidate.key === key) continue;
            if (!oldestIdle || candidate.lastUsedAt < oldestIdle.lastUsedAt) {
              oldestIdle = candidate;
            }
          }
          if (!oldestIdle) break;
          pool.delete(oldestIdle.key);
          clearIdleTimer(oldestIdle);
          oldestIdle.closed = true;
          wakeAllWaiters(oldestIdle);
          void oldestIdle.session.close().catch(() => {});
        }
        pool.set(key, entry);
      }
      return createLease(entry, false);
    } finally {
      if (inFlightOpens.get(key) === slot) {
        inFlightOpens.delete(key);
      }
      slot.resolve();
    }
  }
}

/**
 * Returns the number of currently tracked warm CDP sessions in the pool.
 */
export function getWarmSessionCount(): number {
  return pool.size;
}

/**
 * Evicts and closes a single warm CDP session by key if present.
 */
export async function evictWarmSession(key: string): Promise<boolean> {
  const pending = inFlightOpens.get(key);
  if (pending) {
    pending.canceled = true;
  }
  const entry = pool.get(key);
  if (!entry) return Boolean(pending);
  pool.delete(key);
  clearIdleTimer(entry);
  entry.closed = true;
  entry.inUse = false;
  wakeAllWaiters(entry);
  await entry.session.close().catch(() => {});
  return true;
}

/**
 * Deterministically closes all warm CDP sessions in the pool (for MCP shutdown, signals, and tests).
 */
export async function closeAllWarmSessions(): Promise<void> {
  for (const pending of inFlightOpens.values()) {
    pending.canceled = true;
  }
  const entries = Array.from(pool.values());
  pool.clear();
  for (const entry of entries) {
    clearIdleTimer(entry);
    entry.closed = true;
    entry.inUse = false;
    wakeAllWaiters(entry);
  }
  await Promise.allSettled(entries.map((entry) => entry.session.close()));
}
