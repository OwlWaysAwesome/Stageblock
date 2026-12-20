export const DEFAULT_WORLD_SEED = 4219;
export const WATER_LEVEL = 0.0;
export const CHUNK_SIZE = 64;

export type BiomeId =
  | 'alpine-meadow'
  | 'mossy-pine'
  | 'rocky-cliff'
  | 'snow-ridge'
  | 'river-valley';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface BiomeSample {
  primary: BiomeId;
  weights: {
    meadow: number;
    pine: number;
    cliff: number;
    snow: number;
    shore: number;
  };
  elevation: number;
  slopeY: number;
  moisture: number;
  temperature: number;
}

export type LandmarkKind = 'stone-arch' | 'standing-monolith' | 'trail-cairn';

export interface ChunkTreeInstance {
  kind: 'pine' | 'oak' | 'birch';
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  sink: number;
}

export interface ChunkScatterInstance {
  variant: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  alignNormal: number;
  sink: number;
}

export interface ChunkLandmarkPlacement {
  kind: LandmarkKind;
  seed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  sink: number;
}

export interface ChunkSpawnData {
  cx: number;
  cz: number;
  minHeight: number;
  maxHeight: number;
  hasWater: boolean;
  trees: ChunkTreeInstance[];
  grass: ChunkScatterInstance[];
  boulders: ChunkScatterInstance[];
  landmarks: ChunkLandmarkPlacement[];
}

export interface WorldGenerator {
  readonly seed: number;
  sampleHeight(x: number, z: number): number;
  sampleNormal(x: number, z: number, out?: Vec3Like): Vec3Like;
  sampleBiome(x: number, z: number): BiomeSample;
  sampleChunkProps(cx: number, cz: number): ChunkSpawnData;
  getScenicVantage(
    x: number,
    z: number,
  ): {
    position: [number, number, number];
    target: [number, number, number];
    focusPoint: [number, number, number];
  };
}

