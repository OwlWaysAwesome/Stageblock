import * as THREE from 'three';

export type FoliageCardMode = 'crossed' | 'layered';

export interface FoliageCardOptions {
  /** Cutout RGBA WebP/PNG texture (e.g. from `stageblock pack-card`). */
  texture: THREE.Texture;
  /** Width of each card in meters (default `1.2`). */
  width?: number;
  /** Height of each card in meters (default `1.2`). */
  height?: number;
  /** Card layout: `'crossed'` star/X planes or `'layered'` angled tiered boughs (default `'crossed'`). */
  mode?: FoliageCardMode;
  /** Number of cards per cluster (`2`..`3` for `'crossed'`, `3`..`5` for `'layered'`). */
  cards?: number;
  /** Alpha cutout threshold matching `pack-card` manifest (`default 0.45`). */
  alphaTest?: number;
  /** Blend factor from face normal toward world +Y for soft ambient leaf lighting (default `0.65`). */
  normalUpBias?: number;
  /** Material roughness (default `0.78`). */
  roughness?: number;
  /** Subtle tint multiplier (default `#ffffff`). */
  color?: THREE.ColorRepresentation;
  /** Optional transforms to build a batched `THREE.InstancedMesh` immediately. */
  instances?: THREE.Matrix4[];
  /** Wind sway amplitude in meters at card tips (`0` disables sway; default `0.04`). */
  windStrength?: number;
  /** Wind sway frequency multiplier (default `1.6`). */
  windSpeed?: number;
  /** Cast cutout needle/leaf shadows using synchronized `customDepthMaterial` (default `true`). */
  castShadow?: boolean;
  /** Receive scene shadows (default `false`, recommended for backlit foliage cards). */
  receiveShadow?: boolean;
}

export interface FoliageCardHandle {
  mesh: THREE.Mesh | THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  customDepthMaterial: THREE.MeshDepthMaterial;
  update: (dt: number, elapsed?: number) => void;
  dispose: () => void;
}

const UP_VEC = new THREE.Vector3(0, 1, 0);

function buildSingleCurvedCardGeometry(
  width: number,
  height: number,
  cupDepth: number,
  normalUpBias: number,
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 2, 3);
  // Pivot bottom center at y = 0 so place()/scatter() ground cleanly
  geo.translate(0, height * 0.5, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const uNorm = width > 1e-5 ? x / (width * 0.5) : 0;
    const vNorm = height > 1e-5 ? y / height : 0;
    // Slight parabolic cup across width + gentle droop near upper tip
    const zOffset = -(uNorm * uNorm) * cupDepth - Math.max(0, vNorm - 0.5) * cupDepth * 0.65;
    pos.setZ(i, zOffset);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const tmpN = new THREE.Vector3();
  const bias = THREE.MathUtils.clamp(normalUpBias, 0, 1);
  for (let i = 0; i < norm.count; i++) {
    tmpN.fromBufferAttribute(norm, i).lerp(UP_VEC, bias).normalize();
    norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }
  norm.needsUpdate = true;
  return geo;
}

function mergeSimpleBufferGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of parts) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vCursor = 0;
  let iCursor = 0;

  for (const g of parts) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const nor = g.attributes.normal as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;

    for (let i = 0; i < pos.count; i++) {
      const v3 = (vCursor + i) * 3;
      const v2 = (vCursor + i) * 2;
      positions[v3] = pos.getX(i);
      positions[v3 + 1] = pos.getY(i);
      positions[v3 + 2] = pos.getZ(i);
      normals[v3] = nor.getX(i);
      normals[v3 + 1] = nor.getY(i);
      normals[v3 + 2] = nor.getZ(i);
      uvs[v2] = uv.getX(i);
      uvs[v2 + 1] = uv.getY(i);
    }

    if (g.index) {
      for (let i = 0; i < g.index.count; i++) {
        indices[iCursor + i] = g.index.getX(i) + vCursor;
      }
      iCursor += g.index.count;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[iCursor + i] = vCursor + i;
      }
      iCursor += pos.count;
    }

    vCursor += pos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function attachWindSwayShader(
  mat: THREE.Material,
  uniforms: {
    uSbWindTime: { value: number };
    uSbWindStrength: { value: number };
    uSbWindSpeed: { value: number };
  },
  height: number,
  tag: string,
  preserveBackfaceHemisphereNormal: boolean,
): void {
  const invHeight = 1.0 / Math.max(0.1, height);
  mat.customProgramCacheKey = () => `sb_foliage_wind_v2_${tag}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSbWindTime = uniforms.uSbWindTime;
    shader.uniforms.uSbWindStrength = uniforms.uSbWindStrength;
    shader.uniforms.uSbWindSpeed = uniforms.uSbWindSpeed;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSbWindTime;
        uniform float uSbWindStrength;
        uniform float uSbWindSpeed;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (uSbWindStrength > 0.0001) {
          float sbPhase = 0.0;
          #ifdef USE_INSTANCING
            sbPhase = instanceMatrix[3].x * 0.73 + instanceMatrix[3].z * 1.19;
          #endif
          float sbHeightT = clamp(position.y * ${invHeight.toFixed(4)}, 0.0, 1.0);
          float sbSway = sin(uSbWindTime * uSbWindSpeed + sbPhase + position.y * 1.35) * uSbWindStrength * (sbHeightT * sbHeightT);
          transformed.x += sbSway;
          transformed.z += sbSway * 0.45;
        }`,
      );

    if (preserveBackfaceHemisphereNormal) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        #if defined( DOUBLE_SIDED ) && !defined( FLAT_SHADED )
          // Keep hemispherical upward normals on backfacing foliage cards instead of flipping into -Y
          normal = normalize( vNormal );
        #endif`,
      );
    }
  };
}

/**
 * Create a crossed or layered alpha-cutout foliage card cluster with hemispherical
 * leaf normals, synchronized `customDepthMaterial` cutout shadow casting (including
 * via `@stageblock/layout`'s `scatter()`), and per-instance GPU wind sway.
 */
