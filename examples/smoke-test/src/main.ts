import * as THREE from 'three';
import {
  createStage,
  createCoupledRig,
  createPhysicalSky,
  createInteriorPortalController,
  createWater,
  createMaterialRecipe,
  loadVolumetricFoliage,
  attachDirectorLens,
  loadPbrMaterial,
  loadModel,
  loadSplat,
  resolveHdriUrl,
} from './stageblock/index';
import {
  place,
  span,
  embed,
  scatter,
  fitShadowFrustum,
  createObstacleSafeOrbit,
  setStageblockMeta,
} from '@stageblock/layout';

const params = new URLSearchParams(window.location.search);
const presetParam = params.get('preset');
const presetMode: 'golden' | 'nocturnal' | 'gallery' | 'monument' | 'portal' | 'splat' | 'candy' =
  presetParam === 'nocturnal'
    ? 'nocturnal'
    : presetParam === 'gallery'
      ? 'gallery'
      : presetParam === 'monument'
        ? 'monument'
        : presetParam === 'portal'
          ? 'portal'
          : presetParam === 'splat'
            ? 'splat'
            : presetParam === 'candy'
              ? 'candy'
              : 'golden';

const rawMaxDrawCalls = params.get('maxDrawCalls');
const customMaxDrawCalls =
  rawMaxDrawCalls !== null && Number.isFinite(Number(rawMaxDrawCalls))
    ? Number(rawMaxDrawCalls)
    : undefined;

const container = document.getElementById('app') ?? document.body;

const STONE_MANIFEST = '/assets/rustic_stone_wall_02/rustic_stone_wall_02.manifest.json';
const HDRI_MANIFEST = '/assets/belfast_sunset_puresky.manifest.json';
const BOULDER_MANIFEST = '/assets/boulder_01.manifest.json';
const SPLAT_MANIFEST = '/assets/patina_sculpture.manifest.json';

