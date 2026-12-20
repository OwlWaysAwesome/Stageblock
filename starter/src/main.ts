import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  attachDirectorLens,
  createArch,
  createBranchingTree,
  createCascadedShadows,
  createMaterialRecipe,
  createMolding,
  createParticleSystem,
  createPhysicalSky,
  createProbeController,
  createSplineRiver,
  createStage,
  createTerrain,
  createWaterfall,
} from './stageblock/index';

const container = document.getElementById('app') ?? document.body;

// 1. Stage with WebGL2 MSAA, Linear-HDR DOF, Bloom, Post-ToneMap 3D LUT & Optical Finish
const stage = createStage({
  container,
  fov: 40,
  near: 0.25,
  far: 500,
  exposure: 1.04,
  msaaSamples: 4,
  gtao: false,
  bloom: true,
  bloomThreshold: 1.12,
  bloomStrength: 0.24,
  bloomRadius: 0.48,
  dof: {
    enabled: true,
    focusDistance: 18.0,
    focusRange: 12.5,
    aperture: 0.009,
    maxBlur: 0.0055,
    samples: 12,
  },
  lut: {
    preset: 'kodak-warm',
    intensity: 0.52,
  },
  optical: {
    grain: 0.011,
    vignette: 0.15,
    chroma: 0.0008,
    saturation: 1.1,
    contrast: 1.05,
    warmth: 0.025,
  },
  ktx2TranscoderPath: './basis/',
  shadows: true,
});

// 2. Physical Sky + Animated Volumetric Clouds + Aerial Mist
const sky = createPhysicalSky(stage, {
  time: 0.708,
  azimuthOffsetDeg: 42,
  envIntensity: 0.92,
  mistStartDist: 44,
  mistEndDist: 165,
  mistMaxOpacity: 0.4,
  mistHeightFalloff: 24,
  mistBaseY: 0,
  clouds: {
    enabled: true,
    style: 'volumetric',
    coverage: 0.54,
    density: 1.32,
    softness: 0.34,
    scale: 1.15,
    altitude: 0.24,
    thickness: 0.15,
    windSpeed: 0.022,
    windDirection: [0.85, 0.52],
    silverLining: 0.82,
    tint: '#fff6e8',
  },
});

// 3. Procedural Terrain with Multi-Octave Rocky Ridges, 4-Layer Splatmap & Spline Carving
function hash2(ix: number, iz: number): number {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbmRidge(x: number, z: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    const n = noise2(x * freq, z * freq);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += r * r * amp;
    freq *= 2.07;
    amp *= 0.48;
  }
  return sum;
}

function valleyHeightFn(x: number, z: number): number {
  const rolling = noise2(x * 0.045 + 3.1, z * 0.045 - 2.4) * 1.6;
  const crags = fbmRidge(x * 0.075 + 1.7, z * 0.075 + 4.3) * 2.4;

  // Steep craggy cliff step behind z = -7.8 for the waterfall cascade
  const cliffStep = 1 / (1 + Math.exp((z + 7.6) * 0.72));
  const highlandRise = Math.max(0, -(z + 10) * 0.16);
  const valleyWalls = Math.pow(Math.min(1, Math.abs(x) / 48), 2.1) * 8.2;

  // Gentle overlook terrace on the right for the Sanctuary Pavilion
  const sanctuaryDist = Math.hypot(x - 6.2, z - 1.5);
  const overlookMound = Math.exp(-(sanctuaryDist * sanctuaryDist) / 48) * 1.15;

  // Keep foreground valley lower so the winding river & plunge pool read cleanly
  const fgDist = Math.hypot(x + 3.0, z - 6.5);
  const fgBasin = Math.exp(-(fgDist * fgDist) / 170) * 0.85;

  return (
    0.45 +
    cliffStep * (4.7 + crags * 0.55) +
    highlandRise +
    valleyWalls +
    overlookMound -
    fgBasin +
    rolling +
    crags * 0.35
  );
}

