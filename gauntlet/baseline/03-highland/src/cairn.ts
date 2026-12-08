import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, createRng, fbm3D } from './noise.ts';
import { CAIRN_POS, getTerrainHeight } from './terrain.ts';
import type { SceneTextures } from './textures.ts';

function createFlatStoneGeometry(seed: number, flatness: number): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(0.5, 2);
  const geom = mergeVertices(raw, 1e-4);
  raw.dispose();
  const pos = geom.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Sculpt into an angular flat-ish dry-stone slab
    const n1 = fbm3D(x * 2.4 + seed, y * 2.4 - seed * 0.7, z * 2.4 + seed * 1.3, 3);
    const n2 = fbm3D(x * 5.2 - seed * 1.1, y * 4.5 + seed, z * 5.2, 2);
    const disp = 1.0 + n1 * 0.28 + n2 * 0.1;

    x *= disp * 1.18;
    z *= disp * 1.04;
    y *= flatness * (0.85 + n1 * 0.25);

    // Slightly flatten top and bottom faces for authentic stacked stone beds
    const cap = flatness * 0.42;
    if (y > cap) y = cap + (y - cap) * 0.35;
    if (y < -cap) y = -cap + (y + cap) * 0.35;

    pos.setXYZ(i, x, y, z);
  }

  geom.computeVertexNormals();
  return geom;
}

