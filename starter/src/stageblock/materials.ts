import * as THREE from 'three';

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

function appendCompileHook(
  material: THREE.Material,
  cacheTag: string,
  applyShader: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
): void {
  const prevCompile = material.onBeforeCompile;
  const hasPrevKey =
    material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  const prevKey = hasPrevKey ? material.customProgramCacheKey.bind(material) : null;

  material.customProgramCacheKey = () => {
    const base = prevKey ? prevKey() : '';
    return base ? `${base}|${cacheTag}` : cacheTag;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile.call(material, shader, renderer);
    }
    applyShader(shader);
  };
  material.needsUpdate = true;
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

  appendCompileHook(material, 'sb_mat_sss_v1', (shader) => {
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

  appendCompileHook(material, 'sb_mat_sparkle_v1', (shader) => {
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
    const sssCfg = typeof opts.subsurface === 'object' ? opts.subsurface : base.sss!;
    applySubsurfaceWrap(mat, {
      ...base.sss,
      ...sssCfg,
      color: sssCfg.color ?? color.clone().offsetHSL(0.01, 0.14, 0.12),
    });
  }

  if (opts.sparkle !== false && (opts.sparkle || base.sparkle)) {
    const spCfg = typeof opts.sparkle === 'object' ? opts.sparkle : base.sparkle!;
    applySugarSparkle(mat, { ...base.sparkle, ...spCfg });
  }

  return mat;
}
