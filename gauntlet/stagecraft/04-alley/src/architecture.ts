import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setStagecraftMeta } from '@stagecraft/layout';
import type { AlleyMaterials } from './materials';
import { getAlleyElevation } from './alleyTerrain';

export interface LanternMountPoint {
  position: THREE.Vector3;
  side: -1 | 1;
  warmVariant: 'gold' | 'amber' | 'vermilion';
  style: 'tall' | 'oval' | 'gourd';
  hasPointLight?: boolean;
}

export interface AlleyArchitectureResult {
  group: THREE.Group;
  heroMidGroup: THREE.Group;
  colliders: THREE.Object3D[];
  lanternMounts: LanternMountPoint[];
  norenCurtains: Array<{ mesh: THREE.Mesh; baseRotX: number; phase: number }>;
  neonLights: THREE.PointLight[];
}

interface StorefrontSpec {
  id: string;
  side: -1 | 1;
  zCenter: number;
  length: number;
  height: number;
  lit: 'warm' | 'amber' | 'dim';
  noren: 'indigo' | 'burgundy' | 'charcoal' | 'none';
  plaster: 'dark' | 'slate';
  hasBalcony: boolean;
  isHeroBay: boolean;
  lanternCount: number;
}

const STOREFRONTS: StorefrontSpec[] = [
  { id: 'shop_L0_top', side: -1, zCenter: 7.4, length: 4.8, height: 6.4, lit: 'dim', noren: 'charcoal', plaster: 'dark', hasBalcony: false, isHeroBay: false, lanternCount: 2 },
  { id: 'shop_L1_upper', side: -1, zCenter: 2.4, length: 4.9, height: 6.8, lit: 'amber', noren: 'indigo', plaster: 'slate', hasBalcony: true, isHeroBay: true, lanternCount: 2 },
  { id: 'shop_L2_mid', side: -1, zCenter: -2.6, length: 4.9, height: 7.1, lit: 'warm', noren: 'burgundy', plaster: 'dark', hasBalcony: true, isHeroBay: true, lanternCount: 2 },
  { id: 'shop_L3_lowerMid', side: -1, zCenter: -7.7, length: 5.0, height: 6.6, lit: 'amber', noren: 'indigo', plaster: 'slate', hasBalcony: false, isHeroBay: true, lanternCount: 2 },
  { id: 'shop_L4_bottom', side: -1, zCenter: -12.9, length: 5.1, height: 7.2, lit: 'dim', noren: 'charcoal', plaster: 'dark', hasBalcony: true, isHeroBay: false, lanternCount: 2 },
  { id: 'shop_R0_top', side: 1, zCenter: 7.4, length: 4.8, height: 6.6, lit: 'dim', noren: 'indigo', plaster: 'slate', hasBalcony: true, isHeroBay: false, lanternCount: 2 },
  { id: 'shop_R1_upper', side: 1, zCenter: 2.3, length: 5.0, height: 6.9, lit: 'amber', noren: 'burgundy', plaster: 'dark', hasBalcony: false, isHeroBay: true, lanternCount: 2 },
  { id: 'shop_R2_mid', side: 1, zCenter: -2.8, length: 5.0, height: 6.5, lit: 'warm', noren: 'indigo', plaster: 'slate', hasBalcony: true, isHeroBay: true, lanternCount: 2 },
  { id: 'shop_R3_lowerMid', side: 1, zCenter: -7.9, length: 5.0, height: 7.2, lit: 'warm', noren: 'charcoal', plaster: 'dark', hasBalcony: true, isHeroBay: true, lanternCount: 2 },
  { id: 'shop_R4_bottom', side: 1, zCenter: -13.0, length: 5.0, height: 6.8, lit: 'amber', noren: 'burgundy', plaster: 'slate', hasBalcony: false, isHeroBay: false, lanternCount: 2 },
];

const WALL_FACE_X = 2.45;
const BUILDING_DEPTH = 4.6;

