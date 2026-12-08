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

export interface SurfaceWeatheringOptions {
  triplanar?: TriplanarOptions;
  heightBand?: HeightBandOptions;
  slopeBlend?: SlopeBlendOptions;
  macroVariation?: MacroVariationOptions;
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
 * Strictly general PBR `onBeforeCompile` weathering modifier for Three.js 0.174.0
 * `MeshStandardMaterial` and `MeshPhysicalMaterial` with a deterministic
 * `customProgramCacheKey`. Supports combinable world-space triplanar sampling,
 * height-band wetness/snow/splash, slope blending, and 3D FBM macro breakup.
 */
export function applySurfaceWeathering<
  T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
>(material: T, opts: SurfaceWeatheringOptions): T {
  const hasTriplanar = Boolean(opts.triplanar);
  const hasHeightBand = Boolean(opts.heightBand);
  const hasSlopeBlend = Boolean(opts.slopeBlend);
  const hasMacro = Boolean(opts.macroVariation);

  if (!hasTriplanar && !hasHeightBand && !hasSlopeBlend && !hasMacro) {
    return material;
  }

  if (hasTriplanar) {
    ensureRepeatWrapping(material.map);
    ensureRepeatWrapping(material.normalMap);
    ensureRepeatWrapping(material.roughnessMap);
    ensureRepeatWrapping(material.aoMap);
    ensureRepeatWrapping(material.metalnessMap);
  }

  const keyParts = ['sc_weather_v1'];
  if (hasTriplanar) keyParts.push('tri');
  if (hasHeightBand) keyParts.push('hband');
  if (hasSlopeBlend) keyParts.push('slope');
  if (hasMacro) keyParts.push('macro');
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

    if (hasHeightBand || hasSlopeBlend || hasMacro) {
      fragDecls.push(WEATHERING_GLSL_NOISE);
    }
    if (hasTriplanar) {
      fragDecls.push(WEATHERING_GLSL_TRIPLANAR);
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      fragDecls.join('\n'),
    );

    // --- Fragment Triplanar Texture Sampling ---
    if (hasTriplanar) {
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
  normal = normalize( normalMatrix * normal );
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
    scNz.xy *= normalScale;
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
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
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
#endif`,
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

  material.userData.stagecraftWeathering = { cacheKey, uniforms };
  material.needsUpdate = true;
  return material;
}
