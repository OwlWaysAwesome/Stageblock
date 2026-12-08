import * as THREE from 'three';
import { createObstacleSafeOrbit, fitShadowFrustum } from '@stagecraft/layout';
import {
  attachDirectorLens,
  createCoupledRig,
  createStage,
  createWater,
} from './stagecraft';
import { createAtriumMaterials } from './materials';
import { createAtriumArchitecture, WALL_HEIGHT } from './atriumArchitecture';
import { createHeroMonolith } from './heroMonolith';

async function initAtriumScene(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1) Boot Stagecraft Stage (AgX, half-res GTAO, NaN-safe Bloom, Meshopt GLTFLoader)
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 180,
    exposure: 1.0,
    maxDpr: 2,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.12,
    bloomStrength: 0.28,
    bloomRadius: 0.52,
    shadows: true,
  });

  // 2) Coupled Moody Overcast Skylight Rig + CC0 Overcast Sky HDRI
  //    Keep ambient/IBL restrained so dramatic skylight + warm uplights sculpt the concrete atrium
  const rig = createCoupledRig(stage, {
    preset: 'overcast-mist',
    sunAzimuthDeg: 22,
    sunElevationDeg: 73,
    sunColor: '#cce2f5',
    sunIntensity: 4.5,
    skyTopColor: '#485d72',
    skyHorizonColor: '#9eb1c2',
    groundColor: '#0e1318',
    fogColor: '#1b242e',
    fogDensity: 0.0155,
    hdriUrl: '/assets/overcast_soil_puresky.hdr',
    hdriBackground: true,
    backgroundIntensity: 1.15,
    backgroundBlurriness: 0.03,
    exposure: 1.04,
    envIntensity: 0.42,
    shadowMapSize: 2048,
  });
  // Low moody ambient bounce so recessed niches and angled piers keep rich chiaroscuro depth
  rig.hemiLight.intensity = 0.25;

  // 3) Sun-coupled faint overcast mist shafts filtering down from the overhead skylight slot
  //    Workaround for rig.ts ShaderMaterial outputting premultiplied vec4(uColor * alpha, alpha)
  //    with AdditiveBlending: setting premultipliedAlpha = true avoids alpha^2 dimming.
  const skylightY = WALL_HEIGHT + 0.15;
  const shaftSpecs = [
    {
      origin: [0.95, skylightY, 1.55] as [number, number, number],
      length: 10.6,
      topRadius: 1.45,
      bottomRadius: 3.1,
      color: '#bed8ee',
      opacity: 0.085,
      fresnelPower: 2.0,
    },
    {
      origin: [0.85, skylightY, -2.1] as [number, number, number],
      length: 10.4,
      topRadius: 1.5,
      bottomRadius: 3.3,
      color: '#b4cfe6',
      opacity: 0.062,
      fresnelPower: 2.1,
    },
    {
      origin: [0.55, skylightY + 0.1, -0.25] as [number, number, number],
      length: 11.0,
      topRadius: 2.0,
      bottomRadius: 4.3,
      color: '#acc8e0',
      opacity: 0.045,
      fresnelPower: 2.25,
    },
  ];
  for (const spec of shaftSpecs) {
    const shaft = rig.addVolumetricShaft(spec);
    (shaft.material as THREE.ShaderMaterial).premultipliedAlpha = true;
  }

  // 4) Real CC0 PBR Materials + Procedural World-Space Weathering
  const materials = createAtriumMaterials(stage.renderer);

  // 5) Brutalist Concrete Architecture & Hero Weathered Bronze Monolith on Stone Dais
  const arch = createAtriumArchitecture(materials);
  stage.scene.add(arch.root);

  const hero = createHeroMonolith(stage, materials, arch);
  stage.scene.add(hero.heroRoot);

  // 6) Shallow Dark Mirror-Reflective Flooded Floor (coupled planar reflector + calm ripples)
  const water = createWater({
    mode: 'reflective-pool',
    waterLevel: 0.0,
    size: [18.4, 23.2],
    deepColor: '#04070a',
    shallowColor: '#0c151c',
    roughness: 0.034,
    waveSpeed: 0.22,
    waveScale: 1.25,
    caustics: false,
    shoreFoam: false,
    reflectionTextureSize: 512,
    sunDirection: rig.sunDirection,
    sunColor: '#cce2f5',
    opacity: 0.96,
  });
  stage.scene.add(water.mesh);

  // 7) Fit Directional Shadow Frustum Tightly Around Atrium & Hero Monolith
  const shadowTargets = [...arch.shadowCasters, ...hero.shadowCasters];
  fitShadowFrustum(rig.sunLight, shadowTargets, {
    padding: 1.2,
    texelSnap: true,
  });

  // 8) Monumental Low-Angle Architectural Framing (captures skylight slot, faint mist, piers,
  //    bronze monolith, full stone dais, and crisp flooded-floor reflection with visibleCornerRatio = 1.0)
  stage.camera.position.set(3.55, 1.72, 10.75);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0.0, y: 2.82, z: -0.6 },
    fov: 38,
    minFloorY: 0.55,
    minDistance: 4.2,
    maxDistance: 12.6,
    maxPolarAngle: Math.PI * 0.495,
    dampingFactor: 0.06,
    colliders: arch.colliders,
    clearance: 0.55,
  });

  // 9) Director's Lens (zero overhead / zero DOM chrome when ?lens is absent)
  const lens = attachDirectorLens(stage, {
    heroRoot: hero.heroRoot,
  });

  // 10) Animation Loop
  stage.onTick((dt, elapsed) => {
    orbit.update();
    water.update(dt, elapsed);
    arch.update(dt, elapsed);
  });

  stage.start();

  // Finish loading HDRI, CC0 PBR textures, and CC0 niche vessels asynchronously
  await Promise.all([rig.ready, materials.ready, hero.loadNicheVessels()]);
  fitShadowFrustum(rig.sunLight, [...arch.shadowCasters, ...hero.shadowCasters], {
    padding: 1.2,
    texelSnap: true,
  });

  // Clean shutdown on page unload
  window.addEventListener('beforeunload', () => {
    lens.dispose();
    orbit.dispose();
    water.dispose();
    hero.dispose();
    arch.dispose();
    materials.dispose();
    rig.dispose();
    stage.dispose();
  });
}

void initAtriumScene();
