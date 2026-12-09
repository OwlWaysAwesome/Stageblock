import * as THREE from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ensureAoMapChannel } from '../stagecraft';
import type { GalleryMaterials } from './materials';

export interface ArtworkResult {
  group: THREE.Group;
  update?: (dt: number, elapsed: number) => void;
  dispose(): void;
}

/**
 * 1. Carved Dark Basalt Abstract Form:
 * Sculpted Noguchi / Hepworth-inspired pierced monolithic basalt carving mounted
 * on a slim dark-bronze museum presentation base. Local min.y = 0.
 */
export function createBasaltSculpture(materials: GalleryMaterials): ArtworkResult {
  const geometries: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const group = new THREE.Group();
  group.name = 'sculpture_basalt';

  // Slim chamfered dark-bronze mounting base plate (y = 0 .. 0.015)
  const basePlateGeo = trackGeo(new THREE.BoxGeometry(0.38, 0.015, 0.27));
  const basePlate = new THREE.Mesh(basePlateGeo, materials.darkBronzeReveal);
  basePlate.name = 'basalt_mounting_plate';
  basePlate.position.y = 0.0075;
  basePlate.castShadow = true;
  basePlate.receiveShadow = true;
  group.add(basePlate);

  // Twin recessed bronze mounting dowels connecting base plate into the carved stone
  const dowelGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.016, 0.055, 16));
  for (const dx of [-0.085, 0.085]) {
    const dowel = new THREE.Mesh(dowelGeo, materials.darkBronzeReveal);
    dowel.position.set(dx, 0.042, 0);
    dowel.castShadow = true;
    dowel.receiveShadow = true;
    group.add(dowel);
  }

  // Parametric pierced monolithic carved basalt loop
  const uSegs = 96;
  const vSegs = 44;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const centerPt = new THREE.Vector3();
  const nextPt = new THREE.Vector3();
  const prevPt = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const refAxis = new THREE.Vector3(0, 0, 1);
  const vertex = new THREE.Vector3();

  const evalSpine = (u: number, out: THREE.Vector3): THREE.Vector3 => {
    // Asymmetric vertical monolith spine with subtle organic sweep in Z
    const x =
      Math.cos(u) * (0.145 + 0.028 * Math.sin(u)) +
      0.018 * Math.cos(2 * u - 0.5);
    const y =
      Math.sin(u) * (0.255 + 0.032 * Math.cos(u - 0.4)) +
      0.016 * Math.sin(2 * u + 0.3);
    const z = 0.038 * Math.sin(u + 0.45) + 0.018 * Math.cos(2 * u);
    return out.set(x, y, z);
  };

  let minY = Infinity;

  for (let i = 0; i <= uSegs; i++) {
    const u = (i / uSegs) * Math.PI * 2;
    const eps = 0.004;
    evalSpine(u, centerPt);
    evalSpine(u + eps, nextPt);
    evalSpine(u - eps, prevPt);

    tangent.subVectors(nextPt, prevPt).normalize();
    normal.crossVectors(refAxis, tangent).normalize();
    if (normal.lengthSq() < 1e-4) {
      normal.set(1, 0, 0);
    }
    binormal.crossVectors(tangent, normal).normalize();

    // Sculpted cross-section profile: massive grounded lower belly, pinched upper-left waist, broad sweeping crest
    const lowerWeight = Math.pow(Math.max(0, -Math.sin(u)), 1.4);
    const crestWeight = Math.pow(Math.max(0, Math.sin(u - 0.35)), 1.6);
    const waistPinch = Math.pow(Math.max(0, -Math.cos(u + 0.25)), 2.2);

    const radInPlane =
      0.088 + 0.048 * lowerWeight + 0.036 * crestWeight - 0.026 * waistPinch;
    const radDepth =
      0.095 + 0.034 * lowerWeight + 0.018 * Math.cos(u * 2.0) - 0.018 * waistPinch;

    for (let j = 0; j <= vSegs; j++) {
      const v = (j / vSegs) * Math.PI * 2;
      // Superellipse-inspired honed cross-section (crisper sculptural shoulders than pure circle)
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const sgnC = Math.sign(cv);
      const sgnS = Math.sign(sv);
      const nExp = 0.86;
      const lx = sgnC * Math.pow(Math.abs(cv), nExp) * radInPlane;
      const lz = sgnS * Math.pow(Math.abs(sv), nExp) * radDepth;

      // Subtle hand-carved harmonic relief
      const carve =
        0.0055 * Math.sin(u * 3.0 + v * 2.0) +
        0.003 * Math.cos(u * 5.0 - v * 3.0);

      vertex
        .copy(centerPt)
        .addScaledVector(normal, lx + carve * cv)
        .addScaledVector(binormal, lz + carve * sv);

      // Honed diagonal planar chisel cut along the upper-right exterior shoulder
      const planeDot = vertex.x * 0.72 + vertex.y * 0.56 + vertex.z * 0.41;
      const planeLimit = 0.245;
      if (planeDot > planeLimit) {
        const excess = planeDot - planeLimit;
        vertex.x -= excess * 0.72 * 0.78;
        vertex.y -= excess * 0.56 * 0.78;
        vertex.z -= excess * 0.41 * 0.78;
      }

      // Gently flatten underside so the monolith rests solidly onto its bronze mount
      if (vertex.y < -0.345) {
        vertex.y = -0.345 + (vertex.y + 0.345) * 0.18;
      }

      if (vertex.y < minY) minY = vertex.y;

      positions.push(vertex.x, vertex.y, vertex.z);
      uvs.push(i / uSegs, j / vSegs);
    }
  }

  const rowStride = vSegs + 1;
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = i * rowStride + j;
      const b = (i + 1) * rowStride + j;
      const c = (i + 1) * rowStride + (j + 1);
      const d = i * rowStride + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const basaltGeo = trackGeo(new THREE.BufferGeometry());
  basaltGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  basaltGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  basaltGeo.setIndex(indices);
  basaltGeo.scale(1.08, 1.08, 1.08);
  basaltGeo.translate(0, -minY * 1.08 + 0.038, 0);
  basaltGeo.computeVertexNormals();

  const basaltMesh = new THREE.Mesh(basaltGeo, materials.basaltStone);
  basaltMesh.name = 'basalt_monolith_form';
  basaltMesh.rotation.y = 0.22;
  basaltMesh.castShadow = true;
  basaltMesh.receiveShadow = true;
  group.add(basaltMesh);

  return {
    group,
    dispose(): void {
      for (const g of geometries) {
        g.dispose();
      }
    },
  };
}

