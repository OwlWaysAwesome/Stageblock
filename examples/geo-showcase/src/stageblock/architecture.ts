import * as THREE from 'three';

export interface ArchitecturePartHandle {
  group: THREE.Group;
  dispose(): void;
}

function disposeObjectTree(root: THREE.Object3D, ownedMaterials: Set<THREE.Material>): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      mesh.geometry.dispose();
    }
  });
  for (const mat of ownedMaterials) {
    mat.dispose();
  }
  ownedMaterials.clear();
}

function ensureMaterial(
  provided: THREE.Material | undefined,
  fallbackOpts: THREE.MeshStandardMaterialParameters,
  owned: Set<THREE.Material>,
): THREE.Material {
  if (provided) return provided;
  const mat = new THREE.MeshStandardMaterial(fallbackOpts);
  owned.add(mat);
  return mat;
}

/**
 * Computes crisp metric world-space box-projected UVs on any BufferGeometry so
 * procedural walls, arches, stairs, roofs, and CSG solids never stretch PBR textures.
 */
export function applyWorldBoxUVs(geometry: THREE.BufferGeometry, uvScale = 0.5): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos) return geometry;
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);
  const scale = Number.isFinite(uvScale) && uvScale > 0 ? uvScale : 0.5;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));

    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = x * scale;
      v = z * scale;
    } else if (ax >= ay && ax >= az) {
      u = z * scale;
      v = y * scale;
    } else {
      u = x * scale;
      v = y * scale;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

function configureMesh(mesh: THREE.Mesh, name?: string, castShadow = true, receiveShadow = true): THREE.Mesh {
  if (name) mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

// ---------------------------------------------------------------------------
// 1. Beveled Box (eliminates synthetic razor-sharp 90-degree edges)
// ---------------------------------------------------------------------------

export interface BeveledBoxOptions {
  width: number;
  height: number;
  depth: number;
  bevel?: number;
  bevelSegments?: number;
  uvScale?: number;
  material?: THREE.Material;
  name?: string;
}

/**
 * Creates a chamfered/beveled architectural block or panel with metric box-projected UVs.
 * Centered horizontally on X/Z with its base resting at `y = 0`.
 */
export function createBeveledBox(opts: BeveledBoxOptions): THREE.Mesh {
  const w = Math.max(opts.width, 0.02);
  const h = Math.max(opts.height, 0.02);
  const d = Math.max(opts.depth, 0.02);
  const bevel = THREE.MathUtils.clamp(opts.bevel ?? Math.min(w, h, d) * 0.05, 0.002, Math.min(w, h, d) * 0.3);
  const bevelSegs = Math.max(1, Math.min(6, Math.round(opts.bevelSegments ?? 2)));

  const innerW = Math.max(0.005, w - bevel * 2);
  const innerH = Math.max(0.005, h - bevel * 2);
  const innerD = Math.max(0.005, d - bevel * 2);

  const shape = new THREE.Shape();
  const hw = innerW / 2;
  const hh = innerH / 2;
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerD,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevelSegs,
    curveSegments: 4,
  });
  geo.translate(0, h / 2, -innerD / 2);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo, opts.uvScale ?? 0.5);

  const mat = opts.material ?? new THREE.MeshStandardMaterial({ color: '#c4bfb6', roughness: 0.78, metalness: 0.04 });
  return configureMesh(new THREE.Mesh(geo, mat), opts.name ?? 'beveled_box');
}

// ---------------------------------------------------------------------------
// 2. Parametric Wall with Real Recessed Openings (Windows, Doors, Arches)
// ---------------------------------------------------------------------------

export interface WallOpeningSpec {
  kind: 'window' | 'door' | 'arch';
  /** Horizontal center offset along the wall in meters (`0` = wall center). */
  x: number;
  /** Bottom elevation from wall base in meters (defaults to `0` for doors/arches, `0.95` for windows). */
  y?: number;
  width: number;
  height: number;
  /** Frame thickness in meters (default `0.06`). */
  frameThickness?: number;
  /** Frame protrusion past wall thickness in meters (default `0.03`). */
  frameProtrusion?: number;
  /** Vertical mullion divisions for windows (default `1`). */
  mullionsX?: number;
  /** Horizontal transom/mullion divisions for windows (default `1`). */
  mullionsY?: number;
  /** Include recessed translucent glass pane for windows (default `true` for windows). */
  glass?: boolean;
  /** Include projecting sill ledge beneath window (default `true` for windows). */
  sill?: boolean;
}

export interface WallWithOpeningsOptions {
  width: number;
  height: number;
  thickness?: number;
  openings?: WallOpeningSpec[];
  baseboard?: boolean;
  cornice?: boolean;
  uvScale?: number;
  material?: THREE.Material;
  frameMaterial?: THREE.Material;
  glassMaterial?: THREE.Material;
  trimMaterial?: THREE.Material;
  name?: string;
}

/**
 * Generates a real triangulated wall with punched openings (windows with mullions/glass/sills,
 * doors with jambs/lintels, and arched passages) plus optional baseboard and crown cornice.
 * Base rests at `y = 0`, wall spans `[-width/2, +width/2]` along X and `[-thickness/2, +thickness/2]` along Z.
 */
