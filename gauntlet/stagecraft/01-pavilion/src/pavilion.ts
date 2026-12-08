import * as THREE from 'three';
import type { PavilionMaterials } from './materials';

export interface PavilionBuildResult {
  heroRoot: THREE.Group;
  colliderGroup: THREE.Group;
  oculusCenter: THREE.Vector3;
  oculusRadius: number;
  waterLevel: number;
  basinWaterRadius: number;
  dispose(): void;
}

const COLUMN_COUNT = 8;
const COLUMN_RADIUS = 5.35;
const STYLOBATE_Y = 0.78;
const COLUMN_TOP_Y = 4.38;
const ARCH_TOP_Y = 5.78;
const ENTABLATURE_TOP_Y = 6.24;
const OCULUS_Y = 7.32;
const OCULUS_RADIUS = 1.95;
const WATER_LEVEL = 0.64;
const BASIN_WATER_RADIUS = 2.38;

/**
 * Helper to push a quad (a, b, c, d) with flat/crisp face normal into non-indexed arrays.
 */
function pushQuad(
  positions: number[],
  normals: number[],
  uvs: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  uvA: [number, number],
  uvB: [number, number],
  uvC: [number, number],
  uvD: [number, number],
): void {
  const ab = new THREE.Vector3().subVectors(b, a);
  const ad = new THREE.Vector3().subVectors(d, a);
  const n = new THREE.Vector3().crossVectors(ab, ad).normalize();

  const verts = [a, b, c, a, c, d];
  const coords = [uvA, uvB, uvC, uvA, uvC, uvD];
  for (let i = 0; i < 6; i++) {
    positions.push(verts[i].x, verts[i].y, verts[i].z);
    normals.push(n.x, n.y, n.z);
    uvs.push(coords[i][0], coords[i][1]);
  }
}

function createSteppedPlinthGeometry(): THREE.BufferGeometry {
  // Continuous closed Lathe profile: outer steps rising -> stylobate deck ->
  // raised basin curb lip -> recessed circular well for the sunken bronze basin.
  // Ordered bottom-outer -> up -> inward -> down well -> center so normals face outward/upward.
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.04),
    new THREE.Vector2(7.88, -0.04),
    // Step 1 (0.00 -> 0.26) with crisp bullnose overhang
    new THREE.Vector2(7.88, 0.22),
    new THREE.Vector2(7.91, 0.24),
    new THREE.Vector2(7.88, 0.26),
    new THREE.Vector2(7.24, 0.26),
    // Step 2 (0.26 -> 0.52)
    new THREE.Vector2(7.24, 0.48),
    new THREE.Vector2(7.27, 0.50),
    new THREE.Vector2(7.24, 0.52),
    new THREE.Vector2(6.60, 0.52),
    // Step 3 (0.52 -> 0.78 stylobate deck)
    new THREE.Vector2(6.60, 0.74),
    new THREE.Vector2(6.63, 0.76),
    new THREE.Vector2(6.60, STYLOBATE_Y),
    // Main flat stylobate terrace inward to basin surround curb
    new THREE.Vector2(2.86, STYLOBATE_Y),
    // Subtle carved travertine collar around sunken basin
    new THREE.Vector2(2.82, STYLOBATE_Y + 0.04),
    new THREE.Vector2(2.58, STYLOBATE_Y + 0.04),
    new THREE.Vector2(2.54, STYLOBATE_Y),
    // Recessed circular stone cavity cradling the bronze basin
    new THREE.Vector2(2.52, 0.30),
    new THREE.Vector2(0.0, 0.30),
  ];

  const geom = new THREE.LatheGeometry(pts, 72);
  geom.computeVertexNormals();
  return geom;
}

function createSunkenBronzeBasinGeometry(): THREE.BufferGeometry {
  // Sculpted hammered-bronze basin seated snugly inside the recessed travertine well:
  // bold rolled classical rim collar -> stepped concave bronze interior -> raised central rosette omphalos
  // emerging just through the shimmering water surface to catch the oculus light shaft.
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(2.50, 0.32),
    // Outer wall tucked inside travertine well up to bold beaded rim collar
    new THREE.Vector2(2.51, STYLOBATE_Y + 0.03),
    new THREE.Vector2(2.78, STYLOBATE_Y + 0.05),
    new THREE.Vector2(2.80, STYLOBATE_Y + 0.10),
    new THREE.Vector2(2.72, STYLOBATE_Y + 0.145),
    new THREE.Vector2(2.54, STYLOBATE_Y + 0.145),
    new THREE.Vector2(2.45, STYLOBATE_Y + 0.09),
    // Inner stepped bronze basin wall descending below water level (0.64m)
    new THREE.Vector2(2.40, 0.73),
    new THREE.Vector2(2.36, 0.67),
    new THREE.Vector2(2.24, 0.56),
    new THREE.Vector2(1.98, 0.44),
    new THREE.Vector2(1.62, 0.36),
    new THREE.Vector2(0.92, 0.35),
    // Sculpted central bronze rosette / omphalos dais kissing through the water surface (y = 0.68m)
    new THREE.Vector2(0.80, 0.44),
    new THREE.Vector2(0.70, 0.52),
    new THREE.Vector2(0.56, 0.58),
    new THREE.Vector2(0.42, 0.645),
    new THREE.Vector2(0.28, 0.675),
    new THREE.Vector2(0.14, 0.695),
    new THREE.Vector2(0.0, 0.70),
  ];

  const geom = new THREE.LatheGeometry(pts, 72);
  geom.computeVertexNormals();
  return geom;
}

