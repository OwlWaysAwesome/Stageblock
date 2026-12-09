import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { place, setStagecraftMeta, span } from '@stagecraft/layout';
import type { AtriumMaterials } from './materials';

export interface NicheMountInfo {
  id: string;
  plinth: THREE.Mesh;
  /** World X/Z where the linear architectural uplight sits on top of the plinth. */
  lightX: number;
  lightZ: number;
  /** Length of the linear uplight bar along its local X axis. */
  barLength: number;
  /** Yaw rotation (radians) so the bar runs parallel to the niche back wall. */
  rotationY: number;
  /** World position of the warm point light washing up the niche wall. */
  washLightPos: [number, number, number];
  /** Whether this niche gets a dedicated warm PointLight (budgeted for 60 FPS). */
  hasPointLight: boolean;
  washIntensity: number;
}

export interface AtriumArchitecture {
  basinFloor: THREE.Mesh;
  atriumWalls: THREE.Group;
  roofGroup: THREE.Group;
  angledPiers: THREE.Group[];
  skylightBaffles: THREE.Mesh[];
  nicheMounts: NicheMountInfo[];
  colliders: THREE.Object3D[];
  shadowCasters: THREE.Object3D[];
  dispose(): void;
}

export const FLOOR_TOP_Y = -0.18;
export const CEILING_SOFFIT_Y = 10.40;
export const PIER_Z_POSITIONS = [-8.5, -3.5, 1.5, 6.5] as const;
export const SIDE_NICHE_Z_POSITIONS = [-6.0, -1.0, 4.0] as const;

function makeBox(
  name: string,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/**
 * Builds one monumental angled brutalist concrete pier (extruded battered profile with chamfered bevels).
 * Local origin sits at the center of the pier's bottom footprint (min.y = 0).
 */
function createAngledPierGeometry(side: -1 | 1, height: number): THREE.ExtrudeGeometry {
  // Profile in XY where x=0 is against the outer wall and x moves inward toward the atrium center
  const dir = -side; // West (-1) extends in +X; East (+1) extends in -X
  const shape = new THREE.Shape();

  // Base footprint flares wide into the dark flooded floor, canting dramatically inward as it rises
  // Outer wall is at x = ±9.97; base inward edge reaches ±5.37 (4.60m deep); upper neck reaches ±4.52 (5.45m);
  // cantilevered capital haunch reaches ±3.52 (6.45m) directly framing the overhead skylight slot.
  const bevelSize = 0.05;
  const innerH = height - bevelSize * 2;
  const pts: Array<[number, number]> = [
    [0.0, 0.0],
    [4.55 * dir, 0.0],
    [4.55 * dir, 1.00],
    [4.25 * dir, 1.33],
    [5.33 * dir, 8.10],
    [6.36 * dir, 9.55],
    [6.36 * dir, innerH],
    [0.0, innerH],
  ];

  // Ensure consistent counter-clockwise winding regardless of left/right mirroring
  if (dir < 0) {
    pts.reverse();
  }

  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.18,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize,
    bevelSegments: 2,
  });

  // Align outer wall edge strictly to local x = 0, bottom to local y = 0, and center along Z
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    const shiftX = side < 0 ? -geo.boundingBox.min.x : -geo.boundingBox.max.x;
    const minY = geo.boundingBox.min.y;
    const centerZ = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5;
    geo.translate(shiftX, -minY, -centerZ);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

