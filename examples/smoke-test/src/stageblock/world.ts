import * as THREE from 'three';
import type { StageHandle } from './stage';

// ============================================================================
// Part 1: Deterministic Ring-LOD Chunk Streamer
// ============================================================================

export const CHUNK_EDGE_NORTH = 1 << 0;
export const CHUNK_EDGE_SOUTH = 1 << 1;
export const CHUNK_EDGE_WEST = 1 << 2;
export const CHUNK_EDGE_EAST = 1 << 3;

export interface ChunkBuildContext {
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  readonly lod: number;
  /** Bitmask of cardinal neighbors facing a coarser LOD (`CHUNK_EDGE_NORTH/SOUTH/WEST/EAST`). */
  readonly edgeMask: number;
  readonly worldMinX: number;
  readonly worldMinZ: number;
  readonly worldCenterX: number;
  readonly worldCenterZ: number;
  readonly chunkSize: number;
}

export interface ChunkRecord<TChunk> {
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  readonly lod: number;
  readonly edgeMask: number;
  readonly data: TChunk;
}

export interface ChunkStreamerOptions<TChunk> {
  /** World-space chunk square dimension in meters (default `64`). */
  chunkSize?: number;
  /** Chebyshev radius of chunks kept loaded around focus `(x, z)` (default `3`). */
  viewRadius?: number;
  /** Hysteresis unload radius in chunks (default `viewRadius + 1`). */
  unloadRadius?: number;
  /**
   * Ordered Chebyshev radius thresholds for LOD levels `0, 1, 2, ...`.
   * Example: `[1, 2]` -> dist <= 1 gets LOD 0, dist <= 2 gets LOD 1, dist > 2 gets LOD 2.
   * Default: `[1, 2]`.
   */
  lodRadii?: number[];
  /** Max chunks built or LOD-upgraded per `update()` call (default `2`). */
  maxBuildsPerFrame?: number;
  /** Rebuild a chunk when its neighbor LOD-stitching `edgeMask` changes (default `false`). */
  trackEdgeMask?: boolean;
  /** Factory creating a chunk payload for `(cx, cz)` at `lod`. */
  createChunk: (ctx: ChunkBuildContext) => TChunk;
  /** Disposal hook invoked when a chunk is evicted, rebuilt at a new LOD, or streamer is disposed. */
  disposeChunk?: (chunk: TChunk, record: ChunkRecord<TChunk>) => void;
  /** Optional per-frame tick hook invoked for each active chunk. */
  updateChunk?: (chunk: TChunk, dt: number, elapsed: number, record: ChunkRecord<TChunk>) => void;
}

export interface ChunkStreamerStats {
  activeChunks: number;
  pendingBuilds: number;
  loadedChunksTotal: number;
  disposedChunksTotal: number;
  centerChunk: [number, number];
}

