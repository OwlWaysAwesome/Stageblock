import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  ALLOWED_CHROME_BASENAMES,
  assertSafeNavigationUrl,
  isLoopbackHostname,
  validateExecutablePath,
} from './security.js';

export interface CdpSessionAdapter {
  driver: 'playwright' | 'chrome-cdp';
  consoleErrors: string[];
  pageErrors: string[];
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  evaluate<T>(expression: string): Promise<T>;
  close(): Promise<void>;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function findChromeBinary(explicitPath?: string): Promise<string | null> {
  if (explicitPath) {
    const validated = validateExecutablePath(explicitPath, ALLOWED_CHROME_BASENAMES, {
      label: 'chromePath',
    });
    return (await fileExists(validated)) ? validated : null;
  }
  if (process.env.CHROME_PATH && (await fileExists(process.env.CHROME_PATH))) {
    return process.env.CHROME_PATH;
  }
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
        ]
      : process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
          ];

  for (const c of candidates) {
    if (await fileExists(c)) return c;
  }
  return null;
}

async function findFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 9222;
      srv.close(() => resolve(port));
    });
  });
}

function formatCdpRemoteObject(arg: Record<string, unknown>): string {
  if (typeof arg.value === 'string') return arg.value;
  if (arg.value !== undefined) return String(arg.value);
  if (typeof arg.description === 'string') return arg.description;
  return String(arg.type ?? 'unknown');
}

const MAX_CDP_HANDSHAKE_BYTES = 16 * 1024;
const MAX_CDP_FRAME_BYTES = 64 * 1024 * 1024;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Minimal zero-dependency RFC 6455 text WebSocket client for local loopback CDP
 * (`ws://127.0.0.1:<port>/devtools/page/<id>`), ensuring compatibility on Node 20+.
 */
export class LoopbackCdpSocket {
  private socket: net.Socket;
  private rxChunks: Buffer[] = [];
  private rxBytes = 0;
  private pending = new Map<
    number,
    { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  private eventListeners: Array<(method: string, params: Record<string, unknown>) => void> = [];
  private nextId = 1;
  private closed = false;

  private constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('close', () => {
      this.closed = true;
      for (const p of this.pending.values()) {
        p.reject(new Error('CDP WebSocket closed unexpectedly'));
      }
      this.pending.clear();
    });
    socket.on('error', (err) => {
      for (const p of this.pending.values()) {
        p.reject(err);
      }
      this.pending.clear();
    });
  }

  onEvent(listener: (method: string, params: Record<string, unknown>) => void): void {
    this.eventListeners.push(listener);
  }

  static async connect(wsUrl: string, timeoutMs = 10_000): Promise<LoopbackCdpSocket> {
    const parsed = new URL(wsUrl);
    if (parsed.protocol !== 'ws:') {
      throw new Error(`CDP WebSocket URL must use ws:// scheme (got "${parsed.protocol}").`);
    }
    const host = parsed.hostname || '127.0.0.1';
    if (!isLoopbackHostname(host)) {
      throw new Error(`CDP WebSocket host "${host}" must be a loopback address.`);
    }
    const port = Number(parsed.port || 80);
    const reqPath = `${parsed.pathname}${parsed.search}`;
    const key = crypto.randomBytes(16).toString('base64');
    const expectedAccept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    return await new Promise<LoopbackCdpSocket>((resolve, reject) => {
      const sock = net.createConnection({ host: host.replace(/^\[|\]$/g, ''), port });
      const headerChunks: Buffer[] = [];
      let headerBytes = 0;
      let settled = false;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.off('data', onHandshake);
        sock.off('error', onError);
        sock.off('close', onClose);
        sock.destroy();
        reject(err);
      };

      const timer = setTimeout(() => {
        fail(new Error(`CDP WebSocket handshake timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();

      const onHandshake = (chunk: Buffer) => {
        headerBytes += chunk.length;
        if (headerBytes > MAX_CDP_HANDSHAKE_BYTES) {
          fail(new Error(`CDP WebSocket handshake response exceeded ${MAX_CDP_HANDSHAKE_BYTES} bytes`));
          return;
        }
        headerChunks.push(chunk);
        const headerBuf = Buffer.concat(headerChunks, headerBytes);
        const sep = headerBuf.indexOf('\r\n\r\n');
        if (sep === -1) return;

        const headerStr = headerBuf.subarray(0, sep).toString('utf8');
        const lines = headerStr.split('\r\n');
        const statusLine = lines[0] ?? '';
        if (!/^HTTP\/1\.[01]\s+101\b/i.test(statusLine)) {
          fail(new Error(`CDP WebSocket handshake failed: ${statusLine}`));
          return;
        }
        let acceptHeader: string | undefined;
        for (let i = 1; i < lines.length; i++) {
          const colon = lines[i].indexOf(':');
          if (colon === -1) continue;
          if (lines[i].slice(0, colon).trim().toLowerCase() === 'sec-websocket-accept') {
            acceptHeader = lines[i].slice(colon + 1).trim();
            break;
          }
        }
        if (acceptHeader !== expectedAccept) {
          fail(new Error('CDP WebSocket handshake failed: invalid Sec-WebSocket-Accept header'));
          return;
        }

        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.off('data', onHandshake);
        sock.off('error', onError);
        sock.off('close', onClose);
        const client = new LoopbackCdpSocket(sock);
        const leftover = headerBuf.subarray(sep + 4);
        if (leftover.length > 0) {
          client.onData(leftover);
        }
        resolve(client);
      };

      const onError = (err: Error) => fail(err);
      const onClose = () => fail(new Error('CDP WebSocket closed before completing handshake'));
      sock.on('error', onError);
      sock.on('close', onClose);
      sock.on('data', onHandshake);
      sock.on('connect', () => {
        const req = [
          `GET ${reqPath} HTTP/1.1`,
          `Host: ${host}:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n');
        sock.write(req);
      });
    });
  }

  private sendFrame(payloadStr: string, opcode = 0x1): void {
    const payload = Buffer.from(payloadStr, 'utf8');
    const mask = crypto.randomBytes(4);
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) {
      masked[i] = payload[i] ^ mask[i & 3];
    }
    this.socket.write(Buffer.concat([header, masked]));
  }

