import * as THREE from 'three';
import { appendShaderHook } from './shaderHook';
import type { StageHandle } from './stage';

export type SkyCloudStyle = 'volumetric' | 'stylized';

export interface SkyCloudsOptions {
  /** Enable/disable procedural sky clouds (default `true` when options object is passed). */
  enabled?: boolean;
  /** Cloud rendering style: `'volumetric'` (FBM + cellular + Beer-Lambert) or `'stylized'` (cumulus puffs). */
  style?: SkyCloudStyle;
  /** Sky coverage fraction in `[0..1]` (default `0.48`). */
  coverage?: number;
  /** Optical density multiplier in `[0.1..3.0]` (default `1.15`). */
  density?: number;
  /** Edge softness in `[0.05..1.0]` (default `0.35`). */
  softness?: number;
  /** Spatial pattern scale (default `1.0`). */
  scale?: number;
  /** Normalized shell height above horizon (default `0.28`). */
  altitude?: number;
  /** Normalized shell thickness for directional light marching (default `0.14`). */
  thickness?: number;
  /** World UV drift speed (default `0.018`). */
  windSpeed?: number;
  /** Normalized XZ drift direction (default `[0.85, 0.52]`). */
  windDirection?: [number, number];
  /** Henyey-Greenstein forward-scattering silver-lining boost (default `0.65`). */
  silverLining?: number;
  /** Cloud sunlit tint color (default `'#ffffff'`). */
  tint?: THREE.ColorRepresentation;
  /** Optional override for shaded cloud belly color (defaults to time-of-day zenith/horizon fill). */
  shadowColor?: THREE.ColorRepresentation;
}

export interface PhysicalSkyOptions {
  /** Initial normalized time of day in `[0..1]`: `0.0` Dawn -> `0.35` Midday -> `0.72` Golden Dusk -> `1.0` Moonlight (default `0.72`). */
  time?: number;
  /** Compass offset in degrees rotating the sun arc around Y (default `0`). */
  azimuthOffsetDeg?: number;
  /** Initial `scene.environmentIntensity` set once synchronously at creation; subsequent PMREM refreshes never overwrite caller-owned `environmentIntensity`. */
  envIntensity?: number;
  /** Sky dome sphere radius in meters (default `380`). */
  skyRadius?: number;
  /** Directional shadow map resolution (default `2048`). */
  shadowMapSize?: number;
  /** Directional shadow frustum half-extent in meters (default `32`). */
  shadowFrustumSize?: number;
  /** Minimum `|Δt|` required before default `setTime(t)` re-bakes PMREM IBL (default `0.025`). */
  iblBakeThreshold?: number;
  /** Distance in meters where aerial mist begins (keeps foreground `< mistStartDist` clear of milky haze; default `100`). */
  mistStartDist?: number;
  /** Distance in meters where aerial mist reaches max strength (default `260`). */
  mistEndDist?: number;
  /** Maximum aerial mist opacity in `[0..1]` (default `0.52`). */
  mistMaxOpacity?: number;
  /** World-Y altitude scale in meters for height-bounded basin mist (default `28`). */
  mistHeightFalloff?: number;
  /** Base elevation in world meters where ground mist is thickest (default `0`). */
  mistBaseY?: number;
  /** Haze tint looking away from the sun azimuth for dual-color aerial perspective (defaults to keyframe sky-side haze). */
  mistAwayColor?: THREE.ColorRepresentation;
  /** Optional analytic ray-integrated valley mist density (`0` disables; typical `0.002..0.015`). */
  valleyMistDensity?: number;
  /** Vertical exponential falloff rate for valley mist (`1/meters`, default `0.045`). */
  valleyMistFalloff?: number;
  /** Base elevation in world meters for valley mist density calculation (default `0`). */
  valleyMistBaseY?: number;
  /** Optional dusk sunline world-Y elevation below which light cools into valley shadow (`null` disables). */
  sunlineY?: number | null;
  /** Softness band in meters around `sunlineY` (default `24`). */
  sunlineSoftness?: number;
  /** Mie scattering turbidity multiplier (default `1.0`). */
  turbidity?: number;
  /** Optional volumetric/stylized procedural clouds rendered inside the sky dome shader (default `false`). */
  clouds?: boolean | SkyCloudsOptions;
  /** Resolution `[width, height]` of the pre-baked HDR equirectangular sky texture (default `[1024, 512]`). Set `bakeSky: false` to evaluate per-pixel directly. */
  bakeSize?: [number, number];
  /** Whether to pre-bake sky & clouds into an HDR equirectangular texture for >20x faster rendering and live water reflections (default `true`). */
  bakeSky?: boolean;
  /** Cloud re-bake cadence in Hz during live playback when clouds are enabled (default `8`). */
  bakeHz?: number;
  /** Subtle high-altitude cirrus streaks intensity in `[0..1]` (default `0.38` when clouds enabled). */
  cirrus?: number;
}

export interface SkyArtDirectionInput {
  sun?: {
    elevationDeg?: number | null;
    azimuthDeg?: number;
    color?: string;
    intensity?: number;
  };
  fill?: {
    skyColor?: string;
    groundColor?: string;
    intensity?: number;
  };
  fog?: {
    sunColor?: string;
    awayColor?: string;
    density?: number;
    maxOpacity?: number;
    valleyDensity?: number;
  };
}

export interface SetTimeOptions {
  /** Bake PMREM IBL synchronously right inside `setTime()` (recommended for deterministic offline `renderFrame()` cinema capture). */
  immediateIbl?: boolean;
  /** Defer PMREM IBL bake to a coalesced microtask/idle callback (never runs unless explicitly requested). */
  deferIbl?: boolean;
}

export interface PhysicalSkyHandle {
  readonly sunDirection: THREE.Vector3;
  readonly sunLight: THREE.DirectionalLight;
  /** Opposite-azimuth atmospheric sky-bounce directional fill light (castShadow=false, UE5 Lumen-style shadow sculpting). */
  readonly bounceLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyMesh: THREE.Mesh;
  /** Pre-baked HDR equirectangular sky + cloud texture (`null` if `bakeSky: false` or unsupported); pass directly to `createWater({ skyTexture: sky.skyTexture })`. */
  readonly skyTexture: THREE.Texture | null;
  /** Live uniforms for spatially bounded aerial mist (pass directly to `createWater({ fogUniforms: sky.mistUniforms, ... })`). */
  readonly mistUniforms: Record<string, THREE.IUniform<unknown>>;
  /** Live uniforms controlling volumetric/stylized clouds inside `StageblockPhysicalSky`. */
  readonly cloudUniforms: Record<string, THREE.IUniform<unknown>>;
  /** Fragment header declarations for `createWater({ fogParsFragment: sky.mistParsFragment })`. */
  readonly mistParsFragment: string;
  /** Fragment fog replacement chunk for `createWater({ fogFragment: sky.mistFragment })`. */
  readonly mistFragment: string;
  /** Current normalized time-of-day in `[0..1]`. */
  getTime(): number;
  /** Update sun arc, Rayleigh/Mie/Ozone sky, directional & hemisphere lights, aerial mist, and optionally PMREM IBL. */
  setTime(t: number, opts?: SetTimeOptions): void;
  /** Advance wind-driven cloud drift deterministically (pass `elapsed` for frame-exact capture). */
  update(dt: number, elapsed?: number): void;
  /** Enable/disable or reconfigure procedural clouds at runtime. */
  setClouds(opts: boolean | Partial<SkyCloudsOptions>): void;
  /** Enable/disable dusk cool-valley sunline tinting at world elevation `y` (`null` disables). */
  setSunline(y: number | null, softness?: number): void;
  /** Apply sun, fill, and dual-color atmospheric fog parameters from an art-direction preset. */
  applyArtDirection(preset: SkyArtDirectionInput): void;
  /** Force a synchronous PMREM IBL bake right now without modifying `scene.environmentIntensity`. */
  bakeIbl(): void;
  /** Inject spatially bounded height/distance aerial mist onto any `MeshStandardMaterial` or `MeshPhysicalMaterial`. */
  applyAerialMist<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(material: T): T;
  dispose(): void;
}

interface SkyKeyframe {
  t: number;
  elevationDeg: number;
  azimuthDeg: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  zenithTint: THREE.Color;
  horizonTint: THREE.Color;
  mistColor: THREE.Color;
  mistAwayColor: THREE.Color;
  mistStrength: number;
  mieG: number;
  mieStrength: number;
  sunDiscStrength: number;
  moonFactor: number;
}

