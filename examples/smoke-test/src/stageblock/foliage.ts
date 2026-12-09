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
