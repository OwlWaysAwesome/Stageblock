import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { LUTCubeLoader } from 'three/addons/loaders/LUTCubeLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const DEFAULT_MAX_DRAW_CALLS = 600;
export const DEFAULT_MAX_PASSES = 12;
export const DEFAULT_MIN_AVG_FPS = 55;

export type StageQualityTier = 'auto' | 'performance' | 'balanced' | 'cinema';

export interface StageStats {
  drawCalls: number;
  triangles: number;
  passes: number;
  geometries: number;
  textures: number;
  programs: number;
  rafFrameMs: number;
  cpuRenderMs: number;
  /** Asynchronous WebGL2 GPU frame time in ms via `EXT_disjoint_timer_query_webgl2` (`null` when unavailable). */
  gpuRenderMs: number | null;
  /** Active renderer pixel ratio (`<= maxDpr`). */
  pixelRatio: number;
  avgFps: number;
  p5Fps: number;
}

export interface OpticalPassOptions {
  /** Luma-weighted silver-halide film grain amplitude (default `0.014`). */
  grain?: number;
  /** Natural optical lens vignette strength (default `0.15`). */
  vignette?: number;
  /** Peripheral-only lateral chromatic aberration shift in UV units (default `0.0007`). */
  chroma?: number;
  /** Post-tone-mapping saturation multiplier (`1.0` neutral, `> 1` punchier stylized color; default `1.0`). */
  saturation?: number;
  /** Selective midtone vibrance boost (`0.0` neutral, `0.10..0.25` rich AAA game-engine color; default `0.12`). */
  vibrance?: number;
  /** Post-tone-mapping midtone contrast multiplier (`1.0` neutral, `1.04` crisp filmic contrast; default `1.04`). */
  contrast?: number;
  /** Subtle warm/cool color balance shift in `[-0.25, 0.25]` (`> 0` warmer, `< 0` cooler; default `0.0`). */
  warmth?: number;
  /** Warm filmic highlight halation on bright specular/bloom energy in `[0, 1]` (default `0.22`). */
  halation?: number;
  /** Filmic cool-shadow / warm-highlight split-toning intensity in `[0, 1]` (default `0.36`). */
  splitToneStrength?: number;
  /** Cool atmospheric tint blended into shadow luminance band (default `'#8fb0dc'`). */
  shadowTint?: THREE.ColorRepresentation;
  /** Warm sunlit tint blended into highlight luminance band (default `'#ffebd4'`). */
  highlightTint?: THREE.ColorRepresentation;
  /** Opt-in Contrast-Adaptive Sharpening strength in `[0, 1]` (default `0.0`, zero extra passes). */
  sharpen?: number;
  /** Opt-in horizontal cinema anamorphic lens streak intensity in `[0, 1]` using active bloom buffer (default `0.0`). */
  anamorphic?: number;
  /** Tint color for horizontal anamorphic lens glare (default `'#88c0ff'`). */
  anamorphicTint?: THREE.ColorRepresentation;
}

export interface DofPassOptions {
  enabled?: boolean;
  focusDistance?: number;
  focusTarget?: THREE.Vector3 | THREE.Object3D | [number, number, number];
  focusRange?: number;
  aperture?: number;
  maxBlur?: number;
  samples?: number;
}

export interface MotionBlurPassOptions {
  /** Enable/disable camera-velocity motion blur (default `false` at stage level; `true` when constructed directly). */
  enabled?: boolean;
  /** Velocity blur strength / shutter scale in `[0, 1.5]` (default `0.35`). */
  strength?: number;
  /** Number of directional taps along reconstructed camera velocity in `[4, 16]` (default `8`). */
  samples?: number;
  /** Maximum UV-space velocity clamp per frame in `[0.001, 0.12]` (default `0.035`). */
  maxVelocity?: number;
}

export interface VolumetricFogPassOptions {
  /** Enable/disable depth-reconstructed volumetric height fog & scattering (default `false` at stage level; `true` when constructed directly). */
  enabled?: boolean;
  /** Base atmospheric fog color (default `'#8da2b8'`). */
  color?: THREE.ColorRepresentation;
  /** Fog extinction density `[0..0.25]` (default `0.014`). */
  density?: number;
  /** Distance in meters from camera before fog accumulation starts (default `4.0`). */
  startDistance?: number;
  /** Maximum fog blend opacity `[0..1]` (default `0.85`). */
  maxOpacity?: number;
  /** World-Y floor elevation of the dense fog layer in meters (default `0.0`). */
  baseY?: number;
  /** Vertical exponential height falloff rate in `1/m` (`0` = uniform volume fog; default `0.12`). */
  heightFalloff?: number;
  /** World-space direction toward the dominant light/sun for Henyey-Greenstein scattering (default `[0.45, 0.55, 0.7]`). */
  lightDirection?: THREE.Vector3 | [number, number, number];
  /** Directional forward-scattering tint (default `'#ffd8a8'`). */
  scatterColor?: THREE.ColorRepresentation;
  /** Henyey-Greenstein in-scattering strength `[0..2.0]` (default `0.55`). */
  scatterStrength?: number;
  /** Henyey-Greenstein phase anisotropy `g` in `[-0.5, 0.92]` (default `0.68`). */
  anisotropy?: number;
  /** Animated 3D noise wisp modulation amplitude `[0..1]` (default `0.25`). */
  noiseStrength?: number;
  /** World-space noise frequency in cycles/m (default `0.08`). */
  noiseScale?: number;
  /** Drift speed of animated fog wisps (default `0.15`). */
  windSpeed?: number;
}

export type LutPreset =
  | 'neutral'
  | 'kodak-warm'
  | 'cinema-teal-orange'
  | 'fuji-vivid'
  | 'noir-matte'
  | 'pastel-pixar';

export interface LutPassOptions {
  enabled?: boolean;
  preset?: LutPreset;
  texture?: THREE.Data3DTexture;
  cubeUrl?: string;
  cubeText?: string;
  intensity?: number;
}

export interface CameraOverrideSpec {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface GtaoPassLike extends Pass {
  output: number;
  blendIntensity: number;
  pdRadius?: number;
  updateGtaoMaterial(parameters: Record<string, unknown>): void;
  updatePdMaterial(parameters: Record<string, unknown>): void;
  setSize(width: number, height: number): void;
  dispose(): void;
}

interface GtaoPassConstructorLike {
  new (
    scene: THREE.Scene,
    camera: THREE.Camera,
    width?: number,
    height?: number,
    parameters?: Record<string, unknown>,
    aoParameters?: Record<string, unknown>,
    pdParameters?: Record<string, unknown>,
  ): GtaoPassLike;
  OUTPUT?: { Default?: number };
}

export interface StageHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  /** Optional `GTAOPass` instance when `gtao: true` (null if GTAO was disabled at creation or unavailable on Three.js r188+). */
  readonly gtaoPass: GtaoPassLike | null;
  /** Optional opt-in linear-HDR depth-reconstructed `VolumetricFogPass` when `volumetricFog` is enabled (default `null`). */
  readonly volumetricFogPass?: VolumetricFogPass | null;
  /** Optional linear-HDR `DepthOfFieldPass` when `dof` is enabled. */
  readonly dofPass: DepthOfFieldPass | null;
  /** Optional opt-in linear-HDR camera-velocity `MotionBlurPass` when `motionBlur` is enabled (default `null`). */
  readonly motionBlurPass?: MotionBlurPass | null;
  /** Optional post-tone-mapping `LutPass` when `lut` is enabled (null when fused into `gradePass`). */
  readonly lutPass: LutPass | null;
  /** Optional `FastBloomPass` instance when `bloom: true`. */
  readonly bloomPass: FastBloomPass | null;
  /** Fused final color pipeline pass (`SanitizeHDR` + Bloom + ToneMapping + 3D LUT + Optical Finish). */
  readonly gradePass: CinemaGradePass;
  /** Alias to `gradePass` exposing optical uniforms (`uGrain`, `uVignette`, `uChroma`, `uSaturation`, `uContrast`, `uWarmth`, `uTime`). */
  readonly opticalPass: ShaderPass | null;
  gltfLoader: GLTFLoader;
  readonly ktx2Loader: KTX2Loader;
  stats: StageStats;
  /** Toggle GTAO pass cleanly without rebuilding `composer`. */
  setGtaoEnabled(enabled: boolean): void;
  /** Enable/disable opt-in Volumetric Height Fog pass at runtime (lazily inserts pass if initially omitted). */
  setVolumetricFogEnabled?(enabled: boolean): void;
  /** Update opt-in Volumetric Height Fog parameters at runtime. */
  setVolumetricFogOptions?(opts: Partial<VolumetricFogPassOptions>): void;
  /** Enable/disable Depth of Field pass at runtime (lazily inserts pass if initially omitted). */
  setDofEnabled(enabled: boolean): void;
  /** Set Depth of Field focus distance (meters) or tracked 3D target. */
  setDofFocus(distanceOrTarget: number | THREE.Vector3 | THREE.Object3D | [number, number, number]): void;
  /** Update Depth of Field parameters at runtime. */
  setDofOptions(opts: Partial<DofPassOptions>): void;
  /** Enable/disable opt-in camera-velocity Motion Blur pass at runtime (lazily inserts pass if initially omitted). */
  setMotionBlurEnabled?(enabled: boolean): void;
  /** Update opt-in Motion Blur parameters at runtime. */
  setMotionBlurOptions?(opts: Partial<MotionBlurPassOptions>): void;
  /** Set or clear 3D LUT color grading pass at runtime. */
  setLut(lut: LutPreset | THREE.Data3DTexture | null, intensity?: number): void;
  /** Update 3D LUT blend intensity in `[0, 1]`. */
  setLutIntensity(intensity: number): void;
  /** Render the full post-processed Hero frame at (width, height) either to screen (target=null) or into a WebGLRenderTarget. Updates stats cleanly across all passes. */
  renderHero(target?: THREE.WebGLRenderTarget | null, width?: number, height?: number): void;
  /** Deterministically step simulation & render a single frame at exact `timeSec` (pauses live `rAF` cleanly for headless cinema capture). */
  renderFrame(timeSec: number): void;
  /** Scale live simulation playback speed in `[0, 4]` (e.g. `0.25` for slow-motion verification; default `1.0`). */
  setTimeScale?(scale: number): void;
  /** Return current live simulation playback scale (default `1.0`). */
  getTimeScale?(): number;
  /** Register per-frame update callback; returns unsubscribe function. */
  onTick(fn: (dt: number, elapsed: number) => void): () => void;
  /** Override the main render hook (used by lens.ts when ?lens=sheet/clay/ortho is active). Pass null to restore default renderHero(). */
  setRenderOverride(fn: ((dt: number, elapsed: number) => void) | null): void;
  /** Temporarily override camera pose after tick callbacks (e.g. for deterministic multi-angle inspection). Pass null to restore normal camera control. */
  setCameraOverride(override: CameraOverrideSpec | null): void;
  /** Start the rAF loop. */
  start(): void;
  /** Pause the rAF loop without disposing renderer resources. */
  pause(): void;
  /** Cleanly dispose renderer, composer, targets, listeners. */
  dispose(): void;
}

export interface StageOptions {
  container?: HTMLElement;
  fov?: number;
  near?: number;
  far?: number;
  exposure?: number;
  /** Quality tier preset governing DPR, MSAA, bloom scale, and adaptive scaling (default `'balanced'`). */
  quality?: StageQualityTier;
  /** Cap devicePixelRatio (default `1.5` for `'balanced'`, `1.25` for `'performance'`, `2.0` for `'cinema'`). */
  maxDpr?: number;
  /** Automatically step down heavy passes / DPR during live rAF if frame times exceed 22 ms (default `true`; bypassed in `renderFrame()`). */
  adaptiveQuality?: boolean;
  /** Screen-space GTAO pass (default `false` — opt-in for enclosed interiors; outdoor scenes use CSM + analytical weathering AO). */
  gtao?: boolean;
  gtaoScale?: number;
  /** Optional opt-in linear-HDR depth-reconstructed Volumetric Height Fog & directional scattering pass (default `false`). */
  volumetricFog?: boolean | VolumetricFogPassOptions;
  bloom?: boolean;
  /** Resolution scale for `FastBloomPass` mip chain in `[0.25..1.0]` (default `0.5` for 4x faster, smoother halation). */
  bloomScale?: number;
  bloomThreshold?: number;
  bloomStrength?: number;
  bloomRadius?: number;
  /** Optional linear-HDR Depth of Field pass before `FastBloomPass` (default `false`). */
  dof?: boolean | DofPassOptions;
  /** Optional opt-in linear-HDR camera-velocity Motion Blur pass before `FastBloomPass` (default `false` — only enable for fast camera sweeps / action). */
  motionBlur?: boolean | MotionBlurPassOptions;
  /** Optional post-tone-mapping 3D LUT grading pass after `OutputPass` (default `false`). */
  lut?: boolean | LutPreset | LutPassOptions | THREE.Data3DTexture;
  /** Optional final cinema optical pass after `OutputPass` (luma-weighted grain, vignette, peripheral lateral chromatic aberration, saturation/contrast/warmth, opt-in sharpen & anamorphic streaks). */
  optical?: boolean | OpticalPassOptions;
  /** Path prefix for Basis Universal WASM transcoder (`basis_transcoder.{js,wasm}`, default `'./basis/'`). */
  ktx2TranscoderPath?: string;
  /** WebGL2 MSAA sample count for offscreen `EffectComposer` target (default `4` on WebGL2, `0` on WebGL1). */
  msaaSamples?: number;
  shadows?: boolean;
  toneMapping?: THREE.ToneMapping;
}

const BlitCopyShader = {
  name: 'StageblockBlitCopyShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      gl_FragColor = texture2D(tDiffuse, vUv);
    }
  `,
};

const DepthOfFieldShader = {
  name: 'StageblockDepthOfFieldShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uNear: { value: 0.1 },
    uFar: { value: 500.0 },
    uFocusDistance: { value: 8.0 },
    uFocusRange: { value: 1.8 },
    uAperture: { value: 0.018 },
    uMaxBlur: { value: 0.012 },
    uSamples: { value: 12 },
    uInvAspect: { value: 9 / 16 },
    uBypass: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    #include <common>
    #include <packing>

    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float uNear;
    uniform float uFar;
    uniform float uFocusDistance;
    uniform float uFocusRange;
    uniform float uAperture;
    uniform float uMaxBlur;
    uniform int uSamples;
    uniform float uInvAspect;
    uniform float uBypass;
    varying vec2 vUv;

    float sbDofGetDist(vec2 uv) {
      float d = unpackRGBAToDepth(texture2D(tDepth, clamp(uv, vec2(0.001), vec2(0.999))));
      return -perspectiveDepthToViewZ(d, uNear, uFar);
    }

    float sbDofComputeCoc(float dist) {
      float offset = dist - uFocusDistance;
      float absOff = abs(offset);
      if (absOff <= uFocusRange) return 0.0;
      float beyond = (absOff - uFocusRange) * sign(offset);
      float coc = (beyond / max(uFocusDistance * 0.25, 1.0)) * uAperture;
      return clamp(coc, -uMaxBlur, uMaxBlur);
    }

    void main() {
      vec4 centerCol = texture2D(tDiffuse, vUv);
      if (uBypass > 0.5 || uMaxBlur <= 0.00001 || uAperture <= 0.00001) {
        gl_FragColor = centerCol;
        return;
      }

      float centerDist = sbDofGetDist(vUv);
      float absCenterCoc = abs(sbDofComputeCoc(centerDist));
      if (absCenterCoc < 0.00035) {
        gl_FragColor = centerCol;
        return;
      }

      vec2 aspectScale = vec2(uInvAspect, 1.0);
      vec3 accum = centerCol.rgb;
      float totalWeight = 1.0;

      const int MAX_SAMPLES = 24;
      for (int i = 0; i < MAX_SAMPLES; i++) {
        if (i >= uSamples) break;
        float fi = float(i);
        float r = sqrt((fi + 0.5) / float(uSamples));
        float theta = fi * 2.39996323;
        vec2 offset = vec2(cos(theta), sin(theta)) * r * absCenterCoc * aspectScale;
        vec2 tapUv = clamp(vUv + offset, vec2(0.001), vec2(0.999));

        float tapDist = sbDofGetDist(tapUv);
        float tapCoc = abs(sbDofComputeCoc(tapDist));
        float fgGuard = (tapDist + 0.25 < centerDist)
          ? smoothstep(0.0, max(uMaxBlur * 0.25, 0.0005), tapCoc)
          : 1.0;
        float w = mix(0.08, 1.0, fgGuard);

        accum += texture2D(tDiffuse, tapUv).rgb * w;
        totalWeight += w;
      }

      gl_FragColor = vec4(max(accum / totalWeight, vec3(0.0)), centerCol.a);
    }
  `,
};

