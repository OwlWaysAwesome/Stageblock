import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, createRng, fbm3D, smoothstep } from './noise.ts';
import {
  CAIRN_POS,
  getPathInfo,
  getPathSamples,
  getTerrainHeight,
  getTerrainNormal,
  isNearJetty,
} from './terrain.ts';
import type { SceneTextures } from './textures.ts';

function createBoulderGeometry(
  seed: number,
  detail: number,
  stretch: [number, number, number],
  angularity: number,
  mossStrength: number
): THREE.BufferGeometry {
  // Weld vertices first so IcosahedronGeometry produces smooth sculpted granite normals (not flat facets)
  const raw = new THREE.IcosahedronGeometry(1.0, detail);
  const geom = mergeVertices(raw, 1e-4);
  raw.dispose();
  const pos = geom.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const n1 = fbm3D(x * 1.45 + seed, y * 1.45 - seed * 0.6, z * 1.45 + seed * 1.2, 3);
    const n2 = fbm3D(x * 3.1 - seed * 0.8, y * 3.1 + seed, z * 3.1 - seed * 0.4, 2);

    // Subtle planar cleavage facets for authentic basalt/granite character
    const facet = Math.abs(n1) * angularity;
    const r = 1.0 + n1 * 0.32 + n2 * 0.1 - facet * 0.14;

    x *= r * stretch[0];
    y *= r * stretch[1];
    z *= r * stretch[2];

    // Slightly broader base so boulders settle heavily into soil
    if (y < 0) {
      x *= 1.0 + (-y) * 0.14;
      z *= 1.0 + (-y) * 0.14;
      y *= 0.82;
    }

    pos.setXYZ(i, x, y, z);
  }

  geom.computeVertexNormals();

  // Bake slope-aware highland moss & lichen vertex colors
  const norm = geom.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cDarkBase = new THREE.Color(0x282e32);
  const cMidRock = new THREE.Color(0x4b5154);
  const cMoss = new THREE.Color(0x41562d);
  const cLichen = new THREE.Color(0x74806b);
  const col = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    const patch = fbm3D(x * 2.2 + seed * 1.7, y * 2.2, z * 2.2 - seed, 3) * 0.5 + 0.5;
    const ao = smoothstep(-0.85, 0.35, y);

    col.copy(cDarkBase).lerp(cMidRock, clamp(ao * 0.8 + patch * 0.25, 0, 1));

    // Moss cap on upward-facing surfaces
    const upMask = smoothstep(0.36, 0.78, ny + (patch - 0.5) * 0.28) * mossStrength;
    col.lerp(cMoss, upMask * 0.82);

    // Occasional pale coastal lichen flecks on upper shoulders
    const lichenMask = smoothstep(0.64, 0.86, patch) * smoothstep(0.15, 0.65, ny) * mossStrength;
    col.lerp(cLichen, lichenMask * 0.42);

    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

interface BoulderPlacement {
  matrix: THREE.Matrix4;
  color: THREE.Color;
}

function sampleMinTerrainUnderFootprint(x: number, z: number, radius: number): {
  centerH: number;
  minH: number;
} {
  const centerH = getTerrainHeight(x, z);
  const r = Math.max(0.35, radius * 0.78);
  const h1 = getTerrainHeight(x + r, z);
  const h2 = getTerrainHeight(x - r, z);
  const h3 = getTerrainHeight(x, z + r);
  const h4 = getTerrainHeight(x, z - r);
  return {
    centerH,
    minH: Math.min(centerH, h1, h2, h3, h4),
  };
}

