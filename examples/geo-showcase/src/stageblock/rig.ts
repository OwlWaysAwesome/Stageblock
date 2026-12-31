import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import type { StageHandle } from './stage';

export type RigPreset =
  | 'golden-hour'
  | 'overcast-mist'
  | 'nocturnal-neon'
  | 'gallery-matte'
  | 'stylized-daylight'
  | 'studio-showcase';

export interface CoupledRigOptions {
  preset?: RigPreset;
  sunAzimuthDeg?: number;
  sunElevationDeg?: number;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  hemiIntensity?: number;
  skyTopColor?: THREE.ColorRepresentation;
  skyHorizonColor?: THREE.ColorRepresentation;
  groundColor?: THREE.ColorRepresentation;
  fogColor?: THREE.ColorRepresentation;
  fogDensity?: number;
  hdriUrl?: string;
  /** When `hdriUrl` is provided, also display it as `scene.background` and hide procedural `skyMesh` (default `true`). */
  hdriBackground?: boolean;
  /** `scene.backgroundIntensity` when `hdriBackground` is active (default `1.0`). */
  backgroundIntensity?: number;
  /** `scene.backgroundBlurriness` when `hdriBackground` is active (default `0.03`). */
  backgroundBlurriness?: number;
  exposure?: number;
  shadowMapSize?: number;
  shadowFrustumSize?: number;
  skyRadius?: number;
  envIntensity?: number;
}

export interface VolumetricShaftOptions {
  origin: THREE.Vector3 | [number, number, number];
  length: number;
  topRadius: number;
  bottomRadius: number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  fresnelPower?: number;
  /** Optional azimuth offset in degrees relative to the sun (clamped to `[-35, 35]`). */
  azimuthOffsetDeg?: number;
  /** Optional elevation offset in degrees relative to the sun (clamped to `[-35, 35]`). */
  elevationOffsetDeg?: number;
}

export interface CoupledRigHandle {
  readonly preset: RigPreset;
  readonly sunDirection: THREE.Vector3;
  readonly sunLight: THREE.DirectionalLight;
  /** Opposite-azimuth atmospheric sky-bounce GI directional fill light (castShadow=false). */
  readonly bounceLight: THREE.DirectionalLight;
  /** Grazing backlight rim kicker separating hero silhouettes and beveled edges (castShadow=false). */
  readonly rimLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyMesh: THREE.Mesh;
  readonly fog: THREE.FogExp2;
  readonly shafts: THREE.Mesh[];
  /** Resolves once initial IBL (and optional HDRI) is baked and attached. */
  readonly ready: Promise<void>;
  /** Add a sun-aligned volumetric light shaft whose travel axis is locked to -sunDirection. */
  addVolumetricShaft(opts: VolumetricShaftOptions): THREE.Mesh;
  /** Re-orient sun, sky dome, procedural PMREM IBL, and all shafts from a single angle pair. */
  setSunAngles(azimuthDeg: number, elevationDeg: number): void;
  /** Cleanly remove and dispose all lights, sky dome, PMREM environment, fog, and shafts. */
  dispose(): void;
}

interface RigPresetConfig {
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  sunColor: string;
  sunIntensity: number;
  hemiIntensity: number;
  skyTopColor: string;
  skyHorizonColor: string;
  groundColor: string;
  fogColor: string;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
  sunDiscStrength: number;
  mieStrength: number;
}

