import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import * as THREE from 'three';

import { exportProject } from '../exportScene.js';
import { runFixScene } from '../fixScene.js';
import { handleMcpRequest } from '../mcp.js';
import { compileWorldBlueprint, runPlanWorld } from '../planWorld.js';
import { startPreviewServer } from '../preview.js';
import { createProject } from '../scaffold.js';
import { installExternalBlocks } from '../sync.js';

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

async function transpileBlocks(blockNames: string[], outDir: string): Promise<void> {
  await fs.mkdir(outDir, { recursive: true });
  for (const name of blockNames) {
    const src = await fs.readFile(path.join(REGISTRY_DIR, `${name}.ts`), 'utf8');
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
    await fs.writeFile(path.join(outDir, `${name}.mjs`), rewritten, 'utf8');
  }
}

describe('Stageblock 7-Pillar Expansion Suite', () => {
  let tmpDir: string;
  let archMod: ModNs;
  let decalsMod: ModNs;
  let controllerMod: ModNs;
  let interactMod: ModNs;
  let studioMod: ModNs;
  let autofixMod: ModNs;
  let probesMod: ModNs;
  let worldMod: ModNs;
  let webgpuMod: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-pillars-'));
    await linkThreeModule(tmpDir);
    const blocksDir = path.join(tmpDir, 'blocks');
    await transpileBlocks(
      [
        'shaderHook',
        'stage',
        'architecture',
        'decals',
        'controller',
        'interact',
        'studio',
        'autofix',
        'probes',
        'world',
        'webgpu',
      ],
      blocksDir,
    );

    const load = (name: string) => import(pathToFileURL(path.join(blocksDir, `${name}.mjs`)).href);
    [
      archMod,
      decalsMod,
      controllerMod,
      interactMod,
      studioMod,
      autofixMod,
      probesMod,
      worldMod,
      webgpuMod,
    ] = await Promise.all([
      load('architecture'),
      load('decals'),
      load('controller'),
      load('interact'),
      load('studio'),
      load('autofix'),
      load('probes'),
      load('world'),
      load('webgpu'),
    ]);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('Pillar 1: architecture.ts generates walls with openings, arches, stairs, columns, roofs, pipes, beveled boxes, and pure-TS CSG booleans', () => {
    const beveled = archMod.createBeveledBox({ width: 2, height: 1, depth: 1.5, bevel: 0.08 });
    assert.ok(beveled.geometry.getAttribute('position').count > 24);
    assert.ok(beveled.geometry.getAttribute('uv').count > 24);
    beveled.geometry.dispose();
    (beveled.material as THREE.Material).dispose();

    const wall = archMod.createWallWithOpenings({
      width: 8,
      height: 3.4,
      thickness: 0.28,
      baseboard: true,
      cornice: true,
      openings: [
        { kind: 'door', x: -2, width: 1.1, height: 2.2 },
        { kind: 'window', x: 1.8, y: 1.0, width: 1.6, height: 1.3, mullionsX: 2, mullionsY: 1 },
      ],
    });
    assert.ok(wall.group.children.length >= 6);
    wall.dispose();

    const arch = archMod.createArchway({ span: 2.6, height: 3.8, style: 'pointed' });
    assert.ok(arch.group.children.length >= 4);
    arch.dispose();

    const spiral = archMod.createStaircase({ style: 'spiral', height: 3.2, steps: 14, handrails: 'both' });
    assert.ok(spiral.group.children.length >= 14);
    spiral.dispose();

    const lStairs = archMod.createStaircase({ style: 'l-shaped', height: 2.8, steps: 12, openRisers: true });
    assert.ok(lStairs.group.children.length >= 3);
    lStairs.dispose();

    const col = archMod.createColumn({ height: 4.5, radius: 0.35, flutes: 12, capitalStyle: 'doric' });
    assert.ok(col.group.children.length >= 4);
    col.dispose();

    const hipRoof = archMod.createRoof({ style: 'hip', width: 6, depth: 8, height: 2.2 });
    assert.equal(hipRoof.group.children.length, 1);
    hipRoof.dispose();

    const pipe = archMod.createPipeOrCable({
      points: [
        [0, 3, 0],
        [6, 3, 0],
      ],
      sag: 0.6,
      flanges: true,
    });
    assert.ok(pipe.group.children.length >= 3);
    pipe.dispose();

    // Pure-TS CSG subtraction: carve a recess out of a solid cube
    const boxA = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    const boxB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 3));
    boxB.position.set(0, 0.2, 0);
    const subGeo = archMod.csgBoolean(boxA, boxB, 'subtract', { recomputeBoxUvScale: 0.5 });
    assert.ok(subGeo.getAttribute('position').count > 36, 'CSG subtract must produce carved interior faces');
    assert.ok(subGeo.getAttribute('uv').count === subGeo.getAttribute('position').count);
    subGeo.dispose();
    boxA.geometry.dispose();
    boxB.geometry.dispose();
  });

  it('Pillar 1: decals.ts synthesizes all 8 procedural decal patterns and projects managed decals with eviction', () => {
    const patterns = [
      'grime',
      'crack',
      'puddle_stain',
      'scorch',
      'road_stripe',
      'moss_patch',
      'poster',
      'grate',
    ];
    for (const kind of patterns) {
      const tex = decalsMod.createDecalTexture({ kind, size: 32, seed: 42 });
      assert.equal(tex.image.width, 32);
      assert.equal(tex.image.data.length, 32 * 32 * 4);
      let nonZeroAlpha = 0;
      for (let i = 3; i < tex.image.data.length; i += 4) {
        if (tex.image.data[i] > 10) nonZeroAlpha++;
      }
      assert.ok(nonZeroAlpha > 0, `Decal pattern "${kind}" must have non-zero alpha pixels`);
      tex.dispose();
    }

    const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 0.4), new THREE.MeshStandardMaterial());
    wallMesh.updateMatrixWorld(true);
    const mgr = decalsMod.createDecalManager({ maxDecals: 2 });
    mgr.project(wallMesh, { position: [0, 0, 0.2], normal: [0, 0, 1], size: [1, 1, 0.4], pattern: 'poster' });
    mgr.project(wallMesh, { position: [1, 0, 0.2], normal: [0, 0, 1], size: [1, 1, 0.4], pattern: 'crack' });
    const rayHit = mgr.projectFromRay([0, 0, 3], [0, 0, -1], wallMesh, { pattern: 'grime', size: [0.8, 0.8, 0.4] });
    assert.ok(rayHit, 'projectFromRay should hit wallMesh');
    assert.equal(mgr.count, 2, 'DecalManager must evict oldest decal when maxDecals is exceeded');
    mgr.dispose();
    wallMesh.geometry.dispose();
    (wallMesh.material as THREE.Material).dispose();
  });

  it('Pillar 2: controller.ts walks, climbs steps, slides against walls, jumps, and walks to targets', () => {
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(30, 0.4, 30));
    floor.position.set(0, -0.2, 0);
    const blockerWall = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 0.4));
    blockerWall.position.set(0, 2, -2.5);
    floor.updateMatrixWorld(true);
    blockerWall.updateMatrixWorld(true);

    const ctrl = controllerMod.createWalkController({
      camera: cam,
      position: [0, 0.05, 0],
      colliders: [floor, blockerWall],
      walkSpeed: 4,
    });

    // Walk forward into wall: should stop/slide before passing through z = -2.5
    ctrl.setVirtualInput({ forward: 1 });
    for (let i = 0; i < 60; i++) ctrl.update(1 / 60);
    const afterWall = ctrl.getState();
    assert.equal(afterWall.grounded, true);
    assert.ok(afterWall.position.z > -2.35, `Controller should collide with wall, got z=${afterWall.position.z}`);

    // Click-to-walk back to +3 Z
    ctrl.setVirtualInput({ forward: 0 });
    ctrl.walkTo([0, 0, 3]);
    for (let i = 0; i < 90; i++) ctrl.update(1 / 60);
    assert.ok(ctrl.getState().position.z > 2.5, 'walkTo should move player toward target');

    ctrl.setMode('fly');
    ctrl.setVirtualInput({ up: 1 });
    ctrl.update(0.1);
    assert.ok(ctrl.getState().position.y > 0.1);
    ctrl.dispose();
  });

  it('Pillar 2: interact.ts executes proximity, transform animation, emissive toggle, and custom events', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    cam.position.set(0, 1.6, 10);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1, 2.2, 0.1), new THREE.MeshStandardMaterial());
    door.name = 'lab_door';
    door.position.set(0, 1.1, 0);
    scene.add(door);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.2), new THREE.MeshStandardMaterial());
    lamp.name = 'status_lamp';
    scene.add(lamp);

    const events: string[] = [];
    const sys = interactMod.createInteractionSystem({
      scene,
      camera: cam,
      triggers: [
        {
          id: 'open_door',
          targetName: 'lab_door',
          trigger: 'proximity',
          radius: 3.0,
          label: 'Auto Door',
          actions: [
            { type: 'toggleTransform', positionDelta: [1.2, 0, 0], duration: 0.2 },
            { type: 'toggleEmissive', targetName: 'status_lamp', onColor: '#00ff88', onIntensity: 2.5 },
            { type: 'custom', eventName: 'door_opened' },
          ],
        },
      ],
    });

    sys.on('door_opened', (ev: ModNs) => events.push(String(ev.id)));
    // Walk within proximity radius
    cam.position.set(0, 1.6, 1.5);
    for (let i = 0; i < 20; i++) sys.update(0.02);

    assert.equal(events.length, 1);
    assert.ok(door.position.x > 1.1, `Door should animate open to x~1.2, got ${door.position.x}`);
    assert.equal((lamp.material as THREE.MeshStandardMaterial).emissiveIntensity, 2.5);
    sys.dispose();
  });

  it('Pillar 3: studio.ts selects entities, grounds onto surface, captures camera bookmarks, and emits minimal ScenePatch', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 200);
    camera.position.set(4, 3, 6);
    camera.lookAt(0, 1, 0);

    const floor = new THREE.Mesh(new THREE.BoxGeometry(20, 0.2, 20));
    floor.name = 'studio_floor';
    floor.position.set(0, -0.1, 0);
    scene.add(floor);

    const crate = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    crate.name = 'floating_crate';
    crate.position.set(0, 2.5, 0);
    scene.add(crate);

    const mockStage = {
      scene,
      camera,
      renderer: { toneMappingExposure: 1.0 },
    };

    const studio = studioMod.attachDirectorStudio(mockStage, { open: false });
    studio.select('floating_crate');
    assert.equal(studio.selected, crate);
    studio.setGizmoMode('rotate');
    assert.equal(studio.gizmoMode, 'rotate');

    const didGround = studio.groundSelected(0);
    assert.equal(didGround, true);
    assert.ok(Math.abs(crate.position.y - 0.5) < 1e-3, `Expected crate grounded at y=0.5, got ${crate.position.y}`);

    const shot = studio.captureShot('hero_edit');
    assert.equal(shot.name, 'hero_edit');

    const patch = studio.getPatch();
    assert.ok(patch.entities?.floating_crate?.position);
    assert.ok(patch.cameras?.hero_edit);
    studio.dispose();
  });

  it('Pillar 4: autofix.ts and CLI fixScene self-heal floating entities, sibling overlaps, static instancing, and exposure', async () => {
    const scene = new THREE.Scene();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(30, 0.2, 30));
    floor.name = 'ground';
    floor.position.set(0, -0.1, 0);
    floor.userData.stageblock = { role: 'terrain' };
    scene.add(floor);

    const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    a.name = 'prop_a';
    a.position.set(0, 2.0, 0); // floating by 1.5m
    scene.add(a);

    const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    b.name = 'prop_b';
    b.position.set(0.3, 0.5, 0); // overlapping prop_a once prop_a lands
    scene.add(b);

    // 4 identical static posts for instancing optimization
    const sharedGeo = new THREE.CylinderGeometry(0.1, 0.1, 1.2, 8);
    const sharedMat = new THREE.MeshStandardMaterial();
    for (let i = 0; i < 4; i++) {
      const post = new THREE.Mesh(sharedGeo, sharedMat);
      post.name = `post_${i}`;
      post.position.set(5 + i * 2, 0.6, 5);
      scene.add(post);
    }

    const fakeRenderer = { toneMappingExposure: 1.4 };
    const report = autofixMod.autoFixScene(scene, {
      optimizeInstancing: true,
      minInstanceGroupSize: 3,
      exposureHistogram: { p5: 0.2, p50: 0.6, p95: 0.98, clippedWhitePct: 9.5, crushedBlackPct: 0 },
      renderer: fakeRenderer,
    });

    assert.ok(report.grounded.some((g: ModNs) => g.name === 'prop_a'));
    assert.ok(report.separated.length >= 1, 'Expected overlapping siblings to be separated');
    assert.equal(report.instancing.groupsCreated, 1);
    assert.equal(report.instancing.drawCallsSaved, 3);
    assert.ok(report.exposureAdjustment && fakeRenderer.toneMappingExposure < 1.2);

    // Offline CLI fixScene on declarative scene.stageblock.json
    const specPath = path.join(tmpDir, 'broken.stageblock.json');
    await fs.writeFile(
      specPath,
      JSON.stringify({
        stage: { exposure: 2.9 },
        entities: [
          { name: 'floor', kind: 'box', role: 'terrain', position: [0, -0.5, 0], size: [20, 1, 20] },
          { name: 'box_float', kind: 'box', position: [0, 3.0, 0], size: [1, 1, 1] },
          { name: 'box_overlap', kind: 'box', position: [0.2, 0.5, 0], size: [1, 1, 1] },
        ],
      }),
      'utf8',
    );
    const cliFix = await runFixScene({ specPath, write: true });
    assert.equal(cliFix.status, 'OK');
    assert.ok(cliFix.actions.some((act) => act.kind === 'ground' && act.target === 'box_float'));
    assert.ok(cliFix.actions.some((act) => act.kind === 'separate'));
    assert.ok(cliFix.actions.some((act) => act.kind === 'exposure'));

    // MCP auto_fix_scene round-trip
    const mcpFixRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: { name: 'auto_fix_scene', arguments: { specPath } },
    });
    assert.ok(mcpFixRes && 'result' in mcpFixRes);
  });

  it('Pillar 5: World DNA blueprint planner compiles tailored vibe-agnostic blueprints and auto-writes during createProject --world', async () => {
    const cyberBp = compileWorldBlueprint('rainy Tokyo neon alley at midnight with walkable doors');
    assert.equal(cyberBp.worldDna.environment, 'urban');
    assert.equal(cyberBp.worldDna.wetness, 'rainy');
    assert.equal(cyberBp.worldDna.interactive, true);
    assert.ok(cyberBp.recommendedBlocks.includes('architecture'));
    assert.ok(cyberBp.recommendedBlocks.includes('controller'));
    assert.ok(cyberBp.visualPipeline.enable.includes('rain-puddles-weathering'));
    assert.ok(cyberBp.visualPipeline.enable.includes('volumetric-height-fog'));

    const studioBp = compileWorldBlueprint('minimalist white studio watch showcase');
    assert.equal(studioBp.worldDna.environment, 'studio');
    assert.ok(studioBp.visualPipeline.disable.includes('volumetric-fog'));
    assert.ok(studioBp.visualPipeline.disable.includes('foliage'));

    const projDir = path.join(tmpDir, 'desert-world');
    const created = await createProject({
      dir: projDir,
      world: 'alien crimson salt desert with monoliths',
      installSkill: false,
    });
    assert.ok(created.blueprintPath, 'createProject --world must auto-generate .stageblock/blueprint.json');
    const savedBp = JSON.parse(await fs.readFile(created.blueprintPath!, 'utf8'));
    assert.equal(savedBp.subject, 'alien crimson salt desert with monoliths');

    const mcpPlanRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 102,
      method: 'tools/call',
      params: { name: 'plan_world', arguments: { world: 'underwater coral temple', write: false } },
    });
    assert.ok(mcpPlanRes && 'result' in mcpPlanRes);
    const planned = await runPlanWorld({ world: 'cozy wooden cabin interior', write: false });
    assert.equal(planned.blueprint.worldDna.environment, 'indoor');
    assert.ok(planned.blueprint.visualPipeline.enable.includes('irradiance-probe-gi'));
  });

  it('Pillar 6: probes.ts irradiance grid, world.ts Auto-LOD + chunk culler, and webgpu.ts TSL v3.1 helpers work cleanly', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    cam.position.set(0, 2, 0);
    const warmWall = new THREE.Mesh(
      new THREE.BoxGeometry(10, 4, 0.2),
      new THREE.MeshStandardMaterial({ color: '#d48242' }),
    );
    warmWall.position.set(0, 2, -4);
    scene.add(warmWall);

    const gi = probesMod.createIrradianceProbeGrid(scene, cam, {
      min: [-4, 0.5, -3],
      max: [4, 3.5, 3],
      resolution: [2, 2, 2],
    });
    assert.equal(gi.probeCount, 8);
    assert.ok(gi.lightProbe.sh.coefficients[0].length() > 0, 'Baked SH3 L0 irradiance must be non-zero');
    gi.update([0, 2, -2]);
    gi.dispose();

    // Auto-LOD simplification
    const highSphere = new THREE.Mesh(new THREE.SphereGeometry(2, 32, 24), new THREE.MeshStandardMaterial());
    const lodHandle = worldMod.createAutoLod(highSphere);
    assert.equal(lodHandle.triangleCounts.length, 3);
    assert.ok(
      lodHandle.triangleCounts[2] < lodHandle.triangleCounts[0],
      `Expected distant LOD triangles (${lodHandle.triangleCounts[2]}) < full (${lodHandle.triangleCounts[0]})`,
    );
    lodHandle.dispose();

    // Spatial InstancedChunkCuller
    const matrices: THREE.Matrix4[] = [];
    for (let x = -60; x <= 60; x += 20) {
      for (let z = -60; z <= 60; z += 20) {
        matrices.push(new THREE.Matrix4().makeTranslation(x, 0, z));
      }
    }
    const culler = worldMod.createInstancedChunkCuller({
      geometry: new THREE.BoxGeometry(1, 1, 1),
      material: new THREE.MeshStandardMaterial(),
      matrices,
      chunkSize: 32,
      maxDistance: 50,
    });
    assert.ok(culler.chunkCount > 1);
    cam.position.set(0, 2, 0);
    cam.lookAt(0, 0, -20);
    cam.updateMatrixWorld();
    const visible = culler.update(cam);
    assert.ok(visible < culler.chunkCount, 'Frustum/distance culler must cull off-camera or distant chunks');
    culler.dispose();

    // WebGPU TSL v3.1 helpers
    const fogCfg = webgpuMod.createTslVolumetricHeightFogConfig({ density: 0.9, anisotropy: 0.99 });
    assert.equal(fogCfg.density, 0.25);
    assert.equal(fogCfg.anisotropy, 0.92);
    const gpuPlan = webgpuMod.createWebGpuComputeParticlePlan({ requestedCount: 100000, backend: 'webgpu' });
    const glPlan = webgpuMod.createWebGpuComputeParticlePlan({ requestedCount: 100000, backend: 'webgl2' });
    assert.equal(gpuPlan.count, 100000);
    assert.equal(glPlan.count, 12000);
  });

  it('Pillar 7: HTML & React exports, zero-config preview server (+ studio patch POST), and community block install work end-to-end', async () => {
    const expDir = path.join(tmpDir, 'export-proj');
    await fs.mkdir(expDir, { recursive: true });
    const specFile = path.join(expDir, 'scene.stageblock.json');
    await fs.writeFile(
      specFile,
      JSON.stringify({
        entities: [{ name: 'hero', kind: 'box', position: [0, 0.5, 0], size: [1, 1, 1] }],
      }),
      'utf8',
    );

    const htmlRes = await exportProject({ projectDir: expDir, format: 'html' });
    assert.equal(htmlRes.format, 'html');
    const htmlContent = await fs.readFile(htmlRes.outPath, 'utf8');
    assert.ok(htmlContent.includes('stageblock-scene-spec'));

    const reactRes = await exportProject({ projectDir: expDir, format: 'react' });
    assert.equal(reactRes.format, 'react');
    const reactContent = await fs.readFile(reactRes.outPath, 'utf8');
    assert.ok(reactContent.includes('export const StageblockScene'));

    // Zero-config preview server + Director Studio POST /__stageblock/patch
    const preview = await startPreviewServer({ target: specFile, port: 0 });
    try {
      const htmlResp = await fetch(preview.url);
      assert.equal(htmlResp.status, 200);
      const htmlText = await htmlResp.text();
      assert.ok(htmlText.includes('Stageblock Instant Preview'));

      const patchResp = await fetch(`${preview.url}__stageblock/patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: { exposure: 1.15 } }),
      });
      assert.equal(patchResp.status, 200);
      const savedPatch = JSON.parse(
        await fs.readFile(path.join(expDir, '.stageblock', 'studio.patch.json'), 'utf8'),
      );
      assert.equal(savedPatch.stage.exposure, 1.15);
    } finally {
      await preview.close();
    }

    // Community block installation (--from local dir)
    const commReg = path.join(tmpDir, 'community-blocks');
    await fs.mkdir(commReg, { recursive: true });
    await fs.writeFile(path.join(commReg, 'neon-rain.ts'), 'export const NEON_RAIN = true;\n', 'utf8');
    const installRes = await installExternalBlocks({
      dir: expDir,
      blocks: ['neon-rain'],
      from: commReg,
    });
    assert.equal(installRes.installed.length, 1);
    const copied = await fs.readFile(installRes.installed[0].destPath, 'utf8');
    assert.ok(copied.includes('NEON_RAIN'));
  });
});