function createAtticBaseGeometry(): THREE.BufferGeometry {
  // Attic classical column base: lower torus -> concave scotia -> upper torus -> apophyge fillet
  // Local Y runs 0.00 -> 0.28m (seated on square plinth at y = 0.92m -> shaft base at 1.20m)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.395, 0.0),
    new THREE.Vector2(0.415, 0.03),
    new THREE.Vector2(0.415, 0.065),
    new THREE.Vector2(0.385, 0.095),
    new THREE.Vector2(0.355, 0.105),
    // Concave scotia
    new THREE.Vector2(0.328, 0.135),
    new THREE.Vector2(0.326, 0.165),
    new THREE.Vector2(0.352, 0.188),
    // Upper torus
    new THREE.Vector2(0.368, 0.208),
    new THREE.Vector2(0.362, 0.232),
    new THREE.Vector2(0.332, 0.252),
    // Apophyge fillet into shaft
    new THREE.Vector2(0.305, 0.264),
    new THREE.Vector2(0.292, 0.28),
    new THREE.Vector2(0.0, 0.28),
  ];
  const geom = new THREE.LatheGeometry(pts, 40);
  geom.computeVertexNormals();
  return geom;
}

function createFlutedShaftGeometry(height: number): THREE.BufferGeometry {
  // Authentic 20-flute classical column shaft with entasis & tapered flute ends
  const flutes = 20;
  const subPerFlute = 6;
  const radialSegs = flutes * subPerFlute;
  const heightSegs = 22;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const y = v * height;

    // Classical taper + gentle convex entasis peaking near 1/3 height
    const baseRadius = THREE.MathUtils.lerp(0.29, 0.244, v);
    const entasis = Math.sin(v * Math.PI) * 0.014 * (1.0 - 0.35 * v);
    const rNominal = baseRadius + entasis;

    // Smooth flute fade-in / fade-out at top and bottom collars
    const endFade =
      THREE.MathUtils.smoothstep(v, 0.02, 0.08) *
      (1.0 - THREE.MathUtils.smoothstep(v, 0.92, 0.98));
    const fluteDepth = 0.021 * endFade;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const flutePhase = (ix % subPerFlute) / subPerFlute;

      // Narrow flat fillet between concave semicircular flutes
      let cut = 0;
      if (flutePhase > 0.12 && flutePhase < 0.88) {
        const localT = (flutePhase - 0.12) / 0.76;
        cut = Math.sin(localT * Math.PI) * fluteDepth;
      }

      const r = rNominal - cut;
      positions.push(Math.sin(theta) * r, y, Math.cos(theta) * r);
      uvs.push(u * 2.0, v * height);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const i00 = iy * stride + ix;
      const i10 = iy * stride + (ix + 1);
      const i01 = (iy + 1) * stride + ix;
      const i11 = (iy + 1) * stride + (ix + 1);
      indices.push(i00, i10, i11);
      indices.push(i00, i11, i01);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createCapitalBellGeometry(): THREE.BufferGeometry {
  // Classical astragal + flaring echinus / sculpted capital bell (local Y: 0.00 -> 0.36m)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.244, 0.0),
    // Astragal bead ring
    new THREE.Vector2(0.276, 0.018),
    new THREE.Vector2(0.278, 0.042),
    new THREE.Vector2(0.252, 0.06),
    // Necking annulets
    new THREE.Vector2(0.264, 0.082),
    new THREE.Vector2(0.258, 0.105),
    // Flaring bell / echinus ovolo curve
    new THREE.Vector2(0.282, 0.145),
    new THREE.Vector2(0.328, 0.205),
    new THREE.Vector2(0.378, 0.272),
    new THREE.Vector2(0.412, 0.325),
    new THREE.Vector2(0.418, 0.36),
    new THREE.Vector2(0.0, 0.36),
  ];
  const geom = new THREE.LatheGeometry(pts, 40);
  geom.computeVertexNormals();
  return geom;
}

