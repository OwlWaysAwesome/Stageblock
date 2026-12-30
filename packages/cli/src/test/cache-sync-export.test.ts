import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  clearCache,
  computeCacheKey,
  getCacheStatus,
  resolveCacheDir,
  restoreFromCache,
  saveToCache,
} from '../cache.js';
import { exportProject } from '../exportScene.js';
import {
  DEFAULT_OPENAI_IMAGE_MODEL,
  generatePbr,
  inferMaterialPbrPriors,
} from '../generatePbr.js';
import { createConfiguredIO } from '../ingest.js';
import { syncBlocks } from '../sync.js';

/**
 * Generates a small procedural textured PNG buffer for mocked PBR provider responses.
 */
async function makeProceduralAlbedoPng(size = 64): Promise<Buffer> {
  const raw = Buffer.allocUnsafe(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const wave = Math.sin(x * 0.35) * Math.cos(y * 0.25);
      const grain = ((x * 37 + y * 73) % 29) - 14;
      const base = Math.max(20, Math.min(235, Math.round(140 + wave * 28 + grain)));
      const o = (y * size + x) * 3;
      raw[o] = base;
      raw[o + 1] = Math.max(15, base - 12);
      raw[o + 2] = Math.max(10, base - 26);
    }
  }
  return sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}

