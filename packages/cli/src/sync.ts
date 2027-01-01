import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureBasisTranscoder } from './ktx2.js';
import {
  assertContainedPath,
  assertSafeRemoteUrl,
  readResponseBufferWithLimit,
} from './security.js';
import {
  BLOCK_DEPENDENCIES,
  discoverBlocks,
  resolveRegistryDir,
  type BlockEntry,
} from './scaffold.js';
import type {
  QualityProfile,
  SyncBlockEntry,
  SyncBlocksResult,
} from './types.js';
import { CLI_VERSION } from './version.js';

export interface SyncBlocksOptions {
  /** Target Stageblock project directory (default: process.cwd()). */
  dir?: string;
  /** Optional explicit subset of block names to sync. */
  blocks?: string[];
  /** Preview sync changes without writing any files to disk. */
  dryRun?: boolean;
  /** Overwrite locally modified blocks that drifted from the registry. */
  force?: boolean;
  /** Optional override for the registry blocks directory. */
  registryDir?: string;
  /** Also install registry blocks that are not yet present locally (default: false). */
  addMissing?: boolean;
}

interface StageblockProjectConfig {
  version?: string;
  blocksDir?: string;
  profile?: QualityProfile;
  installedBlocks?: string[];
  blockHashes?: Record<string, string>;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function parseBarrelRelativeImports(indexSource: string): string[] {
  const names: string[] = [];
  const re = /\bfrom\s+['"]\.\/([a-zA-Z0-9_-]+)(?:\.[a-z]+)?['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(indexSource)) !== null) {
    if (m[1]) names.push(m[1]);
  }
  return names;
}

/**
 * Compares local Stage Kit blocks (`src/stageblock/*.ts`) against the bundled CLI registry,
 * updating outdated blocks cleanly while protecting local user edits unless `force: true` is set.
 * Also syncs Basis transcoder files (`public/basis/`) and updates `stageblock.json`.
 */
