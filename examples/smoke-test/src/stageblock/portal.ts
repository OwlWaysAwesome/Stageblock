import * as THREE from 'three';
import type { StageHandle } from './stage';

export type PortalZone =
  | {
      kind: 'box';
      box: THREE.Box3 | { min: [number, number, number]; max: [number, number, number] };
      /** Transition width outside the box boundary in meters (default `2.5`). */
      transitionMeters?: number;
    }
  | {
      kind: 'sphere';
      center: THREE.Vector3 | [number, number, number];
      radius: number;
      /** Transition width outside the sphere radius in meters (default `2.5`). */
      transitionMeters?: number;
    };

export interface InteriorLightSpec {
  light: THREE.SpotLight | THREE.PointLight | THREE.DirectionalLight;
  /** Target intensity when fully indoors (`interiorFactor === 1`). */
  maxIntensity: number;
}

export interface InteriorPortalOptions {
  /** One or more interior volumes defining threshold boundaries. */
  zones: PortalZone[];
  /** Exterior `toneMappingExposure` when `interiorFactor === 0` (default current renderer exposure). */
  exteriorExposure?: number;
  /** Interior `toneMappingExposure` when `interiorFactor === 1` (default `1.22`). */
  interiorExposure?: number;
  /** Optional eye-adaptation damping speed in 1/sec (`0` = instant exact response, default `6.0`). */
  adaptationSpeed?: number;
  /** Exterior `scene.environmentIntensity` (default current `scene.environmentIntensity`). */
  exteriorEnvIntensity?: number;
  /** Interior `scene.environmentIntensity` (default `0.28`). */
  interiorEnvIntensity?: number;
  /** Exterior primary sun light whose intensity smoothly drops to `0` BEFORE `castShadow` is toggled off. */
  sunLight?: THREE.DirectionalLight;
  /** Exterior sun base intensity (or a getter if coupled to dynamic time-of-day `sky.ts`). */
  exteriorSunIntensity?: number | (() => number);
  /** Exterior hemisphere light to attenuate smoothly indoors. */
  hemiLight?: THREE.HemisphereLight;
  /** Exterior hemi base intensity (or getter) and indoor floor intensity. */
  exteriorHemiIntensity?: number | (() => number);
  interiorHemiIntensity?: number;
  /** `interiorFactor` where `sunLight.intensity` reaches `0.0` so `castShadow` can disable pop-free (default `0.85`). */
  sunShadowCutoff?: number;
  /** Interior lights kept `castShadow = true` from startup while ramping intensity smoothly from `0` to `maxIntensity`. */
  interiorLights?: InteriorLightSpec[];
  /** `interiorFactor` where interior lights begin ramping up (default `0.15`). */
  interiorLightStart?: number;
  /** Exterior-only objects (gardens, distant water, horizon treelines) culled once fully indoors so draw calls stay `< 100`. */
  exteriorOnly?: THREE.Object3D[];
  /** Interior-only objects culled when completely outdoors (`interiorFactor <= 0.01`). */
  interiorOnly?: THREE.Object3D[];
  /** `interiorFactor` threshold at which `exteriorOnly` objects are hidden (default `0.98`). */
  cullThreshold?: number;
}

