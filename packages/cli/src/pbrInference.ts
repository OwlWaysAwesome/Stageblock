import sharp from 'sharp';
import { assertSafeRemoteUrl, shouldAttachEnvToken } from './security.js';
import type { PbrInferenceMode } from './types.js';

export type PbrInferenceSource = 'remote' | 'local-fallback';

export interface PbrInferenceContext {
  mode?: PbrInferenceMode;
  inferenceUrl?: string;
  token?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export interface PbrDelightResult {
  albedoRgb: Uint8Array;
  source: PbrInferenceSource;
  warnings: string[];
}

export interface PbrNormalEstimateResult {
  normalRgb: Uint8Array;
  heightGray?: Uint8Array;
  meanRGB: [number, number, number];
  source: PbrInferenceSource;
  warnings: string[];
}

export interface PbrInferenceProvider {
  readonly name: string;
  delight(
    albedoRgb: Uint8Array,
    size: number,
    ctx?: PbrInferenceContext,
  ): Promise<PbrDelightResult>;
  estimateNormals(
    albedoRgb: Uint8Array,
    size: number,
    normalStrength: number,
    tile: boolean,
    ctx?: PbrInferenceContext,
  ): Promise<PbrNormalEstimateResult>;
}

const DEFAULT_INFERENCE_TIMEOUT_MS = 30_000;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

function wrapOrClampIndex(coord: number, limit: number, tile: boolean): number {
  if (tile) {
    const m = coord % limit;
    return m < 0 ? m + limit : m;
  }
  return coord < 0 ? 0 : coord >= limit ? limit - 1 : coord;
}

function boxesForGauss(sigma: number, n: number): number[] {
  if (sigma <= 0) return new Array<number>(n).fill(1);
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal =
    (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) {
    sizes.push(i < m ? wl : wu);
  }
  return sizes;
}

function boxBlurHorizontal(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  radius: number,
  tile: boolean,
): void {
  if (radius <= 0) {
    dst.set(src);
    return;
  }
  const winSize = radius * 2 + 1;
  const inv = 1 / winSize;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      acc += src[rowOff + wrapOrClampIndex(k, width, tile)];
    }
    for (let x = 0; x < width; x++) {
      dst[rowOff + x] = acc * inv;
      const addIdx = wrapOrClampIndex(x + radius + 1, width, tile);
      const subIdx = wrapOrClampIndex(x - radius, width, tile);
      acc += src[rowOff + addIdx] - src[rowOff + subIdx];
    }
  }
}

function boxBlurVertical(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  radius: number,
  tile: boolean,
): void {
  if (radius <= 0) {
    dst.set(src);
    return;
  }
  const winSize = radius * 2 + 1;
  const inv = 1 / winSize;

  for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      acc += src[wrapOrClampIndex(k, height, tile) * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = acc * inv;
      const addIdx = wrapOrClampIndex(y + radius + 1, height, tile);
      const subIdx = wrapOrClampIndex(y - radius, height, tile);
      acc += src[addIdx * width + x] - src[subIdx * width + x];
    }
  }
}

function gaussianBlurFloat(
  src: Float32Array,
  size: number,
  sigma: number,
  tile: boolean,
): Float32Array {
  const total = size * size;
  if (sigma <= 0.05) {
    return new Float32Array(src);
  }

  // Exact separable kernel for small sigmas where box approximation quantizes
  if (sigma < 2.5) {
    const radius = Math.max(1, Math.ceil(sigma * 3));
    const kernel = new Float32Array(radius * 2 + 1);
    const twoSigmaSq = 2 * sigma * sigma;
    let kSum = 0;
    for (let i = -radius; i <= radius; i++) {
      const w = Math.exp(-(i * i) / twoSigmaSq);
      kernel[i + radius] = w;
      kSum += w;
    }
    for (let i = 0; i < kernel.length; i++) {
      kernel[i] /= kSum;
    }

    const tmp = new Float32Array(total);
    const out = new Float32Array(total);
    for (let y = 0; y < size; y++) {
      const rowOff = y * size;
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = wrapOrClampIndex(x + k, size, tile);
          sum += src[rowOff + sx] * kernel[k + radius];
        }
        tmp[rowOff + x] = sum;
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = wrapOrClampIndex(y + k, size, tile);
          sum += tmp[sy * size + x] * kernel[k + radius];
        }
        out[y * size + x] = sum;
      }
    }
    return out;
  }

  // 3-pass separable box blur for O(N) Gaussian approximation on medium/coarse radii
  const boxSizes = boxesForGauss(sigma, 3);
  let cur = new Float32Array(src);
  const scratch = new Float32Array(total);
  const out = new Float32Array(total);

  for (const w of boxSizes) {
    const r = Math.max(0, Math.floor((w - 1) / 2));
    boxBlurHorizontal(cur, scratch, size, size, r, tile);
    boxBlurVertical(scratch, out, size, size, r, tile);
    cur.set(out);
  }

  return cur;
}

