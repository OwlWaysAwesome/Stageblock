import * as THREE from 'three';
import { createWeatheredSlabGeometry, mulberry32, safeMergeGeometries } from './geomUtils';

export interface CairnHandle {
  group: THREE.Group;
  dispose(): void;
}

/**
 * Builds an authentic, rugged ancient Scottish highland dry-stone cairn (~2.9m tall,
 * ~2.7m base diameter) with heavy irregular interlocking granite boulders & asymmetric
 * weathered stone shoulders (avoiding uniform stepped rings), paired with a leaning
 * weathered oak trail marker post.
 */
export function createStoneCairn(
  stoneMat: THREE.MeshStandardMaterial,
  woodMat: THREE.MeshStandardMaterial,
): CairnHandle {
  const rand = mulberry32(4217);
  const stoneParts: THREE.BufferGeometry[] = [];
  const woodParts: THREE.BufferGeometry[] = [];
  const rawGeoms: THREE.BufferGeometry[] = [];

  // 1) Rugged irregular dry-stone core with deep rocky contour so zero light leaks through
  const core = new THREE.CylinderGeometry(0.46, 1.24, 2.25, 11, 6);
  const corePos = core.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < corePos.count; i++) {
    const x = corePos.getX(i);
    const y = corePos.getY(i);
    const z = corePos.getZ(i);
    const j = 1.0 + 0.14 * Math.sin(y * 2.7 + x * 3.1) * Math.cos(z * 2.9 + 0.6);
    corePos.setXYZ(i, x * j, y, z * j);
  }
  core.translate(0, 1.08, 0);
  core.computeVertexNormals();
  stoneParts.push(core);
  rawGeoms.push(core);

  // 2) Organic scattered interlocking dry-stone boulders forming a weathered highland cairn mound
  //    (varied stone heights & random vertical jitter break up artificial horizontal banding)
  let seedCounter = 300;
  const totalStones = 44;
  for (let i = 0; i < totalStones; i++) {
    const hFrac = i / (totalStones - 1); // 0 at base -> 1 near top
    const y = 0.22 + hFrac * 2.15 + (rand() - 0.5) * 0.18;
    // Slight domed-cone taper profile characteristic of old Scottish summit/coastal cairns
    const profileR = (1.16 * Math.pow(1.0 - hFrac * 0.84, 0.85)) * (0.82 + rand() * 0.26);
    const angle = i * 2.39996 + (rand() - 0.5) * 0.42; // golden-angle spiral avoids aligned rings!

    const sizeScale = THREE.MathUtils.lerp(1.15, 0.58, hFrac);
    const rx = (0.36 + rand() * 0.24) * sizeScale;
    const ry = (0.24 + rand() * 0.16) * sizeScale;
    const rz = (0.32 + rand() * 0.22) * sizeScale;

    const stone = createWeatheredSlabGeometry(rx, ry, rz, seedCounter++, 1);
    stone.rotateX((rand() - 0.5) * 0.34);
    stone.rotateY(angle + (rand() - 0.5) * 0.8);
    stone.rotateZ((rand() - 0.5) * 0.34);
    stone.translate(Math.cos(angle) * profileR, y, Math.sin(angle) * profileR);
    stoneParts.push(stone);
    rawGeoms.push(stone);
  }

  // 3) Asymmetric weathered capstone & standing granite crown stone
  const capStone = createWeatheredSlabGeometry(0.5, 0.24, 0.42, 921, 1);
  capStone.rotateY(0.62);
  capStone.rotateZ(0.08);
  capStone.translate(0.04, 2.52, -0.02);
  stoneParts.push(capStone);
  rawGeoms.push(capStone);

  const crownRock = createWeatheredSlabGeometry(0.26, 0.32, 0.22, 922, 1);
  crownRock.rotateY(1.25);
  crownRock.rotateZ(-0.11);
  crownRock.translate(-0.04, 2.79, 0.03);
  stoneParts.push(crownRock);
  rawGeoms.push(crownRock);

  // 4) Broad grounded talus & mossy plinth boulders anchoring the cairn naturally into the knoll
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + rand() * 0.45;
    const r = 1.32 + rand() * 0.42;
    const talus = createWeatheredSlabGeometry(
      0.36 + rand() * 0.2,
      0.22 + rand() * 0.12,
      0.32 + rand() * 0.18,
      970 + i,
      1,
    );
    talus.rotateY(rand() * Math.PI * 2);
    talus.rotateZ((rand() - 0.5) * 0.28);
    talus.translate(Math.cos(a) * r, 0.12, Math.sin(a) * r);
    stoneParts.push(talus);
    rawGeoms.push(talus);
  }

  // 5) Leaning weathered oak waymarker post wedged into the cairn's seaward shoulder
  const post = new THREE.CylinderGeometry(0.062, 0.082, 1.85, 8);
  post.translate(0, 0.92, 0);
  post.rotateZ(0.14);
  post.rotateX(-0.06);
  post.translate(1.22, -0.02, 0.46);
  woodParts.push(post);
  rawGeoms.push(post);

  const board = new THREE.BoxGeometry(0.56, 0.14, 0.042);
  board.rotateZ(-0.06);
  board.rotateY(-0.55);
  board.translate(1.26, 1.54, 0.52);
  woodParts.push(board);
  rawGeoms.push(board);

  const mergedStoneGeo = safeMergeGeometries(stoneParts, false);
  const mergedWoodGeo = safeMergeGeometries(woodParts, false);
  for (const g of rawGeoms) g.dispose();

  const stoneMesh = new THREE.Mesh(mergedStoneGeo, stoneMat);
  stoneMesh.name = 'cairn_dry_stone_body';
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;

  const postMesh = new THREE.Mesh(mergedWoodGeo, woodMat);
  postMesh.name = 'cairn_waymarker_post';
  postMesh.castShadow = true;
  postMesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = 'highland_stone_cairn';
  group.add(stoneMesh, postMesh);

  return {
    group,
    dispose() {
      mergedStoneGeo.dispose();
      mergedWoodGeo.dispose();
    },
  };
}
