import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PBRTextureSet } from './textures.ts';

export const DAIS_TOP_Y = 0.72;
export const WATER_Y = 0.0;
export const BASIN_FLOOR_Y = -0.22;

export interface UplightAnchor {
  position: THREE.Vector3;
  normal: THREE.Vector3; // Inward wall/surface normal direction
  kind: 'niche' | 'apse' | 'pier' | 'dais';
  width: number;
}

export interface ArchitectureResult {
  group: THREE.Group;
  uplightAnchors: UplightAnchor[];
  skylightMesh: THREE.Mesh;
}

/**
 * Normalizes a geometry to non-indexed with position, normal, and world-space
 * box-projected UVs so board-formed concrete seams align seamlessly across
 * walls, recessed niches, angled piers, and ceiling beams without stretching.
 */
function prepareConcreteGeo(
  rawGeo: THREE.BufferGeometry,
  uvScale = 4.8
): THREE.BufferGeometry {
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }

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
      u = z / uvScale;
      v = y / uvScale;
    } else if (ay >= ax && ay >= az) {
      u = x / uvScale;
      v = z / uvScale;
    } else {
      u = x / uvScale;
      v = y / uvScale;
    }

    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  // Keep only position, normal, uv so mergeGeometries never mismatches attributes
  for (const key of Object.keys(geo.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      geo.deleteAttribute(key);
    }
  }

  return geo;
}

function addBox(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  uvScale = 4.8,
  rx = 0,
  ry = 0,
  rz = 0
): void {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(x, y, z);
  bucket.push(prepareConcreteGeo(geo, uvScale));
}

function createAngledPierGeometry(side: -1 | 1, zCenter: number): THREE.BufferGeometry {
  // Sculptural canted brutalist buttress profile in XY (built for left side = -1, mirrored for +1)
  const shape = new THREE.Shape();
  if (side === -1) {
    shape.moveTo(-8.35, -0.22);
    shape.lineTo(-5.55, -0.22);
    shape.lineTo(-5.55, 1.05);
    shape.lineTo(-4.18, 9.15);
    shape.lineTo(-4.46, 9.42); // Brutalist mid-height stepped reveal
    shape.lineTo(-3.32, 16.42);
    shape.lineTo(-7.25, 16.42);
    shape.lineTo(-8.35, 1.05);
    shape.closePath();
  } else {
    shape.moveTo(5.55, -0.22);
    shape.lineTo(8.35, -0.22);
    shape.lineTo(8.35, 1.05);
    shape.lineTo(7.25, 16.42);
    shape.lineTo(3.32, 16.42);
    shape.lineTo(4.46, 9.42);
    shape.lineTo(4.18, 9.15);
    shape.lineTo(5.55, 1.05);
    shape.closePath();
  }

  const extrudeDepth = 2.04;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.07,
    bevelSegments: 2,
    curveSegments: 1,
  });

  geo.translate(0, 0, zCenter - extrudeDepth * 0.5);
  return prepareConcreteGeo(geo, 4.8);
}

