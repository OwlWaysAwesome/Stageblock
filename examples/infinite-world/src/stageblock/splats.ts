import * as THREE from 'three';

const SPZ_MAGIC = 0x5053474e; // "NGSP" little-endian
const SH_C0 = 0.28209479177387814;
const SPZ_COLOR_SCALE = 0.15;
const SPLATS_PER_ROW = 256; // 256 * 4 = 1024 RGBA32F texels wide (WebGL2 safe even on 2048px GPUs)
const TEX_WIDTH = SPLATS_PER_ROW * 4;
const SH1_TEX_WIDTH = SPLATS_PER_ROW * 3;
const ASYNC_SORT_DEFAULT_MIN_COUNT = 8192;

const SPLAT_SORT_WORKER_SOURCE = `
let count = 0;
let positions = null;
const BUCKETS = 65536;
const counts = new Uint32Array(BUCKETS);
let depths = null;
let buckets = null;

self.onmessage = function(ev) {
  const msg = ev.data;
  if (!msg) return;
  if (msg.type === 'init') {
    count = msg.count | 0;
    positions = new Float32Array(msg.positions);
    depths = new Float32Array(count);
    buckets = new Uint16Array(count);
    return;
  }
  if (msg.type === 'sort') {
    if (!positions || count <= 1) return;
    const m20 = msg.m20;
    const m21 = msg.m21;
    const m22 = msg.m22;
    const m23 = msg.m23;
    const out = msg.outBuffer ? new Float32Array(msg.outBuffer) : new Float32Array(count);

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const p3 = i * 3;
      const z = m20 * positions[p3] + m21 * positions[p3 + 1] + m22 * positions[p3 + 2] + m23;
      depths[i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const span = maxZ - minZ;
    const invSpan = span > 1e-6 ? 65535 / span : 0;
    counts.fill(0);

    for (let i = 0; i < count; i++) {
      const b = Math.max(0, Math.min(65535, ((depths[i] - minZ) * invSpan) | 0));
      buckets[i] = b;
      counts[b]++;
    }

    let running = 0;
    for (let b = 0; b < BUCKETS; b++) {
      const c = counts[b];
      counts[b] = running;
      running += c;
    }

    for (let i = 0; i < count; i++) {
      const dst = counts[buckets[i]]++;
      out[dst] = i;
    }

    self.postMessage(
      { type: 'sorted', generation: msg.generation, indices: out.buffer },
      [out.buffer]
    );
  }
};
`;

export interface SplatAssetManifest {
  id: string;
  source?: string;
  type: string;
  files: {
    splat?: string;
  };
  metrics?: {
    totalBytes?: number;
    splats?: number;
  };
  splat?: {
    format?: 'spz' | 'splat';
    count?: number;
    shDegree?: number;
    antialiased?: boolean;
  };
  bounds?: {
    size: [number, number, number];
    min: [number, number, number];
    max: [number, number, number];
  };
  anchors?: Record<string, [number, number, number]>;
}

export interface ParsedSplatData {
  count: number;
  /** Interleaved XYZ positions (`count * 3`). */
  positions: Float32Array;
  /** Interleaved linear XYZ scales (`count * 3`). */
  scales: Float32Array;
  /** Interleaved unit quaternions `[qx, qy, qz, qw]` (`count * 4`). */
  rotations: Float32Array;
  /** Interleaved sRGB RGBA bytes (`count * 4`). */
  colors: Uint8Array;
  /** Spherical harmonics degree decoded from the payload (`0`–`3`; default `0`). */
  shDegree?: number;
  /**
   * Interleaved floating-point SH coefficients in `[-1, 1]` (`count * shDim * 3`,
   * where `shDim = 3` for degree 1, `8` for degree 2, `15` for degree 3).
   * Present when `shDegree >= 1`.
   */
  shCoeffs?: Float32Array;
}

export interface GaussianSplatOptions {
  /** Global opacity multiplier in `[0..1]` (default `1.0`). */
  opacity?: number;
  /** Uniform multiplier applied to Gaussian radii (default `1.0`). */
  splatScale?: number;
  /** Max screen-space pixel radius clamp to prevent giant fill-rate blowups on close-ups (default `384`). */
  maxPixelRadius?: number;
  /** Enable hardware depth testing against opaque PBR meshes (default `true`). */
  depthTest?: boolean;
  /**
   * Offload back-to-front 16-bit counting sort to a zero-dependency inline `Blob` Web Worker
   * using transferable `ArrayBuffer` ping-ponging (default `true` in browsers when
   * `typeof Worker !== 'undefined' && count >= 8192`).
   * Synchronous sorting is always used when `update(camera, /* force *\/ true)` is called so
   * `stage.renderFrame(timeSec)` recordings remain 100% deterministic.
   */
  asyncSort?: boolean;
  /** Stageblock role tag for Director's Lens & `@stageblock/layout` (default `'prop'`). */
  role?: 'hero' | 'support' | 'prop' | 'foliage' | 'terrain' | 'water' | 'collider' | 'atmosphere';
  /** Allow floating in Director's Lens grounding audit (default `false`; set `true` for sky/horizon backdrops). */
  allowFloat?: boolean;
  /** Allow overlap in Director's Lens overlap audit (default `true` for organic photogrammetry scans). */
  allowOverlap?: boolean;
  /** Optional debug mesh name. */
  name?: string;
  /** Optional metadata anchors copied into `mesh.userData.stageblock.anchors`. */
  anchors?: Record<string, [number, number, number]>;
  /** Custom aerial mist / fog uniforms (e.g. `sky.mistUniforms`). */
  fogUniforms?: Record<string, THREE.IUniform>;
  /** Custom aerial mist fragment declarations (e.g. `sky.mistParsFragment`). */
  fogParsFragment?: string;
  /** Custom aerial mist fragment snippet expecting `vec3 col` & `vec3 vWorldPos` (e.g. `sky.mistFragment`). */
  fogFragment?: string;
}

