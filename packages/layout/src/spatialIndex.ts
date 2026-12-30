import * as THREE from 'three';
import type { SurfaceSample } from './place.js';

export interface SurfaceRaycastHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

export interface SurfaceIndexOptions {
  /** Optional explicit spatial grid cell size in world meters. */
  cellSize?: number;
  /** Maximum grid dimension per axis (default `128` for 2D XZ grid, capped at `48` per axis for 3D grid). */
  maxGridDim?: number;
}

export interface SurfaceIndex {
  readonly bounds: THREE.Box3;
  readonly triangleCount: number;
  /**
   * Raycasts straight down onto the indexed surface at `(x, z)` and returns the
   * highest hit point's Y coordinate and upward-facing world normal. Falls back
   * to `bounds.max.y` (or root world Y when empty) and `(0, 1, 0)` on a miss.
   */
  sampleDown(x: number, z: number): SurfaceSample;
  /**
   * Raycasts along `(origin, dir)` up to `maxDist` meters (with optional `minDist`
   * near clip, default `0`) and returns the closest hit or `null`.
   */
  raycastSegment(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    minDist?: number,
  ): SurfaceRaycastHit | null;
}

const DET_EPS = 1e-12;
const BARY_EPS = 1e-9;
const GRID_PAD = 1e-4;
const BRUTE_FORCE_THRESHOLD = 24;

// Material side encodings matching THREE.Side.
const SIDE_FRONT = 0;
const SIDE_BACK = 1;
const SIDE_DOUBLE = 2;

function encodeSide(side: THREE.Side | undefined): number {
  if (side === THREE.BackSide) return SIDE_BACK;
  if (side === THREE.DoubleSide) return SIDE_DOUBLE;
  return SIDE_FRONT;
}

function isMeshObject(obj: THREE.Object3D): obj is THREE.Mesh {
  return (obj as THREE.Mesh).isMesh === true;
}

function isInstancedMeshObject(obj: THREE.Object3D): obj is THREE.InstancedMesh {
  return (obj as THREE.InstancedMesh).isInstancedMesh === true;
}

function clampInt(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

interface Grid2D {
  nx: number;
  nz: number;
  minX: number;
  minZ: number;
  invCellX: number;
  invCellZ: number;
  cellOffsets: Uint32Array;
  cellTris: Uint32Array;
  overflowTris: Uint32Array;
}

interface Grid3D {
  nx: number;
  ny: number;
  nz: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  cellX: number;
  cellY: number;
  cellZ: number;
  invCellX: number;
  invCellY: number;
  invCellZ: number;
  cellOffsets: Uint32Array;
  cellTris: Uint32Array;
  overflowTris: Uint32Array;
  triStamp: Uint32Array;
  queryStamp: number;
}

interface TriangleDrawSlice {
  start: number;
  end: number;
  side: number;
}

function getMeshDrawSlices(mesh: THREE.Mesh): TriangleDrawSlice[] {
  const geom = mesh.geometry;
  if (!geom) return [];
  const posAttr = geom.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return [];

  const indexAttr = geom.getIndex();
  const totalCount = indexAttr ? indexAttr.count : posAttr.count;
  const drawRange = geom.drawRange;
  const rangeStart = Math.max(0, drawRange?.start ?? 0);
  const rangeCount =
    drawRange?.count !== undefined && Number.isFinite(drawRange.count)
      ? Math.max(0, drawRange.count)
      : totalCount;
  const rangeEnd = Math.min(totalCount, rangeStart + rangeCount);
  if (rangeEnd - rangeStart < 3) return [];

  const material = mesh.material;
  const slices: TriangleDrawSlice[] = [];

  if (Array.isArray(material)) {
    const groups = geom.groups;
    if (groups && groups.length > 0) {
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const mat = material[grp.materialIndex ?? 0];
        if (!mat) continue;
        const s = Math.max(rangeStart, grp.start);
        const e = Math.min(rangeEnd, grp.start + grp.count);
        const alignedEnd = s + Math.floor((e - s) / 3) * 3;
        if (alignedEnd - s >= 3) {
          slices.push({ start: s, end: alignedEnd, side: encodeSide(mat.side) });
        }
      }
      return slices;
    }
    const firstMat = material[0];
    if (!firstMat) return [];
    const alignedEnd = rangeStart + Math.floor((rangeEnd - rangeStart) / 3) * 3;
    if (alignedEnd - rangeStart >= 3) {
      slices.push({ start: rangeStart, end: alignedEnd, side: encodeSide(firstMat.side) });
    }
    return slices;
  }

  const alignedEnd = rangeStart + Math.floor((rangeEnd - rangeStart) / 3) * 3;
  if (alignedEnd - rangeStart >= 3) {
    slices.push({
      start: rangeStart,
      end: alignedEnd,
      side: encodeSide(material?.side),
    });
  }
  return slices;
}