class MaterialBatcher {
  private buckets = new Map<
    THREE.Material,
    { geos: THREE.BufferGeometry[]; castShadow: boolean; receiveShadow: boolean }
  >();

  addBox(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true,
    rotZ = 0,
  ): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rotZ !== 0) geo.rotateZ(rotZ);
    geo.translate(x, y, z);
    this.push(geo, mat, castShadow, receiveShadow);
  }

  addGeo(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true,
  ): void {
    this.push(geo, mat, castShadow, receiveShadow);
  }

  private push(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
  ): void {
    let bucket = this.buckets.get(mat);
    if (!bucket) {
      bucket = { geos: [], castShadow, receiveShadow };
      this.buckets.set(mat, bucket);
    }
    bucket.geos.push(geo);
    bucket.castShadow = bucket.castShadow || castShadow;
    bucket.receiveShadow = bucket.receiveShadow || receiveShadow;
  }

  flushTo(parent: THREE.Object3D): void {
    for (const [mat, bucket] of this.buckets.entries()) {
      if (bucket.geos.length === 0) continue;
      const merged =
        bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
      if (bucket.geos.length > 1) {
        for (const g of bucket.geos) g.dispose();
      }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

function buildStorefront(
  spec: StorefrontSpec,
  mats: AlleyMaterials,
  lanternMounts: LanternMountPoint[],
  norenCurtains: Array<{ mesh: THREE.Mesh; baseRotX: number; phase: number }>,
  index: number,
): { body: THREE.Group; eave: THREE.Group } {
  const baseY = Math.min(
    getAlleyElevation(spec.zCenter - spec.length * 0.42),
    getAlleyElevation(spec.zCenter + spec.length * 0.42),
  );
  const topGroundY = Math.max(
    getAlleyElevation(spec.zCenter - spec.length * 0.42),
    getAlleyElevation(spec.zCenter + spec.length * 0.42),
  );

  const inward = -spec.side;
  const wallFaceX = spec.side * WALL_FACE_X;
  const bodyCenterX = wallFaceX - inward * (BUILDING_DEPTH * 0.5);

  const body = new THREE.Group();
  body.name = spec.id;
  const bodyBatch = new MaterialBatcher();

  const plasterMat = spec.plaster === 'dark' ? mats.plasterDark : mats.plasterSlate;
  const windowMat =
    spec.lit === 'warm' ? mats.shojiWarm : spec.lit === 'amber' ? mats.shojiAmber : mats.shojiDim;

  const groundFloorH = 3.15 + (topGroundY - baseY) * 0.35;
  const secondFloorH = spec.height - groundFloorH;

  // 1. Stone foundation plinth extending solidly down to the terrain base
  const plinthH = 0.62;
  const plinthBottom = Math.min(baseY - 0.35, -0.42);
  const plinthTop = baseY + plinthH;
  bodyBatch.addBox(
    BUILDING_DEPTH + 0.08,
    plinthTop - plinthBottom,
    spec.length - 0.04,
    bodyCenterX,
    (plinthTop + plinthBottom) * 0.5,
    spec.zCenter,
    mats.wetStoneCurb,
  );

  // 2. Main ground-floor weathered timber storefront core
  bodyBatch.addBox(
    BUILDING_DEPTH - 0.12,
    groundFloorH,
    spec.length - 0.06,
    bodyCenterX - inward * 0.06,
    baseY + plinthH + groundFloorH * 0.5 - 0.1,
    spec.zCenter,
    mats.darkTimber,
  );

  // 3. Second-story aged plaster body
  bodyBatch.addBox(
    BUILDING_DEPTH - 0.08,
    secondFloorH,
    spec.length - 0.06,
    bodyCenterX - inward * 0.04,
    baseY + plinthH + groundFloorH + secondFloorH * 0.5 - 0.12,
    spec.zCenter,
    plasterMat,
  );

  // 4. Heavy vertical timber posts & horizontal beams articulating the facade
  const postCount = 4;
  for (let i = 0; i < postCount; i++) {
    const t = i / (postCount - 1) - 0.5;
    const pz = spec.zCenter + t * (spec.length - 0.24);
    bodyBatch.addBox(
      0.16,
      spec.height + 0.2,
      0.16,
      wallFaceX - inward * 0.02,
      baseY + (spec.height + 0.2) * 0.5,
      pz,
      mats.charredTimber,
    );
  }
  const beamYs = [baseY + plinthH + 0.05, baseY + groundFloorH - 0.05, baseY + spec.height - 0.1];
  for (const by of beamYs) {
    bodyBatch.addBox(
      0.18,
      0.16,
      spec.length - 0.04,
      wallFaceX - inward * 0.01,
      by,
      spec.zCenter,
      mats.charredTimber,
    );
  }

  // 5. Shoji window (with dark timber waist wainscot underneath for authentic historic storefront proportions)
  const winW = spec.length * 0.42;
  const winH = 1.48;
  const winZ = spec.zCenter - spec.length * 0.17;
  const winY = baseY + plinthH + 1.18;

  // Dark weathered timber wainscot kick-panel below the shoji window
  bodyBatch.addBox(
    0.09,
    0.58,
    winW + 0.12,
    wallFaceX - inward * 0.02,
    baseY + plinthH + 0.28,
    winZ,
    mats.darkTimber,
  );

  bodyBatch.addBox(0.06, winH, winW, wallFaceX - inward * 0.08, winY, winZ, windowMat, false, false);
  bodyBatch.addBox(0.18, 0.09, winW + 0.18, wallFaceX + inward * 0.01, winY - winH * 0.5 - 0.03, winZ, mats.charredTimber);
  bodyBatch.addBox(0.16, 0.09, winW + 0.18, wallFaceX + inward * 0.01, winY + winH * 0.5 + 0.03, winZ, mats.charredTimber);

  const slatCount = 7;
  for (let s = 0; s < slatCount; s++) {
    const st = (s / (slatCount - 1) - 0.5) * (winW - 0.12);
    bodyBatch.addBox(0.045, winH, 0.032, wallFaceX - inward * 0.03, winY, winZ + st, mats.charredTimber, false, true);
  }
  for (const hy of [-0.36, 0.0, 0.36]) {
    bodyBatch.addBox(0.04, 0.028, winW, wallFaceX - inward * 0.03, winY + hy, winZ, mats.charredTimber, false, true);
  }

  // Shop doorway with solid lower timber kick-panel
  const doorW = 1.32;
  const doorH = 2.18;
  const doorZ = spec.zCenter + spec.length * 0.24;
  const doorY = baseY + plinthH * 0.35 + doorH * 0.5;
  bodyBatch.addBox(0.06, doorH - 0.72, doorW, wallFaceX - inward * 0.1, doorY + 0.36, doorZ, windowMat, false, false);
  bodyBatch.addBox(0.08, 0.76, doorW, wallFaceX - inward * 0.05, doorY - doorH * 0.5 + 0.38, doorZ, mats.darkTimber);
  for (let d = -2; d <= 2; d++) {
    bodyBatch.addBox(
      0.045,
      doorH,
      0.032,
      wallFaceX - inward * 0.05,
      doorY,
      doorZ + d * (doorW * 0.21),
      mats.charredTimber,
      false,
      true,
    );
  }

  // 6. Hanging doorway noren curtain (pushed cleanly forward, gently bowed fabric silhouette)
  if (spec.noren !== 'none') {
    const norenMat =
      spec.noren === 'indigo'
        ? mats.norenIndigo
        : spec.noren === 'burgundy'
          ? mats.norenBurgundy
          : mats.norenCharcoal;
    const rodY = doorY + doorH * 0.5 - 0.08;
    const norenX = wallFaceX + inward * 0.13;
    bodyBatch.addBox(0.03, 0.03, doorW + 0.16, norenX, rodY, doorZ, mats.patinatedIron, false, false);
    const panelCount = 3;
    const panelW = (doorW - 0.08) / panelCount;
    const panelH = 0.64;
    for (let p = 0; p < panelCount; p++) {
      const pz = doorZ + (p - 1) * (panelW + 0.03);
      const panelGeo = new THREE.PlaneGeometry(panelW, panelH, 2, 4);
      // Slight gentle cloth curve so panels catch warm sidelight naturally
      const posAttr = panelGeo.attributes.position as THREE.BufferAttribute;
      for (let v = 0; v < posAttr.count; v++) {
        const ly = posAttr.getY(v);
        const normY = (panelH * 0.5 - ly) / panelH; // 0 at top, 1 at bottom
        posAttr.setZ(v, Math.sin(normY * Math.PI) * 0.014);
      }
      panelGeo.computeVertexNormals();
      panelGeo.translate(0, -panelH * 0.5, 0);
      const panel = new THREE.Mesh(panelGeo, norenMat);
      panel.position.set(norenX, rodY - 0.01, pz);
      panel.rotation.y = spec.side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5;
      panel.castShadow = false;
      panel.receiveShadow = true;
      body.add(panel);
      norenCurtains.push({
        mesh: panel,
        baseRotX: 0,
        phase: index * 1.37 + p * 0.65,
      });
    }
  }

  // 7. Second-story shuttered timber windows & optional narrow wooden balcony
  const upperWinY = baseY + plinthH + groundFloorH + secondFloorH * 0.45;
  const upperWinW = spec.length * 0.52;
  const upperWinH = 1.28;
  const upperWindowMat = spec.lit === 'warm' && index % 2 === 0 ? mats.shojiAmber : mats.shojiDim;
  bodyBatch.addBox(0.06, upperWinH, upperWinW, wallFaceX - inward * 0.06, upperWinY, spec.zCenter, upperWindowMat, false, false);
  bodyBatch.addBox(0.14, 0.08, upperWinW + 0.16, wallFaceX + inward * 0.01, upperWinY + upperWinH * 0.5 + 0.02, spec.zCenter, mats.charredTimber);
  bodyBatch.addBox(0.14, 0.08, upperWinW + 0.16, wallFaceX + inward * 0.01, upperWinY - upperWinH * 0.5 - 0.02, spec.zCenter, mats.charredTimber);
  for (let u = -2; u <= 2; u++) {
    bodyBatch.addBox(
      0.04,
      upperWinH,
      0.032,
      wallFaceX - inward * 0.02,
      upperWinY,
      spec.zCenter + u * (upperWinW * 0.22),
      mats.charredTimber,
      false,
      true,
    );
  }

  if (spec.hasBalcony) {
    const balY = upperWinY - upperWinH * 0.5 - 0.1;
    const balW = upperWinW + 0.6;
    bodyBatch.addBox(0.2, 0.07, balW, wallFaceX + inward * 0.08, balY, spec.zCenter, mats.charredTimber);
    bodyBatch.addBox(0.06, 0.06, balW, wallFaceX + inward * 0.15, balY + 0.62, spec.zCenter, mats.charredTimber);
    const balPosts = 9;
    for (let b = 0; b < balPosts; b++) {
      const bz = spec.zCenter + (b / (balPosts - 1) - 0.5) * (balW - 0.12);
      bodyBatch.addBox(0.035, 0.6, 0.035, wallFaceX + inward * 0.15, balY + 0.31, bz, mats.darkTimber, false, true);
    }
  }

  // 8. Vertical dark iron rainwater downspout
  const pipeZ = spec.zCenter + (spec.length * 0.5 - 0.18);
  const pipeGeo = new THREE.CylinderGeometry(0.036, 0.036, spec.height, 8);
  pipeGeo.translate(wallFaceX + inward * 0.05, baseY + spec.height * 0.5, pipeZ);
  bodyBatch.addGeo(pipeGeo, mats.patinatedIron, false, true);

  // 9. Small wooden vertical shop signboard plaque
  const signZ = spec.zCenter - spec.length * 0.41;
  bodyBatch.addBox(0.06, 1.05, 0.28, wallFaceX + inward * 0.06, baseY + plinthH + 1.55, signZ, mats.darkTimber);
  bodyBatch.addBox(0.02, 0.92, 0.21, wallFaceX + inward * 0.095, baseY + plinthH + 1.55, signZ, mats.shojiAmber, false, false);

  bodyBatch.flushTo(body);
  setStagecraftMeta(body, {
    role: 'support',
    relation: { kind: 'embeddedIn', targetName: 'alley_cobble_ground', depth: 0.35 },
  });

  // === SEPARATE OVERHANGING EAVES & AWNINGS GROUP ===
  const eave = new THREE.Group();
  eave.name = `${spec.id}_eaves`;
  const eaveBatch = new MaterialBatcher();

  const awningProj = 0.98;
  const awningHighY = baseY + groundFloorH + 0.22;
  const awningLowY = awningHighY - 0.38;
  const awningMidY = (awningHighY + awningLowY) * 0.5;
  const awningPitch = Math.atan2(awningHighY - awningLowY, awningProj);
  const awningSlopeLen = Math.hypot(awningProj, awningHighY - awningLowY) + 0.08;
  const awningRotZ = spec.side === -1 ? -awningPitch : awningPitch;

  // Tiled upper roof deck
  eaveBatch.addBox(
    awningSlopeLen,
    0.08,
    spec.length + 0.08,
    wallFaceX + inward * (awningProj * 0.48),
    awningMidY + 0.02,
    spec.zCenter,
    mats.roofTile,
    true,
    true,
    awningRotZ,
  );
  // Dark charred timber underside soffit so awnings read rich dark timber from below!
  eaveBatch.addBox(
    awningSlopeLen - 0.04,
    0.045,
    spec.length + 0.04,
    wallFaceX + inward * (awningProj * 0.47),
    awningMidY - 0.03,
    spec.zCenter,
    mats.charredTimber,
    false,
    true,
    awningRotZ,
  );

  const dripX = wallFaceX + inward * (awningProj - 0.02);
  eaveBatch.addBox(0.07, 0.13, spec.length + 0.1, dripX, awningLowY - 0.04, spec.zCenter, mats.charredTimber);
  eaveBatch.addBox(0.06, 0.06, spec.length + 0.12, dripX + inward * 0.05, awningLowY - 0.08, spec.zCenter, mats.patinatedIron, false, false);

  const rafterCount = 6;
  for (let r = 0; r < rafterCount; r++) {
    const rz = spec.zCenter + (r / (rafterCount - 1) - 0.5) * (spec.length - 0.3);
    eaveBatch.addBox(
      awningSlopeLen - 0.06,
      0.07,
      0.065,
      wallFaceX + inward * (awningProj * 0.45),
      awningMidY - 0.075,
      rz,
      mats.charredTimber,
      false,
      true,
      awningRotZ,
    );
  }

  // Upper dramatic overhanging tiled roof eave
  const upperProj = 1.18;
  const upperHighY = baseY + spec.height + 0.55;
  const upperLowY = baseY + spec.height - 0.18;
  const upperMidY = (upperHighY + upperLowY) * 0.5;
  const upperPitch = Math.atan2(upperHighY - upperLowY, upperProj + 1.4);
  const upperSlopeLen = Math.hypot(upperProj + 1.6, upperHighY - upperLowY);
  const upperRotZ = spec.side === -1 ? -upperPitch : upperPitch;

  eaveBatch.addBox(
    upperSlopeLen,
    0.13,
    spec.length + 0.18,
    wallFaceX + inward * (upperProj * 0.5 - 0.55),
    upperMidY,
    spec.zCenter,
    mats.roofTile,
    true,
    true,
    upperRotZ,
  );
  eaveBatch.addBox(
    0.09,
    0.16,
    spec.length + 0.2,
    wallFaceX + inward * (upperProj - 0.06),
    upperLowY + 0.08,
    spec.zCenter,
    mats.charredTimber,
  );

  eaveBatch.flushTo(eave);

  const warmVariants: Array<'gold' | 'amber' | 'vermilion'> = ['gold', 'amber', 'vermilion'];
  const styles: Array<'tall' | 'oval' | 'gourd'> = ['oval', 'tall', 'gourd'];
  const mountX = wallFaceX + inward * (awningProj - 0.22);
  const mountY = awningLowY - 0.09;

  for (let l = 0; l < spec.lanternCount; l++) {
    const frac = spec.lanternCount === 1 ? 0 : (l / (spec.lanternCount - 1) - 0.5) * 0.56;
    const mz = spec.zCenter + frac * spec.length;
    lanternMounts.push({
      position: new THREE.Vector3(mountX, mountY, mz),
      side: spec.side,
      warmVariant: warmVariants[(index + l) % warmVariants.length],
      style: styles[(index * 2 + l) % styles.length],
      hasPointLight:
        (spec.id === 'shop_L1_upper' && l === 0) ||
        (spec.id === 'shop_R1_upper' && l === 1) ||
        (spec.id === 'shop_L2_mid' && l === 1) ||
        (spec.id === 'shop_R2_mid' && l === 0) ||
        (spec.id === 'shop_L3_lowerMid' && l === 1) ||
        (spec.id === 'shop_R4_bottom' && l === 0),
    });
  }

  setStagecraftMeta(eave, { role: 'support', allowFloat: true, allowOverlap: true });
  return { body, eave };
}

function buildOverheadWires(
  mats: AlleyMaterials,
  lanternMounts: LanternMountPoint[],
): THREE.Group {
  const wiresGroup = new THREE.Group();
  wiresGroup.name = 'alley_overhead_wires';
  const batch = new MaterialBatcher();

  const wireSpans: Array<{ zA: number; zB: number; yOffset: number; sag: number; radius: number }> = [
    { zA: 4.2, zB: 3.6, yOffset: 5.5, sag: 0.42, radius: 0.012 },
    { zA: 3.9, zB: 4.4, yOffset: 5.75, sag: 0.35, radius: 0.01 },
    { zA: -0.6, zB: -1.4, yOffset: 5.3, sag: 0.48, radius: 0.012 },
    { zA: -1.2, zB: -0.4, yOffset: 5.6, sag: 0.38, radius: 0.01 },
    { zA: -6.0, zB: -6.6, yOffset: 5.2, sag: 0.45, radius: 0.012 },
    { zA: -11.4, zB: -12.0, yOffset: 5.1, sag: 0.44, radius: 0.012 },
  ];

  for (const w of wireSpans) {
    const yA = getAlleyElevation(w.zA) + w.yOffset;
    const yB = getAlleyElevation(w.zB) + w.yOffset;
    const p0 = new THREE.Vector3(-WALL_FACE_X, yA, w.zA);
    const p1 = new THREE.Vector3(0, (yA + yB) * 0.5 - w.sag, (w.zA + w.zB) * 0.5);
    const p2 = new THREE.Vector3(WALL_FACE_X, yB, w.zB);
    const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
    batch.addGeo(new THREE.TubeGeometry(curve, 14, w.radius, 5, false), mats.patinatedIron, false, false);
  }

  // Timber entry arch beam at z = +0.6
  const archZ = 0.6;
  const crossY = getAlleyElevation(archZ) + 4.35;
  batch.addBox(WALL_FACE_X * 2 + 0.2, 0.18, 0.2, 0, crossY, archZ, mats.charredTimber, true, true);
  batch.addBox(WALL_FACE_X * 2 + 0.3, 0.11, 0.28, 0, crossY + 0.16, archZ, mats.roofTile, true, true);

  // Second distant timber overhead beam at z = -11.6
  const farArchZ = -11.6;
  const farCrossY = getAlleyElevation(farArchZ) + 4.25;
  batch.addBox(WALL_FACE_X * 2 + 0.2, 0.16, 0.18, 0, farCrossY, farArchZ, mats.charredTimber, false, true);

  // Two centerline hanging lanterns suspended from the overhead timber beams — drops warm gold reflections right into the rain puddles!
  lanternMounts.push({
    position: new THREE.Vector3(0.05, crossY - 0.1, archZ),
    side: -1,
    warmVariant: 'gold',
    style: 'oval',
    hasPointLight: false,
  });
  lanternMounts.push({
    position: new THREE.Vector3(-0.04, farCrossY - 0.09, farArchZ),
    side: 1,
    warmVariant: 'vermilion',
    style: 'gourd',
    hasPointLight: false,
  });

  batch.flushTo(wiresGroup);
  setStagecraftMeta(wiresGroup, { role: 'support', allowFloat: true, allowOverlap: true });
  return wiresGroup;
}

function buildDistantNeonStreet(
  mats: AlleyMaterials,
): { group: THREE.Group; neonLights: THREE.PointLight[] } {
  const group = new THREE.Group();
  group.name = 'distant_neon_cross_street';
  const batch = new MaterialBatcher();
  const neonLights: THREE.PointLight[] = [];

  const farZ = -26.5;

  const bldgs: Array<{ x: number; w: number; h: number; d: number; z: number; mat: THREE.Material }> = [
    { x: -8.5, w: 6.8, h: 10.5, d: 4.5, z: farZ + 0.6, mat: mats.plasterSlate },
    { x: -2.2, w: 5.4, h: 11.8, d: 4.5, z: farZ, mat: mats.plasterDark },
    { x: 3.1, w: 5.0, h: 9.8, d: 4.5, z: farZ + 0.4, mat: mats.plasterSlate },
    { x: 9.0, w: 6.4, h: 11.0, d: 4.5, z: farZ + 0.8, mat: mats.plasterDark },
  ];

  for (const b of bldgs) {
    batch.addBox(b.w, b.h, b.d, b.x, b.h * 0.5 - 0.25, b.z, b.mat, false, true);
    batch.addBox(b.w + 0.2, 0.25, b.d + 0.2, b.x, b.h - 0.25, b.z, mats.charredTimber, false, false);
    for (let row = 0; row < 3; row++) {
      for (let col = -1; col <= 1; col++) {
        const wy = 2.6 + row * 2.2;
        if (wy > b.h - 1.2) continue;
        const wx = b.x + col * (b.w * 0.26);
        const wMat = (row + col + Math.round(b.x)) % 4 === 0 ? mats.shojiAmber : mats.shojiDim;
        batch.addBox(0.85, 1.15, 0.08, wx, wy, b.z + b.d * 0.5 + 0.02, wMat, false, false);
      }
    }
  }

  // Distant CYAN vertical neon sign
  const cyanX = -1.55;
  const cyanZ = farZ + 2.45;
  batch.addBox(0.76, 3.2, 0.16, cyanX, 3.7, cyanZ, mats.patinatedIron, false, false);
  batch.addBox(0.06, 3.05, 0.06, cyanX - 0.32, 3.7, cyanZ + 0.1, mats.neonCyan, false, false);
  batch.addBox(0.06, 3.05, 0.06, cyanX + 0.32, 3.7, cyanZ + 0.1, mats.neonCyan, false, false);
  batch.addBox(0.7, 0.06, 0.06, cyanX, 5.2, cyanZ + 0.1, mats.neonCyan, false, false);
  batch.addBox(0.7, 0.06, 0.06, cyanX, 2.2, cyanZ + 0.1, mats.neonCyan, false, false);
  for (let k = 0; k < 4; k++) {
    const ky = 2.72 + k * 0.64;
    batch.addBox(0.4, 0.055, 0.055, cyanX, ky, cyanZ + 0.11, mats.neonCyan, false, false);
    if (k % 2 === 0) {
      batch.addBox(0.055, 0.44, 0.055, cyanX, ky + 0.14, cyanZ + 0.11, mats.neonCyan, false, false);
    }
  }

  // Distant MAGENTA horizontal + vertical neon sign
  const magX = 1.75;
  const magZ = farZ + 2.75;
  batch.addBox(2.25, 0.74, 0.16, magX, 4.35, magZ, mats.patinatedIron, false, false);
  batch.addBox(2.1, 0.06, 0.06, magX, 4.66, magZ + 0.1, mats.neonMagenta, false, false);
  batch.addBox(2.1, 0.06, 0.06, magX, 4.04, magZ + 0.1, mats.neonMagenta, false, false);
  batch.addBox(0.06, 0.64, 0.06, magX - 1.02, 4.35, magZ + 0.1, mats.neonMagenta, false, false);
  batch.addBox(0.06, 0.64, 0.06, magX + 1.02, 4.35, magZ + 0.1, mats.neonMagenta, false, false);
  for (let m = -2; m <= 2; m++) {
    batch.addBox(0.18, 0.28, 0.055, magX + m * 0.36, 4.35, magZ + 0.11, mats.neonMagenta, false, false);
  }
  batch.addBox(0.5, 1.9, 0.14, 2.55, 2.1, magZ + 0.05, mats.patinatedIron, false, false);
  batch.addBox(0.055, 1.75, 0.055, 2.38, 2.1, magZ + 0.14, mats.neonMagenta, false, false);
  batch.addBox(0.055, 1.75, 0.055, 2.72, 2.1, magZ + 0.14, mats.neonMagenta, false, false);

  // Low cyan neon bar near ground to stretch across the bottom plaza rain puddle
  batch.addBox(0.9, 0.2, 0.2, -0.15, 2.3, farZ + 2.35, mats.neonCyan, false, false);

  batch.flushTo(group);

  const cyanLight = new THREE.PointLight('#14d8ff', 24.0, 25.0, 1.65);
  cyanLight.position.set(-2.0, 3.5, -21.0);
  group.add(cyanLight);
  neonLights.push(cyanLight);

  const magentaLight = new THREE.PointLight('#f8309e', 22.0, 24.0, 1.65);
  magentaLight.position.set(2.2, 3.7, -20.8);
  group.add(magentaLight);
  neonLights.push(magentaLight);

  setStagecraftMeta(group, {
    role: 'support',
    relation: { kind: 'embeddedIn', targetName: 'alley_cobble_ground', depth: 0.25 },
  });
  return { group, neonLights };
}

export function buildAlleyArchitecture(mats: AlleyMaterials): AlleyArchitectureResult {
  const group = new THREE.Group();
  group.name = 'alley_architecture';

  const heroMidGroup = new THREE.Group();
  heroMidGroup.name = 'alley_hero_corridor';
  group.add(heroMidGroup);

  const colliders: THREE.Object3D[] = [];
  const lanternMounts: LanternMountPoint[] = [];
  const norenCurtains: Array<{ mesh: THREE.Mesh; baseRotX: number; phase: number }> = [];

  for (let i = 0; i < STOREFRONTS.length; i++) {
    const spec = STOREFRONTS[i];
    const { body, eave } = buildStorefront(spec, mats, lanternMounts, norenCurtains, i);

    if (spec.isHeroBay) {
      heroMidGroup.add(body);
      heroMidGroup.add(eave);
    } else {
      group.add(body);
      group.add(eave);
    }
    colliders.push(body);
  }

  const wires = buildOverheadWires(mats, lanternMounts);
  group.add(wires);

  const distant = buildDistantNeonStreet(mats);
  group.add(distant.group);
  colliders.push(distant.group);

  return {
    group,
    heroMidGroup,
    colliders,
    lanternMounts,
    norenCurtains,
    neonLights: distant.neonLights,
  };
}
