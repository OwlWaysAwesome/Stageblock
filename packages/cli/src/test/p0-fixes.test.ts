import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import ts from 'typescript';
import * as THREE from 'three';
import { createSurfaceIndex } from '@stageblock/layout';

import { exportProject } from '../exportScene.js';
import { runFixScene } from '../fixScene.js';
import { composePerceptualCompare, computePerceptualDiffMetrics } from '../perceptualDiff.js';
import { addBlocks, BLOCK_DEPENDENCIES } from '../scaffold.js';
import { runVerifyScene } from '../verifyScene.js';

type ModNs = Record<string, any>;

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const REGISTRY_DIR = path.join(REPO_ROOT, 'registry', 'blocks');

async function linkThreeModule(dir: string): Promise<void> {
  const candidates = [
    path.join(REPO_ROOT, 'packages', 'cli', 'node_modules', 'three'),
    path.join(REPO_ROOT, 'node_modules', 'three'),
    path.join(REPO_ROOT, 'packages', 'layout', 'node_modules', 'three'),
  ];
  let threeDir = '';
  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'package.json'));
      threeDir = candidate;
      break;
    } catch {
      // try next
    }
  }
  if (!threeDir) throw new Error(`Could not locate three package in: ${candidates.join(', ')}`);
  await fs.mkdir(path.join(dir, 'node_modules'), { recursive: true });
  await fs.symlink(threeDir, path.join(dir, 'node_modules', 'three'), 'dir');
}

async function transpileAllBlocks(outDir: string): Promise<void> {
  await fs.mkdir(outDir, { recursive: true });
  const files = (await fs.readdir(REGISTRY_DIR)).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
  for (const file of files) {
    const src = await fs.readFile(path.join(REGISTRY_DIR, file), 'utf8');
    const out = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const rewritten = out.outputText.replace(
      /(from\s+['"])(\.\/[^'"]+)(['"])/g,
      (_m, p1: string, rel: string, p3: string) =>
        `${p1}${rel.endsWith('.mjs') ? rel : `${rel}.mjs`}${p3}`,
    );
    await fs.writeFile(path.join(outDir, file.replace(/\.ts$/, '.mjs')), rewritten, 'utf8');
  }
}

