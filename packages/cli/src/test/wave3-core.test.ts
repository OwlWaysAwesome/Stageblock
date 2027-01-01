import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { pruneCacheToBudget, restoreFromCache, saveToCache } from '../cache.js';
import type { CdpSessionAdapter } from '../cdp.js';
import { acquireWarmSession, closeAllWarmSessions, getWarmSessionCount } from '../cdpPool.js';
import { runDoctor } from '../doctor.js';
import { exportProject } from '../exportScene.js';
import { generatePbr } from '../generatePbr.js';
import { MCP_RESOURCES } from '../mcp.js';
import { DownloadTooLargeError, downloadBuffer } from '../polyhaven.js';
import { createProject } from '../scaffold.js';
import { evaluateVisualSlopFlags } from '../visualCheck.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const REGISTRY_DIR = path.join(REPO_ROOT, 'registry', 'blocks');

async function resolveThreeDir(): Promise<string> {
  const candidates = [
    path.join(REPO_ROOT, 'node_modules', 'three'),
    path.join(REPO_ROOT, 'packages', 'cli', 'node_modules', 'three'),
  ];
  for (const c of candidates) {
    try {
      await fs.access(c);
      return c;
    } catch {
      // continue
    }
  }
  throw new Error('Could not locate three package directory');
}

