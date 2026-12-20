import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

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

function createMockStage(THREE: ThreeNs, opts: { withReadPixels?: boolean } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 300);
  camera.position.set(0, 4, 12);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const tickFns = new Set<(dt: number, elapsed: number) => void>();
  let currentTarget: ThreeNs = null;
  const clearColor = new THREE.Color(0x000000);
  let clearAlpha = 1;

  const fakeGl = {
    getExtension: () => null,
    getParameter: () => 0,
  };

  const renderer: ThreeNs = {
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
    setRenderTarget: (rt: ThreeNs) => {
      currentTarget = rt;
    },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (out: ThreeNs) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor: (c: ThreeNs, a = 1) => {
      clearColor.set(c);
      clearAlpha = a;
    },
    clear: () => {},
    render: () => {},
    compile: () => {},
    dispose: () => {},
  };

  if (opts.withReadPixels) {
    // Encode IEEE-754 half-float values (0.5, 0.75, 1.0) per face
    renderer.readRenderTargetPixels = (
      _rt: ThreeNs,
      _x: number,
      _y: number,
      width: number,
      height: number,
      buffer: Uint16Array,
      face = 0,
    ) => {
      // half-float: 0x3800 = 0.5, 0x3c00 = 1.0, 0x3400 = 0.25
      const rHalf = face === 2 ? 0x3c00 : face === 3 ? 0x3400 : 0x3800;
      const gHalf = face === 2 ? 0x3c00 : face === 3 ? 0x3400 : 0x3800;
      const bHalf = face === 2 ? 0x3c00 : face === 3 ? 0x3400 : 0x3800;
      const count = width * height;
      for (let i = 0; i < count; i++) {
        buffer[i * 4] = rHalf;
        buffer[i * 4 + 1] = gHalf;
        buffer[i * 4 + 2] = bHalf;
        buffer[i * 4 + 3] = 0x3c00;
      }
    };
  }

  return {
    renderer,
    scene,
    camera,
    tickFns,
    onTick(fn: (dt: number, elapsed: number) => void) {
      tickFns.add(fn);
      return () => {
        tickFns.delete(fn);
      };
    },
    tick(dt: number, elapsed: number) {
      for (const fn of tickFns) {
        fn(dt, elapsed);
      }
    },
  };
}

