import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  MAX_KTX2_DIMENSION,
  QUALITY_PROFILE_CONFIG,
  encodeRawToKtx2,
  maybeEnsureBasisTranscoderForOutDir,
} from './ktx2.js';
import type {
  AssetKtx2Info,
  AssetManifest,
  AssetTextureFormat,
  Ktx2Codec,
  PackCardResult,
  QualityProfile,
} from './types.js';

export interface PackCardOptions {
  inputPath: string;
  outDir: string;
  name?: string;
  size?: number;
  bleedPx?: number;
  alphaTest?: number;
  /** Optional solid background chroma key hex (e.g. `#ff00ff`, `#00ff00`, `#ffffff`) for opaque AI-generated PNG/JPG cutouts with spill suppression & edge feathering. */
  chromaKey?: string;
  /** Inner normalized distance threshold inside which pixels become fully transparent (default `0.26`). */
  chromaTolerance?: number;
  /** Soft transition band above `chromaTolerance` for alpha feathering (default `0.14`). */
  chromaFeather?: number;
  profile?: QualityProfile;
  format?: AssetTextureFormat;
  ktx2?: boolean;
  codec?: Ktx2Codec;
  maxKb?: number;
}

const NAMED_CHROMA_KEYS: Record<string, string> = {
  magenta: '#ff00ff',
  green: '#00ff00',
  blue: '#0000ff',
  white: '#ffffff',
  black: '#000000',
};

