import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const GEO_TS_PATH = path.join(REPO_ROOT, 'registry', 'blocks', 'geo.ts');

async function resolveThreeDir(): Promise<string> {
  const candidates = [
    path.join(REPO_ROOT, 'packages', 'layout', 'node_modules', 'three'),
    path.join(REPO_ROOT, 'node_modules', 'three'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'package.json'));
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(`Could not locate three package in: ${candidates.join(', ')}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ThreeNs = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GeoNs = any;

function assertValidGeometry(
  THREE: ThreeNs,
  geo: ThreeNs,
  label: string,
  opts: { allowEmpty?: boolean } = {},
): void {
  assert.ok(geo && geo.isBufferGeometry, `${label}: expected BufferGeometry`);
  const index = geo.getIndex();
  assert.ok(index !== null, `${label}: expected indexed geometry (index !== null)`);

  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  assert.ok(pos, `${label}: missing position attribute`);
  assert.ok(norm, `${label}: missing normal attribute`);
  assert.ok(uv, `${label}: missing uv attribute`);
  assert.equal(norm.count, pos.count, `${label}: normal count mismatch`);
  assert.equal(uv.count, pos.count, `${label}: uv count mismatch`);

  if (opts.allowEmpty && pos.count === 0) {
    assert.equal(index.count, 0, `${label}: expected empty index when position is empty`);
    return;
  }

  assert.ok(pos.count > 0, `${label}: expected non-empty position`);
  assert.ok(index.count > 0 && index.count % 3 === 0, `${label}: expected valid triangle indices`);

  for (const [attrName, attr] of [
    ['position', pos],
    ['normal', norm],
    ['uv', uv],
  ] as const) {
    for (let i = 0; i < attr.array.length; i++) {
      assert.ok(
        Number.isFinite(attr.array[i]),
        `${label}: non-finite value at ${attrName}[${i}]=${attr.array[i]}`,
      );
    }
  }

  geo.computeBoundingBox();
  const box = geo.boundingBox;
  assert.ok(box && !box.isEmpty(), `${label}: expected non-empty boundingBox`);
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(
    Number.isFinite(size.x) && Number.isFinite(size.y) && Number.isFinite(size.z),
    `${label}: non-finite bounding box size`,
  );
  assert.ok(
    size.x > 1e-4 && size.y > 1e-4 && size.z > 1e-4,
    `${label}: collapsed bounding box size (${size.x}, ${size.y}, ${size.z})`,
  );
}

function assertValidObject(
  THREE: ThreeNs,
  obj: ThreeNs,
  label: string,
  opts: { grounded?: boolean } = {},
): void {
  const meshes: ThreeNs[] = [];
  obj.traverse((child: ThreeNs) => {
    if (child.isMesh) meshes.push(child);
  });
  assert.ok(meshes.length > 0, `${label}: expected at least 1 mesh`);
  for (let i = 0; i < meshes.length; i++) {
    assertValidGeometry(THREE, meshes[i].geometry, `${label}.mesh[${i}]`);
  }
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  assert.ok(!box.isEmpty(), `${label}: expected non-empty Box3`);
  if (opts.grounded) {
    assert.ok(
      Math.abs(box.min.y) < 1e-4,
      `${label}: expected grounded min.y === 0, got ${box.min.y}`,
    );
  }
}

describe('registry/blocks/geo.ts procedural geometry builders', () => {
  let tmpDir = '';
  let THREE: ThreeNs;
  let geo: GeoNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-geo-test-'));
    const threeSrcDir = await resolveThreeDir();
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
    await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'stageblock-geo-harness', private: true, type: 'module' }) + '\n',
      'utf8',
    );

    const geoTsSource = await fs.readFile(GEO_TS_PATH, 'utf8');
    const transpiled = ts.transpileModule(geoTsSource, {
      fileName: 'geo.ts',
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        strict: true,
      },
    });
    const diagErrors = (transpiled.diagnostics ?? []).filter(
      (d) => d.category === ts.DiagnosticCategory.Error,
    );
    assert.equal(diagErrors.length, 0, `Unexpected TS diagnostics: ${JSON.stringify(diagErrors)}`);

    const outJsPath = path.join(tmpDir, 'geo.mjs');
    await fs.writeFile(outJsPath, transpiled.outputText, 'utf8');

    const threeEntryUrl = pathToFileURL(
      path.join(tmpDir, 'node_modules', 'three', 'build', 'three.module.js'),
    ).href;
    THREE = await import(threeEntryUrl);
    geo = await import(pathToFileURL(outJsPath).href);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('builds valid indexed, grounded arches across all 5 styles with keystone/piers/bevel', () => {
    const styles = ['semicircular', 'pointed', 'segmental', 'horseshoe', 'tudor'] as const;
    for (const style of styles) {
      const archGeo = geo.createArchGeometry({ style, span: 2.2, height: 3.0, bevel: 0.02 });
      assertValidGeometry(THREE, archGeo, `archGeo_${style}`);
      assert.ok(
        Math.abs(archGeo.boundingBox.min.y) < 1e-4,
        `archGeo_${style}: expected min.y === 0, got ${archGeo.boundingBox.min.y}`,
      );

      const archGroup = geo.createArch({
        style,
        span: 2.2,
        height: 3.0,
        includeKeystone: true,
        includePiers: true,
      });
      assertValidObject(THREE, archGroup, `archGroup_${style}`, { grounded: true });
      assert.equal(archGroup.userData.stageblock?.role, 'support');
    }

    const noKeyNoPier = geo.createArch({
      style: 'semicircular',
      includeKeystone: false,
      includePiers: false,
      bevel: 0,
    });
    assertValidObject(THREE, noKeyNoPier, 'arch_noKeyNoPier', { grounded: true });
    assert.equal(noKeyNoPier.children.length, 1);
  });

  it('builds all 7 molding profiles, preserves explicit 3D paths, closes mitered loops, and deduplicates coincident points', () => {
    const profiles = [
      'cornice',
      'crown',
      'baseboard',
      'dado',
      'ogee',
      'cavetto',
      'torus-plinth',
    ] as const;

    for (const profile of profiles) {
      const pts = geo.getMoldingProfile(profile, 0.2, 0.25, 12);
      assert.ok(Array.isArray(pts) && pts.length >= 4, `Expected profile points for ${profile}`);

      const mGeo = geo.createMoldingGeometry({ profile, length: 3.2 });
      assertValidGeometry(THREE, mGeo, `molding_linear_${profile}`);
      assert.ok(
        Math.abs(mGeo.boundingBox.min.y) < 1e-4,
        `molding_linear_${profile}: expected min.y === 0, got ${mGeo.boundingBox.min.y}`,
      );

      const mesh = geo.createMolding({ profile, length: 2.0 });
      assertValidObject(THREE, mesh, `molding_mesh_${profile}`, { grounded: true });
    }

    // Explicit 3D path preserves caller coordinates (at y = 3.5) and deduplicates coincident points
    const explicitPath = [
      new THREE.Vector3(10, 3.5, 5),
      new THREE.Vector3(10, 3.5, 5), // coincident duplicate
      new THREE.Vector3(14, 3.5, 5),
      new THREE.Vector3(14, 3.5, 9),
      new THREE.Vector3(10, 3.5, 9),
    ];
    const closedLoopGeo = geo.createMoldingGeometry({
      profile: 'crown',
      path: explicitPath,
      closed: true,
      width: 0.18,
      height: 0.24,
    });
    assertValidGeometry(THREE, closedLoopGeo, 'molding_closed_explicit');
    assert.ok(
      closedLoopGeo.boundingBox.min.x >= 9.4 && closedLoopGeo.boundingBox.max.x <= 14.6,
      `Expected preserved X bounds near [10, 14], got [${closedLoopGeo.boundingBox.min.x}, ${closedLoopGeo.boundingBox.max.x}]`,
    );
    assert.ok(
      Math.abs(closedLoopGeo.boundingBox.min.y - 3.5) < 1e-4,
      `Expected preserved min.y === 3.5, got ${closedLoopGeo.boundingBox.min.y}`,
    );

    // Curve path
    const curveGeo = geo.createMoldingGeometry({
      profile: 'ogee',
      path: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(1, 1.5, 1),
        new THREE.Vector3(2, 1.2, 0),
      ]),
    });
    assertValidGeometry(THREE, curveGeo, 'molding_curve');
  });

  it('builds spline sweeps across all 5 profile kinds + Vector2[], taper, twistRad, and capEnds', () => {
    const verticalInflectionPath = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1.2, 0),
      new THREE.Vector3(0.5, 2.2, 0.3),
      new THREE.Vector3(0.5, 3.2, -0.2),
    ];

    const profileSpecs = [
      { kind: 'circle', radius: 0.1 },
      { kind: 'rect', width: 0.2, height: 0.14 },
      { kind: 'chamfer-rect', width: 0.22, height: 0.16, bevel: 0.03 },
      { kind: 'star', radius: 0.15, innerRadius: 0.07, sides: 5 },
      { kind: 'ribbed', radius: 0.12, ribs: 8 },
    ] as const;

    for (const profile of profileSpecs) {
      const sGeo = geo.createSplineSweepGeometry({
        path: verticalInflectionPath,
        profile,
        tubularSegments: 24,
        taper: 0.5,
        twistRad: Math.PI,
        capEnds: true,
      });
      assertValidGeometry(THREE, sGeo, `sweep_${profile.kind}`);
    }

    // Custom Vector2[] profile + callback taper + capEnds comparison
    const customTri = [
      new THREE.Vector2(-0.1, -0.1),
      new THREE.Vector2(0.1, -0.1),
      new THREE.Vector2(0, 0.15),
    ];
    const capped = geo.createSplineSweepGeometry({
      path: verticalInflectionPath,
      profile: customTri,
      taper: (t: number) => 1 - 0.4 * t,
      capEnds: true,
    });
    const uncapped = geo.createSplineSweepGeometry({
      path: verticalInflectionPath,
      profile: customTri,
      taper: (t: number) => 1 - 0.4 * t,
      capEnds: false,
    });
    assertValidGeometry(THREE, capped, 'sweep_custom_capped');
    assertValidGeometry(THREE, uncapped, 'sweep_custom_uncapped');
    assert.ok(capped.index.count > uncapped.index.count, 'Capped sweep must have more triangles than uncapped');

    const sweepMesh = geo.createSplineSweep({
      path: [
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(0, 0, -1),
      ],
      closed: true,
      profile: { kind: 'circle', radius: 0.08 },
    });
    assertValidObject(THREE, sweepMesh, 'sweep_closed_mesh');
  });

  it('performs CSG union/subtract/intersect including disjoint AABB fast-path and non-indexed normal-less inputs', () => {
    const boxA = new THREE.BoxGeometry(2.0, 2.0, 2.0);
    const cutterMesh = new THREE.Mesh(new THREE.BoxGeometry(0.8, 3.0, 0.8));
    cutterMesh.position.set(0, 0, 0);

    const subGeo = geo.csgSubtract(boxA, cutterMesh);
    assertValidGeometry(THREE, subGeo, 'csg_centered_subtract');
    // Subtracting a centered through-pillar produces more triangles than original 12-tri cube
    assert.ok(subGeo.index.count / 3 > 12, 'Centered hole subtract should create inner walls');

    const unionGeo = geo.csgUnion(boxA, cutterMesh);
    assertValidGeometry(THREE, unionGeo, 'csg_union');
    assert.ok(unionGeo.boundingBox.max.y >= 1.49, 'Union must extend to cutter top y=1.5');

    const interGeo = geo.csgIntersect(boxA, cutterMesh);
    assertValidGeometry(THREE, interGeo, 'csg_intersect');
    assert.ok(
      interGeo.boundingBox.max.x <= 0.41 && interGeo.boundingBox.max.y <= 1.01,
      'Intersection must stay bounded by overlap [0.8 x 2.0 x 0.8]',
    );

    const csgMesh = geo.createCsgMesh('subtract', boxA, cutterMesh);
    assertValidObject(THREE, csgMesh, 'createCsgMesh');
    assert.equal(csgMesh.name, 'csg_subtract');

    // Disjoint AABB fast-path
    const farB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    farB.position.set(10, 0, 0);
    const disjointSub = geo.csgSubtract(boxA, farB);
    assertValidGeometry(THREE, disjointSub, 'csg_disjoint_subtract');
    assert.equal(disjointSub.index.count / 3, 12);

    const disjointIntersect = geo.csgIntersect(boxA, farB);
    assertValidGeometry(THREE, disjointIntersect, 'csg_disjoint_intersect', { allowEmpty: true });
    assert.equal(disjointIntersect.getAttribute('position').count, 0);

    const disjointUnion = geo.csgUnion(boxA, farB);
    assertValidGeometry(THREE, disjointUnion, 'csg_disjoint_union');
    assert.ok(disjointUnion.boundingBox.max.x >= 10.49);

    // Non-indexed + normal-less + uv-less input geometry
    const bareA = new THREE.BoxGeometry(1.5, 1.5, 1.5).toNonIndexed();
    bareA.deleteAttribute('normal');
    bareA.deleteAttribute('uv');
    const bareB = new THREE.BoxGeometry(0.8, 2.2, 0.8).toNonIndexed();
    bareB.deleteAttribute('normal');
    bareB.deleteAttribute('uv');
    const bareSub = geo.csgSubtract(bareA, bareB);
    assertValidGeometry(THREE, bareSub, 'csg_bare_nonindexed');
  });

  it('builds deterministic grounded branching trees across all 5 styles with optional foliage', () => {
    const styles = ['oak', 'pine', 'willow', 'birch', 'deadwood'] as const;
    for (const style of styles) {
      const set = geo.createBranchingTreeGeometry({ style, seed: 123, height: 5.0 });
      assertValidGeometry(THREE, set.bark, `tree_bark_${style}`);
      assert.ok(
        Math.abs(set.bark.boundingBox.min.y) < 1e-4,
        `tree_bark_${style}: expected min.y === 0, got ${set.bark.boundingBox.min.y}`,
      );
      if (style === 'deadwood') {
        assert.equal(set.foliage, null, 'deadwood style must have foliage === null');
      } else {
        assert.ok(set.foliage !== null, `${style} must have foliage geometry`);
        assertValidGeometry(THREE, set.foliage, `tree_foliage_${style}`);
      }

      const group = geo.createBranchingTree({ style, seed: 123, height: 5.0 });
      assertValidObject(THREE, group, `tree_group_${style}`, { grounded: true });
      assert.deepEqual(group.userData.stageblock, { role: 'foliage', boundsShape: 'cylinder' });
    }

    // leafClusters: false omits foliage even for oak
    const leafless = geo.createBranchingTreeGeometry({ style: 'oak', seed: 42, leafClusters: false });
    assert.equal(leafless.foliage, null);
    const leaflessGroup = geo.createBranchingTree({ style: 'oak', seed: 42, leafClusters: false });
    assert.equal(leaflessGroup.children.length, 1);

    // Determinism check: same seed -> identical buffers; different seed -> different geometry
    const run1 = geo.createBranchingTreeGeometry({ style: 'oak', seed: 777, height: 4.5 });
    const run2 = geo.createBranchingTreeGeometry({ style: 'oak', seed: 777, height: 4.5 });
    const runOther = geo.createBranchingTreeGeometry({ style: 'oak', seed: 778, height: 4.5 });

    const pos1 = run1.bark.getAttribute('position').array as Float32Array;
    const pos2 = run2.bark.getAttribute('position').array as Float32Array;
    const posOther = runOther.bark.getAttribute('position').array as Float32Array;
    assert.equal(pos1.length, pos2.length);
    for (let i = 0; i < pos1.length; i++) {
      assert.equal(pos1[i], pos2[i], `Deterministic tree vertex mismatch at ${i}`);
    }
    assert.ok(
      pos1.some((v, idx) => Math.abs(v - (posOther[idx] ?? 0)) > 1e-4),
      'Different seeds should produce distinct tree geometries',
    );
  });

  it('regression: pointed arch has symmetric X bounds, no apex spike, and symmetric rectangular pier bases', () => {
    const span = 2.4;
    const thickness = 0.36;
    const bevel = 0.02;
    const pointedGeo = geo.createArchGeometry({
      style: 'pointed',
      span,
      height: 3.2,
      thickness,
      bevel,
      includePiers: true,
    });
    assertValidGeometry(THREE, pointedGeo, 'pointed_arch_regression');
    pointedGeo.computeBoundingBox();
    const box = pointedGeo.boundingBox;

    assert.ok(
      Math.abs(box.min.x + box.max.x) < 1e-4,
      `Expected symmetric X bounds for pointed arch, got [${box.min.x}, ${box.max.x}]`,
    );
    assert.ok(
      box.max.x <= span * 0.5 + thickness + bevel + 1e-4,
      `Expected no apex spike (max.x <= ${span * 0.5 + thickness + bevel + 1e-4}), got ${box.max.x}`,
    );

    // Check pier widths at y = 0 are symmetric and equal to thickness (+ bevel tolerance)
    const pos = pointedGeo.getAttribute('position');
    let leftMinX = Infinity;
    let leftMaxX = -Infinity;
    let rightMinX = Infinity;
    let rightMaxX = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      if (y <= 0.025) {
        if (x < 0) {
          if (x < leftMinX) leftMinX = x;
          if (x > leftMaxX) leftMaxX = x;
        } else {
          if (x < rightMinX) rightMinX = x;
          if (x > rightMaxX) rightMaxX = x;
        }
      }
    }
    const leftWidth = leftMaxX - leftMinX;
    const rightWidth = rightMaxX - rightMinX;
    assert.ok(
      leftWidth >= thickness - 1e-3 && rightWidth >= thickness - 1e-3,
      `Expected full pier width >= ${thickness}, got left=${leftWidth}, right=${rightWidth}`,
    );
    assert.ok(
      Math.abs(leftWidth - rightWidth) < 1e-4,
      `Expected symmetric pier widths at y=0, got left=${leftWidth}, right=${rightWidth}`,
    );
    assert.ok(
      Math.abs(leftMinX + rightMaxX) < 1e-4 && Math.abs(leftMaxX + rightMinX) < 1e-4,
      `Expected symmetric pier X intervals, got [${leftMinX}, ${leftMaxX}] vs [${rightMinX}, ${rightMaxX}]`,
    );
  });

  it('regression: >90deg U-bend open spline sweep end-cap triangles face outward along end tangents', () => {
    const startPt = new THREE.Vector3(1, 0, 0);
    const endPt = new THREE.Vector3(-1, 0, 0);
    const curve = new THREE.CatmullRomCurve3(
      [
        startPt,
        new THREE.Vector3(0.7071, 0, 0.7071),
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(-0.7071, 0, 0.7071),
        endPt,
      ],
      false,
      'centripetal',
      0.5,
    );
    const startTangent = curve.getTangentAt(0).normalize();
    const endTangent = curve.getTangentAt(1).normalize();

    const sweepGeo = geo.createSplineSweepGeometry({
      path: curve,
      profile: { kind: 'rect', width: 0.2, height: 0.2 },
      tubularSegments: 24,
      closed: false,
      capEnds: true,
    });
    assertValidGeometry(THREE, sweepGeo, 'u_bend_sweep');

    const pos = sweepGeo.getAttribute('position');
    const norm = sweepGeo.getAttribute('normal');
    const idx = sweepGeo.getIndex();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const nA = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const triN = new THREE.Vector3();

    let startCapTris = 0;
    let endCapTris = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const i0 = idx.getX(t);
      const i1 = idx.getX(t + 1);
      const i2 = idx.getX(t + 2);
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      nA.fromBufferAttribute(norm, i0);

      e1.subVectors(b, a);
      e2.subVectors(c, a);
      triN.crossVectors(e1, e2).normalize();

      const nearStart =
        a.distanceTo(startPt) < 0.16 &&
        b.distanceTo(startPt) < 0.16 &&
        c.distanceTo(startPt) < 0.16 &&
        Math.abs(triN.dot(startTangent)) > 0.75;
      if (nearStart) {
        startCapTris++;
        const dotTri = triN.dot(startTangent);
        const dotVert = nA.dot(startTangent);
        assert.ok(dotTri < -0.75, `Start cap triangle normal should oppose startTangent, dot=${dotTri}`);
        assert.ok(dotVert < -0.75, `Start cap vertex normal should oppose startTangent, dot=${dotVert}`);
      }

      const nearEnd =
        a.distanceTo(endPt) < 0.16 &&
        b.distanceTo(endPt) < 0.16 &&
        c.distanceTo(endPt) < 0.16 &&
        Math.abs(triN.dot(endTangent)) > 0.75;
      if (nearEnd) {
        endCapTris++;
        const dotTri = triN.dot(endTangent);
        const dotVert = nA.dot(endTangent);
        assert.ok(dotTri > 0.75, `End cap triangle normal should align with endTangent, dot=${dotTri}`);
        assert.ok(dotVert > 0.75, `End cap vertex normal should align with endTangent, dot=${dotVert}`);
      }
    }
    assert.ok(startCapTris >= 2, `Expected >= 2 start cap triangles, found ${startCapTris}`);
    assert.ok(endCapTris >= 2, `Expected >= 2 end cap triangles, found ${endCapTris}`);
  });

  it('regression: curved mesh CSG SphereGeometry subtract leaves zero vertices outside unit radius', () => {
    const sphereA = new THREE.SphereGeometry(1, 16, 16);
    const sphereB = new THREE.SphereGeometry(0.8, 16, 16).translate(0.6, 0, 0);
    const result = geo.csgSubtract(sphereA, sphereB);
    assertValidGeometry(THREE, result, 'csg_curved_sphere_subtract');

    const pos = result.getAttribute('position');
    let maxR = 0;
    let cavityVerts = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, y, z);
      if (r > maxR) maxR = r;
      assert.ok(r <= 1.0001, `Found vertex outside unit sphere radius at (${x}, ${y}, ${z}), r=${r}`);
      const dB = Math.hypot(x - 0.6, y, z);
      if (Math.abs(dB - 0.8) < 0.05 && r < 0.99) {
        cavityVerts++;
      }
    }
    assert.ok(cavityVerts > 0, 'Expected carved inner cavity vertices on subtracted sphere');
  });
});
