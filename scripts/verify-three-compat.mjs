#!/usr/bin/env node
/**
 * Verifies TypeScript compilation and key runtime contracts for all Stage Kit blocks
 * and @stageblock/layout against both pinned Three.js (0.174.0) and three@latest.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

async function packLayoutTarball(destDir) {
  const { stdout } = await execFileAsync('npm', ['pack', '--pack-destination', destDir], {
    cwd: path.join(ROOT, 'packages', 'layout'),
    maxBuffer: 10 * 1024 * 1024,
  });
  const tgzName = stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.endsWith('.tgz'))
    .pop();
  if (!tgzName) {
    throw new Error(`npm pack failed to produce tarball: ${stdout}`);
  }
  return path.join(destDir, tgzName);
}

async function verifyTarget(label, threeSpec, typesSpec, layoutTgzPath) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `stageblock-three-${label}-`));
  try {
    const srcDir = path.join(tmpDir, 'src');
    const blocksDir = path.join(srcDir, 'stageblock');
    await fs.mkdir(blocksDir, { recursive: true });

    const regSrc = path.join(ROOT, 'registry', 'blocks');
    const files = await fs.readdir(regSrc);
    for (const f of files) {
      if (f.endsWith('.ts') && !f.endsWith('.test.ts')) {
        await fs.copyFile(path.join(regSrc, f), path.join(blocksDir, f));
      }
    }

    const pkg = {
      name: `stageblock-compat-${label}`,
      private: true,
      type: 'module',
      dependencies: {
        three: threeSpec,
        '@stageblock/layout': `file:${layoutTgzPath}`,
      },
      devDependencies: {
        '@types/three': typesSpec,
        typescript: '^5.8.2',
      },
    };
    await fs.writeFile(path.join(tmpDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');

    const tsconfig = {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      },
      include: ['src/**/*.ts'],
    };
    await fs.writeFile(path.join(tmpDir, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2) + '\n', 'utf8');

    await fs.writeFile(
      path.join(srcDir, 'entry.ts'),
      `import * as THREE from 'three';
import * as StageKit from './stageblock/index';
import * as Layout from '@stageblock/layout';

export function typecheckTouch() {
  const obj = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  Layout.setStageblockMeta(obj, { role: 'prop', boundsShape: 'cylinder', excludeFromGtao: true });
  return { StageKit, Layout, obj };
}
`,
      'utf8',
    );

    await execFileAsync('npm', ['install', '--no-audit', '--no-fund'], {
      cwd: tmpDir,
      maxBuffer: 10 * 1024 * 1024,
    });

    const threePkg = JSON.parse(
      await fs.readFile(path.join(tmpDir, 'node_modules', 'three', 'package.json'), 'utf8'),
    );
    const resolvedVer = threePkg.version;

    // 1) Strict TypeScript check across all Stage Kit blocks + @stageblock/layout
    const tscBin = path.join(tmpDir, 'node_modules', '.bin', 'tsc');
    await execFileAsync(tscBin, ['--noEmit'], { cwd: tmpDir, maxBuffer: 10 * 1024 * 1024 });

    // 2) Runtime boot check for Three.js addons + @stageblock/layout
    const runtimeScript = `
      import * as THREE from 'three';
      import { Reflector } from 'three/addons/objects/Reflector.js';
      import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
      import { place, setStageblockMeta, getStageblockMeta } from '@stageblock/layout';

      const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
      floor.rotation.x = -Math.PI / 2;
      floor.updateMatrixWorld(true);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
      place(box).on(floor, { x: 1, z: -1, role: 'prop' });
      setStageblockMeta(box, { excludeFromGtao: true });
      if (getStageblockMeta(box)?.excludeFromGtao !== true) {
        throw new Error('excludeFromGtao metadata missing');
      }

      const cam = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 100);
      const refl = new Reflector(new THREE.PlaneGeometry(4, 4), { textureWidth: 128, textureHeight: 128 });
      const vCam = typeof refl.getReflectionCamera === 'function' ? refl.getReflectionCamera(cam) : refl.camera;
      if (!vCam || !vCam.layers) {
        throw new Error('Reflector virtual camera inaccessible');
      }
      if (typeof GTAOPass !== 'function') {
        throw new Error('GTAOPass export missing');
      }
      console.log('RUNTIME_OK');
    `;
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--input-type=module', '-e', runtimeScript],
      { cwd: tmpDir },
    );
    if (!stdout.includes('RUNTIME_OK')) {
      throw new Error(`Unexpected runtime output: ${stdout}`);
    }

    console.log(`[three-compat] PASS (${label}: three@${resolvedVer})`);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const mode = process.argv[2] ?? 'both';
  const packDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-layout-pack-'));
  try {
    const layoutTgz = await packLayoutTarball(packDir);
    if (mode === 'pinned' || mode === 'both') {
      await verifyTarget('pinned', '0.174.0', '0.174.0', layoutTgz);
    }
    if (mode === 'latest' || mode === 'both') {
      await verifyTarget('latest', 'latest', 'latest', layoutTgz);
    }
  } finally {
    await fs.rm(packDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[three-compat] FAILED:', err.stderr || err.stdout || err);
  process.exitCode = 1;
});
