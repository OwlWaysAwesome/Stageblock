import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  MAX_KTX2_DIMENSION,
  QUALITY_PROFILE_CONFIG,
  encodeRawToKtx2,
  maybeEnsureBasisTranscoderForOutDir,
} from './ktx2.js';
import {
  applyChromaKeyMatte,
  dilateOpaqueRgbIntoTransparent,
  parseChromaKeyHex,
} from './packCard.js';
import {
  computeNormalMeanRGB,
  delightAlbedo,
  estimateNormals,
  type PbrInferenceContext,
  type PbrInferenceSource,
} from './pbrInference.js';
import type {
  AssetKtx2Info,
  AssetManifest,
  AssetTextureFormat,
  Ktx2Codec,
  MoodPreset,
  PackPbrResult,
  PackPbrSeamMode,
  PbrInferenceMode,
  QualityProfile,
  SeamMetrics,
} from './types.js';

export interface PackPbrOptions {
  albedoPath: string;
  /** Optional explicit grayscale height image. Required unless `autoHeight`, `estimateNormals`, or `decal` is `true`. */
  heightPath?: string;
  /** Derive a pixel-locked multi-band height map deterministically from the flat, shadowless albedo (eliminates pixel drift between separately generated AI images). */
  autoHeight?: boolean;
  outDir: string;
  name?: string;
  size?: number;
  normalStrength?: number;
  roughnessMin?: number;
  roughnessMax?: number;
  metalness?: number;
  tile?: boolean;
  /** Seam blending mode: `'toroidal'` (default when `tile !== false`), `'masonry'` (mortar-aligned roll avoiding split courses), or `'none'`. */
  seamMode?: PackPbrSeamMode;
  /** Optional total output byte budget in KB across diff + nor_gl + arm WebP files; auto-steps WebP quality/size to stay under budget. */
  maxKb?: number;
  mood?: MoodPreset;
  /** Run neural/deterministic albedo delighting prior to relief and normal generation. */
  delight?: boolean;
  /** Estimate OpenGL normal map directly from albedo (remote inference endpoint or local multi-scale Scharr fallback). */
  estimateNormals?: boolean;
  /** Non-tiling decal mode (defaults `seamMode` to `'none'`, preserves/extracts alpha with edge dilation and neutral border normals). */
  decal?: boolean;
  /** Optional grayscale alpha mask image for `--decal`. */
  alphaPath?: string;
  /** Alpha cutout threshold in `[0, 1]` for decal manifests (default `0.05`). */
  alphaTest?: number;
  /** Optional solid background chroma key hex (e.g. `#ff00ff`) for `--decal` cutouts. */
  chromaKey?: string;
  /** Inner normalized distance threshold for `--chroma-key` (default `0.26`). */
  chromaTolerance?: number;
  /** Soft feather band for `--chroma-key` (default `0.14`). */
  chromaFeather?: number;
  /** Optional remote PBR inference endpoint base URL (overrides `STAGEBLOCK_PBR_INFERENCE_URL`). */
  inferenceUrl?: string;
  /** Inference execution mode (`'auto' | 'remote' | 'local'`, default `'auto'`). */
  inferenceMode?: PbrInferenceMode;
  /** Optional inference timeout in ms (overrides `STAGEBLOCK_PBR_INFERENCE_TIMEOUT_MS`). */
  inferenceTimeoutMs?: number;
  /** Injectable `fetch` implementation for tests. */
  fetchImpl?: typeof fetch;
  /** Injectable environment map for tests. */
  env?: NodeJS.ProcessEnv;
  profile?: QualityProfile;
  format?: AssetTextureFormat;
  ktx2?: boolean;
  codec?: Ktx2Codec;
}

interface AlbedoLumBounds {
  minLum: number;
  maxLum: number;
}

const DEFAULT_LUM_BOUNDS: AlbedoLumBounds = { minLum: 0.04, maxLum: 0.88 };
const MOOD_LUM_BOUNDS: Record<MoodPreset, AlbedoLumBounds> = {
  'golden-hour': { minLum: 0.04, maxLum: 0.90 },
  'overcast-mist': { minLum: 0.05, maxLum: 0.86 },
  'nocturnal-neon': { minLum: 0.04, maxLum: 0.78 },
  'gallery-matte': { minLum: 0.05, maxLum: 0.88 },
  'stylized-daylight': { minLum: 0.04, maxLum: 0.94 },
  'studio-showcase': { minLum: 0.04, maxLum: 0.92 },
};

