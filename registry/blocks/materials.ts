import * as THREE from 'three';
import { appendShaderHook } from './shaderHook';

export type MaterialRecipeKind =
  | 'glazed-candy'
  | 'gummy'
  | 'hard-candy'
  | 'frosting'
  | 'cotton-candy'
  | 'sugar-sparkle'
  | 'metallic-foil'
  | 'architectural-glass'
  | 'frosted-glass'
  | 'polished-marble-sss'
  | 'weathered-concrete'
  | 'painted-steel'
  | 'galvanized-metal'
  | 'aged-timber'
  | 'wet-asphalt'
  | 'rusted-iron';

export interface SubsurfaceWrapOptions {
  /** Subsurface scatter tint color (defaults to a warm shifted variant of the material color). */
  color?: THREE.ColorRepresentation;
  /** Scattering wrap intensity (`0..2`, default `0.45`). */
  strength?: number;
  /** Backlit view-exponent sharpness (default `2.6`). */
  power?: number;
  /** Optional coupled sun/key direction vector (defaults to normalized `(0.45, 0.72, 0.52)`). */
  lightDirection?: THREE.Vector3;
}

export interface SugarSparkleOptions {
  /** World-space crystal flake density in cells per meter (default `48`). */
  density?: number;
  /** Sparkle glint intensity multiplier (default `1.6`). */
  strength?: number;
  /** Sparkle tint color (default `#fff8e8`). */
  color?: THREE.ColorRepresentation;
  /** Sharpness exponent controlling flake rarity (`12..120`, default `48`). */
  sharpness?: number;
}

export interface MaterialRecipeOptions {
  color?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transmission?: number;
  thickness?: number;
  ior?: number;
  attenuationColor?: THREE.ColorRepresentation;
  attenuationDistance?: number;
  sheen?: number;
  sheenRoughness?: number;
  sheenColor?: THREE.ColorRepresentation;
  iridescence?: number;
  iridescenceIOR?: number;
  envMapIntensity?: number;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: number | [number, number];
  side?: THREE.Side;
  name?: string;
  /** Optional subsurface scatter override (`false` disables recipe default SSS wrap). */
  subsurface?: boolean | SubsurfaceWrapOptions;
  /** Optional sugar glitter micro-flake override (`false` disables recipe default sparkle). */
  sparkle?: boolean | SugarSparkleOptions;
}

function injectSharedWorldVaryings(shader: THREE.WebGLProgramParametersWithUniforms): void {
  if (shader.vertexShader.includes('vSbMatWorldPos')) return;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vSbMatWorldPos;
varying vec3 vSbMatWorldNormal;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
{
  vec4 sbMatWp = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    sbMatWp = batchingMatrix * sbMatWp;
  #endif
  #ifdef USE_INSTANCING
    sbMatWp = instanceMatrix * sbMatWp;
  #endif
  sbMatWp = modelMatrix * sbMatWp;
  vSbMatWorldPos = sbMatWp.xyz;

  vec3 sbMatOn = objectNormal;
  #ifdef USE_BATCHING
    sbMatOn = mat3( batchingMatrix ) * sbMatOn;
  #endif
  #ifdef USE_INSTANCING
    sbMatOn = mat3( instanceMatrix ) * sbMatOn;
  #endif
  vSbMatWorldNormal = normalize( mat3( modelMatrix ) * sbMatOn );
}`,
    );

  if (!shader.fragmentShader.includes('varying vec3 vSbMatWorldPos;')) {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
varying vec3 vSbMatWorldPos;
varying vec3 vSbMatWorldNormal;`,
    );
  }
}

/**
 * Adds view- and key-light-coupled subsurface scattering wrap glow to any
 * `MeshStandardMaterial` or `MeshPhysicalMaterial` (ideal for gummies, wax,
 * frosting, cotton candy, jade, skin-like props, and warm marble).
 */
export function applySubsurfaceWrap<
  T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