describe('Stageblock v0.9 registry/blocks modules', () => {
  let tmpDir = '';
  let THREE: ThreeNs;
  let blocks: ModNs;
  let blockSources: Array<{ name: string; code: string }> = [];

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-v09-blocks-'));
    const threeSrcDir = await resolveThreeDir();
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
    await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'stageblock-v09-blocks-harness', private: true, type: 'module' }) + '\n',
      'utf8',
    );

    const entries = await fs.readdir(REGISTRY_DIR, { withFileTypes: true });
    const tsFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
      .map((e) => e.name)
      .sort();

    blockSources = [];
    for (const file of tsFiles) {
      const source = await fs.readFile(path.join(REGISTRY_DIR, file), 'utf8');
      blockSources.push({ name: file, code: source });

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
      assert.equal(
        diagErrors.length,
        0,
        `${file}: unexpected TS diagnostics: ${JSON.stringify(diagErrors)}`,
      );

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

  it('exports all v0.9 symbols from index.ts and keeps zero external runtime dependencies across registry/blocks/*.ts', () => {
    const requiredExports = [
      'createCascadedShadows',
      'createReflectionProbe',
      'createProbeController',
      'createPhysicalSky',
      'createTerrain',
      'createParticleSystem',
      'createSplineRiver',
      'createWaterfall',
      'createWater',
      'DepthOfFieldPass',
      'LutPass',
      'createProceduralLutTexture',
      'loadCubeLut',
      'QUALITY_PROFILE_BUDGETS_MB',
      'getQualityProfileSettings',
      'getDefaultKtx2Loader',
      'loadKtx2Texture',
      'resolveManifestFiles',
    ] as const;

    for (const sym of requiredExports) {
      assert.ok(
        blocks[sym] !== undefined,
        `registry/blocks/index.ts must export ${sym}`,
      );
    }

    for (const { name, code } of blockSources) {
      const pre = ts.preProcessFile(code, true, true);
      for (const imp of pre.importedFiles) {
        const spec = imp.fileName;
        const allowed =
          spec === 'three' ||
          spec === 'three/webgpu' ||
          spec === 'three/tsl' ||
          spec.startsWith('three/addons/') ||
          spec.startsWith('./');
        assert.ok(
          allowed,
          `${name}: disallowed external import "${spec}" (only 'three', 'three/webgpu', 'three/tsl', 'three/addons/...', and './...' allowed)`,
        );
      }
    }
  });

  it('terrain.ts generates deterministic splatmap terrain, carves splines, builds valid geometry, and disposes cleanly', () => {
    const tA = blocks.createTerrain({
      size: [80, 80],
      segments: [32, 32],
      seed: 2025,
      splatResolution: 64,
    });
    const tB = blocks.createTerrain({
      size: [80, 80],
      segments: [32, 32],
      seed: 2025,
      splatResolution: 64,
    });
    const tDiff = blocks.createTerrain({
      size: [80, 80],
      segments: [32, 32],
      seed: 9999,
      splatResolution: 64,
    });

    assert.equal(tA.sampleHeight(12.5, -7.25), tB.sampleHeight(12.5, -7.25));
    assert.notEqual(tA.sampleHeight(12.5, -7.25), tDiff.sampleHeight(12.5, -7.25));

    const nA = tA.sampleNormal(12.5, -7.25);
    assert.ok(Math.abs(nA.length() - 1) < 1e-4, 'sampleNormal must return a unit vector');
    assert.ok(nA.y > 0, 'terrain normal should face upward');

    const wBefore = tA.sampleSplatWeights(0, 0);
    const wSum = wBefore[0] + wBefore[1] + wBefore[2] + wBefore[3];
    assert.ok(Math.abs(wSum - 1) < 1e-4, `splat weights must sum to 1, got ${wSum}`);

    const hBefore = tA.sampleHeight(0, 0);
    tA.carveSpline({
      points: [
        [-20, 0, 0],
        [0, 0, 0],
        [20, 0, 0],
      ],
      width: 6,
      depth: 3.5,
      splatChannel: 3,
      splatWeight: 0.95,
    });
    const hAfter = tA.sampleHeight(0, 0);
    assert.ok(
      hAfter < hBefore - 2.5,
      `carveSpline must lower channel elevation (before=${hBefore}, after=${hAfter})`,
    );
    const wAfter = tA.sampleSplatWeights(0, 0);
    assert.ok(
      wAfter[3] > 0.85,
      `carveSpline must paint channel 3 inside corridor, got ${JSON.stringify(wAfter)}`,
    );

    const pos = tA.geometry.getAttribute('position');
    const norm = tA.geometry.getAttribute('normal');
    const uv = tA.geometry.getAttribute('uv');
    const idx = tA.geometry.getIndex();
    assert.ok(pos && norm && uv && idx, 'terrain geometry must have position, normal, uv, and index');
    assert.equal(pos.count, 33 * 33);
    assert.ok(tA.geometry.boundingBox && !tA.geometry.boundingBox.isEmpty());
    assert.equal(tA.mesh.userData.stageblock?.role, 'terrain');

    // Distinct layer texture configurations produce distinct program cache keys
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const tTextured = blocks.createTerrain({
      size: [40, 40],
      segments: [8, 8],
      splatResolution: 32,
      layers: [{ map: tex }],
    });
    assert.notEqual(tA.material.customProgramCacheKey(), tTextured.material.customProgramCacheKey());

    tex.dispose();
    tTextured.dispose();
    tA.dispose();
    tB.dispose();
    tDiff.dispose();
  });

  it('water.ts builds spline rivers and waterfalls with plunge pools, dispatches via createWater, and validates inputs', () => {
    assert.throws(
      () => blocks.createWater({ mode: 'spline-river' }),
      /requires opts\.splineRiver/i,
    );
    assert.throws(
      () => blocks.createWater({ mode: 'waterfall' }),
      /requires opts\.waterfall/i,
    );
    assert.throws(
      () => blocks.createSplineRiver({ points: [[0, 0, 0]] }),
      /at least 2 points/i,
    );

    const river = blocks.createSplineRiver({
      points: [
        [-12, 3, -4],
        [0, 1.5, 0],
        [14, 0, 5],
      ],
      width: (t: number) => 3 + t * 2,
      segments: 24,
      crossSegments: 4,
    });
    assert.ok(river.curve.isCatmullRomCurve3);
    const midPt = river.samplePoint(0.5);
    assert.ok(Number.isFinite(midPt.x) && Number.isFinite(midPt.y) && Number.isFinite(midPt.z));
    assert.equal(river.mesh.userData.stageblock?.role, 'water');
    river.update(0.016, 2.5);
    assert.equal(river.mesh.material.uniforms.uTime.value, 2.5);

    const waterfall = blocks.createWaterfall({
      top: [0, 8, -2],
      bottom: [0, 0, 2],
      width: 3.2,
      plungePool: { radius: 4.5, foamIntensity: 1.2 },
    });
    assert.ok(waterfall.plungePoolMesh !== null, 'waterfall must create plungePoolMesh by default');
    assert.equal(waterfall.mesh.userData.stageblock?.role, 'water');
    waterfall.update(0.016, 3.25);
    assert.equal(waterfall.mesh.material.uniforms.uTime.value, 3.25);
    assert.equal(waterfall.plungePoolMesh.material.uniforms.uTime.value, 3.25);

    const dispatchedRiver = blocks.createWater({
      mode: 'spline-river',
      splineRiver: {
        points: [
          [0, 1, 0],
          [8, 0, 4],
        ],
        segments: 12,
      },
    });
    const dispatchedWaterfall = blocks.createWater({
      mode: 'waterfall',
      waterfall: {
        top: [0, 5, 0],
        bottom: [0, 0, 2],
        plungePool: false,
      },
    });
    assert.equal(dispatchedWaterfall.plungePoolMesh, null);

    river.dispose();
    waterfall.dispose();
    dispatchedRiver.dispose();
    dispatchedWaterfall.dispose();
  });

  it('fx.ts supports all 9 ParticlePresets and 4 EmitterShapes with single-draw InstancedBufferGeometry', () => {
    const presets = [
      'fireflies',
      'dust-motes',
      'leaves',
      'embers',
      'mist',
      'spray',
      'rain',
      'snow',
      'butterflies',
    ] as const;

    const shapes = [
      { kind: 'box', center: [0, 2, 0], size: [6, 3, 6] },
      { kind: 'sphere', center: [0, 2, 0], radius: 4 },
      { kind: 'disc', center: [0, 0.5, 0], radius: 5 },
      {
        kind: 'spline',
        points: [
          [-4, 1, 0],
          [0, 2, 2],
          [4, 1, 0],
        ],
        radius: 1.2,
      },
    ] as const;

    for (let i = 0; i < presets.length; i++) {
      const preset = presets[i];
      const shape = shapes[i % shapes.length];
      const fx = blocks.createParticleSystem({ preset, count: 64, shape });
      assert.ok(fx.geometry.isInstancedBufferGeometry, `${preset}: expected InstancedBufferGeometry`);
      assert.equal(fx.geometry.instanceCount, 64);
      assert.equal(fx.count, 64);
      assert.equal(fx.mesh.frustumCulled, false);
      assert.equal(fx.mesh.userData.stageblock?.excludeFromGtao, true);

      fx.update(0.016, 4.2);
      assert.equal(fx.material.uniforms.uTime.value, 4.2);
      fx.setOpacity(0.5);
      assert.equal(fx.material.uniforms.uOpacity.value, 0.5);
      fx.setWind([1.5, 0.2, -0.4]);
      assert.deepEqual(fx.material.uniforms.uWind.value.toArray(), [1.5, 0.2, -0.4]);
      fx.dispose();
    }

    assert.throws(
      () =>
        blocks.createParticleSystem({
          shape: { kind: 'spline', points: [[0, 0, 0]] },
        }),
      /at least 2 points/i,
    );
  });

  it('csm.ts chains pre-existing onBeforeCompile/cacheKey, mutes sourceLight, updates fade, and restores on dispose', () => {
    const stage = createMockStage(THREE);
    const savedFragBegin = THREE.ShaderChunk.lights_fragment_begin;
    const savedParsBegin = THREE.ShaderChunk.lights_pars_begin;

    let customCompiledCalls = 0;
    const stdMat = new THREE.MeshStandardMaterial({ color: '#cccccc' });
    const origCompile = function (this: unknown) {
      customCompiledCalls++;
    };
    const origCacheKey = () => 'custom_base_key';
    stdMat.onBeforeCompile = origCompile;
    stdMat.customProgramCacheKey = origCacheKey;

    const unlitMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), stdMat);
    const unlitMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), unlitMat);
    stage.scene.add(mesh, unlitMesh);

    const sunLight = new THREE.DirectionalLight('#ffddaa', 3.4);
    sunLight.position.set(10, 20, 8);
    sunLight.castShadow = true;
    stage.scene.add(sunLight);

    const csmHandle = blocks.createCascadedShadows(stage, {
      cascades: 3,
      maxFar: 120,
      fade: true,
      sourceLight: sunLight,
    });

    assert.equal(csmHandle.lights.length, 3);
    assert.equal(sunLight.intensity, 0, 'sourceLight should be muted');
    assert.equal(sunLight.castShadow, false, 'sourceLight castShadow should be disabled');
    assert.equal(csmHandle.lights[0].intensity, 3.4);
    assert.equal(stage.tickFns.size, 1, 'autoUpdate should register stage.onTick');

    // Chained key & idempotent setupMaterial
    const key1 = stdMat.customProgramCacheKey();
    assert.ok(key1.startsWith('custom_base_key|sb_csm_3_1'), `Unexpected key: ${key1}`);
    csmHandle.setupMaterial(stdMat);
    assert.equal(stdMat.customProgramCacheKey(), key1, 'setupMaterial must be idempotent');

    // Unlit material is skipped
    assert.equal(unlitMat.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);

    // Chained onBeforeCompile invokes pre-existing hook first
    const fakeShader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <worldpos_vertex>',
      fragmentShader: '#include <common>\n#include <lights_pars_begin>',
    };
    stdMat.onBeforeCompile(fakeShader, stage.renderer);
    assert.equal(customCompiledCalls, 1);

    csmHandle.setFade(false);
    assert.equal(csmHandle.csm.fade, false);
    assert.ok(stdMat.customProgramCacheKey().endsWith('sb_csm_3_0'));
    csmHandle.setSunDirection(new THREE.Vector3(-1, 1, -1));
    csmHandle.setLight('#ffffff', 2.0);
    assert.equal(csmHandle.lights[0].intensity, 2.0);
    csmHandle.update();

    csmHandle.dispose();

    assert.equal(stage.tickFns.size, 0, 'dispose must unsubscribe onTick');
    assert.equal(sunLight.intensity, 3.4, 'dispose must restore sourceLight intensity');
    assert.equal(sunLight.castShadow, true, 'dispose must restore sourceLight castShadow');
    assert.equal(stdMat.onBeforeCompile, origCompile, 'dispose must restore original onBeforeCompile');
    assert.equal(stdMat.customProgramCacheKey, origCacheKey, 'dispose must restore original cache key');
    assert.equal(stdMat.defines?.USE_CSM, undefined);
    assert.equal(THREE.ShaderChunk.lights_fragment_begin, savedFragBegin);
    assert.equal(THREE.ShaderChunk.lights_pars_begin, savedParsBegin);

    mesh.geometry.dispose();
    unlitMesh.geometry.dispose();
    stdMat.dispose();
    unlitMat.dispose();
  });

  it('probes.ts computes zone factors, selects by priority, creates non-capturing helpers, and restores on dispose', () => {
    const stage = createMockStage(THREE, { withReadPixels: true });
    const fallbackEnv = new THREE.Texture();
    stage.scene.environment = fallbackEnv;
    stage.scene.environmentIntensity = 0.75;

    const bounceLight = new THREE.HemisphereLight('#ffffff', '#333333', 0.6);
    const interiorMat = new THREE.MeshStandardMaterial({ color: '#b89f80', roughness: 0.4 });
    const interiorMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), interiorMat);
    interiorMesh.position.set(0, 1, 0);
    stage.scene.add(interiorMesh);

    const ctrl = blocks.createProbeController(stage, {
      driveSceneEnvironment: true,
      fallbackEnvironment: fallbackEnv,
      fallbackEnvIntensity: 0.75,
      interiorBounceLight: bounceLight,
      probes: [
        {
          id: 'outer_box',
          position: [0, 2, 0],
          resolution: 32,
          priority: 1,
          intensity: 1.1,
          volume: {
            kind: 'box',
            box: { min: [-5, 0, -5], max: [5, 6, 5] },
            transitionMeters: 2.0,
          },
        },
        {
          id: 'inner_sphere',
          position: [1, 2, 0],
          resolution: 32,
          priority: 5,
          intensity: 1.4,
          volume: {
            kind: 'sphere',
            center: [1, 2, 0],
            radius: 2.0,
            transitionMeters: 1.0,
          },
        },
      ],
    });

    const outer = ctrl.getProbe('outer_box');
    const inner = ctrl.getProbe('inner_sphere');
    assert.ok(outer && inner);
    assert.ok(outer.envMap !== null && inner.envMap !== null);
    assert.ok(inner.irradiance.up.r > inner.irradiance.down.r);

    // sampleFactor checks
    assert.equal(outer.sampleFactor(new THREE.Vector3(0, 2, 0)), 1);
    const midOuter = outer.sampleFactor(new THREE.Vector3(6, 2, 0));
    assert.ok(midOuter > 0 && midOuter < 1);
    assert.equal(outer.sampleFactor(new THREE.Vector3(9, 2, 0)), 0);

    // Priority selection: inside both -> inner_sphere wins
    const activeInner = ctrl.update(new THREE.Vector3(1, 2, 0));
    assert.equal(activeInner?.id, 'inner_sphere');
    assert.equal(stage.scene.environment, inner.envMap);

    // Outside sphere, inside box -> outer_box wins
    const activeOuter = ctrl.update(new THREE.Vector3(-4, 2, 0));
    assert.equal(activeOuter?.id, 'outer_box');
    assert.equal(stage.scene.environment, outer.envMap);

    // Outside all zones -> fallback environment & bounce intensity 0
    const activeNone = ctrl.update(new THREE.Vector3(30, 2, 0));
    assert.equal(activeNone, null);
    assert.equal(stage.scene.environment, fallbackEnv);
    assert.equal(bounceLight.intensity, 0);

    ctrl.bindObject(interiorMesh, 'inner_sphere');
    assert.equal(interiorMat.envMap, inner.envMap);

    const helpers = ctrl.createDebugHelpers();
    assert.equal(helpers.children.length, 2);
    assert.equal(helpers.userData.stageblock?.excludeFromProbes, true);
    for (const child of helpers.children) {
      assert.equal(child.userData.stageblock?.excludeFromProbes, true);
    }

    ctrl.dispose();
    assert.equal(interiorMat.envMap, null, 'dispose must restore bound material envMap');
    assert.equal(stage.scene.environment, fallbackEnv, 'dispose must restore scene.environment');
    assert.equal(bounceLight.intensity, 0.6, 'dispose must restore bounceLight intensity');

    interiorMesh.geometry.dispose();
    interiorMat.dispose();
    fallbackEnv.dispose();
  });

  it('sky.ts supports volumetric and stylized clouds, deterministic drift update(), setClouds(), and dispose()', () => {
    const stage = createMockStage(THREE);
    const sky = blocks.createPhysicalSky(stage, {
      time: 0.35,
      clouds: {
        style: 'volumetric',
        coverage: 0.55,
        windSpeed: 0.05,
        windDirection: [1, 0],
      },
    });

    assert.equal(sky.cloudUniforms.uCloudEnabled.value, 1.0);
    assert.equal(sky.cloudUniforms.uCloudStyle.value, 0.0);
    assert.equal(sky.cloudUniforms.uCloudCoverage.value, 0.55);

    sky.update(0.1, 10);
    const offset10 = sky.cloudUniforms.uCloudWindOffset.value.clone();
    assert.ok(Math.abs(offset10.x - 0.5) < 1e-4, `Expected wind offset x=0.5, got ${offset10.x}`);

    sky.setClouds({ style: 'stylized', coverage: 0.35 });
    assert.equal(sky.cloudUniforms.uCloudStyle.value, 1.0);
    assert.equal(sky.cloudUniforms.uCloudCoverage.value, 0.35);

    sky.setClouds(false);
    assert.equal(sky.cloudUniforms.uCloudEnabled.value, 0.0);

    sky.dispose();
  });

  it('regression: sky.ts skyMesh tracks active camera world position for distant cameras and CubeCamera children', () => {
    const stage = createMockStage(THREE);
    const sky = blocks.createPhysicalSky(stage, { time: 0.72 });

    assert.equal(sky.skyMesh.frustumCulled, false, 'skyMesh must disable frustum culling');

    // Distant main camera tracking via sky.update() and skyMesh.onBeforeRender()
    stage.camera.position.set(2000, 20, 1500);
    stage.camera.updateMatrixWorld(true);
    sky.update(0.016, 1.0);
    assert.deepEqual(
      sky.skyMesh.position.toArray(),
      [2000, 20, 1500],
      'sky.update() must sync skyMesh.position to stage.camera.position',
    );

    sky.skyMesh.position.set(0, 0, 0);
    sky.skyMesh.updateMatrixWorld(true);
    sky.skyMesh.onBeforeRender(
      stage.renderer,
      stage.scene,
      stage.camera,
      sky.skyMesh.geometry,
      sky.skyMesh.material,
      null,
    );
    const worldPosMain = new THREE.Vector3();
    sky.skyMesh.getWorldPosition(worldPosMain);
    assert.deepEqual(worldPosMain.toArray(), [2000, 20, 1500]);

    // CubeCamera child face camera: local position is (0,0,0), world translation lives in matrixWorld
    const cubeRT = new THREE.WebGLCubeRenderTarget(32);
    const cubeCam = new THREE.CubeCamera(0.1, 500, cubeRT);
    cubeCam.position.set(-1450, 42, 980);
    cubeCam.updateMatrixWorld(true);
    const faceCam = cubeCam.children[0] as ThreeNs;
    assert.deepEqual(faceCam.position.toArray(), [0, 0, 0]);

    sky.skyMesh.onBeforeRender(
      stage.renderer,
      stage.scene,
      faceCam,
      sky.skyMesh.geometry,
      sky.skyMesh.material,
      null,
    );
    const worldPosCube = new THREE.Vector3();
    sky.skyMesh.getWorldPosition(worldPosCube);
    assert.deepEqual(
      worldPosCube.toArray(),
      [-1450, 42, 980],
      'skyMesh.onBeforeRender must track CubeCamera child world position rather than local (0,0,0)',
    );

    cubeRT.dispose();
    sky.dispose();
  });

  it('stage.ts exports createProceduralLutTexture (all 6 presets), DepthOfFieldPass, and LutPass lifecycle', () => {
    const presets = [
      'neutral',
      'kodak-warm',
      'cinema-teal-orange',
      'fuji-vivid',
      'noir-matte',
      'pastel-pixar',
    ] as const;

    for (const preset of presets) {
      const tex = blocks.createProceduralLutTexture(preset, 9);
      assert.ok(tex.isData3DTexture, `${preset}: expected Data3DTexture`);
      assert.equal(tex.format, THREE.RGBAFormat);
      assert.equal(tex.type, THREE.UnsignedByteType);
      assert.equal(tex.colorSpace, THREE.NoColorSpace);
      assert.equal(tex.image.width, 9);
      assert.equal(tex.image.data.length, 9 * 9 * 9 * 4);
      if (preset === 'neutral') {
        const d = tex.image.data as Uint8Array;
        // Corner (0,0,0) -> (0,0,0,255); corner (8,8,8) -> (255,255,255,255)
        assert.deepEqual([d[0], d[1], d[2], d[3]], [0, 0, 0, 255]);
        const last = (9 * 9 * 9 - 1) * 4;
        assert.deepEqual([d[last], d[last + 1], d[last + 2], d[last + 3]], [255, 255, 255, 255]);
      }
      tex.dispose();
    }

    // LutPass ownership & setters
    const lutPass = new blocks.LutPass({ preset: 'kodak-warm', intensity: 0.8 });
    assert.equal(lutPass.ownsLutTexture, true);
    assert.equal(lutPass.intensity, 0.8);
    lutPass.intensity = 1.5;
    assert.equal(lutPass.intensity, 1.0);

    const externalTex = blocks.createProceduralLutTexture('noir-matte', 8);
    lutPass.lut = externalTex;
    assert.equal(lutPass.ownsLutTexture, false, 'caller-supplied texture must not be owned by LutPass');
    lutPass.dispose();
    externalTex.dispose();

    // DepthOfFieldPass construction, setters, ortho bypass & perspective render, dispose
    const stage = createMockStage(THREE);
    const dofPass = new blocks.DepthOfFieldPass(stage.scene, stage.camera, {
      focusDistance: 10,
      focusRange: 2.0,
      aperture: 0.02,
      maxBlur: 0.015,
      samples: 16,
    });
    dofPass.setSize(640, 360);
    assert.ok(Math.abs(dofPass.material.uniforms.uInvAspect.value - 360 / 640) < 1e-6);

    const targetObj = new THREE.Object3D();
    targetObj.position.set(0, 4, 2);
    dofPass.setFocus(targetObj);
    assert.equal(dofPass.focusTarget, targetObj);

    const rtRead = new THREE.WebGLRenderTarget(640, 360);
    const rtWrite = new THREE.WebGLRenderTarget(640, 360);
    dofPass.render(stage.renderer, rtWrite, rtRead, 0.016, false);
    assert.equal(dofPass.material.uniforms.uBypass.value, 0.0);
    assert.ok(Math.abs(dofPass.focusDistance - 10) < 1e-4);

    // Orthographic camera cleanly triggers bypass
    dofPass.camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    dofPass.render(stage.renderer, rtWrite, rtRead, 0.016, false);
    assert.equal(dofPass.material.uniforms.uBypass.value, 1.0);

    dofPass.dispose();
    rtRead.dispose();
    rtWrite.dispose();
  });

  it('assets.ts exposes quality profile budgets (4/20/60 MB), profile file resolution, and KTX2 loader error guard', async () => {
    assert.deepEqual(blocks.QUALITY_PROFILE_BUDGETS_MB, {
      web: 4,
      showcase: 20,
      cinema: 60,
    });

    const web = blocks.getQualityProfileSettings('web');
    const showcase = blocks.getQualityProfileSettings('showcase');
    const cinema = blocks.getQualityProfileSettings('cinema');
    assert.equal(web.budgetMB, 4);
    assert.equal(showcase.budgetMB, 20);
    assert.equal(cinema.budgetMB, 60);
    assert.throws(() => blocks.getQualityProfileSettings('ultra'), /Unknown quality profile/i);

    const manifest = {
      id: 'stone',
      source: 'local',
      type: 'texture',
      license: 'custom',
      files: {
        diffuse: 'stone_diff.webp',
        normal: 'stone_nor_gl.webp',
        arm: 'stone_arm.webp',
      },
      metrics: { totalBytes: 500_000 },
      profiles: {
        showcase: {
          files: {
            diffuse: 'stone_diff.ktx2',
            normal: 'stone_nor_gl.ktx2',
          },
          totalBytes: 350_000,
          textureFormat: 'ktx2',
        },
      },
    };

    const resolvedShowcase = blocks.resolveManifestFiles(manifest, 'showcase');
    assert.equal(resolvedShowcase.diffuse, 'stone_diff.ktx2');
    assert.equal(resolvedShowcase.normal, 'stone_nor_gl.ktx2');
    assert.equal(resolvedShowcase.arm, 'stone_arm.webp');

    const resolvedCinemaFallback = blocks.resolveManifestFiles(manifest, 'cinema');
    assert.equal(resolvedCinemaFallback.diffuse, 'stone_diff.webp');

    // Clear global KTX2/bench renderer hooks to verify explicit error when absent
    const g = globalThis as Record<string, unknown>;
    const prevKtx2 = g.__STAGEBLOCK_KTX2_LOADER__;
    const prevBench = g.__BENCH_RENDERER__;
    delete g.__STAGEBLOCK_KTX2_LOADER__;
    delete g.__BENCH_RENDERER__;
    try {
      await assert.rejects(
        blocks.loadKtx2Texture('https://example.com/tex.ktx2'),
        /requires a KTX2Loader/i,
      );
    } finally {
      if (prevKtx2 !== undefined) g.__STAGEBLOCK_KTX2_LOADER__ = prevKtx2;
      if (prevBench !== undefined) g.__BENCH_RENDERER__ = prevBench;
    }
  });

  it('regression: water.ts createSplineRiver and createWaterfall emit positive front-facing triangle winding', () => {
    const assertPositiveWinding = (geo: ThreeNs, label: string) => {
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      const idx = geo.getIndex();
      assert.ok(pos && norm && idx, `${label}: missing position/normal/index`);
      const p0 = new THREE.Vector3();
      const p1 = new THREE.Vector3();
      const p2 = new THREE.Vector3();
      const e1 = new THREE.Vector3();
      const e2 = new THREE.Vector3();
      const faceN = new THREE.Vector3();
      const n0 = new THREE.Vector3();
      const n1 = new THREE.Vector3();
      const n2 = new THREE.Vector3();
      const avgN = new THREE.Vector3();
      let checked = 0;

      for (let t = 0; t < idx.count; t += 3) {
        const i0 = idx.getX(t);
        const i1 = idx.getX(t + 1);
        const i2 = idx.getX(t + 2);
        p0.fromBufferAttribute(pos, i0);
        p1.fromBufferAttribute(pos, i1);
        p2.fromBufferAttribute(pos, i2);
        n0.fromBufferAttribute(norm, i0);
        n1.fromBufferAttribute(norm, i1);
        n2.fromBufferAttribute(norm, i2);

        e1.subVectors(p1, p0);
        e2.subVectors(p2, p0);
        faceN.crossVectors(e1, e2);
        avgN.copy(n0).add(n1).add(n2);
        if (faceN.lengthSq() > 1e-12 && avgN.lengthSq() > 1e-12) {
          checked++;
          assert.ok(
            faceN.dot(avgN) > 0,
            `${label}: inverted triangle winding at tri ${t / 3} (dot=${faceN.dot(avgN)})`,
          );
        }
      }
      assert.ok(checked > 0, `${label}: expected non-degenerate triangles`);
    };

    const river = blocks.createSplineRiver({
      points: [
        [-10, 2, -6],
        [0, 1, 0],
        [10, 0, 6],
      ],
      width: 4.5,
      segments: 16,
      crossSegments: 4,
    });
    assertPositiveWinding(river.mesh.geometry, 'createSplineRiver');
    river.dispose();

    const waterfall = blocks.createWaterfall({
      top: [0, 7, -1],
      bottom: [0, 0, 2.5],
      width: 3.0,
      segmentsU: 8,
      segmentsV: 12,
      plungePool: true,
    });
    assertPositiveWinding(waterfall.mesh.geometry, 'createWaterfall');
    assert.ok(waterfall.plungePoolMesh, 'expected plungePoolMesh');
    assertPositiveWinding(waterfall.plungePoolMesh.geometry, 'createWaterfall.plungePool');
    waterfall.dispose();
  });

  it('regression: terrain.ts packs 4-layer full-PBR textures into <=4 DataArrayTexture samplers (BUG-01) and caps >11 CompressedTexture fallbacks', () => {
    const stage = createMockStage(THREE);
    const makeDataTex = (r: number, g: number, b: number, srgb = false) => {
      const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    const ownedTextures: ThreeNs[] = [];
    const layers = [0, 1, 2, 3].map((i) => {
      const map = makeDataTex(80 + i * 30, 120, 60, true);
      const normalMap = makeDataTex(128, 128, 255, false);
      const armMap = makeDataTex(220, 180, 10, false);
      ownedTextures.push(map, normalMap, armMap);
      return { map, normalMap, armMap, triplanar: i === 1 };
    });

    const terrain = blocks.createTerrain({
      size: [40, 40],
      segments: [8, 8],
      splatResolution: 32,
      layers,
    });

    const fakeShader = {
      uniforms: {} as Record<string, { value: ThreeNs }>,
      vertexShader: '#include <common>\n#include <worldpos_vertex>',
      fragmentShader: [
        '#include <common>',
        '#include <map_fragment>',
        '#include <roughnessmap_fragment>',
        '#include <metalnessmap_fragment>',
        '#include <normal_fragment_maps>',
        '#include <aomap_fragment>',
      ].join('\n'),
    };
    terrain.material.onBeforeCompile(fakeShader, stage.renderer);

    const samplerDecls =
      fakeShader.fragmentShader.match(/uniform\s+sampler2D(?:Array)?\s+\w+\s*;/g) ?? [];
    assert.ok(
      samplerDecls.length <= 4,
      `Expected <= 4 total terrain samplers with DataArrayTexture packing, got ${samplerDecls.length}: ${samplerDecls.join(' ')}`,
    );
    assert.ok(fakeShader.uniforms.uSbSplatMap?.value);
    assert.ok(fakeShader.uniforms.uSbLayerMaps?.value?.isDataArrayTexture);
    assert.ok(fakeShader.uniforms.uSbLayerNormals?.value?.isDataArrayTexture);
    assert.ok(fakeShader.uniforms.uSbLayerArms?.value?.isDataArrayTexture);

    const disposedArrays: string[] = [];
    for (const key of ['uSbLayerMaps', 'uSbLayerNormals', 'uSbLayerArms'] as const) {
      const arrTex = fakeShader.uniforms[key].value as ThreeNs;
      arrTex.addEventListener('dispose', () => disposedArrays.push(key));
    }

    terrain.dispose();
    assert.deepEqual(
      disposedArrays.sort(),
      ['uSbLayerArms', 'uSbLayerMaps', 'uSbLayerNormals'],
      'terrain.dispose() must dispose all packed DataArrayTextures',
    );
    for (const t of ownedTextures) t.dispose();

    // Un-packable CompressedTexture fallback path (>11 slots -> capped at <=11 total terrain samplers)
    const compTextures: ThreeNs[] = [];
    const compLayers = [0, 1, 2, 3].map(() => {
      const map = new THREE.CompressedTexture([], 1, 1, THREE.RGBAFormat);
      const normalMap = new THREE.CompressedTexture([], 1, 1, THREE.RGBAFormat);
      const armMap = new THREE.CompressedTexture([], 1, 1, THREE.RGBAFormat);
      compTextures.push(map, normalMap, armMap);
      return { map, normalMap, armMap };
    });

    const origWarn = console.warn;
    console.warn = () => {};
    let compTerrain: ModNs;
    try {
      compTerrain = blocks.createTerrain({
        size: [40, 40],
        segments: [8, 8],
        splatResolution: 32,
        layers: compLayers,
      });
    } finally {
      console.warn = origWarn;
    }

    const compShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\n#include <worldpos_vertex>',
      fragmentShader: [
        '#include <common>',
        '#include <map_fragment>',
        '#include <roughnessmap_fragment>',
        '#include <metalnessmap_fragment>',
        '#include <normal_fragment_maps>',
        '#include <aomap_fragment>',
      ].join('\n'),
    };
    compTerrain.material.onBeforeCompile(compShader, stage.renderer);
    const compSamplerDecls =
      compShader.fragmentShader.match(/uniform\s+sampler2D(?:Array)?\s+\w+\s*;/g) ?? [];
    assert.ok(
      compSamplerDecls.length <= 11,
      `Expected <= 11 capped fallback terrain samplers, got ${compSamplerDecls.length}`,
    );
    compTerrain.dispose();
    for (const t of compTextures) t.dispose();
  });

  it('regression: fx.ts leaves tumble basis guards against collinear cross-product zeros', () => {
    const leaves = blocks.createParticleSystem({ preset: 'leaves', count: 16 });
    assert.match(
      leaves.material.vertexShader,
      /length\(\s*rawUp\s*\)\s*>\s*1e-4/,
      'leaves vertex shader must guard rawUp length before normalize()',
    );
    leaves.dispose();
  });
});
