import * as THREE from 'three';
import { appendShaderHook } from './shaderHook';

export type TerrainCarveProfile = 'smooth' | 'u-channel' | 'v-gorge' | 'road';

export interface TerrainSplineCarveSpec {
  points: Array<THREE.Vector3 | [number, number, number]>;
  width: number; // full inner channel width in meters
  shoulderWidth?: number; // smooth bank transition width in meters (default width * 0.85)
  depth?: number; // carve depth in meters (positive carves down, default 2.2)
  bankRaise?: number; // optional berm height along shoulders (default 0)
  mode?: 'carve' | 'raise' | 'flatten-to-spline'; // default 'carve'
  profile?: TerrainCarveProfile; // default 'u-channel'
  splatChannel?: 0 | 1 | 2 | 3; // optional splat layer painted inside corridor (default 3)
  splatWeight?: number; // [0..1], default 0.92
  closed?: boolean; // default false
}

export interface TerrainLayerSpec {
  color?: THREE.ColorRepresentation;
  roughness?: number; // default 0.85
  metalness?: number; // default 0.0
  scale?: number; // world repeats per meter, default 0.25
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  armMap?: THREE.Texture | null; // R=AO, G=Roughness, B=Metalness
  normalScale?: number; // default 1.0
  triplanar?: boolean; // default false (auto-enabled on cliff layer 1)
}

export interface TerrainSunlitGroundOptions {
  /** Multiplier for direct and indirect grazing specular on rough soil/turf (`[0..1]`, default `0.32`). */
  specularScale?: number;
  /** Minimum shadow-masked sun-facing diffuse cosine lift on rough ground (`[0..0.6]`, default `0.22`). */
  sunLift?: number;
  /** Sun direction vector pointing toward the sun (updated via `terrain.setSunDirection()`). */
  sunDirection?: THREE.Vector3;
  /** Optional `PhysicalSkyHandle` (or compatible object) whose `sunDirection` is bound live. */
  sky?: { sunDirection: THREE.Vector3 };
}

