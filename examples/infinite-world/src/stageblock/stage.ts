import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { LUTCubeLoader } from 'three/addons/loaders/LUTCubeLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const DEFAULT_MAX_DRAW_CALLS = 600;
export const DEFAULT_MIN_AVG_FPS = 55;

export interface StageStats {
  drawCalls: number;
  triangles: number;
  passes: number;
  geometries: number;
  textures: number;
  programs: number;
  rafFrameMs: number;
  cpuRenderMs: number;
  avgFps: number;
  p5Fps: number;
}

export interface OpticalPassOptions {
  /** Luma-weighted silver-halide film grain amplitude (default `0.028`). */
  grain?: number;
  /** Natural optical lens vignette strength (default `0.24`). */
  vignette?: number;
  /** Peripheral-only lateral chromatic aberration shift in UV units (default `0.0018`). */
  chroma?: number;
  /** Post-tone-mapping saturation multiplier (`1.0` neutral, `> 1` punchier stylized color; default `1.0`). */
  saturation?: number;
  /** Post-tone-mapping midtone contrast multiplier (`1.0` neutral; default `1.0`). */
  contrast?: number;
  /** Subtle warm/cool color balance shift in `[-0.25, 0.25]` (`> 0` warmer, `< 0` cooler; default `0.0`). */
  warmth?: number;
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

export interface StageHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  /** Optional `GTAOPass` instance when `gtao: true` (null if GTAO was disabled at creation). */
  readonly gtaoPass: GTAOPass | null;
  /** Optional linear-HDR `DepthOfFieldPass` when `dof` is enabled. */
  readonly dofPass: DepthOfFieldPass | null;
  /** Optional post-tone-mapping `LutPass` when `lut` is enabled. */
  readonly lutPass: LutPass | null;
  /** Optional post-tone-mapping `opticalPass` when `optical` is enabled. */
  readonly opticalPass: ShaderPass | null;
  gltfLoader: GLTFLoader;
  readonly ktx2Loader: KTX2Loader;
  stats: StageStats;
  /** Toggle GTAO pass cleanly without rebuilding `composer`. */
  setGtaoEnabled(enabled: boolean): void;
  /** Enable/disable Depth of Field pass at runtime (lazily inserts pass if initially omitted). */
  setDofEnabled(enabled: boolean): void;
  /** Set Depth of Field focus distance (meters) or tracked 3D target. */
  setDofFocus(distanceOrTarget: number | THREE.Vector3 | THREE.Object3D | [number, number, number]): void;
  /** Update Depth of Field parameters at runtime. */
  setDofOptions(opts: Partial<DofPassOptions>): void;
  /** Set or clear 3D LUT color grading pass at runtime. */
  setLut(lut: LutPreset | THREE.Data3DTexture | null, intensity?: number): void;
  /** Update 3D LUT blend intensity in `[0, 1]`. */
  setLutIntensity(intensity: number): void;
  /** Render the full post-processed Hero frame at (width, height) either to screen (target=null) or into a WebGLRenderTarget. Updates stats cleanly across all passes. */
  renderHero(target?: THREE.WebGLRenderTarget | null, width?: number, height?: number): void;
  /** Deterministically step simulation & render a single frame at exact `timeSec` (pauses live `rAF` cleanly for headless cinema capture). */
  renderFrame(timeSec: number): void;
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
  maxDpr?: number;
  gtao?: boolean;
  gtaoScale?: number;
  bloom?: boolean;
  bloomThreshold?: number;
  bloomStrength?: number;
  bloomRadius?: number;
  /** Optional linear-HDR Depth of Field pass before `UnrealBloomPass` (default `false`). */
  dof?: boolean | DofPassOptions;
  /** Optional post-tone-mapping 3D LUT grading pass after `OutputPass` (default `false`). */
  lut?: boolean | LutPreset | LutPassOptions | THREE.Data3DTexture;
  /** Optional final cinema optical pass after `OutputPass` (luma-weighted grain, vignette, peripheral lateral chromatic aberration, saturation/contrast/warmth). */
  optical?: boolean | OpticalPassOptions;
  /** Path prefix for Basis Universal WASM transcoder (`basis_transcoder.{js,wasm}`, default `'./basis/'`). */
  ktx2TranscoderPath?: string;
  /** WebGL2 MSAA sample count for offscreen `EffectComposer` target (default `4` on WebGL2, `0` on WebGL1). */
  msaaSamples?: number;
  shadows?: boolean;
  toneMapping?: THREE.ToneMapping;
}