export function computeNormalMeanRGB(
  normalRgb: Uint8Array,
  size: number,
): [number, number, number] {
  const total = size * size;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 3;
    sumR += normalRgb[o];
    sumG += normalRgb[o + 1];
    sumB += normalRgb[o + 2];
  }
  return [
    Number((sumR / total).toFixed(2)),
    Number((sumG / total).toFixed(2)),
    Number((sumB / total).toFixed(2)),
  ];
}

/**
 * Deterministic Retinex/homomorphic albedo delighter.
 *
 * Converts sRGB -> linear RGB -> perceptual/log luminance and chromaticity ratios,
 * estimates a multi-scale low-frequency illumination field (`sigma = size * 0.14` and
 * `size * 0.045`), normalizes smooth directional ramps & cast shadows within `[0.55, 1.85]`,
 * and softly compresses specular blowout peaks while preserving local chromaticity & micro-detail.
 */
export function localDelightAlbedo(albedoRgb: Uint8Array, size: number): Uint8Array {
  const total = size * size;
  if (albedoRgb.length !== total * 3) {
    throw new Error(
      `Expected RGB buffer of length ${total * 3} for ${size}x${size}, got ${albedoRgb.length}.`,
    );
  }

  const linR = new Float32Array(total);
  const linG = new Float32Array(total);
  const linB = new Float32Array(total);
  const linLum = new Float32Array(total);
  const logLum = new Float32Array(total);

  let logSum = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 3;
    const r = srgbToLinear(albedoRgb[o] / 255);
    const g = srgbToLinear(albedoRgb[o + 1] / 255);
    const b = srgbToLinear(albedoRgb[o + 2] / 255);
    linR[i] = r;
    linG[i] = g;
    linB[i] = b;

    const l = Math.max(1e-4, 0.2126 * r + 0.7152 * g + 0.0722 * b);
    linLum[i] = l;
    const ll = Math.log(Math.max(l, 0.005));
    logLum[i] = ll;
    logSum += ll;
  }

  const targetLogLum = logSum / total;
  const coarseField = gaussianBlurFloat(logLum, size, Math.max(2, size * 0.14), false);
  const midField = gaussianBlurFloat(logLum, size, Math.max(1, size * 0.045), false);

  const out = new Uint8Array(total * 3);

  for (let i = 0; i < total; i++) {
    const illumLog = 0.65 * coarseField[i] + 0.35 * midField[i];
    // Smoothly normalize low-frequency illumination field within [0.55, 1.85]
    const rawGain = Math.exp(targetLogLum - illumLog);
    const gain = Math.max(0.55, Math.min(1.85, rawGain));

    let r = linR[i];
    let g = linG[i];
    let b = linB[i];
    const lum = linLum[i];

    // Attenuate specular blowout peaks relative to the coarse local neighborhood
    const localBaseLum = Math.exp(coarseField[i]);
    const specThreshold = Math.max(0.52, localBaseLum * 1.45);
    if (lum > specThreshold && lum > 0.60) {
      const excess = lum - specThreshold;
      const compressedLum = specThreshold + excess * 0.35;
      const specScale = compressedLum / lum;
      r *= specScale;
      g *= specScale;
      b *= specScale;
    }

    r *= gain;
    g *= gain;
    b *= gain;

    // Uniform highlight shoulder preserves chromaticity ratios without per-channel clipping
    const maxCh = Math.max(r, g, b);
    if (maxCh > 0.94) {
      const shoulder = 0.94 + 0.06 * Math.tanh((maxCh - 0.94) / 0.18);
      const scale = shoulder / maxCh;
      r *= scale;
      g *= scale;
      b *= scale;
    }

    const o = i * 3;
    out[o] = Math.max(0, Math.min(255, Math.round(linearToSrgb(r) * 255)));
    out[o + 1] = Math.max(0, Math.min(255, Math.round(linearToSrgb(g) * 255)));
    out[o + 2] = Math.max(0, Math.min(255, Math.round(linearToSrgb(b) * 255)));
  }

  return out;
}