const UPPER_CHANNEL_XZ: Array<[number, number]> = [
  [-17.0, -30.0],
  [-12.0, -21.0],
  [-8.2, -14.0],
  [-6.2, -9.2],
];

const LOWER_CHANNEL_XZ: Array<[number, number]> = [
  [-6.2, -4.6],
  [-5.2, 0.5],
  [-3.8, 6.2],
  [-4.6, 12.8],
  [-8.5, 22.0],
  [-14.5, 34.0],
];

const terrain = createTerrain({
  size: [110, 110],
  segments: [112, 112],
  seed: 209,
  heightFn: valleyHeightFn,
  cliffSlopeThreshold: 0.75,
  highAltitudeHeight: 6.4,
  noiseBlend: 0.15,
  layers: [
    { color: '#4d683b', roughness: 0.88, scale: 0.22 }, // 0: Valley moss & grass
    { color: '#61666e', roughness: 0.84, scale: 0.18, triplanar: true }, // 1: Slate cliff rock
    { color: '#a39784', roughness: 0.74, scale: 0.24 }, // 2: Sunlit limestone terrace
    { color: '#3b3a35', roughness: 0.6, scale: 0.3 }, // 3: Wet river cobble & silt
  ],
  carves: [
    {
      points: UPPER_CHANNEL_XZ.map(([x, z]) => [x, 0, z] as [number, number, number]),
      width: 3.3,
      shoulderWidth: 2.5,
      depth: 1.55,
      mode: 'carve',
      profile: 'u-channel',
      splatChannel: 3,
      splatWeight: 0.92,
    },
    {
      points: LOWER_CHANNEL_XZ.map(([x, z]) => [x, 0, z] as [number, number, number]),
      width: 4.5,
      shoulderWidth: 3.4,
      depth: 1.55,
      mode: 'carve',
      profile: 'u-channel',
      splatChannel: 3,
      splatWeight: 0.95,
    },
    {
      points: [
        [2.6, 1.85, 1.5],
        [9.8, 1.85, 1.5],
      ],
      width: 8.8,
      shoulderWidth: 4.2,
      mode: 'flatten-to-spline',
      profile: 'road',
      splatChannel: 2,
      splatWeight: 0.62,
    },
  ],
});
sky.applyAerialMist(terrain.material);
stage.scene.add(terrain.mesh);

// 4. Spline Rivers + Waterfall + Plunge Pool (coupled to sky.mistUniforms)
const upperRiverPoints: THREE.Vector3[] = UPPER_CHANNEL_XZ.map(([x, z], idx) => {
  const h = terrain.sampleHeight(x, z);
  return new THREE.Vector3(x, h + 0.52 - idx * 0.04, z);
});
const cliffLipPos = upperRiverPoints[upperRiverPoints.length - 1].clone();

const lowerStartFloor = terrain.sampleHeight(-6.2, -4.6);
const plungeY = lowerStartFloor + 0.68;

const lowerRiverPoints: THREE.Vector3[] = LOWER_CHANNEL_XZ.map(([x, z], idx) => {
  const h = terrain.sampleHeight(x, z);
  const y = Math.min(plungeY - idx * 0.045, h + 0.68);
  return new THREE.Vector3(x, y, z);
});

const upperRiver = createSplineRiver({
  points: upperRiverPoints,
  width: (t) => 2.7 + Math.sin(t * Math.PI) * 0.35,
  segments: 64,
  crossSegments: 6,
  flowSpeed: 1.55,
  waveScale: 1.15,
  deepColor: '#1b5064',
  shallowColor: '#4893a6',
  foamColor: '#eff8fc',
  bankFoam: 0.68,
  slopeFoam: 0.9,
  sunDirection: sky.sunDirection,
  sunColor: sky.sunLight.color,
  fogUniforms: sky.mistUniforms,
  fogParsFragment: sky.mistParsFragment,
  fogFragment: sky.mistFragment,
  yOffset: 0.02,
  name: 'upper_highland_river',
});
stage.scene.add(upperRiver.mesh);