function sanitizePbrId(raw: string): string {
  const stem = path
    .basename(raw, path.extname(raw))
    .replace(/(_albedo|_diff|_diffuse|_col|_color)$/i, '');
  const clean = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'material';
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

function clampAlbedoLuminance(rgb: Uint8Array, bounds: AlbedoLumBounds): void {
  for (let i = 0; i < rgb.length; i += 3) {
    const lr = srgbToLinear(rgb[i] / 255);
    const lg = srgbToLinear(rgb[i + 1] / 255);
    const lb = srgbToLinear(rgb[i + 2] / 255);
    const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;

    let scale = 1;
    if (lum > bounds.maxLum) {
      scale = bounds.maxLum / Math.max(lum, 1e-6);
    } else if (lum < bounds.minLum) {
      if (lum > 1e-5) {
        scale = bounds.minLum / lum;
      } else {
        const floorSrgb = Math.round(linearToSrgb(bounds.minLum) * 255);
        rgb[i] = floorSrgb;
        rgb[i + 1] = floorSrgb;
        rgb[i + 2] = floorSrgb;
        continue;
      }
    }

    if (scale !== 1) {
      rgb[i] = Math.max(0, Math.min(255, Math.round(linearToSrgb(lr * scale) * 255)));
      rgb[i + 1] = Math.max(0, Math.min(255, Math.round(linearToSrgb(lg * scale) * 255)));
      rgb[i + 2] = Math.max(0, Math.min(255, Math.round(linearToSrgb(lb * scale) * 255)));
    }
  }
}

function measureSeamMetrics(buf: Uint8Array, size: number, channels: number): SeamMetrics {
  let lrSum = 0;
  for (let y = 0; y < size; y++) {
    const l = (y * size + 0) * channels;
    const r = (y * size + (size - 1)) * channels;
    for (let c = 0; c < channels; c++) {
      lrSum += Math.abs(buf[l + c] - buf[r + c]);
    }
  }

  let tbSum = 0;
  for (let x = 0; x < size; x++) {
    const t = (0 * size + x) * channels;
    const b = ((size - 1) * size + x) * channels;
    for (let c = 0; c < channels; c++) {
      tbSum += Math.abs(buf[t + c] - buf[b + c]);
    }
  }

  return {
    leftRightMad: Number((lrSum / (size * channels)).toFixed(3)),
    topBottomMad: Number((tbSum / (size * channels)).toFixed(3)),
  };
}

function periodicHarmonic(coord: number, period: number, phaseOffset: number): number {
  const t = (2 * Math.PI * coord) / period;
  const v =
    0.55 * Math.sin(3 * t + phaseOffset) +
    0.30 * Math.sin(7 * t + phaseOffset * 1.7 + 1.1) +
    0.15 * Math.sin(13 * t + phaseOffset * 2.3 + 2.4);
  return Math.max(-1, Math.min(1, v));
}

function applySeparableToroidalBlend(
  albedo: Uint8Array,
  height: Uint8Array,
  size: number,
  alpha?: Uint8Array,
): { albedo: Uint8Array; height: Uint8Array; alpha?: Uint8Array } {
  const half = Math.floor(size / 2);
  const baseBand = Math.max(8, Math.round(size * 0.16));

  // Pass 1: roll horizontally by size/2, blend full-height across x = half using vertically periodic noise
  const albedoP1 = new Uint8Array(albedo.length);
  const heightP1 = new Uint8Array(height.length);
  const alphaP1 = alpha ? new Uint8Array(alpha.length) : undefined;

  for (let y = 0; y < size; y++) {
    const noiseY = periodicHarmonic(y, size, 0.4);
    const localBand = baseBand * (0.76 + 0.24 * noiseY);
    const rowOff = y * size;

    for (let x = 0; x < size; x++) {
      const rx = (x + half) % size;
      const dist = Math.abs(x - half);
      let w = 0;
      if (dist < localBand) {
        w = 0.5 + 0.5 * Math.cos((Math.PI * dist) / localBand);
      }

      const dstIdx = rowOff + x;
      const rolledIdx = rowOff + rx;

      heightP1[dstIdx] = Math.round(height[rolledIdx] * (1 - w) + height[dstIdx] * w);
      if (alpha && alphaP1) {
        alphaP1[dstIdx] = Math.round(alpha[rolledIdx] * (1 - w) + alpha[dstIdx] * w);
      }

      const d3 = dstIdx * 3;
      const r3 = rolledIdx * 3;
      albedoP1[d3] = Math.round(albedo[r3] * (1 - w) + albedo[d3] * w);
      albedoP1[d3 + 1] = Math.round(albedo[r3 + 1] * (1 - w) + albedo[d3 + 1] * w);
      albedoP1[d3 + 2] = Math.round(albedo[r3 + 2] * (1 - w) + albedo[d3 + 2] * w);
    }
  }

  // Pass 2: roll Pass 1 vertically by size/2, blend full-width across y = half using horizontally periodic noise
  const albedoP2 = new Uint8Array(albedo.length);
  const heightP2 = new Uint8Array(height.length);
  const alphaP2 = alphaP1 ? new Uint8Array(alphaP1.length) : undefined;

  const localBandsX = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const noiseX = periodicHarmonic(x, size, 1.9);
    localBandsX[x] = baseBand * (0.76 + 0.24 * noiseX);
  }

  for (let y = 0; y < size; y++) {
    const ry = (y + half) % size;
    const dist = Math.abs(y - half);
    const dstRow = y * size;
    const rolledRow = ry * size;

    for (let x = 0; x < size; x++) {
      const localBand = localBandsX[x];
      let w = 0;
      if (dist < localBand) {
        w = 0.5 + 0.5 * Math.cos((Math.PI * dist) / localBand);
      }

      const dstIdx = dstRow + x;
      const rolledIdx = rolledRow + x;

      heightP2[dstIdx] = Math.round(heightP1[rolledIdx] * (1 - w) + heightP1[dstIdx] * w);
      if (alphaP1 && alphaP2) {
        alphaP2[dstIdx] = Math.round(alphaP1[rolledIdx] * (1 - w) + alphaP1[dstIdx] * w);
      }

      const d3 = dstIdx * 3;
      const r3 = rolledIdx * 3;
      albedoP2[d3] = Math.round(albedoP1[r3] * (1 - w) + albedoP1[d3] * w);
      albedoP2[d3 + 1] = Math.round(albedoP1[r3 + 1] * (1 - w) + albedoP1[d3 + 1] * w);
      albedoP2[d3 + 2] = Math.round(albedoP1[r3 + 2] * (1 - w) + albedoP1[d3 + 2] * w);
    }
  }

  return { albedo: albedoP2, height: heightP2, ...(alphaP2 ? { alpha: alphaP2 } : {}) };
}

interface MasonryAnalysis {
  detected: boolean;
  mortarRowY: number;
  courseCount: number;
  horizontalStrength: number;
}

/**
 * Analyzes height-map row-mean profiles to detect structured horizontal masonry/brick
 * mortar courses and locate the strongest mortar trough near mid-height (`0.32..0.68`).
 */
function analyzeMasonryStructure(height: Uint8Array, size: number): MasonryAnalysis {
  const rowMeans = new Float32Array(size);
  const colMeans = new Float32Array(size);
  let globalMean = 0;

  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    let sum = 0;
    for (let x = 0; x < size; x++) {
      const v = height[rowOff + x];
      sum += v;
      colMeans[x] += v;
    }
    rowMeans[y] = sum / size;
    globalMean += rowMeans[y];
  }
  globalMean /= size;
  for (let x = 0; x < size; x++) {
    colMeans[x] /= size;
  }

  let rowVar = 0;
  let colVar = 0;
  for (let i = 0; i < size; i++) {
    const dr = rowMeans[i] - globalMean;
    const dc = colMeans[i] - globalMean;
    rowVar += dr * dr;
    colVar += dc * dc;
  }
  rowVar /= size;
  colVar /= size;
  const rowStd = Math.sqrt(rowVar);
  const colStd = Math.sqrt(colVar);

  // Count distinct deep horizontal mortar troughs below (globalMean - 0.85 * rowStd)
  const troughThresh = globalMean - Math.max(8, rowStd * 0.85);
  let troughCount = 0;
  let inTrough = false;
  for (let y = 0; y < size; y++) {
    if (rowMeans[y] < troughThresh) {
      if (!inTrough) {
        troughCount++;
        inTrough = true;
      }
    } else {
      inTrough = false;
    }
  }

  // Find strongest horizontal mortar trough near mid-height so vertical roll avoids splitting brick rows
  const searchMin = Math.floor(size * 0.32);
  const searchMax = Math.ceil(size * 0.68);
  let mortarRowY = Math.floor(size / 2);
  let minRowVal = Infinity;
  for (let y = searchMin; y <= searchMax && y < size; y++) {
    if (rowMeans[y] < minRowVal) {
      minRowVal = rowMeans[y];
      mortarRowY = y;
    }
  }

  const horizontalStrength = rowStd / Math.max(1, colStd + 4);
  const detected = rowStd >= 9 && troughCount >= 2 && horizontalStrength >= 1.25;

  return {
    detected,
    mortarRowY,
    courseCount: troughCount,
    horizontalStrength: Number(horizontalStrength.toFixed(2)),
  };
}