const DEFAULT_SKY_SUN_DIR = new THREE.Vector3(
  Math.sin(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
  Math.sin(THREE.MathUtils.degToRad(9.5)),
  Math.cos(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
).normalize();

export interface TerrainOptions {
  size?: [number, number]; // [widthX, depthZ] in meters, default [120, 120]
  segments?: [number, number]; // [segX, segZ], default [128, 128]
  seed?: number; // default 1337
  baseHeight?: number; // default 0
  maxHeight?: number; // default 14
  frequency?: number; // default 0.022
  octaves?: number; // default 5
  ridgeWeight?: number; // [0..1], default 0.35
  heightFn?: (x: number, z: number) => number;
  carves?: TerrainSplineCarveSpec[];
  splatMap?: THREE.Texture | null;
  splatResolution?: number; // default 256
  layers?: [TerrainLayerSpec?, TerrainLayerSpec?, TerrainLayerSpec?, TerrainLayerSpec?];
  cliffSlopeThreshold?: number; // [0..1] normal.y below which layer 1 (G) dominates, default 0.72
  highAltitudeHeight?: number; // world Y where layer 2 (B) blends in, default maxHeight * 0.65
  noiseBlend?: number; // boundary noise breakup [0..0.4], default 0.14
  /** Suppress grazing mirror-like specular veil on rough ground and add shadow-masked low-sun side catch. */
  sunlitGround?: boolean | TerrainSunlitGroundOptions;
  castShadow?: boolean; // default true
  receiveShadow?: boolean; // default true
  name?: string; // default 'stageblock_terrain'
}

export interface TerrainHandle {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  readonly splatTexture: THREE.DataTexture | THREE.Texture;
  readonly size: [number, number];
  sampleHeight(x: number, z: number): number;
  sampleNormal(x: number, z: number, out?: THREE.Vector3): THREE.Vector3;
  sampleSplatWeights(x: number, z: number): [number, number, number, number];
  carveSpline(spec: TerrainSplineCarveSpec): void;
  setSunDirection(dir: THREE.Vector3): void;
  dispose(): void;
}

interface PolySegmentXZ {
  ax: number;
  ay: number;
  az: number;
  dx: number;
  dy: number;
  dz: number;
  lenSq: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface CompiledCarve {
  segments: PolySegmentXZ[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  halfWidth: number;
  shoulderWidth: number;
  totalRadius: number;
  depth: number;
  bankRaise: number;
  mode: 'carve' | 'raise' | 'flatten-to-spline';
  profile: TerrainCarveProfile;
  splatChannel: 0 | 1 | 2 | 3;
  splatWeight: number;
}

interface NormalizedLayer {
  color: THREE.Color;
  roughness: number;
  metalness: number;
  scale: number;
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  armMap: THREE.Texture | null;
  normalScale: number;
  triplanar: boolean;
}

type LayerTexMode = 'none' | 'array' | 'fallback';

interface PackedSlotResult {
  arrayTexture: THREE.DataArrayTexture | null;
  modes: [LayerTexMode, LayerTexMode, LayerTexMode, LayerTexMode];
  slices: [number, number, number, number];
  fallbacks: [THREE.Texture | null, THREE.Texture | null, THREE.Texture | null, THREE.Texture | null];
  isSrgb: [number, number, number, number];
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / denom);
  return t * t * (3 - 2 * t);
}

function hash2D(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967295;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uz;
}

function sampleProceduralHeight(
  x: number,
  z: number,
  seed: number,
  baseHeight: number,
  maxHeight: number,
  frequency: number,
  octaves: number,
  ridgeWeight: number,
): number {
  let fbmSum = 0;
  let fbmAmp = 0.5;
  let fbmNorm = 0;

  let ridgeSum = 0;
  let ridgeAmp = 0.5;
  let ridgeNorm = 0;
  let ridgeWeightPrev = 1;

  let px = x * frequency;
  let pz = z * frequency;

  for (let o = 0; o < octaves; o++) {
    const n = valueNoise2D(px, pz, seed + o * 101);
    fbmSum += n * fbmAmp;
    fbmNorm += fbmAmp;
    fbmAmp *= 0.5;

    const signal = 1 - Math.abs(n * 2 - 1);
    const sharpened = signal * signal * ridgeWeightPrev;
    ridgeWeightPrev = THREE.MathUtils.clamp(sharpened * 1.6, 0.15, 1.0);
    ridgeSum += sharpened * ridgeAmp;
    ridgeNorm += ridgeAmp;
    ridgeAmp *= 0.5;

    const nx = px * 1.62 - pz * 1.21 + 17.3;
    const nz = px * 1.21 + pz * 1.62 + 31.7;
    px = nx;
    pz = nz;
  }

  const fbmVal = fbmNorm > 0 ? fbmSum / fbmNorm : 0;
  const ridgeVal = ridgeNorm > 0 ? ridgeSum / ridgeNorm : 0;
  const combined = fbmVal * (1 - ridgeWeight) + ridgeVal * ridgeWeight;
  return baseHeight + combined * maxHeight;
}

function toVector3(p: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p.clone();
}

function compileCarveSpec(spec: TerrainSplineCarveSpec): CompiledCarve {
  if (!spec || !Array.isArray(spec.points) || spec.points.length < 2) {
    throw new Error('[stageblock/terrain] carveSpline requires at least 2 points.');
  }
  const width = Math.max(0.1, spec.width);
  const halfWidth = width * 0.5;
  const shoulderWidth = Math.max(0.05, spec.shoulderWidth ?? width * 0.85);
  const totalRadius = halfWidth + shoulderWidth;
  const mode = spec.mode ?? 'carve';
  const depth = spec.depth ?? (mode === 'flatten-to-spline' ? 0 : 2.2);
  const bankRaise = spec.bankRaise ?? 0;
  const profile: TerrainCarveProfile = spec.profile ?? 'u-channel';
  const splatChannel = spec.splatChannel ?? 3;
  const splatWeight = clamp01(spec.splatWeight ?? 0.92);
  const closed = spec.closed ?? false;

  const pts = spec.points.map(toVector3);
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'catmullrom', 0.5);
  const approxLen = Math.max(1, curve.getLength());
  const sampleCount = Math.max(48, Math.min(512, Math.ceil(approxLen * 2.5)));
  const sampled = curve.getSpacedPoints(sampleCount);

  const segments: PolySegmentXZ[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < sampled.length - 1; i++) {
    const a = sampled[i];
    const b = sampled[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const segMinX = Math.min(a.x, b.x) - totalRadius;
    const segMaxX = Math.max(a.x, b.x) + totalRadius;
    const segMinZ = Math.min(a.z, b.z) - totalRadius;
    const segMaxZ = Math.max(a.z, b.z) + totalRadius;

    minX = Math.min(minX, segMinX);
    maxX = Math.max(maxX, segMaxX);
    minZ = Math.min(minZ, segMinZ);
    maxZ = Math.max(maxZ, segMaxZ);

    segments.push({
      ax: a.x,
      ay: a.y,
      az: a.z,
      dx,
      dy,
      dz,
      lenSq,
      minX: segMinX,
      maxX: segMaxX,
      minZ: segMinZ,
      maxZ: segMaxZ,
    });
  }

  return {
    segments,
    minX,
    maxX,
    minZ,
    maxZ,
    halfWidth,
    shoulderWidth,
    totalRadius,
    depth,
    bankRaise,
    mode,
    profile,
    splatChannel,
    splatWeight,
  };
}

function queryCarveAt(
  carve: CompiledCarve,
  x: number,
  z: number,
): { dist: number; splineY: number } | null {
  if (x < carve.minX || x > carve.maxX || z < carve.minZ || z > carve.maxZ) {
    return null;
  }

  let bestDistSq = carve.totalRadius * carve.totalRadius;
  let bestSplineY = 0;
  let hit = false;

  const segs = carve.segments;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    let t = 0;
    if (s.lenSq > 1e-10) {
      t = clamp01(((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lenSq);
    }
    const cx = s.ax + s.dx * t;
    const cz = s.az + s.dz * t;
    const ex = x - cx;
    const ez = z - cz;
    const dSq = ex * ex + ez * ez;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      bestSplineY = s.ay + s.dy * t;
      hit = true;
    }
  }

  return hit ? { dist: Math.sqrt(bestDistSq), splineY: bestSplineY } : null;
}

function evaluateProfileFactor(
  dist: number,
  halfWidth: number,
  shoulderWidth: number,
  profile: TerrainCarveProfile,
): number {
  const total = halfWidth + shoulderWidth;
  if (dist >= total) return 0;

  switch (profile) {
    case 'smooth': {
      return 1 - smoothstep(0, total, dist);
    }
    case 'v-gorge': {
      const u = clamp01(dist / total);
      const sharp = 1 - Math.pow(u, 0.72);
      const tipRound = smoothstep(0, total * 0.08, dist);
      return sharp * (0.94 + 0.06 * tipRound);
    }
    case 'road': {
      if (dist <= halfWidth) return 1;
      return 1 - smoothstep(halfWidth, total, dist);
    }
    case 'u-channel':
    default: {
      if (dist <= halfWidth) {
        const u = dist / halfWidth;
        return 1 - 0.18 * u * u;
      }
      return 0.82 * (1 - smoothstep(halfWidth, total, dist));
    }
  }
}

function ensureRepeatTexture(tex: THREE.Texture | null | undefined): THREE.Texture | null {
  if (!tex) return null;
  if (tex.wrapS !== THREE.RepeatWrapping || tex.wrapT !== THREE.RepeatWrapping) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (tex.image) {
      tex.needsUpdate = true;
    }
  }
  return tex;
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) {
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 0x1f) {
    return f ? NaN : (s ? -1 : 1) * Infinity;
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

interface CpuImageInfo {
  kind: 'typed' | 'drawable';
  width: number;
  height: number;
}

function inspectCpuPackable(tex: THREE.Texture | null): CpuImageInfo | null {
  if (!tex) return null;
  if ((tex as THREE.CompressedTexture).isCompressedTexture) return null;
  const img = tex.image as
    | {
        data?: ArrayLike<number>;
        width?: number;
        height?: number;
        naturalWidth?: number;
        naturalHeight?: number;
        complete?: boolean;
      }
    | undefined;
  if (!img) return null;

  if (
    img.data &&
    typeof img.data.length === 'number' &&
    typeof img.width === 'number' &&
    typeof img.height === 'number' &&
    img.width > 0 &&
    img.height > 0
  ) {
    return { kind: 'typed', width: img.width, height: img.height };
  }

  const has2DCanvas =
    typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined';
  if (!has2DCanvas) return null;

  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    return { kind: 'drawable', width: img.naturalWidth, height: img.naturalHeight };
  }
  if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    if (img.width <= 0 || img.height <= 0) return null;
    return { kind: 'drawable', width: img.width, height: img.height };
  }
  if (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas) {
    if (img.width <= 0 || img.height <= 0) return null;
    return { kind: 'drawable', width: img.width, height: img.height };
  }
  if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
    if (img.width <= 0 || img.height <= 0) return null;
    return { kind: 'drawable', width: img.width, height: img.height };
  }

  return null;
}

function readTypedArrayPixel(
  data: ArrayLike<number>,
  idx: number,
  comps: number,
  isFloat: boolean,
  isHalfFloat: boolean,
  isUint16: boolean,
): [number, number, number, number] {
  const readChan = (offset: number): number => {
    const raw = data[idx + offset] ?? 0;
    let v = raw;
    if (isHalfFloat) {
      v = halfToFloat(raw) * 255;
    } else if (isFloat) {
      v = raw * 255;
    } else if (isUint16) {
      v = raw / 257;
    }
    return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
  };

  if (comps === 1) {
    const v = readChan(0);
    return [v, v, v, 255];
  }
  if (comps === 2) {
    return [readChan(0), readChan(1), 0, 255];
  }
  if (comps === 3) {
    return [readChan(0), readChan(1), readChan(2), 255];
  }
  return [readChan(0), readChan(1), readChan(2), readChan(3)];
}

