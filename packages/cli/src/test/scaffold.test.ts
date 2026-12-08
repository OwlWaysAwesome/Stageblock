import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { AddResult, InitResult } from '../scaffold.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

describe('stagecraft init & add', () => {
  it('initializes project, installs skill, and copies selected or all blocks from registry', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-scaffold-'));
    try {
      const fakeMonorepo = path.join(tmpRoot, 'repo');
      const fakeRegistry = path.join(fakeMonorepo, 'registry', 'blocks');
      const fakeSkillDir = path.join(fakeMonorepo, 'skills', 'stagecraft');
      const projectDir = path.join(tmpRoot, 'my-scene');

      await fs.mkdir(fakeRegistry, { recursive: true });
      await fs.mkdir(fakeSkillDir, { recursive: true });
      await fs.mkdir(projectDir, { recursive: true });

      const blocks: Record<string, string> = {
        'stage.ts': 'export const stage = true;\n',
        'rig.ts': 'export const rig = true;\n',
        'weathering.ts': 'export const weathering = true;\n',
        'water.ts': 'export const water = true;\n',
        'lens.ts': 'export const lens = true;\n',
        'index.ts': "export * from './stage';\n",
      };
      for (const [file, content] of Object.entries(blocks)) {
        await fs.writeFile(path.join(fakeRegistry, file), content, 'utf8');
      }
      const skillContent = '---\nname: stagecraft\n---\n# Stagecraft Skill\n';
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

      // 2) add specific blocks: stage rig
      const { stdout: addSubsetOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        'stage',
        'rig',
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
        ['stage', 'rig'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stagecraft', 'stage.ts'), 'utf8'),
        blocks['stage.ts'],
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'src', 'stagecraft', 'rig.ts'), 'utf8'),
        blocks['rig.ts'],
      );
      await assert.rejects(
        fs.access(path.join(projectDir, 'src', 'stagecraft', 'water.ts')),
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
      assert.equal(allRes.added.length, 6);
      for (const [file, content] of Object.entries(blocks)) {
        const dest = path.join(projectDir, 'src', 'stagecraft', file);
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
});
