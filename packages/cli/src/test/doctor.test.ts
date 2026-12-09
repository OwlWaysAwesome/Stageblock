import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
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
});
