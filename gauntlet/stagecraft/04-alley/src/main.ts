import * as THREE from 'three';
import { createObstacleSafeOrbit, fitShadowFrustum } from '@stagecraft/layout';
import {
  attachDirectorLens,
  createCoupledRig,
  createStage,
  createWater,
} from './stagecraft';
import { createAlleyMaterials } from './materials';
import { buildAlleyTerrain } from './alleyTerrain';
import { buildAlleyArchitecture } from './architecture';
import { buildAlleyLanterns } from './lanterns';
import { loadAndPlaceAlleyProps } from './props';
import { buildMidnightAtmosphere } from './atmosphere';

async function boot(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1. Stagecraft renderer, AgX tone mapping, half-res GTAO, NaN-safe HDR bloom, Meshopt GLTFLoader
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 180,
    exposure: 0.9,
    maxDpr: 2,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.15,
    bloomStrength: 0.28,
    bloomRadius: 0.45,
    shadows: true,
  });

  // 2. Coupled midnight moonlight + real CC0 night street PMREM IBL + deep indigo midnight fog
  const rig = createCoupledRig(stage, {
    preset: 'nocturnal-neon',
    sunAzimuthDeg: -162,
    sunElevationDeg: 36,
    sunColor: '#7ca8f5',
    sunIntensity: 0.65,
    skyTopColor: '#030610',
    skyHorizonColor: '#0c162d',
    groundColor: '#060912',
    fogColor: '#070d1b',
    fogDensity: 0.025,
    hdriUrl: '/assets/cobblestone_street_night.hdr',
    hdriBackground: false,
    envIntensity: 0.5,
    exposure: 0.9,
    shadowMapSize: 2048,
  });

  // Subtle coupled volumetric moonlight shaft slicing into the mid-alley mist
  rig.addVolumetricShaft({
    origin: [-0.9, 8.2, -5.8],
    length: 11.0,
    topRadius: 0.85,
    bottomRadius: 2.4,
    color: '#6e9ef0',
    opacity: 0.045,
    fresnelPower: 2.4,
  });

  // 3. PBR materials (CC0 Poly Haven 1K WebP maps + world-space Stagecraft weathering)
  const mats = createAlleyMaterials();

  // 4. Stepped rain-slicked cobblestone terrain & organic recessed puddle basins
  const terrain = buildAlleyTerrain(mats);
  stage.scene.add(terrain.group);

  // 5. Dark weathered timber storefronts, overhanging tiled eaves, overhead wires & distant cyan-magenta neon
  const arch = buildAlleyArchitecture(mats);
  stage.scene.add(arch.group);

  // 6. Hero focal group for Director's Lens framing & ortho views (mid-alley glowing lantern corridor + props)
  const heroRoot = new THREE.Group();
  heroRoot.name = 'midnight_alley_hero_focal';
  stage.scene.add(heroRoot);

  // 7. Swaying warm glowing paper lanterns hung cleanly under the awnings
  const lanterns = buildAlleyLanterns(arch.lanternMounts, mats);
  stage.scene.add(lanterns.group);
  heroRoot.add(lanterns.heroGroup);

  // 8. Two real planar reflective rain puddles catching warm lantern glow & distant cyan-magenta neon
  const midPuddle = createWater({
    mode: 'reflective-pool',
    waterLevel: terrain.midPuddleLevel,
    size: terrain.midPuddleSize,
    deepColor: '#040812',
    shallowColor: '#0e192e',
    roughness: 0.022,
    waveSpeed: 0.3,
    waveScale: 1.65,
    reflectionTextureSize: 512,
    sunDirection: rig.sunDirection,
    sunColor: '#a6ccff',
    opacity: 0.96,
  });
  midPuddle.mesh.position.set(
    terrain.midPuddleCenter[0],
    terrain.midPuddleLevel,
    terrain.midPuddleCenter[1],
  );
  midPuddle.mesh.name = 'rain_puddle_mid_landing';
  stage.scene.add(midPuddle.mesh);

  const plazaPuddle = createWater({
    mode: 'reflective-pool',
    waterLevel: terrain.plazaPuddleLevel,
    size: terrain.plazaPuddleSize,
    deepColor: '#040710',
    shallowColor: '#0d172c',
    roughness: 0.026,
    waveSpeed: 0.28,
    waveScale: 1.5,
    reflectionTextureSize: 512,
    sunDirection: rig.sunDirection,
    sunColor: '#a6ccff',
    opacity: 0.97,
  });
  plazaPuddle.mesh.position.set(
    terrain.plazaPuddleCenter[0],
    terrain.plazaPuddleLevel,
    terrain.plazaPuddleCenter[1],
  );
  plazaPuddle.mesh.name = 'rain_puddle_bottom_plaza';
  stage.scene.add(plazaPuddle.mesh);

  // 9. Drifting midnight mist & fine raindrop streaks
  const atmosphere = buildMidnightAtmosphere();
  stage.scene.add(atmosphere.group);

  // 10. Hero camera perched at the top of the cobbled steps looking down the descending lantern alleyway
  stage.camera.position.set(-0.22, 4.3, 7.6);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0.04, y: 1.85, z: -5.5 },
    fov: 38,
    minFloorY: 0.65,
    minDistance: 2.5,
    maxDistance: 16.5,
    maxPolarAngle: Math.PI * 0.492,
    dampingFactor: 0.06,
    colliders: [...arch.colliders, terrain.group],
    clearance: 0.45,
  });

  // 11. Director's Lens (zero overhead and zero UI chrome on default URL; active only with ?lens=...)
  const lens = attachDirectorLens(stage, { heroRoot });

  // 12. Per-frame animation loop
  stage.onTick((dt, elapsed) => {
    orbit.update();
    lanterns.update(elapsed);
    midPuddle.update(dt, elapsed);
    plazaPuddle.update(dt, elapsed);
    atmosphere.update(dt, elapsed);

    for (let i = 0; i < arch.norenCurtains.length; i++) {
      const n = arch.norenCurtains[i];
      n.mesh.rotation.x =
        n.baseRotX +
        Math.sin(elapsed * 1.45 + n.phase) * 0.055 +
        Math.sin(elapsed * 2.8 + n.phase) * 0.02;
    }

    if (arch.neonLights.length >= 2) {
      arch.neonLights[0].intensity = 22.0 + Math.sin(elapsed * 2.1) * 0.8;
      arch.neonLights[1].intensity = 20.0 + Math.sin(elapsed * 2.7 + 1.4) * 0.75;
    }
  });

  stage.start();

  const [, propsResult] = await Promise.all([
    rig.ready,
    loadAndPlaceAlleyProps(stage.gltfLoader, terrain.group),
  ]);
  stage.scene.add(propsResult.group);

  for (const item of propsResult.items) {
    if (item.name.startsWith('prop_mid_') || item.name.startsWith('prop_lower_')) {
      heroRoot.attach(item);
    }
  }

  fitShadowFrustum(rig.sunLight, [arch.group, heroRoot, propsResult.group], {
    padding: 1.5,
    texelSnap: true,
  });

  window.addEventListener('beforeunload', () => {
    lens.dispose();
    orbit.dispose();
    midPuddle.dispose();
    plazaPuddle.dispose();
    lanterns.dispose();
    atmosphere.dispose();
    rig.dispose();
    mats.dispose();
    stage.dispose();
  });
}

void boot();
