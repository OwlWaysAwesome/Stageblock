import * as THREE from 'three';
import {
  createStage,
  createCoupledRig,
  applySurfaceWeathering,
  createWater,
  attachDirectorLens,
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
const isNocturnal = presetParam === 'nocturnal';
const rawMaxDrawCalls = params.get('maxDrawCalls');
const customMaxDrawCalls =
  rawMaxDrawCalls !== null && Number.isFinite(Number(rawMaxDrawCalls))
    ? Number(rawMaxDrawCalls)
    : undefined;

const container = document.getElementById('app') ?? document.body;

// Shared Poly Haven CC0 WebP PBR maps (rustic_stone_wall_02)
// NOTE: Intentionally NOT setting stoneArm.channel = 0 manually — v0.2.0 applySurfaceWeathering auto-handles aoChannel: 0.
const texLoader = new THREE.TextureLoader();
const stoneDiff = texLoader.load('/assets/rustic_stone_wall_02/rustic_stone_wall_02_diff.webp');
stoneDiff.colorSpace = THREE.SRGBColorSpace;
const stoneNor = texLoader.load('/assets/rustic_stone_wall_02/rustic_stone_wall_02_nor_gl.webp');
stoneNor.colorSpace = THREE.NoColorSpace;
const stoneArm = texLoader.load('/assets/rustic_stone_wall_02/rustic_stone_wall_02_arm.webp');
stoneArm.colorSpace = THREE.NoColorSpace;

if (!isNocturnal) {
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

  // Vivid golden-hour procedural sky + real HDRI IBL (hdriBackground: false)
  const rig = createCoupledRig(stage, {
    preset: 'golden-hour',
    hdriUrl: '/assets/belfast_sunset_puresky.hdr',
    hdriBackground: false,
  });

  // Sun-aligned volumetric shaft without any manual premultipliedAlpha override
  rig.addVolumetricShaft({
    origin: [0, 8.5, 0],
    length: 10,
    topRadius: 0.8,
    bottomRadius: 2.2,
    opacity: 0.24,
  });

  const stoneMat = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      map: stoneDiff,
      normalMap: stoneNor,
      normalScale: new THREE.Vector2(1.0, 1.0),
      aoMap: stoneArm,
      aoMapIntensity: 0.85,
      roughnessMap: stoneArm,
      roughness: 1.0,
      metalnessMap: stoneArm,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.45 },
      heightBand: { level: 0, height: 0.65, tint: '#1f2326', roughness: 0.16 },
      slopeBlend: { topColor: '#5c6648', topRoughness: 0.88, threshold: 0.68 },
      macroVariation: { scale: 0.25, strength: 0.14 },
    },
  );

  const terrainMat = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      color: '#968d7f',
      map: stoneDiff,
      normalMap: stoneNor,
      aoMap: stoneArm,
      roughnessMap: stoneArm,
      roughness: 1.0,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.28 },
      heightBand: { level: 0, height: 0.5, tint: '#1d2428', roughness: 0.22 },
      slopeBlend: { topColor: '#4c5b3b', topRoughness: 0.9, threshold: 0.7 },
      macroVariation: { scale: 0.14, strength: 0.16 },
    },
  );

  // Sculpted sloped island terrain: y from -2.0m submerged seabed to +3.5m hill flanking the portal
  const islandGeo = new THREE.PlaneGeometry(80, 80, 96, 96);
  islandGeo.rotateX(-Math.PI / 2);
  const posAttr = islandGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const rSq = x * x + z * z;
    // Central coastal headland plateau around (0, 0) dipping below sea level around r ~ 9-11m
    const islandMound = 2.95 * Math.exp(-((x - 0.5) * (x - 0.5) + (z + 0.5) * (z + 0.5)) / 78);
    // Scenic +3.5m coastal hill behind-left of the portal (leaving golden sunset horizon open on the right)
    const backHill = 4.45 * Math.exp(-((x - 5.5) * (x - 5.5) + (z + 9.2) * (z + 9.2)) / 42);
    // Foreground cove indentation so open-sea shoreline + lacy foam curves right across the foreground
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

  // Open-sea water with fast 48x48 depth baking & lacy shoreline-only foam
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

  // Hero architectural portal: plinth + 2 piers + capitals + overhanging lintel/eave group + stone altar underneath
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

  // Overhanging lintel + cornice eave group spanning above the altar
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

  // Stone altar tucked directly underneath the overhanging lintel/eave
  const altar = makeStoneBox('center_altar', 1.22, 0.66, 0.84);
  place(altar).on(plinth, { x: 0, z: 0.05, role: 'hero' });

  // Multi-InstancedMesh bench group where benchSeatsInst is added BEFORE benchFeetInst
  // Proves v0.2.0 lens.ts tests lowest minY across ALL child InstancedMeshes -> 0 floats, 0 overlaps
  plinth.updateMatrixWorld(true);
  const plinthBox = new THREE.Box3().setFromObject(plinth);
  const plinthTopY = plinthBox.max.y;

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

  // 1) Add seats FIRST (elevated at plinthTopY + footHeight)
  const seatGeo = new THREE.BoxGeometry(1.36, seatHeight, 0.46);
  const benchSeatsInst = new THREE.InstancedMesh(seatGeo, stoneMat, benchCenters.length);
  benchSeatsInst.name = 'bench_seats_inst';
  benchSeatsInst.castShadow = true;
  benchSeatsInst.receiveShadow = true;

  // 2) Add feet SECOND (resting flush on plinthTopY)
  const footGeo = new THREE.BoxGeometry(0.22, footHeight, 0.38);
  const benchFeetInst = new THREE.InstancedMesh(footGeo, stoneMat, benchCenters.length * 2);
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

  // Deliberate order: seats added BEFORE feet
  benchGroup.add(benchSeatsInst);
  benchGroup.add(benchFeetInst);

  // Cinematic camera looking 3/4 toward the golden sunset, volumetric shaft, portal, and lacy shore foam
  stage.camera.position.set(-12.6, 2.75, -6.4);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: -0.6, y: 3.15, z: -0.8 },
    fov: 44,
    minFloorY: 0.65,
    minDistance: 5.0,
    maxDistance: 30,
    colliders: [plinth, pierLeft, pierRight],
    clearance: 0.45,
  });
  stage.onTick(() => orbit.update());

  fitShadowFrustum(rig.sunLight, [heroRoot], { padding: 3.5, texelSnap: true });

  // Load real Poly Haven boulder_01.glb + v0.2.0 heightRange & maxSlopeDeg scatter on islandTerrain
  async function populateDaylightProps(): Promise<void> {
    const gltf = await stage.gltfLoader.loadAsync('/assets/boulder_01.glb');
    const boulderA = gltf.scene;
    boulderA.name = 'boulder_west_shore';
    boulderA.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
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

    // Scatter coastal rocks/cobbles strictly above water and below cliffs using v0.2.0 heightRange + maxSlopeDeg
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

    orbit.setColliders([plinth, pierLeft, pierRight, boulderA, boulderB]);
    fitShadowFrustum(rig.sunLight, [heroRoot, boulderA, boulderB], { padding: 3.0, texelSnap: true });
  }

  void populateDaylightProps();

  attachDirectorLens(stage, {
    heroRoot,
    maxDrawCalls: customMaxDrawCalls,
  });

  stage.start();
} else {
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

  // Deep midnight shadow contrast
  const rig = createCoupledRig(stage, {
    preset: 'nocturnal-neon',
    hemiIntensity: 0.22,
  });

  // Wet brutalist stone material with specularAA: true to suppress wet grazing firefly sparkles
  const wetStoneMat = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      color: '#9aa4b0',
      map: stoneDiff,
      normalMap: stoneNor,
      normalScale: new THREE.Vector2(1.05, 1.05),
      aoMap: stoneArm,
      aoMapIntensity: 0.9,
      roughnessMap: stoneArm,
      roughness: 1.0,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.55 },
      heightBand: { level: 0, height: 0.5, tint: '#161b22', roughness: 0.14 },
      specularAA: true,
      macroVariation: { scale: 0.22, strength: 0.14 },
    },
  );

  // Enclosed brutalist stone chamber: floor + 4 surrounding walls + 4-beam roof slab with central skylight opening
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

  // 4 enclosing walls (inner clear span 10.4m x 10.4m, height 4.2m)
  const wallNorth = makeChamberSlab('wall_north', 11.2, 4.2, 0.4, 0, 2.1, -5.4);
  const wallSouth = makeChamberSlab('wall_south', 11.2, 4.2, 0.4, 0, 2.1, 5.4);
  const wallWest = makeChamberSlab('wall_west', 0.4, 4.2, 10.4, -5.4, 2.1, 0);
  const wallEast = makeChamberSlab('wall_east', 0.4, 4.2, 10.4, 5.4, 2.1, 0);

  // 4-part roof slab framing a 3.6m x 3.6m central skylight opening at y = 4.2..4.55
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

  // Subtle architectural pilasters inside the chamber to catch warm lantern & cyan rim grazing light
  const pilasterNW = makeChamberSlab('pilaster_nw', 0.55, 4.2, 0.55, -3.6, 2.1, -4.92);
  const pilasterNE = makeChamberSlab('pilaster_ne', 0.55, 4.2, 0.55, 3.6, 2.1, -4.92);
  const pilasterSW = makeChamberSlab('pilaster_sw', 0.55, 4.2, 0.55, -4.92, 2.1, -1.8);
  setStageblockMeta(pilasterNW, { role: 'support', allowOverlap: true });
  setStageblockMeta(pilasterNE, { role: 'support', allowOverlap: true });
  setStageblockMeta(pilasterSW, { role: 'support', allowOverlap: true });

  // Hero central lantern shrine inside chamber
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

  // Warm AgX-calibrated amber lantern core (#ff5a0a, emissiveIntensity: 1.8) + frame cap
  const lanternMat = new THREE.MeshStandardMaterial({
    color: '#ff7a29',
    emissive: new THREE.Color('#ff5a0a'),
    emissiveIntensity: 1.8,
    roughness: 0.28,
    metalness: 0.05,
  });
  const lanternCore = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.46), lanternMat);
  lanternCore.name = 'amber_lantern_core';
  lanternCore.castShadow = false;
  lanternCore.receiveShadow = false;
  heroRoot.add(lanternCore);
  place(lanternCore).on(shrineColumn, { x: -1.1, z: -1.35, role: 'hero' });

  const lanternCap = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.76), wetStoneMat);
  lanternCap.name = 'amber_lantern_cap';
  lanternCap.castShadow = true;
  lanternCap.receiveShadow = true;
  heroRoot.add(lanternCap);
  place(lanternCap).on(lanternCore, { x: -1.1, z: -1.35, role: 'support' });

  // Warm local PointLight inside/beside amber lantern + subtle cyan rim accent across chamber
  const lanternPos = new THREE.Vector3();
  lanternCore.getWorldPosition(lanternPos);
  const warmLanternLight = new THREE.PointLight('#ff8b3d', 22, 16, 1.75);
  warmLanternLight.position.set(lanternPos.x + 0.15, lanternPos.y + 0.15, lanternPos.z + 0.15);
  warmLanternLight.castShadow = true;
  warmLanternLight.shadow.mapSize.set(1024, 1024);
  warmLanternLight.shadow.bias = -0.001;
  warmLanternLight.shadow.normalBias = 0.025;
  stage.scene.add(warmLanternLight);

  // Subtle cool cyan architectural rim accent + emissive wall sconce strip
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

  // Subtle moonlight fill shaft through skylight
  const skylightFill = new THREE.SpotLight('#8eb8ff', 10, 14, Math.PI * 0.34, 0.65, 1.6);
  skylightFill.position.set(0.6, 5.2, 0.4);
  skylightFill.target.position.set(0.4, 0, 0.2);
  stage.scene.add(skylightFill);
  stage.scene.add(skylightFill.target);

  // Primary reflective puddle (0.5x scale)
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

  // Secondary reflective puddle (0.25x every-2nd-frame on HERO, auto-skipped on ?lens=sheet ortho passes)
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

  // Interior camera inside the enclosed chamber looking across BOTH puddles toward the glowing shrine
  stage.camera.position.set(3.55, 2.15, 4.15);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: -0.95, y: 1.15, z: -0.75 },
    fov: 42,
    minFloorY: 0.55,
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
