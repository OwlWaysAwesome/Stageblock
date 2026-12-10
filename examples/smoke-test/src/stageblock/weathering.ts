import * as THREE from 'three';

export interface TriplanarOptions {
  /** World-space texture tiling scale in repeats per meter (e.g. 0.5 = 2m per tile). */
  scale: number;
  /** Blend sharpness exponent across X/Y/Z projections (default 4.0). */
  sharpness?: number;
}

export interface HeightBandOptions {
  /** World-Y baseline in meters (e.g. water level or ground plane). */
  level: number;
  /** Height of the weathered band above `level` in meters. */
  height: number;
  /** Tint color blended into the band. */
  tint: THREE.ColorRepresentation;
  /** Target roughness inside the band (e.g. 0.14 for wet capillary stone). */
  roughness: number;
  /** Softness of top transition in meters (default 0.35 * height). */
  falloff?: number;
  /** Albedo darkening multiplier inside the band (default 0.58; set 1.0 for pure tint). */
  darken?: number;
  /** Blend weight of `tint` over darkened albedo (default 0.4). */
  tintStrength?: number;
}

export interface SlopeBlendOptions {
  /** Color blended onto upward-facing surfaces (e.g. moss, dust, snow). */
  topColor: THREE.ColorRepresentation;
  /** Target roughness on upward-facing surfaces. */
  topRoughness: number;
  /** World normal Y threshold in [0, 1] (e.g. 0.65). */
  threshold: number;
  /** Transition sharpness (default 8.0). */
  sharpness?: number;
}

export interface MacroVariationOptions {
  /** World-space FBM frequency in cycles per meter (e.g. 0.14). */
  scale: number;
  /** Albedo modulation amplitude in [0, 1] (e.g. 0.18). */
  strength: number;
  /** Roughness modulation amplitude (default strength * 0.45). */
  roughnessJitter?: number;
}

export interface SpecularAAOptions {
  /** Strength multiplier for UV-derivative + grazing + distance normal filtering & roughness variance boost (default 1.0). */
  strength?: number;
  /** Minimum roughness floor inside wet/heightBand regions to suppress specular needle fireflies (default 0.14). */
  wetRoughnessFloor?: number;
}

export interface FarWeatheringOptions {
  /** Primary large-scale patina frequency in cycles per meter (default `0.09`, ~11 m period paired with a ~4 m harmonic). */
  scale?: number;
  /** Dual-scale albedo & roughness mottling strength in `[0, 1]` (default `0.24`). */
  strength?: number;
  /** Warm aged mineral/patina tint for high-octave regions (default `#c9b497`). */
  warmTint?: THREE.ColorRepresentation;
  /** Cool shaded mineral tint for low-octave regions (default `#8e9aa8`). */
  coolTint?: THREE.ColorRepresentation;
  /** Distant normal-map persistence floor at `100–175 m` so far architecture retains micro-contrast (default `0.30`). */
  normalFloor?: number;
}

export interface CavityAoOptions {
  /** Analytical darkening strength on downward-facing overhangs/cornices/eaves/soffits (`[0, 1]`, default `0.42`). */
  undersideStrength?: number;
}

export interface SurfaceWeatheringOptions {
  triplanar?: TriplanarOptions;
  heightBand?: HeightBandOptions;
  slopeBlend?: SlopeBlendOptions;
  macroVariation?: MacroVariationOptions;
  /** Long-range dual-scale (`3–18 m`) patina mottling & distant normal persistence floor (`100–175 m`). */
  farWeathering?: FarWeatheringOptions;
  /** Analytical overhang/cornice/soffit darkening that remains crisp beyond GTAO range. */
  cavityAo?: CavityAoOptions;
  /** Normal-map specular anti-aliasing (defaults to `true` whenever `material.normalMap` or `heightBand` is present). */
  specularAA?: boolean | SpecularAAOptions;
  /** UV channel index for `material.aoMap` (default `0` so procedural geometries without `uv1` sample ARM AO from `uv0`). */
  aoChannel?: 0 | 1;
}

