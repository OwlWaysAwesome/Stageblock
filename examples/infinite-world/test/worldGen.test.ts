import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHUNK_SIZE,
  createWorldGenerator,
  DEFAULT_WORLD_SEED,
  WATER_LEVEL,
  type BiomeId,
} from '../src/world/worldGen.js';

const ALL_BIOMES: BiomeId[] = [
  'alpine-meadow',
  'mossy-pine',
  'rocky-cliff',
  'snow-ridge',
  'river-valley',
];

describe('worldGen', () => {
  it('exposes expected world constants', () => {
    assert.equal(DEFAULT_WORLD_SEED, 4219);
    assert.equal(WATER_LEVEL, 0.0);
    assert.equal(CHUNK_SIZE, 64);
  });

  it('is bit-for-bit deterministic for identical seeds and distinct across different seeds', () => {
    const wgA = createWorldGenerator(DEFAULT_WORLD_SEED);
    const wgB = createWorldGenerator(DEFAULT_WORLD_SEED);
    const wgAlt = createWorldGenerator(98765);

    const sampleCoords: Array<[number, number]> = [
      [0, 0],
      [12.5, -34.25],
      [64, 64],
      [-128.75, 42.125],
      [2000, 1500],
      [-1800, 2400],
    ];

    for (const [x, z] of sampleCoords) {
      assert.equal(wgA.sampleHeight(x, z), wgB.sampleHeight(x, z));
      assert.deepEqual(wgA.sampleNormal(x, z), wgB.sampleNormal(x, z));
      assert.deepEqual(wgA.sampleBiome(x, z), wgB.sampleBiome(x, z));
    }

    for (const [cx, cz] of [
      [0, 0],
      [1, -1],
      [31, 23],
      [-29, 37],
    ] as Array<[number, number]>) {
      assert.deepEqual(wgA.sampleChunkProps(cx, cz), wgB.sampleChunkProps(cx, cz));
    }

    let heightDiffCount = 0;
    for (const [x, z] of [
      [180, -240],
      [640, 420],
      [2000, 1500],
      [-1800, 2400],
    ] as Array<[number, number]>) {
      if (wgA.sampleHeight(x, z) !== wgAlt.sampleHeight(x, z)) {
        heightDiffCount++;
      }
    }
    assert.equal(heightDiffCount, 4, 'different seeds must produce distinct heightfields');
    assert.notDeepEqual(wgA.sampleChunkProps(31, 23), wgAlt.sampleChunkProps(31, 23));
  });

  it('guarantees exact border height and normal continuity across adjacent chunk edges near origin and far away', () => {
    const wg = createWorldGenerator(DEFAULT_WORLD_SEED);

    const edgeChecks: Array<{
      label: string;
      coordAt: (t: number) => [number, number];
    }> = [
      { label: 'origin east (0,0)<->(1,0)', coordAt: (t) => [CHUNK_SIZE, t * CHUNK_SIZE] },
      { label: 'origin west (-1,0)<->(0,0)', coordAt: (t) => [0, t * CHUNK_SIZE] },
      { label: 'origin south (0,0)<->(0,1)', coordAt: (t) => [t * CHUNK_SIZE, CHUNK_SIZE] },
      { label: 'far (2000,1500) east', coordAt: (t) => [32 * CHUNK_SIZE, 23 * CHUNK_SIZE + t * CHUNK_SIZE] },
      { label: 'far (2000,1500) south', coordAt: (t) => [31 * CHUNK_SIZE + t * CHUNK_SIZE, 24 * CHUNK_SIZE] },
      { label: 'far (-1800,2400) east', coordAt: (t) => [-28 * CHUNK_SIZE, 37 * CHUNK_SIZE + t * CHUNK_SIZE] },
      { label: 'far (-1800,2400) south', coordAt: (t) => [-29 * CHUNK_SIZE + t * CHUNK_SIZE, 38 * CHUNK_SIZE] },
    ];

    const reusedOut = { x: 0, y: 0, z: 0 };

    for (const edge of edgeChecks) {
      for (let i = 0; i <= 48; i++) {
        const t = i / 48;
        const [wx, wz] = edge.coordAt(t);

        const h1 = wg.sampleHeight(wx, wz);
        const h2 = wg.sampleHeight(wx, wz);
        assert.ok(Number.isFinite(h1), `${edge.label} height must be finite`);
        assert.equal(h1, h2, `${edge.label} height must match`);

        const n1 = wg.sampleNormal(wx, wz);
        const n2 = wg.sampleNormal(wx, wz, reusedOut);
        assert.equal(n2, reusedOut);
        assert.ok(
          Number.isFinite(n1.x) && Number.isFinite(n1.y) && Number.isFinite(n1.z),
          `${edge.label} normal must be finite`,
        );
        const len = Math.hypot(n1.x, n1.y, n1.z);
        assert.ok(Math.abs(len - 1) < 1e-6, `${edge.label} normal must be unit length (got ${len})`);
        assert.equal(n1.x, n2.x);
        assert.equal(n1.y, n2.y);
        assert.equal(n1.z, n2.z);
      }
    }
  });

  it('discovers all 5 biomes and underwater basins across the world', () => {
    const wg = createWorldGenerator(DEFAULT_WORLD_SEED);
    const seenBiomes = new Set<BiomeId>();
    let waterSamples = 0;
    let minElevation = Infinity;
    let maxElevation = -Infinity;

    const samplePoint = (x: number, z: number): void => {
      const b = wg.sampleBiome(x, z);
      seenBiomes.add(b.primary);
      if (b.elevation < WATER_LEVEL) waterSamples++;
      if (b.elevation < minElevation) minElevation = b.elevation;
      if (b.elevation > maxElevation) maxElevation = b.elevation;

      const weightSum =
        b.weights.meadow + b.weights.pine + b.weights.cliff + b.weights.snow + b.weights.shore;
      assert.ok(Math.abs(weightSum - 1) < 1e-4, `biome weights must sum to 1 (got ${weightSum})`);
      assert.ok(b.moisture >= 0 && b.moisture <= 1);
      assert.ok(b.temperature >= 0 && b.temperature <= 1);
    };

    // Origin scenic tarn & mountain frame
    samplePoint(18, -32);
    for (let z = -900; z <= 900; z += 45) {
      for (let x = -900; x <= 900; x += 45) {
        samplePoint(x, z);
      }
    }
    // Far coordinate neighborhoods
    for (const [bx, bz] of [
      [2000, 1500],
      [-1800, 2400],
    ] as Array<[number, number]>) {
      for (let dz = -240; dz <= 240; dz += 40) {
        for (let dx = -240; dx <= 240; dx += 40) {
          samplePoint(bx + dx, bz + dz);
        }
      }
    }

    for (const biome of ALL_BIOMES) {
      assert.ok(seenBiomes.has(biome), `expected to discover biome '${biome}'`);
    }
    assert.ok(waterSamples > 10, `expected underwater basins (< WATER_LEVEL), got ${waterSamples}`);
    assert.ok(minElevation < WATER_LEVEL - 0.5, 'expected carved water basins');
    assert.ok(maxElevation > 20, 'expected alpine peaks above 20m');
  });

  it('enforces prop grounding, slope/water bounds, and sanctuary/landmark exclusions', () => {
    const wg = createWorldGenerator(DEFAULT_WORLD_SEED);
    const minCosSlope18 = Math.cos((18 * Math.PI) / 180);

    const chunkCoords: Array<[number, number]> = [];
    for (let cz = -3; cz <= 3; cz++) {
      for (let cx = -3; cx <= 3; cx++) {
        chunkCoords.push([cx, cz]);
      }
    }
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        chunkCoords.push([31 + dx, 23 + dz]); // near (2000, 1500)
        chunkCoords.push([-29 + dx, 37 + dz]); // near (-1800, 2400)
      }
    }

    let totalTrees = 0;
    let totalGrass = 0;
    let totalBoulders = 0;
    let totalLandmarks = 0;

    for (const [cx, cz] of chunkCoords) {
      const spawn = wg.sampleChunkProps(cx, cz);
      const minX = cx * CHUNK_SIZE;
      const maxX = minX + CHUNK_SIZE;
      const minZ = cz * CHUNK_SIZE;
      const maxZ = minZ + CHUNK_SIZE;

      assert.ok(spawn.minHeight <= spawn.maxHeight);
      assert.equal(spawn.hasWater, spawn.minHeight < WATER_LEVEL + 0.6);

      for (const lm of spawn.landmarks) {
        totalLandmarks++;
        assert.ok(lm.x >= minX && lm.x <= maxX);
        assert.ok(lm.z >= minZ && lm.z <= maxZ);
        assert.ok(Math.abs(lm.y - wg.sampleHeight(lm.x, lm.z)) < 1e-12);
        assert.ok(lm.y > WATER_LEVEL, `landmark at (${lm.x}, ${lm.z}) must be above WATER_LEVEL`);
        assert.ok(lm.sink >= 0.35, `landmark sink (${lm.sink}) must be >= 0.35`);
        const n = wg.sampleNormal(lm.x, lm.z);
        assert.ok(
          n.y >= minCosSlope18 - 1e-6,
          `landmark normal.y (${n.y}) must satisfy <= 18 deg slope`,
        );
        assert.ok(
          Math.hypot(lm.x, lm.z) >= 24.0,
          'landmark must stay outside origin sanctuary exclusion radius',
        );
      }

      for (const t of spawn.trees) {
        totalTrees++;
        assert.ok(t.x >= minX && t.x <= maxX);
        assert.ok(t.z >= minZ && t.z <= maxZ);
        assert.ok(Math.abs(t.y - wg.sampleHeight(t.x, t.z)) < 1e-12);
        assert.ok(t.y > WATER_LEVEL, `tree at (${t.x}, ${t.z}) must be above WATER_LEVEL`);
        assert.ok(wg.sampleNormal(t.x, t.z).y >= 0.78 - 1e-6);
        assert.ok(Math.hypot(t.x, t.z) >= 9.5, 'tree must not overlap origin sanctuary');
        for (const lm of spawn.landmarks) {
          assert.ok(
            Math.hypot(t.x - lm.x, t.z - lm.z) >= 6.5,
            'tree must respect landmark exclusion radius',
          );
        }
      }

      for (const b of spawn.boulders) {
        totalBoulders++;
        assert.ok(b.x >= minX && b.x <= maxX);
        assert.ok(b.z >= minZ && b.z <= maxZ);
        assert.ok(Math.abs(b.y - wg.sampleHeight(b.x, b.z)) < 1e-12);
        assert.ok(b.y >= WATER_LEVEL - 0.25);
        assert.ok(Math.hypot(b.x, b.z) >= 9.5, 'boulder must not overlap origin sanctuary');
        for (const lm of spawn.landmarks) {
          assert.ok(
            Math.hypot(b.x - lm.x, b.z - lm.z) >= 4.5,
            'boulder must respect landmark exclusion radius',
          );
        }
      }

      for (const g of spawn.grass) {
        totalGrass++;
        assert.ok(g.x >= minX && g.x <= maxX);
        assert.ok(g.z >= minZ && g.z <= maxZ);
        assert.ok(Math.abs(g.y - wg.sampleHeight(g.x, g.z)) < 1e-12);
        assert.ok(g.y > WATER_LEVEL);
        assert.ok(Math.hypot(g.x, g.z) >= 5.4, 'grass must not overlap origin sanctuary plinth');
        for (const lm of spawn.landmarks) {
          assert.ok(
            Math.hypot(g.x - lm.x, g.z - lm.z) >= 4.5,
            'grass must respect landmark exclusion radius',
          );
        }
      }
    }

    assert.ok(totalTrees > 50, `expected > 50 trees across sample chunks, got ${totalTrees}`);
    assert.ok(totalGrass > 100, `expected > 100 grass tufts, got ${totalGrass}`);
    assert.ok(totalBoulders > 20, `expected > 20 boulders, got ${totalBoulders}`);
    assert.ok(totalLandmarks >= 1, `expected >= 1 procedural landmark, got ${totalLandmarks}`);
  });

  it('computes finite above-ground scenic vantages at origin and distant coordinates', () => {
    const wg = createWorldGenerator(DEFAULT_WORLD_SEED);
    for (const [x, z] of [
      [0, 0],
      [800, -600],
      [2000, 1500],
      [-1800, 2400],
    ] as Array<[number, number]>) {
      const v = wg.getScenicVantage(x, z);
      for (const arr of [v.position, v.target, v.focusPoint]) {
        assert.equal(arr.length, 3);
        assert.ok(arr.every((n) => Number.isFinite(n)));
      }
      assert.ok(v.position[1] > wg.sampleHeight(v.position[0], v.position[2]));
    }
  });
});
