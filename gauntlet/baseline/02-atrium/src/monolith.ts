import * as THREE from 'three';
import { DAIS_TOP_Y } from './architecture.ts';
import type { PBRTextureSet } from './textures.ts';

function applyVerticalBronzeUVs(geo: THREE.BufferGeometry, scaleX = 2.4, scaleY = 5.8): void {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));

    let u: number;
    let v: number;
    if (ax >= ay && ax >= az) {
      u = (z + 1.0) / scaleX;
      v = 1.0 - Math.max(0, Math.min(1, y / scaleY));
    } else if (ay >= ax && ay >= az) {
      u = (x + 1.0) / scaleX;
      v = (z + 1.0) / scaleX;
    } else {
      u = (x + 1.0) / scaleX;
      v = 1.0 - Math.max(0, Math.min(1, y / scaleY));
    }

    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

export function createBronzeMonolith(bronzeTex: PBRTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.name = 'WeatheredBronzeMonolith';
  group.position.set(0, DAIS_TOP_Y, 0);

  // Main weathered patinated bronze material
  const bronzeMat = new THREE.MeshStandardMaterial({
    map: bronzeTex.map,
    bumpMap: bronzeTex.bumpMap,
    bumpScale: 0.036,
    roughnessMap: bronzeTex.roughnessMap,
    roughness: 0.88, // Modulated by roughnessMap (0.24..0.80)
    metalnessMap: bronzeTex.metalnessMap,
    metalness: 0.94, // Modulated by metalnessMap
    color: new THREE.Color(0xc8c0b4),
    envMapIntensity: 2.15,
  });

  // Deeper dark-oxidized recessed core bronze for shadow clefts & tectonic seams
  const coreBronzeMat = new THREE.MeshStandardMaterial({
    map: bronzeTex.map,
    bumpMap: bronzeTex.bumpMap,
    bumpScale: 0.025,
    roughnessMap: bronzeTex.roughnessMap,
    roughness: 0.95,
    metalness: 0.65,
    color: new THREE.Color(0x4b3b2c),
    envMapIntensity: 0.9,
  });

  // Dark forged iron shadow-reveal mounting plinth
  const plinthMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x1b1917),
    roughness: 0.52,
    metalness: 0.78,
  });

  // 1. Recessed shadow-reveal mounting plinth (y = 0 .. 0.16)
  const plinthGeo = new THREE.BoxGeometry(1.74, 0.16, 0.96);
  const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
  plinthMesh.position.set(0, 0.08, 0);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // Narrow bronze collar lip atop the plinth
  const collarGeo = new THREE.BoxGeometry(1.92, 0.08, 1.12);
  const collarMesh = new THREE.Mesh(collarGeo, coreBronzeMat);
  collarMesh.position.set(0, 0.18, 0);
  collarMesh.castShadow = true;
  collarMesh.receiveShadow = true;
  group.add(collarMesh);

  // 2. Primary towering tapered bronze stele slab (left/center mass)
  const mainShape = new THREE.Shape();
  mainShape.moveTo(-0.84, 0.22);
  mainShape.lineTo(0.22, 0.22);
  mainShape.lineTo(0.14, 5.42);
  mainShape.lineTo(-0.68, 5.76); // Subtle angled crown bevel catching skylight
  mainShape.closePath();

  const mainDepth = 0.78;
  const mainGeo = new THREE.ExtrudeGeometry(mainShape, {
    depth: mainDepth,
    bevelEnabled: true,
    bevelThickness: 0.048,
    bevelSize: 0.042,
    bevelSegments: 3,
    curveSegments: 1,
  });
  mainGeo.translate(0, 0, -mainDepth * 0.5);
  applyVerticalBronzeUVs(mainGeo);

  const mainSlab = new THREE.Mesh(mainGeo, bronzeMat);
  mainSlab.castShadow = true;
  mainSlab.receiveShadow = true;
  group.add(mainSlab);

  // 3. Companion secondary bronze slab separated by deep vertical shadow cleft
  const sideShape = new THREE.Shape();
  sideShape.moveTo(0.35, 0.22);
  sideShape.lineTo(0.84, 0.22);
  sideShape.lineTo(0.68, 4.96);
  sideShape.lineTo(0.28, 5.18);
  sideShape.closePath();

  const sideDepth = 0.66;
  const sideGeo = new THREE.ExtrudeGeometry(sideShape, {
    depth: sideDepth,
    bevelEnabled: true,
    bevelThickness: 0.042,
    bevelSize: 0.036,
    bevelSegments: 3,
    curveSegments: 1,
  });
  sideGeo.translate(0, 0, -sideDepth * 0.5 - 0.04);
  applyVerticalBronzeUVs(sideGeo);

  const sideSlab = new THREE.Mesh(sideGeo, bronzeMat);
  sideSlab.castShadow = true;
  sideSlab.receiveShadow = true;
  group.add(sideSlab);

  // 4. Deep recessed tectonic bridge spine binding both slabs inside the vertical fissure
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0.06, 0.28);
  spineShape.lineTo(0.46, 0.28);
  spineShape.lineTo(0.36, 4.78);
  spineShape.lineTo(0.02, 4.78);
  spineShape.closePath();

  const spineGeo = new THREE.ExtrudeGeometry(spineShape, {
    depth: 0.34,
    bevelEnabled: false,
  });
  spineGeo.translate(0, 0, -0.17);
  applyVerticalBronzeUVs(spineGeo);
  const spineMesh = new THREE.Mesh(spineGeo, coreBronzeMat);
  spineMesh.castShadow = true;
  spineMesh.receiveShadow = true;
  group.add(spineMesh);

  // 5. Recessed cast-bronze structural tie blocks seated cleanly inside the vertical fissure
  const tieYs = [1.45, 2.95, 4.35];
  for (const yPos of tieYs) {
    const tieGeo = new THREE.BoxGeometry(0.24, 0.14, 0.54);
    applyVerticalBronzeUVs(tieGeo);
    const tie = new THREE.Mesh(tieGeo, coreBronzeMat);
    tie.position.set(0.25, yPos, -0.02);
    tie.castShadow = true;
    tie.receiveShadow = true;
    group.add(tie);
  }

  // 6. Sculptural flush geometric bronze relief plane on the front & rear of primary slab
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.62, 0.55);
  finShape.lineTo(-0.14, 0.55);
  finShape.lineTo(-0.18, 4.92);
  finShape.lineTo(-0.56, 5.08);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  finGeo.translate(0, 0, mainDepth * 0.5 - 0.01);
  applyVerticalBronzeUVs(finGeo);
  const frontFin = new THREE.Mesh(finGeo, bronzeMat);
  frontFin.castShadow = true;
  frontFin.receiveShadow = true;
  group.add(frontFin);

  // Rear counter-relief plane so orbiting 360 degrees is equally compelling
  const backFinGeo = finGeo.clone();
  backFinGeo.rotateY(Math.PI);
  const backFin = new THREE.Mesh(backFinGeo, bronzeMat);
  backFin.castShadow = true;
  backFin.receiveShadow = true;
  group.add(backFin);

  return group;
}
