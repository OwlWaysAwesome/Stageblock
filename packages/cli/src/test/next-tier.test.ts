import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import ts from 'typescript';
import * as THREE from 'three';

import { exportProject } from '../exportScene.js';
import { handleMcpRequest } from '../mcp.js';
import { startPreviewServer } from '../preview.js';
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

describe('Stageblock Next-Tier Living World Suite', () => {
  let tmpDir: string;
  let weatherMod: ModNs;
  let rigMod: ModNs;
  let studioMod: ModNs;
  let physicsMod: ModNs;
  let agentsMod: ModNs;
  let sceneMod: ModNs;
  let archMod: ModNs;
  let interactMod: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-nexttier-'));
    await linkThreeModule(tmpDir);
    const blocksDir = path.join(tmpDir, 'blocks');
    await transpileBlocks(
      [
        'shaderHook',
        'stage',
        'sky',
        'rig',
        'terrain',
        'water',
        'materials',
        'weathering',
        'foliage',
        'assets',
        'geo',
        'splats',
        'lens',
        'scene',
        'studio',
        'weather',
        'physics',
        'agents',
        'architecture',
        'interact',
      ],
      blocksDir,
    );

    const load = (name: string) => import(pathToFileURL(path.join(blocksDir, `${name}.mjs`)).href);
    [weatherMod, rigMod, studioMod, physicsMod, agentsMod, sceneMod, archMod, interactMod] = await Promise.all([
      load('weather'),
      load('rig'),
      load('studio'),
      load('physics'),
      load('agents'),
      load('scene'),
      load('architecture'),
      load('interact'),
    ]);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('Upgrade 1: weather.ts smoothly cross-fades presets, updates puddle wetness, fog, particles, and storm lightning', () => {
    const scene = new THREE.Scene();
    let fogEnabled = false;
    let fogDensity = 0;
    const mockStage = {
      scene,
      renderer: { toneMappingExposure: 1.0 },
      setVolumetricFogEnabled: (e: boolean) => {
        fogEnabled = e;
      },
      setVolumetricFogOptions: (o: { density?: number }) => {
        if (o.density !== undefined) fogDensity = o.density;
      },
    };

    const puddleMat = new THREE.MeshStandardMaterial();
    puddleMat.userData.stageblockWeathering = { uniforms: { uScPuddleCov: { value: 0 } } };
    const rainMesh = new THREE.Group();
    let rainOpacity = 0;
    let skyHour = 14;
    let lightningCount = 0;

    const dir = weatherMod.createWeatherDirector(mockStage, {
      initial: 'clear',
      timeOfDay: 14,
      sky: { setTime: (h: number) => (skyHour = h) },
      puddleMaterials: [puddleMat],
      rainParticles: { mesh: rainMesh, setOpacity: (v: number) => (rainOpacity = v) },
      onLightning: () => {
        lightningCount++;
      },
    });

    assert.equal(fogEnabled, false);
    assert.equal(puddleMat.userData.stageblockWeathering.uniforms.uScPuddleCov.value, 0);

    dir.setWeather('storm', 1.0);
    dir.setTimeOfDay(21.5, 0);
    for (let i = 0; i < 15; i++) dir.update(0.1);

    const st = dir.getState();
    assert.equal(st.preset, 'storm');
    assert.equal(fogEnabled, true);
    assert.ok(fogDensity > 0.02);
    assert.ok(puddleMat.userData.stageblockWeathering.uniforms.uScPuddleCov.value > 0.7);
    assert.equal(rainMesh.visible, true);
    assert.ok(rainOpacity > 0.5);
    assert.ok(
      skyHour >= 0.9 && skyHour <= 1.0,
      `expected normalized sky time in [0.9..1.0] for 21.5h, got ${skyHour}`,
    );
    assert.equal(st.timeOfDay, 21.5);

    dir.triggerLightning(1.0);
    assert.ok(lightningCount >= 1);
    dir.dispose();
  });

  it('Upgrade 2: rig.ts createAreaLight creates RectAreaLight with optional emissive panel, aiming, and dynamic updates', () => {
    const al = rigMod.createAreaLight({
      color: '#ff48b0',
      intensity: 6,
      width: 3.0,
      height: 1.5,
      position: [0, 3, 4],
      lookAt: [0, 1, 0],
      showPanel: true,
      name: 'neon_sign_light',
    });

    assert.equal(al.group.name, 'neon_sign_light');
    assert.equal(al.light.intensity, 6);
    assert.equal(al.light.width, 3.0);
    assert.ok(al.panelMesh, 'showPanel: true must attach glowing backing panel');

    al.setIntensity(8.5);
    al.setColor('#38bdf8');
    al.setSize(4.0, 2.0);
    assert.equal(al.light.intensity, 8.5);
    assert.equal(al.light.width, 4.0);
    al.dispose();
  });

  it('Upgrade 3: preview.ts SSE /__stageblock/events broadcasts live patches and studio.ts applies them without reload', async () => {
    const specFile = path.join(tmpDir, 'live.stageblock.json');
    await fs.writeFile(specFile, JSON.stringify({ entities: [] }), 'utf8');
    const srv = await startPreviewServer({ target: specFile, port: 0 });

    try {
      const receivedEvents: string[] = [];
      const sseDone = new Promise<void>((resolve, reject) => {
        const req = http.get(`${srv.url}__stageblock/events`, (res) => {
          assert.equal(res.statusCode, 200);
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            receivedEvents.push(chunk);
            if (receivedEvents.join('').includes('event: patch')) {
              req.destroy();
              resolve();
            }
          });
        });
        req.on('error', (err) => {
          if (receivedEvents.join('').includes('event: patch')) resolve();
          else reject(err);
        });
      });

      // Give SSE subscription a moment to attach, then POST a patch
      await new Promise((r) => setTimeout(r, 50));
      const postRes = await fetch(`${srv.url}__stageblock/patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: { exposure: 1.32 }, entities: { hero: { position: [1, 2, 3] } } }),
      });
      const postJson = (await postRes.json()) as { status: string; broadcastCount: number };
      assert.equal(postJson.status, 'OK');
      assert.ok(postJson.broadcastCount >= 1);
      await sseDone;

      // Verify studio.ts applyStudioPatchToStage applies the exact delta cleanly
      const scene = new THREE.Scene();
      const hero = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
      hero.name = 'hero';
      scene.add(hero);
      const mockStage = { scene, renderer: { toneMappingExposure: 1.0 } };
      const watcher = studioMod.watchLivePatches(mockStage);
      const applied = watcher.apply({
        stage: { exposure: 1.32 },
        entities: { hero: { position: [1, 2, 3], visible: false } },
      });
      assert.equal(applied.appliedCount, 2);
      assert.equal(mockStage.renderer.toneMappingExposure, 1.32);
      assert.deepEqual([hero.position.x, hero.position.y, hero.position.z], [1, 2, 3]);
      assert.equal(hero.visible, false);
      watcher.dispose();
    } finally {
      await srv.close();
    }
  });

  it('Upgrade 4: physics.ts simulates gravity, floor bounce, body collisions, explosions, and mesh sync', () => {
    const world = physicsMod.createPhysicsWorld({ gravity: [0, -10, 0], floorY: 0 });
    const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.5));
    ballMesh.position.set(0, 3, 0);
    let collided = false;

    const ball = world.addBody(ballMesh, {
      shape: 'sphere',
      radius: 0.5,
      mass: 1,
      restitution: 0.5,
      onCollide: () => {
        collided = true;
      },
    });

    const crateMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    crateMesh.position.set(1.5, 0.5, 0);
    const crate = world.addBody(crateMesh, { shape: 'box', mass: 2 });

    for (let i = 0; i < 120; i++) world.step(1 / 60);
    assert.equal(collided, true, 'Falling sphere must collide with floor');
    assert.ok(ballMesh.position.y >= 0.48 && ballMesh.position.y <= 0.65, `Ball should settle near y=0.5, got ${ballMesh.position.y}`);

    const pushed = world.applyExplosion([0, 0.5, 0], 4.0, 12.0);
    assert.equal(pushed, 2);
    assert.ok(crate.velocity.x > 1.0, 'Explosion must push nearby crate outward');
    world.dispose();
  });

  it('Upgrade 5: agents.ts runs A* pathfinding around obstacles, spline patrols, and 3D boids flocking', () => {
    // 1. A* around center wall
    const grid = agentsMod.createNavigationGrid({ cols: 12, rows: 12, cellSize: 1, origin: [0, 0] });
    grid.markObstacleBox(5, 2, 6, 9);
    const pathPts = grid.findPath([2.5, 0, 5.5], [9.5, 0, 5.5], { smooth: true });
    assert.ok(pathPts && pathPts.length >= 3, 'A* must route around obstacle wall');
    for (const pt of pathPts) {
      const [c, r] = grid.worldToCell(pt.x, pt.z);
      assert.equal(grid.isBlocked(c, r), false, 'Waypoints must never lie inside blocked cells');
    }

    // 2. Spline path follower
    const drone = new THREE.Group();
    const follower = agentsMod.createPathFollower(drone, {
      waypoints: [
        [0, 2, 0],
        [10, 2, 0],
        [10, 2, 10],
        [0, 2, 10],
      ],
      speed: 5,
      closed: true,
      bankFactor: 0.3,
    });
    const p0 = drone.position.clone();
    for (let i = 0; i < 5; i++) follower.update(0.1);
    assert.ok(drone.position.distanceTo(p0) > 1.5, 'PathFollower must advance object along spline');

    // 3. 3D Reynolds Boids flock
    const flock = agentsMod.createBoidsFlock({
      count: 16,
      boundsMin: [-10, 2, -10],
      boundsMax: [10, 10, 10],
      obstacles: [{ center: [0, 6, 0], radius: 2 }],
      seed: 99,
    });
    const b0 = flock.getBoidPosition(0).clone();
    for (let i = 0; i < 10; i++) flock.update(1 / 60);
    assert.ok(flock.getBoidPosition(0).distanceTo(b0) > 0.1, 'Boids must move smoothly on update()');
    flock.dispose();
  });

  it('Upgrade 6: scene.ts declaratively builds wall, staircase, column, roof, pipe, and area-light entities and disposes cleanly', async () => {
    const built = await sceneMod.buildSceneFromSpec(
      {
        version: 1,
        stage: { shadows: false },
        entities: [
          { name: 'facade_wall', kind: 'wall', params: { width: 8, height: 3.4, openings: [{ kind: 'window', x: 0, width: 1.5, height: 1.2 }] } },
          { name: 'grand_stairs', kind: 'staircase', params: { width: 1.4, height: 2.2, steps: 10 }, position: [4, 0, 0] },
          { name: 'marble_col', kind: 'column', params: { height: 4.0, radius: 0.3 }, position: [-3, 0, 2] },
          { name: 'gable_roof', kind: 'roof', params: { width: 8, depth: 6, height: 2.2 }, position: [0, 3.4, 0] },
          { name: 'conduit', kind: 'pipe', params: { points: [[0, 2, 0], [3, 2, 0], [3, 2, 3]], radius: 0.06 } },
          { name: 'neon_panel', kind: 'area-light', position: [0, 2.5, 2], params: { color: '#ff55b8', intensity: 6, width: 2, height: 1, showPanel: true } },
        ],
      },
      { headless: true },
    );

    assert.ok(built.entities.get('facade_wall'));
    assert.ok(built.entities.get('grand_stairs'));
    assert.ok(built.entities.get('marble_col'));
    assert.ok(built.entities.get('gable_roof'));
    assert.ok(built.entities.get('conduit'));
    assert.ok(built.entities.get('neon_panel'));
    built.dispose();
  });

  it('Upgrade 7: verifyScene passes identical golden, fails on visual regression, updates golden, and works via MCP verify_scene', async () => {
    const imgA = path.join(tmpDir, 'hero_a.png');
    const imgB = path.join(tmpDir, 'hero_b.png');
    const golden = path.join(tmpDir, 'golden.png');

    // Create two distinct solid PNGs via sharp
    await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 60, g: 130, b: 220, alpha: 1 } } })
      .png()
      .toFile(imgA);
    await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 220, g: 50, b: 40, alpha: 1 } } })
      .png()
      .toFile(imgB);

    // 1. Create golden baseline
    const created = await runVerifyScene({
      candidateImage: imgA,
      goldenPath: golden,
      updateGolden: true,
      outDir: path.join(tmpDir, 'verify-out'),
    });
    assert.equal(created.pass, true);
    assert.equal(created.goldenUpdated, true);

    // 2. Matching image passes
    const passRes = await runVerifyScene({
      candidateImage: imgA,
      goldenPath: golden,
      minSsim: 0.95,
      minScore: 90,
      outDir: path.join(tmpDir, 'verify-out'),
    });
    assert.equal(passRes.pass, true);
    assert.ok((passRes.perceptualMetrics?.ssim ?? 0) > 0.99);

    // 3. Regressed image fails
    const failRes = await runVerifyScene({
      candidateImage: imgB,
      goldenPath: golden,
      minSsim: 0.95,
      minScore: 90,
      outDir: path.join(tmpDir, 'verify-out'),
    });
    assert.equal(failRes.pass, false);
    assert.ok(failRes.failures.length >= 1);

    // 4. MCP verify_scene round-trip
    const mcpRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 201,
      method: 'tools/call',
      params: {
        name: 'verify_scene',
        arguments: { candidateImage: imgA, goldenPath: golden, outDir: path.join(tmpDir, 'verify-mcp') },
      },
    });
    assert.ok(mcpRes && 'result' in mcpRes);
  });

  it('Audit Fixes: base-anchored physics + raycastImpulse, seamless mid-transition weather, convex Gothic arch, and interact emissive restore', () => {
    // 1. Base-anchored beveled box (origin at feet y=0, height=2m) must land cleanly at mesh.position.y ~ 0 (NOT -1.0!)
    const world = physicsMod.createPhysicsWorld({ gravity: [0, -10, 0], floorY: 0 });
    const beveled = archMod.createBeveledBox({ width: 1.2, height: 2.0, depth: 1.2, bevel: 0.05 });
    beveled.position.set(0, 1.5, 0);
    const body = world.addBody(beveled, { shape: 'box', mass: 1, restitution: 0.1 });
    for (let i = 0; i < 150; i++) world.step(1 / 60);
    assert.ok(
      Math.abs(beveled.position.y) < 0.08,
      `Base-anchored beveled box should settle with feet at y~0, got mesh.position.y=${beveled.position.y}`,
    );

    // 2. raycastImpulse hits dynamic body and launches it along ray direction
    const hit = world.raycastImpulse([0, 1.0, 5], [0, 0, -1], 8.0, 20);
    assert.ok(hit && hit.body.id === body.id, 'raycastImpulse should hit beveled box');
    assert.ok(body.velocity.z < -4.0, `Expected strong -Z velocity impulse, got ${body.velocity.z}`);
    beveled.geometry.dispose();
    (beveled.material as THREE.Material).dispose();
    world.dispose();

    // 3. Weather mid-transition interrupt must NOT snap back to initial preset
    const mockStage = { scene: new THREE.Scene(), renderer: { toneMappingExposure: 1.0 } };
    const weather = weatherMod.createWeatherDirector(mockStage, { initial: 'clear' });
    weather.setWeather('storm', 2.0);
    for (let i = 0; i < 10; i++) weather.update(0.1); // halfway (~1.0s): wetness ~ 0.39
    const midWet = weather.getState().wetness;
    assert.ok(midWet > 0.25 && midWet < 0.55, `Expected mid wetness ~0.39, got ${midWet}`);
    weather.setWeather('snow', 2.0);
    const afterInterrupt = weather.update(0.01);
    assert.ok(
      Math.abs(afterInterrupt.wetness - midWet) < 0.05,
      `Mid-transition interrupt snapped wetness from ${midWet} to ${afterInterrupt.wetness}`,
    );
    weather.dispose();

    // 4. Pointed Gothic arch curve rises vertically off piers (convex outward) with positive signed volume
    const gothic = archMod.createArchway({ span: 2.4, height: 3.6, style: 'pointed', segments: 24 });
    const gMesh = gothic.group.children[0] as THREE.Mesh;
    const pos = gMesh.geometry.getAttribute('position');
    let vol = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cr = new THREE.Vector3();
    for (let i = 0; i + 2 < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      cr.crossVectors(b, c);
      vol += a.dot(cr) / 6;
    }
    assert.ok(vol > 0.5, `Gothic archway signed volume must be positive, got ${vol}`);
    gothic.dispose();

    // 5. interact.ts toggleEmissive restores original emissive color when toggled back off
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
    const lampMat = new THREE.MeshStandardMaterial({ color: '#888', emissive: '#112233', emissiveIntensity: 0.2 });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), lampMat);
    lamp.name = 'toggle_lamp';
    scene.add(lamp);
    const sys = interactMod.createInteractionSystem({
      scene,
      camera: cam,
      triggers: [
        {
          id: 'lamp_sw',
          targetName: 'toggle_lamp',
          trigger: 'click',
          actions: [{ type: 'toggleEmissive', onColor: '#00ff88', onIntensity: 3.0, offIntensity: 0.2 }],
        },
      ],
    });
    sys.fire('lamp_sw');
    assert.equal('#' + lampMat.emissive.getHexString(), '#00ff88');
    assert.equal(lampMat.emissiveIntensity, 3.0);
    sys.fire('lamp_sw');
    assert.equal('#' + lampMat.emissive.getHexString(), '#112233', 'Original emissive color must be restored on toggle off');
    assert.equal(lampMat.emissiveIntensity, 0.2);
    sys.dispose();
  });

  it('Audit Fixes: GLB & HTML export support wall/staircase/column/roof/pipe/area-light and preview auto-viewer subscribes to SSE', async () => {
    const archDir = path.join(tmpDir, 'arch-export');
    await fs.mkdir(archDir, { recursive: true });
    const specPath = path.join(archDir, 'scene.stageblock.json');
    await fs.writeFile(
      specPath,
      JSON.stringify({
        entities: [
          { name: 'w1', kind: 'wall', params: { width: 6, height: 3, openings: [{ kind: 'window', x: 0, width: 1.2, height: 1.0 }] } },
          { name: 'st1', kind: 'staircase', position: [3, 0, 0], params: { width: 1.2, height: 2.0, steps: 8 } },
          { name: 'c1', kind: 'column', position: [-2, 0, 1], params: { height: 3.5, radius: 0.25 } },
          { name: 'r1', kind: 'roof', position: [0, 3, 0], params: { width: 6, depth: 5, height: 1.6 } },
          { name: 'p1', kind: 'pipe', params: { points: [[0, 1, 0], [2, 1, 0], [2, 2, 1]], radius: 0.05 } },
          { name: 'al1', kind: 'area-light', position: [0, 2, 2], params: { color: '#ff77cc', intensity: 5, width: 2, height: 1 } },
        ],
      }),
      'utf8',
    );

    const glbRes = await exportProject({ projectDir: archDir, format: 'glb', sceneSpecPath: specPath });
    assert.equal(glbRes.format, 'glb');
    assert.equal(glbRes.meshCount, 6, 'All 6 architectural/area-light kinds must compile into GLB meshes');
    assert.ok((glbRes.triangles ?? 0) > 100, `Expected rich triangle count, got ${glbRes.triangles}`);

    const htmlRes = await exportProject({ projectDir: archDir, format: 'html', sceneSpecPath: specPath });
    const htmlStr = await fs.readFile(htmlRes.outPath, 'utf8');
    assert.ok(htmlStr.includes('RectAreaLightUniformsLib'));
    assert.ok(htmlStr.includes("e.kind === 'wall'"));
    assert.ok(htmlStr.includes("e.kind === 'staircase'"));

    const srv = await startPreviewServer({ target: specPath, port: 0 });
    try {
      const previewHtml = await (await fetch(srv.url)).text();
      assert.ok(previewHtml.includes("new EventSource('/__stageblock/events')"), 'Preview auto-viewer must subscribe to live SSE stream');
      assert.ok(previewHtml.includes('RectAreaLightUniformsLib'));
    } finally {
      await srv.close();
    }
  });
});