>(material: T, opts: SubsurfaceWrapOptions = {}): T {
  const sssColor = new THREE.Color(
    opts.color ?? material.color.clone().offsetHSL(0.01, 0.12, 0.12),
  );
  const strength = THREE.MathUtils.clamp(opts.strength ?? 0.45, 0, 2.5);
  const power = Math.max(0.5, opts.power ?? 2.6);
  const lightDir = (opts.lightDirection ?? new THREE.Vector3(0.45, 0.72, 0.52))
    .clone()
    .normalize();

  const uniforms = {
    uSbSssColor: { value: sssColor },
    uSbSssStrength: { value: strength },
    uSbSssPower: { value: power },
    uSbSssLightDir: { value: lightDir },
  };

  appendShaderHook(material, 'sb_mat_sss_v1', (shader) => {
    injectSharedWorldVaryings(shader);
    Object.assign(shader.uniforms, uniforms);

    if (!shader.fragmentShader.includes('uniform vec3 uSbSssColor;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSbSssColor;
uniform float uSbSssStrength;
uniform float uSbSssPower;
uniform vec3 uSbSssLightDir;`,
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
{
  vec3 sbSssN = normalize( vSbMatWorldNormal );
  vec3 sbSssV = normalize( cameraPosition - vSbMatWorldPos );
  vec3 sbSssL = normalize( uSbSssLightDir );
  vec3 sbSssH = normalize( sbSssL + sbSssN * 0.45 );
  float sbBackScatter = pow( clamp( dot( sbSssV, -sbSssH ), 0.0, 1.0 ), uSbSssPower );
  float sbWrap = pow( clamp( ( dot( sbSssN, sbSssL ) + 0.55 ) / 1.55, 0.0, 1.0 ), 1.4 );
  float sbRim = pow( 1.0 - clamp( abs( dot( sbSssN, sbSssV ) ), 0.0, 1.0 ), 2.2 );
  totalEmissiveRadiance += uSbSssColor * uSbSssStrength * ( sbBackScatter * 0.85 + sbWrap * 0.18 + sbRim * 0.24 );
}`,
    );
  });

  material.userData.stageblockSss = uniforms;
  return material;
}

/**
 * Injects world-space micro-crystal glitter / sugar sparkle specular glints into any
 * `MeshStandardMaterial` or `MeshPhysicalMaterial` (sugar-coated gumdrops, snow crystals,
 * metallic car flakes, mica stone).
 */
export function applySugarSparkle<
  T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
>(material: T, opts: SugarSparkleOptions = {}): T {
  const density = Math.max(4, opts.density ?? 48);
  const strength = THREE.MathUtils.clamp(opts.strength ?? 1.6, 0, 6);
  const color = new THREE.Color(opts.color ?? '#fff8e8');
  const sharpness = Math.max(6, Math.min(180, opts.sharpness ?? 48));

  const uniforms = {
    uSbSparkleDensity: { value: density },
    uSbSparkleStrength: { value: strength },
    uSbSparkleColor: { value: color },
    uSbSparkleSharpness: { value: sharpness },
  };

  appendShaderHook(material, 'sb_mat_sparkle_v1', (shader) => {
    injectSharedWorldVaryings(shader);
    Object.assign(shader.uniforms, uniforms);

    if (!shader.fragmentShader.includes('uniform float uSbSparkleDensity;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
uniform float uSbSparkleDensity;
uniform float uSbSparkleStrength;
uniform vec3 uSbSparkleColor;
uniform float uSbSparkleSharpness;
vec3 sbSparkleHash33( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.xxy + p.yxx ) * p.zyx );
}`,
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
{
  vec3 sbSpCell = floor( vSbMatWorldPos * uSbSparkleDensity );
  vec3 sbSpRand = sbSparkleHash33( sbSpCell ) * 2.0 - 1.0;
  vec3 sbSpN = normalize( normalize( vSbMatWorldNormal ) + sbSpRand * 0.65 );
  vec3 sbSpV = normalize( cameraPosition - vSbMatWorldPos );
  float sbDistFade = 1.0 - smoothstep( 12.0, 52.0, length( cameraPosition - vSbMatWorldPos ) );
  float sbSpGlint = pow( max( dot( sbSpN, sbSpV ), 0.0 ), uSbSparkleSharpness );
  float sbSpGate = step( 0.35, fract( sbSpRand.x * 17.3 + sbSpRand.y * 9.7 ) );
  totalEmissiveRadiance += uSbSparkleColor * sbSpGlint * sbSpGate * uSbSparkleStrength * sbDistFade;
}`,
    );
  });

  material.userData.stageblockSparkle = uniforms;
  return material;
}

/**
 * Creates a calibrated `THREE.MeshPhysicalMaterial` for stylized worlds, confectionery,
 * glass, iridescent foil, or architectural marble — with optional shader-driven SSS wrap
 * and world-space sugar/crystal micro-flake sparkles.
 */
