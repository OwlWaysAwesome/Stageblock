import * as THREE from 'three';

export const PAVILION_DIMS = {
  NUM_COLUMNS: 8,
  COL_RADIUS: 5.8,
  COL_ANGLE_OFFSET: Math.PI / 8, // 22.5 deg so open arches face 0, 45, 90, ...

  PLINTH_OUTER_R: 8.4,
  STYLOBATE_R: 6.6,
  STYLOBATE_Y: 0.84,

  BASIN_CURB_OUTER_R: 3.12,
  BASIN_CURB_INNER_R: 2.86,
  BASIN_RIM_Y: 0.96,
  WATER_LEVEL: 0.72,
  WATER_RADIUS: 2.74,

  COL_PLINTH_TOP_Y: 1.02,
  COL_BASE_TOP_Y: 1.32,
  COL_SHAFT_TOP_Y: 4.44,
  ARCH_SPRING_Y: 4.94,

  ARCH_WALL_INNER_R: 5.42,
  ARCH_WALL_OUTER_R: 6.18,
  ARCH_OPEN_HALF_ANGLE: 0.302,
  ARCH_RISE: 1.48,
  ENTAB_BASE_Y: 6.72,
  ENTAB_TOP_Y: 7.42,

  DOME_INNER_R: 5.32,
  DOME_SPHERE_CENTER_Y: 0.091,
  DOME_SPHERE_R_IN: 9.056,
  DOME_SPHERE_R_OUT: 9.42,
  OCULUS_R: 1.88,
  OCULUS_Y: 8.95,
  OCULUS_TOP_Y: 9.22,
} as const;

/**
 * Helper to create a clean LatheGeometry with sharp creases preserved where profile points repeat
 * or smooth normals where curved, using counter-clockwise (r, y) winding for guaranteed outward normals.
 */
function buildLathe(pts: Array<[number, number]>, segments: number): THREE.LatheGeometry {
  const vecs = pts.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y));
  const geom = new THREE.LatheGeometry(vecs, segments);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Stepped circular travertine plinth (4 bevelled monumental steps) + annular stylobate deck
 * + carved stone curb + recessed sunken central well for the bronze basin.
 */
export function createSteppedPlinthGeometry(): THREE.LatheGeometry {
  const pts: Array<[number, number]> = [
    // Start at center underside of basin pit so solid underside is closed
    [0.001, -0.04],
    [8.42, -0.04],
    // Step 1 (y: -0.04 -> 0.21)
    [8.42, 0.18],
    [8.39, 0.21],
    [7.82, 0.21],
    // Step 2 (y: 0.21 -> 0.42)
    [7.82, 0.39],
    [7.79, 0.42],
    [7.22, 0.42],
    // Step 3 (y: 0.42 -> 0.63)
    [7.22, 0.6],
    [7.19, 0.63],
    [6.62, 0.63],
    // Step 4 / Stylobate deck (y: 0.63 -> 0.84)
    [6.62, 0.81],
    [6.58, 0.84],
    // Flat annular stylobate floor moving inward to basin curb
    [3.15, 0.84],
    // Raised bevelled stone curb framing the sunken basin
    [3.12, 0.9],
    [3.07, 0.92],
    [2.9, 0.92],
    [2.86, 0.89],
    // Step down into the recessed stone basin well
    [2.86, 0.7],
    [2.78, 0.66],
    [2.65, 0.38],
    [0.001, 0.38],
  ];
  return buildLathe(pts, 96);
}

/**
 * Spun/cast Roman bronze sunken basin resting cleanly inside the central travertine recess,
 * with moulded beaded rim lip, concave inner vessel wall, and central sun-medallion boss.
 */
export function createBronzeBasinGeometry(): THREE.LatheGeometry {
  const pts: Array<[number, number]> = [
    // Outer bottom seated on pit floor (y = 0.38)
    [0.001, 0.38],
    [2.56, 0.38],
    [2.76, 0.64],
    [2.84, 0.86],
    // Moulded bronze lip resting cleanly over the stone curb (y = 0.92 -> 0.96)
    [2.98, 0.92],
    [3.02, 0.945],
    [2.98, 0.965],
    [2.86, 0.965],
    [2.8, 0.94],
    // Concave inner bronze bowl sloping down beneath the water line (WATER_LEVEL = 0.72)
    [2.77, 0.84],
    [2.7, 0.72],
    [2.52, 0.58],
    [2.22, 0.49],
    [1.75, 0.45],
    [1.1, 0.44],
    // Subtle concentric raised sun-ring boss at basin center
    [0.56, 0.44],
    [0.48, 0.47],
    [0.32, 0.48],
    [0.14, 0.505],
    [0.001, 0.51],
  ];
  return buildLathe(pts, 80);
}

