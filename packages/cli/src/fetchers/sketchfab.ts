import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ingestAsset } from '../ingest.js';
import { QUALITY_PROFILE_CONFIG } from '../ktx2.js';
import {
  DEFAULT_MAX_DOWNLOAD_MB,
  DEFAULT_TIMEOUT_MS,
  DownloadTooLargeError,
  HttpStatusError,
  downloadBuffer,
  fetchJson,
  logProgress,
  resToMaxPx,
  sanitizeId,
  stemToken,
  tokenize,
} from '../polyhaven.js';
import type {
  AssetLicense,
  AssetType,
  FetchAlternative,
  FetchResult,
  FetchTooLargeResult,
  ScoredCandidate,
} from '../types.js';
import { extractZipToDir } from '../zip.js';
import type {
  AssetFetcherAdapter,
  ExternalFetchOptions,
  FetcherCandidate,
  FetcherSearchOptions,
  FetcherSearchResult,
} from './types.js';

const DEFAULT_SKETCHFAB_API_BASE = 'https://api.sketchfab.com/v3';
const MISSING_TOKEN_ERROR =
  'Missing SKETCHFAB_API_TOKEN environment variable for Sketchfab downloads. Generate a personal API token in Sketchfab Settings -> Password & API and export SKETCHFAB_API_TOKEN.';

interface SketchfabNamedItem {
  name?: string;
  slug?: string;
}

interface SketchfabModelRecord {
  uid: string;
  name?: string;
  tags?: Array<SketchfabNamedItem | string>;
  categories?: Array<SketchfabNamedItem | string>;
  license?: {
    slug?: string;
    label?: string;
  };
  viewCount?: number;
  likeCount?: number;
  thumbnails?: {
    images?: Array<{ url?: string; width?: number }>;
  };
  archives?: {
    gltf?: { size?: number };
    glb?: { size?: number };
  };
}

interface SketchfabSearchResponse {
  results?: SketchfabModelRecord[];
}

interface SketchfabDownloadRef {
  url?: string;
  size?: number;
  expires?: number;
}

interface SketchfabDownloadResponse {
  gltf?: SketchfabDownloadRef;
  glb?: SketchfabDownloadRef;
}

function getApiBase(env: NodeJS.ProcessEnv): string {
  const raw = env.SKETCHFAB_API_BASE?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_SKETCHFAB_API_BASE;
  return base.replace(/\/+$/, '');
}

function getToken(env: NodeJS.ProcessEnv): string | undefined {
  const t = env.SKETCHFAB_API_TOKEN?.trim();
  return t && t.length > 0 ? t : undefined;
}

function assertSketchfabType(type: AssetType): void {
  if (type !== 'model') {
    throw new Error(
      `Source "sketchfab" only supports --type model (received --type ${type}).`,
    );
  }
}

export function validateSketchfabCredentials(
  env: NodeJS.ProcessEnv,
  op: 'search' | 'download',
): void {
  if (op === 'download' && !getToken(env)) {
    throw new Error(MISSING_TOKEN_ERROR);
  }
}

function extractLabelList(
  items: Array<SketchfabNamedItem | string> | undefined,
): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      if (item.trim()) out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const val = item.name?.trim() || item.slug?.trim();
      if (val) out.push(val);
    }
  }
  return out;
}

function mapSketchfabLicense(record: SketchfabModelRecord): AssetLicense {
  const slug = (record.license?.slug ?? '').toLowerCase();
  const label = (record.license?.label ?? '').toLowerCase();
  if (
    slug === 'cc0' ||
    slug === 'public-domain' ||
    slug === 'cc0-1.0' ||
    label.includes('cc0') ||
    label.includes('public domain')
  ) {
    return 'CC0';
  }
  return 'custom';
}

function extractPreviewUrl(record: SketchfabModelRecord): string | undefined {
  const imgs = record.thumbnails?.images;
  if (!Array.isArray(imgs) || imgs.length === 0) return undefined;
  const sorted = [...imgs]
    .filter((img) => typeof img.url === 'string' && img.url.length > 0)
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return sorted[0]?.url;
}