const WEATHERING_GLSL_NOISE = /* glsl */ `
float scHash31( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.yzx + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}

float scNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = scHash31( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = scHash31( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = scHash31( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = scHash31( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = scHash31( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = scHash31( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = scHash31( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = scHash31( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  float nxy0 = mix( nx00, nx10, f.y );
  float nxy1 = mix( nx01, nx11, f.y );
  return mix( nxy0, nxy1, f.z );
}

float scFbm3( vec3 p ) {
  float value = 0.0;
  float amp = 0.5;
  value += amp * scNoise3( p ); p = p * 2.03 + vec3( 17.1, 31.7, 11.3 ); amp *= 0.5;
  value += amp * scNoise3( p ); p = p * 2.01 + vec3( 7.3, 19.4, 23.9 ); amp *= 0.5;
  value += amp * scNoise3( p );
  return value / 0.875;
}
`;

const WEATHERING_GLSL_TRIPLANAR = /* glsl */ `
vec3 scTriplanarWeights( vec3 worldN, float sharpness ) {
  vec3 w = abs( normalize( worldN ) );
  w = pow( max( w, vec3( 0.0001 ) ), vec3( sharpness ) );
  return w / max( w.x + w.y + w.z, 0.0001 );
}

vec4 scSampleTriplanar( sampler2D tex, vec3 worldPos, vec3 w, float scale ) {
  vec2 uvX = worldPos.zy * scale;
  vec2 uvY = worldPos.xz * scale;
  vec2 uvZ = worldPos.xy * scale;
  return texture2D( tex, uvX ) * w.x + texture2D( tex, uvY ) * w.y + texture2D( tex, uvZ ) * w.z;
}
`;

function ensureRepeatWrapping(tex: THREE.Texture | null | undefined): void {
  if (!tex) return;
  if (tex.wrapS !== THREE.RepeatWrapping || tex.wrapT !== THREE.RepeatWrapping) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (tex.image) {
      tex.needsUpdate = true;
    }
  }
}

/**
 * Ensures `material.aoMap` samples from a valid UV channel (`0` when `geometry` has no `uv1`
 * attribute or when no geometry is provided). Safe no-op if the material has no `aoMap`.
 */
export function ensureAoMapChannel(
  material: THREE.Material,
  geometry?: THREE.BufferGeometry,
  channel?: 0 | 1,
): void {
  const mat = material as THREE.MeshStandardMaterial;
  const aoMap = mat.aoMap;
  if (!aoMap) return;

  if (channel !== undefined) {
    if (aoMap.channel !== channel) {
      aoMap.channel = channel;
    }
    return;
  }

  if (geometry) {
    const hasUv1 = Boolean(geometry.getAttribute('uv1'));
    if (!hasUv1 && aoMap.channel !== 0) {
      aoMap.channel = 0;
    }
    return;
  }

  if (aoMap.channel !== 0) {
    aoMap.channel = 0;
  }
}

/**
 * Strictly general PBR `onBeforeCompile` weathering modifier for Three.js 0.174.0
 * `MeshStandardMaterial` and `MeshPhysicalMaterial` with a deterministic
 * `customProgramCacheKey`. Supports combinable world-space triplanar sampling,
 * height-band wetness/snow/splash, slope blending, 3D FBM macro breakup,
 * and normal-map specular anti-aliasing.
 */
export function applySurfaceWeathering<
  T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
