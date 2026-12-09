import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { fetchAsset, rankCatalog, type PolyHavenCatalog } from '../polyhaven.js';
import type {
  AssetManifest,
  FetchNoMatchResult,
  FetchSuccessResult,
  FetchTooLargeResult,
} from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

describe('stageblock fetch (live Poly Haven)', () => {
  let tmpRoot = '';
  let cacheDir = '';

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-fetch-'));
    cacheDir = path.join(tmpRoot, 'cache');
  });

  after(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('returns NO_MATCH with exit 0 for mismatched model queries ("medieval dragon" & "italian cypress")', async () => {
    const outDir = path.join(tmpRoot, 'nomatch-out');

    const { stdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'fetch',
      'medieval dragon',
      '--type',
      'model',
      '--out',
      outDir,
      '--cache-dir',
      cacheDir,
      '--json',
    ]);

    const res = JSON.parse(stdout) as FetchNoMatchResult;
    assert.equal(res.status, 'NO_MATCH');
    assert.equal(res.query, 'medieval dragon');
    assert.equal(res.type, 'model');
    assert.ok(Array.isArray(res.topCandidates));
    assert.equal(res.topCandidates.length, 5, 'NO_MATCH must return top-5 candidates');

    // Ensure nothing was downloaded into outDir
    let outExists = true;
    try {
      await fs.access(outDir);
    } catch {
      outExists = false;
    }
    assert.equal(outExists, false, 'NO_MATCH must not create output files');

    const cypressRes = await fetchAsset({
      query: 'italian cypress',
      type: 'model',
      outDir,
      cacheDir,
    });
    assert.equal(cypressRes.status, 'NO_MATCH');
  });

  it('fetches a 1k CC0 HDRI (.hdr) and emits manifest', async () => {
    const outDir = path.join(tmpRoot, 'hdri-out');
    const res = await fetchAsset({
      query: 'sunset',
      type: 'hdri',
      res: '1k',
      outDir,
      cacheDir,
    });

    assert.equal(res.status, 'OK');
    assert.equal(res.manifest.type, 'hdri');
    assert.equal(res.manifest.source, 'polyhaven');
    assert.equal(res.manifest.license, 'CC0');
    assert.ok(res.manifest.files.hdri?.endsWith('.hdr'));
    assert.ok(res.manifest.metrics.totalBytes > 10_000);
    assert.equal(res.manifest.metrics.resolution, '1k');

    const hdriPath = path.join(outDir, res.manifest.files.hdri!);
    const stat = await fs.stat(hdriPath);
    assert.equal(stat.size, res.manifest.metrics.totalBytes);
  });

  it('fetches a 1k CC0 texture and converts diff/nor_gl/arm to <=1024px WebP', async () => {
    const outDir = path.join(tmpRoot, 'tex-out');
    const res = await fetchAsset({
      query: 'cobblestone',
      type: 'texture',
      res: '1k',
      outDir,
      cacheDir,
    });

    assert.equal(res.status, 'OK');
    const m = res.manifest;
    assert.equal(m.type, 'texture');
    assert.equal(m.source, 'polyhaven');
    assert.equal(m.license, 'CC0');
    assert.ok(m.files.diffuse?.endsWith('_diff.webp'));
    assert.ok(m.files.normal?.endsWith('_nor_gl.webp'));
    assert.ok(m.files.arm?.endsWith('_arm.webp'));

    for (const rel of [m.files.diffuse!, m.files.normal!, m.files.arm!]) {
      const full = path.join(res.outputDir, rel);
      const meta = await sharp(full).metadata();
      assert.equal(meta.format, 'webp');
      assert.ok((meta.width ?? 9999) <= 1024 && (meta.height ?? 9999) <= 1024);
    }

    const diskManifest = JSON.parse(
      await fs.readFile(res.manifestPath, 'utf8'),
    ) as AssetManifest;
    assert.deepEqual(diskManifest, m);
  });

  it('fetches boulder_01 model and shrinks from ~5.7MB down to <1MB with max-tris 4000', async () => {
    const outDir = path.join(tmpRoot, 'model-out');
    const { stdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'fetch',
      'boulder_01',
      '--type',
      'model',
      '--res',
      '1k',
      '--max-tris',
      '4000',
      '--height',
      '1.5',
      '--out',
      outDir,
      '--cache-dir',
      cacheDir,
      '--json',
    ]);

    const res = JSON.parse(stdout) as FetchSuccessResult;
    assert.equal(res.status, 'OK');
    assert.equal(res.matchedId, 'boulder_01');
    assert.equal(res.manifest.id, 'boulder_01');
    assert.equal(res.manifest.source, 'polyhaven');
    assert.equal(res.manifest.type, 'model');
    assert.equal(res.manifest.license, 'CC0');
    assert.equal(res.manifest.files.glb, 'boulder_01.glb');
    assert.ok(
      res.manifest.metrics.totalBytes < 1_000_000,
      `Expected boulder_01 < 1MB, got ${res.manifest.metrics.totalBytes} bytes`,
    );
    assert.ok((res.rawBytes ?? 0) > 4_000_000, `Expected raw boulder_01 > 4MB, got ${res.rawBytes}`);
    assert.equal(res.manifest.bounds?.min[1], 0);
    assert.ok(Math.abs((res.manifest.bounds?.size[1] ?? 0) - 1.5) < 0.02);

    const glbStat = await fs.stat(path.join(outDir, 'boulder_01.glb'));
    assert.equal(glbStat.size, res.manifest.metrics.totalBytes);

    // Log exact verified compression numbers for visibility in test output
    console.log(
      `[boulder_01 metrics] raw=${res.rawBytes} B (${((res.rawBytes ?? 0) / 1048576).toFixed(2)} MB) -> glb=${res.manifest.metrics.totalBytes} B (${(res.manifest.metrics.totalBytes / 1024).toFixed(1)} KB), tris=${res.beforeTriangles} -> ${res.manifest.metrics.triangles}, textures=${res.manifest.metrics.textures}, bounds=${JSON.stringify(res.manifest.bounds?.size)}`,
    );
  });

  it('aborts cleanly with status TOO_LARGE and up to 5 alternatives when asset exceeds --max-download-mb', async () => {
    const outDir = path.join(tmpRoot, 'too-large-out');
    const { stdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'fetch',
      'boulder_01',
      '--type',
      'model',
      '--res',
      '1k',
      '--max-download-mb',
      '0.1',
      '--out',
      outDir,
      '--cache-dir',
      cacheDir,
      '--json',
    ]);

    const res = JSON.parse(stdout) as FetchTooLargeResult;
    assert.equal(res.status, 'TOO_LARGE');
    assert.equal(res.id, 'boulder_01');
    assert.equal(res.type, 'model');
    assert.equal(res.maxDownloadMb, 0.1);
    assert.ok(res.totalMB > 0.1, `Expected totalMB > 0.1, got ${res.totalMB}`);
    assert.ok(res.message.includes('boulder_01'));
    assert.ok(
      res.alternatives.length > 0 && res.alternatives.length <= 5,
      `Expected 1..5 alternatives, got ${res.alternatives.length}`,
    );
    for (const alt of res.alternatives) {
      assert.notEqual(alt.id, 'boulder_01');
      assert.ok(typeof alt.id === 'string' && alt.id.length > 0);
      assert.ok(typeof alt.name === 'string' && alt.name.length > 0);
      assert.ok(typeof alt.score === 'number');
      assert.ok(Array.isArray(alt.categories));
    }

    let outExists = true;
    try {
      await fs.access(outDir);
    } catch {
      outExists = false;
    }
    assert.equal(outExists, false, 'TOO_LARGE must abort before writing output files');
  });
});

