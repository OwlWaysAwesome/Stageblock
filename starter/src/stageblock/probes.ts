import * as THREE from 'three';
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
