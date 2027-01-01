import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureBasisTranscoder } from './ktx2.js';
import { runPlanWorld } from './planWorld.js';
import { CLI_VERSION, LAYOUT_SEMVER_RANGE } from './version.js';
import type {
  CameraFramingPreset,
  CreateProjectResult,
  CreateTemplate,
  QualityProfile,
  WorldDials,
} from './types.js';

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
  foliage: ['shaderHook'],
  weathering: ['shaderHook'],
  materials: ['shaderHook'],
  sky: ['shaderHook', 'stage'],
  terrain: ['shaderHook'],
  assets: ['weathering', 'foliage'],
  csm: ['stage'],
  lens: ['stage'],
  portal: ['stage'],
  probes: ['stage'],
  rig: ['stage'],
  studio: ['stage'],
  weather: ['stage'],
  webgpu: ['stage', 'lens'],
  audio: ['stage', 'sky'],
  sequencer: ['stage', 'sky'],
  world: ['stage'],
  scene: [
    'stage',
    'sky',
    'rig',
    'terrain',
    'water',
    'materials',
    'weathering',
    'assets',
    'geo',
    'architecture',
    'splats',
    'lens',
  ],
  viewer: ['scene', 'webgpu'],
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
  profile?: QualityProfile;
  world?: string;
  includeStarterMeshes?: boolean;
}

export interface InitResult {
  status: 'OK';
  projectDir: string;
  blocksDir: string;
  configPath: string;
  registryDir: string;
  profile: QualityProfile;
  availableBlocks: string[];
  installedSkillPath?: string;
  viteConfigPath?: string;
  warnings?: string[];
}

export interface CreateProjectOptions {
  dir: string;
  template?: CreateTemplate;
  profile?: QualityProfile;
  /** Explicit world theme/kind requested by the user. When provided, predefined starter meshes are omitted unless `includeStarterMeshes: true` is explicitly passed. */
  world?: string;
  /** Optional art-direction preset ID passed to `stageblock plan` when `world` is provided. */
  direction?: string;
  /** Optional expressive dials (`realism`, `density`, `life` in 1..10) passed to `stageblock plan`. */
  dials?: Partial<WorldDials>;
  /** Optional camera framing preset passed to `stageblock plan`. */
  cameraFraming?: CameraFramingPreset;
  /** Whether to populate `src/main.ts` with predefined starter meshes. Defaults to `false` when `world` is provided or `template === 'blank'`, and `true` otherwise. */
  includeStarterMeshes?: boolean;
  installSkill?: boolean;
  force?: boolean;
  registryDir?: string;
  skillPath?: string;
}