  private fragOpcode: number | null = null;
  private fragChunks: Buffer[] = [];
  private fragBytes = 0;

  private failProtocol(err: Error): void {
    for (const [, entry] of this.pending) {
      entry.reject(err);
    }
    this.pending.clear();
    this.fragOpcode = null;
    this.fragChunks = [];
    this.fragBytes = 0;
    this.rxChunks = [];
    this.rxBytes = 0;
    this.close();
  }

  private handleTextPayload(payload: Buffer): void {
    try {
      const msg = JSON.parse(payload.toString('utf8')) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
        result?: Record<string, unknown>;
        error?: { message?: string };
      };
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`CDP error: ${msg.error.message ?? JSON.stringify(msg.error)}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
      } else if (typeof msg.method === 'string') {
        const params = msg.params ?? {};
        for (const listener of this.eventListeners) {
          listener(msg.method, params);
        }
      }
    } catch {
      // ignore malformed non-JSON frame
    }
  }

  private onData(chunk: Buffer): void {
    if (chunk.length === 0) return;
    this.rxChunks.push(chunk);
    this.rxBytes += chunk.length;
    if (this.rxBytes < 2) return;

    let buf = this.rxChunks.length === 1 ? this.rxChunks[0] : Buffer.concat(this.rxChunks, this.rxBytes);
    let cursor = 0;

    while (buf.length - cursor >= 2) {
      const b0 = buf[cursor];
      const b1 = buf[cursor + 1];
      const isFin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const isMasked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length - cursor < 4) break;
        payloadLen = buf.readUInt16BE(cursor + 2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length - cursor < 10) break;
        const bigLen = buf.readBigUInt64BE(cursor + 2);
        if (bigLen > BigInt(MAX_CDP_FRAME_BYTES)) {
          this.failProtocol(new Error(`CDP WebSocket frame exceeds ${MAX_CDP_FRAME_BYTES} bytes`));
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (!Number.isSafeInteger(payloadLen) || payloadLen > MAX_CDP_FRAME_BYTES) {
        this.failProtocol(new Error(`CDP WebSocket frame exceeds ${MAX_CDP_FRAME_BYTES} bytes`));
        return;
      }

      const maskLen = isMasked ? 4 : 0;
      const totalFrameLen = offset + maskLen + payloadLen;
      if (buf.length - cursor < totalFrameLen) break;

      const payload = Buffer.from(
        buf.subarray(cursor + offset + maskLen, cursor + totalFrameLen),
      );
      if (isMasked) {
        const mask = buf.subarray(cursor + offset, cursor + offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }
      cursor += totalFrameLen;

      // Control frames (may appear interleaved between fragmented data frames)
      if (opcode === 0x8) {
        this.rxChunks = [];
        this.rxBytes = 0;
        this.close();
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        this.sendFrame(payload.toString('utf8'), 0xa);
        continue;
      }
      if (opcode === 0xa) {
        continue;
      }

      // Data frames (text 0x1, binary 0x2, or continuation 0x0)
      if (opcode === 0x1 || opcode === 0x2) {
        if (isFin) {
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragBytes = 0;
          if (opcode === 0x1) {
            this.handleTextPayload(payload);
          }
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragBytes = payload.length;
        }
      } else if (opcode === 0x0 && this.fragOpcode !== null) {
        this.fragBytes += payload.length;
        if (this.fragBytes > MAX_CDP_FRAME_BYTES) {
          this.failProtocol(
            new Error(`CDP fragmented message exceeds ${MAX_CDP_FRAME_BYTES} bytes`),
          );
          return;
        }
        this.fragChunks.push(payload);
        if (isFin) {
          const full = Buffer.concat(this.fragChunks, this.fragBytes);
          const origOpcode = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragBytes = 0;
          if (origOpcode === 0x1) {
            this.handleTextPayload(full);
          }
        }
      }
    }

    if (cursor === buf.length) {
      this.rxChunks = [];
      this.rxBytes = 0;
    } else if (cursor > 0) {
      const remaining = Buffer.from(buf.subarray(cursor));
      this.rxChunks = [remaining];
      this.rxBytes = remaining.length;
    } else {
      this.rxChunks = [buf];
      this.rxBytes = buf.length;
    }
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(new Error('CDP WebSocket is closed'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`CDP request "${method}" timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.sendFrame(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const closeErr = new Error('CDP WebSocket closed');
    for (const [, entry] of this.pending) {
      entry.reject(closeErr);
    }
    this.pending.clear();
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
  }
}

function extractCdpEvaluateValue<T>(res: Record<string, unknown>): T {
  const exc = res.exceptionDetails as
    | { text?: string; exception?: { description?: string; value?: unknown } }
    | undefined;
  if (exc) {
    const desc =
      exc.exception?.description ??
      (typeof exc.exception?.value === 'string' ? exc.exception.value : undefined) ??
      exc.text ??
      'Runtime.evaluate threw an exception';
    throw new Error(`Browser evaluation error: ${desc}`);
  }
  return (res.result as { value?: T } | undefined)?.value as T;
}

interface PlaywrightLike {
  chromium?: {
    launch: (opts: Record<string, unknown>) => Promise<{
      newContext: (opts: Record<string, unknown>) => Promise<{
        newPage: () => Promise<{
          goto: (u: string, o?: Record<string, unknown>) => Promise<unknown>;
          evaluate: <T>(fn: string) => Promise<T>;
          on?: (event: string, listener: (...args: unknown[]) => void) => void;
        }>;
        newCDPSession: (p: unknown) => Promise<{
          send: (m: string, p?: Record<string, unknown>) => Promise<Record<string, unknown>>;
        }>;
      }>;
      close: () => Promise<void>;
    }>;
  };
}

async function openPlaywrightCdpSession(
  url: string,
  width: number,
  height: number,
  deviceScaleFactor = 1,
): Promise<CdpSessionAdapter | null> {
  assertSafeNavigationUrl(url, { allowRemote: true });
  let pw: PlaywrightLike | null = null;

  for (const modName of ['playwright', 'playwright-core']) {
    try {
      const mod = (await import(modName)) as PlaywrightLike;
      if (mod?.chromium) {
        pw = mod;
        break;
      }
    } catch {
      // not installed
    }
  }
  if (!pw?.chromium) return null;

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const browser = await pw.chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--hide-scrollbars',
    ],
  });
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
  });
  const page = await context.newPage();
  if (typeof page.on === 'function') {
    page.on('console', (msg: unknown) => {
      const m = msg as { type?: () => string; text?: () => string };
      if (typeof m.type === 'function' && m.type() === 'error') {
        consoleErrors.push(typeof m.text === 'function' ? m.text() : String(msg));
      }
    });
    page.on('pageerror', (err: unknown) => {
      pageErrors.push(err instanceof Error ? err.message : String(err));
    });
  }
  const cdp = await context.newCDPSession(page);
  await page.goto(url, { waitUntil: 'networkidle' });

  return {
    driver: 'playwright',
    consoleErrors,
    pageErrors,
    send: (method, params) => cdp.send(method, params),
    evaluate: async <T>(expression: string): Promise<T> => {
      const res = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      return extractCdpEvaluateValue<T>(res);
    },
    close: async () => {
      await browser.close();
    },
  };
}