export function createMaterialRecipe(
  recipe: MaterialRecipeKind,
  opts: MaterialRecipeOptions = {},
): THREE.MeshPhysicalMaterial {
  const normalScaleVec =
    opts.normalScale === undefined
      ? undefined
      : Array.isArray(opts.normalScale)
        ? new THREE.Vector2(opts.normalScale[0], opts.normalScale[1])
        : new THREE.Vector2(opts.normalScale, opts.normalScale);

  const defaultsByRecipe: Record<
    MaterialRecipeKind,
    {
      params: THREE.MeshPhysicalMaterialParameters;
      sss?: SubsurfaceWrapOptions;
      sparkle?: SugarSparkleOptions;
    }
  > = {
    'glazed-candy': {
      params: {
        color: '#ff4f87',
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.25,
      },
      sss: { strength: 0.2, power: 3.0 },
    },
    gummy: {
      params: {
        color: '#ff6b4a',
        roughness: 0.14,
        metalness: 0.0,
        transmission: 0.72,
        thickness: 1.2,
        ior: 1.44,
        attenuationColor: new THREE.Color('#ff3e2d'),
        attenuationDistance: 1.1,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.15,
      },
      sss: { strength: 0.58, power: 2.2 },
    },
    'hard-candy': {
      params: {
        color: '#59d2ff',
        roughness: 0.06,
        metalness: 0.0,
        transmission: 0.86,
        thickness: 0.9,
        ior: 1.52,
        attenuationColor: new THREE.Color('#2fb4ff'),
        attenuationDistance: 1.35,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.3,
      },
    },
    frosting: {
      params: {
        color: '#fff4f7',
        roughness: 0.58,
        metalness: 0.0,
        sheen: 0.75,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color('#ffe0eb'),
        envMapIntensity: 0.95,
      },
      sss: { strength: 0.24, power: 2.8, color: '#ffd9e6' },
    },
    'cotton-candy': {
      params: {
        color: '#ff9fd0',
        roughness: 0.92,
        metalness: 0.0,
        sheen: 1.0,
        sheenRoughness: 0.45,
        sheenColor: new THREE.Color('#ffdff0'),
        envMapIntensity: 0.9,
      },
      sss: { strength: 0.62, power: 1.9, color: '#ffc2e2' },
    },
    'sugar-sparkle': {
      params: {
        color: '#a865ff',
        roughness: 0.42,
        metalness: 0.05,
        clearcoat: 0.35,
        clearcoatRoughness: 0.28,
        envMapIntensity: 1.1,
      },
      sss: { strength: 0.28, power: 2.5 },
      sparkle: { density: 52, strength: 1.85, color: '#fffaf0', sharpness: 44 },
    },
    'metallic-foil': {
      params: {
        color: '#ffd166',
        roughness: 0.22,
        metalness: 0.94,
        iridescence: 0.65,
        iridescenceIOR: 1.35,
        clearcoat: 0.5,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.25,
      },
    },
    'architectural-glass': {
      params: {
        color: '#f2f8ff',
        roughness: 0.04,
        metalness: 0.0,
        transmission: 0.94,
        thickness: 0.08,
        ior: 1.5,
        clearcoat: 0.6,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.2,
      },
    },
    'frosted-glass': {
      params: {
        color: '#e8f1f7',
        roughness: 0.34,
        metalness: 0.0,
        transmission: 0.78,
        thickness: 0.18,
        ior: 1.48,
        envMapIntensity: 1.0,
      },
    },
    'polished-marble-sss': {
      params: {
        color: '#f1ebe1',
        roughness: 0.24,
        metalness: 0.0,
        clearcoat: 0.35,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.0,
      },
      sss: { strength: 0.2, power: 2.8, color: '#ffe6cb' },
    },
    'weathered-concrete': {
      params: {
        color: '#aba59a',
        roughness: 0.88,
        metalness: 0.0,
        envMapIntensity: 0.85,
      },
    },
    'painted-steel': {
      params: {
        color: '#737d87',
        roughness: 0.48,
        metalness: 0.42,
        clearcoat: 0.16,
        clearcoatRoughness: 0.42,
        envMapIntensity: 1.05,
      },
    },
    'galvanized-metal': {
      params: {
        color: '#b9b8b2',
        roughness: 0.46,
        metalness: 0.68,
        envMapIntensity: 1.15,
      },
    },
    'aged-timber': {
      params: {
        color: '#8f7d69',
        roughness: 0.84,
        metalness: 0.0,
        sheen: 0.18,
        sheenRoughness: 0.85,
        sheenColor: new THREE.Color('#c8bca8'),
        envMapIntensity: 0.85,
      },
    },
    'wet-asphalt': {
      params: {
        color: '#2c2e33',
        roughness: 0.32,
        metalness: 0.0,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.2,
      },
    },
    'rusted-iron': {
      params: {
        color: '#6e4532',
        roughness: 0.82,
        metalness: 0.35,
        envMapIntensity: 0.9,
      },
    },
  };

  const base = defaultsByRecipe[recipe];
  const color = opts.color !== undefined ? new THREE.Color(opts.color) : new THREE.Color(base.params.color ?? '#ffffff');
  const attenuationColor =
    opts.attenuationColor !== undefined
      ? new THREE.Color(opts.attenuationColor)
      : base.params.attenuationColor instanceof THREE.Color
        ? base.params.attenuationColor.clone()
        : undefined;
  const sheenColor =
    opts.sheenColor !== undefined
      ? new THREE.Color(opts.sheenColor)
      : base.params.sheenColor instanceof THREE.Color
        ? base.params.sheenColor.clone()
        : undefined;

  const mat = new THREE.MeshPhysicalMaterial({
    ...base.params,
    name: opts.name ?? `stageblock_recipe_${recipe}`,
    color,
    ...(opts.roughness !== undefined ? { roughness: opts.roughness } : {}),
    ...(opts.metalness !== undefined ? { metalness: opts.metalness } : {}),
    ...(opts.clearcoat !== undefined ? { clearcoat: opts.clearcoat } : {}),
    ...(opts.clearcoatRoughness !== undefined ? { clearcoatRoughness: opts.clearcoatRoughness } : {}),
    ...(opts.transmission !== undefined ? { transmission: opts.transmission } : {}),
    ...(opts.thickness !== undefined ? { thickness: opts.thickness } : {}),
    ...(opts.ior !== undefined ? { ior: opts.ior } : {}),
    ...(attenuationColor !== undefined ? { attenuationColor } : {}),
    ...(opts.attenuationDistance !== undefined ? { attenuationDistance: opts.attenuationDistance } : {}),
    ...(opts.sheen !== undefined ? { sheen: opts.sheen } : {}),
    ...(opts.sheenRoughness !== undefined ? { sheenRoughness: opts.sheenRoughness } : {}),
    ...(sheenColor !== undefined ? { sheenColor } : {}),
    ...(opts.iridescence !== undefined ? { iridescence: opts.iridescence } : {}),
    ...(opts.iridescenceIOR !== undefined ? { iridescenceIOR: opts.iridescenceIOR } : {}),
    ...(opts.envMapIntensity !== undefined ? { envMapIntensity: opts.envMapIntensity } : {}),
    ...(opts.map !== undefined ? { map: opts.map } : {}),
    ...(opts.normalMap !== undefined ? { normalMap: opts.normalMap } : {}),
    ...(normalScaleVec !== undefined ? { normalScale: normalScaleVec } : {}),
    ...(opts.side !== undefined ? { side: opts.side } : {}),
  });

  if (opts.subsurface !== false && (opts.subsurface || base.sss)) {
    const sssCfg = typeof opts.subsurface === 'object' ? opts.subsurface : (base.sss ?? {});
    applySubsurfaceWrap(mat, {
      ...base.sss,
      ...sssCfg,
      color: sssCfg.color ?? base.sss?.color ?? color.clone().offsetHSL(0.01, 0.14, 0.12),
    });
  }

  if (opts.sparkle !== false && (opts.sparkle || base.sparkle)) {
    const spCfg = typeof opts.sparkle === 'object' ? opts.sparkle : (base.sparkle ?? {});
    applySugarSparkle(mat, { ...base.sparkle, ...spCfg });
  }

  return mat;
}