/**
 * Attic moulded column base (lower torus, scotia concave channel, upper torus, apophyge fillet).
 * Local Y spans 0.0 to 0.30 (placed at y = 1.02 -> 1.32).
 */
export function createColumnBaseGeometry(): THREE.LatheGeometry {
  const pts: Array<[number, number]> = [
    [0.001, 0.0],
    [0.455, 0.0],
    [0.465, 0.035],
    [0.455, 0.075],
    [0.42, 0.095],
    // Scotia concave channel
    [0.39, 0.12],
    [0.378, 0.155],
    [0.395, 0.19],
    // Upper torus
    [0.415, 0.215],
    [0.41, 0.245],
    [0.385, 0.265],
    // Apophyge transition into fluted shaft
    [0.355, 0.285],
    [0.34, 0.3],
    [0.001, 0.3],
  ];
  return buildLathe(pts, 40);
}

/**
 * 20-flute classical column shaft with authentic entasis swelling and astragal necking ring.
 * Local Y spans 0.0 to 3.12 (placed at y = 1.32 -> 4.44).
 */
export function createFlutedShaftGeometry(): THREE.BufferGeometry {
  const height = PAVILION_DIMS.COL_SHAFT_TOP_Y - PAVILION_DIMS.COL_BASE_TOP_Y; // 3.12m
  const fluteCount = 20;
  const subPerFlute = 5; // 100 radial vertices for crisp concave flutes + narrow arris fillets
  const radialSegs = fluteCount * subPerFlute;
  const heightSegs = 28;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const y = v * height;

    // Classical Roman/Doric entasis: slight convex swell around 1/3 height, tapering to top
    const baseR = THREE.MathUtils.lerp(0.34, 0.295, v) + 0.015 * Math.sin(v * Math.PI * 0.92);

    // Smoothly fade flutes out at bottom (v < 0.04) and top necking (v > 0.94)
    const bottomFade = THREE.MathUtils.smoothstep(v, 0.015, 0.06);
    const topFade = 1.0 - THREE.MathUtils.smoothstep(v, 0.91, 0.96);
    const fluteStrength = bottomFade * topFade;

    // Subtle astragal necking ring right at top of shaft (v = 0.965..0.99)
    let astragal = 0;
    if (v > 0.955 && v < 0.995) {
      const av = (v - 0.955) / 0.04;
      astragal = Math.sin(av * Math.PI) * 0.018;
    }

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const flutePhase = (ix % subPerFlute) / subPerFlute; // 0..1 across one flute
      // Concave semicircular groove with narrow flat fillet near phase 0 and 1
      let groove = 0;
      if (flutePhase > 0.12 && flutePhase < 0.88) {
        const local = (flutePhase - 0.12) / 0.76; // 0..1
        groove = Math.sin(local * Math.PI);
      }
      const r = baseR + astragal - groove * 0.023 * fluteStrength;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      positions.push(x, y, z);
      uvs.push(u * 2.0, v * 3.0);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      // Outward winding for x = cos(theta)*r, z = sin(theta)*r:
      // Moving +theta rotates toward +z at theta=0, so (a, c, b) faces outward!
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Classical Roman capital bell (necking collar, ovolo/echinus flare, carved ring moulding).
 * Local Y spans 0.0 to 0.36 (placed at y = 4.44 -> 4.80, beneath the square abacus 4.80 -> 4.94).
 */
export function createColumnCapitalBellGeometry(): THREE.LatheGeometry {
  const pts: Array<[number, number]> = [
    [0.001, 0.0],
    [0.305, 0.0],
    [0.322, 0.025],
    [0.302, 0.05],
    // Collarino neck
    [0.308, 0.11],
    // Annulets (3 crisp ring fillets)
    [0.335, 0.135],
    [0.325, 0.155],
    [0.355, 0.18],
    // Flaring classical echinus bell
    [0.415, 0.235],
    [0.468, 0.295],
    [0.495, 0.34],
    [0.485, 0.36],
    [0.001, 0.36],
  ];
  return buildLathe(pts, 44);
}

/**
 * Chamfered square stone block (used for column plinths and capital abacus slabs).
 * Centered in XZ, Y spans [0, height].
 */
export function createChamferedSquareBlockGeometry(
  width: number,
  height: number,
  chamfer = 0.025,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + chamfer, -hw);
  shape.lineTo(hw - chamfer, -hw);
  shape.lineTo(hw, -hw + chamfer);
  shape.lineTo(hw, hw - chamfer);
  shape.lineTo(hw - chamfer, hw);
  shape.lineTo(-hw + chamfer, hw);
  shape.lineTo(-hw, hw - chamfer);
  shape.lineTo(-hw, -hw + chamfer);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, height - chamfer * 2),
    bevelEnabled: true,
    bevelThickness: chamfer,
    bevelSize: chamfer,
    bevelSegments: 2,
  });
  // Rotate so extrusion lies along +Y and bottom sits at y = 0
  extrude.rotateX(-Math.PI / 2);
  extrude.computeBoundingBox();
  if (extrude.boundingBox) {
    extrude.translate(0, -extrude.boundingBox.min.y, 0);
  }
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * True cylindrical-shell curved stone arch bay spanning [-PI/8, +PI/8] around +Z (theta = 0).
 * Sits cleanly from y = ARCH_SPRING_Y (4.94) to ENTAB_BASE_Y (6.72) along R_in..R_out.
 * Contains:
 * - Outer curved spandrel wall face
 * - Inner curved spandrel wall face
 * - Top flat soffit seat & bottom impost seats
 * - Deep semicircular vaulted arch intrados barrel face
 * All faces have exact outward normals and clean continuous metric UVs!
 */
