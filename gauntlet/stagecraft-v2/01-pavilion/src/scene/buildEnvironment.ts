import * as THREE from 'three';
import { embed, place, scatter, setStagecraftMeta } from '@stagecraft/layout';
import type { StageHandle } from '../stagecraft/stage';
import type { PavilionMaterials } from '../materials';

export interface EnvironmentBuildResult {
  environmentRoot: THREE.Group;
  hilltopTerrain: THREE.Mesh;
  courtyardTerrace: THREE.Group;
  shadowTargets: THREE.Object3D[];
  dispose: () => void;
}

export function sampleHilltopHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const plateauR = 18.2;
  if (r <= plateauR) {
    return -0.18;
  }
  const t = THREE.MathUtils.clamp((r - plateauR) / 34.0, 0, 1);
  const valleyDrop = t * t * (3 - 2 * t) * 4.6;
  // Distant rolling Tuscan ridges framing left & right, opening a sunlit valley behind the central archway (-138 deg)
  const farT = THREE.MathUtils.smoothstep(r, 50.0, 108.0);
  const angle = Math.atan2(x, z);
  const valleyOpen = Math.cos(angle - THREE.MathUtils.degToRad(-138));
  const valleyNotch = 1.0 - 0.52 * Math.max(0, valleyOpen);
  const distantRidge =
    farT *
    valleyNotch *
    (5.2 +
      2.6 * Math.sin(angle * 3.0 + 0.5) +
      1.7 * Math.cos(angle * 5.0 - 1.1) +
      0.9 * Math.sin(angle * 8.0 + 2.0));
  const undulation =
    (Math.sin(x * 0.095 + 0.6) * Math.cos(z * 0.085 - 0.4) * 1.05 +
      Math.sin((x + z) * 0.052) * 0.72 +
      Math.cos((x - z) * 0.14) * 0.32) *
    THREE.MathUtils.smoothstep(r, plateauR, plateauR + 12.0);
  return -0.18 - valleyDrop + distantRidge + undulation;
}

