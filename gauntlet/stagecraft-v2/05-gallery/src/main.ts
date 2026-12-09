import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import {
  createObstacleSafeOrbit,
  fitShadowFrustum,
  place,
} from '@stagecraft/layout';
import {
  attachDirectorLens,
  createCoupledRig,
  createStage,
} from './stagecraft';
import { createGalleryMaterials } from './scene/materials';
import { createGalleryArchitecture } from './scene/architecture';
import { createExhibitionPlinth } from './scene/plinths';
import { createCantileveredOakBench } from './scene/bench';
import {
  createBasaltSculpture,
  createBrassMechanicalVitrine,
  createCeramicVessel,
} from './scene/artworks';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1. Boot Stagecraft renderer, AgX tone mapping, half-res GTAO, NaN-safe HDR bloom, Meshopt GLTF loader
  const stage = createStage({
    container,
    fov: 38,
    near: 0.1,
    far: 120,
    exposure: 0.96,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.25,
    bloomStrength: 0.12,
    bloomRadius: 0.38,
    shadows: true,
  });

  // 2. Coupled architectural museum skylight lighting rig + studio loft HDRI PMREM IBL
  const rig = createCoupledRig(stage, {
    preset: 'gallery-matte',
    hdriUrl: '/assets/photo_studio_loft_hall.hdr',
    hdriBackground: false,
    sunAzimuthDeg: 26,
    sunElevationDeg: 40,
    sunColor: '#fff2dc',
    sunIntensity: 2.9,
    hemiIntensity: 0.34,
    groundColor: '#e4dfd6',
    envIntensity: 0.52,
    fogDensity: 0.0008,
    shadowMapSize: 2048,
    exposure: 0.96,
  });

  // Ultra-subtle overhead skylight daylight column aligned to rig.sunDirection
  rig.addVolumetricShaft({
    origin: [0.5, 4.35, -0.75],
    length: 5.5,
    topRadius: 2.2,
    bottomRadius: 3.5,
    color: '#fff7ea',
    opacity: 0.02,
    fresnelPower: 2.5,
  });

  // Soft diffused overhead skylight RectAreaLight + upward floor-radiosity bounce for crisp white ceiling soffit
  RectAreaLightUniformsLib.init();
  const skylightArea = new THREE.RectAreaLight('#fffaf0', 0.72, 8.8, 4.4);
  skylightArea.name = 'gallery_skylight_area_light';
  skylightArea.position.set(0, 4.08, -0.8);
  skylightArea.lookAt(0, 0, -0.8);
  stage.scene.add(skylightArea);

  const floorBounceArea = new THREE.RectAreaLight('#f7f4ee', 0.55, 10.4, 8.6);
  floorBounceArea.name = 'gallery_floor_radiosity_bounce';
  floorBounceArea.position.set(0, 0.005, -0.5);
  floorBounceArea.lookAt(0, 5.0, -0.5);
  stage.scene.add(floorBounceArea);

  // Subtle adjacent gallery vestibule light beyond the left doorway portal for spatial depth
  const vestibuleLight = new THREE.PointLight('#f7f0e2', 2.4, 7.0, 2.0);
  vestibuleLight.name = 'gallery_vestibule_fill';
  vestibuleLight.position.set(-7.1, 2.7, -2.45);
  stage.scene.add(vestibuleLight);

  // Three delicate non-shadow-casting gallery track spotlights for museum sculptural modeling
  const makeMuseumAccent = (
    name: string,
    pos: [number, number, number],
    targetPos: [number, number, number],
    intensity: number,
    angleRad: number,
    color = '#fff4e2',
  ): THREE.SpotLight => {
    const spot = new THREE.SpotLight(color, intensity, 11, angleRad, 0.8, 2.0);
    spot.name = name;
    spot.position.set(pos[0], pos[1], pos[2]);
    spot.target.position.set(targetPos[0], targetPos[1], targetPos[2]);
    spot.castShadow = false;
    stage.scene.add(spot);
    stage.scene.add(spot.target);
    return spot;
  };

  makeMuseumAccent('accent_basalt', [-3.35, 3.92, 1.35], [-2.45, 1.38, -1.65], 7.4, 0.34);
  makeMuseumAccent('accent_ceramic', [0.25, 3.92, 1.65], [0.0, 1.38, -2.45], 5.6, 0.32);
  makeMuseumAccent('accent_brass', [1.65, 3.92, 1.35], [2.45, 1.42, -1.65], 9.5, 0.3, '#ffefd0');

  // 3. Shared CC0 PBR materials + architecture
  const materials = createGalleryMaterials(stage.renderer);
  const architecture = createGalleryArchitecture(materials);
  stage.scene.add(architecture.floor);
  stage.scene.add(architecture.shell);

  // 4. Curated exhibition triad root (untagged container so each plinth & piece is audited individually)
  const curatedTriad = new THREE.Group();
  curatedTriad.name = 'curated_exhibition_triad';
  stage.scene.add(curatedTriad);

  // Three matte concrete exhibition plinths
  const plinthBasalt = createExhibitionPlinth(
    { name: 'plinth_basalt', width: 0.82, depth: 0.82, height: 0.92 },
    materials,
  );
  const plinthCeramic = createExhibitionPlinth(
    { name: 'plinth_ceramic', width: 0.62, depth: 0.62, height: 1.06 },
    materials,
  );
  const plinthBrass = createExhibitionPlinth(
    { name: 'plinth_brass', width: 0.78, depth: 0.78, height: 0.98 },
    materials,
  );

  curatedTriad.add(plinthBasalt.group, plinthCeramic.group, plinthBrass.group);

  // Low cantilevered pale oak bench
  const oakBench = createCantileveredOakBench(materials);
  stage.scene.add(oakBench.group);

  // Three distinct curated pieces (load CC0 ceramic vessel & studio HDRI concurrently)
  const basaltSculpture = createBasaltSculpture(materials);
  const brassVitrine = createBrassMechanicalVitrine(materials);
  const [ceramicVessel] = await Promise.all([
    createCeramicVessel(stage.gltfLoader, materials),
    rig.ready,
  ]);

  curatedTriad.add(basaltSculpture.group, ceramicVessel.group, brassVitrine.group);

  // 5. Semantic spatial placement via @stagecraft/layout (zero floating, zero overlap)
  stage.scene.updateMatrixWorld(true);

  place(plinthBasalt.group).on(architecture.floor, { x: -2.45, z: -1.65, role: 'support' });
  place(plinthCeramic.group).on(architecture.floor, { x: 0.0, z: -2.45, role: 'support' });
  place(plinthBrass.group).on(architecture.floor, { x: 2.45, z: -1.65, role: 'support' });
  place(oakBench.group).on(architecture.floor, { x: 0.0, z: 0.68, role: 'prop' });

  stage.scene.updateMatrixWorld(true);

  place(basaltSculpture.group).on(plinthBasalt.group, { x: -2.45, z: -1.65, role: 'hero' });
  place(ceramicVessel.group).on(plinthCeramic.group, { x: 0.0, z: -2.45, role: 'hero' });
  place(brassVitrine.group).on(plinthBrass.group, { x: 2.45, z: -1.65, role: 'hero' });

  // 6. Tight shadow frustum fitted around architectural skylight louvers, plinths, artworks & bench
  fitShadowFrustum(rig.sunLight, [architecture.shell, curatedTriad, oakBench.group], {
    padding: 1.2,
    texelSnap: true,
  });
  rig.sunLight.shadow.bias = -0.00025;
  rig.sunLight.shadow.normalBias = 0.018;
  rig.sunLight.shadow.radius = 2.6;

  // 7. Obstacle-safe smooth orbit controls inside the enclosed gallery
  stage.camera.position.set(0.62, 1.46, 5.22);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: -0.08, y: 1.42, z: -1.75 },
    fov: 38,
    minFloorY: 0.45,
    minDistance: 2.0,
    maxDistance: 8.0,
    maxPolarAngle: Math.PI * 0.495,
    dampingFactor: 0.06,
    colliders: [architecture.shell],
    clearance: 0.45,
  });

  // 8. Director's Lens (zero overhead / zero DOM chrome on default URL; interiorSection active in ?lens=sheet/ortho)
  const lens = attachDirectorLens(stage, {
    heroRoot: curatedTriad,
    interiorSection: true,
  });

  // 9. Per-frame animation & smooth orbit update
  stage.onTick((dt, elapsed) => {
    orbit.update();
    if (brassVitrine.update) {
      brassVitrine.update(dt, elapsed);
    }
  });

  stage.start();

  // Clean teardown on unload
  window.addEventListener('beforeunload', () => {
    lens.dispose();
    orbit.dispose();
    rig.dispose();
    architecture.dispose();
    plinthBasalt.dispose();
    plinthCeramic.dispose();
    plinthBrass.dispose();
    oakBench.dispose();
    basaltSculpture.dispose();
    ceramicVessel.dispose();
    brassVitrine.dispose();
    materials.dispose();
    stage.dispose();
  });
}

void bootstrap();
