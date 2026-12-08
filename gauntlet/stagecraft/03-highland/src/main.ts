import * as THREE from 'three';
import { createObstacleSafeOrbit, fitShadowFrustum } from '@stagecraft/layout';
import {
  attachDirectorLens,
  createCoupledRig,
  createStage,
  createWater,
} from './stagecraft';
import { createHighlandMaterials } from './materials';
import { buildHighlandTerrain, WATER_LEVEL } from './terrain';
import { buildPathFlagstones, buildStoneCairn, buildTimberJetty } from './landmarks';
import { populateHighlandNature } from './nature';

async function initHighlandScene(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1) Boot Stagecraft WebGL2 / AgX / half-res GTAO / NaN-safe Bloom stage
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 420,
    exposure: 0.98,
    maxDpr: 2,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.1,
    bloomStrength: 0.22,
    bloomRadius: 0.48,
    shadows: true,
  });

  // 2) Physically coupled overcast-dawn lighting, CC0 HDRI IBL, and layered coastal mist fog
  const rig = createCoupledRig(stage, {
    preset: 'overcast-mist',
    sunAzimuthDeg: 46,
    sunElevationDeg: 13,
    sunColor: '#ffe0c2',
    sunIntensity: 2.75,
    skyTopColor: '#485c72',
    skyHorizonColor: '#aebcc9',
    groundColor: '#1b2226',
    fogColor: '#8d9ca8',
    fogDensity: 0.0068,
    hdriUrl: '/assets/overcast_soil_puresky.hdr',
    hdriBackground: true,
    backgroundIntensity: 0.86,
    backgroundBlurriness: 0.035,
    exposure: 0.98,
    envIntensity: 0.62,
    shadowMapSize: 2048,
    shadowFrustumSize: 30,
  });

  // Subtle sun-aligned dawn break shaft piercing the highland overcast mist over the cove
  rig.addVolumetricShaft({
    origin: [14, 15, 10],
    length: 26,
    topRadius: 2.4,
    bottomRadius: 7.2,
    color: '#e6e8ec',
    opacity: 0.065,
    fresnelPower: 2.2,
  });

  // 3) Dark wind-rippled Scottish sea cove (crisp micro-ripples, deep cold Atlantic tint)
  const water = createWater({
    mode: 'open-sea',
    waterLevel: WATER_LEVEL,
    size: [280, 280],
    deepColor: '#050e15',
    shallowColor: '#0c202a',
    roughness: 0.14,
    waveSpeed: 0.85,
    waveScale: 1.85,
    shoreFoam: false,
    caustics: false,
    sunDirection: rig.sunDirection,
    sunColor: '#f5e2cf',
    skyHorizonColor: '#9fb0bf',
    skyTopColor: '#3f5266',
    opacity: 1.0,
  });
  stage.scene.add(water.mesh);

  // 4) CC0 PBR materials + world-space triplanar/wetness/moss weathering
  const materials = createHighlandMaterials(stage.renderer);

  // 5) Sculpted coastal cliffs, rocky shoreline shelf, cove seabed, and winding footpath
  const terrainResult = buildHighlandTerrain(materials.cliffTerrain);
  stage.scene.add(terrainResult.mesh);

  // 6) Focal hero landmarks: weathered dry-stone cairn & timber jetty jutting into the cove
  const heroRoot = new THREE.Group();
  heroRoot.name = 'highland_hero_root';
  const cairn = buildStoneCairn(terrainResult.mesh, materials);
  const jetty = buildTimberJetty(terrainResult.mesh, materials);
  heroRoot.add(cairn, jetty.group);
  stage.scene.add(heroRoot);

  // Embedded highland flagstones marking the coastal footpath down to the jetty
  const flagstones = buildPathFlagstones(terrainResult.pathCurve, terrainResult.mesh, materials);
  stage.scene.add(flagstones);

  // 7) Populate CC0 mossy boulders, wind-bent coastal pines, bracken ferns, heather & sea mist
  const [nature] = await Promise.all([
    populateHighlandNature(stage.gltfLoader, terrainResult, materials, [cairn, jetty.group]),
    rig.ready,
  ]);
  stage.scene.add(nature.group);

  // 8) Fit directional shadow frustum tightly around hero landmarks & surrounding cliff cove
  fitShadowFrustum(rig.sunLight, [heroRoot], {
    padding: 15.0,
    nearMargin: 12.0,
    farMargin: 28.0,
    texelSnap: true,
  });

  // 9) Low dramatic coastal camera framing overcast dawn sky, cliffs, cairn, jetty, and dark rippled cove
  stage.camera.position.set(14.5, 2.85, 17.8);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 1.4, y: 2.0, z: -2.2 },
    fov: 38,
    minFloorY: 0.75,
    minDistance: 4.5,
    maxDistance: 56,
    maxPolarAngle: Math.PI * 0.485,
    dampingFactor: 0.06,
    colliders: [terrainResult.mesh, heroRoot, ...nature.boulderColliders],
    clearance: 0.6,
  });

  // 10) Attach Director's Lens (zero render overhead & zero chrome when ?lens is unset)
  const lens = attachDirectorLens(stage, { heroRoot });

  // 11) Smooth 60 FPS animation loop
  stage.onTick((dt, elapsed) => {
    orbit.update();
    water.update(dt, elapsed);
    jetty.update(elapsed);
    nature.update(elapsed);
  });

  stage.start();

  window.addEventListener('beforeunload', () => {
    lens.dispose();
    orbit.dispose();
    nature.dispose();
    water.dispose();
    materials.dispose();
    rig.dispose();
    stage.dispose();
  });
}

void initHighlandScene();
