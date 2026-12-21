import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import ts from 'typescript';
import { generatePbr } from '../generatePbr.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const REGISTRY_DIR = path.join(REPO_ROOT, 'registry', 'blocks');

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ThreeNs = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ModNs = any;

function rewriteRelativeImportsToMjs(jsCode: string): string {
  return jsCode
    .replace(/(from\s+['"])(\.\/[^'"]+?)(?<!\.m?js)(['"])/g, '$1$2.mjs$3')
    .replace(/(import\s+['"])(\.\/[^'"]+?)(?<!\.m?js)(['"])/g, '$1$2.mjs$3');
}

describe('Stageblock v2.0 performance & visual craft modules', () => {
  let tmpDir = '';
  let THREE: ThreeNs;
  let blocks: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-v20-blocks-'));
    const threeSrcDir = await resolveThreeDir();
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
    await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'stageblock-v20-blocks-harness', private: true, type: 'module' }) + '\n',
      'utf8',
    );

    const entries = await fs.readdir(REGISTRY_DIR, { withFileTypes: true });
    const tsFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
      .map((e) => e.name)
      .sort();

    for (const file of tsFiles) {
      const source = await fs.readFile(path.join(REGISTRY_DIR, file), 'utf8');
      const transpiled = ts.transpileModule(source, {
        fileName: file,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          strict: true,
        },
      });
      const diagErrors = (transpiled.diagnostics ?? []).filter(
        (d) => d.category === ts.DiagnosticCategory.Error,
      );
      assert.equal(diagErrors.length, 0, `${file}: TS diagnostics: ${JSON.stringify(diagErrors)}`);
      const mjsName = file.replace(/\.ts$/, '.mjs');
      await fs.writeFile(
        path.join(tmpDir, mjsName),
        rewriteRelativeImportsToMjs(transpiled.outputText),
        'utf8',
      );
    }

    THREE = await import(
      pathToFileURL(path.join(tmpDir, 'node_modules', 'three', 'build', 'three.module.js')).href
    );
    blocks = await import(pathToFileURL(path.join(tmpDir, 'index.mjs')).href);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('stage.ts exports CinemaGradePass + lean 5-pass FastBloomPass and DEFAULT_MAX_PASSES', () => {
    assert.equal(blocks.DEFAULT_MAX_PASSES, 12);
    const bloom = new blocks.FastBloomPass(1280, 720, { scale: 0.5, threshold: 1.05, strength: 0.25, radius: 0.5 });
    assert.equal(bloom.needsSwap, false, 'FastBloomPass must not swap composer buffers');
    assert.ok(bloom.texture && bloom.texture.isTexture, 'FastBloomPass should expose half-res bloom texture');
    bloom.setSize(640, 360);

    const pass = new blocks.CinemaGradePass({
      lut: { preset: 'kodak-warm', intensity: 0.4 },
      optical: { grain: 0.012, vignette: 0.15, chroma: 0.0005, saturation: 1.05, contrast: 1.03, warmth: 0.01 },
      bloomTexture: bloom.texture,
      bloomStrength: 0.25,
    });
    assert.ok(pass.lut && pass.lut.isData3DTexture, 'CinemaGradePass should create procedural 3D LUT');
    assert.ok(Math.abs(pass.lutIntensity - 0.4) < 1e-6);
    assert.ok(Math.abs(pass.uniforms.uGrain.value - 0.012) < 1e-6);
    assert.ok(Math.abs(pass.uniforms.uVignette.value - 0.15) < 1e-6);
    assert.ok(Math.abs(pass.uniforms.uChroma.value - 0.0005) < 1e-6);
    assert.equal(pass.uniforms.tBloom.value, bloom.texture);
    assert.ok(Math.abs(pass.uniforms.uBloomStrength.value - 0.25) < 1e-6);
    pass.setBloom(null, 0);
    assert.equal(pass.uniforms.uBloomStrength.value, 0);
    pass.setLutTexture(null, false);
    assert.equal(pass.lut, null);
    assert.equal(pass.uniforms.uLutSize.value, 0);
    pass.dispose();
    bloom.dispose();
  });

  it('water.ts open-sea binds live skyTexture and GGX glitter uniforms cleanly', () => {
    const fakeSkyTex = new THREE.DataTexture(new Uint8Array([255, 180, 120, 255]), 1, 1);
    fakeSkyTex.needsUpdate = true;
    const sea = blocks.createWater({
      mode: 'open-sea',
      waterLevel: -8.5,
      size: [200, 200],
      skyTexture: fakeSkyTex,
      glitterStrength: 1.35,
    });
    const mat = sea.mesh.material;
    assert.equal(mat.uniforms.uSkyMap.value, fakeSkyTex);
    assert.equal(mat.uniforms.uHasSkyMap.value, 1.0);
    assert.ok(Math.abs(mat.uniforms.uGlitterStrength.value - 1.35) < 1e-6);
    sea.update(0.016, 2.5);
    assert.ok(Math.abs(mat.uniforms.uTime.value - 2.5) < 1e-6);
    sea.dispose();
    fakeSkyTex.dispose();
  });

  it('foliage.ts builds 3D backlit grass fields and grounds foliage cards with receiveShadow=true / castShadow=false', () => {
    const matrices = [
      new THREE.Matrix4().makeTranslation(0, 0, 0),
      new THREE.Matrix4().makeTranslation(1.2, 0, -0.5),
      new THREE.Matrix4().makeTranslation(-0.8, 0, 0.7),
    ];
    const grass = blocks.createProceduralGrassField({
      instances: matrices,
      bladesPerClump: 6,
      segments: 3,
      bladeHeight: 0.45,
      sunDirection: new THREE.Vector3(0.4, 0.25, -0.85),
    });
    assert.equal(grass.count, 3);
    assert.equal(grass.mesh.castShadow, false);
    assert.equal(grass.mesh.receiveShadow, true);
    assert.ok(grass.geometry.getAttribute('aBladeT'), 'Expected aBladeT vertex attribute');
    assert.ok(grass.geometry.getAttribute('position').count > 20);
    grass.update(0.016, 4.0);
    grass.setSunDirection(new THREE.Vector3(0, 1, 0), '#ffe0a0');
    grass.dispose();

    const dummyTex = new THREE.DataTexture(new Uint8Array([80, 120, 60, 255]), 1, 1);
    dummyTex.needsUpdate = true;
    const card = blocks.createFoliageCards({ texture: dummyTex, width: 1, height: 1 });
    assert.equal(card.mesh.castShadow, false, 'Default ground foliage cards should not cast shadows');
    assert.equal(card.mesh.receiveShadow, true, 'Default foliage cards should receive shadows');
    card.dispose();
    dummyTex.dispose();
  });

  it('geo.ts builds beveled boxes, all 5 structural steel beam profiles, and contact shadow decals', () => {
    const bev = blocks.createBeveledBoxGeometry(1.4, 0.14, 0.42, 0.015, 2);
    assert.ok(bev.getAttribute('position').count > 24);
    assert.ok(bev.getAttribute('uv').count === bev.getAttribute('position').count);
    assert.ok(bev.getIndex() && bev.getIndex().count > 36);
    bev.dispose();

    const profiles = ['i-beam', 'h-beam', 'c-channel', 'l-angle', 'w-beam'] as const;
    for (const profile of profiles) {
      const beam = blocks.createStructuralBeamGeometry({ profile, length: 4.0, height: 0.18, width: 0.12 });
      assert.ok(beam.getAttribute('position').count > 16, `${profile}: missing vertices`);
      assert.ok(beam.getIndex() && beam.getIndex().count > 24, `${profile}: missing indices`);
      beam.dispose();
    }

    const decal = blocks.createContactShadowDecal({ width: 1.5, depth: 0.8, shape: 'rounded-rect', opacity: 0.45 });
    assert.equal(decal.isMesh, true);
    assert.equal(decal.material.transparent, true);
    assert.equal(decal.material.depthWrite, false);
    decal.geometry.dispose();
    decal.material.dispose();
  });

  it('materials.ts supports all 6 real-world architectural material recipes and weathering.ts supports groundContactAo + edgeWear', () => {
    const archRecipes = [
      'weathered-concrete',
      'painted-steel',
      'galvanized-metal',
      'aged-timber',
      'wet-asphalt',
      'rusted-iron',
    ] as const;
    for (const r of archRecipes) {
      const mat = blocks.createMaterialRecipe(r);
      assert.equal(mat.isMeshPhysicalMaterial, true, `${r}: expected MeshPhysicalMaterial`);
      blocks.applySurfaceWeathering(mat, {
        macroVariation: { scale: 0.4, strength: 0.2 },
        groundContactAo: { groundY: 1.05, height: 0.45, strength: 0.5 },
        edgeWear: { strength: 0.18, roughnessReduction: 0.12 },
        distanceDetail: { nearDist: 4, farDist: 20, scale: 4.5, albedoStrength: 0.16, normalStrength: 0.42 },
        sunBleach: { strength: 0.16 },
        rainStreaks: { strength: 0.2 },
      });
      const key = mat.customProgramCacheKey();
      assert.ok(key.includes('gcao'), `${r}: cacheKey should include gcao`);
      assert.ok(key.includes('ew'), `${r}: cacheKey should include ew`);
      assert.ok(key.includes('ddet'), `${r}: cacheKey should include ddet`);
      assert.ok(key.includes('sbl'), `${r}: cacheKey should include sbl`);
      assert.ok(key.includes('rain'), `${r}: cacheKey should include rain`);
      mat.dispose();
    }
  });

  it('geo.ts applyRealWorldWear & createDistanceLod, foliage.ts createSunlitCanopyTree, and sky.ts createSunShafts work cleanly', () => {
    const rawPlank = blocks.createBeveledBoxGeometry(1.98, 0.032, 0.072, 0.005, 1);
    const wornPlank = blocks.applyRealWorldWear(rawPlank, {
      edgeChip: 0.0045,
      plankWarp: 0.006,
      surfaceUndulation: 0.0025,
      maxEdgeLength: 0.25,
      seed: 42,
    });
    assert.ok(wornPlank.getAttribute('position').count > rawPlank.getAttribute('position').count);
    assert.ok(wornPlank.getIndex() && wornPlank.getIndex().count > 0);

    const lod = blocks.createDistanceLod([
      { distance: 0, object: new THREE.Mesh(wornPlank) },
      { distance: 18, object: new THREE.Mesh(rawPlank) },
    ]);
    assert.equal(lod.isLOD, true);
    assert.equal(lod.levels.length, 2);
    rawPlank.dispose();
    wornPlank.dispose();

    const leafTex = new THREE.DataTexture(new Uint8Array([80, 140, 60, 255]), 1, 1);
    leafTex.needsUpdate = true;
    const tree = blocks.createSunlitCanopyTree({
      leafTexture: leafTex,
      height: 5.5,
      leafClusters: 40,
      instances: [new THREE.Matrix4().makeTranslation(0, 0, 0), new THREE.Matrix4().makeTranslation(5, 0, -2)],
    });
    assert.equal(tree.group.isGroup, true);
    assert.equal(tree.barkMesh.count, 2);
    assert.equal(tree.leavesMesh.count, 2);
    assert.equal(tree.leavesMesh.castShadow, true);
    assert.equal(tree.leavesMesh.receiveShadow, true);
    tree.update(0.016, 1.5);
    tree.dispose();
    leafTex.dispose();

    const shafts = blocks.createSunShafts(
      { sunDirection: new THREE.Vector3(0.4, 0.25, -0.85).normalize(), sunLight: new THREE.DirectionalLight('#ffb86c', 3.5) },
      { anchors: [[0, 6, -2], [-4, 5, 1]], width: 3.2, length: 14 },
    );
    assert.equal(shafts.mesh.count, 2);
    shafts.update(0.016, 2.0);
    shafts.dispose();

    for (const style of ['boulder', 'stratified', 'coastal-slab', 'tetrapod'] as const) {
      const rock = blocks.createSculptedRockGeometry({ style, radius: 1.0, detail: 2, seed: 99 });
      assert.ok(rock.getIndex() && rock.getIndex().count > 60, `${style}: expected indexed rock geometry`);
      assert.ok(rock.getAttribute('normal').count === rock.getAttribute('position').count);
      rock.dispose();
    }

    // Verify upgradeTreeMaterials + createInstancedTreeFromModel for EZ-Tree glTF models
    const fakeTree = new THREE.Group();
    const fakeBarkMat = new THREE.MeshStandardMaterial({ name: 'eztree_bark', color: '#5c4b3c' });
    const fakeLeafTex = new THREE.DataTexture(new Uint8Array([90, 150, 60, 255]), 1, 1);
    fakeLeafTex.needsUpdate = true;
    const fakeLeafMat = new THREE.MeshStandardMaterial({
      name: 'eztree_leaves',
      map: fakeLeafTex,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    const fakeBranches = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.28, 4, 6), fakeBarkMat);
    fakeBranches.name = 'eztree_branches';
    const fakeLeaves = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), fakeLeafMat);
    fakeLeaves.name = 'eztree_leaves';
    fakeLeaves.position.y = 3.5;
    fakeTree.add(fakeBranches, fakeLeaves);

    const instForest = blocks.createInstancedTreeFromModel(fakeTree, {
      instances: [
        new THREE.Matrix4().makeTranslation(0, 0, 0),
        new THREE.Matrix4().makeTranslation(6, 0, -4),
        new THREE.Matrix4().makeTranslation(-5, 0, 3),
      ],
      sunDirection: new THREE.Vector3(0.4, 0.3, -0.8).normalize(),
    });
    assert.equal(instForest.instancedMeshes.length, 2);
    assert.equal(instForest.leafMaterials.length, 1);
    assert.equal(instForest.barkMaterials.length, 1);
    assert.equal(instForest.depthMaterials.length, 1);
    instForest.update(0.016, 2.0);
    instForest.dispose();
    fakeBarkMat.dispose();
    fakeLeafMat.dispose();
    fakeLeafTex.dispose();
    fakeBranches.geometry.dispose();
    fakeLeaves.geometry.dispose();
  });

  it('CinemaGradePass supports filmic halation, vibrance, and split-toning uniforms out of the box', () => {
    const pass = new blocks.CinemaGradePass({
      optical: {
        halation: 0.28,
        vibrance: 0.16,
        splitToneStrength: 0.42,
        shadowTint: '#88aad8',
        highlightTint: '#ffebd0',
      },
    });
    assert.ok(Math.abs(pass.uniforms.uHalation.value - 0.28) < 1e-4);
    assert.ok(Math.abs(pass.uniforms.uVibrance.value - 0.16) < 1e-4);
    assert.ok(Math.abs(pass.uniforms.uSplitToneStrength.value - 0.42) < 1e-4);
    assert.ok(pass.material.fragmentShader.includes('halationTint'));
    assert.ok(pass.material.fragmentShader.includes('uSplitToneStrength'));
    assert.ok(pass.material.fragmentShader.includes('uVibrance'));
    pass.dispose();
  });

  it('generatePbr compiles Nano Banana images into seamless PBR sets and falls back cleanly to shaders when unavailable', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genpbr-test-'));
    try {
      // 1) No API key -> clean UNAVAILABLE with fallback='shader'
      const noKey = await generatePbr({
        prompt: 'weathered Japanese concrete deck',
        outDir,
        env: {},
      });
      assert.equal(noKey.status, 'UNAVAILABLE');
      if (noKey.status === 'UNAVAILABLE') {
        assert.equal(noKey.fallback, 'shader');
      }

      // 2) Mocked Nano Banana response -> compiled seamless PBR manifest (diffuse + normal + arm)
      const pngBuf = await sharp({
        create: { width: 64, height: 64, channels: 3, background: { r: 148, g: 140, b: 128 } },
      })
        .png()
        .toBuffer();

      const calledUrls: string[] = [];
      const okRes = await generatePbr({
        prompt: 'weathered cedar timber bench slats',
        name: 'nb_cedar_test',
        outDir,
        size: 128,
        apiKey: 'test-key-123',
        fetchImpl: async (url) => {
          calledUrls.push(String(url));
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ inlineData: { mimeType: 'image/png', data: pngBuf.toString('base64') } }],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      assert.equal(okRes.status, 'OK');
      if (okRes.status === 'OK') {
        assert.equal(okRes.provider, 'nano-banana');
        assert.equal(okRes.model, 'gemini-nano-banana-3');
        assert.ok(calledUrls[0].includes('gemini-nano-banana-3'));
        assert.equal(okRes.manifest.id, 'nb_cedar_test');
        assert.ok(okRes.manifest.files.diffuse);
        assert.ok(okRes.manifest.files.normal);
        assert.ok(okRes.manifest.files.arm);
      }
    } finally {
      await fs.rm(outDir, { recursive: true, force: true });
    }
  });
});
