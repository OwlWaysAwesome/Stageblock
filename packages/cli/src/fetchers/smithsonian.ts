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

const DEFAULT_SMITHSONIAN_API_BASE = 'https://api.si.edu/openaccess/api/v1.0';

interface SmithsonianAttributeMap {
  MODEL_FILE_TYPE?: string;
  DRACO_COMPRESSED?: boolean | string;
  FILE_SIZE?: number | string;
  UNITS?: string;
}

interface SmithsonianResource {
  url?: string;
  name?: string;
  filename?: string;
  type?: string;
  label?: string;
  attributes?: SmithsonianAttributeMap | SmithsonianAttributeMap[];
  MODEL_FILE_TYPE?: string;
  DRACO_COMPRESSED?: boolean | string;
  FILE_SIZE?: number | string;
}

interface SmithsonianMediaEntry {
  type?: string;
  content?: string;
  thumbnail?: string;
  usage?: {
    access?: string;
  };
  resources?: SmithsonianResource[];
}

interface SmithsonianRow {
  id?: string;
  title?: string;
  unitCode?: string;
  online_media?: {
    media?: SmithsonianMediaEntry[];
  };
  content?: {
    descriptiveNonRepeating?: {
      title?: { content?: string };
      metadata_usage?: { access?: string };
      online_media?: {
        media?: SmithsonianMediaEntry[];
      };
    };
    indexedStructured?: {
      topic?: string[];
      object_type?: string[];
      name?: string[];
    };
  };
}

interface SmithsonianSearchResponse {
  status?: number;
  response?: {
    rowCount?: number;
    rows?: SmithsonianRow[];
  };
  rows?: SmithsonianRow[];
}

interface SelectedSmithsonianResource {
  url: string;
  modelFileType: 'glb' | 'gltf';
  fileSize?: number;
  isZipHint: boolean;
}

interface RankedSmithsonianItem {
  candidate: FetcherCandidate;
  resource: SelectedSmithsonianResource;
}

function getApiBase(env: NodeJS.ProcessEnv): string {
  const raw = env.SMITHSONIAN_API_BASE?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_SMITHSONIAN_API_BASE;
  return base.replace(/\/+$/, '');
}

function getApiKey(env: NodeJS.ProcessEnv): string {
  const key = env.SMITHSONIAN_API_KEY?.trim();
  return key && key.length > 0 ? key : 'DEMO_KEY';
}

function assertSmithsonianType(type: AssetType): void {
  if (type !== 'model') {
    throw new Error(
      `Source "smithsonian" only supports --type model (received --type ${type}).`,
    );
  }
}

export function validateSmithsonianCredentials(
  env: NodeJS.ProcessEnv,
  _op: 'search' | 'download',
): void {
  if (env.SMITHSONIAN_REQUIRE_API_KEY === '1' && !env.SMITHSONIAN_API_KEY?.trim()) {
    throw new Error(
      'Missing SMITHSONIAN_API_KEY environment variable (required because SMITHSONIAN_REQUIRE_API_KEY=1). Obtain an api.data.gov key and export SMITHSONIAN_API_KEY.',
    );
  }
}

function handleSmithsonianHttpError(err: unknown): never {
  if (
    err instanceof HttpStatusError &&
    (err.status === 401 || err.status === 403 || err.status === 429)
  ) {
    throw new Error(
      `Smithsonian Open Access API error (HTTP ${err.status}). Set or check SMITHSONIAN_API_KEY (api.data.gov key) to resolve authentication or rate-limit errors.`,
    );
  }
  throw err;
}