function copyTextureIntoSlice(
  tex: THREE.Texture,
  info: CpuImageInfo,
  dst: Uint8Array,
  sliceOffset: number,
  targetW: number,
  targetH: number,
): boolean {
  if (info.kind === 'typed') {
    const img = tex.image as { data: ArrayLike<number>; width: number; height: number };
    const srcW = img.width;
    const srcH = img.height;
    const srcData = img.data;
    const comps = Math.max(1, Math.min(4, Math.floor(srcData.length / (srcW * srcH))));
    const isFloat = srcData instanceof Float32Array;
    const isUint16 = srcData instanceof Uint16Array;
    const isHalfFloat = isUint16 && tex.type === THREE.HalfFloatType;
    const flip = tex.flipY === true;

    for (let y = 0; y < targetH; y++) {
      const syRaw = srcH === targetH ? y : Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / targetH));
      const sy = flip ? srcH - 1 - syRaw : syRaw;
      for (let x = 0; x < targetW; x++) {
        const sx = srcW === targetW ? x : Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / targetW));
        const srcIdx = (sy * srcW + sx) * comps;
        const [r, g, b, a] = readTypedArrayPixel(
          srcData,
          srcIdx,
          comps,
          isFloat,
          isHalfFloat,
          isUint16 && !isHalfFloat,
        );
        const dstIdx = sliceOffset + (y * targetW + x) * 4;
        dst[dstIdx] = r;
        dst[dstIdx + 1] = g;
        dst[dstIdx + 2] = b;
        dst[dstIdx + 3] = a;
      }
    }
    return true;
  }

  // Drawable (HTMLImageElement, HTMLCanvasElement, OffscreenCanvas, ImageBitmap)
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    ctx = canvas.getContext('2d');
  } else if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(targetW, targetH);
    ctx = canvas.getContext('2d');
  }
  if (!ctx) return false;

  ctx.save();
  if (tex.flipY) {
    ctx.translate(0, targetH);
    ctx.scale(1, -1);
  }
  ctx.drawImage(tex.image as CanvasImageSource, 0, 0, targetW, targetH);
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  dst.set(imgData.data, sliceOffset);
  return true;
}

function packSlotTextures(
  textures: [THREE.Texture | null, THREE.Texture | null, THREE.Texture | null, THREE.Texture | null],
): PackedSlotResult {
  const modes: [LayerTexMode, LayerTexMode, LayerTexMode, LayerTexMode] = [
    'none',
    'none',
    'none',
    'none',
  ];
  const slices: [number, number, number, number] = [0, 0, 0, 0];
  const fallbacks: [
    THREE.Texture | null,
    THREE.Texture | null,
    THREE.Texture | null,
    THREE.Texture | null,
  ] = [null, null, null, null];
  const isSrgb: [number, number, number, number] = [0, 0, 0, 0];

  const infos: Array<CpuImageInfo | null> = [null, null, null, null];
  let packableCount = 0;
  let maxW = 1;
  let maxH = 1;

  for (let i = 0; i < 4; i++) {
    const tex = textures[i];
    if (!tex) continue;
    isSrgb[i] = tex.colorSpace === THREE.SRGBColorSpace ? 1 : 0;
    const info = inspectCpuPackable(tex);
    if (info) {
      infos[i] = info;
      packableCount++;
      maxW = Math.max(maxW, info.width);
      maxH = Math.max(maxH, info.height);
    } else {
      modes[i] = 'fallback';
      fallbacks[i] = tex;
    }
  }

  if (packableCount === 0) {
    return { arrayTexture: null, modes, slices, fallbacks, isSrgb };
  }

  const targetW = THREE.MathUtils.clamp(maxW, 1, 1024);
  const targetH = THREE.MathUtils.clamp(maxH, 1, 1024);
  const slicePixels = targetW * targetH * 4;
  const data = new Uint8Array(slicePixels * packableCount);

  let nextSlice = 0;
  for (let i = 0; i < 4; i++) {
    const tex = textures[i];
    const info = infos[i];
    if (!tex || !info) continue;
    const ok = copyTextureIntoSlice(tex, info, data, nextSlice * slicePixels, targetW, targetH);
    if (ok) {
      modes[i] = 'array';
      slices[i] = nextSlice;
      nextSlice++;
    } else {
      modes[i] = 'fallback';
      fallbacks[i] = tex;
    }
  }

  if (nextSlice === 0) {
    return { arrayTexture: null, modes, slices, fallbacks, isSrgb };
  }

  const usedData = nextSlice === packableCount ? data : data.subarray(0, nextSlice * slicePixels);
  const arrayTexture = new THREE.DataArrayTexture(usedData, targetW, targetH, nextSlice);
  arrayTexture.format = THREE.RGBAFormat;
  arrayTexture.type = THREE.UnsignedByteType;
  // Keep DataArrayTexture linear/NoColorSpace so WebGL2 generateMipmap(TEXTURE_2D_ARRAY) never hits SRGB8_ALPHA8 non-renderable errors; sRGB albedo decoding runs in shader via uSbLayerMapSrgb.
  arrayTexture.colorSpace = THREE.NoColorSpace;
  arrayTexture.wrapS = THREE.RepeatWrapping;
  arrayTexture.wrapT = THREE.RepeatWrapping;
  arrayTexture.minFilter = THREE.LinearMipmapLinearFilter;
  arrayTexture.magFilter = THREE.LinearFilter;
  arrayTexture.generateMipmaps = true;
  arrayTexture.flipY = false;
  arrayTexture.needsUpdate = true;

  return { arrayTexture, modes, slices, fallbacks, isSrgb };
}

const DEFAULT_LAYER_SPECS: [
  Required<Pick<TerrainLayerSpec, 'color' | 'roughness' | 'metalness' | 'scale' | 'normalScale' | 'triplanar'>>,
  Required<Pick<TerrainLayerSpec, 'color' | 'roughness' | 'metalness' | 'scale' | 'normalScale' | 'triplanar'>>,
  Required<Pick<TerrainLayerSpec, 'color' | 'roughness' | 'metalness' | 'scale' | 'normalScale' | 'triplanar'>>,
  Required<Pick<TerrainLayerSpec, 'color' | 'roughness' | 'metalness' | 'scale' | 'normalScale' | 'triplanar'>>,
] = [
  { color: '#4c6b3c', roughness: 0.88, metalness: 0.0, scale: 0.25, normalScale: 1.0, triplanar: false },
  { color: '#6b6761', roughness: 0.84, metalness: 0.0, scale: 0.22, normalScale: 1.0, triplanar: true },
  { color: '#dfe6ed', roughness: 0.72, metalness: 0.0, scale: 0.25, normalScale: 1.0, triplanar: false },
  { color: '#7a634c', roughness: 0.9, metalness: 0.0, scale: 0.28, normalScale: 1.0, triplanar: false },
];

function normalizeLayer(spec: TerrainLayerSpec | undefined, index: number): NormalizedLayer {
  const def = DEFAULT_LAYER_SPECS[index];
  return {
    color: new THREE.Color(spec?.color ?? def.color),
    roughness: THREE.MathUtils.clamp(spec?.roughness ?? def.roughness, 0.04, 1.0),
    metalness: THREE.MathUtils.clamp(spec?.metalness ?? def.metalness, 0.0, 1.0),
    scale: Math.max(1e-4, spec?.scale ?? def.scale),
    map: ensureRepeatTexture(spec?.map),
    normalMap: ensureRepeatTexture(spec?.normalMap),
    armMap: ensureRepeatTexture(spec?.armMap),
    normalScale: spec?.normalScale ?? def.normalScale,
    triplanar: spec?.triplanar ?? def.triplanar,
  };
}

