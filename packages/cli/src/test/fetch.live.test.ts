import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { fetchExternalAsset, searchAssets } from '../fetchers/index.js';
import { generateModel } from '../generateModel.js';
import { fetchAsset } from '../polyhaven.js';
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
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-fetch-live-'));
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

  it('rejects rusty/green metal for "brushed brass" and resolves "smooth concrete" cleanly on live Poly Haven', async () => {
    const brassRes = await fetchAsset({
      query: 'brushed brass',
      type: 'texture',
      outDir: path.join(tmpRoot, 'brass-out'),
      cacheDir,
    });
    assert.equal(brassRes.status, 'NO_MATCH', `Expected NO_MATCH for "brushed brass", got ${JSON.stringify(brassRes)}`);

    const concreteRes = await fetchAsset({
      query: 'smooth concrete',
      type: 'texture',
      res: '1k',
      outDir: path.join(tmpRoot, 'concrete-out'),
      cacheDir,
    });
    assert.equal(concreteRes.status, 'OK');
    assert.ok(
      !concreteRes.matchedId.includes('rust'),
      `Expected clean concrete texture, got "${concreteRes.matchedId}"`,
    );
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
    assert.ok(res.totalMB > 0.1);
    assert.ok(res.alternatives.length > 0 && res.alternatives.length <= 5);
  });

  it('searches and fetches a 1k CC0 texture from live ambientCG open endpoint', async () => {
    const searchRes = await searchAssets({
      source: 'ambientcg',
      query: 'bricks',
      type: 'texture',
      limit: 5,
      cacheDir,
    });
    assert.equal(searchRes.status, 'OK');
    assert.equal(searchRes.source, 'ambientcg');
    assert.ok(searchRes.candidates.length > 0, 'Expected ambientCG search results for "bricks"');

    const outDir = path.join(tmpRoot, 'ambientcg-tex-out');
    const fetchRes = await fetchExternalAsset({
      source: 'ambientcg',
      query: searchRes.candidates[0].id,
      type: 'texture',
      res: '1k',
      outDir,
      cacheDir,
    });
    assert.equal(fetchRes.status, 'OK');
    assert.equal(fetchRes.manifest.source, 'ambientcg');
    assert.equal(fetchRes.manifest.license, 'CC0');
    assert.ok(fetchRes.manifest.files.diffuse?.endsWith('_diff.webp'));
  });

  it('searches 3D models on live Smithsonian Open Access endpoint', async () => {
    const searchRes = await searchAssets({
      source: 'smithsonian',
      query: 'mammoth',
      type: 'model',
      limit: 5,
      cacheDir,
    });
    assert.equal(searchRes.status, 'OK');
    assert.equal(searchRes.source, 'smithsonian');
    assert.ok(searchRes.candidates.length > 0, 'Expected Smithsonian 3D model candidates');
    assert.ok(searchRes.candidates[0].downloadUrl, 'Expected downloadUrl on Smithsonian candidate');
  });

  it(
    'searches and fetches a model from live Sketchfab when SKETCHFAB_API_TOKEN is set',
    { skip: !process.env.SKETCHFAB_API_TOKEN },
    async () => {
      const searchRes = await searchAssets({
        source: 'sketchfab',
        query: 'crate',
        type: 'model',
        limit: 3,
        cacheDir,
      });
      assert.equal(searchRes.status, 'OK');
      assert.ok(searchRes.candidates.length > 0);
    },
  );

  it(
    'generates a model via live Meshy when MESHY_API_KEY is set',
    { skip: !process.env.MESHY_API_KEY },
    async () => {
      const imgPath = path.join(tmpRoot, 'live-meshy.png');
      await sharp(Buffer.alloc(64 * 64 * 3, 140), {
        raw: { width: 64, height: 64, channels: 3 },
      })
        .png()
        .toFile(imgPath);
      const res = await generateModel({
        imagePath: imgPath,
        provider: 'meshy',
        outDir: path.join(tmpRoot, 'live-meshy-out'),
      });
      assert.equal(res.status, 'OK');
      assert.equal(res.manifest.source, 'meshy');
    },
  );

  it(
    'generates a model via live Tripo when TRIPO_API_KEY is set',
    { skip: !process.env.TRIPO_API_KEY },
    async () => {
      const imgPath = path.join(tmpRoot, 'live-tripo.png');
      await sharp(Buffer.alloc(64 * 64 * 3, 140), {
        raw: { width: 64, height: 64, channels: 3 },
      })
        .png()
        .toFile(imgPath);
      const res = await generateModel({
        imagePath: imgPath,
        provider: 'tripo',
        outDir: path.join(tmpRoot, 'live-tripo-out'),
      });
      assert.equal(res.status, 'OK');
      assert.equal(res.manifest.source, 'tripo');
    },
  );

  it(
    'generates a model via live Hunyuan3D when HUNYUAN3D_API_KEY is set',
    { skip: !process.env.HUNYUAN3D_API_KEY },
    async () => {
      const imgPath = path.join(tmpRoot, 'live-hy.png');
      await sharp(Buffer.alloc(64 * 64 * 3, 140), {
        raw: { width: 64, height: 64, channels: 3 },
      })
        .png()
        .toFile(imgPath);
      const res = await generateModel({
        imagePath: imgPath,
        provider: 'hunyuan3d',
        outDir: path.join(tmpRoot, 'live-hy-out'),
      });
      assert.equal(res.status, 'OK');
      assert.equal(res.manifest.source, 'hunyuan3d');
    },
  );
});