const KEYFRAMES: SkyKeyframe[] = [
  {
    // 0.00 Dawn — deep pre-dawn cobalt zenith transitioning cleanly into warm peach-gold horizon
    t: 0.0,
    elevationDeg: 7,
    azimuthDeg: -72,
    sunColor: new THREE.Color('#ffaf6e'),
    sunIntensity: 2.85,
    hemiSky: new THREE.Color('#6f90c6'),
    hemiGround: new THREE.Color('#382e28'),
    hemiIntensity: 0.42,
    zenithTint: new THREE.Color('#0a225c'),
    horizonTint: new THREE.Color('#f99c56'),
    mistColor: new THREE.Color('#d9b296'),
    mistAwayColor: new THREE.Color('#6a7ca8'),
    mistStrength: 0.92,
    mieG: 0.80,
    mieStrength: 0.68,
    sunDiscStrength: 10.0,
    moonFactor: 0.0,
  },
  {
    // 0.35 Midday
    t: 0.35,
    elevationDeg: 62,
    azimuthDeg: -8,
    sunColor: new THREE.Color('#fff6e8'),
    sunIntensity: 3.9,
    hemiSky: new THREE.Color('#9cc4ee'),
    hemiGround: new THREE.Color('#5a534a'),
    hemiIntensity: 0.62,
    zenithTint: new THREE.Color('#1452b5'),
    horizonTint: new THREE.Color('#b6d6ee'),
    mistColor: new THREE.Color('#c2d7e8'),
    mistAwayColor: new THREE.Color('#8cb5e0'),
    mistStrength: 0.65,
    mieG: 0.76,
    mieStrength: 0.32,
    sunDiscStrength: 12.0,
    moonFactor: 0.0,
  },
  {
    // 0.72 Golden Dusk — deep cobalt zenith transitioning cleanly into warm amber horizon (no mauve mid-band)
    t: 0.72,
    elevationDeg: 9.5,
    azimuthDeg: 66,
    sunColor: new THREE.Color('#ffa64d'),
    sunIntensity: 3.85,
    hemiSky: new THREE.Color('#587dc2'),
    hemiGround: new THREE.Color('#2b211a'),
    hemiIntensity: 0.42,
    zenithTint: new THREE.Color('#071f5e'),
    horizonTint: new THREE.Color('#ff9638'),
    mistColor: new THREE.Color('#d8a57c'),
    mistAwayColor: new THREE.Color('#4f6492'),
    mistStrength: 0.90,
    mieG: 0.82,
    mieStrength: 0.85,
    sunDiscStrength: 13.5,
    moonFactor: 0.0,
  },
  {
    // 0.86 Blue Hour — cool cobalt zenith fill keeps dusk shadow planes sculpted instead of collapsing black
    t: 0.86,
    elevationDeg: -3.5,
    azimuthDeg: 86,
    sunColor: new THREE.Color('#8a95d4'),
    sunIntensity: 0.35,
    hemiSky: new THREE.Color('#5672b8'),
    hemiGround: new THREE.Color('#242534'),
    hemiIntensity: 1.45,
    zenithTint: new THREE.Color('#0e1d44'),
    horizonTint: new THREE.Color('#6a5b7c'),
    mistColor: new THREE.Color('#665a74'),
    mistAwayColor: new THREE.Color('#2d3b62'),
    mistStrength: 0.88,
    mieG: 0.78,
    mieStrength: 0.45,
    sunDiscStrength: 0.0,
    moonFactor: 0.35,
  },
  {
    // 1.00 Moonlight
    t: 1.0,
    elevationDeg: 28,
    azimuthDeg: 118,
    sunColor: new THREE.Color('#9ec0ff'),
    sunIntensity: 0.85,
    hemiSky: new THREE.Color('#1c2d54'),
    hemiGround: new THREE.Color('#0a0e17'),
    hemiIntensity: 0.22,
    zenithTint: new THREE.Color('#030816'),
    horizonTint: new THREE.Color('#112040'),
    mistColor: new THREE.Color('#0f1a33'),
    mistAwayColor: new THREE.Color('#0a1328'),
    mistStrength: 0.85,
    mieG: 0.74,
    mieStrength: 0.28,
    sunDiscStrength: 4.5,
    moonFactor: 1.0,
  },
];

function computeArcDirection(
  azimuthDeg: number,
  elevationDeg: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elevationDeg, -5, 89.5));
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

const MIST_PARS_FRAGMENT = /* glsl */ `
uniform vec3 uSbMistColor;
uniform vec3 uSbMistAwayColor;
uniform vec3 uSbMistSunColor;
uniform vec3 uSbMistSunDir;
uniform float uSbMistStart;
uniform float uSbMistEnd;
uniform float uSbMistMaxOpacity;
uniform float uSbMistBaseY;
uniform float uSbMistHeightFalloff;
uniform float uSbMistValleyDensity;
uniform float uSbMistValleyFalloff;
uniform float uSbMistValleyBaseY;
uniform float uSbSunlineEnabled;
uniform float uSbSunlineY;
uniform float uSbSunlineSoft;
`;

function buildMistFragmentChunk(worldPosVar: string): string {
  return /* glsl */ `
{
  vec3 sbMistDelta = ${worldPosVar} - cameraPosition;
  float sbMistDist = length( sbMistDelta );
  float sbDistT = smoothstep( uSbMistStart, max( uSbMistEnd, uSbMistStart + 1.0 ), sbMistDist );
  float sbHeightAtten = exp( -max( ${worldPosVar}.y - uSbMistBaseY, 0.0 ) / max( uSbMistHeightFalloff, 1.0 ) );
  float sbFogAmt = clamp( sbDistT * sbHeightAtten * uSbMistMaxOpacity, 0.0, uSbMistMaxOpacity );
  if ( uSbMistValleyDensity > 0.00001 ) {
    float sbDy = ${worldPosVar}.y - cameraPosition.y;
    float sbK = max( uSbMistValleyFalloff, 0.001 );
    float sbCamH = cameraPosition.y - uSbMistValleyBaseY;
    float sbEndH = ${worldPosVar}.y - uSbMistValleyBaseY;
    float sbExpCam = exp( -clamp( sbK * sbCamH, -20.0, 20.0 ) );
    float sbExpEnd = exp( -clamp( sbK * sbEndH, -20.0, 20.0 ) );
    float sbTau = abs( sbDy ) < 0.05
      ? uSbMistValleyDensity * sbMistDist * 0.5 * ( sbExpCam + sbExpEnd )
      : uSbMistValleyDensity * sbMistDist * ( sbExpCam - sbExpEnd ) / ( sbK * sbDy );
    float sbValleyAmt = 1.0 - exp( -max( sbTau, 0.0 ) );
    sbFogAmt = max( sbFogAmt, clamp( sbValleyAmt, 0.0, 0.96 ) );
  }
  vec3 sbViewDir = sbMistDelta / max( sbMistDist, 0.0001 );
  vec3 sbSunDirN = normalize( uSbMistSunDir );
  vec2 sbFlatView = sbViewDir.xz;
  vec2 sbFlatSun = sbSunDirN.xz;
  float sbFlatVLen = length( sbFlatView );
  float sbFlatSLen = length( sbFlatSun );
  float sbAzDot = ( sbFlatVLen > 1e-4 && sbFlatSLen > 1e-4 )
    ? max( dot( sbFlatView / sbFlatVLen, sbFlatSun / sbFlatSLen ), 0.0 )
    : 0.0;
  vec3 sbHazeBase = mix( uSbMistAwayColor, uSbMistColor, pow( sbAzDot, 3.0 ) );
  float sbMu = clamp( dot( sbViewDir, sbSunDirN ), 0.0, 1.0 );
  float sbSunGlow = pow( sbMu, 14.0 ) * 0.14 + pow( sbMu, 48.0 ) * 0.45;
  vec3 sbMistFinalCol = mix( sbHazeBase, uSbMistSunColor, clamp( sbSunGlow, 0.0, 0.85 ) );
  if ( uSbSunlineEnabled > 0.5 ) {
    float sbBelow = 1.0 - smoothstep( uSbSunlineY - uSbSunlineSoft, uSbSunlineY + uSbSunlineSoft, ${worldPosVar}.y );
    vec3 sbCoolTint = mix( vec3( 1.0 ), vec3( 0.72, 0.78, 0.96 ), sbBelow * 0.55 );
    gl_FragColor.rgb *= sbCoolTint;
  }
  gl_FragColor.rgb = mix( gl_FragColor.rgb, sbMistFinalCol, sbFogAmt );
}
`;
}

const MIST_WATER_FRAGMENT = buildMistFragmentChunk('vWorldPos');

interface PhysicalSkyUniformMap {
  [uniform: string]: THREE.IUniform<unknown>;
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uZenithColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uGroundColor: { value: THREE.Color };
  uMieG: { value: number };
  uMieStrength: { value: number };
  uSunDiscStrength: { value: number };
  uTurbidity: { value: number };
  uMoonFactor: { value: number };
  uCloudEnabled: { value: number };
  uCloudStyle: { value: number };
  uCloudCoverage: { value: number };
  uCloudDensity: { value: number };
  uCloudSoftness: { value: number };
  uCloudScale: { value: number };
  uCloudAltitude: { value: number };
  uCloudThickness: { value: number };
  uCloudWindOffset: { value: THREE.Vector2 };
  uCloudSilverLining: { value: number };
  uCloudTint: { value: THREE.Color };
  uCloudShadowColor: { value: THREE.Color };
  uCloudCustomShadow: { value: number };
  uCirrusStrength: { value: number };
  uBakeEquirect: { value: number };
}