export function createWallWithOpenings(opts: WallWithOpeningsOptions): ArchitecturePartHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? 'parametric_wall';
  const owned = new Set<THREE.Material>();

  const w = Math.max(opts.width, 0.2);
  const h = Math.max(opts.height, 0.2);
  const t = Math.max(opts.thickness ?? 0.24, 0.04);
  const uvScale = opts.uvScale ?? 0.5;

  const wallMat = ensureMaterial(opts.material, { color: '#cfc9be', roughness: 0.84, metalness: 0.02 }, owned);
  const frameMat = ensureMaterial(opts.frameMaterial, { color: '#3b3835', roughness: 0.52, metalness: 0.18 }, owned);
  const trimMat = ensureMaterial(opts.trimMaterial, { color: '#dcd7ce', roughness: 0.72, metalness: 0.02 }, owned);
  const glassMat = ensureMaterial(
    opts.glassMaterial,
    {
      color: '#a8c6dc',
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.34,
    },
    owned,
  );

  const hw = w / 2;
  const wallShape = new THREE.Shape();
  wallShape.moveTo(-hw, 0);
  wallShape.lineTo(hw, 0);
  wallShape.lineTo(hw, h);
  wallShape.lineTo(-hw, h);
  wallShape.closePath();

  const openings = opts.openings ?? [];
  const validOpenings: Array<WallOpeningSpec & { y0: number; clampedW: number; clampedH: number }> = [];

  for (const op of openings) {
    const ow = Math.min(Math.max(op.width, 0.15), w - 0.12);
    const defaultY = op.kind === 'window' ? Math.min(0.95, h * 0.32) : 0;
    const rawY = op.y ?? defaultY;
    // Keep a tiny lip (0.002m) off y=0 so THREE.Shape holes remain strictly interior for robust Earcut triangulation
    const y0 = THREE.MathUtils.clamp(rawY, 0.002, Math.max(0.002, h - 0.18));
    const oh = Math.min(Math.max(op.height, 0.15), h - y0 - 0.05);
    const cx = THREE.MathUtils.clamp(op.x, -hw + ow / 2 + 0.04, hw - ow / 2 - 0.04);
    const left = cx - ow / 2;
    const right = cx + ow / 2;

    const hole = new THREE.Path();
    if (op.kind === 'arch') {
      const archR = Math.min(ow / 2, oh * 0.5);
      const springY = y0 + oh - archR;
      hole.moveTo(left, y0);
      hole.lineTo(right, y0);
      hole.lineTo(right, springY);
      hole.absarc(cx, springY, archR, 0, Math.PI, false);
      hole.lineTo(left, y0);
    } else {
      hole.moveTo(left, y0);
      hole.lineTo(right, y0);
      hole.lineTo(right, y0 + oh);
      hole.lineTo(left, y0 + oh);
      hole.closePath();
    }
    wallShape.holes.push(hole);
    validOpenings.push({ ...op, x: cx, y0, clampedW: ow, clampedH: oh });
  }

  const wallGeo = new THREE.ExtrudeGeometry(wallShape, {
    depth: t,
    bevelEnabled: false,
    curveSegments: 16,
  });
  wallGeo.translate(0, 0, -t / 2);
  wallGeo.computeVertexNormals();
  applyWorldBoxUVs(wallGeo, uvScale);
  group.add(configureMesh(new THREE.Mesh(wallGeo, wallMat), `${group.name}_body`));

  // Recessed frames, sills, mullions, and glazing for each opening
  for (let i = 0; i < validOpenings.length; i++) {
    const op = validOpenings[i];
    const ft = Math.max(op.frameThickness ?? 0.055, 0.02);
    const fd = t + (op.frameProtrusion ?? 0.03) * 2;
    const cx = op.x;
    const y0 = op.y0;
    const ow = op.clampedW;
    const oh = op.clampedH;

    // Left & right jambs
    const jambH = op.kind === 'arch' ? Math.max(0.05, oh - Math.min(ow / 2, oh * 0.5)) : oh;
    for (const side of [-1, 1] as const) {
      const jambGeo = applyWorldBoxUVs(new THREE.BoxGeometry(ft, jambH, fd), uvScale);
      const jamb = configureMesh(new THREE.Mesh(jambGeo, frameMat), `${group.name}_op${i}_jamb_${side < 0 ? 'l' : 'r'}`);
      jamb.position.set(cx + side * (ow / 2 - ft / 2), y0 + jambH / 2, 0);
      group.add(jamb);
    }

    if (op.kind !== 'arch') {
      // Top lintel / head frame
      const headGeo = applyWorldBoxUVs(new THREE.BoxGeometry(ow, ft, fd), uvScale);
      const head = configureMesh(new THREE.Mesh(headGeo, frameMat), `${group.name}_op${i}_head`);
      head.position.set(cx, y0 + oh - ft / 2, 0);
      group.add(head);
    }

    if (op.kind === 'window') {
      // Bottom rail
      const botGeo = applyWorldBoxUVs(new THREE.BoxGeometry(ow, ft, fd), uvScale);
      const bot = configureMesh(new THREE.Mesh(botGeo, frameMat), `${group.name}_op${i}_bottom`);
      bot.position.set(cx, y0 + ft / 2, 0);
      group.add(bot);

      // Projecting sill
      if (op.sill !== false) {
        const sillGeo = applyWorldBoxUVs(new THREE.BoxGeometry(ow + ft * 2.2, ft * 1.15, fd + 0.09), uvScale);
        const sill = configureMesh(new THREE.Mesh(sillGeo, trimMat), `${group.name}_op${i}_sill`);
        sill.position.set(cx, y0 - ft * 0.45, 0);
        group.add(sill);
      }

      // Mullions
      const mx = Math.max(0, Math.min(8, Math.round(op.mullionsX ?? 1)));
      const my = Math.max(0, Math.min(8, Math.round(op.mullionsY ?? 1)));
      const barThick = ft * 0.48;
      const barDepth = Math.max(0.03, t * 0.42);
      const innerW = Math.max(0.04, ow - ft * 2);
      const innerH = Math.max(0.04, oh - ft * 2);

      for (let ix = 1; ix <= mx; ix++) {
        const u = ix / (mx + 1) - 0.5;
        const mGeo = applyWorldBoxUVs(new THREE.BoxGeometry(barThick, innerH, barDepth), uvScale);
        const bar = configureMesh(new THREE.Mesh(mGeo, frameMat), `${group.name}_op${i}_mullion_x${ix}`);
        bar.position.set(cx + u * innerW, y0 + oh / 2, 0);
        group.add(bar);
      }
      for (let iy = 1; iy <= my; iy++) {
        const v = iy / (my + 1) - 0.5;
        const mGeo = applyWorldBoxUVs(new THREE.BoxGeometry(innerW, barThick, barDepth), uvScale);
        const bar = configureMesh(new THREE.Mesh(mGeo, frameMat), `${group.name}_op${i}_mullion_y${iy}`);
        bar.position.set(cx, y0 + oh / 2 + v * innerH, 0);
        group.add(bar);
      }

      if (op.glass !== false) {
        const paneGeo = new THREE.PlaneGeometry(innerW, innerH);
        const pane = configureMesh(new THREE.Mesh(paneGeo, glassMat), `${group.name}_op${i}_glass`, false, false);
        pane.position.set(cx, y0 + oh / 2, 0);
        group.add(pane);
      }
    }
  }

  // Optional baseboard & crown cornice
  if (opts.baseboard) {
    const bbH = Math.min(0.14, h * 0.08);
    const bbGeo = applyWorldBoxUVs(new THREE.BoxGeometry(w, bbH, t + 0.04), uvScale);
    const bb = configureMesh(new THREE.Mesh(bbGeo, trimMat), `${group.name}_baseboard`);
    bb.position.set(0, bbH / 2, 0);
    group.add(bb);
  }
  if (opts.cornice) {
    const cH = Math.min(0.18, h * 0.09);
    const cGeo = applyWorldBoxUVs(new THREE.BoxGeometry(w + 0.04, cH, t + 0.09), uvScale);
    const cornice = configureMesh(new THREE.Mesh(cGeo, trimMat), `${group.name}_cornice`);
    cornice.position.set(0, h - cH / 2, 0);
    group.add(cornice);
  }

  return {
    group,
    dispose: () => disposeObjectTree(group, owned),
  };
}