export interface GaussianSplatHandle {
  /** Single-draw-call instanced Gaussian Splat mesh ready to add to `stage.scene` or pass to `place()`. */
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  geometry: THREE.InstancedBufferGeometry;
  dataTexture: THREE.DataTexture;
  /** Optional SH band-1 DataTexture created when `shDegree >= 1`. */
  sh1Texture?: THREE.DataTexture | null;
  /** Number of rendered Gaussian splats. */
  count: number;
  /** Active Spherical Harmonics degree (`0` when DC-only, `1`–`3` when SH coefficients were supplied). */
  shDegree?: number;
  /** Whether background Web Worker sorting is active for interactive camera updates. */
  isAsyncSorting?: boolean;
  /** Exact local-space bounding box of the splat cloud. */
  boundingBox: THREE.Box3;
  /** Parsed manifest when loaded via `loadSplat('*.manifest.json')`. */
  manifest?: SplatAssetManifest;
  /**
   * Re-sorts splats back-to-front relative to `camera`.
   * Automatically throttled when camera view direction & position barely changed unless `force = true`
   * (pass `force = true` inside deterministic `stage.renderFrame()` offline recordings — always runs synchronously).
   */
  update: (camera: THREE.Camera, force?: boolean) => boolean;
  /** Adjust global opacity at runtime. */
  setOpacity: (opacity: number) => void;
  /** Release GPU geometry, DataTexture(s), ShaderMaterial, and terminate any async sort worker. */
  dispose: () => void;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function resolveRelativeUrl(baseUrl: string, relPath: string): string {
  const originBase =
    typeof globalThis !== 'undefined' &&
    typeof (globalThis as { location?: { href?: string } }).location?.href === 'string'
      ? (globalThis as { location: { href: string } }).location.href
      : 'http://localhost/';
  const resolvedBase = new URL(baseUrl, originBase);
  return new URL(relPath, resolvedBase).href;
}

const MAX_SPZ_DECOMPRESSED_BYTES = 256 * 1024 * 1024;

async function gunzipBytes(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Browser DecompressionStream("gzip") is unavailable for .spz decompression. Use a modern Chromium/Firefox/Safari browser or compile with "--format splat".',
    );
  }
  const stream = new Blob([input as unknown as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_SPZ_DECOMPRESSED_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(
          `Decompressed .spz payload exceeds maximum allowed size of ${MAX_SPZ_DECOMPRESSED_BYTES} bytes.`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function shDimForDegree(degree: number): number {
  if (degree === 1) return 3;
  if (degree === 2) return 8;
  if (degree === 3) return 15;
  return 0;
}

/**
 * Decodes a Niantic open-standard `.spz` (v2 or v3, gzipped or raw) binary payload.
 */
export async function decodeSpzBuffer(input: Uint8Array): Promise<ParsedSplatData> {
  const isGz = input.byteLength >= 2 && input[0] === 0x1f && input[1] === 0x8b;
  const raw = isGz ? await gunzipBytes(input) : input;
  if (raw.byteLength < 16) {
    throw new Error(`Invalid .spz payload: truncated header (${raw.byteLength} bytes).`);
  }

  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== SPZ_MAGIC) {
    throw new Error(`Invalid .spz magic 0x${magic.toString(16)} (expected 0x${SPZ_MAGIC.toString(16)}).`);
  }

  const version = dv.getUint32(4, true);
  if (version !== 2 && version !== 3) {
    throw new Error(`Unsupported .spz version ${version} (supported: v2, v3).`);
  }

  const count = dv.getUint32(8, true);
  const shDegree = dv.getUint8(12);
  const fractionalBits = dv.getUint8(13);
  if (fractionalBits > 24) {
    throw new Error(
      `Invalid .spz fractionalBits ${fractionalBits} (must be between 0 and 24).`,
    );
  }
  const scaleInv = Math.pow(2, -fractionalBits);
  const rotBytesPerPoint = version === 2 ? 3 : 4;
  const shDim = shDimForDegree(shDegree);

  const expectedMin =
    16 + count * 9 + count + count * 3 + count * 3 + count * rotBytesPerPoint + count * shDim * 3;
  if (raw.byteLength < expectedMin) {
    throw new Error(`Truncated .spz payload (${raw.byteLength} < ${expectedMin} bytes).`);
  }

  let offset = 16;
  const posBytes = raw.subarray(offset, offset + count * 9);
  offset += count * 9;
  const alphaBytes = raw.subarray(offset, offset + count);
  offset += count;
  const colorBytes = raw.subarray(offset, offset + count * 3);
  offset += count * 3;
  const scaleBytes = raw.subarray(offset, offset + count * 3);
  offset += count * 3;
  const rotBytes = raw.subarray(offset, offset + count * rotBytesPerPoint);
  offset += count * rotBytesPerPoint;
  const shBytes = shDim > 0 ? raw.subarray(offset, offset + count * shDim * 3) : null;

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const colors = new Uint8Array(count * 4);

  const colorFactor = SH_C0 / SPZ_COLOR_SCALE;
  const invSqrt2 = Math.SQRT1_2;

  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    const p9 = i * 9;
    for (let axis = 0; axis < 3; axis++) {
      const bOff = p9 + axis * 3;
      let fixed = posBytes[bOff] | (posBytes[bOff + 1] << 8) | (posBytes[bOff + 2] << 16);
      if (fixed & 0x800000) fixed |= ~0xffffff;
      positions[p3 + axis] = fixed * scaleInv;
    }

    scales[p3] = Math.exp(scaleBytes[p3] / 16.0 - 10.0);
    scales[p3 + 1] = Math.exp(scaleBytes[p3 + 1] / 16.0 - 10.0);
    scales[p3 + 2] = Math.exp(scaleBytes[p3 + 2] / 16.0 - 10.0);

    const c4 = i * 4;
    colors[c4] = clampByte((0.5 + (colorBytes[p3] / 255.0 - 0.5) * colorFactor) * 255.0);
    colors[c4 + 1] = clampByte((0.5 + (colorBytes[p3 + 1] / 255.0 - 0.5) * colorFactor) * 255.0);
    colors[c4 + 2] = clampByte((0.5 + (colorBytes[p3 + 2] / 255.0 - 0.5) * colorFactor) * 255.0);
    colors[c4 + 3] = alphaBytes[i];

    if (version === 2) {
      let qx = rotBytes[p3] / 127.5 - 1.0;
      let qy = rotBytes[p3 + 1] / 127.5 - 1.0;
      let qz = rotBytes[p3 + 2] / 127.5 - 1.0;
      let qw = Math.sqrt(Math.max(0, 1 - (qx * qx + qy * qy + qz * qz)));
      const len = Math.hypot(qx, qy, qz, qw) || 1;
      rotations[c4] = qx / len;
      rotations[c4 + 1] = qy / len;
      rotations[c4 + 2] = qz / len;
      rotations[c4 + 3] = qw / len;
    } else {
      const rOff = i * 4;
      const comp =
        (rotBytes[rOff] |
          (rotBytes[rOff + 1] << 8) |
          (rotBytes[rOff + 2] << 16) |
          (rotBytes[rOff + 3] << 24)) >>>
        0;
      const largestIdx = (comp >>> 30) & 3;
      const q = [0, 0, 0, 0];
      let sumSq = 0;
      let bits = comp;
      for (let k = 3; k >= 0; k--) {
        if (k === largestIdx) continue;
        const mag = bits & 0x1ff;
        const neg = (bits >>> 9) & 1;
        bits >>>= 10;
        let val = invSqrt2 * (mag / 511.0);
        if (neg) val = -val;
        q[k] = val;
        sumSq += val * val;
      }
      q[largestIdx] = Math.sqrt(Math.max(0, 1 - sumSq));
      const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      rotations[c4] = q[0] / len;
      rotations[c4 + 1] = q[1] / len;
      rotations[c4 + 2] = q[2] / len;
      rotations[c4 + 3] = q[3] / len;
    }
  }

  let shCoeffs: Float32Array | undefined;
  const decodedShDegree = shDim > 0 ? shDegree : 0;
  if (shBytes && shDim > 0) {
    const shTotal = count * shDim * 3;
    shCoeffs = new Float32Array(shTotal);
    for (let i = 0; i < shTotal; i++) {
      shCoeffs[i] = (shBytes[i] - 128.0) / 128.0;
    }
  }

  return {
    count,
    positions,
    scales,
    rotations,
    colors,
    shDegree: decodedShDegree,
    ...(shCoeffs ? { shCoeffs } : {}),
  };
}

/**
 * Decodes an antimatter15 standard 32-byte-per-splat `.splat` binary buffer.
 */
export function decodeDotSplatBuffer(input: Uint8Array): ParsedSplatData {
  if (input.byteLength === 0 || input.byteLength % 32 !== 0) {
    throw new Error(
      `Invalid .splat payload (${input.byteLength} bytes): expected a positive multiple of 32 bytes.`,
    );
  }
  const count = input.byteLength / 32;
  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const colors = new Uint8Array(count * 4);

  for (let i = 0; i < count; i++) {
    const base = i * 32;
    const p3 = i * 3;
    const c4 = i * 4;

    positions[p3] = dv.getFloat32(base, true);
    positions[p3 + 1] = dv.getFloat32(base + 4, true);
    positions[p3 + 2] = dv.getFloat32(base + 8, true);

    scales[p3] = Math.max(1e-6, dv.getFloat32(base + 12, true));
    scales[p3 + 1] = Math.max(1e-6, dv.getFloat32(base + 16, true));
    scales[p3 + 2] = Math.max(1e-6, dv.getFloat32(base + 20, true));

    colors[c4] = input[base + 24];
    colors[c4 + 1] = input[base + 25];
    colors[c4 + 2] = input[base + 26];
    colors[c4 + 3] = input[base + 27];

    const qw = (input[base + 28] - 128) / 128;
    const qx = (input[base + 29] - 128) / 128;
    const qy = (input[base + 30] - 128) / 128;
    const qz = (input[base + 31] - 128) / 128;
    const len = Math.hypot(qx, qy, qz, qw) || 1;
    rotations[c4] = qx / len;
    rotations[c4 + 1] = qy / len;
    rotations[c4 + 2] = qz / len;
    rotations[c4 + 3] = qw / len;
  }

  return { count, positions, scales, rotations, colors, shDegree: 0 };
}

/**
 * Builds a single-draw-call pure-Three.js WebGL2 EWA Gaussian Splat mesh from decoded splat data.
 * Integrates cleanly with hardware depth testing (`depthTest: true`), `stage.ts` GTAO exclusion
 * (`excludeFromGtao: true`), `@stageblock/layout` bounds (`geometry.boundingBox`), and
 * Director's Lens (`?lens=sheet` perspective + orthographic panels).
 */
export function createGaussianSplat(
  data: ParsedSplatData,
  opts: GaussianSplatOptions = {},
): GaussianSplatHandle {
  const count = data.count;
  const opacity = opts.opacity ?? 1.0;
  const splatScale = opts.splatScale ?? 1.0;
  const maxPixelRadius = opts.maxPixelRadius ?? 384;
  const depthTest = opts.depthTest ?? true;

  const texHeight = Math.max(1, Math.ceil(count / SPLATS_PER_ROW));
  const texData = new Float32Array(TEX_WIDTH * texHeight * 4);

  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);

  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    const c4 = i * 4;
    const cx = data.positions[p3];
    const cy = data.positions[p3 + 1];
    const cz = data.positions[p3 + 2];

    const sx = Math.max(1e-5, data.scales[p3] * splatScale);
    const sy = Math.max(1e-5, data.scales[p3 + 1] * splatScale);
    const sz = Math.max(1e-5, data.scales[p3 + 2] * splatScale);

    const rBound = Math.min(2.0, Math.max(sx, sy, sz));
    if (cx - rBound < min.x) min.x = cx - rBound;
    if (cy - rBound < min.y) min.y = cy - rBound;
    if (cz - rBound < min.z) min.z = cz - rBound;
    if (cx + rBound > max.x) max.x = cx + rBound;
    if (cy + rBound > max.y) max.y = cy + rBound;
    if (cz + rBound > max.z) max.z = cz + rBound;

    // Rotation matrix R from unit quaternion (qx, qy, qz, qw), then M = R * diag(sx, sy, sz)
    const x = data.rotations[c4];
    const y = data.rotations[c4 + 1];
    const z = data.rotations[c4 + 2];
    const w = data.rotations[c4 + 3];

    const xx = x * x;
    const yy = y * y;
    const zz = z * z;
    const xy = x * y;
    const xz = x * z;
    const yz = y * z;
    const wx = w * x;
    const wy = w * y;
    const wz = w * z;

    const m00 = (1 - 2 * (yy + zz)) * sx;
    const m01 = 2 * (xy - wz) * sy;
    const m02 = 2 * (xz + wy) * sz;

    const m10 = 2 * (xy + wz) * sx;
    const m11 = (1 - 2 * (xx + zz)) * sy;
    const m12 = 2 * (yz - wx) * sz;

    const m20 = 2 * (xz - wy) * sx;
    const m21 = 2 * (yz + wx) * sy;
    const m22 = (1 - 2 * (xx + yy)) * sz;

    // Symmetric 3D covariance Sigma = M * M^T
    const cov00 = m00 * m00 + m01 * m01 + m02 * m02;
    const cov01 = m00 * m10 + m01 * m11 + m02 * m12;
    const cov02 = m00 * m20 + m01 * m21 + m02 * m22;
    const cov11 = m10 * m10 + m11 * m11 + m12 * m12;
    const cov12 = m10 * m20 + m11 * m21 + m12 * m22;
    const cov22 = m20 * m20 + m21 * m21 + m22 * m22;

    const rLin = srgbToLinear(data.colors[c4] / 255);
    const gLin = srgbToLinear(data.colors[c4 + 1] / 255);
    const bLin = srgbToLinear(data.colors[c4 + 2] / 255);
    const a = data.colors[c4 + 3] / 255;

    const row = Math.floor(i / SPLATS_PER_ROW);
    const col = (i - row * SPLATS_PER_ROW) * 4;
    const base = (row * TEX_WIDTH + col) * 4;

    // Texel 0: center (cx, cy, cz, 0)
    texData[base] = cx;
    texData[base + 1] = cy;
    texData[base + 2] = cz;
    texData[base + 3] = 0;

    // Texel 1: cov (c00, c01, c02, c11)
    texData[base + 4] = cov00;
    texData[base + 5] = cov01;
    texData[base + 6] = cov02;
    texData[base + 7] = cov11;

    // Texel 2: cov (c12, c22, 0, 0)
    texData[base + 8] = cov12;
    texData[base + 9] = cov22;
    texData[base + 10] = 0;
    texData[base + 11] = 0;

    // Texel 3: linear RGBA (rLin, gLin, bLin, alpha)
    texData[base + 12] = rLin;
    texData[base + 13] = gLin;
    texData[base + 14] = bLin;
    texData[base + 15] = a;
  }

  if (!Number.isFinite(min.x)) {
    min.set(0, 0, 0);
    max.set(0, 0, 0);
  }

  const dataTexture = new THREE.DataTexture(
    texData,
    TEX_WIDTH,
    texHeight,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  dataTexture.minFilter = THREE.NearestFilter;
  dataTexture.magFilter = THREE.NearestFilter;
  dataTexture.wrapS = THREE.ClampToEdgeWrapping;
  dataTexture.wrapT = THREE.ClampToEdgeWrapping;
  dataTexture.generateMipmaps = false;
  dataTexture.needsUpdate = true;

  // Optional SH band-1 DataTexture (only allocated & sampled when shDegree >= 1 -> zero overhead for SH0)
  const rawShDegree = data.shDegree ?? 0;
  const rawShDim = shDimForDegree(rawShDegree);
  const hasSh1 = Boolean(
    rawShDegree >= 1 &&
      rawShDim >= 3 &&
      data.shCoeffs &&
      data.shCoeffs.length >= count * rawShDim * 3,
  );
  const activeShDegree = hasSh1 ? rawShDegree : 0;

  let sh1Texture: THREE.DataTexture | null = null;
  if (hasSh1 && data.shCoeffs) {
    const sh1Data = new Float32Array(SH1_TEX_WIDTH * texHeight * 4);
    const shStride = rawShDim * 3;
    const coeffs = data.shCoeffs;
    for (let i = 0; i < count; i++) {
      const shBase = i * shStride;
      const row = Math.floor(i / SPLATS_PER_ROW);
      const col = (i - row * SPLATS_PER_ROW) * 3;
      const dstBase = (row * SH1_TEX_WIDTH + col) * 4;

      // Slot 0: SH1_0 (band 1, m=-1 -> -y)
      sh1Data[dstBase] = coeffs[shBase];
      sh1Data[dstBase + 1] = coeffs[shBase + 1];
      sh1Data[dstBase + 2] = coeffs[shBase + 2];
      sh1Data[dstBase + 3] = 0;

      // Slot 1: SH1_1 (band 1, m=0 -> +z)
      sh1Data[dstBase + 4] = coeffs[shBase + 3];
      sh1Data[dstBase + 5] = coeffs[shBase + 4];
      sh1Data[dstBase + 6] = coeffs[shBase + 5];
      sh1Data[dstBase + 7] = 0;

      // Slot 2: SH1_2 (band 1, m=+1 -> -x)
      sh1Data[dstBase + 8] = coeffs[shBase + 6];
      sh1Data[dstBase + 9] = coeffs[shBase + 7];
      sh1Data[dstBase + 10] = coeffs[shBase + 8];
      sh1Data[dstBase + 11] = 0;
    }

    sh1Texture = new THREE.DataTexture(
      sh1Data,
      SH1_TEX_WIDTH,
      texHeight,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    sh1Texture.minFilter = THREE.NearestFilter;
    sh1Texture.magFilter = THREE.NearestFilter;
    sh1Texture.wrapS = THREE.ClampToEdgeWrapping;
    sh1Texture.wrapT = THREE.ClampToEdgeWrapping;
    sh1Texture.generateMipmaps = false;
    sh1Texture.needsUpdate = true;
  }

  // Base instanced unit quad [-1..1]^2
  const quadPositions = new Float32Array([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1, -1, 0,
     1,  1, 0,
    -1,  1, 0,
  ]);
  const sortedIndices = new Float32Array(count);
  for (let i = 0; i < count; i++) sortedIndices[i] = i;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3));
  const indexAttr = new THREE.InstancedBufferAttribute(sortedIndices, 1);
  indexAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aSplatIndex', indexAttr);
  geometry.instanceCount = count;

  const boundingBox = new THREE.Box3(min, max);
  geometry.boundingBox = boundingBox.clone();
  geometry.boundingSphere = boundingBox.getBoundingSphere(new THREE.Sphere());

  const hasCustomFog = Boolean(opts.fogFragment);
  const uniforms: Record<string, THREE.IUniform> = {
    uSplatTex: { value: dataTexture },
    uTexSize: { value: new THREE.Vector2(TEX_WIDTH, texHeight) },
    uViewport: { value: new THREE.Vector2(1280, 720) },
    uOpacity: { value: opacity },
    uMaxPixelRadius: { value: maxPixelRadius },
    ...(sh1Texture
      ? {
          uSplatSh1Tex: { value: sh1Texture },
          uSh1TexSize: { value: new THREE.Vector2(SH1_TEX_WIDTH, texHeight) },
        }
      : {}),
    ...(opts.fogUniforms ?? {}),
  };

  const sh1VertexDecls = hasSh1
    ? /* glsl */ `
      uniform sampler2D uSplatSh1Tex;
      uniform vec2 uSh1TexSize;

      vec3 fetchSplatSh1(float splatIdx, float slot) {
        float row = floor(splatIdx / ${SPLATS_PER_ROW.toFixed(1)});
        float col = (splatIdx - row * ${SPLATS_PER_ROW.toFixed(1)}) * 3.0 + slot;
        vec2 uv = vec2((col + 0.5) / uSh1TexSize.x, (row + 0.5) / uSh1TexSize.y);
        return texture2D(uSplatSh1Tex, uv).rgb;
      }`
    : '';

  const sh1ColorEval = hasSh1
    ? /* glsl */ `
        vec3 sh1_0 = fetchSplatSh1(aSplatIndex, 0.0);
        vec3 sh1_1 = fetchSplatSh1(aSplatIndex, 1.0);
        vec3 sh1_2 = fetchSplatSh1(aSplatIndex, 2.0);
        vec3 viewW = worldPos - cameraPosition;
        vec3 localView = vec3(
          dot(modelMatrix[0].xyz, viewW),
          dot(modelMatrix[1].xyz, viewW),
          dot(modelMatrix[2].xyz, viewW)
        );
        float lvLen = length(localView);
        vec3 shDir = lvLen > 1e-6 ? (localView / lvLen) : vec3(0.0, 0.0, -1.0);
        vec3 shDelta = 0.4886025119 * (-shDir.y * sh1_0 + shDir.z * sh1_1 - shDir.x * sh1_2);
        vec3 baseSrgb = pow(max(t3.rgb, vec3(0.0)), vec3(1.0 / 2.2));
        vec3 shSrgb = max(baseSrgb + shDelta, vec3(0.0));
        vColor = vec4(pow(shSrgb, vec3(2.2)), t3.a);`
    : `vColor = t3;`;

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aSplatIndex;

      uniform sampler2D uSplatTex;
      uniform vec2 uTexSize;
      uniform vec2 uViewport;
      uniform float uMaxPixelRadius;
      ${sh1VertexDecls}

      varying vec4 vColor;
      varying vec2 vOffset;
      varying vec3 vWorldPos;

      vec4 fetchSplatTexel(float splatIdx, float slot) {
        float row = floor(splatIdx / ${SPLATS_PER_ROW.toFixed(1)});
        float col = (splatIdx - row * ${SPLATS_PER_ROW.toFixed(1)}) * 4.0 + slot;
        vec2 uv = vec2((col + 0.5) / uTexSize.x, (row + 0.5) / uTexSize.y);
        return texture2D(uSplatTex, uv);
      }

      void main() {
        vec4 t0 = fetchSplatTexel(aSplatIndex, 0.0);
        vec4 t1 = fetchSplatTexel(aSplatIndex, 1.0);
        vec4 t2 = fetchSplatTexel(aSplatIndex, 2.0);
        vec4 t3 = fetchSplatTexel(aSplatIndex, 3.0);

        vec3 center = t0.xyz;
        vec4 viewCenter = modelViewMatrix * vec4(center, 1.0);

        // Reject splats behind the camera plane
        if (viewCenter.z >= -0.04) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          vColor = vec4(0.0);
          vOffset = vec2(0.0);
          vWorldPos = vec3(0.0);
          return;
        }

        vec4 clipCenter = projectionMatrix * viewCenter;
        float clipBound = clipCenter.w * 1.35;
        if (
          abs(clipCenter.x) > clipBound ||
          abs(clipCenter.y) > clipBound ||
          clipCenter.z < -clipCenter.w ||
          clipCenter.z > clipCenter.w
        ) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          vColor = vec4(0.0);
          vOffset = vec2(0.0);
          vWorldPos = vec3(0.0);
          return;
        }

        mat3 Vrk = mat3(
          t1.x, t1.y, t1.z,
          t1.y, t1.w, t2.x,
          t1.z, t2.x, t2.y
        );

        float fx = projectionMatrix[0][0] * uViewport.x * 0.5;
        float fy = projectionMatrix[1][1] * uViewport.y * 0.5;
        bool isOrtho = projectionMatrix[3][3] > 0.5;

        vec3 j0;
        vec3 j1;
        if (isOrtho) {
          j0 = vec3(fx, 0.0, 0.0);
          j1 = vec3(0.0, fy, 0.0);
        } else {
          float z = -viewCenter.z;
          float limX = 1.3 * (uViewport.x * 0.5 / max(abs(fx), 1.0));
          float limY = 1.3 * (uViewport.y * 0.5 / max(abs(fy), 1.0));
          float tx = clamp(viewCenter.x / z, -limX, limX) * z;
          float ty = clamp(viewCenter.y / z, -limY, limY) * z;
          j0 = vec3(fx / z, 0.0, fx * tx / (z * z));
          j1 = vec3(0.0, fy / z, fy * ty / (z * z));
        }

        mat3 W = mat3(modelViewMatrix);
        vec3 s0 = vec3(dot(W[0], j0), dot(W[1], j0), dot(W[2], j0));
        vec3 s1 = vec3(dot(W[0], j1), dot(W[1], j1), dot(W[2], j1));

        float a = dot(s0, Vrk * s0) + 0.3;
        float b = dot(s0, Vrk * s1);
        float c = dot(s1, Vrk * s1) + 0.3;

        float mid = 0.5 * (a + c);
        float disc = sqrt(max(0.01, (0.5 * (a - c)) * (0.5 * (a - c)) + b * b));
        float lambda1 = mid + disc;
        float lambda2 = max(0.1, mid - disc);

        vec2 rawEig1 = (abs(b) > 1e-6 || abs(lambda1 - a) > 1e-6)
          ? vec2(b, lambda1 - a)
          : vec2(1.0, 0.0);
        vec2 eig1 = normalize(rawEig1);
        vec2 eig2 = vec2(-eig1.y, eig1.x);

        float r1 = min(uMaxPixelRadius, 2.8 * sqrt(lambda1));
        float r2 = min(uMaxPixelRadius, 2.8 * sqrt(lambda2));
        vec2 pxOffset = position.x * (eig1 * r1) + position.y * (eig2 * r2);
        vec2 ndcOffset = pxOffset * (2.0 / max(uViewport, vec2(1.0)));

        vec3 ndcCenter = clipCenter.xyz / clipCenter.w;
        gl_Position = vec4(ndcCenter.xy + ndcOffset, ndcCenter.z, 1.0);

        vec3 worldPos = (modelMatrix * vec4(center, 1.0)).xyz;
        vOffset = position.xy * 2.8;
        vWorldPos = worldPos;
        ${sh1ColorEval}
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      ${opts.fogParsFragment ?? ''}

      varying vec4 vColor;
      varying vec2 vOffset;
      varying vec3 vWorldPos;

      void main() {
        float r2 = dot(vOffset, vOffset);
        if (r2 > 7.84) discard;
        float alpha = vColor.a * exp(-0.5 * r2) * uOpacity;
        if (alpha < 0.004) discard;

        vec3 col = vColor.rgb;
        ${hasCustomFog ? opts.fogFragment : ''}

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthTest,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? 'StageblockGaussianSplat';
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.userData.__stageblockSplat = true;
  mesh.userData.stageblock = {
    role: opts.role ?? 'prop',
    allowFloat: opts.allowFloat ?? false,
    allowOverlap: opts.allowOverlap ?? true,
    excludeFromGtao: true,
    ...(opts.anchors ? { anchors: opts.anchors } : {}),
  };

  // Reusable 16-bit counting sort buffers (O(N) back-to-front per camera change)
  const BUCKETS = 65536;
  const counts = new Uint32Array(BUCKETS);
  const depths = new Float32Array(count);
  const buckets = new Uint16Array(count);

  const tmpMv = new THREE.Matrix4();
  const tmpCamDir = new THREE.Vector3();
  const tmpCamPos = new THREE.Vector3();
  const lastCamDir = new THREE.Vector3(0, 0, 0);
  const lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
  const tmpVp = new THREE.Vector4();
  let hasSortedOnce = false;
  let disposed = false;

  // Optional zero-dependency inline Blob Web Worker for off-main-thread counting sort
  const canUseWorker =
    count > 1 &&
    typeof Worker !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function';
  const wantAsyncSort =
    opts.asyncSort !== undefined
      ? Boolean(opts.asyncSort) && canUseWorker
      : canUseWorker && count >= ASYNC_SORT_DEFAULT_MIN_COUNT;

  let sortWorker: Worker | null = null;
  let workerUrl: string | null = null;
  let workerBusy = false;
  let sortGeneration = 0;
  let syncGeneration = 0;
  let spareIndexBuffer: ArrayBuffer | null = null;
  let pendingSortRow: [number, number, number, number] | null = null;

  const dispatchWorkerSort = (m20: number, m21: number, m22: number, m23: number): void => {
    if (!sortWorker || disposed) return;
    workerBusy = true;
    const generation = ++sortGeneration;
    const outBuf = spareIndexBuffer;
    spareIndexBuffer = null;
    if (outBuf) {
      sortWorker.postMessage(
        { type: 'sort', generation, m20, m21, m22, m23, outBuffer: outBuf },
        [outBuf],
      );
    } else {
      sortWorker.postMessage({ type: 'sort', generation, m20, m21, m22, m23 });
    }
  };

  if (wantAsyncSort) {
    try {
      const blob = new Blob([SPLAT_SORT_WORKER_SOURCE], { type: 'application/javascript' });
      workerUrl = URL.createObjectURL(blob);
      sortWorker = new Worker(workerUrl);
      spareIndexBuffer = new Float32Array(count).buffer;

      const posCopy = new Float32Array(data.positions);
      sortWorker.postMessage(
        { type: 'init', count, positions: posCopy.buffer },
        [posCopy.buffer],
      );

      sortWorker.onmessage = (
        ev: MessageEvent<{ type?: string; generation?: number; indices?: ArrayBuffer }>,
      ) => {
        if (disposed) return;
        const msg = ev.data;
        if (!msg || msg.type !== 'sorted' || !(msg.indices instanceof ArrayBuffer)) {
          workerBusy = false;
          return;
        }

        const gen = msg.generation ?? 0;
        if (gen < syncGeneration) {
          // A deterministic synchronous sort superseded this worker result; recycle its buffer.
          spareIndexBuffer = msg.indices;
        } else {
          const prevArr = indexAttr.array as Float32Array;
          const prevBuf =
            prevArr.buffer instanceof ArrayBuffer &&
            prevArr.byteOffset === 0 &&
            prevArr.byteLength === prevArr.buffer.byteLength
              ? prevArr.buffer
              : null;
          indexAttr.array = new Float32Array(msg.indices);
          indexAttr.needsUpdate = true;
          spareIndexBuffer = prevBuf;
        }

        if (pendingSortRow) {
          const [p20, p21, p22, p23] = pendingSortRow;
          pendingSortRow = null;
          dispatchWorkerSort(p20, p21, p22, p23);
        } else {
          workerBusy = false;
        }
      };

      sortWorker.onerror = () => {
        if (sortWorker) {
          sortWorker.terminate();
          sortWorker = null;
        }
        if (workerUrl) {
          URL.revokeObjectURL(workerUrl);
          workerUrl = null;
        }
        workerBusy = false;
        pendingSortRow = null;
        spareIndexBuffer = null;
      };
    } catch {
      if (sortWorker) {
        sortWorker.terminate();
        sortWorker = null;
      }
      if (workerUrl) {
        URL.revokeObjectURL(workerUrl);
        workerUrl = null;
      }
      spareIndexBuffer = null;
    }
  }

  const runSyncSort = (m20: number, m21: number, m22: number, m23: number): void => {
    const pos = data.positions;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const p3 = i * 3;
      const z = m20 * pos[p3] + m21 * pos[p3 + 1] + m22 * pos[p3 + 2] + m23;
      depths[i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const span = maxZ - minZ;
    const invSpan = span > 1e-6 ? 65535 / span : 0;
    counts.fill(0);

    // Back-to-front order: most negative z (farthest) -> bucket 0; largest z (nearest) -> bucket 65535
    for (let i = 0; i < count; i++) {
      const b = Math.max(0, Math.min(65535, ((depths[i] - minZ) * invSpan) | 0));
      buckets[i] = b;
      counts[b]++;
    }

    let running = 0;
    for (let b = 0; b < BUCKETS; b++) {
      const c = counts[b];
      counts[b] = running;
      running += c;
    }

    const outArr = indexAttr.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const dst = counts[buckets[i]]++;
      outArr[dst] = i;
    }

    indexAttr.needsUpdate = true;
  };

  const update = (camera: THREE.Camera, force = false): boolean => {
    if (disposed || count <= 1) return false;
    camera.updateMatrixWorld();
    mesh.updateMatrixWorld();

    camera.getWorldDirection(tmpCamDir);
    camera.getWorldPosition(tmpCamPos);

    if (
      !force &&
      hasSortedOnce &&
      tmpCamDir.dot(lastCamDir) > 0.9996 &&
      tmpCamPos.distanceToSquared(lastCamPos) < 0.0004
    ) {
      return false;
    }

    const isFirstSort = !hasSortedOnce;
    lastCamDir.copy(tmpCamDir);
    lastCamPos.copy(tmpCamPos);
    hasSortedOnce = true;

    tmpMv.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const e = tmpMv.elements;
    const m20 = e[2];
    const m21 = e[6];
    const m22 = e[10];
    const m23 = e[14];

    // Always sort synchronously when force=true (deterministic renderFrame) or on the initial frame
    if (force || isFirstSort || !sortWorker) {
      syncGeneration = ++sortGeneration;
      pendingSortRow = null;
      runSyncSort(m20, m21, m22, m23);
      return true;
    }

    if (workerBusy) {
      pendingSortRow = [m20, m21, m22, m23];
    } else {
      dispatchWorkerSort(m20, m21, m22, m23);
    }
    return true;
  };

  mesh.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getCurrentViewport(tmpVp);
    if (tmpVp.z > 0 && tmpVp.w > 0) {
      (uniforms.uViewport.value as THREE.Vector2).set(tmpVp.z, tmpVp.w);
    }
    update(camera, false);
  };

  const setOpacity = (val: number): void => {
    uniforms.uOpacity.value = Math.max(0, Math.min(1, val));
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (sortWorker) {
      sortWorker.terminate();
      sortWorker = null;
    }
    if (workerUrl) {
      URL.revokeObjectURL(workerUrl);
      workerUrl = null;
    }
    pendingSortRow = null;
    spareIndexBuffer = null;
    geometry.dispose();
    material.dispose();
    dataTexture.dispose();
    sh1Texture?.dispose();
  };

  return {
    mesh,
    material,
    geometry,
    dataTexture,
    sh1Texture,
    count,
    shDegree: activeShDegree,
    isAsyncSorting: Boolean(sortWorker),
    boundingBox,
    update,
    setOpacity,
    dispose,
  };
}

