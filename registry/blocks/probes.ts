import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { StageHandle } from './stage';

export type ProbeVolumeSpec =
  | {
      kind: 'box';
      box: THREE.Box3 | { min: [number, number, number]; max: [number, number, number] };
      transitionMeters?: number;
    }
  | {
      kind: 'sphere';
      center: THREE.Vector3 | [number, number, number];
      radius: number;
      transitionMeters?: number;
    };

export interface ReflectionProbeOptions {
  id?: string;
  position: THREE.Vector3 | [number, number, number];
  resolution?: number;
  near?: number;
  far?: number;
  intensity?: number;
  volume?: ProbeVolumeSpec;
  priority?: number;
  excludeObjects?: THREE.Object3D[];
  excludeAtmosphere?: boolean;
}

export interface ProbeIrradiance {
  average: THREE.Color;
  up: THREE.Color;
  down: THREE.Color;
}

export interface ReflectionProbeHandle {
  readonly id: string;
  readonly position: THREE.Vector3;
  readonly cubeCamera: THREE.CubeCamera;
  readonly envMap: THREE.Texture | null;
  readonly irradiance: ProbeIrradiance;
  readonly volume?: ProbeVolumeSpec;
  readonly priority: number;
  intensity: number;
  bake(opts?: { hideObjects?: THREE.Object3D[] }): THREE.Texture | null;
  sampleFactor(worldPos: THREE.Vector3): number;
  bindMaterial<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
    material: T,
    intensity?: number,
  ): T;
  bindObject(root: THREE.Object3D, intensity?: number): void;
  dispose(): void;
}

export interface ProbeControllerOptions {
  probes: ReflectionProbeOptions[];
  autoBake?: boolean;
  driveSceneEnvironment?: boolean;
  fallbackEnvironment?: THREE.Texture | null;
  fallbackEnvIntensity?: number;
  interiorBounceLight?: THREE.HemisphereLight;
}

export interface ProbeControllerHandle {
  readonly probes: ReflectionProbeHandle[];
  readonly activeProbe: ReflectionProbeHandle | null;
  bakeAll(): void;
  bakeProbe(id: string): void;
  getProbe(id: string): ReflectionProbeHandle | undefined;
  bindObject(root: THREE.Object3D, probeId?: string): void;
  update(pos?: THREE.Vector3): ReflectionProbeHandle | null;
  createDebugHelpers(): THREE.Group;
  dispose(): void;
}

interface StageblockMetaLike {
  role?: string;
  excludeFromProbes?: boolean;
}

interface SavedBoundMaterial {
  prevEnvMap: THREE.Texture | null;
  prevEnvMapIntensity: number;
}

let autoProbeCounter = 0;

function toVector3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  if ((v as THREE.Vector3).isVector3) {
    return (v as THREE.Vector3).clone();
  }
  const arr = v as [number, number, number];
  return new THREE.Vector3(arr[0], arr[1], arr[2]);
}

function normalizeBox3(
  raw: THREE.Box3 | { min: [number, number, number]; max: [number, number, number] },
): THREE.Box3 {
  if ((raw as THREE.Box3).isBox3) {
    return (raw as THREE.Box3).clone();
  }
  const obj = raw as { min: [number, number, number]; max: [number, number, number] };
  return new THREE.Box3(
    new THREE.Vector3(obj.min[0], obj.min[1], obj.min[2]),
    new THREE.Vector3(obj.max[0], obj.max[1], obj.max[2]),
  );
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * IEEE-754 binary16 (half-float) to JS float32 decoder for `THREE.HalfFloatType` render targets.
 */
function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) {
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 0x1f) {
    return f ? NaN : s ? -Infinity : Infinity;
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

function isStandardOrPhysicalMaterial(
  mat: THREE.Material | null | undefined,
): mat is THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
  if (!mat) return false;
  const m = mat as unknown as Record<string, unknown>;
  return Boolean(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial);
}

/**
 * Interior IBL reflection & irradiance probe capturing local environment lighting
 * via `THREE.CubeCamera` + `THREE.PMREMGenerator` and binding `material.envMap` directly
 * (no internal Three.js shader chunk patching, compatible across `three@0.174..0.187`).
 */