const waterfall = createWaterfall({
  top: [cliffLipPos.x, cliffLipPos.y, cliffLipPos.z],
  bottom: [-6.2, plungeY - 0.03, -4.8],
  width: 3.0,
  widthBottom: 3.7,
  curveOut: 1.2,
  segmentsU: 16,
  segmentsV: 36,
  flowSpeed: 2.8,
  waterColor: '#3687a2',
  foamColor: '#f0f9fc',
  opacity: 0.88,
  plungePool: { radius: 3.8, foamIntensity: 1.15 },
  sunDirection: sky.sunDirection,
  sunColor: sky.sunLight.color,
  fogUniforms: sky.mistUniforms,
  fogParsFragment: sky.mistParsFragment,
  fogFragment: sky.mistFragment,
  name: 'sanctuary_waterfall',
});
stage.scene.add(waterfall.mesh);

const lowerRiver = createSplineRiver({
  points: lowerRiverPoints,
  width: (t) => 3.7 + t * 1.4,
  segments: 96,
  crossSegments: 8,
  flowSpeed: 1.4,
  waveScale: 1.0,
  deepColor: '#154759',
  shallowColor: '#3f8c9e',
  foamColor: '#edf7fa',
  bankFoam: 0.65,
  slopeFoam: 0.78,
  sunDirection: sky.sunDirection,
  sunColor: sky.sunLight.color,
  fogUniforms: sky.mistUniforms,
  fogParsFragment: sky.mistParsFragment,
  fogFragment: sky.mistFragment,
  yOffset: 0.02,
  name: 'lower_valley_river',
});
stage.scene.add(lowerRiver.mesh);

// 5. Open Architectural Sanctuary Pavilion (Hero Root) + Interior IBL Probe
const sanctuaryX = 6.2;
const sanctuaryZ = 1.5;
const plateauY = terrain.sampleHeight(sanctuaryX, sanctuaryZ);

const heroRoot = new THREE.Group();
heroRoot.name = 'sanctuary_pavilion';
heroRoot.position.set(sanctuaryX, plateauY, sanctuaryZ);
heroRoot.userData.stageblock = { role: 'hero' };
stage.scene.add(heroRoot);

const travertineMat = createMaterialRecipe('polished-marble-sss', {
  color: '#ebe2d4',
  roughness: 0.34,
  clearcoat: 0.2,
  clearcoatRoughness: 0.26,
  envMapIntensity: 0.88,
  name: 'sanctuary_travertine',
});
const darkBasaltMat = new THREE.MeshStandardMaterial({
  color: '#46494f',
  roughness: 0.6,
  metalness: 0.1,
  name: 'sanctuary_basalt',
});
const roofStoneMat = new THREE.MeshStandardMaterial({
  color: '#5a554e',
  roughness: 0.68,
  metalness: 0.06,
  side: THREE.DoubleSide,
  name: 'sanctuary_roof_slate',
});
const bronzeMat = new THREE.MeshStandardMaterial({
  color: '#d8a657',
  roughness: 0.15,
  metalness: 0.94,
  envMapIntensity: 1.4,
  name: 'sanctuary_bronze',
});
const crystalOrbMat = createMaterialRecipe('glazed-candy', {
  color: '#ff9e44',
  roughness: 0.06,
  clearcoat: 1.0,
  clearcoatRoughness: 0.04,
  envMapIntensity: 1.4,
  name: 'sanctuary_amber_orb',
});

// Stepped plinth grounded solidly on the flattened plateau
const lowerPlinth = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.34, 7.0), darkBasaltMat);
lowerPlinth.position.y = 0.03;
lowerPlinth.castShadow = false;
lowerPlinth.receiveShadow = true;
heroRoot.add(lowerPlinth);

const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.24, 5.9), travertineMat);
upperDeck.position.y = 0.32;
upperDeck.castShadow = false;
upperDeck.receiveShadow = true;
heroRoot.add(upperDeck);

const deckTopY = 0.44;
const pierOffset = 2.25;
const pierHeight = 3.1;

