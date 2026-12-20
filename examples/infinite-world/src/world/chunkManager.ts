import * as THREE from 'three';
import { createWater, type WaterHandle } from '../stageblock/water.js';
import {
  createProceduralLandmark,
  type FoliageTemplates,
  type TreeSpecies,
} from './landmarks.js';
import type { WorldMaterialSet } from './materials.js';
import {
  CHUNK_SIZE,
  WATER_LEVEL,
  type ChunkSpawnData,
  type WorldGenerator,
} from './worldGen.js';

export const LOAD_RADIUS = 3;
export const UNLOAD_RADIUS = 4;
export const MAX_ACTIVE_CHUNKS = (LOAD_RADIUS * 2 + 1) * (LOAD_RADIUS * 2 + 1); // 49
export const TERRAIN_SKIRT_DEPTH = 2.5;

export type ChunkLod = 0 | 1 | 2;

export const LOD_SEGMENTS: Record<ChunkLod, number> = {
  0: 48,
  1: 24,
  2: 12,
};

export const EDGE_NORTH = 1 << 0;
export const EDGE_SOUTH = 1 << 1;
export const EDGE_WEST = 1 << 2;
export const EDGE_EAST = 1 << 3;

export type PoolId =
  | 'tree_pine_bark_shadow'
  | 'tree_pine_leaves_shadow'
  | 'tree_pine_bark_noshadow'
  | 'tree_pine_leaves_noshadow'
  | 'tree_oak_bark_shadow'
  | 'tree_oak_leaves_shadow'
  | 'tree_oak_bark_noshadow'
  | 'tree_oak_leaves_noshadow'
  | 'tree_birch_bark_shadow'
  | 'tree_birch_leaves_shadow'
  | 'tree_birch_bark_noshadow'
  | 'tree_birch_leaves_noshadow'
  | 'boulder_v0_shadow'
  | 'boulder_v1_shadow'
  | 'boulder_v0_noshadow'
  | 'boulder_v1_noshadow'
  | 'grass_v0'
  | 'grass_v1'
  | 'grass_v2';

export interface ChunkPoolBatch {
  readonly poolId: PoolId;
  readonly count: number;
  readonly matrices: Float32Array;
  readonly colors?: Float32Array;
}

export interface WaterAtmosphereConfig {
  mistUniforms?: Record<string, THREE.IUniform<unknown>>;
  mistParsFragment?: string;
  mistFragment?: string;
  sunDirection?: THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  skyHorizonColor?: THREE.ColorRepresentation;
  skyTopColor?: THREE.ColorRepresentation;
  deepColor?: THREE.ColorRepresentation;
  shallowColor?: THREE.ColorRepresentation;
}

export interface ChunkManagerOptions {
  scene: THREE.Scene;
  worldGen: WorldGenerator;
  materials: WorldMaterialSet;
  foliage: FoliageTemplates;
  setupCsmObject?: (root: THREE.Object3D) => void;
  isWebGpu?: boolean;
  enableWater?: boolean;
  water?: WaterAtmosphereConfig;
}

export interface LoadedChunk {
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  readonly lod: ChunkLod;
  readonly edgeMask: number;
  readonly group: THREE.Group;
  readonly terrainMesh: THREE.Mesh;
  readonly terrainGeometry: THREE.BufferGeometry;
  readonly waterHandle: WaterHandle | null;
  readonly waterMesh: THREE.Mesh | null;
  readonly instancedMeshes: THREE.InstancedMesh[];
  readonly poolBatches: ChunkPoolBatch[];
  readonly landmarkGroups: THREE.Group[];
  readonly spawnData: ChunkSpawnData;
  readonly ownsWaterResources: boolean;
}

export interface ChunkManagerStats {
  activeChunks: number;
  loadedChunksTotal: number;
  disposedChunksTotal: number;
  activeInstances: number;
  activeWaterChunks: number;
}

export interface ChunkManager {
  update(
    worldX: number,
    worldZ: number,
    dt?: number,
    elapsed?: number,
    maxBuildsPerFrame?: number,
  ): void;
  streamAt(worldX: number, worldZ: number): void;
  updateWaterAtmosphere(params: Partial<WaterAtmosphereConfig>): void;
  getChunk(cx: number, cz: number): LoadedChunk | undefined;
  getAllChunks(): LoadedChunk[];
  getPooledInstancedMeshes(): THREE.InstancedMesh[];
  getStats(): ChunkManagerStats;
  disposeAll(): void;
}