const TERRAIN_GLSL_HELPERS = /* glsl */ `
vec3 sbTerrainSrgbToLinear( vec3 c ) {
  vec3 lo = c / 12.92;
  vec3 hi = pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) );
  return mix( lo, hi, step( vec3( 0.04045 ), c ) );
}

vec3 sbTerrainTriplanarWeights( vec3 worldN ) {
  vec3 w = pow( max( abs( normalize( worldN ) ), vec3( 0.0001 ) ), vec3( 4.0 ) );
  return w / max( w.x + w.y + w.z, 0.0001 );
}

vec4 sbTerrainSampleTriplanar2D( sampler2D tex, vec3 worldPos, vec3 w, float scale ) {
  return texture2D( tex, worldPos.zy * scale ) * w.x
       + texture2D( tex, worldPos.xz * scale ) * w.y
       + texture2D( tex, worldPos.xy * scale ) * w.z;
}

vec4 sbTerrainSampleTriplanarArray( sampler2DArray texArr, float slice, vec3 worldPos, vec3 w, float scale ) {
  return texture( texArr, vec3( worldPos.zy * scale, slice ) ) * w.x
       + texture( texArr, vec3( worldPos.xz * scale, slice ) ) * w.y
       + texture( texArr, vec3( worldPos.xy * scale, slice ) ) * w.z;
}

vec3 sbTerrainPerturbFromSample( vec3 nx, vec3 ny, vec3 nz, vec3 worldNBase, vec3 w, float nScale ) {
  nx.xy *= nScale;
  ny.xy *= nScale;
  nz.xy *= nScale;
  vec3 wNx = vec3( worldNBase.x, worldNBase.y + nx.y, worldNBase.z + nx.x );
  vec3 wNy = vec3( worldNBase.x + ny.x, worldNBase.y, worldNBase.z + ny.y );
  vec3 wNz = vec3( worldNBase.x + nz.x, worldNBase.y + nz.y, worldNBase.z );
  return normalize( wNx * w.x + wNy * w.y + wNz * w.z );
}

vec3 sbTerrainSampleTriplanarNormal2D( sampler2D tex, vec3 worldPos, vec3 worldNBase, vec3 w, float scale, float nScale ) {
  vec3 nx = texture2D( tex, worldPos.zy * scale ).xyz * 2.0 - 1.0;
  vec3 ny = texture2D( tex, worldPos.xz * scale ).xyz * 2.0 - 1.0;
  vec3 nz = texture2D( tex, worldPos.xy * scale ).xyz * 2.0 - 1.0;
  return sbTerrainPerturbFromSample( nx, ny, nz, worldNBase, w, nScale );
}

vec3 sbTerrainSampleTriplanarNormalArray( sampler2DArray texArr, float slice, vec3 worldPos, vec3 worldNBase, vec3 w, float scale, float nScale ) {
  vec3 nx = texture( texArr, vec3( worldPos.zy * scale, slice ) ).xyz * 2.0 - 1.0;
  vec3 ny = texture( texArr, vec3( worldPos.xz * scale, slice ) ).xyz * 2.0 - 1.0;
  vec3 nz = texture( texArr, vec3( worldPos.xy * scale, slice ) ).xyz * 2.0 - 1.0;
  return sbTerrainPerturbFromSample( nx, ny, nz, worldNBase, w, nScale );
}

vec3 sbTerrainSamplePlanarNormal2D( sampler2D tex, vec3 worldPos, vec3 worldNBase, float scale, float nScale ) {
  vec3 mapN = texture2D( tex, worldPos.xz * scale ).xyz * 2.0 - 1.0;
  mapN.xy *= nScale;
  return normalize( vec3( worldNBase.x + mapN.x, worldNBase.y, worldNBase.z + mapN.y ) );
}

vec3 sbTerrainSamplePlanarNormalArray( sampler2DArray texArr, float slice, vec3 worldPos, vec3 worldNBase, float scale, float nScale ) {
  vec3 mapN = texture( texArr, vec3( worldPos.xz * scale, slice ) ).xyz * 2.0 - 1.0;
  mapN.xy *= nScale;
  return normalize( vec3( worldNBase.x + mapN.x, worldNBase.y, worldNBase.z + mapN.y ) );
}
`;

const MAX_TERRAIN_SAMPLER_UNITS = 11;

/**
 * Creates a procedural multi-octave terrain mesh with deterministic spline carving,
 * RGBA splatmap generation, and a 4-layer PBR `MeshStandardMaterial` supporting color-only,
 * planar, and triplanar texture layers packed into `DataArrayTexture`s to stay well within
 * WebGL2 `MAX_TEXTURE_IMAGE_UNITS`.
 */
