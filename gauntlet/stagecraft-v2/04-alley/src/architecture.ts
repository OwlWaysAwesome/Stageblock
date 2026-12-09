import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setStagecraftMeta } from '@stagecraft/layout';
import type { AlleyMaterials } from './textures';

export interface ArchitectureHandle {
  heroRoot: THREE.Group;
  foregroundGroup: THREE.Group;
  backdropGroup: THREE.Group;
  wallColliders: THREE.Object3D[];
  lanternCenters: THREE.Vector3[];
  update(elapsed: number): void;
  dispose(): void;
}

interface StorefrontSpec {
  side: -1 | 1;
  zCenter: number;
  lengthZ: number;
  floorY: number;
  wallHeight: number;
  hasBalcony: boolean;
  hasNoren: boolean;
  norenStyle: 'indigo' | 'burgundy';
  lanternColors: Array<'red' | 'amber' | 'gold'>;
  signOffsetZ?: number;
}

interface LanternInstanceData {
  pivot: THREE.Vector3;
  cordLen: number;
  small: boolean;
  colorKey: 'red' | 'amber' | 'gold';
  freqX: number;
  freqZ: number;
  ampX: number;
  ampZ: number;
  phase: number;
}

interface NorenFlapData {
  pivot: THREE.Vector3;
  flapW: number;
  flapH: number;
  style: 'indigo' | 'burgundy';
  freq: number;
  amp: number;
  phase: number;
}

/**
 * Helper that collects transformed BufferGeometries keyed by material and merges each bucket
 * into a single static Mesh, slashing draw calls while preserving exact PBR UVs & normals.
 */
class StaticMeshBatcher {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private castShadowMap = new Map<THREE.Material, boolean>();
  private receiveShadowMap = new Map<THREE.Material, boolean>();

  add(
    rawGeo: THREE.BufferGeometry,
    material: THREE.Material,
    matrix: THREE.Matrix4,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
    g.applyMatrix4(matrix);
    // Keep only position, normal, uv so mergeGeometries never mismatches attributes
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    let list = this.buckets.get(material);
    if (!list) {
      list = [];
      this.buckets.set(material, list);
      this.castShadowMap.set(material, castShadow);
      this.receiveShadowMap.set(material, receiveShadow);
    } else {
      if (castShadow) this.castShadowMap.set(material, true);
      if (receiveShadow) this.receiveShadowMap.set(material, true);
    }
    list.push(g);
  }

  addBox(
    w: number,
    h: number,
    d: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    this.add(geo, material, m, castShadow, receiveShadow);
    geo.dispose();
  }

  addCylinder(
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
    castShadow = false,
    receiveShadow = true,
  ): void {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    this.add(geo, material, m, castShadow, receiveShadow);
    geo.dispose();
  }