const TAU = Math.PI * 2;
const NORMAL_EPS = 0.25;
const ORIGIN_SANCTUARY_PROP_EXCLUSION = 9.5;
const ORIGIN_SANCTUARY_GRASS_EXCLUSION = 5.4;
const ORIGIN_SANCTUARY_LANDMARK_EXCLUSION = 24.0;
const LANDMARK_TREE_EXCLUSION = 6.5;
const LANDMARK_SCATTER_EXCLUSION = 4.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashInt2(seed: number, ix: number, iz: number): number {
  let h = (seed ^ Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function hash2D(seed: number, ix: number, iz: number): number {
  return hashInt2(seed, ix, iz) / 4294967296;
}

function valueNoise2D(seed: number, x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(seed, ix, iz);
  const b = hash2D(seed, ix + 1, iz);
  const c = hash2D(seed, ix, iz + 1);
  const d = hash2D(seed, ix + 1, iz + 1);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

function fbm2D(seed: number, x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = x;
  let pz = z;

  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(seed + i * 1013, px, pz);
    norm += amp;
    // Domain rotation reduces axial grid artifacts
    const nx = px * 1.612 - pz * 1.218 + 17.31;
    const nz = px * 1.218 + pz * 1.612 + 31.17;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return sum / Math.max(norm, 1e-6);
}

function ridged2D(seed: number, x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let weight = 1.0;
  let norm = 0;
  let px = x;
  let pz = z;

  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(seed + i * 1597, px, pz);
    let signal = 1.0 - Math.abs(n);
    signal = signal * signal * weight;
    weight = clamp(signal * 1.6, 0.15, 1.0);
    sum += signal * amp;
    norm += amp;
    const nx = px * 1.66 - pz * 1.18 + 11.7;
    const nz = px * 1.18 + pz * 1.66 + 23.9;
    px = nx;
    pz = nz;
    amp *= 0.5;
  }
  return sum / Math.max(norm, 1e-6);
}

function terraceShape(h: number, stepSize: number, sharpness: number): number {
  const scaled = h / stepSize;
  const f = Math.floor(scaled);
  const frac = scaled - f;
  const smooth = smoothstep(0.5 - sharpness, 0.5 + sharpness, frac);
  return (f + smooth) * stepSize;
}

export function createWorldGenerator(seed = DEFAULT_WORLD_SEED): WorldGenerator {
  const worldSeed = seed | 0;
  const sWarp = hashInt2(worldSeed, 11, 29);
  const sContinent = hashInt2(worldSeed, 47, 83);
  const sRidge = hashInt2(worldSeed, 131, 197);
  const sMeadow = hashInt2(worldSeed, 241, 307);
  const sRiver = hashInt2(worldSeed, 401, 509);
  const sDetail = hashInt2(worldSeed, 613, 719);
  const sMoisture = hashInt2(worldSeed, 823, 941);
  const sTemp = hashInt2(worldSeed, 1021, 1153);

  function sampleHeight(x: number, z: number): number {
    // 1. Domain warp for organic valleys and mountain spurs
    const warpX = fbm2D(sWarp, x * 0.0042, z * 0.0042, 3) * 34.0;
    const warpZ = fbm2D(sWarp + 7919, x * 0.0042 + 13.7, z * 0.0042 - 9.4, 3) * 34.0;
    const wx = x + warpX;
    const wz = z + warpZ;

    // 2. Macro landform mask: lowlands/meadows -> alpine ridges -> high peaks
    const macro = fbm2D(sContinent, wx * 0.0028, wz * 0.0028, 4) * 0.5 + 0.5;
    const mountainMask = smoothstep(0.42, 0.78, macro);

    // 3. Rolling meadows & foothills (+1.5m .. +14m)
    const rolling = (fbm2D(sMeadow, wx * 0.011, wz * 0.011, 3) * 0.5 + 0.5) * 9.8 + 1.4;

    // 4. Ridged multifractal alpine peaks (+18m .. +58m) + stratified cliff terracing + crags
    const ridgeRaw = ridged2D(sRidge, wx * 0.0056, wz * 0.0056, 4);
    const ridgeHeight = Math.pow(clamp(ridgeRaw, 0, 1), 1.45) * 52.0 * mountainMask;
    const terracedRidge = lerp(
      ridgeHeight,
      terraceShape(ridgeHeight, 4.2, 0.24),
      smoothstep(8.0, 26.0, ridgeHeight) * 0.42,
    );
    const cragDetail =
      ridged2D(sDetail + 911, x * 0.026, z * 0.026, 3) *
      2.8 *
      smoothstep(8.5, 20.0, rolling + terracedRidge);

    // 5. Winding river channels & alpine tarn basins descending below WATER_LEVEL (0.0)
    const riverChannel = Math.abs(fbm2D(sRiver, wx * 0.0048 + 4.2, wz * 0.0048 - 7.1, 3));
    const riverCarve = smoothstep(0.145, 0.0, riverChannel) * (1.0 - smoothstep(0.55, 0.85, macro));
    const tarnField = fbm2D(sRiver + 4211, wx * 0.0075 - 5.1, wz * 0.0075 + 8.3, 3);
    const tarnCarve = smoothstep(-0.18, -0.52, tarnField) * (1.0 - mountainMask * 0.85);
    const waterCarve = clamp(Math.max(riverCarve, tarnCarve * 0.92), 0, 1);

    // 6. Meso/micro ground relief
    const micro = fbm2D(sDetail, x * 0.042, z * 0.042, 2) * 0.65;

    let h = rolling + terracedRidge + cragDetail + micro;
    h = lerp(h, -4.6 + micro * 0.6, waterCarve);

    // 7. Curated scenic composition around Origin Sanctuary (0, 0), fading cleanly by r = 145 m
    const distFromOrigin = Math.hypot(x, z);
    if (distFromOrigin < 148.0) {
      const originZone = 1.0 - smoothstep(78.0, 146.0, distFromOrigin);

      // Flat-topped natural overlook terrace at (0, 0) ~ +4.25 m
      const terraceBlend = 1.0 - smoothstep(6.8, 22.0, distFromOrigin);
      const terraceTarget = 4.25 + micro * 0.08 * smoothstep(4.5, 14.0, distFromOrigin);

      // Scenic lake/river valley in midground along (+X, -Z) so hero view from (-10.5, y, +11.5)
      // frames Sanctuary foreground -> sunlit alpine lake midground -> snow peaks background
      const lakeDx = (x - 18.0) / 28.0;
      const lakeDz = (z + 32.0) / 20.0;
      const lakeDist = Math.hypot(lakeDx, lakeDz);
      const lakeWiggle = fbm2D(sDetail + 331, x * 0.038, z * 0.038, 2) * 0.20;
      const lakeMask = 1.0 - smoothstep(0.55, 1.15, lakeDist + lakeWiggle);

      // Snow-dusted mountain peaks framing cleanly behind the lake (z < -62) without top-border crop
      const peakWeight =
        smoothstep(-54.0, -96.0, z) * (0.55 + 0.45 * Math.sin((x - 10.0) * 0.032 + 0.7) * 0.5 + 0.25);
      const peakAdd =
        peakWeight *
        (21.0 + 11.0 * clamp(ridgeRaw, 0, 1) + ridged2D(sDetail + 1231, x * 0.025, z * 0.025, 3) * 2.5) *
        originZone;

      const wingRidge =
        smoothstep(32.0, 62.0, Math.abs(x)) *
        smoothstep(-10.0, -68.0, z) *
        10.0 *
        originZone;

      // Keep sightline corridor between camera/sanctuary and lake open (no blocking hill)
      const valleyFlatten = smoothstep(14.0, 24.0, distFromOrigin) * (1.0 - smoothstep(-58.0, -18.0, z)) * 0.0;
      void valleyFlatten;

      h = h + peakAdd + wingRidge;
      h = lerp(h, -3.5 + micro * 0.25, lakeMask * originZone);
      h = lerp(h, terraceTarget, terraceBlend);
    }

    return h;
  }

  function sampleNormal(x: number, z: number, out?: Vec3Like): Vec3Like {
    const hL = sampleHeight(x - NORMAL_EPS, z);
    const hR = sampleHeight(x + NORMAL_EPS, z);
    const hD = sampleHeight(x, z - NORMAL_EPS);
    const hU = sampleHeight(x, z + NORMAL_EPS);

    const nx = hL - hR;
    const ny = 2.0 * NORMAL_EPS;
    const nz = hD - hU;
    const invLen = 1.0 / Math.hypot(nx, ny, nz);

    const res = out ?? { x: 0, y: 1, z: 0 };
    res.x = nx * invLen;
    res.y = ny * invLen;
    res.z = nz * invLen;
    return res;
  }

  function sampleBiome(x: number, z: number): BiomeSample {
    const elevation = sampleHeight(x, z);
    const n = sampleNormal(x, z);
    const slopeY = n.y;
    const moisture = clamp(fbm2D(sMoisture, x * 0.0055, z * 0.0055, 3) * 0.5 + 0.5, 0, 1);
    const rawTemp = fbm2D(sTemp, x * 0.0042, z * 0.0042, 2) * 0.5 + 0.5;
    const temperature = clamp(rawTemp - Math.max(0, elevation) * 0.018, 0, 1);

    const shore = 1.0 - smoothstep(WATER_LEVEL + 0.1, WATER_LEVEL + 1.35, elevation);
    const cliff = smoothstep(0.78, 0.54, slopeY);
    const snow =
      smoothstep(15.5, 22.0, elevation) * smoothstep(0.45, 0.72, slopeY);
    const pineSignal = clamp(
      moisture * 0.65 + smoothstep(4.5, 11.5, elevation) * 0.45,
      0,
      1,
    );
    const dryLand = Math.max(0.001, (1 - shore) * (1 - cliff * 0.85) * (1 - snow * 0.9));
    const pine = dryLand * smoothstep(0.38, 0.68, pineSignal);
    const meadow = dryLand * (1 - smoothstep(0.38, 0.68, pineSignal));

    const sum = Math.max(shore + cliff + snow + pine + meadow, 1e-5);
    const weights = {
      meadow: meadow / sum,
      pine: pine / sum,
      cliff: cliff / sum,
      snow: snow / sum,
      shore: shore / sum,
    };

    let primary: BiomeId = 'alpine-meadow';
    if (elevation < WATER_LEVEL + 1.15) {
      primary = 'river-valley';
    } else if (slopeY < 0.74) {
      primary = 'rocky-cliff';
    } else if (elevation > 16.5 && slopeY >= 0.6) {
      primary = 'snow-ridge';
    } else if (pine > meadow) {
      primary = 'mossy-pine';
    }

    return {
      primary,
      weights,
      elevation,
      slopeY,
      moisture,
      temperature,
    };
  }

  function sampleChunkProps(cx: number, cz: number): ChunkSpawnData {
    const chunkBaseX = cx * CHUNK_SIZE;
    const chunkBaseZ = cz * CHUNK_SIZE;
    const chunkSeed = hashInt2(worldSeed, cx, cz);
    const rng = mulberry32(chunkSeed ^ 0x9e3779b9);

    let minHeight = Infinity;
    let maxHeight = -Infinity;
    const gridSamples = 9;
    for (let iz = 0; iz <= gridSamples; iz++) {
      const wz = chunkBaseZ + (iz / gridSamples) * CHUNK_SIZE;
      for (let ix = 0; ix <= gridSamples; ix++) {
        const wx = chunkBaseX + (ix / gridSamples) * CHUNK_SIZE;
        const h = sampleHeight(wx, wz);
        if (h < minHeight) minHeight = h;
        if (h > maxHeight) maxHeight = h;
      }
    }

    const landmarks: ChunkLandmarkPlacement[] = [];
    const trees: ChunkTreeInstance[] = [];
    const grass: ChunkScatterInstance[] = [];
    const boulders: ChunkScatterInstance[] = [];

    // 1. Rare procedural landmarks on dry gentle slopes outside the Origin Sanctuary radius
    const landmarkChance = rng();
    const minCosSlope18 = Math.cos((18 * Math.PI) / 180); // ~0.951
    if (landmarkChance < 0.24 && minHeight < 34.0 && maxHeight > WATER_LEVEL + 0.9) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const lx = 7.0 + rng() * (CHUNK_SIZE - 14.0);
        const lz = 7.0 + rng() * (CHUNK_SIZE - 14.0);
        const wx = chunkBaseX + lx;
        const wz = chunkBaseZ + lz;
        if (Math.hypot(wx, wz) < ORIGIN_SANCTUARY_LANDMARK_EXCLUSION) continue;

        const y = sampleHeight(wx, wz);
        if (y < WATER_LEVEL + 0.85 || y > 28.0) continue;
        const n = sampleNormal(wx, wz);
        if (n.y < minCosSlope18) continue;

        // Compute worst corner dip across 2.4m radius so skirt never hovers on coarse LOD 2
        let minCornerY = y;
        for (let c = 0; c < 8; c++) {
          const ang = (c / 8) * TAU;
          const cy = sampleHeight(wx + Math.cos(ang) * 2.4, wz + Math.sin(ang) * 2.4);
          if (cy < minCornerY) minCornerY = cy;
        }
        const sink = Math.max(0.38, y - minCornerY + 0.24);

        const kindRoll = rng();
        const kind: LandmarkKind =
          kindRoll < 0.36
            ? 'stone-arch'
            : kindRoll < 0.68
              ? 'standing-monolith'
              : 'trail-cairn';

        landmarks.push({
          kind,
          seed: hashInt2(chunkSeed, attempt + 17, 91),
          x: wx,
          y,
          z: wz,
          yaw: rng() * TAU,
          scale: 0.92 + rng() * 0.24,
          sink,
        });
        break;
      }
    }

    const isNearOriginOrLandmark = (wx: number, wz: number, landmarkDist: number): boolean => {
      if (Math.hypot(wx, wz) < ORIGIN_SANCTUARY_PROP_EXCLUSION) return true;
      // Keep narrow backdrop sightline corridor behind sanctuary clear of trunks bisecting the astrolabe
      if (wx > -4.0 && wx < 8.0 && wz > -24.0 && wz < -6.0) return true;
      for (let i = 0; i < landmarks.length; i++) {
        const lm = landmarks[i];
        if (Math.hypot(wx - lm.x, wz - lm.z) < landmarkDist) return true;
      }
      return false;
    };

    // 2. Trees (pine, oak, birch) strictly grounded on dry ground
    const treeAttempts = 26;
    for (let i = 0; i < treeAttempts; i++) {
      const wx = chunkBaseX + 2.0 + rng() * (CHUNK_SIZE - 4.0);
      const wz = chunkBaseZ + 2.0 + rng() * (CHUNK_SIZE - 4.0);
      if (isNearOriginOrLandmark(wx, wz, LANDMARK_TREE_EXCLUSION)) continue;

      const y = sampleHeight(wx, wz);
      if (y <= WATER_LEVEL + 0.45 || y > 22.0) continue;

      const n = sampleNormal(wx, wz);
      if (n.y < 0.78) continue;

      const biome = sampleBiome(wx, wz);
      const densityProb =
        biome.primary === 'mossy-pine'
          ? 0.85
          : biome.primary === 'alpine-meadow'
            ? 0.44
            : biome.primary === 'snow-ridge'
              ? 0.14
              : 0.18;
      if (rng() > densityProb) continue;

      let tooClose = false;
      for (let t = 0; t < trees.length; t++) {
        const other = trees[t];
        if (Math.hypot(wx - other.x, wz - other.z) < 3.8) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      let kind: 'pine' | 'oak' | 'birch';
      if (biome.primary === 'mossy-pine' || y > 9.5) {
        kind = rng() < 0.84 ? 'pine' : 'birch';
      } else {
        const rKind = rng();
        kind = rKind < 0.44 ? 'oak' : rKind < 0.78 ? 'birch' : 'pine';
      }

      trees.push({
        kind,
        x: wx,
        y,
        z: wz,
        scale: 0.82 + rng() * 0.52,
        yaw: rng() * TAU,
        tiltX: (rng() - 0.5) * 0.07,
        tiltZ: (rng() - 0.5) * 0.07,
        sink: 0.15 + rng() * 0.09,
      });
    }

    // 3. Boulders along shorelines, cliff bases, and forest slopes
    const boulderAttempts = 14;
    for (let i = 0; i < boulderAttempts; i++) {
      const wx = chunkBaseX + 1.5 + rng() * (CHUNK_SIZE - 3.0);
      const wz = chunkBaseZ + 1.5 + rng() * (CHUNK_SIZE - 3.0);
      if (isNearOriginOrLandmark(wx, wz, LANDMARK_SCATTER_EXCLUSION)) continue;

      const y = sampleHeight(wx, wz);
      if (y < WATER_LEVEL - 0.25 || y > 34.0) continue;

      const n = sampleNormal(wx, wz);
      if (n.y < 0.55) continue;

      const shoreBonus = y < WATER_LEVEL + 1.8 ? 0.82 : 0.0;
      const cliffBonus = n.y < 0.86 ? 0.75 : 0.36;
      if (rng() > Math.max(shoreBonus, cliffBonus)) continue;

      boulders.push({
        variant: rng() < 0.55 ? 0 : 1,
        x: wx,
        y,
        z: wz,
        scale: 0.55 + rng() * 1.15,
        yaw: rng() * TAU,
        alignNormal: 0.45 + rng() * 0.35,
        sink: 0.18 + rng() * 0.14,
      });
    }

    const isGrassNearOriginOrLandmark = (wx: number, wz: number): boolean => {
      if (Math.hypot(wx, wz) < ORIGIN_SANCTUARY_GRASS_EXCLUSION) return true;
      for (let i = 0; i < landmarks.length; i++) {
        const lm = landmarks[i];
        if (Math.hypot(wx - lm.x, wz - lm.z) < LANDMARK_SCATTER_EXCLUSION) return true;
      }
      return false;
    };

    // 4. Grass tufts in meadows and pine clearings
    const minCosSlope32 = Math.cos((32 * Math.PI) / 180); // ~0.848
    const grassAttempts = 260;
    for (let i = 0; i < grassAttempts; i++) {
      const wx = chunkBaseX + 0.75 + rng() * (CHUNK_SIZE - 1.5);
      const wz = chunkBaseZ + 0.75 + rng() * (CHUNK_SIZE - 1.5);
      if (isGrassNearOriginOrLandmark(wx, wz)) continue;

      const y = sampleHeight(wx, wz);
      if (y <= WATER_LEVEL + 0.28 || y > 17.5) continue;

      const n = sampleNormal(wx, wz);
      if (n.y < minCosSlope32) continue;

      const biome = sampleBiome(wx, wz);
      const prob = biome.weights.meadow * 0.92 + biome.weights.pine * 0.65;
      if (rng() > prob) continue;

      grass.push({
        variant: Math.floor(rng() * 3),
        x: wx,
        y,
        z: wz,
        scale: 0.75 + rng() * 0.6,
        yaw: rng() * TAU,
        alignNormal: 0.25,
        sink: 0.04,
      });
    }

    return {
      cx,
      cz,
      minHeight,
      maxHeight,
      hasWater: minHeight < WATER_LEVEL + 0.6,
      trees,
      grass,
      boulders,
      landmarks,
    };
  }

  function hasClearSightline(
    camX: number,
    camY: number,
    camZ: number,
    tgtX: number,
    tgtY: number,
    tgtZ: number,
  ): boolean {
    const steps = 12;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = lerp(camX, tgtX, t);
      const sy = lerp(camY, tgtY, t);
      const sz = lerp(camZ, tgtZ, t);
      if (sy < sampleHeight(sx, sz) + 0.85) {
        return false;
      }
    }
    return true;
  }

  function gatherNearbyTrees(ax: number, az: number): ChunkTreeInstance[] {
    const cx = Math.floor(ax / CHUNK_SIZE);
    const cz = Math.floor(az / CHUNK_SIZE);
    const out: ChunkTreeInstance[] = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = sampleChunkProps(cx + dx, cz + dz);
        for (let i = 0; i < chunk.trees.length; i++) {
          out.push(chunk.trees[i]);
        }
      }
    }
    return out;
  }

  function minTreeClearanceDist(
    camX: number,
    camZ: number,
    tgtX: number,
    tgtZ: number,
    trees: readonly ChunkTreeInstance[],
  ): number {
    const segDx = tgtX - camX;
    const segDz = tgtZ - camZ;
    const segLenSq = Math.max(segDx * segDx + segDz * segDz, 1e-6);
    let minD = Infinity;

    for (let i = 0; i < trees.length; i++) {
      const tree = trees[i];
      const radiusPad = 1.6 * tree.scale;
      const dCam = Math.hypot(tree.x - camX, tree.z - camZ) - radiusPad;
      if (dCam < minD) minD = dCam;

      const t = clamp(((tree.x - camX) * segDx + (tree.z - camZ) * segDz) / segLenSq, 0, 1);
      const px = camX + segDx * t;
      const pz = camZ + segDz * t;
      const dRay = Math.hypot(tree.x - px, tree.z - pz) - radiusPad * 0.75;
      if (dRay < minD) minD = dRay;
    }
    return minD;
  }

  function getScenicVantage(x: number, z: number): {
    position: [number, number, number];
    target: [number, number, number];
    focusPoint: [number, number, number];
  } {
    const distOrigin = Math.hypot(x, z);
    if (distOrigin < 12.0) {
      // Curated hero vantage framing Origin Sanctuary with snow peaks & valley
      const anchorY = sampleHeight(0, 0);
      const focusPoint: [number, number, number] = [0, anchorY + 1.65, 0];
      const nearbyTrees = gatherNearbyTrees(0, 0);
      const candidates: Array<[number, number, number]> = [
        [-10.5, Math.max(anchorY + 4.4, sampleHeight(-10.5, 11.5) + 2.8), 11.5],
        [10.8, Math.max(anchorY + 4.4, sampleHeight(10.8, 11.2) + 2.8), 11.2],
        [-11.0, Math.max(anchorY + 4.6, sampleHeight(-11.0, -10.5) + 2.8), -10.5],
      ];
      for (const pos of candidates) {
        if (
          hasClearSightline(pos[0], pos[1], pos[2], focusPoint[0], focusPoint[1], focusPoint[2]) &&
          minTreeClearanceDist(pos[0], pos[2], 0, -2.5, nearbyTrees) > 1.6
        ) {
          return {
            position: pos,
            target: [0, anchorY + 1.5, -2.5],
            focusPoint,
          };
        }
      }
      return {
        position: [-10.5, anchorY + 4.6, 11.5],
        target: [0, anchorY + 1.5, -2.0],
        focusPoint,
      };
    }

    // Ensure anchor is on a flat dry overlook (minCornerY >= WATER_LEVEL + 0.65 && normal.y >= 0.85)
    let ax = x;
    let az = z;
    let anchorH = sampleHeight(ax, az);
    let anchorN = sampleNormal(ax, az);

    const sampleMinCornerY = (px: number, pz: number, radius = 5.0): number => {
      let minY = sampleHeight(px, pz);
      for (let c = 0; c < 8; c++) {
        const ang = (c / 8) * TAU;
        const cy = sampleHeight(px + Math.cos(ang) * radius, pz + Math.sin(ang) * radius);
        if (cy < minY) minY = cy;
      }
      return minY;
    };

    if (
      anchorH < WATER_LEVEL + 1.15 ||
      anchorN.y < 0.85 ||
      sampleMinCornerY(ax, az) < WATER_LEVEL + 1.1
    ) {
      let foundDry = false;
      let bestFallbackScore = -Infinity;
      let bestFallbackX = x;
      let bestFallbackZ = z;

      for (let r = 4; r <= 48 && !foundDry; r += 4) {
        let bestRingScore = -Infinity;
        let ringX = x;
        let ringZ = z;
        for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * TAU + r * 0.21;
          const cx = x + Math.cos(ang) * r;
          const cz = z + Math.sin(ang) * r;
          const ch = sampleHeight(cx, cz);
          const cn = sampleNormal(cx, cz);
          const minCY = sampleMinCornerY(cx, cz);
          const fallbackScore = minCY * 0.5 + cn.y * 10.0;
          if (fallbackScore > bestFallbackScore) {
            bestFallbackScore = fallbackScore;
            bestFallbackX = cx;
            bestFallbackZ = cz;
          }
          if (ch >= WATER_LEVEL + 1.15 && minCY >= WATER_LEVEL + 1.1 && cn.y >= 0.85) {
            const ringScore = ch * 0.35 + cn.y * 6.0;
            if (ringScore > bestRingScore) {
              bestRingScore = ringScore;
              ringX = cx;
              ringZ = cz;
              foundDry = true;
            }
          }
        }
        if (foundDry) {
          ax = ringX;
          az = ringZ;
          anchorH = sampleHeight(ax, az);
          anchorN = sampleNormal(ax, az);
        }
      }

      if (!foundDry) {
        ax = bestFallbackX;
        az = bestFallbackZ;
        anchorH = sampleHeight(ax, az);
        anchorN = sampleNormal(ax, az);
      }
    }

    const baseY = Math.max(anchorH, WATER_LEVEL + 0.9);
    const focusPoint: [number, number, number] = [ax, baseY + 1.4, az];
    const nearbyTrees = gatherNearbyTrees(ax, az);

    let bestScore = -Infinity;
    let bestPos: [number, number, number] = [ax - 12, baseY + 5.5, az + 12];
    let bestTarget: [number, number, number] = [ax, baseY + 1.4, az];

    let bestFallbackClearScore = -Infinity;
    let bestFallbackPos: [number, number, number] = bestPos;
    let bestFallbackTarget: [number, number, number] = bestTarget;

    const azCount = 16;
    const dists = [13.5, 16.5];
    for (let dIdx = 0; dIdx < dists.length; dIdx++) {
      const camDist = dists[dIdx];
      for (let i = 0; i < azCount; i++) {
        const ang = (i / azCount) * TAU;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);

        const camX = ax + dx * camDist;
        const camZ = az + dz * camDist;
        const camGround = sampleHeight(camX, camZ);
        if (camGround < WATER_LEVEL + 0.15) continue;
        const camY = Math.max(camGround + 2.8, baseY + 4.4, WATER_LEVEL + 3.0);

        const farX = ax - dx * 40.0;
        const farZ = az - dz * 40.0;
        const farH = sampleHeight(farX, farZ);
        const tgtX = ax - dx * 4.5;
        const tgtZ = az - dz * 4.5;
        const tgtY = Math.max(baseY + 1.2, WATER_LEVEL + 0.6);

        if (!hasClearSightline(camX, camY, camZ, tgtX, tgtY, tgtZ)) {
          continue;
        }

        const treeClear = minTreeClearanceDist(camX, camZ, tgtX, tgtZ, nearbyTrees);
        let terrainScore = (camY - farH) * 0.42 + Math.abs(farH - baseY) * 0.35;
        if (farH < WATER_LEVEL + 0.5) terrainScore += 6.5;
        if (camGround > baseY + 0.5) terrainScore += 2.0;

        const fallbackScore = terrainScore + Math.min(treeClear, 4.0) * 3.0;
        if (fallbackScore > bestFallbackClearScore) {
          bestFallbackClearScore = fallbackScore;
          bestFallbackPos = [camX, camY, camZ];
          bestFallbackTarget = [tgtX, tgtY, tgtZ];
        }

        // Strict tree clearance check: camera > 3.2m from trunks & sightline clear
        if (treeClear < 1.6) continue;

        const score = terrainScore + Math.min(treeClear, 6.0) * 0.5;
        if (score > bestScore) {
          bestScore = score;
          bestPos = [camX, camY, camZ];
          bestTarget = [tgtX, tgtY, tgtZ];
        }
      }
    }

    if (bestScore > -Infinity) {
      return {
        position: bestPos,
        target: bestTarget,
        focusPoint,
      };
    }

    return {
      position: bestFallbackPos,
      target: bestFallbackTarget,
      focusPoint,
    };
  }

  return {
    seed: worldSeed,
    sampleHeight,
    sampleNormal,
    sampleBiome,
    sampleChunkProps,
    getScenicVantage,
  };
}
