import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  createChunkManager,
  LOD_SEGMENTS,
  MAX_ACTIVE_CHUNKS,
  type ChunkLod,
} from '../src/world/chunkManager.js';
import { createFoliageTemplates } from '../src/world/landmarks.js';
import { createWorldMaterials } from '../src/world/materials.js';
import { CHUNK_SIZE, createWorldGenerator } from '../src/world/worldGen.js';

type EdgeSide = 'north' | 'south' | 'west' | 'east';

function assertGeometryFinite(geo: THREE.BufferGeometry, label: string): void {
  for (const attrName of ['position', 'normal', 'uv'] as const) {
    const attr = geo.getAttribute(attrName);
    assert.ok(attr, `${label}: missing attribute ${attrName}`);
    for (let i = 0; i < attr.array.length; i++) {
      assert.ok(
        Number.isFinite(attr.array[i]),
        `${label}: non-finite value in ${attrName}[${i}] = ${attr.array[i]}`,
      );
    }
  }
}

function getSurfaceEdgeVertices(
  geo: THREE.BufferGeometry,
  lod: ChunkLod,
  side: EdgeSide,
): Array<{ x: number; y: number; z: number; nx: number; ny: number; nz: number }> {
  const segs = LOD_SEGMENTS[lod];
  const stride = segs + 1;
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  // Surface grid occupies indices [0 .. stride*stride - 1]; downward skirt vertices start at stride*stride.
  assert.ok(pos.count >= stride * stride, 'geometry must contain full surface grid');

  const out: Array<{ x: number; y: number; z: number; nx: number; ny: number; nz: number }> = [];
  for (let k = 0; k <= segs; k++) {
    let idx: number;
    if (side === 'north') idx = k;
    else if (side === 'south') idx = segs * stride + k;
    else if (side === 'west') idx = k * stride;
    else idx = k * stride + segs;

    out.push({
      x: pos.getX(idx),
      y: pos.getY(idx),
      z: pos.getZ(idx),
      nx: norm.getX(idx),
      ny: norm.getY(idx),
      nz: norm.getZ(idx),
    });
  }
  return out;
}