export function createStoneCairn(textures: SceneTextures): THREE.Group {
  const group = new THREE.Group();
  group.name = 'WeatheredStoneCairn';

  const rng = createRng(441907);
  const cx = CAIRN_POS.x;
  const cz = CAIRN_POS.y;
  const baseTerrainY = getTerrainHeight(cx, cz);

  // Broad mossy stone knoll foundation embedded deeply so the cairn grows organically from the slope
  const plinthGeom = new THREE.CylinderGeometry(1.22, 2.25, 1.15, 16, 3);
  const pPos = plinthGeom.attributes.position as THREE.BufferAttribute;
  const pCols = new Float32Array(pPos.count * 3);
  const darkRock = new THREE.Color(0x3a4042);
  const mossTop = new THREE.Color(0x455832);
  const colTmp = new THREE.Color();

  for (let i = 0; i < pPos.count; i++) {
    const px = pPos.getX(i);
    const py = pPos.getY(i);
    const pz = pPos.getZ(i);
    const n = fbm3D(px * 1.4 + 3.2, py * 1.4, pz * 1.4 - 2.1, 3);
    pPos.setXYZ(i, px * (1 + n * 0.18), py + n * 0.1, pz * (1 + n * 0.18));

    const topBlend = clamp((py + 0.55) / 1.15, 0, 1);
    colTmp.copy(darkRock).lerp(mossTop, clamp(topBlend * 0.72 + n * 0.2, 0, 1));
    pCols[i * 3] = colTmp.r;
    pCols[i * 3 + 1] = colTmp.g;
    pCols[i * 3 + 2] = colTmp.b;
  }
  plinthGeom.setAttribute('color', new THREE.BufferAttribute(pCols, 3));
  plinthGeom.computeVertexNormals();

  const plinthMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: textures.rockBump,
    bumpScale: 0.18,
    roughness: 0.92,
    metalness: 0.04,
  });
  const plinth = new THREE.Mesh(plinthGeom, plinthMat);
  plinth.position.set(cx, baseTerrainY - 0.54, cz);
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  group.add(plinth);

  // Prepare instanced stone matrices & colors across 2 flat-stone slab variants
  const stoneGeomA = createFlatStoneGeometry(11.4, 0.48);
  const stoneGeomB = createFlatStoneGeometry(29.8, 0.58);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    bumpMap: textures.rockBump,
    bumpScale: 0.1,
    roughness: 0.88,
    metalness: 0.05,
  });

  interface StonePlacement {
    variant: 0 | 1;
    matrix: THREE.Matrix4;
    color: THREE.Color;
  }

  const placements: StonePlacement[] = [];
  const dummy = new THREE.Object3D();

  const palette = [
    new THREE.Color(0x646a6c), // weathered slate
    new THREE.Color(0x7c7f7a), // pale highland granite
    new THREE.Color(0x555c5a), // damp dark basalt
    new THREE.Color(0x746d61), // iron-tinted gneiss
    new THREE.Color(0x6b7760), // lichen-kissed stone
    new THREE.Color(0x889083), // pale sea-lichen crust
  ];

  const pickStoneColor = (heightFactor: number): THREE.Color => {
    const base = palette[Math.floor(rng() * palette.length)].clone();
    // Slight mossy darkening near base, paler salt-bleached lichen higher up
    if (heightFactor < 0.28) {
      base.lerp(new THREE.Color(0x3a492d), 0.32 * (1 - heightFactor / 0.28));
    } else if (heightFactor > 0.65 && rng() > 0.45) {
      base.lerp(new THREE.Color(0x737b6c), 0.24);
    }
    const jitter = 0.88 + rng() * 0.24;
    base.multiplyScalar(jitter);
    return base;
  };

  // Build 10 interlocking tapered courses forming an unmistakable highland stone cairn (~3.0m tall)
  const layers = 10;
  const totalHeight = 2.92;
  let currentY = baseTerrainY - 0.04;

  for (let layer = 0; layer < layers; layer++) {
    const t = layer / (layers - 1);
    const layerHeight = (totalHeight / layers) * (1.14 - t * 0.28);
    const ringRadius = Math.max(0.16, 1.12 * Math.pow(1 - t * 0.84, 1.06));
    const stoneCount = Math.max(4, Math.round(14 - t * 9.0));
    const angleOffset = layer * 0.57 + rng() * 0.4;

    for (let s = 0; s < stoneCount; s++) {
      const ang = angleOffset + (s / stoneCount) * Math.PI * 2 + (rng() - 0.5) * 0.22;
      const r = ringRadius * (0.86 + rng() * 0.24);
      const sx = cx + Math.cos(ang) * r;
      const sz = cz + Math.sin(ang) * r;
      const sy = currentY + (rng() - 0.5) * 0.05;

      const scaleBase = (0.56 - t * 0.22) * (0.85 + rng() * 0.34);
      dummy.position.set(sx, sy, sz);
      dummy.rotation.set(
        (rng() - 0.5) * 0.22,
        ang + Math.PI * 0.5 + (rng() - 0.5) * 0.45,
        (rng() - 0.5) * 0.22
      );
      dummy.scale.set(
        scaleBase * (1.05 + rng() * 0.32),
        scaleBase * (0.72 + rng() * 0.38),
        scaleBase * (0.85 + rng() * 0.28)
      );
      dummy.updateMatrix();

      placements.push({
        variant: rng() > 0.48 ? 0 : 1,
        matrix: dummy.matrix.clone(),
        color: pickStoneColor(t),
      });
    }

    // Inner core fill stones on lower layers so no light leaks through gaps
    if (layer < 6) {
      const coreCount = layer < 3 ? 3 : 2;
      for (let c = 0; c < coreCount; c++) {
        const ang = rng() * Math.PI * 2;
        const r = ringRadius * 0.4 * rng();
        dummy.position.set(cx + Math.cos(ang) * r, currentY + 0.02, cz + Math.sin(ang) * r);
        dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
        const sc = 0.52 - t * 0.16;
        dummy.scale.set(sc * 1.15, sc * 0.85, sc * 1.05);
        dummy.updateMatrix();
        placements.push({
          variant: 1,
          matrix: dummy.matrix.clone(),
          color: pickStoneColor(t * 0.5),
        });
      }
    }

    currentY += layerHeight;
  }

  // Prominent flat tilted weathered capstone crowning the cairn
  dummy.position.set(cx + 0.03, currentY + 0.04, cz - 0.02);
  dummy.rotation.set(0.11, 0.85, -0.09);
  dummy.scale.set(0.68, 0.36, 0.56);
  dummy.updateMatrix();
  placements.push({
    variant: 0,
    matrix: dummy.matrix.clone(),
    color: new THREE.Color(0x6d746a),
  });

  // Two small traveler's cairn stones balanced atop the capstone
  dummy.position.set(cx - 0.04, currentY + 0.2, cz + 0.03);
  dummy.rotation.set(0.05, 1.4, 0.08);
  dummy.scale.set(0.32, 0.24, 0.28);
  dummy.updateMatrix();
  placements.push({
    variant: 1,
    matrix: dummy.matrix.clone(),
    color: new THREE.Color(0x5b5f5c),
  });

  dummy.position.set(cx + 0.01, currentY + 0.33, cz + 0.01);
  dummy.rotation.set(-0.08, 2.3, 0.04);
  dummy.scale.set(0.2, 0.18, 0.18);
  dummy.updateMatrix();
  placements.push({
    variant: 0,
    matrix: dummy.matrix.clone(),
    color: new THREE.Color(0x757b70),
  });

  // Fallen loose stones settled into the mossy knoll turf around the base
  for (let i = 0; i < 16; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = 1.25 + rng() * 1.15;
    const fx = cx + Math.cos(ang) * dist;
    const fz = cz + Math.sin(ang) * dist;
    const fy = getTerrainHeight(fx, fz);
    const sc = 0.28 + rng() * 0.34;
    dummy.position.set(fx, fy - sc * 0.06, fz);
    dummy.rotation.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5);
    dummy.scale.set(sc * (1.0 + rng() * 0.4), sc * 0.62, sc * (0.8 + rng() * 0.35));
    dummy.updateMatrix();
    placements.push({
      variant: rng() > 0.5 ? 0 : 1,
      matrix: dummy.matrix.clone(),
      color: pickStoneColor(0.1),
    });
  }

  // Split into 2 InstancedMeshes (1 per stone slab geometry)
  const listA = placements.filter((p) => p.variant === 0);
  const listB = placements.filter((p) => p.variant === 1);

  for (const [geom, list] of [
    [stoneGeomA, listA],
    [stoneGeomB, listB],
  ] as const) {
    if (list.length === 0) continue;
    const inst = new THREE.InstancedMesh(geom, stoneMat, list.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    for (let i = 0; i < list.length; i++) {
      inst.setMatrixAt(i, list[i].matrix);
      inst.setColorAt(i, list[i].color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  return group;
}
