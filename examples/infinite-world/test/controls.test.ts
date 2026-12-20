import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  attachExplorerInput,
  createEmptyInput,
  createExplorerController,
  EYE_HEIGHT,
  FLY_TERRAIN_CLEARANCE,
  SHORELINE_MIN_FLOOR,
  STEEP_SLOPE_NORMAL_Y,
  type ExplorerMode,
} from '../src/world/controls.js';
import {
  createWorldGenerator,
  WATER_LEVEL,
  type BiomeSample,
  type ChunkSpawnData,
  type Vec3Like,
  type WorldGenerator,
} from '../src/world/worldGen.js';

function createSteepCliffWorldGen(): WorldGenerator {
  // Flat plain for z >= 0 (y = 2.0), steep 68-degree cliff rising for z < 0
  const slope = Math.tan((68 * Math.PI) / 180); // ~2.475 -> normal.y ~ 0.375 < 0.58
  const sampleHeight = (x: number, z: number): number => {
    void x;
    return z >= 0 ? 2.0 : 2.0 + -z * slope;
  };
  const sampleNormal = (x: number, z: number, out?: Vec3Like): Vec3Like => {
    const eps = 0.05;
    const nx = sampleHeight(x - eps, z) - sampleHeight(x + eps, z);
    const ny = 2 * eps;
    const nz = sampleHeight(x, z - eps) - sampleHeight(x, z + eps);
    const len = Math.hypot(nx, ny, nz);
    const res = out ?? { x: 0, y: 1, z: 0 };
    res.x = nx / len;
    res.y = ny / len;
    res.z = nz / len;
    return res;
  };
  const sampleBiome = (x: number, z: number): BiomeSample => {
    const elevation = sampleHeight(x, z);
    const slopeY = sampleNormal(x, z).y;
    return {
      primary: slopeY < 0.74 ? 'rocky-cliff' : 'alpine-meadow',
      weights: { meadow: 1, pine: 0, cliff: 0, snow: 0, shore: 0 },
      elevation,
      slopeY,
      moisture: 0.5,
      temperature: 0.5,
    };
  };
  const sampleChunkProps = (cx: number, cz: number): ChunkSpawnData => ({
    cx,
    cz,
    minHeight: 2,
    maxHeight: 2,
    hasWater: false,
    trees: [],
    grass: [],
    boulders: [],
    landmarks: [],
  });
  return {
    seed: 1,
    sampleHeight,
    sampleNormal,
    sampleBiome,
    sampleChunkProps,
    getScenicVantage: (x, z) => ({
      position: [x, sampleHeight(x, z) + 4, z + 10],
      target: [x, sampleHeight(x, z) + 1.5, z],
      focusPoint: [x, sampleHeight(x, z) + 1.5, z],
    }),
  };
}

class MiniEventTarget {
  private listeners = new Map<string, Set<(e: unknown) => void>>();
  addEventListener(type: string, cb: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }
  removeEventListener(type: string, cb: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(cb);
  }
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const cb of this.listeners.get(type) ?? []) {
      cb({ preventDefault() {}, target: null, ...event });
    }
  }
}