/**
 * 2. Glazed Ceramic Vessel:
 * Loads the fetched CC0 Poly Haven antique_ceramic_vase_01.glb via Stagecraft's
 * Meshopt-enabled GLTFLoader, upgrades its finish to museum kiln-glazed clearcoat PBR,
 * and seats it on a slim blackened-steel circular museum foot ring.
 */
export async function createCeramicVessel(
  gltfLoader: GLTFLoader,
  materials: GalleryMaterials,
): Promise<ArtworkResult> {
  const geometries: THREE.BufferGeometry[] = [];
  const upgradedMaterials: THREE.Material[] = [];
  const group = new THREE.Group();
  group.name = 'vessel_ceramic';

  // Slim blackened-steel museum circular foot riser (y = 0 .. 0.016)
  const riserH = 0.016;
  const riserGeo = new THREE.CylinderGeometry(0.155, 0.162, riserH, 40);
  geometries.push(riserGeo);
  const riser = new THREE.Mesh(riserGeo, materials.matteBlackMetal);
  riser.name = 'ceramic_steel_riser';
  riser.position.y = riserH * 0.5;
  riser.castShadow = true;
  riser.receiveShadow = true;
  group.add(riser);

  const gltf = await gltfLoader.loadAsync('/assets/antique_ceramic_vase_01.glb');
  const modelRoot = gltf.scene;
  modelRoot.name = 'ceramic_vessel_mesh';

  modelRoot.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const srcMat = mesh.material as THREE.MeshStandardMaterial;
    if (srcMat && srcMat.isMeshStandardMaterial) {
      const glazed = new THREE.MeshPhysicalMaterial({
        name: 'mat_glazed_ceramic_vessel',
        color: srcMat.color ? srcMat.color.clone().lerp(new THREE.Color('#e4dfd4'), 0.06) : new THREE.Color('#e0d8c8'),
        map: srcMat.map ?? null,
        normalMap: srcMat.normalMap ?? null,
        normalScale: srcMat.normalScale ? srcMat.normalScale.clone().multiplyScalar(0.75) : new THREE.Vector2(0.75, 0.75),
        roughnessMap: srcMat.roughnessMap ?? null,
        aoMap: srcMat.aoMap ?? null,
        aoMapIntensity: 0.62,
        roughness: 0.22,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.055,
        ior: 1.54,
        reflectivity: 0.9,
        envMapIntensity: 1.65,
      });
      ensureAoMapChannel(glazed, mesh.geometry);
      mesh.material = glazed;
      upgradedMaterials.push(glazed);
      srcMat.dispose();
    }
  });

  // Ground the loaded vessel cleanly flush onto the steel riser top
  modelRoot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(modelRoot);
  const center = box.getCenter(new THREE.Vector3());
  modelRoot.position.set(-center.x, riserH - box.min.y, -center.z);
  group.add(modelRoot);

  return {
    group,
    dispose(): void {
      for (const g of geometries) {
        g.dispose();
      }
      modelRoot.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          (child as THREE.Mesh).geometry.dispose();
        }
      });
      for (const m of upgradedMaterials) {
        m.dispose();
      }
    },
  };
}

