import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createSurfaceIndex,
  place,
  embed,
  sampleSurfaceDown,
  faceToward,
  distributeAlong,
  scatter,
  createObstacleSafeOrbit,
  getStageblockMeta,
} from '../src/index.js';

function approx(actual: number, expected: number, eps = 1e-4, msg?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ?? 'approx'}: expected ${expected} ± ${eps}, got ${actual}`,
  );
}

function makeUndulatingTerrain(
  size = 40,
  segments = 60,
  name = 'undulating_terrain',
): { mesh: THREE.Mesh; heightAt: (x: number, z: number) => number } {
  const heightAt = (x: number, z: number): number =>
    1.5 +
    Math.sin(x * 0.23) * 1.4 +
    Math.cos(z * 0.19) * 1.1 +
    0.35 * Math.sin((x + z) * 0.37);

  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  );
  mesh.name = name;
  mesh.updateMatrixWorld(true);
  return { mesh, heightAt };
}

function makeSlopedRamp(angleDeg: number, size = 40, name = 'slope'): THREE.Mesh {
  const rad = (angleDeg * Math.PI) / 180;
  const geom = new THREE.PlaneGeometry(size, size);
  geom.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.rotation.z = rad;
  mesh.name = name;
  mesh.updateMatrixWorld(true);
  return mesh;
}

function createMockDomElement(): HTMLElement {
  const listeners = new Map<string, Set<unknown>>();
  const docStub = {
    addEventListener(type: string, fn: unknown) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: unknown) {
      listeners.get(type)?.delete(fn);
    },
  };
  const el = {
    style: { touchAction: '' },
    clientWidth: 1280,
    clientHeight: 720,
    ownerDocument: docStub,
    addEventListener(type: string, fn: unknown) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: unknown) {
      listeners.get(type)?.delete(fn);
    },
    getRootNode() {
      return docStub;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
  };
  return el as unknown as HTMLElement;
}

describe('createSurfaceIndex()', () => {
  it('matches THREE.Raycaster sampleSurfaceDown accurately across dense transformed terrain and layered geometry', () => {
    const { mesh: terrain } = makeUndulatingTerrain(40, 64);
    terrain.position.set(3.2, -1.5, -2.7);
    terrain.rotation.y = 0.35;
    terrain.scale.set(1.15, 0.9, 1.05);

    // Add a raised bridge slab above part of the terrain to verify highest-hit selection
    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(6, 0.4, 10),
      new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
    );
    bridge.position.set(3.2, 6.0, -2.7);

    // Invisible collider slab: THREE.Raycaster still hits visible=false colliders, so SurfaceIndex must too
    const invisibleDeck = new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, 4));
    invisibleDeck.position.set(-10, 8.0, -10);
    invisibleDeck.visible = false;

    const world = new THREE.Group();
    world.add(terrain, bridge, invisibleDeck);
    world.updateWorldMatrix(true, true);

    const index = createSurfaceIndex(world);
    assert.equal(index.triangleCount, 64 * 64 * 2 + 12 + 12);

    const expectedBox = new THREE.Box3().setFromObject(world);
    approx(index.bounds.min.x, expectedBox.min.x, 1e-4, 'bounds.min.x');
    approx(index.bounds.max.y, expectedBox.max.y, 1e-4, 'bounds.max.y');
    approx(index.bounds.max.z, expectedBox.max.z, 1e-4, 'bounds.max.z');

    const rc = new THREE.Raycaster();
    // Sample 100 points covering interior, bridge overlap, seam edges, and outside misses
    let hitCount = 0;
    let missCount = 0;
    for (let i = 0; i < 100; i++) {
      const x = -22 + (i % 10) * 5.2 + (i * 0.13) % 1;
      const z = -22 + Math.floor(i / 10) * 5.0 + (i * 0.17) % 1;
      const ref = sampleSurfaceDown(world, x, z, expectedBox, rc);
      const fast = index.sampleDown(x, z);
      const viaHelper = sampleSurfaceDown(world, x, z, undefined, undefined, index);

      assert.equal(fast.hit, ref.hit, `hit mismatch at (${x}, ${z})`);
      assert.equal(viaHelper.hit, ref.hit);
      approx(fast.y, ref.y, 1e-4, `y mismatch at (${x}, ${z})`);
      approx(viaHelper.y, ref.y, 1e-5);
      if (ref.hit) {
        hitCount++;
        assert.ok(
          fast.normal.dot(ref.normal) > 0.9995,
          `normal mismatch at (${x}, ${z}): fast=${fast.normal.toArray()} ref=${ref.normal.toArray()}`,
        );
      } else {
        missCount++;
      }
    }

    assert.ok(hitCount > 40, `expected plenty of hits, got ${hitCount}`);
    assert.ok(missCount > 5, `expected outside misses, got ${missCount}`);
  });

  it('matches THREE.Raycaster raycastSegment across 3D walls, arches, spheres, mirrored scale, and InstancedMesh', () => {
    const scene = new THREE.Group();

    // High-poly sphere obstacle
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 28, 20),
      new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
    );
    sphere.position.set(0, 2.2, 0);

    // Mirrored wall (negative determinant) with non-indexed geometry
    const wallGeo = new THREE.BoxGeometry(8, 5, 0.4).toNonIndexed();
    const mirroredWall = new THREE.Mesh(
      wallGeo,
      new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
    );
    mirroredWall.position.set(0, 2.5, 5);
    mirroredWall.scale.set(-1, 1, 1);

    // Double-sided tilted ramp
    const ramp = makeSlopedRamp(25, 16, 'ramp');
    ramp.position.set(0, 0.5, -4);

    // Instanced pillars
    const pillarGeo = new THREE.CylinderGeometry(0.5, 0.5, 4, 12);
    const pillars = new THREE.InstancedMesh(
      pillarGeo,
      new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
      3,
    );
    const m = new THREE.Matrix4();
    m.makeTranslation(-5, 2, 1);
    pillars.setMatrixAt(0, m);
    m.makeTranslation(5, 2, 1);
    pillars.setMatrixAt(1, m);
    m.makeTranslation(0, 2, -6);
    pillars.setMatrixAt(2, m);
    pillars.instanceMatrix.needsUpdate = true;

    scene.add(sphere, mirroredWall, ramp, pillars);
    scene.updateWorldMatrix(true, true);

    const index = createSurfaceIndex(scene);
    assert.ok(index.triangleCount > 1000);

    const rc = new THREE.Raycaster();
    const testRays: Array<[THREE.Vector3, THREE.Vector3, number]> = [
      // Axis-aligned rays
      [new THREE.Vector3(0, 2.2, 10), new THREE.Vector3(0, 0, -1), 20],
      [new THREE.Vector3(0, 2.2, -12), new THREE.Vector3(0, 0, 1), 25],
      [new THREE.Vector3(-10, 2, 1), new THREE.Vector3(1, 0, 0), 20],
      [new THREE.Vector3(10, 2, 1), new THREE.Vector3(-1, 0, 0), 20],
      [new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0), 20],
      // Diagonal rays across the scene
      [new THREE.Vector3(-8, 4.5, 9), new THREE.Vector3(0.6, -0.2, -0.78).normalize(), 25],
      [new THREE.Vector3(7, 1.5, -8), new THREE.Vector3(-0.5, 0.1, 0.86).normalize(), 22],
      // Short maxDist stopping just before wall at z = 4.8 from z = 0
      [new THREE.Vector3(2.5, 2.5, 0), new THREE.Vector3(0, 0, 1), 4.5],
      // Ray hitting mirrored wall from front (+Z toward -Z hits z=5.2)
      [new THREE.Vector3(2.5, 2.5, 8), new THREE.Vector3(0, 0, -1), 5],
      // Complete misses above and outside scene
      [new THREE.Vector3(0, 12, 0), new THREE.Vector3(1, 0, 0), 30],
      [new THREE.Vector3(25, 2, 25), new THREE.Vector3(0, 0, -1), 10],
    ];

    // Add 36 deterministic orbital sweep rays around the origin
    for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2;
      const origin = new THREE.Vector3(Math.cos(ang) * 9, 1.5 + (i % 4) * 0.8, Math.sin(ang) * 9);
      const target = new THREE.Vector3(0, 2.0, 0);
      const dir = target.sub(origin).normalize();
      testRays.push([origin, dir, 18]);
    }

    let totalHits = 0;
    for (let i = 0; i < testRays.length; i++) {
      const [origin, dir, maxDist] = testRays[i];
      rc.set(origin, dir);
      rc.near = 0;
      rc.far = maxDist;
      const refHits = rc.intersectObject(scene, true);
      const fastHit = index.raycastSegment(origin, dir, maxDist);

      if (refHits.length === 0) {
        assert.equal(fastHit, null, `ray #${i} expected miss, got distance=${fastHit?.distance}`);
      } else {
        totalHits++;
        assert.ok(fastHit !== null, `ray #${i} expected hit at dist=${refHits[0].distance}, got null`);
        approx(fastHit.distance, refHits[0].distance, 1e-4, `ray #${i} distance`);
        approx(fastHit.point.x, refHits[0].point.x, 1e-4, `ray #${i} point.x`);
        approx(fastHit.point.y, refHits[0].point.y, 1e-4, `ray #${i} point.y`);
        approx(fastHit.point.z, refHits[0].point.z, 1e-4, `ray #${i} point.z`);
        assert.ok(fastHit.normal.dot(dir) <= 1e-4, `ray #${i} hit normal should face incoming ray`);
      }
    }
    assert.ok(totalHits > 30, `expected plenty of 3D hits, got ${totalHits}`);
  });

  it('handles empty groups/arrays cleanly and accelerates dense mesh queries well over THREE.Raycaster', () => {
    const emptyGroup = new THREE.Group();
    emptyGroup.position.set(0, 3.5, 0);
    const emptyIdx = createSurfaceIndex(emptyGroup);
    assert.equal(emptyIdx.triangleCount, 0);
    assert.equal(emptyIdx.bounds.isEmpty(), true);
    const miss = emptyIdx.sampleDown(0, 0);
    assert.equal(miss.hit, false);
    approx(miss.y, 3.5, 1e-6);
    assert.equal(emptyIdx.raycastSegment(new THREE.Vector3(), new THREE.Vector3(0, 0, 1), 10), null);

    const emptyArrIdx = createSurfaceIndex([]);
    assert.equal(emptyArrIdx.triangleCount, 0);
    assert.equal(emptyArrIdx.sampleDown(1, 2).hit, false);

    // Performance check on a 20,000-triangle terrain mesh (100x100 segments)
    const { mesh: denseTerrain } = makeUndulatingTerrain(60, 100, 'dense');
    const index = createSurfaceIndex(denseTerrain);
    const box = new THREE.Box3().setFromObject(denseTerrain);
    const rc = new THREE.Raycaster();

    const coords: Array<[number, number]> = [];
    for (let i = 0; i < 300; i++) {
      coords.push([-28 + ((i * 37) % 56), -28 + ((i * 53) % 56)]);
    }

    const t0 = performance.now();
    let refSum = 0;
    for (let i = 0; i < coords.length; i++) {
      refSum += sampleSurfaceDown(denseTerrain, coords[i][0], coords[i][1], box, rc).y;
    }
    const raycasterMs = performance.now() - t0;

    const t1 = performance.now();
    let fastSum = 0;
    for (let i = 0; i < coords.length; i++) {
      fastSum += index.sampleDown(coords[i][0], coords[i][1]).y;
    }
    const indexMs = performance.now() - t1;

    approx(fastSum, refSum, 1e-2, 'batch height sum matches THREE.Raycaster');
    assert.ok(
      indexMs < raycasterMs * 0.25,
      `expected SurfaceIndex (${indexMs.toFixed(2)}ms) to be >4x faster than THREE.Raycaster (${raycasterMs.toFixed(2)}ms)`,
    );
  });
});

