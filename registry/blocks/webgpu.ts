import * as THREE from 'three';
import {
  createStage,
  DEFAULT_MAX_DRAW_CALLS,
  DEFAULT_MIN_AVG_FPS,
  type CameraOverrideSpec,
  type StageHandle,
  type StageOptions,
  type StageStats,
} from './stage';
import type {
  AuditReport,
  BoxSummary,
  ExposureAudit,
  FloatingIssue,
  FramingAudit,
  LensMode,
  OverlapIssue,
  SceneBoundsSummary,
  StageblockGlobalAPI,
} from './lens';

export type WebGpuBackendKind = 'webgpu' | 'webgl2';

export interface WebGpuAdapterInfo {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

export interface WebGpuCapabilityReport {
  supported: boolean;
  reason: string;
  adapterInfo?: WebGpuAdapterInfo;
  hasWebGL2Fallback: boolean;
}

export interface NavigatorGpuLike {
  requestAdapter?: (opts?: {
    powerPreference?: 'high-performance' | 'low-power';
  }) => Promise<unknown>;
}

export interface NavigatorWithGpuLike {
  gpu?: NavigatorGpuLike | unknown;
}

export interface DetectWebGpuOptions {
  navigator?: NavigatorWithGpuLike;
  powerPreference?: 'high-performance' | 'low-power';
}

export interface TslTriplanarOptions {
  /** World-space texture tiling scale in repeats per meter (e.g. `0.5`). */
  scale: number;
  /** Blend sharpness exponent across X/Y/Z projections (default `4.0`). */
  sharpness?: number;
}

export interface TslHeightBandOptions {
  /** World-Y baseline in meters (e.g. water level or ground plane). */
  level: number;
  /** Height of the weathered/wet band above `level` in meters. */
  height: number;
  /** Tint color blended into the band (default `#2a2620`). */
  tint?: THREE.ColorRepresentation;
  /** Target roughness inside the band (default `0.16`). */
  roughness?: number;
  /** Softness of top transition in meters (default `0.35 * height`). */
  falloff?: number;
  /** Albedo darkening multiplier inside the band (default `0.58`). */
  darken?: number;
  /** Blend weight of `tint` over darkened albedo (default `0.4`). */
  tintStrength?: number;
}

export interface TslMacroVariationOptions {
  /** World-space FBM frequency in cycles per meter (default `0.14`). */
  scale?: number;
  /** Albedo modulation amplitude in `[0, 1]` (default `0.18`). */
  strength?: number;
  /** Roughness modulation amplitude (default `strength * 0.45`). */
  roughnessJitter?: number;
}

export interface TslGroundContactAoOptions {
  /** World-Y ground/deck plane elevation in meters. */
  groundY: number;
  /** Vertical falloff height in meters (default `0.45`). */
  height?: number;
  /** Peak ambient occlusion darkening strength `[0, 0.85]` at `worldY == groundY` (default `0.52`). */
  strength?: number;
}

export interface TslEdgeWearOptions {
  /** Edge highlight/patina strength `[0, 0.5]` (default `0.18`). */
  strength?: number;
  /** Roughness reduction on worn edges (default `0.14`). */
  roughnessReduction?: number;
  /** Optional worn-edge tint (default `#d9d4c8`). */
  tint?: THREE.ColorRepresentation;
}

export interface TslRainStreaksOptions {
  /** Vertical mineral / rainwater streak intensity `[0, 0.65]` (default `0.22`). */
  strength?: number;
  /** Horizontal streak frequency in cycles per meter (default `2.6`). */
  scale?: number;
  /** Rainwater/rust streak tint (default `#4b3d30`). */
  tint?: THREE.ColorRepresentation;
}

export interface TslSunBleachOptions {
  /** Upward-facing UV sun-bleach / salt-chalk fade intensity `[0, 0.65]` (default `0.18`). */
  strength?: number;
  /** Bleached dusty/sun-faded tint (default `#d8d2c6`). */
  tint?: THREE.ColorRepresentation;
  /** Extra matte roughness added on bleached surfaces (default `0.12`). */
  roughnessBoost?: number;
}

export interface TslAerialMistOptions {
  /** Enable distance/height aerial perspective mist (default `true` when object provided). */
  enabled?: boolean;
  /** Mist horizon color (default `#c8d8e8`). */
  color?: THREE.ColorRepresentation;
  /** Exponential distance density (default `0.008`). */
  density?: number;
  /** Distance (meters) where mist begins ramping in (default `18`). */
  startDistance?: number;
  /** Height attenuation falloff scale in meters (default `24`). */
  heightFalloff?: number;
  /** World-Y base altitude for height fog density (default `0`). */
  baseHeight?: number;
  /** Maximum mist blend factor `[0, 1]` (default `0.85`). */
  maxOpacity?: number;
}

export interface TslPbrMaterialOptions {
  /** Base albedo color (default `0xc8c2b8`). */
  color?: THREE.ColorRepresentation;
  /** Tint applied to upward-facing weathered/mossy surfaces (default `0x5a7048`). */
  slopeTint?: THREE.ColorRepresentation;
  /** Strength of slope/height weathering blend in `[0, 1]` (default `0.45`). */
  weatheringStrength?: number;
  /** Minimum world-Y height where weathering ramps in (default `-2`). */
  weatheringMinHeight?: number;
  /** Maximum world-Y height where weathering reaches full strength (default `18`). */
  weatheringMaxHeight?: number;
  /** Minimum upward normal Y threshold for slope accumulation (default `0.35`). */
  slopeMin?: number;
  /** Maximum upward normal Y threshold for slope accumulation (default `0.85`). */
  slopeMax?: number;
  /** Base PBR roughness in `[0.04, 1]` (default `0.72`). */
  roughness?: number;
  /** Additional roughness added on weathered areas (default `0.18`). */
  weatheredRoughnessBoost?: number;
  /** Base PBR metalness in `[0, 1]` (default `0.05`). */
  metalness?: number;
  /** Optional base color texture map. */
  map?: THREE.Texture | null;
  /** Optional normal map. */
  normalMap?: THREE.Texture | null;
  /** Optional roughness map. */
  roughnessMap?: THREE.Texture | null;
  /** Optional ambient occlusion map. */
  aoMap?: THREE.Texture | null;
  /** Optional world-space 3-axis triplanar texture projection. */
  triplanar?: TslTriplanarOptions;
  /** Optional height-band wetness / capillary darkening / splash band. */
  heightBand?: TslHeightBandOptions;
  /** Optional 3D procedural value-noise FBM macro breakup. */
  macroVariation?: TslMacroVariationOptions;
  /** Optional analytical ground-contact crevice AO darkening near `groundY`. */
  groundContactAo?: TslGroundContactAoOptions;
  /** Optional curvature / grazing edge wear patina. */
  edgeWear?: TslEdgeWearOptions;
  /** Optional vertical rainwater / mineral drip streaks on vertical faces. */
  rainStreaks?: TslRainStreaksOptions;
  /** Optional upward-facing UV sun-bleaching & salt chalking patina. */
  sunBleach?: TslSunBleachOptions;
  /** Optional upward-facing FBM rain puddle wetness darkening and glossiness. */
  puddles?: TslPuddleWetnessOptions;
  /** Optional aerial perspective distance & height mist coupling. */
  aerialMist?: TslAerialMistOptions;
  /** Construct `MeshPhysicalNodeMaterial` instead of `MeshStandardNodeMaterial`. */
  physical?: boolean;
  clearcoat?: number;
  clearcoatRoughness?: number;
  ior?: number;
  transmission?: number;
  thickness?: number;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  name?: string;
}

export interface TslMaterialResult {
  material: THREE.Material;
  isPhysical: boolean;
  uniforms: {
    baseColor: { value: THREE.Color };
    slopeTint: { value: THREE.Color };
    weatheringStrength: { value: number };
    baseRoughness: { value: number };
    aerialMistColor?: { value: THREE.Color };
    aerialMistDensity?: { value: number };
  };
  /** Names of active TSL weathering features compiled into this material graph. */
  features?: string[];
  setSlopeTint(tint: THREE.ColorRepresentation): void;
  setWeatheringStrength(strength: number): void;
  setAerialMist?(opts: Partial<Pick<TslAerialMistOptions, 'color' | 'density'>>): void;
  dispose(): void;
}

export interface TslPostProcessingBloomOptions {
  enabled?: boolean;
  /** Bloom intensity multiplier (default `0.35`). */
  strength?: number;
  /** Bloom kernel radius (default `0.4`). */
  radius?: number;
  /** Luminance threshold for bloom extraction (default `0.85`). */
  threshold?: number;
}

export interface TslPostProcessingGradingOptions {
  /** Contrast multiplier around mid-gray `0.5` (default `1.0`). */
  contrast?: number;
  /** Saturation multiplier (`0` = grayscale, `1` = neutral, default `1.0`). */
  saturation?: number;
  /** Color lift/tint multiplier (default `#ffffff`). */
  tint?: THREE.ColorRepresentation;
  /** Warm/cool temperature shift in `[-1, 1]` (default `0`). */
  temperature?: number;
}

export interface TslPostProcessingOptions {
  /** Linear exposure multiplier applied in post (default `1.0`). */
  exposure?: number;
  /** Vignette darkening intensity `[0, 1]` (default `0`). */
  vignette?: number;
  /** Vignette falloff smoothness `[0.1, 1]` (default `0.45`). */
  vignetteSmoothness?: number;
  /** Optional TSL bloom configuration (`true` uses calibrated defaults). */
  bloom?: boolean | TslPostProcessingBloomOptions;
  /** Optional color grading controls. */
  grading?: TslPostProcessingGradingOptions;
}

export interface TslPostProcessingHandle {
  postProcessing: WebGpuPostProcessingLike;
  /** Active stages wired into the TSL output graph (e.g. `['pass', 'bloom', 'exposure', 'grading', 'vignette']`). */
  stages: string[];
  /** Whether a clean fallback to plain `pass(scene, camera)` occurred. */
  usedFallback: boolean;
  setExposure(exposure: number): void;
  setVignette(vignette: number): void;
  setBloomStrength(strength: number): void;
  render(): void;
  renderAsync(): Promise<void>;
  dispose(): void;
}

export interface WebGpuRendererLike {
  domElement?: HTMLCanvasElement;
  toneMapping?: THREE.ToneMapping;
  toneMappingExposure?: number;
  outputColorSpace?: string;
  shadowMap?: {
    enabled: boolean;
    type: THREE.ShadowMapType;
  };
  info?: {
    render?: {
      calls?: number;
      triangles?: number;
    };
    memory?: {
      geometries?: number;
      textures?: number;
    };
  };
  init?: () => Promise<unknown>;
  setPixelRatio?: (value: number) => void;
  setSize?: (width: number, height: number, updateStyle?: boolean) => void;
  setRenderTarget?: (target: THREE.WebGLRenderTarget | null) => void;
  getRenderTarget?: () => THREE.WebGLRenderTarget | null;
  render?: (scene: THREE.Scene, camera: THREE.Camera) => unknown;
  renderAsync?: (scene: THREE.Scene, camera: THREE.Camera) => Promise<void>;
  dispose?: () => void;
}

export interface WebGpuPostProcessingLike {
  outputNode: unknown;
  render?: () => unknown;
  renderAsync?: () => Promise<void>;
  dispose?: () => void;
}

export interface WebGpuStageHandle {
  backend: WebGpuBackendKind;
  renderer: WebGpuRendererLike | THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  stats: StageStats;
  capability: WebGpuCapabilityReport;
  webglStage?: StageHandle;
  postProcessing?: WebGpuPostProcessingLike | null;
  renderHero(
    target?: THREE.WebGLRenderTarget | null,
    width?: number,
    height?: number,
  ): void;
  renderFrame(timeSec: number): void;
  onTick(fn: (dt: number, elapsed: number) => void): () => void;
  setRenderOverride(fn: ((dt: number, elapsed: number) => void) | null): void;
  setCameraOverride(override: CameraOverrideSpec | null): void;
  start(): void;
  pause(): void;
  dispose(): void;
}

export interface WebGpuStageOptions extends StageOptions {
  /** Fall back to WebGL2 when WebGPU is unavailable (default `true`). */
  fallbackToWebGL?: boolean;
  /**
   * Fallback mode when WebGPU is unavailable:
   * - `'webgl-stage'` (default): delegates to Stageblock `createStage(opts)` (`EffectComposer` + WebGL2).
   * - `'three-webgl-backend'`: uses `new WebGPURenderer({ forceWebGL: true })`.
   */
  fallbackMode?: 'webgl-stage' | 'three-webgl-backend';
  /** Force attempting `WebGPURenderer` even if capability check returned false (default `false`). */
  forceWebGpu?: boolean;
  /** Adapter power preference (default `'high-performance'`). */
  powerPreference?: 'high-performance' | 'low-power';
  /** Antialias for `WebGPURenderer` (default `true`). */
  antialias?: boolean;
  /** Enable `PostProcessing` / `RenderPipeline` + `pass(scene, camera)` on WebGPU (default `true`; pass options object for bloom/exposure/grading/vignette). */
  postProcessing?: boolean | TslPostProcessingOptions;
  /** Optional navigator override for capability detection (useful in unit tests). */
  navigator?: NavigatorWithGpuLike;
  /** Optional pre-computed capability report. */
  capability?: WebGpuCapabilityReport;
  /** Optional WebGL stage factory override (defaults to `createStage`). */
  createWebGLStage?: (opts: StageOptions) => StageHandle;
}

export interface ForwardStageOptions extends WebGpuStageOptions {
  /** Opt into WebGPU + TSL path when available (also activated via `?renderer=webgpu`). */
  preferWebGpu?: boolean;
  /** Optional query string override (defaults to `window.location.search`). */
  locationSearch?: string;
}

export interface ForwardStageResult {
  backend: WebGpuBackendKind;
  stage: WebGpuStageHandle;
  capability: WebGpuCapabilityReport;
}

export interface WebGpuDirectorOptions {
  heroRoot?: THREE.Object3D;
  defaultMode?: LensMode | null;
  maxDrawCalls?: number;
  minAvgFps?: number;
  /** Optional window override for non-DOM test environments. */
  window?: { __stageblock?: StageblockGlobalAPI };
}

// Structural shapes for dynamic `three/webgpu` & `three/tsl` imports so
// compilation remains resilient across `three@0.174.0` through `three@latest`.
interface TslNodeLike {
  x: TslNodeLike;
  y: TslNodeLike;
  z: TslNodeLike;
  a: TslNodeLike;
  xy: TslNodeLike;
  xz: TslNodeLike;
  zy: TslNodeLike;
  rgb: TslNodeLike;
  mul(other: unknown): TslNodeLike;
  add(other: unknown): TslNodeLike;
  sub(other: unknown): TslNodeLike;
  div(other: unknown): TslNodeLike;
  max(other: unknown): TslNodeLike;
  min(other: unknown): TslNodeLike;
  pow(other: unknown): TslNodeLike;
  abs(): TslNodeLike;
  clamp(min: unknown, max: unknown): TslNodeLike;
  normalize?(): TslNodeLike;
}

interface TslUniformLike<T> {
  value: T;
}

interface TslBloomNodeLike extends TslNodeLike {
  strength?: TslUniformLike<number>;
}

type TslBloomFnLike = (
  node: unknown,
  strength?: number,
  radius?: number,
  threshold?: number,
) => TslBloomNodeLike;

interface TslModuleLike {
  Fn: (cb: () => TslNodeLike) => () => TslNodeLike;
  positionWorld: TslNodeLike;
  normalWorld: TslNodeLike;
  normalView?: TslNodeLike;
  positionViewDirection?: TslNodeLike;
  diffuseColor?: TslNodeLike;
  cameraPosition?: TslNodeLike;
  cameraViewMatrix?: TslNodeLike;
  transformDirection?: (dir: unknown, matrix: unknown) => TslNodeLike;
  screenUV?: TslNodeLike;
  smoothstep: (edge0: unknown, edge1: unknown, x: unknown) => TslNodeLike;
  mix: (x: unknown, y: unknown, a: unknown) => TslNodeLike;
  color: (c: THREE.ColorRepresentation) => TslNodeLike;
  float: (v: number) => TslNodeLike;
  vec2?: (x: unknown, y: unknown) => TslNodeLike;
  vec3?: (x: unknown, y: unknown, z: unknown) => TslNodeLike;
  vec4?: (x: unknown, y?: unknown, z?: unknown, w?: unknown) => TslNodeLike;
  uniform: <T>(value: T) => TslUniformLike<T> & TslNodeLike;
  texture?: (tex: THREE.Texture, uv?: unknown) => TslNodeLike;
  abs?: (x: unknown) => TslNodeLike;
  pow?: (x: unknown, y: unknown) => TslNodeLike;
  max?: (x: unknown, y: unknown) => TslNodeLike;
  min?: (x: unknown, y: unknown) => TslNodeLike;
  floor?: (x: unknown) => TslNodeLike;
  fract?: (x: unknown) => TslNodeLike;
  dot?: (a: unknown, b: unknown) => TslNodeLike;
  exp?: (x: unknown) => TslNodeLike;
  length?: (x: unknown) => TslNodeLike;
  normalize?: (x: unknown) => TslNodeLike;
  fwidth?: (x: unknown) => TslNodeLike;
  mx_noise_float?: (p: unknown) => TslNodeLike;
  normalMap?: (tex: unknown, scale?: unknown) => TslNodeLike;
  bloom?: TslBloomFnLike;
  pass?: (
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) => {
    getTextureNode?: (name?: string) => unknown;
  };
}

interface NodeMaterialLike extends THREE.Material {
  colorNode: unknown;
  roughnessNode: unknown;
  normalNode?: unknown;
  aoNode?: unknown;
  emissiveNode?: unknown;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
  aoMap?: THREE.Texture | null;
  lightingModel?: unknown;
  setupLightingModel?: (...args: unknown[]) => unknown;
}

interface PhysicalLightingModelLike {
  direct?(input: Record<string, unknown>, builder: unknown): void;
  indirect?(builder: unknown): void;
  indirectSpecular?(builder: unknown): void;
}

interface WebGpuModuleLike {
  WebGPURenderer: new (params?: {
    antialias?: boolean;
    powerPreference?: 'high-performance' | 'low-power';
    forceWebGL?: boolean;
  }) => WebGpuRendererLike;
  MeshStandardNodeMaterial: new (params?: Record<string, unknown>) => NodeMaterialLike;
  MeshPhysicalNodeMaterial: new (params?: Record<string, unknown>) => NodeMaterialLike;
  PhysicalLightingModel?: new (...args: unknown[]) => PhysicalLightingModelLike;
  LightingModel?: new (...args: unknown[]) => PhysicalLightingModelLike;
  PostProcessing?: new (
    renderer: WebGpuRendererLike,
    outputNode?: unknown,
  ) => WebGpuPostProcessingLike;
  RenderPipeline?: new (
    renderer: WebGpuRendererLike,
    outputNode?: unknown,
  ) => WebGpuPostProcessingLike;
}

const ROLLING_WINDOW = 90;
const WARMUP_FRAMES = 10;
const SKY_RADIUS_THRESHOLD = 120;
const FLOATING_GAP_THRESHOLD = 0.02;
const OVERLAP_DEPTH_THRESHOLD = 0.03;
const VALID_LENS_MODES = new Set<LensMode>(['sheet', 'clay', 'ortho', 'bounds', 'hud', 'compare']);

const ROLE_COLORS: Record<string, number> = {
  hero: 0x38bdf8,
  support: 0x4ade80,
  prop: 0xfacc15,
  foliage: 0xa3e635,
  terrain: 0x94a3b8,
  water: 0x60a5fa,
  collider: 0xf87171,
  atmosphere: 0xc084fc,
};

function ensureTslRepeatWrapping(tex: THREE.Texture | null | undefined): void {
  if (!tex) return;
  if (tex.wrapS !== THREE.RepeatWrapping || tex.wrapT !== THREE.RepeatWrapping) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (tex.image) {
      tex.needsUpdate = true;
    }
  }
}