describe('rankCatalog synonyms and NO_MATCH top-5 guarantee', () => {
  const sampleCatalog: PolyHavenCatalog = {
    marble_01: {
      name: 'Marble 01',
      type: 1,
      categories: ['stone'],
      tags: ['marble', 'polished', 'stone'],
      download_count: 50000,
    },
    brushed_bronze_02: {
      name: 'Brushed Bronze 02',
      type: 1,
      categories: ['metal'],
      tags: ['bronze', 'metal', 'brushed'],
      download_count: 42000,
    },
    wood_planks_01: {
      name: 'Wood Planks 01',
      type: 1,
      categories: ['wood'],
      tags: ['wood', 'planks'],
      download_count: 80000,
    },
    asphalt_02: {
      name: 'Asphalt 02',
      type: 1,
      categories: ['concrete', 'road'],
      tags: ['road', 'tarmac'],
      download_count: 35000,
    },
    plaster_wall_01: {
      name: 'Plaster Wall 01',
      type: 1,
      categories: ['plaster'],
      tags: ['stucco', 'wall'],
      download_count: 25000,
    },
    mossy_rock_01: {
      name: 'Mossy Rock 01',
      type: 1,
      categories: ['rock'],
      tags: ['moss', 'rock', 'lichen'],
      download_count: 60000,
    },
  };

  it('expands material synonyms so travertine and brass match real PBR textures', () => {
    const travertine = rankCatalog(sampleCatalog, 'travertine', 'texture');
    assert.equal(travertine.matched, true);
    assert.equal(travertine.best?.id, 'marble_01');

    const brass = rankCatalog(sampleCatalog, 'brass', 'texture');
    assert.equal(brass.matched, true);
    assert.equal(brass.best?.id, 'brushed_bronze_02');

    const timber = rankCatalog(sampleCatalog, 'timber', 'texture');
    assert.equal(timber.matched, true);
    assert.equal(timber.best?.id, 'wood_planks_01');
  });

  it('guarantees non-empty top-5 topCandidates on NO_MATCH even with zero matching tokens', () => {
    const zeroHit = rankCatalog(sampleCatalog, 'zzz_quantum_unicorn', 'model');
    assert.equal(zeroHit.matched, false);
    assert.equal(zeroHit.topCandidates.length, 5);
    // Should be ordered by download_count fallback
    assert.equal(zeroHit.topCandidates[0].id, 'wood_planks_01');

    const emptyQuery = rankCatalog(sampleCatalog, '   ', 'texture');
    assert.equal(emptyQuery.matched, false);
    assert.equal(emptyQuery.topCandidates.length, 5);
  });
});
