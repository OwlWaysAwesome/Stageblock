import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Document,
  Logger,
  NodeIO,
} from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, meshopt, prune } from '@gltf-transform/functions';
import { read as readKtx2 } from 'ktx-parse';
import { encodeToKTX2 } from 'ktx2-encoder';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import type {
  AssetKtx2Info,
  AssetManifest,
  CompressKtx2Result,
  Ktx2Codec,
  Ktx2Supercompression,
  QualityProfile,
} from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PKG_ROOT = path.resolve(__dirname, '..');

export const V25_MAX_SOURCE_TEXELS = 12_000_000;
export const MAX_KTX2_DIMENSION = 2048;

const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export interface QualityProfileConfig {
  profile: QualityProfile;
  budgetMB: number;
  budgetBytes: number;
  maxTris: number;
  maxTex: number;
  maxKtx2Tex: number;
  pbrSize: number;
  cardSize: number;
  ktx2Codec: Ktx2Codec;
  ktx2Quality: number;
  rdoQualityLevel: number;
  maxSplats: number;
}

export const QUALITY_PROFILE_CONFIG: Record<QualityProfile, QualityProfileConfig> = {
  web: {
    profile: 'web',
    budgetMB: 4,
    budgetBytes: 4 * 1024 * 1024,
    maxTris: 12000,
    maxTex: 1024,
    maxKtx2Tex: 1024,
    pbrSize: 1024,
    cardSize: 512,
    ktx2Codec: 'etc1s',
    ktx2Quality: 128,
    rdoQualityLevel: 2.0,
    maxSplats: 100000,
  },
  showcase: {
    profile: 'showcase',
    budgetMB: 20,
    budgetBytes: 20 * 1024 * 1024,
    maxTris: 35000,
    maxTex: 2048,
    maxKtx2Tex: 2048,
    pbrSize: 2048,
    cardSize: 1024,
    ktx2Codec: 'uastc',
    ktx2Quality: 192,
    rdoQualityLevel: 1.0,
    maxSplats: 200000,
  },
  cinema: {
    profile: 'cinema',
    budgetMB: 60,
    budgetBytes: 60 * 1024 * 1024,
    maxTris: 100000,
    maxTex: 4096,
    maxKtx2Tex: 2048,
    pbrSize: 2048,
    cardSize: 1024,
    ktx2Codec: 'uastc',
    ktx2Quality: 255,
    rdoQualityLevel: 0.5,
    maxSplats: 400000,
  },
};

export function getProfileConfig(profile: QualityProfile = 'web'): QualityProfileConfig {
  return QUALITY_PROFILE_CONFIG[profile];
}

let encodeMutexTail: Promise<void> = Promise.resolve();

/**
 * Serializes all Basis Universal WASM invocations and suppresses `console.log`
 * strictly during `encodeToKTX2` so `--json` CLI output stays pure JSON.
 */
export async function withKtx2Mutex<T>(fn: () => Promise<T>): Promise<T> {
  const prev = encodeMutexTail;
  let release!: () => void;
  encodeMutexTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;

  const origLog = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = origLog;
    release();
  }
}

export interface Ktx2EncodeOptions {
  codec?: Ktx2Codec;
  qualityLevel?: number;
  compressionLevel?: number;
  rdoQualityLevel?: number;
  enableRdo?: boolean;
  needSupercompression?: boolean;
  uastcLDRQualityLevel?: number;
  mipmaps?: boolean;
  isYFlip?: boolean;
  isNormalMap?: boolean;
  isSrgb?: boolean;
  maxDim?: number;
}

export interface Ktx2EncodeOutput {
  bytes: Uint8Array;
  width: number;
  height: number;
  levelCount: number;
  codec: Ktx2Codec;
  supercompression: Ktx2Supercompression;
  mipmaps: boolean;
}