interface PoolSlot {
  readonly id: PoolId;
  readonly name: string;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly supportsColor: boolean;
  mesh: THREE.InstancedMesh | null;
  capacity: number;
  activeCount: number;
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function computeChunkLod(
  cx: number,
  cz: number,
  centerCx: number,
  centerCz: number,
): ChunkLod {
  const dist = Math.max(Math.abs(cx - centerCx), Math.abs(cz - centerCz));
  if (dist <= 1) return 0;
  if (dist === 2) return 1;
  return 2;
}

export function computeChunkEdgeMask(
  cx: number,
  cz: number,
  centerCx: number,
  centerCz: number,
  lod: ChunkLod,
): number {
  let mask = 0;
  if (computeChunkLod(cx, cz - 1, centerCx, centerCz) > lod) mask |= EDGE_NORTH;
  if (computeChunkLod(cx, cz + 1, centerCx, centerCz) > lod) mask |= EDGE_SOUTH;
  if (computeChunkLod(cx - 1, cz, centerCx, centerCz) > lod) mask |= EDGE_WEST;
  if (computeChunkLod(cx + 1, cz, centerCx, centerCz) > lod) mask |= EDGE_EAST;
  return mask;
}

/**
 * Builds an indexed, seamless terrain `BufferGeometry` for chunk `(cx, cz)` at `lod`,
 * applying exact world-space border coordinates, odd-vertex midpoint snapping along edges
 * facing coarser LOD neighbors (`edgeMask`), and a `2.5m` downward perimeter skirt.
 */
export function buildTerrainChunkGeometry(
  worldGen: WorldGenerator,
  cx: number,
  cz: number,
  lod: ChunkLod,
  edgeMask = 0,
): THREE.BufferGeometry {
  const segs = LOD_SEGMENTS[lod];
  const stride = segs + 1;
  const surfaceVertCount = stride * stride;
  const skirtVertCount = stride * 4;
  const totalVerts = surfaceVertCount + skirtVertCount;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  const baseX = cx * CHUNK_SIZE;
  const baseZ = cz * CHUNK_SIZE;
  const tmpN = { x: 0, y: 1, z: 0 };

  for (let iz = 0; iz <= segs; iz++) {
    const wz = baseZ + (iz / segs) * CHUNK_SIZE;
    for (let ix = 0; ix <= segs; ix++) {
      const wx = baseX + (ix / segs) * CHUNK_SIZE;
      const idx = iz * stride + ix;
      const y = worldGen.sampleHeight(wx, wz);
      worldGen.sampleNormal(wx, wz, tmpN);

      const p3 = idx * 3;
      positions[p3] = wx;
      positions[p3 + 1] = y;
      positions[p3 + 2] = wz;

      normals[p3] = tmpN.x;
      normals[p3 + 1] = tmpN.y;
      normals[p3 + 2] = tmpN.z;

      const u2 = idx * 2;
      uvs[u2] = wx * 0.1;
      uvs[u2 + 1] = wz * 0.1;
    }
  }

  // Snap odd border vertices onto linear midpoint of adjacent even vertices when facing coarser LODs
  const snapEdgeVertex = (vIdx: number, prevIdx: number, nextIdx: number): void => {
    const vp = vIdx * 3;
    const pp = prevIdx * 3;
    const np = nextIdx * 3;
    positions[vp + 1] = 0.5 * (positions[pp + 1] + positions[np + 1]);

    const nx = normals[pp] + normals[np];
    const ny = normals[pp + 1] + normals[np + 1];
    const nz = normals[pp + 2] + normals[np + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[vp] = nx / len;
    normals[vp + 1] = ny / len;
    normals[vp + 2] = nz / len;
  };

  if ((edgeMask & EDGE_NORTH) !== 0) {
    for (let ix = 1; ix < segs; ix += 2) {
      snapEdgeVertex(ix, ix - 1, ix + 1);
    }
  }
  if ((edgeMask & EDGE_SOUTH) !== 0) {
    const rowOff = segs * stride;
    for (let ix = 1; ix < segs; ix += 2) {
      snapEdgeVertex(rowOff + ix, rowOff + ix - 1, rowOff + ix + 1);
    }
  }
  if ((edgeMask & EDGE_WEST) !== 0) {
    for (let iz = 1; iz < segs; iz += 2) {
      snapEdgeVertex(iz * stride, (iz - 1) * stride, (iz + 1) * stride);
    }
  }
  if ((edgeMask & EDGE_EAST) !== 0) {
    for (let iz = 1; iz < segs; iz += 2) {
      snapEdgeVertex(iz * stride + segs, (iz - 1) * stride + segs, (iz + 1) * stride + segs);
    }
  }

  const surfaceTriCount = segs * segs * 2;
  const skirtTriCount = segs * 4 * 2;
  const indices = new Uint32Array((surfaceTriCount + skirtTriCount) * 3);
  let iPtr = 0;

  // Surface grid triangles (+Y upward CCW winding)
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[iPtr++] = a;
      indices[iPtr++] = c;
      indices[iPtr++] = b;
      indices[iPtr++] = b;
      indices[iPtr++] = c;
      indices[iPtr++] = d;
    }
  }