// ---------------------------------------------------------------------------
// 3. Parametric Archway (Round, Pointed / Gothic, Segmental)
// ---------------------------------------------------------------------------

export interface ArchwayOptions {
  /** Clear interior span width in meters. */
  span: number;
  /** Total height of the archway in meters. */
  height: number;
  /** Extruded depth front-to-back in meters (default `0.45`). */
  depth?: number;
  /** Width of each supporting pier/pilaster (default `0.45`). */
  pierWidth?: number;
  /** Arch crown profile (default `'round'`). */
  style?: 'round' | 'pointed' | 'segmental';
  /** Include protruding keystone block at the crown (default `true`). */
  keystone?: boolean;
  segments?: number;
  uvScale?: number;
  material?: THREE.Material;
  trimMaterial?: THREE.Material;
  name?: string;
}

export function createArchway(opts: ArchwayOptions): ArchitecturePartHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? 'archway';
  const owned = new Set<THREE.Material>();

  const span = Math.max(opts.span, 0.4);
  const totalH = Math.max(opts.height, span * 0.7);
  const depth = Math.max(opts.depth ?? 0.45, 0.08);
  const pierW = Math.max(opts.pierWidth ?? 0.45, 0.1);
  const style = opts.style ?? 'round';
  const segs = Math.max(8, Math.min(48, Math.round(opts.segments ?? 20)));
  const uvScale = opts.uvScale ?? 0.5;

  const mainMat = ensureMaterial(opts.material, { color: '#c7c0b4', roughness: 0.82, metalness: 0.02 }, owned);
  const trimMat = ensureMaterial(opts.trimMaterial, { color: '#d8d2c7', roughness: 0.74, metalness: 0.02 }, owned);

  const halfTotalW = span / 2 + pierW;
  const halfSpan = span / 2;
  const archRise =
    style === 'segmental'
      ? Math.min(halfSpan * 0.45, totalH * 0.35)
      : style === 'pointed'
        ? Math.min(halfSpan * 1.25, totalH * 0.55)
        : Math.min(halfSpan, totalH * 0.5);
  const springY = Math.max(0.15, totalH - archRise - pierW * 0.65);

  const shape = new THREE.Shape();
  shape.moveTo(-halfTotalW, 0);
  shape.lineTo(-halfSpan, 0);
  shape.lineTo(-halfSpan, springY);

  // Inner intrados curve from left spring point to right spring point
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    let x: number;
    let y: number;
    if (style === 'pointed') {
      // Authentic convex Gothic pointed arch: vertical springing off piers, crisp acute apex
      const maxAng = Math.PI * 0.38;
      const denomX = 1 - Math.cos(maxAng);
      const denomY = Math.sin(maxAng);
      if (t <= 0.5) {
        const u = t * 2;
        const ang = u * maxAng;
        x = THREE.MathUtils.lerp(-halfSpan, 0, (1 - Math.cos(ang)) / denomX);
        y = springY + archRise * (Math.sin(ang) / denomY);
      } else {
        const u = (1 - t) * 2;
        const ang = u * maxAng;
        x = THREE.MathUtils.lerp(halfSpan, 0, (1 - Math.cos(ang)) / denomX);
        y = springY + archRise * (Math.sin(ang) / denomY);
      }
    } else if (style === 'segmental') {
      const ang = Math.PI * (1 - t);
      x = Math.cos(ang) * halfSpan;
      y = springY + Math.sin(ang) * archRise;
    } else {
      const ang = Math.PI * (1 - t);
      x = Math.cos(ang) * halfSpan;
      y = springY + Math.sin(ang) * archRise;
    }
    shape.lineTo(x, y);
  }

  shape.lineTo(halfSpan, 0);
  shape.lineTo(halfTotalW, 0);
  shape.lineTo(halfTotalW, totalH);
  shape.lineTo(-halfTotalW, totalH);
  shape.closePath();

  const archGeo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
    curveSegments: segs,
  });
  archGeo.translate(0, 0, -depth / 2);
  archGeo.computeVertexNormals();
  applyWorldBoxUVs(archGeo, uvScale);
  group.add(configureMesh(new THREE.Mesh(archGeo, mainMat), `${group.name}_structure`));

  // Pier impost caps & plinths
  for (const side of [-1, 1] as const) {
    const px = side * (halfSpan + pierW / 2);
    const plinthGeo = applyWorldBoxUVs(new THREE.BoxGeometry(pierW + 0.08, 0.16, depth + 0.08), uvScale);
    const plinth = configureMesh(new THREE.Mesh(plinthGeo, trimMat), `${group.name}_plinth_${side < 0 ? 'l' : 'r'}`);
    plinth.position.set(px, 0.08, 0);
    group.add(plinth);

    const impostGeo = applyWorldBoxUVs(new THREE.BoxGeometry(pierW + 0.1, 0.12, depth + 0.1), uvScale);
    const impost = configureMesh(new THREE.Mesh(impostGeo, trimMat), `${group.name}_impost_${side < 0 ? 'l' : 'r'}`);
    impost.position.set(px, springY, 0);
    group.add(impost);
  }

  // Keystone block at arch apex
  if (opts.keystone !== false) {
    const ksH = Math.max(0.18, (totalH - (springY + archRise)) * 0.9);
    const ksGeo = applyWorldBoxUVs(new THREE.BoxGeometry(Math.min(0.28, span * 0.16), ksH, depth + 0.1), uvScale);
    const keystone = configureMesh(new THREE.Mesh(ksGeo, trimMat), `${group.name}_keystone`);
    keystone.position.set(0, springY + archRise + ksH * 0.35, 0);
    group.add(keystone);
  }

  return {
    group,
    dispose: () => disposeObjectTree(group, owned),
  };
}