function tslNormalize(tsl: TslModuleLike, v: TslNodeLike): TslNodeLike {
  if (typeof tsl.normalize === 'function') return tsl.normalize(v);
  if (typeof v.normalize === 'function') return v.normalize();
  return v;
}

function tslAbs(tsl: TslModuleLike, v: TslNodeLike): TslNodeLike {
  return typeof tsl.abs === 'function' ? tsl.abs(v) : v.abs();
}

function buildTslValueNoise3(tsl: TslModuleLike): (p: TslNodeLike) => TslNodeLike {
  const hasPureOps =
    typeof tsl.floor === 'function' &&
    typeof tsl.fract === 'function' &&
    typeof tsl.dot === 'function' &&
    typeof tsl.vec3 === 'function';

  if (!hasPureOps) {
    if (typeof tsl.mx_noise_float === 'function') {
      return (p) => tsl.mx_noise_float!(p).mul(0.5).add(0.5).clamp(0, 1);
    }
    return () => tsl.float(0.5);
  }

  const hash31 = (p: TslNodeLike): TslNodeLike => {
    const p1 = tsl.fract!(p.mul(0.1031));
    const p1Yzx = tsl.vec3!(p1.y, p1.z, p1.x).add(33.33);
    const p2 = p1.add(tsl.dot!(p1, p1Yzx));
    return tsl.fract!(p2.x.add(p2.y).mul(p2.z));
  };

  return (p: TslNodeLike): TslNodeLike => {
    const i = tsl.floor!(p);
    const fRaw = tsl.fract!(p);
    const f = fRaw.mul(fRaw).mul(tsl.vec3!(3.0, 3.0, 3.0).sub(fRaw.mul(2.0)));
    const n000 = hash31(i);
    const n100 = hash31(i.add(tsl.vec3!(1, 0, 0)));
    const n010 = hash31(i.add(tsl.vec3!(0, 1, 0)));
    const n110 = hash31(i.add(tsl.vec3!(1, 1, 0)));
    const n001 = hash31(i.add(tsl.vec3!(0, 0, 1)));
    const n101 = hash31(i.add(tsl.vec3!(1, 0, 1)));
    const n011 = hash31(i.add(tsl.vec3!(0, 1, 1)));
    const n111 = hash31(i.add(tsl.vec3!(1, 1, 1)));
    const nx00 = tsl.mix(n000, n100, f.x);
    const nx10 = tsl.mix(n010, n110, f.x);
    const nx01 = tsl.mix(n001, n101, f.x);
    const nx11 = tsl.mix(n011, n111, f.x);
    const nxy0 = tsl.mix(nx00, nx10, f.y);
    const nxy1 = tsl.mix(nx01, nx11, f.y);
    return tsl.mix(nxy0, nxy1, f.z);
  };
}

function buildTslFbm3Fast(
  tsl: TslModuleLike,
  noise3: (p: TslNodeLike) => TslNodeLike,
): (p: TslNodeLike) => TslNodeLike {
  return (p: TslNodeLike): TslNodeLike => {
    const v0 = noise3(p);
    const offset =
      typeof tsl.vec3 === 'function' ? tsl.vec3(17.1, 31.7, 11.3) : tsl.float(17.1);
    const v1 = noise3(p.mul(2.03).add(offset));
    return v0.mul(0.6667).add(v1.mul(0.3333));
  };
}

function detectWebGL2Support(): boolean {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    if (!canvas || typeof canvas.getContext !== 'function') return false;
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function readContainerSize(container?: HTMLElement): { width: number; height: number } {
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 720;
  if (
    !container ||
    (typeof document !== 'undefined' &&
      (container === document.body || container === document.documentElement))
  ) {
    return {
      width: Math.max(1, winW || 1280),
      height: Math.max(1, winH || 720),
    };
  }
  return {
    width: Math.max(1, container.clientWidth || winW || 1280),
    height: Math.max(1, container.clientHeight || winH || 720),
  };
}

function extractAdapterInfo(raw: unknown): WebGpuAdapterInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: WebGpuAdapterInfo = {};
  if (typeof obj.vendor === 'string' && obj.vendor.length > 0) out.vendor = obj.vendor;
  if (typeof obj.architecture === 'string' && obj.architecture.length > 0) {
    out.architecture = obj.architecture;
  }
  if (typeof obj.device === 'string' && obj.device.length > 0) out.device = obj.device;
  if (typeof obj.description === 'string' && obj.description.length > 0) {
    out.description = obj.description;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Synchronous check for whether `navigator.gpu.requestAdapter` is exposed.
 */
export function isWebGpuBrowserApiAvailable(nav?: NavigatorWithGpuLike): boolean {
  const target =
    nav ?? (typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithGpuLike) : undefined);
  if (!target || typeof target !== 'object') return false;
  const gpu = target.gpu as NavigatorGpuLike | undefined;
  return Boolean(gpu && typeof gpu === 'object' && typeof gpu.requestAdapter === 'function');
}

/**
 * Safely probe WebGPU adapter availability and WebGL2 fallback support.
 * Never throws when `navigator` is absent or `requestAdapter()` rejects.
 */
export async function detectWebGpuCapability(
  opts: DetectWebGpuOptions = {},
): Promise<WebGpuCapabilityReport> {
  const hasWebGL2Fallback = detectWebGL2Support();
  const nav =
    opts.navigator ??
    (typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithGpuLike) : undefined);

  if (!isWebGpuBrowserApiAvailable(nav)) {
    return {
      supported: false,
      reason: 'navigator.gpu API is not available in this environment',
      hasWebGL2Fallback,
    };
  }

  const gpu = nav!.gpu as NavigatorGpuLike;
  let adapter: unknown;
  try {
    adapter = await gpu.requestAdapter!(
      opts.powerPreference ? { powerPreference: opts.powerPreference } : undefined,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      supported: false,
      reason: `WebGPU requestAdapter failed: ${msg}`,
      hasWebGL2Fallback,
    };
  }

  if (!adapter || typeof adapter !== 'object') {
    return {
      supported: false,
      reason: 'WebGPU requestAdapter returned null (no compatible GPU adapter)',
      hasWebGL2Fallback,
    };
  }

  const adapterObj = adapter as {
    info?: unknown;
    requestAdapterInfo?: () => Promise<unknown>;
  };

  let adapterInfo = extractAdapterInfo(adapterObj.info);
  if (!adapterInfo && typeof adapterObj.requestAdapterInfo === 'function') {
    try {
      const requested = await adapterObj.requestAdapterInfo();
      adapterInfo = extractAdapterInfo(requested);
    } catch {
      // Optional adapter info probe failure should never mark WebGPU unsupported
    }
  }

  return {
    supported: true,
    reason: 'WebGPU adapter available',
    ...(adapterInfo ? { adapterInfo } : {}),
    hasWebGL2Fallback,
  };
}

/**
 * Construct a TSL-driven `MeshStandardNodeMaterial` or `MeshPhysicalNodeMaterial`
 * with full Stageblock weathering parity (`triplanar`, `heightBand`, `macroVariation`,
 * `groundContactAo`, `edgeWear`, `rainStreaks`, `sunBleach`, `aerialMist`, plus
 * world-space slope & elevation blending) and runtime uniform setters.
 * Lazily imports `three/webgpu` and `three/tsl` so WebGL2/Node CPU paths pay zero cost.
 */
