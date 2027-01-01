import * as THREE from 'three';
import type { LutPreset, OpticalPassOptions, StageHandle, StageStats } from './stage';

export type LensMode =
  | 'sheet'
  | 'clay'
  | 'ortho'
  | 'bounds'
  | 'hud'
  | 'compare'
  | 'studio'
  | 'depth'
  | 'normals'
  | 'albedo'
  | 'roughness';

// Frozen @stageblock/layout contract (kept structurally identical with zero hard runtime dependency)
type PlacementRelation =
  | { kind: 'groundedOn'; targetName: string; sink?: number }
  | { kind: 'alignedTo'; targetName: string; side: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' }
  | { kind: 'spannedBetween'; targetA: string; targetB: string }
  | { kind: 'embeddedIn'; targetName: string; depth: number }
  | { kind: 'manual' };

interface StageblockMeta {
  role?: 'hero' | 'support' | 'prop' | 'foliage' | 'terrain' | 'water' | 'collider' | 'atmosphere';
  relation?: PlacementRelation;
  allowFloat?: boolean;
  allowOverlap?: boolean;
  boundsShape?: 'box' | 'cylinder';
  excludeFromGtao?: boolean;
  anchors?: Record<string, [number, number, number]>;
}

/** Lightweight structural handle compatible with `PhysicalSkyHandle` or custom sky rigs. */
export interface DirectorLensSkyRef {
  getTime?(): number;
  setTime?(t: number): void;
  setClouds?(c: Record<string, unknown>): void;
}

export interface DirectorLensOptions {
  heroRoot?: THREE.Object3D;
  defaultMode?: LensMode | null;
  /** Optional reference/concept image URL displayed on the right half when `?lens=compare` is active (also configurable via `?ref=<url>`). */
  referenceImageUrl?: string;
  /** Slice roof and near enclosing walls during TOP/FRONT/SIDE ortho panels using global renderer.clippingPlanes. Also activatable via ?section=1 or ?section=true. */
  interiorSection?: boolean;
  /** Performance budget warning threshold for per-frame draw calls (default: 600). */
  maxDrawCalls?: number;
  /** Performance budget warning threshold for per-frame render passes (default: 12). */
  maxPasses?: number;
  /** Performance budget warning threshold for WebGL2 GPU frame time in ms (default: 14.0). */
  maxGpuMs?: number;
  /** Performance budget warning threshold for steady-state average FPS (default: 55). */
  minAvgFps?: number;
  /** Framing audit mode: `'object'` checks all 8 hero corners; `'architectural'` allows intentional foreground/base cropping (default `'object'`). */
  framingMode?: 'object' | 'architectural';
  /** Optional physical sky handle so `patch({ sky })` and `?lens=studio` can scrub time-of-day and clouds live. */
  sky?: DirectorLensSkyRef;
}

export interface BoxSummary {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export interface SceneBoundsSummary {
  hero: BoxSummary;
  content: BoxSummary;
  camera: {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
}

export interface FloatingIssue {
  name: string;
  gapMeters: number;
  position: [number, number, number];
  supportName: string | null;
}

export interface OverlapIssue {
  a: string;
  b: string;
  depthMeters: number;
}

export interface ExposureAudit {
  p5: number;
  p50: number;
  p95: number;
  clippedWhitePct: number;
  crushedBlackPct: number;
}

export interface FramingAudit {
  visibleCornerRatio: number;
  viewportCoveragePct: number;
  clippedEdges: string[];
}

export interface AuditReport {
  pass: boolean;
  mode: LensMode | null;
  exposure: ExposureAudit;
  floating: FloatingIssue[];
  overlaps: OverlapIssue[];
  framing: FramingAudit;
  perf: StageStats & { budgetWarnings: string[] };
  warnings: string[];
}

export interface SceneGraphNode {
  name: string;
  uuid: string;
  type: string;
  role: StageblockMeta['role'] | null;
  visible: boolean;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  bounds: BoxSummary;
  meshCount: number;
  materials: string[];
}

export interface SceneGraphLightSummary {
  name: string;
  type: string;
  color: string;
  intensity: number;
  visible: boolean;
  position: [number, number, number];
}

export interface SceneGraphMaterialSummary {
  name: string;
  uuid: string;
  type: string;
  color: string | null;
  roughness: number | null;
  metalness: number | null;
  emissive: string | null;
  emissiveIntensity: number | null;
  hasMap: boolean;
  hasNormalMap: boolean;
  hasRoughnessMap: boolean;
  hasShaderHooks: boolean;
}

export interface SceneGraphSummary {
  entities: SceneGraphNode[];
  lights: SceneGraphLightSummary[];
  camera: {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
    near: number;
    far: number;
  };
  stage?: {
    exposure: number;
  };
  stats: StageStats;
  materials: SceneGraphMaterialSummary[];
}

export interface StageblockStagePatch {
  exposure?: number;
  bloomStrength?: number;
  bloomThreshold?: number;
  lut?: LutPreset | null;
  lutIntensity?: number;
  optical?: Partial<OpticalPassOptions>;
}

export interface StageblockSkyPatch {
  time?: number;
  cloudCoverage?: number;
}

export interface StageblockCameraPatch {
  position?: [number, number, number];
  target?: [number, number, number];
  fov?: number;
}

export interface StageblockEntityPatch {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  visible?: boolean;
}

export interface StageblockMaterialPatch {
  color?: string | number;
  roughness?: number;
  metalness?: number;
  emissive?: string | number;
  emissiveIntensity?: number;
}

export interface StageblockLivePatch {
  stage?: StageblockStagePatch;
  sky?: StageblockSkyPatch;
  camera?: StageblockCameraPatch;
  entities?: Record<string, StageblockEntityPatch>;
  materials?: Record<string, StageblockMaterialPatch>;
}

export interface PatchApplyResult {
  applied: string[];
  warnings: string[];
}

export interface PickHitResult {
  name: string;
  role: StageblockMeta['role'] | null;
  point: [number, number, number];
  normal: [number, number, number];
  distance: number;
  materialName: string;
}

export interface BlueprintSpec {
  subject: string;
  realWorldDimensionsMeters?: Record<string, number>;
  tolerancePct?: number;
  componentCounts?: Record<string, number>;
  symmetry?:
    | string
    | boolean
    | {
        axis?: 'x' | 'z' | 'xz' | 'radial';
        maxOffsetRatio?: number;
      };
  requiredMaterials?: string[];
  /** Alias matching `.stageblock/blueprint.json` files authored per `SKILL.md`. */
  materials?: string[];
  doNotHallucinate?: string[];
}

export interface BlueprintCheckResult {
  id: string;
  pass: boolean;
  expected: string;
  actual: string;
  message: string;
}

export interface BlueprintValidationReport {
  pass: boolean;
  subject: string;
  checks: BlueprintCheckResult[];
  summary: string;
}

export interface OrientedBox {
  center: THREE.Vector3;
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  halfExtents: [number, number, number];
  rotated: boolean;
}

export interface StageblockGlobalAPI {
  audit: () => AuditReport;
  setLens: (mode: LensMode | null) => void;
  getStats: () => StageStats;
  setView?: (
    pos: [number, number, number],
    target: [number, number, number],
    opts?: { fov?: number },
  ) => void;
  resetView?: () => void;
  getSceneBounds?: () => SceneBoundsSummary;
  renderFrame?: (timeSec: number) => void;
  setTimeScale?: (scale: number) => void;
  // v3.0 live bridge methods
  getSceneGraph?: () => SceneGraphSummary;
  patch?: (delta: StageblockLivePatch) => PatchApplyResult;
  pick?: (normX: number, normY: number) => PickHitResult | null;
  focusEntity?: (name: string, opts?: { margin?: number }) => CameraPose | null;
  findSafeCamera?: (
    desiredPos: [number, number, number],
    target: [number, number, number],
    clearance?: number,
  ) => [number, number, number];
  validateBlueprint?: (blueprint: BlueprintSpec) => BlueprintValidationReport;
}

export interface DirectorLensHandle {
  getMode(): LensMode | null;
  setLens(mode: LensMode | null): void;
  audit(): AuditReport;
  getSceneGraph(): SceneGraphSummary;
  patch(delta: StageblockLivePatch): PatchApplyResult;
  pick(normX: number, normY: number): PickHitResult | null;
  focusEntity(name: string, opts?: { margin?: number }): CameraPose | null;
  findSafeCamera(
    desiredPos: [number, number, number],
    target: [number, number, number],
    clearance?: number,
  ): [number, number, number];
  validateBlueprint(blueprint: BlueprintSpec): BlueprintValidationReport;
  dispose(): void;
}

declare global {
  interface Window {
    __stageblock?: StageblockGlobalAPI;
  }
}

interface PanelRect {
  label: string;
  /** WebGL viewport X (CSS px from left) */
  x: number;
  /** WebGL viewport Y (CSS px from bottom) */
  y: number;
  /** Width in CSS px */
  w: number;
  /** Height in CSS px */
  h: number;
}

interface AuditedEntity {
  object: THREE.Object3D;
  name: string;
  meta?: StageblockMeta;
  box: THREE.Box3;
  meshes: THREE.Mesh[];
}

interface CollisionPrimitive {
  box: THREE.Box3;
  obb: OrientedBox | null;
}

type DiagnosticMode = 'depth' | 'normals' | 'albedo' | 'roughness';

const VALID_MODES = new Set<LensMode>([
  'sheet',
  'clay',
  'ortho',
  'bounds',
  'hud',
  'compare',
  'studio',
  'depth',
  'normals',
  'albedo',
  'roughness',
]);
const LUT_PRESETS: readonly LutPreset[] = [
  'neutral',
  'kodak-warm',
  'cinema-teal-orange',
  'fuji-vivid',
  'noir-matte',
  'pastel-pixar',
] as const;
const HUD_HEIGHT = 28;
const AUDIT_W = 160;
const AUDIT_H = 90;
const SKY_RADIUS_THRESHOLD = 120;
const FLOATING_GAP_THRESHOLD = 0.02;
const OVERLAP_DEPTH_THRESHOLD = 0.03;
// Shared performance budget defaults matching stage.ts (kept local so lens.ts works standalone)
const DEFAULT_MAX_DRAW_CALLS = 600;
const DEFAULT_MAX_PASSES = 12;
const DEFAULT_MAX_GPU_MS = 14.0;
const DEFAULT_MIN_AVG_FPS = 55;

const ROLE_COLORS: Record<string, number> = {
  hero: 0x38bdf8,
  support: 0x4ade80,
  prop: 0xfacc15,
  foliage: 0xa3e635,
  terrain: 0x94a3b8,
  water: 0x60a5fa,
  collider: 0xf87171,
  atmosphere: 0xc084fc,
};

function parseQueryLensMode(): LensMode | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const raw = new URLSearchParams(window.location.search).get('lens');
  if (raw && VALID_MODES.has(raw as LensMode)) {
    return raw as LensMode;
  }
  return null;
}

function parseQueryInteriorSection(): boolean | undefined {
  if (typeof window === 'undefined' || !window.location) return undefined;
  const raw = new URLSearchParams(window.location.search).get('section');
  if (raw === null) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  return undefined;
}

function parseQueryRefUrl(): string | undefined {
  if (typeof window === 'undefined' || !window.location) return undefined;
  const raw = new URLSearchParams(window.location.search).get('ref');
  return raw && raw.trim().length > 0 ? raw.trim() : undefined;
}

function summarizeBox(box: THREE.Box3): BoxSummary {
  const c = new THREE.Vector3();
  const s = new THREE.Vector3();
  if (box.isEmpty()) {
    return { min: [-5, 0, -5], max: [5, 5, 5], center: [0, 2.5, 0], size: [10, 5, 10] };
  }
  box.getCenter(c);
  box.getSize(s);
  return {
    min: [roundNum(box.min.x, 3), roundNum(box.min.y, 3), roundNum(box.min.z, 3)],
    max: [roundNum(box.max.x, 3), roundNum(box.max.y, 3), roundNum(box.max.z, 3)],
    center: [roundNum(c.x, 3), roundNum(c.y, 3), roundNum(c.z, 3)],
    size: [roundNum(s.x, 3), roundNum(s.y, 3), roundNum(s.z, 3)],
  };
}

function getOwnMeta(obj: THREE.Object3D): StageblockMeta | undefined {
  const ud = obj.userData as { stageblock?: StageblockMeta } | undefined;
  return ud?.stageblock;
}

function getEffectiveMeta(obj: THREE.Object3D): StageblockMeta | undefined {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const meta = getOwnMeta(cur);
    if (meta) return meta;
    cur = cur.parent;
  }
  return undefined;
}

function isHelperObject(obj: THREE.Object3D): boolean {
  if ((obj.userData as { __stageblockHelper?: boolean } | undefined)?.__stageblockHelper) {
    return true;
  }
  if (
    obj instanceof THREE.Box3Helper ||
    obj instanceof THREE.BoxHelper ||
    obj instanceof THREE.GridHelper ||
    obj instanceof THREE.AxesHelper ||
    obj instanceof THREE.CameraHelper ||
    obj instanceof THREE.DirectionalLightHelper ||
    obj instanceof THREE.HemisphereLightHelper ||
    obj instanceof THREE.PointLightHelper ||
    obj instanceof THREE.SpotLightHelper ||
    obj instanceof THREE.PolarGridHelper ||
    obj instanceof THREE.SkeletonHelper
  ) {
    return true;
  }
  return false;
}

function isChainVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function isAncestorOrDescendant(a: THREE.Object3D, b: THREE.Object3D): boolean {
  if (a === b) return true;
  let cur: THREE.Object3D | null = a.parent;
  while (cur) {
    if (cur === b) return true;
    cur = cur.parent;
  }
  cur = b.parent;
  while (cur) {
    if (cur === a) return true;
    cur = cur.parent;
  }
  return false;
}

function getMeshWorldRadius(mesh: THREE.Mesh, tmpBox: THREE.Box3, tmpSphere: THREE.Sphere): number {
  if (!mesh.geometry) return 0;
  if (!mesh.geometry.boundingBox) {
    mesh.geometry.computeBoundingBox();
  }
  if (!mesh.geometry.boundingBox) return 0;
  tmpBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
  tmpBox.getBoundingSphere(tmpSphere);
  return tmpSphere.radius;
}

function isSkyOrHugeBackground(obj: THREE.Object3D, tmpBox: THREE.Box3, tmpSphere: THREE.Sphere): boolean {
  const meta = getEffectiveMeta(obj);
  if (meta?.role === 'atmosphere') return true;
  const lower = (obj.name || '').toLowerCase();
  if (lower.includes('skydome') || lower.includes('sky_dome') || lower === 'sky') {
    return true;
  }
  if (isMeshObject(obj) && !meta?.role) {
    const r = getMeshWorldRadius(obj, tmpBox, tmpSphere);
    if (r > SKY_RADIUS_THRESHOLD) return true;
  }
  return false;
}

function isMeshObject(obj: THREE.Object3D): obj is THREE.Mesh {
  return (obj as THREE.Mesh).isMesh === true;
}

function isInstancedMeshObject(obj: THREE.Object3D): obj is THREE.InstancedMesh {
  return (obj as THREE.InstancedMesh).isInstancedMesh === true;
}

const _satT = new THREE.Vector3();
const _satAxis = new THREE.Vector3();
const _obbE0 = new THREE.Vector3();
const _obbE1 = new THREE.Vector3();
const _obbE2 = new THREE.Vector3();
const _obbLocalCenter = new THREE.Vector3();
const _obbLocalHalf = new THREE.Vector3();
const _worldAxisX = new THREE.Vector3(1, 0, 0);
const _worldAxisY = new THREE.Vector3(0, 1, 0);
const _worldAxisZ = new THREE.Vector3(0, 0, 1);

function isAxisWorldAligned(u: THREE.Vector3): boolean {
  const maxComp = Math.max(Math.abs(u.x), Math.abs(u.y), Math.abs(u.z));
  return maxComp >= 1 - 1e-4;
}

/**
 * Extract a world-space Oriented Bounding Box from a geometry's local bounding box
 * and world transform matrix. Returns `null` if the transform has strong shear or
 * degenerate rank (< 2 non-zero axes).
 */
export function extractOrientedBox(
  localBox: THREE.Box3,
  worldMatrix: THREE.Matrix4,
): OrientedBox | null {
  if (localBox.isEmpty()) return null;
  const e = worldMatrix.elements;
  _obbE0.set(e[0], e[1], e[2]);
  _obbE1.set(e[4], e[5], e[6]);
  _obbE2.set(e[8], e[9], e[10]);

  const sx = _obbE0.length();
  const sy = _obbE1.length();
  const sz = _obbE2.length();
  const eps = 1e-7;
  const zeroCount = (sx < eps ? 1 : 0) + (sy < eps ? 1 : 0) + (sz < eps ? 1 : 0);
  if (zeroCount > 1) return null;

  let u0 = sx >= eps ? _obbE0.clone().divideScalar(sx) : new THREE.Vector3();
  let u1 = sy >= eps ? _obbE1.clone().divideScalar(sy) : new THREE.Vector3();
  let u2 = sz >= eps ? _obbE2.clone().divideScalar(sz) : new THREE.Vector3();

  if (sx < eps) {
    u0.crossVectors(u1, u2);
    if (u0.lengthSq() < 1e-10) return null;
    u0.normalize();
  } else if (sy < eps) {
    u1.crossVectors(u2, u0);
    if (u1.lengthSq() < 1e-10) return null;
    u1.normalize();
  } else if (sz < eps) {
    u2.crossVectors(u0, u1);
    if (u2.lengthSq() < 1e-10) return null;
    u2.normalize();
  }

  // Reject sheared transforms (non-orthogonal basis columns) so AABB fallback remains safe
  if (
    Math.abs(u0.dot(u1)) > 1e-2 ||
    Math.abs(u1.dot(u2)) > 1e-2 ||
    Math.abs(u0.dot(u2)) > 1e-2
  ) {
    return null;
  }

  localBox.getCenter(_obbLocalCenter);
  localBox.getSize(_obbLocalHalf).multiplyScalar(0.5);

  const center = _obbLocalCenter.clone().applyMatrix4(worldMatrix);
  const rotated = !(isAxisWorldAligned(u0) && isAxisWorldAligned(u1) && isAxisWorldAligned(u2));

  return {
    center,
    axes: [u0, u1, u2],
    halfExtents: [_obbLocalHalf.x * sx, _obbLocalHalf.y * sy, _obbLocalHalf.z * sz],
    rotated,
  };
}

function testSatAxis(a: OrientedBox, b: OrientedBox, axis: THREE.Vector3): number {
  const rA =
    a.halfExtents[0] * Math.abs(a.axes[0].dot(axis)) +
    a.halfExtents[1] * Math.abs(a.axes[1].dot(axis)) +
    a.halfExtents[2] * Math.abs(a.axes[2].dot(axis));
  const rB =
    b.halfExtents[0] * Math.abs(b.axes[0].dot(axis)) +
    b.halfExtents[1] * Math.abs(b.axes[1].dot(axis)) +
    b.halfExtents[2] * Math.abs(b.axes[2].dot(axis));
  const dist = Math.abs(_satT.dot(axis));
  return rA + rB - dist;
}

/**
 * Exact 15-axis Separating Axis Theorem (SAT) minimum penetration depth in meters
 * between two 3D Oriented Bounding Boxes. Returns `0` when separated.
 */
export function computeObbOverlapDepth(a: OrientedBox, b: OrientedBox): number {
  _satT.subVectors(b.center, a.center);
  let minPen = Infinity;

  // 3 face normals of A
  for (let i = 0; i < 3; i++) {
    const pen = testSatAxis(a, b, a.axes[i]);
    if (pen <= 0) return 0;
    if (pen < minPen) minPen = pen;
  }

  // 3 face normals of B
  for (let j = 0; j < 3; j++) {
    const pen = testSatAxis(a, b, b.axes[j]);
    if (pen <= 0) return 0;
    if (pen < minPen) minPen = pen;
  }

  // 9 edge-edge cross-product axes (normalized to yield exact meter penetration)
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      _satAxis.crossVectors(a.axes[i], b.axes[j]);
      const lenSq = _satAxis.lengthSq();
      if (lenSq < 1e-8) continue;
      _satAxis.divideScalar(Math.sqrt(lenSq));
      const pen = testSatAxis(a, b, _satAxis);
      if (pen <= 0) return 0;
      if (pen < minPen) minPen = pen;
    }
  }

  return Number.isFinite(minPen) && minPen > 0 ? minPen : 0;
}

function boxToOrientedBox(box: THREE.Box3): OrientedBox {
  const center = new THREE.Vector3();
  const half = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(half).multiplyScalar(0.5);
  return {
    center,
    axes: [_worldAxisX, _worldAxisY, _worldAxisZ],
    halfExtents: [half.x, half.y, half.z],
    rotated: false,
  };
}

function cylinderObbOverlapDepth(
  cylBox: THREE.Box3,
  obbBox: THREE.Box3,
  obb: OrientedBox,
): number {
  const oy = Math.min(cylBox.max.y, obbBox.max.y) - Math.max(cylBox.min.y, obbBox.min.y);
  if (oy <= 0) return 0;

  const cx = (cylBox.min.x + cylBox.max.x) * 0.5;
  const cz = (cylBox.min.z + cylBox.max.z) * 0.5;
  const r = Math.min(cylBox.max.x - cylBox.min.x, cylBox.max.z - cylBox.min.z) * 0.5;

  // Find vertical axis if OBB is yaw-rotated around world Y
  let vIdx = -1;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(obb.axes[i].y) >= 1 - 1e-3) {
      vIdx = i;
      break;
    }
  }

  if (vIdx !== -1) {
    const iA = (vIdx + 1) % 3;
    const iB = (vIdx + 2) % 3;
    const uA = obb.axes[iA];
    const uB = obb.axes[iB];
    const hA = obb.halfExtents[iA];
    const hB = obb.halfExtents[iB];
    const dx = cx - obb.center.x;
    const dz = cz - obb.center.z;
    const localA = dx * uA.x + dz * uA.z;
    const localB = dx * uB.x + dz * uB.z;
    const clampedA = Math.max(-hA, Math.min(localA, hA));
    const clampedB = Math.max(-hB, Math.min(localB, hB));
    const distXZ = Math.hypot(localA - clampedA, localB - clampedB);
    const penXZ =
      distXZ > 0 ? r - distXZ : r + Math.min(hA - Math.abs(localA), hB - Math.abs(localB));
    return penXZ > 0 ? Math.min(oy, penXZ) : 0;
  }

  // Arbitrarily tilted OBB vs upright cylinder: bound cylinder tightly as OBB and test 15-axis SAT
  const cylHalfY = (cylBox.max.y - cylBox.min.y) * 0.5;
  const cylObb: OrientedBox = {
    center: new THREE.Vector3(cx, (cylBox.min.y + cylBox.max.y) * 0.5, cz),
    axes: [_worldAxisX, _worldAxisY, _worldAxisZ],
    halfExtents: [r, cylHalfY, r],
    rotated: false,
  };
  return computeObbOverlapDepth(cylObb, obb);
}