describe('cache.ts content-addressed disk cache', () => {
  it('computes deterministic canonical keys invariant to object key order and undefined fields', () => {
    const keyA = computeCacheKey('generate-pbr', {
      prompt: 'weathered cedar',
      size: 512,
      nested: { z: 1, a: [true, -0, 'x'], ignored: undefined },
    });
    const keyB = computeCacheKey('generate-pbr', {
      nested: { a: [true, 0, 'x'], z: 1 },
      size: 512,
      prompt: 'weathered cedar',
      extraUndef: undefined,
    });
    const keyOtherNs = computeCacheKey('fetch-geo', {
      nested: { a: [true, 0, 'x'], z: 1 },
      size: 512,
      prompt: 'weathered cedar',
    });
    const keyOtherVal = computeCacheKey('generate-pbr', {
      nested: { a: [true, 0, 'y'], z: 1 },
      size: 512,
      prompt: 'weathered cedar',
    });

    assert.equal(keyA, keyB, 'key order, -0, and undefined properties must hash identically');
    assert.match(keyA, /^generate-pbr-[0-9a-f]{64}$/);
    assert.notEqual(keyA, keyOtherNs);
    assert.notEqual(keyA, keyOtherVal);
  });

  it('saves, restores (hit/miss + corruption guard), reports status, and clears by namespace or globally', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-cache-test-'));
    try {
      const cacheDir = path.join(tmpRoot, 'cache');
      const srcDir1 = path.join(tmpRoot, 'src1');
      const srcDir2 = path.join(tmpRoot, 'src2');
      const destDir = path.join(tmpRoot, 'dest');

      assert.equal(resolveCacheDir({ cacheDir }), path.resolve(cacheDir));
      assert.equal(
        resolveCacheDir({ env: { STAGEBLOCK_CACHE_DIR: cacheDir } }),
        path.resolve(cacheDir),
      );

      // Empty cache status & miss
      const emptyStatus = await getCacheStatus({ cacheDir });
      assert.equal(emptyStatus.status, 'OK');
      assert.equal(emptyStatus.exists, false);
      assert.equal(emptyStatus.entryCount, 0);

      const keyPbr = computeCacheKey('generate-pbr', { id: 'stone-1' });
      const keyGeo = computeCacheKey('fetch-geo', { id: 'tile-42' });

      const miss = await restoreFromCache(keyPbr, destDir, { cacheDir });
      assert.equal(miss.hit, false);
      assert.deepEqual(miss.files, []);

      // Save two entries under distinct namespaces
      await fs.mkdir(path.join(srcDir1, 'nested'), { recursive: true });
      await fs.writeFile(path.join(srcDir1, 'stone.manifest.json'), '{"id":"stone-1"}\n', 'utf8');
      await fs.writeFile(path.join(srcDir1, 'nested', 'albedo.bin'), Buffer.from([1, 2, 3, 4]));

      await fs.mkdir(srcDir2, { recursive: true });
      await fs.writeFile(path.join(srcDir2, 'context.json'), '{"buildings":12}\n', 'utf8');

      const save1 = await saveToCache(keyPbr, srcDir1, { prompt: 'stone' }, { cacheDir });
      assert.equal(save1.saved, true);
      assert.equal(save1.fileCount, 2);
      assert.ok(save1.totalBytes > 0);

      const save2 = await saveToCache(keyGeo, srcDir2, { area: 'tokyo' }, { cacheDir });
      assert.equal(save2.saved, true);
      assert.equal(save2.fileCount, 1);

      // Restore hit preserves nested tree and metadata
      const hit = await restoreFromCache(keyPbr, destDir, { cacheDir });
      assert.equal(hit.hit, true);
      assert.deepEqual(hit.files, ['nested/albedo.bin', 'stone.manifest.json']);
      assert.deepEqual(hit.meta, { prompt: 'stone' });
      assert.equal(
        await fs.readFile(path.join(destDir, 'stone.manifest.json'), 'utf8'),
        '{"id":"stone-1"}\n',
      );
      assert.deepEqual(
        await fs.readFile(path.join(destDir, 'nested', 'albedo.bin')),
        Buffer.from([1, 2, 3, 4]),
      );

      // Status reports both namespaces accurately
      const status = await getCacheStatus({ cacheDir });
      assert.equal(status.exists, true);
      assert.equal(status.entryCount, 2);
      assert.equal(status.totalBytes, save1.totalBytes + save2.totalBytes);
      assert.equal(status.namespaces['generate-pbr']?.count, 1);
      assert.equal(status.namespaces['fetch-geo']?.count, 1);

      // Corrupted cache entry (deleted payload file) degrades cleanly to miss
      await fs.unlink(path.join(save2.entryDir, 'files', 'context.json'));
      const corruptedMiss = await restoreFromCache(keyGeo, path.join(tmpRoot, 'dest2'), { cacheDir });
      assert.equal(corruptedMiss.hit, false);

      // Namespace-scoped clear removes only fetch-geo
      const clearGeo = await clearCache({ cacheDir, namespace: 'fetch-geo' });
      assert.equal(clearGeo.removedEntries, 1);
      assert.equal(clearGeo.namespace, 'fetch-geo');

      const afterNsClear = await getCacheStatus({ cacheDir });
      assert.equal(afterNsClear.entryCount, 1);
      assert.equal(afterNsClear.namespaces['generate-pbr']?.count, 1);
      assert.equal(afterNsClear.namespaces['fetch-geo'], undefined);

      // Full clear empties the cache
      const clearAll = await clearCache({ cacheDir });
      assert.equal(clearAll.removedEntries, 1);
      const afterAllClear = await getCacheStatus({ cacheDir });
      assert.equal(afterAllClear.entryCount, 0);
      assert.equal(afterAllClear.totalBytes, 0);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('inferMaterialPbrPriors()', () => {
  it('infers physically calibrated priors across metals, wet asphalt, matte plaster, weathered wood, and polished marble', () => {
    const brass = inferMaterialPbrPriors('brushed brass architectural handrail');
    assert.equal(brass.category, 'brushed-metal');
    assert.ok(brass.metalness >= 0.85, `expected metallic brass, got ${brass.metalness}`);
    assert.ok(brass.roughnessMin >= 0.15 && brass.roughnessMax <= 0.5);

    const chrome = inferMaterialPbrPriors('mirror polished chrome trim');
    assert.equal(chrome.category, 'polished-metal');
    assert.ok(chrome.metalness >= 0.9);
    assert.ok(chrome.roughnessMax <= 0.25);

    const rusted = inferMaterialPbrPriors('rusted iron courtyard fence');
    assert.equal(rusted.category, 'rusted-metal');
    assert.ok(rusted.roughnessMin >= 0.5);
    assert.ok(rusted.metalness > 0.2 && rusted.metalness < 0.75);

    const wetAsphalt = inferMaterialPbrPriors('wet asphalt road with rain puddles');
    assert.equal(wetAsphalt.category, 'wet-asphalt');
    assert.equal(wetAsphalt.metalness, 0);
    assert.ok(wetAsphalt.roughnessMin <= 0.2 && wetAsphalt.roughnessMax <= 0.55);

    const plaster = inferMaterialPbrPriors('warm matte limewash plaster wall');
    assert.equal(plaster.category, 'matte-plaster');
    assert.equal(plaster.metalness, 0);
    assert.ok(plaster.roughnessMin >= 0.75 && plaster.roughnessMax >= 0.9);

    const wood = inferMaterialPbrPriors('weathered coastal cedar timber planks');
    assert.equal(wood.category, 'weathered-wood');
    assert.equal(wood.metalness, 0);
    assert.ok(wood.roughnessMin >= 0.5 && wood.roughnessMax >= 0.8);

    const marble = inferMaterialPbrPriors('polished white Carrara marble floor tile');
    assert.equal(marble.category, 'glazed-stone-ceramic');
    assert.equal(marble.metalness, 0);
    assert.ok(marble.roughnessMin <= 0.2 && marble.roughnessMax <= 0.4);

    for (const p of [brass, chrome, rusted, wetAsphalt, plaster, wood, marble]) {
      assert.ok(p.roughnessMin >= 0 && p.roughnessMin <= p.roughnessMax && p.roughnessMax <= 1);
      assert.ok(p.metalness >= 0 && p.metalness <= 1);
      assert.ok(p.normalStrength > 0);
    }
  });
});

describe('generatePbr() multi-provider routing and disk caching', () => {
  it('routes OpenAI and custom HTTP providers with mocked fetchImpl, hits disk cache on repeat calls, and honors noCache', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genpbr-v3-'));
    try {
      const cacheDir = path.join(tmpRoot, 'cache');
      const pngBytes = await makeProceduralAlbedoPng(64);
      const pngB64 = pngBytes.toString('base64');

      // 1. OpenAI provider routing + cache hit + noCache bypass
      let openaiCalls = 0;
      const openaiFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        openaiCalls++;
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        assert.ok(url.endsWith('/images/generations'), `unexpected OpenAI URL: ${url}`);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        assert.equal(headers.Authorization, 'Bearer sk-test-openai');
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string; prompt?: string };
        assert.equal(body.model, DEFAULT_OPENAI_IMAGE_MODEL);
        assert.ok(body.prompt?.includes('brushed brass panel'));
        return new Response(JSON.stringify({ data: [{ b64_json: pngB64 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const out1 = path.join(tmpRoot, 'out-openai-1');
      const res1 = await generatePbr({
        prompt: 'brushed brass panel',
        name: 'brass_panel',
        outDir: out1,
        provider: 'openai',
        apiKey: 'sk-test-openai',
        size: 64,
        format: 'webp',
        cacheDir,
        fetchImpl: openaiFetch,
        env: {},
      });

      assert.equal(res1.status, 'OK');
      assert.equal(res1.provider, 'openai');
      assert.equal(res1.model, DEFAULT_OPENAI_IMAGE_MODEL);
      assert.equal(res1.cached, false);
      assert.equal(res1.appliedPriors?.category, 'brushed-metal');
      assert.equal(openaiCalls, 1);
      await fs.access(res1.manifestPath);

      // 2nd identical call to a fresh outDir hits disk cache without calling fetchImpl again
      const out2 = path.join(tmpRoot, 'out-openai-2');
      const res2 = await generatePbr({
        prompt: 'brushed brass panel',
        name: 'brass_panel',
        outDir: out2,
        provider: 'openai',
        apiKey: 'sk-test-openai',
        size: 64,
        format: 'webp',
        cacheDir,
        fetchImpl: openaiFetch,
        env: {},
      });

      assert.equal(res2.status, 'OK');
      assert.equal(res2.provider, 'openai');
      assert.equal(res2.cached, true);
      assert.equal(openaiCalls, 1, 'cached hit must not invoke fetchImpl');
      assert.equal(res2.outputDir, path.join(out2, 'brass_panel'));
      await fs.access(res2.manifestPath);

      // 3rd call with noCache: true bypasses cache and invokes fetchImpl
      const out3 = path.join(tmpRoot, 'out-openai-3');
      const res3 = await generatePbr({
        prompt: 'brushed brass panel',
        name: 'brass_panel',
        outDir: out3,
        provider: 'openai',
        apiKey: 'sk-test-openai',
        size: 64,
        format: 'webp',
        cacheDir,
        noCache: true,
        fetchImpl: openaiFetch,
        env: {},
      });

      assert.equal(res3.status, 'OK');
      assert.equal(res3.cached, false);
      assert.equal(openaiCalls, 2, 'noCache: true must bypass disk cache');

      // 2. Custom HTTP provider: JSON { imageBase64 } + cache hit
      let httpJsonCalls = 0;
      const httpJsonFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        httpJsonCalls++;
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        assert.equal(url, 'http://127.0.0.1:8188/generate');
        const headers = (init?.headers ?? {}) as Record<string, string>;
        assert.equal(headers.Authorization, 'Bearer local-token');
        return new Response(
          JSON.stringify({ imageBase64: `data:image/png;base64,${pngB64}` }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch;

      const outHttp1 = path.join(tmpRoot, 'out-http-1');
      const httpRes1 = await generatePbr({
        prompt: 'wet asphalt street',
        name: 'wet_asphalt',
        outDir: outHttp1,
        provider: 'http',
        httpUrl: 'http://127.0.0.1:8188/generate',
        apiKey: 'local-token',
        size: 64,
        format: 'webp',
        cacheDir,
        fetchImpl: httpJsonFetch,
        env: {},
      });
      assert.equal(httpRes1.status, 'OK');
      assert.equal(httpRes1.provider, 'http');
      assert.equal(httpRes1.cached, false);
      assert.equal(httpRes1.appliedPriors?.category, 'wet-asphalt');
      assert.equal(httpJsonCalls, 1);

      const outHttp2 = path.join(tmpRoot, 'out-http-2');
      const httpRes2 = await generatePbr({
        prompt: 'wet asphalt street',
        name: 'wet_asphalt',
        outDir: outHttp2,
        provider: 'http',
        httpUrl: 'http://127.0.0.1:8188/generate',
        apiKey: 'local-token',
        size: 64,
        format: 'webp',
        cacheDir,
        fetchImpl: httpJsonFetch,
        env: {},
      });
      assert.equal(httpRes2.status, 'OK');
      assert.equal(httpRes2.cached, true);
      assert.equal(httpJsonCalls, 1);

      // 3. Custom HTTP provider returning raw binary image/png bytes
      const httpRawFetch = (async () =>
        new Response(new Uint8Array(pngBytes), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })) as typeof fetch;

      const httpRawRes = await generatePbr({
        prompt: 'matte plaster wall',
        name: 'raw_plaster',
        outDir: path.join(tmpRoot, 'out-http-raw'),
        provider: 'http',
        httpUrl: 'http://127.0.0.1:8188/raw',
        size: 64,
        format: 'webp',
        noCache: true,
        fetchImpl: httpRawFetch,
        env: {},
      });
      assert.equal(httpRawRes.status, 'OK');
      assert.equal(httpRawRes.provider, 'http');
      assert.equal(httpRawRes.appliedPriors?.category, 'matte-plaster');

      // 4. Missing credentials returns clean UNAVAILABLE shader fallback
      const unavail = await generatePbr({
        prompt: 'weathered sandstone',
        outDir: path.join(tmpRoot, 'out-unavail'),
        provider: 'auto',
        env: {},
      });
      assert.equal(unavail.status, 'UNAVAILABLE');
      assert.equal(unavail.fallback, 'shader');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('syncBlocks()', () => {
  it('handles dryRun, missing block addition, drift protection (force: false), clean repair (force: true), and stageblock.json updates', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-sync-test-'));
    try {
      const registryDir = path.join(tmpRoot, 'registry');
      const projectDir = path.join(tmpRoot, 'project');
      const blocksDir = path.join(projectDir, 'src', 'stageblock');
      await fs.mkdir(registryDir, { recursive: true });
      await fs.mkdir(blocksDir, { recursive: true });

      const stageV1 = 'export const STAGE_REV = 1;\n';
      const stageV2 = 'export const STAGE_REV = 2;\n';
      const skyV1 = 'export const SKY_REV = 1;\n';
      const rigV1 = 'export const RIG_REV = 1;\n';

      await fs.writeFile(path.join(registryDir, 'stage.ts'), stageV1, 'utf8');
      await fs.writeFile(path.join(registryDir, 'sky.ts'), skyV1, 'utf8');
      await fs.writeFile(path.join(registryDir, 'rig.ts'), rigV1, 'utf8');

      // Project starts with only stage.ts installed (in-sync)
      await fs.writeFile(path.join(blocksDir, 'stage.ts'), stageV1, 'utf8');
      await fs.writeFile(
        path.join(projectDir, 'stageblock.json'),
        JSON.stringify(
          { version: '2.0.0', blocksDir: 'src/stageblock', profile: 'web', installedBlocks: ['stage'] },
          null,
          2,
        ),
        'utf8',
      );

      // 1. dryRun with addMissing reports missing blocks in skipped without touching disk
      const dryAdd = await syncBlocks({
        dir: projectDir,
        registryDir,
        addMissing: true,
        dryRun: true,
      });
      assert.equal(dryAdd.status, 'OK');
      assert.equal(dryAdd.dryRun, true);
      assert.deepEqual(dryAdd.inSync, ['stage']);
      assert.deepEqual(dryAdd.added, []);
      assert.ok(dryAdd.skipped.includes('sky') && dryAdd.skipped.includes('rig'));
      assert.equal(dryAdd.configUpdated, false);
      await assert.rejects(fs.access(path.join(blocksDir, 'sky.ts')));

      // 2. Real sync with addMissing adds missing blocks and updates stageblock.json with blockHashes
      const realAdd = await syncBlocks({
        dir: projectDir,
        registryDir,
        addMissing: true,
      });
      assert.equal(realAdd.status, 'OK');
      assert.deepEqual(realAdd.inSync, ['stage']);
      assert.ok(realAdd.added.includes('sky') && realAdd.added.includes('rig'));
      assert.equal(realAdd.configUpdated, true);
      assert.equal(await fs.readFile(path.join(blocksDir, 'sky.ts'), 'utf8'), skyV1);

      const cfgAfterAdd = JSON.parse(
        await fs.readFile(path.join(projectDir, 'stageblock.json'), 'utf8'),
      ) as { installedBlocks?: string[]; blockHashes?: Record<string, string> };
      assert.ok(cfgAfterAdd.installedBlocks?.includes('stage'));
      assert.ok(cfgAfterAdd.installedBlocks?.includes('sky'));
      assert.ok(cfgAfterAdd.installedBlocks?.includes('rig'));
      assert.ok(cfgAfterAdd.blockHashes?.stage && cfgAfterAdd.blockHashes?.sky);

      // 3. Upstream registry updates stage.ts (local matches recorded blockHash) -> auto-updates cleanly without --force
      await fs.writeFile(path.join(registryDir, 'stage.ts'), stageV2, 'utf8');
      const autoUpdate = await syncBlocks({ dir: projectDir, registryDir });
      assert.equal(autoUpdate.status, 'OK');
      assert.deepEqual(autoUpdate.updated, ['stage']);
      assert.equal(await fs.readFile(path.join(blocksDir, 'stage.ts'), 'utf8'), stageV2);

      // 4. Local user edit + upstream update on sky.ts causes drift -> protected when force: false
      const skyV2 = 'export const SKY_REV = 2;\n';
      const localDriftSrc = 'export const SKY_REV = 999; // user customization\n';
      await fs.writeFile(path.join(registryDir, 'sky.ts'), skyV2, 'utf8');
      await fs.writeFile(path.join(blocksDir, 'sky.ts'), localDriftSrc, 'utf8');

      const protectedRes = await syncBlocks({
        dir: projectDir,
        registryDir,
        force: false,
      });
      assert.equal(protectedRes.status, 'WARN');
      assert.ok(protectedRes.skipped.includes('sky'));
      assert.ok((protectedRes.warnings?.length ?? 0) > 0);
      assert.equal(
        await fs.readFile(path.join(blocksDir, 'sky.ts'), 'utf8'),
        localDriftSrc,
        'force: false must not overwrite locally drifted block',
      );

      // 5. Re-run with force: true repairs drift cleanly and updates stageblock.json blockHashes
      const repairedRes = await syncBlocks({
        dir: projectDir,
        registryDir,
        force: true,
      });
      assert.equal(repairedRes.status, 'OK');
      assert.deepEqual(repairedRes.updated, ['sky']);
      assert.deepEqual(repairedRes.skipped, []);
      assert.equal(await fs.readFile(path.join(blocksDir, 'sky.ts'), 'utf8'), skyV2);
      assert.equal(repairedRes.configUpdated, true);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('exportProject()', () => {
  it('exports format: "bundle" with copied dist/ files and a verified export-manifest.json', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-export-bundle-'));
    try {
      const projectDir = path.join(tmpRoot, 'proj');
      const distAssetsDir = path.join(projectDir, 'dist', 'assets');
      const outDir = path.join(tmpRoot, 'exported-bundle');
      await fs.mkdir(distAssetsDir, { recursive: true });

      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'bundle-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'vite.config.ts'),
        "export default { resolve: { dedupe: ['three'] } };\n",
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'stageblock.json'),
        JSON.stringify({ version: '3.0.0', blocksDir: 'src/stageblock', profile: 'web' }, null, 2),
        'utf8',
      );

      await fs.writeFile(
        path.join(projectDir, 'dist', 'index.html'),
        '<!doctype html><html><body><script type="module" src="./assets/app.js"></script></body></html>\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(distAssetsDir, 'app.js'),
        'console.log("stageblock bundle");\n'.repeat(20),
        'utf8',
      );
      await fs.writeFile(
        path.join(distAssetsDir, 'style.css'),
        'html,body{margin:0;overflow:hidden;}\n',
        'utf8',
      );

      const res = await exportProject({
        projectDir,
        format: 'bundle',
        outPath: outDir,
      });

      assert.equal(res.format, 'bundle');
      assert.equal(res.outPath, outDir);
      assert.equal(res.fileCount, 3);
      assert.ok(res.totalBytes > 0);
      assert.ok(res.manifestPath);
      assert.equal(res.manifestPath, path.join(outDir, 'export-manifest.json'));
      await fs.access(path.join(outDir, 'index.html'));
      await fs.access(path.join(outDir, 'assets', 'app.js'));
      await fs.access(path.join(outDir, 'assets', 'style.css'));

      const manifest = JSON.parse(await fs.readFile(res.manifestPath, 'utf8')) as {
        version: number;
        format: string;
        entryHtml: string | null;
        totalBytes: number;
        totalGzipBytes: number;
        fileCount: number;
        assets: Array<{ path: string; bytes: number; gzipBytes: number; type: string }>;
      };

      assert.equal(manifest.version, 1);
      assert.equal(manifest.format, 'bundle');
      assert.equal(manifest.entryHtml, 'index.html');
      assert.equal(manifest.fileCount, 3);
      assert.equal(manifest.totalBytes, res.totalBytes);
      assert.ok(manifest.totalGzipBytes > 0 && manifest.totalGzipBytes <= manifest.totalBytes);

      const byPath = new Map(manifest.assets.map((a) => [a.path, a]));
      assert.equal(byPath.get('index.html')?.type, 'html');
      assert.equal(byPath.get('assets/app.js')?.type, 'js');
      assert.equal(byPath.get('assets/style.css')?.type, 'css');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('exports format: "glb" from scene.stageblock.json with box/cylinder/sphere entities and valid glTF binary header', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-export-glb-'));
    try {
      const projectDir = path.join(tmpRoot, 'glb-proj');
      const glbOutPath = path.join(tmpRoot, 'out', 'diorama.glb');
      await fs.mkdir(projectDir, { recursive: true });

      const sceneSpec = {
        version: 1,
        name: 'test_courtyard',
        materials: {
          limestone: { color: '#c8c0b2', roughness: 0.78, metalness: 0.0 },
          bronze: { color: '#9c7a44', roughness: 0.32, metalness: 0.9 },
        },
        entities: [
          {
            name: 'plinth',
            kind: 'box',
            size: [4, 0.5, 4],
            position: [0, 0.25, 0],
            materialRef: 'limestone',
          },
          {
            name: 'column',
            kind: 'cylinder',
            radius: 0.35,
            height: 3.0,
            position: [-1.2, 2.0, 0],
            materialRef: 'limestone',
          },
          {
            name: 'ornament_group',
            kind: 'group',
            position: [1.2, 1.5, 0],
            rotation: [0, Math.PI / 4, 0],
            children: [
              {
                name: 'bronze_orb',
                kind: 'sphere',
                radius: 0.45,
                segments: 16,
                materialRef: 'bronze',
              },
            ],
          },
        ],
      };

      await fs.writeFile(
        path.join(projectDir, 'scene.stageblock.json'),
        JSON.stringify(sceneSpec, null, 2),
        'utf8',
      );

      const res = await exportProject({
        projectDir,
        format: 'glb',
        outPath: glbOutPath,
      });

      assert.equal(res.status, 'OK');
      assert.equal(res.format, 'glb');
      assert.equal(res.outPath, glbOutPath);
      assert.equal(res.fileCount, 1);
      assert.equal(res.meshCount, 3);
      assert.ok((res.triangles ?? 0) > 100, `expected >100 triangles, got ${res.triangles}`);
      assert.ok(res.totalBytes > 256);

      // Verify GLB binary header: magic "glTF", version 2, declared total length matches file size
      const bin = await fs.readFile(glbOutPath);
      assert.equal(bin.byteLength, res.totalBytes);
      assert.equal(bin.subarray(0, 4).toString('ascii'), 'glTF');
      assert.equal(bin.readUInt32LE(4), 2, 'GLB version must be 2');
      assert.equal(bin.readUInt32LE(8), bin.byteLength, 'GLB header length must match file size');

      // Round-trip parse with @gltf-transform NodeIO to confirm structural validity
      const io = await createConfiguredIO();
      const parsedDoc = await io.read(glbOutPath);
      const parsedMeshes = parsedDoc.getRoot().listMeshes();
      assert.equal(parsedMeshes.length, 3);
      assert.ok(parsedDoc.getRoot().listMaterials().length >= 2);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
