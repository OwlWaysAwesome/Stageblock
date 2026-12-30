import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { PerceptualDiffMetrics } from './types.js';

export interface PerceptualDiffOptions {
  /** Analysis width in pixels (default: 320). */
  width?: number;
  /** Analysis height in pixels (default: 240). */
  height?: number;
  /** Normalized Sobel gradient threshold in (0, 1) for silhouette edge extraction (default: 0.10). */
  edgeThreshold?: number;
}

export interface PerceptualCompareResult {
  path: string;
  width: number;
  height: number;
  bytes: number;
  metrics: PerceptualDiffMetrics;
}

const DEFAULT_ANALYSIS_W = 320;
const DEFAULT_ANALYSIS_H = 240;
const DEFAULT_EDGE_THRESHOLD = 0.1;
const BG_DARK = { r: 11, g: 13, b: 18, alpha: 1 } as const;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function roundNum(v: number, digits = 4): number {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

function srgbByteToLinear(byte: number): number {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function labPivot(t: number): number {
  return t > 0.008856451679035631 ? Math.cbrt(t) : 7.787037037037037 * t + 16 / 116;
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbByteToLinear(r);
  const lg = srgbByteToLinear(g);
  const lb = srgbByteToLinear(b);
  // sRGB -> CIE XYZ (D65) normalized to D65 reference white
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb) / 1.0;
  const z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / 1.08883;
  const fx = labPivot(x);
  const fy = labPivot(y);
  const fz = labPivot(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function extractLuminance(rgb: Uint8Array, pixelCount: number): Float32Array {
  const lum = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 3;
    lum[i] = 0.2126 * rgb[o] + 0.7152 * rgb[o + 1] + 0.0722 * rgb[o + 2];
  }
  return lum;
}

/**
 * Windowed 8x8 luminance/contrast/structure SSIM (Wang et al. 2004) in `[0, 1]`.
 */
function computeWindowedSsim(
  lumA: Float32Array,
  lumB: Float32Array,
  width: number,
  height: number,
): number {
  const C1 = 6.5025; // (0.01 * 255)^2
  const C2 = 58.5225; // (0.03 * 255)^2
  const win = 8;

  const evalWindow = (x0: number, y0: number, w: number, h: number): number => {
    const n = w * h;
    if (n === 0) return 1;
    let sumA = 0;
    let sumB = 0;
    for (let dy = 0; dy < h; dy++) {
      const row = (y0 + dy) * width + x0;
      for (let dx = 0; dx < w; dx++) {
        sumA += lumA[row + dx];
        sumB += lumB[row + dx];
      }
    }
    const muA = sumA / n;
    const muB = sumB / n;

    let varA = 0;
    let varB = 0;
    let covAB = 0;
    for (let dy = 0; dy < h; dy++) {
      const row = (y0 + dy) * width + x0;
      for (let dx = 0; dx < w; dx++) {
        const da = lumA[row + dx] - muA;
        const db = lumB[row + dx] - muB;
        varA += da * da;
        varB += db * db;
        covAB += da * db;
      }
    }
    const denomCount = n > 1 ? n - 1 : 1;
    varA = Math.max(0, varA / denomCount);
    varB = Math.max(0, varB / denomCount);
    covAB /= denomCount;

    const num = (2 * muA * muB + C1) * (2 * covAB + C2);
    const den = (muA * muA + muB * muB + C1) * (varA + varB + C2);
    return den > 0 ? num / den : 1;
  };

  if (width < win || height < win) {
    return clamp(evalWindow(0, 0, width, height), 0, 1);
  }

  const stride = 4;
  let sum = 0;
  let count = 0;
  for (let y = 0; y <= height - win; y += stride) {
    for (let x = 0; x <= width - win; x += stride) {
      sum += evalWindow(x, y, win, win);
      count++;
    }
  }
  return count > 0 ? clamp(sum / count, 0, 1) : 1;
}

/**
 * Sobel 3x3 gradient-thresholded silhouette overlap Intersection-over-Union in `[0, 1]`.
 */
function computeSobelEdgeIoU(
  lumA: Float32Array,
  lumB: Float32Array,
  width: number,
  height: number,
  threshold: number,
): number {
  if (width < 3 || height < 3) return 1;
  const inv255 = 1 / 255;
  const magThreshSq = threshold * threshold * 16; // divide Sobel mag by 4 -> square by 16

  let intersection = 0;
  let union = 0;

  for (let y = 1; y < height - 1; y++) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const a00 = lumA[r0 + x - 1] * inv255;
      const a01 = lumA[r0 + x] * inv255;
      const a02 = lumA[r0 + x + 1] * inv255;
      const a10 = lumA[r1 + x - 1] * inv255;
      const a12 = lumA[r1 + x + 1] * inv255;
      const a20 = lumA[r2 + x - 1] * inv255;
      const a21 = lumA[r2 + x] * inv255;
      const a22 = lumA[r2 + x + 1] * inv255;

      const gxA = -a00 + a02 - 2 * a10 + 2 * a12 - a20 + a22;
      const gyA = -a00 - 2 * a01 - a02 + a20 + 2 * a21 + a22;
      const edgeA = gxA * gxA + gyA * gyA >= magThreshSq;

      const b00 = lumB[r0 + x - 1] * inv255;
      const b01 = lumB[r0 + x] * inv255;
      const b02 = lumB[r0 + x + 1] * inv255;
      const b10 = lumB[r1 + x - 1] * inv255;
      const b12 = lumB[r1 + x + 1] * inv255;
      const b20 = lumB[r2 + x - 1] * inv255;
      const b21 = lumB[r2 + x] * inv255;
      const b22 = lumB[r2 + x + 1] * inv255;

      const gxB = -b00 + b02 - 2 * b10 + 2 * b12 - b20 + b22;
      const gyB = -b00 - 2 * b01 - b02 + b20 + 2 * b21 + b22;
      const edgeB = gxB * gxB + gyB * gyB >= magThreshSq;

      if (edgeA && edgeB) {
        intersection++;
        union++;
      } else if (edgeA || edgeB) {
        union++;
      }
    }
  }

  return union === 0 ? 1 : clamp(intersection / union, 0, 1);
}

