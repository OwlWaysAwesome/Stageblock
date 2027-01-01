import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runDoctor } from '../doctor.js';
import type { DoctorResult } from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

describe('stageblock doctor', () => {
  it('treats a fresh initialized repo with no public/assets directory as clean OK (0 manifests)', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-doctor-fresh-'));
    try {
      const projectDir = path.join(tmpRoot, 'fresh-scene');
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'fresh-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );

      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
      await execFileAsync(process.execPath, [CLI_ENTRY, 'add', '--all', '--dir', projectDir, '--json']);

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--json',
      ]);
      const res = JSON.parse(stdout) as DoctorResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.cliVersion, '3.2.0');
      assert.equal(res.assets.exists, false);
      assert.equal(res.assets.count, 0);
      assert.equal(res.assets.totalBytes, 0);
      assert.ok(res.checks.every((c) => c.status === 'pass'));
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('detects vite.config.mts dedupe, asset budget overruns, and missing manifest files', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-doctor-audit-'));
    try {
      const projectDir = path.join(tmpRoot, 'audit-scene');
      const assetsDir = path.join(projectDir, 'public', 'assets', 'stone');
      await fs.mkdir(assetsDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'audit-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'vite.config.mts'),
        "export default { resolve: { dedupe: ['three'] } };\n",
        'utf8',
      );

      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
      await execFileAsync(process.execPath, [CLI_ENTRY, 'add', 'assets', '--dir', projectDir, '--json']);

      // Write a valid manifest whose totalBytes exceeds a 1 MB test budget
      await fs.writeFile(path.join(assetsDir, 'stone_diff.webp'), 'stub', 'utf8');
      await fs.writeFile(
        path.join(assetsDir, 'stone.manifest.json'),
        JSON.stringify(
          {
            id: 'stone',
            source: 'local',
            type: 'texture',
            license: 'custom',
            files: { diffuse: 'stone_diff.webp' },
            metrics: { totalBytes: 2 * 1024 * 1024 },
          },
          null,
          2,
        ),
        'utf8',
      );

      const { stdout: warnOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--max-assets-mb',
        '1',
        '--json',
      ]);
      const warnRes = JSON.parse(warnOut) as DoctorResult;
      assert.equal(warnRes.status, 'WARN');
      assert.equal(warnRes.assets.count, 1);
      assert.equal(warnRes.assets.totalMB, 2);
      const viteCheck = warnRes.checks.find((c) => c.id === 'vite-dedupe');
      assert.equal(viteCheck?.status, 'pass');
      assert.ok(viteCheck?.message.includes('vite.config.mts'));
      const budgetCheck = warnRes.checks.find((c) => c.id === 'asset-budget');
      assert.equal(budgetCheck?.status, 'warn');

      // Remove referenced texture -> doctor fails with ERROR & exit code 1
      await fs.unlink(path.join(assetsDir, 'stone_diff.webp'));
      await assert.rejects(
        execFileAsync(process.execPath, [CLI_ENTRY, 'doctor', '--dir', projectDir, '--json']),
        (err: { code?: number; stdout?: string }) => {
          assert.equal(err.code, 1);
          const failRes = JSON.parse(err.stdout ?? '{}') as DoctorResult;
          assert.equal(failRes.status, 'ERROR');
          assert.equal(failRes.assets.missingFiles.length, 1);
          return true;
        },
      );
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('respects showcase (20 MB) and cinema (60 MB) quality profile asset budgets', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-doctor-profile-'));
    try {
      const projectDir = path.join(tmpRoot, 'profile-scene');
      const assetsDir = path.join(projectDir, 'public', 'assets', 'hero');
      await fs.mkdir(assetsDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'profile-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );
      await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'init',
        '--dir',
        projectDir,
        '--profile',
        'showcase',
        '--json',
      ]);
      await execFileAsync(process.execPath, [CLI_ENTRY, 'add', '--all', '--dir', projectDir, '--json']);

      await fs.writeFile(path.join(assetsDir, 'hero.glb'), 'stub', 'utf8');
      await fs.writeFile(
        path.join(assetsDir, 'hero.manifest.json'),
        JSON.stringify(
          {
            id: 'hero',
            source: 'local',
            type: 'model',
            license: 'custom',
            files: { glb: 'hero.glb' },
            metrics: { totalBytes: 12 * 1024 * 1024 },
          },
          null,
          2,
        ),
        'utf8',
      );

      // 12 MB passes under persisted showcase (20 MB) profile
      const { stdout: showcaseOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--json',
      ]);
      const showcaseRes = JSON.parse(showcaseOut) as DoctorResult;
      assert.equal(showcaseRes.status, 'OK');
      assert.equal(showcaseRes.profile, 'showcase');
      assert.equal(showcaseRes.assets.budgetMB, 20);

      // Overriding to cinema sets 60 MB budget
      const { stdout: cinemaOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--profile',
        'cinema',
        '--json',
      ]);
      const cinemaRes = JSON.parse(cinemaOut) as DoctorResult;
      assert.equal(cinemaRes.status, 'OK');
      assert.equal(cinemaRes.profile, 'cinema');
      assert.equal(cinemaRes.assets.budgetMB, 60);

      // Overriding to web warns at 12 MB > 4 MB
      const { stdout: webOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--profile',
        'web',
        '--json',
      ]);
      const webRes = JSON.parse(webOut) as DoctorResult;
      assert.equal(webRes.status, 'WARN');
      assert.equal(webRes.assets.budgetMB, 4);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('auto-repairs drifted blocks, stale stageblock.json, missing Vite three dedupe, and Basis transcoder via runDoctor({ fix: true }) and --fix', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-doctor-fix-'));
    try {
      const projectDir = path.join(tmpRoot, 'repair-scene');
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'repair-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );

      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
      await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'add',
        'stage',
        'lens',
        '--dir',
        projectDir,
        '--json',
      ]);

      // Introduce drift, stale version, broken vite.config.js, and missing Basis transcoder
      const stageBlockPath = path.join(projectDir, 'src', 'stageblock', 'stage.ts');
      const originalStage = await fs.readFile(stageBlockPath, 'utf8');
      await fs.writeFile(stageBlockPath, '// drifted local copy\n', 'utf8');
      await fs.unlink(path.join(projectDir, 'vite.config.ts'));
      await fs.writeFile(
        path.join(projectDir, 'vite.config.js'),
        'export default { server: { port: 4173 } };\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'stageblock.json'),
        JSON.stringify({ version: '1.0.0', blocksDir: 'src/stageblock', profile: 'web', installedBlocks: ['stage', 'lens'] }, null, 2) + '\n',
        'utf8',
      );
      await fs.unlink(path.join(projectDir, 'public', 'basis', 'basis_transcoder.wasm'));

      // Before fix: doctor reports warnings/issues
      const before = await runDoctor({ dir: projectDir });
      assert.notEqual(before.status, 'OK');
      assert.equal(before.checks.find((c) => c.id === 'vite-dedupe')?.status, 'warn');

      // Run API runDoctor({ dir, fix: true })
      const after = await runDoctor({ dir: projectDir, fix: true });
      assert.equal(after.status, 'OK');
      assert.equal(after.cliVersion, '3.2.0');
      assert.ok(after.checks.every((c) => c.status === 'pass'));
      assert.equal(await fs.readFile(stageBlockPath, 'utf8'), originalStage);
      const patchedVite = await fs.readFile(path.join(projectDir, 'vite.config.js'), 'utf8');
      assert.ok(/dedupe\s*:\s*\[[^\]]*['"]three['"]/.test(patchedVite));
      const updatedCfg = JSON.parse(
        await fs.readFile(path.join(projectDir, 'stageblock.json'), 'utf8'),
      ) as { version: string };
      assert.equal(updatedCfg.version, '3.2.0');
      await fs.access(path.join(projectDir, 'public', 'basis', 'basis_transcoder.wasm'));

      // Also verify CLI `stageblock doctor --fix --json` works cleanly
      await fs.writeFile(stageBlockPath, '// drifted again\n', 'utf8');
      const { stdout: cliFixOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--fix',
        '--json',
      ]);
      const cliFixRes = JSON.parse(cliFixOut) as DoctorResult;
      assert.equal(cliFixRes.status, 'OK');
      assert.equal(await fs.readFile(stageBlockPath, 'utf8'), originalStage);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
