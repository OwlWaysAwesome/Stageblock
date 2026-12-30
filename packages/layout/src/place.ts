import * as THREE from 'three';
import { createSurfaceIndex, type SurfaceIndex } from './spatialIndex.js';
import {
  setStageblockMeta,
  type PlacementRelation,
  type StageblockMeta,
} from './types.js';

export type PlacementAnchor = 'center' | 'origin';

export type PlacementFootprint = 'center' | 'corners';

export interface PlaceOnOptions {
  x?: number;
  z?: number;
  inset?: number;
  sink?: number;
  alignNormal?: number;
  /** Horizontal reference aligned to `(x, z)`: `'center'` (AABB center, default) or `'origin'` (authored object pivot). */
  anchor?: PlacementAnchor;
  /** Grounding footprint sampling mode: `'center'` (default) or `'corners'` (5-point center + 4 bottom XZ corners so no corner floats on slopes). */
  footprint?: PlacementFootprint;
  /** Optional pre-built spatial index accelerating downward surface sampling. */
  surfaceIndex?: SurfaceIndex;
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
  /** Grounding footprint sampling mode: `'center'` (default) or `'corners'` (5-point center + 4 bottom XZ corners). */
  footprint?: PlacementFootprint;
  /** Optional pre-built spatial index accelerating downward surface sampling. */
  surfaceIndex?: SurfaceIndex;
  role?: StageblockMeta['role'];
  boundsShape?: StageblockMeta['boundsShape'];
}

export type FaceTowardTarget =
  | THREE.Object3D
  | THREE.Vector3Like
  | readonly [number, number, number];

export interface FaceTowardOptions {
  /** When `true` (default), rotates only around world `+Y` so the object stays upright without pitching up/down. */
  lockPitch?: boolean;
  /** Additional yaw rotation in radians applied after facing the target (e.g. `Math.PI` for `-Z`-forward assets). */
  yawOffset?: number;
}