function createBeveledSquareBlockGeometry(
  width: number,
  height: number,
  bevel: number,
): THREE.BufferGeometry {
  const hw = width * 0.5 - bevel;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hw);
  shape.lineTo(hw, -hw);
  shape.lineTo(hw, hw);
  shape.lineTo(-hw, hw);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, height - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  // Rotate so extrusion lies along +Y with bottom at y = 0
  geom.rotateX(-Math.PI / 2);
  geom.computeBoundingBox();
  if (geom.boundingBox) {
    geom.translate(0, -geom.boundingBox.min.y, 0);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds one cylindrically curved classical stone arch + spandrel spanning
 * theta in [-PI/8, +PI/8] at radius COLUMN_RADIUS, rising from COLUMN_TOP_Y to ARCH_TOP_Y.
 */
function createCurvedArchBayGeometry(): THREE.BufferGeometry {
  const bayAngle = (Math.PI * 2) / COLUMN_COUNT;
  const halfAngle = bayAngle * 0.5;
  const halfArc = COLUMN_RADIUS * halfAngle;
  const pierHalfArc = 0.42;
  const archHalfSpan = halfArc - pierHalfArc;
  const archRise = 1.16;
  const rIn = COLUMN_RADIUS - 0.33;
  const rOut = COLUMN_RADIUS + 0.33;
  const segs = 32;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const archBottomY = (s: number): number => {
    const absS = Math.abs(s);
    if (absS >= archHalfSpan) return COLUMN_TOP_Y;
    const norm = absS / archHalfSpan;
    return COLUMN_TOP_Y + archRise * Math.sqrt(Math.max(0, 1 - norm * norm));
  };

  const cylPt = (theta: number, r: number, y: number): THREE.Vector3 =>
    new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r);

  for (let i = 0; i < segs; i++) {
    const u0 = -1 + (2 * i) / segs;
    const u1 = -1 + (2 * (i + 1)) / segs;
    const t0 = u0 * halfAngle;
    const t1 = u1 * halfAngle;
    const s0 = u0 * halfArc;
    const s1 = u1 * halfArc;

    const yB0 = archBottomY(s0);
    const yB1 = archBottomY(s1);

    // Outer cylindrical face (+radial outward)
    const oBL = cylPt(t0, rOut, yB0);
    const oBR = cylPt(t1, rOut, yB1);
    const oTR = cylPt(t1, rOut, ARCH_TOP_Y);
    const oTL = cylPt(t0, rOut, ARCH_TOP_Y);
    pushQuad(
      positions,
      normals,
      uvs,
      oBL,
      oBR,
      oTR,
      oTL,
      [s0, yB0],
      [s1, yB1],
      [s1, ARCH_TOP_Y],
      [s0, ARCH_TOP_Y],
    );

    // Inner cylindrical face (-radial inward)
    const iBL = cylPt(t0, rIn, yB0);
    const iBR = cylPt(t1, rIn, yB1);
    const iTR = cylPt(t1, rIn, ARCH_TOP_Y);
    const iTL = cylPt(t0, rIn, ARCH_TOP_Y);
    pushQuad(
      positions,
      normals,
      uvs,
      iBR,
      iBL,
      iTL,
      iTR,
      [s1, yB1],
      [s0, yB0],
      [s0, ARCH_TOP_Y],
      [s1, ARCH_TOP_Y],
    );

    // Arch soffit / intrados underside (pointing down into the archway)
    pushQuad(
      positions,
      normals,
      uvs,
      iBL,
      iBR,
      oBR,
      oBL,
      [s0, 0],
      [s1, 0],
      [s1, rOut - rIn],
      [s0, rOut - rIn],
    );

    // Top spandrel bed (+Y upward)
    pushQuad(
      positions,
      normals,
      uvs,
      oTL,
      oTR,
      iTR,
      iTL,
      [s0, 0],
      [s1, 0],
      [s1, rOut - rIn],
      [s0, rOut - rIn],
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geom;
}

/**
 * Builds protruding moulded stone archivolts (inner & outer curved rim moldings)
 * framing each curved archway.
 */
function createCurvedArchivoltGeometry(): THREE.BufferGeometry {
  const bayAngle = (Math.PI * 2) / COLUMN_COUNT;
  const halfArc = COLUMN_RADIUS * (bayAngle * 0.5);
  const archHalfSpan = halfArc - 0.42;
  const archRise = 1.16;
  const bandWidth = 0.14;
  const protrude = 0.055;
  const rWallIn = COLUMN_RADIUS - 0.33;
  const rWallOut = COLUMN_RADIUS + 0.33;
  const segs = 28;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const cylPt = (s: number, r: number, y: number): THREE.Vector3 => {
    const theta = s / COLUMN_RADIUS;
    return new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r);
  };

  const buildBand = (rFace: number, rBack: number, flip: boolean): void => {
    for (let i = 0; i < segs; i++) {
      const a0 = Math.PI - (i / segs) * Math.PI;
      const a1 = Math.PI - ((i + 1) / segs) * Math.PI;

      const sIn0 = Math.cos(a0) * archHalfSpan;
      const yIn0 = COLUMN_TOP_Y + Math.sin(a0) * archRise;
      const sIn1 = Math.cos(a1) * archHalfSpan;
      const yIn1 = COLUMN_TOP_Y + Math.sin(a1) * archRise;

      const sOut0 = Math.cos(a0) * (archHalfSpan + bandWidth);
      const yOut0 = Math.min(ARCH_TOP_Y - 0.02, COLUMN_TOP_Y + Math.sin(a0) * (archRise + bandWidth));
      const sOut1 = Math.cos(a1) * (archHalfSpan + bandWidth);
      const yOut1 = Math.min(ARCH_TOP_Y - 0.02, COLUMN_TOP_Y + Math.sin(a1) * (archRise + bandWidth));

      const fIn0 = cylPt(sIn0, rFace, yIn0);
      const fIn1 = cylPt(sIn1, rFace, yIn1);
      const fOut1 = cylPt(sOut1, rFace, yOut1);
      const fOut0 = cylPt(sOut0, rFace, yOut0);

      const bIn0 = cylPt(sIn0, rBack, yIn0);
      const bIn1 = cylPt(sIn1, rBack, yIn1);
      const bOut1 = cylPt(sOut1, rBack, yOut1);
      const bOut0 = cylPt(sOut0, rBack, yOut0);

      if (!flip) {
        // Front face (+radial)
        pushQuad(positions, normals, uvs, fIn0, fIn1, fOut1, fOut0, [0, 0], [1, 0], [1, 1], [0, 1]);
        // Extrados rim
        pushQuad(positions, normals, uvs, fOut0, fOut1, bOut1, bOut0, [0, 0], [1, 0], [1, 1], [0, 1]);
        // Intrados lip
        pushQuad(positions, normals, uvs, bIn0, bIn1, fIn1, fIn0, [0, 0], [1, 0], [1, 1], [0, 1]);
      } else {
        // Inner face (-radial)
        pushQuad(positions, normals, uvs, fIn1, fIn0, fOut0, fOut1, [0, 0], [1, 0], [1, 1], [0, 1]);
        // Extrados rim
        pushQuad(positions, normals, uvs, bOut0, bOut1, fOut1, fOut0, [0, 0], [1, 0], [1, 1], [0, 1]);
        // Intrados lip
        pushQuad(positions, normals, uvs, fIn0, fIn1, bIn1, bIn0, [0, 0], [1, 0], [1, 1], [0, 1]);
      }
    }
  };

  buildBand(rWallOut + protrude, rWallOut - 0.01, false);
  buildBand(rWallIn - protrude, rWallIn + 0.01, true);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geom;
}

function createEntablatureGeometry(): THREE.BufferGeometry {
  // Continuous classical circular architrave + frieze + overhanging cornice
  // (y = 5.76 .. 6.24m), outward/upward/inward normals verified.
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(5.00, ARCH_TOP_Y - 0.02),
    // Outer architrave fascia
    new THREE.Vector2(5.74, ARCH_TOP_Y - 0.02),
    new THREE.Vector2(5.74, 5.88),
    new THREE.Vector2(5.79, 5.91),
    new THREE.Vector2(5.79, 5.95),
    // Recessed frieze band
    new THREE.Vector2(5.69, 5.96),
    new THREE.Vector2(5.69, 6.08),
    // Cornice bed molding & bold projecting corona overhang
    new THREE.Vector2(5.82, 6.10),
    new THREE.Vector2(5.86, 6.13),
    new THREE.Vector2(6.04, 6.16),
    new THREE.Vector2(6.06, 6.21),
    new THREE.Vector2(6.02, ENTABLATURE_TOP_Y),
    // Top weather bevel inward to dome drum base
    new THREE.Vector2(5.58, ENTABLATURE_TOP_Y + 0.02),
    new THREE.Vector2(5.02, ENTABLATURE_TOP_Y),
    // Inner moulded cornice ring facing interior vault
    new THREE.Vector2(4.92, 6.16),
    new THREE.Vector2(4.96, 6.06),
    new THREE.Vector2(4.96, 5.88),
    new THREE.Vector2(5.00, ARCH_TOP_Y - 0.02),
  ];

  const geom = new THREE.LatheGeometry(pts, 72);
  geom.computeVertexNormals();
  return geom;
}