export async function createTslPbrMaterial(
  opts: TslPbrMaterialOptions = {},
): Promise<TslMaterialResult> {
  const [webgpuRaw, tslRaw] = await Promise.all([
    import('three/webgpu'),
    import('three/tsl'),
  ]);
  const webgpu = webgpuRaw as unknown as WebGpuModuleLike;
  const tsl = tslRaw as unknown as TslModuleLike;

  const clampFinite = (
    v: number | undefined,
    fallback: number,
    min: number,
    max: number,
  ): number => THREE.MathUtils.clamp(v !== undefined && Number.isFinite(v) ? v : fallback, min, max);

  const baseColor = new THREE.Color(opts.color ?? 0xc8c2b8);
  const slopeTint = new THREE.Color(opts.slopeTint ?? 0x5a7048);
  const weatheringStrength = clampFinite(opts.weatheringStrength, 0.45, 0, 1);
  const baseRoughness = clampFinite(opts.roughness, 0.72, 0.04, 1);
  const weatheredBoost = clampFinite(opts.weatheredRoughnessBoost, 0.18, 0, 0.96);
  const metalness = clampFinite(opts.metalness, 0.05, 0, 1);
  const slopeMin = Number.isFinite(opts.slopeMin) ? opts.slopeMin! : 0.35;
  const slopeMax = Math.max(
    slopeMin + 0.01,
    Number.isFinite(opts.slopeMax) ? opts.slopeMax! : 0.85,
  );
  const minHeight = Number.isFinite(opts.weatheringMinHeight) ? opts.weatheringMinHeight! : -2;
  const maxHeight = Math.max(
    minHeight + 0.01,
    Number.isFinite(opts.weatheringMaxHeight) ? opts.weatheringMaxHeight! : 18,
  );

  const hasTriplanar = Boolean(opts.triplanar);
  const hasHeightBand = Boolean(opts.heightBand);
  const hasMacro = Boolean(opts.macroVariation);
  const hasGroundContactAo = Boolean(opts.groundContactAo);
  const hasEdgeWear = Boolean(opts.edgeWear);
  const hasRainStreaks = Boolean(opts.rainStreaks);
  const hasSunBleach = Boolean(opts.sunBleach);
  const hasPuddles = Boolean(opts.puddles);
  const hasAerialMist = Boolean(opts.aerialMist && opts.aerialMist.enabled !== false);

  if (hasTriplanar) {
    ensureTslRepeatWrapping(opts.map);
    ensureTslRepeatWrapping(opts.normalMap);
    ensureTslRepeatWrapping(opts.roughnessMap);
    ensureTslRepeatWrapping(opts.aoMap);
  }

  const features: string[] = ['slope'];
  if (hasTriplanar) features.push('triplanar');
  if (hasHeightBand) features.push('heightBand');
  if (hasMacro) features.push('macroVariation');
  if (hasGroundContactAo) features.push('groundContactAo');
  if (hasEdgeWear) features.push('edgeWear');
  if (hasRainStreaks) features.push('rainStreaks');
  if (hasSunBleach) features.push('sunBleach');
  if (hasPuddles) features.push('puddles');
  if (hasAerialMist) features.push('aerialMist');

  const uBaseColor = tsl.uniform(baseColor);
  const uSlopeTint = tsl.uniform(slopeTint);
  const uWeatheringStrength = tsl.uniform(weatheringStrength);
  const uBaseRoughness = tsl.uniform(baseRoughness);
  const uWeatheredBoost = tsl.uniform(weatheredBoost);

  const uTriScale = opts.triplanar
    ? tsl.uniform(Math.max(opts.triplanar.scale, 1e-4))
    : null;
  const uTriSharpness = opts.triplanar
    ? tsl.uniform(Math.max(opts.triplanar.sharpness ?? 4.0, 0.5))
    : null;

  const bandHeightVal = opts.heightBand ? Math.max(opts.heightBand.height, 0.01) : 1.0;
  const uBandLevel = opts.heightBand ? tsl.uniform(opts.heightBand.level) : null;
  const uBandHeight = opts.heightBand ? tsl.uniform(bandHeightVal) : null;
  const uBandFalloff = opts.heightBand
    ? tsl.uniform(Math.max(opts.heightBand.falloff ?? bandHeightVal * 0.35, 0.005))
    : null;
  const uBandTint = opts.heightBand
    ? tsl.uniform(new THREE.Color(opts.heightBand.tint ?? '#2a2620'))
    : null;
  const uBandRoughness = opts.heightBand
    ? tsl.uniform(clampFinite(opts.heightBand.roughness, 0.16, 0.04, 1.0))
    : null;
  const uBandDarken = opts.heightBand
    ? tsl.uniform(clampFinite(opts.heightBand.darken, 0.58, 0.05, 2.0))
    : null;
  const uBandTintStrength = opts.heightBand
    ? tsl.uniform(clampFinite(opts.heightBand.tintStrength, 0.4, 0.0, 1.0))
    : null;

  const macroStrVal = opts.macroVariation
    ? clampFinite(opts.macroVariation.strength, 0.18, 0, 1)
    : 0;
  const uMacroScale = opts.macroVariation
    ? tsl.uniform(Math.max(opts.macroVariation.scale ?? 0.14, 1e-4))
    : null;
  const uMacroStrength = opts.macroVariation ? tsl.uniform(macroStrVal) : null;
  const uMacroRoughJitter = opts.macroVariation
    ? tsl.uniform(clampFinite(opts.macroVariation.roughnessJitter, macroStrVal * 0.45, 0, 0.6))
    : null;

  const uGroundAoY = opts.groundContactAo ? tsl.uniform(opts.groundContactAo.groundY) : null;
  const uGroundAoHeight = opts.groundContactAo
    ? tsl.uniform(Math.max(0.05, opts.groundContactAo.height ?? 0.45))
    : null;
  const uGroundAoStrength = opts.groundContactAo
    ? tsl.uniform(clampFinite(opts.groundContactAo.strength, 0.52, 0, 0.85))
    : null;

  const uEdgeWearStrength = opts.edgeWear
    ? tsl.uniform(clampFinite(opts.edgeWear.strength, 0.18, 0, 0.5))
    : null;
  const uEdgeWearRoughRed = opts.edgeWear
    ? tsl.uniform(clampFinite(opts.edgeWear.roughnessReduction, 0.14, 0, 0.5))
    : null;
  const uEdgeWearTint = opts.edgeWear
    ? tsl.uniform(new THREE.Color(opts.edgeWear.tint ?? '#d9d4c8'))
    : null;

  const uRainStrength = opts.rainStreaks
    ? tsl.uniform(clampFinite(opts.rainStreaks.strength, 0.22, 0, 0.65))
    : null;
  const uRainScale = opts.rainStreaks
    ? tsl.uniform(Math.max(0.2, opts.rainStreaks.scale ?? 2.6))
    : null;
  const uRainTint = opts.rainStreaks
    ? tsl.uniform(new THREE.Color(opts.rainStreaks.tint ?? '#4b3d30'))
    : null;

  const uBleachStrength = opts.sunBleach
    ? tsl.uniform(clampFinite(opts.sunBleach.strength, 0.18, 0, 0.65))
    : null;
  const uBleachTint = opts.sunBleach
    ? tsl.uniform(new THREE.Color(opts.sunBleach.tint ?? '#d8d2c6'))
    : null;
  const uBleachRough = opts.sunBleach
    ? tsl.uniform(clampFinite(opts.sunBleach.roughnessBoost, 0.12, 0, 0.45))
    : null;

  const uPuddleCoverage = opts.puddles
    ? tsl.uniform(clampFinite(opts.puddles.coverage, 0.42, 0, 1))
    : null;
  const uPuddleScale = opts.puddles
    ? tsl.uniform(Math.max(0.02, opts.puddles.scale ?? 0.28))
    : null;
  const uPuddleRough = opts.puddles
    ? tsl.uniform(clampFinite(opts.puddles.roughness, 0.06, 0.03, 0.25))
    : null;
  const uPuddleDarken = opts.puddles
    ? tsl.uniform(clampFinite(opts.puddles.darkening, 0.55, 0.25, 1.0))
    : null;

  const uMistColor = hasAerialMist
    ? tsl.uniform(new THREE.Color(opts.aerialMist!.color ?? '#c8d8e8'))
    : null;
  const uMistDensity = hasAerialMist
    ? tsl.uniform(clampFinite(opts.aerialMist!.density, 0.008, 0, 0.5))
    : null;
  const uMistStart = hasAerialMist
    ? tsl.uniform(Math.max(0, opts.aerialMist!.startDistance ?? 18))
    : null;
  const uMistHeightFalloff = hasAerialMist
    ? tsl.uniform(Math.max(0.5, opts.aerialMist!.heightFalloff ?? 24))
    : null;
  const uMistBaseHeight = hasAerialMist
    ? tsl.uniform(opts.aerialMist!.baseHeight ?? 0)
    : null;
  const uMistMaxOpacity = hasAerialMist
    ? tsl.uniform(clampFinite(opts.aerialMist!.maxOpacity, 0.85, 0, 1))
    : null;

  const noise3 = buildTslValueNoise3(tsl);
  const fbm3Fast = buildTslFbm3Fast(tsl, noise3);

  const computeTriplanarWeights = (normW: TslNodeLike): TslNodeLike => {
    const sharp = uTriSharpness ?? tsl.float(4.0);
    const nAbs = tslAbs(tsl, normW).max(0.0001);
    const wPow =
      typeof tsl.pow === 'function' && typeof tsl.vec3 === 'function'
        ? tsl.pow(nAbs, tsl.vec3(sharp, sharp, sharp))
        : nAbs.pow(sharp);
    const wSum = wPow.x.add(wPow.y).add(wPow.z).max(0.0001);
    return wPow.div(wSum);
  };

  const sampleTextureSmart = (tex: THREE.Texture): TslNodeLike => {
    if (typeof tsl.texture !== 'function') {
      return tsl.color(0xffffff);
    }
    if (!hasTriplanar || !uTriScale) {
      return tsl.texture(tex);
    }
    const posW = tsl.positionWorld;
    const normW = tslNormalize(tsl, tsl.normalWorld);
    const weights = computeTriplanarWeights(normW);
    const uvX =
      typeof tsl.vec2 === 'function'
        ? tsl.vec2(posW.z, posW.y).mul(uTriScale)
        : posW.zy.mul(uTriScale);
    const uvY =
      typeof tsl.vec2 === 'function'
        ? tsl.vec2(posW.x, posW.z).mul(uTriScale)
        : posW.xz.mul(uTriScale);
    const uvZ =
      typeof tsl.vec2 === 'function'
        ? tsl.vec2(posW.x, posW.y).mul(uTriScale)
        : posW.xy.mul(uTriScale);
    const sx = tsl.texture(tex, uvX);
    const sy = tsl.texture(tex, uvY);
    const sz = tsl.texture(tex, uvZ);
    return sx.mul(weights.x).add(sy.mul(weights.y)).add(sz.mul(weights.z));
  };

  const computeWeatherMask = tsl.Fn(() => {
    const normW = tslNormalize(tsl, tsl.normalWorld);
    const slopeFactor = tsl.smoothstep(tsl.float(slopeMin), tsl.float(slopeMax), normW.y);
    const heightFactor = tsl.smoothstep(
      tsl.float(minHeight),
      tsl.float(maxHeight),
      tsl.positionWorld.y,
    );
    return slopeFactor.mul(heightFactor).mul(uWeatheringStrength).clamp(0, 1);
  });

  const computeMacroDelta = (): TslNodeLike => {
    const val = fbm3Fast(tsl.positionWorld.mul(uMacroScale!));
    return val.sub(0.5).mul(2.0);
  };

  const computeEdgeWearMask = (): TslNodeLike => {
    const normW = tslNormalize(tsl, tsl.normalWorld);
    let curv: TslNodeLike;
    if (typeof tsl.fwidth === 'function' && typeof tsl.length === 'function') {
      curv = tsl.length(tsl.fwidth(normW)).mul(2.4).clamp(0.0, 1.0);
    } else if (tsl.cameraPosition && typeof tsl.dot === 'function') {
      const viewW = tslNormalize(tsl, tsl.cameraPosition.sub(tsl.positionWorld));
      const grazing = tsl.float(1.0).sub(tslAbs(tsl, tsl.dot(normW, viewW))).clamp(0.0, 1.0);
      curv = grazing.mul(grazing);
    } else {
      curv = tsl.float(0.35);
    }
    const edgeNoise = noise3(tsl.positionWorld.mul(3.2));
    return tsl.smoothstep(tsl.float(0.16), tsl.float(0.72), curv.mul(edgeNoise.mul(0.8).add(0.6)));
  };

  const computeBleachMask = (): TslNodeLike => {
    const normW = tslNormalize(tsl, tsl.normalWorld);
    const bleachUp = tsl.smoothstep(tsl.float(0.42), tsl.float(0.92), normW.y);
    const offset =
      typeof tsl.vec3 === 'function' ? tsl.vec3(5.2, 1.7, 8.9) : tsl.float(5.2);
    const bleachN = noise3(tsl.positionWorld.mul(1.15).add(offset)).mul(0.45).add(0.55);
    return bleachUp.mul(bleachN).mul(uBleachStrength!).clamp(0.0, 1.0);
  };

  const computeRainMask = (): TslNodeLike => {
    const normW = tslNormalize(tsl, tsl.normalWorld);
    const rainVert = tsl
      .float(1.0)
      .sub(tsl.smoothstep(tsl.float(0.35), tsl.float(0.75), tslAbs(tsl, normW.y)));
    const posW = tsl.positionWorld;
    const rainP =
      typeof tsl.vec3 === 'function'
        ? tsl.vec3(
            posW.x.mul(uRainScale!),
            posW.y.mul(uRainScale!.mul(0.16)),
            posW.z.mul(uRainScale!),
          )
        : posW.mul(uRainScale!);
    const rainF = fbm3Fast(rainP);
    return tsl
      .smoothstep(tsl.float(0.54), tsl.float(0.84), rainF)
      .mul(rainVert)
      .mul(uRainStrength!)
      .clamp(0.0, 1.0);
  };

  const computeHeightBandMask = (): TslNodeLike => {
    const falloffNoiseAmp = uBandFalloff!.mul(0.65).min(0.16);
    const bandNoise = fbm3Fast(tsl.positionWorld.mul(1.35)).sub(0.5).mul(falloffNoiseAmp);
    const relY = tsl.positionWorld.y.add(bandNoise).sub(uBandLevel!);
    return tsl
      .float(1.0)
      .sub(
        tsl.smoothstep(
          uBandHeight!.sub(uBandFalloff!),
          uBandHeight!.add(uBandFalloff!.mul(0.25)),
          relY,
        ),
      )
      .clamp(0.0, 1.0);
  };

  const computeMistFactor = (): TslNodeLike => {
    if (
      !hasAerialMist ||
      !tsl.cameraPosition ||
      typeof tsl.length !== 'function' ||
      typeof tsl.exp !== 'function'
    ) {
      return tsl.float(0.0);
    }
    const camDist = tsl.length(tsl.cameraPosition.sub(tsl.positionWorld));
    const effDist = camDist.sub(uMistStart!).max(0.0);
    const heightRel = tsl.positionWorld.y.sub(uMistBaseHeight!).max(0.0);
    const heightAtten = tsl.exp(heightRel.mul(-1.0).div(uMistHeightFalloff!));
    const rawMist = tsl.float(1.0).sub(tsl.exp(effDist.mul(uMistDensity!).mul(heightAtten).mul(-1.0)));
    return rawMist.mul(uMistMaxOpacity!).clamp(0.0, 1.0);
  };

  const computePuddleMask = (): TslNodeLike => {
    if (!hasPuddles || !uPuddleCoverage || !uPuddleScale) {
      return tsl.float(0.0);
    }
    const normW = tslNormalize(tsl, tsl.normalWorld);
    const upMask = tsl.smoothstep(tsl.float(0.55), tsl.float(0.85), normW.y);
    const puddleNoise = fbm3Fast(tsl.positionWorld.mul(uPuddleScale));
    const threshLo = tsl.float(1.0).sub(uPuddleCoverage);
    const threshHi = tsl.float(1.0).sub(uPuddleCoverage.mul(0.55));
    return tsl
      .smoothstep(threshLo, threshHi, puddleNoise)
      .mul(upMask)
      .clamp(0.0, 1.0);
  };

  const colorNode = tsl.Fn(() => {
    const mask = computeWeatherMask();
    const whiteTint = tsl.color(0xffffff);
    let col =
      opts.map && typeof tsl.texture === 'function'
        ? sampleTextureSmart(opts.map).rgb.mul(uBaseColor).mul(whiteTint)
        : uBaseColor.mul(whiteTint);

    if (hasMacro && uMacroStrength) {
      const macroDelta = computeMacroDelta();
      col = col.mul(macroDelta.mul(uMacroStrength).add(1.0).clamp(0.25, 1.75));
    }

    if (hasEdgeWear && uEdgeWearStrength && uEdgeWearTint) {
      const edgeMask = computeEdgeWearMask();
      col = tsl.mix(col, uEdgeWearTint, edgeMask.mul(uEdgeWearStrength));
    }

    if (hasSunBleach && uBleachTint) {
      const bleachMask = computeBleachMask();
      col = tsl.mix(col, uBleachTint, bleachMask);
    }

    if (hasRainStreaks && uRainTint) {
      const rainMask = computeRainMask();
      col = tsl.mix(col, col.mul(uRainTint).mul(1.4), rainMask);
    }

    col = tsl.mix(col, uSlopeTint, mask);

    if (hasHeightBand && uBandDarken && uBandTint && uBandTintStrength) {
      const bandMask = computeHeightBandMask();
      const bandAlbedo = tsl.mix(col.mul(uBandDarken), uBandTint, uBandTintStrength);
      col = tsl.mix(col, bandAlbedo, bandMask);
    }

    if (hasPuddles && uPuddleDarken) {
      const puddleMask = computePuddleMask();
      col = tsl.mix(col, col.mul(uPuddleDarken), puddleMask);
    }

    if (hasAerialMist && uMistColor) {
      const mistFactor = computeMistFactor();
      col = tsl.mix(col, uMistColor, mistFactor);
    }

    return col;
  })();

  const roughnessNode = tsl.Fn(() => {
    const mask = computeWeatherMask();
    let rough =
      opts.roughnessMap && typeof tsl.texture === 'function'
        ? sampleTextureSmart(opts.roughnessMap).y.mul(uBaseRoughness)
        : uBaseRoughness;

    if (hasMacro && uMacroRoughJitter) {
      const macroDelta = computeMacroDelta();
      rough = rough.add(macroDelta.mul(uMacroRoughJitter)).clamp(0.04, 1.0);
    }

    if (hasEdgeWear && uEdgeWearRoughRed) {
      const edgeMask = computeEdgeWearMask();
      rough = rough.sub(edgeMask.mul(uEdgeWearRoughRed)).clamp(0.12, 1.0);
    }

    if (hasSunBleach && uBleachRough) {
      const bleachMask = computeBleachMask();
      rough = rough.add(bleachMask.mul(uBleachRough)).clamp(0.08, 1.0);
    }

    if (hasRainStreaks) {
      const rainMask = computeRainMask();
      rough = rough.sub(rainMask.mul(0.12)).clamp(0.15, 1.0);
    }

    rough = rough.add(mask.mul(uWeatheredBoost)).clamp(0.04, 1.0);

    if (hasHeightBand && uBandRoughness) {
      const bandMask = computeHeightBandMask();
      rough = tsl.mix(rough, uBandRoughness, bandMask).clamp(0.04, 1.0);
    }

    if (hasPuddles && uPuddleRough) {
      const puddleMask = computePuddleMask();
      rough = tsl.mix(rough, uPuddleRough, puddleMask).clamp(0.03, 1.0);
    }

    return rough;
  })();

  const needsAoNode = hasGroundContactAo || (hasTriplanar && Boolean(opts.aoMap));
  const aoNode = needsAoNode
    ? tsl.Fn(() => {
        let ao =
          opts.aoMap && typeof tsl.texture === 'function'
            ? sampleTextureSmart(opts.aoMap).x
            : tsl.float(1.0);
        if (hasGroundContactAo && uGroundAoY && uGroundAoHeight && uGroundAoStrength) {
          const groundDist = tsl.positionWorld.y.sub(uGroundAoY).max(0.0);
          const groundMask = tsl
            .float(1.0)
            .sub(tsl.smoothstep(tsl.float(0.0), uGroundAoHeight, groundDist));
          const groundAo = tsl
            .float(1.0)
            .sub(groundMask.mul(groundMask).mul(uGroundAoStrength))
            .clamp(0.15, 1.0);
          ao = ao.mul(groundAo);
        }
        return ao.clamp(0.0, 1.0);
      })()
    : null;

  const emissiveNode =
    hasAerialMist && uMistColor
      ? tsl.Fn(() => {
          const mistFactor = computeMistFactor();
          return uMistColor.mul(mistFactor.mul(0.35));
        })()
      : null;

  const usePhysical =
    opts.physical === true ||
    opts.clearcoat !== undefined ||
    opts.clearcoatRoughness !== undefined ||
    opts.ior !== undefined ||
    opts.transmission !== undefined ||
    opts.thickness !== undefined;

  const matParams: Record<string, unknown> = {
    color: baseColor,
    roughness: baseRoughness,
    metalness,
    ...(opts.side !== undefined ? { side: opts.side } : {}),
    ...(opts.transparent !== undefined ? { transparent: opts.transparent } : {}),
    ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
    ...(opts.name ? { name: opts.name } : {}),
  };

  if (usePhysical) {
    if (opts.clearcoat !== undefined) matParams.clearcoat = opts.clearcoat;
    if (opts.clearcoatRoughness !== undefined) {
      matParams.clearcoatRoughness = opts.clearcoatRoughness;
    }
    if (opts.ior !== undefined) matParams.ior = opts.ior;
    if (opts.transmission !== undefined) matParams.transmission = opts.transmission;
    if (opts.thickness !== undefined) matParams.thickness = opts.thickness;
  }

  const material = usePhysical
    ? new webgpu.MeshPhysicalNodeMaterial(matParams)
    : new webgpu.MeshStandardNodeMaterial(matParams);

  material.colorNode = colorNode;
  material.roughnessNode = roughnessNode;
  if (aoNode) {
    material.aoNode = aoNode;
  } else if (opts.aoMap !== undefined) {
    material.aoMap = opts.aoMap;
  }
  if (emissiveNode) {
    material.emissiveNode = emissiveNode;
  }
  if (opts.normalMap !== undefined) {
    if (
      hasTriplanar &&
      opts.normalMap &&
      typeof tsl.texture === 'function' &&
      typeof tsl.normalMap === 'function'
    ) {
      material.normalNode = tsl.normalMap(sampleTextureSmart(opts.normalMap));
    } else {
      material.normalMap = opts.normalMap;
    }
  }

  return {
    material,
    isPhysical: usePhysical,
    uniforms: {
      baseColor: uBaseColor,
      slopeTint: uSlopeTint,
      weatheringStrength: uWeatheringStrength,
      baseRoughness: uBaseRoughness,
      ...(uMistColor ? { aerialMistColor: uMistColor } : {}),
      ...(uMistDensity ? { aerialMistDensity: uMistDensity } : {}),
    },
    features,
    setSlopeTint(tint: THREE.ColorRepresentation): void {
      uSlopeTint.value.set(tint);
    },
    setWeatheringStrength(strength: number): void {
      if (!Number.isFinite(strength)) return;
      uWeatheringStrength.value = THREE.MathUtils.clamp(strength, 0, 1);
    },
    setAerialMist(mistOpts: Partial<Pick<TslAerialMistOptions, 'color' | 'density'>>): void {
      if (mistOpts.color !== undefined && uMistColor) {
        uMistColor.value.set(mistOpts.color);
      }
      if (mistOpts.density !== undefined && Number.isFinite(mistOpts.density) && uMistDensity) {
        uMistDensity.value = THREE.MathUtils.clamp(mistOpts.density, 0, 0.5);
      }
    },
    dispose(): void {
      material.dispose();
    },
  };
}

