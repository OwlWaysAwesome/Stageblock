import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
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

  it('pack-pbr accepts stylized-daylight and studio-showcase moods', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-moods-'));
    try {
      const size = 64;
      const rgb = Buffer.alloc(size * size * 3);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = (y * size + x) * 3;
          rgb[idx] = 248;
          rgb[idx + 1] = 140 + ((x * 3) % 80);
          rgb[idx + 2] = 190 + ((y * 2) % 50);
        }
      }
      const albedoPath = path.join(tmpDir, 'frosting.png');
      await sharp(rgb, { raw: { width: size, height: size, channels: 3 } })
        .png()
        .toFile(albedoPath);

      for (const mood of ['stylized-daylight', 'studio-showcase']) {
        const { stdout } = await execFileAsync(process.execPath, [
          CLI_ENTRY,
          'pack-pbr',
          '--albedo',
          albedoPath,
          '--auto-height',
          '--name',
          `frost_${mood.replace('-', '_')}`,
          '--size',
          '64',
          '--mood',
          mood,
          '--out',
          path.join(tmpDir, 'assets'),
          '--json',
        ]);
        const res = JSON.parse(stdout) as PackPbrResult;
        assert.equal(res.status, 'OK');
        assert.equal(res.autoHeight, true);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr --delight removes uneven low-frequency illumination while preserving local texture detail', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-delight-'));
    try {
      const size = 128;
      const rgb = Buffer.alloc(size * size * 3);

      // Synthetic stone texture with a strong directional illumination shadow ramp (0.38x -> 1.45x)
      // plus crisp high-frequency micro-grain detail
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const u = x / (size - 1);
          const v = y / (size - 1);
          const shadowField = 0.42 + 0.95 * u * 0.75 + 0.28 * Math.sin(v * Math.PI);
          const detail = ((x >> 2) + (y >> 2)) % 2 === 0 ? 18 : -18;
          const base = Math.max(20, Math.min(245, Math.round((138 + detail) * shadowField)));
          const o = (y * size + x) * 3;
          rgb[o] = Math.min(255, Math.round(base * 1.04));
          rgb[o + 1] = base;
          rgb[o + 2] = Math.max(0, Math.round(base * 0.92));
        }
      }

      const albedoPath = path.join(tmpDir, 'shadowed_stone.png');
      await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toFile(albedoPath);

      // Passing --delight alone without --height/--auto-height/--estimate-normals/--decal must still fail clearly
      await assert.rejects(
        execFileAsync(process.execPath, [
          CLI_ENTRY,
          'pack-pbr',
          '--albedo',
          albedoPath,
          '--delight',
          '--json',
        ]),
        (err: { code?: number; stdout?: string }) => {
          assert.equal(err.code, 1);
          const parsed = JSON.parse(err.stdout ?? '{}') as { status?: string; error?: string };
          assert.equal(parsed.status, 'ERROR');
          assert.ok(parsed.error?.includes('--height'));
          return true;
        },
      );

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--auto-height',
        '--delight',
        '--seam-mode',
        'none',
        '--name',
        'delit_stone',
        '--size',
        String(size),
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackPbrResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.delighted, true);
      assert.equal(res.inferenceSource, 'local-fallback');
      assert.equal(res.size, size);

      const diffPath = path.join(res.outputDir, res.manifest.files.diffuse!);
      const { data: outData, info } = await sharp(diffPath).raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, size);
      assert.equal(info.height, size);
      assert.equal(info.channels, 3);

      // Measure 4x4 coarse spatial block-mean luminance variance before vs after delighting
      const blockVariance = (buf: Uint8Array): number => {
        const grid = 4;
        const cell = size / grid;
        const means: number[] = [];
        for (let gy = 0; gy < grid; gy++) {
          for (let gx = 0; gx < grid; gx++) {
            let sum = 0;
            for (let y = gy * cell; y < (gy + 1) * cell; y++) {
              for (let x = gx * cell; x < (gx + 1) * cell; x++) {
                const o = (y * size + x) * 3;
                sum += 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
              }
            }
            means.push(sum / (cell * cell));
          }
        }
        const avg = means.reduce((a, b) => a + b, 0) / means.length;
        return means.reduce((a, b) => a + (b - avg) ** 2, 0) / means.length;
      };

      const inVar = blockVariance(rgb);
      const outVar = blockVariance(outData);
      assert.ok(
        outVar < inVar * 0.35,
        `Expected low-frequency illumination variance to drop sharply: ${inVar.toFixed(1)} -> ${outVar.toFixed(1)}`,
      );

      // Verify local checkerboard detail contrast survived delighting
      let highFreqDiffSum = 0;
      for (let y = 8; y < size - 8; y++) {
        for (let x = 8; x < size - 8; x++) {
          const o0 = (y * size + x) * 3;
          const o1 = (y * size + (x + 4)) * 3;
          highFreqDiffSum += Math.abs(outData[o0 + 1] - outData[o1 + 1]);
        }
      }
      const meanLocalContrast = highFreqDiffSum / ((size - 16) * (size - 16));
      assert.ok(meanLocalContrast > 8, `Expected preserved local texture detail, got contrast=${meanLocalContrast.toFixed(2)}`);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr --estimate-normals works standalone without --height or --auto-height', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-estnorm-'));
    try {
      const size = 128;
      const rgb = Buffer.alloc(size * size * 3);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const tileEdge = x % 32 < 3 || y % 32 < 3;
          const o = (y * size + x) * 3;
          const v = tileEdge ? 82 : 178 + ((x * 7 + y * 11) & 15);
          rgb[o] = v;
          rgb[o + 1] = Math.max(0, v - 12);
          rgb[o + 2] = Math.max(0, v - 22);
        }
      }
      const albedoPath = path.join(tmpDir, 'tiles.png');
      await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toFile(albedoPath);

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--estimate-normals',
        '--size',
        String(size),
        '--name',
        'estimated_tiles',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackPbrResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.normalsEstimated, true);
      assert.equal(res.inferenceSource, 'local-fallback');
      assert.equal(res.size, size);
      assert.ok(Math.abs(res.normalMeanRGB[0] - 128) <= 2);
      assert.ok(Math.abs(res.normalMeanRGB[1] - 128) <= 2);
      assert.ok(res.normalMeanRGB[2] > 210);

      for (const rel of [
        res.manifest.files.diffuse!,
        res.manifest.files.normal!,
        res.manifest.files.arm!,
      ]) {
        const meta = await sharp(path.join(res.outputDir, rel)).metadata();
        assert.equal(meta.format, 'webp');
        assert.equal(meta.width, size);
        assert.equal(meta.height, size);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr --decal generates non-tiling RGBA decals with edge bleed, neutral border normals, and supports --chroma-key and --alpha', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-decal-'));
    try {
      const size = 128;

      // 1) RGBA PNG with white transparent outer region
      const rgba = Buffer.alloc(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = (y * size + x) * 4;
          const dist = Math.hypot(x - size / 2, y - size / 2);
          if (dist <= 34) {
            rgba[idx] = 175;
            rgba[idx + 1] = 62;
            rgba[idx + 2] = 44;
            rgba[idx + 3] = 255;
          } else {
            rgba[idx] = 255;
            rgba[idx + 1] = 255;
            rgba[idx + 2] = 255;
            rgba[idx + 3] = 0;
          }
        }
      }
      const rgbaPath = path.join(tmpDir, 'crest_rgba.png');
      await sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).png().toFile(rgbaPath);

      const { stdout: rgbaOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        rgbaPath,
        '--decal',
        '--size',
        String(size),
        '--name',
        'wall_crest',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const rgbaRes = JSON.parse(rgbaOut) as PackPbrResult;
      assert.equal(rgbaRes.status, 'OK');
      assert.equal(rgbaRes.tiled, false);
      assert.equal(rgbaRes.seamMode, 'none');
      assert.equal(rgbaRes.decal?.enabled, true);
      assert.equal(rgbaRes.decal?.nonTiling, true);
      assert.equal(rgbaRes.decal?.wrapMode, 'clamp');
      assert.equal(rgbaRes.decal?.hasAlpha, true);
      assert.equal(rgbaRes.decal?.alphaTest, 0.05);
      assert.ok((rgbaRes.decal?.coveragePct ?? 0) > 15 && (rgbaRes.decal?.coveragePct ?? 100) < 40);
      assert.deepEqual(rgbaRes.manifest.decal, rgbaRes.decal);

      const diffPath = path.join(rgbaRes.outputDir, rgbaRes.manifest.files.diffuse!);
      const diffMeta = await sharp(diffPath).metadata();
      assert.equal(diffMeta.hasAlpha, true);
      assert.equal(diffMeta.width, size);

      const { data: diffPx } = await sharp(diffPath).raw().toBuffer({ resolveWithObject: true });
      const norPath = path.join(rgbaRes.outputDir, rgbaRes.manifest.files.normal!);
      const { data: norPx } = await sharp(norPath).raw().toBuffer({ resolveWithObject: true });

      let transparentNearEdgeWhiteCount = 0;
      let nonNeutralTransparentNormals = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          const a = diffPx[i * 4 + 3];
          if (a < 16) {
            const nr = norPx[i * 3];
            const ng = norPx[i * 3 + 1];
            const nb = norPx[i * 3 + 2];
            if (Math.abs(nr - 128) > 4 || Math.abs(ng - 128) > 4 || nb < 250) {
              nonNeutralTransparentNormals++;
            }
          }
          // Immediately outside the opaque radius (34..37px), dilated bleed should replace pure white
          const dist = Math.hypot(x - size / 2, y - size / 2);
          if (a === 0 && dist > 34.5 && dist < 37.5) {
            if (diffPx[i * 4] > 235 && diffPx[i * 4 + 1] > 235 && diffPx[i * 4 + 2] > 235) {
              transparentNearEdgeWhiteCount++;
            }
          }
        }
      }
      assert.equal(transparentNearEdgeWhiteCount, 0, 'Expected dilated decal border RGB without white bleed');
      assert.equal(nonNeutralTransparentNormals, 0, 'Expected neutral (128,128,255) normals where alpha < 16');

      // 2) --decal + --chroma-key #ff00ff
      const chromaRgb = Buffer.alloc(size * size * 3);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const o = (y * size + x) * 3;
          if (Math.abs(x - size / 2) <= 28 && Math.abs(y - size / 2) <= 28) {
            chromaRgb[o] = 64;
            chromaRgb[o + 1] = 132;
            chromaRgb[o + 2] = 74;
          } else {
            chromaRgb[o] = 255;
            chromaRgb[o + 1] = 0;
            chromaRgb[o + 2] = 255;
          }
        }
      }
      const chromaPath = path.join(tmpDir, 'emblem_magenta.png');
      await sharp(chromaRgb, { raw: { width: size, height: size, channels: 3 } }).png().toFile(chromaPath);

      const { stdout: chromaOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        chromaPath,
        '--decal',
        '--chroma-key',
        '#ff00ff',
        '--alpha-test',
        '0.2',
        '--size',
        String(size),
        '--name',
        'moss_patch',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const chromaRes = JSON.parse(chromaOut) as PackPbrResult;
      assert.equal(chromaRes.decal?.hasAlpha, true);
      assert.equal(chromaRes.decal?.alphaTest, 0.2);
      assert.equal(chromaRes.decal?.wrapMode, 'clamp');

      // 3) --decal + explicit --alpha mask
      const rgbPlain = Buffer.alloc(size * size * 3, 150);
      const maskGray = Buffer.alloc(size * size, 0);
      for (let y = 32; y < 96; y++) {
        for (let x = 32; x < 96; x++) {
          maskGray[y * size + x] = 255;
        }
      }
      const plainPath = path.join(tmpDir, 'plain.png');
      const alphaPath = path.join(tmpDir, 'mask.png');
      await Promise.all([
        sharp(rgbPlain, { raw: { width: size, height: size, channels: 3 } }).png().toFile(plainPath),
        sharp(maskGray, { raw: { width: size, height: size, channels: 1 } }).png().toFile(alphaPath),
      ]);

      const { stdout: alphaOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        plainPath,
        '--decal',
        '--alpha',
        alphaPath,
        '--size',
        String(size),
        '--name',
        'masked_decal',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const alphaRes = JSON.parse(alphaOut) as PackPbrResult;
      assert.equal(alphaRes.decal?.hasAlpha, true);
      assert.ok((alphaRes.decal?.coveragePct ?? 0) > 20 && (alphaRes.decal?.coveragePct ?? 100) < 30);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('pack-pbr supports mocked remote inference URL/env, remote fast-fail, and auto fallback', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pack-remote-'));
    const size = 64;
    const seenPaths: string[] = [];
    const seenAuths: Array<string | undefined> = [];
    let failServer = false;

    const delitPng = await sharp(
      Buffer.alloc(size * size * 3, 140),
      { raw: { width: size, height: size, channels: 3 } },
    ).png().toBuffer();

    const normalRaw = Buffer.alloc(size * size * 3);
    for (let i = 0; i < size * size; i++) {
      normalRaw[i * 3] = 128;
      normalRaw[i * 3 + 1] = 128;
      normalRaw[i * 3 + 2] = 255;
    }
    const normalPng = await sharp(normalRaw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
    const heightPng = await sharp(
      Buffer.alloc(size * size, 160),
      { raw: { width: size, height: size, channels: 1 } },
    ).png().toBuffer();

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        seenPaths.push(req.url ?? '');
        seenAuths.push(req.headers.authorization);
        if (failServer) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'GPU worker down' }));
          return;
        }
        if (req.url === '/delight') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ imageBase64: delitPng.toString('base64') }));
          return;
        }
        if (req.url === '/estimate-normals') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              normalBase64: normalPng.toString('base64'),
              heightBase64: heightPng.toString('base64'),
            }),
          );
          return;
        }
        res.writeHead(404).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const serverUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const albedoPath = path.join(tmpDir, 'input.png');
      await sharp(
        Buffer.alloc(size * size * 3, 120),
        { raw: { width: size, height: size, channels: 3 } },
      ).png().toFile(albedoPath);

      const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanEnv.STAGEBLOCK_PBR_INFERENCE_URL;
      delete cleanEnv.STAGEBLOCK_PBR_INFERENCE_TOKEN;

      // 1) --inference-mode remote without URL fails fast naming STAGEBLOCK_PBR_INFERENCE_URL
      await assert.rejects(
        execFileAsync(
          process.execPath,
          [
            CLI_ENTRY,
            'pack-pbr',
            '--albedo',
            albedoPath,
            '--estimate-normals',
            '--inference-mode',
            'remote',
            '--json',
          ],
          { env: cleanEnv },
        ),
        (err: { code?: number; stdout?: string }) => {
          assert.equal(err.code, 1);
          const parsed = JSON.parse(err.stdout ?? '{}') as { status?: string; error?: string };
          assert.equal(parsed.status, 'ERROR');
          assert.ok(parsed.error?.includes('STAGEBLOCK_PBR_INFERENCE_URL'));
          return true;
        },
      );

      // 2) --inference-url with --inference-mode remote
      const { stdout: flagOut } = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'pack-pbr',
          '--albedo',
          albedoPath,
          '--delight',
          '--estimate-normals',
          '--seam-mode',
          'none',
          '--inference-url',
          serverUrl,
          '--inference-mode',
          'remote',
          '--size',
          String(size),
          '--name',
          'remote_flag',
          '--out',
          path.join(tmpDir, 'out1'),
          '--json',
        ],
        { env: { ...cleanEnv, STAGEBLOCK_PBR_INFERENCE_TOKEN: 'pbr-tok' } },
      );
      const flagRes = JSON.parse(flagOut) as PackPbrResult;
      assert.equal(flagRes.status, 'OK');
      assert.equal(flagRes.inferenceSource, 'remote');
      assert.deepEqual(seenPaths, ['/delight', '/estimate-normals']);
      assert.deepEqual(seenAuths, ['Bearer pbr-tok', 'Bearer pbr-tok']);

      // 3) STAGEBLOCK_PBR_INFERENCE_URL env var in auto mode
      seenPaths.length = 0;
      const { stdout: envOut } = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'pack-pbr',
          '--albedo',
          albedoPath,
          '--estimate-normals',
          '--seam-mode',
          'none',
          '--size',
          String(size),
          '--name',
          'remote_env',
          '--out',
          path.join(tmpDir, 'out2'),
          '--json',
        ],
        { env: { ...cleanEnv, STAGEBLOCK_PBR_INFERENCE_URL: serverUrl } },
      );
      const envRes = JSON.parse(envOut) as PackPbrResult;
      assert.equal(envRes.inferenceSource, 'remote');
      assert.deepEqual(seenPaths, ['/estimate-normals']);

      // 4) --inference-mode auto falls back gracefully with warning when endpoint fails
      failServer = true;
      const { stdout: fallbackOut } = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'pack-pbr',
          '--albedo',
          albedoPath,
          '--delight',
          '--estimate-normals',
          '--inference-url',
          serverUrl,
          '--inference-mode',
          'auto',
          '--size',
          String(size),
          '--name',
          'auto_fallback',
          '--out',
          path.join(tmpDir, 'out3'),
          '--json',
        ],
        { env: cleanEnv },
      );
      const fallbackRes = JSON.parse(fallbackOut) as PackPbrResult;
      assert.equal(fallbackRes.status, 'OK');
      assert.equal(fallbackRes.inferenceSource, 'local-fallback');
      assert.ok(
        (fallbackRes.warnings ?? []).some((w) => w.toLowerCase().includes('fell back to local')),
        `Expected fallback warning, got ${JSON.stringify(fallbackRes.warnings)}`,
      );
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('regression: pack-pbr --decal + --seam-mode toroidal keeps opaque RGB colors pixel-locked with alphaMask', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-decal-toroidal-'));
    try {
      const size = 128;
      const rgb = Buffer.alloc(size * size * 3);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const o = (y * size + x) * 3;
          // Top-left patch = opaque GREEN, top-right patch = opaque BLUE, bottom half = magenta background
          if (y >= 16 && y < 48 && x >= 16 && x < 48) {
            rgb[o] = 40;
            rgb[o + 1] = 200;
            rgb[o + 2] = 60;
          } else if (y >= 16 && y < 48 && x >= 80 && x < 112) {
            rgb[o] = 40;
            rgb[o + 1] = 70;
            rgb[o + 2] = 210;
          } else {
            rgb[o] = 255;
            rgb[o + 1] = 0;
            rgb[o + 2] = 255;
          }
        }
      }

      const albedoPath = path.join(tmpDir, 'two_quad_decal.png');
      await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toFile(albedoPath);

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--decal',
        '--chroma-key',
        '#ff00ff',
        '--seam-mode',
        'toroidal',
        '--size',
        String(size),
        '--name',
        'decal_toroidal',
        '--out',
        path.join(tmpDir, 'assets'),
        '--json',
      ]);
      const res = JSON.parse(stdout) as PackPbrResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.seamMode, 'toroidal');
      assert.equal(res.decal?.hasAlpha, true);

      const diffPath = path.join(res.outputDir, res.manifest.files.diffuse!);
      const { data: diffPx } = await sharp(diffPath).raw().toBuffer({ resolveWithObject: true });

      let topOpaqueCount = 0;
      let bottomRightGreenCount = 0;
      let bottomLeftBlueCount = 0;
      let misalignedColorCount = 0;

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          const r = diffPx[i * 4];
          const g = diffPx[i * 4 + 1];
          const b = diffPx[i * 4 + 2];
          const a = diffPx[i * 4 + 3];
          if (a < 200) continue;

          if (y < 64) {
            topOpaqueCount++;
          } else if (x >= 64) {
            // Rolled from top-left GREEN
            if (g > r + 50 && g > b + 50) bottomRightGreenCount++;
            else misalignedColorCount++;
          } else {
            // Rolled from top-right BLUE
            if (b > r + 50 && b > g + 50) bottomLeftBlueCount++;
            else misalignedColorCount++;
          }
        }
      }

      assert.equal(topOpaqueCount, 0, `Expected opaque patches rolled to y>=64, found ${topOpaqueCount} at y<64`);
      assert.ok(bottomRightGreenCount > 400, `Expected green pixels at rolled bottom-right, got ${bottomRightGreenCount}`);
      assert.ok(bottomLeftBlueCount > 400, `Expected blue pixels at rolled bottom-left, got ${bottomLeftBlueCount}`);
      assert.equal(misalignedColorCount, 0, `Expected zero misaligned opaque pixels, got ${misalignedColorCount}`);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