function createShallowDomeShellGeometry(): THREE.BufferGeometry {
  // Monumental Pantheon-inspired shallow saucer dome rising from ENTABLATURE_TOP_Y (6.24m)
  // to the central oculus compression ring at OCULUS_Y (7.32m), radius OCULUS_RADIUS (1.95m).
  const domeSegs = 22;
  const pts: THREE.Vector2[] = [];

  // Exterior stepped Roman saucer-rings at dome base (y = 6.24 .. 6.56)
  pts.push(new THREE.Vector2(5.62, ENTABLATURE_TOP_Y));
  pts.push(new THREE.Vector2(5.62, 6.36));
  pts.push(new THREE.Vector2(5.40, 6.38));
  pts.push(new THREE.Vector2(5.40, 6.50));
  pts.push(new THREE.Vector2(5.16, 6.52));
  pts.push(new THREE.Vector2(5.16, 6.62));

  // Smooth shallow dome exterior curve up to oculus compression ring
  for (let i = 0; i <= domeSegs; i++) {
    const t = i / domeSegs;
    const r = THREE.MathUtils.lerp(5.12, OCULUS_RADIUS + 0.34, t);
    const y = 6.62 + (OCULUS_Y + 0.14 - 6.62) * Math.sin(t * Math.PI * 0.5);
    pts.push(new THREE.Vector2(r, y));
  }

  // Raised moulded travertine oculus compression ring collar
  pts.push(new THREE.Vector2(OCULUS_RADIUS + 0.32, OCULUS_Y + 0.24));
  pts.push(new THREE.Vector2(OCULUS_RADIUS + 0.04, OCULUS_Y + 0.25));
  pts.push(new THREE.Vector2(OCULUS_RADIUS, OCULUS_Y + 0.21));
  // Inner vertical oculus reveal descending to interior soffit
  pts.push(new THREE.Vector2(OCULUS_RADIUS, OCULUS_Y - 0.12));

  // Interior coffered dome soffit descending cleanly back to inner entablature ring
  for (let i = 0; i <= domeSegs; i++) {
    const t = 1 - i / domeSegs;
    const r = THREE.MathUtils.lerp(5.00, OCULUS_RADIUS + 0.04, t);
    const y = ENTABLATURE_TOP_Y + (OCULUS_Y - 0.12 - ENTABLATURE_TOP_Y) * Math.sin(t * Math.PI * 0.5);
    pts.push(new THREE.Vector2(r, y));
  }

  pts.push(new THREE.Vector2(5.62, ENTABLATURE_TOP_Y));

  const geom = new THREE.LatheGeometry(pts, 72);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds one curved structural stone dome rib spanning from the cornice drum
 * up to the oculus compression ring (both bold exterior spine + interior coffer rib).
 */
function createDomeRibGeometry(
  rStart: number,
  yStart: number,
  rEnd: number,
  yEnd: number,
  widthBase: number,
  widthTop: number,
  depth: number,
): THREE.BufferGeometry {
  const segs = 18;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const getProfile = (t: number) => {
    const r = THREE.MathUtils.lerp(rStart, rEnd, t);
    const y = yStart + (yEnd - yStart) * Math.sin(t * Math.PI * 0.5);
    const dr = rEnd - rStart;
    const dy = (yEnd - yStart) * (Math.PI * 0.5) * Math.cos(t * Math.PI * 0.5);
    // Outward normal in (r, y) plane perpendicular to meridian tangent (dr, dy)
    // Since dr < 0 and dy > 0, outward up-right normal is (+dy, -dr)
    const len = Math.hypot(dy, -dr) || 1;
    const nr = dy / len;
    const ny = -dr / len;
    const hw = THREE.MathUtils.lerp(widthBase, widthTop, t) * 0.5;
    return { r, y, nr, ny, hw };
  };

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const p0 = getProfile(t0);
    const p1 = getProfile(t1);

    const bL0 = new THREE.Vector3(-p0.hw, p0.y, p0.r);
    const bR0 = new THREE.Vector3(p0.hw, p0.y, p0.r);
    const bL1 = new THREE.Vector3(-p1.hw, p1.y, p1.r);
    const bR1 = new THREE.Vector3(p1.hw, p1.y, p1.r);

    const tL0 = new THREE.Vector3(-p0.hw * 0.84, p0.y + p0.ny * depth, p0.r + p0.nr * depth);
    const tR0 = new THREE.Vector3(p0.hw * 0.84, p0.y + p0.ny * depth, p0.r + p0.nr * depth);
    const tL1 = new THREE.Vector3(-p1.hw * 0.84, p1.y + p1.ny * depth, p1.r + p1.nr * depth);
    const tR1 = new THREE.Vector3(p1.hw * 0.84, p1.y + p1.ny * depth, p1.r + p1.nr * depth);

    if (depth > 0) {
      // Top outer ridge of rib
      pushQuad(positions, normals, uvs, tL0, tR0, tR1, tL1, [0, t0], [1, t0], [1, t1], [0, t1]);
      // Right flank (+X)
      pushQuad(positions, normals, uvs, bR0, bR1, tR1, tR0, [0, t0], [0, t1], [1, t1], [1, t0]);
      // Left flank (-X)
      pushQuad(positions, normals, uvs, tL0, tL1, bL1, bL0, [1, t0], [1, t1], [0, t1], [0, t0]);
    } else {
      // Interior soffit rib projecting downward/inward (flip winding for outward normals)
      pushQuad(positions, normals, uvs, tR0, tL0, tL1, tR1, [0, t0], [1, t0], [1, t1], [0, t1]);
      pushQuad(positions, normals, uvs, tR0, tR1, bR1, bR0, [0, t0], [0, t1], [1, t1], [1, t0]);
      pushQuad(positions, normals, uvs, bL0, bL1, tL1, tL0, [1, t0], [1, t1], [0, t1], [0, t0]);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geom;
}

function createBronzeOculusLinerGeometry(): THREE.BufferGeometry {
  // Cast bronze cornice liner ringing the central oculus opening (inspired by the Roman Pantheon)
  const rIn = OCULUS_RADIUS - 0.045;
  const rOut = OCULUS_RADIUS + 0.05;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rOut, OCULUS_Y - 0.14),
    new THREE.Vector2(rOut, OCULUS_Y + 0.24),
    new THREE.Vector2(rIn + 0.015, OCULUS_Y + 0.255),
    new THREE.Vector2(rIn, OCULUS_Y + 0.22),
    new THREE.Vector2(rIn, OCULUS_Y - 0.11),
    new THREE.Vector2(rIn + 0.02, OCULUS_Y - 0.14),
    new THREE.Vector2(rOut, OCULUS_Y - 0.14),
  ];
  const geom = new THREE.LatheGeometry(pts, 64);
  geom.computeVertexNormals();
  return geom;
}

