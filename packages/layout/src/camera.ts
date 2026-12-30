import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createSurfaceIndex, type SurfaceIndex } from './spatialIndex.js';

export interface ObstacleSafeOrbitOptions {
  target?: THREE.Vector3Like;
  fov?: number;
  minFloorY?: number;
  /** Optional ceiling height in world meters; camera is clamped to `<= maxCeilingY - clearance`. */
  maxCeilingY?: number;
  minDistance?: number;
  maxDistance?: number;
  minPolarAngle?: number;
  maxPolarAngle?: number;
  dampingFactor?: number;
  colliders?: THREE.Object3D[];
  clearance?: number;
  /**
   * Build a spatial triangle grid (`createSurfaceIndex`) for static `colliders`
   * to accelerate per-frame raycast avoidance (default `true`). Automatically
   * rebuilt on `setColliders()` and transparently falls back to `THREE.Raycaster`
   * if collider transforms change dynamically or contain no indexed triangles.
   */
  accelerateColliders?: boolean;
}

export interface ObstacleSafeOrbitHandle {
  controls: OrbitControls;
  update(): void;
  setColliders(objs: THREE.Object3D[]): void;
  dispose(): void;
}

interface ColliderNodeSnapshot {
  obj: THREE.Object3D;
  elements: Float64Array;
  childCount: number;
  instanceCount?: number;
  instanceMatrixVersion?: number;
}

function captureColliderSnapshots(roots: THREE.Object3D[]): {
  snapshots: ColliderNodeSnapshot[];
  hasCustomRaycastable: boolean;
} {
  const snapshots: ColliderNodeSnapshot[] = [];
  let hasCustomRaycastable = false;

  const visit = (obj: THREE.Object3D): void => {
    const isMesh = (obj as THREE.Mesh).isMesh === true;
    if (!isMesh && obj.raycast !== THREE.Object3D.prototype.raycast) {
      hasCustomRaycastable = true;
    }

    const snap: ColliderNodeSnapshot = {
      obj,
      elements: Float64Array.from(obj.matrixWorld.elements),
      childCount: obj.children.length,
    };

    if ((obj as THREE.InstancedMesh).isInstancedMesh === true) {
      const im = obj as THREE.InstancedMesh;
      snap.instanceCount = im.count;
      snap.instanceMatrixVersion = im.instanceMatrix?.version ?? 0;
    }

    snapshots.push(snap);

    for (let i = 0; i < obj.children.length; i++) {
      visit(obj.children[i]);
    }
  };

  for (let i = 0; i < roots.length; i++) {
    roots[i].updateWorldMatrix(true, true);
    visit(roots[i]);
  }

  return { snapshots, hasCustomRaycastable };
}

