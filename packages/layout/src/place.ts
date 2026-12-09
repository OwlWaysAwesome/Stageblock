import * as THREE from 'three';
import {
  setStageblockMeta,
  type PlacementRelation,
  type StageblockMeta,
} from './types.js';

export type PlacementAnchor = 'center' | 'origin';

export interface PlaceOnOptions {
  x?: number;
  z?: number;
  inset?: number;
  sink?: number;
  alignNormal?: number;
  /** Horizontal reference aligned to `(x, z)`: `'center'` (AABB center, default) or `'origin'` (authored object pivot). */
  anchor?: PlacementAnchor;
  role?: StageblockMeta['role'];
  boundsShape?: StageblockMeta['boundsShape'];
}

export type AlignSide = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

export interface AlignAgainstOptions {
  side: AlignSide;
  margin?: number;
  role?: StageblockMeta['role'];
}

export interface SpanBetweenOptions {
  axis?: 'x' | 'y' | 'z';
  pad?: number;
  scaleToFit?: boolean;
  role?: StageblockMeta['role'];
}

export interface EmbedIntoOptions {
  x?: number;
  z?: number;
  depth: number;
  alignNormal?: number;
  /** Horizontal reference aligned to `(x, z)`: `'center'` (AABB center, default) or `'origin'` (authored object pivot). */
  anchor?: PlacementAnchor;
  role?: StageblockMeta['role'];
  boundsShape?: StageblockMeta['boundsShape'];
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

function getTargetName(obj: THREE.Object3D): string {
  return obj.name || obj.uuid;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function translateWorld(obj: THREE.Object3D, deltaWorld: THREE.Vector3): void {
  if (deltaWorld.lengthSq() === 0) return;
  if (obj.parent) {
    obj.parent.updateWorldMatrix(true, false);
    const worldPos = new THREE.Vector3();
    obj.getWorldPosition(worldPos);
    worldPos.add(deltaWorld);
    obj.parent.worldToLocal(worldPos);
    obj.position.copy(worldPos);
  } else {
    obj.position.add(deltaWorld);
  }
  obj.updateWorldMatrix(true, true);
}

function setWorldQuaternion(obj: THREE.Object3D, worldQuat: THREE.Quaternion): void {
  if (obj.parent) {
    obj.parent.updateWorldMatrix(true, false);
    const parentQuat = new THREE.Quaternion();
    obj.parent.getWorldQuaternion(parentQuat);
    obj.quaternion.copy(parentQuat.invert().multiply(worldQuat));
  } else {
    obj.quaternion.copy(worldQuat);
  }
  obj.updateWorldMatrix(true, true);
}

function alignUpTowardNormal(
  obj: THREE.Object3D,
  surfaceNormal: THREE.Vector3,
  blend: number,
): void {
  const t = clamp(blend, 0, 1);
  if (t <= 0) return;

  const targetUp = WORLD_UP.clone().lerp(surfaceNormal, t).normalize();
  const currentWorldQuat = new THREE.Quaternion();
  obj.getWorldQuaternion(currentWorldQuat);

  const currentUp = WORLD_UP.clone().applyQuaternion(currentWorldQuat).normalize();
  const qAlign = new THREE.Quaternion().setFromUnitVectors(currentUp, targetUp);
  const nextWorldQuat = qAlign.multiply(currentWorldQuat).normalize();

  setWorldQuaternion(obj, nextWorldQuat);
}

export interface SurfaceSample {
  y: number;
  normal: THREE.Vector3;
  hit: boolean;
}

/**
 * Raycasts straight down onto `surface` at `(x, z)` and returns the highest hit
 * point's Y coordinate and upward-facing world normal. Falls back to `surfaceBox.max.y`
 * and `(0, 1, 0)` when no mesh triangle is intersected.
 */
export function sampleSurfaceDown(
  surface: THREE.Object3D,
  x: number,
  z: number,
  surfaceBox?: THREE.Box3,
  raycaster?: THREE.Raycaster,
): SurfaceSample {
  const box = surfaceBox ?? new THREE.Box3().setFromObject(surface);
  const rc = raycaster ?? new THREE.Raycaster();
  const originY = (box.isEmpty() ? 0 : box.max.y) + 100;
  rc.set(new THREE.Vector3(x, originY, z), DOWN);

  const hits = rc.intersectObject(surface, true);
  if (hits.length > 0) {
    const first = hits[0];
    const normal = WORLD_UP.clone();
    if (first.face) {
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(first.object.matrixWorld);
      normal.copy(first.face.normal).applyMatrix3(normalMatrix).normalize();
      if (normal.y < 0) {
        normal.negate();
      }
    }
    return { y: first.point.y, normal, hit: true };
  }

  const fallbackPos = new THREE.Vector3();
  surface.getWorldPosition(fallbackPos);
  return {
    y: box.isEmpty() ? fallbackPos.y : box.max.y,
    normal: WORLD_UP.clone(),
    hit: false,
  };
}

function getWorldCenter(obj: THREE.Object3D, box?: THREE.Box3): THREE.Vector3 {
  const b = box ?? new THREE.Box3().setFromObject(obj);
  if (!b.isEmpty()) {
    return b.getCenter(new THREE.Vector3());
  }
  return obj.getWorldPosition(new THREE.Vector3());
}

/**
 * Computes `obj`'s bounding box in its own unscaled local coordinate space
 * (prior to applying `obj.position`, `obj.quaternion`, and `obj.scale`).
 */
function computeUnscaledLocalBox(obj: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  obj.updateWorldMatrix(true, true);

  const invObjWorld = obj.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();
  const tempBox = new THREE.Box3();

  obj.traverse((child) => {
    if ((child as THREE.Mesh).isMesh !== true) return;
    const mesh = child as THREE.Mesh;
    if (!mesh.geometry) return;
    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox();
    }
    if (!mesh.geometry.boundingBox) return;

    relMatrix.multiplyMatrices(invObjWorld, mesh.matrixWorld);
    tempBox.copy(mesh.geometry.boundingBox).applyMatrix4(relMatrix);
    box.union(tempBox);
  });

  return box;
}

function makeBasisQuaternionForAxis(
  axis: 'x' | 'y' | 'z',
  targetDir: THREE.Vector3,
): THREE.Quaternion {
  const dir = targetDir.clone().normalize();
  const xAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3();
  const zAxis = new THREE.Vector3();

  if (axis === 'x') {
    xAxis.copy(dir);
    const upHint = Math.abs(xAxis.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : WORLD_UP;
    zAxis.crossVectors(xAxis, upHint).normalize();
    yAxis.crossVectors(zAxis, xAxis).normalize();
  } else if (axis === 'z') {
    zAxis.copy(dir);
    const upHint = Math.abs(zAxis.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : WORLD_UP;
    xAxis.crossVectors(upHint, zAxis).normalize();
    yAxis.crossVectors(zAxis, xAxis).normalize();
  } else {
    yAxis.copy(dir);
    const fwdHint = Math.abs(yAxis.z) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    xAxis.crossVectors(yAxis, fwdHint).normalize();
    zAxis.crossVectors(xAxis, yAxis).normalize();
  }

  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  return new THREE.Quaternion().setFromRotationMatrix(basis);
}

function groundObjectOnSurface<T extends THREE.Object3D>(
  obj: T,
  surface: THREE.Object3D,
  opts: {
    x?: number;
    z?: number;
    inset?: number;
    sink: number;
    alignNormal?: number;
    anchor?: PlacementAnchor;
  },
): SurfaceSample {
  obj.updateWorldMatrix(true, true);
  surface.updateWorldMatrix(true, true);

  const surfaceBox = new THREE.Box3().setFromObject(surface);
  const initialObjBox = new THREE.Box3().setFromObject(obj);
  const initialCenter = getWorldCenter(obj, initialObjBox);
  const anchor: PlacementAnchor = opts.anchor ?? 'center';
  const initialRef =
    anchor === 'origin' ? obj.getWorldPosition(new THREE.Vector3()) : initialCenter;

  let targetX = opts.x ?? initialRef.x;
  let targetZ = opts.z ?? initialRef.z;

  if (opts.inset !== undefined && !surfaceBox.isEmpty()) {
    const negExtX = initialObjBox.isEmpty() ? 0 : Math.max(0, initialRef.x - initialObjBox.min.x);
    const posExtX = initialObjBox.isEmpty() ? 0 : Math.max(0, initialObjBox.max.x - initialRef.x);
    const negExtZ = initialObjBox.isEmpty() ? 0 : Math.max(0, initialRef.z - initialObjBox.min.z);
    const posExtZ = initialObjBox.isEmpty() ? 0 : Math.max(0, initialObjBox.max.z - initialRef.z);

    const minX = surfaceBox.min.x + negExtX + opts.inset;
    const maxX = surfaceBox.max.x - posExtX - opts.inset;
    targetX =
      minX <= maxX
        ? clamp(targetX, minX, maxX)
        : (surfaceBox.min.x + surfaceBox.max.x) * 0.5 + (negExtX - posExtX) * 0.5;

    const minZ = surfaceBox.min.z + negExtZ + opts.inset;
    const maxZ = surfaceBox.max.z - posExtZ - opts.inset;
    targetZ =
      minZ <= maxZ
        ? clamp(targetZ, minZ, maxZ)
        : (surfaceBox.min.z + surfaceBox.max.z) * 0.5 + (negExtZ - posExtZ) * 0.5;
  }

  // Move horizontally first so raycast and grounding match target footprint.
  translateWorld(
    obj,
    new THREE.Vector3(targetX - initialRef.x, 0, targetZ - initialRef.z),
  );

  const sample = sampleSurfaceDown(surface, targetX, targetZ, surfaceBox);

  if (opts.alignNormal !== undefined && opts.alignNormal > 0) {
    alignUpTowardNormal(obj, sample.normal, opts.alignNormal);
  }

  // Recompute world Box3 after horizontal move and any slope alignment tilt.
  const currentBox = new THREE.Box3().setFromObject(obj);
  const desiredMinY = sample.y - opts.sink;

  if (!currentBox.isEmpty()) {
    const deltaY = desiredMinY - currentBox.min.y;
    translateWorld(obj, new THREE.Vector3(0, deltaY, 0));
  } else {
    const worldPos = obj.getWorldPosition(new THREE.Vector3());
    translateWorld(obj, new THREE.Vector3(0, desiredMinY - worldPos.y, 0));
  }

  obj.updateWorldMatrix(true, true);
  return sample;
}

/**
 * Semantic grounding helper: `place(obj).on(surface, opts)` places `obj`'s bottom
 * flush onto `surface` via downward raycast (falling back to `surface`'s Box3 max.y),
 * optionally blends up-vector toward the surface normal, and records `groundedOn` metadata.
 */
export function place<T extends THREE.Object3D>(obj: T) {
  return {
    on(surface: THREE.Object3D, opts: PlaceOnOptions = {}): T {
      const sink = opts.sink ?? 0;
      groundObjectOnSurface(obj, surface, {
        x: opts.x,
        z: opts.z,
        inset: opts.inset,
        sink,
        alignNormal: opts.alignNormal,
        anchor: opts.anchor,
      });

      const relation: PlacementRelation =
        opts.sink !== undefined
          ? { kind: 'groundedOn', targetName: getTargetName(surface), sink: opts.sink }
          : { kind: 'groundedOn', targetName: getTargetName(surface) };

      setStageblockMeta(obj, {
        ...(opts.role !== undefined ? { role: opts.role } : {}),
        ...(opts.boundsShape !== undefined ? { boundsShape: opts.boundsShape } : {}),
        relation,
      });

      return obj;
    },
  };
}

/**
 * Semantic face-alignment helper: `align(obj).against(target, opts)` aligns `obj`'s
 * world bounding box flush against the specified side of `target` without overlap or
 * z-fighting, preserving orthogonal axes, and records `alignedTo` metadata.
 */
export function align<T extends THREE.Object3D>(obj: T) {
  return {
    against(target: THREE.Object3D, opts: AlignAgainstOptions): T {
      obj.updateWorldMatrix(true, true);
      target.updateWorldMatrix(true, true);

      const objBox = new THREE.Box3().setFromObject(obj);
      const targetBox = new THREE.Box3().setFromObject(target);
      const margin = opts.margin ?? 0.001;

      if (!objBox.isEmpty() && !targetBox.isEmpty()) {
        const delta = new THREE.Vector3();
        switch (opts.side) {
          case 'right':
            delta.x = targetBox.max.x + margin - objBox.min.x;
            break;
          case 'left':
            delta.x = targetBox.min.x - margin - objBox.max.x;
            break;
          case 'top':
            delta.y = targetBox.max.y + margin - objBox.min.y;
            break;
          case 'bottom':
            delta.y = targetBox.min.y - margin - objBox.max.y;
            break;
          case 'front':
            delta.z = targetBox.max.z + margin - objBox.min.z;
            break;
          case 'back':
            delta.z = targetBox.min.z - margin - objBox.max.z;
            break;
        }
        translateWorld(obj, delta);
      }

      setStageblockMeta(obj, {
        ...(opts.role !== undefined ? { role: opts.role } : {}),
        relation: {
          kind: 'alignedTo',
          targetName: getTargetName(target),
          side: opts.side,
        },
      });

      return obj;
    },
  };
}

/**
 * Semantic span helper: `span(obj).between(targetA, targetB, opts)` positions `obj`
 * at the midpoint between `targetA` and `targetB`, orients its local `axis` along
 * `A -> B`, optionally scales it to fit `distance(A, B) - 2 * pad`, and records
 * `spannedBetween` metadata.
 */
export function span<T extends THREE.Object3D>(obj: T) {
  return {
    between(
      targetA: THREE.Object3D,
      targetB: THREE.Object3D,
      opts: SpanBetweenOptions = {},
    ): T {
      obj.updateWorldMatrix(true, true);
      targetA.updateWorldMatrix(true, true);
      targetB.updateWorldMatrix(true, true);

      const posA = getWorldCenter(targetA);
      const posB = getWorldCenter(targetB);
      const midpoint = posA.clone().add(posB).multiplyScalar(0.5);
      const deltaAB = posB.clone().sub(posA);
      const totalDist = deltaAB.length();

      const axis = opts.axis ?? 'x';
      const pad = opts.pad ?? 0;
      const spanLength = Math.max(0.001, totalDist - 2 * pad);

      if (totalDist > 1e-6) {
        const worldQuat = makeBasisQuaternionForAxis(axis, deltaAB);
        setWorldQuaternion(obj, worldQuat);
      }

      if (opts.scaleToFit) {
        const localBox = computeUnscaledLocalBox(obj);
        if (!localBox.isEmpty()) {
          const localSize = localBox.getSize(new THREE.Vector3());
          const baseLen = localSize[axis];
          if (baseLen > 1e-6) {
            let parentAxisScale = 1;
            if (obj.parent) {
              const parentScale = new THREE.Vector3();
              obj.parent.getWorldScale(parentScale);
              const axisVec = new THREE.Vector3(
                axis === 'x' ? 1 : 0,
                axis === 'y' ? 1 : 0,
                axis === 'z' ? 1 : 0,
              ).applyQuaternion(obj.quaternion);
              axisVec.multiply(parentScale);
              parentAxisScale = axisVec.length() || 1;
            }
            obj.scale[axis] = spanLength / (baseLen * parentAxisScale);
            obj.updateWorldMatrix(true, true);
          }
        }
      }

      const currentCenter = getWorldCenter(obj);
      translateWorld(obj, midpoint.clone().sub(currentCenter));

      setStageblockMeta(obj, {
        ...(opts.role !== undefined ? { role: opts.role } : {}),
        relation: {
          kind: 'spannedBetween',
          targetA: getTargetName(targetA),
          targetB: getTargetName(targetB),
        },
      });

      return obj;
    },
  };
}

/**
 * Semantic embedding helper: `embed(obj).into(surface, opts)` seats boulders, plinths,
 * or piers into sloped terrain by `depth` meters via downward raycast and records
 * `embeddedIn` metadata.
 */
export function embed<T extends THREE.Object3D>(obj: T) {
  return {
    into(surface: THREE.Object3D, opts: EmbedIntoOptions): T {
      groundObjectOnSurface(obj, surface, {
        x: opts.x,
        z: opts.z,
        sink: opts.depth,
        alignNormal: opts.alignNormal,
        anchor: opts.anchor,
      });

      setStageblockMeta(obj, {
        ...(opts.role !== undefined ? { role: opts.role } : {}),
        ...(opts.boundsShape !== undefined ? { boundsShape: opts.boundsShape } : {}),
        relation: {
          kind: 'embeddedIn',
          targetName: getTargetName(surface),
          depth: opts.depth,
        },
      });

      return obj;
    },
  };
}
