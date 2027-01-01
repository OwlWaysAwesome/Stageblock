import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AssetManifest, IngestSplatResult, SplatOutputFormat } from './types.js';

export const SPZ_MAGIC = 0x5053474e; // "NGSP" little-endian
export const SH_C0 = 0.28209479177387814;
export const SPZ_COLOR_SCALE = 0.15;

export interface SplatCloudData {
  count: number;
  /** Interleaved XYZ world positions (`count * 3`). */
  positions: Float32Array;
  /** Interleaved linear XYZ scales (`count * 3`). */
  scales: Float32Array;
  /** Interleaved unit quaternions `[qx, qy, qz, qw]` (`count * 4`). */
  rotations: Float32Array;
  /** Interleaved sRGB color + opacity `[r, g, b, a]` in `[0..255]` (`count * 4`). */
  colors: Uint8Array;
}

export interface IngestSplatOptions {
  inputPath: string;
  outDir: string;
  name?: string;
  format?: SplatOutputFormat;
  /** Maximum number of splats retained after importance ranking (default `150000`). */
  maxSplats?: number;
  /** Minimum opacity `[0..1]` below which floater dust splats are pruned (default `0.05`). */
  minAlpha?: number;
  /** Optional target height in meters (scales positions & splat radii proportionally). */
  height?: number;
  /** Optional uniform scale multiplier (applied before `--height` if both are set). */
  scale?: number;
  /** Optional total compressed file size budget in KB; auto-steps splat count down to fit. */
  maxKb?: number;
  /** Keep original world coordinates instead of centering XZ and grounding `min.y = 0`. */
  preserveOrigin?: boolean;
  /** Rotate 180 degrees around X (flips Y & Z) for OpenCV/COLMAP Y-down scans. */
  flipY?: boolean;
}

