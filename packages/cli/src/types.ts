export type AssetSource =
  | 'polyhaven'
  | 'ambientcg'
  | 'sketchfab'
  | 'smithsonian'
  | 'eztree'
  | 'meshy'
  | 'tripo'
  | 'hunyuan3d'
  | 'local';

export const ASSET_SOURCES: readonly AssetSource[] = [
  'polyhaven',
  'ambientcg',
  'sketchfab',
  'smithsonian',
  'eztree',
  'meshy',
  'tripo',
  'hunyuan3d',
  'local',
] as const;

export type FetchSource = 'polyhaven' | 'ambientcg' | 'sketchfab' | 'smithsonian' | 'eztree';

export const FETCH_SOURCES: readonly FetchSource[] = [
  'polyhaven',
  'ambientcg',
  'sketchfab',
  'smithsonian',
  'eztree',
] as const;

export type ModelProviderName = 'meshy' | 'tripo' | 'hunyuan3d';

export const MODEL_PROVIDERS: readonly ModelProviderName[] = [
  'meshy',
  'tripo',
  'hunyuan3d',
] as const;

export type PbrInferenceMode = 'auto' | 'remote' | 'local';
export type AssetType = 'model' | 'texture' | 'hdri';
export type ManifestAssetType = AssetType | 'card' | 'splat' | 'geo';
export type AssetLicense = 'CC0' | 'MIT' | 'custom';
export type MoodPreset =
  | 'golden-hour'
  | 'overcast-mist'
  | 'nocturnal-neon'
  | 'gallery-matte'
  | 'stylized-daylight'
  | 'studio-showcase';

export const MOOD_PRESETS: readonly MoodPreset[] = [
  'golden-hour',
  'overcast-mist',
  'nocturnal-neon',
  'gallery-matte',
  'stylized-daylight',
  'studio-showcase',
] as const;

export type QualityProfile = 'web' | 'showcase' | 'cinema';

export const QUALITY_PROFILES: readonly QualityProfile[] = [
  'web',
  'showcase',
  'cinema',
] as const;

export const PROFILE_BUDGET_MB: Record<QualityProfile, number> = {
  web: 4,
  showcase: 20,
  cinema: 60,
};

export type AssetTextureFormat = 'webp' | 'ktx2';
export type Ktx2Codec = 'etc1s' | 'uastc';
export type Ktx2Supercompression = 'basislz' | 'zstd' | 'none';

export interface AssetKtx2Info {
  codec: Ktx2Codec;
  supercompression: Ktx2Supercompression;
  mipmaps: boolean;
}

export interface AssetProfileVariant {
  files?: Partial<AssetManifest['files']>;
  totalBytes: number;
  resolution?: string;
  textureFormat?: AssetTextureFormat;
  ktx2?: AssetKtx2Info;
}

export const ASSET_TYPES: readonly AssetType[] = ['hdri', 'texture', 'model'] as const;

