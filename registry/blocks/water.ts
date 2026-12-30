import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

export type WaterMode = 'reflective-pool' | 'open-sea' | 'spline-river' | 'waterfall';

export interface WaterCausticsOptions {
  /** Caustic brightness multiplier (default `1.0`). */
  strength?: number;
  /** Spatial frequency scale multiplier for caustic cells (default `1.0`). */
  scale?: number;
  /** Temporal animation speed multiplier for caustic ripples (default `1.0`). */
  speed?: number;
}

export interface WaterDepthAbsorptionOptions {
  /** Enable Beer-Lambert exponential depth color absorption when `depthSampler`/`terrain` is supplied (default `true` when options object is passed). */
  enabled?: boolean;
  /** Exponential optical extinction coefficient `k` in `exp(-depth * k)` (default `0.45`). */
  coefficient?: number;
  /** Shallow transmitted seabed/turquoise tint color (defaults to `shallowColor`). */
  shallowTint?: THREE.ColorRepresentation;
}

export interface SplineRiverOptions {
  points: Array<THREE.Vector3 | [number, number, number]>;
  width?: number | ((t: number) => number); // default 4.0 m
  segments?: number; // default 128
  crossSegments?: number; // default 8
  flowSpeed?: number; // default 1.4
  waveScale?: number; // default 1.0
  roughness?: number; // default 0.12
  deepColor?: THREE.ColorRepresentation;
  shallowColor?: THREE.ColorRepresentation;
  foamColor?: THREE.ColorRepresentation;
  bankFoam?: number; // [0..1], default 0.65
  slopeFoam?: number; // [0..1], default 0.85
  caustics?: boolean | WaterCausticsOptions; // default true
  opacity?: number; // default 0.94
  sunDirection?: THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  skyHorizonColor?: THREE.ColorRepresentation;
  skyTopColor?: THREE.ColorRepresentation;
  fogUniforms?: Record<string, THREE.IUniform<unknown>>;
  fogParsFragment?: string;
  fogFragment?: string;
  yOffset?: number; // default 0.05
  name?: string;
}

export interface SplineRiverHandle extends WaterHandle {
  readonly curve: THREE.CatmullRomCurve3;
  samplePoint(t: number, out?: THREE.Vector3): THREE.Vector3;
}

export interface WaterfallOptions {
  top?: THREE.Vector3 | [number, number, number];
  bottom?: THREE.Vector3 | [number, number, number];
  points?: Array<THREE.Vector3 | [number, number, number]>;
  width?: number; // default 3.0 m
  widthBottom?: number; // default width * 1.25
  curveOut?: number; // ballistic forward lip overhang in meters, default 0.9
  segmentsU?: number; // default 16
  segmentsV?: number; // default 36
  flowSpeed?: number; // default 2.6
  waterColor?: THREE.ColorRepresentation;
  foamColor?: THREE.ColorRepresentation;
  opacity?: number; // default 0.86
  plungePool?: boolean | { radius?: number; foamIntensity?: number }; // default true
  sunDirection?: THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  fogUniforms?: Record<string, THREE.IUniform<unknown>>;
  fogParsFragment?: string;
  fogFragment?: string;
  name?: string;
}

export interface WaterfallHandle extends WaterHandle {
  readonly plungePoolMesh: THREE.Mesh | null;
}

export interface WaterOptions {
  mode?: WaterMode;
  waterLevel?: number;
  size?: [number, number] | { radius: number };
  /**
   * Optional custom planar `BufferGeometry` in local XY (`+Z` normal, rotated onto world XZ at `waterLevel`)
   * so multi-channel pools (e.g. cruciform reflecting channels + central basins) share ONE `Reflector` pass.
   * Supports an optional `aEdgeDist` float attribute (meters from coping) for shallow turquoise edge tint & dark meniscus.
   */
  geometry?: THREE.BufferGeometry;
  /** Whether `dispose()` should also dispose a caller-supplied `geometry` (default `false` for custom geometry). */
  disposeGeometry?: boolean;
  /** Shallow turquoise edge transition distance in meters when `aEdgeDist` vertex attribute is present (default `0.85`). */
  edgeWidth?: number;
  /** Dark stone-contact meniscus width in meters when `aEdgeDist` is present (default `0.14`). */
  meniscusWidth?: number;
  /** Meniscus edge darkening factor in `[0, 1]` when `aEdgeDist` is present (default `0.42`). */
  meniscusDarken?: number;
  /** Optional custom uniforms merged into the water shader (e.g. physical aerial mist uniforms from `sky.ts`). */
  fogUniforms?: Record<string, THREE.IUniform<unknown>>;
  /** Optional GLSL declarations injected into the fragment header for custom aerial mist. */
  fogParsFragment?: string;
  /** Optional GLSL snippet replacing `#include <fog_fragment>` so custom aerial mist blends seamlessly with water. */
  fogFragment?: string;
  deepColor?: THREE.ColorRepresentation;
  shallowColor?: THREE.ColorRepresentation;
  roughness?: number;
  waveSpeed?: number;
  waveScale?: number;
  /** Opt-in animated Voronoi/dual-wave shallow caustics (`boolean` or `{ strength?, scale?, speed? }`). */
  caustics?: boolean | WaterCausticsOptions;
  /** Opt-in Beer-Lambert exponential depth absorption when `depthSampler` or `terrain` is supplied. */
  depthAbsorption?: boolean | WaterDepthAbsorptionOptions;
  shoreFoam?: boolean;
  /** Explicit square reflection texture size in pixels for `reflective-pool` (overrides `reflectionScale`). */
  reflectionTextureSize?: number;
  /** Viewport-relative resolution scale for `reflective-pool` clamped to `[128, 1024]` (default `0.5`; `0.25` when `secondary: true`). */
  reflectionScale?: number;
  /** Marks a secondary puddle/pool: defaults to `0.25x` reflection scale and throttles HERO updates to frame 0 + every 2nd HERO frame. */
  secondary?: boolean;
  /** Optional Three.js layer indices (`1..31`) disabled on the reflector virtual camera so heavy background geometry stays out of puddle passes. */
  reflectionExcludeLayers?: number[];
  /** Optional terrain/seabed object for `open-sea` shoreline depth masking (sampled on a fast 48x48 downward raycast grid). */
  terrain?: THREE.Object3D;
  /** Optional seabed elevation sampler `(worldX, worldZ) => terrainY` for `open-sea` shoreline depth masking. */
  depthSampler?: (x: number, z: number) => number;
  /** Maximum shoreline water depth in meters for `open-sea` lacy shore foam (default `1.2`). */
  foamDepth?: number;
  /** Optional sun direction vector (e.g. rig.sunDirection) for coupled specular glints. */
  sunDirection?: THREE.Vector3;
  /** Optional sun color for specular highlights. */
  sunColor?: THREE.ColorRepresentation;
  /** Optional sky horizon color for open-sea reflections (fallback when `skyTexture` is omitted). */
  skyHorizonColor?: THREE.ColorRepresentation;
  /** Optional sky zenith color for open-sea reflections (fallback when `skyTexture` is omitted). */
  skyTopColor?: THREE.ColorRepresentation;
  /** Optional live equirectangular HDR sky texture (e.g. `sky.skyTexture`) for physically coupled cloud & sunset reflections. */
  skyTexture?: THREE.Texture | null;
  /** Strength multiplier for distance-filtered GGX micro-facet sun glitter sparkles on `open-sea` (default `1.0`). */
  glitterStrength?: number;
  /** Surface opacity (default 0.96). */
  opacity?: number;
  /** Options when `mode === 'spline-river'`. */
  splineRiver?: SplineRiverOptions;
  /** Options when `mode === 'waterfall'`. */
  waterfall?: WaterfallOptions;
}

