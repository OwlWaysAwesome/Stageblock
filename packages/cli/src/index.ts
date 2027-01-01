#!/usr/bin/env node
import {
  getBoolFlag,
  getNonNegativeNumberFlag,
  getNumberFlag,
  getStringFlag,
  parseArgv,
} from './args.js';
import { clearCache, getCacheStatus } from './cache.js';
import { runDoctor } from './doctor.js';
import { exportProject } from './exportScene.js';
import {
  fetchExternalAsset,
  parseFetchSource,
  searchAssets,
} from './fetchers/index.js';
import { runFetchGeoCommand } from './fetchGeo.js';
import { fetchReferencePhotos } from './fetchRefs.js';
import { runFixScene } from './fixScene.js';
import { generateModel } from './generateModel.js';
import { generatePbr } from './generatePbr.js';
import { ingestAsset } from './ingest.js';
import { ingestSplat } from './ingestSplat.js';
import { inspectScene, parseInspectViews } from './inspect.js';
import { compressKtx2 } from './ktx2.js';
import { runMcpServer } from './mcp.js';
import { packCard } from './packCard.js';
import { packPbr } from './packPbr.js';
import { runPlanWorld } from './planWorld.js';
import { startPreviewServer } from './preview.js';
import { parseVideoSize, recordSceneVideo } from './record.js';
import { addBlocks, createProject, initProject } from './scaffold.js';
import { installExternalBlocks, syncBlocks } from './sync.js';
import { runVerifyScene } from './verifyScene.js';
import {
  ASSET_TYPES,
  IMAGE_PROVIDERS,
  MOOD_PRESETS,
  QUALITY_PROFILES,
  type AssetTextureFormat,
  type AssetType,
  type CameraFramingPreset,
  type CreateTemplate,
  type ExportSceneFormat,
  type FetchSource,
  type FetcherSearchResult,
  type ImageProviderName,
  type Ktx2Codec,
  type MoodPreset,
  type PackPbrSeamMode,
  type PbrInferenceMode,
  type QualityProfile,
  type SplatOutputFormat,
} from './types.js';
import { CLI_VERSION } from './version.js';

const VERSION = CLI_VERSION;

const HELP_TEXT = `stageblock v${VERSION} — AI-native live 3D world engine + CC0 asset pipeline & Stage Kit CLI

Usage:
  stageblock create <dir> [--template blank|minimal|stylized|architectural]
                          [--world <kind>] [--direction <id>] [--realism <1-10>]
                          [--density <1-10>] [--life <1-10>] [--camera ground-level|eye-level|low-drone]
                          [--blank] [--no-starter-meshes]
                          [--profile web|showcase|cinema] [--no-skill] [--force] [--json]
  stageblock search <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree]
                            [--type hdri|texture|model] [--limit <n>] [--timeout-ms <n>] [--json]
  stageblock fetch <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree]
                           [--type hdri|texture|model] [--res 1k|2k] [--out <dir>]
                           [--name <id>] [--seed <n>]
                           [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc]
                           [--max-tris <n>] [--height <m>] [--mood <preset>]
                           [--max-download-mb <n>] [--timeout-ms <n>]
                           [--node <name>] [--largest-mesh] [--unlock-border]
                           [--search-only] [--limit <n>] [--json]
  stageblock generate-pbr <prompt> [--out <dir>] [--name <id>]
                          [--provider auto|gemini|openai|http] [--http-url <url>]
                          [--model <id>] [--no-cache] [--cache-dir <dir>]
                          [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc]
                          [--size <px>] [--seam-mode toroidal|masonry|none]
                          [--normal-strength <n>] [--roughness-min <n>] [--roughness-max <n>]
                          [--metalness <n>] [--decal] [--chroma-key <hex>]
                          [--mood <preset>] [--max-kb <n>] [--keep-raw] [--json]
  stageblock generate-model <image> --provider meshy|tripo|hunyuan3d
                            [--out <dir>] [--name <id>] [--height <m>]
                            [--max-tris <n>] [--max-tex <px>] [--mood <preset>]
                            [--node <name>] [--largest-mesh] [--unlock-border]
                            [--prompt <text>] [--poll-interval-ms <n>]
                            [--timeout-ms <n>] [--keep-raw] [--json]
  stageblock ingest <input.glb|.gltf> [--out <dir>] [--name <id>] [--height <m>]
                                      [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc]
                                      [--max-tris <n>] [--max-tex <px>] [--mood <preset>]
                                      [--node <name>] [--largest-mesh] [--unlock-border] [--json]
  stageblock ingest-splat <input.ply|.splat|.spz> [--out <dir>] [--name <id>]
                                                  [--format spz|splat] [--max-splats 150000]
                                                  [--min-alpha 0.05] [--height <m>] [--scale <n>]
                                                  [--max-kb <n>] [--preserve-origin] [--flip-y] [--json]
  stageblock pack-card <input.png|.jpg> [--out <dir>] [--name <id>] [--size <px>]
                                        [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc]
                                        [--max-kb <n>] [--bleed-px <n>] [--alpha-test <n>]
                                        [--chroma-key <hex>] [--chroma-tolerance <n>]
                                        [--chroma-feather <n>] [--json]
  stageblock pack-pbr --albedo <file>
                      (--height <file> | --auto-height | --estimate-normals | --decal)
                      [--out <dir>] [--name <id>] [--size <px>]
                      [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc]
                      [--normal-strength <n>] [--roughness-min <n>] [--roughness-max <n>]
                      [--metalness <n>] [--seam-mode toroidal|masonry|none] [--no-tile]
                      [--delight] [--estimate-normals] [--decal]
                      [--alpha <file>] [--alpha-test <n>]
                      [--chroma-key <hex>] [--chroma-tolerance <n>] [--chroma-feather <n>]
                      [--inference-url <url>] [--inference-mode auto|remote|local]
                      [--max-kb <n>] [--mood <preset>] [--json]
  stageblock compress-ktx2 <input> [--out <dir>] [--name <id>]
                                   [--profile web|showcase|cinema] [--codec etc1s|uastc]
                                   [--size <px>] [--max-kb <n>] [--normal] [--linear]
                                   [--flip-y] [--no-mipmaps] [--json]
  stageblock init [--dir <path>] [--profile web|showcase|cinema] [--install-skill] [--registry <dir>] [--json]
  stageblock add <blocks...> [--dir <path>] [--all] [--from <dir|url>] [--force] [--registry <dir>] [--json]
  stageblock sync [--dir <path>] [--dry-run] [--force] [--blocks <csv>] [--add-missing] [--registry <dir>] [--json]
  stageblock plan --world <prompt> [--direction <id>] [--realism <1-10>] [--density <1-10>]
                  [--life <1-10>] [--camera ground-level|eye-level|low-drone]
                  [--dir <path>] [--out <path>] [--no-write] [--json]
  stageblock fetch-refs [--from-blueprint <path> | --plan <path> | --shot <name> <query...>]
                        [--out .stageblock/refs] [--per 3] [--width 1600]
                        [--reject <path>] [--timeout-ms <n>] [--json]
  stageblock fix [--url <url> | --spec <path>] [--dir <path>] [--write] [--out <patch.json>] [--json]
  stageblock verify (--url <url> | --candidate <png>) [--golden <png>] [--update-golden] [--force-golden]
                    [--refs-dir <dir>] [--strict-visual] [--studio]
                    [--min-ssim 0.92] [--min-score 85] [--max-draw-calls 600] [--max-passes 12]
                    [--blueprint <path>] [--out <dir>] [--chrome <path>] [--json]
  stageblock preview <file|dir> [--port 4180] [--host 127.0.0.1] [--json]
  stageblock doctor [--dir <path>] [--fix] [--profile web|showcase|cinema] [--assets <dir>] [--max-assets-mb <n>] [--registry <dir>] [--json]
  stageblock export <dir> [--format bundle|glb|html|react] [--out <path>] [--spec <path>] [--no-build] [--compress] [--json]
  stageblock cache <status|clear> [--cache-dir <dir>] [--namespace <name>] [--json]
  stageblock inspect --url <url> [--out <dir>] [--size 1280x720] [--dpr 2]
                     [--views hero,orbit-left,orbit-right,eye-level,closeup,sheet,depth,normals,albedo,roughness]
                     [--ref <image>] [--refs-dir <dir>] [--motion-strip] [--motion-frames 8]
                     [--contact-sheet] [--history] [--studio] [--blueprint <path>] [--no-auto-zoom-defects]
                     [--reuse-session] [--wait-ms 1500] [--chrome <path>] [--json]
  stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080]
                    [--loop-overlap <sec>] [--audio <file>] [--out output.mp4]
                    [--wait-ms <n>] [--chrome <path>] [--ffmpeg <path>] [--json]
  stageblock fetch-geo --lat <deg> --lon <deg> [--radius <m>] [--out <dir>] [--name <id>]
                       [--provider auto|osm|google-3dtiles|cesium-ion]
                       [--dem-provider terrarium|open-elevation|flat]
                       [--zoom <n>] [--grid-size <n>]
                       [--overpass-url <url>] [--dem-url <url>]
                       [--google-api-key <key>] [--cesium-token <token>] [--cesium-asset-id <id>]
                       [--timeout-ms <n>] [--json]
  stageblock mcp       Start stdio MCP JSON-RPC 2.0 server exposing 24 Stageblock tools + 5 Resources

Mood presets:
  golden-hour | overcast-mist | nocturnal-neon | gallery-matte | stylized-daylight | studio-showcase

Quality profiles (asset budgets):
  web (4 MB) | showcase (20 MB) | cinema (60 MB)
`;

