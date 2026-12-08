import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRng, fbm3D } from './noise.ts';
import {
  getTerrainHeight,
  JETTY_DECK_Y,
  JETTY_DIR,
  JETTY_LENGTH,
  JETTY_START,
  JETTY_WIDTH,
} from './terrain.ts';
import type { SceneTextures } from './textures.ts';

export interface JettySystem {
  group: THREE.Group;
  lanternWorldPos: THREE.Vector3;
  update: (elapsed: number) => number;
}

export function createTimberJetty(textures: SceneTextures): JettySystem {
  const rng = createRng(73109);
  const group = new THREE.Group();
  group.name = 'WeatheredTimberJetty';

  // Build local jetty frame: +Z local = along JETTY_DIR (out into cove), +X local = right (starboard), +Y = up
  const heading = Math.atan2(JETTY_DIR.x, JETTY_DIR.y);
  const root = new THREE.Group();
  root.position.set(JETTY_START.x, 0, JETTY_START.y);
  root.rotation.y = heading;
  group.add(root);

  const localToWorldXZ = (lx: number, lz: number): [number, number] => {
    // Three.js rotationY(heading): x' = lx*cos + lz*sin, z' = -lx*sin + lz*cos
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    return [JETTY_START.x + lx * c + lz * s, JETTY_START.y - lx * s + lz * c];
  };

  // Shared materials
  const timberMat = new THREE.MeshStandardMaterial({
    map: textures.woodAlbedo,
    bumpMap: textures.woodBump,
    bumpScale: 0.08,
    roughnessMap: textures.woodRoughness,
    roughness: 0.9,
    metalness: 0.03,
  });

  const darkTimberMat = new THREE.MeshStandardMaterial({
    color: 0x6b675f,
    map: textures.woodAlbedo,
    bumpMap: textures.woodBump,
    bumpScale: 0.09,
    roughnessMap: textures.woodRoughness,
    roughness: 0.92,
    metalness: 0.04,
  });

  const algaeMat = new THREE.MeshStandardMaterial({
    color: 0x263421,
    bumpMap: textures.woodBump,
    bumpScale: 0.1,
    roughness: 0.42,
    metalness: 0.05,
  });

  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0x86785f,
    bumpMap: textures.woodBump,
    bumpScale: 0.06,
    roughness: 0.96,
    metalness: 0.0,
  });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x2a2d2f,
    roughness: 0.58,
    metalness: 0.72,
  });

  // 1. Weathered dry-stone shore abutment & mossy curb masonry anchoring the jetty into the embankment
  const abutGeom = new THREE.BoxGeometry(JETTY_WIDTH + 0.82, 2.45, 3.25, 8, 5, 8);
  const aPos = abutGeom.attributes.position as THREE.BufferAttribute;
  const aCols = new Float32Array(aPos.count * 3);
  const cStoneDark = new THREE.Color(0x3b4041);
  const cStoneMid = new THREE.Color(0x5d625e);
  const cStoneMoss = new THREE.Color(0x475736);
  const aCol = new THREE.Color();

  for (let i = 0; i < aPos.count; i++) {
    const x = aPos.getX(i);
    const y = aPos.getY(i);
    const z = aPos.getZ(i);
    const n = fbm3D(x * 1.8 + 2.1, y * 1.9, z * 1.8 - 3.7, 3);
    const flare = y < 0 ? 1 + (-y) * 0.18 : 1.0;
    const rampSlope = z < -0.4 && y > 0.35 ? (z + 0.4) * 0.14 : 0;
    aPos.setXYZ(i, x * flare + n * 0.11, y + rampSlope + n * 0.06, z + n * 0.09);

    const mortar = Math.sin(y * 8.5 + n * 2.4) * 0.5 + 0.5;
    aCol.copy(cStoneDark).lerp(cStoneMid, 0.35 + mortar * 0.55 + n * 0.18);
    if (Math.abs(x) > JETTY_WIDTH * 0.42 && y > 0.4) {
      aCol.lerp(cStoneMoss, 0.55);
    }
    aCols[i * 3] = aCol.r;
    aCols[i * 3 + 1] = aCol.g;
    aCols[i * 3 + 2] = aCol.b;
  }
  abutGeom.setAttribute('color', new THREE.BufferAttribute(aCols, 3));
  abutGeom.computeVertexNormals();
  const abutMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: textures.rockBump,
    bumpScale: 0.2,
    roughness: 0.9,
    metalness: 0.04,
  });
  const abutment = new THREE.Mesh(abutGeom, abutMat);
  abutment.position.set(0, JETTY_DECK_Y - 1.21, -0.82);
  abutment.castShadow = true;
  abutment.receiveShadow = true;
  root.add(abutment);

  // 2. Pilings + tidal algae collars + under-deck framing
  const bayCount = 6;
  const startZ = 0.65;
  const endZ = JETTY_LENGTH - 0.45;
  const halfW = JETTY_WIDTH * 0.5;
  const pilingX = halfW - 0.16;

  interface PilingSpec {
    x: number;
    z: number;
    topY: number;
    bottomY: number;
    radius: number;
    tiltX: number;
    tiltZ: number;
    hasRailingPost: boolean;
  }

  const pilings: PilingSpec[] = [];
  const windwardPostTops: THREE.Vector3[] = [];

  for (let i = 0; i <= bayCount; i++) {
    const z = startZ + (i / bayCount) * (endZ - startZ);
    for (const side of [-1, 1] as const) {
      const x = side * pilingX;
      const [wx, wz] = localToWorldXZ(x, z);
      const bedY = getTerrainHeight(wx, wz);

      // Left side (-1, north-west windward side) has taller railing/mooring posts;
      // alternating right-side posts act as low mooring bollards
      const isWindwardPost = side === -1 && (i === 0 || i === 2 || i === 4 || i === bayCount);
      const isLeewardBollard = side === 1 && (i === 2 || i === bayCount);

      let topY = JETTY_DECK_Y - 0.06;
      if (isWindwardPost) {
        topY = JETTY_DECK_Y + 0.86 + (rng() - 0.5) * 0.06;
      } else if (isLeewardBollard) {
        topY = JETTY_DECK_Y + 0.48;
      }

      const bottomY = Math.min(bedY - 1.5, -1.2);
      const tiltX = (rng() - 0.5) * 0.045;
      const tiltZ = (rng() - 0.5) * 0.045;

      pilings.push({
        x,
        z,
        topY,
        bottomY,
        radius: 0.135 + rng() * 0.02,
        tiltX,
        tiltZ,
        hasRailingPost: isWindwardPost,
      });

      if (isWindwardPost) {
        windwardPostTops.push(new THREE.Vector3(x, topY - 0.12, z));
      }
    }
  }

  // Two stout corner fender pilings driven at the outer head
  for (const side of [-1, 1] as const) {
    const x = side * (halfW + 0.1);
    const z = JETTY_LENGTH + 0.12;
    const [wx, wz] = localToWorldXZ(x, z);
    const bedY = getTerrainHeight(wx, wz);
    pilings.push({
      x,
      z,
      topY: JETTY_DECK_Y + 0.62,
      bottomY: Math.min(bedY - 1.6, -2.5),
      radius: 0.16,
      tiltX: side * 0.05,
      tiltZ: 0.04,
      hasRailingPost: false,
    });
  }

  // Build instanced weathered pilings & algae bands
  const unitCyl = new THREE.CylinderGeometry(0.92, 1.05, 1.0, 9, 1);
  const pilingInst = new THREE.InstancedMesh(unitCyl, darkTimberMat, pilings.length);
  pilingInst.castShadow = true;
  pilingInst.receiveShadow = true;

  const algaeCyl = new THREE.CylinderGeometry(1.07, 1.12, 0.92, 9, 1);
  const wetPilings = pilings.filter((p) => p.bottomY < -0.2);
  const algaeInst = new THREE.InstancedMesh(algaeCyl, algaeMat, wetPilings.length);
  algaeInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  for (let i = 0; i < pilings.length; i++) {
    const p = pilings[i];
    const h = p.topY - p.bottomY;
    dummy.position.set(p.x, (p.topY + p.bottomY) * 0.5, p.z);
    dummy.rotation.set(p.tiltX, rng() * Math.PI * 2, p.tiltZ);
    dummy.scale.set(p.radius, h, p.radius);
    dummy.updateMatrix();
    pilingInst.setMatrixAt(i, dummy.matrix);
    const shade = 0.72 + rng() * 0.28;
    pilingInst.setColorAt(i, cTmp.setRGB(shade, shade * 0.97, shade * 0.92));
  }
  pilingInst.instanceMatrix.needsUpdate = true;
  if (pilingInst.instanceColor) pilingInst.instanceColor.needsUpdate = true;
  root.add(pilingInst);

  for (let i = 0; i < wetPilings.length; i++) {
    const p = wetPilings[i];
    dummy.position.set(p.x, 0.14, p.z);
    dummy.rotation.set(p.tiltX, 0, p.tiltZ);
    dummy.scale.set(p.radius, 1.0, p.radius);
    dummy.updateMatrix();
    algaeInst.setMatrixAt(i, dummy.matrix);
  }
  algaeInst.instanceMatrix.needsUpdate = true;
  root.add(algaeInst);

  // 3. Structural framing: stringers, cross-bearers, diagonal braces, and curb rails merged into 1 draw call
  const frameParts: THREE.BufferGeometry[] = [];
  const addBeam = (
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const b = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1)
    );
    b.applyMatrix4(m);
    frameParts.push(b);
  };

  // Three longitudinal stringers supporting the planks
  for (const sx of [-pilingX + 0.08, 0, pilingX - 0.08]) {
    addBeam(0.16, 0.2, JETTY_LENGTH + 0.1, sx, JETTY_DECK_Y - 0.15, JETTY_LENGTH * 0.5 - 0.05);
  }

  // Side curb rails along deck edges
  for (const sx of [-halfW + 0.08, halfW - 0.08]) {
    addBeam(0.11, 0.1, JETTY_LENGTH - 0.1, sx, JETTY_DECK_Y + 0.08, JETTY_LENGTH * 0.5);
  }

  // Transverse bearers & X-bracing at each piling bay
  for (let i = 0; i <= bayCount; i++) {
    const z = startZ + (i / bayCount) * (endZ - startZ);
    addBeam(JETTY_WIDTH + 0.12, 0.17, 0.16, 0, JETTY_DECK_Y - 0.31, z);

    // Diagonal cross-braces on water bays (i >= 2)
    if (i >= 2) {
      const braceSpan = pilingX * 2;
      const braceDrop = 1.05;
      const braceLen = Math.hypot(braceSpan, braceDrop);
      const braceAngle = Math.atan2(braceDrop, braceSpan);
      addBeam(braceLen, 0.09, 0.08, 0, JETTY_DECK_Y - 0.82, z - 0.11, 0, 0, braceAngle);
      addBeam(braceLen, 0.09, 0.08, 0, JETTY_DECK_Y - 0.82, z + 0.11, 0, 0, -braceAngle);
    }
  }

  const mergedFrame = mergeGeometries(frameParts, false);
  for (const g of frameParts) g.dispose();
  const frameMesh = new THREE.Mesh(mergedFrame, darkTimberMat);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  root.add(frameMesh);

  // 4. Individual weathered timber deck planks (InstancedMesh)
  const plankCount = 56;
  const plankStep = JETTY_LENGTH / plankCount;
  const plankGeom = new THREE.BoxGeometry(1, 0.068, plankStep * 0.85);
  const plankInst = new THREE.InstancedMesh(plankGeom, timberMat, plankCount);
  plankInst.castShadow = true;
  plankInst.receiveShadow = true;

  for (let i = 0; i < plankCount; i++) {
    const z = (i + 0.5) * plankStep;
    const widthJitter = JETTY_WIDTH + (rng() - 0.5) * 0.16;
    const xJitter = (rng() - 0.5) * 0.05;
    const yJitter = (rng() - 0.5) * 0.018;
    const roll = (rng() - 0.5) * 0.016;
    const yaw = (rng() - 0.5) * 0.022;

    dummy.position.set(xJitter, JETTY_DECK_Y + yJitter, z);
    dummy.rotation.set((rng() - 0.5) * 0.015, yaw, roll);
    dummy.scale.set(widthJitter, 1.0, 0.92 + rng() * 0.12);
    dummy.updateMatrix();
    plankInst.setMatrixAt(i, dummy.matrix);

    // Subtle salt-bleached silver-grey vs damp dark driftwood plank variation
    const tone = 0.72 + rng() * 0.34;
    const mossEdge = rng() > 0.78 ? 0.05 : 0;
    plankInst.setColorAt(i, cTmp.setRGB(tone * 0.96, tone * (0.95 + mossEdge), tone * 0.9));
  }
  plankInst.instanceMatrix.needsUpdate = true;
  if (plankInst.instanceColor) plankInst.instanceColor.needsUpdate = true;
  root.add(plankInst);

  // 5. Sagging catenary hemp mooring ropes along windward railing posts + coiled deck rope
  const ropeParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < windwardPostTops.length - 1; i++) {
    const a = windwardPostTops[i];
    const b = windwardPostTops[i + 1];
    const mid1 = a.clone().lerp(b, 0.33);
    const mid2 = a.clone().lerp(b, 0.67);
    mid1.y -= 0.24;
    mid2.y -= 0.24;
    const mid = a.clone().lerp(b, 0.5);
    mid.y -= 0.31;
    const curve = new THREE.CatmullRomCurve3([a, mid1, mid, mid2, b]);
    ropeParts.push(new THREE.TubeGeometry(curve, 16, 0.028, 6, false));
  }

  // Coiled rope resting neatly on the deck near mid-jetty
  const coilPts: THREE.Vector3[] = [];
  const coilCenter = new THREE.Vector3(-halfW + 0.58, JETTY_DECK_Y + 0.055, JETTY_LENGTH * 0.62);
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const ang = t * Math.PI * 2 * 3.4;
    const r = 0.1 + t * 0.24;
    const yOff = Math.floor(t * 2) * 0.022;
    coilPts.push(
      new THREE.Vector3(
        coilCenter.x + Math.cos(ang) * r,
        coilCenter.y + yOff,
        coilCenter.z + Math.sin(ang) * r
      )
    );
  }
  ropeParts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPts), 42, 0.022, 6, false));

  const mergedRopes = mergeGeometries(ropeParts, false);
  for (const g of ropeParts) g.dispose();
  const ropeMesh = new THREE.Mesh(mergedRopes, ropeMat);
  ropeMesh.castShadow = true;
  ropeMesh.receiveShadow = true;
  root.add(ropeMesh);

  // 6. Iron mooring cleats & weathered wooden lobster creel / fish crate
  const cleatParts: THREE.BufferGeometry[] = [];
  for (const cz of [4.8, 10.6, 14.7]) {
    const base = new THREE.BoxGeometry(0.11, 0.05, 0.28);
    base.translate(halfW - 0.14, JETTY_DECK_Y + 0.15, cz);
    cleatParts.push(base);
    const horn = new THREE.BoxGeometry(0.08, 0.045, 0.44);
    horn.translate(halfW - 0.14, JETTY_DECK_Y + 0.2, cz);
    cleatParts.push(horn);
  }
  const cleatsMesh = new THREE.Mesh(mergeGeometries(cleatParts, false), ironMat);
  for (const g of cleatParts) g.dispose();
  cleatsMesh.castShadow = true;
  root.add(cleatsMesh);

  // Slatted weathered timber lobster crate near the tip
  const crateGroup = new THREE.Group();
  crateGroup.position.set(-halfW + 0.55, JETTY_DECK_Y + 0.035, JETTY_LENGTH - 2.35);
  crateGroup.rotation.y = 0.26;
  const crateParts: THREE.BufferGeometry[] = [];
  const cw = 0.72;
  const ch = 0.44;
  const cd = 0.52;
  // Corner posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p = new THREE.BoxGeometry(0.05, ch, 0.05);
      p.translate(sx * (cw * 0.5 - 0.03), ch * 0.5, sz * (cd * 0.5 - 0.03));
      crateParts.push(p);
    }
  }
  // Horizontal slats around sides & top
  for (let s = 0; s < 3; s++) {
    const sy = 0.09 + s * 0.135;
    for (const sz of [-1, 1]) {
      const slat = new THREE.BoxGeometry(cw, 0.075, 0.03);
      slat.translate(0, sy, sz * (cd * 0.5));
      crateParts.push(slat);
    }
    for (const sx of [-1, 1]) {
      const slat = new THREE.BoxGeometry(0.03, 0.075, cd);
      slat.translate(sx * (cw * 0.5), sy, 0);
      crateParts.push(slat);
    }
  }
  for (let s = -1; s <= 1; s++) {
    const topSlat = new THREE.BoxGeometry(cw, 0.03, 0.11);
    topSlat.translate(0, ch + 0.015, s * 0.16);
    crateParts.push(topSlat);
  }
  const crateMesh = new THREE.Mesh(mergeGeometries(crateParts, false), timberMat);
  for (const g of crateParts) g.dispose();
  crateMesh.castShadow = true;
  crateMesh.receiveShadow = true;
  crateGroup.add(crateMesh);
  root.add(crateGroup);

  // 7. Crooked timber lantern davit & gently swaying warm amber storm lantern at the jetty tip
  const davitX = halfW - 0.2;
  const davitZ = JETTY_LENGTH - 0.65;

  const davitParts: THREE.BufferGeometry[] = [];
  const mainPost = new THREE.CylinderGeometry(0.065, 0.095, 2.38, 8);
  mainPost.translate(davitX, JETTY_DECK_Y + 1.19, davitZ);
  davitParts.push(mainPost);

  const armGeom = new THREE.BoxGeometry(0.76, 0.085, 0.085);
  armGeom.translate(davitX - 0.34, JETTY_DECK_Y + 2.26, davitZ);
  davitParts.push(armGeom);

  const strutGeom = new THREE.BoxGeometry(0.55, 0.065, 0.065);
  strutGeom.rotateZ(0.75);
  strutGeom.translate(davitX - 0.2, JETTY_DECK_Y + 2.02, davitZ);
  davitParts.push(strutGeom);

  const davitMesh = new THREE.Mesh(mergeGeometries(davitParts, false), darkTimberMat);
  for (const g of davitParts) g.dispose();
  davitMesh.castShadow = true;
  root.add(davitMesh);

  // Hanging lantern pivot
  const lanternPivot = new THREE.Group();
  lanternPivot.position.set(davitX - 0.64, JETTY_DECK_Y + 2.22, davitZ);
  root.add(lanternPivot);

  const lanternCageParts: THREE.BufferGeometry[] = [];
  const chain = new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6);
  chain.translate(0, -0.11, 0);
  lanternCageParts.push(chain);

  const cap = new THREE.ConeGeometry(0.145, 0.11, 8);
  cap.translate(0, -0.26, 0);
  lanternCageParts.push(cap);

  const baseDisk = new THREE.CylinderGeometry(0.12, 0.135, 0.07, 8);
  baseDisk.translate(0, -0.56, 0);
  lanternCageParts.push(baseDisk);

  for (let k = 0; k < 4; k++) {
    const ang = (k / 4) * Math.PI * 2 + Math.PI * 0.25;
    const bar = new THREE.CylinderGeometry(0.009, 0.009, 0.26, 5);
    bar.translate(Math.cos(ang) * 0.105, -0.42, Math.sin(ang) * 0.105);
    lanternCageParts.push(bar);
  }

  const lanternCage = new THREE.Mesh(mergeGeometries(lanternCageParts, false), ironMat);
  for (const g of lanternCageParts) g.dispose();
  lanternCage.castShadow = true;
  lanternPivot.add(lanternCage);

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffd7a1,
    emissive: new THREE.Color(0xff9c3c),
    emissiveIntensity: 3.2,
    roughness: 0.25,
    metalness: 0.0,
  });
  const glassMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.072, 0.22, 8), glassMat);
  glassMesh.position.set(0, -0.42, 0);
  lanternPivot.add(glassMesh);

  // Subtle warm glow halo sprite
  const haloMat = new THREE.SpriteMaterial({
    map: textures.lanternGlow,
    color: 0xffb366,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.position.set(0, -0.42, 0);
  haloSprite.scale.set(1.65, 1.65, 1);
  lanternPivot.add(haloSprite);

  // Warm dawn storm lantern PointLight illuminating wet jetty planks & nearby cove water
  const lanternLight = new THREE.PointLight(0xffa952, 3.2, 16, 1.8);
  lanternLight.position.set(0, -0.44, 0);
  lanternPivot.add(lanternLight);

  // Compute initial lantern world position for water shader reflection
  group.updateMatrixWorld(true);
  const lanternWorldPos = new THREE.Vector3();
  glassMesh.getWorldPosition(lanternWorldPos);

  return {
    group,
    lanternWorldPos,
    update(elapsed: number): number {
      // Gentle coastal breeze pendulum sway
      lanternPivot.rotation.z = Math.sin(elapsed * 1.45) * 0.075 + Math.sin(elapsed * 2.8) * 0.02;
      lanternPivot.rotation.x = Math.cos(elapsed * 1.12) * 0.045;

      // Subtle warm oil-wick flicker
      const flicker =
        0.92 +
        Math.sin(elapsed * 7.3) * 0.045 +
        Math.sin(elapsed * 13.7 + 1.1) * 0.03 +
        Math.cos(elapsed * 3.1) * 0.025;
      lanternLight.intensity = 3.2 * flicker;
      glassMat.emissiveIntensity = 3.1 * flicker;
      haloMat.opacity = 0.56 * flicker;
      return flicker;
    },
  };
}