interface LabBin {
  weight: number;
  L: number;
  a: number;
  b: number;
}

function buildQuantizedLabPalette(rgb: Uint8Array, pixelCount: number): LabBin[] {
  const binsPerAxis = 4;
  const totalBins = binsPerAxis * binsPerAxis * binsPerAxis;
  const counts = new Uint32Array(totalBins);
  const sumL = new Float64Array(totalBins);
  const sumA = new Float64Array(totalBins);
  const sumB = new Float64Array(totalBins);

  // Subsample stride for very large buffers while staying exact on typical 320x240 buffers
  const stride = pixelCount > 120_000 ? 2 : 1;
  let sampled = 0;

  for (let i = 0; i < pixelCount; i += stride) {
    const o = i * 3;
    const [L, a, b] = rgbToLab(rgb[o], rgb[o + 1], rgb[o + 2]);
    const bi = clamp(Math.floor((L / 100) * binsPerAxis), 0, binsPerAxis - 1);
    const bj = clamp(Math.floor(((a + 110) / 220) * binsPerAxis), 0, binsPerAxis - 1);
    const bk = clamp(Math.floor(((b + 110) / 220) * binsPerAxis), 0, binsPerAxis - 1);
    const idx = (bi * binsPerAxis + bj) * binsPerAxis + bk;
    counts[idx]++;
    sumL[idx] += L;
    sumA[idx] += a;
    sumB[idx] += b;
    sampled++;
  }

  if (sampled === 0) return [];
  const rawBins: LabBin[] = [];
  for (let idx = 0; idx < totalBins; idx++) {
    const c = counts[idx];
    if (c === 0) continue;
    rawBins.push({
      weight: c / sampled,
      L: sumL[idx] / c,
      a: sumA[idx] / c,
      b: sumB[idx] / c,
    });
  }

  rawBins.sort((x, y) => y.weight - x.weight);
  const kept = rawBins.slice(0, 32);
  let totalWeight = 0;
  for (const bin of kept) totalWeight += bin.weight;
  if (totalWeight > 0) {
    for (const bin of kept) bin.weight /= totalWeight;
  }
  return kept;
}