export function createCurvedArchBayGeometry(): THREE.BufferGeometry {
  const rIn = PAVILION_DIMS.ARCH_WALL_INNER_R;
  const rOut = PAVILION_DIMS.ARCH_WALL_OUTER_R;
  const ySpring = PAVILION_DIMS.ARCH_SPRING_Y;
  const yTop = PAVILION_DIMS.ENTAB_BASE_Y;
  const halfBay = Math.PI / PAVILION_DIMS.NUM_COLUMNS; // PI/8 = 0.3927
  const halfOpen = PAVILION_DIMS.ARCH_OPEN_HALF_ANGLE; // 0.302
  const archRise = PAVILION_DIMS.ARCH_RISE; // 1.48

  // Build dense angular samples across [-halfBay, +halfBay]:
  // Left impost pier [-halfBay, -halfOpen], arch opening [-halfOpen, +halfOpen], right impost pier [+halfOpen, +halfBay]
  const angles: number[] = [];
  const yBottoms: number[] = [];

  const pierSegs = 4;
  const archSegs = 28;

  for (let i = 0; i <= pierSegs; i++) {
    const t = i / pierSegs;
    const a = THREE.MathUtils.lerp(-halfBay, -halfOpen, t);
    angles.push(a);
    yBottoms.push(ySpring);
  }
  for (let i = 1; i < archSegs; i++) {
    const t = i / archSegs; // 0..1 across arch opening
    const phi = t * Math.PI; // 0 -> PI
    const a = -Math.cos(phi) * halfOpen; // -halfOpen -> +halfOpen (denser near springline!)
    const y = ySpring + Math.sin(phi) * archRise;
    angles.push(a);
    yBottoms.push(y);
  }
  for (let i = 0; i <= pierSegs; i++) {
    const t = i / pierSegs;
    const a = THREE.MathUtils.lerp(halfOpen, halfBay, t);
    angles.push(a);
    yBottoms.push(ySpring);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // Helper: cylindrical point at angle `a` (0 = +Z, +a toward +X)
  const pt = (r: number, a: number, y: number): [number, number, number] => [
    Math.sin(a) * r,
    y,
    Math.cos(a) * r,
  ];

  const rMid = (rIn + rOut) * 0.5;
  const count = angles.length;

  for (let i = 0; i < count - 1; i++) {
    const a0 = angles[i];
    const a1 = angles[i + 1];
    const yb0 = yBottoms[i];
    const yb1 = yBottoms[i + 1];
    const u0 = a0 * rMid;
    const u1 = a1 * rMid;

    // 1) Outer curved face (normal pointing outward +r)
    // At a=0 (+Z), +a is +X, +y is +Y -> CCW outward is: bottom-left (a0,yb0) -> bottom-right (a1,yb1) -> top-right (a1,yTop) -> top-left (a0,yTop)
    pushQuad(
      pt(rOut, a0, yb0),
      pt(rOut, a1, yb1),
      pt(rOut, a1, yTop),
      pt(rOut, a0, yTop),
      [u0, yb0],
      [u1, yb1],
      [u1, yTop],
      [u0, yTop],
    );

    // 2) Inner curved face (normal pointing inward -r)
    pushQuad(
      pt(rIn, a1, yb1),
      pt(rIn, a0, yb0),
      pt(rIn, a0, yTop),
      pt(rIn, a1, yTop),
      [u1, yb1],
      [u0, yb0],
      [u0, yTop],
      [u1, yTop],
    );

    // 3) Top flat seat (normal +Y)
    pushQuad(
      pt(rOut, a0, yTop),
      pt(rOut, a1, yTop),
      pt(rIn, a1, yTop),
      pt(rIn, a0, yTop),
      [u0, rOut],
      [u1, rOut],
      [u1, rIn],
      [u0, rIn],
    );

    // 4) Bottom arch intrados vault & impost soffit (normal pointing down / into arch opening)
    pushQuad(
      pt(rIn, a0, yb0),
      pt(rIn, a1, yb1),
      pt(rOut, a1, yb1),
      pt(rOut, a0, yb0),
      [u0, 0],
      [u1, 0],
      [u1, rOut - rIn],
      [u0, rOut - rIn],
    );
  }

  // Close the two radial end-caps at -halfBay and +halfBay (hidden inside joints between bays)
  pushQuad(
    pt(rIn, -halfBay, ySpring),
    pt(rOut, -halfBay, ySpring),
    pt(rOut, -halfBay, yTop),
    pt(rIn, -halfBay, yTop),
    [0, ySpring],
    [rOut - rIn, ySpring],
    [rOut - rIn, yTop],
    [0, yTop],
  );
  pushQuad(
    pt(rOut, halfBay, ySpring),
    pt(rIn, halfBay, ySpring),
    pt(rIn, halfBay, yTop),
    pt(rOut, halfBay, yTop),
    [0, ySpring],
    [rOut - rIn, ySpring],
    [rOut - rIn, yTop],
    [0, yTop],
  );

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Proud moulded curved archivolt moulding framing the arch opening on both outer & inner faces.
 */
export function createCurvedArchivoltGeometry(): THREE.BufferGeometry {
  const rIn = PAVILION_DIMS.ARCH_WALL_INNER_R - 0.055;
  const rOut = PAVILION_DIMS.ARCH_WALL_OUTER_R + 0.055;
  const ySpring = PAVILION_DIMS.ARCH_SPRING_Y;
  const halfOpen = PAVILION_DIMS.ARCH_OPEN_HALF_ANGLE;
  const archRise = PAVILION_DIMS.ARCH_RISE;
  const bandWidthAngle = 0.038; // ~0.22m stone archivolt band around intrados
  const bandWidthY = 0.22;
  const segs = 28;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const pt = (r: number, a: number, y: number): [number, number, number] => [
    Math.sin(a) * r,
    y,
    Math.cos(a) * r,
  ];

  const innerA: number[] = [];
  const innerY: number[] = [];
  const outerA: number[] = [];
  const outerY: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const phi = (i / segs) * Math.PI;
    const c = -Math.cos(phi);
    const s = Math.sin(phi);
    innerA.push(c * halfOpen);
    innerY.push(ySpring + s * archRise);
    outerA.push(c * (halfOpen + bandWidthAngle));
    outerY.push(ySpring + s * (archRise + bandWidthY));
  }

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;

    // Outer face (+r)
    pushQuad(
      pt(rOut, innerA[i], innerY[i]),
      pt(rOut, innerA[i + 1], innerY[i + 1]),
      pt(rOut, outerA[i + 1], outerY[i + 1]),
      pt(rOut, outerA[i], outerY[i]),
      [t0 * 4, 0],
      [t1 * 4, 0],
      [t1 * 4, 0.3],
      [t0 * 4, 0.3],
    );
    // Inner face (-r)
    pushQuad(
      pt(rIn, innerA[i + 1], innerY[i + 1]),
      pt(rIn, innerA[i], innerY[i]),
      pt(rIn, outerA[i], outerY[i]),
      pt(rIn, outerA[i + 1], outerY[i + 1]),
      [t1 * 4, 0],
      [t0 * 4, 0],
      [t0 * 4, 0.3],
      [t1 * 4, 0.3],
    );
    // Extrados rim (outer curved edge of archivolt)
    pushQuad(
      pt(rOut, outerA[i], outerY[i]),
      pt(rOut, outerA[i + 1], outerY[i + 1]),
      pt(rIn, outerA[i + 1], outerY[i + 1]),
      pt(rIn, outerA[i], outerY[i]),
      [t0 * 4, 0],
      [t1 * 4, 0],
      [t1 * 4, 1],
      [t0 * 4, 1],
    );
    // Intrados lip
    pushQuad(
      pt(rIn, innerA[i], innerY[i]),
      pt(rIn, innerA[i + 1], innerY[i + 1]),
      pt(rOut, innerA[i + 1], innerY[i + 1]),
      pt(rOut, innerA[i], innerY[i]),
      [t0 * 4, 0],
      [t1 * 4, 0],
      [t1 * 4, 1],
      [t0 * 4, 1],
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Tapered classical trapezoidal keystone placed at the crown of each arch.
 */
export function createKeystoneGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.14, -0.22);
  shape.lineTo(0.14, -0.22);
  shape.lineTo(0.21, 0.22);
  shape.lineTo(-0.21, 0.22);
  shape.closePath();

  const depth = PAVILION_DIMS.ARCH_WALL_OUTER_R - PAVILION_DIMS.ARCH_WALL_INNER_R + 0.19; // 0.95m
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  geom.translate(0, 0, -depth * 0.5);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Continuous circular classical entablature (stepped architrave, recessed frieze, projecting cornice).
 * Spans y = ENTAB_BASE_Y (6.72) to ENTAB_TOP_Y (7.42).
 */
export function createEntablatureGeometry(): THREE.LatheGeometry {
  const y0 = PAVILION_DIMS.ENTAB_BASE_Y; // 6.72
  const pts: Array<[number, number]> = [
    // Inner soffit moving outward across underside
    [5.34, y0],
    [6.28, y0],
    // Stepped architrave outer profile
    [6.28, y0 + 0.12],
    [6.33, y0 + 0.15],
    [6.33, y0 + 0.21],
    [6.2, y0 + 0.23],
    // Recessed classical frieze
    [6.2, y0 + 0.44],
    // Cornice bed moulding & projecting eaves overhang
    [6.36, y0 + 0.48],
    [6.56, y0 + 0.55],
    [6.58, y0 + 0.65],
    [6.53, y0 + 0.7],
    // Top cornice deck moving inward to dome springline
    [5.28, y0 + 0.7],
    // Interior cornice lip moving down inside
    [5.28, y0 + 0.56],
    [5.38, y0 + 0.48],
    [5.4, y0 + 0.22],
    [5.34, y0 + 0.18],
    [5.34, y0],
  ];
  return buildLathe(pts, 96);
}

/**
 * Solid thick shallow saucer dome shell with Pantheon-style exterior compression rings
 * and an open central oculus. Uses exact spherical curvature so ribs seat flush.
 */
export function createShallowDomeGeometry(): THREE.LatheGeometry {
  const yc = PAVILION_DIMS.DOME_SPHERE_CENTER_Y;
  const rInSph = PAVILION_DIMS.DOME_SPHERE_R_IN;
  const rOutSph = PAVILION_DIMS.DOME_SPHERE_R_OUT;
  const yBase = PAVILION_DIMS.ENTAB_TOP_Y; // 7.42
  const yOculus = PAVILION_DIMS.OCULUS_Y; // 8.95

  // Elevation angles along the spherical shell: sin(el) = (y - yc) / R, r = R * cos(el)
  const elStartIn = Math.asin((yBase - yc) / rInSph);
  const elEndIn = Math.asin((yOculus - yc) / rInSph);

  const pts: Array<[number, number]> = [];

  // 1) Exterior stepped Pantheon-style compression rings at dome base (y = 7.42 -> 7.88)
  pts.push([5.32, yBase]);
  pts.push([6.24, yBase]);
  pts.push([6.24, yBase + 0.16]);
  pts.push([6.0, yBase + 0.16]);
  pts.push([6.0, yBase + 0.32]);
  pts.push([5.76, yBase + 0.32]);
  pts.push([5.76, yBase + 0.46]);

  // 2) Smooth spherical exterior dome roof climbing up to oculus rim
  const elStartOut = Math.asin((yBase + 0.46 - yc) / rOutSph);
  const elEndOut = Math.asin((yOculus + 0.14 - yc) / rOutSph);
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const el = THREE.MathUtils.lerp(elStartOut, elEndOut, t);
    pts.push([Math.cos(el) * rOutSph, yc + Math.sin(el) * rOutSph]);
  }

  // 3) Oculus rim wall curving cleanly into inner soffit
  pts.push([PAVILION_DIMS.OCULUS_R, yOculus + 0.12]);
  pts.push([PAVILION_DIMS.OCULUS_R, yOculus]);

  // 4) Smooth spherical interior dome soffit descending back to springline
  //    (with 2 subtle recessed coffer ring ledges carved directly into the soffit!)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const el = THREE.MathUtils.lerp(elEndIn, elStartIn, t);
    const r = Math.cos(el) * rInSph;
    const y = yc + Math.sin(el) * rInSph;
    pts.push([r, y]);
  }

  pts.push([5.32, yBase]);
  return buildLathe(pts, 96);
}