export interface InteriorPortalHandle {
  /** Current smooth `interiorFactor ∈ [0..1]` (`0` = fully outdoors, `1` = fully indoors). */
  readonly interiorFactor: number;
  /** Evaluate spatial threshold at `pos` (defaults to `stage.camera.position`) and update exposure, lights, shadows, and visibility culling. */
  update(dt?: number, pos?: THREE.Vector3, instant?: boolean): number;
  /** Compute raw spatial `interiorFactor ∈ [0..1]` for any world position without mutating scene state. */
  sampleFactor(pos: THREE.Vector3): number;
  /** Restore exterior visibility & default intensities cleanly. */
  dispose(): void;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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

function signedDistanceToBox(point: THREE.Vector3, box: THREE.Box3): number {
  const dx = Math.max(box.min.x - point.x, 0, point.x - box.max.x);
  const dy = Math.max(box.min.y - point.y, 0, point.y - box.max.y);
  const dz = Math.max(box.min.z - point.z, 0, point.z - box.max.z);
  const outsideDist = Math.hypot(dx, dy, dz);
  if (outsideDist > 0) return outsideDist;
  const insideDist = Math.min(
    point.x - box.min.x,
    box.max.x - point.x,
    point.y - box.min.y,
    box.max.y - point.y,
    point.z - box.min.z,
    box.max.z - point.z,
  );
  return -insideDist;
}

/**
 * Walkable Exterior ↔ Interior transition controller computing a smooth `interiorFactor ∈ [0..1]`
 * across threshold zones: smoothly adapts `toneMappingExposure` and `scene.environmentIntensity`,
 * attenuates `sunLight` to `0.0` BEFORE disabling `sunLight.castShadow`, ramps interior lights
 * from `0.0` with shadows pre-enabled, and culls exterior gardens/water while indoors.
 */
export function createInteriorPortalController(
  stage: StageHandle,
  opts: InteriorPortalOptions,
): InteriorPortalHandle {
  const normalizedZones = opts.zones.map((z) => {
    if (z.kind === 'box') {
      return {
        kind: 'box' as const,
        box: normalizeBox3(z.box),
        transitionMeters: Math.max(0.05, z.transitionMeters ?? 2.5),
      };
    }
    const c = Array.isArray(z.center)
      ? new THREE.Vector3(z.center[0], z.center[1], z.center[2])
      : z.center.clone();
    return {
      kind: 'sphere' as const,
      center: c,
      radius: Math.max(0.1, z.radius),
      transitionMeters: Math.max(0.05, z.transitionMeters ?? 2.5),
    };
  });

  const exteriorExposure = opts.exteriorExposure ?? stage.renderer.toneMappingExposure;
  const interiorExposure = opts.interiorExposure ?? 1.22;
  const adaptationSpeed = Math.max(0, opts.adaptationSpeed ?? 6.0);
  const exteriorEnvIntensity = opts.exteriorEnvIntensity ?? stage.scene.environmentIntensity;
  const interiorEnvIntensity = opts.interiorEnvIntensity ?? 0.28;
  const sunLight = opts.sunLight;
  const sunShadowCutoff = THREE.MathUtils.clamp(opts.sunShadowCutoff ?? 0.85, 0.25, 0.99);
  const initialSunIntensity =
    opts.exteriorSunIntensity ?? (sunLight ? sunLight.intensity : 3.0);
  const sunOriginallyCastShadow = sunLight ? sunLight.castShadow : false;

  const hemiLight = opts.hemiLight;
  const initialHemiIntensity =
    opts.exteriorHemiIntensity ?? (hemiLight ? hemiLight.intensity : 0.65);
  const interiorHemiIntensity = opts.interiorHemiIntensity ?? 0.22;

  const interiorLights = opts.interiorLights ?? [];
  const interiorLightStart = THREE.MathUtils.clamp(opts.interiorLightStart ?? 0.15, 0.0, 0.8);
  const exteriorOnly = opts.exteriorOnly ?? [];
  const interiorOnly = opts.interiorOnly ?? [];
  const cullThreshold = THREE.MathUtils.clamp(opts.cullThreshold ?? 0.98, 0.5, 1.0);

  // Pre-enable shadows on interior lights at intensity 0 so entry never triggers shader/shadow pops
  for (const spec of interiorLights) {
    spec.light.intensity = 0;
  }

  let currentFactor = 0;
  let currentExposure = exteriorExposure;

  function sampleFactor(pos: THREE.Vector3): number {
    let best = 0;
    for (let i = 0; i < normalizedZones.length; i++) {
      const z = normalizedZones[i];
      const sd =
        z.kind === 'box'
          ? signedDistanceToBox(pos, z.box)
          : pos.distanceTo(z.center) - z.radius;
      // sd <= 0 => inside zone (1.0); sd >= transitionMeters => fully outside (0.0)
      const f = 1.0 - smoothstep01(0, z.transitionMeters, sd);
      if (f > best) best = f;
    }
    return best;
  }

  function applyState(factor: number, dt: number, instant: boolean): void {
    currentFactor = factor;

    // 1) Smooth eye adaptation on renderer.toneMappingExposure
    const targetExposure = THREE.MathUtils.lerp(exteriorExposure, interiorExposure, factor);
    if (instant || adaptationSpeed <= 0 || dt <= 0) {
      currentExposure = targetExposure;
    } else {
      const alpha = 1.0 - Math.exp(-adaptationSpeed * dt);
      currentExposure = THREE.MathUtils.lerp(currentExposure, targetExposure, alpha);
    }
    stage.renderer.toneMappingExposure = currentExposure;

    // 2) Smooth caller-owned scene.environmentIntensity adaptation
    stage.scene.environmentIntensity = THREE.MathUtils.lerp(
      exteriorEnvIntensity,
      interiorEnvIntensity,
      factor,
    );

    // 3) Attenuate exterior sunLight smoothly to 0.0 BEFORE disabling castShadow
    if (sunLight) {
      const baseSun =
        typeof initialSunIntensity === 'function' ? initialSunIntensity() : initialSunIntensity;
      const sunAtten = 1.0 - smoothstep01(0.05, sunShadowCutoff, factor);
      const nextIntensity = baseSun * sunAtten;
      if (nextIntensity <= 1e-4) {
        sunLight.intensity = 0;
        sunLight.castShadow = false;
      } else {
        sunLight.castShadow = sunOriginallyCastShadow;
        sunLight.intensity = nextIntensity;
      }
    }

    if (hemiLight) {
      const baseHemi =
        typeof initialHemiIntensity === 'function' ? initialHemiIntensity() : initialHemiIntensity;
      hemiLight.intensity = THREE.MathUtils.lerp(baseHemi, interiorHemiIntensity, factor);
    }

    // 4) Ramp interior lights from 0.0 with shadows already active (zero entry pop)
    const interiorRamp = smoothstep01(interiorLightStart, 0.96, factor);
    for (let i = 0; i < interiorLights.length; i++) {
      const spec = interiorLights[i];
      spec.light.intensity = spec.maxIntensity * interiorRamp;
    }

    // 5) Portal visibility culling so indoor draw calls stay lean (< 100)
    const hideExterior = factor >= cullThreshold;
    for (let i = 0; i < exteriorOnly.length; i++) {
      exteriorOnly[i].visible = !hideExterior;
    }
    const hideInterior = factor <= 0.01;
    for (let i = 0; i < interiorOnly.length; i++) {
      interiorOnly[i].visible = !hideInterior;
    }
  }

  function update(dt = 0, pos?: THREE.Vector3, instant = false): number {
    const samplePos = pos ?? stage.camera.position;
    const f = sampleFactor(samplePos);
    applyState(f, dt, instant);
    return currentFactor;
  }

  // Initial sync at camera's starting position (instant so first frame has zero flicker)
  update(0, stage.camera.position, true);

  function dispose(): void {
    for (let i = 0; i < exteriorOnly.length; i++) {
      exteriorOnly[i].visible = true;
    }
    for (let i = 0; i < interiorOnly.length; i++) {
      interiorOnly[i].visible = true;
    }
    if (sunLight) {
      sunLight.castShadow = sunOriginallyCastShadow;
      sunLight.intensity =
        typeof initialSunIntensity === 'function' ? initialSunIntensity() : initialSunIntensity;
    }
    if (hemiLight) {
      hemiLight.intensity =
        typeof initialHemiIntensity === 'function' ? initialHemiIntensity() : initialHemiIntensity;
    }
    stage.renderer.toneMappingExposure = exteriorExposure;
    stage.scene.environmentIntensity = exteriorEnvIntensity;
  }

  return {
    get interiorFactor() {
      return currentFactor;
    },
    update,
    sampleFactor,
    dispose,
  };
}
