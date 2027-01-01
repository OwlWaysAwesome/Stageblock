import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import {
  createColumn,
  createPipeOrCable,
  createRoof,
  createStaircase,
  createWallWithOpenings,
  type ArchitecturePartHandle,
  type WallOpeningSpec,
} from './architecture';
import {
  createStage,
  type DofPassOptions,
  type LutPreset,
  type MotionBlurPassOptions,
  type OpticalPassOptions,
  type StageHandle,
  type StageOptions,
  type StageQualityTier,
  type StageStats,
  type VolumetricFogPassOptions,
} from './stage';
import {
  createPhysicalSky,
  type PhysicalSkyHandle,
  type PhysicalSkyOptions,
  type SkyArtDirectionInput,
  type SkyCloudsOptions,
} from './sky';
import {
  createAreaLight,
  createCoupledRig,
  type AreaLightHandle,
  type CoupledRigHandle,
  type CoupledRigOptions,
  type RigPreset,
} from './rig';
import {
  createTerrain,
  type TerrainCarveProfile,
  type TerrainHandle,
  type TerrainLayerSpec,
  type TerrainSplineCarveSpec,
} from './terrain';
import {
  createWater,
  type WaterHandle,
  type WaterMode,
  type WaterOptions,
} from './water';
import {
  createMaterialRecipe,
  createProceduralPbrMaps,
  type MaterialRecipeKind,
  type ProceduralPbrMapsHandle,
  type ProceduralPbrPattern,
} from './materials';
import {
  applySurfaceWeathering,
  type SurfaceWeatheringOptions,
} from './weathering';
import {
  loadModel,
  loadPbrMaterial,
  type LoadedModel,
  type LoadedPbrMaterial,
  type QualityProfile,
} from './assets';
import {
  createArch,
  createBeveledBoxGeometry,
  createBranchingTree,
  createMolding,
  createSculptedRockGeometry,
  createStructuralBeamGeometry,
  type ArchProfileKind,
  type MoldingProfileKind,
  type SculptedRockStyle,
  type StructuralBeamProfile,
  type TreeStyle,
} from './geo';
import {
  loadSplat,
  type GaussianSplatHandle,
} from './splats';
import {
  attachDirectorLens,
  type DirectorLensHandle,
  type DirectorLensOptions,
  type LensMode,
} from './lens';

export type Vec3Tuple = [number, number, number];

export type SceneRole =
  | 'hero'
  | 'support'
  | 'prop'
  | 'foliage'
  | 'terrain'
  | 'water'
  | 'collider'
  | 'atmosphere';

export interface SceneStageSpec {
  quality?: StageQualityTier;
  fov?: number;
  near?: number;
  far?: number;
  exposure?: number;
  maxDpr?: number;
  adaptiveQuality?: boolean;
  gtao?: boolean;
  gtaoScale?: number;
  volumetricFog?: boolean | VolumetricFogPassOptions;
  bloom?: boolean;
  bloomScale?: number;
  bloomThreshold?: number;
  bloomStrength?: number;
  bloomRadius?: number;
  dof?:
    | boolean
    | {
        enabled?: boolean;
        focusDistance?: number;
        focusTarget?: Vec3Tuple;
        focusRange?: number;
        aperture?: number;
        maxBlur?: number;
        samples?: number;
      };
  motionBlur?: boolean | MotionBlurPassOptions;
  lut?:
    | boolean
    | LutPreset
    | {
        enabled?: boolean;
        preset?: LutPreset;
        cubeUrl?: string;
        intensity?: number;
      };
  optical?:
    | boolean
    | {
        grain?: number;
        vignette?: number;
        chroma?: number;
        saturation?: number;
        vibrance?: number;
        contrast?: number;
        warmth?: number;
        halation?: number;
        splitToneStrength?: number;
        shadowTint?: string;
        highlightTint?: string;
        sharpen?: number;
        anamorphic?: number;
        anamorphicTint?: string;
      };
  shadows?: boolean;
  background?: string;
}

export interface SceneSkySpec {
  time?: number;
  azimuthOffsetDeg?: number;
  envIntensity?: number;
  skyRadius?: number;
  shadowMapSize?: number;
  shadowFrustumSize?: number;
  mistStartDist?: number;
  mistEndDist?: number;
  mistMaxOpacity?: number;
  mistHeightFalloff?: number;
  mistBaseY?: number;
  mistAwayColor?: string;
  valleyMistDensity?: number;
  valleyMistFalloff?: number;
  valleyMistBaseY?: number;
  sunlineY?: number | null;
  sunlineSoftness?: number;
  artDirection?: SkyArtDirectionInput;
  turbidity?: number;
  clouds?:
    | boolean
    | {
        enabled?: boolean;
        style?: 'volumetric' | 'stylized';
        coverage?: number;
        density?: number;
        softness?: number;
        scale?: number;
        altitude?: number;
        thickness?: number;
        windSpeed?: number;
        windDirection?: [number, number];
        silverLining?: number;
        tint?: string;
        shadowColor?: string;
      };
  bakeSky?: boolean;
  cirrus?: number;
}

export interface SceneRigSpec {
  preset?: RigPreset;
  sunAzimuthDeg?: number;
  sunElevationDeg?: number;
  sunColor?: string;
  sunIntensity?: number;
  hemiIntensity?: number;
  skyTopColor?: string;
  skyHorizonColor?: string;
  groundColor?: string;
  fogColor?: string;
  fogDensity?: number;
  hdriUrl?: string;
  hdriBackground?: boolean;
  backgroundIntensity?: number;
  backgroundBlurriness?: number;
  exposure?: number;
  shadowMapSize?: number;
  shadowFrustumSize?: number;
  envIntensity?: number;
}

export interface SceneTerrainSpec {
  name?: string;
  size?: [number, number];
  segments?: [number, number];
  seed?: number;
  baseHeight?: number;
  maxHeight?: number;
  frequency?: number;
  octaves?: number;
  ridgeWeight?: number;
  cliffSlopeThreshold?: number;
  highAltitudeHeight?: number;
  noiseBlend?: number;
  sunlitGround?: boolean | { specularScale?: number; sunLift?: number; glow?: number };
  layers?: Array<{
    color?: string;
    roughness?: number;
    metalness?: number;
    scale?: number;
    normalScale?: number;
    triplanar?: boolean;
  }>;
  carves?: Array<{
    points: Vec3Tuple[];
    width: number;
    shoulderWidth?: number;
    depth?: number;
    bankRaise?: number;
    mode?: 'carve' | 'raise' | 'flatten-to-spline';
    profile?: TerrainCarveProfile;
    splatChannel?: 0 | 1 | 2 | 3;
    splatWeight?: number;
    closed?: boolean;
  }>;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface SceneWaterSpec {
  name?: string;
  mode?: WaterMode;
  waterLevel?: number;
  size?: [number, number] | { radius: number };
  deepColor?: string;
  shallowColor?: string;
  roughness?: number;
  waveSpeed?: number;
  waveScale?: number;
  caustics?: WaterOptions['caustics'];
  shoreFoam?: boolean;
  foamDepth?: number;
  opacity?: number;
  splineRiver?: {
    points: Vec3Tuple[];
    width?: number;
    segments?: number;
    crossSegments?: number;
    flowSpeed?: number;
    waveScale?: number;
    roughness?: number;
    deepColor?: string;
    shallowColor?: string;
    foamColor?: string;
    bankFoam?: number;
    slopeFoam?: number;
    caustics?: boolean;
    opacity?: number;
    yOffset?: number;
    name?: string;
  };
  waterfall?: {
    top?: Vec3Tuple;
    bottom?: Vec3Tuple;
    points?: Vec3Tuple[];
    width?: number;
    widthBottom?: number;
    curveOut?: number;
    flowSpeed?: number;
    waterColor?: string;
    foamColor?: string;
    opacity?: number;
    plungePool?: boolean | { radius?: number; foamIntensity?: number };
    name?: string;
  };
}

export interface SceneMaterialSpec {
  /** Material recipe preset from `materials.ts`. */
  recipe?: MaterialRecipeKind;
  /** Optional Stageblock PBR texture manifest URL loaded via `loadPbrMaterial`. */
  manifestUrl?: string;
  /** Optional zero-dep seamless procedural PBR map set synthesized via `createProceduralPbrMaps`. */
  proceduralPbr?: {
    pattern?: ProceduralPbrPattern;
    size?: number;
    seed?: number;
    scale?: number;
    octaves?: number;
    colorA?: string;
    colorB?: string;
    roughnessRange?: [number, number];
    normalStrength?: number;
    aoStrength?: number;
    repeat?: number | [number, number];
    /** Optional Steep POM depth scale (`0.002..0.12`) automatically bound to the generated `heightMap`. */
    parallaxScale?: number;
    parallaxSteps?: number;
  };
  /** Quality profile when loading `manifestUrl`. */
  profile?: QualityProfile;
  color?: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  transparent?: boolean;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transmission?: number;
  thickness?: number;
  ior?: number;
  envMapIntensity?: number;
  repeat?: number | [number, number];
  normalScale?: number | [number, number];
  aoMapIntensity?: number;
  side?: 'front' | 'back' | 'double';
  /** Optional procedural surface weathering applied via `applySurfaceWeathering`. */
  weathering?: SurfaceWeatheringOptions;
}

export type SceneAlignSide = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

export interface ScenePlacementSpec {
  /** Ground entity onto another named entity or `'terrain'`. */
  on?:
    | string
    | {
        target: string;
        x?: number;
        z?: number;
        sink?: number;
        alignNormal?: number;
      };
  /** Align entity flush against a named target's face. */
  align?: {
    target: string;
    side: SceneAlignSide;
    margin?: number;
  };
  /** Embed entity into a named target or `'terrain'` by `depth` meters. */
  embed?: {
    target: string;
    depth: number;
    x?: number;
    z?: number;
    alignNormal?: number;
  };
  /** Snap entity bounding box bottom (`min.y`) directly to this world Y elevation. */
  groundY?: number;
}

export type SceneEntityKind =
  | 'arch'
  | 'molding'
  | 'beveled-box'
  | 'beam'
  | 'wall'
  | 'staircase'
  | 'column'
  | 'roof'
  | 'pipe'
  | 'area-light'
  | 'rock'
  | 'tree'
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'model'
  | 'splat'
  | 'group';

export interface SceneEntitySpec {
  name: string;
  kind: SceneEntityKind;
  position?: Vec3Tuple;
  /** Euler XYZ rotation in radians. */
  rotation?: Vec3Tuple;
  scale?: Vec3Tuple | number;
  visible?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Reference to a named material in `spec.materials`. */
  materialRef?: string;
  /** Inline material specification when not referencing `spec.materials`. */
  material?: SceneMaterialSpec;
  role?: SceneRole;
  boundsShape?: 'box' | 'cylinder';
  allowFloat?: boolean;
  allowOverlap?: boolean;
  excludeFromGtao?: boolean;
  placement?: ScenePlacementSpec;
  /** Geometry/asset parameters specific to `kind`. */
  params?: Record<string, unknown>;
  /** Asset/manifest URL for `kind: 'model'` or `kind: 'splat'`. */
  manifestUrl?: string;
  /** Nested child entities (primarily for `kind: 'group'`). */
  children?: SceneEntitySpec[];
}

export interface SceneCameraSpec {
  position: Vec3Tuple;
  target: Vec3Tuple;
  fov?: number;
  near?: number;
  far?: number;
}

export interface SceneLensSpec {
  enabled?: boolean;
  heroRootName?: string;
  defaultMode?: LensMode | null;
  referenceImageUrl?: string;
  interiorSection?: boolean;
  framingMode?: 'object' | 'architectural';
  maxDrawCalls?: number;
  maxPasses?: number;
  maxGpuMs?: number;
  minAvgFps?: number;
}

export interface StageblockSceneSpec {
  version: 1;
  name?: string;
  stage?: SceneStageSpec;
  sky?: SceneSkySpec;
  rig?: SceneRigSpec;
  terrain?: SceneTerrainSpec;
  water?: SceneWaterSpec;
  materials?: Record<string, SceneMaterialSpec>;
  entities: SceneEntitySpec[];
  camera?: SceneCameraSpec;
  lens?: boolean | SceneLensSpec;
}

export interface SceneEntityPatch {
  position?: Vec3Tuple;
  rotation?: Vec3Tuple;
  scale?: Vec3Tuple | number;
  visible?: boolean;
  materialRef?: string;
}

export interface SceneMaterialPatch {
  color?: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  transparent?: boolean;
  clearcoat?: number;
  envMapIntensity?: number;
}

export interface ScenePatch {
  stage?: {
    exposure?: number;
    bloomStrength?: number;
    bloomThreshold?: number;
    bloomRadius?: number;
    lut?: LutPreset | null;
    lutIntensity?: number;
    optical?: Partial<OpticalPassOptions>;
    dof?: Partial<DofPassOptions>;
    motionBlur?: Partial<MotionBlurPassOptions>;
    volumetricFog?: Partial<VolumetricFogPassOptions>;
    gtao?: boolean;
    background?: string | null;
  };
  sky?: {
    time?: number;
    immediateIbl?: boolean;
    clouds?: boolean | Partial<SkyCloudsOptions>;
    sunlineY?: number | null;
    sunlineSoftness?: number;
    artDirection?: SkyArtDirectionInput;
  };
  rig?: {
    sunAzimuthDeg?: number;
    sunElevationDeg?: number;
  };
  camera?: {
    position?: Vec3Tuple;
    target?: Vec3Tuple;
    fov?: number;
  };
  materials?: Record<string, SceneMaterialPatch>;
  entities?: Record<string, SceneEntityPatch>;
}

export interface ScenePatchResult {
  applied: string[];
  warnings: string[];
}

export interface BuildSceneOptions {
  /** Mount container passed to `createStage` when building a new stage. */
  container?: HTMLElement;
  /** Reuse an existing `StageHandle` instead of calling `createStage`. */
  stage?: StageHandle;
  /** Optional custom stage factory (e.g. WebGPU/WebGL forward stage adapter). */
  createStageFn?: (opts: StageOptions) => StageHandle | Promise<StageHandle>;
  /** Override quality tier over `spec.stage.quality`. */
  quality?: StageQualityTier;
  /** Explicitly enable/disable Director's Lens attachment. */
  attachLens?: boolean;
  /** Override initial Director's Lens mode. */
  lensMode?: LensMode | null;
  /** Start the render loop automatically after building (default `false`). */
  autoStart?: boolean;
  /** Base URL for resolving relative manifest URLs. */
  baseUrl?: string;
}

export interface BuiltSceneHandle {
  readonly spec: StageblockSceneSpec;
  readonly stage: StageHandle;
  readonly ownsStage: boolean;
  readonly sky: PhysicalSkyHandle | null;
  readonly rig: CoupledRigHandle | null;
  readonly terrain: TerrainHandle | null;
  readonly water: WaterHandle | null;
  readonly lens: DirectorLensHandle | null;
  readonly entities: Map<string, THREE.Object3D>;
  readonly materials: Map<string, THREE.Material>;
  readonly splats: GaussianSplatHandle[];
  readonly cameraTarget: THREE.Vector3;
  applyPatch(patch: ScenePatch): ScenePatchResult;
  toSpec(): StageblockSceneSpec;
  dispose(): void;
}

interface InternalSceneState {
  baseSpec: StageblockSceneSpec;
  lutPreset: LutPreset | null;
  lutIntensity: number;
  rigAzimuthDeg: number;
  rigElevationDeg: number;
  volumetricFog?: SceneStageSpec['volumetricFog'];
  motionBlur?: SceneStageSpec['motionBlur'];
  dof?: SceneStageSpec['dof'];
  gtao?: boolean;
  skyClouds?: SceneSkySpec['clouds'];
  skySunlineY?: number | null;
  skySunlineSoftness?: number;
  skyArtDirection?: SkyArtDirectionInput;
  entityMaterialRefs: Map<string, string>;
}

const INTERNAL_STATE = new WeakMap<BuiltSceneHandle, InternalSceneState>();

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const RAY_DOWN = new THREE.Vector3(0, -1, 0);

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function resolveUrl(url: string, baseUrl?: string): string {
  if (!baseUrl) return url;
  if (/^(https?:|data:|blob:|\/)/i.test(url)) return url;
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    const prefix = baseUrl.endsWith('/') ? baseUrl : `${baseUrl.slice(0, baseUrl.lastIndexOf('/') + 1)}`;
    return `${prefix}${url}`;
  }
}