/**
 * Symmetric greedy Earth Mover's Distance between quantized CIELAB histograms in CIE ΔE76 units.
 */
function computePaletteDeltaE(rgbA: Uint8Array, rgbB: Uint8Array, pixelCount: number): number {
  const palA = buildQuantizedLabPalette(rgbA, pixelCount);
  const palB = buildQuantizedLabPalette(rgbB, pixelCount);
  if (palA.length === 0 || palB.length === 0) return 0;

  interface PairDist {
    i: number;
    j: number;
    dE: number;
  }
  const pairs: PairDist[] = [];
  for (let i = 0; i < palA.length; i++) {
    for (let j = 0; j < palB.length; j++) {
      const dL = palA[i].L - palB[j].L;
      const da = palA[i].a - palB[j].a;
      const db = palA[i].b - palB[j].b;
      pairs.push({ i, j, dE: Math.hypot(dL, da, db) });
    }
  }
  pairs.sort((p, q) => p.dE - q.dE);

  const remA = palA.map((b) => b.weight);
  const remB = palB.map((b) => b.weight);
  let moved = 0;
  let emd = 0;

  for (const pair of pairs) {
    const rA = remA[pair.i];
    const rB = remB[pair.j];
    if (rA <= 1e-9 || rB <= 1e-9) continue;
    const flow = rA < rB ? rA : rB;
    remA[pair.i] -= flow;
    remB[pair.j] -= flow;
    emd += flow * pair.dE;
    moved += flow;
    if (moved >= 1 - 1e-6) break;
  }

  return Math.max(0, emd);
}

function computeLumaPercentiles(lum: Float32Array): { p5: number; p50: number; p95: number } {
  const hist = new Uint32Array(256);
  const n = lum.length;
  if (n === 0) return { p5: 0, p50: 0, p95: 0 };

  for (let i = 0; i < n; i++) {
    const bin = clamp(Math.round(lum[i]), 0, 255);
    hist[bin]++;
  }

  const percentile = (q: number): number => {
    const target = Math.floor(q * (n - 1));
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc > target) return b / 255;
    }
    return 1;
  };

  return {
    p5: roundNum(percentile(0.05), 4),
    p50: roundNum(percentile(0.5), 4),
    p95: roundNum(percentile(0.95), 4),
  };
}

function computeMetricsFromRawRgb(
  heroRgb: Uint8Array,
  refRgb: Uint8Array,
  width: number,
  height: number,
  edgeThreshold: number,
): PerceptualDiffMetrics {
  const pixelCount = width * height;
  const heroLum = extractLuminance(heroRgb, pixelCount);
  const refLum = extractLuminance(refRgb, pixelCount);

  let rgbDiffSum = 0;
  let lumaDiffSum = 0;
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 3;
    rgbDiffSum +=
      (Math.abs(heroRgb[o] - refRgb[o]) +
        Math.abs(heroRgb[o + 1] - refRgb[o + 1]) +
        Math.abs(heroRgb[o + 2] - refRgb[o + 2])) /
      (3 * 255);
    lumaDiffSum += Math.abs(heroLum[i] - refLum[i]) / 255;
  }

  const rgbDiffMean = pixelCount > 0 ? rgbDiffSum / pixelCount : 0;
  const lumaDiffMean = pixelCount > 0 ? lumaDiffSum / pixelCount : 0;
  const ssim = computeWindowedSsim(heroLum, refLum, width, height);
  const edgeIoU = computeSobelEdgeIoU(heroLum, refLum, width, height, edgeThreshold);
  const paletteDeltaE = computePaletteDeltaE(heroRgb, refRgb, pixelCount);

  const heroPct = computeLumaPercentiles(heroLum);
  const refPct = computeLumaPercentiles(refLum);
  const contrastDelta = (heroPct.p95 - heroPct.p5) - (refPct.p95 - refPct.p5);

  const ssimPart = clamp(ssim, 0, 1);
  const edgePart = clamp(edgeIoU, 0, 1);
  const palettePart = Math.exp(-paletteDeltaE / 35);
  const contrastPart = clamp(1 - Math.abs(contrastDelta) * 1.5, 0, 1);
  const lumaPart = clamp(1 - lumaDiffMean * 1.25, 0, 1);
  const overallScore = clamp(
    100 *
      (0.4 * ssimPart +
        0.25 * edgePart +
        0.2 * palettePart +
        0.1 * contrastPart +
        0.05 * lumaPart),
    0,
    100,
  );

  return {
    ssim: roundNum(ssim, 4),
    edgeIoU: roundNum(edgeIoU, 4),
    paletteDeltaE: roundNum(paletteDeltaE, 3),
    lumaDiffMean: roundNum(lumaDiffMean, 6),
    rgbDiffMean: roundNum(rgbDiffMean, 6),
    contrastDelta: roundNum(contrastDelta, 4),
    heroLumaPercentiles: heroPct,
    refLumaPercentiles: refPct,
    overallScore: roundNum(overallScore, 2),
    width,
    height,
  };
}