function sanitizeSplatId(raw: string): string {
  const stem = path.basename(raw, path.extname(raw));
  const clean = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'splat';
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function isGzipped(buf: Uint8Array): boolean {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

function shDimForDegree(degree: number): number {
  if (degree === 1) return 3;
  if (degree === 2) return 8;
  if (degree === 3) return 15;
  return 0;
}

const MAX_SPZ_DECOMPRESSED_BYTES = 256 * 1024 * 1024;

/**
 * Decodes a Niantic open-standard `.spz` (v2 or v3, gzipped or raw) buffer into `SplatCloudData`.
 */
export function parseSpzBuffer(input: Uint8Array): SplatCloudData {
  const raw = isGzipped(input)
    ? new Uint8Array(zlib.gunzipSync(input, { maxOutputLength: MAX_SPZ_DECOMPRESSED_BYTES }))
    : input;
  if (raw.byteLength < 16) {
    throw new Error(`Invalid .spz buffer: truncated header (${raw.byteLength} bytes).`);
  }

  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== SPZ_MAGIC) {
    throw new Error(`Invalid .spz magic 0x${magic.toString(16)} (expected 0x${SPZ_MAGIC.toString(16)} "NGSP").`);
  }

  const version = dv.getUint32(4, true);
  if (version !== 2 && version !== 3) {
    throw new Error(`Unsupported .spz version ${version}. Stageblock supports SPZ v2 and v3.`);
  }

  const count = dv.getUint32(8, true);
  const shDegree = dv.getUint8(12);
  const fractionalBits = dv.getUint8(13);
  if (fractionalBits > 24) {
    throw new Error(`Invalid .spz fractionalBits ${fractionalBits} (expected 0..24).`);
  }
  const scaleInv = Math.pow(2, -fractionalBits);

  const rotBytesPerPoint = version === 2 ? 3 : 4;
  const shDim = shDimForDegree(shDegree);
  const expectedMin =
    16 +
    count * 9 +
    count +
    count * 3 +
    count * 3 +
    count * rotBytesPerPoint +
    count * shDim * 3;
  if (raw.byteLength < expectedMin) {
    throw new Error(
      `Truncated .spz payload: expected at least ${expectedMin} uncompressed bytes for ${count} splats, got ${raw.byteLength}.`,
    );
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
      qx /= len;
      qy /= len;
      qz /= len;
      qw /= len;
      rotations[c4] = qx;
      rotations[c4 + 1] = qy;
      rotations[c4 + 2] = qz;
      rotations[c4 + 3] = qw;
    } else {
      // SPZ v3 smallest-three 32-bit packing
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

  return { count, positions, scales, rotations, colors };
}

/**
 * Encodes `SplatCloudData` into a Niantic open-standard gzipped `.spz` v2 buffer.
 */
export function encodeSpzV2Buffer(
  cloud: SplatCloudData,
  fractionalBits = 12,
  antialiased = true,
): Buffer {
  const { count, positions, scales, rotations, colors } = cloud;
  const totalUncompressed = 16 + count * 9 + count + count * 3 + count * 3 + count * 3;
  const out = Buffer.allocUnsafe(totalUncompressed);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);

  dv.setUint32(0, SPZ_MAGIC, true);
  dv.setUint32(4, 2, true); // SPZ v2
  dv.setUint32(8, count, true);
  dv.setUint8(12, 0); // shDegree = 0 (compact DC-only web splat)
  dv.setUint8(13, fractionalBits);
  dv.setUint8(14, antialiased ? 1 : 0);
  dv.setUint8(15, 0);

  let offset = 16;
  const posScale = 1 << fractionalBits;
  const minFixed = -0x800000;
  const maxFixed = 0x7fffff;

  // 1) Positions: signed 24-bit fixed point
  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    for (let axis = 0; axis < 3; axis++) {
      const clamped = Math.max(
        minFixed,
        Math.min(maxFixed, Math.round(positions[p3 + axis] * posScale)),
      );
      const u24 = clamped & 0xffffff;
      out[offset++] = u24 & 0xff;
      out[offset++] = (u24 >>> 8) & 0xff;
      out[offset++] = (u24 >>> 16) & 0xff;
    }
  }

  // 2) Alphas: uint8 opacity
  for (let i = 0; i < count; i++) {
    out[offset++] = colors[i * 4 + 3];
  }

  // 3) Colors: quantized SH DC color
  const invColorFactor = SPZ_COLOR_SCALE / SH_C0;
  for (let i = 0; i < count; i++) {
    const c4 = i * 4;
    for (let ch = 0; ch < 3; ch++) {
      const srgb = colors[c4 + ch] / 255.0;
      const q = (srgb - 0.5) * invColorFactor + 0.5;
      out[offset++] = clampByte(q * 255.0);
    }
  }

  // 4) Scales: 8-bit log-scale `(log(s) + 10) * 16`
  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    for (let axis = 0; axis < 3; axis++) {
      const s = Math.max(1e-6, scales[p3 + axis]);
      out[offset++] = clampByte((Math.log(s) + 10.0) * 16.0);
    }
  }

  // 5) Rotations: v2 `(qx, qy, qz)` with `qw >= 0` mapped to uint8
  for (let i = 0; i < count; i++) {
    const c4 = i * 4;
    let qx = rotations[c4];
    let qy = rotations[c4 + 1];
    let qz = rotations[c4 + 2];
    let qw = rotations[c4 + 3];
    const len = Math.hypot(qx, qy, qz, qw) || 1;
    qx /= len;
    qy /= len;
    qz /= len;
    qw /= len;
    if (qw < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
    }
    out[offset++] = clampByte((qx + 1.0) * 127.5);
    out[offset++] = clampByte((qy + 1.0) * 127.5);
    out[offset++] = clampByte((qz + 1.0) * 127.5);
  }

  return zlib.gzipSync(out, { level: 9 });
}

/**
 * Decodes an antimatter15 standard 32-byte-per-splat `.splat` binary buffer.
 */