export class DepthOfFieldPass extends Pass {
  scene: THREE.Scene;
  camera: THREE.Camera;
  focusDistance: number;
  focusTarget: THREE.Vector3 | THREE.Object3D | [number, number, number] | null;
  focusRange: number;
  aperture: number;
  maxBlur: number;
  samples: number;
  readonly material: THREE.ShaderMaterial;
  private readonly _fsQuad: FullScreenQuad;
  private readonly _depthMaterial: THREE.MeshDepthMaterial;
  private _depthTarget: THREE.WebGLRenderTarget | null = null;
  private _width = 1;
  private _height = 1;
  private readonly _focusScratch = new THREE.Vector3();
  private readonly _camPosScratch = new THREE.Vector3();
  private readonly _savedClearColor = new THREE.Color();

  constructor(scene: THREE.Scene, camera: THREE.Camera, opts: DofPassOptions = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = true;
    this.enabled = opts.enabled ?? true;

    this.focusDistance = Math.max(0.1, opts.focusDistance ?? 8.0);
    this.focusTarget = opts.focusTarget ?? null;
    this.focusRange = Math.max(0, opts.focusRange ?? 1.8);
    this.aperture = THREE.MathUtils.clamp(opts.aperture ?? 0.018, 0, 0.25);
    this.maxBlur = THREE.MathUtils.clamp(opts.maxBlur ?? 0.012, 0, 0.08);
    this.samples = THREE.MathUtils.clamp(Math.round(opts.samples ?? 12), 8, 24);

    this.material = new THREE.ShaderMaterial({
      name: DepthOfFieldShader.name,
      uniforms: THREE.UniformsUtils.clone(DepthOfFieldShader.uniforms),
      vertexShader: DepthOfFieldShader.vertexShader,
      fragmentShader: DepthOfFieldShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this._fsQuad = new FullScreenQuad(this.material);
    this._depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      blending: THREE.NoBlending,
    });
  }

  setFocus(
    distanceOrTarget: number | THREE.Vector3 | THREE.Object3D | [number, number, number],
  ): void {
    if (typeof distanceOrTarget === 'number') {
      this.focusTarget = null;
      this.focusDistance = Math.max(0.1, distanceOrTarget);
    } else {
      this.focusTarget = distanceOrTarget;
    }
  }

  setOptions(opts: Partial<DofPassOptions>): void {
    if (opts.enabled !== undefined) this.enabled = opts.enabled;
    if (opts.focusDistance !== undefined) {
      this.focusDistance = Math.max(0.1, opts.focusDistance);
    }
    if (opts.focusTarget !== undefined) {
      this.focusTarget = opts.focusTarget;
    }
    if (opts.focusRange !== undefined) {
      this.focusRange = Math.max(0, opts.focusRange);
    }
    if (opts.aperture !== undefined) {
      this.aperture = THREE.MathUtils.clamp(opts.aperture, 0, 0.25);
    }
    if (opts.maxBlur !== undefined) {
      this.maxBlur = THREE.MathUtils.clamp(opts.maxBlur, 0, 0.08);
    }
    if (opts.samples !== undefined) {
      this.samples = THREE.MathUtils.clamp(Math.round(opts.samples), 8, 24);
    }
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this._width = w;
    this._height = h;
    if (this._depthTarget) {
      this._depthTarget.setSize(w, h);
    }
    this.material.uniforms.uInvAspect.value = h / w;
  }

  private ensureDepthTarget(width: number, height: number): THREE.WebGLRenderTarget {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (!this._depthTarget) {
      this._depthTarget = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        type: THREE.UnsignedByteType,
      });
      this._depthTarget.texture.name = 'StageblockDOF.depth';
      this._depthTarget.texture.generateMipmaps = false;
    } else if (this._depthTarget.width !== w || this._depthTarget.height !== h) {
      this._depthTarget.setSize(w, h);
    }
    this._width = w;
    this._height = h;
    this.material.uniforms.uInvAspect.value = h / w;
    return this._depthTarget;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    _deltaTime: number,
    _maskActive: boolean,
  ): void {
    const perspCam = this.camera as THREE.PerspectiveCamera;
    if (!perspCam || !perspCam.isPerspectiveCamera) {
      this.material.uniforms.tDiffuse.value = readBuffer.texture;
      this.material.uniforms.uBypass.value = 1.0;
      this._fsQuad.material = this.material;
      if (this.renderToScreen) {
        renderer.setRenderTarget(null);
        this._fsQuad.render(renderer);
      } else {
        renderer.setRenderTarget(writeBuffer);
        if (this.clear) renderer.clear();
        this._fsQuad.render(renderer);
      }
      return;
    }

    if (this.focusTarget !== null) {
      if ((this.focusTarget as THREE.Object3D).isObject3D) {
        (this.focusTarget as THREE.Object3D).getWorldPosition(this._focusScratch);
      } else if ((this.focusTarget as THREE.Vector3).isVector3) {
        this._focusScratch.copy(this.focusTarget as THREE.Vector3);
      } else {
        const arr = this.focusTarget as [number, number, number];
        this._focusScratch.set(arr[0], arr[1], arr[2]);
      }
      this.camera.getWorldPosition(this._camPosScratch);
      this.focusDistance = Math.max(0.1, this._camPosScratch.distanceTo(this._focusScratch));
    }

    const depthTarget = this.ensureDepthTarget(
      readBuffer?.width || this._width,
      readBuffer?.height || this._height,
    );

    const hiddenForDepth: THREE.Object3D[] = [];
    this.scene.traverse((obj) => {
      if (!obj.visible) return;
      const meta = obj.userData?.stageblock as
        | { role?: string; excludeFromGtao?: boolean }
        | undefined;
      if (meta?.excludeFromGtao === true || meta?.role === 'atmosphere') {
        hiddenForDepth.push(obj);
        obj.visible = false;
        return;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        const isTransparentNoDepth = Array.isArray(mat)
          ? mat.length > 0 && mat.every((m) => Boolean(m && m.transparent && m.depthWrite === false))
          : Boolean(mat && mat.transparent && mat.depthWrite === false);
        if (isTransparentNoDepth) {
          hiddenForDepth.push(obj);
          obj.visible = false;
        }
      }
    });

    const prevOverrideMaterial = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    const prevFog = this.scene.fog;
    const prevRenderTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    const prevAutoClear = renderer.autoClear;
    const shadowMap = renderer.shadowMap;
    const prevShadowAutoUpdate = shadowMap?.autoUpdate;
    renderer.getClearColor(this._savedClearColor);

    try {
      this.scene.background = null;
      this.scene.fog = null;
      this.scene.overrideMaterial = this._depthMaterial;
      if (shadowMap) shadowMap.autoUpdate = false;

      renderer.setRenderTarget(depthTarget);
      renderer.autoClear = true;
      renderer.setClearColor(0xffffff, 1.0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.camera);
    } finally {
      if (shadowMap && prevShadowAutoUpdate !== undefined) {
        shadowMap.autoUpdate = prevShadowAutoUpdate;
      }
      this.scene.overrideMaterial = prevOverrideMaterial;
      this.scene.background = prevBackground;
      this.scene.fog = prevFog;
      renderer.setClearColor(this._savedClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevRenderTarget);
      for (let i = 0; i < hiddenForDepth.length; i++) {
        hiddenForDepth[i].visible = true;
      }
    }

    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = depthTarget.texture;
    u.uNear.value = perspCam.near;
    u.uFar.value = perspCam.far;
    u.uFocusDistance.value = this.focusDistance;
    u.uFocusRange.value = this.focusRange;
    u.uAperture.value = this.aperture;
    u.uMaxBlur.value = this.maxBlur;
    u.uSamples.value = this.samples;
    u.uBypass.value = 0.0;

    this._fsQuad.material = this.material;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this._fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
      this._fsQuad.render(renderer);
    }
  }

  override dispose(): void {
    if (this._depthTarget) {
      this._depthTarget.dispose();
      this._depthTarget = null;
    }
    this._depthMaterial.dispose();
    this.material.dispose();
    this._fsQuad.dispose();
  }
}

