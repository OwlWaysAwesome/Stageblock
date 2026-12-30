import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  composePerceptualCompare,
  computePerceptualDiffMetrics,
} from '../perceptualDiff.js';

/**
 * Generates a deterministic RGB PNG with a sky/ground gradient, crisp architectural silhouette,
 * and contrasting window rectangle so SSIM, Sobel edges, CIELAB palette, and luma percentiles
 * all carry realistic visual structure.
 */
async function writeSyntheticScenePng(
  filePath: string,
  opts: {
    width?: number;
    height?: number;
    skyTop?: [number, number, number];
    skyBot?: [number, number, number];
    ground?: [number, number, number];
    boxColor?: [number, number, number];
    windowColor?: [number, number, number];
    boxOffsetX?: number;
  } = {},
): Promise<void> {
  const width = opts.width ?? 320;
  const height = opts.height ?? 240;
  const skyTop = opts.skyTop ?? [22, 46, 98];
  const skyBot = opts.skyBot ?? [115, 162, 212];
  const ground = opts.ground ?? [64, 74, 58];
  const boxColor = opts.boxColor ?? [192, 186, 174];
  const windowColor = opts.windowColor ?? [246, 206, 112];
  const boxOffsetX = opts.boxOffsetX ?? 0;

  const horizonY = Math.floor(height * 0.58);
  const bx0 = Math.floor(width * 0.28) + boxOffsetX;
  const bx1 = Math.floor(width * 0.68) + boxOffsetX;
  const by0 = Math.floor(height * 0.24);
  const by1 = Math.floor(height * 0.78);

  const wx0 = bx0 + Math.floor((bx1 - bx0) * 0.25);
  const wx1 = bx0 + Math.floor((bx1 - bx0) * 0.75);
  const wy0 = by0 + Math.floor((by1 - by0) * 0.22);
  const wy1 = by0 + Math.floor((by1 - by0) * 0.56);

  const raw = Buffer.allocUnsafe(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r: number;
      let g: number;
      let b: number;

      if (x >= wx0 && x < wx1 && y >= wy0 && y < wy1) {
        [r, g, b] = windowColor;
      } else if (x >= bx0 && x < bx1 && y >= by0 && y < by1) {
        [r, g, b] = boxColor;
      } else if (y < horizonY) {
        const t = y / Math.max(1, horizonY - 1);
        r = Math.round(skyTop[0] + (skyBot[0] - skyTop[0]) * t);
        g = Math.round(skyTop[1] + (skyBot[1] - skyTop[1]) * t);
        b = Math.round(skyTop[2] + (skyBot[2] - skyTop[2]) * t);
      } else {
        const t = (y - horizonY) / Math.max(1, height - horizonY - 1);
        r = Math.round(ground[0] * (1 - 0.25 * t));
        g = Math.round(ground[1] * (1 - 0.25 * t));
        b = Math.round(ground[2] * (1 - 0.25 * t));
      }

      const o = (y * width + x) * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }

  await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(filePath);
}

/**
 * Generates crisp high-contrast stripes (vertical or horizontal) with identical 50/50 palette
 * so edge orientation mismatch can be isolated cleanly from color palette shifts.
 */
async function writeStripesPng(
  filePath: string,
  orientation: 'vertical' | 'horizontal',
  width = 240,
  height = 180,
): Promise<void> {
  const raw = Buffer.allocUnsafe(width * height * 3);
  const band = 16;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = orientation === 'vertical' ? Math.floor(x / band) : Math.floor(y / band);
      const val = idx % 2 === 0 ? 28 : 228;
      const o = (y * width + x) * 3;
      raw[o] = val;
      raw[o + 1] = val;
      raw[o + 2] = val;
    }
  }
  await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(filePath);
}

