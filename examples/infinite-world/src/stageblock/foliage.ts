import * as THREE from 'three';
import { appendShaderHook } from './shaderHook';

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
  /** Cast cutout needle/leaf shadows using synchronized `customDepthMaterial` (default `false` for ground cards; set `true` for large tree canopies). */
  castShadow?: boolean;
  /** Receive scene shadows so shaded foliage never glows like unlit stickers (default `true`). */
  receiveShadow?: boolean;
  /** Ground-contact base AO darkening strength `[0..0.85]` fading from `vUv.y = 0` to `0.48` (default `0.52`). */
  rootAo?: number;
  /** View-dependent backlit subsurface translucency intensity (default `0.36`). */
  translucency?: number;
  /** Coupled sun direction vector for backlit leaf translucency. */
  sunDirection?: THREE.Vector3;
  /** Optional `PhysicalSkyHandle` (or compatible object) whose `sunDirection` is bound live. */
  sky?: { sunDirection: THREE.Vector3; sunLight?: { color: THREE.Color } };
  /** Coupled sun tint for backlit leaf translucency (default `'#ffdfa8'`). */
  sunColor?: THREE.ColorRepresentation;
  /** Route backlit translucency through shadow-attenuated `RE_Direct` so shadows kill phantom glow (default `true`). */
  shadowMaskedTranslucency?: boolean;
  /** Multiplier for indirect sky specular sheen on matte foliage (`[0..1]`, default `0.22`). */
  skySheen?: number;
}

const DEFAULT_SKY_SUN_DIR = new THREE.Vector3(
  Math.sin(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
  Math.sin(THREE.MathUtils.degToRad(9.5)),
  Math.cos(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
).normalize();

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
    uSbRootAo?: { value: number };
    uSbTranslucency?: { value: number };
    uSbSunDir?: { value: THREE.Vector3 };
    uSbSunColor?: { value: THREE.Color };
    uSbSkySheen?: { value: number };
  },
  height: number,
  tag: string,
  preserveBackfaceHemisphereNormal: boolean,
  shadowMaskedTranslucency = true,
): void {
  const invHeight = 1.0 / Math.max(0.1, height);
  const modeTag = shadowMaskedTranslucency ? 'sm' : 'em';
  appendShaderHook(mat, `sb_foliage_wind_v32_${modeTag}_${tag}`, (shader) => {
    shader.uniforms.uSbWindTime = uniforms.uSbWindTime;
    shader.uniforms.uSbWindStrength = uniforms.uSbWindStrength;
    shader.uniforms.uSbWindSpeed = uniforms.uSbWindSpeed;
    shader.uniforms.uSbInvHeight = { value: invHeight };
    if (uniforms.uSbRootAo) shader.uniforms.uSbRootAo = uniforms.uSbRootAo;
    if (uniforms.uSbTranslucency) shader.uniforms.uSbTranslucency = uniforms.uSbTranslucency;
    if (uniforms.uSbSunDir) shader.uniforms.uSbSunDir = uniforms.uSbSunDir;
    if (uniforms.uSbSunColor) shader.uniforms.uSbSunColor = uniforms.uSbSunColor;
    if (uniforms.uSbSkySheen) shader.uniforms.uSbSkySheen = uniforms.uSbSkySheen;

    const needWorldPos = Boolean(uniforms.uSbTranslucency);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSbWindTime;
        uniform float uSbWindStrength;
        uniform float uSbWindSpeed;
        uniform float uSbInvHeight;
        varying float vSbCardHeightT;
        ${needWorldPos ? 'varying vec3 vSbCardWorldPos;' : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float sbHeightT = clamp(position.y * uSbInvHeight, 0.0, 1.0);
        vSbCardHeightT = sbHeightT;
        if (uSbWindStrength > 0.0001) {
          float sbPhase = 0.0;
          #ifdef USE_INSTANCING
            sbPhase = instanceMatrix[3].x * 0.38 + instanceMatrix[3].z * 0.52;
          #endif
          float sbGust = sin(uSbWindTime * uSbWindSpeed + sbPhase + position.y * 1.15) * 0.72
            + sin(uSbWindTime * (uSbWindSpeed * 1.85) + sbPhase * 1.6) * 0.28;
          float sbSway = sbGust * uSbWindStrength * (sbHeightT * sbHeightT);
          transformed.x += sbSway;
          transformed.z += sbSway * 0.45;
        }`,
      );

    if (needWorldPos) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 sbCw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sbCw = instanceMatrix * sbCw;
          #endif
          sbCw = modelMatrix * sbCw;
          vSbCardWorldPos = sbCw.xyz;
        }`,
      );
    }

    if (preserveBackfaceHemisphereNormal) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vSbCardHeightT;
          ${needWorldPos ? 'varying vec3 vSbCardWorldPos;' : ''}
          ${uniforms.uSbRootAo ? 'uniform float uSbRootAo;' : ''}
          ${uniforms.uSbSkySheen ? 'uniform float uSbSkySheen;' : ''}
          ${
            uniforms.uSbTranslucency
              ? 'uniform float uSbTranslucency;\nuniform vec3 uSbSunDir;\nuniform vec3 uSbSunColor;'
              : ''
          }`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          #if defined( DOUBLE_SIDED ) && !defined( FLAT_SHADED )
            normal = normalize( vNormal );
          #endif`,
        );

      if (uniforms.uSbRootAo) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float sbRootShade = mix(1.0 - uSbRootAo, 1.0, smoothstep(0.0, 0.52, vSbCardHeightT));
          diffuseColor.rgb *= sbRootShade;`,
        );
      }

      if (uniforms.uSbTranslucency) {
        if (shadowMaskedTranslucency) {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_physical_pars_fragment>',
            `#include <lights_physical_pars_fragment>
            void sbRE_Direct_Card( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
              RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
              if ( uSbTranslucency > 0.001 ) {
                vec3 sbSunW = normalize( uSbSunDir );
                vec3 sbSunV = normalize( ( viewMatrix * vec4( sbSunW, 0.0 ) ).xyz );
                float sbIsSun = smoothstep( 0.80, 0.96, dot( directLight.direction, sbSunV ) );
                float sbSunUp = smoothstep( -0.04, 0.20, sbSunW.y );
                float sbBack = pow( clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 ), 3.2 ) * ( 0.3 + 0.7 * vSbCardHeightT );
                reflectedLight.directDiffuse += material.diffuseColor * directLight.color * ( 0.318309886 * sbBack * uSbTranslucency * sbSunUp * sbIsSun );
              }
            }
            #undef RE_Direct
            #define RE_Direct sbRE_Direct_Card`,
          );
        } else {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            if (uSbTranslucency > 0.001) {
              vec3 sbV = normalize(cameraPosition - vSbCardWorldPos);
              vec3 sbL = normalize(uSbSunDir);
              float sbSunUp = smoothstep(-0.04, 0.20, sbL.y);
              float sbBack = pow(clamp(dot(-sbV, sbL), 0.0, 1.0), 3.2) * (0.3 + 0.7 * vSbCardHeightT);
              totalEmissiveRadiance += diffuseColor.rgb * uSbSunColor * sbBack * uSbTranslucency * sbSunUp;
            }`,
          );
        }
      }

      if (uniforms.uSbSkySheen) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          reflectedLight.indirectSpecular *= uSbSkySheen;`,
        );
      }
    }
  });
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

  const shadowMasked = options.shadowMaskedTranslucency !== false;
  const windUniforms = {
    uSbWindTime: { value: 0 },
    uSbWindStrength: { value: Math.max(0, options.windStrength ?? 0.04) },
    uSbWindSpeed: { value: Math.max(0.1, options.windSpeed ?? 1.6) },
    uSbRootAo: { value: THREE.MathUtils.clamp(options.rootAo ?? 0.52, 0, 0.85) },
    uSbTranslucency: { value: THREE.MathUtils.clamp(options.translucency ?? 0.36, 0, 2) },
    uSbSunDir: {
      value: options.sky?.sunDirection ?? options.sunDirection ?? DEFAULT_SKY_SUN_DIR.clone(),
    },
    uSbSunColor: {
      value:
        options.sunColor !== undefined
          ? new THREE.Color(options.sunColor)
          : options.sky?.sunLight?.color
            ? options.sky.sunLight.color.clone()
            : new THREE.Color('#ffdfa8'),
    },
    uSbSkySheen: { value: THREE.MathUtils.clamp(options.skySheen ?? 0.22, 0, 1) },
  };

  const material = new THREE.MeshStandardMaterial({
    map: options.texture,
    color: new THREE.Color(options.color ?? '#ffffff'),
    alphaTest,
    side: THREE.DoubleSide,
    roughness: options.roughness ?? 0.82,
    metalness: 0.0,
    transparent: false,
  });
  attachWindSwayShader(material, windUniforms, height, 'std', true, shadowMasked);

  const customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: options.texture,
    alphaTest,
    side: THREE.DoubleSide,
  });
  attachWindSwayShader(customDepthMaterial, windUniforms, height, 'depth', false, shadowMasked);

  const castShadow = options.castShadow ?? false;
  const receiveShadow = options.receiveShadow ?? true;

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
      const srcSun = options.sky?.sunDirection ?? options.sunDirection;
      if (srcSun && windUniforms.uSbSunDir.value !== srcSun) {
        windUniforms.uSbSunDir.value.copy(srcSun).normalize();
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      customDepthMaterial.dispose();
    },
  };
}

// ============================================================================
// Procedural 3D Backlit Grass & Coastal Weed Field (v2.0) — Zero Flat Stickers
// ============================================================================