// ---------------------------------------------------------------------------
// 4. Parametric Staircase (Straight, L-Shaped, Spiral)
// ---------------------------------------------------------------------------

export interface StaircaseOptions {
  style?: 'straight' | 'l-shaped' | 'spiral';
  width?: number;
  height: number;
  /** Horizontal run in meters for straight/l-shaped stairs (default `height * 1.45`). */
  run?: number;
  steps?: number;
  openRisers?: boolean;
  handrails?: 'none' | 'left' | 'right' | 'both';
  /** Inner column radius for spiral stairs (default `0.18`). */
  innerRadius?: number;
  /** Number of turns for spiral stairs (default `0.75`). */
  spiralTurns?: number;
  uvScale?: number;
  material?: THREE.Material;
  railMaterial?: THREE.Material;
  name?: string;
}

export function createStaircase(opts: StaircaseOptions): ArchitecturePartHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? 'staircase';
  const owned = new Set<THREE.Material>();

  const style = opts.style ?? 'straight';
  const width = Math.max(opts.width ?? 1.2, 0.4);
  const height = Math.max(opts.height, 0.3);
  const steps = Math.max(2, Math.min(80, Math.round(opts.steps ?? Math.ceil(height / 0.18))));
  const run = Math.max(opts.run ?? height * 1.45, steps * 0.22);
  const uvScale = opts.uvScale ?? 0.5;
  const handrails = opts.handrails ?? 'both';

  const stepMat = ensureMaterial(opts.material, { color: '#b5ada0', roughness: 0.78, metalness: 0.04 }, owned);
  const railMat = ensureMaterial(opts.railMaterial, { color: '#2f3238', roughness: 0.42, metalness: 0.72 }, owned);

  const rise = height / steps;
  const railH = 0.92;

  if (style === 'spiral') {
    const innerR = Math.max(opts.innerRadius ?? 0.18, 0.08);
    const outerR = innerR + width;
    const turns = opts.spiralTurns ?? 0.75;
    const totalAngle = turns * Math.PI * 2;
    const dAngle = totalAngle / steps;

    // Central spine column
    const colGeo = applyWorldBoxUVs(new THREE.CylinderGeometry(innerR, innerR, height + railH, 18), uvScale);
    const col = configureMesh(new THREE.Mesh(colGeo, railMat), `${group.name}_column`);
    col.position.set(0, (height + railH) / 2, 0);
    group.add(col);

    const railPoints: THREE.Vector3[] = [];
    for (let i = 0; i < steps; i++) {
      const y = (i + 1) * rise;
      const a0 = i * dAngle;
      const a1 = a0 + dAngle * 1.08;
      const treadShape = new THREE.Shape();
      treadShape.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      treadShape.lineTo(Math.cos(a0) * outerR, Math.sin(a0) * outerR);
      treadShape.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      treadShape.lineTo(Math.cos(a1) * innerR, Math.sin(a1) * innerR);
      treadShape.closePath();

      const treadThick = Math.min(0.06, rise * 0.45);
      const tGeo = new THREE.ExtrudeGeometry(treadShape, { depth: treadThick, bevelEnabled: false });
      tGeo.rotateX(-Math.PI / 2);
      tGeo.computeVertexNormals();
      applyWorldBoxUVs(tGeo, uvScale);
      const tread = configureMesh(new THREE.Mesh(tGeo, stepMat), `${group.name}_step_${i}`);
      tread.position.y = y - treadThick;
      group.add(tread);

      const midA = (a0 + a1) * 0.5;
      const rx = Math.cos(midA) * (outerR - 0.05);
      const rz = -Math.sin(midA) * (outerR - 0.05);
      railPoints.push(new THREE.Vector3(rx, y + railH, rz));

      if (handrails !== 'none' && (i % 2 === 0 || i === steps - 1)) {
        const postGeo = new THREE.CylinderGeometry(0.018, 0.018, railH, 8);
        const post = configureMesh(new THREE.Mesh(postGeo, railMat), `${group.name}_baluster_${i}`);
        post.position.set(rx, y + railH / 2, rz);
        group.add(post);
      }
    }

    if (handrails !== 'none' && railPoints.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(railPoints);
      const railGeo = new THREE.TubeGeometry(curve, steps * 3, 0.028, 10, false);
      group.add(configureMesh(new THREE.Mesh(railGeo, railMat), `${group.name}_handrail`));
    }
  } else {
    const splitStep = style === 'l-shaped' ? Math.max(1, Math.floor(steps / 2)) : steps;
    const treadDepth = run / steps;

    const addFlight = (
      count: number,
      startStep: number,
      origin: THREE.Vector3,
      yaw: number,
      flightIdx: number,
    ): void => {
      const flightGroup = new THREE.Group();
      flightGroup.position.copy(origin);
      flightGroup.rotation.y = yaw;
      const railLeftPts: THREE.Vector3[] = [];
      const railRightPts: THREE.Vector3[] = [];

      for (let i = 0; i < count; i++) {
        const stepH = opts.openRisers ? Math.min(0.06, rise * 0.45) : (i + 1) * rise;
        const yCenter = opts.openRisers ? (i + 1) * rise - stepH / 2 : stepH / 2;
        const zCenter = (i + 0.5) * treadDepth;
        const sGeo = applyWorldBoxUVs(new THREE.BoxGeometry(width, stepH, treadDepth + 0.015), uvScale);
        const step = configureMesh(new THREE.Mesh(sGeo, stepMat), `${group.name}_step_${startStep + i}`);
        step.position.set(0, yCenter, zCenter);
        flightGroup.add(step);

        const topY = (i + 1) * rise;
        railLeftPts.push(new THREE.Vector3(-width / 2 + 0.05, topY + railH, zCenter));
        railRightPts.push(new THREE.Vector3(width / 2 - 0.05, topY + railH, zCenter));
      }

      const addRail = (pts: THREE.Vector3[], sideName: string) => {
        if (pts.length < 2) return;
        const curve = new THREE.CatmullRomCurve3(pts);
        const railGeo = new THREE.TubeGeometry(curve, Math.max(8, count * 2), 0.028, 8, false);
        flightGroup.add(configureMesh(new THREE.Mesh(railGeo, railMat), `${group.name}_rail_${flightIdx}_${sideName}`));
        for (let p = 0; p < pts.length; p += Math.max(1, Math.floor(count / 4))) {
          const pt = pts[p];
          const postGeo = new THREE.CylinderGeometry(0.018, 0.018, railH, 8);
          const post = configureMesh(new THREE.Mesh(postGeo, railMat), `${group.name}_post_${flightIdx}_${sideName}_${p}`);
          post.position.set(pt.x, pt.y - railH / 2, pt.z);
          flightGroup.add(post);
        }
        const last = pts[pts.length - 1];
        const endPostGeo = new THREE.CylinderGeometry(0.02, 0.02, railH, 8);
        const endPost = configureMesh(new THREE.Mesh(endPostGeo, railMat), `${group.name}_post_${flightIdx}_${sideName}_end`);
        endPost.position.set(last.x, last.y - railH / 2, last.z);
        flightGroup.add(endPost);
      };

      if (handrails === 'left' || handrails === 'both') addRail(railLeftPts, 'l');
      if (handrails === 'right' || handrails === 'both') addRail(railRightPts, 'r');
      group.add(flightGroup);
    };

    addFlight(splitStep, 0, new THREE.Vector3(0, 0, 0), 0, 0);

    if (style === 'l-shaped' && splitStep < steps) {
      const landingY = splitStep * rise;
      const landingZ = splitStep * treadDepth + width / 2;
      const landingH = opts.openRisers ? 0.14 : landingY;
      const landingGeo = applyWorldBoxUVs(new THREE.BoxGeometry(width, landingH, width), uvScale);
      const landing = configureMesh(new THREE.Mesh(landingGeo, stepMat), `${group.name}_landing`);
      landing.position.set(0, opts.openRisers ? landingY - landingH / 2 : landingH / 2, landingZ);
      group.add(landing);

      addFlight(
        steps - splitStep,
        splitStep,
        new THREE.Vector3(width / 2, landingY, landingZ),
        Math.PI / 2,
        1,
      );
    }
  }

  return {
    group,
    dispose: () => disposeObjectTree(group, owned),
  };
}

