import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ingestAsset } from './ingest.js';
import type {
  AssetManifest,
  AssetType,
  FetchResult,
  MoodPreset,
  ScoredCandidate,
} from './types.js';

const POLYHAVEN_API = 'https://api.polyhaven.com';
const USER_AGENT = 'Stagecraft-CLI/0.1';
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;

export interface FetchOptions {
  query: string;
  type: AssetType;
  res?: '1k' | '2k';
  outDir: string;
  maxTris?: number;
  height?: number;
  mood?: MoodPreset;
  cacheDir?: string;
}

export interface PolyHavenCatalogEntry {
  name: string;
  type: number;
  categories?: string[];
  tags?: string[];
  download_count?: number;
  date_published?: number;
}

export type PolyHavenCatalog = Record<string, PolyHavenCatalogEntry>;

interface PolyHavenFileRef {
  url: string;
  size: number;
  md5?: string;
  include?: Record<string, { url: string; size: number; md5?: string }>;
}

type PolyHavenFilesResponse = Record<
  string,
  Record<string, Record<string, PolyHavenFileRef>>
>;

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'with',
  'and',
  'or',
  'for',
  'in',
  'on',
  'to',
  'by',
  'from',
  'at',
  '3d',
  'pbr',
  'cc0',
  'asset',
]);

const STEM_ALIASES: Record<string, string> = {
  wooden: 'wood',
  mossy: 'moss',
  rocky: 'rock',
  stony: 'stone',
  golden: 'gold',
  metallic: 'metal',
  rusty: 'rust',
  dusty: 'dust',
  grassy: 'grass',
  sandy: 'sand',
  snowy: 'snow',
  muddy: 'mud',
  icy: 'ice',
  dirty: 'dirt',
  leafy: 'leaf',
  leaves: 'leaf',
  weathered: 'weather',
  bricks: 'brick',
  cobbles: 'cobble',
  cobblestones: 'cobblestone',
  paving: 'pave',
};

export function stemToken(raw: string): string {
  const t = raw.toLowerCase();
  if (STEM_ALIASES[t]) return STEM_ALIASES[t];
  if (t.length <= 3 || /^\d+$/.test(t)) return t;
  if (t.length > 4 && t.endsWith('ies')) {
    return t.slice(0, -3) + 'y';
  }
  if (
    t.length > 4 &&
    (t.endsWith('ches') ||
      t.endsWith('shes') ||
      t.endsWith('xes') ||
      t.endsWith('zes') ||
      t.endsWith('sses'))
  ) {
    return t.slice(0, -2);
  }
  if (
    t.length > 3 &&
    t.endsWith('s') &&
    !t.endsWith('ss') &&
    !t.endsWith('us') &&
    !t.endsWith('is')
  ) {
    return t.slice(0, -1);
  }
  return t;
}

export function tokenize(input: string, filterStops = true): string[] {
  const parts = input
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!filterStops) return parts;
  const filtered = parts.filter((p) => !STOP_WORDS.has(p));
  return filtered.length > 0 ? filtered : parts;
}

function buildTokenSet(values: string[]): Set<string> {
  const set = new Set<string>();
  for (const v of values) {
    for (const tok of tokenize(v, false)) {
      set.add(tok);
      set.add(stemToken(tok));
    }
  }
  return set;
}

function fuzzyMatchSet(qs: string, set: Set<string>): boolean {
  if (qs.length < 4) return false;
  for (const ct of set) {
    if (ct.length < 4) continue;
    const minLen = Math.min(qs.length, ct.length);
    const maxLen = Math.max(qs.length, ct.length);
    if (minLen / maxLen >= 0.65 && (ct.startsWith(qs) || qs.startsWith(ct))) {
      return true;
    }
    if (ct.endsWith(qs) && qs.length >= 4) {
      return true;
    }
  }
  return false;
}

export interface RankEvaluation {
  matched: boolean;
  best?: ScoredCandidate;
  topCandidates: ScoredCandidate[];
}