// Four corner stone piers rendered as 3 InstancedMeshes to keep draw calls lean
const pierOffsets: Array<[number, number]> = [
  [-pierOffset, -pierOffset],
  [pierOffset, -pierOffset],
  [-pierOffset, pierOffset],
  [pierOffset, pierOffset],
];

const pierBases = new THREE.InstancedMesh(new THREE.BoxGeometry(0.68, 0.22, 0.68), darkBasaltMat, 4);
const pierShafts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, pierHeight, 0.5), travertineMat, 4);
const pierCaps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.2, 0.7), darkBasaltMat, 4);
pierBases.castShadow = false;
pierBases.receiveShadow = true;
pierShafts.castShadow = true;
pierShafts.receiveShadow = true;
pierCaps.castShadow = false;
pierCaps.receiveShadow = true;

const dummy = new THREE.Object3D();
for (let i = 0; i < pierOffsets.length; i++) {
  const [px, pz] = pierOffsets[i];
  dummy.position.set(px, deckTopY + 0.11, pz);
  dummy.updateMatrix();
  pierBases.setMatrixAt(i, dummy.matrix);

  dummy.position.set(px, deckTopY + 0.22 + pierHeight * 0.5, pz);
  dummy.updateMatrix();
  pierShafts.setMatrixAt(i, dummy.matrix);

  dummy.position.set(px, deckTopY + 0.22 + pierHeight + 0.1, pz);
  dummy.updateMatrix();
  pierCaps.setMatrixAt(i, dummy.matrix);
}
heroRoot.add(pierBases, pierShafts, pierCaps);

// Four open arches spanning cleanly between the 0.5m corner piers (inner face at +-2.0m)
const archSides: Array<{ pos: [number, number, number]; rotY: number }> = [
  { pos: [0, deckTopY, pierOffset], rotY: 0 },
  { pos: [0, deckTopY, -pierOffset], rotY: Math.PI },
  { pos: [pierOffset, deckTopY, 0], rotY: Math.PI / 2 },
  { pos: [-pierOffset, deckTopY, 0], rotY: -Math.PI / 2 },
];

for (const side of archSides) {
  const arch = createArch({
    style: 'semicircular',
    span: 4.0,
    height: pierHeight + 0.42,
    depth: 0.44,
    thickness: 0.34,
    includePiers: true,
    includeKeystone: true,
    material: travertineMat,
  });
  delete arch.userData.stageblock;
  const keystone = arch.getObjectByName('arch_keystone') as THREE.Mesh | undefined;
  if (keystone) {
    keystone.material = bronzeMat;
  }
  const impL = arch.getObjectByName('arch_impost_left') as THREE.Mesh | undefined;
  const impR = arch.getObjectByName('arch_impost_right') as THREE.Mesh | undefined;
  if (impL) impL.castShadow = false;
  if (impR) impR.castShadow = false;
  arch.position.set(side.pos[0], side.pos[1], side.pos[2]);
  arch.rotation.y = side.rotY;
  heroRoot.add(arch);
}

// Sculpted perimeter cornice + tiered oculus roof
const corniceY = deckTopY + pierHeight + 0.5;
const cornicePath = [
  new THREE.Vector3(-2.75, 0, -2.75),
  new THREE.Vector3(2.75, 0, -2.75),
  new THREE.Vector3(2.75, 0, 2.75),
  new THREE.Vector3(-2.75, 0, 2.75),
];
const cornice = createMolding({
  profile: 'cornice',
  width: 0.32,
  height: 0.32,
  path: cornicePath,
  closed: true,
  material: travertineMat,
});
delete cornice.userData.stageblock;
cornice.position.y = corniceY;
heroRoot.add(cornice);

const roofLower = new THREE.Mesh(
  new THREE.CylinderGeometry(1.85, 3.28, 0.68, 4, 1, true),
  roofStoneMat,
);
roofLower.position.y = corniceY + 0.62;
roofLower.rotation.y = Math.PI / 4;
roofLower.castShadow = true;
roofLower.receiveShadow = true;
heroRoot.add(roofLower);