export interface WaterHandle {
  mesh: THREE.Mesh;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

function createSubdividedDiscGeometry(
  radius: number,
  rings = 36,
  segments = 64,
): THREE.BufferGeometry {
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 0, 1];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    const rad = radius * frac;
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      positions.push(cosT * rad, sinT * rad, 0);
      normals.push(0, 0, 1);
      uvs.push(0.5 + 0.5 * frac * cosT, 0.5 + 0.5 * frac * sinT);
    }
  }

  // Center fan
  for (let s = 0; s < segments; s++) {
    const next = (s + 1) % segments;
    indices.push(0, 1 + s, 1 + next);
  }

  // Concentric rings
  for (let r = 1; r < rings; r++) {
    const rowStart = 1 + (r - 1) * segments;
    const nextRowStart = 1 + r * segments;
    for (let s = 0; s < segments; s++) {
      const next = (s + 1) % segments;
      const a = rowStart + s;
      const b = rowStart + next;
      const c = nextRowStart + s;
      const d = nextRowStart + next;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const SHARED_WATER_HELPERS = /* glsl */ `
float scWaterSanitize( float x ) {
  bool bad = !( x >= 0.0 || x < 0.0 ) || !( x > -65000.0 && x < 65000.0 );
  return bad ? 0.0 : clamp( x, 0.0, 20.0 );
}

float scWaterHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float scWaterNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = scWaterHash21( i );
  float b = scWaterHash21( i + vec2( 1.0, 0.0 ) );
  float c = scWaterHash21( i + vec2( 0.0, 1.0 ) );
  float d = scWaterHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}

float scWaterFbm2( vec2 p ) {
  mat2 rot = mat2( 0.80, -0.60, 0.60, 0.80 );
  float v = 0.0;
  float a = 0.5;
  v += a * scWaterNoise2( p ); p = rot * p * 2.03 + vec2( 13.7, 29.1 ); a *= 0.5;
  v += a * scWaterNoise2( p ); p = rot * p * 2.01 + vec2( 5.3, 17.9 ); a *= 0.5;
  v += a * scWaterNoise2( p );
  return v / 0.875;
}

float scLacyFoam( vec2 p, float t ) {
  vec2 q = vec2(
    scWaterFbm2( p * 0.55 + vec2( t * 0.12, -t * 0.09 ) ),
    scWaterFbm2( p * 0.55 + vec2( -t * 0.10, t * 0.14 ) + vec2( 7.2, 11.4 ) )
  );
  float n1 = scWaterFbm2( p * 1.15 + ( q - 0.5 ) * 1.65 + vec2( t * 0.16, t * 0.08 ) );
  float n2 = scWaterFbm2( p * 2.45 - ( q - 0.5 ) * 1.25 - vec2( t * 0.21, -t * 0.15 ) );
  return smoothstep( 0.42, 0.76, n1 * 0.65 + n2 * 0.35 );
}

vec2 scWaterHash22( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.xx + p3.yz ) * p3.zy );
}

// 3x3 Voronoi cellular edge proximity (F2 - F1) for crisp shallow-water caustic filaments
float scWaterVoronoiRidge( vec2 p, float t ) {
  vec2 n = floor( p );
  vec2 f = fract( p );
  float f1 = 8.0;
  float f2 = 8.0;
  for ( int j = -1; j <= 1; j++ ) {
    for ( int i = -1; i <= 1; i++ ) {
      vec2 g = vec2( float( i ), float( j ) );
      vec2 rnd = scWaterHash22( n + g );
      vec2 o = 0.5 + 0.42 * sin( t * 1.15 + 6.2831853 * rnd );
      vec2 r = g + o - f;
      float d = dot( r, r );
      if ( d < f1 ) {
        f2 = f1;
        f1 = d;
      } else if ( d < f2 ) {
        f2 = d;
      }
    }
  }
  float edge = sqrt( f2 ) - sqrt( f1 );
  return 1.0 - smoothstep( 0.0, 0.34, edge );
}

// Organic Voronoi + dual-wave interference caustics (no axis-aligned weave in top-down views)
float scWaterCausticPattern( vec2 p, float t ) {
  mat2 rot1 = mat2( 0.80, -0.60, 0.60, 0.80 );
  mat2 rot2 = mat2( -0.36, -0.93, 0.93, -0.36 );

  vec2 warp = vec2(
    scWaterNoise2( p * 0.58 + vec2( t * 0.14, -t * 0.11 ) ),
    scWaterNoise2( rot1 * p * 0.65 + vec2( -t * 0.12, t * 0.16 ) + vec2( 7.3, 13.1 ) )
  ) - 0.5;

  vec2 q1 = rot1 * ( p * 0.92 + warp * 0.85 ) + vec2( t * 0.16, -t * 0.11 );
  vec2 q2 = rot2 * ( p * 1.38 - warp * 0.70 ) + vec2( -t * 0.13, t * 0.18 );

  float v1 = scWaterVoronoiRidge( q1, t * 0.85 );
  float v2 = scWaterVoronoiRidge( q2 + vec2( 5.2, 9.7 ), -t * 0.72 );
  float dualWave = pow( clamp( v1 * 0.60 + v2 * 0.52, 0.0001, 1.0 ), 2.2 );
  float hotspots = pow( clamp( v1 * v2, 0.0001, 1.0 ), 1.6 ) * 0.85;
  return clamp( dualWave + hotspots, 0.0, 1.5 );
}

// De-correlated multi-directional capillary ripples with irrational frequency/angle ratios
vec2 scRippleGrad( vec2 p, float t, float scale ) {
  vec2 g = vec2( 0.0 );
  float s = max( scale, 0.05 );

  // Subtle low-frequency phase warp breaks up any periodic diagonal banding
  float warp = ( scWaterNoise2( p * ( 0.35 * s ) + vec2( t * 0.08, -t * 0.06 ) ) - 0.5 ) * 2.4;

  vec2 d1 = vec2( 0.934, 0.357 );
  float ph1 = dot( p, d1 ) * ( 1.93 * s ) + t * 1.07 + warp;
  g += d1 * cos( ph1 ) * 0.014;

  vec2 d2 = vec2( -0.241, 0.970 );
  float ph2 = dot( p, d2 ) * ( 3.17 * s ) - t * 1.38 + warp * 0.8;
  g += d2 * cos( ph2 ) * 0.010;

  vec2 d3 = vec2( 0.618, -0.786 );
  float ph3 = dot( p, d3 ) * ( 5.41 * s ) + t * 1.79 - warp * 0.6;
  g += d3 * cos( ph3 ) * 0.0065;

  vec2 d4 = vec2( -0.874, -0.486 );
  float ph4 = dot( p, d4 ) * ( 8.73 * s ) - t * 2.17 + warp * 0.5;
  g += d4 * cos( ph4 ) * 0.004;

  vec2 d5 = vec2( 0.129, 0.992 );
  float ph5 = dot( p, d5 ) * ( 13.1 * s ) + t * 2.63;
  g += d5 * cos( ph5 ) * 0.0025;

  return g;
}
`;

interface ResolvedCausticsConfig {
  enabled: boolean;
  strength: number;
  scale: number;
  speed: number;
}

interface ResolvedDepthAbsorptionConfig {
  enabled: boolean;
  coefficient: number;
  shallowTint: THREE.Color;
}

function resolveCausticsConfig(
  opt: boolean | WaterCausticsOptions | undefined,
  defaultEnabled: boolean,
): ResolvedCausticsConfig {
  if (opt === undefined) {
    return { enabled: defaultEnabled, strength: 1.0, scale: 1.0, speed: 1.0 };
  }
  if (typeof opt === 'boolean') {
    return { enabled: opt, strength: 1.0, scale: 1.0, speed: 1.0 };
  }
  const strength = Math.max(0, opt.strength ?? 1.0);
  return {
    enabled: strength > 0,
    strength,
    scale: Math.max(0.05, opt.scale ?? 1.0),
    speed: Math.max(0, opt.speed ?? 1.0),
  };
}

function resolveDepthAbsorptionConfig(
  opt: boolean | WaterDepthAbsorptionOptions | undefined,
  defaultShallowColor: THREE.Color,
): ResolvedDepthAbsorptionConfig {
  if (!opt) {
    return { enabled: false, coefficient: 0.45, shallowTint: defaultShallowColor.clone() };
  }
  if (opt === true) {
    return { enabled: true, coefficient: 0.45, shallowTint: defaultShallowColor.clone() };
  }
  return {
    enabled: opt.enabled !== false,
    coefficient: Math.max(0.01, opt.coefficient ?? 0.45),
    shallowTint:
      opt.shallowTint !== undefined
        ? new THREE.Color(opt.shallowTint)
        : defaultShallowColor.clone(),
  };
}

function createReflectivePool(
  opts: WaterOptions,
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  isCircle: boolean,
  ownsGeometry: boolean,
): WaterHandle {
  const waterLevel = opts.waterLevel ?? 0;
  const deepColor = new THREE.Color(opts.deepColor ?? '#0a2533');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#1b5c63');
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.08, 0.02, 0.85);
  const waveSpeed = opts.waveSpeed ?? 0.7;
  const waveScale = opts.waveScale ?? 1.0;
  const causticsCfg = resolveCausticsConfig(opts.caustics, false);
  const absorptionCfg = resolveDepthAbsorptionConfig(opts.depthAbsorption, shallowColor);
  const shoreFoam = opts.shoreFoam ?? false;
  const foamDepth = Math.max(opts.foamDepth ?? 1.2, 0.05);
  const hasDepth =
    Boolean(opts.depthSampler || opts.terrain) &&
    populateOpenSeaDepthAttribute(geometry, halfSize, waterLevel, foamDepth, opts);
  const hasEdgeDist = Boolean(geometry.getAttribute('aEdgeDist'));
  const edgeWidth = Math.max(opts.edgeWidth ?? 0.85, 0.05);
  const meniscusWidth = Math.max(opts.meniscusWidth ?? 0.14, 0.005);
  const meniscusDarken = THREE.MathUtils.clamp(opts.meniscusDarken ?? 0.42, 0, 0.9);
  const isSecondary = opts.secondary ?? false;
  const hasExplicitTexSize = opts.reflectionTextureSize !== undefined;
  const reflectionScale = THREE.MathUtils.clamp(
    opts.reflectionScale ?? (isSecondary ? 0.25 : 0.5),
    0.1,
    1.0,
  );
  const initialBaseW =
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1024;
  const initialBaseH =
    typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 1024;
  const texWidth = hasExplicitTexSize
    ? Math.max(128, Math.round(opts.reflectionTextureSize!))
    : THREE.MathUtils.clamp(Math.round(initialBaseW * reflectionScale), 128, 1024);
  const texHeight = hasExplicitTexSize
    ? Math.max(128, Math.round(opts.reflectionTextureSize!))
    : THREE.MathUtils.clamp(Math.round(initialBaseH * reflectionScale), 128, 1024);
  const excludeLayers = (opts.reflectionExcludeLayers ?? []).filter(
    (layer) => Number.isInteger(layer) && layer >= 1 && layer <= 31,
  );
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.96, 0.1, 1.0);

  const fogParsFrag = opts.fogParsFragment ?? '';
  const fogFragReplacement = opts.fogFragment ?? '#include <fog_fragment>';

  const reflectorShader = {
    name: 'StageblockReflectivePoolShader',
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        color: { value: null },
        tDiffuse: { value: null },
        textureMatrix: { value: null },
        uTime: { value: 0 },
        uDeepColor: { value: deepColor },
        uShallowColor: { value: shallowColor },
        uSunDir: { value: sunDir },
        uSunColor: { value: sunColor },
        uWaveSpeed: { value: waveSpeed },
        uWaveScale: { value: waveScale },
        uRoughness: { value: roughness },
        uCaustics: { value: causticsCfg.enabled ? 1.0 : 0.0 },
        uCausticsStrength: { value: causticsCfg.strength },
        uCausticsScale: { value: causticsCfg.scale },
        uCausticsSpeed: { value: causticsCfg.speed },
        uDepthAbsorption: { value: absorptionCfg.enabled ? 1.0 : 0.0 },
        uAbsorptionCoeff: { value: absorptionCfg.coefficient },
        uShallowTint: { value: absorptionCfg.shallowTint },
        uHasDepth: { value: hasDepth ? 1.0 : 0.0 },
        uShoreFoam: { value: shoreFoam ? 1.0 : 0.0 },
        uHalfSize: { value: new THREE.Vector2(Math.max(halfSize[0], 0.1), Math.max(halfSize[1], 0.1)) },
        uIsCircle: { value: isCircle ? 1.0 : 0.0 },
        uEdgeWidth: { value: edgeWidth },
        uMeniscusWidth: { value: meniscusWidth },
        uMeniscusDarken: { value: meniscusDarken },
        uOpacity: { value: opacity },
      },
    ]),
    vertexShader: /* glsl */ `
      ${hasEdgeDist ? 'attribute float aEdgeDist; varying float vEdgeDist;' : ''}
      ${hasDepth ? 'attribute float aDepth; varying float vDepth;' : ''}
      uniform mat4 textureMatrix;
      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        ${hasEdgeDist ? 'vEdgeDist = aEdgeDist;' : ''}
        ${hasDepth ? 'vDepth = aDepth;' : ''}
        vLocalPos = position.xy;
        vReflectUv = textureMatrix * vec4( position, 1.0 );
        vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
        vWorldPos = worldPosition.xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${hasEdgeDist ? 'varying float vEdgeDist;' : ''}
      ${hasDepth ? 'varying float vDepth;' : ''}
      uniform sampler2D tDiffuse;
      uniform vec3 color;
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform float uCaustics;
      uniform float uCausticsStrength;
      uniform float uCausticsScale;
      uniform float uCausticsSpeed;
      uniform float uDepthAbsorption;
      uniform float uAbsorptionCoeff;
      uniform vec3 uShallowTint;
      uniform float uHasDepth;
      uniform float uShoreFoam;
      uniform vec2 uHalfSize;
      uniform float uIsCircle;
      uniform float uEdgeWidth;
      uniform float uMeniscusWidth;
      uniform float uMeniscusDarken;
      uniform float uOpacity;

      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${fogParsFrag}

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uWaveSpeed;
        vec2 grad = scRippleGrad( vWorldPos.xz, t, uWaveScale );
        float rippleAmp = 0.65 + uRoughness * 1.4;
        vec3 N = normalize( vec3( -grad.x * rippleAmp, 1.0, -grad.y * rippleAmp ) );

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;

        // Perspective-safe, clamped planar reflection UV with grazing-weighted ripple perturbation
        // (keeps top-down / steep views crisp and organic without weave distortion)
        float safeW = max( abs( vReflectUv.w ), 0.0001 );
        vec2 baseUv = vReflectUv.xy / safeW;
        float distAtten = clamp( 1.0 / ( 1.0 + camDist * 0.02 ), 0.2, 1.0 );
        float steepDamp = mix( 1.0, 0.25, smoothstep( 0.45, 0.95, clamp( V.y, 0.0, 1.0 ) ) );
        vec2 distort = N.xz * ( 0.065 + uRoughness * 0.05 ) * distAtten * steepDamp;
        vec2 reflUv = clamp( baseUv + distort, vec2( 0.002 ), vec2( 0.998 ) );

        vec3 reflRaw = texture2D( tDiffuse, reflUv ).rgb;
        vec3 reflColor = vec3(
          scWaterSanitize( reflRaw.r ),
          scWaterSanitize( reflRaw.g ),
          scWaterSanitize( reflRaw.b )
        );

        // Edge proximity for shallow turquoise tint, dark stone-contact meniscus, & optional shore foam
        ${
          hasEdgeDist
            ? `float edgeNorm = 1.0 - smoothstep( 0.0, uEdgeWidth, max( vEdgeDist, 0.0 ) );
        float shallowFactor = edgeNorm;
        float meniscusMask = 1.0 - smoothstep( 0.0, uMeniscusWidth, max( vEdgeDist, 0.0 ) );`
            : `float edgeNorm = uIsCircle > 0.5
          ? clamp( length( vLocalPos ) / max( uHalfSize.x, 0.1 ), 0.0, 1.0 )
          : max( abs( vLocalPos.x ) / max( uHalfSize.x, 0.1 ), abs( vLocalPos.y ) / max( uHalfSize.y, 0.1 ) );
        float shallowFactor = smoothstep( 0.55, 1.0, edgeNorm );
        float meniscusMask = 0.0;`
        }

        vec3 waterBody = mix( uDeepColor, uShallowColor, shallowFactor * 0.7 + 0.15 );

        ${
          hasDepth
            ? `if ( uDepthAbsorption > 0.5 && uHasDepth > 0.5 ) {
          float safeDepth = max( vDepth, 0.0 );
          vec3 sigma = vec3( 2.35, 1.05, 0.55 ) * uAbsorptionCoeff;
          vec3 transmittance = exp( -safeDepth * sigma );
          vec3 absorbedBody = mix( uDeepColor, uShallowTint, transmittance );
          waterBody = mix( waterBody, absorbedBody, 0.85 );
        }`
            : ''
        }

        vec3 L = normalize( uSunDir );

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( vWorldPos.xz * uWaveScale * uCausticsScale, t * uCausticsSpeed );
          float sunVis = smoothstep( -0.05, 0.15, L.y );
          ${
            hasDepth
              ? `float cDepthAtten = uHasDepth > 0.5
            ? exp( -max( vDepth, 0.0 ) * max( uAbsorptionCoeff * 1.15, 0.35 ) ) * smoothstep( -0.02, 0.06, vDepth )
            : ( 0.45 + 0.55 * shallowFactor );`
              : `float cDepthAtten = 0.45 + 0.55 * shallowFactor;`
          }
          vec3 causticTint = mix( uShallowTint, uSunColor, 0.30 );
          waterBody += causticTint * cPat * cDepthAtten * uCausticsStrength * ( 0.24 + 0.28 * shallowFactor ) * sunVis;
        }

        // Physical Schlick Fresnel attenuated by micro-roughness
        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.04, 0.92, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.55 );

        vec3 col = mix( waterBody, reflColor * color, fresnel );
        if ( meniscusMask > 0.001 ) {
          col *= ( 1.0 - meniscusMask * uMeniscusDarken );
        }

        // Coupled crisp sun specular highlight
        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float specExp = mix( 320.0, 24.0, uRoughness );
        float specStrength = mix( 1.8, 0.25, uRoughness );
        float sunSpec = pow( ndoth, specExp ) * specStrength * step( 0.0, L.y );
        col += uSunColor * sunSpec;

        if ( uShoreFoam > 0.5 ) {
          float foamNoise = 0.5 + 0.5 * sin( vWorldPos.x * 4.5 + t * 1.4 ) * cos( vWorldPos.z * 4.2 - t * 1.1 );
          float foamMask = smoothstep( 0.90, 0.995, edgeNorm + foamNoise * 0.035 );
          col = mix( col, vec3( 0.86, 0.91, 0.94 ), foamMask * 0.55 );
        }

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), uOpacity );

        ${fogFragReplacement}
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  };

  const reflector = new Reflector(geometry, {
    color: 0xffffff,
    textureWidth: texWidth,
    textureHeight: texHeight,
    clipBias: 0.003,
    shader: reflectorShader,
    multisample: 0,
  });

  const mat = reflector.material as THREE.ShaderMaterial;
  // Attach live reference to custom fogUniforms and sunDirection AFTER Reflector clones shader uniforms
  if (opts.sunDirection) {
    mat.uniforms.uSunDir.value = opts.sunDirection;
  }
  if (opts.fogUniforms) {
    for (const [k, u] of Object.entries(opts.fogUniforms)) {
      mat.uniforms[k] = u;
    }
  }
  mat.fog = true;
  mat.transparent = opacity < 0.999;
  mat.depthWrite = true;

  // Skip planar reflection pass during ?lens=sheet / overrideMaterial (GTAO / clay) / ortho cameras.
  // In secondary mode, render first HERO frame and every 2nd HERO frame thereafter at 0.25x scale.
  const rawOnBeforeRender = reflector.onBeforeRender;
  const tmpCanvasSize = new THREE.Vector2();
  let curRtW = texWidth;
  let curRtH = texHeight;
  let heroFrameCounter = 0;
  let hasRenderedOnce = false;

  reflector.onBeforeRender = function (
    this: THREE.Object3D,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    geom: THREE.BufferGeometry,
    material: THREE.Material,
    group: THREE.Group,
  ) {
    if (
      scene.userData.__stageblockSheetPass === true ||
      scene.overrideMaterial !== null ||
      !(camera as THREE.PerspectiveCamera).isPerspectiveCamera
    ) {
      return;
    }

    if (isSecondary) {
      const shouldRender = !hasRenderedOnce || heroFrameCounter % 2 === 0;
      heroFrameCounter++;
      if (!shouldRender) return;
    }

    if (!hasExplicitTexSize) {
      renderer.getSize(tmpCanvasSize);
      const targetW = THREE.MathUtils.clamp(Math.round(tmpCanvasSize.x * reflectionScale), 128, 1024);
      const targetH = THREE.MathUtils.clamp(Math.round(tmpCanvasSize.y * reflectionScale), 128, 1024);
      if (Math.abs(targetW - curRtW) > 16 || Math.abs(targetH - curRtH) > 16) {
        curRtW = targetW;
        curRtH = targetH;
        reflector.getRenderTarget().setSize(curRtW, curRtH);
      }
    }

    const prevCamMask = camera.layers.mask;
    for (let i = 0; i < excludeLayers.length; i++) {
      camera.layers.disable(excludeLayers[i]);
    }
    try {
      const reflCompat = reflector as Reflector & {
        camera?: THREE.PerspectiveCamera;
        getReflectionCamera?: (cam?: THREE.Camera) => THREE.PerspectiveCamera;
      };
      const virtualCam =
        typeof reflCompat.getReflectionCamera === 'function'
          ? reflCompat.getReflectionCamera(camera)
          : reflCompat.camera;
      if (virtualCam) {
        virtualCam.layers.mask = camera.layers.mask;
        for (let i = 0; i < excludeLayers.length; i++) {
          virtualCam.layers.disable(excludeLayers[i]);
        }
      }

      rawOnBeforeRender.call(this, renderer, scene, camera, geom, material, group);
    } finally {
      camera.layers.mask = prevCamMask;
    }
    hasRenderedOnce = true;
  };

  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = waterLevel;
  reflector.name = 'stageblock_reflective_pool';
  reflector.frustumCulled = true;
  reflector.receiveShadow = false;
  reflector.castShadow = false;
  reflector.userData.stageblock = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  let simTime = 0;

  return {
    mesh: reflector,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      mat.uniforms.uTime.value = simTime;
    },
    dispose() {
      if (ownsGeometry) {
        geometry.dispose();
      }
      reflector.dispose();
    },
  };
}

const TERRAIN_DEPTH_GRID_RES = 48;
const DEEP_WATER_SENTINEL = 20.0;

function populateOpenSeaDepthAttribute(
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  waterLevel: number,
  foamDepth: number,
  opts: WaterOptions,
): boolean {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const depths = new Float32Array(count);

  if (opts.depthSampler) {
    const sample = opts.depthSampler;
    for (let i = 0; i < count; i++) {
      // Geometry lies in local XY and is rotated -PI/2 around X -> world (x, waterLevel, -y)
      const wx = pos.getX(i);
      const wz = -pos.getY(i);
      const terrainY = sample(wx, wz);
      depths[i] = Number.isFinite(terrainY) ? waterLevel - terrainY : DEEP_WATER_SENTINEL;
    }
    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    return true;
  }

  if (opts.terrain) {
    const terrain = opts.terrain;
    terrain.updateMatrixWorld(true);
    const terrainBox = new THREE.Box3().setFromObject(terrain);

    const halfW = Math.max(halfSize[0], 0.5);
    const halfD = Math.max(halfSize[1], 0.5);
    const margin = Math.max(foamDepth * 2.0, 4.0);

    let minX = -halfW;
    let maxX = halfW;
    let minZ = -halfD;
    let maxZ = halfD;
    let rayStartY = waterLevel + 200;

    if (!terrainBox.isEmpty()) {
      minX = Math.max(-halfW, terrainBox.min.x - margin);
      maxX = Math.min(halfW, terrainBox.max.x + margin);
      minZ = Math.max(-halfD, terrainBox.min.z - margin);
      maxZ = Math.min(halfD, terrainBox.max.z + margin);
      rayStartY = Math.max(waterLevel + 50, terrainBox.max.y + 50);
    }

    if (minX >= maxX || minZ >= maxZ) {
      depths.fill(DEEP_WATER_SENTINEL);
      geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
      return true;
    }

    const gridN = TERRAIN_DEPTH_GRID_RES;
    const grid = new Float32Array(gridN * gridN);
    const raycaster = new THREE.Raycaster();
    const rayOrigin = new THREE.Vector3();
    const rayDir = new THREE.Vector3(0, -1, 0);
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;

    for (let iz = 0; iz < gridN; iz++) {
      const gz = minZ + (iz / (gridN - 1)) * spanZ;
      for (let ix = 0; ix < gridN; ix++) {
        const gx = minX + (ix / (gridN - 1)) * spanX;
        rayOrigin.set(gx, rayStartY, gz);
        raycaster.set(rayOrigin, rayDir);
        const hits = raycaster.intersectObject(terrain, true);
        grid[iz * gridN + ix] = hits.length > 0 ? waterLevel - hits[0].point.y : DEEP_WATER_SENTINEL;
      }
    }

    const invSpanX = (gridN - 1) / Math.max(spanX, 1e-4);
    const invSpanZ = (gridN - 1) / Math.max(spanZ, 1e-4);
    const maxIdx = gridN - 1;

    for (let i = 0; i < count; i++) {
      const wx = pos.getX(i);
      const wz = -pos.getY(i);
      if (wx < minX || wx > maxX || wz < minZ || wz > maxZ) {
        depths[i] = DEEP_WATER_SENTINEL;
        continue;
      }
      const fx = THREE.MathUtils.clamp((wx - minX) * invSpanX, 0, maxIdx);
      const fz = THREE.MathUtils.clamp((wz - minZ) * invSpanZ, 0, maxIdx);
      const x0 = Math.min(Math.floor(fx), maxIdx - 1);
      const z0 = Math.min(Math.floor(fz), maxIdx - 1);
      const tx = fx - x0;
      const tz = fz - z0;

      const d00 = grid[z0 * gridN + x0];
      const d10 = grid[z0 * gridN + (x0 + 1)];
      const d01 = grid[(z0 + 1) * gridN + x0];
      const d11 = grid[(z0 + 1) * gridN + (x0 + 1)];
      const dx0 = d00 + (d10 - d00) * tx;
      const dx1 = d01 + (d11 - d01) * tx;
      depths[i] = dx0 + (dx1 - dx0) * tz;
    }

    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    return true;
  }

  depths.fill(-1.0);
  geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
  return false;
}

function createOpenSea(
  opts: WaterOptions,
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  isCircle: boolean,
  ownsGeometry: boolean,
): WaterHandle {
  const waterLevel = opts.waterLevel ?? 0;
  const deepColor = new THREE.Color(opts.deepColor ?? '#072035');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#15616d');
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.14, 0.03, 0.85);
  const waveSpeed = opts.waveSpeed ?? 1.0;
  const waveScale = opts.waveScale ?? 1.0;
  const causticsCfg = resolveCausticsConfig(opts.caustics, false);
  const absorptionCfg = resolveDepthAbsorptionConfig(opts.depthAbsorption, shallowColor);
  const shoreFoam = opts.shoreFoam ?? true;
  const foamDepth = Math.max(opts.foamDepth ?? 1.2, 0.05);
  const hasDepth = populateOpenSeaDepthAttribute(geometry, halfSize, waterLevel, foamDepth, opts);
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const skyHorizonColor = new THREE.Color(opts.skyHorizonColor ?? '#b7cde0');
  const skyTopColor = new THREE.Color(opts.skyTopColor ?? '#2f5b8c');
  const skyTexture = opts.skyTexture ?? null;
  const glitterStrength = Math.max(0, opts.glitterStrength ?? 1.0);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.98, 0.1, 1.0);

  const fallbackSkyTex = new THREE.DataTexture(new Uint8Array([128, 160, 200, 255]), 1, 1);
  fallbackSkyTex.needsUpdate = true;

  const fogParsFrag = opts.fogParsFragment ?? '';
  const fogFragReplacement = opts.fogFragment ?? '#include <fog_fragment>';

  const uniforms: Record<string, THREE.IUniform<unknown>> = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uDeepColor: { value: deepColor },
      uShallowColor: { value: shallowColor },
      uSunDir: { value: sunDir },
      uSunColor: { value: sunColor },
      uSkyHorizonColor: { value: skyHorizonColor },
      uSkyTopColor: { value: skyTopColor },
      uSkyMap: { value: skyTexture ?? fallbackSkyTex },
      uHasSkyMap: { value: skyTexture ? 1.0 : 0.0 },
      uGlitterStrength: { value: glitterStrength },
      uWaveSpeed: { value: waveSpeed },
      uWaveScale: { value: waveScale },
      uRoughness: { value: roughness },
      uCaustics: { value: causticsCfg.enabled ? 1.0 : 0.0 },
      uCausticsStrength: { value: causticsCfg.strength },
      uCausticsScale: { value: causticsCfg.scale },
      uCausticsSpeed: { value: causticsCfg.speed },
      uDepthAbsorption: { value: absorptionCfg.enabled ? 1.0 : 0.0 },
      uAbsorptionCoeff: { value: absorptionCfg.coefficient },
      uShallowTint: { value: absorptionCfg.shallowTint },
      uShoreFoam: { value: shoreFoam ? 1.0 : 0.0 },
      uFoamDepth: { value: foamDepth },
      uHasDepth: { value: hasDepth ? 1.0 : 0.0 },
      uHalfSize: { value: new THREE.Vector2(Math.max(halfSize[0], 0.1), Math.max(halfSize[1], 0.1)) },
      uIsCircle: { value: isCircle ? 1.0 : 0.0 },
      uOpacity: { value: opacity },
    },
  ]);
  // Re-attach live texture & sunDirection references AFTER UniformsUtils.merge clones uniform descriptors
  uniforms.uSkyMap.value = skyTexture ?? fallbackSkyTex;
  if (opts.sunDirection) {
    uniforms.uSunDir.value = opts.sunDirection;
  }
  if (opts.fogUniforms) {
    for (const [k, u] of Object.entries(opts.fogUniforms)) {
      uniforms[k] = u;
    }
  }

  const material = new THREE.ShaderMaterial({
    name: 'StageblockOpenSeaShader',
    fog: true,
    toneMapped: false,
    transparent: opacity < 0.999,
    depthWrite: true,
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aDepth;

      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uHasDepth;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying vec2 vLocalPos;
      varying float vDepth;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLocalPos = position.xy;
        vDepth = aDepth;
        vec4 worldPos = modelMatrix * vec4( position, 1.0 );

        float t = uTime * uWaveSpeed;
        float k = max( uWaveScale, 0.1 ) * 0.22;

        // 4 layered Gerstner-inspired wave trains with analytical partial derivatives
        vec2 p = worldPos.xz;
        float h = 0.0;
        vec2 dh = vec2( 0.0 );

        vec2 d1 = normalize( vec2( 0.85, 0.52 ) );
        float ph1 = dot( p, d1 ) * ( 1.0 * k ) + t * 1.1;
        h += sin( ph1 ) * 0.24;
        dh += d1 * cos( ph1 ) * ( 0.24 * k );

        vec2 d2 = normalize( vec2( -0.45, 0.89 ) );
        float ph2 = dot( p, d2 ) * ( 1.65 * k ) - t * 1.35;
        h += sin( ph2 ) * 0.14;
        dh += d2 * cos( ph2 ) * ( 0.14 * 1.65 * k );

        vec2 d3 = normalize( vec2( 0.28, -0.96 ) );
        float ph3 = dot( p, d3 ) * ( 2.8 * k ) + t * 1.75;
        h += sin( ph3 ) * 0.07;
        dh += d3 * cos( ph3 ) * ( 0.07 * 2.8 * k );

        vec2 d4 = normalize( vec2( -0.93, -0.36 ) );
        float ph4 = dot( p, d4 ) * ( 4.3 * k ) - t * 2.1;
        h += sin( ph4 ) * 0.035;
        dh += d4 * cos( ph4 ) * ( 0.035 * 4.3 * k );

        // Gently damp swell amplitude right at the shoreline when real terrain depth is known
        float shoreDamp = uHasDepth > 0.5 ? mix( 0.18, 1.0, smoothstep( 0.0, 2.5, aDepth ) ) : 1.0;
        h *= shoreDamp;
        dh *= shoreDamp;

        worldPos.y += h;
        vWorldPos = worldPos.xyz;
        vWaveNormal = normalize( vec3( -dh.x, 1.0, -dh.y ) );
        vCrest = clamp( ( h + 0.15 ) / 0.65, 0.0, 1.0 );

        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizonColor;
      uniform vec3 uSkyTopColor;
      uniform sampler2D uSkyMap;
      uniform float uHasSkyMap;
      uniform float uGlitterStrength;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform float uCaustics;
      uniform float uCausticsStrength;
      uniform float uCausticsScale;
      uniform float uCausticsSpeed;
      uniform float uDepthAbsorption;
      uniform float uAbsorptionCoeff;
      uniform vec3 uShallowTint;
      uniform float uShoreFoam;
      uniform float uFoamDepth;
      uniform float uHasDepth;
      uniform vec2 uHalfSize;
      uniform float uIsCircle;
      uniform float uOpacity;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying vec2 vLocalPos;
      varying float vDepth;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${fogParsFrag}

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uWaveSpeed;
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;
        vec3 L = normalize( uSunDir );

        // Distance-filtered multi-scale capillary + sparkle wave normals (crisp near, zero alias far)
        float detailFade = 1.0 / ( 1.0 + camDist * 0.010 );
        vec2 microGrad = scRippleGrad( vWorldPos.xz, t, uWaveScale * 1.45 );
        vec2 fineGrad = scRippleGrad( vWorldPos.xz * 2.7 + vec2( 11.3, -7.9 ), t * 1.28, uWaveScale * 2.2 ) * ( 0.42 * detailFade );
        vec2 totalGrad = microGrad * ( 0.55 + 0.45 * detailFade ) + fineGrad;

        vec3 baseN = normalize( vWaveNormal );
        vec3 N = normalize( vec3( baseN.x - totalGrad.x * 1.75, max( baseN.y, 0.18 ), baseN.z - totalGrad.y * 1.75 ) );

        // Live HDR equirectangular sky reflection (reflects actual clouds & twilight sky) or analytical fallback
        vec3 R = reflect( -V, N );
        vec3 skyRefl;
        if ( uHasSkyMap > 0.5 ) {
          float reflY = max( R.y, 0.004 );
          vec3 rDir = normalize( vec3( R.x, reflY, R.z ) );
          float uRefl = atan( rDir.z, rDir.x ) * 0.15915494309 + 0.5;
          float vRefl = asin( clamp( rDir.y, -1.0, 1.0 ) ) * 0.31830988618 + 0.5;
          vec3 rawSky = texture2D( uSkyMap, vec2( uRefl, vRefl ) ).rgb;
          skyRefl = vec3( scWaterSanitize( rawSky.r ), scWaterSanitize( rawSky.g ), scWaterSanitize( rawSky.b ) );
        } else {
          float skyT = pow( clamp( max( R.y, 0.0 ), 0.0001, 1.0 ), 0.55 );
          skyRefl = mix( uSkyHorizonColor, uSkyTopColor, skyT );
          float reflSun = pow( clamp( max( dot( R, L ), 0.0 ), 0.0001, 1.0 ), 24.0 );
          skyRefl += uSunColor * reflSun * 0.45;
        }

        // Subsurface crest glow + real shallow-water tint near coastline
        float sss = pow( clamp( max( dot( V, -L + N * 0.45 ), 0.0 ), 0.0001, 1.0 ), 3.0 ) * vCrest;
        float shallowMix = uHasDepth > 0.5
          ? ( 1.0 - smoothstep( 0.0, uFoamDepth * 2.8, max( vDepth, 0.0 ) ) ) * 0.55
          : 0.0;
        vec3 waterBody = mix( uDeepColor, uShallowColor, clamp( vCrest * 0.42 + sss * 0.72 + shallowMix, 0.0, 1.0 ) );

        // Opt-in Beer-Lambert spectral depth absorption (red absorbs fastest, blue penetrates deepest)
        if ( uDepthAbsorption > 0.5 && uHasDepth > 0.5 ) {
          float safeDepth = max( vDepth, 0.0 );
          vec3 sigma = vec3( 2.35, 1.05, 0.55 ) * uAbsorptionCoeff;
          vec3 transmittance = exp( -safeDepth * sigma );
          vec3 absorbedBody = mix( uDeepColor, uShallowTint, transmittance );
          waterBody = mix( waterBody, absorbedBody, 0.85 );
        }

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( vWorldPos.xz * uWaveScale * uCausticsScale * 0.68, t * uCausticsSpeed );
          float cDepthAtten = uHasDepth > 0.5
            ? exp( -max( vDepth, 0.0 ) * max( uAbsorptionCoeff * 1.15, 0.35 ) ) * smoothstep( -0.02, 0.06, vDepth )
            : ( 0.30 + 0.55 * shallowMix );
          float sunVisCaustic = smoothstep( -0.02, 0.12, L.y );
          vec3 causticTint = mix( uShallowTint, uSunColor, 0.35 );
          waterBody += causticTint * cPat * cDepthAtten * uCausticsStrength * ( 0.32 + 0.38 * shallowMix ) * sunVisCaustic;
        }

        // Physical Schlick Fresnel (F0 = 0.02 for water)
        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.02, 0.96, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.35 );

        vec3 col = mix( waterBody, skyRefl, fresnel );

        // Distance-filtered dual-lobe GGX sun glitter path (broad golden sheen + pinpoint HDR sparkles)
        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float distRough = clamp( camDist * 0.00065, 0.0, 0.14 );
        float aBroad = clamp( uRoughness * 0.85 + 0.055 + distRough, 0.05, 0.55 );
        float a2Broad = aBroad * aBroad;
        float dBroad = ndoth * ndoth * ( a2Broad - 1.0 ) + 1.0;
        float ggxBroad = a2Broad / ( 3.14159265 * dBroad * dBroad );

        // Crisp micro-facet sun sparkle glints along the solar path
        float aSharp = clamp( uRoughness * 0.22 + 0.016 + distRough * 0.35, 0.015, 0.18 );
        float a2Sharp = aSharp * aSharp;
        float dSharp = ndoth * ndoth * ( a2Sharp - 1.0 ) + 1.0;
        float ggxSharp = a2Sharp / ( 3.14159265 * dSharp * dSharp );
        float sparkleMask = smoothstep( 0.38, 0.88, scWaterNoise2( vWorldPos.xz * ( 4.2 * max( uWaveScale, 0.25 ) ) + vec2( t * 0.9, -t * 0.7 ) ) );

        float sunVis = smoothstep( -0.02, 0.06, L.y );
        float sunSpec = ( min( ggxBroad * 0.18, 2.4 ) + min( ggxSharp * 0.065 * ( 0.35 + 0.65 * sparkleMask ), 4.2 ) ) * uGlitterStrength * sunVis;
        col += uSunColor * sunSpec;

        if ( uShoreFoam > 0.5 ) {
          float lace = scLacyFoam( vWorldPos.xz * ( 0.85 * max( uWaveScale, 0.25 ) ), t );
          float shoreMask = 0.0;

          if ( uHasDepth > 0.5 ) {
            // Domain-warped lacy foam strictly masked to shallow shoreline depth 0 <= vDepth <= uFoamDepth
            float inShallow = smoothstep( -0.04, 0.02, vDepth ) * ( 1.0 - smoothstep( uFoamDepth * 0.15, uFoamDepth, vDepth ) );
            float contactLine = smoothstep( -0.02, 0.01, vDepth ) * ( 1.0 - smoothstep( 0.04, uFoamDepth * 0.28, vDepth ) );
            float surfPulse = 0.5 + 0.5 * sin( vDepth * ( 9.0 / max( uFoamDepth, 0.2 ) ) - t * 2.1 + lace * 2.8 );
            float lacySurf = inShallow * smoothstep( 0.36, 0.78, lace * 0.72 + surfPulse * 0.38 );
            shoreMask = clamp( max( contactLine * ( 0.55 + 0.45 * lace ), lacySurf * 0.82 ), 0.0, 0.9 );
          } else {
            // Smooth edge-only shoreline ribbon when no terrain/depthSampler is provided
            float edgeNorm = uIsCircle > 0.5
              ? clamp( length( vLocalPos ) / max( uHalfSize.x, 0.1 ), 0.0, 1.0 )
              : max( abs( vLocalPos.x ) / max( uHalfSize.x, 0.1 ), abs( vLocalPos.y ) / max( uHalfSize.y, 0.1 ) );
            float edgeBand = smoothstep( 0.92, 0.995, edgeNorm + ( lace - 0.5 ) * 0.04 );
            shoreMask = edgeBand * ( 0.35 + 0.65 * lace ) * 0.65;
          }

          // Subtle steep-crest whitecap wisps strictly at extreme wave crests (vCrest > 0.88)
          float crestWisps = smoothstep( 0.88, 0.99, vCrest ) * smoothstep( 0.52, 0.85, lace ) * 0.30;
          float foamMask = clamp( max( shoreMask, crestWisps ), 0.0, 0.9 );
          col = mix( col, vec3( 0.86, 0.91, 0.95 ), foamMask );
        }

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), uOpacity );

        ${fogFragReplacement}
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = waterLevel;
  mesh.name = 'stageblock_open_sea';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.stageblock = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  let simTime = 0;

  return {
    mesh,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      material.uniforms.uTime.value = simTime;
    },
    dispose() {
      if (ownsGeometry) {
        geometry.dispose();
      }
      fallbackSkyTex.dispose();
      material.dispose();
    },
  };
}

function toWaterVec3(
  p: THREE.Vector3 | [number, number, number] | undefined,
  fallback: [number, number, number],
): THREE.Vector3 {
  if (!p) return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
  return Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p.clone();
}

/**
 * Creates a flowing spline river ribbon following a `CatmullRomCurve3` with
 * slope-driven whitewater rapids, lacy bank foam, scrolling caustics, and aerial mist support.
 */
export function createSplineRiver(opts: SplineRiverOptions): SplineRiverHandle {
  if (!opts || !Array.isArray(opts.points) || opts.points.length < 2) {
    throw new Error('[stageblock/water] createSplineRiver requires at least 2 points.');
  }

  const pts = opts.points.map((p) => toWaterVec3(p, [0, 0, 0]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
  const totalLen = Math.max(0.1, curve.getLength());

  const segments = Math.max(8, Math.round(opts.segments ?? 128));
  const crossSegments = Math.max(2, Math.round(opts.crossSegments ?? 8));
  const flowSpeed = opts.flowSpeed ?? 1.4;
  const waveScale = opts.waveScale ?? 1.0;
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.12, 0.02, 0.85);
  const deepColor = new THREE.Color(opts.deepColor ?? '#0d3647');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#1e6e73');
  const foamColor = new THREE.Color(opts.foamColor ?? '#e6f2f7');
  const bankFoam = THREE.MathUtils.clamp(opts.bankFoam ?? 0.65, 0, 1);
  const slopeFoam = THREE.MathUtils.clamp(opts.slopeFoam ?? 0.85, 0, 1);
  const causticsCfg = resolveCausticsConfig(opts.caustics, true);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.94, 0.05, 1.0);
  const yOffset = opts.yOffset ?? 0.05;
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const skyHorizonColor = new THREE.Color(opts.skyHorizonColor ?? '#b7cde0');
  const skyTopColor = new THREE.Color(opts.skyTopColor ?? '#2f5b8c');

  const fogParsFrag = opts.fogParsFragment ?? '';
  const fogFragReplacement = opts.fogFragment ?? '#include <fog_fragment>';

  const rowVerts = crossSegments + 1;
  const vertCount = (segments + 1) * rowVerts;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const flowDirs = new Float32Array(vertCount * 2);
  const slopes = new Float32Array(vertCount);
  const bankDists = new Float32Array(vertCount);
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const side = new THREE.Vector3();
  const surfNorm = new THREE.Vector3();

  let vPtr = 0;
  let uvPtr = 0;
  let fPtr = 0;
  let sPtr = 0;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, pt);
    curve.getTangentAt(t, tan).normalize();

    side.set(-tan.z, 0, tan.x);
    if (side.lengthSq() < 1e-6) {
      side.set(1, 0, 0);
    } else {
      side.normalize();
    }

    surfNorm.crossVectors(side, tan);
    if (surfNorm.lengthSq() < 1e-6) {
      surfNorm.set(0, 1, 0);
    } else {
      surfNorm.normalize();
      if (surfNorm.y < 0) surfNorm.negate();
    }

    const w = Math.max(
      0.2,
      typeof opts.width === 'function' ? opts.width(t) : (opts.width ?? 4.0),
    );
    const slope = THREE.MathUtils.clamp(-tan.y, 0, 1);

    let flowX = tan.x;
    let flowZ = tan.z;
    const fLen = Math.hypot(flowX, flowZ);
    if (fLen > 1e-5) {
      flowX /= fLen;
      flowZ /= fLen;
    } else {
      flowX = 0;
      flowZ = 1;
    }

    for (let j = 0; j <= crossSegments; j++) {
      const u = j / crossSegments;
      const offset = (u - 0.5) * w;

      positions[vPtr] = pt.x + side.x * offset;
      positions[vPtr + 1] = pt.y + yOffset;
      positions[vPtr + 2] = pt.z + side.z * offset;

      normals[vPtr] = surfNorm.x;
      normals[vPtr + 1] = surfNorm.y;
      normals[vPtr + 2] = surfNorm.z;
      vPtr += 3;

      uvs[uvPtr] = u;
      uvs[uvPtr + 1] = t * totalLen;
      uvPtr += 2;

      flowDirs[fPtr] = flowX;
      flowDirs[fPtr + 1] = flowZ;
      fPtr += 2;

      slopes[sPtr] = slope;
      bankDists[sPtr] = Math.min(u, 1 - u) * 2.0; // 0 at banks, 1 at center
      sPtr++;
    }
  }

  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < crossSegments; j++) {
      const a = i * rowVerts + j;
      const b = a + 1;
      const c = a + rowVerts;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aFlowDir', new THREE.BufferAttribute(flowDirs, 2));
  geometry.setAttribute('aSlope', new THREE.BufferAttribute(slopes, 1));
  geometry.setAttribute('aBankDist', new THREE.BufferAttribute(bankDists, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const uniforms: Record<string, THREE.IUniform<unknown>> = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uFlowSpeed: { value: flowSpeed },
      uWaveScale: { value: waveScale },
      uRoughness: { value: roughness },
      uDeepColor: { value: deepColor },
      uShallowColor: { value: shallowColor },
      uFoamColor: { value: foamColor },
      uBankFoam: { value: bankFoam },
      uSlopeFoam: { value: slopeFoam },
      uCaustics: { value: causticsCfg.enabled ? 1.0 : 0.0 },
      uCausticsStrength: { value: causticsCfg.strength },
      uCausticsScale: { value: causticsCfg.scale },
      uCausticsSpeed: { value: causticsCfg.speed },
      uOpacity: { value: opacity },
      uSunDir: { value: sunDir },
      uSunColor: { value: sunColor },
      uSkyHorizonColor: { value: skyHorizonColor },
      uSkyTopColor: { value: skyTopColor },
    },
  ]);
  if (opts.sunDirection) {
    uniforms.uSunDir.value = opts.sunDirection;
  }
  if (opts.fogUniforms) {
    for (const [k, u] of Object.entries(opts.fogUniforms)) {
      uniforms[k] = u;
    }
  }

  const material = new THREE.ShaderMaterial({
    name: `${opts.name ?? 'stageblock_spline_river'}_material`,
    uniforms,
    fog: true,
    toneMapped: false,
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      attribute vec2 aFlowDir;
      attribute float aSlope;
      attribute float aBankDist;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying vec2 vFlowDir;
      varying float vSlope;
      varying float vBankDist;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vUv = uv;
        vFlowDir = aFlowDir;
        vSlope = aSlope;
        vBankDist = aBankDist;

        vec4 worldPos = modelMatrix * vec4( position, 1.0 );
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize( mat3( modelMatrix ) * normal );

        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlowSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFoamColor;
      uniform float uBankFoam;
      uniform float uSlopeFoam;
      uniform float uCaustics;
      uniform float uCausticsStrength;
      uniform float uCausticsScale;
      uniform float uCausticsSpeed;
      uniform float uOpacity;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizonColor;
      uniform vec3 uSkyTopColor;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying vec2 vFlowDir;
      varying float vSlope;
      varying float vBankDist;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${fogParsFrag}

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float speedBoost = 1.0 + vSlope * 1.4;
        float t = uTime * uFlowSpeed * speedBoost;
        vec2 flowCoord = vec2( vUv.x * 3.5, vUv.y * 0.85 - uTime * uFlowSpeed );

        vec2 grad = scRippleGrad( flowCoord, t * 0.65, uWaveScale * 1.1 );
        vec3 baseN = normalize( vWorldNormal );
        vec2 worldGrad = vFlowDir * grad.y + vec2( -vFlowDir.y, vFlowDir.x ) * grad.x;
        float rippleAmp = 1.35 + vSlope * 1.6;
        vec3 N = normalize( vec3( baseN.x - worldGrad.x * rippleAmp, max( baseN.y, 0.2 ), baseN.z - worldGrad.y * rippleAmp ) );

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;
        vec3 L = normalize( uSunDir );

        vec3 R = reflect( -V, N );
        float skyT = pow( clamp( max( R.y, 0.0 ), 0.0001, 1.0 ), 0.55 );
        vec3 skyRefl = mix( uSkyHorizonColor, uSkyTopColor, skyT );
        float reflSun = pow( clamp( max( dot( R, L ), 0.0 ), 0.0001, 1.0 ), 28.0 );
        skyRefl += uSunColor * reflSun * 0.4;

        float shallowMix = 1.0 - smoothstep( 0.0, 0.65, vBankDist );
        vec3 waterBody = mix( uDeepColor, uShallowColor, shallowMix * 0.72 + vSlope * 0.22 );

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( flowCoord * uWaveScale * uCausticsScale * 0.7, t * 0.5 * uCausticsSpeed );
          waterBody += mix( uShallowColor, uSunColor, 0.28 ) * cPat * uCausticsStrength * ( 0.20 + 0.28 * shallowMix );
        }

        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.04, 0.9, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.45 );

        vec3 col = mix( waterBody, skyRefl, fresnel );

        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float specExp = mix( 240.0, 26.0, uRoughness );
        float specStrength = mix( 2.0, 0.3, uRoughness );
        float sunSpec = pow( ndoth, specExp ) * specStrength * step( 0.0, L.y );
        col += uSunColor * sunSpec;

        // Bank & slope rapids foam
        float lace = scLacyFoam( flowCoord * ( 1.2 * max( uWaveScale, 0.25 ) ), t * 0.8 );
        float bankBand = ( 1.0 - smoothstep( 0.02, 0.36, vBankDist ) ) * uBankFoam;
        float bankFoamMask = bankBand * ( 0.45 + 0.55 * lace );

        float rapidsBand = smoothstep( 0.08, 0.38, vSlope ) * uSlopeFoam;
        float streaks = scWaterFbm2( vec2( flowCoord.x * 3.8, flowCoord.y * 1.4 ) );
        float rapidsMask = rapidsBand * smoothstep( 0.32, 0.72, streaks * 0.65 + lace * 0.45 );

        float totalFoam = clamp( max( bankFoamMask, rapidsMask ), 0.0, 0.94 );
        col = mix( col, uFoamColor, totalFoam );

        float edgeAlpha = smoothstep( 0.0, 0.06, vBankDist );
        float finalAlpha = clamp( mix( uOpacity * edgeAlpha, 0.98, totalFoam * 0.5 ), 0.0, 1.0 );

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), finalAlpha );

        ${fogFragReplacement}
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? 'stageblock_spline_river';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.stageblock = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  let simTime = 0;

  return {
    mesh,
    curve,
    samplePoint(t: number, out = new THREE.Vector3()): THREE.Vector3 {
      return curve.getPointAt(THREE.MathUtils.clamp(t, 0, 1), out);
    },
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      material.uniforms.uTime.value = simTime;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/**
 * Creates a ballistic waterfall cascade with forward lip overhang, animated flow streaks,
 * and an optional churning plunge pool disc.
 */
export function createWaterfall(opts: WaterfallOptions = {}): WaterfallHandle {
  let curve: THREE.CatmullRomCurve3;
  let bottomPos: THREE.Vector3;

  if (opts.points !== undefined) {
    if (!Array.isArray(opts.points) || opts.points.length < 2) {
      throw new Error('[stageblock/water] createWaterfall requires at least 2 points when points are provided.');
    }
    const pts = opts.points.map((p) => toWaterVec3(p, [0, 0, 0]));
    curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    bottomPos = pts[pts.length - 1].clone();
  } else {
    const top = toWaterVec3(opts.top, [0, 6, 0]);
    const bottom = toWaterVec3(opts.bottom, [0, 0, 2.5]);
    bottomPos = bottom.clone();
    const curveOut = opts.curveOut ?? 0.9;

    const fwd = new THREE.Vector3(bottom.x - top.x, 0, bottom.z - top.z);
    if (fwd.lengthSq() < 1e-6) {
      fwd.set(0, 0, 1);
    } else {
      fwd.normalize();
    }

    const p0 = top.clone();
    const p1 = new THREE.Vector3()
      .lerpVectors(top, bottom, 0.22)
      .addScaledVector(fwd, curveOut * 0.72);
    p1.y = THREE.MathUtils.lerp(top.y, bottom.y, 0.08);

    const p2 = new THREE.Vector3()
      .lerpVectors(top, bottom, 0.52)
      .addScaledVector(fwd, curveOut * 0.95);
    p2.y = THREE.MathUtils.lerp(top.y, bottom.y, 0.4);

    const p3 = new THREE.Vector3()
      .lerpVectors(top, bottom, 0.8)
      .addScaledVector(fwd, curveOut * 0.35);
    p3.y = THREE.MathUtils.lerp(top.y, bottom.y, 0.76);

    const p4 = bottom.clone();
    curve = new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4], false, 'catmullrom', 0.5);
  }

  const widthTop = Math.max(0.2, opts.width ?? 3.0);
  const widthBottom = Math.max(0.2, opts.widthBottom ?? widthTop * 1.25);
  const segU = Math.max(4, Math.round(opts.segmentsU ?? 16));
  const segV = Math.max(8, Math.round(opts.segmentsV ?? 36));
  const flowSpeed = opts.flowSpeed ?? 2.6;
  const waterColor = new THREE.Color(opts.waterColor ?? '#3b8ca6');
  const foamColor = new THREE.Color(opts.foamColor ?? '#eef8fc');
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.86, 0.05, 1.0);
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');

  const fogParsFrag = opts.fogParsFragment ?? '';
  const fogFragReplacement = opts.fogFragment ?? '#include <fog_fragment>';

  const rowVerts = segU + 1;
  const vertCount = (segV + 1) * rowVerts;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const side = new THREE.Vector3();
  const outNorm = new THREE.Vector3();
  const fallbackForward = new THREE.Vector3(0, 0, 1);

  let vPtr = 0;
  let uvPtr = 0;

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    curve.getPointAt(v, pt);
    curve.getTangentAt(v, tan).normalize();

    side.set(-tan.z, 0, tan.x);
    if (side.lengthSq() < 1e-6) {
      side.set(1, 0, 0);
    } else {
      side.normalize();
    }

    outNorm.crossVectors(side, tan);
    if (outNorm.lengthSq() < 1e-6) {
      outNorm.copy(fallbackForward);
    } else {
      outNorm.normalize();
    }

    const w = THREE.MathUtils.lerp(widthTop, widthBottom, v);

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const offset = (u - 0.5) * w;

      positions[vPtr] = pt.x + side.x * offset;
      positions[vPtr + 1] = pt.y;
      positions[vPtr + 2] = pt.z + side.z * offset;

      normals[vPtr] = outNorm.x;
      normals[vPtr + 1] = outNorm.y;
      normals[vPtr + 2] = outNorm.z;
      vPtr += 3;

      uvs[uvPtr] = u;
      uvs[uvPtr + 1] = v;
      uvPtr += 2;
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * rowVerts + iu;
      const b = a + 1;
      const c = a + rowVerts;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const uniforms: Record<string, THREE.IUniform<unknown>> = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uFlowSpeed: { value: flowSpeed },
      uWaterColor: { value: waterColor },
      uFoamColor: { value: foamColor },
      uOpacity: { value: opacity },
      uSunDir: { value: sunDir },
      uSunColor: { value: sunColor },
    },
  ]);
  if (opts.sunDirection) {
    uniforms.uSunDir.value = opts.sunDirection;
  }
  if (opts.fogUniforms) {
    for (const [k, u] of Object.entries(opts.fogUniforms)) {
      uniforms[k] = u;
    }
  }

  const material = new THREE.ShaderMaterial({
    name: `${opts.name ?? 'stageblock_waterfall'}_material`,
    uniforms,
    fog: true,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4( position, 1.0 );
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize( mat3( modelMatrix ) * normal );

        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlowSpeed;
      uniform vec3 uWaterColor;
      uniform vec3 uFoamColor;
      uniform float uOpacity;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${fogParsFrag}

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uFlowSpeed;
        float accelV = vUv.y * ( 0.75 + 0.5 * vUv.y );
        vec2 streakUv1 = vec2( vUv.x * 10.0, accelV * 3.5 - t );
        vec2 streakUv2 = vec2( vUv.x * 18.0 + 3.1, accelV * 5.2 - t * 1.35 );

        float s1 = scWaterFbm2( streakUv1 );
        float s2 = scWaterFbm2( streakUv2 );
        float streaks = clamp( s1 * 0.62 + s2 * 0.48, 0.0, 1.0 );

        float lipFoam = ( 1.0 - smoothstep( 0.0, 0.16, vUv.y ) ) * 0.75;
        float baseMist = smoothstep( 0.72, 1.0, vUv.y ) * 0.85;
        float foamMask = clamp( max( smoothstep( 0.46, 0.78, streaks ), max( lipFoam, baseMist * ( 0.4 + 0.6 * streaks ) ) ), 0.0, 1.0 );

        vec3 N = normalize( vWorldNormal );
        vec3 V = normalize( cameraPosition - vWorldPos );
        vec3 L = normalize( uSunDir );
        float ndotl = clamp( dot( N, L ) * 0.5 + 0.5, 0.25, 1.0 );
        float fresnel = pow( clamp( 1.0 - abs( dot( N, V ) ), 0.0, 1.0 ), 3.0 );

        vec3 litWater = uWaterColor * ( 0.65 + 0.55 * ndotl ) + uSunColor * fresnel * 0.28;
        vec3 litFoam = uFoamColor * ( 0.78 + 0.32 * ndotl );
        vec3 col = mix( litWater, litFoam, foamMask );

        float sideFeather = smoothstep( 0.0, 0.14, vUv.x ) * smoothstep( 1.0, 0.86, vUv.x );
        float bottomFeather = 1.0 - smoothstep( 0.92, 1.0, vUv.y ) * 0.35;
        float alpha = clamp( uOpacity * sideFeather * bottomFeather * ( 0.62 + 0.38 * foamMask ), 0.0, 1.0 );

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), alpha );

        ${fogFragReplacement}
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? 'stageblock_waterfall';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.stageblock = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  let plungePoolMesh: THREE.Mesh | null = null;
  let plungePoolGeo: THREE.BufferGeometry | null = null;
  let plungePoolMat: THREE.ShaderMaterial | null = null;

  const plungeOpt = opts.plungePool ?? true;
  if (plungeOpt !== false) {
    const poolRadius =
      typeof plungeOpt === 'object' && plungeOpt.radius !== undefined
        ? Math.max(0.4, plungeOpt.radius)
        : Math.max(1.8, widthBottom * 0.85);
    const foamIntensity =
      typeof plungeOpt === 'object' && plungeOpt.foamIntensity !== undefined
        ? THREE.MathUtils.clamp(plungeOpt.foamIntensity, 0, 2)
        : 1.0;

    plungePoolGeo = createSubdividedDiscGeometry(poolRadius, 18, 48);
    const poolUniforms: Record<string, THREE.IUniform<unknown>> = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uFlowSpeed: { value: flowSpeed },
        uWaterColor: { value: waterColor },
        uFoamColor: { value: foamColor },
        uFoamIntensity: { value: foamIntensity },
        uOpacity: { value: opacity },
      },
    ]);
    if (opts.fogUniforms) {
      for (const [k, u] of Object.entries(opts.fogUniforms)) {
        poolUniforms[k] = u;
      }
    }

    plungePoolMat = new THREE.ShaderMaterial({
      name: `${opts.name ?? 'stageblock_waterfall'}_plunge_pool_material`,
      uniforms: poolUniforms,
      fog: true,
      toneMapped: false,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec2 vUv;

        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>

        void main() {
          vUv = uv;
          vec4 worldPos = modelMatrix * vec4( position, 1.0 );
          vWorldPos = worldPos.xyz;
          vec4 mvPosition = viewMatrix * worldPos;
          gl_Position = projectionMatrix * mvPosition;

          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uFlowSpeed;
        uniform vec3 uWaterColor;
        uniform vec3 uFoamColor;
        uniform float uFoamIntensity;
        uniform float uOpacity;

        varying vec3 vWorldPos;
        varying vec2 vUv;

        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        ${fogParsFrag}

        ${SHARED_WATER_HELPERS}

        void main() {
          #include <logdepthbuf_fragment>

          vec2 centered = ( vUv - 0.5 ) * 2.0;
          float r = length( centered );
          float radialFade = 1.0 - smoothstep( 0.55, 1.0, r );
          if ( radialFade < 0.005 ) discard;

          float t = uTime * uFlowSpeed * 0.65;
          float ring = 0.5 + 0.5 * sin( r * 18.0 - t * 3.5 );
          float churn = scLacyFoam( centered * 3.2, t );
          float centerBoil = 1.0 - smoothstep( 0.05, 0.58, r );
          float foamMask = clamp( ( centerBoil * 0.72 + ring * 0.35 * radialFade ) * ( 0.45 + 0.55 * churn ) * uFoamIntensity, 0.0, 1.0 );

          vec3 col = mix( uWaterColor, uFoamColor, foamMask );
          float alpha = clamp( radialFade * uOpacity * ( 0.45 + 0.55 * foamMask ), 0.0, 1.0 );

          gl_FragColor = vec4( max( col, vec3( 0.0 ) ), alpha );

          ${fogFragReplacement}
        }
      `,
    });

    plungePoolMesh = new THREE.Mesh(plungePoolGeo, plungePoolMat);
    plungePoolMesh.name = `${opts.name ?? 'stageblock_waterfall'}_plunge_pool`;
    plungePoolMesh.rotation.x = -Math.PI / 2;
    plungePoolMesh.position.set(bottomPos.x, bottomPos.y + 0.04, bottomPos.z);
    plungePoolMesh.castShadow = false;
    plungePoolMesh.receiveShadow = false;
    plungePoolMesh.userData.stageblock = {
      role: 'water',
      allowFloat: true,
      allowOverlap: true,
      excludeFromGtao: true,
    };
    mesh.add(plungePoolMesh);
  }

  let simTime = 0;

  return {
    mesh,
    plungePoolMesh,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      material.uniforms.uTime.value = simTime;
      if (plungePoolMat) {
        plungePoolMat.uniforms.uTime.value = simTime;
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      if (plungePoolGeo) plungePoolGeo.dispose();
      if (plungePoolMat) plungePoolMat.dispose();
    },
  };
}