function rankSketchfabModels(
  records: SketchfabModelRecord[],
  query: string,
): FetcherCandidate[] {
  const queryNorm = query.trim().toLowerCase();
  const queryTokens = tokenize(query, true);

  const scored = records.map((rec, idx) => {
    const id = rec.uid;
    const name = rec.name?.trim() || rec.uid;
    const categories = extractLabelList(rec.categories);
    const tags = extractLabelList(rec.tags);

    const nameTokens = new Set(tokenize(name, false).flatMap((t) => [t, stemToken(t)]));
    const tagTokens = new Set(tags.flatMap((v) => tokenize(v, false)).flatMap((t) => [t, stemToken(t)]));
    const catTokens = new Set(
      categories.flatMap((v) => tokenize(v, false)).flatMap((t) => [t, stemToken(t)]),
    );

    let score = 0;
    if (id.toLowerCase() === queryNorm || name.toLowerCase() === queryNorm) {
      score += 500;
    }
    for (const qt of queryTokens) {
      const qs = stemToken(qt);
      if (nameTokens.has(qt) || nameTokens.has(qs)) {
        score += 10;
      } else if (tagTokens.has(qt) || tagTokens.has(qs)) {
        score += 6;
      } else if (catTokens.has(qt) || catTokens.has(qs)) {
        score += 4;
      }
    }

    const likes = rec.likeCount ?? 0;
    const views = rec.viewCount ?? 0;
    const popBonus = Math.min(2.5, Math.log10(Math.max(1, likes * 5 + views * 0.05)) * 0.5);
    const orderTiebreak = Math.max(0, 0.5 - idx * 0.01);
    const totalScore = Math.round((score + popBonus + orderTiebreak) * 100) / 100;

    const estimatedBytes = rec.archives?.glb?.size ?? rec.archives?.gltf?.size;
    const previewUrl = extractPreviewUrl(rec);

    const candidate: FetcherCandidate = {
      id,
      name,
      source: 'sketchfab',
      type: 'model',
      license: mapSketchfabLicense(rec),
      score: totalScore,
      categories,
      tags,
      ...(previewUrl ? { previewUrl } : {}),
      ...(estimatedBytes !== undefined && Number.isFinite(estimatedBytes)
        ? { estimatedBytes }
        : {}),
    };
    return candidate;
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

function handleSketchfabHttpError(err: unknown): never {
  if (err instanceof HttpStatusError && (err.status === 401 || err.status === 403)) {
    throw new Error(
      `Sketchfab API authentication failed (HTTP ${err.status}). Check that SKETCHFAB_API_TOKEN is valid and has download permissions.`,
    );
  }
  throw err;
}

async function findModelFilesRecursive(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '__MACOSX' || entry.name.startsWith('._')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await findModelFilesRecursive(full)));
    } else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
        results.push(full);
      }
    }
  }
  return results;
}

async function locatePrimaryGltf(dir: string): Promise<string> {
  const files = await findModelFilesRecursive(dir);
  if (files.length === 0) {
    throw new Error('No .glb or .gltf file found inside downloaded Sketchfab archive');
  }
  files.sort((a, b) => {
    const aIsGlb = a.toLowerCase().endsWith('.glb') ? 0 : 1;
    const bIsGlb = b.toLowerCase().endsWith('.glb') ? 0 : 1;
    if (aIsGlb !== bIsGlb) return aIsGlb - bIsGlb;
    const aIsScene = path.basename(a).toLowerCase() === 'scene.gltf' ? 0 : 1;
    const bIsScene = path.basename(b).toLowerCase() === 'scene.gltf' ? 0 : 1;
    if (aIsScene !== bIsScene) return aIsScene - bIsScene;
    return a.split(path.sep).length - b.split(path.sep).length;
  });
  return files[0];
}