describe('5-point footprint: "corners" grounding', () => {
  it('eliminates floating corners on sloped terrain for upright, partially tilted, and fully tilted placements', () => {
    const angleDeg = 25;
    const rad = (angleDeg * Math.PI) / 180;
    const tanA = Math.tan(rad);
    const slope = makeSlopedRamp(angleDeg, 40, 'hillside');
    const slopeIdx = createSurfaceIndex(slope);

    // Wide 4m x 1m x 2m bench centered at x = 2 (center terrain Y = 2*tan(25°), downhill x=0 Y = 0)
    const centerBench = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 2));
    place(centerBench).on(slope, { x: 2, z: 0, footprint: 'center', surfaceIndex: slopeIdx });
    const centerBox = new THREE.Box3().setFromObject(centerBench);
    // With center footprint, downhill edge at x=0 floats at 2*tan(25°) ≈ 0.933m above ground (y=0)!
    assert.ok(centerBox.min.y > 0.8, 'center footprint floats downhill edge on slope');

    // With corners footprint (alignNormal=0), bottom drops to lowest corner (x=0 -> y=0) so zero corners float!
    const groundedBench = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 2));
    place(groundedBench).on(slope, { x: 2, z: 0, footprint: 'corners', surfaceIndex: slopeIdx });
    const groundedBox = new THREE.Box3().setFromObject(groundedBench);
    approx(groundedBox.min.y, 0 * tanA, 1e-3, 'downhill corner touches ramp flush with zero float');

    // With corners footprint + alignNormal=1.0, bench tilts to exact slope normal AND all 4 bottom corners sit flush on ramp!
    const tiltedBench = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 2));
    place(tiltedBench).on(slope, {
      x: 2,
      z: 0,
      footprint: 'corners',
      alignNormal: 1.0,
      surfaceIndex: slopeIdx,
    });
    const expectedNormal = new THREE.Vector3(-Math.sin(rad), Math.cos(rad), 0);
    const benchUp = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(tiltedBench.getWorldQuaternion(new THREE.Quaternion()))
      .normalize();
    approx(benchUp.dot(expectedNormal), 1.0, 1e-4, 'corners plane-fit aligns normal cleanly');

    // Verify all 4 local bottom corners of tiltedBench lie right on the ramp plane y = x * tan(rad)
    const localCorners = [
      new THREE.Vector3(-2, -0.5, -1),
      new THREE.Vector3(2, -0.5, -1),
      new THREE.Vector3(-2, -0.5, 1),
      new THREE.Vector3(2, -0.5, 1),
    ];
    for (const c of localCorners) {
      const w = c.clone().applyMatrix4(tiltedBench.matrixWorld);
      approx(w.y, w.x * tanA, 1e-3, `tilted corner at x=${w.x.toFixed(2)} touches ramp flush`);
    }

    // With corners footprint + alignNormal=0.5, every bottom corner must be <= rampY (no float) and at least one flush
    const halfTilted = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 2));
    place(halfTilted).on(slope, {
      x: 2,
      z: 0,
      footprint: 'corners',
      alignNormal: 0.5,
      surfaceIndex: slopeIdx,
    });
    let maxGap = -Infinity;
    for (const c of localCorners) {
      const w = c.clone().applyMatrix4(halfTilted.matrixWorld);
      const gap = w.y - w.x * tanA;
      assert.ok(gap <= 1e-3, `corner floated by ${gap}m at x=${w.x}`);
      if (gap > maxGap) maxGap = gap;
    }
    approx(maxGap, 0, 1e-3, 'downhill contact corner sits flush on slope');

    // embed().into() with footprint: 'corners' sinks below lowest corner by exact depth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 2));
    embed(plinth).into(slope, {
      x: 2,
      z: 0,
      depth: 0.35,
      footprint: 'corners',
      surfaceIndex: slopeIdx,
      role: 'support',
    });
    const plinthBox = new THREE.Box3().setFromObject(plinth);
    approx(plinthBox.min.y, -0.35, 1e-3, 'embedded below lowest corner by depth');
    assert.deepEqual(getStageblockMeta(plinth)?.relation, {
      kind: 'embeddedIn',
      targetName: 'hillside',
      depth: 0.35,
    });
  });
});

