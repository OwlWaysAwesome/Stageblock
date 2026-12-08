import type * as THREE from 'three';

export type PlacementRelation =
  | { kind: 'groundedOn'; targetName: string; sink?: number }
  | { kind: 'alignedTo'; targetName: string; side: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' }
  | { kind: 'spannedBetween'; targetA: string; targetB: string }
  | { kind: 'embeddedIn'; targetName: string; depth: number }
  | { kind: 'manual' };

export interface StagecraftMeta {
  role?: 'hero' | 'support' | 'prop' | 'foliage' | 'terrain' | 'water' | 'collider' | 'atmosphere';
  relation?: PlacementRelation;
  allowFloat?: boolean;
  allowOverlap?: boolean;
  anchors?: Record<string, [number, number, number]>;
}

/**
 * Reads the Stagecraft metadata stored on `obj.userData.stagecraft`, if present.
 */
export function getStagecraftMeta(obj: THREE.Object3D): StagecraftMeta | undefined {
  const meta = obj.userData?.stagecraft;
  if (!meta || typeof meta !== 'object') {
    return undefined;
  }
  return meta as StagecraftMeta;
}

/**
 * Shallow-merges `patch` into `obj.userData.stagecraft` (merging `anchors` maps
 * when both exist) and returns the resulting metadata object.
 */
export function setStagecraftMeta(
  obj: THREE.Object3D,
  patch: Partial<StagecraftMeta>,
): StagecraftMeta {
  if (!obj.userData) {
    obj.userData = {};
  }
  const existing = getStagecraftMeta(obj);
  const next: StagecraftMeta = {
    ...existing,
    ...patch,
  };
  if (existing?.anchors && patch.anchors) {
    next.anchors = {
      ...existing.anchors,
      ...patch.anchors,
    };
  }
  obj.userData.stagecraft = next;
  return next;
}
