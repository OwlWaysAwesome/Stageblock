import * as THREE from 'three';
import { mulberry32 } from './geomUtils';

export interface HighlandFloraTemplates {
  heatherMesh: THREE.Mesh;
  tussockMesh: THREE.Mesh;
  dispose(): void;
}

/**
 * Builds ultra-lean branching tufted Scottish highland heather shrubs (crossed woody
 * feathery sprigs — NOT lumpy low-poly rocks!) and wind-swept coastal marram tussocks.
 */
export function createHighlandFloraTemplates(
  heatherMat: THREE.MeshStandardMaterial,
  tussockMat: THREE.MeshStandardMaterial,
): HighlandFloraTemplates {
  const rand = mulberry32(7419);

  // 1) Branching tufted Scottish heather bush (crossed feathered sprig blades, dark woody stem -> muted russet-plum flower tips)
  const hPos: number[] = [];
  const hNorm: number[] = [];
  const hUv: number[] = [];
  const hCol: number[] = [];

  const windX = -0.82;
  const windZ = -0.57;
  const sprigCount = 16;

  for (let s = 0; s < sprigCount; s++) {
    const angle = (s / sprigCount) * Math.PI * 2 + (rand() - 0.5) * 0.4;
    const r = 0.06 + rand() * 0.24;
    const bx = Math.cos(angle) * r;
    const bz = Math.sin(angle) * r;
    const h = 0.22 + rand() * 0.2;
    const w = 0.075 + rand() * 0.045;
    const outX = Math.cos(angle) * 0.3 + windX * 0.25;
    const outZ = Math.sin(angle) * 0.3 + windZ * 0.25;
    const sx = -Math.sin(angle) * w;
    const sz = Math.cos(angle) * w;

    // Slight variety between mossy-olive woody heather stems and muted highland purple-russet tips
    const isBlossom = rand() > 0.35;
    const tipR = isBlossom ? 0.92 : 0.7;
    const tipG = isBlossom ? 0.68 : 0.78;
    const tipB = isBlossom ? 0.76 : 0.56;

    const p0L = [bx - sx * 0.45, 0.0, bz - sz * 0.45];
    const p0R = [bx + sx * 0.45, 0.0, bz + sz * 0.45];
    const p1L = [bx + outX * 0.22 - sx, h * 0.58, bz + outZ * 0.22 - sz];
    const p1R = [bx + outX * 0.22 + sx, h * 0.58, bz + outZ * 0.22 + sz];
    const p2 = [bx + outX * 0.42, h, bz + outZ * 0.42];

    const pushH = (p: number[], u: number, v: number) => {
      hPos.push(p[0], p[1], p[2]);
      hNorm.push(outX * 0.3, 0.95, outZ * 0.3);
      hUv.push(u, v);
      const shade = 0.42 + v * 0.62;
      hCol.push(
        shade * THREE.MathUtils.lerp(0.55, tipR, v),
        shade * THREE.MathUtils.lerp(0.6, tipG, v),
        shade * THREE.MathUtils.lerp(0.42, tipB, v),
      );
    };

    pushH(p0L, 0, 0);
    pushH(p0R, 1, 0);
    pushH(p1R, 1, 0.6);

    pushH(p0L, 0, 0);
    pushH(p1R, 1, 0.6);
    pushH(p1L, 0, 0.6);

    pushH(p1L, 0, 0.6);
    pushH(p1R, 1, 0.6);
    pushH(p2, 0.5, 1.0);
  }

  const heatherGeo = new THREE.BufferGeometry();
  heatherGeo.setAttribute('position', new THREE.Float32BufferAttribute(hPos, 3));
  heatherGeo.setAttribute('normal', new THREE.Float32BufferAttribute(hNorm, 3));
  heatherGeo.setAttribute('uv', new THREE.Float32BufferAttribute(hUv, 2));
  heatherGeo.setAttribute('color', new THREE.Float32BufferAttribute(hCol, 3));
  heatherGeo.computeBoundingBox();
  heatherGeo.computeBoundingSphere();

  const heatherMesh = new THREE.Mesh(heatherGeo, heatherMat);
  heatherMesh.name = 'highland_heather_template';

  // 2) Wind-swept coastal marram/sedge tussock grass clump (10 curved blades leaning downwind)
  const bladePositions: number[] = [];
  const bladeNormals: number[] = [];
  const bladeUvs: number[] = [];
  const bladeColors: number[] = [];

  const bladeCount = 11;
  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.38;
    const spread = 0.04 + rand() * 0.14;
    const baseX = Math.cos(angle) * spread;
    const baseZ = Math.sin(angle) * spread;
    const bladeH = 0.36 + rand() * 0.32;
    const bladeW = 0.036 + rand() * 0.015;
    const outX = Math.cos(angle) * 0.34 + windX * 0.74;
    const outZ = Math.sin(angle) * 0.34 + windZ * 0.74;
    const sideX = -Math.sin(angle) * bladeW;
    const sideZ = Math.cos(angle) * bladeW;

    const p0L = [baseX - sideX, 0.0, baseZ - sideZ];
    const p0R = [baseX + sideX, 0.0, baseZ + sideZ];
    const p1L = [baseX + outX * 0.2 - sideX * 0.58, bladeH * 0.54, baseZ + outZ * 0.2 - sideZ * 0.58];
    const p1R = [baseX + outX * 0.2 + sideX * 0.58, bladeH * 0.54, baseZ + outZ * 0.2 + sideZ * 0.58];
    const p2 = [baseX + outX * 0.54, bladeH * 0.92, baseZ + outZ * 0.54];

    const pushVert = (p: number[], u: number, v: number, shade: number) => {
      bladePositions.push(p[0], p[1], p[2]);
      bladeNormals.push(0, 1, 0);
      bladeUvs.push(u, v);
      bladeColors.push(shade * (0.68 + v * 0.42), shade * (0.74 + v * 0.34), shade * (0.5 + v * 0.18));
    };

    pushVert(p0L, 0, 0, 0.48);
    pushVert(p0R, 1, 0, 0.48);
    pushVert(p1R, 1, 0.55, 0.85);

    pushVert(p0L, 0, 0, 0.48);
    pushVert(p1R, 1, 0.55, 0.85);
    pushVert(p1L, 0, 0.55, 0.85);

    pushVert(p1L, 0, 0.55, 0.85);
    pushVert(p1R, 1, 0.55, 0.85);
    pushVert(p2, 0.5, 1, 1.05);
  }

  const tussockGeo = new THREE.BufferGeometry();
  tussockGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladePositions, 3));
  tussockGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bladeNormals, 3));
  tussockGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bladeUvs, 2));
  tussockGeo.setAttribute('color', new THREE.Float32BufferAttribute(bladeColors, 3));
  tussockGeo.computeBoundingBox();
  tussockGeo.computeBoundingSphere();

  const tussockMesh = new THREE.Mesh(tussockGeo, tussockMat);
  tussockMesh.name = 'coastal_tussock_template';

  return {
    heatherMesh,
    tussockMesh,
    dispose() {
      heatherGeo.dispose();
      tussockGeo.dispose();
    },
  };
}
