import * as THREE from 'three';
import { createMaterialRecipe } from '../stageblock/materials.js';
import { applySurfaceWeathering } from '../stageblock/weathering.js';
import { WATER_LEVEL } from './worldGen.js';

export interface TslMaterialLike {
  material: THREE.Material;
  dispose(): void;
}

export interface WorldMaterialHooks {
  applyAerialMist?: <T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
    material: T,
  ) => T;
  setupCsmMaterial?: <T extends THREE.Material>(material: T) => T;
  sunDirection?: THREE.Vector3;
  isWebGpu?: boolean;
  createTslPbrMaterialFn?: (opts: Record<string, unknown>) => Promise<TslMaterialLike>;
}

export interface WorldMaterialSet {
  terrain: THREE.Material;
  weatheredStone: THREE.Material;
  ruinStone: THREE.Material;
  marbleRelic: THREE.Material;
  glassRelic: THREE.Material;
  bronzeTrim: THREE.Material;
  dispose(): void;
}

const TERRAIN_GLSL_HELPERS = /* glsl */ `
float infHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

vec2 infHash22( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.xx + p3.yz ) * p3.zy );
}

float infHash31( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.yzx + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}

float infNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = infHash21( i );
  float b = infHash21( i + vec2( 1.0, 0.0 ) );
  float c = infHash21( i + vec2( 0.0, 1.0 ) );
  float d = infHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float infFbm2( vec2 p ) {
  mat2 rot = mat2( 0.80, -0.60, 0.60, 0.80 );
  float v = 0.0;
  float a = 0.5;
  v += a * infNoise2( p ); p = rot * p * 2.03 + vec2( 17.1, 31.7 ); a *= 0.5;
  v += a * infNoise2( p ); p = rot * p * 2.01 + vec2( 5.3, 19.4 ); a *= 0.5;
  v += a * infNoise2( p ); p = rot * p * 2.04 + vec2( 23.7, 7.1 ); a *= 0.5;
  v += a * infNoise2( p );
  return v / 0.9375;
}

float infNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = infHash31( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = infHash31( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = infHash31( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = infHash31( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = infHash31( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = infHash31( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = infHash31( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = infHash31( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  float nxy0 = mix( nx00, nx10, f.y );
  float nxy1 = mix( nx01, nx11, f.y );
  return mix( nxy0, nxy1, f.z );
}

float infFbm3( vec3 p ) {
  float v = 0.0;
  float a = 0.5;
  v += a * infNoise3( p ); p = p * 2.03 + vec3( 13.7, 29.1, 7.3 ); a *= 0.5;
  v += a * infNoise3( p ); p = p * 2.01 + vec3( 31.3, 11.7, 19.9 ); a *= 0.5;
  v += a * infNoise3( p );
  return v / 0.875;
}

// Returns vec2(minDist, secondMinDist - minDist) for cobblestone / gravel relief
vec2 infVoronoi2( vec2 p ) {
  vec2 n = floor( p );
  vec2 f = fract( p );
  float d1 = 8.0;
  float d2 = 8.0;
  for ( int y = -1; y <= 1; y++ ) {
    for ( int x = -1; x <= 1; x++ ) {
      vec2 g = vec2( float( x ), float( y ) );
      vec2 o = infHash22( n + g );
      vec2 r = g + o - f;
      float d = dot( r, r );
      if ( d < d1 ) {
        d2 = d1;
        d1 = d;
      } else if ( d < d2 ) {
        d2 = d;
      }
    }
  }
  return vec2( sqrt( d1 ), sqrt( d2 ) - sqrt( d1 ) );
}

float infTerrainHeightField( vec3 wp, float shoreW, float cliffW, float snowW ) {
  float h = 0.0;
  if ( shoreW > 0.01 ) {
    vec2 vor = infVoronoi2( wp.xz * 2.65 );
    float pebble = smoothstep( 0.04, 0.34, vor.y ) * ( 1.0 - vor.x * 0.55 );
    h += pebble * shoreW * 0.14;
  }
  if ( cliffW > 0.01 ) {
    float strata = sin( wp.y * 2.25 + infFbm3( wp * 0.28 ) * 4.2 ) * 0.5 + 0.5;
    float crack = infFbm3( wp * 1.15 );
    h += ( strata * 0.11 + crack * 0.09 ) * cliffW;
  }
  float grassMicro = infNoise2( wp.xz * 7.5 ) * 0.035 + infFbm2( wp.xz * 1.4 ) * 0.045;
  h += grassMicro * max( 1.0 - cliffW - snowW * 0.6, 0.0 );
  if ( snowW > 0.01 ) {
    h += infFbm2( wp.xz * 0.95 ) * 0.05 * snowW;
  }
  return h;
}
`;