/**
 * Create a TSL `PostProcessing` / `RenderPipeline` graph backed by `pass(scene, camera)`
 * with optional bloom, exposure, color grading, and vignette nodes.
 * Gracefully falls back to raw `pass(scene, camera)` on older `three@0.174.0` builds
 * if optional TSL display nodes are unavailable.
 */
export async function createTslPostProcessing(
  renderer: WebGpuRendererLike,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: TslPostProcessingOptions = {},
): Promise<TslPostProcessingHandle | null> {
  const [webgpuRaw, tslRaw] = await Promise.all([
    import('three/webgpu'),
    import('three/tsl'),
  ]);
  const webgpu = webgpuRaw as unknown as WebGpuModuleLike;
  const tsl = tslRaw as unknown as TslModuleLike;

  if (typeof tsl.pass !== 'function') return null;
  const PostProcCtor = webgpu.RenderPipeline ?? webgpu.PostProcessing;
  if (typeof PostProcCtor !== 'function') return null;

  const pp = new PostProcCtor(renderer);
  const scenePass = tsl.pass(scene, camera);
  const scenePassColor = (
    typeof scenePass?.getTextureNode === 'function'
      ? scenePass.getTextureNode('output')
      : scenePass
  ) as TslNodeLike;

  const exposureInit =
    opts.exposure !== undefined && Number.isFinite(opts.exposure)
      ? Math.max(0, opts.exposure)
      : 1.0;
  const vignetteInit =
    opts.vignette !== undefined && Number.isFinite(opts.vignette)
      ? THREE.MathUtils.clamp(opts.vignette, 0, 1)
      : 0.0;
  const vignetteSmoothness =
    opts.vignetteSmoothness !== undefined && Number.isFinite(opts.vignetteSmoothness)
      ? THREE.MathUtils.clamp(opts.vignetteSmoothness, 0.1, 1.0)
      : 0.45;

  const uExposure = tsl.uniform(exposureInit);
  const uVignette = tsl.uniform(vignetteInit);

  let bloomNode: TslBloomNodeLike | null = null;
  const stages: string[] = ['pass'];
  let usedFallback = false;

  const bloomCfg =
    opts.bloom === true
      ? { enabled: true }
      : typeof opts.bloom === 'object' && opts.bloom !== null
        ? opts.bloom
        : null;
  const wantBloom = Boolean(bloomCfg && bloomCfg.enabled !== false);
  const wantGrading = Boolean(opts.grading);

  try {
    let composed: TslNodeLike = scenePassColor;

    if (wantBloom) {
      let bloomFn: TslBloomFnLike | undefined = tsl.bloom;
      if (typeof bloomFn !== 'function') {
        try {
          const bloomSpecifier = 'three/addons/tsl/display/BloomNode.js';
          const bloomMod = (await import(/* @vite-ignore */ bloomSpecifier)) as {
            bloom?: TslBloomFnLike;
          };
          bloomFn = bloomMod.bloom;
        } catch {
          bloomFn = undefined;
        }
      }
      if (typeof bloomFn === 'function') {
        const strength = THREE.MathUtils.clamp(bloomCfg?.strength ?? 0.35, 0, 3);
        const radius = THREE.MathUtils.clamp(bloomCfg?.radius ?? 0.4, 0, 1.5);
        const threshold = THREE.MathUtils.clamp(bloomCfg?.threshold ?? 0.85, 0, 10);
        bloomNode = bloomFn(scenePassColor, strength, radius, threshold);
        composed = composed.add(bloomNode);
        stages.push('bloom');
      }
    }

    if (typeof tsl.vec4 === 'function') {
      let rgb: TslNodeLike = composed.rgb;

      // Always wire exposure uniform so runtime setExposure() works even when omitted at init
      rgb = rgb.mul(uExposure);
      stages.push('exposure');

      if (wantGrading && opts.grading) {
        const g = opts.grading;
        const sat = THREE.MathUtils.clamp(g.saturation ?? 1.0, 0, 2.5);
        const contrast = THREE.MathUtils.clamp(g.contrast ?? 1.0, 0.2, 2.5);
        const temp = THREE.MathUtils.clamp(g.temperature ?? 0.0, -1, 1);

        if (sat !== 1.0 && typeof tsl.dot === 'function' && typeof tsl.vec3 === 'function') {
          const luma = tsl.dot(rgb, tsl.vec3(0.2126, 0.7152, 0.0722));
          rgb = tsl.mix(tsl.vec3(luma, luma, luma), rgb, tsl.float(sat));
        }

        if (contrast !== 1.0 && typeof tsl.vec3 === 'function') {
          const mid = tsl.vec3(0.5, 0.5, 0.5);
          rgb = rgb.sub(mid).mul(tsl.float(contrast)).add(mid).max(0.0);
        }

        if (g.tint !== undefined) {
          rgb = rgb.mul(tsl.color(g.tint));
        }

        if (temp !== 0.0 && typeof tsl.vec3 === 'function') {
          rgb = rgb.mul(tsl.vec3(1.0 + temp * 0.12, 1.0, 1.0 - temp * 0.12));
        }

        stages.push('grading');
      }

      // Always wire vignette uniform when screenUV is available so runtime setVignette() works
      if (
        tsl.screenUV &&
        typeof tsl.length === 'function' &&
        typeof tsl.vec2 === 'function'
      ) {
        const dist = tsl.length(tsl.screenUV.sub(tsl.vec2(0.5, 0.5)));
        const vig = tsl
          .float(1.0)
          .sub(
            tsl
              .smoothstep(tsl.float(0.35), tsl.float(0.35 + vignetteSmoothness), dist)
              .mul(uVignette),
          )
          .clamp(0.0, 1.0);
        rgb = rgb.mul(vig);
        stages.push('vignette');
      }

      composed = tsl.vec4!(rgb, composed.a);
    }

    pp.outputNode = composed;
  } catch {
    pp.outputNode = scenePassColor;
    stages.length = 1;
    usedFallback = true;
  }

  return {
    postProcessing: pp,
    stages,
    usedFallback,
    setExposure(exposure: number): void {
      if (!Number.isFinite(exposure)) return;
      uExposure.value = Math.max(0, exposure);
    },
    setVignette(vignette: number): void {
      if (!Number.isFinite(vignette)) return;
      uVignette.value = THREE.MathUtils.clamp(vignette, 0, 1);
    },
    setBloomStrength(strength: number): void {
      if (!Number.isFinite(strength)) return;
      if (bloomNode?.strength && 'value' in bloomNode.strength) {
        bloomNode.strength.value = THREE.MathUtils.clamp(strength, 0, 3);
      }
    },
    render(): void {
      if (typeof pp.render === 'function') {
        const maybePromise = pp.render();
        if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
          void (maybePromise as Promise<unknown>).catch(() => {});
        }
      } else if (typeof pp.renderAsync === 'function') {
        void pp.renderAsync().catch(() => {});
      }
    },
    async renderAsync(): Promise<void> {
      if (typeof pp.renderAsync === 'function') {
        await pp.renderAsync();
      } else if (typeof pp.render === 'function') {
        await pp.render();
      }
    },
    dispose(): void {
      pp.dispose?.();
    },
  };
}

