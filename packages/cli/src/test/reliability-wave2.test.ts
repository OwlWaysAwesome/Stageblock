import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import sharp from 'sharp';
import * as THREE from 'three';
import ts from 'typescript';
import { getBoolFlag, parseArgv } from '../args.js';
import { LoopbackCdpSocket } from '../cdp.js';
import { fetchReferencePhotos } from '../fetchRefs.js';
import { ingestAsset } from '../ingest.js';
import { ingestSplat } from '../ingestSplat.js';
import { runMcpServer } from '../mcp.js';
import { startPreviewServer } from '../preview.js';
import { runVerifyScene } from '../verifyScene.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

async function loadRegistryBlockModule(
  name: string,
  tmpDir: string,
): Promise<Record<string, unknown>> {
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

  const threeHref = import.meta.resolve('three');
  const webgpuHref = import.meta.resolve('three/webgpu');
  const tslHref = import.meta.resolve('three/tsl');

  const shaderHookSrc = await fs.readFile(
    path.join(REPO_ROOT, 'registry', 'blocks', 'shaderHook.ts'),
    'utf8',
  );
  const shaderHookOut = ts.transpileModule(shaderHookSrc, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: 'shaderHook.ts',
  });
  const outHook = path.join(tmpDir, 'shaderHook.mjs');
  await fs.writeFile(
    outHook,
    shaderHookOut.outputText.replace(/from\s+['"]three['"]/g, `from ${JSON.stringify(threeHref)}`),
    'utf8',
  );

  const outStage = path.join(tmpDir, 'stage.mjs');
  await fs.writeFile(
    outStage,
    `export const DEFAULT_MAX_DRAW_CALLS = 600;\nexport const DEFAULT_MIN_AVG_FPS = 45;\nexport function createStage() { throw new Error('unused in unit test'); }\n`,
    'utf8',
  );

  let rewritten = transpiled.outputText
    .replace(/from\s+['"]three['"]/g, `from ${JSON.stringify(threeHref)}`)
    .replace(/from\s+['"]three\/webgpu['"]/g, `from ${JSON.stringify(webgpuHref)}`)
    .replace(/from\s+['"]three\/tsl['"]/g, `from ${JSON.stringify(tslHref)}`)
    .replace(/import\(['"]three\/webgpu['"]\)/g, `import(${JSON.stringify(webgpuHref)})`)
    .replace(/import\(['"]three\/tsl['"]\)/g, `import(${JSON.stringify(tslHref)})`)
    .replace(
      /from\s+['"]\.\/shaderHook(?:\.js)?['"]/g,
      `from ${JSON.stringify(pathToFileURL(outHook).href)}`,
    )
    .replace(
      /from\s+['"]\.\/stage(?:\.js)?['"]/g,
      `from ${JSON.stringify(pathToFileURL(outStage).href)}`,
    );

  // Stub unused relative imports if present
  const outPath = path.join(tmpDir, `${name}.mjs`);
  await fs.writeFile(outPath, rewritten, 'utf8');
  return (await import(pathToFileURL(outPath).href)) as Record<string, unknown>;
}

function makeSpzHeaderBuffer(fractionalBits: number, count = 0): Buffer {
  const buf = Buffer.alloc(16);
  buf.writeUInt32LE(0x5053474e, 0); // SPZ magic "NGSP"
  buf.writeUInt32LE(2, 4); // version 2
  buf.writeUInt32LE(count, 8);
  buf.writeUInt8(0, 12); // shDegree
  buf.writeUInt8(fractionalBits, 13);
  buf.writeUInt8(0, 14);
  buf.writeUInt8(0, 15);
  return buf;
}

describe('Wave 2 CLI boolean flag parsing', () => {
  it('treats Wave 2 inspection/verify flags as booleans without consuming positionals', () => {
    for (const flagName of [
      'motion-strip',
      'motion',
      'contact-sheet',
      'history',
      'studio',
      'strict-visual',
      'force-golden',
    ]) {
      const parsed = parseArgv(['verify', `--${flagName}`, 'positional-arg']);
      assert.equal(getBoolFlag(parsed.flags, flagName), true, `--${flagName} should be true`);
      assert.deepEqual(
        parsed.positionals,
        ['verify', 'positional-arg'],
        `--${flagName} must not swallow positional-arg`,
      );
    }
  });
});

describe('Wave 2 LoopbackCdpSocket hardening', () => {
  it('rejects non-loopback and non-ws URLs', async () => {
    await assert.rejects(
      () => LoopbackCdpSocket.connect('ws://example.com:9222/devtools/page/1'),
      /loopback/i,
    );
    await assert.rejects(
      () => LoopbackCdpSocket.connect('wss://127.0.0.1:9222/devtools/page/1'),
      /ws:\/\//i,
    );
  });

  it('rejects invalid Sec-WebSocket-Accept and accepts valid handshake + fragmented frames', async () => {
    let acceptValid = false;
    const sockets = new Set<import('node:stream').Duplex>();
    const server = http.createServer();
    server.on('upgrade', (req, socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => {});
      const key = req.headers['sec-websocket-key'];
      const accept = acceptValid
        ? crypto
            .createHash('sha1')
            .update(`${key}${WS_GUID}`)
            .digest('base64')
        : 'INVALID_ACCEPT_VALUE';
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '',
          '',
        ].join('\r\n'),
      );
      if (!acceptValid) {
        socket.end();
        return;
      }
      socket.on('data', () => {
        // Respond to id:1 with a fragmented text frame
        const reply = Buffer.from(JSON.stringify({ id: 1, result: { ok: true } }), 'utf8');
        const mid = Math.floor(reply.length / 2);
        const part1 = reply.subarray(0, mid);
        const part2 = reply.subarray(mid);
        const f1 = Buffer.concat([Buffer.from([0x01, part1.length]), part1]);
        const f2 = Buffer.concat([Buffer.from([0x80, part2.length]), part2]);
        socket.write(Buffer.concat([f1, f2]));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const wsUrl = `ws://127.0.0.1:${addr.port}/devtools/page/1`;

    try {
      await assert.rejects(
        () => LoopbackCdpSocket.connect(wsUrl),
        /Sec-WebSocket-Accept|handshake/i,
      );

      acceptValid = true;
      const sock = await LoopbackCdpSocket.connect(wsUrl);
      try {
        const res = await sock.send('Runtime.evaluate', { expression: '1+1' }, 5000);
        assert.deepEqual(res, { ok: true });
      } finally {
        sock.close();
      }
    } finally {
      for (const s of sockets) s.destroy();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Wave 2 verifyScene golden baseline gating', () => {
  it('blocks updateGolden when live pre-golden checks fail unless forceGolden is true', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-verify-'));
    try {
      const heroPath = path.join(tmpDir, 'hero.png');
      const goldenPath = path.join(tmpDir, 'golden.png');
      const oldGoldenBytes = await sharp({
        create: { width: 32, height: 24, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
      })
        .png()
        .toBuffer();
      const newHeroBytes = await sharp({
        create: { width: 32, height: 24, channels: 4, background: { r: 220, g: 80, b: 40, alpha: 1 } },
      })
        .png()
        .toBuffer();
      await fs.writeFile(heroPath, newHeroBytes);
      await fs.writeFile(goldenPath, oldGoldenBytes);

      // Stub inspectScene via transpiled copy of verifyScene.ts to simulate failing console error without Chrome
      const mockInspectPath = path.join(tmpDir, 'mock-inspect.mjs');
      await fs.writeFile(
        mockInspectPath,
        `export async function inspectScene() {
          return {
            status: 'FAIL',
            captures: [{ view: 'hero', path: ${JSON.stringify(heroPath)}, width: 32, height: 24, bytes: ${newHeroBytes.length} }],
            consoleErrors: ['Simulated console error'],
            pageErrors: [],
            audit: { pass: true, floating: [], overlaps: [], perf: { drawCalls: 10, passes: 1 } },
          };
        }\n`,
        'utf8',
      );
      const src = await fs.readFile(path.join(REPO_ROOT, 'packages/cli/src/verifyScene.ts'), 'utf8');
      const transpiled = ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: 'verifyScene.ts',
      });
      const sharpHref = import.meta.resolve('sharp');
      const diffHref = pathToFileURL(path.resolve(__dirname, '../perceptualDiff.js')).href;
      const rewritten = transpiled.outputText
        .replace(/from\s+['"]sharp['"]/g, `from ${JSON.stringify(sharpHref)}`)
        .replace(/from\s+['"]\.\/inspect\.js['"]/g, `from ${JSON.stringify(pathToFileURL(mockInspectPath).href)}`)
        .replace(/from\s+['"]\.\/perceptualDiff\.js['"]/g, `from ${JSON.stringify(diffHref)}`);
      const modPath = path.join(tmpDir, 'verifyScene-test.mjs');
      await fs.writeFile(modPath, rewritten, 'utf8');
      const { runVerifyScene: runMockedVerify } = (await import(pathToFileURL(modPath).href)) as {
        runVerifyScene: typeof runVerifyScene;
      };

      const blocked = await runMockedVerify({
        url: 'http://127.0.0.1:4173/',
        goldenPath,
        updateGolden: true,
        outDir: path.join(tmpDir, 'out-blocked'),
      });
      assert.equal(blocked.pass, false);
      assert.equal(blocked.goldenUpdated, undefined);
      assert.deepEqual(await fs.readFile(goldenPath), oldGoldenBytes);
      assert.ok(blocked.checks.some((c) => c.id === 'golden-baseline' && !c.pass));

      const forced = await runMockedVerify({
        url: 'http://127.0.0.1:4173/',
        goldenPath,
        updateGolden: true,
        forceGolden: true,
        outDir: path.join(tmpDir, 'out-forced'),
      });
      assert.equal(forced.goldenUpdated, true);
      assert.deepEqual(await fs.readFile(goldenPath), newHeroBytes);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 2 fetchRefs atomic staging & response limits', () => {
  it('preserves existing shot dir/credits on empty results and rejects oversized images', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-refs-'));
    try {
      const refsDir = path.join(tmpDir, '.stageblock', 'refs');
      const shotDir = path.join(refsDir, 'hero');
      await fs.mkdir(shotDir, { recursive: true });
      const keepFile = path.join(shotDir, '01-existing.jpg');
      await fs.writeFile(keepFile, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
      const creditsPath = path.join(refsDir, 'CREDITS.md');
      await fs.writeFile(
        creditsPath,
        [
          '# Reference Photo Credits',
          '',
          '| File | Title | Author | License | Source | Search |',
          '|---|---|---|---|---|---|',
          '| hero/01-existing.jpg | Existing | Alice | CC0 | https://commons.wikimedia.org/wiki/File:Existing.jpg | stone |',
          '',
        ].join('\n'),
        'utf8',
      );

      const oversizedFetch = (async (input: string | URL | Request) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (u.includes('w/api.php')) {
          return new Response(
            JSON.stringify({
              query: {
                pages: {
                  '1': {
                    title: 'File:Huge.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/wikipedia/commons/huge.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Huge.jpg',
                        mime: 'image/jpeg',
                        width: 1200,
                        extmetadata: { LicenseShortName: { value: 'CC0' } },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(Buffer.alloc(16), {
          status: 200,
          headers: {
            'content-type': 'image/jpeg',
            'content-length': String(30 * 1024 * 1024),
          },
        });
      }) as typeof fetch;

      const res = await fetchReferencePhotos({
        dir: tmpDir,
        shots: { hero: ['stone'] },
        fetchImpl: oversizedFetch,
        sleepImpl: async () => {},
        delayMs: 0,
      });
      assert.equal(res.status, 'WARN');
      assert.equal(res.totalSaved, 0);
      assert.ok((await fs.readFile(keepFile)).length > 0);
      assert.match(await fs.readFile(creditsPath, 'utf8'), /01-existing\.jpg/);
      const entries = await fs.readdir(refsDir);
      assert.ok(!entries.some((e) => e.startsWith('.tmp-')), `Staging dir leaked: ${entries.join(', ')}`);
      assert.ok(res.warnings?.some((w) => /exceeds limit|25/i.test(w) || /preserved existing/i.test(w)));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 2 splats & glTF bounds', () => {
  it('rejects fractionalBits > 24 in ingestSplat and splats.ts, and bounds gzip decompression', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-splat-'));
    try {
      const badSpzPath = path.join(tmpDir, 'bad.spz');
      await fs.writeFile(badSpzPath, zlib.gzipSync(makeSpzHeaderBuffer(25)));
      await assert.rejects(
        () => ingestSplat({ inputPath: badSpzPath, outDir: path.join(tmpDir, 'out') }),
        /fractionalBits/i,
      );

      const splatsMod = (await loadRegistryBlockModule('splats', tmpDir)) as {
        decodeSpzBuffer: (buf: Uint8Array) => Promise<unknown>;
      };
      await assert.rejects(
        () => splatsMod.decodeSpzBuffer(new Uint8Array(makeSpzHeaderBuffer(32))),
        /fractionalBits/i,
      );

      // 257 MiB zero buffer compresses to ~250 KB and triggers the 256 MiB streaming gunzip cap
      const bomb = zlib.gzipSync(Buffer.alloc(257 * 1024 * 1024));
      await assert.rejects(
        () => splatsMod.decodeSpzBuffer(new Uint8Array(bomb)),
        /maximum allowed size|268435456/i,
      );
      const bombPath = path.join(tmpDir, 'bomb.spz');
      await fs.writeFile(bombPath, bomb);
      await assert.rejects(
        () => ingestSplat({ inputPath: bombPath, outDir: path.join(tmpDir, 'out-bomb') }),
        /maxOutputLength|268435456|exceed/i,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('blocks unsafe external URIs in .gltf and .glb assets during ingestAsset', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-gltf-'));
    try {
      const cases = [
        { buffers: [{ uri: 'file:///etc/passwd', byteLength: 4 }] },
        { buffers: [{ uri: 'https://evil.example/a.bin', byteLength: 4 }] },
        { buffers: [{ uri: '../escape.bin', byteLength: 4 }] },
        { images: [{ uri: '%2e%2e%2fsecret.png' }] },
        { images: [{ uri: '/etc/shadow' }] },
      ];
      for (let i = 0; i < cases.length; i++) {
        const gltfPath = path.join(tmpDir, `bad-${i}.gltf`);
        await fs.writeFile(
          gltfPath,
          JSON.stringify({ asset: { version: '2.0' }, ...cases[i] }),
          'utf8',
        );
        await assert.rejects(
          () => ingestAsset({ inputPath: gltfPath, outDir: path.join(tmpDir, `out-${i}`) }),
          /Blocked glTF|escapes allowed/i,
        );
      }

      // GLB with escaping image URI in JSON chunk
      const jsonChunk = Buffer.from(
        JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: '../escape.png' }] }),
        'utf8',
      );
      const pad = (4 - (jsonChunk.length % 4)) % 4;
      const paddedJson = Buffer.concat([jsonChunk, Buffer.alloc(pad, 0x20)]);
      const header = Buffer.alloc(20);
      header.writeUInt32LE(0x46546c67, 0);
      header.writeUInt32LE(2, 4);
      header.writeUInt32LE(20 + paddedJson.length, 8);
      header.writeUInt32LE(paddedJson.length, 12);
      header.writeUInt32LE(0x4e4f534a, 16);
      const glbPath = path.join(tmpDir, 'bad.glb');
      await fs.writeFile(glbPath, Buffer.concat([header, paddedJson]));
      await assert.rejects(
        () => ingestAsset({ inputPath: glbPath, outDir: path.join(tmpDir, 'out-glb') }),
        /Blocked glTF|escapes allowed/i,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Wave 2 MCP bounded framing & concurrency', () => {
  it('emits -32600 once for an oversized line split across chunks and processes subsequent requests', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let outText = '';
    output.on('data', (chunk) => {
      outText += chunk.toString('utf8');
    });

    const serverPromise = runMcpServer({
      input,
      output,
      maxLineBytes: 128,
      maxConcurrentRequests: 2,
    });

    input.write('{"jsonrpc":"2.0","id":1,"method":"ping","padding":"' + 'x'.repeat(100));
    input.write('y'.repeat(100) + '"}\n');
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n');
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }) + '\n');
    // Trailing request without newline
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' }));
    input.end();

    await serverPromise;
    const lines = outText
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { id: number | null; error?: { code: number }; result?: unknown });

    const oversizedErrors = lines.filter((m) => m.error?.code === -32600);
    assert.equal(oversizedErrors.length, 1, `Expected exactly one -32600 error, got: ${outText}`);
    const ids = lines.filter((m) => m.result !== undefined).map((m) => m.id).sort();
    assert.deepEqual(ids, [2, 3, 4]);
  });
});

describe('Wave 2 sky shadows, WebGPU sun gating & XSS escaping', () => {
  it('disables sunLight shadows and fades intensity at Blue Hour while preserving Golden Dusk', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-sky-'));
    try {
      const skyMod = (await loadRegistryBlockModule('sky', tmpDir)) as {
        createPhysicalSky: (
          stage: unknown,
          opts?: Record<string, unknown>,
        ) => {
          sunLight: THREE.DirectionalLight;
          setTime: (t: number) => void;
          applyArtDirection: (preset: Record<string, unknown>) => void;
          dispose: () => void;
        };
      };

      let currentTarget: unknown = null;
      const clearColor = new THREE.Color(0x000000);
      let clearAlpha = 1;
      const fakeGl = {
        getExtension: () => null,
        getParameter: () => 0,
      };
      const fakeRenderer = {
        coordinateSystem: THREE.WebGLCoordinateSystem,
        capabilities: { isWebGL2: true, maxSamples: 4 },
        shadowMap: { enabled: true, type: THREE.PCFSoftShadowMap },
        xr: { enabled: false },
        toneMapping: THREE.AgXToneMapping,
        toneMappingExposure: 1.0,
        outputColorSpace: THREE.SRGBColorSpace,
        autoClear: true,
        state: {
          buffers: {
            color: { setMask: () => {} },
            depth: { setMask: () => {} },
            stencil: { setMask: () => {} },
          },
        },
        getContext: () => fakeGl,
        getRenderTarget: () => currentTarget,
        setRenderTarget: (rt: unknown) => {
          currentTarget = rt;
        },
        getActiveCubeFace: () => 0,
        getActiveMipmapLevel: () => 0,
        getClearColor: (out: THREE.Color) => out.copy(clearColor),
        getClearAlpha: () => clearAlpha,
        setClearColor: (c: THREE.ColorRepresentation, a = 1) => {
          clearColor.set(c);
          clearAlpha = a;
        },
        clear: () => {},
        render: () => {},
        compile: () => {},
        dispose: () => {},
      };
      const stage = {
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1000),
        renderer: fakeRenderer,
      };

      const sky = skyMod.createPhysicalSky(stage, { time: 0.72 });
      assert.equal(sky.sunLight.castShadow, true);
      assert.ok(sky.sunLight.intensity > 1);

      sky.setTime(0.86);
      assert.equal(sky.sunLight.castShadow, false);
      assert.equal(sky.sunLight.intensity, 0);

      sky.applyArtDirection({ sun: { elevationDeg: 14, intensity: 2.5 } });
      assert.equal(sky.sunLight.castShadow, true);

      sky.applyArtDirection({ sun: { elevationDeg: -2, intensity: 1.0 } });
      assert.equal(sky.sunLight.castShadow, false);

      sky.dispose();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('detaches borrowed sunDirection in createTslSunlitGroundMaterial.setSunDirection', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-webgpu-'));
    try {
      const webgpuMod = (await loadRegistryBlockModule('webgpu', tmpDir)) as {
        createTslSunlitGroundMaterial: (opts?: Record<string, unknown>) => Promise<{
          material: THREE.Material;
          usedCustomLightingModel: boolean;
          setSunDirection: (dir: THREE.Vector3) => void;
          dispose: () => void;
        }>;
      };
      const extSun = new THREE.Vector3(0.3, 0.5, 0.8).normalize();
      const origClone = extSun.clone();
      const res = await webgpuMod.createTslSunlitGroundMaterial({ sky: { sunDirection: extSun } });
      try {
        assert.ok(res.material);
        res.setSunDirection(new THREE.Vector3(0, 10, 0));
        assert.ok(extSun.distanceTo(origClone) < 1e-6, 'setSunDirection must not mutate borrowed sky.sunDirection');
      } finally {
        res.dispose();
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('escapes HTML entities in preview auto-viewer and avoids innerHTML sinks in lens/studio', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-w2-xss-'));
    try {
      const evilFile = path.join(tmpDir, `scene&<x>"'.scene.json`);
      await fs.writeFile(evilFile, JSON.stringify({ entities: [] }), 'utf8');
      const server = await startPreviewServer({ target: evilFile, host: '127.0.0.1', port: 0 });
      try {
        const res = await fetch(server.url);
        const html = await res.text();
        assert.ok(!html.includes('<x>'), 'Raw <x> must be escaped');
        assert.ok(html.includes('scene&amp;&lt;x&gt;&quot;&#39;.scene.json'));
      } finally {
        await server.close();
      }

      const lensSrc = await fs.readFile(path.join(REPO_ROOT, 'registry/blocks/lens.ts'), 'utf8');
      const studioSrc = await fs.readFile(path.join(REPO_ROOT, 'registry/blocks/studio.ts'), 'utf8');
      assert.ok(!lensSrc.includes('hudMetricsSpan.innerHTML'), 'lens HUD must not use innerHTML');
      assert.ok(!studioSrc.includes('head.innerHTML'), 'studio slider head must not use innerHTML');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
