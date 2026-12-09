import * as THREE from 'three';
import {
  createBasaltTextures,
  createBrushedBrassTextures,
  createCeramicTextures,
  createPlinthLabelTexture,
} from './textures';

export interface CuratedExhibition {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

interface PlinthSpec {
  width: number;
  height: number;
  depth: number;
  position: THREE.Vector3;
  catalogNo: string;
  title: string;
  artist: string;
  medium: string;
}

/**
 * Builds a matte architectural concrete exhibition plinth with a recessed shadow toe-kick,
 * subtly chamfered top cap, soft floor contact AO decal, and museum tombstone plaque.
 */
function createConcretePlinth(
  spec: PlinthSpec,
  concreteMat: THREE.Material,
  shadowMetalMat: THREE.Material,
  contactShadowTex: THREE.Texture,
  maxAnisotropy: number
): THREE.Group {
  const plinth = new THREE.Group();
  plinth.position.copy(spec.position);

  const toeH = 0.04;
  const toeInset = 0.05;
  const capH = 0.008;
  const bodyH = spec.height - toeH - capH;

  // Recessed shadow toe-kick
  const toe = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width - toeInset * 2, toeH, spec.depth - toeInset * 2),
    shadowMetalMat
  );
  toe.position.y = toeH / 2;
  toe.castShadow = true;
  toe.receiveShadow = true;
  plinth.add(toe);

  // Main monolithic concrete pedestal
  const body = new THREE.Mesh(new THREE.BoxGeometry(spec.width, bodyH, spec.depth), concreteMat);
  body.position.y = toeH + bodyH / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  plinth.add(body);

  // Slightly inset chamfered top plane for crisp museum bevel catch-light
  const topCap = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width - 0.01, capH, spec.depth - 0.01),
    concreteMat
  );
  topCap.position.y = toeH + bodyH + capH / 2;
  topCap.castShadow = true;
  topCap.receiveShadow = true;
  plinth.add(topCap);

  // Soft floor contact ambient-occlusion shadow
  const contactAO = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.width + 0.42, spec.depth + 0.42),
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    })
  );
  contactAO.rotation.x = -Math.PI / 2;
  contactAO.position.y = 0.003;
  plinth.add(contactAO);

  // Museum tombstone plaque flush on upper-front face of concrete plinth
  const plaqueW = 0.21;
  const plaqueH = 0.105;
  const labelTex = createPlinthLabelTexture(
    spec.catalogNo,
    spec.title,
    spec.artist,
    spec.medium,
    maxAnisotropy
  );

  const plaqueBack = new THREE.Mesh(
    new THREE.BoxGeometry(plaqueW + 0.006, plaqueH + 0.006, 0.006),
    shadowMetalMat
  );
  plaqueBack.position.set(0, spec.height - 0.15, spec.depth / 2 + 0.003);
  plinth.add(plaqueBack);

  const plaqueFace = new THREE.Mesh(
    new THREE.PlaneGeometry(plaqueW, plaqueH),
    new THREE.MeshStandardMaterial({
      map: labelTex,
      roughness: 0.65,
      metalness: 0.02,
    })
  );
  plaqueFace.position.set(0, spec.height - 0.15, spec.depth / 2 + 0.007);
  plinth.add(plaqueFace);

  return plinth;
}

/**
 * Generates a custom closed sculptural carved-basalt abstract monolith with an organic
 * negative-space aperture, subtle architectural torsion, and hand-chiseled planar facets.
 */