export function createReflectionProbe(
  stage: StageHandle,
  opts: ReflectionProbeOptions,
): ReflectionProbeHandle {
  const id = opts.id ?? `probe_${autoProbeCounter++}`;
  const position = toVector3(opts.position);
  const resolution = THREE.MathUtils.clamp(Math.round(opts.resolution ?? 128), 16, 1024);
  const near = Math.max(0.01, opts.near ?? 0.1);
  const far = Math.max(near + 1, opts.far ?? 80);
  const priority = opts.priority ?? 0;
  const excludeAtmosphere = opts.excludeAtmosphere ?? false;
  const excludeObjects = opts.excludeObjects ? opts.excludeObjects.slice() : [];

  const normalizedVolume = opts.volume
    ? opts.volume.kind === 'box'
      ? {
          kind: 'box' as const,
          box: normalizeBox3(opts.volume.box),
          transitionMeters: Math.max(0, opts.volume.transitionMeters ?? 2.0),
        }
      : {
          kind: 'sphere' as const,
          center: toVector3(opts.volume.center),
          radius: Math.max(0, opts.volume.radius),
          transitionMeters: Math.max(0, opts.volume.transitionMeters ?? 2.0),
        }
    : null;

  const cubeRT = new THREE.WebGLCubeRenderTarget(resolution, {
    type: THREE.HalfFloatType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });

  const cubeCamera = new THREE.CubeCamera(near, far, cubeRT);
  cubeCamera.position.copy(position);

  const pmremGenerator = new THREE.PMREMGenerator(stage.renderer);
  let pmremTarget: ReturnType<THREE.PMREMGenerator['fromCubemap']> | null = null;
  let currentEnvMap: THREE.Texture | null = null;
  let probeIntensity = opts.intensity ?? 1.0;
  let disposed = false;

  const irradiance: ProbeIrradiance = {
    average: new THREE.Color(0.55, 0.55, 0.55),
    up: new THREE.Color(0.68, 0.72, 0.78),
    down: new THREE.Color(0.32, 0.29, 0.26),
  };

  const boundMaterials = new Map<THREE.Material, SavedBoundMaterial>();

  const readPatchSize = Math.min(resolution, 16);
  const readBuffer = new Uint16Array(readPatchSize * readPatchSize * 4);
  const readOffset = Math.floor((resolution - readPatchSize) / 2);

  function extractIrradiance(): void {
    const renderer = stage.renderer as THREE.WebGLRenderer & {
      readRenderTargetPixels?: (
        renderTarget: THREE.WebGLRenderTarget | THREE.WebGLRenderTarget<THREE.Texture[]>,
        x: number,
        y: number,
        width: number,
        height: number,
        buffer: Uint16Array,
        activeCubeFaceIndex?: number,
      ) => void;
    };

    if (typeof renderer.readRenderTargetPixels !== 'function') {
      return;
    }

    let totalR = 0;
    let totalG = 0;
    let totalB = 0;
    let totalCount = 0;

    let upR = 0;
    let upG = 0;
    let upB = 0;
    let upCount = 0;

    let downR = 0;
    let downG = 0;
    let downB = 0;
    let downCount = 0;

    try {
      const pixelCount = readPatchSize * readPatchSize;
      for (let face = 0; face < 6; face++) {
        renderer.readRenderTargetPixels(
          cubeRT,
          readOffset,
          readOffset,
          readPatchSize,
          readPatchSize,
          readBuffer,
          face,
        );

        let faceR = 0;
        let faceG = 0;
        let faceB = 0;
        let faceValid = 0;

        for (let p = 0; p < pixelCount; p++) {
          const base = p * 4;
          const r = halfToFloat(readBuffer[base]);
          const g = halfToFloat(readBuffer[base + 1]);
          const b = halfToFloat(readBuffer[base + 2]);
          if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
            continue;
          }
          const cr = THREE.MathUtils.clamp(r, 0, 8);
          const cg = THREE.MathUtils.clamp(g, 0, 8);
          const cb = THREE.MathUtils.clamp(b, 0, 8);
          faceR += cr;
          faceG += cg;
          faceB += cb;
          faceValid++;
        }

        if (faceValid > 0) {
          totalR += faceR;
          totalG += faceG;
          totalB += faceB;
          totalCount += faceValid;

          if (face === 2) {
            // +Y cube face
            upR += faceR;
            upG += faceG;
            upB += faceB;
            upCount += faceValid;
          } else if (face === 3) {
            // -Y cube face
            downR += faceR;
            downG += faceG;
            downB += faceB;
            downCount += faceValid;
          }
        }
      }

      if (totalCount > 0) {
        irradiance.average.setRGB(
          totalR / totalCount,
          totalG / totalCount,
          totalB / totalCount,
        );
      }
      if (upCount > 0) {
        irradiance.up.setRGB(upR / upCount, upG / upCount, upB / upCount);
      } else if (totalCount > 0) {
        irradiance.up.copy(irradiance.average);
      }
      if (downCount > 0) {
        irradiance.down.setRGB(downR / downCount, downG / downCount, downB / downCount);
      } else if (totalCount > 0) {
        irradiance.down.copy(irradiance.average);
      }
    } catch {
      // Headless or mock contexts that disallow HalfFloatType readRenderTargetPixels keep safe defaults.
    }
  }

  function refreshBoundMaterials(hadPrevEnv: boolean): void {
    const hasNextEnv = currentEnvMap !== null;
    for (const [mat] of boundMaterials) {
      const stdMat = mat as THREE.MeshStandardMaterial;
      const matHadEnv = stdMat.envMap !== null;
      stdMat.envMap = currentEnvMap;
      if (matHadEnv !== hasNextEnv || hadPrevEnv !== hasNextEnv) {
        stdMat.needsUpdate = true;
      }
    }
  }

  function bake(bakeOpts?: { hideObjects?: THREE.Object3D[] }): THREE.Texture | null {
    if (disposed) return null;

    const toHide = new Set<THREE.Object3D>();
    for (let i = 0; i < excludeObjects.length; i++) {
      if (excludeObjects[i]) toHide.add(excludeObjects[i]);
    }
    if (bakeOpts?.hideObjects) {
      for (let i = 0; i < bakeOpts.hideObjects.length; i++) {
        if (bakeOpts.hideObjects[i]) toHide.add(bakeOpts.hideObjects[i]);
      }
    }

    stage.scene.traverse((obj) => {
      const meta = obj.userData?.stageblock as StageblockMetaLike | undefined;
      if (!meta) return;
      if (meta.excludeFromProbes === true) {
        toHide.add(obj);
      } else if (excludeAtmosphere && meta.role === 'atmosphere') {
        toHide.add(obj);
      }
    });

    const hiddenObjects: THREE.Object3D[] = [];
    for (const obj of toHide) {
      if (obj.visible) {
        obj.visible = false;
        hiddenObjects.push(obj);
      }
    }

    const prevRenderTarget = stage.renderer.getRenderTarget();
    const hadPrevEnv = currentEnvMap !== null;

    try {
      cubeCamera.position.copy(position);
      cubeCamera.update(stage.renderer, stage.scene);

      const prevPmrem = pmremTarget;
      pmremTarget = pmremGenerator.fromCubemap(cubeRT.texture);
      currentEnvMap = pmremTarget.texture;
      if (prevPmrem) {
        prevPmrem.dispose();
      }

      extractIrradiance();
      refreshBoundMaterials(hadPrevEnv);
    } finally {
      for (let i = 0; i < hiddenObjects.length; i++) {
        hiddenObjects[i].visible = true;
      }
      stage.renderer.setRenderTarget(prevRenderTarget);
    }

    return currentEnvMap;
  }

  function sampleFactor(worldPos: THREE.Vector3): number {
    if (!normalizedVolume) return 1.0;

    if (normalizedVolume.kind === 'box') {
      const b = normalizedVolume.box;
      const dx = Math.max(b.min.x - worldPos.x, 0, worldPos.x - b.max.x);
      const dy = Math.max(b.min.y - worldPos.y, 0, worldPos.y - b.max.y);
      const dz = Math.max(b.min.z - worldPos.z, 0, worldPos.z - b.max.z);
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= 0) return 1.0;
      if (normalizedVolume.transitionMeters <= 0) return 0.0;
      return 1.0 - smoothstep01(0, normalizedVolume.transitionMeters, dist);
    }

    const dist = Math.max(
      0,
      worldPos.distanceTo(normalizedVolume.center) - normalizedVolume.radius,
    );
    if (dist <= 0) return 1.0;
    if (normalizedVolume.transitionMeters <= 0) return 0.0;
    return 1.0 - smoothstep01(0, normalizedVolume.transitionMeters, dist);
  }

  function bindMaterial<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
    material: T,
    intensity?: number,
  ): T {
    if (disposed || !material) return material;

    if (!boundMaterials.has(material)) {
      boundMaterials.set(material, {
        prevEnvMap: material.envMap ?? null,
        prevEnvMapIntensity: material.envMapIntensity ?? 1.0,
      });
    }

    const hadEnv = material.envMap !== null;
    const hasNextEnv = currentEnvMap !== null;
    material.envMap = currentEnvMap;
    material.envMapIntensity = intensity ?? probeIntensity;
    if (hadEnv !== hasNextEnv) {
      material.needsUpdate = true;
    }
    return material;
  }

  function bindObject(root: THREE.Object3D, intensity?: number): void {
    if (disposed || !root) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) {
          const item = mat[i];
          if (isStandardOrPhysicalMaterial(item)) {
            bindMaterial(item, intensity);
          }
        }
      } else if (isStandardOrPhysicalMaterial(mat)) {
        bindMaterial(mat, intensity);
      }
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    for (const [mat, saved] of boundMaterials) {
      const stdMat = mat as THREE.MeshStandardMaterial;
      const hadEnv = stdMat.envMap !== null;
      const hasPrevEnv = saved.prevEnvMap !== null;
      stdMat.envMap = saved.prevEnvMap;
      stdMat.envMapIntensity = saved.prevEnvMapIntensity;
      if (hadEnv !== hasPrevEnv) {
        stdMat.needsUpdate = true;
      }
    }
    boundMaterials.clear();

    if (pmremTarget) {
      pmremTarget.dispose();
      pmremTarget = null;
    }
    currentEnvMap = null;
    cubeRT.dispose();
    pmremGenerator.dispose();
  }

  return {
    id,
    position,
    cubeCamera,
    get envMap() {
      return currentEnvMap;
    },
    irradiance,
    volume: opts.volume,
    priority,
    get intensity() {
      return probeIntensity;
    },
    set intensity(val: number) {
      probeIntensity = val;
    },
    bake,
    sampleFactor,
    bindMaterial,
    bindObject,
    dispose,
  };
}

/**
 * Multi-probe interior IBL controller managing baking, priority/volume zone selection,
 * optional `scene.environment` swapping, interior bounce light coupling, and debug chrome spheres.
 */
