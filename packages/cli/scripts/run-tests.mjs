import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const testDir = path.resolve(__dirname, '../dist/test');

if (!fs.existsSync(testDir)) {
  console.error(`[run-tests] Compiled test directory not found: ${testDir}`);
  process.exit(1);
}

const files = fs
  .readdirSync(testDir, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isFile() &&
      entry.name.endsWith('.test.js') &&
      !entry.name.endsWith('.live.test.js'),
  )
  .map((entry) => path.join(testDir, entry.name))
  .sort((a, b) => a.localeCompare(b));

if (files.length === 0) {
  console.error(`[run-tests] No compiled *.test.js files found in ${testDir}`);
  process.exit(1);
}

const child = spawn(process.execPath, ['--test', ...files], {
  stdio: 'inherit',
});

child.on('error', (err) => {
  console.error(`[run-tests] Failed to launch node --test: ${err.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