export interface ChunkStreamerHandle<TChunk> {
  readonly chunkSize: number;
  readonly viewRadius: number;
  /** Advance streaming around world focus `(x, z)` honoring `maxBuildsPerFrame`. */
  update(
    worldX: number,
    worldZ: number,
    dt?: number,
    elapsed?: number,
    maxBuildsOverride?: number,
  ): void;
  /** Synchronously materialize all chunks inside `viewRadius` around `(worldX, worldZ)`. */
  streamAll(worldX: number, worldZ: number): void;
  /** Compute LOD level for `(cx, cz)` around `(centerCx, centerCz)`. */
  computeLod(cx: number, cz: number, centerCx: number, centerCz: number): number;
  /** Compute coarser-neighbor bitmask for crack-free terrain stitching. */
  computeEdgeMask(cx: number, cz: number, centerCx: number, centerCz: number, lod: number): number;
  getChunk(cx: number, cz: number): ChunkRecord<TChunk> | undefined;
  getActiveChunks(): ChunkRecord<TChunk>[];
  getStats(): ChunkStreamerStats;
  dispose(): void;
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/**
 * Generalized deterministic ring-LOD chunk streamer with bounded per-frame build budgets
 * and hysteresis eviction (promoted from `examples/infinite-world`).
 */
export function createChunkStreamer<TChunk>(
  opts: ChunkStreamerOptions<TChunk>,
): ChunkStreamerHandle<TChunk> {
  const chunkSize = Math.max(1, opts.chunkSize ?? 64);
  const viewRadius = Math.max(0, Math.round(opts.viewRadius ?? 3));
  const unloadRadius = Math.max(viewRadius, Math.round(opts.unloadRadius ?? viewRadius + 1));
  const defaultBudget = Math.max(0, Math.round(opts.maxBuildsPerFrame ?? 2));
  const trackEdgeMask = Boolean(opts.trackEdgeMask);
  const lodRadii = (opts.lodRadii ?? [1, 2])
    .filter((r) => Number.isFinite(r) && r >= 0)
    .slice()
    .sort((a, b) => a - b);

  const chunks = new Map<string, ChunkRecord<TChunk>>();
  let loadedChunksTotal = 0;
  let disposedChunksTotal = 0;
  let lastPendingBuilds = 0;
  let lastCenterCx = 0;
  let lastCenterCz = 0;
  let disposed = false;

  function computeLod(cx: number, cz: number, centerCx: number, centerCz: number): number {
    const dist = Math.max(Math.abs(cx - centerCx), Math.abs(cz - centerCz));
    for (let i = 0; i < lodRadii.length; i++) {
      if (dist <= lodRadii[i]) return i;
    }
    return lodRadii.length;
  }

  function computeEdgeMask(
    cx: number,
    cz: number,
    centerCx: number,
    centerCz: number,
    lod: number,
  ): number {
    let mask = 0;
    if (computeLod(cx, cz - 1, centerCx, centerCz) > lod) mask |= CHUNK_EDGE_NORTH;
    if (computeLod(cx, cz + 1, centerCx, centerCz) > lod) mask |= CHUNK_EDGE_SOUTH;
    if (computeLod(cx - 1, cz, centerCx, centerCz) > lod) mask |= CHUNK_EDGE_WEST;
    if (computeLod(cx + 1, cz, centerCx, centerCz) > lod) mask |= CHUNK_EDGE_EAST;
    return mask;
  }

  function removeChunk(key: string): void {
    const existing = chunks.get(key);
    if (!existing) return;
    chunks.delete(key);
    opts.disposeChunk?.(existing.data, existing);
    disposedChunksTotal++;
  }

  function evictOutside(centerCx: number, centerCz: number, radius: number): void {
    for (const [key, record] of chunks) {
      const dist = Math.max(Math.abs(record.cx - centerCx), Math.abs(record.cz - centerCz));
      if (dist > radius) {
        removeChunk(key);
      }
    }
  }

  function buildOne(cx: number, cz: number, lod: number, edgeMask: number): ChunkRecord<TChunk> {
    const key = chunkKey(cx, cz);
    if (chunks.has(key)) {
      removeChunk(key);
    }

    const worldMinX = cx * chunkSize;
    const worldMinZ = cz * chunkSize;
    const ctx: ChunkBuildContext = {
      key,
      cx,
      cz,
      lod,
      edgeMask,
      worldMinX,
      worldMinZ,
      worldCenterX: worldMinX + chunkSize * 0.5,
      worldCenterZ: worldMinZ + chunkSize * 0.5,
      chunkSize,
    };

    const data = opts.createChunk(ctx);
    const record: ChunkRecord<TChunk> = { key, cx, cz, lod, edgeMask, data };
    chunks.set(key, record);
    loadedChunksTotal++;
    return record;
  }

  function collectPending(
    centerCx: number,
    centerCz: number,
  ): Array<{ cx: number; cz: number; lod: number; edgeMask: number; distSq: number; dz: number; dx: number }> {
    const pending: Array<{
      cx: number;
      cz: number;
      lod: number;
      edgeMask: number;
      distSq: number;
      dz: number;
      dx: number;
    }> = [];

    for (let dz = -viewRadius; dz <= viewRadius; dz++) {
      for (let dx = -viewRadius; dx <= viewRadius; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const targetLod = computeLod(cx, cz, centerCx, centerCz);
        const targetEdgeMask = computeEdgeMask(cx, cz, centerCx, centerCz, targetLod);
        const existing = chunks.get(chunkKey(cx, cz));
        const needsBuild =
          !existing ||
          existing.lod !== targetLod ||
          (trackEdgeMask && existing.edgeMask !== targetEdgeMask);
        if (needsBuild) {
          pending.push({
            cx,
            cz,
            lod: targetLod,
            edgeMask: targetEdgeMask,
            distSq: dx * dx + dz * dz,
            dz,
            dx,
          });
        }
      }
    }

    pending.sort((a, b) => a.distSq - b.distSq || a.dz - b.dz || a.dx - b.dx);
    return pending;
  }

  function update(
    worldX: number,
    worldZ: number,
    dt = 0,
    elapsed = 0,
    maxBuildsOverride?: number,
  ): void {
    if (disposed) return;
    const centerCx = Math.floor(worldX / chunkSize);
    const centerCz = Math.floor(worldZ / chunkSize);
    lastCenterCx = centerCx;
    lastCenterCz = centerCz;

    evictOutside(centerCx, centerCz, unloadRadius);

    const pending = collectPending(centerCx, centerCz);
    const budget =
      maxBuildsOverride !== undefined
        ? Math.max(0, Math.round(maxBuildsOverride))
        : defaultBudget;
    const buildCount = Math.min(budget, pending.length);

    for (let i = 0; i < buildCount; i++) {
      const p = pending[i];
      buildOne(p.cx, p.cz, p.lod, p.edgeMask);
    }
    lastPendingBuilds = Math.max(0, pending.length - buildCount);

    if (opts.updateChunk) {
      for (const record of chunks.values()) {
        opts.updateChunk(record.data, dt, elapsed, record);
      }
    }
  }

  function streamAll(worldX: number, worldZ: number): void {
    if (disposed) return;
    const centerCx = Math.floor(worldX / chunkSize);
    const centerCz = Math.floor(worldZ / chunkSize);
    lastCenterCx = centerCx;
    lastCenterCz = centerCz;

    evictOutside(centerCx, centerCz, viewRadius);
    const pending = collectPending(centerCx, centerCz);
    for (const p of pending) {
      buildOne(p.cx, p.cz, p.lod, p.edgeMask);
    }
    lastPendingBuilds = 0;
  }

  function getChunk(cx: number, cz: number): ChunkRecord<TChunk> | undefined {
    return chunks.get(chunkKey(cx, cz));
  }

  function getActiveChunks(): ChunkRecord<TChunk>[] {
    return Array.from(chunks.values());
  }

  function getStats(): ChunkStreamerStats {
    return {
      activeChunks: chunks.size,
      pendingBuilds: lastPendingBuilds,
      loadedChunksTotal,
      disposedChunksTotal,
      centerChunk: [lastCenterCx, lastCenterCz],
    };
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const key of Array.from(chunks.keys())) {
      removeChunk(key);
    }
    lastPendingBuilds = 0;
  }

  return {
    chunkSize,
    viewRadius,
    update,
    streamAll,
    computeLod,
    computeEdgeMask,
    getChunk,
    getActiveChunks,
    getStats,
    dispose,
  };
}

// ============================================================================
// Part 2: Walk / Fly Explorer Controller
// ============================================================================