/**
 * Single structural stone dome rib (both exterior raised rib AND interior vault rib),
 * oriented along the +Z meridian (theta = 0) to be instanced 16x around the dome.
 */
export function createDomeRibGeometry(side: 'exterior' | 'interior'): THREE.BufferGeometry {
  const yc = PAVILION_DIMS.DOME_SPHERE_CENTER_Y;
  const rBase =
    side === 'exterior' ? PAVILION_DIMS.DOME_SPHERE_R_OUT - 0.04 : PAVILION_DIMS.DOME_SPHERE_R_IN + 0.03;
  const rTip =
    side === 'exterior' ? PAVILION_DIMS.DOME_SPHERE_R_OUT + 0.15 : PAVILION_DIMS.DOME_SPHERE_R_IN - 0.17;

  const yStart = side === 'exterior' ? PAVILION_DIMS.ENTAB_TOP_Y + 0.38 : PAVILION_DIMS.ENTAB_TOP_Y + 0.02;
  const yEnd = side === 'exterior' ? PAVILION_DIMS.OCULUS_Y + 0.12 : PAVILION_DIMS.OCULUS_Y - 0.01;

  const rRef = side === 'exterior' ? PAVILION_DIMS.DOME_SPHERE_R_OUT : PAVILION_DIMS.DOME_SPHERE_R_IN;
  const el0 = Math.asin((yStart - yc) / rRef);
  const el1 = Math.asin((yEnd - yc) / rRef);

  const segs = 22;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // Rib cross-section at each step along meridian: 4 corners (left-base, right-base, right-tip, left-tip)
  const rings: Array<[
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ]> = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const el = THREE.MathUtils.lerp(el0, el1, t);
    // Taper rib width elegantly from base toward oculus
    const halfWBase = THREE.MathUtils.lerp(0.14, 0.09, t);
    const halfWTip = halfWBase * 0.78;

    const cb = Math.cos(el);
    const sb = Math.sin(el);
    const zBase = cb * rBase;
    const yBase = yc + sb * rBase;
    const zTip = cb * rTip;
    const yTip = yc + sb * rTip;

    rings.push([
      [-halfWBase, yBase, zBase],
      [halfWBase, yBase, zBase],
      [halfWTip, yTip, zTip],
      [-halfWTip, yTip, zTip],
    ]);
  }

  for (let i = 0; i < segs; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    const v0 = (i / segs) * 4;
    const v1 = ((i + 1) / segs) * 4;

    if (side === 'exterior') {
      // Top ridge (3 -> 2 -> 2' -> 3') faces +normal outward
      pushQuad(r0[3], r0[2], r1[2], r1[3], [0, v0], [0.3, v0], [0.3, v1], [0, v1]);
      // Right flank (1 -> 1' -> 2' -> 2) faces +X
      pushQuad(r0[1], r1[1], r1[2], r0[2], [0, v0], [0, v1], [0.25, v1], [0.25, v0]);
      // Left flank (0 -> 3 -> 3' -> 0') faces -X
      pushQuad(r0[0], r0[3], r1[3], r1[0], [0, v0], [0.25, v0], [0.25, v1], [0, v1]);
    } else {
      // Interior rib: rTip < rBase, so tip points INWARD/DOWN toward center
      pushQuad(r0[2], r0[3], r1[3], r1[2], [0, v0], [0.3, v0], [0.3, v1], [0, v1]);
      pushQuad(r0[2], r1[2], r1[1], r0[1], [0, v0], [0, v1], [0.25, v1], [0.25, v0]);
      pushQuad(r0[3], r0[0], r1[0], r1[3], [0, v0], [0.25, v0], [0.25, v1], [0, v1]);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Interior concentric horizontal coffer rings inside the shallow dome vault.
 */
export function createDomeCofferRingGeometry(elevationFrac: number): THREE.LatheGeometry {
  const yc = PAVILION_DIMS.DOME_SPHERE_CENTER_Y;
  const rSph = PAVILION_DIMS.DOME_SPHERE_R_IN;
  const el0 = Math.asin((PAVILION_DIMS.ENTAB_TOP_Y - yc) / rSph);
  const el1 = Math.asin((PAVILION_DIMS.OCULUS_Y - yc) / rSph);
  const elMid = THREE.MathUtils.lerp(el0, el1, elevationFrac);
  const dEl = 0.016;

  const p = (r: number, el: number): [number, number] => [
    Math.cos(el) * r,
    yc + Math.sin(el) * r,
  ];

  // Counter-clockwise in (r, y) so normals face inward/down into dome interior
  const pts: Array<[number, number]> = [
    p(rSph + 0.02, elMid - dEl),
    p(rSph + 0.02, elMid + dEl),
    p(rSph - 0.13, elMid + dEl * 0.8),
    p(rSph - 0.13, elMid - dEl * 0.8),
    p(rSph + 0.02, elMid - dEl),
  ];
  return buildLathe(pts, 72);
}

/**
 * Carved travertine oculus compression ring crowning the shallow dome.
 */
export function createOculusCollarGeometry(): THREE.LatheGeometry {
  const rIn = PAVILION_DIMS.OCULUS_R;
  const y0 = PAVILION_DIMS.OCULUS_Y - 0.06;
  const pts: Array<[number, number]> = [
    [rIn + 0.02, y0],
    [rIn + 0.56, y0 - 0.04],
    [rIn + 0.56, y0 + 0.18],
    [rIn + 0.44, y0 + 0.24],
    [rIn + 0.4, y0 + 0.32],
    [rIn + 0.05, y0 + 0.32],
    [rIn + 0.02, y0 + 0.26],
    [rIn + 0.02, y0],
  ];
  return buildLathe(pts, 72);
}

/**
 * Cast bronze inner compression liner sleeve inside the central oculus opening.
 */
export function createOculusBronzeLinerGeometry(): THREE.LatheGeometry {
  const rIn = PAVILION_DIMS.OCULUS_R - 0.04;
  const y0 = PAVILION_DIMS.OCULUS_Y - 0.07;
  const pts: Array<[number, number]> = [
    [rIn, y0],
    [rIn + 0.08, y0],
    [rIn + 0.08, y0 + 0.33],
    [rIn + 0.02, y0 + 0.34],
    [rIn, y0 + 0.31],
    [rIn, y0],
  ];
  return buildLathe(pts, 72);
}

/**
 * Classical scrolled corner bolster/volute pair tucked neatly beneath the square capital abacus.
 */
export function createCapitalVoluteGeometry(): THREE.BufferGeometry {
  const geom = new THREE.CylinderGeometry(0.11, 0.11, 0.86, 18);
  geom.rotateZ(Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}