describe('perceptualDiff', () => {
  it('scores identical images near perfection (ssim ~ 1, edgeIoU ~ 1, paletteDeltaE ~ 0, overallScore >= 95)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pdiff-ident-'));
    try {
      const heroPath = path.join(tmpDir, 'hero.png');
      const refPath = path.join(tmpDir, 'ref.png');
      await writeSyntheticScenePng(heroPath);
      await fs.copyFile(heroPath, refPath);

      const metrics = await computePerceptualDiffMetrics(heroPath, refPath);
      assert.equal(metrics.width, 320);
      assert.equal(metrics.height, 240);
      assert.ok(metrics.ssim >= 0.999, `expected ssim ~ 1.0, got ${metrics.ssim}`);
      assert.ok(metrics.edgeIoU >= 0.999, `expected edgeIoU ~ 1.0, got ${metrics.edgeIoU}`);
      assert.ok(metrics.paletteDeltaE <= 0.01, `expected paletteDeltaE ~ 0, got ${metrics.paletteDeltaE}`);
      assert.equal(metrics.lumaDiffMean, 0);
      assert.equal(metrics.rgbDiffMean, 0);
      assert.equal(metrics.contrastDelta, 0);
      assert.ok(metrics.overallScore >= 95, `expected overallScore >= 95, got ${metrics.overallScore}`);
      assert.ok(metrics.heroLumaPercentiles, 'expected heroLumaPercentiles to be present');
      assert.ok(
        metrics.heroLumaPercentiles.p5 <= metrics.heroLumaPercentiles.p50 &&
          metrics.heroLumaPercentiles.p50 <= metrics.heroLumaPercentiles.p95,
      );
      assert.deepEqual(metrics.heroLumaPercentiles, metrics.refLumaPercentiles);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('penalizes recolored and spatially shifted images with lower SSIM, lower edgeIoU, and higher paletteDeltaE', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pdiff-shift-'));
    try {
      const basePath = path.join(tmpDir, 'base.png');
      const recoloredPath = path.join(tmpDir, 'recolored.png');
      const shiftedPath = path.join(tmpDir, 'shifted.png');

      await writeSyntheticScenePng(basePath);
      await writeSyntheticScenePng(recoloredPath, {
        skyTop: [180, 32, 84],
        skyBot: [244, 148, 52],
        ground: [92, 42, 34],
        boxColor: [56, 48, 72],
        windowColor: [48, 224, 210],
      });
      await writeSyntheticScenePng(shiftedPath, {
        boxOffsetX: 84,
      });

      const identical = await computePerceptualDiffMetrics(basePath, basePath);
      const recolored = await computePerceptualDiffMetrics(basePath, recoloredPath);
      const shifted = await computePerceptualDiffMetrics(basePath, shiftedPath);

      assert.ok(
        recolored.paletteDeltaE > 20,
        `expected high paletteDeltaE for recolored scene, got ${recolored.paletteDeltaE}`,
      );
      assert.ok(
        recolored.ssim < 0.85,
        `expected lower SSIM for recolored scene, got ${recolored.ssim}`,
      );
      assert.ok(
        recolored.overallScore < identical.overallScore - 20,
        `expected recolored overallScore (${recolored.overallScore}) well below identical (${identical.overallScore})`,
      );

      assert.ok(
        shifted.ssim < 0.85,
        `expected lower SSIM for shifted silhouette, got ${shifted.ssim}`,
      );
      assert.ok(
        shifted.edgeIoU < 0.65,
        `expected lower edgeIoU for shifted silhouette, got ${shifted.edgeIoU}`,
      );
      assert.ok(shifted.overallScore < identical.overallScore - 15);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects high-contrast edge/silhouette mismatch even when palette distributions match', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pdiff-edges-'));
    try {
      const vertPath = path.join(tmpDir, 'vert.png');
      const horizPath = path.join(tmpDir, 'horiz.png');
      await writeStripesPng(vertPath, 'vertical');
      await writeStripesPng(horizPath, 'horizontal');

      const metrics = await computePerceptualDiffMetrics(vertPath, horizPath, {
        width: 160,
        height: 120,
        edgeThreshold: 0.12,
      });

      assert.equal(metrics.width, 160);
      assert.equal(metrics.height, 120);
      assert.ok(
        metrics.paletteDeltaE < 5,
        `expected near-zero paletteDeltaE for matched grayscale stripes, got ${metrics.paletteDeltaE}`,
      );
      assert.ok(
        metrics.edgeIoU < 0.35,
        `expected low edgeIoU for orthogonal high-contrast stripes, got ${metrics.edgeIoU}`,
      );
      assert.ok(
        metrics.ssim < 0.4,
        `expected low SSIM for orthogonal high-contrast stripes, got ${metrics.ssim}`,
      );
      assert.ok(metrics.overallScore < 65, `expected low overallScore, got ${metrics.overallScore}`);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('composePerceptualCompare generates a valid 3-panel PNG (width = panelW * 3, height = panelH) with heatmap signal', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pdiff-compose-'));
    try {
      const heroPath = path.join(tmpDir, 'hero.png');
      const diffRefPath = path.join(tmpDir, 'diff-ref.png');
      const outSamePath = path.join(tmpDir, 'out', 'compare-same.png');
      const outDiffPath = path.join(tmpDir, 'out', 'compare-diff.png');

      await writeSyntheticScenePng(heroPath);
      await writeSyntheticScenePng(diffRefPath, {
        skyTop: [220, 40, 40],
        skyBot: [255, 220, 60],
        boxColor: [24, 24, 30],
        boxOffsetX: 70,
      });

      const panelW = 320;
      const panelH = 272; // 240px image area + 32px badge bar matches 320x240 aspect ratio
      const sameRes = await composePerceptualCompare(heroPath, heroPath, outSamePath, panelW, panelH);
      const diffRes = await composePerceptualCompare(heroPath, diffRefPath, outDiffPath, panelW, panelH);

      assert.equal(sameRes.path, outSamePath);
      assert.equal(sameRes.width, panelW * 3);
      assert.equal(sameRes.height, panelH);
      assert.ok(sameRes.bytes > 0);
      assert.ok(sameRes.metrics.overallScore >= 95);

      assert.equal(diffRes.path, outDiffPath);
      assert.equal(diffRes.width, panelW * 3);
      assert.equal(diffRes.height, panelH);
      assert.ok(diffRes.bytes > 0);
      assert.ok(diffRes.metrics.overallScore < sameRes.metrics.overallScore - 20);

      // Verify encoded PNG metadata on disk via sharp
      const meta = await sharp(outDiffPath).metadata();
      assert.equal(meta.format, 'png');
      assert.equal(meta.width, panelW * 3);
      assert.equal(meta.height, panelH);

      // Verify right-third heatmap panel shifts visibly hotter (higher red mean) on divergent inputs
      const extractHeatmapRedMean = async (pngPath: string): Promise<number> => {
        const buf = await sharp(pngPath)
          .extract({ left: panelW * 2, top: 32, width: panelW, height: panelH - 32 })
          .removeAlpha()
          .raw()
          .toBuffer();
        let redSum = 0;
        const count = buf.length / 3;
        for (let i = 0; i < buf.length; i += 3) {
          redSum += buf[i];
        }
        return redSum / count;
      };

      const sameRedMean = await extractHeatmapRedMean(outSamePath);
      const diffRedMean = await extractHeatmapRedMean(outDiffPath);
      assert.ok(
        diffRedMean > sameRedMean + 40,
        `expected diff heatmap red mean (${diffRedMean.toFixed(1)}) > same (${sameRedMean.toFixed(1)}) + 40`,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