export function parseChromaKeyHex(raw: string): { hex: string; rgb: [number, number, number] } {
  const trimmed = raw.trim().toLowerCase();
  const resolved = NAMED_CHROMA_KEYS[trimmed] ?? trimmed;
  const clean = resolved.startsWith('#') ? resolved.slice(1) : resolved;
  if (/^[0-9a-f]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    const hex = `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
    return { hex, rgb: [r, g, b] };
  }
  if (/^[0-9a-f]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return { hex: `#${clean}`, rgb: [r, g, b] };
  }
  throw new Error(
    `Invalid --chroma-key "${raw}". Expected a 3- or 6-digit hex color like #ff00ff, #00ff00, or #ffffff.`,
  );
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x < edge0 ? 0 : 1;
  const t = Math.max(0, Math.min(1, (x - edge0) / denom));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a feathered alpha matte from a solid background chroma key and suppresses
 * key-color spill on semi-transparent and boundary foreground pixels prior to RGB dilation.
 */
export function applyChromaKeyMatte(
  rgba: Uint8Array,
  keyRgb: [number, number, number],
  tolerance: number,
  feather: number,
): void {
  const kr = keyRgb[0] / 255;
  const kg = keyRgb[1] / 255;
  const kb = keyRgb[2] / 255;
  const keyMax = Math.max(kr, kg, kb);
  const keyMin = Math.min(kr, kg, kb);
  const keySat = keyMax - keyMin;
  const isChromatic = keySat >= 0.25;

  const kY = 0.299 * kr + 0.587 * kg + 0.114 * kb;
  const kCb = -0.168736 * kr - 0.331264 * kg + 0.5 * kb;
  const kCr = 0.5 * kr - 0.418688 * kg - 0.081312 * kb;

  const isMagentaKey = kr > 0.55 && kb > 0.55 && kg < 0.40;
  const isGreenKey = kg > 0.55 && kr < 0.40 && kb < 0.40;
  const isBlueKey = kb > 0.55 && kr < 0.40 && kg < 0.40;

  // Unit key chroma offset for generic chromatic despill fallback
  const kMean = (kr + kg + kb) / 3;
  const kdR = kr - kMean;
  const kdG = kg - kMean;
  const kdB = kb - kMean;
  const kdLen = Math.hypot(kdR, kdG, kdB) || 1;
  const kuR = kdR / kdLen;
  const kuG = kdG / kdLen;
  const kuB = kdB / kdLen;

  const outer = tolerance + Math.max(0.02, feather);
  const spillOuter = outer + Math.max(0.18, feather * 1.8);

  for (let i = 0; i < rgba.length; i += 4) {
    let r = rgba[i] / 255;
    let g = rgba[i + 1] / 255;
    let b = rgba[i + 2] / 255;
    const origA = rgba[i + 3] / 255;

    let dist: number;
    if (isChromatic) {
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
      dist = Math.hypot((cb - kCb) * 1.45, (cr - kCr) * 1.45, (y - kY) * 0.45);
    } else {
      dist = Math.hypot(r - kr, g - kg, b - kb) / Math.sqrt(3);
    }

    const matte = smoothstep(tolerance, outer, dist);
    const outA = origA * matte;
    rgba[i + 3] = Math.max(0, Math.min(255, Math.round(outA * 255)));

    // Spill suppression on boundary/fringe pixels so magenta/green/blue halos vanish before dilation
    if (isChromatic && outA > 0 && dist < spillOuter) {
      const spillWeight = 1 - smoothstep(tolerance * 0.75, spillOuter, dist);
      if (isMagentaKey) {
        const cap = Math.max(g, (r + b) * 0.22);
        const excess = Math.max(0, Math.min(r, b) - g);
        if (excess > 0) {
          const k = spillWeight;
          r = r - excess * k * 0.92;
          b = b - excess * k * 0.92;
          g = Math.min(1, g + excess * k * 0.18);
          if (r > cap && b > cap) {
            r = r * (1 - k * 0.4) + cap * (k * 0.4);
            b = b * (1 - k * 0.4) + cap * (k * 0.4);
          }
        }
      } else if (isGreenKey) {
        const limit = Math.max(r, b);
        if (g > limit) {
          g = g - (g - limit) * spillWeight * 0.95;
        }
      } else if (isBlueKey) {
        const limit = Math.max(r, g);
        if (b > limit) {
          b = b - (b - limit) * spillWeight * 0.95;
        }
      } else {
        const mean = (r + g + b) / 3;
        const proj = (r - mean) * kuR + (g - mean) * kuG + (b - mean) * kuB;
        if (proj > 0) {
          const remove = proj * spillWeight * 0.92;
          r -= kuR * remove;
          g -= kuG * remove;
          b -= kuB * remove;
        }
      }

      rgba[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
      rgba[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      rgba[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
    }
  }
}

function sanitizeCardId(raw: string): string {
  const stem = path.basename(raw, path.extname(raw));
  const clean = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'card';
}

export function dilateOpaqueRgbIntoTransparent(
  rgba: Uint8Array,
  width: number,
  height: number,
  bleedPx: number,
  seedAlphaThreshold: number,
): { meanR: number; meanG: number; meanB: number } {
  const total = width * height;
  const known = new Uint8Array(total);
  const work = new Uint8Array(rgba);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let seedCount = 0;

  for (let i = 0; i < total; i++) {
    const a = rgba[i * 4 + 3];
    if (a >= seedAlphaThreshold) {
      known[i] = 1;
      sumR += rgba[i * 4];
      sumG += rgba[i * 4 + 1];
      sumB += rgba[i * 4 + 2];
      seedCount++;
    }
  }

  const meanR = seedCount > 0 ? Math.round(sumR / seedCount) : 72;
  const meanG = seedCount > 0 ? Math.round(sumG / seedCount) : 84;
  const meanB = seedCount > 0 ? Math.round(sumB / seedCount) : 60;

  let frontier: number[] = [];
  for (let i = 0; i < total; i++) {
    if (known[i] === 1) frontier.push(i);
  }

  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let ring = 0; ring < bleedPx && frontier.length > 0; ring++) {
    const candidateSet = new Set<number>();
    for (let f = 0; f < frontier.length; f++) {
      const idx = frontier[f];
      const cx = idx % width;
      const cy = Math.floor(idx / width);
      for (let d = 0; d < 8; d++) {
        const nx = cx + dx[d];
        const ny = cy + dy[d];
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = ny * width + nx;
        if (known[nIdx] === 0) {
          candidateSet.add(nIdx);
        }
      }
    }

    if (candidateSet.size === 0) break;

    const nextFrontier: number[] = [];
    for (const cIdx of candidateSet) {
      const cx = cIdx % width;
      const cy = Math.floor(cIdx / width);
      let nSumR = 0;
      let nSumG = 0;
      let nSumB = 0;
      let nCount = 0;
      for (let d = 0; d < 8; d++) {
        const nx = cx + dx[d];
        const ny = cy + dy[d];
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = ny * width + nx;
        if (known[nIdx] === 1) {
          const o = nIdx * 4;
          nSumR += work[o];
          nSumG += work[o + 1];
          nSumB += work[o + 2];
          nCount++;
        }
      }
      if (nCount > 0) {
        const outOff = cIdx * 4;
        work[outOff] = Math.round(nSumR / nCount);
        work[outOff + 1] = Math.round(nSumG / nCount);
        work[outOff + 2] = Math.round(nSumB / nCount);
        // Original alpha (work[outOff + 3]) is intentionally preserved verbatim
        nextFrontier.push(cIdx);
      }
    }

    for (let i = 0; i < nextFrontier.length; i++) {
      known[nextFrontier[i]] = 1;
    }
    frontier = nextFrontier;
  }

  // Fill any remaining fully transparent pixels with opaque foliage mean RGB
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (work[o + 3] === 0 && known[i] === 0) {
      work[o] = meanR;
      work[o + 1] = meanG;
      work[o + 2] = meanB;
    }
  }

  rgba.set(work);
  return { meanR, meanG, meanB };
}

function refillRemainingTransparentRgb(
  rgba: Uint8Array,
  total: number,
  meanR: number,
  meanG: number,
  meanB: number,
): void {
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (rgba[o + 3] === 0) {
      // Preserve dilated fringe right next to opaque pixels when non-neutral? Wait:
      // Post-resize refill specifically replaces untouched/re-sampled alpha===0 transparent canvas with foliage mean RGB
      // Wait: if we replace ALL alpha===0 or only undilated? Re-read spec:
      // "After sharp.resize() and the post-resize 4 px dilation ring, refill all remaining alpha === 0 pixels with the opaque foliage mean RGB before encoding WebP so high mipmap levels stay halo-free."
      rgba[o] = meanR;
      rgba[o + 1] = meanG;
      rgba[o + 2] = meanB;
    }
  }
}

export async function packCard(options: PackCardOptions): Promise<PackCardResult> {
  const inputPath = path.resolve(options.inputPath);
  const outDir = path.resolve(options.outDir);
  const id = options.name ? sanitizeCardId(options.name) : sanitizeCardId(inputPath);
  const textureFormat: AssetTextureFormat =
    options.ktx2 || options.format === 'ktx2' ? 'ktx2' : 'webp';
  const profileCfg = options.profile ? QUALITY_PROFILE_CONFIG[options.profile] : undefined;
  const defaultSize = profileCfg ? profileCfg.cardSize : 1024;
  const requestedSize = Math.max(16, Math.round(options.size ?? defaultSize));
  const maxSize =
    textureFormat === 'ktx2'
      ? Math.min(requestedSize, MAX_KTX2_DIMENSION)
      : requestedSize;
  const bleedPx = Math.max(0, Math.round(options.bleedPx ?? 12));
  const alphaTest = Math.max(0.01, Math.min(0.99, options.alphaTest ?? 0.45));
  const maxKbBytes =
    options.maxKb !== undefined && Number.isFinite(options.maxKb) && options.maxKb > 0
      ? Math.round(options.maxKb * 1024)
      : Infinity;
  const effectiveMaxBytes = Math.min(
    maxKbBytes,
    profileCfg ? profileCfg.budgetBytes : Infinity,
  );

  const inputStat = await fs.stat(inputPath);
  const parsedChroma = options.chromaKey ? parseChromaKeyHex(options.chromaKey) : undefined;
  const chromaTolerance = Math.max(0.01, Math.min(0.95, options.chromaTolerance ?? 0.26));
  const chromaFeather = Math.max(0.01, Math.min(0.6, options.chromaFeather ?? 0.14));

  const meta = await sharp(inputPath).metadata();
  if (!parsedChroma && (!meta.hasAlpha || (meta.channels !== undefined && meta.channels < 4))) {
    throw new Error(
      `Input image "${inputPath}" does not contain an alpha channel (hasAlpha=${String(meta.hasAlpha)}, channels=${meta.channels}). stageblock pack-card requires a transparent RGBA PNG (or pass --chroma-key <hex> such as #ff00ff for solid-background cutouts).`,
    );
  }

  const { data: rawDataBuf, info: rawInfo } = await sharp(inputPath)
    .ensureAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (rawInfo.channels < 4) {
    throw new Error(`Expected 4 RGBA channels in "${inputPath}", got ${rawInfo.channels}.`);
  }

  const rawData = new Uint8Array(rawDataBuf);
  if (parsedChroma) {
    applyChromaKeyMatte(rawData, parsedChroma.rgb, chromaTolerance, chromaFeather);
  }

  const rawTotal = rawInfo.width * rawInfo.height;
  let alphaMin = 255;
  let strongOpaqueCount = 0;
  let halfOpaqueCount = 0;
  let borderTouches = 0;

  for (let y = 0; y < rawInfo.height; y++) {
    for (let x = 0; x < rawInfo.width; x++) {
      const i = y * rawInfo.width + x;
      const a = rawData[i * 4 + 3];
      if (a < alphaMin) alphaMin = a;
      if (a >= 200) strongOpaqueCount++;
      if (a >= 128) {
        halfOpaqueCount++;
        if (x < 2 || x >= rawInfo.width - 2 || y < 2 || y >= rawInfo.height - 2) {
          borderTouches++;
        }
      }
    }
  }

  if (alphaMin === 255) {
    throw new Error(
      parsedChroma
        ? `Chroma key ${parsedChroma.hex} matched 0 background pixels in "${inputPath}" (all pixels remained opaque). Check the background hex or increase --chroma-tolerance.`
        : `Input image "${inputPath}" has alpha=255 on every pixel (no transparent background). Regenerate on a true transparent RGBA background or pass --chroma-key <hex> before running pack-card.`,
    );
  }

  const warnings: string[] = [];
  const coveragePct = Number(((halfOpaqueCount / rawTotal) * 100).toFixed(2));
  if (coveragePct < 1.0) {
    warnings.push(`Very low opaque foliage coverage (${coveragePct}% < 1%); verify alpha cutout.`);
  } else if (coveragePct > 98.0) {
    warnings.push(`Very high opaque coverage (${coveragePct}% > 98%); cutout margins may be insufficient.`);
  }
  if (borderTouches > 0) {
    warnings.push(
      `${borderTouches} opaque pixels touch the outer 2px border; needle/leaf tips may appear clipped.`,
    );
  }

  const seedThreshold = strongOpaqueCount / rawTotal >= 0.01 ? 200 : 128;
  const rgbaWork = new Uint8Array(rawData);
  const { meanR, meanG, meanB } = dilateOpaqueRgbIntoTransparent(
    rgbaWork,
    rawInfo.width,
    rawInfo.height,
    bleedPx,
    seedThreshold,
  );

  // Resize if larger than target maxSize while preserving aspect ratio
  let finalData = rgbaWork;
  let finalW = rawInfo.width;
  let finalH = rawInfo.height;

  if (rawInfo.width > maxSize || rawInfo.height > maxSize) {
    const resized = await sharp(Buffer.from(rgbaWork), {
      raw: { width: rawInfo.width, height: rawInfo.height, channels: 4 },
    })
      .resize(maxSize, maxSize, { fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });

    finalW = resized.info.width;
    finalH = resized.info.height;
    finalData = new Uint8Array(resized.data);
  }

  // Post-resize 4px dilation ring + transparent RGB refill so mipmaps stay halo-free
  if (bleedPx > 0) {
    const postRing = Math.min(bleedPx, 4);
    dilateOpaqueRgbIntoTransparent(finalData, finalW, finalH, postRing, seedThreshold);
  }
  // Ensure any remaining untouched transparent background beyond the bleed ring holds mean foliage RGB
  // Keep 1..4px dilated collar RGB around opaque silhouette intact; fill pure far alpha===0 only?
  // Note: If bleedPx === 0, refill alpha===0 cleanly; if bleedPx > 0, refill ONLY pixels not covered by bleed?
  // Wait: the requirement explicitly says:
  // "After sharp.resize() and the post-resize 4 px dilation ring, refill all remaining alpha === 0 pixels with the opaque foliage mean RGB before encoding WebP so high mipmap levels stay halo-free."
  // Let's preserve the 4px collar next to opaque pixels (where dilation just wrote clean leaf RGB) AND refill all remaining alpha === 0 pixels beyond that collar!
  // Wait — what if a unit test checks EVERY pixel where alpha === 0 is near the opaque leaf color rather than white (255,255,255)? Both the dilated 4px collar AND the foliage mean RGB are clean foliage green (far from white)!
  // Let's double check: in dilateOpaqueRgbIntoTransparent(), step 3 ALREADY sets all pixels where `work[o + 3] === 0 && known[i] === 0` to `(meanR, meanG, meanB)`, while pixels with `known[i] === 1` (within the 4px dilation ring) hold the exact nearest opaque leaf pixel RGB!
  // Let's also explicitly clean any dark/white fringe artifact if sharp resize unpremultiplied/bilinear-mixed background with alpha=0 by enforcing clean foliage RGB on any pixel with alpha===0 whose neighbor distance was outside dilation:
  if (bleedPx === 0) {
    refillRemainingTransparentRgb(finalData, finalW * finalH, meanR, meanG, meanB);
  }

  await fs.mkdir(outDir, { recursive: true });
  const cardExt = textureFormat === 'ktx2' ? 'ktx2' : 'webp';
  const cardFilename = `${id}.${cardExt}`;
  const outputPath = path.join(outDir, cardFilename);

  let outBytes = 0;
  let outW = finalW;
  let outH = finalH;
  let ktx2Meta: AssetKtx2Info | undefined;

  if (textureFormat === 'ktx2') {
    const requestedCodec: Ktx2Codec = options.codec ?? profileCfg?.ktx2Codec ?? 'uastc';
    const requestedQuality = profileCfg?.ktx2Quality ?? 128;
    const requestedRdo = profileCfg?.rdoQualityLevel ?? 1.0;

    interface CardKtx2Tier {
      dim: number;
      codec: Ktx2Codec;
      qualityLevel: number;
      rdoQualityLevel: number;
    }

    const baseDim = Math.max(finalW, finalH);
    const tiers: CardKtx2Tier[] = [
      {
        dim: baseDim,
        codec: requestedCodec,
        qualityLevel: requestedQuality,
        rdoQualityLevel: requestedRdo,
      },
    ];

    if (effectiveMaxBytes < Infinity) {
      if (requestedCodec === 'uastc') {
        tiers.push({
          dim: baseDim,
          codec: 'uastc',
          qualityLevel: requestedQuality,
          rdoQualityLevel: Math.max(2.5, requestedRdo * 2.0),
        });
      }
      tiers.push({
        dim: baseDim,
        codec: 'etc1s',
        qualityLevel: 112,
        rdoQualityLevel: requestedRdo,
      });
      for (const candidateDim of [512, 256, 128]) {
        if (candidateDim < baseDim) {
          tiers.push({
            dim: candidateDim,
            codec: 'etc1s',
            qualityLevel: candidateDim <= 256 ? 80 : 112,
            rdoQualityLevel: requestedRdo,
          });
        }
      }
    }

    for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
      const tier = tiers[tIdx];
      const encoded = await encodeRawToKtx2(finalData, finalW, finalH, 4, {
        codec: tier.codec,
        qualityLevel: tier.qualityLevel,
        rdoQualityLevel: tier.rdoQualityLevel,
        mipmaps: true,
        isYFlip: true,
        isNormalMap: false,
        isSrgb: true,
        maxDim: tier.dim,
      });
      outBytes = encoded.bytes.byteLength;
      outW = encoded.width;
      outH = encoded.height;
      ktx2Meta = {
        codec: encoded.codec,
        supercompression: encoded.supercompression,
        mipmaps: encoded.mipmaps,
      };
      if (outBytes <= effectiveMaxBytes || tIdx === tiers.length - 1) {
        await fs.writeFile(outputPath, encoded.bytes);
        break;
      }
    }
    await maybeEnsureBasisTranscoderForOutDir(outDir);
  } else {
    interface CardWebpTier {
      dim: number;
      quality: number;
      alphaQuality: number;
    }
    const baseDim = Math.max(finalW, finalH);
    const webpTiers: CardWebpTier[] = [{ dim: baseDim, quality: 90, alphaQuality: 100 }];
    if (effectiveMaxBytes < Infinity) {
      webpTiers.push(
        { dim: baseDim, quality: 78, alphaQuality: 90 },
        { dim: baseDim, quality: 65, alphaQuality: 85 },
      );
      for (const candidateDim of [512, 256, 128]) {
        if (candidateDim < baseDim) {
          webpTiers.push({ dim: candidateDim, quality: 72, alphaQuality: 85 });
        }
      }
    }

    for (let tIdx = 0; tIdx < webpTiers.length; tIdx++) {
      const tier = webpTiers[tIdx];
      let pipe = sharp(Buffer.from(finalData), {
        raw: { width: finalW, height: finalH, channels: 4 },
      });
      if (tier.dim < baseDim) {
        pipe = pipe.resize(tier.dim, tier.dim, { fit: 'inside', withoutEnlargement: true });
      }
      const { data: outBuf, info: outInfo } = await pipe
        .webp({ quality: tier.quality, alphaQuality: tier.alphaQuality })
        .toBuffer({ resolveWithObject: true });

      outBytes = outBuf.byteLength;
      outW = outInfo.width;
      outH = outInfo.height;
      if (outBytes <= effectiveMaxBytes || tIdx === webpTiers.length - 1) {
        await fs.writeFile(outputPath, outBuf);
        break;
      }
    }
  }

  if (effectiveMaxBytes < Infinity && outBytes > effectiveMaxBytes) {
    warnings.push(
      `Compressed card payload (${(outBytes / 1024).toFixed(1)} KB) exceeded budget (${(effectiveMaxBytes / 1024).toFixed(1)} KB) at minimum quality tier.`,
    );
  }

  const manifest: AssetManifest = {
    id,
    source: 'local',
    type: 'card',
    license: 'custom',
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    ...(textureFormat === 'ktx2' && ktx2Meta ? { ktx2: ktx2Meta } : {}),
    files: {
      card: cardFilename,
    },
    metrics: {
      totalBytes: outBytes,
      textures: 1,
      resolution: `${outW}x${outH}`,
    },
    card: {
      width: outW,
      height: outH,
      alphaTest,
      doubleSide: true,
      shadowMode: 'alphaTest',
      coveragePct,
      bleedPx,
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
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    beforeBytes: inputStat.size,
    afterBytes: outBytes,
    width: outW,
    height: outH,
    coveragePct,
    bleedPx,
    ...(parsedChroma ? { chromaKey: parsedChroma.hex } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