const RIG_PRESETS: Record<RigPreset, RigPresetConfig> = {
  'golden-hour': {
    sunAzimuthDeg: 38,
    sunElevationDeg: 18,
    sunColor: '#ffba6e',
    sunIntensity: 3.4,
    hemiIntensity: 0.65,
    skyTopColor: '#092a6d',
    skyHorizonColor: '#ff9640',
    groundColor: '#362c24',
    fogColor: '#d9b596',
    fogDensity: 0.0052,
    exposure: 1.0,
    envIntensity: 0.9,
    sunDiscStrength: 6.5,
    mieStrength: 0.58,
  },
  'overcast-mist': {
    sunAzimuthDeg: 55,
    sunElevationDeg: 42,
    sunColor: '#e6edf5',
    sunIntensity: 1.6,
    hemiIntensity: 0.95,
    skyTopColor: '#6f8296',
    skyHorizonColor: '#c7d2dc',
    groundColor: '#40484d',
    fogColor: '#bcc7d1',
    fogDensity: 0.015,
    exposure: 1.02,
    envIntensity: 1.1,
    sunDiscStrength: 1.2,
    mieStrength: 0.25,
  },
  'nocturnal-neon': {
    sunAzimuthDeg: -45,
    sunElevationDeg: 28,
    sunColor: '#8cb4ff',
    sunIntensity: 0.70,
    hemiIntensity: 0.20,
    skyTopColor: '#050814',
    skyHorizonColor: '#101a32',
    groundColor: '#0d1019',
    fogColor: '#080e1e',
    fogDensity: 0.014,
    exposure: 0.96,
    envIntensity: 0.34,
    sunDiscStrength: 2.2,
    mieStrength: 0.22,
  },
  'gallery-matte': {
    sunAzimuthDeg: 32,
    sunElevationDeg: 54,
    sunColor: '#fffdf8',
    sunIntensity: 2.5,
    hemiIntensity: 1.05,
    skyTopColor: '#f0f3f7',
    skyHorizonColor: '#f7f7f6',
    groundColor: '#eceef1',
    fogColor: '#f3f3f1',
    fogDensity: 0.0022,
    exposure: 1.0,
    envIntensity: 1.0,
    sunDiscStrength: 2.2,
    mieStrength: 0.14,
  },
  'stylized-daylight': {
    sunAzimuthDeg: 34,
    sunElevationDeg: 36,
    sunColor: '#fff3d6',
    sunIntensity: 3.2,
    hemiIntensity: 0.95,
    skyTopColor: '#2b7fff',
    skyHorizonColor: '#ffd8c2',
    groundColor: '#d69db8',
    fogColor: '#f5d8dc',
    fogDensity: 0.0022,
    exposure: 1.04,
    envIntensity: 1.05,
    sunDiscStrength: 4.5,
    mieStrength: 0.42,
  },
  'studio-showcase': {
    sunAzimuthDeg: 36,
    sunElevationDeg: 46,
    sunColor: '#fffaf2',
    sunIntensity: 2.8,
    hemiIntensity: 0.92,
    skyTopColor: '#dde4ee',
    skyHorizonColor: '#f4f2ee',
    groundColor: '#b8bcc4',
    fogColor: '#eceef2',
    fogDensity: 0.0008,
    exposure: 1.0,
    envIntensity: 1.05,
    sunDiscStrength: 2.0,
    mieStrength: 0.12,
  },
};

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function computeSunDirection(azimuthDeg: number, elevationDeg: number, target: THREE.Vector3): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elevationDeg, -5, 89.5));
  const cosEl = Math.cos(el);
  return target
    .set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl)
    .normalize();
}