const oculusCrown = new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.11, 14, 36), bronzeMat);
oculusCrown.rotation.x = Math.PI / 2;
oculusCrown.position.y = corniceY + 0.96;
oculusCrown.castShadow = false;
heroRoot.add(oculusCrown);

// Interior centerpiece: carved altar + reflective metallic bronze astrolabe
const interiorGroup = new THREE.Group();
interiorGroup.name = 'sanctuary_interior_artifacts';
heroRoot.add(interiorGroup);

const altarBase = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.82, 0.76, 24), darkBasaltMat);
altarBase.position.y = deckTopY + 0.38;
altarBase.castShadow = true;
altarBase.receiveShadow = true;
interiorGroup.add(altarBase);

const altarCap = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.7, 0.12, 24), bronzeMat);
altarCap.position.y = deckTopY + 0.82;
altarCap.castShadow = false;
altarCap.receiveShadow = true;
interiorGroup.add(altarCap);

// Bronze pedestal stem & stationary meridian cradle supporting the spinning astrolabe
const cradleStem = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.12, 0.24, 16), bronzeMat);
cradleStem.position.y = deckTopY + 0.96;
cradleStem.castShadow = true;
interiorGroup.add(cradleStem);

const cradleArc = new THREE.Mesh(
  new THREE.TorusGeometry(0.59, 0.03, 12, 40, Math.PI * 1.25),
  bronzeMat,
);
cradleArc.position.y = deckTopY + 1.56;
cradleArc.rotation.z = -Math.PI * 1.125;
cradleArc.castShadow = true;
interiorGroup.add(cradleArc);

const astrolabeGroup = new THREE.Group();
astrolabeGroup.position.y = deckTopY + 1.56;
interiorGroup.add(astrolabeGroup);

const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.042, 16, 48), bronzeMat);
ringOuter.castShadow = true;
astrolabeGroup.add(ringOuter);

const ringMid = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.034, 16, 42), bronzeMat);
ringMid.rotation.set(0.65, 0.45, 0.2);
ringMid.castShadow = true;
astrolabeGroup.add(ringMid);

const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.026, 14, 36), bronzeMat);
ringInner.rotation.set(-0.5, 0.8, 0.6);
ringInner.castShadow = true;
astrolabeGroup.add(ringInner);

const coreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 32, 24), crystalOrbMat);
coreOrb.castShadow = true;
astrolabeGroup.add(coreOrb);

// Warm interior bounce + altar glow light inside pavilion
const sanctuaryBounceLight = new THREE.HemisphereLight('#ffd89c', '#5b4331', 0.88);
sanctuaryBounceLight.position.set(sanctuaryX, plateauY + 3.2, sanctuaryZ);
stage.scene.add(sanctuaryBounceLight);

const sanctuaryCoreLight = new THREE.PointLight('#ffb76b', 3.6, 8.8, 1.5);
sanctuaryCoreLight.position.set(sanctuaryX, plateauY + deckTopY + 1.65, sanctuaryZ);
stage.scene.add(sanctuaryCoreLight);

// 6. Grounded Branching Trees & Sculpted River Boulders
function createBoulderMesh(radius: number, seed: number, colorHex: string): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      0.84 +
      0.24 * Math.sin(v.x * 3.1 + seed) * Math.cos(v.z * 2.7 - seed * 0.5) +
      0.1 * Math.cos(v.y * 4.3 + seed * 1.7);
    v.multiplyScalar(n);
    v.y *= 0.72;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.86,
    metalness: 0.03,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const boulderSpecs: Array<{ x: number; z: number; r: number; seed: number; color: string }> = [
  { x: -9.5, z: -5.4, r: 1.35, seed: 11, color: '#6b6f75' },
  { x: -2.4, z: -5.5, r: 1.12, seed: 23, color: '#707378' },
  { x: -8.6, z: 0.2, r: 0.92, seed: 37, color: '#64686d' },
  { x: -0.9, z: 4.8, r: 0.8, seed: 41, color: '#6d7074' },
  { x: -7.0, z: 8.6, r: 0.95, seed: 53, color: '#67696d' },
  { x: -1.4, z: 10.6, r: 0.85, seed: 67, color: '#73706a' },
  { x: -9.8, z: -14.2, r: 1.2, seed: 79, color: '#5f6369' },
  { x: -4.2, z: -14.8, r: 1.1, seed: 83, color: '#63666c' },
];