function createCarvedBasaltGeometry(): THREE.BufferGeometry {
  const uSegs = 96;
  const vSegs = 48;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const spinePoint = (u: number): THREE.Vector3 => {
    // Upright asymmetrical sculptural stone loop with generous negative-space aperture
    const x = 0.255 * Math.cos(u) + 0.024 * Math.sin(2 * u) - 0.012 * Math.cos(3 * u);
    const y = 0.43 * Math.sin(u) + 0.57 + 0.022 * Math.cos(2 * u);
    const z = 0.068 * Math.sin(2 * u) + 0.016 * Math.cos(u);
    return new THREE.Vector3(x, y, z);
  };

  const eps = 0.002;
  const upRef = new THREE.Vector3(0, 0, 1);
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const pPrev = new THREE.Vector3();
  const pNext = new THREE.Vector3();

  for (let iu = 0; iu <= uSegs; iu++) {
    const uFrac = iu / uSegs;
    const u = uFrac * Math.PI * 2;
    const center = spinePoint(u);

    pPrev.copy(spinePoint(u - eps));
    pNext.copy(spinePoint(u + eps));
    tangent.subVectors(pNext, pPrev).normalize();

    // Smooth twist-free orthonormal frame around the upright spine
    normal.crossVectors(upRef, tangent).normalize();
    binormal.crossVectors(tangent, normal).normalize();

    // Sculpted thickness modulation strictly below spine minor radius (zero self-intersection)
    const baseWeight = Math.max(0, -Math.sin(u));
    const crestWeight = Math.max(0, Math.sin(u - 0.3));
    const radInPlane = 0.112 + 0.032 * baseWeight + 0.028 * crestWeight - 0.014 * Math.cos(2 * u);
    const radDepth = 0.118 + 0.038 * baseWeight + 0.02 * Math.sin(u + 0.7);

    // Subtle sculptural twist of cross-section around the spine
    const twist = 0.36 * Math.sin(u) + 0.14 * Math.cos(2 * u);
    const cosT = Math.cos(twist);
    const sinT = Math.sin(twist);

    for (let iv = 0; iv <= vSegs; iv++) {
      const vFrac = iv / vSegs;
      const v = vFrac * Math.PI * 2;

      let cx = Math.cos(v);
      let cy = Math.sin(v);

      // Bold hand-carved architectural bevel / chiseled stone planes catching grazing light
      if (cx > 0.56) {
        cx = 0.56 + (cx - 0.56) * 0.24;
      }
      if (cy > 0.66) {
        cy = 0.66 + (cy - 0.66) * 0.3;
      }
      if (cx < -0.78) {
        cx = -0.78 + (cx + 0.78) * 0.45;
      }

      // Subtle organic carved stone ripple
      const stoneWave =
        1.0 +
        0.028 * Math.sin(u * 3 + v * 2) +
        0.016 * Math.cos(u * 5 - v * 3);

      const lx = cx * radInPlane * stoneWave;
      const ly = cy * radDepth * stoneWave;

      // Apply cross-section torsion
      const rx = lx * cosT - ly * sinT;
      const ry = lx * sinT + ly * cosT;

      const px = center.x + normal.x * rx + binormal.x * ry;
      const py = center.y + normal.y * rx + binormal.y * ry;
      const pz = center.z + normal.z * rx + binormal.z * ry;

      positions.push(px, py, pz);
      uvs.push(uFrac * 2.5, vFrac * 1.8);
    }
  }

  const stride = vSegs + 1;
  for (let iu = 0; iu < uSegs; iu++) {
    for (let iv = 0; iv < vSegs; iv++) {
      const a = iu * stride + iv;
      const b = (iu + 1) * stride + iv;
      const c = (iu + 1) * stride + (iv + 1);
      const d = iu * stride + (iv + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.computeBoundingBox();

  // Seat bottom cleanly at y = 0
  if (geom.boundingBox) {
    geom.translate(0, -geom.boundingBox.min.y, 0);
  }
  return geom;
}

/**
 * Generates an extruded precision mechanical spur gear with involute-inspired teeth,
 * center bore, and spoked circular lightening cutouts.
 */
function createSpurGearGeometry(
  teeth: number,
  outerRadius: number,
  rootRadius: number,
  boreRadius: number,
  thickness: number,
  spokeHoles = 5
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.18;
    const a2 = a0 + step * 0.30;
    const a3 = a0 + step * 0.56;
    const a4 = a0 + step * 0.68;

    const p0x = Math.cos(a0) * rootRadius;
    const p0y = Math.sin(a0) * rootRadius;
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    shape.lineTo(Math.cos(a1) * rootRadius, Math.sin(a1) * rootRadius);
    shape.lineTo(Math.cos(a2) * outerRadius, Math.sin(a2) * outerRadius);
    shape.lineTo(Math.cos(a3) * outerRadius, Math.sin(a3) * outerRadius);
    shape.lineTo(Math.cos(a4) * rootRadius, Math.sin(a4) * rootRadius);
  }
  shape.closePath();

  // Center axle bore
  const bore = new THREE.Path();
  bore.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  // Precision machined spoke lightening cutouts
  if (spokeHoles > 0 && rootRadius > boreRadius * 3.1) {
    const ringR = (rootRadius + boreRadius) * 0.52;
    const holeR = Math.min((rootRadius - boreRadius) * 0.25, (Math.PI * ringR) / (spokeHoles * 1.9));
    for (let s = 0; s < spokeHoles; s++) {
      const ang = (s / spokeHoles) * Math.PI * 2;
      const hole = new THREE.Path();
      hole.absarc(Math.cos(ang) * ringR, Math.sin(ang) * ringR, holeR, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.0018,
    bevelThickness: 0.0018,
  });
  geo.center();
  return geo;
}

/**
 * Generates a machined flat-section precision gimbal ring (extruded annulus).
 */
function createMachinedRingGeometry(
  outerRadius: number,
  innerRadius: number,
  thickness: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerRadius, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, innerRadius, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    curveSegments: 64,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.002,
    bevelThickness: 0.002,
  });
  geo.center();
  return geo;
}

/**
 * Generates a refined contemporary wheel-thrown ceramic vessel with real hollow interior wall.
 */
function createCeramicAmphoraGeometry(): THREE.LatheGeometry {
  const outerProfile: [number, number][] = [
    [0.001, 0.0],
    [0.072, 0.0],
    [0.078, 0.014],
    [0.076, 0.032],
    [0.094, 0.068],
    [0.128, 0.135],
    [0.162, 0.225],
    [0.184, 0.335],
    [0.186, 0.435],
    [0.168, 0.520],
    [0.124, 0.585],
    [0.076, 0.638],
    [0.068, 0.688],
    [0.078, 0.735],
    [0.086, 0.752],
  ];

  // Smoothly interpolate outer wall with subtle wheel-thrown micro-ribbing
  const pts: THREE.Vector2[] = [];
  const curve = new THREE.SplineCurve(outerProfile.map(([r, y]) => new THREE.Vector2(r, y)));
  const sampled = curve.getPoints(58);
  for (let i = 0; i < sampled.length; i++) {
    const p = sampled[i];
    const t = i / (sampled.length - 1);
    const rib = t > 0.12 && t < 0.94 ? Math.sin(t * 70) * 0.0012 : 0;
    pts.push(new THREE.Vector2(Math.max(0.001, p.x + rib), p.y));
  }

  // Roll smoothly over delicate glazed lip into hollow stoneware interior
  pts.push(new THREE.Vector2(0.081, 0.758));
  pts.push(new THREE.Vector2(0.074, 0.750));
  pts.push(new THREE.Vector2(0.060, 0.688));
  pts.push(new THREE.Vector2(0.066, 0.630));
  pts.push(new THREE.Vector2(0.115, 0.560));
  pts.push(new THREE.Vector2(0.140, 0.400));
  pts.push(new THREE.Vector2(0.080, 0.180));
  pts.push(new THREE.Vector2(0.001, 0.150));

  return new THREE.LatheGeometry(pts, 72);
}

/**
 * Generates a small companion hand-thrown dark stoneware exhibition bowl.
 */
function createCompanionBowlGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.048, 0.0),
    new THREE.Vector2(0.052, 0.015),
    new THREE.Vector2(0.082, 0.048),
    new THREE.Vector2(0.102, 0.095),
    new THREE.Vector2(0.104, 0.132),
    new THREE.Vector2(0.098, 0.138),
    new THREE.Vector2(0.092, 0.130),
    new THREE.Vector2(0.086, 0.086),
    new THREE.Vector2(0.060, 0.042),
    new THREE.Vector2(0.001, 0.026),
  ];
  return new THREE.LatheGeometry(pts, 56);
}

