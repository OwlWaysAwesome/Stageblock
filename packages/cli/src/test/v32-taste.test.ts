import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import ts from 'typescript';
import {
  ART_DIRECTIONS,
  SLOP_CHECKLIST,
  getArtDirectionById,
  matchArtDirection,
} from '../artDirections.js';
import {
  assertStageblockRefsDir,
  fetchReferencePhotos,
  parseAcceptedLicense,
  sanitizeCreditCell,
} from '../fetchRefs.js';
import { handleMcpRequest } from '../mcp.js';
import { compileWorldBlueprint } from '../planWorld.js';
import {
  analyzeFrameMetrics,
  composeContactSheet,
  computeMotionStripDiffs,
  evaluateVisualSlopFlags,
  formatVisualCheckMarkdown,
} from '../visualCheck.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const REGISTRY_DIR = path.join(REPO_ROOT, 'registry', 'blocks');

const JPEG_BYTES = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  Buffer.alloc(32, 1),
]);
const BAD_BYTES = Buffer.from('<html>not an image</html>', 'utf8');

function makeMockShader() {
  return {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: [
      '#include <common>',
      'void main() {',
      '#include <beginnormal_vertex>',
      '#include <begin_vertex>',
      '#include <worldpos_vertex>',
      '#include <project_vertex>',
      '}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>',
      '#include <color_fragment>',
      '#include <map_fragment>',
      '#include <alphatest_fragment>',
      '#include <roughnessmap_fragment>',
      '#include <metalnessmap_fragment>',
      '#include <normal_fragment_maps>',
      '#include <emissivemap_fragment>',
      '#include <lights_physical_pars_fragment>',
      '#include <lights_fragment_begin>',
      '#include <lights_fragment_end>',
      '#include <aomap_fragment>',
      '#include <fog_fragment>',
      'void main() {}',
    ].join('\n'),
  };
}

function rewriteRelativeImportsToMjs(jsCode: string): string {
  return jsCode
    .replace(/(from\s+['"])(\.\/[^'"]+?)(?<!\.m?js)(['"])/g, '$1$2.mjs$3')
    .replace(/(import\s+['"])(\.\/[^'"]+?)(?<!\.m?js)(['"])/g, '$1$2.mjs$3');
}

async function resolveThreeDir(): Promise<string> {
  const candidates = [
    path.join(REPO_ROOT, 'packages', 'layout', 'node_modules', 'three'),
    path.join(REPO_ROOT, 'node_modules', 'three'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'package.json'));
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(`Could not locate three package in: ${candidates.join(', ')}`);
}

