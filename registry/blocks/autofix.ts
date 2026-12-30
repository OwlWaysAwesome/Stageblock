import * as THREE from 'three';

export interface GroundedFixEntry {
  name: string;
  previousY: number;
  newY: number;
  gapMeters: number;
  supportName: string | null;
}

export interface OverlapFixEntry {
  a: string;
  b: string;
  axis: 'x' | 'z';
  shiftMeters: number;
}

export interface InstancingOptimizationSummary {
  groupsCreated: number;
  meshesInstanced: number;
  drawCallsSaved: number;
}

export interface ExposureHistogramLike {
  p5: number;
  p50: number;
  p95: number;
  clippedWhitePct: number;
  crushedBlackPct: number;
}

export interface AutoFixSceneOptions {
  /** Re-ground floating props/heroes onto surfaces below (default `true`). */
  groundFloating?: boolean;
  /** Minimum floating gap in meters before snapping down (default `0.02`). */
  floatTolerance?: number;
  /** Gently separate interpenetrating sibling entities horizontally (default `true`). */
  resolveOverlaps?: boolean;
  /** Minimum overlap penetration depth in meters before separating (default `0.03`). */
  overlapTolerance?: number;
  /** Collapse repeated static meshes sharing geometry + material into InstancedMesh (default `false` — opt-in). */
  optimizeInstancing?: boolean;
  /** Minimum identical meshes required before collapsing into an InstancedMesh (default `3`). */
  minInstanceGroupSize?: number;
  /** Optional luminance histogram (from `audit().exposure`) to compute calibrated exposure. */
  exposureHistogram?: ExposureHistogramLike;
  /** Optional renderer to apply calibrated exposure directly. */
  renderer?: { toneMappingExposure: number };
}

export interface AutoFixReport {
  grounded: GroundedFixEntry[];
  separated: OverlapFixEntry[];
  instancing: InstancingOptimizationSummary;
  exposureAdjustment: {
    previous: number;
    recommended: number;
    reason: string;
  } | null;
  patch: {
    stage?: { exposure?: number };
    entities?: Record<string, { position: [number, number, number] }>;
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function hasIgnoredAncestor(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return true;
    if (cur.userData?.__stageblockHelper) return true;
    if (cur.name.startsWith('__Stageblock')) return true;
    const meta = cur.userData?.stageblock as { role?: string } | undefined;
    if (meta?.role === 'atmosphere' || meta?.role === 'water') return true;
    cur = cur.parent;
  }
  return false;
}

function isHelperOrIgnored(obj: THREE.Object3D): boolean {
  return hasIgnoredAncestor(obj);
}

function isSupportCandidate(obj: THREE.Object3D): boolean {
  if (hasIgnoredAncestor(obj)) return false;
  const meta = obj.userData?.stageblock as { role?: string } | undefined;
  if (meta?.role === 'terrain' || meta?.role === 'support') return true;
  return (obj as THREE.Mesh).isMesh === true;
}

function collectDescendantMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const list: THREE.Mesh[] = [];
  root.traverse((n) => {
    const m = n as THREE.Mesh;
    if (m.isMesh && !hasIgnoredAncestor(m)) {
      list.push(m);
    }
  });
  return list;
}

function isDescendantOf(node: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Scans top-level scene entities, raycasts downward from their footprint center onto supporting
 * terrain/support meshes, and snaps any floating entity (`gap > tolerance`) flush onto the surface.
 */
export function autoGroundFloatingEntities(
  scene: THREE.Scene,
  tolerance = 0.02,
): GroundedFixEntry[] {
  scene.updateMatrixWorld(true);
  const taggedSupportMeshes: THREE.Mesh[] = [];
  const allFallbackMeshes: THREE.Mesh[] = [];
  scene.traverse((n) => {
    if (!(n as THREE.Mesh).isMesh || !isSupportCandidate(n)) return;
    allFallbackMeshes.push(n as THREE.Mesh);
    // Walk ancestors so meshes nested inside a terrain/support Group also count as explicit supports
    let cur: THREE.Object3D | null = n;
    while (cur) {
      const role = (cur.userData?.stageblock as { role?: string } | undefined)?.role;
      if (role === 'terrain' || role === 'support') {
        taggedSupportMeshes.push(n as THREE.Mesh);
        break;
      }
      cur = cur.parent;
    }
  });
  const allSupportMeshes = taggedSupportMeshes.length > 0 ? taggedSupportMeshes : allFallbackMeshes;

  const raycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  const fixes: GroundedFixEntry[] = [];

  for (const child of scene.children) {
    if (isHelperOrIgnored(child)) continue;
    const meta = child.userData?.stageblock as { role?: string; allowFloat?: boolean } | undefined;
    if (meta?.allowFloat || meta?.role === 'terrain' || meta?.role === 'support') continue;
    if ((child as THREE.Light).isLight || (child as THREE.Camera).isCamera) continue;

    box.setFromObject(child);
    if (box.isEmpty()) continue;
    box.getCenter(center);

    const targets = allSupportMeshes.filter((m) => !isDescendantOf(m, child));
    if (targets.length === 0) continue;

    raycaster.set(new THREE.Vector3(center.x, box.min.y + 0.05, center.z), down);
    raycaster.far = 200;
    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length === 0) continue;

    const supportY = hits[0].point.y;
    const gap = box.min.y - supportY;
    if (gap > tolerance) {
      const prevY = child.position.y;
      child.position.y -= gap;
      child.updateMatrixWorld(true);
      fixes.push({
        name: child.name || child.uuid,
        previousY: round3(prevY),
        newY: round3(child.position.y),
        gapMeters: round3(gap),
        supportName: hits[0].object.name || null,
      });
    }
  }

  return fixes;
}