/**
 * Loads a Stageblock splat manifest (`*.manifest.json`) or raw `.spz` / `.splat` URL into a
 * single-draw-call WebGL2 Gaussian Splat handle.
 */
export async function loadSplat(
  manifestOrSplatUrl: string,
  opts: GaussianSplatOptions = {},
): Promise<GaussianSplatHandle> {
  const lower = manifestOrSplatUrl.toLowerCase();
  if (lower.endsWith('.ksplat')) {
    throw new Error(
      `Unsupported proprietary .ksplat URL "${manifestOrSplatUrl}". Re-export as .spz or .ply and run "stageblock ingest-splat" first.`,
    );
  }

  let manifest: SplatAssetManifest | undefined;
  let binaryUrl = manifestOrSplatUrl;
  let formatHint: 'spz' | 'splat' | undefined;

  if (lower.endsWith('.manifest.json') || lower.endsWith('.json')) {
    const mRes = await fetch(manifestOrSplatUrl);
    if (!mRes.ok) {
      throw new Error(`Failed to fetch splat manifest "${manifestOrSplatUrl}" (HTTP ${mRes.status}).`);
    }
    manifest = (await mRes.json()) as SplatAssetManifest;
    if (!manifest.files?.splat) {
      throw new Error(`Manifest "${manifestOrSplatUrl}" is missing files.splat.`);
    }
    binaryUrl = resolveRelativeUrl(manifestOrSplatUrl, manifest.files.splat);
    formatHint = manifest.splat?.format;
  }

  const binRes = await fetch(binaryUrl);
  if (!binRes.ok) {
    throw new Error(`Failed to fetch splat binary "${binaryUrl}" (HTTP ${binRes.status}).`);
  }
  const bytes = new Uint8Array(await binRes.arrayBuffer());
  const isSpz =
    formatHint === 'spz' ||
    binaryUrl.toLowerCase().endsWith('.spz') ||
    (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) ||
    (bytes.byteLength >= 4 &&
      bytes[0] === 0x4e &&
      bytes[1] === 0x47 &&
      bytes[2] === 0x53 &&
      bytes[3] === 0x50);

  const parsed = isSpz ? await decodeSpzBuffer(bytes) : decodeDotSplatBuffer(bytes);
  const handle = createGaussianSplat(parsed, {
    ...opts,
    name: opts.name ?? manifest?.id,
    anchors: opts.anchors ?? manifest?.anchors,
  });
  handle.manifest = manifest;
  return handle;
}