function applyPostMaterialHooks<T extends THREE.Material>(
  material: T,
  hooks?: WorldMaterialHooks,
): T {
  if (!hooks || hooks.isWebGpu) return material;
  if (hooks.setupCsmMaterial) {
    hooks.setupCsmMaterial(material);
  }
  if (hooks.applyAerialMist) {
    const stdOrPhys = material as unknown as
      | THREE.MeshStandardMaterial
      | THREE.MeshPhysicalMaterial;
    if (
      (stdOrPhys as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial ||
      (stdOrPhys as { isMeshPhysicalMaterial?: boolean }).isMeshPhysicalMaterial
    ) {
      hooks.applyAerialMist(stdOrPhys);
    }
  }
  return material;
}

/**
 * Single shared WebGL2 5-layer world-space PBR terrain splat material (`sb_inf_terrain_v1`).
 * Eliminates chunk-border splat seams, modulates roughness across wet shore/meadow/moss/cliff/snow,
 * adds procedural triplanar rock & Voronoi cobble normals with Specular AA, and chains cleanly
 * before `csm.setupMaterial` and `sky.applyAerialMist`.
 */
export function createTerrainMaterial(
  hooks: WorldMaterialHooks = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    name: 'infinite_terrain_pbr',
    color: '#ffffff',
    roughness: 0.88,
    metalness: 0.0,
  });

  if (hooks.isWebGpu) {
    mat.color.set('#566d3c');
    return mat;
  }

  const waterLevelUniform = { value: WATER_LEVEL };

  mat.customProgramCacheKey = () => 'sb_inf_terrain_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uInfWaterLevel = waterLevelUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vInfWorldPos;
varying vec3 vInfWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
{
  vec4 infWp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    infWp = batchingMatrix * infWp;
  #endif
  #ifdef USE_INSTANCING
    infWp = instanceMatrix * infWp;
  #endif
  infWp = modelMatrix * infWp;
  vInfWorldPos = infWp.xyz;

  vec3 infOn = objectNormal;
  #ifdef USE_BATCHING
    infOn = mat3( batchingMatrix ) * infOn;
  #endif
  #ifdef USE_INSTANCING
    infOn = mat3( instanceMatrix ) * infOn;
  #endif
  vInfWorldNormal = normalize( mat3( modelMatrix ) * infOn );
}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float uInfWaterLevel;
varying vec3 vInfWorldPos;
varying vec3 vInfWorldNormal;
${TERRAIN_GLSL_HELPERS}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
vec3 infWPos = vInfWorldPos;
vec3 infWNorm = normalize( vInfWorldNormal );
float infCamDist = length( cameraPosition - infWPos );

float infMacroA = infFbm2( infWPos.xz * 0.032 );
float infMacroB = infFbm2( infWPos.xz * 0.14 + vec2( 9.4, 3.7 ) );
float infMicro = infNoise2( infWPos.xz * 2.8 );

// 5-layer continuous world-space biome weights
float infShoreHeight = infWPos.y - uInfWaterLevel + ( infMacroA - 0.5 ) * 0.55;
float infShoreW = 1.0 - smoothstep( 0.22, 1.28, infShoreHeight );
float infWetZone = 1.0 - smoothstep( 0.05, 0.92, infWPos.y - uInfWaterLevel + ( infMacroB - 0.5 ) * 0.28 );

float infCliffW = smoothstep( 0.78, 0.52, infWNorm.y + ( infMacroB - 0.5 ) * 0.08 );
float infSnowLine = 16.5 + ( infMacroA - 0.5 ) * 4.2;
float infSnowW = smoothstep( infSnowLine - 1.8, infSnowLine + 3.4, infWPos.y )
  * smoothstep( 0.42, 0.72, infWNorm.y );

