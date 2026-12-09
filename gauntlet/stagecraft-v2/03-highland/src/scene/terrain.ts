import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';

export const WATER_LEVEL = 0.0;
export const TERRAIN_SIZE = 150;
export const TERRAIN_SEGMENTS = 128;

// Stone cairn stands proudly on a rocky coastal promontory beside the footpath
export const CAIRN_XZ: [number, number] = [-7.8, -2.4];
export const JETTY_START_XZ: [number, number] = [-0.4, 1.0];
export const JETTY_END_XZ: [number, number] = [4.0, 11.4];

function hash2(ix: number, iz: number): number {
  let n = ix * 374761393 + iz * 668265263;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number): number {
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

function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq);
    norm += amp;
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx + 11.3;
    z = nz + 7.9;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridged2D(x: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(x * freq, z * freq);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += amp * r * r;
    norm += amp;
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx + 17.7;
    z = nz + 23.1;
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Winding highland footpath curving PAST the cairn promontory down to the timber jetty
const PATH_CONTROL_XZ: Array<[number, number]> = [
  [-18.0, -18.5],
  [-13.5, -13.5],
  [-9.2, -9.2],
  [-5.2, -5.8],
  [-3.2, -2.6],
  [-1.9, -0.5],
  [-0.9, 0.4],
  [-0.4, 1.0],
];

const PATH_DENSE_XZ: Array<[number, number]> = (() => {
  const rawPts = PATH_CONTROL_XZ.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(rawPts, false, 'centripetal', 0.5);
  const samples = curve.getPoints(96);
  return samples.map((p) => [p.x, p.z]);
})();

export function distanceToPathXZ(x: number, z: number): { dist: number; t: number } {
  let bestDistSq = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < PATH_DENSE_XZ.length; i++) {
    const dx = x - PATH_DENSE_XZ[i][0];
    const dz = z - PATH_DENSE_XZ[i][1];
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }
  return {
    dist: Math.sqrt(bestDistSq),
    t: bestIdx / Math.max(1, PATH_DENSE_XZ.length - 1),
  };
}

/**
 * Sculpted Scottish coastal highland terrain:
 * - Open Atlantic cove bay on +X/+Z with an unobstructed misty dawn horizon gap on the right
 * - Dramatic terraced coastal cliff promontory on the left/rear (-X, -Z) rising 8-14m (low enough to reveal 35% moody overcast dawn sky above the crags!)
 * - Elevated rocky promontory spur at CAIRN_XZ (-7.8, -2.4) at y ≈ 3.55m clearly beside the footpath
 * - Distant low rocky sea headland on the far right-rear framing the sheltered cove without blocking the dawn horizon
 */