function minTerrainUnderFootprint(x: number, z: number, r: number): number {
  const s = r * 0.72;
  return Math.min(
    terrain.sampleHeight(x, z),
    terrain.sampleHeight(x + s, z),
    terrain.sampleHeight(x - s, z),
    terrain.sampleHeight(x, z + s),
    terrain.sampleHeight(x, z - s),
  );
}

for (let i = 0; i < boulderSpecs.length; i++) {
  const b = boulderSpecs[i];
  const boulder = createBoulderMesh(b.r, b.seed, b.color);
  boulder.name = `river_boulder_${i}`;
  const minH = minTerrainUnderFootprint(b.x, b.z, b.r);
  boulder.position.set(b.x, minH + b.r * 0.08, b.z);
  boulder.rotation.y = b.seed * 0.4;
  boulder.userData.stageblock = {
    role: 'prop',
    relation: { kind: 'embeddedIn', targetName: 'stageblock_terrain', depth: 0.45 },
  };
  stage.scene.add(boulder);
}

// Stepping stones grounded cleanly along the flat sanctuary approach
const stepStones: Array<[number, number, number]> = [
  [1.95, 1.5, 0.48],
  [0.75, 1.85, 0.45],
];
for (let i = 0; i < stepStones.length; i++) {
  const [sx, sz, sr] = stepStones[i];
  const stone = new THREE.Mesh(
    new THREE.CylinderGeometry(sr, sr * 1.12, 0.18, 12),
    darkBasaltMat,
  );
  stone.name = `stepping_stone_${i}`;
  stone.position.set(sx, terrain.sampleHeight(sx, sz) + 0.04, sz);
  stone.castShadow = false;
  stone.receiveShadow = true;
  stone.userData.stageblock = {
    role: 'prop',
    relation: { kind: 'embeddedIn', targetName: 'stageblock_terrain', depth: 0.08 },
  };
  stage.scene.add(stone);
}

const treeSpecs: Array<{
  style: 'oak' | 'pine' | 'birch';
  x: number;
  z: number;
  height: number;
  seed: number;
}> = [
  { style: 'oak', x: 14.5, z: -4.2, height: 6.5, seed: 101 },
  { style: 'birch', x: 15.2, z: 5.8, height: 5.8, seed: 202 },
  { style: 'pine', x: -14.2, z: -14.5, height: 8.0, seed: 303 },
  { style: 'pine', x: 1.5, z: -15.5, height: 7.4, seed: 404 },
  { style: 'oak', x: -14.5, z: 4.5, height: 6.2, seed: 505 },
  { style: 'birch', x: -12.0, z: 15.0, height: 5.4, seed: 606 },
  { style: 'pine', x: 17.5, z: -14.5, height: 8.4, seed: 707 },
];

for (let i = 0; i < treeSpecs.length; i++) {
  const t = treeSpecs[i];
  const tree = createBranchingTree({
    style: t.style,
    seed: t.seed,
    height: t.height,
    levels: 3,
    branchFactor: 3,
    radialSegments: 7,
  });
  tree.name = `valley_tree_${i}_${t.style}`;
  const y = terrain.sampleHeight(t.x, t.z);
  tree.position.set(t.x, y - 0.16, t.z);
  tree.rotation.y = (t.seed % 12) * 0.5;
  tree.userData.stageblock = {
    role: 'foliage',
    boundsShape: 'cylinder',
    relation: { kind: 'embeddedIn', targetName: 'stageblock_terrain', depth: 0.2 },
  };
  stage.scene.add(tree);
}

