import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  place,
  align,
  span,
  embed,
  getStageblockMeta,
  setStageblockMeta,
} from '../src/index.js';

function approx(actual: number, expected: number, eps = 1e-4, msg?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ?? 'approx'}: expected ${expected} ± ${eps}, got ${actual}`,
  );
}

function makeFlatFloor(size = 20, y = 0, name = 'floor'): THREE.Mesh {
  const geom = new THREE.PlaneGeometry(size, size);
  geom.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
  mesh.position.y = y;
  mesh.name = name;
  mesh.updateMatrixWorld(true);
  return mesh;
}

/**
 * Creates a tilted plane passing through the origin whose height is
 * y(x) = x * tan(angleRad), sloping upward along +X.
 */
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

describe('StageblockMeta helpers', () => {
  it('reads, sets, and merges userData.stageblock metadata cleanly', () => {
    const obj = new THREE.Object3D();
    assert.equal(getStageblockMeta(obj), undefined);

    setStageblockMeta(obj, { role: 'hero', boundsShape: 'cylinder', anchors: { top: [0, 2, 0] } });
    setStageblockMeta(obj, {
      allowFloat: false,
      excludeFromGtao: true,
      anchors: { base: [0, 0, 0] },
    });

    const meta = getStageblockMeta(obj);
    assert.deepEqual(meta, {
      role: 'hero',
      boundsShape: 'cylinder',
      allowFloat: false,
      excludeFromGtao: true,
      anchors: { top: [0, 2, 0], base: [0, 0, 0] },
    });
  });
});

describe('place().on()', () => {
  it('grounds a box flush onto a flat surface with x, z, sink, inset, and metadata', () => {
    const floor = makeFlatFloor(10, 2.5, 'stone_floor');
    const crate = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1));
    crate.position.set(0, 10, 0);

    place(crate).on(floor, { x: 2, z: -1, sink: 0.05, role: 'prop' });

    const box = new THREE.Box3().setFromObject(crate);
    const center = box.getCenter(new THREE.Vector3());
    approx(center.x, 2, 1e-4, 'center.x');
    approx(center.z, -1, 1e-4, 'center.z');
    approx(box.min.y, 2.45, 1e-4, 'bottom seated at floor.y - sink');

    const meta = getStageblockMeta(crate);
    assert.equal(meta?.role, 'prop');
    assert.deepEqual(meta?.relation, {
      kind: 'groundedOn',
      targetName: 'stone_floor',
      sink: 0.05,
    });

    // Inset clamps footprint inside the 10x10 floor ([-5, 5]) with 0.5m inset + 0.5m half-width => [-4, 4]
    place(crate).on(floor, { x: 10, z: -10, inset: 0.5 });
    const clampedBox = new THREE.Box3().setFromObject(crate);
    approx(clampedBox.max.x, 4.5, 1e-4, 'inset max.x');
    approx(clampedBox.min.z, -4.5, 1e-4, 'inset min.z');
  });

  it('grounds accurately on sloped terrain and blends up-vector with alignNormal', () => {
    const angleDeg = 30;
    const rad = (angleDeg * Math.PI) / 180;
    const slope = makeSlopedRamp(angleDeg, 40, 'hillside');

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2, 0.4));
    post.rotation.y = Math.PI / 4; // preserve yaw
    const targetX = 4;
    const expectedSurfaceY = targetX * Math.tan(rad);

    place(post).on(slope, { x: targetX, z: 2, alignNormal: 1.0, role: 'support' });

    const box = new THREE.Box3().setFromObject(post);
    approx(box.min.y, expectedSurfaceY, 1e-3, 'grounded bottom on slope');

    // Verify object world up aligns with slope normal (-sin(rad), cos(rad), 0)
    const worldQuat = new THREE.Quaternion();
    post.getWorldQuaternion(worldQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(worldQuat).normalize();
    const expectedNormal = new THREE.Vector3(-Math.sin(rad), Math.cos(rad), 0);
    approx(up.dot(expectedNormal), 1.0, 1e-4, 'up aligned to slope normal');

    // Verify partial blend alignNormal: 0.5
    const halfPost = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2, 0.4));
    place(halfPost).on(slope, { x: targetX, z: 0, alignNormal: 0.5 });
    const halfUp = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(halfPost.getWorldQuaternion(new THREE.Quaternion()))
      .normalize();
    const expectedHalf = new THREE.Vector3(0, 1, 0)
      .lerp(expectedNormal, 0.5)
      .normalize();
    approx(halfUp.dot(expectedHalf), 1.0, 1e-4, 'half normal blend');
  });

  it('falls back to surface Box3 max.y when ray misses and handles parented objects', () => {
    const table = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2));
    table.position.set(0, 0.5, 0); // max.y = 1.0
    table.name = 'table';

    const parent = new THREE.Group();
    parent.position.set(5, 3, -2);
    const cup = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.2));
    parent.add(cup);

    // Off the edge of table (x=50) triggers Box3 max.y fallback cleanly
    place(cup).on(table, { x: 50, z: 50 });
    const cupBox = new THREE.Box3().setFromObject(cup);
    approx(cupBox.min.y, 1.0, 1e-4, 'fallback max.y in world space');
  });

  it('supports anchor: "origin" for asymmetric architectural piers and preserves boundsShape', () => {
    const floor = makeFlatFloor(12, 0, 'atrium_floor');
    // Asymmetric L-shaped pier whose authored pivot is at (0, 0, 0) while geometry extends [+0.2, +2.2] in X
    const pier = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(2.0, 4.0, 0.8));
    shaft.position.set(1.2, 2.0, 0);
    pier.add(shaft);

    place(pier).on(floor, {
      x: 3.0,
      z: -1.5,
      anchor: 'origin',
      role: 'support',
      boundsShape: 'cylinder',
    });

    const worldPos = pier.getWorldPosition(new THREE.Vector3());
    const box = new THREE.Box3().setFromObject(pier);
    approx(worldPos.x, 3.0, 1e-4, 'authored origin.x aligned');
    approx(worldPos.z, -1.5, 1e-4, 'authored origin.z aligned');
    approx(box.min.y, 0.0, 1e-4, 'bottom grounded flush');
    approx(box.min.x, 3.2, 1e-4, 'asymmetric geometry offset preserved');
    assert.equal(getStageblockMeta(pier)?.boundsShape, 'cylinder');

    // Inset clamping with anchor: "origin" keeps asymmetric max.x inside floor [-6, 6] with 0.5m inset (max.x <= 5.5)
    place(pier).on(floor, { x: 5.0, z: 0, inset: 0.5, anchor: 'origin' });
    const clampedBox = new THREE.Box3().setFromObject(pier);
    approx(clampedBox.max.x, 5.5, 1e-4, 'asymmetric inset clamps max.x cleanly');
  });
});

describe('align().against()', () => {
  it('aligns cleanly against all 6 sides with anti-z-fighting margin and preserves orthogonal axes', () => {
    const target = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    target.position.set(0, 1, 0); // X:[-1,1], Y:[0,2], Z:[-1,1]
    target.name = 'pedestal';

    const sides = [
      { side: 'right' as const, check: (b: THREE.Box3) => approx(b.min.x, 1.001, 1e-5) },
      { side: 'left' as const, check: (b: THREE.Box3) => approx(b.max.x, -1.001, 1e-5) },
      { side: 'top' as const, check: (b: THREE.Box3) => approx(b.min.y, 2.001, 1e-5) },
      { side: 'bottom' as const, check: (b: THREE.Box3) => approx(b.max.y, -0.001, 1e-5) },
      { side: 'front' as const, check: (b: THREE.Box3) => approx(b.min.z, 1.001, 1e-5) },
      { side: 'back' as const, check: (b: THREE.Box3) => approx(b.max.z, -1.001, 1e-5) },
    ];

    for (const { side, check } of sides) {
      const prop = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
      prop.position.set(3, 4, 5);
      align(prop).against(target, { side, role: 'prop' });

      const box = new THREE.Box3().setFromObject(prop);
      check(box);
      assert.deepEqual(getStageblockMeta(prop)?.relation, {
        kind: 'alignedTo',
        targetName: 'pedestal',
        side,
      });
    }

    // Explicit margin & orthogonal axis preservation
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 0.4));
    bench.position.set(0.75, 0.25, 10);
    align(bench).against(target, { side: 'front', margin: 0.2 });
    const benchBox = new THREE.Box3().setFromObject(bench);
    approx(benchBox.min.z, 1.2, 1e-5, 'custom margin');
    approx(benchBox.getCenter(new THREE.Vector3()).x, 0.75, 1e-5, 'x preserved');
    approx(benchBox.getCenter(new THREE.Vector3()).y, 0.25, 1e-5, 'y preserved');
  });
});

describe('span().between()', () => {
  it('positions midpoint, orients upright along A->B, scales to fit with pad, and writes metadata', () => {
    const pierA = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1));
    pierA.position.set(-4, 2, 0);
    pierA.name = 'pier_a';

    const pierB = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1));
    pierB.position.set(4, 2, 6);
    pierB.name = 'pier_b';
    // distance = sqrt(8^2 + 6^2) = 10

    const beam = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 0.5));
    span(beam).between(pierA, pierB, {
      axis: 'x',
      pad: 0.5,
      scaleToFit: true,
      role: 'support',
    });

    const center = new THREE.Box3().setFromObject(beam).getCenter(new THREE.Vector3());
    approx(center.x, 0, 1e-4, 'midpoint.x');
    approx(center.y, 2, 1e-4, 'midpoint.y');
    approx(center.z, 3, 1e-4, 'midpoint.z');

    // Length should be 10 - 2*0.5 = 9, base length = 2 => scale.x = 4.5
    approx(beam.scale.x, 4.5, 1e-4, 'scaleToFit with pad');

    // Local +X points along A->B (0.8, 0, 0.6), local +Y stays upright (0, 1, 0)
    const q = beam.getWorldQuaternion(new THREE.Quaternion());
    const dirX = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const dirY = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    approx(dirX.x, 0.8, 1e-4);
    approx(dirX.z, 0.6, 1e-4);
    approx(dirY.y, 1.0, 1e-4, 'beam remains upright');

    assert.deepEqual(getStageblockMeta(beam)?.relation, {
      kind: 'spannedBetween',
      targetA: 'pier_a',
      targetB: 'pier_b',
    });

    // Reverse (-X) span must also stay upright (not flipped upside down)
    const revBeam = new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 0.5));
    span(revBeam).between(
      new THREE.Object3D().translateX(5),
      new THREE.Object3D().translateX(-5),
      { axis: 'x' },
    );
    const revUp = new THREE.Vector3(0, 1, 0).applyQuaternion(revBeam.quaternion);
    approx(revUp.y, 1.0, 1e-4, 'reverse span stays upright');
  });
});

describe('embed().into()', () => {
  it('embeds organic objects into sloped terrain by exact depth and records embeddedIn metadata', () => {
    const slope = makeSlopedRamp(20, 40, 'ridge');
    const rad = (20 * Math.PI) / 180;
    const boulder = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 12));

    embed(boulder).into(slope, {
      x: 3,
      z: -2,
      depth: 0.4,
      alignNormal: 0.6,
      role: 'prop',
    });

    const expectedSurfaceY = 3 * Math.tan(rad);
    const box = new THREE.Box3().setFromObject(boulder);
    approx(box.min.y, expectedSurfaceY - 0.4, 1e-3, 'embedded by exact depth');

    const meta = getStageblockMeta(boulder);
    assert.equal(meta?.role, 'prop');
    assert.deepEqual(meta?.relation, {
      kind: 'embeddedIn',
      targetName: 'ridge',
      depth: 0.4,
    });
  });
});