export interface ProceduralGrassFieldOptions {
  /** Instance transform matrices for each grass/weed clump. */
  instances: THREE.Matrix4[];
  /** Optional per-instance tint colors (same length as `instances`). */
  colors?: THREE.Color[];
  /** Number of 3D tapered curved blades merged into each clump (default `7`). */
  bladesPerClump?: number;
  /** Vertical bend segments per blade (`2..5`, default `4`). */
  segments?: number;
  /** Blade base width in meters (default `0.042`). */
  bladeWidth?: number;
  /** Nominal blade height in meters (default `0.48`). */
  bladeHeight?: number;
  /** Clump scatter radius in meters (default `0.18`). */
  clumpRadius?: number;
  /** Outward tip bend droop factor `[0..1]` (default `0.45`). */
  bend?: number;
  /** Base grounded root color (default `'#2d381e'`). */
  baseColor?: THREE.ColorRepresentation;
  /** Sunlit blade tip color (default `'#9a9e52'`). */
  tipColor?: THREE.ColorRepresentation;
  /** Material roughness (default `0.72`). */
  roughness?: number;
  /** Backlit sunset/sunlight subsurface translucency strength (default `0.75`). */
  translucency?: number;
  /** Grazing sunlight specular sheen reflecting off curved grass blades (`0..1.5`, default `0.42`). */
  sunSpecular?: number;
  /** Coupled sun direction vector for golden backlit rim glow. */
  sunDirection?: THREE.Vector3;
  /** Optional `PhysicalSkyHandle` (or compatible object) whose `sunDirection` is bound live. */
  sky?: { sunDirection: THREE.Vector3; sunLight?: { color: THREE.Color } };
  /** Coupled sun color for backlit translucency (default `'#ffc978'`). */
  sunColor?: THREE.ColorRepresentation;
  /** Traveling wind gust sway amplitude in meters (default `0.06`). */
  windStrength?: number;
  /** Wind gust speed (default `1.4`). */
  windSpeed?: number;
  /** Root ambient occlusion darkening strength `[0..0.9]` (default `0.68`). */
  rootAo?: number;
  /** Maximum visibility distance in meters for organic vertex clip-culling (default `72`). */
  maxDist?: number;
  /** Deterministic RNG seed (default `1337`). */
  seed?: number;
  /** Cast shadows (default `false` for fast CSM; enable only for very large reeds). */
  castShadow?: boolean;
  /** Receive scene shadows (default `true`). */
  receiveShadow?: boolean;
  /** Route backlit translucency & grazing sheen through shadow-attenuated `RE_Direct` (default `true`). */
  shadowMaskedTranslucency?: boolean;
  /** Multiplier for indirect sky specular sheen on grass blades (`[0..1]`, default `0.22`). */
  skySheen?: number;
  /** Tip-to-root self-shadow attenuation of direct sunlight near blade roots (`[0..0.8]`, default `0.28`). */
  cropDepthFade?: number;
  name?: string;
}

export interface ProceduralGrassFieldHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  readonly count: number;
  update(dt: number, elapsed?: number): void;
  setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation): void;
  dispose(): void;
}