describe('faceToward()', () => {
  it('orients local +Z toward Object3D, Vector3Like, and tuple targets with lockPitch, yawOffset, and parent support', () => {
    // 1. Default lockPitch: true ignores target elevation
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2, 0.4));
    lamp.position.set(0, 0, 0);
    faceToward(lamp, [10, 12, 0]); // +X and elevated

    const q1 = lamp.getWorldQuaternion(new THREE.Quaternion());
    const fwd1 = new THREE.Vector3(0, 0, 1).applyQuaternion(q1);
    const up1 = new THREE.Vector3(0, 1, 0).applyQuaternion(q1);
    approx(fwd1.x, 1, 1e-4, 'faces +X');
    approx(fwd1.y, 0, 1e-4, 'pitch locked to 0');
    approx(fwd1.z, 0, 1e-4);
    approx(up1.y, 1, 1e-4, 'stays upright');

    // 2. lockPitch: false aims full 3D forward toward elevated target
    const spot = new THREE.Object3D();
    spot.position.set(0, 0, 0);
    faceToward(spot, { x: 0, y: 10, z: 10 }, { lockPitch: false });
    const fwd2 = new THREE.Vector3(0, 0, 1).applyQuaternion(spot.quaternion);
    approx(fwd2.x, 0, 1e-4);
    approx(fwd2.y, Math.SQRT1_2, 1e-4, 'pitched 45 deg up');
    approx(fwd2.z, Math.SQRT1_2, 1e-4);

    // 3. yawOffset (e.g. Math.PI for -Z-forward asset) + Object3D target + rotated parent
    const parent = new THREE.Group();
    parent.position.set(2, 0, 2);
    parent.rotation.y = Math.PI / 3;
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.6));
    bench.position.set(0, 0, 0);
    parent.add(bench);

    const fountain = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8));
    fountain.position.set(2, 0, 12); // directly +Z from parent at (2, 0, 2)

    faceToward(bench, fountain, { yawOffset: Math.PI });
    const benchWorldQ = bench.getWorldQuaternion(new THREE.Quaternion());
    const benchFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(benchWorldQ);
    // With yawOffset=PI, local +Z points -Z (so local -Z faces fountain at +Z)
    approx(benchFwd.x, 0, 1e-4);
    approx(benchFwd.z, -1, 1e-4, 'yawOffset PI applied cleanly in world space');

    // 4. Coincident target does not produce NaN
    faceToward(lamp, [0, 5, 0]);
    assert.ok(Number.isFinite(lamp.quaternion.x) && Number.isFinite(lamp.quaternion.w));
  });
});