export function createBrutalistArchitecture(
  concreteTex: PBRTextureSet,
  stoneTex: PBRTextureSet,
  skyTex: THREE.CanvasTexture
): ArchitectureResult {
  const group = new THREE.Group();
  group.name = 'BrutalistArchitecture';

  const uplightAnchors: UplightAnchor[] = [];

  // Shared materials
  const concreteMat = new THREE.MeshStandardMaterial({
    map: concreteTex.map,
    bumpMap: concreteTex.bumpMap,
    bumpScale: 0.045,
    roughnessMap: concreteTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.04,
    color: new THREE.Color(0xb6bcc4),
  });

  // Slightly darker, lower-roughness wet concrete near the flooded waterline
  const wetConcreteMat = new THREE.MeshStandardMaterial({
    map: concreteTex.map,
    bumpMap: concreteTex.bumpMap,
    bumpScale: 0.035,
    roughnessMap: concreteTex.roughnessMap,
    roughness: 0.36,
    metalness: 0.08,
    color: new THREE.Color(0x525861),
  });

  // Dark honed basalt stone for the raised dais, stepping slabs, and submerged floor
  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.03,
    roughnessMap: stoneTex.roughnessMap,
    roughness: 0.62,
    metalness: 0.08,
    color: new THREE.Color(0x9ca4ae),
  });

  // Darker wet basalt for submerged basin floor & lower dais trim
  const darkStoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.025,
    roughnessMap: stoneTex.roughnessMap,
    roughness: 0.32,
    metalness: 0.1,
    color: new THREE.Color(0x3a4048),
  });

  // Dark architectural steel / bronze shadow-reveal trim
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x23201d),
    roughness: 0.42,
    metalness: 0.82,
  });

  const concreteGeos: THREE.BufferGeometry[] = [];
  const wetConcreteGeos: THREE.BufferGeometry[] = [];
  const stoneGeos: THREE.BufferGeometry[] = [];
  const darkStoneGeos: THREE.BufferGeometry[] = [];
  const trimMetalGeos: THREE.BufferGeometry[] = [];

  // =========================================================================
  // 1. SUBMERGED BASIN FLOOR & PERIMETER DRAIN CURBS
  // =========================================================================
  addBox(darkStoneGeos, 28.4, 0.24, 36.4, 0, BASIN_FLOOR_Y - 0.12, 0, 5.2);

  // Subtle submerged masonry expansion ribs under the shallow water
  for (const z of [-10.0, -3.4, 3.4, 10.0]) {
    addBox(darkStoneGeos, 24.0, 0.05, 0.35, 0, BASIN_FLOOR_Y + 0.025, z, 3.0);
  }
  for (const x of [-5.2, 5.2]) {
    addBox(darkStoneGeos, 0.35, 0.05, 31.2, x, BASIN_FLOOR_Y + 0.025, 0, 3.0);
  }

  // =========================================================================
  // 2. SIDE WALLS WITH 10 MONUMENTAL RECESSED WALL NICHES (5 LEFT, 5 RIGHT)
  // =========================================================================
  const sideNicheZs = [-11.2, -5.6, 0.0, 5.6, 11.2];
  const bayPitch = 5.6;
  const nicheWidth = 3.35;
  const pilasterWidth = bayPitch - nicheWidth; // 2.25m

  for (const side of [-1, 1] as const) {
    const innerX = side * 11.6;
    const backX = side * 13.5; // 1.9m deep niche cavity
    const wallMidX = side * 12.55;
    const wallDepth = 1.9;

    // Continuous outer backing concrete shell behind niches
    addBox(concreteGeos, 0.8, 17.2, 34.4, side * 13.9, 8.3, 0);

    // End corner pilasters closing the side walls to front/rear walls
    addBox(concreteGeos, wallDepth, 16.9, 2.8, wallMidX, 8.2, -15.4);
    addBox(concreteGeos, wallDepth, 16.9, 2.8, wallMidX, 8.2, 15.4);

    // Pilasters between bays
    const pilasterZs = [-14.0, -8.4, -2.8, 2.8, 8.4, 14.0];
    for (const pz of pilasterZs) {
      addBox(concreteGeos, wallDepth, 16.8, pilasterWidth, wallMidX, 8.2, pz);
      // Wet waterline plinth band at pilaster base
      addBox(wetConcreteGeos, wallDepth + 0.14, 0.68, pilasterWidth + 0.06, wallMidX - side * 0.07, 0.12, pz);
    }

    // Recessed monumental niches in each bay
    for (let i = 0; i < sideNicheZs.length; i++) {
      const nz = sideNicheZs[i];
      // Lower niche sill & dark basalt stone coping rising out of the flooded floor
      addBox(wetConcreteGeos, wallDepth + 0.12, 0.72, nicheWidth + 0.04, wallMidX - side * 0.04, 0.14, nz);
      addBox(stoneGeos, wallDepth - 0.08, 0.42, nicheWidth, wallMidX + side * 0.04, 0.71, nz, 2.8);

      // Deep stepped upper lintel above the niche (y = 11.35 .. 16.6)
      addBox(concreteGeos, wallDepth, 4.9, nicheWidth + 0.04, wallMidX, 14.15, nz);
      // Recessed soffit step at niche head
      addBox(concreteGeos, wallDepth - 0.45, 0.55, nicheWidth, wallMidX + side * 0.225, 11.42, nz);

      // Subtle inner vertical reveal fins framing the niche interior
      addBox(concreteGeos, 0.45, 10.6, 0.18, backX - side * 0.22, 6.2, nz - nicheWidth * 0.5 + 0.09);
      addBox(concreteGeos, 0.45, 10.6, 0.18, backX - side * 0.22, 6.2, nz + nicheWidth * 0.5 - 0.09);

      // Horizontal shadow-reveal groove trim inside niche
      addBox(trimMetalGeos, 0.08, 0.08, nicheWidth - 0.36, backX - side * 0.04, 11.08, nz, 2.0);

      // Register warm architectural uplight anchor on every niche sill
      uplightAnchors.push({
        position: new THREE.Vector3(backX - side * 0.48, 0.94, nz),
        normal: new THREE.Vector3(-side, 0, 0),
        kind: 'niche',
        width: 1.8,
      });
    }

    // Continuous heavy upper perimeter cornice beam along side walls
    addBox(concreteGeos, 1.4, 1.35, 32.0, innerX - side * 0.5, 15.85, 0);
  }

  // =========================================================================
  // 3. REAR WALL (-Z) MONUMENTAL TRIPTYCH APSE NICHES
  // =========================================================================
  // Outer rear shell
  addBox(concreteGeos, 28.4, 17.4, 0.9, 0, 8.4, -18.15);

  // Rear wall vertical piers framing the triptych:
  // Outer corners: x = -13.6..-8.4 and +8.4..+13.6
  // Inner flanks:  x = -5.6..-2.75 and +2.75..+5.6
  const rearPiers: Array<[number, number]> = [
    [-11.0, 5.2],
    [-4.175, 2.85],
    [4.175, 2.85],
    [11.0, 5.2],
  ];
  for (const [px, pw] of rearPiers) {
    addBox(concreteGeos, pw, 16.9, 2.2, px, 8.2, -16.6);
    addBox(wetConcreteGeos, pw + 0.04, 0.72, 2.34, px, 0.14, -16.53);
  }

  // Central towering apse niche (x = -2.75..+2.75, width 5.5m, depth 2.2m, y = 0.95..14.4)
  addBox(wetConcreteGeos, 5.54, 0.74, 2.26, 0, 0.15, -16.6);
  addBox(stoneGeos, 5.5, 0.46, 2.05, 0, 0.75, -16.7, 2.8);
  addBox(concreteGeos, 5.54, 2.2, 2.2, 0, 15.5, -16.6);
  // Subtle recessed inner vertical monolithic rib behind the apse
  addBox(concreteGeos, 1.4, 13.6, 0.36, 0, 7.7, -17.52);
  addBox(trimMetalGeos, 5.4, 0.1, 0.1, 0, 14.32, -17.64, 2.0);

  uplightAnchors.push({
    position: new THREE.Vector3(0, 1.0, -17.15),
    normal: new THREE.Vector3(0, 0, 1),
    kind: 'apse',
    width: 3.4,
  });

  // Flanking rear lancet niches (x = ±7.0, width 2.8m, y = 0.95..12.6)
  for (const side of [-1, 1] as const) {
    const lx = side * 7.0;
    addBox(wetConcreteGeos, 2.84, 0.74, 2.2, lx, 0.15, -16.6);
    addBox(stoneGeos, 2.8, 0.42, 1.9, lx, 0.73, -16.75, 2.8);
    addBox(concreteGeos, 2.84, 4.0, 2.2, lx, 14.6, -16.6);

    uplightAnchors.push({
      position: new THREE.Vector3(lx, 0.96, -17.12),
      normal: new THREE.Vector3(0, 0, 1),
      kind: 'niche',
      width: 1.5,
    });
  }

  // =========================================================================
  // 4. FRONT WALL (+Z) ARTICULATED GALLERY & RECESSED PORTAL NICHES
  // =========================================================================
  addBox(concreteGeos, 28.4, 17.4, 0.9, 0, 8.4, 17.65);

  const frontPiers: Array<[number, number]> = [
    [-11.0, 5.2],
    [-4.1, 2.8],
    [4.1, 2.8],
    [11.0, 5.2],
  ];
  for (const [px, pw] of frontPiers) {
    addBox(concreteGeos, pw, 16.9, 1.8, px, 8.2, 16.3);
    addBox(wetConcreteGeos, pw + 0.04, 0.72, 1.92, px, 0.14, 16.24);
  }
  // Central recessed blind portal niche + flanking recesses
  addBox(wetConcreteGeos, 5.44, 0.74, 1.85, 0, 0.15, 16.3);
  addBox(concreteGeos, 5.44, 4.2, 1.8, 0, 14.5, 16.3);
  for (const side of [-1, 1] as const) {
    addBox(wetConcreteGeos, 2.94, 0.74, 1.85, side * 6.95, 0.15, 16.3);
    addBox(concreteGeos, 2.94, 5.0, 1.8, side * 6.95, 14.1, 16.3);
  }
  // Cantilevered brutalist concrete gallery beam along upper front wall
  addBox(concreteGeos, 23.4, 1.35, 1.85, 0, 9.8, 14.6);

  // =========================================================================
  // 5. MASSIVE ANGLED CONCRETE PIERS (4 PAIRS = 8 SCULPTURAL BUTTRESSES)
  // =========================================================================
  const pierZs = [-10.0, -3.4, 3.4, 10.0];
  for (const pz of pierZs) {
    for (const side of [-1, 1] as const) {
      concreteGeos.push(createAngledPierGeometry(side, pz));

      // Wet concrete submerged footing collar around each angled pier base
      addBox(wetConcreteGeos, 3.2, 0.62, 2.52, side * 6.92, 0.09, pz);

      // Recessed architectural expansion shadow-joint metal band fitted cleanly inside mid setback
      addBox(trimMetalGeos, 3.04, 0.09, 2.08, side * 5.98, 9.28, pz, 2.0);

      // Subtle architectural uplight nestled at inner base of central/framing piers
      if (pz === -3.4 || pz === 3.4 || pz === -10.0) {
        uplightAnchors.push({
          position: new THREE.Vector3(side * 5.18, 0.28, pz),
          normal: new THREE.Vector3(side, 0.25, 0).normalize(),
          kind: 'pier',
          width: 1.1,
        });
      }
    }

    // Heavy transverse brutalist roof girders linking each pier pair to the walls
    // (flanking the central overhead skylight slot at x = -2.2..+2.2)
    addBox(concreteGeos, 9.6, 1.45, 1.35, -7.0, 15.85, pz);
    addBox(concreteGeos, 9.6, 1.45, 1.35, 7.0, 15.85, pz);
  }

  // =========================================================================
  // 6. COFFERED CEILING & OVERHEAD SKYLIGHT SLOT WITH SPLAYED BAFFLES
  // =========================================================================
  // Solid ceiling deck flanking the skylight slot (slot: x = -2.35..+2.35, z = -13.6..+11.4)
  addBox(concreteGeos, 11.25, 0.9, 36.4, -7.975, 16.85, 0);
  addBox(concreteGeos, 11.25, 0.9, 36.4, 7.975, 16.85, 0);
  // End ceiling slabs fore & aft of the skylight slot
  addBox(concreteGeos, 4.9, 0.9, 5.0, 0, 16.85, -16.1);
  addBox(concreteGeos, 4.9, 0.9, 7.2, 0, 16.85, 15.0);

  // Longitudinal coffer edge girders directly framing the skylight slot
  addBox(concreteGeos, 0.72, 1.45, 25.8, -2.71, 15.95, -1.1);
  addBox(concreteGeos, 0.72, 1.45, 25.8, 2.71, 15.95, -1.1);
  addBox(concreteGeos, 6.14, 1.45, 0.75, 0, 15.95, -13.95);
  addBox(concreteGeos, 6.14, 1.45, 0.75, 0, 15.95, 11.75);

  // Splayed/angled skylight light-well baffles rising from y = 16.4 to y = 19.8
  addBox(concreteGeos, 0.65, 3.8, 26.2, -2.78, 18.25, -1.1, 4.8, 0, 0, -0.14);
  addBox(concreteGeos, 0.65, 3.8, 26.2, 2.78, 18.25, -1.1, 4.8, 0, 0, 0.14);
  addBox(concreteGeos, 6.8, 3.8, 0.65, 0, 18.25, -14.05, 4.8, 0.12, 0, 0);
  addBox(concreteGeos, 6.8, 3.8, 0.65, 0, 18.25, 11.85, 4.8, -0.1, 0, 0);

  // Rhythmic transverse architectural louver fins across the skylight slot
  const louverZs = [-12.0, -9.6, -7.2, -4.8, -2.4, 0, 2.4, 4.8, 7.2, 9.6];
  for (const lz of louverZs) {
    addBox(concreteGeos, 5.1, 1.15, 0.16, 0, 17.85, lz);
    // Thin dark metal bottom edge trim on louvers
    addBox(trimMetalGeos, 4.74, 0.06, 0.2, 0, 17.26, lz, 2.0);
  }

  // Luminous cool overcast sky strip closing the top of the skylight light-well
  const skylightGeo = new THREE.PlaneGeometry(7.2, 26.8);
  const skylightMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    color: new THREE.Color().setRGB(3.75, 4.3, 5.05), // Bright cool HDR overcast sky radiance
    fog: false,
  });
  const skylightMesh = new THREE.Mesh(skylightGeo, skylightMat);
  skylightMesh.name = 'OvercastSkylight';
  skylightMesh.position.set(0, 19.65, -1.1);
  skylightMesh.rotation.x = Math.PI / 2;
  group.add(skylightMesh);

  // =========================================================================
  // 7. RAISED STONE DAIS & EMERGENT STEPPING SLABS (CENTERED AT 0, 0, 0)
  // =========================================================================
  // Submerged dark basalt base apron
  addBox(darkStoneGeos, 7.5, 0.2, 7.5, 0, -0.12, 0, 3.2);

  // Tier 1: Lower wide basalt stone terrace rising from flooded floor (y = -0.02..0.34)
  addBox(stoneGeos, 6.4, 0.36, 6.4, 0, 0.16, 0, 2.8);
  // Crisp overhanging coping lip on Tier 1
  addBox(stoneGeos, 6.52, 0.08, 6.52, 0, 0.32, 0, 2.8);

  // Recessed dark shadow-reveal neck between tiers (y = 0.34..0.44)
  addBox(darkMetalGeosHelper(trimMetalGeos), 5.05, 0.12, 5.05, 0, 0.39, 0, 2.0);

  // Tier 2: Upper raised stone dais platform (y = 0.44..0.72)
  addBox(stoneGeos, 4.65, 0.28, 4.65, 0, 0.58, 0, 2.6);
  addBox(stoneGeos, 4.74, 0.07, 4.74, 0, DAIS_TOP_Y - 0.035, 0, 2.6);

  // Subtle recessed dark-bronze perimeter inlay frame flush on upper dais top
  const inlayOuter = 3.76;
  const inlayThick = 0.07;
  const inlayY = DAIS_TOP_Y + 0.004;
  addBox(trimMetalGeos, inlayOuter, 0.012, inlayThick, 0, inlayY, -inlayOuter * 0.5, 2.0);
  addBox(trimMetalGeos, inlayOuter, 0.012, inlayThick, 0, inlayY, inlayOuter * 0.5, 2.0);
  addBox(trimMetalGeos, inlayThick, 0.012, inlayOuter, -inlayOuter * 0.5, inlayY, 0, 2.0);
  addBox(trimMetalGeos, inlayThick, 0.012, inlayOuter, inlayOuter * 0.5, inlayY, 0, 2.0);

  // Register 4 dais corner uplight anchors grazing upward onto the weathered bronze monolith
  const daisLightOffset = 1.66;
  const daisCorners: Array<[number, number]> = [
    [-daisLightOffset, -daisLightOffset],
    [daisLightOffset, -daisLightOffset],
    [-daisLightOffset, daisLightOffset],
    [daisLightOffset, daisLightOffset],
  ];
  for (const [cx, cz] of daisCorners) {
    uplightAnchors.push({
      position: new THREE.Vector3(cx, DAIS_TOP_Y + 0.02, cz),
      normal: new THREE.Vector3(-cx, 2.2, -cz).normalize(),
      kind: 'dais',
      width: 0.32,
    });
  }

  // Emergent basalt stepping slabs leading across the flooded water toward the dais
  const stepZs = [4.35, 6.05, 7.75];
  for (const sz of stepZs) {
    // Dark submerged footing beneath each slab
    addBox(darkStoneGeos, 2.45, 0.24, 1.05, 0, -0.1, sz, 2.4);
    // Emergent honed stone tread just above the flooded floor
    addBox(stoneGeos, 2.68, 0.08, 1.18, 0, 0.04, sz, 2.4);
  }

  // =========================================================================
  // 8. MERGE BY MATERIAL FOR ULTRA-LOW DRAW CALLS & 60 FPS
  // =========================================================================
  const addMergedMesh = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    name: string,
    castShadow: boolean,
    receiveShadow: boolean
  ): void => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  };

  addMergedMesh(concreteGeos, concreteMat, 'BrutalistConcreteStructure', true, true);
  addMergedMesh(wetConcreteGeos, wetConcreteMat, 'WetConcreteWaterline', true, true);
  addMergedMesh(stoneGeos, stoneMat, 'RaisedStoneDais', true, true);
  addMergedMesh(darkStoneGeos, darkStoneMat, 'SubmergedBasinFloor', false, true);
  addMergedMesh(trimMetalGeos, darkMetalMat, 'ArchitecturalMetalTrim', true, true);

  return { group, uplightAnchors, skylightMesh };
}

function darkMetalGeosHelper(bucket: THREE.BufferGeometry[]): THREE.BufferGeometry[] {
  return bucket;
}
