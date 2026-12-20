import * as THREE from 'three';
import { createCascadedShadows, type CsmHandle } from './stageblock/csm.js';
import { createParticleSystem, type ParticleSystemHandle } from './stageblock/fx.js';
import { createArch } from './stageblock/geo.js';
import { attachDirectorLens, type StageblockGlobalAPI } from './stageblock/lens.js';
import { createProbeController, type ProbeControllerHandle } from './stageblock/probes.js';
import { createPhysicalSky, type PhysicalSkyHandle } from './stageblock/sky.js';
import {
  attachWebGpuDirectorApi,
  createForwardStage,
  createTslPbrMaterial,
} from './stageblock/webgpu.js';
import { createChunkManager } from './world/chunkManager.js';
import {
  attachExplorerInput,
  createExplorerController,
  EYE_HEIGHT,
  SHORELINE_MIN_FLOOR,
  type ExplorerMode,
} from './world/controls.js';
import { createExplorerHud } from './world/hud.js';
import {
  createFoliageTemplates,
  createOriginSanctuary,
} from './world/landmarks.js';
import { createWorldMaterials } from './world/materials.js';
import {
  DEFAULT_PRESET,
  getPreset,
  isPresetId,
  type AtmospherePreset,
  type PresetId,
} from './world/presets.js';
import {
  createWorldGenerator,
  DEFAULT_WORLD_SEED,
  WATER_LEVEL,
  type WorldGenerator,
} from './world/worldGen.js';

type CamViewKind = 'wide' | 'hero' | 'closeup' | 'seam';

interface ExtendedStageblockAPI extends StageblockGlobalAPI {
  teleport: (
    x: number,
    z: number,
  ) => {
    position: [number, number, number];
    target: [number, number, number];
    focusPoint: [number, number, number];
  };
  setPreset: (id: string) => PresetId;
  setMode: (mode: ExplorerMode) => ExplorerMode;
  getWorldStats: () => Record<string, unknown>;
}

function parseNumberParam(params: URLSearchParams, key: string, fallback: number): number {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function computeSunDirFromAngles(
  azimuthDeg: number,
  elevationDeg: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elevationDeg, -5, 89.5));
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

function computeCameraPoseForKind(
  worldGen: WorldGenerator,
  x: number,
  z: number,
  camKind: CamViewKind | null,
): {
  position: [number, number, number];
  target: [number, number, number];
  focusPoint: [number, number, number];
} {
  const base = worldGen.getScenicVantage(x, z);
  if (!camKind || camKind === 'hero') return base;

  const [fx, fy, fz] = base.focusPoint;
  const dx = base.position[0] - fx;
  const dz = base.position[2] - fz;
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;

  const clampAboveGround = (px: number, py: number, pz: number, clearance: number): number => {
    const gy = Math.max(worldGen.sampleHeight(px, pz), WATER_LEVEL);
    return Math.max(py, gy + clearance);
  };

  if (camKind === 'wide') {
    const px = fx + nx * 24.0 - nz * 7.0;
    const pz = fz + nz * 24.0 + nx * 7.0;
    const py = clampAboveGround(px, fy + 9.2, pz, 3.2);
    return {
      position: [px, py, pz],
      target: base.target,
      focusPoint: base.focusPoint,
    };
  }

  if (camKind === 'closeup') {
    const px = fx + nx * 5.6 - nz * 2.2;
    const pz = fz + nz * 5.6 + nx * 2.2;
    const py = clampAboveGround(px, fy + 0.85, pz, 1.35);
    return {
      position: [px, py, pz],
      target: [fx, fy + 0.25, fz],
      focusPoint: base.focusPoint,
    };
  }

  // 'seam': low grazing vantage inspecting terrain-to-structure / shoreline contact
  const px = fx + nx * 8.4 + nz * 4.5;
  const pz = fz + nz * 8.4 - nx * 4.5;
  const py = clampAboveGround(px, fy - 0.65, pz, 0.95);
  return {
    position: [px, py, pz],
    target: [fx, fy - 0.9, fz],
    focusPoint: base.focusPoint,
  };
}

