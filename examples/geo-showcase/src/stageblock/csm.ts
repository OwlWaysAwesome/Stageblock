import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import type { StageHandle } from './stage';

export type CsmSplitMode = 'practical' | 'uniform' | 'logarithmic' | 'custom';

export interface CsmOptions {
  cascades?: number;
  maxFar?: number;
  mode?: CsmSplitMode;
  customSplitsCallback?: (cascades: number, near: number, far: number, target: number[]) => void;
  shadowMapSize?: number;
  shadowBias?: number;
  shadowNormalBias?: number;
  shadowRadius?: number;
  lightDirection?: THREE.Vector3;
  sunDirection?: THREE.Vector3;
  lightColor?: THREE.ColorRepresentation;
  lightIntensity?: number;
  lightNear?: number;
  lightFar?: number;
  lightMargin?: number;
  fade?: boolean;
  sourceLight?: THREE.DirectionalLight;
  muteSourceLight?: boolean;
  autoSetupScene?: boolean;
  autoUpdate?: boolean;
}

export interface CsmHandle {
  readonly csm: CSM;
  readonly lights: THREE.DirectionalLight[];
  setupMaterial<T extends THREE.Material>(material: T): T;
  setupObject(root: THREE.Object3D): void;
  setSunDirection(sunDir: THREE.Vector3): void;
  setLight(color: THREE.ColorRepresentation, intensity: number): void;
  syncFromLight(light: THREE.DirectionalLight, muteSource?: boolean): void;
  setFade(enabled: boolean): void;
  updateFrustums(): void;
  update(): void;
  dispose(): void;
}

interface SavedMaterialHooks {
  prevOnBeforeCompile: THREE.Material['onBeforeCompile'];
  hasOwnOnBeforeCompile: boolean;
  prevCustomProgramCacheKey: THREE.Material['customProgramCacheKey'];
  hasOwnCustomProgramCacheKey: boolean;
}

let activeCsmInstances = 0;
let savedLightsFragmentBegin: string | null = null;
let savedLightsParsBegin: string | null = null;

function isIncompatibleMaterial(material: THREE.Material): boolean {
  const mat = material as unknown as Record<string, unknown>;
  return Boolean(
    mat.isShaderMaterial ||
      mat.isMeshBasicMaterial ||
      mat.isPointsMaterial ||
      mat.isSpriteMaterial ||
      mat.isLineBasicMaterial ||
      mat.isMeshDepthMaterial ||
      mat.isMeshDistanceMaterial ||
      mat.isMeshNormalMaterial ||
      mat.isShadowMaterial,
  );
}

/**
 * Cascaded Shadow Maps (`CSM`) block wrapping `three/addons/csm/CSM.js` with
 * dual `three@0.174..0.187` compatibility, global `ShaderChunk` refcounted restoration,
 * idempotent chained `onBeforeCompile` / `customProgramCacheKey` wrapping, and optional
 * `sourceLight` mirroring/muting (e.g. `sky.sunLight`).
 */
