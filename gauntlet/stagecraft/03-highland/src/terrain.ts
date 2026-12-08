import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';

export const WATER_LEVEL = 0.0;
export const TERRAIN_SIZE = 160;
export const TERRAIN_SEGMENTS = 128;

// Key landmark coordinates (shared across terrain, landmarks, path, and scatter)
export const CAIRN_POS = new THREE.Vector2(-4.9, -2.5);
export const JETTY_START = new THREE.Vector2(0.4, 0.8);
export const JETTY_DIR = new THREE.Vector2(0.968, 0.251).normalize(); // Jutting east-southeast into open cove
export const JETTY_LENGTH = 10.4;

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return fract(n);
}

function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(x * freq, z * freq) * amp;
    norm += amp;
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx + 13.7;
    z = nz + 7.3;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridgedFbm2(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise2(x * freq, z * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    const nx = x * 0.82 + z * 0.57;
    const nz = -x * 0.57 + z * 0.82;
    x = nx + 19.1;
    z = nz + 11.4;
    freq *= 2.08;
    amp *= 0.5;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Coastal footpath winding from the upper western cliff ridge past the cairn straight onto the jetty abutment
const PATH_WAYPOINTS_XZ: Array<[number, number]> = [
  [-22.0, -7.8],
  [-15.5, -5.6],
  [-10.2, -3.9],
  [-6.8, -1.6],
  [-3.4, -0.35],
  [-1.1, 0.42],
  [JETTY_START.x, JETTY_START.y],
];

const pathPolylineXZ: Array<[number, number]> = [];
{
  const tempCurve = new THREE.CatmullRomCurve3(
    PATH_WAYPOINTS_XZ.map(([x, z]) => new THREE.Vector3(x, 0, z)),
  );
  const pts = tempCurve.getPoints(96);
  for (const p of pts) {
    pathPolylineXZ.push([p.x, p.z]);
  }
}

function distanceToPathXZ(x: number, z: number): { dist: number; t: number } {
  let bestSq = Infinity;
  let bestT = 0;
  const n = pathPolylineXZ.length - 1;
  for (let i = 0; i < n; i++) {
    const [ax, az] = pathPolylineXZ[i];
    const [bx, bz] = pathPolylineXZ[i + 1];
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    const localT =
      lenSq > 1e-8 ? THREE.MathUtils.clamp(((x - ax) * abx + (z - az) * abz) / lenSq, 0, 1) : 0;
    const cx = ax + abx * localT;
    const cz = az + abz * localT;
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestSq) {
      bestSq = dSq;
      bestT = (i + localT) / n;
    }
  }
  return { dist: Math.sqrt(bestSq), t: bestT };
}

/**
 * Sculpted Scottish coastal highland & cove heightfield (meters).
 * Designed with a dramatic rocky cliff headland on the west/northwest (-X, -Z)
 * sloping down into a sheltered sea cove, opening out to a wide misty dawn sea
 * horizon in the northeast/east (+X, -Z/+Z) framed by distant misty headlands & sea stacks.
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const warpX = (fbm2(x * 0.045 + 3.1, z * 0.045 - 1.7, 3) - 0.5) * 8.0;
  const warpZ = (fbm2(x * 0.045 - 5.2, z * 0.045 + 4.3, 3) - 0.5) * 7.0;
  const wx = x + warpX * 0.6;
  const wz = z + warpZ * 0.6;

  // Main coastal headland on the west (-X) curving gently around the northwest cove shore,
  // while leaving the north-east (+X, -Z) open to reveal the misty overcast dawn sky & sea horizon!
  const coveCenterX = 11.5;
  const coveCenterZ = 6.5;
  const dxCove = (wx - coveCenterX) / 14.0;
  const dzCove = (wz - coveCenterZ) / 13.0;
  const coveRadial = Math.sqrt(dxCove * dxCove + dzCove * dzCove);

  // Western highland cliff slope (rises smoothly toward -X)
  const westHeadland = (-wx - 0.5) * 0.145 - Math.max(0, wz - 6.0) * 0.06;
  // Northern rocky spit curving behind the cairn, tapering down into the open sea channel for x > 6
  const northSpitMask = 1.0 - smoothstep(-2.0, 14.0, wx);
  const northArm = (-wz - 9.0) * 0.115 * northSpitMask;
  const baseCoast = Math.max(westHeadland, northArm);

  const coveCarve = (1.0 - smoothstep(0.42, 1.45, coveRadial)) * 2.5;
  let coastField = baseCoast - coveCarve;

  // Open sea channel to the northeast and southeast so the dawn horizon & sky breathe freely
  const eastSeaOpen = smoothstep(2.5, 16.0, x);
  coastField -= eastSeaOpen * 2.2;

  let h = 0;
  if (coastField >= 0) {
    // Sculpted Scottish highland cliffs capped around 10–14m so sky & ridge silhouettes dominate top third
    const rise = Math.min(9.5, Math.pow(coastField, 1.05) * 2.25);
    const ridge = ridgedFbm2(x * 0.048 + 1.4, z * 0.048 + 2.8, 4);
    const detail = fbm2(x * 0.13, z * 0.13, 3) - 0.5;
    const microCrag = (fbm2(x * 0.34, z * 0.34, 2) - 0.5) * 0.28;

    const rawH = rise + ridge * Math.min(rise * 0.78, 5.4) + detail * Math.min(rise * 0.42, 2.0);
    // Crisp sedimentary rock stratification ledges & craggy cliff escarpments
    const strataStep = 1.9;
    const strataPhase = rawH / strataStep;
    const terraced =
      (Math.floor(strataPhase) + smoothstep(0.14, 0.84, fract(strataPhase))) * strataStep;
    const terraceWeight = smoothstep(1.6, 6.8, rawH) * 0.42;
    h = THREE.MathUtils.lerp(rawH, terraced, terraceWeight) + microCrag * 1.25;
  } else {
    const depth = -coastField;
    const seabedRough = (fbm2(x * 0.14, z * 0.14, 3) - 0.5) * 0.38;
    h = -Math.min(3.2, Math.pow(depth, 0.82) * 1.4) + seabedRough * smoothstep(0.0, 0.8, depth);
  }

  // Distant misty Scottish headland & rocky sea-stack out across the cove mouth (atmospheric depth!)
  const headDx = (x - 24.0) / 16.5;
  const headDz = (z + 44.0) / 11.5;
  const headDist = Math.sqrt(headDx * headDx + headDz * headDz);
  if (headDist < 1.35) {
    const headMask = 1.0 - smoothstep(0.12, 1.28, headDist);
    const headRidge = ridgedFbm2(x * 0.075 - 4.0, z * 0.075 + 6.0, 4);
    const headH = -2.2 + headMask * (8.5 + headRidge * 6.2);
    h = Math.max(h, headH);
  }

  // Craggy sea-stack sentinel rising out of the misty cove entrance
  const stackDx = (x - 16.5) / 4.2;
  const stackDz = (z + 24.5) / 3.8;
  const stackDist = Math.sqrt(stackDx * stackDx + stackDz * stackDz);
  if (stackDist < 1.25) {
    const stackMask = 1.0 - smoothstep(0.08, 1.15, stackDist);
    const stackCrag = ridgedFbm2(x * 0.24 + 2.0, z * 0.24 - 3.0, 3);
    const stackH = -2.0 + Math.pow(stackMask, 0.78) * (5.8 + stackCrag * 3.4);
    h = Math.max(h, stackH);
  }

  // Sculpt focal Cairn Knoll around CAIRN_POS (-4.9, -2.5) -> proud ~2.55m rocky promontory
  const cairnDist = Math.hypot(x - CAIRN_POS.x, z - CAIRN_POS.y);
  const cairnBlend = 1.0 - smoothstep(1.4, 4.8, cairnDist);
  if (cairnBlend > 0) {
    const knollMicro = (fbm2(x * 0.45, z * 0.45, 2) - 0.5) * 0.1;
    const targetKnollY = 2.52 + knollMicro * (1.0 - smoothstep(0.0, 1.8, cairnDist) * 0.5);
    h = THREE.MathUtils.lerp(h, targetKnollY, cairnBlend * 0.9);
  }

  // Sculpt solid rocky shore landing bank directly under & behind the jetty abutment
  const abutCenterX = JETTY_START.x - JETTY_DIR.x * 0.65;
  const abutCenterZ = JETTY_START.y - JETTY_DIR.y * 0.65;
  const abutDist = Math.hypot(x - abutCenterX, z - abutCenterZ);
  const abutBlend = 1.0 - smoothstep(1.3, 3.8, abutDist);
  if (abutBlend > 0) {
    h = THREE.MathUtils.lerp(h, 0.98, abutBlend * 0.92);
  }

  // Ensure seabed drops smoothly below water under the entire timber jetty span
  const relJx = x - JETTY_START.x;
  const relJz = z - JETTY_START.y;
  const alongJetty = relJx * JETTY_DIR.x + relJz * JETTY_DIR.y;
  const perpJetty = Math.abs(-relJx * JETTY_DIR.y + relJz * JETTY_DIR.x);
  if (alongJetty > 1.2 && alongJetty < JETTY_LENGTH + 8.0 && perpJetty < 6.5) {
    const alongMask =
      smoothstep(1.2, 3.2, alongJetty) *
      (1.0 - smoothstep(JETTY_LENGTH + 2.0, JETTY_LENGTH + 8.0, alongJetty));
    const perpMask = 1.0 - smoothstep(2.2, 6.5, perpJetty);
    const channelMask = alongMask * perpMask;
    const targetBed = THREE.MathUtils.lerp(-0.42, -1.6, smoothstep(1.4, JETTY_LENGTH, alongJetty));
    h = THREE.MathUtils.lerp(h, Math.min(h, targetBed), channelMask);
  }

  // Carve a gently graded coastal footpath along pathCurve
  const pathInfo = distanceToPathXZ(x, z);
  if (pathInfo.dist < 3.2) {
    const pathBlend = 1.0 - smoothstep(0.65, 3.0, pathInfo.dist);
    const targetPathY = THREE.MathUtils.lerp(5.2, 0.98, Math.pow(pathInfo.t, 0.85));
    const pathCrown = -0.06 * (1.0 - smoothstep(0.0, 0.85, pathInfo.dist));
    h = THREE.MathUtils.lerp(h, targetPathY + pathCrown, pathBlend * 0.72);
  }

  // Guarantee foreground camera zone over cove stays open water
  const camZoneMask = smoothstep(5.5, 11.5, x) * smoothstep(5.5, 11.5, z);
  if (camZoneMask > 0) {
    h = THREE.MathUtils.lerp(h, Math.min(h, -2.4), camZoneMask);
  }

  return h;
}

export interface HighlandTerrainResult {
  mesh: THREE.Mesh;
  pathCurve: THREE.CatmullRomCurve3;
  createElevationSurface(minY: number, maxY: number, name: string): THREE.Mesh;
}

export function buildHighlandTerrain(material: THREE.Material): HighlandTerrainResult {
  const geom = new THREE.PlaneGeometry(
    TERRAIN_SIZE,
    TERRAIN_SIZE,
    TERRAIN_SEGMENTS,
    TERRAIN_SEGMENTS,
  );
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleTerrainHeight(x, z));
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, material);
  mesh.name = 'highland_coastal_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  setStagecraftMeta(mesh, { role: 'terrain', allowFloat: true, allowOverlap: true });

  const pathPoints3D = PATH_WAYPOINTS_XZ.map(
    ([x, z]) => new THREE.Vector3(x, sampleTerrainHeight(x, z) + 0.04, z),
  );
  const pathCurve = new THREE.CatmullRomCurve3(pathPoints3D, false, 'catmullrom', 0.45);

  function createElevationSurface(minY: number, maxY: number, name: string): THREE.Mesh {
    const srcIdx = geom.index;
    const filteredPositions: number[] = [];
    const filteredNormals: number[] = [];
    const norm = geom.attributes.normal as THREE.BufferAttribute;

    if (srcIdx) {
      for (let i = 0; i < srcIdx.count; i += 3) {
        const i0 = srcIdx.getX(i);
        const i1 = srcIdx.getX(i + 1);
        const i2 = srcIdx.getX(i + 2);
        const avgY = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
        if (avgY < minY || avgY > maxY) continue;

        for (const idx of [i0, i1, i2]) {
          filteredPositions.push(pos.getX(idx), pos.getY(idx), pos.getZ(idx));
          filteredNormals.push(norm.getX(idx), norm.getY(idx), norm.getZ(idx));
        }
      }
    }

    const subGeom = new THREE.BufferGeometry();
    subGeom.setAttribute('position', new THREE.Float32BufferAttribute(filteredPositions, 3));
    subGeom.setAttribute('normal', new THREE.Float32BufferAttribute(filteredNormals, 3));
    subGeom.computeBoundingBox();
    subGeom.computeBoundingSphere();

    const subMesh = new THREE.Mesh(subGeom);
    subMesh.name = name;
    subMesh.updateMatrixWorld(true);
    return subMesh;
  }

  return { mesh, pathCurve, createElevationSurface };
}