/**
 * Wrap a standard WebGL2 `StageHandle` into a uniform `WebGpuStageHandle`.
 */
export function adaptStageHandleToWebGpu(
  webglStage: StageHandle,
  capability: WebGpuCapabilityReport,
): WebGpuStageHandle {
  return {
    backend: 'webgl2',
    renderer: webglStage.renderer,
    scene: webglStage.scene,
    camera: webglStage.camera,
    stats: webglStage.stats,
    capability,
    webglStage,
    postProcessing: null,
    renderHero(target, width, height) {
      webglStage.renderHero(target, width, height);
    },
    renderFrame(timeSec) {
      webglStage.renderFrame(timeSec);
    },
    onTick(fn) {
      return webglStage.onTick(fn);
    },
    setRenderOverride(fn) {
      webglStage.setRenderOverride(fn);
    },
    setCameraOverride(override) {
      webglStage.setCameraOverride(override);
    },
    start() {
      webglStage.start();
    },
    pause() {
      webglStage.pause();
    },
    dispose() {
      webglStage.dispose();
    },
  };
}

/**
 * Create an opt-in WebGPU stage (using `three/webgpu` `WebGPURenderer` + `PostProcessing`
 * when available), or fall back cleanly to WebGL2 (`createStage` or `forceWebGL: true`).
 */
export async function createWebGpuStage(
  opts: WebGpuStageOptions = {},
): Promise<WebGpuStageHandle> {
  const capability =
    opts.capability ??
    (await detectWebGpuCapability({
      navigator: opts.navigator,
      powerPreference: opts.powerPreference,
    }));

  const fallbackToWebGL = opts.fallbackToWebGL !== false;
  const fallbackMode = opts.fallbackMode ?? 'webgl-stage';
  const useThreeWebGpuRenderer = capability.supported || opts.forceWebGpu === true;

  if (!useThreeWebGpuRenderer) {
    if (!fallbackToWebGL) {
      throw new Error(
        `WebGPU unavailable (${capability.reason}) and fallbackToWebGL is disabled`,
      );
    }
    if (fallbackMode === 'webgl-stage') {
      const factory = opts.createWebGLStage ?? createStage;
      const webglStage = factory(opts);
      return adaptStageHandleToWebGpu(webglStage, capability);
    }
  }

  const webgpuRaw = await import('three/webgpu');
  const webgpu = webgpuRaw as unknown as WebGpuModuleLike;

  const container =
    opts.container ?? (typeof document !== 'undefined' ? document.body : undefined);
  const maxDpr = opts.maxDpr ?? 2;
  let { width: viewportWidth, height: viewportHeight } = readContainerSize(container);
  let currentDpr = Math.min(
    (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1,
    maxDpr,
  );

  const isForcedWebGLBackend = !useThreeWebGpuRenderer && fallbackMode === 'three-webgl-backend';
  const renderer = new webgpu.WebGPURenderer({
    antialias: opts.antialias ?? true,
    powerPreference: opts.powerPreference ?? 'high-performance',
    ...(isForcedWebGLBackend ? { forceWebGL: true } : {}),
  });

  renderer.toneMapping = opts.toneMapping ?? THREE.AgXToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (renderer.shadowMap) {
    renderer.shadowMap.enabled = opts.shadows ?? true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  renderer.setPixelRatio?.(currentDpr);
  renderer.setSize?.(viewportWidth, viewportHeight, true);

  if (renderer.domElement) {
    renderer.domElement.style.display = 'block';
    if (container && renderer.domElement.parentElement !== container) {
      container.appendChild(renderer.domElement);
    }
  }

  if (typeof renderer.init === 'function') {
    await renderer.init();
  }

  if (typeof window !== 'undefined') {
    (window as unknown as { __BENCH_RENDERER__?: unknown }).__BENCH_RENDERER__ = renderer;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    opts.fov ?? 38,
    viewportWidth / Math.max(viewportHeight, 1),
    opts.near ?? 0.1,
    opts.far ?? 500,
  );

  let postProcessing: WebGpuPostProcessingLike | null = null;
  if (opts.postProcessing !== false) {
    try {
      const ppOpts: TslPostProcessingOptions =
        typeof opts.postProcessing === 'object' && opts.postProcessing !== null
          ? { ...opts.postProcessing }
          : {};
      if (ppOpts.bloom === undefined && opts.bloom !== undefined) {
        ppOpts.bloom = opts.bloom
          ? {
              enabled: true,
              ...(opts.bloomStrength !== undefined ? { strength: opts.bloomStrength } : {}),
              ...(opts.bloomThreshold !== undefined ? { threshold: opts.bloomThreshold } : {}),
              ...(opts.bloomRadius !== undefined ? { radius: opts.bloomRadius } : {}),
            }
          : false;
      }
      const ppHandle = await createTslPostProcessing(renderer, scene, camera, ppOpts);
      postProcessing = ppHandle?.postProcessing ?? null;
    } catch {
      postProcessing = null;
    }
  }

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

  let cameraOverride: CameraOverrideSpec | null = null;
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
    if (recordedFrames <= WARMUP_FRAMES || rawFrameMs > 500) return;
    frameWindowMs.push(rawFrameMs);
    if (frameWindowMs.length > ROLLING_WINDOW) {
      frameWindowMs.shift();
    }
    const n = frameWindowMs.length;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += frameWindowMs[i];
    stats.avgFps = 1000 / Math.max(sum / n, 0.001);
    const sorted = frameWindowMs.slice().sort((a, b) => a - b);
    const p95FrameMs = sorted[Math.min(n - 1, Math.floor(0.95 * (n - 1)))];
    stats.p5Fps = 1000 / Math.max(p95FrameMs, 0.001);
  }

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

  function flushStats(cpuMs: number): void {
    stats.cpuRenderMs = cpuMs;
    stats.passes = 1;
    stats.drawCalls = renderer.info?.render?.calls ?? 0;
    stats.triangles = renderer.info?.render?.triangles ?? 0;
    stats.geometries = renderer.info?.memory?.geometries ?? 0;
    stats.textures = renderer.info?.memory?.textures ?? 0;
    stats.programs = 0;
  }

  function renderHero(
    target?: THREE.WebGLRenderTarget | null,
    width?: number,
    height?: number,
  ): void {
    if (disposed) return;
    applyCameraOverrideIfActive();
    const t0 = performance.now();

    const prevAspect = camera.aspect;
    const overrideAspect =
      typeof width === 'number' &&
      typeof height === 'number' &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0;
    const hasExplicitTarget = target !== undefined && target !== null;
    const prevTarget = hasExplicitTarget ? (renderer.getRenderTarget?.() ?? null) : null;

    try {
      if (overrideAspect) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }

      if (hasExplicitTarget) {
        renderer.setRenderTarget?.(target);
        if (typeof renderer.render === 'function') {
          const maybePromise = renderer.render(scene, camera);
          if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
            void (maybePromise as Promise<unknown>).catch(() => {});
          }
        } else if (typeof renderer.renderAsync === 'function') {
          void renderer.renderAsync(scene, camera).catch(() => {});
        }
        return;
      }

      let usedPostProcessing = false;
      if (postProcessing) {
        try {
          if (typeof postProcessing.render === 'function') {
            const maybePromise = postProcessing.render();
            if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
              void (maybePromise as Promise<unknown>).catch(() => {});
            }
            usedPostProcessing = true;
          } else if (typeof postProcessing.renderAsync === 'function') {
            void postProcessing.renderAsync().catch(() => {});
            usedPostProcessing = true;
          }
        } catch {
          postProcessing = null;
          usedPostProcessing = false;
        }
      }

      if (!usedPostProcessing) {
        if (typeof renderer.render === 'function') {
          const maybePromise = renderer.render(scene, camera);
          if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
            void (maybePromise as Promise<unknown>).catch(() => {});
          }
        } else if (typeof renderer.renderAsync === 'function') {
          void renderer.renderAsync(scene, camera).catch(() => {});
        }
      }
    } finally {
      if (hasExplicitTarget) {
        renderer.setRenderTarget?.(prevTarget);
      }
      if (overrideAspect && Math.abs(camera.aspect - prevAspect) > 1e-6) {
        camera.aspect = prevAspect;
        camera.updateProjectionMatrix();
      }
      flushStats(performance.now() - t0);
    }
  }

  function pause(): void {
    if (rafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function renderFrame(timeSec: number): void {
    if (disposed) return;
    pause();
    const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
    const dt =
      lastManualTimeSec !== null ? Math.min(Math.max(safeTime - lastManualTimeSec, 0), 0.25) : 0;
    lastManualTimeSec = safeTime;

    for (const fn of tickCallbacks) {
      fn(dt, safeTime);
    }
    applyCameraOverrideIfActive();

    if (renderOverride) {
      const t0 = performance.now();
      renderOverride(dt, safeTime);
      flushStats(performance.now() - t0);
    } else {
      renderHero();
    }
  }

  function tick(now: number): void {
    if (disposed || typeof window === 'undefined') return;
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

    for (const fn of tickCallbacks) {
      fn(dt, elapsed);
    }
    applyCameraOverrideIfActive();

    if (renderOverride) {
      const t0 = performance.now();
      renderOverride(dt, elapsed);
      flushStats(performance.now() - t0);
    } else {
      renderHero();
    }
  }

  function handleResize(): void {
    if (disposed) return;
    const next = readContainerSize(container);
    const nextDpr = Math.min(
      (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1,
      maxDpr,
    );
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
    renderer.setPixelRatio?.(currentDpr);
    renderer.setSize?.(viewportWidth, viewportHeight, true);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleResize);
  }
  let resizeObserver: ResizeObserver | null = null;
  if (
    container &&
    typeof document !== 'undefined' &&
    container !== document.body &&
    container !== document.documentElement &&
    typeof ResizeObserver !== 'undefined'
  ) {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
  }

  if (typeof window !== 'undefined') {
    const win = window as unknown as { __stageblock?: Record<string, unknown> };
    if (!win.__stageblock) {
      win.__stageblock = {
        renderFrame,
        getStats: () => ({ ...stats }),
      };
    } else {
      win.__stageblock.renderFrame = renderFrame;
    }
  }

  function start(): void {
    if (disposed || rafId !== null || typeof window === 'undefined') return;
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
    pause();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', handleResize);
      const benchWin = window as unknown as { __BENCH_RENDERER__?: unknown };
      if (benchWin.__BENCH_RENDERER__ === renderer) {
        delete benchWin.__BENCH_RENDERER__;
      }
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    tickCallbacks.clear();
    renderOverride = null;
    postProcessing?.dispose?.();
    postProcessing = null;
    renderer.dispose?.();
    if (container && renderer.domElement && renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
  }

  return {
    backend: isForcedWebGLBackend ? 'webgl2' : 'webgpu',
    renderer,
    scene,
    camera,
    stats,
    capability,
    get postProcessing() {
      return postProcessing;
    },
    renderHero,
    renderFrame,
    onTick(fn) {
      tickCallbacks.add(fn);
      return () => {
        tickCallbacks.delete(fn);
      };
    },
    setRenderOverride(fn) {
      renderOverride = fn;
    },
    setCameraOverride(override) {
      cameraOverride = override
        ? {
            position: [override.position[0], override.position[1], override.position[2]],
            target: [override.target[0], override.target[1], override.target[2]],
            ...(override.fov !== undefined ? { fov: override.fov } : {}),
          }
        : null;
      applyCameraOverrideIfActive();
    },
    start,
    pause,
    dispose,
  };
}

/**
 * Forward stage entrypoint: opts into WebGPU + TSL when `opts.preferWebGpu` or
 * `?renderer=webgpu` is active, otherwise initializes standard WebGL2 `createStage`
 * wrapped into `WebGpuStageHandle` (`backend: 'webgl2'`).
 */
export async function createForwardStage(
  opts: ForwardStageOptions = {},
): Promise<ForwardStageResult> {
  const search =
    opts.locationSearch ??
    (typeof window !== 'undefined' && window.location ? window.location.search : '');
  const rendererParam = new URLSearchParams(search).get('renderer')?.trim().toLowerCase();
  const wantsWebGpu =
    opts.forceWebGpu === true ||
    (opts.preferWebGpu !== undefined ? opts.preferWebGpu : rendererParam === 'webgpu');

  if (wantsWebGpu) {
    const stage = await createWebGpuStage(opts);
    return {
      backend: stage.backend,
      stage,
      capability: stage.capability,
    };
  }

  const capability =
    opts.capability ??
    (await detectWebGpuCapability({
      navigator: opts.navigator,
      powerPreference: opts.powerPreference,
    }));
  const factory = opts.createWebGLStage ?? createStage;
  const webglStage = factory(opts);
  const adapted = adaptStageHandleToWebGpu(webglStage, capability);
  return {
    backend: 'webgl2',
    stage: adapted,
    capability,
  };
}

// --- Shared Director API helpers (without WebGL-only readRenderTargetPixels / getScissorTest) ---

type PlacementRelation =
  | { kind: 'groundedOn'; targetName: string; sink?: number }
  | {
      kind: 'alignedTo';
      targetName: string;
      side: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
    }
  | { kind: 'spannedBetween'; targetA: string; targetB: string }
  | { kind: 'embeddedIn'; targetName: string; depth: number }
  | { kind: 'manual' };

interface StageblockMetaLike {
  role?: 'hero' | 'support' | 'prop' | 'foliage' | 'terrain' | 'water' | 'collider' | 'atmosphere';
  relation?: PlacementRelation;
  allowFloat?: boolean;
  allowOverlap?: boolean;
  boundsShape?: 'box' | 'cylinder';
}

interface AuditedEntity {
  object: THREE.Object3D;
  name: string;
  meta?: StageblockMetaLike;
  box: THREE.Box3;
  meshes: THREE.Mesh[];
}

function roundNum(value: number, decimals = 4): number {
  const f = Math.pow(10, decimals);
  return Math.round(value * f) / f;
}

function summarizeBox(box: THREE.Box3): BoxSummary {
  const c = new THREE.Vector3();
  const s = new THREE.Vector3();
  if (box.isEmpty()) {
    return { min: [-5, 0, -5], max: [5, 5, 5], center: [0, 2.5, 0], size: [10, 5, 10] };
  }
  box.getCenter(c);
  box.getSize(s);
  return {
    min: [roundNum(box.min.x, 3), roundNum(box.min.y, 3), roundNum(box.min.z, 3)],
    max: [roundNum(box.max.x, 3), roundNum(box.max.y, 3), roundNum(box.max.z, 3)],
    center: [roundNum(c.x, 3), roundNum(c.y, 3), roundNum(c.z, 3)],
    size: [roundNum(s.x, 3), roundNum(s.y, 3), roundNum(s.z, 3)],
  };
}

function getOwnMeta(obj: THREE.Object3D): StageblockMetaLike | undefined {
  return (obj.userData as { stageblock?: StageblockMetaLike } | undefined)?.stageblock;
}

function getEffectiveMeta(obj: THREE.Object3D): StageblockMetaLike | undefined {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const meta = getOwnMeta(cur);
    if (meta) return meta;
    cur = cur.parent;
  }
  return undefined;
}

function isHelperObject(obj: THREE.Object3D): boolean {
  if ((obj.userData as { __stageblockHelper?: boolean } | undefined)?.__stageblockHelper) {
    return true;
  }
  return (
    obj instanceof THREE.Box3Helper ||
    obj instanceof THREE.BoxHelper ||
    obj instanceof THREE.GridHelper ||
    obj instanceof THREE.AxesHelper ||
    obj instanceof THREE.CameraHelper ||
    obj instanceof THREE.DirectionalLightHelper ||
    obj instanceof THREE.HemisphereLightHelper ||
    obj instanceof THREE.PointLightHelper ||
    obj instanceof THREE.SpotLightHelper ||
    obj instanceof THREE.PolarGridHelper ||
    obj instanceof THREE.SkeletonHelper
  );
}

function isChainVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function isAncestorOrDescendant(a: THREE.Object3D, b: THREE.Object3D): boolean {
  if (a === b) return true;
  let cur: THREE.Object3D | null = a.parent;
  while (cur) {
    if (cur === b) return true;
    cur = cur.parent;
  }
  cur = b.parent;
  while (cur) {
    if (cur === a) return true;
    cur = cur.parent;
  }
  return false;
}

function entityLabel(obj: THREE.Object3D): string {
  return obj.name && obj.name.trim().length > 0
    ? obj.name
    : `${obj.type}#${obj.uuid.slice(0, 6)}`;
}

function matchesTargetName(entity: AuditedEntity, targetName: string): boolean {
  if (!targetName) return false;
  if (entity.object.name === targetName || entity.object.uuid === targetName) return true;
  let cur: THREE.Object3D | null = entity.object.parent;
  while (cur) {
    if (cur.name === targetName || cur.uuid === targetName) return true;
    cur = cur.parent;
  }
  for (const m of entity.meshes) {
    if (m.name === targetName || m.uuid === targetName) return true;
  }
  return false;
}

function areLinkedByRelation(a: AuditedEntity, b: AuditedEntity): boolean {
  const check = (src: AuditedEntity, dst: AuditedEntity): boolean => {
    const rel = src.meta?.relation;
    if (!rel || rel.kind === 'manual') return false;
    if (rel.kind === 'spannedBetween') {
      return matchesTargetName(dst, rel.targetA) || matchesTargetName(dst, rel.targetB);
    }
    return matchesTargetName(dst, rel.targetName);
  };
  return check(a, b) || check(b, a);
}

function computeObjectBoxExcludingHelpers(root: THREE.Object3D, target: THREE.Box3): THREE.Box3 {
  target.makeEmpty();
  const meshBox = new THREE.Box3();
  const instBox = new THREE.Box3();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  root.traverse((child) => {
    if (!child.visible || isHelperObject(child)) return;
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    const geom = mesh.geometry;
    if (!geom) return;
    if (!geom.boundingBox) geom.computeBoundingBox();
    if (!geom.boundingBox) return;

    if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      const inst = mesh as THREE.InstancedMesh;
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(inst.matrixWorld, instMat);
        instBox.copy(geom.boundingBox).applyMatrix4(worldMat);
        target.union(instBox);
      }
    } else {
      meshBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
      target.union(meshBox);
    }
  });

  return target;
}

