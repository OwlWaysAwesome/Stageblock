import * as THREE from 'three';
import { appendShaderHook } from './shaderHook';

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

export interface GroundContactAoOptions {
  /** World-Y ground/deck plane elevation in meters where the object rests. */
  groundY: number;
  /** Vertical falloff height of the contact crevice darkening in meters (default `0.45`). */
  height?: number;
  /** Peak ambient occlusion darkening strength `[0, 0.85]` at `worldY == groundY` (default `0.52`). */
  strength?: number;
}

export interface EdgeWearOptions {
  /** Subtle edge patina/highlight brightening strength `[0, 0.5]` (default `0.18`). */
  strength?: number;
  /** Roughness reduction on worn edges/grazing seams (default `0.14`). */
  roughnessReduction?: number;
  /** Optional worn-edge tint (default `'#d9d4c8'`). */
  tint?: THREE.ColorRepresentation;
}

export interface DistanceDetailOptions {
  /** Camera distance (meters) below which close-up micro-detail is at 100% strength (default `4.0`). */
  nearDist?: number;
  /** Camera distance (meters) beyond which micro-detail fades to 0% and skips GPU texture taps (default `22.0`). */
  farDist?: number;
  /** Micro-detail UV frequency multiplier relative to base map (default `4.2`). */
  scale?: number;
  /** High-frequency close-up albedo micro-contrast / grain strength `[0..0.5]` (default `0.16`). */
  albedoStrength?: number;
  /** Close-up micro-normal perturbation blend `[0..1.2]` (default `0.45`). */
  normalStrength?: number;
  /** Close-up micro-roughness grain amplitude `[0..0.4]` (default `0.14`). */
  roughnessStrength?: number;
  /** Optional dedicated high-frequency detail albedo map (defaults to reusing `material.map` at `scale`× frequency with zero extra VRAM). */
  detailMap?: THREE.Texture | null;
  /** Optional dedicated high-frequency detail normal map (defaults to reusing `material.normalMap` at `scale`× frequency). */
  detailNormalMap?: THREE.Texture | null;
}

export interface SunBleachOptions {
  /** Upward-facing UV sun-bleach / salt-chalk fade intensity `[0..0.6]` (default `0.18`). */
  strength?: number;
  /** Bleached dusty/sun-faded tint (default `'#d8d2c6'`). */
  tint?: THREE.ColorRepresentation;
  /** Extra matte roughness added on sun-bleached top surfaces (default `0.12`). */
  roughnessBoost?: number;
}

export interface RainStreaksOptions {
  /** Vertical mineral / rust rainwater streak intensity on vertical faces `[0..0.6]` (default `0.22`). */
  strength?: number;
  /** Horizontal streak frequency in cycles per meter (default `2.6`). */
  scale?: number;
  /** Rainwater/rust streak tint (default `'#4b3d30'`). */
  tint?: THREE.ColorRepresentation;
}

export interface ParallaxOptions {
  /** Linear heightfield texture (`0 = deep crevice`, `1 = raised surface`, e.g. from `createProceduralPbrMaps().heightMap`). */
  heightMap: THREE.Texture;
  /** Relief depth scale in UV units `[0.002..0.12]` (default `0.035`). */
  scale?: number;
  /** Max steep raymarch steps `[4..16]` (default `8`). */
  steps?: number;
  /** Camera distance (meters) where POM fades smoothly to 0 to keep far surfaces alias-free (default `24.0`). */
  fadeDistance?: number;
}