export function createWater(opts: WaterOptions = {}): WaterHandle {
  const mode: WaterMode = opts.mode ?? 'reflective-pool';
  if (mode === 'spline-river') {
    if (!opts.splineRiver) {
      throw new Error('[stageblock/water] createWater with mode "spline-river" requires opts.splineRiver.');
    }
    return createSplineRiver(opts.splineRiver);
  }
  if (mode === 'waterfall') {
    if (!opts.waterfall) {
      throw new Error('[stageblock/water] createWater with mode "waterfall" requires opts.waterfall.');
    }
    return createWaterfall(opts.waterfall);
  }
  const defaultSize: [number, number] = mode === 'reflective-pool' ? [20, 20] : [220, 220];
  const sizeSpec = opts.size ?? defaultSize;

  let geometry: THREE.BufferGeometry;
  let halfSize: [number, number];
  let isCircle = false;
  let ownsGeometry = true;

  if (opts.geometry) {
    geometry = opts.geometry;
    ownsGeometry = opts.disposeGeometry ?? false;
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    if (geometry.boundingBox && !geometry.boundingBox.isEmpty()) {
      const bb = geometry.boundingBox;
      halfSize = [
        Math.max(0.5, (bb.max.x - bb.min.x) * 0.5),
        Math.max(0.5, (bb.max.y - bb.min.y) * 0.5),
      ];
    } else if (Array.isArray(sizeSpec)) {
      halfSize = [Math.max(sizeSpec[0], 0.5) * 0.5, Math.max(sizeSpec[1], 0.5) * 0.5];
    } else {
      halfSize = [Math.max(sizeSpec.radius, 0.5), Math.max(sizeSpec.radius, 0.5)];
    }
  } else if (Array.isArray(sizeSpec)) {
    const w = Math.max(sizeSpec[0], 0.5);
    const d = Math.max(sizeSpec[1], 0.5);
    halfSize = [w * 0.5, d * 0.5];
    const hasDepthSource = Boolean(opts.depthSampler || opts.terrain);
    geometry =
      mode === 'open-sea'
        ? new THREE.PlaneGeometry(w, d, 96, 96)
        : hasDepthSource
          ? new THREE.PlaneGeometry(w, d, 32, 32)
          : new THREE.PlaneGeometry(w, d, 1, 1);
  } else {
    const r = Math.max(sizeSpec.radius, 0.5);
    halfSize = [r, r];
    isCircle = true;
    const hasDepthSource = Boolean(opts.depthSampler || opts.terrain);
    geometry =
      mode === 'open-sea'
        ? createSubdividedDiscGeometry(r, 36, 64)
        : hasDepthSource
          ? createSubdividedDiscGeometry(r, 16, 48)
          : new THREE.CircleGeometry(r, 64);
  }

  if (mode === 'reflective-pool') {
    return createReflectivePool(opts, geometry, halfSize, isCircle, ownsGeometry);
  }
  return createOpenSea(opts, geometry, halfSize, isCircle, ownsGeometry);
}