describe('controls', () => {
  it('walk mode settles under gravity onto terrain and supports jumping and landing', () => {
    const worldGen = createWorldGenerator();
    const groundY = worldGen.sampleHeight(0, 0);
    const ctrl = createExplorerController(worldGen, {
      mode: 'walk',
      position: [0, groundY + EYE_HEIGHT + 6.0, 0],
    });

    assert.equal(ctrl.state.mode, 'walk');
    assert.equal(ctrl.state.grounded, false);

    // Let gravity pull explorer smoothly onto the terrain
    const idle = createEmptyInput();
    for (let i = 0; i < 120; i++) {
      ctrl.step(idle, 1 / 60);
    }

    assert.equal(ctrl.state.grounded, true);
    assert.equal(ctrl.state.velocity.y, 0);
    assert.ok(
      Math.abs(ctrl.state.position.y - (groundY + EYE_HEIGHT)) < 1e-3,
      `expected settled eye y=${groundY + EYE_HEIGHT}, got ${ctrl.state.position.y}`,
    );

    // Jump with Space
    const jumpInput = { ...createEmptyInput(), jump: true };
    ctrl.step(jumpInput, 1 / 60);
    assert.equal(ctrl.state.grounded, false);
    assert.ok(ctrl.state.velocity.y > 5.0);

    let peakY = ctrl.state.position.y;
    for (let i = 0; i < 120; i++) {
      ctrl.step(idle, 1 / 60);
      if (ctrl.state.position.y > peakY) peakY = ctrl.state.position.y;
    }

    assert.ok(peakY > groundY + EYE_HEIGHT + 1.0, `jump peak ${peakY} must rise > 1m above ground`);
    assert.equal(ctrl.state.grounded, true);
    assert.equal(ctrl.state.velocity.y, 0);
    assert.ok(Math.abs(ctrl.state.position.y - (groundY + EYE_HEIGHT)) < 1e-3);
  });

  it('walk mode blocks steep uphill slopes (normal.y < 0.58) and slides laterally', () => {
    const cliffWorld = createSteepCliffWorldGen();
    assert.ok(cliffWorld.sampleNormal(0, -1).y < STEEP_SLOPE_NORMAL_Y);

    // 1. Straight forward (-Z) into cliff wall at z = 0
    const ctrlStraight = createExplorerController(cliffWorld, {
      mode: 'walk',
      position: [0, 2.0 + EYE_HEIGHT, 0.3],
      target: [0, 2.0 + EYE_HEIGHT, -10],
    });
    const fwdInput = { ...createEmptyInput(), forward: true };
    for (let i = 0; i < 60; i++) {
      ctrlStraight.step(fwdInput, 1 / 60);
    }
    assert.ok(
      ctrlStraight.state.position.z >= -0.25,
      `expected steep cliff to block uphill climb (z=${ctrlStraight.state.position.z})`,
    );

    // 2. Diagonal forward+right into cliff wall: should slide along +X without climbing up cliff
    const ctrlDiag = createExplorerController(cliffWorld, {
      mode: 'walk',
      position: [0, 2.0 + EYE_HEIGHT, 0.3],
      target: [0, 2.0 + EYE_HEIGHT, -10],
    });
    const diagInput = { ...createEmptyInput(), forward: true, right: true };
    for (let i = 0; i < 60; i++) {
      ctrlDiag.step(diagInput, 1 / 60);
    }
    assert.ok(ctrlDiag.state.position.x > 1.5, 'expected lateral slide along cliff face');
    assert.ok(ctrlDiag.state.position.z >= -0.25, 'diagonal uphill must still respect steep block');
  });

  it('walk mode clamps shoreline wading above SHORELINE_MIN_FLOOR + EYE_HEIGHT', () => {
    const worldGen = createWorldGenerator();
    // Locate a deep water basin dynamically around origin
    let deepX = 0;
    let deepZ = 0;
    let deepBedY = Infinity;
    for (let wz = -120; wz <= 120 && deepBedY >= SHORELINE_MIN_FLOOR - 0.5; wz += 4) {
      for (let wx = -120; wx <= 120; wx += 4) {
        const h = worldGen.sampleHeight(wx, wz);
        if (h < deepBedY) {
          deepBedY = h;
          deepX = wx;
          deepZ = wz;
        }
        if (deepBedY < SHORELINE_MIN_FLOOR - 0.5) break;
      }
    }
    assert.ok(
      deepBedY < SHORELINE_MIN_FLOOR - 0.5,
      `expected deep water basin < ${SHORELINE_MIN_FLOOR - 0.5}, got ${deepBedY}`,
    );

    const ctrl = createExplorerController(worldGen, {
      mode: 'walk',
      position: [deepX, WATER_LEVEL + EYE_HEIGHT + 1.0, deepZ],
    });
    const idle = createEmptyInput();
    for (let i = 0; i < 120; i++) {
      ctrl.step(idle, 1 / 60);
    }

    const expectedWadingY = SHORELINE_MIN_FLOOR + EYE_HEIGHT;
    assert.equal(expectedWadingY, WATER_LEVEL - 0.55 + EYE_HEIGHT);
    assert.ok(
      Math.abs(ctrl.state.position.y - expectedWadingY) < 1e-4,
      `expected shoreline clamp ${expectedWadingY}, got ${ctrl.state.position.y}`,
    );
    assert.ok(ctrl.state.position.y > deepBedY + EYE_HEIGHT);
  });

  it('fly mode supports toggling, 3D ascend/descend, boost, and soft terrain floor clearance', () => {
    const worldGen = createWorldGenerator();
    const ctrl = createExplorerController(worldGen, {
      mode: 'walk',
      position: [0, worldGen.sampleHeight(0, 0) + EYE_HEIGHT, 0],
      target: [0, worldGen.sampleHeight(0, 0) + EYE_HEIGHT, -20],
    });

    assert.equal(ctrl.toggleMode(), 'fly');
    assert.equal(ctrl.state.mode, 'fly');
    assert.equal(ctrl.state.grounded, false);

    // Ascend with Space / up
    const startY = ctrl.state.position.y;
    const upInput = { ...createEmptyInput(), up: true };
    for (let i = 0; i < 30; i++) {
      ctrl.step(upInput, 1 / 60);
    }
    assert.ok(ctrl.state.position.y > startY + 3.0, 'fly ascend must raise altitude');

    // Compare normal forward vs boosted forward speed
    const ctrlBase = createExplorerController(worldGen, {
      mode: 'fly',
      position: [0, 35, 0],
      target: [0, 35, -20],
    });
    const ctrlBoost = createExplorerController(worldGen, {
      mode: 'fly',
      position: [0, 35, 0],
      target: [0, 35, -20],
    });
    const fwdNormal = { ...createEmptyInput(), forward: true, boost: false };
    const fwdBoost = { ...createEmptyInput(), forward: true, boost: true };
    for (let i = 0; i < 30; i++) {
      ctrlBase.step(fwdNormal, 1 / 60);
      ctrlBoost.step(fwdBoost, 1 / 60);
    }
    const distNormal = -ctrlBase.state.position.z;
    const distBoost = -ctrlBoost.state.position.z;
    assert.ok(distBoost > distNormal * 2.5, `boost (${distBoost}) must far exceed normal (${distNormal})`);

    // Descend all the way toward ground and verify soft terrain floor clearance
    const downInput = { ...createEmptyInput(), down: true };
    for (let i = 0; i < 180; i++) {
      ctrl.step(downInput, 1 / 60);
    }
    const groundAtPos = worldGen.sampleHeight(ctrl.state.position.x, ctrl.state.position.z);
    assert.ok(
      ctrl.state.position.y >= groundAtPos + FLY_TERRAIN_CLEARANCE - 1e-5,
      `fly altitude (${ctrl.state.position.y}) must stay >= terrain + ${FLY_TERRAIN_CLEARANCE}`,
    );

    // Toggle back to walk
    ctrl.setMode('walk');
    assert.equal(ctrl.state.mode, 'walk');
  });

  it('supports setPose(), resetVelocity(), and attaches input with F-toggle and isCameraOverridden() gating', () => {
    const worldGen = createWorldGenerator();
    const ctrl = createExplorerController(worldGen, { mode: 'walk' });

    // Accelerate then verify resetVelocity and setPose
    ctrl.step({ ...createEmptyInput(), forward: true }, 0.05);
    assert.ok(ctrl.state.velocity.length() > 0);
    ctrl.resetVelocity();
    assert.equal(ctrl.state.velocity.length(), 0);

    ctrl.setPose([800, 30, -600], [812, 28, -612]);
    assert.equal(ctrl.state.position.x, 800);
    assert.equal(ctrl.state.position.y, 30);
    assert.equal(ctrl.state.position.z, -600);
    assert.equal(ctrl.state.velocity.length(), 0);

    const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 750);
    ctrl.applyToCamera(camera);
    assert.ok(camera.position.distanceTo(new THREE.Vector3(800, 30, -600)) < 1e-6);

    const lookDir = new THREE.Vector3();
    camera.getWorldDirection(lookDir);
    const expectedDir = new THREE.Vector3(12, -2, -12).normalize();
    assert.ok(lookDir.dot(expectedDir) > 0.999, 'camera must aim at setPose target');

    // Attach DOM input listeners via lightweight Node event-target mocks
    const origWindow = (globalThis as unknown as { window?: unknown }).window;
    const mockWindow = new MiniEventTarget();
    const mockDom = new MiniEventTarget();
    (globalThis as unknown as { window: unknown }).window = mockWindow;

    let overridden = true;
    const modeChanges: ExplorerMode[] = [];
    let hudToggles = 0;

    const attached = attachExplorerInput(
      mockDom as unknown as HTMLElement,
      ctrl,
      {
        camera,
        isCameraOverridden: () => overridden,
        onModeChange: (m) => modeChanges.push(m),
        onToggleHud: () => {
          hudToggles++;
        },
      },
    );

    try {
      // Camera held in director override pose
      camera.position.set(111, 222, 333);
      camera.rotation.set(0.1, 0.2, 0, 'YXZ');

      mockWindow.dispatch('keydown', { code: 'KeyW', repeat: false });
      mockDom.dispatch('pointerdown', { button: 0, clientX: 100, clientY: 100 });
      mockWindow.dispatch('pointermove', { clientX: 180, clientY: 120 });
      attached.update(1 / 60);

      // Must NOT overwrite director camera pose while overridden
      assert.deepEqual(camera.position.toArray(), [111, 222, 333]);
      assert.equal(ctrl.state.position.x, 800);

      // KeyF & KeyH still fire cleanly
      mockWindow.dispatch('keydown', { code: 'KeyF', repeat: false });
      mockWindow.dispatch('keydown', { code: 'KeyH', repeat: false });
      assert.deepEqual(modeChanges, ['fly']);
      assert.equal(hudToggles, 1);

      // Once override clears, explorer controls resume without stale pointer delta
      const prevYaw = ctrl.state.yaw;
      overridden = false;
      mockWindow.dispatch('keydown', { code: 'Space', repeat: false });
      attached.update(1 / 60);
      assert.equal(ctrl.state.yaw, prevYaw, 'stale look deltas during override must be discarded');
      assert.ok(camera.position.distanceTo(ctrl.state.position) < 1e-6);
      assert.ok(ctrl.state.position.y > 30, 'fly Space input must ascend once override clears');
    } finally {
      attached.dispose();
      if (origWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = origWindow;
      }
    }
  });
});