function build3dGrassClumpGeometry(
  bladesPerClump: number,
  segments: number,
  bladeWidth: number,
  bladeHeight: number,
  clumpRadius: number,
  bend: number,
  seed: number,
): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const bladeTs: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let b = 0; b < bladesPerClump; b++) {
    const az = (b / bladesPerClump) * Math.PI * 2 + (rand() - 0.5) * 0.75;
    const radial = Math.sqrt(rand()) * clumpRadius;
    const ox = Math.cos(az) * radial;
    const oz = Math.sin(az) * radial;

    const h = bladeHeight * (0.62 + rand() * 0.65);
    const w0 = bladeWidth * (0.78 + rand() * 0.45);
    const leanAmt = h * bend * (0.55 + rand() * 0.85);
    const bladeYaw = az + (rand() - 0.5) * 0.65;
    const dirX = Math.cos(bladeYaw);
    const dirZ = Math.sin(bladeYaw);
    const sideX = -dirZ;
    const sideZ = dirX;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      // Taper to sharp natural tip
      const halfW = w0 * 0.5 * Math.pow(1.0 - t, 0.85);
      const curveOut = t * t * leanAmt;
      const y = h * (t - 0.14 * bend * t * t * t);
      const cx = ox + dirX * curveOut;
      const cz = oz + dirZ * curveOut;

      // Smooth upward-biased normal blended with outward blade face normal
      const nx = dirX * 0.42;
      const ny = 0.86;
      const nz = dirZ * 0.42;
      const nLen = Math.hypot(nx, ny, nz) || 1;

      if (s === segments) {
        // Single apex vertex at blade tip
        positions.push(cx, y, cz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(0.5, 1.0);
        bladeTs.push(1.0);
      } else {
        positions.push(cx - sideX * halfW, y, cz - sideZ * halfW);
        normals.push((nx - sideX * 0.25) / nLen, ny / nLen, (nz - sideZ * 0.25) / nLen);
        uvs.push(0.0, t);
        bladeTs.push(t);

        positions.push(cx + sideX * halfW, y, cz + sideZ * halfW);
        normals.push((nx + sideX * 0.25) / nLen, ny / nLen, (nz + sideZ * 0.25) / nLen);
        uvs.push(1.0, t);
        bladeTs.push(t);
      }
    }

    for (let s = 0; s < segments - 1; s++) {
      const r0 = vOffset + s * 2;
      const r1 = r0 + 2;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    }
    const lastRow = vOffset + (segments - 1) * 2;
    const tipIdx = vOffset + segments * 2;
    indices.push(lastRow, lastRow + 1, tipIdx);

    vOffset += segments * 2 + 1;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aBladeT', new THREE.Float32BufferAttribute(bladeTs, 1));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates a single-draw-call GPU-instanced 3D grass & coastal weed field using tapered
 * curved blade geometry, root-to-tip ambient occlusion, true shadow reception, traveling
 * wind gusts, and golden backlit sunset translucency — replacing flat billboard stickers.
 */
export function createProceduralGrassField(
  options: ProceduralGrassFieldOptions,
): ProceduralGrassFieldHandle {
  const bladesPerClump = Math.max(3, Math.min(14, Math.round(options.bladesPerClump ?? 7)));
  const segments = Math.max(2, Math.min(5, Math.round(options.segments ?? 4)));
  const bladeWidth = Math.max(0.008, options.bladeWidth ?? 0.042);
  const bladeHeight = Math.max(0.05, options.bladeHeight ?? 0.48);
  const clumpRadius = Math.max(0.02, options.clumpRadius ?? 0.18);
  const bend = THREE.MathUtils.clamp(options.bend ?? 0.45, 0.05, 1.0);
  const seed = options.seed ?? 1337;

  const geometry = build3dGrassClumpGeometry(
    bladesPerClump,
    segments,
    bladeWidth,
    bladeHeight,
    clumpRadius,
    bend,
    seed,
  );

  const shadowMasked = options.shadowMaskedTranslucency !== false;
  const grassUniforms = {
    uSbGrassTime: { value: 0 },
    uSbGrassWindStrength: { value: Math.max(0, options.windStrength ?? 0.06) },
    uSbGrassWindSpeed: { value: Math.max(0.1, options.windSpeed ?? 1.4) },
    uSbGrassBaseColor: { value: new THREE.Color(options.baseColor ?? '#2d381e') },
    uSbGrassTipColor: { value: new THREE.Color(options.tipColor ?? '#9a9e52') },
    uSbGrassRootAo: { value: THREE.MathUtils.clamp(options.rootAo ?? 0.68, 0, 0.9) },
    uSbGrassTranslucency: { value: THREE.MathUtils.clamp(options.translucency ?? 0.75, 0, 2.5) },
    uSbGrassSpecular: { value: THREE.MathUtils.clamp(options.sunSpecular ?? 0.48, 0, 2.0) },
    uSbGrassMaxDist: { value: Math.max(12.0, options.maxDist ?? 72.0) },
    uSbGrassSunDir: {
      value: options.sky?.sunDirection ?? options.sunDirection ?? DEFAULT_SKY_SUN_DIR.clone(),
    },
    uSbGrassSunColor: {
      value:
        options.sunColor !== undefined
          ? new THREE.Color(options.sunColor)
          : options.sky?.sunLight?.color
            ? options.sky.sunLight.color.clone()
            : new THREE.Color('#ffc978'),
    },
    uSbGrassSkySheen: { value: THREE.MathUtils.clamp(options.skySheen ?? 0.22, 0, 1) },
    uSbGrassDepthFade: { value: THREE.MathUtils.clamp(options.cropDepthFade ?? 0.28, 0, 0.8) },
  };

  const material = new THREE.MeshStandardMaterial({
    name: `${options.name ?? 'stageblock_grass_field'}_mat`,
    color: '#ffffff',
    roughness: THREE.MathUtils.clamp(options.roughness ?? 0.72, 0.15, 1.0),
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  appendShaderHook(material, `sb_3d_grass_field_v32_${shadowMasked ? 'sm' : 'em'}`, (shader) => {
    Object.assign(shader.uniforms, grassUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aBladeT;
        uniform float uSbGrassTime;
        uniform float uSbGrassWindStrength;
        uniform float uSbGrassWindSpeed;
        uniform float uSbGrassMaxDist;
        varying float vSbBladeT;
        varying float vSbBladeEdge;
        varying float vSbBladeDetailW;
        varying vec3 vSbGrassWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSbBladeT = aBladeT;
        vSbBladeEdge = uv.x * 2.0 - 1.0;
        vec3 sbInstPos = vec3(0.0);
        #ifdef USE_INSTANCING
          sbInstPos = instanceMatrix[3].xyz;
        #endif
        float sbGrassCamDist = length(cameraPosition - sbInstPos);
        float sbGrassFade = 1.0 - smoothstep(uSbGrassMaxDist * 0.68, uSbGrassMaxDist, sbGrassCamDist);
        vSbBladeDetailW = (1.0 - smoothstep(5.0, 18.0, sbGrassCamDist)) * (1.0 - aBladeT * 0.25);
        transformed *= max(sbGrassFade, 0.0001);
        if (uSbGrassWindStrength > 0.0001 && sbGrassFade > 0.002) {
          float sbWave = sin(sbInstPos.x * 0.28 + sbInstPos.z * 0.22 - uSbGrassTime * uSbGrassWindSpeed) * 0.68
            + sin(sbInstPos.x * 0.71 - sbInstPos.z * 0.53 + uSbGrassTime * (uSbGrassWindSpeed * 1.65)) * 0.32;
          float sbBend = aBladeT * aBladeT * uSbGrassWindStrength * sbWave;
          transformed.x += sbBend;
          transformed.z += sbBend * 0.42;
          transformed.y -= abs(sbBend) * 0.22;
        }`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 sbGw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sbGw = instanceMatrix * sbGw;
          #endif
          sbGw = modelMatrix * sbGw;
          vSbGrassWorldPos = sbGw.xyz;
        }`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSbGrassBaseColor;
        uniform vec3 uSbGrassTipColor;
        uniform float uSbGrassRootAo;
        uniform float uSbGrassTranslucency;
        uniform float uSbGrassSpecular;
        uniform vec3 uSbGrassSunDir;
        uniform vec3 uSbGrassSunColor;
        uniform float uSbGrassSkySheen;
        uniform float uSbGrassDepthFade;
        varying float vSbBladeT;
        varying float vSbBladeEdge;
        varying float vSbBladeDetailW;
        varying vec3 vSbGrassWorldPos;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 sbBladeGrad = mix(uSbGrassBaseColor, uSbGrassTipColor, smoothstep(0.08, 0.92, vSbBladeT));
        float sbRootShade = mix(1.0 - uSbGrassRootAo, 1.0, smoothstep(0.0, 0.55, vSbBladeT));
        // Close-range crisp central midrib spine, fine longitudinal veins & cuticle edge gleam (from grassworks-meadow!)
        float sbAbsE = abs(vSbBladeEdge);
        float sbMidrib = (1.0 - smoothstep(0.0, 0.28, sbAbsE)) * 0.11;
        float sbVeins = sin(sbAbsE * 18.85) * 0.024;
        float sbCuticle = smoothstep(0.64, 0.98, sbAbsE) * 0.07;
        float sbBladeMicro = 1.0 + (sbMidrib + sbVeins + sbCuticle) * vSbBladeDetailW;
        diffuseColor.rgb *= sbBladeGrad * sbRootShade * sbBladeMicro;`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        #if defined( DOUBLE_SIDED ) && !defined( FLAT_SHADED )
          normal = normalize( vNormal );
        #endif`,
      );

    if (shadowMasked) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_physical_pars_fragment>',
        `#include <lights_physical_pars_fragment>
        void sbRE_Direct_Grass( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
          RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
          if ( uSbGrassTranslucency > 0.001 || uSbGrassSpecular > 0.001 ) {
            vec3 sbSunW = normalize( uSbGrassSunDir );
            vec3 sbSunViewDir = normalize( ( viewMatrix * vec4( sbSunW, 0.0 ) ).xyz );
            float sbIsSun = smoothstep( 0.80, 0.96, dot( directLight.direction, sbSunViewDir ) );
            if ( sbIsSun > 0.001 ) {
              float sbSunUp = smoothstep( -0.04, 0.18, sbSunW.y );
              float sbThrough = pow( clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 ), 3.0 );
              float sbBack = clamp( dot( geometryNormal, directLight.direction ) * -0.7 + 0.3, 0.0, 1.0 );
              float sbRim = pow( vSbBladeT, 1.35 );
              float sbDepth = mix( 1.0 - uSbGrassDepthFade, 1.0, vSbBladeT );
              vec3 sbLightArriving = directLight.color * ( 0.318309886 * sbIsSun * sbSunUp * sbDepth );
              reflectedLight.directDiffuse += material.diffuseColor * sbLightArriving * ( sbThrough * 1.25 + sbBack * 0.22 ) * sbRim * uSbGrassTranslucency;
              vec3 sbH = normalize( directLight.direction + geometryViewDir );
              vec3 sbUpView = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
              float sbSpecSheen = pow( clamp( dot( sbUpView, sbH ), 0.0, 1.0 ), 10.0 ) * pow( vSbBladeT, 1.6 );
              reflectedLight.directDiffuse += sbLightArriving * ( sbSpecSheen * 0.65 ) * uSbGrassSpecular;
            }
          }
        }
        #undef RE_Direct
        #define RE_Direct sbRE_Direct_Grass`,
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uSbGrassTranslucency > 0.001 || uSbGrassSpecular > 0.001) {
          vec3 sbV = normalize(cameraPosition - vSbGrassWorldPos);
          vec3 sbL = normalize(uSbGrassSunDir);
          float sbSunUp = smoothstep(-0.04, 0.18, sbL.y);
          float sbBack = pow(clamp(dot(-sbV, sbL), 0.0, 1.0), 3.0);
          float sbRim = pow(vSbBladeT, 1.35);
          // Warm golden-olive backlit subsurface glow + grazing sunlight specular sheen reflecting off grass tips
          vec3 sbH = normalize(sbL + sbV);
          float sbSpecSheen = pow(clamp(dot(vec3(0.0, 1.0, 0.0), sbH), 0.0, 1.0), 10.0) * pow(vSbBladeT, 1.6);
          totalEmissiveRadiance += diffuseColor.rgb * uSbGrassSunColor * (sbBack * 1.25 + 0.18) * sbRim * uSbGrassTranslucency * sbSunUp;
          totalEmissiveRadiance += uSbGrassSunColor * (sbSpecSheen * 0.65) * uSbGrassSpecular * sbSunUp;
        }`,
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      reflectedLight.indirectSpecular *= uSbGrassSkySheen;`,
    );
  });

  const count = Math.max(1, options.instances.length);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = options.name ?? 'stageblock_grass_field';
  for (let i = 0; i < options.instances.length; i++) {
    mesh.setMatrixAt(i, options.instances[i]);
    if (options.colors && options.colors[i]) {
      mesh.setColorAt(i, options.colors[i]);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();

  mesh.castShadow = options.castShadow ?? false;
  mesh.receiveShadow = options.receiveShadow ?? true;
  mesh.userData.stageblock = {
    role: 'foliage',
    excludeFromGtao: true,
    allowOverlap: true,
    allowFloat: true,
  };

  let simTime = 0;

  return {
    mesh,
    geometry,
    material,
    count,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + dt;
      grassUniforms.uSbGrassTime.value = simTime;
      const srcSun = options.sky?.sunDirection ?? options.sunDirection;
      if (srcSun && grassUniforms.uSbGrassSunDir.value !== srcSun) {
        grassUniforms.uSbGrassSunDir.value.copy(srcSun).normalize();
      }
    },
    setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      if (grassUniforms.uSbGrassSunDir.value === options.sky?.sunDirection || grassUniforms.uSbGrassSunDir.value === options.sunDirection) {
        grassUniforms.uSbGrassSunDir.value = new THREE.Vector3();
      }
      grassUniforms.uSbGrassSunDir.value.copy(dir).normalize();
      if (color !== undefined) {
        grassUniforms.uSbGrassSunColor.value.set(color);
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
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
  /** Optional `PhysicalSkyHandle` (or compatible object) whose `sunDirection` is bound live. */
  sky?: { sunDirection: THREE.Vector3; sunLight?: { color: THREE.Color } };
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
  /** Route backlit translucency through shadow-attenuated `RE_Direct` (default `true`). */
  shadowMaskedTranslucency?: boolean;
  /** Multiplier for indirect sky specular sheen on volumetric foliage (`[0..1]`, default `0.22`). */
  skySheen?: number;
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
    { cx: 0, cy: height * 0.62, cz: 0, rx: radius * 0.78, ry: height * 0.36, rz: radius * 0.78 },
  ];

  const subCount = 7;
  for (let k = 0; k < subCount; k++) {
    const ang = (k / subCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const dist = radius * (0.34 + rand() * 0.24);
    const subR = radius * (0.44 + rand() * 0.20);
    const subY = height * (0.40 + rand() * 0.38);
    lobes.push({
      cx: Math.cos(ang) * dist,
      cy: subY,
      cz: Math.sin(ang) * dist,
      rx: subR,
      ry: subR * (0.72 + rand() * 0.22),
      rz: subR * (0.88 + rand() * 0.20),
    });
  }

  const parts: THREE.BufferGeometry[] = [];
  const crownCenter = new THREE.Vector3(0, height * 0.52, 0);
  const tmpPos = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  for (let lIdx = 0; lIdx < lobes.length; lIdx++) {
    const l = lobes[lIdx];
    // Use indexed SphereGeometry (NOT non-indexed IcosahedronGeometry) so vertex normals stay smooth and leafy!
    const g = new THREE.SphereGeometry(1, 14, 10);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const ux = pos.getX(i);
      const uy = pos.getY(i);
      const uz = pos.getZ(i);
      const ruff = 1.0 + organicRuffle3(ux * 1.15 + lIdx * 1.7, uy * 1.25, uz * 1.15 - lIdx * 0.9, phase) * 0.17;
      const yFlat = uy < 0 ? uy * 0.74 : uy;
      pos.setXYZ(
        i,
        l.cx + ux * l.rx * ruff,
        Math.max(0.05, l.cy + yFlat * l.ry * ruff),
        l.cz + uz * l.rz * ruff,
      );
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    // Blend local lobe normal toward soft spherical crown normal so overlapping lobes read as one cohesive leafy canopy
    const nAttr = g.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < nAttr.count; i++) {
      tmpPos.fromBufferAttribute(pos, i).sub(crownCenter).normalize();
      tmpN.fromBufferAttribute(nAttr, i).lerp(tmpPos, 0.36).normalize();
      nAttr.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
    }
    nAttr.needsUpdate = true;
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
  for (let i = 0; i < norm.count; i++) {
    tmpN.fromBufferAttribute(norm, i).lerp(UP_VEC, 0.32).normalize();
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

  const shadowMasked = options.shadowMaskedTranslucency !== false;
  const volUniforms = {
    uSbVolTime: { value: 0 },
    uSbVolWindStrength: { value: Math.max(0, options.windStrength ?? 0.06) },
    uSbVolWindSpeed: { value: Math.max(0.1, options.windSpeed ?? 1.35) },
    uSbVolTriScale: { value: triplanarScale },
    uSbVolSunDir: {
      value: options.sky?.sunDirection ?? options.sunDirection ?? DEFAULT_SKY_SUN_DIR.clone(),
    },
    uSbVolSunColor: {
      value:
        options.sunColor !== undefined
          ? new THREE.Color(options.sunColor)
          : options.sky?.sunLight?.color
            ? options.sky.sunLight.color.clone()
            : new THREE.Color('#ffe6b3'),
    },
    uSbVolTranslucency: { value: translucency },
    uSbVolSkySheen: { value: THREE.MathUtils.clamp(options.skySheen ?? 0.22, 0, 1) },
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
  appendShaderHook(material, `sb_vol_foliage_v32_${shadowMasked ? 'sm' : 'em'}_${preset}`, (shader) => {
    Object.assign(shader.uniforms, volUniforms);
    shader.uniforms.uSbInvHeight = { value: invHeight };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSbVolTime;
        uniform float uSbVolWindStrength;
        uniform float uSbVolWindSpeed;
        uniform float uSbInvHeight;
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
          float sbHT = clamp(position.y * uSbInvHeight, 0.0, 1.0);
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
        uniform float uSbVolSkySheen;
        varying vec3 vSbVolWorldPos;
        varying vec3 vSbVolWorldN;
        vec3 sbVolTriW(vec3 wn) {
          vec3 w = pow(max(abs(normalize(wn)), vec3(0.0001)), vec3(3.0));
          return w / max(w.x + w.y + w.z, 0.0001);
        }
        vec4 sbVolTriSample(sampler2D tex, vec3 wp, vec3 w, float s) {
          return texture2D(tex, wp.zy * s) * w.x + texture2D(tex, wp.xz * s) * w.y + texture2D(tex, wp.xy * s) * w.z;
        }
        float sbLeafHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float sbLeafNoise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(sbLeafHash(i + vec3(0,0,0)), sbLeafHash(i + vec3(1,0,0)), f.x),
                mix(sbLeafHash(i + vec3(0,1,0)), sbLeafHash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(sbLeafHash(i + vec3(0,0,1)), sbLeafHash(i + vec3(1,0,1)), f.x),
                mix(sbLeafHash(i + vec3(0,1,1)), sbLeafHash(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 sbTriW = sbVolTriW(vSbVolWorldN);
        #ifdef USE_MAP
          diffuseColor *= sbVolTriSample(map, vSbVolWorldPos, sbTriW, uSbVolTriScale);
        #endif
        {
          // Subtle spherical canopy belly shading + 3D leaf-cluster micro-dapple so crowns read leafy up close
          float sbCanopyUp = clamp(normalize(vSbVolWorldN).y * 0.5 + 0.5, 0.0, 1.0);
          float sbCluster = sbLeafNoise(vSbVolWorldPos * 3.4) * 0.65 + sbLeafNoise(vSbVolWorldPos * 8.2) * 0.35;
          float sbLeafDapple = mix(0.76, 1.24, smoothstep(0.22, 0.78, sbCluster));
          diffuseColor.rgb *= mix(0.76, 1.08, smoothstep(0.08, 0.85, sbCanopyUp)) * sbLeafDapple;
        }`,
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
      );

    if (shadowMasked) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_physical_pars_fragment>',
        `#include <lights_physical_pars_fragment>
        void sbRE_Direct_Vol( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
          RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
          if ( uSbVolTranslucency > 0.001 ) {
            vec3 sbSunW = normalize( uSbVolSunDir );
            vec3 sbSunV = normalize( ( viewMatrix * vec4( sbSunW, 0.0 ) ).xyz );
            float sbIsSun = smoothstep( 0.80, 0.96, dot( directLight.direction, sbSunV ) );
            if ( sbIsSun > 0.001 ) {
              float sbSunUp = smoothstep( -0.04, 0.25, sbSunW.y );
              float sbBack = pow( clamp( dot( geometryViewDir, -normalize( directLight.direction + geometryNormal * 0.32 ) ), 0.0, 1.0 ), 3.0 );
              float sbRim = pow( 1.0 - clamp( abs( dot( geometryNormal, geometryViewDir ) ), 0.0, 1.0 ), 2.0 ) * max( dot( geometryNormal, directLight.direction ) * 0.5 + 0.5, 0.0 );
              reflectedLight.directDiffuse += material.diffuseColor * directLight.color * ( 0.318309886 * ( sbBack * 0.85 + sbRim * 0.25 ) * uSbVolTranslucency * sbSunUp * sbIsSun );
            }
          }
        }
        #undef RE_Direct
        #define RE_Direct sbRE_Direct_Vol`,
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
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
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      reflectedLight.indirectSpecular *= uSbVolSkySheen;`,
    );
  });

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
      const srcSun = options.sky?.sunDirection ?? options.sunDirection;
      if (srcSun && volUniforms.uSbVolSunDir.value !== srcSun) {
        volUniforms.uSbVolSunDir.value.copy(srcSun).normalize();
      }
    },
    setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      if (volUniforms.uSbVolSunDir.value === options.sky?.sunDirection || volUniforms.uSbVolSunDir.value === options.sunDirection) {
        volUniforms.uSbVolSunDir.value = new THREE.Vector3();
      }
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

// ============================================================================
// Branching Sunlit Trees with Cutout Leaf Clusters & Dappled Shadows (v2.1)
// ============================================================================

export interface SunlitCanopyTreeOptions {
  /** Alpha-cutout RGBA botanical leaf-cluster texture (e.g. Nano Banana + chroma cutout). */
  leafTexture: THREE.Texture;
  /** Optional bark diffuse/normal material (auto-created with grooved wood bark if omitted). */
  barkMaterial?: THREE.MeshStandardMaterial;
  /** Nominal tree height in meters (default `6.2`). */
  height?: number;
  /** Base trunk radius in meters (default `0.22`). */
  trunkRadius?: number;
  /** Canopy spread radius in meters (default `2.6`). */
  canopyRadius?: number;
  /** Number of leaf-cluster cards per tree (`32..140`, default `76`). */
  leafClusters?: number;
  /** Leaf card size in meters (default `1.25`). */
  leafSize?: number;
  /** Alpha cutout threshold (`0.2..0.75`, default `0.42`). */
  alphaTest?: number;
  /** Leaf tint color (default `'#c8d8a8'`). */
  leafColor?: THREE.ColorRepresentation;
  /** Coupled sun direction for warm backlit foliage glow passing through leaves. */
  sunDirection?: THREE.Vector3;
  /** Optional `PhysicalSkyHandle` (or compatible object) whose `sunDirection` is bound live. */
  sky?: { sunDirection: THREE.Vector3; sunLight?: { color: THREE.Color } };
  /** Coupled sun tint (default `'#ffd99a'`). */
  sunColor?: THREE.ColorRepresentation;
  /** Backlit subsurface translucency intensity (default `0.78`). */
  translucency?: number;
  /** Leaf wind flutter amplitude in meters (default `0.055`). */
  windStrength?: number;
  /** Wind speed multiplier (default `1.3`). */
  windSpeed?: number;
  /** Optional tree placement transforms to batch an entire forest into 2 draw calls (1 bark + 1 leaves). */
  instances?: THREE.Matrix4[];
  /** Per-instance leaf hue/value variation spread (default `0.05`). */
  hueVariation?: number;
  /** Deterministic RNG seed (default `2026`). */
  seed?: number;
  /** Cast dappled cutout leaf shadows onto grass & ground (default `true`). */
  castShadow?: boolean;
  /** Receive scene shadows (default `true`). */
  receiveShadow?: boolean;
  /** Route backlit translucency & cuticle glint through shadow-attenuated `RE_Direct` (default `true`). */
  shadowMaskedTranslucency?: boolean;
  /** Multiplier for indirect sky specular sheen on tree leaves (`[0..1]`, default `0.22`). */
  skySheen?: number;
  name?: string;
}

export interface SunlitCanopyTreeHandle {
  /** Grounded parent group holding `barkMesh` and `leavesMesh` cleanly paired for grounding audits. */
  readonly group: THREE.Group;
  readonly barkMesh: THREE.Mesh | THREE.InstancedMesh;
  readonly leavesMesh: THREE.Mesh | THREE.InstancedMesh;
  readonly barkGeometry: THREE.BufferGeometry;
  readonly leavesGeometry: THREE.BufferGeometry;
  readonly barkMaterial: THREE.MeshStandardMaterial;
  readonly leafMaterial: THREE.MeshStandardMaterial;
  readonly leafDepthMaterial: THREE.MeshDepthMaterial;
  update(dt: number, elapsed?: number): void;
  setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation): void;
  dispose(): void;
}

function buildBranchSegmentGeo(
  start: THREE.Vector3,
  end: THREE.Vector3,
  rStart: number,
  rEnd: number,
  radialSegs: number,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = Math.max(0.05, dir.length());
  const geo = new THREE.CylinderGeometry(rEnd, rStart, len, radialSegs, 1, false);
  geo.translate(0, len * 0.5, 0);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP_VEC, dir.normalize());
  const mat = new THREE.Matrix4().compose(start, quat, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return geo;
}

function buildBranchingTreeGeometries(
  height: number,
  trunkRadius: number,
  canopyRadius: number,
  leafClusters: number,
  leafSize: number,
  seed: number,
): { barkGeo: THREE.BufferGeometry; leavesGeo: THREE.BufferGeometry } {
  const rand = mulberry32(seed);
  const barkParts: THREE.BufferGeometry[] = [];
  const crownTips: Array<{ pos: THREE.Vector3; dir: THREE.Vector3; weight: number }> = [];

  // 1. Gnarled slightly curved main trunk (3 tapered segments with subtle root flare)
  const trunkH = height * 0.54;
  const p0 = new THREE.Vector3(0, -0.35, 0); // Rooted cleanly into hillside
  const p1 = new THREE.Vector3((rand() - 0.5) * 0.22, trunkH * 0.42, (rand() - 0.5) * 0.22);
  const p2 = new THREE.Vector3(p1.x + (rand() - 0.5) * 0.28, trunkH * 0.78, p1.z + (rand() - 0.5) * 0.28);
  const p3 = new THREE.Vector3(p2.x + (rand() - 0.5) * 0.22, trunkH, p2.z + (rand() - 0.5) * 0.22);

  barkParts.push(buildBranchSegmentGeo(p0, p1, trunkRadius * 1.28, trunkRadius * 0.92, 7));
  barkParts.push(buildBranchSegmentGeo(p1, p2, trunkRadius * 0.92, trunkRadius * 0.74, 7));
  barkParts.push(buildBranchSegmentGeo(p2, p3, trunkRadius * 0.74, trunkRadius * 0.56, 6));

  // 2. 6 primary forked limbs + secondary branches creating an airy natural silhouette
  const primaryCount = 6;
  for (let b = 0; b < primaryCount; b++) {
    const az = (b / primaryCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const attachT = 0.62 + (b / primaryCount) * 0.36;
    const base = new THREE.Vector3().lerpVectors(p1, p3, attachT);
    const spread = canopyRadius * (0.58 + rand() * 0.36);
    const rise = height * (0.28 + rand() * 0.22);
    const mid = new THREE.Vector3(
      base.x + Math.cos(az) * spread * 0.52,
      base.y + rise * 0.55,
      base.z + Math.sin(az) * spread * 0.52,
    );
    const tip = new THREE.Vector3(
      base.x + Math.cos(az) * spread,
      base.y + rise,
      base.z + Math.sin(az) * spread,
    );
    const bRad = trunkRadius * (0.44 - (b / primaryCount) * 0.12);
    barkParts.push(buildBranchSegmentGeo(base, mid, bRad, bRad * 0.68, 5));
    barkParts.push(buildBranchSegmentGeo(mid, tip, bRad * 0.68, bRad * 0.32, 5));

    const outDir = new THREE.Vector3().subVectors(tip, base).normalize();
    crownTips.push({ pos: tip, dir: outDir, weight: 1.0 });
    crownTips.push({ pos: mid.clone().lerp(tip, 0.55), dir: outDir, weight: 0.75 });

    // 2 forked secondary twigs off each primary limb
    for (let s = 0; s < 2; s++) {
      const subAz = az + (s === 0 ? -0.68 : 0.68) + (rand() - 0.5) * 0.35;
      const subLen = canopyRadius * (0.30 + rand() * 0.22);
      const subTip = new THREE.Vector3(
        mid.x + Math.cos(subAz) * subLen,
        mid.y + rise * (0.35 + rand() * 0.35),
        mid.z + Math.sin(subAz) * subLen,
      );
      barkParts.push(buildBranchSegmentGeo(mid, subTip, bRad * 0.52, bRad * 0.22, 4));
      crownTips.push({
        pos: subTip,
        dir: new THREE.Vector3().subVectors(subTip, mid).normalize(),
        weight: 0.85,
      });
    }
  }

  // Central crown apex branch
  const apexTip = new THREE.Vector3(p3.x + (rand() - 0.5) * 0.3, height * 0.94, p3.z + (rand() - 0.5) * 0.3);
  barkParts.push(buildBranchSegmentGeo(p3, apexTip, trunkRadius * 0.45, trunkRadius * 0.16, 5));
  crownTips.push({ pos: apexTip, dir: new THREE.Vector3(0, 1, 0), weight: 1.1 });

  const barkGeo = mergeSimpleBufferGeometries(barkParts);
  for (const p of barkParts) p.dispose();

  // 3. Airy, crossed & cupped alpha-cutout leaf-cluster cards anchored around branch tips
  //    so golden sunlight filters through open gaps between foliage clusters!
  const leafParts: THREE.BufferGeometry[] = [];
  const crownCenter = new THREE.Vector3(0, height * 0.66, 0);
  const tmpN = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();

  for (let i = 0; i < leafClusters; i++) {
    const anchor = crownTips[i % crownTips.length];
    const jitterR = canopyRadius * (0.16 + rand() * 0.36);
    const theta = rand() * Math.PI * 2;
    const phi = (rand() - 0.32) * Math.PI * 0.65;
    const cx = anchor.pos.x + Math.cos(theta) * Math.cos(phi) * jitterR;
    const cy = Math.max(height * 0.34, anchor.pos.y + Math.sin(phi) * jitterR * 0.68);
    const cz = anchor.pos.z + Math.sin(theta) * Math.cos(phi) * jitterR;

    const s = leafSize * (0.72 + rand() * 0.56);
    const card = new THREE.PlaneGeometry(s, s, 1, 1);

    // Orient card outward with randomized pitch/roll so every camera angle sees layered leaves
    card.rotateX((rand() - 0.5) * 1.15);
    card.rotateY(rand() * Math.PI * 2);
    card.rotateZ((rand() - 0.5) * 0.85);
    card.translate(cx, cy, cz);
    card.computeVertexNormals();

    // Soft spherical canopy normals blended upward so lighting wraps organically across clusters
    const posAttr = card.attributes.position as THREE.BufferAttribute;
    const nAttr = card.attributes.normal as THREE.BufferAttribute;
    for (let v = 0; v < nAttr.count; v++) {
      tmpPos.fromBufferAttribute(posAttr, v).sub(crownCenter).normalize();
      tmpN.fromBufferAttribute(nAttr, v).lerp(tmpPos, 0.55).lerp(UP_VEC, 0.25).normalize();
      nAttr.setXYZ(v, tmpN.x, tmpN.y, tmpN.z);
    }
    nAttr.needsUpdate = true;
    leafParts.push(card);
  }

  const leavesGeo = mergeSimpleBufferGeometries(leafParts);
  for (const p of leafParts) p.dispose();

  return { barkGeo, leavesGeo };
}

/**
 * Builds an airy, realistic branching tree (or single-pair-of-draw-calls instanced forest)
 * with gnarled forked trunks, alpha-cutout botanical leaf-cluster cards, synchronized
 * dappled cutout shadow casting (`customDepthMaterial`), warm backlit leaf translucency,
 * and gentle canopy wind flutter — letting sunlight pass naturally through leaves onto grass & ground.
 */
export function createSunlitCanopyTree(options: SunlitCanopyTreeOptions): SunlitCanopyTreeHandle {
  const height = Math.max(1.8, options.height ?? 6.2);
  const trunkRadius = Math.max(0.05, options.trunkRadius ?? 0.22);
  const canopyRadius = Math.max(0.8, options.canopyRadius ?? 2.6);
  const leafClusters = Math.max(18, Math.min(160, Math.round(options.leafClusters ?? 76)));
  const leafSize = Math.max(0.35, options.leafSize ?? 1.25);
  const alphaTest = THREE.MathUtils.clamp(options.alphaTest ?? 0.42, 0.05, 0.9);
  const seed = options.seed ?? 2026;

  options.leafTexture.colorSpace = THREE.SRGBColorSpace;
  options.leafTexture.wrapS = THREE.ClampToEdgeWrapping;
  options.leafTexture.wrapT = THREE.ClampToEdgeWrapping;
  if (options.leafTexture.image) {
    options.leafTexture.needsUpdate = true;
  }

  const { barkGeo, leavesGeo } = buildBranchingTreeGeometries(
    height,
    trunkRadius,
    canopyRadius,
    leafClusters,
    leafSize,
    seed,
  );

  const ownsBarkMat = !options.barkMaterial;
  const barkMaterial =
    options.barkMaterial ??
    new THREE.MeshStandardMaterial({
      name: `${options.name ?? 'stageblock_branching_tree'}_bark`,
      color: '#46382c',
      roughness: 0.94,
      metalness: 0.0,
    });

  const shadowMasked = options.shadowMaskedTranslucency !== false;
  const leafUniforms = {
    uSbTreeTime: { value: 0 },
    uSbTreeWindStr: { value: Math.max(0, options.windStrength ?? 0.055) },
    uSbTreeWindSpd: { value: Math.max(0.1, options.windSpeed ?? 1.3) },
    uSbTreeSunDir: {
      value: options.sky?.sunDirection ?? options.sunDirection ?? DEFAULT_SKY_SUN_DIR.clone(),
    },
    uSbTreeSunColor: {
      value:
        options.sunColor !== undefined
          ? new THREE.Color(options.sunColor)
          : options.sky?.sunLight?.color
            ? options.sky.sunLight.color.clone()
            : new THREE.Color('#ffd99a'),
    },
    uSbTreeTranslucency: { value: THREE.MathUtils.clamp(options.translucency ?? 0.78, 0, 2.5) },
    uSbTreeSkySheen: { value: THREE.MathUtils.clamp(options.skySheen ?? 0.22, 0, 1) },
  };

  const leafMaterial = new THREE.MeshStandardMaterial({
    name: `${options.name ?? 'stageblock_branching_tree'}_leaves`,
    map: options.leafTexture,
    color: new THREE.Color(options.leafColor ?? '#c8d8a8'),
    alphaTest,
    side: THREE.DoubleSide,
    roughness: 0.72,
    metalness: 0.0,
    transparent: false,
  });

  const leafDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: options.leafTexture,
    alphaTest,
    side: THREE.DoubleSide,
  });

  const invH = 1.0 / Math.max(0.5, height);
  const attachTreeLeafShader = (mat: THREE.Material, isColor: boolean): void => {
    appendShaderHook(
      mat,
      `sb_branching_tree_leaves_v32_${shadowMasked ? 'sm' : 'em'}_${isColor ? 'std' : 'depth'}`,
      (shader) => {
        Object.assign(shader.uniforms, leafUniforms);
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uSbTreeTime;
            uniform float uSbTreeWindStr;
            uniform float uSbTreeWindSpd;
            varying float vSbLeafHeightT;
            ${isColor ? 'varying vec3 vSbLeafWorldPos;\nvarying vec3 vSbLeafWorldN;' : ''}`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float sbLeafHt = clamp(position.y * ${invH.toFixed(4)}, 0.0, 1.0);
            vSbLeafHeightT = sbLeafHt;
            if (uSbTreeWindStr > 0.0001) {
              float sbInstPhase = 0.0;
              #ifdef USE_INSTANCING
                sbInstPhase = instanceMatrix[3].x * 0.41 + instanceMatrix[3].z * 0.63;
              #endif
              float sbFlut = sin(uSbTreeTime * uSbTreeWindSpd + sbInstPhase + position.x * 1.9 + position.z * 1.4) * 0.68
                + sin(uSbTreeTime * (uSbTreeWindSpd * 2.3) + position.y * 3.1 + sbInstPhase) * 0.32;
              float sbDisp = sbFlut * uSbTreeWindStr * (0.25 + 0.75 * sbLeafHt);
              transformed.x += sbDisp;
              transformed.z += sbDisp * 0.55;
              transformed.y += sbDisp * 0.20;
            }`,
          );

        if (isColor) {
          shader.vertexShader = shader.vertexShader.replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            {
              vec4 sbLw = vec4(transformed, 1.0);
              #ifdef USE_INSTANCING
                sbLw = instanceMatrix * sbLw;
              #endif
              sbLw = modelMatrix * sbLw;
              vSbLeafWorldPos = sbLw.xyz;
              vec3 sbLn = objectNormal;
              #ifdef USE_INSTANCING
                sbLn = mat3(instanceMatrix) * sbLn;
              #endif
              vSbLeafWorldN = normalize(mat3(modelMatrix) * sbLn);
            }`,
          );
          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              `#include <common>
              uniform vec3 uSbTreeSunDir;
              uniform vec3 uSbTreeSunColor;
              uniform float uSbTreeTranslucency;
              uniform float uSbTreeSkySheen;
              varying float vSbLeafHeightT;
              varying vec3 vSbLeafWorldPos;
              varying vec3 vSbLeafWorldN;`,
            )
            .replace(
              '#include <normal_fragment_begin>',
              `#include <normal_fragment_begin>
              #if defined( DOUBLE_SIDED ) && !defined( FLAT_SHADED )
                normal = normalize( vNormal );
              #endif`,
            )
            .replace(
              '#include <alphatest_fragment>',
              `// Mip-sharpened alpha coverage keeps tree crowns lush & full at mid/far distance (from grassworks-meadow!)
              float sbAlphaBoost = 1.0 + clamp(length(fwidth(vMapUv)) * 16.0, 0.0, 0.55);
              if (diffuseColor.a * sbAlphaBoost < alphaTest) discard;`,
            )
            .replace(
              '#include <color_fragment>',
              `#include <color_fragment>
              // Soft canopy height gradient + close-range per-leaf chlorophyll variation (zero extra texture taps!)
              float sbLeafDist = length(cameraPosition - vSbLeafWorldPos);
              float sbCloseLeaf = 1.0 - smoothstep(10.0, 26.0, sbLeafDist);
              float sbChloroWave = sin(vMapUv.x * 29.0 + sin(vMapUv.y * 23.0) * 1.4) * cos(vMapUv.y * 31.0 - vMapUv.x * 17.0);
              vec3 sbLeafTintVar = mix(vec3(0.93, 1.02, 0.95), vec3(1.09, 1.03, 0.87), 0.5 + 0.5 * sbChloroWave);
              diffuseColor.rgb *= mix(vec3(1.0), sbLeafTintVar, sbCloseLeaf * 0.65);
              diffuseColor.rgb *= mix(0.68, 1.12, smoothstep(0.28, 0.94, vSbLeafHeightT));`,
            );

          if (shadowMasked) {
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <lights_physical_pars_fragment>',
              `#include <lights_physical_pars_fragment>
              void sbRE_Direct_TreeLeaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
                RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
                if ( uSbTreeTranslucency > 0.001 ) {
                  vec3 sbSunW = normalize( uSbTreeSunDir );
                  vec3 sbSunV = normalize( ( viewMatrix * vec4( sbSunW, 0.0 ) ).xyz );
                  float sbIsSun = smoothstep( 0.80, 0.96, dot( directLight.direction, sbSunV ) );
                  if ( sbIsSun > 0.001 ) {
                    float sbSunUp = smoothstep( -0.04, 0.22, sbSunW.y );
                    vec3 sbLightArriving = directLight.color * ( 0.318309886 * sbIsSun * sbSunUp );
                    float sbWrapSss = clamp( dot( geometryViewDir, normalize( -directLight.direction + geometryNormal * 0.42 ) ), 0.0, 1.0 );
                    float sbVNegL = clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 );
                    float sbWrap3 = sbWrapSss * sbWrapSss * sbWrapSss;
                    float sbVn2 = sbVNegL * sbVNegL;
                    float sbVn4 = sbVn2 * sbVn2;
                    float sbSssPhase = sbWrap3 * 0.52 + ( sbVn4 * sbVn4 ) * 0.42;
                    vec3 sbChloroTint = mix( material.diffuseColor * vec3( 1.14, 1.42, 0.52 ), vec3( 1.0, 0.92, 0.58 ), 0.18 );
                    float sbWrap = max( dot( geometryNormal, directLight.direction ) * 0.5 + 0.5, 0.0 );
                    reflectedLight.directDiffuse += sbChloroTint * sbLightArriving * ( sbSssPhase * 1.25 + sbWrap * 0.15 ) * uSbTreeTranslucency;
                    float sbLeafD = length( cameraPosition - vSbLeafWorldPos );
                    float sbCloseSpec = 1.0 - smoothstep( 10.0, 26.0, sbLeafD );
                    if ( sbCloseSpec > 0.005 ) {
                      vec3 sbH = normalize( directLight.direction + geometryViewDir );
                      float sbNH = max( dot( geometryNormal, sbH ), 0.0 );
                      float sbNH2 = sbNH * sbNH;
                      float sbNH8 = ( sbNH2 * sbNH2 ) * ( sbNH2 * sbNH2 );
                      reflectedLight.directDiffuse += sbLightArriving * ( sbNH8 * sbNH8 ) * 0.35 * sbCloseSpec;
                    }
                  }
                }
              }
              #undef RE_Direct
              #define RE_Direct sbRE_Direct_TreeLeaf`,
            );
          } else {
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <emissivemap_fragment>',
              `#include <emissivemap_fragment>
              if (uSbTreeTranslucency > 0.001) {
                vec3 sbV = normalize(cameraPosition - vSbLeafWorldPos);
                vec3 sbL = normalize(uSbTreeSunDir);
                vec3 sbN = normalize(vSbLeafWorldN);
                float sbSunUp = smoothstep(-0.04, 0.22, sbL.y);
                // Chlorophyll-preserving warm golden-emerald backlit transmission (NaN-safe integer powers!)
                float sbWrapSss = clamp(dot(sbV, normalize(-sbL + sbN * 0.42)), 0.0, 1.0);
                float sbVNegL = clamp(dot(sbV, -sbL), 0.0, 1.0);
                float sbWrap3 = sbWrapSss * sbWrapSss * sbWrapSss;
                float sbVn2 = sbVNegL * sbVNegL;
                float sbVn4 = sbVn2 * sbVn2;
                float sbSssPhase = sbWrap3 * 0.52 + (sbVn4 * sbVn4) * 0.42;
                vec3 sbChloroTint = mix(diffuseColor.rgb * vec3(1.14, 1.42, 0.52), vec3(1.0, 0.92, 0.58), 0.18);
                float sbWrap = max(dot(sbN, sbL) * 0.5 + 0.5, 0.0);
                totalEmissiveRadiance += sbChloroTint * uSbTreeSunColor * (sbSssPhase * 1.25 + sbWrap * 0.15) * uSbTreeTranslucency * sbSunUp;
                // Close-range waxy cuticle specular sunlight glint
                float sbLeafD = length(cameraPosition - vSbLeafWorldPos);
                float sbCloseSpec = 1.0 - smoothstep(10.0, 26.0, sbLeafD);
                if (sbCloseSpec > 0.005) {
                  vec3 sbH = normalize(sbL + sbV);
                  float sbNH = max(dot(sbN, sbH), 0.0);
                  float sbNH2 = sbNH * sbNH;
                  float sbNH8 = (sbNH2 * sbNH2) * (sbNH2 * sbNH2);
                  totalEmissiveRadiance += mix(uSbTreeSunColor, vec3(1.0, 0.98, 0.92), 0.28) * (sbNH8 * sbNH8) * 0.35 * sbCloseSpec * sbSunUp;
                }
              }`,
            );
          }

          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            reflectedLight.indirectSpecular *= uSbTreeSkySheen;`,
          );
        }
      },
    );
  };

  attachTreeLeafShader(leafMaterial, true);
  attachTreeLeafShader(leafDepthMaterial, false);

  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;

  let barkMesh: THREE.Mesh | THREE.InstancedMesh;
  let leavesMesh: THREE.Mesh | THREE.InstancedMesh;

  if (options.instances && options.instances.length > 0) {
    const count = options.instances.length;
    const bInst = new THREE.InstancedMesh(barkGeo, barkMaterial, count);
    const lInst = new THREE.InstancedMesh(leavesGeo, leafMaterial, count);
    const rand = mulberry32(seed + 409);
    const hueVar = Math.max(0, options.hueVariation ?? 0.05);
    const tmpCol = new THREE.Color('#ffffff');

    for (let i = 0; i < count; i++) {
      bInst.setMatrixAt(i, options.instances[i]);
      lInst.setMatrixAt(i, options.instances[i]);
      if (hueVar > 0) {
        tmpCol.set('#ffffff').offsetHSL((rand() * 2 - 1) * hueVar, 0, (rand() * 2 - 1) * 0.10);
        lInst.setColorAt(i, tmpCol);
      }
    }
    bInst.instanceMatrix.needsUpdate = true;
    lInst.instanceMatrix.needsUpdate = true;
    if (lInst.instanceColor) lInst.instanceColor.needsUpdate = true;
    bInst.computeBoundingBox();
    bInst.computeBoundingSphere();
    lInst.computeBoundingBox();
    lInst.computeBoundingSphere();
    barkMesh = bInst;
    leavesMesh = lInst;
  } else {
    barkMesh = new THREE.Mesh(barkGeo, barkMaterial);
    leavesMesh = new THREE.Mesh(leavesGeo, leafMaterial);
  }

  barkMesh.name = `${options.name ?? 'stageblock_branching_tree'}_trunks`;
  leavesMesh.name = `${options.name ?? 'stageblock_branching_tree'}_canopy`;
  barkMesh.castShadow = castShadow;
  barkMesh.receiveShadow = receiveShadow;
  leavesMesh.castShadow = castShadow;
  leavesMesh.receiveShadow = receiveShadow;
  leavesMesh.customDepthMaterial = leafDepthMaterial;

  const group = new THREE.Group();
  group.name = options.name ?? 'stageblock_branching_tree';
  group.add(barkMesh, leavesMesh);
  group.userData.stageblock = {
    role: 'foliage',
    excludeFromGtao: true,
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    group,
    barkMesh,
    leavesMesh,
    barkGeometry: barkGeo,
    leavesGeometry: leavesGeo,
    barkMaterial,
    leafMaterial,
    leafDepthMaterial,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + dt;
      leafUniforms.uSbTreeTime.value = simTime;
      const srcSun = options.sky?.sunDirection ?? options.sunDirection;
      if (srcSun && leafUniforms.uSbTreeSunDir.value !== srcSun) {
        leafUniforms.uSbTreeSunDir.value.copy(srcSun).normalize();
      }
    },
    setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      if (leafUniforms.uSbTreeSunDir.value === options.sky?.sunDirection || leafUniforms.uSbTreeSunDir.value === options.sunDirection) {
        leafUniforms.uSbTreeSunDir.value = new THREE.Vector3();
      }
      leafUniforms.uSbTreeSunDir.value.copy(dir).normalize();
      if (color !== undefined) {
        leafUniforms.uSbTreeSunColor.value.set(color);
      }
    },
    dispose() {
      barkGeo.dispose();
      leavesGeo.dispose();
      if (ownsBarkMat) barkMaterial.dispose();
      leafMaterial.dispose();
      leafDepthMaterial.dispose();
    },
  };
}

// ============================================================================
// EZ-Tree / glTF Botanical Shader Upgrader & Forest Instancer
// ============================================================================

export interface UpgradeTreeMaterialsOptions {
  /** Sun light direction (pointing toward sun) for backlit leaf transmission & cuticle glint. */
  sunDirection?: THREE.Vector3;
  /** Optional `PhysicalSkyHandle` (or compatible object) whose `sunDirection` is bound live. */
  sky?: { sunDirection: THREE.Vector3; sunLight?: { color: THREE.Color } };
  /** Sun light color for backlit leaf glow. */
  sunColor?: THREE.ColorRepresentation;
  /** Warm chlorophyll-preserving backlit leaf translucency (default 0.92). */
  translucency?: number;
  /** Subtle canopy wind flutter amplitude in meters (default 0.045). */
  windStrength?: number;
  /** Wind oscillation speed (default 1.35). */
  windSpeed?: number;
  /** Override alphaTest cutoff on leaf cutout materials (default preserves material or 0.42). */
  alphaTest?: number;
  /** Leaf roughness override (default 0.56). */
  leafRoughness?: number;
  /** Optional tint multiplier applied to leaf materials. */
  leafTint?: THREE.ColorRepresentation;
  /** Bark roughness override (default 0.94). */
  barkRoughness?: number;
  /** Bark normalScale multiplier (default 1.5). */
  barkNormalScale?: number;
  /** Enable castShadow on trunks and dappled cutout castShadow on leaves (default true). */
  castShadow?: boolean;
  /** Enable receiveShadow on trunks and leaves (default true). */
  receiveShadow?: boolean;
  /** Route backlit translucency & cuticle glint through shadow-attenuated `RE_Direct` (default `true`). */
  shadowMaskedTranslucency?: boolean;
  /** Multiplier for indirect sky specular sheen on tree leaves (`[0..1]`, default `0.22`). */
  skySheen?: number;
  /** Optional aerial mist hook (e.g. `(m) => sky.applyAerialMist(m)`). */
  applyAerialMist?: (mat: THREE.MeshStandardMaterial) => void;
}

export interface UpgradedTreeHandle {
  root: THREE.Object3D;
  leafMaterials: THREE.MeshStandardMaterial[];
  barkMaterials: THREE.MeshStandardMaterial[];
  depthMaterials: THREE.MeshDepthMaterial[];
  update(dt: number, elapsed?: number): void;
  setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation): void;
  dispose(): void;
}

export interface InstancedTreeFromModelOptions extends UpgradeTreeMaterialsOptions {
  /** World transform matrices for every tree placement (ground y = 0 at trunk root). */
  instances: THREE.Matrix4[];
  /** Per-tree natural leaf hue/lightness jitter (default 0.045). */
  hueVariation?: number;
  /** Deterministic RNG seed for per-instance canopy tint jitter (default 1337). */
  seed?: number;
  /** Group name for the instanced forest. */
  name?: string;
}

export interface InstancedTreeFromModelHandle extends UpgradedTreeHandle {
  group: THREE.Group;
  instancedMeshes: THREE.InstancedMesh[];
}

function isTreeLeafMesh(mesh: THREE.Mesh, mat: THREE.Material): boolean {
  const matName = (mat.name || '').toLowerCase();
  const meshName = (mesh.name || '').toLowerCase();
  if (
    matName.includes('leaf') ||
    matName.includes('leaves') ||
    matName.includes('foliage') ||
    matName.includes('needle') ||
    meshName.includes('leaf') ||
    meshName.includes('leaves') ||
    meshName.includes('foliage')
  ) {
    return true;
  }
  const std = mat as THREE.MeshStandardMaterial;
  return Boolean(std.map && (std.alphaTest > 0.01 || std.transparent));
}

function attachBotanicalLeafShader(
  mat: THREE.MeshStandardMaterial | THREE.MeshDepthMaterial,
  uniforms: {
    uSbTreeTime: { value: number };
    uSbTreeWindStr: { value: number };
    uSbTreeWindSpd: { value: number };
    uSbTreeSunDir: { value: THREE.Vector3 };
    uSbTreeSunColor: { value: THREE.Color };
    uSbTreeTranslucency: { value: number };
    uSbTreeSkySheen: { value: number };
  },
  invHeight: number,
  isColor: boolean,
  shadowMaskedTranslucency = true,
): void {
  const modeTag = shadowMaskedTranslucency ? 'sm' : 'em';
  appendShaderHook(mat, `sb_eztree_leaf_v32_${modeTag}_${isColor ? 'c' : 'd'}`, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.uniforms.uSbInvHeight = { value: invHeight };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSbTreeTime;
        uniform float uSbTreeWindStr;
        uniform float uSbTreeWindSpd;
        uniform float uSbInvHeight;
        varying float vSbLeafHeightT;
        ${isColor ? 'varying vec3 vSbLeafWorldPos;\nvarying vec3 vSbLeafWorldN;' : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float sbLeafHt = clamp(position.y * uSbInvHeight, 0.0, 1.0);
        vSbLeafHeightT = sbLeafHt;
        if (uSbTreeWindStr > 0.0001) {
          float sbInstPhase = 0.0;
          #ifdef USE_INSTANCING
            sbInstPhase = instanceMatrix[3].x * 0.41 + instanceMatrix[3].z * 0.63;
          #endif
          float sbFlut = sin(uSbTreeTime * uSbTreeWindSpd + sbInstPhase + position.x * 1.9 + position.z * 1.4) * 0.68
            + sin(uSbTreeTime * (uSbTreeWindSpd * 2.3) + position.y * 3.1 + sbInstPhase) * 0.32;
          float sbDisp = sbFlut * uSbTreeWindStr * (0.25 + 0.75 * sbLeafHt);
          transformed.x += sbDisp;
          transformed.z += sbDisp * 0.55;
          transformed.y += sbDisp * 0.20;
        }`,
      );

    if (isColor) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          vec4 sbLw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sbLw = instanceMatrix * sbLw;
          #endif
          sbLw = modelMatrix * sbLw;
          vSbLeafWorldPos = sbLw.xyz;
          vec3 sbLn = objectNormal;
          #ifdef USE_INSTANCING
            sbLn = mat3(instanceMatrix) * sbLn;
          #endif
          vSbLeafWorldN = normalize(mat3(modelMatrix) * sbLn);
        }`,
      );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uSbTreeSunDir;
          uniform vec3 uSbTreeSunColor;
          uniform float uSbTreeTranslucency;
          uniform float uSbTreeSkySheen;
          varying float vSbLeafHeightT;
          varying vec3 vSbLeafWorldPos;
          varying vec3 vSbLeafWorldN;`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          #if defined( DOUBLE_SIDED ) && !defined( FLAT_SHADED )
            normal = normalize( vNormal );
          #endif`,
        )
        .replace(
          '#include <alphatest_fragment>',
          `// Mip-sharpened alpha coverage keeps EZ-Tree crowns dense & lush at mid/far distance
          #ifdef USE_MAP
            float sbAlphaBoost = 1.0 + clamp(length(fwidth(vMapUv)) * 16.0, 0.0, 0.55);
            if (diffuseColor.a * sbAlphaBoost < alphaTest) discard;
          #else
            if (diffuseColor.a < alphaTest) discard;
          #endif`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          #ifdef USE_MAP
            float sbLeafDist = length(cameraPosition - vSbLeafWorldPos);
            float sbCloseLeaf = 1.0 - smoothstep(10.0, 26.0, sbLeafDist);
            float sbChloroWave = sin(vMapUv.x * 29.0 + sin(vMapUv.y * 23.0) * 1.4) * cos(vMapUv.y * 31.0 - vMapUv.x * 17.0);
            vec3 sbLeafTintVar = mix(vec3(0.93, 1.02, 0.95), vec3(1.09, 1.03, 0.87), 0.5 + 0.5 * sbChloroWave);
            diffuseColor.rgb *= mix(vec3(1.0), sbLeafTintVar, sbCloseLeaf * 0.65);
          #endif
          diffuseColor.rgb *= mix(0.70, 1.12, smoothstep(0.22, 0.94, vSbLeafHeightT));`,
        );

      if (shadowMaskedTranslucency) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_physical_pars_fragment>',
          `#include <lights_physical_pars_fragment>
          void sbRE_Direct_EzTreeLeaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
            RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
            if ( uSbTreeTranslucency > 0.001 ) {
              vec3 sbSunW = normalize( uSbTreeSunDir );
              vec3 sbSunV = normalize( ( viewMatrix * vec4( sbSunW, 0.0 ) ).xyz );
              float sbIsSun = smoothstep( 0.80, 0.96, dot( directLight.direction, sbSunV ) );
              if ( sbIsSun > 0.001 ) {
                float sbSunUp = smoothstep( -0.04, 0.22, sbSunW.y );
                vec3 sbLightArriving = directLight.color * ( 0.318309886 * sbIsSun * sbSunUp );
                float sbWrapSss = clamp( dot( geometryViewDir, normalize( -directLight.direction + geometryNormal * 0.42 ) ), 0.0, 1.0 );
                float sbVNegL = clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 );
                float sbWrap3 = sbWrapSss * sbWrapSss * sbWrapSss;
                float sbVn2 = sbVNegL * sbVNegL;
                float sbVn4 = sbVn2 * sbVn2;
                float sbSssPhase = sbWrap3 * 0.52 + ( sbVn4 * sbVn4 ) * 0.42;
                vec3 sbChloroTint = mix( material.diffuseColor * vec3( 1.14, 1.42, 0.52 ), vec3( 1.0, 0.92, 0.58 ), 0.18 );
                float sbWrap = max( dot( geometryNormal, directLight.direction ) * 0.5 + 0.5, 0.0 );
                reflectedLight.directDiffuse += sbChloroTint * sbLightArriving * ( sbSssPhase * 1.25 + sbWrap * 0.15 ) * uSbTreeTranslucency;
                float sbLeafD = length( cameraPosition - vSbLeafWorldPos );
                float sbCloseSpec = 1.0 - smoothstep( 10.0, 26.0, sbLeafD );
                if ( sbCloseSpec > 0.005 ) {
                  vec3 sbH = normalize( directLight.direction + geometryViewDir );
                  float sbNH = max( dot( geometryNormal, sbH ), 0.0 );
                  float sbNH2 = sbNH * sbNH;
                  float sbNH8 = ( sbNH2 * sbNH2 ) * ( sbNH2 * sbNH2 );
                  reflectedLight.directDiffuse += sbLightArriving * ( sbNH8 * sbNH8 ) * 0.35 * sbCloseSpec;
                }
              }
            }
          }
          #undef RE_Direct
          #define RE_Direct sbRE_Direct_EzTreeLeaf`,
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          if (uSbTreeTranslucency > 0.001) {
            vec3 sbV = normalize(cameraPosition - vSbLeafWorldPos);
            vec3 sbL = normalize(uSbTreeSunDir);
            vec3 sbN = normalize(vSbLeafWorldN);
            float sbSunUp = smoothstep(-0.04, 0.22, sbL.y);
            float sbWrapSss = clamp(dot(sbV, normalize(-sbL + sbN * 0.42)), 0.0, 1.0);
            float sbVNegL = clamp(dot(sbV, -sbL), 0.0, 1.0);
            float sbWrap3 = sbWrapSss * sbWrapSss * sbWrapSss;
            float sbVn2 = sbVNegL * sbVNegL;
            float sbVn4 = sbVn2 * sbVn2;
            float sbSssPhase = sbWrap3 * 0.52 + (sbVn4 * sbVn4) * 0.42;
            vec3 sbChloroTint = mix(diffuseColor.rgb * vec3(1.14, 1.42, 0.52), vec3(1.0, 0.92, 0.58), 0.18);
            float sbWrap = max(dot(sbN, sbL) * 0.5 + 0.5, 0.0);
            totalEmissiveRadiance += sbChloroTint * uSbTreeSunColor * (sbSssPhase * 1.25 + sbWrap * 0.15) * uSbTreeTranslucency * sbSunUp;
            float sbLeafD = length(cameraPosition - vSbLeafWorldPos);
            float sbCloseSpec = 1.0 - smoothstep(10.0, 26.0, sbLeafD);
            if (sbCloseSpec > 0.005) {
              vec3 sbH = normalize(sbL + sbV);
              float sbNH = max(dot(sbN, sbH), 0.0);
              float sbNH2 = sbNH * sbNH;
              float sbNH8 = (sbNH2 * sbNH2) * (sbNH2 * sbNH2);
              totalEmissiveRadiance += mix(uSbTreeSunColor, vec3(1.0, 0.98, 0.92), 0.28) * (sbNH8 * sbNH8) * 0.35 * sbCloseSpec * sbSunUp;
            }
          }`,
        );
      }

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectSpecular *= uSbTreeSkySheen;`,
      );
    }
  });
}