export function parseDotSplatBuffer(input: Uint8Array): SplatCloudData {
  if (input.byteLength === 0 || input.byteLength % 32 !== 0) {
    throw new Error(
      `Invalid .splat file size (${input.byteLength} bytes): expected a positive multiple of 32 bytes.`,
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

    // .splat stores [qw, qx, qy, qz] as uint8 centered at 128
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

  return { count, positions, scales, rotations, colors };
}

/**
 * Encodes `SplatCloudData` into an antimatter15 standard 32-byte-per-splat `.splat` binary buffer.
 */
export function encodeDotSplatBuffer(cloud: SplatCloudData): Buffer {
  const { count, positions, scales, rotations, colors } = cloud;
  const out = Buffer.allocUnsafe(count * 32);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);

  for (let i = 0; i < count; i++) {
    const base = i * 32;
    const p3 = i * 3;
    const c4 = i * 4;

    dv.setFloat32(base, positions[p3], true);
    dv.setFloat32(base + 4, positions[p3 + 1], true);
    dv.setFloat32(base + 8, positions[p3 + 2], true);

    dv.setFloat32(base + 12, scales[p3], true);
    dv.setFloat32(base + 16, scales[p3 + 1], true);
    dv.setFloat32(base + 20, scales[p3 + 2], true);

    out[base + 24] = colors[c4];
    out[base + 25] = colors[c4 + 1];
    out[base + 26] = colors[c4 + 2];
    out[base + 27] = colors[c4 + 3];

    let qx = rotations[c4];
    let qy = rotations[c4 + 1];
    let qz = rotations[c4 + 2];
    let qw = rotations[c4 + 3];
    const len = Math.hypot(qx, qy, qz, qw) || 1;
    qx /= len;
    qy /= len;
    qz /= len;
    qw /= len;

    out[base + 28] = clampByte(qw * 128 + 128);
    out[base + 29] = clampByte(qx * 128 + 128);
    out[base + 30] = clampByte(qy * 128 + 128);
    out[base + 31] = clampByte(qz * 128 + 128);
  }

  return out;
}

interface PlyPropSpec {
  name: string;
  type: string;
  offset: number;
  size: number;
}

function plyScalarSize(type: string): number {
  switch (type) {
    case 'char':
    case 'int8':
    case 'uchar':
    case 'uint8':
      return 1;
    case 'short':
    case 'int16':
    case 'ushort':
    case 'uint16':
      return 2;
    case 'int':
    case 'int32':
    case 'uint':
    case 'uint32':
    case 'float':
    case 'float32':
      return 4;
    case 'double':
    case 'float64':
      return 8;
    default:
      throw new Error(`Unsupported PLY property type "${type}".`);
  }
}

function readPlyScalar(dv: DataView, byteOffset: number, type: string): number {
  switch (type) {
    case 'char':
    case 'int8':
      return dv.getInt8(byteOffset);
    case 'uchar':
    case 'uint8':
      return dv.getUint8(byteOffset);
    case 'short':
    case 'int16':
      return dv.getInt16(byteOffset, true);
    case 'ushort':
    case 'uint16':
      return dv.getUint16(byteOffset, true);
    case 'int':
    case 'int32':
      return dv.getInt32(byteOffset, true);
    case 'uint':
    case 'uint32':
      return dv.getUint32(byteOffset, true);
    case 'float':
    case 'float32':
      return dv.getFloat32(byteOffset, true);
    case 'double':
    case 'float64':
      return dv.getFloat64(byteOffset, true);
    default:
      return 0;
  }
}

/**
 * Decodes a standard binary little-endian 3DGS `.ply` buffer (Inria / Postshot / Nerfstudio / Polycam / SuperSplat).
 */
export function parsePlyBuffer(input: Uint8Array): SplatCloudData {
  // Locate ASCII "end_header\n" (or "\r\n") within first 64 KB
  const headerSlice = Buffer.from(input.subarray(0, Math.min(input.byteLength, 65536))).toString('ascii');
  const endMatch = /end_header\r?\n/.exec(headerSlice);
  if (!endMatch) {
    throw new Error('Invalid .ply file: missing "end_header" marker.');
  }

  const headerText = headerSlice.slice(0, endMatch.index);
  const dataOffset = endMatch.index + endMatch[0].length;
  const lines = headerText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  if (lines[0] !== 'ply') {
    throw new Error('Invalid .ply file: missing "ply" header signature.');
  }

  let isBinaryLE = false;
  let vertexCount = 0;
  let inVertexElement = false;
  const props: PlyPropSpec[] = [];
  let stride = 0;

  for (const line of lines.slice(1)) {
    const parts = line.split(/\s+/);
    if (parts[0] === 'format') {
      if (parts[1] !== 'binary_little_endian') {
        throw new Error(
          `Unsupported .ply format "${parts[1]}". Expected binary_little_endian 3D Gaussian Splat PLY.`,
        );
      }
      isBinaryLE = true;
    } else if (parts[0] === 'element') {
      inVertexElement = parts[1] === 'vertex';
      if (inVertexElement) {
        vertexCount = Number.parseInt(parts[2] ?? '0', 10);
      }
    } else if (parts[0] === 'property' && inVertexElement) {
      if (parts[1] === 'list') {
        throw new Error('Unsupported list property inside vertex element of 3DGS .ply file.');
      }
      const type = parts[1];
      const name = parts[2];
      const size = plyScalarSize(type);
      props.push({ name, type, offset: stride, size });
      stride += size;
    }
  }

  if (!isBinaryLE || vertexCount <= 0 || stride <= 0) {
    throw new Error(`Invalid 3DGS .ply header (vertices=${vertexCount}, stride=${stride}).`);
  }

  const propByName = new Map(props.map((p) => [p.name, p]));
  const px = propByName.get('x');
  const py = propByName.get('y');
  const pz = propByName.get('z');
  if (!px || !py || !pz) {
    throw new Error('Invalid 3DGS .ply file: missing x/y/z vertex properties.');
  }

  const neededBytes = dataOffset + vertexCount * stride;
  if (input.byteLength < neededBytes) {
    throw new Error(
      `Truncated .ply payload: expected ${neededBytes} bytes for ${vertexCount} vertices, got ${input.byteLength}.`,
    );
  }

  const fDc0 = propByName.get('f_dc_0');
  const fDc1 = propByName.get('f_dc_1');
  const fDc2 = propByName.get('f_dc_2');
  const redProp = propByName.get('red');
  const greenProp = propByName.get('green');
  const blueProp = propByName.get('blue');
  const opacityProp = propByName.get('opacity');
  const alphaProp = propByName.get('alpha');
  const s0 = propByName.get('scale_0');
  const s1 = propByName.get('scale_1');
  const s2 = propByName.get('scale_2');
  const r0 = propByName.get('rot_0');
  const r1 = propByName.get('rot_1');
  const r2 = propByName.get('rot_2');
  const r3 = propByName.get('rot_3');

  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const positions = new Float32Array(vertexCount * 3);
  const scales = new Float32Array(vertexCount * 3);
  const rotations = new Float32Array(vertexCount * 4);
  const colors = new Uint8Array(vertexCount * 4);

  for (let i = 0; i < vertexCount; i++) {
    const base = dataOffset + i * stride;
    const p3 = i * 3;
    const c4 = i * 4;

    positions[p3] = readPlyScalar(dv, base + px.offset, px.type);
    positions[p3 + 1] = readPlyScalar(dv, base + py.offset, py.type);
    positions[p3 + 2] = readPlyScalar(dv, base + pz.offset, pz.type);

    if (s0 && s1 && s2) {
      scales[p3] = Math.exp(readPlyScalar(dv, base + s0.offset, s0.type));
      scales[p3 + 1] = Math.exp(readPlyScalar(dv, base + s1.offset, s1.type));
      scales[p3 + 2] = Math.exp(readPlyScalar(dv, base + s2.offset, s2.type));
    } else {
      scales[p3] = 0.02;
      scales[p3 + 1] = 0.02;
      scales[p3 + 2] = 0.02;
    }

    if (fDc0 && fDc1 && fDc2) {
      const r = clamp01(0.5 + SH_C0 * readPlyScalar(dv, base + fDc0.offset, fDc0.type));
      const g = clamp01(0.5 + SH_C0 * readPlyScalar(dv, base + fDc1.offset, fDc1.type));
      const b = clamp01(0.5 + SH_C0 * readPlyScalar(dv, base + fDc2.offset, fDc2.type));
      colors[c4] = clampByte(r * 255);
      colors[c4 + 1] = clampByte(g * 255);
      colors[c4 + 2] = clampByte(b * 255);
    } else if (redProp && greenProp && blueProp) {
      const isFloatColor = redProp.type.startsWith('float') || redProp.type.startsWith('double');
      const mul = isFloatColor ? 255 : 1;
      colors[c4] = clampByte(readPlyScalar(dv, base + redProp.offset, redProp.type) * mul);
      colors[c4 + 1] = clampByte(readPlyScalar(dv, base + greenProp.offset, greenProp.type) * mul);
      colors[c4 + 2] = clampByte(readPlyScalar(dv, base + blueProp.offset, blueProp.type) * mul);
    } else {
      colors[c4] = 180;
      colors[c4 + 1] = 180;
      colors[c4 + 2] = 180;
    }

    if (opacityProp) {
      colors[c4 + 3] = clampByte(sigmoid(readPlyScalar(dv, base + opacityProp.offset, opacityProp.type)) * 255);
    } else if (alphaProp) {
      const isFloatA = alphaProp.type.startsWith('float') || alphaProp.type.startsWith('double');
      colors[c4 + 3] = clampByte(readPlyScalar(dv, base + alphaProp.offset, alphaProp.type) * (isFloatA ? 255 : 1));
    } else {
      colors[c4 + 3] = 255;
    }

    if (r0 && r1 && r2 && r3) {
      // Standard 3DGS PLY stores rot_0..rot_3 as [w, x, y, z]
      const qw = readPlyScalar(dv, base + r0.offset, r0.type);
      const qx = readPlyScalar(dv, base + r1.offset, r1.type);
      const qy = readPlyScalar(dv, base + r2.offset, r2.type);
      const qz = readPlyScalar(dv, base + r3.offset, r3.type);
      const len = Math.hypot(qx, qy, qz, qw) || 1;
      rotations[c4] = qx / len;
      rotations[c4 + 1] = qy / len;
      rotations[c4 + 2] = qz / len;
      rotations[c4 + 3] = qw / len;
    } else {
      rotations[c4] = 0;
      rotations[c4 + 1] = 0;
      rotations[c4 + 2] = 0;
      rotations[c4 + 3] = 1;
    }
  }

  return { count: vertexCount, positions, scales, rotations, colors };
}

function subsetCloud(cloud: SplatCloudData, indices: number[]): SplatCloudData {
  const n = indices.length;
  const positions = new Float32Array(n * 3);
  const scales = new Float32Array(n * 3);
  const rotations = new Float32Array(n * 4);
  const colors = new Uint8Array(n * 4);

  for (let dst = 0; dst < n; dst++) {
    const src = indices[dst];
    const s3 = src * 3;
    const d3 = dst * 3;
    positions[d3] = cloud.positions[s3];
    positions[d3 + 1] = cloud.positions[s3 + 1];
    positions[d3 + 2] = cloud.positions[s3 + 2];

    scales[d3] = cloud.scales[s3];
    scales[d3 + 1] = cloud.scales[s3 + 1];
    scales[d3 + 2] = cloud.scales[s3 + 2];

    const s4 = src * 4;
    const d4 = dst * 4;
    rotations[d4] = cloud.rotations[s4];
    rotations[d4 + 1] = cloud.rotations[s4 + 1];
    rotations[d4 + 2] = cloud.rotations[s4 + 2];
    rotations[d4 + 3] = cloud.rotations[s4 + 3];

    colors[d4] = cloud.colors[s4];
    colors[d4 + 1] = cloud.colors[s4 + 1];
    colors[d4 + 2] = cloud.colors[s4 + 2];
    colors[d4 + 3] = cloud.colors[s4 + 3];
  }

  return { count: n, positions, scales, rotations, colors };
}

function computeCloudBounds(cloud: SplatCloudData): {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
} {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < cloud.count; i++) {
    const p3 = i * 3;
    const x = cloud.positions[p3];
    const y = cloud.positions[p3 + 1];
    const z = cloud.positions[p3 + 2];
    const r = Math.min(2.0, Math.max(cloud.scales[p3], cloud.scales[p3 + 1], cloud.scales[p3 + 2]));
    if (x - r < minX) minX = x - r;
    if (y - r < minY) minY = y - r;
    if (z - r < minZ) minZ = z - r;
    if (x + r > maxX) maxX = x + r;
    if (y + r > maxY) maxY = y + r;
    if (z + r > maxZ) maxZ = z + r;
  }

  if (!Number.isFinite(minX)) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [Math.max(0, maxX - minX), Math.max(0, maxY - minY), Math.max(0, maxZ - minZ)],
  };
}

