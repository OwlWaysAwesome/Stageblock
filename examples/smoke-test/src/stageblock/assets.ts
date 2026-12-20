import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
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

export interface StageblockAssetManifest {
  id: string;
  source: 'polyhaven' | 'local';
  type: 'model' | 'texture' | 'hdri' | 'card' | 'splat';
  license: 'CC0' | 'custom';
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
  /** Upgrade to `THREE.MeshPhysicalMaterial` for clearcoat, transmission, sheen, iridescence, or glass/candy/jade surfaces. */
  physical?: boolean | PhysicalMaterialOptions;
  /** Optional `applySurfaceWeathering` configuration applied automatically after map wiring. */
  weathering?: SurfaceWeatheringOptions;
  /** Optional shared `THREE.TextureLoader` instance. */
  textureLoader?: THREE.TextureLoader;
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
): THREE.Texture {
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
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

  const loader = opts.textureLoader ?? getDefaultTextureLoader();
  const repeat: [number, number] = Array.isArray(opts.repeat)
    ? [opts.repeat[0], opts.repeat[1]]
    : [opts.repeat ?? 1, opts.repeat ?? 1];

  const [diffuse, normal, arm] = await Promise.all([
    manifest.files.diffuse
      ? loader
          .loadAsync(resolveManifestRelativeUrl(resolvedUrl, manifest.files.diffuse))
          .then((t) => configurePbrTexture(t, THREE.SRGBColorSpace, repeat, opts.anisotropy))
      : Promise.resolve(undefined),
    manifest.files.normal
      ? loader
          .loadAsync(resolveManifestRelativeUrl(resolvedUrl, manifest.files.normal))
          .then((t) => configurePbrTexture(t, THREE.NoColorSpace, repeat, opts.anisotropy))
      : Promise.resolve(undefined),
    manifest.files.arm
      ? loader
          .loadAsync(resolveManifestRelativeUrl(resolvedUrl, manifest.files.arm))
          .then((t) => configurePbrTexture(t, THREE.NoColorSpace, repeat, opts.anisotropy))
      : Promise.resolve(undefined),
  ]);

  const useMetalnessMap = Boolean(arm) && opts.useMetalnessMap !== false;
  const normalScaleVec = Array.isArray(opts.normalScale)
    ? new THREE.Vector2(opts.normalScale[0], opts.normalScale[1])
    : new THREE.Vector2(opts.normalScale ?? 1.0, opts.normalScale ?? 1.0);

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
  if (manifest.type !== 'card' || !manifest.files.card) {
    throw new Error(
      `[stageblock/assets] Expected card manifest with files.card at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }

  const loader = opts.textureLoader ?? getDefaultTextureLoader();
  const texture = await loader.loadAsync(
    resolveManifestRelativeUrl(resolvedUrl, manifest.files.card),
  );
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  const { textureLoader: _ignoredLoader, ...cardOpts } = opts;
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
  if (manifest.type !== 'model' || !manifest.files.glb) {
    throw new Error(
      `[stageblock/assets] Expected model manifest with files.glb at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }

  const loader = opts.gltfLoader ?? getDefaultGltfLoader();
  const glbUrl = resolveManifestRelativeUrl(resolvedUrl, manifest.files.glb);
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
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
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
): Promise<{ url: string; manifest: StageblockAssetManifest }> {
  const { manifest, resolvedUrl } = await loadAssetManifest(manifestUrl);
  if (manifest.type !== 'hdri' || !manifest.files.hdri) {
    throw new Error(
      `[stageblock/assets] Expected hdri manifest with files.hdri at "${manifestUrl}", got type "${manifest.type}"`,
    );
  }
  return {
    url: resolveManifestRelativeUrl(resolvedUrl, manifest.files.hdri),
    manifest,
  };
}