function createPhysicalSkyMaterial(
  uniforms: PhysicalSkyUniformMap,
  equirectBakeMode = false,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: equirectBakeMode ? 'StageblockPhysicalSkyBake' : 'StageblockPhysicalSky',
    side: equirectBakeMode ? THREE.FrontSide : THREE.BackSide,
    depthTest: !equirectBakeMode,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms,
    vertexShader: equirectBakeMode
      ? /* glsl */ `
        varying vec2 vUv;
        varying vec3 vDir;
        void main() {
          vUv = uv;
          vDir = vec3(0.0, 1.0, 0.0);
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `
      : /* glsl */ `
        varying vec2 vUv;
        varying vec3 vDir;
        void main() {
          vUv = uv;
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform float uMieG;
      uniform float uMieStrength;
      uniform float uSunDiscStrength;
      uniform float uTurbidity;
      uniform float uMoonFactor;

      uniform float uCloudEnabled;
      uniform float uCloudStyle;
      uniform float uCloudCoverage;
      uniform float uCloudDensity;
      uniform float uCloudSoftness;
      uniform float uCloudScale;
      uniform float uCloudAltitude;
      uniform float uCloudThickness;
      uniform vec2 uCloudWindOffset;
      uniform float uCloudSilverLining;
      uniform vec3 uCloudTint;
      uniform vec3 uCloudShadowColor;
      uniform float uCloudCustomShadow;
      uniform float uCirrusStrength;
      uniform float uBakeEquirect;

      varying vec2 vUv;
      varying vec3 vDir;

      float sbCloudHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float sbCloudNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = sbCloudHash(i);
        float b = sbCloudHash(i + vec2(1.0, 0.0));
        float c = sbCloudHash(i + vec2(0.0, 1.0));
        float d = sbCloudHash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      // 5-octave rotated FBM for crisp multi-scale cloud tufts
      float sbCloudFbm(vec2 p) {
        float sum = 0.0;
        float amp = 0.5;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          sum += amp * sbCloudNoise(p);
          p = rot * p * 2.04 + vec2(13.7, 7.3);
          amp *= 0.5;
        }
        return sum / 0.96875;
      }

      // Billow ridge noise (creates crisp cauliflower cumulus domes at a fraction of Worley cost)
      float sbCloudBillow(vec2 p) {
        float sum = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          float n = sbCloudNoise(p);
          float ridge = 1.0 - abs(n * 2.0 - 1.0);
          sum += amp * (ridge * ridge);
          p = rot * p * 2.07 + vec2(9.2, 17.4);
          amp *= 0.48;
        }
        return clamp(sum / 0.94, 0.0, 1.0);
      }

      float sbSampleVolumetricDensity(vec2 uv, float covThresh, float soft) {
        // Gentle domain warp produces organic cumulus turrets & wispy torn edges
        vec2 warp = vec2(
          sbCloudNoise(uv * 1.45 + vec2(2.3, 7.1)),
          sbCloudNoise(uv * 1.45 + vec2(11.4, 3.8))
        ) - 0.5;
        vec2 wUv = uv + warp * 0.42;
        float base = sbCloudFbm(wUv);
        float billow = sbCloudBillow(wUv * 1.35 + vec2(4.2, -3.1));
        float fineErode = sbCloudFbm(wUv * 3.8 - uCloudWindOffset * 1.4);
        float shape = mix(base, billow, 0.46) - (1.0 - fineErode) * 0.16;
        return smoothstep(covThresh - soft, covThresh + soft, shape);
      }

      float sbSampleStylizedField(vec2 uv) {
        float billow = sbCloudBillow(uv * 0.96);
        float fbm = sbCloudFbm(uv * 1.42 + vec2(4.1, 2.7));
        return mix(billow, fbm, 0.36);
      }

      float sbHgPhase(float cosT, float g) {
        float g2 = g * g;
        return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosT, 0.008), 1.5));
      }

      void main() {
        vec3 dir;
        if (uBakeEquirect > 0.5) {
          float phi = (vUv.x - 0.5) * 6.28318530718;
          float theta = (vUv.y - 0.5) * 3.14159265359;
          float cosT = cos(theta);
          dir = normalize(vec3(cosT * cos(phi), sin(theta), cosT * sin(phi)));
        } else {
          dir = normalize(vDir);
        }

        vec3 sunDir = normalize(uSunDir);
        float h = dir.y;
        float elev = clamp(h, 0.0, 1.0);

        // Physical Rayleigh + Ozone Chappuis scattering with crisp cobalt-to-amber twilight bridge
        float airmass = 1.0 / (elev + 0.13 * pow(max(0.018, elev + 0.045), 0.65));
        float sunElev = clamp(sunDir.y, 0.0, 1.0);
        float sunAirmass = 1.0 / (sunElev + 0.11);

        vec3 betaRayleigh = vec3(0.18, 0.44, 0.96);
        vec3 betaOzone = vec3(0.28, 0.60, 0.04) * (1.0 - smoothstep(0.12, 0.58, sunElev));
        vec3 transmittance = exp(-(betaRayleigh + betaOzone) * clamp(airmass * 0.22, 0.0, 4.5));
        vec3 sunTrans = exp(-betaRayleigh * clamp(sunAirmass * 0.16, 0.0, 3.2));

        float cosTheta = clamp(dot(dir, sunDir), -1.0, 1.0);
        float rayleighPhase = 0.75 * (1.0 + cosTheta * cosTheta);

        // Two-tier Mie glow: broad warm atmospheric scatter + tight solar corona
        float mieBroad = sbHgPhase(cosTheta, clamp(uMieG, 0.2, 0.88));
        float mieTight = sbHgPhase(cosTheta, 0.945);

        // Crisp twilight sky gradient routed through a clean pale champagne-to-cerulean mid-bridge
        // (preserves deeper cobalt zenith transitioning cleanly into warm amber horizon without mid-sky mauve wash)
        float twilightMask = (1.0 - smoothstep(0.18, 0.55, sunElev)) * (1.0 - uMoonFactor);
        vec3 linearBridge = mix(uHorizonColor, uZenithColor, 0.46);
        vec3 twilightBridge = mix(
          uHorizonColor * vec3(0.82, 1.06, 1.20) + vec3(0.03, 0.13, 0.18),
          uZenithColor * 1.48 + vec3(0.05, 0.14, 0.24),
          0.56
        );
        vec3 skyMidBridge = mix(linearBridge, twilightBridge, twilightMask);
        float horizonToMid = smoothstep(0.012, 0.18, elev);
        float midToZenith = smoothstep(0.12, 0.48, elev);
        vec3 deepZenith = mix(uZenithColor, uZenithColor * mix(1.06, 0.82, smoothstep(0.32, 0.88, elev)), twilightMask);
        vec3 baseGrad = mix(uHorizonColor, skyMidBridge, pow(horizonToMid, 0.72));
        baseGrad = mix(baseGrad, deepZenith, midToZenith);
        vec3 rayleighScatter = deepZenith * rayleighPhase * (0.30 + 0.70 * transmittance.b);

        vec2 dirXZ = normalize(dir.xz + vec2(1e-5, 0.0));
        vec2 sunXZ = normalize(sunDir.xz + vec2(1e-5, 0.0));
        float azAlign = clamp(dot(dirXZ, sunXZ) * 0.5 + 0.5, 0.0, 1.0);
        float horizonBand = pow(1.0 - elev, mix(6.2, 8.0, twilightMask));
        float azBelt = mix(0.22 + 0.78 * pow(azAlign, 2.8), 0.13 + 0.87 * pow(azAlign, 3.2), twilightMask);
        float warmBelt = horizonBand * azBelt * (1.0 - uMoonFactor * 0.65);

        vec3 upperSky = mix(baseGrad, rayleighScatter, 0.22);
        upperSky = mix(upperSky, uHorizonColor * (1.14 + 0.14 * sunTrans), clamp(warmBelt * 0.86, 0.0, 0.92));

        float horizonVis = smoothstep(-0.06, 0.03, h);
        float mieHalo = (min(mieBroad * 0.15, 1.8) + min(mieTight * 0.045, 2.8)) * uTurbidity * uMieStrength * horizonVis;

        // Crisp physical solar disc (0.53 deg angular radius => cos ~ 0.99995).
        // Omit the coarse disc during equirectangular baking so StageblockBakedSkyDome renders
        // a razor-sharp sub-pixel solar disc without a blurry ~3-degree baked halo behind it.
        float discInner = mix(0.99972, 0.99980, uMoonFactor);
        float discOuter = mix(0.99992, 0.99994, uMoonFactor);
        float disc = uBakeEquirect > 0.5
          ? 0.0
          : smoothstep(discInner, discOuter, cosTheta) * uSunDiscStrength * smoothstep(-0.02, 0.01, h);

        vec3 skyWithSun = upperSky + uSunColor * (mieHalo + disc);
        float cloudOcclusion = 0.0;

        // Curved-Earth Volumetric Cumulus + High-Altitude Cirrus Layer
        if (uCloudEnabled > 0.5 && dir.y > 0.008) {
          float horizonFade = smoothstep(0.012, 0.12, dir.y);
          float sinY = max(dir.y, 0.008);

          // Curved spherical atmospheric shell projection (natural perspective recession to horizon)
          float rEarth = 6371.0;
          float hShell = mix(2.2, 7.2, clamp(uCloudAltitude, 0.05, 1.0));
          float rCloud = rEarth + hShell;
          float bProj = rEarth * sinY;
          float shellDist = (sqrt(max(bProj * bProj + rCloud * rCloud - rEarth * rEarth, 0.01)) - bProj) * 0.038;

          float cloudScale = max(uCloudScale, 0.1) * 0.85;
          vec2 cloudUv = dir.xz * shellDist * cloudScale + uCloudWindOffset;

          // Subtle wispy high-altitude cirrus streaks catching late sunset glow
          if (uCirrusStrength > 0.01) {
            vec2 cirrusUv = dir.xz * (shellDist * 1.45) * vec2(0.55, 1.65) + uCloudWindOffset * 0.65;
            float c1 = sbCloudFbm(cirrusUv * 0.85 + vec2(3.1, 8.7));
            float c2 = sbCloudFbm(cirrusUv * 2.1 + vec2(c1 * 1.1, -c1 * 0.7));
            float cirrusMask = smoothstep(0.58, 0.86, c1 * 0.6 + c2 * 0.4) * smoothstep(0.05, 0.25, dir.y) * uCirrusStrength;
            vec3 cirrusCol = mix(uHorizonColor * 1.15, uSunColor * 1.35, pow(max(cosTheta, 0.0), 3.0)) * uCloudTint;
            skyWithSun = mix(skyWithSun, cirrusCol, clamp(cirrusMask * 0.52, 0.0, 0.55));
          }

          float covThresh = mix(0.76, 0.24, clamp(uCloudCoverage, 0.0, 1.0));
          float soft = clamp(uCloudSoftness, 0.05, 1.0) * 0.22;
          vec2 sunStep = (sunDir.xz / max(abs(sunDir.y) + 0.30, 0.30)) * max(uCloudThickness, 0.02) * 0.52 * cloudScale;

          vec3 defaultShade = mix(uZenithColor * 0.68 + uHorizonColor * 0.22, uHorizonColor * 0.42, 0.18);
          vec3 cloudShadowCol = mix(defaultShade, uCloudShadowColor, uCloudCustomShadow) * (0.48 + 0.52 * (1.0 - uMoonFactor * 0.55));

          if (uCloudStyle < 0.5) {
            // Volumetric cumulus: 4-step Beer-Lambert directional light march + dual-lobe HG silver lining
            float rawDensity = sbSampleVolumetricDensity(cloudUv, covThresh, soft);
            float cloudDensity = clamp(rawDensity * uCloudDensity * horizonFade, 0.0, 1.0);

            if (cloudDensity > 0.002) {
              float opticalDepth = 0.0;
              float wSum = 0.0;
              for (int i = 1; i <= 4; i++) {
                float stepFrac = float(i) * 0.28;
                float weight = 1.0 / float(i);
                opticalDepth += sbSampleVolumetricDensity(cloudUv + sunStep * stepFrac, covThresh, soft) * weight;
                wSum += weight;
              }
              opticalDepth /= max(wSum, 0.001);

              float beer = exp(-opticalDepth * uCloudDensity * 2.4);
              float powder = 1.0 - exp(-rawDensity * 2.8);
              float directLit = clamp(mix(beer, beer * (0.42 + 0.58 * powder), 0.55), 0.10, 1.0);

              float hgDual = mix(sbHgPhase(cosTheta, 0.76), sbHgPhase(cosTheta, -0.22), 0.28);
              float silver = min(hgDual * 0.30, 2.2) * uCloudSilverLining * (1.0 - cloudDensity * 0.42);

              vec3 sunLit = uSunColor * (1.16 + silver) * uCloudTint;
              vec3 skyAmbient = (uZenithColor * 0.42 + uHorizonColor * 0.36) * uCloudTint;
              vec3 cloudCol = mix(cloudShadowCol, sunLit, directLit) + skyAmbient * (0.20 * (1.0 - directLit));
              cloudCol = mix(cloudCol, uHorizonColor * 1.06, pow(1.0 - elev, 4.8) * 0.48);

              float alpha = clamp((1.0 - exp(-cloudDensity * 2.2)) * horizonFade, 0.0, 0.96);
              skyWithSun = mix(skyWithSun, cloudCol, alpha);
              cloudOcclusion = alpha;
            }
          } else {
            // Stylized cumulus mode: sculpted puffs with crisp warm sunlit rims & cool bellies
            float fieldHere = sbSampleStylizedField(cloudUv);
            float stySoft = max(soft * 0.52, 0.02);
            float mask = smoothstep(covThresh - stySoft, covThresh + stySoft, fieldHere) * horizonFade;

            if (mask > 0.002) {
              float fieldSun = sbSampleStylizedField(cloudUv + sunStep * 0.52);
              float directional = clamp((fieldHere - fieldSun) * 2.8 + 0.52 + 0.28 * sunDir.y, 0.0, 1.0);
              float litBand = smoothstep(0.14, 0.86, directional);

              float rim = pow(clamp(cosTheta, 0.0, 1.0), 4.0) * uCloudSilverLining * (1.0 - mask * 0.35);
              vec3 topCol = uSunColor * (1.10 + rim * 0.70) * uCloudTint;
              vec3 bellyCol = mix(mix(uZenithColor * 0.82, uHorizonColor * 0.55, 0.32), uCloudShadowColor, uCloudCustomShadow);
              vec3 styCol = mix(bellyCol, topCol, litBand);
              styCol = mix(styCol, uHorizonColor * 1.04, pow(1.0 - elev, 4.5) * 0.42);

              float alpha = clamp(mask * clamp(uCloudDensity * 0.85, 0.1, 1.0), 0.0, 0.96);
              skyWithSun = mix(skyWithSun, styCol, alpha);
              cloudOcclusion = alpha;
            }
          }
        }

        // Ground hemisphere bounce below horizon
        float groundT = smoothstep(-0.22, 0.012, h);
        vec3 finalCol = mix(uGroundColor, skyWithSun, groundT);

        gl_FragColor = vec4(max(finalCol, vec3(0.0)), clamp(cloudOcclusion, 0.0, 1.0));
      }
    `,
  });
}