async function openNativeChromeCdpSession(
  url: string,
  width: number,
  height: number,
  explicitChromePath?: string,
  deviceScaleFactor = 1,
): Promise<CdpSessionAdapter> {
  assertSafeNavigationUrl(url, { allowRemote: true });
  const chromeBin = await findChromeBinary(explicitChromePath);
  if (!chromeBin) {
    throw new Error(
      'Could not locate Chrome/Chromium binary (and neither "playwright" nor "playwright-core" is installed). Pass --chrome <path> or install playwright.',
    );
  }

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const port = await findFreePort();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-cdp-chrome-'));
  const useLinuxCiFlags =
    process.platform === 'linux' &&
    (process.env.CI === 'true' || process.env.STAGEBLOCK_CHROME_NO_SANDBOX === '1');
  const chromeArgs = [
    '--headless=new',
    ...(useLinuxCiFlags
      ? [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--enable-unsafe-swiftshader',
        ]
      : []),
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--use-gl=angle',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--hide-scrollbars',
    'about:blank',
  ];

  const chromeProc: ChildProcess = spawn(chromeBin, chromeArgs, {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  // Drain stderr continuously so Chrome never deadlocks on a full 64KB OS pipe buffer
  let stderrTail = '';
  chromeProc.stderr?.on('data', (chunk: Buffer | string) => {
    stderrTail += chunk.toString();
    if (stderrTail.length > 4096) {
      stderrTail = stderrTail.slice(-4096);
    }
  });

  let cleanedUp = false;
  const cleanupChrome = async (sock?: LoopbackCdpSocket | null): Promise<void> => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      sock?.close();
    } catch {
      // ignore
    }
    try {
      chromeProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    await delay(150);
    if (chromeProc.exitCode === null && chromeProc.signalCode === null) {
      try {
        chromeProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  };

  let sock: LoopbackCdpSocket | null = null;
  try {
    let wsDebuggerUrl: string | null = null;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (chromeProc.exitCode !== null || chromeProc.signalCode !== null) {
        const tail = stderrTail.trim();
        throw new Error(
          `Headless Chrome exited early (code=${chromeProc.exitCode}, signal=${chromeProc.signalCode})${tail ? `: ${tail}` : '.'}`,
        );
      }
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (resp.ok) {
          const pages = (await resp.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
          const target = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
          if (target?.webSocketDebuggerUrl) {
            wsDebuggerUrl = target.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // retry until Chrome binds port
      }
      await delay(120);
    }

    if (!wsDebuggerUrl) {
      const tail = stderrTail.trim();
      throw new Error(
        `Timed out waiting for headless Chrome DevTools on port ${port}${tail ? `: ${tail}` : '.'}`,
      );
    }

    sock = await LoopbackCdpSocket.connect(wsDebuggerUrl);
    sock.onEvent((method, params) => {
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
        const args = Array.isArray(params.args) ? (params.args as Array<Record<string, unknown>>) : [];
        consoleErrors.push(args.map(formatCdpRemoteObject).join(' ') || 'console.error');
      } else if (method === 'Runtime.exceptionThrown') {
        const details = params.exceptionDetails as
          | { text?: string; exception?: { description?: string } }
          | undefined;
        pageErrors.push(
          details?.exception?.description ?? details?.text ?? 'Uncaught runtime exception',
        );
      }
    });

    await sock.send('Page.enable');
    await sock.send('Runtime.enable');
    await sock.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: false,
    });
    await sock.send('Page.navigate', { url });

    // Wait for document readyState === 'complete'
    const navDeadline = Date.now() + 20_000;
    while (Date.now() < navDeadline) {
      const state = await sock.send('Runtime.evaluate', {
        expression: 'document.readyState',
        returnByValue: true,
      });
      if ((state.result as { value?: string } | undefined)?.value === 'complete') {
        break;
      }
      await delay(100);
    }
  } catch (err) {
    await cleanupChrome(sock);
    throw err;
  }

  const activeSock = sock;
  return {
    driver: 'chrome-cdp',
    consoleErrors,
    pageErrors,
    send: (method, params) => activeSock.send(method, params),
    evaluate: async <T>(expression: string): Promise<T> => {
      const res = await activeSock.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      return extractCdpEvaluateValue<T>(res);
    },
    close: async () => {
      await cleanupChrome(activeSock);
    },
  };
}

export async function openCdpSession(
  url: string,
  width: number,
  height: number,
  explicitChromePath?: string,
  deviceScaleFactor = 1,
): Promise<CdpSessionAdapter> {
  return (
    (await openPlaywrightCdpSession(url, width, height, deviceScaleFactor)) ??
    (await openNativeChromeCdpSession(url, width, height, explicitChromePath, deviceScaleFactor))
  );
}