export function sampleTerrainHeight(x: number, z: number): number {
  // 1) Sheltered cove bay opening toward +X and +Z
  const coveDx = (x - 8.0) / 15.5;
  const coveDz = (z - 10.5) / 14.0;
  const coveDist = Math.sqrt(coveDx * coveDx + coveDz * coveDz);
  const openSeaMask = smoothstep(-3.0, 20.0, z * 0.72 + x * 0.69);
  const bayMask = Math.max(1.0 - smoothstep(0.48, 1.38, coveDist), openSeaMask * 0.96);

  // 2) Sculpted coastal highland cliffs rising primarily toward -X and -Z
  //    Keep ridge crest at ~9-13.5m so dramatic crags silhouette cleanly against the overcast dawn sky!
  const inlandCoord = -x * 0.64 - z * 0.77;
  const cliffRamp = smoothstep(-5.5, 22.0, inlandCoord);
  const backRidge = smoothstep(10.0, 38.0, inlandCoord);

  // Left headland crag shoulder behind & left of cairn (sculpted asymmetrical silhouette)
  const leftCragDist = Math.hypot((x + 22.0) / 14.0, (z + 6.0) / 13.0);
  const leftCrag = (1.0 - smoothstep(0.25, 1.25, leftCragDist)) * 6.8;

  // Rear dramatic peak framing the center-left horizon
  const rearPeakDist = Math.hypot((x + 12.0) / 16.0, (z + 28.0) / 14.0);
  const rearPeak = (1.0 - smoothstep(0.2, 1.25, rearPeakDist)) * 6.5;

  // Low far-right rocky cove finger (only ~4.2m tall so overcast dawn sky & sea shine right above it!)
  const rightSpurDist = Math.hypot((x - 19.0) / 13.0, (z + 13.5) / 9.5);
  const rightSpur = (1.0 - smoothstep(0.25, 1.25, rightSpurDist)) * 4.4;

  // Layered rocky relief & jagged highland ridges
  const macro = (fbm2D(x * 0.038 + 3.1, z * 0.038 - 2.4, 4) - 0.5) * 3.4;
  const cragRidge = ridged2D(x * 0.068 - 1.7, z * 0.068 + 4.2, 3) * 3.8;
  const microRock = (fbm2D(x * 0.22 + 8.3, z * 0.22 + 1.9, 3) - 0.5) * 0.55;

  let h =
    -2.8 * bayMask +
    (1.0 - bayMask * 0.72) * (0.75 + cliffRamp * 5.8 + backRidge * 4.2) +
    leftCrag +
    rearPeak +
    rightSpur +
    macro * (0.25 + 0.75 * cliffRamp) +
    cragRidge * (0.22 + 0.78 * cliffRamp) +
    microRock * (0.3 + 0.7 * (1.0 - bayMask));

  // Crisp rocky basalt strata steps on taller slopes (> 2.5m)
  if (h > 2.4) {
    const strataFactor = smoothstep(2.4, 8.5, h);
    h += Math.sin(h * 1.65 + fbm2D(x * 0.12, z * 0.12, 2) * 1.5) * 0.34 * strataFactor;
  }

  // 3) Dedicated rocky promontory knoll for the stone cairn at CAIRN_XZ (-7.8, -2.4)
  const cdx = x - CAIRN_XZ[0];
  const cdz = z - CAIRN_XZ[1];
  const cDist = Math.hypot(cdx, cdz);
  if (cDist < 5.6) {
    const knollBlend = 1.0 - smoothstep(1.5, 5.4, cDist);
    const targetKnollH = 3.65 + (fbm2D(x * 0.35, z * 0.35, 2) - 0.5) * 0.12;
    h = h * (1.0 - knollBlend) + targetKnollH * knollBlend;
  }

  // 4) Landward jetty bank smoothly rising to meet jetty deck (y ≈ 1.02m) at JETTY_START_XZ
  const jdx = x - JETTY_START_XZ[0];
  const jdz = z - JETTY_START_XZ[1];
  const jDist = Math.hypot(jdx, jdz);
  if (jDist < 5.5) {
    const bankBlend = 1.0 - smoothstep(1.1, 5.2, jDist);
    const alongJetty = (x - JETTY_START_XZ[0]) * 0.39 + (z - JETTY_START_XZ[1]) * 0.92;
    const targetBankH = 1.04 - alongJetty * 0.42;
    h = h * (1.0 - bankBlend) + targetBankH * bankBlend;
  }

  // Ensure seabed under seaward jetty stays cleanly submerged
  const jvx = JETTY_END_XZ[0] - JETTY_START_XZ[0];
  const jvz = JETTY_END_XZ[1] - JETTY_START_XZ[1];
  const jLenSq = jvx * jvx + jvz * jvz;
  const jettySegT = Math.max(
    0,
    Math.min(1, ((x - JETTY_START_XZ[0]) * jvx + (z - JETTY_START_XZ[1]) * jvz) / jLenSq),
  );
  if (jettySegT > 0.16) {
    const jx = JETTY_START_XZ[0] + jvx * jettySegT;
    const jz = JETTY_START_XZ[1] + jvz * jettySegT;
    const dToJetty = Math.hypot(x - jx, z - jz);
    if (dToJetty < 6.2) {
      const channelMask = (1.0 - smoothstep(1.8, 6.2, dToJetty)) * smoothstep(0.16, 0.42, jettySegT);
      const targetDepth = -1.1 - jettySegT * 1.65;
      h = Math.min(h, h * (1.0 - channelMask) + targetDepth * channelMask);
    }
  }

  // 5) Gently grade the winding highland footpath curving beside the cairn to the jetty
  const pathInfo = distanceToPathXZ(x, z);
  if (pathInfo.dist < 3.0) {
    const pathFactor = 1.0 - smoothstep(0.75, 2.8, pathInfo.dist);
    const t = pathInfo.t;
    const gradedH = 6.2 * Math.pow(1.0 - t, 1.55) + 1.02 * Math.pow(t, 0.85);
    const subtleCut = -0.07 * (1.0 - smoothstep(0.45, 1.25, pathInfo.dist));
    h = h * (1.0 - pathFactor * 0.72) + (gradedH + subtleCut) * (pathFactor * 0.72);
  }

  // 6) Drop far seaward edges cleanly below water level for unbroken misty ocean horizon
  const radial = Math.hypot(x, z);
  if (radial > 44 && z * 0.7 + x * 0.7 > -8) {
    const seaEdge = smoothstep(44, 64, radial);
    h = h * (1.0 - seaEdge) + -3.4 * seaEdge;
  }

  return h;
}

