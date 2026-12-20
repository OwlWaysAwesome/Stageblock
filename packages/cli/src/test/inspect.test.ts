import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  composeSideBySideCompare,
  computeInspectionCameras,
  DEFAULT_INSPECT_VIEWS,
  parseInspectViews,
  type SceneBoundsSummary,
} from '../inspect.js';

describe('stageblock inspect helpers', () => {
  it('parses default and custom inspect view lists and rejects invalid views', () => {
    assert.deepEqual(parseInspectViews(), [...DEFAULT_INSPECT_VIEWS]);
    assert.deepEqual(parseInspectViews('hero, closeup, hero, sheet'), ['hero', 'closeup', 'sheet']);
    assert.throws(() => parseInspectViews('hero,nonexistent'), /Invalid inspect view/i);
  });

  it('computes deterministic multi-angle inspection cameras from scene bounds', () => {
    const bounds: SceneBoundsSummary = {
      hero: { min: [-4, 0, -3], max: [4, 6, 3], center: [0, 3, 0], size: [8, 6, 6] },
      content: { min: [-12, 0, -12], max: [12, 6, 12], center: [0, 3, 0], size: [24, 6, 24] },
      camera: { position: [0, 4, 14], target: [0, 3, 0], fov: 38 },
    };
    const cams = computeInspectionCameras(bounds);
    // orbit-left & orbit-right flank symmetrically on X with matching Y
    assert.ok(cams['orbit-left'].position[0] < -2);
    assert.ok(cams['orbit-right'].position[0] > 2);
    assert.equal(cams['orbit-left'].position[1], cams['orbit-right'].position[1]);
    // eye-level stands near human eye height (hero.min.y + 1.65)
    assert.equal(cams['eye-level'].position[1], 1.65);
    // closeup pulls significantly nearer than hero camera distance
    const heroDist = Math.hypot(0, 4 - 3, 14);
    const closeDist = Math.hypot(
      cams.closeup.position[0] - 0,
      cams.closeup.position[1] - 3,
      cams.closeup.position[2] - 0,
    );
    assert.ok(closeDist < heroDist * 0.65, `Expected closeup (${closeDist}) closer than hero (${heroDist})`);
  });

  it('composes a matched two-column side-by-side compare PNG with sharp', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-inspect-cmp-'));
    try {
      const heroPath = path.join(tmpDir, 'hero.png');
      const refPath = path.join(tmpDir, 'ref.png');
      const outPath = path.join(tmpDir, 'compare.png');

      await sharp({
        create: { width: 640, height: 360, channels: 4, background: { r: 240, g: 120, b: 160, alpha: 1 } },
      })
        .png()
        .toFile(heroPath);
      await sharp({
        create: { width: 400, height: 400, channels: 4, background: { r: 90, g: 170, b: 255, alpha: 1 } },
      })
        .png()
        .toFile(refPath);

      const cmp = await composeSideBySideCompare(heroPath, refPath, outPath, 400, 300);
      assert.equal(cmp.width, 800);
      assert.equal(cmp.height, 300);
      assert.ok(cmp.bytes > 0);
      const meta = await sharp(outPath).metadata();
      assert.equal(meta.width, 800);
      assert.equal(meta.height, 300);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
