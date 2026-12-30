import * as THREE from 'three';
import type { StageHandle } from './stage';
import type { PhysicalSkyHandle, SetTimeOptions } from './sky';

export type EaseKind = 'linear' | 'smoothstep' | 'easeInOutCubic';

export interface CameraKeyframe {
  /** Optional keyframe timestamp in seconds. Omitted timestamps are uniformly distributed across `duration`. */
  time?: number;
  /** World-space camera eye position. */
  position: THREE.Vector3 | [number, number, number];
  /** World-space camera look-at target. */
  target: THREE.Vector3 | [number, number, number];
  /** Optional vertical FOV in degrees for dolly-zoom / lens-change shots. */
  fov?: number;
  /** Optional Depth-of-Field focus distance in meters (`stage.setDofFocus`). */
  dofFocusDistance?: number;
  /** Optional normalized `PhysicalSkyHandle` time-of-day in `[0..1]` for timelapse shots. */
  skyTime?: number;
  /** Optional easing override for the segment starting at this keyframe. */
  ease?: EaseKind;
}

export interface CameraSequenceSample {
  /** Evaluated timeline time in seconds. */
  time: number;
  /** Normalized progress in `[0..1]`. */
  progress: number;
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov?: number;
  dofFocusDistance?: number;
  skyTime?: number;
}

export interface SequencerStageLike {
  camera: THREE.PerspectiveCamera;
  onTick?: StageHandle['onTick'];
  setDofFocus?: StageHandle['setDofFocus'];
}

export interface SequencerSkyLike {
  setTime(t: number, opts?: SetTimeOptions): void;
  getTime?: PhysicalSkyHandle['getTime'];
}

export interface CameraSequencerOptions {
  /** Ordered sequence of at least one camera keyframe. */
  keyframes: CameraKeyframe[];
  /** Total duration in seconds (defaults to max explicit keyframe time or `10`). */
  duration?: number;
  /** Loop seamlessly when reaching `duration` (default `true`). */
  loop?: boolean;
  /** Begin advancing playback immediately on tick (default `true`). */
  autoStart?: boolean;
  /** Default easing applied along each keyframe segment (default `'smoothstep'`). */
  ease?: EaseKind;
  /** Catmull-Rom parameterization (default `'centripetal'`). */
  curveType?: 'centripetal' | 'chordal' | 'catmullrom';
  /** Tension used when `curveType === 'catmullrom'` (default `0.5`). */
  tension?: number;
  /** Optional `PhysicalSkyHandle` driven when keyframes specify `skyTime`. */
  sky?: SequencerSkyLike;
  /** Pass `{ immediateIbl: true }` to `sky.setTime` during `seek()` (default `false`). */
  immediateIblOnSeek?: boolean;
  /** Hook `stage.onTick` automatically for live playback and `stage.renderFrame(timeSec)` (default `true`). */
  autoTick?: boolean;
  /** Optional callback fired whenever a pose is evaluated and applied. */
  onSample?: (sample: CameraSequenceSample) => void;
}

export interface CameraSequencerHandle {
  /** Deterministically evaluate and apply camera/DOF/sky state at exact `timeSec`. */
  seek(timeSec: number): CameraSequenceSample;
  /** Purely evaluate the sequence at `timeSec` without mutating stage/sky state. */
  sampleAt(timeSec: number): CameraSequenceSample;
  play(): void;
  pause(): void;
  isPlaying(): boolean;
  getTime(): number;
  getDuration(): number;
  /** Advance timeline manually (also called automatically via `stage.onTick` when `autoTick !== false`). */
  update(dt: number, elapsed?: number): void;
  /** Unsubscribe from `stage.onTick` and stop playback. */
  dispose(): void;
}

interface NormalizedKeyframe {
  time: number;
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov?: number;
  dofFocusDistance?: number;
  skyTime?: number;
  ease: EaseKind;
}

