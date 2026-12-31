import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { KHRMaterialsEmissiveStrength } from '@gltf-transform/extensions';
import { scatter } from '@stageblock/layout';

import { getNonNegativeNumberFlag, getNumberFlag, parseArgv } from '../args.js';
import { runDoctor } from '../doctor.js';
import { exportProject } from '../exportScene.js';
import { compileWorldBlueprint } from '../planWorld.js';
import { startPreviewServer } from '../preview.js';
import { addBlocks, initProject } from '../scaffold.js';
import { installExternalBlocks, syncBlocks } from '../sync.js';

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

describe('P1 Bug Fixes Regression Suite', () => {
  let tmpDir: string;
  let blocksDir: string;
  let agentsMod: ModNs;
  let archMod: ModNs;
  let assetsMod: ModNs;
  let autofixMod: ModNs;
  let csmMod: ModNs;
  let interactMod: ModNs;
  let materialsMod: ModNs;
  let sceneMod: ModNs;
  let sequencerMod: ModNs;
  let studioMod: ModNs;
  let webgpuMod: ModNs;
  let worldMod: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-p1-'));
    await linkThreeModule(tmpDir);
    blocksDir = path.join(tmpDir, 'blocks');
    await transpileAllBlocks(blocksDir);
    const load = (name: string) => import(pathToFileURL(path.join(blocksDir, `${name}.mjs`)).href);
    [
      agentsMod,
      archMod,
      assetsMod,
      autofixMod,
      csmMod,
      interactMod,
      materialsMod,
      sceneMod,
      sequencerMod,
      studioMod,
      webgpuMod,
      worldMod,
    ] = await Promise.all([
      load('agents'),
      load('architecture'),
      load('assets'),
      load('autofix'),
      load('csm'),
      load('interact'),
      load('materials'),
      load('scene'),
      load('sequencer'),
      load('studio'),
      load('webgpu'),
      load('world'),
    ]);
  });

  after(async () => {
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('P1-CLI: args parsing treats v3 boolean flags cleanly and rejects empty numeric flags while allowing 0', () => {
    const parsed = parseArgv([
      '--no-starter-meshes',
      '--dry-run',
      '--fix',
      '--add-missing',
      '--reuse-session',
      '--compress',
      'my-world',
      '--seed=0',
      '--empty=',
    ]);
    assert.equal(parsed.flags['no-starter-meshes'], true);
    assert.equal(parsed.flags['dry-run'], true);
    assert.equal(parsed.flags['fix'], true);
    assert.equal(parsed.flags['add-missing'], true);
    assert.equal(parsed.flags['reuse-session'], true);
    assert.equal(parsed.flags['compress'], true);
    assert.deepEqual(parsed.positionals, ['my-world']);
    assert.equal(getNonNegativeNumberFlag(parsed.flags, 'seed'), 0);
    assert.throws(() => getNumberFlag(parsed.flags, 'empty'), /Invalid numeric value/i);
    assert.throws(() => getNonNegativeNumberFlag(parsed.flags, 'empty'), /Invalid numeric value/i);
  });

  it('P1-CLI: planWorld uses word-boundary matching, maps dusk to twilight, cyberpunk to urban/neon, and separates worldExtentMeters', () => {
    const duskPlan = compileWorldBlueprint('a quiet alpine meadow at dusk with grain sacks');
    assert.equal(duskPlan.worldDna.lightingMood, 'twilight');
    assert.notEqual(duskPlan.worldDna.wetness, 'rainy', '"grain" must not false-match "rain"');
    assert.equal('stageRadius' in duskPlan.realWorldDimensionsMeters, false);
    assert.equal('sceneRadius' in duskPlan.realWorldDimensionsMeters, false);
    assert.ok((duskPlan.worldExtentMeters?.sceneRadius ?? 0) > 0);

    const cyberPlan = compileWorldBlueprint('cyberpunk alley with wet pavement');
    assert.equal(cyberPlan.worldDna.environment, 'urban');
    assert.equal(cyberPlan.worldDna.lightingMood, 'neon');
    assert.ok((cyberPlan.worldExtentMeters?.streetWidth ?? 0) > 0);
  });

  it('P1-Layout: scatter handles huge bounds via sparse Map Poisson grid without OOM', () => {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(120000, 120000),
      new THREE.MeshStandardMaterial(),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.updateMatrixWorld(true);
    const tpl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial());
    const res = scatter(
      tpl as any,
      { minX: 0, maxX: 50000, minZ: 0, maxZ: 50000 },
      {
        surface: ground as any,
        minSpacing: 0.5,
        count: 25,
        seed: 123,
      },
    ) as unknown as THREE.InstancedMesh;
    assert.equal(res.count, 25);
    const pts: Array<{ x: number; z: number }> = [];
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    for (let i = 0; i < res.count; i++) {
      res.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      pts.push({ x: p.x, z: p.z });
    }
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z);
        assert.ok(d >= 0.5 - 1e-6, `Expected minSpacing >= 0.5, got ${d}`);
      }
    }
    ground.geometry.dispose();
    tpl.geometry.dispose();
  });

  it('P1-Export: GLB export clamps emissiveFactor to [0,1] with KHR_materials_emissive_strength and React export uses src/StageblockScene.tsx', async () => {
    const projDir = path.join(tmpDir, 'export-proj');
    await fs.mkdir(projDir, { recursive: true });
    const spec = {
      version: 1,
      materials: {
        neon: { color: '#112233', emissive: '#ff8822', emissiveIntensity: 3.5, roughness: 0.2 },
      },
      entities: [
        { name: 'sign', kind: 'box', position: [0, 1, 0], materialRef: 'neon' },
        { name: 'pillar', kind: 'column', position: [2, 0, 0], params: { height: 4, radius: 0.28 } },
      ],
    };
    const specPath = path.join(projDir, 'scene.stageblock.json');
    await fs.writeFile(specPath, JSON.stringify(spec), 'utf8');

    const glbOut = path.join(projDir, 'out.glb');
    await exportProject({ projectDir: projDir, format: 'glb', outPath: glbOut, sceneSpecPath: specPath });
    const io = new NodeIO().registerExtensions([KHRMaterialsEmissiveStrength]);
    const doc = await io.read(glbOut);
    const neonMat = doc.getRoot().listMaterials().find((m) => m.getName() === 'neon');
    assert.ok(neonMat, 'neon material must exist in GLB');
    const ef = neonMat.getEmissiveFactor();
    assert.ok(ef.every((c) => c >= 0 && c <= 1.0001), `emissiveFactor must be <= 1, got ${ef}`);
    const ext = neonMat.getExtension<any>('KHR_materials_emissive_strength');
    assert.ok(ext, 'KHR_materials_emissive_strength should be attached when strength > 1');
    assert.ok(Math.abs(ext.getEmissiveStrength() - 3.5) < 1e-3);

    const reactRes = await exportProject({ projectDir: projDir, format: 'react', sceneSpecPath: specPath });
    assert.ok(reactRes.outPath.endsWith(path.join('src', 'StageblockScene.tsx')));
    const reactCode = await fs.readFile(reactRes.outPath, 'utf8');
    assert.ok(reactCode.includes('patchRef'), 'React wrapper should preserve latest patchRef');
  });

  it('P1-Sync & Doctor: stageblock.json keys survive addBlocks/syncBlocks, empty external install throws, and Vite dedupe strips trailing commas', async () => {
    const projDir = path.join(tmpDir, 'sync-proj');
    await initProject({ dir: projDir, includeStarterMeshes: false });
    const cfgPath = path.join(projDir, 'stageblock.json');
    const cfg0 = JSON.parse(await fs.readFile(cfgPath, 'utf8'));
    cfg0.world = { vibe: 'desert-temple' };
    cfg0.customBlocks = { 'my-custom': { version: '1.0.0' } };
    await fs.writeFile(cfgPath, JSON.stringify(cfg0, null, 2), 'utf8');

    await addBlocks({ dir: projDir, blocks: ['audio'] });
    await syncBlocks({ dir: projDir });
    const cfgAfter = JSON.parse(await fs.readFile(cfgPath, 'utf8'));
    assert.deepEqual(cfgAfter.world, { vibe: 'desert-temple' });
    assert.deepEqual(cfgAfter.customBlocks, { 'my-custom': { version: '1.0.0' } });
    assert.equal(cfgAfter.includeStarterMeshes, false);

    await assert.rejects(
      () => installExternalBlocks({ dir: projDir, blocks: ['   '], from: 'https://example.com' }),
      /No valid block names/i,
    );

    const viteDir = path.join(tmpDir, 'vite-doc');
    await fs.mkdir(viteDir, { recursive: true });
    await fs.writeFile(
      path.join(viteDir, 'package.json'),
      JSON.stringify({ name: 'vite-doc', dependencies: { three: '^0.188.0' } }),
      'utf8',
    );
    await fs.writeFile(
      path.join(viteDir, 'vite.config.ts'),
      `export default { resolve: { dedupe: ['react',] } };\n`,
      'utf8',
    );
    await runDoctor({ dir: viteDir, fix: true });
    const viteContent = await fs.readFile(path.join(viteDir, 'vite.config.ts'), 'utf8');
    assert.ok(!viteContent.includes(', ,'), `Must not emit double comma: ${viteContent}`);
    assert.ok(viteContent.includes("'three'"));
  });

  it('P1-Preview: enforces path boundary, 400 on bad URI, 413 on >2MB patch, and loopback-only CORS', async () => {
    const rootDir = path.join(tmpDir, 'preview-root');
    const siblingDir = path.join(tmpDir, 'preview-root-evil');
    await fs.mkdir(rootDir, { recursive: true });
    await fs.mkdir(siblingDir, { recursive: true });
    await fs.writeFile(path.join(rootDir, 'index.html'), '<h1>ok</h1>', 'utf8');
    await fs.writeFile(path.join(siblingDir, 'secret.txt'), 'TOP_SECRET', 'utf8');

    const srv = await startPreviewServer({ target: rootDir, port: 0 });
    const baseUrl = srv.url.replace(/\/+$/, '');
    try {
      const okRes = await fetch(`${baseUrl}/`);
      assert.equal(okRes.status, 200);

      const travRes = await fetch(`${baseUrl}/../preview-root-evil/secret.txt`);
      assert.notEqual(travRes.status, 200);
      assert.ok(!(await travRes.text()).includes('TOP_SECRET'));

      const badUriRes = await fetch(`${baseUrl}/%E0%A4%A`);
      assert.equal(badUriRes.status, 400);

      const corsRes = await fetch(`${baseUrl}/__stageblock/patch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: '{}',
      });
      assert.equal(corsRes.status, 403);

      const hugeBody = 'x'.repeat(2 * 1024 * 1024 + 64);
      const bigRes = await fetch(`${baseUrl}/__stageblock/patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: hugeBody,
      });
      assert.equal(bigRes.status, 413);
    } finally {
      await srv.close();
    }
  });

  it('P1-Rendering: CSM updates on camera/sun change without rAF, simplify preserves groups, brushed PBR tiles seamlessly, WebGPU wires puddles/exposure/vignette', async () => {
    // 1. CSM update not dropped on explicit camera/sun move while paused
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    camera.position.set(0, 5, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const mockStage: any = {
      scene,
      camera,
      renderer: { shadowMap: { enabled: true } },
      onTick: () => () => {},
    };
    const csm = csmMod.createCascadedShadows(mockStage, {
      cascades: 2,
      lightDirection: new THREE.Vector3(0.4, -0.8, 0.3).normalize(),
    });
    csm.update();
    const posBefore = csm.lights[0].position.clone();
    camera.position.set(35, 10, 40);
    camera.lookAt(35, 0, 30);
    camera.updateMatrixWorld(true);
    csm.update();
    assert.ok(csm.lights[0].position.distanceTo(posBefore) > 5, 'CSM must reposition after camera move');
    csm.dispose();

    // 2. simplifyGeometryVertexCluster preserves multi-material groups
    const box = new THREE.BoxGeometry(2, 2, 2, 2, 2, 2);
    assert.ok(box.groups.length === 6);
    const simp = worldMod.simplifyGeometryVertexCluster(box, 0.5);
    assert.ok(simp.groups.length >= 2, `Expected multi-material groups preserved, got ${simp.groups.length}`);
    box.dispose();
    simp.dispose();

    // 3. Brushed procedural PBR tiles seamlessly across opposite edges
    const brushed = materialsMod.createProceduralPbrMaps({ pattern: 'brushed', size: 64, seed: 7 });
    const data = brushed.map.image.data as Uint8Array;
    let maxRowDiff = 0;
    for (let y = 0; y < 64; y++) {
      const leftIdx = (y * 64 + 0) * 4;
      const rightIdx = (y * 64 + 63) * 4;
      maxRowDiff = Math.max(maxRowDiff, Math.abs(data[leftIdx] - data[rightIdx]));
    }
    assert.ok(maxRowDiff < 40, `Expected smooth brushed X wrap, got max diff ${maxRowDiff}`);
    brushed.dispose();

    // 4. WebGPU puddles feature & unconditional exposure/vignette stages
    const tslMat = await webgpuMod.createTslPbrMaterial({
      color: '#666666',
      puddles: { coverage: 0.5, scale: 0.3, roughness: 0.05, darkening: 0.5 },
    });
    assert.ok(tslMat.features?.includes('puddles'));
    tslMat.dispose();

    const mockRenderer = { render() {}, renderAsync: async () => {} };
    const post = await webgpuMod.createTslPostProcessing(mockRenderer, scene, camera, {});
    assert.ok(post);
    assert.ok(post.stages.includes('exposure'), 'exposure stage should always be wired');
    assert.ok(post.stages.includes('vignette'), 'vignette stage should always be wired');
    post.setExposure(1.4);
    post.setVignette(0.3);
    post.dispose();
  });

  it('P1-Sequencer & Agents: late-start/hitch smoothness, anti-corner-cutting LOS, OOB box, circle overlap, boids scale', () => {
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const ticks: Array<(dt: number, elapsed: number) => void> = [];
    const seq = sequencerMod.createCameraSequencer(
      {
        camera: cam,
        onTick: (fn: (dt: number, elapsed: number) => void) => {
          ticks.push(fn);
          return () => {};
        },
      },
      {
        duration: 5,
        loop: false,
        keyframes: [
          { time: 0, position: [0, 2, 10], target: [0, 0, 0] },
          { time: 8, position: [8, 2, 10], target: [0, 0, 0] },
        ],
      },
    );
    assert.equal(seq.getDuration(), 8, 'duration must expand to max explicit keyframe time');

    // Late start at elapsed=20 with normal dt=0.016 should NOT jump to t=20
    ticks[0](0.016, 20.0);
    assert.ok(seq.getTime() < 0.1, `Late-started cutscene should start near 0, got ${seq.getTime()}`);

    // Live rAF hitch (stage clamps dt to 0.1 while elapsed jumped 0.5) should NOT snap
    ticks[0](0.1, 20.5);
    assert.ok(seq.getTime() < 0.2, `Hitch should advance smoothly by dt, got ${seq.getTime()}`);

    // Deterministic stage.renderFrame(4) passes dt=0 -> MUST jump to t=4
    ticks[0](0, 4.0);
    assert.ok(Math.abs(seq.getTime() - 4.0) < 1e-4, `Expected jump to 4.0, got ${seq.getTime()}`);
    seq.dispose();

    // Agents navgrid
    const nav = agentsMod.createNavigationGrid({ cols: 10, rows: 10, cellSize: 1, origin: [0, 0] });
    // Obstacle completely outside bounds must not clamp onto border cell (0,0)
    nav.markObstacleBox(-50, -50, -40, -40);
    assert.equal(nav.isBlocked(0, 0), false);

    // Small circle overlapping corner of cell (5,5) without hitting center (5.5, 5.5)
    nav.markObstacleCircle(5.05, 5.05, 0.2);
    assert.equal(nav.isBlocked(5, 5), true);

    // Diagonal corner barrier: block (2,1) and (1,2), path from (1,1) to (2,2) must not cut diagonally
    const nav2 = agentsMod.createNavigationGrid({ cols: 6, rows: 6, cellSize: 1, origin: [0, 0] });
    nav2.setBlocked(2, 1, true);
    nav2.setBlocked(1, 2, true);
    const pathPts = nav2.findPath([1.5, 0, 1.5], [2.5, 0, 2.5], { smooth: true });
    assert.ok(pathPts && pathPts.length > 2, 'Smoothed path must detour around diagonal corner block');

    // Boids custom geometry scale
    const customGeo = new THREE.BoxGeometry(1, 1, 1);
    const flock = agentsMod.createBoidsFlock({
      count: 4,
      geometry: customGeo,
      scale: 2.5,
      boundsMin: [0, 0, 0],
      boundsMax: [2, 2, 2],
    });
    const m0 = new THREE.Matrix4();
    flock.mesh.getMatrixAt(0, m0);
    const s = new THREE.Vector3();
    m0.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
    assert.ok(Math.abs(s.x - 2.5) < 1e-4, `Expected boid instance scale 2.5, got ${s.x}`);
    flock.dispose();
    customGeo.dispose();
  });

  it('P1-Studio & Autofix: overhang-safe scaled-parent grounding, UUID patches, exposure direction, mirror instancing skip', () => {
    const scene = new THREE.Scene();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(20, 0.2, 20), new THREE.MeshStandardMaterial());
    floor.name = 'floor';
    floor.position.set(0, -0.1, 0);
    floor.userData.stageblock = { role: 'terrain' };
    scene.add(floor);

    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(20, 0.2, 20), new THREE.MeshStandardMaterial());
    ceiling.name = 'ceiling';
    ceiling.position.set(0, 2.4, 0);
    scene.add(ceiling);

    // Parent scaled by 2x
    const parent = new THREE.Group();
    parent.scale.set(2, 2, 2);
    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial());
    prop.position.set(0, 0.75, 0); // world center y=1.5, world min.y=1.0, max.y=2.0 (under ceiling y=2.3)
    parent.add(prop);
    scene.add(parent);

    let bloomStrengthSet = 0;
    const mockStage: any = {
      scene,
      camera: new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100),
      renderer: { toneMappingExposure: 1.0 },
      bloomPass: {
        enabled: true,
        get strength() { return bloomStrengthSet; },
        set strength(v: number) { bloomStrengthSet = v; },
      },
      gradePass: { setBloom() {}, setOpticalOptions() {} },
    };

    const studio = studioMod.attachDirectorStudio(mockStage, { open: false });
    studio.select(prop);
    assert.equal(studio.groundSelected(0), true);
    scene.updateMatrixWorld(true);
    const propBox = new THREE.Box3().setFromObject(prop);
    assert.ok(Math.abs(propBox.min.y - 0) < 1e-3, `Prop should rest on floor y=0, got min.y=${propBox.min.y}`);

    const res = studioMod.applyStudioPatchToStage(mockStage, {
      stage: { bloomStrength: 0.65 },
      entities: { [prop.uuid]: { visible: false } },
    });
    assert.equal(bloomStrengthSet, 0.65);
    assert.equal(prop.visible, false);
    assert.ok(res.updatedEntities.includes(prop.uuid));
    studio.dispose();

    // Autofix exposure direction at extreme bounds
    const lowClip = autofixMod.calibrateExposureFromHistogram(
      { p5: 0.3, p50: 0.6, p95: 0.99, clippedWhitePct: 12, crushedBlackPct: 0 },
      0.2,
    );
    assert.ok(lowClip && lowClip.recommended < 0.2, `Should lower exposure below 0.2, got ${lowClip?.recommended}`);

    const highDark = autofixMod.calibrateExposureFromHistogram(
      { p5: 0.0, p50: 0.02, p95: 0.2, clippedWhitePct: 0, crushedBlackPct: 40 },
      3.0,
    );
    assert.ok(highDark && highDark.recommended > 3.0, `Should raise exposure above 3.0, got ${highDark?.recommended}`);

    // Autofix instancing skips mirrored negative-scale meshes and dynamic ancestor
    const optScene = new THREE.Scene();
    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    const sharedMat = new THREE.MeshStandardMaterial();
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(sharedGeo, sharedMat);
      m.position.set(i * 3, 0, 0);
      m.scale.set(-1, 1, 1); // mirrored!
      optScene.add(m);
    }
    const instRes = autofixMod.optimizeStaticInstances(optScene, 3);
    assert.equal(instRes.groupsCreated, 0, 'Mirrored negative-scale meshes must not be batched into InstancedMesh');
    sharedGeo.dispose();
    sharedMat.dispose();
  });

  it('P1-Architecture, Interact, Scene & Assets: L-stair risers, shared material isolation, full spec round-trip, partial load cleanup', async () => {
    // 1. L-shaped staircase closed risers reach y=0 and no duplicate end rail post
    const stairs = archMod.createStaircase({
      style: 'l-shaped',
      height: 3.0,
      steps: 10,
      openRisers: false,
      handrails: 'both',
    });
    stairs.group.updateMatrixWorld(true);
    const upperStep = stairs.group.getObjectByName('staircase_step_9');
    assert.ok(upperStep);
    const upperBox = new THREE.Box3().setFromObject(upperStep);
    assert.ok(Math.abs(upperBox.min.y) < 1e-3, `Upper closed riser should reach y=0, got ${upperBox.min.y}`);
    stairs.dispose();

    // 2. Interact shared material cloning & teleportCamera smooth easing
    const iScene = new THREE.Scene();
    const sharedMat = new THREE.MeshStandardMaterial({ color: '#888888' });
    const lampA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
    lampA.name = 'lampA';
    const lampB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
    lampB.name = 'lampB';
    iScene.add(lampA, lampB);
    const iCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    iCam.position.set(0, 2, 10);
    iCam.lookAt(0, 2, 0);

    const sys = interactMod.createInteractionSystem({
      scene: iScene,
      camera: iCam,
      triggers: [
        {
          id: 'toggle_a',
          targetName: 'lampA',
          trigger: 'click',
          actions: [{ type: 'toggleEmissive', onColor: '#ffaa00', onIntensity: 2.0 }],
        },
        {
          id: 'warp',
          targetName: 'lampA',
          trigger: 'click',
          actions: [{ type: 'teleportCamera', position: [10, 2, 0], target: [10, 2, -10], duration: 1.0 }],
        },
      ],
    });
    sys.fire('toggle_a');
    assert.notEqual(lampA.material, lampB.material, 'Shared material must be cloned to isolate toggled entity');
    assert.equal((lampB.material as THREE.MeshStandardMaterial).emissive.getHex(), 0x000000);
    assert.equal((lampB.material as THREE.MeshStandardMaterial).emissiveIntensity, 1);
    assert.equal((lampA.material as THREE.MeshStandardMaterial).emissiveIntensity, 2.0);

    sys.fire('warp');
    sys.update(0.05);
    const dirAfter1 = new THREE.Vector3();
    iCam.getWorldDirection(dirAfter1);
    // Should still be mostly facing -Z (smoothly easing), not snapped abruptly to [10,2,-10]
    assert.ok(dirAfter1.x < 0.8, 'teleportCamera should ease smoothly from initial look direction');
    sys.dispose();
    sharedMat.dispose();

    // 3. Scene patch + serializeSceneSpec full round-trip
    const built = await sceneMod.buildSceneFromSpec({
      version: 1,
      stage: {
        background: '#112233',
        lut: { enabled: true, preset: 'cinematic-warm', intensity: 0.7 },
      },
      sky: { time: 0.3, clouds: { enabled: true, coverage: 0.4 } },
      materials: {
        matA: { color: '#ff0000', emissive: '#ff4400', emissiveIntensity: 2.0, clearcoat: 0.8, opacity: 0.5, transparent: true },
        matB: { color: '#00ff00', roughness: 0.4 },
      },
      entities: [
        { name: 'cube', kind: 'box', position: [0, 1, 0], materialRef: 'matA' },
        { name: 'oak', kind: 'tree', position: [3, 0, 0] },
      ],
    });

    built.applyPatch({
      stage: {
        background: null,
        lut: null,
        optical: { sharpen: 0.35, anamorphic: 0.4, anamorphicTint: '#aabbff', shadowTint: '#112244', highlightTint: '#ffeecc' },
        volumetricFog: { enabled: true, density: 0.03 },
        motionBlur: { enabled: true, strength: 0.45 },
        dof: { enabled: true, focusDistance: 12 },
        gtao: false,
      },
      sky: { clouds: { coverage: 0.75 } },
      materials: {
        matA: { emissive: '#000000', emissiveIntensity: 0, clearcoat: 0, opacity: 1, transparent: false },
      },
      entities: {
        cube: { materialRef: 'matB' },
      },
    });
    // Re-enable LUT without explicit lutIntensity -> should default to 0.5, not 0
    built.applyPatch({ stage: { lut: 'noir-cool' } });

    const serialized = built.toSpec();
    assert.equal(serialized.stage?.background, undefined, 'background: null must clear serialized background');
    assert.equal((serialized.stage?.lut as any)?.preset, 'noir-cool');
    assert.equal((serialized.stage?.lut as any)?.enabled, true);
    assert.equal((serialized.stage?.lut as any)?.intensity, 0.5);
    assert.equal((serialized.stage?.optical as any)?.sharpen, 0.35);
    assert.equal((serialized.stage?.optical as any)?.anamorphic, 0.4);
    assert.equal((serialized.stage?.optical as any)?.anamorphicTint, '#aabbff');
    assert.equal((serialized.stage?.optical as any)?.shadowTint, '#112244');
    assert.equal((serialized.stage?.optical as any)?.highlightTint, '#ffeecc');
    assert.equal((serialized.stage?.volumetricFog as any)?.density, 0.03);
    assert.equal((serialized.stage?.motionBlur as any)?.strength, 0.45);
    assert.equal((serialized.stage?.dof as any)?.focusDistance, 12);
    assert.equal(serialized.stage?.gtao, false);
    assert.equal((serialized.sky?.clouds as any)?.coverage, 0.75);
    assert.equal(serialized.materials?.matA?.emissive, undefined);
    assert.equal(serialized.materials?.matA?.clearcoat, undefined);
    assert.equal(serialized.materials?.matA?.opacity, undefined);
    assert.equal(serialized.entities[0].materialRef, 'matB');
    built.dispose();

    // 4. Assets loadPbrMaterial partial-failure texture disposal
    const disposedTextures: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: 'test_pbr',
          source: 'local',
          type: 'texture',
          license: 'CC0',
          files: { diffuse: 'diff.png', normal: 'norm.png' },
          metrics: { totalBytes: 100 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    try {
      const fakeTexLoader: any = {
        loadAsync: async (url: string) => {
          if (url.endsWith('norm.png')) throw new Error('normal failed');
          const t = new THREE.Texture();
          const origDispose = t.dispose.bind(t);
          t.dispose = () => {
            disposedTextures.push(url);
            origDispose();
          };
          return t;
        },
      };
      await assert.rejects(
        () => assetsMod.loadPbrMaterial('http://localhost/test.manifest.json', { textureLoader: fakeTexLoader }),
        /normal failed/,
      );
      assert.equal(disposedTextures.length, 1, 'Fulfilled diffuse texture must be disposed when normal map rejects');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
