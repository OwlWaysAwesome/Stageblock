import * as THREE from 'three';
import {
  WATER_LEVEL,
  type BiomeId,
  type Vec3Like,
  type WorldGenerator,
} from './worldGen.js';

export type ExplorerMode = 'walk' | 'fly';

export const EYE_HEIGHT = 1.72;
export const GRAVITY = -22.0;
export const JUMP_VELOCITY = 7.8;
export const STEEP_SLOPE_NORMAL_Y = 0.58;
export const SHORELINE_MIN_FLOOR = WATER_LEVEL - 0.55;
export const WALK_SPEED = 7.2;
export const WALK_BOOST_MULT = 1.85;
export const FLY_SPEED = 18.0;
export const FLY_BOOST_MULT = 3.2;
export const FLY_TERRAIN_CLEARANCE = 1.2;
const MAX_PITCH = Math.PI * 0.48;

export interface ExplorerInputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  boost: boolean;
  yawDelta: number;
  pitchDelta: number;
}

export interface ExplorerState {
  mode: ExplorerMode;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  terrainY: number;
  biome: BiomeId;
}

export interface ExplorerController {
  readonly state: ExplorerState;
  setMode(mode: ExplorerMode): void;
  toggleMode(): ExplorerMode;
  setPose(
    position: THREE.Vector3 | [number, number, number],
    target?: THREE.Vector3 | [number, number, number],
  ): void;
  resetVelocity(): void;
  step(input: ExplorerInputState, dt: number): ExplorerState;
  applyToCamera(camera: THREE.PerspectiveCamera): void;
}

export interface AttachExplorerInputOptions {
  camera: THREE.PerspectiveCamera;
  isCameraOverridden?: () => boolean;
  onModeChange?: (mode: ExplorerMode) => void;
  onToggleHud?: () => void;
  lookSensitivity?: number;
}

export interface AttachedExplorerInput {
  update(dt: number): void;
  dispose(): void;
}