export function createProbeController(
  stage: StageHandle,
  opts: ProbeControllerOptions,
): ProbeControllerHandle {
  const probes: ReflectionProbeHandle[] = opts.probes.map((spec, idx) =>
    createReflectionProbe(stage, {
      ...spec,
      id: spec.id ?? `probe_${idx}`,
    }),
  );

  const driveSceneEnvironment = opts.driveSceneEnvironment ?? false;
  const savedSceneEnv = stage.scene.environment;
  const savedSceneEnvIntensity = stage.scene.environmentIntensity;
  const fallbackEnv =
    opts.fallbackEnvironment !== undefined ? opts.fallbackEnvironment : savedSceneEnv;
  const fallbackEnvIntensity =
    opts.fallbackEnvIntensity !== undefined
      ? opts.fallbackEnvIntensity
      : savedSceneEnvIntensity;

  const bounceLight = opts.interiorBounceLight;
  const savedBounceState = bounceLight
    ? {
        color: bounceLight.color.clone(),
        groundColor: bounceLight.groundColor.clone(),
        intensity: bounceLight.intensity,
      }
    : null;

  let activeProbe: ReflectionProbeHandle | null = null;
  let disposed = false;

  const helperGroups: THREE.Group[] = [];
  const helperGeometries: THREE.BufferGeometry[] = [];
  const helperMaterials: THREE.Material[] = [];

  const tmpMeshBox = new THREE.Box3();
  const tmpMeshCenter = new THREE.Vector3();

  function getProbe(id: string): ReflectionProbeHandle | undefined {
    for (let i = 0; i < probes.length; i++) {
      if (probes[i].id === id) return probes[i];
    }
    return undefined;
  }

  function bakeAll(): void {
    if (disposed) return;
    for (let i = 0; i < probes.length; i++) {
      probes[i].bake();
    }
  }

  function bakeProbe(id: string): void {
    if (disposed) return;
    getProbe(id)?.bake();
  }

  function pickProbeForPosition(pos: THREE.Vector3): {
    probe: ReflectionProbeHandle | null;
    factor: number;
  } {
    let best: ReflectionProbeHandle | null = null;
    let bestPriority = -Infinity;
    let bestFactor = 0;

    for (let i = 0; i < probes.length; i++) {
      const probe = probes[i];
      const factor = probe.sampleFactor(pos);
      if (factor <= 0) continue;
      if (
        best === null ||
        probe.priority > bestPriority ||
        (probe.priority === bestPriority && factor > bestFactor)
      ) {
        best = probe;
        bestPriority = probe.priority;
        bestFactor = factor;
      }
    }

    return { probe: best, factor: bestFactor };
  }

  function bindObject(root: THREE.Object3D, probeId?: string): void {
    if (disposed || !root || probes.length === 0) return;

    if (probeId !== undefined) {
      getProbe(probeId)?.bindObject(root);
      return;
    }

    if (probes.length === 1) {
      probes[0].bindObject(root);
      return;
    }

    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;

      tmpMeshBox.setFromObject(mesh);
      if (!tmpMeshBox.isEmpty()) {
        tmpMeshBox.getCenter(tmpMeshCenter);
      } else {
        mesh.getWorldPosition(tmpMeshCenter);
      }

      let chosen = pickProbeForPosition(tmpMeshCenter).probe;
      if (!chosen) {
        let minDistSq = Infinity;
        for (let i = 0; i < probes.length; i++) {
          const dSq = tmpMeshCenter.distanceToSquared(probes[i].position);
          if (dSq < minDistSq) {
            minDistSq = dSq;
            chosen = probes[i];
          }
        }
      }

      if (!chosen) return;

      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (let i = 0; i < mat.length; i++) {
          const item = mat[i];
          if (isStandardOrPhysicalMaterial(item)) {
            chosen.bindMaterial(item);
          }
        }
      } else if (isStandardOrPhysicalMaterial(mat)) {
        chosen.bindMaterial(mat);
      }
    });
  }

  function update(pos?: THREE.Vector3): ReflectionProbeHandle | null {
    if (disposed) return null;
    const targetPos = pos ?? stage.camera.position;
    const { probe: best, factor: bestFactor } = pickProbeForPosition(targetPos);
    activeProbe = best;

    if (driveSceneEnvironment) {
      if (best && best.envMap) {
        stage.scene.environment = best.envMap;
        stage.scene.environmentIntensity = THREE.MathUtils.lerp(
          fallbackEnvIntensity,
          best.intensity,
          bestFactor,
        );
      } else {
        stage.scene.environment = fallbackEnv;
        stage.scene.environmentIntensity = fallbackEnvIntensity;
      }
    }

    if (bounceLight && savedBounceState) {
      if (best) {
        const baseIntensity =
          savedBounceState.intensity > 0 ? savedBounceState.intensity : 0.65;
        bounceLight.color.copy(best.irradiance.up);
        bounceLight.groundColor.copy(best.irradiance.down);
        bounceLight.intensity = baseIntensity * bestFactor;
      } else {
        bounceLight.intensity = 0;
      }
    }

    return activeProbe;
  }

  function createDebugHelpers(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'stageblock_probe_helpers';
    group.userData.stageblock = {
      role: 'atmosphere',
      allowFloat: true,
      allowOverlap: true,
      excludeFromGtao: true,
      excludeFromProbes: true,
    };

    const geo = new THREE.SphereGeometry(0.35, 24, 16);
    helperGeometries.push(geo);

    for (let i = 0; i < probes.length; i++) {
      const probe = probes[i];
      const mat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 1.0,
        roughness: 0.05,
        envMap: probe.envMap,
        envMapIntensity: probe.intensity,
      });
      helperMaterials.push(mat);

      const sphere = new THREE.Mesh(geo, mat);
      sphere.name = `stageblock_probe_helper_${probe.id}`;
      sphere.position.copy(probe.position);
      sphere.castShadow = false;
      sphere.receiveShadow = false;
      sphere.userData.stageblock = {
        role: 'atmosphere',
        allowFloat: true,
        allowOverlap: true,
        excludeFromGtao: true,
        excludeFromProbes: true,
      };
      group.add(sphere);
    }

    helperGroups.push(group);
    return group;
  }

  if (opts.autoBake !== false) {
    bakeAll();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    activeProbe = null;

    if (driveSceneEnvironment) {
      stage.scene.environment = savedSceneEnv;
      stage.scene.environmentIntensity = savedSceneEnvIntensity;
    }

    if (bounceLight && savedBounceState) {
      bounceLight.color.copy(savedBounceState.color);
      bounceLight.groundColor.copy(savedBounceState.groundColor);
      bounceLight.intensity = savedBounceState.intensity;
    }

    for (let i = 0; i < helperGroups.length; i++) {
      helperGroups[i].removeFromParent();
    }
    helperGroups.length = 0;
    for (let i = 0; i < helperGeometries.length; i++) {
      helperGeometries[i].dispose();
    }
    helperGeometries.length = 0;
    for (let i = 0; i < helperMaterials.length; i++) {
      helperMaterials[i].dispose();
    }
    helperMaterials.length = 0;

    for (let i = 0; i < probes.length; i++) {
      probes[i].dispose();
    }
  }

  return {
    probes,
    get activeProbe() {
      return activeProbe;
    },
    bakeAll,
    bakeProbe,
    getProbe,
    bindObject,
    update,
    createDebugHelpers,
    dispose,
  };
}

// ============================================================================
// Lightweight 3D Interior Irradiance / SH Bounce Grid (v3.0)
// ============================================================================

export interface IrradianceGridOptions {
  /** World-space 3D bounding volume covered by the irradiance probe grid. */
  bounds: THREE.Box3 | { min: [number, number, number]; max: [number, number, number] };
  /** Grid probe counts `[nx, ny, nz]` along X, Y, Z (each clamped to `[1..8]`, default `[3, 2, 3]`). */
  counts?: [number, number, number];
  /** Low-res cubemap capture resolution per probe during `bake()` (clamped `[8..64]`, default `16`). */
  resolution?: number;
  /** CubeCamera near clip in meters (default `0.1`). */
  near?: number;
  /** CubeCamera far clip in meters (default `40`). */
  far?: number;
  /** Bounce `HemisphereLight` intensity multiplier when inside `bounds` (default `0.45`). */
  bounceIntensity?: number;
  /** Optional caller-owned `HemisphereLight` to drive; if omitted and `attachBounceLight !== false`, manages an internal light. */
  bounceLight?: THREE.HemisphereLight;
  /** Automatically create and add a subtle bounce `HemisphereLight` to `stage.scene` when `bounceLight` is omitted (default `true`). */
  attachBounceLight?: boolean;
  /** Transition falloff distance in meters outside `bounds` where bounce fill smoothly attenuates to 0 (default `2.5`). */
  transitionMeters?: number;
  /** Automatically run `bake()` during creation (default `false`). */
  autoBake?: boolean;
  /** Objects to hide while baking grid probes. */
  excludeObjects?: THREE.Object3D[];
  /** Exclude `role: 'atmosphere'` objects while baking grid probes (default `false`). */
  excludeAtmosphere?: boolean;
  /** Optional custom sampler for analytic/procedural overrides or deterministic headless baking. */
  customSampler?: (worldPos: THREE.Vector3) => {
    up: THREE.ColorRepresentation;
    down: THREE.ColorRepresentation;
    average?: THREE.ColorRepresentation;
    sh?: THREE.SphericalHarmonics3;
  };
}

export interface IrradianceSample {
  /** Overall average ambient irradiance color. */
  average: THREE.Color;
  /** Upper-hemisphere (`+Y`) irradiance color (sky / ceiling fill). */
  up: THREE.Color;
  /** Lower-hemisphere (`-Y`) irradiance color (floor / ground bounce). */
  down: THREE.Color;
  /** Trilinearly interpolated L2 Spherical Harmonics (`THREE.SphericalHarmonics3`). */
  sh: THREE.SphericalHarmonics3;
  /** Smooth `[0..1]` volume membership weight (`1` inside `bounds`, attenuating over `transitionMeters`). */
  weight: number;
}

export interface IrradianceGridHandle {
  readonly bounds: THREE.Box3;
  readonly counts: readonly [number, number, number];
  readonly probeCount: number;
  readonly probePositions: readonly THREE.Vector3[];
  readonly bounceLight: THREE.HemisphereLight | null;
  readonly baked: boolean;
  bake(opts?: { hideObjects?: THREE.Object3D[] }): void;
  sampleAt(
    point: THREE.Vector3 | [number, number, number],
    out?: IrradianceSample,
  ): IrradianceSample;
  update(
    cameraOrPos?: THREE.Camera | THREE.Object3D | THREE.Vector3 | [number, number, number],
  ): IrradianceSample;
  createDebugHelpers(): THREE.Group;
  dispose(): void;
}

interface GridNodeIrradiance {
  average: THREE.Color;
  up: THREE.Color;
  down: THREE.Color;
  sh: THREE.SphericalHarmonics3;
}

