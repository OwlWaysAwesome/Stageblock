import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertContainedPath } from './security.js';
import type {
  CacheClearResult,
  CacheEntrySummary,
  CacheStatusResult,
} from './types.js';

export const DEFAULT_MAX_CACHE_BYTES = 1024 * 1024 * 1024;

export interface CacheOptions {
  cacheDir?: string;
  env?: NodeJS.ProcessEnv;
  /** Maximum total disk cache size in bytes before LRU pruning (default: STAGEBLOCK_CACHE_MAX_MB or 1 GiB). */
  maxCacheBytes?: number;
}

export interface CacheClearOptions extends CacheOptions {
  namespace?: string;
}

export interface CacheRestoreResult {
  hit: boolean;
  key: string;
  cacheDir: string;
  destDir: string;
  files: string[];
  meta?: Record<string, unknown>;
}

export interface CacheSaveResult {
  saved: boolean;
  key: string;
  cacheDir: string;
  entryDir: string;
  fileCount: number;
  totalBytes: number;
}

interface StoredCacheMeta {
  version: 1;
  key: string;
  namespace: string;
  createdAt: string;
  lastAccessedAt: string;
  totalBytes: number;
  files: string[];
  meta?: Record<string, unknown>;
}

const META_FILENAME = 'meta.json';
const FILES_DIRNAME = 'files';

function sanitizeToken(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'default';
}

function sanitizeCacheKey(cacheKey: string): string {
  const clean = cacheKey.trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
  if (!clean || clean === '.' || clean === '..') {
    throw new Error(`Invalid cache key "${cacheKey}".`);
  }
  return clean;
}

function inferNamespaceFromKey(cacheKey: string): string {
  const idx = cacheKey.lastIndexOf('-');
  if (idx > 0 && cacheKey.length - idx - 1 === 64) {
    return cacheKey.slice(0, idx);
  }
  const under = cacheKey.indexOf('_');
  if (under > 0) return cacheKey.slice(0, under);
  return 'default';
}

/**
 * Resolves the global disk cache root (`opts.cacheDir` -> `STAGEBLOCK_CACHE_DIR` -> `~/.cache/stageblock`).
 */
export function resolveCacheDir(opts: CacheOptions = {}): string {
  const env = opts.env ?? process.env;
  const raw = opts.cacheDir?.trim() || env.STAGEBLOCK_CACHE_DIR?.trim();
  if (raw) {
    return path.resolve(raw);
  }
  return path.join(os.homedir(), '.cache', 'stageblock');
}

/**
 * Deterministic canonical JSON serialization with sorted object keys and normalized `-0`.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeJson(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(String(value));
}

/**
 * Computes a deterministic content-addressed cache key (`<namespace>-<sha256>`).
 */