function isZipBuffer(buf: Buffer, url: string): boolean {
  if (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)
  ) {
    return true;
  }
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.zip');
  } catch {
    return url.toLowerCase().includes('.zip');
  }
}

function isGlbBuffer(buf: Buffer, url: string): boolean {
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x46546c67) {
    return true;
  }
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.glb');
  } catch {
    return false;
  }
}

function makeTooLargeResult(
  options: ExternalFetchOptions,
  id: string,
  totalBytes: number,
  maxDownloadMb: number,
  candidates: FetcherCandidate[],
): FetchTooLargeResult {
  const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;
  const alternatives: FetchAlternative[] = candidates
    .filter((c) => c.id !== id)
    .slice(0, 5)
    .map((c) => ({
      id: c.id,
      name: c.name,
      score: c.score,
      categories: c.categories,
    }));
  const message = `Asset "${id}" requires ${totalMB} MB, exceeding --max-download-mb ${maxDownloadMb}. Pick a smaller alternative or raise --max-download-mb.`;
  logProgress(`aborted "${id}": ${totalMB} MB > ${maxDownloadMb} MB cap`);
  return {
    status: 'TOO_LARGE',
    source: 'sketchfab',
    query: options.query,
    type: options.type,
    id,
    totalMB,
    maxDownloadMb,
    alternatives,
    message,
  };
}

export async function searchSketchfab(
  options: FetcherSearchOptions,
): Promise<FetcherSearchResult> {
  assertSketchfabType(options.type);
  const env = options.env ?? process.env;
  validateSketchfabCredentials(env, 'search');

  const base = getApiBase(env);
  const token = getToken(env);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 10)));

  const url = `${base}/search?type=models&q=${encodeURIComponent(options.query)}&downloadable=true&count=${limit}`;
  const headers: Record<string, string> = token
    ? { Authorization: `Token ${token}` }
    : {};

  let data: SketchfabSearchResponse;
  try {
    data = await fetchJson<SketchfabSearchResponse>(url, timeoutMs, {
      fetchImpl: options.fetchImpl,
      headers,
      sourceLabel: 'Sketchfab',
    });
  } catch (err) {
    handleSketchfabHttpError(err);
  }

  const results = Array.isArray(data.results) ? data.results : [];
  const candidates = rankSketchfabModels(results, options.query).slice(0, limit);

  return {
    status: 'OK',
    source: 'sketchfab',
    query: options.query,
    type: 'model',
    candidates,
  };
}