export function createEmptyInput(): ExplorerInputState {
  return {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    boost: false,
    yawDelta: 0,
    pitchDelta: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

export function createExplorerState(
  worldGen: WorldGenerator,
  opts: {
    mode?: ExplorerMode;
    position?: THREE.Vector3 | [number, number, number];
    target?: THREE.Vector3 | [number, number, number];
  } = {},
): ExplorerState {
  const mode: ExplorerMode = opts.mode ?? 'walk';
  const pos = opts.position
    ? toVec3(opts.position)
    : new THREE.Vector3(0, Math.max(worldGen.sampleHeight(0, 0), SHORELINE_MIN_FLOOR) + EYE_HEIGHT, 0);

  let yaw = 0;
  let pitch = 0;
  if (opts.target) {
    const tgt = toVec3(opts.target);
    const dx = tgt.x - pos.x;
    const dy = tgt.y - pos.y;
    const dz = tgt.z - pos.z;
    const horiz = Math.hypot(dx, dz);
    yaw = Math.atan2(-dx, -dz);
    pitch = clamp(Math.atan2(dy, Math.max(horiz, 1e-5)), -MAX_PITCH, MAX_PITCH);
  }

  const terrainY = worldGen.sampleHeight(pos.x, pos.z);
  const floorEyeY = Math.max(terrainY, SHORELINE_MIN_FLOOR) + EYE_HEIGHT;
  const grounded = mode === 'walk' && pos.y <= floorEyeY + 0.15;
  if (mode === 'walk' && pos.y < floorEyeY) {
    pos.y = floorEyeY;
  }

  return {
    mode,
    position: pos,
    velocity: new THREE.Vector3(0, 0, 0),
    yaw,
    pitch,
    grounded,
    terrainY,
    biome: worldGen.sampleBiome(pos.x, pos.z).primary,
  };
}

function blockUphillAlongSlope(
  vx: number,
  vz: number,
  normal: Vec3Like,
): [number, number] {
  if (normal.y >= STEEP_SLOPE_NORMAL_Y) return [vx, vz];
  const nx = normal.x;
  const nz = normal.z;
  const len = Math.hypot(nx, nz);
  if (len < 1e-5) return [vx, vz];

  // Terrain normal XZ points downhill; -slopeDir points uphill
  const downX = nx / len;
  const downZ = nz / len;
  const uphillDot = vx * -downX + vz * -downZ;
  if (uphillDot > 0) {
    return [vx + downX * uphillDot, vz + downZ * uphillDot];
  }
  return [vx, vz];
}

/**
 * Pure physics step for Walk & Fly modes (zero DOM dependencies).
 */
export function stepControls(
  state: ExplorerState,
  input: ExplorerInputState,
  worldGen: WorldGenerator,
  rawDt: number,
): ExplorerState {
  const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0, 0, 0.1);

  if (Number.isFinite(input.yawDelta) && input.yawDelta !== 0) {
    state.yaw += input.yawDelta;
  }
  if (Number.isFinite(input.pitchDelta) && input.pitchDelta !== 0) {
    state.pitch = clamp(state.pitch + input.pitchDelta, -MAX_PITCH, MAX_PITCH);
  }

  const moveF = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  const moveR = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  if (state.mode === 'walk') {
    let dirX = fwdX * moveF + rightX * moveR;
    let dirZ = fwdZ * moveF + rightZ * moveR;
    const dirLen = Math.hypot(dirX, dirZ);
    if (dirLen > 1e-5) {
      dirX /= dirLen;
      dirZ /= dirLen;
    }

    const speed = WALK_SPEED * (input.boost ? WALK_BOOST_MULT : 1.0);
    let targetVx = dirX * speed;
    let targetVz = dirZ * speed;

    const dampXZ = 1 - Math.exp(-14 * dt);
    let vx = state.velocity.x + (targetVx - state.velocity.x) * dampXZ;
    let vz = state.velocity.z + (targetVz - state.velocity.z) * dampXZ;

    const currGroundY = worldGen.sampleHeight(state.position.x, state.position.z);
    const currNormal = worldGen.sampleNormal(state.position.x, state.position.z);
    [vx, vz] = blockUphillAlongSlope(vx, vz, currNormal);

    if (dt > 0) {
      const candX = state.position.x + vx * dt;
      const candZ = state.position.z + vz * dt;
      const candGroundY = worldGen.sampleHeight(candX, candZ);
      const candNormal = worldGen.sampleNormal(candX, candZ);

      if (candNormal.y < STEEP_SLOPE_NORMAL_Y && candGroundY > currGroundY + 0.02) {
        [vx, vz] = blockUphillAlongSlope(vx, vz, candNormal);
        const recheckX = state.position.x + vx * dt;
        const recheckZ = state.position.z + vz * dt;
        const recheckY = worldGen.sampleHeight(recheckX, recheckZ);
        const recheckN = worldGen.sampleNormal(recheckX, recheckZ);
        if (recheckN.y < STEEP_SLOPE_NORMAL_Y && recheckY > currGroundY + 0.08) {
          vx = 0;
          vz = 0;
        }
      }

      state.position.x += vx * dt;
      state.position.z += vz * dt;
    }

    state.velocity.x = vx;
    state.velocity.z = vz;

    const newGroundY = worldGen.sampleHeight(state.position.x, state.position.z);
    const floorSurfaceY = Math.max(newGroundY, SHORELINE_MIN_FLOOR);
    const targetEyeY = floorSurfaceY + EYE_HEIGHT;

    if (state.grounded && (input.jump || input.up)) {
      state.velocity.y = JUMP_VELOCITY;
      state.grounded = false;
    }

    if (!state.grounded) {
      state.velocity.y += GRAVITY * dt;
      state.position.y += state.velocity.y * dt;
      if (state.position.y <= targetEyeY) {
        state.position.y = targetEyeY;
        state.velocity.y = 0;
        state.grounded = true;
      }
    } else {
      const drop = state.position.y - targetEyeY;
      if (drop > 0.65) {
        state.grounded = false;
        state.velocity.y = Math.min(0, state.velocity.y);
      } else if (state.position.y < targetEyeY) {
        state.position.y = targetEyeY;
        state.velocity.y = 0;
      } else {
        const followAlpha = 1 - Math.exp(-16 * dt);
        state.position.y += (targetEyeY - state.position.y) * followAlpha;
        state.velocity.y = 0;
      }
    }

    state.terrainY = newGroundY;
    state.biome = worldGen.sampleBiome(state.position.x, state.position.z).primary;
    return state;
  }

  // Fly mode: 3D free flight with damped inertia & soft terrain floor
  const cosP = Math.cos(state.pitch);
  const sinP = Math.sin(state.pitch);
  const look3X = -sinY * cosP;
  const look3Y = sinP;
  const look3Z = -cosY * cosP;

  const moveY = (input.up || input.jump ? 1 : 0) - (input.down ? 1 : 0);

  let wishX = look3X * moveF + rightX * moveR;
  let wishY = look3Y * moveF + moveY;
  let wishZ = look3Z * moveF + rightZ * moveR;

  const wishLen = Math.hypot(wishX, wishY, wishZ);
  if (wishLen > 1e-5) {
    wishX /= wishLen;
    wishY /= wishLen;
    wishZ /= wishLen;
  }

  const flySpeed = FLY_SPEED * (input.boost ? FLY_BOOST_MULT : 1.0);
  const dampFly = 1 - Math.exp(-10 * dt);
  state.velocity.x += (wishX * flySpeed - state.velocity.x) * dampFly;
  state.velocity.y += (wishY * flySpeed - state.velocity.y) * dampFly;
  state.velocity.z += (wishZ * flySpeed - state.velocity.z) * dampFly;

  state.position.addScaledVector(state.velocity, dt);

  const terrainY = worldGen.sampleHeight(state.position.x, state.position.z);
  const minFlyY = Math.max(terrainY + FLY_TERRAIN_CLEARANCE, WATER_LEVEL + 0.5);
  if (state.position.y < minFlyY) {
    state.position.y = minFlyY;
    if (state.velocity.y < 0) state.velocity.y = 0;
  }

  state.grounded = false;
  state.terrainY = terrainY;
  state.biome = worldGen.sampleBiome(state.position.x, state.position.z).primary;
  return state;
}

export function createExplorerController(
  worldGen: WorldGenerator,
  opts: {
    mode?: ExplorerMode;
    position?: THREE.Vector3 | [number, number, number];
    target?: THREE.Vector3 | [number, number, number];
  } = {},
): ExplorerController {
  const state = createExplorerState(worldGen, opts);

  function setMode(mode: ExplorerMode): void {
    if (state.mode === mode) return;
    state.mode = mode;
    if (mode === 'walk') {
      const floorEyeY =
        Math.max(worldGen.sampleHeight(state.position.x, state.position.z), SHORELINE_MIN_FLOOR) +
        EYE_HEIGHT;
      state.grounded = state.position.y <= floorEyeY + 0.25;
      if (state.grounded) {
        state.position.y = floorEyeY;
        state.velocity.y = 0;
      }
    } else {
      state.grounded = false;
    }
  }

  function toggleMode(): ExplorerMode {
    const next: ExplorerMode = state.mode === 'walk' ? 'fly' : 'walk';
    setMode(next);
    return next;
  }

  function resetVelocity(): void {
    state.velocity.set(0, 0, 0);
  }

  function setPose(
    position: THREE.Vector3 | [number, number, number],
    target?: THREE.Vector3 | [number, number, number],
  ): void {
    const pos = toVec3(position);
    state.position.copy(pos);
    resetVelocity();

    if (target) {
      const tgt = toVec3(target);
      const dx = tgt.x - pos.x;
      const dy = tgt.y - pos.y;
      const dz = tgt.z - pos.z;
      const horiz = Math.hypot(dx, dz);
      state.yaw = Math.atan2(-dx, -dz);
      state.pitch = clamp(Math.atan2(dy, Math.max(horiz, 1e-5)), -MAX_PITCH, MAX_PITCH);
    }

    const terrainY = worldGen.sampleHeight(state.position.x, state.position.z);
    state.terrainY = terrainY;
    state.biome = worldGen.sampleBiome(state.position.x, state.position.z).primary;

    if (state.mode === 'walk') {
      const floorEyeY = Math.max(terrainY, SHORELINE_MIN_FLOOR) + EYE_HEIGHT;
      state.grounded = state.position.y <= floorEyeY + 0.3;
      if (state.position.y < floorEyeY) {
        state.position.y = floorEyeY;
      }
    } else {
      state.grounded = false;
    }
  }

  function step(input: ExplorerInputState, dt: number): ExplorerState {
    return stepControls(state, input, worldGen, dt);
  }

  function applyToCamera(camera: THREE.PerspectiveCamera): void {
    camera.position.copy(state.position);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
  }

  return {
    state,
    setMode,
    toggleMode,
    setPose,
    resetVelocity,
    step,
    applyToCamera,
  };
}

/**
 * Attaches keyboard (`WASD`/Arrows, `Space`, `C`/`Ctrl`, `Shift`, `F`, `H`) and mouse
 * (click-for-PointerLock OR click-drag look) listeners to the browser viewport.
 */
export function attachExplorerInput(
  domElement: HTMLElement,
  controller: ExplorerController,
  opts: AttachExplorerInputOptions,
): AttachedExplorerInput {
  const sensitivity = opts.lookSensitivity ?? 0.0024;
  const pressed = new Set<string>();
  let isDragging = false;
  let dragDistance = 0;
  let lastX = 0;
  let lastY = 0;
  let pendingYawDelta = 0;
  let pendingPitchDelta = 0;
  let disposed = false;

  const isOverridden = (): boolean => Boolean(opts.isCameraOverridden?.());

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!target || typeof HTMLElement === 'undefined') return false;
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (disposed || isEditableTarget(e.target)) return;

    if (e.code === 'KeyF' && !e.repeat) {
      const next = controller.toggleMode();
      opts.onModeChange?.(next);
      return;
    }
    if (e.code === 'KeyH' && !e.repeat) {
      opts.onToggleHud?.();
      return;
    }

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    pressed.add(e.code);
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    pressed.delete(e.code);
  };

  const onBlur = (): void => {
    pressed.clear();
    isDragging = false;
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (disposed || e.button !== 0 || isOverridden()) return;
    isDragging = true;
    dragDistance = 0;
    lastX = e.clientX;
    lastY = e.clientY;
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (disposed || isOverridden()) return;

    if (typeof document !== 'undefined' && document.pointerLockElement === domElement) {
      pendingYawDelta -= e.movementX * sensitivity;
      pendingPitchDelta -= e.movementY * sensitivity;
      return;
    }

    if (!isDragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    dragDistance += Math.hypot(dx, dy);
    pendingYawDelta -= dx * sensitivity;
    pendingPitchDelta -= dy * sensitivity;
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (!isDragging) return;
    isDragging = false;
    if (
      !disposed &&
      e.button === 0 &&
      dragDistance < 4 &&
      !isOverridden() &&
      typeof document !== 'undefined' &&
      document.pointerLockElement !== domElement &&
      typeof domElement.requestPointerLock === 'function'
    ) {
      try {
        const res = domElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          void res.catch(() => {});
        }
      } catch {
        // PointerLock may be disallowed in headless/embedded contexts; click-drag still works.
      }
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  function update(dt: number): void {
    if (disposed) return;

    if (isOverridden()) {
      pendingYawDelta = 0;
      pendingPitchDelta = 0;
      return;
    }

    const input: ExplorerInputState = {
      forward: pressed.has('KeyW') || pressed.has('ArrowUp'),
      backward: pressed.has('KeyS') || pressed.has('ArrowDown'),
      left: pressed.has('KeyA') || pressed.has('ArrowLeft'),
      right: pressed.has('KeyD') || pressed.has('ArrowRight'),
      up: pressed.has('Space'),
      down: pressed.has('KeyC') || pressed.has('ControlLeft') || pressed.has('ControlRight'),
      jump: pressed.has('Space'),
      boost: pressed.has('ShiftLeft') || pressed.has('ShiftRight'),
      yawDelta: pendingYawDelta,
      pitchDelta: pendingPitchDelta,
    };

    pendingYawDelta = 0;
    pendingPitchDelta = 0;

    controller.step(input, dt);
    controller.applyToCamera(opts.camera);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    pressed.clear();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    domElement.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
  }

  return {
    update,
    dispose,
  };
}