export const DEFAULT_VITE_CONFIG = `import { defineConfig } from 'vite';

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
  profile?: QualityProfile;
  world?: string;
  includeStarterMeshes?: boolean;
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
  let existingRaw: Record<string, unknown> = {};
  let existingBlocks: string[] = [];
  let existingProfile: QualityProfile | undefined;
  let existingWorld: string | undefined;
  let existingIncludeStarterMeshes: boolean | undefined;
  if (await exists(configPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(configPath, 'utf8')) as Partial<StageblockConfig> & Record<string, unknown>;
      existingRaw = parsed;
      if (Array.isArray(parsed.installedBlocks)) {
        existingBlocks = parsed.installedBlocks;
      }
      if (parsed.profile) {
        existingProfile = parsed.profile;
      }
      if (typeof parsed.world === 'string' && parsed.world.trim().length > 0) {
        existingWorld = parsed.world.trim();
      }
      if (typeof parsed.includeStarterMeshes === 'boolean') {
        existingIncludeStarterMeshes = parsed.includeStarterMeshes;
      }
    } catch {
      // overwrite malformed config
    }
  }

  const profile: QualityProfile = options.profile ?? existingProfile ?? 'web';
  const world = options.world?.trim() || existingWorld;
  const includeStarterMeshes =
    options.includeStarterMeshes !== undefined
      ? options.includeStarterMeshes
      : existingIncludeStarterMeshes;
  const config = {
    ...existingRaw,
    version: CLI_VERSION,
    blocksDir: typeof existingRaw.blocksDir === 'string' && existingRaw.blocksDir.trim() ? existingRaw.blocksDir : 'src/stageblock',
    profile,
    ...(world ? { world } : {}),
    ...(includeStarterMeshes !== undefined ? { includeStarterMeshes } : {}),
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

  await ensureBasisTranscoder(path.join(projectDir, 'public', 'basis'), projectDir);

  return {
    status: 'OK',
    projectDir,
    blocksDir,
    configPath,
    registryDir,
    profile,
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
    const addWithDependencies = async (name: string): Promise<void> => {
      if (seen.has(name)) return;
      const entry = byName.get(name);
      if (!entry) return;
      seen.add(name);
      const deps = new Set<string>(BLOCK_DEPENDENCIES[name] ?? []);
      if (name === 'index') {
        const src = await fs.readFile(entry.sourcePath, 'utf8');
        for (const match of src.matchAll(/\bfrom\s+['"]\.\/([^'"]+)['"]/g)) {
          const target = match[1].replace(/\.(?:ts|js)$/i, '');
          if (target && byName.has(target)) deps.add(target);
        }
      }
      for (const dep of deps) {
        await addWithDependencies(dep);
      }
      selected.push(entry);
    };

    for (const raw of options.blocks) {
      const normalized = raw.trim().replace(/\.ts$/i, '');
      if (!normalized) continue;
      if (!byName.has(normalized)) {
        missing.push(raw);
      } else {
        await addWithDependencies(normalized);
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
      const parsed = JSON.parse(await fs.readFile(configPath, 'utf8')) as Partial<StageblockConfig> & Record<string, unknown>;
      const merged = new Set<string>(
        Array.isArray(parsed.installedBlocks) ? parsed.installedBlocks : [],
      );
      for (const item of added) merged.add(item.name);
      const updated = {
        ...parsed,
        version: parsed.version ?? CLI_VERSION,
        blocksDir: parsed.blocksDir ?? 'src/stageblock',
        ...(parsed.profile ? { profile: parsed.profile } : {}),
        ...(typeof parsed.world === 'string' && parsed.world.trim().length > 0
          ? { world: parsed.world.trim() }
          : {}),
        ...(typeof parsed.includeStarterMeshes === 'boolean'
          ? { includeStarterMeshes: parsed.includeStarterMeshes }
          : {}),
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

const STARTER_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link
      rel="icon"
      type="image/svg+xml"
      href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23111'/%3E%3Cpath d='M8 22L16 8l8 14H8z' fill='%23f59e0b'/%3E%3C/svg%3E"
    />
    <title>Stageblock Scene</title>
    <style>
      html,
      body,
      #app {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #000;
      }

      canvas {
        display: block;
      }
    </style>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`;

const STARTER_TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "module": "ESNext",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true,
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["src"]
}
`;

function buildBlankMainTs(world?: string): string {
  const safeWorld = world ? world.replace(/[\r\n]+/g, ' ').trim() : '';
  const worldBanner = safeWorld
    ? `// World intent: ${safeWorld}\n`
    : '// Clean, vibe-agnostic Stageblock canvas (no predefined starter meshes).\n';
  return `${worldBanner}// Add ONLY the lighting, geometry, materials, and visual effects this world actually needs.
// See .agents/skills/stageblock/SKILL.md for the step-by-step selective visual pipeline.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  attachDirectorLens,
  createStage,
} from './stageblock/index';

const container = document.getElementById('app') ?? document.body;

const stage = createStage({
  container,
  fov: 38,
  exposure: 1.0,
  msaaSamples: 4,
  gtao: false,
  bloom: false,
  optical: false,
  shadows: true,
  ktx2TranscoderPath: './basis/',
});

// Populate heroRoot and stage.scene with meshes, PBR textures, and lighting tailored to this world.
const heroRoot = new THREE.Group();
heroRoot.name = 'hero_root';
heroRoot.userData.stageblock = { role: 'hero' };
stage.scene.add(heroRoot);

stage.camera.position.set(6.0, 3.2, 8.0);
const controls = new OrbitControls(stage.camera, stage.renderer.domElement);
controls.target.set(0, 1.0, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.update();

stage.onTick(() => {
  controls.update();
});

attachDirectorLens(stage, { heroRoot });
stage.start();
`;
}

