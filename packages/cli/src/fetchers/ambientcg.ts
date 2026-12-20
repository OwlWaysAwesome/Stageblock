import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  DEFAULT_MAX_DOWNLOAD_MB,
  DEFAULT_TIMEOUT_MS,
  DownloadTooLargeError,
  convertToWebp,
  downloadToCache,
  ensureDir,
  fetchJson,
  logProgress,
  packArmToWebp,
  resToMaxPx,
  resolveCacheDir,
  sanitizeId,
  stemToken,
  tokenize,
} from '../polyhaven.js';
import {
  MAX_KTX2_DIMENSION,
  QUALITY_PROFILE_CONFIG,
  convertNormalDxToGlKtx2File,
  convertToKtx2File,
  maybeEnsureBasisTranscoderForOutDir,
  packArmToKtx2File,
} from '../ktx2.js';
import type {
  AssetKtx2Info,
  AssetManifest,
  AssetTextureFormat,
  AssetType,
  FetchAlternative,
  FetchResult,
  FetchTooLargeResult,
  Ktx2Codec,
  ScoredCandidate,
} from '../types.js';
import { extractZipToMap } from '../zip.js';
import type {
  AssetFetcherAdapter,
  ExternalFetchOptions,
  FetcherCandidate,
  FetcherSearchOptions,
  FetcherSearchResult,
} from './types.js';

const DEFAULT_AMBIENTCG_API_BASE = 'https://ambientcg.com/api/v2';

interface AmbientCgDownloadEntry {
  attribute?: string;
  size?: number | string;
  downloadLink?: string;
  fullDownloadPath?: string;
  url?: string;
  fileName?: string;
}

interface AmbientCgFileCategory {
  downloads?: AmbientCgDownloadEntry[];
}

interface AmbientCgAssetRecord {
  assetId: string;
  dataType?: string;
  displayName?: string;
  displayCategory?: string;
  categories?: string[];
  tags?: string[];
  popularityScore?: number;
  previewImage?: Record<string, string> | string;
  downloadFolders?: {
    default?: {
      downloadFiletypeCategories?: Record<string, AmbientCgFileCategory>;
    };
  };
}

interface AmbientCgSearchResponse {
  foundAssets?: AmbientCgAssetRecord[];
  numberOfResults?: number;
}

interface RankedAmbientCgAsset {
  record: AmbientCgAssetRecord;
  id: string;
  name: string;
  score: number;
  matchedTokens: string[];
  categories: string[];
  tags: string[];
  downloadUrl?: string;
  previewUrl?: string;
  estimatedBytes?: number;
}

function getApiBase(env: NodeJS.ProcessEnv): string {
  const raw = env.AMBIENTCG_API_BASE?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_AMBIENTCG_API_BASE;
  return base.replace(/\/+$/, '');
}

function assertAmbientCgType(type: AssetType): void {
  if (type !== 'texture' && type !== 'hdri') {
    throw new Error(
      `Source "ambientcg" does not support --type ${type}; pass --type texture or --type hdri.`,
    );
  }
}

function extractCategories(rec: AmbientCgAssetRecord): string[] {
  const out: string[] = [];
  if (Array.isArray(rec.categories)) {
    for (const c of rec.categories) {
      if (typeof c === 'string' && c.trim()) out.push(c.trim());
    }
  }
  if (typeof rec.displayCategory === 'string' && rec.displayCategory.trim()) {
    const dc = rec.displayCategory.trim();
    if (!out.includes(dc)) out.push(dc);
  }
  return out;
}

function extractPreviewUrl(preview: AmbientCgAssetRecord['previewImage']): string | undefined {
  if (!preview) return undefined;
  if (typeof preview === 'string') return preview;
  for (const key of ['256-PNG', '256-JPG', '128-PNG', '128-JPG', '512-PNG']) {
    if (preview[key]) return preview[key];
  }
  const first = Object.values(preview)[0];
  return typeof first === 'string' ? first : undefined;
}

function getDownloadUrl(entry: AmbientCgDownloadEntry | undefined): string | undefined {
  if (!entry) return undefined;
  return entry.downloadLink || entry.fullDownloadPath || entry.url;
}