/**
 * Pure-Node + `sharp` perceptual and structural comparison between a hero render and reference image.
 * Computes windowed 8x8 SSIM, Sobel edge silhouette IoU, quantized CIELAB palette distance (ΔE),
 * luminance/RGB mean error, dynamic-range contrast delta, and composite `overallScore` (`0..100`).
 */
export async function computePerceptualDiffMetrics(
  heroPath: string,
  refPath: string,
  opts: PerceptualDiffOptions = {},
): Promise<PerceptualDiffMetrics> {
  const width = Math.max(8, Math.round(opts.width ?? DEFAULT_ANALYSIS_W));
  const height = Math.max(8, Math.round(opts.height ?? DEFAULT_ANALYSIS_H));
  const edgeThreshold = clamp(opts.edgeThreshold ?? DEFAULT_EDGE_THRESHOLD, 0.01, 0.9);

  const [heroBuf, refBuf] = await Promise.all([
    sharp(heroPath)
      .resize(width, height, { fit: 'contain', background: BG_DARK })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer(),
    sharp(refPath)
      .resize(width, height, { fit: 'contain', background: BG_DARK })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer(),
  ]);

  return computeMetricsFromRawRgb(
    new Uint8Array(heroBuf.buffer, heroBuf.byteOffset, heroBuf.byteLength),
    new Uint8Array(refBuf.buffer, refBuf.byteOffset, refBuf.byteLength),
    width,
    height,
    edgeThreshold,
  );
}

/**
 * Maps normalized difference intensity `t` in `[0, 1]` to a vivid blue -> cyan -> yellow -> red RGB color.
 */
function sampleHeatmapRgb(t: number): [number, number, number] {
  const x = clamp(t, 0, 1);
  if (x < 0.33) {
    const u = x / 0.33;
    return [
      Math.round(18 + (22 - 18) * u),
      Math.round(42 + (192 - 42) * u),
      Math.round(168 + (226 - 168) * u),
    ];
  }
  if (x < 0.66) {
    const u = (x - 0.33) / 0.33;
    return [
      Math.round(22 + (252 - 22) * u),
      Math.round(192 + (222 - 192) * u),
      Math.round(226 + (34 - 226) * u),
    ];
  }
  const u = (x - 0.66) / 0.34;
  return [
    Math.round(252 + (238 - 252) * u),
    Math.round(222 + (28 - 222) * u),
    Math.round(34 + (28 - 34) * u),
  ];
}

