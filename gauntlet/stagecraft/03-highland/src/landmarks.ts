import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { embed, setStagecraftMeta } from '@stagecraft/layout';
import type { HighlandMaterials } from './materials';
import {
  CAIRN_POS,
  JETTY_DIR,
  JETTY_LENGTH,
  JETTY_START,
  sampleTerrainHeight,
} from './terrain';

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function prepForMerge(raw: THREE.BufferGeometry, matrix?: THREE.Matrix4): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (matrix) g.applyMatrix4(matrix);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeGroupGeoms(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(geoms, false);
  for (const g of geoms) g.dispose();
  if (!merged) return new THREE.BufferGeometry();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Generates an organically weathered angular Scottish granite fieldstone geometry.
 */
function createFieldstoneGeometry(
  rx: number,
  ry: number,
  rz: number,
  seed: number,
): THREE.BufferGeometry {
  const rng = createRng(seed);
  const geom = new THREE.IcosahedronGeometry(1, 1);
  const pos = geom.attributes.position as THREE.BufferAttribute;

  const ox = rng() * 10;
  const oy = rng() * 10;
  const oz = rng() * 10;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const ySign = Math.sign(v.y);
    const yFlat = ySign * Math.pow(Math.abs(v.y), 0.72);
    const n1 = Math.sin(v.x * 3.4 + ox) * Math.cos(v.z * 2.9 + oz) * 0.18;
    const n2 = Math.cos(v.y * 4.5 + oy) * Math.sin((v.x - v.z) * 3.8 + ox) * 0.11;
    const scale = 1.0 + n1 + n2;
    pos.setXYZ(i, v.x * rx * scale, yFlat * ry * (0.9 + n2 * 0.45), v.z * rz * scale);
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a rugged, weathered Scottish highland dry-stone cairn (~2.65m tall)
 * merged into a SINGLE draw call and embedded solidly into the rocky knoll.
 */
export function buildStoneCairn(
  terrain: THREE.Object3D,
  materials: HighlandMaterials,
): THREE.Group {
  const cairn = new THREE.Group();
  cairn.name = 'highland_stone_cairn';

  const rng = createRng(4091);
  const stoneGeoms: THREE.BufferGeometry[] = [];
  const dummy = new THREE.Object3D();

  // Irregular asymmetric stone courses (varied slab thickness & slight natural lean)
  const courses: Array<[number, number, number, number, number, number]> = [
    [0.14, 0.92, 9, 0.52, 0.25, 0.44],
    [0.44, 0.78, 8, 0.46, 0.23, 0.40],
    [0.74, 0.65, 7, 0.43, 0.22, 0.36],
    [1.04, 0.54, 6, 0.39, 0.22, 0.33],
    [1.34, 0.43, 5, 0.36, 0.20, 0.30],
    [1.64, 0.31, 4, 0.32, 0.19, 0.28],
    [1.92, 0.19, 3, 0.27, 0.18, 0.25],
  ];

  // Solid rubble core inside so zero gaps show daylight
  const core = createFieldstoneGeometry(0.76, 1.02, 0.72, 9001);
  dummy.position.set(0, 0.95, 0);
  dummy.rotation.set(0, 0.2, 0);
  dummy.scale.set(1, 1, 1);
  dummy.updateMatrix();
  stoneGeoms.push(prepForMerge(core, dummy.matrix));
  core.dispose();

  let stoneIndex = 1;
  for (let c = 0; c < courses.length; c++) {
    const [yBase, ringR, count, sw, sh, sd] = courses[c];
    const phaseOffset = c * 0.71 + rng() * 0.45;
    const courseShiftX = (rng() - 0.5) * 0.08;
    const courseShiftZ = (rng() - 0.5) * 0.08;

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + phaseOffset + (rng() - 0.5) * 0.28;
      const rad = ringR * (0.82 + rng() * 0.30);
      const sx = sw * (0.76 + rng() * 0.45);
      const sy = sh * (0.78 + rng() * 0.42);
      const sz = sd * (0.78 + rng() * 0.40);

      const rawStone = createFieldstoneGeometry(sx, sy, sz, 1000 + stoneIndex * 41);
      dummy.position.set(
        courseShiftX + Math.cos(angle) * rad,
        yBase + (rng() - 0.5) * 0.07,
        courseShiftZ + Math.sin(angle) * rad,
      );
      dummy.rotation.set(
        (rng() - 0.5) * 0.22,
        -angle + Math.PI * 0.5 + (rng() - 0.5) * 0.42,
        (rng() - 0.5) * 0.22,
      );
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      stoneGeoms.push(prepForMerge(rawStone, dummy.matrix));
      rawStone.dispose();
      stoneIndex++;
    }
  }

  // Heavy angled weathered summit lintel & sentinel trail stone
  const cap = createFieldstoneGeometry(0.38, 0.20, 0.32, 7701);
  dummy.position.set(0.03, 2.22, -0.02);
  dummy.rotation.set(0.06, 0.5, -0.08);
  dummy.updateMatrix();
  stoneGeoms.push(prepForMerge(cap, dummy.matrix));
  cap.dispose();

  const crown = createFieldstoneGeometry(0.18, 0.30, 0.16, 7702);
  dummy.position.set(-0.02, 2.54, 0.03);
  dummy.rotation.set(-0.08, 1.2, 0.12);
  dummy.updateMatrix();
  stoneGeoms.push(prepForMerge(crown, dummy.matrix));
  crown.dispose();

  const mergedMesh = new THREE.Mesh(mergeGroupGeoms(stoneGeoms), materials.cairnStone);
  mergedMesh.name = 'highland_stone_cairn_mesh';
  mergedMesh.castShadow = true;
  mergedMesh.receiveShadow = true;
  cairn.add(mergedMesh);

  embed(cairn).into(terrain, {
    x: CAIRN_POS.x,
    z: CAIRN_POS.y,
    depth: 0.30,
    alignNormal: 0.10,
    role: 'hero',
  });

  return cairn;
}

export interface JettyResult {
  group: THREE.Group;
  lanternLight: THREE.PointLight;
  update(elapsed: number): void;
}

/**
 * Builds an old weathered Scottish timber jetty merged cleanly by material (6 draw calls total)
 * with its stone abutment firmly rooted into the shore landing bank, pilings embedded in the
 * cove seabed, tidal X-braces, salt-bleached deck planks, mooring rope, and dawn storm lantern.
 */
export function buildTimberJetty(
  terrain: THREE.Object3D,
  materials: HighlandMaterials,
): JettyResult {
  const jetty = new THREE.Group();
  jetty.name = 'highland_timber_jetty';

  const rng = createRng(8821);
  const deckY = 1.06;
  const deckWidth = 2.38;
  const pilingSpanHalf = 0.94;
  const jettyYaw = Math.atan2(-JETTY_DIR.y, JETTY_DIR.x);

  jetty.position.set(JETTY_START.x, 0, JETTY_START.y);
  jetty.rotation.y = jettyYaw;

  const dummy = new THREE.Object3D();
  const stoneGeoms: THREE.BufferGeometry[] = [];
  const pilingGeoms: THREE.BufferGeometry[] = [];
  const timberGeoms: THREE.BufferGeometry[] = [];
  const ironGeoms: THREE.BufferGeometry[] = [];
  const ropeGeoms: THREE.BufferGeometry[] = [];

  // 1) Heavy dry-stone shore abutment extending well back into the coastal landing bank
  const abutBlocks: Array<[number, number, number, number, number, number]> = [
    [-0.85, 0.58, 0.0, 1.45, 0.62, 1.55],
    [-0.15, 0.52, 0.0, 1.15, 0.62, 1.42],
    [-0.45, 0.78, -0.92, 0.82, 0.42, 0.55],
    [-0.42, 0.76, 0.92, 0.80, 0.44, 0.55],
    [0.35, 0.42, -0.68, 0.68, 0.48, 0.58],
    [0.32, 0.44, 0.68, 0.70, 0.48, 0.58],
  ];
  for (let i = 0; i < abutBlocks.length; i++) {
    const [bx, by, bz, rx, ry, rz] = abutBlocks[i];
    const g = createFieldstoneGeometry(rx, ry, rz, 5100 + i * 29);
    dummy.position.set(bx, by, bz);
    dummy.rotation.set(0, (rng() - 0.5) * 0.2, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    stoneGeoms.push(prepForMerge(g, dummy.matrix));
    g.dispose();
  }

  // 2) Heavy round timber pilings, transverse cap-beams, and tidal X-braces
  const pilingBays = [0.65, 2.55, 4.45, 6.35, 8.25, 10.15];
  const pilingBottomY = -1.78;

  for (let b = 0; b < pilingBays.length; b++) {
    const px = pilingBays[b];
    const isBollardBay = b === 1 || b === 3 || b === pilingBays.length - 1;

    for (const side of [-1, 1]) {
      const pz = side * pilingSpanHalf;
      const topY = isBollardBay ? deckY + 0.68 + (rng() - 0.5) * 0.06 : deckY - 0.04;
      const height = topY - pilingBottomY;
      const radius = isBollardBay ? 0.135 : 0.12;

      const postGeom = new THREE.CylinderGeometry(radius * 0.92, radius * 1.06, height, 10);
      dummy.position.set(px, pilingBottomY + height * 0.5, pz);
      dummy.rotation.set((rng() - 0.5) * 0.032, rng() * Math.PI * 2, (rng() - 0.5) * 0.032);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pilingGeoms.push(prepForMerge(postGeom, dummy.matrix));
      postGeom.dispose();

      if (isBollardBay) {
        const bandGeom = new THREE.CylinderGeometry(radius * 0.98, radius * 0.98, 0.05, 10);
        dummy.position.set(px, topY - 0.12, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        ironGeoms.push(prepForMerge(bandGeom, dummy.matrix));
        bandGeom.dispose();
      }
    }

    // Transverse cap-beam
    const capGeom = new THREE.BoxGeometry(0.18, 0.19, deckWidth - 0.14);
    dummy.position.set(px, deckY - 0.22, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    timberGeoms.push(prepForMerge(capGeom, dummy.matrix));
    capGeom.dispose();

    // Diagonal cross-braces in the tidal splash zone
    if (b >= 1) {
      for (const dir of [-1, 1]) {
        const braceLen = Math.hypot(pilingSpanHalf * 2.0, 0.95);
        const braceGeom = new THREE.BoxGeometry(0.08, 0.11, braceLen);
        dummy.position.set(px + dir * 0.09, deckY - 0.72, 0);
        dummy.rotation.set(dir * Math.atan2(0.95, pilingSpanHalf * 2.0), 0, 0);
        dummy.updateMatrix();
        pilingGeoms.push(prepForMerge(braceGeom, dummy.matrix));
        braceGeom.dispose();
      }
    }
  }

  // 3) Three longitudinal timber stringers extending back into the stone abutment
  for (const sz of [-0.88, 0.0, 0.88]) {
    const sGeom = new THREE.BoxGeometry(JETTY_LENGTH + 0.95, 0.14, 0.13);
    dummy.position.set(JETTY_LENGTH * 0.5 - 0.42, deckY - 0.09, sz);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    timberGeoms.push(prepForMerge(sGeom, dummy.matrix));
    sGeom.dispose();
  }

  // 4) Side rub-rails & weathered north handrail
  for (const side of [-1, 1]) {
    const curbGeom = new THREE.BoxGeometry(JETTY_LENGTH + 0.15, 0.085, 0.11);
    dummy.position.set(JETTY_LENGTH * 0.5 - 0.15, deckY + 0.06, side * (deckWidth * 0.5 - 0.09));
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    timberGeoms.push(prepForMerge(curbGeom, dummy.matrix));
    curbGeom.dispose();
  }

  const railPostsX = [0.65, 2.55, 4.45, 6.35, 8.25];
  const railZ = -pilingSpanHalf - 0.12;
  for (const rx of railPostsX) {
    const rPostGeom = new THREE.BoxGeometry(0.095, 0.96, 0.095);
    dummy.position.set(rx, deckY + 0.48, railZ);
    dummy.rotation.set(0, 0, (rng() - 0.5) * 0.032);
    dummy.updateMatrix();
    timberGeoms.push(prepForMerge(rPostGeom, dummy.matrix));
    rPostGeom.dispose();
  }

  const topRailLen = railPostsX[railPostsX.length - 1] - railPostsX[0] + 0.18;
  const midX = (railPostsX[0] + railPostsX[railPostsX.length - 1]) * 0.5;
  const topRailGeom = new THREE.BoxGeometry(topRailLen, 0.07, 0.09);
  dummy.position.set(midX, deckY + 0.94, railZ);
  dummy.rotation.set(0, 0, 0);
  dummy.updateMatrix();
  timberGeoms.push(prepForMerge(topRailGeom, dummy.matrix));
  topRailGeom.dispose();

  const midRailGeom = new THREE.BoxGeometry(topRailLen, 0.055, 0.065);
  dummy.position.set(midX, deckY + 0.52, railZ);
  dummy.rotation.set(0, 0, 0);
  dummy.updateMatrix();
  timberGeoms.push(prepForMerge(midRailGeom, dummy.matrix));
  midRailGeom.dispose();

  // 5) Coiled weathered hemp mooring rope looped around the front seaward bollard
  const ropePostX = pilingBays[pilingBays.length - 1];
  const ropePostZ = pilingSpanHalf;
  for (let loop = 0; loop < 4; loop++) {
    const torus = new THREE.TorusGeometry(0.165, 0.022, 7, 16);
    dummy.position.set(ropePostX, deckY + 0.24 + loop * 0.042, ropePostZ);
    dummy.rotation.set(Math.PI * 0.5 + (loop - 1.5) * 0.03, 0, 0);
    dummy.updateMatrix();
    ropeGeoms.push(prepForMerge(torus, dummy.matrix));
    torus.dispose();
  }
  for (let c = 0; c < 3; c++) {
    const coil = new THREE.TorusGeometry(0.22 - c * 0.045, 0.02, 7, 18);
    dummy.position.set(ropePostX - 0.52, deckY + 0.045 + c * 0.008, ropePostZ - 0.24);
    dummy.rotation.set(Math.PI * 0.5, 0, 0);
    dummy.updateMatrix();
    ropeGeoms.push(prepForMerge(coil, dummy.matrix));
    coil.dispose();
  }

  // 6) Forged-iron coastal storm lantern bracket & housing on seaward bollard
  const lanternPostX = pilingBays[pilingBays.length - 1];
  const lanternPostZ = -pilingSpanHalf;
  const lanternX = lanternPostX + 0.34;
  const lanternY = deckY + 1.40;
  const lanternZ = lanternPostZ;

  const poleGeom = new THREE.CylinderGeometry(0.032, 0.038, 1.02, 8);
  dummy.position.set(lanternPostX, deckY + 1.15, lanternPostZ);
  dummy.rotation.set(0, 0, 0);
  dummy.updateMatrix();
  ironGeoms.push(prepForMerge(poleGeom, dummy.matrix));
  poleGeom.dispose();

  const armGeom = new THREE.BoxGeometry(0.42, 0.032, 0.032);
  dummy.position.set(lanternPostX + 0.16, deckY + 1.62, lanternPostZ);
  dummy.updateMatrix();
  ironGeoms.push(prepForMerge(armGeom, dummy.matrix));
  armGeom.dispose();

  const capCone = new THREE.ConeGeometry(0.13, 0.11, 8);
  dummy.position.set(lanternX, lanternY + 0.14, lanternZ);
  dummy.updateMatrix();
  ironGeoms.push(prepForMerge(capCone, dummy.matrix));
  capCone.dispose();

  const baseCup = new THREE.CylinderGeometry(0.09, 0.10, 0.06, 8);
  dummy.position.set(lanternX, lanternY - 0.12, lanternZ);
  dummy.updateMatrix();
  ironGeoms.push(prepForMerge(baseCup, dummy.matrix));
  baseCup.dispose();

  // Attach merged static meshes (1 draw call per material!)
  const addMerged = (geoms: THREE.BufferGeometry[], mat: THREE.Material, name: string, cast = true) => {
    const mesh = new THREE.Mesh(mergeGroupGeoms(geoms), mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    jetty.add(mesh);
  };
  addMerged(stoneGeoms, materials.cairnStone, 'jetty_stone_abutment_mesh');
  addMerged(pilingGeoms, materials.jettyPiling, 'jetty_pilings_braces_mesh');
  addMerged(timberGeoms, materials.jettyPlank, 'jetty_framing_rails_mesh');
  addMerged(ironGeoms, materials.ironHardware, 'jetty_iron_hardware_mesh', false);
  addMerged(ropeGeoms, materials.mooringRope, 'jetty_mooring_rope_mesh', false);

  // Glowing lantern glass body + warm local PointLight
  const glassBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.07, 0.21, 8),
    materials.lanternGlass,
  );
  glassBody.name = 'jetty_lantern_glass';
  glassBody.position.set(lanternX, lanternY, lanternZ);
  jetty.add(glassBody);

  const lanternLight = new THREE.PointLight('#ff9c42', 5.4, 12.5, 1.6);
  lanternLight.position.set(lanternX, lanternY, lanternZ);
  lanternLight.castShadow = false;
  jetty.add(lanternLight);

  // 7) Instanced individual weathered deck planks (extends cleanly onto shore abutment)
  const plankCount = 46;
  const plankStartX = -0.55;
  const plankSpan = JETTY_LENGTH + 0.55;
  const plankSpacing = plankSpan / plankCount;
  const plankGeom = new THREE.BoxGeometry(plankSpacing * 0.84, 0.056, deckWidth);
  const plankInst = new THREE.InstancedMesh(plankGeom, materials.jettyPlank, plankCount);
  plankInst.name = 'jetty_deck_planks';
  plankInst.castShadow = true;
  plankInst.receiveShadow = true;

  for (let i = 0; i < plankCount; i++) {
    const x = plankStartX + i * plankSpacing;
    dummy.position.set(
      x + (rng() - 0.5) * 0.006,
      deckY + (rng() - 0.5) * 0.011,
      (rng() - 0.5) * 0.032,
    );
    dummy.rotation.set(
      (rng() - 0.5) * 0.012,
      (rng() - 0.5) * 0.014,
      (rng() - 0.5) * 0.008,
    );
    dummy.scale.set(0.96 + rng() * 0.08, 0.92 + rng() * 0.16, 0.97 + rng() * 0.06);
    dummy.updateMatrix();
    plankInst.setMatrixAt(i, dummy.matrix);
  }
  plankInst.instanceMatrix.needsUpdate = true;
  jetty.add(plankInst);

  setStagecraftMeta(jetty, {
    role: 'hero',
    relation: {
      kind: 'embeddedIn',
      targetName: terrain.name || 'highland_coastal_terrain',
      depth: 0.5,
    },
  });

  return {
    group: jetty,
    lanternLight,
    update(elapsed: number) {
      const flicker =
        1.0 +
        Math.sin(elapsed * 4.3) * 0.06 +
        Math.sin(elapsed * 11.7) * 0.035 +
        Math.cos(elapsed * 7.1) * 0.025;
      lanternLight.intensity = 5.4 * flicker;
      materials.lanternGlass.emissiveIntensity = 2.55 * flicker;
    },
  };
}

/**
 * Places weathered flat highland flagstones embedded cleanly along the coastal footpath
 * winding down from the cliffs past the cairn straight onto the timber jetty.
 */
export function buildPathFlagstones(
  pathCurve: THREE.CatmullRomCurve3,
  terrain: THREE.Object3D,
  materials: HighlandMaterials,
): THREE.InstancedMesh {
  const rng = createRng(6217);
  const count = 24;
  const geom = createFieldstoneGeometry(0.45, 0.09, 0.35, 6219);
  const inst = new THREE.InstancedMesh(geom, materials.flagstone, count);
  inst.name = 'coastal_path_flagstones';
  inst.receiveShadow = true;
  inst.castShadow = false;

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const qAlign = new THREE.Quaternion();
  const qYaw = new THREE.Quaternion();

  for (let i = 0; i < count; i++) {
    const t = 0.05 + (i / (count - 1)) * 0.88;
    const p = pathCurve.getPointAt(t);
    pathCurve.getTangentAt(t, tangent);
    side.set(-tangent.z, 0, tangent.x).normalize();

    const lateralOffset = (rng() - 0.5) * 0.42;
    const x = p.x + side.x * lateralOffset;
    const z = p.z + side.z * lateralOffset;
    const y = sampleTerrainHeight(x, z);

    const eps = 0.25;
    const hx = sampleTerrainHeight(x + eps, z) - sampleTerrainHeight(x - eps, z);
    const hz = sampleTerrainHeight(x, z + eps) - sampleTerrainHeight(x, z - eps);
    normal.set(-hx, 2 * eps, -hz).normalize();

    qAlign.setFromUnitVectors(up, normal);
    qYaw.setFromAxisAngle(up, Math.atan2(tangent.x, tangent.z) + (rng() - 0.5) * 0.7);
    dummy.quaternion.multiplyQuaternions(qAlign, qYaw);
    dummy.position.set(x, y - 0.015, z);
    dummy.scale.set(0.78 + rng() * 0.45, 0.85 + rng() * 0.3, 0.75 + rng() * 0.45);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;

  setStagecraftMeta(inst, {
    role: 'terrain',
    relation: {
      kind: 'embeddedIn',
      targetName: terrain.name || 'highland_coastal_terrain',
      depth: 0.05,
    },
    allowOverlap: true,
  });

  return inst;
}
