import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FetchRefsImageEntry,
  FetchRefsResult,
  FetchRefsShotResult,
} from './types.js';
import {
  assertContainedPath,
  readResponseBufferWithLimit,
  resolveRealpathWithMissing,
} from './security.js';
import { CLI_VERSION } from './version.js';

const DEFAULT_COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const DEFAULT_USER_AGENT = `stageblock-fetch-refs/${CLI_VERSION} (reference photo collector; Node fetch)`;
const ALLOWED_IMAGE_HOST_RE = /^(upload|thumb)\.wikimedia\.org$/i;
const FORBIDDEN_SUBDIRS_AFTER_STAGEBLOCK = new Set(['public', 'dist', 'src']);
const SAFE_SHOT_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i;

export interface FetchRefsOptions {
  /** Project root directory (default `process.cwd()`). */
  dir?: string;
  /** Output directory (default `<dir>/.stageblock/refs`). MUST reside strictly inside `.stageblock/`. */
  outDir?: string;
  /** Optional path to a `refs-plan.json` mapping `{ [shotName]: string[] }`. */
  planPath?: string;
  /** Optional path to a `.stageblock/blueprint.json` whose `referencePlan` supplies shots. */
  blueprintPath?: string;
  /** Explicit shot-to-queries map (merged after `blueprintPath` and `planPath`). */
  shots?: Record<string, string[]>;
  /** Number of images to keep per shot (`1..6`, default `3`). */
  perShot?: number;
  /** Desired Commons thumbnail width in pixels (default `1600`). */
  width?: number;
  /** Optional path to rejection list (`#` comments, one Commons description URL per line). */
  rejectPath?: string;
  /** Request timeout in milliseconds (default `20000`). */
  timeoutMs?: number;
  /** Override Wikimedia Commons API URL (for testing). */
  apiBaseUrl?: string;
  /** Polite delay between API search queries in ms (default `400`). */
  delayMs?: number;
  /** Injectable fetch implementation (for offline unit tests). */
  fetchImpl?: typeof fetch;
  /** Injectable sleep implementation (for offline unit tests). */
  sleepImpl?: (ms: number) => Promise<void>;
}

