import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PKG_ROOT = path.resolve(__dirname, '..');
const MONOREPO_ROOT = path.resolve(CLI_PKG_ROOT, '..', '..');

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyBlocks() {
  const srcDir = path.join(MONOREPO_ROOT, 'registry', 'blocks');
  const destDir = path.join(CLI_PKG_ROOT, 'registry', 'blocks');

  if (!(await exists(srcDir))) {
    if (await exists(destDir)) return;
    throw new Error(`Cannot locate registry/blocks at ${srcDir} or ${destDir}`);
  }

  await fs.rm(destDir, { recursive: true, force: true });
  await fs.mkdir(destDir, { recursive: true });

  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.ts')) continue;
    if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts')) continue;
    await fs.copyFile(path.join(srcDir, entry.name), path.join(destDir, entry.name));
    count += 1;
  }
  console.log(`[stageblock/prepack] Copied ${count} Stage Kit blocks -> registry/blocks/`);
}

async function copySkill() {
  const srcSkill = path.join(MONOREPO_ROOT, 'skills', 'stageblock', 'SKILL.md');
  const destSkill = path.join(CLI_PKG_ROOT, 'skills', 'stageblock', 'SKILL.md');

  if (!(await exists(srcSkill))) {
    if (await exists(destSkill)) return;
    throw new Error(`Cannot locate SKILL.md at ${srcSkill} or ${destSkill}`);
  }

  await fs.mkdir(path.dirname(destSkill), { recursive: true });
  await fs.copyFile(srcSkill, destSkill);
  console.log('[stageblock/prepack] Copied SKILL.md -> skills/stageblock/SKILL.md');
}

async function copyLicense() {
  const srcLicense = path.join(MONOREPO_ROOT, 'LICENSE');
  const destLicense = path.join(CLI_PKG_ROOT, 'LICENSE');

  if (!(await exists(srcLicense))) {
    if (await exists(destLicense)) return;
    throw new Error(`Cannot locate root LICENSE at ${srcLicense} or ${destLicense}`);
  }

  await fs.copyFile(srcLicense, destLicense);
  console.log('[stageblock/prepack] Copied LICENSE -> packages/cli/LICENSE');
}

async function copyThirdPartyNotices() {
  const srcNotices = path.join(MONOREPO_ROOT, 'THIRD_PARTY_NOTICES.md');
  const destNotices = path.join(CLI_PKG_ROOT, 'THIRD_PARTY_NOTICES.md');

  if (!(await exists(srcNotices))) {
    if (await exists(destNotices)) return;
    throw new Error(`Cannot locate root THIRD_PARTY_NOTICES.md at ${srcNotices} or ${destNotices}`);
  }

  await fs.copyFile(srcNotices, destNotices);
  console.log('[stageblock/prepack] Copied THIRD_PARTY_NOTICES.md -> packages/cli/THIRD_PARTY_NOTICES.md');
}

async function copyBasisTranscoder() {
  const searchDirs = [
    path.join(CLI_PKG_ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis'),
    path.join(MONOREPO_ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis'),
    path.join(
      MONOREPO_ROOT,
      'packages',
      'layout',
      'node_modules',
      'three',
      'examples',
      'jsm',
      'libs',
      'basis',
    ),
    path.join(
      MONOREPO_ROOT,
      'starter',
      'node_modules',
      'three',
      'examples',
      'jsm',
      'libs',
      'basis',
    ),
  ];
  const destDir = path.join(CLI_PKG_ROOT, 'vendor', 'basis');
  const requiredFiles = ['basis_transcoder.js', 'basis_transcoder.wasm'];

  let srcDir = null;
  for (const candidate of searchDirs) {
    const hasAll = (
      await Promise.all(requiredFiles.map((f) => exists(path.join(candidate, f))))
    ).every(Boolean);
    if (hasAll) {
      srcDir = candidate;
      break;
    }
  }

  if (!srcDir) {
    const hasExisting = (
      await Promise.all(requiredFiles.map((f) => exists(path.join(destDir, f))))
    ).every(Boolean);
    if (hasExisting) {
      return;
    }
    console.warn(
      '[stageblock/prepack] Warning: Three.js Basis transcoder files (basis_transcoder.js, basis_transcoder.wasm) not found; skipping vendor/basis/ copy.',
    );
    return;
  }

  await fs.mkdir(destDir, { recursive: true });
  for (const file of requiredFiles) {
    await fs.copyFile(path.join(srcDir, file), path.join(destDir, file));
  }
  console.log('[stageblock/prepack] Copied Basis transcoder -> vendor/basis/');
}

async function ensureCliExecutable() {
  const binPath = path.join(CLI_PKG_ROOT, 'dist', 'index.js');
  if (!(await exists(binPath))) {
    throw new Error(`Missing built CLI entrypoint: ${binPath}`);
  }
  const content = await fs.readFile(binPath, 'utf8');
  if (!content.startsWith('#!/usr/bin/env node\n')) {
    await fs.writeFile(binPath, `#!/usr/bin/env node\n${content}`, 'utf8');
  }
  await fs.chmod(binPath, 0o755);
}

async function main() {
  await copyBlocks();
  await copySkill();
  await copyLicense();
  await copyThirdPartyNotices();
  await copyBasisTranscoder();
  await ensureCliExecutable();
}

main().catch((err) => {
  console.error('[stageblock/prepack] Failed:', err);
  process.exitCode = 1;
});