// 7. GPU Particles & Ambient Life (Waterfall Spray + River Fireflies + Drifting Leaves)
const sprayFx = createParticleSystem({
  preset: 'spray',
  count: 150,
  shape: {
    kind: 'disc',
    center: [-6.2, plungeY + 0.38, -4.8],
    radius: 2.8,
  },
  size: 0.54,
  opacity: 0.5,
  speed: 1.05,
  name: 'waterfall_spray_fx',
});
stage.scene.add(sprayFx.mesh);

const firefliesFx = createParticleSystem({
  preset: 'fireflies',
  count: 120,
  shape: {
    kind: 'spline',
    points: lowerRiverPoints.map((p) => new THREE.Vector3(p.x, p.y + 0.72, p.z)),
    radius: 2.2,
  },
  size: 0.19,
  opacity: 0.9,
  speed: 0.9,
  name: 'river_fireflies_fx',
});
stage.scene.add(firefliesFx.mesh);

const leavesFx = createParticleSystem({
  preset: 'leaves',
  count: 85,
  shape: {
    kind: 'box',
    center: [12.5, plateauY + 3.2, 1.5],
    size: [10, 4.5, 13],
  },
  size: 0.24,
  opacity: 0.88,
  speed: 0.85,
  name: 'canopy_leaves_fx',
});
stage.scene.add(leavesFx.mesh);

// 8. Cascaded Shadow Maps (sourceLight mirrored & muted cleanly, chaining terrain shaders)
const csm = createCascadedShadows(stage, {
  sourceLight: sky.sunLight,
  cascades: 3,
  maxFar: 110,
  mode: 'practical',
  shadowMapSize: 2048,
  shadowBias: -0.0003,
  shadowNormalBias: 0.025,
  shadowRadius: 2.0,
  fade: true,
  autoSetupScene: true,
  autoUpdate: false,
});

// 9. Interior Reflection Probe Controller (captures sanctuary architecture + warm interior light)
const probePos = new THREE.Vector3(sanctuaryX, plateauY + deckTopY + 1.6, sanctuaryZ);
const probeController = createProbeController(stage, {
  probes: [
    {
      id: 'sanctuary_interior',
      position: probePos,
      resolution: 128,
      near: 0.2,
      far: 90,
      intensity: 1.15,
      volume: {
        kind: 'sphere',
        center: probePos,
        radius: 5.5,
        transitionMeters: 2.5,
      },
      excludeAtmosphere: false,
    },
  ],
  autoBake: false,
  driveSceneEnvironment: false,
  interiorBounceLight: sanctuaryBounceLight,
});
probeController.bakeAll();
probeController.bindObject(heroRoot, 'sanctuary_interior');
probeController.update(probePos);

// Keep hero focus locked on the Sanctuary Pavilion across orbit angles
stage.setDofFocus(heroRoot);

// 10. Camera Framing, OrbitControls & Director Lens
// Framed so Waterfall + Plunge Pool + Foreground River sit clearly on the left and full Sanctuary Pavilion on the right
stage.camera.position.set(8.8, 6.8, 19.2);
const controls = new OrbitControls(stage.camera, stage.renderer.domElement);
controls.target.set(1.0, plateauY + 1.25, -0.8);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 4.0;
controls.maxDistance = 48.0;
controls.update();

stage.onTick((dt, elapsed) => {
  sky.update(dt, elapsed);
  upperRiver.update(dt, elapsed);
  waterfall.update(dt, elapsed);
  lowerRiver.update(dt, elapsed);
  sprayFx.update(dt, elapsed);
  firefliesFx.update(dt, elapsed);
  leavesFx.update(dt, elapsed);

  ringOuter.rotation.y = elapsed * 0.25;
  ringMid.rotation.x = 0.65 + elapsed * 0.35;
  ringInner.rotation.z = 0.6 + elapsed * 0.45;

  controls.update();
  csm.update();
  probeController.update(stage.camera.position);
});

attachDirectorLens(stage, { heroRoot });

stage.start();
