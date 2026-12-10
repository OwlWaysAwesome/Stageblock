import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { getBoolFlag, getNonNegativeNumberFlag, parseArgv } from '../args.js';
import { packCard } from '../packCard.js';
import type { PackCardResult, PackPbrResult } from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

describe('stageblock args + pack-card + pack-pbr', () => {
  it('parses --no-tile boolean and zero-valued numeric flags', () => {
    const parsed = parseArgv([
      'pack-pbr',
      '--albedo',
      'a.png',
      '--height',
      'h.png',
      '--no-tile',
      '--metalness',
      '0',
      '--roughness-min',
      '0',
      '--bleed-px',
      '0',
    ]);
    assert.equal(getBoolFlag(parsed.flags, 'no-tile'), true);
    assert.equal(getNonNegativeNumberFlag(parsed.flags, 'metalness'), 0);
    assert.equal(getNonNegativeNumberFlag(parsed.flags, 'roughness-min'), 0);
    assert.equal(getNonNegativeNumberFlag(parsed.flags, 'bleed-px'), 0);

    assert.throws(() => {
      const neg = parseArgv(['pack-pbr', '--metalness', '-0.2']);
      getNonNegativeNumberFlag(neg.flags, 'metalness');
    });
  });

  it('pack-card rejects opaque PNGs and dilates leaf RGB over white transparent pixels after resize', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-card-'));
    try {
      // 1) Opaque RGB PNG (no alpha) must fail cleanly
      const opaquePath = path.join(tmpDir, 'opaque.png');
      const opaqueBuf = Buffer.alloc(64 * 64 * 3, 120);
      await sharp(opaqueBuf, { raw: { width: 64, height: 64, channels: 3 } })
        .png()
        .toFile(opaquePath);

      await assert.rejects(
        packCard({ inputPath: opaquePath, outDir: path.join(tmpDir, 'out') }),
        /does not contain an alpha channel/i,
      );

      // 2) RGBA green diamond leaf over pure WHITE transparent background (255,255,255,0)
      // Larger than target --size 128 to exercise resize + post-resize 4px dilation + transparent refill
      const w = 256;
      const h = 256;
      const rgba = Buffer.alloc(w * h * 4);
      const cx = w / 2;
      const cy = h / 2;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          const dist = Math.abs(x - cx) + Math.abs(y - cy);
          if (dist <= 62) {
            // Solid dark pine green
            rgba[idx] = 48;
            rgba[idx + 1] = 96;
            rgba[idx + 2] = 42;
            rgba[idx + 3] = 255;
          } else if (dist <= 68) {
            // Polluted pale-white fringe pixel (typical cutout edge artifact)
            rgba[idx] = 248;
            rgba[idx + 1] = 250;
            rgba[idx + 2] = 248;
            rgba[idx + 3] = 96;
          } else {
            // Pure white transparent canvas
            rgba[idx] = 255;
            rgba[idx + 1] = 255;
            rgba[idx + 2] = 255;
            rgba[idx + 3] = 0;
          }
        }
      }

      const cardInput = path.join(tmpDir, 'Pine Branch Raw.png');
      await sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
        .png()
        .toFile(cardInput);

      const outDir = path.join(tmpDir, 'assets');
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-card',
        cardInput,
        '--out',
        outDir,
        '--name',
        'pine_card',
        '--size',
        '128',
        '--bleed-px',
        '10',
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackCardResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.width, 128);
      assert.equal(res.height, 128);
      assert.equal(res.manifest.type, 'card');
      assert.equal(res.manifest.files.card, 'pine_card.webp');
      assert.equal(res.manifest.card?.alphaTest, 0.45);
      assert.equal(res.manifest.card?.doubleSide, true);
      assert.equal(res.manifest.card?.shadowMode, 'alphaTest');

      const outMeta = await sharp(res.outputPath).metadata();
      assert.equal(outMeta.hasAlpha, true);
      assert.equal(outMeta.width, 128);

      const { data: outData } = await sharp(res.outputPath).raw().toBuffer({ resolveWithObject: true });
      let zeroAlphaCount = 0;
      let nearWhiteZeroAlpha = 0;
      for (let i = 0; i < outData.length; i += 4) {
        const a = outData[i + 3];
        if (a === 0) {
          zeroAlphaCount++;
          if (outData[i] > 200 && outData[i + 1] > 200 && outData[i + 2] > 200) {
            nearWhiteZeroAlpha++;
          }
        }
      }
      assert.ok(zeroAlphaCount > 0, 'Expected transparent alpha=0 pixels');
      assert.equal(
        nearWhiteZeroAlpha,
        0,
        `Expected 0 white-bleed pixels in alpha===0 region after dilation & refill, found ${nearWhiteZeroAlpha}`,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr produces zero-DC-bias OpenGL normals, drops edge seam MAD cleanly, and matches texture manifest schema', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-pbr-'));
    try {
      const size = 256;
      const albedoBuf = Buffer.alloc(size * size * 3);
      // Use RGB height with a warm chroma cast to prove grayscale stripping works
      const heightBuf = Buffer.alloc(size * size * 3);

      for (let y = 0; y < size; y++) {
        const v = y / (size - 1);
        for (let x = 0; x < size; x++) {
          const u = x / (size - 1);
          const idx = (y * size + x) * 3;
          // Intentional sharp directional gradient across X & Y so initial L/R and T/B edge MAD is huge
          const pit =
            Math.hypot(x - 128, y - 128) < 22 || Math.hypot(x - 64, y - 180) < 12 ? -75 : 0;
          const base = Math.max(25, Math.min(240, Math.round(90 + u * 115 + v * 45 + pit)));

          albedoBuf[idx] = Math.min(255, base + 12);
          albedoBuf[idx + 1] = Math.min(255, base);
          albedoBuf[idx + 2] = Math.max(0, base - 14);

          const hVal = Math.max(10, Math.min(245, Math.round(110 + u * 90 + v * 35 + pit)));
          // Warm chroma cast in height input
          heightBuf[idx] = Math.min(255, hVal + 14);
          heightBuf[idx + 1] = hVal;
          heightBuf[idx + 2] = Math.max(0, hVal - 16);
        }
      }

      const albedoPath = path.join(tmpDir, 'stone_albedo.png');
      const heightPath = path.join(tmpDir, 'stone_height.png');
      await Promise.all([
        sharp(albedoBuf, { raw: { width: size, height: size, channels: 3 } }).png().toFile(albedoPath),
        sharp(heightBuf, { raw: { width: size, height: size, channels: 3 } }).png().toFile(heightPath),
      ]);

      const outDir = path.join(tmpDir, 'assets');
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--height',
        heightPath,
        '--out',
        outDir,
        '--name',
        'honed_stone',
        '--size',
        '256',
        '--metalness',
        '0',
        '--roughness-min',
        '0.45',
        '--roughness-max',
        '0.88',
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackPbrResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.tiled, true);
      assert.equal(res.manifest.id, 'honed_stone');
      assert.equal(res.manifest.type, 'texture');
      assert.equal(res.manifest.files.diffuse, 'honed_stone_diff.webp');
      assert.equal(res.manifest.files.normal, 'honed_stone_nor_gl.webp');
      assert.equal(res.manifest.files.arm, 'honed_stone_arm.webp');

      // Zero normal-map DC bias check on decoded WebP pixels
      const norPath = path.join(res.outputDir, res.manifest.files.normal!);
      const { data: norData } = await sharp(norPath).raw().toBuffer({ resolveWithObject: true });
      const nPx = size * size;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let i = 0; i < norData.length; i += 3) {
        sumR += norData[i];
        sumG += norData[i + 1];
        sumB += norData[i + 2];
      }
      const meanR = sumR / nPx;
      const meanG = sumG / nPx;
      const meanB = sumB / nPx;
      assert.ok(Math.abs(meanR - 128) <= 2, `Expected |meanR - 128| <= 2, got ${meanR.toFixed(2)}`);
      assert.ok(Math.abs(meanG - 128) <= 2, `Expected |meanG - 128| <= 2, got ${meanG.toFixed(2)}`);
      assert.ok(meanB > 220, `Expected upward tangent +Z meanB > 220, got ${meanB.toFixed(2)}`);

      // Seamless edge reduction check (both L/R and T/B dropped steeply)
      assert.ok(
        res.seamAfter.albedo.leftRightMad < res.seamBefore.albedo.leftRightMad * 0.25,
        `Expected large L/R seam drop, got ${res.seamBefore.albedo.leftRightMad} -> ${res.seamAfter.albedo.leftRightMad}`,
      );
      assert.ok(
        res.seamAfter.albedo.topBottomMad < res.seamBefore.albedo.topBottomMad * 0.25,
        `Expected large T/B seam drop, got ${res.seamBefore.albedo.topBottomMad} -> ${res.seamAfter.albedo.topBottomMad}`,
      );

      // Verify nearLossless 4:4:4 ARM B channel stays pinned cleanly at metalness=0
      const armPath = path.join(res.outputDir, res.manifest.files.arm!);
      const { data: armData } = await sharp(armPath).raw().toBuffer({ resolveWithObject: true });
      let maxMetal = 0;
      for (let i = 0; i < armData.length; i += 3) {
        if (armData[i + 2] > maxMetal) maxMetal = armData[i + 2];
      }
      assert.ok(maxMetal <= 2, `Expected metalness=0 channel without YUV bleed, got max=${maxMetal}`);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr detects running-bond masonry courses, supports --seam-mode masonry|none, and hits --max-kb budget', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-masonry-'));
    try {
      const size = 512;
      const albedoBuf = Buffer.alloc(size * size * 3);
      const heightBuf = Buffer.alloc(size * size);

      // Synthetic 7-course running-bond brick wall (odd course count so naive 50% roll splits row 3 in half!)
      const courseH = size / 7;
      for (let y = 0; y < size; y++) {
        const courseIdx = Math.floor(y / courseH);
        const yInCourse = y - courseIdx * courseH;
        const isHorizMortar = yInCourse < 4 || yInCourse > courseH - 4;
        const brickW = 128;
        const stagger = (courseIdx % 2) * (brickW / 2);

        for (let x = 0; x < size; x++) {
          const xInBrick = (x + stagger) % brickW;
          const isVertMortar = xInBrick < 3 || xInBrick > brickW - 3;
          const grain = ((x * 37 ^ y * 17) & 31) - 16;
          const isMortar = isHorizMortar || isVertMortar;

          const h = isMortar ? Math.max(12, 34 + (grain >> 1)) : Math.min(240, 200 + grain);
          heightBuf[y * size + x] = h;

          const o = (y * size + x) * 3;
          if (isMortar) {
            albedoBuf[o] = 148 + (grain >> 2);
            albedoBuf[o + 1] = 142 + (grain >> 2);
            albedoBuf[o + 2] = 134 + (grain >> 2);
          } else {
            albedoBuf[o] = Math.min(230, 178 + grain);
            albedoBuf[o + 1] = Math.min(210, 128 + grain);
            albedoBuf[o + 2] = Math.min(190, 96 + grain);
          }
        }
      }

      const albedoPath = path.join(tmpDir, 'brick_albedo.png');
      const heightPath = path.join(tmpDir, 'brick_height.png');
      await Promise.all([
        sharp(albedoBuf, { raw: { width: size, height: size, channels: 3 } }).png().toFile(albedoPath),
        sharp(heightBuf, { raw: { width: size, height: size, channels: 1 } }).png().toFile(heightPath),
      ]);

      // 1) Default toroidal mode detects masonry and warns with clear diagnostic
      const { stdout: torOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--height',
        heightPath,
        '--out',
        path.join(tmpDir, 'out-tor'),
        '--name',
        'brick_tor',
        '--size',
        '512',
        '--json',
      ]);
      const torRes = JSON.parse(torOut) as PackPbrResult;
      assert.equal(torRes.seamMode, 'toroidal');
      assert.equal(torRes.masonryDetected, true);
      assert.ok(
        (torRes.warnings ?? []).some((w) => w.includes('--seam-mode masonry')),
        `Expected masonry suggestion warning, got ${JSON.stringify(torRes.warnings)}`,
      );

      // 2) --seam-mode masonry + --max-kb 90 respects budget cleanly without masonry warning
      const { stdout: masOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--height',
        heightPath,
        '--out',
        path.join(tmpDir, 'out-mas'),
        '--name',
        'brick_mas',
        '--size',
        '512',
        '--seam-mode',
        'masonry',
        '--max-kb',
        '90',
        '--json',
      ]);
      const masRes = JSON.parse(masOut) as PackPbrResult;
      assert.equal(masRes.seamMode, 'masonry');
      assert.equal(masRes.masonryDetected, true);
      assert.equal(masRes.maxKb, 90);
      assert.ok(
        masRes.manifest.metrics.totalBytes <= 90 * 1024,
        `Expected totalBytes <= 90 KB, got ${(masRes.manifest.metrics.totalBytes / 1024).toFixed(1)} KB`,
      );

      // 3) --seam-mode none disables seam blending cleanly
      const { stdout: noneOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--height',
        heightPath,
        '--out',
        path.join(tmpDir, 'out-none'),
        '--name',
        'brick_none',
        '--size',
        '256',
        '--seam-mode',
        'none',
        '--json',
      ]);
      const noneRes = JSON.parse(noneOut) as PackPbrResult;
      assert.equal(noneRes.seamMode, 'none');
      assert.equal(noneRes.tiled, false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr --auto-height derives pixel-locked multi-band relief and detects masonry from albedo alone', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-auto-height-'));
    try {
      const size = 256;
      const albedoBuf = Buffer.alloc(size * size * 3);
      const courseH = size / 7;

      // Delit running-bond brick wall with mild brightness vignette drift across the image
      for (let y = 0; y < size; y++) {
        const courseIdx = Math.floor(y / courseH);
        const yInCourse = y - courseIdx * courseH;
        const isHorizMortar = yInCourse < 3 || yInCourse > courseH - 3;
        const brickW = 64;
        const stagger = (courseIdx % 2) * (brickW / 2);
        const vig = 1.0 - 0.12 * Math.hypot((y - size / 2) / size, 0.2);

        for (let x = 0; x < size; x++) {
          const xInBrick = (x + stagger) % brickW;
          const isVertMortar = xInBrick < 2 || xInBrick > brickW - 2;
          const grain = ((x * 29 ^ y * 13) & 15) - 8;
          const o = (y * size + x) * 3;
          if (isHorizMortar || isVertMortar) {
            albedoBuf[o] = Math.round(72 * vig);
            albedoBuf[o + 1] = Math.round(68 * vig);
            albedoBuf[o + 2] = Math.round(62 * vig);
          } else {
            albedoBuf[o] = Math.min(240, Math.round((186 + grain) * vig));
            albedoBuf[o + 1] = Math.min(220, Math.round((138 + grain) * vig));
            albedoBuf[o + 2] = Math.min(200, Math.round((108 + grain) * vig));
          }
        }
      }

      const albedoPath = path.join(tmpDir, 'delit_sandstone.png');
      await sharp(albedoBuf, { raw: { width: size, height: size, channels: 3 } })
        .png()
        .toFile(albedoPath);

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--auto-height',
        '--seam-mode',
        'masonry',
        '--name',
        'delit_sandstone',
        '--size',
        '256',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackPbrResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.autoHeight, true);
      assert.equal(res.heightInputPath, undefined);
      assert.equal(res.seamMode, 'masonry');
      assert.equal(res.masonryDetected, true);
      assert.ok(Math.abs(res.normalMeanRGB[0] - 128) <= 2);
      assert.ok(Math.abs(res.normalMeanRGB[1] - 128) <= 2);
      assert.ok(res.normalMeanRGB[2] > 210);
      assert.equal(res.manifest.files.normal, 'delit_sandstone_nor_gl.webp');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-card --chroma-key keys solid magenta AI JPG/PNG with despill and halo-free RGB dilation', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-chroma-card-'));
    try {
      const w = 192;
      const h = 192;
      const rgb = Buffer.alloc(w * h * 3);
      const cx = w / 2;
      const cy = h / 2;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 3;
          const dist = Math.hypot(x - cx, y - cy);
          if (dist <= 44) {
            // Solid green foliage interior
            rgb[idx] = 52;
            rgb[idx + 1] = 112;
            rgb[idx + 2] = 48;
          } else if (dist <= 50) {
            // Magenta-spilled boundary fringe simulating AI generator anti-aliased backdrop
            rgb[idx] = 165;
            rgb[idx + 1] = 74;
            rgb[idx + 2] = 158;
          } else {
            // Solid #ff00ff magenta background (with slight compression-like variance)
            rgb[idx] = 252;
            rgb[idx + 1] = 4;
            rgb[idx + 2] = 248;
          }
        }
      }

      const jpgPath = path.join(tmpDir, 'nano_banana_fern.jpg');
      await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
        .jpeg({ quality: 95 })
        .toFile(jpgPath);

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-card',
        jpgPath,
        '--chroma-key',
        '#ff00ff',
        '--name',
        'fern_keyed',
        '--size',
        '128',
        '--bleed-px',
        '8',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackCardResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.chromaKey, '#ff00ff');
      assert.equal(res.manifest.files.card, 'fern_keyed.webp');
      assert.ok(res.coveragePct > 10 && res.coveragePct < 55, `Unexpected coveragePct: ${res.coveragePct}`);

      const { data: outData } = await sharp(res.outputPath).raw().toBuffer({ resolveWithObject: true });
      let transparentCount = 0;
      let magentaHaloPixels = 0;
      for (let i = 0; i < outData.length; i += 4) {
        const r = outData[i];
        const g = outData[i + 1];
        const b = outData[i + 2];
        const a = outData[i + 3];
        if (a === 0) transparentCount++;
        // No opaque or transparent pixel should hold strong magenta spill (R>170, B>170, G<80)
        if (r > 170 && b > 170 && g < 80) {
          magentaHaloPixels++;
        }
      }
      assert.ok(transparentCount > 1000, 'Expected transparent keyed background');
      assert.equal(
        magentaHaloPixels,
        0,
        `Expected 0 magenta halo pixels after despill + dilation, found ${magentaHaloPixels}`,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