export interface PuddleWetnessOptions {
  /** Upward-facing puddle coverage fraction `[0..1]` (default `0.42`). */
  coverage?: number;
  /** World-space puddle patch frequency in cycles per meter (default `0.28`). */
  scale?: number;
  /** Target roughness inside pooled puddles `[0.03..0.25]` (default `0.05`). */
  roughness?: number;
  /** Porous wet albedo darkening multiplier `[0.25..1.0]` (default `0.58`). */
  darkening?: number;
  /** Subtle tint blended inside deeper puddle pools (default `'#1c2329'`). */
  tint?: THREE.ColorRepresentation;
  /** Minimum upward world-normal Y to hold standing puddles `[0.5..0.99]` (default `0.84`). */
  slopeThreshold?: number;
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
  /** Fast analytical ground-contact crevice AO darkening near `groundY` (eliminates floating CG seams without GTAO). */
  groundContactAo?: GroundContactAoOptions;
  /** Subtle curvature/grazing edge wear modulation for steel, stone, and weathered concrete. */
  edgeWear?: EdgeWearOptions;
  /** Distance-scaled close-up micro-detail maps (high-detail up close, zero extra texture fetches at far distance). */
  distanceDetail?: DistanceDetailOptions;
  /** Upward-facing UV sun-bleaching & salt chalking patina. */
  sunBleach?: SunBleachOptions;
  /** Vertical rainwater & rust mineral drip streaks on walls, pedestals, and steel columns. */
  rainStreaks?: RainStreaksOptions;
  /** Opt-in Steep Parallax Occlusion Mapping (POM) UV relief displacement from a heightMap. */
  parallax?: ParallaxOptions;
  /** Opt-in upward-facing rain puddles with porous wet rim darkening, low puddle roughness, and flattened water normals. */
  puddles?: PuddleWetnessOptions;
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

float scFbm3Fast( vec3 p ) {
  float v0 = scNoise3( p );
  float v1 = scNoise3( p * 2.03 + vec3( 17.1, 31.7, 11.3 ) );
  return ( v0 * 0.6667 + v1 * 0.3333 );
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

const WEATHERING_GLSL_PARALLAX = /* glsl */ `
vec2 scComputeParallaxOffset(
  sampler2D heightTex,
  vec2 baseUv,
  vec3 worldPos,
  vec3 worldN,
  float scale,
  int maxSteps,
  float fadeDist
) {
  vec3 toCam = cameraPosition - worldPos;
  float camDist = length( toCam );
  float distWeight = 1.0 - smoothstep( fadeDist * 0.5, fadeDist, camDist );
  vec2 uvDx = dFdx( baseUv );
  vec2 uvDy = dFdy( baseUv );
  if ( distWeight <= 0.005 || scale <= 0.0001 ) {
    return vec2( 0.0 );
  }
  vec3 dp1 = dFdx( worldPos );
  vec3 dp2 = dFdy( worldPos );
  vec3 N = normalize( worldN );
  vec3 dp2perp = cross( dp2, N );
  vec3 dp1perp = cross( N, dp1 );
  vec3 T = dp2perp * uvDx.x + dp1perp * uvDy.x;
  vec3 B = dp2perp * uvDx.y + dp1perp * uvDy.y;
  float invMax = inversesqrt( max( dot( T, T ), dot( B, B ) ) + 1e-8 );
  mat3 tbnW = mat3( T * invMax, B * invMax, N );
  vec3 Vw = toCam / max( camDist, 0.0001 );
  vec3 Vt = normalize( vec3( dot( Vw, tbnW[0] ), dot( Vw, tbnW[1] ), max( abs( dot( Vw, tbnW[2] ) ), 0.18 ) ) );

  float numLayers = float( maxSteps );
  float layerDepth = 1.0 / max( numLayers, 1.0 );
  vec2 pDir = ( Vt.xy / max( Vt.z, 0.25 ) ) * ( scale * distWeight );
  vec2 deltaUv = pDir / max( numLayers, 1.0 );

  vec2 curUv = baseUv;
  float curLayerDepth = 0.0;
  float curMapDepth = 1.0 - textureGrad( heightTex, curUv, uvDx, uvDy ).r;

  const int POM_LIMIT = 16;
  for ( int i = 0; i < POM_LIMIT; i++ ) {
    if ( i >= maxSteps || curLayerDepth >= curMapDepth ) break;
    curUv -= deltaUv;
    curMapDepth = 1.0 - textureGrad( heightTex, curUv, uvDx, uvDy ).r;
    curLayerDepth += layerDepth;
  }

  vec2 prevUv = curUv + deltaUv;
  float afterDepth = curMapDepth - curLayerDepth;
  float beforeDepth = ( 1.0 - textureGrad( heightTex, prevUv, uvDx, uvDy ).r ) - ( curLayerDepth - layerDepth );
  float denom = afterDepth - beforeDepth;
  float weight = abs( denom ) > 1e-5 ? clamp( afterDepth / denom, 0.0, 1.0 ) : 0.0;
  vec2 finalUv = mix( curUv, prevUv, weight );
  return finalUv - baseUv;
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
 * steep parallax occlusion mapping, rain puddle wetness, and normal-map specular anti-aliasing.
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
  const hasGroundContactAo = Boolean(opts.groundContactAo);
  const hasEdgeWear = Boolean(opts.edgeWear);
  const hasDistanceDetail = Boolean(opts.distanceDetail);
  const hasDedicatedDetailMap = Boolean(opts.distanceDetail?.detailMap);
  const hasDedicatedDetailNormal = Boolean(opts.distanceDetail?.detailNormalMap);
  const hasSunBleach = Boolean(opts.sunBleach);
  const hasRainStreaks = Boolean(opts.rainStreaks);
  const hasParallax = Boolean(opts.parallax?.heightMap && !hasTriplanar);
  const hasPuddles = Boolean(opts.puddles);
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
    !hasGroundContactAo &&
    !hasEdgeWear &&
    !hasDistanceDetail &&
    !hasSunBleach &&
    !hasRainStreaks &&
    !hasParallax &&
    !hasPuddles &&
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
  if (opts.parallax?.heightMap) ensureRepeatWrapping(opts.parallax.heightMap);
  if (opts.distanceDetail?.detailMap) ensureRepeatWrapping(opts.distanceDetail.detailMap);
  if (opts.distanceDetail?.detailNormalMap) ensureRepeatWrapping(opts.distanceDetail.detailNormalMap);

  const keyParts = ['sb_weather_v6'];
  if (hasTriplanar) keyParts.push('tri');
  if (hasHeightBand) keyParts.push('hband');
  if (hasSlopeBlend) keyParts.push('slope');
  if (hasMacro) keyParts.push('macro');
  if (hasFarWeathering) keyParts.push('far');
  if (hasCavityAo) keyParts.push('cav');
  if (hasGroundContactAo) keyParts.push('gcao');
  if (hasEdgeWear) keyParts.push('ew');
  if (hasDistanceDetail) {
    keyParts.push('ddet');
    if (hasDedicatedDetailMap) keyParts.push('dmap');
    if (hasDedicatedDetailNormal) keyParts.push('dnorm');
  }
  if (hasSunBleach) keyParts.push('sbl');
  if (hasRainStreaks) keyParts.push('rain');
  if (hasParallax) keyParts.push('pom');
  if (hasPuddles) keyParts.push('pud');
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

  if (opts.groundContactAo) {
    uniforms.uScGroundAoY = { value: opts.groundContactAo.groundY };
    uniforms.uScGroundAoHeight = { value: Math.max(0.05, opts.groundContactAo.height ?? 0.45) };
    uniforms.uScGroundAoStrength = {
      value: THREE.MathUtils.clamp(opts.groundContactAo.strength ?? 0.52, 0.0, 0.85),
    };
  }

  if (opts.edgeWear) {
    uniforms.uScEdgeWearStrength = {
      value: THREE.MathUtils.clamp(opts.edgeWear.strength ?? 0.18, 0.0, 0.5),
    };
    uniforms.uScEdgeWearRoughRed = {
      value: THREE.MathUtils.clamp(opts.edgeWear.roughnessReduction ?? 0.14, 0.0, 0.5),
    };
    uniforms.uScEdgeWearTint = { value: new THREE.Color(opts.edgeWear.tint ?? '#d9d4c8') };
  }

  if (opts.distanceDetail) {
    const nearD = Math.max(0.25, opts.distanceDetail.nearDist ?? 4.0);
    const farD = Math.max(nearD + 1.0, opts.distanceDetail.farDist ?? 22.0);
    uniforms.uScDetNear = { value: nearD };
    uniforms.uScDetFar = { value: farD };
    uniforms.uScDetScale = { value: Math.max(1.2, opts.distanceDetail.scale ?? 4.2) };
    uniforms.uScDetAlbedoStr = {
      value: THREE.MathUtils.clamp(opts.distanceDetail.albedoStrength ?? 0.16, 0.0, 0.6),
    };
    uniforms.uScDetNormStr = {
      value: THREE.MathUtils.clamp(opts.distanceDetail.normalStrength ?? 0.45, 0.0, 1.5),
    };
    uniforms.uScDetRoughStr = {
      value: THREE.MathUtils.clamp(opts.distanceDetail.roughnessStrength ?? 0.14, 0.0, 0.45),
    };
    if (opts.distanceDetail.detailMap) {
      uniforms.uScDetMap = { value: opts.distanceDetail.detailMap };
    }
    if (opts.distanceDetail.detailNormalMap) {
      uniforms.uScDetNormalMap = { value: opts.distanceDetail.detailNormalMap };
    }
  }

  if (opts.sunBleach) {
    uniforms.uScBleachStr = {
      value: THREE.MathUtils.clamp(opts.sunBleach.strength ?? 0.18, 0.0, 0.65),
    };
    uniforms.uScBleachTint = { value: new THREE.Color(opts.sunBleach.tint ?? '#d8d2c6') };
    uniforms.uScBleachRough = {
      value: THREE.MathUtils.clamp(opts.sunBleach.roughnessBoost ?? 0.12, 0.0, 0.45),
    };
  }

  if (opts.rainStreaks) {
    uniforms.uScRainStr = {
      value: THREE.MathUtils.clamp(opts.rainStreaks.strength ?? 0.22, 0.0, 0.65),
    };
    uniforms.uScRainScale = { value: Math.max(0.2, opts.rainStreaks.scale ?? 2.6) };
    uniforms.uScRainTint = { value: new THREE.Color(opts.rainStreaks.tint ?? '#4b3d30') };
  }

  if (hasParallax && opts.parallax) {
    uniforms.uScPomMap = { value: opts.parallax.heightMap };
    uniforms.uScPomScale = {
      value: THREE.MathUtils.clamp(opts.parallax.scale ?? 0.035, 0.002, 0.12),
    };
    uniforms.uScPomSteps = {
      value: THREE.MathUtils.clamp(Math.round(opts.parallax.steps ?? 8), 4, 16),
    };
    uniforms.uScPomFade = {
      value: Math.max(2.0, opts.parallax.fadeDistance ?? 24.0),
    };
  }

  if (opts.puddles) {
    uniforms.uScPuddleCov = {
      value: THREE.MathUtils.clamp(opts.puddles.coverage ?? 0.42, 0.0, 1.0),
    };
    uniforms.uScPuddleScale = {
      value: Math.max(0.02, opts.puddles.scale ?? 0.28),
    };
    uniforms.uScPuddleRough = {
      value: THREE.MathUtils.clamp(opts.puddles.roughness ?? 0.05, 0.03, 0.25),
    };
    uniforms.uScPuddleDarken = {
      value: THREE.MathUtils.clamp(opts.puddles.darkening ?? 0.58, 0.25, 1.0),
    };
    uniforms.uScPuddleTint = {
      value: new THREE.Color(opts.puddles.tint ?? '#1c2329'),
    };
    uniforms.uScPuddleSlope = {
      value: THREE.MathUtils.clamp(opts.puddles.slopeThreshold ?? 0.84, 0.5, 0.99),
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

  appendShaderHook(material, cacheKey, (shader) => {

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
    if (hasGroundContactAo) {
      fragDecls.push(
        'uniform float uScGroundAoY;',
        'uniform float uScGroundAoHeight;',
        'uniform float uScGroundAoStrength;',
      );
    }
    if (hasEdgeWear) {
      fragDecls.push(
        'uniform float uScEdgeWearStrength;',
        'uniform float uScEdgeWearRoughRed;',
        'uniform vec3 uScEdgeWearTint;',
      );
    }
    if (hasDistanceDetail) {
      fragDecls.push(
        'uniform float uScDetNear;',
        'uniform float uScDetFar;',
        'uniform float uScDetScale;',
        'uniform float uScDetAlbedoStr;',
        'uniform float uScDetNormStr;',
        'uniform float uScDetRoughStr;',
      );
      if (hasDedicatedDetailMap) fragDecls.push('uniform sampler2D uScDetMap;');
      if (hasDedicatedDetailNormal) fragDecls.push('uniform sampler2D uScDetNormalMap;');
    }
    if (hasSunBleach) {
      fragDecls.push(
        'uniform float uScBleachStr;',
        'uniform vec3 uScBleachTint;',
        'uniform float uScBleachRough;',
      );
    }
    if (hasRainStreaks) {
      fragDecls.push(
        'uniform float uScRainStr;',
        'uniform float uScRainScale;',
        'uniform vec3 uScRainTint;',
      );
    }
    if (hasParallax) {
      fragDecls.push(
        'uniform sampler2D uScPomMap;',
        'uniform float uScPomScale;',
        'uniform int uScPomSteps;',
        'uniform float uScPomFade;',
      );
    }
    if (hasPuddles) {
      fragDecls.push(
        'uniform float uScPuddleCov;',
        'uniform float uScPuddleScale;',
        'uniform float uScPuddleRough;',
        'uniform float uScPuddleDarken;',
        'uniform vec3 uScPuddleTint;',
        'uniform float uScPuddleSlope;',
      );
    }
    if (hasSpecularAA) {
      fragDecls.push(
        'uniform float uScSpecAaStrength;',
        'uniform float uScWetRoughFloor;',
        'uniform float uScNormalFloor;',
      );
    }

    if (
      hasHeightBand ||
      hasSlopeBlend ||
      hasMacro ||
      hasFarWeathering ||
      hasEdgeWear ||
      hasDistanceDetail ||
      hasSunBleach ||
      hasRainStreaks ||
      hasPuddles
    ) {
      fragDecls.push(WEATHERING_GLSL_NOISE);
    }
    if (hasTriplanar) {
      fragDecls.push(WEATHERING_GLSL_TRIPLANAR);
    }
    if (hasParallax) {
      fragDecls.push(WEATHERING_GLSL_PARALLAX);
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      fragDecls.join('\n'),
    );

    const cavityAoGlsl =
      (hasCavityAo
        ? /* glsl */ `
{
  float scCavUnder = smoothstep( 0.05, -0.75, normalize( vScWorldNormal ).y );
  float scCavFactor = clamp( 1.0 - scCavUnder * uScCavityUnderside, 0.22, 1.0 );
  reflectedLight.indirectDiffuse *= scCavFactor;
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    reflectedLight.indirectSpecular *= mix( 1.0, scCavFactor, 0.65 );
  #endif
}`
        : '') +
      (hasGroundContactAo
        ? /* glsl */ `
{
  float scGroundDist = max( vScWorldPos.y - uScGroundAoY, 0.0 );
  float scGroundMask = 1.0 - smoothstep( 0.0, uScGroundAoHeight, scGroundDist );
  float scGroundAo = 1.0 - scGroundMask * scGroundMask * uScGroundAoStrength;
  reflectedLight.indirectDiffuse *= scGroundAo;
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    reflectedLight.indirectSpecular *= mix( 1.0, scGroundAo, 0.72 );
  #endif
}`
        : '');

    const puddleNormalFlatten = hasPuddles
      ? /* glsl */ `
{
  vec3 scPuddleFlatN = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  normal = normalize( mix( normal, scPuddleFlatN, scPuddleMask * 0.92 ) );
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
    #if defined( USE_PACKED_NORMALMAP )
      scNx = vec3( scNx.xy, sqrt( saturate( 1.0 - dot( scNx.xy, scNx.xy ) ) ) );
      scNy = vec3( scNy.xy, sqrt( saturate( 1.0 - dot( scNy.xy, scNy.xy ) ) ) );
      scNz = vec3( scNz.xy, sqrt( saturate( 1.0 - dot( scNz.xy, scNz.xy ) ) ) );
    #endif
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
#endif${puddleNormalFlatten}`,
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
    } else if (hasSpecularAA || hasParallax || hasDistanceDetail) {
      const normalUvExpr = hasParallax ? '( vNormalMapUv + scPomOffset )' : 'vNormalMapUv';
      const objSaaGlsl = hasSpecularAA
        ? /* glsl */ `
  {
    float scNormalPerturb = length( normal - nonPerturbedNormal );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    normal = normalize( mix( nonPerturbedNormal, normal, scNormalAtten ) );
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }`
        : '';
      const tanSaaGlsl = hasSpecularAA
        ? /* glsl */ `
  {
    float scNormalPerturb = length( mapN.xy );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    mapN.xy *= scNormalAtten;
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }`
        : '';
      const bumpSaaGlsl = hasSpecularAA
        ? /* glsl */ `
  {
    float scNormalPerturb = length( normal - nonPerturbedNormal );
    float scNormalAtten = clamp( 1.0 - scAaFilter * 0.65, uScNormalFloor, 1.0 );
    normal = normalize( mix( nonPerturbedNormal, normal, scNormalAtten ) );
    float scNormalVar = scNormalPerturb * scNormalPerturb * scAaVarianceDrive * 0.38 * uScSpecAaStrength;
    roughnessFactor = clamp( sqrt( roughnessFactor * roughnessFactor + scNormalVar ), scRoughFloor, 1.0 );
  }`
        : '';
      const dedicatedDetNoBaseGlsl =
        hasDistanceDetail && hasDedicatedDetailNormal
          ? /* glsl */ `
#else
  {
    vec2 scDetNoBaseUv = ( vScWorldPos.xz + vScWorldPos.xy * 0.35 ) * uScDetScale;
    vec2 scDetNoBaseDx = dFdx( scDetNoBaseUv );
    vec2 scDetNoBaseDy = dFdy( scDetNoBaseUv );
    float scDetDist = length( cameraPosition - vScWorldPos );
    float scDetNoBaseW = 1.0 - smoothstep( uScDetFadeStart, uScDetFadeEnd, scDetDist );
    if ( scDetNoBaseW > 0.004 && uScDetNormStr > 0.001 ) {
      vec3 scDetN = textureGrad( uScDetNormalMap, scDetNoBaseUv, scDetNoBaseDx, scDetNoBaseDy ).xyz * 2.0 - 1.0;
      vec3 scDp1 = dFdx( - vViewPosition );
      vec3 scDp2 = dFdy( - vViewPosition );
      vec2 scDuv1 = dFdx( scDetNoBaseUv );
      vec2 scDuv2 = dFdy( scDetNoBaseUv );
      vec3 scDp2Perp = cross( scDp2, normal );
      vec3 scDp1Perp = cross( normal, scDp1 );
      vec3 scT = scDp2Perp * scDuv1.x + scDp1Perp * scDuv2.x;
      vec3 scB = scDp2Perp * scDuv1.y + scDp1Perp * scDuv2.y;
      float scInvMax = inversesqrt( max( dot( scT, scT ), dot( scB, scB ) ) + 1e-8 );
      mat3 scTbn = mat3( scT * scInvMax, scB * scInvMax, normal );
      vec3 scPert = normalize( vec3( scDetN.xy * ( uScDetNormStr * scDetNoBaseW ), 1.0 ) );
      normal = normalize( scTbn * scPert );
    }
  }`
          : '';
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, ${normalUvExpr} ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );${objSaaGlsl}
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mapN = texture2D( normalMap, ${normalUvExpr} ).xyz * 2.0 - 1.0;
  #if defined( USE_PACKED_NORMALMAP )
    mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
  #endif
  mapN.xy *= normalScale;${tanSaaGlsl}
  normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );${bumpSaaGlsl}${dedicatedDetNoBaseGlsl}
#endif${puddleNormalFlatten}`,
      );
    } else if (hasPuddles) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>${puddleNormalFlatten}`,
      );
    }

    if (hasParallax) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `vec2 scPomOffset = vec2( 0.0 );
