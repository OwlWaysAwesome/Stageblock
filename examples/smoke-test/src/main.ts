import * as THREE from 'three';
import {
  createStage,
  createCoupledRig,
  createWater,
  attachDirectorLens,
  loadPbrMaterial,
  loadModel,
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
const presetMode: 'golden' | 'nocturnal' | 'gallery' =
  presetParam === 'nocturnal'
    ? 'nocturnal'
    : presetParam === 'gallery'
      ? 'gallery'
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

const runner =
  presetMode === 'nocturnal'
    ? runNocturnalPreset
    : presetMode === 'gallery'
      ? runGalleryPreset
      : runGoldenHourPreset;

void runner();