export function createCascadedShadows(stage: StageHandle, opts: CsmOptions = {}): CsmHandle {
  const maxFar = Math.max(1, opts.maxFar ?? 140);
  const defaultCascades = maxFar <= 100 ? 2 : 3;
  const cascades = Math.round(THREE.MathUtils.clamp(opts.cascades ?? defaultCascades, 1, 4));
  const mode: CsmSplitMode = opts.mode ?? 'practical';
  const shadowMapSize = Math.max(128, Math.round(opts.shadowMapSize ?? 2048));
  const shadowBias = opts.shadowBias ?? -0.00025;
  const shadowNormalBias = opts.shadowNormalBias ?? 0.02;
  const shadowRadius = opts.shadowRadius ?? 2.0;
  const lightNear = opts.lightNear ?? 1;
  const lightFar = opts.lightFar ?? 400;
  const lightMargin = opts.lightMargin ?? 80;
  const fade = opts.fade ?? true;

  const initialDir = new THREE.Vector3(0.45, -0.75, 0.48).normalize();
  if (opts.sunDirection && opts.sunDirection.lengthSq() > 1e-8) {
    initialDir.copy(opts.sunDirection).negate().normalize();
  } else if (opts.lightDirection && opts.lightDirection.lengthSq() > 1e-8) {
    initialDir.copy(opts.lightDirection).normalize();
  }

  const initialColor = new THREE.Color(opts.lightColor ?? '#ffffff');
  const initialIntensity = opts.lightIntensity ?? 3.0;

  if (activeCsmInstances === 0) {
    savedLightsFragmentBegin = THREE.ShaderChunk.lights_fragment_begin;
    savedLightsParsBegin = THREE.ShaderChunk.lights_pars_begin;
  }

  let csm: CSM;
  try {
    csm = new CSM({
      camera: stage.camera,
      parent: stage.scene,
      cascades,
      maxFar,
      mode,
      customSplitsCallback: opts.customSplitsCallback,
      shadowMapSize,
      shadowBias,
      lightDirection: initialDir,
      lightIntensity: initialIntensity,
      lightNear,
      lightFar,
      lightMargin,
    });
    activeCsmInstances++;
  } catch (err) {
    if (activeCsmInstances === 0) {
      if (savedLightsFragmentBegin !== null) {
        THREE.ShaderChunk.lights_fragment_begin = savedLightsFragmentBegin;
        savedLightsFragmentBegin = null;
      }
      if (savedLightsParsBegin !== null) {
        THREE.ShaderChunk.lights_pars_begin = savedLightsParsBegin;
        savedLightsParsBegin = null;
      }
    }
    throw err;
  }

  // Apply fade BEFORE updateFrustums / autoSetupScene so CSM_FADE & fade bounds are active from frame 0.
  csm.fade = fade;
  csm.updateFrustums();

  const shadowsEnabled = Boolean(stage.renderer.shadowMap.enabled);
  for (let i = 0; i < csm.lights.length; i++) {
    const light = csm.lights[i];
    light.name = `stageblock_csm_light_${i}`;
    light.color.copy(initialColor);
    light.intensity = initialIntensity;
    light.castShadow = shadowsEnabled;
    light.shadow.bias = shadowBias;
    light.shadow.normalBias = shadowNormalBias;
    light.shadow.radius = shadowRadius;
  }

  let disposed = false;
  const wrappedMaterials = new Map<THREE.Material, SavedMaterialHooks>();
  let trackedSourceLight: THREE.DirectionalLight | null = null;
  let savedSourceState: { intensity: number; castShadow: boolean } | null = null;
  const tmpLightPos = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpRayDir = new THREE.Vector3();

  function restoreTrackedSourceLight(): void {
    if (trackedSourceLight && savedSourceState) {
      trackedSourceLight.intensity = savedSourceState.intensity;
      trackedSourceLight.castShadow = savedSourceState.castShadow;
    }
    trackedSourceLight = null;
    savedSourceState = null;
  }

  function setLight(color: THREE.ColorRepresentation, intensity: number): void {
    if (disposed) return;
    const col = new THREE.Color(color);
    csm.lightIntensity = intensity;
    for (let i = 0; i < csm.lights.length; i++) {
      csm.lights[i].color.copy(col);
      csm.lights[i].intensity = intensity;
    }
  }

  function setSunDirection(sunDir: THREE.Vector3): void {
    if (disposed) return;
    if (sunDir.lengthSq() > 1e-8) {
      csm.lightDirection.copy(sunDir).negate().normalize();
    }
  }

  function syncFromLight(light: THREE.DirectionalLight, muteSource = true): void {
    if (disposed) return;

    if (light.parent) {
      light.updateWorldMatrix(true, false);
      light.getWorldPosition(tmpLightPos);
    } else {
      tmpLightPos.copy(light.position);
    }

    if (light.target.parent) {
      light.target.updateWorldMatrix(true, false);
      light.target.getWorldPosition(tmpTargetPos);
    } else {
      tmpTargetPos.copy(light.target.position);
    }

    tmpRayDir.subVectors(tmpTargetPos, tmpLightPos);
    if (tmpRayDir.lengthSq() > 1e-8) {
      csm.lightDirection.copy(tmpRayDir).normalize();
    }

    const effectiveIntensity =
      trackedSourceLight === light && light.intensity === 0 && savedSourceState
        ? savedSourceState.intensity
        : light.intensity;

    setLight(light.color, effectiveIntensity);

    if (muteSource) {
      if (trackedSourceLight && trackedSourceLight !== light) {
        restoreTrackedSourceLight();
      }
      if (trackedSourceLight !== light) {
        trackedSourceLight = light;
        savedSourceState = {
          intensity: light.intensity,
          castShadow: light.castShadow,
        };
      } else if (light.intensity > 0 && savedSourceState) {
        savedSourceState.intensity = light.intensity;
      }
      light.castShadow = false;
      light.intensity = 0;
    }
  }

  if (opts.sourceLight) {
    syncFromLight(opts.sourceLight, opts.muteSourceLight !== false);
  }

  function setupMaterial<T extends THREE.Material>(material: T): T {
    if (disposed || !material) return material;
    if (isIncompatibleMaterial(material)) return material;
    if (wrappedMaterials.has(material)) return material;

    const hasOwnOnBeforeCompile = Object.prototype.hasOwnProperty.call(
      material,
      'onBeforeCompile',
    );
    const prevOnBeforeCompile = material.onBeforeCompile;
    const hasOwnCustomProgramCacheKey = Object.prototype.hasOwnProperty.call(
      material,
      'customProgramCacheKey',
    );
    const prevCustomProgramCacheKey = material.customProgramCacheKey;

    wrappedMaterials.set(material, {
      prevOnBeforeCompile,
      hasOwnOnBeforeCompile,
      prevCustomProgramCacheKey,
      hasOwnCustomProgramCacheKey,
    });

    csm.setupMaterial(material);
    const csmCompile = material.onBeforeCompile;

    material.onBeforeCompile = function (shader, renderer) {
      if (
        prevOnBeforeCompile &&
        prevOnBeforeCompile !== THREE.Material.prototype.onBeforeCompile
      ) {
        prevOnBeforeCompile.call(this, shader, renderer);
      }
      if (csmCompile && csmCompile !== THREE.Material.prototype.onBeforeCompile) {
        csmCompile.call(this, shader, renderer);
      }
    };

    const hasPrevKey =
      prevCustomProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
    material.customProgramCacheKey = () => {
      const base = hasPrevKey ? prevCustomProgramCacheKey.call(material) : '';
      const suffix = `sb_csm_${cascades}_${csm.fade ? 1 : 0}`;
      return base ? `${base}|${suffix}` : suffix;
    };

    material.needsUpdate = true;
    return material;
  }

  function setupObject(root: THREE.Object3D): void {
    if (disposed || !root) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) {
          if (mat[i]) setupMaterial(mat[i]);
        }
      } else if (mat) {
        setupMaterial(mat);
      }
    });
  }

  let csmDirty = true;
  const lastCamMatrix = new THREE.Matrix4();
  const lastProjMatrix = new THREE.Matrix4();
  const lastLightDir = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);

  function setFade(enabled: boolean): void {
    if (disposed) return;
    csm.fade = enabled;
    csm.updateFrustums();
    csmDirty = true;
  }

  function updateFrustums(): void {
    if (disposed) return;
    csm.updateFrustums();
    csmDirty = true;
  }

  function hasCameraOrSunChanged(): boolean {
    if (csmDirty) return true;
    stage.camera.updateMatrixWorld();
    if (!csm.lightDirection.equals(lastLightDir)) return true;
    const cm = stage.camera.matrixWorld.elements;
    const lm = lastCamMatrix.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(cm[i] - lm[i]) > 1e-6) return true;
    }
    const pm = stage.camera.projectionMatrix.elements;
    const lpm = lastProjMatrix.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(pm[i] - lpm[i]) > 1e-6) return true;
    }
    return false;
  }

  function update(): void {
    if (disposed) return;
    if (!hasCameraOrSunChanged()) return;
    csm.update();
    stage.camera.updateMatrixWorld();
    lastCamMatrix.copy(stage.camera.matrixWorld);
    lastProjMatrix.copy(stage.camera.projectionMatrix);
    lastLightDir.copy(csm.lightDirection);
    csmDirty = false;
  }

  if (opts.autoSetupScene !== false) {
    setupObject(stage.scene);
  }

  let unsubTick: (() => void) | null = null;
  if (opts.autoUpdate !== false) {
    unsubTick = stage.onTick(() => {
      update();
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    if (unsubTick) {
      unsubTick();
      unsubTick = null;
    }

    csm.remove();
    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i];
      if (light.shadow.map) {
        light.shadow.map.dispose();
      }
      light.dispose();
    }
    csm.dispose();

    for (const [material, saved] of wrappedMaterials) {
      if (saved.hasOwnOnBeforeCompile) {
        material.onBeforeCompile = saved.prevOnBeforeCompile;
      } else {
        delete (material as { onBeforeCompile?: unknown }).onBeforeCompile;
      }

      if (saved.hasOwnCustomProgramCacheKey) {
        material.customProgramCacheKey = saved.prevCustomProgramCacheKey;
      } else {
        delete (material as { customProgramCacheKey?: unknown }).customProgramCacheKey;
      }

      if (material.defines) {
        delete material.defines.USE_CSM;
        delete material.defines.CSM_CASCADES;
        delete material.defines.CSM_FADE;
      }
      material.needsUpdate = true;
    }
    wrappedMaterials.clear();

    restoreTrackedSourceLight();

    activeCsmInstances = Math.max(0, activeCsmInstances - 1);
    if (activeCsmInstances === 0) {
      if (savedLightsFragmentBegin !== null) {
        THREE.ShaderChunk.lights_fragment_begin = savedLightsFragmentBegin;
        savedLightsFragmentBegin = null;
      }
      if (savedLightsParsBegin !== null) {
        THREE.ShaderChunk.lights_pars_begin = savedLightsParsBegin;
        savedLightsParsBegin = null;
      }
    }
  }

  return {
    csm,
    lights: csm.lights,
    setupMaterial,
    setupObject,
    setSunDirection,
    setLight,
    syncFromLight,
    setFade,
    updateFrustums,
    update,
    dispose,
  };
}
