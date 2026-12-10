import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { RecordResult } from './types.js';

export interface RecordOptions {
  url: string;
  durationSec: number;
  fps?: number;
  width?: number;
  height?: number;
  outPath?: string;
  loopOverlapSec?: number;
  audioPath?: string;
  waitMs?: number;
  chromePath?: string;
  ffmpegPath?: string;
}

export function parseVideoSize(raw?: string): { width: number; height: number } {
  if (!raw) return { width: 1920, height: 1080 };
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(raw.trim());
  if (!match) {
    throw new Error(`Invalid --size "${raw}". Expected WxH such as 1920x1080 or 1280x720.`);
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64) {
    throw new Error(`Invalid --size "${raw}". Width and height must be >= 64.`);
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error(`Invalid --size "${raw}". H.264 yuv420p requires even width and height.`);
  }
  return { width, height };
}

export function buildFfmpegArgs(opts: {
  fps: number;
  durationSec: number;
  loopOverlapSec: number;
  outPath: string;
  audioPath?: string;
}): string[] {
  const { fps, durationSec, loopOverlapSec, outPath, audioPath } = opts;
  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'image2pipe',
    '-vcodec',
    'png',
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
  ];

  if (audioPath) {
    args.push('-i', audioPath);
  }

  if (loopOverlapSec > 0) {
    const ov = Number(loopOverlapSec.toFixed(4));
    const dur = Number(durationSec.toFixed(4));
    const total = Number((durationSec + loopOverlapSec).toFixed(4));
    const filter = [
      '[0:v]split=3[v_head][v_body][v_tail]',
      `[v_head]trim=start=0:end=${ov},setpts=PTS-STARTPTS,format=rgba[head]`,
      `[v_body]trim=start=${ov}:end=${dur},setpts=PTS-STARTPTS[body]`,
      `[v_tail]trim=start=${dur}:end=${total},setpts=PTS-STARTPTS,format=rgba,fade=t=out:st=0:d=${ov}:alpha=1[tail_fade]`,
      '[head][tail_fade]overlay=shortest=1:format=auto,format=yuv420p[seam]',
      '[seam][body]concat=n=2:v=1:a=0,format=yuv420p[vout]',
    ].join(';');
    args.push('-filter_complex', filter, '-map', '[vout]');
    if (audioPath) {
      args.push('-map', '1:a');
    }
  } else {
    args.push('-map', '0:v');
    if (audioPath) {
      args.push('-map', '1:a');
    }
  }

  // Broadcast & social-platform-safe H.264 High (yuv420p, Rec.709 TV range, faststart)
  args.push(
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level:v',
    '4.1',
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    '-crf',
    '18',
    '-maxrate',
    '16M',
    '-bufsize',
    '32M',
    '-movflags',
    '+faststart',
  );

  if (audioPath) {
    args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  } else {
    args.push('-an');
  }

  args.push(outPath);
  return args;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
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

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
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

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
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

      const payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (isMasked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }
      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        this.sendFrame(payload.toString('utf8'), 0xa);
        continue;
      }
      if (opcode === 0x1) {
        try {
          const msg = JSON.parse(payload.toString('utf8')) as {
            id?: number;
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
          }
        } catch {
          // ignore malformed non-JSON frame
        }
      }
    }
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(new Error('CDP WebSocket is closed'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sendFrame(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
  }
}

interface CdpSessionAdapter {
  driver: 'playwright' | 'chrome-cdp';
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  evaluate<T>(expression: string): Promise<T>;
  close(): Promise<void>;
}

interface PlaywrightLike {
  chromium?: {
    launch: (opts: Record<string, unknown>) => Promise<{
      newContext: (opts: Record<string, unknown>) => Promise<{
        newPage: () => Promise<{
          goto: (u: string, o?: Record<string, unknown>) => Promise<unknown>;
          evaluate: <T>(fn: string) => Promise<T>;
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
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.goto(url, { waitUntil: 'networkidle' });

  return {
    driver: 'playwright',
    send: (method, params) => cdp.send(method, params),
    evaluate: async <T>(expression: string): Promise<T> => {
      const res = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      return (res.result as { value?: T } | undefined)?.value as T;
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
): Promise<CdpSessionAdapter> {
  const chromeBin = await findChromeBinary(explicitChromePath);
  if (!chromeBin) {
    throw new Error(
      'Could not locate Chrome/Chromium binary (and neither "playwright" nor "playwright-core" is installed). Pass --chrome <path> or install playwright.',
    );
  }

  const port = await findFreePort();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-record-chrome-'));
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
  await sock.send('Page.enable');
  await sock.send('Runtime.enable');
  await sock.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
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
    send: (method, params) => sock.send(method, params),
    evaluate: async <T>(expression: string): Promise<T> => {
      const res = await sock.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      return (res.result as { value?: T } | undefined)?.value as T;
    },
    close: async () => {
      sock.close();
      chromeProc.kill('SIGTERM');
      await delay(150);
      if (!chromeProc.killed) chromeProc.kill('SIGKILL');
      await fs.rm(userDataDir, { recursive: true, force: true });
    },
  };
}

/**
 * Headless deterministic cinema video renderer: drives `window.__stageblock.renderFrame(timeSec)`
 * frame-by-frame via Playwright/Chrome CDP and streams lossless PNG frames directly into FFmpeg
 * encoded as broadcast/social-safe H.264 High (`yuv420p`, `bt709`, `tv`, `crf 18`, `faststart`).
 */
export async function recordSceneVideo(options: RecordOptions): Promise<RecordResult> {
  const fps = Math.max(1, Math.min(120, Math.round(options.fps ?? 30)));
  const durationSec = options.durationSec;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid --duration "${durationSec}". Must be a positive number of seconds.`);
  }
  const loopOverlapSec = Math.max(0, options.loopOverlapSec ?? 0);
  if (loopOverlapSec >= durationSec * 0.5) {
    throw new Error(
      `--loop-overlap (${loopOverlapSec}s) must be strictly less than half of --duration (${durationSec}s).`,
    );
  }

  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const outPath = path.resolve(options.outPath ?? 'output.mp4');
  const ffmpegBin = options.ffmpegPath ?? 'ffmpeg';
  const waitMs = Math.max(0, options.waitMs ?? 1200);

  if (options.audioPath) {
    await fs.stat(path.resolve(options.audioPath));
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const session =
    (await openPlaywrightCdpSession(options.url, width, height)) ??
    (await openNativeChromeCdpSession(options.url, width, height, options.chromePath));

  const warnings: string[] = [];
  const captureDuration = durationSec + loopOverlapSec;
  const capturedFrames = Math.max(1, Math.round(captureDuration * fps));

  const ffmpegArgs = buildFfmpegArgs({
    fps,
    durationSec,
    loopOverlapSec,
    outPath,
    audioPath: options.audioPath ? path.resolve(options.audioPath) : undefined,
  });

  const ffmpegProc = spawn(ffmpegBin, ffmpegArgs, {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  let ffmpegStderr = '';
  ffmpegProc.stderr?.on('data', (d: Buffer) => {
    ffmpegStderr += d.toString('utf8');
  });

  const ffmpegDone = new Promise<void>((resolve, reject) => {
    ffmpegProc.on('error', (err) => {
      reject(new Error(`Failed to spawn FFmpeg ("${ffmpegBin}"): ${err.message}`));
    });
    ffmpegProc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}: ${ffmpegStderr.trim()}`));
    });
  });

  let usedDeterministicStep = false;

  try {
    // Wait for Stageblock renderFrame hook (or initial asset settle)
    const hookDeadline = Date.now() + Math.max(waitMs, 3000);
    while (Date.now() < hookDeadline) {
      const hasHook = await session.evaluate<boolean>(
        'Boolean(window.__stageblock && typeof window.__stageblock.renderFrame === "function")',
      );
      if (hasHook) {
        usedDeterministicStep = true;
        break;
      }
      await delay(100);
    }

    if (waitMs > 0) {
      await delay(waitMs);
    }

    if (!usedDeterministicStep) {
      warnings.push(
        'window.__stageblock.renderFrame() was not found on page; captured frames using live rAF progression instead of deterministic time stepping.',
      );
    }

    const stdin = ffmpegProc.stdin!;
    for (let i = 0; i < capturedFrames; i++) {
      const timeSec = i / fps;
      if (usedDeterministicStep) {
        await session.evaluate<void>(
          `(() => { window.__stageblock.renderFrame(${timeSec.toFixed(6)}); return new Promise(r => requestAnimationFrame(() => r())); })()`,
        );
      } else {
        await session.evaluate<void>(
          'new Promise(r => requestAnimationFrame(() => r()))',
        );
      }

      const shot = await session.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });
      const b64 = shot.data as string | undefined;
      if (!b64) {
        throw new Error(`CDP Page.captureScreenshot returned empty data on frame ${i}`);
      }
      const pngBuf = Buffer.from(b64, 'base64');
      if (!stdin.write(pngBuf)) {
        await new Promise<void>((resolve) => stdin.once('drain', resolve));
      }
    }

    stdin.end();
    await ffmpegDone;
  } catch (err) {
    try {
      ffmpegProc.stdin?.end();
      ffmpegProc.kill('SIGKILL');
    } catch {
      // ignore cleanup error
    }
    throw err;
  } finally {
    await session.close();
  }

  const stat = await fs.stat(outPath);
  return {
    status: 'OK',
    url: options.url,
    outputPath: outPath,
    width,
    height,
    fps,
    durationSec,
    loopOverlapSec,
    capturedFrames,
    totalBytes: stat.size,
    driver: session.driver,
    usedDeterministicStep,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
