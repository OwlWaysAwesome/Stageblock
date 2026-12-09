import fs from 'node:fs/promises';
import path from 'node:path';
import { discoverBlocks, resolveRegistryDir, VITE_CONFIG_CANDIDATES } from './scaffold.js';
import type {
  AssetManifest,
  DoctorAssetEntry,
  DoctorCheck,
  DoctorResult,
} from './types.js';
import { CLI_VERSION } from './version.js';

export interface DoctorOptions {
  dir?: string;
  assetsDir?: string;
  maxAssetsMb?: number;
  registryDir?: string;
}

const DEFAULT_MAX_ASSETS_MB = 4.0;

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function findManifestFiles(rootDir: string): Promise<string[]> {
  const results: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.manifest.json')) {
        results.push(full);
      }
    }
  }

  await walk(rootDir);
  results.sort();
  return results;
}

export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorResult> {
  const projectDir = path.resolve(options.dir ?? process.cwd());
  const assetsDir = options.assetsDir
    ? path.resolve(projectDir, options.assetsDir)
    : path.join(projectDir, 'public', 'assets');
  const budgetMB = options.maxAssetsMb ?? DEFAULT_MAX_ASSETS_MB;
  const registryDir = await resolveRegistryDir(options.registryDir);

  const checks: DoctorCheck[] = [];

  // 1) stageblock.json presence & version check
  const configPath = path.join(projectDir, 'stageblock.json');
  let configuredBlocksDir = path.join(projectDir, 'src', 'stageblock');
  if (!(await exists(configPath))) {
    checks.push({
      id: 'stageblock-config',
      status: 'warn',
      message: 'Missing stageblock.json. Run "stageblock init --dir ." to initialize Stageblock.',
    });
  } else {
    try {
      const cfg = JSON.parse(await fs.readFile(configPath, 'utf8')) as {
        version?: string;
        blocksDir?: string;
      };
      if (cfg.blocksDir) {
        configuredBlocksDir = path.resolve(projectDir, cfg.blocksDir);
      }
      if (cfg.version && cfg.version !== CLI_VERSION) {
        checks.push({
          id: 'stageblock-config',
          status: 'warn',
          message: `stageblock.json version (${cfg.version}) differs from CLI v${CLI_VERSION}. Run "stageblock init" and "stageblock add --all" to sync.`,
        });
      } else {
        checks.push({
          id: 'stageblock-config',
          status: 'pass',
          message: `stageblock.json is present (v${cfg.version ?? CLI_VERSION}).`,
        });
      }
    } catch {
      checks.push({
        id: 'stageblock-config',
        status: 'fail',
        message: 'stageblock.json could not be parsed as valid JSON.',
      });
    }
  }

  // 2) package.json dependencies (`three` & `@stageblock/layout`)
  const pkgPath = path.join(projectDir, 'package.json');
  if (!(await exists(pkgPath))) {
    checks.push({
      id: 'package-deps',
      status: 'warn',
      message: 'No package.json found in project directory.',
    });
  } else {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDeps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
      const missingDeps: string[] = [];
      if (!allDeps.three) missingDeps.push('three');
      if (!allDeps['@stageblock/layout']) missingDeps.push('@stageblock/layout');

      if (missingDeps.length > 0) {
        checks.push({
          id: 'package-deps',
          status: 'warn',
          message: `Missing recommended dependencies in package.json: ${missingDeps.join(', ')}.`,
        });
      } else {
        checks.push({
          id: 'package-deps',
          status: 'pass',
          message: `package.json includes three (${allDeps.three}) and @stageblock/layout (${allDeps['@stageblock/layout']}).`,
        });
      }
    } catch {
      checks.push({
        id: 'package-deps',
        status: 'fail',
        message: 'package.json could not be parsed as valid JSON.',
      });
    }
  }

  // 3) Vite resolve.dedupe ['three'] check across .ts/.mts/.js/.mjs
  let foundVitePath: string | null = null;
  for (const candidate of VITE_CONFIG_CANDIDATES) {
    const full = path.join(projectDir, candidate);
    if (await exists(full)) {
      foundVitePath = full;
      break;
    }
  }
  if (!foundVitePath) {
    checks.push({
      id: 'vite-dedupe',
      status: 'warn',
      message:
        'No vite.config.{ts,mts,js,mjs} found. Run "stageblock init" to configure resolve.dedupe: [\'three\'].',
    });
  } else {
    const viteName = path.basename(foundVitePath);
    const viteContent = await fs.readFile(foundVitePath, 'utf8');
    if (/dedupe\s*:\s*\[[^\]]*['"]three['"]/s.test(viteContent)) {
      checks.push({
        id: 'vite-dedupe',
        status: 'pass',
        message: `${viteName} configures resolve.dedupe for 'three'.`,
      });
    } else {
      checks.push({
        id: 'vite-dedupe',
        status: 'warn',
        message: `${viteName} is missing resolve.dedupe: ['three'], which can cause duplicate Three.js instances.`,
      });
    }
  }

  // 4) Installed Stage Kit blocks check & registry drift detection
  const registryBlocks = await discoverBlocks(registryDir);
  const registryByName = new Map(registryBlocks.map((b) => [b.name, b]));
  if (!(await exists(configuredBlocksDir))) {
    checks.push({
      id: 'stage-kit-blocks',
      status: 'warn',
      message: `Stage Kit directory not found at ${path.relative(projectDir, configuredBlocksDir) || '.'}. Run "stageblock add --all".`,
    });
  } else {
    const localEntries = await fs.readdir(configuredBlocksDir, { withFileTypes: true });
    const localFiles = localEntries
      .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
      .map((e) => e.name);

    const drifted: string[] = [];
    for (const file of localFiles) {
      const name = file.slice(0, -3);
      const reg = registryByName.get(name);
      if (!reg) continue;
      const [localBuf, regBuf] = await Promise.all([
        fs.readFile(path.join(configuredBlocksDir, file), 'utf8'),
        fs.readFile(reg.sourcePath, 'utf8'),
      ]);
      if (localBuf !== regBuf) {
        drifted.push(name);
      }
    }

    if (localFiles.length === 0) {
      checks.push({
        id: 'stage-kit-blocks',
        status: 'warn',
        message: 'No Stage Kit .ts blocks installed yet. Run "stageblock add --all".',
      });
    } else if (drifted.length > 0) {
      checks.push({
        id: 'stage-kit-blocks',
        status: 'warn',
        message: `${localFiles.length} block(s) installed; ${drifted.length} differ from CLI v${CLI_VERSION} registry (${drifted.join(', ')}).`,
      });
    } else {
      checks.push({
        id: 'stage-kit-blocks',
        status: 'pass',
        message: `${localFiles.length} Stage Kit block(s) installed and in sync with CLI v${CLI_VERSION}.`,
      });
    }
  }

  // 5) Asset manifest & 4 MB budget audit (missing public/assets on fresh repo is clean/informational)
  const assetsExist = await exists(assetsDir);
  const manifests: DoctorAssetEntry[] = [];
  const allMissingFiles: string[] = [];
  let totalBytes = 0;

  if (!assetsExist) {
    checks.push({
      id: 'asset-budget',
      status: 'pass',
      message: `No assets directory at ${path.relative(projectDir, assetsDir) || assetsDir} yet (0 manifests, 0.00 / ${budgetMB.toFixed(1)} MB budget).`,
    });
  } else {
    const manifestFiles = await findManifestFiles(assetsDir);
    let parseErrors = 0;
    let manifestWarningCount = 0;

    for (const mPath of manifestFiles) {
      try {
        const parsed = JSON.parse(await fs.readFile(mPath, 'utf8')) as AssetManifest;
        const mDir = path.dirname(mPath);
        const bytes = typeof parsed.metrics?.totalBytes === 'number' ? parsed.metrics.totalBytes : 0;
        totalBytes += bytes;

        const missingForManifest: string[] = [];
        for (const rel of Object.values(parsed.files ?? {})) {
          if (!rel) continue;
          const fullFile = path.resolve(mDir, rel);
          if (!(await exists(fullFile))) {
            const relFromProject = path.relative(projectDir, fullFile);
            missingForManifest.push(relFromProject);
            allMissingFiles.push(relFromProject);
          }
        }

        const mWarnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
        manifestWarningCount += mWarnings.length;

        manifests.push({
          id: parsed.id ?? path.basename(mPath, '.manifest.json'),
          type: parsed.type ?? 'model',
          manifestPath: path.relative(projectDir, mPath),
          totalBytes: bytes,
          missingFiles: missingForManifest,
          warnings: mWarnings,
        });
      } catch {
        parseErrors++;
      }
    }

    const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;

    if (parseErrors > 0) {
      checks.push({
        id: 'asset-manifests',
        status: 'fail',
        message: `${parseErrors} manifest file(s) under ${path.relative(projectDir, assetsDir)} failed JSON parsing.`,
      });
    } else if (allMissingFiles.length > 0) {
      checks.push({
        id: 'asset-manifests',
        status: 'fail',
        message: `${allMissingFiles.length} referenced asset file(s) missing on disk: ${allMissingFiles.join(', ')}.`,
      });
    } else if (manifestWarningCount > 0) {
      checks.push({
        id: 'asset-manifests',
        status: 'warn',
        message: `${manifests.length} asset manifest(s) verified with ${manifestWarningCount} manifest warning(s).`,
      });
    } else {
      checks.push({
        id: 'asset-manifests',
        status: 'pass',
        message: `${manifests.length} asset manifest(s) verified with all referenced files intact.`,
      });
    }

    if (totalMB > budgetMB) {
      checks.push({
        id: 'asset-budget',
        status: 'warn',
        message: `Asset payload is ${totalMB.toFixed(2)} MB across ${manifests.length} manifest(s), exceeding ${budgetMB.toFixed(1)} MB budget.`,
      });
    } else {
      checks.push({
        id: 'asset-budget',
        status: 'pass',
        message: `Asset payload is ${totalMB.toFixed(2)} MB / ${budgetMB.toFixed(1)} MB budget (${manifests.length} manifest(s)).`,
      });
    }
  }

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  const status: DoctorResult['status'] = hasFail ? 'ERROR' : hasWarn ? 'WARN' : 'OK';
  const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;

  return {
    status,
    cliVersion: CLI_VERSION,
    projectDir,
    assetsDir,
    checks,
    assets: {
      exists: assetsExist,
      count: manifests.length,
      totalBytes,
      totalMB,
      budgetMB,
      missingFiles: allMissingFiles,
      manifests,
    },
  };
}