describe('v3.2 fetchRefs confinement & license hygiene', () => {
  it('enforces strict .stageblock/ confinement and rejects public/dist/src', () => {
    const ok1 = assertStageblockRefsDir('/tmp/my-proj/.stageblock/refs');
    const ok2 = assertStageblockRefsDir('/tmp/my-proj/.stageblock/custom/refs');
    assert.ok(ok1.endsWith(path.join('.stageblock', 'refs')));
    assert.ok(ok2.endsWith(path.join('.stageblock', 'custom', 'refs')));

    for (const bad of [
      '/tmp/my-proj/public/refs',
      '/tmp/my-proj/refs',
      '/tmp/my-proj/dist/refs',
      '/tmp/my-proj/.stageblock/public/refs',
      '/tmp/my-proj/.stageblock/src/refs',
      '/tmp/my-proj/.stageblock/dist/refs',
    ]) {
      assert.throws(() => assertStageblockRefsDir(bad), /stageblock/i, `Expected rejection for ${bad}`);
    }
  });

  it('sanitizes HTML/Markdown credit cells and enforces strict CC0/PD/CC-BY allowlist', () => {
    assert.equal(sanitizeCreditCell('<b>Alice | Smith</b>\n[evil](http://x)'), 'Alice / Smith evil(http://x)');
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'CC0 1.0' } }), 'CC0 1.0');
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'Public domain' } }), 'Public domain');
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'CC BY 4.0' } }), 'CC BY 4.0');
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'CC BY-SA 3.0' } }), 'CC BY-SA 3.0');
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'CC BY-NC 4.0' } }), null);
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'CC BY-ND 4.0' } }), null);
    assert.equal(parseAcceptedLicense({ LicenseShortName: { value: 'All rights reserved' } }), null);
    assert.equal(parseAcceptedLicense({}), null);
  });

  it('filters licenses, pins hosts/redirects, verifies magic bytes, respects REJECTED.txt, and preserves OBSERVATIONS.md', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-v32-refs-'));
    try {
      const bpDir = path.join(tmpDir, '.stageblock');
      await fs.mkdir(bpDir, { recursive: true });
      const bpPath = path.join(bpDir, 'blueprint.json');
      await fs.writeFile(
        bpPath,
        JSON.stringify({
          subject: 'misty pine valley',
          referencePlan: { hero: ['foggy pine valley'] },
        }),
        'utf8',
      );
      const refsDir = path.join(bpDir, 'refs');
      await fs.mkdir(refsDir, { recursive: true });
      await fs.writeFile(
        path.join(refsDir, 'REJECTED.txt'),
        '# Skip rejected item\nhttps://commons.wikimedia.org/wiki/File:Rejected.jpg\n',
        'utf8',
      );
      const obsPath = path.join(refsDir, 'OBSERVATIONS.md');
      await fs.writeFile(obsPath, '# My kept notes\nKeep this line!\n', 'utf8');

      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('commons.wikimedia.org/w/api.php')) {
          return new Response(
            JSON.stringify({
              query: {
                pages: {
                  1: {
                    title: 'File:ValidCC0.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/ValidCC0.jpg',
                        thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/ValidCC0.jpg/1600px-ValidCC0.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:ValidCC0.jpg',
                        width: 1600,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: {
                          LicenseShortName: { value: 'CC0 1.0' },
                          Artist: { value: '<a href="http://x">Jane | Doe</a>' },
                        },
                      },
                    ],
                  },
                  2: {
                    title: 'File:BadNC.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/wikipedia/commons/b/b2/BadNC.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:BadNC.jpg',
                        width: 1600,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY-NC 4.0' } },
                      },
                    ],
                  },
                  3: {
                    title: 'File:Rejected.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/wikipedia/commons/c/c3/Rejected.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Rejected.jpg',
                        width: 1600,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
                      },
                    ],
                  },
                  4: {
                    title: 'File:BadHost.jpg',
                    imageinfo: [
                      {
                        url: 'https://evil.example.com/BadHost.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:BadHost.jpg',
                        width: 1600,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
                      },
                    ],
                  },
                  5: {
                    title: 'File:BadMagic.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/wikipedia/commons/d/d4/BadMagic.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:BadMagic.jpg',
                        width: 1600,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
                      },
                    ],
                  },
                  6: {
                    title: 'File:BadRedirect.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/wikipedia/commons/e/e5/BadRedirect.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:BadRedirect.jpg',
                        width: 1600,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('ValidCC0.jpg')) {
          return new Response(JPEG_BYTES, { status: 200, headers: { 'content-type': 'image/jpeg' } });
        }
        if (url.includes('BadMagic.jpg')) {
          return new Response(BAD_BYTES, { status: 200, headers: { 'content-type': 'image/jpeg' } });
        }
        if (url.includes('BadRedirect.jpg')) {
          const r = new Response(JPEG_BYTES, { status: 200, headers: { 'content-type': 'image/jpeg' } });
          Object.defineProperty(r, 'url', { value: 'https://evil-cdn.example.net/steal.jpg' });
          return r;
        }
        return new Response('nope', { status: 404 });
      };

      const res = await fetchReferencePhotos({
        dir: tmpDir,
        outDir: refsDir,
        blueprintPath: bpPath,
        perShot: 3,
        delayMs: 0,
        fetchImpl: mockFetch,
        sleepImpl: async () => {},
      });

      assert.equal(res.totalSaved, 1);
      const saved = res.shots[0].saved;
      assert.equal(saved.length, 1);
      assert.equal(saved[0].license, 'CC0 1.0');
      assert.ok(!saved[0].author.includes('<') && !saved[0].author.includes('|'));

      const credits = await fs.readFile(path.join(refsDir, 'CREDITS.md'), 'utf8');
      assert.ok(credits.includes('Jane / Doe'));
      assert.ok(!credits.includes('<a href='));
      const keptObs = await fs.readFile(obsPath, 'utf8');
      assert.ok(keptObs.includes('Keep this line!'));

      await assert.rejects(
        () =>
          fetchReferencePhotos({
            dir: tmpDir,
            outDir: path.join(tmpDir, 'public', 'refs'),
            shots: { hero: ['pine valley'] },
            fetchImpl: mockFetch,
            sleepImpl: async () => {},
          }),
        /\.stageblock/i,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('v3.2 art directions & planWorld dials', () => {
  it('ships 25 valid art-direction presets and 6 anti-slop checklist categories', () => {
    assert.equal(ART_DIRECTIONS.length, 25);
    const ids = new Set(ART_DIRECTIONS.map((d) => d.id));
    assert.equal(ids.size, 25);
    for (const required of [
      'gallery-museum-daylight',
      'clean-product-studio',
      'underwater-coral-reef',
      'orbital-scifi-bay',
    ]) {
      assert.ok(getArtDirectionById(required), `Missing preset ${required}`);
    }
    for (const d of ART_DIRECTIONS) {
      assert.ok(d.palette.length >= 3, `${d.id}: palette missing`);
      assert.ok(d.killsIt.length >= 1, `${d.id}: killsIt missing`);
      assert.ok(d.referenceQueries.hero.length >= 1, `${d.id}: hero queries missing`);
    }
    assert.deepEqual(Object.keys(SLOP_CHECKLIST).sort(), [
      'color',
      'frame',
      'light',
      'motion',
      'placement',
      'surfaces',
    ]);
    assert.equal(
      matchArtDirection('misty pine valley at sunrise', { environment: 'outdoor', lightingMood: 'twilight' }).id,
      'misty-pine-valley-sunrise',
    );
    assert.equal(
      matchArtDirection('clean minimalist product studio turntable', { environment: 'studio', lightingMood: 'studio' }).id,
      'clean-product-studio',
    );
  });

  it('keeps single-arg compileWorldBlueprint backward compatible and applies dials/direction', () => {
    const legacy = compileWorldBlueprint('misty pine valley at sunrise');
    assert.ok(legacy.subject);
    assert.ok(legacy.declare);
    assert.ok(legacy.artDirection);
    assert.ok(legacy.referencePlan);

    const stylized = compileWorldBlueprint('cozy candy village', {
      dials: { realism: 2, density: 8, life: 8 },
      direction: 'toon-countryside-afternoon',
      cameraFraming: 'low-drone',
    });
    assert.equal(stylized.artDirection?.id, 'toon-countryside-afternoon');
    assert.equal(stylized.declare?.cameraFraming, 'low-drone');
    assert.ok(stylized.visualPipeline.disable.includes('parallax-occlusion-mapping'));
    assert.ok(stylized.visualPipeline.disable.includes('rain-puddles-weathering'));
    assert.ok(stylized.visualPipeline.enable.includes('stylized-flat-toning'));
    assert.ok(stylized.recommendedBlocks?.includes('audio'));
    assert.ok(stylized.recommendedBlocks?.includes('fx'));
    const toonPreset = getArtDirectionById('toon-countryside-afternoon')!;
    for (const killItem of toonPreset.killsIt) {
      assert.ok(
        stylized.doNotHallucinate?.includes(killItem),
        `Expected killsIt item in doNotHallucinate: ${killItem}`,
      );
    }

    const studio = compileWorldBlueprint('sleek headphones showcase', {
      dials: { realism: 8, density: 3, life: 9 },
      direction: 'clean-product-studio',
    });
    assert.equal(studio.artDirection?.id, 'clean-product-studio');
    assert.ok(!studio.recommendedBlocks?.includes('audio'));
  });
});

describe('v3.2 visualCheck metrics, anti-slop flags, motion diffs & contact sheet', () => {
  it('flags blank, flat-bottom (non-studio), uniform-green, clipped/crushed, ref drift, and frozen slow-mo', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-v32-vc-'));
    try {
      const mkPng = async (name: string, w: number, h: number, fn: (x: number, y: number) => [number, number, number]) => {
        const buf = Buffer.alloc(w * h * 3);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const [r, g, b] = fn(x, y);
            const i = (y * w + x) * 3;
            buf[i] = r;
            buf[i + 1] = g;
            buf[i + 2] = b;
          }
        }
        const out = path.join(tmpDir, name);
        await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toFile(out);
        return out;
      };

      const blank = await mkPng('blank.png', 160, 90, () => [80, 90, 100]);
      const flatBot = await mkPng('flatbot.png', 160, 90, (x, y) =>
        y < 60 ? ((x + y) % 16 < 8 ? [210, 220, 235] : [40, 50, 70]) : [95, 105, 115],
      );
      const uniformGreen = await mkPng('ugreen.png', 160, 90, (x, y) =>
        y < 18 ? [190, 210, 235] : ((x ^ y) & 1 ? [60, 130, 55] : [64, 135, 58]),
      );
      const variedGreen = await mkPng('vgreen.png', 160, 90, (x, y) =>
        y < 18
          ? [190, 210, 235]
          : [40 + ((x * 3) % 70), 90 + ((y * 5) % 110), 25 + ((x + y) % 60)],
      );
      const clipped = await mkPng('clipped.png', 160, 90, (_x, y) =>
        y < 40 ? [255, 255, 255] : [50, 55, 65],
      );
      const crushed = await mkPng('crushed.png', 160, 90, (_x, y) =>
        y < 50 ? [2, 2, 2] : [140, 145, 155],
      );
      const movingA = await mkPng('ma.png', 160, 90, (x, y) =>
        x < 60 && y > 20 && y < 70 ? [240, 240, 240] : [20, 30, 40],
      );
      const movingB = await mkPng('mb.png', 160, 90, (x, y) =>
        x > 50 && x < 110 && y > 20 && y < 70 ? [240, 240, 240] : [20, 30, 40],
      );

      const blankRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: blank, metrics: await analyzeFrameMetrics(blank) }],
        references: [],
      });
      assert.ok(blankRes.hardFlags.some((f) => /blank|flat color/i.test(f)));

      const flatRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: flatBot, metrics: await analyzeFrameMetrics(flatBot) }],
        references: [],
        isStudioScene: false,
      });
      assert.ok(flatRes.hardFlags.some((f) => /bottom third/i.test(f)));

      const flatStudioRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: flatBot, metrics: await analyzeFrameMetrics(flatBot) }],
        references: [],
        isStudioScene: true,
      });
      assert.ok(!flatStudioRes.hardFlags.some((f) => /bottom third/i.test(f)));

      const uGreenRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: uniformGreen, metrics: await analyzeFrameMetrics(uniformGreen) }],
        references: [],
      });
      assert.ok(uGreenRes.warnFlags.some((f) => /uniform green/i.test(f)));

      const vGreenRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: variedGreen, metrics: await analyzeFrameMetrics(variedGreen) }],
        references: [],
      });
      assert.ok(!vGreenRes.warnFlags.some((f) => /uniform green/i.test(f)));

      const clipRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: clipped, metrics: await analyzeFrameMetrics(clipped) }],
        references: [],
      });
      assert.ok(clipRes.warnFlags.some((f) => /blown-out white/i.test(f)));

      const crushRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: crushed, metrics: await analyzeFrameMetrics(crushed) }],
        references: [],
      });
      assert.ok(crushRes.warnFlags.some((f) => /near black/i.test(f)));

      const frozenDiffs = await computeMotionStripDiffs([movingA, movingA, movingA]);
      const frozenRes = evaluateVisualSlopFlags({
        shots: [{ view: 'hero', path: variedGreen, metrics: await analyzeFrameMetrics(variedGreen) }],
        references: [],
        motionDiffs: frozenDiffs,
      });
      assert.ok(frozenRes.warnFlags.some((f) => /barely changes/i.test(f)));

      const movingDiffs = await computeMotionStripDiffs([movingA, movingB, movingA]);
      assert.ok(movingDiffs.every((d) => d > 0.05));

      const sheetPath = path.join(tmpDir, 'contact-sheet.png');
      const vGreenMetrics = await analyzeFrameMetrics(variedGreen);
      const sheetInfo = await composeContactSheet({
        outPath: sheetPath,
        title: 'Stageblock v3.2 Test',
        subtitle: 'Unit test contact sheet',
        shots: [{ view: 'hero', path: variedGreen, metrics: vGreenMetrics }],
        references: [{ name: 'ref-1.png', path: movingA, metrics: await analyzeFrameMetrics(movingA) }],
        motionPaths: [movingA, movingB],
        motionDiffs: movingDiffs,
        hardFlags: flatRes.hardFlags.slice(0, 1),
        warnFlags: uGreenRes.warnFlags.slice(0, 1),
      });
      assert.ok(sheetInfo.bytes > 1000 && sheetInfo.width >= 800 && sheetInfo.height >= 400);

      const md = formatVisualCheckMarkdown(
        {
          shots: [{ view: 'hero', path: variedGreen, metrics: vGreenMetrics }],
          references: [],
          referenceAverage: null,
          motionDiffs: movingDiffs,
          hardFlags: flatRes.hardFlags,
          warnFlags: uGreenRes.warnFlags,
        },
        { url: 'http://localhost:4173/', size: '1280x720' },
      );
      assert.ok(md.includes('## Must Fix') && md.includes('## Look At These'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('v3.2 Stage Kit shaders & handles', () => {
  let tmpDir = '';
  let THREE: any;
  let foliageMod: any;
  let terrainMod: any;
  let sceneMod: any;
  let webgpuMod: any;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-v32-kit-'));
    const threeDir = await resolveThreeDir();
    await fs.symlink(threeDir, path.join(tmpDir, 'node_modules_three'), 'dir');
    const nm = path.join(tmpDir, 'node_modules');
    await fs.mkdir(nm, { recursive: true });
    await fs.symlink(threeDir, path.join(nm, 'three'), 'dir');

    const files = await fs.readdir(REGISTRY_DIR);
    for (const f of files) {
      if (!f.endsWith('.ts')) continue;
      const src = await fs.readFile(path.join(REGISTRY_DIR, f), 'utf8');
      const out = ts.transpileModule(src, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      });
      await fs.writeFile(
        path.join(tmpDir, f.replace(/\.ts$/, '.mjs')),
        rewriteRelativeImportsToMjs(out.outputText),
        'utf8',
      );
    }

    THREE = await import(pathToFileURL(path.join(threeDir, 'build', 'three.module.js')).href);
    foliageMod = await import(pathToFileURL(path.join(tmpDir, 'foliage.mjs')).href);
    terrainMod = await import(pathToFileURL(path.join(tmpDir, 'terrain.mjs')).href);
    sceneMod = await import(pathToFileURL(path.join(tmpDir, 'scene.mjs')).href);
    webgpuMod = await import(pathToFileURL(path.join(tmpDir, 'webgpu.mjs')).href);
  });

  after(async () => {
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('uses CSM-safe RE_Direct wrapper by default on all 5 foliage.ts builders and keeps legacy emissive escape hatch', () => {
    const tex = new THREE.DataTexture(new Uint8Array([90, 140, 70, 255]), 1, 1);
    const compileMat = (mat: any) => {
      const sh = makeMockShader();
      mat.onBeforeCompile(sh, {});
      return sh;
    };

    // 1) createFoliageCards
    const cardSm = foliageMod.createFoliageCards({ texture: tex });
    const cardSmSh = compileMat(cardSm.material);
    assert.ok(cardSmSh.fragmentShader.includes('sbRE_Direct_Card'));
    assert.ok(cardSmSh.uniforms.uSbSkySheen);
    const cardEm = foliageMod.createFoliageCards({ texture: tex, shadowMaskedTranslucency: false });
    const cardEmSh = compileMat(cardEm.material);
    assert.ok(!cardEmSh.fragmentShader.includes('sbRE_Direct_Card'));
    assert.ok(cardEmSh.fragmentShader.includes('totalEmissiveRadiance'));
    cardSm.dispose();
    cardEm.dispose();

    // 2) createProceduralGrassField
    const grassSm = foliageMod.createProceduralGrassField({ instances: [new THREE.Matrix4()] });
    const grassSmSh = compileMat(grassSm.material);
    assert.ok(grassSmSh.fragmentShader.includes('sbRE_Direct_Grass'));
    assert.ok(grassSmSh.uniforms.uSbGrassSkySheen);
    const grassEm = foliageMod.createProceduralGrassField({
      instances: [new THREE.Matrix4()],
      shadowMaskedTranslucency: false,
    });
    const grassEmSh = compileMat(grassEm.material);
    assert.ok(!grassEmSh.fragmentShader.includes('sbRE_Direct_Grass'));
    grassSm.dispose();
    grassEm.dispose();

    // 3) createVolumetricFoliage
    const volSm = foliageMod.createVolumetricFoliage({ diffuse: tex });
    const volSmSh = compileMat(volSm.material);
    assert.ok(volSmSh.fragmentShader.includes('sbRE_Direct_Vol'));
    assert.ok(volSmSh.uniforms.uSbVolSkySheen);
    const volEm = foliageMod.createVolumetricFoliage(
      { diffuse: tex },
      { shadowMaskedTranslucency: false },
    );
    const volEmSh = compileMat(volEm.material);
    assert.ok(!volEmSh.fragmentShader.includes('sbRE_Direct_Vol'));
    volSm.dispose();
    volEm.dispose();

    // 4) createSunlitCanopyTree
    const treeSm = foliageMod.createSunlitCanopyTree({ leafTexture: tex });
    const treeSmSh = compileMat(treeSm.leafMaterial);
    assert.ok(treeSmSh.fragmentShader.includes('sbRE_Direct_TreeLeaf'));
    assert.ok(treeSmSh.uniforms.uSbTreeSkySheen);
    const treeEm = foliageMod.createSunlitCanopyTree({
      leafTexture: tex,
      shadowMaskedTranslucency: false,
    });
    const treeEmSh = compileMat(treeEm.leafMaterial);
    assert.ok(!treeEmSh.fragmentShader.includes('sbRE_Direct_TreeLeaf'));
    treeSm.dispose();
    treeEm.dispose();

    // 5) upgradeTreeMaterials
    const mkTreeRoot = () => {
      const g = new THREE.Group();
      const leafMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4 }),
      );
      leafMesh.name = 'leaves';
      g.add(leafMesh);
      return g;
    };
    const upSm = foliageMod.upgradeTreeMaterials(mkTreeRoot());
    assert.ok(upSm.leafMaterials.length === 1);
    const upSmSh = compileMat(upSm.leafMaterials[0]);
    assert.ok(upSmSh.fragmentShader.includes('sbRE_Direct_EzTreeLeaf'));
    assert.ok(upSmSh.uniforms.uSbTreeSkySheen);
    const upEm = foliageMod.upgradeTreeMaterials(mkTreeRoot(), { shadowMaskedTranslucency: false });
    const upEmSh = compileMat(upEm.leafMaterials[0]);
    assert.ok(!upEmSh.fragmentShader.includes('sbRE_Direct_EzTreeLeaf'));
    upSm.dispose();
    upEm.dispose();
    tex.dispose();
  });

  it('wires sunlitGround RE_Direct wrapper and setSunDirection on terrain.ts', () => {
    const t = terrainMod.createTerrain({
      size: [20, 20],
      segments: [8, 8],
      sunlitGround: { specularScale: 0.25, sunLift: 0.2 },
    });
    const sh = makeMockShader();
    t.material.onBeforeCompile(sh, {});
    assert.ok(sh.fragmentShader.includes('sbRE_Direct_Terrain'));
    assert.equal(sh.uniforms.uSbGroundSpecScale.value, 0.25);
    assert.equal(sh.uniforms.uSbGroundSunLift.value, 0.2);
    t.setSunDirection(new THREE.Vector3(0, 10, 0));
    const d = sh.uniforms.uSbGroundSunDir.value as { x: number; y: number; z: number };
    assert.ok(Math.abs(d.y - 1) < 1e-5);
    t.dispose();
  });

  it('exposes dual-color haze, valley mist, sunline, applyArtDirection, Blue Hour t=0.86, setTimeScale, and TSL helpers', async () => {
    // Check sky.ts source/transpiled output contains Blue Hour keyframe and dual-color haze chunk
    const skySrc = await fs.readFile(path.join(REGISTRY_DIR, 'sky.ts'), 'utf8');
    assert.ok(skySrc.includes('t: 0.86'));
    assert.ok(skySrc.includes('uSbMistAwayColor'));
    assert.ok(skySrc.includes('uSbMistValleyDensity'));
    assert.ok(skySrc.includes('uSbSunlineEnabled'));

    // Check stage.ts exposes setTimeScale/getTimeScale
    const stageSrc = await fs.readFile(path.join(REGISTRY_DIR, 'stage.ts'), 'utf8');
    assert.ok(stageSrc.includes('setTimeScale'));
    assert.ok(stageSrc.includes('getTimeScale'));
    assert.ok(stageSrc.includes('simElapsedSec'));

    // Test headless sky proxy from scene.ts
    const built = await sceneMod.buildSceneFromSpec({
      version: 1,
      sky: { time: 0.72, mistAwayColor: '#3a5580', valleyMistDensity: 0.004 },
      entities: [],
    });
    assert.ok(built.sky.mistUniforms.uSbMistAwayColor);
    assert.equal(built.sky.mistUniforms.uSbMistValleyDensity.value, 0.004);
    built.sky.setSunline(15, 20);
    assert.equal(built.sky.mistUniforms.uSbSunlineEnabled.value, 1.0);
    assert.equal(built.sky.mistUniforms.uSbSunlineY.value, 15);
    built.sky.applyArtDirection({
      sun: { elevationDeg: 12, azimuthDeg: 45, color: '#ffaa66', intensity: 3.1 },
      fill: { skyColor: '#6688cc', groundColor: '#222233', intensity: 0.9 },
      fog: { sunColor: '#ddbb99', awayColor: '#334466', density: 0.006, valleyDensity: 0.002 },
    });
    assert.equal(built.sky.sunLight.intensity, 3.1);
    assert.equal(built.sky.hemiLight.intensity, 0.9);
    const expOpacity = built.sky.mistUniforms.uSbMistMaxOpacity.value as number;
    assert.ok(expOpacity >= 0.48 && expOpacity <= 0.55, `Expected ~0.513 mist opacity, got ${expOpacity}`);
    assert.equal(built.sky.mistUniforms.uSbMistStart.value, 75);
    assert.equal(built.sky.mistUniforms.uSbMistEnd.value, 225);

    // Explicit maxOpacity and legacy density > 0.1 both preserve direct scalar opacity
    built.sky.applyArtDirection({ fog: { maxOpacity: 0.4 } });
    assert.equal(built.sky.mistUniforms.uSbMistMaxOpacity.value, 0.4);
    built.sky.applyArtDirection({ fog: { density: 0.65 } });
    assert.equal(built.sky.mistUniforms.uSbMistMaxOpacity.value, 0.65);
    built.dispose();

    // Test TSL WebGPU helpers
    const leaf = await webgpuMod.createTslThinFoliageMaterial({ mode: 'leaf', transmit: 0.36 });
    assert.equal(leaf.mode, 'leaf');
    assert.ok(leaf.material);
    leaf.dispose();

    const ground = await webgpuMod.createTslSunlitGroundMaterial({ specularScale: 0.3 });
    assert.ok(ground.material);
    ground.dispose();
  });
});