export interface DistributeAlongOptions {
  /** Target spacing in meters between successive instances along the curve arc length. */
  spacing?: number;
  /** Explicit instance count (or maximum count when paired with `spacing`). */
  count?: number;
  /** Arc-length inset in meters from the curve start (default `0`). */
  startOffset?: number;
  /** Arc-length inset in meters from the curve end (default `0`). */
  endOffset?: number;
  /** Perpendicular horizontal offset in meters to the right of the curve tangent (default `0`). */
  lateralOffset?: number;
  /** When `true`, alternates `+lateralOffset` and `-lateralOffset` on successive items (default `false`). */
  alternateSides?: boolean;
  /** Align each item's local `+Z` along the curve's horizontal tangent (default `true`). */
  alignTangent?: boolean;
  /** Additional yaw offset in radians applied after tangent alignment (default `0`). */
  yawOffset?: number;
  /** Optional terrain or ground object to snap each distributed instance onto. */
  surface?: THREE.Object3D;
  /** Optional pre-built spatial index accelerating surface sampling during distribution. */
  surfaceIndex?: SurfaceIndex;
  /** Vertical sink into the curve or surface in meters (default `0`). */
  sink?: number;
  /** Blend factor `[0..1]` aligning each item's up vector toward the sampled surface normal (default `0`). */
  alignNormal?: number;
  /** Optional uniform `[min, max]` random scale range driven by `seed`. */
  scaleRange?: [number, number];
  /** Deterministic PRNG seed for `scaleRange` (default `1337`). */
  seed?: number | string;
  role?: StageblockMeta['role'];
  name?: string;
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
 *
 * When `surfaceIndex` is provided, delegates directly to `surfaceIndex.sampleDown(x, z)`
 * for O(1) spatially accelerated queries.
 */
export function sampleSurfaceDown(
  surface: THREE.Object3D,
  x: number,
  z: number,
  surfaceBox?: THREE.Box3,
  raycaster?: THREE.Raycaster,
  surfaceIndex?: SurfaceIndex,
): SurfaceSample {
  if (surfaceIndex) {
    return surfaceIndex.sampleDown(x, z);
  }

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
    footprint?: PlacementFootprint;
    surfaceIndex?: SurfaceIndex;
  },
): SurfaceSample {
  obj.updateWorldMatrix(true, true);
  if (!opts.surfaceIndex) {
    surface.updateWorldMatrix(true, true);
  }

  const surfaceBox = opts.surfaceIndex
    ? opts.surfaceIndex.bounds
    : new THREE.Box3().setFromObject(surface);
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

  const raycaster = opts.surfaceIndex ? undefined : new THREE.Raycaster();
  const sampleAt = (sx: number, sz: number): SurfaceSample =>
    sampleSurfaceDown(surface, sx, sz, surfaceBox, raycaster, opts.surfaceIndex);

  const footprint: PlacementFootprint = opts.footprint ?? 'center';
  const postMoveBox = footprint === 'corners' ? new THREE.Box3().setFromObject(obj) : null;

  if (footprint === 'corners' && postMoveBox && !postMoveBox.isEmpty()) {
    const minX = postMoveBox.min.x;
    const maxX = postMoveBox.max.x;
    const minZ = postMoveBox.min.z;
    const maxZ = postMoveBox.max.z;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const sizeX = maxX - minX;
    const sizeZ = maxZ - minZ;

    const sCenter = sampleAt(cx, cz);
    const s00 = sampleAt(minX, minZ);
    const s10 = sampleAt(maxX, minZ);
    const s01 = sampleAt(minX, maxZ);
    const s11 = sampleAt(maxX, maxZ);
    const allSamples = [sCenter, s00, s10, s01, s11];
    const hitSamples = allSamples.filter((s) => s.hit);

    let effectiveNormal: THREE.Vector3;
    if (s00.hit && s10.hit && s01.hit && s11.hit && sizeX > 1e-5 && sizeZ > 1e-5) {
      // Plane fit across the 4 bottom corners gives the exact macro-slope normal across the footprint.
      const dydx = (s11.y + s10.y - (s01.y + s00.y)) / (2 * sizeX);
      const dydz = (s11.y + s01.y - (s10.y + s00.y)) / (2 * sizeZ);
      effectiveNormal = new THREE.Vector3(-dydx, 1, -dydz).normalize();
    } else if (hitSamples.length > 0) {
      effectiveNormal = new THREE.Vector3();
      for (let i = 0; i < hitSamples.length; i++) {
        effectiveNormal.add(hitSamples[i].normal);
      }
      if (effectiveNormal.lengthSq() > 1e-10) {
        effectiveNormal.normalize();
        if (effectiveNormal.y < 0) effectiveNormal.negate();
      } else {
        effectiveNormal.copy(WORLD_UP);
      }
    } else {
      effectiveNormal = WORLD_UP.clone();
    }

    if (opts.alignNormal !== undefined && opts.alignNormal > 0) {
      // Track the 5 bottom footprint points in local space across the slope alignment rotation
      // so every corner seats flush (zero floating corners, zero unnecessary over-sinking).
      const invWorld = obj.matrixWorld.clone().invert();
      const localBottomPts = [
        new THREE.Vector3(cx, postMoveBox.min.y, cz),
        new THREE.Vector3(minX, postMoveBox.min.y, minZ),
        new THREE.Vector3(maxX, postMoveBox.min.y, minZ),
        new THREE.Vector3(minX, postMoveBox.min.y, maxZ),
        new THREE.Vector3(maxX, postMoveBox.min.y, maxZ),
      ].map((p) => p.applyMatrix4(invWorld));

      alignUpTowardNormal(obj, effectiveNormal, opts.alignNormal);

      let minDelta = Infinity;
      let minSampleY = Infinity;
      let anyHit = false;
      const worldPt = new THREE.Vector3();
      for (let i = 0; i < localBottomPts.length; i++) {
        worldPt.copy(localBottomPts[i]).applyMatrix4(obj.matrixWorld);
        const s = sampleAt(worldPt.x, worldPt.z);
        if (s.hit) {
          anyHit = true;
          const delta = s.y - worldPt.y;
          if (delta < minDelta) {
            minDelta = delta;
          }
          if (s.y < minSampleY) {
            minSampleY = s.y;
          }
        }
      }

      if (anyHit) {
        translateWorld(obj, new THREE.Vector3(0, minDelta - opts.sink, 0));
        obj.updateWorldMatrix(true, true);
        return { y: minSampleY, normal: effectiveNormal, hit: true };
      }

      const fallbackBox = new THREE.Box3().setFromObject(obj);
      const desiredMinY = sCenter.y - opts.sink;
      if (!fallbackBox.isEmpty()) {
        translateWorld(obj, new THREE.Vector3(0, desiredMinY - fallbackBox.min.y, 0));
      } else {
        const worldPos = obj.getWorldPosition(new THREE.Vector3());
        translateWorld(obj, new THREE.Vector3(0, desiredMinY - worldPos.y, 0));
      }
      obj.updateWorldMatrix(true, true);
      return { y: sCenter.y, normal: effectiveNormal, hit: false };
    }

    let groundedY = sCenter.y;
    if (hitSamples.length > 0) {
      groundedY = Infinity;
      for (let i = 0; i < hitSamples.length; i++) {
        if (hitSamples[i].y < groundedY) {
          groundedY = hitSamples[i].y;
        }
      }
    }
    const desiredMinY = groundedY - opts.sink;
    translateWorld(obj, new THREE.Vector3(0, desiredMinY - postMoveBox.min.y, 0));
    obj.updateWorldMatrix(true, true);
    return { y: groundedY, normal: effectiveNormal, hit: hitSamples.length > 0 };
  }

  const sample = sampleAt(targetX, targetZ);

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
        footprint: opts.footprint,
        surfaceIndex: opts.surfaceIndex,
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
        footprint: opts.footprint,
        surfaceIndex: opts.surfaceIndex,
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

function resolveTargetWorldPosition(target: FaceTowardTarget): THREE.Vector3 {
  if (Array.isArray(target)) {
    return new THREE.Vector3(target[0], target[1], target[2]);
  }
  if ((target as THREE.Object3D).isObject3D === true) {
    const targetObj = target as THREE.Object3D;
    targetObj.updateWorldMatrix(true, true);
    return getWorldCenter(targetObj);
  }
  const v = target as THREE.Vector3Like;
  return new THREE.Vector3(v.x, v.y, v.z);
}

/**
 * Orients `obj`'s local `+Z` axis toward `target` (an `Object3D`, `{ x, y, z }`,
 * or `[x, y, z]` world coordinate). By default `lockPitch` is `true`, keeping
 * the object upright with yaw-only rotation around world `+Y`.
 */
export function faceToward<T extends THREE.Object3D>(
  obj: T,
  target: FaceTowardTarget,
  opts: FaceTowardOptions = {},
): T {
  obj.updateWorldMatrix(true, true);
  const objPos = obj.getWorldPosition(new THREE.Vector3());
  const targetPos = resolveTargetWorldPosition(target);
  const dir = targetPos.sub(objPos);

  const lockPitch = opts.lockPitch ?? true;
  const yawOffset = opts.yawOffset ?? 0;

  if (lockPitch) {
    dir.y = 0;
    if (dir.lengthSq() < 1e-12) {
      return obj;
    }
    const yaw = Math.atan2(dir.x, dir.z) + yawOffset;
    const worldQuat = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, yaw);
    setWorldQuaternion(obj, worldQuat);
    return obj;
  }

  if (dir.lengthSq() < 1e-12) {
    return obj;
  }

  const worldQuat = makeBasisQuaternionForAxis('z', dir);
  if (yawOffset !== 0) {
    const qYawOffset = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, yawOffset);
    worldQuat.multiply(qYawOffset).normalize();
  }
  setWorldQuaternion(obj, worldQuat);
  return obj;
}