async function runGoldenHourPreset(): Promise<void> {
  // =========================================================================
  // PRESET A (DEFAULT): GOLDEN-HOUR + OPEN-SEA ISLAND PORTAL
  // =========================================================================
  const stage = createStage({
    container,
    fov: 44,
    near: 0.15,
    far: 260,
    exposure: 1.0,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.15,
    bloomStrength: 0.22,
    shadows: true,
  });

  // Load HDRI URL, PBR materials, and boulder model straight from Stageblock manifests
  const [{ url: hdriUrl }, stoneLoaded, terrainLoaded, boulderLoaded] = await Promise.all([
    resolveHdriUrl(HDRI_MANIFEST),
    loadPbrMaterial(STONE_MANIFEST, {
      aoMapIntensity: 0.85,
      weathering: {
        triplanar: { scale: 0.45 },
        heightBand: { level: 0, height: 0.65, tint: '#1f2326', roughness: 0.16 },
        slopeBlend: { topColor: '#5c6648', topRoughness: 0.88, threshold: 0.68 },
        macroVariation: { scale: 0.25, strength: 0.14 },
      },
    }),
    loadPbrMaterial(STONE_MANIFEST, {
      color: '#968d7f',
      weathering: {
        triplanar: { scale: 0.28 },
        heightBand: { level: 0, height: 0.5, tint: '#1d2428', roughness: 0.22 },
        slopeBlend: { topColor: '#4c5b3b', topRoughness: 0.9, threshold: 0.7 },
        macroVariation: { scale: 0.14, strength: 0.16 },
      },
    }),
    loadModel(BOULDER_MANIFEST, {
      gltfLoader: stage.gltfLoader,
      name: 'boulder_west_shore',
      role: 'prop',
    }),
  ]);

  const stoneMat = stoneLoaded.material;
  const terrainMat = terrainLoaded.material;

  // Upgraded v0.4.0 golden-hour procedural sky gradient + real HDRI IBL (hdriBackground: false)
  const rig = createCoupledRig(stage, {
    preset: 'golden-hour',
    hdriUrl,
    hdriBackground: false,
  });
  await rig.ready;

  // Sun-aligned volumetric shaft with optional v0.4.0 elevationOffsetDeg
  rig.addVolumetricShaft({
    origin: [0, 8.5, 0],
    length: 10,
    topRadius: 0.8,
    bottomRadius: 2.2,
    opacity: 0.24,
    elevationOffsetDeg: 14,
  });

  // Sculpted sloped island terrain: y from -2.0m submerged seabed to +3.5m hill flanking the portal
  const islandGeo = new THREE.PlaneGeometry(80, 80, 96, 96);
  islandGeo.rotateX(-Math.PI / 2);
  const posAttr = islandGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const rSq = x * x + z * z;
    const islandMound = 2.95 * Math.exp(-((x - 0.5) * (x - 0.5) + (z + 0.5) * (z + 0.5)) / 78);
    const backHill = 4.45 * Math.exp(-((x - 5.5) * (x - 5.5) + (z + 9.2) * (z + 9.2)) / 42);
    const coveDip = 0.65 * Math.exp(-((x + 6.5) * (x + 6.5) + (z - 2.0) * (z - 2.0)) / 28);
    const undulation = 0.16 * Math.sin(x * 0.24) * Math.cos(z * 0.21) * Math.exp(-rSq / 360);
    const y = THREE.MathUtils.clamp(-2.0 + islandMound + backHill - coveDip + undulation, -2.0, 3.5);
    posAttr.setY(i, y);
  }
  islandGeo.computeVertexNormals();
  const islandTerrain = new THREE.Mesh(islandGeo, terrainMat);
  islandTerrain.name = 'island_terrain';
  islandTerrain.receiveShadow = true;
  setStageblockMeta(islandTerrain, { role: 'terrain' });
  stage.scene.add(islandTerrain);
  islandTerrain.updateMatrixWorld(true);

  const water = createWater({
    mode: 'open-sea',
    terrain: islandTerrain,
    waterLevel: 0,
    size: [140, 140],
    shoreFoam: true,
    foamDepth: 1.1,
    sunDirection: rig.sunDirection,
    sunColor: '#ffba6e',
    skyHorizonColor: '#f29b54',
    skyTopColor: '#1a3868',
  });
  water.mesh.name = 'open_sea_water';
  setStageblockMeta(water.mesh, { role: 'water' });
  stage.scene.add(water.mesh);
  stage.onTick((dt, elapsed) => water.update(dt, elapsed));

  const heroRoot = new THREE.Group();
  heroRoot.name = 'hero_portal';
  stage.scene.add(heroRoot);

  const makeStoneBox = (
    name: string,
    w: number,
    h: number,
    d: number,
    parent: THREE.Object3D = heroRoot,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stoneMat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const plinth = makeStoneBox('hero_plinth', 5.8, 1.25, 4.2);
  embed(plinth).into(islandTerrain, { x: 0, z: 0, depth: 0.42, role: 'hero' });

  const pierLeft = makeStoneBox('pier_left', 0.78, 2.85, 0.78);
  place(pierLeft).on(plinth, { x: -1.75, z: -0.25, role: 'hero' });

  const pierRight = makeStoneBox('pier_right', 0.78, 2.85, 0.78);
  place(pierRight).on(plinth, { x: 1.75, z: -0.25, role: 'hero' });

  const capLeft = makeStoneBox('cap_left', 0.96, 0.44, 0.96);
  place(capLeft).on(pierLeft, { x: -1.75, z: -0.25, role: 'support' });

  const capRight = makeStoneBox('cap_right', 0.96, 0.44, 0.96);
  place(capRight).on(pierRight, { x: 1.75, z: -0.25, role: 'support' });

  const lintelEaveGroup = new THREE.Group();
  lintelEaveGroup.name = 'portal_lintel_eave';
  heroRoot.add(lintelEaveGroup);

  const lintelBeam = makeStoneBox('spanned_lintel', 1.0, 0.48, 0.94, lintelEaveGroup);
  span(lintelBeam).between(capLeft, capRight, {
    axis: 'x',
    scaleToFit: true,
    pad: 0.56,
    role: 'support',
  });

  const eaveSlab = makeStoneBox('overhanging_eave', 5.4, 0.28, 2.35, lintelEaveGroup);
  place(eaveSlab).on(lintelBeam, { x: 0, z: 0.15, role: 'support' });

  const altar = makeStoneBox('center_altar', 1.22, 0.66, 0.84);
  place(altar).on(plinth, { x: 0, z: 0.05, role: 'hero' });

  plinth.updateMatrixWorld(true);
  const plinthTopY = new THREE.Box3().setFromObject(plinth).max.y;

  const benchGroup = new THREE.Group();
  benchGroup.name = 'stone_benches';
  setStageblockMeta(benchGroup, {
    role: 'prop',
    relation: { kind: 'groundedOn', targetName: plinth.name },
  });
  heroRoot.add(benchGroup);

  const benchCenters: Array<[number, number]> = [
    [-1.75, 1.32],
    [1.75, 1.32],
  ];
  const footHeight = 0.38;
  const seatHeight = 0.12;

  const benchSeatsInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1.36, seatHeight, 0.46),
    stoneMat,
    benchCenters.length,
  );
  benchSeatsInst.name = 'bench_seats_inst';
  benchSeatsInst.castShadow = true;
  benchSeatsInst.receiveShadow = true;

  const benchFeetInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.22, footHeight, 0.38),
    stoneMat,
    benchCenters.length * 2,
  );
  benchFeetInst.name = 'bench_feet_inst';
  benchFeetInst.castShadow = true;
  benchFeetInst.receiveShadow = true;

  const instMatrix = new THREE.Matrix4();
  benchCenters.forEach(([bx, bz], i) => {
    instMatrix.makeTranslation(bx, plinthTopY + footHeight + seatHeight * 0.5, bz);
    benchSeatsInst.setMatrixAt(i, instMatrix);

    instMatrix.makeTranslation(bx - 0.46, plinthTopY + footHeight * 0.5, bz);
    benchFeetInst.setMatrixAt(i * 2, instMatrix);

    instMatrix.makeTranslation(bx + 0.46, plinthTopY + footHeight * 0.5, bz);
    benchFeetInst.setMatrixAt(i * 2 + 1, instMatrix);
  });
  benchSeatsInst.instanceMatrix.needsUpdate = true;
  benchFeetInst.instanceMatrix.needsUpdate = true;
  benchGroup.add(benchSeatsInst, benchFeetInst);

  const boulderA = boulderLoaded.object;
  stage.scene.add(boulderA);
  embed(boulderA).into(islandTerrain, {
    x: -4.4,
    z: 4.5,
    depth: 0.35,
    alignNormal: 0.35,
    role: 'prop',
  });

  const boulderB = boulderA.clone(true);
  boulderB.name = 'boulder_east_shore';
  boulderB.scale.setScalar(0.82);
  boulderB.rotation.y = 1.9;
  stage.scene.add(boulderB);
  embed(boulderB).into(islandTerrain, {
    x: 3.8,
    z: -5.4,
    depth: 0.35,
    alignNormal: 0.35,
    role: 'prop',
  });

  const cobbleGeo = new THREE.DodecahedronGeometry(0.24, 1);
  cobbleGeo.scale(1.15, 0.62, 0.95);
  const cobbleTemplate = new THREE.Mesh(cobbleGeo, stoneMat);
  const cobbles = scatter(
    cobbleTemplate,
    { minX: -16, maxX: 16, minZ: -16, maxZ: 16 },
    {
      count: 40,
      minSpacing: 1.55,
      seed: 2026,
      surface: islandTerrain,
      heightRange: [0.15, 3.0],
      maxSlopeDeg: 28,
      avoid: [heroRoot, boulderA, boulderB],
      avoidPadding: 0.85,
      scaleRange: [0.7, 1.45],
      yawJitter: true,
      alignNormal: 0.45,
      sink: 0.08,
      role: 'prop',
      name: 'island_cobbles',
    },
  );
  stage.scene.add(cobbles);

  stage.camera.position.set(-12.6, 2.75, -6.4);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: -0.6, y: 3.15, z: -0.8 },
    fov: 44,
    minFloorY: 0.65,
    minDistance: 5.0,
    maxDistance: 30,
    colliders: [plinth, pierLeft, pierRight, boulderA, boulderB],
    clearance: 0.45,
  });
  stage.onTick(() => orbit.update());

  fitShadowFrustum(rig.sunLight, [heroRoot, boulderA, boulderB], { padding: 3.0, texelSnap: true });

  attachDirectorLens(stage, {
    heroRoot,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

async function runNocturnalPreset(): Promise<void> {
  // =========================================================================
  // PRESET B: NOCTURNAL / MULTI-PUDDLE + INTERIOR SECTION CHAMBER
  // =========================================================================
  const stage = createStage({
    container,
    fov: 42,
    near: 0.15,
    far: 160,
    exposure: 1.0,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.05,
    bloomStrength: 0.28,
    shadows: true,
  });

  const rig = createCoupledRig(stage, {
    preset: 'nocturnal-neon',
    hemiIntensity: 0.22,
  });

  const wetStoneLoaded = await loadPbrMaterial(STONE_MANIFEST, {
    color: '#9aa4b0',
    normalScale: 1.05,
    aoMapIntensity: 0.9,
    weathering: {
      triplanar: { scale: 0.55 },
      heightBand: { level: 0, height: 0.5, tint: '#161b22', roughness: 0.14 },
      specularAA: true,
      macroVariation: { scale: 0.22, strength: 0.14 },
    },
  });
  const wetStoneMat = wetStoneLoaded.material;

  const chamberGroup = new THREE.Group();
  chamberGroup.name = 'brutalist_chamber';
  stage.scene.add(chamberGroup);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.3, 11.2), wetStoneMat);
  floor.name = 'chamber_floor';
  floor.position.set(0, -0.15, 0);
  floor.receiveShadow = true;
  setStageblockMeta(floor, { role: 'terrain' });
  chamberGroup.add(floor);

  const makeChamberSlab = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wetStoneMat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    setStageblockMeta(mesh, {
      role: 'support',
      relation: { kind: 'groundedOn', targetName: floor.name },
    });
    chamberGroup.add(mesh);
    return mesh;
  };

  const wallNorth = makeChamberSlab('wall_north', 11.2, 4.2, 0.4, 0, 2.1, -5.4);
  const wallSouth = makeChamberSlab('wall_south', 11.2, 4.2, 0.4, 0, 2.1, 5.4);
  const wallWest = makeChamberSlab('wall_west', 0.4, 4.2, 10.4, -5.4, 2.1, 0);
  const wallEast = makeChamberSlab('wall_east', 0.4, 4.2, 10.4, 5.4, 2.1, 0);

  const makeRoofSlab = (name: string, w: number, h: number, d: number, x: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wetStoneMat);
    mesh.name = name;
    mesh.position.set(x, 4.2 + h * 0.5, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    setStageblockMeta(mesh, {
      role: 'support',
      allowFloat: true,
      relation: { kind: 'alignedTo', targetName: wallNorth.name, side: 'top' },
    });
    chamberGroup.add(mesh);
    return mesh;
  };

  makeRoofSlab('roof_north', 11.2, 0.35, 3.8, 0, -3.7);
  makeRoofSlab('roof_south', 11.2, 0.35, 3.8, 0, 3.7);
  makeRoofSlab('roof_west', 3.8, 0.35, 3.6, -3.7, 0);
  makeRoofSlab('roof_east', 3.8, 0.35, 3.6, 3.7, 0);

  const pilasterNW = makeChamberSlab('pilaster_nw', 0.55, 4.2, 0.55, -3.6, 2.1, -4.92);
  const pilasterNE = makeChamberSlab('pilaster_ne', 0.55, 4.2, 0.55, 3.6, 2.1, -4.92);
  const pilasterSW = makeChamberSlab('pilaster_sw', 0.55, 4.2, 0.55, -4.92, 2.1, -1.8);
  setStageblockMeta(pilasterNW, { role: 'support', allowOverlap: true });
  setStageblockMeta(pilasterNE, { role: 'support', allowOverlap: true });
  setStageblockMeta(pilasterSW, { role: 'support', allowOverlap: true });

  const heroRoot = new THREE.Group();
  heroRoot.name = 'nocturnal_shrine';
  stage.scene.add(heroRoot);

  const shrinePlinth = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.42, 2.1), wetStoneMat);
  shrinePlinth.name = 'shrine_plinth';
  shrinePlinth.castShadow = true;
  shrinePlinth.receiveShadow = true;
  heroRoot.add(shrinePlinth);
  place(shrinePlinth).on(floor, { x: -1.1, z: -1.35, role: 'hero' });

  const shrineColumn = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.35, 0.66), wetStoneMat);
  shrineColumn.name = 'shrine_pedestal';
  shrineColumn.castShadow = true;
  shrineColumn.receiveShadow = true;
  heroRoot.add(shrineColumn);
  place(shrineColumn).on(shrinePlinth, { x: -1.1, z: -1.35, role: 'hero' });

  const lanternMat = new THREE.MeshStandardMaterial({
    color: '#ff7a29',
    emissive: new THREE.Color('#ff5a0a'),
    emissiveIntensity: 1.8,
    roughness: 0.28,
    metalness: 0.05,
  });
  const lanternCore = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.46), lanternMat);
  lanternCore.name = 'amber_lantern_core';
  heroRoot.add(lanternCore);
  place(lanternCore).on(shrineColumn, { x: -1.1, z: -1.35, role: 'hero' });

  const lanternCap = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.76), wetStoneMat);
  lanternCap.name = 'amber_lantern_cap';
  lanternCap.castShadow = true;
  lanternCap.receiveShadow = true;
  heroRoot.add(lanternCap);
  place(lanternCap).on(lanternCore, { x: -1.1, z: -1.35, role: 'support' });

  const lanternPos = new THREE.Vector3();
  lanternCore.getWorldPosition(lanternPos);
  const warmLanternLight = new THREE.PointLight('#ff8b3d', 22, 16, 1.75);
  warmLanternLight.position.set(lanternPos.x + 0.15, lanternPos.y + 0.15, lanternPos.z + 0.15);
  warmLanternLight.castShadow = true;
  warmLanternLight.shadow.mapSize.set(1024, 1024);
  warmLanternLight.shadow.bias = -0.001;
  warmLanternLight.shadow.normalBias = 0.025;
  stage.scene.add(warmLanternLight);

  const cyanStripMat = new THREE.MeshStandardMaterial({
    color: '#4de3ff',
    emissive: new THREE.Color('#19b8ff'),
    emissiveIntensity: 1.65,
    roughness: 0.2,
    metalness: 0.1,
  });
  const cyanStrip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.16), cyanStripMat);
  cyanStrip.name = 'cyan_rim_bar';
  cyanStrip.position.set(-5.12, 1.8, -1.35);
  setStageblockMeta(cyanStrip, {
    role: 'prop',
    allowFloat: true,
    allowOverlap: true,
    relation: { kind: 'alignedTo', targetName: wallWest.name, side: 'right' },
  });
  chamberGroup.add(cyanStrip);

  const cyanRimLight = new THREE.PointLight('#38cfff', 11, 14, 1.8);
  cyanRimLight.position.set(-4.3, 2.2, -1.35);
  stage.scene.add(cyanRimLight);

  const skylightFill = new THREE.SpotLight('#8eb8ff', 10, 14, Math.PI * 0.34, 0.65, 1.6);
  skylightFill.position.set(0.6, 5.2, 0.4);
  skylightFill.target.position.set(0.4, 0, 0.2);
  stage.scene.add(skylightFill);
  stage.scene.add(skylightFill.target);

  const primaryPool = createWater({
    mode: 'reflective-pool',
    waterLevel: 0.02,
    size: [4.2, 3.6],
    reflectionScale: 0.5,
    deepColor: '#070b12',
    shallowColor: '#111a26',
    roughness: 0.06,
    waveSpeed: 0.35,
    waveScale: 1.2,
    caustics: false,
    shoreFoam: false,
    sunDirection: rig.sunDirection,
    sunColor: '#8cb4ff',
  });
  primaryPool.mesh.name = 'primary_reflective_puddle';
  primaryPool.mesh.position.set(0.7, 0.02, 1.0);
  setStageblockMeta(primaryPool.mesh, { role: 'water' });
  stage.scene.add(primaryPool.mesh);

  const secondaryPool = createWater({
    mode: 'reflective-pool',
    secondary: true,
    waterLevel: 0.022,
    size: [2.6, 2.2],
    deepColor: '#070b12',
    shallowColor: '#121c29',
    roughness: 0.07,
    waveSpeed: 0.32,
    waveScale: 1.35,
    caustics: false,
    shoreFoam: false,
    sunDirection: rig.sunDirection,
    sunColor: '#ff9044',
  });
  secondaryPool.mesh.name = 'secondary_reflective_puddle';
  secondaryPool.mesh.position.set(-2.9, 0.022, 1.55);
  setStageblockMeta(secondaryPool.mesh, { role: 'water' });
  stage.scene.add(secondaryPool.mesh);

  stage.onTick((dt, elapsed) => {
    primaryPool.update(dt, elapsed);
    secondaryPool.update(dt, elapsed);
  });

  stage.camera.position.set(3.55, 2.15, 4.15);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: -0.95, y: 1.15, z: -0.75 },
    fov: 42,
    minFloorY: 0.55,
    maxCeilingY: 4.2,
    minDistance: 2.8,
    maxDistance: 6.4,
    colliders: [wallNorth, wallSouth, wallWest, wallEast],
    clearance: 0.45,
  });
  stage.onTick(() => orbit.update());

  fitShadowFrustum(rig.sunLight, [chamberGroup, heroRoot], { padding: 2.0, texelSnap: true });

  attachDirectorLens(stage, {
    heroRoot,
    interiorSection: true,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

async function runGalleryPreset(): Promise<void> {
  // =========================================================================
  // PRESET C (v0.4.0): NEUTRAL GALLERY-MATTE WHITE-CUBE + CYLINDER BOUNDS
  // =========================================================================
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 120,
    exposure: 1.0,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.25,
    bloomStrength: 0.14,
    shadows: true,
  });

  // Neutral gallery-matte lighting with NO RectAreaLightUniformsLib required
  const rig = createCoupledRig(stage, {
    preset: 'gallery-matte',
    sunAzimuthDeg: 34,
    sunElevationDeg: 52,
  });

  const [plinthStoneLoaded, boulderLoaded] = await Promise.all([
    loadPbrMaterial(STONE_MANIFEST, {
      color: '#d8d4cc',
      aoMapIntensity: 0.65,
      weathering: {
        triplanar: { scale: 0.6 },
        macroVariation: { scale: 0.2, strength: 0.08 },
      },
    }),
    loadModel(BOULDER_MANIFEST, {
      gltfLoader: stage.gltfLoader,
      name: 'basalt_sculpture',
      role: 'hero',
    }),
  ]);

  const plasterMat = new THREE.MeshStandardMaterial({
    color: '#efeee9',
    roughness: 0.9,
    metalness: 0.0,
  });
  const oakFloorMat = new THREE.MeshStandardMaterial({
    color: '#c9b89c',
    roughness: 0.68,
    metalness: 0.0,
  });
  const darkBronzeMat = new THREE.MeshStandardMaterial({
    color: '#5a4630',
    roughness: 0.36,
    metalness: 0.85,
  });

  const roomGroup = new THREE.Group();
  roomGroup.name = 'gallery_room';
  stage.scene.add(roomGroup);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.25, 10.8), oakFloorMat);
  floor.name = 'gallery_floor';
  floor.position.set(0, -0.125, 0);
  floor.receiveShadow = true;
  setStageblockMeta(floor, { role: 'terrain' });
  roomGroup.add(floor);

  const makeWall = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    z: number,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), plasterMat);
    mesh.name = name;
    mesh.position.set(x, h * 0.5, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    setStageblockMeta(mesh, {
      role: 'support',
      relation: { kind: 'groundedOn', targetName: floor.name },
    });
    roomGroup.add(mesh);
    return mesh;
  };

  const ceilingY = 4.1;
  const wallNorth = makeWall('gallery_wall_north', 10.8, ceilingY, 0.35, 0, -5.225);
  const wallSouth = makeWall('gallery_wall_south', 10.8, ceilingY, 0.35, 0, 5.225);
  const wallWest = makeWall('gallery_wall_west', 0.35, ceilingY, 10.1, -5.225, 0);
  const wallEast = makeWall('gallery_wall_east', 0.35, ceilingY, 10.1, 5.225, 0);

  // Coffered overhead white soffit with central skylight opening + louvers so ceiling underside is prominently visible
  const makeCeiling = (name: string, w: number, h: number, d: number, x: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), plasterMat);
    mesh.name = name;
    mesh.position.set(x, ceilingY + h * 0.5, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    setStageblockMeta(mesh, {
      role: 'support',
      allowFloat: true,
      relation: { kind: 'alignedTo', targetName: wallNorth.name, side: 'top' },
    });
    roomGroup.add(mesh);
    return mesh;
  };

  makeCeiling('soffit_north', 10.8, 0.3, 3.4, 0, -3.7);
  makeCeiling('soffit_south', 10.8, 0.3, 3.4, 0, 3.7);
  makeCeiling('soffit_west', 3.4, 0.3, 4.0, -3.7, 0);
  makeCeiling('soffit_east', 3.4, 0.3, 4.0, 3.7, 0);

  // Skylight louvers casting crisp diagonal daylight bands onto the floor & north plaster wall
  for (let i = -2; i <= 2; i++) {
    const louver = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.24, 0.08), plasterMat);
    louver.name = `skylight_louver_${i + 2}`;
    louver.position.set(0, ceilingY + 0.14, i * 0.72);
    louver.castShadow = true;
    louver.receiveShadow = true;
    setStageblockMeta(louver, {
      role: 'support',
      allowFloat: true,
      allowOverlap: true,
    });
    roomGroup.add(louver);
  }

  // Hero circular stone dais (boundsShape: 'cylinder') + manifest-loaded sculpture + radially clear pedestal
  const heroRoot = new THREE.Group();
  heroRoot.name = 'gallery_centerpiece';
  stage.scene.add(heroRoot);

  const circularDais = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.75, 0.32, 48),
    plinthStoneLoaded.material,
  );
  circularDais.name = 'circular_stone_dais';
  circularDais.castShadow = true;
  circularDais.receiveShadow = true;
  heroRoot.add(circularDais);
  place(circularDais).on(floor, {
    x: 0,
    z: -0.6,
    role: 'support',
    boundsShape: 'cylinder',
  });

  const sculpture = boulderLoaded.object;
  sculpture.scale.setScalar(0.85);
  heroRoot.add(sculpture);
  place(sculpture).on(circularDais, {
    x: 0,
    z: -0.6,
    sink: 0.02,
    role: 'hero',
  });

  // Flanking bronze accent column placed inside the dais's square AABB corner (dx=1.45, dz=1.45 => r=2.05 > 1.75)
  // Proves v0.4.0 lens.ts cylindrical overlap check reports 0 false-positive overlaps!
  const accentColumn = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.15, 24), darkBronzeMat);
  accentColumn.name = 'flanking_bronze_stele';
  accentColumn.castShadow = true;
  accentColumn.receiveShadow = true;
  heroRoot.add(accentColumn);
  place(accentColumn).on(floor, {
    x: 1.48,
    z: -0.6 + 1.48,
    role: 'prop',
    boundsShape: 'cylinder',
  });

  const galleryBench = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.44, 0.56), oakFloorMat);
  galleryBench.name = 'gallery_bench';
  galleryBench.castShadow = true;
  galleryBench.receiveShadow = true;
  stage.scene.add(galleryBench);
  place(galleryBench).on(floor, { x: -2.4, z: 1.6, role: 'prop' });

  // View angled slightly upward so the white overhead skylight coffer soffit is prominently visible
  stage.camera.position.set(2.9, 1.55, 3.9);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0.0, y: 1.75, z: -0.6 },
    fov: 38,
    minFloorY: 0.45,
    maxCeilingY: ceilingY,
    minPolarAngle: 0.25,
    minDistance: 2.2,
    maxDistance: 6.2,
    colliders: [wallNorth, wallSouth, wallWest, wallEast],
    clearance: 0.45,
  });
  stage.onTick(() => orbit.update());

  fitShadowFrustum(rig.sunLight, [roomGroup, heroRoot, galleryBench], { padding: 1.5, texelSnap: true });

  attachDirectorLens(stage, {
    heroRoot,
    interiorSection: true,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

/**
 * Helper building a single-draw-call cruciform multi-basin water plane in local XY
 * (`+Z` normal for Reflector) with an accurate `aEdgeDist` vertex attribute (meters to nearest stone coping).
 */
function buildCruciformPoolGeometry(
  mainLen: number,
  mainW: number,
  crossLen: number,
  crossW: number,
): THREE.BufferGeometry {
  const segsX = 24;
  const segsY = 40;
  const parts: Array<{ cx: number; cy: number; w: number; h: number }> = [
    { cx: 0, cy: 0, w: mainW, h: mainLen },
    { cx: -crossLen * 0.25 - mainW * 0.25, cy: 0, w: (crossLen - mainW) * 0.5, h: crossW },
    { cx: crossLen * 0.25 + mainW * 0.25, cy: 0, w: (crossLen - mainW) * 0.5, h: crossW },
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const edgeDists: number[] = [];
  const indices: number[] = [];
  let vBase = 0;

  for (const p of parts) {
    const nx = p.w > p.h ? segsY : segsX;
    const ny = p.h > p.w ? segsY : segsX;
    for (let iy = 0; iy <= ny; iy++) {
      const fy = iy / ny;
      const ly = p.cy - p.h * 0.5 + fy * p.h;
      for (let ix = 0; ix <= nx; ix++) {
        const fx = ix / nx;
        const lx = p.cx - p.w * 0.5 + fx * p.w;
        positions.push(lx, ly, 0);
        normals.push(0, 0, 1);
        uvs.push(fx, fy);

        // Distance to nearest coping edge of the cruciform union
        const dMain = Math.min(mainW * 0.5 - Math.abs(lx), mainLen * 0.5 - Math.abs(ly));
        const dCross = Math.min(crossLen * 0.5 - Math.abs(lx), crossW * 0.5 - Math.abs(ly));
        edgeDists.push(Math.max(0, Math.max(dMain, dCross)));
      }
    }
    const stride = nx + 1;
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = vBase + iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    vBase += (nx + 1) * (ny + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aEdgeDist', new THREE.Float32BufferAttribute(edgeDists, 1));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

async function runMonumentPreset(): Promise<void> {
  // =========================================================================
  // PRESET D (v0.5.0): LONG-RANGE ARCHITECTURAL MONUMENT + PHYSICAL SKY +
  // CRUCIFORM MULTI-BASIN WATER + VOLUMETRIC FOLIAGE + FAR WEATHERING + OPTICAL
  // =========================================================================
  const timeParam = Number(params.get('time') ?? '0.72');
  const initialTime = Number.isFinite(timeParam) ? THREE.MathUtils.clamp(timeParam, 0, 1) : 0.72;

  const stage = createStage({
    container,
    fov: 38,
    near: 0.25,
    far: 550,
    exposure: 1.0,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.2,
    bloomStrength: 0.2,
    optical: { grain: 0.022, vignette: 0.22, chroma: 0.0014 },
    shadows: true,
  });

  const sky = createPhysicalSky(stage, {
    time: initialTime,
    envIntensity: 0.85,
    mistStartDist: 100,
    mistEndDist: 250,
    mistMaxOpacity: 0.45,
    mistHeightFalloff: 32,
  });

  const [sandstoneLoaded, courtyardLoaded] = await Promise.all([
    loadPbrMaterial(STONE_MANIFEST, {
      color: '#e5d4c0',
      aoMapIntensity: 0.85,
      weathering: {
        triplanar: { scale: 0.35 },
        farWeathering: {
          scale: 0.08,
          strength: 0.24,
          warmTint: '#d6be9c',
          coolTint: '#8f9cac',
          normalFloor: 0.32,
        },
        cavityAo: { undersideStrength: 0.44 },
      },
    }),
    loadPbrMaterial(STONE_MANIFEST, {
      color: '#a89f92',
      weathering: {
        triplanar: { scale: 0.28 },
        farWeathering: { scale: 0.06, strength: 0.18, normalFloor: 0.28 },
      },
    }),
  ]);

  sky.applyAerialMist(sandstoneLoaded.material);
  sky.applyAerialMist(courtyardLoaded.material);

  const ground = new THREE.Mesh(
    new THREE.BoxGeometry(240, 0.4, 260),
    courtyardLoaded.material,
  );
  ground.name = 'monument_plaza_ground';
  ground.position.set(0, -0.2, 20);
  ground.receiveShadow = true;
  setStageblockMeta(ground, { role: 'terrain' });
  stage.scene.add(ground);

  // Monument centerpiece at z = -45 (viewed across a 95m reflecting-pool sightline)
  const heroRoot = new THREE.Group();
  heroRoot.name = 'grand_monument';
  stage.scene.add(heroRoot);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(34, 3.2, 34), sandstoneLoaded.material);
  plinth.name = 'monument_plinth';
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  heroRoot.add(plinth);
  place(plinth).on(ground, { x: 0, z: -45, role: 'hero' });

  const mainMass = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 22), sandstoneLoaded.material);
  mainMass.name = 'monument_sanctum';
  mainMass.castShadow = true;
  mainMass.receiveShadow = true;
  heroRoot.add(mainMass);
  place(mainMass).on(plinth, { x: 0, z: -45, role: 'hero' });

  // Deep overhanging cornice eave demonstrating analytical cavityAo underside contrast beyond GTAO range
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.3, 25.2), sandstoneLoaded.material);
  cornice.name = 'monument_cornice';
  cornice.castShadow = true;
  cornice.receiveShadow = true;
  heroRoot.add(cornice);
  place(cornice).on(mainMass, { x: 0, z: -45, role: 'support' });

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(7.6, 36, 22, 0, Math.PI * 2, 0, Math.PI * 0.52),
    sandstoneLoaded.material,
  );
  dome.name = 'monument_dome';
  dome.castShadow = true;
  dome.receiveShadow = true;
  heroRoot.add(dome);
  place(dome).on(cornice, { x: 0, z: -45, sink: 0.15, role: 'hero', boundsShape: 'cylinder' });

  // Four corner minarets around plinth corners
  const towerOffsets: Array<[number, number, string]> = [
    [-14.5, -59.5, 'minaret_nw'],
    [14.5, -59.5, 'minaret_ne'],
    [-14.5, -30.5, 'minaret_sw'],
    [14.5, -30.5, 'minaret_se'],
  ];
  for (const [tx, tz, name] of towerOffsets) {
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.85, 22, 20),
      sandstoneLoaded.material,
    );
    tower.name = name;
    tower.castShadow = true;
    tower.receiveShadow = true;
    heroRoot.add(tower);
    place(tower).on(plinth, { x: tx, z: tz, role: 'support', boundsShape: 'cylinder' });
  }

  // Single shared Reflector for a cruciform multi-basin pool with aEdgeDist + physical aerial mist
  const cruciformGeo = buildCruciformPoolGeometry(68, 7.6, 34, 5.4);
  const pool = createWater({
    mode: 'reflective-pool',
    geometry: cruciformGeo,
    disposeGeometry: true,
    waterLevel: 0.04,
    reflectionScale: 0.5,
    deepColor: '#0e2c38',
    shallowColor: '#257078',
    edgeWidth: 1.1,
    meniscusWidth: 0.18,
    meniscusDarken: 0.44,
    roughness: 0.05,
    waveSpeed: 0.4,
    sunDirection: sky.sunDirection,
    sunColor: sky.sunLight.color,
    fogUniforms: sky.mistUniforms,
    fogParsFragment: sky.mistParsFragment,
    fogFragment: sky.mistFragment,
  });
  pool.mesh.name = 'cruciform_reflecting_pool';
  pool.mesh.position.set(0, 0.04, 14);
  stage.scene.add(pool.mesh);

  // Volumetric PBR cypresses flanking the reflecting channel + broadleaf background treeline
  const cypressMatrices: THREE.Matrix4[] = [];
  const tmpM = new THREE.Matrix4();
  for (let i = 0; i < 8; i++) {
    const zPos = -14 + i * 8.5;
    tmpM.makeTranslation(-7.2, 0, zPos);
    cypressMatrices.push(tmpM.clone());
    tmpM.makeTranslation(7.2, 0, zPos);
    cypressMatrices.push(tmpM.clone());
  }
  const cypressRow = await loadVolumetricFoliage(STONE_MANIFEST, {
    preset: 'cypress',
    height: 6.2,
    radius: 0.95,
    color: '#345431',
    triplanarScale: 0.9,
    normalScale: 2.0,
    translucency: 0.42,
    sunDirection: sky.sunDirection,
    sunColor: sky.sunLight.color,
    instances: cypressMatrices,
    hueVariation: 0.04,
    heightVariation: 0.14,
    seed: 505,
  });
  stage.scene.add(cypressRow.mesh);

  const broadleafMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < 10; i++) {
    const xPos = -58 + i * 12.8;
    if (Math.abs(xPos) < 20) continue;
    tmpM.makeTranslation(xPos, 0, -56 - (i % 3) * 5.5);
    broadleafMatrices.push(tmpM.clone());
  }
  const rearTrees = await loadVolumetricFoliage(STONE_MANIFEST, {
    preset: 'broadleaf',
    height: 7.5,
    radius: 3.4,
    color: '#3c5e35',
    triplanarScale: 0.65,
    normalScale: 1.7,
    translucency: 0.35,
    sunDirection: sky.sunDirection,
    sunColor: sky.sunLight.color,
    instances: broadleafMatrices,
    hueVariation: 0.05,
    heightVariation: 0.16,
    seed: 909,
  });
  stage.scene.add(rearTrees.mesh);

  // Subtle decorative arch frame tagged excludeFromGtao: true (verifying Milestone 1 GTAO exclusion)
  const gtaoExcludedMarker = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 1.35, 32),
    new THREE.MeshStandardMaterial({ color: '#c9a66b', roughness: 0.35, metalness: 0.7, side: THREE.DoubleSide }),
  );
  gtaoExcludedMarker.name = 'excluded_solar_ring';
  gtaoExcludedMarker.position.set(0, 12.0, -33.7);
  setStageblockMeta(gtaoExcludedMarker, {
    role: 'prop',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  });
  heroRoot.add(gtaoExcludedMarker);

  // Camera framing the full 105 m sightline along the cruciform pool toward the monument
  stage.camera.position.set(0, 5.2, 62);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0, y: 10.5, z: -45 },
    fov: 38,
    minFloorY: 1.2,
    minDistance: 12,
    maxDistance: 140,
    colliders: [plinth, mainMass],
    clearance: 0.6,
  });

  fitShadowFrustum(sky.sunLight, [heroRoot, cypressRow.mesh], { padding: 4.0, texelSnap: true });

  const animateTime = params.get('animateTime') === '1';
  stage.onTick((dt, elapsed) => {
    if (animateTime) {
      // Smooth continuous dawn -> dusk sweep during deterministic recording
      const nextT = THREE.MathUtils.clamp(initialTime + elapsed * 0.03, 0, 1);
      sky.setTime(nextT, { immediateIbl: true });
    }
    pool.update(dt, elapsed);
    cypressRow.update(dt, elapsed);
    rearTrees.update(dt, elapsed);
    orbit.update();
  });

  attachDirectorLens(stage, {
    heroRoot,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

async function runPortalPreset(): Promise<void> {
  // =========================================================================
  // PRESET E (v0.5.0): WALKABLE EXTERIOR <-> INTERIOR PORTAL SANCTUARY
  // =========================================================================
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 240,
    exposure: 1.0,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.15,
    bloomStrength: 0.2,
    shadows: true,
  });

  const sky = createPhysicalSky(stage, {
    time: 0.42,
    envIntensity: 0.9,
    mistStartDist: 100,
    mistEndDist: 220,
  });

  const stoneLoaded = await loadPbrMaterial(STONE_MANIFEST, {
    color: '#d8cbb8',
    aoMapIntensity: 0.85,
    weathering: {
      triplanar: { scale: 0.45 },
      cavityAo: { undersideStrength: 0.45 },
    },
  });
  const stoneMat = stoneLoaded.material;
  const interiorPlasterMat = new THREE.MeshStandardMaterial({
    color: '#c9bfb0',
    roughness: 0.86,
    metalness: 0.0,
  });

  const ground = new THREE.Mesh(new THREE.BoxGeometry(90, 0.4, 90), stoneMat);
  ground.name = 'sanctuary_ground';
  ground.position.set(0, -0.2, 0);
  ground.receiveShadow = true;
  setStageblockMeta(ground, { role: 'terrain' });
  stage.scene.add(ground);

  // Exterior-only garden group (culled automatically once camera enters deep interior)
  const exteriorGarden = new THREE.Group();
  exteriorGarden.name = 'exterior_garden';
  stage.scene.add(exteriorGarden);

  const forecourtPool = createWater({
    mode: 'reflective-pool',
    size: [5.5, 10],
    waterLevel: 0.03,
    reflectionScale: 0.5,
    deepColor: '#102b36',
    shallowColor: '#266b75',
    sunDirection: sky.sunDirection,
    sunColor: sky.sunLight.color,
  });
  forecourtPool.mesh.name = 'forecourt_pool';
  forecourtPool.mesh.position.set(0, 0.03, 13.5);
  exteriorGarden.add(forecourtPool.mesh);

  const gardenTrees = await loadVolumetricFoliage(STONE_MANIFEST, {
    preset: 'cypress',
    height: 5.5,
    radius: 0.85,
    color: '#355732',
    sunDirection: sky.sunDirection,
    instances: [
      new THREE.Matrix4().makeTranslation(-5.2, 0, 11),
      new THREE.Matrix4().makeTranslation(5.2, 0, 11),
      new THREE.Matrix4().makeTranslation(-5.2, 0, 16),
      new THREE.Matrix4().makeTranslation(5.2, 0, 16),
    ],
    seed: 77,
  });
  exteriorGarden.add(gardenTrees.mesh);

  // Walkable sanctuary chamber centered at (0, 0, 0), inner span 10m x 5.2m x 10m, doorway opening on +Z (z = 5)
  const heroRoot = new THREE.Group();
  heroRoot.name = 'walkable_sanctuary';
  stage.scene.add(heroRoot);

  const makeSlab = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material = stoneMat,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    setStageblockMeta(m, {
      role: 'support',
      relation: { kind: 'groundedOn', targetName: ground.name },
    });
    heroRoot.add(m);
    return m;
  };

  makeSlab('wall_north', 10.8, 5.2, 0.45, 0, 2.6, -5.2);
  makeSlab('wall_west', 0.45, 5.2, 10.0, -5.2, 2.6, 0);
  makeSlab('wall_east', 0.45, 5.2, 10.0, 5.2, 2.6, 0);
  // South facade split with a 3.4m wide central doorway portal
  makeSlab('wall_south_left', 3.7, 5.2, 0.45, -3.55, 2.6, 5.2);
  makeSlab('wall_south_right', 3.7, 5.2, 0.45, 3.55, 2.6, 5.2);
  const doorLintel = makeSlab('door_lintel', 3.4, 1.5, 0.45, 0, 4.45, 5.2);
  setStageblockMeta(doorLintel, {
    role: 'support',
    allowFloat: true,
    relation: { kind: 'spannedBetween', targetA: 'wall_south_left', targetB: 'wall_south_right' },
  });
  const roof = makeSlab('sanctuary_roof', 11.2, 0.45, 11.2, 0, 5.425, 0, interiorPlasterMat);
  setStageblockMeta(roof, {
    role: 'support',
    allowFloat: true,
    relation: { kind: 'alignedTo', targetName: 'wall_north', side: 'top' },
  });

  // Interior centerpiece altar + pre-shadowed warm SpotLight (castShadow = true from frame 0!)
  const interiorAltar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.95, 1.05, 1.15, 32),
    interiorPlasterMat,
  );
  interiorAltar.name = 'sanctuary_altar';
  interiorAltar.castShadow = true;
  interiorAltar.receiveShadow = true;
  heroRoot.add(interiorAltar);
  place(interiorAltar).on(ground, { x: 0, z: -1.6, role: 'hero', boundsShape: 'cylinder' });

  const chamberSpot = new THREE.SpotLight('#ffcf96', 0, 18, Math.PI * 0.36, 0.6, 1.4);
  chamberSpot.position.set(0, 4.9, -1.2);
  chamberSpot.target.position.set(0, 0.5, -1.6);
  chamberSpot.castShadow = true;
  chamberSpot.shadow.mapSize.set(1024, 1024);
  chamberSpot.shadow.bias = -0.0005;
  chamberSpot.shadow.normalBias = 0.02;
  stage.scene.add(chamberSpot);
  stage.scene.add(chamberSpot.target);

  const baseSunIntensity = sky.sunLight.intensity;
  const baseHemiIntensity = sky.hemiLight.intensity;

  const portal = createInteriorPortalController(stage, {
    zones: [
      {
        kind: 'box',
        box: { min: [-4.9, 0, -4.9], max: [4.9, 5.1, 4.9] },
        transitionMeters: 3.5,
      },
    ],
    exteriorExposure: 1.0,
    interiorExposure: 1.24,
    adaptationSpeed: 8.0,
    exteriorEnvIntensity: 0.9,
    interiorEnvIntensity: 0.28,
    sunLight: sky.sunLight,
    exteriorSunIntensity: baseSunIntensity,
    hemiLight: sky.hemiLight,
    exteriorHemiIntensity: baseHemiIntensity,
    interiorHemiIntensity: 0.24,
    sunShadowCutoff: 0.85,
    interiorLights: [{ light: chamberSpot, maxIntensity: 32 }],
    exteriorOnly: [exteriorGarden],
  });

  // Allow Playwright / URL to place camera smoothly along the exterior (0) -> interior (1) walk path
  const portalPosRaw = params.get('portalPos');
  const setWalkProgress = (p: number, instant = true): void => {
    const t = THREE.MathUtils.clamp(p, 0, 1);
    const camZ = THREE.MathUtils.lerp(15.0, 1.8, t);
    const camY = THREE.MathUtils.lerp(2.3, 1.75, t);
    stage.camera.position.set(0, camY, camZ);
    stage.camera.lookAt(0, 1.5, -2.5);
    portal.update(0, stage.camera.position, instant);
  };

  if (portalPosRaw !== null && Number.isFinite(Number(portalPosRaw))) {
    setWalkProgress(Number(portalPosRaw), true);
  } else {
    setWalkProgress(0, true);
  }

  fitShadowFrustum(sky.sunLight, [heroRoot, exteriorGarden], { padding: 3.0, texelSnap: true });

  stage.onTick((dt, elapsed) => {
    forecourtPool.update(dt, elapsed);
    gardenTrees.update(dt, elapsed);
    portal.update(dt);
  });

  // Expose portal telemetry & walk helper for Playwright transition flicker audit
  const win = window as unknown as {
    __setPortalWalk?: (p: number) => Record<string, unknown>;
    __portalTelemetry?: () => Record<string, unknown>;
  };
  win.__portalTelemetry = () => ({
    interiorFactor: Number(portal.interiorFactor.toFixed(4)),
    exposure: Number(stage.renderer.toneMappingExposure.toFixed(4)),
    envIntensity: Number(stage.scene.environmentIntensity.toFixed(4)),
    sunIntensity: Number(sky.sunLight.intensity.toFixed(4)),
    sunCastShadow: sky.sunLight.castShadow,
    spotIntensity: Number(chamberSpot.intensity.toFixed(4)),
    spotCastShadow: chamberSpot.castShadow,
    exteriorVisible: exteriorGarden.visible,
    drawCalls: stage.stats.drawCalls,
  });
  win.__setPortalWalk = (p: number) => {
    setWalkProgress(p, true);
    // Also trigger a PMREM bake mid-transition to prove sky.ts NEVER clobbers portal's adapted environmentIntensity!
    sky.bakeIbl();
    stage.renderFrame(p * 2.0);
    return win.__portalTelemetry!();
  };

  attachDirectorLens(stage, {
    heroRoot,
    interiorSection: true,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

async function runSplatPreset(): Promise<void> {
  // =========================================================================
  // PRESET F (v0.6.0): TIER 3 GAUSSIAN SPLAT (.spz) + PBR DEPTH OCCLUSION
  // =========================================================================
  const stage = createStage({
    container,
    fov: 38,
    near: 0.1,
    far: 180,
    exposure: 1.0,
    gtao: true,
    gtaoScale: 0.5,
    bloom: false,
    shadows: true,
  });

  const rig = createCoupledRig(stage, {
    preset: 'gallery-matte',
    exposure: 1.02,
  });
  await rig.ready;

  const [stoneLoaded, sculptureSplat] = await Promise.all([
    loadPbrMaterial(STONE_MANIFEST, {
      color: '#d4cdc2',
      weathering: {
        triplanar: { scale: 0.5 },
        cavityAo: { undersideStrength: 0.35 },
      },
    }),
    loadSplat(SPLAT_MANIFEST, {
      role: 'hero',
      depthTest: true,
    }),
  ]);

  const floorGeo = new THREE.PlaneGeometry(36, 36);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: '#c8c3ba',
    roughness: 0.88,
    metalness: 0.0,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.name = 'gallery_floor';
  floor.receiveShadow = true;
  setStageblockMeta(floor, { role: 'terrain' });
  stage.scene.add(floor);

  const heroRoot = new THREE.Group();
  heroRoot.name = 'splat_gallery_hero';
  stage.scene.add(heroRoot);

  // Cylindrical stone plinth under the Gaussian Splat scan
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.72, 32), stoneLoaded.material);
  plinth.name = 'sculpture_plinth';
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  heroRoot.add(plinth);
  place(plinth).on(floor, { x: 0, z: 0, role: 'support', boundsShape: 'cylinder' });

  // Ground the compiled .spz Gaussian Splat cleanly onto the plinth via @stageblock/layout
  heroRoot.add(sculptureSplat.mesh);
  place(sculptureSplat.mesh).on(plinth, { x: 0, z: 0, sink: 0.02, role: 'hero' });

  // Foreground PBR stone stele positioned to partially occlude the splat's left flank (proves depthTest: true)
  const stele = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.85, 0.45), stoneLoaded.material);
  stele.name = 'foreground_occluder_stele';
  stele.castShadow = true;
  stele.receiveShadow = true;
  heroRoot.add(stele);
  place(stele).on(floor, { x: -1.15, z: 2.3, role: 'prop' });

  // Background gallery wall behind the splat
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(10, 4.8, 0.35), floorMat);
  backWall.name = 'gallery_back_wall';
  backWall.receiveShadow = true;
  stage.scene.add(backWall);
  place(backWall).on(floor, { x: 0, z: -3.4, role: 'support' });

  fitShadowFrustum(rig.sunLight, [heroRoot, backWall], { padding: 1.5, texelSnap: true });

  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: -0.1, y: 1.75, z: 0 },
    fov: 38,
    minFloorY: 0.45,
    colliders: [backWall],
    clearance: 0.35,
  });
  stage.camera.position.set(1.3, 2.2, 7.2);
  orbit.update();

  stage.onTick(() => {
    orbit.update();
    sculptureSplat.update(stage.camera);
  });

  attachDirectorLens(stage, {
    heroRoot,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

async function runCandyPreset(): Promise<void> {
  // =========================================================================
  // PRESET G (v0.7.0): STYLIZED CANDY WORLD (MSAA + MeshPhysicalMaterial Recipes)
  // =========================================================================
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 200,
    exposure: 0.96,
    msaaSamples: 4,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.15,
    bloomStrength: 0.24,
    optical: {
      grain: 0.012,
      vignette: 0.16,
      chroma: 0.0009,
      saturation: 1.12,
      contrast: 1.05,
      warmth: 0.025,
    },
    shadows: true,
  });

  const rig = createCoupledRig(stage, { preset: 'stylized-daylight', exposure: 0.94 });

  // Glossy frosting terrain island with gentle undulating sugar hills
  const islandGeo = new THREE.PlaneGeometry(52, 52, 64, 64);
  islandGeo.rotateX(-Math.PI / 2);
  const posAttr = islandGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const r = Math.hypot(x, z);
    const poolCut = r < 4.55 ? -0.68 * (1 - (r / 4.55) * (r / 4.55)) : 0;
    const hillBack = 2.6 * Math.exp(-((x + 6) * (x + 6) + (z + 11) * (z + 11)) / 42);
    const hillRight = 2.1 * Math.exp(-((x - 9) * (x - 9) + (z + 9) * (z + 9)) / 36);
    const wave = 0.22 * Math.sin(x * 0.22) * Math.cos(z * 0.2);
    posAttr.setY(i, poolCut + hillBack + hillRight + wave * Math.min(1, r / 6));
  }
  islandGeo.computeVertexNormals();
  const frostingTerrain = new THREE.Mesh(
    islandGeo,
    createMaterialRecipe('frosting', { color: '#fff3f8' }),
  );
  frostingTerrain.name = 'frosting_island';
  frostingTerrain.receiveShadow = true;
  setStageblockMeta(frostingTerrain, { role: 'terrain' });
  stage.scene.add(frostingTerrain);
  frostingTerrain.updateMatrixWorld(true);

  // Reflective strawberry-syrup pool
  const syrupPool = createWater({
    mode: 'reflective-pool',
    waterLevel: -0.06,
    size: { radius: 4.35 },
    deepColor: '#6d1b4b',
    shallowColor: '#ff6ba9',
    roughness: 0.05,
    waveSpeed: 0.55,
    waveScale: 1.4,
    caustics: true,
    shoreFoam: false,
    sunDirection: rig.sunDirection,
    sunColor: '#fff3d6',
  });
  syrupPool.mesh.name = 'strawberry_syrup_pool';
  setStageblockMeta(syrupPool.mesh, { role: 'water' });
  stage.scene.add(syrupPool.mesh);

  const heroRoot = new THREE.Group();
  heroRoot.name = 'candy_arch_hero';
  stage.scene.add(heroRoot);

  // Candy-cane striped arch spanning over the syrup pool
  const stripeCanvas = document.createElement('canvas');
  stripeCanvas.width = 256;
  stripeCanvas.height = 256;
  const ctx = stripeCanvas.getContext('2d')!;
  ctx.fillStyle = '#fff9fa';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#ff3864';
  for (let i = -256; i < 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 28, 0);
    ctx.lineTo(i + 28 + 256, 256);
    ctx.lineTo(i + 256, 256);
    ctx.closePath();
    ctx.fill();
  }
  const stripeTex = new THREE.CanvasTexture(stripeCanvas);
  stripeTex.colorSpace = THREE.SRGBColorSpace;
  stripeTex.wrapS = THREE.RepeatWrapping;
  stripeTex.wrapT = THREE.RepeatWrapping;
  stripeTex.repeat.set(6, 1.5);

  const archCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-4.2, -0.1, -0.5),
    new THREE.Vector3(-3.8, 3.3, -0.5),
    new THREE.Vector3(0, 5.4, -0.5),
    new THREE.Vector3(3.8, 3.3, -0.5),
    new THREE.Vector3(4.2, -0.1, -0.5),
  ]);
  const candyArch = new THREE.Mesh(
    new THREE.TubeGeometry(archCurve, 64, 0.42, 24, false),
    createMaterialRecipe('glazed-candy', { color: '#ffffff', map: stripeTex }),
  );
  candyArch.name = 'candy_cane_arch';
  candyArch.castShadow = true;
  candyArch.receiveShadow = true;
  heroRoot.add(candyArch);
  setStageblockMeta(candyArch, {
    role: 'hero',
    relation: { kind: 'embeddedIn', targetName: frostingTerrain.name, depth: 0.1 },
  });

  // Hero gummy pedestal gems & hard-candy crystal flanking the arch
  const gummySpecs: Array<{ name: string; x: number; z: number; color: string; atten: string; scale: number }> = [
    { name: 'gummy_ruby', x: -2.9, z: 3.1, color: '#ff5268', atten: '#d61347', scale: 1.0 },
    { name: 'gummy_tangerine', x: 2.9, z: 2.8, color: '#ff9f43', atten: '#e65c00', scale: 0.88 },
    { name: 'gummy_mint', x: -5.4, z: -0.2, color: '#38e8b0', atten: '#009e73', scale: 0.95 },
  ];
  for (const g of gummySpecs) {
    const gem = new THREE.Mesh(
      new THREE.SphereGeometry(0.68 * g.scale, 36, 28),
      createMaterialRecipe('gummy', { color: g.color, attenuationColor: g.atten }),
    );
    gem.geometry.scale(1, 1.25, 0.92);
    gem.name = g.name;
    gem.castShadow = true;
    gem.receiveShadow = true;
    heroRoot.add(gem);
    embed(gem).into(frostingTerrain, { x: g.x, z: g.z, depth: 0.08, role: 'hero', boundsShape: 'cylinder' });
  }

  const crystalShard = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.78, 1),
    createMaterialRecipe('hard-candy', { color: '#54d8ff', attenuationColor: '#0090ff' }),
  );
  crystalShard.name = 'hard_candy_crystal';
  crystalShard.castShadow = true;
  heroRoot.add(crystalShard);
  embed(crystalShard).into(frostingTerrain, { x: 5.9, z: 0.45, depth: 0.12, role: 'hero', boundsShape: 'cylinder' });

  // Metallic-foil wrapped bonbon on the far bank
  const foilBonbon = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 32, 24),
    createMaterialRecipe('metallic-foil', { color: '#ffd166' }),
  );
  foilBonbon.name = 'foil_bonbon';
  foilBonbon.castShadow = true;
  foilBonbon.receiveShadow = true;
  heroRoot.add(foilBonbon);
  embed(foilBonbon).into(frostingTerrain, { x: 0.2, z: -4.9, depth: 0.08, role: 'prop', boundsShape: 'cylinder' });

  // Cotton-candy trees framing the midground hills
  const stickMat = createMaterialRecipe('glazed-candy', { color: '#fff6f0', roughness: 0.25 });
  const cottonMat = createMaterialRecipe('cotton-candy', { color: '#ff9fd0' });
  const blueCottonMat = createMaterialRecipe('cotton-candy', { color: '#9cdbff', sheenColor: '#e2f5ff' });

  const buildCottonTree = (name: string, x: number, z: number, height: number, blue: boolean) => {
    const group = new THREE.Group();
    group.name = name;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, height, 16), stickMat);
    stick.position.y = height * 0.5;
    stick.castShadow = true;
    const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 2), blue ? blueCottonMat : cottonMat);
    puff.geometry.scale(1.0, 1.18, 1.0);
    puff.position.y = height + 0.55;
    puff.castShadow = true;
    group.add(stick, puff);
    stage.scene.add(group);
    embed(group).into(frostingTerrain, { x, z, depth: 0.1, role: 'foliage', boundsShape: 'cylinder' });
  };
  buildCottonTree('cotton_tree_west', -7.2, -5.2, 2.7, false);
  buildCottonTree('cotton_tree_east', 7.4, -4.8, 3.0, true);
  buildCottonTree('cotton_tree_far', -2.6, -8.5, 3.4, true);

  // Scattered sugar-sparkle gumdrops around the frosting meadow
  const gumdropGeo = new THREE.ConeGeometry(0.42, 0.62, 20);
  const gumdropTemplate = new THREE.Mesh(
    gumdropGeo,
    createMaterialRecipe('sugar-sparkle', { color: '#b478ff' }),
  );
  const gumdrops = scatter(
    gumdropTemplate,
    { minX: -12, maxX: 12, minZ: -10, maxZ: 10 },
    {
      count: 26,
      minSpacing: 1.9,
      seed: 707,
      surface: frostingTerrain,
      heightRange: [-0.05, 3.0],
      maxSlopeDeg: 28,
      avoid: [heroRoot, syrupPool.mesh],
      avoidPadding: 0.9,
      scaleRange: [0.75, 1.35],
      yawJitter: true,
      alignNormal: 0.35,
      sink: 0.06,
      role: 'prop',
      name: 'sugar_gumdrops',
    },
  );
  stage.scene.add(gumdrops);

  // Keep camera cleanly outside the hero arch/pool bounds
  stage.camera.position.set(0.8, 3.3, 14.5);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0, y: 2.1, z: -0.5 },
    fov: 38,
    minFloorY: 0.65,
    minDistance: 4.0,
    maxDistance: 28,
  });
  stage.onTick((dt, elapsed) => {
    syrupPool.update(dt, elapsed);
    orbit.update();
  });

  fitShadowFrustum(rig.sunLight, [heroRoot, gumdrops], { padding: 3.0, texelSnap: true });
  attachDirectorLens(stage, {
    heroRoot,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
}

const runner =
  presetMode === 'nocturnal'
    ? runNocturnalPreset
    : presetMode === 'gallery'
      ? runGalleryPreset
      : presetMode === 'monument'
        ? runMonumentPreset
        : presetMode === 'portal'
          ? runPortalPreset
          : presetMode === 'splat'
            ? runSplatPreset
            : presetMode === 'candy'
              ? runCandyPreset
              : runGoldenHourPreset;

void runner();