function toThreeSide(side?: 'front' | 'back' | 'double'): THREE.Side {
  if (side === 'back') return THREE.BackSide;
  if (side === 'double') return THREE.DoubleSide;
  return THREE.FrontSide;
}

function hasRealWebGLContext(stage: StageHandle): boolean {
  const r = stage.renderer as unknown as {
    getContext?: () => unknown;
    domElement?: unknown;
  };
  if (!r || typeof r.getContext !== 'function') return false;
  try {
    return Boolean(r.getContext());
  } catch {
    return false;
  }
}

function hasRealWebGpuRenderer(stage: StageHandle): boolean {
  const s = stage as unknown as { backend?: string; renderer?: { isWebGPURenderer?: boolean } };
  return s.backend === 'webgpu' || s.renderer?.isWebGPURenderer === true;
}

/**
 * Synthesizes an equirectangular sRGB gradient `DataTexture` (zenith -> horizon -> ground)
 * so WebGPU stages get real sky gradients and PBR IBL reflections without WebGL-only GLSL shaders.
 */
function buildEquirectSkyGradientTexture(
  zenithHex: THREE.ColorRepresentation,
  horizonHex: THREE.ColorRepresentation,
  groundHex: THREE.ColorRepresentation,
): THREE.DataTexture {
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  const zenith = new THREE.Color(zenithHex);
  const horizon = new THREE.Color(horizonHex);
  const ground = new THREE.Color(groundHex);
  const tmp = new THREE.Color();

  for (let y = 0; y < h; y++) {
    const elev = ((y + 0.5) / h) * 2 - 1;
    if (elev >= 0) {
      tmp.copy(horizon).lerp(zenith, Math.pow(elev, 0.55));
    } else {
      tmp.copy(horizon).lerp(ground, Math.min(1, Math.abs(elev) * 2.2));
    }
    tmp.convertLinearToSRGB();
    const r = Math.round(THREE.MathUtils.clamp(tmp.r, 0, 1) * 255);
    const g = Math.round(THREE.MathUtils.clamp(tmp.g, 0, 1) * 255);
    const b = Math.round(THREE.MathUtils.clamp(tmp.b, 0, 1) * 255);
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a minimal CPU-only StageHandle shim when `buildSceneFromSpec` is called in Node
 * without a WebGL canvas so declarative specs can be built, patched, and serialized in tests.
 */
function createHeadlessStageShim(opts: StageOptions = {}): StageHandle {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    opts.fov ?? 38,
    16 / 9,
    opts.near ?? 0.1,
    opts.far ?? 1000,
  );
  camera.position.set(6, 4, 8);
  camera.lookAt(0, 1, 0);

  const tickCallbacks = new Set<(dt: number, elapsed: number) => void>();
  let currentExposure = opts.exposure ?? 1.0;
  let currentBloomStrength = opts.bloomStrength ?? 0.22;
  let currentBloomThreshold = opts.bloomThreshold ?? 1.15;
  let currentBloomRadius = opts.bloomRadius ?? 0.45;
  let currentLutIntensity = 0;

  const stats: StageStats = {
    drawCalls: 0,
    triangles: 0,
    passes: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    rafFrameMs: 0,
    cpuRenderMs: 0,
    gpuRenderMs: null,
    pixelRatio: 1,
    avgFps: 60,
    p5Fps: 60,
  };

  const opticalUniforms: Record<string, THREE.IUniform<unknown>> = {
    uExposure: { value: currentExposure },
    uBloomStrength: { value: currentBloomStrength },
    uLutIntensity: { value: currentLutIntensity },
    uGrain: { value: 0 },
    uVignette: { value: 0 },
    uChroma: { value: 0 },
    uSaturation: { value: 1 },
    uVibrance: { value: 0 },
    uContrast: { value: 1 },
    uWarmth: { value: 0 },
    uHalation: { value: 0 },
    uSplitToneStrength: { value: 0 },
    uShadowTint: { value: new THREE.Color('#8fb0dc') },
    uHighlightTint: { value: new THREE.Color('#ffebd4') },
    uSharpen: { value: 0 },
    uAnamorphic: { value: 0 },
    uAnamorphicTint: { value: new THREE.Color('#c8dcff') },
    uTime: { value: 0 },
  };

  const bloomPassStub =
    opts.bloom !== false
      ? ({
          get strength() {
            return currentBloomStrength;
          },
          set strength(v: number) {
            currentBloomStrength = v;
            opticalUniforms.uBloomStrength.value = v;
          },
          get threshold() {
            return currentBloomThreshold;
          },
          set threshold(v: number) {
            currentBloomThreshold = v;
          },
          get radius() {
            return currentBloomRadius;
          },
          set radius(v: number) {
            currentBloomRadius = v;
          },
          texture: null,
          dispose() {},
        } as unknown as StageHandle['bloomPass'])
      : null;

  const gradePassStub = {
    uniforms: opticalUniforms,
    setOpticalOptions(optCfg: OpticalPassOptions) {
      if (optCfg.grain !== undefined) opticalUniforms.uGrain.value = optCfg.grain;
      if (optCfg.vignette !== undefined) opticalUniforms.uVignette.value = optCfg.vignette;
      if (optCfg.chroma !== undefined) opticalUniforms.uChroma.value = optCfg.chroma;
      if (optCfg.saturation !== undefined) opticalUniforms.uSaturation.value = optCfg.saturation;
      if (optCfg.vibrance !== undefined) opticalUniforms.uVibrance.value = optCfg.vibrance;
      if (optCfg.contrast !== undefined) opticalUniforms.uContrast.value = optCfg.contrast;
      if (optCfg.warmth !== undefined) opticalUniforms.uWarmth.value = optCfg.warmth;
      if (optCfg.halation !== undefined) opticalUniforms.uHalation.value = optCfg.halation;
      if (optCfg.splitToneStrength !== undefined) {
        opticalUniforms.uSplitToneStrength.value = optCfg.splitToneStrength;
      }
      if (optCfg.shadowTint !== undefined) {
        (opticalUniforms.uShadowTint.value as THREE.Color).set(optCfg.shadowTint);
      }
      if (optCfg.highlightTint !== undefined) {
        (opticalUniforms.uHighlightTint.value as THREE.Color).set(optCfg.highlightTint);
      }
      if (optCfg.sharpen !== undefined) opticalUniforms.uSharpen.value = optCfg.sharpen;
      if (optCfg.anamorphic !== undefined) opticalUniforms.uAnamorphic.value = optCfg.anamorphic;
      if (optCfg.anamorphicTint !== undefined) {
        (opticalUniforms.uAnamorphicTint.value as THREE.Color).set(optCfg.anamorphicTint);
      }
    },
    setBloom(_tex: THREE.Texture | null, strength: number) {
      currentBloomStrength = Math.max(0, strength);
      opticalUniforms.uBloomStrength.value = currentBloomStrength;
    },
    get lutIntensity() {
      return currentLutIntensity;
    },
    set lutIntensity(v: number) {
      currentLutIntensity = THREE.MathUtils.clamp(v, 0, 1);
      opticalUniforms.uLutIntensity.value = currentLutIntensity;
    },
    dispose() {},
  } as unknown as StageHandle['gradePass'];

  if (opts.optical && typeof opts.optical === 'object') {
    gradePassStub.setOpticalOptions(opts.optical);
  }

  const rendererStub = {
    get toneMappingExposure() {
      return currentExposure;
    },
    set toneMappingExposure(v: number) {
      currentExposure = v;
      opticalUniforms.uExposure.value = v;
    },
    toneMapping: opts.toneMapping ?? THREE.AgXToneMapping,
    shadowMap: { enabled: opts.shadows !== false },
    setSize() {},
    setPixelRatio() {},
    render() {},
    dispose() {},
  } as unknown as THREE.WebGLRenderer;

  return {
    renderer: rendererStub,
    scene,
    camera,
    composer: { dispose() {} } as unknown as StageHandle['composer'],
    gtaoPass: null,
    volumetricFogPass: null,
    dofPass: null,
    motionBlurPass: null,
    lutPass: null,
    bloomPass: bloomPassStub,
    gradePass: gradePassStub,
    opticalPass: gradePassStub as unknown as StageHandle['opticalPass'],
    gltfLoader: null as unknown as StageHandle['gltfLoader'],
    ktx2Loader: null as unknown as StageHandle['ktx2Loader'],
    stats,
    setGtaoEnabled() {},
    setVolumetricFogEnabled() {},
    setVolumetricFogOptions() {},
    setDofEnabled() {},
    setDofFocus() {},
    setDofOptions() {},
    setMotionBlurEnabled() {},
    setMotionBlurOptions() {},
    setLut(_lut, intensity) {
      if (intensity !== undefined) {
        currentLutIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
        opticalUniforms.uLutIntensity.value = currentLutIntensity;
      }
    },
    setLutIntensity(intensity) {
      currentLutIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
      opticalUniforms.uLutIntensity.value = currentLutIntensity;
    },
    renderHero() {},
    renderFrame(timeSec: number) {
      for (const fn of tickCallbacks) {
        fn(0, timeSec);
      }
    },
    onTick(fn) {
      tickCallbacks.add(fn);
      return () => {
        tickCallbacks.delete(fn);
      };
    },
    setRenderOverride() {},
    setCameraOverride(override) {
      if (!override) return;
      camera.position.set(override.position[0], override.position[1], override.position[2]);
      camera.lookAt(override.target[0], override.target[1], override.target[2]);
      if (override.fov !== undefined) {
        camera.fov = override.fov;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
    },
    start() {},
    pause() {},
    dispose() {
      tickCallbacks.clear();
    },
  };
}

/**
 * Lightweight CPU-safe `PhysicalSkyHandle` proxy used only when running on a headless mock
 * stage without a WebGL context, preserving lights, sunDirection, time-of-day, and cloud state.
 */
function createHeadlessSkyProxy(
  stage: StageHandle,
  opts: PhysicalSkyOptions = {},
  enableWebGpuEnv = false,
): PhysicalSkyHandle {
  let time = THREE.MathUtils.clamp(opts.time ?? 0.72, 0, 1);
  const azOffset = opts.azimuthOffsetDeg ?? 0;
  const sunDirection = new THREE.Vector3(0.4, 0.4, 0.8).normalize();
  const sunLight = new THREE.DirectionalLight('#ffa552', 3.4);
  sunLight.name = 'stageblock_physical_sun';
  const bounceLight = new THREE.DirectionalLight('#6d90c8', 0.44);
  bounceLight.name = 'stageblock_physical_sky_bounce';
  const hemiLight = new THREE.HemisphereLight('#6a82b5', '#3f3228', 0.52);
  hemiLight.name = 'stageblock_physical_hemi';

  const skyGeo = new THREE.SphereGeometry(opts.skyRadius ?? 380, 24, 16);
  let skyEnvTex: THREE.DataTexture | null = null;
  const skyMat = new THREE.MeshBasicMaterial({
    color: enableWebGpuEnv ? '#ffffff' : '#1b3d7a',
    side: THREE.BackSide,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'stageblock_physical_sky';
  skyMesh.userData.stageblock = {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  stage.scene.add(skyMesh, sunLight, sunLight.target, bounceLight, bounceLight.target, hemiLight);

  const cloudUniforms: Record<string, THREE.IUniform<unknown>> = {
    uCloudEnabled: { value: opts.clouds ? 1.0 : 0.0 },
    uCloudCoverage: {
      value: typeof opts.clouds === 'object' ? (opts.clouds.coverage ?? 0.48) : 0.48,
    },
    uCloudWindOffset: { value: new THREE.Vector2(0, 0) },
  };
  const mistUniforms: Record<string, THREE.IUniform<unknown>> = {
    uSbMistColor: { value: new THREE.Color('#dba680') },
    uSbMistAwayColor: { value: new THREE.Color(opts.mistAwayColor ?? '#4f6492') },
    uSbMistSunColor: { value: new THREE.Color('#ffa858') },
    uSbMistSunDir: { value: sunDirection.clone() },
    uSbMistStart: { value: opts.mistStartDist ?? 100 },
    uSbMistEnd: { value: opts.mistEndDist ?? 260 },
    uSbMistMaxOpacity: { value: opts.mistMaxOpacity ?? 0.52 },
    uSbMistBaseY: { value: opts.mistBaseY ?? 0 },
    uSbMistHeightFalloff: { value: opts.mistHeightFalloff ?? 28 },
    uSbMistValleyDensity: { value: Math.max(0, opts.valleyMistDensity ?? 0) },
    uSbMistValleyFalloff: { value: Math.max(0.001, opts.valleyMistFalloff ?? 0.045) },
    uSbMistValleyBaseY: { value: opts.valleyMistBaseY ?? 0 },
    uSbSunlineEnabled: {
      value: opts.sunlineY !== undefined && opts.sunlineY !== null ? 1.0 : 0.0,
    },
    uSbSunlineY: { value: opts.sunlineY ?? 0 },
    uSbSunlineSoft: { value: Math.max(0.5, opts.sunlineSoftness ?? 24) },
  };
  let curElevDeg = 9.5;
  let curAzDeg = 66 + azOffset;

  function refreshWebGpuSkyEnv(t: number): void {
    if (!enableWebGpuEnv) return;
    const isNight = t > 0.85;
    const isMidday = t >= 0.18 && t <= 0.58;
    const zenith = isNight ? '#070f26' : isMidday ? '#1859bc' : '#132d68';
    const horizon = isNight ? '#1b2b4a' : isMidday ? '#bddcf2' : '#f2a462';
    const ground = isNight ? '#101520' : '#4a433b';
    const nextTex = buildEquirectSkyGradientTexture(zenith, horizon, ground);
    const prevTex = skyEnvTex;
    skyEnvTex = nextTex;
    skyMat.map = nextTex;
    skyMat.needsUpdate = true;
    stage.scene.environment = nextTex;
    prevTex?.dispose();
  }

  function updateSunFromTime(t: number): void {
    time = THREE.MathUtils.clamp(t, 0, 1);
    curElevDeg = Math.sin(time * Math.PI) * 58 + 6;
    curAzDeg = THREE.MathUtils.lerp(-72, 118, time) + azOffset;
    const az = THREE.MathUtils.degToRad(curAzDeg);
    const el = THREE.MathUtils.degToRad(curElevDeg);
    sunDirection
      .set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
      .normalize();
    sunLight.position.copy(sunDirection).multiplyScalar(110);
    (mistUniforms.uSbMistSunDir.value as THREE.Vector3).copy(sunDirection);
    refreshWebGpuSkyEnv(time);
  }

  updateSunFromTime(time);

  return {
    sunDirection,
    sunLight,
    bounceLight,
    hemiLight,
    skyMesh,
    get skyTexture() {
      return skyEnvTex;
    },
    mistUniforms,
    cloudUniforms,
    mistParsFragment: '',
    mistFragment: '',
    getTime: () => time,
    setTime(t) {
      updateSunFromTime(t);
    },
    update(_dt, elapsed) {
      if (elapsed !== undefined && Number.isFinite(elapsed)) {
        (cloudUniforms.uCloudWindOffset.value as THREE.Vector2).set(elapsed * 0.015, elapsed * 0.009);
      }
    },
    setClouds(c) {
      if (typeof c === 'boolean') {
        cloudUniforms.uCloudEnabled.value = c ? 1.0 : 0.0;
      } else {
        if (c.enabled !== undefined) cloudUniforms.uCloudEnabled.value = c.enabled ? 1.0 : 0.0;
        if (c.coverage !== undefined) cloudUniforms.uCloudCoverage.value = c.coverage;
      }
    },
    setSunline(y, softness) {
      if (y === null || !Number.isFinite(y)) {
        mistUniforms.uSbSunlineEnabled.value = 0.0;
        return;
      }
      mistUniforms.uSbSunlineEnabled.value = 1.0;
      mistUniforms.uSbSunlineY.value = y;
      if (softness !== undefined && Number.isFinite(softness)) {
        mistUniforms.uSbSunlineSoft.value = Math.max(0.5, softness);
      }
    },
    applyArtDirection(preset) {
      if (preset.sun) {
        if (
          (preset.sun.elevationDeg !== undefined && preset.sun.elevationDeg !== null) ||
          preset.sun.azimuthDeg !== undefined
        ) {
          if (preset.sun.elevationDeg !== undefined && preset.sun.elevationDeg !== null) {
            curElevDeg = preset.sun.elevationDeg;
          }
          if (preset.sun.azimuthDeg !== undefined) {
            curAzDeg = preset.sun.azimuthDeg + azOffset;
          }
          const az = THREE.MathUtils.degToRad(curAzDeg);
          const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(curElevDeg, -5, 89.5));
          sunDirection
            .set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
            .normalize();
          sunLight.position.copy(sunDirection).multiplyScalar(110);
          (mistUniforms.uSbMistSunDir.value as THREE.Vector3).copy(sunDirection);
        }
        if (preset.sun.color !== undefined) {
          sunLight.color.set(preset.sun.color);
          (mistUniforms.uSbMistSunColor.value as THREE.Color).set(preset.sun.color);
        }
        if (preset.sun.intensity !== undefined && Number.isFinite(preset.sun.intensity)) {
          sunLight.intensity = preset.sun.intensity;
        }
      }
      if (preset.fill) {
        if (preset.fill.skyColor !== undefined) hemiLight.color.set(preset.fill.skyColor);
        if (preset.fill.groundColor !== undefined) hemiLight.groundColor.set(preset.fill.groundColor);
        if (preset.fill.intensity !== undefined && Number.isFinite(preset.fill.intensity)) {
          hemiLight.intensity = preset.fill.intensity;
        }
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
      if (preset.fill?.skyColor !== undefined) {
        bounceLight.color.set(preset.fill.skyColor).multiplyScalar(0.65);
        if (preset.fog?.sunColor !== undefined || preset.sun?.color !== undefined) {
          bounceLight.color.lerp(
            new THREE.Color(preset.fog?.sunColor ?? preset.sun!.color!),
            0.25,
          );
        }
      }
      bounceLight.intensity = hemiLight.intensity * 0.8;
      refreshWebGpuSkyEnv(time);
    },
    bakeIbl() {
      refreshWebGpuSkyEnv(time);
    },
    applyAerialMist<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(m: T): T {
      return m;
    },
    dispose() {
      stage.scene.remove(skyMesh, sunLight, sunLight.target, bounceLight, bounceLight.target, hemiLight);
      if (skyEnvTex && stage.scene.environment === skyEnvTex) stage.scene.environment = null;
      skyEnvTex?.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      sunLight.dispose();
      bounceLight.dispose();
      hemiLight.dispose();
    },
  };
}

function createHeadlessRigProxy(
  stage: StageHandle,
  opts: CoupledRigOptions = {},
  enableWebGpuEnv = false,
): CoupledRigHandle {
  const preset: RigPreset = opts.preset ?? 'golden-hour';
  const sunDirection = new THREE.Vector3(0.5, 0.4, 0.7).normalize();
  const sunLight = new THREE.DirectionalLight(opts.sunColor ?? '#ffba6e', opts.sunIntensity ?? 3.4);
  sunLight.name = 'stageblock_rig_sun';
  const bounceLight = new THREE.DirectionalLight('#6d90c8', 0.4);
  const rimLight = new THREE.DirectionalLight('#ffe4c4', 0.35);
  const hemiLight = new THREE.HemisphereLight('#7fa4dc', '#3a3027', opts.hemiIntensity ?? 0.65);
  const fog = new THREE.FogExp2(opts.fogColor ?? '#d9b596', opts.fogDensity ?? 0.005);
  const skyGeo = new THREE.SphereGeometry(opts.skyRadius ?? 300, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    color: enableWebGpuEnv ? '#ffffff' : '#12468f',
    side: THREE.BackSide,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'stageblock_coupled_sky';
  skyMesh.userData.stageblock = {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  let envTex: THREE.Texture | null = null;
  let readyPromise: Promise<void> = Promise.resolve();
  if (enableWebGpuEnv) {
    if (opts.hdriUrl) {
      const loader = new RGBELoader();
      readyPromise = loader
        .loadAsync(opts.hdriUrl)
        .then((hdrTex) => {
          hdrTex.mapping = THREE.EquirectangularReflectionMapping;
          envTex = hdrTex;
          stage.scene.environment = hdrTex;
          skyMat.map = hdrTex;
          skyMat.needsUpdate = true;
        })
        .catch(() => {
          const fallback = buildEquirectSkyGradientTexture('#164a96', '#d8b48e', '#3a322a');
          envTex = fallback;
          stage.scene.environment = fallback;
          skyMat.map = fallback;
          skyMat.needsUpdate = true;
        });
    } else {
      const gradTex = buildEquirectSkyGradientTexture('#164a96', '#d8b48e', '#3a322a');
      envTex = gradTex;
      stage.scene.environment = gradTex;
      skyMat.map = gradTex;
      skyMat.needsUpdate = true;
    }
  }

  stage.scene.fog = fog;
  stage.scene.add(
    skyMesh,
    sunLight,
    sunLight.target,
    bounceLight,
    bounceLight.target,
    rimLight,
    rimLight.target,
    hemiLight,
  );

  function setSunAngles(azDeg: number, elDeg: number): void {
    const az = THREE.MathUtils.degToRad(azDeg);
    const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elDeg, -5, 89.5));
    sunDirection
      .set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
      .normalize();
    sunLight.position.copy(sunDirection).multiplyScalar(80);
  }

  setSunAngles(opts.sunAzimuthDeg ?? 38, opts.sunElevationDeg ?? 18);

  return {
    preset,
    sunDirection,
    sunLight,
    bounceLight,
    rimLight,
    hemiLight,
    skyMesh,
    fog,
    shafts: [],
    ready: readyPromise,
    addVolumetricShaft() {
      return new THREE.Mesh();
    },
    setSunAngles,
    dispose() {
      stage.scene.remove(
        skyMesh,
        sunLight,
        sunLight.target,
        bounceLight,
        bounceLight.target,
        rimLight,
        rimLight.target,
        hemiLight,
      );
      if (stage.scene.fog === fog) stage.scene.fog = null;
      if (envTex && stage.scene.environment === envTex) stage.scene.environment = null;
      envTex?.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      sunLight.dispose();
      bounceLight.dispose();
      rimLight.dispose();
      hemiLight.dispose();
    },
  };
}

function translateObjectWorld(obj: THREE.Object3D, deltaWorld: THREE.Vector3): void {
  if (deltaWorld.lengthSq() === 0) return;
  if (obj.parent) {
    obj.parent.updateWorldMatrix(true, false);
    const worldPos = new THREE.Vector3();
    obj.getWorldPosition(worldPos);
    worldPos.add(deltaWorld);
    obj.parent.worldToLocal(worldPos);
    obj.position.copy(worldPos);
  } else {
    obj.position.add(deltaWorld);
  }
  obj.updateWorldMatrix(true, true);
}

function alignUpTowardSurfaceNormal(
  obj: THREE.Object3D,
  surfaceNormal: THREE.Vector3,
  blend: number,
): void {
  const t = THREE.MathUtils.clamp(blend, 0, 1);
  if (t <= 0) return;
  const targetUp = WORLD_UP.clone().lerp(surfaceNormal, t).normalize();
  const currentWorldQuat = new THREE.Quaternion();
  obj.getWorldQuaternion(currentWorldQuat);
  const currentUp = WORLD_UP.clone().applyQuaternion(currentWorldQuat).normalize();
  const qAlign = new THREE.Quaternion().setFromUnitVectors(currentUp, targetUp);
  const nextWorldQuat = qAlign.multiply(currentWorldQuat).normalize();

  if (obj.parent) {
    obj.parent.updateWorldMatrix(true, false);
    const parentQuat = new THREE.Quaternion();
    obj.parent.getWorldQuaternion(parentQuat);
    obj.quaternion.copy(parentQuat.invert().multiply(nextWorldQuat));
  } else {
    obj.quaternion.copy(nextWorldQuat);
  }
  obj.updateWorldMatrix(true, true);
}

function sampleTargetSurfaceDown(
  target: THREE.Object3D,
  x: number,
  z: number,
  terrain: TerrainHandle | null,
): { y: number; normal: THREE.Vector3 } {
  if (terrain && target === terrain.mesh) {
    return {
      y: terrain.sampleHeight(x, z),
      normal: terrain.sampleNormal(x, z, new THREE.Vector3()),
    };
  }

  target.updateWorldMatrix(true, true);
  const tBox = new THREE.Box3().setFromObject(target);
  const originY = tBox.isEmpty() ? 100 : tBox.max.y + 10;
  const raycaster = new THREE.Raycaster(new THREE.Vector3(x, originY, z), RAY_DOWN);
  const hits = raycaster.intersectObject(target, true);
  if (hits.length > 0) {
    const hit = hits[0];
    const normal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      const normalMat = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
      normal.copy(hit.face.normal).applyMatrix3(normalMat).normalize();
      if (normal.y < 0) normal.negate();
    }
    return { y: hit.point.y, normal };
  }

  return {
    y: tBox.isEmpty() ? 0 : tBox.max.y,
    normal: new THREE.Vector3(0, 1, 0),
  };
}

function applyMaterialPropsToMaterial(mat: THREE.Material, delta: SceneMaterialPatch): string[] {
  const applied: string[] = [];
  const std = mat as THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>;

  if (delta.color !== undefined && std.color instanceof THREE.Color) {
    std.color.set(delta.color);
    applied.push('color');
  }
  if (delta.roughness !== undefined && typeof std.roughness === 'number') {
    std.roughness = THREE.MathUtils.clamp(delta.roughness, 0, 1);
    applied.push('roughness');
  }
  if (delta.metalness !== undefined && typeof std.metalness === 'number') {
    std.metalness = THREE.MathUtils.clamp(delta.metalness, 0, 1);
    applied.push('metalness');
  }
  if (delta.emissive !== undefined && std.emissive instanceof THREE.Color) {
    std.emissive.set(delta.emissive);
    applied.push('emissive');
  }
  if (delta.emissiveIntensity !== undefined && typeof std.emissiveIntensity === 'number') {
    std.emissiveIntensity = Math.max(0, delta.emissiveIntensity);
    applied.push('emissiveIntensity');
  }
  if (delta.opacity !== undefined) {
    mat.opacity = THREE.MathUtils.clamp(delta.opacity, 0, 1);
    if (mat.opacity < 1 && delta.transparent === undefined) {
      mat.transparent = true;
      mat.needsUpdate = true;
    }
    applied.push('opacity');
  }
  if (delta.transparent !== undefined && mat.transparent !== delta.transparent) {
    mat.transparent = delta.transparent;
    mat.needsUpdate = true;
    applied.push('transparent');
  }
  if (delta.clearcoat !== undefined && 'clearcoat' in std && typeof std.clearcoat === 'number') {
    std.clearcoat = THREE.MathUtils.clamp(delta.clearcoat, 0, 1);
    applied.push('clearcoat');
  }
  if (delta.envMapIntensity !== undefined && typeof std.envMapIntensity === 'number') {
    std.envMapIntensity = Math.max(0, delta.envMapIntensity);
    applied.push('envMapIntensity');
  }

  return applied;
}

function assignMaterialToEntity(obj: THREE.Object3D, material: THREE.Material): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.material = material;
    }
  });
}