>(material: T, opts: SurfaceWeatheringOptions): T {
  // Always ensure ARM aoMap samples uv0 by default so procedural geometries without uv1 receive AO
  if (material.aoMap) {
    ensureAoMapChannel(material, undefined, opts.aoChannel ?? 0);
  }

  const hasTriplanar = Boolean(opts.triplanar);
  const hasHeightBand = Boolean(opts.heightBand);
  const hasSlopeBlend = Boolean(opts.slopeBlend);
  const hasMacro = Boolean(opts.macroVariation);
  const hasFarWeathering = Boolean(opts.farWeathering);
  const hasCavityAo = Boolean(opts.cavityAo);
  const hasSpecularAA =
    opts.specularAA !== undefined
      ? opts.specularAA !== false
      : Boolean(material.normalMap || opts.heightBand);

  if (
    !hasTriplanar &&
    !hasHeightBand &&
    !hasSlopeBlend &&
    !hasMacro &&
    !hasFarWeathering &&
    !hasCavityAo &&
    !hasSpecularAA
  ) {
    return material;
  }

  if (hasTriplanar) {
    ensureRepeatWrapping(material.map);
    ensureRepeatWrapping(material.normalMap);
    ensureRepeatWrapping(material.roughnessMap);
    ensureRepeatWrapping(material.aoMap);
    ensureRepeatWrapping(material.metalnessMap);
  }

  const keyParts = ['sb_weather_v3'];
  if (hasTriplanar) keyParts.push('tri');
  if (hasHeightBand) keyParts.push('hband');
  if (hasSlopeBlend) keyParts.push('slope');
  if (hasMacro) keyParts.push('macro');
  if (hasFarWeathering) keyParts.push('far');
  if (hasCavityAo) keyParts.push('cav');
  if (hasSpecularAA) keyParts.push('saa');
  const cacheKey = keyParts.join('_');

  const uniforms: Record<string, THREE.IUniform<unknown>> = {};

  if (opts.triplanar) {
    uniforms.uScTriScale = { value: Math.max(opts.triplanar.scale, 1e-4) };
    uniforms.uScTriSharpness = { value: Math.max(opts.triplanar.sharpness ?? 4.0, 0.5) };
  }

  if (opts.heightBand) {
    const bandHeight = Math.max(opts.heightBand.height, 0.01);
    uniforms.uScBandLevel = { value: opts.heightBand.level };
    uniforms.uScBandHeight = { value: bandHeight };
    uniforms.uScBandFalloff = {
      value: Math.max(opts.heightBand.falloff ?? bandHeight * 0.35, 0.005),
    };
    uniforms.uScBandTint = { value: new THREE.Color(opts.heightBand.tint) };
    uniforms.uScBandRoughness = {
      value: THREE.MathUtils.clamp(opts.heightBand.roughness, 0.04, 1.0),
    };
    uniforms.uScBandDarken = {
      value: THREE.MathUtils.clamp(opts.heightBand.darken ?? 0.58, 0.05, 2.0),
    };
    uniforms.uScBandTintStrength = {
      value: THREE.MathUtils.clamp(opts.heightBand.tintStrength ?? 0.4, 0.0, 1.0),
    };
  }

  if (opts.slopeBlend) {
    uniforms.uScSlopeColor = { value: new THREE.Color(opts.slopeBlend.topColor) };
    uniforms.uScSlopeRoughness = {
      value: THREE.MathUtils.clamp(opts.slopeBlend.topRoughness, 0.04, 1.0),
    };
    uniforms.uScSlopeThreshold = {
      value: THREE.MathUtils.clamp(opts.slopeBlend.threshold, 0.0, 0.999),
    };
    uniforms.uScSlopeSharpness = {
      value: Math.max(opts.slopeBlend.sharpness ?? 8.0, 0.5),
    };
  }

  if (opts.macroVariation) {
    const strength = THREE.MathUtils.clamp(opts.macroVariation.strength, 0.0, 1.0);
    uniforms.uScMacroScale = { value: Math.max(opts.macroVariation.scale, 1e-4) };
    uniforms.uScMacroStrength = { value: strength };
    uniforms.uScMacroRoughJitter = {
      value: THREE.MathUtils.clamp(opts.macroVariation.roughnessJitter ?? strength * 0.45, 0.0, 0.6),
    };
  }

  if (opts.farWeathering) {
    uniforms.uScFarScale = { value: Math.max(opts.farWeathering.scale ?? 0.09, 1e-4) };
    uniforms.uScFarStrength = {
      value: THREE.MathUtils.clamp(opts.farWeathering.strength ?? 0.24, 0.0, 1.0),
    };
    uniforms.uScFarWarmTint = { value: new THREE.Color(opts.farWeathering.warmTint ?? '#c9b497') };
    uniforms.uScFarCoolTint = { value: new THREE.Color(opts.farWeathering.coolTint ?? '#8e9aa8') };
  }

  if (opts.cavityAo) {
    uniforms.uScCavityUnderside = {
      value: THREE.MathUtils.clamp(opts.cavityAo.undersideStrength ?? 0.42, 0.0, 1.0),
    };
  }

  if (hasSpecularAA) {
    const saaOpts = typeof opts.specularAA === 'object' ? opts.specularAA : undefined;
    uniforms.uScSpecAaStrength = {
      value: THREE.MathUtils.clamp(saaOpts?.strength ?? 1.0, 0.0, 3.0),
    };
    uniforms.uScWetRoughFloor = {
      value: THREE.MathUtils.clamp(saaOpts?.wetRoughnessFloor ?? 0.14, 0.04, 0.85),
    };
    uniforms.uScNormalFloor = {
      value: THREE.MathUtils.clamp(
        opts.farWeathering ? (opts.farWeathering.normalFloor ?? 0.30) : 0.22,
        0.12,
        0.95,
      ),
    };
  }

  const prevOnBeforeCompile = material.onBeforeCompile;
  const hasCustomPrevKey =
    material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  const prevCacheKey = hasCustomPrevKey ? material.customProgramCacheKey.bind(material) : null;

  material.customProgramCacheKey = () => {
    const base = prevCacheKey ? prevCacheKey() : '';
    return base ? `${base}|${cacheKey}` : cacheKey;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    for (const [name, uniform] of Object.entries(uniforms)) {
      shader.uniforms[name] = uniform;
    }

    // --- Vertex Shader ---
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vScWorldPos;
varying vec3 vScWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
{
  vec4 scWp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    scWp = batchingMatrix * scWp;
  #endif
  #ifdef USE_INSTANCING
    scWp = instanceMatrix * scWp;
  #endif
  scWp = modelMatrix * scWp;
  vScWorldPos = scWp.xyz;

  vec3 scOn = objectNormal;
  #ifdef USE_BATCHING
    mat3 scBm = mat3( batchingMatrix );
    scOn /= max( vec3( dot( scBm[ 0 ], scBm[ 0 ] ), dot( scBm[ 1 ], scBm[ 1 ] ), dot( scBm[ 2 ], scBm[ 2 ] ) ), vec3( 1e-6 ) );
    scOn = scBm * scOn;
  #endif
  #ifdef USE_INSTANCING
    mat3 scIm = mat3( instanceMatrix );
    scOn /= max( vec3( dot( scIm[ 0 ], scIm[ 0 ] ), dot( scIm[ 1 ], scIm[ 1 ] ), dot( scIm[ 2 ], scIm[ 2 ] ) ), vec3( 1e-6 ) );
    scOn = scIm * scOn;
  #endif
  mat3 scMm = mat3( modelMatrix );
  vec3 scWn = scMm * ( scOn / max( vec3( dot( scMm[ 0 ], scMm[ 0 ] ), dot( scMm[ 1 ], scMm[ 1 ] ), dot( scMm[ 2 ], scMm[ 2 ] ) ), vec3( 1e-6 ) ) );
  vScWorldNormal = normalize( scWn );
}`,
      );

    // --- Fragment Shader Header ---
    const fragDecls: string[] = [
      '#include <common>',
      'varying vec3 vScWorldPos;',
      'varying vec3 vScWorldNormal;',
    ];

    if (hasTriplanar) {
      fragDecls.push('uniform float uScTriScale;', 'uniform float uScTriSharpness;');
    }
    if (hasHeightBand) {
      fragDecls.push(
        'uniform float uScBandLevel;',
        'uniform float uScBandHeight;',
        'uniform float uScBandFalloff;',
        'uniform vec3 uScBandTint;',
        'uniform float uScBandRoughness;',
        'uniform float uScBandDarken;',
        'uniform float uScBandTintStrength;',
      );
    }
    if (hasSlopeBlend) {
      fragDecls.push(
        'uniform vec3 uScSlopeColor;',
        'uniform float uScSlopeRoughness;',
        'uniform float uScSlopeThreshold;',
        'uniform float uScSlopeSharpness;',
      );
    }
    if (hasMacro) {
      fragDecls.push(
        'uniform float uScMacroScale;',
        'uniform float uScMacroStrength;',
        'uniform float uScMacroRoughJitter;',
      );
    }
    if (hasFarWeathering) {
      fragDecls.push(
        'uniform float uScFarScale;',
        'uniform float uScFarStrength;',
        'uniform vec3 uScFarWarmTint;',
        'uniform vec3 uScFarCoolTint;',
      );
    }
    if (hasCavityAo) {
      fragDecls.push('uniform float uScCavityUnderside;');
    }
    if (hasSpecularAA) {
      fragDecls.push(
        'uniform float uScSpecAaStrength;',
        'uniform float uScWetRoughFloor;',
        'uniform float uScNormalFloor;',
      );
    }

    if (hasHeightBand || hasSlopeBlend || hasMacro || hasFarWeathering) {
      fragDecls.push(WEATHERING_GLSL_NOISE);
    }
    if (hasTriplanar) {
      fragDecls.push(WEATHERING_GLSL_TRIPLANAR);
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      fragDecls.join('\n'),
    );

    const cavityAoGlsl = hasCavityAo
      ? /* glsl */ `
{
  float scCavUnder = smoothstep( 0.05, -0.75, normalize( vScWorldNormal ).y );
  float scCavFactor = clamp( 1.0 - scCavUnder * uScCavityUnderside, 0.22, 1.0 );
  reflectedLight.indirectDiffuse *= scCavFactor;
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    reflectedLight.indirectSpecular *= mix( 1.0, scCavFactor, 0.65 );
  #endif
}`
      : '';

    // --- Fragment Triplanar Texture Sampling ---
    if (hasTriplanar) {
      const triObjectSpaceSaa = hasSpecularAA
        ? /* glsl */ `
  {
    float scNormalPerturb = length( normal - nonPerturbedNormal );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    normal = normalize( mix( nonPerturbedNormal, normal, scNormalAtten ) );
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }`
        : '';
      const triTangentSpaceSaa = hasSpecularAA
        ? /* glsl */ `
    float scNormalPerturb = length( scNx.xy ) * scTriW.x + length( scNy.xy ) * scTriW.y + length( scNz.xy ) * scTriW.z;
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    scNx.xy *= scNormalAtten;
    scNy.xy *= scNormalAtten;
    scNz.xy *= scNormalAtten;
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );`
        : '';
      const triBumpSaa = hasSpecularAA
        ? /* glsl */ `
  {
    float scNormalPerturb = length( normal - nonPerturbedNormal );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    normal = normalize( mix( nonPerturbedNormal, normal, scNormalAtten ) );
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }`
        : '';

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `vec3 scTriW = scTriplanarWeights( vScWorldNormal, uScTriSharpness );
#ifdef USE_MAP
  vec4 sampledDiffuseColor = scSampleTriplanar( map, vScWorldPos, scTriW, uScTriScale );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  diffuseColor *= sampledDiffuseColor;
#endif`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = scSampleTriplanar( roughnessMap, vScWorldPos, scTriW, uScTriScale );
  roughnessFactor *= texelRoughness.g;
#endif`,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          /* glsl */ `float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  vec4 texelMetalness = scSampleTriplanar( metalnessMap, vScWorldPos, scTriW, uScTriScale );
  metalnessFactor *= texelMetalness.b;
#endif`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = scSampleTriplanar( normalMap, vScWorldPos, scTriW, uScTriScale ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );${triObjectSpaceSaa}
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  {
    vec3 scWorldNBase = normalize( vScWorldNormal );
    vec2 scUvX = vScWorldPos.zy * uScTriScale;
    vec2 scUvY = vScWorldPos.xz * uScTriScale;
    vec2 scUvZ = vScWorldPos.xy * uScTriScale;
    vec3 scNx = texture2D( normalMap, scUvX ).xyz * 2.0 - 1.0;
    vec3 scNy = texture2D( normalMap, scUvY ).xyz * 2.0 - 1.0;
    vec3 scNz = texture2D( normalMap, scUvZ ).xyz * 2.0 - 1.0;
    scNx.xy *= normalScale;
    scNy.xy *= normalScale;
    scNz.xy *= normalScale;${triTangentSpaceSaa}
    vec3 scWorldNx = vec3( scWorldNBase.x, scWorldNBase.y + scNx.y, scWorldNBase.z + scNx.x );
    vec3 scWorldNy = vec3( scWorldNBase.x + scNy.x, scWorldNBase.y, scWorldNBase.z + scNy.y );
    vec3 scWorldNz = vec3( scWorldNBase.x + scNz.x, scWorldNBase.y + scNz.y, scWorldNBase.z );
    vec3 scTriWorldN = normalize( scWorldNx * scTriW.x + scWorldNy * scTriW.y + scWorldNz * scTriW.z );
    normal = normalize( ( viewMatrix * vec4( scTriWorldN, 0.0 ) ).xyz );
    #ifdef DOUBLE_SIDED
      normal *= faceDirection;
    #endif
  }
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );${triBumpSaa}
#endif`,
        )
        .replace(
          '#include <aomap_fragment>',
          /* glsl */ `#ifdef USE_AOMAP
  float ambientOcclusion = ( scSampleTriplanar( aoMap, vScWorldPos, scTriW, uScTriScale ).r - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
#endif${cavityAoGlsl}`,
        );
    } else if (hasSpecularAA) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );
  {
    float scNormalPerturb = length( normal - nonPerturbedNormal );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    normal = normalize( mix( nonPerturbedNormal, normal, scNormalAtten ) );
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  mapN.xy *= normalScale;
  {
    float scNormalPerturb = length( mapN.xy );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    mapN.xy *= scNormalAtten;
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }
  normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
  {
    float scNormalPerturb = length( normal - nonPerturbedNormal );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    normal = normalize( mix( nonPerturbedNormal, normal, scNormalAtten ) );
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }
#endif`,
      );
    }

    if (!hasTriplanar && hasCavityAo) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>${cavityAoGlsl}`,
      );
    }

    // --- Fragment Albedo & Roughness Weathering ---
    const colorInject: string[] = ['#include <color_fragment>'];
    const roughInject: string[] = [];

    if (hasSlopeBlend) {
      colorInject.push('vec3 scWeatherWorldN = normalize( vScWorldNormal );');
    }

    if (hasMacro) {
      colorInject.push(/* glsl */ `