// ---------------------------------------------------------------------------
// 5. Parametric Architectural Column (Classical Fluted or Modern Minimal)
// ---------------------------------------------------------------------------

export interface ColumnOptions {
  height: number;
  radius?: number;
  flutes?: number;
  taper?: number;
  capitalStyle?: 'doric' | 'modern' | 'minimal';
  uvScale?: number;
  material?: THREE.Material;
  name?: string;
}

export function createColumn(opts: ColumnOptions): ArchitecturePartHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? 'column';
  const owned = new Set<THREE.Material>();

  const h = Math.max(opts.height, 0.5);
  const r = Math.max(opts.radius ?? h * 0.08, 0.06);
  const taper = THREE.MathUtils.clamp(opts.taper ?? 0.88, 0.5, 1.0);
  const flutes = Math.max(0, Math.min(32, Math.round(opts.flutes ?? 16)));
  const style = opts.capitalStyle ?? 'doric';
  const uvScale = opts.uvScale ?? 0.5;
  const mat = ensureMaterial(opts.material, { color: '#d4cec3', roughness: 0.76, metalness: 0.03 }, owned);

  const plinthH = style === 'minimal' ? r * 0.45 : r * 0.9;
  const capH = style === 'minimal' ? r * 0.4 : r * 1.1;
  const shaftH = Math.max(0.2, h - plinthH - capH);

  // Plinth base
  const plinthGeo = applyWorldBoxUVs(new THREE.BoxGeometry(r * 2.55, plinthH * 0.65, r * 2.55), uvScale);
  const plinth = configureMesh(new THREE.Mesh(plinthGeo, mat), `${group.name}_plinth`);
  plinth.position.y = (plinthH * 0.65) / 2;
  group.add(plinth);

  if (style !== 'minimal') {
    const torusGeo = new THREE.TorusGeometry(r * 1.08, r * 0.18, 10, 28);
    torusGeo.rotateX(Math.PI / 2);
    const torus = configureMesh(new THREE.Mesh(torusGeo, mat), `${group.name}_base_torus`);
    torus.position.y = plinthH * 0.65 + r * 0.14;
    group.add(torus);
  }

  // Shaft (fluted or smooth)
  const radSegs = flutes > 0 ? flutes * 4 : 24;
  const shaftGeo = new THREE.CylinderGeometry(r * taper, r, shaftH, radSegs, 12);
  if (flutes > 0) {
    const pos = shaftGeo.getAttribute('position');
    const fluteDepth = r * 0.065;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const rad = Math.hypot(vx, vz);
      if (rad < 1e-4) continue;
      // Fade flutes smoothly near shaft top and bottom ends
      const endFade = Math.min(1, (shaftH * 0.5 - Math.abs(vy)) / (r * 0.6));
      const ang = Math.atan2(vz, vx);
      const wave = Math.max(0, Math.cos(ang * flutes));
      const nr = rad - wave * fluteDepth * Math.max(0, endFade);
      const s = nr / rad;
      pos.setXYZ(i, vx * s, vy, vz * s);
    }
    shaftGeo.computeVertexNormals();
  }
  applyWorldBoxUVs(shaftGeo, uvScale);
  const shaft = configureMesh(new THREE.Mesh(shaftGeo, mat), `${group.name}_shaft`);
  shaft.position.y = plinthH + shaftH / 2;
  group.add(shaft);

  // Capital
  const topY = plinthH + shaftH;
  if (style === 'doric') {
    const echGeo = applyWorldBoxUVs(new THREE.CylinderGeometry(r * 1.28, r * taper, capH * 0.55, 24), uvScale);
    const ech = configureMesh(new THREE.Mesh(echGeo, mat), `${group.name}_echinus`);
    ech.position.y = topY + capH * 0.275;
    group.add(ech);
  }
  const abacusH = style === 'minimal' ? capH : capH * 0.45;
  const abacusGeo = applyWorldBoxUVs(new THREE.BoxGeometry(r * 2.6, abacusH, r * 2.6), uvScale);
  const abacus = configureMesh(new THREE.Mesh(abacusGeo, mat), `${group.name}_abacus`);
  abacus.position.y = h - abacusH / 2;
  group.add(abacus);

  return {
    group,
    dispose: () => disposeObjectTree(group, owned),
  };
}