function populateHemisphereSh(
  up: THREE.Color,
  down: THREE.Color,
  target: THREE.SphericalHarmonics3,
): void {
  target.zero();
  // Exact Three.js SphericalHarmonics3 band-0 & band-1 projection of a two-tone hemisphere:
  // coeff[0] = 2*sqrt(pi) * avg, coeff[1] = 0.488603 * pi * (up - down)
  const k0 = 3.5449077 * 0.5;
  const k1 = 1.5349901;
  target.coefficients[0].set(
    (up.r + down.r) * k0,
    (up.g + down.g) * k0,
    (up.b + down.b) * k0,
  );
  target.coefficients[1].set(
    (up.r - down.r) * k1,
    (up.g - down.g) * k1,
    (up.b - down.b) * k1,
  );
}

function cubeFaceDirection(face: number, u: number, v: number, out: THREE.Vector3): THREE.Vector3 {
  switch (face) {
    case 0:
      return out.set(1, -v, -u).normalize();
    case 1:
      return out.set(-1, -v, u).normalize();
    case 2:
      return out.set(u, 1, v).normalize();
    case 3:
      return out.set(u, -1, -v).normalize();
    case 4:
      return out.set(u, -v, 1).normalize();
    default:
      return out.set(-u, -v, -1).normalize();
  }
}

function createEmptyIrradianceSample(): IrradianceSample {
  return {
    average: new THREE.Color(0.55, 0.55, 0.55),
    up: new THREE.Color(0.68, 0.70, 0.73),
    down: new THREE.Color(0.42, 0.41, 0.40),
    sh: new THREE.SphericalHarmonics3(),
    weight: 0,
  };
}

function cloneIrradianceSample(src: IrradianceSample): IrradianceSample {
  const sh = new THREE.SphericalHarmonics3();
  sh.copy(src.sh);
  return {
    average: src.average.clone(),
    up: src.up.clone(),
    down: src.down.clone(),
    sh,
    weight: src.weight,
  };
}

/**
 * Lightweight 3D grid of interior bounce / hemisphere L2 Spherical Harmonics samples.
 * Reuses a single low-res `CubeCamera` + `WebGLCubeRenderTarget` during `bake()`, trilinearly
 * interpolates irradiance via `sampleAt()`, and smoothly drives a subtle bounce `HemisphereLight`
 * via `update(cameraOrPos)` at near-zero runtime cost.
 */