export function createFoliageCards(options: FoliageCardOptions): FoliageCardHandle {
  const mode: FoliageCardMode = options.mode ?? 'crossed';
  const width = Math.max(0.05, options.width ?? 1.2);
  const height = Math.max(0.05, options.height ?? 1.2);
  const alphaTest = THREE.MathUtils.clamp(options.alphaTest ?? 0.45, 0.01, 0.99);
  const normalUpBias = options.normalUpBias ?? 0.65;
  const cupDepth = Math.min(width, height) * 0.06;

  options.texture.colorSpace = THREE.SRGBColorSpace;
  options.texture.wrapS = THREE.ClampToEdgeWrapping;
  options.texture.wrapT = THREE.ClampToEdgeWrapping;
  if (options.texture.image) {
    options.texture.needsUpdate = true;
  }

  const cardCount =
    options.cards !== undefined
      ? Math.max(1, Math.min(6, Math.round(options.cards)))
      : mode === 'crossed'
        ? 2
        : 4;

  const parts: THREE.BufferGeometry[] = [];
  if (mode === 'crossed') {
    for (let i = 0; i < cardCount; i++) {
      const card = buildSingleCurvedCardGeometry(width, height, cupDepth, normalUpBias);
      card.rotateY((i * Math.PI) / cardCount);
      parts.push(card);
    }
  } else {
    // Layered angled boughs stacked up with golden-angle azimuth distribution
    const goldenAngle = 2.399963229728653;
    for (let i = 0; i < cardCount; i++) {
      const t = cardCount > 1 ? i / (cardCount - 1) : 0;
      const scale = 1.0 - t * 0.35;
      const card = buildSingleCurvedCardGeometry(
        width * scale,
        height * scale,
        cupDepth * scale,
        normalUpBias,
      );
      card.rotateX(-0.55 - t * 0.25);
      card.rotateY(i * goldenAngle);
      card.translate(0, t * height * 0.42, 0);
      parts.push(card);
    }
  }

  const geometry = mergeSimpleBufferGeometries(parts);
  for (const p of parts) p.dispose();

  const windUniforms = {
    uSbWindTime: { value: 0 },
    uSbWindStrength: { value: Math.max(0, options.windStrength ?? 0.04) },
    uSbWindSpeed: { value: Math.max(0.1, options.windSpeed ?? 1.6) },
  };

  const material = new THREE.MeshStandardMaterial({
    map: options.texture,
    color: new THREE.Color(options.color ?? '#ffffff'),
    alphaTest,
    side: THREE.DoubleSide,
    roughness: options.roughness ?? 0.78,
    metalness: 0.0,
    transparent: false,
  });
  attachWindSwayShader(material, windUniforms, height, 'std', true);

  const customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: options.texture,
    alphaTest,
    side: THREE.DoubleSide,
  });
  attachWindSwayShader(customDepthMaterial, windUniforms, height, 'depth', false);

  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? false;

  let mesh: THREE.Mesh | THREE.InstancedMesh;
  if (options.instances && options.instances.length > 0) {
    const inst = new THREE.InstancedMesh(geometry, material, options.instances.length);
    for (let i = 0; i < options.instances.length; i++) {
      inst.setMatrixAt(i, options.instances[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    mesh = inst;
  } else {
    mesh = new THREE.Mesh(geometry, material);
  }

  mesh.name = 'stageblock_foliage_cards';
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.customDepthMaterial = customDepthMaterial;
  mesh.userData.stageblock = {
    role: 'foliage',
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    mesh,
    geometry,
    material,
    customDepthMaterial,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + dt;
      windUniforms.uSbWindTime.value = simTime;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      customDepthMaterial.dispose();
    },
  };
}

// ============================================================================
// Volumetric PBR Foliage (v0.5.0) — Organically Ruffled Architectural Trees
// ============================================================================

export type VolumetricFoliagePreset = 'cypress' | 'broadleaf';

export interface VolumetricFoliageTextures {
  diffuse?: THREE.Texture;
  normal?: THREE.Texture;
  arm?: THREE.Texture;
}

export interface VolumetricFoliageOptions {
  /** Canopy silhouette preset: `'cypress'` (columnar conifer) or `'broadleaf'` (rounded multi-lobe crown). Default `'broadleaf'`. */
  preset?: VolumetricFoliagePreset;
  /** Overall crown height in meters (default `6.0` for cypress, `4.5` for broadleaf). */
  height?: number;
  /** Crown base/equator radius in meters (default `0.95` for cypress, `2.1` for broadleaf). */
  radius?: number;
  /** World-space triplanar texture repeats per meter (default `0.75`). */
  triplanarScale?: number;
  /** Normal-map relief strength (default `1.8`). */
  normalScale?: number;
  /** Base tint multiplier (default `#ffffff`). */
  color?: THREE.ColorRepresentation;
  /** Backlit view-dependent sun translucency intensity (default `0.38`). */
  translucency?: number;
  /** Coupled sun direction vector (e.g. `rig.sunDirection` or `sky.sunDirection`). */
  sunDirection?: THREE.Vector3;
  /** Coupled sunlight tint for backlit foliage glow (default `#ffe6b3`). */
  sunColor?: THREE.ColorRepresentation;
  /** Tip wind sway amplitude in meters (`0` disables sway; default `0.06`). */
  windStrength?: number;
  /** Wind sway frequency multiplier (default `1.35`). */
  windSpeed?: number;
  /** Optional transforms to build a single-draw-call `THREE.InstancedMesh` immediately. */
  instances?: THREE.Matrix4[];
  /** Deterministic HSL hue spread across instances (default `0.05`). */
  hueVariation?: number;
  /** Deterministic Y-height scale spread across instances (`±heightVariation`; default `0.14`). */
  heightVariation?: number;
  /** Seed for deterministic crown ruffling & per-instance variation (default `1337`). */
  seed?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureLoader?: THREE.TextureLoader;
}

export interface VolumetricFoliageHandle {
  mesh: THREE.Mesh | THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  textures: VolumetricFoliageTextures;
  update: (dt: number, elapsed?: number) => void;
  setSunDirection: (dir: THREE.Vector3, color?: THREE.ColorRepresentation) => void;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function organicRuffle3(x: number, y: number, z: number, seedPhase: number): number {
  const a =
    Math.sin(x * 3.1 + y * 2.4 + seedPhase) *
    Math.cos(z * 2.9 - y * 1.7 + seedPhase * 0.7);
  const b =
    Math.sin(x * 6.7 - z * 5.3 + y * 4.1 + seedPhase * 1.9) * 0.5;
  const c =
    Math.cos(y * 9.2 + x * 7.8 + z * 8.4) * 0.25;
  return (a + b + c) / 1.75;
}

function buildVolumetricCypressGeometry(
  height: number,
  radius: number,
  seed: number,
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 20, 22);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const phase = (seed % 997) * 0.13;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    // Map unit sphere [-1, 1] -> normalized height t in [0, 1]
    const t = THREE.MathUtils.clamp((uy + 1) * 0.5, 0, 1);
    const az = Math.atan2(uz, ux);

    // Classic Mediterranean cypress flame profile: full low waist, gradual columnar taper, fine spire
    const profile =
      Math.sin(Math.pow(t, 0.72) * Math.PI) *
      (1.0 - 0.38 * Math.pow(t, 1.45)) *
      (0.86 + 0.14 * Math.sin(t * Math.PI * 5.0));

    const rHoriz = Math.hypot(ux, uz);
    const nx = rHoriz > 1e-5 ? ux / rHoriz : 0;
    const nz = rHoriz > 1e-5 ? uz / rHoriz : 0;

    const ruffle = organicRuffle3(nx * 1.4, t * 3.4, nz * 1.4, phase);
    const boughLobe = 0.12 * Math.sin(az * 5.0 + t * 9.0 + phase);
    const localR = Math.max(0.02, radius * profile * (1.0 + ruffle * 0.24 + boughLobe));

    // Slight natural spire tip sway
    const tipBend = Math.pow(t, 2.2) * radius * 0.16;
    pos.setXYZ(
      i,
      nx * localR + Math.cos(phase) * tipBend,
      t * height,
      nz * localR + Math.sin(phase) * tipBend,
    );
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const tmpN = new THREE.Vector3();
  for (let i = 0; i < norm.count; i++) {
    tmpN.fromBufferAttribute(norm, i).lerp(UP_VEC, 0.22).normalize();
    norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }
  norm.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildVolumetricBroadleafGeometry(
  height: number,
  radius: number,
  seed: number,
): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const phase = (seed % 997) * 0.17;
  const lobes: Array<{ cx: number; cy: number; cz: number; rx: number; ry: number; rz: number }> = [
    { cx: 0, cy: height * 0.62, cz: 0, rx: radius * 0.78, ry: height * 0.38, rz: radius * 0.78 },
  ];

  const subCount = 5;
  for (let k = 0; k < subCount; k++) {
    const ang = (k / subCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const dist = radius * (0.36 + rand() * 0.22);
    const subR = radius * (0.48 + rand() * 0.2);
    const subY = height * (0.44 + rand() * 0.34);
    lobes.push({
      cx: Math.cos(ang) * dist,
      cy: subY,
      cz: Math.sin(ang) * dist,
      rx: subR,
      ry: subR * (0.72 + rand() * 0.22),
      rz: subR * (0.88 + rand() * 0.22),
    });
  }

  const parts: THREE.BufferGeometry[] = [];
  for (let lIdx = 0; lIdx < lobes.length; lIdx++) {
    const l = lobes[lIdx];
    const g = new THREE.IcosahedronGeometry(1, 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const ux = pos.getX(i);
      const uy = pos.getY(i);
      const uz = pos.getZ(i);
      const ruff = 1.0 + organicRuffle3(ux + lIdx * 1.7, uy * 1.3, uz - lIdx * 0.9, phase) * 0.26;
      const yFlat = uy < 0 ? uy * 0.72 : uy;
      pos.setXYZ(
        i,
        l.cx + ux * l.rx * ruff,
        Math.max(0.05, l.cy + yFlat * l.ry * ruff),
        l.cz + uz * l.rz * ruff,
      );
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    if (!g.attributes.uv) {
      const uvArr = new Float32Array(pos.count * 2);
      g.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    }
    parts.push(g);
  }

  const merged = mergeSimpleBufferGeometries(parts);
  for (const p of parts) p.dispose();

  // Seat lowest crown vertex cleanly at y = 0 (or trunk height when elevated by caller)
  merged.computeBoundingBox();
  if (merged.boundingBox && merged.boundingBox.min.y !== 0) {
    merged.translate(0, -merged.boundingBox.min.y, 0);
  }

  const norm = merged.attributes.normal as THREE.BufferAttribute;
  const tmpN = new THREE.Vector3();
  for (let i = 0; i < norm.count; i++) {
    tmpN.fromBufferAttribute(norm, i).lerp(UP_VEC, 0.28).normalize();
    norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }
  norm.needsUpdate = true;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds organically ruffled volumetric PBR foliage (`cypress` or `broadleaf` crowns)
 * with world-space triplanar PBR sampling, view-dependent backlit sun translucency,
 * per-instance wind sway, and deterministic hue/height instancing variation.
 */
export function createVolumetricFoliage(
  textures: VolumetricFoliageTextures,
  options: VolumetricFoliageOptions = {},
): VolumetricFoliageHandle {
  const preset: VolumetricFoliagePreset = options.preset ?? 'broadleaf';
  const height = Math.max(0.4, options.height ?? (preset === 'cypress' ? 6.0 : 4.5));
  const radius = Math.max(0.15, options.radius ?? (preset === 'cypress' ? 0.95 : 2.1));
  const seed = options.seed ?? 1337;
  const triplanarScale = Math.max(0.05, options.triplanarScale ?? 0.75);
  const normalScaleVal = options.normalScale ?? 1.8;
  const translucency = THREE.MathUtils.clamp(options.translucency ?? 0.38, 0, 2);

  for (const tex of [textures.diffuse, textures.normal, textures.arm]) {
    if (!tex) continue;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (tex.image) tex.needsUpdate = true;
  }
  if (textures.diffuse) textures.diffuse.colorSpace = THREE.SRGBColorSpace;
  if (textures.normal) textures.normal.colorSpace = THREE.NoColorSpace;
  if (textures.arm) {
    textures.arm.colorSpace = THREE.NoColorSpace;
    textures.arm.channel = 0;
  }

  const geometry =
    preset === 'cypress'
      ? buildVolumetricCypressGeometry(height, radius, seed)
      : buildVolumetricBroadleafGeometry(height, radius, seed);

  const volUniforms = {
    uSbVolTime: { value: 0 },
    uSbVolWindStrength: { value: Math.max(0, options.windStrength ?? 0.06) },
    uSbVolWindSpeed: { value: Math.max(0.1, options.windSpeed ?? 1.35) },
    uSbVolTriScale: { value: triplanarScale },
    uSbVolSunDir: {
      value: (options.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize(),
    },
    uSbVolSunColor: { value: new THREE.Color(options.sunColor ?? '#ffe6b3') },
    uSbVolTranslucency: { value: translucency },
  };

  const material = new THREE.MeshStandardMaterial({
    name: `stageblock_vol_foliage_${preset}`,
    color: new THREE.Color(options.color ?? '#ffffff'),
    map: textures.diffuse ?? null,
    normalMap: textures.normal ?? null,
    normalScale: new THREE.Vector2(normalScaleVal, normalScaleVal),
    aoMap: textures.arm ?? null,
    aoMapIntensity: 0.95,
    roughnessMap: textures.arm ?? null,
    roughness: textures.arm ? 1.0 : 0.78,
    metalness: 0.0,
  });

  const invHeight = 1.0 / Math.max(0.25, height);
  material.customProgramCacheKey = () => `sb_vol_foliage_v1_${preset}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, volUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSbVolTime;
        uniform float uSbVolWindStrength;
        uniform float uSbVolWindSpeed;
        varying vec3 vSbVolWorldPos;
        varying vec3 vSbVolWorldN;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (uSbVolWindStrength > 0.0001) {
          float sbPhase = 0.0;
          #ifdef USE_INSTANCING
            sbPhase = instanceMatrix[3].x * 0.47 + instanceMatrix[3].z * 0.83;
          #endif
          float sbHT = clamp(position.y * ${invHeight.toFixed(4)}, 0.0, 1.0);
          float sbGust = sin(uSbVolTime * uSbVolWindSpeed + sbPhase + position.y * 0.8) * 0.7
            + sin(uSbVolTime * (uSbVolWindSpeed * 1.9) + sbPhase * 1.7 + position.x * 2.1) * 0.3;
          float sbAmt = sbGust * uSbVolWindStrength * pow(sbHT, 1.6);
          transformed.x += sbAmt;
          transformed.z += sbAmt * 0.55;
        }`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 sbWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sbWp = instanceMatrix * sbWp;
          #endif
          sbWp = modelMatrix * sbWp;
          vSbVolWorldPos = sbWp.xyz;
          vec3 sbOn = objectNormal;
          #ifdef USE_INSTANCING
            sbOn = mat3(instanceMatrix) * sbOn;
          #endif
          vSbVolWorldN = normalize(mat3(modelMatrix) * sbOn);
        }`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSbVolTriScale;
        uniform vec3 uSbVolSunDir;
        uniform vec3 uSbVolSunColor;
        uniform float uSbVolTranslucency;
        varying vec3 vSbVolWorldPos;
        varying vec3 vSbVolWorldN;
        vec3 sbVolTriW(vec3 wn) {
          vec3 w = pow(max(abs(normalize(wn)), vec3(0.0001)), vec3(3.0));
          return w / max(w.x + w.y + w.z, 0.0001);
        }
        vec4 sbVolTriSample(sampler2D tex, vec3 wp, vec3 w, float s) {
          return texture2D(tex, wp.zy * s) * w.x + texture2D(tex, wp.xz * s) * w.y + texture2D(tex, wp.xy * s) * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 sbTriW = sbVolTriW(vSbVolWorldN);
        #ifdef USE_MAP
          diffuseColor *= sbVolTriSample(map, vSbVolWorldPos, sbTriW, uSbVolTriScale);
        #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          roughnessFactor *= sbVolTriSample(roughnessMap, vSbVolWorldPos, sbTriW, uSbVolTriScale).g;
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
        {
          vec3 sbWN = normalize(vSbVolWorldN);
          vec3 sbNx = texture2D(normalMap, vSbVolWorldPos.zy * uSbVolTriScale).xyz * 2.0 - 1.0;
          vec3 sbNy = texture2D(normalMap, vSbVolWorldPos.xz * uSbVolTriScale).xyz * 2.0 - 1.0;
          vec3 sbNz = texture2D(normalMap, vSbVolWorldPos.xy * uSbVolTriScale).xyz * 2.0 - 1.0;
          sbNx.xy *= normalScale;
          sbNy.xy *= normalScale;
          sbNz.xy *= normalScale;
          vec3 sbWorldPert = normalize(
            vec3(sbWN.x, sbWN.y + sbNx.y, sbWN.z + sbNx.x) * sbTriW.x +
            vec3(sbWN.x + sbNy.x, sbWN.y, sbWN.z + sbNy.y) * sbTriW.y +
            vec3(sbWN.x + sbNz.x, sbWN.y + sbNz.y, sbWN.z) * sbTriW.z
          );
          normal = normalize((viewMatrix * vec4(sbWorldPert, 0.0)).xyz);
        }
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uSbVolTranslucency > 0.001) {
          vec3 sbViewW = normalize(cameraPosition - vSbVolWorldPos);
          vec3 sbSunW = normalize(uSbVolSunDir);
          vec3 sbNormW = normalize(vSbVolWorldN);
          float sbSunUp = smoothstep(-0.04, 0.25, sbSunW.y);
          float sbBack = pow(clamp(dot(-sbViewW, normalize(sbSunW + sbNormW * 0.32)), 0.0, 1.0), 3.0);
          float sbRim = pow(1.0 - clamp(abs(dot(sbNormW, sbViewW)), 0.0, 1.0), 2.0) * max(dot(sbNormW, sbSunW) * 0.5 + 0.5, 0.0);
          totalEmissiveRadiance += diffuseColor.rgb * uSbVolSunColor * (sbBack * 0.85 + sbRim * 0.25) * uSbVolTranslucency * sbSunUp;
        }`,
      );
  };

  let mesh: THREE.Mesh | THREE.InstancedMesh;
  if (options.instances && options.instances.length > 0) {
    const inst = new THREE.InstancedMesh(geometry, material, options.instances.length);
    const rand = mulberry32(seed + 101);
    const hueVar = Math.max(0, options.hueVariation ?? 0.05);
    const heightVar = Math.max(0, options.heightVariation ?? 0.14);
    const baseColor = new THREE.Color('#ffffff');
    const instColor = new THREE.Color();
    const posV = new THREE.Vector3();
    const quatV = new THREE.Quaternion();
    const scaleV = new THREE.Vector3();
    const composed = new THREE.Matrix4();

    for (let i = 0; i < options.instances.length; i++) {
      options.instances[i].decompose(posV, quatV, scaleV);
      if (heightVar > 0) {
        const sy = 1.0 + (rand() * 2 - 1) * heightVar;
        scaleV.y *= sy;
      }
      composed.compose(posV, quatV, scaleV);
      inst.setMatrixAt(i, composed);

      instColor.copy(baseColor);
      if (hueVar > 0) {
        const dH = (rand() * 2 - 1) * hueVar;
        const dL = (rand() * 2 - 1) * Math.min(0.12, hueVar * 1.5);
        instColor.offsetHSL(dH, 0, dL);
      }
      inst.setColorAt(i, instColor);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    mesh = inst;
  } else {
    mesh = new THREE.Mesh(geometry, material);
  }

  mesh.name = `stageblock_volumetric_${preset}`;
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  mesh.userData.stageblock = {
    role: 'foliage',
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    mesh,
    geometry,
    material,
    textures,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + dt;
      volUniforms.uSbVolTime.value = simTime;
      if (options.sunDirection) {
        volUniforms.uSbVolSunDir.value.copy(options.sunDirection).normalize();
      }
    },
    setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      volUniforms.uSbVolSunDir.value.copy(dir).normalize();
      if (color !== undefined) {
        volUniforms.uSbVolSunColor.value.set(color);
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

function resolveFoliageManifestUrl(manifestUrl: string, relFile: string): string {
  const g = globalThis as unknown as { location?: { href?: string } };
  const baseHref =
    g.location && typeof g.location.href === 'string' && g.location.href.length > 0
      ? g.location.href
      : 'http://localhost/';
  return new URL(relFile, new URL(manifestUrl, baseHref)).href;
}

/**
 * Loads a Stageblock-compiled PBR texture manifest (`pack-pbr` or `fetch --type texture`)
 * and constructs organically ruffled volumetric architectural foliage (`cypress` or `broadleaf`).
 */
export async function loadVolumetricFoliage(
  pbrManifestUrl: string,
  options: VolumetricFoliageOptions = {},
): Promise<VolumetricFoliageHandle> {
  const g = globalThis as unknown as { location?: { href?: string } };
  const baseHref =
    g.location && typeof g.location.href === 'string' && g.location.href.length > 0
      ? g.location.href
      : 'http://localhost/';
  const resolvedUrl = new URL(pbrManifestUrl, baseHref).href;
  const resp = await fetch(resolvedUrl);
  if (!resp.ok) {
    throw new Error(
      `[stageblock/foliage] Failed to fetch PBR manifest "${pbrManifestUrl}" (${resp.status})`,
    );
  }
  const manifest = (await resp.json()) as {
    id?: string;
    files?: { diffuse?: string; normal?: string; arm?: string };
  };
  const loader = options.textureLoader ?? new THREE.TextureLoader();

  const [diffuse, normal, arm] = await Promise.all([
    manifest.files?.diffuse
      ? loader.loadAsync(resolveFoliageManifestUrl(resolvedUrl, manifest.files.diffuse))
      : Promise.resolve(undefined),
    manifest.files?.normal
      ? loader.loadAsync(resolveFoliageManifestUrl(resolvedUrl, manifest.files.normal))
      : Promise.resolve(undefined),
    manifest.files?.arm
      ? loader.loadAsync(resolveFoliageManifestUrl(resolvedUrl, manifest.files.arm))
      : Promise.resolve(undefined),
  ]);

  const handle = createVolumetricFoliage({ diffuse, normal, arm }, options);
  if (manifest.id) {
    handle.mesh.name = `${manifest.id}_${options.preset ?? 'broadleaf'}`;
  }
  const baseDispose = handle.dispose.bind(handle);
  return {
    ...handle,
    dispose() {
      baseDispose();
      diffuse?.dispose();
      normal?.dispose();
      arm?.dispose();
    },
  };
}