  // Append 2.5m downward perimeter skirts sharing edge positions/normals/UVs
  let skirtCursor = surfaceVertCount;
  const appendSkirtEdge = (
    getSurfaceIdx: (step: number) => number,
    flipWinding: boolean,
  ): void => {
    const skirtStart = skirtCursor;
    for (let k = 0; k <= segs; k++) {
      const sIdx = getSurfaceIdx(k);
      const sp = sIdx * 3;
      const kp = skirtCursor * 3;
      positions[kp] = positions[sp];
      positions[kp + 1] = positions[sp + 1] - TERRAIN_SKIRT_DEPTH;
      positions[kp + 2] = positions[sp + 2];

      normals[kp] = normals[sp];
      normals[kp + 1] = normals[sp + 1];
      normals[kp + 2] = normals[sp + 2];

      uvs[skirtCursor * 2] = uvs[sIdx * 2];
      uvs[skirtCursor * 2 + 1] = uvs[sIdx * 2 + 1];
      skirtCursor++;
    }

    for (let k = 0; k < segs; k++) {
      const s0 = getSurfaceIdx(k);
      const s1 = getSurfaceIdx(k + 1);
      const k0 = skirtStart + k;
      const k1 = skirtStart + k + 1;
      if (flipWinding) {
        indices[iPtr++] = s0;
        indices[iPtr++] = k0;
        indices[iPtr++] = s1;
        indices[iPtr++] = s1;
        indices[iPtr++] = k0;
        indices[iPtr++] = k1;
      } else {
        indices[iPtr++] = s0;
        indices[iPtr++] = s1;
        indices[iPtr++] = k0;
        indices[iPtr++] = s1;
        indices[iPtr++] = k1;
        indices[iPtr++] = k0;
      }
    }
  };