function numParam(params: Record<string, unknown> | undefined, key: string, fallback: number): number {
  const val = params?.[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function boolParam(params: Record<string, unknown> | undefined, key: string, fallback: boolean): boolean {
  const val = params?.[key];
  return typeof val === 'boolean' ? val : fallback;
}

function strParam(params: Record<string, unknown> | undefined, key: string): string | undefined {
  const val = params?.[key];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

function vec3Param(params: Record<string, unknown> | undefined, key: string): Vec3Tuple | undefined {
  const val = params?.[key];
  if (
    Array.isArray(val) &&
    val.length >= 3 &&
    typeof val[0] === 'number' &&
    typeof val[1] === 'number' &&
    typeof val[2] === 'number'
  ) {
    return [val[0], val[1], val[2]];
  }
  return undefined;
}

/**
 * Builds a live Three.js Stageblock scene from a declarative JSON-serializable `StageblockSceneSpec` (IR v1).
 * Works in browsers with full WebGL2 post-processing and degrades cleanly to a CPU scene graph in Node tests.
 */
export async function buildSceneFromSpec(
  rawSpec: StageblockSceneSpec,
  opts: BuildSceneOptions = {},
): Promise<BuiltSceneHandle> {
  if (!rawSpec || rawSpec.version !== 1) {
    throw new Error(
      `Unsupported StageblockSceneSpec version: ${String((rawSpec as { version?: unknown })?.version)}. Expected version: 1.`,
    );
  }

  const baseSpec = cloneJson(rawSpec);
  const stageSpec = baseSpec.stage ?? {};

  const stageOpts: StageOptions = {
    container: opts.container,
    quality: opts.quality ?? stageSpec.quality ?? 'balanced',
    fov: baseSpec.camera?.fov ?? stageSpec.fov ?? 38,
    near: baseSpec.camera?.near ?? stageSpec.near ?? 0.1,
    far: baseSpec.camera?.far ?? stageSpec.far ?? 1000,
    exposure: stageSpec.exposure,
    maxDpr: stageSpec.maxDpr,
    adaptiveQuality: stageSpec.adaptiveQuality,
    gtao: stageSpec.gtao,
    gtaoScale: stageSpec.gtaoScale,
    volumetricFog: stageSpec.volumetricFog,
    bloom: stageSpec.bloom,
    bloomScale: stageSpec.bloomScale,
    bloomThreshold: stageSpec.bloomThreshold,
    bloomStrength: stageSpec.bloomStrength,
    bloomRadius: stageSpec.bloomRadius,
    dof: stageSpec.dof,
    motionBlur: stageSpec.motionBlur,
    lut: stageSpec.lut,
    optical: stageSpec.optical,
    shadows: stageSpec.shadows,
  };

  let stage: StageHandle;
  let ownsStage = false;
  if (opts.stage) {
    stage = opts.stage;
  } else if (opts.createStageFn) {
    stage = await opts.createStageFn(stageOpts);
    ownsStage = true;
  } else if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    stage = createStage(stageOpts);
    ownsStage = true;
  } else {
    stage = createHeadlessStageShim(stageOpts);
    ownsStage = true;
  }

  if (stageSpec.background) {
    stage.scene.background = new THREE.Color(stageSpec.background);
  }

  const isRealGL = hasRealWebGLContext(stage);
  const isWebGpu = hasRealWebGpuRenderer(stage);
  const isRealGpu = isRealGL || isWebGpu;
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedProceduralPbr: ProceduralPbrMapsHandle[] = [];
  const ownedAreaLights: AreaLightHandle[] = [];
  const ownedArchParts: ArchitecturePartHandle[] = [];
  const loadedPbrMaterials: LoadedPbrMaterial[] = [];
  const loadedModels: LoadedModel[] = [];
  const splats: GaussianSplatHandle[] = [];
  const unsubTicks: Array<() => void> = [];
  const materials = new Map<string, THREE.Material>();
  const entities = new Map<string, THREE.Object3D>();

  let sky: PhysicalSkyHandle | null = null;
  let rig: CoupledRigHandle | null = null;
  let terrain: TerrainHandle | null = null;
  let water: WaterHandle | null = null;
  let lens: DirectorLensHandle | null = null;
  let disposed = false;

  const cleanupResources = (): void => {
    if (disposed) return;
    disposed = true;

    for (const unsub of unsubTicks) {
      unsub();
    }
    unsubTicks.length = 0;

    if (lens) {
      lens.dispose();
      lens = null;
    }
    for (const sp of splats) {
      sp.mesh.removeFromParent();
      sp.dispose();
    }
    splats.length = 0;

    for (const m of loadedModels) {
      m.object.removeFromParent();
      m.dispose();
    }
    loadedModels.length = 0;

    for (const obj of entities.values()) {
      obj.removeFromParent();
    }
    entities.clear();

    for (const part of ownedArchParts) {
      part.group.removeFromParent();
      part.dispose();
    }
    ownedArchParts.length = 0;

    for (const geo of ownedGeometries) {
      geo.dispose();
    }
    ownedGeometries.length = 0;

    for (const pbr of loadedPbrMaterials) {
      pbr.dispose();
    }
    loadedPbrMaterials.length = 0;

    for (const proc of ownedProceduralPbr) {
      proc.dispose();
    }
    ownedProceduralPbr.length = 0;

    for (const al of ownedAreaLights) {
      al.dispose();
    }
    ownedAreaLights.length = 0;

    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    ownedMaterials.length = 0;
    materials.clear();

    if (water) {
      water.mesh.removeFromParent();
      water.dispose();
      water = null;
    }
    if (terrain) {
      terrain.mesh.removeFromParent();
      terrain.dispose();
      terrain = null;
    }
    if (sky) {
      sky.dispose();
      sky = null;
    }
    if (rig) {
      rig.dispose();
      rig = null;
    }
    if (ownsStage) {
      stage.dispose();
    }
  };

  try {
  // 1. Lighting / Sky / Rig
  let rigAzimuthDeg = baseSpec.rig?.sunAzimuthDeg ?? 38;
  let rigElevationDeg = baseSpec.rig?.sunElevationDeg ?? 18;

  if (baseSpec.sky) {
    const { artDirection, ...skyOpts } = baseSpec.sky;
    sky = isRealGL ? createPhysicalSky(stage, skyOpts as PhysicalSkyOptions) : createHeadlessSkyProxy(stage, skyOpts as PhysicalSkyOptions, isWebGpu);
    if (artDirection) {
      sky.applyArtDirection(artDirection);
    }
    unsubTicks.push(
      stage.onTick((dt, elapsed) => {
        sky?.update(dt, elapsed);
      }),
    );
  } else if (baseSpec.rig) {
    const rigOpts: CoupledRigOptions = {
      ...baseSpec.rig,
      hdriUrl: baseSpec.rig.hdriUrl ? resolveUrl(baseSpec.rig.hdriUrl, opts.baseUrl) : undefined,
    };
    rig = isRealGL ? createCoupledRig(stage, rigOpts) : createHeadlessRigProxy(stage, rigOpts, isWebGpu);
    await rig.ready;
  }

  // 2. Terrain
  if (baseSpec.terrain) {
    const tSpec = baseSpec.terrain;
    const layers = tSpec.layers
      ? (tSpec.layers.slice(0, 4).map((l) => ({ ...l })) as [
          TerrainLayerSpec?,
          TerrainLayerSpec?,
          TerrainLayerSpec?,
          TerrainLayerSpec?,
        ])
      : undefined;
    const carves: TerrainSplineCarveSpec[] | undefined = tSpec.carves?.map((c) => ({ ...c }));
    const sunlitGround =
      tSpec.sunlitGround && sky
        ? {
            ...(typeof tSpec.sunlitGround === 'object' ? tSpec.sunlitGround : {}),
            sky,
          }
        : tSpec.sunlitGround;
    terrain = createTerrain({
      name: tSpec.name ?? 'terrain',
      size: tSpec.size,
      segments: tSpec.segments,
      seed: tSpec.seed,
      baseHeight: tSpec.baseHeight,
      maxHeight: tSpec.maxHeight,
      frequency: tSpec.frequency,
      octaves: tSpec.octaves,
      ridgeWeight: tSpec.ridgeWeight,
      cliffSlopeThreshold: tSpec.cliffSlopeThreshold,
      highAltitudeHeight: tSpec.highAltitudeHeight,
      noiseBlend: tSpec.noiseBlend,
      ...(sunlitGround !== undefined ? { sunlitGround } : {}),
      layers,
      carves,
      castShadow: tSpec.castShadow,
      receiveShadow: tSpec.receiveShadow,
    });
    if (sky && isRealGL) {
      sky.applyAerialMist(terrain.material);
    }
    stage.scene.add(terrain.mesh);
  }

  // 3. Water
  if (baseSpec.water) {
    const wSpec = baseSpec.water;
    const waterOpts: WaterOptions = {
      mode: wSpec.mode ?? 'open-sea',
      waterLevel: wSpec.waterLevel,
      size: wSpec.size,
      deepColor: wSpec.deepColor,
      shallowColor: wSpec.shallowColor,
      roughness: wSpec.roughness,
      waveSpeed: wSpec.waveSpeed,
      waveScale: wSpec.waveScale,
      caustics: wSpec.caustics,
      shoreFoam: wSpec.shoreFoam,
      foamDepth: wSpec.foamDepth,
      opacity: wSpec.opacity,
      depthSampler: terrain ? (x, z) => terrain!.sampleHeight(x, z) : undefined,
      sunDirection: sky?.sunDirection ?? rig?.sunDirection,
      sunColor: sky?.sunLight.color ?? rig?.sunLight.color,
      skyTexture: sky?.skyTexture ?? undefined,
      fogUniforms: sky?.mistUniforms,
      fogParsFragment: sky?.mistParsFragment || undefined,
      fogFragment: sky?.mistFragment || undefined,
      splineRiver: wSpec.splineRiver ? { ...wSpec.splineRiver } : undefined,
      waterfall: wSpec.waterfall ? { ...wSpec.waterfall } : undefined,
    };
    water = createWater(waterOpts);
    if (wSpec.name) {
      water.mesh.name = wSpec.name;
    }
    stage.scene.add(water.mesh);
    unsubTicks.push(
      stage.onTick((dt, elapsed) => {
        water?.update(dt, elapsed);
      }),
    );
  }

  // 4. Named Materials
  async function buildMaterial(name: string, mSpec: SceneMaterialSpec): Promise<THREE.Material> {
    let mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;

    if (mSpec.manifestUrl) {
      const loaded = await loadPbrMaterial(resolveUrl(mSpec.manifestUrl, opts.baseUrl), {
        color: mSpec.color,
        repeat: mSpec.repeat,
        normalScale: mSpec.normalScale,
        aoMapIntensity: mSpec.aoMapIntensity,
        roughness: mSpec.roughness,
        metalness: mSpec.metalness,
        side: mSpec.side ? toThreeSide(mSpec.side) : undefined,
        transparent: mSpec.transparent,
        physical:
          mSpec.clearcoat !== undefined ||
          mSpec.transmission !== undefined ||
          mSpec.ior !== undefined ||
          mSpec.thickness !== undefined
            ? {
                clearcoat: mSpec.clearcoat,
                clearcoatRoughness: mSpec.clearcoatRoughness,
                transmission: mSpec.transmission,
                thickness: mSpec.thickness,
                ior: mSpec.ior,
                envMapIntensity: mSpec.envMapIntensity,
              }
            : undefined,
        weathering: mSpec.weathering,
        profile: mSpec.profile,
        ktx2Loader: isRealGpu ? stage.ktx2Loader : undefined,
        renderer: isRealGpu ? stage.renderer : undefined,
      });
      loadedPbrMaterials.push(loaded);
      mat = loaded.material;
    } else if (mSpec.recipe) {
      mat = createMaterialRecipe(mSpec.recipe, {
        color: mSpec.color,
        roughness: mSpec.roughness,
        metalness: mSpec.metalness,
        clearcoat: mSpec.clearcoat,
        clearcoatRoughness: mSpec.clearcoatRoughness,
        transmission: mSpec.transmission,
        thickness: mSpec.thickness,
        ior: mSpec.ior,
        envMapIntensity: mSpec.envMapIntensity,
        side: mSpec.side ? toThreeSide(mSpec.side) : undefined,
        name,
      });
      if (mSpec.weathering) {
        applySurfaceWeathering(mat, mSpec.weathering);
      }
      ownedMaterials.push(mat);
    } else if (mSpec.proceduralPbr) {
      const pbrCfg = mSpec.proceduralPbr;
      const pbr = createProceduralPbrMaps({
        pattern: pbrCfg.pattern,
        size: pbrCfg.size,
        seed: pbrCfg.seed,
        scale: pbrCfg.scale,
        octaves: pbrCfg.octaves,
        colorA: pbrCfg.colorA,
        colorB: pbrCfg.colorB,
        roughnessRange: pbrCfg.roughnessRange,
        normalStrength: pbrCfg.normalStrength,
        aoStrength: pbrCfg.aoStrength,
        repeat: pbrCfg.repeat ?? mSpec.repeat,
      });
      ownedProceduralPbr.push(pbr);
      const needsPhysical =
        mSpec.clearcoat !== undefined ||
        mSpec.transmission !== undefined ||
        mSpec.ior !== undefined;
      mat = needsPhysical
        ? new THREE.MeshPhysicalMaterial({
            color: mSpec.color ?? '#ffffff',
            roughness: mSpec.roughness ?? 1.0,
            metalness: mSpec.metalness ?? 0.0,
            clearcoat: mSpec.clearcoat ?? 0,
            clearcoatRoughness: mSpec.clearcoatRoughness ?? 0.1,
            transmission: mSpec.transmission ?? 0,
            thickness: mSpec.thickness ?? 0,
            ior: mSpec.ior ?? 1.5,
            side: toThreeSide(mSpec.side),
          })
        : new THREE.MeshStandardMaterial({
            color: mSpec.color ?? '#ffffff',
            roughness: mSpec.roughness ?? 1.0,
            metalness: mSpec.metalness ?? 0.0,
            side: toThreeSide(mSpec.side),
          });
      pbr.applyTo(mat, {
        normalScale: mSpec.normalScale,
        aoMapIntensity: mSpec.aoMapIntensity,
        roughness: mSpec.roughness ?? 1.0,
      });
      const weatheringOpts: SurfaceWeatheringOptions = {
        ...(mSpec.weathering ?? {}),
        ...(pbrCfg.parallaxScale !== undefined
          ? {
              parallax: {
                heightMap: pbr.heightMap,
                scale: pbrCfg.parallaxScale,
                steps: pbrCfg.parallaxSteps,
              },
            }
          : {}),
      };
      if (Object.keys(weatheringOpts).length > 0) {
        applySurfaceWeathering(mat, weatheringOpts);
      }
      ownedMaterials.push(mat);
    } else {
      const needsPhysical =
        mSpec.clearcoat !== undefined ||
        mSpec.transmission !== undefined ||
        mSpec.ior !== undefined;
      if (needsPhysical) {
        mat = new THREE.MeshPhysicalMaterial({
          color: mSpec.color ?? '#c8c4bc',
          roughness: mSpec.roughness ?? 0.55,
          metalness: mSpec.metalness ?? 0.0,
          clearcoat: mSpec.clearcoat ?? 0,
          clearcoatRoughness: mSpec.clearcoatRoughness ?? 0.1,
          transmission: mSpec.transmission ?? 0,
          thickness: mSpec.thickness ?? 0,
          ior: mSpec.ior ?? 1.5,
          side: toThreeSide(mSpec.side),
        });
      } else {
        mat = new THREE.MeshStandardMaterial({
          color: mSpec.color ?? '#c8c4bc',
          roughness: mSpec.roughness ?? 0.65,
          metalness: mSpec.metalness ?? 0.0,
          side: toThreeSide(mSpec.side),
        });
      }
      if (mSpec.weathering) {
        applySurfaceWeathering(mat, mSpec.weathering);
      }
      ownedMaterials.push(mat);
    }

    mat.name = name;
    if (mSpec.emissive !== undefined) mat.emissive.set(mSpec.emissive);
    if (mSpec.emissiveIntensity !== undefined) mat.emissiveIntensity = mSpec.emissiveIntensity;
    if (mSpec.opacity !== undefined) {
      mat.opacity = THREE.MathUtils.clamp(mSpec.opacity, 0, 1);
      if (mat.opacity < 1 && mSpec.transparent === undefined) {
        mat.transparent = true;
      }
    }
    if (mSpec.transparent !== undefined) mat.transparent = mSpec.transparent;
    if (mSpec.envMapIntensity !== undefined) mat.envMapIntensity = mSpec.envMapIntensity;
    return mat;
  }

  if (baseSpec.materials) {
    for (const [matName, matSpec] of Object.entries(baseSpec.materials)) {
      const mat = await buildMaterial(matName, matSpec);
      materials.set(matName, mat);
    }
  }

  let fallbackMaterial: THREE.MeshStandardMaterial | null = null;
  function getDefaultMaterial(): THREE.MeshStandardMaterial {
    if (!fallbackMaterial) {
      fallbackMaterial = new THREE.MeshStandardMaterial({
        name: 'stageblock_default_mat',
        color: '#bfb9ae',
        roughness: 0.72,
        metalness: 0.0,
      });
      ownedMaterials.push(fallbackMaterial);
    }
    return fallbackMaterial;
  }

  // 5. Entities
  if (terrain) {
    entities.set('terrain', terrain.mesh);
    if (terrain.mesh.name && terrain.mesh.name !== 'terrain') {
      entities.set(terrain.mesh.name, terrain.mesh);
    }
  }
  if (water && water.mesh.name) {
    entities.set(water.mesh.name, water.mesh);
  }

  const pendingPlacements: Array<{ obj: THREE.Object3D; spec: SceneEntitySpec }> = [];

  async function resolveEntityMaterial(eSpec: SceneEntitySpec): Promise<THREE.Material | undefined> {
    if (eSpec.material) {
      return buildMaterial(`${eSpec.name}_material`, eSpec.material);
    }
    if (eSpec.materialRef) {
      return materials.get(eSpec.materialRef);
    }
    return undefined;
  }

  async function buildEntity(
    eSpec: SceneEntitySpec,
    parent: THREE.Object3D,
  ): Promise<THREE.Object3D> {
    const p = eSpec.params;
    const resolvedMat = await resolveEntityMaterial(eSpec);
    let obj: THREE.Object3D;

    switch (eSpec.kind) {
      case 'arch': {
        obj = createArch({
          style: strParam(p, 'style') as ArchProfileKind | undefined,
          span: p?.span !== undefined ? numParam(p, 'span', 2.4) : undefined,
          height: p?.height !== undefined ? numParam(p, 'height', 3.2) : undefined,
          depth: p?.depth !== undefined ? numParam(p, 'depth', 0.45) : undefined,
          thickness: p?.thickness !== undefined ? numParam(p, 'thickness', 0.32) : undefined,
          segments: p?.segments !== undefined ? numParam(p, 'segments', 24) : undefined,
          bevel: p?.bevel !== undefined ? numParam(p, 'bevel', 0.015) : undefined,
          includeKeystone:
            p?.includeKeystone !== undefined ? boolParam(p, 'includeKeystone', true) : undefined,
          includePiers:
            p?.includePiers !== undefined ? boolParam(p, 'includePiers', true) : undefined,
          material: resolvedMat ?? getDefaultMaterial(),
        });
        obj.traverse((c) => {
          const m = c as THREE.Mesh;
          if (m.isMesh && m.geometry) ownedGeometries.push(m.geometry);
        });
        break;
      }

      case 'molding': {
        const rawPath = Array.isArray(p?.path)
          ? (p.path as Vec3Tuple[]).map((pt) => new THREE.Vector3(pt[0], pt[1], pt[2]))
          : undefined;
        obj = createMolding({
          profile: strParam(p, 'profile') as MoldingProfileKind | undefined,
          width: p?.width !== undefined ? numParam(p, 'width', 0.18) : undefined,
          height: p?.height !== undefined ? numParam(p, 'height', 0.24) : undefined,
          length: p?.length !== undefined ? numParam(p, 'length', 2.5) : undefined,
          path: rawPath,
          closed: p?.closed !== undefined ? boolParam(p, 'closed', false) : undefined,
          segments: p?.segments !== undefined ? numParam(p, 'segments', 16) : undefined,
          material: resolvedMat ?? getDefaultMaterial(),
        });
        if ((obj as THREE.Mesh).geometry) ownedGeometries.push((obj as THREE.Mesh).geometry);
        break;
      }

      case 'beveled-box': {
        const sizeVec = vec3Param(p, 'size');
        const w = sizeVec ? sizeVec[0] : numParam(p, 'width', 1);
        const h = sizeVec ? sizeVec[1] : numParam(p, 'height', 1);
        const d = sizeVec ? sizeVec[2] : numParam(p, 'depth', 1);
        const bevel = numParam(p, 'bevel', 0.02);
        const bevelSegments = numParam(p, 'bevelSegments', 2);
        const geo = createBeveledBoxGeometry(w, h, d, bevel, bevelSegments);
        ownedGeometries.push(geo);
        obj = new THREE.Mesh(geo, resolvedMat ?? getDefaultMaterial());
        break;
      }

      case 'beam': {
        const geo = createStructuralBeamGeometry({
          profile: strParam(p, 'profile') as StructuralBeamProfile | undefined,
          length: p?.length !== undefined ? numParam(p, 'length', 3.0) : undefined,
          height: p?.height !== undefined ? numParam(p, 'height', 0.18) : undefined,
          width: p?.width !== undefined ? numParam(p, 'width', 0.12) : undefined,
          thickness: p?.thickness !== undefined ? numParam(p, 'thickness', 0.014) : undefined,
          uvLengthScale:
            p?.uvLengthScale !== undefined ? numParam(p, 'uvLengthScale', 1.0) : undefined,
        });
        ownedGeometries.push(geo);
        obj = new THREE.Mesh(geo, resolvedMat ?? getDefaultMaterial());
        break;
      }

      case 'rock': {
        const geo = createSculptedRockGeometry({
          style: strParam(p, 'style') as SculptedRockStyle | undefined,
          radius: p?.radius !== undefined ? numParam(p, 'radius', 1.0) : undefined,
          scale: vec3Param(p, 'scale'),
          detail: p?.detail !== undefined ? numParam(p, 'detail', 2) : undefined,
          cragginess: p?.cragginess !== undefined ? numParam(p, 'cragginess', 0.42) : undefined,
          flatBase: p?.flatBase !== undefined ? boolParam(p, 'flatBase', true) : undefined,
          seed: p?.seed !== undefined ? numParam(p, 'seed', 1337) : undefined,
        });
        ownedGeometries.push(geo);
        obj = new THREE.Mesh(geo, resolvedMat ?? getDefaultMaterial());
        break;
      }

      case 'tree': {
        const barkRef = strParam(p, 'barkMaterialRef');
        const leafRef = strParam(p, 'leafMaterialRef');
        const providedBarkMat = barkRef ? materials.get(barkRef) : resolvedMat;
        const providedLeafMat = leafRef ? materials.get(leafRef) : undefined;
        obj = createBranchingTree({
          style: strParam(p, 'style') as TreeStyle | undefined,
          seed: p?.seed !== undefined ? numParam(p, 'seed', 42) : undefined,
          height: p?.height !== undefined ? numParam(p, 'height', 6.5) : undefined,
          trunkRadius: p?.trunkRadius !== undefined ? numParam(p, 'trunkRadius', 0.28) : undefined,
          levels: p?.levels !== undefined ? numParam(p, 'levels', 3) : undefined,
          branchFactor:
            p?.branchFactor !== undefined ? numParam(p, 'branchFactor', 2.4) : undefined,
          spreadAngle: p?.spreadAngle !== undefined ? numParam(p, 'spreadAngle', 0.65) : undefined,
          gnarl: p?.gnarl !== undefined ? numParam(p, 'gnarl', 0.28) : undefined,
          leafClusters:
            p?.leafClusters !== undefined ? boolParam(p, 'leafClusters', true) : undefined,
          leafColor: strParam(p, 'leafColor'),
          barkMaterial: providedBarkMat,
          leafMaterial: providedLeafMat,
        });
        const treeOwnedMats = new Set<THREE.Material>();
        obj.traverse((c) => {
          const m = c as THREE.Mesh;
          if (!m.isMesh) return;
          if (m.geometry) ownedGeometries.push(m.geometry);
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (
              mat &&
              mat !== providedBarkMat &&
              mat !== providedLeafMat &&
              !treeOwnedMats.has(mat)
            ) {
              treeOwnedMats.add(mat);
              ownedMaterials.push(mat);
            }
          }
        });
        break;
      }

      case 'box': {
        const sizeVec = vec3Param(p, 'size');
        const w = sizeVec ? sizeVec[0] : numParam(p, 'width', 1);
        const h = sizeVec ? sizeVec[1] : numParam(p, 'height', 1);
        const d = sizeVec ? sizeVec[2] : numParam(p, 'depth', 1);
        const geo = new THREE.BoxGeometry(w, h, d);
        ownedGeometries.push(geo);
        obj = new THREE.Mesh(geo, resolvedMat ?? getDefaultMaterial());
        break;
      }

      case 'wall': {
        const openings = Array.isArray(p?.openings)
          ? (p.openings as Array<Record<string, unknown>>).map(
              (op): WallOpeningSpec => ({
                kind: (op.kind === 'door' || op.kind === 'arch' ? op.kind : 'window'),
                x: Number(op.x ?? 0),
                y: op.y !== undefined ? Number(op.y) : undefined,
                width: Number(op.width ?? 1.2),
                height: Number(op.height ?? (op.kind === 'door' ? 2.1 : 1.4)),
                frameThickness: op.frameThickness !== undefined ? Number(op.frameThickness) : undefined,
                frameProtrusion: op.frameProtrusion !== undefined ? Number(op.frameProtrusion) : undefined,
                sill: op.sill !== undefined ? Boolean(op.sill) : undefined,
                mullionsX: op.mullionsX !== undefined ? Number(op.mullionsX) : undefined,
                mullionsY: op.mullionsY !== undefined ? Number(op.mullionsY) : undefined,
                glass: op.glass !== undefined ? Boolean(op.glass) : undefined,
              }),
            )
          : undefined;
        const part = createWallWithOpenings({
          name: eSpec.name,
          width: Math.max(0.2, numParam(p, 'width', 6)),
          height: Math.max(0.2, numParam(p, 'height', 3.2)),
          thickness: Math.max(0.04, numParam(p, 'thickness', 0.25)),
          openings,
          baseboard: boolParam(p, 'baseboard', false),
          cornice: boolParam(p, 'cornice', false),
          uvScale: p?.uvScale !== undefined ? numParam(p, 'uvScale', 0.5) : undefined,
          material: resolvedMat,
        });
        ownedArchParts.push(part);
        obj = part.group;
        break;
      }

      case 'staircase': {
        const rawStyle = strParam(p, 'style');
        const style =
          rawStyle === 'l-shaped' || rawStyle === 'spiral' ? rawStyle : 'straight';
        const rawHandrails = p?.handrails;
        const handrails: 'none' | 'left' | 'right' | 'both' | undefined =
          rawHandrails === 'none' || rawHandrails === 'left' || rawHandrails === 'right' || rawHandrails === 'both'
            ? rawHandrails
            : typeof rawHandrails === 'boolean'
              ? rawHandrails
                ? 'both'
                : 'none'
              : undefined;
        const part = createStaircase({
          name: eSpec.name,
          style,
          width: Math.max(0.4, numParam(p, 'width', 1.2)),
          height: Math.max(0.3, numParam(p, 'height', 2.4)),
          steps: p?.steps !== undefined ? numParam(p, 'steps', 12) : undefined,
          run: p?.run !== undefined ? numParam(p, 'run', 3.5) : undefined,
          openRisers: p?.openRisers !== undefined ? boolParam(p, 'openRisers', false) : undefined,
          handrails,
          innerRadius: p?.innerRadius !== undefined ? numParam(p, 'innerRadius', 0.18) : undefined,
          spiralTurns: p?.spiralTurns !== undefined ? numParam(p, 'spiralTurns', 0.75) : undefined,
          uvScale: p?.uvScale !== undefined ? numParam(p, 'uvScale', 0.5) : undefined,
          material: resolvedMat,
        });
        ownedArchParts.push(part);
        obj = part.group;
        break;
      }

      case 'column': {
        const rawCap = strParam(p, 'capitalStyle');
        const capitalStyle =
          rawCap === 'modern' || rawCap === 'minimal' ? rawCap : 'doric';
        const part = createColumn({
          name: eSpec.name,
          height: Math.max(0.5, numParam(p, 'height', 4.0)),
          radius: Math.max(0.06, numParam(p, 'radius', 0.28)),
          taper: p?.taper !== undefined ? numParam(p, 'taper', 0.88) : undefined,
          flutes: p?.flutes !== undefined ? numParam(p, 'flutes', 16) : undefined,
          capitalStyle,
          uvScale: p?.uvScale !== undefined ? numParam(p, 'uvScale', 0.5) : undefined,
          material: resolvedMat,
        });
        ownedArchParts.push(part);
        obj = part.group;
        break;
      }

      case 'roof': {
        const rawStyle = strParam(p, 'style');
        const style = rawStyle === 'hip' || rawStyle === 'shed' ? rawStyle : 'gable';
        const part = createRoof({
          name: eSpec.name,
          style,
          width: Math.max(0.4, numParam(p, 'width', 6)),
          depth: Math.max(0.4, numParam(p, 'depth', 8)),
          height: Math.max(0.15, numParam(p, 'height', 2.0)),
          overhang: p?.overhang !== undefined ? numParam(p, 'overhang', 0.35) : undefined,
          uvScale: p?.uvScale !== undefined ? numParam(p, 'uvScale', 0.5) : undefined,
          material: resolvedMat,
        });
        ownedArchParts.push(part);
        obj = part.group;
        break;
      }

      case 'pipe': {
        const rawPts: Array<[number, number, number]> = Array.isArray(p?.points)
          ? (p.points as unknown[])
              .filter((pt): pt is [number, number, number] => Array.isArray(pt) && pt.length >= 3)
              .map((pt) => [Number(pt[0]), Number(pt[1]), Number(pt[2])])
          : [
              [0, 0, 0],
              [2, 0, 0],
            ];
        const part = createPipeOrCable({
          name: eSpec.name,
          points: rawPts.length >= 2 ? rawPts : [[0, 0, 0], [1, 0, 0]],
          radius: Math.max(0.005, numParam(p, 'radius', 0.05)),
          sag: p?.sag !== undefined ? numParam(p, 'sag', 0) : undefined,
          flanges: p?.flanges !== undefined ? boolParam(p, 'flanges', false) : undefined,
          tubularSegments:
            p?.tubularSegments !== undefined ? numParam(p, 'tubularSegments', 32) : undefined,
          radialSegments:
            p?.radialSegments !== undefined ? numParam(p, 'radialSegments', 10) : undefined,
          material: resolvedMat,
        });
        ownedArchParts.push(part);
        obj = part.group;
        break;
      }

      case 'area-light': {
        const al = createAreaLight({
          name: eSpec.name,
          color: strParam(p, 'color') ?? '#fff4e6',
          intensity: numParam(p, 'intensity', 4.5),
          width: numParam(p, 'width', 2.4),
          height: numParam(p, 'height', 1.2),
          // Pass position BEFORE lookAt so aiming vector is computed from the true fixture location
          position: eSpec.position,
          lookAt: vec3Param(p, 'lookAt'),
          showPanel: boolParam(p, 'showPanel', true),
          panelEmissiveIntensity: numParam(p, 'panelEmissiveIntensity', 2.4),
          showBezel: boolParam(p, 'showBezel', true),
        });
        ownedAreaLights.push(al);
        obj = al.group;
        break;
      }

      case 'cylinder': {
        const radius = numParam(p, 'radius', 0.5);
        const radiusTop = numParam(p, 'radiusTop', radius);
        const radiusBottom = numParam(p, 'radiusBottom', radius);
        const height = numParam(p, 'height', 1);
        const radialSegments = Math.max(6, Math.round(numParam(p, 'radialSegments', 24)));
        const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments);
        ownedGeometries.push(geo);
        obj = new THREE.Mesh(geo, resolvedMat ?? getDefaultMaterial());
        break;
      }

      case 'sphere': {
        const radius = numParam(p, 'radius', 0.5);
        const widthSegments = Math.max(8, Math.round(numParam(p, 'widthSegments', 24)));
        const heightSegments = Math.max(6, Math.round(numParam(p, 'heightSegments', 16)));
        const geo = new THREE.SphereGeometry(radius, widthSegments, heightSegments);
        ownedGeometries.push(geo);
        obj = new THREE.Mesh(geo, resolvedMat ?? getDefaultMaterial());
        break;
      }

      case 'model': {
        const url = eSpec.manifestUrl ?? strParam(p, 'manifestUrl') ?? strParam(p, 'url');
        if (!url) {
          throw new Error(`Entity "${eSpec.name}" of kind "model" requires manifestUrl.`);
        }
        const loaded = await loadModel(resolveUrl(url, opts.baseUrl), {
          gltfLoader: isRealGpu ? stage.gltfLoader : undefined,
          ktx2Loader: isRealGpu ? stage.ktx2Loader : undefined,
          renderer: isRealGpu ? stage.renderer : undefined,
          name: eSpec.name,
          castShadow: eSpec.castShadow ?? true,
          receiveShadow: eSpec.receiveShadow ?? true,
          role: eSpec.role,
          boundsShape: eSpec.boundsShape,
          allowFloat: eSpec.allowFloat,
          allowOverlap: eSpec.allowOverlap,
          excludeFromGtao: eSpec.excludeFromGtao,
          profile: strParam(p, 'profile') as QualityProfile | undefined,
        });
        obj = loaded.object;
        if (resolvedMat) {
          // Dispose replaced original GLB materials & textures immediately, and prevent
          // loaded.dispose() from prematurely disposing the shared/owned replacement material.
          const replacedMats = new Set<THREE.Material>();
          const replacedTex = new Set<THREE.Texture>();
          obj.traverse((child) => {
            const m = child as THREE.Mesh;
            if (!m.isMesh) return;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const orig of mats) {
              if (!orig || orig === resolvedMat || replacedMats.has(orig)) continue;
              replacedMats.add(orig);
              for (const val of Object.values(orig)) {
                if (val && (val as THREE.Texture).isTexture && !replacedTex.has(val as THREE.Texture)) {
                  replacedTex.add(val as THREE.Texture);
                  (val as THREE.Texture).dispose();
                }
              }
              orig.dispose();
            }
          });
          assignMaterialToEntity(obj, resolvedMat);
          const origDispose = loaded.dispose.bind(loaded);
          loadedModels.push({
            ...loaded,
            dispose() {
              const detached: Array<{ mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }> = [];
              obj.traverse((child) => {
                const m = child as THREE.Mesh;
                if (!m.isMesh) return;
                const mats = Array.isArray(m.material) ? m.material : [m.material];
                if (mats.some((mat) => mat === resolvedMat || Array.from(materials.values()).includes(mat))) {
                  detached.push({ mesh: m, mat: m.material });
                  m.material = [];
                }
              });
              origDispose();
              for (const d of detached) {
                d.mesh.material = d.mat;
              }
            },
          });
        } else {
          loadedModels.push(loaded);
        }
        break;
      }

      case 'splat': {
        const url = eSpec.manifestUrl ?? strParam(p, 'manifestUrl') ?? strParam(p, 'url');
        if (!url) {
          throw new Error(`Entity "${eSpec.name}" of kind "splat" requires manifestUrl.`);
        }
        const splat = await loadSplat(resolveUrl(url, opts.baseUrl), {
          name: eSpec.name,
          opacity: p?.opacity !== undefined ? numParam(p, 'opacity', 1.0) : undefined,
          splatScale: p?.splatScale !== undefined ? numParam(p, 'splatScale', 1.0) : undefined,
          maxPixelRadius:
            p?.maxPixelRadius !== undefined ? numParam(p, 'maxPixelRadius', 384) : undefined,
          depthTest: p?.depthTest !== undefined ? boolParam(p, 'depthTest', true) : undefined,
          role: eSpec.role,
          allowFloat: eSpec.allowFloat,
          allowOverlap: eSpec.allowOverlap,
          fogUniforms: sky?.mistUniforms,
          fogParsFragment: sky?.mistParsFragment || undefined,
          fogFragment: sky?.mistFragment || undefined,
        });
        splats.push(splat);
        unsubTicks.push(
          stage.onTick((dt) => {
            splat.update(stage.camera, dt === 0);
          }),
        );
        obj = splat.mesh;
        break;
      }

      case 'group':
      default: {
        obj = new THREE.Group();
        break;
      }
    }

    obj.name = eSpec.name;
    if (eSpec.position) {
      obj.position.set(eSpec.position[0], eSpec.position[1], eSpec.position[2]);
    }
    if (eSpec.rotation) {
      obj.rotation.set(eSpec.rotation[0], eSpec.rotation[1], eSpec.rotation[2]);
    }
    if (eSpec.scale !== undefined) {
      if (typeof eSpec.scale === 'number') {
        obj.scale.setScalar(eSpec.scale);
      } else {
        obj.scale.set(eSpec.scale[0], eSpec.scale[1], eSpec.scale[2]);
      }
    }
    if (eSpec.visible !== undefined) {
      obj.visible = eSpec.visible;
    }

    // Preserve emissive area-light panel shadow settings (panelMesh.castShadow=false, receiveShadow=false)
    if (eSpec.kind !== 'splat' && eSpec.kind !== 'area-light') {
      const castShadow = eSpec.castShadow ?? true;
      const receiveShadow = eSpec.receiveShadow ?? true;
      obj.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = castShadow;
          m.receiveShadow = receiveShadow;
        }
      });
    }

    const existingMeta = (obj.userData.stageblock as Record<string, unknown> | undefined) ?? {};
    const nextMeta: Record<string, unknown> = { ...existingMeta };
    if (eSpec.role !== undefined) nextMeta.role = eSpec.role;
    if (eSpec.boundsShape !== undefined) nextMeta.boundsShape = eSpec.boundsShape;
    if (eSpec.allowFloat !== undefined) nextMeta.allowFloat = eSpec.allowFloat;
    if (eSpec.allowOverlap !== undefined) nextMeta.allowOverlap = eSpec.allowOverlap;
    if (eSpec.excludeFromGtao !== undefined) nextMeta.excludeFromGtao = eSpec.excludeFromGtao;
    if (Object.keys(nextMeta).length > 0) {
      obj.userData.stageblock = nextMeta;
    }

    parent.add(obj);
    entities.set(eSpec.name, obj);

    // Push parent placement BEFORE recursing into children (pre-order) so parents settle before children
    if (eSpec.placement) {
      pendingPlacements.push({ obj, spec: eSpec });
    }

    if (eSpec.children && eSpec.children.length > 0) {
      for (const childSpec of eSpec.children) {
        await buildEntity(childSpec, obj);
      }
    }

    return obj;
  }

  for (const entitySpec of baseSpec.entities) {
    await buildEntity(entitySpec, stage.scene);
  }

  // 6. Resolve declarative placements (`on`, `embed`, `align`, `groundY`) in topological dependency order
  const placementByName = new Map<string, { obj: THREE.Object3D; spec: SceneEntitySpec }>();
  for (const item of pendingPlacements) {
    placementByName.set(item.spec.name, item);
  }
  const orderedPlacements: Array<{ obj: THREE.Object3D; spec: SceneEntitySpec }> = [];
  const visitState = new Map<string, 1 | 2>(); // 1=visiting, 2=visited
  const visitPlacement = (item: { obj: THREE.Object3D; spec: SceneEntitySpec }): void => {
    const key = item.spec.name;
    if (visitState.get(key) === 2) return;
    if (visitState.get(key) === 1) return; // break cycle gracefully
    visitState.set(key, 1);
    const pl = item.spec.placement;
    if (pl) {
      const deps: string[] = [];
      if (pl.on !== undefined) deps.push(typeof pl.on === 'string' ? pl.on : pl.on.target);
      if (pl.embed !== undefined) deps.push(pl.embed.target);
      if (pl.align !== undefined) deps.push(pl.align.target);
      for (const depName of deps) {
        const depItem = placementByName.get(depName);
        if (depItem && depItem !== item) visitPlacement(depItem);
      }
    }
    visitState.set(key, 2);
    orderedPlacements.push(item);
  };
  for (const item of pendingPlacements) {
    visitPlacement(item);
  }

  stage.scene.updateMatrixWorld(true);
  for (const { obj, spec: eSpec } of orderedPlacements) {
    const place = eSpec.placement;
    if (!place) continue;

    if (place.on !== undefined) {
      const onCfg = typeof place.on === 'string' ? { target: place.on } : place.on;
      const targetObj =
        onCfg.target === 'terrain'
          ? terrain?.mesh ?? entities.get('terrain')
          : entities.get(onCfg.target) ?? stage.scene.getObjectByName(onCfg.target);

      if (targetObj) {
        obj.updateWorldMatrix(true, true);
        const curBox = new THREE.Box3().setFromObject(obj);
        const curCenter = curBox.isEmpty() ? new THREE.Vector3() : curBox.getCenter(new THREE.Vector3());
        const sampleX = onCfg.x ?? curCenter.x;
        const sampleZ = onCfg.z ?? curCenter.z;
        const sampled = sampleTargetSurfaceDown(targetObj, sampleX, sampleZ, terrain);

        if (onCfg.alignNormal && onCfg.alignNormal > 0) {
          alignUpTowardSurfaceNormal(obj, sampled.normal, onCfg.alignNormal);
        }

        const postBox = new THREE.Box3().setFromObject(obj);
        const postCenter = postBox.isEmpty()
          ? new THREE.Vector3()
          : postBox.getCenter(new THREE.Vector3());
        const sink = onCfg.sink ?? 0;
        const delta = new THREE.Vector3(
          sampleX - postCenter.x,
          sampled.y - sink - (postBox.isEmpty() ? 0 : postBox.min.y),
          sampleZ - postCenter.z,
        );
        translateObjectWorld(obj, delta);

        const meta = (obj.userData.stageblock as Record<string, unknown> | undefined) ?? {};
        obj.userData.stageblock = {
          ...meta,
          relation: { kind: 'groundedOn', targetName: targetObj.name || onCfg.target, sink },
        };
      }
    }

    if (place.embed !== undefined) {
      const em = place.embed;
      const targetObj =
        em.target === 'terrain'
          ? terrain?.mesh ?? entities.get('terrain')
          : entities.get(em.target) ?? stage.scene.getObjectByName(em.target);

      if (targetObj) {
        obj.updateWorldMatrix(true, true);
        const curBox = new THREE.Box3().setFromObject(obj);
        const curCenter = curBox.isEmpty() ? new THREE.Vector3() : curBox.getCenter(new THREE.Vector3());
        const sampleX = em.x ?? curCenter.x;
        const sampleZ = em.z ?? curCenter.z;
        const sampled = sampleTargetSurfaceDown(targetObj, sampleX, sampleZ, terrain);

        if (em.alignNormal && em.alignNormal > 0) {
          alignUpTowardSurfaceNormal(obj, sampled.normal, em.alignNormal);
        }

        const postBox = new THREE.Box3().setFromObject(obj);
        const postCenter = postBox.isEmpty()
          ? new THREE.Vector3()
          : postBox.getCenter(new THREE.Vector3());
        const delta = new THREE.Vector3(
          sampleX - postCenter.x,
          sampled.y - em.depth - (postBox.isEmpty() ? 0 : postBox.min.y),
          sampleZ - postCenter.z,
        );
        translateObjectWorld(obj, delta);

        const meta = (obj.userData.stageblock as Record<string, unknown> | undefined) ?? {};
        obj.userData.stageblock = {
          ...meta,
          relation: { kind: 'embeddedIn', targetName: targetObj.name || em.target, depth: em.depth },
        };
      }
    }

    if (place.align !== undefined) {
      const al = place.align;
      const targetObj = entities.get(al.target) ?? stage.scene.getObjectByName(al.target);
      if (targetObj) {
        targetObj.updateWorldMatrix(true, true);
        obj.updateWorldMatrix(true, true);
        const tBox = new THREE.Box3().setFromObject(targetObj);
        const oBox = new THREE.Box3().setFromObject(obj);
        if (!tBox.isEmpty() && !oBox.isEmpty()) {
          const margin = al.margin ?? 0;
          const delta = new THREE.Vector3();
          switch (al.side) {
            case 'front':
              delta.z = tBox.max.z + margin - oBox.min.z;
              break;
            case 'back':
              delta.z = tBox.min.z - margin - oBox.max.z;
              break;
            case 'right':
              delta.x = tBox.max.x + margin - oBox.min.x;
              break;
            case 'left':
              delta.x = tBox.min.x - margin - oBox.max.x;
              break;
            case 'top':
              delta.y = tBox.max.y + margin - oBox.min.y;
              break;
            case 'bottom':
              delta.y = tBox.min.y - margin - oBox.max.y;
              break;
          }
          translateObjectWorld(obj, delta);

          const meta = (obj.userData.stageblock as Record<string, unknown> | undefined) ?? {};
          obj.userData.stageblock = {
            ...meta,
            relation: { kind: 'alignedTo', targetName: targetObj.name || al.target, side: al.side },
          };
        }
      }
    }

    if (place.groundY !== undefined && Number.isFinite(place.groundY)) {
      obj.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(obj);
      if (!box.isEmpty()) {
        translateObjectWorld(obj, new THREE.Vector3(0, place.groundY - box.min.y, 0));
      } else {
        obj.position.y = place.groundY;
        obj.updateWorldMatrix(true, true);
      }
    }
  }

  // 7. Camera
  const cameraTarget = new THREE.Vector3(0, 1, 0);
  if (baseSpec.camera) {
    const cam = baseSpec.camera;
    stage.camera.position.set(cam.position[0], cam.position[1], cam.position[2]);
    cameraTarget.set(cam.target[0], cam.target[1], cam.target[2]);
    if (cam.fov !== undefined) stage.camera.fov = cam.fov;
    if (cam.near !== undefined) stage.camera.near = cam.near;
    if (cam.far !== undefined) stage.camera.far = cam.far;
    stage.camera.lookAt(cameraTarget);
    stage.camera.updateProjectionMatrix();
    stage.camera.updateMatrixWorld();
  }

  // 8. Optional Director's Lens attachment
  const shouldAttachLens =
    opts.attachLens !== false &&
    isRealGL &&
    (opts.attachLens === true ||
      opts.lensMode !== undefined ||
      (baseSpec.lens !== undefined &&
        baseSpec.lens !== false &&
        (typeof baseSpec.lens === 'boolean' || baseSpec.lens.enabled !== false)));

  if (shouldAttachLens) {
    const lensSpec: SceneLensSpec =
      typeof baseSpec.lens === 'object' && baseSpec.lens !== null ? baseSpec.lens : {};
    let heroRoot: THREE.Object3D | undefined;
    if (lensSpec.heroRootName) {
      heroRoot = entities.get(lensSpec.heroRootName) ?? stage.scene.getObjectByName(lensSpec.heroRootName);
    } else {
      for (const obj of entities.values()) {
        const meta = obj.userData.stageblock as { role?: string } | undefined;
        if (meta?.role === 'hero') {
          heroRoot = obj;
          break;
        }
      }
    }

    const lensOpts: DirectorLensOptions = {
      heroRoot,
      defaultMode: opts.lensMode !== undefined ? opts.lensMode : (lensSpec.defaultMode ?? null),
      referenceImageUrl: lensSpec.referenceImageUrl,
      interiorSection: lensSpec.interiorSection,
      framingMode: lensSpec.framingMode,
      maxDrawCalls: lensSpec.maxDrawCalls,
      maxPasses: lensSpec.maxPasses,
      maxGpuMs: lensSpec.maxGpuMs,
      minAvgFps: lensSpec.minAvgFps,
      sky: sky ?? undefined,
    };
    lens = attachDirectorLens(stage, lensOpts);
  }

  // Resolve initial LUT metadata for serialization
  let initialLutPreset: LutPreset | null = null;
  let initialLutIntensity = 0;
  if (typeof stageSpec.lut === 'string') {
    initialLutPreset = stageSpec.lut;
    initialLutIntensity = 0.5;
  } else if (stageSpec.lut && typeof stageSpec.lut === 'object' && stageSpec.lut.enabled !== false) {
    initialLutPreset = stageSpec.lut.preset ?? null;
    initialLutIntensity = stageSpec.lut.intensity ?? 0.5;
  }

  const handle: BuiltSceneHandle = {
    spec: baseSpec,
    stage,
    ownsStage,
    sky,
    rig,
    terrain,
    water,
    lens,
    entities,
    materials,
    splats,
    cameraTarget,
    applyPatch(patch: ScenePatch): ScenePatchResult {
      return applyScenePatch(handle, patch);
    },
    toSpec(): StageblockSceneSpec {
      return serializeSceneSpec(handle);
    },
    dispose(): void {
      cleanupResources();
    },
  };

  INTERNAL_STATE.set(handle, {
    baseSpec,
    lutPreset: initialLutPreset,
    lutIntensity: initialLutIntensity,
    rigAzimuthDeg,
    rigElevationDeg,
    ...(baseSpec.sky?.sunlineY !== undefined ? { skySunlineY: baseSpec.sky.sunlineY } : {}),
    ...(baseSpec.sky?.sunlineSoftness !== undefined
      ? { skySunlineSoftness: baseSpec.sky.sunlineSoftness }
      : {}),
    ...(baseSpec.sky?.artDirection ? { skyArtDirection: cloneJson(baseSpec.sky.artDirection) } : {}),
    entityMaterialRefs: new Map<string, string>(),
  });

  if (opts.autoStart) {
    stage.start();
  }

  return handle;
  } catch (err) {
    cleanupResources();
    throw err;
  }
}

