import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, createRng, fbm2D, lerp, smoothstep } from './noise.ts';
import {
  CAIRN_POS,
  getPathInfo,
  getTerrainHeight,
  getTerrainNormal,
  isNearJetty,
  WIND_DIR,
} from './terrain.ts';
import type { SceneTextures } from './textures.ts';

export interface FoliageSystem {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

/**
 * Builds a tapered tubular BufferGeometry along a 3D spline with vertex colors
 * transitioning from dark charcoal-brown lower bark to Scots pine cinnamon-ochre upper bark.
 */
function buildTaperedBranch(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs: number,
  radialSegs: number,
  barkColorStart: THREE.Color,
  barkColorEnd: THREE.Color,
  rng: () => number
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const vertCount = (tubularSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const col = new THREE.Color();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    const N = frames.normals[i];
    const B = frames.binormals[i];

    // Subtle root flare near t=0 and natural taper
    const flare = t < 0.14 ? 1 + (1 - t / 0.14) * 0.32 : 1.0;
    const radius = lerp(rStart, rEnd, Math.pow(t, 0.85)) * flare;
    col.copy(barkColorStart).lerp(barkColorEnd, smoothstep(0.15, 0.85, t));

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Subtle bark knobbiness
      const gnarl = 1.0 + (rng() - 0.5) * 0.08;
      nrm
        .set(
          cosT * N.x + sinT * B.x,
          cosT * N.y + sinT * B.y,
          cosT * N.z + sinT * B.z
        )
        .normalize();

      const idx = i * (radialSegs + 1) + j;
      positions[idx * 3] = pt.x + nrm.x * radius * gnarl;
      positions[idx * 3 + 1] = pt.y + nrm.y * radius * gnarl;
      positions[idx * 3 + 2] = pt.z + nrm.z * radius * gnarl;

      normals[idx * 3] = nrm.x;
      normals[idx * 3 + 1] = nrm.y;
      normals[idx * 3 + 2] = nrm.z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t * 3.0;

      // Slight ambient darkening on underside of curving branches
      const shade = 0.82 + clamp(nrm.y * 0.22 + 0.14, 0, 0.28);
      colors[idx * 3] = col.r * shade;
      colors[idx * 3 + 1] = col.g * shade;
      colors[idx * 3 + 2] = col.b * shade;
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * (radialSegs + 1) + j;
      const b = (i + 1) * (radialSegs + 1) + j;
      const c = (i + 1) * (radialSegs + 1) + (j + 1);
      const d = i * (radialSegs + 1) + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(indices);
  return geom;
}

/**
 * Adds a layered flat-topped Scots pine needle pad composed of organically tilted
 * needle-spray cards around a bough tip, flagged gently toward +X (the local wind direction).
 */
function appendNeedlePad(
  targetList: THREE.BufferGeometry[],
  center: THREE.Vector3,
  radiusX: number,
  radiusZ: number,
  thickness: number,
  cardCount: number,
  rng: () => number
): void {
  const cTop = new THREE.Color(0xb6cbb9);
  const cMid = new THREE.Color(0x8fa694);
  const cShadow = new THREE.Color(0x5d7062);
  const cTmp = new THREE.Color();

  for (let i = 0; i < cardCount; i++) {
    const layerT = i / Math.max(1, cardCount - 1);
    const angle = (i / cardCount) * Math.PI * 2 + (rng() - 0.5) * 0.7;
    const radialDist = Math.pow(rng(), 0.75) * 0.65;

    // Wind-flagged offset toward +X
    const ox = Math.cos(angle) * radiusX * radialDist + radiusX * 0.16;
    const oz = Math.sin(angle) * radiusZ * radialDist;
    const oy = (layerT - 0.4) * thickness + (rng() - 0.5) * 0.16;

    const cardW = (1.12 + rng() * 0.58) * Math.max(radiusX, radiusZ) * 0.96;
    const cardH = cardW * (0.82 + rng() * 0.28);

    const plane = new THREE.PlaneGeometry(cardW, cardH, 2, 2);
    // Subtle organic dome bend on each spray quad so it catches light from all angles
    const pPos = plane.attributes.position as THREE.BufferAttribute;
    const pCols = new Float32Array(pPos.count * 3);

    const shadeVal = clamp(0.32 + layerT * 0.68, 0, 1);
    cTmp.copy(cShadow).lerp(cMid, clamp(shadeVal * 1.4, 0, 1));
    if (shadeVal > 0.65) {
      cTmp.lerp(cTop, (shadeVal - 0.65) * 1.7);
    }
    const jitter = 0.88 + rng() * 0.22;
    cTmp.multiplyScalar(jitter);

    for (let v = 0; v < pPos.count; v++) {
      const vx = pPos.getX(v);
      const vy = pPos.getY(v);
      const edgeDist = Math.hypot(vx / (cardW * 0.5), vy / (cardH * 0.5));
      // Gently cup the spray downward at outer fringes
      pPos.setZ(v, -edgeDist * edgeDist * 0.14);

      const vertAO = 0.85 + 0.18 * clamp(1 - edgeDist * 0.35, 0, 1);
      pCols[v * 3] = cTmp.r * vertAO;
      pCols[v * 3 + 1] = cTmp.g * vertAO;
      pCols[v * 3 + 2] = cTmp.b * vertAO;
    }
    plane.setAttribute('color', new THREE.BufferAttribute(pCols, 3));

    // Mostly horizontal-ish flat umbrella sprays with a couple cross-angled filler cards
    const isCross = i % 3 === 2;
    const rx = isCross ? (rng() - 0.5) * 0.7 : -Math.PI * 0.5 + (rng() - 0.5) * 0.58;
    const ry = rng() * Math.PI * 2;
    const rz = (rng() - 0.5) * 0.42 - 0.14; // subtle wind-sheared tilt

    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(center.x + ox, center.y + oy, center.z + oz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1)
    );
    plane.applyMatrix4(m);
    plane.computeVertexNormals();
    targetList.push(plane);
  }
}

interface PineArchetype {
  barkGeom: THREE.BufferGeometry;
  foliageGeom: THREE.BufferGeometry;
}

/**
 * Generates a bespoke wind-bent Scottish Scots pine archetype.
 * Local +X is the leeward (wind-blown) direction; root extends down to y = -1.15m so it never floats on slopes.
 */
function createScotsPineArchetype(
  seed: number,
  height: number,
  lean: number,
  trunkRadius: number,
  branchCount: number
): PineArchetype {
  const rng = createRng(seed);
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const cLowerBark = new THREE.Color(0x4a3b32);
  const cUpperBark = new THREE.Color(0x885842); // signature Scots pine reddish-cinnamon upper bark
  const cTwigBark = new THREE.Color(0x6b4b39);

  // Main wind-bent trunk spline (starts deeply underground at y = -1.15m)
  const trunkPts = [
    new THREE.Vector3(-lean * 0.08, -1.15, 0),
    new THREE.Vector3(0, 0.0, 0),
    new THREE.Vector3(lean * 0.22 + (rng() - 0.5) * 0.22, height * 0.28, (rng() - 0.5) * 0.35),
    new THREE.Vector3(lean * 0.56 + (rng() - 0.5) * 0.25, height * 0.58, (rng() - 0.5) * 0.42),
    new THREE.Vector3(lean * 0.88, height * 0.83, (rng() - 0.5) * 0.32),
    new THREE.Vector3(lean * 1.12, height, (rng() - 0.5) * 0.25),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  barkParts.push(
    buildTaperedBranch(trunkPts, trunkRadius, trunkRadius * 0.24, 14, 7, cLowerBark, cUpperBark, rng)
  );

  // Crown umbrella canopy pads at the wind-sheared summit
  const crownTip = trunkPts[trunkPts.length - 1];
  appendNeedlePad(
    foliageParts,
    crownTip.clone().add(new THREE.Vector3(0.35, 0.12, 0)),
    1.65 + rng() * 0.35,
    1.35 + rng() * 0.3,
    0.72,
    10,
    rng
  );

  // Gnarled wind-flagged primary & secondary branches sprouting along the upper 55% of the trunk
  for (let b = 0; b < branchCount; b++) {
    const frac = 0.46 + (b / Math.max(1, branchCount - 1)) * 0.44 + (rng() - 0.5) * 0.04;
    const origin = trunkCurve.getPoint(clamp(frac, 0.42, 0.94));

    // Branches strongly favor the leeward (+X) hemisphere due to coastal wind pruning
    const azimSpread = ((b % 2 === 0 ? 1 : -1) * (0.35 + rng() * 0.85)) + (rng() - 0.5) * 0.35;
    const bLen = (1.6 + rng() * 1.35) * (1.15 - (frac - 0.45) * 0.65);

    const dirX = Math.cos(azimSpread) * 0.72 + 0.45; // wind-flagged toward +X
    const dirZ = Math.sin(azimSpread) * 0.88;
    const rise = 0.25 + rng() * 0.45;

    const midPt = origin
      .clone()
      .add(new THREE.Vector3(dirX * bLen * 0.52, rise * bLen * 0.35 - 0.08, dirZ * bLen * 0.52));
    const endPt = origin
      .clone()
      .add(new THREE.Vector3(dirX * bLen, rise * bLen * 0.65 + 0.14, dirZ * bLen));

    const bRad = trunkRadius * (0.42 - (frac - 0.45) * 0.22);
    barkParts.push(
      buildTaperedBranch(
        [origin, midPt, endPt],
        Math.max(0.055, bRad),
        0.025,
        7,
        5,
        cUpperBark,
        cTwigBark,
        rng
      )
    );

    // Flat wind-sheared needle pad gripping the branch tip
    const padSize = 1.05 + rng() * 0.5;
    appendNeedlePad(foliageParts, endPt, padSize * 1.15, padSize * 0.92, 0.55, 7, rng);

    // Secondary sub-twig on larger lower limbs for rich silhouette layering
    if (b < 3 && rng() > 0.25) {
      const subEnd = midPt
        .clone()
        .add(new THREE.Vector3(dirX * bLen * 0.48 + 0.25, 0.34, dirZ * bLen * 0.3 + (rng() - 0.5) * 0.65));
      barkParts.push(
        buildTaperedBranch([midPt, subEnd], Math.max(0.035, bRad * 0.65), 0.018, 4, 4, cUpperBark, cTwigBark, rng)
      );
      appendNeedlePad(foliageParts, subEnd, padSize * 0.85, padSize * 0.72, 0.42, 5, rng);
    }
  }

  const barkGeom = mergeGeometries(barkParts, false);
  const foliageGeom = mergeGeometries(foliageParts, false);
  for (const g of barkParts) g.dispose();
  for (const g of foliageParts) g.dispose();

  return { barkGeom, foliageGeom };
}

/**
 * Builds a single highland moorland grass & heather tuft geometry (crossed curved blades)
 * whose root sits at y = -0.05m so tufts never float on slopes.
 */
function createHeatherTuftGeometry(): THREE.BufferGeometry {
  const rng = createRng(99231);
  const parts: THREE.BufferGeometry[] = [];
  const bladeCount = 7;

  const cBase = new THREE.Color(0x474f37);
  const cTip = new THREE.Color(0xb8c0a8);

  for (let i = 0; i < bladeCount; i++) {
    const ang = (i / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const h = 0.34 + rng() * 0.28;
    const w = 0.065 + rng() * 0.035;
    const lean = 0.14 + rng() * 0.18;

    const segs = 3;
    const verts: number[] = [];
    const cols: number[] = [];
    const norms: number[] = [];
    const indices: number[] = [];

    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const px = -sinA;
    const pz = cosA;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const halfW = w * 0.5 * (1 - t * 0.88);
      const bend = t * t * lean;
      const cx = cosA * (0.04 + bend);
      const cz = sinA * (0.04 + bend);
      const cy = -0.05 + t * h;

      const c = cBase.clone().lerp(cTip, Math.pow(t, 0.85));

      for (const side of [-1, 1]) {
        verts.push(cx + px * halfW * side, cy, cz + pz * halfW * side);
        norms.push(cosA * 0.4, 0.85, sinA * 0.4);
        cols.push(c.r, c.g, c.b);
      }

      if (s < segs) {
        const baseIdx = s * 2;
        indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
        indices.push(baseIdx + 1, baseIdx + 3, baseIdx + 2);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setIndex(indices);
    parts.push(g);
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  return merged;
}

function attachWindSway(
  material: THREE.MeshStandardMaterial,
  timeUniform: { value: number },
  amplitude: number,
  minHeight: number
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWindTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float swayH = max(0.0, transformed.y - ${minHeight.toFixed(2)});
         #ifdef USE_INSTANCING
           vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
           float phase = instOrigin.x * 0.23 + instOrigin.z * 0.19;
         #else
           float phase = 0.0;
         #endif
         float gust = sin(uWindTime * 1.55 + phase + transformed.x * 0.45) * 0.65
                    + sin(uWindTime * 3.1 + phase * 1.7 + transformed.z * 0.6) * 0.35;
         transformed.x += gust * swayH * ${amplitude.toFixed(4)};
         transformed.z += gust * swayH * ${(amplitude * 0.45).toFixed(4)};`
      );
  };
}

export function createCoastalFoliage(textures: SceneTextures): FoliageSystem {
  const group = new THREE.Group();
  group.name = 'CoastalPinesAndHeather';

  const rng = createRng(314159);
  const windTimeUniform = { value: 0 };

  // 1. Build 4 distinct wind-bent Scottish Scots pine archetypes
  const archetypes: PineArchetype[] = [
    createScotsPineArchetype(101, 6.9, 1.55, 0.27, 6), // tall coastal sentinel
    createScotsPineArchetype(202, 5.5, 1.95, 0.24, 5), // heavily wind-swept headland pine
    createScotsPineArchetype(303, 6.2, 1.25, 0.25, 6), // stately sheltered highland pine
    createScotsPineArchetype(404, 4.3, 1.65, 0.21, 5), // gnarled stunted cliff-rim pine
  ];

  const barkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: textures.woodBump,
    bumpScale: 0.1,
    roughness: 0.93,
    metalness: 0.02,
  });

  const foliageMat = new THREE.MeshStandardMaterial({
    map: textures.pineNeedleMap,
    vertexColors: true,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0.0,
  });
  attachWindSway(foliageMat, windTimeUniform, 0.024, 1.4);

  // Align local +X of every pine archetype with WIND_DIR (blowing inland from SE -> NW)
  const windYaw = Math.atan2(-WIND_DIR.y, WIND_DIR.x);

  const pineBuckets: Array<Array<{ matrix: THREE.Matrix4; color: THREE.Color }>> = [
    [],
    [],
    [],
    [],
  ];
  const placedPines: Array<{ x: number; z: number; r: number }> = [];
  const dummy = new THREE.Object3D();
  const normal = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const slopeQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();

  const tryPlacePine = (
    x: number,
    z: number,
    variant: number,
    scale: number,
    strictSlope = true
  ): boolean => {
    const h = getTerrainHeight(x, z);
    if (h < 2.2 || h > 15.8) return false;

    getTerrainNormal(x, z, normal);
    const slope = 1 - normal.y;
    if (slope > (strictSlope ? 0.32 : 0.38)) return false;

    // Strict clearance from coastal footpath, stone cairn, timber jetty, and cairn hero sightline
    const path = getPathInfo(x, z);
    if (path.dist < path.width * 0.5 + 2.7) return false;
    if (Math.hypot(x - CAIRN_POS.x, z - CAIRN_POS.y) < 4.9) return false;
    if (isNearJetty(x, z, 3.6)) return false;
    // Keep clear view corridor from landing camera toward the stone cairn knoll
    if (x > -10.5 && x < -1.5 && z > 3.5 && z < 14.5) return false;

    const minSpacing = 3.8 * scale;
    for (const other of placedPines) {
      const sep = Math.max(minSpacing, other.r);
      const dx = x - other.x;
      const dz = z - other.z;
      if (dx * dx + dz * dz < sep * sep) return false;
    }

    // Sample lowest terrain height right around the root collar so trunk base NEVER floats
    const rFoot = 0.55 * scale;
    const minRootH = Math.min(
      h,
      getTerrainHeight(x + rFoot, z),
      getTerrainHeight(x - rFoot, z),
      getTerrainHeight(x, z + rFoot),
      getTerrainHeight(x, z - rFoot)
    );
    const rootY = Math.min(h, minRootH + 0.12);

    // Follow terrain slope subtly (~22%) so roots grip the slope while trunk grows skyward & leeward
    const gentleNormal = up.clone().lerp(normal, 0.22).normalize();
    slopeQuat.setFromUnitVectors(up, gentleNormal);
    yawQuat.setFromAxisAngle(up, windYaw + (rng() - 0.5) * 0.42);

    dummy.position.set(x, rootY, z);
    dummy.quaternion.copy(slopeQuat).multiply(yawQuat);
    dummy.scale.set(
      scale * (0.94 + rng() * 0.14),
      scale * (0.92 + rng() * 0.18),
      scale * (0.94 + rng() * 0.14)
    );
    dummy.updateMatrix();

    // Subtle cool-green Scots pine foliage tint variation per tree
    const shade = 0.92 + rng() * 0.22;
    const pineCol = new THREE.Color().setRGB(
      shade * (0.94 + rng() * 0.08),
      shade * (1.0 + rng() * 0.06),
      shade * (0.95 + rng() * 0.08)
    );

    pineBuckets[variant % archetypes.length].push({
      matrix: dummy.matrix.clone(),
      color: pineCol,
    });
    placedPines.push({ x, z, r: 3.6 * scale });
    return true;
  };

  // Curated hero Scots pines framing the coastal headland, cairn ridge backdrop, and cove bluff
  const heroPines: Array<[number, number, number, number]> = [
    [-14.5, 6.2, 1, 0.96],   // gnarled windswept sentinel on SW mossy headland
    [-18.8, 9.2, 3, 0.86],   // stunted wind-sheared coastal edge pine
    [-21.2, 2.5, 0, 1.08],   // tall Scots pine framing the left hillside
    [-12.2, -4.2, 0, 1.12],  // tall Scots pine rising behind-left of the cairn knoll
    [-7.8, -6.5, 2, 1.04],   // companion highland pine crowning the ridge behind cairn
    [-0.2, -4.6, 1, 0.98],   // wind-bent pine on the bluff overlooking the cove & jetty
    [5.2, -3.2, 3, 0.9],     // windswept sentinel above the north cove shore
    [11.2, -6.2, 1, 1.02],   // windswept pine clinging to the north cove brow
    [17.5, -8.8, 0, 1.04],   // tall pine along the north-east bluff
    [24.5, -5.2, 1, 0.92],   // eastern headland wind-bent pine
    [28.0, 0.8, 3, 0.84],    // stunted sentinel overlooking the outer cove
    [-25.5, -2.5, 2, 1.14],  // upper western grove flanking footpath
    [-28.5, -7.8, 0, 1.12],  // upper trailside sentinel
  ];

  for (const [px, pz, v, sc] of heroPines) {
    tryPlacePine(px, pz, v, sc, false);
  }

  // Procedural coastal groves across highland slopes & sheltered cliff shoulders
  let pineAttempts = 0;
  let pineTotal = placedPines.length;
  while (pineTotal < 38 && pineAttempts < 1600) {
    pineAttempts++;
    const x = -50 + rng() * 94;
    const z = -34 + rng() * 50;

    const h = getTerrainHeight(x, z);
    if (h < 2.5 || h > 14.8) continue;

    // Clump naturally using broad noise so open moorland heather clearings stay readable
    const groveNoise = fbm2D(x * 0.055 + 4.3, z * 0.055 - 8.1, 3) * 0.5 + 0.5;
    if (groveNoise < 0.36) continue;

    // Smaller wind-stunted pines near exposed coastline, taller in sheltered inland hollows
    const coastalExposure = smoothstep(2.5, 11.0, h);
    const scale = lerp(0.76, 1.12, coastalExposure) * (0.85 + rng() * 0.25);
    const variant = coastalExposure < 0.45 ? (rng() < 0.6 ? 3 : 1) : Math.floor(rng() * 4);

    if (tryPlacePine(x, z, variant, scale, true)) {
      pineTotal++;
    }
  }

  // Emit InstancedMeshes (bark + foliage per archetype = 8 draw calls total)
  for (let a = 0; a < archetypes.length; a++) {
    const list = pineBuckets[a];
    if (list.length === 0) continue;

    const barkInst = new THREE.InstancedMesh(archetypes[a].barkGeom, barkMat, list.length);
    barkInst.castShadow = true;
    barkInst.receiveShadow = true;

    const foliageInst = new THREE.InstancedMesh(archetypes[a].foliageGeom, foliageMat, list.length);
    foliageInst.castShadow = true;
    foliageInst.receiveShadow = true;

    for (let i = 0; i < list.length; i++) {
      barkInst.setMatrixAt(i, list[i].matrix);
      foliageInst.setMatrixAt(i, list[i].matrix);
      foliageInst.setColorAt(i, list[i].color);
    }

    barkInst.instanceMatrix.needsUpdate = true;
    foliageInst.instanceMatrix.needsUpdate = true;
    if (foliageInst.instanceColor) foliageInst.instanceColor.needsUpdate = true;

    group.add(barkInst);
    group.add(foliageInst);
  }

  // 2. Highland moorland grass & purple-russet heather tufts (1 draw call)
  const tuftGeom = createHeatherTuftGeometry();
  const tuftMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.94,
    metalness: 0.0,
  });
  attachWindSway(tuftMat, windTimeUniform, 0.14, 0.0);

  const tuftMatrices: THREE.Matrix4[] = [];
  const tuftColors: THREE.Color[] = [];

  const cGrassOlive = new THREE.Color(0x4d6035);
  const cGrassOchre = new THREE.Color(0x7c6f42);
  const cHeatherMauve = new THREE.Color(0x754e62);
  const cHeatherRusset = new THREE.Color(0x735240);

  const maxTufts = 2650;
  let tuftAttempts = 0;
  while (tuftMatrices.length < maxTufts && tuftAttempts < 13500) {
    tuftAttempts++;
    // Concentrate density in the hero midground/foreground highlands & around cairn/path shoulders
    const focus = rng() < 0.74;
    const x = focus ? -34 + rng() * 68 : -58 + rng() * 116;
    const z = focus ? -26 + rng() * 44 : -54 + rng() * 76;

    const h = getTerrainHeight(x, z);
    if (h < 1.65 || h > 24.0) continue;

    getTerrainNormal(x, z, normal);
    if (1 - normal.y > 0.34) continue;

    // Strictly off the footpath, cairn base, and jetty
    const path = getPathInfo(x, z);
    if (path.dist < path.width * 0.5 + 0.58) continue;
    if (Math.hypot(x - CAIRN_POS.x, z - CAIRN_POS.y) < 1.85) continue;
    if (isNearJetty(x, z, 1.3)) continue;

    const gentleN = up.clone().lerp(normal, 0.65).normalize();
    slopeQuat.setFromUnitVectors(up, gentleN);
    yawQuat.setFromAxisAngle(up, rng() * Math.PI * 2);

    const sc = 0.72 + rng() * 0.85;
    dummy.position.set(x, h - 0.03, z);
    dummy.quaternion.copy(slopeQuat).multiply(yawQuat);
    dummy.scale.set(sc * (0.95 + rng() * 0.35), sc * (0.72 + rng() * 0.5), sc * (0.95 + rng() * 0.35));
    dummy.updateMatrix();
    tuftMatrices.push(dummy.matrix.clone());

    // Patchy Scottish highland coloration: moss-olive sedge, golden moor grass, and heather clusters
    const nPatch = fbm2D(x * 0.1 + 29.4, z * 0.1 + 15.1, 3) * 0.5 + 0.5;
    const col = new THREE.Color();
    if (nPatch > 0.58 && h > 3.0) {
      col.copy(cHeatherMauve).lerp(cHeatherRusset, rng() * 0.5);
    } else if (nPatch < 0.42) {
      col.copy(cGrassOchre).lerp(cGrassOlive, rng() * 0.45);
    } else {
      col.copy(cGrassOlive).lerp(cGrassOchre, rng() * 0.55);
    }
    col.multiplyScalar(0.84 + rng() * 0.32);
    tuftColors.push(col);
  }

  const tuftInst = new THREE.InstancedMesh(tuftGeom, tuftMat, tuftMatrices.length);
  tuftInst.receiveShadow = true;
  for (let i = 0; i < tuftMatrices.length; i++) {
    tuftInst.setMatrixAt(i, tuftMatrices[i]);
    tuftInst.setColorAt(i, tuftColors[i]);
  }
  tuftInst.instanceMatrix.needsUpdate = true;
  if (tuftInst.instanceColor) tuftInst.instanceColor.needsUpdate = true;
  group.add(tuftInst);

  return {
    group,
    update(elapsed: number) {
      windTimeUniform.value = elapsed;
    },
  };
}