  appendSkirtEdge((k) => k, false);
  appendSkirtEdge((k) => segs * stride + k, true);
  appendSkirtEdge((k) => k * stride, true);
  appendSkirtEdge((k) => k * stride + segs, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function deterministicUnitHash(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

export function createChunkManager(opts: ChunkManagerOptions): ChunkManager {
  const { scene, worldGen, materials, foliage } = opts;
  const isWebGpu = Boolean(opts.isWebGpu);
  const enableWater = opts.enableWater !== false;

  const waterAtmo: {
    mistUniforms?: Record<string, THREE.IUniform<unknown>>;
    mistParsFragment?: string;
    mistFragment?: string;
    sunDirection: THREE.Vector3;
    sunColor: THREE.Color;
    skyHorizonColor: THREE.Color;
    skyTopColor: THREE.Color;
    deepColor: THREE.Color;
    shallowColor: THREE.Color;
  } = {
    mistUniforms: opts.water?.mistUniforms,
    mistParsFragment: opts.water?.mistParsFragment,
    mistFragment: opts.water?.mistFragment,
    sunDirection: (opts.water?.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7))
      .clone()
      .normalize(),
    sunColor: new THREE.Color(opts.water?.sunColor ?? '#fff4e0'),
    skyHorizonColor: new THREE.Color(opts.water?.skyHorizonColor ?? '#b7cde0'),
    skyTopColor: new THREE.Color(opts.water?.skyTopColor ?? '#2f5b8c'),
    deepColor: new THREE.Color(opts.water?.deepColor ?? '#072035'),
    shallowColor: new THREE.Color(opts.water?.shallowColor ?? '#15616d'),
  };

  const rootGroup = new THREE.Group();
  rootGroup.name = 'infinite_world_chunks';
  scene.add(rootGroup);

  const poolsGroup = new THREE.Group();
  poolsGroup.name = 'infinite_world_scatter_pools';
  rootGroup.add(poolsGroup);

  const poolSlots = new Map<PoolId, PoolSlot>();
  const registerPoolSlot = (
    id: PoolId,
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    supportsColor: boolean,
  ): void => {
    poolSlots.set(id, {
      id,
      name,
      geometry,
      material,
      castShadow,
      receiveShadow,
      supportsColor,
      mesh: null,
      capacity: 0,
      activeCount: 0,
    });
  };

  for (const species of ['pine', 'oak', 'birch'] as const) {
    registerPoolSlot(
      `tree_${species}_bark_shadow` as PoolId,
      `pool_trees_${species}_bark_shadow`,
      foliage.treeBarkGeometries[species],
      foliage.treeBarkMaterials[species],
      true,
      true,
      false,
    );
    registerPoolSlot(
      `tree_${species}_leaves_shadow` as PoolId,
      `pool_trees_${species}_leaves_shadow`,
      foliage.treeLeafGeometries[species],
      foliage.treeLeafMaterials[species],
      true,
      true,
      true,
    );
    registerPoolSlot(
      `tree_${species}_bark_noshadow` as PoolId,
      `pool_trees_${species}_bark_noshadow`,
      foliage.treeBarkGeometries[species],
      foliage.treeBarkMaterials[species],
      false,
      false,
      false,
    );
    registerPoolSlot(
      `tree_${species}_leaves_noshadow` as PoolId,
      `pool_trees_${species}_leaves_noshadow`,
      foliage.treeLeafGeometries[species],
      foliage.treeLeafMaterials[species],
      false,
      false,
      true,
    );
  }

  for (let v = 0; v < 2; v++) {
    registerPoolSlot(
      `boulder_v${v}_shadow` as PoolId,
      `pool_boulders_v${v}_shadow`,
      foliage.boulderGeometries[v],
      foliage.boulderMaterial,
      true,
      true,
      false,
    );
    registerPoolSlot(
      `boulder_v${v}_noshadow` as PoolId,
      `pool_boulders_v${v}_noshadow`,
      foliage.boulderGeometries[v],
      foliage.boulderMaterial,
      false,
      true,
      false,
    );
  }

  for (let v = 0; v < 3; v++) {
    registerPoolSlot(
      `grass_v${v}` as PoolId,
      `pool_grass_v${v}`,
      foliage.grassGeometries[v],
      foliage.grassMaterial,
      false,
      true,
      true,
    );
  }

  const chunks = new Map<string, LoadedChunk>();
  const spawnCache = new Map<string, ChunkSpawnData>();

  let loadedChunksTotal = 0;
  let disposedChunksTotal = 0;
  let poolsDirty = false;

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpAlignQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpMat = new THREE.Matrix4();
  const tmpColor = new THREE.Color();
  const tmpNormal = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const sampleN = { x: 0, y: 1, z: 0 };

  function getOrSampleSpawnData(cx: number, cz: number): ChunkSpawnData {
    const key = chunkKey(cx, cz);
    let data = spawnCache.get(key);
    if (!data) {
      data = worldGen.sampleChunkProps(cx, cz);
      if (spawnCache.size > 256) {
        const firstKey = spawnCache.keys().next().value;
        if (firstKey !== undefined) spawnCache.delete(firstKey);
      }
      spawnCache.set(key, data);
    }
    return data;
  }

  function buildChunkPoolBatches(spawnData: ChunkSpawnData, lod: ChunkLod): ChunkPoolBatch[] {
    const batches: ChunkPoolBatch[] = [];

    // 1. Trees grouped by species & shadow tier (lod <= 1 vs lod === 2)
    const treesBySpecies: Record<TreeSpecies, typeof spawnData.trees> = {
      pine: [],
      oak: [],
      birch: [],
    };
    const treeStep = lod === 2 ? 2 : 1;
    for (let i = 0; i < spawnData.trees.length; i += treeStep) {
      const t = spawnData.trees[i];
      treesBySpecies[t.kind].push(t);
    }

    const tierSuffix = lod === 0 ? 'shadow' : 'noshadow';
    for (const species of ['pine', 'oak', 'birch'] as const) {
      const list = treesBySpecies[species];
      if (list.length === 0) continue;

      const matrices = new Float32Array(list.length * 16);
      const colors = new Float32Array(list.length * 3);

      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        tmpPos.set(t.x, t.y - t.sink, t.z);
        tmpEuler.set(t.tiltX, t.yaw, t.tiltZ);
        tmpQuat.setFromEuler(tmpEuler);
        tmpScale.setScalar(t.scale);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        tmpMat.toArray(matrices, i * 16);

        const h = deterministicUnitHash(t.x, t.z);
        tmpColor.setHSL(0, 0, 1.0).offsetHSL((h - 0.5) * 0.04, 0, (h - 0.5) * 0.14);
        colors[i * 3] = tmpColor.r;
        colors[i * 3 + 1] = tmpColor.g;
        colors[i * 3 + 2] = tmpColor.b;
      }

      batches.push({
        poolId: `tree_${species}_bark_${tierSuffix}` as PoolId,
        count: list.length,
        matrices,
      });
      batches.push({
        poolId: `tree_${species}_leaves_${tierSuffix}` as PoolId,
        count: list.length,
        matrices,
        colors,
      });
    }

    // 2. Boulders (LOD 0 shadow-casting, LOD 1 non-shadow)
    if (lod <= 1 && spawnData.boulders.length > 0) {
      const byVar: [typeof spawnData.boulders, typeof spawnData.boulders] = [[], []];
      for (const b of spawnData.boulders) {
        byVar[b.variant % 2].push(b);
      }
      const boulderTier = lod === 0 ? 'shadow' : 'noshadow';
      for (let v = 0; v < 2; v++) {
        const list = byVar[v];
        if (list.length === 0) continue;
        const matrices = new Float32Array(list.length * 16);
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          worldGen.sampleNormal(b.x, b.z, sampleN);
          tmpNormal.set(sampleN.x, sampleN.y, sampleN.z).lerp(upVec, 1 - b.alignNormal).normalize();
          tmpAlignQuat.setFromUnitVectors(upVec, tmpNormal);
          tmpQuat.setFromAxisAngle(upVec, b.yaw).premultiply(tmpAlignQuat);
          tmpPos.set(b.x, b.y - b.sink, b.z);
          tmpScale.setScalar(b.scale);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          tmpMat.toArray(matrices, i * 16);
        }
        batches.push({
          poolId: `boulder_v${v}_${boulderTier}` as PoolId,
          count: list.length,
          matrices,
        });
      }
    }

    // 3. Grass tufts (LOD 0 only)
    if (lod === 0 && spawnData.grass.length > 0) {
      const byVar: [
        typeof spawnData.grass,
        typeof spawnData.grass,
        typeof spawnData.grass,
      ] = [[], [], []];
      for (const g of spawnData.grass) {
        byVar[g.variant % 3].push(g);
      }
      for (let v = 0; v < 3; v++) {
        const list = byVar[v];
        if (list.length === 0) continue;
        const matrices = new Float32Array(list.length * 16);
        const colors = new Float32Array(list.length * 3);
        for (let i = 0; i < list.length; i++) {
          const g = list[i];
          tmpPos.set(g.x, g.y - g.sink, g.z);
          tmpQuat.setFromAxisAngle(upVec, g.yaw);
          tmpScale.setScalar(g.scale);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          tmpMat.toArray(matrices, i * 16);

          const h = deterministicUnitHash(g.x * 1.7, g.z * 1.3);
          colors[i * 3] = 0.88 + h * 0.24;
          colors[i * 3 + 1] = 0.92 + h * 0.18;
          colors[i * 3 + 2] = 0.84 + h * 0.2;
        }
        batches.push({
          poolId: `grass_v${v}` as PoolId,
          count: list.length,
          matrices,
          colors,
        });
      }
    }

    return batches;
  }

