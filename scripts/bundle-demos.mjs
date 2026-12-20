import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(path.join(ROOT_DIR, 'packages', 'cli', 'package.json'));
const sharp = require('sharp');

const SCENES = ['01-pavilion', '02-atrium', '03-highland', '04-alley', '05-gallery'];
const TRACKS = [
  { id: 'baseline', srcRoot: path.join(ROOT_DIR, 'gauntlet', 'baseline') },
  { id: 'stagecraft-v2', srcRoot: path.join(ROOT_DIR, 'gauntlet', 'stagecraft-v2') },
];

const DEMOS_OUT_ROOT = path.join(ROOT_DIR, 'apps', 'showcase', 'public', 'demos');
const STILLS_SRC_ROOT = path.join(ROOT_DIR, 'gauntlet', 'showdown_v2_screenshots');
const STILLS_OUT_ROOT = path.join(ROOT_DIR, 'apps', 'showcase', 'public', 'stills');

const ASSET_PATH_PATTERN = /(['"`])\/assets(?=\/|\1)/g;

async function rewriteNestedAssets(dir) {
  let rewrittenFiles = 0;
  let totalReplacements = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await rewriteNestedAssets(fullPath);
      rewrittenFiles += sub.rewrittenFiles;
      totalReplacements += sub.totalReplacements;
      continue;
    }
    if (!/\.(js|mjs|html|css)$/i.test(entry.name)) continue;
    const raw = await fs.readFile(fullPath, 'utf8');
    let fileReplacements = 0;
    let updated = raw.replace(ASSET_PATH_PATTERN, (_match, quote) => {
      fileReplacements += 1;
      return `${quote}./assets`;
    });
    if (entry.name === 'index.html' && !/rel=["']icon["']/i.test(updated) && updated.includes('<head>')) {
      updated = updated.replace('<head>', '<head>\n    <link rel="icon" href="data:," />');
      fileReplacements += 1;
    }
    if (fileReplacements > 0) {
      await fs.writeFile(fullPath, updated, 'utf8');
      rewrittenFiles += 1;
      totalReplacements += fileReplacements;
    }
  }
  return { rewrittenFiles, totalReplacements };
}

async function prepareFrozenLayoutAndViteConfig(tmpDir) {
  execFileSync(
    'sh',
    ['-c', 'git archive v0.2.0-showdown packages/layout | tar -x -C "$1"', '_', tmpDir],
    { cwd: ROOT_DIR, stdio: 'pipe' },
  );

  const frozenLayoutDir = path.join(tmpDir, 'packages', 'layout');
  const rootLayoutNodeModules = path.join(ROOT_DIR, 'packages', 'layout', 'node_modules');
  await fs.symlink(rootLayoutNodeModules, path.join(frozenLayoutDir, 'node_modules'), 'dir');

  const tscBin = path.join(rootLayoutNodeModules, '.bin', 'tsc');
  execFileSync(tscBin, ['-p', 'tsconfig.json'], {
    cwd: frozenLayoutDir,
    stdio: 'pipe',
  });

  const frozenLayoutEntry = path.join(frozenLayoutDir, 'dist', 'index.js');
  const viteConfigPath = path.join(tmpDir, 'vite.stagecraft-v2.config.mjs');
  const viteConfigSource = `export default {
  base: './',
  resolve: {
    dedupe: ['three'],
    alias: {
      '@stagecraft/layout': ${JSON.stringify(frozenLayoutEntry)},
    },
  },
};
`;
  await fs.writeFile(viteConfigPath, viteConfigSource, 'utf8');
  return viteConfigPath;
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function bundleDemos() {
  await fs.rm(DEMOS_OUT_ROOT, { recursive: true, force: true });
  await fs.mkdir(DEMOS_OUT_ROOT, { recursive: true });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-frozen-layout-'));
  try {
    const stagecraftV2ViteConfig = await prepareFrozenLayoutAndViteConfig(tmpDir);
    console.log('[bundle-demos] Compiled frozen v0.2.0-showdown @stagecraft/layout in temp workspace.');

    for (const track of TRACKS) {
      for (const scene of SCENES) {
        const sceneDir = path.join(track.srcRoot, scene);
        const viteBin = path.join(sceneDir, 'node_modules', '.bin', 'vite');
        const outDir = path.join(DEMOS_OUT_ROOT, track.id, scene);

        console.log(`[bundle-demos] Building ${track.id}/${scene} ...`);
        if (track.id === 'stagecraft-v2') {
          execFileSync(viteBin, ['build', '--config', stagecraftV2ViteConfig], {
            cwd: sceneDir,
            stdio: 'pipe',
          });
        } else {
          execFileSync(viteBin, ['build', '--base=./'], {
            cwd: sceneDir,
            stdio: 'pipe',
          });
        }

        await fs.mkdir(path.dirname(outDir), { recursive: true });
        await fs.cp(path.join(sceneDir, 'dist'), outDir, { recursive: true });

        const { rewrittenFiles, totalReplacements } = await rewriteNestedAssets(outDir);
        console.log(
          `[bundle-demos]   Copied -> ${path.relative(ROOT_DIR, outDir)} (rewrote ${totalReplacements} ref(s) across ${rewrittenFiles} file(s))`,
        );
      }
    }

    // Also build the v0.9 Living World starter scene into demos/v09-living-world/
    const starterDir = path.join(ROOT_DIR, 'starter');
    const starterViteBin = path.join(starterDir, 'node_modules', '.bin', 'vite');
    const starterOutDir = path.join(DEMOS_OUT_ROOT, 'v09-living-world');
    console.log('[bundle-demos] Building v09-living-world (starter) ...');
    execFileSync(starterViteBin, ['build', '--base=./'], {
      cwd: starterDir,
      stdio: 'pipe',
    });
    await fs.mkdir(starterOutDir, { recursive: true });
    await fs.cp(path.join(starterDir, 'dist'), starterOutDir, { recursive: true });
    const v09Rewrite = await rewriteNestedAssets(starterOutDir);
    console.log(
      `[bundle-demos]   Copied -> ${path.relative(ROOT_DIR, starterOutDir)} (rewrote ${v09Rewrite.totalReplacements} ref(s) across ${v09Rewrite.rewrittenFiles} file(s))`,
    );

    // Also build the v1.0 Geospatial + WebGPU/TSL showcase into demos/v10-geo-showcase/
    const geoDir = path.join(ROOT_DIR, 'examples', 'geo-showcase');
    const geoViteBin = path.join(geoDir, 'node_modules', '.bin', 'vite');
    const geoOutDir = path.join(DEMOS_OUT_ROOT, 'v10-geo-showcase');
    console.log('[bundle-demos] Building v10-geo-showcase (examples/geo-showcase) ...');
    if (await exists(geoViteBin)) {
      execFileSync(geoViteBin, ['build', '--base=./'], {
        cwd: geoDir,
        stdio: 'pipe',
      });
    } else {
      const starterThreeDir = path.join(starterDir, 'node_modules', 'three');
      const geoViteConfigPath = path.join(tmpDir, 'vite.geo-showcase.config.mjs');
      await fs.writeFile(
        geoViteConfigPath,
        `export default {
  base: './',
  resolve: {
    dedupe: ['three'],
    alias: {
      three: ${JSON.stringify(starterThreeDir)},
    },
  },
};
`,
        'utf8',
      );
      execFileSync(starterViteBin, ['build', '--config', geoViteConfigPath], {
        cwd: geoDir,
        stdio: 'pipe',
      });
    }
    await fs.mkdir(geoOutDir, { recursive: true });
    await fs.cp(path.join(geoDir, 'dist'), geoOutDir, { recursive: true });
    const v10Rewrite = await rewriteNestedAssets(geoOutDir);
    console.log(
      `[bundle-demos]   Copied -> ${path.relative(ROOT_DIR, geoOutDir)} (rewrote ${v10Rewrite.totalReplacements} ref(s) across ${v10Rewrite.rewrittenFiles} file(s))`,
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function convertStills() {
  await fs.rm(STILLS_OUT_ROOT, { recursive: true, force: true });
  await fs.mkdir(STILLS_OUT_ROOT, { recursive: true });

  const targets = [];
  for (const scene of SCENES) {
    targets.push(`base_${scene}_hero.png`);
    targets.push(`sc2_${scene}_hero.png`);
    targets.push(`sc2_${scene}_sheet.png`);
  }

  for (const file of targets) {
    const srcPath = path.join(STILLS_SRC_ROOT, file);
    const outName = file.replace(/\.png$/i, '.webp');
    const outPath = path.join(STILLS_OUT_ROOT, outName);
    await sharp(srcPath).webp({ quality: 90 }).toFile(outPath);
    const stat = await fs.stat(outPath);
    console.log(
      `[bundle-demos] Still ${file} -> ${path.relative(ROOT_DIR, outPath)} (${(stat.size / 1024).toFixed(1)} KB)`,
    );
  }
}

async function main() {
  await bundleDemos();
  await convertStills();
  console.log('[bundle-demos] Done: 10 showdown demos + v09-living-world + v10-geo-showcase + 15 WebP stills ready.');
}

main().catch((err) => {
  console.error('[bundle-demos] Failed:', err);
  process.exitCode = 1;
});