float infMoisture = infFbm2( infWPos.xz * 0.0055 + vec2( 4.1, 8.7 ) ) * 0.5 + 0.5;
float infPineSignal = clamp( infMoisture * 0.65 + smoothstep( 4.5, 11.5, infWPos.y - uInfWaterLevel ) * 0.45, 0.0, 1.0 );
float infPineMix = smoothstep( 0.36, 0.68, infPineSignal );

float infDryW = max( 1.0 - infShoreW, 0.0 ) * ( 1.0 - infCliffW ) * ( 1.0 - infSnowW );
float infPineW = infDryW * infPineMix;
float infMeadowW = infDryW * ( 1.0 - infPineMix );
float infWeightSum = max( infShoreW + infCliffW + infSnowW + infPineW + infMeadowW, 0.0001 );
infShoreW /= infWeightSum;
infCliffW /= infWeightSum;
infSnowW /= infWeightSum;
infPineW /= infWeightSum;
infMeadowW /= infWeightSum;

// Layer 1: Wet shore cobble & damp gravel (linear sRGB equivalents)
vec2 infPebble = infVoronoi2( infWPos.xz * 2.65 );
float infPebbleMask = smoothstep( 0.02, 0.28, infPebble.y );
vec3 infShoreDry = mix( vec3( 0.082, 0.072, 0.056 ), vec3( 0.145, 0.128, 0.104 ), infPebbleMask * ( 0.65 + 0.35 * infMicro ) );
vec3 infShoreCol = mix( infShoreDry, infShoreDry * 0.56, infWetZone * 0.85 );
float infShoreRough = mix( 0.58, mix( 0.16, 0.32, infPebbleMask ), infWetZone );

// Layer 2: Alpine meadow grass (multi-scale olive, clover & emerald dappled variation)
float infMeadowPatch = infFbm2( infWPos.xz * 0.055 + vec2( 12.3, 5.1 ) );
float infCloverPatch = infFbm2( infWPos.xz * 0.24 + vec2( 3.1, 17.8 ) );
float infGrassStipple = infNoise2( infWPos.xz * 11.5 );
vec3 infMeadowCol = mix( vec3( 0.058, 0.118, 0.028 ), vec3( 0.152, 0.192, 0.054 ), infMeadowPatch );
infMeadowCol = mix( infMeadowCol, vec3( 0.092, 0.158, 0.038 ), smoothstep( 0.45, 0.78, infCloverPatch ) * 0.45 );
infMeadowCol *= 0.80 + 0.40 * infGrassStipple;
float infMeadowRough = mix( 0.80, 0.95, infMacroB * 0.65 + infGrassStipple * 0.35 );

// Layer 3: Mossy pine forest floor (deep moss + warm needle humus)
float infNeedleMask = smoothstep( 0.40, 0.72, infMacroB );
vec3 infPineCol = mix( vec3( 0.032, 0.078, 0.022 ), vec3( 0.088, 0.056, 0.026 ), infNeedleMask );
infPineCol *= 0.80 + 0.38 * infMicro;
float infPineRough = mix( 0.76, 0.94, infMicro );

// Layer 4: Triplanar stratified cliff rock (crisp sedimentary strata + deep crevice AO)
float infStrataPhase = infWPos.y * 2.35 + infFbm3( infWPos * 0.26 ) * 4.4;
float infStrataBand = 0.5 + 0.5 * sin( infStrataPhase );
float infRockDetail = infFbm3( infWPos * 1.15 );
vec3 infRockCol = mix( vec3( 0.078, 0.086, 0.100 ), vec3( 0.188, 0.168, 0.144 ), infStrataBand * 0.65 + infRockDetail * 0.35 );
float infRockCrevice = smoothstep( 0.20, 0.68, infRockDetail );
infRockCol *= mix( 0.46, 1.14, infRockCrevice );
float infRockRough = mix( 0.58, 0.94, infStrataBand * 0.6 + ( 1.0 - infRockCrevice ) * 0.4 );

