import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LAYOUT_PKG_ROOT = path.resolve(__dirname, '..');
const MONOREPO_ROOT = path.resolve(LAYOUT_PKG_ROOT, '..', '..');

async function main() {
  const srcLicense = path.join(MONOREPO_ROOT, 'LICENSE');
  const destLicense = path.join(LAYOUT_PKG_ROOT, 'LICENSE');
  try {
    await fs.access(srcLicense);
    await fs.copyFile(srcLicense, destLicense);
    console.log('[layout/prepack] Copied LICENSE -> packages/layout/LICENSE');
  } catch {
    try {
      await fs.access(destLicense);
    } catch {
      throw new Error(`Cannot locate root LICENSE at ${srcLicense} or ${destLicense}`);
    }
  }
}

main().catch((err) => {
  console.error('[layout/prepack] Failed:', err);
  process.exitCode = 1;
});