// ---------------------------------------------------------------------------
// 6. Parametric Roof (Gable, Hip, Shed)
// ---------------------------------------------------------------------------

export interface RoofOptions {
  style?: 'gable' | 'hip' | 'shed';
  width: number;
  depth: number;
  height: number;
  overhang?: number;
  uvScale?: number;
  material?: THREE.Material;
  name?: string;
}

export function createRoof(opts: RoofOptions): ArchitecturePartHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? 'roof';
  const owned = new Set<THREE.Material>();

  const style = opts.style ?? 'gable';
  const oh = Math.max(opts.overhang ?? 0.35, 0);
  const w = Math.max(opts.width, 0.4) + oh * 2;
  const d = Math.max(opts.depth, 0.4) + oh * 2;
  const h = Math.max(opts.height, 0.15);
  const uvScale = opts.uvScale ?? 0.5;
  const mat = ensureMaterial(opts.material, { color: '#5c493e', roughness: 0.82, metalness: 0.05 }, owned);

  let geo: THREE.BufferGeometry;
  if (style === 'gable') {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(0, h);
    shape.closePath();
    geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    geo.translate(0, 0, -d / 2);
  } else if (style === 'shed') {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(w / 2, h);
    shape.lineTo(-w / 2, 0.05);
    shape.closePath();
    geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    geo.translate(0, 0, -d / 2);
  } else {
    // Hip roof: custom pyramid/ridge prism with clean outward triangles
    const hw = w / 2;
    const hd = d / 2;
    const ridgeHalf = Math.max(0.01, hd - hw * 0.65);
    const v = [
      [-hw, 0, -hd], // 0 back-left
      [hw, 0, -hd], // 1 back-right
      [hw, 0, hd], // 2 front-right
      [-hw, 0, hd], // 3 front-left
      [0, h, -ridgeHalf], // 4 ridge-back
      [0, h, ridgeHalf], // 5 ridge-front
    ];
    const tris = [
      // bottom
      0, 1, 2, 0, 2, 3,
      // back hip
      0, 4, 1,
      // front hip
      3, 2, 5,
      // left slope
      0, 3, 5, 0, 5, 4,
      // right slope
      1, 4, 5, 1, 5, 2,
    ];
    const positions = new Float32Array(tris.length * 3);
    for (let i = 0; i < tris.length; i++) {
      const p = v[tris[i]];
      positions[i * 3] = p[0];
      positions[i * 3 + 1] = p[1];
      positions[i * 3 + 2] = p[2];
    }
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  }

  geo.computeVertexNormals();
  applyWorldBoxUVs(geo, uvScale);
  group.add(configureMesh(new THREE.Mesh(geo, mat), `${group.name}_mesh`));

  return {
    group,
    dispose: () => disposeObjectTree(group, owned),
  };
}

// ---------------------------------------------------------------------------
// 7. Spline-Swept Conduit, Pipe, or Catenary Cable
// ---------------------------------------------------------------------------

export interface PipeOrCableOptions {
  points: Array<THREE.Vector3 | [number, number, number]>;
  radius?: number;
  /** Optional downward catenary gravity sag in meters between endpoints (useful for hanging wires/cables). */
  sag?: number;
  tubularSegments?: number;
  radialSegments?: number;
  /** Add industrial flange collars at intermediate waypoints (default `false`). */
  flanges?: boolean;
  material?: THREE.Material;
  flangeMaterial?: THREE.Material;
  name?: string;
}

