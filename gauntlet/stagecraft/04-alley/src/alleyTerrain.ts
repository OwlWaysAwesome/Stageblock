import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setStagecraftMeta } from '@stagecraft/layout';
import type { AlleyMaterials } from './materials';

/**
 * Stepped alley elevation profile running from +Z (top landing) down to -Z (bottom neon cross-street).
 */
export const ALLEY_HALF_WIDTH = 2.25;
export const CURB_OUTER_X = 2.48;

export function getAlleyElevation(z: number): number {
  if (z >= 6.0) return 2.6;
  if (z >= 0.9) {
    const stepIdx = Math.min(5, Math.floor((6.0 - z) / 0.85));
    return 2.6 - (stepIdx + 1) * 0.15;
  }
  if (z >= -3.1) return 1.7;
  if (z >= -8.2) {
    const stepIdx = Math.min(5, Math.floor((-3.1 - z) / 0.85));
    return 1.7 - (stepIdx + 1) * 0.15;
  }
  if (z >= -12.0) return 0.8;
  if (z >= -16.0) {
    const stepIdx = Math.min(4, Math.floor((-12.0 - z) / 0.8));
    return 0.8 - (stepIdx + 1) * 0.16;
  }
  return 0.0;
}

export interface AlleyTerrainResult {
  group: THREE.Group;
  midPuddleLevel: number;
  midPuddleCenter: [number, number];
  midPuddleSize: [number, number];
  plazaPuddleLevel: number;
  plazaPuddleCenter: [number, number];
  plazaPuddleSize: [number, number];
}

function createBoxGeo(
  w: number,
  h: number,
  d: number,
  x: number,
  topY: number,
  z: number,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, topY - h * 0.5, z);
  return geo;
}

/**
 * Builds a subdivided cobblestone slab whose top surface gently dips into an organic
 * multi-lobe puddle basin so a planar Reflector placed slightly below the rim forms
 * natural irregular wet-stone shorelines with zero sharp rectangular cutoffs.
 */
function createPuddleBasinGeo(
  width: number,
  depth: number,
  thickness: number,
  topY: number,
  centerX: number,
  centerZ: number,
  basinCenterX: number,
  basinCenterZ: number,
  basinRx: number,
  basinRz: number,
  dipDepth: number,
  segX: number,
  segZ: number,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, thickness, depth, segX, 1, segZ);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const halfH = thickness * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const ly = pos.getY(i);
    if (ly < halfH - 0.001) continue;

    const wx = pos.getX(i) + centerX;
    const wz = pos.getZ(i) + centerZ;

    const dx = (wx - basinCenterX) / basinRx;
    const dz = (wz - basinCenterZ) / basinRz;
    const angle = Math.atan2(dz, dx);
    const lobe =
      1.0 +
      0.16 * Math.sin(angle * 2.0 + 0.7) +
      0.11 * Math.cos(angle * 3.0 - 1.1) +
      0.06 * Math.sin(angle * 5.0 + 2.3);
    const r = Math.hypot(dx, dz) / lobe;

    const dip = r < 1.0 ? Math.pow(1.0 - r * r, 1.45) * dipDepth : 0.0;
    const micro =
      (Math.sin(wx * 2.9 + wz * 1.7) * 0.004 + Math.cos(wx * 1.4 - wz * 3.1) * 0.003) *
      Math.min(1.0, r);

    const edgeX = Math.max(0, 1.0 - Math.abs(pos.getX(i)) / (width * 0.5));
    const edgeZ = Math.max(0, 1.0 - Math.abs(pos.getZ(i)) / (depth * 0.5));
    const edgeMask = THREE.MathUtils.smoothstep(Math.min(edgeX, edgeZ), 0.0, 0.14);

    pos.setY(i, halfH - dip * edgeMask + micro * edgeMask);
  }

  geo.computeVertexNormals();
  geo.translate(centerX, topY - halfH, centerZ);
  return geo;
}

