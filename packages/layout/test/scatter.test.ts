import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { scatter, getStagecraftMeta } from '../src/index.js';

function getInstancePositions(im: THREE.InstancedMesh): THREE.Vector3[] {
  const m = new THREE.Matrix4();
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < im.count; i++) {
    im.getMatrixAt(i, m);
    out.push(new THREE.Vector3().setFromMatrixPosition(m));
  }
  return out;
}

describe('scatter()', () => {
  it('is 100% deterministic for identical seeds and enforces Poisson minSpacing', () => {
    const template = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1, 6));
    const bounds = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };

    const a = scatter(template, bounds, {
      count: 60,
      minSpacing: 1.8,
      seed: 'pine-forest-42',
      scaleRange: [0.8, 1.3],
    });
    const b = scatter(template, bounds, {
      count: 60,
      minSpacing: 1.8,
      seed: 'pine-forest-42',
      scaleRange: [0.8, 1.3],
    });

    assert.ok(a instanceof THREE.InstancedMesh);
    assert.ok(b instanceof THREE.InstancedMesh);
    assert.ok(a.count > 20, `expected plenty of instances, got ${a.count}`);
    assert.equal(a.count, b.count);
    assert.deepEqual(
      Array.from(a.instanceMatrix.array),
      Array.from(b.instanceMatrix.array),
      'identical seeds must produce bit-for-bit identical instance matrices',
    );

    const pts = getInstancePositions(a);
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x;
        const dz = pts[i].z - pts[j].z;
        const dist = Math.hypot(dx, dz);
        assert.ok(
          dist >= 1.8 - 1e-5,
          `pair (${i},${j}) violated minSpacing: ${dist} < 1.8`,
        );
      }
    }
  });

  it('respects avoid AABBs and avoidSplines clearance', () => {
    const template = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4));
    const bounds = { minX: -12, maxX: 12, minZ: -12, maxZ: 12 };

    // Obstacle box covering X:[-3, 3], Z:[-3, 3]
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 6));
    cabin.position.set(0, 2, 0);

    // Curved river/road spline running along X from -12 to +12 at z = 6
    const roadCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-12, 0, 6),
      new THREE.Vector3(-4, 0, 7),
      new THREE.Vector3(4, 0, 5),
      new THREE.Vector3(12, 0, 6),
    ]);
    const roadRadius = 2.2;

    const inst = scatter(template, bounds, {
      count: 150,
      minSpacing: 1.2,
      seed: 99,
      avoid: [cabin],
      avoidSplines: [{ curve: roadCurve, radius: roadRadius }],
    });

    assert.ok(inst instanceof THREE.InstancedMesh);
    assert.ok(inst.count > 30, `expected instances around obstacles, got ${inst.count}`);

    const sampleRoadPts = roadCurve.getPoints(400);
    const pts = getInstancePositions(inst);
    for (const p of pts) {
      const insideCabin = p.x >= -3 && p.x <= 3 && p.z >= -3 && p.z <= 3;
      assert.equal(insideCabin, false, `instance (${p.x}, ${p.z}) entered avoid AABB`);

      let minDistToRoad = Infinity;
      for (const rp of sampleRoadPts) {
        const d = Math.hypot(p.x - rp.x, p.z - rp.z);
        if (d < minDistToRoad) minDistToRoad = d;
      }
      assert.ok(
        minDistToRoad >= roadRadius - 0.05,
        `instance (${p.x}, ${p.z}) too close to road spline: ${minDistToRoad}`,
      );
    }
  });

  it('grounds on sloped terrain, filters by slopeRange, and supports multi-mesh Group templates', () => {
    // Terrain with two halves: x < 0 flat (0 deg), x > 0 steep cliff (45 deg)
    const flatHalf = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    flatHalf.position.set(-5, 1.0, 0);

    const steepHalf = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    steepHalf.rotation.z = Math.PI / 4; // 45 degrees
    steepHalf.position.set(5, 1.0, 0);

    const terrain = new THREE.Group();
    terrain.name = 'valley_terrain';
    terrain.add(flatHalf, steepHalf);
    terrain.updateMatrixWorld(true);

    // Multi-mesh GLTF-style tree template (trunk + canopy)
    const treeTemplate = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 2, 6));
    trunk.name = 'trunk';
    trunk.position.y = 1.0; // bottom at y = 0
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1, 2, 6));
    canopy.name = 'canopy';
    canopy.position.y = 2.5;
    treeTemplate.add(trunk, canopy);

    const result = scatter(treeTemplate, new THREE.Box3(
      new THREE.Vector3(-9.5, 0, -9.5),
      new THREE.Vector3(9.5, 10, 9.5),
    ), {
      count: 40,
      minSpacing: 1.5,
      seed: 7,
      surface: terrain,
      slopeRange: [0, 15],
      sink: 0.1,
      role: 'foliage',
    });

    assert.ok(result instanceof THREE.Group, 'multi-mesh template returns Group');
    assert.equal(result.children.length, 2);

    const trunkIM = result.children[0] as THREE.InstancedMesh;
    const canopyIM = result.children[1] as THREE.InstancedMesh;
    assert.ok(trunkIM instanceof THREE.InstancedMesh);
    assert.ok(canopyIM instanceof THREE.InstancedMesh);
    assert.ok(trunkIM.count > 10, `expected trees on flat half, got ${trunkIM.count}`);
    assert.equal(trunkIM.count, canopyIM.count);

    // Every tree must be on the flat half (x <= 0) and seated at y = 1.0 - 0.1 = 0.9
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (let i = 0; i < trunkIM.count; i++) {
      trunkIM.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      assert.ok(pos.x <= 0.01, `steep slope tree leaked at x=${pos.x}`);
      // trunk center is at y = 1.0 above tree base => base at 0.9 => trunk center at 1.9
      assert.ok(Math.abs(pos.y - 1.9) < 1e-3, `expected trunk y=1.9, got ${pos.y}`);
    }

    const meta = getStagecraftMeta(result);
    assert.equal(meta?.role, 'foliage');
    assert.deepEqual(meta?.relation, {
      kind: 'embeddedIn',
      targetName: 'valley_terrain',
      depth: 0.1,
    });
  });

  it('supports duck-typed Box3/Box2 bounds and cross-realm isMesh templates without instanceof', () => {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.5));
    // Simulate a mesh coming from a separate Three.js instance (fails `instanceof THREE.Mesh`)
    const foreignMesh = Object.assign(Object.create(THREE.Object3D.prototype), {
      isMesh: true,
      geometry: base.geometry,
      material: base.material,
      castShadow: false,
      receiveShadow: false,
      matrixWorld: new THREE.Matrix4(),
      children: [],
      userData: {},
      updateWorldMatrix() {},
      traverse(cb: (o: THREE.Object3D) => void) {
        cb(this as unknown as THREE.Object3D);
      },
    }) as unknown as THREE.Object3D;

    const foreignBox3 = {
      isBox3: true,
      min: { x: -4, y: 1.5, z: -4 },
      max: { x: 4, y: 5, z: 4 },
    } as unknown as THREE.Box3;

    const out = scatter(foreignMesh, foreignBox3, {
      count: 10,
      minSpacing: 1.5,
      seed: 123,
    });
    assert.equal((out as THREE.InstancedMesh).isInstancedMesh, true);
    assert.ok((out as THREE.InstancedMesh).count > 0);
  });
});