export type ProceduralPbrPattern =
  | 'fbm'
  | 'ridged'
  | 'voronoi'
  | 'bricks'
  | 'tiles'
  | 'wood'
  | 'brushed'
  | 'fabric';

export interface ProceduralPbrMapsOptions {
  /** Procedural tileable pattern kind (default `'fbm'`). */
  pattern?: ProceduralPbrPattern;
  /** Square texture resolution in pixels, clamped to `[32, 1024]` (default `256`). */
  size?: number;
  /** Deterministic PRNG seed (default `1337`). */
  seed?: number;
  /** Integer tile frequency across `[0, 1]` UV domain for seamless toroidal tiling (default `4`). */
  scale?: number;
  /** FBM/ridged octave count in `[1, 6]` (default `4`). */
  octaves?: number;
  /** Low-height / crevice albedo color (default `'#6a6660'`). */
  colorA?: THREE.ColorRepresentation;
  /** High-height / surface albedo color (default `'#b8b2a8'`). */
  colorB?: THREE.ColorRepresentation;
  /** `[minRoughness, maxRoughness]` range across surface (default `[0.45, 0.85]`). */
  roughnessRange?: [number, number];
  /** Sobel tangent-space normal relief strength in `[0.1, 8.0]` (default `2.2`). */
  normalStrength?: number;
  /** Crevice ambient occlusion darkening strength in `[0, 1]` (default `0.65`). */
  aoStrength?: number;
  /** UV repeat applied to all generated maps (default `1`). */
  repeat?: number | [number, number];
  /** Anisotropic filtering level (default `4`). */
  anisotropy?: number;
}