function getDownloadBytes(entry: AmbientCgDownloadEntry | undefined): number | undefined {
  if (!entry || entry.size === undefined || entry.size === null) return undefined;
  const n = Number(entry.size);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function pickTextureZipDownload(
  rec: AmbientCgAssetRecord,
  preferredRes: '1k' | '2k',
): { res: string; attribute: string; url: string; bytes?: number } | null {
  const categories = rec.downloadFolders?.default?.downloadFiletypeCategories;
  const downloads = categories?.zip?.downloads;
  if (!Array.isArray(downloads) || downloads.length === 0) return null;

  const order =
    preferredRes === '2k'
      ? ['2K-JPG', '2K-PNG', '1K-JPG', '1K-PNG', '4K-JPG', '4K-PNG']
      : ['1K-JPG', '1K-PNG', '2K-JPG', '2K-PNG', '4K-JPG', '4K-PNG'];

  const withUrl = downloads
    .map((d) => ({ d, url: getDownloadUrl(d) }))
    .filter((x): x is { d: AmbientCgDownloadEntry; url: string } => Boolean(x.url));

  if (withUrl.length === 0) return null;

  for (const attr of order) {
    const match = withUrl.find(
      ({ d }) => (d.attribute ?? '').toUpperCase() === attr,
    );
    if (match) {
      const resLabel = attr.toLowerCase().startsWith('2k')
        ? '2k'
        : attr.toLowerCase().startsWith('4k')
          ? '4k'
          : '1k';
      return {
        res: resLabel,
        attribute: match.d.attribute ?? attr,
        url: match.url,
        bytes: getDownloadBytes(match.d),
      };
    }
  }

  const fallback = withUrl[0];
  const attr = (fallback.d.attribute ?? '').toLowerCase();
  const resLabel = attr.includes('2k') ? '2k' : attr.includes('4k') ? '4k' : '1k';
  return {
    res: resLabel,
    attribute: fallback.d.attribute ?? 'zip',
    url: fallback.url,
    bytes: getDownloadBytes(fallback.d),
  };
}

function pickHdriDownload(
  rec: AmbientCgAssetRecord,
  preferredRes: '1k' | '2k',
): { res: string; format: 'hdr' | 'exr' | 'zip'; url: string; bytes?: number } | null {
  const cats = rec.downloadFolders?.default?.downloadFiletypeCategories;
  if (!cats) return null;

  const resOrder = preferredRes === '2k' ? ['2K', '1K', '4K'] : ['1K', '2K', '4K'];
  const catOrder: Array<'hdr' | 'exr' | 'zip'> = ['hdr', 'exr', 'zip'];

  for (const catKey of catOrder) {
    const downloads = cats[catKey]?.downloads;
    if (!Array.isArray(downloads) || downloads.length === 0) continue;

    const withUrl = downloads
      .map((d) => ({ d, url: getDownloadUrl(d) }))
      .filter((x): x is { d: AmbientCgDownloadEntry; url: string } => Boolean(x.url));
    if (withUrl.length === 0) continue;

    for (const r of resOrder) {
      const match = withUrl.find(({ d }) => {
        const attr = (d.attribute ?? '').toUpperCase();
        return attr === r || attr.startsWith(`${r}-`);
      });
      if (match) {
        return {
          res: r.toLowerCase(),
          format: catKey,
          url: match.url,
          bytes: getDownloadBytes(match.d),
        };
      }
    }

    const fallback = withUrl[0];
    const attr = (fallback.d.attribute ?? '').toLowerCase();
    const resLabel = attr.includes('2k') ? '2k' : attr.includes('4k') ? '4k' : '1k';
    return {
      res: resLabel,
      format: catKey,
      url: fallback.url,
      bytes: getDownloadBytes(fallback.d),
    };
  }

  return null;
}

function rankAmbientCgAssets(
  assets: AmbientCgAssetRecord[],
  query: string,
  type: AssetType,
  preferredRes: '1k' | '2k',
): RankedAmbientCgAsset[] {
  const queryNorm = query.trim().toLowerCase();
  const queryTokens = tokenize(query, true);

  const ranked = assets.map((rec, idx) => {
    const id = rec.assetId;
    const name = rec.displayName?.trim() || rec.assetId;
    const categories = extractCategories(rec);
    const tags = Array.isArray(rec.tags)
      ? rec.tags.filter((t): t is string => typeof t === 'string')
      : [];

    const idTokens = new Set(tokenize(id, false).flatMap((t) => [t, stemToken(t)]));
    const nameTokens = new Set(tokenize(name, false).flatMap((t) => [t, stemToken(t)]));
    const tagTokens = new Set(tags.flatMap((v) => tokenize(v, false)).flatMap((t) => [t, stemToken(t)]));
    const catTokens = new Set(
      categories.flatMap((v) => tokenize(v, false)).flatMap((t) => [t, stemToken(t)]),
    );

    let score = 0;
    const matchedTokens: string[] = [];

    if (id.toLowerCase() === queryNorm || name.toLowerCase() === queryNorm) {
      score += 500;
    }

    for (const qt of queryTokens) {
      const qs = stemToken(qt);
      if (idTokens.has(qt) || idTokens.has(qs) || nameTokens.has(qt) || nameTokens.has(qs)) {
        score += 10;
        matchedTokens.push(qt);
      } else if (tagTokens.has(qt) || tagTokens.has(qs)) {
        score += 6;
        matchedTokens.push(qt);
      } else if (catTokens.has(qt) || catTokens.has(qs)) {
        score += 4;
        matchedTokens.push(qt);
      }
    }

    const pop = rec.popularityScore ?? 0;
    const popBonus = pop > 0 ? Math.min(3, Math.log10(Math.max(1, pop)) * 0.5) : 0;
    const orderTiebreak = Math.max(0, 0.5 - idx * 0.01);
    const totalScore = Math.round((score + popBonus + orderTiebreak) * 100) / 100;

    const picked =
      type === 'hdri'
        ? pickHdriDownload(rec, preferredRes)
        : pickTextureZipDownload(rec, preferredRes);

    return {
      record: rec,
      id,
      name,
      score: totalScore,
      matchedTokens,
      categories,
      tags,
      downloadUrl: picked?.url,
      previewUrl: extractPreviewUrl(rec.previewImage),
      estimatedBytes: picked?.bytes,
    };
  });

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

async function queryAmbientCg(
  options: FetcherSearchOptions,
): Promise<RankedAmbientCgAsset[]> {
  assertAmbientCgType(options.type);
  const env = options.env ?? process.env;
  const base = getApiBase(env);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 10)));
  const dataType = options.type === 'hdri' ? 'HDRI' : 'Material';

  const url = `${base}/full_json?q=${encodeURIComponent(options.query)}&type=${dataType}&include=downloadData,tagData&limit=${limit}`;
  const data = await fetchJson<AmbientCgSearchResponse>(url, timeoutMs, {
    fetchImpl: options.fetchImpl,
    sourceLabel: 'ambientCG',
  });

  const found = Array.isArray(data.foundAssets) ? data.foundAssets : [];
  return rankAmbientCgAssets(found, options.query, options.type, '1k');
}

