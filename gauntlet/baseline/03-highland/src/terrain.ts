import * as THREE from 'three';
import { clamp, fbm2D, lerp, ridged2D, smootherstep, smoothstep } from './noise.ts';
import type { SceneTextures } from './textures.ts';

export const WATER_LEVEL = 0.0;
export const TERRAIN_SIZE = 180;
export const TERRAIN_SEGMENTS = 220;

// Prevailing wind blows inland from the sea cove (SE -> NW)
export const WIND_DIR = new THREE.Vector2(-0.78, -0.625).normalize();

// Key landmark coordinates shared across all scene modules
export const CAIRN_POS = new THREE.Vector2(-5.4, 1.4);
export const JETTY_START = new THREE.Vector2(4.4, 8.2);
export const JETTY_DIR = new THREE.Vector2(0.83, 0.558).normalize();
export const JETTY_LENGTH = 15.6;
export const JETTY_WIDTH = 2.45;
export const JETTY_DECK_Y = 1.46;

export interface PathSample {
  x: number;
  z: number;
  y: number;
  t: number;
  width: number;
}

export interface PathInfo {
  dist: number;
  t: number;
  width: number;
  pathY: number;
  closestX: number;
  closestZ: number;
}

const PATH_CONTROL_POINTS = [
  new THREE.Vector3(-34, 0, -11.5),
  new THREE.Vector3(-21, 0, -5.5),
  new THREE.Vector3(-11.5, 0, 1.8),
  new THREE.Vector3(-4.2, 0, 5.4),
  new THREE.Vector3(0.4, 0, 6.9),
  new THREE.Vector3(4.4, 0, 8.2),
];