export function computeCacheKey(namespace: string, payload: unknown): string {
  const ns = sanitizeToken(namespace);
  const canonical = canonicalizeJson(payload);
  const digest = crypto
    .createHash('sha256')
    .update(ns)
    .update('\0')
    .update(canonical)
    .digest('hex');
  return `${ns}-${digest}`;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function collectRelativeFiles(rootDir: string): Promise<Array<{ rel: string; bytes: number }>> {
  const collected: Array<{ rel: string; bytes: number }> = [];

  async function walk(curDir: string, prefix: string): Promise<void> {
    const entries = await fs.readdir(curDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(curDir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        const st = await fs.stat(full);
        collected.push({ rel, bytes: st.size });
      }
    }
  }

  await walk(rootDir, '');
  return collected;
}

async function copyFileTree(srcRoot: string, dstRoot: string, relFiles: string[]): Promise<void> {
  await fs.mkdir(dstRoot, { recursive: true });
  for (const rel of relFiles) {
    const srcPath = await assertContainedPath(
      srcRoot,
      path.join(srcRoot, ...rel.split('/')),
      { allowEqual: false, label: 'Cache file' },
    );
    const dstPath = await assertContainedPath(
      dstRoot,
      path.join(dstRoot, ...rel.split('/')),
      { allowEqual: false, label: 'Cache restore target' },
    );
    await fs.mkdir(path.dirname(dstPath), { recursive: true });
    await fs.copyFile(srcPath, dstPath);
  }
}

function resolveMaxCacheBytes(opts: CacheOptions = {}): number {
  if (typeof opts.maxCacheBytes === 'number' && Number.isFinite(opts.maxCacheBytes) && opts.maxCacheBytes >= 0) {
    return Math.floor(opts.maxCacheBytes);
  }
  const envRaw = (opts.env ?? process.env).STAGEBLOCK_CACHE_MAX_MB?.trim();
  if (envRaw) {
    const parsedMb = Number(envRaw);
    if (Number.isFinite(parsedMb) && parsedMb > 0) {
      return Math.floor(parsedMb * 1024 * 1024);
    }
  }
  return DEFAULT_MAX_CACHE_BYTES;
}

/**
 * Prunes least-recently-accessed cache entries until total disk usage is at or below `maxBytes`.
 * Never removes `keepKey` if supplied.
 */
export async function pruneCacheToBudget(
  cacheDir: string,
  maxBytes: number,
  keepKey?: string,
): Promise<{ removedEntries: number; freedBytes: number }> {
  if (!(await pathExists(cacheDir))) {
    return { removedEntries: 0, freedBytes: 0 };
  }
  const safeKeep = keepKey ? sanitizeCacheKey(keepKey) : undefined;
  const dirents = await fs.readdir(cacheDir, { withFileTypes: true });
  const records: Array<{
    dirName: string;
    entryDir: string;
    key: string;
    lastAccessedMs: number;
    totalBytes: number;
  }> = [];
  let totalBytes = 0;

  for (const dirent of dirents) {
    if (!dirent.isDirectory() || dirent.isSymbolicLink() || dirent.name.startsWith('.')) continue;
    const entryDir = path.join(cacheDir, dirent.name);
    const metaPath = path.join(entryDir, META_FILENAME);
    let key = dirent.name;
    let lastAccessedMs = 0;
    let entryBytes = 0;
    try {
      const stored = JSON.parse(await fs.readFile(metaPath, 'utf8')) as Partial<StoredCacheMeta>;
      if (typeof stored.key === 'string') key = stored.key;
      const ts = Date.parse(stored.lastAccessedAt ?? stored.createdAt ?? '');
      if (Number.isFinite(ts)) lastAccessedMs = ts;
      if (typeof stored.totalBytes === 'number' && Number.isFinite(stored.totalBytes)) {
        entryBytes = stored.totalBytes;
      }
    } catch {
      try {
        lastAccessedMs = (await fs.stat(entryDir)).mtimeMs;
      } catch {
        lastAccessedMs = 0;
      }
    }
    totalBytes += entryBytes;
    records.push({ dirName: dirent.name, entryDir, key, lastAccessedMs, totalBytes: entryBytes });
  }

  if (totalBytes <= maxBytes) {
    return { removedEntries: 0, freedBytes: 0 };
  }

  records.sort((a, b) => a.lastAccessedMs - b.lastAccessedMs);
  let removedEntries = 0;
  let freedBytes = 0;
  for (const rec of records) {
    if (totalBytes <= maxBytes) break;
    if (safeKeep && (rec.dirName === safeKeep || rec.key === keepKey)) continue;
    await fs.rm(rec.entryDir, { recursive: true, force: true }).catch(() => {});
    totalBytes -= rec.totalBytes;
    freedBytes += rec.totalBytes;
    removedEntries++;
  }
  return { removedEntries, freedBytes };
}

/**
 * Restores a cached directory entry into `destDir`. Returns `{ hit: false }` if missing or corrupted.
 */
export async function restoreFromCache(
  cacheKey: string,
  destDir: string,
  opts: CacheOptions = {},
): Promise<CacheRestoreResult> {
  const cacheDir = resolveCacheDir(opts);
  const safeKey = sanitizeCacheKey(cacheKey);
  const entryDir = path.join(cacheDir, safeKey);
  const metaPath = path.join(entryDir, META_FILENAME);
  const filesDir = path.join(entryDir, FILES_DIRNAME);
  const resolvedDest = path.resolve(destDir);

  if (!(await pathExists(metaPath)) || !(await pathExists(filesDir))) {
    return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
  }

  let stored: StoredCacheMeta;
  try {
    stored = JSON.parse(await fs.readFile(metaPath, 'utf8')) as StoredCacheMeta;
  } catch {
    return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
  }

  if (!Array.isArray(stored.files)) {
    return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
  }

  // Verify every recorded file is contained inside filesDir and present on disk
  for (const rel of stored.files) {
    if (typeof rel !== 'string' || !rel || rel.includes('..') || path.isAbsolute(rel)) {
      return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
    }
    const candidate = path.join(filesDir, ...rel.split('/'));
    try {
      const full = await assertContainedPath(filesDir, candidate, {
        allowEqual: false,
        label: 'Cache file',
      });
      await assertContainedPath(
        resolvedDest,
        path.join(resolvedDest, ...rel.split('/')),
        { allowEqual: false, label: 'Cache restore target' },
      );
      if (!(await pathExists(full))) {
        return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
      }
      const st = await fs.lstat(full);
      if (st.isSymbolicLink() || !st.isFile()) {
        return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
      }
    } catch {
      return { hit: false, key: cacheKey, cacheDir, destDir: resolvedDest, files: [] };
    }
  }

  await copyFileTree(filesDir, resolvedDest, stored.files);

  // Best-effort access timestamp touch
  try {
    const updated: StoredCacheMeta = {
      ...stored,
      lastAccessedAt: new Date().toISOString(),
    };
    await fs.writeFile(metaPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');
  } catch {
    // non-fatal
  }

  return {
    hit: true,
    key: cacheKey,
    cacheDir,
    destDir: resolvedDest,
    files: [...stored.files],
    ...(stored.meta ? { meta: stored.meta } : {}),
  };
}

/**
 * Atomically saves all files in `srcDir` into the content-addressed global cache under `cacheKey`.
 */
export async function saveToCache(
  cacheKey: string,
  srcDir: string,
  meta: Record<string, unknown> = {},
  opts: CacheOptions = {},
): Promise<CacheSaveResult> {
  const cacheDir = resolveCacheDir(opts);
  const safeKey = sanitizeCacheKey(cacheKey);
  const resolvedSrc = path.resolve(srcDir);
  const entryDir = path.join(cacheDir, safeKey);

  await fs.mkdir(cacheDir, { recursive: true });
  const collected = await collectRelativeFiles(resolvedSrc);
  const relFiles = collected.map((f) => f.rel);
  const totalBytes = collected.reduce((sum, f) => sum + f.bytes, 0);

  const tmpSuffix = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const stagingDir = path.join(cacheDir, `.tmp-${safeKey}-${tmpSuffix}`);
  const stagingFilesDir = path.join(stagingDir, FILES_DIRNAME);

  const now = new Date().toISOString();
  const namespace =
    typeof meta.namespace === 'string' && meta.namespace.trim().length > 0
      ? sanitizeToken(meta.namespace)
      : inferNamespaceFromKey(cacheKey);

  const storedMeta: StoredCacheMeta = {
    version: 1,
    key: cacheKey,
    namespace,
    createdAt: now,
    lastAccessedAt: now,
    totalBytes,
    files: relFiles,
    meta,
  };

  try {
    await copyFileTree(resolvedSrc, stagingFilesDir, relFiles);
    await fs.writeFile(
      path.join(stagingDir, META_FILENAME),
      JSON.stringify(storedMeta, null, 2) + '\n',
      'utf8',
    );

    if (await pathExists(entryDir)) {
      const backupDir = path.join(cacheDir, `.old-${safeKey}-${tmpSuffix}`);
      await fs.rename(entryDir, backupDir).catch(() => {});
      try {
        await fs.rename(stagingDir, entryDir);
      } catch (err) {
        // Restore backup if rename raced
        await fs.rename(backupDir, entryDir).catch(() => {});
        throw err;
      }
      await fs.rm(backupDir, { recursive: true, force: true }).catch(() => {});
    } else {
      await fs.rename(stagingDir, entryDir);
    }
  } catch (err) {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  await pruneCacheToBudget(cacheDir, resolveMaxCacheBytes(opts), cacheKey).catch(() => {});

  return {
    saved: true,
    key: cacheKey,
    cacheDir,
    entryDir,
    fileCount: relFiles.length,
    totalBytes,
  };
}

/**
 * Reports size, entry count, and per-namespace breakdown of the Stageblock disk cache.
 */
export async function getCacheStatus(opts: CacheOptions = {}): Promise<CacheStatusResult> {
  const cacheDir = resolveCacheDir(opts);
  const exists = await pathExists(cacheDir);
  if (!exists) {
    return {
      status: 'OK',
      cacheDir,
      exists: false,
      entryCount: 0,
      totalBytes: 0,
      totalMB: 0,
      namespaces: {},
      entries: [],
    };
  }

  const dirents = await fs.readdir(cacheDir, { withFileTypes: true });
  const entries: CacheEntrySummary[] = [];
  const namespaces: Record<string, { count: number; bytes: number }> = {};
  let totalBytes = 0;

  for (const dirent of dirents) {
    if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue;
    const entryDir = path.join(cacheDir, dirent.name);
    const metaPath = path.join(entryDir, META_FILENAME);
    if (!(await pathExists(metaPath))) continue;

    try {
      const stored = JSON.parse(await fs.readFile(metaPath, 'utf8')) as Partial<StoredCacheMeta>;
      const key = typeof stored.key === 'string' ? stored.key : dirent.name;
      const namespace =
        typeof stored.namespace === 'string' ? stored.namespace : inferNamespaceFromKey(key);
      const bytes = typeof stored.totalBytes === 'number' && Number.isFinite(stored.totalBytes)
        ? stored.totalBytes
        : 0;
      const fileCount = Array.isArray(stored.files) ? stored.files.length : 0;

      totalBytes += bytes;
      const bucket = namespaces[namespace] ?? { count: 0, bytes: 0 };
      bucket.count++;
      bucket.bytes += bytes;
      namespaces[namespace] = bucket;

      entries.push({
        key,
        namespace,
        bytes,
        fileCount,
        ...(stored.createdAt ? { createdAt: stored.createdAt } : {}),
        ...(stored.lastAccessedAt ? { lastAccessedAt: stored.lastAccessedAt } : {}),
        ...(stored.meta ? { meta: stored.meta } : {}),
      });
    } catch {
      // ignore corrupted entry during status inspection
    }
  }

  entries.sort((a, b) => a.key.localeCompare(b.key));
  const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;

  return {
    status: 'OK',
    cacheDir,
    exists: true,
    entryCount: entries.length,
    totalBytes,
    totalMB,
    namespaces,
    entries,
  };
}

/**
 * Clears all entries (or only those matching `opts.namespace`) from the Stageblock disk cache.
 */
export async function clearCache(opts: CacheClearOptions = {}): Promise<CacheClearResult> {
  const cacheDir = resolveCacheDir(opts);
  const targetNs = opts.namespace ? sanitizeToken(opts.namespace) : undefined;

  if (!(await pathExists(cacheDir))) {
    return {
      status: 'OK',
      cacheDir,
      removedEntries: 0,
      freedBytes: 0,
      freedMB: 0,
      ...(targetNs ? { namespace: targetNs } : {}),
    };
  }

  const dirents = await fs.readdir(cacheDir, { withFileTypes: true });
  let removedEntries = 0;
  let freedBytes = 0;

  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    const entryDir = path.join(cacheDir, dirent.name);
    if (dirent.name.startsWith('.')) {
      // Also clean leftover temporary staging dirs when clearing all
      if (!targetNs) {
        await fs.rm(entryDir, { recursive: true, force: true }).catch(() => {});
      }
      continue;
    }

    const metaPath = path.join(entryDir, META_FILENAME);
    let entryNs = inferNamespaceFromKey(dirent.name);
    let entryBytes = 0;
    try {
      const stored = JSON.parse(await fs.readFile(metaPath, 'utf8')) as Partial<StoredCacheMeta>;
      if (typeof stored.namespace === 'string') entryNs = stored.namespace;
      if (typeof stored.totalBytes === 'number' && Number.isFinite(stored.totalBytes)) {
        entryBytes = stored.totalBytes;
      }
    } catch {
      // still clear unreadable entry if clearing all or matching inferred namespace
    }

    if (targetNs && entryNs !== targetNs) continue;

    await fs.rm(entryDir, { recursive: true, force: true });
    removedEntries++;
    freedBytes += entryBytes;
  }

  const freedMB = Math.round((freedBytes / (1024 * 1024)) * 100) / 100;
  return {
    status: 'OK',
    cacheDir,
    removedEntries,
    freedBytes,
    freedMB,
    ...(targetNs ? { namespace: targetNs } : {}),
  };
}