function createBakedSkyDomeMaterial(
  skyMap: THREE.Texture,
  sunDir: THREE.Vector3,
  sunColor: THREE.Color,
  sunDiscStrengthUniform: { value: number },
  moonFactorUniform: { value: number },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'StageblockBakedSkyDome',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uSkyMap: { value: skyMap },
      uSunDir: { value: sunDir },
      uSunColor: { value: sunColor },
      uSunDiscStrength: sunDiscStrengthUniform,
      uMoonFactor: moonFactorUniform,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSkyMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunDiscStrength;
      uniform float uMoonFactor;
      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        float u = atan(dir.z, dir.x) * 0.15915494309 + 0.5;
        float v = asin(clamp(dir.y, -1.0, 1.0)) * 0.31830988618 + 0.5;
        vec4 sampled = texture2D(uSkyMap, vec2(u, v));
        vec3 col = sampled.rgb;

        // Add sub-pixel crisp analytic 0.53-deg solar disc attenuated cleanly by baked cloud opacity
        float cosTheta = clamp(dot(dir, normalize(uSunDir)), -1.0, 1.0);
        float discInner = mix(0.99968, 0.99976, uMoonFactor);
        float discOuter = mix(0.99990, 0.99993, uMoonFactor);
        float crispDisc = smoothstep(discInner, discOuter, cosTheta) * uSunDiscStrength * smoothstep(-0.015, 0.008, dir.y);
        float sunPass = 1.0 - sampled.a * 0.92;
        col += uSunColor * crispDisc * sunPass;

        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
      }
    `,
  });
}

/**
 * Zero-asset continuous Time-of-Day physical sky (`0.0` Dawn → `0.35` Midday → `0.72` Golden Dusk → `1.0` Moonlight)
 * implementing single-scattering Rayleigh + Mie + Ozone shading, coupled directional/hemisphere lights,
 * caller-owned `scene.environmentIntensity` during PMREM bakes, explicit `{ immediateIbl, deferIbl }` control,
 * and spatially bounded foreground-clear aerial mist.
 */
export function createPhysicalSky(
  stage: StageHandle,
  opts: PhysicalSkyOptions = {},
): PhysicalSkyHandle {
  const azimuthOffsetDeg = opts.azimuthOffsetDeg ?? 0;
  const maxSafeSkyRadius = Math.max(40, stage.camera.far * 0.85);
  const skyRadius = opts.skyRadius ?? Math.min(380, maxSafeSkyRadius);
  const shadowMapSize = opts.shadowMapSize ?? 2048;
  const shadowFrustumSize = opts.shadowFrustumSize ?? 32;
  const iblBakeThreshold = Math.max(0.001, opts.iblBakeThreshold ?? 0.025);
  const turbidity = Math.max(0.2, opts.turbidity ?? 1.0);

  let currentTime = THREE.MathUtils.clamp(opts.time ?? 0.72, 0, 1);
  let lastBakedTime = -999;
  let deferredBakeTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const sunDirection = new THREE.Vector3(0, 1, 0);
  const wantBakeSky = opts.bakeSky !== false;
  const bakeW = Math.max(256, Math.round(opts.bakeSize?.[0] ?? 1024));
  const bakeH = Math.max(128, Math.round(opts.bakeSize?.[1] ?? 512));
  const bakeIntervalSec = 1 / Math.max(1, opts.bakeHz ?? 8);
  const canRenderToTarget =
    wantBakeSky &&
    typeof (stage.renderer as { getDrawingBufferSize?: unknown }).getDrawingBufferSize === 'function' &&
    Boolean(stage.renderer.capabilities?.isWebGL2);

  const skyUniforms: PhysicalSkyUniformMap = {
    uSunDir: { value: sunDirection.clone() },
    uSunColor: { value: new THREE.Color('#ffa64d') },
    uZenithColor: { value: new THREE.Color('#071f5e') },
    uHorizonColor: { value: new THREE.Color('#ff9638') },
    uGroundColor: { value: new THREE.Color('#2b211a') },
    uMieG: { value: 0.82 },
    uMieStrength: { value: 0.85 },
    uSunDiscStrength: { value: 13.5 },
    uTurbidity: { value: turbidity },
    uMoonFactor: { value: 0.0 },
    uCloudEnabled: { value: 0.0 },
    uCloudStyle: { value: 0.0 },
    uCloudCoverage: { value: 0.48 },
    uCloudDensity: { value: 1.15 },
    uCloudSoftness: { value: 0.35 },
    uCloudScale: { value: 1.0 },
    uCloudAltitude: { value: 0.28 },
    uCloudThickness: { value: 0.14 },
    uCloudWindOffset: { value: new THREE.Vector2(0, 0) },
    uCloudSilverLining: { value: 0.65 },
    uCloudTint: { value: new THREE.Color('#ffffff') },
    uCloudShadowColor: { value: new THREE.Color('#3d4e70') },
    uCloudCustomShadow: { value: 0.0 },
    uCirrusStrength: { value: THREE.MathUtils.clamp(opts.cirrus ?? 0.38, 0, 1) },
    uBakeEquirect: { value: canRenderToTarget ? 1.0 : 0.0 },
  };

  const cloudUniforms: Record<string, THREE.IUniform<unknown>> = {
    uCloudEnabled: skyUniforms.uCloudEnabled,
    uCloudStyle: skyUniforms.uCloudStyle,
    uCloudCoverage: skyUniforms.uCloudCoverage,
    uCloudDensity: skyUniforms.uCloudDensity,
    uCloudSoftness: skyUniforms.uCloudSoftness,
    uCloudScale: skyUniforms.uCloudScale,
    uCloudAltitude: skyUniforms.uCloudAltitude,
    uCloudThickness: skyUniforms.uCloudThickness,
    uCloudWindOffset: skyUniforms.uCloudWindOffset,
    uCloudSilverLining: skyUniforms.uCloudSilverLining,
    uCloudTint: skyUniforms.uCloudTint,
    uCloudShadowColor: skyUniforms.uCloudShadowColor,
    uCloudCustomShadow: skyUniforms.uCloudCustomShadow,
  };

  let cloudWindSpeed = 0.018;
  const cloudWindDir = new THREE.Vector2(0.85, 0.52).normalize();
  let cloudElapsed = 0;

  function applyCloudOptions(cloudOpts: boolean | Partial<SkyCloudsOptions>): void {
    if (typeof cloudOpts === 'boolean') {
      skyUniforms.uCloudEnabled.value = cloudOpts ? 1.0 : 0.0;
      return;
    }
    if (!cloudOpts) return;

    const enabled = cloudOpts.enabled ?? true;
    skyUniforms.uCloudEnabled.value = enabled ? 1.0 : 0.0;

    if (cloudOpts.style !== undefined) {
      skyUniforms.uCloudStyle.value = cloudOpts.style === 'stylized' ? 1.0 : 0.0;
    }
    if (cloudOpts.coverage !== undefined) {
      skyUniforms.uCloudCoverage.value = THREE.MathUtils.clamp(cloudOpts.coverage, 0, 1);
    }
    if (cloudOpts.density !== undefined) {
      skyUniforms.uCloudDensity.value = THREE.MathUtils.clamp(cloudOpts.density, 0.1, 3.0);
    }
    if (cloudOpts.softness !== undefined) {
      skyUniforms.uCloudSoftness.value = THREE.MathUtils.clamp(cloudOpts.softness, 0.05, 1.0);
    }
    if (cloudOpts.scale !== undefined) {
      skyUniforms.uCloudScale.value = Math.max(0.1, cloudOpts.scale);
    }
    if (cloudOpts.altitude !== undefined) {
      skyUniforms.uCloudAltitude.value = THREE.MathUtils.clamp(cloudOpts.altitude, 0.05, 2.0);
    }
    if (cloudOpts.thickness !== undefined) {
      skyUniforms.uCloudThickness.value = THREE.MathUtils.clamp(cloudOpts.thickness, 0.02, 1.0);
    }
    if (cloudOpts.windSpeed !== undefined) {
      cloudWindSpeed = cloudOpts.windSpeed;
    }
    if (cloudOpts.windDirection !== undefined) {
      cloudWindDir.set(cloudOpts.windDirection[0], cloudOpts.windDirection[1]);
      if (cloudWindDir.lengthSq() > 1e-8) {
        cloudWindDir.normalize();
      } else {
        cloudWindDir.set(0.85, 0.52).normalize();
      }
    }
    if (cloudOpts.silverLining !== undefined) {
      skyUniforms.uCloudSilverLining.value = Math.max(0, cloudOpts.silverLining);
    }
    if (cloudOpts.tint !== undefined) {
      skyUniforms.uCloudTint.value.set(cloudOpts.tint);
    }
    if (cloudOpts.shadowColor !== undefined) {
      skyUniforms.uCloudShadowColor.value.set(cloudOpts.shadowColor);
      skyUniforms.uCloudCustomShadow.value = 1.0;
    }

    skyUniforms.uCloudWindOffset.value.set(
      cloudWindDir.x * cloudWindSpeed * cloudElapsed,
      cloudWindDir.y * cloudWindSpeed * cloudElapsed,
    );
  }

  if (opts.clouds !== undefined) {
    applyCloudOptions(opts.clouds);
  }

  const customMistAwayColor =
    opts.mistAwayColor !== undefined ? new THREE.Color(opts.mistAwayColor) : null;
  const mistUniforms: Record<string, THREE.IUniform<unknown>> = {
    uSbMistColor: { value: new THREE.Color('#dba680') },
    uSbMistAwayColor: { value: new THREE.Color(opts.mistAwayColor ?? '#4f6492') },
    uSbMistSunColor: { value: new THREE.Color('#ffa858') },
    uSbMistSunDir: { value: sunDirection.clone() },
    uSbMistStart: { value: Math.max(0, opts.mistStartDist ?? 100) },
    uSbMistEnd: { value: Math.max(20, opts.mistEndDist ?? 260) },
    uSbMistMaxOpacity: { value: THREE.MathUtils.clamp(opts.mistMaxOpacity ?? 0.52, 0, 1) },
    uSbMistBaseY: { value: opts.mistBaseY ?? 0 },
    uSbMistHeightFalloff: { value: Math.max(1, opts.mistHeightFalloff ?? 28) },
    uSbMistValleyDensity: { value: Math.max(0, opts.valleyMistDensity ?? 0) },
    uSbMistValleyFalloff: { value: Math.max(0.001, opts.valleyMistFalloff ?? 0.045) },
    uSbMistValleyBaseY: { value: opts.valleyMistBaseY ?? 0 },
    uSbSunlineEnabled: {
      value: opts.sunlineY !== undefined && opts.sunlineY !== null ? 1.0 : 0.0,
    },
    uSbSunlineY: { value: opts.sunlineY ?? 0 },
    uSbSunlineSoft: { value: Math.max(0.5, opts.sunlineSoftness ?? 24) },
  };
  let currentElevDeg = 9.5;
  let currentAzDeg = 66 + azimuthOffsetDeg;

  const skyGeometry = new THREE.SphereGeometry(skyRadius, 40, 24);
  const skyShaderMaterial = createPhysicalSkyMaterial(skyUniforms, canRenderToTarget);

  let skyBakeTarget: THREE.WebGLRenderTarget | null = null;
  let skyBakeScene: THREE.Scene | null = null;
  let skyBakeCamera: THREE.OrthographicCamera | null = null;
  let skyBakeQuadGeo: THREE.BufferGeometry | null = null;
  let bakedDomeMaterial: THREE.ShaderMaterial | null = null;
  let lastBakedCloudElapsed = -999;

  if (canRenderToTarget) {
    skyBakeTarget = new THREE.WebGLRenderTarget(bakeW, bakeH, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    skyBakeTarget.texture.name = 'StageblockPhysicalSky.equirectHDR';
    skyBakeTarget.texture.mapping = THREE.EquirectangularReflectionMapping;

    skyBakeQuadGeo = new THREE.BufferGeometry();
    skyBakeQuadGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    skyBakeQuadGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const bakeQuad = new THREE.Mesh(skyBakeQuadGeo, skyShaderMaterial);
    bakeQuad.frustumCulled = false;
    skyBakeScene = new THREE.Scene();
    skyBakeScene.add(bakeQuad);
    skyBakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    bakedDomeMaterial = createBakedSkyDomeMaterial(
      skyBakeTarget.texture,
      skyUniforms.uSunDir.value,
      skyUniforms.uSunColor.value,
      skyUniforms.uSunDiscStrength,
      skyUniforms.uMoonFactor,
    );
  }

  const skyMaterial = bakedDomeMaterial ?? skyShaderMaterial;
  const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
  skyMesh.name = 'stageblock_physical_sky';
  skyMesh.frustumCulled = false;
  skyMesh.castShadow = false;
  skyMesh.receiveShadow = false;
  skyMesh.onBeforeRender = (_renderer, _scene, cam) => {
    cam.getWorldPosition(skyMesh.position);
    skyMesh.updateMatrixWorld();
  };
  skyMesh.userData.stageblock = {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };
  stage.scene.add(skyMesh);

  function bakeSkyTexture(): void {
    if (disposed || !skyBakeTarget || !skyBakeScene || !skyBakeCamera) return;
    const prevTarget = stage.renderer.getRenderTarget();
    const prevAutoClear = stage.renderer.autoClear;
    const prevScissorTest =
      typeof stage.renderer.getScissorTest === 'function' ? stage.renderer.getScissorTest() : false;
    try {
      stage.renderer.setRenderTarget(skyBakeTarget);
      if (typeof stage.renderer.setScissorTest === 'function') {
        stage.renderer.setScissorTest(false);
      }
      stage.renderer.autoClear = false;
      stage.renderer.render(skyBakeScene, skyBakeCamera);
      lastBakedCloudElapsed = cloudElapsed;
    } finally {
      stage.renderer.setRenderTarget(prevTarget);
      if (typeof stage.renderer.setScissorTest === 'function') {
        stage.renderer.setScissorTest(prevScissorTest);
      }
      stage.renderer.autoClear = prevAutoClear;
    }
  }

  const shadowsEnabled = stage.renderer.shadowMap.enabled;
  const sunLight = new THREE.DirectionalLight('#ffa858', 3.1);
  sunLight.name = 'stageblock_physical_sun';
  sunLight.target.position.set(0, 0, 0);
  sunLight.castShadow = shadowsEnabled;
  sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -shadowFrustumSize;
  sunLight.shadow.camera.right = shadowFrustumSize;
  sunLight.shadow.camera.top = shadowFrustumSize;
  sunLight.shadow.camera.bottom = -shadowFrustumSize;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.022;
  sunLight.shadow.radius = 2.8;
  sunLight.shadow.camera.updateProjectionMatrix();
  stage.scene.add(sunLight);
  stage.scene.add(sunLight.target);

  // Coupled opposite-azimuth cool sky-bounce fill light (zero shadow-map overhead; sculpts shaded faces like UE5 Lumen GI!)
  const bounceLight = new THREE.DirectionalLight('#6d90c8', 0.44);
  bounceLight.name = 'stageblock_physical_sky_bounce';
  bounceLight.castShadow = false;
  bounceLight.target.position.set(0, 0, 0);
  stage.scene.add(bounceLight);
  stage.scene.add(bounceLight.target);

  const hemiLight = new THREE.HemisphereLight('#6a82b5', '#3f3228', 0.52);
  hemiLight.name = 'stageblock_physical_hemi';
  stage.scene.add(hemiLight);

  const pmremGenerator = new THREE.PMREMGenerator(stage.renderer);
  const iblScene = new THREE.Scene();
  const iblGeo = new THREE.SphereGeometry(10, 24, 16);
  const iblMesh = new THREE.Mesh(iblGeo, skyMaterial);
  iblScene.add(iblMesh);
  let envRenderTarget: THREE.WebGLRenderTarget | null = null;

  // Set environmentIntensity ONCE synchronously if requested; bakeIbl() NEVER overwrites it afterward!
  if (opts.envIntensity !== undefined) {
    stage.scene.environmentIntensity = opts.envIntensity;
  }

  function bakeIbl(): void {
    if (disposed) return;
    if (deferredBakeTimer !== null) {
      clearTimeout(deferredBakeTimer);
      deferredBakeTimer = null;
    }
    bakeSkyTexture();
    const prev = envRenderTarget;
    if (skyBakeTarget && typeof pmremGenerator.fromEquirectangular === 'function') {
      envRenderTarget = pmremGenerator.fromEquirectangular(skyBakeTarget.texture);
    } else {
      envRenderTarget = pmremGenerator.fromScene(iblScene, 0.04);
    }
    stage.scene.environment = envRenderTarget.texture;
    lastBakedTime = currentTime;
    if (prev) prev.dispose();
  }

  function evaluateTime(tNorm: number): void {
    const t = THREE.MathUtils.clamp(tNorm, 0, 1);
    currentTime = t;

    let k0 = KEYFRAMES[0];
    let k1 = KEYFRAMES[KEYFRAMES.length - 1];
    for (let i = 0; i < KEYFRAMES.length - 1; i++) {
      if (t >= KEYFRAMES[i].t && t <= KEYFRAMES[i + 1].t) {
        k0 = KEYFRAMES[i];
        k1 = KEYFRAMES[i + 1];
        break;
      }
    }
    const span = Math.max(1e-5, k1.t - k0.t);
    const localU = THREE.MathUtils.clamp((t - k0.t) / span, 0, 1);
    const s = localU * localU * (3 - 2 * localU); // smoothstep interpolation

    const elevDeg = THREE.MathUtils.lerp(k0.elevationDeg, k1.elevationDeg, s);
    const azDeg = THREE.MathUtils.lerp(k0.azimuthDeg, k1.azimuthDeg, s) + azimuthOffsetDeg;
    currentElevDeg = elevDeg;
    currentAzDeg = azDeg;
    computeArcDirection(azDeg, elevDeg, sunDirection);

    skyUniforms.uSunDir.value.copy(sunDirection);
    skyUniforms.uSunColor.value.copy(k0.sunColor).lerp(k1.sunColor, s);
    skyUniforms.uZenithColor.value.copy(k0.zenithTint).lerp(k1.zenithTint, s);
    skyUniforms.uHorizonColor.value.copy(k0.horizonTint).lerp(k1.horizonTint, s);
    skyUniforms.uGroundColor.value.copy(k0.hemiGround).lerp(k1.hemiGround, s);
    skyUniforms.uMieG.value = THREE.MathUtils.lerp(k0.mieG, k1.mieG, s);
    skyUniforms.uMieStrength.value = THREE.MathUtils.lerp(k0.mieStrength, k1.mieStrength, s);
    skyUniforms.uSunDiscStrength.value = THREE.MathUtils.lerp(
      k0.sunDiscStrength,
      k1.sunDiscStrength,
      s,
    );
    skyUniforms.uMoonFactor.value = THREE.MathUtils.lerp(k0.moonFactor, k1.moonFactor, s);

    const sunHorizonFade = THREE.MathUtils.smoothstep(elevDeg, 0.0, 2.5);
    sunLight.position.copy(sunDirection).multiplyScalar(110);
    sunLight.color.copy(skyUniforms.uSunColor.value);
    sunLight.intensity =
      THREE.MathUtils.lerp(k0.sunIntensity, k1.sunIntensity, s) * sunHorizonFade;
    sunLight.castShadow = shadowsEnabled && elevDeg > 0.5;

    // Opposite-azimuth cool sky bounce sculpts shadow sides with chromatic depth instead of flat grey ambient
    bounceLight.position.set(
      -sunDirection.x * 80,
      Math.max(0.32, sunDirection.y * 0.55 + 0.34) * 80,
      -sunDirection.z * 80,
    );
    bounceLight.color.copy(skyUniforms.uZenithColor.value).lerp(skyUniforms.uHorizonColor.value, 0.38);
    bounceLight.intensity = THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, s) * 0.68;

    hemiLight.color.copy(k0.hemiSky).lerp(k1.hemiSky, s);
    hemiLight.groundColor.copy(k0.hemiGround).lerp(k1.hemiGround, s);
    hemiLight.intensity = THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, s) * 0.84;

    (mistUniforms.uSbMistColor.value as THREE.Color).copy(k0.mistColor).lerp(k1.mistColor, s);
    if (customMistAwayColor) {
      (mistUniforms.uSbMistAwayColor.value as THREE.Color).copy(customMistAwayColor);
    } else {
      (mistUniforms.uSbMistAwayColor.value as THREE.Color)
        .copy(k0.mistAwayColor)
        .lerp(k1.mistAwayColor, s);
    }
    (mistUniforms.uSbMistSunColor.value as THREE.Color).copy(skyUniforms.uSunColor.value);
    (mistUniforms.uSbMistSunDir.value as THREE.Vector3).copy(sunDirection);
    const baseOpacity = THREE.MathUtils.clamp(opts.mistMaxOpacity ?? 0.52, 0, 1);
    mistUniforms.uSbMistMaxOpacity.value =
      baseOpacity * THREE.MathUtils.lerp(k0.mistStrength, k1.mistStrength, s);
  }

  function setTime(t: number, timeOpts: SetTimeOptions = {}): void {
    if (disposed) return;
    evaluateTime(t);
    bakeSkyTexture();

    if (timeOpts.immediateIbl) {
      bakeIbl();
      return;
    }

    if (timeOpts.deferIbl) {
      if (Math.abs(currentTime - lastBakedTime) >= iblBakeThreshold && deferredBakeTimer === null) {
        deferredBakeTimer = setTimeout(() => {
          deferredBakeTimer = null;
          bakeIbl();
        }, 60);
      }
      return;
    }

    // Default: deterministic synchronous bake only when crossing iblBakeThreshold (no hidden timers)
    if (Math.abs(currentTime - lastBakedTime) >= iblBakeThreshold) {
      bakeIbl();
    }
  }

  function applyAerialMist<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
    material: T,
  ): T {
    appendShaderHook(material, 'sky_mist_v2', (shader) => {
      for (const [k, u] of Object.entries(mistUniforms)) {
        shader.uniforms[k] = u;
      }

      if (!shader.vertexShader.includes('vSbMistWorldPos')) {
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>\nvarying vec3 vSbMistWorldPos;`,
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            {
              vec4 sbMw = vec4( transformed, 1.0 );
              #ifdef USE_BATCHING
                sbMw = batchingMatrix * sbMw;
              #endif
              #ifdef USE_INSTANCING
                sbMw = instanceMatrix * sbMw;
              #endif
              sbMw = modelMatrix * sbMw;
              vSbMistWorldPos = sbMw.xyz;
            }`,
          );
      }

      if (!shader.fragmentShader.includes('uSbMistColor')) {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>\nvarying vec3 vSbMistWorldPos;\n${MIST_PARS_FRAGMENT}`,
          )
          .replace('#include <fog_fragment>', buildMistFragmentChunk('vSbMistWorldPos'));
      }
    });

    return material;
  }

  function setClouds(cloudOpts: boolean | Partial<SkyCloudsOptions>): void {
    if (disposed) return;
    applyCloudOptions(cloudOpts);
    bakeSkyTexture();
  }

  function setSunline(y: number | null, softness?: number): void {
    if (disposed) return;
    if (y === null || !Number.isFinite(y)) {
      mistUniforms.uSbSunlineEnabled.value = 0.0;
      return;
    }
    mistUniforms.uSbSunlineEnabled.value = 1.0;
    mistUniforms.uSbSunlineY.value = y;
    if (softness !== undefined && Number.isFinite(softness)) {
      mistUniforms.uSbSunlineSoft.value = Math.max(0.5, softness);
    }
  }

  function applyArtDirection(preset: SkyArtDirectionInput): void {
    if (disposed) return;
    if (preset.sun) {
      if (
        (preset.sun.elevationDeg !== undefined && preset.sun.elevationDeg !== null) ||
        preset.sun.azimuthDeg !== undefined
      ) {
        if (preset.sun.elevationDeg !== undefined && preset.sun.elevationDeg !== null) {
          currentElevDeg = preset.sun.elevationDeg;
        }
        if (preset.sun.azimuthDeg !== undefined) {
          currentAzDeg = preset.sun.azimuthDeg + azimuthOffsetDeg;
        }
        computeArcDirection(currentAzDeg, currentElevDeg, sunDirection);
        skyUniforms.uSunDir.value.copy(sunDirection);
        sunLight.position.copy(sunDirection).multiplyScalar(110);
        (mistUniforms.uSbMistSunDir.value as THREE.Vector3).copy(sunDirection);
      }
      if (preset.sun.color !== undefined) {
        sunLight.color.set(preset.sun.color);
        skyUniforms.uSunColor.value.set(preset.sun.color);
        (mistUniforms.uSbMistSunColor.value as THREE.Color).set(preset.sun.color);
      }
      if (preset.sun.intensity !== undefined && Number.isFinite(preset.sun.intensity)) {
        sunLight.intensity = preset.sun.intensity;
      }
      sunLight.castShadow = shadowsEnabled && currentElevDeg > 0.5;
    }
    if (preset.fill) {
      if (preset.fill.skyColor !== undefined) {
        hemiLight.color.set(preset.fill.skyColor);
        skyUniforms.uZenithColor.value.set(preset.fill.skyColor).multiplyScalar(0.45);
      }
      if (preset.fill.groundColor !== undefined) {
        hemiLight.groundColor.set(preset.fill.groundColor);
        skyUniforms.uGroundColor.value.set(preset.fill.groundColor);
      }
      if (preset.fill.intensity !== undefined && Number.isFinite(preset.fill.intensity)) {
        hemiLight.intensity = preset.fill.intensity;
      }
    }
    if (preset.fog?.sunColor !== undefined || preset.sun?.color !== undefined) {
      skyUniforms.uHorizonColor.value.set(preset.fog?.sunColor ?? preset.sun!.color!);
    }
    if (preset.fog) {
      if (preset.fog.sunColor !== undefined) {
        (mistUniforms.uSbMistColor.value as THREE.Color).set(preset.fog.sunColor);
      }
      if (preset.fog.awayColor !== undefined) {
        (mistUniforms.uSbMistAwayColor.value as THREE.Color).set(preset.fog.awayColor);
      }
      if (preset.fog.maxOpacity !== undefined && Number.isFinite(preset.fog.maxOpacity)) {
        mistUniforms.uSbMistMaxOpacity.value = THREE.MathUtils.clamp(preset.fog.maxOpacity, 0, 1);
      } else if (preset.fog.density !== undefined && Number.isFinite(preset.fog.density)) {
        const d = Math.max(0, preset.fog.density);
        if (d === 0) {
          mistUniforms.uSbMistMaxOpacity.value = 0;
        } else if (d <= 0.1) {
          mistUniforms.uSbMistMaxOpacity.value = THREE.MathUtils.clamp(
            1 - Math.exp(-d * 120),
            0.15,
            0.88,
          );
          mistUniforms.uSbMistStart.value = THREE.MathUtils.clamp(0.45 / d, 15, 160);
          mistUniforms.uSbMistEnd.value = THREE.MathUtils.clamp(1.35 / d, 65, 420);
        } else {
          mistUniforms.uSbMistMaxOpacity.value = THREE.MathUtils.clamp(d, 0, 1);
        }
      }
      if (preset.fog.valleyDensity !== undefined && Number.isFinite(preset.fog.valleyDensity)) {
        mistUniforms.uSbMistValleyDensity.value = Math.max(0, preset.fog.valleyDensity);
      }
    }
    bounceLight.position.set(
      -sunDirection.x * 80,
      Math.max(0.32, sunDirection.y * 0.55 + 0.34) * 80,
      -sunDirection.z * 80,
    );
    bounceLight.color
      .copy(skyUniforms.uZenithColor.value)
      .lerp(skyUniforms.uHorizonColor.value, 0.38);
    bounceLight.intensity = hemiLight.intensity * 0.8;
    bakeIbl();
  }

  function update(dt: number, elapsed?: number): void {
    if (disposed) return;
    skyMesh.position.copy(stage.camera.position);
    skyMesh.updateMatrixWorld();
    if (elapsed !== undefined && Number.isFinite(elapsed)) {
      cloudElapsed = elapsed;
    } else {
      cloudElapsed += Math.max(0, dt);
    }
    skyUniforms.uCloudWindOffset.value.set(
      cloudWindDir.x * cloudWindSpeed * cloudElapsed,
      cloudWindDir.y * cloudWindSpeed * cloudElapsed,
    );
    if (skyBakeTarget && skyUniforms.uCloudEnabled.value > 0.5) {
      const deltaBaked = Math.abs(cloudElapsed - lastBakedCloudElapsed);
      // Re-bake deterministically when elapsed jumps (renderFrame) or at throttled bakeHz during live playback
      if (deltaBaked >= bakeIntervalSec || (dt === 0 && deltaBaked > 1e-4)) {
        bakeSkyTexture();
      }
    }
  }

  // Initial synchronous evaluation + IBL bake
  evaluateTime(currentTime);
  bakeIbl();

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (deferredBakeTimer !== null) {
      clearTimeout(deferredBakeTimer);
      deferredBakeTimer = null;
    }
    stage.scene.remove(skyMesh);
    stage.scene.remove(sunLight);
    stage.scene.remove(sunLight.target);
    stage.scene.remove(bounceLight);
    stage.scene.remove(bounceLight.target);
    stage.scene.remove(hemiLight);
    if (envRenderTarget) {
      if (stage.scene.environment === envRenderTarget.texture) {
        stage.scene.environment = null;
      }
      envRenderTarget.dispose();
      envRenderTarget = null;
    }
    iblGeo.dispose();
    skyGeometry.dispose();
    skyShaderMaterial.dispose();
    if (bakedDomeMaterial) {
      bakedDomeMaterial.dispose();
    }
    if (skyBakeQuadGeo) {
      skyBakeQuadGeo.dispose();
    }
    if (skyBakeTarget) {
      skyBakeTarget.dispose();
      skyBakeTarget = null;
    }
    pmremGenerator.dispose();
    sunLight.dispose();
    bounceLight.dispose();
    hemiLight.dispose();
  }

  return {
    sunDirection,
    sunLight,
    bounceLight,
    hemiLight,
    skyMesh,
    get skyTexture() {
      return skyBakeTarget ? skyBakeTarget.texture : null;
    },
    mistUniforms,
    cloudUniforms,
    mistParsFragment: MIST_PARS_FRAGMENT,
    mistFragment: MIST_WATER_FRAGMENT,
    getTime: () => currentTime,
    setTime,
    update,
    setClouds,
    setSunline,
    applyArtDirection,
    bakeIbl,
    applyAerialMist,
    dispose,
  };
}