function parseAssetType(raw?: string): AssetType {
  if (!raw) return 'model';
  const norm = raw.toLowerCase();
  if ((ASSET_TYPES as readonly string[]).includes(norm)) {
    return norm as AssetType;
  }
  throw new Error(`Invalid --type "${raw}". Expected one of: ${ASSET_TYPES.join(', ')}`);
}

function parseRes(raw?: string): '1k' | '2k' {
  if (!raw) return '1k';
  const norm = raw.toLowerCase();
  if (norm === '1k' || norm === '2k') return norm;
  throw new Error(`Invalid --res "${raw}". Expected 1k or 2k`);
}

function parseMood(raw?: string): MoodPreset | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if ((MOOD_PRESETS as readonly string[]).includes(norm)) {
    return norm as MoodPreset;
  }
  throw new Error(`Invalid --mood "${raw}". Expected one of: ${MOOD_PRESETS.join(', ')}`);
}

function parseSeamMode(raw?: string): PackPbrSeamMode | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'toroidal' || norm === 'masonry' || norm === 'none') {
    return norm;
  }
  throw new Error(`Invalid --seam-mode "${raw}". Expected one of: toroidal, masonry, none`);
}

function parseSplatFormat(raw?: string): SplatOutputFormat | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'spz' || norm === 'splat') {
    return norm;
  }
  throw new Error(`Invalid --format "${raw}". Expected one of: spz, splat`);
}

function parseProfile(raw?: string): QualityProfile | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if ((QUALITY_PROFILES as readonly string[]).includes(norm)) {
    return norm as QualityProfile;
  }
  throw new Error(`Invalid --profile "${raw}". Expected one of: ${QUALITY_PROFILES.join(', ')}`);
}

function parseTextureFormat(raw?: string): AssetTextureFormat | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'webp' || norm === 'ktx2') {
    return norm;
  }
  throw new Error(`Invalid --format "${raw}". Expected one of: webp, ktx2`);
}

function parseKtx2Codec(raw?: string): Ktx2Codec | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'etc1s' || norm === 'uastc') {
    return norm;
  }
  throw new Error(`Invalid --codec "${raw}". Expected one of: etc1s, uastc`);
}

function parseTemplate(raw?: string): CreateTemplate | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'blank' || norm === 'minimal' || norm === 'stylized' || norm === 'architectural') {
    return norm;
  }
  throw new Error(`Invalid --template "${raw}". Expected one of: blank, minimal, stylized, architectural`);
}

function parseCameraFraming(raw?: string): CameraFramingPreset | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'ground-level' || norm === 'eye-level' || norm === 'low-drone') {
    return norm;
  }
  throw new Error(`Invalid --camera "${raw}". Expected one of: ground-level, eye-level, low-drone`);
}

function parseShotArgs(rawArgv: string[]): Record<string, string[]> {
  const shots: Record<string, string[]> = {};
  for (let i = 0; i < rawArgv.length; i++) {
    if (rawArgv[i] !== '--shot') continue;
    const shotName = rawArgv[i + 1];
    if (!shotName || shotName.startsWith('--')) continue;
    const queries: string[] = [];
    let j = i + 2;
    while (j < rawArgv.length && !rawArgv[j].startsWith('--')) {
      queries.push(rawArgv[j]);
      j++;
    }
    if (queries.length > 0) {
      shots[shotName] = [...(shots[shotName] ?? []), ...queries];
    }
    i = j - 1;
  }
  return shots;
}

function parseInferenceMode(raw?: string): PbrInferenceMode | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if (norm === 'auto' || norm === 'remote' || norm === 'local') {
    return norm;
  }
  throw new Error(`Invalid --inference-mode "${raw}". Expected one of: auto, remote, local`);
}

function parseImageProvider(raw?: string): ImageProviderName | undefined {
  if (!raw) return undefined;
  const norm = raw.toLowerCase();
  if ((IMAGE_PROVIDERS as readonly string[]).includes(norm)) {
    return norm as ImageProviderName;
  }
  throw new Error(`Invalid --provider "${raw}". Expected one of: ${IMAGE_PROVIDERS.join(', ')}`);
}

function parseExportFormat(raw?: string): ExportSceneFormat {
  if (!raw) return 'bundle';
  const norm = raw.toLowerCase();
  if (norm === 'bundle' || norm === 'glb' || norm === 'html' || norm === 'react') {
    return norm;
  }
  throw new Error(`Invalid --format "${raw}". Expected one of: bundle, glb, html, react`);
}