describe('distributeAlong()', () => {
  it('distributes along curves with arc-length spacing, start/end offsets, lateral offsets, alternating sides, tangent alignment, and terrain grounding', () => {
    const { mesh: terrain, heightAt } = makeUndulatingTerrain(50, 48, 'avenue_terrain');
    const terrainIdx = createSurfaceIndex(terrain);

    // Straight road along +X from (-15, 0, 0) to (+15, 0, 0), length = 30m
    const road = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-15, 0, 0),
      new THREE.Vector3(-5, 0, 0),
      new THREE.Vector3(5, 0, 0),
      new THREE.Vector3(15, 0, 0),
    ]);

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.0, 0.4));
    post.name = 'lamp_post';
    post.position.set(99, 99, 99); // verify template itself is never mutated

    const avenue = distributeAlong(post, road, {
      spacing: 5,
      startOffset: 2.5,
      endOffset: 2.5,
      lateralOffset: 2.0,
      alternateSides: true,
      alignTangent: true,
      yawOffset: Math.PI / 2,
      surface: terrain,
      surfaceIndex: terrainIdx,
      sink: 0.1,
      alignNormal: 0.5,
      scaleRange: [0.9, 1.15],
      seed: 'avenue-77',
      role: 'prop',
      name: 'road_lamps',
    });

    // Template untouched
    approx(post.position.x, 99, 1e-6, 'template position preserved');

    // Usable length = 30 - 5 = 25m, spacing = 5m -> distances 2.5, 7.5, 12.5, 17.5, 22.5, 27.5 => 6 lamps
    assert.equal(avenue.name, 'road_lamps');
    assert.equal(avenue.children.length, 6);
    assert.equal(getStageblockMeta(avenue)?.role, 'prop');
    assert.deepEqual(getStageblockMeta(avenue)?.relation, {
      kind: 'embeddedIn',
      targetName: 'avenue_terrain',
      depth: 0.1,
    });

    for (let i = 0; i < avenue.children.length; i++) {
      const item = avenue.children[i];
      const box = new THREE.Box3().setFromObject(item);
      const center = box.getCenter(new THREE.Vector3());

      // Along +X tangent, rightVec = (+X) x (+Y) = (+Z).
      // alternateSides: even -> +2.0, odd -> -2.0
      const expectedX = -15 + 2.5 + i * 5;
      const expectedZ = i % 2 === 0 ? 2.0 : -2.0;
      approx(center.x, expectedX, 0.05, `lamp ${i} x`);
      approx(center.z, expectedZ, 0.05, `lamp ${i} z`);

      // Bottom grounded to terrain height - sink
      const expectedY = heightAt(center.x, center.z) - 0.1;
      approx(box.min.y, expectedY, 0.06, `lamp ${i} grounded min.y`);

      // Scale within range
      assert.ok(item.scale.x >= 0.9 - 1e-6 && item.scale.x <= 1.15 + 1e-6);
    }

    // Determinism check: re-running with identical seed produces identical scales and transforms
    const avenue2 = distributeAlong(post, road, {
      spacing: 5,
      startOffset: 2.5,
      endOffset: 2.5,
      lateralOffset: 2.0,
      alternateSides: true,
      surface: terrain,
      surfaceIndex: terrainIdx,
      scaleRange: [0.9, 1.15],
      seed: 'avenue-77',
    });
    for (let i = 0; i < avenue.children.length; i++) {
      approx(avenue.children[i].scale.x, avenue2.children[i].scale.x, 1e-6, 'deterministic scale');
    }

    // Closed loop with explicit count must not double-place start/end vertex
    const ring = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(5, 0, 0),
        new THREE.Vector3(0, 0, 5),
        new THREE.Vector3(-5, 0, 0),
        new THREE.Vector3(0, 0, -5),
      ],
      true,
    );
    const bollards = distributeAlong(post, ring, { count: 8 });
    assert.equal(bollards.children.length, 8);
    const pFirst = new THREE.Box3().setFromObject(bollards.children[0]).getCenter(new THREE.Vector3());
    const pLast = new THREE.Box3().setFromObject(bollards.children[7]).getCenter(new THREE.Vector3());
    assert.ok(pFirst.distanceTo(pLast) > 2.0, 'closed loop items do not overlap at seam');
  });
});