// ============================================================================
// Volumetric Crepuscular Sunbeams / God-Ray Shafts (v2.1 — 1 Draw Call)
// ============================================================================

export interface SunShaftsOptions {
  /** World-space origin anchors where shafts stream diagonally down from the sun (e.g. near tree canopies / eaves). */
  anchors: Array<[number, number, number]>;
  /** Shaft width in meters (default `3.8`). */
  width?: number;
  /** Shaft length in meters (default `18.0`). */
  length?: number;
  /** Subtle warm additive haze opacity `[0.02..0.35]` (default `0.11`). */
  opacity?: number;
  /** Sunbeam tint color (defaults to `sky.sunLight.color`). */
  color?: THREE.ColorRepresentation;
  /** Animated volumetric dust-mote density modulation strength in `[0..1]` (default `0.35`). */
  dustModulation?: number;
  /** Smoothly attenuate sun shafts near the horizon / low sun elevation and ground plane (default `true`). */
  horizonFade?: boolean;
  /** Optional world-Y ground elevation for smooth bottom contact fade when `horizonFade` is enabled. */
  groundY?: number;
  name?: string;
}

export interface SunShaftsHandle {
  readonly mesh: THREE.InstancedMesh;
  readonly material: THREE.ShaderMaterial;
  update(dt: number, elapsed?: number): void;
  dispose(): void;
}

