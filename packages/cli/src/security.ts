import fs from 'node:fs/promises';
import path from 'node:path';

export const ALLOWED_CHROME_BASENAMES: readonly string[] = [
  'chrome',
  'chrome.exe',
  'chromium',
  'chromium.exe',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  'google-chrome-beta',
  'google-chrome-canary',
  'google chrome',
  'google chrome canary',
  'msedge',
  'msedge.exe',
  'microsoft edge',
  'brave',
  'brave-browser',
  'brave.exe',
];

export const ALLOWED_FFMPEG_BASENAMES: readonly string[] = ['ffmpeg', 'ffmpeg.exe'];

/**
 * Resolves symlinks for `targetPath` even when trailing path components do not yet exist.
 * Walks upward to the nearest existing ancestor, calls `fs.realpath()`, and re-appends
 * the missing suffix so containment checks defeat symlink escapes on write/mkdir targets.
 */
export async function resolveRealpathWithMissing(targetPath: string): Promise<string> {
  let curr = path.resolve(targetPath);
  const missingTail: string[] = [];

  while (true) {
    try {
      const real = await fs.realpath(curr);
      return missingTail.length > 0 ? path.join(real, ...missingTail.reverse()) : real;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        const parent = path.dirname(curr);
        if (parent === curr) {
          return path.resolve(targetPath);
        }
        missingTail.push(path.basename(curr));
        curr = parent;
        continue;
      }
      throw err;
    }
  }
}

export interface AssertContainedPathOptions {
  /** Whether `targetPath` may resolve to `rootDir` itself (default `true`). */
  allowEqual?: boolean;
  /** Human-readable label for error messages. */
  label?: string;
}

/**
 * Ensures `targetPath` resolves strictly inside `rootDir` (or equals it when `allowEqual !== false`)
 * after resolving all existing symlinks. Returns the resolved real path.
 */
export async function assertContainedPath(
  rootDir: string,
  targetPath: string,
  opts?: AssertContainedPathOptions,
): Promise<string> {
  const realRoot = await resolveRealpathWithMissing(rootDir);
  const realTarget = await resolveRealpathWithMissing(targetPath);
  const rel = path.relative(realRoot, realTarget);
  const label = opts?.label ?? 'Path';

  if (rel === '') {
    if (opts?.allowEqual === false) {
      throw new Error(`${label} "${targetPath}" must point inside "${realRoot}", not the directory itself.`);
    }
    return realTarget;
  }

  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`${label} "${targetPath}" escapes allowed directory "${realRoot}".`);
  }

  return realTarget;
}

function normalizeHost(raw: string): string {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (host.endsWith('.')) {
    host = host.slice(0, -1);
  }
  return host;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function parseMappedIpv4(host: string): [number, number, number, number] | null {
  // Dotted form: ::ffff:127.0.0.1
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(host);
  if (dotted) return parseIpv4Octets(dotted[1]);

  // Hex form: ::ffff:7f00:1 or ::ffff:7f00:0001
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
  }

  return null;
}

export function isLoopbackHostname(raw: string): boolean {
  const host = normalizeHost(raw);
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (host.startsWith('::ffff:127.') || /^::ffff:7f[0-9a-f]{2}:/i.test(host)) return true;

  const v4 = parseIpv4Octets(host) ?? parseMappedIpv4(host);
  if (v4 && v4[0] === 127) return true;
  return false;
}

export function isLinkLocalOrMetadataHost(raw: string): boolean {
  const host = normalizeHost(raw);
  if (!host) return false;
  if (host === 'metadata.google.internal' || host === 'metadata') return true;
  if (host.startsWith('::ffff:169.254.') || /^::ffff:a9fe:/i.test(host)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;

  const v4 = parseIpv4Octets(host) ?? parseMappedIpv4(host);
  if (v4 && v4[0] === 169 && v4[1] === 254) return true;
  return false;
}

export function isPrivateOrLinkLocalHost(raw: string): boolean {
  const host = normalizeHost(raw);
  if (!host) return true;
  if (isLoopbackHostname(host) || isLinkLocalOrMetadataHost(host)) return true;
  if (host === '::' || host === '0:0:0:0:0:0:0:0') return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;

  const v4 = parseIpv4Octets(host) ?? parseMappedIpv4(host);
  if (v4) {
    const [a, b] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // 169.254.0.0/16
    if (a === 127) return true; // 127.0.0.0/8
  }

  // Conservative block on other IPv4-mapped IPv6 forms
  if (host.startsWith('::ffff:')) return true;
  return false;
}

export interface AssertSafeNavigationUrlOptions {
  allowRemote?: boolean;
  env?: NodeJS.ProcessEnv;
}

export function assertSafeNavigationUrl(
  rawUrl: string,
  opts?: AssertSafeNavigationUrlOptions,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid navigation URL "${rawUrl}". Expected a valid http:// or https:// URL.`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported navigation URL scheme "${parsed.protocol}". Only http:// and https:// URLs are allowed.`,
    );
  }

  if (isLinkLocalOrMetadataHost(parsed.hostname)) {
    throw new Error(
      `Navigation to link-local or cloud metadata host "${parsed.hostname}" is blocked.`,
    );
  }

  const allowRemote =
    opts?.allowRemote === true ||
    (opts?.env ?? process.env).STAGEBLOCK_MCP_ALLOW_REMOTE_URLS === '1';

  if (!allowRemote && !isLoopbackHostname(parsed.hostname)) {
    throw new Error(
      `MCP browser navigation is restricted to loopback URLs (localhost, 127.0.0.1, ::1). Got host "${parsed.hostname}". Set STAGEBLOCK_MCP_ALLOW_REMOTE_URLS=1 on the server to allow remote hosts.`,
    );
  }

  return parsed;
}

