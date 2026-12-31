import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  applySurfaceWeathering,
  ensureAoMapChannel,
  type SurfaceWeatheringOptions,
} from './weathering';
import {
  createFoliageCards,
  type FoliageCardHandle,
  type FoliageCardOptions,
} from './foliage';

export type QualityProfile = 'web' | 'showcase' | 'cinema';

export const QUALITY_PROFILE_BUDGETS_MB: Record<QualityProfile, number> = {
  web: 4,
  showcase: 20,
  cinema: 60,
};

export interface QualityProfileSettings {
  profile: QualityProfile;
  budgetMB: number;
  maxTexSize: number;
  shadowMapSize: number;
  dprCap: number;
  msaaSamples: number;
  gtaoScale: number;
}

export type AssetTextureFormat = 'webp' | 'ktx2';
export type Ktx2Codec = 'etc1s' | 'uastc';
export type Ktx2Supercompression = 'basislz' | 'zstd' | 'none';

export interface AssetProfileVariant {
  files?: Partial<StageblockAssetManifest['files']>;
  totalBytes: number;
  resolution?: string;
  textureFormat?: AssetTextureFormat;
  ktx2?: {
    codec: Ktx2Codec;
    supercompression: Ktx2Supercompression;
    mipmaps: boolean;
  };
}

export interface StageblockAssetManifest {
  id: string;
  source:
    | 'polyhaven'
    | 'ambientcg'
    | 'sketchfab'
    | 'smithsonian'
    | 'eztree'
    | 'meshy'
    | 'tripo'
    | 'hunyuan3d'
    | 'local';
  type: 'model' | 'texture' | 'hdri' | 'card' | 'splat';
  license: 'CC0' | 'MIT' | 'custom';
  files: {
    glb?: string;
    hdri?: string;
    diffuse?: string;
    normal?: string;
    arm?: string;
    card?: string;
    splat?: string;
  };
  metrics: {
    totalBytes: number;
    triangles?: number;
    textures?: number;
    resolution?: string;
    splats?: number;
  };
  profile?: QualityProfile;
  textureFormat?: AssetTextureFormat;
  ktx2?: {
    codec: Ktx2Codec;
    supercompression: Ktx2Supercompression;
    mipmaps: boolean;
  };
  profiles?: Partial<Record<QualityProfile, AssetProfileVariant>>;
  splat?: {
    format: 'spz' | 'splat';
    count: number;
    shDegree: number;
    antialiased: boolean;
  };
  card?: {
    width: number;
    height: number;
    alphaTest: number;
    doubleSide: true;
    shadowMode: 'alphaTest';
    coveragePct: number;
    bleedPx: number;
  };
  decal?: {
    enabled: boolean;
    nonTiling: boolean;
    hasAlpha: boolean;
    alphaTest: number;
    coveragePct: number;
    wrapMode: 'clamp' | 'repeat';
  };
  bounds?: {
    size: [number, number, number];
    min: [number, number, number];
    max: [number, number, number];
  };
  anchors?: {
    bottomCenter: [number, number, number];
    topCenter: [number, number, number];
    front: [number, number, number];
    back: [number, number, number];
  };
  warnings?: string[];
}

export interface PhysicalMaterialOptions {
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
  iridescenceThicknessRange?: [number, number];
  specularIntensity?: number;
  specularColor?: THREE.ColorRepresentation;
  envMapIntensity?: number;
}