function createHilltopTerrainGeometry(): THREE.BufferGeometry {
  const radius = 110;
  const radialSegs = 64;
  const ringSegs = 44;

  const positions: number[] = [0, sampleHilltopHeight(0, 0), 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let ir = 1; ir <= ringSegs; ir++) {
    // Non-linear ring spacing: denser near the courtyard rim (17..35m), wider toward horizon
    const frac = ir / ringSegs;
    const r = radius * Math.pow(frac, 1.35);
    for (let is = 0; is < radialSegs; is++) {
      const theta = (is / radialSegs) * Math.PI * 2;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      const y = sampleHilltopHeight(x, z);
      positions.push(x, y, z);
      uvs.push(0.5 + x / (radius * 2), 0.5 + z / (radius * 2));
    }
  }

  // Center fan (CCW looking from +Y -> normal +Y)
  for (let is = 0; is < radialSegs; is++) {
    const next = (is + 1) % radialSegs;
    indices.push(0, 1 + next, 1 + is);
  }

  for (let ir = 1; ir < ringSegs; ir++) {
    const row = 1 + (ir - 1) * radialSegs;
    const nextRow = 1 + ir * radialSegs;
    for (let is = 0; is < radialSegs; is++) {
      const next = (is + 1) % radialSegs;
      const a = row + is;
      const b = row + next;
      const c = nextRow + is;
      const d = nextRow + next;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createCourtyardCurbGeometry(): THREE.LatheGeometry {
  const pts: Array<[number, number]> = [
    [16.85, -0.42],
    [17.52, -0.42],
    [17.52, 0.11],
    [17.46, 0.15],
    [16.98, 0.15],
    [16.92, 0.11],
    [16.92, 0.0],
    [16.85, 0.0],
    [16.85, -0.42],
  ];
  const vecs = pts.map(([r, y]) => new THREE.Vector2(r, y));
  const geom = new THREE.LatheGeometry(vecs, 96);
  geom.computeVertexNormals();
  return geom;
}

function createClassicalBench(
  name: string,
  stoneMat: THREE.Material,
  trackedGeoms: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const seatGeom = new THREE.BoxGeometry(2.15, 0.11, 0.56);
  const legGeom = new THREE.BoxGeometry(0.18, 0.42, 0.48);
  const footGeom = new THREE.BoxGeometry(0.24, 0.07, 0.54);
  trackedGeoms.push(seatGeom, legGeom, footGeom);

  const seat = new THREE.Mesh(seatGeom, stoneMat);
  seat.position.set(0, 0.495, 0);
  seat.castShadow = true;
  seat.receiveShadow = true;
  group.add(seat);

  for (const sx of [-0.76, 0.76]) {
    const leg = new THREE.Mesh(legGeom, stoneMat);
    leg.position.set(sx, 0.25, 0);
    leg.castShadow = true;
    leg.receiveShadow = true;
    group.add(leg);

    const foot = new THREE.Mesh(footGeom, stoneMat);
    foot.position.set(sx, 0.035, 0);
    foot.castShadow = true;
    foot.receiveShadow = true;
    group.add(foot);
  }

  return group;
}

function createPedestalUrn(
  name: string,
  stoneMat: THREE.Material,
  bronzeMat: THREE.Material,
  trackedGeoms: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  // Square moulded travertine pedestal (y: 0 -> 0.74)
  const baseGeom = new THREE.BoxGeometry(0.68, 0.12, 0.68);
  const dieGeom = new THREE.BoxGeometry(0.54, 0.52, 0.54);
  const capGeom = new THREE.BoxGeometry(0.66, 0.1, 0.66);

  // Turned classical stone urn bowl (y: 0.74 -> 1.46)
  const urnPts: Array<[number, number]> = [
    [0.001, 0.0],
    [0.2, 0.0],
    [0.14, 0.08],
    [0.11, 0.18],
    [0.26, 0.34],
    [0.33, 0.52],
    [0.3, 0.64],
    [0.36, 0.7],
    [0.32, 0.73],
    [0.26, 0.68],
    [0.2, 0.42],
    [0.001, 0.36],
  ];
  const urnGeom = new THREE.LatheGeometry(
    urnPts.map(([r, y]) => new THREE.Vector2(r, y)),
    32,
  );
  urnGeom.computeVertexNormals();

  // Burnished bronze lip collar crowning the urn
  const ringGeom = new THREE.TorusGeometry(0.325, 0.022, 10, 32);
  ringGeom.rotateX(Math.PI / 2);

  trackedGeoms.push(baseGeom, dieGeom, capGeom, urnGeom, ringGeom);

  const base = new THREE.Mesh(baseGeom, stoneMat);
  base.position.y = 0.06;
  const die = new THREE.Mesh(dieGeom, stoneMat);
  die.position.y = 0.38;
  const cap = new THREE.Mesh(capGeom, stoneMat);
  cap.position.y = 0.69;
  const urn = new THREE.Mesh(urnGeom, stoneMat);
  urn.position.y = 0.74;
  const ring = new THREE.Mesh(ringGeom, bronzeMat);
  ring.position.y = 1.44;

  for (const m of [base, die, cap, urn, ring]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  return group;
}

function createGrassTuftTemplate(
  mat: THREE.Material,
  trackedGeoms: THREE.BufferGeometry[],
): THREE.Mesh {
  // Multi-blade crossed grass clump geometry merged into 1 lightweight BufferGeometry (12 tris!)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const bladeCount = 5;
  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI + (b % 2) * 0.25;
    const h = 0.32 + (b % 3) * 0.09;
    const lean = 0.12 + (b % 2) * 0.06;
    const halfW = 0.055;
    const cx = Math.cos(angle);
    const sz = Math.sin(angle);
    const px = -sz;
    const pz = cx;

    const base = positions.length / 3;
    positions.push(
      px * -halfW, 0.0, pz * -halfW,
      px * halfW, 0.0, pz * halfW,
      cx * lean + px * (-halfW * 0.35), h * 0.58, sz * lean + pz * (-halfW * 0.35),
      cx * lean + px * (halfW * 0.35), h * 0.58, sz * lean + pz * (halfW * 0.35),
      cx * (lean * 1.9), h, sz * (lean * 1.9),
    );
    uvs.push(0, 0, 1, 0, 0.2, 0.6, 0.8, 0.6, 0.5, 1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  trackedGeoms.push(geom);

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'grass_tuft_template';
  return mesh;
}

function createMediterraneanCypress(
  name: string,
  height: number,
  seed: number,
  foliageMat: THREE.Material,
  barkMat: THREE.Material,
  trackedGeoms: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  const trunkH = height * 0.26;
  const trunkGeom = new THREE.CylinderGeometry(0.11, 0.17, trunkH, 9);
  trunkGeom.translate(0, trunkH * 0.5, 0);
  trackedGeoms.push(trunkGeom);

  const trunk = new THREE.Mesh(trunkGeom, barkMat);
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  group.add(trunk);

  // Organic ruffled multi-lobe cypress crown (vertex-perturbed foliage silhouette, not a smooth lathe cone)
  const radialSegs = 12;
  const heightSegs = 16;
  const crownBase = trunkH * 0.68;
  const crownSpan = height - crownBase;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const y = crownBase + v * crownSpan;
    // Classic narrow Tuscan flame profile
    const env = Math.pow(Math.sin(Math.pow(v, 0.72) * Math.PI), 0.78);
    const baseR = (0.04 + 0.66 * env) * (height / 9.5);
    const tierBumps = 1.0 + 0.16 * Math.sin(v * Math.PI * 7.0 + seed);

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const ruffle =
        1.0 +
        0.18 * Math.sin(theta * 3.0 + v * 11.0 + seed) +
        0.12 * Math.cos(theta * 5.0 - v * 17.0 + seed * 1.7);
      const r = v === 0 || v === 1 ? 0.002 : Math.max(0.02, baseR * tierBumps * ruffle);
      const swayX = Math.sin(v * 2.2 + seed) * 0.08 * v;
      const swayZ = Math.cos(v * 1.9 - seed) * 0.08 * v;
      positions.push(Math.cos(theta) * r + swayX, y, Math.sin(theta) * r + swayZ);
      uvs.push(u * 2, v * 4);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const crownGeom = new THREE.BufferGeometry();
  crownGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  crownGeom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  crownGeom.setIndex(indices);
  crownGeom.computeVertexNormals();
  trackedGeoms.push(crownGeom);

  const crown = new THREE.Mesh(crownGeom, foliageMat);
  crown.castShadow = true;
  crown.receiveShadow = true;
  group.add(crown);
  return group;
}

export async function buildEnvironment(
  stage: StageHandle,
  materials: PavilionMaterials,
  heroRoot: THREE.Object3D,
): Promise<EnvironmentBuildResult> {
  const environmentRoot = new THREE.Group();
  environmentRoot.name = 'pavilion_environment';
  const trackedGeoms: THREE.BufferGeometry[] = [];
  const shadowTargets: THREE.Object3D[] = [];

  // 1) Sun-baked Mediterranean Hilltop Terrain
  const terrainGeom = createHilltopTerrainGeometry();
  trackedGeoms.push(terrainGeom);
  const hilltopTerrain = new THREE.Mesh(terrainGeom, materials.hillsideTerrain);
  hilltopTerrain.name = 'hilltop_terrain';
  hilltopTerrain.castShadow = false;
  hilltopTerrain.receiveShadow = true;
  setStagecraftMeta(hilltopTerrain, { role: 'terrain' });
  environmentRoot.add(hilltopTerrain);

  // 2) Raised Circular Stone Courtyard Terrace + Bevelled Travertine Coping Curb
  const courtyardTerrace = new THREE.Group();
  courtyardTerrace.name = 'courtyard_terrace';

  const terraceSlabGeom = new THREE.CylinderGeometry(17.15, 17.35, 0.46, 96);
  terraceSlabGeom.translate(0, -0.23, 0); // Top flush at y = 0.0
  const curbGeom = createCourtyardCurbGeometry();
  trackedGeoms.push(terraceSlabGeom, curbGeom);

  const terraceSlab = new THREE.Mesh(terraceSlabGeom, materials.courtyardPaving);
  terraceSlab.name = 'courtyard_paving_slab';
  terraceSlab.castShadow = false;
  terraceSlab.receiveShadow = true;

  const terraceCurb = new THREE.Mesh(curbGeom, materials.travertineAshlar);
  terraceCurb.name = 'courtyard_perimeter_curb';
  terraceCurb.castShadow = true;
  terraceCurb.receiveShadow = true;

  courtyardTerrace.add(terraceSlab, terraceCurb);
  setStagecraftMeta(courtyardTerrace, {
    role: 'support',
    relation: { kind: 'embeddedIn', targetName: 'hilltop_terrain', depth: 0.27 },
  });
  environmentRoot.add(courtyardTerrace);
  shadowTargets.push(courtyardTerrace);

  // Ensure world matrices are ready before @stagecraft/layout raycasts
  environmentRoot.updateMatrixWorld(true);

  // 3) 4 Classical Travertine Benches on the Courtyard Terrace (cleanly framed & outside pavilion_hero's square AABB)
  const benchAnglesDeg = [-64, 134, 174, -104];
  for (let i = 0; i < benchAnglesDeg.length; i++) {
    const rad = THREE.MathUtils.degToRad(benchAnglesDeg[i]);
    const r = 13.6;
    const bx = Math.sin(rad) * r;
    const bz = Math.cos(rad) * r;
    const bench = createClassicalBench(`courtyard_bench_${i}`, materials.travertineCarved, trackedGeoms);
    bench.rotation.y = rad;
    environmentRoot.add(bench);
    place(bench).on(courtyardTerrace, { x: bx, z: bz, sink: 0.01, role: 'prop' });
    shadowTargets.push(bench);
  }

  // 4) 4 Classical Pedestal Urns framing the front & back ceremonial approaches
  const urnAnglesDeg = [16, 68, 196, 248];
  for (let i = 0; i < urnAnglesDeg.length; i++) {
    const rad = THREE.MathUtils.degToRad(urnAnglesDeg[i]);
    const r = 10.6;
    const ux = Math.sin(rad) * r;
    const uz = Math.cos(rad) * r;
    const urn = createPedestalUrn(
      `courtyard_urn_${i}`,
      materials.travertineCarved,
      materials.bronzeTrim,
      trackedGeoms,
    );
    urn.rotation.y = rad;
    environmentRoot.add(urn);
    place(urn).on(courtyardTerrace, { x: ux, z: uz, sink: 0.01, role: 'prop' });
    shadowTargets.push(urn);
  }

  // 5) Real CC0 Meshopt Limestone Boulders (boulder_01.glb) embedded around the outer hillside rim
  const placedBoulders: THREE.Object3D[] = [];
  try {
    const gltf = await stage.gltfLoader.loadAsync('/assets/boulder_01.glb');
    const templateBoulder = gltf.scene;
    templateBoulder.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mat && mat.isMeshStandardMaterial) {
          // Harmonize natural limestone rock tint with the golden-hour travertine palette
          mat.color.multiply(new THREE.Color('#d8c4a4'));
          mat.roughness = Math.max(mat.roughness, 0.85);
        }
      }
    });

    // 4 sculpted CC0 boulders placed strictly outside courtyard_terrace's [-17.52, +17.52] XZ AABB
    const boulderSpecs: Array<{ deg: number; r: number; scale: number; yaw: number }> = [
      { deg: -18, r: 23.0, scale: 1.15, yaw: 0.5 },
      { deg: -88, r: 24.5, scale: 1.35, yaw: 2.1 },
      { deg: 108, r: 23.8, scale: 1.2, yaw: 3.9 },
      { deg: 175, r: 25.5, scale: 1.4, yaw: 1.2 },
    ];

    for (let i = 0; i < boulderSpecs.length; i++) {
      const spec = boulderSpecs[i];
      const rad = THREE.MathUtils.degToRad(spec.deg);
      const bx = Math.sin(rad) * spec.r;
      const bz = Math.cos(rad) * spec.r;
      const boulder = templateBoulder.clone(true);
      boulder.name = `hillside_boulder_${i}`;
      boulder.scale.setScalar(spec.scale);
      boulder.rotation.y = spec.yaw;
      environmentRoot.add(boulder);
      embed(boulder).into(hilltopTerrain, {
        x: bx,
        z: bz,
        depth: 0.38,
        alignNormal: 0.35,
        role: 'prop',
      });
      placedBoulders.push(boulder);
      shadowTargets.push(boulder);
    }
  } catch (err) {
    console.warn('[pavilion] Failed to load CC0 boulder_01.glb:', err);
  }

  // 6) Distant Mediterranean Cypress Groves framing left & right flanks (keeping central archway -138 / +222 deg open to sky & sunbeam!)
  const cypressSpecs: Array<{ deg: number; r: number; h: number }> = [
    { deg: -92, r: 30.0, h: 9.8 },
    { deg: -104, r: 32.5, h: 11.4 },
    { deg: -114, r: 30.5, h: 8.6 },
    { deg: -168, r: 33.0, h: 10.6 },
    { deg: -178, r: 35.5, h: 9.0 },
    { deg: 162, r: 31.5, h: 10.2 },
    { deg: 148, r: 34.0, h: 8.8 },
  ];

  for (let i = 0; i < cypressSpecs.length; i++) {
    const spec = cypressSpecs[i];
    const rad = THREE.MathUtils.degToRad(spec.deg);
    const cx = Math.sin(rad) * spec.r;
    const cz = Math.cos(rad) * spec.r;
    const tree = createMediterraneanCypress(
      `hillside_cypress_${i}`,
      spec.h,
      i * 1.73 + 0.5,
      materials.cypressFoliage,
      materials.cypressBark,
      trackedGeoms,
    );
    environmentRoot.add(tree);
    place(tree).on(hilltopTerrain, { x: cx, z: cz, sink: 0.14, role: 'foliage' });
  }

  // 7) Seeded Poisson-disk scattered golden-hour hillside grass tufts via @stagecraft/layout
  const tuftTemplate = createGrassTuftTemplate(materials.foliageGrass, trackedGeoms);
  const grassScatter = scatter(
    tuftTemplate,
    { minX: -46, maxX: 46, minZ: -46, maxZ: 46 },
    {
      count: 200,
      minSpacing: 1.55,
      seed: 1042,
      surface: hilltopTerrain,
      avoid: [courtyardTerrace, heroRoot, ...placedBoulders],
      avoidPadding: 1.2,
      heightRange: [-4.5, -0.22],
      maxSlopeDeg: 28,
      scaleRange: [0.8, 1.55],
      yawJitter: true,
      alignNormal: 0.25,
      sink: 0.05,
      role: 'foliage',
      name: 'hillside_grass_tufts',
      castShadow: false,
      receiveShadow: true,
    },
  );
  // Put distant hillside grass on layer 2 so main camera renders it while the basin reflector skips it
  grassScatter.traverse((obj) => {
    obj.layers.set(2);
  });
  environmentRoot.add(grassScatter);

  return {
    environmentRoot,
    hilltopTerrain,
    courtyardTerrace,
    shadowTargets,
    dispose() {
      for (const g of trackedGeoms) g.dispose();
    },
  };
}