/**
 * Deterministic multi-scale Scharr normal estimation from a delit albedo buffer.
 *
 * Derives a multi-band relief height map (`heightGray`) from perceptual luminance + local
 * gradient energy, then fuses fine and medium Scharr tangent-space derivatives into
 * unit-length OpenGL normals (`+X` right, `+Y` up, `+Z` out, centered around RGB(128,128,255)).
 */
export function localEstimateNormals(
  albedoRgb: Uint8Array,
  size: number,
  normalStrength = 2.2,
  tile = false,
): { normalRgb: Uint8Array; heightGray: Uint8Array; meanRGB: [number, number, number] } {
  const total = size * size;
  if (albedoRgb.length !== total * 3) {
    throw new Error(
      `Expected RGB buffer of length ${total * 3} for ${size}x${size}, got ${albedoRgb.length}.`,
    );
  }

  const percLum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const o = i * 3;
    const lr = srgbToLinear(albedoRgb[o] / 255);
    const lg = srgbToLinear(albedoRgb[o + 1] / 255);
    const lb = srgbToLinear(albedoRgb[o + 2] / 255);
    const linLum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    percLum[i] = linearToSrgb(linLum);
  }

  const fineSigma = Math.max(0.8, Math.min(2.0, size / 512));
  const midSigma = Math.max(2.2, Math.min(8.0, size / 140));
  const coarseSigma = Math.max(10.0, Math.min(48.0, size / 22));

  const fine = gaussianBlurFloat(percLum, size, fineSigma, tile);
  const mid = gaussianBlurFloat(percLum, size, midSigma, tile);
  const coarse = gaussianBlurFloat(percLum, size, coarseSigma, tile);

  // Local Scharr gradient energy on perceptual luminance
  const gradMag = new Float32Array(total);
  const sampleLum = (x: number, y: number): number =>
    percLum[wrapOrClampIndex(y, size, tile) * size + wrapOrClampIndex(x, size, tile)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleLum(x - 1, y - 1);
      const tc = sampleLum(x, y - 1);
      const tr = sampleLum(x + 1, y - 1);
      const ml = sampleLum(x - 1, y);
      const mr = sampleLum(x + 1, y);
      const bl = sampleLum(x - 1, y + 1);
      const bc = sampleLum(x, y + 1);
      const br = sampleLum(x + 1, y + 1);
      const gx = ((3 * tr + 10 * mr + 3 * br) - (3 * tl + 10 * ml + 3 * bl)) / 16;
      const gy = ((3 * bl + 10 * bc + 3 * br) - (3 * tl + 10 * tc + 3 * tr)) / 16;
      gradMag[y * size + x] = Math.hypot(gx, gy);
    }
  }
  const gradSmooth = gaussianBlurFloat(gradMag, size, 1.2, tile);
  let gradMean = 0;
  for (let i = 0; i < total; i++) gradMean += gradSmooth[i];
  gradMean /= total;

  const combined = new Float32Array(total);
  const sampleStep = Math.max(1, Math.floor(total / 16384));
  const samples: number[] = [];

  for (let i = 0; i < total; i++) {
    const highFreq = fine[i] - mid[i];
    const midFreq = mid[i] - coarse[i];
    const anchor = percLum[i] - 0.5;
    const edgeEnergy = gradSmooth[i] - gradMean;
    const v = 0.48 * midFreq + 0.34 * highFreq + 0.14 * anchor + 0.04 * edgeEnergy;
    combined[i] = v;
    if (i % sampleStep === 0) samples.push(v);
  }

  samples.sort((a, b) => a - b);
  const pLow = samples[Math.floor(samples.length * 0.02)] ?? -0.25;
  const pHigh = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.98))] ?? 0.25;
  const span = Math.max(0.04, pHigh - pLow);

  const heightGray = new Uint8Array(total);
  const heightNorm = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const norm = Math.max(0, Math.min(1, (combined[i] - pLow) / span));
    const byteVal = Math.max(8, Math.min(248, Math.round(16 + norm * 226)));
    heightGray[i] = byteVal;
    heightNorm[i] = byteVal / 255;
  }

  // Multi-scale Scharr synthesis (fine 1px + medium smoothed 2px relief fusion)
  const heightMed = gaussianBlurFloat(heightNorm, size, Math.max(1.2, size / 180), tile);

  const sampleHeight = (arr: Float32Array, x: number, y: number): number =>
    arr[wrapOrClampIndex(y, size, tile) * size + wrapOrClampIndex(x, size, tile)];

  const normalRgb = new Uint8Array(total * 3);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Fine 3x3 Scharr (step 1)
      const ftl = sampleHeight(heightNorm, x - 1, y - 1);
      const ftc = sampleHeight(heightNorm, x, y - 1);
      const ftr = sampleHeight(heightNorm, x + 1, y - 1);
      const fml = sampleHeight(heightNorm, x - 1, y);
      const fmr = sampleHeight(heightNorm, x + 1, y);
      const fbl = sampleHeight(heightNorm, x - 1, y + 1);
      const fbc = sampleHeight(heightNorm, x, y + 1);
      const fbr = sampleHeight(heightNorm, x + 1, y + 1);
      const dxFine = ((3 * ftr + 10 * fmr + 3 * fbr) - (3 * ftl + 10 * fml + 3 * fbl)) / 8;
      const dyFine = ((3 * fbl + 10 * fbc + 3 * fbr) - (3 * ftl + 10 * ftc + 3 * ftr)) / 8;

      // Medium 3x3 Scharr (step 2 on smoothed height)
      const mtl = sampleHeight(heightMed, x - 2, y - 2);
      const mtc = sampleHeight(heightMed, x, y - 2);
      const mtr = sampleHeight(heightMed, x + 2, y - 2);
      const mml = sampleHeight(heightMed, x - 2, y);
      const mmr = sampleHeight(heightMed, x + 2, y);
      const mbl = sampleHeight(heightMed, x - 2, y + 2);
      const mbc = sampleHeight(heightMed, x, y + 2);
      const mbr = sampleHeight(heightMed, x + 2, y + 2);
      const dxMed = ((3 * mtr + 10 * mmr + 3 * mbr) - (3 * mtl + 10 * mml + 3 * mbl)) / 16;
      const dyMed = ((3 * mbl + 10 * mbc + 3 * mbr) - (3 * mtl + 10 * mtc + 3 * mtr)) / 16;

      const dx = 0.65 * dxFine + 0.35 * dxMed;
      const dy = 0.65 * dyFine + 0.35 * dyMed;

      let nx = -dx * normalStrength;
      let ny = dy * normalStrength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      const r = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      const g = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      const b = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));

      const o = (y * size + x) * 3;
      normalRgb[o] = r;
      normalRgb[o + 1] = g;
      normalRgb[o + 2] = b;

      sumR += r;
      sumG += g;
      sumB += b;
    }
  }

  return {
    normalRgb,
    heightGray,
    meanRGB: [
      Number((sumR / total).toFixed(2)),
      Number((sumG / total).toFixed(2)),
      Number((sumB / total).toFixed(2)),
    ],
  };
}