const MAGIC_SIGNATURES: ReadonlyArray<{
  ext: 'jpg' | 'png' | 'webp';
  mime: string;
  test: (b: Uint8Array) => boolean;
}> = [
  {
    ext: 'jpg',
    mime: 'image/jpeg',
    test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    ext: 'png',
    mime: 'image/png',
    test: (b) =>
      b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  {
    ext: 'webp',
    mime: 'image/webp',
    test: (b) =>
      b.length >= 12 &&
      Buffer.from(b.subarray(0, 4)).toString('ascii') === 'RIFF' &&
      Buffer.from(b.subarray(8, 12)).toString('ascii') === 'WEBP',
  },
];

/**
 * Enforces the user-approved rule that fetched third-party reference images remain
 * strictly inside a `.stageblock/` directory so they can never be bundled into builds
 * or committed under `public/`, `dist/`, or `src/`.
 */
export function assertStageblockRefsDir(targetDir: string): string {
  const resolved = path.resolve(targetDir);
  const segments = resolved.split(path.sep).filter(Boolean);
  const stageblockIdx = segments.lastIndexOf('.stageblock');
  if (stageblockIdx === -1) {
    throw new Error(
      `Reference images must stay strictly inside a .stageblock/ directory (e.g. .stageblock/refs) so third-party photos never ship in builds or public/. Got: ${resolved}`,
    );
  }
  const after = segments.slice(stageblockIdx + 1).map((s) => s.toLowerCase());
  const bad = after.find((s) => FORBIDDEN_SUBDIRS_AFTER_STAGEBLOCK.has(s));
  if (bad) {
    throw new Error(
      `Reference output directory inside .stageblock/ must not target "${bad}/". Got: ${resolved}`,
    );
  }
  return resolved;
}

/**
 * Symlink-aware variant of `assertStageblockRefsDir` that resolves real paths across
 * existing ancestors before re-verifying `.stageblock/` confinement.
 */
export async function assertStageblockRefsDirReal(targetDir: string): Promise<string> {
  assertStageblockRefsDir(targetDir);
  const realResolved = await resolveRealpathWithMissing(targetDir);
  assertStageblockRefsDir(realResolved);
  return realResolved;
}

function stripHtmlAndDecode(raw: string): string {
  return String(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeCreditCell(raw: string): string {
  const cleaned = stripHtmlAndDecode(raw)
    .replace(/\|/g, '/')
    .replace(/[[\]<>`]/g, '')
    .slice(0, 140)
    .trim();
  return cleaned || 'unknown';
}

export function parseAcceptedLicense(extmetadata: Record<string, { value?: string }> | undefined): string | null {
  if (!extmetadata) return null;
  const short = stripHtmlAndDecode(extmetadata.LicenseShortName?.value ?? '');
  const code = stripHtmlAndDecode(extmetadata.License?.value ?? '').toLowerCase();
  const combined = `${short} ${code}`.toLowerCase();
  if (!combined.trim()) return null;
  if (/\bnc\b|non-?commercial|\bnd\b|no-?deriv/.test(combined)) return null;
  if (/cc0|public domain|^pd\b|\bpd-|pdm/.test(combined)) return short || 'Public domain';
  if (/cc[- ]by[- ]sa|cc-by-sa/.test(combined)) return short || 'CC BY-SA';
  if (/cc[- ]by\b|cc-by-\d/.test(combined)) return short || 'CC BY';
  return null;
}

function slugifyTitle(title: string): string {
  const stripped = title.replace(/^File:/i, '').replace(/\.[a-z0-9]{2,5}$/i, '');
  const slug = stripped
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return slug || 'ref';
}

function isAllowedCommonsImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_IMAGE_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

interface CommonsPage {
  title?: string;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    mime?: string;
    width?: number;
    height?: number;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

async function readJsonWithBom(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw.replace(/^\uFEFF/, ''));
}

async function loadPlanShots(opts: FetchRefsOptions): Promise<Record<string, string[]>> {
  const merged: Record<string, string[]> = {};

  if (opts.blueprintPath) {
    const bp = (await readJsonWithBom(path.resolve(opts.blueprintPath))) as {
      referencePlan?: Record<string, unknown>;
    };
    if (!bp.referencePlan || typeof bp.referencePlan !== 'object') {
      throw new Error(
        `Blueprint "${opts.blueprintPath}" does not contain a referencePlan object. Re-run "stageblock plan --world ..." (v3.2+).`,
      );
    }
    for (const [shot, rawList] of Object.entries(bp.referencePlan)) {
      if (!Array.isArray(rawList)) continue;
      const queries = rawList.filter((q): q is string => typeof q === 'string' && q.trim().length > 0);
      if (queries.length > 0) merged[shot] = queries;
    }
  }

  if (opts.planPath) {
    const planObj = (await readJsonWithBom(path.resolve(opts.planPath))) as Record<string, unknown>;
    for (const [shot, rawList] of Object.entries(planObj)) {
      if (!Array.isArray(rawList)) continue;
      const queries = rawList.filter((q): q is string => typeof q === 'string' && q.trim().length > 0);
      if (queries.length > 0) merged[shot] = queries;
    }
  }

  if (opts.shots) {
    for (const [shot, rawList] of Object.entries(opts.shots)) {
      const queries = rawList.filter((q) => typeof q === 'string' && q.trim().length > 0);
      if (queries.length > 0) merged[shot] = queries;
    }
  }

  if (Object.keys(merged).length === 0) {
    throw new Error(
      'No reference shots specified. Pass --from-blueprint <blueprint.json>, --plan <refs-plan.json>, or --shot <name> "<query>".',
    );
  }

  for (const shot of Object.keys(merged)) {
    if (!SAFE_SHOT_RE.test(shot)) {
      throw new Error(`Invalid shot name "${shot}". Use alphanumeric, hyphen, or underscore characters only.`);
    }
  }

  return merged;
}

async function loadRejectedSet(rejectPath: string): Promise<Set<string>> {
  try {
    const content = await fs.readFile(rejectPath, 'utf8');
    return new Set(
      content
        .split(/\r?\n/)
        .map((line) => line.replace(/#.*/, '').trim())
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

async function parseExistingCreditsRows(creditsPath: string): Promise<Map<string, string[]>> {
  const byShot = new Map<string, string[]>();
  try {
    const content = await fs.readFile(creditsPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      if (!line.startsWith('| ')) continue;
      if (line.startsWith('| File |') || line.startsWith('|---')) continue;
      const firstCell = line.slice(2).split('|')[0]?.trim() ?? '';
      const slashIdx = firstCell.indexOf('/');
      if (slashIdx <= 0) continue;
      const shot = firstCell.slice(0, slashIdx);
      const list = byShot.get(shot) ?? [];
      list.push(line);
      byShot.set(shot, list);
    }
  } catch {
    // No existing CREDITS.md yet
  }
  return byShot;
}

function buildObservationsTemplate(shots: string[]): string {
  const lines: string[] = [
    '# Reference Observations',
    '',
    'Write concrete observations from your fetched `.stageblock/refs/` photos **before** writing scene geometry.',
    'Sample real hex colors, lit-to-shade contrast ratios, shadow hue, aerial haze transitions, and structural proportions.',
    '',
  ];
  for (const shot of shots) {
    lines.push(
      `## ${shot}`,
      '',
      '- **Lit vs. shadow colors:** (e.g., sunlit stone `#d8aa64`, shaded face `#4a556e` — blue-tinted, not neutral grey)',
      '- **Atmosphere / aerial haze:** (e.g., warm cream toward sun `#e9bd8c`, cool blue-grey away `#8fa4bf`)',
      '- **Surface roughness & wear:** (e.g., damp porous dark rims, dry dusty matte tops)',
      '- **Proportions & framing:** (e.g., foreground anchor within 3 m, focal subject silhouette height ratio)',
      '',
    );
  }
  return lines.join('\n');
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Downloads freely licensed (CC0, PD, CC BY, CC BY-SA) real-world reference photos from
 * Wikimedia Commons strictly into `.stageblock/refs/<shot>/`, writing `CREDITS.md` and an
 * `OBSERVATIONS.md` template. Fetched metadata is sanitized as passive data.
 */
export async function fetchReferencePhotos(opts: FetchRefsOptions = {}): Promise<FetchRefsResult> {
  const projectDir = path.resolve(opts.dir ?? process.cwd());
  const rawOutDir = opts.outDir ? path.resolve(opts.outDir) : path.join(projectDir, '.stageblock', 'refs');
  const outDir = await assertStageblockRefsDirReal(rawOutDir);
  const perShot = Math.max(1, Math.min(6, Math.round(opts.perShot ?? 3)));
  const width = Math.max(320, Math.min(3200, Math.round(opts.width ?? 1600)));
  const timeoutMs = Math.max(1000, opts.timeoutMs ?? 20_000);
  const apiBaseUrl = opts.apiBaseUrl ?? DEFAULT_COMMONS_API;
  const delayMs = Math.max(0, opts.delayMs ?? 400);
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const sleepImpl = opts.sleepImpl ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch API is unavailable in this Node runtime.');
  }

  const plan = await loadPlanShots(opts);
  const rejectPath = opts.rejectPath ? path.resolve(opts.rejectPath) : path.join(outDir, 'REJECTED.txt');
  const rejected = await loadRejectedSet(rejectPath);

  await fs.mkdir(outDir, { recursive: true });

  const creditsPath = path.join(outDir, 'CREDITS.md');
  const observationsPath = path.join(outDir, 'OBSERVATIONS.md');
  const mergedCreditRows = await parseExistingCreditsRows(creditsPath);
  const warnings: string[] = [];
  const shotResults: FetchRefsShotResult[] = [];
  let totalSaved = 0;

  async function commonsSearch(query: string): Promise<CommonsPage[]> {
    const params = new URLSearchParams({
      format: 'json',
      origin: '*',
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: `${query} filetype:bitmap`,
      gsrlimit: String(Math.max(12, perShot * 5)),
      prop: 'imageinfo',
      iiprop: 'url|mime|size|extmetadata',
      iiurlwidth: String(width),
    });
    const url = `${apiBaseUrl}?${params.toString()}`;
    for (let attempt = 0; ; attempt++) {
      const res = await fetchWithTimeout(
        fetchImpl,
        url,
        { headers: { 'User-Agent': DEFAULT_USER_AGENT } },
        timeoutMs,
      );
      if (res.status === 429 && attempt < 4) {
        const retryHeader = Number(res.headers.get('retry-after'));
        const waitSec = Math.min(60, Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 5 * 2 ** attempt);
        warnings.push(`Commons rate-limited query "${query}"; waiting ${waitSec}s.`);
        await sleepImpl(waitSec * 1000);
        continue;
      }
      if (!res.ok) {
        throw new Error(`Wikimedia Commons API returned HTTP ${res.status} for "${query}".`);
      }
      const data = (await res.json()) as { query?: { pages?: Record<string, CommonsPage> } };
      if (delayMs > 0) await sleepImpl(delayMs);
      const pages = Object.values(data.query?.pages ?? {});
      pages.sort((a, b) => String(a.title ?? '').localeCompare(String(b.title ?? '')));
      return pages;
    }
  }

  async function downloadVerifiedImage(rawUrl: string): Promise<{ buffer: Buffer; ext: 'jpg' | 'png' | 'webp'; mime: string }> {
    if (!isAllowedCommonsImageUrl(rawUrl)) {
      throw new Error(`Refusing non-Wikimedia image host: ${rawUrl}`);
    }
    const res = await fetchWithTimeout(
      fetchImpl,
      rawUrl,
      { headers: { 'User-Agent': DEFAULT_USER_AGENT } },
      timeoutMs,
    );
    const finalUrl = res.url || rawUrl;
    if (!isAllowedCommonsImageUrl(finalUrl)) {
      throw new Error(`Refusing redirected non-Wikimedia image host: ${finalUrl}`);
    }
    if (!res.ok) {
      throw new Error(`Image download HTTP ${res.status} for ${rawUrl}`);
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!/^image\/(jpeg|png|webp)\b/.test(contentType)) {
      throw new Error(`Unsupported image Content-Type "${contentType || 'missing'}".`);
    }
    const buffer = await readResponseBufferWithLimit(
      res,
      MAX_IMAGE_BYTES,
      'Wikimedia reference image',
    );
    const arr = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const matchedMagic = MAGIC_SIGNATURES.find((sig) => sig.test(arr));
    if (!matchedMagic) {
      throw new Error('Downloaded bytes do not match JPEG, PNG, or WebP magic signature.');
    }
    return { buffer, ext: matchedMagic.ext, mime: matchedMagic.mime };
  }

  const seenUrls = new Set<string>();
  for (const [shot, queries] of Object.entries(plan)) {
    const shotDir = await assertContainedPath(outDir, path.join(outDir, shot), {
      allowEqual: false,
      label: 'Reference shot directory',
    });
    const stagingDir = await assertContainedPath(
      outDir,
      path.join(outDir, `.tmp-${shot}-${crypto.randomBytes(4).toString('hex')}`),
      { allowEqual: false, label: 'Reference staging directory' },
    );
    await fs.mkdir(stagingDir, { recursive: true });

    const saved: FetchRefsImageEntry[] = [];
    const newCreditRows: string[] = [];
    let skippedRejected = 0;
    let skippedLicense = 0;

    try {
      for (const query of queries) {
        if (saved.length >= perShot) break;
        let pages: CommonsPage[] = [];
        try {
          pages = await commonsSearch(query);
        } catch (err) {
          warnings.push(err instanceof Error ? err.message : String(err));
          continue;
        }

        for (const page of pages) {
          if (saved.length >= perShot) break;
          const info = page.imageinfo?.[0];
          if (!info) continue;
          const descUrl = (info.descriptionurl ?? '').trim();
          const imgUrl = (info.thumburl || info.url || '').trim();
          if (!imgUrl || !descUrl) continue;
          if (seenUrls.has(descUrl)) continue;
          if (rejected.has(descUrl) || rejected.has(imgUrl)) {
            skippedRejected++;
            continue;
          }
          const license = parseAcceptedLicense(info.extmetadata);
          if (!license) {
            skippedLicense++;
            continue;
          }

          const mime = (info.mime ?? '').toLowerCase();
          if (mime && !/^image\/(jpeg|png|webp)$/.test(mime)) continue;
          if ((info.width ?? 0) > 0 && (info.width ?? 0) < 400) continue;

          let dl: { buffer: Buffer; ext: 'jpg' | 'png' | 'webp'; mime: string };
          try {
            dl = await downloadVerifiedImage(imgUrl);
          } catch (err) {
            warnings.push(`Skipped "${page.title ?? imgUrl}": ${err instanceof Error ? err.message : String(err)}`);
            continue;
          }

          seenUrls.add(descUrl);
          const indexStr = String(saved.length + 1).padStart(2, '0');
          const fileName = `${indexStr}-${slugifyTitle(page.title ?? query)}.${dl.ext}`;
          const stagedPath = path.join(stagingDir, fileName);
          const destPath = path.join(shotDir, fileName);
          await fs.writeFile(stagedPath, dl.buffer);

          const safeTitle = sanitizeCreditCell(page.title?.replace(/^File:/i, '') ?? query);
          const safeAuthor = sanitizeCreditCell(
            info.extmetadata?.Artist?.value || info.extmetadata?.Credit?.value || 'unknown',
          );
          const safeLicense = sanitizeCreditCell(license);
          const safeSource = descUrl.replace(/\|/g, '%7C').replace(/[\r\n]/g, '');
          const safeQuery = sanitizeCreditCell(query);
          const relFile = `${shot}/${fileName}`;

          saved.push({
            shot,
            file: relFile,
            path: destPath,
            title: safeTitle,
            author: safeAuthor,
            license: safeLicense,
            sourceUrl: safeSource,
            query: safeQuery,
            bytes: dl.buffer.byteLength,
            mimeType: dl.mime,
          });
          newCreditRows.push(
            `| ${relFile} | ${safeTitle} | ${safeAuthor} | ${safeLicense} | ${safeSource} | ${safeQuery} |`,
          );
        }
      }

      if (saved.length > 0) {
        await fs.rm(shotDir, { recursive: true, force: true });
        await fs.rename(stagingDir, shotDir);
        totalSaved += saved.length;
        mergedCreditRows.set(shot, newCreditRows);
      } else {
        let hadExisting = false;
        try {
          await fs.access(shotDir);
          hadExisting = true;
        } catch {
          hadExisting = false;
        }
        warnings.push(
          hadExisting
            ? `No matching freely licensed reference images found for shot "${shot}"; preserved existing files and credits.`
            : `No matching freely licensed reference images found for shot "${shot}".`,
        );
      }
    } finally {
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    }

    shotResults.push({
      shot,
      queries,
      saved,
      skippedRejected,
      skippedLicense,
    });
  }

  // Write merged CREDITS.md
  const creditLines: string[] = [
    '# Reference Photo Credits',
    '',
    'These photos live strictly inside `.stageblock/refs/` for art-direction reference only. **Never ship them in `public/` or `dist/`.**',
    '',
    '| File | Title | Author | License | Source | Search |',
    '|---|---|---|---|---|---|',
  ];
  for (const shot of [...mergedCreditRows.keys()].sort()) {
    for (const row of mergedCreditRows.get(shot) ?? []) {
      creditLines.push(row);
    }
  }
  await fs.writeFile(creditsPath, creditLines.join('\n') + '\n', 'utf8');

  // Create OBSERVATIONS.md stub once without clobbering user/agent edits
  try {
    await fs.access(observationsPath);
  } catch {
    await fs.writeFile(observationsPath, buildObservationsTemplate(Object.keys(plan)), 'utf8');
  }

  return {
    status: totalSaved > 0 && warnings.length === 0 ? 'OK' : 'WARN',
    outDir,
    creditsPath,
    observationsPath,
    totalSaved,
    shots: shotResults,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
