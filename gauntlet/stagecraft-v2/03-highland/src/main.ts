import * as THREE from 'three';
import {
  createObstacleSafeOrbit,
  embed,
  fitShadowFrustum,
  scatter,
  type ObstacleSafeOrbitHandle,
} from '@stagecraft/layout';
import {
  applySurfaceWeathering,
  attachDirectorLens,
  createCoupledRig,
  createStage,
  createWater,
} from './stagecraft';
import { createHighlandMaterials } from './scene/materials';
import {
  CAIRN_XZ,
  createHighlandTerrain,
  sampleTerrainHeight,
  WATER_LEVEL,
} from './scene/terrain';
import { createStoneCairn } from './scene/cairn';
import { createTimberJetty } from './scene/jetty';
import { createPathFlagstones } from './scene/flagstones';
import { createCoastalPineTemplates } from './scene/pines';
import { createHighlandFloraTemplates } from './scene/foliage';
import { createRollingSeaMist } from './scene/mist';

async function initHighlandScene(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1) Boot Stagecraft rendering pipeline (AgX, half-res GTAO, NaN-safe HDR bloom, Meshopt GLTFLoader)
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 420,
    exposure: 1.0,
    maxDpr: 2,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.15,
    bloomStrength: 0.2,
    bloomRadius: 0.45,
    shadows: true,
  });

  // 2) Coupled Overcast Scottish Dawn lighting rig (raking dawn cross-light + deep moody overcast contrast)
  const rig = createCoupledRig(stage, {
    preset: 'overcast-mist',
    sunAzimuthDeg: 108,
    sunElevationDeg: 11,
    sunColor: '#ffd4ab',
    sunIntensity: 2.35,
    hemiIntensity: 0.52,
    skyTopColor: '#3a4f66',
    skyHorizonColor: '#aebcc7',
    groundColor: '#1f282a',
    fogColor: '#8fa2b0',
    fogDensity: 0.0072,
    hdriUrl: '/assets/overcast_soil_puresky.hdr',
    hdriBackground: true,
    backgroundIntensity: 0.78,
    backgroundBlurriness: 0.03,
    envIntensity: 0.62,
    exposure: 1.0,
    shadowMapSize: 2048,
    shadowFrustumSize: 32,
  });

  // Subtle pale overcast-dawn shafts breaking softly over the eastern sea cove
  rig.addVolumetricShaft({
    origin: [24, 15, -3],
    length: 34,
    topRadius: 3.2,
    bottomRadius: 11.0,
    color: '#edd7c2',
    opacity: 0.065,
    fresnelPower: 2.3,
  });
  rig.addVolumetricShaft({
    origin: [15, 14, -14],
    length: 30,
    topRadius: 2.6,
    bottomRadius: 8.8,
    color: '#d4dde4',
    opacity: 0.05,
    fresnelPower: 2.4,
  });

  // 3) Load real CC0 Poly Haven 1K WebP PBR textures + surface weathering shaders
  const materials = createHighlandMaterials(stage.renderer, WATER_LEVEL);

  // 4) Sculpted coastal highland rocky cliffs, cairn promontory & footpath spline
  const terrain = createHighlandTerrain(materials.terrain);
  stage.scene.add(terrain.mesh);
  terrain.mesh.updateMatrixWorld(true);

  // 5) Dark wind-rippled Scottish sea cove with deep Atlantic tones & terrain-elevation shoreline foam
  const sea = createWater({
    mode: 'open-sea',
    waterLevel: WATER_LEVEL,
    size: [220, 220],
    deepColor: '#030a10',
    shallowColor: '#0a1c24',
    roughness: 0.2,
    waveSpeed: 0.95,
    waveScale: 1.85,
    caustics: false,
    shoreFoam: true,
    foamDepth: 1.35,
    depthSampler: (x, z) => sampleTerrainHeight(x, z),
    sunDirection: rig.sunDirection,
    sunColor: '#ffd4ab',
    skyHorizonColor: '#6d808f',
    skyTopColor: '#25384a',
    opacity: 0.98,
  });
  stage.scene.add(sea.mesh);

  // 6) Hero landmarks group (Weathered Stone Cairn + Timber Cove Jetty)
  const heroRoot = new THREE.Group();
  heroRoot.name = 'highland_hero_root';
  stage.scene.add(heroRoot);

  const cairn = createStoneCairn(materials.cairnStone, materials.jettyWood);
  heroRoot.add(cairn.group);
  embed(cairn.group).into(terrain.mesh, {
    x: CAIRN_XZ[0],
    z: CAIRN_XZ[1],
    depth: 0.24,
    alignNormal: 0.1,
    role: 'hero',
  });

  const jetty = createTimberJetty(materials, terrain.mesh.name);
  heroRoot.add(jetty.group);

  // Embedded granite stepping stones winding along the highland footpath
  const flagstones = createPathFlagstones(
    terrain.mesh,
    terrain.pathCurve,
    materials.flagstone,
  );
  stage.scene.add(flagstones.mesh);

  // 7) Load CC0 ingested mossy boulder GLB, color-match to dark coastal granite + moss, place & scatter
  const propsGroup = new THREE.Group();
  propsGroup.name = 'highland_props_group';
  stage.scene.add(propsGroup);

  const heroBoulders: THREE.Object3D[] = [];
  const disposableExtras: Array<{ dispose(): void }> = [];

  try {
    const boulderGltf = await stage.gltfLoader.loadAsync('/assets/boulder_mossy.glb');
    const boulderTemplate = boulderGltf.scene;
    boulderTemplate.name = 'boulder_mossy_template';

    boulderTemplate.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mat = mesh.material;
        if (mat instanceof THREE.MeshStandardMaterial) {
          // Cool Scottish granite-slate tint matching dark_rock cliffs
          mat.color.set('#7a8286');
          applySurfaceWeathering(mat, {
            heightBand: {
              level: WATER_LEVEL - 0.15,
              height: 0.98,
              tint: '#0f1519',
              roughness: 0.15,
              darken: 0.42,
              tintStrength: 0.46,
              falloff: 0.36,
            },
            slopeBlend: {
              topColor: '#36462b',
              topRoughness: 0.9,
              threshold: 0.6,
              sharpness: 5.5,
            },
            macroVariation: { scale: 0.3, strength: 0.18 },
            specularAA: { strength: 1.1, wetRoughnessFloor: 0.15 },
          });
        }
      }
    });

    // Curated hero shoreline boulders placed cleanly outside jetty AABB on gentler cove shelves
    const heroBoulderSpecs: Array<{
      x: number;
      z: number;
      scale: number;
      yaw: number;
      depth: number;
    }> = [
      { x: -6.8, z: 3.8, scale: 1.25, yaw: 0.7, depth: 0.58 },
      { x: 9.8, z: 1.8, scale: 1.18, yaw: 2.1, depth: 0.56 },
      { x: 14.5, z: -2.4, scale: 1.45, yaw: -0.9, depth: 0.64 },
      { x: -12.2, z: 0.6, scale: 1.35, yaw: 1.4, depth: 0.62 },
    ];

    heroBoulderSpecs.forEach((spec, idx) => {
      const clone = boulderTemplate.clone(true);
      clone.name = `hero_shore_boulder_${idx}`;
      clone.scale.setScalar(spec.scale);
      clone.rotation.y = spec.yaw;
      propsGroup.add(clone);
      embed(clone).into(terrain.mesh, {
        x: spec.x,
        z: spec.z,
        depth: spec.depth,
        alignNormal: 0.35,
        role: 'prop',
      });
      heroBoulders.push(clone);
    });

    // Scattered mossy boulders (lean count for locked 60 FPS + zero overlap with path/jetty/cairn)
    const scatteredBoulders = scatter(
      boulderTemplate,
      { minX: -26, maxX: 24, minZ: -24, maxZ: 10 },
      {
        count: 15,
        minSpacing: 5.8,
        seed: 4201,
        surface: terrain.mesh,
        avoid: [cairn.group, jetty.group, ...heroBoulders],
        avoidPadding: 1.75,
        avoidSplines: [{ curve: terrain.pathCurve, radius: 2.35 }],
        heightRange: [0.35, 11.0],
        maxSlopeDeg: 34,
        scaleRange: [0.46, 0.98],
        yawJitter: true,
        alignNormal: 0.45,
        sink: 0.36,
        role: 'prop',
        name: 'scattered_mossy_boulders',
        castShadow: true,
        receiveShadow: true,
      },
    );
    propsGroup.add(scatteredBoulders);
  } catch (err) {
    console.warn('[highland] Failed to load boulder_mossy.glb:', err);
  }

  // 8) Wind-bent Scottish coastal pines following terrain slope (avoiding path, cairn & jetty)
  const pineTemplates = createCoastalPineTemplates(
    materials.pineBark,
    materials.pineNeedles,
  );
  disposableExtras.push(pineTemplates);

  const pinesWest = scatter(
    pineTemplates.templates[0],
    { minX: -26, maxX: -4, minZ: -24, maxZ: 5 },
    {
      count: 14,
      minSpacing: 5.4,
      seed: 8101,
      surface: terrain.mesh,
      avoid: [cairn.group, jetty.group, ...heroBoulders],
      avoidPadding: 1.45,
      avoidSplines: [{ curve: terrain.pathCurve, radius: 2.5 }],
      heightRange: [2.2, 11.5],
      maxSlopeDeg: 32,
      scaleRange: [0.72, 1.24],
      yawJitter: false,
      alignNormal: 0.22,
      sink: 0.28,
      role: 'foliage',
      name: 'coastal_pines_west',
      castShadow: true,
      receiveShadow: true,
    },
  );
  propsGroup.add(pinesWest);

  const pinesEast = scatter(
    pineTemplates.templates[1],
    { minX: -3, maxX: 24, minZ: -22, maxZ: -2 },
    {
      count: 12,
      minSpacing: 5.2,
      seed: 8209,
      surface: terrain.mesh,
      avoid: [cairn.group, jetty.group, ...heroBoulders],
      avoidPadding: 1.45,
      avoidSplines: [{ curve: terrain.pathCurve, radius: 2.5 }],
      heightRange: [2.0, 10.5],
      maxSlopeDeg: 32,
      scaleRange: [0.7, 1.18],
      yawJitter: false,
      alignNormal: 0.22,
      sink: 0.28,
      role: 'foliage',
      name: 'coastal_pines_east',
      castShadow: true,
      receiveShadow: true,
    },
  );
  propsGroup.add(pinesEast);

  // 9) Ground-hugging highland heather & wind-swept coastal grass tussocks
  const floraTemplates = createHighlandFloraTemplates(
    materials.heather,
    materials.tussockGrass,
  );
  disposableExtras.push(floraTemplates);

  const scatteredHeather = scatter(
    floraTemplates.heatherMesh,
    { minX: -24, maxX: 22, minZ: -22, maxZ: 8 },
    {
      count: 115,
      minSpacing: 1.85,
      seed: 9103,
      surface: terrain.mesh,
      avoid: [cairn.group, jetty.group],
      avoidPadding: 0.55,
      avoidSplines: [{ curve: terrain.pathCurve, radius: 1.6 }],
      heightRange: [1.3, 11.5],
      maxSlopeDeg: 34,
      scaleRange: [0.78, 1.45],
      yawJitter: true,
      alignNormal: 0.65,
      sink: 0.08,
      role: 'foliage',
      name: 'highland_heather_clusters',
      castShadow: false,
      receiveShadow: true,
    },
  );
  propsGroup.add(scatteredHeather);

  const scatteredTussocks = scatter(
    floraTemplates.tussockMesh,
    { minX: -22, maxX: 20, minZ: -20, maxZ: 8 },
    {
      count: 185,
      minSpacing: 1.35,
      seed: 9207,
      surface: terrain.mesh,
      avoid: [cairn.group, jetty.group],
      avoidPadding: 0.45,
      avoidSplines: [{ curve: terrain.pathCurve, radius: 1.45 }],
      heightRange: [1.0, 10.5],
      maxSlopeDeg: 36,
      scaleRange: [0.8, 1.45],
      yawJitter: true,
      alignNormal: 0.62,
      sink: 0.08,
      role: 'foliage',
      name: 'coastal_tussock_grass',
      castShadow: false,
      receiveShadow: true,
    },
  );
  propsGroup.add(scatteredTussocks);

  // 10) Gentle rolling sea mist drifting across the cove and cliff base
  const seaMist = createRollingSeaMist(rig.sunDirection);
  stage.scene.add(seaMist.mesh);

  // 11) Tightly fit directional shadow frustum to hero landmarks & foreground hillside
  fitShadowFrustum(rig.sunLight, [heroRoot, propsGroup], {
    padding: 2.0,
    texelSnap: true,
  });

  // 12) Cinematic coastal overlook camera framing 100% of heroRoot (cairn + jetty), cliffs & overcast dawn sky
  stage.camera.position.set(19.4, 5.1, 25.6);
  const orbit: ObstacleSafeOrbitHandle = createObstacleSafeOrbit(
    stage.camera,
    stage.renderer.domElement,
    {
      target: { x: -1.8, y: 2.25, z: 1.2 },
      fov: 38,
      minFloorY: 0.65,
      minDistance: 6.0,
      maxDistance: 56.0,
      maxPolarAngle: Math.PI * 0.49,
      dampingFactor: 0.06,
      colliders: [terrain.mesh, cairn.group],
      clearance: 0.55,
    },
  );

  // 13) Attach Director's Lens (zero overhead and zero UI chrome when ?lens is absent)
  const lens = attachDirectorLens(stage, {
    heroRoot,
    maxDrawCalls: 600,
    minAvgFps: 55,
  });

  // 14) Per-frame animation loop
  stage.onTick((dt, elapsed) => {
    orbit.update();
    sea.update(dt, elapsed);
    seaMist.update(elapsed);
    jetty.update(elapsed);
  });

  await Promise.all([rig.ready, materials.ready]);
  stage.start();

  window.addEventListener('beforeunload', () => {
    lens.dispose();
    orbit.dispose();
    sea.dispose();
    seaMist.dispose();
    flagstones.dispose();
    cairn.dispose();
    jetty.dispose();
    terrain.dispose();
    for (const extra of disposableExtras) extra.dispose();
    materials.dispose();
    rig.dispose();
    stage.dispose();
  });
}

void initHighlandScene();