function resolveInferenceConfig(ctx: PbrInferenceContext = {}): {
  mode: PbrInferenceMode;
  endpoint?: string;
  token?: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
} {
  const env = ctx.env ?? process.env;
  const mode: PbrInferenceMode = ctx.mode ?? 'auto';
  if (mode !== 'auto' && mode !== 'remote' && mode !== 'local') {
    throw new Error(
      `Invalid --inference-mode "${String(mode)}". Expected one of: auto, remote, local.`,
    );
  }

  const rawUrl = (ctx.inferenceUrl ?? env.STAGEBLOCK_PBR_INFERENCE_URL ?? '').trim();
  const endpoint = rawUrl ? rawUrl.replace(/\/+$/, '') : undefined;
  if (endpoint) {
    assertSafeRemoteUrl(endpoint, {
      requireHttps: false,
      allowLoopback: true,
      allowPrivate: true,
      label: 'PBR inference URL',
    });
  }

  const allowEnvToken = Boolean(
    endpoint && shouldAttachEnvToken(endpoint, env.STAGEBLOCK_PBR_INFERENCE_URL),
  );
  const rawToken = (
    ctx.token ??
    (allowEnvToken ? env.STAGEBLOCK_PBR_INFERENCE_TOKEN : undefined) ??
    ''
  ).trim();
  const token = rawToken || undefined;

  let timeoutMs = DEFAULT_INFERENCE_TIMEOUT_MS;
  if (ctx.timeoutMs !== undefined && Number.isFinite(ctx.timeoutMs) && ctx.timeoutMs > 0) {
    timeoutMs = ctx.timeoutMs;
  } else if (env.STAGEBLOCK_PBR_INFERENCE_TIMEOUT_MS) {
    const parsed = Number(env.STAGEBLOCK_PBR_INFERENCE_TIMEOUT_MS);
    if (Number.isFinite(parsed) && parsed > 0) {
      timeoutMs = parsed;
    }
  }

  const fetchImpl = ctx.fetchImpl ?? globalThis.fetch;

  return { mode, endpoint, token, timeoutMs, fetchImpl };
}