#if defined( USE_MAP )
  scPomOffset = scComputeParallaxOffset( uScPomMap, vMapUv, vScWorldPos, vScWorldNormal, uScPomScale, uScPomSteps, uScPomFade );
  vec4 sampledDiffuseColor = texture2D( map, vMapUv + scPomOffset );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  diffuseColor *= sampledDiffuseColor;
#elif defined( USE_NORMALMAP )
  scPomOffset = scComputeParallaxOffset( uScPomMap, vNormalMapUv, vScWorldPos, vScWorldNormal, uScPomScale, uScPomSteps, uScPomFade );
#endif`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv + scPomOffset );
  roughnessFactor *= texelRoughness.g;
#endif`,
        );
    }

    if (!hasTriplanar && (hasCavityAo || hasGroundContactAo)) {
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
float scMacroVal = scFbm3Fast( vScWorldPos * uScMacroScale );
float scMacroDelta = ( scMacroVal - 0.5 ) * 2.0;
diffuseColor.rgb *= clamp( 1.0 + scMacroDelta * uScMacroStrength, 0.25, 1.75 );`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor + scMacroDelta * uScMacroRoughJitter, 0.04, 1.0 );`);
    }

    if (hasFarWeathering) {
      colorInject.push(/* glsl */ `
float scFarCamDist = length( cameraPosition - vScWorldPos );
float scFarDistWeight = mix( 0.35, 1.0, smoothstep( 12.0, 68.0, scFarCamDist ) );
float scFarOctA = scFbm3Fast( vScWorldPos * uScFarScale );
float scFarOctB = scNoise3( vScWorldPos * ( uScFarScale * 2.75 ) + vec3( 31.4, 17.2, 43.9 ) );
float scFarBlend = clamp( scFarOctA * 0.64 + scFarOctB * 0.36, 0.0, 1.0 );
vec3 scFarPatina = mix( uScFarCoolTint, uScFarWarmTint, scFarBlend );
float scFarLumaMod = clamp( 1.0 + ( scFarBlend - 0.5 ) * 1.15 * uScFarStrength * scFarDistWeight, 0.55, 1.45 );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( scFarPatina / max( dot( scFarPatina, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.15 ) ), uScFarStrength * 0.55 * scFarDistWeight ) * scFarLumaMod;`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor + ( 0.5 - scFarBlend ) * uScFarStrength * 0.42 * scFarDistWeight, 0.06, 1.0 );`);
    }

    if (hasEdgeWear) {
      colorInject.push(/* glsl */ `
float scEdgeCurv = clamp( length( fwidth( vScWorldNormal ) ) * 2.4, 0.0, 1.0 );
float scEdgeNoise = scNoise3( vScWorldPos * 3.2 );
float scEdgeMask = smoothstep( 0.16, 0.72, scEdgeCurv * ( 0.6 + 0.8 * scEdgeNoise ) );
diffuseColor.rgb = mix( diffuseColor.rgb, uScEdgeWearTint, scEdgeMask * uScEdgeWearStrength );`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor - scEdgeMask * uScEdgeWearRoughRed, 0.12, 1.0 );`);
    }

    if (hasSunBleach) {
      colorInject.push(/* glsl */ `
float scBleachUp = smoothstep( 0.42, 0.92, normalize( vScWorldNormal ).y );
float scBleachN = 0.55 + 0.45 * scNoise3( vScWorldPos * 1.15 + vec3( 5.2, 1.7, 8.9 ) );
float scBleachMask = scBleachUp * scBleachN * uScBleachStr;
diffuseColor.rgb = mix( diffuseColor.rgb, uScBleachTint, scBleachMask );`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor + scBleachMask * uScBleachRough, 0.08, 1.0 );`);
    }

    if (hasRainStreaks) {
      colorInject.push(/* glsl */ `
float scRainVert = 1.0 - smoothstep( 0.35, 0.75, abs( normalize( vScWorldNormal ).y ) );
vec3 scRainP = vec3( vScWorldPos.x * uScRainScale, vScWorldPos.y * ( uScRainScale * 0.16 ), vScWorldPos.z * uScRainScale );
float scRainF = scFbm3Fast( scRainP );
float scRainMask = smoothstep( 0.54, 0.84, scRainF ) * scRainVert * uScRainStr;
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uScRainTint * 1.4, scRainMask );`);
      roughInject.push(/* glsl */ `