export function createTerrain(opts: TerrainOptions = {}): TerrainHandle {
  const sizeX = Math.max(1, opts.size?.[0] ?? 120);
  const sizeZ = Math.max(1, opts.size?.[1] ?? 120);
  const segX = Math.max(2, Math.round(opts.segments?.[0] ?? 128));
  const segZ = Math.max(2, Math.round(opts.segments?.[1] ?? 128));
  const seed = Math.round(opts.seed ?? 1337);
  const baseHeight = opts.baseHeight ?? 0;
  const maxHeight = opts.maxHeight ?? 14;
  const frequency = Math.max(1e-5, opts.frequency ?? 0.022);
  const octaves = THREE.MathUtils.clamp(Math.round(opts.octaves ?? 5), 1, 10);
  const ridgeWeight = clamp01(opts.ridgeWeight ?? 0.35);
  const cliffSlopeThreshold = THREE.MathUtils.clamp(opts.cliffSlopeThreshold ?? 0.72, 0.05, 0.99);
  const highAltitudeHeight = opts.highAltitudeHeight ?? baseHeight + maxHeight * 0.65;
  const noiseBlend = THREE.MathUtils.clamp(opts.noiseBlend ?? 0.14, 0, 0.4);
  const splatRes = Math.max(16, Math.round(opts.splatResolution ?? 256));

  const compiledCarves: CompiledCarve[] = [];
  if (opts.carves) {
    for (const c of opts.carves) {
      compiledCarves.push(compileCarveSpec(c));
    }
  }

  function sampleBaseHeight(x: number, z: number): number {
    if (opts.heightFn) {
      const val = opts.heightFn(x, z);
      return Number.isFinite(val) ? val : baseHeight;
    }
    return sampleProceduralHeight(
      x,
      z,
      seed,
      baseHeight,
      maxHeight,
      frequency,
      octaves,
      ridgeWeight,
    );
  }

  function sampleHeight(x: number, z: number): number {
    let h = sampleBaseHeight(x, z);
    for (let i = 0; i < compiledCarves.length; i++) {
      const carve = compiledCarves[i];
      const hit = queryCarveAt(carve, x, z);
      if (!hit) continue;

      const factor = evaluateProfileFactor(
        hit.dist,
        carve.halfWidth,
        carve.shoulderWidth,
        carve.profile,
      );

      let berm = 0;
      if (carve.bankRaise !== 0) {
        const bermCenter = carve.halfWidth + carve.shoulderWidth * 0.45;
        const bermSigma = Math.max(carve.shoulderWidth * 0.38, 0.05);
        const dBerm = (hit.dist - bermCenter) / bermSigma;
        berm = carve.bankRaise * Math.exp(-dBerm * dBerm);
      }

      if (carve.mode === 'carve') {
        h = h - carve.depth * factor + berm;
      } else if (carve.mode === 'raise') {
        h = h + carve.depth * factor + berm;
      } else {
        const targetY = hit.splineY - carve.depth;
        h = THREE.MathUtils.lerp(h, targetY, factor) + berm;
      }
    }
    return Number.isFinite(h) ? h : baseHeight;
  }

  const normalEps = Math.max(0.15, Math.min(sizeX / segX, sizeZ / segZ) * 0.5);

  function sampleNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const hL = sampleHeight(x - normalEps, z);
    const hR = sampleHeight(x + normalEps, z);
    const hD = sampleHeight(x, z - normalEps);
    const hU = sampleHeight(x, z + normalEps);
    return out.set(hL - hR, 2 * normalEps, hD - hU).normalize();
  }

  const tmpNormal = new THREE.Vector3();

  function sampleSplatWeights(x: number, z: number): [number, number, number, number] {
    const h = sampleHeight(x, z);
    const n = sampleNormal(x, z, tmpNormal);

    const nBreak =
      noiseBlend > 0
        ? (valueNoise2D(x * 0.09 + 11.7, z * 0.09 + 23.1, seed + 907) - 0.5) * 2 * noiseBlend
        : 0;

    let w0 = 1;
    let w1 = 0;
    let w2 = 0;
    let w3 = 0;

    const altSpan = Math.max(2.5, maxHeight * 0.22);
    const highT = smoothstep(
      highAltitudeHeight - altSpan * 0.5,
      highAltitudeHeight + altSpan * 0.5,
      h + nBreak * maxHeight * 0.35,
    );
    if (highT > 0) {
      w2 = highT;
      w0 = 1 - highT;
    }

    const cliffT = smoothstep(
      cliffSlopeThreshold + 0.1,
      cliffSlopeThreshold - 0.12,
      n.y + nBreak * 0.45,
    );
    if (cliffT > 0) {
      const keep = 1 - cliffT;
      w0 *= keep;
      w2 *= keep;
      w1 = cliffT;
    }

    for (let i = 0; i < compiledCarves.length; i++) {
      const carve = compiledCarves[i];
      if (carve.splatWeight <= 0) continue;
      const hit = queryCarveAt(carve, x, z);
      if (!hit) continue;
      const corridorMask =
        hit.dist <= carve.halfWidth
          ? 1
          : 1 -
            smoothstep(
              carve.halfWidth,
              carve.halfWidth + carve.shoulderWidth * 0.78,
              hit.dist,
            );
      const paint = clamp01(corridorMask * carve.splatWeight);
      if (paint <= 0) continue;
      const keep = 1 - paint;
      w0 *= keep;
      w1 *= keep;
      w2 *= keep;
      w3 *= keep;
      if (carve.splatChannel === 0) w0 += paint;
      else if (carve.splatChannel === 1) w1 += paint;
      else if (carve.splatChannel === 2) w2 += paint;
      else w3 += paint;
    }

    const sum = w0 + w1 + w2 + w3;
    if (sum <= 1e-6) return [1, 0, 0, 0];
    const inv = 1 / sum;
    return [w0 * inv, w1 * inv, w2 * inv, w3 * inv];
  }

  // --- Build indexed BufferGeometry in world XZ ---
  const vertCount = (segX + 1) * (segZ + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(segX * segZ * 6);

  let pIdx = 0;
  let uIdx = 0;
  for (let iz = 0; iz <= segZ; iz++) {
    const vNorm = iz / segZ;
    const z = (vNorm - 0.5) * sizeZ;
    const uvV = 1 - vNorm;
    for (let ix = 0; ix <= segX; ix++) {
      const uNorm = ix / segX;
      const x = (uNorm - 0.5) * sizeX;
      positions[pIdx] = x;
      positions[pIdx + 1] = 0;
      positions[pIdx + 2] = z;
      normals[pIdx] = 0;
      normals[pIdx + 1] = 1;
      normals[pIdx + 2] = 0;
      pIdx += 3;

      uvs[uIdx] = uNorm;
      uvs[uIdx + 1] = uvV;
      uIdx += 2;
    }
  }

  let idxPtr = 0;
  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[idxPtr++] = a;
      indices[idxPtr++] = c;
      indices[idxPtr++] = b;
      indices[idxPtr++] = b;
      indices[idxPtr++] = c;
      indices[idxPtr++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const normAttr = new THREE.BufferAttribute(normals, 3);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', normAttr);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  // --- Procedural RGBA DataTexture splatmap (unless caller supplied splatMap) ---
  const ownsSplatTexture = !opts.splatMap;
  let splatData: Uint8Array | null = null;
  let splatTexture: THREE.DataTexture | THREE.Texture;

  if (opts.splatMap) {
    splatTexture = opts.splatMap;
  } else {
    splatData = new Uint8Array(splatRes * splatRes * 4);
    const dataTex = new THREE.DataTexture(
      splatData,
      splatRes,
      splatRes,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    dataTex.colorSpace = THREE.NoColorSpace;
    dataTex.minFilter = THREE.LinearFilter;
    dataTex.magFilter = THREE.LinearFilter;
    dataTex.wrapS = THREE.ClampToEdgeWrapping;
    dataTex.wrapT = THREE.ClampToEdgeWrapping;
    dataTex.generateMipmaps = false;
    dataTex.flipY = false;
    splatTexture = dataTex;
  }

  function rebuildGeometryAndSplat(): void {
    const posArr = posAttr.array as Float32Array;
    const normArr = normAttr.array as Float32Array;
    const nVec = new THREE.Vector3();

    let ptr = 0;
    for (let iz = 0; iz <= segZ; iz++) {
      const z = ((iz / segZ) - 0.5) * sizeZ;
      for (let ix = 0; ix <= segX; ix++) {
        const x = ((ix / segX) - 0.5) * sizeX;
        const y = sampleHeight(x, z);
        sampleNormal(x, z, nVec);
        posArr[ptr] = x;
        posArr[ptr + 1] = y;
        posArr[ptr + 2] = z;
        normArr[ptr] = nVec.x;
        normArr[ptr + 1] = nVec.y;
        normArr[ptr + 2] = nVec.z;
        ptr += 3;
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    if (splatData) {
      let sPtr = 0;
      for (let py = 0; py < splatRes; py++) {
        const v = (py + 0.5) / splatRes;
        const wz = (0.5 - v) * sizeZ;
        for (let px = 0; px < splatRes; px++) {
          const u = (px + 0.5) / splatRes;
          const wx = (u - 0.5) * sizeX;
          const [w0, w1, w2, w3] = sampleSplatWeights(wx, wz);
          splatData[sPtr] = Math.round(w0 * 255);
          splatData[sPtr + 1] = Math.round(w1 * 255);
          splatData[sPtr + 2] = Math.round(w2 * 255);
          splatData[sPtr + 3] = Math.round(w3 * 255);
          sPtr += 4;
        }
      }
      splatTexture.needsUpdate = true;
    }
  }

  rebuildGeometryAndSplat();

  // --- 4-Layer MeshStandardMaterial with DataArrayTexture packing ---
  const layers: [NormalizedLayer, NormalizedLayer, NormalizedLayer, NormalizedLayer] = [
    normalizeLayer(opts.layers?.[0], 0),
    normalizeLayer(opts.layers?.[1], 1),
    normalizeLayer(opts.layers?.[2], 2),
    normalizeLayer(opts.layers?.[3], 3),
  ];

  const packedMaps = packSlotTextures([
    layers[0].map,
    layers[1].map,
    layers[2].map,
    layers[3].map,
  ]);
  const packedNormals = packSlotTextures([
    layers[0].normalMap,
    layers[1].normalMap,
    layers[2].normalMap,
    layers[3].normalMap,
  ]);
  const packedArms = packSlotTextures([
    layers[0].armMap,
    layers[1].armMap,
    layers[2].armMap,
    layers[3].armMap,
  ]);

  const ownedArrayTextures: THREE.DataArrayTexture[] = [];
  if (packedMaps.arrayTexture) ownedArrayTextures.push(packedMaps.arrayTexture);
  if (packedNormals.arrayTexture) ownedArrayTextures.push(packedNormals.arrayTexture);
  if (packedArms.arrayTexture) ownedArrayTextures.push(packedArms.arrayTexture);

  const countTerrainSamplers = (): number => {
    let n = 1; // uSbSplatMap
    if (packedMaps.arrayTexture) n++;
    if (packedNormals.arrayTexture) n++;
    if (packedArms.arrayTexture) n++;
    for (let i = 0; i < 4; i++) {
      if (packedMaps.modes[i] === 'fallback') n++;
      if (packedNormals.modes[i] === 'fallback') n++;
      if (packedArms.modes[i] === 'fallback') n++;
    }
    return n;
  };

  if (countTerrainSamplers() > MAX_TERRAIN_SAMPLER_UNITS) {
    let dropped = false;
    const dropFrom = (slot: PackedSlotResult) => {
      for (let i = 3; i >= 0; i--) {
        if (countTerrainSamplers() <= MAX_TERRAIN_SAMPLER_UNITS) break;
        if (slot.modes[i] === 'fallback') {
          slot.modes[i] = 'none';
          slot.fallbacks[i] = null;
          dropped = true;
        }
      }
    };
    dropFrom(packedArms);
    dropFrom(packedNormals);
    dropFrom(packedMaps);
    if (dropped) {
      console.warn(
        '[stageblock/terrain] Exceeded safe terrain sampler budget (11); dropped excess un-packable CompressedTexture fallback slot(s) to fit within WebGL2 MAX_TEXTURE_IMAGE_UNITS.',
      );
    }
  }

  let anyNormalMap = false;
  let anyArmMap = false;
  let anyTriplanar = false;
  let keyCode = 0;

  for (let i = 0; i < 4; i++) {
    const mapCode = packedMaps.modes[i] === 'array' ? 1 : packedMaps.modes[i] === 'fallback' ? 2 : 0;
    const normCode =
      packedNormals.modes[i] === 'array' ? 1 : packedNormals.modes[i] === 'fallback' ? 2 : 0;
    const armCode =
      packedArms.modes[i] === 'array' ? 1 : packedArms.modes[i] === 'fallback' ? 2 : 0;
    const hasAnyTex = mapCode !== 0 || normCode !== 0 || armCode !== 0;
    const useTri = layers[i].triplanar && hasAnyTex;

    if (normCode !== 0) anyNormalMap = true;
    if (armCode !== 0) anyArmMap = true;
    if (useTri) anyTriplanar = true;

    const layerBits = mapCode | (normCode << 2) | (armCode << 4) | ((useTri ? 1 : 0) << 6);
    keyCode = keyCode * 128 + layerBits;
  }

  const sunlitCfg =
    opts.sunlitGround === true
      ? {}
      : opts.sunlitGround && typeof opts.sunlitGround === 'object'
        ? opts.sunlitGround
        : null;
  const hasSunlitGround = sunlitCfg !== null;
  const borrowedSunDir = sunlitCfg?.sky?.sunDirection ?? sunlitCfg?.sunDirection ?? null;
  let groundSunDirVec = borrowedSunDir ?? DEFAULT_SKY_SUN_DIR.clone();

  const cacheKeySuffix = `sb_terrain_splat_v2_${keyCode.toString(36)}${hasSunlitGround ? '_sg' : ''}`;

  const material = new THREE.MeshStandardMaterial({
    name: `${opts.name ?? 'stageblock_terrain'}_material`,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 1.0,
  });

  const terrainUniforms: Record<string, THREE.IUniform<unknown>> = {
    uSbSplatMap: { value: splatTexture },
    uSbLayerMapSrgb: {
      value: new THREE.Vector4(
        packedMaps.isSrgb[0],
        packedMaps.isSrgb[1],
        packedMaps.isSrgb[2],
        packedMaps.isSrgb[3],
      ),
    },
  };
  if (hasSunlitGround) {
    terrainUniforms.uSbGroundSpecScale = {
      value: THREE.MathUtils.clamp(sunlitCfg!.specularScale ?? 0.32, 0, 1),
    };
    terrainUniforms.uSbGroundSunLift = {
      value: THREE.MathUtils.clamp(sunlitCfg!.sunLift ?? 0.22, 0, 0.6),
    };
    terrainUniforms.uSbGroundSunDir = { value: groundSunDirVec };
  }
  if (packedMaps.arrayTexture) {
    terrainUniforms.uSbLayerMaps = { value: packedMaps.arrayTexture };
  }
  if (packedNormals.arrayTexture) {
    terrainUniforms.uSbLayerNormals = { value: packedNormals.arrayTexture };
  }
  if (packedArms.arrayTexture) {
    terrainUniforms.uSbLayerArms = { value: packedArms.arrayTexture };
  }

  const chFields = ['r', 'g', 'b', 'a'] as const;

  for (let i = 0; i < 4; i++) {
    const l = layers[i];
    terrainUniforms[`uSbLayerColor${i}`] = { value: l.color };
    terrainUniforms[`uSbLayerRough${i}`] = { value: l.roughness };
    terrainUniforms[`uSbLayerMetal${i}`] = { value: l.metalness };
    terrainUniforms[`uSbLayerScale${i}`] = { value: l.scale };
    terrainUniforms[`uSbLayerNormScale${i}`] = { value: l.normalScale };
    if (packedMaps.modes[i] === 'fallback' && packedMaps.fallbacks[i]) {
      terrainUniforms[`uSbLayerMap${i}`] = { value: packedMaps.fallbacks[i] };
    }
    if (packedNormals.modes[i] === 'fallback' && packedNormals.fallbacks[i]) {
      terrainUniforms[`uSbLayerNormal${i}`] = { value: packedNormals.fallbacks[i] };
    }
    if (packedArms.modes[i] === 'fallback' && packedArms.fallbacks[i]) {
      terrainUniforms[`uSbLayerArm${i}`] = { value: packedArms.fallbacks[i] };
    }
  }

  appendShaderHook(material, cacheKeySuffix, (shader) => {

    for (const [k, u] of Object.entries(terrainUniforms)) {
      shader.uniforms[k] = u;
    }

    if (!shader.vertexShader.includes('vSbTerrainWorldPos')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
varying vec3 vSbTerrainWorldPos;
varying vec3 vSbTerrainWorldNormal;
varying vec2 vSbTerrainUv;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `#include <worldpos_vertex>
{
  vec4 sbTwp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    sbTwp = batchingMatrix * sbTwp;
  #endif
  #ifdef USE_INSTANCING
    sbTwp = instanceMatrix * sbTwp;
  #endif
  sbTwp = modelMatrix * sbTwp;
  vSbTerrainWorldPos = sbTwp.xyz;

  vec3 sbTon = objectNormal;
  #ifdef USE_BATCHING
    mat3 sbTbm = mat3( batchingMatrix );
    sbTon /= max( vec3( dot( sbTbm[ 0 ], sbTbm[ 0 ] ), dot( sbTbm[ 1 ], sbTbm[ 1 ] ), dot( sbTbm[ 2 ], sbTbm[ 2 ] ) ), vec3( 1e-6 ) );
    sbTon = sbTbm * sbTon;
  #endif
  #ifdef USE_INSTANCING
    mat3 sbTim = mat3( instanceMatrix );
    sbTon /= max( vec3( dot( sbTim[ 0 ], sbTim[ 0 ] ), dot( sbTim[ 1 ], sbTim[ 1 ] ), dot( sbTim[ 2 ], sbTim[ 2 ] ) ), vec3( 1e-6 ) );
    sbTon = sbTim * sbTon;
  #endif
  mat3 sbTm = mat3( modelMatrix );
  vec3 sbTwn = sbTm * ( sbTon / max( vec3( dot( sbTm[ 0 ], sbTm[ 0 ] ), dot( sbTm[ 1 ], sbTm[ 1 ] ), dot( sbTm[ 2 ], sbTm[ 2 ] ) ), vec3( 1e-6 ) ) );
  vSbTerrainWorldNormal = normalize( sbTwn );
  vSbTerrainUv = uv;
}`,
        );
    }

    const decls: string[] = [
      '#include <common>',
      'varying vec3 vSbTerrainWorldPos;',
      'varying vec3 vSbTerrainWorldNormal;',
      'varying vec2 vSbTerrainUv;',
      'uniform sampler2D uSbSplatMap;',
      'uniform vec4 uSbLayerMapSrgb;',
    ];

    if (packedMaps.arrayTexture) decls.push('uniform sampler2DArray uSbLayerMaps;');
    if (packedNormals.arrayTexture) decls.push('uniform sampler2DArray uSbLayerNormals;');
    if (packedArms.arrayTexture) decls.push('uniform sampler2DArray uSbLayerArms;');

    for (let i = 0; i < 4; i++) {
      decls.push(
        `uniform vec3 uSbLayerColor${i};`,
        `uniform float uSbLayerRough${i};`,
        `uniform float uSbLayerMetal${i};`,
        `uniform float uSbLayerScale${i};`,
        `uniform float uSbLayerNormScale${i};`,
      );
      if (packedMaps.modes[i] === 'fallback') decls.push(`uniform sampler2D uSbLayerMap${i};`);
      if (packedNormals.modes[i] === 'fallback') decls.push(`uniform sampler2D uSbLayerNormal${i};`);
      if (packedArms.modes[i] === 'fallback') decls.push(`uniform sampler2D uSbLayerArm${i};`);
    }

    if (hasSunlitGround) {
      decls.push(
        'uniform float uSbGroundSpecScale;',
        'uniform float uSbGroundSunLift;',
        'uniform vec3 uSbGroundSunDir;',
      );
    }

    decls.push(TERRAIN_GLSL_HELPERS);

    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', decls.join('\n'));

    // 1) map_fragment
    const mapLines: string[] = [
      '#include <map_fragment>',
      'vec4 sbSplatRaw = texture2D( uSbSplatMap, vSbTerrainUv );',
      'float sbSplatSum = max( sbSplatRaw.r + sbSplatRaw.g + sbSplatRaw.b + sbSplatRaw.a, 0.0001 );',
      'vec4 sbSplatW = sbSplatRaw / sbSplatSum;',
    ];
    if (anyTriplanar) {
      mapLines.push('vec3 sbTriW = sbTerrainTriplanarWeights( vSbTerrainWorldNormal );');
    }
    mapLines.push('vec3 sbAlbedoAccum = vec3( 0.0 );');
    for (let i = 0; i < 4; i++) {
      const l = layers[i];
      const ch = chFields[i];
      const mode = packedMaps.modes[i];
      if (mode === 'array') {
        const slice = packedMaps.slices[i].toFixed(1);
        const sampleExpr = l.triplanar
          ? `sbTerrainSampleTriplanarArray( uSbLayerMaps, ${slice}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).rgb`
          : `texture( uSbLayerMaps, vec3( vSbTerrainWorldPos.xz * uSbLayerScale${i}, ${slice} ) ).rgb`;
        mapLines.push(
          `vec3 sbRawMap${i} = ${sampleExpr};`,
          `vec3 sbLinMap${i} = uSbLayerMapSrgb.${ch} > 0.5 ? sbTerrainSrgbToLinear( sbRawMap${i} ) : sbRawMap${i};`,
          `sbAlbedoAccum += uSbLayerColor${i} * sbLinMap${i} * sbSplatW.${ch};`,
        );
      } else if (mode === 'fallback') {
        const sampleExpr = l.triplanar
          ? `sbTerrainSampleTriplanar2D( uSbLayerMap${i}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).rgb`
          : `texture2D( uSbLayerMap${i}, vSbTerrainWorldPos.xz * uSbLayerScale${i} ).rgb`;
        mapLines.push(
          `sbAlbedoAccum += uSbLayerColor${i} * ${sampleExpr} * sbSplatW.${ch};`,
        );
      } else {
        mapLines.push(`sbAlbedoAccum += uSbLayerColor${i} * sbSplatW.${ch};`);
      }
    }
    mapLines.push('diffuseColor.rgb *= sbAlbedoAccum;');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      mapLines.join('\n'),
    );

    // 2) roughnessmap_fragment
    const roughLines: string[] = [
      '#include <roughnessmap_fragment>',
      'float sbRoughAccum = 0.0;',
    ];
    for (let i = 0; i < 4; i++) {
      const l = layers[i];
      const ch = chFields[i];
      const mode = packedArms.modes[i];
      if (mode === 'array') {
        const slice = packedArms.slices[i].toFixed(1);
        const armSample = l.triplanar
          ? `sbTerrainSampleTriplanarArray( uSbLayerArms, ${slice}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).g`
          : `texture( uSbLayerArms, vec3( vSbTerrainWorldPos.xz * uSbLayerScale${i}, ${slice} ) ).g`;
        roughLines.push(`sbRoughAccum += ( uSbLayerRough${i} * ${armSample} ) * sbSplatW.${ch};`);
      } else if (mode === 'fallback') {
        const armSample = l.triplanar
          ? `sbTerrainSampleTriplanar2D( uSbLayerArm${i}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).g`
          : `texture2D( uSbLayerArm${i}, vSbTerrainWorldPos.xz * uSbLayerScale${i} ).g`;
        roughLines.push(`sbRoughAccum += ( uSbLayerRough${i} * ${armSample} ) * sbSplatW.${ch};`);
      } else {
        roughLines.push(`sbRoughAccum += uSbLayerRough${i} * sbSplatW.${ch};`);
      }
    }
    roughLines.push('roughnessFactor = clamp( roughnessFactor * sbRoughAccum, 0.04, 1.0 );');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      roughLines.join('\n'),
    );

    // 3) metalnessmap_fragment
    const metalLines: string[] = [
      '#include <metalnessmap_fragment>',
      'float sbMetalAccum = 0.0;',
    ];
    for (let i = 0; i < 4; i++) {
      const l = layers[i];
      const ch = chFields[i];
      const mode = packedArms.modes[i];
      if (mode === 'array') {
        const slice = packedArms.slices[i].toFixed(1);
        const armSample = l.triplanar
          ? `sbTerrainSampleTriplanarArray( uSbLayerArms, ${slice}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).b`
          : `texture( uSbLayerArms, vec3( vSbTerrainWorldPos.xz * uSbLayerScale${i}, ${slice} ) ).b`;
        metalLines.push(`sbMetalAccum += ( uSbLayerMetal${i} * ${armSample} ) * sbSplatW.${ch};`);
      } else if (mode === 'fallback') {
        const armSample = l.triplanar
          ? `sbTerrainSampleTriplanar2D( uSbLayerArm${i}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).b`
          : `texture2D( uSbLayerArm${i}, vSbTerrainWorldPos.xz * uSbLayerScale${i} ).b`;
        metalLines.push(`sbMetalAccum += ( uSbLayerMetal${i} * ${armSample} ) * sbSplatW.${ch};`);
      } else {
        metalLines.push(`sbMetalAccum += uSbLayerMetal${i} * sbSplatW.${ch};`);
      }
    }
    metalLines.push('metalnessFactor = clamp( metalnessFactor * sbMetalAccum, 0.0, 1.0 );');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>',
      metalLines.join('\n'),
    );

    // 4) normal_fragment_maps: world-space perturbation via vSbTerrainWorldNormal (never referencing tbn)
    if (anyNormalMap) {
      const normLines: string[] = [
        '#include <normal_fragment_maps>',
        '{',
        '  vec3 sbWorldNBase = normalize( vSbTerrainWorldNormal );',
        '  vec3 sbWorldNAccum = vec3( 0.0 );',
      ];
      for (let i = 0; i < 4; i++) {
        const l = layers[i];
        const ch = chFields[i];
        const mode = packedNormals.modes[i];
        if (mode === 'array') {
          const slice = packedNormals.slices[i].toFixed(1);
          const nExpr = l.triplanar
            ? `sbTerrainSampleTriplanarNormalArray( uSbLayerNormals, ${slice}, vSbTerrainWorldPos, sbWorldNBase, sbTriW, uSbLayerScale${i}, uSbLayerNormScale${i} )`
            : `sbTerrainSamplePlanarNormalArray( uSbLayerNormals, ${slice}, vSbTerrainWorldPos, sbWorldNBase, uSbLayerScale${i}, uSbLayerNormScale${i} )`;
          normLines.push(`  sbWorldNAccum += ${nExpr} * sbSplatW.${ch};`);
        } else if (mode === 'fallback') {
          const nExpr = l.triplanar
            ? `sbTerrainSampleTriplanarNormal2D( uSbLayerNormal${i}, vSbTerrainWorldPos, sbWorldNBase, sbTriW, uSbLayerScale${i}, uSbLayerNormScale${i} )`
            : `sbTerrainSamplePlanarNormal2D( uSbLayerNormal${i}, vSbTerrainWorldPos, sbWorldNBase, uSbLayerScale${i}, uSbLayerNormScale${i} )`;
          normLines.push(`  sbWorldNAccum += ${nExpr} * sbSplatW.${ch};`);
        } else {
          normLines.push(`  sbWorldNAccum += sbWorldNBase * sbSplatW.${ch};`);
        }
      }
      normLines.push(
        '  vec3 worldPerturbedNormal = normalize( sbWorldNAccum );',
        '  normal = normalize( ( viewMatrix * vec4( worldPerturbedNormal, 0.0 ) ).xyz );',
        '  #ifdef DOUBLE_SIDED',
        '    normal *= faceDirection;',
        '  #endif',
        '}',
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        normLines.join('\n'),
      );
    }

    // 5) aomap_fragment
    if (anyArmMap) {
      const aoLines: string[] = [
        '#include <aomap_fragment>',
        '{',
        '  float sbAoAccum = 0.0;',
      ];
      for (let i = 0; i < 4; i++) {
        const l = layers[i];
        const ch = chFields[i];
        const mode = packedArms.modes[i];
        if (mode === 'array') {
          const slice = packedArms.slices[i].toFixed(1);
          const armSample = l.triplanar
            ? `sbTerrainSampleTriplanarArray( uSbLayerArms, ${slice}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).r`
            : `texture( uSbLayerArms, vec3( vSbTerrainWorldPos.xz * uSbLayerScale${i}, ${slice} ) ).r`;
          aoLines.push(`  sbAoAccum += ${armSample} * sbSplatW.${ch};`);
        } else if (mode === 'fallback') {
          const armSample = l.triplanar
            ? `sbTerrainSampleTriplanar2D( uSbLayerArm${i}, vSbTerrainWorldPos, sbTriW, uSbLayerScale${i} ).r`
            : `texture2D( uSbLayerArm${i}, vSbTerrainWorldPos.xz * uSbLayerScale${i} ).r`;
          aoLines.push(`  sbAoAccum += ${armSample} * sbSplatW.${ch};`);
        } else {
          aoLines.push(`  sbAoAccum += 1.0 * sbSplatW.${ch};`);
        }
      }
      aoLines.push(
        '  float sbTerrainAo = clamp( sbAoAccum, 0.0, 1.0 );',
        '  reflectedLight.indirectDiffuse *= sbTerrainAo;',
        '  #if defined( USE_ENVMAP ) && defined( STANDARD )',
        '    float sbTerrainDotNV = saturate( dot( geometryNormal, geometryViewDir ) );',
        '    reflectedLight.indirectSpecular *= computeSpecularOcclusion( sbTerrainDotNV, sbTerrainAo, material.roughness );',
        '  #endif',
        '}',
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        aoLines.join('\n'),
      );
    }

    // 6) sunlitGround (v3.2): CSM-safe RE_Direct wrapper suppressing grazing specular veil + shadow-masked sun side catch
    if (hasSunlitGround) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <lights_physical_pars_fragment>',
          /* glsl */ `#include <lights_physical_pars_fragment>
void sbRE_Direct_Terrain(
  const in IncidentLight directLight,
  const in vec3 geometryPosition,
  const in vec3 geometryNormal,
  const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal,
  const in PhysicalMaterial material,
  inout ReflectedLight reflectedLight
) {
  vec3 sbPrevSpec = reflectedLight.directSpecular;
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  vec3 sbAddedSpec = reflectedLight.directSpecular - sbPrevSpec;
  reflectedLight.directSpecular = sbPrevSpec + sbAddedSpec * uSbGroundSpecScale;
  vec3 sbSunV = normalize( ( viewMatrix * vec4( uSbGroundSunDir, 0.0 ) ).xyz );
  float sbIsSun = smoothstep( 0.80, 0.96, dot( directLight.direction, sbSunV ) );
  float sbNdotL = max( dot( geometryNormal, directLight.direction ), 0.0 );
  float sbLift = max( uSbGroundSunLift - sbNdotL, 0.0 );
  reflectedLight.directDiffuse += directLight.color * material.diffuseColor * ( sbLift * 0.318309886 * sbIsSun );
}
#undef RE_Direct
#define RE_Direct sbRE_Direct_Terrain`,
        )
        .replace(
          '#include <lights_fragment_end>',
          /* glsl */ `#include <lights_fragment_end>
reflectedLight.indirectSpecular *= uSbGroundSpecScale;`,
        );
    }
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? 'stageblock_terrain';
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.userData.stageblock = { role: 'terrain' };

  let disposed = false;

  function carveSpline(spec: TerrainSplineCarveSpec): void {
    if (disposed) return;
    compiledCarves.push(compileCarveSpec(spec));
    rebuildGeometryAndSplat();
  }

  function setSunDirection(dir: THREE.Vector3): void {
    if (dir.lengthSq() > 1e-8) {
      if (borrowedSunDir && groundSunDirVec === borrowedSunDir) {
        groundSunDirVec = new THREE.Vector3();
        if (terrainUniforms.uSbGroundSunDir) {
          terrainUniforms.uSbGroundSunDir.value = groundSunDirVec;
        }
      }
      groundSunDirVec.copy(dir).normalize();
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    geometry.dispose();
    material.dispose();
    if (ownsSplatTexture) {
      splatTexture.dispose();
    }
    for (const arrTex of ownedArrayTextures) {
      arrTex.dispose();
    }
  }

  return {
    mesh,
    geometry,
    material,
    splatTexture,
    size: [sizeX, sizeZ],
    sampleHeight,
    sampleNormal,
    sampleSplatWeights,
    carveSpline,
    setSunDirection,
    dispose,
  };
}
