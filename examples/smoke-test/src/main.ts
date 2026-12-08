import * as THREE from 'three';
import {
  createStage,
  createCoupledRig,
  applySurfaceWeathering,
  createWater,
  attachDirectorLens,
} from './stagecraft/index';
import {
  place,
  span,
  embed,
  scatter,
  fitShadowFrustum,
  createObstacleSafeOrbit,
  setStagecraftMeta,
} from '@stagecraft/layout';

const container = document.getElementById('app') ?? document.body;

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
  bloomStrength: 0.22,
  shadows: true,
});

const rig = createCoupledRig(stage, {
  preset: 'golden-hour',
  sunAzimuthDeg: 38,
  sunElevationDeg: 18,
  hdriUrl: '/assets/belfast_sunset_puresky.hdr',
});

rig.addVolumetricShaft({
  origin: [2.6, 6.8, -3.2],
  length: 11.0,
  topRadius: 0.95,
  bottomRadius: 2.8,
  opacity: 0.14,
});

// Load real Poly Haven CC0 WebP PBR maps (rustic_stone_wall_02)
const texLoader = new THREE.TextureLoader();
const stoneDiff = texLoader.load('/assets/rustic_stone_wall_02/rustic_stone_wall_02_diff.webp');
stoneDiff.colorSpace = THREE.SRGBColorSpace;
const stoneNor = texLoader.load('/assets/rustic_stone_wall_02/rustic_stone_wall_02_nor_gl.webp');
stoneNor.colorSpace = THREE.NoColorSpace;
const stoneArm = texLoader.load('/assets/rustic_stone_wall_02/rustic_stone_wall_02_arm.webp');
stoneArm.colorSpace = THREE.NoColorSpace;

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
    heightBand: { level: 0, height: 0.55, tint: '#1f2326', roughness: 0.14 },
    slopeBlend: { topColor: '#5c6648', topRoughness: 0.88, threshold: 0.65 },
    macroVariation: { scale: 0.25, strength: 0.14 },
  },
);

const terrainMat = applySurfaceWeathering(
  new THREE.MeshStandardMaterial({
    color: '#8f887d',
    map: stoneDiff,
    normalMap: stoneNor,
    aoMap: stoneArm,
    roughnessMap: stoneArm,
    roughness: 1.0,
    metalness: 0.0,
  }),
  {
    triplanar: { scale: 0.28 },
    heightBand: { level: 0, height: 0.45, tint: '#1b2226', roughness: 0.2 },
    slopeBlend: { topColor: '#4c593c', topRoughness: 0.9, threshold: 0.72 },
    macroVariation: { scale: 0.14, strength: 0.16 },
  },
);

// Sculpted basin terrain: submerged pool floor inside r < 7.5m, dry shore banks outside
const terrainGeo = new THREE.PlaneGeometry(46, 46, 72, 72);
terrainGeo.rotateX(-Math.PI / 2);
const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
for (let i = 0; i < posAttr.count; i++) {
  const x = posAttr.getX(i);
  const z = posAttr.getZ(i);
  const r = Math.hypot(x, z);
  const bank = THREE.MathUtils.smoothstep(r, 6.2, 10.4);
  const ripple = Math.sin(x * 0.26) * Math.cos(z * 0.24) * 0.14 * bank;
  const y = THREE.MathUtils.lerp(-0.46, 0.42, bank) + ripple + Math.max(0, r - 14) * 0.05;
  posAttr.setY(i, y);
}
terrainGeo.computeVertexNormals();
const terrain = new THREE.Mesh(terrainGeo, terrainMat);
terrain.name = 'basin_terrain';
terrain.receiveShadow = true;
setStagecraftMeta(terrain, { role: 'terrain' });
stage.scene.add(terrain);

// Reflective pool water at y = 0
const water = createWater({
  mode: 'reflective-pool',
  waterLevel: 0,
  size: [18, 18],
  deepColor: '#0c1820',
  shallowColor: '#1d3944',
  roughness: 0.08,
  waveSpeed: 0.55,
  waveScale: 1.35,
  caustics: true,
  shoreFoam: true,
  sunDirection: rig.sunDirection,
  sunColor: rig.sunLight.color,
});
water.mesh.name = 'reflective_pool';
setStagecraftMeta(water.mesh, { role: 'water' });
stage.scene.add(water.mesh);
stage.onTick((dt, elapsed) => water.update(dt, elapsed));