export interface AssetManifest {
  id: string;
  source: AssetSource;
  type: ManifestAssetType;
  license: AssetLicense;
  profile?: QualityProfile;
  textureFormat?: AssetTextureFormat;
  ktx2?: AssetKtx2Info;
  profiles?: Partial<Record<QualityProfile, AssetProfileVariant>>;
  files: {
    glb?: string;          // relative path from manifest dir to compressed .glb
    hdri?: string;         // relative path to .hdr/.exr
    diffuse?: string;      // relative path to diffuse .webp or .ktx2
    normal?: string;       // relative path to OpenGL normal .webp or .ktx2
    arm?: string;          // relative path to packed AO/Roughness/Metalness .webp or .ktx2
    card?: string;         // relative path to RGBA cutout card .webp or .ktx2
    splat?: string;        // relative path to Gaussian splat .spz or .splat
    geo?: string;          // relative path to geospatial context .geo.json
  };
  metrics: {
    totalBytes: number;
    triangles?: number;
    textures?: number;
    resolution?: string;   // e.g. "1k"
    splats?: number;       // total Gaussian count for type === 'splat'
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
  decal?: {
    enabled: boolean;
    nonTiling: boolean;
    hasAlpha: boolean;
    alphaTest: number;
    coveragePct: number;
    wrapMode: 'clamp' | 'repeat';
  };
  bounds?: {
    size: [number, number, number]; // meters [x, y, z]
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

export interface ScoredCandidate {
  id: string;
  name: string;
  score: number;
  matchedTokens: string[];
  categories: string[];
  tags: string[];
}

export interface FetchAlternative {
  id: string;
  name: string;
  score: number;
  categories: string[];
}

export interface FetchNoMatchResult {
  status: 'NO_MATCH';
  source?: FetchSource;
  query: string;
  type: AssetType;
  topCandidates: ScoredCandidate[];
}

export interface FetchTooLargeResult {
  status: 'TOO_LARGE';
  source?: FetchSource;
  query: string;
  type: AssetType;
  id: string;
  totalMB: number;
  maxDownloadMb: number;
  alternatives: FetchAlternative[];
  message: string;
}

export interface FetchSuccessResult {
  status: 'OK';
  source?: FetchSource;
  query: string;
  matchedId: string;
  manifestPath: string;
  outputDir: string;
  manifest: AssetManifest;
  rawBytes?: number;
  beforeTriangles?: number;
  warnings?: string[];
}

export type FetchResult = FetchSuccessResult | FetchNoMatchResult | FetchTooLargeResult;

export interface FetcherCandidate {
  id: string;
  name: string;
  source: FetchSource;
  type: AssetType;
  license: AssetLicense;
  score: number;
  categories: string[];
  tags: string[];
  downloadUrl?: string;
  previewUrl?: string;
  estimatedBytes?: number;
}

export interface FetcherSearchResult {
  status: 'OK';
  source: FetchSource;
  query: string;
  type: AssetType;
  candidates: FetcherCandidate[];
}

export interface GenerateModelResult {
  status: 'OK';
  provider: ModelProviderName;
  taskId: string;
  imagePath: string;
  outputPath: string;
  manifestPath: string;
  manifest: AssetManifest;
  rawPath?: string;
  before: {
    totalBytes: number;
    triangles: number;
    textures: number;
  };
  after: {
    totalBytes: number;
    triangles: number;
    textures: number;
  };
  warnings?: string[];
}

export interface IngestResult {
  status: 'OK';
  inputPath: string;
  outputPath: string;
  manifestPath: string;
  manifest: AssetManifest;
  profile?: QualityProfile;
  textureFormat?: AssetTextureFormat;
  before: {
    totalBytes: number;
    triangles: number;
    textures: number;
  };
  after: {
    totalBytes: number;
    triangles: number;
    textures: number;
  };
  warnings?: string[];
}

export interface PackCardResult {
  status: 'OK';
  inputPath: string;
  outputPath: string;
  manifestPath: string;
  manifest: AssetManifest;
  profile?: QualityProfile;
  textureFormat?: AssetTextureFormat;
  beforeBytes: number;
  afterBytes: number;
  width: number;
  height: number;
  coveragePct: number;
  bleedPx: number;
  chromaKey?: string;
  warnings?: string[];
}

export interface SeamMetrics {
  leftRightMad: number;
  topBottomMad: number;
}

export type PackPbrSeamMode = 'toroidal' | 'masonry' | 'none';

export interface PackPbrResult {
  status: 'OK';
  albedoInputPath: string;
  heightInputPath?: string;
  autoHeight: boolean;
  outputDir: string;
  manifestPath: string;
  manifest: AssetManifest;
  size: number;
  tiled: boolean;
  seamMode: PackPbrSeamMode;
  masonryDetected: boolean;
  maxKb?: number;
  normalMeanRGB: [number, number, number];
  seamBefore: {
    albedo: SeamMetrics;
    height: SeamMetrics;
  };
  seamAfter: {
    albedo: SeamMetrics;
    height: SeamMetrics;
  };
  delighted?: boolean;
  normalsEstimated?: boolean;
  inferenceSource?: 'remote' | 'local-fallback';
  decal?: NonNullable<AssetManifest['decal']>;
  profile?: QualityProfile;
  textureFormat?: AssetTextureFormat;
  warnings?: string[];
}

export interface CompressKtx2Result {
  status: 'OK';
  mode: 'image' | 'glb';
  inputPath: string;
  outputPath: string;
  manifestPath?: string;
  manifest?: AssetManifest;
  profile: QualityProfile;
  codec: Ktx2Codec;
  supercompression: Ktx2Supercompression;
  mipmaps: boolean;
  beforeBytes: number;
  afterBytes: number;
  width?: number;
  height?: number;
  levelCount?: number;
  texturesEncoded?: number;
  warnings?: string[];
}

export type DoctorCheckStatus = 'pass' | 'warn' | 'fail';

export interface DoctorCheck {
  id: string;
  status: DoctorCheckStatus;
  message: string;
}

export interface DoctorAssetEntry {
  id: string;
  type: ManifestAssetType;
  manifestPath: string;
  totalBytes: number;
  missingFiles: string[];
  warnings: string[];
}

export interface DoctorResult {
  status: 'OK' | 'WARN' | 'ERROR';
  cliVersion: string;
  projectDir: string;
  assetsDir: string;
  profile: QualityProfile;
  checks: DoctorCheck[];
  assets: {
    exists: boolean;
    count: number;
    totalBytes: number;
    totalMB: number;
    budgetMB: number;
    missingFiles: string[];
    manifests: DoctorAssetEntry[];
  };
}

export type CreateTemplate = 'blank' | 'minimal' | 'stylized' | 'architectural';

export interface CreateProjectResult {
  status: 'OK';
  projectDir: string;
  template: CreateTemplate;
  profile: QualityProfile;
  includeStarterMeshes: boolean;
  world?: string;
  blueprintPath?: string;
  blocksDir: string;
  configPath: string;
  viteConfigPath: string;
  installedSkillPath?: string;
  addedBlocks: string[];
}

export type InspectViewName =
  | 'hero'
  | 'orbit-left'
  | 'orbit-right'
  | 'eye-level'
  | 'closeup'
  | 'sheet'
  | 'depth'
  | 'normals'
  | 'albedo'
  | 'roughness';

export interface InspectViewCapture {
  view: InspectViewName;
  path: string;
  width: number;
  height: number;
  bytes: number;
}

export interface InspectMotionCapture {
  frame: number;
  view: `motion-${number}`;
  path: string;
  width: number;
  height: number;
  bytes: number;
}

export interface InspectDefectCapture {
  entity: string;
  reason: 'floating' | 'overlap' | 'untextured';
  path: string;
  width: number;
  height: number;
  bytes: number;
  camera?: {
    position: [number, number, number];
    target: [number, number, number];
  };
}

export interface PerceptualDiffMetrics {
  /** Windowed 8x8 structural similarity index in [0, 1] (1 = identical). */
  ssim: number;
  /** Sobel edge/silhouette Intersection-over-Union in [0, 1]. */
  edgeIoU: number;
  /** Quantized CIELAB color histogram distance (ΔE units; 0 = identical palette). */
  paletteDeltaE: number;
  /** Mean absolute luminance difference in [0, 1]. */
  lumaDiffMean: number;
  /** Mean absolute RGB channel difference in [0, 1]. */
  rgbDiffMean: number;
  /** Signed contrast span delta: hero (p95 - p5) minus reference (p95 - p5). */
  contrastDelta: number;
  heroLumaPercentiles?: { p5: number; p50: number; p95: number };
  refLumaPercentiles?: { p5: number; p50: number; p95: number };
  /** Composite perceptual similarity score in [0, 100]. */
  overallScore: number;
  width: number;
  height: number;
}

export interface BlueprintCheckResult {
  id: string;
  pass: boolean;
  expected: string;
  actual: string;
  message: string;
}

export interface BlueprintValidationReport {
  pass: boolean;
  subject: string;
  checks: BlueprintCheckResult[];
  summary: string;
}

export interface InspectResult {
  status: 'OK' | 'WARN' | 'FAIL';
  url: string;
  outDir: string;
  size: string;
  driver: 'playwright' | 'chrome-cdp';
  usedDeterministicStep: boolean;
  reusedSession?: boolean;
  captures: InspectViewCapture[];
  comparePath?: string;
  perceptualDiff?: PerceptualDiffMetrics;
  blueprintReport?: BlueprintValidationReport;
  defectCaptures?: InspectDefectCapture[];
  audit: Record<string, unknown> | null;
  consoleErrors: string[];
  pageErrors: string[];
  rubric: ReadonlyArray<{ id: string; label: string; targetScore: number }>;
  visualCheck?: VisualCheckSummary;
  motionCaptures?: InspectMotionCapture[];
  warnings?: string[];
}

export interface RecordResult {
  status: 'OK';
  url: string;
  outputPath: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  loopOverlapSec: number;
  capturedFrames: number;
  totalBytes: number;
  driver: 'playwright' | 'chrome-cdp';
  usedDeterministicStep: boolean;
  warnings?: string[];
}

export type SplatOutputFormat = 'spz' | 'splat';

export interface IngestSplatResult {
  status: 'OK';
  inputPath: string;
  outputPath: string;
  manifestPath: string;
  manifest: AssetManifest;
  format: SplatOutputFormat;
  before: {
    totalBytes: number;
    splats: number;
  };
  after: {
    totalBytes: number;
    splats: number;
  };
  prunedAlpha: number;
  prunedBudget: number;
  warnings?: string[];
}

export type GeoProviderKind = 'auto' | 'osm' | 'google-3dtiles' | 'cesium-ion';
export type DemProviderKind = 'terrarium' | 'open-elevation' | 'flat';

export interface GeoBuildingFeature {
  id: string;
  name?: string;
  buildingType?: string;
  footprint: Array<[number, number]>; // local [x, z] meters
  centroid: [number, number];
  heightMeters: number;
  minHeightMeters: number;
  levels?: number;
  color?: string;
  roofShape?: string;
}

export interface GeoRoadFeature {
  id: string;
  highway: string;
  name?: string;
  points: Array<[number, number]>; // local [x, z] meters
  widthMeters: number;
}

export interface GeoWaterFeature {
  id: string;
  kind: string;
  name?: string;
  points: Array<[number, number]>;
  closed: boolean;
}

export interface GeoDemGrid {
  provider: DemProviderKind | 'fallback-flat';
  gridSize: number;          // N x N vertices, N >= 2
  extentMeters: number;      // full width & depth = radiusMeters * 2
  minElevationMeters: number;
  maxElevationMeters: number;
  originElevationMeters: number;
  heightsMeters: number[];   // length gridSize * gridSize, row-major [row=z][col=x]
}

export interface GeoTiles3dDescriptor {
  provider: 'google-3dtiles' | 'cesium-ion';
  rootUrl: string;           // sanitized URL (no secret query params or bearer tokens persisted)
  assetId?: number;
  apiKeyEnvVar?: string;
  validated: boolean;
  attributions?: string[];
}

export interface GeoContextData {
  version: 1;
  id: string;
  origin: {
    lat: number;
    lon: number;
    radiusMeters: number;
    elevationMeters: number;
  };
  activeProvider: 'osm' | 'google-3dtiles' | 'cesium-ion';
  fallbackUsed: boolean;
  dem: GeoDemGrid;
  buildings: GeoBuildingFeature[];
  roads: GeoRoadFeature[];
  water: GeoWaterFeature[];
  tiles3d?: GeoTiles3dDescriptor;
  warnings?: string[];
}

export interface FetchGeoOptions {
  lat: number;
  lon: number;
  radiusMeters?: number;
  outDir?: string;
  name?: string;
  provider?: GeoProviderKind;
  demProvider?: DemProviderKind;
  zoom?: number;
  gridSize?: number;
  overpassUrl?: string;
  demUrl?: string;
  googleApiKey?: string;
  cesiumToken?: string;
  cesiumAssetId?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

export interface FetchGeoResult {
  status: 'OK';
  id: string;
  outDir: string;
  geoPath: string;
  manifestPath: string;
  manifest: AssetManifest;
  data: GeoContextData;
  buildingCount: number;
  roadCount: number;
  waterCount: number;
  activeProvider: GeoContextData['activeProvider'];
  fallbackUsed: boolean;
  demProvider: GeoDemGrid['provider'];
  warnings?: string[];
}

export type ImageProviderName = 'auto' | 'gemini' | 'openai' | 'http';

export const IMAGE_PROVIDERS: readonly ImageProviderName[] = [
  'auto',
  'gemini',
  'openai',
  'http',
] as const;

export interface SyncBlockEntry {
  name: string;
  file: string;
  status: 'in-sync' | 'updated' | 'added' | 'skipped';
  reason?: string;
  destPath: string;
}

export interface SyncBlocksResult {
  status: 'OK' | 'WARN';
  projectDir: string;
  blocksDir: string;
  registryDir: string;
  cliVersion: string;
  dryRun: boolean;
  force: boolean;
  inSync: string[];
  updated: string[];
  added: string[];
  skipped: string[];
  entries: SyncBlockEntry[];
  basisTranscoderSynced: boolean;
  configUpdated: boolean;
  warnings?: string[];
}

export type ExportSceneFormat = 'bundle' | 'glb' | 'html' | 'react';

export interface ExportManifestAssetEntry {
  path: string;
  bytes: number;
  gzipBytes?: number;
  type?: string;
}

export interface ExportSceneResult {
  status: 'OK' | 'WARN';
  format: ExportSceneFormat;
  projectDir: string;
  outPath: string;
  manifestPath?: string;
  totalBytes: number;
  fileCount: number;
  meshCount?: number;
  triangles?: number;
  assets?: ExportManifestAssetEntry[];
  doctor?: DoctorResult;
  warnings?: string[];
}

export interface CacheEntrySummary {
  key: string;
  namespace: string;
  bytes: number;
  fileCount: number;
  createdAt?: string;
  lastAccessedAt?: string;
  meta?: Record<string, unknown>;
}

export interface CacheStatusResult {
  status: 'OK';
  cacheDir: string;
  exists: boolean;
  entryCount: number;
  totalBytes: number;
  totalMB: number;
  namespaces: Record<string, { count: number; bytes: number }>;
  entries: CacheEntrySummary[];
}

export interface CacheClearResult {
  status: 'OK';
  cacheDir: string;
  removedEntries: number;
  freedBytes: number;
  freedMB: number;
  namespace?: string;
}

export interface WorldDials {
  /** 1 = flat toon/stylized, 10 = photographic materials & light (default 6). */
  realism: number;
  /** 1 = sparse/minimal props, 10 = lush, layered, packed with detail (default 7). */
  density: number;
  /** 1 = static diorama, 10 = wind, water, birds, agents, everything alive (default 6). */
  life: number;
}

export type CameraFramingPreset = 'ground-level' | 'eye-level' | 'low-drone';

export interface ArtDirectionPreset {
  id: string;
  name: string;
  environment: 'indoor' | 'outdoor' | 'urban' | 'underwater' | 'space' | 'studio';
  lightingMood: 'golden' | 'noon' | 'overcast' | 'twilight' | 'night' | 'studio' | 'neon' | 'underwater';
  keywords: readonly string[];
  sun: {
    elevationDeg: number | null;
    azimuthDeg: number;
    color: string;
    intensity: number;
  };
  fill: {
    skyColor: string;
    groundColor: string;
    intensity: number;
  };
  fog: {
    sunColor: string;
    awayColor: string;
    density: number;
    valleyDensity?: number;
  };
  exposure: number;
  palette: readonly string[];
  signature: string;
  referenceQueries: Readonly<Record<string, readonly string[]>>;
  killsIt: readonly string[];
}

export interface FetchRefsImageEntry {
  shot: string;
  file: string;
  path: string;
  title: string;
  author: string;
  license: string;
  sourceUrl: string;
  query: string;
  bytes: number;
  mimeType: string;
}

export interface FetchRefsShotResult {
  shot: string;
  queries: string[];
  saved: FetchRefsImageEntry[];
  skippedRejected: number;
  skippedLicense: number;
}

export interface FetchRefsResult {
  status: 'OK' | 'WARN';
  outDir: string;
  creditsPath: string;
  observationsPath: string;
  totalSaved: number;
  shots: FetchRefsShotResult[];
  warnings?: string[];
}

export interface VisualFrameMetrics {
  width: number;
  height: number;
  brightness: number;
  contrast: number;
  saturation: number;
  clippedPct: number;
  crushedPct: number;
  greenPct: number;
  greenHueSpread: number | null;
  greenLightSpread: number | null;
  topVsBottom: number;
  bottomFlatness: number;
  bottomLikeSky: boolean;
}

export interface VisualCheckShotSummary {
  view: string;
  path: string;
  metrics: VisualFrameMetrics;
}

export interface VisualCheckRefSummary {
  name: string;
  path: string;
  shot?: string;
  metrics: VisualFrameMetrics;
}

export interface VisualCheckSummary {
  shots: VisualCheckShotSummary[];
  references: VisualCheckRefSummary[];
  referenceAverage: {
    brightness: number;
    contrast: number;
    saturation: number;
  } | null;
  motionDiffs?: number[];
  hardFlags: string[];
  warnFlags: string[];
  contactSheetPath?: string;
  reportPath?: string;
}