function createKeystoneGeometry(): THREE.BufferGeometry {
  // Sculpted classical tapered keystone projecting proudly from each arch crown
  const shape = new THREE.Shape();
  shape.moveTo(-0.14, 0.0);
  shape.lineTo(0.14, 0.0);
  shape.lineTo(0.21, 0.36);
  shape.lineTo(-0.21, 0.36);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.80,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  geom.translate(0, 0, -0.40);
  geom.computeVertexNormals();
  return geom;
}

export function buildTravertinePavilion(materials: PavilionMaterials): PavilionBuildResult {
  const heroRoot = new THREE.Group();
  heroRoot.name = 'travertine_pavilion';

  const colliderGroup = new THREE.Group();
  colliderGroup.name = 'pavilion_colliders';
  heroRoot.add(colliderGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  // --- 1. Stepped Circular Plinth ---
  const plinthGeo = track(createSteppedPlinthGeometry());
  const plinthMesh = new THREE.Mesh(plinthGeo, materials.travertineAshlar);
  plinthMesh.name = 'stepped_circular_plinth';
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  heroRoot.add(plinthMesh);

  // Subtle dark travertine inlaid floor ring framing the central basin terrace
  const inlayGeo = track(new THREE.RingGeometry(3.25, 3.68, 72));
  inlayGeo.rotateX(-Math.PI / 2);
  const inlayMesh = new THREE.Mesh(inlayGeo, materials.travertineDark);
  inlayMesh.name = 'stylobate_floor_inlay';
  inlayMesh.position.y = STYLOBATE_Y + 0.004;
  inlayMesh.receiveShadow = true;
  heroRoot.add(inlayMesh);

  // --- 2. Sunken Bronze Basin & Rim Medallions ---
  const basinGeo = track(createSunkenBronzeBasinGeometry());
  const basinMesh = new THREE.Mesh(basinGeo, materials.bronzeBasin);
  basinMesh.name = 'sunken_bronze_basin';
  basinMesh.castShadow = true;
  basinMesh.receiveShadow = true;
  heroRoot.add(basinMesh);

  // 8 cast-bronze rosette bosses around the basin rim aligned with the 8 columns
  const bossGeo = track(new THREE.TorusGeometry(0.11, 0.032, 12, 24));
  bossGeo.rotateX(Math.PI / 2);
  const bossInst = new THREE.InstancedMesh(bossGeo, materials.bronzeBasin, COLUMN_COUNT);
  bossInst.name = 'basin_rim_medallions';
  bossInst.castShadow = true;
  bossInst.receiveShadow = true;

  // --- 3. Eight Classical Fluted Columns with Attic Bases & Sculpted Capitals ---
  const colPlinthGeo = track(createBeveledSquareBlockGeometry(0.86, 0.14, 0.018));
  const atticBaseGeo = track(createAtticBaseGeometry());
  const shaftHeight = 2.70; // 1.20 -> 3.90
  const flutedShaftGeo = track(createFlutedShaftGeometry(shaftHeight));
  const capBellGeo = track(createCapitalBellGeometry()); // 3.90 -> 4.26
  const abacusGeo = track(createBeveledSquareBlockGeometry(0.86, 0.12, 0.018)); // 4.26 -> 4.38
  const voluteGeo = track(new THREE.TorusGeometry(0.088, 0.032, 10, 20));

  const colPlinthInst = new THREE.InstancedMesh(
    colPlinthGeo,
    materials.travertineAshlar,
    COLUMN_COUNT,
  );
  const atticBaseInst = new THREE.InstancedMesh(
    atticBaseGeo,
    materials.travertineCarved,
    COLUMN_COUNT,
  );
  const shaftInst = new THREE.InstancedMesh(
    flutedShaftGeo,
    materials.travertineCarved,
    COLUMN_COUNT,
  );
  const capBellInst = new THREE.InstancedMesh(
    capBellGeo,
    materials.travertineCarved,
    COLUMN_COUNT,
  );
  const abacusInst = new THREE.InstancedMesh(
    abacusGeo,
    materials.travertineAshlar,
    COLUMN_COUNT,
  );
  const voluteInst = new THREE.InstancedMesh(
    voluteGeo,
    materials.travertineCarved,
    COLUMN_COUNT * 4,
  );

  for (const inst of [colPlinthInst, atticBaseInst, shaftInst, capBellInst, abacusInst, voluteInst]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
    colliderGroup.add(inst);
  }
  colPlinthInst.name = 'column_plinths';
  atticBaseInst.name = 'column_attic_bases';
  shaftInst.name = 'column_fluted_shafts';
  capBellInst.name = 'column_capitals';
  abacusInst.name = 'column_abacuses';
  voluteInst.name = 'column_volutes';

  const dummy = new THREE.Object3D();
  const cornerSigns: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  let volIdx = 0;

  for (let i = 0; i < COLUMN_COUNT; i++) {
    // Offset by 22.5° so cardinal/hero views look cleanly THROUGH open grand archways
    const theta = (i + 0.5) * ((Math.PI * 2) / COLUMN_COUNT);
    const cx = Math.sin(theta) * COLUMN_RADIUS;
    const cz = Math.cos(theta) * COLUMN_RADIUS;

    // Basin rim medallion aligned to this column axis
    dummy.position.set(Math.sin(theta) * 2.64, STYLOBATE_Y + 0.148, Math.cos(theta) * 2.64);
    dummy.rotation.set(0, theta, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    bossInst.setMatrixAt(i, dummy.matrix);

    // Column square plinth (0.78 -> 0.92)
    dummy.position.set(cx, STYLOBATE_Y, cz);
    dummy.rotation.set(0, theta, 0);
    dummy.updateMatrix();
    colPlinthInst.setMatrixAt(i, dummy.matrix);

    // Attic moulded base (0.92 -> 1.20)
    dummy.position.set(cx, STYLOBATE_Y + 0.14, cz);
    dummy.updateMatrix();
    atticBaseInst.setMatrixAt(i, dummy.matrix);

    // 20-flute entasis shaft (1.20 -> 3.90)
    dummy.position.set(cx, STYLOBATE_Y + 0.42, cz);
    dummy.updateMatrix();
    shaftInst.setMatrixAt(i, dummy.matrix);

    // Flaring capital echinus bell (3.90 -> 4.26)
    dummy.position.set(cx, STYLOBATE_Y + 0.42 + shaftHeight, cz);
    dummy.updateMatrix();
    capBellInst.setMatrixAt(i, dummy.matrix);

    // Square moulded abacus (4.26 -> 4.38)
    dummy.position.set(cx, COLUMN_TOP_Y - 0.12, cz);
    dummy.updateMatrix();
    abacusInst.setMatrixAt(i, dummy.matrix);

    // 4 sculpted diagonal corner volutes tucked beneath each abacus
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (const [sx, sz] of cornerSigns) {
      const lx = sx * 0.31;
      const lz = sz * 0.31;
      const wx = cx + lx * cosT + lz * sinT;
      const wz = cz - lx * sinT + lz * cosT;
      dummy.position.set(wx, COLUMN_TOP_Y - 0.155, wz);
      dummy.rotation.set(0, theta + Math.atan2(sx, sz), 0);
      dummy.updateMatrix();
      voluteInst.setMatrixAt(volIdx++, dummy.matrix);
    }
  }
  bossInst.instanceMatrix.needsUpdate = true;
  heroRoot.add(bossInst);
  for (const inst of [colPlinthInst, atticBaseInst, shaftInst, capBellInst, abacusInst, voluteInst]) {
    inst.instanceMatrix.needsUpdate = true;
  }

  // --- 4. Curved Stone Arches, Moulded Archivolts, Keystones & Circular Entablature ---
  const archBayGeo = track(createCurvedArchBayGeometry());
  const archivoltGeo = track(createCurvedArchivoltGeometry());
  const keystoneGeo = track(createKeystoneGeometry());

  const archInst = new THREE.InstancedMesh(archBayGeo, materials.travertineAshlar, COLUMN_COUNT);
  archInst.name = 'curved_stone_arches';
  const archivoltInst = new THREE.InstancedMesh(
    archivoltGeo,
    materials.travertineCarved,
    COLUMN_COUNT,
  );
  archivoltInst.name = 'arch_moulded_archivolts';
  const keystoneInst = new THREE.InstancedMesh(
    keystoneGeo,
    materials.travertineCarved,
    COLUMN_COUNT,
  );
  keystoneInst.name = 'arch_keystones';

  for (let i = 0; i < COLUMN_COUNT; i++) {
    // Each arch spans cleanly between column i (at (i+0.5)*45°) and column i+1 (at (i+1.5)*45°),
    // so arch center lies at i * 45° (aligned with cardinal & intercardinal openings!)
    const bayCenterAngle = i * ((Math.PI * 2) / COLUMN_COUNT);
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, bayCenterAngle, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    archInst.setMatrixAt(i, dummy.matrix);
    archivoltInst.setMatrixAt(i, dummy.matrix);

    // Tapered keystone seated proudly at the crown of each arch
    dummy.position.set(
      Math.sin(bayCenterAngle) * COLUMN_RADIUS,
      5.44,
      Math.cos(bayCenterAngle) * COLUMN_RADIUS,
    );
    dummy.rotation.set(0, bayCenterAngle, 0);
    dummy.updateMatrix();
    keystoneInst.setMatrixAt(i, dummy.matrix);
  }
  for (const inst of [archInst, archivoltInst, keystoneInst]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    colliderGroup.add(inst);
  }

  // Continuous classical entablature + cornice ring
  const entablatureGeo = track(createEntablatureGeometry());
  const entablatureMesh = new THREE.Mesh(entablatureGeo, materials.travertineAshlar);
  entablatureMesh.name = 'circular_entablature_cornice';
  entablatureMesh.castShadow = true;
  entablatureMesh.receiveShadow = true;
  colliderGroup.add(entablatureMesh);

  // 64 carved stone dentils tucked beneath the overhanging cornice corona
  const dentilCount = 64;
  const dentilGeo = track(new THREE.BoxGeometry(0.14, 0.085, 0.16));
  const dentilInst = new THREE.InstancedMesh(dentilGeo, materials.travertineCarved, dentilCount);
  dentilInst.name = 'cornice_dentils';
  dentilInst.castShadow = true;
  dentilInst.receiveShadow = true;
  for (let i = 0; i < dentilCount; i++) {
    const a = (i / dentilCount) * Math.PI * 2;
    dummy.position.set(Math.sin(a) * 5.83, 6.105, Math.cos(a) * 5.83);
    dummy.rotation.set(0, a, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    dentilInst.setMatrixAt(i, dummy.matrix);
  }
  dentilInst.instanceMatrix.needsUpdate = true;
  heroRoot.add(dentilInst);

  // --- 5. Ribbed Shallow Dome with Coffered Soffit & Central Oculus ---
  const domeShellGeo = track(createShallowDomeShellGeometry());
  const domeShellMesh = new THREE.Mesh(domeShellGeo, materials.travertineAshlar);
  domeShellMesh.name = 'shallow_dome_shell';
  domeShellMesh.castShadow = true;
  domeShellMesh.receiveShadow = true;
  colliderGroup.add(domeShellMesh);

  // 16 radiating structural stone ribs on exterior AND 16 coffered ribs on interior soffit
  const ribCount = 16;
  const extRibGeo = track(
    createDomeRibGeometry(5.12, 6.62, OCULUS_RADIUS + 0.34, OCULUS_Y + 0.14, 0.24, 0.14, 0.11),
  );
  const intRibGeo = track(
    createDomeRibGeometry(
      5.00,
      ENTABLATURE_TOP_Y + 0.01,
      OCULUS_RADIUS + 0.06,
      OCULUS_Y - 0.12,
      0.24,
      0.13,
      -0.13,
    ),
  );

  const extRibInst = new THREE.InstancedMesh(extRibGeo, materials.travertineCarved, ribCount);
  extRibInst.name = 'dome_exterior_ribs';
  const intRibInst = new THREE.InstancedMesh(intRibGeo, materials.travertineDark, ribCount);
  intRibInst.name = 'dome_interior_coffer_ribs';

  for (let i = 0; i < ribCount; i++) {
    const a = (i + 0.5) * ((Math.PI * 2) / ribCount);
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, a, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    extRibInst.setMatrixAt(i, dummy.matrix);
    intRibInst.setMatrixAt(i, dummy.matrix);
  }
  for (const inst of [extRibInst, intRibInst]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    heroRoot.add(inst);
  }

  // Two concentric interior coffer purlin rings intersecting the 16 interior ribs
  for (const frac of [0.34, 0.68]) {
    const r = THREE.MathUtils.lerp(5.00, OCULUS_RADIUS + 0.04, frac);
    const y =
      ENTABLATURE_TOP_Y + (OCULUS_Y - 0.12 - ENTABLATURE_TOP_Y) * Math.sin(frac * Math.PI * 0.5);
    const ringGeo = track(new THREE.TorusGeometry(r - 0.05, 0.065, 10, 64));
    ringGeo.rotateX(Math.PI / 2);
    const ringMesh = new THREE.Mesh(ringGeo, materials.travertineDark);
    ringMesh.name = `dome_coffer_ring_${Math.round(frac * 100)}`;
    ringMesh.position.y = y - 0.03;
    ringMesh.castShadow = true;
    ringMesh.receiveShadow = true;
    heroRoot.add(ringMesh);
  }

  // Gleaming bronze oculus liner cornice (Pantheon detail)
  const oculusBronzeGeo = track(createBronzeOculusLinerGeometry());
  const oculusBronzeMesh = new THREE.Mesh(oculusBronzeGeo, materials.bronzeBasin);
  oculusBronzeMesh.name = 'oculus_bronze_liner';
  oculusBronzeMesh.castShadow = true;
  oculusBronzeMesh.receiveShadow = true;
  heroRoot.add(oculusBronzeMesh);

  return {
    heroRoot,
    colliderGroup,
    oculusCenter: new THREE.Vector3(0, OCULUS_Y, 0),
    oculusRadius: OCULUS_RADIUS,
    waterLevel: WATER_LEVEL,
    basinWaterRadius: BASIN_WATER_RADIUS,
    dispose() {
      for (const g of geometries) g.dispose();
    },
  };
}
