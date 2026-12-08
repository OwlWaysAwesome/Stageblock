import * as THREE from 'three';
import {
  sampleSurfaceDown,
  scatter,
  setStagecraftMeta,
} from '@stagecraft/layout';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PavilionMaterials } from './materials';

export interface EnvironmentBuildResult {
  terrainGroup: THREE.Group;
  courtyardMesh: THREE.Mesh;
  hillsideMesh: THREE.Mesh;
  propsGroup: THREE.Group;
  foliageGroup: THREE.Group;
  propColliders: THREE.Object3D[];
  loadFoliage(loader: GLTFLoader): Promise<void>;
  createSunbeamMotes(
    origin: THREE.Vector3,
    sunDirection: THREE.Vector3,
    length: number,
    topRadius: number,
    bottomRadius: number,
  ): { points: THREE.Points; update(dt: number, elapsed: number): void };
  dispose(): void;
}

/**
 * Elevated Mediterranean hilltop belvedere profile:
 * flat beneath the circular flagstone sanctuary (r <= 15.6m), gently sloping down
 * into a golden-hour valley (r = 16..55m) so the pavilion arches silhouette cleanly
 * against the amber sky, then rising softly into distant hazy Tuscan horizon ridges (r > 70m).
 */
function hillsideHeightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r <= 15.6) return -0.04;

  const slopeOut = THREE.MathUtils.smoothstep(r, 15.6, 46.0);
  const valleyDrop = -4.2 * slopeOut;

  // Soft distant horizon hills in the far background (-Z, ±X) veiled in golden haze
  const farRidgeMask = THREE.MathUtils.smoothstep(r, 62.0, 128.0);
  const ridgeUndulation =
    (Math.sin(x * 0.032 + 0.5) * 0.5 + 0.5) * 6.5 +
    (Math.cos(z * 0.028 - x * 0.018) * 0.5 + 0.5) * 4.2;
  const backdropFactor = THREE.MathUtils.smoothstep(-z + 25.0, 0.0, 95.0);
  const distantHills = farRidgeMask * (1.8 + ridgeUndulation * (0.45 + 0.55 * backdropFactor));

  const microUndulation =
    THREE.MathUtils.smoothstep(r, 16.0, 26.0) *
    (Math.sin(x * 0.09 + 0.4) * Math.cos(z * 0.08 - 0.3) * 0.55 +
      Math.sin(x * 0.17 - z * 0.14) * 0.22);

  return -0.04 + valleyDrop + distantHills + microUndulation;
}