function boxOverlapDepth(a: THREE.Box3, b: THREE.Box3): number {
  const ox = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x);
  if (ox <= 0) return 0;
  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
  if (oy <= 0) return 0;
  const oz = Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z);
  if (oz <= 0) return 0;
  return Math.min(ox, oy, oz);
}

function shapeOverlapDepth(
  a: THREE.Box3,
  shapeA: 'box' | 'cylinder' | undefined,
  b: THREE.Box3,
  shapeB: 'box' | 'cylinder' | undefined,
): number {
  const isCylA = shapeA === 'cylinder';
  const isCylB = shapeB === 'cylinder';
  if (!isCylA && !isCylB) return boxOverlapDepth(a, b);
  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
  if (oy <= 0) return 0;
  if (isCylA && isCylB) {
    const cxA = (a.min.x + a.max.x) * 0.5;
    const czA = (a.min.z + a.max.z) * 0.5;
    const rA = Math.min(a.max.x - a.min.x, a.max.z - a.min.z) * 0.5;
    const cxB = (b.min.x + b.max.x) * 0.5;
    const czB = (b.min.z + b.max.z) * 0.5;
    const rB = Math.min(b.max.x - b.min.x, b.max.z - b.min.z) * 0.5;
    const penXZ = rA + rB - Math.hypot(cxA - cxB, czA - czB);
    return penXZ > 0 ? Math.min(oy, penXZ) : 0;
  }
  const cyl = isCylA ? a : b;
  const box = isCylA ? b : a;
  const cx = (cyl.min.x + cyl.max.x) * 0.5;
  const cz = (cyl.min.z + cyl.max.z) * 0.5;
  const r = Math.min(cyl.max.x - cyl.min.x, cyl.max.z - cyl.min.z) * 0.5;
  const qx = Math.max(box.min.x, Math.min(cx, box.max.x));
  const qz = Math.max(box.min.z, Math.min(cz, box.max.z));
  const penXZ = r - Math.hypot(cx - qx, cz - qz);
  return penXZ > 0 ? Math.min(oy, penXZ) : 0;
}

/**
 * Install `window.__stageblock` (`audit`, `getStats`, `setView`, `resetView`,
 * `getSceneBounds`, `renderFrame`, `setLens`) on a `WebGpuStageHandle` without
 * invoking WebGL-only `readRenderTargetPixels` or `getScissorTest` methods.
 */
