import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { embed, scatter, setStagecraftMeta } from '@stagecraft/layout';
import { applySurfaceWeathering } from './stagecraft/weathering';
import type { HighlandMaterials } from './materials';
import type { HighlandTerrainResult } from './terrain';

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeForMerge(raw: THREE.BufferGeometry, withColor = false): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (withColor && !g.attributes.color) {
    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3).fill(1.0);
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(withColor && key === 'color')) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Tapered curved TubeGeometry along a CatmullRomCurve3 for gnarled Scots pine trunks & boughs.
 */
function createTaperedBranchGeometry(
  points: THREE.Vector3[],
  radiusStart: number,
  radiusEnd: number,
  tubularSegments: number,
  radialSegments: number,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geom = new THREE.TubeGeometry(curve, tubularSegments, 1.0, radialSegments, false);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const center = new THREE.Vector3();
  const vertex = new THREE.Vector3();

  const ringSize = radialSegments + 1;
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    curve.getPointAt(t, center);
    const rootFlare = t < 0.16 ? 1.0 + Math.pow(1.0 - t / 0.16, 2.0) * 0.45 : 1.0;
    const radius = THREE.MathUtils.lerp(radiusStart, radiusEnd, Math.pow(t, 0.82)) * rootFlare;
    for (let j = 0; j < ringSize; j++) {
      const idx = i * ringSize + j;
      vertex.fromBufferAttribute(pos, idx);
      vertex.sub(center).multiplyScalar(radius).add(center);
      pos.setXYZ(idx, vertex.x, vertex.y, vertex.z);
    }
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Creates a ragged, irregular conifer needle bough spray (non-pancake organic Scots pine cluster)
 * with baked vertex-color ambient occlusion (darker undersides/core, brighter weathered needle tips).
 */
function createConiferTuftGeometry(
  rx: number,
  ry: number,
  rz: number,
  seed: number,
): THREE.BufferGeometry {
  const rng = createRng(seed);
  // Crisp faceted octahedron subdivision -> spiky conifer needle silhouette at 2.5x lower tri count
  const raw = new THREE.OctahedronGeometry(1.0, 1);
  const geom = raw.index ? raw.toNonIndexed() : raw.clone();
  raw.dispose();

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const ox = rng() * 20;
  const oy = rng() * 20;
  const oz = rng() * 20;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const spike =
      1.0 +
      Math.sin(v.x * 6.2 + ox) * Math.cos(v.z * 5.7 + oz) * 0.38 +
      Math.sin((v.x + v.y * 2.3) * 7.8 + oy) * 0.25;
    const yShape = v.y < 0 ? v.y * 0.62 : v.y * 1.18;
    const sweepX = v.y > -0.2 ? -(v.y + 0.2) * 0.25 : 0;

    const px = (v.x * spike + sweepX) * rx;
    const py = yShape * ry * (0.85 + spike * 0.2);
    const pz = v.z * spike * rz;
    pos.setXYZ(i, px, py, pz);

    const shade = THREE.MathUtils.clamp(
      0.42 + (v.y * 0.5 + 0.5) * 0.68 + (spike - 1.0) * 0.3,
      0.34,
      1.24,
    );
    colors[i * 3 + 0] = shade * 0.92;
    colors[i * 3 + 1] = shade * 1.05;
    colors[i * 3 + 2] = shade * 0.88;
  }

  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds an authentic wind-bent Scottish coastal Scots pine (`Pinus sylvestris`) template:
 * bare gnarled lower trunk curving leeward (`-X`), swept crooked limbs, and ragged multi-tuft
 * conifer crowns with baked inner-crown shadow AO.
 */
function buildWindBentPineTemplate(
  materials: HighlandMaterials,
  variant: 'tall' | 'gnarled',
): THREE.Group {
  const isTall = variant === 'tall';
  const rng = createRng(isTall ? 3101 : 4201);
  const h = isTall ? 6.4 : 4.5;
  const lean = isTall ? 1.85 : 2.05;
  const baseR = isTall ? 0.21 : 0.17;

  const barkGeoms: THREE.BufferGeometry[] = [];
  const foliageGeoms: THREE.BufferGeometry[] = [];

  const trunkPts = [
    new THREE.Vector3(0.0, 0.0, 0.0),
    new THREE.Vector3(-lean * 0.14, h * 0.24, isTall ? 0.10 : -0.14),
    new THREE.Vector3(-lean * 0.45, h * 0.52, isTall ? -0.12 : 0.16),
    new THREE.Vector3(-lean * 0.82, h * 0.78, isTall ? 0.08 : -0.10),
    new THREE.Vector3(-lean * 1.12, h * 0.97, 0.02),
  ];
  barkGeoms.push(
    normalizeForMerge(createTaperedBranchGeometry(trunkPts, baseR, 0.042, 12, 6)),
  );

  const branches: Array<{
    tStart: number;
    endOffset: [number, number, number];
    midLift: number;
    rStart: number;
    clusterCount: number;
    clusterRadius: number;
  }> = isTall
    ? [
        { tStart: 0.48, endOffset: [-1.75, 0.28, 0.85], midLift: 0.18, rStart: 0.08, clusterCount: 4, clusterRadius: 0.62 },
        { tStart: 0.56, endOffset: [-1.95, 0.38, -0.88], midLift: 0.22, rStart: 0.078, clusterCount: 4, clusterRadius: 0.66 },
        { tStart: 0.66, endOffset: [-1.62, 0.48, 0.42], midLift: 0.20, rStart: 0.068, clusterCount: 4, clusterRadius: 0.60 },
        { tStart: 0.74, endOffset: [-1.52, 0.44, -0.62], midLift: 0.18, rStart: 0.062, clusterCount: 3, clusterRadius: 0.56 },
        { tStart: 0.83, endOffset: [-1.25, 0.50, 0.22], midLift: 0.22, rStart: 0.052, clusterCount: 4, clusterRadius: 0.58 },
        { tStart: 0.68, endOffset: [0.58, 0.36, -0.40], midLift: 0.14, rStart: 0.052, clusterCount: 2, clusterRadius: 0.46 },
      ]
    : [
        { tStart: 0.44, endOffset: [-1.55, 0.22, 0.72], midLift: 0.14, rStart: 0.074, clusterCount: 3, clusterRadius: 0.56 },
        { tStart: 0.58, endOffset: [-1.75, 0.32, -0.66], midLift: 0.16, rStart: 0.070, clusterCount: 4, clusterRadius: 0.58 },
        { tStart: 0.75, endOffset: [-1.42, 0.38, 0.26], midLift: 0.18, rStart: 0.058, clusterCount: 3, clusterRadius: 0.54 },
        { tStart: 0.88, endOffset: [-1.12, 0.42, -0.22], midLift: 0.16, rStart: 0.048, clusterCount: 3, clusterRadius: 0.52 },
      ];

  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  let seedCounter = isTall ? 100 : 500;
  const dummy = new THREE.Object3D();

  for (const br of branches) {
    const p0 = trunkCurve.getPointAt(br.tStart);
    const p2 = p0.clone().add(new THREE.Vector3(...br.endOffset));
    const p1 = p0.clone().lerp(p2, 0.52);
    p1.y += br.midLift;

    barkGeoms.push(
      normalizeForMerge(createTaperedBranchGeometry([p0, p1, p2], br.rStart, 0.02, 5, 5)),
    );

    // Populate ragged overlapping needle tufts along the outer 60% of each wind-swept bough
    const brCurve = new THREE.CatmullRomCurve3([p0, p1, p2]);
    for (let k = 0; k < br.clusterCount; k++) {
      const frac = 0.48 + (k / Math.max(1, br.clusterCount - 1)) * 0.58;
      const anchor = brCurve.getPointAt(Math.min(1, frac));
      const r = br.clusterRadius * (0.72 + rng() * 0.48);
      const tuft = createConiferTuftGeometry(
        r * (1.05 + rng() * 0.35),
        r * (0.58 + rng() * 0.28),
        r * (0.88 + rng() * 0.32),
        seedCounter++,
      );
      dummy.position.set(
        anchor.x - 0.15 + (rng() - 0.5) * 0.42,
        anchor.y + 0.14 + (rng() - 0.5) * 0.24,
        anchor.z + (rng() - 0.5) * 0.45,
      );
      dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tuft.applyMatrix4(dummy.matrix);
      foliageGeoms.push(normalizeForMerge(tuft, true));
      tuft.dispose();
    }
  }

  // Ragged windswept crown summit tufts
  const apex = trunkCurve.getPointAt(0.98);
  for (let c = 0; c < 4; c++) {
    const r = (isTall ? 0.72 : 0.60) * (0.78 + rng() * 0.38);
    const crownTuft = createConiferTuftGeometry(r * 1.15, r * 0.68, r * 0.96, seedCounter++);
    dummy.position.set(
      apex.x - 0.22 + (rng() - 0.5) * 0.75,
      apex.y + 0.16 + (rng() - 0.5) * 0.35,
      apex.z + (rng() - 0.5) * 0.65,
    );
    dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
    dummy.updateMatrix();
    crownTuft.applyMatrix4(dummy.matrix);
    foliageGeoms.push(normalizeForMerge(crownTuft, true));
    crownTuft.dispose();
  }

  const mergedBark = mergeGeometries(barkGeoms, false);
  const mergedFoliage = mergeGeometries(foliageGeoms, false);
  for (const g of barkGeoms) g.dispose();
  for (const g of foliageGeoms) g.dispose();

  const group = new THREE.Group();
  group.name = `wind_bent_pine_${variant}`;

  if (mergedBark) {
    mergedBark.computeBoundingBox();
    mergedBark.computeBoundingSphere();
    const barkMesh = new THREE.Mesh(mergedBark, materials.pineBark);
    barkMesh.name = `pine_bark_${variant}`;
    barkMesh.castShadow = true;
    barkMesh.receiveShadow = true;
    group.add(barkMesh);
  }

  if (mergedFoliage) {
    mergedFoliage.computeBoundingBox();
    mergedFoliage.computeBoundingSphere();
    const foliageMesh = new THREE.Mesh(mergedFoliage, materials.pineFoliage);
    foliageMesh.name = `pine_foliage_${variant}`;
    foliageMesh.castShadow = true;
    foliageMesh.receiveShadow = true;
    group.add(foliageMesh);
  }

  return group;
}

function applyWindDirectionToScatter(
  scattered: THREE.InstancedMesh | THREE.Group,
  windAngleRad: number,
  seed: number,
): void {
  const rng = createRng(seed);
  const meshes: THREE.InstancedMesh[] = [];
  if ((scattered as THREE.InstancedMesh).isInstancedMesh) {
    meshes.push(scattered as THREE.InstancedMesh);
  } else {
    scattered.traverse((c) => {
      if ((c as THREE.InstancedMesh).isInstancedMesh) {
        meshes.push(c as THREE.InstancedMesh);
      }
    });
  }
  if (meshes.length === 0) return;

  const count = meshes[0].count;
  const angles = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    angles[i] = windAngleRad + (rng() - 0.5) * 0.65;
  }

  const m = new THREE.Matrix4();
  const rotY = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const qWind = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  for (const inst of meshes) {
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m);
      m.decompose(pos, quat, scale);
      qWind.setFromAxisAngle(up, angles[i]);
      quat.multiply(qWind);
      rotY.compose(pos, quat, scale);
      inst.setMatrixAt(i, rotY);
    }
    inst.instanceMatrix.needsUpdate = true;
  }
}