// Layer 5: Crisp rocky-ridge alpine snow (clings to ledges & ridges, exposes dark granite on steep faces)
float infSnowLedge = smoothstep( 0.66, 0.84, infWNorm.y + ( infRockDetail - 0.5 ) * 0.28 );
float infSnowElevMask = smoothstep( 14.5, 18.8, infWPos.y + ( infMacroA - 0.5 ) * 3.5 );
infSnowW = clamp( infSnowElevMask * infSnowLedge, 0.0, 1.0 );
// Re-normalize dry weights after crisp snow ledge mask
infDryW = max( 1.0 - infShoreW, 0.0 ) * ( 1.0 - infCliffW ) * ( 1.0 - infSnowW );
infPineW = infDryW * infPineMix;
infMeadowW = infDryW * ( 1.0 - infPineMix );
infWeightSum = max( infShoreW + infCliffW + infSnowW + infPineW + infMeadowW, 0.0001 );
infShoreW /= infWeightSum;
infCliffW /= infWeightSum;
infSnowW /= infWeightSum;
infPineW /= infWeightSum;
infMeadowW /= infWeightSum;

vec3 infSnowCol = mix( vec3( 0.56, 0.64, 0.74 ), vec3( 0.70, 0.75, 0.81 ), infMacroB * 0.65 + infMicro * 0.35 );
float infSnowRough = mix( 0.40, 0.68, infMicro );

vec3 infTerrainAlbedo =
  infShoreCol * infShoreW +
  infMeadowCol * infMeadowW +
  infPineCol * infPineW +
  infRockCol * infCliffW +
  infSnowCol * infSnowW;

// Subtle macro color drift so broad hillsides never look uniform
infTerrainAlbedo *= clamp( 0.88 + infMacroA * 0.24, 0.75, 1.15 );
diffuseColor.rgb *= infTerrainAlbedo;

float infTerrainRoughness =
  infShoreRough * infShoreW +
  infMeadowRough * infMeadowW +
  infPineRough * infPineW +
  infRockRough * infCliffW +
  infSnowRough * infSnowW;

float infTerrainCreviceAo = mix( 1.0, mix( 0.54, 1.0, infRockCrevice ), infCliffW * 0.85 );
`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
{
  float infGrazing = 1.0 - clamp( abs( dot( normalize( infWNorm ), normalize( cameraPosition - infWPos ) ) ), 0.0, 1.0 );
  float infDistAa = smoothstep( 12.0, 110.0, infCamDist );
  float infSpecAaVar = ( infDistAa * 0.045 + infGrazing * infGrazing * 0.03 ) * ( 1.0 - infWetZone * 0.65 );
  roughnessFactor = clamp( sqrt( infTerrainRoughness * infTerrainRoughness + infSpecAaVar ), 0.14, 0.98 );
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  float infNormFade = 1.0 - smoothstep( 24.0, 125.0, infCamDist );
  if ( infNormFade > 0.01 ) {
    float infEps = 0.055;
    float infH0 = infTerrainHeightField( infWPos, infShoreW, infCliffW, infSnowW );
    float infHx = infTerrainHeightField( infWPos + vec3( infEps, 0.0, 0.0 ), infShoreW, infCliffW, infSnowW );
    float infHy = infTerrainHeightField( infWPos + vec3( 0.0, infEps, 0.0 ), infShoreW, infCliffW, infSnowW );
    float infHz = infTerrainHeightField( infWPos + vec3( 0.0, 0.0, infEps ), infShoreW, infCliffW, infSnowW );
    vec3 infWorldGrad = vec3( infHx - infH0, infHy - infH0, infHz - infH0 ) / infEps;
    // Project gradient onto surface tangent plane
    infWorldGrad -= infWNorm * dot( infWorldGrad, infWNorm );
    float infAmp = mix( 0.58, 1.15, max( infCliffW, infShoreW ) ) * infNormFade;
    vec3 infPertWorldN = normalize( infWNorm - infWorldGrad * infAmp );
    vec3 infPertViewN = normalize( ( viewMatrix * vec4( infPertWorldN, 0.0 ) ).xyz );
    normal = normalize( mix( normal, infPertViewN, 0.90 * infNormFade ) );
  }
}`,
      )
      .replace(
        '#include <aomap_fragment>',
        /* glsl */ `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= infTerrainCreviceAo;
reflectedLight.indirectSpecular *= mix( 1.0, infTerrainCreviceAo, 0.5 );`,
      );
  };

  return applyPostMaterialHooks(mat, hooks);
}

