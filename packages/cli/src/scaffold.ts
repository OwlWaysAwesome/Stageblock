import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_VERSION, LAYOUT_SEMVER_RANGE } from './version.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PKG_ROOT = path.resolve(__dirname, '..');

export const VITE_CONFIG_CANDIDATES = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.js',
  'vite.config.mjs',
] as const;

export const BLOCK_DEPENDENCIES: Record<string, readonly string[]> = {
  assets: ['weathering', 'foliage'],
};

export interface BlockEntry {
  name: string;
  filename: string;
  sourcePath: string;
}

export interface InitOptions {
  dir?: string;
  installSkill?: boolean;
  registryDir?: string;
  skillPath?: string;
}

export interface InitResult {
  status: 'OK';
  projectDir: string;
  blocksDir: string;
  configPath: string;
  registryDir: string;
  availableBlocks: string[];
  installedSkillPath?: string;
  viteConfigPath?: string;
  warnings?: string[];
}

const DEFAULT_VITE_CONFIG = `import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    dedupe: ['three'],
  },
});
`;

export interface AddOptions {
  blocks: string[];
  dir?: string;
  all?: boolean;
  registryDir?: string;
}

export interface AddResult {
  status: 'OK';
  projectDir: string;
  blocksDir: string;
  registryDir: string;
  added: Array<{ name: string; file: string; destPath: string }>;
  availableBlocks: string[];
}

interface StageblockConfig {
  version: string;
  blocksDir: string;
  installedBlocks: string[];
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function resolveRegistryDir(override?: string): Promise<string> {
  if (override) {
    return path.resolve(override);
  }
  const candidates = [
    path.resolve(CLI_PKG_ROOT, 'registry/blocks'),
    path.resolve(CLI_PKG_ROOT, '../../registry/blocks'),
    path.resolve(CLI_PKG_ROOT, '../registry/blocks'),
  ];
  for (const c of candidates) {
    if (await exists(c)) return c;
  }
  return candidates[0];
}

export async function resolveSkillPath(
  registryDir?: string,
  override?: string,
): Promise<string | null> {
  if (override) {
    const p = path.resolve(override);
    return (await exists(p)) ? p : null;
  }
  const candidates: string[] = [];
  if (registryDir) {
    candidates.push(
      path.resolve(registryDir, '../../skills/stageblock/SKILL.md'),
      path.resolve(registryDir, '../skills/stageblock/SKILL.md'),
      path.resolve(registryDir, '../SKILL.md'),
    );
  }
  candidates.push(
    path.resolve(CLI_PKG_ROOT, 'skills/stageblock/SKILL.md'),
    path.resolve(CLI_PKG_ROOT, '../../skills/stageblock/SKILL.md'),
    path.resolve(CLI_PKG_ROOT, '../skills/stageblock/SKILL.md'),
  );
  for (const c of candidates) {
    if (await exists(c)) return c;
  }
  return null;
}

export async function discoverBlocks(registryDir: string): Promise<BlockEntry[]> {
  if (!(await exists(registryDir))) {
    return [];
  }
  const entries = await fs.readdir(registryDir, { withFileTypes: true });
  const blocks: BlockEntry[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.ts')) continue;
    if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts')) continue;
    const name = entry.name.slice(0, -3);
    blocks.push({
      name,
      filename: entry.name,
      sourcePath: path.join(registryDir, entry.name),
    });
  }
  blocks.sort((a, b) => {
    if (a.name === 'index') return 1;
    if (b.name === 'index') return -1;
    return a.name.localeCompare(b.name);
  });
  return blocks;
}

export async function initProject(options: InitOptions = {}): Promise<InitResult> {
  const projectDir = path.resolve(options.dir ?? process.cwd());
  const blocksDir = path.join(projectDir, 'src', 'stageblock');
  const configPath = path.join(projectDir, 'stageblock.json');
  const registryDir = await resolveRegistryDir(options.registryDir);

  await fs.mkdir(blocksDir, { recursive: true });

  const available = await discoverBlocks(registryDir);
  let existingBlocks: string[] = [];
  if (await exists(configPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(configPath, 'utf8')) as Partial<StageblockConfig>;
      if (Array.isArray(parsed.installedBlocks)) {
        existingBlocks = parsed.installedBlocks;
      }
    } catch {
      // overwrite malformed config
    }
  }

  const config: StageblockConfig = {
    version: CLI_VERSION,
    blocksDir: 'src/stageblock',
    installedBlocks: existingBlocks,
  };
  await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');

