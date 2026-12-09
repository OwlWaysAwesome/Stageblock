import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import { JETTY_END_XZ, JETTY_START_XZ, sampleTerrainHeight } from './terrain';
import { createWeatheredSlabGeometry, mulberry32, safeMergeGeometries } from './geomUtils';
import type { HighlandMaterials } from './materials';

export interface JettyHandle {
  group: THREE.Group;
  lanternLight: THREE.PointLight;
  update(elapsed: number): void;
  dispose(): void;
}

/**
 * Builds an old weathered Scottish timber cove jetty jutting from a broad dry-stone
 * shoreline abutment at JETTY_START_XZ out into the sheltered sea cove at JETTY_END_XZ.
 * Every piling extends 0.75m below the local seabed height so nothing ever floats.
 */
export function createTimberJetty(
  materials: HighlandMaterials,
  terrainName: string,
): JettyHandle {
  const rand = mulberry32(9021);

  const startX = JETTY_START_XZ[0];
  const startZ = JETTY_START_XZ[1];
  const endX = JETTY_END_XZ[0];
  const endZ = JETTY_END_XZ[1];

  const dx = endX - startX;
  const dz = endZ - startZ;
  const totalLen = Math.hypot(dx, dz);
  const yaw = Math.atan2(dx, dz);

  const deckY = 1.12;
  const deckWidth = 2.3;
  const halfW = deckWidth * 0.5;

  const woodParts: THREE.BufferGeometry[] = [];
  const stoneParts: THREE.BufferGeometry[] = [];
  const ironParts: THREE.BufferGeometry[] = [];
  const ropeParts: THREE.BufferGeometry[] = [];
  const rawGeoms: THREE.BufferGeometry[] = [];

  const localToWorldXZ = (lx: number, lz: number): [number, number] => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    return [startX + lx * cosY + lz * sinY, startZ - lx * sinY + lz * cosY];
  };

  // 1) Broad battered dry-stone landward abutment deeply anchored into the rocky shore bank
  const abutCore = new THREE.BoxGeometry(deckWidth + 1.05, 3.0, 4.2);
  abutCore.translate(0, deckY - 1.54, -0.25);
  stoneParts.push(abutCore);
  rawGeoms.push(abutCore);

  // Flared stone wing-walls tying both sides seamlessly into the coastal slope
  for (const side of [-1, 1]) {
    const wing = new THREE.BoxGeometry(0.85, 2.6, 2.8);
    wing.rotateY(side * -0.28);
    wing.translate(side * (halfW + 0.52), deckY - 1.48, -0.75);
    stoneParts.push(wing);
    rawGeoms.push(wing);
  }

  // Dressed granite cheek-wall stones anchoring the abutment into the bank
  for (let i = 0; i < 18; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    const lz = -1.4 + (row % 5) * 0.68;
    const ly = deckY - 0.16 - Math.floor(row / 5) * 0.44;
    const slab = createWeatheredSlabGeometry(
      0.38 + rand() * 0.12,
      0.22 + rand() * 0.06,
      0.36 + rand() * 0.09,
      2000 + i,
      1,
    );
    slab.rotateY((rand() - 0.5) * 0.25);
    slab.translate(side * (halfW + 0.24), ly, lz);
    stoneParts.push(slab);
    rawGeoms.push(slab);
  }

  // Smooth granite threshold slabs bridging footpath flush onto the first timber planks
  for (let k = -1; k <= 1; k++) {
    const rampStone = createWeatheredSlabGeometry(0.46, 0.16, 0.52, 2100 + k, 1);
    rampStone.rotateX(0.1);
    rampStone.translate(k * 0.72, deckY - 0.12, -1.65);
    stoneParts.push(rampStone);
    rawGeoms.push(rampStone);
  }

  // 2) Paired weathered timber pilings extending cleanly down into the seabed
  const numBents = 7;
  const firstBentZ = 1.55;
  const lastBentZ = totalLen - 0.22;
  const pilingOffsetX = halfW - 0.18;

  for (let b = 0; b < numBents; b++) {
    const t = b / (numBents - 1);
    const lz = firstBentZ + (lastBentZ - firstBentZ) * t;
    const isBollardBent = b === 0 || b === 3 || b === numBents - 1;

    for (const side of [-1, 1]) {
      const lx = side * pilingOffsetX;
      const [wx, wz] = localToWorldXZ(lx, lz);
      const seabedY = sampleTerrainHeight(wx, wz);
      const bottomY = Math.min(seabedY - 0.75, -0.65);

      const isLanternPost = b === numBents - 1 && side === -1;
      const topY = isLanternPost
        ? deckY + 2.02
        : isBollardBent
          ? deckY + 0.74 + (rand() - 0.5) * 0.07
          : deckY - 0.08;

      const h = topY - bottomY;
      const radius = isLanternPost ? 0.14 : 0.13 + (rand() - 0.5) * 0.015;
      const post = new THREE.CylinderGeometry(radius * 0.92, radius * 1.06, h, 9);
      post.translate(0, bottomY + h * 0.5, 0);
      post.rotateX((rand() - 0.5) * 0.022);
      post.rotateZ((rand() - 0.5) * 0.022);
      post.translate(lx, 0, lz);
      woodParts.push(post);
      rawGeoms.push(post);

      if (isBollardBent && !isLanternPost) {
        const band = new THREE.CylinderGeometry(radius * 1.02, radius * 1.02, 0.06, 9);
        band.translate(lx, topY - 0.12, lz);
        ironParts.push(band);
        rawGeoms.push(band);
      }

      if ((b === 3 && side === 1) || (b === numBents - 1 && side === 1)) {
        for (let r = 0; r < 4; r++) {
          const coil = new THREE.TorusGeometry(radius + 0.028, 0.024, 6, 14);
          coil.rotateX(Math.PI / 2 + (rand() - 0.5) * 0.08);
          coil.translate(lx, deckY + 0.24 + r * 0.046, lz);
          ropeParts.push(coil);
          rawGeoms.push(coil);
        }
      }
    }

    const bearer = new THREE.BoxGeometry(deckWidth + 0.12, 0.17, 0.16);
    bearer.translate(0, deckY - 0.2, lz);
    woodParts.push(bearer);
    rawGeoms.push(bearer);

    if (b >= 2) {
      const braceSpan = pilingOffsetX * 2;
      const braceDrop = 0.85;
      const braceLen = Math.hypot(braceSpan, braceDrop);
      const braceAngle = Math.atan2(braceDrop, braceSpan);

      for (const dir of [-1, 1]) {
        const brace = new THREE.BoxGeometry(braceLen, 0.09, 0.065);
        brace.rotateZ(dir * braceAngle);
        brace.translate(0, deckY - 0.65, lz + dir * 0.1);
        woodParts.push(brace);
        rawGeoms.push(brace);
      }
    }
  }

  // 3) Longitudinal stringers running full length back into the stone abutment
  const stringerLen = totalLen + 1.4;
  for (const sx of [-pilingOffsetX + 0.06, 0, pilingOffsetX - 0.06]) {
    const stringer = new THREE.BoxGeometry(0.14, 0.15, stringerLen);
    stringer.translate(sx, deckY - 0.1, totalLen * 0.5 - 0.65);
    woodParts.push(stringer);
    rawGeoms.push(stringer);
  }

  // 4) Side curb rails
  for (const side of [-1, 1]) {
    const curb = new THREE.BoxGeometry(0.11, 0.09, totalLen + 0.4);
    curb.translate(side * (halfW - 0.06), deckY + 0.075, totalLen * 0.5 - 0.25);
    woodParts.push(curb);
    rawGeoms.push(curb);
  }

  // 5) Individual weathered deck planks seamlessly anchored back onto the stone abutment
  const plankStartZ = -1.25;
  const plankEndZ = totalLen + 0.05;
  const plankPitch = 0.25;
  const plankCount = Math.floor((plankEndZ - plankStartZ) / plankPitch);

  for (let i = 0; i < plankCount; i++) {
    const pz = plankStartZ + i * plankPitch;
    const pw = deckWidth + (rand() - 0.5) * 0.08;
    const pd = 0.22 + (rand() - 0.5) * 0.014;
    const ph = 0.058 + (rand() - 0.5) * 0.008;
    const plank = new THREE.BoxGeometry(pw, ph, pd);
    plank.rotateZ((rand() - 0.5) * 0.012);
    plank.rotateY((rand() - 0.5) * 0.014);
    plank.translate((rand() - 0.5) * 0.025, deckY + (rand() - 0.5) * 0.009, pz);
    woodParts.push(plank);
    rawGeoms.push(plank);
  }

  // 6) Weathered slatted wooden fishermen's crate + coiled deck rope
  const crateX = 0.52;
  const crateZ = totalLen - 2.35;
  const crateW = 0.68;
  const crateH = 0.46;
  const crateD = 0.48;
  const crateYaw = -0.26;
  const addCratePiece = (geo: THREE.BufferGeometry) => {
    geo.rotateY(crateYaw);
    geo.translate(crateX, deckY + 0.03, crateZ);
    woodParts.push(geo);
    rawGeoms.push(geo);
  };
  for (const cx of [-crateW * 0.44, crateW * 0.44]) {
    for (const cz of [-crateD * 0.44, crateD * 0.44]) {
      const cp = new THREE.BoxGeometry(0.055, crateH, 0.055);
      cp.translate(cx, crateH * 0.5, cz);
      addCratePiece(cp);
    }
  }
  for (let s = 0; s < 3; s++) {
    const sy = 0.08 + s * 0.145;
    for (const sz of [-crateD * 0.48, crateD * 0.48]) {
      const slat = new THREE.BoxGeometry(crateW, 0.1, 0.025);
      slat.translate(0, sy, sz);
      addCratePiece(slat);
    }
    for (const sx of [-crateW * 0.48, crateW * 0.48]) {
      const slat = new THREE.BoxGeometry(0.025, 0.1, crateD);
      slat.translate(sx, sy, 0);
      addCratePiece(slat);
    }
  }
  const crateLid = new THREE.BoxGeometry(crateW + 0.02, 0.035, crateD + 0.02);
  crateLid.translate(0, crateH + 0.015, 0);
  addCratePiece(crateLid);

  for (let ring = 0; ring < 3; ring++) {
    const deckCoil = new THREE.TorusGeometry(0.14 + ring * 0.052, 0.024, 6, 16);
    deckCoil.rotateX(Math.PI / 2);
    deckCoil.translate(-0.46, deckY + 0.052, totalLen - 3.6);
    ropeParts.push(deckCoil);
    rawGeoms.push(deckCoil);
  }

  for (const cz of [4.0, 8.2]) {
    const cleatBase = new THREE.BoxGeometry(0.07, 0.05, 0.24);
    cleatBase.translate(halfW - 0.06, deckY + 0.14, cz);
    const cleatHorn = new THREE.BoxGeometry(0.05, 0.04, 0.36);
    cleatHorn.translate(halfW - 0.06, deckY + 0.18, cz);
    ironParts.push(cleatBase, cleatHorn);
    rawGeoms.push(cleatBase, cleatHorn);
  }

  // 7) Seaward timber davit bracket + wrought-iron coastal oil storm lantern
  const lanternPostX = -pilingOffsetX;
  const lanternPostZ = lastBentZ;
  const bracketY = deckY + 1.88;

  const arm = new THREE.BoxGeometry(0.58, 0.08, 0.08);
  arm.translate(lanternPostX + 0.24, bracketY, lanternPostZ);
  woodParts.push(arm);
  rawGeoms.push(arm);

  const knee = new THREE.BoxGeometry(0.42, 0.065, 0.065);
  knee.rotateZ(Math.PI * 0.25);
  knee.translate(lanternPostX + 0.16, bracketY - 0.18, lanternPostZ);
  woodParts.push(knee);
  rawGeoms.push(knee);

  const lanternX = lanternPostX + 0.48;
  const lanternZ = lanternPostZ;
  const lanternCenterY = bracketY - 0.34;

  const chain = new THREE.CylinderGeometry(0.012, 0.012, 0.16, 6);
  chain.translate(lanternX, bracketY - 0.08, lanternZ);
  const cap = new THREE.ConeGeometry(0.15, 0.12, 8);
  cap.translate(lanternX, lanternCenterY + 0.16, lanternZ);
  const basePlate = new THREE.CylinderGeometry(0.13, 0.145, 0.07, 8);
  basePlate.translate(lanternX, lanternCenterY - 0.15, lanternZ);
  ironParts.push(chain, cap, basePlate);
  rawGeoms.push(chain, cap, basePlate);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const rod = new THREE.CylinderGeometry(0.008, 0.008, 0.26, 5);
    rod.translate(
      lanternX + Math.cos(a) * 0.115,
      lanternCenterY,
      lanternZ + Math.sin(a) * 0.115,
    );
    ironParts.push(rod);
    rawGeoms.push(rod);
  }

  const woodGeo = safeMergeGeometries(woodParts, false);
  const stoneGeo = safeMergeGeometries(stoneParts, false);
  const ironGeo = safeMergeGeometries(ironParts, false);
  const ropeGeo = safeMergeGeometries(ropeParts, false);
  for (const g of rawGeoms) g.dispose();

  const woodMesh = new THREE.Mesh(woodGeo, materials.jettyWood);
  woodMesh.name = 'jetty_timber_structure';
  woodMesh.castShadow = true;
  woodMesh.receiveShadow = true;

  const stoneMesh = new THREE.Mesh(stoneGeo, materials.cairnStone);
  stoneMesh.name = 'jetty_stone_abutment';
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;

  const ironMesh = new THREE.Mesh(ironGeo, materials.jettyIron);
  ironMesh.name = 'jetty_iron_hardware';
  ironMesh.castShadow = true;
  ironMesh.receiveShadow = true;

  const ropeMesh = new THREE.Mesh(ropeGeo, materials.jettyRope);
  ropeMesh.name = 'jetty_mooring_ropes';
  ropeMesh.castShadow = true;
  ropeMesh.receiveShadow = true;

  const glassGeo = new THREE.CylinderGeometry(0.098, 0.092, 0.23, 10);
  glassGeo.translate(lanternX, lanternCenterY, lanternZ);
  const glassMesh = new THREE.Mesh(glassGeo, materials.lanternGlass);
  glassMesh.name = 'jetty_lantern_glass';

  const flameGeo = new THREE.SphereGeometry(0.046, 8, 6);
  flameGeo.scale(0.85, 1.45, 0.85);
  flameGeo.translate(lanternX, lanternCenterY - 0.01, lanternZ);
  const flameMesh = new THREE.Mesh(flameGeo, materials.lanternFlame);
  flameMesh.name = 'jetty_lantern_flame';

  const lanternLight = new THREE.PointLight('#ff6a18', 6.4, 15.5, 1.75);
  lanternLight.position.set(lanternX, lanternCenterY, lanternZ);
  lanternLight.castShadow = false;

  const group = new THREE.Group();
  group.name = 'coastal_timber_jetty';
  group.position.set(startX, 0, startZ);
  group.rotation.y = yaw;
  group.add(woodMesh, stoneMesh, ironMesh, ropeMesh, glassMesh, flameMesh, lanternLight);

  setStagecraftMeta(group, {
    role: 'hero',
    relation: { kind: 'embeddedIn', targetName: terrainName, depth: 1.2 },
  });

  const baseIntensity = 6.4;

  return {
    group,
    lanternLight,
    update(elapsed: number) {
      const flicker =
        0.92 +
        0.05 * Math.sin(elapsed * 5.7) +
        0.03 * Math.sin(elapsed * 13.1 + 1.4);
      lanternLight.intensity = baseIntensity * flicker;
      materials.lanternFlame.emissiveIntensity = 1.95 * flicker;
    },
    dispose() {
      woodGeo.dispose();
      stoneGeo.dispose();
      ironGeo.dispose();
      ropeGeo.dispose();
      glassGeo.dispose();
      flameGeo.dispose();
    },
  };
}