/**
 * Resolves minor horizontal AABB interpenetrations between non-`allowOverlap` sibling entities
 * by nudging the second entity out along the minimum horizontal overlap axis (X or Z).
 */
export function resolveSiblingOverlaps(
  scene: THREE.Scene,
  tolerance = 0.03,
  margin = 0.01,
): OverlapFixEntry[] {
  scene.updateMatrixWorld(true);
  const candidates: Array<{ obj: THREE.Object3D; box: THREE.Box3 }> = [];

  for (const child of scene.children) {
    if (isHelperOrIgnored(child)) continue;
    const meta = child.userData?.stageblock as { role?: string; allowOverlap?: boolean } | undefined;
    if (meta?.allowOverlap || meta?.role === 'terrain' || meta?.role === 'support') continue;
    if ((child as THREE.Light).isLight || (child as THREE.Camera).isCamera) continue;
    if (collectDescendantMeshes(child).length === 0) continue;
    const b = new THREE.Box3().setFromObject(child);
    if (!b.isEmpty()) {
      candidates.push({ obj: child, box: b });
    }
  }

  const fixes: OverlapFixEntry[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      const ox = Math.min(a.box.max.x, b.box.max.x) - Math.max(a.box.min.x, b.box.min.x);
      const oy = Math.min(a.box.max.y, b.box.max.y) - Math.max(a.box.min.y, b.box.min.y);
      const oz = Math.min(a.box.max.z, b.box.max.z) - Math.max(a.box.min.z, b.box.min.z);
      if (ox <= tolerance || oy <= tolerance || oz <= tolerance) continue;
      // Avoid shoving stacked objects horizontally when vertical overlap is only a thin seating contact
      if (oy < Math.min(ox, oz) * 0.25 && oy < 0.08) continue;

      const ca = a.box.getCenter(new THREE.Vector3());
      const cb = b.box.getCenter(new THREE.Vector3());
      if (ox <= oz) {
        const dir = cb.x >= ca.x ? 1 : -1;
        const shift = dir * (ox + margin);
        b.obj.position.x += shift;
        b.obj.updateMatrixWorld(true);
        b.box.setFromObject(b.obj);
        fixes.push({
          a: a.obj.name || a.obj.uuid,
          b: b.obj.name || b.obj.uuid,
          axis: 'x',
          shiftMeters: round3(shift),
        });
      } else {
        const dir = cb.z >= ca.z ? 1 : -1;
        const shift = dir * (oz + margin);
        b.obj.position.z += shift;
        b.obj.updateMatrixWorld(true);
        b.box.setFromObject(b.obj);
        fixes.push({
          a: a.obj.name || a.obj.uuid,
          b: b.obj.name || b.obj.uuid,
          axis: 'z',
          shiftMeters: round3(shift),
        });
      }
    }
  }

  return fixes;
}

/**
 * Finds static visible `THREE.Mesh` leaves sharing identical `geometry` and single `material`
 * references (count >= `minGroupSize`) and collapses each group into a single `THREE.InstancedMesh`
 * to dramatically reduce WebGL/WebGPU draw calls.
 */
