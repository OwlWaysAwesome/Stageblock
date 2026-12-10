#!/usr/bin/env node
import {
  getBoolFlag,
  getNonNegativeNumberFlag,
  getNumberFlag,
  getStringFlag,
  parseArgv,
} from './args.js';
import { runDoctor } from './doctor.js';
import { ingestAsset } from './ingest.js';
import { ingestSplat } from './ingestSplat.js';
import { packCard } from './packCard.js';
import { packPbr } from './packPbr.js';
import { fetchAsset } from './polyhaven.js';
import { parseVideoSize, recordSceneVideo } from './record.js';
import { addBlocks, initProject } from './scaffold.js';
import {
  ASSET_TYPES,
  MOOD_PRESETS,
  type AssetType,
  type MoodPreset,
  type PackPbrSeamMode,
  type SplatOutputFormat,
} from './types.js';
import { CLI_VERSION } from './version.js';

const VERSION = CLI_VERSION;

const HELP_TEXT = `stageblock v${VERSION} — CC0 & hybrid 3D asset pipeline + Stage Kit CLI

Usage:
  stageblock fetch <query> [--type hdri|texture|model] [--res 1k|2k] [--out <dir>]
                           [--max-tris <n>] [--height <m>] [--mood <preset>]
                           [--max-download-mb <n>] [--timeout-ms <n>]
                           [--node <name>] [--largest-mesh] [--unlock-border] [--json]
  stageblock ingest <input.glb|.gltf> [--out <dir>] [--name <id>] [--height <m>]
                                      [--max-tris <n>] [--max-tex <px>] [--mood <preset>]
                                      [--node <name>] [--largest-mesh] [--unlock-border] [--json]
  stageblock ingest-splat <input.ply|.splat|.spz> [--out <dir>] [--name <id>]
                                                  [--format spz|splat] [--max-splats 150000]
                                                  [--min-alpha 0.05] [--height <m>] [--scale <n>]
                                                  [--max-kb <n>] [--preserve-origin] [--flip-y] [--json]
  stageblock pack-card <input.png|.jpg> [--out <dir>] [--name <id>] [--size <px>]
                                        [--bleed-px <n>] [--alpha-test <n>]
                                        [--chroma-key <hex>] [--chroma-tolerance <n>]
                                        [--chroma-feather <n>] [--json]
  stageblock pack-pbr --albedo <file> (--height <file> | --auto-height) [--out <dir>]
                      [--name <id>] [--size <px>] [--normal-strength <n>]
                      [--roughness-min <n>] [--roughness-max <n>] [--metalness <n>]
                      [--seam-mode toroidal|masonry|none] [--no-tile]
                      [--max-kb <n>] [--mood <preset>] [--json]
  stageblock init [--dir <path>] [--install-skill] [--registry <dir>] [--json]
  stageblock add <blocks...> [--dir <path>] [--all] [--registry <dir>] [--json]
  stageblock doctor [--dir <path>] [--assets <dir>] [--max-assets-mb <n>] [--registry <dir>] [--json]
  stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080]
                    [--loop-overlap <sec>] [--audio <file>] [--out output.mp4]
                    [--wait-ms <n>] [--chrome <path>] [--ffmpeg <path>] [--json]

Mood presets:
  golden-hour | overcast-mist | nocturnal-neon | gallery-matte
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const wantJson = rawArgs.includes('--json') || rawArgs.some((a) => a === '--json=true');

  try {
    const { positionals, flags } = parseArgv(rawArgs);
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

    if (command === 'fetch') {
      const query = positionals.slice(1).join(' ').trim();
      if (!query) {
        throw new Error('Missing <query>. Usage: stageblock fetch <query> [--type hdri|texture|model]');
      }
      const type = parseAssetType(getStringFlag(flags, 'type'));
      const res = parseRes(getStringFlag(flags, 'res'));
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const maxTris = getNumberFlag(flags, 'max-tris');
      const height = getNumberFlag(flags, 'height');
      const mood = parseMood(getStringFlag(flags, 'mood'));
      const maxDownloadMb = getNumberFlag(flags, 'max-download-mb');
      const timeoutMs = getNumberFlag(flags, 'timeout-ms');
      const nodeName = getStringFlag(flags, 'node');
      const largestMesh = getBoolFlag(flags, 'largest-mesh');
      const unlockBorder = getBoolFlag(flags, 'unlock-border');
      const cacheDir = getStringFlag(flags, 'cache-dir');

      const result = await fetchAsset({
        query,
        type,
        res,
        outDir,
        maxTris,
        height,
        mood,
        maxDownloadMb,
        timeoutMs,
        nodeName,
        largestMesh,
        unlockBorder,
        cacheDir,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      if (result.status === 'NO_MATCH') {
        console.log(`NO_MATCH: No confident ${result.type} match on Poly Haven for "${result.query}".`);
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
      console.log(`Fetched ${m.type} "${m.id}" (CC0) -> ${result.outputDir}`);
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

    if (command === 'ingest') {
      const inputPath = positionals[1];
      if (!inputPath) {
        throw new Error('Missing <input.glb|.gltf>. Usage: stageblock ingest <input> [--out <dir>]');
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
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

    if (command === 'init') {
      const dir = getStringFlag(flags, 'dir');
      const installSkill = getBoolFlag(flags, 'install-skill');
      const registryDir = getStringFlag(flags, 'registry');
      const skillPath = getStringFlag(flags, 'skill');

      const result = await initProject({ dir, installSkill, registryDir, skillPath });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`Initialized Stageblock in ${result.projectDir}`);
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

    if (command === 'pack-card') {
      const inputPath = positionals[1];
      if (!inputPath) {
        throw new Error('Missing <input.png>. Usage: stageblock pack-card <input.png> [--out <dir>] [--chroma-key <hex>]');
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
      const size = getNumberFlag(flags, 'size');
      const bleedPx = getNonNegativeNumberFlag(flags, 'bleed-px');
      const alphaTest = getNumberFlag(flags, 'alpha-test');
      const chromaKey = getStringFlag(flags, 'chroma-key');
      const chromaTolerance = getNumberFlag(flags, 'chroma-tolerance');
      const chromaFeather = getNumberFlag(flags, 'chroma-feather');

      const result = await packCard({
        inputPath,
        outDir,
        name,
        size,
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
      if (!albedoPath || (!heightPath && !autoHeight)) {
        throw new Error(
          'Missing --albedo or --height (or --auto-height). Usage: stageblock pack-pbr --albedo <file> (--height <file> | --auto-height) [--out <dir>]',
        );
      }
      const outDir = getStringFlag(flags, 'out') ?? './assets';
      const name = getStringFlag(flags, 'name');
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

      const result = await packPbr({
        albedoPath,
        heightPath,
        autoHeight,
        outDir,
        name,
        size,
        normalStrength,
        roughnessMin,
        roughnessMax,
        metalness,
        tile: seamMode !== 'none',
        seamMode,
        maxKb,
        mood,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(
        `Packed PBR set "${result.manifest.id}" (${result.size}px${result.autoHeight ? ', auto-height' : ''}) -> ${result.outputDir}`,
      );
      console.log(`  Manifest:    ${result.manifestPath}`);
      console.log(`  Size:        ${formatBytes(result.manifest.metrics.totalBytes)} (3 WebP maps)`);
      console.log(`  Normal Mean: RGB(${result.normalMeanRGB.join(', ')})`);
      console.log(
        `  Seam L/R:    ${result.seamBefore.albedo.leftRightMad} -> ${result.seamAfter.albedo.leftRightMad}`,
      );
      for (const w of result.warnings ?? []) {
        console.log(`  Warning:     ${w}`);
      }
      return;
    }

    if (command === 'doctor') {
      const dir = getStringFlag(flags, 'dir');
      const assetsDir = getStringFlag(flags, 'assets');
      const maxAssetsMb = getNumberFlag(flags, 'max-assets-mb');
      const registryDir = getStringFlag(flags, 'registry');

      const result = await runDoctor({ dir, assetsDir, maxAssetsMb, registryDir });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Stageblock Doctor (v${result.cliVersion}) — ${result.status} [${result.projectDir}]`);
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