export function buildAtriumArchitecture(
  scene: THREE.Scene,
  materials: AtriumMaterials,
): AtriumArchitecture {
  const disposableGeos: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };

  // 1) Submerged Dark Stone Basin Floor (role: 'terrain')
  const floorThickness = 0.24;
  const basinGeo = trackGeo(new THREE.BoxGeometry(24.8, floorThickness, 30.0));
  const basinFloor = new THREE.Mesh(basinGeo, materials.darkStone);
  basinFloor.name = 'basin_floor';
  basinFloor.position.set(0, FLOOR_TOP_Y - floorThickness * 0.5, -0.2);
  basinFloor.receiveShadow = true;
  basinFloor.castShadow = false;
  setStagecraftMeta(basinFloor, { role: 'terrain', allowOverlap: true });
  scene.add(basinFloor);

  // 2) Monolithic Atrium Perimeter Walls with Monumental Recessed Niches
  const atriumWalls = new THREE.Group();
  atriumWalls.name = 'atrium_walls';
  const wallH = CEILING_SOFFIT_Y - FLOOR_TOP_Y; // 10.58m
  const wallMidY = wallH * 0.5;

  const addWallBox = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    yLocalBottom: number,
    z: number,
    mat: THREE.Material = materials.wallConcrete,
    castShadow = true,
  ) => {
    const m = makeBox(name, w, h, d, x, yLocalBottom + h * 0.5, z, mat, castShadow, true);
    disposableGeos.push(m.geometry);
    atriumWalls.add(m);
    return m;
  };

  // --- West & East Side Walls (each with 3 monumental 3.0m x 8.58m x 1.30m recessed niches) ---
  for (const side of [-1, 1] as const) {
    const label = side < 0 ? 'west' : 'east';
    // Continuous outer backing wall (x = ±11.30 to ±12.00)
    addWallBox(`${label}_outer_backing`, 0.70, wallH, 28.8, side * 11.65, 0, -0.2);

    // Protruding solid wall piers framing the 3 side niches (x = ±10.00 to ±11.30)
    const jambSegments: Array<[string, number, number]> = [
      ['seg_north', -12.6, -7.5],
      ['seg_mid_n', -4.5, -2.5],
      ['seg_mid_s', 0.5, 2.5],
      ['seg_south', 5.5, 12.6],
    ];
    for (const [segName, z0, z1] of jambSegments) {
      const len = z1 - z0;
      const cz = (z0 + z1) * 0.5;
      addWallBox(`${label}_${segName}`, 1.30, wallH, len, side * 10.65, 0, cz);
    }

    // Continuous heavy concrete spandrel header above the 3 side niches (y = 8.40 to 10.40)
    const spandrelBottom = 8.40 - FLOOR_TOP_Y;
    const spandrelH = CEILING_SOFFIT_Y - 8.40;
    addWallBox(`${label}_niche_spandrel`, 1.30, spandrelH, 25.2, side * 10.65, spandrelBottom, 0);

    // Subtle vertical concrete relief ribs inside each side niche back wall (merged into 1 draw call per side)
    const sideRibGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < SIDE_NICHE_Z_POSITIONS.length; i++) {
      const nz = SIDE_NICHE_Z_POSITIONS[i];
      for (const rz of [-0.75, 0, 0.75]) {
        const g = new THREE.BoxGeometry(0.14, 7.65, 0.18);
        g.translate(side * 11.23, 0.70 + 7.65 * 0.5, nz + rz);
        sideRibGeos.push(g);
      }
    }
    const mergedSideRibs = mergeGeometries(sideRibGeos, false);
    for (const g of sideRibGeos) g.dispose();
    if (mergedSideRibs) {
      disposableGeos.push(mergedSideRibs);
      const ribMesh = new THREE.Mesh(mergedSideRibs, materials.pierConcrete);
      ribMesh.name = `${label}_niche_ribs`;
      ribMesh.castShadow = false;
      ribMesh.receiveShadow = true;
      atriumWalls.add(ribMesh);
    }
  }

  // --- North Back Wall: Monumental Triple-Bay Recessed Apse ---
  // Continuous north outer backing wall (z = -14.60 to -14.00)
  addWallBox('north_outer_backing', 24.0, wallH, 0.60, 0, 0, -14.30);

  // Solid monolithic pilasters framing Central Apse (x in [-2.6, 2.6]) & Flanking Niches ([-7.6, -4.6], [4.6, 7.6])
  const northJambs: Array<[string, number, number]> = [
    ['north_jamb_far_w', -11.30, -7.60],
    ['north_jamb_mid_w', -4.60, -2.60],
    ['north_jamb_mid_e', 2.60, 4.60],
    ['north_jamb_far_e', 7.60, 11.30],
  ];
  for (const [jName, x0, x1] of northJambs) {
    addWallBox(jName, x1 - x0, wallH, 1.40, (x0 + x1) * 0.5, 0, -13.30);
  }

  // Spandrel headers over the 3 North niches
  const northFlankSpandrelBottom = 8.40 - FLOOR_TOP_Y;
  const northFlankSpandrelH = CEILING_SOFFIT_Y - 8.40;
  addWallBox('north_spandrel_w', 3.0, northFlankSpandrelH, 1.40, -6.10, northFlankSpandrelBottom, -13.30);
  addWallBox('north_spandrel_e', 3.0, northFlankSpandrelH, 1.40, 6.10, northFlankSpandrelBottom, -13.30);

  const northCenterSpandrelBottom = 9.15 - FLOOR_TOP_Y;
  const northCenterSpandrelH = CEILING_SOFFIT_Y - 9.15;
  addWallBox('north_spandrel_center', 5.2, northCenterSpandrelH, 1.40, 0, northCenterSpandrelBottom, -13.30);

  // Sculptural recessed vertical fluted concrete pilasters along the towering Central Apse back wall (merged into 1 draw call)
  const northRibGeos: THREE.BufferGeometry[] = [];
  for (const rx of [-1.8, -0.9, 0.0, 0.9, 1.8]) {
    const g = new THREE.BoxGeometry(0.22, 8.30, 0.18);
    g.translate(rx, 0.78 + 8.30 * 0.5, -13.91);
    northRibGeos.push(g);
  }
  const mergedNorthRibs = mergeGeometries(northRibGeos, false);
  for (const g of northRibGeos) g.dispose();
  if (mergedNorthRibs) {
    disposableGeos.push(mergedNorthRibs);
    const northRibMesh = new THREE.Mesh(mergedNorthRibs, materials.pierConcrete);
    northRibMesh.name = 'north_apse_ribs';
    northRibMesh.castShadow = false;
    northRibMesh.receiveShadow = true;
    atriumWalls.add(northRibMesh);
  }

  // --- South Entry Wall (behind initial camera so 360° orbit feels fully architectural) ---
  addWallBox('south_outer_backing', 24.0, wallH, 0.60, 0, 0, 13.90);
  addWallBox('south_wall_w', 8.90, wallH, 1.00, -6.85, 0, 13.10);
  addWallBox('south_wall_e', 8.90, wallH, 1.00, 6.85, 0, 13.10);
  const southPortalSpandrelBottom = 7.80 - FLOOR_TOP_Y;
  addWallBox(
    'south_portal_spandrel',
    4.80,
    CEILING_SOFFIT_Y - 7.80,
    1.00,
    0,
    southPortalSpandrelBottom,
    13.10,
  );
  // Subtle recessed bronze portal lintel accent on south alcove
  addWallBox('south_portal_trim', 4.76, 0.10, 0.16, 0, southPortalSpandrelBottom - 0.10, 12.68, materials.darkBronzeTrim, false);

  // Ground atriumWalls cleanly onto basinFloor (omit x/z to preserve exact authored wall coordinates)
  scene.add(atriumWalls);
  place(atriumWalls).on(basinFloor, { sink: 0.01, role: 'support' });

  // 3) Roof Deck & Monumental Overhead Skylight Slot (x in [-2.75, +2.75], z in [-11.8, +7.8])
  const roofGroup = new THREE.Group();
  roofGroup.name = 'atrium_roof';
  const deckH = 0.62;
  const cofferH = 0.52;

  const addRoofBox = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    yLocalBottom: number,
    z: number,
    mat: THREE.Material = materials.pierConcrete,
  ) => {
    const m = makeBox(name, w, h, d, x, yLocalBottom + h * 0.5, z, mat, true, true);
    disposableGeos.push(m.geometry);
    roofGroup.add(m);
    return m;
  };

  // Solid perimeter concrete roof decks surrounding the central 5.5m x 19.6m skylight opening
  addRoofBox('roof_deck_west', 9.25, deckH, 28.8, -7.375, 0, -0.2);
  addRoofBox('roof_deck_east', 9.25, deckH, 28.8, 7.375, 0, -0.2);
  addRoofBox('roof_deck_north', 5.50, deckH, 2.8, 0, 0, -13.2);
  addRoofBox('roof_deck_south', 5.50, deckH, 6.4, 0, 0, 11.0);

  // Crisp brutalist concrete skylight light-well curb walls rising above the roof deck
  const westCurb = addRoofBox('skylight_coffer_west', 0.60, cofferH, 20.8, -3.05, deckH, -2.0);
  const eastCurb = addRoofBox('skylight_coffer_east', 0.60, cofferH, 20.8, 3.05, deckH, -2.0);
  addRoofBox('skylight_coffer_north', 5.50, cofferH, 0.60, 0, deckH, -12.10);
  addRoofBox('skylight_coffer_south', 5.50, cofferH, 0.60, 0, deckH, 8.10);

  // Inner chamfered bronze skylight drip-edge trim around the soffit opening
  addRoofBox('skylight_trim_west', 0.08, 0.14, 19.6, -2.71, 0.02, -2.0, materials.darkBronzeTrim);
  addRoofBox('skylight_trim_east', 0.08, 0.14, 19.6, 2.71, 0.02, -2.0, materials.darkBronzeTrim);

  scene.add(roofGroup);
  place(roofGroup).on(atriumWalls, { sink: 0.005, role: 'support' });

  // 4) Overhead Skylight Concrete Baffle Louvers (spanned across slot via @stagecraft/layout span())
  const skylightBaffles: THREE.Mesh[] = [];
  const baffleZPositions = [-10.2, -7.6, -5.0, -2.4, 0.2, 2.8, 5.4];
  const anchorPairs: Array<{ w: THREE.Object3D; e: THREE.Object3D }> = [];

  for (let i = 0; i < baffleZPositions.length; i++) {
    const bz = baffleZPositions[i];
    // Invisible structural anchor points on the inner faces of the skylight curbs
    const westAnchor = new THREE.Object3D();
    westAnchor.name = `skylight_anchor_w_${i}`;
    westAnchor.position.set(-2.75, CEILING_SOFFIT_Y + 0.36, bz);
    scene.add(westAnchor);

    const eastAnchor = new THREE.Object3D();
    eastAnchor.name = `skylight_anchor_e_${i}`;
    eastAnchor.position.set(2.75, CEILING_SOFFIT_Y + 0.36, bz);
    scene.add(eastAnchor);
    anchorPairs.push({ w: westAnchor, e: eastAnchor });

    const baffleGeo = trackGeo(new THREE.BoxGeometry(1.0, 0.44, 0.16));
    const baffle = new THREE.Mesh(baffleGeo, materials.pierConcrete);
    baffle.name = `skylight_baffle_${i}`;
    baffle.castShadow = true;
    baffle.receiveShadow = true;
    scene.add(baffle);

    span(baffle).between(westAnchor, eastAnchor, {
      axis: 'x',
      pad: 0.04,
      scaleToFit: true,
      role: 'support',
    });
    // Subtle architectural louver pitch to guide cool overcast light downward
    baffle.rotation.x = THREE.MathUtils.degToRad(16);
    skylightBaffles.push(baffle);
  }

  // Keep reference to curbs so unused-local lint is happy and relation checks stay clear
  void westCurb;
  void eastCurb;

  // 5) Massive Angled Brutalist Concrete Piers (4 pairs = 8 piers grounded on basinFloor)
  const angledPiers: THREE.Group[] = [];
  const pierHeight = CEILING_SOFFIT_Y - FLOOR_TOP_Y - 0.03; // 10.55m -> 3cm architectural shadow joint below ceiling
  const westPierGeo = trackGeo(createAngledPierGeometry(-1, pierHeight));
  const eastPierGeo = trackGeo(createAngledPierGeometry(1, pierHeight));

  for (let i = 0; i < PIER_Z_POSITIONS.length; i++) {
    const pz = PIER_Z_POSITIONS[i];
    for (const side of [-1, 1] as const) {
      const label = side < 0 ? 'west' : 'east';
      const pierGroup = new THREE.Group();
      pierGroup.name = `angled_pier_${label}_${i}`;

      const pierMesh = new THREE.Mesh(
        side < 0 ? westPierGeo : eastPierGeo,
        materials.pierConcrete,
      );
      pierMesh.name = `angled_pier_mesh_${label}_${i}`;
      pierMesh.castShadow = true;
      pierMesh.receiveShadow = true;
      pierGroup.add(pierMesh);

      // Architectural bronze base waterline datum band + horizontal formwork reveal bands (merged into 1 draw call per pier)
      const trimParts: THREE.BufferGeometry[] = [];
      const dir = -side;
      // Flush inlaid waterline datum band on the vertical plinth face (cleanly inset inside bevel)
      const baseBand = new THREE.BoxGeometry(0.05, 0.11, 1.18);
      baseBand.translate(dir * 4.62, 0.88, 0);
      trimParts.push(baseBand);

      // Subtle architectural concrete formwork horizontal shadow-reveal strips along the battered pier shaft
      for (const [ry, xEdge] of [
        [3.2, 4.62],
        [5.6, 5.01],
        [7.8, 5.36],
      ] as const) {
        const seam = new THREE.BoxGeometry(2.6, 0.055, 1.24);
        seam.translate(dir * (xEdge - 1.32), ry, 0);
        trimParts.push(seam);
      }
      const mergedTrim = mergeGeometries(trimParts, false);
      for (const g of trimParts) g.dispose();
      if (mergedTrim) {
        disposableGeos.push(mergedTrim);
        const bandMesh = new THREE.Mesh(mergedTrim, materials.darkBronzeTrim);
        bandMesh.name = `angled_pier_reveals_${label}_${i}`;
        bandMesh.castShadow = false;
        bandMesh.receiveShadow = true;
        pierGroup.add(bandMesh);
      }

      // Position outer heel strictly at x = ±9.96 (4cm seismic shadow joint from ±10.00 walls -> zero overlap)
      pierGroup.position.set(side * 9.96, 0, pz);
      scene.add(pierGroup);
      place(pierGroup).on(basinFloor, {
        sink: 0.01,
        role: 'support',
      });
      angledPiers.push(pierGroup);
    }
  }

  // 6) Monumental Recessed Niche Stone Plinth Sills (grounded on basinFloor inside each niche)
  const nicheMounts: NicheMountInfo[] = [];

  const createNichePlinth = (
    id: string,
    w: number,
    h: number,
    d: number,
    x: number,
    z: number,
    lightX: number,
    lightZ: number,
    barLength: number,
    rotationY: number,
    washLightPos: [number, number, number],
    hasPointLight: boolean,
    washIntensity: number,
  ) => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const plinth = new THREE.Mesh(geo, materials.darkStone);
    plinth.name = `niche_plinth_${id}`;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    scene.add(plinth);
    place(plinth).on(basinFloor, { x, z, sink: 0.01, role: 'support' });

    nicheMounts.push({
      id,
      plinth,
      lightX,
      lightZ,
      barLength,
      rotationY,
      washLightPos,
      hasPointLight,
      washIntensity,
    });
  };

  // West & East side recessed niches (6 total; central + north-flank niches get dedicated warm PointLights)
  for (const side of [-1, 1] as const) {
    const label = side < 0 ? 'west' : 'east';
    for (let i = 0; i < SIDE_NICHE_Z_POSITIONS.length; i++) {
      const nz = SIDE_NICHE_Z_POSITIONS[i];
      createNichePlinth(
        `${label}_${i}`,
        1.14,
        0.52,
        2.84,
        side * 10.66,
        nz,
        side * 10.92,
        nz,
        2.30,
        Math.PI * 0.5,
        [side * 10.55, 1.45, nz],
        i !== 2, // 4 side niche point lights (indices 0 and 1 on West & East)
        7.5,
      );
    }
  }

  // North back wall triple-bay recessed apse niches (all 3 get warm uplight wash)
  createNichePlinth(
    'north_west',
    2.84,
    0.52,
    1.22,
    -6.10,
    -13.30,
    -6.10,
    -13.56,
    2.30,
    0,
    [-6.10, 1.55, -13.10],
    true,
    8.5,
  );
  createNichePlinth(
    'north_east',
    2.84,
    0.52,
    1.22,
    6.10,
    -13.30,
    6.10,
    -13.56,
    2.30,
    0,
    [6.10, 1.55, -13.10],
    true,
    8.5,
  );
  createNichePlinth(
    'north_center',
    5.02,
    0.58,
    1.22,
    0.0,
    -13.30,
    0.0,
    -13.56,
    4.20,
    0,
    [0.0, 1.65, -13.20],
    true,
    20.0,
  );

  // Subtle architectural stone threshold ledge inside South portal alcove
  const southThresholdGeo = trackGeo(new THREE.BoxGeometry(4.64, 0.44, 0.86));
  const southThreshold = new THREE.Mesh(southThresholdGeo, materials.darkStone);
  southThreshold.name = 'south_portal_threshold';
  southThreshold.castShadow = true;
  southThreshold.receiveShadow = true;
  scene.add(southThreshold);
  place(southThreshold).on(basinFloor, { x: 0, z: 13.10, sink: 0.01, role: 'support' });

  // Clean wallMidY unused warning avoidance
  void wallMidY;

  const colliders: THREE.Object3D[] = [atriumWalls, roofGroup, ...angledPiers];
  const shadowCasters: THREE.Object3D[] = [roofGroup, ...skylightBaffles, ...angledPiers];

  function dispose(): void {
    for (const g of disposableGeos) {
      g.dispose();
    }
    disposableGeos.length = 0;
    for (const pair of anchorPairs) {
      scene.remove(pair.w);
      scene.remove(pair.e);
    }
    scene.remove(basinFloor);
    scene.remove(atriumWalls);
    scene.remove(roofGroup);
    scene.remove(southThreshold);
    for (const b of skylightBaffles) scene.remove(b);
    for (const p of angledPiers) scene.remove(p);
    for (const n of nicheMounts) scene.remove(n.plinth);
  }

  return {
    basinFloor,
    atriumWalls,
    roofGroup,
    angledPiers,
    skylightBaffles,
    nicheMounts,
    colliders,
    shadowCasters,
    dispose,
  };
}