function snapshotsChanged(snapshots: ColliderNodeSnapshot[]): boolean {
  for (let i = 0; i < snapshots.length; i++) {
    const s = snapshots[i];
    const obj = s.obj;
    if (obj.children.length !== s.childCount) {
      return true;
    }
    if (s.instanceCount !== undefined) {
      const im = obj as THREE.InstancedMesh;
      if (
        im.count !== s.instanceCount ||
        (im.instanceMatrix?.version ?? 0) !== s.instanceMatrixVersion
      ) {
        return true;
      }
    }
    const cur = obj.matrixWorld.elements;
    const prev = s.elements;
    for (let k = 0; k < 16; k++) {
      if (Math.abs(cur[k] - prev[k]) > 1e-7) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Wraps Three.js `OrbitControls` with cinematic defaults (`fov: 38`, damping `0.06`,
 * `minFloorY` clamp) and per-frame raycast collision avoidance against `colliders`,
 * pulling the camera forward by `clearance` (default `0.45m`) so orbit drags never
 * clip behind walls, piers, or underground.
 */
export function createObstacleSafeOrbit(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  opts: ObstacleSafeOrbitOptions = {},
): ObstacleSafeOrbitHandle {
  const fov = opts.fov ?? 38;
  camera.fov = fov;
  camera.updateProjectionMatrix();

  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = opts.dampingFactor ?? 0.06;
  controls.minDistance = opts.minDistance ?? 1.5;
  controls.maxDistance = opts.maxDistance ?? 120;
  controls.minPolarAngle = opts.minPolarAngle ?? 0.05;
  controls.maxPolarAngle = opts.maxPolarAngle ?? Math.PI * 0.49;

  if (opts.target) {
    controls.target.set(opts.target.x, opts.target.y, opts.target.z);
  }

  const minFloorY =
    opts.minFloorY !== undefined
      ? opts.minFloorY
      : controls.target.y < 0
        ? -Infinity
        : 0.2;
  const maxCeilingY = opts.maxCeilingY !== undefined ? opts.maxCeilingY : Infinity;
  const clearance = Math.max(0, opts.clearance ?? 0.45);
  const accelerateColliders = opts.accelerateColliders ?? true;

  let colliders: THREE.Object3D[] = [];
  let colliderIndex: SurfaceIndex | null = null;
  let colliderSnapshots: ColliderNodeSnapshot[] = [];

  function rebuildColliderIndex(objs: THREE.Object3D[]): void {
    colliders = [...objs];
    colliderIndex = null;
    colliderSnapshots = [];

    if (!accelerateColliders || colliders.length === 0) {
      return;
    }

    const { snapshots, hasCustomRaycastable } = captureColliderSnapshots(colliders);
    if (hasCustomRaycastable) {
      return;
    }

    const index = createSurfaceIndex(colliders);
    if (index.triangleCount > 0) {
      colliderIndex = index;
      colliderSnapshots = snapshots;
    }
  }

  if (opts.colliders && opts.colliders.length > 0) {
    rebuildColliderIndex(opts.colliders);
  }

  const raycaster = new THREE.Raycaster();
  const rayDir = new THREE.Vector3();

  // Initial sync of OrbitControls internal spherical state.
  controls.update();

  function applyObstacleAndFloorClamp(): void {
    rayDir.subVectors(camera.position, controls.target);
    const dist = rayDir.length();

    if (dist > 1e-5 && colliders.length > 0) {
      rayDir.divideScalar(dist);

      // Ensure collider world matrices are fresh before raycast or transform check.
      for (let i = 0; i < colliders.length; i++) {
        colliders[i].updateWorldMatrix(true, true);
      }

      if (colliderIndex && snapshotsChanged(colliderSnapshots)) {
        // Dynamic transform detected: fall back cleanly to THREE.Raycaster until setColliders().
        colliderIndex = null;
        colliderSnapshots = [];
      }

      let nearestHitDist: number | null = null;
      if (colliderIndex) {
        const hit = colliderIndex.raycastSegment(controls.target, rayDir, dist, 0.01);
        if (hit) {
          nearestHitDist = hit.distance;
        }
      } else {
        raycaster.set(controls.target, rayDir);
        raycaster.near = 0.01;
        raycaster.far = dist;

        const hits = raycaster.intersectObjects(colliders, true);
        if (hits.length > 0) {
          nearestHitDist = hits[0].distance;
        }
      }

      if (nearestHitDist !== null) {
        const safeDist = Math.max(0.1, nearestHitDist - clearance);
        if (dist > safeDist) {
          camera.position
            .copy(controls.target)
            .addScaledVector(rayDir, safeDist);
        }
      }
    }

    if (Number.isFinite(minFloorY) && camera.position.y < minFloorY) {
      camera.position.y = minFloorY;
    }

    if (Number.isFinite(maxCeilingY)) {
      const ceilingLimit = Number.isFinite(minFloorY)
        ? Math.max(minFloorY, maxCeilingY - clearance)
        : maxCeilingY - clearance;
      if (camera.position.y > ceilingLimit) {
        camera.position.y = ceilingLimit;
      }
    }

    camera.lookAt(controls.target);
  }

  return {
    controls,
    update() {
      controls.update();
      applyObstacleAndFloorClamp();
    },
    setColliders(objs: THREE.Object3D[]) {
      rebuildColliderIndex(objs);
    },
    dispose() {
      colliderIndex = null;
      colliderSnapshots = [];
      controls.dispose();
    },
  };
}
