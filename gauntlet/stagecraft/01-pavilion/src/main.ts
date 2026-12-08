import * as THREE from 'three';
import {
  createObstacleSafeOrbit,
  fitShadowFrustum,
  place,
} from '@stagecraft/layout';
import {
  attachDirectorLens,
  createCoupledRig,
  createStage,
  createWater,
} from './stagecraft';
import { createEnvironment } from './environment';
import { createPavilionMaterials } from './materials';
import { buildTravertinePavilion } from './pavilion';

async function boot(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1) Boot Stagecraft renderer, AgX post-processing, half-res GTAO, NaN-safe bloom, Meshopt GLTFLoader
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 450,
    exposure: 0.98,
    maxDpr: 2,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.05,
    bloomStrength: 0.28,
    bloomRadius: 0.52,
    shadows: true,
  });

  // 2) Physically coupled golden-hour lighting rig + real CC0 1K golden sunset HDRI for PMREM IBL.
  // hdriBackground: false keeps Stagecraft's crisp coupled golden-hour sky dome (eliminating blurry
  // 1K photo horizon artifacts) while real HDRI PMREM enriches metallic bronze & water speculars.
  // Sun azimuth 58° / elevation 58° cross-lights the fluted colonnade and drives the dramatic
  // oculus sunlight shaft diagonally onto the sunken bronze basin.
  const rig = createCoupledRig(stage, {
    preset: 'golden-hour',
    sunAzimuthDeg: 58,
    sunElevationDeg: 57,
    sunColor: '#ffae52',
    sunIntensity: 4.5,
    skyTopColor: '#122952',
    skyHorizonColor: '#f0944d',
    groundColor: '#36271c',
    fogColor: '#c48556',
    fogDensity: 0.0048,
    hdriUrl: './assets/camdeboo_road.hdr',
    hdriBackground: false,
    envIntensity: 0.44,
    exposure: 0.98,
    shadowMapSize: 2048,
    shadowFrustumSize: 22,
  });
  rig.hemiLight.intensity = 0.38;

  // 3) Real CC0 1K WebP PBR materials enhanced with world-space surface weathering
  const materials = createPavilionMaterials(stage.renderer);

  // 4) Hilltop belvedere courtyard, rolling Mediterranean terrain, instanced props & cypresses
  const env = createEnvironment(materials);
  stage.scene.add(env.terrainGroup);
  stage.scene.add(env.propsGroup);
  stage.scene.add(env.foliageGroup);

  // 5) Monumental travertine pavilion grounded cleanly onto the flagstone courtyard
  const pavilion = buildTravertinePavilion(materials);
  stage.scene.add(pavilion.heroRoot);
  place(pavilion.heroRoot).on(env.courtyardMesh, {
    x: 0,
    z: 0,
    sink: 0.04,
    role: 'hero',
  });

  const pavilionOffsetY = pavilion.heroRoot.position.y;
  const oculusOrigin = pavilion.oculusCenter.clone();
  oculusOrigin.y += pavilionOffsetY;
  const basinWaterY = pavilion.waterLevel + pavilionOffsetY;

  // 6) Planar reflective water pool inside the sunken bronze basin, coupled to rig.sunDirection
  const basinWater = createWater({
    mode: 'reflective-pool',
    waterLevel: basinWaterY,
    size: { radius: pavilion.basinWaterRadius },
    deepColor: '#181008',
    shallowColor: '#8d5e26',
    roughness: 0.055,
    waveSpeed: 0.35,
    waveScale: 1.85,
    caustics: true,
    shoreFoam: false,
    reflectionTextureSize: 512,
    sunDirection: rig.sunDirection,
    sunColor: '#ffcf86',
    opacity: 0.84,
  });
  stage.scene.add(basinWater.mesh);

  // 7) Dramatic dual-layer sun-coupled volumetric shafts pouring through the central oculus.
  // Workaround for rig.ts AdditiveBlending double-alpha attenuation (fragment outputs uColor * alpha
  // while default AdditiveBlending multiplies RGB by alpha again): enable premultipliedAlpha on each
  // shaft material so linear HDR golden light adds cleanly without alpha-squared dimming.
  const beamLength = (oculusOrigin.y - basinWaterY) / Math.max(rig.sunDirection.y, 0.25) + 0.35;
  const outerShaft = rig.addVolumetricShaft({
    origin: oculusOrigin,
    length: beamLength,
    topRadius: pavilion.oculusRadius - 0.08,
    bottomRadius: pavilion.oculusRadius + 0.52,
    color: '#ffbe66',
    opacity: 0.26,
    fresnelPower: 1.85,
  });
  const coreShaft = rig.addVolumetricShaft({
    origin: oculusOrigin,
    length: beamLength - 0.1,
    topRadius: pavilion.oculusRadius * 0.64,
    bottomRadius: pavilion.oculusRadius * 0.88,
    color: '#ffe6ad',
    opacity: 0.28,
    fresnelPower: 2.35,
  });
  for (const shaft of [outerShaft, coreShaft]) {
    const mat = shaft.material as THREE.ShaderMaterial;
    mat.premultipliedAlpha = true;
    mat.needsUpdate = true;
  }

  // Coupled oculus spotlight locked strictly to -rig.sunDirection to splash rich golden speculars
  // onto the sunken bronze basin, medallion, and water ripples where the shaft strikes
  const oculusSpot = new THREE.SpotLight('#ffca7a', 48, 16, Math.PI * 0.22, 0.55, 1.45);
  oculusSpot.name = 'oculus_coupled_sun_pool';
  oculusSpot.position.copy(oculusOrigin);
  oculusSpot.target.position
    .copy(oculusOrigin)
    .addScaledVector(rig.sunDirection, -beamLength);
  oculusSpot.castShadow = false;
  stage.scene.add(oculusSpot);
  stage.scene.add(oculusSpot.target);

  // Floating golden dust motes illuminated inside the oculus light shaft
  const dustMotes = env.createSunbeamMotes(
    oculusOrigin,
    rig.sunDirection,
    beamLength - 0.25,
    pavilion.oculusRadius - 0.12,
    pavilion.oculusRadius + 0.32,
  );
  stage.scene.add(dustMotes.points);

  // Warm golden bounce light reflecting upward from the sunlit bronze basin into the coffered dome
  const basinBounceLight = new THREE.PointLight('#ffad48', 3.4, 12.5, 1.65);
  basinBounceLight.name = 'bronze_basin_bounce_fill';
  basinBounceLight.position.set(0, basinWaterY + 0.68, 0);
  stage.scene.add(basinBounceLight);

  // 8) Fit tight texel-snapped directional shadow frustum around the pavilion and courtyard props
  fitShadowFrustum(rig.sunLight, [pavilion.heroRoot, env.propsGroup], {
    padding: 2.2,
    texelSnap: true,
  });

  // 9) Monumental hero camera framing & smooth obstacle-safe orbit controls
  // Frames all 8 hero corners cleanly (visibleCornerRatio = 1.0) while preserving the monumental
  // architectural vantage showing the sunset sky, coffered dome, diagonal oculus shaft, and bronze basin.
  stage.camera.position.set(-13.8, 3.25, 18.4);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0, y: 3.2, z: 0 },
    fov: 38,
    minFloorY: 0.65,
    minDistance: 6.5,
    maxDistance: 44,
    maxPolarAngle: Math.PI * 0.485,
    dampingFactor: 0.055,
    colliders: [pavilion.colliderGroup, ...env.propColliders],
    clearance: 0.45,
  });

  // 10) Attach Director's Lens (zero overhead & zero UI chrome on default URL without ?lens=...)
  const lens = attachDirectorLens(stage, { heroRoot: pavilion.heroRoot });

  stage.onTick((dt, elapsed) => {
    orbit.update();
    basinWater.update(dt, elapsed);
    dustMotes.update(dt, elapsed);
  });

  stage.start();
  void Promise.all([rig.ready, env.loadFoliage(stage.gltfLoader)]);

  window.addEventListener('beforeunload', () => {
    lens.dispose();
    orbit.dispose();
    basinWater.dispose();
    pavilion.dispose();
    env.dispose();
    materials.dispose();
    rig.dispose();
    stage.dispose();
  });
}

void boot();