export async function syncBlocks(options: SyncBlocksOptions = {}): Promise<SyncBlocksResult> {
  const projectDir = path.resolve(options.dir ?? process.cwd());
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const addMissing = Boolean(options.addMissing);
  const registryDir = await resolveRegistryDir(options.registryDir);

  const registryBlocks = await discoverBlocks(registryDir);
  if (registryBlocks.length === 0) {
    throw new Error(`No Stageblock .ts blocks found in registry directory: ${registryDir}`);
  }
  const registryByName = new Map<string, BlockEntry>(registryBlocks.map((b) => [b.name, b]));

  const configPath = path.join(projectDir, 'stageblock.json');
  let parsedConfig: StageblockProjectConfig = {};
  let configExisted = false;
  let originalConfigRaw = '';
  if (await pathExists(configPath)) {
    configExisted = true;
    try {
      originalConfigRaw = await fs.readFile(configPath, 'utf8');
      parsedConfig = JSON.parse(originalConfigRaw) as StageblockProjectConfig;
    } catch {
      parsedConfig = {};
    }
  }

  const configuredBlocksRel = parsedConfig.blocksDir || 'src/stageblock';
  const blocksDir = await assertContainedPath(
    projectDir,
    path.resolve(projectDir, configuredBlocksRel),
    { label: 'blocksDir' },
  );
  const prevHashes: Record<string, string> =
    parsedConfig.blockHashes && typeof parsedConfig.blockHashes === 'object'
      ? { ...parsedConfig.blockHashes }
      : {};
  const nextHashes: Record<string, string> = { ...prevHashes };

  // Scan currently installed local blocks
  const localBlockNames = new Set<string>();
  if (await pathExists(blocksDir)) {
    const dirents = await fs.readdir(blocksDir, { withFileTypes: true });
    for (const dirent of dirents) {
      if (!dirent.isFile()) continue;
      if (!dirent.name.endsWith('.ts') || dirent.name.endsWith('.d.ts')) continue;
      localBlockNames.add(dirent.name.slice(0, -3));
    }
  }

  // Determine target set of blocks to compare/sync
  const targetNames = new Set<string>();
  const addWithDeps = (name: string): void => {
    if (targetNames.has(name) || !registryByName.has(name)) return;
    targetNames.add(name);
    const deps = BLOCK_DEPENDENCIES[name] ?? [];
    for (const dep of deps) {
      addWithDeps(dep);
    }
  };

  if (options.blocks && options.blocks.length > 0) {
    const unknown: string[] = [];
    for (const raw of options.blocks) {
      const norm = raw.trim().replace(/\.ts$/i, '');
      if (!norm) continue;
      if (!registryByName.has(norm)) {
        unknown.push(raw);
      } else {
        addWithDeps(norm);
      }
    }
    if (unknown.length > 0) {
      throw new Error(
        `Unknown block(s): ${unknown.join(', ')}. Available blocks: ${registryBlocks.map((b) => b.name).join(', ')}`,
      );
    }
  } else {
    for (const name of localBlockNames) {
      if (registryByName.has(name)) {
        addWithDeps(name);
      }
    }
    if (Array.isArray(parsedConfig.installedBlocks)) {
      for (const name of parsedConfig.installedBlocks) {
        if (typeof name === 'string' && registryByName.has(name)) {
          addWithDeps(name);
        }
      }
    }
    if (addMissing) {
      for (const b of registryBlocks) {
        addWithDeps(b.name);
      }
    }
  }

  // If the barrel `index.ts` is targeted and will be synced (or addMissing), ensure all blocks re-exported by index.ts are included so TS imports stay valid
  if (targetNames.has('index') && registryByName.has('index')) {
    const regIndexEntry = registryByName.get('index')!;
    const regIndexSrc = await fs.readFile(regIndexEntry.sourcePath, 'utf8');
    const localIndexPath = path.join(blocksDir, regIndexEntry.filename);
    const localIndexExists = await pathExists(localIndexPath);
    const localIndexSrc = localIndexExists ? await fs.readFile(localIndexPath, 'utf8') : null;
    const willUpdateIndex =
      !localIndexExists ||
      localIndexSrc === regIndexSrc ||
      force ||
      (localIndexSrc !== null && prevHashes.index === sha256Text(localIndexSrc));
    if (willUpdateIndex || addMissing || (options.blocks && options.blocks.length > 0)) {
      for (const imported of parseBarrelRelativeImports(regIndexSrc)) {
        if (registryByName.has(imported)) {
          addWithDeps(imported);
        }
      }
    }
  }

  const orderedTargets: BlockEntry[] = registryBlocks.filter((b) => targetNames.has(b.name));

  const inSync: string[] = [];
  const updated: string[] = [];
  const added: string[] = [];
  const skipped: string[] = [];
  const entries: SyncBlockEntry[] = [];
  const warnings: string[] = [];

  if (orderedTargets.length === 0) {
    warnings.push(
      'No installed Stage Kit blocks found to sync. Run "stageblock add --all" or pass --blocks <list>.',
    );
  }

  if (!dryRun && orderedTargets.length > 0) {
    await fs.mkdir(blocksDir, { recursive: true });
  }

  for (const block of orderedTargets) {
    const destPath = path.join(blocksDir, block.filename);
    const regContent = await fs.readFile(block.sourcePath, 'utf8');
    const regHash = sha256Text(regContent);
    const existsLocally = await pathExists(destPath);

    if (!existsLocally) {
      if (dryRun) {
        skipped.push(block.name);
        entries.push({
          name: block.name,
          file: block.filename,
          status: 'skipped',
          reason: 'dry-run: missing locally; would add from registry',
          destPath,
        });
      } else {
        await fs.writeFile(destPath, regContent, 'utf8');
        nextHashes[block.name] = regHash;
        added.push(block.name);
        entries.push({
          name: block.name,
          file: block.filename,
          status: 'added',
          destPath,
        });
      }
      continue;
    }

    const localContent = await fs.readFile(destPath, 'utf8');
    if (localContent === regContent) {
      nextHashes[block.name] = regHash;
      inSync.push(block.name);
      entries.push({
        name: block.name,
        file: block.filename,
        status: 'in-sync',
        destPath,
      });
      continue;
    }

    const localHash = sha256Text(localContent);
    const unmodifiedFromPriorSync = Boolean(
      prevHashes[block.name] && prevHashes[block.name] === localHash,
    );

    if (dryRun) {
      skipped.push(block.name);
      entries.push({
        name: block.name,
        file: block.filename,
        status: 'skipped',
        reason: unmodifiedFromPriorSync
          ? 'dry-run: outdated compared to registry; would update'
          : 'dry-run: local drift detected (use --force to overwrite)',
        destPath,
      });
      continue;
    }

    if (force || unmodifiedFromPriorSync) {
      await fs.writeFile(destPath, regContent, 'utf8');
      nextHashes[block.name] = regHash;
      updated.push(block.name);
      entries.push({
        name: block.name,
        file: block.filename,
        status: 'updated',
        destPath,
      });
    } else {
      skipped.push(block.name);
      entries.push({
        name: block.name,
        file: block.filename,
        status: 'skipped',
        reason: 'local drift detected (re-run with --force to overwrite)',
        destPath,
      });
      warnings.push(
        `Skipped "${block.name}" (${block.filename}) due to local drift; re-run with --force to overwrite with CLI v${CLI_VERSION}.`,
      );
    }
  }

  let basisTranscoderSynced = false;
  if (!dryRun) {
    const basisDir = path.join(projectDir, 'public', 'basis');
    const basisRes = await ensureBasisTranscoder(basisDir, projectDir);
    basisTranscoderSynced = basisRes.copied;
  }

  let configUpdated = false;
  if (!dryRun) {
    const mergedInstalled = new Set<string>(
      Array.isArray(parsedConfig.installedBlocks) ? parsedConfig.installedBlocks : [],
    );
    for (const name of localBlockNames) mergedInstalled.add(name);
    for (const name of inSync) mergedInstalled.add(name);
    for (const name of updated) mergedInstalled.add(name);
    for (const name of added) mergedInstalled.add(name);

    const installedSorted = Array.from(mergedInstalled).sort((a, b) => {
      if (a === 'index') return 1;
      if (b === 'index') return -1;
      return a.localeCompare(b);
    });

    const nextConfig = {
      ...parsedConfig,
      version: CLI_VERSION,
      blocksDir: configuredBlocksRel,
      profile: parsedConfig.profile ?? 'web',
      installedBlocks: installedSorted,
      blockHashes: nextHashes,
    };
    const nextConfigRaw = JSON.stringify(nextConfig, null, 2) + '\n';
    if (!configExisted || nextConfigRaw !== originalConfigRaw) {
      await fs.writeFile(configPath, nextConfigRaw, 'utf8');
      configUpdated = true;
    }
  }

  const status: SyncBlocksResult['status'] =
    !dryRun && (skipped.length > 0 || warnings.length > 0) ? 'WARN' : 'OK';

  return {
    status,
    projectDir,
    blocksDir,
    registryDir,
    cliVersion: CLI_VERSION,
    dryRun,
    force,
    inSync,
    updated,
    added,
    skipped,
    entries,
    basisTranscoderSynced,
    configUpdated,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export interface InstallExternalBlockOptions {
  /** Target Stageblock project directory. */
  dir?: string;
  /** Block name(s) to install (e.g. `['my-rain-fx']`). */
  blocks: string[];
  /** Local directory path or `https://` registry base URL hosting `<block>.ts` files. */
  from: string;
  force?: boolean;
  /** Optional map of block name -> expected SHA-256 hex digest for integrity verification. */
  expectedSha256?: Record<string, string>;
}

export interface InstallExternalBlockResult {
  status: 'OK';
  projectDir: string;
  blocksDir: string;
  source: string;
  installed: Array<{ name: string; destPath: string; sha256: string }>;
}

/**
 * Installs custom or community Stage Kit blocks from a local directory or HTTPS registry URL
 * (`stageblock add <block> --from <dir|url>`) and records SHA-256 integrity hashes in `stageblock.json`.
 */
export async function installExternalBlocks(
  opts: InstallExternalBlockOptions,
): Promise<InstallExternalBlockResult> {
  const projectDir = path.resolve(opts.dir ?? process.cwd());
  const configPath = path.join(projectDir, 'stageblock.json');
  let parsedConfig: Record<string, unknown> = {};
  if (await pathExists(configPath)) {
    try {
      parsedConfig = JSON.parse(await fs.readFile(configPath, 'utf8')) as Record<string, unknown>;
    } catch {
      parsedConfig = {};
    }
  }

  const blocksRel =
    typeof parsedConfig.blocksDir === 'string' && parsedConfig.blocksDir.trim()
      ? parsedConfig.blocksDir
      : 'src/stageblock';
  const blocksDir = await assertContainedPath(
    projectDir,
    path.resolve(projectDir, blocksRel),
    { label: 'blocksDir' },
  );
  await fs.mkdir(blocksDir, { recursive: true });

  const isUrl = /^https?:\/\//i.test(opts.from.trim());
  const installed: Array<{ name: string; destPath: string; sha256: string }> = [];
  const customBlocks = (
    parsedConfig.customBlocks && typeof parsedConfig.customBlocks === 'object'
      ? { ...(parsedConfig.customBlocks as Record<string, { source: string; sha256: string }>) }
      : {}
  );

  const validNames = (opts.blocks ?? [])
    .map((rawName) => rawName.replace(/\.ts$/i, '').replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter((n) => n.length > 0);
  if (validNames.length === 0) {
    throw new Error(
      'No valid block names provided for --from install. Example: stageblock add my-block --from ./blocks',
    );
  }

  for (const cleanName of validNames) {
    const filename = `${cleanName}.ts`;
    const destPath = await assertContainedPath(blocksDir, path.join(blocksDir, filename), {
      allowEqual: false,
      label: 'Block destination',
    });

    if (!opts.force && (await pathExists(destPath))) {
      throw new Error(`Block "${cleanName}" already exists at "${destPath}". Pass --force to overwrite.`);
    }

    let content: string;
    if (isUrl) {
      const baseUrl = opts.from.trim().replace(/\/+$/, '');
      const url = `${baseUrl}/${filename}`;
      assertSafeRemoteUrl(url, {
        requireHttps: true,
        allowLoopback: false,
        allowPrivate: false,
        label: 'Community block URL',
      });
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (res.url) {
        assertSafeRemoteUrl(res.url, {
          requireHttps: true,
          allowLoopback: false,
          allowPrivate: false,
          label: 'Community block redirect URL',
        });
      }
      if (!res.ok) {
        throw new Error(`Failed to fetch community block "${cleanName}" from ${url} (HTTP ${res.status}).`);
      }
      const buf = await readResponseBufferWithLimit(res, 512 * 1024, 'Community block');
      content = buf.toString('utf8');
    } else {
      const srcRoot = path.resolve(opts.from);
      const srcPath = await assertContainedPath(srcRoot, path.resolve(srcRoot, filename), {
        allowEqual: false,
        label: 'Community block source',
      });
      content = await fs.readFile(srcPath, 'utf8');
    }

    const hash = sha256Text(content);
    const expectedHash = opts.expectedSha256?.[cleanName]?.trim().toLowerCase();
    if (expectedHash && hash.toLowerCase() !== expectedHash) {
      throw new Error(
        `SHA-256 mismatch for community block "${cleanName}": expected ${expectedHash}, got ${hash}.`,
      );
    }
    await fs.writeFile(destPath, content, 'utf8');
    customBlocks[cleanName] = { source: opts.from, sha256: hash };
    installed.push({ name: cleanName, destPath, sha256: hash });
  }

  const nextConfig = {
    version: CLI_VERSION,
    blocksDir: blocksRel,
    ...parsedConfig,
    customBlocks,
  };
  await fs.writeFile(configPath, JSON.stringify(nextConfig, null, 2) + '\n', 'utf8');

  return {
    status: 'OK',
    projectDir,
    blocksDir,
    source: opts.from,
    installed,
  };
}