const SanitizeHDRShader = {
  name: 'StageblockSanitizeHDRShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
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
    varying vec2 vUv;

    float sanitizeChannel(float x) {
      // GLSL ES 1.00 / 3.00 portable NaN and +/-Inf check
      bool bad = !(x >= 0.0 || x < 0.0) || !(x > -65000.0 && x < 65000.0);
      return bad ? 0.0 : clamp(x, 0.0, 20.0);
    }

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      c.r = sanitizeChannel(c.r);
      c.g = sanitizeChannel(c.g);
      c.b = sanitizeChannel(c.b);
      c.a = !(c.a >= 0.0 || c.a < 0.0) ? 1.0 : clamp(c.a, 0.0, 1.0);
      gl_FragColor = c;
    }
  `,
};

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

const OpticalFinishShader = {
  name: 'StageblockOpticalPassShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGrain: { value: 0.028 },
    uVignette: { value: 0.24 },
    uChroma: { value: 0.0018 },
    uSaturation: { value: 1.0 },
    uContrast: { value: 1.0 },
    uWarmth: { value: 0.0 },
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
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uChroma;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uWarmth;
    varying vec2 vUv;

    float sbOpticalHash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Peripheral-only lateral chromatic aberration (zero center blur)
      float edgeMask = smoothstep(0.08, 0.45, r2);
      vec2 caShift = centered * (uChroma * edgeMask * 2.2);
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;
      if (uChroma > 0.00001 && edgeMask > 0.001) {
        col.r = texture2D(tDiffuse, clamp(vUv + caShift, vec2(0.001), vec2(0.999))).r;
        col.b = texture2D(tDiffuse, clamp(vUv - caShift, vec2(0.001), vec2(0.999))).b;
      }

      // Optional single-pass optical color grading (warmth, contrast, saturation)
      if (abs(uWarmth) > 0.0001) {
        col *= vec3(1.0 + uWarmth, 1.0 + uWarmth * 0.15, 1.0 - uWarmth);
      }
      if (abs(uContrast - 1.0) > 0.0001) {
        col = (col - 0.5) * uContrast + 0.5;
      }
      if (abs(uSaturation - 1.0) > 0.0001) {
        float gradeLuma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(gradeLuma), col, uSaturation);
      }
      col = clamp(col, 0.0, 1.0);

      // Natural cos^4-inspired optical vignette
      if (uVignette > 0.0001) {
        float vig = clamp(1.0 - r2 * (uVignette * 2.1), 0.35, 1.0);
        col *= vig;
      }

      // Luma-weighted silver-halide grain (strongest in midtones, quiet in crushed blacks & specular whites)
      if (uGrain > 0.0001) {
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float midtoneWeight = 4.0 * luma * (1.0 - luma);
        float n = sbOpticalHash(gl_FragCoord.xy + fract(uTime * 17.13) * 197.3) - 0.5;
        col += vec3(n * uGrain * (0.35 + 0.65 * midtoneWeight));
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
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
    renderer.getClearColor(this._savedClearColor);

    try {
      this.scene.background = null;
      this.scene.fog = null;
      this.scene.overrideMaterial = this._depthMaterial;

      renderer.setRenderTarget(depthTarget);
      renderer.autoClear = true;
      renderer.setClearColor(0xffffff, 1.0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, this.camera);
    } finally {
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

export class LutPass extends ShaderPass {
  private _lutTexture: THREE.Data3DTexture | null = null;
  private _ownsLutTexture = false;
  private readonly _fallbackLut: THREE.Data3DTexture;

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
  const maxDpr = opts.maxDpr ?? 2;
  const shadowsEnabled = opts.shadows ?? true;
  const gtaoEnabled = opts.gtao ?? true;
  const gtaoScale = THREE.MathUtils.clamp(opts.gtaoScale ?? 0.5, 0.25, 1.0);
  const bloomEnabled = opts.bloom ?? true;

  let { width: viewportWidth, height: viewportHeight } = readContainerSize(container);
  let currentDpr = Math.min(window.devicePixelRatio || 1, maxDpr);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = opts.toneMapping ?? THREE.AgXToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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

  // --- Multi-pass-safe telemetry accumulator ---
  const stats: StageStats = {
    drawCalls: 0,
    triangles: 0,
    passes: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    rafFrameMs: 16.67,
    cpuRenderMs: 0,
    avgFps: 60,
    p5Fps: 60,
  };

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
    stats.geometries = renderer.info.memory.geometries;
    stats.textures = renderer.info.memory.textures;
    stats.programs = renderer.info.programs ? renderer.info.programs.length : 0;
  }

  // --- NaN-Safe HDR EffectComposer Post Stack (with WebGL2 MSAA when available) ---
  const initialPixelW = Math.max(1, Math.round(viewportWidth * currentDpr));
  const initialPixelH = Math.max(1, Math.round(viewportHeight * currentDpr));
  const isWebGL2 = Boolean(renderer.capabilities.isWebGL2);
  const maxSamples = isWebGL2
    ? Math.max(0, (renderer.capabilities as { maxSamples?: number }).maxSamples ?? 4)
    : 0;
  const requestedSamples = opts.msaaSamples !== undefined ? Math.max(0, Math.round(opts.msaaSamples)) : 4;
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

  let gtaoPass: GTAOPass | null = null;
  if (gtaoEnabled) {
    const gtaoW = Math.max(1, Math.round(initialPixelW * gtaoScale));
    const gtaoH = Math.max(1, Math.round(initialPixelH * gtaoScale));
    gtaoPass = new GTAOPass(scene, camera, gtaoW, gtaoH);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.65;
    gtaoPass.updateGtaoMaterial({
      radius: 0.45,
      distanceExponent: 1.5,
      thickness: 1.0,
      distanceFallOff: 1.0,
      scale: 1.0,
      samples: 12,
    });
    gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      radiusExponent: 2,
      rings: 2,
      samples: 12,
    });

    // Keep GTAO at scaled resolution whenever composer resizes
    const rawGtaoSetSize = gtaoPass.setSize.bind(gtaoPass);
    gtaoPass.setSize = (w: number, h: number) => {
      rawGtaoSetSize(
        Math.max(1, Math.round(w * gtaoScale)),
        Math.max(1, Math.round(h * gtaoScale)),
      );
    };

    // Version-safe GTAO prepass filter (works across three@0.174..0.187+ without touching renamed overrideVisibility):
    // Hides excludeFromGtao subtrees, atmosphere, alpha-cutout foliage, and non-depth-writing transparent volumes.
    const rawGtaoRender = gtaoPass.render.bind(gtaoPass);
    gtaoPass.render = (ren, writeBuf, readBuf, deltaTime, maskActive) => {
      const hiddenForGtao: THREE.Object3D[] = [];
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

    composer.addPass(gtaoPass);
  }

  const sanitizePass = new ShaderPass(SanitizeHDRShader);
  composer.addPass(sanitizePass);

  let dofPass: DepthOfFieldPass | null = null;
  let pendingDofOpts: DofPassOptions =
    opts.dof && typeof opts.dof === 'object' ? { ...opts.dof } : {};

  function ensureDofPass(initialEnabled = true): DepthOfFieldPass {
    if (!dofPass) {
      dofPass = new DepthOfFieldPass(scene, camera, {
        ...pendingDofOpts,
        enabled: initialEnabled,
      });
      const sanitizeIdx = composer.passes.indexOf(sanitizePass);
      composer.insertPass(dofPass, sanitizeIdx >= 0 ? sanitizeIdx + 1 : 1);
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

  let bloomPass: UnrealBloomPass | null = null;
  if (bloomEnabled) {
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initialPixelW, initialPixelH),
      opts.bloomStrength ?? 0.22,
      opts.bloomRadius ?? 0.45,
      opts.bloomThreshold ?? 1.15,
    );
    composer.addPass(bloomPass);
  }

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let lutPass: LutPass | null = null;
  let pendingLutIntensity = 0.75;
  let lutLoadToken = 0;

  function ensureLutPass(): LutPass {
    if (!lutPass) {
      lutPass = new LutPass({ intensity: pendingLutIntensity });
      const outIdx = composer.passes.indexOf(outputPass);
      composer.insertPass(lutPass, outIdx >= 0 ? outIdx + 1 : composer.passes.length);
    }
    return lutPass;
  }

  if (opts.lut) {
    if (opts.lut === true) {
      lutPass = new LutPass({ preset: 'neutral', intensity: pendingLutIntensity });
      composer.addPass(lutPass);
    } else if (typeof opts.lut === 'string') {
      lutPass = new LutPass({ preset: opts.lut, intensity: pendingLutIntensity });
      composer.addPass(lutPass);
    } else if ((opts.lut as THREE.Data3DTexture).isData3DTexture) {
      lutPass = new LutPass({
        texture: opts.lut as THREE.Data3DTexture,
        intensity: pendingLutIntensity,
      });
      composer.addPass(lutPass);
    } else {
      const lutCfg = opts.lut as LutPassOptions;
      if (lutCfg.intensity !== undefined) {
        pendingLutIntensity = THREE.MathUtils.clamp(lutCfg.intensity, 0, 1);
      }
      if (lutCfg.enabled !== false) {
        lutPass = new LutPass(lutCfg);
        composer.addPass(lutPass);
        if (lutCfg.cubeUrl && !lutCfg.texture && !lutCfg.cubeText && !lutCfg.preset) {
          const reqToken = ++lutLoadToken;
          void loadCubeLut(lutCfg.cubeUrl)
            .then((tex) => {
              if (disposed || reqToken !== lutLoadToken || !lutPass) {
                tex.dispose();
                return;
              }
              lutPass.setLutTexture(tex, true);
              lutPass.enabled = true;
            })
            .catch(() => {
              // Ignore failed async LUT load on disposal or invalid URL
            });
        }
      }
    }
  }

  let opticalPass: ShaderPass | null = null;
  if (opts.optical) {
    const optCfg = typeof opts.optical === 'object' ? opts.optical : {};
    opticalPass = new ShaderPass(OpticalFinishShader);
    opticalPass.uniforms.uGrain.value = THREE.MathUtils.clamp(optCfg.grain ?? 0.028, 0, 0.25);
    opticalPass.uniforms.uVignette.value = THREE.MathUtils.clamp(optCfg.vignette ?? 0.24, 0, 1.0);
    opticalPass.uniforms.uChroma.value = THREE.MathUtils.clamp(optCfg.chroma ?? 0.0018, 0, 0.02);
    opticalPass.uniforms.uSaturation.value = THREE.MathUtils.clamp(optCfg.saturation ?? 1.0, 0, 2.5);
    opticalPass.uniforms.uContrast.value = THREE.MathUtils.clamp(optCfg.contrast ?? 1.0, 0.25, 2.5);
    opticalPass.uniforms.uWarmth.value = THREE.MathUtils.clamp(optCfg.warmth ?? 0.0, -0.25, 0.25);
    composer.addPass(opticalPass);
  }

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

      resetRenderAccumulators();
      const t0 = performance.now();
      composer.render(0);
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

  const frameWindowMs: number[] = [];
  let recordedFrames = 0;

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

    const dt = Math.min(Math.max(rawMs / 1000, 0), 0.1);
    const elapsed = (now - startTimestamp) / 1000;

    if (opticalPass) {
      opticalPass.uniforms.uTime.value = elapsed;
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
    const nextDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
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
    if (gtaoPass) {
      gtaoPass.enabled = enabled;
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
      if (lutPass) {
        lutPass.setLutTexture(null, false);
        lutPass.enabled = false;
      }
      return;
    }
    const pass = ensureLutPass();
    if (typeof lut === 'string') {
      pass.setLutTexture(createProceduralLutTexture(lut), true);
    } else {
      pass.setLutTexture(lut, false);
    }
    if (intensity !== undefined) {
      pass.intensity = pendingLutIntensity;
    }
    pass.enabled = true;
  }

  function setLutIntensity(intensity: number): void {
    if (disposed) return;
    pendingLutIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
    if (lutPass) {
      lutPass.intensity = pendingLutIntensity;
    }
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
      getStats: () => ({ ...stats }),
    };
  } else {
    stageWindow.__stageblock.renderFrame = renderFrame;
  }

  function start(): void {
    if (disposed || rafId !== null) return;
    lastTimestamp = 0;
    startTimestamp = 0;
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

    if (gtaoPass) {
      gtaoPass.dispose();
      const gtaoCompat = gtaoPass as unknown as {
        gtaoMaterial?: THREE.Material;
        blendMaterial?: THREE.Material;
      };
      gtaoCompat.gtaoMaterial?.dispose();
      gtaoCompat.blendMaterial?.dispose();
    }
    sanitizePass.dispose();
    if (dofPass) {
      dofPass.dispose();
    }
    if (bloomPass) {
      bloomPass.dispose();
    }
    outputPass.dispose();
    if (lutPass) {
      lutPass.dispose();
    }
    if (opticalPass) {
      opticalPass.dispose();
    }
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
    gtaoPass,
    get dofPass() {
      return dofPass;
    },
    get lutPass() {
      return lutPass;
    },
    opticalPass,
    gltfLoader,
    ktx2Loader,
    stats,
    setGtaoEnabled,
    setDofEnabled,
    setDofFocus,
    setDofOptions,
    setLut,
    setLutIntensity,
    renderHero,
    renderFrame,
    onTick,
    setRenderOverride,
    setCameraOverride,
    start,
    pause,
    dispose,
  };
}