export type ExplorerMode = 'walk' | 'fly';

export interface ExplorerInputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  sprint: boolean;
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
  wading: boolean;
  terrainY: number;
}

export interface ExplorerStageLike {
  camera: THREE.PerspectiveCamera;
  renderer?: { domElement?: HTMLElement };
  onTick?: StageHandle['onTick'];
}

export interface ExplorerControllerOptions {
  /** Terrain elevation sampler `(x, z) => y` (default `() => 0`). */
  sampleHeight?: (x: number, z: number) => number;
  /** Optional analytical surface normal sampler (defaults to finite differences over `sampleHeight`). */
  sampleNormal?: (x: number, z: number, out?: THREE.Vector3) => THREE.Vector3;
  /** Water elevation in meters for wading floor & fly clearance (default `-Infinity`). */
  waterLevel?: number;
  /** Maximum wading depth below `waterLevel` in walk mode (default `0.55`). */
  wadingDepth?: number;
  /** Initial locomotion mode (default `'walk'`). */
  mode?: ExplorerMode;
  /** Initial eye position (defaults to grounded at `(0, 0)`). */
  position?: THREE.Vector3 | [number, number, number];
  /** Optional initial look-at target. */
  target?: THREE.Vector3 | [number, number, number];
  /** Eye height above ground in meters (default `1.72`). */
  eyeHeight?: number;
  /** Base walk speed in m/s (default `7.2`). */
  walkSpeed?: number;
  /** Sprint speed multiplier in walk mode (default `1.85`). */
  sprintMultiplier?: number;
  /** Base fly speed in m/s (default `18.0`). */
  flySpeed?: number;
  /** Sprint boost multiplier in fly mode (default `3.0`). */
  flyBoostMultiplier?: number;
  /** Gravity acceleration in m/s² (default `-22.0`). */
  gravity?: number;
  /** Jump launch velocity in m/s (default `7.8`). */
  jumpVelocity?: number;
  /** Minimum walkable surface normal Y before uphill blocking & slope sliding (default `0.58`). */
  maxSlopeNormalY?: number;
  /** Minimum clearance above terrain while flying (default `1.2`). */
  flyTerrainClearance?: number;
  /** Optional obstacle colliders slid around horizontally in walk/fly mode. */
  colliders?: THREE.Object3D[];
  /** Explorer collision cylinder radius in meters (default `0.45`). */
  colliderRadius?: number;
  /** Pointer look sensitivity in radians per pixel (default `0.0024`). */
  lookSensitivity?: number;
  /** Attach keyboard & pointer listeners automatically in browser environments (default `true`). */
  attachInput?: boolean;
  /** Allow click-to-requestPointerLock in addition to click-drag look (default `true`). */
  enablePointerLock?: boolean;
  /** Automatically subscribe to `stage.onTick` (default `false`; call `update(dt)` or set `true`). */
  autoTick?: boolean;
  /** Callback when switching between `'walk'` and `'fly'`. */
  onModeChange?: (mode: ExplorerMode) => void;
  /** Optional footstep cadence callback while walking on ground. */
  onStep?: (position: THREE.Vector3, wading: boolean) => void;
  /** Horizontal travel distance between `onStep` events in meters (default `2.1`). */
  stepDistance?: number;
}

export interface ExplorerControllerHandle {
  readonly state: ExplorerState;
  getMode(): ExplorerMode;
  setMode(mode: ExplorerMode): void;
  toggleMode(): ExplorerMode;
  /** Teleport to world `(x, z)` and optional eye `y` (defaults to grounded eye height at `(x, z)`). */
  teleport(
    x: number,
    z: number,
    y?: number,
    lookTarget?: THREE.Vector3 | [number, number, number],
  ): void;
  /** Programmatically set input flags/deltas (useful for tests, touch UI, or scripted traversal). */
  setInput(partial: Partial<ExplorerInputState>): void;
  resetVelocity(): void;
  /** Step physics & apply resulting eye pose to `stage.camera`. */
  update(dt: number, inputOverride?: Partial<ExplorerInputState>): ExplorerState;
  dispose(): void;
}

const MAX_PITCH = Math.PI * 0.48;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function createEmptyExplorerInput(): ExplorerInputState {
  return {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    sprint: false,
    yawDelta: 0,
    pitchDelta: 0,
  };
}

/**
 * Reusable Walk/Fly explorer controller with terrain grounding, gravity, steep-slope sliding,
 * shoreline wading, sprint, optional collider slide, and Node-safe DOM keyboard/pointer input.
 */