/**
 * Builds a lean sculpted coastal scree rock (~80 tris) textured with our CC0 mossy rock triplanar shader.
 */
function buildScreeRockTemplate(materials: HighlandMaterials): THREE.Mesh {
  const geom = new THREE.IcosahedronGeometry(0.62, 1);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = 1.0 + Math.sin(v.x * 4.2 + 1.3) * Math.cos(v.z * 3.7 - 0.8) * 0.22;
    pos.setXYZ(i, v.x * 1.18 * n, v.y * 0.68 * n, v.z * 0.94 * n);
  }
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, materials.screeRock);
  mesh.name = 'highland_scree_rock_template';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Builds a lean highland tussock grass / coastal heather clump (~27 tris) for lush groundcover.
 */
function buildTussockGrassTemplate(materials: HighlandMaterials): THREE.Mesh {
  const rng = createRng(5501);
  const blades: THREE.BufferGeometry[] = [];
  const bladeCount = 9;

  for (let i = 0; i < bladeCount; i++) {
    const angle = (i / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.4;
    const lean = 0.24 + rng() * 0.35;
    const bh = 0.34 + rng() * 0.28;
    const bw = 0.068 + rng() * 0.035;
    const rad = 0.04 + rng() * 0.14;

    const g = new THREE.BufferGeometry();
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const px = -sinA * bw * 0.5;
    const pz = cosA * bw * 0.5;

    const x0 = cosA * rad;
    const z0 = sinA * rad;
    const x1 = x0 + cosA * lean * 0.45 - 0.04;
    const z1 = z0 + sinA * lean * 0.45;
    const x2 = x0 + cosA * lean - 0.12;
    const z2 = z0 + sinA * lean;

    const verts = new Float32Array([
      x0 - px, 0, z0 - pz,
      x0 + px, 0, z0 + pz,
      x1 + px * 0.65, bh * 0.55, z1 + pz * 0.65,

      x0 - px, 0, z0 - pz,
      x1 + px * 0.65, bh * 0.55, z1 + pz * 0.65,
      x1 - px * 0.65, bh * 0.55, z1 - pz * 0.65,

      x1 - px * 0.65, bh * 0.55, z1 - pz * 0.65,
      x1 + px * 0.65, bh * 0.55, z1 + pz * 0.65,
      x2, bh, z2,
    ]);
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.computeVertexNormals();
    blades.push(normalizeForMerge(g));
  }

  const merged = mergeGeometries(blades, false);
  for (const b of blades) b.dispose();

  const mesh = new THREE.Mesh(merged ?? new THREE.BufferGeometry(), materials.heatherGrass);
  mesh.name = 'highland_tussock_template';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

export interface SeaMistHandle {
  group: THREE.Group;
  update(elapsed: number): void;
  dispose(): void;
}

/**
 * Gentle rolling sea mist banks drifting onshore across the dark wind-rippled cove,
 * cliff toes, and distant headland. Uses grazing-angle Fresnel + radial + proximity fade
 * so mist plumes blend seamlessly without edge-on lines or hard intersections.
 */
export function buildRollingSeaMist(mistColorHex = '#b7c7d5'): SeaMistHandle {
  const group = new THREE.Group();
  group.name = 'highland_rolling_sea_mist';
  setStagecraftMeta(group, { role: 'atmosphere', allowFloat: true, allowOverlap: true });

  const sharedTime = { value: 0 };
  const mistMaterials: THREE.ShaderMaterial[] = [];
  const mistGeoms: THREE.BufferGeometry[] = [];

  const createMistMaterial = (
    opacity: number,
    speed: number,
    scale: number,
    seed: number,
  ): THREE.ShaderMaterial => {
    const mat = new THREE.ShaderMaterial({
      name: `sea_mist_mat_${seed}`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: {
        uTime: sharedTime,
        uColor: { value: new THREE.Color(mistColorHex) },
        uOpacity: { value: opacity },
        uSpeed: { value: speed },
        uScale: { value: scale },
        uSeed: { value: seed },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uSpeed;
        uniform float uScale;
        uniform float uSeed;

        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p = rot * p * 2.02 + vec2(11.3, 7.1);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec2 centered = (vUv - 0.5) * 2.0;
          float radial = 1.0 - smoothstep(0.08, 1.0, length(centered));
          radial = radial * radial;

          // Layered drifting sea-mist plumes flowing onshore
          vec2 drift1 = vec2(uTime * uSpeed * 0.26, uTime * uSpeed * 0.09);
          vec2 drift2 = vec2(uTime * uSpeed * 0.14, -uTime * uSpeed * 0.07);
          vec2 p = vec2(vWorldPos.x + vWorldPos.y * 0.6, vWorldPos.z) * uScale + vec2(uSeed * 3.7, uSeed * 5.3);
          float n1 = fbm(p + drift1);
          float n2 = fbm(p * 1.72 - drift2 + vec2(n1 * 1.2));
          float wisp = smoothstep(0.24, 0.76, n1 * 0.58 + n2 * 0.42);

          vec3 toCam = cameraPosition - vWorldPos;
          float camDist = max(length(toCam), 0.001);
          vec3 V = toCam / camDist;

          // Grazing-angle fade eliminates thin edge-on horizontal lines completely
          float ndotv = abs(dot(normalize(vWorldNormal), V));
          float angleFade = smoothstep(0.08, 0.52, ndotv);
          float nearFade = smoothstep(3.0, 10.0, camDist);

          float alpha = uOpacity * radial * wisp * angleFade * nearFade;
          if (alpha < 0.002) discard;

          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });
    mistMaterials.push(mat);
    return mat;
  };

  // Gently tilted & vertical volumetric sea-mist curtains rolling in from the cove mouth & cliff toes
  const banks: Array<{
    pos: [number, number, number];
    size: [number, number];
    rot: [number, number, number];
    opacity: number;
    speed: number;
    scale: number;
    seed: number;
  }> = [
    // Soft rolling sea-mist bank drifting across cove entrance behind the jetty
    { pos: [14.5, 2.2, -12.0], size: [34, 7.5], rot: [0.0, 0.42, 0.0], opacity: 0.24, speed: 0.46, scale: 0.075, seed: 1.4 },
    // Deeper cove mouth mist veil wrapping the distant sea stack & headland
    { pos: [19.0, 3.4, -24.5], size: [46, 10.5], rot: [0.0, 0.35, 0.0], opacity: 0.30, speed: 0.38, scale: 0.055, seed: 2.8 },
    // Low mist curling past the rocky northern shoreline & cairn slope
    { pos: [-1.5, 2.0, -10.5], size: [26, 6.2], rot: [0.0, 0.58, 0.0], opacity: 0.20, speed: 0.44, scale: 0.082, seed: 4.1 },
    // High highland ridge mist wisp behind the wind-bent pines
    { pos: [-14.0, 6.8, -18.0], size: [36, 9.0], rot: [0.0, 0.50, 0.0], opacity: 0.18, speed: 0.35, scale: 0.058, seed: 5.7 },
    // Subtle low-lying water-skimming mist ribbon past the seaward end of the jetty (never slicing pilings!)
    { pos: [19.5, 0.55, 6.5], size: [28, 22], rot: [-Math.PI / 2, 0.2, 0.0], opacity: 0.22, speed: 0.50, scale: 0.078, seed: 7.2 },
  ];

  for (let i = 0; i < banks.length; i++) {
    const b = banks[i];
    const g = new THREE.PlaneGeometry(b.size[0], b.size[1], 1, 1);
    mistGeoms.push(g);
    const mat = createMistMaterial(b.opacity, b.speed, b.scale, b.seed);
    const m = new THREE.Mesh(g, mat);
    m.name = `sea_mist_bank_${i}`;
    m.position.set(...b.pos);
    m.rotation.set(...b.rot);
    m.renderOrder = 6;
    m.castShadow = false;
    m.receiveShadow = false;
    setStagecraftMeta(m, { role: 'atmosphere', allowFloat: true, allowOverlap: true });
    group.add(m);
  }

  return {
    group,
    update(elapsed: number) {
      sharedTime.value = elapsed;
    },
    dispose() {
      for (const g of mistGeoms) g.dispose();
      for (const m of mistMaterials) m.dispose();
    },
  };
}

export interface HighlandNatureResult {
  group: THREE.Group;
  boulderColliders: THREE.Object3D[];
  mist: SeaMistHandle;
  update(elapsed: number): void;
  dispose(): void;
}

export async function populateHighlandNature(
  gltfLoader: GLTFLoader,
  terrainResult: HighlandTerrainResult,
  materials: HighlandMaterials,
  avoidLandmarks: THREE.Object3D[],
): Promise<HighlandNatureResult> {
  const group = new THREE.Group();
  group.name = 'highland_nature_group';
  const boulderColliders: THREE.Object3D[] = [];
  const tempSurfaces: THREE.Mesh[] = [];

  const boulderSurface = terrainResult.createElevationSurface(-0.35, 13.0, 'terrain_boulder_band');
  const pineSurface = terrainResult.createElevationSurface(2.0, 13.5, 'terrain_pine_band');
  const foliageSurface = terrainResult.createElevationSurface(1.1, 12.5, 'terrain_foliage_band');
  tempSurfaces.push(boulderSurface, pineSurface, foliageSurface);

  // 1) Load CC0 Mossy Boulder (`boulder_01.glb`) with cool Scottish granite tint + moss/wetness weathering
  const boulderGltf = await gltfLoader.loadAsync('/assets/boulder_01.glb');
  const boulderTemplate = boulderGltf.scene;
  boulderTemplate.name = 'cc0_boulder_template';
  boulderTemplate.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mat = mesh.material;
      if (mat instanceof THREE.MeshStandardMaterial) {
        // Cool damp Scottish coastal granite tone (replaces warm desert/sandstone bias)
        mat.color.set('#747d7c');
        mat.roughness = Math.max(mat.roughness, 0.85);
        applySurfaceWeathering(mat, {
          heightBand: {
            level: 0.0,
            height: 1.0,
            tint: '#0d1316',
            roughness: 0.14,
            falloff: 0.42,
            darken: 0.36,
          },
          slopeBlend: {
            topColor: '#2d3f24',
            topRoughness: 0.92,
            threshold: 0.60,
            sharpness: 6.5,
          },
          macroVariation: {
            scale: 0.38,
            strength: 0.2,
          },
        });
      }
    }
  });

  // 4 curated hero mossy boulders framing the cairn knoll & rocky shoreline (strictly clear of cairn & jetty AABBs!)
  const heroBoulderSpecs: Array<{ x: number; z: number; scale: number; yaw: number; depth: number }> = [
    { x: -8.6, z: -5.8, scale: 0.98, yaw: 0.8, depth: 0.42 },
    { x: -1.4, z: -6.0, scale: 0.84, yaw: 2.1, depth: 0.36 },
    { x: -5.8, z: 5.6, scale: 1.08, yaw: -0.6, depth: 0.46 },
    { x: -11.0, z: 1.2, scale: 1.22, yaw: 3.4, depth: 0.48 },
  ];

  const heroBoulders: THREE.Object3D[] = [];
  for (let i = 0; i < heroBoulderSpecs.length; i++) {
    const spec = heroBoulderSpecs[i];
    const b = boulderTemplate.clone(true);
    b.name = `hero_mossy_boulder_${i}`;
    b.scale.setScalar(spec.scale);
    b.rotation.y = spec.yaw;
    embed(b).into(terrainResult.mesh, {
      x: spec.x,
      z: spec.z,
      depth: spec.depth,
      alignNormal: 0.32,
      role: 'prop',
    });
    group.add(b);
    heroBoulders.push(b);
    boulderColliders.push(b);
  }

  // Scattered CC0 mossy boulders (9 instances, non-shadow-casting far props for 60 FPS, zero overlap)
  const scatteredBoulders = scatter(
    boulderTemplate,
    { minX: -32, maxX: 28, minZ: -34, maxZ: 16 },
    {
      count: 9,
      minSpacing: 6.0,
      seed: 303,
      surface: boulderSurface,
      avoid: [...avoidLandmarks, ...heroBoulders],
      avoidPadding: 2.2,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 2.9 }],
      slopeRange: [3, 36],
      scaleRange: [0.55, 1.02],
      yawJitter: true,
      alignNormal: 0.42,
      sink: 0.34,
      role: 'prop',
      name: 'scattered_mossy_boulders',
      castShadow: false,
      receiveShadow: true,
    },
  );
  group.add(scatteredBoulders);

  // Lean sculpted coastal scree rocks (34 instanced mossy rocks, ~80 tris each -> rich shoreline texture!)
  const screeTemplate = buildScreeRockTemplate(materials);
  const scatteredScree = scatter(
    screeTemplate,
    { minX: -28, maxX: 26, minZ: -30, maxZ: 14 },
    {
      count: 34,
      minSpacing: 2.5,
      seed: 419,
      surface: boulderSurface,
      avoid: [...avoidLandmarks, ...heroBoulders],
      avoidPadding: 1.4,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 2.0 }],
      slopeRange: [2, 38],
      scaleRange: [0.55, 1.38],
      yawJitter: true,
      alignNormal: 0.5,
      sink: 0.24,
      role: 'foliage',
      name: 'scattered_coastal_scree_rocks',
      castShadow: false,
      receiveShadow: true,
    },
  );
  group.add(scatteredScree);

  // 2) Ragged, organic wind-bent coastal Scots pines following cliff slopes & ridges
  const tallPineTemplate = buildWindBentPineTemplate(materials, 'tall');
  const gnarledPineTemplate = buildWindBentPineTemplate(materials, 'gnarled');

  // Prevailing sea breeze from SE cove (+X, +Z) toward NW cliff (-X, -Z)
  const prevailingWindYaw = 0.42;

  const tallPines = scatter(
    tallPineTemplate,
    { minX: -40, maxX: 34, minZ: -40, maxZ: 14 },
    {
      count: 22,
      minSpacing: 5.8,
      seed: 707,
      surface: pineSurface,
      avoid: [...avoidLandmarks, ...heroBoulders],
      avoidPadding: 2.4,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 3.2 }],
      slopeRange: [2, 34],
      scaleRange: [0.82, 1.22],
      yawJitter: false,
      alignNormal: 0.16,
      sink: 0.38,
      role: 'foliage',
      name: 'wind_bent_coastal_pines_tall',
      castShadow: true,
      receiveShadow: true,
    },
  );
  applyWindDirectionToScatter(tallPines, prevailingWindYaw, 711);
  group.add(tallPines);

  const gnarledPines = scatter(
    gnarledPineTemplate,
    { minX: -36, maxX: 30, minZ: -36, maxZ: 14 },
    {
      count: 18,
      minSpacing: 5.0,
      seed: 919,
      surface: pineSurface,
      avoid: [...avoidLandmarks, ...heroBoulders],
      avoidPadding: 2.0,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 2.9 }],
      slopeRange: [4, 36],
      scaleRange: [0.76, 1.16],
      yawJitter: false,
      alignNormal: 0.20,
      sink: 0.34,
      role: 'foliage',
      name: 'wind_bent_coastal_pines_gnarled',
      castShadow: true,
      receiveShadow: true,
    },
  );
  applyWindDirectionToScatter(gnarledPines, prevailingWindYaw + 0.08, 923);
  group.add(gnarledPines);

  // 3) CC0 Highland Bracken Ferns (`fern_02.glb`, 188 KB)
  const fernGltf = await gltfLoader.loadAsync('/assets/fern_02.glb');
  const fernTemplate = fernGltf.scene;
  fernTemplate.name = 'cc0_bracken_fern_template';
  fernTemplate.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      const mat = mesh.material;
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.color.multiply(new THREE.Color('#6a7654'));
        mat.roughness = 0.88;
      }
    }
  });

  const scatteredFerns = scatter(
    fernTemplate,
    { minX: -28, maxX: 22, minZ: -30, maxZ: 12 },
    {
      count: 20,
      minSpacing: 3.1,
      seed: 1201,
      surface: foliageSurface,
      avoid: [...avoidLandmarks],
      avoidPadding: 1.0,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 2.0 }],
      slopeRange: [0, 30],
      scaleRange: [0.32, 0.64],
      yawJitter: true,
      alignNormal: 0.48,
      sink: 0.08,
      role: 'foliage',
      name: 'scattered_highland_ferns',
      castShadow: false,
      receiveShadow: true,
    },
  );
  group.add(scatteredFerns);

  // 4) Dense highland tussock grass + muted russet-purple Scottish heather tufts
  const grassTemplate = buildTussockGrassTemplate(materials);
  const scatteredGrass = scatter(
    grassTemplate,
    { minX: -30, maxX: 24, minZ: -30, maxZ: 12 },
    {
      count: 220,
      minSpacing: 1.25,
      seed: 2401,
      surface: foliageSurface,
      avoid: [...avoidLandmarks],
      avoidPadding: 0.8,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 1.65 }],
      slopeRange: [0, 28],
      scaleRange: [0.8, 1.5],
      yawJitter: true,
      alignNormal: 0.55,
      sink: 0.05,
      role: 'foliage',
      name: 'scattered_highland_grass',
      castShadow: false,
      receiveShadow: true,
    },
  );
  group.add(scatteredGrass);

  const heatherTemplate = grassTemplate.clone();
  heatherTemplate.material = materials.heatherBloom;
  heatherTemplate.name = 'highland_heather_template';
  const scatteredHeather = scatter(
    heatherTemplate,
    { minX: -28, maxX: 20, minZ: -28, maxZ: 10 },
    {
      count: 130,
      minSpacing: 1.6,
      seed: 3607,
      surface: foliageSurface,
      avoid: [...avoidLandmarks],
      avoidPadding: 0.9,
      avoidSplines: [{ curve: terrainResult.pathCurve, radius: 1.7 }],
      slopeRange: [0, 26],
      scaleRange: [0.65, 1.25],
      yawJitter: true,
      alignNormal: 0.55,
      sink: 0.05,
      role: 'foliage',
      name: 'scattered_highland_heather',
      castShadow: false,
      receiveShadow: true,
    },
  );
  group.add(scatteredHeather);

  // 5) Gentle rolling sea mist drifting across the cove and cliffs
  const mist = buildRollingSeaMist('#b8c8d6');
  group.add(mist.group);

  for (const s of tempSurfaces) {
    s.geometry.dispose();
  }

  return {
    group,
    boulderColliders,
    mist,
    update(elapsed: number) {
      mist.update(elapsed);
    },
    dispose() {
      mist.dispose();
      screeTemplate.geometry.dispose();
      grassTemplate.geometry.dispose();
      tallPineTemplate.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).geometry.dispose();
      });
      gnarledPineTemplate.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).geometry.dispose();
      });
    },
  };
}