function evaluateRawTerrain(x: number, z: number): number {
  const warpX = fbm2D(x * 0.03 + 4.1, z * 0.03 - 2.3, 3) * 4.4;
  const warpZ = fbm2D(x * 0.03 - 6.7, z * 0.03 + 5.9, 3) * 4.4;
  const wx = x + warpX;
  const wz = z + warpZ;

  // Main curving coastline: land to NW/N, sea cove to SE/S
  const mainCoast = -0.32 * wx - 0.95 * wz + 9.2;

  // Sheltered sea cove bay around (14.5, 12.5)
  const dxCove = (wx - 14.5) / 14.5;
  const dzCove = (wz - 12.5) / 13.5;
  const coveBowl = Math.exp(-(dxCove * dxCove + dzCove * dzCove));

  // Dramatic eastern coastal headland wrapping around the far right of the cove
  const dxHead = (wx - 35.0) / 15.5;
  const dzHead = (wz + 3.0) / 18.0;
  const eastHeadland = Math.exp(-(dxHead * dxHead + dzHead * dzHead));

  // Gentle western moorland promontory framing the left foreground
  const dxWest = (wx + 24.0) / 17.0;
  const dzWest = (wz - 5.5) / 14.5;
  const westHeadland = Math.exp(-(dxWest * dxWest + dzWest * dzWest));

  let landField =
    mainCoast * 1.0 -
    coveBowl * 9.5 +
    eastHeadland * 18.5 +
    westHeadland * 6.0;

  const openSeaPush = smoothstep(13, 30, z) * smoothstep(-34, 12, x);
  landField -= openSeaPush * 10.5;

  let h = 0;
  if (landField < 0) {
    const seaT = smoothstep(0, -24, landField);
    const bedNoise = fbm2D(x * 0.08, z * 0.08, 3) * 0.55;
    h = -seaT * 6.5 + bedNoise * seaT;
  } else {
    // 1) Rolling coastal highland meadow/heather slope near the cove shore
    const coastalSlope = Math.pow(landField, 0.84) * 0.4;

    // 2) Sculpted basalt coastal cliffs rising gracefully behind the meadow
    //    (keeps brooding overcast dawn sky visible across the top third of the hero view)
    const cliffRamp = smoothstep(16, 44, landField);
    const cliffRise = cliffRamp * cliffRamp * 15.2;

    const broadRoll = fbm2D(x * 0.028 + 11.2, z * 0.028 - 8.4, 4) * 2.5;
    const crags = ridged2D(x * 0.056 - 3.7, z * 0.056 + 9.1, 4) * (1.35 + cliffRamp * 6.2);
    const micro = fbm2D(x * 0.15 + 21.0, z * 0.15 - 14.0, 3) * 0.48;

    h =
      coastalSlope +
      cliffRise +
      broadRoll * smoothstep(1.5, 11, landField) +
      crags * smoothstep(2.5, 16, landField) +
      micro * smoothstep(0, 4, landField);

    // Craggy horizontal basalt strata ledges on upper cliff walls
    const strataMask = smoothstep(5.5, 13.5, h) * smoothstep(14, 26, landField);
    const strataStep = Math.sin(h * 1.55 + fbm2D(x * 0.09, z * 0.09, 2) * 1.5);
    h += strataStep * 0.52 * strataMask;
  }

  // Far northern highland cliff silhouette framing the horizon (undulating ridge, not a flat wall)
  const northWall = smoothstep(-26, -66, z);
  if (northWall > 0) {
    const ridgeShape = 0.55 + 0.45 * Math.sin(x * 0.055 + 1.1);
    const nRidge = ridged2D(x * 0.036 + 5.2, z * 0.036 + 2.8, 4);
    h += northWall * (6.5 + nRidge * 11.5) * ridgeShape;
  }

  // Rugged stepped basalt sea stack in the outer right cove (34.5, 20.5)
  const sx = x - 34.5;
  const sz = z - 20.5;
  const stackNoise = fbm2D(x * 0.14 + 3.4, z * 0.14 - 5.1, 3) * 2.4;
  const stackDist = Math.hypot(sx * 0.92, sz * 1.15) + stackNoise;
  if (stackDist < 10.5) {
    const rim = 1 - smoothstep(2.8, 10.5, stackDist);
    const terrace = Math.min(1.0, Math.pow(rim, 0.72) * 1.25);
    const topCrag = ridged2D(x * 0.25 + 2.1, z * 0.25 - 4.7, 3) * 1.8;
    const ledges = Math.sin(terrace * 9.5) * 0.35 * rim;
    const stackH = -4.2 + terrace * 9.6 + topCrag * rim + ledges;
    h = Math.max(h, stackH);
  }

  // Lower jagged tidal skerry reef at (25.5, 25.5)
  const rx = x - 25.5;
  const rz = z - 25.5;
  const reefNoise = fbm2D(x * 0.18 - 7.1, z * 0.18 + 2.9, 3) * 1.4;
  const reefDist = Math.hypot(rx * 1.1, rz * 1.3) + reefNoise;
  if (reefDist < 6.8) {
    const t = 1 - smoothstep(1.2, 6.8, reefDist);
    const reefH =
      -3.8 +
      Math.min(1.0, Math.pow(t, 0.78) * 1.2) * 5.6 +
      ridged2D(x * 0.3, z * 0.3, 2) * 0.85 * t;
    h = Math.max(h, reefH);
  }

  // Prominent rocky knoll for the weathered stone cairn at CAIRN_POS (-5.4, 1.4)
  const dCairn = Math.hypot(x - CAIRN_POS.x, z - CAIRN_POS.y);
  if (dCairn < 6.4) {
    const knoll = 1 - smootherstep(0.9, 6.4, dCairn);
    h += knoll * 2.1;
    const flatTop = 1 - smootherstep(0.0, 2.0, dCairn);
    h = lerp(h, Math.max(h, 5.25), flatTop * 0.75);
  }

  // Grade shore landing around JETTY_START (4.4, 8.2) & underwater cove seabed along jetty
  const relJx = x - JETTY_START.x;
  const relJz = z - JETTY_START.y;
  const alongJ = relJx * JETTY_DIR.x + relJz * JETTY_DIR.y;
  const perpJ = Math.abs(-relJx * JETTY_DIR.y + relJz * JETTY_DIR.x);

  if (alongJ > -4.5 && alongJ < 20.0 && perpJ < 8.5) {
    const latBlend = 1 - smootherstep(1.6, 8.5, perpJ);
    const targetProfile =
      alongJ < 0
        ? 1.24 - alongJ * 0.28
        : 1.24 - smoothstep(0, 3.2, alongJ) * 1.55 - smoothstep(2.0, 16.5, alongJ) * 4.15;
    const alongBlend =
      smoothstep(-4.5, -1.2, alongJ) * (1 - smoothstep(15.5, 20.0, alongJ));
    h = lerp(h, targetProfile, latBlend * alongBlend * 0.9);
  }

  return h;
}

const pathSamples: PathSample[] = (() => {
  const curve = new THREE.CatmullRomCurve3(PATH_CONTROL_POINTS, false, 'catmullrom', 0.45);
  const count = 64;
  const raw: PathSample[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const pt = curve.getPoint(t);
    const width = lerp(1.55, 1.75, smoothstep(0.65, 1.0, t));
    raw.push({
      x: pt.x,
      z: pt.z,
      y: evaluateRawTerrain(pt.x, pt.z),
      t,
      width,
    });
  }

  for (let pass = 0; pass < 4; pass++) {
    const nextY = raw.map((s) => s.y);
    for (let i = 1; i < raw.length - 1; i++) {
      nextY[i] = raw[i - 1].y * 0.25 + raw[i].y * 0.5 + raw[i + 1].y * 0.25;
    }
    for (let i = 1; i < raw.length - 1; i++) {
      raw[i].y = nextY[i];
    }
  }
  raw[raw.length - 1].y = 1.24;
  return raw;
})();