float scMacroVal = scFbm3( vScWorldPos * uScMacroScale );
float scMacroDelta = ( scMacroVal - 0.5 ) * 2.0;
diffuseColor.rgb *= clamp( 1.0 + scMacroDelta * uScMacroStrength, 0.25, 1.75 );`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor + scMacroDelta * uScMacroRoughJitter, 0.04, 1.0 );`);
    }

    if (hasFarWeathering) {
      colorInject.push(/* glsl */ `
float scFarCamDist = length( cameraPosition - vScWorldPos );
float scFarDistWeight = mix( 0.35, 1.0, smoothstep( 12.0, 68.0, scFarCamDist ) );
float scFarOctA = scFbm3( vScWorldPos * uScFarScale );
float scFarOctB = scFbm3( vScWorldPos * ( uScFarScale * 2.75 ) + vec3( 31.4, 17.2, 43.9 ) );
float scFarBlend = clamp( scFarOctA * 0.62 + scFarOctB * 0.38, 0.0, 1.0 );
vec3 scFarPatina = mix( uScFarCoolTint, uScFarWarmTint, scFarBlend );
float scFarLumaMod = clamp( 1.0 + ( scFarBlend - 0.5 ) * 1.15 * uScFarStrength * scFarDistWeight, 0.55, 1.45 );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( scFarPatina / max( dot( scFarPatina, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.15 ) ), uScFarStrength * 0.55 * scFarDistWeight ) * scFarLumaMod;`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor + ( 0.5 - scFarBlend ) * uScFarStrength * 0.42 * scFarDistWeight, 0.06, 1.0 );`);
    }

    if (hasSlopeBlend) {
      colorInject.push(/* glsl */ `
float scSlopeNoise = ( scFbm3( vScWorldPos * 0.65 ) - 0.5 ) * 0.08;
float scSlopeHalfW = 0.5 / max( uScSlopeSharpness, 0.5 );
float scSlopeMask = smoothstep(
  uScSlopeThreshold - scSlopeHalfW,
  uScSlopeThreshold + scSlopeHalfW,
  scWeatherWorldN.y + scSlopeNoise
);
diffuseColor.rgb = mix( diffuseColor.rgb, uScSlopeColor, scSlopeMask );`);
      roughInject.push(/* glsl */ `
roughnessFactor = mix( roughnessFactor, uScSlopeRoughness, scSlopeMask );`);
    }

    if (hasHeightBand) {
      colorInject.push(/* glsl */ `
float scBandNoise = ( scFbm3( vScWorldPos * 1.35 ) - 0.5 ) * min( uScBandFalloff * 0.65, 0.16 );
float scBandRelY = ( vScWorldPos.y + scBandNoise ) - uScBandLevel;
float scBandMask = 1.0 - smoothstep(
  uScBandHeight - uScBandFalloff,
  uScBandHeight + uScBandFalloff * 0.25,
  scBandRelY
);
scBandMask = clamp( scBandMask, 0.0, 1.0 );
vec3 scBandAlbedo = mix( diffuseColor.rgb * uScBandDarken, uScBandTint, uScBandTintStrength );
diffuseColor.rgb = mix( diffuseColor.rgb, scBandAlbedo, scBandMask );`);
      roughInject.push(/* glsl */ `
roughnessFactor = mix( roughnessFactor, uScBandRoughness, scBandMask );`);
    }

    if (hasSpecularAA) {
      const uvFootprintGlsl = hasTriplanar
        ? /* glsl */ `
float scUvFootprint =
  length( fwidth( vScWorldPos.zy * uScTriScale ) ) * scTriW.x +
  length( fwidth( vScWorldPos.xz * uScTriScale ) ) * scTriW.y +
  length( fwidth( vScWorldPos.xy * uScTriScale ) ) * scTriW.z;`
        : /* glsl */ `
#if defined( USE_NORMALMAP )
  float scUvFootprint = length( fwidth( vNormalMapUv ) );
#elif defined( USE_MAP )
  float scUvFootprint = length( fwidth( vMapUv ) );
#elif defined( USE_UV )
  float scUvFootprint = length( fwidth( vUv ) );
#else
  float scUvFootprint = length( fwidth( vScWorldPos.xz ) ) * 0.25;
#endif`;
      const roughFloorGlsl = hasHeightBand
        ? `float scRoughFloor = mix( 0.04, uScWetRoughFloor, scBandMask );`
        : `float scRoughFloor = 0.04;`;

      roughInject.push(/* glsl */ `
${uvFootprintGlsl}
vec3 scToCam = cameraPosition - vScWorldPos;
float scCamDist = max( length( scToCam ), 0.0001 );
vec3 scViewW = scToCam / scCamDist;
vec3 scNormW = normalize( vScWorldNormal );
float scGrazing = clamp( 1.0 - abs( dot( scNormW, scViewW ) ), 0.0, 1.0 );
float scDistFade = smoothstep( 5.0, 28.0, scCamDist );
float scFootprintFactor = clamp( scUvFootprint * 6.0, 0.0, 1.0 );
float scAaVarianceDrive = clamp( scFootprintFactor * 0.55 + scGrazing * 0.45 + scDistFade * 0.45, 0.0, 1.5 );
float scAaFilter = clamp( ( scFootprintFactor * 0.65 + scGrazing * scGrazing * 0.55 + scDistFade * 0.55 ) * uScSpecAaStrength, 0.0, 1.0 );
${roughFloorGlsl}
float scBaseSpecVar = scAaFilter * scAaFilter * 0.06 * uScSpecAaStrength;
roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scBaseSpecVar ), scRoughFloor, 1.0 );`);
    }

    if (colorInject.length > 1) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        colorInject.join('\n'),
      );
    }

    if (roughInject.length > 0) {
      if (hasTriplanar) {
        // roughnessmap_fragment was already expanded above; inject right before metalnessmap_fragment
        shader.fragmentShader = shader.fragmentShader.replace(
          'float metalnessFactor = metalness;',
          `${roughInject.join('\n')}\nfloat metalnessFactor = metalness;`,
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>\n${roughInject.join('\n')}`,
        );
      }
    }
  };

  material.userData.stageblockWeathering = { cacheKey, uniforms };
  material.needsUpdate = true;
  return material;
}