function createHillsideTerrainGeometry(): THREE.BufferGeometry {
  const rings = 52;
  const segs = 80;
  const maxR = 142;

  const positions: number[] = [0, -0.04, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let ir = 1; ir <= rings; ir++) {
    const frac = ir / rings;
    const r = 14.2 + Math.pow(frac, 1.65) * (maxR - 14.2);
    for (let is = 0; is < segs; is++) {
      const a = (is / segs) * Math.PI * 2;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      const y = hillsideHeightAt(x, z);
      positions.push(x, y, z);
      uvs.push(x * 0.08, z * 0.08);
    }
  }

  for (let is = 0; is < segs; is++) {
    const next = (is + 1) % segs;
    indices.push(0, 1 + is, 1 + next);
  }

  for (let ir = 1; ir < rings; ir++) {
    const row0 = 1 + (ir - 1) * segs;
    const row1 = 1 + ir * segs;
    for (let is = 0; is < segs; is++) {
      const next = (is + 1) % segs;
      const a = row0 + is;
      const b = row0 + next;
      const c = row1 + is;
      const d = row1 + next;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createCourtyardCurbGeometry(): THREE.BufferGeometry {
  // Bold carved travertine retaining terrace curb framing the hilltop belvedere
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(15.22, -0.45),
    new THREE.Vector2(15.86, -0.45),
    new THREE.Vector2(15.86, 0.10),
    new THREE.Vector2(15.78, 0.14),
    new THREE.Vector2(15.30, 0.14),
    new THREE.Vector2(15.22, 0.10),
    new THREE.Vector2(15.22, -0.45),
  ];
  const geom = new THREE.LatheGeometry(pts, 84);
  geom.computeVertexNormals();
  return geom;
}

function createCurvedBenchSeatGeometry(): THREE.BufferGeometry {
  const radius = 11.4;
  const arcHalf = THREE.MathUtils.degToRad(9.5);
  const seatWidth = 0.56;
  const seatThickness = 0.11;
  const seatY = 0.44;
  const segs = 14;

  const shape = new THREE.Shape();
  const rIn = radius - seatWidth * 0.5;
  const rOut = radius + seatWidth * 0.5;

  for (let i = 0; i <= segs; i++) {
    const a = -arcHalf + (2 * arcHalf * i) / segs;
    const x = Math.sin(a) * rOut;
    const y = Math.cos(a) * rOut - radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = -arcHalf + (2 * arcHalf * i) / segs;
    const x = Math.sin(a) * rIn;
    const y = Math.cos(a) * rIn - radius;
    shape.lineTo(x, y);
  }
  shape.closePath();

  const seatGeo = new THREE.ExtrudeGeometry(shape, {
    depth: seatThickness - 0.03,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  seatGeo.rotateX(Math.PI / 2);
  seatGeo.computeBoundingBox();
  if (seatGeo.boundingBox) {
    seatGeo.translate(0, seatY - seatGeo.boundingBox.min.y, 0);
  }
  seatGeo.computeVertexNormals();
  return seatGeo;
}

function createSteppedSquarePedestalGeometry(): THREE.BufferGeometry {
  // 4-sided LatheGeometry rotated 45° creates a crisp single-draw-call classical stepped square pedestal
  const k = Math.SQRT2 * 0.5;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.68 * k, 0.0),
    new THREE.Vector2(0.68 * k, 0.14),
    new THREE.Vector2(0.54 * k, 0.15),
    new THREE.Vector2(0.54 * k, 0.24),
    new THREE.Vector2(0.42 * k, 0.25),
    new THREE.Vector2(0.42 * k, 0.85),
    new THREE.Vector2(0.58 * k, 0.87),
    new THREE.Vector2(0.58 * k, 0.96),
    new THREE.Vector2(0.0, 0.96),
  ];
  const geom = new THREE.LatheGeometry(pts, 4);
  geom.rotateY(Math.PI / 4);
  const nonIdx = geom.toNonIndexed();
  geom.dispose();
  nonIdx.computeVertexNormals();
  return nonIdx;
}

function createBrazierBowlGeometry(): THREE.BufferGeometry {
  const bowlPts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.96),
    new THREE.Vector2(0.18, 0.96),
    new THREE.Vector2(0.16, 1.01),
    new THREE.Vector2(0.28, 1.07),
    new THREE.Vector2(0.37, 1.18),
    new THREE.Vector2(0.39, 1.23),
    new THREE.Vector2(0.36, 1.25),
    new THREE.Vector2(0.31, 1.22),
    new THREE.Vector2(0.26, 1.13),
    new THREE.Vector2(0.14, 1.08),
    new THREE.Vector2(0.0, 1.07),
  ];
  const geom = new THREE.LatheGeometry(bowlPts, 32);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds an organically ragged multi-tuft Italian Cypress conifer crown geometry
 * (34 spirally layered irregular foliage bough clusters with baked inner-crown AO vertex colors)
 * so cypress silhouettes read as natural botanical needles rather than smooth cones.
 */
function createCypressCrownGeometry(): THREE.BufferGeometry {
  const baseUnit = new THREE.OctahedronGeometry(1, 1);
  const srcPos = baseUnit.attributes.position;
  const srcNorm = baseUnit.attributes.normal;
  const srcUv = baseUnit.attributes.uv;
  const srcCount = srcPos.count;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  // Deterministic PRNG for organic foliage tuft placement
  let seed = 9137;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  const tuftCount = 34;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();

  for (let i = 0; i < tuftCount; i++) {
    const t = i / (tuftCount - 1);
    const yCenter = THREE.MathUtils.lerp(1.25, 8.55, t);
    // Classic narrow Tuscan cypress taper: fuller near bottom-mid, slender wispy spire at top
    const envelope = Math.pow(Math.sin(Math.pow(t, 0.7) * Math.PI), 0.72) * (1.0 - 0.34 * t);
    const radialSpread = envelope * 0.46;
    const angle = i * 2.39996 + (rand() - 0.5) * 0.45; // golden-angle spiral distribution

    const cx = Math.sin(angle) * radialSpread * (0.45 + 0.65 * rand());
    const cz = Math.cos(angle) * radialSpread * (0.45 + 0.65 * rand());

    const radiusXZ = Math.max(0.14, envelope * (0.58 + 0.24 * rand()));
    const radiusY = Math.max(0.26, envelope * (0.85 + 0.32 * rand()) + (1 - t) * 0.14);

    e.set((rand() - 0.5) * 0.45, rand() * Math.PI * 2, (rand() - 0.5) * 0.45);
    q.setFromEuler(e);
    s.set(radiusXZ, radiusY, radiusXZ);

    for (let k = 0; k < srcCount; k++) {
      v.fromBufferAttribute(srcPos, k);
      // Slight organic crinkle per vertex
      const crinkle = 0.86 + 0.28 * Math.abs(Math.sin(v.x * 7.1 + v.y * 5.3 + v.z * 6.7 + i));
      v.multiply(s).multiplyScalar(crinkle).applyQuaternion(q);
      v.x += cx;
      v.y += yCenter;
      v.z += cz;

      n.fromBufferAttribute(srcNorm, k).applyQuaternion(q).normalize();

      positions.push(v.x, v.y, v.z);
      normals.push(n.x, n.y, n.z);
      uvs.push(srcUv.getX(k), srcUv.getY(k));

      // Baked inner-crown AO & vertical sun-tip warmth
      const radialDist = Math.hypot(v.x, v.z) / Math.max(envelope * 0.95, 0.2);
      const ao = THREE.MathUtils.clamp(0.42 + 0.58 * radialDist, 0.36, 1.05);
      const heightTint = 0.86 + 0.22 * t;
      colors.push(ao * heightTint, ao * (heightTint * 1.02), ao * 0.92);
    }
  }

  baseUnit.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

function extractSingleGrassTemplate(root: THREE.Object3D): THREE.Object3D {
  const candidates: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      candidates.push(obj as THREE.Mesh);
    }
  });

  if (candidates.length === 0) return root;

  let chosen = candidates[0];
  let bestSpan = Infinity;
  const tmpBox = new THREE.Box3();
  const tmpSize = new THREE.Vector3();

  for (const m of candidates) {
    m.geometry.computeBoundingBox();
    if (!m.geometry.boundingBox) continue;
    tmpBox.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
    tmpBox.getSize(tmpSize);
    const span = Math.max(tmpSize.x, tmpSize.z);
    if (span > 0.08 && span < bestSpan) {
      bestSpan = span;
      chosen = m;
    }
  }

  const cloneGeo = chosen.geometry.clone();
  cloneGeo.applyMatrix4(chosen.matrixWorld);
  cloneGeo.computeBoundingBox();

  if (cloneGeo.boundingBox) {
    const b = cloneGeo.boundingBox;
    const cx = (b.min.x + b.max.x) * 0.5;
    const cz = (b.min.z + b.max.z) * 0.5;
    cloneGeo.translate(-cx, -b.min.y, -cz);

    const widthX = b.max.x - b.min.x;
    if (widthX > 1.4) {
      cloneGeo.scale(0.32, 1.15, 1.25);
    }
    cloneGeo.computeBoundingBox();
  }

  const matSrc = Array.isArray(chosen.material) ? chosen.material[0] : chosen.material;
  const mat = matSrc ? matSrc.clone() : new THREE.MeshStandardMaterial({ color: '#6b6f43' });
  if (mat instanceof THREE.MeshStandardMaterial) {
    mat.side = THREE.DoubleSide;
    mat.roughness = Math.max(mat.roughness, 0.78);
    mat.color.multiply(new THREE.Color('#a69e66'));
  }

  const tuftMesh = new THREE.Mesh(cloneGeo, mat);
  tuftMesh.name = 'mediterranean_grass_tuft';
  return tuftMesh;
}