interface ScalarPoint {
  time: number;
  value: number;
  ease: EaseKind;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function applyEase(t: number, ease: EaseKind): number {
  const x = clamp(t, 0, 1);
  if (ease === 'linear') return x;
  if (ease === 'smoothstep') {
    return x * x * (3 - 2 * x);
  }
  // easeInOutCubic
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function normalizeTime(timeSec: number, duration: number, loop: boolean): number {
  if (!Number.isFinite(timeSec) || duration <= 0) return 0;
  if (loop) {
    const wrapped = ((timeSec % duration) + duration) % duration;
    return wrapped;
  }
  return clamp(timeSec, 0, duration);
}

function normalizeKeyframes(
  raw: CameraKeyframe[],
  requestedDuration: number | undefined,
  defaultEase: EaseKind,
): { frames: NormalizedKeyframe[]; duration: number } {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('createCameraSequencer requires at least 1 keyframe.');
  }

  let maxExplicitTime = 0;
  for (const kf of raw) {
    if (kf.time !== undefined && Number.isFinite(kf.time) && kf.time > maxExplicitTime) {
      maxExplicitTime = kf.time;
    }
  }

  const duration =
    requestedDuration !== undefined && Number.isFinite(requestedDuration) && requestedDuration > 0
      ? Math.max(requestedDuration, maxExplicitTime)
      : maxExplicitTime > 0
        ? maxExplicitTime
        : 10;

  const n = raw.length;
  const times: Array<number | null> = raw.map((kf) =>
    kf.time !== undefined && Number.isFinite(kf.time) ? Math.max(0, kf.time) : null,
  );

  // Fill omitted timestamps cleanly by interpolating between defined neighbors (or [0, duration])
  if (n === 1) {
    times[0] = times[0] ?? 0;
  } else {
    if (times[0] === null) times[0] = 0;
    if (times[n - 1] === null) times[n - 1] = duration;

    let i = 0;
    while (i < n - 1) {
      let j = i + 1;
      while (j < n && times[j] === null) j++;
      const tStart = times[i]!;
      const tEnd = times[j]!;
      const span = j - i;
      for (let k = i + 1; k < j; k++) {
        times[k] = tStart + ((tEnd - tStart) * (k - i)) / span;
      }
      i = j;
    }
  }

  const frames: NormalizedKeyframe[] = raw.map((kf, idx) => ({
    time: times[idx]!,
    position: toVec3(kf.position),
    target: toVec3(kf.target),
    fov: kf.fov,
    dofFocusDistance: kf.dofFocusDistance,
    skyTime: kf.skyTime,
    ease: kf.ease ?? defaultEase,
  }));

  frames.sort((a, b) => a.time - b.time);

  // Ensure strictly non-decreasing timestamps and valid duration
  const resolvedDuration = Math.max(duration, frames[frames.length - 1].time, 1e-4);
  return { frames, duration: resolvedDuration };
}

function sampleScalarTrack(
  points: ScalarPoint[],
  t: number,
  duration: number,
  loop: boolean,
): number | undefined {
  if (points.length === 0) return undefined;
  if (points.length === 1) return points[0].value;

  const first = points[0];
  const last = points[points.length - 1];

  if (t <= first.time) {
    if (loop && last.time < duration) {
      const wrapSpan = duration - last.time + first.time;
      if (wrapSpan > 1e-6) {
        const localU = (t + (duration - last.time)) / wrapSpan;
        return THREE.MathUtils.lerp(last.value, first.value, applyEase(localU, last.ease));
      }
    }
    return first.value;
  }

  if (t >= last.time) {
    if (loop && last.time < duration) {
      const wrapSpan = duration - last.time + first.time;
      if (wrapSpan > 1e-6) {
        const localU = (t - last.time) / wrapSpan;
        return THREE.MathUtils.lerp(last.value, first.value, applyEase(localU, last.ease));
      }
    }
    return last.value;
  }

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (t >= a.time && t <= b.time) {
      const span = b.time - a.time;
      if (span <= 1e-6) return b.value;
      const eased = applyEase((t - a.time) / span, a.ease);
      return THREE.MathUtils.lerp(a.value, b.value, eased);
    }
  }

  return last.value;
}

/**
 * Creates a deterministic Catmull-Rom camera rail & timeline sequencer hooked into `stage.onTick`
 * so both real-time playback and `stage.renderFrame(timeSec)` offline cinema capture remain exact.
 */