function createSkyMaterial(uniforms: {
  uTopColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uGroundColor: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  uSunDiscStrength: { value: number };
  uMieStrength: { value: number };
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'StageblockCoupledSky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform float uSunDiscStrength;
      uniform float uMieStrength;

      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        vec3 sunDir = normalize(uSunDir);
        float h = dir.y;
        float elev = clamp(h, 0.0, 1.0);

        // Perceptually balanced twilight gradient: preserves deep cobalt-blue in upper camera view (elev 0.16..0.45)
        // and transitions cleanly through a luminous pale champagne-cerulean bridge into warm amber along the horizon,
        // avoiding the linear-RGB mauve wash while keeping neutral/overcast/studio presets linear and smooth.
        float warmCoolContrast = clamp((uHorizonColor.r - uHorizonColor.b) * 1.45, 0.0, 1.0)
          * clamp((uTopColor.b - uTopColor.r) * 3.2, 0.0, 1.0);

        float lowToMid = smoothstep(0.015, 0.17, elev);
        float midToZenith = smoothstep(0.11, 0.44, elev);
        vec3 deepZenith = uTopColor * mix(1.08, 0.82, smoothstep(0.28, 0.88, elev));
        vec3 linearBridge = mix(uHorizonColor, uTopColor, 0.45);
        vec3 cleanTwilightBridge = mix(
          uHorizonColor * vec3(0.84, 1.04, 1.18) + vec3(0.03, 0.12, 0.16),
          uTopColor * 1.32 + vec3(0.06, 0.14, 0.22),
          0.54
        );
        vec3 skyMidBridge = mix(linearBridge, cleanTwilightBridge, warmCoolContrast);

        vec3 baseGrad = mix(uHorizonColor, skyMidBridge, pow(lowToMid, 0.72));
        vec3 upperSky = mix(baseGrad, mix(uTopColor, deepZenith, warmCoolContrast), midToZenith);

        // Directional solar-side horizon belt concentrated tightly near the sun azimuth
        float sunCos = clamp(dot(dir, sunDir), -1.0, 1.0);
        float sunPos = max(sunCos, 0.0);
        vec2 dirXZ = normalize(dir.xz + vec2(1e-5, 0.0));
        vec2 sunXZ = normalize(sunDir.xz + vec2(1e-5, 0.0));
        float sunAzimuthAlign = clamp(dot(dirXZ, sunXZ) * 0.5 + 0.5, 0.0, 1.0);
        float horizonExp = mix(6.2, 7.8, warmCoolContrast);
        float horizonBand = pow(1.0 - elev, horizonExp);
        float azFocus = mix(0.24 + 0.76 * pow(sunAzimuthAlign, 2.8), 0.14 + 0.86 * pow(sunAzimuthAlign, 3.2), warmCoolContrast);
        float warmBelt = horizonBand * azFocus;
        upperSky = mix(upperSky, uHorizonColor * 1.14, clamp(warmBelt * 0.78, 0.0, 0.88));

        float groundT = smoothstep(-0.22, 0.02, h);
        vec3 baseSky = mix(uGroundColor, upperSky, groundT);

        // Coupled Mie scatter halo (broad + tight corona) + physical 0.53-deg crisp HDR solar disc
        float horizonGlow = pow(1.0 - clamp(abs(h), 0.0, 1.0), 7.2) * (0.08 + 0.92 * pow(max(sunPos, 0.0001), 3.8));
        float mieHalo = (pow(max(sunPos, 0.0001), 16.0) * 0.45 + pow(max(sunPos, 0.0001), 140.0) * 1.45) * uMieStrength;
        float sunCore = smoothstep(0.99962, 0.99990, sunCos) * uSunDiscStrength * 1.65 * smoothstep(-0.02, 0.01, h);

        vec3 skyColor = baseSky + uSunColor * (horizonGlow * 0.28 + mieHalo + sunCore);
        gl_FragColor = vec4(max(skyColor, vec3(0.0)), 1.0);
      }
    `,
  });
}

function createVolumetricShaftMaterial(
  color: THREE.ColorRepresentation,
  opacity: number,
  fresnelPower: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'StageblockVolumetricShaft',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uFresnelPower: { value: Math.max(fresnelPower, 0.25) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFresnelPower;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        float nxy0 = mix(nx00, nx10, f.y);
        float nxy1 = mix(nx01, nx11, f.y);
        return mix(nxy0, nxy1, f.z);
      }

      void main() {
        // vUv.y = 1 at origin (top), 0 at far end (bottom)
        float t = clamp(1.0 - vUv.y, 0.0, 1.0);
        float axialFade = smoothstep(0.0, 0.14, t) * pow(clamp(1.0 - t, 0.0001, 1.0), 1.35);

        // Soft Fresnel view-angle fade eliminates hard cone silhouettes
        float viewLen = max(length(vViewDir), 0.0001);
        vec3 V = vViewDir / viewLen;
        vec3 N = normalize(vNormalView);
        float ndotv = clamp(abs(dot(N, V)), 0.0001, 1.0);
        float edgeFade = pow(ndotv, uFresnelPower);

        // Soft proximity fade so entering the beam never pops
        float nearFade = smoothstep(0.35, 2.2, viewLen);

        // Subtle organic atmospheric dust breakup
        float dust = 0.78 + 0.22 * noise3(vWorldPos * 0.45);

        float alpha = uOpacity * axialFade * edgeFade * nearFade * dust;
        if (alpha <= 0.0005) discard;

        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });
}

export function createCoupledRig(stage: StageHandle, opts: CoupledRigOptions = {}): CoupledRigHandle {
  const preset: RigPreset = opts.preset ?? 'golden-hour';
  const base = RIG_PRESETS[preset];

  let currentAzimuthDeg = opts.sunAzimuthDeg ?? base.sunAzimuthDeg;
  let currentElevationDeg = opts.sunElevationDeg ?? base.sunElevationDeg;
  const sunColor = new THREE.Color(opts.sunColor ?? base.sunColor);
  const sunIntensity = opts.sunIntensity ?? base.sunIntensity;
  const hemiIntensity = opts.hemiIntensity ?? base.hemiIntensity;
  const skyTopColor = new THREE.Color(opts.skyTopColor ?? base.skyTopColor);
  const skyHorizonColor = new THREE.Color(opts.skyHorizonColor ?? base.skyHorizonColor);
  const groundColor = new THREE.Color(opts.groundColor ?? base.groundColor);
  const fogColor = new THREE.Color(opts.fogColor ?? base.fogColor);
  const fogDensity = opts.fogDensity ?? base.fogDensity;
  const shadowMapSize = opts.shadowMapSize ?? 2048;
  const shadowFrustumSize = opts.shadowFrustumSize ?? 28;
  const maxSafeSkyRadius = Math.max(40, stage.camera.far * 0.85);
  const skyRadius = opts.skyRadius ?? Math.min(220, maxSafeSkyRadius);
  const envIntensity = opts.envIntensity ?? base.envIntensity;

  if (opts.exposure !== undefined) {
    stage.renderer.toneMappingExposure = opts.exposure;
  } else {
    stage.renderer.toneMappingExposure = base.exposure;
  }

  const sunDirection = computeSunDirection(currentAzimuthDeg, currentElevationDeg, new THREE.Vector3());

  // 1) Procedural Gradient + Sun-Disc Sky Dome
  const skyUniforms = {
    uTopColor: { value: skyTopColor },
    uHorizonColor: { value: skyHorizonColor },
    uGroundColor: { value: groundColor },
    uSunColor: { value: sunColor },
    uSunDir: { value: sunDirection.clone() },
    uSunDiscStrength: { value: base.sunDiscStrength },
    uMieStrength: { value: base.mieStrength },
  };
  const skyGeometry = new THREE.SphereGeometry(skyRadius, 32, 20);
  const skyMaterial = createSkyMaterial(skyUniforms);
  const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
  skyMesh.name = 'stageblock_sky_dome';
  skyMesh.frustumCulled = false;
  skyMesh.castShadow = false;
  skyMesh.receiveShadow = false;
  skyMesh.userData.stageblock = {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
  };
  stage.scene.add(skyMesh);

  // 2) PMREM IBL (instant procedural sky bake; optionally upgraded by HDRI)
  const pmremGenerator = new THREE.PMREMGenerator(stage.renderer);
  pmremGenerator.compileEquirectangularShader();

  const iblSkyScene = new THREE.Scene();
  const iblSkyGeo = new THREE.SphereGeometry(10, 24, 16);
  const iblSkyMesh = new THREE.Mesh(iblSkyGeo, skyMaterial);
  iblSkyScene.add(iblSkyMesh);

  let envRenderTarget: THREE.WebGLRenderTarget | null = null;
  let hdriBgTexture: THREE.DataTexture | null = null;
  let usingCustomHdri = false;
  let disposed = false;

  const useHdriBackground = opts.hdriBackground !== false;
  const backgroundIntensity = opts.backgroundIntensity ?? 1.0;
  const backgroundBlurriness = opts.backgroundBlurriness ?? 0.03;

  // Initialize scene.environmentIntensity once synchronously; subsequent PMREM refreshes
  // or async HDRI completions NEVER overwrite caller-owned environmentIntensity (prevents indoor strobe flickers).
  stage.scene.environmentIntensity = envIntensity;

  function bakeProceduralIbl(): void {
    if (disposed) return;
    const prevTarget = envRenderTarget;
    envRenderTarget = pmremGenerator.fromScene(iblSkyScene, 0.04);
    stage.scene.environment = envRenderTarget.texture;
    if (prevTarget) {
      prevTarget.dispose();
    }
  }

  bakeProceduralIbl();

  let ready: Promise<void> = Promise.resolve();
  if (opts.hdriUrl) {
    const loader = new RGBELoader();
    ready = loader
      .loadAsync(opts.hdriUrl)
      .then((hdrTexture) => {
        if (disposed) {
          hdrTexture.dispose();
          return;
        }
        hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
        const nextEnv = pmremGenerator.fromEquirectangular(hdrTexture);
        const prevTarget = envRenderTarget;
        envRenderTarget = nextEnv;
        usingCustomHdri = true;
        stage.scene.environment = envRenderTarget.texture;

        if (useHdriBackground) {
          hdriBgTexture = hdrTexture;
          stage.scene.background = hdrTexture;
          stage.scene.backgroundIntensity = backgroundIntensity;
          stage.scene.backgroundBlurriness = backgroundBlurriness;
          skyMesh.visible = false;
        } else {
          hdrTexture.dispose();
        }

        if (prevTarget) {
          prevTarget.dispose();
        }
      })
      .catch((err) => {
        console.warn(`[stageblock/rig] Failed to load HDRI "${opts.hdriUrl}", keeping procedural sky IBL:`, err);
      });
  }

  // 3) Coupled Primary Directional Sun Light
  const sunLight = new THREE.DirectionalLight(sunColor, sunIntensity);
  sunLight.name = 'stageblock_sun_light';
  sunLight.position.copy(sunDirection).multiplyScalar(60);
  sunLight.target.position.set(0, 0, 0);
  sunLight.castShadow = stage.renderer.shadowMap.enabled;
  sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 160;
  sunLight.shadow.camera.left = -shadowFrustumSize;
  sunLight.shadow.camera.right = shadowFrustumSize;
  sunLight.shadow.camera.top = shadowFrustumSize;
  sunLight.shadow.camera.bottom = -shadowFrustumSize;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.022;
  sunLight.shadow.radius = 2.6;
  sunLight.shadow.camera.updateProjectionMatrix();
  stage.scene.add(sunLight);
  stage.scene.add(sunLight.target);

  // 3b) UE5-Style Coupled Opposite Sky-Bounce Fill + Grazing Rim Kicker (zero shadow-map overhead!)
  const bounceColor = skyTopColor.clone().lerp(skyHorizonColor, 0.36);
  const bounceLight = new THREE.DirectionalLight(bounceColor, Math.max(0.18, hemiIntensity * 0.58));
  bounceLight.name = 'stageblock_bounce_light';
  bounceLight.castShadow = false;
  bounceLight.target.position.set(0, 0, 0);
  stage.scene.add(bounceLight);
  stage.scene.add(bounceLight.target);

  const rimColor = sunColor.clone().lerp(skyHorizonColor, 0.45);
  const rimLight = new THREE.DirectionalLight(rimColor, Math.max(0.22, sunIntensity * 0.20));
  rimLight.name = 'stageblock_rim_light';
  rimLight.castShadow = false;
  rimLight.target.position.set(0, 0, 0);
  stage.scene.add(rimLight);
  stage.scene.add(rimLight.target);

  function syncSecondaryCinemaLights(): void {
    bounceLight.position.set(
      -sunDirection.x * 55,
      Math.max(0.32, sunDirection.y * 0.55 + 0.32) * 55,
      -sunDirection.z * 55,
    );
    // Low grazing back-quarter rim light for instant AAA silhouette edge separation
    const rx = -sunDirection.x * 0.72 - sunDirection.z * 0.69;
    const rz = sunDirection.x * 0.69 - sunDirection.z * 0.72;
    rimLight.position.set(rx * 50, Math.max(0.18, sunDirection.y * 0.35 + 0.14) * 50, rz * 50);
  }
  syncSecondaryCinemaLights();

  // 4) Matched Hemisphere Bounce Fill (tuned down ~18% on outdoor rigs for deeper 3D shadow contrast;
  // kept full neutral architectural fill on gallery-matte so white plaster ceilings stay crisp off-white)
  const hemiSkyColor = skyTopColor
    .clone()
    .lerp(skyHorizonColor, preset === 'gallery-matte' ? 0.62 : 0.45);
  const hemiScale = preset === 'gallery-matte' ? 1.0 : 0.82;
  const hemiLight = new THREE.HemisphereLight(hemiSkyColor, groundColor, hemiIntensity * hemiScale);
  hemiLight.name = 'stageblock_hemi_light';
  stage.scene.add(hemiLight);

  // 5) Matched Exponential Fog
  const fog = new THREE.FogExp2(fogColor, fogDensity);
  stage.scene.fog = fog;

  // 6) Sun-Aligned Volumetric Shafts (with optional clamped angle offset for interior oculi)
  const shafts: THREE.Mesh[] = [];
  const shaftOffsets = new WeakMap<THREE.Mesh, { azOffset: number; elOffset: number }>();
  const tmpShaftDir = new THREE.Vector3();

  function orientShaftToSun(shaft: THREE.Mesh): void {
    // Cylinder geometry is translated so y=0 is origin and y=-length is beam end,
    // so aligning local +Y to +shaftDir aims local -Y along -shaftDir.
    const offset = shaftOffsets.get(shaft);
    if (offset && (offset.azOffset !== 0 || offset.elOffset !== 0)) {
      computeSunDirection(
        currentAzimuthDeg + offset.azOffset,
        currentElevationDeg + offset.elOffset,
        tmpShaftDir,
      );
      shaft.quaternion.setFromUnitVectors(UP_AXIS, tmpShaftDir);
    } else {
      shaft.quaternion.setFromUnitVectors(UP_AXIS, sunDirection);
    }
  }

  function addVolumetricShaft(shaftOpts: VolumetricShaftOptions): THREE.Mesh {
    const length = Math.max(0.1, shaftOpts.length);
    const topRadius = Math.max(0.02, shaftOpts.topRadius);
    const bottomRadius = Math.max(0.02, shaftOpts.bottomRadius);
    const azOffset = THREE.MathUtils.clamp(shaftOpts.azimuthOffsetDeg ?? 0, -35, 35);
    const elOffset = THREE.MathUtils.clamp(shaftOpts.elevationOffsetDeg ?? 0, -35, 35);
    const geom = new THREE.CylinderGeometry(topRadius, bottomRadius, length, 28, 1, true);
    geom.translate(0, -length * 0.5, 0);

    const mat = createVolumetricShaftMaterial(
      shaftOpts.color ?? sunColor,
      shaftOpts.opacity ?? 0.12,
      shaftOpts.fresnelPower ?? 1.8,
    );

    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = `stageblock_volumetric_shaft_${shafts.length}`;
    if (Array.isArray(shaftOpts.origin)) {
      mesh.position.set(shaftOpts.origin[0], shaftOpts.origin[1], shaftOpts.origin[2]);
    } else {
      mesh.position.copy(shaftOpts.origin);
    }
    shaftOffsets.set(mesh, { azOffset, elOffset });
    orientShaftToSun(mesh);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 5;
    mesh.userData.stageblock = {
      role: 'atmosphere',
      allowFloat: true,
      allowOverlap: true,
    };

    stage.scene.add(mesh);
    shafts.push(mesh);
    return mesh;
  }

  function setSunAngles(azimuthDeg: number, elevationDeg: number): void {
    currentAzimuthDeg = azimuthDeg;
    currentElevationDeg = elevationDeg;
    computeSunDirection(currentAzimuthDeg, currentElevationDeg, sunDirection);
    skyUniforms.uSunDir.value.copy(sunDirection);
    sunLight.position.copy(sunDirection).multiplyScalar(60);
    syncSecondaryCinemaLights();
    for (const shaft of shafts) {
      orientShaftToSun(shaft);
    }
    if (!usingCustomHdri) {
      bakeProceduralIbl();
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    stage.scene.remove(skyMesh);
    stage.scene.remove(sunLight);
    stage.scene.remove(sunLight.target);
    stage.scene.remove(bounceLight);
    stage.scene.remove(bounceLight.target);
    stage.scene.remove(rimLight);
    stage.scene.remove(rimLight.target);
    stage.scene.remove(hemiLight);
    if (stage.scene.fog === fog) {
      stage.scene.fog = null;
    }

    for (const shaft of shafts) {
      stage.scene.remove(shaft);
      shaft.geometry.dispose();
      (shaft.material as THREE.Material).dispose();
    }
    shafts.length = 0;

    if (envRenderTarget) {
      if (stage.scene.environment === envRenderTarget.texture) {
        stage.scene.environment = null;
      }
      envRenderTarget.dispose();
      envRenderTarget = null;
    }

    if (hdriBgTexture) {
      if (stage.scene.background === hdriBgTexture) {
        stage.scene.background = null;
      }
      hdriBgTexture.dispose();
      hdriBgTexture = null;
    }

    iblSkyGeo.dispose();
    skyGeometry.dispose();
    skyMaterial.dispose();
    pmremGenerator.dispose();
    sunLight.dispose();
    bounceLight.dispose();
    rimLight.dispose();
    hemiLight.dispose();
  }

  return {
    preset,
    sunDirection,
    sunLight,
    bounceLight,
    rimLight,
    hemiLight,
    skyMesh,
    fog,
    shafts,
    ready,
    addVolumetricShaft,
    setSunAngles,
    dispose,
  };
}

// ---------------------------------------------------------------------------
// Real Soft Rectangular Area Lights (RectAreaLight + LTC Uniforms)
// ---------------------------------------------------------------------------

let rectAreaUniformsInitialized = false;

export interface AreaLightOptions {
  color?: THREE.ColorRepresentation;
  /** Light intensity in cd/m^2 (default `4.5`). */
  intensity?: number;
  /** Panel width in meters (default `2.4`). */
  width?: number;
  /** Panel height in meters (default `1.2`). */
  height?: number;
  position?: THREE.Vector3 | [number, number, number];
  /** Optional world-space point the rectangular light face aims at. */
  lookAt?: THREE.Vector3 | [number, number, number];
  /** Explicit Euler XYZ rotation in radians (ignored if `lookAt` is supplied). */
  rotation?: [number, number, number];
  /** Render a matching glowing emissive panel mesh behind the light (great for neon signs, softboxes, windows; default `false`). */
  showPanel?: boolean;
  /** Emissive intensity of the visible light panel (default `2.4`). */
  panelEmissiveIntensity?: number;
  /** Optional dark bezel backing frame around the visible light panel (default `true` when `showPanel` is true). */
  showBezel?: boolean;
  bezelColor?: THREE.ColorRepresentation;
  name?: string;
}

export interface AreaLightHandle {
  group: THREE.Group;
  light: THREE.RectAreaLight;
  panelMesh: THREE.Mesh | null;
  setIntensity(intensity: number): void;
  setColor(color: THREE.ColorRepresentation): void;
  setSize(width: number, height: number): void;
  lookAt(target: THREE.Vector3 | [number, number, number]): void;
  dispose(): void;
}

/**
 * Creates a physically accurate soft rectangular `THREE.RectAreaLight` (auto-initializing
 * Three.js's Linearly Transformed Cosines LTC tables once) with an optional emissive light
 * panel and bezel frame. Casts realistic soft rectangular diffuse & specular reflections onto
 * rough and wet PBR surfaces (ideal for neon signs, studio softboxes, skylights, and screens).
 */
export function createAreaLight(opts?: AreaLightOptions): AreaLightHandle {
  if (!rectAreaUniformsInitialized) {
    try {
      RectAreaLightUniformsLib.init();
      rectAreaUniformsInitialized = true;
    } catch {
      // Safe fallback in headless Node environments without WebGL uniforms
    }
  }

  const group = new THREE.Group();
  group.name = opts?.name ?? 'stageblock_area_light';

  const color = new THREE.Color(opts?.color ?? '#fff4e6');
  const intensity = Math.max(0, opts?.intensity ?? 4.5);
  let width = Math.max(0.05, opts?.width ?? 2.4);
  let height = Math.max(0.05, opts?.height ?? 1.2);

  const light = new THREE.RectAreaLight(color, intensity, width, height);
  light.name = `${group.name}_light`;
  group.add(light);

  let panelMesh: THREE.Mesh | null = null;
  let bezelMesh: THREE.Mesh | null = null;
  let panelMat: THREE.MeshStandardMaterial | null = null;
  let bezelMat: THREE.MeshStandardMaterial | null = null;

  if (opts?.showPanel) {
    const panelGeo = new THREE.PlaneGeometry(width, height);
    panelMat = new THREE.MeshStandardMaterial({
      color: '#111418',
      emissive: color.clone(),
      emissiveIntensity: Math.max(0, opts.panelEmissiveIntensity ?? 2.4),
      roughness: 0.25,
      metalness: 0.0,
    });
    // RectAreaLight shines along local -Z; orient panel slightly behind (+Z) facing -Z
    panelMesh = new THREE.Mesh(panelGeo, panelMat);
    panelMesh.name = `${group.name}_panel`;
    panelMesh.rotation.y = Math.PI;
    panelMesh.position.z = 0.008;
    panelMesh.castShadow = false;
    panelMesh.receiveShadow = false;
    group.add(panelMesh);

    if (opts.showBezel !== false) {
      const bezelGeo = new THREE.BoxGeometry(width + 0.08, height + 0.08, 0.04);
      bezelMat = new THREE.MeshStandardMaterial({
        color: opts.bezelColor ?? '#1b1f26',
        roughness: 0.55,
        metalness: 0.65,
      });
      bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
      bezelMesh.name = `${group.name}_bezel`;
      bezelMesh.position.z = 0.032;
      group.add(bezelMesh);
    }
  }

  if (opts?.position) {
    if (Array.isArray(opts.position)) {
      group.position.set(opts.position[0], opts.position[1], opts.position[2]);
    } else {
      group.position.copy(opts.position);
    }
  }

  const tmpWorldPos = new THREE.Vector3();
  const aimAt = (target: THREE.Vector3 | [number, number, number]) => {
    const t = Array.isArray(target) ? new THREE.Vector3(target[0], target[1], target[2]) : target;
    // Object3D.lookAt points local +Z toward target for non-lights; RectAreaLight shines along -Z,
    // so compute direction away from target in world space so -Z faces target even when parented.
    group.updateWorldMatrix(true, false);
    group.getWorldPosition(tmpWorldPos);
    const away = tmpWorldPos.clone().multiplyScalar(2).sub(t);
    group.lookAt(away);
  };

  if (opts?.lookAt) {
    aimAt(opts.lookAt);
  } else if (opts?.rotation) {
    group.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
  }

  return {
    group,
    light,
    panelMesh,
    setIntensity(v) {
      light.intensity = Math.max(0, v);
      if (panelMat) {
        panelMat.emissiveIntensity = Math.max(0, v * 0.55);
      }
    },
    setColor(c) {
      light.color.set(c);
      if (panelMat) {
        panelMat.emissive.set(c);
      }
    },
    setSize(w, h) {
      width = Math.max(0.05, w);
      height = Math.max(0.05, h);
      light.width = width;
      light.height = height;
      if (panelMesh) {
        panelMesh.geometry.dispose();
        panelMesh.geometry = new THREE.PlaneGeometry(width, height);
      }
      if (bezelMesh) {
        bezelMesh.geometry.dispose();
        bezelMesh.geometry = new THREE.BoxGeometry(width + 0.08, height + 0.08, 0.04);
      }
    },
    lookAt: aimAt,
    dispose() {
      light.dispose();
      panelMesh?.geometry.dispose();
      panelMat?.dispose();
      bezelMesh?.geometry.dispose();
      bezelMat?.dispose();
      group.parent?.remove(group);
    },
  };
}