const MotionBlurShader = {
  name: 'StageblockMotionBlurShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uInvViewProj: { value: new THREE.Matrix4() },
    uPrevViewProj: { value: new THREE.Matrix4() },
    uStrength: { value: 0.35 },
    uMaxVelocity: { value: 0.035 },
    uSamples: { value: 8 },
    uBypass: { value: 1.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform mat4 uInvViewProj;
    uniform mat4 uPrevViewProj;
    uniform float uStrength;
    uniform float uMaxVelocity;
    uniform int uSamples;
    uniform float uBypass;
    varying vec2 vUv;

    void main() {
      vec4 centerCol = texture2D(tDiffuse, vUv);
      if (uBypass > 0.5 || uStrength <= 0.0001 || uMaxVelocity <= 0.0001) {
        gl_FragColor = centerCol;
        return;
      }

      float packedDepth = unpackRGBAToDepth(texture2D(tDepth, clamp(vUv, vec2(0.001), vec2(0.999))));
      vec4 ndc = vec4(vUv * 2.0 - 1.0, packedDepth * 2.0 - 1.0, 1.0);
      vec4 worldPos = uInvViewProj * ndc;
      worldPos /= (abs(worldPos.w) > 1e-5 ? worldPos.w : 1.0);

      vec4 prevClip = uPrevViewProj * worldPos;
      vec2 prevUv = (prevClip.xy / (abs(prevClip.w) > 1e-5 ? prevClip.w : 1.0)) * 0.5 + 0.5;
      vec2 vel = (vUv - prevUv) * uStrength;

      float speed = length(vel);
      if (speed < 0.0004 || !(speed >= 0.0)) {
        gl_FragColor = centerCol;
        return;
      }
      if (speed > uMaxVelocity) {
        vel *= (uMaxVelocity / speed);
      }

      vec3 accum = centerCol.rgb;
      float totalWeight = 1.0;
      const int MAX_SAMPLES = 16;
      float denom = max(float(uSamples - 1), 1.0);

      for (int i = 0; i < MAX_SAMPLES; i++) {
        if (i >= uSamples) break;
        float t = (float(i) / denom) - 0.5;
        vec2 tapUv = clamp(vUv + vel * t, vec2(0.001), vec2(0.999));
        vec3 tapRgb = max(texture2D(tDiffuse, tapUv).rgb, vec3(0.0));
        accum += tapRgb;
        totalWeight += 1.0;
      }

      gl_FragColor = vec4(max(accum / totalWeight, vec3(0.0)), centerCol.a);
    }
  `,
};

/**
 * Opt-in linear-HDR camera-velocity motion blur pass.
 * Automatically bypasses on static cameras, first frame, ortho lenses, or sudden camera cuts.
 */
export class MotionBlurPass extends Pass {
  scene: THREE.Scene;
  camera: THREE.Camera;
  strength: number;
  samples: number;
  maxVelocity: number;
  readonly material: THREE.ShaderMaterial;
  private readonly _fsQuad: FullScreenQuad;
  private readonly _depthMaterial: THREE.MeshDepthMaterial;
  private _depthTarget: THREE.WebGLRenderTarget | null = null;
  private _width = 1;
  private _height = 1;
  private _hasPrevViewProj = false;
  private readonly _prevViewProj = new THREE.Matrix4();
  private readonly _currViewProj = new THREE.Matrix4();
  private readonly _invViewProj = new THREE.Matrix4();
  private readonly _prevCamPos = new THREE.Vector3();
  private readonly _currCamPos = new THREE.Vector3();
  private readonly _prevCamQuat = new THREE.Quaternion();
  private readonly _currCamQuat = new THREE.Quaternion();
  private _prevFov = 0;
  private _prevAspect = 0;
  private readonly _savedClearColor = new THREE.Color();

  constructor(scene: THREE.Scene, camera: THREE.Camera, opts: MotionBlurPassOptions = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = true;
    this.enabled = opts.enabled ?? true;

    this.strength = THREE.MathUtils.clamp(opts.strength ?? 0.35, 0, 1.5);
    this.samples = THREE.MathUtils.clamp(Math.round(opts.samples ?? 8), 4, 16);
    this.maxVelocity = THREE.MathUtils.clamp(opts.maxVelocity ?? 0.035, 0.001, 0.12);

    this.material = new THREE.ShaderMaterial({
      name: MotionBlurShader.name,
      uniforms: THREE.UniformsUtils.clone(MotionBlurShader.uniforms),
      vertexShader: MotionBlurShader.vertexShader,
      fragmentShader: MotionBlurShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this._fsQuad = new FullScreenQuad(this.material);
    this._depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      blending: THREE.NoBlending,
    });
  }

  setOptions(opts: Partial<MotionBlurPassOptions>): void {
    if (opts.enabled !== undefined) this.enabled = opts.enabled;
    if (opts.strength !== undefined) {
      this.strength = THREE.MathUtils.clamp(opts.strength, 0, 1.5);
    }
    if (opts.samples !== undefined) {
      this.samples = THREE.MathUtils.clamp(Math.round(opts.samples), 4, 16);
    }
    if (opts.maxVelocity !== undefined) {
      this.maxVelocity = THREE.MathUtils.clamp(opts.maxVelocity, 0.001, 0.12);
    }
  }

  resetHistory(): void {
    this._hasPrevViewProj = false;
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this._width = w;
    this._height = h;
    if (this._depthTarget) {
      this._depthTarget.setSize(w, h);
    }
  }

  private ensureDepthTarget(width: number, height: number): THREE.WebGLRenderTarget {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (!this._depthTarget) {
      this._depthTarget = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        type: THREE.UnsignedByteType,
      });
      this._depthTarget.texture.name = 'StageblockMotionBlur.depth';
      this._depthTarget.texture.generateMipmaps = false;
    } else if (this._depthTarget.width !== w || this._depthTarget.height !== h) {
      this._depthTarget.setSize(w, h);
    }
    this._width = w;
    this._height = h;
    return this._depthTarget;
  }

  private blitBypass(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.uBypass.value = 1.0;
    this._fsQuad.material = this.material;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this._fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
      this._fsQuad.render(renderer);
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    _deltaTime: number,
    _maskActive: boolean,
  ): void {
    const perspCam = this.camera as THREE.PerspectiveCamera;
    if (!perspCam || !perspCam.isPerspectiveCamera) {
      this._hasPrevViewProj = false;
      this.blitBypass(renderer, writeBuffer, readBuffer);
      return;
    }

    perspCam.updateMatrixWorld();
    perspCam.getWorldPosition(this._currCamPos);
    perspCam.getWorldQuaternion(this._currCamQuat);
    this._currViewProj.multiplyMatrices(perspCam.projectionMatrix, perspCam.matrixWorldInverse);

    const saveCameraHistory = () => {
      this._prevViewProj.copy(this._currViewProj);
      this._prevCamPos.copy(this._currCamPos);
      this._prevCamQuat.copy(this._currCamQuat);
      this._prevFov = perspCam.fov;
      this._prevAspect = perspCam.aspect;
      this._hasPrevViewProj = true;
    };

    if (!this._hasPrevViewProj || this.strength <= 0.0001) {
      saveCameraHistory();
      this.blitBypass(renderer, writeBuffer, readBuffer);
      return;
    }

    // Origin-invariant camera motion & hard-cut detection (works identically at x=0 and x=1000m)
    const posDelta = this._currCamPos.distanceTo(this._prevCamPos);
    const angleDelta = this._currCamQuat.angleTo(this._prevCamQuat);
    const fovDelta = Math.abs(perspCam.fov - this._prevFov);
    const aspectDelta = Math.abs(perspCam.aspect - this._prevAspect);

    if (
      (posDelta < 1e-4 && angleDelta < 1e-4 && fovDelta < 1e-3 && aspectDelta < 1e-4) ||
      posDelta > 12.0 ||
      angleDelta > 0.75 ||
      fovDelta > 15.0 ||
      aspectDelta > 0.25
    ) {
      saveCameraHistory();
      this.blitBypass(renderer, writeBuffer, readBuffer);
      return;
    }

    this._invViewProj.copy(this._currViewProj).invert();

    const depthTarget = this.ensureDepthTarget(
      readBuffer?.width || this._width,
      readBuffer?.height || this._height,
    );

    const hiddenForDepth: THREE.Object3D[] = [];
    this.scene.traverse((obj) => {
      if (!obj.visible) return;
      const meta = obj.userData?.stageblock as
        | { role?: string; excludeFromGtao?: boolean }
        | undefined;
      if (meta?.excludeFromGtao === true || meta?.role === 'atmosphere') {
        hiddenForDepth.push(obj);
        obj.visible = false;
        return;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        const isTransparentNoDepth = Array.isArray(mat)
          ? mat.length > 0 && mat.every((m) => Boolean(m && m.transparent && m.depthWrite === false))
          : Boolean(mat && mat.transparent && mat.depthWrite === false);
        if (isTransparentNoDepth) {
          hiddenForDepth.push(obj);
          obj.visible = false;
        }
      }
    });

    const prevOverrideMaterial = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    const prevFog = this.scene.fog;
    const prevRenderTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    const prevAutoClear = renderer.autoClear;
    const shadowMap = renderer.shadowMap;
    const prevShadowAutoUpdate = shadowMap?.autoUpdate;
    renderer.getClearColor(this._savedClearColor);

    try {
      this.scene.background = null;
      this.scene.fog = null;
      this.scene.overrideMaterial = this._depthMaterial;
      if (shadowMap) shadowMap.autoUpdate = false;

      renderer.setRenderTarget(depthTarget);
      renderer.autoClear = true;
      renderer.setClearColor(0xffffff, 1.0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.camera);
    } finally {
      if (shadowMap && prevShadowAutoUpdate !== undefined) {
        shadowMap.autoUpdate = prevShadowAutoUpdate;
      }
      this.scene.overrideMaterial = prevOverrideMaterial;
      this.scene.background = prevBackground;
      this.scene.fog = prevFog;
      renderer.setClearColor(this._savedClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevRenderTarget);
      for (let i = 0; i < hiddenForDepth.length; i++) {
        hiddenForDepth[i].visible = true;
      }
    }

    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = depthTarget.texture;
    (u.uInvViewProj.value as THREE.Matrix4).copy(this._invViewProj);
    (u.uPrevViewProj.value as THREE.Matrix4).copy(this._prevViewProj);
    u.uStrength.value = this.strength;
    u.uMaxVelocity.value = this.maxVelocity;
    u.uSamples.value = this.samples;
    u.uBypass.value = 0.0;

    saveCameraHistory();

    this._fsQuad.material = this.material;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this._fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
      this._fsQuad.render(renderer);
    }
  }

  override dispose(): void {
    if (this._depthTarget) {
      this._depthTarget.dispose();
      this._depthTarget = null;
    }
    this._depthMaterial.dispose();
    this.material.dispose();
    this._fsQuad.dispose();
  }
}

const VolumetricFogShader = {
  name: 'StageblockVolumetricFogShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uInvViewProj: { value: new THREE.Matrix4() },
    uCameraPos: { value: new THREE.Vector3() },
    uFar: { value: 500.0 },
    uFogColor: { value: new THREE.Color('#8da2b8') },
    uScatterColor: { value: new THREE.Color('#ffd8a8') },
    uLightDir: { value: new THREE.Vector3(0.45, 0.55, 0.7).normalize() },
    uDensity: { value: 0.014 },
    uStartDist: { value: 4.0 },
    uMaxOpacity: { value: 0.85 },
    uBaseY: { value: 0.0 },
    uHeightFalloff: { value: 0.12 },
    uScatterStrength: { value: 0.55 },
    uAnisotropy: { value: 0.68 },
    uNoiseStrength: { value: 0.25 },
    uNoiseScale: { value: 0.08 },
    uWindSpeed: { value: 0.15 },
    uTime: { value: 0.0 },
    uBypass: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform mat4 uInvViewProj;
    uniform vec3 uCameraPos;
    uniform float uFar;
    uniform vec3 uFogColor;
    uniform vec3 uScatterColor;
    uniform vec3 uLightDir;
    uniform float uDensity;
    uniform float uStartDist;
    uniform float uMaxOpacity;
    uniform float uBaseY;
    uniform float uHeightFalloff;
    uniform float uScatterStrength;
    uniform float uAnisotropy;
    uniform float uNoiseStrength;
    uniform float uNoiseScale;
    uniform float uWindSpeed;
    uniform float uTime;
    uniform float uBypass;
    varying vec2 vUv;

    float sbVfogHash(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    float sbVfogNoise(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float n000 = sbVfogHash(i + vec3(0.0, 0.0, 0.0));
      float n100 = sbVfogHash(i + vec3(1.0, 0.0, 0.0));
      float n010 = sbVfogHash(i + vec3(0.0, 1.0, 0.0));
      float n110 = sbVfogHash(i + vec3(1.0, 1.0, 0.0));
      float n001 = sbVfogHash(i + vec3(0.0, 0.0, 1.0));
      float n101 = sbVfogHash(i + vec3(1.0, 0.0, 1.0));
      float n011 = sbVfogHash(i + vec3(0.0, 1.0, 1.0));
      float n111 = sbVfogHash(i + vec3(1.0, 1.0, 1.0));
      float nx00 = mix(n000, n100, f.x);
      float nx10 = mix(n010, n110, f.x);
      float nx01 = mix(n001, n101, f.x);
      float nx11 = mix(n011, n111, f.x);
      return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
    }

    float sbHenyeyGreenstein(float cosTheta, float g) {
      float g2 = g * g;
      float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.001);
      return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uBypass > 0.5 || uDensity <= 0.00001 || uMaxOpacity <= 0.0001) {
        gl_FragColor = base;
        return;
      }

      float packedDepth = unpackRGBAToDepth(texture2D(tDepth, clamp(vUv, vec2(0.001), vec2(0.999))));
      bool isSky = packedDepth >= 0.9995;

      vec4 ndc = vec4(vUv * 2.0 - 1.0, packedDepth * 2.0 - 1.0, 1.0);
      vec4 worldPos = uInvViewProj * ndc;
      worldPos /= (abs(worldPos.w) > 1e-5 ? worldPos.w : 1.0);

      vec3 rayVec = worldPos.xyz - uCameraPos;
      float dist = length(rayVec);
      vec3 rayDir = rayVec / max(dist, 0.0001);

      float effectiveDist = isSky ? min(uFar * 0.65, 220.0) : dist;
      float segLen = max(effectiveDist - uStartDist, 0.0);
      if (segLen <= 0.001) {
        gl_FragColor = base;
        return;
      }

      // Analytical exponential height-fog integral along ray segment
      float startY = uCameraPos.y + rayDir.y * uStartDist;
      float endY = uCameraPos.y + rayDir.y * effectiveDist;
      float heightFactor = 1.0;
      if (uHeightFalloff > 0.0001) {
        float a = clamp((startY - uBaseY) * uHeightFalloff, -16.0, 16.0);
        float b = clamp((endY - uBaseY) * uHeightFalloff, -16.0, 16.0);
        float dH = b - a;
        if (abs(dH) > 0.001) {
          heightFactor = (exp(-a) - exp(-b)) / dH;
        } else {
          heightFactor = exp(-0.5 * (a + b));
        }
        heightFactor = clamp(heightFactor, 0.0, 2.5);
      }

      // Optional animated 3D world-space wisp modulation
      float wispMod = 1.0;
      if (uNoiseStrength > 0.001) {
        vec3 midPt = uCameraPos + rayDir * (uStartDist + segLen * 0.52);
        vec3 wind = vec3(uTime * uWindSpeed, uTime * uWindSpeed * 0.25, uTime * uWindSpeed * 0.6);
        float n1 = sbVfogNoise(midPt * uNoiseScale + wind);
        float n2 = sbVfogNoise(midPt * (uNoiseScale * 2.13) - wind * 1.4 + vec3(11.7, 5.3, 19.1));
        float fbm = n1 * 0.65 + n2 * 0.35;
        wispMod = clamp(1.0 + (fbm - 0.5) * 1.7 * uNoiseStrength, 0.15, 2.0);
      }

      float opticalDepth = uDensity * segLen * heightFactor * wispMod;
      float fogAmount = clamp(1.0 - exp(-max(opticalDepth, 0.0)), 0.0, uMaxOpacity);
      if (isSky) {
        // Gently soften sky horizon fog so zenith remains clean
        float horizonMask = 1.0 - smoothstep(0.0, 0.42, max(rayDir.y, 0.0));
        fogAmount *= horizonMask;
      }

      float cosTheta = dot(rayDir, normalize(uLightDir));
      float phase = clamp(sbHenyeyGreenstein(cosTheta, uAnisotropy) * 3.2, 0.0, 3.0);
      vec3 fogRgb = uFogColor + uScatterColor * (phase * uScatterStrength);

      vec3 outRgb = mix(max(base.rgb, vec3(0.0)), fogRgb, fogAmount);
      gl_FragColor = vec4(max(outRgb, vec3(0.0)), base.a);
    }
  `,
};

/**
 * Opt-in linear-HDR depth-reconstructed Volumetric Height Fog & Henyey-Greenstein scattering pass.
 * Works across all opaque meshes in the scene without per-material shader hooks.
 */
export class VolumetricFogPass extends Pass {
  scene: THREE.Scene;
  camera: THREE.Camera;
  color: THREE.Color;
  scatterColor: THREE.Color;
  lightDirection: THREE.Vector3;
  density: number;
  startDistance: number;
  maxOpacity: number;
  baseY: number;
  heightFalloff: number;
  scatterStrength: number;
  anisotropy: number;
  noiseStrength: number;
  noiseScale: number;
  windSpeed: number;
  readonly material: THREE.ShaderMaterial;
  private readonly _fsQuad: FullScreenQuad;
  private readonly _depthMaterial: THREE.MeshDepthMaterial;
  private _depthTarget: THREE.WebGLRenderTarget | null = null;
  private _width = 1;
  private _height = 1;
  private readonly _viewProj = new THREE.Matrix4();
  private readonly _invViewProj = new THREE.Matrix4();
  private readonly _camPos = new THREE.Vector3();
  private readonly _savedClearColor = new THREE.Color();

  constructor(scene: THREE.Scene, camera: THREE.Camera, opts: VolumetricFogPassOptions = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = true;
    this.enabled = opts.enabled ?? true;

    this.color = new THREE.Color(opts.color ?? '#8da2b8');
    this.scatterColor = new THREE.Color(opts.scatterColor ?? '#ffd8a8');
    this.lightDirection = new THREE.Vector3(0.45, 0.55, 0.7).normalize();
    if (opts.lightDirection) {
      if ((opts.lightDirection as THREE.Vector3).isVector3) {
        this.lightDirection.copy(opts.lightDirection as THREE.Vector3).normalize();
      } else {
        const arr = opts.lightDirection as [number, number, number];
        this.lightDirection.set(arr[0], arr[1], arr[2]).normalize();
      }
    }

    this.density = THREE.MathUtils.clamp(opts.density ?? 0.014, 0, 0.25);
    this.startDistance = Math.max(0, opts.startDistance ?? 4.0);
    this.maxOpacity = THREE.MathUtils.clamp(opts.maxOpacity ?? 0.85, 0, 1);
    this.baseY = opts.baseY ?? 0.0;
    this.heightFalloff = THREE.MathUtils.clamp(opts.heightFalloff ?? 0.12, 0, 4.0);
    this.scatterStrength = THREE.MathUtils.clamp(opts.scatterStrength ?? 0.55, 0, 2.0);
    this.anisotropy = THREE.MathUtils.clamp(opts.anisotropy ?? 0.68, -0.5, 0.92);
    this.noiseStrength = THREE.MathUtils.clamp(opts.noiseStrength ?? 0.25, 0, 1);
    this.noiseScale = THREE.MathUtils.clamp(opts.noiseScale ?? 0.08, 0.005, 2.0);
    this.windSpeed = THREE.MathUtils.clamp(opts.windSpeed ?? 0.15, 0, 5.0);

    this.material = new THREE.ShaderMaterial({
      name: VolumetricFogShader.name,
      uniforms: THREE.UniformsUtils.clone(VolumetricFogShader.uniforms),
      vertexShader: VolumetricFogShader.vertexShader,
      fragmentShader: VolumetricFogShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this._fsQuad = new FullScreenQuad(this.material);
    this._depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      blending: THREE.NoBlending,
    });
  }

  setOptions(opts: Partial<VolumetricFogPassOptions>): void {
    if (opts.enabled !== undefined) this.enabled = opts.enabled;
    if (opts.color !== undefined) this.color.set(opts.color);
    if (opts.scatterColor !== undefined) this.scatterColor.set(opts.scatterColor);
    if (opts.lightDirection !== undefined) {
      if ((opts.lightDirection as THREE.Vector3).isVector3) {
        this.lightDirection.copy(opts.lightDirection as THREE.Vector3).normalize();
      } else {
        const arr = opts.lightDirection as [number, number, number];
        this.lightDirection.set(arr[0], arr[1], arr[2]).normalize();
      }
    }
    if (opts.density !== undefined) {
      this.density = THREE.MathUtils.clamp(opts.density, 0, 0.25);
    }
    if (opts.startDistance !== undefined) {
      this.startDistance = Math.max(0, opts.startDistance);
    }
    if (opts.maxOpacity !== undefined) {
      this.maxOpacity = THREE.MathUtils.clamp(opts.maxOpacity, 0, 1);
    }
    if (opts.baseY !== undefined) {
      this.baseY = opts.baseY;
    }
    if (opts.heightFalloff !== undefined) {
      this.heightFalloff = THREE.MathUtils.clamp(opts.heightFalloff, 0, 4.0);
    }
    if (opts.scatterStrength !== undefined) {
      this.scatterStrength = THREE.MathUtils.clamp(opts.scatterStrength, 0, 2.0);
    }
    if (opts.anisotropy !== undefined) {
      this.anisotropy = THREE.MathUtils.clamp(opts.anisotropy, -0.5, 0.92);
    }
    if (opts.noiseStrength !== undefined) {
      this.noiseStrength = THREE.MathUtils.clamp(opts.noiseStrength, 0, 1);
    }
    if (opts.noiseScale !== undefined) {
      this.noiseScale = THREE.MathUtils.clamp(opts.noiseScale, 0.005, 2.0);
    }
    if (opts.windSpeed !== undefined) {
      this.windSpeed = THREE.MathUtils.clamp(opts.windSpeed, 0, 5.0);
    }
  }

  setTime(timeSec: number): void {
    this.material.uniforms.uTime.value = Number.isFinite(timeSec) ? timeSec : 0;
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this._width = w;
    this._height = h;
    if (this._depthTarget) {
      this._depthTarget.setSize(w, h);
    }
  }

  private ensureDepthTarget(width: number, height: number): THREE.WebGLRenderTarget {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (!this._depthTarget) {
      this._depthTarget = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        type: THREE.UnsignedByteType,
      });
      this._depthTarget.texture.name = 'StageblockVolumetricFog.depth';
      this._depthTarget.texture.generateMipmaps = false;
    } else if (this._depthTarget.width !== w || this._depthTarget.height !== h) {
      this._depthTarget.setSize(w, h);
    }
    this._width = w;
    this._height = h;
    return this._depthTarget;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    _deltaTime: number,
    _maskActive: boolean,
  ): void {
    const perspCam = this.camera as THREE.PerspectiveCamera;
    if (!perspCam || !perspCam.isPerspectiveCamera || this.density <= 0.00001) {
      this.material.uniforms.tDiffuse.value = readBuffer.texture;
      this.material.uniforms.uBypass.value = 1.0;
      this._fsQuad.material = this.material;
      if (this.renderToScreen) {
        renderer.setRenderTarget(null);
        this._fsQuad.render(renderer);
      } else {
        renderer.setRenderTarget(writeBuffer);
        if (this.clear) renderer.clear();
        this._fsQuad.render(renderer);
      }
      return;
    }

    perspCam.updateMatrixWorld();
    perspCam.getWorldPosition(this._camPos);
    this._viewProj.multiplyMatrices(perspCam.projectionMatrix, perspCam.matrixWorldInverse);
    this._invViewProj.copy(this._viewProj).invert();

    const depthTarget = this.ensureDepthTarget(
      readBuffer?.width || this._width,
      readBuffer?.height || this._height,
    );

    const hiddenForDepth: THREE.Object3D[] = [];
    this.scene.traverse((obj) => {
      if (!obj.visible) return;
      const meta = obj.userData?.stageblock as
        | { role?: string; excludeFromGtao?: boolean }
        | undefined;
      if (meta?.excludeFromGtao === true || meta?.role === 'atmosphere') {
        hiddenForDepth.push(obj);
        obj.visible = false;
        return;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        const isTransparentNoDepth = Array.isArray(mat)
          ? mat.length > 0 && mat.every((m) => Boolean(m && m.transparent && m.depthWrite === false))
          : Boolean(mat && mat.transparent && mat.depthWrite === false);
        if (isTransparentNoDepth) {
          hiddenForDepth.push(obj);
          obj.visible = false;
        }
      }
    });

    const prevOverrideMaterial = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    const prevFog = this.scene.fog;
    const prevRenderTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    const prevAutoClear = renderer.autoClear;
    const shadowMap = renderer.shadowMap;
    const prevShadowAutoUpdate = shadowMap?.autoUpdate;
    renderer.getClearColor(this._savedClearColor);

    try {
      this.scene.background = null;
      this.scene.fog = null;
      this.scene.overrideMaterial = this._depthMaterial;
      if (shadowMap) shadowMap.autoUpdate = false;

      renderer.setRenderTarget(depthTarget);
      renderer.autoClear = true;
      renderer.setClearColor(0xffffff, 1.0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.camera);
    } finally {
      if (shadowMap && prevShadowAutoUpdate !== undefined) {
        shadowMap.autoUpdate = prevShadowAutoUpdate;
      }
      this.scene.overrideMaterial = prevOverrideMaterial;
      this.scene.background = prevBackground;
      this.scene.fog = prevFog;
      renderer.setClearColor(this._savedClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevRenderTarget);
      for (let i = 0; i < hiddenForDepth.length; i++) {
        hiddenForDepth[i].visible = true;
      }
    }

    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = depthTarget.texture;
    (u.uInvViewProj.value as THREE.Matrix4).copy(this._invViewProj);
    (u.uCameraPos.value as THREE.Vector3).copy(this._camPos);
    u.uFar.value = perspCam.far;
    (u.uFogColor.value as THREE.Color).copy(this.color);
    (u.uScatterColor.value as THREE.Color).copy(this.scatterColor);
    (u.uLightDir.value as THREE.Vector3).copy(this.lightDirection);
    u.uDensity.value = this.density;
    u.uStartDist.value = this.startDistance;
    u.uMaxOpacity.value = this.maxOpacity;
    u.uBaseY.value = this.baseY;
    u.uHeightFalloff.value = this.heightFalloff;
    u.uScatterStrength.value = this.scatterStrength;
    u.uAnisotropy.value = this.anisotropy;
    u.uNoiseStrength.value = this.noiseStrength;
    u.uNoiseScale.value = this.noiseScale;
    u.uWindSpeed.value = this.windSpeed;
    u.uBypass.value = 0.0;

    this._fsQuad.material = this.material;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this._fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
      this._fsQuad.render(renderer);
    }
  }

  override dispose(): void {
    if (this._depthTarget) {
      this._depthTarget.dispose();
      this._depthTarget = null;
    }
    this._depthMaterial.dispose();
    this.material.dispose();
    this._fsQuad.dispose();
  }
}

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function applyLutPresetColor(
  preset: LutPreset,
  rIn: number,
  gIn: number,
  bIn: number,
): [number, number, number] {
  if (preset === 'neutral') {
    return [rIn, gIn, bIn];
  }

  let r = rIn;
  let g = gIn;
  let b = bIn;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  switch (preset) {
    case 'kodak-warm': {
      // Filmic warm golden highlights, lifted warm shadows, soft cyan control
      const sCurve = (v: number) => {
        const s = v * v * (3 - 2 * v);
        return v * 0.68 + s * 0.32;
      };
      r = sCurve(r) * 1.03 + 0.015;
      g = sCurve(g) * 1.0 + 0.01;
      b = sCurve(b) * 0.92 + 0.008 * (1 - luma);
      const satLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = satLuma + (r - satLuma) * 1.08;
      g = satLuma + (g - satLuma) * 1.06;
      b = satLuma + (b - satLuma) * 1.02;
      break;
    }
    case 'cinema-teal-orange': {
      // Cool teal shadow push + warm amber-orange highlight split + punchy midtone curve
      const shadowW = (1 - luma) * (1 - luma);
      const highW = luma * (1 - 0.2 * luma);
      const s = (v: number) => v * 0.55 + (v * v * (3 - 2 * v)) * 0.45;
      r = s(r) - 0.045 * shadowW + 0.075 * highW;
      g = s(g) + 0.025 * shadowW + 0.022 * highW;
      b = s(b) + 0.072 * shadowW - 0.068 * highW;
      const satLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = satLuma + (r - satLuma) * 1.14;
      g = satLuma + (g - satLuma) * 1.1;
      b = satLuma + (b - satLuma) * 1.12;
      break;
    }
    case 'fuji-vivid': {
      // Crisp contrast, lush emerald greens, clean azure skies
      const contrast = (v: number) => {
        const c = (v - 0.5) * 1.14 + 0.5;
        return clamp01(c);
      };
      r = contrast(r) * 0.99;
      g = contrast(g) * 1.03;
      b = contrast(b) * 1.04;
      const satLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = satLuma + (r - satLuma) * 1.22;
      g = satLuma + (g - satLuma) * 1.24;
      b = satLuma + (b - satLuma) * 1.2;
      break;
    }
    case 'noir-matte': {
      // Desaturated silver-slate mood with lifted matte blacks and rolled-off highlights
      const contrast = (v: number) => clamp01((v - 0.5) * 1.26 + 0.5);
      const cr = contrast(r);
      const cg = contrast(g);
      const cb = contrast(b);
      const cLuma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
      const desat = 0.22;
      r = (cLuma + (cr - cLuma) * desat) * 0.92 + 0.036 + 0.012 * cLuma;
      g = (cLuma + (cg - cLuma) * desat) * 0.92 + 0.038;
      b = (cLuma + (cb - cLuma) * desat) * 0.93 + 0.044 - 0.008 * cLuma;
      break;
    }
    case 'pastel-pixar': {
      // Creamy lifted shadows, soft highlight rolloff, luminous pastel saturation
      const lift = (v: number) => v * 0.86 + 0.055 + 0.08 * Math.sqrt(clamp01(v));
      r = lift(r) + 0.018 * luma;
      g = lift(g) + 0.008 * luma;
      b = lift(b) + 0.022 * (1 - luma);
      const satLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = satLuma + (r - satLuma) * 1.14;
      g = satLuma + (g - satLuma) * 1.14;
      b = satLuma + (b - satLuma) * 1.14;
      break;
    }
  }

  return [clamp01(r), clamp01(g), clamp01(b)];
}

