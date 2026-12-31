import * as THREE from 'three';
import { sampleSurfaceDown } from './place.js';
import { createSurfaceIndex, type SurfaceIndex } from './spatialIndex.js';
import {
  setStageblockMeta,
  type PlacementRelation,
  type StageblockMeta,
} from './types.js';

export type ScatterBounds =
  | THREE.Box3
  | THREE.Box2
  | { minX: number; maxX: number; minZ: number; maxZ: number };

export interface AvoidSpline {
  curve: THREE.Curve<THREE.Vector3>;
  radius: number;
}

export interface ScatterOptions {
  count?: number;
  minSpacing?: number;
  seed?: number | string;
  surface?: THREE.Object3D;
  /** Optional pre-built spatial index accelerating downward surface sampling. When omitted and `surface` is supplied with `count >= 24`, an index is built automatically. */
  surfaceIndex?: SurfaceIndex;
  avoid?: THREE.Object3D[];
  avoidPadding?: number;
  avoidSplines?: AvoidSpline[];
  /** Inclusive world-space Y elevation range `[minY, maxY]` evaluated after surface sampling (or bounds `baseY`). */
  heightRange?: [number, number];
  /** Convenience upper slope limit in degrees (0..90). When combined with `slopeRange`, caps `slopeRange[1]` via `Math.min`. */
  maxSlopeDeg?: number;
  slopeRange?: [number, number];
  scaleRange?: [number, number];
  yawJitter?: boolean;
  alignNormal?: number;
  sink?: number;
  role?: StageblockMeta['role'];
  name?: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

interface PlacementSample {
  x: number;
  y: number;
  z: number;
  normal: THREE.Vector3;
  scale: number;
  yaw: number;
}

interface SourceMeshEntry {
  mesh: THREE.Mesh;
  relativeMatrix: THREE.Matrix4;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const RAD_TO_DEG = 180 / Math.PI;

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

/**
 * Deterministic Mulberry32 PRNG returning values in [0, 1).
 */
function createRng(seed: number | string): () => number {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isBox3(bounds: ScatterBounds): bounds is THREE.Box3 {
  const b = bounds as Partial<THREE.Box3> & { isBox3?: boolean };
  return (
    b.isBox3 === true ||
    (b.min !== undefined &&
      b.max !== undefined &&
      typeof b.min.z === 'number' &&
      typeof b.max.z === 'number')
  );
}

function isBox2(bounds: ScatterBounds): bounds is THREE.Box2 {
  const b = bounds as Partial<THREE.Box2> & { isBox2?: boolean };
  return (
    b.isBox2 === true ||
    (b.min !== undefined &&
      b.max !== undefined &&
      typeof b.min.x === 'number' &&
      typeof b.min.y === 'number' &&
      !('z' in b.min))
  );
}

function isMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  return (obj as THREE.Mesh).isMesh === true;
}

function normalizeBounds(bounds: ScatterBounds): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  baseY: number;
} {
  if (isBox3(bounds)) {
    return {
      minX: Math.min(bounds.min.x, bounds.max.x),
      maxX: Math.max(bounds.min.x, bounds.max.x),
      minZ: Math.min(bounds.min.z, bounds.max.z),
      maxZ: Math.max(bounds.min.z, bounds.max.z),
      baseY: Number.isFinite(bounds.min.y) ? bounds.min.y : 0,
    };
  }
  if (isBox2(bounds)) {
    return {
      minX: Math.min(bounds.min.x, bounds.max.x),
      maxX: Math.max(bounds.min.x, bounds.max.x),
      minZ: Math.min(bounds.min.y, bounds.max.y),
      maxZ: Math.max(bounds.min.y, bounds.max.y),
      baseY: 0,
    };
  }
  return {
    minX: Math.min(bounds.minX, bounds.maxX),
    maxX: Math.max(bounds.minX, bounds.maxX),
    minZ: Math.min(bounds.minZ, bounds.maxZ),
    maxZ: Math.max(bounds.minZ, bounds.maxZ),
    baseY: 0,
  };
}

interface SampledSplineXZ {
  points: Array<{ x: number; z: number }>;
  radiusSq: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function prepareAvoidSplines(splines?: AvoidSpline[]): SampledSplineXZ[] {
  if (!splines || splines.length === 0) return [];
  return splines.map(({ curve, radius }) => {
    const r = Math.max(0, radius);
    const length = typeof curve.getLength === 'function' ? curve.getLength() : 10;
    const segments = Math.max(
      64,
      Math.min(1024, Math.ceil(length / Math.max(0.2, r * 0.25))),
    );
    const pts = curve.getPoints(segments);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const xz = pts.map((p) => {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      return { x: p.x, z: p.z };
    });
    return {
      points: xz,
      radiusSq: r * r,
      minX: minX - r,
      maxX: maxX + r,
      minZ: minZ - r,
      maxZ: maxZ + r,
    };
  });
}

function distSqPointToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-12) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  let t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * abx;
  const cz = az + t * abz;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

function isNearAnySpline(
  x: number,
  z: number,
  splines: SampledSplineXZ[],
): boolean {
  for (let s = 0; s < splines.length; s++) {
    const sp = splines[s];
    if (x < sp.minX || x > sp.maxX || z < sp.minZ || z > sp.maxZ) continue;
    const pts = sp.points;
    if (pts.length === 1) {
      const dx = x - pts[0].x;
      const dz = z - pts[0].z;
      if (dx * dx + dz * dz < sp.radiusSq) return true;
      continue;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      if (
        distSqPointToSegment2D(
          x,
          z,
          pts[i].x,
          pts[i].z,
          pts[i + 1].x,
          pts[i + 1].z,
        ) < sp.radiusSq
      ) {
        return true;
      }
    }
  }
  return false;
}

function collectSourceMeshes(template: THREE.Object3D): {
  entries: SourceMeshEntry[];
  templateBox: THREE.Box3;
} {
  template.updateWorldMatrix(true, true);
  const invTemplateWorld = template.matrixWorld.clone().invert();
  const entries: SourceMeshEntry[] = [];
  const templateBox = new THREE.Box3();
  const tmpBox = new THREE.Box3();

  template.traverse((child) => {
    if (!isMesh(child) || !child.geometry) return;
    if (!child.geometry.boundingBox) {
      child.geometry.computeBoundingBox();
    }
    const relativeMatrix = new THREE.Matrix4().multiplyMatrices(
      invTemplateWorld,
      child.matrixWorld,
    );
    entries.push({ mesh: child, relativeMatrix });
    if (child.geometry.boundingBox) {
      tmpBox.copy(child.geometry.boundingBox).applyMatrix4(relativeMatrix);
      templateBox.union(tmpBox);
    }
  });

  return { entries, templateBox };
}

/**
 * Deterministic seeded Bridson Poisson-disk scatter returning a `THREE.InstancedMesh`
 * (or a `THREE.Group` of `InstancedMesh`es when `template` contains multiple meshes,
 * such as a multi-material GLTF tree/prop).
 */
export function scatter(
  template: THREE.Object3D,
  bounds: ScatterBounds,
  opts: ScatterOptions = {},
): THREE.InstancedMesh | THREE.Group {
  const { entries, templateBox } = collectSourceMeshes(template);
  if (entries.length === 0) {
    throw new Error('scatter: template must contain at least one THREE.Mesh');
  }

  const { minX, maxX, minZ, maxZ, baseY } = normalizeBounds(bounds);
  const width = Math.max(0, maxX - minX);
  const depth = Math.max(0, maxZ - minZ);

  const minSpacing = Math.max(1e-4, opts.minSpacing ?? 1.0);
  const minSpacingSq = minSpacing * minSpacing;
  const maxCount = opts.count ?? 5000;
  const rng = createRng(opts.seed ?? 1337);

  const avoidPadding = opts.avoidPadding ?? 0;
  const avoidBoxes: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> =
    (opts.avoid ?? [])
      .map((obj) => {
        obj.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(obj);
        if (box.isEmpty()) return null;
        return {
          minX: box.min.x - avoidPadding,
          maxX: box.max.x + avoidPadding,
          minZ: box.min.z - avoidPadding,
          maxZ: box.max.z + avoidPadding,
        };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);

  const avoidSplines = prepareAvoidSplines(opts.avoidSplines);

  const surface = opts.surface;
  let surfaceIndex: SurfaceIndex | undefined = opts.surfaceIndex;
  let surfaceBox: THREE.Box3 | undefined;
  let raycaster: THREE.Raycaster | undefined;
  if (!surfaceIndex && surface) {
    surface.updateWorldMatrix(true, true);
    if (maxCount >= 24) {
      surfaceIndex = createSurfaceIndex(surface);
    } else {
      surfaceBox = new THREE.Box3().setFromObject(surface);
      raycaster = new THREE.Raycaster();
    }
  }

  const heightRange = opts.heightRange;
  const maxSlopeDeg =
    opts.maxSlopeDeg !== undefined
      ? Math.max(0, Math.min(90, opts.maxSlopeDeg))
      : undefined;
  const effectiveSlopeRange: [number, number] | undefined =
    opts.slopeRange && maxSlopeDeg !== undefined
      ? [opts.slopeRange[0], Math.min(opts.slopeRange[1], maxSlopeDeg)]
      : opts.slopeRange
        ? [opts.slopeRange[0], opts.slopeRange[1]]
        : maxSlopeDeg !== undefined
          ? [0, maxSlopeDeg]
          : undefined;
  const scaleMin = opts.scaleRange ? opts.scaleRange[0] : 1;
  const scaleMax = opts.scaleRange ? opts.scaleRange[1] : 1;
  const yawJitter = opts.yawJitter ?? true;
  const alignNormal = Math.max(0, Math.min(1, opts.alignNormal ?? 0));
  const sink = opts.sink ?? 0;

  // Spatial hash grid for O(1) Poisson spacing lookup.
  // Cap dense Int32Array at 1M cells (4 MB) and fall back to a sparse Map on huge terrains.
  const cellSize = minSpacing / Math.SQRT2;
  const cols = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(depth / cellSize));
  const totalCells = cols * rows;
  const useDenseGrid = totalCells <= 1_048_576;
  const denseGrid = useDenseGrid ? new Int32Array(totalCells).fill(-1) : null;
  const useNumericMapKey = !useDenseGrid && totalCells <= Number.MAX_SAFE_INTEGER;
  const sparseNumGrid = !useDenseGrid && useNumericMapKey ? new Map<number, number>() : null;
  const sparseStrGrid = !useDenseGrid && !useNumericMapKey ? new Map<string, number>() : null;

  const getCell = (gx: number, gz: number): number => {
    if (denseGrid) return denseGrid[gz * cols + gx];
    if (sparseNumGrid) return sparseNumGrid.get(gz * cols + gx) ?? -1;
    return sparseStrGrid!.get(`${gx},${gz}`) ?? -1;
  };
  const setCell = (gx: number, gz: number, index: number): void => {
    if (denseGrid) denseGrid[gz * cols + gx] = index;
    else if (sparseNumGrid) sparseNumGrid.set(gz * cols + gx, index);
    else sparseStrGrid!.set(`${gx},${gz}`, index);
  };

  const samples: PlacementSample[] = [];
  const active: number[] = [];

  const toGridCoords = (x: number, z: number): [number, number] => {
    const gx = Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / cellSize)));
    const gz = Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / cellSize)));
    return [gx, gz];
  };

  const hasNeighborTooClose = (x: number, z: number, gx: number, gz: number): boolean => {
    const r0 = Math.max(0, gz - 2);
    const r1 = Math.min(rows - 1, gz + 2);
    const c0 = Math.max(0, gx - 2);
    const c1 = Math.min(cols - 1, gx + 2);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const idx = getCell(c, r);
        if (idx === -1) continue;
        const p = samples[idx];
        const dx = p.x - x;
        const dz = p.z - z;
        if (dx * dx + dz * dz < minSpacingSq) {
          return true;
        }
      }
    }
    return false;
  };

  const isInsideAvoidBox = (x: number, z: number): boolean => {
    for (let i = 0; i < avoidBoxes.length; i++) {
      const b = avoidBoxes[i];
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        return true;
      }
    }
    return false;
  };

  const tryAccept = (x: number, z: number): boolean => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    const [gx, gz] = toGridCoords(x, z);
    if (hasNeighborTooClose(x, z, gx, gz)) return false;
    if (isInsideAvoidBox(x, z)) return false;
    if (isNearAnySpline(x, z, avoidSplines)) return false;

    let y = baseY;
    let normal = WORLD_UP;

    if (surfaceIndex) {
      const sample = surfaceIndex.sampleDown(x, z);
      if (!sample.hit) return false;
      y = sample.y;
      normal = sample.normal;
    } else if (surface) {
      const sample = sampleSurfaceDown(surface, x, z, surfaceBox, raycaster);
      if (!sample.hit) return false;
      y = sample.y;
      normal = sample.normal;
    }

    if (heightRange && (y < heightRange[0] || y > heightRange[1])) {
      return false;
    }

    if (effectiveSlopeRange) {
      const clampedY = Math.max(-1, Math.min(1, normal.y));
      const slopeDeg = Math.acos(clampedY) * RAD_TO_DEG;
      if (slopeDeg < effectiveSlopeRange[0] || slopeDeg > effectiveSlopeRange[1]) {
        return false;
      }
    }

    const scale =
      scaleMin === scaleMax ? scaleMin : scaleMin + rng() * (scaleMax - scaleMin);
    const yaw = yawJitter ? rng() * Math.PI * 2 : 0;

    const index = samples.length;
    samples.push({ x, y, z, normal, scale, yaw });
    setCell(gx, gz, index);
    active.push(index);
    return true;
  };

  const hasSurface = surface !== undefined || surfaceIndex !== undefined;
  const impossibleFilter =
    (heightRange !== undefined && heightRange[0] > heightRange[1]) ||
    (effectiveSlopeRange !== undefined &&
      effectiveSlopeRange[0] > effectiveSlopeRange[1]) ||
    (!hasSurface &&
      ((heightRange !== undefined &&
        (baseY < heightRange[0] || baseY > heightRange[1])) ||
        (effectiveSlopeRange !== undefined &&
          (0 < effectiveSlopeRange[0] || 0 > effectiveSlopeRange[1]))));

  if (width > 0 && depth > 0 && maxCount > 0 && !impossibleFilter) {
    const hasSurfaceFilter =
      heightRange !== undefined || effectiveSlopeRange !== undefined;
    const kCandidates = hasSurfaceFilter ? 48 : 30;
    const maxSeedFailures = hasSurfaceFilter
      ? Math.min(6000, Math.max(800, maxCount * 24))
      : Math.min(2000, Math.max(200, maxCount * 8));
    let seedFailures = 0;

    while (samples.length < maxCount && seedFailures < maxSeedFailures) {
      if (active.length === 0) {
        const sx = minX + rng() * width;
        const sz = minZ + rng() * depth;
        if (!tryAccept(sx, sz)) {
          seedFailures++;
        }
        continue;
      }

      const activeIdx = Math.floor(rng() * active.length);
      const origin = samples[active[activeIdx]];
      let placed = false;

      for (let attempt = 0; attempt < kCandidates; attempt++) {
        const angle = rng() * Math.PI * 2;
        const radius = minSpacing * (1 + rng());
        const cx = origin.x + Math.cos(angle) * radius;
        const cz = origin.z + Math.sin(angle) * radius;
        if (tryAccept(cx, cz)) {
          placed = true;
          break;
        }
      }

      if (!placed) {
        active[activeIdx] = active[active.length - 1];
        active.pop();
      }
    }
  }

  // Precompute instance transform matrices so template bottom sits flush at y - sink.
  const baseOffsetY = templateBox.isEmpty() ? 0 : -templateBox.min.y;
  const baseOffsetMat = new THREE.Matrix4().makeTranslation(0, baseOffsetY, 0);
  const instanceMatrices: THREE.Matrix4[] = new Array(samples.length);

  const qYaw = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();
  const qTotal = new THREE.Quaternion();
  const vPos = new THREE.Vector3();
  const vScale = new THREE.Vector3();
  const targetUp = new THREE.Vector3();

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    qYaw.setFromAxisAngle(WORLD_UP, s.yaw);
    if (alignNormal > 0) {
      targetUp.copy(WORLD_UP).lerp(s.normal, alignNormal).normalize();
      qTilt.setFromUnitVectors(WORLD_UP, targetUp);
      qTotal.multiplyQuaternions(qTilt, qYaw);
    } else {
      qTotal.copy(qYaw);
    }
    vPos.set(s.x, s.y - sink, s.z);
    vScale.set(s.scale, s.scale, s.scale);

    const mat = new THREE.Matrix4().compose(vPos, qTotal, vScale);
    mat.multiply(baseOffsetMat);
    instanceMatrices[i] = mat;
  }

  const role = opts.role ?? 'foliage';
  const relation: PlacementRelation = surface
    ? sink > 0
      ? { kind: 'embeddedIn', targetName: surface.name || surface.uuid, depth: sink }
      : {
          kind: 'groundedOn',
          targetName: surface.name || surface.uuid,
          ...(opts.sink !== undefined ? { sink: opts.sink } : {}),
        }
    : { kind: 'manual' };

  const buildInstancedMesh = (entry: SourceMeshEntry): THREE.InstancedMesh => {
    const im = new THREE.InstancedMesh(
      entry.mesh.geometry,
      entry.mesh.material,
      samples.length,
    );
    im.castShadow = opts.castShadow ?? entry.mesh.castShadow;
    im.receiveShadow = opts.receiveShadow ?? entry.mesh.receiveShadow;
    if (entry.mesh.customDepthMaterial) {
      im.customDepthMaterial = entry.mesh.customDepthMaterial;
    }
    if (entry.mesh.customDistanceMaterial) {
      im.customDistanceMaterial = entry.mesh.customDistanceMaterial;
    }

    const finalMat = new THREE.Matrix4();
    for (let i = 0; i < samples.length; i++) {
      finalMat.multiplyMatrices(instanceMatrices[i], entry.relativeMatrix);
      im.setMatrixAt(i, finalMat);
    }
    im.instanceMatrix.needsUpdate = true;
    if (samples.length > 0) {
      im.computeBoundingBox();
      im.computeBoundingSphere();
    }
    return im;
  };

  if (entries.length === 1) {
    const im = buildInstancedMesh(entries[0]);
    if (opts.name) im.name = opts.name;
    setStageblockMeta(im, { role, relation });
    return im;
  }

  const group = new THREE.Group();
  if (opts.name) group.name = opts.name;
  for (let i = 0; i < entries.length; i++) {
    const im = buildInstancedMesh(entries[i]);
    if (entries[i].mesh.name) {
      im.name = `${entries[i].mesh.name}_instanced`;
    }
    setStageblockMeta(im, { role, relation });
    group.add(im);
  }
  setStageblockMeta(group, { role, relation });
  return group;
}
