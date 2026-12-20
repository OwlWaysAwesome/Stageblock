import * as THREE from 'three';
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
  /** Mie scattering turbidity multiplier (default `1.0`). */
  turbidity?: number;
  /** Optional volumetric/stylized procedural clouds rendered inside the sky dome shader (default `false`). */
  clouds?: boolean | SkyCloudsOptions;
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
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyMesh: THREE.Mesh;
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
  mistStrength: number;
  mieG: number;
  mieStrength: number;
  sunDiscStrength: number;
  moonFactor: number;
}

const KEYFRAMES: SkyKeyframe[] = [
  {
    // 0.00 Dawn
    t: 0.0,
    elevationDeg: 7,
    azimuthDeg: -72,
    sunColor: new THREE.Color('#ffad72'),
    sunIntensity: 2.35,
    hemiSky: new THREE.Color('#8699c4'),
    hemiGround: new THREE.Color('#473b35'),
    hemiIntensity: 0.58,
    zenithTint: new THREE.Color('#193469'),
    horizonTint: new THREE.Color('#f4a678'),
    mistColor: new THREE.Color('#d9b199'),
    mistStrength: 1.0,
    mieG: 0.78,
    mieStrength: 0.62,
    sunDiscStrength: 5.5,
    moonFactor: 0.0,
  },
  {
    // 0.35 Midday
    t: 0.35,
    elevationDeg: 62,
    azimuthDeg: -8,
    sunColor: new THREE.Color('#fff5e6'),
    sunIntensity: 3.6,
    hemiSky: new THREE.Color('#a8ccf0'),
    hemiGround: new THREE.Color('#6a6258'),
    hemiIntensity: 0.85,
    zenithTint: new THREE.Color('#1d5ab8'),
    horizonTint: new THREE.Color('#b6d4ec'),
    mistColor: new THREE.Color('#c2d7e8'),
    mistStrength: 0.72,
    mieG: 0.74,
    mieStrength: 0.28,
    sunDiscStrength: 6.5,
    moonFactor: 0.0,
  },
  {
    // 0.72 Golden Dusk
    t: 0.72,
    elevationDeg: 11,
    azimuthDeg: 66,
    sunColor: new THREE.Color('#ffa858'),
    sunIntensity: 3.1,
    hemiSky: new THREE.Color('#6a82b5'),
    hemiGround: new THREE.Color('#3f3228'),
    hemiIntensity: 0.62,
    zenithTint: new THREE.Color('#113578'),
    horizonTint: new THREE.Color('#f59044'),
    mistColor: new THREE.Color('#dba680'),
    mistStrength: 0.95,
    mieG: 0.8,
    mieStrength: 0.72,
    sunDiscStrength: 6.2,
    moonFactor: 0.0,
  },
  {
    // 1.00 Moonlight
    t: 1.0,
    elevationDeg: 28,
    azimuthDeg: 118,
    sunColor: new THREE.Color('#9ec0ff'),
    sunIntensity: 0.68,
    hemiSky: new THREE.Color('#1c2d54'),
    hemiGround: new THREE.Color('#0c101a'),
    hemiIntensity: 0.24,
    zenithTint: new THREE.Color('#040917'),
    horizonTint: new THREE.Color('#132242'),
    mistColor: new THREE.Color('#111d36'),
    mistStrength: 0.85,
    mieG: 0.72,
    mieStrength: 0.24,
    sunDiscStrength: 3.2,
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
uniform vec3 uSbMistSunColor;
uniform vec3 uSbMistSunDir;
uniform float uSbMistStart;
uniform float uSbMistEnd;
uniform float uSbMistMaxOpacity;
uniform float uSbMistBaseY;
uniform float uSbMistHeightFalloff;
`;

const MIST_WATER_FRAGMENT = /* glsl */ `
{
  vec3 sbMistDelta = vWorldPos - cameraPosition;
  float sbMistDist = length( sbMistDelta );
  float sbDistT = smoothstep( uSbMistStart, max( uSbMistEnd, uSbMistStart + 1.0 ), sbMistDist );
  float sbHeightAtten = exp( -max( vWorldPos.y - uSbMistBaseY, 0.0 ) / max( uSbMistHeightFalloff, 1.0 ) );
  float sbFogAmt = clamp( sbDistT * sbHeightAtten * uSbMistMaxOpacity, 0.0, uSbMistMaxOpacity );
  vec3 sbViewDir = sbMistDelta / max( sbMistDist, 0.0001 );
  float sbInScatter = pow( clamp( dot( sbViewDir, normalize( uSbMistSunDir ) ), 0.0, 1.0 ), 5.0 );
  vec3 sbMistFinalCol = mix( uSbMistColor, uSbMistSunColor, sbInScatter * 0.45 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, sbMistFinalCol, sbFogAmt );
}
`;

function createPhysicalSkyMaterial(uniforms: {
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
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'StageblockPhysicalSky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize( position );
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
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

      varying vec3 vDir;

      float sbCloudHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      vec2 sbCloudHash2(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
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

      // 4-octave FBM with domain rotation
      float sbCloudFbm(vec2 p) {
        float sum = 0.0;
        float amp = 0.5;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          sum += amp * sbCloudNoise(p);
          p = rot * p * 2.03 + vec2(13.7, 7.3);
          amp *= 0.5;
        }
        return sum;
      }

      // Worley-like cellular billow field for puffy cumulus domes
      float sbCloudBillow(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float minDist = 1.6;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y));
            vec2 o = sbCloudHash2(n + g);
            vec2 r = g + o - f;
            minDist = min(minDist, dot(r, r));
          }
        }
        float cell1 = 1.0 - smoothstep(0.0, 0.95, sqrt(minDist));

        vec2 p2 = p * 2.07 + vec2(5.2, 9.1);
        vec2 n2 = floor(p2);
        vec2 f2 = fract(p2);
        float minDist2 = 1.6;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y));
            vec2 o = sbCloudHash2(n2 + g);
            vec2 r = g + o - f2;
            minDist2 = min(minDist2, dot(r, r));
          }
        }
        float cell2 = 1.0 - smoothstep(0.0, 0.95, sqrt(minDist2));
        return clamp(cell1 * 0.68 + cell2 * 0.32, 0.0, 1.0);
      }

      float sbSampleVolumetricDensity(vec2 uv, float covThresh, float soft) {
        float fbm = sbCloudFbm(uv);
        float billow = sbCloudBillow(uv * 1.12);
        float shape = mix(fbm, billow, 0.44);
        float erode = sbCloudFbm(uv * 2.95 - uCloudWindOffset * 1.25);
        float field = shape - (1.0 - erode) * 0.14;
        return smoothstep(covThresh - soft, covThresh + soft, field);
      }

      float sbSampleStylizedField(vec2 uv) {
        float billow = sbCloudBillow(uv * 0.92);
        float fbm = sbCloudFbm(uv * 1.38 + vec2(4.1, 2.7));
        return mix(billow, fbm, 0.36);
      }

      // Single-scattering Rayleigh + Mie + Ozone Chappuis absorption approximation
      void main() {
        vec3 dir = normalize( vDir );
        vec3 sunDir = normalize( uSunDir );
        float h = dir.y;
        float elev = clamp( h, 0.0, 1.0 );

        // Chapman-like optical airmass along view ray
        float airmass = 1.0 / ( elev + 0.14 * pow( max( 0.02, elev + 0.05 ), 0.65 ) );
        float sunElev = clamp( sunDir.y, 0.0, 1.0 );
        float sunAirmass = 1.0 / ( sunElev + 0.12 );

        // Rayleigh (blue sky) + Ozone Chappuis band (deep twilight cobalt overhead at low sun)
        vec3 betaRayleigh = vec3( 0.18, 0.42, 0.95 );
        vec3 betaOzone = vec3( 0.24, 0.56, 0.03 ) * ( 1.0 - smoothstep( 0.15, 0.65, sunElev ) );
        vec3 transmittance = exp( -( betaRayleigh + betaOzone ) * clamp( airmass * 0.22, 0.0, 4.5 ) );
        vec3 sunTrans = exp( -betaRayleigh * clamp( sunAirmass * 0.16, 0.0, 3.2 ) );

        float cosTheta = clamp( dot( dir, sunDir ), -1.0, 1.0 );
        float rayleighPhase = 0.75 * ( 1.0 + cosTheta * cosTheta );

        // Henyey-Greenstein Mie forward-scattering phase
        float g = clamp( uMieG, 0.1, 0.94 );
        float g2 = g * g;
        float miePhase = ( 1.0 - g2 ) / ( 4.0 * 3.14159265 * pow( max( 1.0 + g2 - 2.0 * g * cosTheta, 0.002 ), 1.5 ) );

        // Blend physical scattering with calibrated zenith/horizon chromatic anchor
        float zenithT = smoothstep( 0.02, 0.42, elev );
        vec3 baseGrad = mix( uHorizonColor, uZenithColor, pow( zenithT, 0.66 ) );
        vec3 rayleighScatter = uZenithColor * rayleighPhase * ( 0.35 + 0.65 * transmittance.b );

        // Directional solar horizon belt (keeps anti-solar sky clean cobalt)
        vec2 dirXZ = normalize( dir.xz + vec2( 1e-5, 0.0 ) );
        vec2 sunXZ = normalize( sunDir.xz + vec2( 1e-5, 0.0 ) );
        float azAlign = clamp( dot( dirXZ, sunXZ ) * 0.5 + 0.5, 0.0, 1.0 );
        float horizonBand = pow( 1.0 - elev, 5.5 );
        float warmBelt = horizonBand * ( 0.28 + 0.72 * pow( azAlign, 2.5 ) ) * ( 1.0 - uMoonFactor * 0.65 );

        vec3 upperSky = mix( baseGrad, rayleighScatter, 0.28 );
        upperSky = mix( upperSky, uHorizonColor * ( 1.05 + 0.15 * sunTrans ), clamp( warmBelt * 0.78, 0.0, 0.88 ) );

        // Mie aureole + crisp solar/lunar disc
        float mieHalo = min( miePhase * 0.12 * uTurbidity * uMieStrength, 2.2 ) * smoothstep( -0.08, 0.06, h );
        float discInner = mix( 0.9983, 0.9988, uMoonFactor );
        float discOuter = mix( 0.9995, 0.9996, uMoonFactor );
        float disc = smoothstep( discInner, discOuter, cosTheta ) * uSunDiscStrength;

        vec3 skyWithSun = upperSky + uSunColor * ( mieHalo + disc );

        // Volumetric / Stylized Cloud Layer
        if ( uCloudEnabled > 0.5 && dir.y > 0.005 ) {
          float horizonFade = smoothstep( 0.01, 0.16, dir.y );
          float shellH = max( uCloudAltitude, 0.05 );
          float sinY = max( dir.y, 0.015 );
          float rayDist = shellH / ( sinY + 0.14 * ( 1.0 - sinY ) );
          float cloudScale = max( uCloudScale, 0.1 ) * 1.35;
          vec2 cloudUv = dir.xz * rayDist * cloudScale + uCloudWindOffset;

          float covThresh = mix( 0.78, 0.20, clamp( uCloudCoverage, 0.0, 1.0 ) );
          float soft = clamp( uCloudSoftness, 0.05, 1.0 ) * 0.30;
          vec2 sunStep = ( sunDir.xz / max( abs( sunDir.y ) + 0.35, 0.35 ) ) * max( uCloudThickness, 0.02 ) * 0.55 * cloudScale;

          vec3 defaultShade = mix( uZenithColor * 0.75 + uHorizonColor * 0.32, uHorizonColor * 0.55, 0.25 );
          vec3 cloudShadowCol = mix( defaultShade, uCloudShadowColor, uCloudCustomShadow ) * ( 0.52 + 0.48 * ( 1.0 - uMoonFactor * 0.55 ) );

          if ( uCloudStyle < 0.5 ) {
            // Volumetric mode: 4-octave FBM + cellular billow, 3-step Beer-Lambert directional march, HG silver lining
            float rawDensity = sbSampleVolumetricDensity( cloudUv, covThresh, soft );
            float cloudDensity = clamp( rawDensity * uCloudDensity * horizonFade, 0.0, 1.0 );

            if ( cloudDensity > 0.001 ) {
              float opticalDepth = 0.0;
              for ( int i = 1; i <= 3; i++ ) {
                float stepFrac = float( i ) * 0.35;
                opticalDepth += sbSampleVolumetricDensity( cloudUv + sunStep * stepFrac, covThresh, soft );
              }
              opticalDepth /= 3.0;

              float beer = exp( -opticalDepth * uCloudDensity * 2.1 );
              float powder = 1.0 - exp( -rawDensity * 2.4 );
              float directLit = clamp( mix( beer, beer * ( 0.45 + 0.55 * powder ), 0.5 ), 0.14, 1.0 );

              // Henyey-Greenstein forward scattering silver lining
              float hgG = 0.68;
              float hg = ( 1.0 - hgG * hgG ) / ( 4.0 * 3.14159265 * pow( max( 1.0 + hgG * hgG - 2.0 * hgG * cosTheta, 0.02 ), 1.5 ) );
              float silver = min( hg * 0.22, 1.5 ) * uCloudSilverLining * ( 1.0 - cloudDensity * 0.45 );

              vec3 sunLit = uSunColor * ( 1.08 + silver ) * uCloudTint;
              vec3 skyAmbient = ( uZenithColor * 0.35 + uHorizonColor * 0.45 ) * uCloudTint;
              vec3 cloudCol = mix( cloudShadowCol, sunLit, directLit ) + skyAmbient * ( 0.22 * ( 1.0 - directLit ) );
              cloudCol = mix( cloudCol, uHorizonColor * 1.02, pow( 1.0 - elev, 4.0 ) * 0.42 );

              float alpha = clamp( ( 1.0 - exp( -cloudDensity * 1.9 ) ) * horizonFade, 0.0, 0.96 );
              skyWithSun = mix( skyWithSun, cloudCol, alpha );
            }
          } else {
            // Stylized cumulus mode: sculpted soft-stepped puffs with warm tops & cool shaded bellies
            float fieldHere = sbSampleStylizedField( cloudUv );
            float stySoft = max( soft * 0.55, 0.02 );
            float mask = smoothstep( covThresh - stySoft, covThresh + stySoft, fieldHere ) * horizonFade;

            if ( mask > 0.001 ) {
              float fieldSun = sbSampleStylizedField( cloudUv + sunStep * 0.55 );
              float directional = clamp( ( fieldHere - fieldSun ) * 2.6 + 0.52 + 0.28 * sunDir.y, 0.0, 1.0 );
              float litBand = smoothstep( 0.16, 0.84, directional );

              float rim = pow( clamp( cosTheta, 0.0, 1.0 ), 4.0 ) * uCloudSilverLining * ( 1.0 - mask * 0.35 );
              vec3 topCol = uSunColor * ( 1.05 + rim * 0.65 ) * uCloudTint;
              vec3 bellyCol = mix( mix( uZenithColor * 0.85, uHorizonColor * 0.65, 0.38 ), uCloudShadowColor, uCloudCustomShadow );
              vec3 styCol = mix( bellyCol, topCol, litBand );
              styCol = mix( styCol, uHorizonColor * 1.02, pow( 1.0 - elev, 4.0 ) * 0.36 );

              float alpha = clamp( mask * clamp( uCloudDensity * 0.85, 0.1, 1.0 ), 0.0, 0.96 );
              skyWithSun = mix( skyWithSun, styCol, alpha );
            }
          }
        }

        // Ground hemisphere bounce below horizon
        float groundT = smoothstep( -0.22, 0.015, h );
        vec3 finalCol = mix( uGroundColor, skyWithSun, groundT );

        gl_FragColor = vec4( max( finalCol, vec3( 0.0 ) ), 1.0 );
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

  const skyUniforms = {
    uSunDir: { value: sunDirection.clone() },
    uSunColor: { value: new THREE.Color('#ffa858') },
    uZenithColor: { value: new THREE.Color('#113578') },
    uHorizonColor: { value: new THREE.Color('#f59044') },
    uGroundColor: { value: new THREE.Color('#3f3228') },
    uMieG: { value: 0.8 },
    uMieStrength: { value: 0.72 },
    uSunDiscStrength: { value: 6.2 },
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

  const mistUniforms: Record<string, THREE.IUniform<unknown>> = {
    uSbMistColor: { value: new THREE.Color('#dba680') },
    uSbMistSunColor: { value: new THREE.Color('#ffa858') },
    uSbMistSunDir: { value: sunDirection.clone() },
    uSbMistStart: { value: Math.max(0, opts.mistStartDist ?? 100) },
    uSbMistEnd: { value: Math.max(20, opts.mistEndDist ?? 260) },
    uSbMistMaxOpacity: { value: THREE.MathUtils.clamp(opts.mistMaxOpacity ?? 0.52, 0, 1) },
    uSbMistBaseY: { value: opts.mistBaseY ?? 0 },
    uSbMistHeightFalloff: { value: Math.max(1, opts.mistHeightFalloff ?? 28) },
  };

  const skyGeometry = new THREE.SphereGeometry(skyRadius, 40, 24);
  const skyMaterial = createPhysicalSkyMaterial(skyUniforms);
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

  const sunLight = new THREE.DirectionalLight('#ffa858', 3.1);
  sunLight.name = 'stageblock_physical_sun';
  sunLight.target.position.set(0, 0, 0);
  sunLight.castShadow = stage.renderer.shadowMap.enabled;
  sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -shadowFrustumSize;
  sunLight.shadow.camera.right = shadowFrustumSize;
  sunLight.shadow.camera.top = shadowFrustumSize;
  sunLight.shadow.camera.bottom = -shadowFrustumSize;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = 2.5;
  sunLight.shadow.camera.updateProjectionMatrix();
  stage.scene.add(sunLight);
  stage.scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight('#6a82b5', '#3f3228', 0.62);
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
    const prev = envRenderTarget;
    envRenderTarget = pmremGenerator.fromScene(iblScene, 0.04);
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

    sunLight.position.copy(sunDirection).multiplyScalar(110);
    sunLight.color.copy(skyUniforms.uSunColor.value);
    sunLight.intensity = THREE.MathUtils.lerp(k0.sunIntensity, k1.sunIntensity, s);

    hemiLight.color.copy(k0.hemiSky).lerp(k1.hemiSky, s);
    hemiLight.groundColor.copy(k0.hemiGround).lerp(k1.hemiGround, s);
    hemiLight.intensity = THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, s);

    (mistUniforms.uSbMistColor.value as THREE.Color).copy(k0.mistColor).lerp(k1.mistColor, s);
    (mistUniforms.uSbMistSunColor.value as THREE.Color).copy(skyUniforms.uSunColor.value);
    (mistUniforms.uSbMistSunDir.value as THREE.Vector3).copy(sunDirection);
    const baseOpacity = THREE.MathUtils.clamp(opts.mistMaxOpacity ?? 0.52, 0, 1);
    mistUniforms.uSbMistMaxOpacity.value =
      baseOpacity * THREE.MathUtils.lerp(k0.mistStrength, k1.mistStrength, s);
  }

  function setTime(t: number, timeOpts: SetTimeOptions = {}): void {
    if (disposed) return;
    evaluateTime(t);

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
    const prevCompile = material.onBeforeCompile;
    const hasPrevKey =
      material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
    const prevKey = hasPrevKey ? material.customProgramCacheKey.bind(material) : null;

    material.customProgramCacheKey = () => {
      const base = prevKey ? prevKey() : '';
      return base ? `${base}|sb_sky_mist_v1` : 'sb_sky_mist_v1';
    };

    material.onBeforeCompile = (shader, renderer) => {
      if (prevCompile) prevCompile.call(material, shader, renderer);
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

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec3 vSbMistWorldPos;\n${MIST_PARS_FRAGMENT}`,
        )
        .replace(
          '#include <fog_fragment>',
          `{
            vec3 sbMistDelta = vSbMistWorldPos - cameraPosition;
            float sbMistDist = length( sbMistDelta );
            float sbDistT = smoothstep( uSbMistStart, max( uSbMistEnd, uSbMistStart + 1.0 ), sbMistDist );
            float sbHeightAtten = exp( -max( vSbMistWorldPos.y - uSbMistBaseY, 0.0 ) / max( uSbMistHeightFalloff, 1.0 ) );
            float sbFogAmt = clamp( sbDistT * sbHeightAtten * uSbMistMaxOpacity, 0.0, uSbMistMaxOpacity );
            vec3 sbViewDir = sbMistDelta / max( sbMistDist, 0.0001 );
            float sbInScatter = pow( clamp( dot( sbViewDir, normalize( uSbMistSunDir ) ), 0.0, 1.0 ), 5.0 );
            vec3 sbMistFinalCol = mix( uSbMistColor, uSbMistSunColor, sbInScatter * 0.45 );
            gl_FragColor.rgb = mix( gl_FragColor.rgb, sbMistFinalCol, sbFogAmt );
          }`,
        );
    };

    material.needsUpdate = true;
    return material;
  }

  function setClouds(cloudOpts: boolean | Partial<SkyCloudsOptions>): void {
    if (disposed) return;
    applyCloudOptions(cloudOpts);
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
    skyMaterial.dispose();
    pmremGenerator.dispose();
    sunLight.dispose();
    hemiLight.dispose();
  }

  return {
    sunDirection,
    sunLight,
    hemiLight,
    skyMesh,
    mistUniforms,
    cloudUniforms,
    mistParsFragment: MIST_PARS_FRAGMENT,
    mistFragment: MIST_WATER_FRAGMENT,
    getTime: () => currentTime,
    setTime,
    update,
    setClouds,
    bakeIbl,
    applyAerialMist,
    dispose,
  };
}