function mergeResourceAttributes(res: SmithsonianResource): SmithsonianAttributeMap {
  const merged: SmithsonianAttributeMap = {
    MODEL_FILE_TYPE: res.MODEL_FILE_TYPE,
    DRACO_COMPRESSED: res.DRACO_COMPRESSED,
    FILE_SIZE: res.FILE_SIZE,
  };
  if (Array.isArray(res.attributes)) {
    for (const item of res.attributes) {
      if (!item || typeof item !== 'object') continue;
      if (item.MODEL_FILE_TYPE !== undefined) merged.MODEL_FILE_TYPE = item.MODEL_FILE_TYPE;
      if (item.DRACO_COMPRESSED !== undefined) merged.DRACO_COMPRESSED = item.DRACO_COMPRESSED;
      if (item.FILE_SIZE !== undefined) merged.FILE_SIZE = item.FILE_SIZE;
    }
  } else if (res.attributes && typeof res.attributes === 'object') {
    if (res.attributes.MODEL_FILE_TYPE !== undefined) {
      merged.MODEL_FILE_TYPE = res.attributes.MODEL_FILE_TYPE;
    }
    if (res.attributes.DRACO_COMPRESSED !== undefined) {
      merged.DRACO_COMPRESSED = res.attributes.DRACO_COMPRESSED;
    }
    if (res.attributes.FILE_SIZE !== undefined) {
      merged.FILE_SIZE = res.attributes.FILE_SIZE;
    }
  }
  return merged;
}

function isDracoTrue(val: boolean | string | undefined): boolean {
  if (val === true) return true;
  if (typeof val === 'string' && val.trim().toLowerCase() === 'true') return true;
  return false;
}

function parseOptionalFileSize(val: number | string | undefined): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function selectPreferredResource(
  mediaEntries: SmithsonianMediaEntry[],
): { resource: SelectedSmithsonianResource; media: SmithsonianMediaEntry } | null {
  const candidates: Array<{
    resource: SelectedSmithsonianResource;
    media: SmithsonianMediaEntry;
    priority: number;
  }> = [];

  for (const media of mediaEntries) {
    const isVoyager = media.type === '3d_voyager';
    const resources = Array.isArray(media.resources) ? media.resources : [];
    if (!isVoyager && resources.length === 0) continue;

    for (const rawRes of resources) {
      const url = rawRes.url?.trim();
      if (!url) continue;

      const attrs = mergeResourceAttributes(rawRes);
      if (isDracoTrue(attrs.DRACO_COMPRESSED)) {
        continue;
      }

      const rawType = (attrs.MODEL_FILE_TYPE ?? '').trim().toLowerCase();
      const nameHint = (rawRes.filename ?? rawRes.name ?? rawRes.label ?? url).toLowerCase();
      const resTypeHint = (rawRes.type ?? '').toLowerCase();

      let modelFileType: 'glb' | 'gltf' | null = null;
      if (rawType === 'glb') {
        modelFileType = 'glb';
      } else if (rawType === 'gltf') {
        modelFileType = 'gltf';
      } else if (!rawType) {
        if (nameHint.includes('.glb') || resTypeHint === 'glb') {
          modelFileType = 'glb';
        } else if (
          nameHint.includes('.gltf') ||
          resTypeHint === 'gltf' ||
          nameHint.includes('gltf')
        ) {
          modelFileType = 'gltf';
        }
      }

      if (!modelFileType) continue;

      const fileSize = parseOptionalFileSize(attrs.FILE_SIZE);
      const isZipHint = nameHint.endsWith('.zip') || url.toLowerCase().includes('.zip');
      const priority = modelFileType === 'glb' ? 2 : 1;

      candidates.push({
        resource: {
          url,
          modelFileType,
          ...(fileSize !== undefined ? { fileSize } : {}),
          isZipHint,
        },
        media,
        priority,
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  return { resource: candidates[0].resource, media: candidates[0].media };
}

function extractMediaEntries(row: SmithsonianRow): SmithsonianMediaEntry[] {
  const fromDnr = row.content?.descriptiveNonRepeating?.online_media?.media;
  if (Array.isArray(fromDnr)) return fromDnr;
  const fromTop = row.online_media?.media;
  if (Array.isArray(fromTop)) return fromTop;
  return [];
}

function rankSmithsonianRows(
  rows: SmithsonianRow[],
  query: string,
): RankedSmithsonianItem[] {
  const queryNorm = query.trim().toLowerCase();
  const queryTokens = tokenize(query, true);

  const items: RankedSmithsonianItem[] = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const mediaEntries = extractMediaEntries(row);
    const selected = selectPreferredResource(mediaEntries);
    if (!selected) continue;

    const id = row.id?.trim() || `si_model_${idx}`;
    const name =
      row.title?.trim() ||
      row.content?.descriptiveNonRepeating?.title?.content?.trim() ||
      id;

    const structured = row.content?.indexedStructured;
    const categories = Array.isArray(structured?.object_type)
      ? structured.object_type.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];
    const tags = Array.isArray(structured?.topic)
      ? structured.topic.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];

    const usageAccess = (
      selected.media.usage?.access ??
      row.content?.descriptiveNonRepeating?.metadata_usage?.access ??
      ''
    )
      .trim()
      .toLowerCase();
    const license: AssetLicense = usageAccess === 'cc0' ? 'CC0' : 'custom';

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

    const formatBonus = selected.resource.modelFileType === 'glb' ? 1.0 : 0.2;
    const orderTiebreak = Math.max(0, 0.5 - idx * 0.01);
    const totalScore = Math.round((score + formatBonus + orderTiebreak) * 100) / 100;

    items.push({
      candidate: {
        id,
        name,
        source: 'smithsonian',
        type: 'model',
        license,
        score: totalScore,
        categories,
        tags,
        downloadUrl: selected.resource.url,
        ...(selected.media.thumbnail ? { previewUrl: selected.media.thumbnail } : {}),
        ...(selected.resource.fileSize !== undefined
          ? { estimatedBytes: selected.resource.fileSize }
          : {}),
      },
      resource: selected.resource,
    });
  }

  items.sort((a, b) => b.candidate.score - a.candidate.score);
  return items;
}

async function querySmithsonian(
  options: FetcherSearchOptions,
): Promise<RankedSmithsonianItem[]> {
  assertSmithsonianType(options.type);
  const env = options.env ?? process.env;
  validateSmithsonianCredentials(env, 'search');

  const base = getApiBase(env);
  const apiKey = getApiKey(env);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 10)));

  const qParam = `online_media_type:"3D Models" AND (${options.query})`;
  const url = `${base}/search?q=${encodeURIComponent(qParam)}&rows=${limit}&api_key=${encodeURIComponent(apiKey)}`;

  let data: SmithsonianSearchResponse;
  try {
    data = await fetchJson<SmithsonianSearchResponse>(url, timeoutMs, {
      fetchImpl: options.fetchImpl,
      sourceLabel: 'Smithsonian',
    });
  } catch (err) {
    handleSmithsonianHttpError(err);
  }

  const rows = data.response?.rows ?? data.rows ?? [];
  return rankSmithsonianRows(Array.isArray(rows) ? rows : [], options.query);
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
    throw new Error('No .glb or .gltf file found inside downloaded Smithsonian archive');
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