/**
 * Upgrades any loaded EZ-Tree (`stageblock fetch --source eztree`) or glTF tree model
 * with Grassworks-Meadow backlit leaf transmission, mip-sharpened alpha coverage,
 * waxy cuticle sunlight glint, subtle GPU wind flutter, and dappled cutout shadows.
 */
export function upgradeTreeMaterials(
  root: THREE.Object3D,
  options: UpgradeTreeMaterialsOptions = {},
): UpgradedTreeHandle {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const treeHeight = Math.max(0.5, box.isEmpty() ? 8.0 : box.max.y - box.min.y);
  const invHeight = 1 / treeHeight;

  const shadowMasked = options.shadowMaskedTranslucency !== false;
  const uniforms = {
    uSbTreeTime: { value: 0 },
    uSbTreeWindStr: { value: Math.max(0, options.windStrength ?? 0.045) },
    uSbTreeWindSpd: { value: Math.max(0.1, options.windSpeed ?? 1.35) },
    uSbTreeSunDir: {
      value: options.sky?.sunDirection ?? options.sunDirection ?? DEFAULT_SKY_SUN_DIR.clone(),
    },
    uSbTreeSunColor: {
      value:
        options.sunColor !== undefined
          ? new THREE.Color(options.sunColor)
          : options.sky?.sunLight?.color
            ? options.sky.sunLight.color.clone()
            : new THREE.Color('#ffbe70'),
    },
    uSbTreeTranslucency: { value: Math.max(0, options.translucency ?? 0.92) },
    uSbTreeSkySheen: { value: THREE.MathUtils.clamp(options.skySheen ?? 0.22, 0, 1) },
  };

  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const leafMaterials: THREE.MeshStandardMaterial[] = [];
  const barkMaterials: THREE.MeshStandardMaterial[] = [];
  const depthMaterials: THREE.MeshDepthMaterial[] = [];
  const processedMats = new Map<THREE.Material, THREE.MeshDepthMaterial | null>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const rawMat of mats) {
      if (!rawMat || !(rawMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue;
      const mat = rawMat as THREE.MeshStandardMaterial;
      const leaf = isTreeLeafMesh(mesh, mat);

      if (!processedMats.has(mat)) {
        if (leaf) {
          mat.side = THREE.DoubleSide;
          mat.transparent = false;
          mat.alphaTest = THREE.MathUtils.clamp(options.alphaTest ?? (mat.alphaTest > 0.05 ? mat.alphaTest : 0.42), 0.1, 0.85);
          mat.roughness = THREE.MathUtils.clamp(options.leafRoughness ?? 0.56, 0.15, 0.95);
          mat.metalness = 0.0;
          if (options.leafTint !== undefined) {
            mat.color.multiply(new THREE.Color(options.leafTint));
          }
          if (mat.map) {
            mat.map.anisotropy = Math.max(mat.map.anisotropy || 1, 4);
          }
          attachBotanicalLeafShader(mat, uniforms, invHeight, true, shadowMasked);
          options.applyAerialMist?.(mat);
          leafMaterials.push(mat);

          const depthMat = new THREE.MeshDepthMaterial({
            depthPacking: THREE.RGBADepthPacking,
            map: mat.map ?? null,
            alphaTest: mat.alphaTest,
            side: THREE.DoubleSide,
          });
          attachBotanicalLeafShader(depthMat, uniforms, invHeight, false, shadowMasked);
          depthMaterials.push(depthMat);
          processedMats.set(mat, depthMat);
        } else {
          mat.roughness = THREE.MathUtils.clamp(options.barkRoughness ?? 0.94, 0.35, 1.0);
          mat.metalness = 0.0;
          if (mat.normalMap && options.barkNormalScale !== undefined) {
            mat.normalScale.setScalar(options.barkNormalScale);
          } else if (mat.normalMap) {
            mat.normalScale.set(1.5, 1.5);
          }
          options.applyAerialMist?.(mat);
          mat.needsUpdate = true;
          barkMaterials.push(mat);
          processedMats.set(mat, null);
        }
      }

      const depthMat = processedMats.get(mat);
      if (leaf && depthMat) {
        mesh.customDepthMaterial = depthMat;
      }
    }
  });

  root.userData.stageblock = {
    ...(root.userData.stageblock ?? {}),
    role: 'foliage',
    excludeFromGtao: true,
    allowOverlap: true,
  };

  let simTime = 0;
  return {
    root,
    leafMaterials,
    barkMaterials,
    depthMaterials,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + dt;
      uniforms.uSbTreeTime.value = simTime;
      const srcSun = options.sky?.sunDirection ?? options.sunDirection;
      if (srcSun && uniforms.uSbTreeSunDir.value !== srcSun) {
        uniforms.uSbTreeSunDir.value.copy(srcSun).normalize();
      }
    },
    setSunDirection(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      if (uniforms.uSbTreeSunDir.value === options.sky?.sunDirection || uniforms.uSbTreeSunDir.value === options.sunDirection) {
        uniforms.uSbTreeSunDir.value = new THREE.Vector3();
      }
      uniforms.uSbTreeSunDir.value.copy(dir).normalize();
      if (color !== undefined) {
        uniforms.uSbTreeSunColor.value.set(color);
      }
    },
    dispose() {
      for (const dm of depthMaterials) dm.dispose();
    },
  };
}