export function createIrradianceGrid(
  stage: StageHandle,
  opts: IrradianceGridOptions,
): IrradianceGridHandle {
  const bounds = normalizeBox3(opts.bounds);
  const rawCounts = opts.counts ?? [3, 2, 3];
  const nx = THREE.MathUtils.clamp(Math.round(rawCounts[0] ?? 3), 1, 8);
  const ny = THREE.MathUtils.clamp(Math.round(rawCounts[1] ?? 2), 1, 8);
  const nz = THREE.MathUtils.clamp(Math.round(rawCounts[2] ?? 3), 1, 8);
  const counts: readonly [number, number, number] = [nx, ny, nz];

  const resolution = THREE.MathUtils.clamp(Math.round(opts.resolution ?? 16), 8, 64);
  const near = Math.max(0.01, opts.near ?? 0.1);
  const far = Math.max(near + 1, opts.far ?? 40);
  const bounceIntensity = Math.max(0, opts.bounceIntensity ?? 0.45);
  const transitionMeters = Math.max(0, opts.transitionMeters ?? 2.5);
  const excludeAtmosphere = opts.excludeAtmosphere ?? false;
  const excludeObjects = opts.excludeObjects ? opts.excludeObjects.slice() : [];
  const customSampler = opts.customSampler;

  const probeCount = nx * ny * nz;
  const probePositions: THREE.Vector3[] = [];
  const nodes: GridNodeIrradiance[] = [];

  const spanX = bounds.max.x - bounds.min.x;
  const spanY = bounds.max.y - bounds.min.y;
  const spanZ = bounds.max.z - bounds.min.z;

  const defaultUp = new THREE.Color(0.68, 0.70, 0.73);
  const defaultDown = new THREE.Color(0.42, 0.41, 0.40);
  const defaultAvg = new THREE.Color(0.55, 0.55, 0.55);

  for (let iz = 0; iz < nz; iz++) {
    const tz = nz === 1 ? 0.5 : iz / (nz - 1);
    const pz = bounds.min.z + tz * spanZ;
    for (let iy = 0; iy < ny; iy++) {
      const ty = ny === 1 ? 0.5 : iy / (ny - 1);
      const py = bounds.min.y + ty * spanY;
      for (let ix = 0; ix < nx; ix++) {
        const tx = nx === 1 ? 0.5 : ix / (nx - 1);
        const px = bounds.min.x + tx * spanX;
        probePositions.push(new THREE.Vector3(px, py, pz));
        const sh = new THREE.SphericalHarmonics3();
        populateHemisphereSh(defaultUp, defaultDown, sh);
        nodes.push({
          average: defaultAvg.clone(),
          up: defaultUp.clone(),
          down: defaultDown.clone(),
          sh,
        });
      }
    }
  }

  let bounceLight: THREE.HemisphereLight | null = opts.bounceLight ?? null;
  const ownsBounceLight = !bounceLight && opts.attachBounceLight !== false;
  const savedExternalBounce = bounceLight
    ? {
        color: bounceLight.color.clone(),
        groundColor: bounceLight.groundColor.clone(),
        intensity: bounceLight.intensity,
      }
    : null;

  if (ownsBounceLight) {
    bounceLight = new THREE.HemisphereLight(defaultUp.clone(), defaultDown.clone(), 0);
    bounceLight.name = 'stageblock_irradiance_grid_bounce';
    stage.scene.add(bounceLight);
  }

  const cubeRT = new THREE.WebGLCubeRenderTarget(resolution, {
    type: THREE.HalfFloatType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const cubeCamera = new THREE.CubeCamera(near, far, cubeRT);

  const readBuffer = new Uint16Array(resolution * resolution * 4);
  const sampleStride = Math.max(1, Math.floor(resolution / 16));

  let baked = false;
  let disposed = false;

  const helperGroups: THREE.Group[] = [];
  const helperGeometries: THREE.BufferGeometry[] = [];
  const helperMaterials: THREE.Material[] = [];

  const tmpDir = new THREE.Vector3();
  const tmpQueryPos = new THREE.Vector3();
  const tmpSample = createEmptyIrradianceSample();
  const tmpColor = new THREE.Color();

  function nodeIndex(ix: number, iy: number, iz: number): number {
    return (iz * ny + iy) * nx + ix;
  }

  function extractNodeFromCubeRT(node: GridNodeIrradiance): void {
    const renderer = stage.renderer as THREE.WebGLRenderer & {
      readRenderTargetPixels?: (
        renderTarget: THREE.WebGLRenderTarget | THREE.WebGLRenderTarget<THREE.Texture[]>,
        x: number,
        y: number,
        width: number,
        height: number,
        buffer: Uint16Array,
        activeCubeFaceIndex?: number,
      ) => void;
    };

    if (typeof renderer.readRenderTargetPixels !== 'function') {
      populateHemisphereSh(node.up, node.down, node.sh);
      return;
    }

    let totalR = 0;
    let totalG = 0;
    let totalB = 0;
    let totalWeight = 0;

    let upR = 0;
    let upG = 0;
    let upB = 0;
    let upWeight = 0;

    let downR = 0;
    let downG = 0;
    let downB = 0;
    let downWeight = 0;

    const shCoeffs = new Float64Array(9 * 3);

    try {
      for (let face = 0; face < 6; face++) {
        renderer.readRenderTargetPixels(
          cubeRT,
          0,
          0,
          resolution,
          resolution,
          readBuffer,
          face,
        );

        for (let py = 0; py < resolution; py += sampleStride) {
          const v = ((py + 0.5) / resolution) * 2 - 1;
          for (let px = 0; px < resolution; px += sampleStride) {
            const u = ((px + 0.5) / resolution) * 2 - 1;
            const base = (py * resolution + px) * 4;
            const r = halfToFloat(readBuffer[base]);
            const g = halfToFloat(readBuffer[base + 1]);
            const b = halfToFloat(readBuffer[base + 2]);
            if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
              continue;
            }
            const cr = THREE.MathUtils.clamp(r, 0, 8);
            const cg = THREE.MathUtils.clamp(g, 0, 8);
            const cb = THREE.MathUtils.clamp(b, 0, 8);

            cubeFaceDirection(face, u, v, tmpDir);
            const invDist2 = 1 + u * u + v * v;
            const dOmega = 1 / (invDist2 * Math.sqrt(invDist2));

            totalR += cr * dOmega;
            totalG += cg * dOmega;
            totalB += cb * dOmega;
            totalWeight += dOmega;

            if (face === 2 || tmpDir.y > 0.15) {
              const wy = face === 2 ? dOmega * 1.5 : dOmega * tmpDir.y;
              upR += cr * wy;
              upG += cg * wy;
              upB += cb * wy;
              upWeight += wy;
            }
            if (face === 3 || tmpDir.y < -0.15) {
              const wy = face === 3 ? dOmega * 1.5 : dOmega * -tmpDir.y;
              downR += cr * wy;
              downG += cg * wy;
              downB += cb * wy;
              downWeight += wy;
            }

            const x = tmpDir.x;
            const y = tmpDir.y;
            const z = tmpDir.z;
            const b0 = 0.282095 * dOmega;
            const b1 = 0.488603 * y * dOmega;
            const b2 = 0.488603 * z * dOmega;
            const b3 = 0.488603 * x * dOmega;
            const b4 = 1.092548 * x * y * dOmega;
            const b5 = 1.092548 * y * z * dOmega;
            const b6 = 0.315392 * (3 * z * z - 1) * dOmega;
            const b7 = 1.092548 * x * z * dOmega;
            const b8 = 0.546274 * (x * x - y * y) * dOmega;

            const basis = [b0, b1, b2, b3, b4, b5, b6, b7, b8];
            for (let m = 0; m < 9; m++) {
              const w = basis[m];
              shCoeffs[m * 3] += cr * w;
              shCoeffs[m * 3 + 1] += cg * w;
              shCoeffs[m * 3 + 2] += cb * w;
            }
          }
        }
      }

      if (totalWeight > 1e-6) {
        node.average.setRGB(totalR / totalWeight, totalG / totalWeight, totalB / totalWeight);
        if (upWeight > 1e-6) {
          node.up.setRGB(upR / upWeight, upG / upWeight, upB / upWeight);
        } else {
          node.up.copy(node.average);
        }
        if (downWeight > 1e-6) {
          node.down.setRGB(downR / downWeight, downG / downWeight, downB / downWeight);
        } else {
          node.down.copy(node.average);
        }

        const normOmega = (4 * Math.PI) / totalWeight;
        for (let m = 0; m < 9; m++) {
          node.sh.coefficients[m].set(
            shCoeffs[m * 3] * normOmega,
            shCoeffs[m * 3 + 1] * normOmega,
            shCoeffs[m * 3 + 2] * normOmega,
          );
        }
      } else {
        populateHemisphereSh(node.up, node.down, node.sh);
      }
    } catch {
      // Headless or mock contexts without HalfFloatType readRenderTargetPixels keep safe defaults.
      populateHemisphereSh(node.up, node.down, node.sh);
    }
  }

  function bake(bakeOpts?: { hideObjects?: THREE.Object3D[] }): void {
    if (disposed) return;

    if (customSampler) {
      for (let i = 0; i < probeCount; i++) {
        const res = customSampler(probePositions[i]);
        const node = nodes[i];
        node.up.set(res.up);
        node.down.set(res.down);
        if (res.average !== undefined) {
          node.average.set(res.average);
        } else {
          node.average.copy(node.up).lerp(node.down, 0.5);
        }
        if (res.sh) {
          node.sh.copy(res.sh);
        } else {
          populateHemisphereSh(node.up, node.down, node.sh);
        }
      }
      baked = true;
      return;
    }

    const toHide = new Set<THREE.Object3D>();
    for (let i = 0; i < excludeObjects.length; i++) {
      if (excludeObjects[i]) toHide.add(excludeObjects[i]);
    }
    if (bakeOpts?.hideObjects) {
      for (let i = 0; i < bakeOpts.hideObjects.length; i++) {
        if (bakeOpts.hideObjects[i]) toHide.add(bakeOpts.hideObjects[i]);
      }
    }

    stage.scene.traverse((obj) => {
      const meta = obj.userData?.stageblock as StageblockMetaLike | undefined;
      if (!meta) return;
      if (meta.excludeFromProbes === true) {
        toHide.add(obj);
      } else if (excludeAtmosphere && meta.role === 'atmosphere') {
        toHide.add(obj);
      }
    });

    const hiddenObjects: THREE.Object3D[] = [];
    for (const obj of toHide) {
      if (obj.visible) {
        obj.visible = false;
        hiddenObjects.push(obj);
      }
    }

    const prevBounceIntensity = bounceLight ? bounceLight.intensity : 0;
    if (bounceLight) {
      bounceLight.intensity = 0;
    }

    const hasRenderTargetApi =
      typeof (stage.renderer as { getRenderTarget?: unknown }).getRenderTarget === 'function' &&
      typeof (stage.renderer as { setRenderTarget?: unknown }).setRenderTarget === 'function' &&
      typeof (stage.renderer as { render?: unknown }).render === 'function';
    const prevRenderTarget = hasRenderTargetApi ? stage.renderer.getRenderTarget() : null;

    try {
      for (let i = 0; i < probeCount; i++) {
        const node = nodes[i];
        if (hasRenderTargetApi) {
          cubeCamera.position.copy(probePositions[i]);
          cubeCamera.update(stage.renderer, stage.scene);
          extractNodeFromCubeRT(node);
        } else {
          populateHemisphereSh(node.up, node.down, node.sh);
        }
      }
      baked = true;
    } finally {
      if (bounceLight) {
        bounceLight.intensity = prevBounceIntensity;
      }
      for (let i = 0; i < hiddenObjects.length; i++) {
        hiddenObjects[i].visible = true;
      }
      if (hasRenderTargetApi) {
        stage.renderer.setRenderTarget(prevRenderTarget);
      }
    }
  }

  function computeVolumeWeight(p: THREE.Vector3): number {
    const dx = Math.max(bounds.min.x - p.x, 0, p.x - bounds.max.x);
    const dy = Math.max(bounds.min.y - p.y, 0, p.y - bounds.max.y);
    const dz = Math.max(bounds.min.z - p.z, 0, p.z - bounds.max.z);
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0) return 1.0;
    if (transitionMeters <= 0) return 0.0;
    return 1.0 - smoothstep01(0, transitionMeters, dist);
  }

  function sampleAt(
    point: THREE.Vector3 | [number, number, number],
    out?: IrradianceSample,
  ): IrradianceSample {
    const result = out ?? createEmptyIrradianceSample();
    if (Array.isArray(point)) {
      tmpQueryPos.set(point[0], point[1], point[2]);
    } else {
      tmpQueryPos.copy(point);
    }

    const u =
      nx === 1 || Math.abs(spanX) < 1e-6
        ? 0
        : THREE.MathUtils.clamp((tmpQueryPos.x - bounds.min.x) / spanX, 0, 1) * (nx - 1);
    const v =
      ny === 1 || Math.abs(spanY) < 1e-6
        ? 0
        : THREE.MathUtils.clamp((tmpQueryPos.y - bounds.min.y) / spanY, 0, 1) * (ny - 1);
    const w =
      nz === 1 || Math.abs(spanZ) < 1e-6
        ? 0
        : THREE.MathUtils.clamp((tmpQueryPos.z - bounds.min.z) / spanZ, 0, 1) * (nz - 1);

    const x0 = Math.floor(u);
    const x1 = Math.min(nx - 1, x0 + 1);
    const tx = u - x0;

    const y0 = Math.floor(v);
    const y1 = Math.min(ny - 1, y0 + 1);
    const ty = v - y0;

    const z0 = Math.floor(w);
    const z1 = Math.min(nz - 1, z0 + 1);
    const tz = w - z0;

    const wx0 = 1 - tx;
    const wy0 = 1 - ty;
    const wz0 = 1 - tz;

    const corners: Array<[GridNodeIrradiance, number]> = [
      [nodes[nodeIndex(x0, y0, z0)], wx0 * wy0 * wz0],
      [nodes[nodeIndex(x1, y0, z0)], tx * wy0 * wz0],
      [nodes[nodeIndex(x0, y1, z0)], wx0 * ty * wz0],
      [nodes[nodeIndex(x1, y1, z0)], tx * ty * wz0],
      [nodes[nodeIndex(x0, y0, z1)], wx0 * wy0 * tz],
      [nodes[nodeIndex(x1, y0, z1)], tx * wy0 * tz],
      [nodes[nodeIndex(x0, y1, z1)], wx0 * ty * tz],
      [nodes[nodeIndex(x1, y1, z1)], tx * ty * tz],
    ];

    let avgR = 0;
    let avgG = 0;
    let avgB = 0;
    let upR = 0;
    let upG = 0;
    let upB = 0;
    let downR = 0;
    let downG = 0;
    let downB = 0;

    result.sh.zero();

    for (let i = 0; i < corners.length; i++) {
      const [node, weight] = corners[i];
      if (weight <= 0) continue;
      avgR += node.average.r * weight;
      avgG += node.average.g * weight;
      avgB += node.average.b * weight;
      upR += node.up.r * weight;
      upG += node.up.g * weight;
      upB += node.up.b * weight;
      downR += node.down.r * weight;
      downG += node.down.g * weight;
      downB += node.down.b * weight;

      for (let m = 0; m < 9; m++) {
        result.sh.coefficients[m].addScaledVector(node.sh.coefficients[m], weight);
      }
    }

    result.average.setRGB(avgR, avgG, avgB);
    result.up.setRGB(upR, upG, upB);
    result.down.setRGB(downR, downG, downB);
    result.weight = computeVolumeWeight(tmpQueryPos);
    return result;
  }

  function update(
    cameraOrPos?: THREE.Camera | THREE.Object3D | THREE.Vector3 | [number, number, number],
  ): IrradianceSample {
    if (disposed) {
      return createEmptyIrradianceSample();
    }

    if (!cameraOrPos) {
      stage.camera.getWorldPosition(tmpQueryPos);
    } else if (Array.isArray(cameraOrPos)) {
      tmpQueryPos.set(cameraOrPos[0], cameraOrPos[1], cameraOrPos[2]);
    } else if ((cameraOrPos as THREE.Vector3).isVector3) {
      tmpQueryPos.copy(cameraOrPos as THREE.Vector3);
    } else {
      (cameraOrPos as THREE.Object3D).getWorldPosition(tmpQueryPos);
    }

    sampleAt(tmpQueryPos, tmpSample);

    if (bounceLight) {
      bounceLight.color.copy(tmpSample.up);
      bounceLight.groundColor.copy(tmpSample.down);
      bounceLight.intensity = bounceIntensity * tmpSample.weight;
    }

    return cloneIrradianceSample(tmpSample);
  }

  function createDebugHelpers(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'stageblock_irradiance_grid_helpers';
    group.userData.stageblock = {
      role: 'atmosphere',
      allowFloat: true,
      allowOverlap: true,
      excludeFromGtao: true,
      excludeFromProbes: true,
    };

    const geo = new THREE.SphereGeometry(0.18, 14, 10);
    helperGeometries.push(geo);

    for (let i = 0; i < probeCount; i++) {
      tmpColor.copy(nodes[i].average);
      const mat = new THREE.MeshBasicMaterial({ color: tmpColor });
      helperMaterials.push(mat);

      const sphere = new THREE.Mesh(geo, mat);
      sphere.name = `stageblock_irradiance_node_${i}`;
      sphere.position.copy(probePositions[i]);
      sphere.castShadow = false;
      sphere.receiveShadow = false;
      sphere.userData.stageblock = {
        role: 'atmosphere',
        allowFloat: true,
        allowOverlap: true,
        excludeFromGtao: true,
        excludeFromProbes: true,
      };
      group.add(sphere);
    }

    helperGroups.push(group);
    return group;
  }

  if (opts.autoBake === true) {
    bake();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    if (bounceLight) {
      if (ownsBounceLight) {
        bounceLight.removeFromParent();
        bounceLight.dispose();
      } else if (savedExternalBounce) {
        bounceLight.color.copy(savedExternalBounce.color);
        bounceLight.groundColor.copy(savedExternalBounce.groundColor);
        bounceLight.intensity = savedExternalBounce.intensity;
      }
    }

    for (let i = 0; i < helperGroups.length; i++) {
      helperGroups[i].removeFromParent();
    }
    helperGroups.length = 0;
    for (let i = 0; i < helperGeometries.length; i++) {
      helperGeometries[i].dispose();
    }
    helperGeometries.length = 0;
    for (let i = 0; i < helperMaterials.length; i++) {
      helperMaterials[i].dispose();
    }
    helperMaterials.length = 0;

    cubeRT.dispose();
  }

  return {
    bounds,
    counts,
    probeCount,
    probePositions,
    bounceLight,
    get baked() {
      return baked;
    },
    bake,
    sampleAt,
    update,
    createDebugHelpers,
    dispose,
  };
}

