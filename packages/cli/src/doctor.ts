import fs from 'node:fs/promises';
import path from 'node:path';
import { validateKtx2File } from './ktx2.js';
import { assertContainedPath } from './security.js';
import {
  DEFAULT_VITE_CONFIG,
  discoverBlocks,
  resolveRegistryDir,
  VITE_CONFIG_CANDIDATES,
} from './scaffold.js';
import { syncBlocks } from './sync.js';
import {
  PROFILE_BUDGET_MB,
  QUALITY_PROFILES,
  type AssetManifest,
  type DoctorAssetEntry,
  type DoctorCheck,
  type DoctorResult,
  type QualityProfile,
} from './types.js';
import { CLI_VERSION } from './version.js';

export interface DoctorOptions {
  dir?: string;
  assetsDir?: string;
  maxAssetsMb?: number;
  profile?: QualityProfile;
  registryDir?: string;
  /** Auto-repair drifted/missing Stage Kit blocks, stageblock.json, Basis transcoder, and Vite resolve.dedupe ['three']. */
  fix?: boolean;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function repairViteDedupeConfig(projectDir: string): Promise<void> {
  let foundVitePath: string | null = null;
  for (const candidate of VITE_CONFIG_CANDIDATES) {
    const full = path.join(projectDir, candidate);
    if (await exists(full)) {
      foundVitePath = full;
      break;
    }
  }

  if (!foundVitePath) {
    await fs.writeFile(path.join(projectDir, 'vite.config.ts'), DEFAULT_VITE_CONFIG, 'utf8');
    return;
  }

  const content = await fs.readFile(foundVitePath, 'utf8');
  if (/dedupe\s*:\s*\[[^\]]*['"]three['"]/s.test(content)) {
    return;
  }

  // Case 1: existing `dedupe: [...]` array lacking 'three'
  const dedupeArrMatch = /(dedupe\s*:\s*\[)([^\]]*)\]/s.exec(content);
  if (dedupeArrMatch) {
    const cleaned = dedupeArrMatch[2].trim().replace(/,\s*$/, '');
    const updatedArr = cleaned.length > 0 ? `${dedupeArrMatch[1]}${cleaned}, 'three']` : `${dedupeArrMatch[1]}'three']`;
    const patched = content.replace(dedupeArrMatch[0], () => updatedArr);
    await fs.writeFile(foundVitePath, patched, 'utf8');
    return;
  }

  // Case 2: existing `resolve: { ... }` block lacking `dedupe`
  if (/resolve\s*:\s*\{/s.test(content)) {
    const patched = content.replace(/resolve\s*:\s*\{/s, "resolve: {\n    dedupe: ['three'],");
    await fs.writeFile(foundVitePath, patched, 'utf8');
    return;
  }

  // Case 3: standard `defineConfig({ ... })` object literal
  if (/defineConfig\s*\(\s*\{/s.test(content)) {
    const patched = content.replace(
      /defineConfig\s*\(\s*\{/s,
      "defineConfig({\n  resolve: {\n    dedupe: ['three'],\n  },",
    );
    await fs.writeFile(foundVitePath, patched, 'utf8');
    return;
  }

  // Case 4: plain `export default { ... }` object literal
  if (/export\s+default\s*\{/s.test(content)) {
    const patched = content.replace(
      /export\s+default\s*\{/s,
      "export default {\n  resolve: {\n    dedupe: ['three'],\n  },",
    );
    await fs.writeFile(foundVitePath, patched, 'utf8');
  }
}

async function findAssetFiles(rootDir: string): Promise<{
  manifestFiles: string[];
  ktx2Files: string[];
}> {
  const manifestFiles: string[] = [];
  const ktx2Files: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.manifest.json')) {
          manifestFiles.push(full);
        } else if (entry.name.toLowerCase().endsWith('.ktx2')) {
          ktx2Files.push(full);
        }
      }
    }
  }

  await walk(rootDir);
  manifestFiles.sort();
  ktx2Files.sort();
  return { manifestFiles, ktx2Files };
}

export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorResult> {
  const projectDir = path.resolve(options.dir ?? process.cwd());
  const assetsDir = options.assetsDir
    ? path.resolve(projectDir, options.assetsDir)
    : path.join(projectDir, 'public', 'assets');
  const registryDir = await resolveRegistryDir(options.registryDir);

  if (options.fix) {
    await syncBlocks({
      dir: projectDir,
      registryDir,
      force: true,
    });
    await repairViteDedupeConfig(projectDir);
  }

  const checks: DoctorCheck[] = [];

  // 1) stageblock.json presence, version, & quality profile check
  const configPath = path.join(projectDir, 'stageblock.json');
  let configuredBlocksDir = path.join(projectDir, 'src', 'stageblock');
  let configuredProfile: QualityProfile | undefined;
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
        profile?: string;
      };
      if (cfg.blocksDir) {
        try {
          configuredBlocksDir = await assertContainedPath(
            projectDir,
            path.resolve(projectDir, cfg.blocksDir),
            { label: 'blocksDir' },
          );
        } catch (err) {
          checks.push({
            id: 'stageblock-config',
            status: 'fail',
            message:
              err instanceof Error
                ? err.message
                : `blocksDir "${cfg.blocksDir}" escapes project directory.`,
          });
        }
      }
      if (cfg.profile && (QUALITY_PROFILES as readonly string[]).includes(cfg.profile)) {
        configuredProfile = cfg.profile as QualityProfile;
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
          message: `stageblock.json is present (v${cfg.version ?? CLI_VERSION}, profile=${configuredProfile ?? 'web'}).`,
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

  const profile: QualityProfile = options.profile ?? configuredProfile ?? 'web';
  const budgetMB = options.maxAssetsMb ?? PROFILE_BUDGET_MB[profile];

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
    const { manifestFiles, ktx2Files } = await findAssetFiles(assetsDir);
    let parseErrors = 0;
    let manifestWarningCount = 0;
    let usesKtx2 = ktx2Files.length > 0;
    const validatedKtx2Paths = new Set<string>();
    const invalidKtx2Errors: string[] = [];

    for (const mPath of manifestFiles) {
      try {
        const parsed = JSON.parse(await fs.readFile(mPath, 'utf8')) as AssetManifest;
        const mDir = path.dirname(mPath);
        const bytes = typeof parsed.metrics?.totalBytes === 'number' ? parsed.metrics.totalBytes : 0;
        totalBytes += bytes;

        if (parsed.textureFormat === 'ktx2') {
          usesKtx2 = true;
        }

        const relFilesToCheck: string[] = [];
        for (const rel of Object.values(parsed.files ?? {})) {
          if (rel) relFilesToCheck.push(rel);
        }
        if (parsed.profiles) {
          for (const variant of Object.values(parsed.profiles)) {
            if (!variant) continue;
            if (variant.textureFormat === 'ktx2') usesKtx2 = true;
            for (const rel of Object.values(variant.files ?? {})) {
              if (rel) relFilesToCheck.push(rel);
            }
          }
        }

        const missingForManifest: string[] = [];
        for (const rel of relFilesToCheck) {
          const fullFile = path.resolve(mDir, rel);
          if (!(await exists(fullFile))) {
            const relFromProject = path.relative(projectDir, fullFile);
            missingForManifest.push(relFromProject);
            allMissingFiles.push(relFromProject);
          } else if (rel.toLowerCase().endsWith('.ktx2')) {
            usesKtx2 = true;
            if (!validatedKtx2Paths.has(fullFile)) {
              validatedKtx2Paths.add(fullFile);
              const ktxCheck = await validateKtx2File(fullFile);
              if (!ktxCheck.valid) {
                invalidKtx2Errors.push(
                  `${path.relative(projectDir, fullFile)}: ${ktxCheck.error ?? 'invalid KTX2'}`,
                );
              }
            }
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

    for (const ktxPath of ktx2Files) {
      const resolved = path.resolve(ktxPath);
      if (validatedKtx2Paths.has(resolved)) continue;
      validatedKtx2Paths.add(resolved);
      const ktxCheck = await validateKtx2File(resolved);
      if (!ktxCheck.valid) {
        invalidKtx2Errors.push(
          `${path.relative(projectDir, resolved)}: ${ktxCheck.error ?? 'invalid KTX2'}`,
        );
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

    if (invalidKtx2Errors.length > 0) {
      checks.push({
        id: 'ktx2-validation',
        status: 'fail',
        message: `${invalidKtx2Errors.length} KTX2 file(s) failed header/mip validation: ${invalidKtx2Errors.join('; ')}.`,
      });
    } else if (validatedKtx2Paths.size > 0) {
      checks.push({
        id: 'ktx2-validation',
        status: 'pass',
        message: `${validatedKtx2Paths.size} KTX2 file(s) validated via ktx-parse.`,
      });
    }

    if (usesKtx2) {
      const basisDir = path.join(projectDir, 'public', 'basis');
      const hasJs = await exists(path.join(basisDir, 'basis_transcoder.js'));
      const hasWasm = await exists(path.join(basisDir, 'basis_transcoder.wasm'));
      if (hasJs && hasWasm) {
        checks.push({
          id: 'basis-transcoder',
          status: 'pass',
          message: 'public/basis/basis_transcoder.{js,wasm} present for KTX2 transcoding.',
        });
      } else {
        checks.push({
          id: 'basis-transcoder',
          status: 'warn',
          message:
            'KTX2 assets detected but public/basis/basis_transcoder.{js,wasm} is missing. Run "stageblock init" to install Basis transcoder files.',
        });
      }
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

  const leaks: string[] = [];
  const scanForRefLeaks = async (rootDir: string): Promise<void> => {
    if (!(await exists(rootDir))) return;
    const walk = async (curDir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(curDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(curDir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '.stageblock') {
            leaks.push(path.relative(projectDir, full));
            continue;
          }
          await walk(full);
        } else if (entry.isFile()) {
          if (entry.name === 'CREDITS.md') {
            try {
              const text = await fs.readFile(full, 'utf8');
              if (text.includes('# Reference Photo Credits') && text.includes('.stageblock/refs/')) {
                leaks.push(path.relative(projectDir, full));
              }
            } catch {
              // ignore unreadable file
            }
          } else if (entry.name === 'OBSERVATIONS.md') {
            try {
              const text = await fs.readFile(full, 'utf8');
              if (text.includes('# Reference Photo Observations')) {
                leaks.push(path.relative(projectDir, full));
              }
            } catch {
              // ignore unreadable file
            }
          }
        }
      }
    };
    await walk(rootDir);
  };

  await scanForRefLeaks(path.join(projectDir, 'public'));
  await scanForRefLeaks(path.join(projectDir, 'dist'));

  if (leaks.length > 0) {
    leaks.sort();
    checks.push({
      id: 'refs-hygiene',
      status: 'fail',
      message: `Reference-photo files leaked into shippable output: ${leaks.join(', ')}. Keep references strictly inside .stageblock/refs/.`,
    });
  } else if (await exists(path.join(projectDir, '.stageblock', 'refs'))) {
    const gitignorePath = path.join(projectDir, '.gitignore');
    let ignored = false;
    if (await exists(gitignorePath)) {
      try {
        const gi = await fs.readFile(gitignorePath, 'utf8');
        ignored =
          /^\s*(?:\*\*\/)?\.stageblock(?:\/refs)?\/?\s*$/m.test(gi) ||
          /\.stageblock\/refs/.test(gi);
      } catch {
        ignored = false;
      }
    }
    if (!ignored) {
      checks.push({
        id: 'refs-hygiene',
        status: 'warn',
        message:
          '.stageblock/refs exists but is not ignored in .gitignore. Add ".stageblock/refs/" so reference photos are never committed.',
      });
    } else {
      checks.push({
        id: 'refs-hygiene',
        status: 'pass',
        message: 'Reference photos are confined to .stageblock/refs/ and ignored in .gitignore.',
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
    profile,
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