  function rebuildPools(): void {
    if (!poolsDirty) return;
    poolsDirty = false;

    const totals = new Map<PoolId, number>();
    for (const id of poolSlots.keys()) totals.set(id, 0);

    for (const chunk of chunks.values()) {
      for (const batch of chunk.poolBatches) {
        totals.set(batch.poolId, (totals.get(batch.poolId) ?? 0) + batch.count);
      }
    }

    const cursors = new Map<PoolId, number>();
    for (const [id, slot] of poolSlots) {
      const total = totals.get(id) ?? 0;
      slot.activeCount = total;
      cursors.set(id, 0);

      if (total === 0) {
        if (slot.mesh) {
          slot.mesh.count = 0;
          slot.mesh.visible = false;
        }
        continue;
      }

      if (!slot.mesh || total > slot.capacity) {
        const newCap = Math.max(total, Math.ceil(total * 1.35), 64);
        if (slot.mesh) {
          slot.mesh.removeFromParent();
          slot.mesh.dispose();
        }
        const inst = new THREE.InstancedMesh(slot.geometry, slot.material, newCap);
        inst.name = slot.name;
        inst.castShadow = slot.castShadow;
        inst.receiveShadow = slot.receiveShadow;
        inst.frustumCulled = false;
        inst.userData.stageblock = {
          role: 'terrain',
          allowOverlap: true,
          allowFloat: true,
        };
        if (slot.supportsColor) {
          tmpColor.setRGB(1, 1, 1);
          inst.setColorAt(0, tmpColor);
        }
        if (!isWebGpu && opts.setupCsmObject) {
          opts.setupCsmObject(inst);
        }
        poolsGroup.add(inst);
        slot.mesh = inst;
        slot.capacity = newCap;
      }
    }

    for (const chunk of chunks.values()) {
      for (const batch of chunk.poolBatches) {
        if (batch.count === 0) continue;
        const slot = poolSlots.get(batch.poolId);
        if (!slot || !slot.mesh) continue;
        const cursor = cursors.get(batch.poolId) ?? 0;
        const matArr = slot.mesh.instanceMatrix.array as Float32Array;
        matArr.set(batch.matrices, cursor * 16);

        if (slot.supportsColor && batch.colors && slot.mesh.instanceColor) {
          const colArr = slot.mesh.instanceColor.array as Float32Array;
          colArr.set(batch.colors, cursor * 3);
        }
        cursors.set(batch.poolId, cursor + batch.count);
      }
    }

    for (const slot of poolSlots.values()) {
      if (!slot.mesh || slot.activeCount === 0) continue;
      slot.mesh.count = slot.activeCount;
      slot.mesh.visible = true;
      slot.mesh.instanceMatrix.needsUpdate = true;
      if (slot.supportsColor && slot.mesh.instanceColor) {
        slot.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function buildChunk(cx: number, cz: number, lod: ChunkLod, edgeMask: number): LoadedChunk {
    const key = chunkKey(cx, cz);
    const existing = chunks.get(key);
    if (existing) {
      disposeChunk(existing);
      chunks.delete(key);
    }

    const spawnData = getOrSampleSpawnData(cx, cz);
    const group = new THREE.Group();
    group.name = `chunk_${cx}_${cz}_lod${lod}`;

    // 1. Seamless terrain mesh
    const terrainGeometry = buildTerrainChunkGeometry(worldGen, cx, cz, lod, edgeMask);
    const terrainMesh = new THREE.Mesh(terrainGeometry, materials.terrain);
    terrainMesh.name = 'infinite_terrain';
    terrainMesh.castShadow = false;
    terrainMesh.receiveShadow = true;
    terrainMesh.userData.stageblock = {
      role: 'terrain',
      excludeFromGtao: true,
    };
    group.add(terrainMesh);

    // 2. Water mesh only when terrain dips near/below WATER_LEVEL
    let waterHandle: WaterHandle | null = null;
    let waterMesh: THREE.Mesh | null = null;
    let ownsWaterResources = false;

    if (enableWater && spawnData.hasWater) {
      const centerX = cx * CHUNK_SIZE + CHUNK_SIZE * 0.5;
      const centerZ = cz * CHUNK_SIZE + CHUNK_SIZE * 0.5;
      const waterSegs = lod <= 1 ? 24 : 16;
      const waterGeo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, waterSegs, waterSegs);

      if (!isWebGpu) {
        waterHandle = createWater({
          mode: 'open-sea',
          waterLevel: WATER_LEVEL,
          geometry: waterGeo,
          disposeGeometry: true,
          depthSampler: (lx, lz) => worldGen.sampleHeight(centerX + lx, centerZ + lz),
          fogUniforms: waterAtmo.mistUniforms,
          fogParsFragment: waterAtmo.mistParsFragment,
          fogFragment: waterAtmo.mistFragment,
          sunDirection: waterAtmo.sunDirection,
          sunColor: waterAtmo.sunColor,
          skyHorizonColor: waterAtmo.skyHorizonColor,
          skyTopColor: waterAtmo.skyTopColor,
          deepColor: waterAtmo.deepColor,
          shallowColor: waterAtmo.shallowColor,
          roughness: 0.12,
          waveScale: 1.05,
          waveSpeed: 0.85,
          shoreFoam: true,
          caustics: lod === 0,
          foamDepth: 1.25,
          opacity: 0.96,
        });
        waterMesh = waterHandle.mesh;
        waterMesh.position.set(centerX, WATER_LEVEL, centerZ);
        group.add(waterMesh);
      } else {
        const wMat = new THREE.MeshPhysicalMaterial({
          name: `chunk_water_webgpu_${cx}_${cz}`,
          color: waterAtmo.shallowColor,
          roughness: 0.08,
          metalness: 0.04,
          transmission: 0.45,
          transparent: true,
          opacity: 0.86,
        });
        waterMesh = new THREE.Mesh(waterGeo, wMat);
        waterMesh.rotation.x = -Math.PI / 2;
        waterMesh.position.set(centerX, WATER_LEVEL, centerZ);
        waterMesh.castShadow = false;
        waterMesh.receiveShadow = false;
        waterMesh.userData.stageblock = {
          role: 'water',
          allowFloat: true,
          allowOverlap: true,
          excludeFromGtao: true,
        };
        ownsWaterResources = true;
        group.add(waterMesh);
      }
    }

    // 3. Pooled instance batches (trees, boulders, grass)
    const poolBatches = buildChunkPoolBatches(spawnData, lod);

    // 4. Procedural landmarks
    const landmarkGroups: THREE.Group[] = [];
    for (const lm of spawnData.landmarks) {
      const lmGroup = createProceduralLandmark(lm, materials, lod === 0);
      group.add(lmGroup);
      landmarkGroups.push(lmGroup);
    }

    if (!isWebGpu && opts.setupCsmObject) {
      opts.setupCsmObject(group);
    }

    rootGroup.add(group);
    loadedChunksTotal++;
    poolsDirty = true;

    const loaded: LoadedChunk = {
      key,
      cx,
      cz,
      lod,
      edgeMask,
      group,
      terrainMesh,
      terrainGeometry,
      waterHandle,
      waterMesh,
      instancedMeshes: [],
      poolBatches,
      landmarkGroups,
      spawnData,
      ownsWaterResources,
    };
    chunks.set(key, loaded);
    return loaded;
  }

  function disposeChunk(chunk: LoadedChunk): void {
    chunk.group.removeFromParent();
    chunk.terrainGeometry.dispose();

    if (chunk.waterHandle) {
      chunk.waterHandle.dispose();
    } else if (chunk.ownsWaterResources && chunk.waterMesh) {
      chunk.waterMesh.geometry.dispose();
      const mat = chunk.waterMesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) m.dispose();
      } else {
        mat.dispose();
      }
    }

    for (const lmGroup of chunk.landmarkGroups) {
      lmGroup.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh && m.geometry) {
          m.geometry.dispose();
        }
      });
    }

    disposedChunksTotal++;
    poolsDirty = true;
  }

  function evictOutside(centerCx: number, centerCz: number, radius: number): void {
    for (const [key, chunk] of chunks) {
      const dist = Math.max(Math.abs(chunk.cx - centerCx), Math.abs(chunk.cz - centerCz));
      if (dist > radius) {
        disposeChunk(chunk);
        chunks.delete(key);
      }
    }
  }

  function enforceMaxActiveCap(centerCx: number, centerCz: number): void {
    if (chunks.size <= MAX_ACTIVE_CHUNKS) return;
    const entries = Array.from(chunks.values()).sort((a, b) => {
      const da = Math.hypot(a.cx - centerCx, a.cz - centerCz);
      const db = Math.hypot(b.cx - centerCx, b.cz - centerCz);
      return db - da;
    });
    for (const chunk of entries) {
      if (chunks.size <= MAX_ACTIVE_CHUNKS) break;
      disposeChunk(chunk);
      chunks.delete(chunk.key);
    }
  }

  function update(
    worldX: number,
    worldZ: number,
    dt = 0,
    elapsed = 0,
    maxBuildsPerFrame = 2,
  ): void {
    const centerCx = Math.floor(worldX / CHUNK_SIZE);
    const centerCz = Math.floor(worldZ / CHUNK_SIZE);

    evictOutside(centerCx, centerCz, UNLOAD_RADIUS);

    for (const chunk of chunks.values()) {
      if (chunk.waterHandle) {
        chunk.waterHandle.update(dt, elapsed);
      }
    }

    const pending: Array<{ cx: number; cz: number; lod: ChunkLod; edgeMask: number; distSq: number }> = [];
    for (let dz = -LOAD_RADIUS; dz <= LOAD_RADIUS; dz++) {
      for (let dx = -LOAD_RADIUS; dx <= LOAD_RADIUS; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const targetLod = computeChunkLod(cx, cz, centerCx, centerCz);
        const targetEdgeMask = computeChunkEdgeMask(cx, cz, centerCx, centerCz, targetLod);
        const existing = chunks.get(chunkKey(cx, cz));
        if (!existing || existing.lod !== targetLod || existing.edgeMask !== targetEdgeMask) {
          pending.push({
            cx,
            cz,
            lod: targetLod,
            edgeMask: targetEdgeMask,
            distSq: dx * dx + dz * dz,
          });
        }
      }
    }

    pending.sort((a, b) => a.distSq - b.distSq);
    const limit = Math.max(0, maxBuildsPerFrame);
    for (let i = 0; i < Math.min(limit, pending.length); i++) {
      const p = pending[i];
      buildChunk(p.cx, p.cz, p.lod, p.edgeMask);
    }

    enforceMaxActiveCap(centerCx, centerCz);
    rebuildPools();
  }

  function streamAt(worldX: number, worldZ: number): void {
    const centerCx = Math.floor(worldX / CHUNK_SIZE);
    const centerCz = Math.floor(worldZ / CHUNK_SIZE);

    evictOutside(centerCx, centerCz, LOAD_RADIUS);

    const targets: Array<{ cx: number; cz: number; lod: ChunkLod; edgeMask: number; distSq: number }> = [];
    for (let dz = -LOAD_RADIUS; dz <= LOAD_RADIUS; dz++) {
      for (let dx = -LOAD_RADIUS; dx <= LOAD_RADIUS; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const targetLod = computeChunkLod(cx, cz, centerCx, centerCz);
        const targetEdgeMask = computeChunkEdgeMask(cx, cz, centerCx, centerCz, targetLod);
        targets.push({
          cx,
          cz,
          lod: targetLod,
          edgeMask: targetEdgeMask,
          distSq: dx * dx + dz * dz,
        });
      }
    }

    targets.sort((a, b) => a.distSq - b.distSq);
    for (const t of targets) {
      const existing = chunks.get(chunkKey(t.cx, t.cz));
      if (!existing || existing.lod !== t.lod || existing.edgeMask !== t.edgeMask) {
        buildChunk(t.cx, t.cz, t.lod, t.edgeMask);
      }
    }

    rebuildPools();
  }

  function updateWaterAtmosphere(params: Partial<WaterAtmosphereConfig>): void {
    if (params.sunDirection) waterAtmo.sunDirection.copy(params.sunDirection).normalize();
    if (params.sunColor !== undefined) waterAtmo.sunColor.set(params.sunColor);
    if (params.skyHorizonColor !== undefined) {
      waterAtmo.skyHorizonColor.set(params.skyHorizonColor);
    }
    if (params.skyTopColor !== undefined) waterAtmo.skyTopColor.set(params.skyTopColor);
    if (params.deepColor !== undefined) waterAtmo.deepColor.set(params.deepColor);
    if (params.shallowColor !== undefined) waterAtmo.shallowColor.set(params.shallowColor);

    for (const chunk of chunks.values()) {
      if (!chunk.waterMesh) continue;
      const mat = chunk.waterMesh.material;
      if (mat instanceof THREE.ShaderMaterial) {
        if (mat.uniforms.uSunDir) (mat.uniforms.uSunDir.value as THREE.Vector3).copy(waterAtmo.sunDirection);
        if (mat.uniforms.uSunColor) (mat.uniforms.uSunColor.value as THREE.Color).copy(waterAtmo.sunColor);
        if (mat.uniforms.uSkyHorizonColor) {
          (mat.uniforms.uSkyHorizonColor.value as THREE.Color).copy(waterAtmo.skyHorizonColor);
        }
        if (mat.uniforms.uSkyTopColor) {
          (mat.uniforms.uSkyTopColor.value as THREE.Color).copy(waterAtmo.skyTopColor);
        }
        if (mat.uniforms.uDeepColor) (mat.uniforms.uDeepColor.value as THREE.Color).copy(waterAtmo.deepColor);
        if (mat.uniforms.uShallowColor) {
          (mat.uniforms.uShallowColor.value as THREE.Color).copy(waterAtmo.shallowColor);
        }
      } else if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.color.copy(waterAtmo.shallowColor);
      }
    }
  }

  function getChunk(cx: number, cz: number): LoadedChunk | undefined {
    return chunks.get(chunkKey(cx, cz));
  }

  function getAllChunks(): LoadedChunk[] {
    return Array.from(chunks.values());
  }

  function getPooledInstancedMeshes(): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const slot of poolSlots.values()) {
      if (slot.mesh && slot.mesh.count > 0) {
        out.push(slot.mesh);
      }
    }
    return out;
  }

  function getStats(): ChunkManagerStats {
    let activeInstances = 0;
    let activeWaterChunks = 0;
    for (const slot of poolSlots.values()) {
      activeInstances += slot.activeCount;
    }
    for (const chunk of chunks.values()) {
      if (chunk.waterMesh) {
        activeWaterChunks++;
      }
    }
    return {
      activeChunks: chunks.size,
      loadedChunksTotal,
      disposedChunksTotal,
      activeInstances,
      activeWaterChunks,
    };
  }

  function disposeAll(): void {
    for (const chunk of chunks.values()) {
      disposeChunk(chunk);
    }
    chunks.clear();
    spawnCache.clear();
    for (const slot of poolSlots.values()) {
      if (slot.mesh) {
        slot.mesh.removeFromParent();
        slot.mesh.dispose();
        slot.mesh = null;
      }
      slot.capacity = 0;
      slot.activeCount = 0;
    }
    poolsDirty = false;
    rootGroup.removeFromParent();
  }

  return {
    update,
    streamAt,
    updateWaterAtmosphere,
    getChunk,
    getAllChunks,
    getPooledInstancedMeshes,
    getStats,
    disposeAll,
  };
}