export function getPathSamples(): readonly PathSample[] {
  return pathSamples;
}

export function getPathInfo(x: number, z: number): PathInfo {
  let minDistSq = Infinity;
  let bestT = 0;
  let bestWidth = 1.6;
  let bestY = 0;
  let bestX = 0;
  let bestZ = 0;

  for (let i = 0; i < pathSamples.length - 1; i++) {
    const a = pathSamples[i];
    const b = pathSamples[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    const proj = lenSq > 1e-6 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / lenSq, 0, 1) : 0;
    const cx = a.x + abx * proj;
    const cz = a.z + abz * proj;
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDistSq) {
      minDistSq = dSq;
      bestT = lerp(a.t, b.t, proj);
      bestWidth = lerp(a.width, b.width, proj);
      bestY = lerp(a.y, b.y, proj);
      bestX = cx;
      bestZ = cz;
    }
  }

  return {
    dist: Math.sqrt(minDistSq),
    t: bestT,
    width: bestWidth,
    pathY: bestY,
    closestX: bestX,
    closestZ: bestZ,
  };
}

export function getTerrainHeight(x: number, z: number): number {
  let h = evaluateRawTerrain(x, z);

  const p = getPathInfo(x, z);
  const outer = p.width * 2.1;
  if (p.dist < outer) {
    const w = 1 - smootherstep(p.width * 0.45, outer, p.dist);
    const rut = (1 - smootherstep(0, p.width * 0.72, p.dist)) * 0.09;
    h = lerp(h, p.pathY - rut, w * 0.88);
  }

  return h;
}

export function getTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.35;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return out.set(hL - hR, 2 * eps, hD - hU).normalize();
}

export function isNearJetty(x: number, z: number, margin = 1.2): boolean {
  const rx = x - JETTY_START.x;
  const rz = z - JETTY_START.y;
  const along = rx * JETTY_DIR.x + rz * JETTY_DIR.y;
  const perp = Math.abs(-rx * JETTY_DIR.y + rz * JETTY_DIR.x);
  return along > -2.6 - margin && along < JETTY_LENGTH + margin && perp < JETTY_WIDTH * 0.5 + margin;
}

/**
 * Injects world-space basalt cliff stratification, vertical fracture crevices,
 * meter-scale highland turf/gravel mottling, and wet intertidal shoreline sheen.
 */