/**
 * Extracts all mesh triangles from `surface` in world space and builds
 * a zero-dependency uniform spatial grid accelerator supporting fast vertical
 * `sampleDown(x, z)` queries and 3D DDA `raycastSegment(origin, dir, maxDist)`
 * queries matching `THREE.Raycaster` hits (including invisible collider meshes).
 */
export function createSurfaceIndex(
  surface: THREE.Object3D | THREE.Object3D[],
  opts: SurfaceIndexOptions = {},
): SurfaceIndex {
  const roots = Array.isArray(surface) ? surface : [surface];
  const explicitCellSize =
    opts.cellSize !== undefined && Number.isFinite(opts.cellSize) && opts.cellSize > 0
      ? opts.cellSize
      : undefined;
  const maxGridDim = Math.max(1, Math.floor(opts.maxGridDim ?? 128));

  let fallbackY = 0;
  let hasFallbackRoot = false;
  const meshes: Array<{ mesh: THREE.Mesh; slices: TriangleDrawSlice[] }> = [];
  let maxPossibleTris = 0;

  const visit = (obj: THREE.Object3D): void => {
    if (isMeshObject(obj)) {
      const slices = getMeshDrawSlices(obj);
      if (slices.length > 0) {
        let sliceTris = 0;
        for (let i = 0; i < slices.length; i++) {
          sliceTris += (slices[i].end - slices[i].start) / 3;
        }
        const instanceMult = isInstancedMeshObject(obj) ? Math.max(0, obj.count) : 1;
        if (sliceTris > 0 && instanceMult > 0) {
          meshes.push({ mesh: obj, slices });
          maxPossibleTris += sliceTris * instanceMult;
        }
      }
    }
    const children = obj.children;
    if (children) {
      for (let i = 0; i < children.length; i++) {
        visit(children[i]);
      }
    }
  };

  const tmpFallbackPos = new THREE.Vector3();
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i];
    if (!root) continue;
    root.updateWorldMatrix(true, true);
    if (!hasFallbackRoot) {
      root.getWorldPosition(tmpFallbackPos);
      fallbackY = tmpFallbackPos.y;
      hasFallbackRoot = true;
    }
    visit(root);
  }

  // Packed triangle buffer: 9 float64s per triangle:
  // [ax, ay, az, e1x, e1y, e1z, e2x, e2y, e2z]
  let triData = new Float64Array(maxPossibleTris * 9);
  let triSides = new Uint8Array(maxPossibleTris);
  // Packed triangle AABBs: 6 float64s per triangle:
  // [minX, minY, minZ, maxX, maxY, maxZ]
  let triBounds = new Float64Array(maxPossibleTris * 6);
  let triCount = 0;

  let bMinX = Infinity;
  let bMinY = Infinity;
  let bMinZ = Infinity;
  let bMaxX = -Infinity;
  let bMaxY = -Infinity;
  let bMaxZ = -Infinity;

  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  const appendMatrixTriangles = (
    posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    indexAttr: THREE.BufferAttribute | null,
    slices: TriangleDrawSlice[],
    mat: THREE.Matrix4,
  ): void => {
    const e = mat.elements;
    const m0 = e[0], m1 = e[1], m2 = e[2];
    const m4 = e[4], m5 = e[5], m6 = e[6];
    const m8 = e[8], m9 = e[9], m10 = e[10];
    const m12 = e[12], m13 = e[13], m14 = e[14];
    const flipWinding = mat.determinant() < 0;

    for (let s = 0; s < slices.length; s++) {
      const slice = slices[s];
      const side = slice.side;

      for (let idx = slice.start; idx < slice.end; idx += 3) {
        const i0 = indexAttr ? indexAttr.getX(idx) : idx;
        const i1Raw = indexAttr ? indexAttr.getX(idx + 1) : idx + 1;
        const i2Raw = indexAttr ? indexAttr.getX(idx + 2) : idx + 2;
        const i1 = flipWinding ? i2Raw : i1Raw;
        const i2 = flipWinding ? i1Raw : i2Raw;

        const lx0 = posAttr.getX(i0);
        const ly0 = posAttr.getY(i0);
        const lz0 = posAttr.getZ(i0);

        const lx1 = posAttr.getX(i1);
        const ly1 = posAttr.getY(i1);
        const lz1 = posAttr.getZ(i1);

        const lx2 = posAttr.getX(i2);
        const ly2 = posAttr.getY(i2);
        const lz2 = posAttr.getZ(i2);

        const ax = m0 * lx0 + m4 * ly0 + m8 * lz0 + m12;
        const ay = m1 * lx0 + m5 * ly0 + m9 * lz0 + m13;
        const az = m2 * lx0 + m6 * ly0 + m10 * lz0 + m14;

        const bx = m0 * lx1 + m4 * ly1 + m8 * lz1 + m12;
        const by = m1 * lx1 + m5 * ly1 + m9 * lz1 + m13;
        const bz = m2 * lx1 + m6 * ly1 + m10 * lz1 + m14;

        const cx = m0 * lx2 + m4 * ly2 + m8 * lz2 + m12;
        const cy = m1 * lx2 + m5 * ly2 + m9 * lz2 + m13;
        const cz = m2 * lx2 + m6 * ly2 + m10 * lz2 + m14;

        const e1x = bx - ax;
        const e1y = by - ay;
        const e1z = bz - az;

        const e2x = cx - ax;
        const e2y = cy - ay;
        const e2z = cz - az;

        // Skip degenerate zero-area triangles.
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        if (nx * nx + ny * ny + nz * nz < 1e-24) {
          continue;
        }

        const tMinX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
        const tMinY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
        const tMinZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
        const tMaxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
        const tMaxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
        const tMaxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);

        if (tMinX < bMinX) bMinX = tMinX;
        if (tMinY < bMinY) bMinY = tMinY;
        if (tMinZ < bMinZ) bMinZ = tMinZ;
        if (tMaxX > bMaxX) bMaxX = tMaxX;
        if (tMaxY > bMaxY) bMaxY = tMaxY;
        if (tMaxZ > bMaxZ) bMaxZ = tMaxZ;

        const dOff = triCount * 9;
        triData[dOff] = ax;
        triData[dOff + 1] = ay;
        triData[dOff + 2] = az;
        triData[dOff + 3] = e1x;
        triData[dOff + 4] = e1y;
        triData[dOff + 5] = e1z;
        triData[dOff + 6] = e2x;
        triData[dOff + 7] = e2y;
        triData[dOff + 8] = e2z;

        const bOff = triCount * 6;
        triBounds[bOff] = tMinX;
        triBounds[bOff + 1] = tMinY;
        triBounds[bOff + 2] = tMinZ;
        triBounds[bOff + 3] = tMaxX;
        triBounds[bOff + 4] = tMaxY;
        triBounds[bOff + 5] = tMaxZ;

        triSides[triCount] = side;
        triCount++;
      }
    }
  };

  for (let m = 0; m < meshes.length; m++) {
    const { mesh, slices } = meshes[m];
    const geom = mesh.geometry;
    const posAttr = geom.getAttribute('position');
    const indexAttr = geom.getIndex();

    if (isInstancedMeshObject(mesh)) {
      for (let inst = 0; inst < mesh.count; inst++) {
        mesh.getMatrixAt(inst, instMat);
        worldMat.multiplyMatrices(mesh.matrixWorld, instMat);
        appendMatrixTriangles(posAttr, indexAttr, slices, worldMat);
      }
    } else {
      appendMatrixTriangles(posAttr, indexAttr, slices, mesh.matrixWorld);
    }
  }

  // Trim buffers if degenerate triangles were skipped.
  if (triCount < maxPossibleTris) {
    triData = triData.subarray(0, triCount * 9);
    triSides = triSides.subarray(0, triCount);
    triBounds = triBounds.subarray(0, triCount * 6);
  }

  const bounds = new THREE.Box3();
  if (triCount > 0) {
    bounds.min.set(bMinX, bMinY, bMinZ);
    bounds.max.set(bMaxX, bMaxY, bMaxZ);
  }

  let grid2D: Grid2D | null = null;
  let grid3D: Grid3D | null = null;

  function buildGrid2D(): Grid2D {
    const minX = bMinX - GRID_PAD;
    const maxX = bMaxX + GRID_PAD;
    const minZ = bMinZ - GRID_PAD;
    const maxZ = bMaxZ + GRID_PAD;
    const spanX = Math.max(1e-6, maxX - minX);
    const spanZ = Math.max(1e-6, maxZ - minZ);

    let nx: number;
    let nz: number;
    if (explicitCellSize !== undefined) {
      nx = clampInt(Math.ceil(spanX / explicitCellSize), 1, maxGridDim);
      nz = clampInt(Math.ceil(spanZ / explicitCellSize), 1, maxGridDim);
    } else {
      const targetCells = Math.max(1, triCount * 0.25);
      const area = spanX * spanZ;
      const autoCell = Math.sqrt(area / targetCells);
      const safeCell = Math.max(1e-5, autoCell);
      nx = clampInt(Math.ceil(spanX / safeCell), 1, maxGridDim);
      nz = clampInt(Math.ceil(spanZ / safeCell), 1, maxGridDim);
    }

    const totalCells = nx * nz;
    const invCellX = nx / spanX;
    const invCellZ = nz / spanZ;
    const overflowCellLimit = Math.max(64, Math.floor(totalCells * 0.25));

    const counts = new Uint32Array(totalCells);
    const overflowList: number[] = [];

    for (let i = 0; i < triCount; i++) {
      const bOff = i * 6;
      const x0 = clampInt(Math.floor((triBounds[bOff] - GRID_PAD - minX) * invCellX), 0, nx - 1);
      const x1 = clampInt(Math.floor((triBounds[bOff + 3] + GRID_PAD - minX) * invCellX), 0, nx - 1);
      const z0 = clampInt(Math.floor((triBounds[bOff + 2] - GRID_PAD - minZ) * invCellZ), 0, nz - 1);
      const z1 = clampInt(Math.floor((triBounds[bOff + 5] + GRID_PAD - minZ) * invCellZ), 0, nz - 1);

      const spanned = (x1 - x0 + 1) * (z1 - z0 + 1);
      if (spanned > overflowCellLimit && totalCells > 64) {
        overflowList.push(i);
        continue;
      }

      for (let cz = z0; cz <= z1; cz++) {
        const row = cz * nx;
        for (let cx = x0; cx <= x1; cx++) {
          counts[row + cx]++;
        }
      }
    }

    const cellOffsets = new Uint32Array(totalCells + 1);
    let running = 0;
    for (let c = 0; c < totalCells; c++) {
      cellOffsets[c] = running;
      running += counts[c];
    }
    cellOffsets[totalCells] = running;

    const cellTris = new Uint32Array(running);
    const writeCursor = new Uint32Array(cellOffsets.subarray(0, totalCells));

    for (let i = 0; i < triCount; i++) {
      const bOff = i * 6;
      const x0 = clampInt(Math.floor((triBounds[bOff] - GRID_PAD - minX) * invCellX), 0, nx - 1);
      const x1 = clampInt(Math.floor((triBounds[bOff + 3] + GRID_PAD - minX) * invCellX), 0, nx - 1);
      const z0 = clampInt(Math.floor((triBounds[bOff + 2] - GRID_PAD - minZ) * invCellZ), 0, nz - 1);
      const z1 = clampInt(Math.floor((triBounds[bOff + 5] + GRID_PAD - minZ) * invCellZ), 0, nz - 1);

      const spanned = (x1 - x0 + 1) * (z1 - z0 + 1);
      if (spanned > overflowCellLimit && totalCells > 64) {
        continue;
      }

      for (let cz = z0; cz <= z1; cz++) {
        const row = cz * nx;
        for (let cx = x0; cx <= x1; cx++) {
          const cell = row + cx;
          cellTris[writeCursor[cell]++] = i;
        }
      }
    }

    return {
      nx,
      nz,
      minX,
      minZ,
      invCellX,
      invCellZ,
      cellOffsets,
      cellTris,
      overflowTris: Uint32Array.from(overflowList),
    };
  }

  function buildGrid3D(): Grid3D {
    const minX = bMinX - GRID_PAD;
    const minY = bMinY - GRID_PAD;
    const minZ = bMinZ - GRID_PAD;
    const maxX = bMaxX + GRID_PAD;
    const maxY = bMaxY + GRID_PAD;
    const maxZ = bMaxZ + GRID_PAD;

    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);
    const spanZ = Math.max(1e-5, maxZ - minZ);
    const max3dDim = Math.min(maxGridDim, 48);

    let nx: number;
    let ny: number;
    let nz: number;

    if (explicitCellSize !== undefined) {
      nx = clampInt(Math.ceil(spanX / explicitCellSize), 1, max3dDim);
      ny = bMaxY - bMinY <= 1e-5 ? 1 : clampInt(Math.ceil(spanY / explicitCellSize), 1, max3dDim);
      nz = clampInt(Math.ceil(spanZ / explicitCellSize), 1, max3dDim);
    } else {
      const targetCells = Math.min(32768, Math.max(1, triCount * 0.25));
      const maxSpan = Math.max(spanX, spanY, spanZ);
      const effX = bMaxX - bMinX <= 1e-5 ? 0 : spanX;
      const effY = bMaxY - bMinY <= 1e-5 ? 0 : spanY;
      const effZ = bMaxZ - bMinZ <= 1e-5 ? 0 : spanZ;

      const activeDims = (effX > 0 ? 1 : 0) + (effY > 0 ? 1 : 0) + (effZ > 0 ? 1 : 0);
      let cellEstimate: number;
      if (activeDims === 3) {
        cellEstimate = Math.cbrt((effX * effY * effZ) / targetCells);
      } else if (activeDims === 2) {
        const area =
          (effX > 0 ? effX : 1) * (effY > 0 ? effY : 1) * (effZ > 0 ? effZ : 1);
        cellEstimate = Math.sqrt(area / targetCells);
      } else {
        cellEstimate = maxSpan / Math.max(1, Math.min(max3dDim, targetCells));
      }
      const safeCell = Math.max(maxSpan / max3dDim, cellEstimate, 1e-5);
      nx = effX > 0 ? clampInt(Math.ceil(spanX / safeCell), 1, max3dDim) : 1;
      ny = effY > 0 ? clampInt(Math.ceil(spanY / safeCell), 1, max3dDim) : 1;
      nz = effZ > 0 ? clampInt(Math.ceil(spanZ / safeCell), 1, max3dDim) : 1;
    }

    // Enforce total 3D cell cap (~48k) so extreme aspect ratios stay lean.
    while (nx * ny * nz > 49152) {
      if (nx >= ny && nx >= nz && nx > 1) nx = Math.ceil(nx * 0.75);
      else if (nz >= ny && nz > 1) nz = Math.ceil(nz * 0.75);
      else if (ny > 1) ny = Math.ceil(ny * 0.75);
      else break;
    }

    const totalCells = nx * ny * nz;
    const cellX = spanX / nx;
    const cellY = spanY / ny;
    const cellZ = spanZ / nz;
    const invCellX = nx / spanX;
    const invCellY = ny / spanY;
    const invCellZ = nz / spanZ;
    const overflowCellLimit = Math.max(64, Math.min(512, Math.floor(totalCells * 0.25)));

    const counts = new Uint32Array(totalCells);
    const overflowList: number[] = [];
    const strideY = nx;
    const strideZ = nx * ny;

    for (let i = 0; i < triCount; i++) {
      const bOff = i * 6;
      const x0 = clampInt(Math.floor((triBounds[bOff] - GRID_PAD - minX) * invCellX), 0, nx - 1);
      const y0 = clampInt(Math.floor((triBounds[bOff + 1] - GRID_PAD - minY) * invCellY), 0, ny - 1);
      const z0 = clampInt(Math.floor((triBounds[bOff + 2] - GRID_PAD - minZ) * invCellZ), 0, nz - 1);
      const x1 = clampInt(Math.floor((triBounds[bOff + 3] + GRID_PAD - minX) * invCellX), 0, nx - 1);
      const y1 = clampInt(Math.floor((triBounds[bOff + 4] + GRID_PAD - minY) * invCellY), 0, ny - 1);
      const z1 = clampInt(Math.floor((triBounds[bOff + 5] + GRID_PAD - minZ) * invCellZ), 0, nz - 1);

      const spanned = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
      if (spanned > overflowCellLimit && totalCells > 64) {
        overflowList.push(i);
        continue;
      }

      for (let cz = z0; cz <= z1; cz++) {
        const zOff = cz * strideZ;
        for (let cy = y0; cy <= y1; cy++) {
          const yOff = zOff + cy * strideY;
          for (let cx = x0; cx <= x1; cx++) {
            counts[yOff + cx]++;
          }
        }
      }
    }

    const cellOffsets = new Uint32Array(totalCells + 1);
    let running = 0;
    for (let c = 0; c < totalCells; c++) {
      cellOffsets[c] = running;
      running += counts[c];
    }
    cellOffsets[totalCells] = running;

    const cellTris = new Uint32Array(running);
    const writeCursor = new Uint32Array(cellOffsets.subarray(0, totalCells));

    for (let i = 0; i < triCount; i++) {
      const bOff = i * 6;
      const x0 = clampInt(Math.floor((triBounds[bOff] - GRID_PAD - minX) * invCellX), 0, nx - 1);
      const y0 = clampInt(Math.floor((triBounds[bOff + 1] - GRID_PAD - minY) * invCellY), 0, ny - 1);
      const z0 = clampInt(Math.floor((triBounds[bOff + 2] - GRID_PAD - minZ) * invCellZ), 0, nz - 1);
      const x1 = clampInt(Math.floor((triBounds[bOff + 3] + GRID_PAD - minX) * invCellX), 0, nx - 1);
      const y1 = clampInt(Math.floor((triBounds[bOff + 4] + GRID_PAD - minY) * invCellY), 0, ny - 1);
      const z1 = clampInt(Math.floor((triBounds[bOff + 5] + GRID_PAD - minZ) * invCellZ), 0, nz - 1);

      const spanned = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
      if (spanned > overflowCellLimit && totalCells > 64) {
        continue;
      }

      for (let cz = z0; cz <= z1; cz++) {
        const zOff = cz * strideZ;
        for (let cy = y0; cy <= y1; cy++) {
          const yOff = zOff + cy * strideY;
          for (let cx = x0; cx <= x1; cx++) {
            const cell = yOff + cx;
            cellTris[writeCursor[cell]++] = i;
          }
        }
      }
    }

    return {
      nx,
      ny,
      nz,
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      cellX,
      cellY,
      cellZ,
      invCellX,
      invCellY,
      invCellZ,
      cellOffsets,
      cellTris,
      overflowTris: Uint32Array.from(overflowList),
      triStamp: new Uint32Array(triCount),
      queryStamp: 0,
    };
  }

  // Eagerly build 2D XZ grid when triangle count justifies acceleration.
  if (triCount > BRUTE_FORCE_THRESHOLD) {
    grid2D = buildGrid2D();
  }

  function computeTriangleNormal(triIdx: number, negate: boolean): THREE.Vector3 {
    const dOff = triIdx * 9;
    const e1x = triData[dOff + 3];
    const e1y = triData[dOff + 4];
    const e1z = triData[dOff + 5];
    const e2x = triData[dOff + 6];
    const e2y = triData[dOff + 7];
    const e2z = triData[dOff + 8];

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const invLen = (negate ? -1 : 1) / len;
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      return new THREE.Vector3(nx, ny, nz);
    }
    return new THREE.Vector3(0, 1, 0);
  }

  function testDownTriangle(triIdx: number, x: number, z: number): number {
    const bOff = triIdx * 6;
    if (
      x < triBounds[bOff] - BARY_EPS ||
      x > triBounds[bOff + 3] + BARY_EPS ||
      z < triBounds[bOff + 2] - BARY_EPS ||
      z > triBounds[bOff + 5] + BARY_EPS
    ) {
      return -Infinity;
    }

    const dOff = triIdx * 9;
    const ax = triData[dOff];
    const ay = triData[dOff + 1];
    const az = triData[dOff + 2];
    const e1x = triData[dOff + 3];
    const e1y = triData[dOff + 4];
    const e1z = triData[dOff + 5];
    const e2x = triData[dOff + 6];
    const e2y = triData[dOff + 7];
    const e2z = triData[dOff + 8];

    // Vertical ray dir = (0, -1, 0):
    // det = dot(e1, dir x e2) = e1z * e2x - e1x * e2z
    const det = e1z * e2x - e1x * e2z;
    const side = triSides[triIdx];
    if (side === SIDE_FRONT) {
      if (det <= DET_EPS) return -Infinity;
    } else if (side === SIDE_BACK) {
      if (det >= -DET_EPS) return -Infinity;
    } else {
      if (det > -DET_EPS && det < DET_EPS) return -Infinity;
    }

    const dx = x - ax;
    const dz = z - az;
    const invDet = 1 / det;
    const u = (dz * e2x - dx * e2z) * invDet;
    if (u < -BARY_EPS || u > 1 + BARY_EPS) return -Infinity;

    const v = (e1z * dx - e1x * dz) * invDet;
    if (v < -BARY_EPS || u + v > 1 + BARY_EPS) return -Infinity;

    return ay + u * e1y + v * e2y;
  }

  function sampleDown(x: number, z: number): SurfaceSample {
    if (
      triCount === 0 ||
      x < bMinX - BARY_EPS ||
      x > bMaxX + BARY_EPS ||
      z < bMinZ - BARY_EPS ||
      z > bMaxZ + BARY_EPS
    ) {
      return {
        y: triCount > 0 ? bMaxY : fallbackY,
        normal: new THREE.Vector3(0, 1, 0),
        hit: false,
      };
    }

    let bestY = -Infinity;
    let bestTri = -1;

    if (!grid2D) {
      for (let i = 0; i < triCount; i++) {
        const y = testDownTriangle(i, x, z);
        if (y > bestY) {
          bestY = y;
          bestTri = i;
        }
      }
    } else {
      const cx = clampInt(Math.floor((x - grid2D.minX) * grid2D.invCellX), 0, grid2D.nx - 1);
      const cz = clampInt(Math.floor((z - grid2D.minZ) * grid2D.invCellZ), 0, grid2D.nz - 1);
      const cell = cz * grid2D.nx + cx;
      const start = grid2D.cellOffsets[cell];
      const end = grid2D.cellOffsets[cell + 1];
      const cellTris = grid2D.cellTris;

      for (let k = start; k < end; k++) {
        const triIdx = cellTris[k];
        const y = testDownTriangle(triIdx, x, z);
        if (y > bestY) {
          bestY = y;
          bestTri = triIdx;
        }
      }

      const overflow = grid2D.overflowTris;
      for (let k = 0; k < overflow.length; k++) {
        const triIdx = overflow[k];
        const y = testDownTriangle(triIdx, x, z);
        if (y > bestY) {
          bestY = y;
          bestTri = triIdx;
        }
      }
    }

    if (bestTri !== -1) {
      const normal = computeTriangleNormal(bestTri, false);
      if (normal.y < 0) {
        normal.negate();
      }
      return { y: bestY, normal, hit: true };
    }

    return {
      y: bMaxY,
      normal: new THREE.Vector3(0, 1, 0),
      hit: false,
    };
  }

  function raycastSegment(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    minDist = 0,
  ): SurfaceRaycastHit | null {
    if (triCount === 0 || maxDist < minDist || maxDist < 0) {
      return null;
    }

    const dirLenSq = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z;
    if (dirLenSq < 1e-24) {
      return null;
    }
    const invDirLen = 1 / Math.sqrt(dirLenSq);
    const dx = dir.x * invDirLen;
    const dy = dir.y * invDirLen;
    const dz = dir.z * invDirLen;
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const nearClip = Math.max(0, minDist);

    // Quick ray-AABB test against overall surface bounds.
    let tEnter = nearClip;
    let tExit = maxDist;

    const minBX = bMinX - GRID_PAD;
    const maxBX = bMaxX + GRID_PAD;
    const minBY = bMinY - GRID_PAD;
    const maxBY = bMaxY + GRID_PAD;
    const minBZ = bMinZ - GRID_PAD;
    const maxBZ = bMaxZ + GRID_PAD;

    if (Math.abs(dx) < 1e-12) {
      if (ox < minBX || ox > maxBX) return null;
    } else {
      const inv = 1 / dx;
      let t1 = (minBX - ox) * inv;
      let t2 = (maxBX - ox) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tEnter) tEnter = t1;
      if (t2 < tExit) tExit = t2;
      if (tEnter > tExit) return null;
    }

    if (Math.abs(dy) < 1e-12) {
      if (oy < minBY || oy > maxBY) return null;
    } else {
      const inv = 1 / dy;
      let t1 = (minBY - oy) * inv;
      let t2 = (maxBY - oy) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tEnter) tEnter = t1;
      if (t2 < tExit) tExit = t2;
      if (tEnter > tExit) return null;
    }

    if (Math.abs(dz) < 1e-12) {
      if (oz < minBZ || oz > maxBZ) return null;
    } else {
      const inv = 1 / dz;
      let t1 = (minBZ - oz) * inv;
      let t2 = (maxBZ - oz) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tEnter) tEnter = t1;
      if (t2 < tExit) tExit = t2;
      if (tEnter > tExit) return null;
    }

    let bestT = maxDist;
    let bestTri = -1;
    let bestDet = 0;

    const testTri3D = (triIdx: number): void => {
      const dOff = triIdx * 9;
      const ax = triData[dOff];
      const ay = triData[dOff + 1];
      const az = triData[dOff + 2];
      const e1x = triData[dOff + 3];
      const e1y = triData[dOff + 4];
      const e1z = triData[dOff + 5];
      const e2x = triData[dOff + 6];
      const e2y = triData[dOff + 7];
      const e2z = triData[dOff + 8];

      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;

      const det = e1x * px + e1y * py + e1z * pz;
      const side = triSides[triIdx];
      if (side === SIDE_FRONT) {
        if (det <= DET_EPS) return;
      } else if (side === SIDE_BACK) {
        if (det >= -DET_EPS) return;
      } else {
        if (det > -DET_EPS && det < DET_EPS) return;
      }

      const invDet = 1 / det;
      const tx = ox - ax;
      const ty = oy - ay;
      const tz = oz - az;

      const u = (tx * px + ty * py + tz * pz) * invDet;
      if (u < -BARY_EPS || u > 1 + BARY_EPS) return;

      const qx = ty * e1z - tz * e1y;
      const qy = tz * e1x - tx * e1z;
      const qz = tx * e1y - ty * e1x;

      const v = (dx * qx + dy * qy + dz * qz) * invDet;
      if (v < -BARY_EPS || u + v > 1 + BARY_EPS) return;

      const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
      if (t < nearClip || t > bestT) return;

      bestT = t;
      bestTri = triIdx;
      bestDet = det;
    };

    if (triCount <= BRUTE_FORCE_THRESHOLD) {
      for (let i = 0; i < triCount; i++) {
        testTri3D(i);
      }
    } else {
      if (!grid3D) {
        grid3D = buildGrid3D();
      }
      const g = grid3D;
      g.queryStamp++;
      if (g.queryStamp === 0xffffffff) {
        g.triStamp.fill(0);
        g.queryStamp = 1;
      }
      const stamp = g.queryStamp;
      const triStamp = g.triStamp;

      // Test overflow triangles once upfront so bestT tightens immediately.
      const overflow = g.overflowTris;
      for (let k = 0; k < overflow.length; k++) {
        const triIdx = overflow[k];
        triStamp[triIdx] = stamp;
        testTri3D(triIdx);
      }

      // 3D Amanatides & Woo DDA traversal from tEnter through min(tExit, bestT).
      const startX = ox + dx * tEnter;
      const startY = oy + dy * tEnter;
      const startZ = oz + dz * tEnter;

      let ix = clampInt(Math.floor((startX - g.minX) * g.invCellX), 0, g.nx - 1);
      let iy = clampInt(Math.floor((startY - g.minY) * g.invCellY), 0, g.ny - 1);
      let iz = clampInt(Math.floor((startZ - g.minZ) * g.invCellZ), 0, g.nz - 1);

      let stepX = 0;
      let tNextX = Infinity;
      let tDeltaX = Infinity;
      if (dx > 1e-12) {
        stepX = 1;
        tNextX = (g.minX + (ix + 1) * g.cellX - ox) / dx;
        tDeltaX = g.cellX / dx;
      } else if (dx < -1e-12) {
        stepX = -1;
        tNextX = (g.minX + ix * g.cellX - ox) / dx;
        tDeltaX = -g.cellX / dx;
      }

      let stepY = 0;
      let tNextY = Infinity;
      let tDeltaY = Infinity;
      if (dy > 1e-12) {
        stepY = 1;
        tNextY = (g.minY + (iy + 1) * g.cellY - oy) / dy;
        tDeltaY = g.cellY / dy;
      } else if (dy < -1e-12) {
        stepY = -1;
        tNextY = (g.minY + iy * g.cellY - oy) / dy;
        tDeltaY = -g.cellY / dy;
      }

      let stepZ = 0;
      let tNextZ = Infinity;
      let tDeltaZ = Infinity;
      if (dz > 1e-12) {
        stepZ = 1;
        tNextZ = (g.minZ + (iz + 1) * g.cellZ - oz) / dz;
        tDeltaZ = g.cellZ / dz;
      } else if (dz < -1e-12) {
        stepZ = -1;
        tNextZ = (g.minZ + iz * g.cellZ - oz) / dz;
        tDeltaZ = -g.cellZ / dz;
      }

      const strideY = g.nx;
      const strideZ = g.nx * g.ny;
      const cellOffsets = g.cellOffsets;
      const cellTris = g.cellTris;
      const maxSteps = g.nx + g.ny + g.nz + 4;

      for (let step = 0; step < maxSteps; step++) {
        const cell = iz * strideZ + iy * strideY + ix;
        const start = cellOffsets[cell];
        const end = cellOffsets[cell + 1];

        for (let k = start; k < end; k++) {
          const triIdx = cellTris[k];
          if (triStamp[triIdx] === stamp) continue;
          triStamp[triIdx] = stamp;
          testTri3D(triIdx);
        }

        const tBoundary =
          tNextX < tNextY
            ? tNextX < tNextZ
              ? tNextX
              : tNextZ
            : tNextY < tNextZ
              ? tNextY
              : tNextZ;

        if (tBoundary > bestT + 1e-9 || tBoundary > tExit + 1e-9) {
          break;
        }

        if (tNextX <= tNextY && tNextX <= tNextZ) {
          ix += stepX;
          if (ix < 0 || ix >= g.nx) break;
          tNextX += tDeltaX;
        } else if (tNextY <= tNextZ) {
          iy += stepY;
          if (iy < 0 || iy >= g.ny) break;
          tNextY += tDeltaY;
        } else {
          iz += stepZ;
          if (iz < 0 || iz >= g.nz) break;
          tNextZ += tDeltaZ;
        }
      }
    }

    if (bestTri === -1) {
      return null;
    }

    return {
      distance: bestT,
      point: new THREE.Vector3(ox + dx * bestT, oy + dy * bestT, oz + dz * bestT),
      normal: computeTriangleNormal(bestTri, bestDet < 0),
    };
  }

  return {
    bounds,
    triangleCount: triCount,
    sampleDown,
    raycastSegment,
  };
}