export function buildFootpathCurve(): THREE.CatmullRomCurve3 {
  const pts = PATH_CONTROL_XZ.map(([x, z]) => {
    const y = sampleTerrainHeight(x, z);
    return new THREE.Vector3(x, y, z);
  });
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
}

export interface HighlandTerrainHandle {
  mesh: THREE.Mesh;
  pathCurve: THREE.CatmullRomCurve3;
  dispose(): void;
}

export function createHighlandTerrain(material: THREE.MeshStandardMaterial): HighlandTerrainHandle {
  const geometry = new THREE.PlaneGeometry(
    TERRAIN_SIZE,
    TERRAIN_SIZE,
    TERRAIN_SEGMENTS,
    TERRAIN_SEGMENTS,
  );
  geometry.rotateX(-Math.PI / 2);

  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleTerrainHeight(x, z));
  }

  geometry.computeVertexNormals();
  const norm = geometry.getAttribute('normal') as THREE.BufferAttribute;

  const rockTint = new THREE.Color('#6b7278');
  const darkBasaltTint = new THREE.Color('#464d54');
  const wetShingleTint = new THREE.Color('#454c52');
  const peatPathTint = new THREE.Color('#4d4339');
  const moorHeatherTint = new THREE.Color('#5f5148');
  const highlandTurfTint = new THREE.Color('#667454');
  const outColor = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    // Steep basalt faces darker charcoal; gentler shelves slightly lighter weathered granite
    const steepness = 1.0 - smoothstep(0.45, 0.85, ny);
    outColor.copy(rockTint).lerp(darkBasaltTint, steepness * 0.68);

    // Highland turf & rusty bracken-peat moorland on gentler mid/upper terraces
    const uplandMask = smoothstep(1.3, 4.8, y) * smoothstep(0.62, 0.88, ny);
    const heatherPatch = smoothstep(0.44, 0.72, fbm2D(x * 0.09 + 5.2, z * 0.09 - 3.1, 3));
    outColor.lerp(highlandTurfTint, uplandMask * 0.62);
    outColor.lerp(moorHeatherTint, uplandMask * heatherPatch * 0.55);

    // Dark wet shingle shore near tide line
    const shoreMask = 1.0 - smoothstep(-0.2, 1.35, y);
    outColor.lerp(wetShingleTint, shoreMask * 0.72);

    // Compacted dark peat footpath
    const { dist } = distanceToPathXZ(x, z);
    if (dist < 2.1) {
      const pathTintMask = 1.0 - smoothstep(0.55, 1.85, dist);
      outColor.lerp(peatPathTint, pathTintMask * 0.78);
    }

    colors[i * 3] = outColor.r;
    colors[i * 3 + 1] = outColor.g;
    colors[i * 3 + 2] = outColor.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'highland_coastal_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  setStagecraftMeta(mesh, { role: 'terrain', allowFloat: true, allowOverlap: true });

  const pathCurve = buildFootpathCurve();

  return {
    mesh,
    pathCurve,
    dispose() {
      geometry.dispose();
    },
  };
}