function computeTargetDims(
  srcWidth: number,
  srcHeight: number,
  maxDim: number,
): { width: number; height: number; needsResize: boolean } {
  const capDim = Math.min(Math.max(1, Math.round(maxDim)), MAX_KTX2_DIMENSION);
  let width = Math.max(1, srcWidth);
  let height = Math.max(1, srcHeight);

  if (width > capDim || height > capDim) {
    const scale = capDim / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  if (width * height > V25_MAX_SOURCE_TEXELS) {
    const texelScale = Math.sqrt(V25_MAX_SOURCE_TEXELS / (width * height));
    width = Math.max(1, Math.floor(width * texelScale));
    height = Math.max(1, Math.floor(height * texelScale));
  }

  return {
    width,
    height,
    needsResize: width !== srcWidth || height !== srcHeight,
  };
}

function resolveSupercompression(
  codec: Ktx2Codec,
  needSupercompression: boolean,
): Ktx2Supercompression {
  if (codec === 'etc1s') return 'basislz';
  return needSupercompression ? 'zstd' : 'none';
}

async function encodeDecodedRgbaToKtx2(
  rgba: Uint8Array,
  width: number,
  height: number,
  opts: Ktx2EncodeOptions,
): Promise<Ktx2EncodeOutput> {
  if (width * height > V25_MAX_SOURCE_TEXELS) {
    throw new Error(
      `Source image (${width}x${height} = ${width * height} texels) exceeds Basis v2.5 ceiling (${V25_MAX_SOURCE_TEXELS}).`,
    );
  }

  const codec: Ktx2Codec = opts.codec ?? 'uastc';
  const isUASTC = codec === 'uastc';
  const mipmaps = opts.mipmaps ?? true;
  const isNormalMap = opts.isNormalMap ?? false;
  const isSrgb = isNormalMap ? false : (opts.isSrgb ?? true);
  const needSupercompression = isUASTC ? (opts.needSupercompression ?? true) : false;
  const rdoQualityLevel = opts.rdoQualityLevel ?? 1.0;
  const enableRdo = isUASTC ? (opts.enableRdo ?? rdoQualityLevel > 0) : false;

  const ktx2Bytes = await withKtx2Mutex(() =>
    encodeToKTX2(rgba, {
      isKTX2File: true,
      isUASTC,
      needSupercompression,
      enableRDO: enableRdo,
      rdoQualityLevel,
      uastcLDRQualityLevel: opts.uastcLDRQualityLevel ?? 1,
      qualityLevel: opts.qualityLevel ?? 128,
      compressionLevel: opts.compressionLevel ?? 2,
      generateMipmap: mipmaps,
      isYFlip: opts.isYFlip ?? false,
      isNormalMap,
      isPerceptual: isSrgb,
      isSetKTX2SRGBTransferFunc: isSrgb,
      imageDecoder: async () => ({
        width,
        height,
        data: rgba,
      }),
    }),
  );

  const container = readKtx2(ktx2Bytes);
  return {
    bytes: ktx2Bytes,
    width: container.pixelWidth,
    height: container.pixelHeight,
    levelCount: container.levelCount,
    codec,
    supercompression: resolveSupercompression(codec, needSupercompression),
    mipmaps,
  };
}

/**
 * Decodes an encoded image buffer (PNG/JPEG/WebP/TIFF) via `sharp`, enforces
 * `maxDim <= 2048` and `<= 12,000,000` texels, and encodes to KTX2 offline.
 */
export async function encodeBufferToKtx2(
  imageBuffer: Uint8Array,
  opts: Ktx2EncodeOptions = {},
): Promise<Ktx2EncodeOutput> {
  const inputBuf = Buffer.from(imageBuffer);
  const meta = await sharp(inputBuf).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (srcW <= 0 || srcH <= 0) {
    throw new Error('Unable to decode image dimensions for KTX2 compression.');
  }

  const target = computeTargetDims(srcW, srcH, opts.maxDim ?? MAX_KTX2_DIMENSION);
  let pipeline = sharp(inputBuf);
  if (target.needsResize) {
    pipeline = pipeline.resize(target.width, target.height, {
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  const { data, info } = await pipeline
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return encodeDecodedRgbaToKtx2(rgba, info.width, info.height, opts);
}

/**
 * Encodes a raw RGB (3-channel) or RGBA (4-channel) pixel buffer to KTX2,
 * downscaling via `sharp` if dimensions exceed `maxDim <= 2048` or `12 Mpix`.
 */
export async function encodeRawToKtx2(
  rawBuffer: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4,
  opts: Ktx2EncodeOptions = {},
): Promise<Ktx2EncodeOutput> {
  const target = computeTargetDims(width, height, opts.maxDim ?? MAX_KTX2_DIMENSION);

  let finalW = width;
  let finalH = height;
  let rgba: Uint8Array;

  if (target.needsResize) {
    const { data, info } = await sharp(Buffer.from(rawBuffer), {
      raw: { width, height, channels },
    })
      .resize(target.width, target.height, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    finalW = info.width;
    finalH = info.height;
    rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } else if (channels === 4) {
    rgba = new Uint8Array(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);
  } else {
    const total = width * height;
    rgba = new Uint8Array(total * 4);
    for (let i = 0; i < total; i++) {
      const s = i * 3;
      const d = i * 4;
      rgba[d] = rawBuffer[s];
      rgba[d + 1] = rawBuffer[s + 1];
      rgba[d + 2] = rawBuffer[s + 2];
      rgba[d + 3] = 255;
    }
  }

  return encodeDecodedRgbaToKtx2(rgba, finalW, finalH, opts);
}

export interface GlbKtx2Options {
  codec?: Ktx2Codec;
  qualityLevel?: number;
  rdoQualityLevel?: number;
  mipmaps?: boolean;
  maxTex?: number;
}

export interface GlbKtx2Result {
  encodedCount: number;
  codec: Ktx2Codec;
  supercompression: Ktx2Supercompression;
  mipmaps: boolean;
}

/**
 * Sequentially encodes all embedded non-KTX2 textures in a glTF `Document` to
 * `image/ktx2` using graph edge slot semantics (`isYFlip: false`), propagating
 * any encoding errors and registering `KHR_texture_basisu` as required.
 */
export async function encodeGlbTexturesToKtx2(
  doc: Document,
  opts: GlbKtx2Options = {},
): Promise<GlbKtx2Result> {
  const codec: Ktx2Codec = opts.codec ?? 'uastc';
  const mipmaps = opts.mipmaps ?? true;
  const maxDim = Math.min(opts.maxTex ?? MAX_KTX2_DIMENSION, MAX_KTX2_DIMENSION);
  const needSupercompression = codec === 'uastc';
  const supercompression = resolveSupercompression(codec, needSupercompression);

  const root = doc.getRoot();
  const textures = root.listTextures();
  let encodedCount = 0;
  let hasAnyKtx2 = false;

  for (const texture of textures) {
    const mime = texture.getMimeType();
    if (mime === 'image/ktx2') {
      hasAnyKtx2 = true;
      continue;
    }

    const image = texture.getImage();
    if (!image || image.byteLength === 0) {
      continue;
    }

    const slots = texture
      .getGraph()
      .listParentEdges(texture)
      .filter((edge) => edge.getParent() !== root)
      .map((edge) => edge.getName());

    const isNormalMap = slots.some(
      (s) => s === 'normalTexture' || s.toLowerCase().includes('normal'),
    );
    const isLinearData =
      isNormalMap ||
      slots.some(
        (s) =>
          s === 'metallicRoughnessTexture' ||
          s === 'occlusionTexture' ||
          s.toLowerCase().includes('roughness') ||
          s.toLowerCase().includes('metal') ||
          s.toLowerCase().includes('occlusion'),
      );
    const isColor = slots.some(
      (s) =>
        s === 'baseColorTexture' ||
        s === 'emissiveTexture' ||
        s.toLowerCase().includes('basecolor') ||
        s.toLowerCase().includes('emissive'),
    );
    const isSrgb = !isNormalMap && (isColor || !isLinearData);

    const encoded = await encodeBufferToKtx2(image, {
      codec,
      qualityLevel: opts.qualityLevel,
      rdoQualityLevel: opts.rdoQualityLevel,
      needSupercompression,
      mipmaps,
      maxDim,
      isYFlip: false,
      isNormalMap,
      isSrgb,
    });

    texture.setImage(encoded.bytes);
    texture.setMimeType('image/ktx2');
    encodedCount++;
    hasAnyKtx2 = true;
  }

  if (hasAnyKtx2) {
    doc.createExtension(KHRTextureBasisu).setRequired(true);
  }

  return {
    encodedCount,
    codec,
    supercompression,
    mipmaps,
  };
}

export interface Ktx2ValidationResult {
  valid: boolean;
  filePath: string;
  byteLength: number;
  width: number;
  height: number;
  levelCount: number;
  supercompressionScheme: number;
  vkFormat: number;
  error?: string;
}

/**
 * Validates a `.ktx2` file on disk using `ktx-parse` `read()` to confirm
 * KTX2 magic header, positive dimensions, and intact mip levels.
 */
export async function validateKtx2File(filePath: string): Promise<Ktx2ValidationResult> {
  const resolved = path.resolve(filePath);
  const buf = await fs.readFile(resolved);
  const byteLength = buf.byteLength;

  if (byteLength < 80) {
    return {
      valid: false,
      filePath: resolved,
      byteLength,
      width: 0,
      height: 0,
      levelCount: 0,
      supercompressionScheme: 0,
      vkFormat: 0,
      error: `KTX2 file too small (${byteLength} bytes < 80 byte header).`,
    };
  }

  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    if (buf[i] !== KTX2_MAGIC[i]) {
      return {
        valid: false,
        filePath: resolved,
        byteLength,
        width: 0,
        height: 0,
        levelCount: 0,
        supercompressionScheme: 0,
        vkFormat: 0,
        error: 'Invalid KTX2 magic header.',
      };
    }
  }

  try {
    const container = readKtx2(buf);
    if (container.pixelWidth <= 0 || container.pixelHeight <= 0) {
      return {
        valid: false,
        filePath: resolved,
        byteLength,
        width: container.pixelWidth,
        height: container.pixelHeight,
        levelCount: container.levelCount,
        supercompressionScheme: container.supercompressionScheme,
        vkFormat: container.vkFormat,
        error: `Invalid KTX2 dimensions: ${container.pixelWidth}x${container.pixelHeight}.`,
      };
    }
    const expectedLevels = Math.max(1, container.levelCount);
    if (container.levels.length < expectedLevels || container.levels.length === 0) {
      return {
        valid: false,
        filePath: resolved,
        byteLength,
        width: container.pixelWidth,
        height: container.pixelHeight,
        levelCount: container.levelCount,
        supercompressionScheme: container.supercompressionScheme,
        vkFormat: container.vkFormat,
        error: `KTX2 mip level count mismatch: header=${container.levelCount}, parsed=${container.levels.length}.`,
      };
    }
    for (let i = 0; i < container.levels.length; i++) {
      if (!container.levels[i].levelData || container.levels[i].levelData.byteLength === 0) {
        return {
          valid: false,
          filePath: resolved,
          byteLength,
          width: container.pixelWidth,
          height: container.pixelHeight,
          levelCount: container.levelCount,
          supercompressionScheme: container.supercompressionScheme,
          vkFormat: container.vkFormat,
          error: `KTX2 mip level ${i} is empty.`,
        };
      }
    }

    return {
      valid: true,
      filePath: resolved,
      byteLength,
      width: container.pixelWidth,
      height: container.pixelHeight,
      levelCount: container.levelCount,
      supercompressionScheme: container.supercompressionScheme,
      vkFormat: container.vkFormat,
    };
  } catch (err) {
    return {
      valid: false,
      filePath: resolved,
      byteLength,
      width: 0,
      height: 0,
      levelCount: 0,
      supercompressionScheme: 0,
      vkFormat: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies `basis_transcoder.js` and `basis_transcoder.wasm` into `outPublicBasisDir`
 * from `projectDir/node_modules/three`, `CLI_PKG_ROOT/vendor/basis`, or monorepo fallbacks.
 */
export async function ensureBasisTranscoder(
  outPublicBasisDir: string,
  projectDir?: string,
): Promise<{ copied: boolean; dir: string; sourceDir?: string }> {
  const requiredFiles = ['basis_transcoder.js', 'basis_transcoder.wasm'];
  const candidates: string[] = [];

  if (projectDir) {
    candidates.push(
      path.join(projectDir, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis'),
    );
  }
  candidates.push(
    path.join(CLI_PKG_ROOT, 'vendor', 'basis'),
    path.join(CLI_PKG_ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis'),
    path.join(CLI_PKG_ROOT, '..', '..', 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis'),
    path.join(
      CLI_PKG_ROOT,
      '..',
      '..',
      'packages',
      'layout',
      'node_modules',
      'three',
      'examples',
      'jsm',
      'libs',
      'basis',
    ),
    path.join(
      CLI_PKG_ROOT,
      '..',
      '..',
      'starter',
      'node_modules',
      'three',
      'examples',
      'jsm',
      'libs',
      'basis',
    ),
  );

  let srcDir: string | undefined;
  for (const candidate of candidates) {
    const hasAll = (
      await Promise.all(requiredFiles.map((f) => exists(path.join(candidate, f))))
    ).every(Boolean);
    if (hasAll) {
      srcDir = candidate;
      break;
    }
  }

  if (!srcDir) {
    return { copied: false, dir: outPublicBasisDir };
  }

  await fs.mkdir(outPublicBasisDir, { recursive: true });
  for (const file of requiredFiles) {
    const srcFile = path.join(srcDir, file);
    const destFile = path.join(outPublicBasisDir, file);
    await fs.copyFile(srcFile, destFile);
  }

  return { copied: true, dir: outPublicBasisDir, sourceDir: srcDir };
}

/**
 * If `outDir` sits inside a Stageblock project (`public/` or `stageblock.json` ancestor),
 * ensures `public/basis/basis_transcoder.{js,wasm}` are present alongside it.
 */
export async function maybeEnsureBasisTranscoderForOutDir(outDir: string): Promise<void> {
  const resolved = path.resolve(outDir);
  let cur = resolved;
  for (let i = 0; i < 8; i++) {
    if (path.basename(cur) === 'public') {
      const parentProject = path.dirname(cur);
      await ensureBasisTranscoder(path.join(cur, 'basis'), parentProject);
      return;
    }
    if (await exists(path.join(cur, 'stageblock.json'))) {
      await ensureBasisTranscoder(path.join(cur, 'public', 'basis'), cur);
      return;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

export async function convertToKtx2File(
  input: string | Buffer,
  outputPath: string,
  maxPx: number,
  opts: Ktx2EncodeOptions = {},
): Promise<number> {
  const buf = typeof input === 'string' ? await fs.readFile(input) : input;
  const encoded = await encodeBufferToKtx2(buf, {
    ...opts,
    maxDim: Math.min(maxPx, MAX_KTX2_DIMENSION),
    isYFlip: opts.isYFlip ?? true,
  });
  await fs.writeFile(outputPath, encoded.bytes);
  return encoded.bytes.byteLength;
}

export async function convertNormalDxToGlKtx2File(
  input: Buffer,
  outputPath: string,
  maxPx: number,
  opts: Ktx2EncodeOptions = {},
): Promise<number> {
  const capDim = Math.min(maxPx, MAX_KTX2_DIMENSION);
  const { data, info } = await sharp(input)
    .resize(capDim, capDim, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const rgb = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const channels = info.channels;
  if (channels >= 3) {
    for (let i = 0; i < rgb.length; i += channels) {
      rgb[i + 1] = 255 - rgb[i + 1];
    }
  }

  const encoded = await encodeRawToKtx2(
    rgb,
    info.width,
    info.height,
    3,
    {
      ...opts,
      maxDim: capDim,
      isNormalMap: true,
      isSrgb: false,
      isYFlip: opts.isYFlip ?? true,
    },
  );
  await fs.writeFile(outputPath, encoded.bytes);
  return encoded.bytes.byteLength;
}

export async function packArmToKtx2File(
  aoInput: string | Buffer | null,
  roughInput: string | Buffer | null,
  metalInput: string | Buffer | null,
  outputPath: string,
  maxPx: number,
  opts: Ktx2EncodeOptions = {},
): Promise<number> {
  const refInput = roughInput ?? aoInput ?? metalInput;
  if (!refInput) throw new Error('No ARM fallback source textures available');

  const capDim = Math.min(maxPx, MAX_KTX2_DIMENSION);
  const meta = await sharp(refInput).metadata();
  const srcW = meta.width ?? capDim;
  const srcH = meta.height ?? capDim;
  const target = computeTargetDims(srcW, srcH, capDim);
  const width = target.width;
  const height = target.height;
  const pixelCount = width * height;

  const extractGray = async (
    input: string | Buffer | null,
    defaultVal: number,
  ): Promise<Uint8Array> => {
    if (!input) {
      return new Uint8Array(pixelCount).fill(defaultVal);
    }
    const buf = await sharp(input)
      .resize(width, height, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer();
    return new Uint8Array(buf.buffer, buf.byteOffset, pixelCount);
  };

  const [ao, rough, metal] = await Promise.all([
    extractGray(aoInput, 255),
    extractGray(roughInput, 200),
    extractGray(metalInput, 0),
  ]);

  const rgba = new Uint8Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    rgba[o] = ao[i];
    rgba[o + 1] = rough[i];
    rgba[o + 2] = metal[i];
    rgba[o + 3] = 255;
  }

  const encoded = await encodeRawToKtx2(rgba, width, height, 4, {
    ...opts,
    maxDim: capDim,
    isNormalMap: false,
    isSrgb: false,
    isYFlip: opts.isYFlip ?? true,
  });
  await fs.writeFile(outputPath, encoded.bytes);
  return encoded.bytes.byteLength;
}

export interface CompressKtx2Options {
  inputPath: string;
  outDir?: string;
  name?: string;
  profile?: QualityProfile;
  codec?: Ktx2Codec;
  size?: number;
  normal?: boolean;
  linear?: boolean;
  flipY?: boolean;
  mipmaps?: boolean;
  maxKb?: number;
}

function sanitizeStem(raw: string): string {
  return (
    path
      .basename(raw, path.extname(raw))
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'asset'
  );
}

let ktx2IoMeshoptReady: Promise<void> | null = null;
async function createKtx2GlbIO(): Promise<NodeIO> {
  if (!ktx2IoMeshoptReady) {
    ktx2IoMeshoptReady = Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]).then(
      () => undefined,
    );
  }
  await ktx2IoMeshoptReady;
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.SILENT))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
}

/**
 * Compresses an image (`.png`/`.jpg`/`.webp`/`.tif`) to standalone `.ktx2`
 * (default `isYFlip: true`) or re-compresses embedded textures in a `.glb`/`.gltf`
 * to `KHR_texture_basisu` `.ktx2` (`isYFlip: false`), enforcing `--profile` / `--max-kb`.
 */
export async function compressKtx2(options: CompressKtx2Options): Promise<CompressKtx2Result> {
  const inputPath = path.resolve(options.inputPath);
  const outDir = path.resolve(options.outDir ?? path.dirname(inputPath));
  const profile: QualityProfile = options.profile ?? 'web';
  const profileCfg = QUALITY_PROFILE_CONFIG[profile];
  const requestedCodec: Ktx2Codec = options.codec ?? profileCfg.ktx2Codec;
  const mipmaps = options.mipmaps ?? true;
  const id = sanitizeStem(options.name ?? inputPath);
  const ext = path.extname(inputPath).toLowerCase();

  const maxKbBytes =
    options.maxKb !== undefined && Number.isFinite(options.maxKb) && options.maxKb > 0
      ? Math.round(options.maxKb * 1024)
      : Infinity;
  const maxBytes = Math.min(maxKbBytes, profileCfg.budgetBytes);

  await fs.mkdir(outDir, { recursive: true });
  const inputStat = await fs.stat(inputPath);
  const beforeBytes = inputStat.size;
  const warnings: string[] = [];

  if (ext === '.glb' || ext === '.gltf') {
    const io = await createKtx2GlbIO();
    const startMaxTex = Math.min(
      options.size ?? profileCfg.maxKtx2Tex,
      MAX_KTX2_DIMENSION,
    );

    interface GlbTier {
      codec: Ktx2Codec;
      maxTex: number;
      qualityLevel: number;
      rdoQualityLevel: number;
    }

    const tiers: GlbTier[] = [
      {
        codec: requestedCodec,
        maxTex: startMaxTex,
        qualityLevel: profileCfg.ktx2Quality,
        rdoQualityLevel: profileCfg.rdoQualityLevel,
      },
    ];

    if (requestedCodec === 'uastc') {
      tiers.push({
        codec: 'uastc',
        maxTex: startMaxTex,
        qualityLevel: profileCfg.ktx2Quality,
        rdoQualityLevel: Math.max(2.5, profileCfg.rdoQualityLevel * 2.0),
      });
    }
    for (const candidateMaxTex of [startMaxTex, 1024, 512, 256]) {
      const clamped = Math.min(startMaxTex, candidateMaxTex);
      if (clamped <= 0) continue;
      tiers.push({
        codec: 'etc1s',
        maxTex: clamped,
        qualityLevel: clamped <= 512 ? 80 : 128,
        rdoQualityLevel: profileCfg.rdoQualityLevel,
      });
    }

    const glbFilename = `${id}.glb`;
    const outputPath = path.join(outDir, glbFilename);
    const manifestPath = path.join(outDir, `${id}.manifest.json`);

    let finalEncodedCount = 0;
    let finalCodec: Ktx2Codec = requestedCodec;
    let finalSupercompression: Ktx2Supercompression =
      requestedCodec === 'uastc' ? 'zstd' : 'basislz';
    let finalBytes = 0;
    let finalTextures = 0;

    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      const doc = await io.read(inputPath);
      doc.setLogger(new Logger(Logger.Verbosity.SILENT));
      const enc = await encodeGlbTexturesToKtx2(doc, {
        codec: tier.codec,
        maxTex: tier.maxTex,
        qualityLevel: tier.qualityLevel,
        rdoQualityLevel: tier.rdoQualityLevel,
        mipmaps,
      });
      await doc.transform(
        dedup(),
        prune(),
        meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
      );
      const bin = await io.writeBinary(doc);
      finalEncodedCount = enc.encodedCount;
      finalCodec = enc.codec;
      finalSupercompression = enc.supercompression;
      finalBytes = bin.byteLength;
      finalTextures = doc.getRoot().listTextures().length;

      if (finalBytes <= maxBytes || i === tiers.length - 1) {
        await fs.writeFile(outputPath, bin);
        break;
      }
    }

    if (finalBytes > maxBytes) {
      warnings.push(
        `Compressed KTX2 GLB payload (${(finalBytes / 1024).toFixed(1)} KB) exceeded ${profile} budget (${(maxBytes / 1024).toFixed(1)} KB) at minimum tier.`,
      );
    }

    const ktx2Meta: AssetKtx2Info = {
      codec: finalCodec,
      supercompression: finalSupercompression,
      mipmaps,
    };

    const manifest: AssetManifest = {
      id,
      source: 'local',
      type: 'model',
      license: 'custom',
      profile,
      textureFormat: 'ktx2',
      ktx2: ktx2Meta,
      files: {
        glb: glbFilename,
      },
      metrics: {
        totalBytes: finalBytes,
        textures: finalTextures,
      },
      ...(warnings.length > 0 ? { warnings } : {}),
    };

    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    await maybeEnsureBasisTranscoderForOutDir(outDir);

    return {
      status: 'OK',
      mode: 'glb',
      inputPath,
      outputPath,
      manifestPath,
      manifest,
      profile,
      codec: finalCodec,
      supercompression: finalSupercompression,
      mipmaps,
      beforeBytes,
      afterBytes: finalBytes,
      texturesEncoded: finalEncodedCount,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  // Standalone image mode
  const rawBuf = await fs.readFile(inputPath);
  const meta = await sharp(rawBuf).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (srcW <= 0 || srcH <= 0) {
    throw new Error(`Unsupported or unreadable image input "${inputPath}" for compress-ktx2.`);
  }

  const startMaxDim = Math.min(
    options.size ?? Math.max(srcW, srcH, 1),
    options.size ? MAX_KTX2_DIMENSION : profileCfg.maxKtx2Tex,
    MAX_KTX2_DIMENSION,
  );
  const isNormalMap = Boolean(options.normal);
  const isSrgb = isNormalMap || Boolean(options.linear) ? false : true;
  const isYFlip = options.flipY !== undefined ? options.flipY : true;

  interface ImageTier {
    codec: Ktx2Codec;
    maxDim: number;
    qualityLevel: number;
    rdoQualityLevel: number;
  }

  const imageTiers: ImageTier[] = [
    {
      codec: requestedCodec,
      maxDim: startMaxDim,
      qualityLevel: profileCfg.ktx2Quality,
      rdoQualityLevel: profileCfg.rdoQualityLevel,
    },
  ];

  if (requestedCodec === 'uastc') {
    imageTiers.push({
      codec: 'uastc',
      maxDim: startMaxDim,
      qualityLevel: profileCfg.ktx2Quality,
      rdoQualityLevel: Math.max(2.5, profileCfg.rdoQualityLevel * 2.0),
    });
  }

  const candidateSizes = Array.from(
    new Set(
      [startMaxDim, 1024, 512, 256]
        .map((s) => Math.min(startMaxDim, s))
        .filter((s) => s >= 64 || s === startMaxDim),
    ),
  );
  for (const s of candidateSizes) {
    imageTiers.push({
      codec: 'etc1s',
      maxDim: s,
      qualityLevel: s <= 512 ? 80 : 112,
      rdoQualityLevel: profileCfg.rdoQualityLevel,
    });
  }

  const outputPath = path.join(outDir, `${id}.ktx2`);
  let chosen!: Ktx2EncodeOutput;

  for (let i = 0; i < imageTiers.length; i++) {
    const tier = imageTiers[i];
    const encoded = await encodeBufferToKtx2(rawBuf, {
      codec: tier.codec,
      maxDim: tier.maxDim,
      qualityLevel: tier.qualityLevel,
      rdoQualityLevel: tier.rdoQualityLevel,
      mipmaps,
      isYFlip,
      isNormalMap,
      isSrgb,
    });
    chosen = encoded;
    if (encoded.bytes.byteLength <= maxBytes || i === imageTiers.length - 1) {
      await fs.writeFile(outputPath, encoded.bytes);
      break;
    }
  }

  const validation = await validateKtx2File(outputPath);
  if (!validation.valid) {
    throw new Error(`Generated KTX2 failed validation: ${validation.error ?? 'unknown error'}`);
  }

  if (chosen.bytes.byteLength > maxBytes) {
    warnings.push(
      `Compressed KTX2 payload (${(chosen.bytes.byteLength / 1024).toFixed(1)} KB) exceeded ${profile} budget (${(maxBytes / 1024).toFixed(1)} KB) at minimum tier.`,
    );
  }

  await maybeEnsureBasisTranscoderForOutDir(outDir);

  return {
    status: 'OK',
    mode: 'image',
    inputPath,
    outputPath,
    profile,
    codec: chosen.codec,
    supercompression: chosen.supercompression,
    mipmaps: chosen.mipmaps,
    beforeBytes,
    afterBytes: chosen.bytes.byteLength,
    width: chosen.width,
    height: chosen.height,
    levelCount: chosen.levelCount,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