export interface AssertSafeRemoteUrlOptions {
  requireHttps?: boolean;
  allowLoopback?: boolean;
  allowPrivate?: boolean;
  allowedHosts?: readonly string[];
  label?: string;
}

export function assertSafeRemoteUrl(rawUrl: string, opts?: AssertSafeRemoteUrlOptions): URL {
  const label = opts?.label ?? 'URL';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label}: "${stripUrlQuery(rawUrl)}".`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Blocked ${label} with disallowed scheme "${parsed.protocol}". Only http:// and https:// are permitted.`,
    );
  }

  const host = normalizeHost(parsed.hostname);
  const loopback = isLoopbackHostname(host);

  if (opts?.requireHttps && parsed.protocol !== 'https:') {
    if (!(opts.allowLoopback && loopback && parsed.protocol === 'http:')) {
      throw new Error(`Blocked insecure ${label} "${stripUrlQuery(rawUrl)}": HTTPS is required.`);
    }
  }

  if (isLinkLocalOrMetadataHost(host)) {
    throw new Error(`Blocked ${label} targeting link-local/metadata host "${parsed.hostname}".`);
  }

  if (!opts?.allowPrivate) {
    if (loopback) {
      if (!opts?.allowLoopback) {
        throw new Error(`Blocked ${label} targeting loopback host "${parsed.hostname}".`);
      }
    } else if (isPrivateOrLinkLocalHost(host)) {
      throw new Error(`Blocked ${label} targeting private/internal host "${parsed.hostname}".`);
    }
  }

  if (opts?.allowedHosts && opts.allowedHosts.length > 0) {
    const allowed = opts.allowedHosts.some((entry) => {
      const norm = normalizeHost(entry);
      return host === norm || host.endsWith(`.${norm}`);
    });
    if (!allowed) {
      throw new Error(
        `Blocked ${label} host "${parsed.hostname}". Allowed hosts: ${opts.allowedHosts.join(', ')}.`,
      );
    }
  }

  return parsed;
}

export interface ValidateExecutablePathOptions {
  env?: NodeJS.ProcessEnv;
  label?: string;
}

export function validateExecutablePath(
  binPath: string,
  allowedBasenames: readonly string[],
  opts?: ValidateExecutablePathOptions,
): string {
  const label = opts?.label ?? 'executablePath';
  if (!binPath || /[\0\r\n]/.test(binPath)) {
    throw new Error(`Invalid ${label}: empty path or contains control characters.`);
  }

  const env = opts?.env ?? process.env;
  if (env.STAGEBLOCK_ALLOW_UNSAFE_BINARIES === '1') {
    return binPath;
  }

  const base = path.basename(binPath).toLowerCase();
  const allowedSet = new Set(allowedBasenames.map((b) => b.toLowerCase()));
  if (!allowedSet.has(base)) {
    throw new Error(
      `Disallowed ${label} binary "${path.basename(binPath)}". Expected one of: ${allowedBasenames.join(', ')}. Set STAGEBLOCK_ALLOW_UNSAFE_BINARIES=1 to override.`,
    );
  }

  return binPath;
}

export function shouldAttachEnvToken(targetUrl: string, envEndpointUrl?: string): boolean {
  let target: URL;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }

  const trimmedEnv = envEndpointUrl?.trim();
  if (trimmedEnv) {
    try {
      const configured = new URL(trimmedEnv);
      return target.origin === configured.origin;
    } catch {
      return false;
    }
  }

  return isLoopbackHostname(target.hostname);
}

export async function readResponseBufferWithLimit(
  res: Response,
  maxBytes: number,
  label = 'HTTP response',
): Promise<Buffer> {
  const contentLengthRaw = res.headers.get('content-length');
  if (contentLengthRaw) {
    const declared = Number(contentLengthRaw);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(
        `${label} Content-Length (${declared} bytes) exceeds limit of ${maxBytes} bytes.`,
      );
    }
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(
            `${label} exceeded maximum allowed size of ${maxBytes} bytes.`,
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  const arr = await res.arrayBuffer();
  if (arr.byteLength > maxBytes) {
    throw new Error(
      `${label} (${arr.byteLength} bytes) exceeds maximum allowed size of ${maxBytes} bytes.`,
    );
  }
  return Buffer.from(arr);
}

export function stripUrlQuery(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return rawUrl.split(/[?#]/, 1)[0];
  }
}