export function createMossyBoulders(textures: SceneTextures): THREE.Group {
  const group = new THREE.Group();
  group.name = 'MossyBoulders';

  const rng = createRng(582914);

  // 3 distinct smooth-sculpted boulder archetypes
  const geomMossyErratic = createBoulderGeometry(7.3, 3, [1.18, 0.78, 1.02], 0.16, 1.0);
  const geomAngularBasalt = createBoulderGeometry(21.9, 3, [1.28, 0.86, 0.94], 0.44, 0.72);
  const geomCliffOutcrop = createBoulderGeometry(43.5, 2, [1.55, 0.66, 1.15], 0.52, 0.48);

  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: textures.rockBump,
    bumpScale: 0.22,
    roughness: 0.84,
    metalness: 0.05,
  });

  const buckets: [BoulderPlacement[], BoulderPlacement[], BoulderPlacement[]] = [[], [], []];
  const dummy = new THREE.Object3D();
  const normal = new THREE.Vector3();
  const placed: Array<{ x: number; z: number; r: number }> = [];

  const tryAddBoulder = (
    x: number,
    z: number,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
    variant: 0 | 1 | 2,
    allowShallowWater = false
  ): boolean => {
    const footprintR = Math.max(scaleX, scaleZ) * 1.1;

    // Never encroach on the coastal footpath
    const path = getPathInfo(x, z);
    if (path.dist < path.width * 0.5 + footprintR + 0.68) return false;

    // Never encroach on cairn knoll summit, timber jetty, or outer sea stacks
    if (Math.hypot(x - CAIRN_POS.x, z - CAIRN_POS.y) < 2.8 + footprintR) return false;
    if (isNearJetty(x, z, footprintR + 0.95)) return false;
    if (Math.hypot(x - 34.5, z - 20.5) < 11.5 || Math.hypot(x - 25.5, z - 25.5) < 7.5) return false;

    // Avoid overlapping existing large boulders excessively
    for (const other of placed) {
      const minSep = (other.r + footprintR) * 0.68;
      const dx = x - other.x;
      const dz = z - other.z;
      if (dx * dx + dz * dz < minSep * minSep) return false;
    }

    const { centerH, minH } = sampleMinTerrainUnderFootprint(x, z, footprintR);
    if (!allowShallowWater && centerH < 0.25) return false;
    if (allowShallowWater && (centerH < -1.2 || centerH > 2.2)) return false;

    getTerrainNormal(x, z, normal);
    const slope = 1 - normal.y;
    if (slope > 0.48) return false;

    // Anchor solidly below the lowest point of the footprint so corners NEVER float on steep slopes
    const sinkDrop = Math.max(0.18, scaleY * (0.34 + slope * 0.45));
    const y = Math.min(centerH - sinkDrop * 0.45, minH + scaleY * 0.24);

    // Keep moss facing mostly skyward while following subtle terrain tilt
    const yaw = rng() * Math.PI * 2;
    const tiltX = clamp(normal.z * 0.24 + (rng() - 0.5) * 0.16, -0.26, 0.26);
    const tiltZ = clamp(-normal.x * 0.24 + (rng() - 0.5) * 0.16, -0.26, 0.26);

    dummy.position.set(x, y, z);
    dummy.rotation.set(tiltX, yaw, tiltZ);
    dummy.scale.set(scaleX, scaleY, scaleZ);
    dummy.updateMatrix();

    // Wet shoreline & intertidal darkening vs dry highland moss tint
    const tint = new THREE.Color(0xffffff);
    const shade = 0.84 + rng() * 0.28;
    if (centerH < 1.35) {
      // Dark wet basalt near water
      tint.setRGB(shade * 0.62, shade * 0.66, shade * 0.7);
    } else {
      tint.setRGB(shade * (0.94 + rng() * 0.1), shade * (0.96 + rng() * 0.1), shade * 0.92);
    }

    buckets[variant].push({
      matrix: dummy.matrix.clone(),
      color: tint,
    });
    placed.push({ x, z, r: footprintR });
    return true;
  };

  // 1. Curated hero shoreline & cove boulders for crisp silhouette framing
  const heroRocks: Array<[number, number, number, number, number, 0 | 1 | 2, boolean]> = [
    [-2.5, 11.4, 1.45, 0.98, 1.25, 1, true],
    [-6.2, 12.8, 1.85, 1.15, 1.55, 0, true],
    [-10.4, 14.2, 2.2, 1.35, 1.75, 1, true],
    [1.8, 10.6, 1.15, 0.72, 0.95, 1, true],
    [9.4, 4.2, 1.65, 1.05, 1.35, 1, true],
    [12.8, 1.5, 2.1, 1.3, 1.7, 2, true],
    [17.5, -1.8, 2.4, 1.5, 1.9, 2, true],
    [22.4, 1.4, 2.6, 1.65, 2.1, 1, true],
    [26.2, 7.8, 2.3, 1.4, 1.85, 2, true],
    // Mossy boulders framing the cairn knoll & western highland meadow
    [-11.8, -1.5, 1.4, 0.92, 1.2, 0, false],
    [-2.4, -4.6, 1.55, 1.05, 1.3, 0, false],
    [-10.2, -9.8, 1.9, 1.25, 1.6, 1, false],
    [2.6, -1.8, 1.65, 1.05, 1.35, 0, false],
    [6.8, -5.2, 2.2, 1.45, 1.8, 2, false],
  ];

  for (const [x, z, sx, sy, sz, v, wet] of heroRocks) {
    tryAddBoulder(x, z, sx, sy, sz, v, wet);
  }

  // 2. Scatter shoreline & intertidal cobbles/boulders along the cove edge
  let shoreAttempts = 0;
  let shoreCount = 0;
  while (shoreCount < 85 && shoreAttempts < 1400) {
    shoreAttempts++;
    const x = -42 + rng() * 94;
    const z = -22 + rng() * 54;
    const h = getTerrainHeight(x, z);
    if (h < -1.1 || h > 2.1) continue;
    const base = 0.42 + Math.pow(rng(), 1.6) * 1.45;
    const variant: 0 | 1 | 2 = rng() < 0.45 ? 1 : rng() < 0.8 ? 0 : 2;
    if (
      tryAddBoulder(
        x,
        z,
        base * (0.85 + rng() * 0.4),
        base * (0.58 + rng() * 0.35),
        base * (0.8 + rng() * 0.4),
        variant,
        true
      )
    ) {
      shoreCount++;
    }
  }

  // 3. Scatter highland mossy boulders & dramatic stratified cliff ledges
  let landAttempts = 0;
  let landCount = 0;
  while (landCount < 135 && landAttempts < 1800) {
    landAttempts++;
    const x = -54 + rng() * 112;
    const z = -52 + rng() * 76;
    const h = getTerrainHeight(x, z);
    if (h < 1.8 || h > 30) continue;

    getTerrainNormal(x, z, normal);
    const slope = 1 - normal.y;

    // Larger angular slabs on steep cliff faces, rounder mossy erratics on moorland slopes
    const isCliff = slope > 0.34;
    const base = isCliff
      ? 1.15 + Math.pow(rng(), 1.4) * 2.2
      : 0.48 + Math.pow(rng(), 1.7) * 1.25;
    const variant: 0 | 1 | 2 = isCliff ? (rng() < 0.65 ? 2 : 1) : rng() < 0.65 ? 0 : 1;

    if (
      tryAddBoulder(
        x,
        z,
        base * (0.9 + rng() * 0.38),
        base * (0.65 + rng() * 0.35),
        base * (0.85 + rng() * 0.35),
        variant,
        false
      )
    ) {
      landCount++;
    }
  }

  // 4. Small weathered slate marker/border stones softly edging parts of the coastal footpath
  const samples = getPathSamples();
  for (let i = 4; i < samples.length - 3; i += 2) {
    if (rng() > 0.65) continue;
    const s = samples[i];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const tx = next.x - s.x;
    const tz = next.z - s.z;
    const tLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / tLen;
    const nz = tx / tLen;
    const side = rng() > 0.5 ? 1 : -1;
    const offset = s.width * 0.92 + 0.22 + rng() * 0.38;
    const bx = s.x + nx * side * offset;
    const bz = s.z + nz * side * offset;
    const by = getTerrainHeight(bx, bz);
    if (by < 0.8) continue;

    const sc = 0.22 + rng() * 0.24;
    dummy.position.set(bx, by - sc * 0.22, bz);
    dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    dummy.scale.set(sc * 1.25, sc * 0.65, sc);
    dummy.updateMatrix();
    buckets[0].push({
      matrix: dummy.matrix.clone(),
      color: new THREE.Color(0x9ea59d),
    });
  }

  // Emit 1 InstancedMesh per boulder archetype (3 draw calls total)
  const geoms = [geomMossyErratic, geomAngularBasalt, geomCliffOutcrop] as const;
  for (let b = 0; b < 3; b++) {
    const list = buckets[b];
    if (list.length === 0) continue;
    const inst = new THREE.InstancedMesh(geoms[b], rockMat, list.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    for (let i = 0; i < list.length; i++) {
      inst.setMatrixAt(i, list[i].matrix);
      inst.setColorAt(i, list[i].color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  return group;
}