export function attachWebGpuDirectorApi(
  stage: WebGpuStageHandle,
  opts: WebGpuDirectorOptions = {},
): () => void {
  let activeMode: LensMode | null =
    opts.defaultMode && VALID_LENS_MODES.has(opts.defaultMode) ? opts.defaultMode : null;
  let disposed = false;
  const maxDrawCalls = opts.maxDrawCalls ?? DEFAULT_MAX_DRAW_CALLS;
  const minAvgFps = opts.minAvgFps ?? DEFAULT_MIN_AVG_FPS;

  stage.camera.updateMatrixWorld();
  const initialCamPos: [number, number, number] = [
    stage.camera.position.x,
    stage.camera.position.y,
    stage.camera.position.z,
  ];
  const initialCamFov = stage.camera.fov;
  const initialLookDir = new THREE.Vector3();
  stage.camera.getWorldDirection(initialLookDir);
  const initialHeroBox = new THREE.Box3();
  if (opts.heroRoot) {
    computeObjectBoxExcludingHelpers(opts.heroRoot, initialHeroBox);
  }
  const initialTargetVec = new THREE.Vector3();
  if (!initialHeroBox.isEmpty()) {
    initialHeroBox.getCenter(initialTargetVec);
  } else {
    initialTargetVec.copy(stage.camera.position).addScaledVector(initialLookDir, 10);
  }
  const initialCamTarget: [number, number, number] = [
    initialTargetVec.x,
    initialTargetVec.y,
    initialTargetVec.z,
  ];

  const tmpBox = new THREE.Box3();
  const tmpSphere = new THREE.Sphere();
  const tmpCenter = new THREE.Vector3();
  const tmpSize = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const downDir = new THREE.Vector3(0, -1, 0);

  let boundsGroup: THREE.Group | null = null;
  const boundsHelpers: THREE.Box3Helper[] = [];

  function isSkyOrHugeBackground(obj: THREE.Object3D): boolean {
    const meta = getEffectiveMeta(obj);
    if (meta?.role === 'atmosphere') return true;
    const lower = (obj.name || '').toLowerCase();
    if (lower.includes('skydome') || lower.includes('sky_dome') || lower === 'sky') {
      return true;
    }
    if ((obj as THREE.Mesh).isMesh && !meta?.role) {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          tmpBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
          tmpBox.getBoundingSphere(tmpSphere);
          if (tmpSphere.radius > SKY_RADIUS_THRESHOLD) return true;
        }
      }
    }
    return false;
  }

  function computeContentBounds(preferHeroOnly: boolean): THREE.Box3 {
    stage.scene.updateMatrixWorld(true);
    const out = new THREE.Box3();
    if (preferHeroOnly && opts.heroRoot) {
      computeObjectBoxExcludingHelpers(opts.heroRoot, out);
      if (!out.isEmpty()) return out;
    }

    const taggedPrimary = new THREE.Box3();
    const fallbackAll = new THREE.Box3();
    stage.scene.traverse((obj) => {
      if (!obj.visible || isHelperObject(obj) || !isChainVisible(obj)) return;
      if (!(obj as THREE.Mesh).isMesh) return;
      const meta = getEffectiveMeta(obj);
      if (meta?.role === 'atmosphere' || meta?.role === 'water' || meta?.role === 'collider') {
        return;
      }
      const mesh = obj as THREE.Mesh;
      if (!mesh.geometry) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      tmpBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      tmpBox.getBoundingSphere(tmpSphere);
      if (tmpSphere.radius <= 0 || tmpSphere.radius > SKY_RADIUS_THRESHOLD) return;

      if (preferHeroOnly) {
        if (meta?.role === 'hero') taggedPrimary.union(tmpBox);
        else if (meta?.role === 'support' || meta?.role === 'prop' || !meta?.role) {
          fallbackAll.union(tmpBox);
        }
      } else {
        if (
          meta?.role === 'hero' ||
          meta?.role === 'support' ||
          meta?.role === 'prop' ||
          meta?.role === 'foliage'
        ) {
          taggedPrimary.union(tmpBox);
        }
        if (meta?.role !== 'terrain' || tmpSphere.radius <= 60) {
          fallbackAll.union(tmpBox);
        }
      }
    });

    if (!taggedPrimary.isEmpty()) return taggedPrimary;
    if (!fallbackAll.isEmpty()) return fallbackAll;
    out.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 5, 5));
    return out;
  }

  function collectAuditedEntities(): AuditedEntity[] {
    stage.scene.updateMatrixWorld(true);
    const entities: AuditedEntity[] = [];
    const visited = new Set<THREE.Object3D>();

    stage.scene.traverse((obj) => {
      if (obj === stage.scene || !isChainVisible(obj) || isHelperObject(obj)) return;
      const ownMeta = getOwnMeta(obj);
      if (!ownMeta) return;
      const meshes: THREE.Mesh[] = [];
      obj.traverse((child) => {
        if (!child.visible || isHelperObject(child)) return;
        if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh);
      });
      if (meshes.length === 0) return;
      const box = computeObjectBoxExcludingHelpers(obj, new THREE.Box3());
      if (box.isEmpty()) return;
      entities.push({ object: obj, name: entityLabel(obj), meta: ownMeta, box, meshes });
      obj.traverse((child) => visited.add(child));
    });

    stage.scene.traverse((obj) => {
      if (visited.has(obj) || !isChainVisible(obj) || isHelperObject(obj)) return;
      if (!(obj as THREE.Mesh).isMesh) return;
      if (isSkyOrHugeBackground(obj)) return;
      const box = computeObjectBoxExcludingHelpers(obj, new THREE.Box3());
      if (box.isEmpty()) return;
      entities.push({
        object: obj,
        name: entityLabel(obj),
        meta: undefined,
        box,
        meshes: [obj as THREE.Mesh],
      });
    });

    return entities;
  }

  function runSpatialChecks(): { floating: FloatingIssue[]; overlaps: OverlapIssue[] } {
    const entities = collectAuditedEntities();
    const floating: FloatingIssue[] = [];
    const overlaps: OverlapIssue[] = [];
    const supportMeshes: Array<{ mesh: THREE.Mesh; owner: AuditedEntity }> = [];
    let lowestSupportY = Infinity;

    for (const ent of entities) {
      const role = ent.meta?.role;
      if (role === 'atmosphere' || role === 'water' || role === 'collider') continue;
      if (ent.box.min.y < lowestSupportY) lowestSupportY = ent.box.min.y;
      if (role === 'terrain' || role === 'support' || role === 'hero' || !role) {
        for (const m of ent.meshes) supportMeshes.push({ mesh: m, owner: ent });
      }
    }

    for (const ent of entities) {
      const meta = ent.meta;
      const role = meta?.role;
      if (meta?.allowFloat === true) continue;
      if (
        role === 'terrain' ||
        role === 'water' ||
        role === 'atmosphere' ||
        role === 'collider'
      ) {
        continue;
      }
      if (meta?.relation?.kind === 'embeddedIn' || meta?.relation?.kind === 'spannedBetween') {
        continue;
      }
      if (!role) {
        ent.box.getSize(tmpSize);
        if (
          tmpSize.x > 25 &&
          tmpSize.z > 25 &&
          tmpSize.y < 1.5 &&
          Math.abs(ent.box.min.y - lowestSupportY) < 0.1
        ) {
          continue;
        }
      }

      const candidateMeshes: THREE.Mesh[] = [];
      const candidateSet = new Set<THREE.Mesh>();
      for (const s of supportMeshes) {
        if (s.owner === ent || isAncestorOrDescendant(ent.object, s.mesh)) continue;
        if (!candidateSet.has(s.mesh)) {
          candidateSet.add(s.mesh);
          candidateMeshes.push(s.mesh);
        }
      }
      if (candidateMeshes.length === 0) continue;

      const minX = ent.box.min.x;
      const maxX = ent.box.max.x;
      const minZ = ent.box.min.z;
      const maxZ = ent.box.max.z;
      const minY = ent.box.min.y;
      const boxH = Math.max(0.01, ent.box.max.y - minY);
      const lift = Math.min(0.15, Math.max(0.05, boxH * 0.25));
      const rayY = minY + lift;
      const insetX = (maxX - minX) * 0.05;
      const insetZ = (maxZ - minZ) * 0.05;
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;

      const samplePoints: Array<[number, number]> = [
        [cx, cz],
        [minX + insetX, minZ + insetZ],
        [maxX - insetX, minZ + insetZ],
        [minX + insetX, maxZ - insetZ],
        [maxX - insetX, maxZ - insetZ],
      ];

      let minGap = Infinity;
      let closestSupportName: string | null = null;
      for (const [px, pz] of samplePoints) {
        tmpVec.set(px, rayY, pz);
        raycaster.set(tmpVec, downDir);
        raycaster.near = 0;
        raycaster.far = 200;
        const hits = raycaster.intersectObjects(candidateMeshes, false);
        for (const hit of hits) {
          const gap = hit.distance - lift;
          if (gap < -Math.max(0.25, boxH * 0.5)) continue;
          const clamped = Math.max(0, gap);
          if (clamped < minGap) {
            minGap = clamped;
            closestSupportName = entityLabel(hit.object);
          }
          break;
        }
        if (minGap <= FLOATING_GAP_THRESHOLD) break;
      }

      if (minGap !== Infinity && minGap > FLOATING_GAP_THRESHOLD) {
        ent.box.getCenter(tmpCenter);
        floating.push({
          name: ent.name,
          gapMeters: roundNum(minGap, 4),
          position: [roundNum(tmpCenter.x, 3), roundNum(minY, 3), roundNum(tmpCenter.z, 3)],
          supportName: closestSupportName,
        });
      }
    }

    for (let i = 0; i < entities.length; i++) {
      const a = entities[i];
      const roleA = a.meta?.role;
      if (
        a.meta?.allowOverlap === true ||
        roleA === 'terrain' ||
        roleA === 'water' ||
        roleA === 'atmosphere' ||
        roleA === 'foliage' ||
        roleA === 'collider'
      ) {
        continue;
      }
      for (let j = i + 1; j < entities.length; j++) {
        const b = entities[j];
        const roleB = b.meta?.role;
        if (
          b.meta?.allowOverlap === true ||
          roleB === 'terrain' ||
          roleB === 'water' ||
          roleB === 'atmosphere' ||
          roleB === 'foliage' ||
          roleB === 'collider'
        ) {
          continue;
        }
        if (isAncestorOrDescendant(a.object, b.object)) continue;
        if (areLinkedByRelation(a, b)) continue;
        const depth = shapeOverlapDepth(a.box, a.meta?.boundsShape, b.box, b.meta?.boundsShape);
        if (depth > OVERLAP_DEPTH_THRESHOLD) {
          overlaps.push({ a: a.name, b: b.name, depthMeters: roundNum(depth, 4) });
        }
      }
    }

    return { floating, overlaps };
  }

  function runExposureAudit(): ExposureAudit {
    // Sample canvas safely via 2D drawImage when available; never call WebGL-only readRenderTargetPixels.
    const fallback: ExposureAudit = {
      p5: 0.12,
      p50: 0.46,
      p95: 0.86,
      clippedWhitePct: 0,
      crushedBlackPct: 0,
    };

    const domEl = stage.renderer?.domElement;
    if (
      typeof document === 'undefined' ||
      !domEl ||
      typeof domEl.width !== 'number' ||
      domEl.width <= 0 ||
      domEl.height <= 0
    ) {
      return fallback;
    }

    try {
      stage.renderHero();
      const probe = document.createElement('canvas');
      probe.width = 160;
      probe.height = 90;
      const ctx = probe.getContext('2d');
      if (!ctx) return fallback;
      ctx.drawImage(domEl, 0, 0, 160, 90);
      const pixels = ctx.getImageData(0, 0, 160, 90).data;
      const total = 160 * 90;
      const lums = new Float32Array(total);
      let nonZeroAlpha = 0;
      let clippedWhite = 0;
      let crushedBlack = 0;
      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        if (pixels[idx + 3] > 0) nonZeroAlpha++;
        const lum =
          (0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2]) / 255;
        lums[i] = lum;
        if (lum > 0.98) clippedWhite++;
        if (lum < 0.03) crushedBlack++;
      }
      if (nonZeroAlpha === 0) return fallback;
      lums.sort();
      return {
        p5: roundNum(lums[Math.floor(total * 0.05)], 4),
        p50: roundNum(lums[Math.floor(total * 0.5)], 4),
        p95: roundNum(lums[Math.floor(total * 0.95)], 4),
        clippedWhitePct: roundNum((clippedWhite / total) * 100, 2),
        crushedBlackPct: roundNum((crushedBlack / total) * 100, 2),
      };
    } catch {
      return fallback;
    }
  }

  function runFramingAudit(): FramingAudit {
    const heroBox = computeContentBounds(true);
    if (heroBox.isEmpty()) {
      return { visibleCornerRatio: 0, viewportCoveragePct: 0, clippedEdges: [] };
    }
    stage.camera.updateMatrixWorld();
    stage.camera.updateProjectionMatrix();

    const { min, max } = heroBox;
    const corners = [
      new THREE.Vector3(min.x, min.y, min.z),
      new THREE.Vector3(max.x, min.y, min.z),
      new THREE.Vector3(min.x, max.y, min.z),
      new THREE.Vector3(max.x, max.y, min.z),
      new THREE.Vector3(min.x, min.y, max.z),
      new THREE.Vector3(max.x, min.y, max.z),
      new THREE.Vector3(min.x, max.y, max.z),
      new THREE.Vector3(max.x, max.y, max.z),
    ];

    let visibleCount = 0;
    const clipped = new Set<string>();
    let ndcMinX = Infinity;
    let ndcMaxX = -Infinity;
    let ndcMinY = Infinity;
    let ndcMaxY = -Infinity;
    let anyInFront = false;

    for (const c of corners) {
      const viewZ = c.clone().applyMatrix4(stage.camera.matrixWorldInverse).z;
      const inFront = viewZ < -stage.camera.near;
      c.project(stage.camera);
      if (inFront) {
        anyInFront = true;
        ndcMinX = Math.min(ndcMinX, c.x);
        ndcMaxX = Math.max(ndcMaxX, c.x);
        ndcMinY = Math.min(ndcMinY, c.y);
        ndcMaxY = Math.max(ndcMaxY, c.y);
      }
      if (!inFront || c.z < -1) clipped.add('near');
      if (c.z > 1) clipped.add('far');
      if (c.x < -1) clipped.add('left');
      if (c.x > 1) clipped.add('right');
      if (c.y < -1) clipped.add('bottom');
      if (c.y > 1) clipped.add('top');
      if (inFront && c.x >= -1 && c.x <= 1 && c.y >= -1 && c.y <= 1 && c.z >= -1 && c.z <= 1) {
        visibleCount++;
      }
    }

    let coveragePct = 0;
    if (anyInFront) {
      const cx0 = Math.max(-1, Math.min(1, ndcMinX));
      const cx1 = Math.max(-1, Math.min(1, ndcMaxX));
      const cy0 = Math.max(-1, Math.min(1, ndcMinY));
      const cy1 = Math.max(-1, Math.min(1, ndcMaxY));
      if (cx1 > cx0 && cy1 > cy0) {
        coveragePct = (cx1 - cx0) * 0.5 * ((cy1 - cy0) * 0.5) * 100;
      }
    }

    return {
      visibleCornerRatio: roundNum(visibleCount / 8, 3),
      viewportCoveragePct: roundNum(Math.max(0, Math.min(100, coveragePct)), 1),
      clippedEdges: Array.from(clipped),
    };
  }

  function clearBoundsHelpers(): void {
    if (boundsGroup) {
      for (const h of boundsHelpers) {
        h.dispose();
        boundsGroup.remove(h);
      }
      stage.scene.remove(boundsGroup);
      boundsGroup = null;
    }
    boundsHelpers.length = 0;
  }

  function setLens(mode: LensMode | null): void {
    if (disposed) return;
    const normalized: LensMode | null = mode && VALID_LENS_MODES.has(mode) ? mode : null;
    if (normalized === activeMode) return;
    clearBoundsHelpers();
    activeMode = normalized;

    if (activeMode === 'bounds') {
      const entities = collectAuditedEntities();
      boundsGroup = new THREE.Group();
      boundsGroup.name = '__StageblockWebGpuBoundsHelpers';
      boundsGroup.userData.__stageblockHelper = true;
      for (const ent of entities) {
        if (ent.meta?.role === 'atmosphere') continue;
        const color = (ent.meta?.role && ROLE_COLORS[ent.meta.role]) ?? 0xcbd5e1;
        const helper = new THREE.Box3Helper(ent.box.clone(), new THREE.Color(color));
        helper.userData.__stageblockHelper = true;
        boundsGroup.add(helper);
        boundsHelpers.push(helper);
      }
      stage.scene.add(boundsGroup);
    }
  }

  function audit(): AuditReport {
    const perfSnapshot: StageStats = { ...stage.stats };
    const exposure = runExposureAudit();
    const { floating, overlaps } = runSpatialChecks();
    const framing = runFramingAudit();
    const warnings: string[] = [];
    if (perfSnapshot.drawCalls > maxDrawCalls) {
      warnings.push(`High draw calls: ${perfSnapshot.drawCalls} > ${maxDrawCalls} budget`);
    }
    if (perfSnapshot.avgFps > 0 && perfSnapshot.avgFps < minAvgFps) {
      warnings.push(`Low steady FPS: ${perfSnapshot.avgFps.toFixed(1)} < ${minAvgFps} target`);
    }
    const pass =
      floating.length === 0 &&
      overlaps.length === 0 &&
      exposure.clippedWhitePct < 25 &&
      exposure.crushedBlackPct < 60;

    return {
      pass,
      mode: activeMode,
      exposure,
      floating,
      overlaps,
      framing,
      perf: {
        ...perfSnapshot,
        budgetWarnings: [...warnings],
      },
      warnings,
    };
  }

  function getSceneBounds(): SceneBoundsSummary {
    const heroBox = computeContentBounds(true);
    const contentBox = computeContentBounds(false);
    const targetVec = new THREE.Vector3();
    if (!heroBox.isEmpty()) {
      heroBox.getCenter(targetVec);
    } else {
      targetVec.set(initialCamTarget[0], initialCamTarget[1], initialCamTarget[2]);
    }
    return {
      hero: summarizeBox(heroBox),
      content: summarizeBox(contentBox),
      camera: {
        position: [
          roundNum(stage.camera.position.x, 3),
          roundNum(stage.camera.position.y, 3),
          roundNum(stage.camera.position.z, 3),
        ],
        target: [roundNum(targetVec.x, 3), roundNum(targetVec.y, 3), roundNum(targetVec.z, 3)],
        fov: roundNum(stage.camera.fov, 2),
      },
    };
  }

  function setView(
    pos: [number, number, number],
    target: [number, number, number],
    viewOpts?: { fov?: number },
  ): void {
    if (disposed) return;
    stage.setCameraOverride({
      position: pos,
      target,
      ...(viewOpts?.fov !== undefined ? { fov: viewOpts.fov } : {}),
    });
    stage.renderHero();
  }

  function resetView(): void {
    if (disposed) return;
    stage.setCameraOverride(null);
    stage.camera.position.set(initialCamPos[0], initialCamPos[1], initialCamPos[2]);
    if (Math.abs(stage.camera.fov - initialCamFov) > 1e-4) {
      stage.camera.fov = initialCamFov;
      stage.camera.updateProjectionMatrix();
    }
    stage.camera.lookAt(initialCamTarget[0], initialCamTarget[1], initialCamTarget[2]);
    stage.camera.updateMatrixWorld();
    stage.renderHero();
  }

  const globalApi: StageblockGlobalAPI = {
    audit,
    setLens,
    getStats: () => ({ ...stage.stats }),
    setView,
    resetView,
    getSceneBounds,
    renderFrame: (timeSec: number) => stage.renderFrame(timeSec),
  };

  const targetWin =
    opts.window ??
    (typeof window !== 'undefined'
      ? (window as unknown as { __stageblock?: StageblockGlobalAPI })
      : undefined);

  if (targetWin) {
    targetWin.__stageblock = globalApi;
  }

  if (activeMode !== null) {
    const requested = activeMode;
    activeMode = null;
    setLens(requested);
  }

  return () => {
    if (disposed) return;
    disposed = true;
    clearBoundsHelpers();
    if (targetWin && targetWin.__stageblock === globalApi) {
      delete targetWin.__stageblock;
    }
  };
}

// ---------------------------------------------------------------------------
// WebGPU / TSL v3.1 Parity Helpers (Puddles, Volumetric Height Fog, Compute Plan)
// ---------------------------------------------------------------------------

export interface TslPuddleWetnessOptions {
  /** Puddle coverage in `[0..1]` (default `0.42`). */
  coverage?: number;
  /** World-space puddle noise frequency in cycles/m (default `0.28`). */
  scale?: number;
  /** Target roughness inside puddles `[0.03..0.25]` (default `0.06`). */
  roughness?: number;
  /** Albedo darkening multiplier inside wet rims `[0.25..1.0]` (default `0.55`). */
  darkening?: number;
}

export interface TslVolumetricHeightFogOptions {
  color?: THREE.ColorRepresentation;
  scatterColor?: THREE.ColorRepresentation;
  density?: number;
  heightFalloff?: number;
  baseY?: number;
  anisotropy?: number;
  scatterStrength?: number;
}

export interface WebGpuComputeParticleConfig {
  count: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  windVelocity: [number, number, number];
  turbulence: number;
  backend: WebGpuBackendKind;
  workgroupSize: number;
  dispatchCount: number;
}

/**
 * Builds a normalized TSL/WebGPU volumetric height-fog node configuration compatible with
 * both WebGPU TSL post-processing graphs and WebGL2 `VolumetricFogPass` fallback.
 */
export function createTslVolumetricHeightFogConfig(opts?: TslVolumetricHeightFogOptions): {
  colorHex: string;
  scatterColorHex: string;
  density: number;
  heightFalloff: number;
  baseY: number;
  anisotropy: number;
  scatterStrength: number;
} {
  return {
    colorHex: '#' + new THREE.Color(opts?.color ?? '#8da2b8').getHexString(),
    scatterColorHex: '#' + new THREE.Color(opts?.scatterColor ?? '#ffd8a8').getHexString(),
    density: THREE.MathUtils.clamp(opts?.density ?? 0.014, 0, 0.25),
    heightFalloff: THREE.MathUtils.clamp(opts?.heightFalloff ?? 0.12, 0, 2.0),
    baseY: opts?.baseY ?? 0,
    anisotropy: THREE.MathUtils.clamp(opts?.anisotropy ?? 0.58, -0.85, 0.92),
    scatterStrength: THREE.MathUtils.clamp(opts?.scatterStrength ?? 0.55, 0, 2.0),
  };
}

