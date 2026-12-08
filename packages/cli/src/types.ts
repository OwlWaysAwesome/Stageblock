export type AssetSource = 'polyhaven' | 'local';
export type AssetType = 'model' | 'texture' | 'hdri';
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
  type: AssetType;
  license: AssetLicense;
  files: {
    glb?: string;          // relative path from manifest dir to compressed .glb
    hdri?: string;         // relative path to .hdr/.exr
    diffuse?: string;      // relative path to diffuse .webp
    normal?: string;       // relative path to OpenGL normal .webp
    arm?: string;          // relative path to packed AO/Roughness/Metalness .webp
  };
  metrics: {
    totalBytes: number;
    triangles?: number;
    textures?: number;
    resolution?: string;   // e.g. "1k"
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