/**
 * Live-mutates a built scene's stage post-processing, sky time/clouds, rig sun angles,
 * camera pose, named materials, and entity transforms/visibility without reloading.
 */
export function applyScenePatch(
  handle: BuiltSceneHandle,
  patch: ScenePatch,
): ScenePatchResult {
  const applied: string[] = [];
  const warnings: string[] = [];
  const state = INTERNAL_STATE.get(handle);

  // 1. Stage exposure / bloom / LUT / optical / DOF / GTAO / background
  if (patch.stage) {
    const st = patch.stage;
    if (st.exposure !== undefined && Number.isFinite(st.exposure)) {
      handle.stage.renderer.toneMappingExposure = Math.max(0.05, st.exposure);
      if (handle.stage.gradePass?.uniforms?.uExposure) {
        handle.stage.gradePass.uniforms.uExposure.value = handle.stage.renderer.toneMappingExposure;
      }
      applied.push('stage.exposure');
    }

    if (
      st.bloomStrength !== undefined ||
      st.bloomThreshold !== undefined ||
      st.bloomRadius !== undefined
    ) {
      const bp = handle.stage.bloomPass;
      if (bp) {
        if (st.bloomStrength !== undefined && Number.isFinite(st.bloomStrength)) {
          bp.strength = Math.max(0, st.bloomStrength);
          applied.push('stage.bloomStrength');
        }
        if (st.bloomThreshold !== undefined && Number.isFinite(st.bloomThreshold)) {
          bp.threshold = Math.max(0, st.bloomThreshold);
          applied.push('stage.bloomThreshold');
        }
        if (st.bloomRadius !== undefined && Number.isFinite(st.bloomRadius)) {
          bp.radius = THREE.MathUtils.clamp(st.bloomRadius, 0.05, 1.5);
          applied.push('stage.bloomRadius');
        }
        if (handle.stage.gradePass && typeof handle.stage.gradePass.setBloom === 'function') {
          handle.stage.gradePass.setBloom(bp.texture, bp.strength);
        }
      } else {
        warnings.push('stage.bloomPass is not active on this stage.');
      }
    }

    if (st.lut !== undefined) {
      if (typeof handle.stage.setLut === 'function') {
        const nextIntensity =
          st.lut === null
            ? 0
            : st.lutIntensity !== undefined
              ? THREE.MathUtils.clamp(st.lutIntensity, 0, 1)
              : (state && state.lutIntensity > 0 ? state.lutIntensity : 0.5);
        handle.stage.setLut(st.lut, st.lut === null ? 0 : nextIntensity);
        if (state) {
          state.lutPreset = st.lut;
          state.lutIntensity = nextIntensity;
        }
        applied.push('stage.lut');
      } else {
        warnings.push('stage.setLut is not supported on this stage.');
      }
    } else if (st.lutIntensity !== undefined && Number.isFinite(st.lutIntensity)) {
      if (typeof handle.stage.setLutIntensity === 'function') {
        handle.stage.setLutIntensity(st.lutIntensity);
        if (state) {
          state.lutIntensity = THREE.MathUtils.clamp(st.lutIntensity, 0, 1);
        }
        applied.push('stage.lutIntensity');
      } else {
        warnings.push('stage.setLutIntensity is not supported on this stage.');
      }
    }

    if (st.optical) {
      if (handle.stage.gradePass && typeof handle.stage.gradePass.setOpticalOptions === 'function') {
        handle.stage.gradePass.setOpticalOptions(st.optical);
        applied.push('stage.optical');
      } else {
        warnings.push('stage.optical is not supported on this stage.');
      }
    }

    if (st.dof) {
      let dofApplied = false;
      if (typeof handle.stage.setDofOptions === 'function') {
        handle.stage.setDofOptions(st.dof);
        dofApplied = true;
      }
      if (st.dof.enabled !== undefined) {
        if (typeof handle.stage.setDofEnabled === 'function') {
          handle.stage.setDofEnabled(st.dof.enabled);
          dofApplied = true;
        } else {
          warnings.push('stage.setDofEnabled is not supported on this stage.');
        }
      }
      if (dofApplied) {
        if (state) {
          const prevDof =
            typeof state.dof === 'object' && state.dof !== null
              ? state.dof
              : typeof state.baseSpec.stage?.dof === 'object' && state.baseSpec.stage.dof !== null
                ? state.baseSpec.stage.dof
                : {};
          const mergedDof: Record<string, unknown> = { ...prevDof, ...st.dof };
          if (st.dof.focusTarget instanceof THREE.Vector3) {
            mergedDof.focusTarget = [
              round4(st.dof.focusTarget.x),
              round4(st.dof.focusTarget.y),
              round4(st.dof.focusTarget.z),
            ];
          }
          state.dof = mergedDof as SceneStageSpec['dof'];
        }
        applied.push('stage.dof');
      } else if (st.dof.enabled === undefined) {
        warnings.push('stage.setDofOptions is not supported on this stage.');
      }
    }

    if (st.motionBlur) {
      let mbApplied = false;
      if (typeof handle.stage.setMotionBlurOptions === 'function') {
        handle.stage.setMotionBlurOptions(st.motionBlur);
        mbApplied = true;
      }
      if (st.motionBlur.enabled !== undefined) {
        if (typeof handle.stage.setMotionBlurEnabled === 'function') {
          handle.stage.setMotionBlurEnabled(st.motionBlur.enabled);
          mbApplied = true;
        } else {
          warnings.push('stage.setMotionBlurEnabled is not supported on this stage.');
        }
      }
      if (mbApplied) {
        if (state) {
          const prevMb =
            typeof state.motionBlur === 'object' && state.motionBlur !== null
              ? state.motionBlur
              : typeof state.baseSpec.stage?.motionBlur === 'object' &&
                  state.baseSpec.stage.motionBlur !== null
                ? state.baseSpec.stage.motionBlur
                : {};
          state.motionBlur = { ...prevMb, ...st.motionBlur };
        }
        applied.push('stage.motionBlur');
      } else if (st.motionBlur.enabled === undefined) {
        warnings.push('stage.setMotionBlurOptions is not supported on this stage.');
      }
    }

    if (st.volumetricFog) {
      let vfApplied = false;
      if (typeof handle.stage.setVolumetricFogOptions === 'function') {
        handle.stage.setVolumetricFogOptions(st.volumetricFog);
        vfApplied = true;
      }
      if (st.volumetricFog.enabled !== undefined) {
        if (typeof handle.stage.setVolumetricFogEnabled === 'function') {
          handle.stage.setVolumetricFogEnabled(st.volumetricFog.enabled);
          vfApplied = true;
        } else {
          warnings.push('stage.setVolumetricFogEnabled is not supported on this stage.');
        }
      }
      if (vfApplied) {
        if (state) {
          const prevVf =
            typeof state.volumetricFog === 'object' && state.volumetricFog !== null
              ? state.volumetricFog
              : typeof state.baseSpec.stage?.volumetricFog === 'object' &&
                  state.baseSpec.stage.volumetricFog !== null
                ? state.baseSpec.stage.volumetricFog
                : {};
          const mergedVf: Record<string, unknown> = { ...prevVf, ...st.volumetricFog };
          if (st.volumetricFog.color !== undefined) {
            mergedVf.color = `#${new THREE.Color(st.volumetricFog.color).getHexString()}`;
          }
          if (st.volumetricFog.scatterColor !== undefined) {
            mergedVf.scatterColor = `#${new THREE.Color(st.volumetricFog.scatterColor).getHexString()}`;
          }
          state.volumetricFog = mergedVf as SceneStageSpec['volumetricFog'];
        }
        applied.push('stage.volumetricFog');
      } else if (st.volumetricFog.enabled === undefined) {
        warnings.push('stage.setVolumetricFogOptions is not supported on this stage.');
      }
    }

    if (st.gtao !== undefined) {
      if (typeof handle.stage.setGtaoEnabled === 'function') {
        handle.stage.setGtaoEnabled(st.gtao);
        if (state) {
          state.gtao = st.gtao;
        }
        applied.push('stage.gtao');
      } else {
        warnings.push('stage.setGtaoEnabled is not supported on this stage.');
      }
    }

    if (st.background !== undefined) {
      handle.stage.scene.background = st.background ? new THREE.Color(st.background) : null;
      applied.push('stage.background');
    }
  }

  // 2. Physical Sky
  if (patch.sky) {
    if (!handle.sky) {
      warnings.push('No PhysicalSky attached to this scene.');
    } else {
      if (patch.sky.time !== undefined && Number.isFinite(patch.sky.time)) {
        handle.sky.setTime(
          patch.sky.time,
          patch.sky.immediateIbl ? { immediateIbl: true } : undefined,
        );
        applied.push('sky.time');
      }
      if (patch.sky.clouds !== undefined) {
        handle.sky.setClouds(patch.sky.clouds);
        if (state) {
          if (typeof patch.sky.clouds === 'boolean') {
            state.skyClouds = patch.sky.clouds;
          } else {
            const prevClouds =
              typeof state.skyClouds === 'object' && state.skyClouds !== null
                ? state.skyClouds
                : typeof state.baseSpec.sky?.clouds === 'object' &&
                    state.baseSpec.sky.clouds !== null
                  ? state.baseSpec.sky.clouds
                  : {};
            const mergedClouds: Record<string, unknown> = { ...prevClouds, ...patch.sky.clouds };
            if (patch.sky.clouds.tint !== undefined) {
              mergedClouds.tint = `#${new THREE.Color(patch.sky.clouds.tint).getHexString()}`;
            }
            if (patch.sky.clouds.shadowColor !== undefined) {
              mergedClouds.shadowColor = `#${new THREE.Color(patch.sky.clouds.shadowColor).getHexString()}`;
            }
            state.skyClouds = mergedClouds as SceneSkySpec['clouds'];
          }
        }
        applied.push('sky.clouds');
      }
      if (patch.sky.sunlineY !== undefined) {
        handle.sky.setSunline(patch.sky.sunlineY, patch.sky.sunlineSoftness);
        if (state) {
          state.skySunlineY = patch.sky.sunlineY;
          if (patch.sky.sunlineSoftness !== undefined && Number.isFinite(patch.sky.sunlineSoftness)) {
            state.skySunlineSoftness = Math.max(0.5, patch.sky.sunlineSoftness);
          }
        }
        applied.push('sky.sunline');
      }
      if (patch.sky.artDirection) {
        handle.sky.applyArtDirection(patch.sky.artDirection);
        if (state) {
          const prev = state.skyArtDirection ?? {};
          state.skyArtDirection = {
            ...(prev.sun || patch.sky.artDirection.sun
              ? { sun: { ...(prev.sun ?? {}), ...(patch.sky.artDirection.sun ?? {}) } }
              : {}),
            ...(prev.fill || patch.sky.artDirection.fill
              ? { fill: { ...(prev.fill ?? {}), ...(patch.sky.artDirection.fill ?? {}) } }
              : {}),
            ...(prev.fog || patch.sky.artDirection.fog
              ? { fog: { ...(prev.fog ?? {}), ...(patch.sky.artDirection.fog ?? {}) } }
              : {}),
          };
        }
        applied.push('sky.artDirection');
      }
    }
  }

  // 3. Coupled Rig
  if (patch.rig) {
    if (!handle.rig) {
      warnings.push('No CoupledRig attached to this scene.');
    } else {
      const nextAz = patch.rig.sunAzimuthDeg ?? state?.rigAzimuthDeg ?? 38;
      const nextEl = patch.rig.sunElevationDeg ?? state?.rigElevationDeg ?? 18;
      handle.rig.setSunAngles(nextAz, nextEl);
      if (state) {
        state.rigAzimuthDeg = nextAz;
        state.rigElevationDeg = nextEl;
      }
      applied.push('rig.sunAngles');
    }
  }

  // 4. Camera
  if (patch.camera) {
    const cam = handle.stage.camera;
    if (patch.camera.position) {
      cam.position.set(
        patch.camera.position[0],
        patch.camera.position[1],
        patch.camera.position[2],
      );
      applied.push('camera.position');
    }
    if (patch.camera.target) {
      handle.cameraTarget.set(
        patch.camera.target[0],
        patch.camera.target[1],
        patch.camera.target[2],
      );
      applied.push('camera.target');
    }
    if (patch.camera.position || patch.camera.target) {
      cam.lookAt(handle.cameraTarget);
    }
    if (patch.camera.fov !== undefined && Number.isFinite(patch.camera.fov)) {
      cam.fov = THREE.MathUtils.clamp(patch.camera.fov, 10, 120);
      cam.updateProjectionMatrix();
      applied.push('camera.fov');
    }
    cam.updateMatrixWorld();
  }

  // 5. Materials
  if (patch.materials) {
    for (const [matName, matDelta] of Object.entries(patch.materials)) {
      let targetMat = handle.materials.get(matName);
      if (!targetMat) {
        handle.stage.scene.traverse((obj) => {
          if (targetMat) return;
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const candidate of mats) {
            if (candidate && candidate.name === matName) {
              targetMat = candidate;
              break;
            }
          }
        });
      }
      if (!targetMat) {
        warnings.push(`Material "${matName}" not found.`);
        continue;
      }
      const changed = applyMaterialPropsToMaterial(targetMat, matDelta);
      for (const field of changed) {
        applied.push(`materials.${matName}.${field}`);
      }
    }
  }

  // 6. Entities
  if (patch.entities) {
    for (const [entName, entDelta] of Object.entries(patch.entities)) {
      const obj = handle.entities.get(entName) ?? handle.stage.scene.getObjectByName(entName);
      if (!obj) {
        warnings.push(`Entity "${entName}" not found.`);
        continue;
      }

      if (entDelta.position) {
        obj.position.set(entDelta.position[0], entDelta.position[1], entDelta.position[2]);
        applied.push(`entities.${entName}.position`);
      }
      if (entDelta.rotation) {
        obj.rotation.set(entDelta.rotation[0], entDelta.rotation[1], entDelta.rotation[2]);
        applied.push(`entities.${entName}.rotation`);
      }
      if (entDelta.scale !== undefined) {
        if (typeof entDelta.scale === 'number') {
          obj.scale.setScalar(entDelta.scale);
        } else {
          obj.scale.set(entDelta.scale[0], entDelta.scale[1], entDelta.scale[2]);
        }
        applied.push(`entities.${entName}.scale`);
      }
      if (entDelta.visible !== undefined) {
        obj.visible = entDelta.visible;
        applied.push(`entities.${entName}.visible`);
      }
      if (entDelta.materialRef !== undefined) {
        const nextMat = handle.materials.get(entDelta.materialRef);
        if (nextMat) {
          assignMaterialToEntity(obj, nextMat);
          state?.entityMaterialRefs.set(entName, entDelta.materialRef);
          applied.push(`entities.${entName}.materialRef`);
        } else {
          warnings.push(`Material "${entDelta.materialRef}" not found for entity "${entName}".`);
        }
      }
      obj.updateMatrixWorld(true);
    }
  }

  return { applied, warnings };
}