/**
 * Renders ultra-lightweight additive crepuscular sunbeams streaming along `sky.sunDirection`
 * through tree canopies and architectural eaves (1 draw call, < 0.15ms GPU).
 */
export function createSunShafts(
  sky: Pick<PhysicalSkyHandle, 'sunDirection' | 'sunLight'>,
  opts: SunShaftsOptions,
): SunShaftsHandle {
  const width = Math.max(0.5, opts.width ?? 3.8);
  const length = Math.max(2.0, opts.length ?? 18.0);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.11, 0.01, 0.45);
  const dustModulation = THREE.MathUtils.clamp(opts.dustModulation ?? 0.35, 0, 1);
  const horizonFade = opts.horizonFade !== false;
  const hasGroundY = opts.groundY !== undefined && Number.isFinite(opts.groundY);
  const groundY = hasGroundY ? opts.groundY! : 0;
  const anchors = opts.anchors.length > 0 ? opts.anchors : [[0, 6, 0]];

  // Crossed dual-plane shaft quad centered vertically along -Y so it aims cleanly down sun rays
  const p1 = new THREE.PlaneGeometry(width, length, 1, 1);
  p1.translate(0, -length * 0.5, 0);
  const p2 = new THREE.PlaneGeometry(width, length, 1, 1);
  p2.rotateY(Math.PI * 0.5);
  p2.translate(0, -length * 0.5, 0);

  const pos1 = p1.attributes.position as THREE.BufferAttribute;
  const pos2 = p2.attributes.position as THREE.BufferAttribute;
  const uv1 = p1.attributes.uv as THREE.BufferAttribute;
  const uv2 = p2.attributes.uv as THREE.BufferAttribute;
  const n1 = p1.attributes.normal as THREE.BufferAttribute;
  const n2 = p2.attributes.normal as THREE.BufferAttribute;

  const positions = new Float32Array((pos1.count + pos2.count) * 3);
  const normals = new Float32Array((n1.count + n2.count) * 3);
  const uvs = new Float32Array((uv1.count + uv2.count) * 2);
  positions.set(pos1.array as Float32Array, 0);
  positions.set(pos2.array as Float32Array, pos1.count * 3);
  normals.set(n1.array as Float32Array, 0);
  normals.set(n2.array as Float32Array, n1.count * 3);
  uvs.set(uv1.array as Float32Array, 0);
  uvs.set(uv2.array as Float32Array, uv1.count * 2);
  const idx1 = p1.index!.array;
  const idx2 = p2.index!.array;
  const indices = new Uint16Array(idx1.length + idx2.length);
  indices.set(idx1, 0);
  for (let i = 0; i < idx2.length; i++) {
    indices[idx1.length + i] = idx2[i] + pos1.count;
  }
  p1.dispose();
  p2.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const uniforms = {
    uColor: { value: new THREE.Color(opts.color ?? sky.sunLight.color) },
    uOpacity: { value: opacity },
    uTime: { value: 0 },
    uSunDir: { value: sky.sunDirection.clone().normalize() },
    uDustModulation: { value: dustModulation },
    uHorizonFade: { value: horizonFade ? 1.0 : 0.0 },
    uHasGroundY: { value: hasGroundY ? 1.0 : 0.0 },
    uGroundY: { value: groundY },
  };

  const material = new THREE.ShaderMaterial({
    name: `${opts.name ?? 'stageblock_sun_shafts'}_mat`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 wp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vec3 wn = normal;
        #ifdef USE_INSTANCING
          wn = mat3(instanceMatrix) * wn;
        #endif
        vWorldNormal = normalize(mat3(modelMatrix) * wn);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uDustModulation;
      uniform float uHorizonFade;
      uniform float uHasGroundY;
      uniform float uGroundY;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float sbShaftHash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float sbShaftNoise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = sbShaftHash31(i + vec3(0.0, 0.0, 0.0));
        float n100 = sbShaftHash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = sbShaftHash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = sbShaftHash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = sbShaftHash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = sbShaftHash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = sbShaftHash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = sbShaftHash31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        float nxy0 = mix(nx00, nx10, f.y);
        float nxy1 = mix(nx01, nx11, f.y);
        return mix(nxy0, nxy1, f.z);
      }

      void main() {
        // Soft Gaussian lateral falloff + smooth top/bottom fade (max(..., 0.0) prevents pow(neg, 2.2) NaN at vUv.x == 1.0!)
        float edgeX = max(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 0.0);
        float beamProfile = pow(edgeX, 2.2);
        float bottomEdge = uHorizonFade > 0.5 ? 0.30 : 0.22;
        float lenFade = smoothstep(0.0, bottomEdge, vUv.y) * (1.0 - smoothstep(0.68, 1.0, vUv.y));

        // Gentle multi-ray shimmer mimicking sunlight filtering through moving leaves
        float rays = 0.65 + 0.35 * sin(vUv.x * 18.0 + uTime * 0.45 + vWorldPos.x * 0.3);

        // Optional drifting atmospheric dust-mote density modulation
        float dustField = 1.0;
        if (uDustModulation > 0.001) {
          vec3 dp = vWorldPos * 0.42 + vec3(uTime * 0.08, -uTime * 0.05, uTime * 0.06);
          float d1 = sbShaftNoise3(dp);
          float d2 = sbShaftNoise3(dp * 2.15 + vec3(7.3, -4.1, 3.7) - vec3(0.0, uTime * 0.09, 0.0));
          float dustVal = d1 * 0.65 + d2 * 0.35;
          dustField = mix(1.0, 0.45 + 0.95 * smoothstep(0.18, 0.85, dustVal), uDustModulation);
        }

        // Hide edge-on card planes smoothly so shafts never show flat edges
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max(length(toCam), 0.0001);
        vec3 viewDir = toCam / camDist;
        float viewSoft = pow(max(abs(dot(normalize(vWorldNormal), viewDir)), 0.0), 1.15);
        vec3 sunNorm = normalize(uSunDir);
        float sunForward = 0.35 + 0.65 * pow(clamp(dot(-viewDir, sunNorm), 0.0, 1.0), 1.8);
        float sunUp = smoothstep(0.0, 0.16, sunNorm.y);

        // Smooth horizon / distance / ground-contact attenuation
        float horizonAtten = 1.0;
        if (uHorizonFade > 0.5) {
          float sunHorizon = smoothstep(0.02, 0.22, sunNorm.y);
          float distFade = 1.0 - smoothstep(45.0, 145.0, camDist);
          float nearFade = smoothstep(0.4, 2.0, camDist);
          float groundAtten = uHasGroundY > 0.5
            ? smoothstep(uGroundY - 0.12, uGroundY + 1.15, vWorldPos.y)
            : 1.0;
          horizonAtten = sunHorizon * distFade * nearFade * groundAtten;
        }

        float alpha = beamProfile * lenFade * rays * dustField * viewSoft * sunForward * sunUp * horizonAtten * uOpacity;
        if (!(alpha >= 0.002)) discard;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, material, anchors.length);
  mesh.name = opts.name ?? 'stageblock_sun_shafts';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.userData.stageblock = {
    role: 'atmosphere',
    excludeFromGtao: true,
    allowFloat: true,
    allowOverlap: true,
  };

  const dummy = new THREE.Object3D();
  const downAxis = new THREE.Vector3(0, -1, 0);
  const rayDir = new THREE.Vector3();
  const qAlign = new THREE.Quaternion();
  const lastSunDir = new THREE.Vector3();

  const updateMatrices = (): void => {
    lastSunDir.copy(sky.sunDirection).normalize();
    rayDir.copy(lastSunDir).negate();
    qAlign.setFromUnitVectors(downAxis, rayDir);
    for (let i = 0; i < anchors.length; i++) {
      const [ax, ay, az] = anchors[i];
      dummy.position.set(ax, ay, az);
      dummy.quaternion.copy(qAlign);
      const scaleW = 0.85 + ((i * 37) % 10) * 0.04;
      dummy.scale.set(scaleW, 1.0, scaleW);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  updateMatrices();

  let simTime = 0;

  return {
    mesh,
    material,
    update(dt: number, elapsed?: number) {
      simTime = elapsed !== undefined && elapsed > 0 ? elapsed : simTime + dt;
      uniforms.uTime.value = simTime;
      uniforms.uSunDir.value.copy(sky.sunDirection).normalize();
      if (uniforms.uSunDir.value.distanceToSquared(lastSunDir) > 1e-6) {
        updateMatrices();
      }
      if (opts.color === undefined) {
        uniforms.uColor.value.copy(sky.sunLight.color);
      }
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