function isImageEntry(baseLower: string): boolean {
  return (
    baseLower.endsWith('.png') ||
    baseLower.endsWith('.jpg') ||
    baseLower.endsWith('.jpeg') ||
    baseLower.endsWith('.webp') ||
    baseLower.endsWith('.tif') ||
    baseLower.endsWith('.tiff')
  );
}

function findMapBuffer(
  entries: Array<{ baseLower: string; data: Buffer }>,
  patterns: RegExp[],
): Buffer | null {
  for (const pat of patterns) {
    const match = entries.find((e) => isImageEntry(e.baseLower) && pat.test(e.baseLower));
    if (match) return match.data;
  }
  return null;
}

async function convertNormalDxToGlWebp(
  input: Buffer,
  outputPath: string,
  maxPx: number,
): Promise<number> {
  const { data, info } = await sharp(input)
    .resize(maxPx, maxPx, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const rgb = Buffer.from(data);
  const channels = info.channels;
  if (channels >= 3) {
    for (let i = 0; i < rgb.length; i += channels) {
      rgb[i + 1] = 255 - rgb[i + 1];
    }
  }

  await sharp(rgb, {
    raw: {
      width: info.width,
      height: info.height,
      channels,
    },
  })
    .webp({ quality: 82, lossless: false })
    .toFile(outputPath);

  const stat = await fs.stat(outputPath);
  return stat.size;
}

function makeTooLargeResult(
  options: ExternalFetchOptions,
  id: string,
  totalBytes: number,
  maxDownloadMb: number,
  ranked: RankedAmbientCgAsset[],
): FetchTooLargeResult {
  const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;
  const alternatives: FetchAlternative[] = ranked
    .filter((c) => c.id !== id && sanitizeId(c.id) !== id)
    .slice(0, 5)
    .map((c) => ({
      id: sanitizeId(c.id),
      name: c.name,
      score: c.score,
      categories: c.categories,
    }));
  const message = `Asset "${id}" requires ${totalMB} MB, exceeding --max-download-mb ${maxDownloadMb}. Pick a smaller alternative or raise --max-download-mb.`;
  logProgress(`aborted "${id}": ${totalMB} MB > ${maxDownloadMb} MB cap`);
  return {
    status: 'TOO_LARGE',
    source: 'ambientcg',
    query: options.query,
    type: options.type,
    id,
    totalMB,
    maxDownloadMb,
    alternatives,
    message,
  };
}

export async function searchAmbientCg(
  options: FetcherSearchOptions,
): Promise<FetcherSearchResult> {
  assertAmbientCgType(options.type);
  const ranked = await queryAmbientCg(options);
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 10)));

  const candidates: FetcherCandidate[] = ranked.slice(0, limit).map((c) => ({
    id: c.id,
    name: c.name,
    source: 'ambientcg',
    type: options.type,
    license: 'CC0',
    score: c.score,
    categories: c.categories,
    tags: c.tags,
    ...(c.downloadUrl ? { downloadUrl: c.downloadUrl } : {}),
    ...(c.previewUrl ? { previewUrl: c.previewUrl } : {}),
    ...(c.estimatedBytes !== undefined ? { estimatedBytes: c.estimatedBytes } : {}),
  }));

  return {
    status: 'OK',
    source: 'ambientcg',
    query: options.query,
    type: options.type,
    candidates,
  };
}