export async function fetchSketchfab(
  options: ExternalFetchOptions,
): Promise<FetchResult> {
  assertSketchfabType(options.type);
  const env = options.env ?? process.env;
  // Fast-fail BEFORE any HTTP call when SKETCHFAB_API_TOKEN is missing
  validateSketchfabCredentials(env, 'download');

  const token = getToken(env)!;
  const base = getApiBase(env);
  const res = options.res ?? '1k';
  const outDir = path.resolve(options.outDir);
  const maxDownloadMb = options.maxDownloadMb ?? DEFAULT_MAX_DOWNLOAD_MB;
  const maxDownloadBytes = maxDownloadMb * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl;

  const searchRes = await searchSketchfab({
    query: options.query,
    type: 'model',
    limit: 20,
    timeoutMs,
    cacheDir: options.cacheDir,
    env,
    fetchImpl,
  });

  if (searchRes.candidates.length === 0) {
    return {
      status: 'NO_MATCH',
      source: 'sketchfab',
      query: options.query,
      type: 'model',
      topCandidates: [] as ScoredCandidate[],
    };
  }

  const best = searchRes.candidates[0];
  const uid = best.id;

  let downloadInfo: SketchfabDownloadResponse;
  try {
    downloadInfo = await fetchJson<SketchfabDownloadResponse>(
      `${base}/models/${encodeURIComponent(uid)}/download`,
      timeoutMs,
      {
        fetchImpl,
        headers: { Authorization: `Token ${token}` },
        sourceLabel: 'Sketchfab',
      },
    );
  } catch (err) {
    handleSketchfabHttpError(err);
  }

  const ref = downloadInfo.glb?.url ? downloadInfo.glb : downloadInfo.gltf;
  if (!ref?.url) {
    throw new Error(`No downloadable glTF/GLB archive returned by Sketchfab for "${uid}"`);
  }

  const declaredSize =
    ref.size !== undefined && Number.isFinite(ref.size) && ref.size > 0
      ? ref.size
      : undefined;
  if (declaredSize !== undefined && declaredSize > maxDownloadBytes) {
    return makeTooLargeResult(
      options,
      uid,
      declaredSize,
      maxDownloadMb,
      searchRes.candidates,
    );
  }

  logProgress(
    `downloading Sketchfab model "${best.name}" (${uid})${declaredSize ? ` (${(declaredSize / (1024 * 1024)).toFixed(2)} MB)` : ''}...`,
  );

  // CRITICAL: Never send Authorization header to pre-signed CDN download URLs
  let archiveBuf: Buffer;
  try {
    archiveBuf = await downloadBuffer(ref.url, timeoutMs, {
      fetchImpl,
      maxBytes: maxDownloadBytes,
    });
  } catch (err) {
    if (err instanceof DownloadTooLargeError) {
      return makeTooLargeResult(
        options,
        uid,
        err.actualBytes,
        maxDownloadMb,
        searchRes.candidates,
      );
    }
    throw err;
  }

  const assetName = sanitizeId(best.name || uid);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-sketchfab-'));
  try {
    let inputPath: string;
    if (isZipBuffer(archiveBuf, ref.url)) {
      await extractZipToDir(archiveBuf, tmpDir);
      inputPath = await locatePrimaryGltf(tmpDir);
    } else if (isGlbBuffer(archiveBuf, ref.url)) {
      inputPath = path.join(tmpDir, `${assetName}.glb`);
      await fs.writeFile(inputPath, archiveBuf);
    } else {
      inputPath = path.join(tmpDir, `${assetName}.gltf`);
      await fs.writeFile(inputPath, archiveBuf);
    }

    const profileCfg = options.profile ? QUALITY_PROFILE_CONFIG[options.profile] : undefined;
    const isKtx2 = Boolean(options.ktx2 || options.format === 'ktx2');
    const maxTexForModel = profileCfg
      ? Math.min(resToMaxPx(res), isKtx2 ? profileCfg.maxKtx2Tex : profileCfg.maxTex)
      : resToMaxPx(res);

    const ingestRes = await ingestAsset({
      inputPath,
      outDir,
      name: assetName,
      height: options.height,
      maxTris: options.maxTris ?? profileCfg?.maxTris ?? 12000,
      maxTex: maxTexForModel,
      mood: options.mood,
      nodeName: options.nodeName,
      largestMesh: options.largestMesh,
      unlockBorder: options.unlockBorder,
      source: 'sketchfab',
      license: best.license,
      resolution: res,
      profile: options.profile,
      format: options.format,
      ktx2: options.ktx2,
      codec: options.codec,
    });

    return {
      status: 'OK',
      source: 'sketchfab',
      query: options.query,
      matchedId: ingestRes.manifest.id,
      manifestPath: ingestRes.manifestPath,
      outputDir: outDir,
      manifest: ingestRes.manifest,
      rawBytes: declaredSize ?? archiveBuf.length,
      beforeTriangles: ingestRes.before.triangles,
      ...(ingestRes.warnings ? { warnings: ingestRes.warnings } : {}),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export const sketchfabAdapter: AssetFetcherAdapter = {
  source: 'sketchfab',
  supportedTypes: ['model'],
  requiredEnvVars: ['SKETCHFAB_API_TOKEN'],
  validateCredentials: validateSketchfabCredentials,
  search: searchSketchfab,
  fetch: fetchSketchfab,
};