function serializeEntityTree(
  specs: SceneEntitySpec[],
  entities: Map<string, THREE.Object3D>,
  scene: THREE.Scene,
  patchedMaterialRefs?: Map<string, string>,
): SceneEntitySpec[] {
  return specs.map((spec) => {
    const out = cloneJson(spec);
    const obj = entities.get(spec.name) ?? scene.getObjectByName(spec.name);
    if (obj) {
      out.position = [round4(obj.position.x), round4(obj.position.y), round4(obj.position.z)];
      out.rotation = [round4(obj.rotation.x), round4(obj.rotation.y), round4(obj.rotation.z)];
      out.scale = [round4(obj.scale.x), round4(obj.scale.y), round4(obj.scale.z)];
      out.visible = obj.visible;
    }
    const patchedRef = patchedMaterialRefs?.get(spec.name);
    if (patchedRef !== undefined) {
      out.materialRef = patchedRef;
      delete out.material;
    }
    if (spec.children && spec.children.length > 0) {
      out.children = serializeEntityTree(spec.children, entities, scene, patchedMaterialRefs);
    }
    return out;
  });
}

/**
 * Serializes a live `BuiltSceneHandle` back into a clean JSON-serializable `StageblockSceneSpec`
 * reflecting all live edits made via `applyScenePatch` or direct scene mutations.
 */
