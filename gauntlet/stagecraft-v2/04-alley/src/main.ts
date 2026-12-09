import { fitShadowFrustum, createObstacleSafeOrbit } from '@stagecraft/layout';
import { createStage, createCoupledRig, attachDirectorLens } from './stagecraft';
import { createAlleyMaterials } from './textures';
import { createAlleyGround } from './alleyGround';
import { createAlleyArchitecture } from './architecture';
import { createAlleyAtmosphere } from './atmosphere';
import { createAlleyProps } from './props';

const container = document.getElementById('app') ?? document.body;

// 1) Boot Stagecraft renderer, AgX post stack, half-res GTAO, NaN-safe HDR sanitize & Meshopt GLTF loader
const stage = createStage({
  container,
  fov: 38,
  near: 0.12,
  far: 260,
  exposure: 0.96,
  gtao: true,
  gtaoScale: 0.5,
  bloom: true,
  bloomThreshold: 1.15,
  bloomStrength: 0.3,
  bloomRadius: 0.5,
  shadows: true,
});

// Enable layer 2 on main camera so drifting mist & midnight rain render in HERO while excluded from puddle Reflector
stage.camera.layers.enable(2);
// Elevated upper-alley vantage looking right down the wet cobbled stone steps into lantern corridor & puddles
stage.camera.position.set(0.2, 3.68, 10.95);

// 2) Coupled nocturnal lighting rig with CC0 Poly Haven night street HDRI for PMREM IBL
const rig = createCoupledRig(stage, {
  preset: 'nocturnal-neon',
  sunAzimuthDeg: -14,
  sunElevationDeg: 46,
  sunColor: '#78a4f6',
  sunIntensity: 0.68,
  hemiIntensity: 0.2,
  skyTopColor: '#040814',
  skyHorizonColor: '#0f1a33',
  groundColor: '#0a0d14',
  fogColor: '#080e1f',
  fogDensity: 0.023,
  exposure: 0.96,
  envIntensity: 0.34,
  hdriUrl: '/assets/cobblestone_street_night.hdr',
  hdriBackground: false,
});

// 3) Materials (real CC0 Poly Haven 1K WebP PBR + Stagecraft surface weathering + backlit AgX warm emissives)
const materials = createAlleyMaterials(stage.renderer);

// 4) Sculpted wet cobbled stone steps + lower plaza recessed rain puddles (1 shared-plane Reflector)
const ground = createAlleyGround(materials, rig.sunDirection);
stage.scene.add(ground.group);

// 5) Dark weathered timber storefronts, overhanging tiled eaves, swaying paper lanterns & distant cyan-magenta neon
const arch = createAlleyArchitecture(materials);
stage.scene.add(arch.foregroundGroup);
stage.scene.add(arch.heroRoot);
stage.scene.add(arch.backdropGroup);

// 6) Midnight mist ribbons, subtle rain streaks, misty lantern halos & practical bounce lights
const atmo = createAlleyAtmosphere(rig, arch.lanternCenters, stage.renderer.getPixelRatio());
stage.scene.add(atmo.group);

// 7) Grounded CC0 Meshopt GLB props + carved stone lanterns & standing timber menu signboard
const props = createAlleyProps(stage, ground.terrainMesh, materials);
stage.scene.add(props.group);

// 8) Fit directional moonlight shadow frustum tightly around architecture and props
const shadowTargets = [arch.heroRoot, arch.foregroundGroup, arch.backdropGroup, props.group];
fitShadowFrustum(rig.sunLight, shadowTargets, { padding: 1.5, texelSnap: true });

void props.ready.then(() => {
  fitShadowFrustum(rig.sunLight, shadowTargets, { padding: 1.5, texelSnap: true });
});

// 9) Obstacle-safe smooth orbit controls guarded against storefront walls & floor
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0.0, y: 1.4, z: -2.8 },
  fov: 38,
  minFloorY: 0.65,
  minDistance: 3.4,
  maxDistance: 21.0,
  maxPolarAngle: Math.PI * 0.485,
  dampingFactor: 0.06,
  colliders: arch.wallColliders,
  clearance: 0.48,
});

// 10) Attach Director's Lens (zero overhead & zero UI chrome when ?lens is absent)
const lens = attachDirectorLens(stage, {
  heroRoot: arch.heroRoot,
});

// 11) Per-frame animation loop
stage.onTick((dt, elapsed) => {
  orbit.update();
  ground.puddleWater.update(dt, elapsed);
  arch.update(elapsed);
  atmo.update(elapsed);
});

stage.start();
void rig.ready;

// Clean teardown on Vite HMR
const viteHot = (import.meta as ImportMeta & { hot?: { dispose(cb: () => void): void } }).hot;
if (viteHot) {
  viteHot.dispose(() => {
    lens.dispose();
    orbit.dispose();
    props.dispose();
    atmo.dispose();
    arch.dispose();
    ground.dispose();
    materials.dispose();
    rig.dispose();
    stage.dispose();
  });
}
