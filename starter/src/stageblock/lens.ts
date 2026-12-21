import * as THREE from 'three';
import type { StageHandle, StageStats } from './stage';

export type LensMode = 'sheet' | 'clay' | 'ortho' | 'bounds' | 'hud' | 'compare';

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
}

export interface BoxSummary {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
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
}

export interface DirectorLensHandle {
  getMode(): LensMode | null;
  setLens(mode: LensMode | null): void;
  audit(): AuditReport;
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

const VALID_MODES = new Set<LensMode>(['sheet', 'clay', 'ortho', 'bounds', 'hud', 'compare']);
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
): number {
  const isCylA = shapeA === 'cylinder';
  const isCylB = shapeB === 'cylinder';
  if (!isCylA && !isCylB) {
    return boxOverlapDepth(a, b);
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
  const cx = (cyl.min.x + cyl.max.x) * 0.5;
  const cz = (cyl.min.z + cyl.max.z) * 0.5;
  const r = Math.min(cyl.max.x - cyl.min.x, cyl.max.z - cyl.min.z) * 0.5;
  const qx = Math.max(box.min.x, Math.min(cx, box.max.x));
  const qz = Math.max(box.min.z, Math.min(cz, box.max.z));
  const penXZ = r - Math.hypot(cx - qx, cz - qz);
  return penXZ > 0 ? Math.min(oy, penXZ) : 0;
}

function computeObjectBoxExcludingHelpers(root: THREE.Object3D, target: THREE.Box3): THREE.Box3 {
  target.makeEmpty();
  const meshBox = new THREE.Box3();
  const instBox = new THREE.Box3();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  root.traverse((child) => {
    if (!child.visible || isHelperObject(child)) return;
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
 * Attach the Stageblock Director's Lens (`?lens=sheet|clay|ortho|bounds|hud`) and
 * layout-aware `window.__stageblock.audit()` API to a StageHandle.
 *
 * When no `?lens` query param and no `defaultMode` is set, installs ONLY the
 * lightweight `window.__stageblock` API with zero per-frame render overhead.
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

  // Neutral clay override material
  let clayMaterial: THREE.MeshStandardMaterial | null = null;
  const clayBackdrop = new THREE.Color(0x1b1f26);
  const orthoBackdrop = new THREE.Color(0x14171d);

  // Ortho diagnostic cameras
  const orthoFront = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  const orthoSide = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  const orthoTop = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);

  // Bounds wireframe helpers
  let boundsGroup: THREE.Group | null = null;
  const boundsEntries: Array<{ target: THREE.Object3D; helper: THREE.Box3Helper; box: THREE.Box3 }> = [];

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
          const hasProceduralWeathering = Boolean(
            mat.userData?.stageblockWeathering ||
              (typeof mat.customProgramCacheKey === 'function' &&
                mat.customProgramCacheKey().includes('stageblock')),
          );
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

  function collectAuditedEntities(): AuditedEntity[] {
    stage.scene.updateMatrixWorld(true);
    const entities: AuditedEntity[] = [];
    const visitedObjects = new Set<THREE.Object3D>();

    // First pass: collect explicit userData.stageblock tagged roots
    stage.scene.traverse((obj) => {
      if (obj === stage.scene || !isChainVisible(obj) || isHelperObject(obj)) return;
      const ownMeta = getOwnMeta(obj);
      if (!ownMeta) return;

      const meshes: THREE.Mesh[] = [];
      obj.traverse((child) => {
        if (!child.visible || isHelperObject(child)) return;
        if (isMeshObject(child)) {
          meshes.push(child);
        }
      });

      if (meshes.length === 0) return;

      const box = computeObjectBoxExcludingHelpers(obj, new THREE.Box3());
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

    // Second pass: collect standalone untagged visible meshes
    stage.scene.traverse((obj) => {
      if (visitedObjects.has(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
      if (!isMeshObject(obj)) return;
      if (isSkyOrHugeBackground(obj, tmpBox, tmpSphere)) return;

      const box = computeObjectBoxExcludingHelpers(obj, new THREE.Box3());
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

    // 2. Overlap checks between sibling entities (per-child-mesh & per-instance narrow phase)
    const collisionBoxesCache = new Map<AuditedEntity, THREE.Box3[]>();
    const hasInstancedMesh = (ent: AuditedEntity): boolean =>
      ent.meshes.some((m) => isInstancedMeshObject(m) && m.count > 0);

    const getEntityCollisionBoxes = (ent: AuditedEntity): THREE.Box3[] => {
      const cached = collisionBoxesCache.get(ent);
      if (cached) return cached;

      const boxes: THREE.Box3[] = [];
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
            boxes.push(geom.boundingBox.clone().applyMatrix4(tmpWorldMat));
          }
        } else {
          boxes.push(geom.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
        }
      }
      collisionBoxesCache.set(ent, boxes);
      return boxes;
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

        // Fast broad-phase rejection using aggregate AABBs (respecting cylinder hulls)
        const broadDepth = shapeOverlapDepth(a.box, shapeA, b.box, shapeB);
        if (broadDepth <= OVERLAP_DEPTH_THRESHOLD) continue;

        const aNarrow = a.meshes.length > 1 || hasInstancedMesh(a);
        const bNarrow = b.meshes.length > 1 || hasInstancedMesh(b);

        let depth = broadDepth;
        if (aNarrow || bNarrow) {
          // Narrow-phase per-child-mesh & per-instance check so overhanging eaves,
          // arches, circular terraces, L-shaped storefronts, and scattered rings never false-positive
          const boxesA = aNarrow ? getEntityCollisionBoxes(a) : [a.box];
          const boxesB = bNarrow ? getEntityCollisionBoxes(b) : [b.box];
          depth = 0;
          for (let ia = 0; ia < boxesA.length; ia++) {
            const ba = boxesA[ia];
            if (shapeOverlapDepth(ba, shapeA, b.box, shapeB) <= OVERLAP_DEPTH_THRESHOLD) continue;
            for (let ib = 0; ib < boxesB.length; ib++) {
              const d = shapeOverlapDepth(ba, shapeA, boxesB[ib], shapeB);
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
    const perfWarnHtml =
      perfWarnings.length > 0
        ? ` <span style="opacity:0.45">|</span> <span style="color:#fbbf24" title="${perfWarnings.join(' ; ')}">${perfWarnings.length} perf warn</span>`
        : '';
    const gpuHtml =
      s.gpuRenderMs !== null
        ? ` <span style="opacity:0.45">|</span> GPU ${s.gpuRenderMs.toFixed(1)}ms`
        : '';
    hudMetricsSpan.innerHTML =
      `<span>${s.avgFps.toFixed(1)} FPS</span>` +
      ` <span style="opacity:0.45">|</span> rAF ${s.rafFrameMs.toFixed(1)}ms` +
      ` <span style="opacity:0.45">|</span> CPU ${s.cpuRenderMs.toFixed(1)}ms` +
      gpuHtml +
      ` <span style="opacity:0.45">|</span> ${s.drawCalls} calls (${s.passes} passes)` +
      ` <span style="opacity:0.45">|</span> ${formatTris(s.triangles)} tris` +
      ` <span style="opacity:0.45">|</span> <span style="color:${auditColor}">Audit: ${cachedFloatCount} float, ${cachedOverlapCount} overlap</span>` +
      perfWarnHtml;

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

  function teardownMode(): void {
    stage.scene.userData.__stageblockSheetPass = false;
    stage.setRenderOverride(null);
    if (unsubTick) {
      unsubTick();
      unsubTick = null;
    }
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
    stage.setCameraOverride({
      position: pos,
      target,
      ...(viewOpts?.fov !== undefined ? { fov: viewOpts.fov } : {}),
    });
    if (activeMode === 'sheet') {
      renderSheetFrame();
    } else if (activeMode === 'ortho') {
      renderOrthoQuadFrame();
    } else if (activeMode === 'clay') {
      renderClayFullFrame();
    } else if (activeMode === 'compare') {
      renderCompareFrame();
    } else {
      stage.renderHero();
    }
  }

  function resetView(): void {
    if (disposed) return;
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

    if (typeof window !== 'undefined' && window.__stageblock === globalApi) {
      delete window.__stageblock;
    }
  }

  return {
    getMode: () => activeMode,
    setLens,
    audit,
    dispose,
  };
}