export function rankCatalog(
  catalog: PolyHavenCatalog,
  query: string,
  type: AssetType,
): RankEvaluation {
  const normId = query
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const normName = query.trim().toLowerCase();
  const queryTokens = tokenize(query, true);

  if (queryTokens.length === 0) {
    return { matched: false, topCandidates: [] };
  }

  // Exact ID fast-path
  if (catalog[normId]) {
    const entry = catalog[normId];
    const best: ScoredCandidate = {
      id: normId,
      name: entry.name ?? normId,
      score: 1000,
      matchedTokens: queryTokens,
      categories: entry.categories ?? [],
      tags: entry.tags ?? [],
    };
    return { matched: true, best, topCandidates: [best] };
  }

  // Determine the head noun token (last non-numeric token in query)
  const nonNumericTokens = queryTokens.filter((t) => !/^\d+$/.test(t));
  const headToken =
    nonNumericTokens.length > 0
      ? nonNumericTokens[nonNumericTokens.length - 1]
      : queryTokens[queryTokens.length - 1];

  interface InternalScored extends ScoredCandidate {
    rawScore: number;
    exactName: boolean;
    directHits: number;
    strongHits: number;
    headMatched: boolean;
    coverage: number;
  }

  const scored: InternalScored[] = [];

  for (const [id, entry] of Object.entries(catalog)) {
    const name = entry.name ?? id;
    const exactName = name.toLowerCase() === normName;
    const idTokens = buildTokenSet([id]);
    const nameTokens = buildTokenSet([name]);
    const tagTokens = buildTokenSet(entry.tags ?? []);
    const catTokens = buildTokenSet(entry.categories ?? []);

    let rawScore = exactName ? 500 : 0;
    const matchedTokens: string[] = [];
    let directHits = 0;
    let strongHits = 0;
    let headMatched = exactName;

    for (const qt of queryTokens) {
      const qs = stemToken(qt);
      let tokScore = 0;
      let isDirect = false;
      let isStrong = false;

      if (idTokens.has(qt) || idTokens.has(qs) || nameTokens.has(qt) || nameTokens.has(qs)) {
        tokScore = 10;
        isDirect = true;
        isStrong = true;
      } else if (tagTokens.has(qt) || tagTokens.has(qs)) {
        tokScore = 6;
        isStrong = true;
      } else if (fuzzyMatchSet(qs, idTokens) || fuzzyMatchSet(qs, nameTokens)) {
        tokScore = 5;
        isDirect = true;
        isStrong = true;
      } else if (catTokens.has(qt) || catTokens.has(qs)) {
        tokScore = 4;
      } else if (fuzzyMatchSet(qs, tagTokens)) {
        tokScore = 3;
        isStrong = true;
      }

      if (tokScore > 0) {
        rawScore += tokScore;
        matchedTokens.push(qt);
        if (isDirect) directHits++;
        if (isStrong) strongHits++;
        if (qt === headToken && isStrong) {
          headMatched = true;
        }
      }
    }

    if (rawScore <= 0) continue;

    const coverage = matchedTokens.length / queryTokens.length;
    const downloads = entry.download_count ?? 0;
    const popBonus = Math.min(1.5, Math.log10(Math.max(1, downloads)) * 0.25);
    const totalScore = Math.round((rawScore + coverage * 4 + popBonus) * 100) / 100;

    scored.push({
      id,
      name,
      score: totalScore,
      rawScore,
      matchedTokens,
      categories: entry.categories ?? [],
      tags: entry.tags ?? [],
      exactName,
      directHits,
      strongHits,
      headMatched,
      coverage,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const topCandidates: ScoredCandidate[] = scored.slice(0, 5).map((s) => ({
    id: s.id,
    name: s.name,
    score: s.score,
    matchedTokens: s.matchedTokens,
    categories: s.categories,
    tags: s.tags,
  }));

  const top = scored[0];
  if (!top) {
    return { matched: false, topCandidates: [] };
  }

  if (top.exactName) {
    return { matched: true, best: topCandidates[0], topCandidates };
  }

  if (type === 'model') {
    // STRICT confidence cutoff for models so unrelated props are never returned
    const n = queryTokens.length;
    let confident = false;
    if (n === 1) {
      confident = top.strongHits === 1 && top.rawScore >= 6;
    } else if (n === 2) {
      confident = top.headMatched && top.coverage === 1 && top.rawScore >= 12;
    } else {
      confident =
        top.headMatched &&
        top.coverage >= 0.66 &&
        top.directHits >= 1 &&
        top.rawScore >= 14;
    }
    if (!confident) {
      return { matched: false, topCandidates };
    }
  } else {
    // For HDRIs and textures, still require at least one real match
    if (top.rawScore < 4) {
      return { matched: false, topCandidates };
    }
  }

  return { matched: true, best: topCandidates[0], topCandidates };
}

async function resolveCacheDir(override?: string): Promise<string> {
  if (override) {
    await fs.mkdir(override, { recursive: true });
    return override;
  }
  const cwdCache = path.join(process.cwd(), '.stagecraft', 'cache');
  try {
    await fs.mkdir(cwdCache, { recursive: true });
    return cwdCache;
  } catch {
    const homeCache = path.join(os.homedir(), '.stagecraft', 'cache');
    await fs.mkdir(homeCache, { recursive: true });
    return homeCache;
  }
}

async function readCachedJson<T>(filePath: string, ttlMs: number): Promise<T | null> {
  try {
    const stat = await fs.stat(filePath);
    if (Date.now() - stat.mtimeMs > ttlMs) return null;
    const text = await fs.readFile(filePath, 'utf8');
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Poly Haven API error (${res.status}) for ${url}`);
  }
  return (await res.json()) as T;
}

async function downloadToCache(url: string, cacheFilePath: string): Promise<string> {
  try {
    const stat = await fs.stat(cacheFilePath);
    if (stat.size > 0) return cacheFilePath;
  } catch {
    // cache miss
  }

  await fs.mkdir(path.dirname(cacheFilePath), { recursive: true });
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Failed to download ${url} (${res.status})`);
  }
  const arrBuf = await res.arrayBuffer();
  const tmpPath = `${cacheFilePath}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(tmpPath, Buffer.from(arrBuf));
  await fs.rename(tmpPath, cacheFilePath);
  return cacheFilePath;
}

function apiTypeParam(type: AssetType): 'hdris' | 'textures' | 'models' {
  switch (type) {
    case 'hdri':
      return 'hdris';
    case 'texture':
      return 'textures';
    case 'model':
      return 'models';
  }
}

async function getCatalog(type: AssetType, cacheDir: string): Promise<PolyHavenCatalog> {
  const t = apiTypeParam(type);
  const cacheFile = path.join(cacheDir, `catalog-${t}.json`);
  const cached = await readCachedJson<PolyHavenCatalog>(cacheFile, CATALOG_TTL_MS);
  if (cached) return cached;

  const data = await fetchJson<PolyHavenCatalog>(`${POLYHAVEN_API}/assets?t=${t}`);
  await fs.writeFile(cacheFile, JSON.stringify(data), 'utf8');
  return data;
}

async function getAssetFiles(id: string, cacheDir: string): Promise<PolyHavenFilesResponse> {
  const cacheFile = path.join(cacheDir, `files-${id}.json`);
  const cached = await readCachedJson<PolyHavenFilesResponse>(cacheFile, CATALOG_TTL_MS);
  if (cached) return cached;

  const data = await fetchJson<PolyHavenFilesResponse>(`${POLYHAVEN_API}/files/${id}`);
  await fs.writeFile(cacheFile, JSON.stringify(data), 'utf8');
  return data;
}

function pickResolution<T>(
  byRes: Record<string, T> | undefined,
  preferred: '1k' | '2k',
): { res: string; value: T } | null {
  if (!byRes) return null;
  const order = preferred === '2k' ? ['2k', '1k', '4k'] : ['1k', '2k', '4k'];
  for (const r of order) {
    if (byRes[r]) return { res: r, value: byRes[r] };
  }
  const firstKey = Object.keys(byRes)[0];
  return firstKey ? { res: firstKey, value: byRes[firstKey] } : null;
}

function pickTextureFormat(
  byFmt: Record<string, PolyHavenFileRef> | undefined,
): { ext: string; ref: PolyHavenFileRef } | null {
  if (!byFmt) return null;
  for (const ext of ['jpg', 'png', 'webp']) {
    if (byFmt[ext]) return { ext, ref: byFmt[ext] };
  }
  const firstKey = Object.keys(byFmt)[0];
  return firstKey ? { ext: firstKey, ref: byFmt[firstKey] } : null;
}

function findMapByKeys(
  files: PolyHavenFilesResponse,
  keys: string[],
  preferredRes: '1k' | '2k',
): { res: string; ext: string; ref: PolyHavenFileRef } | null {
  for (const k of keys) {
    const mapObj = files[k];
    if (!mapObj) continue;
    const pickedRes = pickResolution(mapObj, preferredRes);
    if (!pickedRes) continue;
    const pickedFmt = pickTextureFormat(pickedRes.value);
    if (pickedFmt) {
      return { res: pickedRes.res, ext: pickedFmt.ext, ref: pickedFmt.ref };
    }
  }
  return null;
}

function resToMaxPx(res: string): number {
  if (res === '2k') return 2048;
  if (res === '4k') return 4096;
  return 1024;
}

async function convertToWebp(
  inputPath: string,
  outputPath: string,
  maxPx: number,
): Promise<number> {
  await sharp(inputPath)
    .resize(maxPx, maxPx, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, lossless: false })
    .toFile(outputPath);
  const stat = await fs.stat(outputPath);
  return stat.size;
}

async function packArmToWebp(
  aoPath: string | null,
  roughPath: string | null,
  metalPath: string | null,
  outputPath: string,
  maxPx: number,
): Promise<number> {
  const refPath = roughPath ?? aoPath ?? metalPath;
  if (!refPath) throw new Error('No ARM fallback source textures available');

  const meta = await sharp(refPath).metadata();
  const srcW = meta.width ?? maxPx;
  const srcH = meta.height ?? maxPx;
  const scale = Math.min(1, maxPx / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const pixelCount = width * height;

  const extractGray = async (
    filePath: string | null,
    defaultVal: number,
  ): Promise<Uint8Array> => {
    if (!filePath) {
      return new Uint8Array(pixelCount).fill(defaultVal);
    }
    const buf = await sharp(filePath)
      .resize(width, height, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer();
    return new Uint8Array(buf.buffer, buf.byteOffset, pixelCount);
  };

  const [ao, rough, metal] = await Promise.all([
    extractGray(aoPath, 255),
    extractGray(roughPath, 200),
    extractGray(metalPath, 0),
  ]);

  const rgb = Buffer.allocUnsafe(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    rgb[i * 3] = ao[i];
    rgb[i * 3 + 1] = rough[i];
    rgb[i * 3 + 2] = metal[i];
  }

  await sharp(rgb, { raw: { width, height, channels: 3 } })
    .webp({ quality: 82, lossless: false })
    .toFile(outputPath);

  const stat = await fs.stat(outputPath);
  return stat.size;
}

export async function fetchAsset(options: FetchOptions): Promise<FetchResult> {
  const res = options.res ?? '1k';
  const outDir = path.resolve(options.outDir);
  const cacheDir = await resolveCacheDir(options.cacheDir);

  const catalog = await getCatalog(options.type, cacheDir);
  const ranking = rankCatalog(catalog, options.query, options.type);

  if (!ranking.matched || !ranking.best) {
    return {
      status: 'NO_MATCH',
      query: options.query,
      type: options.type,
      topCandidates: ranking.topCandidates,
    };
  }

  const id = ranking.best.id;
  const files = await getAssetFiles(id, cacheDir);

  if (options.type === 'hdri') {
    const pickedRes = pickResolution(files.hdri, res);
    if (!pickedRes) {
      throw new Error(`No HDRI files found for Poly Haven asset "${id}"`);
    }
    const fmt = pickedRes.value.hdr ? 'hdr' : pickedRes.value.exr ? 'exr' : null;
    if (!fmt) {
      throw new Error(`No .hdr or .exr format found for HDRI "${id}" at ${pickedRes.res}`);
    }
    const ref = pickedRes.value[fmt];
    const cachedFile = await downloadToCache(
      ref.url,
      path.join(cacheDir, 'downloads', id, `${id}_${pickedRes.res}.${fmt}`),
    );

    await fs.mkdir(outDir, { recursive: true });
    const hdriFilename = `${id}.${fmt}`;
    const destPath = path.join(outDir, hdriFilename);
    await fs.copyFile(cachedFile, destPath);

    const stat = await fs.stat(destPath);
    const manifest: AssetManifest = {
      id,
      source: 'polyhaven',
      type: 'hdri',
      license: 'CC0',
      files: {
        hdri: hdriFilename,
      },
      metrics: {
        totalBytes: stat.size,
        resolution: pickedRes.res,
      },
    };
    const manifestPath = path.join(outDir, `${id}.manifest.json`);
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    return {
      status: 'OK',
      query: options.query,
      matchedId: id,
      manifestPath,
      outputDir: outDir,
      manifest,
      rawBytes: ref.size ?? stat.size,
    };
  }

  if (options.type === 'texture') {
    const texOutDir = path.join(outDir, id);
    await fs.mkdir(texOutDir, { recursive: true });
    const maxPx = resToMaxPx(res);

    const diffMap = findMapByKeys(files, ['Diffuse', 'diff', 'col', 'albedo'], res);
    const norMap = findMapByKeys(files, ['nor_gl', 'Nor_GL', 'Normal'], res);
    const armMap = findMapByKeys(files, ['arm', 'ARM'], res);

    if (!diffMap && !norMap && !armMap) {
      throw new Error(`No PBR texture maps found for Poly Haven asset "${id}"`);
    }

    const actualRes = diffMap?.res ?? norMap?.res ?? armMap?.res ?? res;
    let totalBytes = 0;
    let rawBytes = 0;
    let textureCount = 0;
    const manifestFiles: AssetManifest['files'] = {};

    if (diffMap) {
      const cached = await downloadToCache(
        diffMap.ref.url,
        path.join(cacheDir, 'downloads', id, `${id}_diff_${diffMap.res}.${diffMap.ext}`),
      );
      rawBytes += diffMap.ref.size ?? 0;
      const filename = `${id}_diff.webp`;
      totalBytes += await convertToWebp(cached, path.join(texOutDir, filename), maxPx);
      manifestFiles.diffuse = filename;
      textureCount++;
    }

    if (norMap) {
      const cached = await downloadToCache(
        norMap.ref.url,
        path.join(cacheDir, 'downloads', id, `${id}_nor_gl_${norMap.res}.${norMap.ext}`),
      );
      rawBytes += norMap.ref.size ?? 0;
      const filename = `${id}_nor_gl.webp`;
      totalBytes += await convertToWebp(cached, path.join(texOutDir, filename), maxPx);
      manifestFiles.normal = filename;
      textureCount++;
    }

    if (armMap) {
      const cached = await downloadToCache(
        armMap.ref.url,
        path.join(cacheDir, 'downloads', id, `${id}_arm_${armMap.res}.${armMap.ext}`),
      );
      rawBytes += armMap.ref.size ?? 0;
      const filename = `${id}_arm.webp`;
      totalBytes += await convertToWebp(cached, path.join(texOutDir, filename), maxPx);
      manifestFiles.arm = filename;
      textureCount++;
    } else {
      const aoMap = findMapByKeys(files, ['AO', 'ao'], res);
      const roughMap = findMapByKeys(files, ['Rough', 'rough', 'roughness'], res);
      const metalMap = findMapByKeys(files, ['Metal', 'metal', 'metalness'], res);
      if (aoMap || roughMap || metalMap) {
        const aoPath = aoMap
          ? await downloadToCache(
              aoMap.ref.url,
              path.join(cacheDir, 'downloads', id, `${id}_ao_${aoMap.res}.${aoMap.ext}`),
            )
          : null;
        const roughPath = roughMap
          ? await downloadToCache(
              roughMap.ref.url,
              path.join(
                cacheDir,
                'downloads',
                id,
                `${id}_rough_${roughMap.res}.${roughMap.ext}`,
              ),
            )
          : null;
        const metalPath = metalMap
          ? await downloadToCache(
              metalMap.ref.url,
              path.join(
                cacheDir,
                'downloads',
                id,
                `${id}_metal_${metalMap.res}.${metalMap.ext}`,
              ),
            )
          : null;
        rawBytes +=
          (aoMap?.ref.size ?? 0) +
          (roughMap?.ref.size ?? 0) +
          (metalMap?.ref.size ?? 0);
        const filename = `${id}_arm.webp`;
        totalBytes += await packArmToWebp(
          aoPath,
          roughPath,
          metalPath,
          path.join(texOutDir, filename),
          maxPx,
        );
        manifestFiles.arm = filename;
        textureCount++;
      }
    }

    const manifest: AssetManifest = {
      id,
      source: 'polyhaven',
      type: 'texture',
      license: 'CC0',
      files: manifestFiles,
      metrics: {
        totalBytes,
        textures: textureCount,
        resolution: actualRes,
      },
    };
    const manifestPath = path.join(texOutDir, `${id}.manifest.json`);
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    return {
      status: 'OK',
      query: options.query,
      matchedId: id,
      manifestPath,
      outputDir: texOutDir,
      manifest,
      rawBytes,
    };
  }

  // Model: download gltf[res].gltf + all include files into cache, then run ingest pipeline
  const pickedRes = pickResolution(files.gltf, res);
  if (!pickedRes || !pickedRes.value.gltf) {
    throw new Error(`No glTF model files found for Poly Haven asset "${id}"`);
  }

  const gltfRef = pickedRes.value.gltf;
  const modelCacheDir = path.join(cacheDir, 'downloads', id, pickedRes.res);
  const gltfBasename = path.basename(new URL(gltfRef.url).pathname) || `${id}.gltf`;
  const cachedGltfPath = await downloadToCache(
    gltfRef.url,
    path.join(modelCacheDir, gltfBasename),
  );

  let rawBytes = gltfRef.size ?? 0;
  const includeEntries = Object.entries(gltfRef.include ?? {});
  await Promise.all(
    includeEntries.map(async ([relPath, incRef]) => {
      rawBytes += incRef.size ?? 0;
      const safeRel = relPath.replace(/^\/+/, '');
      await downloadToCache(incRef.url, path.join(modelCacheDir, safeRel));
    }),
  );

  const ingestRes = await ingestAsset({
    inputPath: cachedGltfPath,
    outDir,
    name: id,
    height: options.height,
    maxTris: options.maxTris ?? 8000,
    maxTex: resToMaxPx(pickedRes.res),
    mood: options.mood,
    source: 'polyhaven',
    license: 'CC0',
    resolution: pickedRes.res,
  });

  return {
    status: 'OK',
    query: options.query,
    matchedId: id,
    manifestPath: ingestRes.manifestPath,
    outputDir: outDir,
    manifest: ingestRes.manifest,
    rawBytes: rawBytes > 0 ? rawBytes : ingestRes.before.totalBytes,
    beforeTriangles: ingestRes.before.triangles,
  };
}