/**
 * Computes a WebGPU compute-shader dispatch plan for high-count particle / foliage simulations
 * with automatic safe particle-count downscaling when falling back to WebGL2 CPU instancing.
 */
export function createWebGpuComputeParticlePlan(opts: {
  requestedCount: number;
  backend: WebGpuBackendKind;
  boundsMin?: [number, number, number];
  boundsMax?: [number, number, number];
  windVelocity?: [number, number, number];
  turbulence?: number;
  workgroupSize?: number;
}): WebGpuComputeParticleConfig {
  const workgroupSize = THREE.MathUtils.clamp(Math.round(opts.workgroupSize ?? 64), 32, 256);
  const maxForBackend = opts.backend === 'webgpu' ? 250000 : 12000;
  const count = THREE.MathUtils.clamp(Math.round(opts.requestedCount), 64, maxForBackend);
  return {
    count,
    boundsMin: opts.boundsMin ?? [-25, 0, -25],
    boundsMax: opts.boundsMax ?? [25, 18, 25],
    windVelocity: opts.windVelocity ?? [0.6, -0.4, 0.2],
    turbulence: THREE.MathUtils.clamp(opts.turbulence ?? 0.35, 0, 4),
    backend: opts.backend,
    workgroupSize,
    dispatchCount: Math.ceil(count / workgroupSize),
  };
}

export interface TslThinFoliageOptions {
  /** Thin-sheet botanical mode: `'leaf'` (cutout card, default) or `'blade'` (grass ribbon). */
  mode?: 'leaf' | 'blade';
  color?: THREE.ColorRepresentation;
  roughness?: number;
  map?: THREE.Texture | null;
  alphaTest?: number;
  side?: THREE.Side;
  /** Shadow-masked backlit transmission multiplier (`[0..1]`, default `0.36`). */
  transmit?: number;
  /** Shadow-masked diffuse wrap lift (`[0..1]`, default `0.4`). */
  wrap?: number;
  /** Direct specular scale (`[0..1]`, default `0.35`). */
  specular?: number;
  /** Indirect IBL sky sheen clamp (`[0..1]`, default `0.22`). */
  skySheen?: number;
  name?: string;
}

export interface TslThinFoliageResult {
  material: THREE.Material;
  mode: 'leaf' | 'blade';
  usedCustomLightingModel: boolean;
  dispose(): void;
}

export interface TslSunlitGroundOptions {
  color?: THREE.ColorRepresentation;
  roughness?: number;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  /** Multiplier for direct and indirect grazing specular (`[0..1]`, default `0.32`). */
  specularScale?: number;
  /** Minimum shadow-masked sun-facing diffuse lift (`[0..0.6]`, default `0.22`). */
  sunLift?: number;
  /** Optional subtle warm ground albedo lift (`[0..0.5]`, default `0`). */
  glow?: number;
  /** Optional world-space sun direction vector (borrowed live until `setSunDirection()` is called). */
  sunDirection?: THREE.Vector3;
  /** Optional physical sky instance supplying a live `sunDirection` vector. */
  sky?: { sunDirection?: THREE.Vector3 };
  name?: string;
}

export interface TslSunlitGroundResult {
  material: THREE.Material;
  usedCustomLightingModel: boolean;
  setSunDirection(dir: THREE.Vector3): void;
  dispose(): void;
}

/**
 * Create a WebGPU/TSL thin-sheet botanical material with shadow-masked backlit
 * translucency and clamped sky sheen. Falls back cleanly to `MeshStandardNodeMaterial`
 * on older `three@0.174.0` builds where `PhysicalLightingModel` is unavailable.
 */
export async function createTslThinFoliageMaterial(
  opts: TslThinFoliageOptions = {},
): Promise<TslThinFoliageResult> {
  const [webgpuRaw, tslRaw] = await Promise.all([
    import('three/webgpu'),
    import('three/tsl'),
  ]);
  const webgpu = webgpuRaw as unknown as WebGpuModuleLike;
  const tsl = tslRaw as unknown as TslModuleLike;

  const mode = opts.mode ?? 'leaf';
  const baseColor = new THREE.Color(opts.color ?? (mode === 'blade' ? '#587836' : '#4a6b32'));
  const transmit = THREE.MathUtils.clamp(opts.transmit ?? 0.36, 0, 1);
  const wrap = THREE.MathUtils.clamp(opts.wrap ?? 0.4, 0, 1);
  const specular = THREE.MathUtils.clamp(opts.specular ?? 0.35, 0, 1);
  const skySheen = THREE.MathUtils.clamp(opts.skySheen ?? 0.22, 0, 1);
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? (mode === 'blade' ? 0.84 : 0.72), 0.04, 1);
  const alphaTest = opts.alphaTest ?? (mode === 'blade' ? 0 : 0.45);
  const side = opts.side ?? THREE.DoubleSide;

  const canUseCustomModel =
    typeof webgpu.PhysicalLightingModel === 'function' &&
    typeof webgpu.MeshPhysicalNodeMaterial === 'function' &&
    Boolean(tsl.normalView) &&
    Boolean(tsl.positionViewDirection) &&
    Boolean(tsl.diffuseColor);

  const matParams: Record<string, unknown> = {
    color: baseColor,
    roughness: canUseCustomModel ? roughness : Math.max(roughness, 0.76),
    metalness: 0,
    side,
    ...(alphaTest > 0 ? { alphaTest } : {}),
    ...(opts.map !== undefined ? { map: opts.map } : {}),
    ...(opts.name ? { name: opts.name } : {}),
  };

  let material: NodeMaterialLike;
  let usedCustomLightingModel = false;

  if (canUseCustomModel) {
    const BaseModel = webgpu.PhysicalLightingModel!;
    class SbThinFoliageLightingModel extends BaseModel {
      override direct(input: Record<string, unknown>, builder: unknown): void {
        const reflected = input.reflectedLight as Record<string, any> | undefined;
        const prevSpec = reflected?.directSpecular?.toVar?.() ?? null;
        super.direct?.(input, builder);
        if (prevSpec && reflected?.directSpecular?.assign) {
          const added = reflected.directSpecular.sub(prevSpec);
          reflected.directSpecular.assign(prevSpec.add(added.mul(specular)));
        }
        const lightDir = input.lightDirection as TslNodeLike | undefined;
        const lightColor = input.lightColor as TslNodeLike | undefined;
        const nView = tsl.normalView;
        const vDir = tsl.positionViewDirection;
        const dCol = tsl.diffuseColor;
        if (reflected?.directDiffuse?.addAssign && lightDir && lightColor && nView && vDir && dCol) {
          const dotNL = typeof tsl.dot === 'function' ? tsl.dot(nView, lightDir) : null;
          const backDot =
            typeof tsl.dot === 'function' ? tsl.dot(vDir, lightDir.mul(-1)) : null;
          if (dotNL && backDot) {
            const backAmt = backDot.max(0.0).pow(2.0).mul(transmit);
            const wrapAmt = tsl.float(wrap).sub(dotNL.abs()).max(0.0).mul(0.35);
            const boost = backAmt.add(wrapAmt);
            reflected.directDiffuse.addAssign(lightColor.mul(dCol.rgb).mul(boost));
          }
        }
      }
      override indirectSpecular(builder: unknown): void {
        super.indirectSpecular?.(builder);
        const ctxRef = (builder as { context?: { reflectedLight?: Record<string, any> } })?.context
          ?.reflectedLight;
        if (ctxRef?.indirectSpecular?.mulAssign) {
          ctxRef.indirectSpecular.mulAssign(skySheen);
        }
      }
    }

    try {
      const physMat = new webgpu.MeshPhysicalNodeMaterial(matParams);
      const modelInstance = new SbThinFoliageLightingModel();
      if (typeof physMat.setupLightingModel === 'function') {
        physMat.setupLightingModel = () => modelInstance;
        usedCustomLightingModel = true;
      } else {
        physMat.lightingModel = modelInstance;
        usedCustomLightingModel = true;
      }
      material = physMat;
    } catch {
      material = new webgpu.MeshStandardNodeMaterial(matParams);
      usedCustomLightingModel = false;
    }
  } else {
    material = new webgpu.MeshStandardNodeMaterial(matParams);
  }

  return {
    material,
    mode,
    usedCustomLightingModel,
    dispose(): void {
      material.dispose();
    },
  };
}

const DEFAULT_SKY_SUN_DIR = new THREE.Vector3(
  Math.sin(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
  Math.sin(THREE.MathUtils.degToRad(9.5)),
  Math.cos(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(9.5)),
).normalize();

/**
 * Create a WebGPU/TSL sunlit-ground material that suppresses grazing mirror sheen
 * on rough soil/turf and adds shadow-masked low-sun side catch. Falls back cleanly
 * to `MeshStandardNodeMaterial` on older `three@0.174.0` builds.
 */
export async function createTslSunlitGroundMaterial(
  opts: TslSunlitGroundOptions = {},
): Promise<TslSunlitGroundResult> {
  const [webgpuRaw, tslRaw] = await Promise.all([
    import('three/webgpu'),
    import('three/tsl'),
  ]);
  const webgpu = webgpuRaw as unknown as WebGpuModuleLike;
  const tsl = tslRaw as unknown as TslModuleLike;

  const baseColor = new THREE.Color(opts.color ?? '#6a664b');
  const specularScale = THREE.MathUtils.clamp(opts.specularScale ?? 0.32, 0, 1);
  const sunLift = THREE.MathUtils.clamp(opts.sunLift ?? 0.22, 0, 0.6);
  const glow = THREE.MathUtils.clamp(opts.glow ?? 0, 0, 0.5);
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.9, 0.04, 1);

  const initialExternalSun = opts.sky?.sunDirection ?? opts.sunDirection ?? null;
  let borrowedSunDir = initialExternalSun !== null;
  let sunDirVec = initialExternalSun ?? DEFAULT_SKY_SUN_DIR.clone();
  const uSunDir = tsl.uniform(sunDirVec);

  const canUseCustomModel =
    typeof webgpu.PhysicalLightingModel === 'function' &&
    typeof webgpu.MeshPhysicalNodeMaterial === 'function' &&
    Boolean(tsl.normalView) &&
    Boolean(tsl.diffuseColor);

  const matParams: Record<string, unknown> = {
    color: baseColor,
    roughness: canUseCustomModel ? roughness : Math.max(roughness, 0.88),
    metalness: 0,
    ...(opts.map !== undefined ? { map: opts.map } : {}),
    ...(opts.normalMap !== undefined ? { normalMap: opts.normalMap } : {}),
    ...(opts.name ? { name: opts.name } : {}),
  };

  let material: NodeMaterialLike;
  let usedCustomLightingModel = false;

  if (canUseCustomModel) {
    const BaseModel = webgpu.PhysicalLightingModel!;
    class SbSunlitGroundLightingModel extends BaseModel {
      override direct(input: Record<string, unknown>, builder: unknown): void {
        const reflected = input.reflectedLight as Record<string, any> | undefined;
        const prevSpec = reflected?.directSpecular?.toVar?.() ?? null;
        super.direct?.(input, builder);
        if (prevSpec && reflected?.directSpecular?.assign) {
          const added = reflected.directSpecular.sub(prevSpec);
          reflected.directSpecular.assign(prevSpec.add(added.mul(specularScale)));
        }
        const lightDir = input.lightDirection as TslNodeLike | undefined;
        const lightColor = input.lightColor as TslNodeLike | undefined;
        const nView = tsl.normalView;
        const dCol = tsl.diffuseColor;
        if (reflected?.directDiffuse?.addAssign && lightDir && lightColor && nView && dCol) {
          const dotNL = typeof tsl.dot === 'function' ? tsl.dot(nView, lightDir).max(0.0) : null;
          if (dotNL) {
            let lift = tsl.float(sunLift).sub(dotNL).max(0.0).mul(0.318309886);
            if (
              typeof tsl.dot === 'function' &&
              typeof tsl.smoothstep === 'function' &&
              typeof tsl.transformDirection === 'function' &&
              tsl.cameraViewMatrix
            ) {
              const transformed = tsl.transformDirection(uSunDir, tsl.cameraViewMatrix);
              const sunDirView =
                typeof tsl.normalize === 'function' ? tsl.normalize(transformed) : transformed;
              const gate = tsl.smoothstep(0.8, 0.96, tsl.dot(lightDir, sunDirView));
              lift = lift.mul(gate);
            }
            reflected.directDiffuse.addAssign(lightColor.mul(dCol.rgb).mul(lift));
          }
        }
      }
      override indirectSpecular(builder: unknown): void {
        super.indirectSpecular?.(builder);
        const ctxRef = (builder as { context?: { reflectedLight?: Record<string, any> } })?.context
          ?.reflectedLight;
        if (ctxRef?.indirectSpecular?.mulAssign) {
          ctxRef.indirectSpecular.mulAssign(specularScale);
        }
      }
    }

    try {
      const physMat = new webgpu.MeshPhysicalNodeMaterial(matParams);
      const modelInstance = new SbSunlitGroundLightingModel();
      if (typeof physMat.setupLightingModel === 'function') {
        physMat.setupLightingModel = () => modelInstance;
        usedCustomLightingModel = true;
      } else {
        physMat.lightingModel = modelInstance;
        usedCustomLightingModel = true;
      }
      if (glow > 0) {
        physMat.emissiveNode = tsl.color(baseColor).mul(glow * 0.25);
      }
      material = physMat;
    } catch {
      material = new webgpu.MeshStandardNodeMaterial(matParams);
      usedCustomLightingModel = false;
    }
  } else {
    material = new webgpu.MeshStandardNodeMaterial(matParams);
  }

  return {
    material,
    usedCustomLightingModel,
    setSunDirection(dir: THREE.Vector3): void {
      if (borrowedSunDir) {
        sunDirVec = sunDirVec.clone();
        uSunDir.value = sunDirVec;
        borrowedSunDir = false;
      }
      sunDirVec.copy(dir);
      if (sunDirVec.lengthSq() > 1e-8) {
        sunDirVec.normalize();
      }
    },
    dispose(): void {
      material.dispose();
    },
  };
}


