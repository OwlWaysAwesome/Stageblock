import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { delay, findChromeBinary, openCdpSession } from './cdp.js';
import {
  ALLOWED_FFMPEG_BASENAMES,
  assertSafeNavigationUrl,
  validateExecutablePath,
} from './security.js';
import type { RecordResult } from './types.js';

export { findChromeBinary };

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
  const ffmpegBin = options.ffmpegPath
    ? validateExecutablePath(options.ffmpegPath, ALLOWED_FFMPEG_BASENAMES, { label: 'ffmpegPath' })
    : process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
  const waitMs = Math.max(0, options.waitMs ?? 1200);

  assertSafeNavigationUrl(options.url, { allowRemote: true });

  if (options.audioPath) {
    await fs.stat(path.resolve(options.audioPath));
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const session = await openCdpSession(options.url, width, height, options.chromePath);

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

  let ffmpegError: Error | null = null;
  let ffmpegExited = false;
  const ffmpegDone = new Promise<void>((resolve, reject) => {
    ffmpegProc.on('error', (err) => {
      ffmpegExited = true;
      ffmpegError = new Error(`Failed to spawn FFmpeg ("${ffmpegBin}"): ${err.message}`);
      reject(ffmpegError);
    });
    ffmpegProc.on('close', (code) => {
      ffmpegExited = true;
      if (code === 0) resolve();
      else {
        ffmpegError = new Error(`FFmpeg exited with code ${code}: ${ffmpegStderr.trim()}`);
        reject(ffmpegError);
      }
    });
  });
  // Attach early catch so killing FFmpeg on an earlier error never triggers UnhandledPromiseRejection
  ffmpegDone.catch(() => {});

  const stdin = ffmpegProc.stdin!;
  stdin.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EPIPE' && !ffmpegError) {
      ffmpegError = err;
    }
  });

  let usedDeterministicStep = false;

  try {
    // Wait for Stageblock renderFrame hook (or initial asset settle)
    const hookDeadline = Date.now() + Math.max(waitMs, 3000);
    while (Date.now() < hookDeadline) {
      if (ffmpegError) throw ffmpegError;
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

    for (let i = 0; i < capturedFrames; i++) {
      if (ffmpegError) throw ffmpegError;
      if (ffmpegExited) {
        await ffmpegDone;
      }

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
      if (ffmpegError) throw ffmpegError;
      if (!stdin.write(pngBuf)) {
        await Promise.race([
          ffmpegDone,
          new Promise<void>((resolve) => {
            const onDone = () => {
              stdin.off('drain', onDone);
              stdin.off('close', onDone);
              stdin.off('error', onDone);
              resolve();
            };
            stdin.once('drain', onDone);
            stdin.once('close', onDone);
            stdin.once('error', onDone);
          }),
        ]);
        if (ffmpegError) throw ffmpegError;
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
    throw ffmpegError ?? err;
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
