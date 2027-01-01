import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import * as THREE from 'three';
import ts from 'typescript';
import { runDoctor } from '../doctor.js';
import { exportProject } from '../exportScene.js';
import { fetchReferencePhotos } from '../fetchRefs.js';
import { generatePbr } from '../generatePbr.js';
import { MCP_TOOLS, handleMcpRequest } from '../mcp.js';
import { estimateNormals } from '../pbrInference.js';
import { startPreviewServer } from '../preview.js';
import {
  ALLOWED_CHROME_BASENAMES,
  ALLOWED_FFMPEG_BASENAMES,
  assertContainedPath,
  assertSafeNavigationUrl,
  assertSafeRemoteUrl,
  readResponseBufferWithLimit,
  shouldAttachEnvToken,
  stripUrlQuery,
  validateExecutablePath,
} from '../security.js';
import { installExternalBlocks, syncBlocks } from '../sync.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');
const REPO_ROOT = path.resolve(__dirname, '../../../..');

async function loadRegistryBlockModule(name: string, tmpDir: string): Promise<Record<string, unknown>> {
  const srcPath = path.join(REPO_ROOT, 'registry', 'blocks', `${name}.ts`);
  const src = await fs.readFile(srcPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: `${name}.ts`,
  });
  const shaderHookSrc = await fs.readFile(path.join(REPO_ROOT, 'registry', 'blocks', 'shaderHook.ts'), 'utf8');
  const shaderHookOut = ts.transpileModule(shaderHookSrc, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: 'shaderHook.ts',
  });
  const outHook = path.join(tmpDir, 'shaderHook.mjs');
  const rewrittenHook = shaderHookOut.outputText.replace(
    /from\s+['"]three['"]/g,
    `from ${JSON.stringify(import.meta.resolve('three'))}`,
  );
  await fs.writeFile(outHook, rewrittenHook, 'utf8');
  const rewritten = transpiled.outputText
    .replace(/from\s+['"]three['"]/g, `from ${JSON.stringify(import.meta.resolve('three'))}`)
    .replace(/from\s+['"]\.\/shaderHook(?:\.js)?['"]/g, `from ${JSON.stringify(pathToFileURL(outHook).href)}`);
  const outPath = path.join(tmpDir, `${name}.mjs`);
  await fs.writeFile(outPath, rewritten, 'utf8');
  return (await import(pathToFileURL(outPath).href)) as Record<string, unknown>;
}

describe('security.ts primitives', () => {
  it('enforces realpath containment and defeats symlink escapes', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-sec-path-'));
    try {
      const root = path.join(tmpDir, 'root');
      const outside = path.join(tmpDir, 'outside');
      await fs.mkdir(root, { recursive: true });
      await fs.mkdir(outside, { recursive: true });
      await fs.symlink(outside, path.join(root, 'escape-link'));

      const ok = await assertContainedPath(root, path.join(root, 'sub', 'new.txt'), {
        allowEqual: false,
      });
      assert.ok(ok.startsWith(await fs.realpath(root)));

      await assert.rejects(
        () => assertContainedPath(root, path.join(root, '..', 'outside', 'x.txt')),
        /escapes allowed directory/i,
      );
      await assert.rejects(
        () => assertContainedPath(root, path.join(root, 'escape-link', 'new-nested', 'x.txt')),
        /escapes allowed directory/i,
      );
      await assert.rejects(
        () => assertContainedPath(root, root, { allowEqual: false }),
        /not the directory itself/i,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates navigation URLs, remote SSRF rules, executable allowlists, token scoping, and response limits', async () => {
    assert.equal(assertSafeNavigationUrl('http://127.0.0.1:4173/').hostname, '127.0.0.1');
    assert.equal(assertSafeNavigationUrl('http://localhost:5173/').hostname, 'localhost');
    assert.throws(() => assertSafeNavigationUrl('file:///etc/passwd'), /scheme/i);
    assert.throws(() => assertSafeNavigationUrl('chrome://settings'), /scheme/i);
    assert.throws(() => assertSafeNavigationUrl('http://169.254.169.254/latest/meta-data/'), /metadata|link-local/i);
    assert.throws(
      () => assertSafeNavigationUrl('https://example.com/', { allowRemote: false, env: {} }),
      /loopback/i,
    );
    assert.equal(
      assertSafeNavigationUrl('https://example.com/', {
        allowRemote: false,
        env: { STAGEBLOCK_MCP_ALLOW_REMOTE_URLS: '1' },
      }).hostname,
      'example.com',
    );

    assert.throws(
      () => assertSafeRemoteUrl('http://example.com/a.ts', { requireHttps: true }),
      /HTTPS/i,
    );
    assert.throws(
      () => assertSafeRemoteUrl('https://10.0.0.5/a', { allowPrivate: false }),
      /private/i,
    );
    assert.throws(
      () => assertSafeRemoteUrl('https://evil.example/a', { allowedHosts: ['dl.polyhaven.org'] }),
      /host/i,
    );

    assert.equal(validateExecutablePath('/usr/bin/chromium', ALLOWED_CHROME_BASENAMES), '/usr/bin/chromium');
    assert.equal(validateExecutablePath('/usr/bin/ffmpeg', ALLOWED_FFMPEG_BASENAMES), '/usr/bin/ffmpeg');
    assert.throws(() => validateExecutablePath('/bin/sh', ALLOWED_CHROME_BASENAMES), /Disallowed/i);
    assert.throws(() => validateExecutablePath('/usr/bin/python3', ALLOWED_FFMPEG_BASENAMES), /Disallowed/i);
    assert.equal(
      validateExecutablePath('/tmp/custom-bin', ALLOWED_FFMPEG_BASENAMES, {
        env: { STAGEBLOCK_ALLOW_UNSAFE_BINARIES: '1' },
      }),
      '/tmp/custom-bin',
    );

    assert.equal(shouldAttachEnvToken('http://127.0.0.1:8188/x'), true);
    assert.equal(shouldAttachEnvToken('https://evil.example/x'), false);
    assert.equal(shouldAttachEnvToken('https://api.example.com/v1', 'https://api.example.com/v2'), true);
    assert.equal(shouldAttachEnvToken('https://evil.example/v1', 'https://api.example.com/v2'), false);
    assert.equal(stripUrlQuery('https://cdn.example.com/m.glb?X-Amz-Signature=secret#frag'), 'https://cdn.example.com/m.glb');

    const smallRes = new Response(Buffer.from('hello'), { status: 200 });
    assert.equal((await readResponseBufferWithLimit(smallRes, 10)).toString('utf8'), 'hello');
    const bigRes = new Response(Buffer.alloc(32), { status: 200 });
    await assert.rejects(() => readResponseBufferWithLimit(bigRes, 8), /exceeded|exceeds/i);
  });
});

describe('Wave 1 MCP trust boundary', () => {
  it('removes unsafe override arguments from MCP schemas and rejects them at runtime', async () => {
    const schemaByName = new Map(MCP_TOOLS.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {})]));
    for (const toolName of [
      'inspect_views',
      'audit_scene',
      'compare_reference',
      'record_video',
      'query_scene',
      'patch_scene',
      'inspect_entity',
      'validate_blueprint',
      'auto_fix_scene',
      'verify_scene',
    ]) {
      assert.ok(!schemaByName.get(toolName)?.includes('chromePath'), `${toolName} must not expose chromePath`);
    }
    assert.ok(!schemaByName.get('record_video')?.includes('ffmpegPath'));
    assert.ok(!schemaByName.get('generate_pbr')?.includes('httpUrl'));
    assert.ok(!schemaByName.get('compile_pbr')?.includes('inferenceUrl'));
    assert.ok(!schemaByName.get('fetch_geo')?.includes('overpassUrl'));
    assert.ok(!schemaByName.get('fetch_geo')?.includes('demUrl'));

    const callTool = async (name: string, args: Record<string, unknown>) =>
      await handleMcpRequest({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });

    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['inspect_views', { url: 'http://127.0.0.1:4173/', chromePath: '/bin/sh' }, /chromePath/i],
      ['record_video', { url: 'http://127.0.0.1:4173/', durationSec: 1, ffmpegPath: '/bin/sh' }, /ffmpegPath/i],
      ['generate_pbr', { prompt: 'stone', httpUrl: 'https://evil.example/' }, /httpUrl/i],
      ['compile_pbr', { albedoPath: 'a.png', inferenceUrl: 'https://evil.example/' }, /inferenceUrl/i],
      ['fetch_geo', { lat: 0, lon: 0, overpassUrl: 'https://evil.example/' }, /overpassUrl/i],
      ['fetch_geo', { lat: 0, lon: 0, demUrl: 'https://evil.example/' }, /demUrl/i],
      ['add_blocks', { blocks: ['evil'], from: 'https://evil.example/blocks' }, /disabled in MCP/i],
      ['inspect_views', { url: 'file:///etc/passwd' }, /scheme/i],
      ['inspect_views', { url: 'https://example.com/' }, /loopback/i],
    ];

    for (const [toolName, args, pattern] of cases) {
      const res = await callTool(toolName, args);
      assert.ok(res && 'result' in res, `Expected MCP result for ${toolName}`);
      assert.equal((res.result as { isError?: boolean }).isError, true, `Expected isError=true for ${toolName}`);
      const text = (res.result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? '';
      assert.match(text, pattern, `Unexpected error for ${toolName}: ${text}`);
    }
  });
});

describe('Wave 1 provider secrets, SSRF, path containment & preview hardening', () => {
  it('uses x-goog-api-key header for Gemini and blocks env token leakage to mismatched override URLs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-sec-prov-'));
    try {
      const pngBytes = await sharp(Buffer.alloc(16 * 16 * 3, 128), {
        raw: { width: 16, height: 16, channels: 3 },
      })
        .png()
        .toBuffer();

      let seenGeminiUrl = '';
      let seenGeminiKeyHeader = '';
      const geminiFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        seenGeminiUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenGeminiKeyHeader = headers['x-goog-api-key'] ?? '';
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ inlineData: { data: pngBytes.toString('base64'), mimeType: 'image/png' } }] } },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch;

      await generatePbr({
        prompt: 'weathered basalt',
        provider: 'gemini',
        apiKey: 'gem-secret-123',
        outDir: path.join(tmpDir, 'gem'),
        size: 16,
        noCache: true,
        env: {},
        fetchImpl: geminiFetch,
      });
      assert.ok(!seenGeminiUrl.includes('key='), `Gemini URL leaked API key: ${seenGeminiUrl}`);
      assert.equal(seenGeminiKeyHeader, 'gem-secret-123');

      let seenHttpAuth: string | undefined = 'unset';
      const httpFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenHttpAuth = headers.Authorization;
        return new Response(new Uint8Array(pngBytes), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }) as typeof fetch;

      await generatePbr({
        prompt: 'oak planks',
        provider: 'http',
        httpUrl: 'https://override.example/gen',
        outDir: path.join(tmpDir, 'http'),
        size: 16,
        noCache: true,
        env: {
          STAGEBLOCK_IMAGE_URL: 'https://configured.example/gen',
          STAGEBLOCK_IMAGE_TOKEN: 'super-secret-token',
        },
        fetchImpl: httpFetch,
      });
      assert.equal(seenHttpAuth, undefined, 'STAGEBLOCK_IMAGE_TOKEN must not be sent to mismatched httpUrl');

      let seenInfAuth: string | undefined = 'unset';
      const infFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenInfAuth = headers.Authorization;
        return new Response(
          JSON.stringify({ normalBase64: pngBytes.toString('base64') }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch;

      await estimateNormals(new Uint8Array(16 * 16 * 3), 16, 2.2, false, {
        mode: 'remote',
        inferenceUrl: 'https://evil.example/estimate-normals',
        env: {
          STAGEBLOCK_PBR_INFERENCE_URL: 'https://trusted.example/pbr',
          STAGEBLOCK_PBR_INFERENCE_TOKEN: 'inf-secret-token',
        },
        fetchImpl: infFetch,
      });
      assert.equal(seenInfAuth, undefined, 'STAGEBLOCK_PBR_INFERENCE_TOKEN must not be sent to mismatched inferenceUrl');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('blocks HTML export path traversal, blocksDir escapes, fetchRefs symlink escapes, and preview Host/CORS/symlink abuses', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-sec-fs-'));
    try {
      // 1) HTML export traversal
      const proj = path.join(tmpDir, 'exp');
      const dist = path.join(proj, 'dist');
      await fs.mkdir(dist, { recursive: true });
      await fs.writeFile(path.join(tmpDir, 'secret.js'), 'SECRET_KEY=1', 'utf8');
      await fs.writeFile(
        path.join(dist, 'index.html'),
        '<!doctype html><html><head><script type="module" src="../../secret.js"></script></head><body></body></html>',
        'utf8',
      );
      await assert.rejects(
        () =>
          exportProject({
            projectDir: proj,
            format: 'html',
            runBuild: false,
            outPath: path.join(tmpDir, 'out.html'),
          }),
        /escapes allowed directory/i,
      );

      // 2) stageblock.json blocksDir traversal in syncBlocks, installExternalBlocks, and runDoctor
      const badProj = path.join(tmpDir, 'bad-proj');
      await fs.mkdir(badProj, { recursive: true });
      await fs.writeFile(
        path.join(badProj, 'stageblock.json'),
        JSON.stringify({ version: '3.2.0', blocksDir: '../../outside-blocks' }),
        'utf8',
      );
      await assert.rejects(() => syncBlocks({ dir: badProj }), /escapes allowed directory/i);
      await assert.rejects(
        () => installExternalBlocks({ dir: badProj, blocks: ['x'], from: tmpDir }),
        /escapes allowed directory/i,
      );
      const docRes = await runDoctor({ dir: badProj });
      assert.ok(docRes.checks.some((c) => c.status === 'fail' && /escapes allowed directory/i.test(c.message)));

      // 3) fetchRefs symlink escape
      const refsProj = path.join(tmpDir, 'refs-proj');
      const outsideRefs = path.join(tmpDir, 'outside-refs');
      await fs.mkdir(path.join(refsProj, '.stageblock'), { recursive: true });
      await fs.mkdir(outsideRefs, { recursive: true });
      await fs.symlink(outsideRefs, path.join(refsProj, '.stageblock', 'refs'));
      await assert.rejects(
        () =>
          fetchReferencePhotos({
            dir: refsProj,
            shots: { hero: ['stone wall'] },
          }),
        /\.stageblock/i,
      );

      // 4) preview.ts Host check, no wildcard CORS, and symlink escape block
      const prevRoot = path.join(tmpDir, 'prev');
      const prevOutside = path.join(tmpDir, 'prev-out');
      await fs.mkdir(prevRoot, { recursive: true });
      await fs.mkdir(prevOutside, { recursive: true });
      await fs.writeFile(path.join(prevRoot, 'index.html'), '<h1>hi</h1>', 'utf8');
      await fs.writeFile(path.join(prevOutside, 'secret.txt'), 'NOPE', 'utf8');
      await fs.symlink(path.join(prevOutside, 'secret.txt'), path.join(prevRoot, 'leak.txt'));

      const srv = await startPreviewServer({ target: prevRoot, port: 0 });
      try {
        const staticRes = await fetch(srv.url, { headers: { Origin: 'https://evil.example' } });
        assert.equal(staticRes.status, 200);
        assert.equal(staticRes.headers.get('access-control-allow-origin'), null);

        const sseRes = await fetch(`${srv.url}__stageblock/events`, {
          headers: { Origin: 'https://evil.example' },
        });
        assert.equal(sseRes.status, 403);

        const symRes = await fetch(`${srv.url}leak.txt`);
        assert.equal(symRes.status, 403);

        const hostStatus = await new Promise<number>((resolve, reject) => {
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port: srv.port,
              path: '/',
              method: 'GET',
              headers: { Host: 'rebind.evil.example' },
            },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on('error', reject);
          req.end();
        });
        assert.equal(hostStatus, 403);
      } finally {
        await srv.close();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 1 bug fixes', () => {
  it('accepts --refs-dir and --motion-strip flags in CLI index.ts and keeps starter blocks in sync', async () => {
    const indexSrc = await fs.readFile(path.join(REPO_ROOT, 'packages', 'cli', 'src', 'index.ts'), 'utf8');
    assert.ok(indexSrc.includes("getStringFlag(flags, 'refs-dir') ?? getStringFlag(flags, 'refs')"));
    assert.ok(indexSrc.includes("getBoolFlag(flags, 'motion-strip') || getBoolFlag(flags, 'motion')"));
    assert.ok(indexSrc.includes('[--studio]'));

    const { stdout } = await execFileAsync(process.execPath, [CLI_ENTRY, '--help']);
    assert.ok(stdout.includes('--refs-dir'));
    assert.ok(stdout.includes('--motion-strip'));
    assert.ok(stdout.includes('--studio'));

    const docRes = await runDoctor({
      dir: path.join(REPO_ROOT, 'starter'),
      registryDir: path.join(REPO_ROOT, 'registry', 'blocks'),
    });
    const blockCheck = docRes.checks.find((c) => c.id === 'stage-kit-blocks');
    assert.equal(blockCheck?.status, 'pass', blockCheck?.message);
  });

  it('aligns default foliage/terrain sunDirection with default sky t=0.72 and binds sky live without mutating it', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-sec-sun-'));
    try {
      const foliageMod = (await loadRegistryBlockModule('foliage', tmpDir)) as {
        createProceduralGrassField: (opts: Record<string, unknown>) => {
          material: THREE.MeshStandardMaterial;
          setSunDirection: (d: THREE.Vector3) => void;
          dispose: () => void;
        };
      };
      const terrainMod = (await loadRegistryBlockModule('terrain', tmpDir)) as {
        createTerrain: (opts: Record<string, unknown>) => {
          material: THREE.MeshStandardMaterial;
          setSunDirection: (d: THREE.Vector3) => void;
          dispose: () => void;
        };
      };

      const defaultSkyDir = new THREE.Vector3(
        Math.sin(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
        Math.sin(THREE.MathUtils.degToRad(9.5)),
        Math.cos(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
      ).normalize();

      // Default foliage grass aligns with default sky t=0.72 (>0.99 dot)
      const grassDef = foliageMod.createProceduralGrassField({ instances: [new THREE.Matrix4()] });
      const grassDefShader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: '#include <common>\n#include <begin_vertex>',
        fragmentShader:
          '#include <common>\n#include <lights_physical_pars_fragment>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <tonemapping_fragment>',
      };
      grassDef.material.onBeforeCompile(grassDefShader as never, {} as never);
      const grassDefDir = grassDefShader.uniforms.uSbGrassSunDir.value as THREE.Vector3;
      assert.ok(
        grassDefDir.dot(defaultSkyDir) > 0.99,
        `Expected grass default sunDir dot sky > 0.99, got ${grassDefDir.dot(defaultSkyDir)}`,
      );
      let capturedGrassUniforms: Record<string, THREE.IUniform> = {};
      // Verify live sky binding directly via custom shader compile capture
      const skyStub = { sunDirection: new THREE.Vector3(0.2, 0.8, 0.5).normalize() };
      const grassLive = foliageMod.createProceduralGrassField({
        instances: [new THREE.Matrix4()],
        sky: skyStub,
      });
      const grassShader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: '#include <common>\n#include <begin_vertex>',
        fragmentShader:
          '#include <common>\n#include <lights_physical_pars_fragment>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <tonemapping_fragment>',
      };
      grassLive.material.onBeforeCompile(grassShader as never, {} as never);
      capturedGrassUniforms = grassShader.uniforms;
      assert.strictEqual(capturedGrassUniforms.uSbGrassSunDir.value, skyStub.sunDirection);
      const originalSkyX = skyStub.sunDirection.x;
      grassLive.setSunDirection(new THREE.Vector3(-1, 0, 0));
      assert.equal(skyStub.sunDirection.x, originalSkyX, 'setSunDirection must not mutate borrowed sky.sunDirection');
      grassLive.dispose();
      grassDef.dispose();

      // Terrain sunlit ground binds live and matches defaultSkyDir when omitted
      const terrainDef = terrainMod.createTerrain({ sunlitGround: true, size: [10, 10], segments: [4, 4] });
      const tDefShader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: '#include <common>\n#include <worldpos_vertex>',
        fragmentShader:
          '#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <aomap_fragment>\n#include <lights_physical_pars_fragment>\n#include <lights_fragment_end>',
      };
      terrainDef.material.onBeforeCompile(tDefShader as never, {} as never);
      const terrainDefDir = tDefShader.uniforms.uSbGroundSunDir.value as THREE.Vector3;
      assert.ok(
        terrainDefDir.dot(defaultSkyDir) > 0.99,
        `Expected terrain default sunDir dot sky > 0.99, got ${terrainDefDir.dot(defaultSkyDir)}`,
      );
      terrainDef.dispose();

      const tLive = terrainMod.createTerrain({
        sunlitGround: { sky: skyStub },
        size: [10, 10],
        segments: [4, 4],
      });
      const tLiveShader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: '#include <common>\n#include <worldpos_vertex>',
        fragmentShader:
          '#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <aomap_fragment>\n#include <lights_physical_pars_fragment>\n#include <lights_fragment_end>',
      };
      tLive.material.onBeforeCompile(tLiveShader as never, {} as never);
      assert.strictEqual(tLiveShader.uniforms.uSbGroundSunDir.value, skyStub.sunDirection);
      tLive.setSunDirection(new THREE.Vector3(0, 1, 0));
      assert.equal(skyStub.sunDirection.x, originalSkyX, 'terrain.setSunDirection must not mutate borrowed sky.sunDirection');
      tLive.dispose();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
