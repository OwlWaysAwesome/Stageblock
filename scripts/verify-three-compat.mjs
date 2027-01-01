#!/usr/bin/env node
/**
 * Verifies TypeScript compilation and key runtime contracts for all Stage Kit blocks
 * and @stageblock/layout against both pinned Three.js (0.174.0) and three@latest.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

async function packLayoutTarball(destDir) {
  const { stdout } = await execFileAsync('npm', ['pack', '--pack-destination', destDir], {
    cwd: path.join(ROOT, 'packages', 'layout'),
    maxBuffer: 10 * 1024 * 1024,
  });
  const tgzName = stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.endsWith('.tgz'))
    .pop();
  if (!tgzName) {
    throw new Error(`npm pack failed to produce tarball: ${stdout}`);
  }
  return path.join(destDir, tgzName);
}

async function verifyTarget(label, threeSpec, typesSpec, layoutTgzPath) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `stageblock-three-${label}-`));
  try {
    const srcDir = path.join(tmpDir, 'src');
    const blocksDir = path.join(srcDir, 'stageblock');
    await fs.mkdir(blocksDir, { recursive: true });

    const regSrc = path.join(ROOT, 'registry', 'blocks');
    const files = await fs.readdir(regSrc);
    const hasWebGpu = files.includes('webgpu.ts');
    const hasTiles = files.includes('tiles.ts');
    for (const f of files) {
      if (f.endsWith('.ts') && !f.endsWith('.test.ts')) {
        await fs.copyFile(path.join(regSrc, f), path.join(blocksDir, f));
      }
    }

    const pkg = {
      name: `stageblock-compat-${label}`,
      private: true,
      type: 'module',
      dependencies: {
        three: threeSpec,
        '@stageblock/layout': `file:${layoutTgzPath}`,
      },
      devDependencies: {
        '@types/three': typesSpec,
        typescript: '^5.8.2',
      },
    };
    await fs.writeFile(path.join(tmpDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');

    const tsconfig = {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        rootDir: 'src',
        outDir: 'dist',
        strict: true,
        noEmit: false,
        skipLibCheck: true,
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      },
      include: ['src/**/*.ts'],
    };
    await fs.writeFile(path.join(tmpDir, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2) + '\n', 'utf8');

    await fs.writeFile(
      path.join(srcDir, 'entry.ts'),
      `import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { LUTCubeLoader } from 'three/addons/loaders/LUTCubeLoader.js';
import * as StageKit from './stageblock/index';
${hasWebGpu ? "import * as WebGpuKit from './stageblock/webgpu';" : ''}
${hasTiles ? "import * as TilesKit from './stageblock/tiles';" : ''}
import * as Layout from '@stageblock/layout';

export function typecheckTouch(stage?: StageKit.StageHandle) {
  const obj = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  Layout.setStageblockMeta(obj, { role: 'prop', boundsShape: 'cylinder', excludeFromGtao: true });
  const arch = StageKit.createArch({ style: 'pointed', span: 2.4, height: 3.4 });
  const molding = StageKit.createMolding({ profile: 'cornice', length: 3.0 });
  const sweep = StageKit.createSplineSweep({
    path: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0.5), new THREE.Vector3(0.5, 2, 0)],
  });
  const csg = StageKit.csgSubtract(new THREE.BoxGeometry(1, 1, 1), new THREE.BoxGeometry(0.5, 2, 0.5));
  const tree = StageKit.createBranchingTree({ style: 'oak', seed: 42 });

  // v0.9 Terrain + Water (spline-river & waterfall) + FX
  const terrain = StageKit.createTerrain({
    size: [80, 80],
    segments: [32, 32],
    carves: [
      {
        points: [[-20, 2, 0], [0, 1, 5], [20, 0, 0]],
        width: 4,
        depth: 1.5,
        profile: 'u-channel',
        mode: 'carve',
        splatChannel: 3,
      },
    ],
  });
  terrain.carveSpline({ points: [[-10, 0, -10], [10, 0, 10]], width: 2.5, profile: 'road' });
  const h = terrain.sampleHeight(0, 0);
  const n = terrain.sampleNormal(0, 0);
  const w = terrain.sampleSplatWeights(0, 0);

  const river = StageKit.createSplineRiver({
    points: [[-20, 1, 0], [0, 0.6, 5], [20, 0.2, 0]],
    width: 3.5,
    flowSpeed: 1.4,
  });
  const riverViaWater = StageKit.createWater({
    mode: 'spline-river',
    splineRiver: { points: [[0, 0, 0], [10, 0, 5]] },
  });
  const waterfall = StageKit.createWaterfall({
    top: [0, 8, -10],
    bottom: [0, 0, -6],
    width: 2.5,
    plungePool: { radius: 4, foamIntensity: 0.8 },
  });
  const waterfallViaWater = StageKit.createWater({
    mode: 'waterfall',
    waterfall: { top: [0, 5, 0], bottom: [0, 0, 2] },
  });
  const fx = StageKit.createParticleSystem({
    preset: 'fireflies',
    count: 64,
    shape: { kind: 'spline', points: [[0, 1, 0], [4, 2, 3]], radius: 1.5 },
  });
  fx.update(0.016, 1.0);
  fx.setOpacity(0.8);
  fx.setWind([0.2, 0.1, 0]);

  // v0.9 Stage DOF + LUT + KTX2 + Assets quality profiles
  const lutTex = StageKit.createProceduralLutTexture('cinema-teal-orange', 17);
  const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 200);
  const scene = new THREE.Scene();
  const dofPass = new StageKit.DepthOfFieldPass(scene, cam, { focusDistance: 8, samples: 12 });
  const lutPass = new StageKit.LutPass({ preset: 'kodak-warm', intensity: 0.75 });
  const profileSettings: StageKit.QualityProfileSettings = StageKit.getQualityProfileSettings('showcase');
  const manifestSample: StageKit.StageblockAssetManifest = {
    id: 'test-asset',
    source: 'local',
    type: 'texture',
    license: 'CC0',
    files: { diffuse: 'diffuse.webp' },
    metrics: { totalBytes: 1024 },
    profile: 'web',
    textureFormat: 'ktx2',
    ktx2: { codec: 'etc1s', supercompression: 'basislz', mipmaps: true },
    profiles: {
      web: {
        files: { diffuse: 'diffuse.ktx2' },
        totalBytes: 512,
        textureFormat: 'ktx2',
      },
    },
  };
  const resolvedFiles = StageKit.resolveManifestFiles(manifestSample, 'web');

  // v0.9 Stage, CSM, Probes, Sky clouds type checks
  if (stage) {
    const s2 = StageKit.createStage({
      dof: { focusDistance: 6, aperture: 0.02, samples: 12 },
      lut: { preset: 'pastel-pixar', intensity: 0.8 },
      ktx2TranscoderPath: './basis/',
    });
    s2.setDofEnabled(true);
    s2.setDofFocus(obj);
    s2.setDofOptions({ focusRange: 2.2 });
    s2.setLut('fuji-vivid', 0.65);
    s2.setLutIntensity(0.5);
    s2.setLut(null);

    const sky = StageKit.createPhysicalSky(stage, {
      time: 0.72,
      mistAwayColor: '#4f6492',
      valleyMistDensity: 0.004,
      valleyMistFalloff: 0.045,
      sunlineY: 12,
      clouds: { enabled: true, style: 'volumetric', coverage: 0.5, windSpeed: 0.02 },
    });
    sky.update(0.016, 1.0);
    sky.setClouds({ style: 'stylized', silverLining: 0.8 });
    sky.setSunline(14, 20);
    sky.applyArtDirection({
      sun: { elevationDeg: 18, azimuthDeg: 60, color: '#ffc080', intensity: 3.2 },
      fill: { skyColor: '#7898d0', groundColor: '#3a3028', intensity: 0.7 },
      fog: { sunColor: '#d8a57c', awayColor: '#4f6492', density: 0.5, valleyDensity: 0.003 },
    });
    s2.setTimeScale?.(0.25);
    const ts: number | undefined = s2.getTimeScale?.();
    const sgTerrain = StageKit.createTerrain({
      size: [20, 20],
      segments: [8, 8],
      sunlitGround: { specularScale: 0.32, sunLift: 0.22 },
    });
    sgTerrain.setSunDirection(sky.sunDirection);
    sgTerrain.dispose();
    void ts;

    const csm = StageKit.createCascadedShadows(stage, {
      cascades: 3,
      maxFar: 120,
      mode: 'practical',
      sourceLight: sky.sunLight,
    });
    csm.setupObject(obj);
    csm.setFade(true);
    csm.update();

    const probe = StageKit.createReflectionProbe(stage, {
      position: [0, 2, 0],
      volume: { kind: 'box', box: { min: [-5, 0, -5], max: [5, 5, 5] }, transitionMeters: 1.5 },
    });
    const probeCtrl = StageKit.createProbeController(stage, {
      probes: [{ position: [0, 2, 0], volume: { kind: 'sphere', center: [0, 2, 0], radius: 4 } }],
      driveSceneEnvironment: true,
    });
    probeCtrl.update(new THREE.Vector3(0, 1.6, 0));

    void StageKit.loadCubeLut('lut.cube');
    void StageKit.loadKtx2Texture('tex.ktx2', { ktx2Loader: s2.ktx2Loader });
    void StageKit.loadPbrMaterial('mat.manifest.json', { profile: 'showcase', ktx2Loader: s2.ktx2Loader });
    void StageKit.loadFoliageCard('card.manifest.json', { profile: 'web', renderer: stage.renderer });
    void StageKit.loadModel('model.manifest.json', { profile: 'cinema', ktx2Loader: s2.ktx2Loader });
    void { s2, sky, csm, probe, probeCtrl };
  }

${hasWebGpu ? `  // v1.0 + v3.0 WebGPU + TSL forward path type checks
  const gpuApiAvailable: boolean = WebGpuKit.isWebGpuBrowserApiAvailable();
  const gpuCapPromise: Promise<WebGpuKit.WebGpuCapabilityReport> = WebGpuKit.detectWebGpuCapability();
  const tslMatPromise: Promise<WebGpuKit.TslMaterialResult> = WebGpuKit.createTslPbrMaterial({
    color: '#c8c2b8',
    slopeTint: '#5a7048',
    weatheringStrength: 0.5,
    triplanar: { scale: 0.5, sharpness: 4.0 },
    heightBand: { level: 0, height: 1.0, tint: '#2a2620', roughness: 0.16 },
    macroVariation: { scale: 0.14, strength: 0.18 },
    groundContactAo: { groundY: 0, height: 0.45, strength: 0.5 },
    edgeWear: { strength: 0.18, roughnessReduction: 0.14 },
    rainStreaks: { strength: 0.2, scale: 2.6 },
    sunBleach: { strength: 0.16, roughnessBoost: 0.12 },
    aerialMist: { color: '#c8d8e8', density: 0.008, startDistance: 18 },
  });
  const tslPostPromise: Promise<WebGpuKit.TslPostProcessingHandle | null> =
    WebGpuKit.createTslPostProcessing(
      { render() {}, dispose() {} },
      scene,
      cam,
      {
        bloom: { strength: 0.35, radius: 0.4, threshold: 0.85 },
        exposure: 1.05,
        vignette: 0.2,
        grading: { contrast: 1.04, saturation: 1.08, temperature: 0.1 },
      },
    );
  const fwdStagePromise: Promise<WebGpuKit.ForwardStageResult> = WebGpuKit.createForwardStage({
    preferWebGpu: false,
  });
  const webgpuStagePromise: Promise<WebGpuKit.WebGpuStageHandle> = WebGpuKit.createWebGpuStage({
    fallbackToWebGL: true,
    fallbackMode: 'webgl-stage',
  });
  void {
    gpuApiAvailable,
    gpuCapPromise,
    tslMatPromise,
    tslPostPromise,
    fwdStagePromise,
    webgpuStagePromise,
  };
  if (stage) {
    const adapted = WebGpuKit.adaptStageHandleToWebGpu(stage, {
      supported: false,
      reason: 'compat-check',
      hasWebGL2Fallback: true,
    });
    const detachDirector = WebGpuKit.attachWebGpuDirectorApi(adapted, { heroRoot: obj });
    detachDirector();
  }
  const tslFoliagePromise: Promise<WebGpuKit.TslThinFoliageResult> =
    WebGpuKit.createTslThinFoliageMaterial({
      mode: 'leaf',
      transmit: 0.36,
      wrap: 0.4,
      specular: 0.35,
      skySheen: 0.22,
    });
  const tslGroundPromise: Promise<WebGpuKit.TslSunlitGroundResult> =
    WebGpuKit.createTslSunlitGroundMaterial({
      specularScale: 0.32,
      sunLift: 0.22,
    });
  void { tslFoliagePromise, tslGroundPromise };` : ''}

${hasTiles ? `  // v1.0 + v3.0 Real-world GIS & 3D Tiles context type checks
  const localMeters: [number, number] = TilesKit.latLonToLocalMeters(37.775, -122.419, 37.774, -122.419);
  const terrariumElev: number = TilesKit.decodeTerrariumPixel(128, 0, 0);
  const osmH: number = TilesKit.parseOsmBuildingHeight({ height: '14 m' });
  const parsedOsm = TilesKit.parseOverpassGeoContext({ elements: [] }, { lat: 37.774, lon: -122.419 });
  const demSample: TilesKit.GeoDemGrid = {
    provider: 'flat',
    gridSize: 3,
    extentMeters: 100,
    minElevationMeters: 0,
    maxElevationMeters: 0,
    originElevationMeters: 0,
    heightsMeters: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
  const demGeo = TilesKit.buildGeoTerrainGeometry(demSample);
  const bldgGeo = TilesKit.buildBuildingGeometry([[-4, -4], [4, -4], [4, 4], [-4, 4]], 12, 0, 0);
  const gabledGeo = TilesKit.buildBuildingGeometry([[-4, -3], [4, -3], [4, 3], [-4, 3]], 10, 0, 0, {
    roofShape: 'gabled',
    roofHeightMeters: 2.8,
    storyHeightMeters: 3.2,
  });
  const hippedGeo = TilesKit.buildBuildingGeometry([[-4, -3], [4, -3], [4, 3], [-4, 3]], 10, 0, 0, {
    roofShape: 'hipped',
  });
  const pyramidalGeo = TilesKit.buildBuildingGeometry([[-3, -3], [3, -3], [3, 3], [-3, 3]], 9, 0, 0, {
    roofShape: 'pyramidal',
  });
  const geoCtx = TilesKit.createGeoContext({
    version: 1,
    id: 'compat',
    origin: { lat: 37.774, lon: -122.419, radiusMeters: 50, elevationMeters: 0 },
    activeProvider: 'osm',
    fallbackUsed: false,
    dem: demSample,
    buildings: parsedOsm.buildings,
    roads: parsedOsm.roads,
    water: parsedOsm.water,
  }, {
    buildingStyle: 'procedural-facade',
    roadCurbs: true,
  });
  const loadedCtxPromise = TilesKit.loadGeoContext({
    data: {
      version: 1,
      id: 'compat',
      origin: { lat: 37.774, lon: -122.419, radiusMeters: 50, elevationMeters: 0 },
      activeProvider: 'osm',
      fallbackUsed: false,
      dem: demSample,
      buildings: [],
      roads: [],
      water: [],
    },
  });
  void {
    localMeters,
    terrariumElev,
    osmH,
    demGeo,
    bldgGeo,
    gabledGeo,
    hippedGeo,
    pyramidalGeo,
    geoCtx,
    loadedCtxPromise,
  };` : ''}

  // v3.0 ShaderHook, Water caustics, Splats SH1 + asyncSort, Probes irradiance grid, Lens OBB/blueprint
  StageKit.appendShaderHook(obj.material as THREE.Material, 'compat_hook', (shader) => {
    void shader.vertexShader;
  });
  const hasHookFlag: boolean = StageKit.hasShaderHook(obj.material as THREE.Material, 'compat_hook');

  const causticsWater = StageKit.createWater({
    mode: 'reflective-pool',
    caustics: { strength: 0.45, scale: 1.2, speed: 1.0 },
    depthAbsorption: { enabled: true, coefficient: 0.35, shallowTint: '#48c6b8' },
    depthSampler: () => 0.8,
  });

  const splatShData: StageKit.ParsedSplatData = {
    count: 1,
    positions: new Float32Array([0, 0, 0]),
    scales: new Float32Array([0.1, 0.1, 0.1]),
    rotations: new Float32Array([0, 0, 0, 1]),
    colors: new Uint8Array([255, 255, 255, 255]),
    shDegree: 1,
    shCoeffs: new Float32Array(9),
  };
  const splatShHandle = StageKit.createGaussianSplat(splatShData, { asyncSort: true });

  const obbSample: StageKit.OrientedBox | null = StageKit.extractOrientedBox(
    new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1)),
    obj.matrixWorld,
  );
  const obbOverlap: number = obbSample ? StageKit.computeObbOverlapDepth(obbSample, obbSample) : 0;
  const blueprintSpec: StageKit.BlueprintSpec = {
    subject: 'compat-pavilion',
    realWorldDimensionsMeters: { width: 10, depth: 8, height: 4, tolerancePct: 20 },
    componentCounts: { column: 4 },
    requiredMaterials: ['stone'],
  };
  const livePatchSpec: StageKit.StageblockLivePatch = {
    stage: { exposure: 1.1 },
    sky: { time: 0.5 },
    camera: { position: [0, 3, 8], target: [0, 1, 0], fov: 40 },
    entities: { hero: { visible: true } },
    materials: { stone: { roughness: 0.7 } },
  };
  const v3LensMode: StageKit.LensMode = 'studio';

  if (stage) {
    const irrGrid: StageKit.IrradianceGridHandle = StageKit.createIrradianceGrid(stage, {
      bounds: { min: [-4, 0, -4], max: [4, 4, 4] },
      counts: [2, 2, 2],
      autoBake: false,
    });
    const irrSample: StageKit.IrradianceSample = irrGrid.sampleAt([0, 1, 0]);
    void { irrGrid, irrSample };
  }

  // v3.0 Living Worlds blocks: audio, sequencer, world, scene, viewer
  const soundscape: StageKit.SoundscapeHandle = StageKit.createSoundscape({ camera: cam });
  soundscape.addAmbientPreset('forest', 0.4);
  soundscape.addWaterZone({ position: [0, 0, 0], radius: 8, kind: 'river' });
  soundscape.triggerFootstep('stone');

  const seq: StageKit.CameraSequencerHandle = StageKit.createCameraSequencer(
    { camera: cam },
    {
      keyframes: [
        { time: 0, position: [0, 2, 8], target: [0, 1, 0], fov: 40 },
        { time: 4, position: [6, 3, 6], target: [0, 1, 0], fov: 36 },
      ],
      duration: 4,
      loop: true,
      ease: 'easeInOutCubic',
    },
  );
  const seqSample: StageKit.CameraSequenceSample = seq.seek(2);

  const chunkStreamer: StageKit.ChunkStreamerHandle<number> = StageKit.createChunkStreamer({
    chunkSize: 32,
    viewRadius: 1,
    lodRadii: [0, 1],
    maxBuildsPerFrame: 2,
    createChunk: (ctx) => ctx.lod,
  });
  chunkStreamer.streamAll(0, 0);

  const explorer: StageKit.ExplorerControllerHandle = StageKit.createExplorerController(
    { camera: cam },
    { sampleHeight: () => 0, waterLevel: -1, mode: 'walk', attachInput: false },
  );
  explorer.update(0.016);

  const sceneSpec: StageKit.StageblockSceneSpec = {
    version: 1,
    name: 'compat-scene',
    entities: [{ name: 'box1', kind: 'box', params: { size: [1, 1, 1] }, placement: { groundY: 0 } }],
  };
  const builtScenePromise: Promise<StageKit.BuiltSceneHandle> = StageKit.buildSceneFromSpec(sceneSpec);
  const viewerDefined: boolean = StageKit.defineStageblockViewer();

  // v3.0 @stageblock/layout spatial APIs
  const surfaceIdx: Layout.SurfaceIndex = Layout.createSurfaceIndex(obj);
  Layout.place(obj).on(obj, { footprint: 'corners', surfaceIndex: surfaceIdx });
  Layout.faceToward(obj, [0, 0, 5], { lockPitch: true, yawOffset: 0 });
  const distCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(10, 0, 0),
  ]);
  const distributedGroup = Layout.distributeAlong(obj, distCurve, {
    spacing: 2,
    surface: obj,
    surfaceIndex: surfaceIdx,
    lateralOffset: 0.5,
    alternateSides: true,
  });

  void {
    hasHookFlag,
    causticsWater,
    splatShHandle,
    obbOverlap,
    blueprintSpec,
    livePatchSpec,
    v3LensMode,
    soundscape,
    seq,
    seqSample,
    chunkStreamer,
    explorer,
    builtScenePromise,
    viewerDefined,
    distributedGroup,
  };

  return {
    StageKit,
    Layout,
    CSM,
    KTX2Loader,
    LUTCubeLoader,
    obj,
    arch,
    molding,
    sweep,
    csg,
    tree,
    terrain,
    h,
    n,
    w,
    river,
    riverViaWater,
    waterfall,
    waterfallViaWater,
    fx,
    lutTex,
    dofPass,
    lutPass,
    profileSettings,
    resolvedFiles,
  };
}
`,
      'utf8',
    );

    await execFileAsync('npm', ['install', '--no-audit', '--no-fund'], {
      cwd: tmpDir,
      maxBuffer: 10 * 1024 * 1024,
    });

    const threePkg = JSON.parse(
      await fs.readFile(path.join(tmpDir, 'node_modules', 'three', 'package.json'), 'utf8'),
    );
    const resolvedVer = threePkg.version;

    // 1) Strict TypeScript compile across all Stage Kit blocks + @stageblock/layout
    const tscBin = path.join(tmpDir, 'node_modules', '.bin', 'tsc');
    await execFileAsync(tscBin, ['-p', 'tsconfig.json'], { cwd: tmpDir, maxBuffer: 10 * 1024 * 1024 });

    // Add .js extension to relative sibling imports in compiled temp JS so Node ESM can execute index.js & assets.js directly
    const distBlocksDir = path.join(tmpDir, 'dist', 'stageblock');
    for (const f of await fs.readdir(distBlocksDir)) {
      if (f.endsWith('.js')) {
        const full = path.join(distBlocksDir, f);
        const js = await fs.readFile(full, 'utf8');
        const patched = js.replace(/(from\s+['"])(\.\/[^'"]+?)(?<!\.js)(['"])/g, '$1$2.js$3');
        if (patched !== js) {
          await fs.writeFile(full, patched, 'utf8');
        }
      }
    }

    // 2) Runtime boot check for Three.js addons + @stageblock/layout + all v0.9 Stage Kit blocks
    const runtimeScript = `
      import * as THREE from 'three';
      import { Reflector } from 'three/addons/objects/Reflector.js';
      import { CSM } from 'three/addons/csm/CSM.js';
      import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
      import { LUTCubeLoader } from 'three/addons/loaders/LUTCubeLoader.js';
      import {
        place,
        setStageblockMeta,
        getStageblockMeta,
        createSurfaceIndex,
        faceToward,
        distributeAlong,
      } from '@stageblock/layout';
      import * as StageKit from './dist/stageblock/index.js';
      import {
        createArch,
        createMolding,
        createSplineSweep,
        csgUnion,
        csgSubtract,
        csgIntersect,
        createBranchingTree,
      } from './dist/stageblock/geo.js';

      function assert(cond, msg) {
        if (!cond) throw new Error(msg);
      }

      function assertValidGeo(geo, label) {
        if (!geo || !geo.isBufferGeometry) {
          throw new Error(label + ': not a BufferGeometry');
        }
        if (!geo.index || geo.index.count <= 0) {
          throw new Error(label + ': expected non-empty indexed geometry');
        }
        const pos = geo.getAttribute('position');
        const norm = geo.getAttribute('normal');
        const uv = geo.getAttribute('uv');
        if (!pos || pos.count <= 0) throw new Error(label + ': empty position');
        if (!norm || norm.count !== pos.count) throw new Error(label + ': missing/mismatched normal');
        if (!uv || uv.count !== pos.count) throw new Error(label + ': missing/mismatched uv');
        for (const [attrName, attr] of [['position', pos], ['normal', norm], ['uv', uv]]) {
          for (let i = 0; i < attr.array.length; i++) {
            if (!Number.isFinite(attr.array[i])) {
              throw new Error(label + ': non-finite value in ' + attrName);
            }
          }
        }
        geo.computeBoundingBox();
        if (!geo.boundingBox || geo.boundingBox.isEmpty()) {
          throw new Error(label + ': empty boundingBox');
        }
      }

      function assertValidObject(obj, label, requireGrounded) {
        const meshes = [];
        obj.traverse((c) => {
          if (c.isMesh) meshes.push(c);
        });
        if (meshes.length === 0) throw new Error(label + ': no meshes');
        for (let i = 0; i < meshes.length; i++) {
          assertValidGeo(meshes[i].geometry, label + '[' + i + ']');
        }
        obj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(obj);
        if (box.isEmpty()) throw new Error(label + ': empty Box3');
        if (requireGrounded && Math.abs(box.min.y) > 1e-4) {
          throw new Error(label + ': expected min.y === 0, got ' + box.min.y);
        }
      }

      function assertPositiveWinding(objOrGeo, label) {
        const geo = objOrGeo.isBufferGeometry ? objOrGeo : objOrGeo.geometry;
        assertValidGeo(geo, label);
        const pos = geo.getAttribute('position');
        const norm = geo.getAttribute('normal');
        const idx = geo.index;
        const p0 = new THREE.Vector3();
        const p1 = new THREE.Vector3();
        const p2 = new THREE.Vector3();
        const e1 = new THREE.Vector3();
        const e2 = new THREE.Vector3();
        const faceN = new THREE.Vector3();
        const avgN = new THREE.Vector3();
        const nb = new THREE.Vector3();
        const nc = new THREE.Vector3();
        let checked = 0;
        for (let i = 0; i < idx.count; i += 3) {
          const a = idx.getX(i);
          const b = idx.getX(i + 1);
          const c = idx.getX(i + 2);
          p0.fromBufferAttribute(pos, a);
          p1.fromBufferAttribute(pos, b);
          p2.fromBufferAttribute(pos, c);
          e1.subVectors(p1, p0);
          e2.subVectors(p2, p0);
          faceN.crossVectors(e1, e2);
          if (faceN.lengthSq() <= 1e-12) continue;
          avgN.fromBufferAttribute(norm, a);
          nb.fromBufferAttribute(norm, b);
          nc.fromBufferAttribute(norm, c);
          avgN.add(nb).add(nc);
          if (avgN.lengthSq() <= 1e-10) continue;
          checked++;
          const d = faceN.dot(avgN);
          if (d <= 0) {
            throw new Error(label + ': inverted triangle winding at tri ' + (i / 3) + ' (dot=' + d + ')');
          }
        }
        assert(checked > 0, label + ': no non-degenerate triangles checked for winding');
      }

      // Verify index.ts exports
      for (const sym of [
        'createStage',
        'DepthOfFieldPass',
        'LutPass',
        'createProceduralLutTexture',
        'loadCubeLut',
        'createCascadedShadows',
        'createReflectionProbe',
        'createProbeController',
        'createPhysicalSky',
        'createTerrain',
        'createParticleSystem',
        'createWater',
        'createSplineRiver',
        'createWaterfall',
        'QUALITY_PROFILE_BUDGETS_MB',
        'getQualityProfileSettings',
        'getDefaultKtx2Loader',
        'loadKtx2Texture',
        'resolveManifestFiles',
      ]) {
        assert(StageKit[sym] !== undefined, 'Missing index.ts export: ' + sym);
      }

      const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
      floor.rotation.x = -Math.PI / 2;
      floor.updateMatrixWorld(true);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
      place(box).on(floor, { x: 1, z: -1, role: 'prop' });
      setStageblockMeta(box, { excludeFromGtao: true });
      if (getStageblockMeta(box)?.excludeFromGtao !== true) {
        throw new Error('excludeFromGtao metadata missing');
      }

      // Exercise all 5 geo.ts builders
      for (const style of ['semicircular', 'pointed', 'segmental', 'horseshoe', 'tudor']) {
        assertValidObject(createArch({ style }), 'arch_' + style, true);
      }
      assertValidObject(createMolding({ profile: 'cornice', length: 3 }), 'molding_linear', true);
      assertValidObject(
        createMolding({
          profile: 'ogee',
          path: [
            new THREE.Vector3(-1, 2, -1),
            new THREE.Vector3(1, 2, -1),
            new THREE.Vector3(1, 2, 1),
            new THREE.Vector3(-1, 2, 1),
          ],
          closed: true,
        }),
        'molding_closed',
        false,
      );
      assertValidObject(
        createSplineSweep({
          path: [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(0, 1.2, 0.3),
            new THREE.Vector3(0.4, 2.4, -0.2),
          ],
          profile: { kind: 'chamfer-rect', width: 0.16, height: 0.12 },
          taper: 0.6,
          twistRad: Math.PI * 0.5,
        }),
        'spline_sweep',
        false,
      );

      const boxA = new THREE.BoxGeometry(1.2, 1.2, 1.2);
      const boxB = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.6, 0.8));
      boxB.position.set(0.25, 0, 0);
      assertValidGeo(csgUnion(boxA, boxB), 'csgUnion');
      assertValidGeo(csgSubtract(boxA, boxB), 'csgSubtract');
      assertValidGeo(csgIntersect(boxA, boxB), 'csgIntersect');

      assertValidObject(createBranchingTree({ style: 'oak', seed: 42 }), 'tree_oak', true);
      assertValidObject(createBranchingTree({ style: 'deadwood', seed: 7 }), 'tree_deadwood', true);

      // Exercise v0.9 Terrain + spline carving
      const terrain = StageKit.createTerrain({
        size: [60, 60],
        segments: [24, 24],
        seed: 77,
        maxHeight: 10,
        carves: [
          {
            points: [[-20, 2, -10], [0, 1, 0], [20, 0, 10]],
            width: 4,
            depth: 2.0,
            profile: 'u-channel',
            mode: 'carve',
            splatChannel: 3,
          },
        ],
      });
      assertValidObject(terrain.mesh, 'terrain_initial', false);
      assertPositiveWinding(terrain.mesh, 'terrain_initial');
      const hBefore = terrain.sampleHeight(0, 0);
      terrain.carveSpline({
        points: [[-15, 0, 10], [0, 0, 0], [15, 0, -10]],
        width: 3,
        depth: 1.5,
        profile: 'road',
      });
      const hAfter = terrain.sampleHeight(0, 0);
      assert(Number.isFinite(hBefore) && Number.isFinite(hAfter) && hAfter <= hBefore, 'terrain carve failed');
      const tNorm = terrain.sampleNormal(0, 0);
      assert(Math.abs(tNorm.length() - 1) < 1e-3, 'terrain normal not normalized');
      const tWeights = terrain.sampleSplatWeights(0, 0);
      const wSum = tWeights[0] + tWeights[1] + tWeights[2] + tWeights[3];
      assert(Math.abs(wSum - 1) < 1e-3, 'terrain splat weights sum invalid: ' + wSum);
      terrain.dispose();

      // Exercise v0.9 Water (spline-river + waterfall)
      const river = StageKit.createWater({
        mode: 'spline-river',
        splineRiver: {
          points: [[-15, 1.2, -8], [0, 0.7, 0], [15, 0.2, 8]],
          width: (t) => 3.0 + t * 1.5,
          segments: 32,
          crossSegments: 6,
        },
      });
      assertValidObject(river.mesh, 'water_spline_river', false);
      assertPositiveWinding(river.mesh, 'water_spline_river');
      river.update(0.016, 1.0);
      river.dispose();

      const waterfall = StageKit.createWater({
        mode: 'waterfall',
        waterfall: {
          top: [0, 8, -4],
          bottom: [0, 0, 0],
          width: 3.0,
          plungePool: true,
        },
      });
      assertValidObject(waterfall.mesh, 'water_waterfall', false);
      assertPositiveWinding(waterfall.mesh, 'water_waterfall');
      assert(waterfall.plungePoolMesh && waterfall.plungePoolMesh.isMesh, 'waterfall missing plungePoolMesh');
      assertPositiveWinding(waterfall.plungePoolMesh, 'water_waterfall_plunge_pool');
      waterfall.update(0.016, 1.0);
      waterfall.dispose();

      // Exercise v0.9 FX (all 9 presets + 4 emitter shapes)
      for (const preset of [
        'fireflies',
        'dust-motes',
        'leaves',
        'embers',
        'mist',
        'spray',
        'rain',
        'snow',
        'butterflies',
      ]) {
        const fx = StageKit.createParticleSystem({
          preset,
          count: 24,
          shape: preset === 'fireflies'
            ? { kind: 'spline', points: [[0, 1, 0], [3, 2, 2]], radius: 1.0 }
            : preset === 'spray'
              ? { kind: 'disc', radius: 2.0 }
              : preset === 'embers'
                ? { kind: 'sphere', radius: 2.0 }
                : { kind: 'box', size: [4, 2, 4] },
        });
        assert(fx.mesh.isMesh && fx.geometry.instanceCount === 24, 'fx invalid for ' + preset);
        fx.update(0.016, 2.5);
        fx.setOpacity(0.75);
        fx.setWind([0.2, 0.1, -0.1]);
        fx.dispose();
      }

      // Exercise v0.9 Procedural LUTs (all 6 presets) + LUTCubeLoader + LutPass + DepthOfFieldPass
      for (const preset of [
        'neutral',
        'kodak-warm',
        'cinema-teal-orange',
        'fuji-vivid',
        'noir-matte',
        'pastel-pixar',
      ]) {
        const lutTex = StageKit.createProceduralLutTexture(preset, 17);
        assert(lutTex.isData3DTexture, 'LUT not Data3DTexture for ' + preset);
        assert(lutTex.image.width === 17 && lutTex.image.data.length === 17 * 17 * 17 * 4, 'LUT size invalid');
        if (preset === 'neutral') {
          const d = lutTex.image.data;
          assert(d[0] === 0 && d[1] === 0 && d[2] === 0 && d[3] === 255, 'neutral LUT min corner invalid');
          const last = d.length - 4;
          assert(d[last] === 255 && d[last + 1] === 255 && d[last + 2] === 255, 'neutral LUT max corner invalid');
        }
        lutTex.dispose();
      }

      const cubeText = [
        'TITLE "CompatTest"',
        'LUT_3D_SIZE 2',
        '0.0 0.0 0.0',
        '1.0 0.0 0.0',
        '0.0 1.0 0.0',
        '1.0 1.0 0.0',
        '0.0 0.0 1.0',
        '1.0 0.0 1.0',
        '0.0 1.0 1.0',
        '1.0 1.0 1.0',
      ].join('\\n');
      const parsedCube = new LUTCubeLoader().parse(cubeText);
      assert(parsedCube.size === 2 && parsedCube.texture3D.isData3DTexture, 'LUTCubeLoader parse failed');
      parsedCube.texture3D.dispose();

      const lutPass = new StageKit.LutPass({ preset: 'kodak-warm', intensity: 0.8 });
      assert(lutPass.ownsLutTexture === true && lutPass.lut !== null, 'LutPass ownership failed');
      const extLut = StageKit.createProceduralLutTexture('neutral', 8);
      lutPass.lut = extLut;
      assert(lutPass.ownsLutTexture === false, 'LutPass external ownership flag failed');
      lutPass.dispose();
      extLut.dispose();

      const dofCam = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 100);
      const dofScene = new THREE.Scene();
      const dofPass = new StageKit.DepthOfFieldPass(dofScene, dofCam, { focusDistance: 6, samples: 12 });
      dofPass.setFocus(10);
      dofPass.setFocus(new THREE.Vector3(1, 2, 3));
      dofPass.setOptions({ aperture: 0.025, maxBlur: 0.015 });
      dofPass.setSize(1280, 720);
      dofPass.dispose();

      // Exercise v0.9 Quality Profiles & KTX2Loader checks
      assert(StageKit.QUALITY_PROFILE_BUDGETS_MB.web === 4, 'web budget mismatch');
      assert(StageKit.QUALITY_PROFILE_BUDGETS_MB.showcase === 20, 'showcase budget mismatch');
      assert(StageKit.QUALITY_PROFILE_BUDGETS_MB.cinema === 60, 'cinema budget mismatch');
      for (const p of ['web', 'showcase', 'cinema']) {
        const cfg = StageKit.getQualityProfileSettings(p);
        assert(cfg.profile === p && cfg.budgetMB === StageKit.QUALITY_PROFILE_BUDGETS_MB[p], 'profile settings invalid');
      }
      const manifestWithProfiles = {
        id: 'stone',
        source: 'local',
        type: 'texture',
        license: 'CC0',
        files: { diffuse: 'diffuse.webp', normal: 'normal.webp' },
        metrics: { totalBytes: 1000 },
        profiles: {
          web: { files: { diffuse: 'web/diffuse.ktx2' }, totalBytes: 256 },
        },
      };
      const webFiles = StageKit.resolveManifestFiles(manifestWithProfiles, 'web');
      assert(webFiles.diffuse === 'web/diffuse.ktx2' && webFiles.normal === 'normal.webp', 'resolveManifestFiles merge failed');
      let threwNoLoader = false;
      try {
        StageKit.getDefaultKtx2Loader();
      } catch (err) {
        threwNoLoader = String(err.message || err).includes('KTX2Loader');
      }
      assert(threwNoLoader, 'getDefaultKtx2Loader should throw without renderer/stage');

      // Exercise v0.9 CSM & Probes with CPU mock stage
      const ticks = [];
      const mockStage = {
        renderer: { shadowMap: { enabled: true }, compile() {} },
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 200),
        onTick(fn) {
          ticks.push(fn);
          return () => {
            const idx = ticks.indexOf(fn);
            if (idx >= 0) ticks.splice(idx, 1);
          };
        },
      };
      const testMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
      mockStage.scene.add(testMesh);
      const csm = StageKit.createCascadedShadows(mockStage, { cascades: 3, maxFar: 100, fade: true });
      assert(csm.lights.length === 3 && ticks.length === 1, 'CSM initialization failed');
      csm.setSunDirection(new THREE.Vector3(0.4, 0.8, 0.4));
      csm.setLight('#fff0dd', 2.5);
      csm.setFade(false);
      csm.update();
      csm.dispose();
      assert(ticks.length === 0, 'CSM dispose did not unsubscribe onTick');

      const probeCtrl = StageKit.createProbeController(mockStage, {
        autoBake: false,
        probes: [
          {
            id: 'sanctuary',
            position: [0, 2, 0],
            volume: { kind: 'box', box: { min: [-4, 0, -4], max: [4, 4, 4] }, transitionMeters: 2 },
          },
        ],
      });
      const probe = probeCtrl.getProbe('sanctuary');
      assert(probe && probe.sampleFactor(new THREE.Vector3(0, 1, 0)) === 1, 'probe inside box should be 1');
      assert(probe.sampleFactor(new THREE.Vector3(10, 1, 0)) === 0, 'probe far outside box should be 0');
      probeCtrl.bindObject(testMesh);
      const helpers = probeCtrl.createDebugHelpers();
      assert(helpers.children.length === 1, 'probe debug helpers invalid');
      probeCtrl.update(new THREE.Vector3(0, 1, 0));
      probeCtrl.dispose();

      // Verify Three.js addons used across Stage Kit
      assert(typeof CSM === 'function', 'CSM export missing');
      assert(typeof KTX2Loader === 'function', 'KTX2Loader export missing');
      assert(typeof LUTCubeLoader === 'function', 'LUTCubeLoader export missing');

      const cam = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 100);
      const refl = new Reflector(new THREE.PlaneGeometry(4, 4), { textureWidth: 128, textureHeight: 128 });
      const vCam = typeof refl.getReflectionCamera === 'function' ? refl.getReflectionCamera(cam) : refl.camera;
      if (!vCam || !vCam.layers) {
        throw new Error('Reflector virtual camera inaccessible');
      }
      let hasAoAddon = false;
      try {
        const gtaoMod = await import('three/addons/postprocessing/GTAOPass.js');
        hasAoAddon = typeof gtaoMod.GTAOPass === 'function';
      } catch {
        const gtaoNodeMod = await import('three/addons/tsl/display/GTAONode.js');
        hasAoAddon = typeof gtaoNodeMod.ao === 'function';
      }
      if (!hasAoAddon) {
        throw new Error('Neither GTAOPass nor TSL GTAONode addon is available');
      }

      // Verify v3.0 index.ts exports
      for (const sym of [
        'appendShaderHook',
        'hasShaderHook',
        'createIrradianceGrid',
        'extractOrientedBox',
        'computeObbOverlapDepth',
        'createTslPostProcessing',
        'createSoundscape',
        'createCameraSequencer',
        'createChunkStreamer',
        'createExplorerController',
        'buildSceneFromSpec',
        'applyScenePatch',
        'serializeSceneSpec',
        'StageblockViewerElement',
        'defineStageblockViewer',
      ]) {
        assert(StageKit[sym] !== undefined, 'Missing v3.0 index.ts export: ' + sym);
      }

      // Exercise v3.0 shaderHook composition & deduplication
      {
        const shMat = new THREE.MeshStandardMaterial();
        assert(!StageKit.hasShaderHook(shMat), 'Fresh material should not have shader hook');
        const hookOrder = [];
        StageKit.appendShaderHook(shMat, 'compat_a', () => { hookOrder.push('a'); });
        StageKit.appendShaderHook(shMat, 'compat_b', () => { hookOrder.push('b'); });
        StageKit.appendShaderHook(shMat, 'compat_a', () => { hookOrder.push('dup'); });
        assert(StageKit.hasShaderHook(shMat) && StageKit.hasShaderHook(shMat, 'compat_a'), 'hasShaderHook failed');
        assert(shMat.customProgramCacheKey() === 'stageblock:compat_a|stageblock:compat_b', 'shaderHook cache key mismatch');
        shMat.onBeforeCompile({ uniforms: {}, vertexShader: '', fragmentShader: '' }, {});
        assert(hookOrder.join(',') === 'a,b', 'shaderHook order/dedup failed: ' + hookOrder.join(','));
        shMat.dispose();
      }

      // Exercise v3.0 @stageblock/layout APIs: createSurfaceIndex, footprint:'corners', faceToward, distributeAlong
      {
        const slopePlane = new THREE.Mesh(
          new THREE.PlaneGeometry(20, 20, 4, 4),
          new THREE.MeshBasicMaterial(),
        );
        slopePlane.rotation.x = -Math.PI / 2 + 0.15;
        slopePlane.updateMatrixWorld(true);
        const surfIndex = createSurfaceIndex(slopePlane);
        assert(surfIndex.triangleCount > 0, 'createSurfaceIndex produced 0 triangles');
        const s0 = surfIndex.sampleDown(0, 0);
        assert(s0.hit && Number.isFinite(s0.y), 'createSurfaceIndex.sampleDown failed');

        const wideProp = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2), new THREE.MeshBasicMaterial());
        place(wideProp).on(slopePlane, { x: 0, z: 0, footprint: 'corners', surfaceIndex: surfIndex });
        const propBox = new THREE.Box3().setFromObject(wideProp);
        const lowestCornerY = Math.min(
          surfIndex.sampleDown(-1, -1).y,
          surfIndex.sampleDown(1, -1).y,
          surfIndex.sampleDown(-1, 1).y,
          surfIndex.sampleDown(1, 1).y,
        );
        assert(Math.abs(propBox.min.y - lowestCornerY) < 0.05, 'footprint corners grounding mismatch');

        const facing = new THREE.Object3D();
        facing.position.set(0, 0, 0);
        faceToward(facing, [10, 5, 0], { lockPitch: true });
        facing.updateMatrixWorld(true);
        const fwdDir = new THREE.Vector3(0, 0, 1).applyQuaternion(facing.quaternion);
        assert(fwdDir.x > 0.99 && Math.abs(fwdDir.y) < 1e-4, 'faceToward lockPitch failed');

        const pathCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-4, 0, 0),
          new THREE.Vector3(4, 0, 0),
        ]);
        const postTpl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.0, 0.2), new THREE.MeshBasicMaterial());
        const distGrp = distributeAlong(postTpl, pathCurve, {
          count: 5,
          surface: slopePlane,
          surfaceIndex: surfIndex,
          lateralOffset: 0.5,
          alternateSides: true,
        });
        assert(distGrp.children.length === 5, 'distributeAlong expected 5 children');
      }

      // Exercise v3.0 Probes createIrradianceGrid
      {
        const irrGrid = StageKit.createIrradianceGrid(mockStage, {
          bounds: { min: [-4, 0, -4], max: [4, 4, 4] },
          counts: [2, 2, 2],
          autoBake: false,
          customSampler: () => ({ up: '#d0e2ff', down: '#8c7a62' }),
        });
        irrGrid.bake();
        assert(irrGrid.baked && irrGrid.probeCount === 8, 'createIrradianceGrid bake failed');
        const irrS = irrGrid.sampleAt([0, 2, 0]);
        assert(irrS.weight > 0.99 && irrS.up.isColor && irrS.down.isColor, 'createIrradianceGrid sampleAt failed');
        irrGrid.update(new THREE.Vector3(0, 2, 0));
        irrGrid.dispose();
      }

      // Exercise v3.0 Lens SAT OBB helpers
      {
        const localUnit = new THREE.Box3(new THREE.Vector3(-1, 0, -0.2), new THREE.Vector3(1, 2, 0.2));
        const mA = new THREE.Matrix4().makeRotationY(Math.PI / 4);
        const mB = new THREE.Matrix4().makeTranslation(0.6, 0, 0.6).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 4));
        const obbA = StageKit.extractOrientedBox(localUnit, mA);
        const obbB = StageKit.extractOrientedBox(localUnit, mB);
        assert(obbA && obbB, 'extractOrientedBox returned null');
        assert(StageKit.computeObbOverlapDepth(obbA, obbA) > 0.35, 'OBB self-overlap expected > 0.35');
        assert(StageKit.computeObbOverlapDepth(obbA, obbB) === 0, 'Separated rotated OBBs should have 0 overlap');
      }

      // Exercise v3.0 Audio, Sequencer, World, Scene IR, Viewer (headless Node safe)
      {
        const audio = StageKit.createSoundscape({ camera: cam });
        audio.addAmbientPreset('forest', 0.4);
        audio.addWaterZone({ position: [0, 0, 0], radius: 6, kind: 'river' });
        audio.triggerFootstep('stone');
        audio.update(0.016);
        audio.dispose();

        const seqCam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
        const seq = StageKit.createCameraSequencer(
          { camera: seqCam },
          {
            keyframes: [
              { time: 0, position: [0, 2, 8], target: [0, 1, 0], fov: 40 },
              { time: 4, position: [8, 4, 0], target: [0, 1, 0], fov: 32 },
            ],
            duration: 4,
            loop: false,
            autoStart: false,
          },
        );
        const midSample = seq.seek(2);
        assert(Number.isFinite(midSample.position.x) && Math.abs(seqCam.fov - 36) < 0.5, 'sequencer seek failed');
        seq.dispose();

        const disposedChunks = [];
        const streamer = StageKit.createChunkStreamer({
          chunkSize: 32,
          viewRadius: 1,
          lodRadii: [0, 1],
          maxBuildsPerFrame: 4,
          createChunk: (ctx) => ({ key: ctx.key, lod: ctx.lod }),
          disposeChunk: (c) => disposedChunks.push(c.key),
        });
        streamer.streamAll(0, 0);
        assert(streamer.getStats().activeChunks === 9, 'chunkStreamer expected 9 active chunks');
        assert(streamer.getChunk(0, 0)?.lod === 0, 'center chunk should be LOD 0');
        streamer.dispose();
        assert(disposedChunks.length === 9, 'chunkStreamer dispose failed');

        const expCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
        const explorer = StageKit.createExplorerController(
          { camera: expCam },
          { sampleHeight: () => 2.0, waterLevel: 0, mode: 'walk', attachInput: false },
        );
        explorer.teleport(3, 4);
        explorer.update(0.05);
        assert(explorer.state.position.y >= 3.5, 'explorer walk grounding failed');
        explorer.dispose();

        const built = await StageKit.buildSceneFromSpec({
          version: 1,
          name: 'compat-scene',
          entities: [
            { name: 'hero_box', kind: 'box', params: { size: [2, 2, 2] }, placement: { groundY: 0 } },
          ],
          camera: { position: [0, 3, 8], target: [0, 1, 0], fov: 40 },
        });
        assert(built.entities.has('hero_box'), 'buildSceneFromSpec missing entity');
        const patchRes = StageKit.applyScenePatch(built, {
          entities: { hero_box: { position: [1, 1, 0] } },
        });
        assert(patchRes.applied.length > 0, 'applyScenePatch failed');
        const serialized = StageKit.serializeSceneSpec(built);
        assert(serialized.version === 1 && serialized.entities.length === 1, 'serializeSceneSpec failed');
        built.dispose();

        assert(StageKit.defineStageblockViewer() === false, 'defineStageblockViewer should return false in Node');
      }

      ${hasWebGpu ? `
      // Verify v1.0 + v3.0 webgpu.ts & three/webgpu + three/tsl compatibility
      const WebGpuKit = await import('./dist/stageblock/webgpu.js');
      for (const sym of [
        'isWebGpuBrowserApiAvailable',
        'detectWebGpuCapability',
        'createTslPbrMaterial',
        'createTslPostProcessing',
        'adaptStageHandleToWebGpu',
        'createWebGpuStage',
        'createForwardStage',
        'attachWebGpuDirectorApi',
      ]) {
        assert(typeof WebGpuKit[sym] === 'function', 'Missing webgpu.ts export: ' + sym);
      }
      assert(WebGpuKit.isWebGpuBrowserApiAvailable() === false, 'Expected false in Node');
      assert(
        WebGpuKit.isWebGpuBrowserApiAvailable({ gpu: { requestAdapter: async () => ({}) } }) === true,
        'Expected true with mock gpu',
      );
      const capMissing = await WebGpuKit.detectWebGpuCapability();
      assert(capMissing.supported === false, 'Expected supported=false in Node');
      const capMock = await WebGpuKit.detectWebGpuCapability({
        navigator: { gpu: { requestAdapter: async () => ({ info: { vendor: 'CompatGPU' } }) } },
      });
      assert(capMock.supported === true && capMock.adapterInfo?.vendor === 'CompatGPU', 'Mock adapter check failed');

      const tslStd = await WebGpuKit.createTslPbrMaterial({
        color: '#b8b0a0',
        slopeTint: '#557744',
        weatheringStrength: 0.55,
        triplanar: { scale: 0.5 },
        heightBand: { level: 0, height: 1.0 },
        macroVariation: { scale: 0.14, strength: 0.18 },
        groundContactAo: { groundY: 0 },
        edgeWear: { strength: 0.18 },
        rainStreaks: { strength: 0.2 },
        sunBleach: { strength: 0.16 },
        aerialMist: { color: '#c8d8e8', density: 0.008 },
      });
      assert(tslStd.material && tslStd.material.isMeshStandardNodeMaterial, 'Expected MeshStandardNodeMaterial');
      assert(tslStd.features && tslStd.features.length === 9, 'Expected 9 TSL weathering features');
      tslStd.setSlopeTint('#336688');
      tslStd.setWeatheringStrength(0.8);
      tslStd.setAerialMist?.({ density: 0.015 });
      tslStd.dispose();

      const tslPhys = await WebGpuKit.createTslPbrMaterial({ physical: true, clearcoat: 0.5 });
      assert(tslPhys.material && tslPhys.material.isMeshPhysicalNodeMaterial, 'Expected MeshPhysicalNodeMaterial');
      tslPhys.dispose();

      const tslFoliage = await WebGpuKit.createTslThinFoliageMaterial({ mode: 'leaf', transmit: 0.36, wrap: 0.4 });
      assert(tslFoliage.material && tslFoliage.mode === 'leaf', 'Expected TSL thin foliage material');
      tslFoliage.dispose();

      const tslGround = await WebGpuKit.createTslSunlitGroundMaterial({ specularScale: 0.32, sunLift: 0.22 });
      assert(tslGround.material, 'Expected TSL sunlit ground material');
      tslGround.dispose();

      const tslPost = await WebGpuKit.createTslPostProcessing(
        { render() {}, dispose() {} },
        new THREE.Scene(),
        new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100),
        {
          bloom: { strength: 0.35, radius: 0.4, threshold: 0.85 },
          exposure: 1.1,
          vignette: 0.2,
          grading: { contrast: 1.05, saturation: 1.1, temperature: 0.1 },
        },
      );
      assert(tslPost && tslPost.stages.includes('pass'), 'createTslPostProcessing failed');
      tslPost.setExposure(1.2);
      tslPost.setVignette(0.3);
      tslPost.setBloomStrength(0.5);
      tslPost.dispose();

      let webgpuStrictRejected = false;
      try {
        await WebGpuKit.createWebGpuStage({ fallbackToWebGL: false });
      } catch (err) {
        webgpuStrictRejected = String(err.message || err).includes('WebGPU unavailable');
      }
      assert(webgpuStrictRejected, 'createWebGpuStage({ fallbackToWebGL: false }) should reject without WebGPU');

      const mockWebGLStage = {
        renderer: { domElement: undefined },
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 200),
        composer: {},
        gtaoPass: null,
        dofPass: null,
        lutPass: null,
        opticalPass: null,
        gltfLoader: {},
        ktx2Loader: {},
        stats: {
          drawCalls: 1, triangles: 12, passes: 1, geometries: 1, textures: 0, programs: 1,
          rafFrameMs: 16.6, cpuRenderMs: 1, avgFps: 60, p5Fps: 60,
        },
        setGtaoEnabled() {}, setDofEnabled() {}, setDofFocus() {}, setDofOptions() {},
        setLut() {}, setLutIntensity() {},
        renderHero() {}, renderFrame() {}, onTick() { return () => {}; },
        setRenderOverride() {}, setCameraOverride() {}, start() {}, pause() {}, dispose() {},
      };
      mockWebGLStage.camera.position.set(0, 4, 10);
      mockWebGLStage.camera.lookAt(0, 0, 0);
      const fwd = await WebGpuKit.createForwardStage({
        locationSearch: '?renderer=webgpu',
        createWebGLStage: () => mockWebGLStage,
      });
      assert(fwd.backend === 'webgl2' && fwd.stage.backend === 'webgl2', 'Expected WebGL2 fallback stage');
      const mockWin = {};
      const detachDir = WebGpuKit.attachWebGpuDirectorApi(fwd.stage, { window: mockWin });
      assert(typeof mockWin.__stageblock?.audit === 'function', 'Director API audit missing');
      const dirAudit = mockWin.__stageblock.audit();
      assert(dirAudit && typeof dirAudit.pass === 'boolean', 'Director audit invalid');
      detachDir();
      fwd.stage.dispose();
      ` : ''}

      ${hasTiles ? `
      // Verify v1.0 + v3.0 tiles.ts runtime compatibility (including OSM roof synthesis winding)
      const TilesKit = await import('./dist/stageblock/tiles.js');
      for (const sym of [
        'latLonToLocalMeters',
        'decodeTerrariumPixel',
        'parseOsmBuildingHeight',
        'parseOverpassGeoContext',
        'buildGeoTerrainGeometry',
        'buildBuildingGeometry',
        'createGeoContext',
        'loadGeoContext',
      ]) {
        assert(typeof TilesKit[sym] === 'function', 'Missing tiles.ts export: ' + sym);
      }
      assert(Math.abs(TilesKit.decodeTerrariumPixel(128, 0, 0) - 0) < 1e-3, 'Terrarium sea level decode mismatch');
      assert(TilesKit.parseOsmBuildingHeight({ height: '15 m' }) === 15, 'OSM height parse mismatch');
      const demSample = {
        provider: 'flat',
        gridSize: 5,
        extentMeters: 100,
        minElevationMeters: 0,
        maxElevationMeters: 0,
        originElevationMeters: 0,
        heightsMeters: new Array(25).fill(0),
      };
      const terrainGeo = TilesKit.buildGeoTerrainGeometry(demSample);
      assertPositiveWinding(terrainGeo, 'tiles_dem_terrain');
      terrainGeo.dispose();
      const bldgGeo = TilesKit.buildBuildingGeometry([[-4, -4], [4, -4], [4, 4], [-4, 4]], 10, 0, 0);
      assertPositiveWinding(bldgGeo, 'tiles_building');
      bldgGeo.dispose();
      for (const roofShape of ['gabled', 'hipped', 'pyramidal']) {
        const roofGeo = TilesKit.buildBuildingGeometry(
          [[-5, -3], [5, -3], [5, 3], [-5, 3]],
          10,
          0,
          0,
          { roofShape, roofHeightMeters: 2.8 },
        );
        assertPositiveWinding(roofGeo, 'tiles_building_' + roofShape);
        roofGeo.dispose();
      }
      const geoHandle = TilesKit.createGeoContext({
        version: 1,
        id: 'compat-geo',
        origin: { lat: 37.774, lon: -122.419, radiusMeters: 50, elevationMeters: 0 },
        activeProvider: 'osm',
        fallbackUsed: false,
        dem: demSample,
        buildings: [{
          id: 'b1',
          footprint: [[-3, -3], [3, -3], [3, 3], [-3, 3]],
          centroid: [0, 0],
          heightMeters: 8,
          minHeightMeters: 0,
          roofShape: 'gabled',
        }],
        roads: [{ id: 'r1', highway: 'residential', points: [[-20, 0], [20, 0]], widthMeters: 4 }],
        water: [],
      }, { buildingStyle: 'procedural-facade', roadCurbs: true });
      assertValidObject(geoHandle.terrainMesh, 'tiles_ctx_terrain', false);
      assert(geoHandle.buildingsGroup.children.length === 1, 'Expected 1 building mesh');
      geoHandle.dispose();
      ` : ''}
      console.log('RUNTIME_OK');
    `;
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--input-type=module', '-e', runtimeScript],
      { cwd: tmpDir },
    );
    if (!stdout.includes('RUNTIME_OK')) {
      throw new Error(`Unexpected runtime output: ${stdout}`);
    }

    console.log(`[three-compat] PASS (${label}: three@${resolvedVer})`);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const mode = process.argv[2] ?? 'both';
  const packDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-layout-pack-'));
  try {
    const layoutTgz = await packLayoutTarball(packDir);
    if (mode === 'pinned' || mode === 'both') {
      await verifyTarget('pinned', '0.174.0', '0.174.0', layoutTgz);
    }
    if (mode === 'latest' || mode === 'both') {
      await verifyTarget('latest', 'latest', 'latest', layoutTgz);
    }
  } finally {
    await fs.rm(packDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[three-compat] FAILED:', err.stderr || err.stdout || err);
  process.exitCode = 1;
});