function hashSeed(seed: number | string): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (seed | 0) >>> 0;
  }
  const str = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createMulberry32(seed: number | string): () => number {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Distributes cloned instances of `template` along an arc-length-parameterized
 * `THREE.Curve<THREE.Vector3>` (e.g., lampposts, bollards, fence posts, or street
 * trees along roads and footpaths), supporting spacing or fixed counts, lateral
 * shoulder offsets, alternating sides, tangent alignment, deterministic scale
 * variation, and optional terrain surface grounding.
 */
export function distributeAlong(
  template: THREE.Object3D,
  curve: THREE.Curve<THREE.Vector3>,
  opts: DistributeAlongOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  if (opts.name) {
    group.name = opts.name;
  }

  const sink = opts.sink ?? 0;
  const role = opts.role ?? 'prop';
  const relation: PlacementRelation = opts.surface
    ? sink > 0
      ? { kind: 'embeddedIn', targetName: getTargetName(opts.surface), depth: sink }
      : {
          kind: 'groundedOn',
          targetName: getTargetName(opts.surface),
          ...(opts.sink !== undefined ? { sink: opts.sink } : {}),
        }
    : { kind: 'manual' };

  const totalLength = typeof curve.getLength === 'function' ? curve.getLength() : 0;
  const startDist = Math.max(0, opts.startOffset ?? 0);
  const endDist = Math.max(0, opts.endOffset ?? 0);
  const usableLength = totalLength - startDist - endDist;

  const isClosed = (curve as { closed?: boolean }).closed === true;
  const distances: number[] = [];

  if (totalLength > 1e-6 && usableLength >= -1e-6) {
    const safeUsable = Math.max(0, usableLength);
    const maxDistLimit = startDist + safeUsable;

    if (opts.spacing !== undefined && opts.spacing > 0) {
      const step = opts.spacing;
      const countCap =
        opts.count !== undefined ? Math.max(0, Math.floor(opts.count)) : Infinity;
      const closedLoopTrim =
        isClosed && startDist === 0 && endDist === 0
          ? Math.min(step * 0.5, 1e-4)
          : -1e-6;
      const limit = maxDistLimit - closedLoopTrim;

      for (let d = startDist; d <= limit && distances.length < countCap; d += step) {
        distances.push(clamp(d, 0, totalLength));
      }
    } else if (opts.count !== undefined) {
      const n = Math.max(0, Math.floor(opts.count));
      if (n === 1) {
        distances.push(clamp(startDist + safeUsable * 0.5, 0, totalLength));
      } else if (n >= 2) {
        const useClosedInterval = isClosed && startDist === 0 && endDist === 0;
        const denom = useClosedInterval ? n : n - 1;
        for (let i = 0; i < n; i++) {
          distances.push(clamp(startDist + (i / denom) * safeUsable, 0, totalLength));
        }
      }
    } else {
      const defaultSpacing = 2.0;
      const closedLoopTrim =
        isClosed && startDist === 0 && endDist === 0
          ? Math.min(defaultSpacing * 0.5, 1e-4)
          : -1e-6;
      const limit = maxDistLimit - closedLoopTrim;
      for (let d = startDist; d <= limit; d += defaultSpacing) {
        distances.push(clamp(d, 0, totalLength));
      }
    }
  }

  if (distances.length === 0) {
    setStageblockMeta(group, { role, relation });
    return group;
  }

  template.updateWorldMatrix(true, true);

  let surfaceIndex: SurfaceIndex | undefined = opts.surfaceIndex;
  let surfaceBox: THREE.Box3 | undefined;
  let raycaster: THREE.Raycaster | undefined;

  if (opts.surface) {
    if (!surfaceIndex) {
      opts.surface.updateWorldMatrix(true, true);
      if (distances.length >= 24) {
        surfaceIndex = createSurfaceIndex(opts.surface);
      } else {
        surfaceBox = new THREE.Box3().setFromObject(opts.surface);
        raycaster = new THREE.Raycaster();
      }
    }
  }

  const lateralOffset = opts.lateralOffset ?? 0;
  const alternateSides = opts.alternateSides ?? false;
  const alignTangent = opts.alignTangent ?? true;
  const yawOffset = opts.yawOffset ?? 0;
  const alignNormal = clamp(opts.alignNormal ?? 0, 0, 1);
  const scaleRange = opts.scaleRange;
  const rng = scaleRange ? createMulberry32(opts.seed ?? 1337) : null;
  const baseName = opts.name || template.name || 'distributed';

  const horizTangent = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const boxCenter = new THREE.Vector3();
  const cloneBox = new THREE.Box3();

  for (let i = 0; i < distances.length; i++) {
    const u = clamp(distances[i] / totalLength, 0, 1);
    const pt = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u);

    horizTangent.set(tangent.x, 0, tangent.z);
    if (horizTangent.lengthSq() > 1e-10) {
      horizTangent.normalize();
    } else {
      horizTangent.set(0, 0, 1);
    }
    rightVec.crossVectors(horizTangent, WORLD_UP).normalize();

    const sideSign = alternateSides ? (i % 2 === 0 ? 1 : -1) : 1;
    const signedOffset = lateralOffset * sideSign;
    const worldX = pt.x + rightVec.x * signedOffset;
    const worldZ = pt.z + rightVec.z * signedOffset;

    const clone = template.clone(true);
    clone.name = `${baseName}_${i}`;
    clone.position.set(0, 0, 0);

    if (scaleRange && rng) {
      const sMin = scaleRange[0];
      const sMax = scaleRange[1];
      const s = sMin === sMax ? sMin : sMin + rng() * (sMax - sMin);
      clone.scale.multiplyScalar(s);
    }

    if (alignTangent) {
      const yaw = Math.atan2(horizTangent.x, horizTangent.z) + yawOffset;
      clone.quaternion.setFromAxisAngle(WORLD_UP, yaw);
    } else if (yawOffset !== 0) {
      const qOffset = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, yawOffset);
      clone.quaternion.premultiply(qOffset).normalize();
    }

    clone.updateWorldMatrix(true, true);

    let targetY = pt.y;
    if (surfaceIndex) {
      const sample = surfaceIndex.sampleDown(worldX, worldZ);
      targetY = sample.y;
      if (alignNormal > 0 && sample.hit) {
        alignUpTowardNormal(clone, sample.normal, alignNormal);
      }
    } else if (opts.surface) {
      const sample = sampleSurfaceDown(opts.surface, worldX, worldZ, surfaceBox, raycaster);
      targetY = sample.y;
      if (alignNormal > 0 && sample.hit) {
        alignUpTowardNormal(clone, sample.normal, alignNormal);
      }
    }

    cloneBox.setFromObject(clone);
    const desiredMinY = targetY - sink;
    if (!cloneBox.isEmpty()) {
      cloneBox.getCenter(boxCenter);
      clone.position.x += worldX - boxCenter.x;
      clone.position.z += worldZ - boxCenter.z;
      clone.position.y += desiredMinY - cloneBox.min.y;
    } else {
      clone.position.set(worldX, desiredMinY, worldZ);
    }
    clone.updateWorldMatrix(true, true);

    setStageblockMeta(clone, { role, relation });
    group.add(clone);
  }

  setStageblockMeta(group, { role, relation });
  group.updateWorldMatrix(true, true);
  return group;
}