roughnessFactor = clamp( roughnessFactor - scRainMask * 0.12, 0.15, 1.0 );`);
    }

    if (hasDistanceDetail) {
      // Compute dFdx/dFdy OUTSIDE the distance branch and sample with textureGrad()
      // (eliminates GPU quad-derivative seams at branch boundaries while skipping texture fetches at far distance!)
      const detAssignGlsl = hasDedicatedDetailMap
        ? `scDetRgb = textureGrad( uScDetMap, scDetUv, scDetDx, scDetDy ).rgb;`
        : `#ifdef USE_MAP
    scDetRgb = textureGrad( map, scDetUv, scDetDx, scDetDy ).rgb;
  #else
    scDetRgb = vec3( scNoise3( vScWorldPos * ( uScDetScale * 4.0 ) ) );
  #endif`;
      colorInject.push(/* glsl */ `
float scDetCamDist = length( cameraPosition - vScWorldPos );
float scDetW = 1.0 - smoothstep( uScDetNear, uScDetFar, scDetCamDist );
float scDetLumaDelta = 0.0;
vec2 scDetUv = ( vScWorldPos.xz + vScWorldPos.xy ) * ( uScDetScale * 0.35 );
#ifdef USE_MAP
  scDetUv = vMapUv * uScDetScale;
#endif
vec2 scDetDx = dFdx( scDetUv );
vec2 scDetDy = dFdy( scDetUv );
if ( scDetW > 0.004 ) {
  vec3 scDetRgb = vec3( 0.5 );
  ${detAssignGlsl}
  float scDetLum = dot( scDetRgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  scDetLumaDelta = ( scDetLum - 0.5 ) * 2.0;
  diffuseColor.rgb *= clamp( 1.0 + scDetLumaDelta * uScDetAlbedoStr * scDetW, 0.55, 1.45 );
}`);
      roughInject.push(/* glsl */ `
if ( scDetW > 0.004 ) {
  roughnessFactor = clamp( roughnessFactor - scDetLumaDelta * uScDetRoughStr * scDetW, 0.06, 1.0 );
}`);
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

    if (hasPuddles) {
      colorInject.push(/* glsl */ `
float scPuddleUp = smoothstep( uScPuddleSlope, min( uScPuddleSlope + 0.12, 0.995 ), normalize( vScWorldNormal ).y );
float scPuddleField = scFbm3( vec3( vScWorldPos.x * uScPuddleScale, 0.37, vScWorldPos.z * uScPuddleScale ) );
float scPuddleThresh = 1.0 - clamp( uScPuddleCov, 0.0, 1.0 );
float scPuddleDamp = smoothstep( scPuddleThresh - 0.16, scPuddleThresh - 0.02, scPuddleField ) * scPuddleUp;
float scPuddleMask = smoothstep( scPuddleThresh - 0.05, scPuddleThresh + 0.05, scPuddleField ) * scPuddleUp;
diffuseColor.rgb *= mix( 1.0, uScPuddleDarken, scPuddleDamp );
diffuseColor.rgb = mix( diffuseColor.rgb, uScPuddleTint, scPuddleMask * 0.22 );`);
      roughInject.push(/* glsl */ `
roughnessFactor = mix( roughnessFactor, max( uScPuddleRough + 0.14, 0.18 ), scPuddleDamp * 0.55 );
roughnessFactor = mix( roughnessFactor, uScPuddleRough, scPuddleMask );`);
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

    if (hasDistanceDetail && !hasTriplanar) {
      const detNormSample = hasDedicatedDetailNormal
        ? `vec3 scDetN = textureGrad( uScDetNormalMap, scDetNormUv, scDetNormDx, scDetNormDy ).xyz * 2.0 - 1.0;`
        : `vec3 scDetN = textureGrad( normalMap, scDetNormUv, scDetNormDx, scDetNormDy ).xyz * 2.0 - 1.0;`;
      shader.fragmentShader = shader.fragmentShader.replace(
        'normal = normalize( tbn * mapN );',
        /* glsl */ `vec2 scDetNormUv = vNormalMapUv * uScDetScale;
  vec2 scDetNormDx = dFdx( scDetNormUv );
  vec2 scDetNormDy = dFdy( scDetNormUv );
  if ( scDetW > 0.004 && uScDetNormStr > 0.001 ) {
    ${detNormSample}
    mapN.xy += scDetN.xy * ( uScDetNormStr * scDetW );
  }
  normal = normalize( tbn * mapN );`,
      );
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
      } else if (hasParallax) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <metalnessmap_fragment>',
          `${roughInject.join('\n')}\n#include <metalnessmap_fragment>`,
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>\n${roughInject.join('\n')}`,
        );
      }
    }
  });

  material.userData.stageblockWeathering = { cacheKey, uniforms };
  return material;
}