/**
 * Builds the crisp UV-bonded museum low-iron glass vitrine with recessed anodized base frame
 * and subtle polished low-iron mitered glass edges.
 */
function createMuseumVitrine(
  width: number,
  height: number,
  depth: number,
  anodizedMat: THREE.Material
): THREE.Group {
  const vitrine = new THREE.Group();
  vitrine.name = 'MuseumGlassVitrine';

  const frameH = 0.026;

  // Precision matte-black anodized aluminum recessed base channel
  const baseFrame = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.018, frameH, depth + 0.018),
    anodizedMat
  );
  baseFrame.position.y = frameH / 2;
  baseFrame.castShadow = true;
  baseFrame.receiveShadow = true;
  vitrine.add(baseFrame);

  // Subtle recessed dark felt/anodized exhibition deck inside vitrine
  const innerDeck = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.012, 0.006, depth - 0.012),
    anodizedMat
  );
  innerDeck.position.y = frameH + 0.003;
  innerDeck.receiveShadow = true;
  vitrine.add(innerDeck);

  // Ultra-clear low-iron museum plate glass panels with crisp Fresnel reflection
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdff1ed,
    transparent: true,
    opacity: 0.16,
    roughness: 0.025,
    metalness: 0.06,
    reflectivity: 1.0,
    ior: 1.52,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.8,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  const glassH = height - frameH;
  const glassY = frameH + glassH / 2;
  const paneThick = 0.006;

  // Front & back panes
  const fbGeo = new THREE.BoxGeometry(width, glassH, paneThick);
  const frontPane = new THREE.Mesh(fbGeo, glassMat);
  frontPane.position.set(0, glassY, depth / 2);
  vitrine.add(frontPane);

  const backPane = new THREE.Mesh(fbGeo, glassMat);
  backPane.position.set(0, glassY, -depth / 2);
  vitrine.add(backPane);

  // Left & right panes
  const lrGeo = new THREE.BoxGeometry(paneThick, glassH, depth - paneThick);
  const leftPane = new THREE.Mesh(lrGeo, glassMat);
  leftPane.position.set(-width / 2, glassY, 0);
  vitrine.add(leftPane);

  const rightPane = new THREE.Mesh(lrGeo, glassMat);
  rightPane.position.set(width / 2, glassY, 0);
  vitrine.add(rightPane);

  // Top plate glass lid
  const topPane = new THREE.Mesh(new THREE.BoxGeometry(width, paneThick, depth), glassMat);
  topPane.position.set(0, height, 0);
  vitrine.add(topPane);

  // Crisp low-iron polished aqua-slate UV-bonded glass edges (clearly legible from Overview & close-up)
  const edgeMat = new THREE.MeshPhysicalMaterial({
    color: 0x7ea59d,
    transparent: true,
    opacity: 0.55,
    roughness: 0.08,
    metalness: 0.15,
    clearcoat: 1.0,
    envMapIntensity: 2.0,
    depthWrite: false,
  });

  const e = 0.0075;
  const vertEdgeGeo = new THREE.BoxGeometry(e, glassH, e);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const edge = new THREE.Mesh(vertEdgeGeo, edgeMat);
      edge.position.set((sx * width) / 2, glassY, (sz * depth) / 2);
      vitrine.add(edge);
    }
  }

  const topEdgeXGeo = new THREE.BoxGeometry(width, e, e);
  for (const sz of [-1, 1]) {
    const edge = new THREE.Mesh(topEdgeXGeo, edgeMat);
    edge.position.set(0, height, (sz * depth) / 2);
    vitrine.add(edge);
  }

  const topEdgeZGeo = new THREE.BoxGeometry(e, e, depth);
  for (const sx of [-1, 1]) {
    const edge = new THREE.Mesh(topEdgeZGeo, edgeMat);
    edge.position.set((sx * width) / 2, height, 0);
    vitrine.add(edge);
  }

  return vitrine;
}