describe('v3.2 MCP fetch_refs, art-directions resource & plan_world', () => {
  it('reads stageblock://art-directions with 25 presets + slopChecklist', async () => {
    const res = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'resources/read',
      params: { uri: 'stageblock://art-directions' },
    });
    assert.ok(res && 'result' in res);
    const contents = (res.result as { contents: Array<{ text: string }> }).contents;
    const parsed = JSON.parse(contents[0].text);
    assert.equal(parsed.artDirections.length, 25);
    assert.ok(parsed.slopChecklist.light && parsed.slopChecklist.motion);
  });

  it('rejects fetch_refs outside .stageblock/ and supports plan_world dials/direction', async () => {
    const badRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'fetch_refs',
        arguments: {
          outDir: path.join(os.tmpdir(), 'sb-bad-public', 'public', 'refs'),
          shots: { hero: ['pine valley'] },
        },
      },
    });
    assert.ok(badRes && 'result' in badRes);
    assert.equal((badRes.result as { isError?: boolean })?.isError, true);

    const planRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'plan_world',
        arguments: {
          world: 'misty pine valley at sunrise',
          realism: 8,
          density: 7,
          life: 7,
          direction: 'misty-pine-valley-sunrise',
          cameraFraming: 'low-drone',
          write: false,
        },
      },
    });
    assert.ok(planRes && 'result' in planRes);
    const body = (planRes.result as { content: Array<{ text: string }>; isError?: boolean });
    assert.ok(!body.isError);
    const parsed = JSON.parse(body.content[0].text);
    assert.equal(parsed.blueprint.artDirection.id, 'misty-pine-valley-sunrise');
    assert.equal(parsed.blueprint.declare.dials.realism, 8);
  });
});