function isZipBuffer(buf: Buffer, url: string, isZipHint: boolean): boolean {
  if (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)
  ) {
    return true;
  }
  if (isZipHint) return true;
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.zip');
  } catch {
    return false;
  }
}

function makeTooLargeResult(
  options: ExternalFetchOptions,
  id: string,
  totalBytes: number,
  maxDownloadMb: number,
  items: RankedSmithsonianItem[],
): FetchTooLargeResult {
  const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;
  const alternatives: FetchAlternative[] = items
    .filter((item) => item.candidate.id !== id)
    .slice(0, 5)
    .map((item) => ({
      id: item.candidate.id,
      name: item.candidate.name,
      score: item.candidate.score,
      categories: item.candidate.categories,
    }));
  const message = `Asset "${id}" requires ${totalMB} MB, exceeding --max-download-mb ${maxDownloadMb}. Pick a smaller alternative or raise --max-download-mb.`;
  logProgress(`aborted "${id}": ${totalMB} MB > ${maxDownloadMb} MB cap`);
  return {
    status: 'TOO_LARGE',
    source: 'smithsonian',
    query: options.query,
    type: options.type,
    id,
    totalMB,
    maxDownloadMb,
    alternatives,
    message,
  };
}

export async function searchSmithsonian(
  options: FetcherSearchOptions,
): Promise<FetcherSearchResult> {
  assertSmithsonianType(options.type);
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 10)));
  const items = await querySmithsonian(options);

  return {
    status: 'OK',
    source: 'smithsonian',
    query: options.query,
    type: 'model',
    candidates: items.slice(0, limit).map((item) => item.candidate),
  };
}