/**
 * Mortar-aware seam blending: rolls vertically onto the detected mid-height mortar trough
 * with a tight blend band so running-bond brick/stone rows are never sliced in half, and
 * applies a narrow horizontal seam blend along X.
 */
function applyMasonrySeamBlend(
  albedo: Uint8Array,
  height: Uint8Array,
  size: number,
  mortarRowY: number,
  alpha?: Uint8Array,
): { albedo: Uint8Array; height: Uint8Array; alpha?: Uint8Array } {
  const halfX = Math.floor(size / 2);
  const bandX = Math.max(4, Math.round(size * 0.08));
  const bandY = Math.max(3, Math.round(size * 0.045));

  // Pass 1: narrow horizontal roll & seam blend
  const albedoP1 = new Uint8Array(albedo.length);
  const heightP1 = new Uint8Array(height.length);
  const alphaP1 = alpha ? new Uint8Array(alpha.length) : undefined;
  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    const jitter = periodicHarmonic(y, size, 0.7);
    const localBand = bandX * (0.82 + 0.18 * jitter);
    for (let x = 0; x < size; x++) {
      const rx = (x + halfX) % size;
      const dist = Math.abs(x - halfX);
      let w = 0;
      if (dist < localBand) {
        w = 0.5 + 0.5 * Math.cos((Math.PI * dist) / localBand);
      }
      const dstIdx = rowOff + x;
      const rolledIdx = rowOff + rx;
      heightP1[dstIdx] = Math.round(height[rolledIdx] * (1 - w) + height[dstIdx] * w);
      if (alpha && alphaP1) {
        alphaP1[dstIdx] = Math.round(alpha[rolledIdx] * (1 - w) + alpha[dstIdx] * w);
      }
      const d3 = dstIdx * 3;
      const r3 = rolledIdx * 3;
      albedoP1[d3] = Math.round(albedo[r3] * (1 - w) + albedo[d3] * w);
      albedoP1[d3 + 1] = Math.round(albedo[r3 + 1] * (1 - w) + albedo[d3 + 1] * w);
      albedoP1[d3 + 2] = Math.round(albedo[r3 + 2] * (1 - w) + albedo[d3 + 2] * w);
    }
  }

  // Pass 2: roll vertically so original top/bottom seam lands onto the mid-height mortar trough
  const rollY = Math.max(1, Math.min(size - 1, mortarRowY));
  const seamPosY = (size - rollY) % size;
  const albedoP2 = new Uint8Array(albedo.length);
  const heightP2 = new Uint8Array(height.length);
  const alphaP2 = alphaP1 ? new Uint8Array(alphaP1.length) : undefined;

  for (let y = 0; y < size; y++) {
    const ry = (y + rollY) % size;
    const rawDist = Math.abs(y - seamPosY);
    const dist = Math.min(rawDist, size - rawDist);
    let w = 0;
    if (dist < bandY) {
      w = 0.5 + 0.5 * Math.cos((Math.PI * dist) / bandY);
    }
    const dstRow = y * size;
    const rolledRow = ry * size;
    for (let x = 0; x < size; x++) {
      const dstIdx = dstRow + x;
      const rolledIdx = rolledRow + x;
      heightP2[dstIdx] = Math.round(heightP1[rolledIdx] * (1 - w) + heightP1[dstIdx] * w);
      if (alphaP1 && alphaP2) {
        alphaP2[dstIdx] = Math.round(alphaP1[rolledIdx] * (1 - w) + alphaP1[dstIdx] * w);
      }
      const d3 = dstIdx * 3;
      const r3 = rolledIdx * 3;
      albedoP2[d3] = Math.round(albedoP1[r3] * (1 - w) + albedoP1[d3] * w);
      albedoP2[d3 + 1] = Math.round(albedoP1[r3 + 1] * (1 - w) + albedoP1[d3 + 1] * w);
      albedoP2[d3 + 2] = Math.round(albedoP1[r3 + 2] * (1 - w) + albedoP1[d3 + 2] * w);
    }
  }

  return { albedo: albedoP2, height: heightP2, ...(alphaP2 ? { alpha: alphaP2 } : {}) };
}

function synthesizeScharrNormalMap(
  height: Uint8Array,
  size: number,
  normalStrength: number,
  tile: boolean,
): { buffer: Uint8Array; meanRGB: [number, number, number] } {
  const out = new Uint8Array(size * size * 3);
  const sample = (x: number, y: number): number => {
    let sx = x;
    let sy = y;
    if (tile) {
      sx = (x + size) % size;
      sy = (y + size) % size;
    } else {
      sx = Math.max(0, Math.min(size - 1, x));
      sy = Math.max(0, Math.min(size - 1, y));
    }
    return height[sy * size + sx] / 255;
  };

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const total = size * size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const tc = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const ml = sample(x - 1, y);
      const mr = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const bc = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      // 3x3 Scharr operator normalized by 32 for superior rotational isotropy
      const dx = ((3 * tr + 10 * mr + 3 * br) - (3 * tl + 10 * ml + 3 * bl)) / 8;
      const dy = ((3 * bl + 10 * bc + 3 * br) - (3 * tl + 10 * tc + 3 * tr)) / 8;

      let nx = -dx * normalStrength;
      let ny = dy * normalStrength; // OpenGL +Y points up (y=0 top of image -> positive screen Y gradient decreases height downward)
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      const r = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      const g = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      const b = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));

      const o = (y * size + x) * 3;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;

      sumR += r;
      sumG += g;
      sumB += b;
    }
  }

  return {
    buffer: out,
    meanRGB: [
      Number((sumR / total).toFixed(2)),
      Number((sumG / total).toFixed(2)),
      Number((sumB / total).toFixed(2)),
    ],
  };
}