function formatSourceLabel(source?: FetchSource): string {
  switch (source) {
    case 'polyhaven':
      return 'Poly Haven';
    case 'ambientcg':
      return 'ambientCG';
    case 'sketchfab':
      return 'Sketchfab';
    case 'smithsonian':
      return 'Smithsonian';
    case 'eztree':
      return 'EZ-Tree (eztree.dev)';
    default:
      return source ?? 'Poly Haven';
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function printSearchResults(result: FetcherSearchResult): void {
  const sourceLabel = formatSourceLabel(result.source);
  if (result.candidates.length === 0) {
    console.log(`No ${result.type} candidates found on ${sourceLabel} for "${result.query}".`);
    return;
  }
  console.log(
    `Found ${result.candidates.length} ${result.type} candidate(s) on ${sourceLabel} for "${result.query}":`,
  );
  for (const c of result.candidates) {
    const sizeInfo = c.estimatedBytes ? `, ~${formatBytes(c.estimatedBytes)}` : '';
    const cats = c.categories.length > 0 ? `, categories=${c.categories.join(',')}` : '';
    console.log(`  - ${c.id} (${c.name}) [${c.license}, score=${c.score}${sizeInfo}${cats}]`);
  }
}

const V3_BOOLEAN_FLAGS = new Set([
  'dry-run',
  'fix',
  'no-cache',
  'no-build',
  'no-auto-zoom-defects',
  'reuse-session',
  'add-missing',
  'compress',
]);

function normalizeV3BooleanArgs(rawArgs: string[]): string[] {
  const out: string[] = [];
  let afterDoubleDash = false;
  for (const arg of rawArgs) {
    if (arg === '--') {
      afterDoubleDash = true;
      out.push(arg);
      continue;
    }
    if (!afterDoubleDash && arg.startsWith('--') && !arg.includes('=')) {
      const key = arg.slice(2);
      if (V3_BOOLEAN_FLAGS.has(key)) {
        out.push(`--${key}=true`);
        continue;
      }
    }
    out.push(arg);
  }
  return out;
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const wantJson = rawArgs.includes('--json') || rawArgs.some((a) => a === '--json=true');

  try {
    const parsed = parseArgv(normalizeV3BooleanArgs(rawArgs));
    const { positionals, flags } = parsed;
    const json = getBoolFlag(flags, 'json');

    if (getBoolFlag(flags, 'version') || getBoolFlag(flags, 'v')) {
      if (json) {
        console.log(JSON.stringify({ version: VERSION }));
      } else {
        console.log(VERSION);
      }
      return;
    }

    const command = positionals[0];
    if (!command || getBoolFlag(flags, 'help') || getBoolFlag(flags, 'h')) {
      console.log(HELP_TEXT);
      return;
    }

    if (command === 'search') {
      const query = positionals.slice(1).join(' ').trim();
      if (!query) {
        throw new Error(
          'Missing <query>. Usage: stageblock search <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree] [--type hdri|texture|model] [--limit <n>]',
        );
      }
      const source = parseFetchSource(getStringFlag(flags, 'source'));
      const type = parseAssetType(getStringFlag(flags, 'type'));
      const limit = getNumberFlag(flags, 'limit') ?? 10;
      const timeoutMs = getNumberFlag(flags, 'timeout-ms');
      const cacheDir = getStringFlag(flags, 'cache-dir');

      const result = await searchAssets({
        source,
        query,
        type,
        limit,
        timeoutMs,
        cacheDir,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      printSearchResults(result);
      return;
    }

    if (command === 'fetch') {
      const query = positionals.slice(1).join(' ').trim();
      if (!query) {
        throw new Error(
          'Missing <query>. Usage: stageblock fetch <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree] [--type hdri|texture|model]',
        );
      }
      const source = parseFetchSource(getStringFlag(flags, 'source'));
      const type = parseAssetType(getStringFlag(flags, 'type'));
      const searchOnly = getBoolFlag(flags, 'search-only');
      const limit = getNumberFlag(flags, 'limit');
      const timeoutMs = getNumberFlag(flags, 'timeout-ms');
      const cacheDir = getStringFlag(flags, 'cache-dir');

      if (searchOnly) {
        const searchRes = await searchAssets({
          source,
          query,
          type,
          limit,
          timeoutMs,
          cacheDir,
        });
        if (json) {
          console.log(JSON.stringify(searchRes, null, 2));
          return;
        }
        printSearchResults(searchRes);
        return;
      }

      const res = parseRes(getStringFlag(flags, 'res'));
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const format = parseTextureFormat(getStringFlag(flags, 'format'));
      const ktx2 = getBoolFlag(flags, 'ktx2');
      const codec = parseKtx2Codec(getStringFlag(flags, 'codec'));
      const maxTris = getNumberFlag(flags, 'max-tris');
      const height = getNumberFlag(flags, 'height');
      const mood = parseMood(getStringFlag(flags, 'mood'));
      const maxDownloadMb = getNumberFlag(flags, 'max-download-mb');
      const nodeName = getStringFlag(flags, 'node');
      const largestMesh = getBoolFlag(flags, 'largest-mesh');
      const unlockBorder = getBoolFlag(flags, 'unlock-border');
      const assetName = getStringFlag(flags, 'name');
      const seed = getNonNegativeNumberFlag(flags, 'seed');

      const result = await fetchExternalAsset({
        source,
        query,
        type,
        res,
        outDir,
        profile,
        format,
        ktx2,
        codec,
        maxTris,
        height,
        mood,
        maxDownloadMb,
        timeoutMs,
        nodeName,
        largestMesh,
        unlockBorder,
        cacheDir,
        ...(assetName ? { name: assetName } : {}),
        ...(seed !== undefined ? { seed } : {}),
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      if (result.status === 'NO_MATCH') {
        const sourceLabel = formatSourceLabel(result.source ?? source);
        console.log(`NO_MATCH: No confident ${result.type} match on ${sourceLabel} for "${result.query}".`);
        if (result.topCandidates.length > 0) {
          console.log('Closest candidates:');
          for (const c of result.topCandidates) {
            console.log(`  - ${c.id} (${c.name}) [score=${c.score}, matched=${c.matchedTokens.join(',')}]`);
          }
        }
        return;
      }

      if (result.status === 'TOO_LARGE') {
        console.log(`TOO_LARGE: ${result.message}`);
        if (result.alternatives.length > 0) {
          console.log('Alternative candidates:');
          for (const alt of result.alternatives) {
            console.log(`  - ${alt.id} (${alt.name}) [score=${alt.score}, categories=${alt.categories.join(',')}]`);
          }
        }
        return;
      }

      const m = result.manifest;
      console.log(`Fetched ${m.type} "${m.id}" (${m.license}, ${formatSourceLabel(result.source ?? source)}) -> ${result.outputDir}`);
      console.log(`  Manifest: ${result.manifestPath}`);
      console.log(`  Size:     ${formatBytes(m.metrics.totalBytes)}${result.rawBytes ? ` (from ${formatBytes(result.rawBytes)})` : ''}`);
      if (m.metrics.triangles !== undefined) {
        console.log(`  Tris:     ${m.metrics.triangles}${result.beforeTriangles ? ` (from ${result.beforeTriangles})` : ''}`);
      }
      if (m.bounds) {
        console.log(`  Bounds:   [${m.bounds.size.join(', ')}] m (min.y=${m.bounds.min[1]})`);
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:  ${w}`);
      }
      return;
    }

    if (command === 'generate-pbr') {
      const prompt = positionals.slice(1).join(' ').trim();
      if (!prompt) {
        throw new Error(
          'Missing <prompt>. Usage: stageblock generate-pbr "<surface description>" [--provider auto|gemini|openai|http] [--name <id>] [--out <dir>]',
        );
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const provider = parseImageProvider(getStringFlag(flags, 'provider'));
      const httpUrl = getStringFlag(flags, 'http-url');
      const model = getStringFlag(flags, 'model');
      const size = getNumberFlag(flags, 'size');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const format = parseTextureFormat(getStringFlag(flags, 'format'));
      const ktx2 = getBoolFlag(flags, 'ktx2');
      const codec = parseKtx2Codec(getStringFlag(flags, 'codec'));
      const seamMode = parseSeamMode(getStringFlag(flags, 'seam-mode'));
      const normalStrength = getNumberFlag(flags, 'normal-strength');
      const roughnessMin = getNonNegativeNumberFlag(flags, 'roughness-min');
      const roughnessMax = getNonNegativeNumberFlag(flags, 'roughness-max');
      const metalness = getNonNegativeNumberFlag(flags, 'metalness');
      const mood = parseMood(getStringFlag(flags, 'mood'));
      const maxKb = getNumberFlag(flags, 'max-kb');
      const decal = getBoolFlag(flags, 'decal');
      const chromaKey = getStringFlag(flags, 'chroma-key');
      const inferenceMode = parseInferenceMode(getStringFlag(flags, 'inference-mode'));
      const keepRaw = getBoolFlag(flags, 'keep-raw');
      const noCache = getBoolFlag(flags, 'no-cache');
      const cacheDir = getStringFlag(flags, 'cache-dir');
      const timeoutMs = getNumberFlag(flags, 'timeout-ms');

      const result = await generatePbr({
        prompt,
        outDir,
        name,
        provider,
        httpUrl,
        model,
        size,
        profile,
        format,
        ktx2,
        codec,
        seamMode,
        normalStrength,
        roughnessMin,
        roughnessMax,
        metalness,
        mood,
        maxKb,
        decal,
        chromaKey,
        inferenceMode,
        keepRaw,
        noCache,
        cacheDir,
        timeoutMs,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      if (result.status === 'UNAVAILABLE') {
        console.log(`UNAVAILABLE (${result.provider}/${result.model}): ${result.reason}`);
        console.log(`  Fallback: ${result.fallback} — ${result.recommendation}`);
        return;
      }

      console.log(
        `Generated & compiled PBR "${result.manifest.id}" (${result.provider}/${result.model}${result.cached ? ', cached' : ''}) -> ${result.outputDir}`,
      );
      console.log(`  Manifest: ${result.manifestPath}`);
      console.log(`  Size:     ${formatBytes(result.manifest.metrics.totalBytes)} (${result.manifest.metrics.resolution ?? '1k'})`);
      return;
    }

    if (command === 'generate-model') {
      const imagePath = positionals[1];
      if (!imagePath) {
        throw new Error(
          'Missing <image>. Usage: stageblock generate-model <image> --provider meshy|tripo|hunyuan3d [--out <dir>]',
        );
      }
      const provider = getStringFlag(flags, 'provider');
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const height = getNumberFlag(flags, 'height');
      const maxTris = getNumberFlag(flags, 'max-tris');
      const maxTex = getNumberFlag(flags, 'max-tex');
      const mood = parseMood(getStringFlag(flags, 'mood'));
      const nodeName = getStringFlag(flags, 'node');
      const largestMesh = getBoolFlag(flags, 'largest-mesh');
      const unlockBorder = getBoolFlag(flags, 'unlock-border');
      const prompt = getStringFlag(flags, 'prompt');
      const pollIntervalMs = getNumberFlag(flags, 'poll-interval-ms');
      const timeoutMs = getNumberFlag(flags, 'timeout-ms');
      const keepRaw = getBoolFlag(flags, 'keep-raw');

      const result = await generateModel({
        imagePath,
        provider,
        outDir,
        name,
        height,
        maxTris,
        maxTex,
        mood,
        nodeName,
        largestMesh,
        unlockBorder,
        prompt,
        pollIntervalMs,
        timeoutMs,
        keepRaw,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(
        `Generated & ingested "${result.manifest.id}" via ${result.provider} (task=${result.taskId}) -> ${result.outputPath}`,
      );
      console.log(`  Manifest: ${result.manifestPath}`);
      console.log(
        `  Bytes:    ${formatBytes(result.before.totalBytes)} -> ${formatBytes(result.after.totalBytes)}`,
      );
      console.log(`  Tris:     ${result.before.triangles} -> ${result.after.triangles}`);
      console.log(`  Textures: ${result.before.textures} -> ${result.after.textures}`);
      if (result.rawPath) {
        console.log(`  Raw:      ${result.rawPath}`);
      }
      if (result.manifest.bounds) {
        console.log(
          `  Bounds:   [${result.manifest.bounds.size.join(', ')}] m (min.y=${result.manifest.bounds.min[1]})`,
        );
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:  ${w}`);
      }
      return;
    }

    if (command === 'ingest') {
      const inputPath = positionals[1];
      if (!inputPath) {
        throw new Error('Missing <input.glb|.gltf>. Usage: stageblock ingest <input> [--out <dir>]');
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const format = parseTextureFormat(getStringFlag(flags, 'format'));
      const ktx2 = getBoolFlag(flags, 'ktx2');
      const codec = parseKtx2Codec(getStringFlag(flags, 'codec'));
      const height = getNumberFlag(flags, 'height');
      const maxTris = getNumberFlag(flags, 'max-tris');
      const maxTex = getNumberFlag(flags, 'max-tex');
      const mood = parseMood(getStringFlag(flags, 'mood'));
      const nodeName = getStringFlag(flags, 'node');
      const largestMesh = getBoolFlag(flags, 'largest-mesh');
      const unlockBorder = getBoolFlag(flags, 'unlock-border');

      const result = await ingestAsset({
        inputPath,
        outDir,
        name,
        profile,
        format,
        ktx2,
        codec,
        height,
        maxTris,
        maxTex,
        mood,
        nodeName,
        largestMesh,
        unlockBorder,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(`Ingested "${result.manifest.id}" -> ${result.outputPath}`);
      console.log(`  Manifest: ${result.manifestPath}`);
      console.log(`  Bytes:    ${formatBytes(result.before.totalBytes)} -> ${formatBytes(result.after.totalBytes)}`);
      console.log(`  Tris:     ${result.before.triangles} -> ${result.after.triangles}`);
      console.log(`  Textures: ${result.before.textures} -> ${result.after.textures}`);
      if (result.manifest.bounds) {
        console.log(`  Bounds:   [${result.manifest.bounds.size.join(', ')}] m (min.y=${result.manifest.bounds.min[1]})`);
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:  ${w}`);
      }
      return;
    }

    if (command === 'ingest-splat') {
      const inputPath = positionals[1];
      if (!inputPath) {
        throw new Error(
          'Missing <input.ply|.splat|.spz>. Usage: stageblock ingest-splat <input> [--out <dir>] [--max-splats 150000]',
        );
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const format = parseSplatFormat(getStringFlag(flags, 'format'));
      const maxSplats = getNumberFlag(flags, 'max-splats');
      const minAlpha = getNonNegativeNumberFlag(flags, 'min-alpha');
      const height = getNumberFlag(flags, 'height');
      const scale = getNumberFlag(flags, 'scale');
      const maxKb = getNumberFlag(flags, 'max-kb');
      const preserveOrigin = getBoolFlag(flags, 'preserve-origin');
      const flipY = getBoolFlag(flags, 'flip-y');

      const result = await ingestSplat({
        inputPath,
        outDir,
        name,
        format,
        maxSplats,
        minAlpha,
        height,
        scale,
        maxKb,
        preserveOrigin,
        flipY,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(`Ingested splat "${result.manifest.id}" (${result.format}) -> ${result.outputPath}`);
      console.log(`  Manifest: ${result.manifestPath}`);
      console.log(`  Bytes:    ${formatBytes(result.before.totalBytes)} -> ${formatBytes(result.after.totalBytes)}`);
      console.log(
        `  Splats:   ${result.before.splats} -> ${result.after.splats} (pruned alpha=${result.prunedAlpha}, budget=${result.prunedBudget})`,
      );
      if (result.manifest.bounds) {
        console.log(`  Bounds:   [${result.manifest.bounds.size.join(', ')}] m (min.y=${result.manifest.bounds.min[1]})`);
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:  ${w}`);
      }
      return;
    }

    if (command === 'create') {
      const dir = positionals[1] ?? getStringFlag(flags, 'dir');
      if (!dir) {
        throw new Error(
          'Missing <dir>. Usage: stageblock create <dir> [--template blank|minimal|stylized|architectural] [--world <kind>] [--blank] [--no-starter-meshes] [--profile web|showcase|cinema]',
        );
      }
      const blankFlag = getBoolFlag(flags, 'blank');
      const noStarterMeshesFlag = getBoolFlag(flags, 'no-starter-meshes');
      const world = getStringFlag(flags, 'world');
      const direction = getStringFlag(flags, 'direction');
      const cameraFraming = parseCameraFraming(getStringFlag(flags, 'camera'));
      const realism = getNumberFlag(flags, 'realism');
      const density = getNumberFlag(flags, 'density');
      const life = getNumberFlag(flags, 'life');
      const dials =
        realism !== undefined || density !== undefined || life !== undefined
          ? {
              ...(realism !== undefined ? { realism } : {}),
              ...(density !== undefined ? { density } : {}),
              ...(life !== undefined ? { life } : {}),
            }
          : undefined;
      const template = parseTemplate(getStringFlag(flags, 'template')) ?? (blankFlag ? 'blank' : undefined);
      const includeStarterMeshes =
        blankFlag || noStarterMeshesFlag ? false : undefined;
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const noSkill = getBoolFlag(flags, 'no-skill');
      const force = getBoolFlag(flags, 'force');
      const registryDir = getStringFlag(flags, 'registry');
      const skillPath = getStringFlag(flags, 'skill');

      const result = await createProject({
        dir,
        template,
        world,
        direction,
        dials,
        cameraFraming,
        includeStarterMeshes,
        profile,
        installSkill: !noSkill,
        force,
        registryDir,
        skillPath,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(
        `Created Stageblock project (${result.template}, profile=${result.profile}, starterMeshes=${result.includeStarterMeshes}) in ${result.projectDir}`,
      );
      if (result.world) {
        console.log(`  World:      ${result.world}`);
      }
      console.log(`  Blocks:     ${result.addedBlocks.length} copied to ${result.blocksDir}`);
      console.log(`  Vite cfg:   ${result.viteConfigPath}`);
      if (result.installedSkillPath) {
        console.log(`  Skill:      ${result.installedSkillPath}`);
      }
      console.log('Next steps: cd into the folder, run "npm install && npm run dev"');
      return;
    }

    if (command === 'init') {
      const dir = getStringFlag(flags, 'dir');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const installSkill = getBoolFlag(flags, 'install-skill');
      const registryDir = getStringFlag(flags, 'registry');
      const skillPath = getStringFlag(flags, 'skill');

      const result = await initProject({ dir, profile, installSkill, registryDir, skillPath });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`Initialized Stageblock in ${result.projectDir} (profile=${result.profile})`);
      console.log(`  Blocks dir: ${result.blocksDir}`);
      console.log(`  Config:     ${result.configPath}`);
      if (result.viteConfigPath) {
        console.log(`  Vite cfg:   ${result.viteConfigPath}`);
      }
      if (result.installedSkillPath) {
        console.log(`  Skill:      ${result.installedSkillPath}`);
      }
      console.log(`  Available:  ${result.availableBlocks.join(', ') || '(none)'}`);
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:    ${w}`);
      }
      return;
    }

    if (command === 'add') {
      const blocks = positionals.slice(1);
      const dir = getStringFlag(flags, 'dir');
      const all = getBoolFlag(flags, 'all');
      const registryDir = getStringFlag(flags, 'registry');
      const from = getStringFlag(flags, 'from');
      const force = getBoolFlag(flags, 'force');

      if (from) {
        const result = await installExternalBlocks({ blocks, dir, from, force });
        if (json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }
        console.log(`Installed ${result.installed.length} community block(s) from ${result.source} into ${result.blocksDir}:`);
        for (const item of result.installed) {
          console.log(`  - ${item.name} -> ${item.destPath}`);
        }
        return;
      }

      const result = await addBlocks({ blocks, dir, all, registryDir });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`Added ${result.added.length} Stageblock block(s) into ${result.blocksDir}:`);
      for (const item of result.added) {
        console.log(`  - ${item.name} -> ${item.destPath}`);
      }
      return;
    }

    if (command === 'sync') {
      const dir = getStringFlag(flags, 'dir') ?? positionals[1];
      const dryRun = getBoolFlag(flags, 'dry-run');
      const force = getBoolFlag(flags, 'force');
      const addMissing = getBoolFlag(flags, 'add-missing');
      const registryDir = getStringFlag(flags, 'registry');
      const blocksRaw = getStringFlag(flags, 'blocks');
      const blocks = blocksRaw
        ? blocksRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

      const result = await syncBlocks({
        dir,
        blocks,
        dryRun,
        force,
        addMissing,
        registryDir,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(
        `Stageblock Sync (v${result.cliVersion}${result.dryRun ? ', dry-run' : ''}) — ${result.status} [${result.projectDir}]`,
      );
      console.log(
        `  In sync: ${result.inSync.length} | Updated: ${result.updated.length} | Added: ${result.added.length} | Skipped: ${result.skipped.length}`,
      );
      for (const entry of result.entries) {
        if (entry.status !== 'in-sync') {
          console.log(
            `  [${entry.status}] ${entry.name}${entry.reason ? ` (${entry.reason})` : ''}`,
          );
        }
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning: ${w}`);
      }
      return;
    }

    if (command === 'export') {
      const projectDir = positionals[1] ?? getStringFlag(flags, 'dir') ?? process.cwd();
      const format = parseExportFormat(getStringFlag(flags, 'format'));
      const outPath = getStringFlag(flags, 'out');
      const sceneSpecPath = getStringFlag(flags, 'spec');
      const distDir = getStringFlag(flags, 'dist');
      const noBuild = getBoolFlag(flags, 'no-build');
      const compress = getBoolFlag(flags, 'compress');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const registryDir = getStringFlag(flags, 'registry');

      const result = await exportProject({
        projectDir,
        format,
        outPath,
        sceneSpecPath,
        distDir,
        runBuild: !noBuild,
        compress,
        profile,
        registryDir,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(
        `Exported ${result.format} (${result.status}) -> ${result.outPath} (${formatBytes(result.totalBytes)}, ${result.fileCount} file(s))`,
      );
      if (result.manifestPath) {
        console.log(`  Manifest:  ${result.manifestPath}`);
      }
      if (result.meshCount !== undefined) {
        console.log(`  Geometry:  ${result.meshCount} mesh(es), ${result.triangles ?? 0} triangle(s)`);
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:   ${w}`);
      }
      return;
    }

    if (command === 'cache') {
      const subcmd = (positionals[1] ?? 'status').toLowerCase();
      const cacheDir = getStringFlag(flags, 'cache-dir');
      const namespace = getStringFlag(flags, 'namespace');

      if (subcmd === 'status') {
        const result = await getCacheStatus({ cacheDir });
        if (json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }
        console.log(`Stageblock Cache [${result.cacheDir}]`);
        console.log(`  Entries: ${result.entryCount} (${formatBytes(result.totalBytes)})`);
        for (const [ns, info] of Object.entries(result.namespaces)) {
          console.log(`  - ${ns}: ${info.count} entry(s), ${formatBytes(info.bytes)}`);
        }
        return;
      }

      if (subcmd === 'clear') {
        const result = await clearCache({ cacheDir, namespace });
        if (json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }
        console.log(
          `Cleared ${result.removedEntries} cache entry(s) (${formatBytes(result.freedBytes)}) from ${result.cacheDir}${result.namespace ? ` [namespace=${result.namespace}]` : ''}`,
        );
        return;
      }

      throw new Error(`Invalid cache subcommand "${subcmd}". Expected "status" or "clear".`);
    }

    if (command === 'pack-card') {
      const inputPath = positionals[1];
      if (!inputPath) {
        throw new Error('Missing <input.png>. Usage: stageblock pack-card <input.png> [--out <dir>] [--chroma-key <hex>]');
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const format = parseTextureFormat(getStringFlag(flags, 'format'));
      const ktx2 = getBoolFlag(flags, 'ktx2');
      const codec = parseKtx2Codec(getStringFlag(flags, 'codec'));
      const size = getNumberFlag(flags, 'size');
      const maxKb = getNumberFlag(flags, 'max-kb');
      const bleedPx = getNonNegativeNumberFlag(flags, 'bleed-px');
      const alphaTest = getNonNegativeNumberFlag(flags, 'alpha-test');
      if (alphaTest !== undefined && alphaTest > 1) {
        throw new Error(`Invalid numeric value for --alpha-test: "${alphaTest}" (must be between 0 and 1)`);
      }
      const chromaKey = getStringFlag(flags, 'chroma-key');
      const chromaTolerance = getNonNegativeNumberFlag(flags, 'chroma-tolerance');
      const chromaFeather = getNonNegativeNumberFlag(flags, 'chroma-feather');

      const result = await packCard({
        inputPath,
        outDir,
        name,
        profile,
        format,
        ktx2,
        codec,
        size,
        maxKb,
        bleedPx,
        alphaTest,
        chromaKey,
        chromaTolerance,
        chromaFeather,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(`Packed RGBA card "${result.manifest.id}" -> ${result.outputPath}`);
      console.log(`  Manifest: ${result.manifestPath}`);
      console.log(`  Size:     ${formatBytes(result.beforeBytes)} -> ${formatBytes(result.afterBytes)} (${result.width}x${result.height})`);
      console.log(
        `  Coverage: ${result.coveragePct}% opaque (bleed=${result.bleedPx}px, alphaTest=${result.manifest.card?.alphaTest}${result.chromaKey ? `, chromaKey=${result.chromaKey}` : ''})`,
      );
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:  ${w}`);
      }
      return;
    }

    if (command === 'pack-pbr') {
      const albedoPath = getStringFlag(flags, 'albedo');
      const heightPath = getStringFlag(flags, 'height');
      const autoHeight = getBoolFlag(flags, 'auto-height');
      const delight = getBoolFlag(flags, 'delight');
      const estimateNormals = getBoolFlag(flags, 'estimate-normals');
      const decal = getBoolFlag(flags, 'decal');
      if (!albedoPath) {
        throw new Error(
          'Missing --albedo <file>. Usage: stageblock pack-pbr --albedo <file> (--height <file> | --auto-height | --estimate-normals | --decal) [--out <dir>]',
        );
      }
      if (!heightPath && !autoHeight && !estimateNormals && !decal) {
        throw new Error(
          'Missing --height <file> (or pass --auto-height, --estimate-normals, or --decal to derive relief from --albedo).',
        );
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const format = parseTextureFormat(getStringFlag(flags, 'format'));
      const ktx2 = getBoolFlag(flags, 'ktx2');
      const codec = parseKtx2Codec(getStringFlag(flags, 'codec'));
      const size = getNumberFlag(flags, 'size');
      const normalStrength = getNumberFlag(flags, 'normal-strength');
      const roughnessMin = getNonNegativeNumberFlag(flags, 'roughness-min');
      const roughnessMax = getNonNegativeNumberFlag(flags, 'roughness-max');
      const metalness = getNonNegativeNumberFlag(flags, 'metalness');
      const noTile = getBoolFlag(flags, 'no-tile');
      const seamModeFlag = parseSeamMode(getStringFlag(flags, 'seam-mode'));
      const seamMode: PackPbrSeamMode | undefined = seamModeFlag ?? (noTile ? 'none' : undefined);
      const maxKb = getNumberFlag(flags, 'max-kb');
      const mood = parseMood(getStringFlag(flags, 'mood'));
      const alphaPath = getStringFlag(flags, 'alpha');
      const alphaTest = getNonNegativeNumberFlag(flags, 'alpha-test');
      if (alphaTest !== undefined && alphaTest > 1) {
        throw new Error(
          `Invalid numeric value for --alpha-test: "${alphaTest}" (must be between 0 and 1)`,
        );
      }
      const chromaKey = getStringFlag(flags, 'chroma-key');
      const chromaTolerance = getNonNegativeNumberFlag(flags, 'chroma-tolerance');
      const chromaFeather = getNonNegativeNumberFlag(flags, 'chroma-feather');
      const inferenceUrl = getStringFlag(flags, 'inference-url');
      const inferenceMode = parseInferenceMode(getStringFlag(flags, 'inference-mode'));

      const result = await packPbr({
        albedoPath,
        heightPath,
        autoHeight,
        outDir,
        name,
        profile,
        format,
        ktx2,
        codec,
        size,
        normalStrength,
        roughnessMin,
        roughnessMax,
        metalness,
        tile: seamMode !== undefined ? seamMode !== 'none' : undefined,
        seamMode,
        maxKb,
        mood,
        delight,
        estimateNormals,
        decal,
        alphaPath,
        alphaTest,
        chromaKey,
        chromaTolerance,
        chromaFeather,
        inferenceUrl,
        inferenceMode,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      const modeTags = [
        result.autoHeight ? 'auto-height' : null,
        result.delighted ? 'delighted' : null,
        result.normalsEstimated ? 'estimated-normals' : null,
        result.decal ? 'decal' : null,
      ].filter((tag): tag is string => tag !== null);
      const mapLabel = result.textureFormat === 'ktx2' ? 'KTX2' : 'WebP';
      console.log(
        `Packed PBR set "${result.manifest.id}" (${result.size}px${modeTags.length > 0 ? `, ${modeTags.join(', ')}` : ''}) -> ${result.outputDir}`,
      );
      console.log(`  Manifest:    ${result.manifestPath}`);
      console.log(`  Size:        ${formatBytes(result.manifest.metrics.totalBytes)} (3 ${mapLabel} maps)`);
      console.log(`  Normal Mean: RGB(${result.normalMeanRGB.join(', ')})`);
      console.log(
        `  Seam L/R:    ${result.seamBefore.albedo.leftRightMad} -> ${result.seamAfter.albedo.leftRightMad}`,
      );
      if (result.decal) {
        console.log(
          `  Decal:       wrap=${result.decal.wrapMode}, hasAlpha=${result.decal.hasAlpha}, coverage=${result.decal.coveragePct}%`,
        );
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:     ${w}`);
      }
      return;
    }

    if (command === 'compress-ktx2' || command === 'ktx2') {
      const inputPath = positionals[1];
      if (!inputPath) {
        throw new Error(
          'Missing <input>. Usage: stageblock compress-ktx2 <input> [--out <dir>] [--name <id>] [--profile web|showcase|cinema] [--codec etc1s|uastc]',
        );
      }
      const outDir = getStringFlag(flags, 'out');
      const name = getStringFlag(flags, 'name');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const codec = parseKtx2Codec(getStringFlag(flags, 'codec'));
      const size = getNumberFlag(flags, 'size');
      const maxKb = getNumberFlag(flags, 'max-kb');
      const normal = getBoolFlag(flags, 'normal');
      const linear = getBoolFlag(flags, 'linear');
      const flipY = flags['flip-y'] !== undefined ? getBoolFlag(flags, 'flip-y') : undefined;
      const mipmaps = getBoolFlag(flags, 'no-mipmaps') ? false : true;

      const result = await compressKtx2({
        inputPath,
        outDir,
        name,
        profile,
        codec,
        size,
        normal,
        linear,
        flipY,
        mipmaps,
        maxKb,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(
        `Compressed KTX2 (${result.mode}, ${result.codec}/${result.supercompression}, profile=${result.profile}) -> ${result.outputPath}`,
      );
      console.log(`  Bytes:    ${formatBytes(result.beforeBytes)} -> ${formatBytes(result.afterBytes)}`);
      if (result.width && result.height) {
        console.log(`  Dims:     ${result.width}x${result.height} (mips=${result.levelCount ?? 1})`);
      }
      if (result.manifestPath) {
        console.log(`  Manifest: ${result.manifestPath}`);
      }
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:  ${w}`);
      }
      return;
    }

    if (command === 'doctor') {
      const dir = getStringFlag(flags, 'dir');
      const profile = parseProfile(getStringFlag(flags, 'profile'));
      const assetsDir = getStringFlag(flags, 'assets');
      const maxAssetsMb = getNumberFlag(flags, 'max-assets-mb');
      const registryDir = getStringFlag(flags, 'registry');
      const fix = getBoolFlag(flags, 'fix');

      const result = await runDoctor({
        dir,
        profile,
        assetsDir,
        maxAssetsMb,
        registryDir,
        fix,
      });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `Stageblock Doctor (v${result.cliVersion}, profile=${result.profile}${fix ? ', fixed' : ''}) — ${result.status} [${result.projectDir}]`,
        );
        for (const c of result.checks) {
          const badge = c.status === 'pass' ? 'PASS' : c.status === 'warn' ? 'WARN' : 'FAIL';
          console.log(`  [${badge}] ${c.id}: ${c.message}`);
        }
      }
      if (result.status === 'ERROR') {
        process.exitCode = 1;
      }
      return;
    }

    if (command === 'inspect') {
      const url = getStringFlag(flags, 'url') ?? positionals[1];
      if (!url) {
        throw new Error(
          'Missing --url. Usage: stageblock inspect --url <url> [--out <dir>] [--views hero,orbit-left,...,depth,normals] [--ref <image>] [--blueprint <path>]',
        );
      }
      const outDir = getStringFlag(flags, 'out');
      const { width, height } = parseVideoSize(getStringFlag(flags, 'size') ?? '1280x720');
      const perfDpr = getNumberFlag(flags, 'dpr');
      const views = parseInspectViews(getStringFlag(flags, 'views'));
      const refImagePath = getStringFlag(flags, 'ref');
      const refsDir = getStringFlag(flags, 'refs-dir') ?? getStringFlag(flags, 'refs');
      const motionStrip = getBoolFlag(flags, 'motion-strip') || getBoolFlag(flags, 'motion');
      const motionFrames = getNumberFlag(flags, 'motion-frames');
      const contactSheet = getBoolFlag(flags, 'contact-sheet');
      const preserveRuns = getBoolFlag(flags, 'history');
      const isStudioScene = getBoolFlag(flags, 'studio');
      const blueprintPath = getStringFlag(flags, 'blueprint');
      const autoZoomDefects = !getBoolFlag(flags, 'no-auto-zoom-defects');
      const reuseSession = getBoolFlag(flags, 'reuse-session');
      const waitMs = getNonNegativeNumberFlag(flags, 'wait-ms');
      const chromePath = getStringFlag(flags, 'chrome');

      const result = await inspectScene({
        url,
        outDir,
        width,
        height,
        ...(perfDpr !== undefined ? { perfDpr } : {}),
        views,
        refImagePath,
        refsDir,
        motionStrip,
        motionFrames,
        contactSheet,
        preserveRuns,
        isStudioScene,
        blueprintPath,
        autoZoomDefects,
        reuseSession,
        waitMs,
        chromePath,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `Stageblock Inspect — ${result.status} (${result.captures.length} view(s), ${result.size}, driver=${result.driver}) -> ${result.outDir}`,
        );
        for (const cap of result.captures) {
          console.log(`  [${cap.view}] ${cap.path} (${formatBytes(cap.bytes)})`);
        }
        for (const defect of result.defectCaptures ?? []) {
          console.log(`  [defect:${defect.reason}] ${defect.entity} -> ${defect.path}`);
        }
        if (result.comparePath) {
          const pd = result.perceptualDiff;
          console.log(
            `  [compare] ${result.comparePath}${pd ? ` (score=${pd.overallScore}/100, ssim=${pd.ssim}, edgeIoU=${pd.edgeIoU}, dE=${pd.paletteDeltaE})` : ''}`,
          );
        }
        if (result.visualCheck?.contactSheetPath) {
          console.log(`  [contact-sheet] ${result.visualCheck.contactSheetPath}`);
        }
        if (result.visualCheck?.reportPath) {
          console.log(`  [report] ${result.visualCheck.reportPath}`);
        }
        for (const hf of result.visualCheck?.hardFlags ?? []) {
          console.log(`  MUST FIX:       ${hf}`);
        }
        if (result.blueprintReport) {
          console.log(
            `  [blueprint] ${result.blueprintReport.pass ? 'PASS' : 'FAIL'} — ${result.blueprintReport.summary}`,
          );
        }
        if (result.consoleErrors.length > 0) {
          console.log(`  Console errors: ${result.consoleErrors.length}`);
        }
        if (result.pageErrors.length > 0) {
          console.log(`  Page errors:    ${result.pageErrors.length}`);
        }
        for (const w of result.warnings ?? []) {
          console.log(`  Warning:        ${w}`);
        }
      }
      if (result.status === 'FAIL') {
        process.exitCode = 1;
      }
      return;
    }

    if (command === 'record') {
      const url = getStringFlag(flags, 'url') ?? positionals[1];
      if (!url) {
        throw new Error(
          'Missing --url. Usage: stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080] [--out output.mp4]',
        );
      }
      const durationSec = getNumberFlag(flags, 'duration');
      if (durationSec === undefined) {
        throw new Error('Missing --duration <sec>. Usage: stageblock record --url <url> --duration <sec>');
      }
      const fps = getNumberFlag(flags, 'fps') ?? 30;
      const { width, height } = parseVideoSize(getStringFlag(flags, 'size'));
      const loopOverlapSec = getNonNegativeNumberFlag(flags, 'loop-overlap') ?? 0;
      const audioPath = getStringFlag(flags, 'audio');
      const outPath = getStringFlag(flags, 'out') ?? 'output.mp4';
      const waitMs = getNonNegativeNumberFlag(flags, 'wait-ms');
      const chromePath = getStringFlag(flags, 'chrome');
      const ffmpegPath = getStringFlag(flags, 'ffmpeg');

      const result = await recordSceneVideo({
        url,
        durationSec,
        fps,
        width,
        height,
        loopOverlapSec,
        audioPath,
        outPath,
        waitMs,
        chromePath,
        ffmpegPath,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(`Recorded ${result.width}x${result.height}@${result.fps}fps (${result.durationSec}s, ${result.capturedFrames} frames) -> ${result.outputPath}`);
      console.log(`  Size:   ${formatBytes(result.totalBytes)} (driver=${result.driver}, deterministic=${result.usedDeterministicStep})`);
      for (const w of result.warnings ?? []) {
        console.log(`  Warning: ${w}`);
      }
      return;
    }

    if (command === 'fetch-geo') {
      const result = await runFetchGeoCommand(parsed);
      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(
        `Fetched geo context "${result.id}" (provider=${result.activeProvider}, dem=${result.demProvider}${result.fallbackUsed ? ', fallback=true' : ''}) -> ${result.geoPath}`,
      );
      console.log(`  Manifest:  ${result.manifestPath}`);
      console.log(
        `  Features:  ${result.buildingCount} building(s), ${result.roadCount} road(s), ${result.waterCount} water feature(s)`,
      );
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:   ${w}`);
      }
      return;
    }

    if (command === 'fix') {
      const url = getStringFlag(flags, 'url');
      const specPath = getStringFlag(flags, 'spec') ?? (!url ? positionals[1] : undefined);
      const dir = getStringFlag(flags, 'dir');
      const write = getBoolFlag(flags, 'write');
      const patchOut = getStringFlag(flags, 'out') ?? getStringFlag(flags, 'patch-out');
      const floatTolerance = getNonNegativeNumberFlag(flags, 'float-tolerance');
      const overlapTolerance = getNonNegativeNumberFlag(flags, 'overlap-tolerance');
      const chromePath = getStringFlag(flags, 'chrome');

      const result = await runFixScene({
        url,
        specPath,
        dir,
        write,
        patchOut,
        floatTolerance,
        overlapTolerance,
        chromePath,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(`Stageblock Fix (${result.mode}) — ${result.status} [${result.target}]`);
      console.log(`  Actions applied: ${result.actions.length}`);
      for (const a of result.actions) {
        console.log(`  - [${a.kind}] ${a.target}: ${a.detail}`);
      }
      if (result.wroteSpec) console.log(`  Wrote spec:  ${result.wroteSpec}`);
      if (result.wrotePatch) console.log(`  Wrote patch: ${result.wrotePatch}`);
      return;
    }

    if (command === 'plan') {
      const world = getStringFlag(flags, 'world') ?? positionals.slice(1).join(' ').trim();
      if (!world) {
        throw new Error(
          'Usage: stageblock plan --world "<world description>" [--direction <id>] [--realism <1-10>] [--density <1-10>] [--life <1-10>] [--camera ground-level|eye-level|low-drone] [--dir <dir>] [--out <path>] [--json]',
        );
      }
      const dir = getStringFlag(flags, 'dir');
      const outPath = getStringFlag(flags, 'out');
      const direction = getStringFlag(flags, 'direction');
      const cameraFraming = parseCameraFraming(getStringFlag(flags, 'camera'));
      const realism = getNumberFlag(flags, 'realism');
      const density = getNumberFlag(flags, 'density');
      const life = getNumberFlag(flags, 'life');
      const dials =
        realism !== undefined || density !== undefined || life !== undefined
          ? {
              ...(realism !== undefined ? { realism } : {}),
              ...(density !== undefined ? { density } : {}),
              ...(life !== undefined ? { life } : {}),
            }
          : undefined;
      const noWrite = getBoolFlag(flags, 'no-write');
      const write = noWrite ? false : undefined;

      const result = await runPlanWorld({
        world,
        dir,
        outPath,
        write,
        direction,
        dials,
        cameraFraming,
      });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      const bp = result.blueprint;
      console.log(`World DNA Blueprint: "${bp.subject}"`);
      console.log(`  Direction:   ${bp.artDirection.id} (${bp.artDirection.name})`);
      console.log(
        `  Dials:       REALISM ${bp.declare.dials.realism} · DENSITY ${bp.declare.dials.density} · LIFE ${bp.declare.dials.life} (${bp.declare.cameraFraming})`,
      );
      console.log(`  Environment: ${bp.worldDna.environment} | Mood: ${bp.worldDna.lightingMood} | Wetness: ${bp.worldDna.wetness}`);
      console.log(`  Signature:   ${bp.artDirection.signature}`);
      console.log(`  Blocks:      ${bp.recommendedBlocks.join(', ')}`);
      console.log(`  Enable:      ${bp.visualPipeline.enable.join(', ')}`);
      if (result.writtenPath) {
        console.log(`  Written:     ${result.writtenPath}`);
      }
      return;
    }

    if (command === 'fetch-refs') {
      const dir = getStringFlag(flags, 'dir');
      const outDir = getStringFlag(flags, 'out');
      const planPath = getStringFlag(flags, 'plan');
      const blueprintPath = getStringFlag(flags, 'from-blueprint');
      const shots = parseShotArgs(process.argv.slice(2));
      const perShot = getNumberFlag(flags, 'per');
      const width = getNumberFlag(flags, 'width');
      const rejectPath = getStringFlag(flags, 'reject');
      const timeoutMs = getNonNegativeNumberFlag(flags, 'timeout-ms');

      const result = await fetchReferencePhotos({
        dir,
        outDir,
        planPath,
        blueprintPath,
        shots: Object.keys(shots).length > 0 ? shots : undefined,
        perShot,
        width,
        rejectPath,
        timeoutMs,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`Stageblock Fetch Refs — ${result.status} (${result.totalSaved} photo(s)) -> ${result.outDir}`);
      for (const s of result.shots) {
        console.log(`  [${s.shot}] ${s.saved.length} saved (skipped license=${s.skippedLicense}, rejected=${s.skippedRejected})`);
      }
      console.log(`  Credits:      ${result.creditsPath}`);
      console.log(`  Observations: ${result.observationsPath}`);
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:      ${w}`);
      }
      return;
    }

    if (command === 'preview') {
      const target = positionals[1] ?? getStringFlag(flags, 'dir') ?? process.cwd();
      const port = getNonNegativeNumberFlag(flags, 'port');
      const host = getStringFlag(flags, 'host');
      const handle = await startPreviewServer({ target, port, host });

      if (json) {
        console.log(
          JSON.stringify(
            {
              status: 'OK',
              url: handle.url,
              port: handle.port,
              target: handle.target,
              kind: handle.kind,
            },
            null,
            2,
          ),
        );
      } else {
        console.log(`Stageblock Preview (${handle.kind}) serving ${handle.target}`);
        console.log(`  URL: ${handle.url}`);
        console.log('  Press Ctrl+C to stop.');
      }

      await new Promise<void>((resolve) => {
        const stop = () => {
          void handle.close().finally(resolve);
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
      return;
    }

    if (command === 'verify') {
      const url = getStringFlag(flags, 'url');
      const candidateImage = getStringFlag(flags, 'candidate');
      const goldenPath = getStringFlag(flags, 'golden');
      const updateGolden = getBoolFlag(flags, 'update-golden');
      const forceGolden = getBoolFlag(flags, 'force-golden');
      const outDir = getStringFlag(flags, 'out');
      const minSsim = getNonNegativeNumberFlag(flags, 'min-ssim');
      const minScore = getNonNegativeNumberFlag(flags, 'min-score');
      const maxDrawCalls = getNumberFlag(flags, 'max-draw-calls');
      const maxPasses = getNumberFlag(flags, 'max-passes');
      const blueprintPath = getStringFlag(flags, 'blueprint');
      const refsDir = getStringFlag(flags, 'refs-dir') ?? getStringFlag(flags, 'refs');
      const strictVisual = getBoolFlag(flags, 'strict-visual');
      const isStudioScene = getBoolFlag(flags, 'studio') ? true : undefined;
      const size = getStringFlag(flags, 'size');
      const chromePath = getStringFlag(flags, 'chrome');

      const result = await runVerifyScene({
        url,
        candidateImage,
        goldenPath,
        updateGolden,
        forceGolden,
        outDir,
        minSsim,
        minScore,
        maxDrawCalls,
        maxPasses,
        blueprintPath,
        refsDir,
        strictVisual,
        isStudioScene,
        size,
        chromePath,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Stageblock Verify (${result.mode}) — ${result.status}`);
        for (const c of result.checks) {
          console.log(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.id}: ${c.message}`);
        }
        if (result.diffHeatmapPath) {
          console.log(`  Diff heatmap: ${result.diffHeatmapPath}`);
        }
      }
      if (!result.pass) {
        process.exitCode = 1;
      }
      return;
    }

    if (command === 'mcp') {
      await runMcpServer();
      return;
    }

    throw new Error(`Unknown command "${command}". Run "stageblock --help" for usage.`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (wantJson) {
      console.log(JSON.stringify({ status: 'ERROR', error: message }, null, 2));
    } else {
      console.error(`Error: ${message}`);
    }
    process.exitCode = 1;
  }
}

void main();