/**
 * Creates a weathered alpine granite / limestone material for boulders, plinths, and ruins.
 */
export function createWeatheredStoneMaterial(
  hooks: WorldMaterialHooks = {},
  opts: {
    color?: THREE.ColorRepresentation;
    topMossColor?: THREE.ColorRepresentation;
    slopeThreshold?: number;
    roughness?: number;
    name?: string;
  } = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    name: opts.name ?? 'infinite_weathered_stone',
    color: opts.color ?? '#8b857a',
    roughness: opts.roughness ?? 0.84,
    metalness: 0.02,
  });

  if (hooks.isWebGpu) {
    return mat;
  }

  applySurfaceWeathering(mat, {
    macroVariation: { scale: 0.32, strength: 0.30, roughnessJitter: 0.18 },
    farWeathering: {
      scale: 0.12,
      strength: 0.34,
      warmTint: '#b8a58a',
      coolTint: '#6b7582',
    },
    slopeBlend: {
      topColor: opts.topMossColor ?? '#3f562e',
      topRoughness: 0.92,
      threshold: opts.slopeThreshold ?? 0.7,
      sharpness: 8.5,
    },
    cavityAo: { undersideStrength: 0.54 },
    specularAA: { strength: 1.0 },
  });

  return applyPostMaterialHooks(mat, hooks);
}

/**
 * Polished SSS marble centerpiece material using Stageblock's `polished-marble-sss` recipe.
 */
export function createMarbleRelicMaterial(
  hooks: WorldMaterialHooks = {},
): THREE.MeshPhysicalMaterial {
  const mat = createMaterialRecipe('polished-marble-sss', {
    name: 'infinite_sanctuary_marble',
    color: '#e5dfd2',
    roughness: 0.24,
    clearcoat: 0.42,
    clearcoatRoughness: 0.18,
    subsurface: hooks.isWebGpu
      ? false
      : {
          strength: 0.22,
          power: 2.6,
          color: '#ffd9b3',
          lightDirection: hooks.sunDirection,
        },
  });
  return applyPostMaterialHooks(mat, hooks);
}

/**
 * Architectural glass crystal relic material using Stageblock's `architectural-glass` recipe.
 */
export function createGlassRelicMaterial(
  hooks: WorldMaterialHooks = {},
): THREE.MeshPhysicalMaterial {
  const mat = createMaterialRecipe('architectural-glass', {
    name: 'infinite_sanctuary_glass',
    color: '#d8eeff',
    roughness: 0.05,
    transmission: 0,
    thickness: 0.45,
    ior: 1.52,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.72,
    attenuationColor: '#69c2e8',
    attenuationDistance: 1.6,
    envMapIntensity: 1.85,
  });
  mat.transparent = true;
  mat.opacity = 0.78;
  return applyPostMaterialHooks(mat, hooks);
}

/**
 * Brushed bronze astrolabe trim material reflecting sky / probe IBL.
 */
export function createBronzeTrimMaterial(
  hooks: WorldMaterialHooks = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    name: 'infinite_sanctuary_bronze',
    color: '#b88b4a',
    metalness: 0.88,
    roughness: 0.24,
    envMapIntensity: 1.25,
  });
  return applyPostMaterialHooks(mat, hooks);
}

/**
 * Constructs WebGPU-safe TSL + standard PBR materials when `?renderer=webgpu` is active,
 * strictly isolated from any `onBeforeCompile` GLSL shaders.
 */