function buildStarterMainTs(
  template: CreateTemplate,
  includeStarterMeshes: boolean,
  world?: string,
): string {
  if (!includeStarterMeshes || template === 'blank') {
    return buildBlankMainTs(world);
  }

  if (template === 'stylized') {
    return `import * as THREE from 'three';
import {
  createStage,
  createCoupledRig,
  createMaterialRecipe,
  attachDirectorLens,
} from './stageblock/index';
import {
  place,
  fitShadowFrustum,
  createObstacleSafeOrbit,
  setStageblockMeta,
} from '@stageblock/layout';

const container = document.getElementById('app') ?? document.body;

const stage = createStage({
  container,
  fov: 38,
  exposure: 1.0,
  msaaSamples: 4,
  gtao: false,
  bloom: true,
  bloomThreshold: 1.15,
  bloomStrength: 0.24,
  optical: { grain: 0.014, vignette: 0.16, chroma: 0.001, saturation: 1.1, contrast: 1.04, warmth: 0.025 },
  shadows: true,
});

const rig = createCoupledRig(stage, { preset: 'stylized-daylight' });

const ground = new THREE.Mesh(
  new THREE.CylinderGeometry(18, 18, 0.5, 48),
  createMaterialRecipe('frosting', { color: '#fff2f7' }),
);
ground.name = 'stage_ground';
ground.position.y = -0.25;
ground.receiveShadow = true;
setStageblockMeta(ground, { role: 'terrain' });
stage.scene.add(ground);

const heroRoot = new THREE.Group();
heroRoot.name = 'hero_sculpture';
stage.scene.add(heroRoot);

const plinth = new THREE.Mesh(
  new THREE.CylinderGeometry(2.1, 2.35, 0.5, 40),
  createMaterialRecipe('glazed-candy', { color: '#ff8ab4' }),
);
plinth.name = 'hero_plinth';
plinth.castShadow = true;
plinth.receiveShadow = true;
heroRoot.add(plinth);
place(plinth).on(ground, { x: 0, z: 0, role: 'support', boundsShape: 'cylinder' });

const orb = new THREE.Mesh(
  new THREE.SphereGeometry(0.95, 48, 32),
  createMaterialRecipe('gummy', { color: '#ff5d73', attenuationColor: '#ff2b55' }),
);
orb.name = 'hero_gem';
orb.castShadow = true;
orb.receiveShadow = true;
heroRoot.add(orb);
place(orb).on(plinth, { x: 0, z: 0, role: 'hero', boundsShape: 'cylinder' });

stage.camera.position.set(5.4, 2.6, 6.2);
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 1.2, z: 0 },
  fov: 38,
  minFloorY: 0.5,
  minDistance: 2.5,
  maxDistance: 24,
});
stage.onTick(() => orbit.update());

fitShadowFrustum(rig.sunLight, [heroRoot, ground], { padding: 2.0, texelSnap: true });
attachDirectorLens(stage, { heroRoot });
stage.start();
`;
  }

  if (template === 'architectural') {
    return `import * as THREE from 'three';
import {
  createStage,
  createPhysicalSky,
  createMaterialRecipe,
  attachDirectorLens,
} from './stageblock/index';
import {
  place,
  fitShadowFrustum,
  createObstacleSafeOrbit,
  setStageblockMeta,
} from '@stageblock/layout';

const container = document.getElementById('app') ?? document.body;

const stage = createStage({
  container,
  fov: 38,
  exposure: 1.0,
  msaaSamples: 4,
  gtao: false,
  bloom: true,
  bloomThreshold: 1.15,
  bloomStrength: 0.2,
  optical: { grain: 0.02, vignette: 0.2, chroma: 0.0012 },
  shadows: true,
});

const sky = createPhysicalSky(stage, { time: 0.72, envIntensity: 0.95 });

const terrace = new THREE.Mesh(
  new THREE.BoxGeometry(28, 0.4, 28),
  createMaterialRecipe('polished-marble-sss', { color: '#dcd5c9', roughness: 0.55 }),
);
terrace.name = 'main_terrace';
terrace.position.y = -0.2;
terrace.receiveShadow = true;
setStageblockMeta(terrace, { role: 'terrain' });
stage.scene.add(terrace);

const heroRoot = new THREE.Group();
heroRoot.name = 'monument_hero';
stage.scene.add(heroRoot);

const plinth = new THREE.Mesh(
  new THREE.BoxGeometry(7.2, 0.65, 7.2),
  createMaterialRecipe('polished-marble-sss', { color: '#efe9df', roughness: 0.34 }),
);
plinth.name = 'monument_plinth';
plinth.castShadow = true;
plinth.receiveShadow = true;
heroRoot.add(plinth);
place(plinth).on(terrace, { x: 0, z: 0, role: 'support' });

const body = new THREE.Mesh(
  new THREE.BoxGeometry(4.4, 4.2, 4.4),
  createMaterialRecipe('polished-marble-sss', { color: '#f3eee5', roughness: 0.28 }),
);
body.name = 'monument_core';
body.castShadow = true;
body.receiveShadow = true;
heroRoot.add(body);
place(body).on(plinth, { x: 0, z: 0, role: 'hero' });

stage.camera.position.set(11.5, 4.2, 13.0);
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 2.5, z: 0 },
  fov: 38,
  minFloorY: 0.6,
  minDistance: 4.5,
  maxDistance: 42,
});
stage.onTick(() => orbit.update());

fitShadowFrustum(sky.sunLight, [heroRoot], { padding: 3.0, texelSnap: true });
attachDirectorLens(stage, { heroRoot });
stage.start();
`;
  }

  return `import * as THREE from 'three';
import {
  createStage,
  createCoupledRig,
  attachDirectorLens,
} from './stageblock/index';
import {
  place,
  fitShadowFrustum,
  createObstacleSafeOrbit,
  setStageblockMeta,
} from '@stageblock/layout';

const container = document.getElementById('app') ?? document.body;

const stage = createStage({
  container,
  fov: 38,
  exposure: 1.0,
  msaaSamples: 4,
  gtao: false,
  bloom: true,
  bloomThreshold: 1.15,
  bloomStrength: 0.22,
  shadows: true,
});

const rig = createCoupledRig(stage, { preset: 'studio-showcase' });

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(36, 36),
  new THREE.MeshStandardMaterial({ color: '#cfd4dc', roughness: 0.78, metalness: 0.0 }),
);
floor.name = 'stage_floor';
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
setStageblockMeta(floor, { role: 'terrain' });
stage.scene.add(floor);

const heroRoot = new THREE.Group();
heroRoot.name = 'hero_root';
stage.scene.add(heroRoot);

const cube = new THREE.Mesh(
  new THREE.BoxGeometry(1.6, 1.6, 1.6),
  new THREE.MeshStandardMaterial({ color: '#4f8df5', roughness: 0.35, metalness: 0.1 }),
);
cube.name = 'hero_block';
cube.castShadow = true;
cube.receiveShadow = true;
heroRoot.add(cube);
place(cube).on(floor, { x: 0, z: 0, role: 'hero' });

stage.camera.position.set(5.2, 2.8, 6.4);
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 0.85, z: 0 },
  fov: 38,
  minFloorY: 0.4,
  minDistance: 2.0,
  maxDistance: 28,
});
stage.onTick(() => orbit.update());

fitShadowFrustum(rig.sunLight, [heroRoot], { padding: 2.0, texelSnap: true });
attachDirectorLens(stage, { heroRoot });
stage.start();
`;
}