export function createPipeOrCable(opts: PipeOrCableOptions): ArchitecturePartHandle {
  const group = new THREE.Group();
  group.name = opts.name ?? 'pipe_cable';
  const owned = new Set<THREE.Material>();

  const rawPts = opts.points.map((p) => (Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p.clone()));
  if (rawPts.length < 2) {
    rawPts.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0));
  }

  const pts: THREE.Vector3[] = [];
  const sag = opts.sag ?? 0;
  if (sag !== 0 && rawPts.length === 2) {
    const steps = 8;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = new THREE.Vector3().lerpVectors(rawPts[0], rawPts[1], t);
      p.y -= Math.sin(t * Math.PI) * sag;
      pts.push(p);
    }
  } else {
    pts.push(...rawPts);
  }

  const radius = Math.max(opts.radius ?? 0.04, 0.003);
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubeGeo = new THREE.TubeGeometry(
    curve,
    Math.max(8, opts.tubularSegments ?? pts.length * 10),
    radius,
    Math.max(5, opts.radialSegments ?? 10),
    false,
  );
  const mat = ensureMaterial(opts.material, { color: '#3a3f46', roughness: 0.45, metalness: 0.68 }, owned);
  group.add(configureMesh(new THREE.Mesh(tubeGeo, mat), `${group.name}_tube`));

  if (opts.flanges && rawPts.length >= 2) {
    const flangeMat = ensureMaterial(opts.flangeMaterial, { color: '#272a30', roughness: 0.5, metalness: 0.78 }, owned);
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < rawPts.length; i++) {
      const t = i / (rawPts.length - 1);
      const pos = curve.getPoint(t);
      const tan = curve.getTangent(t).normalize();
      const fGeo = new THREE.CylinderGeometry(radius * 1.55, radius * 1.55, radius * 1.2, 12);
      const flange = configureMesh(new THREE.Mesh(fGeo, flangeMat), `${group.name}_flange_${i}`);
      flange.position.copy(pos);
      flange.quaternion.setFromUnitVectors(up, tan);
      group.add(flange);
    }
  }

  return {
    group,
    dispose: () => disposeObjectTree(group, owned),
  };
}

// ---------------------------------------------------------------------------
// 8. Pure-TypeScript Manifold BSP CSG Engine (subtract / union / intersect)
// ---------------------------------------------------------------------------

export type CsgOperation = 'subtract' | 'union' | 'intersect';

const CSG_EPS = 1e-5;
const CSG_COPLANAR = 0;
const CSG_FRONT = 1;
const CSG_BACK = 2;
const CSG_SPANNING = 3;
const CSG_MAX_DEPTH = 48;

class CsgVertex {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  uv: THREE.Vector2;

  constructor(pos: THREE.Vector3, normal: THREE.Vector3, uv: THREE.Vector2) {
    this.pos = pos.clone();
    this.normal = normal.clone();
    this.uv = uv.clone();
  }

  clone(): CsgVertex {
    return new CsgVertex(this.pos, this.normal, this.uv);
  }

  flip(): void {
    this.normal.negate();
  }

  interpolate(other: CsgVertex, t: number): CsgVertex {
    return new CsgVertex(
      this.pos.clone().lerp(other.pos, t),
      this.normal.clone().lerp(other.normal, t).normalize(),
      this.uv.clone().lerp(other.uv, t),
    );
  }
}

class CsgPlane {
  normal: THREE.Vector3;
  w: number;

  constructor(normal: THREE.Vector3, w: number) {
    this.normal = normal.clone();
    this.w = w;
  }

  static fromPoints(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): CsgPlane | null {
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const len = n.length();
    if (len < 1e-8) return null;
    n.divideScalar(len);
    return new CsgPlane(n, n.dot(a));
  }

  clone(): CsgPlane {
    return new CsgPlane(this.normal, this.w);
  }

  flip(): void {
    this.normal.negate();
    this.w = -this.w;
  }

  splitPolygon(
    polygon: CsgPolygon,
    coplanarFront: CsgPolygon[],
    coplanarBack: CsgPolygon[],
    front: CsgPolygon[],
    back: CsgPolygon[],
  ): void {
    let polygonType = 0;
    const types: number[] = [];

    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      const type = t < -CSG_EPS ? CSG_BACK : t > CSG_EPS ? CSG_FRONT : CSG_COPLANAR;
      polygonType |= type;
      types.push(type);
    }

    switch (polygonType) {
      case CSG_COPLANAR:
        (this.normal.dot(polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case CSG_FRONT:
        front.push(polygon);
        break;
      case CSG_BACK:
        back.push(polygon);
        break;
      case CSG_SPANNING: {
        const f: CsgVertex[] = [];
        const b: CsgVertex[] = [];
        const n = polygon.vertices.length;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const ti = types[i];
          const tj = types[j];
          const vi = polygon.vertices[i];
          const vj = polygon.vertices[j];
          if (ti !== CSG_BACK) f.push(vi);
          if (ti !== CSG_FRONT) b.push(ti !== CSG_BACK ? vi.clone() : vi);
          if ((ti | tj) === CSG_SPANNING) {
            const denom = this.normal.dot(vj.pos.clone().sub(vi.pos));
            if (Math.abs(denom) > 1e-10) {
              const t = (this.w - this.normal.dot(vi.pos)) / denom;
              const v = vi.interpolate(vj, THREE.MathUtils.clamp(t, 0, 1));
              f.push(v);
              b.push(v.clone());
            }
          }
        }
        if (f.length >= 3) {
          const p = CsgPolygon.create(f);
          if (p) front.push(p);
        }
        if (b.length >= 3) {
          const p = CsgPolygon.create(b);
          if (p) back.push(p);
        }
        break;
      }
    }
  }
}

class CsgPolygon {
  vertices: CsgVertex[];
  plane: CsgPlane;

  constructor(vertices: CsgVertex[], plane: CsgPlane) {
    this.vertices = vertices;
    this.plane = plane;
  }

  static create(vertices: CsgVertex[]): CsgPolygon | null {
    if (vertices.length < 3) return null;
    for (let i = 2; i < vertices.length; i++) {
      const plane = CsgPlane.fromPoints(vertices[0].pos, vertices[i - 1].pos, vertices[i].pos);
      if (plane) return new CsgPolygon(vertices, plane);
    }
    return null;
  }

  clone(): CsgPolygon {
    return new CsgPolygon(
      this.vertices.map((v) => v.clone()),
      this.plane.clone(),
    );
  }

  flip(): void {
    this.vertices.reverse().forEach((v) => v.flip());
    this.plane.flip();
  }
}