function rewriteRelativeImportsToMjs(code: string): string {
  return code
    .replace(/from\s+(['"])(\.\.?\/[^'"]+?)(?<!\.mjs|\.js)\1/g, 'from $1$2.mjs$1')
    .replace(/from\s+(['"])(\.\.?\/[^'"]+?)\.js\1/g, 'from $1$2.mjs$1')
    .replace(/import\(\s*(['"])(\.\.?\/[^'"]+?)(?<!\.mjs|\.js)\1\s*\)/g, 'import($1$2.mjs$1)');
}

async function loadRegistryHarness(tmpDir: string): Promise<{
  THREE: typeof import('three');
  sceneMod: Record<string, any>;
}> {
  const threeSrcDir = await resolveThreeDir();
  await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
  await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
  await fs.writeFile(
    path.join(tmpDir, 'package.json'),
    JSON.stringify({ name: 'wave3-scene-harness', private: true, type: 'module' }) + '\n',
    'utf8',
  );

  const entries = await fs.readdir(REGISTRY_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.d.ts')) continue;
    const src = await fs.readFile(path.join(REGISTRY_DIR, entry.name), 'utf8');
    const out = ts.transpileModule(src, {
      fileName: entry.name,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    await fs.writeFile(
      path.join(tmpDir, entry.name.replace(/\.ts$/, '.mjs')),
      rewriteRelativeImportsToMjs(out.outputText),
      'utf8',
    );
  }

  const THREE = (await import(
    pathToFileURL(path.join(tmpDir, 'node_modules', 'three', 'build', 'three.module.js')).href
  )) as typeof import('three');
  const sceneMod = (await import(pathToFileURL(path.join(tmpDir, 'scene.mjs')).href)) as Record<
    string,
    any
  >;
  return { THREE, sceneMod };
}

function makeFakeSession(label: string, closedLog: string[]): CdpSessionAdapter {
  return {
    driver: 'chrome-cdp',
    consoleErrors: [],
    pageErrors: [],
    send: async () => ({}),
    evaluate: async <T>(expr: string) => (expr === '1' ? 1 : undefined) as T,
    close: async () => {
      closedLog.push(label);
    },
  };
}

describe('Wave 3 declarative v3.2 parity in scene.ts', () => {
  it('applies sky artDirection, sunline, valleyMistDensity, terrain sunlitGround live sky binding, patches, and serializes cleanly', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w3-scene-'));
    try {
      const { THREE, sceneMod } = await loadRegistryHarness(tmpDir);
      const spec = {
        version: 1,
        stage: { exposure: 1.05 },
        sky: {
          time: 0.72,
          mistAwayColor: '#4f6492',
          valleyMistDensity: 0.008,
          valleyMistFalloff: 0.05,
          valleyMistBaseY: 2.0,
          sunlineY: 12.0,
          sunlineSoftness: 18.0,
          artDirection: {
            sun: { elevationDeg: 11, azimuthDeg: 64, color: '#ffb060', intensity: 3.4 },
            fill: { skyColor: '#6688cc', groundColor: '#332820', intensity: 0.5 },
            fog: { sunColor: '#d9a882', awayColor: '#506490', density: 0.004, valleyDensity: 0.009 },
          },
        },
        terrain: {
          name: 'valley_ground',
          size: [20, 20],
          segments: [4, 4],
          sunlitGround: { specularScale: 0.25, sunLift: 0.28 },
        },
        entities: [],
      };

      const built = await sceneMod.buildSceneFromSpec(spec, { attachLens: false });
      try {
        assert.ok(built.sky, 'sky proxy should be created');
        assert.ok(built.terrain, 'terrain should be created');
        assert.equal(built.sky.mistUniforms.uSbMistValleyDensity.value, 0.009);
        assert.equal(built.sky.mistUniforms.uSbSunlineY.value, 12.0);
        assert.equal(built.sky.mistUniforms.uSbSunlineSoft.value, 18.0);

        // Verify terrain sunlitGround bound live to sky.sunDirection
        const terrainShader = {
          uniforms: {} as Record<string, { value: unknown }>,
          vertexShader: '#include <common>\n#include <worldpos_vertex>',
          fragmentShader:
            '#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <aomap_fragment>\n#include <lights_physical_pars_fragment>\n#include <lights_fragment_end>',
        };
        built.terrain.material.onBeforeCompile(terrainShader as never, {} as never);
        assert.strictEqual(
          terrainShader.uniforms.uSbGroundSunDir?.value,
          built.sky.sunDirection,
          'terrain sunlitGround should borrow sky.sunDirection live',
        );

        const patchRes = sceneMod.applyScenePatch(built, {
          sky: {
            sunlineY: 20.5,
            sunlineSoftness: 30,
            artDirection: { fog: { valleyDensity: 0.015 } },
          },
        });
        assert.ok(patchRes.applied.includes('sky.sunline'));
        assert.ok(patchRes.applied.includes('sky.artDirection'));
        assert.equal(built.sky.mistUniforms.uSbSunlineY.value, 20.5);
        assert.equal(built.sky.mistUniforms.uSbSunlineSoft.value, 30);
        assert.equal(built.sky.mistUniforms.uSbMistValleyDensity.value, 0.015);

        const outSpec = sceneMod.serializeSceneSpec(built);
        assert.equal(outSpec.sky?.sunlineY, 20.5);
        assert.equal(outSpec.sky?.sunlineSoftness, 30);
        assert.equal(outSpec.sky?.artDirection?.fog?.valleyDensity, 0.015);
        assert.equal(outSpec.sky?.artDirection?.sun?.color, '#ffb060');
        assert.ok(built.terrain.mesh instanceof THREE.Mesh);
      } finally {
        built.dispose();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 3 CDP warm pool bounded LRU eviction', () => {
  it('evicts the oldest idle session at capacity and never evicts active in-use leases', async () => {
    const closedLog: string[] = [];
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      const l1 = await acquireWarmSession({
        url: 'http://127.0.0.1:4101/',
        width: 800,
        height: 600,
        maxSessions: 2,
        openSessionImpl: async () => makeFakeSession('s1', closedLog),
      });
      await delay(10);
      const l2 = await acquireWarmSession({
        url: 'http://127.0.0.1:4102/',
        width: 800,
        height: 600,
        maxSessions: 2,
        openSessionImpl: async () => makeFakeSession('s2', closedLog),
      });
      // Release s1 first (oldest), then s2 (newer)
      await l1.release();
      await delay(15);
      await l2.release();
      assert.equal(getWarmSessionCount(), 2);

      // Opening s3 should evict s1 (oldest idle), keeping s2 + s3
      const l3 = await acquireWarmSession({
        url: 'http://127.0.0.1:4103/',
        width: 800,
        height: 600,
        maxSessions: 2,
        openSessionImpl: async () => makeFakeSession('s3', closedLog),
      });
      assert.equal(getWarmSessionCount(), 2);
      assert.deepEqual(closedLog, ['s1']);

      // Re-acquiring s2 keeps it in-use alongside active s3; opening s4 must NOT kill s2 or s3
      const l2b = await acquireWarmSession({
        url: 'http://127.0.0.1:4102/',
        width: 800,
        height: 600,
        maxSessions: 2,
        openSessionImpl: async () => makeFakeSession('s2-new', closedLog),
      });
      const l4 = await acquireWarmSession({
        url: 'http://127.0.0.1:4104/',
        width: 800,
        height: 600,
        maxSessions: 2,
        openSessionImpl: async () => makeFakeSession('s4', closedLog),
      });
      assert.deepEqual(closedLog, ['s1'], 'active in-use leases must never be evicted');
      await l2b.release();
      await l3.release();
      await l4.release();
    } finally {
      await closeAllWarmSessions();
    }
    assert.equal(getWarmSessionCount(), 0);
  });
});

describe('Wave 3 reference-photo leak guards across scaffold, doctor, and export', () => {
  it('writes default .gitignore, enforces doctor refs-hygiene, and strips .stageblock from bundle exports', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w3-hygiene-'));
    try {
      const projectDir = path.join(tmpDir, 'demo');
      await createProject({ dir: projectDir, registryDir: REGISTRY_DIR, installSkill: false });

      const gi = await fs.readFile(path.join(projectDir, '.gitignore'), 'utf8');
      assert.match(gi, /\.stageblock\/refs\//);

      // With .stageblock/refs present and ignored -> pass
      const refsDir = path.join(projectDir, '.stageblock', 'refs');
      await fs.mkdir(refsDir, { recursive: true });
      const docPass = await runDoctor({ dir: projectDir, registryDir: REGISTRY_DIR });
      assert.equal(docPass.checks.find((c) => c.id === 'refs-hygiene')?.status, 'pass');

      // Remove .gitignore -> warn
      await fs.unlink(path.join(projectDir, '.gitignore'));
      const docWarn = await runDoctor({ dir: projectDir, registryDir: REGISTRY_DIR });
      assert.equal(docWarn.checks.find((c) => c.id === 'refs-hygiene')?.status, 'warn');

      // Leak CREDITS.md into public/ -> fail
      const leakedCredits = path.join(projectDir, 'public', 'CREDITS.md');
      await fs.mkdir(path.dirname(leakedCredits), { recursive: true });
      await fs.writeFile(
        leakedCredits,
        '# Reference Photo Credits\n\nStrictly inside .stageblock/refs/\n',
        'utf8',
      );
      const docFail = await runDoctor({ dir: projectDir, registryDir: REGISTRY_DIR });
      assert.equal(docFail.checks.find((c) => c.id === 'refs-hygiene')?.status, 'fail');

      // Bundle export skips .stageblock inside dist/
      const distDir = path.join(projectDir, 'dist');
      await fs.mkdir(path.join(distDir, '.stageblock', 'refs'), { recursive: true });
      await fs.writeFile(path.join(distDir, 'index.html'), '<!doctype html>', 'utf8');
      await fs.writeFile(path.join(distDir, '.stageblock', 'refs', 'secret.jpg'), 'ref', 'utf8');
      const bundleOut = path.join(tmpDir, 'bundle');
      await exportProject({
        projectDir,
        format: 'bundle',
        distDir,
        outPath: bundleOut,
        registryDir: REGISTRY_DIR,
      });
      await assert.rejects(() => fs.access(path.join(bundleOut, '.stageblock')));
      await fs.access(path.join(bundleOut, 'index.html'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 3 per-shot reference matching in visualCheck.ts', () => {
  it('compares shot metrics against matching shot references and falls back to global average', () => {
    const mkMetrics = (brightness: number, contrast: number, saturation: number) => ({
      width: 320,
      height: 180,
      brightness,
      contrast,
      saturation,
      clippedPct: 0,
      crushedPct: 0,
      greenPct: 0,
      greenHueSpread: null,
      greenLightSpread: null,
      topVsBottom: 0.1,
      bottomFlatness: 0.08,
      bottomLikeSky: false,
    });

    const res = evaluateVisualSlopFlags({
      shots: [
        // Matches hero ref (0.50 brightness) -> no brightness warning
        { view: 'hero', path: 'hero.png', metrics: mkMetrics(0.51, 0.22, 0.3) },
        // Matches closeup ref (0.20 brightness), so 0.55 is much brighter
        { view: 'closeup', path: 'closeup.png', metrics: mkMetrics(0.55, 0.22, 0.3) },
        // No orbit-left ref -> falls back to global average ((0.50 + 0.20)/2 = 0.35)
        { view: 'orbit-left', path: 'orbit.png', metrics: mkMetrics(0.60, 0.22, 0.3) },
      ],
      references: [
        { name: 'overview/a.jpg', path: 'a.jpg', shot: 'overview', metrics: mkMetrics(0.5, 0.2, 0.3) },
        { name: 'closeup/b.jpg', path: 'b.jpg', shot: 'closeup', metrics: mkMetrics(0.2, 0.2, 0.3) },
      ],
    });

    assert.equal(res.referenceAverage?.brightness, 0.35);
    assert.ok(!res.warnFlags.some((w) => w.startsWith('[hero]')));
    assert.ok(
      res.warnFlags.some((w) => w.includes('[closeup]') && w.includes('reference average (closeup)')),
    );
    assert.ok(
      res.warnFlags.some(
        (w) => w.includes('[orbit-left]') && w.includes('reference average (0.6 vs 0.35)'),
      ),
    );
  });
});

describe('Wave 3 LRU disk cache budgeting & symlink hardening', () => {
  it('prunes oldest entries while preserving the newly saved key and rejects symlink escapes on restore', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w3-cache-'));
    try {
      const cacheDir = path.join(tmpDir, 'cache');
      const srcA = path.join(tmpDir, 'src-a');
      const srcB = path.join(tmpDir, 'src-b');
      const srcC = path.join(tmpDir, 'src-c');
      await fs.mkdir(srcA, { recursive: true });
      await fs.mkdir(srcB, { recursive: true });
      await fs.mkdir(srcC, { recursive: true });
      await fs.writeFile(path.join(srcA, 'a.bin'), Buffer.alloc(400, 1));
      await fs.writeFile(path.join(srcB, 'b.bin'), Buffer.alloc(400, 2));
      await fs.writeFile(path.join(srcC, 'c.bin'), Buffer.alloc(400, 3));

      await saveToCache('test-a', srcA, {}, { cacheDir, maxCacheBytes: 2000 });
      await new Promise((r) => setTimeout(r, 20));
      await saveToCache('test-b', srcB, {}, { cacheDir, maxCacheBytes: 2000 });
      await new Promise((r) => setTimeout(r, 20));
      // Saving c with 850-byte budget should evict oldest entry (test-a) and keep test-b + test-c
      await saveToCache('test-c', srcC, {}, { cacheDir, maxCacheBytes: 850 });

      const missA = await restoreFromCache('test-a', path.join(tmpDir, 'out-a'), { cacheDir });
      const hitB = await restoreFromCache('test-b', path.join(tmpDir, 'out-b'), { cacheDir });
      const hitC = await restoreFromCache('test-c', path.join(tmpDir, 'out-c'), { cacheDir });
      assert.equal(missA.hit, false);
      assert.equal(hitB.hit, true);
      assert.equal(hitC.hit, true);

      // Direct prune helper smoke check with keepKey
      const pruned = await pruneCacheToBudget(cacheDir, 100, 'test-c');
      assert.equal(pruned.removedEntries, 1);
      assert.equal((await restoreFromCache('test-c', path.join(tmpDir, 'out-c2'), { cacheDir })).hit, true);

      // Inject symlink escape inside test-c entry and verify restoreFromCache refuses it
      const secretFile = path.join(tmpDir, 'secret.txt');
      await fs.writeFile(secretFile, 'top-secret', 'utf8');
      const cFilesDir = path.join(cacheDir, 'test-c', 'files');
      await fs.symlink(secretFile, path.join(cFilesDir, 'escape.txt'));
      const metaPath = path.join(cacheDir, 'test-c', 'meta.json');
      const meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as { files: string[] };
      meta.files.push('escape.txt');
      await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');

      const blockedRestore = await restoreFromCache('test-c', path.join(tmpDir, 'out-sec'), { cacheDir });
      assert.equal(blockedRestore.hit, false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 3 MCP metadata & automatic test runner discovery', () => {
  it('updates stageblock://skill description to v3.2 and uses run-tests.mjs discovery', async () => {
    const skillRes = MCP_RESOURCES.find((r) => r.uri === 'stageblock://skill');
    assert.ok(skillRes, 'stageblock://skill resource missing');
    assert.match(skillRes.description, /v3\.2/);

    const pkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'packages/cli/package.json'), 'utf8'),
    ) as { scripts: { test: string } };
    assert.equal(pkg.scripts.test, 'npm run build && node scripts/run-tests.mjs');

    const distTests = await fs.readdir(path.join(REPO_ROOT, 'packages/cli/dist/test'));
    assert.ok(distTests.includes('wave3-core.test.js'));
  });
});

describe('Pre-ship packaging & post-redirect/streaming fetch hardening', () => {
  it('excludes dist/test/** and bundles THIRD_PARTY_NOTICES.md in packages/cli', async () => {
    const pkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'packages/cli/package.json'), 'utf8'),
    ) as { files: string[] };
    assert.ok(pkg.files.includes('!dist/test/**'), 'files must exclude !dist/test/**');
    assert.ok(
      pkg.files.includes('THIRD_PARTY_NOTICES.md'),
      'files must include THIRD_PARTY_NOTICES.md',
    );
    await fs.access(path.join(REPO_ROOT, 'packages/cli/THIRD_PARTY_NOTICES.md'));
  });

  it('aborts chunked downloadBuffer streams without Content-Length and throws DownloadTooLargeError', async () => {
    let canceled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        canceled = true;
      },
    });
    const fakeFetch = (async () => new Response(stream, { status: 200 })) as typeof fetch;
    await assert.rejects(
      () =>
        downloadBuffer('https://dl.polyhaven.org/file/test.bin', 5000, {
          maxBytes: 100,
          fetchImpl: fakeFetch,
        }),
      (err: unknown) => err instanceof DownloadTooLargeError,
    );
    assert.equal(canceled, true, 'underlying response stream should be canceled on overflow');
  });

  it('blocks post-redirect metadata SSRF on OpenAI generated image URLs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-preship-ssrf-'));
    try {
      let redirectedResponse: Response | undefined;
      const mockFetch = (async (input: string | URL | Request) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (u.includes('api.openai.com')) {
          return new Response(
            JSON.stringify({ data: [{ url: 'https://oaidalleapiprodscus.blob.core.windows.net/img.png' }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        const redirected = new Response(Buffer.from('secret'), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
        Object.defineProperty(redirected, 'url', {
          value: 'http://169.254.169.254/latest/meta-data/',
        });
        redirectedResponse = redirected;
        return redirected;
      }) as typeof fetch;

      const res = await generatePbr({
        prompt: 'granite',
        provider: 'openai',
        apiKey: 'sk-test-123',
        outDir: tmpDir,
        size: 16,
        noCache: true,
        env: {},
        fetchImpl: mockFetch,
      });
      assert.equal(res.status, 'UNAVAILABLE');
      assert.match(res.reason, /OpenAI image redirect URL/i);
      assert.match(res.reason, /link-local|metadata|HTTPS|private/i);
      assert.equal(redirectedResponse?.bodyUsed, false, 'redirected response body must not be read');
      assert.deepEqual(await fs.readdir(tmpDir), [], 'blocked redirect must not write output files');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