export async function createProject(options: CreateProjectOptions): Promise<CreateProjectResult> {
  const projectDir = path.resolve(options.dir);
  const world = options.world?.trim() || undefined;
  const template: CreateTemplate = options.template ?? (world ? 'blank' : 'minimal');
  const includeStarterMeshes =
    options.includeStarterMeshes !== undefined
      ? options.includeStarterMeshes
      : !world && template !== 'blank';
  const profile: QualityProfile = options.profile ?? 'web';
  const installSkill = options.installSkill !== false;
  const force = Boolean(options.force);

  const pkgPath = path.join(projectDir, 'package.json');
  if (!force && (await exists(pkgPath))) {
    throw new Error(
      `Target directory "${projectDir}" already contains a package.json. Pass --force to overwrite or use "stageblock init --dir ." instead.`,
    );
  }

  await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
  await fs.mkdir(path.join(projectDir, 'public', 'assets'), { recursive: true });

  const pkgName =
    path
      .basename(projectDir)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'stageblock-scene';

  const pkgJson = {
    name: pkgName,
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: {
      dev: 'vite',
      build: 'tsc --noEmit && vite build',
      preview: 'vite preview',
    },
    dependencies: {
      three: '^0.174.0',
      '@stageblock/layout': LAYOUT_SEMVER_RANGE,
    },
    devDependencies: {
      '@types/three': '^0.174.0',
      typescript: '^5.8.2',
      vite: '^6.2.2',
    },
  };

  const gitignorePath = path.join(projectDir, '.gitignore');
  const writeGitignore = force || !(await exists(gitignorePath));
  const defaultGitignore = [
    'node_modules/',
    'dist/',
    '.stageblock/refs/',
    '.stageblock/inspect/',
    '.stageblock/verify/',
    '*.local',
    '',
  ].join('\n');

  await Promise.all([
    fs.writeFile(pkgPath, JSON.stringify(pkgJson, null, 2) + '\n', 'utf8'),
    fs.writeFile(path.join(projectDir, 'tsconfig.json'), STARTER_TSCONFIG, 'utf8'),
    fs.writeFile(path.join(projectDir, 'index.html'), STARTER_INDEX_HTML, 'utf8'),
    fs.writeFile(
      path.join(projectDir, 'src', 'main.ts'),
      buildStarterMainTs(template, includeStarterMeshes, world),
      'utf8',
    ),
    fs.writeFile(path.join(projectDir, 'vite.config.ts'), DEFAULT_VITE_CONFIG, 'utf8'),
    ...(writeGitignore ? [fs.writeFile(gitignorePath, defaultGitignore, 'utf8')] : []),
  ]);

  const initRes = await initProject({
    dir: projectDir,
    installSkill,
    profile,
    world,
    includeStarterMeshes,
    registryDir: options.registryDir,
    skillPath: options.skillPath,
  });

  const addRes = await addBlocks({
    blocks: [],
    all: true,
    dir: projectDir,
    registryDir: options.registryDir,
  });

  let blueprintPath: string | undefined;
  if (world) {
    const planRes = await runPlanWorld({
      world,
      dir: projectDir,
      write: true,
      direction: options.direction,
      dials: options.dials,
      cameraFraming: options.cameraFraming,
    });
    blueprintPath = planRes.writtenPath;
  }

  return {
    status: 'OK',
    projectDir,
    template,
    profile,
    includeStarterMeshes,
    ...(world ? { world } : {}),
    ...(blueprintPath ? { blueprintPath } : {}),
    blocksDir: addRes.blocksDir,
    configPath: initRes.configPath,
    viteConfigPath: initRes.viteConfigPath ?? path.join(projectDir, 'vite.config.ts'),
    ...(initRes.installedSkillPath ? { installedSkillPath: initRes.installedSkillPath } : {}),
    addedBlocks: addRes.added.map((b) => b.name),
  };
}