function decodeBase64Payload(b64: string): Buffer {
  const cleaned = b64.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!cleaned) {
    throw new Error('Remote PBR inference returned an empty base64 image payload.');
  }
  return Buffer.from(cleaned, 'base64');
}

async function encodeRgbPngBase64(rgb: Uint8Array, size: number): Promise<string> {
  const pngBuf = await sharp(Buffer.from(rgb), {
    raw: { width: size, height: size, channels: 3 },
  })
    .png()
    .toBuffer();
  return pngBuf.toString('base64');
}

async function decodeRgbImageBuffer(buf: Buffer, size: number): Promise<Uint8Array> {
  let pipe = sharp(buf).removeAlpha();
  const meta = await pipe.metadata();
  if (meta.width !== size || meta.height !== size) {
    pipe = pipe.resize(size, size, { fit: 'fill' });
  }
  const raw = await pipe.toColorspace('srgb').raw().toBuffer();
  if (raw.length !== size * size * 3) {
    throw new Error(
      `Expected ${size * size * 3} RGB bytes from remote PBR inference, got ${raw.length}.`,
    );
  }
  return new Uint8Array(raw);
}

async function decodeGrayImageBuffer(buf: Buffer, size: number): Promise<Uint8Array> {
  let pipe = sharp(buf).removeAlpha();
  const meta = await pipe.metadata();
  if (meta.width !== size || meta.height !== size) {
    pipe = pipe.resize(size, size, { fit: 'fill' });
  }
  const raw = await pipe.grayscale().raw().toBuffer();
  if (raw.length !== size * size) {
    throw new Error(
      `Expected ${size * size} grayscale bytes from remote PBR inference, got ${raw.length}.`,
    );
  }
  return new Uint8Array(raw);
}

