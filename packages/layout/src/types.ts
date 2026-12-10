import type * as THREE from 'three';

export type PlacementRelation =
  | { kind: 'groundedOn'; targetName: string; sink?: number }
  | { kind: 'alignedTo'; targetName: string; side: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' }
  | { kind: 'spannedBetween'; targetA: string; targetB: string }
  | { kind: 'embeddedIn'; targetName: string; depth: number }
  | { kind: 'manual' };

export interface StageblockMeta {
  role?: 'hero' | 'support' | 'prop' | 'foliage' | 'terrain' | 'water' | 'collider' | 'atmosphere';
  relation?: PlacementRelation;
  allowFloat?: boolean;
  allowOverlap?: boolean;
  /** Optional collision hull hint for Director's Lens overlap narrow-phase (`'box'` default, `'cylinder'` for circular terraces/columns). */
  boundsShape?: 'box' | 'cylinder';
  /** Exclude this object subtree from `GTAOPass` depth/normal prepass (prevents AO ghosts on shader-clipped / cutaway meshes). */
  excludeFromGtao?: boolean;
  anchors?: Record<string, [number, number, number]>;
}

/**
 * Reads the Stageblock metadata stored on `obj.userData.stageblock`, if present.
 */
export function getStageblockMeta(obj: THREE.Object3D): StageblockMeta | undefined {
  const meta = obj.userData?.stageblock;
  if (!meta || typeof meta !== 'object') {
    return undefined;
  }
  return meta as StageblockMeta;
}

/**
 * Shallow-merges `patch` into `obj.userData.stageblock` (merging `anchors` maps
 * when both exist) and returns the resulting metadata object.
 */
export function setStageblockMeta(
  obj: THREE.Object3D,
  patch: Partial<StageblockMeta>,
): StageblockMeta {
  if (!obj.userData) {
    obj.userData = {};
  }
  const existing = getStageblockMeta(obj);
  const next: StageblockMeta = {
    ...existing,
    ...patch,
  };
  if (existing?.anchors && patch.anchors) {
    next.anchors = {
      ...existing.anchors,
      ...patch.anchors,
    };
  }
  obj.userData.stageblock = next;
  return next;
}