export interface PlanarReflectorOptions {
  /** Plane dimensions `[width, height]` in meters or circular `{ radius }` (default `[16, 16]`). */
  size?: [number, number] | { radius: number };
  /** Optional custom planar geometry in local XY (`+Z` normal). Overrides `size`. */
  geometry?: THREE.BufferGeometry;
  /** `'horizontal'` rotates plane onto world XZ (`+Y` normal, e.g. floor/plaza); `'vertical'` keeps `+Z` normal (e.g. wall mirror). Default `'horizontal'`. */
  orientation?: 'horizontal' | 'vertical';
  /** World-space position of the reflector center (default `[0, 0, 0]`). */
  position?: THREE.Vector3 | [number, number, number];
  /** Underlying surface color blended beneath Fresnel reflections (default `'#1c2026'`). */
  baseColor?: THREE.ColorRepresentation;
  /** Reflection color tint multiplier (default `'#ffffff'`). */
  tint?: THREE.ColorRepresentation;
  /** Peak reflection strength `[0..1]` (default `0.78`; `1.0` for pure mirror, `0.35..0.6` for polished stone). */
  reflectivity?: number;
  /** Fresnel grazing exponent `[0..6]` (`0` = angle-independent mirror, default `2.2`). */
  fresnelPower?: number;
  /** Minimum facing-angle reflection floor `[0..1]` (`1.0` = pure mirror, default `0.18`). */
  fresnelBias?: number;
  /** Reflection blur softness `[0..1]` simulating satin/semi-gloss floor roughness (default `0.08`). */
  roughness?: number;
  /** Surface opacity `[0..1]` (default `1.0`; use `< 1.0` for transparent glossy/wet glaze overlays). */
  opacity?: number;
  /** Viewport-relative reflection texture scale clamped `[128, 1024]` (default `0.5`). */
  reflectionScale?: number;
  /** Explicit square reflection texture size in pixels (overrides `reflectionScale`). */
  reflectionTextureSize?: number;
  /** Layer indices (`1..31`) disabled on the virtual reflection camera to omit heavy distant meshes. */
  reflectionExcludeLayers?: number[];
  /** Planar clip bias to avoid reflection acne (default `0.003`). */
  clipBias?: number;
  /** Optional mesh name (default `'stageblock_planar_reflector'`). */
  name?: string;
}

export interface PlanarReflectorHandle {
  readonly mesh: THREE.Mesh;
  setReflectivity(value: number): void;
  setRoughness(value: number): void;
  setOpacity(value: number): void;
  dispose(): void;
}

/**
 * General-purpose planar reflection surface (`Reflector`) decoupled from water waves/foam —
 * ideal for polished marble/terrazzo floors, wall mirrors, rain-slicked plazas, and ice.
 * Automatically skips reflection rendering during `?lens=sheet`, GTAO, depth/normal G-buffer,
 * and orthographic camera passes.
 */
