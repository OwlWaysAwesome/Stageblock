import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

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
}

export interface ObstacleSafeOrbitHandle {
  controls: OrbitControls;
  update(): void;
  setColliders(objs: THREE.Object3D[]): void;
  dispose(): void;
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
  let colliders: THREE.Object3D[] = opts.colliders ? [...opts.colliders] : [];

  const raycaster = new THREE.Raycaster();
  const rayDir = new THREE.Vector3();

  // Initial sync of OrbitControls internal spherical state.
  controls.update();

  function applyObstacleAndFloorClamp(): void {
    rayDir.subVectors(camera.position, controls.target);
    const dist = rayDir.length();

    if (dist > 1e-5 && colliders.length > 0) {
      rayDir.divideScalar(dist);
      raycaster.set(controls.target, rayDir);
      raycaster.near = 0.01;
      raycaster.far = dist;

      // Ensure collider world matrices are fresh before raycast.
      for (let i = 0; i < colliders.length; i++) {
        colliders[i].updateWorldMatrix(true, true);
      }

      const hits = raycaster.intersectObjects(colliders, true);
      if (hits.length > 0) {
        const nearestHitDist = hits[0].distance;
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
      colliders = [...objs];
    },
    dispose() {
      controls.dispose();
    },
  };
}