export function createProceduralLutTexture(preset: LutPreset, size = 17): THREE.Data3DTexture {
  const s = THREE.MathUtils.clamp(Math.round(size), 2, 64);
  const data = new Uint8Array(s * s * s * 4);
  const inv = 1 / (s - 1);

  let ptr = 0;
  for (let z = 0; z < s; z++) {
    const b = z * inv;
    for (let y = 0; y < s; y++) {
      const g = y * inv;
      for (let x = 0; x < s; x++) {
        const r = x * inv;
        const [outR, outG, outB] = applyLutPresetColor(preset, r, g, b);
        data[ptr++] = Math.round(outR * 255);
        data[ptr++] = Math.round(outG * 255);
        data[ptr++] = Math.round(outB * 255);
        data[ptr++] = 255;
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, s, s, s);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.name = `stageblock_lut_${preset}`;
  tex.needsUpdate = true;
  return tex;
}

export async function loadCubeLut(url: string): Promise<THREE.Data3DTexture> {
  const loader = new LUTCubeLoader();
  const res = await loader.loadAsync(url);
  res.texture3D.colorSpace = THREE.NoColorSpace;
  return res.texture3D;
}

function createIdentityFallbackLut(): THREE.Data3DTexture {
  const data = new Uint8Array([
    0, 0, 0, 255,
    255, 0, 0, 255,
    0, 255, 0, 255,
    255, 255, 0, 255,
    0, 0, 255, 255,
    255, 0, 255, 255,
    0, 255, 255, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.Data3DTexture(data, 2, 2, 2);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

const StageblockLutShader = {
  name: 'StageblockLutShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tLut: { value: null as THREE.Data3DTexture | null },
    uLutSize: { value: 0 },
    uIntensity: { value: 0.75 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler3D tLut;
    uniform float uLutSize;
    uniform float uIntensity;
    varying vec2 vUv;

    void main() {
      vec4 val = texture2D(tDiffuse, vUv);
      if (uLutSize < 1.5 || uIntensity <= 0.0001) {
        gl_FragColor = val;
        return;
      }
      vec3 clamped = clamp(val.rgb, 0.0, 1.0);
      float pixelWidth = 1.0 / uLutSize;
      float halfPixelWidth = 0.5 / uLutSize;
      vec3 uvw = vec3(halfPixelWidth) + clamped * (1.0 - pixelWidth);
      vec3 graded = texture(tLut, uvw).rgb;
      gl_FragColor = vec4(mix(val.rgb, graded, uIntensity), val.a);
    }
  `,
};

function createBlackFallbackTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const FastBloomPrefilterShader = {
  name: 'StageblockFastBloomPrefilterShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
    uThreshold: { value: 1.1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexelSize;
    uniform float uThreshold;
    varying vec2 vUv;

    float sbClean(float x) {
      bool bad = !(x >= 0.0 || x < 0.0) || !(x > -65000.0 && x < 65000.0);
      return bad ? 0.0 : clamp(x, 0.0, 24.0);
    }

    vec3 sbSampleClean(vec2 uv) {
      vec3 c = texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
      return vec3(sbClean(c.r), sbClean(c.g), sbClean(c.b));
    }

    float sbKarisWeight(vec3 c) {
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      return 1.0 / (1.0 + l);
    }

    void main() {
      vec2 d = uTexelSize * 0.5;
      vec3 c0 = sbSampleClean(vUv + vec2(-d.x, -d.y));
      vec3 c1 = sbSampleClean(vUv + vec2( d.x, -d.y));
      vec3 c2 = sbSampleClean(vUv + vec2(-d.x,  d.y));
      vec3 c3 = sbSampleClean(vUv + vec2( d.x,  d.y));
      float w0 = sbKarisWeight(c0);
      float w1 = sbKarisWeight(c1);
      float w2 = sbKarisWeight(c2);
      float w3 = sbKarisWeight(c3);
      vec3 col = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 0.0001);

      float br = max(col.r, max(col.g, col.b));
      float knee = max(uThreshold * 0.5, 0.001);
      float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
      soft = (soft * soft) / (4.0 * knee + 0.0001);
      float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
      gl_FragColor = vec4(col * max(contrib, 0.0), 1.0);
    }
  `,
};

const FastBloomDownsampleShader = {
  name: 'StageblockFastBloomDownsampleShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 320, 1 / 180) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexelSize;
    varying vec2 vUv;

    void main() {
      vec2 d = uTexelSize;
      vec3 sum = texture2D(tDiffuse, vUv).rgb * 4.0;
      sum += texture2D(tDiffuse, clamp(vUv + vec2(-d.x, -d.y), vec2(0.001), vec2(0.999))).rgb;
      sum += texture2D(tDiffuse, clamp(vUv + vec2( d.x, -d.y), vec2(0.001), vec2(0.999))).rgb;
      sum += texture2D(tDiffuse, clamp(vUv + vec2(-d.x,  d.y), vec2(0.001), vec2(0.999))).rgb;
      sum += texture2D(tDiffuse, clamp(vUv + vec2( d.x,  d.y), vec2(0.001), vec2(0.999))).rgb;
      gl_FragColor = vec4(sum * 0.125, 1.0);
    }
  `,
};

const FastBloomUpsampleShader = {
  name: 'StageblockFastBloomUpsampleShader',
  uniforms: {
    tLow: { value: null as THREE.Texture | null },
    tHigh: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 320, 1 / 180) },
    uFilterRadius: { value: 1.25 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tLow;
    uniform sampler2D tHigh;
    uniform vec2 uTexelSize;
    uniform float uFilterRadius;
    varying vec2 vUv;

    void main() {
      vec2 d = uTexelSize * uFilterRadius;
      vec3 low = texture2D(tLow, vUv).rgb * 4.0;
      low += (
        texture2D(tLow, clamp(vUv + vec2(-d.x, 0.0), vec2(0.001), vec2(0.999))).rgb +
        texture2D(tLow, clamp(vUv + vec2( d.x, 0.0), vec2(0.001), vec2(0.999))).rgb +
        texture2D(tLow, clamp(vUv + vec2(0.0, -d.y), vec2(0.001), vec2(0.999))).rgb +
        texture2D(tLow, clamp(vUv + vec2(0.0,  d.y), vec2(0.001), vec2(0.999))).rgb
      ) * 2.0;
      low += (
        texture2D(tLow, clamp(vUv + vec2(-d.x, -d.y), vec2(0.001), vec2(0.999))).rgb +
        texture2D(tLow, clamp(vUv + vec2( d.x, -d.y), vec2(0.001), vec2(0.999))).rgb +
        texture2D(tLow, clamp(vUv + vec2(-d.x,  d.y), vec2(0.001), vec2(0.999))).rgb +
        texture2D(tLow, clamp(vUv + vec2( d.x,  d.y), vec2(0.001), vec2(0.999))).rgb
      );
      low *= (1.0 / 16.0);
      vec3 high = texture2D(tHigh, vUv).rgb;
      gl_FragColor = vec4(high * 0.65 + low * 0.75, 1.0);
    }
  `,
};

export interface FastBloomOptions {
  scale?: number;
  threshold?: number;
  strength?: number;
  radius?: number;
}

/**
 * Lean 5-pass Dual-Kawase / Karis-average HDR Bloom (replaces 13-pass `UnrealBloomPass`).
 * Writes to an internal half-res texture (`pass.texture`) with `needsSwap = false` so
 * `CinemaGradePass` blends bloom directly before AgX tone mapping with zero extra copy passes.
 */
export class FastBloomPass extends Pass {
  threshold: number;
  strength: number;
  radius: number;
  private readonly _scale: number;
  private _rt0: THREE.WebGLRenderTarget;
  private _rt1: THREE.WebGLRenderTarget;
  private _rt2: THREE.WebGLRenderTarget;
  private _rtUp1: THREE.WebGLRenderTarget;
  private _rtUp0: THREE.WebGLRenderTarget;
  private readonly _prefilterMat: THREE.ShaderMaterial;
  private readonly _downMat: THREE.ShaderMaterial;
  private readonly _upMat: THREE.ShaderMaterial;
  private readonly _fsQuad: FullScreenQuad;

  constructor(width: number, height: number, opts: FastBloomOptions = {}) {
    super();
    this.needsSwap = false;
    this._scale = THREE.MathUtils.clamp(opts.scale ?? 0.5, 0.25, 1.0);
    this.threshold = Math.max(0, opts.threshold ?? 1.15);
    this.strength = Math.max(0, opts.strength ?? 0.22);
    this.radius = THREE.MathUtils.clamp(opts.radius ?? 0.45, 0.05, 1.5);

    const w0 = Math.max(2, Math.round(width * this._scale));
    const h0 = Math.max(2, Math.round(height * this._scale));
    const w1 = Math.max(2, Math.round(w0 * 0.5));
    const h1 = Math.max(2, Math.round(h0 * 0.5));
    const w2 = Math.max(2, Math.round(w1 * 0.5));
    const h2 = Math.max(2, Math.round(h1 * 0.5));

    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this._rt0 = new THREE.WebGLRenderTarget(w0, h0, rtOpts);
    this._rt1 = new THREE.WebGLRenderTarget(w1, h1, rtOpts);
    this._rt2 = new THREE.WebGLRenderTarget(w2, h2, rtOpts);
    this._rtUp1 = new THREE.WebGLRenderTarget(w1, h1, rtOpts);
    this._rtUp0 = new THREE.WebGLRenderTarget(w0, h0, rtOpts);
    this._rt0.texture.name = 'StageblockFastBloom.mip0';
    this._rt1.texture.name = 'StageblockFastBloom.mip1';
    this._rt2.texture.name = 'StageblockFastBloom.mip2';
    this._rtUp1.texture.name = 'StageblockFastBloom.up1';
    this._rtUp0.texture.name = 'StageblockFastBloom.up0';

    const commonMatOpts = {
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    };
    this._prefilterMat = new THREE.ShaderMaterial({
      name: FastBloomPrefilterShader.name,
      uniforms: THREE.UniformsUtils.clone(FastBloomPrefilterShader.uniforms),
      vertexShader: FastBloomPrefilterShader.vertexShader,
      fragmentShader: FastBloomPrefilterShader.fragmentShader,
      ...commonMatOpts,
    });
    this._downMat = new THREE.ShaderMaterial({
      name: FastBloomDownsampleShader.name,
      uniforms: THREE.UniformsUtils.clone(FastBloomDownsampleShader.uniforms),
      vertexShader: FastBloomDownsampleShader.vertexShader,
      fragmentShader: FastBloomDownsampleShader.fragmentShader,
      ...commonMatOpts,
    });
    this._upMat = new THREE.ShaderMaterial({
      name: FastBloomUpsampleShader.name,
      uniforms: THREE.UniformsUtils.clone(FastBloomUpsampleShader.uniforms),
      vertexShader: FastBloomUpsampleShader.vertexShader,
      fragmentShader: FastBloomUpsampleShader.fragmentShader,
      ...commonMatOpts,
    });
    this._fsQuad = new FullScreenQuad(this._prefilterMat);
  }

  get texture(): THREE.Texture {
    return this._rtUp0.texture;
  }

  override setSize(width: number, height: number): void {
    const w0 = Math.max(2, Math.round(width * this._scale));
    const h0 = Math.max(2, Math.round(height * this._scale));
    const w1 = Math.max(2, Math.round(w0 * 0.5));
    const h1 = Math.max(2, Math.round(h0 * 0.5));
    const w2 = Math.max(2, Math.round(w1 * 0.5));
    const h2 = Math.max(2, Math.round(h1 * 0.5));
    this._rt0.setSize(w0, h0);
    this._rt1.setSize(w1, h1);
    this._rt2.setSize(w2, h2);
    this._rtUp1.setSize(w1, h1);
    this._rtUp0.setSize(w0, h0);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    if (!readBuffer || !readBuffer.texture || this.strength <= 0.0001) return;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    const srcW = Math.max(1, readBuffer.width || this._rt0.width * 2);
    const srcH = Math.max(1, readBuffer.height || this._rt0.height * 2);
    const filterRadius = 0.85 + this.radius * 1.15;

    try {
      // 1. NaN-safe Karis-average prefilter + threshold -> rt0 (0.5x)
      this._prefilterMat.uniforms.tDiffuse.value = readBuffer.texture;
      (this._prefilterMat.uniforms.uTexelSize.value as THREE.Vector2).set(1 / srcW, 1 / srcH);
      this._prefilterMat.uniforms.uThreshold.value = this.threshold;
      this._fsQuad.material = this._prefilterMat;
      renderer.setRenderTarget(this._rt0);
      this._fsQuad.render(renderer);

      // 2. Dual-Kawase downsample -> rt1 (0.25x)
      this._downMat.uniforms.tDiffuse.value = this._rt0.texture;
      (this._downMat.uniforms.uTexelSize.value as THREE.Vector2).set(
        1 / this._rt0.width,
        1 / this._rt0.height,
      );
      this._fsQuad.material = this._downMat;
      renderer.setRenderTarget(this._rt1);
      this._fsQuad.render(renderer);

      // 3. Dual-Kawase downsample -> rt2 (0.125x)
      this._downMat.uniforms.tDiffuse.value = this._rt1.texture;
      (this._downMat.uniforms.uTexelSize.value as THREE.Vector2).set(
        1 / this._rt1.width,
        1 / this._rt1.height,
      );
      renderer.setRenderTarget(this._rt2);
      this._fsQuad.render(renderer);

      // 4. 9-tap tent upsample rt2 + rt1 -> rtUp1 (0.25x)
      this._upMat.uniforms.tLow.value = this._rt2.texture;
      this._upMat.uniforms.tHigh.value = this._rt1.texture;
      (this._upMat.uniforms.uTexelSize.value as THREE.Vector2).set(
        1 / this._rt2.width,
        1 / this._rt2.height,
      );
      this._upMat.uniforms.uFilterRadius.value = filterRadius;
      this._fsQuad.material = this._upMat;
      renderer.setRenderTarget(this._rtUp1);
      this._fsQuad.render(renderer);

      // 5. 9-tap tent upsample rtUp1 + rt0 -> rtUp0 (0.5x final bloom)
      this._upMat.uniforms.tLow.value = this._rtUp1.texture;
      this._upMat.uniforms.tHigh.value = this._rt0.texture;
      (this._upMat.uniforms.uTexelSize.value as THREE.Vector2).set(
        1 / this._rtUp1.width,
        1 / this._rtUp1.height,
      );
      this._upMat.uniforms.uFilterRadius.value = filterRadius;
      renderer.setRenderTarget(this._rtUp0);
      this._fsQuad.render(renderer);
    } finally {
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  }

  override dispose(): void {
    this._rt0.dispose();
    this._rt1.dispose();
    this._rt2.dispose();
    this._rtUp1.dispose();
    this._rtUp0.dispose();
    this._prefilterMat.dispose();
    this._downMat.dispose();
    this._upMat.dispose();
    this._fsQuad.dispose();
  }
}

const CinemaGradeShader = {
  name: 'StageblockCinemaGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tBloom: { value: null as THREE.Texture | null },
    uBloomStrength: { value: 0.0 },
    tLut: { value: null as THREE.Data3DTexture | null },
    uLutSize: { value: 0 },
    uLutIntensity: { value: 0.0 },
    uExposure: { value: 1.0 },
    uToneMappingMode: { value: 1 }, // 0=None, 1=AgX, 2=ACESFilmic, 3=Reinhard
    uTime: { value: 0 },
    uGrain: { value: 0.0 },
    uVignette: { value: 0.0 },
    uChroma: { value: 0.0 },
    uSaturation: { value: 1.0 },
    uVibrance: { value: 0.0 },
    uContrast: { value: 1.0 },
    uWarmth: { value: 0.0 },
    uHalation: { value: 0.0 },
    uSplitToneStrength: { value: 0.0 },
    uShadowTint: { value: new THREE.Color('#8fb0dc') },
    uHighlightTint: { value: new THREE.Color('#ffebd4') },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uSharpen: { value: 0.0 },
    uAnamorphic: { value: 0.0 },
    uAnamorphicTint: { value: new THREE.Color('#88c0ff') },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tBloom;
    uniform float uBloomStrength;
    uniform sampler3D tLut;
    uniform float uLutSize;
    uniform float uLutIntensity;
    uniform float uExposure;
    uniform int uToneMappingMode;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uChroma;
    uniform float uSaturation;
    uniform float uVibrance;
    uniform float uContrast;
    uniform float uWarmth;
    uniform float uHalation;
    uniform float uSplitToneStrength;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform vec2 uTexelSize;
    uniform float uSharpen;
    uniform float uAnamorphic;
    uniform vec3 uAnamorphicTint;
    varying vec2 vUv;

    float sbSanitize(float x) {
      bool bad = !(x >= 0.0 || x < 0.0) || !(x > -65000.0 && x < 65000.0);
      return bad ? 0.0 : clamp(x, 0.0, 24.0);
    }

    vec3 sbSanitize3(vec3 c) {
      return vec3(sbSanitize(c.r), sbSanitize(c.g), sbSanitize(c.b));
    }

    // Troy Sobotka / Blender AgX default contrast approximation (matches Three.js AgXToneMapping)
    vec3 sbAgxDefaultContrastApprox(vec3 x) {
      vec3 x2 = x * x;
      vec3 x4 = x2 * x2;
      return + 15.5     * x4 * x2
             - 40.14    * x4 * x
             + 31.96    * x4
             - 6.868    * x2 * x
             + 0.4298   * x2
             + 0.1191   * x
             - 0.00232;
    }

    vec3 sbToneMapAgX(vec3 color) {
      const mat3 agxMat = mat3(
        0.842479062253094,  0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772,  0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104
      );
      const mat3 agxMatInv = mat3(
         1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433,  1.15107367264116
      );
      const float minEv = -12.47393;
      const float maxEv = 4.026069;
      vec3 val = agxMat * max(color, vec3(0.0));
      val = clamp(log2(max(val, vec3(1e-10))), minEv, maxEv);
      val = (val - minEv) / (maxEv - minEv);
      val = sbAgxDefaultContrastApprox(val);
      val = agxMatInv * val;
      return clamp(val, 0.0, 1.0);
    }

    vec3 sbToneMapACES(vec3 color) {
      const mat3 acesIn = mat3(
        0.59719, 0.07600, 0.02840,
        0.35458, 0.90834, 0.13383,
        0.04823, 0.01566, 0.83777
      );
      const mat3 acesOut = mat3(
         1.60475, -0.10208, -0.00327,
        -0.53108,  1.10813, -0.07276,
        -0.07367, -0.00605,  1.07602
      );
      vec3 v = acesIn * max(color, vec3(0.0));
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return clamp(acesOut * (a / b), 0.0, 1.0);
    }

    vec3 sbLinearToSRGB(vec3 lin) {
      vec3 c = clamp(lin, 0.0, 1.0);
      vec3 lo = c * 12.92;
      vec3 hi = pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    float sbOpticalHash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // 1. Linear HDR sample + optional peripheral-only optical chromatic aberration (zero center blur)
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 hdr = sbSanitize3(base.rgb);
      float edgeMask = smoothstep(0.08, 0.45, r2);
      if (uChroma > 0.00001 && edgeMask > 0.001) {
        vec2 caShift = centered * (uChroma * edgeMask * 2.2);
        hdr.r = sbSanitize(texture2D(tDiffuse, clamp(vUv + caShift, vec2(0.001), vec2(0.999))).r);
        hdr.b = sbSanitize(texture2D(tDiffuse, clamp(vUv - caShift, vec2(0.001), vec2(0.999))).b);
      }

      // 1a. Opt-in Contrast-Adaptive Sharpening (CAS-style local-contrast-clamped unsharp mask, zero extra pass)
      if (uSharpen > 0.0001) {
        vec3 nL = sbSanitize3(texture2D(tDiffuse, clamp(vUv + vec2(-uTexelSize.x, 0.0), vec2(0.001), vec2(0.999))).rgb);
        vec3 nR = sbSanitize3(texture2D(tDiffuse, clamp(vUv + vec2( uTexelSize.x, 0.0), vec2(0.001), vec2(0.999))).rgb);
        vec3 nU = sbSanitize3(texture2D(tDiffuse, clamp(vUv + vec2(0.0,  uTexelSize.y), vec2(0.001), vec2(0.999))).rgb);
        vec3 nD = sbSanitize3(texture2D(tDiffuse, clamp(vUv + vec2(0.0, -uTexelSize.y), vec2(0.001), vec2(0.999))).rgb);
        vec3 minN = min(hdr, min(min(nL, nR), min(nU, nD)));
        vec3 maxN = max(hdr, max(max(nL, nR), max(nU, nD)));
        vec3 avgN = (nL + nR + nU + nD) * 0.25;
        vec3 localRange = maxN - minN;
        vec3 adapt = clamp(1.0 - localRange * 0.85, 0.15, 1.0);
        hdr = max(hdr + (hdr - avgN) * (uSharpen * 0.75) * adapt, vec3(0.0));
      }

      // 1b. Fused linear-HDR bloom + warm cinema-film halation + opt-in horizontal anamorphic streak
      if (uBloomStrength > 0.0001) {
        vec3 bloomRgb = sbSanitize3(texture2D(tBloom, vUv).rgb);
        vec3 halationTint = vec3(1.0 + uHalation * 0.42, 1.0 + uHalation * 0.12, max(0.75, 1.0 - uHalation * 0.14));
        hdr += bloomRgb * halationTint * uBloomStrength;

        if (uAnamorphic > 0.0001) {
          vec3 streak = vec3(0.0);
          streak += sbSanitize3(texture2D(tBloom, clamp(vUv + vec2( 0.025, 0.0), vec2(0.001), vec2(0.999))).rgb) * 0.34;
          streak += sbSanitize3(texture2D(tBloom, clamp(vUv + vec2(-0.025, 0.0), vec2(0.001), vec2(0.999))).rgb) * 0.34;
          streak += sbSanitize3(texture2D(tBloom, clamp(vUv + vec2( 0.065, 0.0), vec2(0.001), vec2(0.999))).rgb) * 0.16;
          streak += sbSanitize3(texture2D(tBloom, clamp(vUv + vec2(-0.065, 0.0), vec2(0.001), vec2(0.999))).rgb) * 0.16;
          hdr += streak * uAnamorphicTint * (uAnamorphic * uBloomStrength * 1.15);
        }
      }

      // 2. Exposure + filmic tone mapping + sRGB encode (AgX output is already sRGB-encoded)
      hdr *= max(uExposure, 0.0001);
      vec3 col;
      if (uToneMappingMode == 1) {
        col = sbToneMapAgX(hdr);
      } else if (uToneMappingMode == 2) {
        col = sbLinearToSRGB(sbToneMapACES(hdr));
      } else if (uToneMappingMode == 3) {
        col = sbLinearToSRGB(hdr / (vec3(1.0) + hdr));
      } else {
        col = sbLinearToSRGB(hdr);
      }

      // 3. Optional 3D LUT grading in post-tonemapped sRGB space
      if (uLutSize > 1.5 && uLutIntensity > 0.0001) {
        vec3 clamped = clamp(col, 0.0, 1.0);
        float pixelWidth = 1.0 / uLutSize;
        float halfPixelWidth = 0.5 / uLutSize;
        vec3 uvw = vec3(halfPixelWidth) + clamped * (1.0 - pixelWidth);
        vec3 graded = texture(tLut, uvw).rgb;
        col = mix(col, graded, uLutIntensity);
      }

      // 4. Optional cinema optical grade (filmic split-toning, warmth, contrast, selective vibrance, saturation)
      if (uSplitToneStrength > 0.0001) {
        float stLuma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
        float shadowW = (1.0 - smoothstep(0.05, 0.52, stLuma)) * uSplitToneStrength * 0.22;
        float highW = smoothstep(0.45, 0.94, stLuma) * uSplitToneStrength * 0.18;
        col = mix(col, col * mix(vec3(1.0), uShadowTint * 1.15, 0.85), shadowW);
        col = mix(col, col * mix(vec3(1.0), uHighlightTint * 1.06, 0.85), highW);
      }
      if (abs(uWarmth) > 0.0001) {
        col *= vec3(1.0 + uWarmth, 1.0 + uWarmth * 0.15, 1.0 - uWarmth);
      }
      if (abs(uContrast - 1.0) > 0.0001) {
        col = (col - 0.5) * uContrast + 0.5;
      }
      if (abs(uVibrance) > 0.0001) {
        vec3 clampedV = clamp(col, 0.0, 1.0);
        float maxC = max(clampedV.r, max(clampedV.g, clampedV.b));
        float minC = min(clampedV.r, min(clampedV.g, clampedV.b));
        float curSat = maxC - minC;
        float vibLuma = dot(clampedV, vec3(0.2126, 0.7152, 0.0722));
        float vibBoost = 1.0 + uVibrance * (1.0 - curSat);
        col = mix(vec3(vibLuma), col, vibBoost);
      }
      if (abs(uSaturation - 1.0) > 0.0001) {
        float gradeLuma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(gradeLuma), col, uSaturation);
      }
      col = clamp(col, 0.0, 1.0);

      // 5. Natural cos^4-inspired lens vignette
      if (uVignette > 0.0001) {
        float vig = clamp(1.0 - r2 * (uVignette * 2.1), 0.35, 1.0);
        col *= vig;
      }

      // 6. Luma-weighted silver-halide grain
      if (uGrain > 0.0001) {
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float midtoneWeight = 4.0 * luma * (1.0 - luma);
        float n = sbOpticalHash(gl_FragCoord.xy + fract(uTime * 17.13) * 197.3) - 0.5;
        col += vec3(n * uGrain * (0.35 + 0.65 * midtoneWeight));
      }

      float safeA = !(base.a >= 0.0 || base.a < 0.0) ? 1.0 : clamp(base.a, 0.0, 1.0);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), safeA);
    }
  `,
};

export class CinemaGradePass extends ShaderPass {
  private _lutTexture: THREE.Data3DTexture | null = null;
  private _ownsLutTexture = false;
  private readonly _fallbackLut: THREE.Data3DTexture;
  private readonly _fallbackBloom: THREE.DataTexture;

  constructor(opts: { lut?: LutPassOptions; optical?: OpticalPassOptions; bloomTexture?: THREE.Texture | null; bloomStrength?: number } = {}) {
    super(CinemaGradeShader);
    this._fallbackLut = createIdentityFallbackLut();
    this._fallbackBloom = createBlackFallbackTexture();
    this.uniforms.tLut.value = this._fallbackLut;
    this.uniforms.tBloom.value = opts.bloomTexture ?? this._fallbackBloom;
    this.uniforms.uBloomStrength.value = opts.bloomTexture ? Math.max(0, opts.bloomStrength ?? 0) : 0;
    this.uniforms.uLutSize.value = 0;
    this.uniforms.uLutIntensity.value = 0.0;

    if (opts.lut && opts.lut.enabled !== false) {
      this.uniforms.uLutIntensity.value = THREE.MathUtils.clamp(opts.lut.intensity ?? 0.75, 0, 1);
      if (opts.lut.texture) {
        this.setLutTexture(opts.lut.texture, false);
      } else if (opts.lut.cubeText) {
        const parsed = new LUTCubeLoader().parse(opts.lut.cubeText);
        parsed.texture3D.colorSpace = THREE.NoColorSpace;
        this.setLutTexture(parsed.texture3D, true);
      } else if (opts.lut.preset) {
        this.setLutTexture(createProceduralLutTexture(opts.lut.preset), true);
      } else if (opts.lut.cubeUrl) {
        const reqVer = ++this._lutLoadVersion;
        void loadCubeLut(opts.lut.cubeUrl)
          .then((tex) => {
            if (this._disposed || reqVer !== this._lutLoadVersion) {
              tex.dispose();
              return;
            }
            this.setLutTexture(tex, true);
          })
          .catch(() => {
            // ignore failed async LUT load
          });
      }
    }

    if (opts.optical) {
      this.setOpticalOptions(opts.optical);
    }
  }

  private _lutLoadVersion = 0;
  private _disposed = false;

  setOpticalOptions(optCfg: OpticalPassOptions): void {
    if (optCfg.grain !== undefined) {
      this.uniforms.uGrain.value = THREE.MathUtils.clamp(optCfg.grain, 0, 0.25);
    }
    if (optCfg.vignette !== undefined) {
      this.uniforms.uVignette.value = THREE.MathUtils.clamp(optCfg.vignette, 0, 1.0);
    }
    if (optCfg.chroma !== undefined) {
      this.uniforms.uChroma.value = THREE.MathUtils.clamp(optCfg.chroma, 0, 0.02);
    }
    if (optCfg.saturation !== undefined) {
      this.uniforms.uSaturation.value = THREE.MathUtils.clamp(optCfg.saturation, 0, 2.5);
    }
    if (optCfg.vibrance !== undefined) {
      this.uniforms.uVibrance.value = THREE.MathUtils.clamp(optCfg.vibrance, -0.5, 1.0);
    }
    if (optCfg.contrast !== undefined) {
      this.uniforms.uContrast.value = THREE.MathUtils.clamp(optCfg.contrast, 0.25, 2.5);
    }
    if (optCfg.warmth !== undefined) {
      this.uniforms.uWarmth.value = THREE.MathUtils.clamp(optCfg.warmth, -0.25, 0.25);
    }
    if (optCfg.halation !== undefined) {
      this.uniforms.uHalation.value = THREE.MathUtils.clamp(optCfg.halation, 0, 1.0);
    }
    if (optCfg.splitToneStrength !== undefined) {
      this.uniforms.uSplitToneStrength.value = THREE.MathUtils.clamp(optCfg.splitToneStrength, 0, 1.0);
    }
    if (optCfg.shadowTint !== undefined) {
      (this.uniforms.uShadowTint.value as THREE.Color).set(optCfg.shadowTint);
    }
    if (optCfg.highlightTint !== undefined) {
      (this.uniforms.uHighlightTint.value as THREE.Color).set(optCfg.highlightTint);
    }
    if (optCfg.sharpen !== undefined) {
      this.uniforms.uSharpen.value = THREE.MathUtils.clamp(optCfg.sharpen, 0, 1.0);
    }
    if (optCfg.anamorphic !== undefined) {
      this.uniforms.uAnamorphic.value = THREE.MathUtils.clamp(optCfg.anamorphic, 0, 1.0);
    }
    if (optCfg.anamorphicTint !== undefined) {
      (this.uniforms.uAnamorphicTint.value as THREE.Color).set(optCfg.anamorphicTint);
    }
  }

  get lut(): THREE.Data3DTexture | null {
    return this._lutTexture;
  }

  get lutIntensity(): number {
    return this.uniforms.uLutIntensity.value as number;
  }

  set lutIntensity(v: number) {
    this.uniforms.uLutIntensity.value = THREE.MathUtils.clamp(v, 0, 1);
  }

  setLutTexture(tex: THREE.Data3DTexture | null, owned: boolean): void {
    this._lutLoadVersion++;
    if (this._lutTexture === tex) {
      if (tex) this._ownsLutTexture = owned;
      return;
    }
    if (this._lutTexture && this._ownsLutTexture) {
      this._lutTexture.dispose();
    }
    this._lutTexture = tex;
    this._ownsLutTexture = Boolean(tex && owned);
    if (tex) {
      this.uniforms.tLut.value = tex;
      this.uniforms.uLutSize.value = tex.image?.width ?? 17;
    } else {
      this.uniforms.tLut.value = this._fallbackLut;
      this.uniforms.uLutSize.value = 0;
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime?: number,
    maskActive?: boolean,
  ): void {
    if (readBuffer && readBuffer.width > 0 && readBuffer.height > 0) {
      (this.uniforms.uTexelSize.value as THREE.Vector2).set(
        1 / readBuffer.width,
        1 / readBuffer.height,
      );
    }
    this.uniforms.uExposure.value = renderer.toneMappingExposure ?? 1.0;
    const tm = renderer.toneMapping;
    if (tm === THREE.AgXToneMapping) {
      this.uniforms.uToneMappingMode.value = 1;
    } else if (tm === THREE.ACESFilmicToneMapping) {
      this.uniforms.uToneMappingMode.value = 2;
    } else if (tm === THREE.ReinhardToneMapping) {
      this.uniforms.uToneMappingMode.value = 3;
    } else if (tm === THREE.NoToneMapping) {
      this.uniforms.uToneMappingMode.value = 0;
    } else {
      this.uniforms.uToneMappingMode.value = 1;
    }
    super.render(renderer, writeBuffer, readBuffer, deltaTime ?? 0, maskActive ?? false);
  }

  setBloom(texture: THREE.Texture | null, strength: number): void {
    this.uniforms.tBloom.value = texture ?? this._fallbackBloom;
    this.uniforms.uBloomStrength.value = texture ? Math.max(0, strength) : 0;
  }

  override dispose(): void {
    this._disposed = true;
    this._lutLoadVersion++;
    if (this._lutTexture && this._ownsLutTexture) {
      this._lutTexture.dispose();
    }
    this._lutTexture = null;
    this._ownsLutTexture = false;
    this._fallbackLut.dispose();
    this._fallbackBloom.dispose();
    super.dispose();
  }
}

export class LutPass extends ShaderPass {
  private _lutTexture: THREE.Data3DTexture | null = null;
  private _ownsLutTexture = false;
  private readonly _fallbackLut: THREE.Data3DTexture;
  private _lutLoadVersion = 0;
  private _disposed = false;

  constructor(opts: LutPassOptions = {}) {
    super(StageblockLutShader);
    this._fallbackLut = createIdentityFallbackLut();
    this.uniforms.tLut.value = this._fallbackLut;
    this.uniforms.uLutSize.value = 0;
    this.uniforms.uIntensity.value = THREE.MathUtils.clamp(opts.intensity ?? 0.75, 0, 1);

    if (opts.enabled === false) {
      this.enabled = false;
    }

    if (opts.texture) {
      this.setLutTexture(opts.texture, false);
    } else if (opts.cubeText) {
      const parsed = new LUTCubeLoader().parse(opts.cubeText);
      parsed.texture3D.colorSpace = THREE.NoColorSpace;
      this.setLutTexture(parsed.texture3D, true);
    } else if (opts.preset) {
      this.setLutTexture(createProceduralLutTexture(opts.preset), true);
    } else if (opts.cubeUrl) {
      const reqVer = ++this._lutLoadVersion;
      void loadCubeLut(opts.cubeUrl)
        .then((tex) => {
          if (this._disposed || reqVer !== this._lutLoadVersion) {
            tex.dispose();
            return;
          }
          this.setLutTexture(tex, true);
        })
        .catch(() => {
          // ignore failed async LUT load
        });
    }
  }

  get lut(): THREE.Data3DTexture | null {
    return this._lutTexture;
  }

  set lut(tex: THREE.Data3DTexture | null) {
    this.setLutTexture(tex, false);
  }

  get ownsLutTexture(): boolean {
    return this._ownsLutTexture;
  }

  get intensity(): number {
    return this.uniforms.uIntensity.value as number;
  }

  set intensity(v: number) {
    this.uniforms.uIntensity.value = THREE.MathUtils.clamp(v, 0, 1);
  }

  setLutTexture(tex: THREE.Data3DTexture | null, owned: boolean): void {
    this._lutLoadVersion++;
    if (this._lutTexture === tex) {
      if (tex) {
        this._ownsLutTexture = owned;
      }
      return;
    }
    if (this._lutTexture && this._ownsLutTexture) {
      this._lutTexture.dispose();
    }
    this._lutTexture = tex;
    this._ownsLutTexture = Boolean(tex && owned);
    if (tex) {
      this.uniforms.tLut.value = tex;
      this.uniforms.uLutSize.value = tex.image?.width ?? 17;
    } else {
      this.uniforms.tLut.value = this._fallbackLut;
      this.uniforms.uLutSize.value = 0;
    }
  }

  override dispose(): void {
    this._disposed = true;
    this._lutLoadVersion++;
    if (this._lutTexture && this._ownsLutTexture) {
      this._lutTexture.dispose();
    }
    this._lutTexture = null;
    this._ownsLutTexture = false;
    this._fallbackLut.dispose();
    super.dispose();
  }
}

const ROLLING_WINDOW = 90;
const WARMUP_FRAMES = 10;

function readContainerSize(container: HTMLElement): { width: number; height: number } {
  if (container === document.body || container === document.documentElement) {
    return {
      width: Math.max(1, window.innerWidth),
      height: Math.max(1, window.innerHeight),
    };
  }
  return {
    width: Math.max(1, container.clientWidth || window.innerWidth),
    height: Math.max(1, container.clientHeight || window.innerHeight),
  };
}

export function createStage(opts: StageOptions = {}): StageHandle {
  const container = opts.container ?? document.body;
  const qualityTier: StageQualityTier = opts.quality ?? 'balanced';
  const defaultMaxDpr =
    qualityTier === 'cinema' ? 2 : qualityTier === 'performance' ? 1.25 : 1.5;
  const maxDpr = opts.maxDpr ?? defaultMaxDpr;
  const adaptiveQualityEnabled = opts.adaptiveQuality ?? qualityTier !== 'cinema';
  const shadowsEnabled = opts.shadows ?? true;
  const gtaoEnabled = opts.gtao ?? false;
  const gtaoScale = THREE.MathUtils.clamp(
    opts.gtaoScale ?? (qualityTier === 'cinema' ? 0.5 : 0.35),
    0.25,
    1.0,
  );
  const bloomEnabled = opts.bloom ?? true;
  const bloomScale = THREE.MathUtils.clamp(
    opts.bloomScale ?? (qualityTier === 'cinema' ? 0.75 : 0.5),
    0.25,
    1.0,
  );

  let { width: viewportWidth, height: viewportHeight } = readContainerSize(container);
  let adaptiveDprCap = maxDpr;
  let currentDpr = Math.min(window.devicePixelRatio || 1, adaptiveDprCap);

  const renderer = new THREE.WebGLRenderer({
    antialias: false, // Handled cleanly by WebGL2 HDR EffectComposer MSAA (avoids wasted backbuffer MSAA resolve!)
    powerPreference: 'high-performance',
    stencil: false,
    depth: true,
  });
  renderer.toneMapping = opts.toneMapping ?? THREE.AgXToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(currentDpr);
  renderer.setSize(viewportWidth, viewportHeight, true);
  renderer.domElement.style.display = 'block';

  if (renderer.domElement.parentElement !== container) {
    container.appendChild(renderer.domElement);
  }

  const benchWindow = window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer };
  benchWindow.__BENCH_RENDERER__ = renderer;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    opts.fov ?? 38,
    viewportWidth / Math.max(viewportHeight, 1),
    opts.near ?? 0.1,
    opts.far ?? 500,
  );

  const ktx2Loader = new KTX2Loader();
  ktx2Loader.setTranscoderPath(opts.ktx2TranscoderPath ?? './basis/');
  ktx2Loader.detectSupport(renderer);

  const stageGlobal = globalThis as Record<string, unknown>;
  stageGlobal.__STAGEBLOCK_KTX2_LOADER__ = ktx2Loader;

  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  gltfLoader.setKTX2Loader(ktx2Loader);

  // --- Multi-pass-safe telemetry accumulator + optional WebGL2 GPU timer queries ---
  const stats: StageStats = {
    drawCalls: 0,
    triangles: 0,
    passes: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    rafFrameMs: 16.67,
    cpuRenderMs: 0,
    gpuRenderMs: null,
    pixelRatio: currentDpr,
    avgFps: 60,
    p5Fps: 60,
  };

  interface GpuTimerExt {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  }
  const glCtx = renderer.getContext() as WebGL2RenderingContext | null;
  const gpuTimerExt: GpuTimerExt | null =
    glCtx && renderer.capabilities.isWebGL2
      ? ((glCtx.getExtension('EXT_disjoint_timer_query_webgl2') as GpuTimerExt | null) ?? null)
      : null;
  const pendingGpuQueries: WebGLQuery[] = [];
  let activeGpuQuery: WebGLQuery | null = null;

  function pollGpuTimerQueries(): void {
    if (!glCtx || !gpuTimerExt || pendingGpuQueries.length === 0) return;
    const disjoint = Boolean(glCtx.getParameter(gpuTimerExt.GPU_DISJOINT_EXT));
    while (pendingGpuQueries.length > 0) {
      const q = pendingGpuQueries[0];
      const available = Boolean(glCtx.getQueryParameter(q, glCtx.QUERY_RESULT_AVAILABLE));
      if (!available) break;
      pendingGpuQueries.shift();
      if (!disjoint) {
        const ns = Number(glCtx.getQueryParameter(q, glCtx.QUERY_RESULT));
        if (Number.isFinite(ns) && ns >= 0 && ns < 5e9) {
          const ms = ns / 1e6;
          stats.gpuRenderMs = stats.gpuRenderMs === null ? ms : stats.gpuRenderMs * 0.75 + ms * 0.25;
        }
      }
      glCtx.deleteQuery(q);
    }
  }

  function beginGpuTimer(): void {
    if (!glCtx || !gpuTimerExt || activeGpuQuery !== null || pendingGpuQueries.length >= 4) return;
    const q = glCtx.createQuery();
    if (!q) return;
    activeGpuQuery = q;
    glCtx.beginQuery(gpuTimerExt.TIME_ELAPSED_EXT, q);
  }

  function endGpuTimer(): void {
    if (!glCtx || !gpuTimerExt || activeGpuQuery === null) return;
    glCtx.endQuery(gpuTimerExt.TIME_ELAPSED_EXT);
    pendingGpuQueries.push(activeGpuQuery);
    activeGpuQuery = null;
  }

  let renderDepth = 0;
  let accumCalls = 0;
  let accumTriangles = 0;
  let accumPasses = 0;
  let suppressTelemetry = false;
  let heroFlushedThisFrame = false;

  const origRender = renderer.render.bind(renderer);
  const origAutoReset = renderer.info.autoReset;
  renderer.info.autoReset = false;

  renderer.render = ((renderScene: THREE.Object3D, renderCamera: THREE.Camera) => {
    if (suppressTelemetry) {
      origRender(renderScene, renderCamera);
      return;
    }

    const isTopLevel = renderDepth === 0;
    if (isTopLevel) {
      renderer.info.reset();
    }
    renderDepth++;
    accumPasses++;
    try {
      origRender(renderScene, renderCamera);
    } finally {
      renderDepth--;
      if (isTopLevel) {
        accumCalls += renderer.info.render.calls;
        accumTriangles += renderer.info.render.triangles;
      }
    }
  }) as typeof renderer.render;

  function resetRenderAccumulators(): void {
    accumCalls = 0;
    accumTriangles = 0;
    accumPasses = 0;
  }

  function flushRenderStats(cpuMs: number): void {
    stats.drawCalls = accumCalls;
    stats.triangles = accumTriangles;
    stats.passes = accumPasses;
    stats.cpuRenderMs = cpuMs;
    stats.pixelRatio = currentDpr;
    stats.geometries = renderer.info.memory.geometries;
    stats.textures = renderer.info.memory.textures;
    stats.programs = renderer.info.programs ? renderer.info.programs.length : 0;
  }

  // --- NaN-Safe HDR EffectComposer Post Stack (WebGL2 MSAA + Fused Single-Pass CinemaGradePass) ---
  const initialPixelW = Math.max(1, Math.round(viewportWidth * currentDpr));
  const initialPixelH = Math.max(1, Math.round(viewportHeight * currentDpr));
  const isWebGL2 = Boolean(renderer.capabilities.isWebGL2);
  const maxSamples = isWebGL2
    ? Math.max(0, (renderer.capabilities as { maxSamples?: number }).maxSamples ?? 4)
    : 0;
  const defaultSamples = qualityTier === 'cinema' ? 4 : 2;
  const requestedSamples =
    opts.msaaSamples !== undefined ? Math.max(0, Math.round(opts.msaaSamples)) : defaultSamples;
  const resolvedSamples = isWebGL2 ? Math.min(requestedSamples, maxSamples) : 0;

  const composerTarget = new THREE.WebGLRenderTarget(initialPixelW, initialPixelH, {
    type: THREE.HalfFloatType,
    samples: resolvedSamples,
  });
  composerTarget.texture.name = 'StageblockComposer.rt1';

  const composer = new EffectComposer(renderer, composerTarget);
  composer.setPixelRatio(currentDpr);
  composer.setSize(viewportWidth, viewportHeight);

  let activeComposerW = viewportWidth;
  let activeComposerH = viewportHeight;
  let activeComposerDpr = currentDpr;

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let gtaoPass: GtaoPassLike | null = null;
  let gtaoDesiredEnabled = gtaoEnabled;
  let gtaoLoadPromise: Promise<GtaoPassLike | null> | null = null;
  let gtaoWarnedUnavailable = false;

  function ensureGtaoPass(): void {
    if (disposed || gtaoPass || gtaoLoadPromise) return;
    const gtaoSpecifier = 'three/addons/postprocessing/GTAOPass.js';
    gtaoLoadPromise = import(/* @vite-ignore */ gtaoSpecifier)
      .then((mod) => {
        if (disposed) return null;
        const GtaoCtor = (mod as { GTAOPass?: GtaoPassConstructorLike }).GTAOPass;
        if (typeof GtaoCtor !== 'function') {
          if (!gtaoWarnedUnavailable) {
            gtaoWarnedUnavailable = true;
            console.warn(
              '[stageblock/stage] GTAOPass is unavailable in this Three.js version; continuing without screen-space GTAO.',
            );
          }
          return null;
        }

        const pixelW = Math.max(1, Math.round(activeComposerW * activeComposerDpr));
        const pixelH = Math.max(1, Math.round(activeComposerH * activeComposerDpr));
        const gtaoW = Math.max(1, Math.round(pixelW * gtaoScale));
        const gtaoH = Math.max(1, Math.round(pixelH * gtaoScale));
        const pass = new GtaoCtor(scene, camera, gtaoW, gtaoH);
        if (GtaoCtor.OUTPUT?.Default !== undefined) {
          pass.output = GtaoCtor.OUTPUT.Default;
        }
        pass.blendIntensity = 0.65;
        pass.updateGtaoMaterial({
          radius: 0.45,
          distanceExponent: 1.5,
          thickness: 1.0,
          distanceFallOff: 1.0,
          scale: 1.0,
          samples: qualityTier === 'cinema' ? 12 : 6,
        });
        pass.updatePdMaterial({
          lumaPhi: 10,
          depthPhi: 2,
          normalPhi: 3,
          radius: 4,
          radiusExponent: 2,
          rings: qualityTier === 'cinema' ? 2 : 1,
          samples: qualityTier === 'cinema' ? 10 : 6,
        });

        // Keep GTAO at scaled resolution whenever composer resizes
        const rawGtaoSetSize = pass.setSize.bind(pass);
        pass.setSize = (w: number, h: number) => {
          rawGtaoSetSize(
            Math.max(1, Math.round(w * gtaoScale)),
            Math.max(1, Math.round(h * gtaoScale)),
          );
        };

        // Version-safe GTAO prepass filter: hides excludeFromGtao subtrees, atmosphere, foliage, and transparent volumes.
        const rawGtaoRender = pass.render.bind(pass);
        const hiddenForGtao: THREE.Object3D[] = [];
        pass.render = (
          ren: THREE.WebGLRenderer,
          writeBuf: THREE.WebGLRenderTarget,
          readBuf: THREE.WebGLRenderTarget,
          deltaTime: number,
          maskActive: boolean,
        ) => {
          hiddenForGtao.length = 0;
          scene.traverse((obj) => {
            if (!obj.visible) return;
            const meta = obj.userData?.stageblock as
              | { role?: string; excludeFromGtao?: boolean }
              | undefined;
            if (
              meta?.excludeFromGtao === true ||
              meta?.role === 'atmosphere' ||
              meta?.role === 'foliage'
            ) {
              hiddenForGtao.push(obj);
              obj.visible = false;
              return;
            }
            if ((obj as THREE.Mesh).isMesh) {
              const mat = (obj as THREE.Mesh).material;
              const isTransparentNoDepth = Array.isArray(mat)
                ? mat.length > 0 && mat.every((m) => Boolean(m && m.transparent && m.depthWrite === false))
                : Boolean(mat && mat.transparent && mat.depthWrite === false);
              if (isTransparentNoDepth) {
                hiddenForGtao.push(obj);
                obj.visible = false;
              }
            }
          });
          try {
            rawGtaoRender(ren, writeBuf, readBuf, deltaTime, maskActive);
          } finally {
            for (let i = 0; i < hiddenForGtao.length; i++) {
              hiddenForGtao[i].visible = true;
            }
          }
        };

        pass.enabled = gtaoDesiredEnabled;
        const renderIdx = composer.passes.indexOf(renderPass);
        composer.insertPass(pass, renderIdx >= 0 ? renderIdx + 1 : 1);
        gtaoPass = pass;
        return pass;
      })
      .catch(() => {
        if (!disposed && !gtaoWarnedUnavailable) {
          gtaoWarnedUnavailable = true;
          console.warn(
            '[stageblock/stage] GTAOPass addon is unavailable in this Three.js build (removed in Three.js r188+); continuing without screen-space GTAO.',
          );
        }
        return null;
      });
  }

  let volumetricFogPass: VolumetricFogPass | null = null;
  let pendingVolumetricFogOpts: VolumetricFogPassOptions =
    opts.volumetricFog && typeof opts.volumetricFog === 'object' ? { ...opts.volumetricFog } : {};

  function ensureVolumetricFogPass(initialEnabled = true): VolumetricFogPass {
    if (!volumetricFogPass) {
      volumetricFogPass = new VolumetricFogPass(scene, camera, {
        ...pendingVolumetricFogOpts,
        enabled: initialEnabled,
      });
      const anchor = gtaoPass ?? renderPass;
      const anchorIdx = composer.passes.indexOf(anchor);
      composer.insertPass(volumetricFogPass, anchorIdx >= 0 ? anchorIdx + 1 : 1);
    }
    return volumetricFogPass;
  }

  if (opts.volumetricFog) {
    const vfInitialEnabled =
      typeof opts.volumetricFog === 'object' ? opts.volumetricFog.enabled !== false : true;
    if (vfInitialEnabled) {
      volumetricFogPass = new VolumetricFogPass(scene, camera, pendingVolumetricFogOpts);
      composer.addPass(volumetricFogPass);
    }
  }

  let dofPass: DepthOfFieldPass | null = null;
  let pendingDofOpts: DofPassOptions =
    opts.dof && typeof opts.dof === 'object' ? { ...opts.dof } : {};

  function ensureDofPass(initialEnabled = true): DepthOfFieldPass {
    if (!dofPass) {
      dofPass = new DepthOfFieldPass(scene, camera, {
        ...pendingDofOpts,
        enabled: initialEnabled,
      });
      const anchor = volumetricFogPass ?? gtaoPass ?? renderPass;
      const anchorIdx = composer.passes.indexOf(anchor);
      composer.insertPass(dofPass, anchorIdx >= 0 ? anchorIdx + 1 : 1);
    }
    return dofPass;
  }

  if (opts.dof) {
    const dofInitialEnabled = typeof opts.dof === 'object' ? opts.dof.enabled !== false : true;
    if (dofInitialEnabled) {
      dofPass = new DepthOfFieldPass(scene, camera, pendingDofOpts);
      composer.addPass(dofPass);
    }
  }

  let motionBlurPass: MotionBlurPass | null = null;
  let pendingMotionBlurOpts: MotionBlurPassOptions =
    opts.motionBlur && typeof opts.motionBlur === 'object' ? { ...opts.motionBlur } : {};

  function ensureMotionBlurPass(initialEnabled = true): MotionBlurPass {
    if (!motionBlurPass) {
      motionBlurPass = new MotionBlurPass(scene, camera, {
        ...pendingMotionBlurOpts,
        enabled: initialEnabled,
      });
      const anchor = dofPass ?? volumetricFogPass ?? gtaoPass ?? renderPass;
      const anchorIdx = composer.passes.indexOf(anchor);
      composer.insertPass(motionBlurPass, anchorIdx >= 0 ? anchorIdx + 1 : 1);
    }
    return motionBlurPass;
  }

  if (opts.motionBlur) {
    const mbInitialEnabled =
      typeof opts.motionBlur === 'object' ? opts.motionBlur.enabled !== false : true;
    if (mbInitialEnabled) {
      motionBlurPass = new MotionBlurPass(scene, camera, pendingMotionBlurOpts);
      composer.addPass(motionBlurPass);
    }
  }

  let bloomPass: FastBloomPass | null = null;
  const resolvedBloomStrength = Math.max(0, opts.bloomStrength ?? 0.24);
  if (bloomEnabled) {
    bloomPass = new FastBloomPass(initialPixelW, initialPixelH, {
      scale: bloomScale,
      threshold: opts.bloomThreshold ?? 0.92,
      strength: resolvedBloomStrength,
      radius: opts.bloomRadius ?? 0.50,
    });
    composer.addPass(bloomPass);
  }

  // Single fused final pass: SanitizeHDR + AgX/ACES ToneMapping + 3D LUT + Optical Finish
  let pendingLutIntensity = 0.75;
  let lutLoadToken = 0;

  let initialLutOpts: LutPassOptions | undefined;
  if (opts.lut) {
    if (opts.lut === true) {
      initialLutOpts = { preset: 'neutral', intensity: pendingLutIntensity };
    } else if (typeof opts.lut === 'string') {
      initialLutOpts = { preset: opts.lut, intensity: pendingLutIntensity };
    } else if ((opts.lut as THREE.Data3DTexture).isData3DTexture) {
      initialLutOpts = { texture: opts.lut as THREE.Data3DTexture, intensity: pendingLutIntensity };
    } else {
      const lutCfg = opts.lut as LutPassOptions;
      if (lutCfg.intensity !== undefined) {
        pendingLutIntensity = THREE.MathUtils.clamp(lutCfg.intensity, 0, 1);
      }
      initialLutOpts = lutCfg;
    }
  }

  // Super cinematic game-engine optical & filmic color grade enabled out of the box (pass optical: false to disable)
  const initialOpticalOpts: OpticalPassOptions | undefined =
    opts.optical === false
      ? undefined
      : typeof opts.optical === 'object'
        ? {
            grain: opts.optical.grain ?? 0.014,
            vignette: opts.optical.vignette ?? 0.15,
            chroma: opts.optical.chroma ?? 0.0007,
            saturation: opts.optical.saturation ?? 1.0,
            vibrance: opts.optical.vibrance ?? 0.12,
            contrast: opts.optical.contrast ?? 1.04,
            warmth: opts.optical.warmth ?? 0.0,
            halation: opts.optical.halation ?? 0.22,
            splitToneStrength: opts.optical.splitToneStrength ?? 0.36,
            ...(opts.optical.shadowTint !== undefined ? { shadowTint: opts.optical.shadowTint } : {}),
            ...(opts.optical.highlightTint !== undefined ? { highlightTint: opts.optical.highlightTint } : {}),
            ...(opts.optical.sharpen !== undefined ? { sharpen: opts.optical.sharpen } : {}),
            ...(opts.optical.anamorphic !== undefined ? { anamorphic: opts.optical.anamorphic } : {}),
            ...(opts.optical.anamorphicTint !== undefined ? { anamorphicTint: opts.optical.anamorphicTint } : {}),
          }
        : {
            grain: 0.014,
            vignette: 0.15,
            chroma: 0.0007,
            saturation: 1.0,
            vibrance: 0.12,
            contrast: 1.04,
            warmth: 0.0,
            halation: 0.22,
            splitToneStrength: 0.36,
          };

  const gradePass = new CinemaGradePass({
    lut: initialLutOpts,
    optical: initialOpticalOpts,
    bloomTexture: bloomPass ? bloomPass.texture : null,
    bloomStrength: bloomPass ? resolvedBloomStrength : 0,
  });
  composer.addPass(gradePass);

  if (
    initialLutOpts &&
    initialLutOpts.enabled !== false &&
    initialLutOpts.cubeUrl &&
    !initialLutOpts.texture &&
    !initialLutOpts.cubeText &&
    !initialLutOpts.preset
  ) {
    const reqToken = ++lutLoadToken;
    void loadCubeLut(initialLutOpts.cubeUrl)
      .then((tex) => {
        if (disposed || reqToken !== lutLoadToken) {
          tex.dispose();
          return;
        }
        gradePass.setLutTexture(tex, true);
        gradePass.lutIntensity = pendingLutIntensity;
      })
      .catch(() => {
        // Ignore failed async LUT load on disposal or invalid URL
      });
  }

  const lutPass: LutPass | null = null;
  const opticalPass: ShaderPass | null = gradePass;

  // Fullscreen triangle blit for copying composer.readBuffer -> external target cleanly
  const blitGeometry = new THREE.BufferGeometry();
  blitGeometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  blitGeometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2),
  );
  const blitMaterial = new THREE.ShaderMaterial({
    name: BlitCopyShader.name,
    uniforms: THREE.UniformsUtils.clone(BlitCopyShader.uniforms),
    vertexShader: BlitCopyShader.vertexShader,
    fragmentShader: BlitCopyShader.fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const blitScene = new THREE.Scene();
  const blitMesh = new THREE.Mesh(blitGeometry, blitMaterial);
  blitMesh.frustumCulled = false;
  blitScene.add(blitMesh);
  const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function ensureComposerSize(w: number, h: number, dpr: number): void {
    const reqW = Math.max(1, Math.round(w));
    const reqH = Math.max(1, Math.round(h));
    if (activeComposerW === reqW && activeComposerH === reqH && activeComposerDpr === dpr) {
      return;
    }
    activeComposerW = reqW;
    activeComposerH = reqH;
    activeComposerDpr = dpr;
    composer.setPixelRatio(dpr);
    composer.setSize(reqW, reqH);
  }

  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  let cameraOverride: CameraOverrideSpec | null = null;

  function applyCameraOverrideIfActive(): void {
    if (!cameraOverride) return;
    const [px, py, pz] = cameraOverride.position;
    const [tx, ty, tz] = cameraOverride.target;
    camera.position.set(px, py, pz);
    if (cameraOverride.fov !== undefined && Number.isFinite(cameraOverride.fov)) {
      if (Math.abs(camera.fov - cameraOverride.fov) > 1e-4) {
        camera.fov = THREE.MathUtils.clamp(cameraOverride.fov, 10, 120);
        camera.updateProjectionMatrix();
      }
    }
    camera.lookAt(tx, ty, tz);
    camera.updateMatrixWorld();
  }

  function renderHero(
    target?: THREE.WebGLRenderTarget | null,
    width?: number,
    height?: number,
  ): void {
    applyCameraOverrideIfActive();
    if (bloomPass) {
      const activeBloom = bloomPass.enabled && bloomPass.strength > 0.0001;
      gradePass.setBloom(activeBloom ? bloomPass.texture : null, activeBloom ? bloomPass.strength : 0);
    }
    const prevRenderToScreen = composer.renderToScreen;
    const prevRenderTarget = renderer.getRenderTarget();
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);

    if (!target) {
      ensureComposerSize(viewportWidth, viewportHeight, currentDpr);
      composer.renderToScreen = true;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, viewportWidth, viewportHeight);
      renderer.autoClear = true;

      pollGpuTimerQueries();
      resetRenderAccumulators();
      const t0 = performance.now();
      beginGpuTimer();
      composer.render(0);
      endGpuTimer();
      const cpuMs = performance.now() - t0;
      flushRenderStats(cpuMs);
      heroFlushedThisFrame = true;

      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      composer.renderToScreen = prevRenderToScreen;
      return;
    }

    const targetW = Math.max(1, Math.round(width ?? target.width));
    const targetH = Math.max(1, Math.round(height ?? target.height));
    const prevAspect = camera.aspect;
    const targetAspect = targetW / targetH;
    const aspectChanged = Math.abs(prevAspect - targetAspect) > 1e-4;

    if (aspectChanged) {
      camera.aspect = targetAspect;
      camera.updateProjectionMatrix();
    }

    ensureComposerSize(targetW, targetH, 1);
    composer.renderToScreen = false;
    renderer.setScissorTest(false);
    renderer.autoClear = true;

    resetRenderAccumulators();
    const t0 = performance.now();
    composer.render(0);
    const cpuMs = performance.now() - t0;
    flushRenderStats(cpuMs);
    heroFlushedThisFrame = true;

    // Bit-exact blit of tone-mapped sRGB output (in composer.readBuffer) into caller target.
    // Note: setRenderTarget(target) applies target.viewport in physical pixels automatically
    // without mutating renderer's screen _viewport.
    suppressTelemetry = true;
    try {
      blitMaterial.uniforms.tDiffuse.value = composer.readBuffer.texture;
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      origRender(blitScene, blitCamera);
    } finally {
      suppressTelemetry = false;
      renderer.setRenderTarget(prevRenderTarget);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      composer.renderToScreen = prevRenderToScreen;
      if (aspectChanged) {
        camera.aspect = prevAspect;
        camera.updateProjectionMatrix();
      }
    }
  }

  // --- Loop & rolling FPS telemetry ---
  const tickCallbacks = new Set<(dt: number, elapsed: number) => void>();
  let renderOverride: ((dt: number, elapsed: number) => void) | null = null;
  let rafId: number | null = null;
  let lastTimestamp = 0;
  let startTimestamp = 0;
  let lastManualTimeSec: number | null = null;
  let disposed = false;

  if (gtaoEnabled) {
    ensureGtaoPass();
  }

  const frameWindowMs: number[] = [];
  let recordedFrames = 0;
  let slowFrameStreak = 0;
  let adaptiveLevel = 0; // 0 = full, 1 = disable GTAO, 2 = lower DPR to 1.0

  function maybeStepDownQuality(meanMs: number): void {
    if (!adaptiveQualityEnabled || lastManualTimeSec !== null) return;
    if (meanMs > 22.0) {
      slowFrameStreak++;
      if (slowFrameStreak >= 20) {
        slowFrameStreak = 0;
        if (adaptiveLevel === 0 && gtaoPass && gtaoPass.enabled) {
          gtaoDesiredEnabled = false;
          gtaoPass.enabled = false;
          adaptiveLevel = 1;
        } else if (adaptiveLevel < 2 && adaptiveDprCap > 1.0) {
          adaptiveDprCap = 1.0;
          adaptiveLevel = 2;
          const nextDpr = Math.min(window.devicePixelRatio || 1, adaptiveDprCap);
          if (nextDpr !== currentDpr) {
            currentDpr = nextDpr;
            renderer.setPixelRatio(currentDpr);
            renderer.setSize(viewportWidth, viewportHeight, true);
          }
        }
      }
    } else if (meanMs < 18.0) {
      slowFrameStreak = Math.max(0, slowFrameStreak - 1);
    }
  }

  function recordFrameTiming(rawFrameMs: number): void {
    if (rawFrameMs <= 0) return;
    recordedFrames++;
    if (rawFrameMs <= 500) {
      stats.rafFrameMs = rawFrameMs;
    }
    if (recordedFrames <= WARMUP_FRAMES) return;
    if (rawFrameMs > 500) return;
    frameWindowMs.push(rawFrameMs);
    if (frameWindowMs.length > ROLLING_WINDOW) {
      frameWindowMs.shift();
    }
    const n = frameWindowMs.length;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += frameWindowMs[i];
    }
    const meanMs = sum / n;
    stats.avgFps = 1000 / Math.max(meanMs, 0.001);

    const sorted = frameWindowMs.slice().sort((a, b) => a - b);
    const idx95 = Math.min(n - 1, Math.floor(0.95 * (n - 1)));
    const p95FrameMs = sorted[idx95];
    stats.p5Fps = 1000 / Math.max(p95FrameMs, 0.001);

    if (n >= 20) {
      maybeStepDownQuality(meanMs);
    }
  }

  let timeScale = 1.0;
  let simElapsedSec = 0;

  function setTimeScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    timeScale = THREE.MathUtils.clamp(scale, 0, 4);
  }

  function getTimeScale(): number {
    return timeScale;
  }

  function tick(now: number): void {
    if (disposed) return;
    rafId = window.requestAnimationFrame(tick);

    if (startTimestamp === 0) {
      startTimestamp = now;
      lastTimestamp = now;
    }

    const rawMs = now - lastTimestamp;
    lastTimestamp = now;
    recordFrameTiming(rawMs);

    const rawDt = Math.min(Math.max(rawMs / 1000, 0), 0.1);
    const dt = rawDt * timeScale;
    simElapsedSec += dt;
    const elapsed = simElapsedSec;

    if (opticalPass) {
      opticalPass.uniforms.uTime.value = elapsed;
    }
    if (volumetricFogPass) {
      volumetricFogPass.setTime(elapsed);
    }

    for (const fn of tickCallbacks) {
      fn(dt, elapsed);
    }
    applyCameraOverrideIfActive();

    heroFlushedThisFrame = false;
    if (renderOverride) {
      resetRenderAccumulators();
      const t0 = performance.now();
      renderOverride(dt, elapsed);
      const cpuMs = performance.now() - t0;
      if (!heroFlushedThisFrame) {
        flushRenderStats(cpuMs);
      }
    } else {
      renderHero();
    }
  }

  function handleResize(): void {
    if (disposed) return;
    const next = readContainerSize(container);
    const nextDpr = Math.min(window.devicePixelRatio || 1, adaptiveDprCap);
    if (
      next.width === viewportWidth &&
      next.height === viewportHeight &&
      nextDpr === currentDpr
    ) {
      return;
    }
    viewportWidth = next.width;
    viewportHeight = next.height;
    currentDpr = nextDpr;

    camera.aspect = viewportWidth / Math.max(viewportHeight, 1);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(viewportWidth, viewportHeight, true);
  }

  window.addEventListener('resize', handleResize);
  let resizeObserver: ResizeObserver | null = null;
  if (
    container !== document.body &&
    container !== document.documentElement &&
    typeof ResizeObserver !== 'undefined'
  ) {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
  }

  function onTick(fn: (dt: number, elapsed: number) => void): () => void {
    tickCallbacks.add(fn);
    return () => {
      tickCallbacks.delete(fn);
    };
  }

  function setRenderOverride(fn: ((dt: number, elapsed: number) => void) | null): void {
    renderOverride = fn;
  }

  function setCameraOverride(override: CameraOverrideSpec | null): void {
    cameraOverride = override
      ? {
          position: [override.position[0], override.position[1], override.position[2]],
          target: [override.target[0], override.target[1], override.target[2]],
          ...(override.fov !== undefined ? { fov: override.fov } : {}),
        }
      : null;
    applyCameraOverrideIfActive();
  }

  function setGtaoEnabled(enabled: boolean): void {
    if (disposed) return;
    gtaoDesiredEnabled = enabled;
    if (gtaoPass) {
      gtaoPass.enabled = enabled;
    } else if (enabled) {
      ensureGtaoPass();
    }
  }

  function setVolumetricFogEnabled(enabled: boolean): void {
    if (disposed) return;
    if (enabled) {
      ensureVolumetricFogPass(true).enabled = true;
    } else if (volumetricFogPass) {
      volumetricFogPass.enabled = false;
    }
  }

  function setVolumetricFogOptions(nextOpts: Partial<VolumetricFogPassOptions>): void {
    if (disposed) return;
    if (volumetricFogPass) {
      volumetricFogPass.setOptions(nextOpts);
    } else {
      pendingVolumetricFogOpts = { ...pendingVolumetricFogOpts, ...nextOpts };
      if (nextOpts.enabled === true) {
        ensureVolumetricFogPass(true);
      }
    }
  }

  function setDofEnabled(enabled: boolean): void {
    if (disposed) return;
    if (enabled) {
      ensureDofPass(true).enabled = true;
    } else if (dofPass) {
      dofPass.enabled = false;
    }
  }

  function setDofFocus(
    distanceOrTarget: number | THREE.Vector3 | THREE.Object3D | [number, number, number],
  ): void {
    if (disposed) return;
    if (dofPass) {
      dofPass.setFocus(distanceOrTarget);
    } else if (typeof distanceOrTarget === 'number') {
      pendingDofOpts.focusTarget = undefined;
      pendingDofOpts.focusDistance = Math.max(0.1, distanceOrTarget);
    } else {
      pendingDofOpts.focusTarget = distanceOrTarget;
    }
  }

  function setDofOptions(nextOpts: Partial<DofPassOptions>): void {
    if (disposed) return;
    if (dofPass) {
      dofPass.setOptions(nextOpts);
    } else {
      pendingDofOpts = { ...pendingDofOpts, ...nextOpts };
      if (nextOpts.enabled === true) {
        ensureDofPass(true);
      }
    }
  }

  function setMotionBlurEnabled(enabled: boolean): void {
    if (disposed) return;
    if (enabled) {
      ensureMotionBlurPass(true).enabled = true;
    } else if (motionBlurPass) {
      motionBlurPass.enabled = false;
      motionBlurPass.resetHistory();
    }
  }

  function setMotionBlurOptions(nextOpts: Partial<MotionBlurPassOptions>): void {
    if (disposed) return;
    if (motionBlurPass) {
      motionBlurPass.setOptions(nextOpts);
      if (nextOpts.enabled === false) {
        motionBlurPass.resetHistory();
      }
    } else {
      pendingMotionBlurOpts = { ...pendingMotionBlurOpts, ...nextOpts };
      if (nextOpts.enabled === true) {
        ensureMotionBlurPass(true);
      }
    }
  }

  function setLut(
    lut: LutPreset | THREE.Data3DTexture | null,
    intensity?: number,
  ): void {
    if (disposed) return;
    lutLoadToken++;
    if (intensity !== undefined) {
      pendingLutIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
    }
    if (lut === null) {
      gradePass.setLutTexture(null, false);
      gradePass.lutIntensity = 0;
      return;
    }
    if (typeof lut === 'string') {
      gradePass.setLutTexture(createProceduralLutTexture(lut), true);
    } else {
      gradePass.setLutTexture(lut, false);
    }
    gradePass.lutIntensity = pendingLutIntensity;
  }

  function setLutIntensity(intensity: number): void {
    if (disposed) return;
    pendingLutIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
    gradePass.lutIntensity = pendingLutIntensity;
  }

  function pause(): void {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function renderFrame(timeSec: number): void {
    if (disposed) return;
    // Pause live rAF cleanly so offline frame stepping is 100% deterministic
    pause();

    const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
    const dt =
      lastManualTimeSec !== null ? Math.min(Math.max(safeTime - lastManualTimeSec, 0), 0.25) : 0;
    lastManualTimeSec = safeTime;

    if (opticalPass) {
      opticalPass.uniforms.uTime.value = safeTime;
    }
    if (volumetricFogPass) {
      volumetricFogPass.setTime(safeTime);
    }

    for (const fn of tickCallbacks) {
      fn(dt, safeTime);
    }
    applyCameraOverrideIfActive();

    heroFlushedThisFrame = false;
    if (renderOverride) {
      resetRenderAccumulators();
      const t0 = performance.now();
      renderOverride(dt, safeTime);
      const cpuMs = performance.now() - t0;
      if (!heroFlushedThisFrame) {
        flushRenderStats(cpuMs);
      }
    } else {
      renderHero();
    }
  }

  // Expose deterministic renderFrame hook on window.__stageblock for `stageblock record`
  const stageWindow = window as unknown as {
    __stageblock?: Record<string, unknown>;
  };
  if (!stageWindow.__stageblock) {
    stageWindow.__stageblock = {
      renderFrame,
      setTimeScale,
      getStats: () => ({ ...stats }),
    };
  } else {
    stageWindow.__stageblock.renderFrame = renderFrame;
    stageWindow.__stageblock.setTimeScale = setTimeScale;
  }

  function start(): void {
    if (disposed || rafId !== null) return;
    lastTimestamp = 0;
    startTimestamp = 0;
    simElapsedSec = 0;
    lastManualTimeSec = null;
    recordedFrames = 0;
    frameWindowMs.length = 0;
    rafId = window.requestAnimationFrame(tick);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    window.removeEventListener('resize', handleResize);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }

    tickCallbacks.clear();
    renderOverride = null;

    // Restore original renderer methods
    renderer.render = origRender;
    renderer.info.autoReset = origAutoReset;

    if (glCtx) {
      if (activeGpuQuery) {
        glCtx.deleteQuery(activeGpuQuery);
        activeGpuQuery = null;
      }
      while (pendingGpuQueries.length > 0) {
        const q = pendingGpuQueries.shift();
        if (q) glCtx.deleteQuery(q);
      }
    }

    if (gtaoPass) {
      gtaoPass.dispose();
      const gtaoCompat = gtaoPass as unknown as {
        gtaoMaterial?: THREE.Material;
        blendMaterial?: THREE.Material;
      };
      gtaoCompat.gtaoMaterial?.dispose();
      gtaoCompat.blendMaterial?.dispose();
    }
    if (volumetricFogPass) {
      volumetricFogPass.dispose();
    }
    if (dofPass) {
      dofPass.dispose();
    }
    if (motionBlurPass) {
      motionBlurPass.dispose();
    }
    if (bloomPass) {
      bloomPass.dispose();
    }
    gradePass.dispose();
    composer.dispose();
    blitGeometry.dispose();
    blitMaterial.dispose();
    if (stageGlobal.__STAGEBLOCK_KTX2_LOADER__ === ktx2Loader) {
      delete stageGlobal.__STAGEBLOCK_KTX2_LOADER__;
    }
    void ktx2Loader.dispose();
    renderer.dispose();

    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
    if (benchWindow.__BENCH_RENDERER__ === renderer) {
      delete benchWindow.__BENCH_RENDERER__;
    }
  }

  return {
    renderer,
    scene,
    camera,
    composer,
    get gtaoPass() {
      return gtaoPass;
    },
    get volumetricFogPass() {
      return volumetricFogPass;
    },
    get dofPass() {
      return dofPass;
    },
    get motionBlurPass() {
      return motionBlurPass;
    },
    get lutPass() {
      return lutPass;
    },
    bloomPass,
    gradePass,
    opticalPass,
    gltfLoader,
    ktx2Loader,
    stats,
    setGtaoEnabled,
    setVolumetricFogEnabled,
    setVolumetricFogOptions,
    setDofEnabled,
    setDofFocus,
    setDofOptions,
    setMotionBlurEnabled,
    setMotionBlurOptions,
    setLut,
    setLutIntensity,
    renderHero,
    renderFrame,
    setTimeScale,
    getTimeScale,
    onTick,
    setRenderOverride,
    setCameraOverride,
    start,
    pause,
    dispose,
  };
}