export function serializeSceneSpec(handle: BuiltSceneHandle): StageblockSceneSpec {
  const state = INTERNAL_STATE.get(handle);
  const out = cloneJson(state?.baseSpec ?? handle.spec);
  out.version = 1;

  // Stage live values
  const nextStage: SceneStageSpec = { ...(out.stage ?? {}) };
  nextStage.exposure = round4(handle.stage.renderer.toneMappingExposure ?? nextStage.exposure ?? 1.0);
  if (handle.stage.bloomPass) {
    nextStage.bloom = true;
    nextStage.bloomStrength = round4(handle.stage.bloomPass.strength);
    nextStage.bloomThreshold = round4(handle.stage.bloomPass.threshold);
    nextStage.bloomRadius = round4(handle.stage.bloomPass.radius);
  }
  if (state?.lutPreset) {
    nextStage.lut = {
      enabled: state.lutIntensity > 0,
      preset: state.lutPreset,
      intensity: round4(state.lutIntensity),
    };
  } else if (state && state.lutPreset === null && nextStage.lut !== undefined) {
    nextStage.lut = false;
  }

  if (state?.dof !== undefined) {
    nextStage.dof = cloneJson(state.dof);
  }
  if (state?.motionBlur !== undefined) {
    nextStage.motionBlur = cloneJson(state.motionBlur);
  }
  if (state?.volumetricFog !== undefined) {
    nextStage.volumetricFog = cloneJson(state.volumetricFog);
  }
  if (state?.gtao !== undefined) {
    nextStage.gtao = state.gtao;
  }

  const u = handle.stage.gradePass?.uniforms;
  if (u && typeof u.uGrain?.value === 'number') {
    const opticalOut: Exclude<SceneStageSpec['optical'], boolean | undefined> = {
      grain: round4(u.uGrain.value as number),
      vignette: round4(u.uVignette.value as number),
      chroma: round4(u.uChroma.value as number),
      saturation: round4(u.uSaturation.value as number),
      vibrance: round4(u.uVibrance.value as number),
      contrast: round4(u.uContrast.value as number),
      warmth: round4(u.uWarmth.value as number),
      halation: round4(u.uHalation.value as number),
      splitToneStrength: round4(u.uSplitToneStrength.value as number),
    };
    if (u.uShadowTint?.value instanceof THREE.Color) {
      opticalOut.shadowTint = `#${u.uShadowTint.value.getHexString()}`;
    }
    if (u.uHighlightTint?.value instanceof THREE.Color) {
      opticalOut.highlightTint = `#${u.uHighlightTint.value.getHexString()}`;
    }
    if (typeof u.uSharpen?.value === 'number') {
      opticalOut.sharpen = round4(u.uSharpen.value as number);
    }
    if (typeof u.uAnamorphic?.value === 'number') {
      opticalOut.anamorphic = round4(u.uAnamorphic.value as number);
    }
    if (u.uAnamorphicTint?.value instanceof THREE.Color) {
      opticalOut.anamorphicTint = `#${u.uAnamorphicTint.value.getHexString()}`;
    }
    nextStage.optical = opticalOut;
  }
  if (handle.stage.scene.background instanceof THREE.Color) {
    nextStage.background = `#${handle.stage.scene.background.getHexString()}`;
  } else if (handle.stage.scene.background === null) {
    delete nextStage.background;
  }
  out.stage = nextStage;

  // Sky / Rig live values
  if (handle.sky) {
    out.sky = {
      ...(out.sky ?? {}),
      time: round4(handle.sky.getTime()),
      ...(state?.skyClouds !== undefined ? { clouds: cloneJson(state.skyClouds) } : {}),
      ...(state?.skySunlineY !== undefined ? { sunlineY: state.skySunlineY } : {}),
      ...(state?.skySunlineSoftness !== undefined
        ? { sunlineSoftness: state.skySunlineSoftness }
        : {}),
      ...(state?.skyArtDirection !== undefined
        ? { artDirection: cloneJson(state.skyArtDirection) }
        : {}),
    };
  } else if (handle.rig && state) {
    out.rig = {
      ...(out.rig ?? {}),
      sunAzimuthDeg: round4(state.rigAzimuthDeg),
      sunElevationDeg: round4(state.rigElevationDeg),
    };
  }

  // Camera live pose
  const cam = handle.stage.camera;
  out.camera = {
    position: [round4(cam.position.x), round4(cam.position.y), round4(cam.position.z)],
    target: [
      round4(handle.cameraTarget.x),
      round4(handle.cameraTarget.y),
      round4(handle.cameraTarget.z),
    ],
    fov: round4(cam.fov),
    near: round4(cam.near),
    far: round4(cam.far),
  };

  // Materials live values
  if (handle.materials.size > 0) {
    const nextMats: Record<string, SceneMaterialSpec> = { ...(out.materials ?? {}) };
    for (const [matName, mat] of handle.materials.entries()) {
      const std = mat as THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>;
      const entry: SceneMaterialSpec = { ...(nextMats[matName] ?? {}) };
      if (std.color instanceof THREE.Color) {
        entry.color = `#${std.color.getHexString()}`;
      }
      if (typeof std.roughness === 'number') {
        entry.roughness = round4(std.roughness);
      }
      if (typeof std.metalness === 'number') {
        entry.metalness = round4(std.metalness);
      }
      if (std.emissive instanceof THREE.Color) {
        if (std.emissive.getHex() !== 0 && (std.emissiveIntensity ?? 1) > 0) {
          entry.emissive = `#${std.emissive.getHexString()}`;
          if (typeof std.emissiveIntensity === 'number') {
            entry.emissiveIntensity = round4(std.emissiveIntensity);
          }
        } else {
          delete entry.emissive;
          delete entry.emissiveIntensity;
        }
      }
      if (mat.opacity < 1 || mat.transparent) {
        entry.opacity = round4(mat.opacity);
        entry.transparent = mat.transparent;
      } else {
        delete entry.opacity;
        delete entry.transparent;
      }
      if ('clearcoat' in std && typeof std.clearcoat === 'number') {
        if (std.clearcoat > 0) {
          entry.clearcoat = round4(std.clearcoat);
        } else {
          delete entry.clearcoat;
        }
      }
      nextMats[matName] = entry;
    }
    out.materials = nextMats;
  }

  // Entities live transforms, visibility & patched materialRefs
  out.entities = serializeEntityTree(
    out.entities,
    handle.entities,
    handle.stage.scene,
    state?.entityMaterialRefs,
  );

  return out;
}