async function computeLocalMeanHeight(
  height: Uint8Array,
  size: number,
  tile: boolean,
): Promise<Uint8Array> {
  const pad = 16;
  const paddedSize = size + pad * 2;
  const padded = Buffer.allocUnsafe(paddedSize * paddedSize);

  for (let py = 0; py < paddedSize; py++) {
    const sy = tile
      ? (py - pad + size * 2) % size
      : Math.max(0, Math.min(size - 1, py - pad));
    const srcRow = sy * size;
    const dstRow = py * paddedSize;
    for (let px = 0; px < paddedSize; px++) {
      const sx = tile
        ? (px - pad + size * 2) % size
        : Math.max(0, Math.min(size - 1, px - pad));
      padded[dstRow + px] = height[srcRow + sx];
    }
  }

  const blurred = await sharp(padded, {
    raw: { width: paddedSize, height: paddedSize, channels: 1 },
  })
    .blur(4.0)
    .extract({ left: pad, top: pad, width: size, height: size })
    .raw()
    .toBuffer();

  return new Uint8Array(blurred);
}

function packArmBuffer(
  height: Uint8Array,
  blurredHeight: Uint8Array,
  size: number,
  roughnessMin: number,
  roughnessMax: number,
  metalness: number,
): Uint8Array {
  const total = size * size;
  const arm = new Uint8Array(total * 3);
  const metalByte = Math.max(0, Math.min(255, Math.round(Math.max(0, Math.min(1, metalness)) * 255)));

  // Normalize height span via 2nd..98th percentiles so roughness uses full [min, max] range robustly
  const hist = new Uint32Array(256);
  for (let i = 0; i < total; i++) {
    hist[height[i]]++;
  }
  const lowTarget = total * 0.02;
  const highTarget = total * 0.98;
  let cum = 0;
  let pLow = 0;
  let pHigh = 255;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= lowTarget) {
      pLow = v;
      break;
    }
  }
  cum = 0;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= highTarget) {
      pHigh = v;
      break;
    }
  }
  const span = Math.max(8, pHigh - pLow);

  for (let i = 0; i < total; i++) {
    const h = height[i];
    const blur = blurredHeight[i];
    const cavity = Math.max(0, (blur - h) / 255);
    const ao = Math.max(0.35, Math.min(1.0, 1.0 - cavity * 4.5));

    const hNorm = Math.max(0, Math.min(1, (h - pLow) / span));
    const rough = roughnessMin + (1 - hNorm) * (roughnessMax - roughnessMin);

    const o = i * 3;
    arm[o] = Math.max(0, Math.min(255, Math.round(ao * 255)));
    arm[o + 1] = Math.max(10, Math.min(255, Math.round(Math.max(0.04, Math.min(1, rough)) * 255)));
    arm[o + 2] = metalByte;
  }

  return arm;
}

/**
 * Deterministically derives a pixel-locked multi-band height buffer from a flat,
 * shadowless orthographic albedo image.
 *
 * Uses 3-band Gaussian frequency separation (`fine - mid`, `mid - coarse`, plus a gentle
 * perceptual luminance anchor) to extract crisp micro-grain and masonry/groove relief
 * while stripping low-frequency vignette/illumination drift.
 */
export async function deriveMultiBandHeightFromAlbedo(
  albedoRgb: Uint8Array,
  size: number,
): Promise<Uint8Array> {
  const total = size * size;
  const lumaBytes = new Uint8Array(total);
  const lumaFloat = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const o = i * 3;
    const lr = srgbToLinear(albedoRgb[o] / 255);
    const lg = srgbToLinear(albedoRgb[o + 1] / 255);
    const lb = srgbToLinear(albedoRgb[o + 2] / 255);
    const linLum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    const perc = linearToSrgb(linLum);
    lumaFloat[i] = perc;
    lumaBytes[i] = Math.max(0, Math.min(255, Math.round(perc * 255)));
  }

  const rawOpt = { raw: { width: size, height: size, channels: 1 as const } };
  const fineSigma = Math.max(0.8, Math.min(2.0, size / 512));
  const midSigma = Math.max(2.2, Math.min(8.0, size / 140));
  const coarseSigma = Math.max(10.0, Math.min(48.0, size / 22));

  const [fineBuf, midBuf, coarseBuf] = await Promise.all([
    sharp(Buffer.from(lumaBytes), rawOpt).blur(fineSigma).raw().toBuffer(),
    sharp(Buffer.from(lumaBytes), rawOpt).blur(midSigma).raw().toBuffer(),
    sharp(Buffer.from(lumaBytes), rawOpt).blur(coarseSigma).raw().toBuffer(),
  ]);

  const combined = new Float32Array(total);
  const sampleStep = Math.max(1, Math.floor(total / 16384));
  const samples: number[] = [];

  for (let i = 0; i < total; i++) {
    const fine = fineBuf[i] / 255;
    const mid = midBuf[i] / 255;
    const coarse = coarseBuf[i] / 255;
    const highFreq = fine - mid;
    const midFreq = mid - coarse;
    const anchor = lumaFloat[i] - 0.5;
    const v = 0.50 * midFreq + 0.35 * highFreq + 0.15 * anchor;
    combined[i] = v;
    if (i % sampleStep === 0) samples.push(v);
  }

  samples.sort((a, b) => a - b);
  const pLow = samples[Math.floor(samples.length * 0.02)] ?? -0.25;
  const pHigh = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.98))] ?? 0.25;
  const span = Math.max(0.04, pHigh - pLow);

  const heightOut = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const norm = Math.max(0, Math.min(1, (combined[i] - pLow) / span));
    heightOut[i] = Math.max(8, Math.min(248, Math.round(16 + norm * 226)));
  }

  return heightOut;
}