export interface LoadPbrMaterialOptions {
  /** Base color tint multiplier (default `#ffffff`). */
  color?: THREE.ColorRepresentation;
  /** UV repeat factor as scalar or `[repeatX, repeatY]` (default `1`). */
  repeat?: number | [number, number];
  /** Normal map intensity scalar or `[x, y]` (default `1.0`). */
  normalScale?: number | [number, number];
  /** Ambient occlusion intensity when ARM map is present (default `0.9`). */
  aoMapIntensity?: number;
  /** UV channel for `aoMap` (default `0` so procedural geometries without `uv1` sample ARM AO). */
  aoChannel?: 0 | 1;
  /** Roughness factor (defaults to `1.0` when ARM map is present, `0.8` otherwise). */
  roughness?: number;
  /** Metalness factor (defaults to `1.0` when ARM map is wired to `metalnessMap` so metallic ARM maps aren't multiplied to zero; `0.0` when no ARM map exists). */
  metalness?: number;
  /** Wire ARM blue channel to `metalnessMap` (default `true` when ARM file exists). */
  useMetalnessMap?: boolean;
  /** Texture anisotropy (e.g. `4` or `8`). */
  anisotropy?: number;
  /** Material face culling side (default `THREE.FrontSide`). */
  side?: THREE.Side;
  /** Enable alpha blending (defaults to `true` when `manifest.decal?.hasAlpha` is set). */
  transparent?: boolean;
  /** Alpha cutout discard threshold in `[0, 1]` (defaults to `manifest.decal.alphaTest` when `manifest.decal?.hasAlpha` is set). */
  alphaTest?: number;
  /** Write depth buffer (defaults to `false` when `manifest.decal?.hasAlpha` is set). */
  depthWrite?: boolean;
  /** Enable polygon offset to prevent coplanar z-fighting on decals (defaults to `true` when `manifest.decal?.hasAlpha` is set). */
  polygonOffset?: boolean;
  /** Polygon offset factor (defaults to `-1` when `manifest.decal?.hasAlpha` is set). */
  polygonOffsetFactor?: number;
  /** Polygon offset units (defaults to `-1` when `manifest.decal?.hasAlpha` is set). */
  polygonOffsetUnits?: number;
  /** Upgrade to `THREE.MeshPhysicalMaterial` for clearcoat, transmission, sheen, iridescence, or glass/candy/jade surfaces. */
  physical?: boolean | PhysicalMaterialOptions;
  /** Optional `applySurfaceWeathering` configuration applied automatically after map wiring. */
  weathering?: SurfaceWeatheringOptions;
  /** Optional shared `THREE.TextureLoader` instance. */
  textureLoader?: THREE.TextureLoader;
  /** Optional target quality profile selecting `manifest.profiles[profile].files` when present. */
  profile?: QualityProfile;
  /** Optional `KTX2Loader` instance for `.ktx2` textures. */
  ktx2Loader?: KTX2Loader;
  /** Optional `WebGLRenderer` used to lazily initialize a shared `KTX2Loader`. */
  renderer?: THREE.WebGLRenderer;
  /** Optional Basis transcoder path prefix (default `'./basis/'`). */
  transcoderPath?: string;
}

export interface LoadedPbrMaterial {
  material: THREE.MeshStandardMaterial;
  /** Populated when `opts.physical` is enabled (references the same instance as `material`). */
  physicalMaterial?: THREE.MeshPhysicalMaterial;
  textures: {
    diffuse?: THREE.Texture;
    normal?: THREE.Texture;
    arm?: THREE.Texture;
  };
  manifest: StageblockAssetManifest;
  dispose(): void;
}

export type LoadFoliageCardOptions = Omit<FoliageCardOptions, 'texture'> & {
  /** Optional shared `THREE.TextureLoader` instance. */
  textureLoader?: THREE.TextureLoader;
  /** Optional target quality profile selecting `manifest.profiles[profile].files` when present. */
  profile?: QualityProfile;
  /** Optional `KTX2Loader` instance for `.ktx2` textures. */
  ktx2Loader?: KTX2Loader;
  /** Optional `WebGLRenderer` used to lazily initialize a shared `KTX2Loader`. */
  renderer?: THREE.WebGLRenderer;
  /** Optional Basis transcoder path prefix (default `'./basis/'`). */
  transcoderPath?: string;
};

export interface LoadedFoliageCard extends FoliageCardHandle {
  texture: THREE.Texture;
  manifest: StageblockAssetManifest;
}