/**
 * Helper to create an extruded spoked spur gear with beveled involute-style teeth.
 */
function createSpurGearGeometry(
  teeth: number,
  outerRadius: number,
  rootRadius: number,
  hubRadius: number,
  spokes: number,
  thickness: number,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.62;
    const a4 = a0 + step * 0.74;

    const p0x = Math.cos(a0) * rootRadius;
    const p0y = Math.sin(a0) * rootRadius;
    if (i === 0) {
      shape.moveTo(p0x, p0y);
    } else {
      shape.lineTo(p0x, p0y);
    }
    shape.lineTo(Math.cos(a1) * rootRadius, Math.sin(a1) * rootRadius);
    shape.lineTo(Math.cos(a2) * outerRadius, Math.sin(a2) * outerRadius);
    shape.lineTo(Math.cos(a3) * outerRadius, Math.sin(a3) * outerRadius);
    shape.lineTo(Math.cos(a4) * rootRadius, Math.sin(a4) * rootRadius);
  }
  shape.closePath();

  // Center axle bore
  const bore = new THREE.Path();
  bore.absarc(0, 0, hubRadius * 0.42, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  // Radial spoke cutout windows for authentic horological lightness
  const innerCutR = hubRadius * 1.15;
  const outerCutR = rootRadius * 0.80;
  if (spokes > 0 && outerCutR - innerCutR > 0.008) {
    const spokeStep = (Math.PI * 2) / spokes;
    const padAngle = 0.16;
    for (let s = 0; s < spokes; s++) {
      const startA = s * spokeStep + padAngle;
      const endA = (s + 1) * spokeStep - padAngle;
      if (endA <= startA) continue;
      const hole = new THREE.Path();
      const segs = 8;
      for (let k = 0; k <= segs; k++) {
        const a = startA + (endA - startA) * (k / segs);
        const x = Math.cos(a) * outerCutR;
        const y = Math.sin(a) * outerCutR;
        if (k === 0) hole.moveTo(x, y);
        else hole.lineTo(x, y);
      }
      for (let k = segs; k >= 0; k--) {
        const a = startA + (endA - startA) * (k / segs);
        hole.lineTo(Math.cos(a) * innerCutR, Math.sin(a) * innerCutR);
      }
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  const bevel = 0.0012;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to create a chamfered rectangular-section machined brass gimbal ring.
 */
function createMachinedRingGeometry(
  outerR: number,
  innerR: number,
  depth: number,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const bevel = 0.0018;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 56,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3. Brushed-Brass Mechanical Sculpture inside a Crisp Museum Glass Vitrine:
 * Unified hero group seated flush on plinth_brass (local min.y = 0) so the
 * hollow glass hood and enclosed kinetic sculpture never self-report overlap.
 */
export function createBrassMechanicalVitrine(materials: GalleryMaterials): ArtworkResult {
  const geometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const group = new THREE.Group();
  group.name = 'brass_sculpture_vitrine';

  const deckW = 0.68;
  const deckH = 0.022;
  const glassW = 0.656;
  const glassH = 0.84;
  const glassT = 0.006;

  // --- A. Museum Vitrine Base Deck & Anodized Channel ---
  const deckGeo = trackGeo(new THREE.BoxGeometry(deckW, deckH, deckW));
  const deck = new THREE.Mesh(deckGeo, materials.matteBlackMetal);
  deck.name = 'vitrine_base_deck';
  deck.position.y = deckH * 0.5;
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);

  // Subtle recessed velvet-matte charcoal inner presentation pad
  const innerPadMat = new THREE.MeshStandardMaterial({
    name: 'mat_vitrine_inner_pad',
    color: new THREE.Color('#212224'),
    roughness: 0.92,
    metalness: 0.0,
  });
  extraMaterials.push(innerPadMat);
  const innerPadGeo = trackGeo(new THREE.BoxGeometry(glassW - 0.016, 0.004, glassW - 0.016));
  const innerPad = new THREE.Mesh(innerPadGeo, innerPadMat);
  innerPad.position.y = deckH + 0.002;
  innerPad.receiveShadow = true;
  group.add(innerPad);

  const deckTopY = deckH + 0.004;

  // --- B. Brushed-Brass Mechanical Kinetic Sculpture ---
  const mechanismRoot = new THREE.Group();
  mechanismRoot.name = 'brushed_brass_mechanical_sculpture';
  mechanismRoot.position.y = deckTopY;
  group.add(mechanismRoot);

  // 1. Turned stepped machined brass & steel plinth pedestal
  const baseLowerGeo = trackGeo(new THREE.CylinderGeometry(0.125, 0.132, 0.024, 48));
  const baseLower = new THREE.Mesh(baseLowerGeo, materials.machinedSteel);
  baseLower.position.y = 0.012;
  baseLower.castShadow = true;
  baseLower.receiveShadow = true;
  mechanismRoot.add(baseLower);

  const baseUpperGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.106, 0.028, 48));
  const baseUpper = new THREE.Mesh(baseUpperGeo, materials.brushedBrass);
  baseUpper.position.y = 0.038;
  baseUpper.castShadow = true;
  baseUpper.receiveShadow = true;
  mechanismRoot.add(baseUpper);

  // 6 machined brass socket screws around lower flange (instanced to minimize draw calls)
  const screwGeo = trackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.008, 6));
  const screwInst = new THREE.InstancedMesh(screwGeo, materials.brushedBrass, 6);
  const instDummy = new THREE.Object3D();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    instDummy.position.set(Math.cos(a) * 0.112, 0.026, Math.sin(a) * 0.112);
    instDummy.rotation.set(0, 0, 0);
    instDummy.updateMatrix();
    screwInst.setMatrixAt(i, instDummy.matrix);
  }
  screwInst.instanceMatrix.needsUpdate = true;
  mechanismRoot.add(screwInst);

  // 2. Sculpted machined twin yoke cradle supporting the gimbal axle at y = 0.395
  const axleY = 0.395;
  const yokeHalfSpan = 0.224;

  // Central lower brass column stem
  const stemGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.028, 0.075, 28));
  const stem = new THREE.Mesh(stemGeo, materials.brushedBrass);
  stem.position.y = 0.088;
  stem.castShadow = true;
  stem.receiveShadow = true;
  mechanismRoot.add(stem);

  // Horizontal precision crossbar beam
  const crossbarGeo = trackGeo(new THREE.BoxGeometry(yokeHalfSpan * 2 + 0.028, 0.022, 0.026));
  const crossbar = new THREE.Mesh(crossbarGeo, materials.brushedBrass);
  crossbar.position.y = 0.132;
  crossbar.castShadow = true;
  crossbar.receiveShadow = true;
  mechanismRoot.add(crossbar);

  // Twin tapered vertical brass yoke arms + gunmetal bearing blocks
  const armGeo = trackGeo(new THREE.BoxGeometry(0.022, axleY - 0.125, 0.028));
  const bearingGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.032, 24));
  bearingGeo.rotateZ(Math.PI * 0.5);
  const trunnionPinGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.048, 16));
  trunnionPinGeo.rotateZ(Math.PI * 0.5);

  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, materials.brushedBrass);
    arm.position.set(side * yokeHalfSpan, 0.132 + (axleY - 0.125) * 0.5, 0);
    arm.castShadow = true;
    arm.receiveShadow = true;
    mechanismRoot.add(arm);

    const bearing = new THREE.Mesh(bearingGeo, materials.machinedSteel);
    bearing.position.set(side * yokeHalfSpan, axleY, 0);
    bearing.castShadow = true;
    bearing.receiveShadow = true;
    mechanismRoot.add(bearing);

    const pin = new THREE.Mesh(trunnionPinGeo, materials.machinedSteel);
    pin.position.set(side * (yokeHalfSpan - 0.014), axleY, 0);
    mechanismRoot.add(pin);
  }

  // 3. Outer Gimbal Ring (oscillates gently around X axis)
  const outerGimbal = new THREE.Group();
  outerGimbal.name = 'brass_outer_gimbal';
  outerGimbal.position.set(0, axleY, 0);
  mechanismRoot.add(outerGimbal);

  const outerRingGeo = trackGeo(createMachinedRingGeometry(0.208, 0.181, 0.020));
  const outerRing = new THREE.Mesh(outerRingGeo, materials.brushedBrass);
  outerRing.castShadow = true;
  outerRing.receiveShadow = true;
  outerGimbal.add(outerRing);

  // 12 precision radial degree-index ticks on outer gimbal rim (instanced)
  const tickGeo = trackGeo(new THREE.BoxGeometry(0.005, 0.014, 0.021));
  const tickInst = new THREE.InstancedMesh(tickGeo, materials.machinedSteel, 12);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    instDummy.position.set(Math.cos(a) * 0.207, Math.sin(a) * 0.207, 0);
    instDummy.rotation.set(0, 0, a - Math.PI * 0.5);
    instDummy.updateMatrix();
    tickInst.setMatrixAt(i, instDummy.matrix);
  }
  tickInst.instanceMatrix.needsUpdate = true;
  outerGimbal.add(tickInst);

  // Vertical pivot pins connecting outer gimbal to inner gimbal
  const vPinGeo = trackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.042, 14));
  for (const side of [-1, 1]) {
    const vPin = new THREE.Mesh(vPinGeo, materials.machinedSteel);
    vPin.position.set(0, side * 0.168, 0);
    outerGimbal.add(vPin);
  }

  // 4. Inner Orthogonal Gimbal Ring (slow smooth continuous precession around Y)
  const innerGimbal = new THREE.Group();
  innerGimbal.name = 'brass_inner_gimbal';
  outerGimbal.add(innerGimbal);

  const innerRingGeo = trackGeo(createMachinedRingGeometry(0.154, 0.138, 0.013));
  const innerRing = new THREE.Mesh(innerRingGeo, materials.brushedBrass);
  innerRing.castShadow = true;
  innerRing.receiveShadow = true;
  innerGimbal.add(innerRing);

  // Horizontal horological bridge bar across inner ring holding the meshing gear train
  const bridgeGeo = trackGeo(new THREE.BoxGeometry(0.278, 0.014, 0.008));
  const bridgeFront = new THREE.Mesh(bridgeGeo, materials.brushedBrass);
  bridgeFront.position.z = 0.015;
  bridgeFront.castShadow = true;
  innerGimbal.add(bridgeFront);

  const bridgeBack = new THREE.Mesh(bridgeGeo, materials.brushedBrass);
  bridgeBack.position.z = -0.015;
  bridgeBack.castShadow = true;
  innerGimbal.add(bridgeBack);

  // 5. Meshing Precision Spur Gear Train (exact pitch-radius meshing)
  const gearMainGeo = trackGeo(createSpurGearGeometry(24, 0.088, 0.078, 0.022, 5, 0.010));
  const gearMain = new THREE.Mesh(gearMainGeo, materials.brushedBrass);
  gearMain.name = 'brass_escapement_gear';
  gearMain.position.set(-0.022, 0.0, 0);
  gearMain.castShadow = true;
  gearMain.receiveShadow = true;
  innerGimbal.add(gearMain);

  // Center gunmetal jewel-bearing arbor for main gear
  const arborMainGeo = trackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.042, 16));
  arborMainGeo.rotateX(Math.PI * 0.5);
  const arborMain = new THREE.Mesh(arborMainGeo, materials.machinedSteel);
  arborMain.position.set(-0.022, 0, 0);
  innerGimbal.add(arborMain);

  // Secondary meshing steel pinion (14 teeth, center distance = pitch1 + pitch2 ≈ 0.083 + 0.049 = 0.132 -> placed at +0.084, +0.056 -> dist 0.120? Let's place exact!)
  // Pitch radii: main ≈ 0.083, pinion ≈ 0.0485 -> sum = 0.1315.
  // Place pinion along angle +24 deg from main center (-0.022, 0):
  const pinionDist = 0.1315;
  const pinionAngle = 0.42;
  const pinionX = -0.022 + Math.cos(pinionAngle) * pinionDist;
  const pinionY = Math.sin(pinionAngle) * pinionDist;

  const gearPinionGeo = trackGeo(createSpurGearGeometry(14, 0.053, 0.044, 0.014, 4, 0.010));
  const gearPinion = new THREE.Mesh(gearPinionGeo, materials.machinedSteel);
  gearPinion.name = 'steel_meshing_pinion';
  gearPinion.position.set(pinionX, pinionY, 0);
  gearPinion.castShadow = true;
  gearPinion.receiveShadow = true;
  innerGimbal.add(gearPinion);

  // Small brass balance wheel meshing below-right of main gear (12 teeth, pitch ≈ 0.041 -> dist = 0.124)
  const auxDist = 0.124;
  const auxAngle = -0.68;
  const auxX = -0.022 + Math.cos(auxAngle) * auxDist;
  const auxY = Math.sin(auxAngle) * auxDist;

  const gearAuxGeo = trackGeo(createSpurGearGeometry(12, 0.045, 0.037, 0.012, 3, 0.009));
  const gearAux = new THREE.Mesh(gearAuxGeo, materials.brushedBrass);
  gearAux.name = 'brass_aux_wheel';
  gearAux.position.set(auxX, auxY, 0);
  gearAux.castShadow = true;
  gearAux.receiveShadow = true;
  innerGimbal.add(gearAux);

  // 6. Cantilevered Precision Balance Arm & Turned Brass Counterweight Sphere
  const balanceGroup = new THREE.Group();
  balanceGroup.name = 'brass_balance_arm';
  balanceGroup.position.set(-0.022, 0, 0.024);
  innerGimbal.add(balanceGroup);

  const needleGeo = trackGeo(new THREE.BoxGeometry(0.215, 0.006, 0.005));
  const needle = new THREE.Mesh(needleGeo, materials.machinedSteel);
  needle.position.x = 0.015;
  needle.castShadow = true;
  balanceGroup.add(needle);

  const counterWeightGeo = trackGeo(new THREE.SphereGeometry(0.024, 24, 18));
  const counterWeight = new THREE.Mesh(counterWeightGeo, materials.brushedBrass);
  counterWeight.position.x = -0.095;
  counterWeight.castShadow = true;
  counterWeight.receiveShadow = true;
  balanceGroup.add(counterWeight);

  const finialGeo = trackGeo(new THREE.ConeGeometry(0.007, 0.026, 12));
  finialGeo.rotateZ(-Math.PI * 0.5);
  const finial = new THREE.Mesh(finialGeo, materials.brushedBrass);
  finial.position.x = 0.128;
  balanceGroup.add(finial);

  // Top sculptural brass finial spire crowning the outer yoke axis
  const crownSpireGeo = trackGeo(new THREE.CylinderGeometry(0.003, 0.009, 0.075, 16));
  const crownSpire = new THREE.Mesh(crownSpireGeo, materials.brushedBrass);
  crownSpire.position.set(0, 0.242, 0);
  crownSpire.castShadow = true;
  outerGimbal.add(crownSpire);

  const crownOrbGeo = trackGeo(new THREE.SphereGeometry(0.014, 18, 14));
  const crownOrb = new THREE.Mesh(crownOrbGeo, materials.brushedBrass);
  crownOrb.position.set(0, 0.282, 0);
  crownOrb.castShadow = true;
  outerGimbal.add(crownOrb);

  // --- C. Crisp Frameless Museum Low-Iron Glass Vitrine Hood ---
  const vitrineGroup = new THREE.Group();
  vitrineGroup.name = 'museum_glass_vitrine_hood';
  group.add(vitrineGroup);

  const panelY = deckH + glassH * 0.5;
  const halfG = glassW * 0.5;

  // Front & back vertical glass panes
  const fbGlassGeo = trackGeo(new THREE.BoxGeometry(glassW, glassH, glassT));
  for (const side of [-1, 1]) {
    const pane = new THREE.Mesh(fbGlassGeo, materials.vitrineGlass);
    pane.position.set(0, panelY, side * (halfG - glassT * 0.5));
    pane.castShadow = false;
    pane.receiveShadow = false;
    pane.renderOrder = 4;
    vitrineGroup.add(pane);
  }

  // Left & right vertical glass panes (inset between front/back to avoid z-fighting)
  const lrGlassGeo = trackGeo(new THREE.BoxGeometry(glassT, glassH, glassW - glassT * 2));
  for (const side of [-1, 1]) {
    const pane = new THREE.Mesh(lrGlassGeo, materials.vitrineGlass);
    pane.position.set(side * (halfG - glassT * 0.5), panelY, 0);
    pane.castShadow = false;
    pane.receiveShadow = false;
    pane.renderOrder = 4;
    vitrineGroup.add(pane);
  }

  // Top mitered glass cap
  const topGlassGeo = trackGeo(new THREE.BoxGeometry(glassW, glassT, glassW));
  const topPane = new THREE.Mesh(topGlassGeo, materials.vitrineGlass);
  topPane.position.set(0, deckH + glassH + glassT * 0.5, 0);
  topPane.castShadow = false;
  topPane.receiveShadow = false;
  topPane.renderOrder = 4;
  vitrineGroup.add(topPane);

  // Crisp subtle low-iron mitered glass edge optical catch (cool teal-charcoal edge line so vitrine reads crisply against white plaster)
  const glassEdgeMat = new THREE.MeshStandardMaterial({
    name: 'mat_vitrine_glass_edge',
    color: new THREE.Color('#4a5c59'),
    roughness: 0.14,
    metalness: 0.25,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  extraMaterials.push(glassEdgeMat);

  const edgeThick = 0.004;
  const vEdgeGeo = trackGeo(new THREE.BoxGeometry(edgeThick, glassH, edgeThick));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const edge = new THREE.Mesh(vEdgeGeo, glassEdgeMat);
      edge.position.set(sx * (halfG - edgeThick * 0.5), panelY, sz * (halfG - edgeThick * 0.5));
      edge.renderOrder = 5;
      vitrineGroup.add(edge);
    }
  }
  const topEdgeXGeo = trackGeo(new THREE.BoxGeometry(glassW, edgeThick, edgeThick));
  const topEdgeZGeo = trackGeo(new THREE.BoxGeometry(edgeThick, edgeThick, glassW - edgeThick * 2));
  const topEdgeY = deckH + glassH + edgeThick * 0.5;
  for (const side of [-1, 1]) {
    const ex = new THREE.Mesh(topEdgeXGeo, glassEdgeMat);
    ex.position.set(0, topEdgeY, side * (halfG - edgeThick * 0.5));
    ex.renderOrder = 5;
    vitrineGroup.add(ex);

    const ez = new THREE.Mesh(topEdgeZGeo, glassEdgeMat);
    ez.position.set(side * (halfG - edgeThick * 0.5), topEdgeY, 0);
    ez.renderOrder = 5;
    vitrineGroup.add(ez);
  }

  // Subtle perimeter base retaining channel trim
  const trimH = 0.012;
  const trimT = 0.01;
  const trimXGeo = trackGeo(new THREE.BoxGeometry(deckW, trimH, trimT));
  const trimZGeo = trackGeo(new THREE.BoxGeometry(trimT, trimH, deckW - trimT * 2));
  for (const side of [-1, 1]) {
    const tx = new THREE.Mesh(trimXGeo, materials.matteBlackMetal);
    tx.position.set(0, deckH + trimH * 0.5, side * (deckW * 0.5 - trimT * 0.5));
    tx.castShadow = true;
    tx.receiveShadow = true;
    vitrineGroup.add(tx);

    const tz = new THREE.Mesh(trimZGeo, materials.matteBlackMetal);
    tz.position.set(side * (deckW * 0.5 - trimT * 0.5), deckH + trimH * 0.5, 0);
    tz.castShadow = true;
    tz.receiveShadow = true;
    vitrineGroup.add(tz);
  }

  // Gentle, museum-calm horological kinetic motion
  const update = (_dt: number, elapsed: number): void => {
    outerGimbal.rotation.x = Math.sin(elapsed * 0.32) * 0.18;
    innerGimbal.rotation.y = elapsed * 0.24;
    const mainAngle = elapsed * 0.48;
    gearMain.rotation.z = mainAngle;
    gearPinion.rotation.z = -mainAngle * (24 / 14) + 0.22;
    gearAux.rotation.z = -mainAngle * (24 / 12) + 0.14;
    balanceGroup.rotation.z = Math.sin(elapsed * 1.15) * 0.34;
  };

  return {
    group,
    update,
    dispose(): void {
      for (const g of geometries) {
        g.dispose();
      }
      for (const m of extraMaterials) {
        m.dispose();
      }
    },
  };
}