async function initInfiniteWorld(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;
  const search = typeof window !== 'undefined' && window.location ? window.location.search : '';
  const params = new URLSearchParams(search);

  const startX = parseNumberParam(params, 'x', 0);
  const startZ = parseNumberParam(params, 'z', 0);
  const seed = Math.round(parseNumberParam(params, 'seed', DEFAULT_WORLD_SEED));
  const rawPreset = params.get('preset');
  let activePresetId: PresetId = isPresetId(rawPreset) ? rawPreset : DEFAULT_PRESET;
  let activePreset: AtmospherePreset = getPreset(activePresetId);

  const rawMode = params.get('mode')?.trim().toLowerCase();
  const initialMode: ExplorerMode = rawMode === 'fly' ? 'fly' : 'walk';

  const rawCam = params.get('cam')?.trim().toLowerCase();
  const camKind: CamViewKind | null =
    rawCam === 'wide' || rawCam === 'hero' || rawCam === 'closeup' || rawCam === 'seam'
      ? rawCam
      : null;

  const worldGen = createWorldGenerator(seed);

  const forward = await createForwardStage({
    container,
    fov: 40,
    near: 0.25,
    far: 750,
    exposure: activePreset.exposure,
    gtao: false,
    msaaSamples: 4,
    bloom: true,
    bloomThreshold: 0.92,
    bloomStrength: 0.22,
    bloomRadius: 0.45,
    dof: {
      enabled: true,
      focusDistance: 20,
      focusRange: 44,
      aperture: 0.0032,
      maxBlur: 0.0024,
      samples: 10,
    },
    lut: {
      enabled: true,
      preset: activePreset.lutPreset,
      intensity: activePreset.lutIntensity,
    },
    optical: {
      grain: 0.02,
      vignette: 0.2,
      chroma: 0.0012,
      saturation: 1.04,
      contrast: 1.02,
    },
    ktx2TranscoderPath: './basis/',
    shadows: true,
    powerPreference: 'high-performance',
  });

  const { stage, backend } = forward;
  const isWebGpu = backend === 'webgpu';

  // Track any active director camera override across both WebGpuStageHandle and inner StageHandle
  let cameraOverridden = false;
  const origStageSetOverride = stage.setCameraOverride.bind(stage);
  stage.setCameraOverride = (override) => {
    cameraOverridden = override !== null;
    origStageSetOverride(override);
  };
  if (stage.webglStage) {
    const webgl = stage.webglStage;
    const origWebglSetOverride = webgl.setCameraOverride.bind(webgl);
    webgl.setCameraOverride = (override) => {
      cameraOverridden = override !== null;
      origWebglSetOverride(override);
    };
  }

  let sky: PhysicalSkyHandle | null = null;
  let csm: CsmHandle | null = null;
  let probeCtrl: ProbeControllerHandle | null = null;
  let fx: ParticleSystemHandle | null = null;

  let webgpuHemi: THREE.HemisphereLight | null = null;
  let webgpuSun: THREE.DirectionalLight | null = null;
  let webgpuFog: THREE.FogExp2 | null = null;

  const sunDirVec = computeSunDirFromAngles(
    activePreset.sunAzimuthDeg,
    activePreset.sunElevationDeg,
  );

  if (!isWebGpu) {
    const webglStage = stage.webglStage!;
    // Use sky.ts (`createPhysicalSky`) instead of rig.ts (`createCoupledRig`) because
    // both add a sky dome, sun DirectionalLight, HemisphereLight, and PMREM environment;
    // sky.ts gives continuous time-of-day Rayleigh/Mie/Ozone scattering, volumetric clouds,
    // and world-space aerial mist without duplicate lights or sky meshes.
    sky = createPhysicalSky(webglStage, {
      time: activePreset.skyTime,
      envIntensity: 0.9,
      mistStartDist: activePreset.mistStartDist,
      mistEndDist: activePreset.mistEndDist,
      mistMaxOpacity: activePreset.mistMaxOpacity,
      mistHeightFalloff: 26,
      mistBaseY: -2,
      clouds: {
        enabled: true,
        style: 'volumetric',
        coverage: activePreset.clouds.coverage,
        density: activePreset.clouds.density,
        softness: 0.36,
        scale: 1.1,
        altitude: 0.25,
        thickness: 0.14,
        windSpeed: activePreset.clouds.windSpeed,
        silverLining: activePreset.clouds.silverLining,
        tint: activePreset.clouds.tint,
        ...(activePreset.clouds.shadowColor
          ? { shadowColor: activePreset.clouds.shadowColor }
          : {}),
      },
    });
    sky.mistUniforms.uSbMistStart.value = activePreset.mistStartDist;
    sky.mistUniforms.uSbMistEnd.value = activePreset.mistEndDist;
    sky.mistUniforms.uSbMistMaxOpacity.value = activePreset.mistMaxOpacity;
    sky.hemiLight.intensity = Math.max(sky.hemiLight.intensity, activePreset.hemiIntensity);
    sunDirVec.copy(sky.sunDirection);

    csm = createCascadedShadows(webglStage, {
      sourceLight: sky.sunLight,
      cascades: 3,
      maxFar: 150,
      mode: 'practical',
      shadowMapSize: 2048,
      shadowBias: -0.0004,
      shadowNormalBias: 0.048,
      shadowRadius: 2.0,
      fade: true,
      autoSetupScene: false,
      autoUpdate: false,
    });
  } else {
    // Strictly isolated WebGPU + TSL atmosphere and lighting (no GLSL/WebGL2 blocks)
    stage.scene.background = new THREE.Color(activePreset.skyHorizonColor);
    webgpuFog = new THREE.FogExp2(activePreset.fogColor, activePreset.fogDensity);
    stage.scene.fog = webgpuFog;

    webgpuHemi = new THREE.HemisphereLight(
      activePreset.hemiSkyColor,
      activePreset.hemiGroundColor,
      activePreset.hemiIntensity,
    );
    webgpuHemi.name = 'infinite_webgpu_hemi';

    webgpuSun = new THREE.DirectionalLight(activePreset.sunColor, activePreset.sunIntensity);
    webgpuSun.name = 'infinite_webgpu_sun';
    webgpuSun.position.copy(sunDirVec).multiplyScalar(110);
    webgpuSun.castShadow = true;
    webgpuSun.shadow.mapSize.set(2048, 2048);
    webgpuSun.shadow.camera.near = 2;
    webgpuSun.shadow.camera.far = 260;
    webgpuSun.shadow.camera.left = -80;
    webgpuSun.shadow.camera.right = 80;
    webgpuSun.shadow.camera.top = 80;
    webgpuSun.shadow.camera.bottom = -80;
    webgpuSun.shadow.bias = -0.0006;
    webgpuSun.shadow.normalBias = 0.035;
    stage.scene.add(webgpuHemi, webgpuSun, webgpuSun.target);
  }

  const materials = await createWorldMaterials({
    sunDirection: sky ? sky.sunDirection : sunDirVec,
    applyAerialMist: sky ? (m) => sky!.applyAerialMist(m) : undefined,
    setupCsmMaterial: csm ? (m) => csm!.setupMaterial(m) : undefined,
    isWebGpu,
    createTslPbrMaterialFn: isWebGpu
      ? (opts) => createTslPbrMaterial(opts as Parameters<typeof createTslPbrMaterial>[0])
      : undefined,
  });

  const foliage = createFoliageTemplates(
    {
      sunDirection: sky ? sky.sunDirection : sunDirVec,
      applyAerialMist: sky ? (m) => sky!.applyAerialMist(m) : undefined,
      setupCsmMaterial: csm ? (m) => csm!.setupMaterial(m) : undefined,
      isWebGpu,
    },
    materials,
  );
  if (sky) {
    foliage.setSunDirection(sky.sunDirection, sky.sunLight.color);
  } else {
    foliage.setSunDirection(sunDirVec, activePreset.sunColor);
  }

  const chunkManager = createChunkManager({
    scene: stage.scene,
    worldGen,
    materials,
    foliage,
    setupCsmObject: csm ? (obj) => csm!.setupObject(obj) : undefined,
    isWebGpu,
    enableWater: true,
    water: {
      mistUniforms: sky?.mistUniforms,
      mistParsFragment: sky?.mistParsFragment,
      mistFragment: sky?.mistFragment,
      sunDirection: sky ? sky.sunDirection : sunDirVec,
      sunColor: activePreset.sunColor,
      skyHorizonColor: activePreset.skyHorizonColor,
      skyTopColor: activePreset.skyTopColor,
      deepColor: activePreset.waterDeepColor,
      shallowColor: activePreset.waterShallowColor,
    },
  });

  // Hero Root: holds Origin Sanctuary near (0, 0), or a grounded focal waymarker when exploring far away
  const heroRoot = new THREE.Group();
  heroRoot.name = 'infinite_world_hero_root';
  stage.scene.add(heroRoot);

  const originSanctuary = createOriginSanctuary(worldGen, materials);
  if (csm) csm.setupObject(originSanctuary);

  let distantMarker: THREE.Group | null = null;
  function disposeDistantMarker(): void {
    if (!distantMarker) return;
    distantMarker.removeFromParent();
    distantMarker.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && m.geometry) {
        m.geometry.dispose();
      }
    });
    distantMarker = null;
  }

  function updateHeroFocusAt(
    x: number,
    z: number,
    focusPoint?: [number, number, number],
  ): void {
    disposeDistantMarker();
    const fx = focusPoint ? focusPoint[0] : x;
    const fz = focusPoint ? focusPoint[2] : z;
    const distOrigin = Math.hypot(fx, fz);
    if (distOrigin <= 80) {
      originSanctuary.visible = true;
      originSanctuary.userData.stageblock = {
        role: 'hero',
        relation: { kind: 'embeddedIn', targetName: 'infinite_terrain', depth: 0.45 },
      };
      if (originSanctuary.parent !== heroRoot) {
        heroRoot.add(originSanctuary);
      }
      return;
    }

    // Keep Origin Sanctuary in the world at (0, originY, 0) when within loaded ring,
    // tagged as 'terrain' so computeContentBounds(false) stays framed around local heroRoot
    originSanctuary.userData.stageblock = {
      role: 'terrain',
      allowOverlap: true,
      relation: { kind: 'embeddedIn', targetName: 'infinite_terrain', depth: 0.45 },
    };
    originSanctuary.visible = distOrigin <= 224;
    if (originSanctuary.parent !== stage.scene) {
      stage.scene.add(originSanctuary);
    }

    const groundY = worldGen.sampleHeight(fx, fz);
    const surfaceTop = Math.max(groundY, WATER_LEVEL) + 0.12;
    const baseHeight = Math.max(0.95, surfaceTop - groundY + 0.55);

    const marker = new THREE.Group();
    marker.name = `waymarker_${Math.round(fx)}_${Math.round(fz)}`;

    const plinthGeo = new THREE.CylinderGeometry(0.95, 1.15, baseHeight, 7);
    const plinth = new THREE.Mesh(plinthGeo, materials.weatheredStone);
    plinth.position.y = -0.45 + baseHeight * 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    marker.add(plinth);

    const arch = createArch({
      style: 'pointed',
      span: 1.25,
      height: 2.15,
      depth: 0.38,
      thickness: 0.24,
      bevel: 0.02,
      includeKeystone: true,
      includePiers: true,
      material: materials.ruinStone,
    });
    arch.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
      if (child.userData && 'stageblock' in child.userData) {
        delete child.userData.stageblock;
      }
    });
    arch.position.y = -0.45 + baseHeight - 0.05;
    marker.add(arch);

    const relicGeo = new THREE.OctahedronGeometry(0.22, 0);
    relicGeo.scale(0.85, 1.35, 0.85);
    const relic = new THREE.Mesh(relicGeo, materials.bronzeTrim);
    relic.position.y = arch.position.y + 1.05;
    relic.castShadow = true;
    marker.add(relic);

    marker.position.set(fx, groundY, fz);
    marker.userData.stageblock = {
      role: 'hero',
      allowOverlap: true,
      relation: { kind: 'embeddedIn', targetName: 'infinite_terrain', depth: 0.45 },
    };
    if (csm) csm.setupObject(marker);
    heroRoot.add(marker);
    distantMarker = marker;
  }

  // 1. Stream initial chunks and position heroRoot + camera BEFORE attaching director lens
  let activeVantage = computeCameraPoseForKind(worldGen, startX, startZ, camKind);
  chunkManager.streamAt(activeVantage.focusPoint[0], activeVantage.focusPoint[2]);
  updateHeroFocusAt(startX, startZ, activeVantage.focusPoint);

  const explorer = createExplorerController(worldGen, {
    mode: initialMode,
    position: activeVantage.position,
    target: activeVantage.target,
  });

  if (initialMode === 'walk') {
    const startFloorEyeY =
      Math.max(
        worldGen.sampleHeight(activeVantage.position[0], activeVantage.position[2]),
        SHORELINE_MIN_FLOOR,
      ) + EYE_HEIGHT;
    if (camKind === null && Math.hypot(startX, startZ) > 12) {
      explorer.setPose(
        [activeVantage.position[0], Math.max(activeVantage.position[1], startFloorEyeY), activeVantage.position[2]],
        activeVantage.target,
      );
    }
  }
  explorer.applyToCamera(stage.camera);

  // 2. WebGL2 local reflection probe for Origin Sanctuary + atmospheric particles
  if (!isWebGpu && sky) {
    const webglStage = stage.webglStage!;
    const originY = worldGen.sampleHeight(0, 0);
    probeCtrl = createProbeController(webglStage, {
      probes: [
        {
          id: 'origin_sanctuary',
          position: [0, originY + 2.4, 0],
          resolution: 128,
          near: 0.1,
          far: 80,
          intensity: 1.25,
          volume: {
            kind: 'sphere',
            center: [0, originY + 2.0, 0],
            radius: 14,
            transitionMeters: 4,
          },
        },
      ],
      autoBake: false,
      driveSceneEnvironment: false,
    });
    const probe = probeCtrl.probes[0];
    probe.bindMaterial(materials.marbleRelic as THREE.MeshPhysicalMaterial, 1.25);
    probe.bindMaterial(materials.glassRelic as THREE.MeshPhysicalMaterial, 1.35);
    probe.bindMaterial(materials.bronzeTrim as THREE.MeshStandardMaterial, 1.25);
    probeCtrl.bakeAll();
    probeCtrl.update(stage.camera.position);

    const buildParticles = (preset: AtmospherePreset): ParticleSystemHandle => {
      const handle = createParticleSystem({
        preset: preset.particlePreset,
        count: 140,
        shape: { kind: 'box', center: [0, 2.8, 0], size: [34, 6.5, 34] },
        opacity: preset.particleOpacity,
        seed: seed + 77,
        name: `inf_fx_${preset.id}`,
      });
      const camGroundY = Math.max(
        worldGen.sampleHeight(stage.camera.position.x, stage.camera.position.z),
        WATER_LEVEL,
      );
      handle.mesh.position.set(stage.camera.position.x, camGroundY, stage.camera.position.z);
      stage.scene.add(handle.mesh);
      return handle;
    };
    fx = buildParticles(activePreset);
  }

  // Sync sky/csm at initial camera pose before lens snapshots initial camera state
  if (sky) {
    sky.skyMesh.position.copy(stage.camera.position);
    sky.skyMesh.updateMatrixWorld();
  }
  if (csm) {
    csm.update();
  }

  // 3. Attach Director Lens / WebGPU Director API AFTER initial streamAt & framing
  const initialFov = stage.camera.fov;
  if (isWebGpu) {
    attachWebGpuDirectorApi(stage, { heroRoot });
  } else {
    attachDirectorLens(stage.webglStage!, { heroRoot });
  }

  const hud = createExplorerHud({
    container,
    initialMode: explorer.state.mode,
    initialPreset: activePresetId,
    backendLabel: isWebGpu ? 'WebGPU' : undefined,
    onModeToggle: () => {
      const next = explorer.toggleMode();
      hud.setMode(next);
    },
    onSelectPreset: (id) => {
      applyPreset(id);
    },
  });

  const explorerInput = attachExplorerInput(
    stage.renderer.domElement ?? container,
    explorer,
    {
      camera: stage.camera,
      isCameraOverridden: () => cameraOverridden,
      onModeChange: (mode) => hud.setMode(mode),
      onToggleHud: () => hud.toggle(),
    },
  );

  function applyPreset(id: string): PresetId {
    const nextId: PresetId = isPresetId(id) ? id : DEFAULT_PRESET;
    const preset = getPreset(nextId);
    activePresetId = nextId;
    activePreset = preset;

    stage.renderer.toneMappingExposure = preset.exposure;

    if (!isWebGpu && sky) {
      const webglStage = stage.webglStage!;
      sky.setTime(preset.skyTime, { immediateIbl: true });
      sky.mistUniforms.uSbMistStart.value = preset.mistStartDist;
      sky.mistUniforms.uSbMistEnd.value = preset.mistEndDist;
      sky.mistUniforms.uSbMistMaxOpacity.value = preset.mistMaxOpacity;
      sky.hemiLight.intensity = Math.max(sky.hemiLight.intensity, preset.hemiIntensity);
      sky.cloudUniforms.uCloudCustomShadow.value = preset.clouds.shadowColor ? 1.0 : 0.0;
      sky.setClouds({
        enabled: true,
        style: 'volumetric',
        coverage: preset.clouds.coverage,
        density: preset.clouds.density,
        softness: 0.36,
        scale: 1.1,
        altitude: 0.25,
        thickness: 0.14,
        windSpeed: preset.clouds.windSpeed,
        silverLining: preset.clouds.silverLining,
        tint: preset.clouds.tint,
        ...(preset.clouds.shadowColor ? { shadowColor: preset.clouds.shadowColor } : {}),
      });

      if (csm) {
        csm.syncFromLight(sky.sunLight, true);
        csm.update();
      }
      webglStage.setLut(preset.lutPreset, preset.lutIntensity);
      foliage.setSunDirection(sky.sunDirection, preset.sunColor);

      chunkManager.updateWaterAtmosphere({
        sunDirection: sky.sunDirection,
        sunColor: preset.sunColor,
        skyHorizonColor: preset.skyHorizonColor,
        skyTopColor: preset.skyTopColor,
        deepColor: preset.waterDeepColor,
        shallowColor: preset.waterShallowColor,
      });

      if (probeCtrl) {
        probeCtrl.bakeAll();
        probeCtrl.update(stage.camera.position);
      }

      if (fx) {
        fx.mesh.removeFromParent();
        fx.dispose();
        fx = createParticleSystem({
          preset: preset.particlePreset,
          count: 140,
          shape: { kind: 'box', center: [0, 2.8, 0], size: [34, 6.5, 34] },
          opacity: preset.particleOpacity,
          seed: seed + 77,
          name: `inf_fx_${preset.id}`,
        });
        const camGroundY = Math.max(
          worldGen.sampleHeight(stage.camera.position.x, stage.camera.position.z),
          WATER_LEVEL,
        );
        fx.mesh.position.set(stage.camera.position.x, camGroundY, stage.camera.position.z);
        stage.scene.add(fx.mesh);
      }
    } else if (isWebGpu) {
      computeSunDirFromAngles(preset.sunAzimuthDeg, preset.sunElevationDeg, sunDirVec);
      stage.scene.background = new THREE.Color(preset.skyHorizonColor);
      if (webgpuFog) {
        webgpuFog.color.set(preset.fogColor);
        webgpuFog.density = preset.fogDensity;
      }
      if (webgpuHemi) {
        webgpuHemi.color.set(preset.hemiSkyColor);
        webgpuHemi.groundColor.set(preset.hemiGroundColor);
        webgpuHemi.intensity = preset.hemiIntensity;
      }
      if (webgpuSun) {
        webgpuSun.color.set(preset.sunColor);
        webgpuSun.intensity = preset.sunIntensity;
        webgpuSun.position.copy(sunDirVec).multiplyScalar(110);
      }
      foliage.setSunDirection(sunDirVec, preset.sunColor);
      chunkManager.updateWaterAtmosphere({
        sunDirection: sunDirVec,
        sunColor: preset.sunColor,
        skyHorizonColor: preset.skyHorizonColor,
        skyTopColor: preset.skyTopColor,
        deepColor: preset.waterDeepColor,
        shallowColor: preset.waterShallowColor,
      });
    }

    hud.setActivePreset(nextId);
    stage.renderHero();
    return nextId;
  }

  function syncSceneAfterPoseChange(): void {
    const cx = stage.camera.position.x;
    const cz = stage.camera.position.z;
    if (sky) {
      sky.skyMesh.position.copy(stage.camera.position);
      sky.skyMesh.updateMatrixWorld();
    }
    if (fx) {
      const groundY = Math.max(worldGen.sampleHeight(cx, cz), WATER_LEVEL);
      fx.mesh.position.set(cx, groundY, cz);
    }
    if (probeCtrl) {
      probeCtrl.update(stage.camera.position);
    }
    if (csm) {
      csm.update();
    }
  }

  // 4. Extend window.__stageblock with teleport(), wrapped resetView(), setPreset(), setMode(), getWorldStats()
  const win = window as unknown as {
    __stageblock?: ExtendedStageblockAPI;
    __WORLD_READY__?: boolean;
  };
  const api = win.__stageblock;
  if (api) {
    api.teleport = (x: number, z: number) => {
      const tx = Number.isFinite(x) ? x : 0;
      const tz = Number.isFinite(z) ? z : 0;
      const vantage = computeCameraPoseForKind(worldGen, tx, tz, null);
      chunkManager.streamAt(vantage.focusPoint[0], vantage.focusPoint[2]);
      updateHeroFocusAt(tx, tz, vantage.focusPoint);
      activeVantage = vantage;

      stage.setCameraOverride(null);
      if (stage.webglStage) stage.webglStage.setCameraOverride(null);

      if (Math.abs(stage.camera.fov - initialFov) > 1e-4) {
        stage.camera.fov = initialFov;
        stage.camera.updateProjectionMatrix();
      }
      explorer.setPose(vantage.position, vantage.target);
      explorer.applyToCamera(stage.camera);
      syncSceneAfterPoseChange();
      stage.renderHero();
      return vantage;
    };

    api.resetView = () => {
      stage.setCameraOverride(null);
      if (stage.webglStage) stage.webglStage.setCameraOverride(null);

      if (Math.abs(stage.camera.fov - initialFov) > 1e-4) {
        stage.camera.fov = initialFov;
        stage.camera.updateProjectionMatrix();
      }
      explorer.setPose(activeVantage.position, activeVantage.target);
      explorer.applyToCamera(stage.camera);
      syncSceneAfterPoseChange();
      stage.renderHero();
    };

    api.setPreset = (id: string) => applyPreset(id);

    api.setMode = (mode: ExplorerMode) => {
      const next: ExplorerMode = mode === 'fly' ? 'fly' : 'walk';
      explorer.setMode(next);
      hud.setMode(next);
      return next;
    };

    api.getWorldStats = () => {
      const chunkStats = chunkManager.getStats();
      return {
        seed: worldGen.seed,
        backend,
        preset: activePresetId,
        mode: explorer.state.mode,
        position: [
          Number(stage.camera.position.x.toFixed(3)),
          Number(stage.camera.position.y.toFixed(3)),
          Number(stage.camera.position.z.toFixed(3)),
        ],
        terrainY: Number(explorer.state.terrainY.toFixed(3)),
        biome: explorer.state.biome,
        ...chunkStats,
        drawCalls: stage.stats.drawCalls,
        triangles: stage.stats.triangles,
        avgFps: Number(stage.stats.avgFps.toFixed(1)),
      };
    };
  }

  // 5. Per-frame simulation & rendering tick
  stage.onTick((dt, elapsed) => {
    explorerInput.update(dt);

    const camX = stage.camera.position.x;
    const camZ = stage.camera.position.z;

    if (sky) {
      sky.update(dt, elapsed);
      sky.skyMesh.position.copy(stage.camera.position);
      sky.skyMesh.updateMatrixWorld();
    }

    if (fx) {
      const groundY = Math.max(worldGen.sampleHeight(camX, camZ), WATER_LEVEL);
      fx.mesh.position.set(camX, groundY, camZ);
      fx.update(dt, elapsed);
    }

    foliage.update(dt, elapsed);
    chunkManager.update(camX, camZ, dt, elapsed, 2);
    originSanctuary.visible = Math.hypot(camX, camZ) <= 224;

    if (probeCtrl) {
      probeCtrl.update(stage.camera.position);
    }
    if (csm) {
      csm.update();
    }

    if (webgpuSun) {
      webgpuSun.position.set(
        camX + sunDirVec.x * 110,
        sunDirVec.y * 110,
        camZ + sunDirVec.z * 110,
      );
      webgpuSun.target.position.set(camX, 0, camZ);
      webgpuSun.target.updateMatrixWorld();
    }

    // Gentle rotation on Origin Sanctuary astrolabe rings when nearby
    const outerRing = originSanctuary.getObjectByName('sanctuary_astrolabe_outer');
    const innerRing = originSanctuary.getObjectByName('sanctuary_astrolabe_inner');
    if (outerRing) outerRing.rotation.y = 0.3 + elapsed * 0.24;
    if (innerRing) innerRing.rotation.z = -0.25 + elapsed * 0.38;

    const cStats = chunkManager.getStats();
    hud.update({
      x: camX,
      z: camZ,
      elevation: stage.camera.position.y,
      biome: worldGen.sampleBiome(camX, camZ).primary,
      activeChunks: cStats.activeChunks,
      fps: stage.stats.avgFps || 60,
    });
  });

  // Initial synchronous render so canvas & stage.stats are populated immediately
  stage.renderHero();
  win.__WORLD_READY__ = true;
  stage.start();

  // Keep references cleanly disposable on page unload
  window.addEventListener('beforeunload', () => {
    explorerInput.dispose();
    hud.dispose();
    disposeDistantMarker();
    chunkManager.disposeAll();
    foliage.dispose();
    materials.dispose();
    fx?.dispose();
    probeCtrl?.dispose();
    csm?.dispose();
    sky?.dispose();
  });
}

void initInfiniteWorld();