async function postInferenceJson<T>(
  url: string,
  payload: Record<string, unknown>,
  token: string | undefined,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Remote PBR inference request to "${url}" failed: ${msg}`);
  }

  if (!response.ok) {
    let bodyText = '';
    try {
      bodyText = (await response.text()).slice(0, 300).trim();
    } catch {
      // ignore body read failure
    }
    throw new Error(
      `Remote PBR inference endpoint "${url}" returned HTTP ${response.status} ${response.statusText}${bodyText ? `: ${bodyText}` : ''}`,
    );
  }

  const json = (await response.json()) as T;
  if (!json || typeof json !== 'object') {
    throw new Error(`Remote PBR inference endpoint "${url}" returned non-object JSON.`);
  }
  return json;
}

export class DefaultPbrInferenceProvider implements PbrInferenceProvider {
  readonly name = 'default';

  async delight(
    albedoRgb: Uint8Array,
    size: number,
    ctx?: PbrInferenceContext,
  ): Promise<PbrDelightResult> {
    const cfg = resolveInferenceConfig(ctx);

    if (cfg.mode === 'remote' && !cfg.endpoint) {
      throw new Error(
        'Remote PBR inference mode requires --inference-url or STAGEBLOCK_PBR_INFERENCE_URL to be set.',
      );
    }

    if (cfg.mode !== 'local' && cfg.endpoint) {
      const endpointUrl = `${cfg.endpoint}/delight`;
      try {
        const imageBase64 = await encodeRgbPngBase64(albedoRgb, size);
        const res = await postInferenceJson<{ imageBase64?: string }>(
          endpointUrl,
          { imageBase64, width: size, height: size, format: 'png' },
          cfg.token,
          cfg.timeoutMs,
          cfg.fetchImpl,
        );
        if (typeof res.imageBase64 !== 'string' || !res.imageBase64.trim()) {
          throw new Error(
            `Remote PBR inference endpoint "${endpointUrl}" response missing "imageBase64".`,
          );
        }
        const delitRgb = await decodeRgbImageBuffer(decodeBase64Payload(res.imageBase64), size);
        return {
          albedoRgb: delitRgb,
          source: 'remote',
          warnings: [],
        };
      } catch (err) {
        if (cfg.mode === 'remote') {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        return {
          albedoRgb: localDelightAlbedo(albedoRgb, size),
          source: 'local-fallback',
          warnings: [
            `Remote PBR delighting at "${endpointUrl}" failed (${msg}); fell back to local deterministic delighter.`,
          ],
        };
      }
    }

    return {
      albedoRgb: localDelightAlbedo(albedoRgb, size),
      source: 'local-fallback',
      warnings: [],
    };
  }

  async estimateNormals(
    albedoRgb: Uint8Array,
    size: number,
    normalStrength: number,
    tile: boolean,
    ctx?: PbrInferenceContext,
  ): Promise<PbrNormalEstimateResult> {
    const cfg = resolveInferenceConfig(ctx);

    if (cfg.mode === 'remote' && !cfg.endpoint) {
      throw new Error(
        'Remote PBR inference mode requires --inference-url or STAGEBLOCK_PBR_INFERENCE_URL to be set.',
      );
    }

    if (cfg.mode !== 'local' && cfg.endpoint) {
      const endpointUrl = `${cfg.endpoint}/estimate-normals`;
      try {
        const imageBase64 = await encodeRgbPngBase64(albedoRgb, size);
        const res = await postInferenceJson<{ normalBase64?: string; heightBase64?: string }>(
          endpointUrl,
          { imageBase64, width: size, height: size, strength: normalStrength, format: 'png' },
          cfg.token,
          cfg.timeoutMs,
          cfg.fetchImpl,
        );
        if (typeof res.normalBase64 !== 'string' || !res.normalBase64.trim()) {
          throw new Error(
            `Remote PBR inference endpoint "${endpointUrl}" response missing "normalBase64".`,
          );
        }
        const normalRgb = await decodeRgbImageBuffer(decodeBase64Payload(res.normalBase64), size);
        const heightGray =
          typeof res.heightBase64 === 'string' && res.heightBase64.trim()
            ? await decodeGrayImageBuffer(decodeBase64Payload(res.heightBase64), size)
            : undefined;
        return {
          normalRgb,
          ...(heightGray ? { heightGray } : {}),
          meanRGB: computeNormalMeanRGB(normalRgb, size),
          source: 'remote',
          warnings: [],
        };
      } catch (err) {
        if (cfg.mode === 'remote') {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        const local = localEstimateNormals(albedoRgb, size, normalStrength, tile);
        return {
          normalRgb: local.normalRgb,
          heightGray: local.heightGray,
          meanRGB: local.meanRGB,
          source: 'local-fallback',
          warnings: [
            `Remote PBR normal estimation at "${endpointUrl}" failed (${msg}); fell back to local multi-scale Scharr estimator.`,
          ],
        };
      }
    }

    const local = localEstimateNormals(albedoRgb, size, normalStrength, tile);
    return {
      normalRgb: local.normalRgb,
      heightGray: local.heightGray,
      meanRGB: local.meanRGB,
      source: 'local-fallback',
      warnings: [],
    };
  }
}

let activeProvider: PbrInferenceProvider = new DefaultPbrInferenceProvider();

export function getPbrInferenceProvider(): PbrInferenceProvider {
  return activeProvider;
}

export function registerPbrInferenceProvider(provider: PbrInferenceProvider): void {
  activeProvider = provider;
}

export async function delightAlbedo(
  albedoRgb: Uint8Array,
  size: number,
  ctx?: PbrInferenceContext,
): Promise<PbrDelightResult> {
  return activeProvider.delight(albedoRgb, size, ctx);
}

export async function estimateNormals(
  albedoRgb: Uint8Array,
  size: number,
  normalStrength = 2.2,
  tile = false,
  ctx?: PbrInferenceContext,
): Promise<PbrNormalEstimateResult> {
  return activeProvider.estimateNormals(albedoRgb, size, normalStrength, tile, ctx);
}
