import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { scatter, getStageblockMeta } from '../src/index.js';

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

    const meta = getStageblockMeta(result);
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

  it('filters submerged seabeds and high peaks via heightRange without exhausting narrow bands', () => {
    // Sloped coastal terrain across x in [-20, 20]:
    // y(x) = (x + 8) * 0.5 -> seabed y=-6 at x=-20, waterline y=0 at x=-8, peak y=+14 at x=+20.
    // Only x in [-7, 1] (20% of total area) lies inside heightRange [0.5, 4.5].
    const geo = new THREE.PlaneGeometry(40, 20, 40, 20).rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      posAttr.setY(i, (x + 8) * 0.5);
    }
    geo.computeVertexNormals();
    const coastalTerrain = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    coastalTerrain.name = 'coastal_terrain';
    coastalTerrain.updateMatrixWorld(true);

    // Template with bottom at y=0 so instance matrix Y equals exact ground elevation
    const boxGeo = new THREE.BoxGeometry(0.4, 1, 0.4);
    boxGeo.translate(0, 0.5, 0);
    const template = new THREE.Mesh(boxGeo);

    const inst = scatter(
      template,
      { minX: -19.5, maxX: 19.5, minZ: -9.5, maxZ: 9.5 },
      {
        count: 45,
        minSpacing: 1.2,
        seed: 'coastal-height-filter',
        surface: coastalTerrain,
        heightRange: [0.5, 4.5],
      },
    );

    assert.ok(inst instanceof THREE.InstancedMesh);
    assert.ok(
      inst.count >= 25,
      `expected narrow coastal band to populate reliably, got ${inst.count}`,
    );

    const pts = getInstancePositions(inst);
    for (const p of pts) {
      assert.ok(
        p.y >= 0.5 - 1e-4,
        `submerged point leaked below minY=0.5: y=${p.y} at x=${p.x}`,
      );
      assert.ok(
        p.y <= 4.5 + 1e-4,
        `peak point leaked above maxY=4.5: y=${p.y} at x=${p.x}`,
      );
    }

    // Fallback baseY check when no surface is provided (inclusive boundaries)
    const submergedBounds = new THREE.Box3(
      new THREE.Vector3(-5, -2, -5),
      new THREE.Vector3(5, 5, 5),
    );
    const rejected = scatter(template, submergedBounds, {
      count: 10,
      minSpacing: 1.0,
      seed: 11,
      heightRange: [0, 5],
    });
    assert.ok(rejected instanceof THREE.InstancedMesh);
    assert.equal(rejected.count, 0, 'fallback baseY=-2 must be rejected by heightRange [0, 5]');

    const inclusive = scatter(template, submergedBounds, {
      count: 10,
      minSpacing: 1.0,
      seed: 11,
      heightRange: [-2, 5],
    });
    assert.ok(inclusive instanceof THREE.InstancedMesh);
    assert.ok(inclusive.count > 0, 'inclusive minY=-2 should accept fallback baseY=-2');
  });

  it('excludes sheer cliffs via maxSlopeDeg standalone and combined with slopeRange', () => {
    const gentleRad = (20 * Math.PI) / 180;
    const cliffRad = (65 * Math.PI) / 180;

    // Zone 1: x in [-15, -5], 0 deg flat meadow
    const flatZone = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    flatZone.position.set(-10, 0, 0);

    // Zone 2: x in [-5, 5], 20 deg gentle hillside
    const gentleZone = new THREE.Mesh(
      new THREE.PlaneGeometry(10 / Math.cos(gentleRad), 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    gentleZone.rotation.z = gentleRad;
    gentleZone.position.set(0, 2, 0);

    // Zone 3: x in [5, 15], 65 deg sheer cliff face
    const cliffZone = new THREE.Mesh(
      new THREE.PlaneGeometry(10 / Math.cos(cliffRad), 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    cliffZone.rotation.z = cliffRad;
    cliffZone.position.set(10, 12, 0);

    const terrain = new THREE.Group();
    terrain.name = 'cliff_coast';
    terrain.add(flatZone, gentleZone, cliffZone);
    terrain.updateMatrixWorld(true);

    const template = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1, 6));
    const bounds = { minX: -14.5, maxX: 14.5, minZ: -9.5, maxZ: 9.5 };

    // 1. Standalone maxSlopeDeg=25: allows flat (0 deg) and gentle (20 deg), rejects cliff (65 deg)
    const standalone = scatter(template, bounds, {
      count: 60,
      minSpacing: 1.4,
      seed: 'slope-standalone',
      surface: terrain,
      maxSlopeDeg: 25,
    });
    assert.ok(standalone instanceof THREE.InstancedMesh);
    assert.ok(standalone.count >= 30, `expected instances on flat+gentle zones, got ${standalone.count}`);

    const standalonePts = getInstancePositions(standalone);
    let flatCount = 0;
    let gentleCount = 0;
    for (const p of standalonePts) {
      assert.ok(p.x <= 5.01, `sheer cliff leaked at x=${p.x}`);
      if (p.x < -5) flatCount++;
      else gentleCount++;
    }
    assert.ok(flatCount > 0, 'expected instances on 0 deg flat meadow');
    assert.ok(gentleCount > 0, 'expected instances on 20 deg gentle hillside');

    // 2. Combined slopeRange=[10, 80] + maxSlopeDeg=30 -> effective [10, 30]
    // Excludes flat (0 deg < 10) AND cliff (65 deg > 30); only gentle hillside (-5..5) survives
    const combined = scatter(template, bounds, {
      count: 40,
      minSpacing: 1.4,
      seed: 'slope-combined',
      surface: terrain,
      slopeRange: [10, 80],
      maxSlopeDeg: 30,
    });
    assert.ok(combined instanceof THREE.InstancedMesh);
    assert.ok(combined.count >= 20, `expected instances on gentle hillside only, got ${combined.count}`);

    for (const p of getInstancePositions(combined)) {
      assert.ok(
        p.x >= -5.01 && p.x <= 5.01,
        `point outside [10, 30] deg gentle zone leaked at x=${p.x}`,
      );
    }

    // 3. Disjoint slopeRange=[30, 80] + maxSlopeDeg=20 -> effective [30, 20] yields 0 cleanly
    const disjoint = scatter(template, bounds, {
      count: 20,
      minSpacing: 1.4,
      seed: 'slope-disjoint',
      surface: terrain,
      slopeRange: [30, 80],
      maxSlopeDeg: 20,
    });
    assert.ok(disjoint instanceof THREE.InstancedMesh);
    assert.equal(disjoint.count, 0, 'disjoint slopeRange + maxSlopeDeg must return 0 instances');
  });

  it('forwards customDepthMaterial and customDistanceMaterial onto generated InstancedMesh(es)', () => {
    const bounds = { minX: -4, maxX: 4, minZ: -4, maxZ: 4 };
    const customDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    const customDist = new THREE.MeshDistanceMaterial();

    const singleTemplate = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshStandardMaterial(),
    );
    singleTemplate.customDepthMaterial = customDepth;
    singleTemplate.customDistanceMaterial = customDist;

    const singleOut = scatter(singleTemplate, bounds, {
      count: 4,
      minSpacing: 1.0,
      seed: 'depth-single',
    });
    assert.ok(singleOut instanceof THREE.InstancedMesh);
    assert.equal(singleOut.customDepthMaterial, customDepth);
    assert.equal(singleOut.customDistanceMaterial, customDist);

    const groupTemplate = new THREE.Group();
    const cardA = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
    cardA.name = 'card_a';
    cardA.customDepthMaterial = customDepth;
    const cardB = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), new THREE.MeshStandardMaterial());
    cardB.name = 'trunk_b';
    groupTemplate.add(cardA, cardB);

    const groupOut = scatter(groupTemplate, bounds, {
      count: 4,
      minSpacing: 1.0,
      seed: 'depth-group',
    });
    assert.ok(groupOut instanceof THREE.Group);
    assert.equal(groupOut.children.length, 2);
    const outA = groupOut.children[0] as THREE.InstancedMesh;
    const outB = groupOut.children[1] as THREE.InstancedMesh;
    assert.equal(outA.customDepthMaterial, customDepth);
    assert.equal(outB.customDepthMaterial, undefined);
  });
});