export async function packPbr(options: PackPbrOptions): Promise<PackPbrResult> {
  const albedoInputPath = path.resolve(options.albedoPath);
  const delight = Boolean(options.delight);
  const estimateNormalsFlag = Boolean(options.estimateNormals);
  const decal = Boolean(options.decal);
  const autoHeight = Boolean(options.autoHeight) || decal;
  const heightInputPath = options.heightPath ? path.resolve(options.heightPath) : undefined;
  if (!heightInputPath && !autoHeight && !estimateNormalsFlag) {
    throw new Error(
      'Missing --height <file> (or pass --auto-height, --estimate-normals, or --decal to derive relief from --albedo).',
    );
  }
  const alphaInputPath = options.alphaPath ? path.resolve(options.alphaPath) : undefined;
  const parsedChroma = options.chromaKey ? parseChromaKeyHex(options.chromaKey) : undefined;
  const chromaTolerance = Math.max(0.01, Math.min(0.95, options.chromaTolerance ?? 0.26));
  const chromaFeather = Math.max(0.01, Math.min(0.6, options.chromaFeather ?? 0.14));
  if (options.alphaTest !== undefined && !Number.isFinite(options.alphaTest)) {
    throw new Error(`Invalid --alpha-test value "${String(options.alphaTest)}".`);
  }
  const alphaTest = Number(Math.max(0, Math.min(1, options.alphaTest ?? 0.05)).toFixed(4));

  const outRoot = path.resolve(options.outDir);
  const id = options.name ? sanitizePbrId(options.name) : sanitizePbrId(albedoInputPath);
  const textureFormat: AssetTextureFormat =
    options.ktx2 || options.format === 'ktx2' ? 'ktx2' : 'webp';
  const profileCfg = options.profile ? QUALITY_PROFILE_CONFIG[options.profile] : undefined;
  const requestedSize = options.size ?? profileCfg?.pbrSize ?? 1024;
  const size = Math.max(
    64,
    Math.round(
      textureFormat === 'ktx2'
        ? Math.min(requestedSize, MAX_KTX2_DIMENSION)
        : requestedSize,
    ),
  );
  const normalStrength = options.normalStrength ?? 2.2;
  const roughnessMin = Math.max(0.04, Math.min(1, options.roughnessMin ?? 0.45));
  const roughnessMax = Math.max(roughnessMin, Math.min(1, options.roughnessMax ?? 0.88));
  const metalness = Math.max(0, Math.min(1, options.metalness ?? 0));
  const seamMode: PackPbrSeamMode =
    options.seamMode !== undefined
      ? options.seamMode
      : decal || options.tile === false
        ? 'none'
        : 'toroidal';
  const tile = seamMode !== 'none';
  const maxKb =
    options.maxKb !== undefined && Number.isFinite(options.maxKb) && options.maxKb > 0
      ? options.maxKb
      : undefined;

  const statChecks: Promise<unknown>[] = [fs.stat(albedoInputPath)];
  if (heightInputPath) statChecks.push(fs.stat(heightInputPath));
  if (alphaInputPath) statChecks.push(fs.stat(alphaInputPath));
  await Promise.all(statChecks);

  const total = size * size;
  const warnings: string[] = [];

  let albedoBuf: Uint8Array;
  let alphaMask: Uint8Array | undefined;
  let hasAlpha = false;
  let coveragePct = 100;
  let strongOpaqueCount = total;

  if (decal) {
    const meta = await sharp(albedoInputPath).metadata();
    if (alphaInputPath) {
      const [rgbRaw, alphaRaw] = await Promise.all([
        sharp(albedoInputPath)
          .removeAlpha()
          .resize(size, size, { fit: 'fill' })
          .toColorspace('srgb')
          .raw()
          .toBuffer(),
        sharp(alphaInputPath)
          .removeAlpha()
          .resize(size, size, { fit: 'fill' })
          .grayscale()
          .raw()
          .toBuffer(),
      ]);
      albedoBuf = new Uint8Array(rgbRaw);
      alphaMask = new Uint8Array(alphaRaw);
    } else if (parsedChroma) {
      const rgbaRaw = await sharp(albedoInputPath)
        .ensureAlpha()
        .resize(size, size, { fit: 'fill' })
        .toColorspace('srgb')
        .raw()
        .toBuffer();
      const rgbaWork = new Uint8Array(rgbaRaw);
      applyChromaKeyMatte(rgbaWork, parsedChroma.rgb, chromaTolerance, chromaFeather);
      albedoBuf = new Uint8Array(total * 3);
      alphaMask = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const s4 = i * 4;
        const d3 = i * 3;
        albedoBuf[d3] = rgbaWork[s4];
        albedoBuf[d3 + 1] = rgbaWork[s4 + 1];
        albedoBuf[d3 + 2] = rgbaWork[s4 + 2];
        alphaMask[i] = rgbaWork[s4 + 3];
      }
    } else if (meta.hasAlpha || (meta.channels !== undefined && meta.channels >= 4)) {
      const rgbaRaw = await sharp(albedoInputPath)
        .ensureAlpha()
        .resize(size, size, { fit: 'fill' })
        .toColorspace('srgb')
        .raw()
        .toBuffer();
      const rgbaWork = new Uint8Array(rgbaRaw);
      albedoBuf = new Uint8Array(total * 3);
      alphaMask = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const s4 = i * 4;
        const d3 = i * 3;
        albedoBuf[d3] = rgbaWork[s4];
        albedoBuf[d3 + 1] = rgbaWork[s4 + 1];
        albedoBuf[d3 + 2] = rgbaWork[s4 + 2];
        alphaMask[i] = rgbaWork[s4 + 3];
      }
    } else {
      const albedoRaw = await sharp(albedoInputPath)
        .removeAlpha()
        .resize(size, size, { fit: 'fill' })
        .toColorspace('srgb')
        .raw()
        .toBuffer();
      albedoBuf = new Uint8Array(albedoRaw);
      alphaMask = new Uint8Array(total).fill(255);
    }

    let alphaMin = 255;
    let halfOpaqueCount = 0;
    strongOpaqueCount = 0;
    for (let i = 0; i < total; i++) {
      const a = alphaMask[i];
      if (a < alphaMin) alphaMin = a;
      if (a >= 200) strongOpaqueCount++;
      if (a >= 128) halfOpaqueCount++;
    }
    hasAlpha = alphaMin < 255;
    coveragePct = Number(((halfOpaqueCount / total) * 100).toFixed(2));
    if (parsedChroma && !hasAlpha) {
      warnings.push(
        `Chroma key ${parsedChroma.hex} matched 0 background pixels in "${albedoInputPath}"; decal remained fully opaque.`,
      );
    }

    // Pre-fill transparent canvas pixels with dilated opaque RGB so delighting & relief
    // estimation are not distorted by black/white/chroma transparent background colors.
    if (hasAlpha) {
      const seedThreshold = strongOpaqueCount / total >= 0.01 ? 200 : 128;
      const preRgba = new Uint8Array(total * 4);
      for (let i = 0; i < total; i++) {
        const s3 = i * 3;
        const d4 = i * 4;
        preRgba[d4] = albedoBuf[s3];
        preRgba[d4 + 1] = albedoBuf[s3 + 1];
        preRgba[d4 + 2] = albedoBuf[s3 + 2];
        preRgba[d4 + 3] = alphaMask[i];
      }
      dilateOpaqueRgbIntoTransparent(preRgba, size, size, 6, seedThreshold);
      for (let i = 0; i < total; i++) {
        if (alphaMask[i] === 0) {
          const s4 = i * 4;
          const d3 = i * 3;
          albedoBuf[d3] = preRgba[s4];
          albedoBuf[d3 + 1] = preRgba[s4 + 1];
          albedoBuf[d3 + 2] = preRgba[s4 + 2];
        }
      }
    }
  } else {
    const albedoRaw = await sharp(albedoInputPath)
      .removeAlpha()
      .resize(size, size, { fit: 'fill' })
      .toColorspace('srgb')
      .raw()
      .toBuffer();
    albedoBuf = new Uint8Array(albedoRaw);
  }

  const inferenceCtx: PbrInferenceContext = {
    mode: options.inferenceMode,
    inferenceUrl: options.inferenceUrl,
    timeoutMs: options.inferenceTimeoutMs,
    fetchImpl: options.fetchImpl,
    env: options.env,
  };

  let delightSource: PbrInferenceSource | undefined;
  let normalsSource: PbrInferenceSource | undefined;

  if (delight) {
    const delightRes = await delightAlbedo(albedoBuf, size, inferenceCtx);
    albedoBuf = delightRes.albedoRgb;
    delightSource = delightRes.source;
    warnings.push(...delightRes.warnings);
  }

  const lumBounds = options.mood ? MOOD_LUM_BOUNDS[options.mood] : DEFAULT_LUM_BOUNDS;
  clampAlbedoLuminance(albedoBuf, lumBounds);

  let heightBuf: Uint8Array;
  let precomputedNormals: {
    buffer: Uint8Array;
    meanRGB: [number, number, number];
  } | undefined;

  if (heightInputPath) {
    const heightRaw = await sharp(heightInputPath)
      .removeAlpha()
      .resize(size, size, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer();
    heightBuf = new Uint8Array(heightRaw);
  } else if (estimateNormalsFlag && seamMode === 'none') {
    const normalRes = await estimateNormals(albedoBuf, size, normalStrength, tile, inferenceCtx);
    normalsSource = normalRes.source;
    warnings.push(...normalRes.warnings);
    precomputedNormals = {
      buffer: normalRes.normalRgb,
      meanRGB: normalRes.meanRGB,
    };
    heightBuf =
      normalRes.heightGray ?? (await deriveMultiBandHeightFromAlbedo(albedoBuf, size));
  } else {
    heightBuf = await deriveMultiBandHeightFromAlbedo(albedoBuf, size);
  }

  const masonryInfo = analyzeMasonryStructure(heightBuf, size);

  const seamBefore = {
    albedo: measureSeamMetrics(albedoBuf, size, 3),
    height: measureSeamMetrics(heightBuf, size, 1),
  };

  if (seamMode === 'toroidal') {
    if (masonryInfo.detected && options.seamMode === undefined) {
      warnings.push(
        `Detected periodic horizontal masonry/mortar courses (~${masonryInfo.courseCount} bands); consider --seam-mode masonry or --seam-mode none to avoid splitting courses along the 50% toroidal roll.`,
      );
    }
    const blended = applySeparableToroidalBlend(albedoBuf, heightBuf, size, alphaMask);
    albedoBuf = blended.albedo;
    heightBuf = blended.height;
    if (blended.alpha) {
      alphaMask = blended.alpha;
    }
  } else if (seamMode === 'masonry') {
    if (!masonryInfo.detected) {
      warnings.push(
        'Masonry seam mode requested, but no strong horizontal mortar courses were detected; rolled along the deepest mid-height trough.',
      );
    }
    const blended = applyMasonrySeamBlend(
      albedoBuf,
      heightBuf,
      size,
      masonryInfo.mortarRowY,
      alphaMask,
    );
    albedoBuf = blended.albedo;
    heightBuf = blended.height;
    if (blended.alpha) {
      alphaMask = blended.alpha;
    }
  }

  if (decal && alphaMask && seamMode !== 'none') {
    let alphaMin = 255;
    let halfOpaqueCount = 0;
    strongOpaqueCount = 0;
    for (let i = 0; i < total; i++) {
      const a = alphaMask[i];
      if (a < alphaMin) alphaMin = a;
      if (a >= 200) strongOpaqueCount++;
      if (a >= 128) halfOpaqueCount++;
    }
    hasAlpha = alphaMin < 255;
    coveragePct = Number(((halfOpaqueCount / total) * 100).toFixed(2));
  }

  const seamAfter = {
    albedo: measureSeamMetrics(albedoBuf, size, 3),
    height: measureSeamMetrics(heightBuf, size, 1),
  };

  let normalBuf: Uint8Array;
  let normalMeanRGB: [number, number, number];
  if (precomputedNormals) {
    normalBuf = precomputedNormals.buffer;
    normalMeanRGB = precomputedNormals.meanRGB;
  } else if (estimateNormalsFlag) {
    const normalRes = await estimateNormals(albedoBuf, size, normalStrength, tile, inferenceCtx);
    normalsSource = normalRes.source;
    warnings.push(...normalRes.warnings);
    normalBuf = normalRes.normalRgb;
    normalMeanRGB = normalRes.meanRGB;
    if (!heightInputPath && normalRes.heightGray) {
      heightBuf = normalRes.heightGray;
    }
  } else {
    const synth = synthesizeScharrNormalMap(heightBuf, size, normalStrength, tile);
    normalBuf = synth.buffer;
    normalMeanRGB = synth.meanRGB;
  }

  let rgbaDiffuseBuf: Uint8Array | undefined;
  if (decal && hasAlpha && alphaMask) {
    const seedThreshold = strongOpaqueCount / total >= 0.01 ? 200 : 128;
    rgbaDiffuseBuf = new Uint8Array(total * 4);
    for (let i = 0; i < total; i++) {
      const s3 = i * 3;
      const d4 = i * 4;
      rgbaDiffuseBuf[d4] = albedoBuf[s3];
      rgbaDiffuseBuf[d4 + 1] = albedoBuf[s3 + 1];
      rgbaDiffuseBuf[d4 + 2] = albedoBuf[s3 + 2];
      rgbaDiffuseBuf[d4 + 3] = alphaMask[i];
    }
    dilateOpaqueRgbIntoTransparent(rgbaDiffuseBuf, size, size, 6, seedThreshold);

    // Attenuate normal map XY toward neutral (128, 128, 255) on transparent fringes
    for (let i = 0; i < total; i++) {
      const a = alphaMask[i];
      if (a < 16) {
        const o = i * 3;
        const w = a / 16;
        normalBuf[o] = Math.round(128 * (1 - w) + normalBuf[o] * w);
        normalBuf[o + 1] = Math.round(128 * (1 - w) + normalBuf[o + 1] * w);
        normalBuf[o + 2] = Math.round(255 * (1 - w) + normalBuf[o + 2] * w);
      }
    }
    normalMeanRGB = computeNormalMeanRGB(normalBuf, size);
  }

  const blurredHeight = await computeLocalMeanHeight(heightBuf, size, tile);
  const armBuf = packArmBuffer(heightBuf, blurredHeight, size, roughnessMin, roughnessMax, metalness);

  if (Math.abs(normalMeanRGB[0] - 128) > 2 || Math.abs(normalMeanRGB[1] - 128) > 2) {
    warnings.push(
      `Normal map mean XY (${normalMeanRGB[0]}, ${normalMeanRGB[1]}) deviates >2 LSB from neutral 128.`,
    );
  }

  const texOutDir = path.join(outRoot, id);
  await fs.mkdir(texOutDir, { recursive: true });

  const ext = textureFormat === 'ktx2' ? 'ktx2' : 'webp';
  const diffName = `${id}_diff.${ext}`;
  const norName = `${id}_nor_gl.${ext}`;
  const armName = `${id}_arm.${ext}`;

  const diffPath = path.join(texOutDir, diffName);
  const norPath = path.join(texOutDir, norName);
  const armPath = path.join(texOutDir, armName);

  const maxKbBytes = maxKb !== undefined ? Math.round(maxKb * 1024) : Infinity;
  const profileBudgetBytes = profileCfg ? profileCfg.budgetBytes : Infinity;
  const maxBytes = Math.min(maxKbBytes, profileBudgetBytes);

  let finalSize = size;
  let totalBytes = 0;
  let finalKtx2Meta: AssetKtx2Info | undefined;

  const diffChannels: 3 | 4 = decal && hasAlpha && rgbaDiffuseBuf ? 4 : 3;
  const diffRawSource = diffChannels === 4 ? rgbaDiffuseBuf! : albedoBuf;

  if (textureFormat === 'ktx2') {
    const requestedCodec: Ktx2Codec = options.codec ?? profileCfg?.ktx2Codec ?? 'uastc';
    const requestedQuality = profileCfg?.ktx2Quality ?? 128;
    const requestedRdo = profileCfg?.rdoQualityLevel ?? 1.0;

    interface Ktx2PbrTier {
      outSize: number;
      armSize: number;
      codec: Ktx2Codec;
      qualityLevel: number;
      rdoQualityLevel: number;
    }

    const ktx2Tiers: Ktx2PbrTier[] = [
      {
        outSize: size,
        armSize: Math.min(size, 1024),
        codec: requestedCodec,
        qualityLevel: requestedQuality,
        rdoQualityLevel: requestedRdo,
      },
    ];

    if (maxBytes < Infinity) {
      if (requestedCodec === 'uastc') {
        ktx2Tiers.push({
          outSize: size,
          armSize: Math.min(512, size),
          codec: 'uastc',
          qualityLevel: requestedQuality,
          rdoQualityLevel: Math.max(2.5, requestedRdo * 2.0),
        });
      }
      const sizes = Array.from(
        new Set(
          [size, 1024, 512, 256]
            .map((s) => Math.min(size, s))
            .filter((s) => s >= 64 || s === size),
        ),
      );
      for (const candidateSize of sizes) {
        ktx2Tiers.push({
          outSize: candidateSize,
          armSize: Math.min(512, candidateSize),
          codec: 'etc1s',
          qualityLevel: candidateSize <= 512 ? 80 : 128,
          rdoQualityLevel: requestedRdo,
        });
      }
    }

    for (let tIdx = 0; tIdx < ktx2Tiers.length; tIdx++) {
      const tier = ktx2Tiers[tIdx];
      const diffEncoded = await encodeRawToKtx2(
        diffRawSource,
        size,
        size,
        diffChannels,
        {
          codec: tier.codec,
          qualityLevel: tier.qualityLevel,
          rdoQualityLevel: tier.rdoQualityLevel,
          mipmaps: true,
          isYFlip: true,
          isNormalMap: false,
          isSrgb: true,
          maxDim: tier.outSize,
        },
      );
      const norEncoded = await encodeRawToKtx2(normalBuf, size, size, 3, {
        codec: tier.codec,
        qualityLevel: tier.qualityLevel,
        rdoQualityLevel: tier.rdoQualityLevel,
        mipmaps: true,
        isYFlip: true,
        isNormalMap: true,
        isSrgb: false,
        maxDim: tier.outSize,
      });
      const armEncoded = await encodeRawToKtx2(armBuf, size, size, 3, {
        codec: tier.codec,
        qualityLevel: tier.qualityLevel,
        rdoQualityLevel: tier.rdoQualityLevel,
        mipmaps: true,
        isYFlip: true,
        isNormalMap: false,
        isSrgb: false,
        maxDim: tier.armSize,
      });

      totalBytes =
        diffEncoded.bytes.byteLength +
        norEncoded.bytes.byteLength +
        armEncoded.bytes.byteLength;
      finalSize = tier.outSize;
      finalKtx2Meta = {
        codec: diffEncoded.codec,
        supercompression: diffEncoded.supercompression,
        mipmaps: diffEncoded.mipmaps,
      };

      if (totalBytes <= maxBytes || tIdx === ktx2Tiers.length - 1) {
        await Promise.all([
          fs.writeFile(diffPath, diffEncoded.bytes),
          fs.writeFile(norPath, norEncoded.bytes),
          fs.writeFile(armPath, armEncoded.bytes),
        ]);
        break;
      }
    }
    await maybeEnsureBasisTranscoderForOutDir(texOutDir);
  } else {
    interface EncodeTier {
      outSize: number;
      armSize: number;
      diffQuality: number;
      norNearLossless: boolean;
      norQuality: number;
      armNearLossless: boolean;
      armQuality: number;
    }

    const defaultTier: EncodeTier = {
      outSize: size,
      armSize: Math.min(512, size),
      diffQuality: 85,
      norNearLossless: true,
      norQuality: 65,
      armNearLossless: true,
      armQuality: 65,
    };

    const encodeTiers: EncodeTier[] = [defaultTier];
    if (maxBytes < Infinity) {
      encodeTiers.push(
        { outSize: size, armSize: Math.min(512, size), diffQuality: 78, norNearLossless: true, norQuality: 45, armNearLossless: true, armQuality: 45 },
        { outSize: size, armSize: Math.min(512, size), diffQuality: 74, norNearLossless: false, norQuality: 82, armNearLossless: false, armQuality: 80 },
        { outSize: size, armSize: Math.min(384, size), diffQuality: 68, norNearLossless: false, norQuality: 74, armNearLossless: false, armQuality: 72 },
      );
      for (const candidateSize of [1024, 768, 512, 384, 256]) {
        if (candidateSize < size) {
          encodeTiers.push(
            { outSize: candidateSize, armSize: Math.min(384, candidateSize), diffQuality: 74, norNearLossless: false, norQuality: 78, armNearLossless: false, armQuality: 76 },
            { outSize: candidateSize, armSize: Math.min(256, candidateSize), diffQuality: 64, norNearLossless: false, norQuality: 68, armNearLossless: false, armQuality: 66 },
          );
        }
      }
      encodeTiers.push({
        outSize: Math.min(256, size),
        armSize: Math.min(128, size),
        diffQuality: 55,
        norNearLossless: false,
        norQuality: 60,
        armNearLossless: false,
        armQuality: 58,
      });
    }

    for (let tIdx = 0; tIdx < encodeTiers.length; tIdx++) {
      const tier = encodeTiers[tIdx];
      const diffPipe = sharp(Buffer.from(diffRawSource), {
        raw: { width: size, height: size, channels: diffChannels },
      });
      const norPipe = sharp(Buffer.from(normalBuf), { raw: { width: size, height: size, channels: 3 } });
      const armPipe = sharp(Buffer.from(armBuf), { raw: { width: size, height: size, channels: 3 } });

      const diffSized = tier.outSize < size ? diffPipe.resize(tier.outSize, tier.outSize, { fit: 'fill' }) : diffPipe;
      const norSized = tier.outSize < size ? norPipe.resize(tier.outSize, tier.outSize, { fit: 'fill' }) : norPipe;
      const armSized = tier.armSize < size ? armPipe.resize(tier.armSize, tier.armSize, { fit: 'fill' }) : armPipe;

      const [diffBytesBuf, norBytesBuf, armBytesBuf] = await Promise.all([
        diffSized
          .webp(
            diffChannels === 4
              ? { quality: tier.diffQuality, alphaQuality: 100, smartSubsample: true }
              : { quality: tier.diffQuality, smartSubsample: true },
          )
          .toBuffer(),
        norSized
          .webp(
            tier.norNearLossless
              ? { nearLossless: true, quality: tier.norQuality }
              : { quality: tier.norQuality, smartSubsample: false },
          )
          .toBuffer(),
        armSized
          .webp(
            tier.armNearLossless
              ? { nearLossless: true, quality: tier.armQuality }
              : { quality: tier.armQuality, smartSubsample: false },
          )
          .toBuffer(),
      ]);

      totalBytes = diffBytesBuf.length + norBytesBuf.length + armBytesBuf.length;
      finalSize = tier.outSize;

      if (totalBytes <= maxBytes || tIdx === encodeTiers.length - 1) {
        await Promise.all([
          fs.writeFile(diffPath, diffBytesBuf),
          fs.writeFile(norPath, norBytesBuf),
          fs.writeFile(armPath, armBytesBuf),
        ]);
        break;
      }
    }
  }

  if (maxBytes < Infinity && totalBytes > maxBytes) {
    const budgetDesc =
      maxKb !== undefined
        ? `--max-kb ${maxKb}`
        : `${options.profile ?? 'profile'} budget (${(maxBytes / 1024).toFixed(0)} KB)`;
    warnings.push(
      `Compressed PBR payload (${(totalBytes / 1024).toFixed(1)} KB) still exceeded ${budgetDesc} at minimum quality tier.`,
    );
  }

  const resolutionLabel =
    finalSize === 1024 ? '1k' : finalSize === 2048 ? '2k' : `${finalSize}px`;

  const decalMeta: NonNullable<AssetManifest['decal']> | undefined = decal
    ? {
        enabled: true,
        nonTiling: seamMode === 'none',
        hasAlpha,
        alphaTest,
        coveragePct,
        wrapMode: seamMode === 'none' ? 'clamp' : 'repeat',
      }
    : undefined;

  const inferenceSource: PbrInferenceSource | undefined =
    delightSource || normalsSource
      ? delightSource === 'local-fallback' || normalsSource === 'local-fallback'
        ? 'local-fallback'
        : 'remote'
      : undefined;

  const manifest: AssetManifest = {
    id,
    source: 'local',
    type: 'texture',
    license: 'custom',
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    ...(textureFormat === 'ktx2' && finalKtx2Meta ? { ktx2: finalKtx2Meta } : {}),
    files: {
      diffuse: diffName,
      normal: norName,
      arm: armName,
    },
    metrics: {
      totalBytes,
      textures: 3,
      resolution: resolutionLabel,
    },
    ...(decalMeta ? { decal: decalMeta } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  const manifestPath = path.join(texOutDir, `${id}.manifest.json`);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    status: 'OK',
    albedoInputPath,
    ...(heightInputPath ? { heightInputPath } : {}),
    autoHeight: !heightInputPath,
    outputDir: texOutDir,
    manifestPath,
    manifest,
    size: finalSize,
    tiled: tile,
    seamMode,
    masonryDetected: masonryInfo.detected,
    ...(maxKb !== undefined ? { maxKb } : {}),
    normalMeanRGB,
    seamBefore,
    seamAfter,
    ...(delight ? { delighted: true } : {}),
    ...(estimateNormalsFlag ? { normalsEstimated: true } : {}),
    ...(inferenceSource ? { inferenceSource } : {}),
    ...(decalMeta ? { decal: decalMeta } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