function enhanceTerrainMaterial(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;
         varying vec3 vTerrainWorldNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;
         varying vec3 vTerrainWorldNorm;

         float tHash(vec2 p) {
           return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
         }
         float tNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
             mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }
         float tFbm(vec2 p) {
           float v = 0.0;
           float a = 0.5;
           for (int i = 0; i < 3; i++) {
             v += a * tNoise(p);
             p *= 2.07;
             a *= 0.5;
           }
           return v;
         }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 wp = vTerrainWorldPos;
         float wSlope = clamp(1.0 - vTerrainWorldNorm.y, 0.0, 1.0);
         float rockFace = smoothstep(0.2, 0.48, wSlope);

         // World-space stratified Scottish basalt/gneiss detail (zero vertical UV stretch on cliffs!)
         float sideCoord = wp.x * 0.72 + wp.z * 0.69;
         float warp = tFbm(vec2(sideCoord * 0.22, wp.y * 0.18)) * 2.2;
         float strata = sin(wp.y * 2.4 + warp) * 0.5 + 0.5;
         float fineStrata = sin(wp.y * 6.8 + warp * 1.9) * 0.5 + 0.5;
         float vertCrack = tFbm(vec2(sideCoord * 0.95, wp.y * 0.16));
         float fracture = smoothstep(0.24, 0.52, vertCrack);
         float rockMicro = tFbm(vec2(sideCoord * 1.6, wp.y * 1.6));

         // Darken crevices and band horizontal cliff ledges
         float cliffShade = mix(0.48, 1.08, strata * 0.55 + fineStrata * 0.2 + rockMicro * 0.25);
         cliffShade *= mix(0.62, 1.0, fracture);

         // Meter-scale highland turf & gravel mottling on flatter terrain
         float turfGrain = tFbm(wp.xz * 0.85) * 0.6 + tNoise(wp.xz * 3.4) * 0.4;
         float turfShade = mix(0.76, 1.16, turfGrain);

         diffuseColor.rgb *= mix(turfShade, cliffShade, rockFace);

         // Damp darkened basalt band near coastal splash zone
         float splashWet = 1.0 - smoothstep(0.0, 1.45, wp.y);
         diffuseColor.rgb *= mix(1.0, 0.58, splashWet * 0.78);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         float shoreWetRough = 1.0 - smoothstep(-0.1, 1.35, vTerrainWorldPos.y);
         roughnessFactor = mix(roughnessFactor, 0.28, shoreWetRough * 0.82);`
      );
  };
}

export function createTerrainMesh(textures: SceneTextures): THREE.Mesh {
  const geom = new THREE.PlaneGeometry(
    TERRAIN_SIZE,
    TERRAIN_SIZE,
    TERRAIN_SEGMENTS,
    TERRAIN_SEGMENTS
  );
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const count = pos.count;

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, getTerrainHeight(x, z));
  }

  geom.computeVertexNormals();

  const norm = geom.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(count * 3);

  // Authentic moody overcast-dawn Scottish highland palette
  const cSeabed = new THREE.Color(0x101c20);
  const cWetSlate = new THREE.Color(0x252d31);
  const cDryBasalt = new THREE.Color(0x32393e);
  const cStrataLight = new THREE.Color(0x4c5457);
  const cMoss = new THREE.Color(0x3c502c);
  const cMoorGrass = new THREE.Color(0x635b38);
  const cHeather = new THREE.Color(0x5e4150);
  const cLichen = new THREE.Color(0x67725f);
  const cPathPeat = new THREE.Color(0x584e42);
  const cPathGravel = new THREE.Color(0x787166);

  const tmp = new THREE.Color();
  const rockCol = new THREE.Color();
  const turfCol = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);
    const slope = clamp(1 - ny, 0, 1);

    const nLarge = fbm2D(x * 0.06 + 3.1, z * 0.06 - 7.4, 3) * 0.5 + 0.5;
    const nMed = fbm2D(x * 0.17 - 12.2, z * 0.17 + 8.5, 3) * 0.5 + 0.5;
    const nHeather = fbm2D(x * 0.09 + 29.4, z * 0.09 + 15.1, 3) * 0.5 + 0.5;
    const strataBand = Math.sin(y * 1.9 + nLarge * 2.5) * 0.5 + 0.5;

    // 1. Dark sculpted basalt & gneiss cliff faces with subtle sea-lichen
    rockCol.copy(cDryBasalt).lerp(cStrataLight, strataBand * 0.42 + nMed * 0.16);
    if (y > 2.5 && nMed > 0.62) {
      rockCol.lerp(cLichen, (nMed - 0.62) * 0.6);
    }

    // 2. Damp Scottish highland moss, golden-olive moor grass, and russet-purple heather
    turfCol.copy(cMoss).lerp(cMoorGrass, smoothstep(0.34, 0.74, nLarge));
    const heatherPatch = smoothstep(0.48, 0.72, nHeather) * smoothstep(2.2, 6.8, y);
    turfCol.lerp(cHeather, heatherPatch * 0.74);
    turfCol.multiplyScalar(0.86 + nMed * 0.26);

    // 3. Blend turf vs exposed dark basalt rock
    const rockMask = smoothstep(0.16, 0.36, slope + (nMed - 0.5) * 0.14);
    tmp.copy(turfCol).lerp(rockCol, rockMask);

    // 4. Worn coastal footpath (damp peat & slate gravel)
    const p = getPathInfo(x, z);
    if (p.dist < p.width * 1.35 && y > 0.45) {
      const pathMask = 1 - smootherstep(p.width * 0.4, p.width * 1.15, p.dist);
      const pathShade = cPathPeat.clone().lerp(cPathGravel, 0.3 + nMed * 0.7);
      tmp.lerp(pathShade, pathMask * 0.9);
    }

    // 5. Wet intertidal slate & submerged cove seabed
    if (y < 1.95) {
      const shoreRock = 1 - smoothstep(0.25, 1.95, y);
      tmp.lerp(cWetSlate, shoreRock * 0.85);
    }
    if (y < 0.75) {
      const wetLine = 1 - smoothstep(-0.3, 0.75, y);
      tmp.lerp(cSeabed, wetLine * 0.6);
    }
    if (y < -0.5) {
      const deep = smoothstep(-0.5, -4.0, y);
      tmp.lerp(cSeabed, deep * 0.92);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: textures.terrainBump,
    bumpScale: 0.38,
    roughnessMap: textures.terrainRoughness,
    roughness: 0.92,
    metalness: 0.04,
  });
  enhanceTerrainMaterial(mat);

  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'HighlandTerrain';
  return mesh;
}