export interface LoadModelOptions {
  /** Preferred shared `GLTFLoader` (e.g. `stage.gltfLoader` with Meshopt already wired). */
  gltfLoader?: GLTFLoader;
  /** Override root group name (default `manifest.id`). */
  name?: string;
  /** Enable `castShadow` on all loaded child meshes (default `true`). */
  castShadow?: boolean;
  /** Enable `receiveShadow` on all loaded child meshes (default `true`). */
  receiveShadow?: boolean;
  /** Optional Stageblock semantic role written to `object.userData.stageblock`. */
  role?: 'hero' | 'support' | 'prop' | 'foliage' | 'terrain' | 'water' | 'collider' | 'atmosphere';
  /** Optional collision hull shape written to `object.userData.stageblock`. */
  boundsShape?: 'box' | 'cylinder';
  /** Exclude model subtree from GTAO depth/normal prepass (for shader-clipped / cutaway meshes). */
  excludeFromGtao?: boolean;
  allowFloat?: boolean;
  allowOverlap?: boolean;
  /** Optional target quality profile selecting `manifest.profiles[profile].files` when present. */
  profile?: QualityProfile;
  /** Optional `KTX2Loader` instance for KTX2-compressed GLB textures. */
  ktx2Loader?: KTX2Loader;
  /** Optional `WebGLRenderer` used to lazily initialize a shared `KTX2Loader`. */
  renderer?: THREE.WebGLRenderer;
  /** Optional Basis transcoder path prefix (default `'./basis/'`). */
  transcoderPath?: string;
}

export interface LoadedModel {
  object: THREE.Group;
  gltf: GLTF;
  manifest: StageblockAssetManifest;
  bounds?: StageblockAssetManifest['bounds'];
  anchors?: StageblockAssetManifest['anchors'];
  dispose(): void;
}

let sharedTextureLoader: THREE.TextureLoader | null = null;
let sharedGltfLoader: GLTFLoader | null = null;

export function getQualityProfileSettings(profile: QualityProfile): QualityProfileSettings {
  switch (profile) {
    case 'web':
      return {
        profile: 'web',
        budgetMB: QUALITY_PROFILE_BUDGETS_MB.web,
        maxTexSize: 1024,
        shadowMapSize: 1024,
        dprCap: 1.5,
        msaaSamples: 2,
        gtaoScale: 0.5,
      };
    case 'showcase':
      return {
        profile: 'showcase',
        budgetMB: QUALITY_PROFILE_BUDGETS_MB.showcase,
        maxTexSize: 2048,
        shadowMapSize: 2048,
        dprCap: 2,
        msaaSamples: 4,
        gtaoScale: 0.5,
      };
    case 'cinema':
      return {
        profile: 'cinema',
        budgetMB: QUALITY_PROFILE_BUDGETS_MB.cinema,
        maxTexSize: 4096,
        shadowMapSize: 4096,
        dprCap: 2,
        msaaSamples: 4,
        gtaoScale: 1.0,
      };
    default:
      throw new Error(`[stageblock/assets] Unknown quality profile: "${String(profile)}"`);
  }
}

interface CachedKtx2Entry {
  loader: KTX2Loader;
  renderer: THREE.WebGLRenderer;
}