// Hero stone pavilion: plinth + two piers + capitals + spanned lintel + altar
const heroRoot = new THREE.Group();
heroRoot.name = 'hero_pavilion';
stage.scene.add(heroRoot);

const makeStoneBox = (name: string, w: number, h: number, d: number): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stoneMat);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  heroRoot.add(mesh);
  return mesh;
};

const plinth = makeStoneBox('hero_plinth', 5.4, 0.92, 3.6);
embed(plinth).into(terrain, { x: 0, z: 0, depth: 0.12, role: 'hero' });

const pierLeft = makeStoneBox('pier_left', 0.78, 2.85, 0.78);
place(pierLeft).on(plinth, { x: -1.65, z: 0, role: 'hero' });

const pierRight = makeStoneBox('pier_right', 0.78, 2.85, 0.78);
place(pierRight).on(plinth, { x: 1.65, z: 0, role: 'hero' });

const capLeft = makeStoneBox('cap_left', 0.96, 0.52, 0.96);
place(capLeft).on(pierLeft, { x: -1.65, z: 0, role: 'support' });

const capRight = makeStoneBox('cap_right', 0.96, 0.52, 0.96);
place(capRight).on(pierRight, { x: 1.65, z: 0, role: 'support' });

const lintel = makeStoneBox('spanned_lintel', 1.0, 0.52, 0.88);
span(lintel).between(capLeft, capRight, { axis: 'x', scaleToFit: true, pad: 0.48, role: 'support' });

const altar = makeStoneBox('center_altar', 1.15, 0.54, 0.8);
place(altar).on(plinth, { x: 0, z: 0, role: 'hero' });

// Obstacle-safe cinematic orbit camera
stage.camera.position.set(6.4, 3.1, 9.8);
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 1.75, z: 0 },
  fov: 38,
  minFloorY: 0.55,
  minDistance: 4.5,
  maxDistance: 24,
  colliders: [plinth, pierLeft, pierRight],
  clearance: 0.45,
});
stage.onTick(() => orbit.update());

// Fit shadow frustum initially for the architectural hero
fitShadowFrustum(rig.sunLight, [heroRoot], { padding: 3.5, texelSnap: true });

// Load real Poly Haven boulder_01.glb + scatter shoreline stones avoiding hero bounds
async function populateProps(): Promise<void> {
  const gltf = await stage.gltfLoader.loadAsync('/assets/boulder_01.glb');
  const boulderA = gltf.scene;
  boulderA.name = 'boulder_west';
  boulderA.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  stage.scene.add(boulderA);
  embed(boulderA).into(terrain, { x: -5.6, z: 3.8, depth: 0.36, alignNormal: 0.35, role: 'prop' });

  const boulderB = boulderA.clone(true);
  boulderB.name = 'boulder_east';
  boulderB.scale.setScalar(0.84);
  boulderB.rotation.y = 1.9;
  stage.scene.add(boulderB);
  embed(boulderB).into(terrain, { x: 6.0, z: -3.2, depth: 0.38, alignNormal: 0.35, role: 'prop' });

  // Scattered shoreline cobbles via deterministic Bridson Poisson-disk scatter
  const cobbleGeo = new THREE.DodecahedronGeometry(0.24, 1);
  cobbleGeo.scale(1.15, 0.62, 0.95);
  const cobbleTemplate = new THREE.Mesh(cobbleGeo, stoneMat);
  const cobbles = scatter(
    cobbleTemplate,
    { minX: -14.5, maxX: 14.5, minZ: -14.5, maxZ: 14.5 },
    {
      count: 42,
      minSpacing: 1.6,
      seed: 108,
      surface: terrain,
      avoid: [heroRoot, water.mesh, boulderA, boulderB],
      avoidPadding: 0.7,
      scaleRange: [0.7, 1.45],
      yawJitter: true,
      alignNormal: 0.4,
      sink: 0.08,
      role: 'prop',
      name: 'shore_cobbles',
    },
  );
  stage.scene.add(cobbles);

  orbit.setColliders([plinth, pierLeft, pierRight, boulderA, boulderB]);
  fitShadowFrustum(rig.sunLight, [heroRoot, boulderA, boulderB], { padding: 2.5, texelSnap: true });
}

void populateProps();

// Director's Lens (zero overhead when ?lens is unset; ?lens=sheet renders 5-panel + HUD)
attachDirectorLens(stage, { heroRoot });

stage.start();