describe('chunkManager', () => {
  it('stitches adjacent chunk BufferGeometry borders seamlessly across same-LOD and coarser-LOD transitions', async () => {
    const worldGen = createWorldGenerator();
    const materials = await createWorldMaterials();
    const foliage = createFoliageTemplates({}, materials);
    const scene = new THREE.Scene();
    const mgr = createChunkManager({ scene, worldGen, materials, foliage });

    try {
      mgr.streamAt(0, 0);

      // Verify zero NaNs across all streamed terrain geometries
      for (const chunk of mgr.getAllChunks()) {
        assertGeometryFinite(chunk.terrainGeometry, chunk.key);
      }

      // 1. Same-LOD shared edges: (0,0) <-> (1,0) [LOD 0 <-> LOD 0] and (0,0) <-> (0,1)
      const c00 = mgr.getChunk(0, 0)!;
      const c10 = mgr.getChunk(1, 0)!;
      const c01 = mgr.getChunk(0, 1)!;
      assert.equal(c00.lod, 0);
      assert.equal(c10.lod, 0);
      assert.equal(c01.lod, 0);

      const e00East = getSurfaceEdgeVertices(c00.terrainGeometry, c00.lod, 'east');
      const e10West = getSurfaceEdgeVertices(c10.terrainGeometry, c10.lod, 'west');
      assert.equal(e00East.length, e10West.length);
      for (let i = 0; i < e00East.length; i++) {
        assert.ok(Math.abs(e00East[i].x - e10West[i].x) < 1e-5);
        assert.ok(Math.abs(e00East[i].y - e10West[i].y) < 1e-5);
        assert.ok(Math.abs(e00East[i].z - e10West[i].z) < 1e-5);
        assert.ok(Math.abs(e00East[i].nx - e10West[i].nx) < 1e-5);
        assert.ok(Math.abs(e00East[i].ny - e10West[i].ny) < 1e-5);
        assert.ok(Math.abs(e00East[i].nz - e10West[i].nz) < 1e-5);
      }

      const e00South = getSurfaceEdgeVertices(c00.terrainGeometry, c00.lod, 'south');
      const e01North = getSurfaceEdgeVertices(c01.terrainGeometry, c01.lod, 'north');
      for (let i = 0; i < e00South.length; i++) {
        assert.ok(Math.abs(e00South[i].x - e01North[i].x) < 1e-5);
        assert.ok(Math.abs(e00South[i].y - e01North[i].y) < 1e-5);
        assert.ok(Math.abs(e00South[i].z - e01North[i].z) < 1e-5);
      }

      // 2. LOD 0 <-> LOD 1 transition: (1,0) [LOD 0] <-> (2,0) [LOD 1]
      const c20 = mgr.getChunk(2, 0)!;
      assert.equal(c20.lod, 1);
      const fineEast01 = getSurfaceEdgeVertices(c10.terrainGeometry, c10.lod, 'east');
      const coarseWest01 = getSurfaceEdgeVertices(c20.terrainGeometry, c20.lod, 'west');
      assert.equal(fineEast01.length, 49);
      assert.equal(coarseWest01.length, 25);

      for (let k = 0; k < coarseWest01.length; k++) {
        const fv = fineEast01[k * 2];
        const cv = coarseWest01[k];
        assert.ok(Math.abs(fv.x - cv.x) < 1e-5);
        assert.ok(Math.abs(fv.y - cv.y) < 1e-5);
        assert.ok(Math.abs(fv.z - cv.z) < 1e-5);
        assert.ok(Math.abs(fv.nx - cv.nx) < 1e-5);
        assert.ok(Math.abs(fv.ny - cv.ny) < 1e-5);
        assert.ok(Math.abs(fv.nz - cv.nz) < 1e-5);

        if (k < coarseWest01.length - 1) {
          const odd = fineEast01[k * 2 + 1];
          const cvNext = coarseWest01[k + 1];
          const midY = 0.5 * (cv.y + cvNext.y);
          assert.ok(
            Math.abs(odd.y - midY) < 1e-5,
            `LOD 0<->1 odd vertex y=${odd.y} must match midpoint ${midY}`,
          );
        }
      }

      // 3. LOD 1 <-> LOD 2 transition: (2,0) [LOD 1] <-> (3,0) [LOD 2]
      const c30 = mgr.getChunk(3, 0)!;
      assert.equal(c30.lod, 2);
      const fineEast12 = getSurfaceEdgeVertices(c20.terrainGeometry, c20.lod, 'east');
      const coarseWest12 = getSurfaceEdgeVertices(c30.terrainGeometry, c30.lod, 'west');
      assert.equal(fineEast12.length, 25);
      assert.equal(coarseWest12.length, 13);

      for (let k = 0; k < coarseWest12.length; k++) {
        const fv = fineEast12[k * 2];
        const cv = coarseWest12[k];
        assert.ok(Math.abs(fv.x - cv.x) < 1e-5);
        assert.ok(Math.abs(fv.y - cv.y) < 1e-5);
        assert.ok(Math.abs(fv.z - cv.z) < 1e-5);

        if (k < coarseWest12.length - 1) {
          const odd = fineEast12[k * 2 + 1];
          const cvNext = coarseWest12[k + 1];
          const midY = 0.5 * (cv.y + cvNext.y);
          assert.ok(
            Math.abs(odd.y - midY) < 1e-5,
            `LOD 1<->2 odd vertex y=${odd.y} must match midpoint ${midY}`,
          );
        }
      }

      // 4. Also check North/South LOD 0 <-> LOD 1 stitching: (0,1) <-> (0,2)
      const c02 = mgr.getChunk(0, 2)!;
      const fineSouth01 = getSurfaceEdgeVertices(c01.terrainGeometry, c01.lod, 'south');
      const coarseNorth01 = getSurfaceEdgeVertices(c02.terrainGeometry, c02.lod, 'north');
      for (let k = 0; k < coarseNorth01.length - 1; k++) {
        assert.ok(Math.abs(fineSouth01[k * 2].y - coarseNorth01[k].y) < 1e-5);
        const midY = 0.5 * (coarseNorth01[k].y + coarseNorth01[k + 1].y);
        assert.ok(Math.abs(fineSouth01[k * 2 + 1].y - midY) < 1e-5);
      }
    } finally {
      mgr.disposeAll();
      foliage.dispose();
      materials.dispose();
    }
  });

  it('bounds activeChunks <= 49 during distant streaming and invokes GPU dispose() on evicted chunks and pools', async () => {
    const worldGen = createWorldGenerator();
    const materials = await createWorldMaterials();
    const foliage = createFoliageTemplates({}, materials);
    const scene = new THREE.Scene();
    const mgr = createChunkManager({ scene, worldGen, materials, foliage });

    let geoDisposals = 0;
    let waterDisposals = 0;
    let spiedTerrainCount = 0;
    let spiedWaterCount = 0;
    const spiedLandmarkGeos = new Set<THREE.BufferGeometry>();
    const disposedLandmarkGeos = new Set<THREE.BufferGeometry>();
    const spiedChunkKeys = new Set<string>();

    const spyChunkDisposals = (): void => {
      for (const chunk of mgr.getAllChunks()) {
        if (spiedChunkKeys.has(chunk.key)) continue;
        spiedChunkKeys.add(chunk.key);

        spiedTerrainCount++;
        const origGeoDispose = chunk.terrainGeometry.dispose.bind(chunk.terrainGeometry);
        chunk.terrainGeometry.dispose = () => {
          geoDisposals++;
          origGeoDispose();
        };

        if (chunk.waterHandle) {
          spiedWaterCount++;
          const origWaterDispose = chunk.waterHandle.dispose.bind(chunk.waterHandle);
          chunk.waterHandle.dispose = () => {
            waterDisposals++;
            origWaterDispose();
          };
        }

        for (const lmGroup of chunk.landmarkGroups) {
          lmGroup.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (m.isMesh && m.geometry && !spiedLandmarkGeos.has(m.geometry)) {
              const geo = m.geometry;
              spiedLandmarkGeos.add(geo);
              const origLmGeoDispose = geo.dispose.bind(geo);
              geo.dispose = () => {
                disposedLandmarkGeos.add(geo);
                origLmGeoDispose();
              };
            }
          });
        }
      }
    };

    try {
      mgr.streamAt(0, 0);
      assert.equal(mgr.getAllChunks().length, MAX_ACTIVE_CHUNKS);
      assert.equal(mgr.getStats().activeChunks, 49);
      const originPools = mgr.getPooledInstancedMeshes();
      assert.ok(originPools.length > 0 && originPools.length <= 19);
      spyChunkDisposals();
      assert.ok(spiedWaterCount > 0, 'expected water chunks near origin');

      // Travel across distant coordinates via streamAt()
      const route: Array<[number, number]> = [
        [800, -600],
        [2000, 1500],
        [3500, -2800],
      ];

      for (let idx = 0; idx < route.length; idx++) {
        const [tx, tz] = route[idx];
        mgr.streamAt(tx, tz);
        const stats = mgr.getStats();
        assert.ok(
          stats.activeChunks <= MAX_ACTIVE_CHUNKS,
          `activeChunks=${stats.activeChunks} exceeded ${MAX_ACTIVE_CHUNKS}`,
        );
        assert.equal(stats.activeChunks, 49);
        assert.ok(mgr.getPooledInstancedMeshes().length <= 19);

        const targetCx = Math.floor(tx / CHUNK_SIZE);
        const targetCz = Math.floor(tz / CHUNK_SIZE);
        assert.ok(mgr.getChunk(targetCx, targetCz), `expected chunk (${targetCx}, ${targetCz}) loaded`);
        assert.equal(mgr.getChunk(0, 0), undefined, 'origin chunk (0,0) must be evicted');

        if (idx < route.length - 1) {
          // Spy on intermediate destination chunks too so landmark geometries are guaranteed evicted
          spyChunkDisposals();
        }
      }

      assert.equal(geoDisposals, spiedTerrainCount, 'all evicted terrain geometries must dispose');
      assert.equal(waterDisposals, spiedWaterCount, 'all evicted water handles must dispose');
      assert.ok(spiedLandmarkGeos.size > 0, 'expected at least one landmark geometry along route');
      assert.equal(
        disposedLandmarkGeos.size,
        spiedLandmarkGeos.size,
        'all evicted landmark geometries must dispose',
      );
      assert.ok(mgr.getStats().disposedChunksTotal >= 49 * 3);

      // Verify incremental update() respects cap and evicts/builds smoothly
      const prevDisposed = mgr.getStats().disposedChunksTotal;
      for (let step = 0; step < 30; step++) {
        mgr.update(4100, -2800, 0.016, step * 0.016, 2);
        assert.ok(mgr.getStats().activeChunks <= MAX_ACTIVE_CHUNKS);
      }
      assert.ok(mgr.getStats().disposedChunksTotal > prevDisposed);
      const farCx = Math.floor(4100 / CHUNK_SIZE);
      const farCz = Math.floor(-2800 / CHUNK_SIZE);
      assert.ok(mgr.getChunk(farCx, farCz));

      // Spy on every active pooled InstancedMesh and verify disposeAll() disposes all of them
      const activePools = mgr.getPooledInstancedMeshes();
      assert.ok(activePools.length > 0 && activePools.length <= 19);
      let poolDisposals = 0;
      for (const pool of activePools) {
        const origPoolDispose = pool.dispose.bind(pool);
        pool.dispose = () => {
          poolDisposals++;
          return origPoolDispose();
        };
      }

      mgr.disposeAll();
      assert.equal(poolDisposals, activePools.length, 'all pooled InstancedMeshes must dispose');
      assert.equal(mgr.getPooledInstancedMeshes().length, 0);
      assert.equal(mgr.getStats().activeChunks, 0);
    } finally {
      mgr.disposeAll();
      assert.equal(mgr.getPooledInstancedMeshes().length, 0);
      assert.equal(mgr.getStats().activeChunks, 0);
      foliage.dispose();
      materials.dispose();
    }
  });

  it('grounds chunk landmarks and pooled instanced scatter matrices onto sampleHeight(x, z)', async () => {
    const worldGen = createWorldGenerator();
    const materials = await createWorldMaterials();
    const foliage = createFoliageTemplates({}, materials);
    const scene = new THREE.Scene();
    const mgr = createChunkManager({ scene, worldGen, materials, foliage });

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const mat = new THREE.Matrix4();
    const box = new THREE.Box3();

    try {
      let verifiedTrees = 0;
      let verifiedBoulders = 0;
      let verifiedGrass = 0;
      let verifiedLandmarks = 0;

      for (const [tx, tz] of [
        [0, 0],
        [800, -600],
        [2000, 1500],
      ] as Array<[number, number]>) {
        mgr.streamAt(tx, tz);
        const pools = mgr.getPooledInstancedMeshes();
        assert.ok(pools.length > 0 && pools.length <= 19);

        // Check pooled instanced meshes
        for (const pool of pools) {
          const isTree = pool.name.startsWith('pool_trees_');
          const isBoulder = pool.name.startsWith('pool_boulders_');
          const isGrass = pool.name.startsWith('pool_grass_');
          assert.ok(isTree || isBoulder || isGrass, `unexpected pool name ${pool.name}`);

          for (let i = 0; i < pool.count; i++) {
            pool.getMatrixAt(i, mat);
            mat.decompose(pos, quat, scale);
            assert.ok(
              Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z),
              `non-finite instance position in ${pool.name}`,
            );
            assert.ok(scale.x > 0 && scale.y > 0 && scale.z > 0);

            const groundY = worldGen.sampleHeight(pos.x, pos.z);
            const depthBelowGround = groundY - pos.y;
            if (isTree) {
              verifiedTrees++;
              assert.ok(
                depthBelowGround >= 0.14 && depthBelowGround <= 0.25,
                `tree embed depth ${depthBelowGround} out of [0.14, 0.25]`,
              );
            } else if (isBoulder) {
              verifiedBoulders++;
              assert.ok(
                depthBelowGround >= 0.17 && depthBelowGround <= 0.33,
                `boulder embed depth ${depthBelowGround} out of [0.17, 0.33]`,
              );
            } else if (isGrass) {
              verifiedGrass++;
              assert.ok(
                Math.abs(depthBelowGround - 0.04) < 1e-4,
                `grass embed depth ${depthBelowGround} must be ~0.04`,
              );
            }
          }
        }

        // Check placed landmarks across active chunks
        for (const chunk of mgr.getAllChunks()) {
          for (const lmGroup of chunk.landmarkGroups) {
            verifiedLandmarks++;
            const groundY = worldGen.sampleHeight(lmGroup.position.x, lmGroup.position.z);
            const sink = groundY - lmGroup.position.y;
            assert.ok(sink >= 0.35 - 1e-5, `landmark sink ${sink} must be >= 0.35`);
            lmGroup.updateMatrixWorld(true);
            box.setFromObject(lmGroup);
            assert.ok(
              box.min.y < groundY,
              `landmark base min.y (${box.min.y}) must embed below groundY (${groundY})`,
            );
          }
        }
      }

      assert.ok(verifiedTrees > 50);
      assert.ok(verifiedBoulders > 10);
      assert.ok(verifiedGrass > 50);
      assert.ok(verifiedLandmarks >= 1, `expected >= 1 placed landmark, got ${verifiedLandmarks}`);
    } finally {
      mgr.disposeAll();
      foliage.dispose();
      materials.dispose();
    }
  });
});