export function optimizeStaticInstances(
  scene: THREE.Scene,
  minGroupSize = 3,
): InstancingOptimizationSummary {
  scene.updateMatrixWorld(true);
  const buckets = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; meshes: THREE.Mesh[] }>();

  scene.traverse((node) => {
    const m = node as THREE.Mesh;
    if (!m.isMesh) return;
    if ((m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (Array.isArray(m.material)) return;
    if (m.children.length > 0) return;

    // Walk ancestors for visibility, helper, and dynamic markers
    let cur: THREE.Object3D | null = m;
    while (cur) {
      if (!cur.visible) return;
      if (cur.userData?.__stageblockHelper || cur.name.startsWith('__Stageblock')) return;
      if (cur.userData?.stageblock?.dynamic) return;
      cur = cur.parent;
    }

    // Negative-scale mirrored transforms flip face winding inside an InstancedMesh
    if (m.matrixWorld.determinant() < 0) return;

    const key = `${m.geometry.uuid}::${m.material.uuid}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { geo: m.geometry, mat: m.material, meshes: [] };
      buckets.set(key, bucket);
    }
    bucket.meshes.push(m);
  });

  let groupsCreated = 0;
  let meshesInstanced = 0;
  let drawCallsSaved = 0;

  for (const [, bucket] of buckets) {
    if (bucket.meshes.length < minGroupSize) continue;
    const count = bucket.meshes.length;
    const inst = new THREE.InstancedMesh(bucket.geo, bucket.mat, count);
    inst.name = `stageblock_instanced_${groupsCreated}_${bucket.meshes[0].name || 'batch'}`;
    inst.castShadow = bucket.meshes.some((m) => m.castShadow);
    inst.receiveShadow = bucket.meshes.some((m) => m.receiveShadow);

    for (let i = 0; i < count; i++) {
      inst.setMatrixAt(i, bucket.meshes[i].matrixWorld);
      bucket.meshes[i].parent?.remove(bucket.meshes[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    scene.add(inst);

    groupsCreated += 1;
    meshesInstanced += count;
    drawCallsSaved += count - 1;
  }

  return { groupsCreated, meshesInstanced, drawCallsSaved };
}

/**
 * Deterministically computes an exposure multiplier recommendation from an `ExposureAudit` histogram
 * to recover clipped highlights (`clippedWhitePct > 2%`) or lift crushed dark frames (`p50 < 0.08`).
 */
export function calibrateExposureFromHistogram(
  hist: ExposureHistogramLike,
  currentExposure: number,
): { previous: number; recommended: number; reason: string } | null {
  const prev = THREE.MathUtils.clamp(currentExposure, 0.1, 4.0);
  if (hist.clippedWhitePct > 2.0 || hist.p95 > 0.94) {
    const factor = hist.clippedWhitePct > 8 ? 0.72 : 0.84;
    const next = round3(THREE.MathUtils.clamp(prev * factor, 0.1, 4.0));
    return {
      previous: round3(prev),
      recommended: next,
      reason: `Reduced exposure to recover clipped highlights (${hist.clippedWhitePct.toFixed(1)}% white clip, p95=${hist.p95.toFixed(2)})`,
    };
  }
  if (hist.p50 < 0.08 && hist.p95 < 0.55) {
    const factor = hist.p50 < 0.04 ? 1.38 : 1.22;
    const next = round3(THREE.MathUtils.clamp(prev * factor, 0.1, 4.0));
    return {
      previous: round3(prev),
      recommended: next,
      reason: `Raised exposure to lift under-exposed midtones (p50=${hist.p50.toFixed(2)}, p95=${hist.p95.toFixed(2)})`,
    };
  }
  return null;
}

/**
 * Runs a deterministic self-healing pass over a Three.js scene:
 * resolves minor horizontal overlaps, grounds floating entities onto surfaces below their final XZ,
 * optionally batches repeated static meshes into `InstancedMesh`, and optionally calibrates exposure.
 */
export function autoFixScene(
  scene: THREE.Scene,
  opts?: AutoFixSceneOptions,
): AutoFixReport {
  const grounded =
    opts?.groundFloating !== false ? autoGroundFloatingEntities(scene, opts?.floatTolerance ?? 0.02) : [];
  const separated =
    opts?.resolveOverlaps !== false ? resolveSiblingOverlaps(scene, opts?.overlapTolerance ?? 0.03) : [];
  if (opts?.groundFloating !== false && separated.length > 0) {
    const reGrounded = autoGroundFloatingEntities(scene, opts?.floatTolerance ?? 0.02);
    for (const entry of reGrounded) {
      const existing = grounded.find((g) => g.name === entry.name);
      if (existing) {
        existing.newY = entry.newY;
        existing.gapMeters = round3(existing.gapMeters + entry.gapMeters);
        existing.supportName = entry.supportName;
      } else {
        grounded.push(entry);
      }
    }
  }
  const instancing = opts?.optimizeInstancing
    ? optimizeStaticInstances(scene, opts.minInstanceGroupSize ?? 3)
    : { groupsCreated: 0, meshesInstanced: 0, drawCallsSaved: 0 };

  let exposureAdjustment: AutoFixReport['exposureAdjustment'] = null;
  if (opts?.exposureHistogram) {
    const curExp = opts.renderer?.toneMappingExposure ?? 1.0;
    exposureAdjustment = calibrateExposureFromHistogram(opts.exposureHistogram, curExp);
    if (exposureAdjustment && opts.renderer) {
      opts.renderer.toneMappingExposure = exposureAdjustment.recommended;
    }
  }

  const entityPatches: Record<string, { position: [number, number, number] }> = {};
  const touchedNames = new Set<string>([
    ...grounded.map((g) => g.name),
    ...separated.map((s) => s.b),
  ]);
  for (const name of touchedNames) {
    const obj =
      scene.getObjectByName(name) ??
      scene.getObjectByProperty('uuid', name);
    if (obj) {
      entityPatches[name] = {
        position: [round3(obj.position.x), round3(obj.position.y), round3(obj.position.z)],
      };
    }
  }

  const patch: AutoFixReport['patch'] = {};
  if (exposureAdjustment) {
    patch.stage = { exposure: exposureAdjustment.recommended };
  }
  if (Object.keys(entityPatches).length > 0) {
    patch.entities = entityPatches;
  }

  return {
    grounded,
    separated,
    instancing,
    exposureAdjustment,
    patch,
  };
}