function isRendererContextAlive(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getDefaultKtx2Loader(
  renderer?: THREE.WebGLRenderer,
  transcoderPath = './basis/',
): KTX2Loader {
  const g = globalThis as Record<string, unknown>;
  const targetRenderer =
    renderer ?? (g.__BENCH_RENDERER__ as THREE.WebGLRenderer | undefined);
  let cache = g.__STAGEBLOCK_KTX2_LOADERS__ as Map<string, CachedKtx2Entry> | undefined;
  if (!(cache instanceof Map)) {
    cache = new Map<string, CachedKtx2Entry>();
    g.__STAGEBLOCK_KTX2_LOADERS__ = cache;
  }

  const cached = cache.get(transcoderPath);
  if (
    cached &&
    (!targetRenderer || cached.renderer === targetRenderer) &&
    isRendererContextAlive(cached.renderer)
  ) {
    return cached.loader;
  }
  if (cached) {
    try {
      cached.loader.dispose();
    } catch {
      // Ignore disposal errors on stale context
    }
    cache.delete(transcoderPath);
  }

  if (!targetRenderer) {
    const legacy = g.__STAGEBLOCK_KTX2_LOADER__ as KTX2Loader | undefined;
    if (legacy && transcoderPath === './basis/') {
      return legacy;
    }
    throw new Error(
      '[stageblock/assets] Loading .ktx2 textures requires a KTX2Loader (pass opts.ktx2Loader, opts.renderer, or call createStage()).',
    );
  }

  const loader = new KTX2Loader();
  loader.setTranscoderPath(transcoderPath);
  loader.detectSupport(targetRenderer);
  cache.set(transcoderPath, { loader, renderer: targetRenderer });
  g.__STAGEBLOCK_KTX2_LOADER__ = loader;
  return loader;
}

export async function loadKtx2Texture(
  url: string,
  opts: {
    ktx2Loader?: KTX2Loader;
    renderer?: THREE.WebGLRenderer;
    transcoderPath?: string;
    colorSpace?: THREE.ColorSpace;
    repeat?: number | [number, number];
    wrapMode?: THREE.Wrapping;
    anisotropy?: number;
  } = {},
): Promise<THREE.Texture> {
  const loader =
    opts.ktx2Loader ?? getDefaultKtx2Loader(opts.renderer, opts.transcoderPath);
  const tex = await loader.loadAsync(url);
  const repeat: [number, number] = Array.isArray(opts.repeat)
    ? [opts.repeat[0], opts.repeat[1]]
    : [opts.repeat ?? 1, opts.repeat ?? 1];
  return configurePbrTexture(
    tex,
    opts.colorSpace ?? THREE.SRGBColorSpace,
    repeat,
    opts.anisotropy,
    opts.wrapMode ?? THREE.RepeatWrapping,
  );
}

export function resolveManifestFiles(
  manifest: StageblockAssetManifest,
  profile?: QualityProfile,
): StageblockAssetManifest['files'] {
  if (profile && manifest.profiles?.[profile]?.files) {
    return {
      ...manifest.files,
      ...manifest.profiles[profile]!.files,
    };
  }
  return manifest.files;
}

function isKtx2Url(url: string): boolean {
  const clean = url.split('?')[0].split('#')[0].toLowerCase();
  return clean.endsWith('.ktx2');
}

async function loadTextureAuto(
  url: string,
  colorSpace: THREE.ColorSpace,
  repeat: [number, number],
  wrapMode: THREE.Wrapping,
  opts: {
    textureLoader?: THREE.TextureLoader;
    ktx2Loader?: KTX2Loader;
    renderer?: THREE.WebGLRenderer;
    transcoderPath?: string;
    anisotropy?: number;
  },
): Promise<THREE.Texture> {
  if (isKtx2Url(url)) {
    return loadKtx2Texture(url, {
      ktx2Loader: opts.ktx2Loader,
      renderer: opts.renderer,
      transcoderPath: opts.transcoderPath,
      colorSpace,
      repeat,
      wrapMode,
      anisotropy: opts.anisotropy,
    });
  }
  const loader = opts.textureLoader ?? getDefaultTextureLoader();
  const tex = await loader.loadAsync(url);
  return configurePbrTexture(tex, colorSpace, repeat, opts.anisotropy, wrapMode);
}

function getDefaultTextureLoader(): THREE.TextureLoader {
  if (!sharedTextureLoader) {
    sharedTextureLoader = new THREE.TextureLoader();
  }
  return sharedTextureLoader;
}

function getDefaultGltfLoader(): GLTFLoader {
  if (!sharedGltfLoader) {
    sharedGltfLoader = new GLTFLoader();
    sharedGltfLoader.setMeshoptDecoder(MeshoptDecoder);
  }
  return sharedGltfLoader;
}

function getBaseHref(): string {
  const g = globalThis as unknown as { location?: { href?: string } };
  if (g.location && typeof g.location.href === 'string' && g.location.href.length > 0) {
    return g.location.href;
  }
  return 'http://localhost/';
}

export function resolveManifestRelativeUrl(manifestUrl: string, relativeFile: string): string {
  const resolvedManifest = new URL(manifestUrl, getBaseHref());
  return new URL(relativeFile, resolvedManifest).href;
}

/**
 * Fetches and parses a Stageblock `*.manifest.json` emitted by `fetch`, `ingest`,
 * `pack-pbr`, or `pack-card`, returning both the parsed manifest and its resolved URL.
 */
export async function loadAssetManifest(
  manifestUrl: string,
): Promise<{ manifest: StageblockAssetManifest; resolvedUrl: string }> {
  const resolvedUrl = new URL(manifestUrl, getBaseHref()).href;
  const response = await fetch(resolvedUrl);
  if (!response.ok) {
    throw new Error(
      `[stageblock/assets] Failed to fetch manifest "${manifestUrl}" (${response.status} ${response.statusText})`,
    );
  }
  const manifest = (await response.json()) as StageblockAssetManifest;
  if (!manifest || typeof manifest !== 'object' || !manifest.files) {
    throw new Error(`[stageblock/assets] Invalid Stageblock manifest at "${manifestUrl}"`);
  }
  return { manifest, resolvedUrl };
}

function configurePbrTexture(
  tex: THREE.Texture,
  colorSpace: THREE.ColorSpace,
  repeat: [number, number],
  anisotropy?: number,
  wrapMode: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.Texture {
  tex.colorSpace = colorSpace;
  tex.wrapS = wrapMode;
  tex.wrapT = wrapMode;
  tex.repeat.set(repeat[0], repeat[1]);
  if (anisotropy !== undefined && anisotropy > 0) {
    tex.anisotropy = anisotropy;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Loads a Stageblock PBR texture manifest (from `stageblock fetch --type texture` or
 * `stageblock pack-pbr`), wires `SRGBColorSpace` diffuse + linear OpenGL normal + packed ARM
 * channels (`aoMap`, `roughnessMap`, `metalnessMap`), ensures `aoChannel: 0`, and optionally
 * layers `applySurfaceWeathering`.
 */
export async function loadPbrMaterial(
  manifestUrl: string,
  opts: LoadPbrMaterialOptions = {},
): Promise<LoadedPbrMaterial> {
  const { manifest, resolvedUrl } = await loadAssetManifest(manifestUrl);
  if (manifest.type !== 'texture') {
    throw new Error(
      `[stageblock/assets] Expected texture manifest at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }

  const files = resolveManifestFiles(manifest, opts.profile);
  const repeat: [number, number] = Array.isArray(opts.repeat)
    ? [opts.repeat[0], opts.repeat[1]]
    : [opts.repeat ?? 1, opts.repeat ?? 1];
  const wrapMode: THREE.Wrapping =
    manifest.decal?.nonTiling || manifest.decal?.wrapMode === 'clamp'
      ? THREE.ClampToEdgeWrapping
      : THREE.RepeatWrapping;

  const settled = await Promise.allSettled([
    files.diffuse
      ? loadTextureAuto(
          resolveManifestRelativeUrl(resolvedUrl, files.diffuse),
          THREE.SRGBColorSpace,
          repeat,
          wrapMode,
          opts,
        )
      : Promise.resolve(undefined),
    files.normal
      ? loadTextureAuto(
          resolveManifestRelativeUrl(resolvedUrl, files.normal),
          THREE.NoColorSpace,
          repeat,
          wrapMode,
          opts,
        )
      : Promise.resolve(undefined),
    files.arm
      ? loadTextureAuto(
          resolveManifestRelativeUrl(resolvedUrl, files.arm),
          THREE.NoColorSpace,
          repeat,
          wrapMode,
          opts,
        )
      : Promise.resolve(undefined),
  ]);

  let firstRejection: unknown = null;
  let hasRejection = false;
  for (const r of settled) {
    if (r.status === 'rejected' && !hasRejection) {
      hasRejection = true;
      firstRejection = r.reason;
    }
  }
  if (hasRejection) {
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) {
        r.value.dispose();
      }
    }
    throw firstRejection;
  }

  const diffuse = settled[0].status === 'fulfilled' ? settled[0].value : undefined;
  const normal = settled[1].status === 'fulfilled' ? settled[1].value : undefined;
  const arm = settled[2].status === 'fulfilled' ? settled[2].value : undefined;

  const useMetalnessMap = Boolean(arm) && opts.useMetalnessMap !== false;
  const normalScaleVec = Array.isArray(opts.normalScale)
    ? new THREE.Vector2(opts.normalScale[0], opts.normalScale[1])
    : new THREE.Vector2(opts.normalScale ?? 1.0, opts.normalScale ?? 1.0);

  const isAlphaDecal = Boolean(manifest.decal?.hasAlpha);
  const transparent = opts.transparent ?? (isAlphaDecal ? true : undefined);
  const alphaTest = opts.alphaTest ?? (isAlphaDecal ? manifest.decal!.alphaTest : undefined);
  const depthWrite = opts.depthWrite ?? (isAlphaDecal ? false : undefined);
  const polygonOffset = opts.polygonOffset ?? (isAlphaDecal ? true : undefined);
  const polygonOffsetFactor = opts.polygonOffsetFactor ?? (isAlphaDecal ? -1 : undefined);
  const polygonOffsetUnits = opts.polygonOffsetUnits ?? (isAlphaDecal ? -1 : undefined);

  const baseParams: THREE.MeshStandardMaterialParameters = {
    name: manifest.id,
    color: opts.color !== undefined ? new THREE.Color(opts.color) : new THREE.Color('#ffffff'),
    map: diffuse ?? null,
    normalMap: normal ?? null,
    normalScale: normalScaleVec,
    aoMap: arm ?? null,
    aoMapIntensity: opts.aoMapIntensity ?? 0.9,
    roughnessMap: arm ?? null,
    roughness: opts.roughness ?? (arm ? 1.0 : 0.8),
    metalnessMap: useMetalnessMap ? (arm ?? null) : null,
    metalness: opts.metalness ?? (useMetalnessMap ? 1.0 : 0.0),
    side: opts.side ?? THREE.FrontSide,
    ...(transparent !== undefined ? { transparent } : {}),
    ...(alphaTest !== undefined ? { alphaTest } : {}),
    ...(depthWrite !== undefined ? { depthWrite } : {}),
    ...(polygonOffset !== undefined ? { polygonOffset } : {}),
    ...(polygonOffsetFactor !== undefined ? { polygonOffsetFactor } : {}),
    ...(polygonOffsetUnits !== undefined ? { polygonOffsetUnits } : {}),
  };

  let material: THREE.MeshStandardMaterial;
  let physicalMaterial: THREE.MeshPhysicalMaterial | undefined;

  if (opts.physical) {
    const pCfg: PhysicalMaterialOptions = typeof opts.physical === 'object' ? opts.physical : {};
    const physParams: THREE.MeshPhysicalMaterialParameters = {
      ...baseParams,
      ...(pCfg.clearcoat !== undefined ? { clearcoat: pCfg.clearcoat } : {}),
      ...(pCfg.clearcoatRoughness !== undefined
        ? { clearcoatRoughness: pCfg.clearcoatRoughness }
        : {}),
      ...(pCfg.transmission !== undefined ? { transmission: pCfg.transmission } : {}),
      ...(pCfg.thickness !== undefined ? { thickness: pCfg.thickness } : {}),
      ...(pCfg.ior !== undefined ? { ior: pCfg.ior } : {}),
      ...(pCfg.attenuationColor !== undefined
        ? { attenuationColor: new THREE.Color(pCfg.attenuationColor) }
        : {}),
      ...(pCfg.attenuationDistance !== undefined
        ? { attenuationDistance: pCfg.attenuationDistance }
        : {}),
      ...(pCfg.sheen !== undefined ? { sheen: pCfg.sheen } : {}),
      ...(pCfg.sheenRoughness !== undefined ? { sheenRoughness: pCfg.sheenRoughness } : {}),
      ...(pCfg.sheenColor !== undefined ? { sheenColor: new THREE.Color(pCfg.sheenColor) } : {}),
      ...(pCfg.iridescence !== undefined ? { iridescence: pCfg.iridescence } : {}),
      ...(pCfg.iridescenceIOR !== undefined ? { iridescenceIOR: pCfg.iridescenceIOR } : {}),
      ...(pCfg.iridescenceThicknessRange !== undefined
        ? { iridescenceThicknessRange: pCfg.iridescenceThicknessRange }
        : {}),
      ...(pCfg.specularIntensity !== undefined
        ? { specularIntensity: pCfg.specularIntensity }
        : {}),
      ...(pCfg.specularColor !== undefined
        ? { specularColor: new THREE.Color(pCfg.specularColor) }
        : {}),
      ...(pCfg.envMapIntensity !== undefined ? { envMapIntensity: pCfg.envMapIntensity } : {}),
    };
    physicalMaterial = new THREE.MeshPhysicalMaterial(physParams);
    material = physicalMaterial;
  } else {
    material = new THREE.MeshStandardMaterial(baseParams);
  }

  if (arm) {
    ensureAoMapChannel(material, undefined, opts.aoChannel ?? 0);
  }

  if (opts.weathering) {
    applySurfaceWeathering(material, {
      ...opts.weathering,
      aoChannel: opts.weathering.aoChannel ?? opts.aoChannel ?? 0,
    });
  }

  return {
    material,
    ...(physicalMaterial ? { physicalMaterial } : {}),
    textures: { diffuse, normal, arm },
    manifest,
    dispose() {
      material.dispose();
      diffuse?.dispose();
      normal?.dispose();
      arm?.dispose();
    },
  };
}

/**
 * Loads a Stageblock alpha-card manifest (from `stageblock pack-card`) and constructs
 * a wind-swaying cutout foliage card cluster with synchronized `customDepthMaterial`.
 */
export async function loadFoliageCard(
  manifestUrl: string,
  opts: LoadFoliageCardOptions = {},
): Promise<LoadedFoliageCard> {
  const { manifest, resolvedUrl } = await loadAssetManifest(manifestUrl);
  const files = resolveManifestFiles(manifest, opts.profile);
  if (manifest.type !== 'card' || !files.card) {
    throw new Error(
      `[stageblock/assets] Expected card manifest with files.card at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }

  const texture = await loadTextureAuto(
    resolveManifestRelativeUrl(resolvedUrl, files.card),
    THREE.SRGBColorSpace,
    [1, 1],
    THREE.ClampToEdgeWrapping,
    opts,
  );

  const {
    textureLoader: _ignoredLoader,
    profile: _ignoredProfile,
    ktx2Loader: _ignoredKtx2,
    renderer: _ignoredRenderer,
    transcoderPath: _ignoredTranscoder,
    ...cardOpts
  } = opts;
  const handle = createFoliageCards({
    ...cardOpts,
    texture,
    alphaTest: opts.alphaTest ?? manifest.card?.alphaTest ?? 0.45,
  });
  handle.mesh.name = manifest.id;

  const baseDispose = handle.dispose.bind(handle);
  return {
    ...handle,
    texture,
    manifest,
    dispose() {
      baseDispose();
      texture.dispose();
    },
  };
}

/**
 * Loads a Stageblock Meshopt GLB model manifest (from `stageblock fetch --type model`
 * or `stageblock ingest`), applies shadow flags, and populates `userData.stageblock.anchors`.
 */
export async function loadModel(
  manifestUrl: string,
  opts: LoadModelOptions = {},
): Promise<LoadedModel> {
  const { manifest, resolvedUrl } = await loadAssetManifest(manifestUrl);
  const files = resolveManifestFiles(manifest, opts.profile);
  if (manifest.type !== 'model' || !files.glb) {
    throw new Error(
      `[stageblock/assets] Expected model manifest with files.glb at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }

  const loader = opts.gltfLoader ?? getDefaultGltfLoader();
  const g = globalThis as Record<string, unknown>;
  const ktx2 =
    opts.ktx2Loader ??
    (g.__STAGEBLOCK_KTX2_LOADER__ as KTX2Loader | undefined) ??
    (opts.renderer || g.__BENCH_RENDERER__
      ? getDefaultKtx2Loader(opts.renderer, opts.transcoderPath)
      : undefined);
  if (ktx2) {
    loader.setKTX2Loader(ktx2);
  }

  const glbUrl = resolveManifestRelativeUrl(resolvedUrl, files.glb);
  const gltf = await loader.loadAsync(glbUrl);
  const object = gltf.scene;
  object.name = opts.name ?? manifest.id;

  const castShadow = opts.castShadow ?? true;
  const receiveShadow = opts.receiveShadow ?? true;
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = castShadow;
      child.receiveShadow = receiveShadow;
    }
  });

  const existingMeta =
    (object.userData?.stageblock as Record<string, unknown> | undefined) ?? {};
  const nextMeta: Record<string, unknown> = {
    ...existingMeta,
    ...(opts.role !== undefined ? { role: opts.role } : {}),
    ...(opts.boundsShape !== undefined ? { boundsShape: opts.boundsShape } : {}),
    ...(opts.excludeFromGtao !== undefined ? { excludeFromGtao: opts.excludeFromGtao } : {}),
    ...(opts.allowFloat !== undefined ? { allowFloat: opts.allowFloat } : {}),
    ...(opts.allowOverlap !== undefined ? { allowOverlap: opts.allowOverlap } : {}),
  };
  if (manifest.anchors) {
    const prevAnchors = (existingMeta.anchors as Record<string, [number, number, number]> | undefined) ?? {};
    nextMeta.anchors = { ...prevAnchors, ...manifest.anchors };
  }
  if (Object.keys(nextMeta).length > 0) {
    object.userData.stageblock = nextMeta;
  }

  return {
    object,
    gltf,
    manifest,
    bounds: manifest.bounds,
    anchors: manifest.anchors,
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      const disposedTex = new Set<THREE.Texture>();

      object.traverse((child) => {
        const renderable = child as THREE.Mesh | THREE.Line | THREE.Points;
        if (
          !(renderable as THREE.Mesh).isMesh &&
          !(renderable as THREE.Line).isLine &&
          !(renderable as THREE.Points).isPoints
        ) {
          return;
        }
        if (renderable.geometry && !disposedGeos.has(renderable.geometry)) {
          disposedGeos.add(renderable.geometry);
          renderable.geometry.dispose();
        }
        const mats = Array.isArray(renderable.material)
          ? renderable.material
          : [renderable.material];
        for (const mat of mats) {
          if (!mat || disposedMats.has(mat)) continue;
          disposedMats.add(mat);
          for (const val of Object.values(mat)) {
            if (val && (val as THREE.Texture).isTexture && !disposedTex.has(val as THREE.Texture)) {
              disposedTex.add(val as THREE.Texture);
              (val as THREE.Texture).dispose();
            }
          }
          mat.dispose();
        }
      });
    },
  };
}

/**
 * Resolves the HDRI file URL from a Stageblock HDRI manifest (from `stageblock fetch --type hdri`)
 * for passing straight into `createCoupledRig(stage, { hdriUrl })`.
 */
export async function resolveHdriUrl(
  manifestUrl: string,
  opts: { profile?: QualityProfile } = {},
): Promise<{ url: string; manifest: StageblockAssetManifest }> {
  const { manifest, resolvedUrl } = await loadAssetManifest(manifestUrl);
  const files = resolveManifestFiles(manifest, opts.profile);
  if (manifest.type !== 'hdri' || !files.hdri) {
    throw new Error(
      `[stageblock/assets] Expected hdri manifest with files.hdri at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }
  return {
    url: resolveManifestRelativeUrl(resolvedUrl, files.hdri),
    manifest,
  };
}