export function buildCuratedExhibition(
  concreteMat: THREE.Material,
  contactShadowTex: THREE.Texture,
  maxAnisotropy: number
): CuratedExhibition {
  const group = new THREE.Group();
  group.name = 'CuratedExhibition';

  const basaltTex = createBasaltTextures(maxAnisotropy);
  const ceramicTex = createCeramicTextures(maxAnisotropy);
  const brassTex = createBrushedBrassTextures(maxAnisotropy);

  const shadowMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1f2023,
    roughness: 0.52,
    metalness: 0.72,
    envMapIntensity: 0.9,
  });

  const gunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x30333a,
    roughness: 0.34,
    metalness: 0.88,
    envMapIntensity: 1.25,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xbfc4cb,
    roughness: 0.22,
    metalness: 0.94,
    envMapIntensity: 1.35,
  });

  const basaltMat = new THREE.MeshStandardMaterial({
    color: 0x62666f,
    map: basaltTex.map,
    roughnessMap: basaltTex.roughnessMap,
    bumpMap: basaltTex.bumpMap,
    bumpScale: 0.032,
    roughness: 0.78,
    metalness: 0.08,
    envMapIntensity: 1.05,
  });

  const ceramicMat = new THREE.MeshPhysicalMaterial({
    map: ceramicTex.map,
    roughnessMap: ceramicTex.roughnessMap,
    bumpMap: ceramicTex.bumpMap,
    bumpScale: 0.004,
    roughness: 1.0,
    metalness: 0.0,
    clearcoat: 0.94,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35,
  });

  const tenmokuBowlMat = new THREE.MeshPhysicalMaterial({
    color: 0x262422,
    roughness: 0.24,
    metalness: 0.05,
    clearcoat: 0.75,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.25,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd0a756,
    map: brassTex.map,
    roughnessMap: brassTex.roughnessMap,
    bumpMap: brassTex.bumpMap,
    bumpScale: 0.0035,
    roughness: 0.72,
    metalness: 0.95,
    envMapIntensity: 1.45,
  });

  const polishedBrassMat = new THREE.MeshStandardMaterial({
    color: 0xdcb666,
    roughness: 0.2,
    metalness: 0.96,
    envMapIntensity: 1.5,
  });

  // =========================================================================
  // 1. LEFT PLINTH — Carved Dark Basalt Abstract Form
  // =========================================================================
  const basaltPlinthH = 0.94;
  const basaltPlinth = createConcretePlinth(
    {
      width: 1.04,
      height: basaltPlinthH,
      depth: 1.04,
      position: new THREE.Vector3(-2.95, 0, -1.6),
      catalogNo: 'NO. 01  /  STONE SCULPTURE',
      title: 'Monolith IV (Void)',
      artist: 'K. Lindholm, 2024',
      medium: 'Hand-carved volcanic basalt, blackened steel',
    },
    concreteMat,
    shadowMetalMat,
    contactShadowTex,
    maxAnisotropy
  );

  // Subtle blackened-steel mounting plate on plinth top
  const basaltMount = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.33, 0.018, 48),
    shadowMetalMat
  );
  basaltMount.position.y = basaltPlinthH + 0.009;
  basaltMount.castShadow = true;
  basaltMount.receiveShadow = true;
  basaltPlinth.add(basaltMount);

  // Carved dark basalt sculpture
  const basaltGeo = createCarvedBasaltGeometry();
  const basaltMesh = new THREE.Mesh(basaltGeo, basaltMat);
  basaltMesh.position.y = basaltPlinthH + 0.016;
  basaltMesh.rotation.y = 0.38; // Angled gracefully toward gallery center & bench
  basaltMesh.castShadow = true;
  basaltMesh.receiveShadow = true;
  basaltPlinth.add(basaltMesh);

  group.add(basaltPlinth);

  // =========================================================================
  // 2. RIGHT PLINTH — Glazed Ceramic Vessel Diptych
  // =========================================================================
  const ceramicPlinthH = 1.06;
  const ceramicPlinth = createConcretePlinth(
    {
      width: 0.9,
      height: ceramicPlinthH,
      depth: 0.9,
      position: new THREE.Vector3(2.95, 0, -1.3),
      catalogNo: 'NO. 03  /  CERAMIC VESSEL',
      title: 'Celadon Ash Amphora',
      artist: 'H. Takahashi, 2025',
      medium: 'Reduction-fired stoneware, natural ash glaze',
    },
    concreteMat,
    shadowMetalMat,
    contactShadowTex,
    maxAnisotropy
  );

  // Low dark honed-slate exhibition riser tray
  const slateRiserMat = new THREE.MeshStandardMaterial({
    color: 0x3b3c3f,
    roughness: 0.78,
    metalness: 0.04,
  });
  const riser = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.52), slateRiserMat);
  riser.position.y = ceramicPlinthH + 0.011;
  riser.castShadow = true;
  riser.receiveShadow = true;
  ceramicPlinth.add(riser);

  // Primary tall celadon-ash glazed ceramic amphora
  const amphora = new THREE.Mesh(createCeramicAmphoraGeometry(), ceramicMat);
  amphora.position.set(-0.07, ceramicPlinthH + 0.022, -0.04);
  amphora.rotation.y = -0.6;
  amphora.castShadow = true;
  amphora.receiveShadow = true;
  ceramicPlinth.add(amphora);

  // Companion small iron-black stoneware bowl
  const bowl = new THREE.Mesh(createCompanionBowlGeometry(), tenmokuBowlMat);
  bowl.position.set(0.16, ceramicPlinthH + 0.022, 0.13);
  bowl.castShadow = true;
  bowl.receiveShadow = true;
  ceramicPlinth.add(bowl);

  group.add(ceramicPlinth);

  // =========================================================================
  // 3. CENTER PLINTH — Brushed-Brass Mechanical Sculpture inside Glass Vitrine
  // =========================================================================
  const brassPlinthH = 1.0;
  const brassPlinth = createConcretePlinth(
    {
      width: 1.16,
      height: brassPlinthH,
      depth: 1.16,
      position: new THREE.Vector3(0.0, 0, -2.1),
      catalogNo: 'NO. 02  /  INDUSTRIAL KINETIC STUDY',
      title: 'Helios Orrery No. 7',
      artist: 'Atelier K. Voss, 2025',
      medium: 'Brushed architectural brass, blued steel, low-iron glass',
    },
    concreteMat,
    shadowMetalMat,
    contactShadowTex,
    maxAnisotropy
  );

  // Kinetic sculpture root mounted on vitrine inner deck
  const mechanism = new THREE.Group();
  mechanism.position.y = brassPlinthH + 0.032;
  brassPlinth.add(mechanism);

  // Tiered machined anodized base + chamfered brushed brass ring
  const baseLower = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.235, 0.028, 48), gunmetalMat);
  baseLower.position.y = 0.014;
  baseLower.castShadow = true;
  baseLower.receiveShadow = true;
  mechanism.add(baseLower);

  const baseBrassRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.195, 0.205, 0.016, 48),
    brassMat
  );
  baseBrassRing.position.y = 0.036;
  baseBrassRing.castShadow = true;
  mechanism.add(baseBrassRing);

  // 6 tiny machined brass socket-head perimeter bolts
  const boltGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.008, 12);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bolt = new THREE.Mesh(boltGeo, polishedBrassMat);
    bolt.position.set(Math.cos(a) * 0.175, 0.046, Math.sin(a) * 0.175);
    mechanism.add(bolt);
  }

  // Twin vertical precision brass gantry columns + lower/upper crossbars
  const colSpan = 0.295;
  const colH = 0.64;
  for (const sx of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, colH, 20), brassMat);
    col.position.set(sx * colSpan, 0.044 + colH / 2, 0);
    col.castShadow = true;
    mechanism.add(col);

    // Stepped brass base & crown collars
    for (const cy of [0.056, 0.044 + colH - 0.016]) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 20), gunmetalMat);
      collar.position.set(sx * colSpan, cy, 0);
      mechanism.add(collar);
    }

    // Finial cap
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 16), polishedBrassMat);
    finial.position.set(sx * colSpan, 0.044 + colH + 0.014, 0);
    mechanism.add(finial);
  }

  // Sculpted upper horizontal brass bridge & lower structural tie beam
  const lowerBar = new THREE.Mesh(new THREE.BoxGeometry(colSpan * 2 + 0.04, 0.02, 0.036), gunmetalMat);
  lowerBar.position.set(0, 0.056, 0);
  lowerBar.castShadow = true;
  mechanism.add(lowerBar);

  const upperBar = new THREE.Mesh(new THREE.BoxGeometry(colSpan * 2 + 0.04, 0.018, 0.032), brassMat);
  upperBar.position.set(0, 0.044 + colH - 0.016, 0);
  upperBar.castShadow = true;
  mechanism.add(upperBar);

  // Center kinetic core elevation (equidistant between lowerBar 0.056 and upperBar 0.668)
  const coreY = 0.362;

  // Outer machined brass meridian gimbal ring (slowly precessing around Y)
  const outerGimbal = new THREE.Group();
  outerGimbal.position.set(0, coreY, 0);
  mechanism.add(outerGimbal);

  const outerRingMesh = new THREE.Mesh(
    createMachinedRingGeometry(0.245, 0.218, 0.016),
    brassMat
  );
  outerRingMesh.castShadow = true;
  outerGimbal.add(outerRingMesh);

  // Vertical steel spindles bridging outer gimbal (R=0.245) cleanly to upperBar (0.668) & lowerBar (0.056)
  const topSpindle = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.068, 14), steelMat);
  topSpindle.position.set(0, 0.274, 0);
  outerGimbal.add(topSpindle);

  const botSpindle = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.068, 14), steelMat);
  botSpindle.position.set(0, -0.274, 0);
  outerGimbal.add(botSpindle);

  // Inner tilted brushed-brass gimbal ring (coplanar in XY, tilting around horizontal X trunnions)
  const innerGimbal = new THREE.Group();
  outerGimbal.add(innerGimbal);

  const innerRingMesh = new THREE.Mesh(
    createMachinedRingGeometry(0.195, 0.172, 0.013),
    polishedBrassMat
  );
  innerRingMesh.castShadow = true;
  innerGimbal.add(innerRingMesh);

  // Horizontal steel trunnion pins linking outer ring (0.218) and inner ring (0.195)
  for (const sx of [-1, 1]) {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.036, 12), steelMat);
    pin.rotation.z = Math.PI / 2;
    pin.position.set(sx * 0.2065, 0, 0);
    outerGimbal.add(pin);
  }

  // Precision meshed gear train seated strictly inside innerRingMesh (innerRadius = 0.172)
  const gearTrain = new THREE.Group();
  innerGimbal.add(gearTrain);

  // Main brushed-brass drive gear (24 teeth, pitch R = 0.082)
  const mainGear = new THREE.Mesh(
    createSpurGearGeometry(24, 0.088, 0.076, 0.013, 0.011, 6),
    brassMat
  );
  mainGear.position.set(-0.015, -0.045, 0.01);
  mainGear.castShadow = true;
  gearTrain.add(mainGear);

  // Secondary gunmetal steel meshed pinion (12 teeth, pitch R = 0.041, exact 2:1 ratio)
  const pinionGear = new THREE.Mesh(
    createSpurGearGeometry(12, 0.046, 0.036, 0.009, 0.012, 4),
    gunmetalMat
  );
  pinionGear.position.set(0.099, 0.001, 0.01);
  pinionGear.castShadow = true;
  gearTrain.add(pinionGear);

  // Upper polished-brass crown gear (16 teeth, pitch R = 0.055, exact 1.5:1 ratio)
  const upperGear = new THREE.Mesh(
    createSpurGearGeometry(16, 0.06, 0.05, 0.01, 0.011, 5),
    polishedBrassMat
  );
  upperGear.position.set(-0.035, 0.0905, 0.01);
  upperGear.castShadow = true;
  gearTrain.add(upperGear);

  // Central machined steel axles & brass bearing hubs
  const axlePositions: [number, number][] = [
    [-0.015, -0.045],
    [0.099, 0.001],
    [-0.035, 0.0905],
  ];
  for (const [ax, ay] of axlePositions) {
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.048, 16), steelMat);
    axle.rotation.x = Math.PI / 2;
    axle.position.set(ax, ay, -0.004);
    gearTrain.add(axle);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.02, 18), polishedBrassMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(ax, ay, 0.01);
    gearTrain.add(hub);
  }

  // Slender structural cross-arms anchoring the gear axles cleanly to the inner gimbal wall
  const spiderArmA = new THREE.Mesh(new THREE.BoxGeometry(0.352, 0.012, 0.01), gunmetalMat);
  spiderArmA.position.set(0, 0, -0.018);
  spiderArmA.rotation.z = 0.34;
  gearTrain.add(spiderArmA);

  const spiderArmB = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.352, 0.01), gunmetalMat);
  spiderArmB.position.set(-0.024, 0, -0.018);
  spiderArmB.rotation.z = 0.14;
  gearTrain.add(spiderArmB);

  // Counterbalanced horological balance arm + solid turned brass sphere counterweight
  const balanceArm = new THREE.Group();
  balanceArm.position.set(-0.015, -0.045, 0.03);
  gearTrain.add(balanceArm);

  const armRod = new THREE.Mesh(new THREE.CylinderGeometry(0.0036, 0.0022, 0.195, 12), polishedBrassMat);
  armRod.position.y = 0.024;
  balanceArm.add(armRod);

  const counterweight = new THREE.Mesh(new THREE.SphereGeometry(0.021, 24, 24), brassMat);
  counterweight.position.y = -0.072;
  counterweight.castShadow = true;
  balanceArm.add(counterweight);

  const pointerTip = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.026, 14), gunmetalMat);
  pointerTip.position.y = 0.132;
  balanceArm.add(pointerTip);

  // Crisp low-iron museum glass vitrine enclosing the brushed-brass sculpture
  const vitrine = createMuseumVitrine(0.86, 0.94, 0.86, shadowMetalMat);
  vitrine.position.y = brassPlinthH;
  brassPlinth.add(vitrine);

  group.add(brassPlinth);

  // Smooth meditative kinetic horological animation (60 FPS)
  const update = (elapsed: number): void => {
    // Gentle outer meridian gimbal precession
    outerGimbal.rotation.y = Math.sin(elapsed * 0.22) * 0.52 + elapsed * 0.07;

    // Subtle poised harmonic tilt of inner gimbal
    innerGimbal.rotation.x = Math.sin(elapsed * 0.34) * 0.26;

    // Meshed spur gear train rotation with exact tooth ratios (24:12 = 2.0, 24:16 = 1.5)
    const baseAngle = elapsed * 0.42;
    mainGear.rotation.z = baseAngle;
    pinionGear.rotation.z = -baseAngle * 2.0 + 0.26;
    upperGear.rotation.z = -baseAngle * 1.5 + 0.18;

    // Smooth counterbalanced escapement oscillation
    balanceArm.rotation.z = Math.sin(elapsed * 1.15) * 0.44;
  };

  return {
    group,
    update,
  };
}