function dequantizeGeometryForTransform(geo: THREE.BufferGeometry): void {
  const attrNames = ['position', 'normal', 'uv', 'uv1'] as const;
  for (const name of attrNames) {
    const attr = geo.getAttribute(name);
    if (!attr) continue;
    const needsFloat =
      attr.normalized ||
      !(attr.array instanceof Float32Array) ||
      (attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
    if (!needsFloat) continue;
    const itemSize = attr.itemSize;
    const out = new Float32Array(attr.count * itemSize);
    for (let i = 0; i < attr.count; i++) {
      out[i * itemSize] = attr.getX(i);
      if (itemSize > 1) out[i * itemSize + 1] = attr.getY(i);
      if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
      if (itemSize > 3) out[i * itemSize + 3] = attr.getW(i);
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, itemSize, false));
  }
}

/**
 * Turns a single loaded EZ-Tree (`stageblock fetch --source eztree`) glTF model into an
 * ultra-efficient GPU-instanced forest (typically 2 draw calls total: 1 InstancedMesh for all
 * trunks/branches + 1 InstancedMesh for all sunlit backlit canopies with dappled cutout shadows
 * and per-tree natural hue variation).
 */
export function createInstancedTreeFromModel(
  templateRoot: THREE.Object3D,
  options: InstancedTreeFromModelOptions,
): InstancedTreeFromModelHandle {
  templateRoot.updateMatrixWorld(true);
  const group = new THREE.Group();
  group.name = options.name ?? 'stageblock_eztree_forest';

  const count = Math.max(1, options.instances.length);
  const hueVar = Math.max(0, options.hueVariation ?? 0.045);
  const rand = mulberry32(options.seed ?? 1337);

  const instancedMeshes: THREE.InstancedMesh[] = [];
  const clonedGeos: THREE.BufferGeometry[] = [];
  const clonedMats: THREE.Material[] = [];

  const invRoot = templateRoot.matrixWorld.clone().invert();
  const relMat = new THREE.Matrix4();
  const tmpInstMat = new THREE.Matrix4();
  const tmpCol = new THREE.Color('#ffffff');

  templateRoot.traverse((obj) => {
    const srcMesh = obj as THREE.Mesh;
    if (!srcMesh.isMesh || !srcMesh.geometry) return;
    const rawMat = Array.isArray(srcMesh.material) ? srcMesh.material[0] : srcMesh.material;
    if (!rawMat) return;

    // Dequantize KHR_mesh_quantization / Meshopt Int16/Uint16 attributes to Float32 BEFORE baking relMat!
    relMat.multiplyMatrices(invRoot, srcMesh.matrixWorld);
    const geo = srcMesh.geometry.clone();
    dequantizeGeometryForTransform(geo);
    geo.applyMatrix4(relMat);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    clonedGeos.push(geo);

    const mat = rawMat.clone();
    clonedMats.push(mat);

    const isLeaf = isTreeLeafMesh(srcMesh, mat);
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.name = srcMesh.name ? `${srcMesh.name}_instanced` : isLeaf ? 'eztree_leaves_instanced' : 'eztree_branches_instanced';

    for (let i = 0; i < count; i++) {
      tmpInstMat.copy(options.instances[i]);
      inst.setMatrixAt(i, tmpInstMat);
      if (isLeaf && hueVar > 0) {
        tmpCol.set('#ffffff').offsetHSL((rand() * 2 - 1) * hueVar, 0, (rand() * 2 - 1) * 0.10);
        inst.setColorAt(i, tmpCol);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    instancedMeshes.push(inst);
    group.add(inst);
  });

  const upgraded = upgradeTreeMaterials(group, options);

  return {
    ...upgraded,
    group,
    instancedMeshes,
    dispose() {
      upgraded.dispose();
      for (const g of clonedGeos) g.dispose();
      for (const m of clonedMats) m.dispose();
    },
  };
}
