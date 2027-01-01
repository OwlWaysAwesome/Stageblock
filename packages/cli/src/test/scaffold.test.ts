import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  addBlocks,
  resolveRegistryDir,
  resolveSkillPath,
  type AddResult,
  type InitResult,
} from '../scaffold.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

describe('stageblock init & add', () => {
  it('initializes project, installs skill, and copies selected or all blocks from registry', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-scaffold-'));
    try {
      const fakeMonorepo = path.join(tmpRoot, 'repo');
      const fakeRegistry = path.join(fakeMonorepo, 'registry', 'blocks');
      const fakeSkillDir = path.join(fakeMonorepo, 'skills', 'stageblock');
      const projectDir = path.join(tmpRoot, 'my-scene');

      await fs.mkdir(fakeRegistry, { recursive: true });
      await fs.mkdir(fakeSkillDir, { recursive: true });
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'my-scene', version: '0.1.0', dependencies: { three: '0.174.0' } }, null, 2) + '\n',
        'utf8',
      );

      const blocks: Record<string, string> = {
        'assets.ts': 'export const assets = true;\n',
        'stage.ts': 'export const stage = true;\n',
        'rig.ts': 'export const rig = true;\n',
        'weathering.ts': 'export const weathering = true;\n',
        'water.ts': 'export const water = true;\n',
        'foliage.ts': 'export const foliage = true;\n',
        'lens.ts': 'export const lens = true;\n',
        'index.ts': "export * from './stage';\n",
      };
      for (const [file, content] of Object.entries(blocks)) {
        await fs.writeFile(path.join(fakeRegistry, file), content, 'utf8');
      }
      const skillContent = '---\nname: stageblock\n---\n# Stageblock Skill\n';
      await fs.writeFile(path.join(fakeSkillDir, 'SKILL.md'), skillContent, 'utf8');

      // 1) init --install-skill
      const { stdout: initOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'init',
        '--dir',
        projectDir,
        '--registry',
        fakeRegistry,
        '--install-skill',
        '--json',
      ]);
      const initRes = JSON.parse(initOut) as InitResult;
      assert.equal(initRes.status, 'OK');
      assert.deepEqual(initRes.availableBlocks, [
        'assets',
        'foliage',
        'lens',
        'rig',
        'stage',
        'water',
        'weathering',
        'index',
      ]);
      assert.ok(initRes.installedSkillPath);
      const copiedSkill = await fs.readFile(initRes.installedSkillPath, 'utf8');
      assert.equal(copiedSkill, skillContent);

      // Verify stageblock.json bumped to 3.2.0, package.json gets semver range ^3.2.0, and vite.config.ts auto-emitted
      const cfg = JSON.parse(await fs.readFile(initRes.configPath, 'utf8')) as { version: string; profile?: string };
      assert.equal(cfg.version, '3.2.0');
      assert.equal(cfg.profile, 'web');
      const projectPkgRaw = await fs.readFile(path.join(projectDir, 'package.json'), 'utf8');
      const projectPkg = JSON.parse(projectPkgRaw) as { dependencies?: Record<string, string> };
      assert.equal(projectPkg.dependencies?.['@stageblock/layout'], '^3.2.0');
      assert.ok(!projectPkgRaw.includes('file:'), 'stageblock init must never write a file: path for @stageblock/layout');
      assert.equal(initRes.viteConfigPath, path.join(projectDir, 'vite.config.ts'));
      assert.equal(initRes.warnings, undefined);
      const viteCfg = await fs.readFile(initRes.viteConfigPath!, 'utf8');
      assert.ok(viteCfg.includes("dedupe: ['three']"), `Expected dedupe in vite.config.ts, got:\n${viteCfg}`);

      // 2) add specific blocks: stage rig foliage
      const { stdout: addSubsetOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        'stage',
        'rig',
        'foliage',
        '--dir',
        projectDir,
        '--registry',
        fakeRegistry,
        '--json',
      ]);
      const subsetRes = JSON.parse(addSubsetOut) as AddResult;
      assert.equal(subsetRes.status, 'OK');
      assert.deepEqual(
        subsetRes.added.map((a) => a.name),
        ['stage', 'rig', 'foliage'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stageblock', 'stage.ts'), 'utf8'),
        blocks['stage.ts'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stageblock', 'rig.ts'), 'utf8'),
        blocks['rig.ts'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stageblock', 'foliage.ts'), 'utf8'),
        blocks['foliage.ts'],
      );
      await assert.rejects(
        fs.access(path.join(projectDir, 'src', 'stageblock', 'water.ts')),
      );

      // 2b) add assets automatically pulls in its runtime dependencies (weathering, foliage)
      const { stdout: addAssetsOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        'assets',
        '--dir',
        projectDir,
        '--registry',
        fakeRegistry,
        '--json',
      ]);
      const assetsRes = JSON.parse(addAssetsOut) as AddResult;
      assert.equal(assetsRes.status, 'OK');
      assert.deepEqual(
        assetsRes.added.map((a) => a.name),
        ['weathering', 'foliage', 'assets'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stageblock', 'weathering.ts'), 'utf8'),
        blocks['weathering.ts'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stageblock', 'assets.ts'), 'utf8'),
        blocks['assets.ts'],
      );

      // 3) add --all
      const { stdout: addAllOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        '--all',
        '--dir',
        projectDir,
        '--registry',
        fakeRegistry,
        '--json',
      ]);
      const allRes = JSON.parse(addAllOut) as AddResult;
      assert.equal(allRes.status, 'OK');
      assert.equal(allRes.added.length, 8);
      for (const [file, content] of Object.entries(blocks)) {
        const dest = path.join(projectDir, 'src', 'stageblock', file);
        assert.equal(await fs.readFile(dest, 'utf8'), content);
      }

      // 4) unknown block fails cleanly with JSON error
      await assert.rejects(
        execFileAsync(process.execPath, [
          CLI_ENTRY,
          'add',
          'does_not_exist',
          '--dir',
          projectDir,
          '--registry',
          fakeRegistry,
          '--json',
        ]),
        (err: { code?: number; stdout?: string }) => {
          assert.equal(err.code, 1);
          const parsed = JSON.parse(err.stdout ?? '{}') as { status?: string; error?: string };
          assert.equal(parsed.status, 'ERROR');
          assert.ok(parsed.error?.includes('does_not_exist'));
          return true;
        },
      );
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('leaves existing vite.config untouched and warns when resolve.dedupe lacks three', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-vite-warn-'));
    try {
      const fakeRegistry = path.join(tmpRoot, 'registry');
      const projectDir = path.join(tmpRoot, 'existing-app');
      await fs.mkdir(fakeRegistry, { recursive: true });
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(path.join(fakeRegistry, 'stage.ts'), 'export const s = 1;\n', 'utf8');

      const customVitePath = path.join(projectDir, 'vite.config.js');
      const customViteContent = "export default { server: { port: 5173 } };\n";
      await fs.writeFile(customVitePath, customViteContent, 'utf8');

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'init',
        '--dir',
        projectDir,
        '--registry',
        fakeRegistry,
        '--json',
      ]);
      const initRes = JSON.parse(stdout) as InitResult;
      assert.equal(initRes.status, 'OK');
      assert.equal(initRes.viteConfigPath, undefined);
      assert.ok(Array.isArray(initRes.warnings) && initRes.warnings.length === 1);
      assert.ok(initRes.warnings[0].includes('vite.config.js'));
      assert.ok(initRes.warnings[0].includes('three'));

      // User file must be untouched and no vite.config.ts created alongside vite.config.js
      assert.equal(await fs.readFile(customVitePath, 'utf8'), customViteContent);
      await assert.rejects(fs.access(path.join(projectDir, 'vite.config.ts')));

      // Now update vite.config.js to include dedupe: ['three'] and confirm zero warnings
      const fixedViteContent =
        "export default { resolve: { dedupe: ['three'] }, server: { port: 5173 } };\n";
      await fs.writeFile(customVitePath, fixedViteContent, 'utf8');
      const { stdout: stdout2 } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'init',
        '--dir',
        projectDir,
        '--registry',
        fakeRegistry,
        '--json',
      ]);
      const initRes2 = JSON.parse(stdout2) as InitResult;
      assert.equal(initRes2.warnings, undefined);
      assert.equal(initRes2.viteConfigPath, undefined);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('prefers bundled package-local registry/blocks (all 25 v3.0 blocks) and SKILL.md when no override is given', async () => {
    const cliRoot = path.resolve(__dirname, '../..');
    const registryDir = await resolveRegistryDir();
    assert.equal(registryDir, path.join(cliRoot, 'registry', 'blocks'));
    for (const file of [
      'assets.ts',
      'audio.ts',
      'csm.ts',
      'foliage.ts',
      'fx.ts',
      'geo.ts',
      'lens.ts',
      'materials.ts',
      'portal.ts',
      'probes.ts',
      'rig.ts',
      'scene.ts',
      'sequencer.ts',
      'shaderHook.ts',
      'sky.ts',
      'splats.ts',
      'stage.ts',
      'terrain.ts',
      'tiles.ts',
      'viewer.ts',
      'water.ts',
      'weathering.ts',
      'webgpu.ts',
      'world.ts',
      'index.ts',
    ]) {
      await fs.access(path.join(registryDir, file));
    }

    const skillPath = await resolveSkillPath(registryDir);
    assert.equal(skillPath, path.join(cliRoot, 'skills', 'stageblock', 'SKILL.md'));
  });

  it('stageblock create scaffolds a full standalone project with all 25 v3.0 blocks, profile, Basis transcoder, SKILL.md, and guards overwrite without --force', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-create-'));
    try {
      const targetDir = path.join(tmpRoot, 'candy-world');
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'create',
        targetDir,
        '--template',
        'stylized',
        '--profile',
        'showcase',
        '--json',
      ]);
      const res = JSON.parse(stdout) as {
        status: string;
        template: string;
        profile: string;
        addedBlocks: string[];
        installedSkillPath?: string;
      };
      assert.equal(res.status, 'OK');
      assert.equal(res.template, 'stylized');
      assert.equal(res.profile, 'showcase');
      assert.equal(res.addedBlocks.length, 34);
      for (const expectedBlock of [
        'materials',
        'geo',
        'csm',
        'probes',
        'terrain',
        'fx',
        'tiles',
        'webgpu',
        'shaderHook',
        'scene',
        'audio',
        'sequencer',
        'world',
        'viewer',
      ]) {
        assert.ok(res.addedBlocks.includes(expectedBlock), `Missing block "${expectedBlock}"`);
      }
      assert.ok(res.installedSkillPath);
      await fs.access(path.join(targetDir, 'index.html'));
      await fs.access(path.join(targetDir, 'tsconfig.json'));
      await fs.access(path.join(targetDir, 'vite.config.ts'));
      for (const f of ['shaderHook.ts', 'scene.ts', 'audio.ts', 'sequencer.ts', 'world.ts', 'viewer.ts', 'tiles.ts', 'webgpu.ts']) {
        await fs.access(path.join(targetDir, 'src', 'stageblock', f));
      }
      await fs.access(path.join(targetDir, 'public', 'basis', 'basis_transcoder.js'));
      await fs.access(path.join(targetDir, 'public', 'basis', 'basis_transcoder.wasm'));
      const mainTs = await fs.readFile(path.join(targetDir, 'src', 'main.ts'), 'utf8');
      assert.ok(mainTs.includes('stylized-daylight'));
      assert.ok(mainTs.includes('createMaterialRecipe'));
      const sbCfg = JSON.parse(await fs.readFile(path.join(targetDir, 'stageblock.json'), 'utf8')) as {
        version: string;
        profile: string;
      };
      assert.equal(sbCfg.version, '3.2.0');
      assert.equal(sbCfg.profile, 'showcase');

      // Refuses overwrite without --force
      await assert.rejects(
        execFileAsync(process.execPath, [CLI_ENTRY, 'create', targetDir, '--json']),
        (err: { code?: number; stdout?: string }) => {
          assert.equal(err.code, 1);
          const parsed = JSON.parse(err.stdout ?? '{}') as { status?: string; error?: string };
          assert.equal(parsed.status, 'ERROR');
          assert.ok(parsed.error?.includes('--force'));
          return true;
        },
      );
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('resolves v3.0 transitive dependencies (csm/probes/terrain/webgpu and addBlocks(["viewer"])) cleanly', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-v30-deps-'));
    try {
      const projectDir = path.join(tmpRoot, 'v09-scene');
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'v09-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );

      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
      await fs.access(path.join(projectDir, 'public', 'basis', 'basis_transcoder.js'));
      await fs.access(path.join(projectDir, 'public', 'basis', 'basis_transcoder.wasm'));

      const { stdout: addOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        'csm',
        'probes',
        'terrain',
        'fx',
        '--dir',
        projectDir,
        '--json',
      ]);
      const addRes = JSON.parse(addOut) as AddResult;
      assert.equal(addRes.status, 'OK');
      assert.deepEqual(
        addRes.added.map((a) => a.name),
        ['stage', 'csm', 'probes', 'shaderHook', 'terrain', 'fx'],
      );

      // Verify webgpu -> stage dependency resolution & tiles block install
      const projectDir2 = path.join(tmpRoot, 'v10-scene');
      await fs.mkdir(projectDir2, { recursive: true });
      await fs.writeFile(
        path.join(projectDir2, 'package.json'),
        JSON.stringify({ name: 'v10-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );
      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir2, '--json']);
      const { stdout: addV10Out } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        'webgpu',
        'tiles',
        '--dir',
        projectDir2,
        '--json',
      ]);
      const addV10Res = JSON.parse(addV10Out) as AddResult;
      assert.equal(addV10Res.status, 'OK');
      assert.deepEqual(
        addV10Res.added.map((a) => a.name),
        ['stage', 'lens', 'webgpu', 'tiles'],
      );

      // Verify deep transitive addBlocks(['viewer']) resolves scene + webgpu + shaderHook + foliage + assets + architecture + etc.
      const viewerDir = path.join(tmpRoot, 'viewer-scene');
      await fs.mkdir(viewerDir, { recursive: true });
      await fs.writeFile(
        path.join(viewerDir, 'package.json'),
        JSON.stringify({ name: 'viewer-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );
      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', viewerDir, '--json']);
      const viewerRes = await addBlocks({ blocks: ['viewer'], dir: viewerDir });
      assert.equal(viewerRes.status, 'OK');
      const names = viewerRes.added.map((a) => a.name);
      assert.deepEqual(names, [
        'stage',
        'shaderHook',
        'sky',
        'rig',
        'terrain',
        'water',
        'materials',
        'weathering',
        'foliage',
        'assets',
        'geo',
        'architecture',
        'splats',
        'lens',
        'scene',
        'webgpu',
        'viewer',
      ]);
      for (const n of ['shaderHook', 'scene', 'webgpu', 'viewer']) {
        await fs.access(path.join(viewerDir, 'src', 'stageblock', `${n}.ts`));
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('omits predefined starter meshes when --world, --blank, or --no-starter-meshes is specified, and keeps them only when no world kind is requested', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-world-intent-'));
    try {
      // 1) Explicit --world omits predefined meshes even if --template stylized is passed
      const cyberDir = path.join(tmpRoot, 'cyber-alley');
      const { stdout: cyberOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'create',
        cyberDir,
        '--world',
        'cyberpunk rain alley',
        '--template',
        'stylized',
        '--profile',
        'showcase',
        '--json',
      ]);
      const cyberRes = JSON.parse(cyberOut) as {
        status: string;
        template: string;
        world?: string;
        includeStarterMeshes: boolean;
      };
      assert.equal(cyberRes.status, 'OK');
      assert.equal(cyberRes.world, 'cyberpunk rain alley');
      assert.equal(cyberRes.includeStarterMeshes, false);

      const cyberMain = await fs.readFile(path.join(cyberDir, 'src', 'main.ts'), 'utf8');
      assert.ok(cyberMain.includes('World intent: cyberpunk rain alley'));
      assert.ok(!cyberMain.includes('glazed-candy'));
      assert.ok(!cyberMain.includes('frosting'));
      assert.ok(!cyberMain.includes('hero_gem'));
      assert.ok(!cyberMain.includes('hero_block'));
      assert.ok(!cyberMain.includes('monument_core'));
      assert.ok(cyberMain.includes('bloom: false'));
      assert.ok(cyberMain.includes('gtao: false'));

      const cyberCfg = JSON.parse(await fs.readFile(path.join(cyberDir, 'stageblock.json'), 'utf8')) as {
        world?: string;
        includeStarterMeshes?: boolean;
      };
      assert.equal(cyberCfg.world, 'cyberpunk rain alley');
      assert.equal(cyberCfg.includeStarterMeshes, false);

      // 2) --world without --template defaults template to 'blank'
      const marsDir = path.join(tmpRoot, 'mars-base');
      const { stdout: marsOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'create',
        marsDir,
        '--world',
        'mars research outpost',
        '--json',
      ]);
      const marsRes = JSON.parse(marsOut) as { template: string; includeStarterMeshes: boolean };
      assert.equal(marsRes.template, 'blank');
      assert.equal(marsRes.includeStarterMeshes, false);

      // 3) --blank and --no-starter-meshes omit predefined meshes
      const blankDir = path.join(tmpRoot, 'blank-world');
      const { stdout: blankOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'create',
        blankDir,
        '--blank',
        '--json',
      ]);
      const blankRes = JSON.parse(blankOut) as { template: string; includeStarterMeshes: boolean };
      assert.equal(blankRes.template, 'blank');
      assert.equal(blankRes.includeStarterMeshes, false);

      const noMeshDir = path.join(tmpRoot, 'arch-no-meshes');
      const { stdout: noMeshOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'create',
        noMeshDir,
        '--template',
        'architectural',
        '--no-starter-meshes',
        '--json',
      ]);
      const noMeshRes = JSON.parse(noMeshOut) as { includeStarterMeshes: boolean };
      assert.equal(noMeshRes.includeStarterMeshes, false);
      const noMeshMain = await fs.readFile(path.join(noMeshDir, 'src', 'main.ts'), 'utf8');
      assert.ok(!noMeshMain.includes('monument_core'));
      assert.ok(!noMeshMain.includes('polished-marble-sss'));

      // 4) No explicit world kind -> includes predefined starter meshes
      const genericDir = path.join(tmpRoot, 'generic-demo');
      const { stdout: genericOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'create',
        genericDir,
        '--json',
      ]);
      const genericRes = JSON.parse(genericOut) as { template: string; includeStarterMeshes: boolean };
      assert.equal(genericRes.template, 'minimal');
      assert.equal(genericRes.includeStarterMeshes, true);
      const genericMain = await fs.readFile(path.join(genericDir, 'src', 'main.ts'), 'utf8');
      assert.ok(genericMain.includes('hero_block'));
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
