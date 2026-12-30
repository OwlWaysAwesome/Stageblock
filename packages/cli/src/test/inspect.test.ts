import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import type { CdpSessionAdapter } from '../cdp.js';
import {
  acquireWarmSession,
  closeAllWarmSessions,
  evictWarmSession,
  getWarmSessionCount,
} from '../cdpPool.js';
import {
  composeSideBySideCompare,
  computeInspectionCameras,
  DEFAULT_INSPECT_VIEWS,
  extractAuditDefectEntities,
  parseInspectViews,
  type SceneBoundsSummary,
} from '../inspect.js';

describe('stageblock inspect helpers', () => {
  it('parses default, custom, and diagnostic G-buffer inspect view lists and rejects invalid views', () => {
    assert.deepEqual(parseInspectViews(), [...DEFAULT_INSPECT_VIEWS]);
    assert.deepEqual(parseInspectViews('hero, closeup, hero, sheet'), ['hero', 'closeup', 'sheet']);
    assert.deepEqual(parseInspectViews('hero,depth,normals,albedo,roughness'), [
      'hero',
      'depth',
      'normals',
      'albedo',
      'roughness',
    ]);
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

  it('extractAuditDefectEntities extracts untextured mesh names instead of "(es)" and prioritizes floating/overlap defects', () => {
    // Regression: actual lens.ts warning contains "mesh(es)" before "detected (box_a, box_b):"
    const untextured = extractAuditDefectEntities({
      warnings: [
        'Untextured flat plastic mesh(es) detected (box_a, box_b): generate PBR textures via Nano Banana (stageblock generate-pbr / pack-pbr) + distanceDetail, or apply procedural weathering shaders if no image model is available',
      ],
    });
    assert.deepEqual(untextured, [
      { entity: 'box_a', reason: 'untextured' },
      { entity: 'box_b', reason: 'untextured' },
    ]);

    // Fallback format without "detected" skips "(es)" and ignores parentheticals after ':'
    const fallback = extractAuditDefectEntities({
      warnings: [
        'Untextured mesh(es) (WallLeft, WallRight): apply textures (ignored_after_colon)',
        'Untextured mesh(es): generate PBR (must_not_match_after_colon)',
      ],
    });
    assert.deepEqual(fallback, [
      { entity: 'WallLeft', reason: 'untextured' },
      { entity: 'WallRight', reason: 'untextured' },
    ]);

    // Priority order & deduplication up to maxCount
    const combined = extractAuditDefectEntities(
      {
        floating: [
          { name: 'SmallGapProp', gapMeters: 0.05 },
          { name: 'BigGapProp', gapMeters: 0.45 },
        ],
        overlaps: [{ a: 'BigGapProp', b: 'WallNorth', depthMeters: 0.22 }],
        warnings: ['Untextured flat plastic mesh(es) detected (WallNorth, RoofBeam): ...'],
      },
      3,
    );
    assert.deepEqual(combined, [
      { entity: 'BigGapProp', reason: 'floating' },
      { entity: 'SmallGapProp', reason: 'floating' },
      { entity: 'WallNorth', reason: 'overlap' },
    ]);
  });

  it('cdpPool serializes concurrent cold opens, avoids leaks on cancel/evict release, and recovers from failed/dead sessions', async () => {
    await closeAllWarmSessions();
    try {
      let openCount = 0;
      let closeCount = 0;
      const aliveFlags = new Map<number, boolean>();

      const makeOpener = (delayMs: number) => async (): Promise<CdpSessionAdapter> => {
        const id = ++openCount;
        aliveFlags.set(id, true);
        await new Promise((r) => setTimeout(r, delayMs));
        let closed = false;
        return {
          driver: 'chrome-cdp',
          consoleErrors: [],
          pageErrors: [],
          send: async () => ({}),
          evaluate: async <T,>(expr: string): Promise<T> => {
            if (expr === '1') {
              return (aliveFlags.get(id) && !closed ? 1 : 0) as unknown as T;
            }
            return null as unknown as T;
          },
          close: async () => {
            if (!closed) {
              closed = true;
              aliveFlags.set(id, false);
              closeCount++;
            }
          },
        };
      };

      // 1) Concurrent cold opens for the same key MUST spawn only 1 browser and reuse it sequentially
      const opener = makeOpener(35);
      const urlA = 'http://127.0.0.1:4191/scene';
      const p1 = acquireWarmSession({ url: urlA, width: 1280, height: 720, openSessionImpl: opener });
      const p2 = acquireWarmSession({ url: urlA, width: 1280, height: 720, openSessionImpl: opener });
      const p3 = acquireWarmSession({ url: urlA, width: 1280, height: 720, openSessionImpl: opener });

      const lease1 = await p1;
      assert.equal(openCount, 1);
      assert.equal(lease1.reused, false);
      assert.equal(getWarmSessionCount(), 1);

      await lease1.release();
      const lease2 = await p2;
      assert.equal(openCount, 1);
      assert.equal(lease2.reused, true);
      assert.equal(lease2.session, lease1.session);

      await lease2.release();
      const lease3 = await p3;
      assert.equal(openCount, 1);
      assert.equal(lease3.reused, true);
      assert.equal(lease3.session, lease1.session);
      await lease3.release();

      // 2) Dead session is evicted and reopened transparently
      aliveFlags.set(1, false);
      const leaseReopened = await acquireWarmSession({
        url: urlA,
        width: 1280,
        height: 720,
        openSessionImpl: makeOpener(5),
      });
      assert.equal(openCount, 2);
      assert.equal(closeCount, 1);
      assert.equal(leaseReopened.reused, false);
      await leaseReopened.release();
      await closeAllWarmSessions();
      assert.equal(getWarmSessionCount(), 0);
      assert.equal(closeCount, 2);

      // 3) Evicting/closing during an in-flight cold open prevents pool pollution and closes on release()
      openCount = 0;
      closeCount = 0;
      const urlB = 'http://127.0.0.1:4192/scene';
      const pInFlight = acquireWarmSession({
        url: urlB,
        width: 640,
        height: 360,
        openSessionImpl: makeOpener(35),
      });
      await new Promise((r) => setTimeout(r, 10));
      const evicted = await evictWarmSession(lease1.key.replace(urlA, urlB).replace('1280x720', '640x360'));
      assert.equal(evicted, true);
      const canceledLease = await pInFlight;
      assert.equal(getWarmSessionCount(), 0);
      assert.equal(closeCount, 0);
      await canceledLease.release();
      assert.equal(closeCount, 1, 'Canceled/superseded warm session must close cleanly on release()');

      // 4) Failed cold open wakes queued caller without deadlock
      let attempts = 0;
      const urlC = 'http://127.0.0.1:4193/scene';
      const flakyOpener = async (): Promise<CdpSessionAdapter> => {
        attempts++;
        await new Promise((r) => setTimeout(r, 15));
        if (attempts === 1) throw new Error('simulated chrome launch failure');
        return makeOpener(5)();
      };
      const pFail = acquireWarmSession({ url: urlC, width: 640, height: 360, openSessionImpl: flakyOpener });
      const pRecover = acquireWarmSession({ url: urlC, width: 640, height: 360, openSessionImpl: flakyOpener });
      await assert.rejects(pFail, /simulated chrome launch failure/);
      const recovered = await pRecover;
      assert.equal(recovered.reused, false);
      assert.equal(attempts, 2);
      await recovered.release();
    } finally {
      await closeAllWarmSessions();
      assert.equal(getWarmSessionCount(), 0);
    }
  });
});