class CsgNode {
  plane: CsgPlane | null = null;
  front: CsgNode | null = null;
  back: CsgNode | null = null;
  polygons: CsgPolygon[] = [];

  constructor(polygons?: CsgPolygon[], depth = 0) {
    if (polygons && polygons.length > 0) {
      this.build(polygons, depth);
    }
  }

  clone(): CsgNode {
    const node = new CsgNode();
    node.plane = this.plane ? this.plane.clone() : null;
    node.front = this.front ? this.front.clone() : null;
    node.back = this.back ? this.back.clone() : null;
    node.polygons = this.polygons.map((p) => p.clone());
    return node;
  }

  invert(): void {
    for (const p of this.polygons) p.flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }

  clipPolygons(polygons: CsgPolygon[]): CsgPolygon[] {
    if (!this.plane) return polygons.slice();
    let front: CsgPolygon[] = [];
    let back: CsgPolygon[] = [];
    for (const p of polygons) {
      this.plane.splitPolygon(p, front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  }

  clipTo(bsp: CsgNode): void {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }

  allPolygons(): CsgPolygon[] {
    let polys = this.polygons.slice();
    if (this.front) polys = polys.concat(this.front.allPolygons());
    if (this.back) polys = polys.concat(this.back.allPolygons());
    return polys;
  }

  build(polygons: CsgPolygon[], depth = 0): void {
    if (polygons.length === 0) return;
    if (!this.plane) this.plane = polygons[0].plane.clone();
    if (depth >= CSG_MAX_DEPTH) {
      this.polygons.push(...polygons);
      return;
    }
    const front: CsgPolygon[] = [];
    const back: CsgPolygon[] = [];
    for (const p of polygons) {
      this.plane.splitPolygon(p, this.polygons, this.polygons, front, back);
    }
    if (front.length > 0) {
      if (!this.front) this.front = new CsgNode();
      this.front.build(front, depth + 1);
    }
    if (back.length > 0) {
      if (!this.back) this.back = new CsgNode();
      this.back.build(back, depth + 1);
    }
  }
}

function geometryToCsgPolygons(source: THREE.BufferGeometry | THREE.Mesh): CsgPolygon[] {
  const isMesh = (source as THREE.Mesh).isMesh === true;
  const rawGeo = isMesh ? (source as THREE.Mesh).geometry : (source as THREE.BufferGeometry);
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  if (isMesh) {
    (source as THREE.Mesh).updateMatrixWorld(true);
    geo.applyMatrix4((source as THREE.Mesh).matrixWorld);
  }
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const polys: CsgPolygon[] = [];

  for (let i = 0; i + 2 < pos.count; i += 3) {
    const verts: CsgVertex[] = [];
    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      verts.push(
        new CsgVertex(
          new THREE.Vector3(pos.getX(idx), pos.getY(idx), pos.getZ(idx)),
          new THREE.Vector3(norm.getX(idx), norm.getY(idx), norm.getZ(idx)).normalize(),
          uv ? new THREE.Vector2(uv.getX(idx), uv.getY(idx)) : new THREE.Vector2(0, 0),
        ),
      );
    }
    const poly = CsgPolygon.create(verts);
    if (poly) polys.push(poly);
  }
  geo.dispose();
  return polys;
}

function csgPolygonsToGeometry(polygons: CsgPolygon[], uvScale?: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const poly of polygons) {
    const v0 = poly.vertices[0];
    for (let i = 2; i < poly.vertices.length; i++) {
      const tri = [v0, poly.vertices[i - 1], poly.vertices[i]];
      for (const v of tri) {
        positions.push(v.pos.x, v.pos.y, v.pos.z);
        normals.push(v.normal.x, v.normal.y, v.normal.z);
        uvs.push(v.uv.x, v.uv.y);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (uvScale !== undefined) {
    applyWorldBoxUVs(geo, uvScale);
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export interface CsgBooleanOptions {
  /** Recompute metric world-space box UVs on the result (`undefined` preserves interpolated UVs). */
  recomputeBoxUvScale?: number;
}

/**
 * Pure-TypeScript BSP-tree CSG boolean (`'subtract'`, `'union'`, or `'intersect'`) on any two
 * `THREE.Mesh` or `THREE.BufferGeometry` operands. Ideal for carving alcoves, vents, tunnels,
 * window niches, craters, and sculptural cutouts with zero external WASM dependencies.
 */
export function csgBoolean(
  operandA: THREE.Mesh | THREE.BufferGeometry,
  operandB: THREE.Mesh | THREE.BufferGeometry,
  operation: CsgOperation,
  opts?: CsgBooleanOptions,
): THREE.BufferGeometry {
  const a = new CsgNode(geometryToCsgPolygons(operandA));
  const b = new CsgNode(geometryToCsgPolygons(operandB));

  if (operation === 'union') {
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
  } else if (operation === 'subtract') {
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
  } else {
    a.invert();
    b.clipTo(a);
    b.invert();
    a.clipTo(b);
    b.clipTo(a);
    a.build(b.allPolygons());
    a.invert();
  }

  return csgPolygonsToGeometry(a.allPolygons(), opts?.recomputeBoxUvScale);
}

/**
 * Convenience wrapper around `csgBoolean` returning a shadow-configured `THREE.Mesh`.
 */
export function csgBooleanMesh(
  operandA: THREE.Mesh | THREE.BufferGeometry,
  operandB: THREE.Mesh | THREE.BufferGeometry,
  operation: CsgOperation,
  material?: THREE.Material,
  opts?: CsgBooleanOptions & { name?: string },
): THREE.Mesh {
  const geo = csgBoolean(operandA, operandB, operation, opts);
  const mat =
    material ??
    ((operandA as THREE.Mesh).isMesh && !Array.isArray((operandA as THREE.Mesh).material)
      ? ((operandA as THREE.Mesh).material as THREE.Material)
      : new THREE.MeshStandardMaterial({ color: '#c4bfb6', roughness: 0.78 }));
  return configureMesh(new THREE.Mesh(geo, mat), opts?.name ?? `csg_${operation}`);
}