export function buildAlleyTerrain(mats: AlleyMaterials): AlleyTerrainResult {
  const group = new THREE.Group();
  group.name = 'alley_cobble_ground';

  const cobbleGeos: THREE.BufferGeometry[] = [];
  const curbGeos: THREE.BufferGeometry[] = [];

  // Continuous deep foundation under the whole alley
  curbGeos.push(createBoxGeo(30, 0.8, 44, 0, -0.45, -8.0));

  // 1. Top landing (z: +6.0 to +12.0, y = 2.60)
  cobbleGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.6, 3.2, 6.0, 0, 2.6, 9.0));

  // 2. Upper flight: 6 steps (z: +6.0 down to +0.9, tread 0.85m, riser 0.15m)
  for (let i = 0; i < 6; i++) {
    const zFront = 6.0 - (i + 1) * 0.85;
    const zCenter = zFront + 0.425;
    const topY = 2.6 - (i + 1) * 0.15;
    const slabH = topY + 0.6;
    cobbleGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.5, slabH, 0.86, 0, topY, zCenter));
    curbGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.1, 0.16, 0.16, 0, topY + 0.004, zFront + 0.08));
  }

  // 3. Mid landing (z: +0.9 down to -3.1, y = 1.70) with elongated organic recessed rain puddle basin
  const midPuddleCenter: [number, number] = [0.06, -1.25];
  const midPuddleLevel = 1.682;
  cobbleGeos.push(
    createPuddleBasinGeo(
      ALLEY_HALF_WIDTH * 2 + 0.5,
      4.02,
      2.2,
      1.7,
      0,
      -1.1,
      midPuddleCenter[0],
      midPuddleCenter[1],
      1.32,
      1.68,
      0.048,
      28,
      30,
    ),
  );
  curbGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.1, 0.16, 0.18, 0, 1.704, -3.02));

  // 4. Middle flight: 6 steps (z: -3.1 down to -8.2, tread 0.85m, riser 0.15m)
  for (let i = 0; i < 6; i++) {
    const zFront = -3.1 - (i + 1) * 0.85;
    const zCenter = zFront + 0.425;
    const topY = 1.7 - (i + 1) * 0.15;
    const slabH = topY + 0.6;
    cobbleGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.5, slabH, 0.86, 0, topY, zCenter));
    curbGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.1, 0.16, 0.16, 0, topY + 0.004, zFront + 0.08));
  }

  // 5. Lower-mid landing (z: -8.2 down to -12.0, y = 0.80)
  cobbleGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.5, 1.4, 3.82, 0, 0.8, -10.1));
  curbGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.1, 0.16, 0.18, 0, 0.804, -11.92));

  // 6. Lower flight: 5 steps (z: -12.0 down to -16.0, tread 0.80m, riser 0.16m)
  for (let i = 0; i < 5; i++) {
    const zFront = -12.0 - (i + 1) * 0.8;
    const zCenter = zFront + 0.4;
    const topY = 0.8 - (i + 1) * 0.16;
    const slabH = Math.max(0.55, topY + 0.6);
    cobbleGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.5, slabH, 0.82, 0, topY, zCenter));
    curbGeos.push(createBoxGeo(ALLEY_HALF_WIDTH * 2 + 0.1, 0.16, 0.15, 0, topY + 0.004, zFront + 0.075));
  }

  // 7. Bottom cross-street rain-slicked plaza (z: -16.0 down to -30.0, width 28m, y = 0.00)
  const plazaPuddleCenter: [number, number] = [-0.15, -19.2];
  const plazaPuddleLevel = -0.015;
  cobbleGeos.push(
    createPuddleBasinGeo(
      28.0,
      14.0,
      0.7,
      0.0,
      0,
      -23.0,
      plazaPuddleCenter[0],
      plazaPuddleCenter[1],
      4.1,
      3.1,
      0.055,
      36,
      26,
    ),
  );

  // 8. Stepped stone side drainage curbs & retaining ledges running along both edges of the alley
  const curbSegments: Array<{ z0: number; z1: number; y: number }> = [
    { z0: 11.5, z1: 6.0, y: 2.6 },
    { z0: 6.0, z1: 3.45, y: 2.3 },
    { z0: 3.45, z1: 0.9, y: 1.92 },
    { z0: 0.9, z1: -3.1, y: 1.7 },
    { z0: -3.1, z1: -5.65, y: 1.4 },
    { z0: -5.65, z1: -8.2, y: 1.02 },
    { z0: -8.2, z1: -12.0, y: 0.8 },
    { z0: -12.0, z1: -14.0, y: 0.5 },
    { z0: -14.0, z1: -16.0, y: 0.18 },
  ];

  for (const side of [-1, 1] as const) {
    for (const seg of curbSegments) {
      const len = seg.z0 - seg.z1;
      const zMid = (seg.z0 + seg.z1) * 0.5;
      const curbTop = seg.y + 0.1;
      const curbH = curbTop + 0.5;
      curbGeos.push(createBoxGeo(0.34, curbH, len + 0.04, side * (ALLEY_HALF_WIDTH + 0.08), curbTop, zMid));
      curbGeos.push(createBoxGeo(5.4, curbH, len + 0.04, side * (CURB_OUTER_X + 2.65), seg.y + 0.04, zMid));
    }
  }

  // Merge into just 2 terrain meshes (2 draw calls instead of 60!)
  const mergedCobble = mergeGeometries(cobbleGeos, false);
  for (const g of cobbleGeos) g.dispose();
  const cobbleMesh = new THREE.Mesh(mergedCobble, mats.wetCobble);
  cobbleMesh.name = 'alley_wet_cobbles';
  cobbleMesh.receiveShadow = true;
  cobbleMesh.castShadow = true;
  group.add(cobbleMesh);

  const mergedCurbs = mergeGeometries(curbGeos, false);
  for (const g of curbGeos) g.dispose();
  const curbMesh = new THREE.Mesh(mergedCurbs, mats.wetStoneCurb);
  curbMesh.name = 'alley_stone_curbs';
  curbMesh.receiveShadow = true;
  curbMesh.castShadow = true;
  group.add(curbMesh);

  setStagecraftMeta(group, { role: 'terrain' });

  return {
    group,
    midPuddleLevel,
    midPuddleCenter,
    midPuddleSize: [3.2, 3.6],
    plazaPuddleLevel,
    plazaPuddleCenter,
    plazaPuddleSize: [8.8, 6.8],
  };
}
