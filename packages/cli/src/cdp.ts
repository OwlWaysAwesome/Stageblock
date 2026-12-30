import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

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
    return (await fileExists(explicitPath)) ? explicitPath : null;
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

/**
 * Minimal zero-dependency RFC 6455 text WebSocket client for local loopback CDP
 * (`ws://127.0.0.1:<port>/devtools/page/<id>`), ensuring compatibility on Node 20+.
 */
class LoopbackCdpSocket {
  private socket: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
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

  static async connect(wsUrl: string): Promise<LoopbackCdpSocket> {
    const parsed = new URL(wsUrl);
    const host = parsed.hostname || '127.0.0.1';
    const port = Number(parsed.port || 80);
    const reqPath = `${parsed.pathname}${parsed.search}`;
    const key = crypto.randomBytes(16).toString('base64');

    return await new Promise<LoopbackCdpSocket>((resolve, reject) => {
      const sock = net.createConnection({ host, port });
      let headerBuf = Buffer.alloc(0);

      const onHandshake = (chunk: Buffer) => {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const sep = headerBuf.indexOf('\r\n\r\n');
        if (sep === -1) return;
        const headerStr = headerBuf.subarray(0, sep).toString('utf8');
        if (!headerStr.includes('101')) {
          sock.destroy();
          reject(new Error(`CDP WebSocket handshake failed: ${headerStr.split('\r\n')[0]}`));
          return;
        }
        sock.off('data', onHandshake);
        const client = new LoopbackCdpSocket(sock);
        const leftover = headerBuf.subarray(sep + 4);
        if (leftover.length > 0) {
          client.onData(leftover);
        }
        resolve(client);
      };

      sock.on('error', reject);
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
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const isFin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const isMasked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = isMasked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      const payload = Buffer.from(
        this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen),
      );
      if (isMasked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }
      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      // Control frames (may appear interleaved between fragmented data frames)
      if (opcode === 0x8) {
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
          if (opcode === 0x1) {
            this.handleTextPayload(payload);
          }
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
        }
      } else if (opcode === 0x0 && this.fragOpcode !== null) {
        this.fragChunks.push(payload);
        if (isFin) {
          const full = Buffer.concat(this.fragChunks);
          const origOpcode = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          if (origOpcode === 0x1) {
            this.handleTextPayload(full);
          }
        }
      }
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
  const chromeArgs = [
    '--headless=new',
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
  chromeProc.stderr?.resume();

  let wsDebuggerUrl: string | null = null;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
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
    chromeProc.kill('SIGKILL');
    await fs.rm(userDataDir, { recursive: true, force: true });
    throw new Error(`Timed out waiting for headless Chrome DevTools on port ${port}.`);
  }

  const sock = await LoopbackCdpSocket.connect(wsDebuggerUrl);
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

  return {
    driver: 'chrome-cdp',
    consoleErrors,
    pageErrors,
    send: (method, params) => sock.send(method, params),
    evaluate: async <T>(expression: string): Promise<T> => {
      const res = await sock.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      return extractCdpEvaluateValue<T>(res);
    },
    close: async () => {
      sock.close();
      chromeProc.kill('SIGTERM');
      await delay(150);
      if (chromeProc.exitCode === null && chromeProc.signalCode === null) {
        chromeProc.kill('SIGKILL');
      }
      await fs.rm(userDataDir, { recursive: true, force: true });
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