function makePanelBadgeSvg(label: string, width: number, height: number): Buffer {
  const safe = label.replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="0" y="0" width="${width}" height="${height}" fill="rgba(10,12,16,0.92)" />
    <text x="12" y="21" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="13" font-weight="700" letter-spacing="1.0" fill="#f8fafc">${safe}</text>
  </svg>`;
  return Buffer.from(svg);
}

/**
 * Generates a 3-panel comparison PNG (`HERO RENDER | REFERENCE | PERCEPTUAL DIFF HEATMAP`)
 * with a blue -> yellow -> red perceptual difference heatmap overlay and embedded score header.
 */
export async function composePerceptualCompare(
  heroPngPath: string,
  refImagePath: string,
  outPath: string,
  panelW = 640,
  panelH = 480,
): Promise<PerceptualCompareResult> {
  const barH = 32;
  const safePanelW = Math.max(64, Math.round(panelW));
  const safePanelH = Math.max(barH + 32, Math.round(panelH));
  const imgH = safePanelH - barH;

  const [heroRaw, refRaw] = await Promise.all([
    sharp(heroPngPath)
      .resize(safePanelW, imgH, { fit: 'contain', background: BG_DARK })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer(),
    sharp(refImagePath)
      .resize(safePanelW, imgH, { fit: 'contain', background: BG_DARK })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer(),
  ]);

  const heroU8 = new Uint8Array(heroRaw.buffer, heroRaw.byteOffset, heroRaw.byteLength);
  const refU8 = new Uint8Array(refRaw.buffer, refRaw.byteOffset, refRaw.byteLength);
  const pixelCount = safePanelW * imgH;

  const metrics = computeMetricsFromRawRgb(
    heroU8,
    refU8,
    safePanelW,
    imgH,
    DEFAULT_EDGE_THRESHOLD,
  );

  // Build vivid blue -> yellow -> red difference heatmap blended over faint hero luminance underlay
  const heatRaw = Buffer.allocUnsafe(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 3;
    const hr = heroU8[o];
    const hg = heroU8[o + 1];
    const hb = heroU8[o + 2];
    const rr = refU8[o];
    const rg = refU8[o + 1];
    const rb = refU8[o + 2];

    const hLum = 0.2126 * hr + 0.7152 * hg + 0.0722 * hb;
    const rLum = 0.2126 * rr + 0.7152 * rg + 0.0722 * rb;
    const lumErr = Math.abs(hLum - rLum) / 255;
    const chromaErr =
      Math.hypot((hr - rr) * 0.6, (hg - rg) * 0.75, (hb - rb) * 0.45) / 255;
    const diffMag = clamp((0.55 * lumErr + 0.45 * chromaErr) * 2.1, 0, 1);

    const [mr, mg, mb] = sampleHeatmapRgb(diffMag);
    const blend = 0.74;
    const underlay = hLum * 0.85;
    heatRaw[o] = Math.round(mr * blend + underlay * (1 - blend));
    heatRaw[o + 1] = Math.round(mg * blend + underlay * (1 - blend));
    heatRaw[o + 2] = Math.round(mb * blend + underlay * (1 - blend));
  }

  const [heroPng, refPng, heatPng] = await Promise.all([
    sharp(heroRaw, { raw: { width: safePanelW, height: imgH, channels: 3 } }).png().toBuffer(),
    sharp(refRaw, { raw: { width: safePanelW, height: imgH, channels: 3 } }).png().toBuffer(),
    sharp(heatRaw, { raw: { width: safePanelW, height: imgH, channels: 3 } }).png().toBuffer(),
  ]);

  const totalW = safePanelW * 3;
  const heatLabel = `PERCEPTUAL DIFF HEATMAP (${Math.round(metrics.overallScore)}/100 · SSIM ${metrics.ssim.toFixed(2)})`;

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await sharp({
    create: {
      width: totalW,
      height: safePanelH,
      channels: 4,
      background: BG_DARK,
    },
  })
    .composite([
      { input: makePanelBadgeSvg('HERO RENDER', safePanelW, barH), left: 0, top: 0 },
      { input: makePanelBadgeSvg('REFERENCE', safePanelW, barH), left: safePanelW, top: 0 },
      { input: makePanelBadgeSvg(heatLabel, safePanelW, barH), left: safePanelW * 2, top: 0 },
      { input: heroPng, left: 0, top: barH },
      { input: refPng, left: safePanelW, top: barH },
      { input: heatPng, left: safePanelW * 2, top: barH },
    ])
    .png()
    .toFile(outPath);

  const stat = await fs.stat(outPath);
  return {
    path: outPath,
    width: totalW,
    height: safePanelH,
    bytes: stat.size,
    metrics,
  };
}