function boxOverlapDepth(a: THREE.Box3, b: THREE.Box3): number {
  const ox = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x);
  if (ox <= 0) return 0;
  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
  if (oy <= 0) return 0;
  const oz = Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z);
  if (oz <= 0) return 0;
  return Math.min(ox, oy, oz);
}

function shapeOverlapDepth(
  a: THREE.Box3,
  shapeA: 'box' | 'cylinder' | undefined,
  b: THREE.Box3,
  shapeB: 'box' | 'cylinder' | undefined,
  obbA?: OrientedBox | null,
  obbB?: OrientedBox | null,
): number {
  // Fast AABB quick-reject before any cylinder or 15-axis SAT OBB math
  const aabbDepth = boxOverlapDepth(a, b);
  if (aabbDepth <= 0) return 0;

  const isCylA = shapeA === 'cylinder';
  const isCylB = shapeB === 'cylinder';
  if (!isCylA && !isCylB) {
    if (obbA?.rotated || obbB?.rotated) {
      const resolvedA = obbA ?? boxToOrientedBox(a);
      const resolvedB = obbB ?? boxToOrientedBox(b);
      return computeObbOverlapDepth(resolvedA, resolvedB);
    }
    return aabbDepth;
  }

  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
  if (oy <= 0) return 0;

  if (isCylA && isCylB) {
    const cxA = (a.min.x + a.max.x) * 0.5;
    const czA = (a.min.z + a.max.z) * 0.5;
    const rA = Math.min(a.max.x - a.min.x, a.max.z - a.min.z) * 0.5;
    const cxB = (b.min.x + b.max.x) * 0.5;
    const czB = (b.min.z + b.max.z) * 0.5;
    const rB = Math.min(b.max.x - b.min.x, b.max.z - b.min.z) * 0.5;
    const penXZ = rA + rB - Math.hypot(cxA - cxB, czA - czB);
    return penXZ > 0 ? Math.min(oy, penXZ) : 0;
  }

  const cyl = isCylA ? a : b;
  const box = isCylA ? b : a;
  const boxObb = isCylA ? obbB : obbA;
  if (boxObb?.rotated) {
    return cylinderObbOverlapDepth(cyl, box, boxObb);
  }

  const cx = (cyl.min.x + cyl.max.x) * 0.5;
  const cz = (cyl.min.z + cyl.max.z) * 0.5;
  const r = Math.min(cyl.max.x - cyl.min.x, cyl.max.z - cyl.min.z) * 0.5;
  const qx = Math.max(box.min.x, Math.min(cx, box.max.x));
  const qz = Math.max(box.min.z, Math.min(cz, box.max.z));
  const penXZ = r - Math.hypot(cx - qx, cz - qz);
  return penXZ > 0 ? Math.min(oy, penXZ) : 0;
}

function computeObjectBoxExcludingHelpers(
  root: THREE.Object3D,
  target: THREE.Box3,
  includeHidden = false,
): THREE.Box3 {
  target.makeEmpty();
  const meshBox = new THREE.Box3();
  const instBox = new THREE.Box3();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  root.traverse((child) => {
    if ((!includeHidden && !child.visible) || isHelperObject(child)) return;
    if (!isMeshObject(child)) return;
    const geom = child.geometry;
    if (!geom) return;
    if (!geom.boundingBox) geom.computeBoundingBox();
    if (!geom.boundingBox) return;

    if (isInstancedMeshObject(child)) {
      const count = child.count;
      for (let i = 0; i < count; i++) {
        child.getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(child.matrixWorld, instMat);
        instBox.copy(geom.boundingBox).applyMatrix4(worldMat);
        target.union(instBox);
      }
    } else {
      meshBox.copy(geom.boundingBox).applyMatrix4(child.matrixWorld);
      target.union(meshBox);
    }
  });

  return target;
}

function roundNum(value: number, decimals = 4): number {
  const f = Math.pow(10, decimals);
  return Math.round(value * f) / f;
}

function formatTris(tris: number): string {
  if (tris >= 1_000_000) return `${(tris / 1_000_000).toFixed(2)}M`;
  if (tris >= 1_000) return `${(tris / 1_000).toFixed(1)}k`;
  return String(Math.round(tris));
}

function entityLabel(obj: THREE.Object3D): string {
  return obj.name && obj.name.trim().length > 0
    ? obj.name
    : `${obj.type}#${obj.uuid.slice(0, 6)}`;
}

function matchesTargetName(entity: AuditedEntity, targetName: string): boolean {
  if (!targetName) return false;
  if (entity.object.name === targetName || entity.object.uuid === targetName) return true;
  let cur: THREE.Object3D | null = entity.object.parent;
  while (cur) {
    if (cur.name === targetName || cur.uuid === targetName) return true;
    cur = cur.parent;
  }
  for (const m of entity.meshes) {
    if (m.name === targetName || m.uuid === targetName) return true;
  }
  return false;
}

function areLinkedByRelation(a: AuditedEntity, b: AuditedEntity): boolean {
  const check = (src: AuditedEntity, dst: AuditedEntity): boolean => {
    const rel = src.meta?.relation;
    if (!rel || rel.kind === 'manual') return false;
    if (rel.kind === 'spannedBetween') {
      return matchesTargetName(dst, rel.targetA) || matchesTargetName(dst, rel.targetB);
    }
    return matchesTargetName(dst, rel.targetName);
  };
  return check(a, b) || check(b, a);
}

/**
 * Attach the Stageblock Director's Lens (`?lens=sheet|clay|ortho|bounds|hud|compare|studio|depth|normals|albedo|roughness`)
 * and layout-aware `window.__stageblock` live bridge & audit API to a StageHandle.
 *
 * When no `?lens` query param and no `defaultMode` is set, installs ONLY the
 * lightweight `window.__stageblock` API with zero DOM elements and zero per-frame render overhead.
 */