export interface ProceduralPbrMapsHandle {
  readonly pattern: ProceduralPbrPattern;
  readonly size: number;
  /** Seamless sRGB albedo `DataTexture`. */
  readonly map: THREE.DataTexture;
  /** Seamless linear tangent-space Sobel normal `DataTexture`. */
  readonly normalMap: THREE.DataTexture;
  /** Seamless linear roughness `DataTexture`. */
  readonly roughnessMap: THREE.DataTexture;
  /** Seamless linear crevice ambient occlusion `DataTexture`. */
  readonly aoMap: THREE.DataTexture;
  /** Seamless linear heightfield `DataTexture` (compatible with `weathering.ts` `parallax` POM). */
  readonly heightMap: THREE.DataTexture;
  /** Bind generated PBR maps onto any `MeshStandardMaterial` or `MeshPhysicalMaterial`. */
  applyTo<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
    material: T,
    opts?: { normalScale?: number | [number, number]; aoMapIntensity?: number; roughness?: number },
  ): T;
  dispose(): void;
}

function pbrWrapInt(v: number, period: number): number {
  const m = v % period;
  return m < 0 ? m + period : m;
}

function pbrHash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function pbrTileNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const x0 = pbrWrapInt(ix, period);
  const x1 = pbrWrapInt(ix + 1, period);
  const y0 = pbrWrapInt(iy, period);
  const y1 = pbrWrapInt(iy + 1, period);

  const a = pbrHash2(x0, y0, seed);
  const b = pbrHash2(x1, y0, seed);
  const c = pbrHash2(x0, y1, seed);
  const d = pbrHash2(x1, y1, seed);

  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function pbrTileNoiseAniso(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const px = Math.max(1, Math.round(periodX));
  const py = Math.max(1, Math.round(periodY));
  const gx = u * px;
  const gy = v * py;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const x0 = pbrWrapInt(ix, px);
  const x1 = pbrWrapInt(ix + 1, px);
  const y0 = pbrWrapInt(iy, py);
  const y1 = pbrWrapInt(iy + 1, py);

  const a = pbrHash2(x0, y0, seed);
  const b = pbrHash2(x1, y0, seed);
  const c = pbrHash2(x0, y1, seed);
  const d = pbrHash2(x1, y1, seed);

  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function pbrTileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = Math.max(1, Math.round(basePeriod));
  for (let o = 0; o < octaves; o++) {
    sum += pbrTileNoise(u, v, period, seed + o * 97) * amp;
    norm += amp;
    period *= 2;
    amp *= 0.5;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function pbrTileRidged(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = Math.max(1, Math.round(basePeriod));
  for (let o = 0; o < octaves; o++) {
    const n = pbrTileNoise(u, v, period, seed + o * 131);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += r * r * amp;
    norm += amp;
    period *= 2;
    amp *= 0.5;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function pbrTileVoronoi(u: number, v: number, cells: number, seed: number): { edge: number; cellId: number } {
  const gx = u * cells;
  const gy = v * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let d1 = 1e9;
  let d2 = 1e9;
  let bestId = 0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = pbrWrapInt(ix + ox, cells);
      const cy = pbrWrapInt(iy + oy, cells);
      const jx = pbrHash2(cx, cy, seed + 17) * 0.8 + 0.1;
      const jy = pbrHash2(cx, cy, seed + 53) * 0.8 + 0.1;
      const px = ix + ox + jx;
      const py = iy + oy + jy;
      const dx = px - gx;
      const dy = py - gy;
      const dist = Math.hypot(dx, dy);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        bestId = pbrHash2(cx, cy, seed + 109);
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  const edge = THREE.MathUtils.clamp((d2 - d1) * 2.2, 0, 1);
  return { edge, cellId: bestId };
}

function configureProceduralTexture(
  tex: THREE.DataTexture,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
  srgb: boolean,
): THREE.DataTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Synthesizes deterministic, 100% seamless toroidal tileable PBR texture maps
 * (`map`, `normalMap`, `roughnessMap`, `aoMap`, `heightMap`) on CPU `DataTexture`s with
 * zero external dependencies or API keys — ideal for any custom world vibe offline or as
 * relief/micro-detail maps alongside `applySurfaceWeathering({ parallax, puddles })`.
 */
export function createProceduralPbrMaps(
  opts: ProceduralPbrMapsOptions = {},
): ProceduralPbrMapsHandle {
  const pattern: ProceduralPbrPattern = opts.pattern ?? 'fbm';
  const size = THREE.MathUtils.clamp(Math.round(opts.size ?? 256), 32, 1024);
  const seed = Math.round(opts.seed ?? 1337);
  const scale = Math.max(1, Math.round(opts.scale ?? 4));
  const octaves = THREE.MathUtils.clamp(Math.round(opts.octaves ?? 4), 1, 6);
  const colorA = new THREE.Color(opts.colorA ?? '#6a6660');
  const colorB = new THREE.Color(opts.colorB ?? '#b8b2a8');
  const roughMin = THREE.MathUtils.clamp(opts.roughnessRange?.[0] ?? 0.45, 0.04, 1.0);
  const roughMax = THREE.MathUtils.clamp(opts.roughnessRange?.[1] ?? 0.85, roughMin, 1.0);
  const normalStrength = THREE.MathUtils.clamp(opts.normalStrength ?? 2.2, 0.1, 8.0);
  const aoStrength = THREE.MathUtils.clamp(opts.aoStrength ?? 0.65, 0, 1);
  const anisotropy = Math.max(1, Math.round(opts.anisotropy ?? 4));
  const [repeatX, repeatY] = Array.isArray(opts.repeat)
    ? [opts.repeat[0], opts.repeat[1]]
    : [opts.repeat ?? 1, opts.repeat ?? 1];

  const pixelCount = size * size;
  const heights = new Float32Array(pixelCount);
  const tintFactor = new Float32Array(pixelCount);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      let h = 0.5;
      let tint = 0.5;

      switch (pattern) {
        case 'ridged': {
          h = pbrTileRidged(u, v, scale, octaves, seed);
          tint = h;
          break;
        }
        case 'voronoi': {
          const { edge, cellId } = pbrTileVoronoi(u, v, scale, seed);
          const grain = pbrTileFbm(u, v, scale * 2, Math.min(3, octaves), seed + 401);
          const bevel = THREE.MathUtils.smoothstep(edge, 0.02, 0.28);
          h = THREE.MathUtils.clamp(bevel * (0.72 + grain * 0.28), 0, 1);
          tint = THREE.MathUtils.clamp(bevel * (0.35 + cellId * 0.5 + grain * 0.15), 0, 1);
          break;
        }
        case 'bricks': {
          const rows = Math.max(2, scale * 2);
          const cols = Math.max(1, scale);
          const rowF = v * rows;
          const rowIdx = Math.floor(rowF);
          const rowLocal = rowF - rowIdx;
          const stagger = (rowIdx & 1) === 1 ? 0.5 : 0.0;
          const colF = (u * cols + stagger) % cols;
          const colIdx = Math.floor(colF);
          const colLocal = colF - colIdx;
          const mortarY = 0.08;
          const mortarX = 0.04;
          const maskY =
            THREE.MathUtils.smoothstep(rowLocal, 0, mortarY) *
            (1 - THREE.MathUtils.smoothstep(rowLocal, 1 - mortarY, 1));
          const maskX =
            THREE.MathUtils.smoothstep(colLocal, 0, mortarX) *
            (1 - THREE.MathUtils.smoothstep(colLocal, 1 - mortarX, 1));
          const brickMask = maskX * maskY;
          const brickVar = pbrHash2(colIdx, pbrWrapInt(rowIdx, rows), seed + 77);
          const surfaceGrain = pbrTileFbm(u, v, scale * 3, Math.min(3, octaves), seed + 211);
          h = THREE.MathUtils.clamp(0.12 + brickMask * (0.68 + surfaceGrain * 0.2), 0, 1);
          tint = THREE.MathUtils.clamp(
            0.15 * (1 - brickMask) + brickMask * (0.35 + brickVar * 0.45 + surfaceGrain * 0.2),
            0,
            1,
          );
          break;
        }
        case 'tiles': {
          const grid = Math.max(1, scale);
          const gx = u * grid;
          const gy = v * grid;
          const ix = Math.floor(gx);
          const iy = Math.floor(gy);
          const fx = gx - ix;
          const fy = gy - iy;
          const seam = 0.045;
          const mx =
            THREE.MathUtils.smoothstep(fx, 0, seam) *
            (1 - THREE.MathUtils.smoothstep(fx, 1 - seam, 1));
          const my =
            THREE.MathUtils.smoothstep(fy, 0, seam) *
            (1 - THREE.MathUtils.smoothstep(fy, 1 - seam, 1));
          const tileMask = mx * my;
          const tileVar = pbrHash2(ix, iy, seed + 307);
          const micro = pbrTileFbm(u, v, grid * 2, Math.min(3, octaves), seed + 523);
          h = THREE.MathUtils.clamp(0.14 + tileMask * (0.72 + micro * 0.14), 0, 1);
          tint = THREE.MathUtils.clamp(
            0.1 * (1 - tileMask) + tileMask * (0.4 + tileVar * 0.38 + micro * 0.22),
            0,
            1,
          );
          break;
        }
        case 'wood': {
          const planks = Math.max(1, scale);
          const px = u * planks;
          const plankIdx = Math.floor(px);
          const plankLocal = px - plankIdx;
          const seam =
            THREE.MathUtils.smoothstep(plankLocal, 0, 0.03) *
            (1 - THREE.MathUtils.smoothstep(plankLocal, 0.97, 1));
          const warp = pbrTileFbm(u, v, scale, Math.min(3, octaves), seed + 61) * 0.65;
          const rings = 0.5 + 0.5 * Math.sin((u * scale * 6 + warp * 4.5 + plankIdx * 1.7) * Math.PI * 2);
          const fiber = pbrTileNoise(u, v, scale * 8, seed + 173);
          const plankVar = pbrHash2(plankIdx, 0, seed + 911);
          h = THREE.MathUtils.clamp(0.15 + seam * (0.45 + rings * 0.25 + fiber * 0.15), 0, 1);
          tint = THREE.MathUtils.clamp(
            0.12 * (1 - seam) + seam * (0.28 + rings * 0.36 + plankVar * 0.24 + fiber * 0.12),
            0,
            1,
          );
          break;
        }
        case 'brushed': {
          const streak = pbrTileFbm(u, v, scale, Math.min(3, octaves), seed + 29);
          const fine = pbrTileNoise(u, v, Math.min(size / 2, scale * 16), seed + 443);
          const periodY = Math.max(4, scale * 8);
          const periodX = Math.max(1, Math.round(periodY * 0.25));
          const aniso = pbrTileNoiseAniso(u, v, periodX, periodY, seed + 677);
          h = THREE.MathUtils.clamp(0.32 + aniso * 0.45 + fine * 0.15 + streak * 0.08, 0, 1);
          tint = THREE.MathUtils.clamp(0.25 + aniso * 0.5 + streak * 0.25, 0, 1);
          break;
        }
        case 'fabric': {
          const threads = Math.max(4, scale * 4);
          const wx = Math.sin(u * threads * Math.PI * 2);
          const wy = Math.sin(v * threads * Math.PI * 2);
          const overUnder = Math.sin((u * threads + v * threads) * Math.PI) >= 0 ? 1 : 0;
          const weave = overUnder ? 0.5 + 0.5 * wx : 0.5 + 0.5 * wy;
          const fuzz = pbrTileNoise(u, v, Math.min(size / 2, threads * 2), seed + 809);
          h = THREE.MathUtils.clamp(0.2 + weave * 0.65 + fuzz * 0.15, 0, 1);
          tint = THREE.MathUtils.clamp(0.25 + weave * 0.55 + fuzz * 0.2, 0, 1);
          break;
        }
        case 'fbm':
        default: {
          h = pbrTileFbm(u, v, scale, octaves, seed);
          tint = h;
          break;
        }
      }

      heights[idx] = h;
      tintFactor[idx] = tint;
    }
  }

  const albedoData = new Uint8Array(pixelCount * 4);
  const normalData = new Uint8Array(pixelCount * 4);
  const roughData = new Uint8Array(pixelCount * 4);
  const aoData = new Uint8Array(pixelCount * 4);
  const heightData = new Uint8Array(pixelCount * 4);

  const tmpColor = new THREE.Color();
  const sampleH = (sx: number, sy: number): number =>
    heights[pbrWrapInt(sy, size) * size + pbrWrapInt(sx, size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p4 = idx * 4;
      const h = heights[idx];
      const t = tintFactor[idx];

      // 1. Albedo (encode linear THREE.Color to sRGB byte values for SRGBColorSpace DataTexture)
      tmpColor.copy(colorA).lerp(colorB, t).convertLinearToSRGB();
      albedoData[p4] = Math.round(THREE.MathUtils.clamp(tmpColor.r, 0, 1) * 255);
      albedoData[p4 + 1] = Math.round(THREE.MathUtils.clamp(tmpColor.g, 0, 1) * 255);
      albedoData[p4 + 2] = Math.round(THREE.MathUtils.clamp(tmpColor.b, 0, 1) * 255);
      albedoData[p4 + 3] = 255;

      // 2. Sobel tangent-space normal map (toroidal wrap -> zero seam artifacts)
      const tl = sampleH(x - 1, y - 1);
      const tc = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const ml = sampleH(x - 1, y);
      const mr = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const bc = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dX = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * normalStrength;
      const dY = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * normalStrength;
      const invLen = 1 / Math.hypot(-dX, -dY, 1.0);
      const nx = -dX * invLen;
      const ny = -dY * invLen;
      const nz = invLen;

      normalData[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;

      // 3. Roughness map (crevices rougher, raised worn spots smoother)
      const rVal = THREE.MathUtils.lerp(roughMax, roughMin, h);
      const rByte = Math.round(THREE.MathUtils.clamp(rVal, 0, 1) * 255);
      roughData[p4] = rByte;
      roughData[p4 + 1] = rByte;
      roughData[p4 + 2] = rByte;
      roughData[p4 + 3] = 255;

      // 4. Crevice Ambient Occlusion (local concavity vs 3x3 neighborhood average)
      const localAvg = (tl + tc + tr + ml + mr + bl + bc + br) / 8;
      const cavity = THREE.MathUtils.clamp((localAvg - h) * 3.5 + (1 - h) * 0.35, 0, 1);
      const aoVal = THREE.MathUtils.clamp(1 - cavity * aoStrength, 0.15, 1);
      const aoByte = Math.round(aoVal * 255);
      aoData[p4] = aoByte;
      aoData[p4 + 1] = aoByte;
      aoData[p4 + 2] = aoByte;
      aoData[p4 + 3] = 255;

      // 5. Height map
      const hByte = Math.round(THREE.MathUtils.clamp(h, 0, 1) * 255);
      heightData[p4] = hByte;
      heightData[p4 + 1] = hByte;
      heightData[p4 + 2] = hByte;
      heightData[p4 + 3] = 255;
    }
  }

  const map = configureProceduralTexture(
    new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat),
    repeatX,
    repeatY,
    anisotropy,
    true,
  );
  map.name = `stageblock_proc_${pattern}_albedo`;

  const normalMap = configureProceduralTexture(
    new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat),
    repeatX,
    repeatY,
    anisotropy,
    false,
  );
  normalMap.name = `stageblock_proc_${pattern}_normal`;

  const roughnessMap = configureProceduralTexture(
    new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat),
    repeatX,
    repeatY,
    anisotropy,
    false,
  );
  roughnessMap.name = `stageblock_proc_${pattern}_roughness`;

  const aoMap = configureProceduralTexture(
    new THREE.DataTexture(aoData, size, size, THREE.RGBAFormat),
    repeatX,
    repeatY,
    anisotropy,
    false,
  );
  aoMap.name = `stageblock_proc_${pattern}_ao`;

  const heightMap = configureProceduralTexture(
    new THREE.DataTexture(heightData, size, size, THREE.RGBAFormat),
    repeatX,
    repeatY,
    anisotropy,
    false,
  );
  heightMap.name = `stageblock_proc_${pattern}_height`;

  let disposed = false;

  return {
    pattern,
    size,
    map,
    normalMap,
    roughnessMap,
    aoMap,
    heightMap,
    applyTo<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
      material: T,
      applyOpts: { normalScale?: number | [number, number]; aoMapIntensity?: number; roughness?: number } = {},
    ): T {
      material.map = map;
      material.normalMap = normalMap;
      material.roughnessMap = roughnessMap;
      material.aoMap = aoMap;
      // Ensure aoMap reads from uv0 by default so procedural geometries work without uv1
      if ('channel' in aoMap) {
        (aoMap as THREE.Texture & { channel: number }).channel = 0;
      }
      material.roughness = applyOpts.roughness ?? 1.0;
      if (applyOpts.normalScale !== undefined) {
        if (Array.isArray(applyOpts.normalScale)) {
          material.normalScale.set(applyOpts.normalScale[0], applyOpts.normalScale[1]);
        } else {
          material.normalScale.set(applyOpts.normalScale, applyOpts.normalScale);
        }
      }
      if (applyOpts.aoMapIntensity !== undefined) {
        material.aoMapIntensity = applyOpts.aoMapIntensity;
      }
      material.needsUpdate = true;
      return material;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      aoMap.dispose();
      heightMap.dispose();
    },
  };
}

