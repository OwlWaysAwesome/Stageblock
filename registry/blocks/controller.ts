import * as THREE from 'three';

export type WalkControllerMode = 'first-person' | 'third-person' | 'fly';

/** Structural subset of `@stageblock/layout`'s `SurfaceIndex` (plus legacy mock fallback) so `controller.ts` has zero hard package dependency. */
export interface ControllerSurfaceIndexLike {
  sampleDown?(x: number, z: number): { y: number; normal: THREE.Vector3; hit?: boolean } | null;
  /** Legacy alias kept for custom mock compatibility. */
  sampleSurfaceDown?(x: number, z: number, startY?: number): { y: number; normal: THREE.Vector3 } | null;
  raycastSegment?(
    origin: THREE.Vector3,
    dirOrTo: THREE.Vector3,
    maxDist?: number,
    minDist?: number,
  ): { point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null;
}

export interface WalkControllerOptions {
  camera: THREE.PerspectiveCamera;
  /** Optional DOM element for keyboard/pointer controls (omit in headless/Node mode). */
  domElement?: HTMLElement;
  /** Initial navigation mode (default `'first-person'`). */
  mode?: WalkControllerMode;
  /** Initial feet/ground world position (default `[0, 0, 5]`). */
  position?: THREE.Vector3 | [number, number, number];
  /** Initial yaw in radians (default `0`, looking along `-Z`). */
  yaw?: number;
  /** Initial pitch in radians (default `0`). */
  pitch?: number;
  /** Eye height above feet in meters (default `1.65`). */
  eyeHeight?: number;
  /** Horizontal collision capsule radius in meters (default `0.38`). */
  radius?: number;
  /** Maximum vertical step height the player can climb automatically (stairs/curbs, default `0.42`). */
  stepHeight?: number;
  /** Maximum walkable slope in degrees (default `48`). */
  maxSlopeDeg?: number;
  /** Walk speed in m/s (default `4.5`). */
  walkSpeed?: number;
  /** Sprint speed when holding Shift in m/s (default `8.2`). */
  sprintSpeed?: number;
  /** Jump initial upward velocity in m/s (default `5.4`). */
  jumpSpeed?: number;
  /** Gravity acceleration in m/s^2 (default `16.0`). */
  gravity?: number;
  /** Subtle camera head-bob amplitude while walking in meters (default `0.035`). */
  headBob?: number;
  /** Third-person follow distance behind avatar in meters (default `4.5`). */
  thirdPersonDistance?: number;
  /** Optional avatar Object3D updated automatically in third-person mode. */
  avatar?: THREE.Object3D;
  /** Static ground/wall meshes or groups used for raycast collision when no `surfaceIndex` is provided. */
  colliders?: THREE.Object3D | THREE.Object3D[];
  /** Optional `@stageblock/layout` `SurfaceIndex` for fast BVH grounding and wall sweep. */
  surfaceIndex?: ControllerSurfaceIndexLike;
  /** Fallback floor elevation when no ground collider is hit (default `0`). */
  fallbackFloorY?: number;
  /** Mouse sensitivity in radians per pixel (default `0.0024`). */
  lookSensitivity?: number;
}

export interface WalkControllerState {
  mode: WalkControllerMode;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  walkingTo: THREE.Vector3 | null;
}

export interface WalkControllerHandle {
  update(dt: number): WalkControllerState;
  setMode(mode: WalkControllerMode): void;
  setColliders(colliders: THREE.Object3D | THREE.Object3D[]): void;
  setSurfaceIndex(index: ControllerSurfaceIndexLike | null): void;
  teleport(pos: THREE.Vector3 | [number, number, number], yaw?: number, pitch?: number): void;
  /** Programmatically walk toward a target world coordinate (click-to-walk / scripted tours). */
  walkTo(target: THREE.Vector3 | [number, number, number] | null): void;
  /** Programmatically inject virtual input axes (useful for mobile joysticks & automated tests). */
  setVirtualInput(input: { forward?: number; right?: number; sprint?: boolean; jump?: boolean; up?: number }): void;
  getState(): WalkControllerState;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function isDescendantOf(node: THREE.Object3D, ancestor: THREE.Object3D | undefined): boolean {
  if (!ancestor) return false;
  let cur: THREE.Object3D | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Zero-WASM walkable First-Person / Third-Person / Fly controller with capsule wall sliding,
 * automatic stair step-up, slope clamping, gravity/jumping, head-bob, and click-to-walk navigation.
 * Uses either a `@stageblock/layout` `SurfaceIndex` or standard Three.js raycast colliders.
 */
export function createWalkController(opts: WalkControllerOptions): WalkControllerHandle {
  const camera = opts.camera;
  const dom = opts.domElement;

  let mode: WalkControllerMode = opts.mode ?? 'first-person';
  let enabled = true;
  const position = opts.position ? toVec3(opts.position) : new THREE.Vector3(0, 0, 5);
  const velocity = new THREE.Vector3();
  let yaw = opts.yaw ?? 0;
  let pitch = THREE.MathUtils.clamp(opts.pitch ?? 0, -1.42, 1.42);
  let grounded = false;
  let bobPhase = 0;

  const eyeHeight = Math.max(0.4, opts.eyeHeight ?? 1.65);
  const radius = Math.max(0.15, opts.radius ?? 0.38);
  const stepHeight = Math.max(0.05, opts.stepHeight ?? 0.42);
  const minNormalY = Math.cos(THREE.MathUtils.degToRad(THREE.MathUtils.clamp(opts.maxSlopeDeg ?? 48, 5, 85)));
  const walkSpeed = Math.max(0.5, opts.walkSpeed ?? 4.5);
  const sprintSpeed = Math.max(walkSpeed, opts.sprintSpeed ?? 8.2);
  const jumpSpeed = Math.max(0, opts.jumpSpeed ?? 5.4);
  const gravity = Math.max(0, opts.gravity ?? 16.0);
  const headBob = Math.max(0, opts.headBob ?? 0.035);
  const thirdPersonDist = Math.max(1.2, opts.thirdPersonDistance ?? 4.5);
  const fallbackFloorY = opts.fallbackFloorY ?? 0;
  const lookSensitivity = opts.lookSensitivity ?? 0.0024;

  let colliders: THREE.Object3D[] = opts.colliders
    ? Array.isArray(opts.colliders)
      ? [...opts.colliders]
      : [opts.colliders]
    : [];
  let surfaceIndex: ControllerSurfaceIndexLike | null = opts.surfaceIndex ?? null;
  let walkTarget: THREE.Vector3 | null = null;

  const keys = new Set<string>();
  const virtualInput = { forward: 0, right: 0, sprint: false, jump: false, up: 0 };
  let isDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;

  const raycaster = new THREE.Raycaster();
  const downDir = new THREE.Vector3(0, -1, 0);
  const tmpForward = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpMove = new THREE.Vector3();
  const tmpRayOrigin = new THREE.Vector3();
  const tmpRayDir = new THREE.Vector3();
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpNormalMatrix = new THREE.Matrix3();

  const querySurfaceIndexSegment = (
    idx: ControllerSurfaceIndexLike,
    origin: THREE.Vector3,
    unitDir: THREE.Vector3,
    maxDist: number,
  ): { point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null => {
    if (!idx.raycastSegment) return null;
    // @stageblock/layout SurfaceIndex uses raycastSegment(origin, dir, maxDist, minDist?)
    if (typeof idx.sampleDown === 'function' || idx.raycastSegment.length >= 3) {
      return idx.raycastSegment(origin, unitDir, maxDist, 0.01);
    }
    // Legacy 2-arg mock signature: raycastSegment(from, to)
    const segEnd = origin.clone().addScaledVector(unitDir, maxDist);
    return idx.raycastSegment(origin, segEnd);
  };

  const sampleGround = (x: number, z: number, startY: number): { y: number; normalY: number } | null => {
    if (surfaceIndex) {
      if (typeof surfaceIndex.raycastSegment === 'function' && (typeof surfaceIndex.sampleDown === 'function' || surfaceIndex.raycastSegment.length >= 3)) {
        tmpRayOrigin.set(x, startY, z);
        const hit = surfaceIndex.raycastSegment(tmpRayOrigin, downDir, 25, 0.001);
        if (hit) {
          return { y: hit.point.y, normalY: Math.abs(hit.normal.y) };
        }
      }
      if (typeof surfaceIndex.sampleDown === 'function') {
        const hit = surfaceIndex.sampleDown(x, z);
        if (hit && hit.hit !== false && hit.y <= startY + 0.05) {
          return { y: hit.y, normalY: hit.normal.y };
        }
      } else if (typeof surfaceIndex.sampleSurfaceDown === 'function') {
        const hit = surfaceIndex.sampleSurfaceDown(x, z, startY);
        if (hit) return { y: hit.y, normalY: hit.normal.y };
      }
    }
    if (colliders.length === 0) {
      return { y: fallbackFloorY, normalY: 1 };
    }
    tmpRayOrigin.set(x, startY, z);
    raycaster.set(tmpRayOrigin, downDir);
    raycaster.far = 25;
    const hits = raycaster.intersectObjects(colliders, true);
    let bestSteep: { y: number; normalY: number } | null = null;
    for (const h of hits) {
      const m = h.object as THREE.Mesh;
      if (!m.isMesh || isDescendantOf(m, opts.avatar)) continue;
      let ny = 1;
      if (h.face) {
        tmpNormalMatrix.getNormalMatrix(m.matrixWorld);
        ny = Math.abs(h.face.normal.clone().applyMatrix3(tmpNormalMatrix).normalize().y);
      }
      if (ny >= minNormalY) {
        return { y: h.point.y, normalY: ny };
      }
      if (!bestSteep) {
        bestSteep = { y: h.point.y, normalY: ny };
      }
    }
    return bestSteep;
  };

  const sweepWallCollision = (fromPos: THREE.Vector3, deltaXZ: THREE.Vector3): THREE.Vector3 => {
    const dist = deltaXZ.length();
    if (dist < 1e-6) return deltaXZ;
    if (!surfaceIndex?.raycastSegment && colliders.length === 0) return deltaXZ;

    const dir = deltaXZ.clone().divideScalar(dist);
    const probeHeights = [stepHeight + 0.12, eyeHeight * 0.68];
    const resolved = deltaXZ.clone();

    for (const hOff of probeHeights) {
      tmpRayOrigin.set(fromPos.x, fromPos.y + hOff, fromPos.z);
      const checkDist = dist + radius;

      let hitNormal: THREE.Vector3 | null = null;
      let hitDist = Infinity;

      if (surfaceIndex?.raycastSegment) {
        const hit = querySurfaceIndexSegment(surfaceIndex, tmpRayOrigin, dir, checkDist);
        if (hit && hit.distance < checkDist && Math.abs(hit.normal.y) < minNormalY) {
          hitNormal = hit.normal.clone();
          hitDist = hit.distance;
        }
      } else if (colliders.length > 0) {
        raycaster.set(tmpRayOrigin, dir);
        raycaster.far = checkDist;
        const hits = raycaster.intersectObjects(colliders, true);
        for (const h of hits) {
          const m = h.object as THREE.Mesh;
          if (!m.isMesh || !h.face || isDescendantOf(m, opts.avatar)) continue;
          tmpNormalMatrix.getNormalMatrix(m.matrixWorld);
          const wn = h.face.normal.clone().applyMatrix3(tmpNormalMatrix).normalize();
          if (Math.abs(wn.y) < minNormalY) {
            hitNormal = wn;
            hitDist = h.distance;
            break;
          }
        }
      }

      if (hitNormal && hitDist < checkDist) {
        // Orient horizontal wall normal to always oppose incoming motion (handles DoubleSide back faces)
        const wallN = new THREE.Vector3(hitNormal.x, 0, hitNormal.z);
        if (wallN.lengthSq() > 1e-6) {
          wallN.normalize();
          if (wallN.dot(dir) > 0) {
            wallN.negate();
          }
          const intoWall = resolved.dot(wallN);
          if (intoWall < 0) {
            resolved.addScaledVector(wallN, -intoWall);
          }
          // Push slightly back if already penetrating radius
          if (hitDist < radius) {
            resolved.addScaledVector(wallN, (radius - hitDist) * 0.5);
          }
        }
      }
    }

    return resolved;
  };

  // DOM listeners (guarded for headless/Node safety)
  const onKeyDown = (e: KeyboardEvent) => {
    if (!enabled) return;
    keys.add(e.code);
    if (e.code === 'Space' && grounded && mode !== 'fly') {
      velocity.y = jumpSpeed;
      grounded = false;
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (!enabled || e.button !== 0) return;
    isDragging = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!enabled) return;
    const doc = typeof document !== 'undefined' ? document : null;
    const locked = doc && dom && doc.pointerLockElement === dom;
    if (locked) {
      yaw -= e.movementX * lookSensitivity;
      pitch = THREE.MathUtils.clamp(pitch - e.movementY * lookSensitivity, -1.42, 1.42);
    } else if (isDragging) {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      yaw -= dx * lookSensitivity;
      pitch = THREE.MathUtils.clamp(pitch - dy * lookSensitivity, -1.42, 1.42);
    }
  };
  const onPointerUp = () => {
    isDragging = false;
  };

  if (dom && typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  }

  const syncCameraAndAvatar = (moveSpeedRatio: number, dt: number) => {
    if (opts.avatar) {
      opts.avatar.position.copy(position);
      opts.avatar.rotation.y = yaw;
      opts.avatar.visible = mode === 'third-person';
    }

    if (mode === 'third-person') {
      const pivot = new THREE.Vector3(position.x, position.y + eyeHeight * 0.88, position.z);
      const cosP = Math.cos(pitch);
      const offset = new THREE.Vector3(
        Math.sin(yaw) * cosP * thirdPersonDist,
        -Math.sin(pitch) * thirdPersonDist + 0.35,
        Math.cos(yaw) * cosP * thirdPersonDist,
      );
      let camPos = pivot.clone().add(offset);
      const offsetLen = offset.length();
      // Prevent third-person camera from clipping behind walls
      if (offsetLen > 1e-4) {
        tmpRayDir.copy(offset).divideScalar(offsetLen);
        let nearestHitDist: number | null = null;
        if (surfaceIndex?.raycastSegment) {
          const hit = querySurfaceIndexSegment(surfaceIndex, pivot, tmpRayDir, offsetLen);
          if (hit) nearestHitDist = hit.distance;
        } else if (colliders.length > 0) {
          raycaster.set(pivot, tmpRayDir);
          raycaster.far = offsetLen;
          const hits = raycaster.intersectObjects(colliders, true);
          for (const h of hits) {
            if (!isDescendantOf(h.object, opts.avatar)) {
              nearestHitDist = h.distance;
              break;
            }
          }
        }
        if (nearestHitDist !== null) {
          camPos = pivot.clone().addScaledVector(tmpRayDir, Math.max(0.5, nearestHitDist - 0.25));
        }
      }
      camera.position.copy(camPos);
      camera.lookAt(pivot);
    } else {
      let bobOffset = 0;
      if (mode === 'first-person' && grounded && moveSpeedRatio > 0.05) {
        bobPhase += dt * (7.5 + moveSpeedRatio * 3.5);
        bobOffset = Math.sin(bobPhase) * headBob * Math.min(1, moveSpeedRatio);
      }
      camera.position.set(position.x, position.y + eyeHeight + bobOffset, position.z);
      tmpEuler.set(pitch, yaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(tmpEuler);
    }
  };

  const update = (rawDt: number): WalkControllerState => {
    const dt = THREE.MathUtils.clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0.0005, 0.1);
    if (!enabled) {
      return getState();
    }

    let fwd = virtualInput.forward;
    let right = virtualInput.right;
    let upAxis = virtualInput.up;
    const sprint = virtualInput.sprint || keys.has('ShiftLeft') || keys.has('ShiftRight');

    if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
    if (keys.has('KeyE') || keys.has('Space')) upAxis += 1;
    if (keys.has('KeyQ') || keys.has('ControlLeft')) upAxis -= 1;

    if (virtualInput.jump && grounded && mode !== 'fly') {
      velocity.y = jumpSpeed;
      grounded = false;
      virtualInput.jump = false;
    }

    // Cancel click-to-walk on manual WASD input
    if (Math.abs(fwd) > 0.01 || Math.abs(right) > 0.01) {
      walkTarget = null;
    }

    const speed = sprint ? sprintSpeed : walkSpeed;
    tmpMove.set(0, 0, 0);

    if (walkTarget) {
      const toTarget = new THREE.Vector3(walkTarget.x - position.x, 0, walkTarget.z - position.z);
      const dist = toTarget.length();
      if (dist < 0.2) {
        walkTarget = null;
      } else {
        toTarget.divideScalar(dist);
        tmpMove.copy(toTarget).multiplyScalar(Math.min(dist, speed * dt));
        // Gently steer yaw toward walking direction
        const targetYaw = Math.atan2(-toTarget.x, -toTarget.z);
        let diff = targetYaw - yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        yaw += diff * Math.min(1, dt * 6);
      }
    } else {
      tmpForward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      tmpRight.set(Math.cos(yaw), 0, -Math.sin(yaw));
      tmpMove.addScaledVector(tmpForward, fwd).addScaledVector(tmpRight, right);
      if (tmpMove.lengthSq() > 1) tmpMove.normalize();
      tmpMove.multiplyScalar(speed * dt);
    }

    if (mode === 'fly') {
      const flyForward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      const flyRight = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
      const delta = new THREE.Vector3()
        .addScaledVector(flyForward, fwd * speed * dt)
        .addScaledVector(flyRight, right * speed * dt);
      delta.y += upAxis * speed * dt;
      position.add(delta);
      velocity.copy(delta).divideScalar(dt);
      grounded = false;
    } else {
      const slid = sweepWallCollision(position, tmpMove);
      position.x += slid.x;
      position.z += slid.z;
      velocity.x = slid.x / dt;
      velocity.z = slid.z / dt;

      // Vertical gravity + step-up grounding (never snap down while ascending from a jump)
      velocity.y -= gravity * dt;
      const nextY = position.y + velocity.y * dt;
      const groundHit = sampleGround(position.x, position.z, position.y + stepHeight + 0.08);
      if (
        velocity.y <= 0 &&
        groundHit &&
        groundHit.normalY >= minNormalY &&
        nextY <= groundHit.y + 0.02 &&
        groundHit.y <= position.y + stepHeight + 0.08
      ) {
        position.y = groundHit.y;
        velocity.y = 0;
        grounded = true;
      } else {
        position.y = nextY;
        grounded = false;
        // Safety clamp against falling into infinite void if no colliders exist
        if (colliders.length === 0 && !surfaceIndex && position.y < fallbackFloorY) {
          position.y = fallbackFloorY;
          velocity.y = 0;
          grounded = true;
        }
      }
    }

    const horizSpeed = Math.hypot(velocity.x, velocity.z);
    syncCameraAndAvatar(horizSpeed / Math.max(walkSpeed, 0.1), dt);
    return getState();
  };

  const getState = (): WalkControllerState => ({
    mode,
    position: position.clone(),
    velocity: velocity.clone(),
    yaw,
    pitch,
    grounded,
    walkingTo: walkTarget ? walkTarget.clone() : null,
  });

  // Initial sync
  syncCameraAndAvatar(0, 0);

  return {
    update,
    setMode(next) {
      mode = next;
      syncCameraAndAvatar(0, 0);
    },
    setColliders(next) {
      colliders = Array.isArray(next) ? [...next] : [next];
    },
    setSurfaceIndex(index) {
      surfaceIndex = index;
    },
    teleport(pos, nextYaw, nextPitch) {
      position.copy(toVec3(pos));
      velocity.set(0, 0, 0);
      walkTarget = null;
      if (nextYaw !== undefined) yaw = nextYaw;
      if (nextPitch !== undefined) pitch = THREE.MathUtils.clamp(nextPitch, -1.42, 1.42);
      syncCameraAndAvatar(0, 0);
    },
    walkTo(target) {
      walkTarget = target ? toVec3(target) : null;
    },
    setVirtualInput(input) {
      if (input.forward !== undefined) virtualInput.forward = input.forward;
      if (input.right !== undefined) virtualInput.right = input.right;
      if (input.sprint !== undefined) virtualInput.sprint = input.sprint;
      if (input.jump !== undefined) virtualInput.jump = input.jump;
      if (input.up !== undefined) virtualInput.up = input.up;
    },
    getState,
    setEnabled(val) {
      enabled = val;
      if (!val) {
        keys.clear();
        isDragging = false;
      }
    },
    dispose() {
      if (dom && typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        dom.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      }
      keys.clear();
    },
  };
}