export function createCameraSequencer(
  stage: SequencerStageLike,
  opts: CameraSequencerOptions,
): CameraSequencerHandle {
  const defaultEase: EaseKind = opts.ease ?? 'smoothstep';
  const loop = opts.loop ?? true;
  const curveType = opts.curveType ?? 'centripetal';
  const tension = opts.tension ?? 0.5;
  const immediateIblOnSeek = opts.immediateIblOnSeek ?? false;

  const { frames, duration } = normalizeKeyframes(opts.keyframes, opts.duration, defaultEase);

  // Determine whether loop has an explicit closing segment (last keyframe time < duration)
  const hasWrapSegment =
    loop && frames.length >= 2 && duration - frames[frames.length - 1].time > 1e-4;

  // Check if endpoints coincide so CatmullRomCurve3 doesn't suffer zero-length closing tangents
  const closedCurve =
    frames.length >= 3 &&
    hasWrapSegment &&
    frames[0].position.distanceToSquared(frames[frames.length - 1].position) > 1e-8;

  const posCurve =
    frames.length >= 2
      ? new THREE.CatmullRomCurve3(
          frames.map((f) => f.position.clone()),
          closedCurve,
          curveType,
          tension,
        )
      : null;

  const targetCurve =
    frames.length >= 2
      ? new THREE.CatmullRomCurve3(
          frames.map((f) => f.target.clone()),
          closedCurve,
          curveType,
          tension,
        )
      : null;

  const fovTrack: ScalarPoint[] = [];
  const dofTrack: ScalarPoint[] = [];
  const skyTrack: ScalarPoint[] = [];
  for (const f of frames) {
    if (f.fov !== undefined && Number.isFinite(f.fov)) {
      fovTrack.push({ time: f.time, value: f.fov, ease: f.ease });
    }
    if (f.dofFocusDistance !== undefined && Number.isFinite(f.dofFocusDistance)) {
      dofTrack.push({ time: f.time, value: f.dofFocusDistance, ease: f.ease });
    }
    if (f.skyTime !== undefined && Number.isFinite(f.skyTime)) {
      skyTrack.push({ time: f.time, value: f.skyTime, ease: f.ease });
    }
  }

  let playing = opts.autoStart ?? true;
  let currentTime = 0;
  let disposed = false;
  let lastTickElapsed: number | null = null;

  function evaluatePose(t: number, outPos: THREE.Vector3, outTarget: THREE.Vector3): void {
    if (frames.length === 1 || !posCurve || !targetCurve) {
      outPos.copy(frames[0].position);
      outTarget.copy(frames[0].target);
      return;
    }

    const n = frames.length;
    const first = frames[0];
    const last = frames[n - 1];
    const segCount = closedCurve ? n : n - 1;

    // Handle wrap segment when looping past last.time back toward first.time
    if (hasWrapSegment && (t >= last.time || t < first.time)) {
      const wrapSpan = Math.max(1e-6, duration - last.time + first.time);
      const localRaw = t >= last.time ? (t - last.time) / wrapSpan : (t + (duration - last.time)) / wrapSpan;
      const eased = applyEase(localRaw, last.ease);
      if (closedCurve) {
        const u = clamp((n - 1 + eased) / segCount, 0, 1);
        posCurve.getPoint(u, outPos);
        targetCurve.getPoint(u, outTarget);
      } else {
        outPos.lerpVectors(last.position, first.position, eased);
        outTarget.lerpVectors(last.target, first.target, eased);
      }
      return;
    }

    if (t <= first.time) {
      outPos.copy(first.position);
      outTarget.copy(first.target);
      return;
    }

    if (t >= last.time) {
      outPos.copy(last.position);
      outTarget.copy(last.target);
      return;
    }

    // Locate segment [frames[i], frames[i+1]]
    let segIdx = 0;
    for (let i = 0; i < n - 1; i++) {
      if (t >= frames[i].time && t <= frames[i + 1].time) {
        segIdx = i;
        break;
      }
    }

    const a = frames[segIdx];
    const b = frames[segIdx + 1];
    const span = b.time - a.time;
    const localU = span > 1e-6 ? (t - a.time) / span : 1;
    const eased = applyEase(localU, a.ease);
    const curveU = clamp((segIdx + eased) / segCount, 0, 1);

    posCurve.getPoint(curveU, outPos);
    targetCurve.getPoint(curveU, outTarget);
  }

  function sampleAt(timeSec: number): CameraSequenceSample {
    const t = normalizeTime(timeSec, duration, loop);
    const position = new THREE.Vector3();
    const target = new THREE.Vector3();
    evaluatePose(t, position, target);

    const fov = sampleScalarTrack(fovTrack, t, duration, loop);
    const dofFocusDistance = sampleScalarTrack(dofTrack, t, duration, loop);
    const skyTime = sampleScalarTrack(skyTrack, t, duration, loop);

    return {
      time: t,
      progress: duration > 0 ? clamp(t / duration, 0, 1) : 0,
      position,
      target,
      ...(fov !== undefined ? { fov } : {}),
      ...(dofFocusDistance !== undefined ? { dofFocusDistance } : {}),
      ...(skyTime !== undefined ? { skyTime } : {}),
    };
  }

  function applySample(sample: CameraSequenceSample, forceImmediateIbl: boolean): void {
    stage.camera.position.copy(sample.position);
    stage.camera.lookAt(sample.target);
    if (sample.fov !== undefined && Math.abs(stage.camera.fov - sample.fov) > 1e-4) {
      stage.camera.fov = sample.fov;
      stage.camera.updateProjectionMatrix();
    }
    stage.camera.updateMatrixWorld();

    if (sample.dofFocusDistance !== undefined && typeof stage.setDofFocus === 'function') {
      stage.setDofFocus(sample.dofFocusDistance);
    }

    if (sample.skyTime !== undefined && opts.sky) {
      opts.sky.setTime(
        sample.skyTime,
        forceImmediateIbl ? { immediateIbl: true } : undefined,
      );
    }

    opts.onSample?.(sample);
  }

  function seek(timeSec: number): CameraSequenceSample {
    const sample = sampleAt(timeSec);
    currentTime = sample.time;
    if (!disposed) {
      applySample(sample, immediateIblOnSeek);
    }
    return sample;
  }

  function update(dt: number, elapsed?: number): void {
    if (disposed || !playing) {
      if (elapsed !== undefined && Number.isFinite(elapsed)) {
        lastTickElapsed = elapsed;
      }
      return;
    }

    const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;

    if (elapsed !== undefined && Number.isFinite(elapsed)) {
      // Detect deterministic seek/jump from `stage.renderFrame(timeSec)` (zero-dt initial seek,
      // backward seek, or >0.25s forward jump clamped by `renderFrame`). Avoid triggering on
      // late-started cutscenes (`lastTickElapsed === null && safeDt > 0`) or normal live rAF
      // hitches where `stage.ts` clamps `dt` to `0.1`.
      const isDeterministicJump =
        (safeDt === 0 && Math.abs(elapsed - currentTime) > 1e-5) ||
        (lastTickElapsed !== null &&
          (elapsed < lastTickElapsed - 1e-5 ||
            (safeDt > 0.11 && Math.abs(elapsed - lastTickElapsed - safeDt) > 0.05)));

      lastTickElapsed = elapsed;

      if (isDeterministicJump) {
        const sample = sampleAt(elapsed);
        currentTime = sample.time;
        applySample(sample, immediateIblOnSeek);
        return;
      }
    }

    const nextRaw = currentTime + safeDt;
    if (!loop && nextRaw >= duration) {
      currentTime = duration;
      const sample = sampleAt(duration);
      applySample(sample, false);
      playing = false;
      return;
    }

    const sample = sampleAt(nextRaw);
    currentTime = sample.time;
    applySample(sample, false);
  }

  function play(): void {
    if (disposed) return;
    if (!loop && currentTime >= duration) {
      currentTime = 0;
    }
    playing = true;
  }

  function pause(): void {
    playing = false;
  }

  // Apply initial keyframe pose immediately so frame 0 is framed cleanly
  seek(0);

  let unsubTick: (() => void) | null = null;
  if (opts.autoTick !== false && typeof stage.onTick === 'function') {
    unsubTick = stage.onTick((dt, elapsed) => {
      update(dt, elapsed);
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    playing = false;
    if (unsubTick) {
      unsubTick();
      unsubTick = null;
    }
  }

  return {
    seek,
    sampleAt,
    play,
    pause,
    isPlaying: () => playing,
    getTime: () => currentTime,
    getDuration: () => duration,
    update,
    dispose,
  };
}