  flush(parent: THREE.Object3D, namePrefix: string, trackedGeos: THREE.BufferGeometry[]): void {
    let idx = 0;
    for (const [mat, list] of this.buckets.entries()) {
      if (list.length === 0) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      trackedGeos.push(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${namePrefix}_${mat.name || idx}`;
      mesh.castShadow = this.castShadowMap.get(mat) ?? true;
      mesh.receiveShadow = this.receiveShadowMap.get(mat) ?? true;
      parent.add(mesh);
      idx++;
    }
    this.buckets.clear();
  }
}

function createLanternBodyGeometry(radius: number, height: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = (t - 0.5) * height;
    const arch = Math.sin(t * Math.PI);
    const rib = 1.0 + 0.032 * Math.sin(t * Math.PI * 12);
    const r = Math.max(0.018, radius * Math.pow(arch, 0.54) * rib);
    pts.push(new THREE.Vector2(r, y));
  }
  return new THREE.LatheGeometry(pts, 18);
}

/**
 * Builds one merged dark-metal lantern frame (suspension cord + top/bottom caps + rib bands)
 * with origin at the top pivot (y = 0) so swinging lanterns can be instanced in 1 draw call.
 */
function createLanternFrameGeometry(
  radius: number,
  height: number,
  cordLen: number,
  withBands: boolean,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pushPart = (g: THREE.BufferGeometry, y: number, rotX = 0) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (rotX !== 0) nonIdx.rotateX(rotX);
    nonIdx.translate(0, y, 0);
    for (const k of Object.keys(nonIdx.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') nonIdx.deleteAttribute(k);
    }
    parts.push(nonIdx);
    g.dispose();
  };

  pushPart(new THREE.CylinderGeometry(0.006, 0.006, cordLen, 6), -cordLen * 0.5);
  const bodyY = -cordLen - height * 0.5 - 0.015;
  const capR = radius * 0.5;
  pushPart(new THREE.CylinderGeometry(capR, capR, 0.032, 12), bodyY + height * 0.5 + 0.012);
  pushPart(new THREE.CylinderGeometry(capR, capR, 0.032, 12), bodyY - height * 0.5 - 0.012);

  if (withBands) {
    pushPart(new THREE.TorusGeometry(radius * 0.96, 0.006, 6, 16), bodyY + height * 0.21, Math.PI / 2);
    pushPart(new THREE.TorusGeometry(radius * 0.96, 0.006, 6, 16), bodyY - height * 0.21, Math.PI / 2);
  }

  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function createCatenaryCableGeometry(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  sag: number,
  radius = 0.011,
): THREE.TubeGeometry {
  const points: THREE.Vector3[] = [];
  const segs = 12;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = new THREE.Vector3().lerpVectors(p0, p1, t);
    p.y -= Math.sin(t * Math.PI) * sag;
    points.push(p);
  }
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, 14, radius, 6, false);
}

export function createAlleyArchitecture(materials: AlleyMaterials): ArchitectureHandle {
  const heroRoot = new THREE.Group();
  heroRoot.name = 'alley_hero_root';

  const foregroundGroup = new THREE.Group();
  foregroundGroup.name = 'alley_foreground_storefronts';

  const backdropGroup = new THREE.Group();
  backdropGroup.name = 'alley_distant_backdrop';

  const wallColliders: THREE.Object3D[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const lanterns: LanternInstanceData[] = [];
  const norenFlaps: NorenFlapData[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  function appendStorefront(
    spec: StorefrontSpec,
    wallBatch: StaticMeshBatcher,
    eaveBatch: StaticMeshBatcher,
  ): void {
    const s = spec.side;
    const facadeX = s * 2.46;
    const depthX = 1.76;
    const centerX = s * (2.46 + depthX * 0.5);
    const alleyDir = -s;

    const groundH = 2.6;
    const upperH = Math.max(1.1, spec.wallHeight - groundH);
    const plinthBottom = -0.15;
    const plinthTop = spec.floorY + 0.24;
    const plinthH = Math.max(0.32, plinthTop - plinthBottom);

    const zMin = spec.zCenter - (spec.lengthZ * 0.5 - 0.12);
    const zMax = spec.zCenter + (spec.lengthZ * 0.5 - 0.12);

    // 1) Stone foundation plinth
    wallBatch.addBox(
      depthX + 0.08,
      plinthH,
      spec.lengthZ,
      materials.stonePlinth,
      centerX - alleyDir * 0.02,
      plinthBottom + plinthH * 0.5,
      spec.zCenter,
    );

    // 2) Ground-floor weathered timber body
    wallBatch.addBox(
      depthX,
      groundH,
      spec.lengthZ - 0.04,
      materials.darkTimber,
      centerX,
      spec.floorY + 0.22 + groundH * 0.5,
      spec.zCenter,
    );

    // 3) Second-floor dark weathered plaster body
    wallBatch.addBox(
      depthX - 0.08,
      upperH,
      spec.lengthZ - 0.08,
      materials.agedPlaster,
      centerX - alleyDir * 0.04,
      spec.floorY + 0.22 + groundH + upperH * 0.5,
      spec.zCenter,
    );

    // 4) Structural timber corner posts & horizontal beams
    const postCount = Math.max(3, Math.round(spec.lengthZ / 1.8) + 1);
    for (let i = 0; i < postCount; i++) {
      const pz = THREE.MathUtils.lerp(zMin, zMax, i / (postCount - 1));
      wallBatch.addBox(
        0.14,
        spec.wallHeight + 0.22,
        0.14,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.03,
        spec.floorY + (spec.wallHeight + 0.22) * 0.5,
        pz,
      );
    }

    for (const by of [
      spec.floorY + 0.24,
      spec.floorY + 2.34,
      spec.floorY + 2.8,
      spec.floorY + spec.wallHeight + 0.1,
    ]) {
      wallBatch.addBox(
        0.16,
        0.14,
        spec.lengthZ + 0.02,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.04,
        by,
        spec.zCenter,
      );
    }

    // 5) Ground-floor glowing Shoji sliding doors + muntin lattice
    const doorW = Math.min(1.78, spec.lengthZ * 0.4);
    const doorH = 2.0;
    const doorZ = spec.zCenter - spec.lengthZ * 0.18;

    wallBatch.addBox(
      0.05,
      doorH,
      doorW,
      materials.shojiWarm,
      facadeX + alleyDir * 0.015,
      spec.floorY + 0.28 + doorH * 0.5,
      doorZ,
      0,
      0,
      0,
      false,
      false,
    );

    const vBars = 6;
    for (let i = 0; i < vBars; i++) {
      const bz = doorZ - doorW * 0.5 + (i / (vBars - 1)) * doorW;
      wallBatch.addBox(
        0.04,
        doorH,
        0.028,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.048,
        spec.floorY + 0.28 + doorH * 0.5,
        bz,
        0,
        0,
        0,
        false,
        true,
      );
    }
    const hBars = 5;
    for (let i = 0; i < hBars; i++) {
      const by = spec.floorY + 0.36 + (i / (hBars - 1)) * (doorH - 0.16);
      wallBatch.addBox(
        0.04,
        0.028,
        doorW,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.048,
        by,
        doorZ,
        0,
        0,
        0,
        false,
        true,
      );
    }

    // Koushi slatted timber lattice window beside doorway
    const winW = Math.min(1.58, spec.lengthZ * 0.32);
    const winH = 1.2;
    const winZ = spec.zCenter + spec.lengthZ * 0.24;
    const winY = spec.floorY + 1.46;

    wallBatch.addBox(
      0.04,
      winH - 0.08,
      winW - 0.08,
      materials.shojiDim,
      facadeX + alleyDir * 0.015,
      winY,
      winZ,
      0,
      0,
      0,
      false,
      false,
    );

    const slatCount = 11;
    for (let i = 0; i < slatCount; i++) {
      const sz = winZ - winW * 0.46 + (i / (slatCount - 1)) * (winW * 0.92);
      wallBatch.addBox(
        0.048,
        winH,
        0.03,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.056,
        winY,
        sz,
        0,
        0,
        0,
        false,
        true,
      );
    }

    wallBatch.addBox(
      0.16,
      0.06,
      winW + 0.12,
      materials.weatheredTrim,
      facadeX + alleyDir * 0.07,
      winY - winH * 0.5 - 0.03,
      winZ,
    );

    // 6) Optional swaying Noren doorway curtain (instanced)
    if (spec.hasNoren) {
      const rodY = spec.floorY + 2.24;
      eaveBatch.addCylinder(
        0.018,
        0.018,
        doorW + 0.14,
        8,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.14,
        rodY,
        doorZ,
        Math.PI / 2,
        0,
        0,
      );

      const flaps = 3;
      const flapW = (doorW - 0.08) / flaps - 0.035;
      const flapH = 0.62;
      for (let f = 0; f < flaps; f++) {
        const fz = doorZ - doorW * 0.5 + 0.04 + (f + 0.5) * ((doorW - 0.08) / flaps);
        norenFlaps.push({
          pivot: new THREE.Vector3(facadeX + alleyDir * 0.14, rodY, fz),
          flapW,
          flapH,
          style: spec.norenStyle,
          freq: 1.5 + f * 0.25,
          amp: 0.055,
          phase: spec.zCenter * 0.7 + f * 1.1,
        });
      }
    }

    // 7) Ground-floor overhanging tiled eave awning (hisashi) + rafters + gutter + downspout
    // Placed in eaveBatch (elevated y >= 2.1m) so its AABB stays well above ground-level sidewalk props!
    const eaveOverhang = 0.98;
    const eaveSlope = 0.27;
    const eaveLen = Math.hypot(eaveOverhang, eaveOverhang * Math.tan(eaveSlope)) + 0.18;
    const eaveRootY = spec.floorY + 2.78;
    const eaveTipX = facadeX + alleyDir * eaveOverhang;
    const eaveTipY = eaveRootY - eaveOverhang * Math.tan(eaveSlope);

    eaveBatch.addBox(
      eaveLen,
      0.11,
      spec.lengthZ + 0.04,
      materials.roofTile,
      (facadeX + eaveTipX) * 0.5,
      (eaveRootY + eaveTipY) * 0.5 + 0.04,
      spec.zCenter,
      0,
      0,
      s * eaveSlope,
    );

    const rafterCount = Math.max(6, Math.round(spec.lengthZ / 0.55));
    for (let i = 0; i < rafterCount; i++) {
      const rz = THREE.MathUtils.lerp(zMin, zMax, i / (rafterCount - 1));
      eaveBatch.addBox(
        eaveLen - 0.06,
        0.065,
        0.055,
        materials.weatheredTrim,
        (facadeX + eaveTipX) * 0.5,
        (eaveRootY + eaveTipY) * 0.5 - 0.035,
        rz,
        0,
        0,
        s * eaveSlope,
        false,
        true,
      );
    }

    eaveBatch.addBox(
      0.08,
      0.09,
      spec.lengthZ + 0.02,
      materials.weatheredTrim,
      eaveTipX - alleyDir * 0.12,
      eaveTipY - 0.05,
      spec.zCenter,
      0,
      0,
      0,
      false,
      true,
    );

    eaveBatch.addBox(
      0.07,
      0.06,
      spec.lengthZ + 0.04,
      materials.darkMetal,
      eaveTipX + alleyDir * 0.02,
      eaveTipY - 0.01,
      spec.zCenter,
      0,
      0,
      0,
      false,
      true,
    );

    const spoutH = eaveTipY - spec.floorY + 0.08;
    wallBatch.addCylinder(
      0.032,
      0.032,
      spoutH,
      8,
      materials.darkMetal,
      facadeX + alleyDir * 0.08,
      spec.floorY - 0.04 + spoutH * 0.5,
      zMin + 0.04,
    );

    for (const bz of [zMin + 0.12, zMax - 0.12]) {
      eaveBatch.addBox(
        0.68,
        0.07,
        0.07,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.34,
        eaveTipY - 0.24,
        bz,
        0,
        0,
        -s * 0.68,
        false,
        true,
      );
    }

    // 8) Second-floor shoji window + wooden lattice + optional balcony rail
    const upWinW = Math.min(2.05, spec.lengthZ * 0.5);
    const upWinH = Math.min(0.96, upperH * 0.54);
    const upWinY = spec.floorY + 0.22 + groundH + upperH * 0.52;

    wallBatch.addBox(
      0.05,
      upWinH,
      upWinW,
      materials.shojiDim,
      facadeX - alleyDir * 0.02,
      upWinY,
      spec.zCenter,
      0,
      0,
      0,
      false,
      false,
    );

    const upSlats = 8;
    for (let i = 0; i < upSlats; i++) {
      const uz = spec.zCenter - upWinW * 0.46 + (i / (upSlats - 1)) * (upWinW * 0.92);
      wallBatch.addBox(
        0.04,
        upWinH,
        0.028,
        materials.weatheredTrim,
        facadeX + alleyDir * 0.01,
        upWinY,
        uz,
        0,
        0,
        0,
        false,
        true,
      );
    }

    if (spec.hasBalcony) {
      const railY = spec.floorY + 3.4;
      eaveBatch.addBox(0.06, 0.06, upWinW + 0.26, materials.weatheredTrim, facadeX + alleyDir * 0.24, railY, spec.zCenter, 0, 0, 0, false, true);
      eaveBatch.addBox(0.06, 0.06, upWinW + 0.26, materials.weatheredTrim, facadeX + alleyDir * 0.24, railY - 0.42, spec.zCenter, 0, 0, 0, false, true);
      const balCount = 9;
      for (let i = 0; i < balCount; i++) {
        const bz = spec.zCenter - (upWinW + 0.14) * 0.5 + (i / (balCount - 1)) * (upWinW + 0.14);
        eaveBatch.addBox(0.032, 0.44, 0.032, materials.weatheredTrim, facadeX + alleyDir * 0.24, railY - 0.21, bz, 0, 0, 0, false, true);
      }
    }

    // 9) Upper pitched roof eave + ridge beam
    const topOverhang = 0.84;
    const topRoofLen = depthX + topOverhang + 0.18;
    const topRoofY = spec.floorY + spec.wallHeight + 0.36;
    eaveBatch.addBox(
      topRoofLen,
      0.14,
      spec.lengthZ + 0.04,
      materials.roofTile,
      centerX + alleyDir * (topOverhang * 0.42),
      topRoofY,
      spec.zCenter,
      0,
      0,
      s * 0.32,
    );

    eaveBatch.addBox(
      0.18,
      0.16,
      spec.lengthZ + 0.04,
      materials.weatheredTrim,
      centerX - alleyDir * (depthX * 0.46),
      topRoofY + 0.32,
      spec.zCenter,
    );

    // 10) Optional vertical weathered timber shop signboard
    if (spec.signOffsetZ !== undefined) {
      wallBatch.addBox(
        0.05,
        1.05,
        0.28,
        materials.darkTimber,
        facadeX + alleyDir * 0.1,
        spec.floorY + 1.55,
        spec.zCenter + spec.signOffsetZ,
      );
    }

    // 11) Queue swaying glowing paper lanterns directly under eave purlin
    const lanternCount = spec.lanternColors.length;
    for (let i = 0; i < lanternCount; i++) {
      const frac = lanternCount === 1 ? 0.5 : (i + 0.5) / lanternCount;
      const lz = THREE.MathUtils.lerp(zMin + 0.25, zMax - 0.25, frac);
      const lx = eaveTipX - alleyDir * 0.12;
      const ly = eaveTipY - 0.06;
      const cordLen = 0.24 + (i % 2) * 0.06;
      const phase = spec.zCenter * 0.9 + i * 1.7 + s * 0.8;
      lanterns.push({
        pivot: new THREE.Vector3(lx, ly, lz),
        cordLen,
        small: false,
        colorKey: spec.lanternColors[i],
        freqX: 1.05 + (Math.abs(phase) % 0.45),
        freqZ: 1.35 + ((Math.abs(phase) * 1.7) % 0.5),
        ampX: 0.028,
        ampZ: 0.048,
        phase,
      });
    }
  }

  // --- Build Batched Storefront Sections (walls & elevated eaves batched separately so eaves never overlap sidewalk props) ---
  // Foreground upper terrace framing storefronts (z in [2.62, 8.82])
  const fgLeft = new THREE.Group();
  fgLeft.name = 'storefront_upper_left';
  const fgLeftWalls = new StaticMeshBatcher();
  const fgLeftEaves = new StaticMeshBatcher();
  appendStorefront(
    {
      side: -1,
      zCenter: 5.72,
      lengthZ: 6.1,
      floorY: 1.65,
      wallHeight: 4.35,
      hasBalcony: false,
      hasNoren: false,
      norenStyle: 'indigo',
      lanternColors: ['red', 'amber'],
    },
    fgLeftWalls,
    fgLeftEaves,
  );
  fgLeftWalls.flush(fgLeft, 'fg_left_wall', geometries);
  fgLeftEaves.flush(fgLeft, 'fg_left_eave', geometries);
  setStagecraftMeta(fgLeft, { role: 'support' });
  foregroundGroup.add(fgLeft);
  wallColliders.push(fgLeft);

  const fgRight = new THREE.Group();
  fgRight.name = 'storefront_upper_right';
  const fgRightWalls = new StaticMeshBatcher();
  const fgRightEaves = new StaticMeshBatcher();
  appendStorefront(
    {
      side: 1,
      zCenter: 5.72,
      lengthZ: 6.1,
      floorY: 1.65,
      wallHeight: 4.45,
      hasBalcony: true,
      hasNoren: false,
      norenStyle: 'burgundy',
      lanternColors: ['amber', 'red'],
    },
    fgRightWalls,
    fgRightEaves,
  );
  fgRightWalls.flush(fgRight, 'fg_right_wall', geometries);
  fgRightEaves.flush(fgRight, 'fg_right_eave', geometries);
  setStagecraftMeta(fgRight, { role: 'support' });
  foregroundGroup.add(fgRight);
  wallColliders.push(fgRight);

  // Hero corridor left row (Mid + Lower combined cleanly, z in [-8.85, +2.50])
  const heroLeft = new THREE.Group();
  heroLeft.name = 'storefront_hero_left';
  const heroLeftWalls = new StaticMeshBatcher();
  const heroLeftEaves = new StaticMeshBatcher();
  appendStorefront(
    {
      side: -1,
      zCenter: 0.5,
      lengthZ: 3.92,
      floorY: 0.72,
      wallHeight: 3.85,
      hasBalcony: true,
      hasNoren: true,
      norenStyle: 'indigo',
      lanternColors: ['red', 'amber'],
      signOffsetZ: 1.35,
    },
    heroLeftWalls,
    heroLeftEaves,
  );
  appendStorefront(
    {
      side: -1,
      zCenter: -5.22,
      lengthZ: 7.22,
      floorY: 0.0,
      wallHeight: 4.5,
      hasBalcony: true,
      hasNoren: true,
      norenStyle: 'burgundy',
      lanternColors: ['red', 'amber', 'red'],
      signOffsetZ: -2.4,
    },
    heroLeftWalls,
    heroLeftEaves,
  );
  heroLeftWalls.flush(heroLeft, 'hero_left_wall', geometries);
  heroLeftEaves.flush(heroLeft, 'hero_left_eave', geometries);
  setStagecraftMeta(heroLeft, { role: 'hero' });
  heroRoot.add(heroLeft);
  wallColliders.push(heroLeft);

  // Hero corridor right row (Mid + Lower combined cleanly, z in [-8.85, +2.50])
  const heroRight = new THREE.Group();
  heroRight.name = 'storefront_hero_right';
  const heroRightWalls = new StaticMeshBatcher();
  const heroRightEaves = new StaticMeshBatcher();
  appendStorefront(
    {
      side: 1,
      zCenter: 0.5,
      lengthZ: 3.92,
      floorY: 0.72,
      wallHeight: 3.95,
      hasBalcony: false,
      hasNoren: true,
      norenStyle: 'burgundy',
      lanternColors: ['amber', 'gold'],
      signOffsetZ: -1.35,
    },
    heroRightWalls,
    heroRightEaves,
  );
  appendStorefront(
    {
      side: 1,
      zCenter: -5.22,
      lengthZ: 7.22,
      floorY: 0.0,
      wallHeight: 4.6,
      hasBalcony: true,
      hasNoren: true,
      norenStyle: 'indigo',
      lanternColors: ['gold', 'red', 'amber'],
      signOffsetZ: 2.35,
    },
    heroRightWalls,
    heroRightEaves,
  );
  heroRightWalls.flush(heroRight, 'hero_right_wall', geometries);
  heroRightEaves.flush(heroRight, 'hero_right_eave', geometries);
  setStagecraftMeta(heroRight, { role: 'hero' });
  heroRoot.add(heroRight);
  wallColliders.push(heroRight);

  // --- Overhead Festoon Cables & Utility Wires (merged into 1 single draw call!) ---
  const overheadGroup = new THREE.Group();
  overheadGroup.name = 'alley_overhead_festoons';
  const cableBatch = new StaticMeshBatcher();
  const identMat = new THREE.Matrix4();

  const festoonSpecs = [
    { z: 0.35, y: 4.18, sag: 0.4, count: 3, colors: ['amber', 'red', 'amber'] as const },
    { z: -4.75, y: 3.85, sag: 0.45, count: 3, colors: ['red', 'gold', 'red'] as const },
    { z: -8.1, y: 3.72, sag: 0.36, count: 2, colors: ['amber', 'red'] as const },
  ];

  for (const fest of festoonSpecs) {
    const p0 = new THREE.Vector3(-2.35, fest.y, fest.z);
    const p1 = new THREE.Vector3(2.35, fest.y, fest.z);
    const tube = createCatenaryCableGeometry(p0, p1, fest.sag, 0.011);
    cableBatch.add(tube, materials.darkMetal, identMat, false, false);
    tube.dispose();

    for (let i = 0; i < fest.count; i++) {
      const t = (i + 1) / (fest.count + 1);
      const lx = THREE.MathUtils.lerp(-2.35, 2.35, t);
      const ly = fest.y - Math.sin(t * Math.PI) * fest.sag;
      const phase = fest.z + i * 2.1;
      lanterns.push({
        pivot: new THREE.Vector3(lx, ly, fest.z),
        cordLen: 0.14,
        small: true,
        colorKey: fest.colors[i],
        freqX: 1.15 + (Math.abs(phase) % 0.4),
        freqZ: 1.55 + ((Math.abs(phase) * 1.4) % 0.45),
        ampX: 0.032,
        ampZ: 0.055,
        phase,
      });
    }
  }

  const wirePairs: Array<[THREE.Vector3, THREE.Vector3, number]> = [
    [new THREE.Vector3(-2.4, 4.95, 1.5), new THREE.Vector3(2.4, 4.88, -2.5), 0.34],
    [new THREE.Vector3(-2.4, 4.78, -3.2), new THREE.Vector3(2.4, 4.85, -7.8), 0.4],
    [new THREE.Vector3(-2.4, 4.92, -6.5), new THREE.Vector3(2.4, 4.72, -10.8), 0.3],
  ];
  for (const [a, b, sag] of wirePairs) {
    const wire = createCatenaryCableGeometry(a, b, sag, 0.008);
    cableBatch.add(wire, materials.darkMetal, identMat, false, false);
    wire.dispose();
  }
  cableBatch.flush(overheadGroup, 'overhead_cables', geometries);

  // --- Instanced Swaying Paper Lanterns (split foreground z > 2.6 vs hero corridor z <= 2.6 so heroRoot framing stays crisp!) ---
  const medBodyGeo = trackGeo(createLanternBodyGeometry(0.142, 0.4));
  medBodyGeo.translate(0, -0.25 - 0.2 - 0.015, 0);
  const medFrameGeo = trackGeo(createLanternFrameGeometry(0.142, 0.4, 0.25, true));

  const smallBodyGeo = trackGeo(createLanternBodyGeometry(0.112, 0.28));
  smallBodyGeo.translate(0, -0.14 - 0.14 - 0.015, 0);
  const smallFrameGeo = trackGeo(createLanternFrameGeometry(0.112, 0.28, 0.14, false));

  const fgLanternGroup = new THREE.Group();
  fgLanternGroup.name = 'alley_foreground_lanterns';
  setStagecraftMeta(fgLanternGroup, { role: 'support', allowFloat: true, allowOverlap: true });
  foregroundGroup.add(fgLanternGroup);

  interface InstancedLanternEntry {
    data: LanternInstanceData;
    bodyMesh: THREE.InstancedMesh;
    bodyIdx: number;
    frameMesh: THREE.InstancedMesh;
    frameIdx: number;
  }

  const lanternEntries: InstancedLanternEntry[] = [];
  const lanternInstMeshes: THREE.InstancedMesh[] = [];
  const lanternCenters: THREE.Vector3[] = [];

  for (const l of lanterns) {
    const bodyHalf = l.small ? 0.14 : 0.2;
    lanternCenters.push(new THREE.Vector3(l.pivot.x, l.pivot.y - l.cordLen - bodyHalf - 0.015, l.pivot.z));
  }

  const colorMap: Array<['red' | 'amber' | 'gold', THREE.MeshStandardMaterial]> = [
    ['red', materials.lanternRed],
    ['amber', materials.lanternAmber],
    ['gold', materials.lanternGold],
  ];

  const registerLanternPartition = (
    subset: LanternInstanceData[],
    parentGroup: THREE.Group,
    tag: string,
  ) => {
    for (const small of [false, true]) {
      const sized = subset.filter((l) => l.small === small);
      if (sized.length === 0) continue;
      const frameInst = new THREE.InstancedMesh(
        small ? smallFrameGeo : medFrameGeo,
        materials.darkMetal,
        sized.length,
      );
      frameInst.name = `lantern_frames_${tag}_${small ? 'sm' : 'md'}`;
      frameInst.castShadow = false;
      frameInst.receiveShadow = false;
      parentGroup.add(frameInst);
      lanternInstMeshes.push(frameInst);
      let frameCursor = 0;

      for (const [ck, mat] of colorMap) {
        const items = sized.filter((l) => l.colorKey === ck);
        if (items.length === 0) continue;
        const bodyInst = new THREE.InstancedMesh(
          small ? smallBodyGeo : medBodyGeo,
          mat,
          items.length,
        );
        bodyInst.name = `lantern_bodies_${tag}_${small ? 'sm' : 'md'}_${ck}`;
        bodyInst.castShadow = false;
        bodyInst.receiveShadow = false;
        parentGroup.add(bodyInst);
        lanternInstMeshes.push(bodyInst);

        for (let i = 0; i < items.length; i++) {
          lanternEntries.push({
            data: items[i],
            bodyMesh: bodyInst,
            bodyIdx: i,
            frameMesh: frameInst,
            frameIdx: frameCursor++,
          });
        }
      }
    }
  };

  registerLanternPartition(lanterns.filter((l) => l.pivot.z > 2.6), fgLanternGroup, 'fg');
  registerLanternPartition(lanterns.filter((l) => l.pivot.z <= 2.6), overheadGroup, 'hero');

  // --- Instanced Swaying Noren Curtains (all flaps in 2 draw calls!) ---
  const unitFlapGeo = trackGeo(new THREE.BoxGeometry(0.016, 1.0, 1.0));
  unitFlapGeo.translate(0, -0.5, 0);

  const indigoFlaps = norenFlaps.filter((f) => f.style === 'indigo');
  const burgundyFlaps = norenFlaps.filter((f) => f.style === 'burgundy');

  const norenIndigoInst =
    indigoFlaps.length > 0
      ? new THREE.InstancedMesh(unitFlapGeo, materials.norenIndigo, indigoFlaps.length)
      : null;
  if (norenIndigoInst) {
    norenIndigoInst.name = 'noren_flaps_indigo';
    norenIndigoInst.castShadow = true;
    overheadGroup.add(norenIndigoInst);
  }

  const norenBurgundyInst =
    burgundyFlaps.length > 0
      ? new THREE.InstancedMesh(unitFlapGeo, materials.norenBurgundy, burgundyFlaps.length)
      : null;
  if (norenBurgundyInst) {
    norenBurgundyInst.name = 'noren_flaps_burgundy';
    norenBurgundyInst.castShadow = true;
    overheadGroup.add(norenBurgundyInst);
  }

  setStagecraftMeta(overheadGroup, { role: 'support', allowFloat: true, allowOverlap: true });
  heroRoot.add(overheadGroup);

  // --- Distant Cross-Street Backdrop & Crisp Subtle Cyan-Magenta Neon Signs (1 batched group!) ---
  const backdropBatch = new StaticMeshBatcher();

  function appendNeonSign(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    tubeMat: THREE.MeshStandardMaterial,
    vertical: boolean,
  ): void {
    // Sleek dark steel sign housing + protective rain hood
    backdropBatch.addBox(w, h, 0.14, materials.darkMetal, x, y, z, 0, 0, 0, false, true);
    backdropBatch.addBox(w + 0.08, 0.04, 0.24, materials.darkMetal, x, y + h * 0.5 + 0.02, z + 0.05, 0.15, 0, 0, false, false);

    // Glowing neon tube frame + stylized vertical/horizontal neon glyph strokes
    const t = 0.028;
    const fz = z + 0.085;
    backdropBatch.addBox(w - 0.07, t, t, tubeMat, x, y + h * 0.5 - 0.055, fz, 0, 0, 0, false, false);
    backdropBatch.addBox(w - 0.07, t, t, tubeMat, x, y - h * 0.5 + 0.055, fz, 0, 0, 0, false, false);
    backdropBatch.addBox(t, h - 0.07, t, tubeMat, x - w * 0.5 + 0.055, y, fz, 0, 0, 0, false, false);
    backdropBatch.addBox(t, h - 0.07, t, tubeMat, x + w * 0.5 - 0.055, y, fz, 0, 0, 0, false, false);

    if (vertical) {
      // Layered stylized neon character bars inside vertical signboard
      const rows = 5;
      for (let i = 0; i < rows; i++) {
        const ry = y + (0.5 - (i + 0.5) / rows) * (h - 0.26);
        const barW = i % 2 === 0 ? w * 0.56 : w * 0.36;
        backdropBatch.addBox(barW, 0.032, 0.032, tubeMat, x, ry, fz + 0.008, 0, 0, 0, false, false);
        if (i % 2 === 1) {
          backdropBatch.addBox(0.028, 0.16, 0.032, tubeMat, x, ry, fz + 0.008, 0, 0, 0, false, false);
        }
      }
    } else {
      const cols = 4;
      for (let i = 0; i < cols; i++) {
        const rx = x + ((i + 0.5) / cols - 0.5) * (w - 0.26);
        backdropBatch.addBox(0.03, h * 0.48, 0.032, tubeMat, rx, y, fz + 0.008, 0, 0, 0, false, false);
        backdropBatch.addBox(0.18, 0.028, 0.032, tubeMat, rx, y + (i % 2 === 0 ? 0.05 : -0.05), fz + 0.008, 0, 0, 0, false, false);
      }
    }
  }

  // Far left & right cross-street buildings
  backdropBatch.addBox(3.8, 6.2, 2.2, materials.darkTimber, -3.3, 3.0, -12.4);
  backdropBatch.addBox(3.9, 0.14, 0.95, materials.roofTile, -3.2, 2.85, -10.95, 0.25, 0, 0);
  backdropBatch.addBox(3.8, 6.2, 2.2, materials.darkTimber, 3.3, 3.0, -12.4);
  backdropBatch.addBox(3.9, 0.14, 0.95, materials.roofTile, 3.2, 2.85, -10.95, 0.25, 0, 0);

  // Far cross-street center building closing the horizon with framed wooden shopfront + tiered tiled machiya eaves
  backdropBatch.addBox(6.8, 5.9, 1.4, materials.agedPlaster, 0, 2.95, -14.38);
  backdropBatch.addBox(6.8, 2.5, 1.44, materials.darkTimber, 0, 1.25, -14.36);
  backdropBatch.addBox(6.6, 0.14, 0.92, materials.roofTile, 0, 2.65, -13.42, 0.25, 0, 0);
  // Upper pitched machiya roof eave + dark ridge crest so the distant skyline has traditional silhouette
  backdropBatch.addBox(6.9, 0.16, 1.75, materials.roofTile, 0, 5.88, -13.95, 0.3, 0, 0);
  backdropBatch.addBox(7.0, 0.22, 0.22, materials.weatheredTrim, 0, 6.22, -14.65);

  // Second-story dark timber lattice window on far center building
  backdropBatch.addBox(2.2, 0.95, 0.06, materials.shojiDim, 0.1, 4.78, -13.65, 0, 0, 0, false, false);
  for (let i = 0; i < 9; i++) {
    const ux = 0.1 - 1.05 + (i / 8) * 2.1;
    backdropBatch.addBox(0.04, 1.0, 0.08, materials.weatheredTrim, ux, 4.78, -13.62, 0, 0, 0, false, true);
  }
  backdropBatch.addBox(2.35, 0.08, 0.12, materials.weatheredTrim, 0.1, 5.3, -13.62, 0, 0, 0, false, true);
  backdropBatch.addBox(2.35, 0.08, 0.12, materials.weatheredTrim, 0.1, 4.26, -13.62, 0, 0, 0, false, true);

  // Framed dim shoji window on far building (with vertical timber muntins so it never looks like a flat slab)
  backdropBatch.addBox(1.55, 1.15, 0.06, materials.shojiDim, 0.25, 1.55, -13.63, 0, 0, 0, false, false);
  for (let i = 0; i < 6; i++) {
    const mx = 0.25 - 0.77 + (i / 5) * 1.54;
    backdropBatch.addBox(0.045, 1.2, 0.08, materials.weatheredTrim, mx, 1.55, -13.6, 0, 0, 0, false, true);
  }
  backdropBatch.addBox(1.68, 0.08, 0.12, materials.weatheredTrim, 0.25, 2.16, -13.6, 0, 0, 0, false, true);
  backdropBatch.addBox(1.68, 0.08, 0.12, materials.weatheredTrim, 0.25, 0.94, -13.6, 0, 0, 0, false, true);

  // Subtle cyan & magenta distant neon signs (angled & positioned to shimmer cleanly in lower puddles!)
  appendNeonSign(-1.58, 3.15, -11.18, 0.46, 1.75, materials.neonCyan, true);
  backdropBatch.addBox(0.32, 0.05, 0.05, materials.darkMetal, -1.42, 2.6, -11.35, 0, 0, 0, false, false);
  backdropBatch.addBox(0.32, 0.05, 0.05, materials.darkMetal, -1.42, 3.7, -11.35, 0, 0, 0, false, false);

  appendNeonSign(1.58, 2.48, -11.2, 0.44, 1.55, materials.neonMagenta, true);
  backdropBatch.addBox(0.32, 0.05, 0.05, materials.darkMetal, 1.42, 2.0, -11.35, 0, 0, 0, false, false);
  backdropBatch.addBox(0.32, 0.05, 0.05, materials.darkMetal, 1.42, 2.95, -11.35, 0, 0, 0, false, false);

  appendNeonSign(-0.25, 3.78, -13.56, 1.65, 0.4, materials.neonCyan, false);
  appendNeonSign(0.95, 2.98, -13.56, 0.95, 0.3, materials.neonMagenta, false);

  backdropBatch.flush(backdropGroup, 'backdrop', geometries);
  setStagecraftMeta(backdropGroup, { role: 'support' });
  wallColliders.push(backdropGroup);

  // Scratch math objects for zero-GC per-frame sway updates
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3(1, 1, 1);
  const tmpMat = new THREE.Matrix4();

  function updateSwings(elapsed: number): void {
    // 1) Update instanced lantern sway
    for (let i = 0; i < lanternEntries.length; i++) {
      const entry = lanternEntries[i];
      const d = entry.data;
      const swayZ =
        Math.sin(elapsed * d.freqZ + d.phase) * d.ampZ +
        Math.sin(elapsed * d.freqZ * 0.53 + d.phase * 1.3) * d.ampZ * 0.35;
      const swayX = Math.cos(elapsed * d.freqX + d.phase * 0.8) * d.ampX;
      tmpEuler.set(swayX, 0, swayZ);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(d.pivot, tmpQuat, tmpScale);
      entry.bodyMesh.setMatrixAt(entry.bodyIdx, tmpMat);
      entry.frameMesh.setMatrixAt(entry.frameIdx, tmpMat);
    }

    // Mark lantern instanced meshes dirty
    for (let i = 0; i < lanternInstMeshes.length; i++) {
      lanternInstMeshes[i].instanceMatrix.needsUpdate = true;
    }

    // 2) Update instanced noren curtain sway
    if (norenIndigoInst) {
      for (let i = 0; i < indigoFlaps.length; i++) {
        const f = indigoFlaps[i];
        const sz = Math.sin(elapsed * f.freq + f.phase) * f.amp;
        tmpEuler.set(0, 0, sz);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.copy(f.pivot);
        tmpScale.set(1, f.flapH, f.flapW);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        norenIndigoInst.setMatrixAt(i, tmpMat);
      }
      norenIndigoInst.instanceMatrix.needsUpdate = true;
    }

    if (norenBurgundyInst) {
      for (let i = 0; i < burgundyFlaps.length; i++) {
        const f = burgundyFlaps[i];
        const sz = Math.sin(elapsed * f.freq + f.phase) * f.amp;
        tmpEuler.set(0, 0, sz);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.copy(f.pivot);
        tmpScale.set(1, f.flapH, f.flapW);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        norenBurgundyInst.setMatrixAt(i, tmpMat);
      }
      norenBurgundyInst.instanceMatrix.needsUpdate = true;
    }
  }

  // Initialize instance matrices at t = 0 so bounding boxes and frame 0 are exact
  updateSwings(0);

  return {
    heroRoot,
    foregroundGroup,
    backdropGroup,
    wallColliders,
    lanternCenters,
    update: updateSwings,
    dispose() {
      for (const g of geometries) g.dispose();
    },
  };
}