describe('accelerated scatter() and createObstacleSafeOrbit()', () => {
  it('auto-accelerates high-count scatter and produces bit-identical output when sharing an explicit SurfaceIndex', () => {
    const { mesh: terrain, heightAt } = makeUndulatingTerrain(40, 50, 'meadow');
    const surfaceIndex = createSurfaceIndex(terrain);

    const templateGeo = new THREE.BoxGeometry(0.4, 1.0, 0.4);
    templateGeo.translate(0, 0.5, 0);
    const template = new THREE.Mesh(templateGeo);

    const autoScatter = scatter(
      template,
      { minX: -18, maxX: 18, minZ: -18, maxZ: 18 },
      {
        count: 60,
        minSpacing: 2.0,
        seed: 'meadow-v3',
        surface: terrain,
        maxSlopeDeg: 35,
      },
    );

    const indexedScatter = scatter(
      template,
      { minX: -18, maxX: 18, minZ: -18, maxZ: 18 },
      {
        count: 60,
        minSpacing: 2.0,
        seed: 'meadow-v3',
        surface: terrain,
        surfaceIndex,
        maxSlopeDeg: 35,
      },
    );

    assert.ok(autoScatter instanceof THREE.InstancedMesh);
    assert.ok(indexedScatter instanceof THREE.InstancedMesh);
    assert.ok(autoScatter.count >= 35, `expected plenty of meadow instances, got ${autoScatter.count}`);
    assert.equal(autoScatter.count, indexedScatter.count);
    assert.deepEqual(
      Array.from(autoScatter.instanceMatrix.array),
      Array.from(indexedScatter.instanceMatrix.array),
      'auto-indexed and explicit-indexed scatter must produce bit-identical matrices',
    );

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (let i = 0; i < autoScatter.count; i++) {
      autoScatter.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      approx(pos.y, heightAt(pos.x, pos.z), 0.05, `instance ${i} grounded on terrain`);
    }
  });

  it('accelerates static collider orbit avoidance, rebuilds on setColliders, and auto-falls back on dynamic collider motion', () => {
    // Subdivided wall at z = 5 (front face at z = 4.9)
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(12, 6, 0.2, 24, 12, 1),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    wall.position.set(0, 2, 5);
    wall.updateMatrixWorld(true);

    const camFast = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
    camFast.position.set(0, 2, 10);
    const orbitFast = createObstacleSafeOrbit(camFast, createMockDomElement(), {
      target: { x: 0, y: 2, z: 0 },
      colliders: [wall],
      clearance: 0.45,
      accelerateColliders: true,
    });

    const camRef = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
    camRef.position.set(0, 2, 10);
    const orbitRef = createObstacleSafeOrbit(camRef, createMockDomElement(), {
      target: { x: 0, y: 2, z: 0 },
      colliders: [wall],
      clearance: 0.45,
      accelerateColliders: false,
    });

    orbitFast.update();
    orbitRef.update();
    approx(camFast.position.z, 4.45, 1e-3, 'accelerated collision pull matches exact wall face');
    approx(camFast.position.z, camRef.position.z, 1e-4, 'accelerated matches Raycaster reference');

    // Dynamic transform mutation WITHOUT calling setColliders():
    // move wall closer to z = 3 (front face at z = 2.9 -> expected camera z = 2.45)
    wall.position.set(0, 2, 3);
    camFast.position.set(0, 2, 10);
    orbitFast.update();
    approx(
      camFast.position.z,
      2.45,
      1e-3,
      'dynamic collider move automatically falls back to Raycaster without stale hits',
    );

    // Calling setColliders rebuilds the index at the new location (z = 6 -> face 5.9 -> camera 5.45)
    wall.position.set(0, 2, 6);
    orbitFast.setColliders([wall]);
    camFast.position.set(0, 2, 10);
    orbitFast.update();
    approx(camFast.position.z, 5.45, 1e-3, 'setColliders rebuilds spatial index cleanly');

    // Empty collider group falls back cleanly without error
    orbitFast.setColliders([new THREE.Group()]);
    camFast.position.set(0, 2, 10);
    orbitFast.update();
    assert.ok(camFast.position.z > 9.5, 'empty collider does not obstruct camera');

    orbitFast.dispose();
    orbitRef.dispose();
  });
});