export function createPlanarReflector(opts: PlanarReflectorOptions = {}): PlanarReflectorHandle {
  const orientation = opts.orientation ?? 'horizontal';
  const ownsGeometry = !opts.geometry;
  let geometry: THREE.BufferGeometry;
  if (opts.geometry) {
    geometry = opts.geometry;
  } else if (opts.size && !Array.isArray(opts.size) && 'radius' in opts.size) {
    geometry = new THREE.CircleGeometry(Math.max(0.1, opts.size.radius), 48);
  } else {
    const [w, h] = Array.isArray(opts.size) ? opts.size : [16, 16];
    geometry = new THREE.PlaneGeometry(Math.max(0.1, w), Math.max(0.1, h));
  }

  const hasExplicitSize = opts.reflectionTextureSize !== undefined;
  const reflectionScale = THREE.MathUtils.clamp(opts.reflectionScale ?? 0.5, 0.15, 1.0);
  const initialBaseW =
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1024;
  const initialBaseH =
    typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 1024;
  const initialW = hasExplicitSize
    ? Math.max(128, Math.round(opts.reflectionTextureSize!))
    : THREE.MathUtils.clamp(Math.round(initialBaseW * reflectionScale), 128, 1024);
  const initialH = hasExplicitSize
    ? Math.max(128, Math.round(opts.reflectionTextureSize!))
    : THREE.MathUtils.clamp(Math.round(initialBaseH * reflectionScale), 128, 1024);

  const excludeLayers = (opts.reflectionExcludeLayers ?? []).filter(
    (l) => Number.isInteger(l) && l >= 1 && l <= 31,
  );

  const baseColor = new THREE.Color(opts.baseColor ?? '#1c2026');
  const tint = new THREE.Color(opts.tint ?? '#ffffff');
  const reflectivity = THREE.MathUtils.clamp(opts.reflectivity ?? 0.78, 0, 1);
  const fresnelPower = THREE.MathUtils.clamp(opts.fresnelPower ?? 2.2, 0, 6);
  const fresnelBias = THREE.MathUtils.clamp(opts.fresnelBias ?? 0.18, 0, 1);
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.08, 0, 1);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 1.0, 0, 1);

  const planarShader = {
    name: 'StageblockPlanarReflectorShader',
    uniforms: {
      color: { value: tint },
      tDiffuse: { value: null as THREE.Texture | null },
      textureMatrix: { value: new THREE.Matrix4() },
      uBaseColor: { value: baseColor },
      uReflectivity: { value: reflectivity },
      uFresnelPower: { value: fresnelPower },
      uFresnelBias: { value: fresnelBias },
      uRoughness: { value: roughness },
      uOpacity: { value: opacity },
      uTexelSize: { value: new THREE.Vector2(1 / initialW, 1 / initialH) },
    },
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = textureMatrix * vec4( position, 1.0 );
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vWorldPos = wp.xyz;
        vWorldNormal = normalize( mat3( modelMatrix ) * normal );
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform sampler2D tDiffuse;
      uniform vec3 uBaseColor;
      uniform float uReflectivity;
      uniform float uFresnelPower;
      uniform float uFresnelBias;
      uniform float uRoughness;
      uniform float uOpacity;
      uniform vec2 uTexelSize;

      varying vec4 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      vec3 samplePlanarSafe( vec2 uv ) {
        return max( texture2D( tDiffuse, clamp( uv, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb, vec3( 0.0 ) );
      }

      void main() {
        vec2 projUv = vUv.xy / max( abs( vUv.w ), 0.0001 );
        vec3 reflCol = samplePlanarSafe( projUv );

        // Optional 5-tap softness kernel for satin/semi-gloss reflective floors
        if ( uRoughness > 0.015 ) {
          vec2 blurR = uTexelSize * ( uRoughness * 14.0 );
          vec3 blurSum = reflCol * 0.36;
          blurSum += samplePlanarSafe( projUv + vec2( blurR.x, blurR.y ) ) * 0.16;
          blurSum += samplePlanarSafe( projUv + vec2( -blurR.x, blurR.y ) ) * 0.16;
          blurSum += samplePlanarSafe( projUv + vec2( blurR.x, -blurR.y ) ) * 0.16;
          blurSum += samplePlanarSafe( projUv + vec2( -blurR.x, -blurR.y ) ) * 0.16;
          reflCol = blurSum;
        }

        reflCol *= color;

        vec3 V = normalize( cameraPosition - vWorldPos );
        vec3 N = normalize( vWorldNormal );
        float ndv = clamp( abs( dot( N, V ) ), 0.0, 1.0 );
        float fresnel = uFresnelPower <= 0.001
          ? 1.0
          : clamp( uFresnelBias + ( 1.0 - uFresnelBias ) * pow( 1.0 - ndv, uFresnelPower ), 0.0, 1.0 );
        float mixW = clamp( fresnel * uReflectivity, 0.0, 1.0 );

        vec3 finalRgb = mix( uBaseColor, reflCol, mixW );
        gl_FragColor = vec4( finalRgb, uOpacity );
        #include <colorspace_fragment>
      }
    `,
  };

  const reflector = new Reflector(geometry, {
    clipBias: opts.clipBias ?? 0.003,
    textureWidth: initialW,
    textureHeight: initialH,
    color: tint,
    shader: planarShader,
  });

  const mat = reflector.material as THREE.ShaderMaterial;
  mat.transparent = opacity < 0.999;
  mat.depthWrite = opacity >= 0.999;

  const rawOnBeforeRender = reflector.onBeforeRender;
  const tmpCanvasSize = new THREE.Vector2();
  let curRtW = initialW;
  let curRtH = initialH;

  reflector.onBeforeRender = function (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    geom: THREE.BufferGeometry,
    material: THREE.Material,
    group: THREE.Group,
  ) {
    if (scene.overrideMaterial) return;
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    if (scene.userData.__stageblockSheetPass === true || scene.userData?.stageblock?.skipPlanarReflections) return;

    if (!hasExplicitSize) {
      renderer.getSize(tmpCanvasSize);
      const targetW = THREE.MathUtils.clamp(Math.round(tmpCanvasSize.x * reflectionScale), 128, 1024);
      const targetH = THREE.MathUtils.clamp(Math.round(tmpCanvasSize.y * reflectionScale), 128, 1024);
      if (targetW !== curRtW || targetH !== curRtH) {
        curRtW = targetW;
        curRtH = targetH;
        reflector.getRenderTarget().setSize(curRtW, curRtH);
        (mat.uniforms.uTexelSize.value as THREE.Vector2).set(1 / curRtW, 1 / curRtH);
      }
    }

    const reflCompat = reflector as Reflector & {
      camera?: THREE.PerspectiveCamera;
      getReflectionCamera?: (camera: THREE.Camera) => THREE.PerspectiveCamera | undefined;
    };
    const prevCamMask = camera.layers.mask;
    try {
      if (excludeLayers.length > 0) {
        for (const layer of excludeLayers) {
          camera.layers.disable(layer);
        }
        const virtualCam =
          typeof reflCompat.getReflectionCamera === 'function'
            ? reflCompat.getReflectionCamera(camera)
            : reflCompat.camera;
        if (virtualCam?.layers) {
          virtualCam.layers.mask = camera.layers.mask;
          for (const layer of excludeLayers) {
            virtualCam.layers.disable(layer);
          }
        }
      }

      rawOnBeforeRender.call(this, renderer, scene, camera, geom, material, group);
    } finally {
      camera.layers.mask = prevCamMask;
    }
  };

  if (orientation === 'horizontal') {
    reflector.rotation.x = -Math.PI / 2;
  }
  if (opts.position) {
    reflector.position.copy(toVector3(opts.position));
  }
  reflector.name = opts.name ?? 'stageblock_planar_reflector';
  reflector.frustumCulled = true;
  reflector.receiveShadow = false;
  reflector.castShadow = false;
  reflector.userData.stageblock = {
    role: 'prop',
    excludeFromGtao: true,
    excludeFromProbes: true,
  };

  let disposed = false;

  return {
    mesh: reflector,
    setReflectivity(value: number): void {
      mat.uniforms.uReflectivity.value = THREE.MathUtils.clamp(value, 0, 1);
    },
    setRoughness(value: number): void {
      mat.uniforms.uRoughness.value = THREE.MathUtils.clamp(value, 0, 1);
    },
    setOpacity(value: number): void {
      const clamped = THREE.MathUtils.clamp(value, 0, 1);
      mat.uniforms.uOpacity.value = clamped;
      mat.transparent = clamped < 0.999;
      mat.depthWrite = clamped >= 0.999;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      reflector.dispose();
      if (ownsGeometry) {
        geometry.dispose();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 3D Spherical-Harmonics Irradiance Probe Grid (Real Indirect Bounce / GI)
// ---------------------------------------------------------------------------

export interface IrradianceProbeGridOptions {
  /** World-space bounding box minimum `[x, y, z]` of the volume to cover. */
  min: THREE.Vector3 | [number, number, number];
  /** World-space bounding box maximum `[x, y, z]` of the volume to cover. */
  max: THREE.Vector3 | [number, number, number];
  /** Probe lattice dimensions `[nx, ny, nz]` (default `[3, 2, 3]`, clamped `[2..8]` per axis). */
  resolution?: [number, number, number];
  /** Active `THREE.LightProbe` intensity multiplier (default `1.0`). */
  intensity?: number;
  /** Ambient sky/ceiling bounce color fallback when rays miss geometry (default `'#8fa4bf'`). */
  skyFallback?: THREE.ColorRepresentation;
  /** Ground/floor bounce color fallback (default `'#5a4c3e'`). */
  groundFallback?: THREE.ColorRepresentation;
  /** Indirect bounce gain multiplier `[0.1..3.0]` (default `0.9`). */
  bounceGain?: number;
  /** Automatically attach the interpolated `THREE.LightProbe` to `scene` (default `true`). */
  attachToScene?: boolean;
  name?: string;
}

export interface IrradianceProbeGridHandle {
  /** Active trilinearly interpolated `THREE.LightProbe` providing bounced SH3 indirect lighting. */
  lightProbe: THREE.LightProbe;
  readonly probeCount: number;
  readonly resolution: [number, number, number];
  /** Re-bakes SH3 bounce irradiance across all lattice points by sampling surrounding geometry albedo/emissive. */
  bake(): void;
  /** Trilinearly interpolates the 8 surrounding lattice probes at `worldPos` and writes into `lightProbe.sh`. */
  sampleAt(worldPos: THREE.Vector3 | [number, number, number], targetSh?: THREE.SphericalHarmonics3): THREE.SphericalHarmonics3;
  /** Convenience update for `stage.onTick()` — smoothly tracks `focusPos` (defaults to `camera.position`). */
  update(focusPos?: THREE.Vector3 | [number, number, number]): void;
  dispose(): void;
}

const PROBE_SAMPLE_DIRS: readonly THREE.Vector3[] = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(1, 1, 1).normalize(),
  new THREE.Vector3(-1, 1, 1).normalize(),
  new THREE.Vector3(1, 1, -1).normalize(),
  new THREE.Vector3(-1, 1, -1).normalize(),
  new THREE.Vector3(1, -1, 1).normalize(),
  new THREE.Vector3(-1, -1, 1).normalize(),
  new THREE.Vector3(1, -1, -1).normalize(),
  new THREE.Vector3(-1, -1, -1).normalize(),
];

/**
 * Creates a lightweight 3D Spherical-Harmonics (SH3) Irradiance Probe Grid for real multi-color
 * indirect bounce lighting (GI) across enclosed interiors, corridors, and multi-room spaces.
 * Zero GPU stalls: samples surrounding scene albedo, emissives, and directional/point light
 * contribution into a 3D SH3 lattice and trilinearly interpolates into a single `THREE.LightProbe`.
 */
export function createIrradianceProbeGrid(
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: IrradianceProbeGridOptions,
): IrradianceProbeGridHandle {
  const min = toVector3(opts.min);
  const max = toVector3(opts.max);
  const nx = THREE.MathUtils.clamp(Math.round(opts.resolution?.[0] ?? 3), 2, 8);
  const ny = THREE.MathUtils.clamp(Math.round(opts.resolution?.[1] ?? 2), 2, 8);
  const nz = THREE.MathUtils.clamp(Math.round(opts.resolution?.[2] ?? 3), 2, 8);
  const bounceGain = THREE.MathUtils.clamp(opts.bounceGain ?? 0.9, 0.1, 3.0);
  const skyFallback = new THREE.Color(opts.skyFallback ?? '#8fa4bf');
  const groundFallback = new THREE.Color(opts.groundFallback ?? '#5a4c3e');

  const count = nx * ny * nz;
  const probes: THREE.SphericalHarmonics3[] = Array.from(
    { length: count },
    () => new THREE.SphericalHarmonics3(),
  );
  const lightProbe = new THREE.LightProbe(new THREE.SphericalHarmonics3(), opts.intensity ?? 1.0);
  lightProbe.name = opts.name ?? 'stageblock_irradiance_probe_grid';
  if (opts.attachToScene !== false) {
    scene.add(lightProbe);
  }

  const raycaster = new THREE.Raycaster();
  const shBasis = new Array<number>(9).fill(0);
  const sampleCol = new THREE.Color();
  const probePos = new THREE.Vector3();

  const indexOf = (ix: number, iy: number, iz: number) => (iz * ny + iy) * nx + ix;

  const bake = (): void => {
    scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    const lightTint = new THREE.Color(0.35, 0.35, 0.35);
    scene.traverseVisible((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && !m.userData?.__stageblockHelper && !m.userData?.stageblock?.excludeFromProbes) {
        meshes.push(m);
      } else if ((obj as THREE.DirectionalLight).isDirectionalLight) {
        const dl = obj as THREE.DirectionalLight;
        const w = Math.min(0.65, dl.intensity * 0.22);
        lightTint.r += dl.color.r * w;
        lightTint.g += dl.color.g * w;
        lightTint.b += dl.color.b * w;
      }
    });
    const bounceLightWeight = Math.max(0.45, (lightTint.r + lightTint.g + lightTint.b) / 3);
    const weightPerDir = (4 * Math.PI) / PROBE_SAMPLE_DIRS.length;

    for (let iz = 0; iz < nz; iz++) {
      const tz = nz > 1 ? iz / (nz - 1) : 0.5;
      for (let iy = 0; iy < ny; iy++) {
        const ty = ny > 1 ? iy / (ny - 1) : 0.5;
        for (let ix = 0; ix < nx; ix++) {
          const tx = nx > 1 ? ix / (nx - 1) : 0.5;
          probePos.set(
            THREE.MathUtils.lerp(min.x, max.x, tx),
            THREE.MathUtils.lerp(min.y, max.y, ty),
            THREE.MathUtils.lerp(min.z, max.z, tz),
          );

          const sh = probes[indexOf(ix, iy, iz)];
          sh.zero();

          for (const dir of PROBE_SAMPLE_DIRS) {
            sampleCol.copy(dir.y >= 0 ? skyFallback : groundFallback).multiplyScalar(0.55);
            if (meshes.length > 0) {
              raycaster.set(probePos, dir);
              raycaster.far = 40;
              const hits = raycaster.intersectObjects(meshes, false);
              if (hits.length > 0) {
                const hitMesh = hits[0].object as THREE.Mesh;
                const mat = Array.isArray(hitMesh.material) ? hitMesh.material[0] : hitMesh.material;
                const std = mat as THREE.MeshStandardMaterial | undefined;
                if (std && std.color) {
                  const atten = 1 / (1 + hits[0].distance * 0.14);
                  sampleCol.copy(std.color).multiplyScalar(bounceLightWeight * atten);
                  if (std.emissive && std.emissiveIntensity > 0) {
                    sampleCol.r += std.emissive.r * std.emissiveIntensity * atten * 0.45;
                    sampleCol.g += std.emissive.g * std.emissiveIntensity * atten * 0.45;
                    sampleCol.b += std.emissive.b * std.emissiveIntensity * atten * 0.45;
                  }
                }
              }
            }

            THREE.SphericalHarmonics3.getBasisAt(dir, shBasis);
            const scale = (weightPerDir * bounceGain) / Math.PI;
            for (let k = 0; k < 9; k++) {
              const b = shBasis[k] * scale;
              sh.coefficients[k].x += sampleCol.r * b;
              sh.coefficients[k].y += sampleCol.g * b;
              sh.coefficients[k].z += sampleCol.b * b;
            }
          }
        }
      }
    }
  };

  const sampleAt = (
    worldPos: THREE.Vector3 | [number, number, number],
    targetSh?: THREE.SphericalHarmonics3,
  ): THREE.SphericalHarmonics3 => {
    const p = toVector3(worldPos);
    const ux = THREE.MathUtils.clamp((p.x - min.x) / Math.max(max.x - min.x, 1e-4), 0, 1) * (nx - 1);
    const uy = THREE.MathUtils.clamp((p.y - min.y) / Math.max(max.y - min.y, 1e-4), 0, 1) * (ny - 1);
    const uz = THREE.MathUtils.clamp((p.z - min.z) / Math.max(max.z - min.z, 1e-4), 0, 1) * (nz - 1);

    const x0 = Math.min(nx - 1, Math.floor(ux));
    const y0 = Math.min(ny - 1, Math.floor(uy));
    const z0 = Math.min(nz - 1, Math.floor(uz));
    const x1 = Math.min(nx - 1, x0 + 1);
    const y1 = Math.min(ny - 1, y0 + 1);
    const z1 = Math.min(nz - 1, z0 + 1);

    const fx = ux - x0;
    const fy = uy - y0;
    const fz = uz - z0;

    const out = targetSh ?? new THREE.SphericalHarmonics3();
    out.zero();

    const corners: Array<[number, number, number, number]> = [
      [x0, y0, z0, (1 - fx) * (1 - fy) * (1 - fz)],
      [x1, y0, z0, fx * (1 - fy) * (1 - fz)],
      [x0, y1, z0, (1 - fx) * fy * (1 - fz)],
      [x1, y1, z0, fx * fy * (1 - fz)],
      [x0, y0, z1, (1 - fx) * (1 - fy) * fz],
      [x1, y0, z1, fx * (1 - fy) * fz],
      [x0, y1, z1, (1 - fx) * fy * fz],
      [x1, y1, z1, fx * fy * fz],
    ];

    for (const [cx, cy, cz, w] of corners) {
      if (w <= 0) continue;
      out.addScaledSH(probes[indexOf(cx, cy, cz)], w);
    }
    return out;
  };

  const update = (focusPos?: THREE.Vector3 | [number, number, number]): void => {
    sampleAt(focusPos ?? camera.position, lightProbe.sh);
  };

  bake();
  update();

  return {
    lightProbe,
    get probeCount() {
      return count;
    },
    get resolution(): [number, number, number] {
      return [nx, ny, nz];
    },
    bake,
    sampleAt,
    update,
    dispose() {
      lightProbe.parent?.remove(lightProbe);
    },
  };
}