  const pkgJsonPath = path.join(projectDir, 'package.json');
  if (await exists(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgJsonPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const hasLayout =
        Boolean(pkg.dependencies?.['@stageblock/layout']) ||
        Boolean(pkg.devDependencies?.['@stageblock/layout']);
      if (!hasLayout) {
        pkg.dependencies = {
          ...(pkg.dependencies ?? {}),
          '@stageblock/layout': LAYOUT_SEMVER_RANGE,
        };
        await fs.writeFile(pkgJsonPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
      }
    } catch {
      // ignore invalid JSON package.json
    }
  }

  const warnings: string[] = [];
  let viteConfigPath: string | undefined;
  const viteTsPath = path.join(projectDir, 'vite.config.ts');
  let existingVitePath: string | null = null;
  for (const candidate of VITE_CONFIG_CANDIDATES) {
    const p = path.join(projectDir, candidate);
    if (await exists(p)) {
      existingVitePath = p;
      break;
    }
  }

  if (!existingVitePath) {
    await fs.writeFile(viteTsPath, DEFAULT_VITE_CONFIG, 'utf8');
    viteConfigPath = viteTsPath;
  } else {
    const existingViteName = path.basename(existingVitePath);
    try {
      const content = await fs.readFile(existingVitePath, 'utf8');
      if (!/dedupe\s*:\s*\[[^\]]*['"]three['"]/s.test(content)) {
        warnings.push(
          `Existing ${existingViteName} does not configure resolve.dedupe for 'three'. Add resolve: { dedupe: ['three'] } to prevent duplicate Three.js instances.`,
        );
      }
    } catch {
      warnings.push(
        `Could not inspect existing ${existingViteName}; ensure resolve: { dedupe: ['three'] } is configured.`,
      );
    }
  }

  let installedSkillPath: string | undefined;
  if (options.installSkill) {
    const skillSource = await resolveSkillPath(registryDir, options.skillPath);
    if (!skillSource) {
      throw new Error(
        `Could not locate Stageblock SKILL.md (checked relative to ${registryDir} and CLI package root)`,
      );
    }
    const skillDest = path.join(projectDir, '.agents', 'skills', 'stageblock', 'SKILL.md');
    await fs.mkdir(path.dirname(skillDest), { recursive: true });
    await fs.copyFile(skillSource, skillDest);
    installedSkillPath = skillDest;
  }

  return {
    status: 'OK',
    projectDir,
    blocksDir,
    configPath,
    registryDir,
    availableBlocks: available.map((b) => b.name),
    ...(installedSkillPath ? { installedSkillPath } : {}),
    ...(viteConfigPath ? { viteConfigPath } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export async function addBlocks(options: AddOptions): Promise<AddResult> {
  const projectDir = path.resolve(options.dir ?? process.cwd());
  const blocksDir = path.join(projectDir, 'src', 'stageblock');
  const registryDir = await resolveRegistryDir(options.registryDir);

  const available = await discoverBlocks(registryDir);
  if (available.length === 0) {
    throw new Error(`No Stageblock .ts blocks found in registry directory: ${registryDir}`);
  }

  const byName = new Map(available.map((b) => [b.name, b]));
  let selected: BlockEntry[];

  if (options.all) {
    selected = available;
  } else {
    if (options.blocks.length === 0) {
      throw new Error(
        `Specify one or more block names or --all. Available blocks: ${available.map((b) => b.name).join(', ')}`,
      );
    }
    const missing: string[] = [];
    const seen = new Set<string>();
    selected = [];
    const addWithDependencies = (name: string): void => {
      if (seen.has(name)) return;
      const entry = byName.get(name);
      if (!entry) return;
      seen.add(name);
      const deps = BLOCK_DEPENDENCIES[name] ?? [];
      for (const dep of deps) {
        addWithDependencies(dep);
      }
      selected.push(entry);
    };

    for (const raw of options.blocks) {
      const normalized = raw.trim().replace(/\.ts$/i, '');
      if (!normalized) continue;
      if (!byName.has(normalized)) {
        missing.push(raw);
      } else {
        addWithDependencies(normalized);
      }
    }
    if (missing.length > 0) {
      throw new Error(
        `Unknown block(s): ${missing.join(', ')}. Available blocks: ${available.map((b) => b.name).join(', ')}`,
      );
    }
  }

  await fs.mkdir(blocksDir, { recursive: true });

  const added: AddResult['added'] = [];
  for (const block of selected) {
    const destPath = path.join(blocksDir, block.filename);
    await fs.copyFile(block.sourcePath, destPath);
    added.push({
      name: block.name,
      file: block.filename,
      destPath,
    });
  }

  const configPath = path.join(projectDir, 'stageblock.json');
  if (await exists(configPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(configPath, 'utf8')) as Partial<StageblockConfig>;
      const merged = new Set<string>(
        Array.isArray(parsed.installedBlocks) ? parsed.installedBlocks : [],
      );
      for (const item of added) merged.add(item.name);
      const updated: StageblockConfig = {
        version: parsed.version ?? CLI_VERSION,
        blocksDir: parsed.blocksDir ?? 'src/stageblock',
        installedBlocks: Array.from(merged),
      };
      await fs.writeFile(configPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');
    } catch {
      // ignore if user customized stageblock.json in non-JSON format
    }
  }

  return {
    status: 'OK',
    projectDir,
    blocksDir,
    registryDir,
    added,
    availableBlocks: available.map((b) => b.name),
  };
}
