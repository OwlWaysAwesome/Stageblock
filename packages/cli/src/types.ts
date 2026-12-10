export type AssetSource = 'polyhaven' | 'local';
export type AssetType = 'model' | 'texture' | 'hdri';
export type ManifestAssetType = AssetType | 'card' | 'splat';
export type AssetLicense = 'CC0' | 'custom';
export type MoodPreset = 'golden-hour' | 'overcast-mist' | 'nocturnal-neon' | 'gallery-matte';

export const MOOD_PRESETS: readonly MoodPreset[] = [
  'golden-hour',
  'overcast-mist',
  'nocturnal-neon',
  'gallery-matte',
] as const;

export const ASSET_TYPES: readonly AssetType[] = ['hdri', 'texture', 'model'] as const;

export interface AssetManifest {
  id: string;
  source: AssetSource;
  type: ManifestAssetType;
  license: AssetLicense;
  files: {
    glb?: string;          // relative path from manifest dir to compressed .glb
    hdri?: string;         // relative path to .hdr/.exr
    diffuse?: string;      // relative path to diffuse .webp
    normal?: string;       // relative path to OpenGL normal .webp
    arm?: string;          // relative path to packed AO/Roughness/Metalness .webp
    card?: string;         // relative path to RGBA cutout card .webp
    splat?: string;        // relative path to Gaussian splat .spz or .splat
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
  query: string;
  type: AssetType;
  topCandidates: ScoredCandidate[];
}

export interface FetchTooLargeResult {
  status: 'TOO_LARGE';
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

export interface IngestResult {
  status: 'OK';
  inputPath: string;
  outputPath: string;
  manifestPath: string;
  manifest: AssetManifest;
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