export async function createWebGpuMaterials(
  hooks: WorldMaterialHooks = {},
): Promise<WorldMaterialSet> {
  const tslHandles: TslMaterialLike[] = [];
  let terrain: THREE.Material;
  let weatheredStone: THREE.Material;
  let ruinStone: THREE.Material;

  if (hooks.createTslPbrMaterialFn) {
    const terrainTsl = await hooks.createTslPbrMaterialFn({
      name: 'infinite_terrain_tsl',
      color: '#63686f',
      slopeTint: '#55703a',
      weatheringStrength: 0.82,
      weatheringMinHeight: -1.5,
      weatheringMaxHeight: 4.5,
      slopeMin: 0.52,
      slopeMax: 0.82,
      roughness: 0.82,
      weatheredRoughnessBoost: 0.1,
      metalness: 0.0,
    });
    const stoneTsl = await hooks.createTslPbrMaterialFn({
      name: 'infinite_stone_tsl',
      color: '#8b857a',
      slopeTint: '#485d35',
      weatheringStrength: 0.48,
      weatheringMinHeight: -1.0,
      weatheringMaxHeight: 16.0,
      slopeMin: 0.58,
      slopeMax: 0.85,
      roughness: 0.82,
      weatheredRoughnessBoost: 0.1,
      metalness: 0.02,
    });
    const ruinTsl = await hooks.createTslPbrMaterialFn({
      name: 'infinite_ruin_tsl',
      color: '#9e9688',
      slopeTint: '#4e633a',
      weatheringStrength: 0.42,
      roughness: 0.8,
      metalness: 0.02,
    });
    tslHandles.push(terrainTsl, stoneTsl, ruinTsl);
    terrain = terrainTsl.material;
    weatheredStone = stoneTsl.material;
    ruinStone = ruinTsl.material;
  } else {
    terrain = new THREE.MeshStandardMaterial({
      name: 'infinite_terrain_webgpu_fallback',
      color: '#55703a',
      roughness: 0.88,
      metalness: 0.0,
    });
    weatheredStone = new THREE.MeshStandardMaterial({
      name: 'infinite_stone_webgpu_fallback',
      color: '#8b857a',
      roughness: 0.84,
      metalness: 0.02,
    });
    ruinStone = new THREE.MeshStandardMaterial({
      name: 'infinite_ruin_webgpu_fallback',
      color: '#9e9688',
      roughness: 0.8,
      metalness: 0.02,
    });
  }

  const webgpuHooks: WorldMaterialHooks = { ...hooks, isWebGpu: true };
  const marbleRelic = createMarbleRelicMaterial(webgpuHooks);
  const glassRelic = createGlassRelicMaterial(webgpuHooks);
  const bronzeTrim = createBronzeTrimMaterial(webgpuHooks);

  return {
    terrain,
    weatheredStone,
    ruinStone,
    marbleRelic,
    glassRelic,
    bronzeTrim,
    dispose() {
      for (const h of tslHandles) h.dispose();
      if (tslHandles.length === 0) {
        terrain.dispose();
        weatheredStone.dispose();
        ruinStone.dispose();
      }
      marbleRelic.dispose();
      glassRelic.dispose();
      bronzeTrim.dispose();
    },
  };
}

export async function createWorldMaterials(
  hooks: WorldMaterialHooks = {},
): Promise<WorldMaterialSet> {
  if (hooks.isWebGpu) {
    return createWebGpuMaterials(hooks);
  }

  const terrain = createTerrainMaterial(hooks);
  const weatheredStone = createWeatheredStoneMaterial(hooks, {
    name: 'infinite_boulder_stone',
    color: '#7c7870',
    topMossColor: '#485d35',
    slopeThreshold: 0.68,
    roughness: 0.86,
  });
  const ruinStone = createWeatheredStoneMaterial(hooks, {
    name: 'infinite_ruin_stone',
    color: '#9c9485',
    topMossColor: '#4f643c',
    slopeThreshold: 0.74,
    roughness: 0.8,
  });
  const marbleRelic = createMarbleRelicMaterial(hooks);
  const glassRelic = createGlassRelicMaterial(hooks);
  const bronzeTrim = createBronzeTrimMaterial(hooks);

  return {
    terrain,
    weatheredStone,
    ruinStone,
    marbleRelic,
    glassRelic,
    bronzeTrim,
    dispose() {
      terrain.dispose();
      weatheredStone.dispose();
      ruinStone.dispose();
      marbleRelic.dispose();
      glassRelic.dispose();
      bronzeTrim.dispose();
    },
  };
}