describe('P0 Critical Bug Fixes Regression Suite', () => {
  let tmpDir: string;
  let blocksDir: string;
  let materialsMod: ModNs;
  let decalsMod: ModNs;
  let weatherMod: ModNs;
  let controllerMod: ModNs;
  let interactMod: ModNs;
  let physicsMod: ModNs;
  let archMod: ModNs;
  let sceneMod: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-p0-'));
    await linkThreeModule(tmpDir);
    blocksDir = path.join(tmpDir, 'blocks');
    await transpileAllBlocks(blocksDir);
    const load = (name: string) => import(pathToFileURL(path.join(blocksDir, `${name}.mjs`)).href);
    [materialsMod, decalsMod, weatherMod, controllerMod, interactMod, physicsMod, archMod, sceneMod] =
      await Promise.all([
        load('materials'),
        load('decals'),
        load('weather'),
        load('controller'),
        load('interact'),
        load('physics'),
        load('architecture'),
        load('scene'),
      ]);
  });

  after(async () => {
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('P0-1: exportHtmlFormat preserves $&/$$ in minified bundles, escapes </style>, matches href-first <link>, and honors --spec', async () => {
    const projDir = path.join(tmpDir, 'html-proj');
    const distDir = path.join(projDir, 'dist');
    const assetsDir = path.join(distDir, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });

    const minifiedJs = 'const $=window;const be=($&&hM[$])||$&&za($,je)||"$$ok";console.log(be);';
    const cssText = 'body{color:#fff;}/* </style> trap */';
    await fs.writeFile(path.join(assetsDir, 'app.js'), minifiedJs, 'utf8');
    await fs.writeFile(path.join(assetsDir, 'app.css'), cssText, 'utf8');
    await fs.writeFile(
      path.join(distDir, 'index.html'),
      '<!doctype html><html><head><link href="/assets/app.css" rel="stylesheet" /></head><body><script type="module" crossorigin src="/assets/app.js"></script></body></html>',
      'utf8',
    );
    await fs.writeFile(
      path.join(projDir, 'custom.stageblock.json'),
      JSON.stringify({ version: '3.0', entities: [{ name: 'marker_box', kind: 'box', position: [0, 0.5, 0] }] }),
      'utf8',
    );

    const outHtml = path.join(tmpDir, 'standalone.html');
    await exportProject({ format: 'html', projectDir: projDir, outPath: outHtml });
    const html = await fs.readFile(outHtml, 'utf8');
    assert.ok(html.includes(minifiedJs), 'Minified JS containing $& and $$ must not be corrupted by replace()');
    assert.equal((html.match(/<\/script>/gi) ?? []).length, 1, 'Must contain exactly one closing </script> tag');
    assert.ok(html.includes('<style>') && html.includes('<\\/style> trap'), 'Must inline href-first stylesheet and escape </style>');

    // Explicit --spec takes priority even when dist/index.html exists
    const outSpecHtml = path.join(tmpDir, 'spec-standalone.html');
    await exportProject({ format: 'html', projectDir: projDir, sceneSpecPath: 'custom.stageblock.json', outPath: outSpecHtml });
    const specHtml = await fs.readFile(outSpecHtml, 'utf8');
    assert.ok(specHtml.includes('marker_box'), 'Explicit --spec must be honored over dist/index.html');
  });

  it('P0-2: fixOfflineSpec reads e.params, skips placement & area-light, respects base-anchored kinds & localized supports', async () => {
    const specPath = path.join(tmpDir, 'offline-fix.stageblock.json');
    const spec = {
      version: '3.0',
      stage: { exposure: 1.0 },
      entities: [
        { name: 'plinth', kind: 'box', role: 'support', position: [10, 1.0, 0], params: { width: 2, height: 2, depth: 2 } },
        // Grounded 10m box at y=5 (min.y = 0) — previously smashed to y=0.5!
        { name: 'tall_tower', kind: 'box', position: [0, 5, 0], params: { width: 2, height: 10, depth: 2 } },
        // Grounded base-anchored wall at y=0 (min.y = 0)
        { name: 'north_wall', kind: 'wall', position: [0, 0, -5], params: { width: 6, height: 3.2, thickness: 0.25 } },
        // Floating base-anchored column at y=1.5 -> should drop to y=0
        { name: 'floating_col', kind: 'column', position: [-4, 1.5, 0], params: { height: 4, radius: 0.3 } },
        // Overhead area-light -> must NOT be dropped to floor
        { name: 'key_light', kind: 'area-light', position: [0, 5, 2], params: { width: 2, height: 1 } },
        // Declarative placement entity -> must be skipped
        { name: 'placed_prop', kind: 'box', position: [3, 4, 0], placement: { on: 'terrain' } },
      ],
    };
    await fs.writeFile(specPath, JSON.stringify(spec, null, 2), 'utf8');

    const res = await runFixScene({ specPath, write: true });
    assert.equal(res.status, 'OK');
    assert.equal(res.before?.floatingCount, 1);
    assert.equal(res.after?.floatingCount, 0);
    assert.deepEqual(res.patch.entities?.floating_col?.position, [-4, 0, 0]);
    assert.equal(res.patch.entities?.tall_tower, undefined, 'Grounded 10m tall_tower must not be moved');
    assert.equal(res.patch.entities?.north_wall, undefined, 'Base-anchored wall at y=0 must not be moved');
    assert.equal(res.patch.entities?.key_light, undefined, 'area-light must not be grounded');
    assert.equal(res.patch.entities?.placed_prop, undefined, 'Entity with placement.on must be skipped');
  });

  it('P0-3: weather.ts normalizes 24h -> [0..1] sky time, dirty-tracks sky updates, passes windSpeed & particle setWind', () => {
    const scene = new THREE.Scene();
    const mockStage = { scene, renderer: { toneMappingExposure: 1.0 } };
    let setTimeCalls = 0;
    let setCloudsCalls = 0;
    let lastSkyTime = -1;
    let lastCloudOpts: Record<string, unknown> | undefined;
    let lastWindVec: THREE.Vector3 | undefined;

    const sunLight = new THREE.DirectionalLight('#ffffff', 3.0);
    const skyMock = {
      sunLight,
      setTime: (t: number) => {
        setTimeCalls++;
        lastSkyTime = t;
        sunLight.intensity = t > 0.9 ? 0.3 : 3.5;
      },
      setClouds: (o: Record<string, unknown>) => {
        setCloudsCalls++;
        lastCloudOpts = o;
      },
    };

    const dir = weatherMod.createWeatherDirector(mockStage, {
      initial: 'clear',
      timeOfDay: 14.5,
      sky: skyMock,
      sunLight,
      rainParticles: {
        mesh: new THREE.Group(),
        setOpacity: () => {},
        setWind: (v: THREE.Vector3) => {
          lastWindVec = v.clone();
        },
      },
    });

    assert.ok(lastSkyTime > 0.4 && lastSkyTime < 0.6, `14.5h must map to afternoon [0.4..0.6], got ${lastSkyTime}`);
    const cloudSnapshot = lastCloudOpts as Record<string, unknown> | undefined;
    assert.ok(typeof cloudSnapshot?.windSpeed === 'number', 'sky.setClouds must receive windSpeed, not speed');
    assert.ok(lastWindVec !== undefined, 'ParticleSystemHandle.setWind must be called');

    // Static updates must NOT re-invoke sky.setTime / sky.setClouds (avoids 2 HDR bakes per frame!)
    const beforeTimeCalls = setTimeCalls;
    const beforeCloudCalls = setCloudsCalls;
    for (let i = 0; i < 10; i++) dir.update(0.016);
    assert.equal(setTimeCalls, beforeTimeCalls, 'Static frames must not re-bake sky via setTime');
    assert.equal(setCloudsCalls, beforeCloudCalls, 'Static frames must not re-bake clouds via setClouds');

    // Midnight wrap: 23.0 -> 1.0 transitions forward through 0.0, not backward through noon!
    dir.setTimeOfDay(23.0, 0);
    dir.setTimeOfDay(1.0, 2.0);
    for (let i = 0; i < 10; i++) dir.update(0.1); // halfway (1.0s) -> should be 0.0 (midnight), not 12.0 (noon)!
    const midHour = dir.getState().timeOfDay;
    assert.ok(midHour < 0.5 || midHour > 23.5, `Midnight wrap halfway must be ~0h, got ${midHour}`);
    dir.dispose();
  });

  it('P0-4: controller.ts integrates real @stageblock/layout SurfaceIndex, preserves jump on high-Hz, and blocks DoubleSide back faces', () => {
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 4),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    // Wall at z=0 with front normal +Z; player approaches from z=-2 moving +Z (hitting back face!)
    wall.position.set(0, 2, 0);
    const worldGroup = new THREE.Group();
    worldGroup.add(floor, wall);
    worldGroup.updateMatrixWorld(true);

    const surfaceIndex = createSurfaceIndex(worldGroup as unknown as Parameters<typeof createSurfaceIndex>[0]);
    const ctrl = controllerMod.createWalkController({
      camera: cam,
      position: [0, 0, -2],
      yaw: Math.PI, // facing +Z toward wall back face
      surfaceIndex,
    });

    // Must NOT throw TypeError on real SurfaceIndex
    const s0 = ctrl.update(1 / 60);
    assert.equal(s0.grounded, true);

    // High-Hz jump (300Hz, dt=1/300): jump must lift off ground and NOT be canceled on frame 1
    ctrl.setVirtualInput({ jump: true });
    const sJump = ctrl.update(1 / 300);
    assert.equal(sJump.grounded, false, 'Jump must not be immediately canceled at 300Hz');
    assert.ok(sJump.velocity.y > 4.0 && sJump.position.y > 0, 'Player must ascend on jump frame 1');

    // Walk straight into the back face of the DoubleSide wall at z=0 from z=-1
    ctrl.teleport([0, 0, -1], Math.PI, 0);
    ctrl.setVirtualInput({ forward: 1, jump: false });
    for (let i = 0; i < 40; i++) ctrl.update(1 / 60);
    const sWall = ctrl.getState();
    assert.ok(sWall.position.z < 0, `Player must not be pulled through DoubleSide wall back face (z=${sWall.position.z})`);
    ctrl.dispose();
  });

  it('P0-5: materials.ts subsurface:true does not crash and procedural PBR & decals encode true sRGB bytes', () => {
    // 10 previously-crashing non-SSS recipes must succeed with subsurface: true and sparkle: true
    for (const recipe of ['weathered-concrete', 'painted-steel', 'hard-candy', 'aged-timber']) {
      const mat = materialsMod.createMaterialRecipe(recipe, { subsurface: true, sparkle: true });
      assert.ok(mat.isMeshPhysicalMaterial);
      mat.dispose();
    }

    // Procedural PBR albedo for #808080 (sRGB 128) must write ~128, NOT linear ~55!
    const pbr = materialsMod.createProceduralPbrMaps({
      pattern: 'fbm',
      size: 16,
      colorA: '#808080',
      colorB: '#808080',
    });
    const albedoData = pbr.map.image.data as Uint8Array;
    assert.ok(
      albedoData[0] >= 124 && albedoData[0] <= 132,
      `Expected sRGB ~128 for #808080 in SRGBColorSpace DataTexture, got ${albedoData[0]}`,
    );
    pbr.dispose();

    // Decal texture for #808080 must also write ~128, NOT linear ~55!
    const decTex = decalsMod.createDecalTexture({
      kind: 'poster',
      size: 32,
      color: '#808080',
      accentColor: '#808080',
    });
    const decData = decTex.image.data as Uint8Array;
    const centerIdx = (16 * 32 + 16) * 4;
    assert.ok(
      decData[centerIdx] >= 124 && decData[centerIdx] <= 132,
      `Expected sRGB ~128 in decal texture, got ${decData[centerIdx]}`,
    );
    decTex.dispose();
  });

  it('P0-6: BLOCK_DEPENDENCIES covers all relative imports across all 34 blocks and addBlocks(["index"]) installs all siblings', async () => {
    const files = (await fs.readdir(REGISTRY_DIR)).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
    for (const file of files) {
      const name = file.replace(/\.ts$/, '');
      if (name === 'index') continue;
      const src = await fs.readFile(path.join(REGISTRY_DIR, file), 'utf8');
      const imports = [...src.matchAll(/(?:from|export\s+\*\s+from)\s+['"]\.\/([^'"]+)['"]/g)].map((m) =>
        m[1].replace(/\.(?:ts|js)$/, ''),
      );
      const declared = new Set<string>(BLOCK_DEPENDENCIES[name] ?? []);
      // Compute transitive closure of declared deps
      const closure = new Set<string>();
      const visit = (n: string) => {
        if (closure.has(n)) return;
        closure.add(n);
        for (const d of BLOCK_DEPENDENCIES[n] ?? []) visit(d);
      };
      for (const d of declared) visit(d);
      for (const imp of imports) {
        assert.ok(closure.has(imp), `Block "${name}" imports "./${imp}" which is missing from BLOCK_DEPENDENCIES`);
      }
    }

    const idxProj = path.join(tmpDir, 'index-add-proj');
    await fs.mkdir(idxProj, { recursive: true });
    await fs.writeFile(path.join(idxProj, 'package.json'), JSON.stringify({ name: 'idx-test' }), 'utf8');
    const res = await addBlocks({ blocks: ['index'], dir: idxProj });
    assert.equal(res.added.length, 34, 'addBlocks(["index"]) must pull in all 34 Stage Kit blocks');
  });

  it('P0-7: perceptualDiff scores identical 16:9 (1280x720) images at ~100/100 in both metrics and compare', async () => {
    const w = 1280;
    const h = 720;
    const raw = Buffer.allocUnsafe(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3;
        const inBox = x > 380 && x < 900 && y > 180 && y < 560;
        raw[o] = inBox ? 210 : Math.round((x / w) * 120);
        raw[o + 1] = inBox ? 160 : Math.round((y / h) * 180);
        raw[o + 2] = inBox ? 90 : 140;
      }
    }
    const imgPath = path.join(tmpDir, 'scene-16x9.png');
    await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toFile(imgPath);

    const m = await computePerceptualDiffMetrics(imgPath, imgPath);
    assert.ok(m.ssim >= 0.999, `16:9 identical SSIM must be >= 0.999, got ${m.ssim}`);
    assert.ok(m.edgeIoU >= 0.999, `16:9 identical edgeIoU must be >= 0.999, got ${m.edgeIoU}`);
    assert.ok(m.overallScore >= 99, `16:9 identical overallScore must be >= 99, got ${m.overallScore}`);

    const cmp = await composePerceptualCompare(imgPath, imgPath, path.join(tmpDir, 'cmp-16x9.png'));
    assert.ok(cmp.metrics.ssim >= 0.999, `16:9 compare SSIM must be >= 0.999, got ${cmp.metrics.ssim}`);
    assert.ok(cmp.metrics.overallScore >= 99, `16:9 compare overallScore must be >= 99, got ${cmp.metrics.overallScore}`);
  });

  it('P0-8: verifyScene rejects --candidate without --golden and rejects malformed --size', async () => {
    const img = path.join(tmpDir, 'cand.png');
    await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 50, b: 60 } } })
      .png()
      .toFile(img);

    await assert.rejects(
      runVerifyScene({ candidateImage: img, outDir: path.join(tmpDir, 'v-out-1') }),
      /requires --golden/,
    );
    await assert.rejects(
      runVerifyScene({ url: 'http://127.0.0.1:1', size: 'not-a-size', outDir: path.join(tmpDir, 'v-out-2') }),
      /Invalid --size/,
    );
  });

  it('P0-9: architecture.ts curved CSG does not shear corners, columns have zero air gaps, and walls fix glass/baseboard/arch', () => {
    // Curved CSG: Box(2,2,2) - Sphere(0.9, 16, 12) must preserve full [-1, +1] box corners
    const carved = archMod.csgBoolean(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.SphereGeometry(0.9, 16, 12),
      'subtract',
    );
    carved.computeBoundingBox();
    assert.ok(carved.boundingBox!.min.y <= -0.999, `Box bottom must remain at -1.0, got ${carved.boundingBox!.min.y}`);
    assert.ok(carved.boundingBox!.max.y >= 0.999, `Box top must remain at +1.0, got ${carved.boundingBox!.max.y}`);
    carved.dispose();

    // Minimal and modern columns must have zero floating air gaps between plinth, shaft, and abacus
    for (const capitalStyle of ['minimal', 'modern', 'doric'] as const) {
      const col = archMod.createColumn({ height: 4, radius: 0.3, capitalStyle });
      col.group.updateMatrixWorld(true);
      const plinth = col.group.getObjectByName('column_plinth')!;
      const shaft = col.group.getObjectByName('column_shaft')!;
      const abacus = col.group.getObjectByName('column_abacus')!;
      const bPlinth = new THREE.Box3().setFromObject(plinth);
      const bShaft = new THREE.Box3().setFromObject(shaft);
      const bAbacus = new THREE.Box3().setFromObject(abacus);
      if (capitalStyle === 'minimal') {
        assert.ok(Math.abs(bShaft.min.y - bPlinth.max.y) < 1e-4, 'Minimal column plinth-to-shaft must have zero gap');
      }
      if (capitalStyle !== 'doric') {
        assert.ok(Math.abs(bAbacus.min.y - bShaft.max.y) < 1e-4, `${capitalStyle} column shaft-to-abacus must have zero gap`);
      }
      col.dispose();
    }

    // Wall: DoubleSide glass + segmented baseboard around door opening
    const wall = archMod.createWallWithOpenings({
      width: 6,
      height: 3.2,
      baseboard: true,
      openings: [
        { kind: 'door', x: 0, width: 1.2, height: 2.2 },
        { kind: 'window', x: 2.0, width: 1.0, height: 1.2 },
        { kind: 'arch', x: -2.0, width: 1.4, height: 1.0 },
      ],
    });
    const glass = wall.group.getObjectByName('parametric_wall_op1_glass') as THREE.Mesh;
    assert.equal((glass.material as THREE.MeshStandardMaterial).side, THREE.DoubleSide);
    const bb0 = wall.group.getObjectByName('parametric_wall_baseboard_0');
    const bb1 = wall.group.getObjectByName('parametric_wall_baseboard_1');
    assert.ok(bb0 && bb1, 'Baseboard must split into segments around doorway instead of blocking it');
    wall.dispose();
  });

  it('P0-10: interact.ts preserves toggleEmissive across hover/mouseout, uses actorPosition for key prompts, and occludes behind walls', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    cam.position.set(0, 1.5, 8);
    cam.lookAt(0, 1.5, 0);
    cam.updateMatrixWorld(true);

    const lampMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#112233', emissiveIntensity: 0 });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), lampMat);
    lamp.name = 'lamp';
    lamp.position.set(0, 1.5, 0);
    scene.add(lamp);
    scene.updateMatrixWorld(true);

    const domListeners = new Map<string, (...args: any[]) => void>();
    const winListeners = new Map<string, (...args: any[]) => void>();
    const prevWin = (globalThis as any).window;
    (globalThis as any).window = {
      addEventListener: (k: string, fn: any) => winListeners.set(k, fn),
      removeEventListener: (k: string) => winListeners.delete(k),
    };
    const fakeDom = {
      style: { cursor: '' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
      addEventListener: (k: string, fn: any) => domListeners.set(k, fn),
      removeEventListener: (k: string) => domListeners.delete(k),
    } as unknown as HTMLElement;

    try {
      const sys = interactMod.createInteractionSystem({
        scene,
        camera: cam,
        domElement: fakeDom,
        triggers: [
          {
            id: 'lamp_click',
            targetName: 'lamp',
            trigger: 'click',
            actions: [{ type: 'toggleEmissive', onColor: '#ffaa00', onIntensity: 2.5, offIntensity: 0 }],
          },
          {
            id: 'lamp_key',
            targetName: 'lamp',
            trigger: 'key',
            key: 'KeyE',
            radius: 2.0,
            actions: [{ type: 'custom', eventName: 'used_key' }],
          },
        ],
      });

      // Hover lamp (center of viewport), click it, then move mouse away to empty corner
      domListeners.get('pointermove')?.({ clientX: 50, clientY: 50 });
      domListeners.get('pointerdown')?.({ button: 0, clientX: 50, clientY: 50 });
      domListeners.get('click')?.({ clientX: 50, clientY: 50 });
      domListeners.get('pointermove')?.({ clientX: 2, clientY: 2 });

      assert.equal(lampMat.emissiveIntensity, 2.5, 'Toggled-on lamp must stay ON after mouseout');
      assert.equal(lampMat.emissive.getHexString(), 'ffaa00');

      // Toggle off -> restores original #112233, NOT hover tint #386898!
      sys.fire('lamp_click');
      assert.equal(lampMat.emissiveIntensity, 0);
      assert.equal(lampMat.emissive.getHexString(), '112233');

      // Third-person actor is near lamp (z=1) while camera is far (z=8): pressing KeyE must work!
      let keyFired = 0;
      sys.on('used_key', () => keyFired++);
      sys.update(0.016, new THREE.Vector3(0, 1.5, 1.0));
      winListeners.get('keydown')?.({ code: 'KeyE', repeat: false });
      winListeners.get('keydown')?.({ code: 'KeyE', repeat: true }); // repeat ignored!
      assert.equal(keyFired, 1, 'KeyE must use actorPosition and ignore key repeat');

      // Solid wall between camera (z=8) and lamp (z=0) must occlude click
      const wall = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 0.2), new THREE.MeshBasicMaterial());
      wall.position.set(0, 1.5, 4);
      scene.add(wall);
      scene.updateMatrixWorld(true);
      domListeners.get('pointerdown')?.({ button: 0, clientX: 50, clientY: 50 });
      domListeners.get('click')?.({ clientX: 50, clientY: 50 });
      assert.equal(lampMat.emissiveIntensity, 0, 'Solid wall must occlude click raycast to lamp behind it');
      sys.dispose();
    } finally {
      (globalThis as any).window = prevWin;
    }
  });

  it('P0-11: physics.ts pushes deep sphere out nearest face, syncs parented meshes in world space, and occludes raycastImpulse behind walls', () => {
    const world = physicsMod.createPhysicsWorld({ gravity: [0, 0, 0], floorY: null });

    // Sphere center deep inside a vertical wall at x=0 (thickness 2, spanning [-1, 1]): placed at x=-0.8
    world.addStaticBox([-1, -5, -5], [1, 5, 5], 'wall');
    const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.5), new THREE.MeshBasicMaterial());
    ballMesh.position.set(-0.8, 0, 0);
    const ball = world.addBody(ballMesh, { shape: 'sphere', radius: 0.5, mass: 1, velocity: [5, 0, 0] });
    world.step(1 / 60);
    assert.ok(ball.position.x < -0.8, `Deep sphere must push out nearest -X face, got x=${ball.position.x}`);
    assert.ok(Math.abs(ball.position.y) < 0.05, `Deep sphere must NOT be launched upward, got y=${ball.position.y}`);

    // raycastImpulse fired from x=-5 (+X) toward dynamic box at x=+5 behind the static wall at x=0 must be occluded!
    world.removeBody(ball);
    const targetMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    targetMesh.position.set(5, 0, 0);
    const targetBody = world.addBody(targetMesh, { shape: 'box', mass: 1 });
    const blockedHit = world.raycastImpulse([-5, 0, 0], [1, 0, 0], 10, 50);
    assert.equal(blockedHit, null, 'raycastImpulse must be blocked by static wall');
    assert.equal(targetBody.velocity.x, 0);

    // Parented mesh inside translated parent group
    const parentGroup = new THREE.Group();
    parentGroup.position.set(10, 5, 0);
    const childMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    childMesh.position.set(0, 2, 0); // world y = 7
    parentGroup.add(childMesh);
    parentGroup.updateMatrixWorld(true);
    const childBody = world.addBody(childMesh, { shape: 'box', mass: 1 });
    assert.ok(Math.abs(childBody.position.x - 10) < 1e-4 && Math.abs(childBody.position.y - 7) < 1e-4);
    childBody.setPosition([12, 8, 0]);
    assert.ok(Math.abs(childMesh.position.x - 2) < 1e-4 && Math.abs(childMesh.position.y - 3) < 1e-4);
    world.dispose();
  });

  it('P0-12: scene.ts supports WebGPU gradient IBL, aims area-light from true position, rolls back on errors, and sorts placements topologically', async () => {
    // 1. WebGPU stage gets real equirectangular gradient sky texture instead of flat stub
    const fakeWebGpuStage = {
      backend: 'webgpu',
      renderer: { isWebGPURenderer: true, toneMappingExposure: 1.0, info: { render: {}, memory: {} }, shadowMap: {}, setSize() {}, setPixelRatio() {}, render() {}, dispose() {} },
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1000),
      stats: { fps: 60, avgFps: 60, minFps: 60, frameTimeMs: 16, gpuMs: 0, drawCalls: 0, triangles: 0, passes: 1, geometries: 0, textures: 0, dpr: 1, qualityTier: 'balanced', width: 1280, height: 720 },
      onTick: () => () => {},
      start() {},
      pause() {},
      dispose() {},
    };

    const built = await sceneMod.buildSceneFromSpec(
      {
        version: 1,
        sky: { time: 0.35 },
        entities: [
          // Topological order test: box_on_plinth appears BEFORE plinth in entities array!
          { name: 'box_on_plinth', kind: 'box', params: { size: [1, 1, 1] }, placement: { on: 'plinth' } },
          { name: 'plinth', kind: 'box', params: { size: [4, 2, 4] }, placement: { groundY: 3 } },
          // Area light at [0, 6, 4] looking at [0, 0, 0]
          { name: 'studio_key', kind: 'area-light', position: [0, 6, 4], params: { lookAt: [0, 0, 0], width: 2, height: 1 } },
          // Declarative architecture wall with door + baseboard
          { name: 'arch_wall', kind: 'wall', params: { width: 6, height: 3, baseboard: true, openings: [{ kind: 'door', x: 0, width: 1.2, height: 2.1 }] } },
        ],
      },
      { stage: fakeWebGpuStage },
    );

    assert.ok(built.stage.scene.environment instanceof THREE.DataTexture, 'WebGPU stage must receive equirectangular gradient IBL');
    const plinthBox = new THREE.Box3().setFromObject(built.entities.get('plinth')!);
    const topBox = new THREE.Box3().setFromObject(built.entities.get('box_on_plinth')!);
    assert.ok(Math.abs(plinthBox.min.y - 3) < 1e-3, `plinth min.y should be 3, got ${plinthBox.min.y}`);
    assert.ok(Math.abs(topBox.min.y - 5) < 1e-3, `box_on_plinth min.y should be 5 (on top of moved plinth), got ${topBox.min.y}`);

    // Area light aimed properly from [0,6,4] toward [0,0,0] AND panel castShadow preserved as false
    const keyGrp = built.entities.get('studio_key')!;
    const keyPanel = keyGrp.getObjectByName('studio_key_panel') as THREE.Mesh;
    assert.equal(keyPanel.castShadow, false, 'area-light emissive panel must keep castShadow=false');
    assert.ok(Math.abs(keyGrp.rotation.x) > 0.2, 'area-light must tilt downward from [0,6,4] toward [0,0,0]');

    // Declarative wall delegates to architecture.ts (includes segmented baseboards & door jambs)
    const archWall = built.entities.get('arch_wall')!;
    assert.ok(archWall.getObjectByName('arch_wall_op0_jamb_l'), 'Declarative wall must include architecture.ts door jambs');
    built.dispose();

    // 2. Rollback on build error disposes stage cleanly
    let stageDisposed = false;
    await assert.rejects(
      sceneMod.buildSceneFromSpec(
        {
          version: 1,
          entities: [{ name: 'bad_model', kind: 'model' }], // missing manifestUrl -> throws!
        },
        {
          createStageFn: async () => ({
            ...fakeWebGpuStage,
            scene: new THREE.Scene(),
            dispose() {
              stageDisposed = true;
            },
          }),
        },
      ),
      /requires manifestUrl/,
    );
    assert.equal(stageDisposed, true, 'Failed buildSceneFromSpec must dispose created stage without leaking WebGL context');
  });
});