export function createExplorerController(
  stage: ExplorerStageLike,
  opts: ExplorerControllerOptions = {},
): ExplorerControllerHandle {
  const sampleHeight = opts.sampleHeight ?? (() => 0);
  const waterLevel = opts.waterLevel ?? -Infinity;
  const wadingDepth = Math.max(0, opts.wadingDepth ?? 0.55);
  const shorelineFloor = Number.isFinite(waterLevel) ? waterLevel - wadingDepth : -Infinity;
  const eyeHeight = Math.max(0.2, opts.eyeHeight ?? 1.72);
  const walkSpeed = Math.max(0.1, opts.walkSpeed ?? 7.2);
  const sprintMult = Math.max(1.0, opts.sprintMultiplier ?? 1.85);
  const flySpeed = Math.max(0.1, opts.flySpeed ?? 18.0);
  const flyBoostMult = Math.max(1.0, opts.flyBoostMultiplier ?? 3.0);
  const gravity = opts.gravity ?? -22.0;
  const jumpVelocity = Math.max(0, opts.jumpVelocity ?? 7.8);
  const maxSlopeNormalY = clamp(opts.maxSlopeNormalY ?? 0.58, 0.1, 0.99);
  const flyClearance = Math.max(0.1, opts.flyTerrainClearance ?? 1.2);
  const colliderRadius = Math.max(0.1, opts.colliderRadius ?? 0.45);
  const lookSensitivity = opts.lookSensitivity ?? 0.0024;
  const enablePointerLock = opts.enablePointerLock ?? true;
  const stepDistance = Math.max(0.2, opts.stepDistance ?? 2.1);

  const normalScratch = new THREE.Vector3();
  const colliderBox = new THREE.Box3();

  function evaluateNormal(x: number, z: number, out = normalScratch): THREE.Vector3 {
    if (opts.sampleNormal) {
      return opts.sampleNormal(x, z, out).normalize();
    }
    const eps = 0.25;
    const hL = sampleHeight(x - eps, z);
    const hR = sampleHeight(x + eps, z);
    const hD = sampleHeight(x, z - eps);
    const hU = sampleHeight(x, z + eps);
    const dhdx = (hR - hL) / (2 * eps);
    const dhdz = (hU - hD) / (2 * eps);
    return out.set(-dhdx, 1, -dhdz).normalize();
  }

  function floorEyeAt(x: number, z: number): { terrainY: number; floorEyeY: number; wading: boolean } {
    const terrainY = sampleHeight(x, z);
    const surfaceY = Math.max(terrainY, shorelineFloor);
    const wading = Number.isFinite(waterLevel) && terrainY < waterLevel;
    return { terrainY, floorEyeY: surfaceY + eyeHeight, wading };
  }

  function blockUphillAndSlide(
    vx: number,
    vz: number,
    normal: THREE.Vector3,
    dt: number,
  ): [number, number] {
    if (normal.y >= maxSlopeNormalY) return [vx, vz];
    const len = Math.hypot(normal.x, normal.z);
    if (len < 1e-5) return [vx, vz];

    const downX = normal.x / len;
    const downZ = normal.z / len;
    const uphillDot = vx * -downX + vz * -downZ;
    let outVx = vx;
    let outVz = vz;
    if (uphillDot > 0) {
      outVx += downX * uphillDot;
      outVz += downZ * uphillDot;
    }
    // Gentle gravity-assisted downhill slope slide
    const slideAccel = Math.abs(gravity) * (1 - normal.y) * 0.45 * dt;
    outVx += downX * slideAccel;
    outVz += downZ * slideAccel;
    return [outVx, outVz];
  }

  function resolveCollidersXZ(pos: THREE.Vector3): void {
    const colliders = opts.colliders;
    if (!colliders || colliders.length === 0) return;
    const feetY = pos.y - eyeHeight;
    const headY = pos.y + 0.18;

    for (const col of colliders) {
      if (!col.visible) continue;
      col.updateWorldMatrix(true, true);
      colliderBox.setFromObject(col);
      if (colliderBox.isEmpty()) continue;
      if (headY < colliderBox.min.y || feetY > colliderBox.max.y) continue;

      const closestX = clamp(pos.x, colliderBox.min.x, colliderBox.max.x);
      const closestZ = clamp(pos.z, colliderBox.min.z, colliderBox.max.z);
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < colliderRadius * colliderRadius) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = colliderRadius - dist;
          pos.x += (dx / dist) * push;
          pos.z += (dz / dist) * push;
        } else {
          // Inside AABB: push out along nearest horizontal face
          const dLeft = Math.abs(pos.x - colliderBox.min.x);
          const dRight = Math.abs(colliderBox.max.x - pos.x);
          const dBack = Math.abs(pos.z - colliderBox.min.z);
          const dFront = Math.abs(colliderBox.max.z - pos.z);
          const minD = Math.min(dLeft, dRight, dBack, dFront);
          if (minD === dLeft) pos.x = colliderBox.min.x - colliderRadius;
          else if (minD === dRight) pos.x = colliderBox.max.x + colliderRadius;
          else if (minD === dBack) pos.z = colliderBox.min.z - colliderRadius;
          else pos.z = colliderBox.max.z + colliderRadius;
        }
      }
    }
  }

  const initialMode: ExplorerMode = opts.mode ?? 'walk';
  const startPos = opts.position
    ? toVec3(opts.position)
    : new THREE.Vector3(0, floorEyeAt(0, 0).floorEyeY, 0);

  let initialYaw = 0;
  let initialPitch = 0;
  if (opts.target) {
    const tgt = toVec3(opts.target);
    const dx = tgt.x - startPos.x;
    const dy = tgt.y - startPos.y;
    const dz = tgt.z - startPos.z;
    const horiz = Math.hypot(dx, dz);
    initialYaw = Math.atan2(-dx, -dz);
    initialPitch = clamp(Math.atan2(dy, Math.max(horiz, 1e-5)), -MAX_PITCH, MAX_PITCH);
  }

  const initGround = floorEyeAt(startPos.x, startPos.z);
  const initGrounded = initialMode === 'walk' && startPos.y <= initGround.floorEyeY + 0.15;
  if (initialMode === 'walk' && startPos.y < initGround.floorEyeY) {
    startPos.y = initGround.floorEyeY;
  }

  const state: ExplorerState = {
    mode: initialMode,
    position: startPos,
    velocity: new THREE.Vector3(0, 0, 0),
    yaw: initialYaw,
    pitch: initialPitch,
    grounded: initGrounded,
    wading: initGround.wading,
    terrainY: initGround.terrainY,
  };

  let disposed = false;
  let stepAccum = 0;
  const programmaticInput = createEmptyExplorerInput();
  const pressedKeys = new Set<string>();
  let isDragging = false;
  let dragDistance = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let pendingYawDelta = 0;
  let pendingPitchDelta = 0;

  function applyToCamera(): void {
    stage.camera.position.copy(state.position);
    stage.camera.rotation.order = 'YXZ';
    stage.camera.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
    stage.camera.updateMatrixWorld();
  }

  function setMode(mode: ExplorerMode): void {
    if (state.mode === mode) return;
    state.mode = mode;
    if (mode === 'walk') {
      const g = floorEyeAt(state.position.x, state.position.z);
      state.terrainY = g.terrainY;
      state.wading = g.wading;
      state.grounded = state.position.y <= g.floorEyeY + 0.25;
      if (state.grounded) {
        state.position.y = g.floorEyeY;
        state.velocity.y = 0;
      }
    } else {
      state.grounded = false;
    }
    opts.onModeChange?.(mode);
  }

  function toggleMode(): ExplorerMode {
    const next: ExplorerMode = state.mode === 'walk' ? 'fly' : 'walk';
    setMode(next);
    return next;
  }

  function resetVelocity(): void {
    state.velocity.set(0, 0, 0);
  }

  function teleport(
    x: number,
    z: number,
    y?: number,
    lookTarget?: THREE.Vector3 | [number, number, number],
  ): void {
    const g = floorEyeAt(x, z);
    const resolvedY =
      y !== undefined && Number.isFinite(y)
        ? y
        : state.mode === 'walk'
          ? g.floorEyeY
          : Math.max(g.terrainY + flyClearance, Number.isFinite(waterLevel) ? waterLevel + 1.0 : g.terrainY + flyClearance);

    state.position.set(x, resolvedY, z);
    state.terrainY = g.terrainY;
    state.wading = g.wading;
    resetVelocity();

    if (lookTarget) {
      const tgt = toVec3(lookTarget);
      const dx = tgt.x - state.position.x;
      const dy = tgt.y - state.position.y;
      const dz = tgt.z - state.position.z;
      const horiz = Math.hypot(dx, dz);
      state.yaw = Math.atan2(-dx, -dz);
      state.pitch = clamp(Math.atan2(dy, Math.max(horiz, 1e-5)), -MAX_PITCH, MAX_PITCH);
    }

    if (state.mode === 'walk') {
      state.grounded = state.position.y <= g.floorEyeY + 0.3;
      if (state.position.y < g.floorEyeY) {
        state.position.y = g.floorEyeY;
      }
    } else {
      state.grounded = false;
    }

    applyToCamera();
  }

  function setInput(partial: Partial<ExplorerInputState>): void {
    if (partial.forward !== undefined) programmaticInput.forward = partial.forward;
    if (partial.backward !== undefined) programmaticInput.backward = partial.backward;
    if (partial.left !== undefined) programmaticInput.left = partial.left;
    if (partial.right !== undefined) programmaticInput.right = partial.right;
    if (partial.up !== undefined) programmaticInput.up = partial.up;
    if (partial.down !== undefined) programmaticInput.down = partial.down;
    if (partial.jump !== undefined) programmaticInput.jump = partial.jump;
    if (partial.sprint !== undefined) programmaticInput.sprint = partial.sprint;
    if (partial.yawDelta !== undefined) programmaticInput.yawDelta += partial.yawDelta;
    if (partial.pitchDelta !== undefined) programmaticInput.pitchDelta += partial.pitchDelta;
  }

  // Node-safe DOM keyboard & pointer listeners
  const domElement =
    typeof window !== 'undefined' &&
    stage.renderer?.domElement &&
    typeof stage.renderer.domElement.addEventListener === 'function'
      ? stage.renderer.domElement
      : null;

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!target || typeof HTMLElement === 'undefined') return false;
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (disposed || isEditableTarget(e.target)) return;
    if (e.code === 'KeyF' && !e.repeat) {
      toggleMode();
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
    pressedKeys.add(e.code);
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    pressedKeys.delete(e.code);
  };

  const onBlur = (): void => {
    pressedKeys.clear();
    isDragging = false;
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (disposed || e.button !== 0) return;
    isDragging = true;
    dragDistance = 0;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (disposed) return;
    if (domElement && typeof document !== 'undefined' && document.pointerLockElement === domElement) {
      pendingYawDelta -= e.movementX * lookSensitivity;
      pendingPitchDelta -= e.movementY * lookSensitivity;
      return;
    }
    if (!isDragging) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    dragDistance += Math.hypot(dx, dy);
    pendingYawDelta -= dx * lookSensitivity;
    pendingPitchDelta -= dy * lookSensitivity;
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (!isDragging) return;
    isDragging = false;
    if (
      !disposed &&
      enablePointerLock &&
      domElement &&
      e.button === 0 &&
      dragDistance < 4 &&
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
        // PointerLock may be blocked in iframes/headless; click-drag look remains active.
      }
    }
  };

  let domListenersAttached = false;
  if (opts.attachInput !== false && typeof window !== 'undefined') {
    domListenersAttached = true;
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    if (domElement) {
      domElement.addEventListener('pointerdown', onPointerDown);
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  }

  function update(rawDt: number, inputOverride?: Partial<ExplorerInputState>): ExplorerState {
    if (disposed) return state;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0, 0, 0.1);

    const input: ExplorerInputState = {
      forward:
        inputOverride?.forward ??
        (programmaticInput.forward || pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp')),
      backward:
        inputOverride?.backward ??
        (programmaticInput.backward || pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown')),
      left:
        inputOverride?.left ??
        (programmaticInput.left || pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft')),
      right:
        inputOverride?.right ??
        (programmaticInput.right || pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight')),
      up: inputOverride?.up ?? (programmaticInput.up || pressedKeys.has('Space')),
      down:
        inputOverride?.down ??
        (programmaticInput.down ||
          pressedKeys.has('KeyC') ||
          pressedKeys.has('ControlLeft') ||
          pressedKeys.has('ControlRight')),
      jump: inputOverride?.jump ?? (programmaticInput.jump || pressedKeys.has('Space')),
      sprint:
        inputOverride?.sprint ??
        (programmaticInput.sprint ||
          pressedKeys.has('ShiftLeft') ||
          pressedKeys.has('ShiftRight')),
      yawDelta: (inputOverride?.yawDelta ?? 0) + programmaticInput.yawDelta + pendingYawDelta,
      pitchDelta:
        (inputOverride?.pitchDelta ?? 0) + programmaticInput.pitchDelta + pendingPitchDelta,
    };

    programmaticInput.yawDelta = 0;
    programmaticInput.pitchDelta = 0;
    pendingYawDelta = 0;
    pendingPitchDelta = 0;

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

    const prevX = state.position.x;
    const prevZ = state.position.z;

    if (state.mode === 'walk') {
      let dirX = fwdX * moveF + rightX * moveR;
      let dirZ = fwdZ * moveF + rightZ * moveR;
      const dirLen = Math.hypot(dirX, dirZ);
      if (dirLen > 1e-5) {
        dirX /= dirLen;
        dirZ /= dirLen;
      }

      const speed = walkSpeed * (input.sprint ? sprintMult : 1.0);
      const targetVx = dirX * speed;
      const targetVz = dirZ * speed;

      const dampXZ = 1 - Math.exp(-14 * dt);
      let vx = state.velocity.x + (targetVx - state.velocity.x) * dampXZ;
      let vz = state.velocity.z + (targetVz - state.velocity.z) * dampXZ;

      const currGroundY = sampleHeight(state.position.x, state.position.z);
      const currNormal = evaluateNormal(state.position.x, state.position.z);
      [vx, vz] = blockUphillAndSlide(vx, vz, currNormal, dt);

      if (dt > 0) {
        const candX = state.position.x + vx * dt;
        const candZ = state.position.z + vz * dt;
        const candGroundY = sampleHeight(candX, candZ);
        const candNormal = evaluateNormal(candX, candZ);

        if (candNormal.y < maxSlopeNormalY && candGroundY > currGroundY + 0.02) {
          [vx, vz] = blockUphillAndSlide(vx, vz, candNormal, dt);
          const recheckX = state.position.x + vx * dt;
          const recheckZ = state.position.z + vz * dt;
          const recheckY = sampleHeight(recheckX, recheckZ);
          const recheckN = evaluateNormal(recheckX, recheckZ);
          if (recheckN.y < maxSlopeNormalY && recheckY > currGroundY + 0.08) {
            vx = 0;
            vz = 0;
          }
        }

        state.position.x += vx * dt;
        state.position.z += vz * dt;
        resolveCollidersXZ(state.position);
      }

      state.velocity.x = vx;
      state.velocity.z = vz;

      const nextGround = floorEyeAt(state.position.x, state.position.z);
      const targetEyeY = nextGround.floorEyeY;

      if (state.grounded && (input.jump || input.up)) {
        state.velocity.y = jumpVelocity;
        state.grounded = false;
      }

      if (!state.grounded) {
        state.velocity.y += gravity * dt;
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

      state.terrainY = nextGround.terrainY;
      state.wading = nextGround.wading;

      if (opts.onStep && state.grounded) {
        const moved = Math.hypot(state.position.x - prevX, state.position.z - prevZ);
        if (moved > 1e-4) {
          stepAccum += moved;
          if (stepAccum >= stepDistance) {
            stepAccum %= stepDistance;
            opts.onStep(state.position, state.wading);
          }
        }
      }
    } else {
      // Fly mode: 3D free flight with inertia damping & soft terrain/water floor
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

      const speed = flySpeed * (input.sprint ? flyBoostMult : 1.0);
      const dampFly = 1 - Math.exp(-10 * dt);
      state.velocity.x += (wishX * speed - state.velocity.x) * dampFly;
      state.velocity.y += (wishY * speed - state.velocity.y) * dampFly;
      state.velocity.z += (wishZ * speed - state.velocity.z) * dampFly;

      state.position.addScaledVector(state.velocity, dt);
      resolveCollidersXZ(state.position);

      const terrainY = sampleHeight(state.position.x, state.position.z);
      const minWaterY = Number.isFinite(waterLevel) ? waterLevel + 0.5 : -Infinity;
      const minFlyY = Math.max(terrainY + flyClearance, minWaterY);
      if (state.position.y < minFlyY) {
        state.position.y = minFlyY;
        if (state.velocity.y < 0) state.velocity.y = 0;
      }

      state.grounded = false;
      state.terrainY = terrainY;
      state.wading = false;
    }

    applyToCamera();
    return state;
  }

  applyToCamera();

  let unsubTick: (() => void) | null = null;
  if (opts.autoTick === true && typeof stage.onTick === 'function') {
    unsubTick = stage.onTick((dt) => {
      update(dt);
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (unsubTick) {
      unsubTick();
      unsubTick = null;
    }
    if (domListenersAttached && typeof window !== 'undefined') {
      domListenersAttached = false;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      if (domElement) {
        domElement.removeEventListener('pointerdown', onPointerDown);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    }
    pressedKeys.clear();
  }

  return {
    state,
    getMode: () => state.mode,
    setMode,
    toggleMode,
    teleport,
    setInput,
    resetVelocity,
    update,
    dispose,
  };
}

// ---------------------------------------------------------------------------
// Auto-LOD Vertex-Clustering Simplifier & Spatial Instanced Chunk Culler
// ---------------------------------------------------------------------------

/**
 * Deterministic, zero-dependency vertex-clustering geometry simplifier.
 * Quantizes vertices into a uniform 3D cell grid of `gridResolution` cells per bounding-box
 * axis, averages vertex positions/normals/UVs per cell, and discards degenerate triangles.
 */
export function simplifyGeometryVertexCluster(
  source: THREE.BufferGeometry,
  gridResolution = 16,
): THREE.BufferGeometry {
  const res = Math.max(2, Math.min(128, Math.round(gridResolution)));
  const geo = source.index ? source.toNonIndexed() : source.clone();
  const posAttr = geo.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return geo;

  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const invX = size.x > 1e-6 ? res / size.x : 0;
  const invY = size.y > 1e-6 ? res / size.y : 0;
  const invZ = size.z > 1e-6 ? res / size.z : 0;

  const normAttr = geo.getAttribute('normal');
  const uvAttr = geo.getAttribute('uv');

  interface CellAcc {
    id: number;
    count: number;
    px: number;
    py: number;
    pz: number;
    nx: number;
    ny: number;
    nz: number;
    u: number;
    v: number;
  }

  const cells = new Map<string, CellAcc>();
  const vertToCell = new Int32Array(posAttr.count);
  let nextId = 0;

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const cx = Math.min(res, Math.max(0, Math.floor((x - bb.min.x) * invX)));
    const cy = Math.min(res, Math.max(0, Math.floor((y - bb.min.y) * invY)));
    const cz = Math.min(res, Math.max(0, Math.floor((z - bb.min.z) * invZ)));
    const key = `${cx},${cy},${cz}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { id: nextId++, count: 0, px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 0, u: 0, v: 0 };
      cells.set(key, cell);
    }
    cell.count += 1;
    cell.px += x;
    cell.py += y;
    cell.pz += z;
    if (normAttr) {
      cell.nx += normAttr.getX(i);
      cell.ny += normAttr.getY(i);
      cell.nz += normAttr.getZ(i);
    }
    if (uvAttr) {
      cell.u += uvAttr.getX(i);
      cell.v += uvAttr.getY(i);
    }
    vertToCell[i] = cell.id;
  }

  const uniqueCount = cells.size;
  const outPos = new Float32Array(uniqueCount * 3);
  const outNorm = new Float32Array(uniqueCount * 3);
  const outUv = uvAttr ? new Float32Array(uniqueCount * 2) : null;

  for (const cell of cells.values()) {
    const inv = 1 / Math.max(cell.count, 1);
    const i3 = cell.id * 3;
    outPos[i3] = cell.px * inv;
    outPos[i3 + 1] = cell.py * inv;
    outPos[i3 + 2] = cell.pz * inv;
    const nl = Math.hypot(cell.nx, cell.ny, cell.nz);
    if (nl > 1e-6) {
      outNorm[i3] = cell.nx / nl;
      outNorm[i3 + 1] = cell.ny / nl;
      outNorm[i3 + 2] = cell.nz / nl;
    } else {
      outNorm[i3 + 1] = 1;
    }
    if (outUv) {
      outUv[cell.id * 2] = cell.u * inv;
      outUv[cell.id * 2 + 1] = cell.v * inv;
    }
  }

  const srcGroups =
    source.groups.length > 0
      ? source.groups
      : [{ start: 0, count: posAttr.count, materialIndex: 0 }];
  const hasMultipleGroups = source.groups.length > 0;

  // Map each triangle (by its starting non-indexed vertex) to its materialIndex
  const groupBuckets = new Map<number, number[]>();
  const groupOrder: number[] = [];
  for (const grp of srcGroups) {
    const matIdx = grp.materialIndex ?? 0;
    let list = groupBuckets.get(matIdx);
    if (!list) {
      list = [];
      groupBuckets.set(matIdx, list);
      groupOrder.push(matIdx);
    }
    const start = Math.max(0, grp.start);
    const end = Math.min(posAttr.count, grp.count === Infinity ? posAttr.count : start + grp.count);
    for (let i = start; i + 2 < end; i += 3) {
      const a = vertToCell[i];
      const b = vertToCell[i + 1];
      const c = vertToCell[i + 2];
      if (a !== b && b !== c && a !== c) {
        list.push(a, b, c);
      }
    }
  }

  const indices: number[] = [];
  const outGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
  for (const matIdx of groupOrder) {
    const list = groupBuckets.get(matIdx)!;
    if (list.length === 0) continue;
    const start = indices.length;
    for (let k = 0; k < list.length; k++) {
      indices.push(list[k]);
    }
    outGroups.push({ start, count: list.length, materialIndex: matIdx });
  }

  geo.dispose();
  const simplified = new THREE.BufferGeometry();
  simplified.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  simplified.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  if (outUv) simplified.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  simplified.setIndex(indices);
  if (hasMultipleGroups) {
    for (const g of outGroups) {
      simplified.addGroup(g.start, g.count, g.materialIndex);
    }
  }
  if (!normAttr) simplified.computeVertexNormals();
  simplified.computeBoundingBox();
  simplified.computeBoundingSphere();
  return simplified;
}

export interface AutoLodLevelSpec {
  /** Camera distance threshold in meters at which this LOD level activates. */
  distance: number;
  /** Vertex-clustering grid resolution (omit or pass `0` for full-detail original geometry). */
  gridResolution?: number;
}

export interface AutoLodOptions {
  levels?: AutoLodLevelSpec[];
  name?: string;
}

export interface AutoLodHandle {
  lod: THREE.LOD;
  triangleCounts: number[];
  dispose(): void;
}

function countTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

/**
 * Generates a multi-level `THREE.LOD` chain automatically from any source `THREE.Mesh`
 * using deterministic vertex clustering for distant levels.
 */
export function createAutoLod(source: THREE.Mesh, opts?: AutoLodOptions): AutoLodHandle {
  const levels = opts?.levels ?? [
    { distance: 0, gridResolution: 0 },
    { distance: 18, gridResolution: 14 },
    { distance: 48, gridResolution: 6 },
  ];
  const lod = new THREE.LOD();
  lod.name = opts?.name ?? `${source.name || 'mesh'}_lod`;
  lod.position.copy(source.position);
  lod.rotation.copy(source.rotation);
  lod.scale.copy(source.scale);

  const ownedGeos: THREE.BufferGeometry[] = [];
  const triangleCounts: number[] = [];

  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i];
    const geo =
      lvl.gridResolution && lvl.gridResolution > 0
        ? simplifyGeometryVertexCluster(source.geometry, lvl.gridResolution)
        : source.geometry;
    if (geo !== source.geometry) ownedGeos.push(geo);

    const mesh = new THREE.Mesh(geo, source.material);
    mesh.name = `${lod.name}_L${i}`;
    mesh.castShadow = i === 0 ? source.castShadow : false;
    mesh.receiveShadow = source.receiveShadow;
    lod.addLevel(mesh, Math.max(0, lvl.distance));
    triangleCounts.push(countTriangles(geo));
  }

  return {
    lod,
    triangleCounts,
    dispose() {
      for (const g of ownedGeos) g.dispose();
    },
  };
}

export interface InstancedChunkCullerOptions {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** World-space transform matrix for every instance (scales smoothly to 50k–100k+ props). */
  matrices: THREE.Matrix4[];
  /** Optional per-instance colors matching `matrices.length`. */
  colors?: THREE.Color[];
  /** Spatial XZ chunk cell size in meters (default `32`). */
  chunkSize?: number;
  /** Maximum draw distance from camera before a chunk is culled (default `180`). */
  maxDistance?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  name?: string;
}

export interface InstancedChunkCullerHandle {
  group: THREE.Group;
  readonly chunkCount: number;
  readonly totalInstances: number;
  /** Updates per-chunk frustum and distance visibility against `camera`; returns visible chunk count. */
  update(camera: THREE.Camera): number;
  dispose(): void;
}

/**
 * Partitions massive prop/foliage instance arrays into spatial XZ `THREE.InstancedMesh` chunks
 * with tight bounding spheres and per-chunk frustum + distance culling for sustained 60 FPS.
 */
export function createInstancedChunkCuller(
  opts: InstancedChunkCullerOptions,
): InstancedChunkCullerHandle {
  const chunkSize = Math.max(4, opts.chunkSize ?? 32);
  const maxDist = Math.max(10, opts.maxDistance ?? 180);
  const group = new THREE.Group();
  group.name = opts.name ?? 'stageblock_instanced_chunks';

  interface ChunkBucket {
    matrices: THREE.Matrix4[];
    colors: THREE.Color[];
  }
  const buckets = new Map<string, ChunkBucket>();
  const posTmp = new THREE.Vector3();

  for (let i = 0; i < opts.matrices.length; i++) {
    const m = opts.matrices[i];
    posTmp.setFromMatrixPosition(m);
    const cx = Math.floor(posTmp.x / chunkSize);
    const cz = Math.floor(posTmp.z / chunkSize);
    const key = `${cx},${cz}`;
    let b = buckets.get(key);
    if (!b) {
      b = { matrices: [], colors: [] };
      buckets.set(key, b);
    }
    b.matrices.push(m);
    if (opts.colors?.[i]) b.colors.push(opts.colors[i]);
  }

  const chunks: Array<{ mesh: THREE.InstancedMesh; sphere: THREE.Sphere }> = [];
  if (!opts.geometry.boundingBox) opts.geometry.computeBoundingBox();
  const geomBox = opts.geometry.boundingBox
    ? opts.geometry.boundingBox.clone()
    : new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
  const instBox = new THREE.Box3();

  for (const [key, bucket] of buckets) {
    const inst = new THREE.InstancedMesh(opts.geometry, opts.material, bucket.matrices.length);
    inst.name = `${group.name}_${key}`;
    inst.castShadow = Boolean(opts.castShadow);
    inst.receiveShadow = opts.receiveShadow !== false;
    inst.frustumCulled = false; // Managed explicitly per chunk

    const box = new THREE.Box3();
    for (let i = 0; i < bucket.matrices.length; i++) {
      inst.setMatrixAt(i, bucket.matrices[i]);
      instBox.copy(geomBox).applyMatrix4(bucket.matrices[i]);
      box.union(instBox);
      if (bucket.colors[i]) {
        inst.setColorAt(i, bucket.colors[i]);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    inst.boundingSphere = sphere;
    group.add(inst);
    chunks.push({ mesh: inst, sphere });
  }

  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const camWorldPos = new THREE.Vector3();

  const update = (camera: THREE.Camera): number => {
    camera.updateMatrixWorld();
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);
    camera.getWorldPosition(camWorldPos);

    let visibleChunks = 0;
    for (const chunk of chunks) {
      const dist = chunk.sphere.center.distanceTo(camWorldPos) - chunk.sphere.radius;
      const visible = dist <= maxDist && frustum.intersectsSphere(chunk.sphere);
      chunk.mesh.visible = visible;
      if (visible) visibleChunks += 1;
    }
    return visibleChunks;
  };

  return {
    group,
    get chunkCount() {
      return chunks.length;
    },
    get totalInstances() {
      return opts.matrices.length;
    },
    update,
    dispose() {
      for (const c of chunks) {
        group.remove(c.mesh);
        c.mesh.dispose();
      }
      chunks.length = 0;
    },
  };
}