export function createEnvironment(materials: PavilionMaterials): EnvironmentBuildResult {
  const geometries: THREE.BufferGeometry[] = [];
  const disposableObjects: Array<{ dispose(): void }> = [];

  // --- 1. Terrain & Circular Flagstone Courtyard ---
  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'sanctuary_terrain';
  setStagecraftMeta(terrainGroup, { role: 'terrain' });

  const courtyardGeo = new THREE.CylinderGeometry(15.5, 15.65, 0.24, 80);
  courtyardGeo.translate(0, -0.12, 0);
  geometries.push(courtyardGeo);

  const courtyardMesh = new THREE.Mesh(courtyardGeo, materials.courtyardStone);
  courtyardMesh.name = 'courtyard_plaza';
  courtyardMesh.receiveShadow = true;
  terrainGroup.add(courtyardMesh);

  const curbGeo = createCourtyardCurbGeometry();
  geometries.push(curbGeo);
  const curbMesh = new THREE.Mesh(curbGeo, materials.travertineAshlar);
  curbMesh.name = 'courtyard_perimeter_curb';
  curbMesh.castShadow = true;
  curbMesh.receiveShadow = true;
  terrainGroup.add(curbMesh);

  const hillsideGeo = createHillsideTerrainGeometry();
  geometries.push(hillsideGeo);
  const hillsideMesh = new THREE.Mesh(hillsideGeo, materials.hillsideEarth);
  hillsideMesh.name = 'mediterranean_hillside';
  hillsideMesh.receiveShadow = true;
  terrainGroup.add(hillsideMesh);

  terrainGroup.updateMatrixWorld(true);

  // --- 2. Instanced Grounded Courtyard Architectural Props (ultra-low draw calls) ---
  const propsGroup = new THREE.Group();
  propsGroup.name = 'courtyard_props';
  const foliageGroup = new THREE.Group();
  foliageGroup.name = 'perimeter_foliage';
  const propColliders: THREE.Object3D[] = [];

  const benchAnglesDeg = [-62, 62, -118, 118];
  const benchRadius = 11.4;
  const arcHalf = THREE.MathUtils.degToRad(9.5);
  const seatY = 0.44;

  const benchSeatGeo = createCurvedBenchSeatGeometry();
  const benchLegGeo = new THREE.BoxGeometry(0.18, seatY + 0.01, 0.46);
  const benchFootGeo = new THREE.BoxGeometry(0.24, 0.08, 0.52);
  geometries.push(benchSeatGeo, benchLegGeo, benchFootGeo);

  const benchSeatsInst = new THREE.InstancedMesh(
    benchSeatGeo,
    materials.travertineCarved,
    benchAnglesDeg.length,
  );
  benchSeatsInst.name = 'travertine_bench_seats';
  const benchLegsInst = new THREE.InstancedMesh(
    benchLegGeo,
    materials.travertineAshlar,
    benchAnglesDeg.length * 2,
  );
  benchLegsInst.name = 'travertine_bench_legs';
  const benchFeetInst = new THREE.InstancedMesh(
    benchFootGeo,
    materials.travertineDark,
    benchAnglesDeg.length * 2,
  );
  benchFeetInst.name = 'travertine_bench_feet';

  const benchGroup = new THREE.Group();
  benchGroup.name = 'courtyard_travertine_benches';
  setStagecraftMeta(benchGroup, {
    role: 'prop',
    relation: { kind: 'groundedOn', targetName: 'courtyard_plaza', sink: 0.012 },
  });

  const parentMat = new THREE.Matrix4();
  const localMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const dummy = new THREE.Object3D();

  benchAnglesDeg.forEach((deg, idx) => {
    const rad = THREE.MathUtils.degToRad(deg);
    const x = Math.sin(rad) * benchRadius;
    const z = Math.cos(rad) * benchRadius;
    const surf = sampleSurfaceDown(courtyardMesh, x, z);

    dummy.position.set(x, surf.y - 0.012, z);
    dummy.rotation.set(0, rad, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    parentMat.copy(dummy.matrix);
    benchSeatsInst.setMatrixAt(idx, parentMat);

    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const sign = sIdx === 0 ? -1 : 1;
      const legAngle = sign * arcHalf * 0.68;
      const lx = Math.sin(legAngle) * benchRadius;
      const lz = Math.cos(legAngle) * benchRadius - benchRadius;

      dummy.position.set(lx, seatY * 0.5, lz);
      dummy.rotation.set(0, legAngle, 0);
      dummy.updateMatrix();
      localMat.copy(dummy.matrix);
      worldMat.multiplyMatrices(parentMat, localMat);
      benchLegsInst.setMatrixAt(idx * 2 + sIdx, worldMat);

      dummy.position.set(lx, 0.04, lz);
      dummy.updateMatrix();
      localMat.copy(dummy.matrix);
      worldMat.multiplyMatrices(parentMat, localMat);
      benchFeetInst.setMatrixAt(idx * 2 + sIdx, worldMat);
    }
  });

  // Add footings FIRST so Director's Lens InstancedMesh audit tests the grounded base contact
  for (const inst of [benchFeetInst, benchLegsInst, benchSeatsInst]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    benchGroup.add(inst);
  }
  propsGroup.add(benchGroup);
  propColliders.push(benchGroup);

  // Four travertine pedestals with hammered bronze brazier bowls (2 instanced draw calls total!)
  const brazierAnglesDeg = [-19, 19, 161, -161];
  const pedestalGeo = createSteppedSquarePedestalGeometry();
  const bowlGeo = createBrazierBowlGeometry();
  geometries.push(pedestalGeo, bowlGeo);

  const pedestalsInst = new THREE.InstancedMesh(
    pedestalGeo,
    materials.travertineCarved,
    brazierAnglesDeg.length,
  );
  pedestalsInst.name = 'brazier_pedestals';
  const bowlsInst = new THREE.InstancedMesh(
    bowlGeo,
    materials.bronzeBasin,
    brazierAnglesDeg.length,
  );
  bowlsInst.name = 'brazier_bronze_bowls';

  const braziersGroup = new THREE.Group();
  braziersGroup.name = 'courtyard_bronze_braziers';
  setStagecraftMeta(braziersGroup, {
    role: 'prop',
    relation: { kind: 'groundedOn', targetName: 'courtyard_plaza', sink: 0.012 },
  });

  brazierAnglesDeg.forEach((deg, idx) => {
    const rad = THREE.MathUtils.degToRad(deg);
    const x = Math.sin(rad) * 9.45;
    const z = Math.cos(rad) * 9.45;
    const surf = sampleSurfaceDown(courtyardMesh, x, z);

    dummy.position.set(x, surf.y - 0.012, z);
    dummy.rotation.set(0, rad, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pedestalsInst.setMatrixAt(idx, dummy.matrix);
    bowlsInst.setMatrixAt(idx, dummy.matrix);
  });

  for (const inst of [pedestalsInst, bowlsInst]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    braziersGroup.add(inst);
  }
  propsGroup.add(braziersGroup);
  propColliders.push(braziersGroup);

  // --- 3. Sculpted Tuscan Cypress Perimeter Silhouettes (2 instanced draw calls) ---
  // Framed organically in asymmetric flanking clusters outside the belvedere rim,
  // keeping the central arches open to the glowing sunset horizon and volumetric sunbeam.
  const cypressSpecs: Array<{ x: number; z: number; scale: number; yaw: number }> = [
    { x: -20.5, z: -12.5, scale: 1.08, yaw: 0.4 },
    { x: -17.8, z: -17.6, scale: 0.88, yaw: 1.7 },
    { x: -23.5, z: -6.8, scale: 0.94, yaw: 3.5 },
    { x: 15.8, z: -19.8, scale: 1.12, yaw: 0.9 },
    { x: 19.6, z: -14.8, scale: 0.95, yaw: 4.1 },
    { x: 22.8, z: -8.6, scale: 1.22, yaw: 5.2 },
    { x: 24.2, z: -1.8, scale: 0.9, yaw: 2.1 },
    { x: 11.2, z: -26.5, scale: 1.16, yaw: 1.2 },
    { x: -12.8, z: -26.2, scale: 1.04, yaw: 2.8 },
  ];

  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.22, 2.2, 8);
  trunkGeo.translate(0, 1.1, 0);
  const crownGeo = createCypressCrownGeometry();
  geometries.push(trunkGeo, crownGeo);

  const cypressTrunksInst = new THREE.InstancedMesh(
    trunkGeo,
    materials.cypressBark,
    cypressSpecs.length,
  );
  cypressTrunksInst.name = 'tuscan_cypress_trunks';
  const cypressCrownsInst = new THREE.InstancedMesh(
    crownGeo,
    materials.cypressFoliage,
    cypressSpecs.length,
  );
  cypressCrownsInst.name = 'tuscan_cypress_crowns';

  const cypressGroup = new THREE.Group();
  cypressGroup.name = 'perimeter_tuscan_cypresses';
  setStagecraftMeta(cypressGroup, {
    role: 'foliage',
    relation: { kind: 'embeddedIn', targetName: 'mediterranean_hillside', depth: 0.25 },
  });

  cypressSpecs.forEach((spec, idx) => {
    const surf = sampleSurfaceDown(hillsideMesh, spec.x, spec.z);
    dummy.position.set(spec.x, surf.y - 0.25, spec.z);
    dummy.rotation.set(0, spec.yaw, 0);
    dummy.scale.set(spec.scale * 0.95, spec.scale, spec.scale * 0.95);
    dummy.updateMatrix();
    cypressTrunksInst.setMatrixAt(idx, dummy.matrix);
    cypressCrownsInst.setMatrixAt(idx, dummy.matrix);
  });

  for (const inst of [cypressTrunksInst, cypressCrownsInst]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    cypressGroup.add(inst);
  }
  foliageGroup.add(cypressGroup);

  // --- 4. Async CC0 Grass Scatter outside the courtyard perimeter ---
  async function loadFoliage(loader: GLTFLoader): Promise<void> {
    try {
      const gltf = await loader.loadAsync('./assets/grass_bermuda_01.glb');
      const tuftTemplate = extractSingleGrassTemplate(gltf.scene);

      const avoidProxy = new THREE.Mesh(new THREE.CylinderGeometry(16.05, 16.05, 2.4, 24));
      avoidProxy.position.set(0, 0, 0);
      avoidProxy.updateMatrixWorld(true);

      const scattered = scatter(
        tuftTemplate,
        { minX: -30, maxX: 30, minZ: -30, maxZ: 30 },
        {
          count: 155,
          minSpacing: 1.55,
          seed: 108,
          surface: hillsideMesh,
          avoid: [avoidProxy],
          avoidPadding: 0.25,
          slopeRange: [0, 35],
          scaleRange: [1.35, 2.25],
          yawJitter: true,
          alignNormal: 0.45,
          sink: 0.06,
          role: 'foliage',
          name: 'scattered_mediterranean_grass',
          castShadow: false,
          receiveShadow: true,
        },
      );

      avoidProxy.geometry.dispose();
      foliageGroup.add(scattered);

      if (tuftTemplate instanceof THREE.Mesh) {
        tuftTemplate.geometry.dispose();
        if (tuftTemplate.material instanceof THREE.Material) {
          tuftTemplate.material.dispose();
        }
      }
    } catch (err) {
      console.warn('[pavilion] Failed to load CC0 grass model:', err);
    }
  }

  // --- 5. Floating Golden Dust Motes inside the Oculus Sunlight Shaft ---
  function createSunbeamMotes(
    origin: THREE.Vector3,
    sunDirection: THREE.Vector3,
    length: number,
    topRadius: number,
    bottomRadius: number,
  ): { points: THREE.Points; update(dt: number, elapsed: number): void } {
    const count = 210;
    const dir = sunDirection.clone().normalize().negate();
    const upRef = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const tangentA = new THREE.Vector3().crossVectors(dir, upRef).normalize();
    const tangentB = new THREE.Vector3().crossVectors(dir, tangentA).normalize();

    const basePos = new Float32Array(count * 3);
    const curPos = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    let s = 4219;
    const rand = (): number => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };

    const tmp = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const t = 0.08 + rand() * 0.88;
      const rad = THREE.MathUtils.lerp(topRadius, bottomRadius, t) * Math.sqrt(rand()) * 0.86;
      const ang = rand() * Math.PI * 2;
      tmp
        .copy(origin)
        .addScaledVector(dir, t * length)
        .addScaledVector(tangentA, Math.cos(ang) * rad)
        .addScaledVector(tangentB, Math.sin(ang) * rad);

      basePos[i * 3] = tmp.x;
      basePos[i * 3 + 1] = tmp.y;
      basePos[i * 3 + 2] = tmp.z;
      curPos[i * 3] = tmp.x;
      curPos[i * 3 + 1] = tmp.y;
      curPos[i * 3 + 2] = tmp.z;
      phases[i] = rand() * Math.PI * 2;
    }

    const geom = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(curPos, 3);
    geom.setAttribute('position', posAttr);
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometries.push(geom);

    const mat = new THREE.ShaderMaterial({
      name: 'SunbeamDustMotes',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#ffdf9e') },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        uniform float uTime;
        varying float vAlpha;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          float twinkle = 0.45 + 0.55 * sin(uTime * 1.4 + aPhase * 3.0);
          vAlpha = twinkle * 0.42;
          gl_PointSize = clamp(30.0 / max(-mvPosition.z, 1.0), 1.6, 4.6);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float r2 = dot(d, d);
          if (r2 > 0.25) discard;
          float soft = pow(1.0 - r2 * 4.0, 2.0);
          gl_FragColor = vec4(uColor * soft * vAlpha, soft * vAlpha);
        }
      `,
    });
    disposableObjects.push(mat);

    const points = new THREE.Points(geom, mat);
    points.name = 'oculus_sunbeam_dust_motes';
    points.frustumCulled = false;
    setStagecraftMeta(points, {
      role: 'atmosphere',
      allowFloat: true,
      allowOverlap: true,
    });

    return {
      points,
      update(_dt: number, elapsed: number) {
        mat.uniforms.uTime.value = elapsed;
        for (let i = 0; i < count; i++) {
          const ph = phases[i];
          curPos[i * 3] = basePos[i * 3] + Math.sin(elapsed * 0.35 + ph) * 0.14;
          curPos[i * 3 + 1] = basePos[i * 3 + 1] + Math.cos(elapsed * 0.28 + ph * 1.3) * 0.16;
          curPos[i * 3 + 2] = basePos[i * 3 + 2] + Math.sin(elapsed * 0.31 + ph * 0.7) * 0.14;
        }
        posAttr.needsUpdate = true;
      },
    };
  }

  return {
    terrainGroup,
    courtyardMesh,
    hillsideMesh,
    propsGroup,
    foliageGroup,
    propColliders,
    loadFoliage,
    createSunbeamMotes,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const d of disposableObjects) d.dispose();
    },
  };
}
