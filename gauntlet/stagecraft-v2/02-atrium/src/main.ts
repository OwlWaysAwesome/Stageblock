import { createObstacleSafeOrbit, fitShadowFrustum } from '@stagecraft/layout';
import { attachDirectorLens, createStage, createWater } from './stagecraft';
import { createAtriumMaterials } from './materials';
import { buildAtriumArchitecture } from './architecture';
import { buildDaisAndMonolith, DAIS_CENTER_Z } from './monolith';
import { buildAtriumLighting } from './lighting';

const container = document.getElementById('app') ?? document.body;

// 1) Boot Stagecraft Stage (AgXToneMapping, half-res GTAO, NaN-safe HDR bloom, multi-pass telemetry)
const stage = createStage({
  container,
  fov: 38,
  near: 0.15,
  far: 260,
  exposure: 1.04,
  maxDpr: 2,
  gtao: true,
  gtaoScale: 0.5,
  bloom: true,
  bloomThreshold: 1.15,
  bloomStrength: 0.22,
  bloomRadius: 0.45,
  shadows: true,
});

// 2) Load CC0 Poly Haven 1K WebP PBR texture sets & world-space weathering shaders
const materials = createAtriumMaterials(stage.renderer);

// 3) Build monumental brutalist concrete atrium architecture (basin, recessed niches, angled piers, skylight)
const architecture = buildAtriumArchitecture(stage.scene, materials);

// 4) Build raised stone dais, ceremonial stepping slabs & hero weathered bronze monolith
const monolith = buildDaisAndMonolith(stage.scene, architecture.basinFloor, materials);

// 5) Build physically coupled overcast-mist lighting rig, skylight mist shafts & warm architectural uplights
const lighting = buildAtriumLighting(
  stage,
  materials,
  monolith.daisUpper,
  monolith.daisUplightCoords,
  architecture.nicheMounts,
);

// 6) Shallow dark reflective flooded floor (single shared-plane reflector at 0.5x scale)
const water = createWater({
  mode: 'reflective-pool',
  waterLevel: 0.0,
  size: [21.0, 26.8],
  deepColor: '#04070a',
  shallowColor: '#0e161d',
  roughness: 0.042,
  waveSpeed: 0.18,
  waveScale: 0.95,
  caustics: false,
  shoreFoam: false,
  opacity: 0.93,
  reflectionScale: 0.5,
  reflectionExcludeLayers: [2],
  sunDirection: lighting.rig.sunDirection,
  sunColor: '#dcecff',
});
water.mesh.position.z = -0.2;
stage.scene.add(water.mesh);

// 7) Tightly fit directional skylight shadow frustum around atrium roof, baffles, piers, dais & monolith
fitShadowFrustum(
  lighting.rig.sunLight,
  [...architecture.shadowCasters, ...monolith.shadowCasters],
  {
    padding: 1.2,
    nearMargin: 8.0,
    farMargin: 12.0,
    texelSnap: true,
  },
);

// 8) Set heroic monumental eye-level landing view framing skylight slot, piers, dais, monolith & flooded floor
stage.camera.position.set(1.25, 1.92, 11.90);

const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 3.45, z: DAIS_CENTER_Z - 0.7 },
  fov: 38,
  minFloorY: 0.55,
  minDistance: 4.2,
  maxDistance: 16.5,
  maxPolarAngle: Math.PI * 0.495,
  dampingFactor: 0.06,
  colliders: architecture.colliders,
  clearance: 0.55,
});

// 9) Attach Director's Lens (zero UI chrome & zero overhead when ?lens is absent)
const lens = attachDirectorLens(stage, {
  heroRoot: monolith.heroRoot,
  interiorSection: true,
});

// 10) Frame loop & clean lifecycle teardown
const unsubTick = stage.onTick((dt, elapsed) => {
  orbit.update();
  water.update(dt, elapsed);
  lighting.update(dt, elapsed);
});

stage.start();

window.addEventListener('beforeunload', () => {
  unsubTick();
  lens.dispose();
  orbit.dispose();
  water.dispose();
  lighting.dispose();
  monolith.dispose();
  architecture.dispose();
  materials.dispose();
  stage.dispose();
});