/**
 * Ingests a `.ply`, `.splat`, or `.spz` Gaussian Splat scan, prunes low-opacity floaters,
 * ranks and caps splats to fit count & KB budgets, normalizes orientation/bounds, encodes
 * to compact open-standard `.spz` (or `.splat`), and emits a Stageblock `AssetManifest`.
 */
export async function ingestSplat(options: IngestSplatOptions): Promise<IngestSplatResult> {
  const inputPath = path.resolve(options.inputPath);
  const outDir = path.resolve(options.outDir);
  const ext = path.extname(inputPath).toLowerCase();
  const id = options.name ? sanitizeSplatId(options.name) : sanitizeSplatId(inputPath);
  const format: SplatOutputFormat = options.format ?? 'spz';
  const maxSplats = Math.max(1, Math.round(options.maxSplats ?? 150000));
  const minAlpha = Math.max(0, Math.min(0.99, options.minAlpha ?? 0.05));
  const maxKb =
    options.maxKb !== undefined && Number.isFinite(options.maxKb) && options.maxKb > 0
      ? options.maxKb
      : undefined;

  if (ext === '.ksplat') {
    throw new Error(
      `Unsupported proprietary .ksplat input "${inputPath}". Export your scan as .spz, .ply, or .splat so Stageblock can compile a zero-dependency web .spz asset.`,
    );
  }

  const rawBuf = await fs.readFile(inputPath);
  const beforeBytes = rawBuf.byteLength;

  let parsed: SplatCloudData;
  if (ext === '.spz') {
    parsed = parseSpzBuffer(rawBuf);
  } else if (ext === '.splat') {
    parsed = parseDotSplatBuffer(rawBuf);
  } else if (ext === '.ply') {
    parsed = parsePlyBuffer(rawBuf);
  } else {
    throw new Error(
      `Unsupported splat file extension "${ext || '(none)'}". Supported inputs: .ply, .splat, .spz.`,
    );
  }

  const beforeSplats = parsed.count;
  const minAlphaByte = Math.round(minAlpha * 255);
  const surviving: number[] = [];

  for (let i = 0; i < parsed.count; i++) {
    const p3 = i * 3;
    const x = parsed.positions[p3];
    const y = parsed.positions[p3 + 1];
    const z = parsed.positions[p3 + 2];
    const sx = parsed.scales[p3];
    const sy = parsed.scales[p3 + 1];
    const sz = parsed.scales[p3 + 2];
    const a = parsed.colors[i * 4 + 3];
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z) ||
      !Number.isFinite(sx) ||
      !Number.isFinite(sy) ||
      !Number.isFinite(sz) ||
      sx <= 0 ||
      sy <= 0 ||
      sz <= 0
    ) {
      continue;
    }
    if (a < minAlphaByte) continue;
    surviving.push(i);
  }

  if (surviving.length === 0) {
    throw new Error(
      `No valid splats survived pruning (before=${beforeSplats}, minAlpha=${minAlpha}). Try lowering --min-alpha.`,
    );
  }

  const prunedAlpha = beforeSplats - surviving.length;
  let cloud = subsetCloud(parsed, surviving);

  // Optional 180-deg X rotation for OpenCV/COLMAP Y-down scans: (x, -y, -z) & q' = q_x180 * q = (w, -z, y, -x)
  if (options.flipY) {
    for (let i = 0; i < cloud.count; i++) {
      const p3 = i * 3;
      cloud.positions[p3 + 1] = -cloud.positions[p3 + 1];
      cloud.positions[p3 + 2] = -cloud.positions[p3 + 2];

      const c4 = i * 4;
      const qx = cloud.rotations[c4];
      const qy = cloud.rotations[c4 + 1];
      const qz = cloud.rotations[c4 + 2];
      const qw = cloud.rotations[c4 + 3];
      // q_rotX180 = (1, 0, 0, 0) in [x, y, z, w]: product = (qw, -qz, qy, -qx)
      cloud.rotations[c4] = qw;
      cloud.rotations[c4 + 1] = -qz;
      cloud.rotations[c4 + 2] = qy;
      cloud.rotations[c4 + 3] = -qx;
    }
  }

  // Uniform scale multiplier & optional --height normalization
  let totalScale = options.scale ?? 1.0;
  if (options.height !== undefined && options.height > 0) {
    const rawBounds = computeCloudBounds(cloud);
    const currentH = rawBounds.size[1] * totalScale;
    if (currentH > 1e-5) {
      totalScale *= options.height / currentH;
    }
  }

  if (Math.abs(totalScale - 1.0) > 1e-6) {
    for (let i = 0; i < cloud.count * 3; i++) {
      cloud.positions[i] *= totalScale;
      cloud.scales[i] *= totalScale;
    }
  }

  // Center XZ and ground min.y = 0 unless --preserve-origin
  if (!options.preserveOrigin) {
    const b = computeCloudBounds(cloud);
    const cx = (b.min[0] + b.max[0]) * 0.5;
    const minY = b.min[1];
    const cz = (b.min[2] + b.max[2]) * 0.5;
    for (let i = 0; i < cloud.count; i++) {
      const p3 = i * 3;
      cloud.positions[p3] -= cx;
      cloud.positions[p3 + 1] -= minY;
      cloud.positions[p3 + 2] -= cz;
    }
  }

  // Rank by perceptual contribution: opacity * cbrt(volume) (clamped scale so outlier sky blobs don't hijack ranking)
  const rankedOrder = Array.from({ length: cloud.count }, (_, idx) => idx);
  const scores = new Float32Array(cloud.count);
  for (let i = 0; i < cloud.count; i++) {
    const p3 = i * 3;
    const alpha = cloud.colors[i * 4 + 3] / 255;
    const meanR = Math.min(
      1.5,
      Math.cbrt(Math.max(1e-12, cloud.scales[p3] * cloud.scales[p3 + 1] * cloud.scales[p3 + 2])),
    );
    scores[i] = alpha * meanR;
  }
  rankedOrder.sort((a, b) => scores[b] - scores[a]);

  const warnings: string[] = [];
  let targetCount = Math.min(cloud.count, maxSplats);
  let activeCloud = targetCount < cloud.count ? subsetCloud(cloud, rankedOrder.slice(0, targetCount)) : cloud;

  const encodeCurrent = (c: SplatCloudData): Buffer =>
    format === 'spz' ? encodeSpzV2Buffer(c, 12, true) : encodeDotSplatBuffer(c);

  let encoded = encodeCurrent(activeCloud);
  const maxBytes = maxKb !== undefined ? Math.round(maxKb * 1024) : Infinity;

  if (maxKb !== undefined && encoded.byteLength > maxBytes) {
    for (let iter = 0; iter < 6 && encoded.byteLength > maxBytes && targetCount > 64; iter++) {
      const ratio = (maxBytes * 0.94) / encoded.byteLength;
      const nextCount = Math.max(64, Math.min(targetCount - 1, Math.floor(targetCount * ratio)));
      targetCount = nextCount;
      activeCloud = subsetCloud(cloud, rankedOrder.slice(0, targetCount));
      encoded = encodeCurrent(activeCloud);
    }
    if (encoded.byteLength > maxBytes) {
      warnings.push(
        `Compressed splat payload (${(encoded.byteLength / 1024).toFixed(1)} KB) still exceeded --max-kb ${maxKb} at ${activeCloud.count} splats.`,
      );
    }
  }

  const prunedBudget = cloud.count - activeCloud.count;
  const finalBounds = computeCloudBounds(activeCloud);
  const minR: [number, number, number] = [
    round3(finalBounds.min[0]),
    round3(finalBounds.min[1]),
    round3(finalBounds.min[2]),
  ];
  const maxR: [number, number, number] = [
    round3(finalBounds.max[0]),
    round3(finalBounds.max[1]),
    round3(finalBounds.max[2]),
  ];
  const sizeR: [number, number, number] = [
    round3(finalBounds.size[0]),
    round3(finalBounds.size[1]),
    round3(finalBounds.size[2]),
  ];
  const midX = round3((finalBounds.min[0] + finalBounds.max[0]) * 0.5);
  const midY = round3((finalBounds.min[1] + finalBounds.max[1]) * 0.5);
  const midZ = round3((finalBounds.min[2] + finalBounds.max[2]) * 0.5);

  await fs.mkdir(outDir, { recursive: true });
  const outFilename = `${id}.${format}`;
  const outputPath = path.join(outDir, outFilename);
  await fs.writeFile(outputPath, encoded);

  const manifest: AssetManifest = {
    id,
    source: 'local',
    type: 'splat',
    license: 'custom',
    files: {
      splat: outFilename,
    },
    metrics: {
      totalBytes: encoded.byteLength,
      splats: activeCloud.count,
    },
    splat: {
      format,
      count: activeCloud.count,
      shDegree: 0,
      antialiased: true,
    },
    bounds: {
      size: sizeR,
      min: minR,
      max: maxR,
    },
    anchors: {
      bottomCenter: [midX, minR[1], midZ],
      topCenter: [midX, maxR[1], midZ],
      front: [midX, midY, maxR[2]],
      back: [midX, midY, minR[2]],
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  const manifestPath = path.join(outDir, `${id}.manifest.json`);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    status: 'OK',
    inputPath,
    outputPath,
    manifestPath,
    manifest,
    format,
    before: {
      totalBytes: beforeBytes,
      splats: beforeSplats,
    },
    after: {
      totalBytes: encoded.byteLength,
      splats: activeCloud.count,
    },
    prunedAlpha,
    prunedBudget,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