export async function fetchSmithsonian(
  options: ExternalFetchOptions,
): Promise<FetchResult> {
  assertSmithsonianType(options.type);
  const env = options.env ?? process.env;
  validateSmithsonianCredentials(env, 'download');

  const res = options.res ?? '1k';
  const outDir = path.resolve(options.outDir);
  const maxDownloadMb = options.maxDownloadMb ?? DEFAULT_MAX_DOWNLOAD_MB;
  const maxDownloadBytes = maxDownloadMb * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl;

  const items = await querySmithsonian({
    query: options.query,
    type: 'model',
    limit: 20,
    timeoutMs,
    cacheDir: options.cacheDir,
    env,
    fetchImpl,
  });

  if (items.length === 0) {
    return {
      status: 'NO_MATCH',
      source: 'smithsonian',
      query: options.query,
      type: 'model',
      topCandidates: [] as ScoredCandidate[],
    };
  }

  const best = items[0];
  const { candidate, resource } = best;

  if (resource.fileSize !== undefined && resource.fileSize > maxDownloadBytes) {
    return makeTooLargeResult(
      options,
      candidate.id,
      resource.fileSize,
      maxDownloadMb,
      items,
    );
  }

  logProgress(
    `downloading Smithsonian model "${candidate.name}" (${candidate.id})${resource.fileSize ? ` (${(resource.fileSize / (1024 * 1024)).toFixed(2)} MB)` : ''}...`,
  );

  let modelBuf: Buffer;
  try {
    modelBuf = await downloadBuffer(resource.url, timeoutMs, {
      fetchImpl,
      maxBytes: maxDownloadBytes,
    });
  } catch (err) {
    if (err instanceof DownloadTooLargeError) {
      return makeTooLargeResult(
        options,
        candidate.id,
        err.actualBytes,
        maxDownloadMb,
        items,
      );
    }
    handleSmithsonianHttpError(err);
  }

  const assetName = sanitizeId(candidate.name || candidate.id);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-smithsonian-'));
  try {
    let inputPath: string;
    if (isZipBuffer(modelBuf, resource.url, resource.isZipHint)) {
      await extractZipToDir(modelBuf, tmpDir);
      inputPath = await locatePrimaryGltf(tmpDir);
    } else if (
      resource.modelFileType === 'glb' ||
      (modelBuf.length >= 4 && modelBuf.readUInt32LE(0) === 0x46546c67)
    ) {
      inputPath = path.join(tmpDir, `${assetName}.glb`);
      await fs.writeFile(inputPath, modelBuf);
    } else {
      inputPath = path.join(tmpDir, `${assetName}.gltf`);
      await fs.writeFile(inputPath, modelBuf);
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
      source: 'smithsonian',
      license: candidate.license,
      resolution: res,
      profile: options.profile,
      format: options.format,
      ktx2: options.ktx2,
      codec: options.codec,
    });

    return {
      status: 'OK',
      source: 'smithsonian',
      query: options.query,
      matchedId: ingestRes.manifest.id,
      manifestPath: ingestRes.manifestPath,
      outputDir: outDir,
      manifest: ingestRes.manifest,
      rawBytes: resource.fileSize ?? modelBuf.length,
      beforeTriangles: ingestRes.before.triangles,
      ...(ingestRes.warnings ? { warnings: ingestRes.warnings } : {}),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export const smithsonianAdapter: AssetFetcherAdapter = {
  source: 'smithsonian',
  supportedTypes: ['model'],
  requiredEnvVars: [],
  validateCredentials: validateSmithsonianCredentials,
  search: searchSmithsonian,
  fetch: fetchSmithsonian,
};