export async function fetchAmbientCg(
  options: ExternalFetchOptions,
): Promise<FetchResult> {
  assertAmbientCgType(options.type);

  const res = options.res ?? '1k';
  const outDir = path.resolve(options.outDir);
  const cacheDir = await resolveCacheDir(options.cacheDir);
  const maxDownloadMb = options.maxDownloadMb ?? DEFAULT_MAX_DOWNLOAD_MB;
  const maxDownloadBytes = maxDownloadMb * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl;

  const ranked = await queryAmbientCg({
    query: options.query,
    type: options.type,
    limit: 20,
    timeoutMs,
    cacheDir,
    env,
    fetchImpl,
  });

  if (ranked.length === 0) {
    return {
      status: 'NO_MATCH',
      source: 'ambientcg',
      query: options.query,
      type: options.type,
      topCandidates: [] as ScoredCandidate[],
    };
  }

  const best = ranked[0];
  const rawId = best.record.assetId;
  const id = sanitizeId(rawId);

  if (options.type === 'hdri') {
    const picked = pickHdriDownload(best.record, res);
    if (!picked) {
      throw new Error(`No HDRI download found for ambientCG asset "${rawId}"`);
    }
    if (picked.bytes !== undefined && picked.bytes > maxDownloadBytes) {
      return makeTooLargeResult(options, id, picked.bytes, maxDownloadMb, ranked);
    }

    logProgress(
      `downloading ambientCG hdri "${rawId}"${picked.bytes ? ` (${(picked.bytes / (1024 * 1024)).toFixed(2)} MB)` : ''}...`,
    );

    let cachedFile: string;
    try {
      cachedFile = await downloadToCache(
        picked.url,
        path.join(cacheDir, 'downloads', 'ambientcg', id, `${id}_${picked.res}.${picked.format}`),
        timeoutMs,
        { fetchImpl, maxBytes: maxDownloadBytes },
      );
    } catch (err) {
      if (err instanceof DownloadTooLargeError) {
        return makeTooLargeResult(options, id, err.actualBytes, maxDownloadMb, ranked);
      }
      throw err;
    }

    await ensureDir(outDir);
    let outExt: 'hdr' | 'exr' = picked.format === 'exr' ? 'exr' : 'hdr';
    let hdriFilename = `${id}.${outExt}`;
    const destPath = path.join(outDir, hdriFilename);

    const fileBuf = await fs.readFile(cachedFile);
    if (picked.format === 'zip') {
      const zipMap = extractZipToMap(fileBuf);
      let matchedEntry: { ext: 'hdr' | 'exr'; data: Buffer } | null = null;
      for (const [entryName, data] of zipMap.entries()) {
        const baseLower = path.posix.basename(entryName).toLowerCase();
        if (baseLower.startsWith('._') || entryName.startsWith('__MACOSX/')) continue;
        if (baseLower.endsWith('.hdr')) {
          matchedEntry = { ext: 'hdr', data };
          break;
        }
        if (baseLower.endsWith('.exr') && !matchedEntry) {
          matchedEntry = { ext: 'exr', data };
        }
      }
      if (!matchedEntry) {
        throw new Error(`No .hdr or .exr file found in ambientCG ZIP for "${rawId}"`);
      }
      outExt = matchedEntry.ext;
      hdriFilename = `${id}.${outExt}`;
      await fs.writeFile(path.join(outDir, hdriFilename), matchedEntry.data);
    } else {
      await fs.writeFile(destPath, fileBuf);
    }

    const finalPath = path.join(outDir, hdriFilename);
    const stat = await fs.stat(finalPath);
    const manifest: AssetManifest = {
      id,
      source: 'ambientcg',
      type: 'hdri',
      license: 'CC0',
      files: {
        hdri: hdriFilename,
      },
      metrics: {
        totalBytes: stat.size,
        resolution: picked.res,
      },
    };
    const manifestPath = path.join(outDir, `${id}.manifest.json`);
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    return {
      status: 'OK',
      source: 'ambientcg',
      query: options.query,
      matchedId: id,
      manifestPath,
      outputDir: outDir,
      manifest,
      rawBytes: picked.bytes ?? fileBuf.length,
    };
  }

  // Texture (Material)
  const picked = pickTextureZipDownload(best.record, res);
  if (!picked) {
    throw new Error(`No ZIP texture bundle found for ambientCG asset "${rawId}"`);
  }
  if (picked.bytes !== undefined && picked.bytes > maxDownloadBytes) {
    return makeTooLargeResult(options, id, picked.bytes, maxDownloadMb, ranked);
  }

  logProgress(
    `downloading ambientCG texture "${rawId}" (${picked.attribute}${picked.bytes ? `, ${(picked.bytes / (1024 * 1024)).toFixed(2)} MB` : ''})...`,
  );

  let cachedZip: string;
  try {
    cachedZip = await downloadToCache(
      picked.url,
      path.join(cacheDir, 'downloads', 'ambientcg', id, `${id}_${picked.attribute}.zip`),
      timeoutMs,
      { fetchImpl, maxBytes: maxDownloadBytes },
    );
  } catch (err) {
    if (err instanceof DownloadTooLargeError) {
      return makeTooLargeResult(options, id, err.actualBytes, maxDownloadMb, ranked);
    }
    throw err;
  }

  const zipBuffer = await fs.readFile(cachedZip);
  const zipMap = extractZipToMap(zipBuffer);
  const entries: Array<{ baseLower: string; data: Buffer }> = [];
  for (const [entryName, data] of zipMap.entries()) {
    if (entryName.startsWith('__MACOSX/')) continue;
    const baseLower = path.posix.basename(entryName).toLowerCase();
    if (baseLower.startsWith('._')) continue;
    entries.push({ baseLower, data });
  }

  const diffBuf = findMapBuffer(entries, [
    /_color\.[^.]+$/,
    /_albedo\.[^.]+$/,
    /_diff(?:use)?\.[^.]+$/,
  ]);
  const norGlBuf = findMapBuffer(entries, [/_normalgl\.[^.]+$/]);
  const norDxBuf = !norGlBuf
    ? findMapBuffer(entries, [/_normaldx\.[^.]+$/, /_normal\.[^.]+$/])
    : null;
  const aoBuf = findMapBuffer(entries, [/_ambientocclusion\.[^.]+$/, /_ao\.[^.]+$/]);
  const roughBuf = findMapBuffer(entries, [/_roughness\.[^.]+$/, /_rough\.[^.]+$/]);
  const metalBuf = findMapBuffer(entries, [
    /_metalness\.[^.]+$/,
    /_metallic\.[^.]+$/,
    /_metal\.[^.]+$/,
  ]);

  if (!diffBuf && !norGlBuf && !norDxBuf && !aoBuf && !roughBuf && !metalBuf) {
    throw new Error(`No PBR texture maps found in ambientCG archive for "${rawId}"`);
  }

  const textureFormat: AssetTextureFormat =
    options.ktx2 || options.format === 'ktx2' ? 'ktx2' : 'webp';
  const profileCfg = options.profile ? QUALITY_PROFILE_CONFIG[options.profile] : undefined;
  const baseMaxPx = resToMaxPx(res);
  const maxPx =
    textureFormat === 'ktx2'
      ? Math.min(baseMaxPx, profileCfg?.maxKtx2Tex ?? MAX_KTX2_DIMENSION)
      : Math.min(baseMaxPx, profileCfg?.maxTex ?? 4096);

  const texOutDir = path.join(outDir, id);
  await ensureDir(texOutDir);

  let totalBytes = 0;
  let textureCount = 0;
  const manifestFiles: AssetManifest['files'] = {};
  const warnings: string[] = [];
  let ktx2Meta: AssetKtx2Info | undefined;

  if (textureFormat === 'ktx2') {
    const requestedCodec: Ktx2Codec = options.codec ?? profileCfg?.ktx2Codec ?? 'uastc';
    const ktxTiers: Array<{ px: number; codec: Ktx2Codec; q: number; rdo: number }> = [
      {
        px: maxPx,
        codec: requestedCodec,
        q: profileCfg?.ktx2Quality ?? 128,
        rdo: profileCfg?.rdoQualityLevel ?? 1.0,
      },
    ];
    if (profileCfg) {
      if (requestedCodec === 'uastc') {
        ktxTiers.push({
          px: maxPx,
          codec: 'uastc',
          q: profileCfg.ktx2Quality,
          rdo: Math.max(2.5, profileCfg.rdoQualityLevel * 2.0),
        });
      }
      ktxTiers.push({
        px: Math.min(maxPx, 1024),
        codec: 'etc1s',
        q: 128,
        rdo: profileCfg.rdoQualityLevel,
      });
      ktxTiers.push({
        px: Math.min(maxPx, 512),
        codec: 'etc1s',
        q: 80,
        rdo: profileCfg.rdoQualityLevel,
      });
    }

    for (let tIdx = 0; tIdx < ktxTiers.length; tIdx++) {
      const tier = ktxTiers[tIdx];
      totalBytes = 0;
      textureCount = 0;
      const ktxOpts = {
        codec: tier.codec,
        qualityLevel: tier.q,
        rdoQualityLevel: tier.rdo,
        mipmaps: true,
        isYFlip: true,
      };
      if (diffBuf) {
        const filename = `${id}_diff.ktx2`;
        totalBytes += await convertToKtx2File(diffBuf, path.join(texOutDir, filename), tier.px, {
          ...ktxOpts,
          isSrgb: true,
          isNormalMap: false,
        });
        manifestFiles.diffuse = filename;
        textureCount++;
      }
      if (norGlBuf) {
        const filename = `${id}_nor_gl.ktx2`;
        totalBytes += await convertToKtx2File(norGlBuf, path.join(texOutDir, filename), tier.px, {
          ...ktxOpts,
          isSrgb: false,
          isNormalMap: true,
        });
        manifestFiles.normal = filename;
        textureCount++;
      } else if (norDxBuf) {
        const filename = `${id}_nor_gl.ktx2`;
        totalBytes += await convertNormalDxToGlKtx2File(
          norDxBuf,
          path.join(texOutDir, filename),
          tier.px,
          ktxOpts,
        );
        manifestFiles.normal = filename;
        textureCount++;
      }
      if (aoBuf || roughBuf || metalBuf) {
        const filename = `${id}_arm.ktx2`;
        totalBytes += await packArmToKtx2File(
          aoBuf,
          roughBuf,
          metalBuf,
          path.join(texOutDir, filename),
          tier.px,
          ktxOpts,
        );
        manifestFiles.arm = filename;
        textureCount++;
      }
      ktx2Meta = {
        codec: tier.codec,
        supercompression: tier.codec === 'uastc' ? 'zstd' : 'basislz',
        mipmaps: true,
      };
      if (!profileCfg || totalBytes <= profileCfg.budgetBytes || tIdx === ktxTiers.length - 1) {
        break;
      }
    }
    if (profileCfg && totalBytes > profileCfg.budgetBytes) {
      warnings.push(
        `Fetched KTX2 texture set (${(totalBytes / (1024 * 1024)).toFixed(2)} MB) exceeded ${profileCfg.profile} profile budget (${profileCfg.budgetMB} MB).`,
      );
    }
    await maybeEnsureBasisTranscoderForOutDir(texOutDir);
  } else {
    if (diffBuf) {
      const filename = `${id}_diff.webp`;
      totalBytes += await convertToWebp(diffBuf, path.join(texOutDir, filename), maxPx);
      manifestFiles.diffuse = filename;
      textureCount++;
    }

    if (norGlBuf) {
      const filename = `${id}_nor_gl.webp`;
      totalBytes += await convertToWebp(norGlBuf, path.join(texOutDir, filename), maxPx);
      manifestFiles.normal = filename;
      textureCount++;
    } else if (norDxBuf) {
      const filename = `${id}_nor_gl.webp`;
      totalBytes += await convertNormalDxToGlWebp(
        norDxBuf,
        path.join(texOutDir, filename),
        maxPx,
      );
      manifestFiles.normal = filename;
      textureCount++;
    }

    if (aoBuf || roughBuf || metalBuf) {
      const filename = `${id}_arm.webp`;
      totalBytes += await packArmToWebp(
        aoBuf,
        roughBuf,
        metalBuf,
        path.join(texOutDir, filename),
        maxPx,
      );
      manifestFiles.arm = filename;
      textureCount++;
    }
    if (profileCfg && totalBytes > profileCfg.budgetBytes) {
      warnings.push(
        `Fetched texture set (${(totalBytes / (1024 * 1024)).toFixed(2)} MB) exceeded ${profileCfg.profile} profile budget (${profileCfg.budgetMB} MB).`,
      );
    }
  }

  const manifest: AssetManifest = {
    id,
    source: 'ambientcg',
    type: 'texture',
    license: 'CC0',
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    ...(textureFormat === 'ktx2' && ktx2Meta ? { ktx2: ktx2Meta } : {}),
    files: manifestFiles,
    metrics: {
      totalBytes,
      textures: textureCount,
      resolution: picked.res,
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
  const manifestPath = path.join(texOutDir, `${id}.manifest.json`);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    status: 'OK',
    source: 'ambientcg',
    query: options.query,
    matchedId: id,
    manifestPath,
    outputDir: texOutDir,
    manifest,
    rawBytes: picked.bytes ?? zipBuffer.length,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export const ambientcgAdapter: AssetFetcherAdapter = {
  source: 'ambientcg',
  supportedTypes: ['texture', 'hdri'],
  requiredEnvVars: [],
  search: searchAmbientCg,
  fetch: fetchAmbientCg,
};