export function attachDirectorLens(
  stage: StageHandle,
  opts?: DirectorLensOptions
): DirectorLensHandle {
  const initialMode: LensMode | null = parseQueryLensMode() ?? opts?.defaultMode ?? null;
  const interiorSectionEnabled: boolean =
    parseQueryInteriorSection() ?? opts?.interiorSection ?? false;
  const referenceImageUrl: string | undefined =
    parseQueryRefUrl() ?? opts?.referenceImageUrl;
  const maxDrawCalls: number = opts?.maxDrawCalls ?? DEFAULT_MAX_DRAW_CALLS;
  const maxPasses: number = opts?.maxPasses ?? DEFAULT_MAX_PASSES;
  const maxGpuMs: number = opts?.maxGpuMs ?? DEFAULT_MAX_GPU_MS;
  const minAvgFps: number = opts?.minAvgFps ?? DEFAULT_MIN_AVG_FPS;
  const framingMode: 'object' | 'architectural' = opts?.framingMode ?? 'object';
  let activeMode: LensMode | null = null;
  let disposed = false;

  // Save initial hero camera pose for resetView()
  stage.camera.updateMatrixWorld();
  const initialCamPos: [number, number, number] = [
    stage.camera.position.x,
    stage.camera.position.y,
    stage.camera.position.z,
  ];
  const initialCamFov = stage.camera.fov;
  const initialLookDir = new THREE.Vector3();
  stage.camera.getWorldDirection(initialLookDir);
  const initialBoundsAtAttach = (() => {
    const tmp = new THREE.Box3();
    if (opts?.heroRoot) {
      computeObjectBoxExcludingHelpers(opts.heroRoot, tmp);
      if (!tmp.isEmpty()) return tmp;
    }
    return tmp;
  })();
  const initialTargetVec = new THREE.Vector3();
  if (!initialBoundsAtAttach.isEmpty()) {
    initialBoundsAtAttach.getCenter(initialTargetVec);
  } else {
    initialTargetVec.copy(stage.camera.position).addScaledVector(initialLookDir, 10);
  }
  const initialCamTarget: [number, number, number] = [
    initialTargetVec.x,
    initialTargetVec.y,
    initialTargetVec.z,
  ];
  let currentCamTarget: [number, number, number] = [...initialCamTarget];
  let currentSkyTime =
    typeof opts?.sky?.getTime === 'function' ? THREE.MathUtils.clamp(opts.sky.getTime(), 0, 1) : 0.72;
  let currentCloudCoverage = 0.48;
  let currentLutPreset: LutPreset | null = null;

  // Reusable GPU resources (allocated lazily on first use)
  let heroRT: THREE.WebGLRenderTarget | null = null;
  let auditRT: THREE.WebGLRenderTarget | null = null;
  let auditPixels: Uint8Array | null = null;
  let auditLums: Float32Array | null = null;

  // Blit quad scene for exact 1:1 sRGB passthrough of post-processed heroRT (no double gamma)
  let blitScene: THREE.Scene | null = null;
  let blitCamera: THREE.OrthographicCamera | null = null;
  let blitMaterial: THREE.ShaderMaterial | null = null;
  let blitGeometry: THREE.PlaneGeometry | null = null;

  // Neutral clay & diagnostic G-buffer override materials (all lazily allocated)
  let clayMaterial: THREE.MeshStandardMaterial | null = null;
  let depthMaterial: THREE.ShaderMaterial | null = null;
  let normalsMaterial: THREE.ShaderMaterial | null = null;
  let fallbackWhiteTex: THREE.DataTexture | null = null;
  const albedoProxyMap = new WeakMap<THREE.Material, THREE.MeshBasicMaterial>();
  const albedoProxyList: THREE.MeshBasicMaterial[] = [];
  const roughnessProxyMap = new WeakMap<THREE.Material, THREE.ShaderMaterial>();
  const roughnessProxyList: THREE.ShaderMaterial[] = [];

  const clayBackdrop = new THREE.Color(0x1b1f26);
  const orthoBackdrop = new THREE.Color(0x14171d);
  const depthBackdrop = new THREE.Color(0x000000);
  const diagBackdrop = new THREE.Color(0x10131a);

  // Ortho diagnostic cameras
  const orthoFront = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  const orthoSide = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  const orthoTop = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);

  // Bounds wireframe helpers
  let boundsGroup: THREE.Group | null = null;
  const boundsEntries: Array<{ target: THREE.Object3D; helper: THREE.Box3Helper; box: THREE.Box3 }> = [];

  // Interactive ?lens=studio state (ZERO allocations or DOM until activeMode === 'studio')
  let studioDrawer: HTMLDivElement | null = null;
  let studioCollapsed = false;
  let studioSelectedObj: THREE.Object3D | null = null;
  let studioSelectHelper: THREE.Box3Helper | null = null;
  const studioSelectBox = new THREE.Box3();
  let studioPatch: StageblockLivePatch = {};
  let studioPointerDownPos: { x: number; y: number } | null = null;
  let studioOnPointerDown: ((ev: PointerEvent) => void) | null = null;
  let studioOnPointerUp: ((ev: PointerEvent) => void) | null = null;
  let studioRefreshSelectionUi: (() => void) | null = null;

  // DOM overlay elements
  let overlayRoot: HTMLDivElement | null = null;
  let hudBar: HTMLDivElement | null = null;
  let hudMetricsSpan: HTMLSpanElement | null = null;
  let hudModeBadge: HTMLSpanElement | null = null;
  let panelsLayer: HTMLDivElement | null = null;
  let compareRefPanel: HTMLDivElement | null = null;
  let lastOverlayKey = '';
  let unsubTick: (() => void) | null = null;

  // Cached HUD spatial counts (updated periodically without GPU readback stall)
  let cachedFloatCount = 0;
  let cachedOverlapCount = 0;
  let lastHudUpdateMs = 0;
  let lastSpatialScanMs = 0;

  // Reusable scratch math objects
  const tmpSize = new THREE.Vector2();
  const tmpBox = new THREE.Box3();
  const tmpSphere = new THREE.Sphere();
  const tmpCenter = new THREE.Vector3();
  const tmpBoxSize = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const tmpNdc = new THREE.Vector2();
  const tmpNormalMat = new THREE.Matrix3();
  const tmpClearColor = new THREE.Color();
  const tmpInstMat = new THREE.Matrix4();
  const tmpWorldMat = new THREE.Matrix4();
  const raycaster = new THREE.Raycaster();
  const downDir = new THREE.Vector3(0, -1, 0);
  const sectionPlane = new THREE.Plane();
  const sectionPlaneList: THREE.Plane[] = [sectionPlane];
  const sectionTopNormal = new THREE.Vector3(0, -1, 0);
  const sectionFrontNormal = new THREE.Vector3(0, 0, -1);
  const sectionSideNormal = new THREE.Vector3(-1, 0, 0);

  function computePerfWarnings(stats: StageStats): string[] {
    const warnings: string[] = [];
    if (stats.drawCalls > maxDrawCalls) {
      warnings.push(`High draw calls: ${stats.drawCalls} > ${maxDrawCalls} budget`);
    }
    if (stats.passes > maxPasses) {
      warnings.push(`High render passes: ${stats.passes} > ${maxPasses} budget (avoid stacking GTAO/extra full-res passes)`);
    }
    if (stats.gpuRenderMs !== null && stats.gpuRenderMs > maxGpuMs) {
      warnings.push(`High GPU frame time: ${stats.gpuRenderMs.toFixed(1)}ms > ${maxGpuMs}ms budget`);
    }
    if (stats.avgFps > 0 && stats.avgFps < minAvgFps) {
      warnings.push(`Low steady FPS: ${stats.avgFps.toFixed(1)} < ${minAvgFps} target`);
    }
    return warnings;
  }

  function hasStageblockShaderHook(mat: THREE.Material): boolean {
    const ud = mat.userData as
      | { stageblockWeathering?: unknown; __stageblockShaderHooks?: unknown }
      | undefined;
    if (ud?.stageblockWeathering) return true;
    if (Array.isArray(ud?.__stageblockShaderHooks) && ud.__stageblockShaderHooks.length > 0) {
      return true;
    }
    if (typeof mat.customProgramCacheKey === 'function') {
      const key = mat.customProgramCacheKey();
      if (key.includes('stageblock') || key.includes('sb_')) return true;
    }
    return false;
  }

  function computeSceneCraftWarnings(exposure: ExposureAudit): string[] {
    const craftWarnings: string[] = [];

    // 1. Dynamic range check: catch washed-out / muddy over-filled lighting
    const contrastSpread = exposure.p95 - exposure.p5;
    if (contrastSpread < 0.28) {
      craftWarnings.push(
        `Low dynamic range contrast (p95-p5=${contrastSpread.toFixed(2)} < 0.28): shadows look flat/washed-out; reduce ambient/hemi fill or increase key contrast`,
      );
    }

    // 2. Stacked HemisphereLights check (a classic cause of washed-out shadow contrast)
    let activeHemiLights = 0;
    stage.scene.traverse((obj) => {
      if (
        (obj as THREE.HemisphereLight).isHemisphereLight &&
        isChainVisible(obj) &&
        (obj as THREE.HemisphereLight).intensity > 0.05
      ) {
        activeHemiLights++;
      }
    });
    if (activeHemiLights >= 2) {
      craftWarnings.push(
        `Multiple active HemisphereLights (${activeHemiLights}): stacked ambient fills wash out shadows; tune the single sky/rig hemiLight instead`,
      );
    }

    // 3. Audit-gaming check: flag scenes that mark >50% of hero/prop objects allowFloat
    const entities = collectAuditedEntities();
    let checkedProps = 0;
    let allowFloatCount = 0;
    for (let i = 0; i < entities.length; i++) {
      const role = entities[i].meta?.role;
      if (role === 'hero' || role === 'prop') {
        checkedProps++;
        if (entities[i].meta?.allowFloat === true) allowFloatCount++;
      }
    }
    if (checkedProps >= 6 && allowFloatCount / checkedProps > 0.55) {
      craftWarnings.push(
        `High allowFloat ratio (${allowFloatCount}/${checkedProps} hero/prop meshes): verify objects are physically grounded rather than suppressing floating checks`,
      );
    }

    // 4. Anti-plastic check: catch ANY visible non-metallic mesh (>= 0.45m, big or small) lacking PBR texture maps
    //    AND lacking Stageblock procedural weathering shader injection (strict image-generator-first / shader-fallback rule)
    const untexturedMeshes: string[] = [];
    for (let i = 0; i < entities.length; i++) {
      const ent = entities[i];
      const role = ent.meta?.role;
      if (role === 'atmosphere' || role === 'water' || role === 'foliage') continue;
      const diag = ent.box.getSize(tmpBoxSize).length();
      if (diag < 0.45) continue;
      let anyUntexturedPlastic = false;
      for (let m = 0; m < ent.meshes.length; m++) {
        const mesh = ent.meshes[m];
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (let k = 0; k < mats.length; k++) {
          const mat = mats[k] as THREE.MeshStandardMaterial | undefined;
          if (!mat || !mat.isMeshStandardMaterial) continue;
          // Ignore distant horizon silhouettes (> 90m from camera), mirrors/metals, glass/transmissive, or emissive lights
          const dist = ent.box.getCenter(tmpCenter).distanceTo(stage.camera.position);
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (
            dist > 90 ||
            mat.metalness > 0.7 ||
            mat.emissiveIntensity > 0.5 ||
            (phys.isMeshPhysicalMaterial && phys.transmission > 0.2)
          ) {
            continue;
          }
          const hasTexture = Boolean(mat.map || mat.normalMap || mat.bumpMap || mat.roughnessMap);
          const hasProceduralWeathering = hasStageblockShaderHook(mat);
          if (!hasTexture && !hasProceduralWeathering) {
            anyUntexturedPlastic = true;
            break;
          }
        }
        if (anyUntexturedPlastic) break;
      }
      if (anyUntexturedPlastic) {
        untexturedMeshes.push(ent.name);
      }
    }
    if (untexturedMeshes.length > 0) {
      const preview = untexturedMeshes.slice(0, 4).join(', ');
      craftWarnings.push(
        `Untextured flat plastic mesh(es) detected (${preview}): generate PBR textures via Nano Banana (stageblock generate-pbr / pack-pbr) + distanceDetail, or apply procedural weathering shaders if no image model is available`,
      );
    }

    return craftWarnings;
  }

  function ensureBlitResources(): void {
    if (blitScene) return;
    blitScene = new THREE.Scene();
    blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    blitGeometry = new THREE.PlaneGeometry(2, 2);
    blitMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tMap: { value: null as THREE.Texture | null },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tMap;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(tMap, vUv);
        }
      `,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const quad = new THREE.Mesh(blitGeometry, blitMaterial);
    quad.frustumCulled = false;
    blitScene.add(quad);
  }

  function ensureHeroRT(w: number, h: number): THREE.WebGLRenderTarget {
    const rw = Math.max(1, Math.round(w));
    const rh = Math.max(1, Math.round(h));
    if (!heroRT) {
      heroRT = new THREE.WebGLRenderTarget(rw, rh, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
      });
      heroRT.texture.name = 'StageblockLens.heroRT';
    } else if (heroRT.width !== rw || heroRT.height !== rh) {
      heroRT.setSize(rw, rh);
    }
    return heroRT;
  }

  function ensureAuditRT(): THREE.WebGLRenderTarget {
    if (!auditRT) {
      auditRT = new THREE.WebGLRenderTarget(AUDIT_W, AUDIT_H, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
      });
      auditRT.texture.name = 'StageblockLens.auditRT';
      auditPixels = new Uint8Array(AUDIT_W * AUDIT_H * 4);
      auditLums = new Float32Array(AUDIT_W * AUDIT_H);
    }
    return auditRT;
  }

  function ensureClayMaterial(): THREE.MeshStandardMaterial {
    if (!clayMaterial) {
      clayMaterial = new THREE.MeshStandardMaterial({
        color: 0xc8c3ba,
        roughness: 0.78,
        metalness: 0.0,
      });
      clayMaterial.name = 'StageblockLens.clay';
    }
    return clayMaterial;
  }

  function ensureFallbackWhiteTex(): THREE.DataTexture {
    if (!fallbackWhiteTex) {
      fallbackWhiteTex = new THREE.DataTexture(
        new Uint8Array([255, 255, 255, 255]),
        1,
        1,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      fallbackWhiteTex.needsUpdate = true;
      fallbackWhiteTex.name = 'StageblockLens.white1x1';
    }
    return fallbackWhiteTex;
  }

  function ensureDepthMaterial(): THREE.ShaderMaterial {
    if (!depthMaterial) {
      depthMaterial = new THREE.ShaderMaterial({
        name: 'StageblockLens.depth',
        uniforms: {
          uNear: { value: 0.1 },
          uFar: { value: 100.0 },
        },
        vertexShader: /* glsl */ `
          varying float vViewDepth;
          void main() {
            vec4 localPos = vec4(position, 1.0);
            #ifdef USE_INSTANCING
              localPos = instanceMatrix * localPos;
            #endif
            vec4 mvPos = modelViewMatrix * localPos;
            vViewDepth = -mvPos.z;
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uNear;
          uniform float uFar;
          varying float vViewDepth;
          void main() {
            float linearD = clamp((vViewDepth - uNear) / max(uFar - uNear, 0.001), 0.0, 1.0);
            float gray = 1.0 - linearD;
            gl_FragColor = vec4(vec3(gray), 1.0);
          }
        `,
        toneMapped: false,
      });
    }
    return depthMaterial;
  }

  function ensureNormalsMaterial(): THREE.ShaderMaterial {
    if (!normalsMaterial) {
      normalsMaterial = new THREE.ShaderMaterial({
        name: 'StageblockLens.normals',
        vertexShader: /* glsl */ `
          varying vec3 vWorldNormal;
          void main() {
            vec4 localPos = vec4(position, 1.0);
            vec3 localNorm = normal;
            #ifdef USE_INSTANCING
              localPos = instanceMatrix * localPos;
              mat3 im = mat3(instanceMatrix);
              vec3 invScaleSq = vec3(
                max(dot(im[0], im[0]), 1e-6),
                max(dot(im[1], im[1]), 1e-6),
                max(dot(im[2], im[2]), 1e-6)
              );
              localNorm = im * (localNorm / invScaleSq);
            #endif
            vec3 viewNormRaw = normalMatrix * localNorm;
            float vnLen = length(viewNormRaw);
            vec3 viewNorm = vnLen > 1e-6 ? (viewNormRaw / vnLen) : vec3(0.0, 1.0, 0.0);
            // Transform view-space normal into world space via transpose of orthonormal view rotation
            vWorldNormal = vec3(
              dot(viewMatrix[0].xyz, viewNorm),
              dot(viewMatrix[1].xyz, viewNorm),
              dot(viewMatrix[2].xyz, viewNorm)
            );
            gl_Position = projectionMatrix * modelViewMatrix * localPos;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vWorldNormal;
          void main() {
            float nLen = length(vWorldNormal);
            vec3 n = nLen > 1e-6 ? (vWorldNormal / nLen) : vec3(0.0, 1.0, 0.0);
            if (!gl_FrontFacing) n = -n;
            gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
          }
        `,
        toneMapped: false,
      });
    }
    return normalsMaterial;
  }

  function getAlbedoProxyMaterial(src: THREE.Material): THREE.MeshBasicMaterial {
    let proxy = albedoProxyMap.get(src);
    if (!proxy) {
      proxy = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        toneMapped: false,
        fog: false,
      });
      proxy.name = `StageblockLens.albedo.${src.name || src.uuid.slice(0, 6)}`;
      albedoProxyMap.set(src, proxy);
      albedoProxyList.push(proxy);
    }
    const std = src as THREE.MeshStandardMaterial & {
      color?: THREE.Color;
      map?: THREE.Texture | null;
      alphaMap?: THREE.Texture | null;
    };
    if (std.color instanceof THREE.Color) {
      proxy.color.copy(std.color);
    } else {
      proxy.color.setHex(0xffffff);
    }
    const nextMap = std.map ?? null;
    const nextAlphaMap = std.alphaMap ?? null;
    const nextAlphaTest = typeof src.alphaTest === 'number' ? src.alphaTest : 0;
    const nextVertexColors = Boolean(src.vertexColors);
    if (
      proxy.map !== nextMap ||
      proxy.alphaMap !== nextAlphaMap ||
      proxy.alphaTest !== nextAlphaTest ||
      proxy.vertexColors !== nextVertexColors
    ) {
      proxy.map = nextMap;
      proxy.alphaMap = nextAlphaMap;
      proxy.alphaTest = nextAlphaTest;
      proxy.vertexColors = nextVertexColors;
      proxy.needsUpdate = true;
    }
    proxy.transparent = Boolean(src.transparent && nextAlphaTest <= 0);
    proxy.opacity = typeof src.opacity === 'number' ? src.opacity : 1;
    proxy.side = src.side;
    return proxy;
  }

  function getRoughnessProxyMaterial(src: THREE.Material): THREE.ShaderMaterial {
    const white = ensureFallbackWhiteTex();
    let proxy = roughnessProxyMap.get(src);
    if (!proxy) {
      proxy = new THREE.ShaderMaterial({
        name: `StageblockLens.roughness.${src.name || src.uuid.slice(0, 6)}`,
        uniforms: {
          uRoughness: { value: 1.0 },
          uMetalness: { value: 0.0 },
          uHasRoughnessMap: { value: 0.0 },
          uRoughnessMap: { value: white as THREE.Texture },
          uRoughnessUvTransform: { value: new THREE.Matrix3() },
          uHasMetalnessMap: { value: 0.0 },
          uMetalnessMap: { value: white as THREE.Texture },
          uMetalnessUvTransform: { value: new THREE.Matrix3() },
          uHasAlphaMap: { value: 0.0 },
          uAlphaFromGreen: { value: 0.0 },
          uAlphaMap: { value: white as THREE.Texture },
          uAlphaTest: { value: 0.0 },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec4 localPos = vec4(position, 1.0);
            #ifdef USE_INSTANCING
              localPos = instanceMatrix * localPos;
            #endif
            gl_Position = projectionMatrix * modelViewMatrix * localPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uRoughness;
          uniform float uMetalness;
          uniform float uHasRoughnessMap;
          uniform sampler2D uRoughnessMap;
          uniform mat3 uRoughnessUvTransform;
          uniform float uHasMetalnessMap;
          uniform sampler2D uMetalnessMap;
          uniform mat3 uMetalnessUvTransform;
          uniform float uHasAlphaMap;
          uniform float uAlphaFromGreen;
          uniform sampler2D uAlphaMap;
          uniform float uAlphaTest;
          varying vec2 vUv;
          void main() {
            if (uAlphaTest > 0.0 && uHasAlphaMap > 0.5) {
              vec4 alphaSample = texture2D(uAlphaMap, vUv);
              float a = uAlphaFromGreen > 0.5 ? alphaSample.g : alphaSample.a;
              if (a < uAlphaTest) discard;
            }
            float r = uRoughness;
            if (uHasRoughnessMap > 0.5) {
              vec2 rUv = (uRoughnessUvTransform * vec3(vUv, 1.0)).xy;
              r *= texture2D(uRoughnessMap, rUv).g;
            }
            float m = uMetalness;
            if (uHasMetalnessMap > 0.5) {
              vec2 mUv = (uMetalnessUvTransform * vec3(vUv, 1.0)).xy;
              m *= texture2D(uMetalnessMap, mUv).b;
            }
            gl_FragColor = vec4(0.0, clamp(r, 0.0, 1.0), clamp(m, 0.0, 1.0), 1.0);
          }
        `,
        toneMapped: false,
      });
      roughnessProxyMap.set(src, proxy);
      roughnessProxyList.push(proxy);
    }

    const std = src as THREE.MeshStandardMaterial & {
      roughness?: number;
      metalness?: number;
      roughnessMap?: THREE.Texture | null;
      metalnessMap?: THREE.Texture | null;
      alphaMap?: THREE.Texture | null;
      map?: THREE.Texture | null;
    };
    proxy.uniforms.uRoughness.value = typeof std.roughness === 'number' ? std.roughness : 1.0;
    proxy.uniforms.uMetalness.value = typeof std.metalness === 'number' ? std.metalness : 0.0;

    if (std.roughnessMap) {
      std.roughnessMap.updateMatrix();
      proxy.uniforms.uHasRoughnessMap.value = 1.0;
      proxy.uniforms.uRoughnessMap.value = std.roughnessMap;
      (proxy.uniforms.uRoughnessUvTransform.value as THREE.Matrix3).copy(std.roughnessMap.matrix);
    } else {
      proxy.uniforms.uHasRoughnessMap.value = 0.0;
      proxy.uniforms.uRoughnessMap.value = white;
    }

    if (std.metalnessMap) {
      std.metalnessMap.updateMatrix();
      proxy.uniforms.uHasMetalnessMap.value = 1.0;
      proxy.uniforms.uMetalnessMap.value = std.metalnessMap;
      (proxy.uniforms.uMetalnessUvTransform.value as THREE.Matrix3).copy(std.metalnessMap.matrix);
    } else {
      proxy.uniforms.uHasMetalnessMap.value = 0.0;
      proxy.uniforms.uMetalnessMap.value = white;
    }

    const usesAlphaMap = Boolean(std.alphaMap);
    const alphaTex = std.alphaMap ?? (src.alphaTest > 0 ? std.map ?? null : null);
    proxy.uniforms.uAlphaTest.value = typeof src.alphaTest === 'number' ? src.alphaTest : 0.0;
    proxy.uniforms.uAlphaFromGreen.value = usesAlphaMap ? 1.0 : 0.0;
    if (alphaTex) {
      proxy.uniforms.uHasAlphaMap.value = 1.0;
      proxy.uniforms.uAlphaMap.value = alphaTex;
    } else {
      proxy.uniforms.uHasAlphaMap.value = 0.0;
      proxy.uniforms.uAlphaMap.value = white;
    }
    proxy.side = src.side;
    return proxy;
  }

  function computeContentBounds(preferHeroOnly: boolean): THREE.Box3 {
    stage.scene.updateMatrixWorld(true);
    const out = new THREE.Box3();

    if (preferHeroOnly && opts?.heroRoot) {
      computeObjectBoxExcludingHelpers(opts.heroRoot, out);
      if (!out.isEmpty()) return out;
    }

    const taggedPrimary = new THREE.Box3();
    const fallbackAll = new THREE.Box3();
    const meshBox = new THREE.Box3();

    stage.scene.traverse((obj) => {
      if (!obj.visible || isHelperObject(obj)) return;
      if (!isMeshObject(obj)) return;
      if (!isChainVisible(obj)) return;

      const meta = getEffectiveMeta(obj);
      if (meta?.role === 'atmosphere' || meta?.role === 'water' || meta?.role === 'collider') {
        return;
      }

      const radius = getMeshWorldRadius(obj, tmpBox, tmpSphere);
      if (radius <= 0 || radius > SKY_RADIUS_THRESHOLD) return;

      meshBox.copy(tmpBox);
      if (preferHeroOnly) {
        if (meta?.role === 'hero') {
          taggedPrimary.union(meshBox);
        } else if (meta?.role === 'support' || meta?.role === 'prop' || !meta?.role) {
          fallbackAll.union(meshBox);
        }
      } else {
        if (
          meta?.role === 'hero' ||
          meta?.role === 'support' ||
          meta?.role === 'prop' ||
          meta?.role === 'foliage'
        ) {
          taggedPrimary.union(meshBox);
        }
        if (meta?.role !== 'terrain' || radius <= 60) {
          fallbackAll.union(meshBox);
        }
      }
    });

    if (!taggedPrimary.isEmpty()) return taggedPrimary;
    if (!fallbackAll.isEmpty()) return fallbackAll;

    // Ultimate fallback: centered 10m cube
    out.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 5, 5));
    return out;
  }

  function fitOrthoCamera(
    cam: THREE.OrthographicCamera,
    bounds: THREE.Box3,
    axis: 'front' | 'side' | 'top',
    aspect: number
  ): void {
    bounds.getCenter(tmpCenter);
    bounds.getSize(tmpBoxSize);

    const sx = Math.max(tmpBoxSize.x, 0.5);
    const sy = Math.max(tmpBoxSize.y, 0.5);
    const sz = Math.max(tmpBoxSize.z, 0.5);
    const margin = 1.18;
    const safeAspect = Math.max(0.05, aspect);
    const dist = Math.max(sx, sy, sz, 6) * 2.5 + 10;

    let contentW = sx * margin;
    let contentH = sy * margin;

    if (axis === 'front') {
      contentW = sx * margin;
      contentH = sy * margin;
      cam.up.set(0, 1, 0);
      cam.position.set(tmpCenter.x, tmpCenter.y, tmpCenter.z + dist);
    } else if (axis === 'side') {
      contentW = sz * margin;
      contentH = sy * margin;
      cam.up.set(0, 1, 0);
      cam.position.set(tmpCenter.x + dist, tmpCenter.y, tmpCenter.z);
    } else {
      contentW = sx * margin;
      contentH = sz * margin;
      cam.up.set(0, 0, -1);
      cam.position.set(tmpCenter.x, tmpCenter.y + dist, tmpCenter.z);
    }

    const halfH = Math.max(contentH * 0.5, (contentW * 0.5) / safeAspect);
    const halfW = halfH * safeAspect;

    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    cam.near = 0.1;
    cam.far = dist * 4 + 250;
    cam.lookAt(tmpCenter);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
  }

  function collectHiddenAtmosphere(hideSplats = false): THREE.Object3D[] {
    const hidden: THREE.Object3D[] = [];
    stage.scene.traverse((obj) => {
      if (!obj.visible) return;
      if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere) || (hideSplats && obj.userData?.__stageblockSplat === true)) {
        obj.visible = false;
        hidden.push(obj);
      }
    });
    return hidden;
  }

  function restoreObjectsVisible(list: THREE.Object3D[]): void {
    for (let i = 0; i < list.length; i++) {
      list[i].visible = true;
    }
  }

  function collectAuditedEntities(includeHidden = false): AuditedEntity[] {
    stage.scene.updateMatrixWorld(true);
    const entities: AuditedEntity[] = [];
    const visitedObjects = new Set<THREE.Object3D>();

    // First pass: collect explicit userData.stageblock tagged roots
    stage.scene.traverse((obj) => {
      if (obj === stage.scene || (!includeHidden && !isChainVisible(obj)) || isHelperObject(obj)) {
        return;
      }
      const ownMeta = getOwnMeta(obj);
      if (!ownMeta) return;

      const meshes: THREE.Mesh[] = [];
      obj.traverse((child) => {
        if ((!includeHidden && !child.visible) || isHelperObject(child)) return;
        if (isMeshObject(child)) {
          meshes.push(child);
        }
      });

      if (meshes.length === 0) return;

      const box = computeObjectBoxExcludingHelpers(obj, new THREE.Box3(), includeHidden);
      if (box.isEmpty()) return;

      entities.push({
        object: obj,
        name: entityLabel(obj),
        meta: ownMeta,
        box,
        meshes,
      });

      obj.traverse((child) => visitedObjects.add(child));
    });

    // Second pass: collect standalone untagged meshes
    stage.scene.traverse((obj) => {
      if (
        visitedObjects.has(obj) ||
        (!includeHidden && !isChainVisible(obj)) ||
        isHelperObject(obj)
      ) {
        return;
      }
      if (!isMeshObject(obj)) return;
      if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;

      const box = computeObjectBoxExcludingHelpers(obj, new THREE.Box3(), includeHidden);
      if (box.isEmpty()) return;

      entities.push({
        object: obj,
        name: entityLabel(obj),
        meta: undefined,
        box,
        meshes: [obj],
      });
    });

    return entities;
  }

  function runSpatialChecks(): { floating: FloatingIssue[]; overlaps: OverlapIssue[] } {
    const entities = collectAuditedEntities();
    const floating: FloatingIssue[] = [];
    const overlaps: OverlapIssue[] = [];

    // Gather all potential support meshes (terrain, support, hero, or untagged meshes)
    const supportMeshes: Array<{ mesh: THREE.Mesh; owner: AuditedEntity }> = [];
    let lowestSupportY = Infinity;

    for (const ent of entities) {
      const role = ent.meta?.role;
      if (role === 'atmosphere' || role === 'water' || role === 'collider') continue;
      if (ent.box.min.y < lowestSupportY) {
        lowestSupportY = ent.box.min.y;
      }
      if (role === 'terrain' || role === 'support' || role === 'hero' || !role) {
        for (const m of ent.meshes) {
          supportMeshes.push({ mesh: m, owner: ent });
        }
      }
    }

    // 1. Floating checks
    for (const ent of entities) {
      const meta = ent.meta;
      const role = meta?.role;
      if (meta?.allowFloat === true) continue;
      if (
        role === 'terrain' ||
        role === 'water' ||
        role === 'atmosphere' ||
        role === 'collider'
      ) {
        continue;
      }
      if (meta?.relation?.kind === 'embeddedIn' || meta?.relation?.kind === 'spannedBetween') {
        continue;
      }
      // Skip large untagged ground slabs sitting at scene floor
      if (!role) {
        ent.box.getSize(tmpBoxSize);
        if (
          tmpBoxSize.x > 25 &&
          tmpBoxSize.z > 25 &&
          tmpBoxSize.y < 1.5 &&
          Math.abs(ent.box.min.y - lowestSupportY) < 0.1
        ) {
          continue;
        }
      }

      // Build candidate support mesh list excluding self and descendants
      const targetName =
        meta?.relation?.kind === 'groundedOn' ? meta.relation.targetName : undefined;
      const candidateMeshes: THREE.Mesh[] = [];
      const candidateSet = new Set<THREE.Mesh>();

      for (const s of supportMeshes) {
        if (s.owner === ent || isAncestorOrDescendant(ent.object, s.mesh)) continue;
        if (!candidateSet.has(s.mesh)) {
          candidateSet.add(s.mesh);
          candidateMeshes.push(s.mesh);
        }
      }

      // Ensure explicit groundedOn target meshes are always included even if role was 'prop'
      if (targetName) {
        for (const other of entities) {
          if (other === ent || isAncestorOrDescendant(ent.object, other.object)) continue;
          if (matchesTargetName(other, targetName)) {
            for (const m of other.meshes) {
              if (!candidateSet.has(m)) {
                candidateSet.add(m);
                candidateMeshes.push(m);
              }
            }
          }
        }
      }

      if (candidateMeshes.length === 0) continue;

      // For InstancedMesh entities (e.g. scattered props/foliage on slopes), test combined world footprints
      // across ALL child InstancedMeshes so multi-part props (e.g. bench seat + feet) test from their lowest contact.
      if (ent.meshes.length > 0 && ent.meshes.every((m) => isInstancedMeshObject(m))) {
        const validInsts: Array<{ mesh: THREE.InstancedMesh; geomBox: THREE.Box3 }> = [];
        for (let m = 0; m < ent.meshes.length; m++) {
          const inst = ent.meshes[m] as THREE.InstancedMesh;
          const geom = inst.geometry;
          if (!geom || inst.count <= 0) continue;
          if (!geom.boundingBox) geom.computeBoundingBox();
          if (!geom.boundingBox) continue;
          validInsts.push({ mesh: inst, geomBox: geom.boundingBox });
        }
        if (validInsts.length === 0) continue;

        let worstGap = 0;
        let worstPos: [number, number, number] | null = null;
        let worstSupport: string | null = null;

        const testInstanceBox = (combinedBox: THREE.Box3, footprintBox: THREE.Box3): void => {
          if (combinedBox.isEmpty()) return;
          const iMinY = combinedBox.min.y;
          const iH = Math.max(0.01, combinedBox.max.y - iMinY);
          const iLift = Math.min(0.15, Math.max(0.05, iH * 0.25));
          combinedBox.getCenter(tmpCenter);

          const fp = footprintBox.isEmpty() ? combinedBox : footprintBox;
          const fpMinX = fp.min.x;
          const fpMaxX = fp.max.x;
          const fpMinZ = fp.min.z;
          const fpMaxZ = fp.max.z;
          const fpInsetX = (fpMaxX - fpMinX) * 0.05;
          const fpInsetZ = (fpMaxZ - fpMinZ) * 0.05;
          const fpCx = (fpMinX + fpMaxX) * 0.5;
          const fpCz = (fpMinZ + fpMaxZ) * 0.5;

          const instSamples: Array<[number, number]> = [
            [tmpCenter.x, tmpCenter.z],
            [fpCx, fpCz],
            [fpMinX + fpInsetX, fpMinZ + fpInsetZ],
            [fpMaxX - fpInsetX, fpMinZ + fpInsetZ],
            [fpMinX + fpInsetX, fpMaxZ - fpInsetZ],
            [fpMaxX - fpInsetX, fpMaxZ - fpInsetZ],
          ];

          let instGap = Infinity;
          let instSupport: string | null = null;

          for (let p = 0; p < instSamples.length; p++) {
            const [px, pz] = instSamples[p];
            tmpVec.set(px, iMinY + iLift, pz);
            raycaster.set(tmpVec, downDir);
            raycaster.near = 0;
            raycaster.far = 200;

            const hits = raycaster.intersectObjects(candidateMeshes, false);
            for (let h = 0; h < hits.length; h++) {
              const g = hits[h].distance - iLift;
              if (g < -Math.max(0.25, iH * 0.5)) continue;
              const clamped = Math.max(0, g);
              if (clamped < instGap) {
                instGap = clamped;
                instSupport = entityLabel(hits[h].object);
              }
              break;
            }
            if (instGap <= FLOATING_GAP_THRESHOLD) break;
          }

          if (instGap !== Infinity && instGap > worstGap) {
            worstGap = instGap;
            worstPos = [roundNum(tmpCenter.x, 3), roundNum(iMinY, 3), roundNum(tmpCenter.z, 3)];
            worstSupport = instSupport;
          }
        };

        const firstCount = validInsts[0].mesh.count;
        const allSameCount = validInsts.every((v) => v.mesh.count === firstCount);
        const combinedBox = new THREE.Box3();
        const lowestChildBox = new THREE.Box3();

        if (allSameCount) {
          const samples = Math.min(firstCount, 8);
          const step = Math.max(1, Math.floor(firstCount / samples));

          for (let idx = 0; idx < firstCount; idx += step) {
            combinedBox.makeEmpty();
            lowestChildBox.makeEmpty();
            let lowestMinY = Infinity;

            for (let m = 0; m < validInsts.length; m++) {
              const { mesh, geomBox } = validInsts[m];
              if (idx >= mesh.count) continue;
              mesh.getMatrixAt(idx, tmpInstMat);
              tmpWorldMat.multiplyMatrices(mesh.matrixWorld, tmpInstMat);
              tmpBox.copy(geomBox).applyMatrix4(tmpWorldMat);
              combinedBox.union(tmpBox);
              if (tmpBox.min.y < lowestMinY) {
                lowestMinY = tmpBox.min.y;
                lowestChildBox.copy(tmpBox);
              }
            }

            testInstanceBox(combinedBox, lowestChildBox);
          }
        } else {
          // Child InstancedMesh counts differ (e.g. 8 bench seats + 16 feet, or 20 trunks + 60 canopy tufts).
          // Find each child's lowest world footprint so elevated sub-parts aren't falsely flagged over base feet.
          const childMinYs: number[] = new Array(validInsts.length).fill(Infinity);
          let overallLowestMinY = Infinity;

          for (let m = 0; m < validInsts.length; m++) {
            const { mesh, geomBox } = validInsts[m];
            const probeSamples = Math.min(mesh.count, 64);
            const probeStep = Math.max(1, Math.floor(mesh.count / probeSamples));
            let cMinY = Infinity;
            for (let idx = 0; idx < mesh.count; idx += probeStep) {
              mesh.getMatrixAt(idx, tmpInstMat);
              tmpWorldMat.multiplyMatrices(mesh.matrixWorld, tmpInstMat);
              tmpBox.copy(geomBox).applyMatrix4(tmpWorldMat);
              if (tmpBox.min.y < cMinY) cMinY = tmpBox.min.y;
            }
            childMinYs[m] = cMinY;
            if (cMinY < overallLowestMinY) overallLowestMinY = cMinY;
          }

          const testedChild = new Uint8Array(validInsts.length);
          for (let m = 0; m < validInsts.length; m++) {
            if (testedChild[m]) continue;
            if (childMinYs[m] > overallLowestMinY + 0.05) continue;

            const baseCount = validInsts[m].mesh.count;
            const peerIndices: number[] = [];
            for (let k = 0; k < validInsts.length; k++) {
              if (validInsts[k].mesh.count === baseCount) {
                peerIndices.push(k);
                testedChild[k] = 1;
              }
            }

            const samples = Math.min(baseCount, 8);
            const step = Math.max(1, Math.floor(baseCount / samples));
            for (let idx = 0; idx < baseCount; idx += step) {
              combinedBox.makeEmpty();
              lowestChildBox.makeEmpty();
              let lowestMinY = Infinity;

              for (let p = 0; p < peerIndices.length; p++) {
                const { mesh, geomBox } = validInsts[peerIndices[p]];
                if (idx >= mesh.count) continue;
                mesh.getMatrixAt(idx, tmpInstMat);
                tmpWorldMat.multiplyMatrices(mesh.matrixWorld, tmpInstMat);
                tmpBox.copy(geomBox).applyMatrix4(tmpWorldMat);
                combinedBox.union(tmpBox);
                if (tmpBox.min.y < lowestMinY) {
                  lowestMinY = tmpBox.min.y;
                  lowestChildBox.copy(tmpBox);
                }
              }

              testInstanceBox(combinedBox, lowestChildBox);
            }
          }
        }

        if (worstGap > FLOATING_GAP_THRESHOLD && worstPos) {
          floating.push({
            name: ent.name,
            gapMeters: roundNum(worstGap, 4),
            position: worstPos,
            supportName: worstSupport,
          });
        }
        continue;
      }

      const minX = ent.box.min.x;
      const maxX = ent.box.max.x;
      const minZ = ent.box.min.z;
      const maxZ = ent.box.max.z;
      const minY = ent.box.min.y;
      const boxH = Math.max(0.01, ent.box.max.y - minY);
      const lift = Math.min(0.15, Math.max(0.05, boxH * 0.25));
      const rayY = minY + lift;

      const insetX = (maxX - minX) * 0.05;
      const insetZ = (maxZ - minZ) * 0.05;
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;

      const samplePoints: Array<[number, number]> = [
        [cx, cz],
        [minX + insetX, minZ + insetZ],
        [maxX - insetX, minZ + insetZ],
        [minX + insetX, maxZ - insetZ],
        [maxX - insetX, maxZ - insetZ],
      ];

      let minGap = Infinity;
      let closestSupportName: string | null = null;

      for (let p = 0; p < samplePoints.length; p++) {
        const [px, pz] = samplePoints[p];
        tmpVec.set(px, rayY, pz);
        raycaster.set(tmpVec, downDir);
        raycaster.near = 0;
        raycaster.far = 200;

        const hits = raycaster.intersectObjects(candidateMeshes, false);
        for (let h = 0; h < hits.length; h++) {
          const hit = hits[h];
          // Gap relative to entity bottom (negative means sunk slightly into support = grounded)
          const gap = hit.distance - lift;
          // Ignore hits way above the bottom (e.g. a roof or arch overhanging inside lift band)
          if (gap < -Math.max(0.25, boxH * 0.5)) continue;
          const clampedGap = Math.max(0, gap);
          if (clampedGap < minGap) {
            minGap = clampedGap;
            closestSupportName = entityLabel(hit.object);
          }
          break;
        }
        if (minGap <= FLOATING_GAP_THRESHOLD) break;
      }

      if (minGap !== Infinity && minGap > FLOATING_GAP_THRESHOLD) {
        ent.box.getCenter(tmpCenter);
        floating.push({
          name: ent.name,
          gapMeters: roundNum(minGap, 4),
          position: [
            roundNum(tmpCenter.x, 3),
            roundNum(minY, 3),
            roundNum(tmpCenter.z, 3),
          ],
          supportName: closestSupportName,
        });
      } else if (
        minGap === Infinity &&
        lowestSupportY !== Infinity &&
        (role === 'prop' || meta?.relation?.kind === 'groundedOn') &&
        minY - lowestSupportY > FLOATING_GAP_THRESHOLD
      ) {
        ent.box.getCenter(tmpCenter);
        floating.push({
          name: ent.name,
          gapMeters: roundNum(minY - lowestSupportY, 4),
          position: [
            roundNum(tmpCenter.x, 3),
            roundNum(minY, 3),
            roundNum(tmpCenter.z, 3),
          ],
          supportName: null,
        });
      }
    }

    // 2. Overlap checks between sibling entities (per-child-mesh, per-instance, and 15-axis SAT OBB narrow phase)
    const collisionPrimsCache = new Map<AuditedEntity, CollisionPrimitive[]>();

    const getEntityCollisionPrimitives = (ent: AuditedEntity): CollisionPrimitive[] => {
      const cached = collisionPrimsCache.get(ent);
      if (cached) return cached;

      const prims: CollisionPrimitive[] = [];
      for (let mIdx = 0; mIdx < ent.meshes.length; mIdx++) {
        const mesh = ent.meshes[mIdx];
        const geom = mesh.geometry;
        if (!geom) continue;
        if (!geom.boundingBox) geom.computeBoundingBox();
        if (!geom.boundingBox) continue;

        if (isInstancedMeshObject(mesh)) {
          for (let k = 0; k < mesh.count; k++) {
            mesh.getMatrixAt(k, tmpInstMat);
            tmpWorldMat.multiplyMatrices(mesh.matrixWorld, tmpInstMat);
            prims.push({
              box: geom.boundingBox.clone().applyMatrix4(tmpWorldMat),
              obb: extractOrientedBox(geom.boundingBox, tmpWorldMat),
            });
          }
        } else {
          prims.push({
            box: geom.boundingBox.clone().applyMatrix4(mesh.matrixWorld),
            obb: extractOrientedBox(geom.boundingBox, mesh.matrixWorld),
          });
        }
      }
      collisionPrimsCache.set(ent, prims);
      return prims;
    };

    for (let i = 0; i < entities.length; i++) {
      const a = entities[i];
      const roleA = a.meta?.role;
      if (
        a.meta?.allowOverlap === true ||
        roleA === 'terrain' ||
        roleA === 'water' ||
        roleA === 'atmosphere' ||
        roleA === 'foliage' ||
        roleA === 'collider'
      ) {
        continue;
      }

      for (let j = i + 1; j < entities.length; j++) {
        const b = entities[j];
        const roleB = b.meta?.role;
        if (
          b.meta?.allowOverlap === true ||
          roleB === 'terrain' ||
          roleB === 'water' ||
          roleB === 'atmosphere' ||
          roleB === 'foliage' ||
          roleB === 'collider'
        ) {
          continue;
        }

        if (isAncestorOrDescendant(a.object, b.object)) continue;
        if (areLinkedByRelation(a, b)) continue;

        const shapeA = a.meta?.boundsShape;
        const shapeB = b.meta?.boundsShape;

        // Fast broad-phase quick-reject using aggregate AABBs (respecting cylinder hulls)
        const broadDepth = shapeOverlapDepth(a.box, shapeA, b.box, shapeB);
        if (broadDepth <= OVERLAP_DEPTH_THRESHOLD) continue;

        // Narrow-phase per-child-mesh, per-instance, and 15-axis SAT OBB check so rotated walls,
        // diagonal alleys, overhanging eaves, arches, circular terraces, and scattered rings never false-positive
        const primsA = getEntityCollisionPrimitives(a);
        const primsB = getEntityCollisionPrimitives(b);
        let depth = 0;

        if (primsA.length === 0 || primsB.length === 0) {
          depth = broadDepth;
        } else {
          for (let ia = 0; ia < primsA.length; ia++) {
            const pa = primsA[ia];
            if (shapeOverlapDepth(pa.box, shapeA, b.box, shapeB) <= OVERLAP_DEPTH_THRESHOLD) {
              continue;
            }
            for (let ib = 0; ib < primsB.length; ib++) {
              const pb = primsB[ib];
              const d = shapeOverlapDepth(pa.box, shapeA, pb.box, shapeB, pa.obb, pb.obb);
              if (d > depth) depth = d;
            }
          }
        }

        if (depth > OVERLAP_DEPTH_THRESHOLD) {
          overlaps.push({
            a: a.name,
            b: b.name,
            depthMeters: roundNum(depth, 4),
          });
        }
      }
    }

    cachedFloatCount = floating.length;
    cachedOverlapCount = overlaps.length;
    lastSpatialScanMs = performance.now();

    return { floating, overlaps };
  }

  function runExposureAudit(): ExposureAudit {
    const rt = ensureAuditRT();
    const pixels = auditPixels!;
    const lums = auditLums!;

    const renderer = stage.renderer;
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    const prevBoundsVis = boundsGroup ? boundsGroup.visible : false;

    try {
      if (boundsGroup) boundsGroup.visible = false;
      renderer.setScissorTest(false);
      renderer.autoClear = true;

      // Render true post-processed HERO view into dedicated 160x90 target
      stage.renderHero(rt, AUDIT_W, AUDIT_H);
      renderer.readRenderTargetPixels(rt, 0, 0, AUDIT_W, AUDIT_H, pixels);
    } finally {
      if (boundsGroup) boundsGroup.visible = prevBoundsVis;
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
    }

    const total = AUDIT_W * AUDIT_H;
    let clippedWhite = 0;
    let crushedBlack = 0;

    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const r = pixels[idx] / 255;
      const g = pixels[idx + 1] / 255;
      const b = pixels[idx + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lums[i] = lum;
      if (lum > 0.98) clippedWhite++;
      if (lum < 0.03) crushedBlack++;
    }

    lums.sort();

    const p5 = lums[Math.min(total - 1, Math.floor(total * 0.05))];
    const p50 = lums[Math.min(total - 1, Math.floor(total * 0.5))];
    const p95 = lums[Math.min(total - 1, Math.floor(total * 0.95))];

    return {
      p5: roundNum(p5, 4),
      p50: roundNum(p50, 4),
      p95: roundNum(p95, 4),
      clippedWhitePct: roundNum((clippedWhite / total) * 100, 2),
      crushedBlackPct: roundNum((crushedBlack / total) * 100, 2),
    };
  }

  function runFramingAudit(): FramingAudit {
    const heroBox = computeContentBounds(true);
    if (heroBox.isEmpty()) {
      return { visibleCornerRatio: 0, viewportCoveragePct: 0, clippedEdges: [] };
    }

    stage.camera.updateMatrixWorld();
    stage.camera.updateProjectionMatrix();

    const { min, max } = heroBox;
    const corners = [
      new THREE.Vector3(min.x, min.y, min.z),
      new THREE.Vector3(max.x, min.y, min.z),
      new THREE.Vector3(min.x, max.y, min.z),
      new THREE.Vector3(max.x, max.y, min.z),
      new THREE.Vector3(min.x, min.y, max.z),
      new THREE.Vector3(max.x, min.y, max.z),
      new THREE.Vector3(min.x, max.y, max.z),
      new THREE.Vector3(max.x, max.y, max.z),
    ];

    let visibleCount = 0;
    const clipped = new Set<string>();
    let ndcMinX = Infinity;
    let ndcMaxX = -Infinity;
    let ndcMinY = Infinity;
    let ndcMaxY = -Infinity;
    let anyInFront = false;

    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      // Check view-space Z before NDC projection
      const viewZ = c.clone().applyMatrix4(stage.camera.matrixWorldInverse).z;
      const inFront = viewZ < -stage.camera.near;

      c.project(stage.camera);
      if (inFront) {
        anyInFront = true;
        ndcMinX = Math.min(ndcMinX, c.x);
        ndcMaxX = Math.max(ndcMaxX, c.x);
        ndcMinY = Math.min(ndcMinY, c.y);
        ndcMaxY = Math.max(ndcMaxY, c.y);
      }

      if (!inFront || c.z < -1) clipped.add('near');
      if (c.z > 1) clipped.add('far');
      if (c.x < -1) clipped.add('left');
      if (c.x > 1) clipped.add('right');
      if (c.y < -1) clipped.add('bottom');
      if (c.y > 1) clipped.add('top');

      if (
        inFront &&
        c.x >= -1 &&
        c.x <= 1 &&
        c.y >= -1 &&
        c.y <= 1 &&
        c.z >= -1 &&
        c.z <= 1
      ) {
        visibleCount++;
      }
    }

    let coveragePct = 0;
    if (anyInFront) {
      const cx0 = Math.max(-1, Math.min(1, ndcMinX));
      const cx1 = Math.max(-1, Math.min(1, ndcMaxX));
      const cy0 = Math.max(-1, Math.min(1, ndcMinY));
      const cy1 = Math.max(-1, Math.min(1, ndcMaxY));
      if (cx1 > cx0 && cy1 > cy0) {
        coveragePct = ((cx1 - cx0) * 0.5) * ((cy1 - cy0) * 0.5) * 100;
      }
    }

    if (framingMode === 'architectural' && coveragePct >= 18) {
      clipped.delete('bottom');
      clipped.delete('near');
    }

    return {
      visibleCornerRatio: roundNum(visibleCount / 8, 3),
      viewportCoveragePct: roundNum(Math.max(0, Math.min(100, coveragePct)), 1),
      clippedEdges: Array.from(clipped),
    };
  }

  function audit(): AuditReport {
    // Snapshot live frame telemetry before the tiny 160x90 auditRT render mutates stage.stats
    const perfSnapshot: StageStats = { ...stage.stats };
    const exposure = runExposureAudit();
    Object.assign(stage.stats, perfSnapshot);

    const { floating, overlaps } = runSpatialChecks();
    const framing = runFramingAudit();
    const perfWarnings = computePerfWarnings(perfSnapshot);
    const craftWarnings = computeSceneCraftWarnings(exposure);
    const warnings = [...perfWarnings, ...craftWarnings];
    const pass =
      floating.length === 0 &&
      overlaps.length === 0 &&
      exposure.clippedWhitePct < 25 &&
      exposure.crushedBlackPct < 60;

    updateHudText(true);

    return {
      pass,
      mode: activeMode,
      exposure,
      floating,
      overlaps,
      framing,
      perf: {
        ...perfSnapshot,
        budgetWarnings: [...perfWarnings],
      },
      warnings,
    };
  }

  // --- Bounds helpers management ---
  function clearBoundsHelpers(): void {
    if (boundsGroup) {
      for (const entry of boundsEntries) {
        entry.helper.dispose();
        boundsGroup.remove(entry.helper);
      }
      stage.scene.remove(boundsGroup);
      boundsGroup = null;
    }
    boundsEntries.length = 0;
  }

  function rebuildBoundsHelpers(): void {
    clearBoundsHelpers();
    const entities = collectAuditedEntities();
    boundsGroup = new THREE.Group();
    boundsGroup.name = '__StageblockBoundsHelpers';
    boundsGroup.userData.__stageblockHelper = true;

    for (const ent of entities) {
      const role = ent.meta?.role;
      if (role === 'atmosphere') continue;
      const color = (role && ROLE_COLORS[role]) ?? 0xcbd5e1;
      const box = ent.box.clone();
      const helper = new THREE.Box3Helper(box, new THREE.Color(color));
      helper.userData.__stageblockHelper = true;
      boundsGroup.add(helper);
      boundsEntries.push({ target: ent.object, helper, box });
    }

    stage.scene.add(boundsGroup);
  }

  function updateBoundsHelpers(): void {
    if (!boundsGroup) return;
    for (let i = 0; i < boundsEntries.length; i++) {
      const entry = boundsEntries[i];
      computeObjectBoxExcludingHelpers(entry.target, entry.box);
    }
  }

  // --- HTML HUD & Panel Border/Label Overlay ---
  function destroyOverlay(): void {
    if (overlayRoot && overlayRoot.parentElement) {
      overlayRoot.parentElement.removeChild(overlayRoot);
    }
    overlayRoot = null;
    hudBar = null;
    hudMetricsSpan = null;
    hudModeBadge = null;
    panelsLayer = null;
    compareRefPanel = null;
    lastOverlayKey = '';
  }

  function ensureOverlay(): void {
    if (overlayRoot || typeof document === 'undefined') return;
    const host = stage.renderer.domElement.parentElement ?? document.body;
    if (host !== document.body) {
      const computedPos = window.getComputedStyle(host).position;
      if (computedPos === 'static') {
        host.style.position = 'relative';
      }
    }

    overlayRoot = document.createElement('div');
    overlayRoot.dataset.stageblockLens = 'true';
    overlayRoot.style.cssText = [
      host === document.body ? 'position:fixed' : 'position:absolute',
      'inset:0',
      'pointer-events:none',
      'z-index:9999',
      'overflow:hidden',
      'user-select:none',
      'font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
    ].join(';');

    hudBar = document.createElement('div');
    hudBar.style.cssText = [
      'position:absolute',
      'top:0',
      'left:0',
      'right:0',
      `height:${HUD_HEIGHT}px`,
      'display:flex',
      'align-items:center',
      'justify-content:space-between',
      'padding:0 10px',
      'box-sizing:border-box',
      'background:rgba(10,12,16,0.88)',
      'border-bottom:1px solid rgba(255,255,255,0.18)',
      'color:#e6edf3',
      'font-size:11px',
      'line-height:1',
      'letter-spacing:0.02em',
      'white-space:nowrap',
    ].join(';');

    hudMetricsSpan = document.createElement('span');
    hudModeBadge = document.createElement('span');
    hudModeBadge.style.cssText = [
      'color:#93c5fd',
      'font-weight:600',
      'font-size:10px',
      'letter-spacing:0.08em',
      'text-transform:uppercase',
    ].join(';');

    hudBar.appendChild(hudMetricsSpan);
    hudBar.appendChild(hudModeBadge);
    overlayRoot.appendChild(hudBar);

    panelsLayer = document.createElement('div');
    panelsLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    overlayRoot.appendChild(panelsLayer);

    host.appendChild(overlayRoot);
  }

  function syncPanelOverlays(panels: PanelRect[], canvasH: number): void {
    ensureOverlay();
    if (!panelsLayer) return;

    const key = `${activeMode}:${canvasH}:${panels.map((p) => `${p.label}@${p.x},${p.y},${p.w},${p.h}`).join('|')}`;
    if (key === lastOverlayKey) return;
    lastOverlayKey = key;

    panelsLayer.innerHTML = '';

    for (const p of panels) {
      const topCss = canvasH - (p.y + p.h);
      const frame = document.createElement('div');
      frame.style.cssText = [
        'position:absolute',
        `left:${p.x}px`,
        `top:${topCss}px`,
        `width:${p.w}px`,
        `height:${p.h}px`,
        'box-sizing:border-box',
        'border:1px solid rgba(255,255,255,0.22)',
        'pointer-events:none',
      ].join(';');

      const badge = document.createElement('div');
      badge.textContent = p.label;
      badge.style.cssText = [
        'position:absolute',
        'top:0',
        'left:0',
        'padding:3px 7px',
        'background:rgba(10,12,16,0.84)',
        'color:#f8fafc',
        'font-size:10px',
        'font-weight:700',
        'line-height:1',
        'letter-spacing:0.09em',
        'border-right:1px solid rgba(255,255,255,0.2)',
        'border-bottom:1px solid rgba(255,255,255,0.2)',
      ].join(';');

      frame.appendChild(badge);
      panelsLayer.appendChild(frame);
    }
  }

  function updateHudText(force = false): void {
    if (!hudMetricsSpan || !hudModeBadge) return;
    const now = performance.now();
    if (!force && now - lastHudUpdateMs < 250) return;
    lastHudUpdateMs = now;

    if (now - lastSpatialScanMs > 2000 || lastSpatialScanMs === 0) {
      runSpatialChecks();
    }

    const s = stage.stats;
    const perfWarnings = computePerfWarnings(s);
    const auditColor = cachedFloatCount === 0 && cachedOverlapCount === 0 ? '#4ade80' : '#fbbf24';
    const metricsEl = hudMetricsSpan;
    if (typeof metricsEl.replaceChildren === 'function') {
      metricsEl.replaceChildren();
    } else {
      metricsEl.textContent = '';
    }
    const appendSpan = (text: string, css?: string, title?: string): void => {
      const span = document.createElement('span');
      span.textContent = text;
      if (css) span.style.cssText = css;
      if (title !== undefined) span.setAttribute('title', title);
      metricsEl.appendChild(span);
    };
    const appendSep = (): void => {
      appendSpan(' | ', 'opacity:0.45');
    };

    appendSpan(`${s.avgFps.toFixed(1)} FPS`);
    appendSep();
    appendSpan(`rAF ${s.rafFrameMs.toFixed(1)}ms`);
    appendSep();
    appendSpan(`CPU ${s.cpuRenderMs.toFixed(1)}ms`);
    if (s.gpuRenderMs !== null) {
      appendSep();
      appendSpan(`GPU ${s.gpuRenderMs.toFixed(1)}ms`);
    }
    appendSep();
    appendSpan(`${s.drawCalls} calls (${s.passes} passes)`);
    appendSep();
    appendSpan(`${formatTris(s.triangles)} tris`);
    appendSep();
    appendSpan(
      `Audit: ${cachedFloatCount} float, ${cachedOverlapCount} overlap`,
      `color:${auditColor}`,
    );
    if (perfWarnings.length > 0) {
      appendSep();
      appendSpan(
        `${perfWarnings.length} perf warn`,
        'color:#fbbf24',
        perfWarnings.join(' ; '),
      );
    }

    if (activeMode) {
      const sectionSuffix =
        interiorSectionEnabled && (activeMode === 'sheet' || activeMode === 'ortho')
          ? ' [SECTION]'
          : '';
      hudModeBadge.textContent = `LENS: ${activeMode}${sectionSuffix}`;
    } else {
      hudModeBadge.textContent = '';
    }
  }

  // --- Shared Panel Rendering Helpers ---
  function renderHeroToBlit(panel: PanelRect): void {
    const renderer = stage.renderer;
    const rt = ensureHeroRT(panel.w, panel.h);
    ensureBlitResources();

    const prevAspect = stage.camera.aspect;
    const targetAspect = panel.w / Math.max(1, panel.h);
    const aspectChanged = Math.abs(prevAspect - targetAspect) > 1e-4;

    if (aspectChanged) {
      stage.camera.aspect = targetAspect;
      stage.camera.updateProjectionMatrix();
    }

    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    try {
      renderer.setScissorTest(false);
      renderer.autoClear = true;
      stage.renderHero(rt, panel.w, panel.h);
    } finally {
      if (aspectChanged) {
        stage.camera.aspect = prevAspect;
        stage.camera.updateProjectionMatrix();
      }
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
    }

    blitMaterial!.uniforms.tMap.value = rt.texture;
  }

  function blitHeroIntoPanel(panel: PanelRect): void {
    const renderer = stage.renderer;
    renderer.setRenderTarget(null);
    renderer.setViewport(panel.x, panel.y, panel.w, panel.h);
    renderer.setScissor(panel.x, panel.y, panel.w, panel.h);
    renderer.render(blitScene!, blitCamera!);
  }

  function renderClayIntoPanel(panel: PanelRect): void {
    const renderer = stage.renderer;
    const scene = stage.scene;
    const camera = stage.camera;
    const clay = ensureClayMaterial();

    const prevAspect = camera.aspect;
    const prevOverride = scene.overrideMaterial;
    const prevFog = scene.fog;
    const prevBackground = scene.background;
    const hiddenSky = collectHiddenAtmosphere(true);

    try {
      scene.userData.__stageblockSheetPass = true;
      camera.aspect = panel.w / Math.max(1, panel.h);
      camera.updateProjectionMatrix();
      scene.overrideMaterial = clay;
      scene.fog = null;
      scene.background = clayBackdrop;

      renderer.setRenderTarget(null);
      renderer.setViewport(panel.x, panel.y, panel.w, panel.h);
      renderer.setScissor(panel.x, panel.y, panel.w, panel.h);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
    } finally {
      scene.userData.__stageblockSheetPass = false;
      scene.overrideMaterial = prevOverride;
      scene.fog = prevFog;
      scene.background = prevBackground;
      restoreObjectsVisible(hiddenSky);
      camera.aspect = prevAspect;
      camera.updateProjectionMatrix();
    }
  }

  function renderOrthoIntoPanel(
    panel: PanelRect,
    cam: THREE.OrthographicCamera,
    bounds: THREE.Box3,
    axis: 'front' | 'side' | 'top'
  ): void {
    const renderer = stage.renderer;
    const scene = stage.scene;
    const prevFog = scene.fog;
    const prevBackground = scene.background;
    const prevClippingPlanes = renderer.clippingPlanes;
    const prevLocalClipping = renderer.localClippingEnabled;
    const hiddenSky = collectHiddenAtmosphere(false);

    try {
      scene.userData.__stageblockSheetPass = true;
      fitOrthoCamera(cam, bounds, axis, panel.w / Math.max(1, panel.h));
      scene.fog = null;
      scene.background = orthoBackdrop;

      if (interiorSectionEnabled) {
        bounds.getCenter(tmpCenter);
        bounds.getSize(tmpBoxSize);
        if (axis === 'top') {
          sectionPlane.set(sectionTopNormal, tmpCenter.y + tmpBoxSize.y * 0.28);
        } else if (axis === 'front') {
          sectionPlane.set(sectionFrontNormal, tmpCenter.z + tmpBoxSize.z * 0.08);
        } else {
          sectionPlane.set(sectionSideNormal, tmpCenter.x + tmpBoxSize.x * 0.08);
        }
        renderer.clippingPlanes =
          prevClippingPlanes.length > 0 ? [...prevClippingPlanes, sectionPlane] : sectionPlaneList;
      }

      renderer.setRenderTarget(null);
      renderer.setViewport(panel.x, panel.y, panel.w, panel.h);
      renderer.setScissor(panel.x, panel.y, panel.w, panel.h);
      renderer.clear(true, true, true);
      renderer.render(scene, cam);
    } finally {
      scene.userData.__stageblockSheetPass = false;
      renderer.clippingPlanes = prevClippingPlanes;
      renderer.localClippingEnabled = prevLocalClipping;
      scene.fog = prevFog;
      scene.background = prevBackground;
      restoreObjectsVisible(hiddenSky);
    }
  }

  // --- Render Overrides per Mode ---
  function renderSheetFrame(): void {
    const renderer = stage.renderer;
    renderer.getSize(tmpSize);
    const W = Math.max(2, Math.floor(tmpSize.x));
    const H = Math.max(HUD_HEIGHT + 4, Math.floor(tmpSize.y));
    const H_avail = Math.max(2, H - HUD_HEIGHT);

    // Proportional layout: exact 1280x720 spec -> HERO 800x450, FRONT 400x242, SIDE 400x242, CLAY 480x346, TOP 480x346
    const W_left = Math.max(2, Math.min(W - 1, Math.round((W * 800) / 1280)));
    const W_right = Math.max(1, W - W_left);
    const H_hero = Math.max(1, Math.min(H_avail - 1, Math.round((H * 450) / 720)));
    const H_bot = Math.max(1, H_avail - H_hero);
    const W_front = Math.max(1, Math.floor(W_left / 2));
    const W_side = Math.max(1, W_left - W_front);
    const H_right_bot = Math.max(1, Math.floor(H_avail / 2));
    const H_right_top = Math.max(1, H_avail - H_right_bot);

    const heroPanel: PanelRect = { label: 'HERO', x: 0, y: H_bot, w: W_left, h: H_hero };
    const frontPanel: PanelRect = { label: 'FRONT', x: 0, y: 0, w: W_front, h: H_bot };
    const sidePanel: PanelRect = { label: 'SIDE', x: W_front, y: 0, w: W_side, h: H_bot };
    const clayPanel: PanelRect = { label: 'CLAY', x: W_left, y: H_right_bot, w: W_right, h: H_right_top };
    const topPanel: PanelRect = { label: 'TOP', x: W_left, y: 0, w: W_right, h: H_right_bot };

    // 1. Render full post-processed HERO offscreen into heroRT BEFORE touching scissor/screen
    renderHeroToBlit(heroPanel);

    // Snapshot Hero telemetry before auxiliary sheet panels render
    const heroStatsSnapshot: StageStats = { ...stage.stats };

    // 2. Fit orthographic cameras around scene content (ignoring sky domes & huge planes)
    const contentBounds = computeContentBounds(false);

    // 3. Composite all 5 panels onto main canvas cleanly with scissor isolation
    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(tmpClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(0x0b0d12, 1);
      renderer.clear(true, true, true);

      renderer.autoClear = false;
      renderer.setScissorTest(true);

      blitHeroIntoPanel(heroPanel);
      renderClayIntoPanel(clayPanel);
      renderOrthoIntoPanel(topPanel, orthoTop, contentBounds, 'top');
      renderOrthoIntoPanel(frontPanel, orthoFront, contentBounds, 'front');
      renderOrthoIntoPanel(sidePanel, orthoSide, contentBounds, 'side');
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(tmpClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
    }

    // Keep HUD displaying Hero pass metrics (not inflated by diagnostic ortho passes)
    Object.assign(stage.stats, heroStatsSnapshot);

    syncPanelOverlays([heroPanel, clayPanel, topPanel, frontPanel, sidePanel], H);
    updateHudText();
  }

  function renderOrthoQuadFrame(): void {
    const renderer = stage.renderer;
    renderer.getSize(tmpSize);
    const W = Math.max(2, Math.floor(tmpSize.x));
    const H = Math.max(HUD_HEIGHT + 4, Math.floor(tmpSize.y));
    const H_avail = Math.max(2, H - HUD_HEIGHT);

    const W_l = Math.max(1, Math.floor(W / 2));
    const W_r = Math.max(1, W - W_l);
    const H_b = Math.max(1, Math.floor(H_avail / 2));
    const H_t = Math.max(1, H_avail - H_b);

    const heroPanel: PanelRect = { label: 'HERO', x: 0, y: H_b, w: W_l, h: H_t };
    const topPanel: PanelRect = { label: 'TOP', x: W_l, y: H_b, w: W_r, h: H_t };
    const frontPanel: PanelRect = { label: 'FRONT', x: 0, y: 0, w: W_l, h: H_b };
    const sidePanel: PanelRect = { label: 'SIDE', x: W_l, y: 0, w: W_r, h: H_b };

    renderHeroToBlit(heroPanel);
    const heroStatsSnapshot: StageStats = { ...stage.stats };
    const contentBounds = computeContentBounds(false);

    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(tmpClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(0x0b0d12, 1);
      renderer.clear(true, true, true);

      renderer.autoClear = false;
      renderer.setScissorTest(true);

      blitHeroIntoPanel(heroPanel);
      renderOrthoIntoPanel(topPanel, orthoTop, contentBounds, 'top');
      renderOrthoIntoPanel(frontPanel, orthoFront, contentBounds, 'front');
      renderOrthoIntoPanel(sidePanel, orthoSide, contentBounds, 'side');
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(tmpClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
    }

    Object.assign(stage.stats, heroStatsSnapshot);

    syncPanelOverlays([heroPanel, topPanel, frontPanel, sidePanel], H);
    updateHudText();
  }

  function ensureCompareRefPanel(W: number, H: number, W_left: number): void {
    ensureOverlay();
    if (!overlayRoot) return;
    if (!compareRefPanel) {
      compareRefPanel = document.createElement('div');
      compareRefPanel.style.cssText = [
        'position:absolute',
        `top:${HUD_HEIGHT}px`,
        'right:0',
        'bottom:0',
        'box-sizing:border-box',
        'background:#0b0d12',
        'border-left:1px solid rgba(255,255,255,0.22)',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'overflow:hidden',
      ].join(';');

      const badge = document.createElement('div');
      badge.textContent = 'REFERENCE';
      badge.style.cssText = [
        'position:absolute',
        'top:0',
        'left:0',
        'padding:3px 7px',
        'background:rgba(10,12,16,0.84)',
        'color:#f8fafc',
        'font-size:10px',
        'font-weight:700',
        'line-height:1',
        'letter-spacing:0.09em',
        'border-right:1px solid rgba(255,255,255,0.2)',
        'border-bottom:1px solid rgba(255,255,255,0.2)',
        'z-index:2',
      ].join(';');
      compareRefPanel.appendChild(badge);

      if (referenceImageUrl) {
        const img = document.createElement('img');
        img.src = referenceImageUrl;
        img.alt = 'Reference comparison image';
        img.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;';
        compareRefPanel.appendChild(img);
      } else {
        const msg = document.createElement('div');
        msg.textContent = 'Pass ?ref=<image-url> or opts.referenceImageUrl to compare';
        msg.style.cssText = 'color:#94a3b8;font-size:11px;padding:16px;text-align:center;';
        compareRefPanel.appendChild(msg);
      }
      overlayRoot.appendChild(compareRefPanel);
    }
    compareRefPanel.style.left = `${W_left}px`;
    compareRefPanel.style.width = `${Math.max(1, W - W_left)}px`;
    compareRefPanel.style.height = `${Math.max(1, H - HUD_HEIGHT)}px`;
  }

  function renderCompareFrame(): void {
    const renderer = stage.renderer;
    renderer.getSize(tmpSize);
    const W = Math.max(2, Math.floor(tmpSize.x));
    const H = Math.max(HUD_HEIGHT + 4, Math.floor(tmpSize.y));
    const H_avail = Math.max(2, H - HUD_HEIGHT);
    const W_left = Math.max(1, Math.floor(W / 2));

    const heroPanel: PanelRect = { label: 'HERO RENDER', x: 0, y: 0, w: W_left, h: H_avail };
    renderHeroToBlit(heroPanel);
    const heroStatsSnapshot: StageStats = { ...stage.stats };

    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(tmpClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(0x0b0d12, 1);
      renderer.clear(true, true, true);

      renderer.autoClear = false;
      renderer.setScissorTest(true);
      blitHeroIntoPanel(heroPanel);
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(tmpClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
    }

    Object.assign(stage.stats, heroStatsSnapshot);
    syncPanelOverlays([heroPanel], H);
    ensureCompareRefPanel(W, H, W_left);
    updateHudText();
  }

  function renderClayFullFrame(): void {
    const renderer = stage.renderer;
    renderer.getSize(tmpSize);
    const W = Math.max(2, Math.floor(tmpSize.x));
    const H = Math.max(HUD_HEIGHT + 2, Math.floor(tmpSize.y));
    const panel: PanelRect = { label: 'CLAY', x: 0, y: 0, w: W, h: H - HUD_HEIGHT };

    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(tmpClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(0x0b0d12, 1);
      renderer.clear(true, true, true);

      renderer.autoClear = false;
      renderer.setScissorTest(true);
      renderClayIntoPanel(panel);
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(tmpClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
    }

    syncPanelOverlays([panel], H);
    updateHudText();
  }

  function renderDiagnosticIntoPanel(panel: PanelRect, mode: DiagnosticMode): void {
    const renderer = stage.renderer;
    const scene = stage.scene;
    const camera = stage.camera;

    const prevAspect = camera.aspect;
    const prevOverride = scene.overrideMaterial;
    const prevFog = scene.fog;
    const prevBackground = scene.background;
    const prevToneMapping = renderer.toneMapping;
    const hiddenSky = collectHiddenAtmosphere(true);
    const savedMaterials: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> =
      [];

    try {
      scene.userData.__stageblockSheetPass = true;
      camera.aspect = panel.w / Math.max(1, panel.h);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      scene.fog = null;
      renderer.toneMapping = THREE.NoToneMapping;

      if (mode === 'depth') {
        const mat = ensureDepthMaterial();
        const nearVal = Math.max(0.01, camera.near);
        let farVal = Math.max(nearVal + 2.0, camera.far);
        const contentBounds = computeContentBounds(false);
        if (!contentBounds.isEmpty()) {
          const { min, max } = contentBounds;
          let maxCornerDist = 0;
          const corners: Array<[number, number, number]> = [
            [min.x, min.y, min.z],
            [max.x, min.y, min.z],
            [min.x, max.y, min.z],
            [max.x, max.y, min.z],
            [min.x, min.y, max.z],
            [max.x, min.y, max.z],
            [min.x, max.y, max.z],
            [max.x, max.y, max.z],
          ];
          for (let i = 0; i < corners.length; i++) {
            tmpVec.set(corners[i][0], corners[i][1], corners[i][2]);
            const d = tmpVec.distanceTo(camera.position);
            if (d > maxCornerDist) maxCornerDist = d;
          }
          if (maxCornerDist > 0.1) {
            farVal = THREE.MathUtils.clamp(maxCornerDist * 1.35, nearVal + 2.0, camera.far);
          }
        }
        mat.uniforms.uNear.value = nearVal;
        mat.uniforms.uFar.value = farVal;
        scene.overrideMaterial = mat;
        scene.background = depthBackdrop;
      } else if (mode === 'normals') {
        scene.overrideMaterial = ensureNormalsMaterial();
        scene.background = diagBackdrop;
      } else {
        scene.overrideMaterial = null;
        scene.background = diagBackdrop;
        scene.traverse((obj) => {
          if (!isMeshObject(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
          const orig = obj.material;
          if (!orig) return;
          savedMaterials.push({ mesh: obj, material: orig });
          if (Array.isArray(orig)) {
            obj.material = orig.map((m) =>
              mode === 'albedo' ? getAlbedoProxyMaterial(m) : getRoughnessProxyMaterial(m),
            );
          } else {
            obj.material =
              mode === 'albedo' ? getAlbedoProxyMaterial(orig) : getRoughnessProxyMaterial(orig);
          }
        });
      }

      renderer.setRenderTarget(null);
      renderer.setViewport(panel.x, panel.y, panel.w, panel.h);
      renderer.setScissor(panel.x, panel.y, panel.w, panel.h);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
    } finally {
      for (let i = 0; i < savedMaterials.length; i++) {
        savedMaterials[i].mesh.material = savedMaterials[i].material;
      }
      scene.userData.__stageblockSheetPass = false;
      scene.overrideMaterial = prevOverride;
      scene.fog = prevFog;
      scene.background = prevBackground;
      renderer.toneMapping = prevToneMapping;
      restoreObjectsVisible(hiddenSky);
      camera.aspect = prevAspect;
      camera.updateProjectionMatrix();
    }
  }

  function renderDiagnosticFullFrame(mode: DiagnosticMode): void {
    const renderer = stage.renderer;
    renderer.getSize(tmpSize);
    const W = Math.max(2, Math.floor(tmpSize.x));
    const H = Math.max(HUD_HEIGHT + 2, Math.floor(tmpSize.y));
    const panel: PanelRect = {
      label: mode.toUpperCase(),
      x: 0,
      y: 0,
      w: W,
      h: H - HUD_HEIGHT,
    };

    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(tmpClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(0x0b0d12, 1);
      renderer.clear(true, true, true);

      renderer.autoClear = false;
      renderer.setScissorTest(true);
      renderDiagnosticIntoPanel(panel, mode);
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(tmpClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
    }

    syncPanelOverlays([panel], H);
    updateHudText();
  }

  function renderCurrentModeFrame(): void {
    if (disposed) return;
    if (activeMode === 'sheet') {
      renderSheetFrame();
    } else if (activeMode === 'ortho') {
      renderOrthoQuadFrame();
    } else if (activeMode === 'clay') {
      renderClayFullFrame();
    } else if (activeMode === 'compare') {
      renderCompareFrame();
    } else if (
      activeMode === 'depth' ||
      activeMode === 'normals' ||
      activeMode === 'albedo' ||
      activeMode === 'roughness'
    ) {
      renderDiagnosticFullFrame(activeMode);
    } else if (typeof stage.renderHero === 'function') {
      stage.renderHero();
    }
  }

  // --- v3.0 Live Bridge API Helpers ---
  function findObjectByName(name: string): THREE.Object3D | null {
    const query = name.trim();
    if (!query) return null;
    const lower = query.toLowerCase();

    const entities = collectAuditedEntities(true);
    // 1. Exact entity match
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.name === query || e.object.name === query || e.object.uuid === query) {
        return e.object;
      }
    }
    // 2. Case-insensitive exact entity match
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.name.toLowerCase() === lower || e.object.name.toLowerCase() === lower) {
        return e.object;
      }
    }
    // 3. Exact or case-insensitive exact scene object match (including groups/lights)
    let ciExactObj: THREE.Object3D | null = null;
    let partialObj: THREE.Object3D | null = null;
    let exactObj: THREE.Object3D | null = null;
    stage.scene.traverse((obj) => {
      if (obj === stage.scene || isHelperObject(obj)) return;
      const lbl = entityLabel(obj);
      if (obj.name === query || lbl === query || obj.uuid === query) {
        if (!exactObj) exactObj = obj;
      } else if (obj.name.toLowerCase() === lower || lbl.toLowerCase() === lower) {
        if (!ciExactObj) ciExactObj = obj;
      } else if (
        obj.name.toLowerCase().includes(lower) ||
        lbl.toLowerCase().includes(lower)
      ) {
        if (!partialObj) partialObj = obj;
      }
    });
    if (exactObj) return exactObj;
    if (ciExactObj) return ciExactObj;

    // 4. Case-insensitive partial entity match
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.name.toLowerCase().includes(lower) || e.object.name.toLowerCase().includes(lower)) {
        return e.object;
      }
    }
    return partialObj;
  }

  function resolveOwningEntityRoot(obj: THREE.Object3D): THREE.Object3D {
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== stage.scene) {
      if (getOwnMeta(cur)) return cur;
      cur = cur.parent;
    }
    return obj;
  }

  function getSceneGraph(): SceneGraphSummary {
    stage.scene.updateMatrixWorld(true);
    const audited = collectAuditedEntities(true);

    const materialMap = new Map<THREE.Material, SceneGraphMaterialSummary>();
    const materialNameFor = (mat: THREE.Material): string =>
      mat.name && mat.name.trim().length > 0 ? mat.name : `${mat.type}#${mat.uuid.slice(0, 6)}`;

    const recordMaterial = (mat: THREE.Material): string => {
      const mName = materialNameFor(mat);
      if (!materialMap.has(mat)) {
        const std = mat as THREE.MeshStandardMaterial & {
          color?: THREE.Color;
          roughness?: number;
          metalness?: number;
          emissive?: THREE.Color;
          emissiveIntensity?: number;
          map?: THREE.Texture | null;
          normalMap?: THREE.Texture | null;
          roughnessMap?: THREE.Texture | null;
        };
        materialMap.set(mat, {
          name: mName,
          uuid: mat.uuid,
          type: mat.type,
          color: std.color instanceof THREE.Color ? `#${std.color.getHexString()}` : null,
          roughness: typeof std.roughness === 'number' ? roundNum(std.roughness, 4) : null,
          metalness: typeof std.metalness === 'number' ? roundNum(std.metalness, 4) : null,
          emissive: std.emissive instanceof THREE.Color ? `#${std.emissive.getHexString()}` : null,
          emissiveIntensity:
            typeof std.emissiveIntensity === 'number' ? roundNum(std.emissiveIntensity, 4) : null,
          hasMap: Boolean(std.map),
          hasNormalMap: Boolean(std.normalMap),
          hasRoughnessMap: Boolean(std.roughnessMap),
          hasShaderHooks: hasStageblockShaderHook(mat),
        });
      }
      return mName;
    };

    const entities: SceneGraphNode[] = audited.map((ent) => {
      const matNames = new Set<string>();
      for (let m = 0; m < ent.meshes.length; m++) {
        const meshMat = ent.meshes[m].material;
        const arr = Array.isArray(meshMat) ? meshMat : [meshMat];
        for (let k = 0; k < arr.length; k++) {
          if (arr[k]) matNames.add(recordMaterial(arr[k]));
        }
      }
      const obj = ent.object;
      return {
        name: ent.name,
        uuid: obj.uuid,
        type: obj.type,
        role: ent.meta?.role ?? null,
        visible: obj.visible,
        position: [
          roundNum(obj.position.x, 4),
          roundNum(obj.position.y, 4),
          roundNum(obj.position.z, 4),
        ],
        rotation: [
          roundNum(obj.rotation.x, 4),
          roundNum(obj.rotation.y, 4),
          roundNum(obj.rotation.z, 4),
        ],
        scale: [
          roundNum(obj.scale.x, 4),
          roundNum(obj.scale.y, 4),
          roundNum(obj.scale.z, 4),
        ],
        bounds: summarizeBox(ent.box),
        meshCount: ent.meshes.length,
        materials: Array.from(matNames),
      };
    });

    const lights: SceneGraphLightSummary[] = [];
    stage.scene.traverse((obj) => {
      if (isHelperObject(obj)) return;
      if ((obj as THREE.Light).isLight === true) {
        const light = obj as THREE.Light;
        lights.push({
          name: entityLabel(light),
          type: light.type,
          color: `#${light.color.getHexString()}`,
          intensity: roundNum(light.intensity, 4),
          visible: light.visible,
          position: [
            roundNum(light.position.x, 4),
            roundNum(light.position.y, 4),
            roundNum(light.position.z, 4),
          ],
        });
      }
    });

    return {
      entities,
      lights,
      camera: {
        position: [
          roundNum(stage.camera.position.x, 3),
          roundNum(stage.camera.position.y, 3),
          roundNum(stage.camera.position.z, 3),
        ],
        target: [
          roundNum(currentCamTarget[0], 3),
          roundNum(currentCamTarget[1], 3),
          roundNum(currentCamTarget[2], 3),
        ],
        fov: roundNum(stage.camera.fov, 2),
        near: roundNum(stage.camera.near, 4),
        far: roundNum(stage.camera.far, 2),
      },
      stage: {
        exposure: roundNum(stage.renderer.toneMappingExposure, 4),
      },
      stats: { ...stage.stats },
      materials: Array.from(materialMap.values()),
    };
  }

  function patch(delta: StageblockLivePatch): PatchApplyResult {
    const applied: string[] = [];
    const warnings: string[] = [];
    if (disposed || !delta || typeof delta !== 'object') {
      return { applied, warnings };
    }

    // 1. Stage post-processing & tone-mapping mutations
    if (delta.stage) {
      const s = delta.stage;
      if (typeof s.exposure === 'number' && Number.isFinite(s.exposure)) {
        const exp = Math.max(0.01, s.exposure);
        stage.renderer.toneMappingExposure = exp;
        if (stage.gradePass?.uniforms?.uExposure) {
          stage.gradePass.uniforms.uExposure.value = exp;
        }
        applied.push('stage.exposure');
      }
      if (typeof s.bloomStrength === 'number' && Number.isFinite(s.bloomStrength)) {
        const strength = Math.max(0, s.bloomStrength);
        if (stage.bloomPass) {
          stage.bloomPass.strength = strength;
          if (stage.gradePass && typeof stage.gradePass.setBloom === 'function') {
            stage.gradePass.setBloom(stage.bloomPass.texture, strength);
          }
          applied.push('stage.bloomStrength');
        } else if (stage.gradePass?.uniforms?.uBloomStrength) {
          stage.gradePass.uniforms.uBloomStrength.value = strength;
          applied.push('stage.bloomStrength');
        } else {
          warnings.push('stage.bloomStrength skipped: bloomPass is disabled on this stage');
        }
      }
      if (typeof s.bloomThreshold === 'number' && Number.isFinite(s.bloomThreshold)) {
        if (stage.bloomPass) {
          stage.bloomPass.threshold = Math.max(0, s.bloomThreshold);
          applied.push('stage.bloomThreshold');
        } else {
          warnings.push('stage.bloomThreshold skipped: bloomPass is disabled on this stage');
        }
      }
      if (s.lut !== undefined) {
        if (typeof stage.setLut === 'function') {
          stage.setLut(s.lut, s.lutIntensity);
          currentLutPreset = s.lut;
          applied.push('stage.lut');
        } else {
          warnings.push('stage.lut skipped: stage.setLut unavailable');
        }
      } else if (typeof s.lutIntensity === 'number' && Number.isFinite(s.lutIntensity)) {
        if (typeof stage.setLutIntensity === 'function') {
          stage.setLutIntensity(s.lutIntensity);
          applied.push('stage.lutIntensity');
        }
      }
      if (s.optical && typeof s.optical === 'object') {
        if (stage.gradePass && typeof stage.gradePass.setOpticalOptions === 'function') {
          stage.gradePass.setOpticalOptions(s.optical);
          applied.push('stage.optical');
        } else {
          warnings.push('stage.optical skipped: gradePass unavailable');
        }
      }
    }

    // 2. Sky mutations (when opts.sky is wired)
    if (delta.sky) {
      if (typeof delta.sky.time === 'number' && Number.isFinite(delta.sky.time)) {
        const clampedTime = THREE.MathUtils.clamp(delta.sky.time, 0, 1);
        if (opts?.sky && typeof opts.sky.setTime === 'function') {
          opts.sky.setTime(clampedTime);
          currentSkyTime = clampedTime;
          applied.push('sky.time');
        } else {
          warnings.push('sky.time skipped: pass opts.sky to attachDirectorLens()');
        }
      }
      if (
        typeof delta.sky.cloudCoverage === 'number' &&
        Number.isFinite(delta.sky.cloudCoverage)
      ) {
        const cov = THREE.MathUtils.clamp(delta.sky.cloudCoverage, 0, 1);
        if (opts?.sky && typeof opts.sky.setClouds === 'function') {
          opts.sky.setClouds({ enabled: true, coverage: cov });
          currentCloudCoverage = cov;
          applied.push('sky.cloudCoverage');
        } else {
          warnings.push('sky.cloudCoverage skipped: opts.sky.setClouds unavailable');
        }
      }
    }

    // 3. Camera mutations
    if (delta.camera) {
      const c = delta.camera;
      const nextPos: [number, number, number] = c.position
        ? [c.position[0], c.position[1], c.position[2]]
        : [stage.camera.position.x, stage.camera.position.y, stage.camera.position.z];
      const nextTarget: [number, number, number] = c.target
        ? [c.target[0], c.target[1], c.target[2]]
        : [...currentCamTarget];
      const nextFov =
        typeof c.fov === 'number' && Number.isFinite(c.fov)
          ? THREE.MathUtils.clamp(c.fov, 10, 120)
          : undefined;
      currentCamTarget = [...nextTarget];
      if (typeof stage.setCameraOverride === 'function') {
        stage.setCameraOverride({
          position: nextPos,
          target: nextTarget,
          ...(nextFov !== undefined ? { fov: nextFov } : {}),
        });
      } else {
        stage.camera.position.set(nextPos[0], nextPos[1], nextPos[2]);
        if (nextFov !== undefined) {
          stage.camera.fov = nextFov;
          stage.camera.updateProjectionMatrix();
        }
        stage.camera.lookAt(nextTarget[0], nextTarget[1], nextTarget[2]);
        stage.camera.updateMatrixWorld();
      }
      applied.push('camera');
    }

    // 4. Entity transform & visibility mutations
    if (delta.entities) {
      for (const [key, entDelta] of Object.entries(delta.entities)) {
        if (!entDelta || typeof entDelta !== 'object') continue;
        const target = findObjectByName(key);
        if (!target) {
          warnings.push(`Entity "${key}" not found`);
          continue;
        }
        if (Array.isArray(entDelta.position) && entDelta.position.length === 3) {
          target.position.set(entDelta.position[0], entDelta.position[1], entDelta.position[2]);
        }
        if (Array.isArray(entDelta.rotation) && entDelta.rotation.length === 3) {
          target.rotation.set(entDelta.rotation[0], entDelta.rotation[1], entDelta.rotation[2]);
        }
        if (Array.isArray(entDelta.scale) && entDelta.scale.length === 3) {
          target.scale.set(entDelta.scale[0], entDelta.scale[1], entDelta.scale[2]);
        }
        if (typeof entDelta.visible === 'boolean') {
          target.visible = entDelta.visible;
        }
        target.updateMatrixWorld(true);
        applied.push(`entities.${key}`);
      }
    }

    // 5. Material property mutations
    if (delta.materials) {
      const allMaterials: Array<{ mat: THREE.Material; label: string; ownerName: string }> = [];
      const seenMat = new Set<THREE.Material>();
      stage.scene.traverse((obj) => {
        if (!isMeshObject(obj) || isHelperObject(obj)) return;
        const ownerName = entityLabel(resolveOwningEntityRoot(obj));
        const arr = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < arr.length; i++) {
          const m = arr[i];
          if (!m || seenMat.has(m)) continue;
          seenMat.add(m);
          const lbl =
            m.name && m.name.trim().length > 0 ? m.name : `${m.type}#${m.uuid.slice(0, 6)}`;
          allMaterials.push({ mat: m, label: lbl, ownerName });
        }
      });

      for (const [key, matDelta] of Object.entries(delta.materials)) {
        if (!matDelta || typeof matDelta !== 'object') continue;
        const lower = key.trim().toLowerCase();
        let matched = allMaterials.filter(
          (entry) =>
            entry.mat.name === key || entry.label === key || entry.mat.uuid === key,
        );
        if (matched.length === 0) {
          matched = allMaterials.filter(
            (entry) =>
              entry.mat.name.toLowerCase() === lower || entry.label.toLowerCase() === lower,
          );
        }
        if (matched.length === 0) {
          matched = allMaterials.filter(
            (entry) =>
              entry.mat.name.toLowerCase().includes(lower) ||
              entry.label.toLowerCase().includes(lower) ||
              entry.ownerName.toLowerCase() === lower,
          );
        }
        if (matched.length === 0) {
          warnings.push(`Material "${key}" not found`);
          continue;
        }

        for (let i = 0; i < matched.length; i++) {
          const m = matched[i].mat as THREE.MeshStandardMaterial & {
            color?: THREE.Color;
            roughness?: number;
            metalness?: number;
            emissive?: THREE.Color;
            emissiveIntensity?: number;
          };
          if (matDelta.color !== undefined && m.color instanceof THREE.Color) {
            m.color.set(matDelta.color);
          }
          if (typeof matDelta.roughness === 'number' && typeof m.roughness === 'number') {
            m.roughness = THREE.MathUtils.clamp(matDelta.roughness, 0, 1);
          }
          if (typeof matDelta.metalness === 'number' && typeof m.metalness === 'number') {
            m.metalness = THREE.MathUtils.clamp(matDelta.metalness, 0, 1);
          }
          if (matDelta.emissive !== undefined && m.emissive instanceof THREE.Color) {
            m.emissive.set(matDelta.emissive);
          }
          if (
            typeof matDelta.emissiveIntensity === 'number' &&
            typeof m.emissiveIntensity === 'number'
          ) {
            m.emissiveIntensity = Math.max(0, matDelta.emissiveIntensity);
          }
        }
        applied.push(`materials.${key}`);
      }
    }

    updateStudioSelectHelper();
    renderCurrentModeFrame();
    return { applied, warnings };
  }

  function pickInternal(
    normX: number,
    normY: number,
  ): { result: PickHitResult; owner: THREE.Object3D; hitMesh: THREE.Mesh } | null {
    if (!Number.isFinite(normX) || !Number.isFinite(normY)) return null;
    stage.scene.updateMatrixWorld(true);
    stage.camera.updateMatrixWorld();

    // Accept [0..1] from top-left (default) OR direct [-1..1] NDC when negative coordinates are passed
    const useDirectNdc = normX < 0 || normY < 0;
    const ndcX = useDirectNdc ? normX : normX * 2 - 1;
    const ndcY = useDirectNdc ? normY : 1 - normY * 2;
    tmpNdc.set(THREE.MathUtils.clamp(ndcX, -1, 1), THREE.MathUtils.clamp(ndcY, -1, 1));

    const pickables: THREE.Mesh[] = [];
    stage.scene.traverse((obj) => {
      if (!isMeshObject(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
      if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;
      pickables.push(obj);
    });
    if (pickables.length === 0) return null;

    raycaster.setFromCamera(tmpNdc, stage.camera);
    raycaster.near = 0;
    raycaster.far = Infinity;

    const hits = raycaster.intersectObjects(pickables, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const hitMesh = hit.object as THREE.Mesh;
    const owner = resolveOwningEntityRoot(hitMesh);
    const meta = getEffectiveMeta(hitMesh);

    const worldNormal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      if (isInstancedMeshObject(hitMesh) && hit.instanceId !== undefined) {
        hitMesh.getMatrixAt(hit.instanceId, tmpInstMat);
        tmpWorldMat.multiplyMatrices(hitMesh.matrixWorld, tmpInstMat);
        tmpNormalMat.getNormalMatrix(tmpWorldMat);
      } else {
        tmpNormalMat.getNormalMatrix(hitMesh.matrixWorld);
      }
      worldNormal.copy(hit.face.normal).applyMatrix3(tmpNormalMat).normalize();
    }

    let materialName = '';
    const meshMat = hitMesh.material;
    const activeMat = Array.isArray(meshMat)
      ? meshMat[hit.face?.materialIndex ?? 0] ?? meshMat[0]
      : meshMat;
    if (activeMat) {
      materialName =
        activeMat.name && activeMat.name.trim().length > 0
          ? activeMat.name
          : `${activeMat.type}#${activeMat.uuid.slice(0, 6)}`;
    }

    return {
      owner,
      hitMesh,
      result: {
        name: entityLabel(owner),
        role: meta?.role ?? null,
        point: [roundNum(hit.point.x, 4), roundNum(hit.point.y, 4), roundNum(hit.point.z, 4)],
        normal: [
          roundNum(worldNormal.x, 4),
          roundNum(worldNormal.y, 4),
          roundNum(worldNormal.z, 4),
        ],
        distance: roundNum(hit.distance, 4),
        materialName,
      },
    };
  }

  function pick(normX: number, normY: number): PickHitResult | null {
    const hit = pickInternal(normX, normY);
    return hit ? hit.result : null;
  }

  function findSafeCameraExcluding(
    desiredPos: [number, number, number],
    target: [number, number, number],
    clearance = 0.45,
    excludeRoot?: THREE.Object3D | null,
  ): [number, number, number] {
    const safeClearance = Math.max(0.05, Number.isFinite(clearance) ? clearance : 0.45);
    const origin = new THREE.Vector3(target[0], target[1], target[2]);
    const desired = new THREE.Vector3(desiredPos[0], desiredPos[1], desiredPos[2]);
    const dir = desired.clone().sub(origin);
    const totalDist = dir.length();

    if (totalDist < 1e-4) {
      return [roundNum(desired.x, 3), roundNum(desired.y, 3), roundNum(desired.z, 3)];
    }
    dir.divideScalar(totalDist);

    stage.scene.updateMatrixWorld(true);
    const occluders: THREE.Mesh[] = [];
    stage.scene.traverse((obj) => {
      if (!isMeshObject(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
      if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;
      if (excludeRoot && isAncestorOrDescendant(excludeRoot, obj)) return;
      if (opts?.heroRoot && isAncestorOrDescendant(opts.heroRoot, obj)) return;

      const meta = getEffectiveMeta(obj);
      const role = meta?.role;
      if (
        role === 'hero' ||
        role === 'atmosphere' ||
        role === 'water' ||
        role === 'foliage'
      ) {
        return;
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const allTransparent =
        mats.length > 0 &&
        mats.every((m) => Boolean(m && m.transparent && (m.opacity ?? 1) < 0.85));
      if (allTransparent) return;

      occluders.push(obj);
    });

    if (occluders.length === 0) {
      return [roundNum(desired.x, 3), roundNum(desired.y, 3), roundNum(desired.z, 3)];
    }

    raycaster.set(origin, dir);
    raycaster.near = 0.05;
    raycaster.far = totalDist;

    const hits = raycaster.intersectObjects(occluders, false);
    if (hits.length > 0 && hits[0].distance < totalDist) {
      const safeDist = Math.max(0.25, hits[0].distance - safeClearance);
      const pulled = origin.clone().addScaledVector(dir, safeDist);
      return [roundNum(pulled.x, 3), roundNum(pulled.y, 3), roundNum(pulled.z, 3)];
    }

    return [roundNum(desired.x, 3), roundNum(desired.y, 3), roundNum(desired.z, 3)];
  }

  function findSafeCamera(
    desiredPos: [number, number, number],
    target: [number, number, number],
    clearance = 0.45,
  ): [number, number, number] {
    return findSafeCameraExcluding(desiredPos, target, clearance, null);
  }

  function focusEntity(name: string, focusOpts?: { margin?: number }): CameraPose | null {
    const targetObj = findObjectByName(name);
    if (!targetObj) return null;

    stage.scene.updateMatrixWorld(true);
    const box = computeObjectBoxExcludingHelpers(targetObj, new THREE.Box3(), true);
    const center = new THREE.Vector3();
    let radius = 0.5;
    if (!box.isEmpty()) {
      box.getBoundingSphere(tmpSphere);
      center.copy(tmpSphere.center);
      radius = Math.max(tmpSphere.radius, 0.25);
    } else {
      targetObj.getWorldPosition(center);
    }

    const margin = Math.max(1.05, focusOpts?.margin ?? 1.45);
    const vFovRad = THREE.MathUtils.degToRad(stage.camera.fov);
    const aspect = Math.max(0.5, stage.camera.aspect || 16 / 9);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * aspect);
    const halfMinFov = Math.min(vFovRad, hFovRad) * 0.5;
    const dist = Math.max(
      radius * 1.15 + stage.camera.near + 0.2,
      (radius * margin) / Math.max(Math.sin(halfMinFov), 0.15),
    );

    const viewDir = stage.camera.position.clone().sub(center);
    if (viewDir.lengthSq() < 1e-4) {
      viewDir.set(0.65, 0.35, 0.68);
    }
    viewDir.normalize();
    viewDir.y = THREE.MathUtils.clamp(viewDir.y, 0.18, 0.55);
    viewDir.normalize();

    const targetPose: [number, number, number] = [
      roundNum(center.x, 3),
      roundNum(center.y, 3),
      roundNum(center.z, 3),
    ];
    const desiredPose: [number, number, number] = [
      roundNum(center.x + viewDir.x * dist, 3),
      roundNum(center.y + viewDir.y * dist, 3),
      roundNum(center.z + viewDir.z * dist, 3),
    ];
    const safePos = findSafeCameraExcluding(desiredPose, targetPose, 0.35, targetObj);
    setView(safePos, targetPose);
    return { position: safePos, target: targetPose };
  }

  function tokenizeBlueprintKey(raw: string): string[] {
    const spaced = raw
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_\-./]+/g, ' ')
      .toLowerCase();
    return spaced
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9]/g, ''))
      .filter((t) => t.length > 0);
  }

  function singularizeToken(token: string): string {
    if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
    if (token.length > 4 && (token.endsWith('ches') || token.endsWith('shes') || token.endsWith('xes'))) {
      return token.slice(0, -2);
    }
    if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) {
      return token.slice(0, -1);
    }
    return token;
  }

  function validateBlueprint(blueprint: BlueprintSpec): BlueprintValidationReport {
    stage.scene.updateMatrixWorld(true);
    const subject = blueprint.subject || 'Untitled Blueprint';
    const checks: BlueprintCheckResult[] = [];
    const tolerancePct = Math.max(1, blueprint.tolerancePct ?? 20);
    const toleranceRatio = tolerancePct / 100;

    const heroBox = computeContentBounds(true);
    const contentBox = computeContentBounds(false);
    const activeHeroBox = heroBox.isEmpty() ? contentBox : heroBox;

    // Collect all non-helper, non-light, non-camera named nodes for component/dimension queries
    const allSceneNodes: THREE.Object3D[] = [];
    stage.scene.traverse((obj) => {
      if (obj === stage.scene || isHelperObject(obj)) return;
      if ((obj as THREE.Light).isLight || (obj as THREE.Camera).isCamera) return;
      if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;
      allSceneNodes.push(obj);
    });

    const nodeMatchesTokens = (obj: THREE.Object3D, rawKey: string, tokens: string[]): boolean => {
      const hay = (obj.name || '').toLowerCase().replace(/[_\-.]+/g, ' ');
      if (!hay) return false;
      const compactHay = hay.replace(/\s+/g, '');
      const singularKey = singularizeToken(rawKey.toLowerCase().replace(/[^a-z0-9]/g, ''));
      if (singularKey.length >= 2 && compactHay.includes(singularKey)) {
        return true;
      }
      if (tokens.length === 0) return false;
      return tokens.every((tok) => {
        const s = singularizeToken(tok);
        return hay.includes(tok) || hay.includes(s) || compactHay.includes(s);
      });
    };

    const collectTopLevelMatchingNodes = (rawKey: string, tokens: string[]): THREE.Object3D[] => {
      const matched: THREE.Object3D[] = [];
      for (let i = 0; i < allSceneNodes.length; i++) {
        const node = allSceneNodes[i];
        if (!nodeMatchesTokens(node, rawKey, tokens)) continue;
        // Skip descendants if an ancestor already matched the same component token
        let ancestorMatched = false;
        let p = node.parent;
        while (p && p !== stage.scene) {
          if (nodeMatchesTokens(p, rawKey, tokens)) {
            ancestorMatched = true;
            break;
          }
          p = p.parent;
        }
        if (!ancestorMatched) {
          matched.push(node);
        }
      }
      return matched;
    };

    // 1. Real-world dimensions checks
    if (blueprint.realWorldDimensionsMeters) {
      const genericPrefixes = new Set([
        'main',
        'overall',
        'total',
        'hero',
        'scene',
        'building',
        'structure',
        'model',
        'object',
        'subject',
      ]);
      const axisKeywords = new Set([
        'width',
        'height',
        'depth',
        'length',
        'span',
        'diameter',
        'radius',
        'size',
        'x',
        'y',
        'z',
      ]);

      for (const [dimKey, expectedMeters] of Object.entries(blueprint.realWorldDimensionsMeters)) {
        if (typeof expectedMeters !== 'number' || !Number.isFinite(expectedMeters) || expectedMeters <= 0) {
          continue;
        }
        const tokens = tokenizeBlueprintKey(dimKey);
        const axisToken =
          [...tokens].reverse().find((t) => axisKeywords.has(t)) ??
          (dimKey.toLowerCase().includes('height')
            ? 'height'
            : dimKey.toLowerCase().includes('width')
              ? 'width'
              : dimKey.toLowerCase().includes('depth') || dimKey.toLowerCase().includes('length')
                ? 'depth'
                : 'size');
        const prefixTokens = tokens.filter((t) => t !== axisToken && !genericPrefixes.has(t));

        const extractAxisExtent = (b: THREE.Box3): number => {
          b.getSize(tmpBoxSize);
          if (axisToken === 'height' || axisToken === 'y') return tmpBoxSize.y;
          if (axisToken === 'width' || axisToken === 'span' || axisToken === 'x') return tmpBoxSize.x;
          if (axisToken === 'depth' || axisToken === 'length' || axisToken === 'z') return tmpBoxSize.z;
          if (axisToken === 'diameter') return (tmpBoxSize.x + tmpBoxSize.z) * 0.5;
          if (axisToken === 'radius') return (tmpBoxSize.x + tmpBoxSize.z) * 0.25;
          return Math.max(tmpBoxSize.x, tmpBoxSize.y, tmpBoxSize.z);
        };

        let measuredMeters = extractAxisExtent(activeHeroBox);
        if (prefixTokens.length > 0) {
          const matchingNodes = collectTopLevelMatchingNodes(prefixTokens.join(''), prefixTokens);
          const nodeExtents: number[] = [];
          for (let i = 0; i < matchingNodes.length; i++) {
            const nb = computeObjectBoxExcludingHelpers(matchingNodes[i], new THREE.Box3(), false);
            if (!nb.isEmpty()) {
              nodeExtents.push(extractAxisExtent(nb));
            }
          }
          if (nodeExtents.length === 1) {
            measuredMeters = nodeExtents[0];
          } else if (nodeExtents.length > 1) {
            // Use median individual component extent so e.g. minaretWidth measures one minaret, not the whole courtyard span
            nodeExtents.sort((a, b) => a - b);
            measuredMeters = nodeExtents[Math.floor(nodeExtents.length / 2)];
          }
        }

        const relErr = Math.abs(measuredMeters - expectedMeters) / expectedMeters;
        const pass = relErr <= toleranceRatio;
        checks.push({
          id: `dimension:${dimKey}`,
          pass,
          expected: `${expectedMeters}m (±${roundNum(tolerancePct, 1)}%)`,
          actual: `${roundNum(measuredMeters, 2)}m`,
          message: pass
            ? `${dimKey} within tolerance (${roundNum(measuredMeters, 2)}m vs ${expectedMeters}m)`
            : `${dimKey} out of tolerance: ${roundNum(measuredMeters, 2)}m vs ${expectedMeters}m (${roundNum(relErr * 100, 1)}% off)`,
        });
      }
    }

    // 2. Component counts checks
    if (blueprint.componentCounts) {
      for (const [compKey, expectedCount] of Object.entries(blueprint.componentCounts)) {
        if (typeof expectedCount !== 'number' || !Number.isFinite(expectedCount)) continue;
        const tokens = tokenizeBlueprintKey(compKey);
        const matches = collectTopLevelMatchingNodes(compKey, tokens);
        let actualCount = 0;
        for (let i = 0; i < matches.length; i++) {
          const node = matches[i];
          if (isInstancedMeshObject(node) && node.count > 0) {
            actualCount += node.count;
          } else {
            actualCount += 1;
          }
        }
        const pass = actualCount === expectedCount;
        checks.push({
          id: `component:${compKey}`,
          pass,
          expected: `${expectedCount}`,
          actual: `${actualCount}`,
          message: pass
            ? `Found ${actualCount} "${compKey}" component(s)`
            : `Expected ${expectedCount} "${compKey}" component(s), found ${actualCount}`,
        });
      }
    }

    // 3. Symmetry check (bounding center, mass centroid & split-half volume balance)
    if (blueprint.symmetry && blueprint.symmetry !== 'none' && blueprint.symmetry !== 'asymmetric') {
      let axis: 'x' | 'z' | 'xz' | 'radial' = 'x';
      let maxOffsetRatio = 0.15;
      if (typeof blueprint.symmetry === 'string') {
        const s = blueprint.symmetry.toLowerCase();
        if (s.includes('radial') || s.includes('4-way') || s.includes('four-way')) {
          axis = 'radial';
        } else if (s.includes('xz') || s.includes('both') || s.includes('bilateral and')) {
          axis = 'xz';
        } else if (/\bz[\s-]*(axis|plane)?\b/.test(s) && !/\bx\b/.test(s)) {
          axis = 'z';
        }
      } else if (typeof blueprint.symmetry === 'object') {
        axis = blueprint.symmetry.axis ?? 'x';
        if (
          typeof blueprint.symmetry.maxOffsetRatio === 'number' &&
          Number.isFinite(blueprint.symmetry.maxOffsetRatio)
        ) {
          maxOffsetRatio = Math.max(0.01, blueprint.symmetry.maxOffsetRatio);
        }
      }

      const boxCenter = activeHeroBox.getCenter(new THREE.Vector3());
      const boxSize = activeHeroBox.getSize(new THREE.Vector3());

      // Accumulate per-mesh & per-instance mass distribution across hero midplanes
      let sumVol = 0;
      let sumX = 0;
      let sumZ = 0;
      let negVolX = 0;
      let posVolX = 0;
      let negVolZ = 0;
      let posVolZ = 0;
      const accumBox = (mb: THREE.Box3): void => {
        if (mb.isEmpty()) return;
        mb.getCenter(tmpCenter);
        mb.getSize(tmpBoxSize);
        const vol = Math.max(0.001, tmpBoxSize.x * tmpBoxSize.y * tmpBoxSize.z);
        sumVol += vol;
        sumX += tmpCenter.x * vol;
        sumZ += tmpCenter.z * vol;
        const fx =
          tmpBoxSize.x > 1e-6
            ? THREE.MathUtils.clamp((boxCenter.x - mb.min.x) / tmpBoxSize.x, 0, 1)
            : tmpCenter.x < boxCenter.x
              ? 1
              : tmpCenter.x > boxCenter.x
                ? 0
                : 0.5;
        negVolX += vol * fx;
        posVolX += vol * (1 - fx);
        const fz =
          tmpBoxSize.z > 1e-6
            ? THREE.MathUtils.clamp((boxCenter.z - mb.min.z) / tmpBoxSize.z, 0, 1)
            : tmpCenter.z < boxCenter.z
              ? 1
              : tmpCenter.z > boxCenter.z
                ? 0
                : 0.5;
        negVolZ += vol * fz;
        posVolZ += vol * (1 - fz);
      };

      const symRoot: THREE.Object3D = opts?.heroRoot ?? stage.scene;
      symRoot.traverse((obj) => {
        if (!isMeshObject(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
        if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;
        const role = getEffectiveMeta(obj)?.role;
        if (role === 'atmosphere' || role === 'terrain' || role === 'water' || role === 'collider') {
          return;
        }
        const geom = obj.geometry;
        if (!geom) return;
        if (!geom.boundingBox) geom.computeBoundingBox();
        if (!geom.boundingBox) return;
        if (isInstancedMeshObject(obj)) {
          for (let k = 0; k < obj.count; k++) {
            obj.getMatrixAt(k, tmpInstMat);
            tmpWorldMat.multiplyMatrices(obj.matrixWorld, tmpInstMat);
            tmpBox.copy(geom.boundingBox).applyMatrix4(tmpWorldMat);
            if (activeHeroBox.intersectsBox(tmpBox)) accumBox(tmpBox);
          }
        } else {
          tmpBox.copy(geom.boundingBox).applyMatrix4(obj.matrixWorld);
          if (activeHeroBox.intersectsBox(tmpBox)) accumBox(tmpBox);
        }
      });

      const massX = sumVol > 0 ? sumX / sumVol : boxCenter.x;
      const massZ = sumVol > 0 ? sumZ / sumVol : boxCenter.z;
      const centroidOffsetX = Math.abs(massX - boxCenter.x) / Math.max(boxSize.x, 0.5);
      const centroidOffsetZ = Math.abs(massZ - boxCenter.z) / Math.max(boxSize.z, 0.5);
      const halfImbalanceX =
        sumVol > 0 ? Math.abs(posVolX - negVolX) / Math.max(posVolX + negVolX, 1e-6) : 0;
      const halfImbalanceZ =
        sumVol > 0 ? Math.abs(posVolZ - negVolZ) / Math.max(posVolZ + negVolZ, 1e-6) : 0;
      const offsetRatioX = Math.max(centroidOffsetX, halfImbalanceX);
      const offsetRatioZ = Math.max(centroidOffsetZ, halfImbalanceZ);
      const aspectDiff =
        Math.abs(boxSize.x - boxSize.z) / Math.max(boxSize.x, boxSize.z, 0.5);

      let symPass = true;
      if (axis === 'x') {
        symPass = offsetRatioX <= maxOffsetRatio;
      } else if (axis === 'z') {
        symPass = offsetRatioZ <= maxOffsetRatio;
      } else if (axis === 'xz') {
        symPass = offsetRatioX <= maxOffsetRatio && offsetRatioZ <= maxOffsetRatio;
      } else {
        symPass =
          offsetRatioX <= maxOffsetRatio &&
          offsetRatioZ <= maxOffsetRatio &&
          aspectDiff <= Math.max(0.22, maxOffsetRatio * 1.5);
      }

      checks.push({
        id: 'symmetry',
        pass: symPass,
        expected: `${axis} balance <= ${roundNum(maxOffsetRatio * 100, 1)}% offset`,
        actual: `offsetX=${roundNum(offsetRatioX * 100, 1)}%, offsetZ=${roundNum(offsetRatioZ * 100, 1)}%, aspectDiff=${roundNum(aspectDiff * 100, 1)}%`,
        message: symPass
          ? `Hero mass balance satisfies ${axis} symmetry`
          : `Hero mass balance violates ${axis} symmetry (offsetX=${roundNum(offsetRatioX * 100, 1)}%, offsetZ=${roundNum(offsetRatioZ * 100, 1)}%, aspectDiff=${roundNum(aspectDiff * 100, 1)}%)`,
      });
    }

    // 4. Required materials check
    const reqMaterials = blueprint.requiredMaterials ?? blueprint.materials ?? [];
    if (reqMaterials.length > 0) {
      const stopWords = new Set(['the', 'and', 'with', 'for', 'from', 'material', 'surface', 'finish']);
      const sceneMaterialHaystacks: Array<{ display: string; lower: string }> = [];
      stage.scene.traverse((obj) => {
        if (!isMeshObject(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
        if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;
        const ownerName = entityLabel(resolveOwningEntityRoot(obj));
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) {
          const mat = mats[i];
          if (!mat) continue;
          const display = mat.name && mat.name.trim().length > 0 ? mat.name : ownerName;
          const combined = `${mat.name || ''} ${obj.name || ''} ${ownerName} ${mat.type}`.toLowerCase();
          sceneMaterialHaystacks.push({ display, lower: combined });
        }
      });

      for (let i = 0; i < reqMaterials.length; i++) {
        const req = reqMaterials[i];
        if (!req || !req.trim()) continue;
        const normReq = req.trim().toLowerCase();
        const reqTokens = tokenizeBlueprintKey(normReq).filter(
          (t) => t.length >= 3 && !stopWords.has(t),
        );

        let matchedDisplay: string | null = null;
        for (let j = 0; j < sceneMaterialHaystacks.length; j++) {
          const entry = sceneMaterialHaystacks[j];
          if (entry.lower.includes(normReq)) {
            matchedDisplay = entry.display;
            break;
          }
          if (reqTokens.length === 1) {
            const s = singularizeToken(reqTokens[0]);
            if (entry.lower.includes(reqTokens[0]) || entry.lower.includes(s)) {
              matchedDisplay = entry.display;
              break;
            }
          } else if (reqTokens.length > 1) {
            let hits = 0;
            for (let t = 0; t < reqTokens.length; t++) {
              const s = singularizeToken(reqTokens[t]);
              if (entry.lower.includes(reqTokens[t]) || entry.lower.includes(s)) {
                hits++;
              }
            }
            const headTok = singularizeToken(reqTokens[reqTokens.length - 1]);
            const needed = Math.ceil(reqTokens.length * 0.5);
            if (hits >= needed || (hits >= 1 && entry.lower.includes(headTok))) {
              matchedDisplay = entry.display;
              break;
            }
          }
        }

        const pass = matchedDisplay !== null;
        checks.push({
          id: `material:${req}`,
          pass,
          expected: `Material matching "${req}"`,
          actual: matchedDisplay ? `Matched "${matchedDisplay}"` : 'Not found',
          message: pass
            ? `Required material "${req}" satisfied by "${matchedDisplay}"`
            : `Missing required material "${req}" in scene`,
        });
      }
    }

    const pass = checks.every((c) => c.pass);
    const passedCount = checks.filter((c) => c.pass).length;
    const summary =
      checks.length === 0
        ? `${subject}: no executable checks configured`
        : `${subject}: ${passedCount}/${checks.length} checks passed (${pass ? 'PASS' : 'FAIL'})`;

    return { pass, subject, checks, summary };
  }

  // --- Interactive ?lens=studio Overlay (ZERO DOM unless activeMode === 'studio') ---
  function clearStudioSelectHelper(): void {
    if (studioSelectHelper) {
      stage.scene.remove(studioSelectHelper);
      studioSelectHelper.dispose();
      studioSelectHelper = null;
    }
  }

  function updateStudioSelectHelper(): void {
    if (activeMode !== 'studio' || !studioSelectedObj) {
      clearStudioSelectHelper();
      return;
    }
    stage.scene.updateMatrixWorld(true);
    computeObjectBoxExcludingHelpers(studioSelectedObj, studioSelectBox, true);
    if (studioSelectBox.isEmpty()) {
      const p = studioSelectedObj.getWorldPosition(tmpVec);
      studioSelectBox.setFromCenterAndSize(p, new THREE.Vector3(0.5, 0.5, 0.5));
    }
    if (!studioSelectHelper) {
      studioSelectHelper = new THREE.Box3Helper(studioSelectBox, new THREE.Color(0x38bdf8));
      studioSelectHelper.name = '__StageblockStudioSelection';
      studioSelectHelper.userData.__stageblockHelper = true;
      stage.scene.add(studioSelectHelper);
    }
  }

  function mergeIntoStudioPatch(delta: StageblockLivePatch): void {
    if (delta.stage) {
      studioPatch.stage = { ...(studioPatch.stage ?? {}), ...delta.stage };
      if (delta.stage.optical) {
        studioPatch.stage.optical = {
          ...(studioPatch.stage.optical ?? {}),
          ...delta.stage.optical,
        };
      }
    }
    if (delta.sky) {
      studioPatch.sky = { ...(studioPatch.sky ?? {}), ...delta.sky };
    }
    if (delta.camera) {
      studioPatch.camera = { ...(studioPatch.camera ?? {}), ...delta.camera };
    }
    if (delta.entities) {
      studioPatch.entities = studioPatch.entities ?? {};
      for (const [k, v] of Object.entries(delta.entities)) {
        studioPatch.entities[k] = { ...(studioPatch.entities[k] ?? {}), ...v };
      }
    }
    if (delta.materials) {
      studioPatch.materials = studioPatch.materials ?? {};
      for (const [k, v] of Object.entries(delta.materials)) {
        studioPatch.materials[k] = { ...(studioPatch.materials[k] ?? {}), ...v };
      }
    }
    if (studioDrawer) {
      studioDrawer.dataset.patchJson = JSON.stringify(studioPatch, null, 2);
    }
  }

  function applyStudioPatch(delta: StageblockLivePatch): void {
    mergeIntoStudioPatch(delta);
    patch(delta);
  }

  function teardownStudio(): void {
    clearStudioSelectHelper();
    studioSelectedObj = null;
    studioPointerDownPos = null;
    studioRefreshSelectionUi = null;
    studioPatch = {};

    const canvas = stage.renderer?.domElement;
    if (canvas) {
      if (studioOnPointerDown) canvas.removeEventListener('pointerdown', studioOnPointerDown);
      if (studioOnPointerUp) canvas.removeEventListener('pointerup', studioOnPointerUp);
    }
    studioOnPointerDown = null;
    studioOnPointerUp = null;

    if (studioDrawer && studioDrawer.parentElement) {
      studioDrawer.parentElement.removeChild(studioDrawer);
    }
    studioDrawer = null;
  }

  function mountStudioDrawer(): void {
    if (typeof document === 'undefined') return;
    ensureOverlay();
    if (!overlayRoot) return;
    if (studioDrawer) return;

    const drawer = document.createElement('div');
    drawer.dataset.stageblockStudio = 'true';
    drawer.dataset.patchJson = '{}';
    drawer.style.cssText = [
      'position:absolute',
      `top:${HUD_HEIGHT + 8}px`,
      'right:8px',
      'bottom:8px',
      'width:296px',
      'display:flex',
      'flex-direction:column',
      'pointer-events:auto',
      'background:rgba(12,15,22,0.92)',
      'backdrop-filter:blur(8px)',
      'border:1px solid rgba(255,255,255,0.16)',
      'border-radius:6px',
      'color:#e2e8f0',
      'font-size:11px',
      'box-shadow:0 12px 32px rgba(0,0,0,0.45)',
      'overflow:hidden',
    ].join(';');

    // Prevent pointer/wheel events inside the drawer from orbiting/zooming the 3D canvas
    const stopProp = (e: Event): void => {
      e.stopPropagation();
    };
    drawer.addEventListener('pointerdown', stopProp);
    drawer.addEventListener('wheel', stopProp);

    const header = document.createElement('div');
    header.style.cssText = [
      'display:flex',
      'align-items:center',
      'justify-content:space-between',
      'gap:6px',
      'padding:7px 9px',
      'background:rgba(15,23,42,0.95)',
      'border-bottom:1px solid rgba(255,255,255,0.12)',
      'flex-shrink:0',
    ].join(';');

    const title = document.createElement('span');
    title.textContent = 'STUDIO INSPECTOR';
    title.style.cssText = 'font-weight:700;font-size:10px;letter-spacing:0.09em;color:#38bdf8;';

    const headerBtns = document.createElement('div');
    headerBtns.style.cssText = 'display:flex;align-items:center;gap:5px;';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = 'Copy Patch JSON';
    copyBtn.style.cssText = [
      'cursor:pointer',
      'padding:3px 7px',
      'border-radius:4px',
      'border:1px solid rgba(56,189,248,0.45)',
      'background:rgba(56,189,248,0.16)',
      'color:#e0f2fe',
      'font-family:inherit',
      'font-size:10px',
      'font-weight:600',
    ].join(';');
    copyBtn.addEventListener('click', () => {
      const jsonText = JSON.stringify(studioPatch, null, 2);
      drawer.dataset.patchJson = jsonText;
      const doneFlash = (): void => {
        copyBtn.textContent = 'Copied!';
        window.setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.textContent = 'Copy Patch JSON';
        }, 1200);
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(jsonText).then(doneFlash).catch(() => {
          doneFlash();
        });
      } else {
        try {
          const ta = document.createElement('textarea');
          ta.value = jsonText;
          ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          // Non-interactive clipboard environment
        }
        doneFlash();
      }
    });

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.textContent = '»';
    collapseBtn.title = 'Collapse Studio Drawer';
    collapseBtn.style.cssText = [
      'cursor:pointer',
      'padding:2px 7px',
      'border-radius:4px',
      'border:1px solid rgba(255,255,255,0.2)',
      'background:rgba(255,255,255,0.06)',
      'color:#e2e8f0',
      'font-family:inherit',
      'font-size:12px',
      'line-height:1.2',
    ].join(';');

    headerBtns.appendChild(copyBtn);
    headerBtns.appendChild(collapseBtn);
    header.appendChild(title);
    header.appendChild(headerBtns);
    drawer.appendChild(header);

    const body = document.createElement('div');
    body.style.cssText = [
      'flex:1',
      'overflow-y:auto',
      'padding:8px 9px',
      'display:flex',
      'flex-direction:column',
      'gap:10px',
    ].join(';');
    drawer.appendChild(body);

    const applyCollapsedVisual = (): void => {
      if (studioCollapsed) {
        drawer.style.width = '148px';
        drawer.style.bottom = 'auto';
        body.style.display = 'none';
        copyBtn.style.display = 'none';
        collapseBtn.textContent = '«';
        collapseBtn.title = 'Expand Studio Drawer';
      } else {
        drawer.style.width = '296px';
        drawer.style.bottom = '8px';
        body.style.display = 'flex';
        copyBtn.style.display = 'inline-block';
        collapseBtn.textContent = '»';
        collapseBtn.title = 'Collapse Studio Drawer';
      }
    };
    collapseBtn.addEventListener('click', () => {
      studioCollapsed = !studioCollapsed;
      applyCollapsedVisual();
    });

    const makeSection = (heading: string): HTMLDivElement => {
      const sec = document.createElement('div');
      sec.style.cssText =
        'border:1px solid rgba(255,255,255,0.1);border-radius:5px;padding:7px 8px;background:rgba(255,255,255,0.03);display:flex;flex-direction:column;gap:6px;';
      const h = document.createElement('div');
      h.textContent = heading;
      h.style.cssText =
        'font-size:10px;font-weight:700;letter-spacing:0.08em;color:#94a3b8;text-transform:uppercase;';
      sec.appendChild(h);
      return sec;
    };

    const makeSliderRow = (
      labelText: string,
      min: number,
      max: number,
      step: number,
      initial: number,
      onChange: (val: number) => void,
    ): { row: HTMLLabelElement; input: HTMLInputElement; readout: HTMLSpanElement } => {
      const row = document.createElement('label');
      row.style.cssText =
        'display:grid;grid-template-columns:68px 1fr 44px;align-items:center;gap:6px;font-size:10px;color:#cbd5e1;';
      const lbl = document.createElement('span');
      lbl.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(initial);
      input.style.cssText = 'width:100%;accent-color:#38bdf8;cursor:pointer;margin:0;';
      const readout = document.createElement('span');
      readout.textContent = initial.toFixed(step < 0.1 ? 2 : 1);
      readout.style.cssText = 'text-align:right;color:#93c5fd;font-variant-numeric:tabular-nums;';
      input.addEventListener('input', () => {
        const v = Number(input.value);
        readout.textContent = v.toFixed(step < 0.1 ? 2 : 1);
        onChange(v);
      });
      row.appendChild(lbl);
      row.appendChild(input);
      row.appendChild(readout);
      return { row, input, readout };
    };

    // --- Section 1: Searchable Entity Tree ---
    const treeSection = makeSection('Scene Entities');
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Search entities...';
    searchInput.style.cssText = [
      'width:100%',
      'box-sizing:border-box',
      'padding:4px 7px',
      'border-radius:4px',
      'border:1px solid rgba(255,255,255,0.16)',
      'background:rgba(15,23,42,0.85)',
      'color:#f1f5f9',
      'font-family:inherit',
      'font-size:11px',
      'outline:none',
    ].join(';');
    treeSection.appendChild(searchInput);

    const treeList = document.createElement('div');
    treeList.style.cssText =
      'max-height:150px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;';
    treeSection.appendChild(treeList);
    body.appendChild(treeSection);

    // --- Section 2: Selected Entity Transform & Visibility ---
    const entitySection = makeSection('Selected Entity');
    const entityContent = document.createElement('div');
    entityContent.style.cssText = 'display:flex;flex-direction:column;gap:5px;';
    entitySection.appendChild(entityContent);
    body.appendChild(entitySection);

    // --- Section 3: Material Controls ---
    const matSection = makeSection('Material');
    const matContent = document.createElement('div');
    matContent.style.cssText = 'display:flex;flex-direction:column;gap:5px;';
    matSection.appendChild(matContent);
    body.appendChild(matSection);

    // --- Section 4: Stage & Sky Controls ---
    const stageSection = makeSection('Stage & Lighting');

    const expRow = makeSliderRow(
      'Exposure',
      0.1,
      3.0,
      0.02,
      roundNum(stage.renderer.toneMappingExposure ?? 1.0, 2),
      (val) => {
        applyStudioPatch({ stage: { exposure: roundNum(val, 3) } });
      },
    );
    stageSection.appendChild(expRow.row);

    const initialBloom = stage.bloomPass ? stage.bloomPass.strength : 0;
    const bloomRow = makeSliderRow('Bloom', 0, 2.0, 0.02, roundNum(initialBloom, 2), (val) => {
      applyStudioPatch({ stage: { bloomStrength: roundNum(val, 3) } });
    });
    stageSection.appendChild(bloomRow.row);

    const lutRow = document.createElement('label');
    lutRow.style.cssText =
      'display:grid;grid-template-columns:68px 1fr;align-items:center;gap:6px;font-size:10px;color:#cbd5e1;';
    const lutLbl = document.createElement('span');
    lutLbl.textContent = 'LUT Preset';
    const lutSelect = document.createElement('select');
    lutSelect.style.cssText =
      'background:#0f172a;color:#f1f5f9;border:1px solid rgba(255,255,255,0.18);border-radius:4px;padding:3px 5px;font-family:inherit;font-size:10px;';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'None';
    lutSelect.appendChild(noneOpt);
    for (const preset of LUT_PRESETS) {
      const opt = document.createElement('option');
      opt.value = preset;
      opt.textContent = preset;
      if (preset === currentLutPreset) opt.selected = true;
      lutSelect.appendChild(opt);
    }
    lutSelect.addEventListener('change', () => {
      const val = lutSelect.value as LutPreset | '';
      applyStudioPatch({ stage: { lut: val === '' ? null : val } });
    });
    lutRow.appendChild(lutLbl);
    lutRow.appendChild(lutSelect);
    stageSection.appendChild(lutRow);

    if (opts?.sky && typeof opts.sky.setTime === 'function') {
      const skyRow = makeSliderRow('Sky Time', 0, 1, 0.01, roundNum(currentSkyTime, 2), (val) => {
        applyStudioPatch({ sky: { time: roundNum(val, 3) } });
      });
      stageSection.appendChild(skyRow.row);
    }
    if (opts?.sky && typeof opts.sky.setClouds === 'function') {
      const cloudRow = makeSliderRow(
        'Clouds',
        0,
        1,
        0.02,
        roundNum(currentCloudCoverage, 2),
        (val) => {
          applyStudioPatch({ sky: { cloudCoverage: roundNum(val, 3) } });
        },
      );
      stageSection.appendChild(cloudRow.row);
    }
    body.appendChild(stageSection);

    const renderEntityInspector = (): void => {
      entityContent.innerHTML = '';
      matContent.innerHTML = '';

      if (!studioSelectedObj) {
        const hint = document.createElement('div');
        hint.textContent = 'Click any mesh in viewport or list above to edit.';
        hint.style.cssText = 'color:#64748b;font-size:10px;';
        entityContent.appendChild(hint);

        const mHint = document.createElement('div');
        mHint.textContent = 'Select an entity to inspect material controls.';
        mHint.style.cssText = 'color:#64748b;font-size:10px;';
        matContent.appendChild(mHint);
        return;
      }

      const obj = studioSelectedObj;
      const objName = entityLabel(obj);

      const topBar = document.createElement('div');
      topBar.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:6px;';
      const nameTag = document.createElement('span');
      nameTag.textContent = objName;
      nameTag.style.cssText =
        'font-weight:700;color:#38bdf8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

      const actionsWrap = document.createElement('div');
      actionsWrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';

      const visLbl = document.createElement('label');
      visLbl.style.cssText = 'display:flex;align-items:center;gap:3px;font-size:10px;cursor:pointer;';
      const visChk = document.createElement('input');
      visChk.type = 'checkbox';
      visChk.checked = obj.visible;
      visChk.addEventListener('change', () => {
        applyStudioPatch({ entities: { [objName]: { visible: visChk.checked } } });
        rebuildTree();
      });
      visLbl.appendChild(visChk);
      visLbl.appendChild(document.createTextNode('Vis'));

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.textContent = 'Focus';
      focusBtn.style.cssText =
        'cursor:pointer;padding:2px 6px;border-radius:3px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#e2e8f0;font-family:inherit;font-size:10px;';
      focusBtn.addEventListener('click', () => {
        focusEntity(objName);
      });

      actionsWrap.appendChild(visLbl);
      actionsWrap.appendChild(focusBtn);
      topBar.appendChild(nameTag);
      topBar.appendChild(actionsWrap);
      entityContent.appendChild(topBar);

      const emitTransform = (): void => {
        applyStudioPatch({
          entities: {
            [objName]: {
              position: [
                roundNum(obj.position.x, 3),
                roundNum(obj.position.y, 3),
                roundNum(obj.position.z, 3),
              ],
              rotation: [
                roundNum(obj.rotation.x, 4),
                roundNum(obj.rotation.y, 4),
                roundNum(obj.rotation.z, 4),
              ],
              scale: [
                roundNum(obj.scale.x, 3),
                roundNum(obj.scale.y, 3),
                roundNum(obj.scale.z, 3),
              ],
            },
          },
        });
      };

      const posSpan = Math.max(10, Math.abs(obj.position.x) + 10, Math.abs(obj.position.z) + 10);
      const posAxes: Array<{ label: string; axis: 'x' | 'y' | 'z' }> = [
        { label: 'Pos X', axis: 'x' },
        { label: 'Pos Y', axis: 'y' },
        { label: 'Pos Z', axis: 'z' },
      ];
      for (const { label, axis } of posAxes) {
        const cur = obj.position[axis];
        const s = makeSliderRow(label, cur - posSpan, cur + posSpan, 0.05, roundNum(cur, 2), (v) => {
          obj.position[axis] = v;
          emitTransform();
        });
        entityContent.appendChild(s.row);
      }

      const rotAxes: Array<{ label: string; axis: 'x' | 'y' | 'z' }> = [
        { label: 'Rot X°', axis: 'x' },
        { label: 'Rot Y°', axis: 'y' },
        { label: 'Rot Z°', axis: 'z' },
      ];
      for (const { label, axis } of rotAxes) {
        const deg = THREE.MathUtils.radToDeg(obj.rotation[axis]);
        const s = makeSliderRow(label, -180, 180, 1, roundNum(deg, 0), (v) => {
          obj.rotation[axis] = THREE.MathUtils.degToRad(v);
          emitTransform();
        });
        entityContent.appendChild(s.row);
      }

      const scaleAxes: Array<{ label: string; axis: 'x' | 'y' | 'z' }> = [
        { label: 'Scale X', axis: 'x' },
        { label: 'Scale Y', axis: 'y' },
        { label: 'Scale Z', axis: 'z' },
      ];
      for (const { label, axis } of scaleAxes) {
        const cur = obj.scale[axis];
        const maxS = Math.max(4, cur * 2.5);
        const s = makeSliderRow(label, 0.05, maxS, 0.02, roundNum(cur, 2), (v) => {
          obj.scale[axis] = v;
          emitTransform();
        });
        entityContent.appendChild(s.row);
      }

      // Collect unique materials under selected entity
      const mats: THREE.Material[] = [];
      const seen = new Set<THREE.Material>();
      obj.traverse((child) => {
        if (!isMeshObject(child) || isHelperObject(child)) return;
        const arr = Array.isArray(child.material) ? child.material : [child.material];
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] && !seen.has(arr[i])) {
            seen.add(arr[i]);
            mats.push(arr[i]);
          }
        }
      });

      if (mats.length === 0) {
        const none = document.createElement('div');
        none.textContent = 'No editable materials on this node.';
        none.style.cssText = 'color:#64748b;font-size:10px;';
        matContent.appendChild(none);
        return;
      }

      let activeMatIdx = 0;
      const matControlsWrap = document.createElement('div');
      matControlsWrap.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

      const renderMatSliders = (): void => {
        matControlsWrap.innerHTML = '';
        const mat = mats[activeMatIdx] as THREE.MeshStandardMaterial & {
          color?: THREE.Color;
          roughness?: number;
          metalness?: number;
          emissiveIntensity?: number;
        };
        const matKey =
          mat.name && mat.name.trim().length > 0 ? mat.name : `${mat.type}#${mat.uuid.slice(0, 6)}`;

        if (mat.color instanceof THREE.Color) {
          const colorRow = document.createElement('label');
          colorRow.style.cssText =
            'display:grid;grid-template-columns:68px 1fr 56px;align-items:center;gap:6px;font-size:10px;color:#cbd5e1;';
          const lbl = document.createElement('span');
          lbl.textContent = 'Color';
          const picker = document.createElement('input');
          picker.type = 'color';
          picker.value = `#${mat.color.getHexString()}`;
          picker.style.cssText =
            'width:100%;height:20px;border:1px solid rgba(255,255,255,0.2);background:transparent;cursor:pointer;padding:0;';
          const hexSpan = document.createElement('span');
          hexSpan.textContent = picker.value;
          hexSpan.style.cssText = 'text-align:right;color:#93c5fd;font-size:10px;';
          picker.addEventListener('input', () => {
            hexSpan.textContent = picker.value;
            applyStudioPatch({ materials: { [matKey]: { color: picker.value } } });
          });
          colorRow.appendChild(lbl);
          colorRow.appendChild(picker);
          colorRow.appendChild(hexSpan);
          matControlsWrap.appendChild(colorRow);
        }

        if (typeof mat.roughness === 'number') {
          const rRow = makeSliderRow('Roughness', 0, 1, 0.01, roundNum(mat.roughness, 2), (v) => {
            applyStudioPatch({ materials: { [matKey]: { roughness: roundNum(v, 3) } } });
          });
          matControlsWrap.appendChild(rRow.row);
        }

        if (typeof mat.metalness === 'number') {
          const mRow = makeSliderRow('Metalness', 0, 1, 0.01, roundNum(mat.metalness, 2), (v) => {
            applyStudioPatch({ materials: { [matKey]: { metalness: roundNum(v, 3) } } });
          });
          matControlsWrap.appendChild(mRow.row);
        }

        if (typeof mat.emissiveIntensity === 'number') {
          const eRow = makeSliderRow(
            'Emissive',
            0,
            5,
            0.05,
            roundNum(mat.emissiveIntensity, 2),
            (v) => {
              applyStudioPatch({ materials: { [matKey]: { emissiveIntensity: roundNum(v, 3) } } });
            },
          );
          matControlsWrap.appendChild(eRow.row);
        }
      };

      if (mats.length > 1) {
        const sel = document.createElement('select');
        sel.style.cssText =
          'background:#0f172a;color:#f1f5f9;border:1px solid rgba(255,255,255,0.18);border-radius:4px;padding:3px 5px;font-family:inherit;font-size:10px;';
        mats.forEach((m, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          opt.textContent = m.name || `${m.type}#${m.uuid.slice(0, 6)}`;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', () => {
          activeMatIdx = Number(sel.value) || 0;
          renderMatSliders();
        });
        matContent.appendChild(sel);
      }

      matContent.appendChild(matControlsWrap);
      renderMatSliders();
    };

    const rebuildTree = (): void => {
      const q = searchInput.value.trim().toLowerCase();
      const entities = collectAuditedEntities(true);
      treeList.innerHTML = '';

      for (let i = 0; i < entities.length; i++) {
        const ent = entities[i];
        const role = ent.meta?.role ?? '';
        if (q && !ent.name.toLowerCase().includes(q) && !role.toLowerCase().includes(q)) {
          continue;
        }
        const isSel = studioSelectedObj === ent.object;
        const item = document.createElement('button');
        item.type = 'button';
        item.style.cssText = [
          'display:flex',
          'align-items:center',
          'justify-content:space-between',
          'gap:6px',
          'width:100%',
          'text-align:left',
          'padding:4px 6px',
          'border-radius:3px',
          'cursor:pointer',
          'font-family:inherit',
          'font-size:10px',
          `border:1px solid ${isSel ? 'rgba(56,189,248,0.6)' : 'transparent'}`,
          `background:${isSel ? 'rgba(56,189,248,0.18)' : 'rgba(255,255,255,0.03)'}`,
          `color:${ent.object.visible ? '#e2e8f0' : '#64748b'}`,
        ].join(';');

        const nameSpan = document.createElement('span');
        nameSpan.textContent = ent.object.visible ? ent.name : `${ent.name} (hidden)`;
        nameSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

        const roleSpan = document.createElement('span');
        roleSpan.textContent = role || 'mesh';
        roleSpan.style.cssText =
          'font-size:9px;color:#94a3b8;text-transform:uppercase;flex-shrink:0;';

        item.appendChild(nameSpan);
        item.appendChild(roleSpan);
        item.addEventListener('click', () => {
          studioSelectedObj = ent.object;
          updateStudioSelectHelper();
          rebuildTree();
          renderEntityInspector();
          renderCurrentModeFrame();
        });
        treeList.appendChild(item);
      }
    };

    searchInput.addEventListener('input', rebuildTree);

    studioRefreshSelectionUi = () => {
      updateStudioSelectHelper();
      rebuildTree();
      renderEntityInspector();
    };

    // Viewport click-to-select (distinguishes quick click from orbit drag)
    const canvas = stage.renderer?.domElement;
    if (canvas) {
      studioOnPointerDown = (ev: PointerEvent) => {
        if (ev.button !== 0) return;
        studioPointerDownPos = { x: ev.clientX, y: ev.clientY };
      };
      studioOnPointerUp = (ev: PointerEvent) => {
        if (ev.button !== 0 || !studioPointerDownPos) return;
        const dx = ev.clientX - studioPointerDownPos.x;
        const dy = ev.clientY - studioPointerDownPos.y;
        studioPointerDownPos = null;
        if (Math.hypot(dx, dy) >= 5) return;

        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = (ev.clientX - rect.left) / rect.width;
        const ny = (ev.clientY - rect.top) / rect.height;
        const hit = pickInternal(nx, ny);
        studioSelectedObj = hit ? hit.owner : null;
        studioRefreshSelectionUi?.();
        renderCurrentModeFrame();
      };
      canvas.addEventListener('pointerdown', studioOnPointerDown);
      canvas.addEventListener('pointerup', studioOnPointerUp);
    }

    studioDrawer = drawer;
    overlayRoot.appendChild(drawer);
    applyCollapsedVisual();
    rebuildTree();
    renderEntityInspector();
  }

  function teardownMode(): void {
    stage.scene.userData.__stageblockSheetPass = false;
    stage.setRenderOverride(null);
    if (unsubTick) {
      unsubTick();
      unsubTick = null;
    }
    teardownStudio();
    clearBoundsHelpers();
    destroyOverlay();
  }

  function setLens(mode: LensMode | null): void {
    if (disposed) return;
    const normalized: LensMode | null = mode && VALID_MODES.has(mode) ? mode : null;
    if (normalized === activeMode) return;

    teardownMode();
    activeMode = normalized;

    if (activeMode === null) {
      return;
    }

    ensureOverlay();
    lastSpatialScanMs = 0;

    if (activeMode === 'sheet') {
      stage.setRenderOverride(() => {
        renderSheetFrame();
      });
    } else if (activeMode === 'ortho') {
      stage.setRenderOverride(() => {
        renderOrthoQuadFrame();
      });
    } else if (activeMode === 'clay') {
      stage.setRenderOverride(() => {
        renderClayFullFrame();
      });
    } else if (activeMode === 'bounds') {
      rebuildBoundsHelpers();
      syncPanelOverlays([], 0);
      updateHudText(true);
      unsubTick = stage.onTick(() => {
        updateBoundsHelpers();
        updateHudText();
      });
    } else if (activeMode === 'hud') {
      syncPanelOverlays([], 0);
      updateHudText(true);
      unsubTick = stage.onTick(() => {
        updateHudText();
      });
    } else if (activeMode === 'compare') {
      stage.setRenderOverride(() => {
        renderCompareFrame();
      });
    } else if (
      activeMode === 'depth' ||
      activeMode === 'normals' ||
      activeMode === 'albedo' ||
      activeMode === 'roughness'
    ) {
      const diagMode: DiagnosticMode = activeMode;
      stage.setRenderOverride(() => {
        renderDiagnosticFullFrame(diagMode);
      });
    } else if (activeMode === 'studio') {
      syncPanelOverlays([], 0);
      mountStudioDrawer();
      updateHudText(true);
      unsubTick = stage.onTick(() => {
        updateStudioSelectHelper();
        updateHudText();
      });
    }
  }

  function getSceneBounds(): SceneBoundsSummary {
    const heroBox = computeContentBounds(true);
    const contentBox = computeContentBounds(false);
    const targetVec = new THREE.Vector3();
    if (!heroBox.isEmpty()) {
      heroBox.getCenter(targetVec);
    } else {
      targetVec.set(initialCamTarget[0], initialCamTarget[1], initialCamTarget[2]);
    }
    return {
      hero: summarizeBox(heroBox),
      content: summarizeBox(contentBox),
      camera: {
        position: [
          roundNum(stage.camera.position.x, 3),
          roundNum(stage.camera.position.y, 3),
          roundNum(stage.camera.position.z, 3),
        ],
        target: [roundNum(targetVec.x, 3), roundNum(targetVec.y, 3), roundNum(targetVec.z, 3)],
        fov: roundNum(stage.camera.fov, 2),
      },
    };
  }

  function setView(
    pos: [number, number, number],
    target: [number, number, number],
    viewOpts?: { fov?: number },
  ): void {
    if (disposed) return;
    currentCamTarget = [target[0], target[1], target[2]];
    stage.setCameraOverride({
      position: pos,
      target,
      ...(viewOpts?.fov !== undefined ? { fov: viewOpts.fov } : {}),
    });
    renderCurrentModeFrame();
  }

  function resetView(): void {
    if (disposed) return;
    currentCamTarget = [...initialCamTarget];
    stage.setCameraOverride(null);
    stage.camera.position.set(initialCamPos[0], initialCamPos[1], initialCamPos[2]);
    if (Math.abs(stage.camera.fov - initialCamFov) > 1e-4) {
      stage.camera.fov = initialCamFov;
      stage.camera.updateProjectionMatrix();
    }
    stage.camera.lookAt(initialCamTarget[0], initialCamTarget[1], initialCamTarget[2]);
    stage.camera.updateMatrixWorld();
  }

  const globalApi: StageblockGlobalAPI = {
    audit,
    setLens,
    getStats: () => ({ ...stage.stats }),
    setView,
    resetView,
    getSceneBounds,
    renderFrame: (timeSec: number) => stage.renderFrame(timeSec),
    setTimeScale: (scale: number) => stage.setTimeScale?.(scale),
    getSceneGraph,
    patch,
    pick,
    focusEntity,
    findSafeCamera,
    validateBlueprint,
  };

  if (typeof window !== 'undefined') {
    window.__stageblock = globalApi;
  }

  // Only activate rendering/HUD if ?lens=... or opts.defaultMode was requested
  if (initialMode !== null) {
    setLens(initialMode);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    teardownMode();

    heroRT?.dispose();
    heroRT = null;
    auditRT?.dispose();
    auditRT = null;
    auditPixels = null;
    auditLums = null;

    blitGeometry?.dispose();
    blitGeometry = null;
    blitMaterial?.dispose();
    blitMaterial = null;
    blitScene = null;
    blitCamera = null;

    clayMaterial?.dispose();
    clayMaterial = null;
    depthMaterial?.dispose();
    depthMaterial = null;
    normalsMaterial?.dispose();
    normalsMaterial = null;
    fallbackWhiteTex?.dispose();
    fallbackWhiteTex = null;

    for (let i = 0; i < albedoProxyList.length; i++) {
      albedoProxyList[i].dispose();
    }
    albedoProxyList.length = 0;
    for (let i = 0; i < roughnessProxyList.length; i++) {
      roughnessProxyList[i].dispose();
    }
    roughnessProxyList.length = 0;

    if (typeof window !== 'undefined' && window.__stageblock === globalApi) {
      delete window.__stageblock;
    }
  }

  return {
    getMode: () => activeMode,
    setLens,
    audit,
    getSceneGraph,
    patch,
    pick,
    focusEntity,
    findSafeCamera,
    validateBlueprint,
    dispose,
  };
}
