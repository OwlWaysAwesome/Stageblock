import fs from 'node:fs/promises';
import path from 'node:path';
import { delay, type CdpSessionAdapter } from './cdp.js';
import {
  acquireWarmSession,
  closeAllWarmSessions,
  type WarmSessionLease,
} from './cdpPool.js';
import { runDoctor } from './doctor.js';
import {
  fetchExternalAsset,
  parseFetchSource,
  searchAssets,
} from './fetchers/index.js';
import { ART_DIRECTIONS, SLOP_CHECKLIST } from './artDirections.js';
import { fetchReferencePhotos } from './fetchRefs.js';
import { fetchGeo } from './fetchGeo.js';
import { runFixScene } from './fixScene.js';
import { generateModel } from './generateModel.js';
import { generatePbr } from './generatePbr.js';
import { ingestAsset } from './ingest.js';
import { ingestSplat } from './ingestSplat.js';
import {
  ALL_INSPECT_VIEWS,
  inspectScene,
  type CameraPose,
} from './inspect.js';
import { compressKtx2 } from './ktx2.js';
import { packCard } from './packCard.js';
import { packPbr } from './packPbr.js';
import { composePerceptualCompare } from './perceptualDiff.js';
import { runPlanWorld } from './planWorld.js';
import { parseVideoSize, recordSceneVideo } from './record.js';
import { runVerifyScene } from './verifyScene.js';
import { assertSafeNavigationUrl } from './security.js';
import { installExternalBlocks } from './sync.js';
import {
  addBlocks,
  BLOCK_DEPENDENCIES,
  createProject,
  discoverBlocks,
  resolveRegistryDir,
  resolveSkillPath,
} from './scaffold.js';
import {
  ASSET_TYPES,
  FETCH_SOURCES,
  IMAGE_PROVIDERS,
  MODEL_PROVIDERS,
  MOOD_PRESETS,
  QUALITY_PROFILES,
  type AssetManifest,
  type AssetTextureFormat,
  type AssetType,
  type BlueprintValidationReport,
  type CameraFramingPreset,
  type CreateTemplate,
  type DemProviderKind,
  type DoctorResult,
  type GeoProviderKind,
  type ImageProviderName,
  type InspectResult,
  type InspectViewName,
  type Ktx2Codec,
  type MoodPreset,
  type PackPbrResult,
  type PackPbrSeamMode,
  type PbrInferenceMode,
  type QualityProfile,
  type SplatOutputFormat,
} from './types.js';
import { CLI_VERSION } from './version.js';

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
] as const;

const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const MAX_INLINE_DIFFUSE_BYTES = 2 * 1024 * 1024;
const VALID_INSPECT_VIEWS: readonly InspectViewName[] = ALL_INSPECT_VIEWS;
const GEO_PROVIDERS: readonly GeoProviderKind[] = [
  'auto',
  'osm',
  'google-3dtiles',
  'cesium-ion',
];
const DEM_PROVIDERS: readonly DemProviderKind[] = [
  'terrarium',
  'open-elevation',
  'flat',
];

export interface McpJsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: readonly string[];
  additionalProperties: false;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: McpJsonSchema;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpResourceContent {
  uri: string;
  mimeType: string;
  text: string;
}

export type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: 'image/png' | 'image/webp' };

export interface McpToolCallResult {
  content: McpContentBlock[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface McpServerOptions {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** Maximum JSON-RPC line size in bytes before returning -32600 (default 16 MiB). */
  maxLineBytes?: number;
  /** Maximum concurrent in-flight MCP requests (default 4). */
  maxConcurrentRequests?: number;
}

export const MCP_RESOURCES: readonly McpResourceDefinition[] = [
  {
    uri: 'stageblock://skill',
    name: 'Stageblock Operating Manual (SKILL.md)',
    description:
      'Complete Stageblock v3.2 operating guide covering Stage Kit blocks, art directions, reference workflow, anti-slop diagnostics, MCP tools, and budgets.',
    mimeType: 'text/markdown',
  },
  {
    uri: 'stageblock://blocks',
    name: 'Stageblock Stage Kit Block Catalog',
    description:
      'JSON catalog of all available Stage Kit blocks in the bundled registry along with dependency graph metadata.',
    mimeType: 'application/json',
  },
  {
    uri: 'stageblock://blueprint',
    name: 'Project Blueprint (.stageblock/blueprint.json)',
    description:
      'Executable scene blueprint specification in the current working directory if present.',
    mimeType: 'application/json',
  },
  {
    uri: 'stageblock://manifests',
    name: 'Project Asset Manifests (public/assets)',
    description:
      'Indexed list of compiled Stageblock *.manifest.json asset files under public/assets in the current working directory.',
    mimeType: 'application/json',
  },
  {
    uri: 'stageblock://art-directions',
    name: 'Stageblock Art Directions & Anti-Slop Checklist',
    description:
      'JSON catalog of 25 curated art-direction presets (sun/fill/fog/exposure, signature hooks, reference queries, kills-it guardrails) plus the 6-category Anti-Slop Checklist.',
    mimeType: 'application/json',
  },
] as const;

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'create_project',
    description:
      'Scaffold a complete standalone Stageblock Vite + TypeScript 3D project with Stage Kit blocks, Basis transcoder, and SKILL.md. Pass `world` (or `template: "blank"` / `includeStarterMeshes: false`) whenever building a specific kind of world so predefined template meshes are NOT injected.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Target directory path for the new Stageblock project.' },
        template: {
          type: 'string',
          enum: ['blank', 'minimal', 'stylized', 'architectural'],
          description:
            'Starter scene template. Defaults to "blank" when `world` is specified, or "minimal" when no specific world kind is requested.',
        },
        world: {
          type: 'string',
          description:
            'Explicit world kind/theme requested by the user (e.g. "cyberpunk neon alley", "mars outpost"). When set, predefined starter meshes are automatically omitted.',
        },
        direction: {
          type: 'string',
          description: 'Optional art-direction preset ID from stageblock://art-directions.',
        },
        cameraFraming: {
          type: 'string',
          enum: ['ground-level', 'eye-level', 'low-drone'],
          description: 'Optional default hero camera framing preset.',
        },
        realism: { type: 'number', description: 'Expressive realism dial 1..10 (default 6).' },
        density: { type: 'number', description: 'Expressive prop/foliage density dial 1..10 (default 7).' },
        life: { type: 'number', description: 'Expressive ambient motion/audio life dial 1..10 (default 6).' },
        includeStarterMeshes: {
          type: 'boolean',
          description:
            'Whether to inject predefined template meshes into src/main.ts. Defaults to false when `world` is set or `template` is "blank", and true only when no specific world kind is requested.',
        },
        profile: {
          type: 'string',
          enum: [...QUALITY_PROFILES],
          description: 'Asset budget & texture compression profile.',
        },
        installSkill: {
          type: 'boolean',
          default: true,
          description: 'Install .agents/skills/stageblock/SKILL.md in the new project.',
        },
        force: {
          type: 'boolean',
          description: 'Overwrite an existing package.json in the target directory.',
        },
      },
      required: ['dir'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_assets',
    description:
      'Search CC0/MIT/open 3D models, realistic trees (EZ-Tree / eztree.dev), PBR textures, and HDRIs across Poly Haven, ambientCG, Sketchfab, Smithsonian, and EZ-Tree, with optional fetch & ingest.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query string (e.g. "Oak Medium", "coastal pine", "worn asphalt").' },
        source: {
          type: 'string',
          enum: [...FETCH_SOURCES],
          description: 'Asset repository source (default: polyhaven; use "eztree" for realistic 3D trees & bushes from eztree.dev).',
        },
        type: {
          type: 'string',
          enum: [...ASSET_TYPES],
          description: 'Asset kind to search or fetch (default: model).',
        },
        limit: { type: 'number', description: 'Maximum candidate count for search results.' },
        fetch: {
          type: 'boolean',
          default: false,
          description: 'When true, download/generate and ingest the best match into outDir.',
        },
        outDir: { type: 'string', description: 'Output asset directory when fetch=true (default: ./assets).' },
        name: { type: 'string', description: 'Optional output asset slug/name when fetch=true (e.g. "coastal_oak_a").' },
        seed: { type: 'number', description: 'Optional deterministic RNG seed for procedural tree variations (source="eztree").' },
        res: { type: 'string', enum: ['1k', '2k'], description: 'Target texture/HDRI resolution.' },
        profile: {
          type: 'string',
          enum: [...QUALITY_PROFILES],
          description: 'Quality profile when fetch=true.',
        },
        ktx2: { type: 'boolean', description: 'Compress textures to KTX2 when fetch=true.' },
        format: { type: 'string', enum: ['webp', 'ktx2'], description: 'Output texture format when fetch=true.' },
        codec: { type: 'string', enum: ['etc1s', 'uastc'], description: 'KTX2 Basis codec when fetch=true.' },
        mood: { type: 'string', enum: [...MOOD_PRESETS], description: 'Target mood preset when fetch=true.' },
        nodeName: { type: 'string', description: 'Optional sub-node name filter when ingesting fetched GLB.' },
        largestMesh: { type: 'boolean', description: 'Keep only the largest mesh when ingesting fetched GLB.' },
        unlockBorder: { type: 'boolean', description: 'Allow border vertices to move during Meshopt simplification.' },
        maxTris: { type: 'number', description: 'Triangle decimation budget for 3D models.' },
        height: { type: 'number', description: 'Target real-world height in meters for 3D models.' },
        maxDownloadMb: { type: 'number', description: 'Maximum download size guard in MB.' },
        timeoutMs: { type: 'number', description: 'Optional HTTP request timeout in ms.' },
        cacheDir: { type: 'string', description: 'Optional global cache directory override.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'generate_3d_model',
    description:
      'Generate a 3D GLB model from a reference image using Meshy, Tripo, or Hunyuan3D and ingest it into Stageblock assets.',
    inputSchema: {
      type: 'object',
      properties: {
        imagePath: { type: 'string', description: 'Path to reference image (.png, .jpg, .jpeg, .webp).' },
        provider: {
          type: 'string',
          enum: [...MODEL_PROVIDERS],
          description: 'Image-to-3D generation provider.',
        },
        outDir: { type: 'string', description: 'Output directory (default: ./assets).' },
        name: { type: 'string', description: 'Asset identifier.' },
        height: { type: 'number', description: 'Normalized model height in meters.' },
        maxTris: { type: 'number', description: 'Triangle count cap.' },
        maxTex: { type: 'number', description: 'Maximum embedded texture dimension in px.' },
        mood: { type: 'string', enum: [...MOOD_PRESETS], description: 'Target Stageblock mood preset.' },
        prompt: { type: 'string', description: 'Optional texture/style guidance prompt.' },
        nodeName: { type: 'string', description: 'Optional sub-node name filter during ingest.' },
        largestMesh: { type: 'boolean', description: 'Keep only the largest mesh during ingest.' },
        unlockBorder: { type: 'boolean', description: 'Allow border vertices to move during Meshopt simplification.' },
        keepRaw: { type: 'boolean', description: 'Persist unoptimized raw provider GLB alongside ingested asset.' },
        pollIntervalMs: { type: 'number', description: 'Provider task poll interval in ms.' },
        timeoutMs: { type: 'number', description: 'Provider generation timeout in ms.' },
      },
      required: ['imagePath', 'provider'],
      additionalProperties: false,
    },
  },
  {
    name: 'generate_pbr',
    description:
      'Generate a seamless weathered PBR material using Gemini (Nano Banana 3), OpenAI (gpt-image-1), or custom HTTP image endpoint with calibrated material priors and disk caching, compiled via pack-pbr.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed real-world surface description to synthesize.' },
        outDir: { type: 'string', description: 'Output directory (default: ./assets).' },
        name: { type: 'string', description: 'Output material identifier.' },
        provider: {
          type: 'string',
          enum: [...IMAGE_PROVIDERS],
          description: 'Image generation provider (auto | gemini | openai | http).',
        },
        model: { type: 'string', description: 'Optional image model ID override.' },
        size: { type: 'number', description: 'Output square texture resolution in pixels.' },
        profile: { type: 'string', enum: [...QUALITY_PROFILES], description: 'Quality profile.' },
        format: { type: 'string', enum: ['webp', 'ktx2'], description: 'Output texture format.' },
        ktx2: { type: 'boolean', description: 'Encode textures as KTX2.' },
        codec: { type: 'string', enum: ['etc1s', 'uastc'], description: 'KTX2 Basis codec.' },
        seamMode: { type: 'string', enum: ['toroidal', 'masonry', 'none'], description: 'Seam blending strategy.' },
        normalStrength: { type: 'number', description: 'Normal map relief strength.' },
        roughnessMin: { type: 'number', description: 'Minimum derived roughness in [0, 1].' },
        roughnessMax: { type: 'number', description: 'Maximum derived roughness in [0, 1].' },
        metalness: { type: 'number', description: 'Uniform metalness value in [0, 1].' },
        mood: { type: 'string', enum: [...MOOD_PRESETS], description: 'Target mood preset for albedo clamping.' },
        maxKb: { type: 'number', description: 'Target total output byte budget in KB.' },
        decal: { type: 'boolean', description: 'Compile as non-tiling decal.' },
        chromaKey: { type: 'string', description: 'Optional chroma key hex color for decals.' },
        inferenceMode: { type: 'string', enum: ['auto', 'remote', 'local'], description: 'Delight/normal inference backend mode.' },
        keepRaw: { type: 'boolean', description: 'Keep raw generated image alongside compiled textures.' },
        timeoutMs: { type: 'number', description: 'Provider request timeout in ms.' },
        noCache: { type: 'boolean', description: 'Bypass the content-addressed global disk cache.' },
        cacheDir: { type: 'string', description: 'Optional global cache directory override.' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'compile_pbr',
    description:
      'Compile a deterministic, tileable PBR texture set (albedo, OpenGL normal, ARM) and manifest from an albedo image.',
    inputSchema: {
      type: 'object',
      properties: {
        albedoPath: { type: 'string', description: 'Path to input albedo image.' },
        heightPath: { type: 'string', description: 'Optional explicit grayscale height map path.' },
        autoHeight: {
          type: 'boolean',
          description: 'Derive multi-band height from albedo (defaults true when heightPath/estimateNormals/decal are omitted).',
        },
        delight: { type: 'boolean', description: 'Remove baked directional shading from albedo.' },
        estimateNormals: { type: 'boolean', description: 'Estimate OpenGL normal map directly from albedo.' },
        decal: { type: 'boolean', description: 'Compile as non-tiling alpha-cutout decal.' },
        alphaPath: { type: 'string', description: 'Optional alpha mask path for decals.' },
        alphaTest: { type: 'number', description: 'Alpha cutout threshold in [0, 1].' },
        chromaKey: { type: 'string', description: 'Chroma key hex color (e.g. #ff00ff) for decals.' },
        chromaTolerance: { type: 'number', description: 'Chroma key Euclidean RGB tolerance.' },
        chromaFeather: { type: 'number', description: 'Chroma key alpha feather band width.' },
        outDir: { type: 'string', description: 'Output directory (default: ./assets).' },
        name: { type: 'string', description: 'Output material identifier.' },
        size: { type: 'number', description: 'Output square texture resolution in pixels.' },
        profile: { type: 'string', enum: [...QUALITY_PROFILES], description: 'Quality profile.' },
        format: { type: 'string', enum: ['webp', 'ktx2'], description: 'Output texture format.' },
        ktx2: { type: 'boolean', description: 'Encode textures as KTX2.' },
        codec: { type: 'string', enum: ['etc1s', 'uastc'], description: 'KTX2 Basis codec.' },
        seamMode: { type: 'string', enum: ['toroidal', 'masonry', 'none'], description: 'Seam blending strategy.' },
        maxKb: { type: 'number', description: 'Target total output byte budget in KB.' },
        normalStrength: { type: 'number', description: 'Normal map relief strength.' },
        roughnessMin: { type: 'number', description: 'Minimum derived roughness in [0, 1].' },
        roughnessMax: { type: 'number', description: 'Maximum derived roughness in [0, 1].' },
        metalness: { type: 'number', description: 'Uniform metalness value in [0, 1].' },
        mood: { type: 'string', enum: [...MOOD_PRESETS], description: 'Target mood preset for albedo clamping.' },
        inferenceMode: {
          type: 'string',
          enum: ['auto', 'remote', 'local'],
          description: 'Delight/normal inference backend mode.',
        },
      },
      required: ['albedoPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_views',
    description:
      'Capture headless multi-angle + diagnostic G-buffer (depth/normals/albedo/roughness) PNG screenshots, auto-zoom defect close-ups, optional blueprint checks, and perceptual diff compare from a running Stageblock scene URL.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        outDir: { type: 'string', description: 'Directory for captured PNGs and inspection.json (default: .stageblock/inspect).' },
        size: { type: 'string', description: 'Capture dimensions WxH (default: 1280x720).' },
        perfDpr: { type: 'number', description: 'Device pixel ratio for live Retina rAF performance audit (default: 2).' },
        views: {
          type: 'array',
          items: { type: 'string', enum: [...VALID_INSPECT_VIEWS] },
          description: 'Views to capture (hero, orbit-left, orbit-right, eye-level, closeup, sheet, depth, normals, albedo, roughness).',
        },
        refImagePath: { type: 'string', description: 'Optional reference image path to generate 3-panel perceptual diff compare.png.' },
        refsDir: { type: 'string', description: 'Optional .stageblock/refs directory for multi-shot reference drift checks & contact-sheet.png.' },
        motionStrip: { type: 'boolean', description: 'Capture an 8-frame 0.25x slow-motion strip (motion-0.png..motion-7.png).' },
        motionFrames: { type: 'number', description: 'Number of slow-motion strip frames (2..16, default 8).' },
        contactSheet: { type: 'boolean', description: 'Generate unified dark-mode contact-sheet.png (auto-enabled with refsDir or motionStrip).' },
        preserveRuns: { type: 'boolean', description: 'Write outputs inside a fresh run-<timestamp>-<hex>/ subfolder instead of overwriting.' },
        isStudioScene: { type: 'boolean', description: 'Suppress bottom-third flatness hard flag for intentional studio cyclorama scenes.' },
        blueprintPath: { type: 'string', description: 'Optional path to .stageblock/blueprint.json for executable mechanical validation.' },
        autoZoomDefects: {
          type: 'boolean',
          default: true,
          description: 'Capture close-up PNGs of up to 3 floating/overlap/untextured audit offenders (default: true).',
        },
        reuseSession: {
          type: 'boolean',
          default: true,
          description: 'Reuse a persistent warm CDP browser session for sub-second iteration (default: true).',
        },
        waitMs: { type: 'number', description: 'Settle wait time in ms.' },
        includeImages: {
          type: 'boolean',
          default: true,
          description: 'Attach captured PNG screenshots inline as MCP image blocks (default: true).',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'audit_scene',
    description:
      'Run headless hero screenshot + Director Lens spatial/exposure audit on a scene URL, optionally combined with stageblock doctor.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        projectDir: { type: 'string', description: 'Optional project directory to also validate via stageblock doctor.' },
        outDir: { type: 'string', description: 'Output directory for hero.png and audit artifacts (default: .stageblock/audit).' },
        size: { type: 'string', description: 'Viewport dimensions WxH (default: 1280x720).' },
        perfDpr: { type: 'number', description: 'Device pixel ratio for live Retina rAF performance audit (default: 2).' },
        reuseSession: {
          type: 'boolean',
          default: true,
          description: 'Reuse warm CDP browser session (default: true).',
        },
        waitMs: { type: 'number', description: 'Settle wait time in ms.' },
        includeImage: {
          type: 'boolean',
          default: true,
          description: 'Attach hero.png inline as an MCP image block (default: true).',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'compare_reference',
    description:
      'Compose a 3-panel HERO RENDER | REFERENCE | PERCEPTUAL DIFF HEATMAP PNG and compute perceptual SSIM, Sobel edge IoU, CIELAB palette ΔE, contrast delta, and overall similarity score.',
    inputSchema: {
      type: 'object',
      properties: {
        refImagePath: { type: 'string', description: 'Path to reference image.' },
        url: { type: 'string', description: 'Scene URL to capture hero.png when heroImagePath is omitted.' },
        heroImagePath: { type: 'string', description: 'Existing hero screenshot path (skips browser launch).' },
        outDir: { type: 'string', description: 'Output directory for compare.png (default: .stageblock/compare).' },
        size: { type: 'string', description: 'Browser viewport WxH when capturing from url (default: 1280x720).' },
        waitMs: { type: 'number', description: 'Settle wait time in ms when capturing from url.' },
        panelWidth: { type: 'number', description: 'Width of each of the 3 comparison panels in px (default: 640).' },
        panelHeight: { type: 'number', description: 'Height of comparison sheet in px (default: 480).' },
        reuseSession: { type: 'boolean', default: true, description: 'Reuse warm CDP session when capturing from url (default: true).' },
      },
      required: ['refImagePath'],
      additionalProperties: false,
    },
  },
  {
    name: 'record_video',
    description:
      'Render a deterministic headless MP4 video from a running Stageblock scene URL via Chrome CDP + FFmpeg.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        durationSec: { type: 'number', description: 'Video duration in seconds.' },
        fps: { type: 'number', description: 'Frame rate (default: 30).' },
        size: { type: 'string', description: 'Video dimensions WxH (default: 1920x1080).' },
        loopOverlapSec: { type: 'number', description: 'Seamless loop crossfade overlap in seconds (default: 0).' },
        audioPath: { type: 'string', description: 'Optional audio track file path.' },
        outPath: { type: 'string', description: 'Output MP4 path (default: output.mp4).' },
        waitMs: { type: 'number', description: 'Settle wait time in ms.' },
      },
      required: ['url', 'durationSec'],
      additionalProperties: false,
    },
  },
  // --- 7 CLI-Parity Tools ---
  {
    name: 'fetch_geo',
    description:
      'Fetch real-world geospatial context (OSM buildings/roads/water + DEM elevation grid or Google 3D Tiles / Cesium Ion descriptor) and write a compiled .geo.json asset + manifest.',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Center latitude in decimal degrees [-90, 90].' },
        lon: { type: 'number', description: 'Center longitude in decimal degrees [-180, 180].' },
        radiusMeters: { type: 'number', description: 'Context radius around (lat, lon) in meters (default: 250).' },
        outDir: { type: 'string', description: 'Output assets directory (default: ./assets).' },
        name: { type: 'string', description: 'Output asset identifier.' },
        provider: {
          type: 'string',
          enum: [...GEO_PROVIDERS],
          description: 'Geospatial data provider (auto | osm | google-3dtiles | cesium-ion).',
        },
        demProvider: {
          type: 'string',
          enum: [...DEM_PROVIDERS],
          description: 'DEM elevation source (terrarium | open-elevation | flat).',
        },
        zoom: { type: 'number', description: 'Tile zoom level for Terrarium DEM tiles.' },
        gridSize: { type: 'number', description: 'DEM heightfield vertex grid resolution N x N.' },
        googleApiKey: { type: 'string', description: 'Optional Google Maps 3D Tiles API key.' },
        cesiumToken: { type: 'string', description: 'Optional Cesium Ion access token.' },
        cesiumAssetId: { type: 'number', description: 'Optional Cesium Ion asset ID.' },
        timeoutMs: { type: 'number', description: 'Network timeout in ms.' },
      },
      required: ['lat', 'lon'],
      additionalProperties: false,
    },
  },
  {
    name: 'ingest_model',
    description:
      'Optimize and normalize a local .glb or .gltf 3D model (grounding min.y=0, decimation, WebP/KTX2 textures, Meshopt compression) and emit a Stageblock .manifest.json.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Path to source .glb or .gltf model file.' },
        outDir: { type: 'string', description: 'Output asset directory (default: ./assets).' },
        name: { type: 'string', description: 'Output asset identifier.' },
        height: { type: 'number', description: 'Target normalized height in meters.' },
        maxTris: { type: 'number', description: 'Target triangle budget.' },
        maxTex: { type: 'number', description: 'Maximum embedded texture dimension in pixels.' },
        mood: { type: 'string', enum: [...MOOD_PRESETS], description: 'Target mood preset for luminance/roughness clamping.' },
        nodeName: { type: 'string', description: 'Optional scene node name to extract.' },
        largestMesh: { type: 'boolean', description: 'Extract only the largest mesh node.' },
        unlockBorder: { type: 'boolean', description: 'Relax Meshopt lockBorder simplification constraint.' },
        profile: { type: 'string', enum: [...QUALITY_PROFILES], description: 'Quality profile budget.' },
        format: { type: 'string', enum: ['webp', 'ktx2'], description: 'Embedded texture format.' },
        ktx2: { type: 'boolean', description: 'Compress embedded textures to KTX2.' },
        codec: { type: 'string', enum: ['etc1s', 'uastc'], description: 'KTX2 Basis codec.' },
      },
      required: ['inputPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'ingest_splat',
    description:
      'Convert and optimize a 3D Gaussian Splat (.ply, .splat, .spz) into a compact normalized .spz or .splat asset + manifest.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Path to input .ply, .splat, or .spz file.' },
        outDir: { type: 'string', description: 'Output asset directory (default: ./assets).' },
        name: { type: 'string', description: 'Output asset identifier.' },
        format: { type: 'string', enum: ['spz', 'splat'], description: 'Output splat container format (default: spz).' },
        maxSplats: { type: 'number', description: 'Maximum splat count after importance pruning.' },
        minAlpha: { type: 'number', description: 'Minimum opacity threshold in [0, 1] to prune floater dust.' },
        height: { type: 'number', description: 'Target real-world height in meters.' },
        scale: { type: 'number', description: 'Uniform scale multiplier.' },
        maxKb: { type: 'number', description: 'Maximum compressed payload size in KB.' },
        preserveOrigin: { type: 'boolean', description: 'Keep original world coordinates instead of centering and grounding.' },
        flipY: { type: 'boolean', description: 'Rotate 180 degrees around X for OpenCV/COLMAP Y-down scans.' },
      },
      required: ['inputPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'pack_card',
    description:
      'Compile an RGBA cutout image (or opaque image with chromaKey) into a halo-free edge-dilated foliage/prop card (.webp or .ktx2) + manifest.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Path to source PNG/JPG/WebP cutout image.' },
        outDir: { type: 'string', description: 'Output directory (default: ./assets).' },
        name: { type: 'string', description: 'Output card identifier.' },
        size: { type: 'number', description: 'Maximum output dimension in px.' },
        bleedPx: { type: 'number', description: 'Edge RGB dilation bleed radius in px.' },
        alphaTest: { type: 'number', description: 'Alpha cutout threshold in [0, 1].' },
        chromaKey: { type: 'string', description: 'Optional solid background chroma key hex or name (e.g. #ff00ff).' },
        chromaTolerance: { type: 'number', description: 'Chroma key inner distance tolerance.' },
        chromaFeather: { type: 'number', description: 'Chroma key feather transition band.' },
        profile: { type: 'string', enum: [...QUALITY_PROFILES], description: 'Quality profile.' },
        format: { type: 'string', enum: ['webp', 'ktx2'], description: 'Output texture format.' },
        ktx2: { type: 'boolean', description: 'Encode card as KTX2.' },
        codec: { type: 'string', enum: ['etc1s', 'uastc'], description: 'KTX2 Basis codec.' },
        maxKb: { type: 'number', description: 'Maximum output payload size in KB.' },
      },
      required: ['inputPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'compress_ktx2',
    description:
      'Compress a standalone image or embedded GLB/glTF textures into Basis Universal KTX2 (ETC1S or UASTC) with mipmaps and profile budgets.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Path to input image or .glb/.gltf file.' },
        outDir: { type: 'string', description: 'Output directory (defaults to input directory).' },
        name: { type: 'string', description: 'Output asset stem name.' },
        profile: { type: 'string', enum: [...QUALITY_PROFILES], description: 'Quality profile.' },
        codec: { type: 'string', enum: ['etc1s', 'uastc'], description: 'Basis Universal codec.' },
        size: { type: 'number', description: 'Maximum texture dimension in px.' },
        normal: { type: 'boolean', description: 'Treat input image as linear tangent-space normal map.' },
        linear: { type: 'boolean', description: 'Treat input image as linear (non-sRGB) data.' },
        flipY: { type: 'boolean', description: 'Flip image vertically during encoding.' },
        mipmaps: { type: 'boolean', description: 'Generate mipmap chain (default: true).' },
        maxKb: { type: 'number', description: 'Target maximum KTX2 file size in KB.' },
      },
      required: ['inputPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'doctor_project',
    description:
      'Validate Stageblock project health (stageblock.json, package deps, Vite three dedupe, block registry drift, KTX2/manifest integrity, asset budget), with optional --fix auto-repair.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Project directory path (default: cwd).' },
        assetsDir: { type: 'string', description: 'Optional relative/absolute assets directory override.' },
        maxAssetsMb: { type: 'number', description: 'Optional asset budget override in MB.' },
        profile: { type: 'string', enum: [...QUALITY_PROFILES], description: 'Quality profile budget.' },
        registryDir: { type: 'string', description: 'Optional Stage Kit registry directory override.' },
        fix: {
          type: 'boolean',
          default: false,
          description: 'Auto-repair drifted/missing Stage Kit blocks, stageblock.json, Basis transcoder, and Vite resolve.dedupe.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'add_blocks',
    description:
      'Install one or more Stage Kit TypeScript blocks (or all blocks) with automatic transitive dependency resolution into a Stageblock project.',
    inputSchema: {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of Stage Kit block names to install (e.g. ["stage", "sky", "lens"]).',
        },
        all: {
          type: 'boolean',
          default: false,
          description: 'Install all available Stage Kit blocks from the registry.',
        },
        dir: { type: 'string', description: 'Project directory path (default: cwd).' },
        registryDir: { type: 'string', description: 'Optional Stage Kit registry directory override.' },
        from: { type: 'string', description: 'Optional local directory hosting community <block>.ts files (remote URLs disabled in MCP unless STAGEBLOCK_MCP_ALLOW_REMOTE_BLOCKS=1).' },
        force: { type: 'boolean', description: 'Overwrite existing community block files when installing with from.' },
      },
      additionalProperties: false,
    },
  },
  // --- 4 Live Warm-Session Bridge Tools ---
  {
    name: 'query_scene',
    description:
      'Query the live Stageblock scene hierarchy, entity bounds, transforms, materials, lights, camera, and performance stats over a persistent warm CDP session (<50 ms after warmup).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        size: { type: 'string', description: 'Viewport dimensions WxH (default: 1280x720).' },
        perfDpr: { type: 'number', description: 'Device pixel ratio for the warm session (default: 2).' },
        waitMs: { type: 'number', description: 'Initial settle wait in ms when opening a cold session (default: 500).' },
        reuseSession: { type: 'boolean', default: true, description: 'Reuse persistent warm CDP session (default: true).' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'patch_scene',
    description:
      'Apply a live JSON hot-patch (stage exposure/bloom/LUT/optical, sky time/clouds, camera pose, entity transforms/visibility, material PBR properties) to a running Stageblock scene over a warm CDP session without rebuilding, optionally returning an updated PNG screenshot.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        patch: {
          type: 'object',
          description: 'StageblockLivePatch JSON delta ({ stage?, sky?, camera?, entities?, materials? }).',
        },
        size: { type: 'string', description: 'Viewport dimensions WxH (default: 1280x720).' },
        perfDpr: { type: 'number', description: 'Device pixel ratio for the warm session (default: 2).' },
        outDir: { type: 'string', description: 'Optional directory to save the post-patch PNG screenshot.' },
        includeImage: {
          type: 'boolean',
          default: true,
          description: 'Capture and return an inline updated hero PNG screenshot (default: true).',
        },
        waitMs: { type: 'number', description: 'Initial settle wait in ms when opening a cold session (default: 500).' },
        reuseSession: { type: 'boolean', default: true, description: 'Reuse persistent warm CDP session (default: true).' },
      },
      required: ['url', 'patch'],
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_entity',
    description:
      'Focus the camera tightly on any named entity in a running Stageblock scene via window.__stageblock.focusEntity(), capturing a close-up PNG and returning its camera pose and scene-graph metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        entityName: { type: 'string', description: 'Exact or partial entity name to focus on.' },
        margin: { type: 'number', description: 'Optional bounding-sphere framing margin multiplier (default: 1.35).' },
        size: { type: 'string', description: 'Viewport dimensions WxH (default: 1280x720).' },
        perfDpr: { type: 'number', description: 'Device pixel ratio for the warm session (default: 2).' },
        outDir: { type: 'string', description: 'Optional directory to save the entity close-up PNG.' },
        includeImage: {
          type: 'boolean',
          default: true,
          description: 'Attach the entity close-up PNG inline as an MCP image block (default: true).',
        },
        waitMs: { type: 'number', description: 'Initial settle wait in ms when opening a cold session (default: 500).' },
        reuseSession: { type: 'boolean', default: true, description: 'Reuse persistent warm CDP session (default: true).' },
      },
      required: ['url', 'entityName'],
      additionalProperties: false,
    },
  },
  {
    name: 'validate_blueprint',
    description:
      'Execute mechanical blueprint assertions (dimensions, component counts, symmetry, materials) against a live Stageblock scene via window.__stageblock.validateBlueprint().',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        blueprintPath: {
          type: 'string',
          description: 'Path to blueprint JSON file (defaults to .stageblock/blueprint.json when blueprint object is omitted).',
        },
        blueprint: {
          type: 'object',
          description: 'Inline BlueprintSpec JSON object (alternative to blueprintPath).',
        },
        size: { type: 'string', description: 'Viewport dimensions WxH (default: 1280x720).' },
        perfDpr: { type: 'number', description: 'Device pixel ratio for the warm session (default: 2).' },
        waitMs: { type: 'number', description: 'Initial settle wait in ms when opening a cold session (default: 500).' },
        reuseSession: { type: 'boolean', default: true, description: 'Reuse persistent warm CDP session (default: true).' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'auto_fix_scene',
    description:
      'Autonomously self-heal a Stageblock scene (live CDP URL or offline scene.stageblock.json): auto-ground floating entities, resolve sibling overlaps, calibrate clipped/dark exposure, and return the applied ScenePatch.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Live HTTP(S) URL of the running Stageblock scene.' },
        specPath: { type: 'string', description: 'Offline path to declarative scene.stageblock.json.' },
        dir: { type: 'string', description: 'Project directory to auto-discover scene.stageblock.json.' },
        write: { type: 'boolean', default: false, description: 'Write offline spec fixes back to disk (default: false).' },
        patchOut: { type: 'string', description: 'Optional path to write the generated ScenePatch JSON file.' },
        floatTolerance: { type: 'number', description: 'Minimum floating gap in meters before snapping down (default: 0.02).' },
        overlapTolerance: { type: 'number', description: 'Minimum overlap depth in meters before separating (default: 0.03).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'plan_world',
    description:
      'Compile a vibe-agnostic World DNA .stageblock/blueprint.json from any natural-language world prompt (declare block, expressive dials, matched art direction preset, referencePlan, recommended blocks, selective 15-step visual pipeline enable/disable list, procedural PBR recipes, composition zones, and anti-hallucination guardrails).',
    inputSchema: {
      type: 'object',
      properties: {
        world: { type: 'string', description: 'Natural-language description of the 3D world to build.' },
        direction: { type: 'string', description: 'Optional explicit art-direction preset ID from stageblock://art-directions.' },
        cameraFraming: {
          type: 'string',
          enum: ['ground-level', 'eye-level', 'low-drone'],
          description: 'Optional camera framing preset (default ground-level).',
        },
        realism: { type: 'number', description: 'Expressive realism dial 1..10 (default 6).' },
        density: { type: 'number', description: 'Expressive prop/foliage density dial 1..10 (default 7).' },
        life: { type: 'number', description: 'Expressive ambient motion/audio life dial 1..10 (default 6).' },
        dir: { type: 'string', description: 'Optional project directory to write .stageblock/blueprint.json into.' },
        outPath: { type: 'string', description: 'Optional explicit output path for the blueprint JSON.' },
        write: { type: 'boolean', description: 'Whether to write the blueprint to disk (defaults to true if dir or outPath is given).' },
      },
      required: ['world'],
      additionalProperties: false,
    },
  },
  {
    name: 'verify_scene',
    description:
      'Run the automated visual & audit regression gate (console/page errors, grounding, overlaps, draw-call/pass budgets, optional blueprint assertions, optional strict anti-slop hard flags, and SSIM/perceptual diff against a golden PNG).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Live HTTP(S) URL of the running Stageblock scene.' },
        candidateImage: { type: 'string', description: 'Offline candidate PNG path (alternative to live url).' },
        goldenPath: { type: 'string', description: 'Golden baseline PNG path for SSIM regression comparison.' },
        updateGolden: { type: 'boolean', default: false, description: 'Write/update the golden baseline PNG from the captured hero frame.' },
        forceGolden: { type: 'boolean', default: false, description: 'Allow updateGolden to overwrite the golden baseline even when pre-golden audits fail.' },
        outDir: { type: 'string', description: 'Output directory for captures and verify-diff.png.' },
        size: { type: 'string', description: 'Viewport dimensions WxH (default: 1280x720).' },
        waitMs: { type: 'number', description: 'Initial settle wait in ms before capture.' },
        minSsim: { type: 'number', description: 'Minimum acceptable SSIM [0..1] (default: 0.92).' },
        minScore: { type: 'number', description: 'Minimum acceptable overall perceptual score [0..100] (default: 85).' },
        maxDrawCalls: { type: 'number', description: 'Maximum allowed draw calls (default: 600).' },
        maxPasses: { type: 'number', description: 'Maximum allowed render passes (default: 12).' },
        blueprintPath: { type: 'string', description: 'Optional .stageblock/blueprint.json path.' },
        refsDir: { type: 'string', description: 'Optional .stageblock/refs directory forwarded to inspectScene.' },
        strictVisual: { type: 'boolean', default: false, description: 'Fail verification when visualCheck.hardFlags is non-empty.' },
        isStudioScene: { type: 'boolean', description: 'Suppress bottom-third flatness hard flags for intentional studio cyclorama scenes.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fetch_refs',
    description:
      'Fetch freely licensed (CC0, PD, CC BY, CC BY-SA) real-world reference photos from Wikimedia Commons strictly into .stageblock/refs/<shot>/ with CREDITS.md and OBSERVATIONS.md. Never writes outside .stageblock/.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Project root directory (defaults to cwd; saves to <dir>/.stageblock/refs).' },
        outDir: { type: 'string', description: 'Explicit output path — MUST reside strictly inside a .stageblock/ directory.' },
        planPath: { type: 'string', description: 'Optional path to refs-plan.json mapping shot names to search queries.' },
        blueprintPath: { type: 'string', description: 'Optional path to .stageblock/blueprint.json to read referencePlan from.' },
        shots: {
          type: 'object',
          description: 'Optional inline map of shot name to array of Wikimedia search phrases.',
          additionalProperties: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        perShot: { type: 'number', description: 'Number of reference photos to keep per shot (1..6, default 3).' },
        width: { type: 'number', description: 'Desired Wikimedia thumbnail width in px (default 1600).' },
        rejectPath: { type: 'string', description: 'Optional path to REJECTED.txt listing Commons page URLs to skip.' },
        timeoutMs: { type: 'number', description: 'Request timeout in ms (default 20000).' },
      },
      additionalProperties: false,
    },
  },
] as const;

const TOOL_MAP = new Map<string, McpToolDefinition>(MCP_TOOLS.map((t) => [t.name, t]));

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

function makeToolError(message: string): McpToolCallResult {
  const structuredContent: Record<string, unknown> = {
    status: 'ERROR',
    error: message,
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
    isError: true,
  };
}

function makeToolSuccess(
  structuredContent: Record<string, unknown>,
  extraBlocks: McpContentBlock[] = [],
): McpToolCallResult {
  return {
    content: [
      { type: 'text', text: JSON.stringify(structuredContent, null, 2) },
      ...extraBlocks,
    ],
    structuredContent,
  };
}

function assertAllowedKeys(
  toolName: string,
  args: Record<string, unknown>,
  schema: McpJsonSchema,
): void {
  const allowed = new Set(Object.keys(schema.properties));
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      throw new Error(`Tool "${toolName}" received unsupported argument "${key}".`);
    }
  }
}

function getReqString(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`Missing or invalid required string argument "${key}".`);
  }
  return val;
}

function getOptString(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== 'string') {
    throw new Error(`Argument "${key}" must be a string.`);
  }
  return val;
}

function getOptBool(args: Record<string, unknown>, key: string): boolean | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== 'boolean') {
    throw new Error(`Argument "${key}" must be a boolean.`);
  }
  return val;
}

function getOptNumber(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Argument "${key}" must be a finite number.`);
  }
  return val;
}

function getReqNumber(args: Record<string, unknown>, key: string): number {
  const val = args[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Missing or invalid required number argument "${key}".`);
  }
  return val;
}

function getOptStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error(`Argument "${key}" must be an array of strings.`);
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error(`Argument "${key}" must contain non-empty strings.`);
    }
    out.push(item.trim());
  }
  return out;
}

function getOptObject(
  args: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (!isPlainObject(val)) {
    throw new Error(`Argument "${key}" must be a JSON object.`);
  }
  return val;
}

function getReqObject(args: Record<string, unknown>, key: string): Record<string, unknown> {
  const val = args[key];
  if (!isPlainObject(val)) {
    throw new Error(`Missing or invalid required object argument "${key}".`);
  }
  return val;
}

function assertForbiddenMcpArg(
  args: Record<string, unknown>,
  key: string,
  message: string,
): void {
  if (Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined) {
    throw new Error(message);
  }
}

function getOptEnum<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const raw = getOptString(args, key);
  if (raw === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new Error(`Invalid "${key}" value "${raw}". Expected one of: ${allowed.join(', ')}.`);
  }
  return raw as T;
}

function getOptViews(args: Record<string, unknown>): InspectViewName[] | undefined {
  const raw = args.views;
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Argument "views" must be a non-empty array of view names.');
  }
  const out: InspectViewName[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !(VALID_INSPECT_VIEWS as readonly string[]).includes(item)) {
      throw new Error(
        `Invalid view "${String(item)}" in "views". Expected one of: ${VALID_INSPECT_VIEWS.join(', ')}.`,
      );
    }
    out.push(item as InspectViewName);
  }
  return out;
}

async function readImageBlock(
  filePath: string,
  mimeType: 'image/png' | 'image/webp',
): Promise<McpContentBlock> {
  const buf = await fs.readFile(filePath);
  return {
    type: 'image',
    data: buf.toString('base64'),
    mimeType,
  };
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

const browserUrlQueues = new Map<string, Promise<void>>();

/**
 * Serializes MCP browser tool calls targeting the same scene URL so pipelined
 * sequences (e.g. `patch_scene` followed by `inspect_views`) execute in arrival
 * order and deterministically reuse the same warm CDP session without spawning
 * duplicate Chrome instances.
 */
async function withSerializedBrowserUrl<T>(url: string, fn: () => Promise<T>): Promise<T> {
  const prev = browserUrlQueues.get(url) ?? Promise.resolve();
  let release!: () => void;
  const tail = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => tail);
  browserUrlQueues.set(url, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (browserUrlQueues.get(url) === chained) {
      browserUrlQueues.delete(url);
    }
  }
}

async function withWarmBridgeSession<T>(
  opts: {
    url: string;
    sizeStr?: string;
    perfDpr?: number;
    waitMs?: number;
    reuseSession?: boolean;
    env?: NodeJS.ProcessEnv;
  },
  fn: (ctx: {
    session: CdpSessionAdapter;
    lease: WarmSessionLease;
    width: number;
    height: number;
    perfDpr: number;
    captureScreenshotPng: (outFile?: string) => Promise<{ base64: string; bytes: number; path?: string }>;
  }) => Promise<T>,
): Promise<T> {
  assertSafeNavigationUrl(opts.url, { allowRemote: false, env: opts.env });
  return await withSerializedBrowserUrl(opts.url, async () => {
    const { width, height } = parseVideoSize(opts.sizeStr ?? '1280x720');
    const perfDpr = Math.max(1, Math.min(3, opts.perfDpr ?? 2));
    const waitMs = Math.max(0, opts.waitMs ?? 500);
    const reuse = opts.reuseSession !== false;

    const lease = await acquireWarmSession({
      url: opts.url,
      width,
      height,
      perfDpr,
      reuse,
    });
    const session = lease.session;
    let dprLowered = false;

    try {
      const deadline = Date.now() + Math.max(waitMs, 4000);
      let hasBridge = false;
      while (Date.now() < deadline) {
        hasBridge = await session.evaluate<boolean>('Boolean(window.__stageblock)');
        if (hasBridge) break;
        await delay(80);
      }
      if (!hasBridge) {
        throw new Error(
          `window.__stageblock API did not appear on "${opts.url}". Ensure attachDirectorLens() is active on the page.`,
        );
      }
      if (!lease.reused && waitMs > 0) {
        await delay(waitMs);
      }

      const captureScreenshotPng = async (
        outFile?: string,
      ): Promise<{ base64: string; bytes: number; path?: string }> => {
        if (perfDpr !== 1 && !dprLowered) {
          await session.send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: false,
          });
          dprLowered = true;
          await delay(60);
        }
        await session.evaluate<void>(
          '(() => { if (window.__stageblock && typeof window.__stageblock.renderFrame === "function") { window.__stageblock.renderFrame(1.25); } return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))); })()',
        );
        const shot = await session.send('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
        });
        const b64 = shot.data as string | undefined;
        if (!b64) {
          throw new Error('CDP Page.captureScreenshot returned empty data.');
        }
        const pngBuf = Buffer.from(b64, 'base64');
        let savedPath: string | undefined;
        if (outFile) {
          const resolved = path.resolve(outFile);
          await fs.mkdir(path.dirname(resolved), { recursive: true });
          await fs.writeFile(resolved, pngBuf);
          savedPath = resolved;
        }
        return {
          base64: b64,
          bytes: pngBuf.length,
          ...(savedPath ? { path: savedPath } : {}),
        };
      };

      return await fn({
        session,
        lease,
        width,
        height,
        perfDpr,
        captureScreenshotPng,
      });
    } finally {
      if (dprLowered && perfDpr !== 1 && reuse) {
        await session
          .send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: perfDpr,
            mobile: false,
          })
          .catch(() => {});
      }
      await lease.release();
    }
  });
}

async function readMcpResource(uri: string, cwd: string): Promise<McpResourceContent> {
  if (uri === 'stageblock://skill') {
    const registryDir = await resolveRegistryDir();
    const skillPath = await resolveSkillPath(registryDir);
    if (!skillPath) {
      return {
        uri,
        mimeType: 'text/markdown',
        text: '# Stageblock SKILL.md\n\nSKILL.md could not be located in the current installation.\n',
      };
    }
    const text = await fs.readFile(skillPath, 'utf8');
    return {
      uri,
      mimeType: 'text/markdown',
      text,
    };
  }

  if (uri === 'stageblock://blocks') {
    const registryDir = await resolveRegistryDir();
    const blocks = await discoverBlocks(registryDir);
    const catalog = {
      cliVersion: CLI_VERSION,
      registryDir,
      count: blocks.length,
      blocks: blocks.map((b) => ({
        name: b.name,
        file: b.filename,
        dependencies: [...(BLOCK_DEPENDENCIES[b.name] ?? [])],
      })),
    };
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(catalog, null, 2) + '\n',
    };
  }

  if (uri === 'stageblock://blueprint') {
    const bpPath = path.resolve(cwd, '.stageblock', 'blueprint.json');
    if (await pathExists(bpPath)) {
      const raw = await fs.readFile(bpPath, 'utf8');
      return {
        uri,
        mimeType: 'application/json',
        text: raw,
      };
    }
    return {
      uri,
      mimeType: 'application/json',
      text:
        JSON.stringify(
          {
            exists: false,
            path: bpPath,
            note: 'No .stageblock/blueprint.json found in the current working directory.',
          },
          null,
          2,
        ) + '\n',
    };
  }

  if (uri === 'stageblock://manifests') {
    const assetsDir = path.resolve(cwd, 'public', 'assets');
    if (!(await pathExists(assetsDir))) {
      return {
        uri,
        mimeType: 'application/json',
        text:
          JSON.stringify(
            {
              exists: false,
              assetsDir,
              count: 0,
              manifests: [],
            },
            null,
            2,
          ) + '\n',
      };
    }

    const found: Array<{
      id: string;
      type: string;
      manifestPath: string;
      totalBytes: number;
      files: AssetManifest['files'];
    }> = [];

    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && entry.name.endsWith('.manifest.json')) {
          try {
            const parsed = JSON.parse(await fs.readFile(full, 'utf8')) as Partial<AssetManifest>;
            found.push({
              id: parsed.id ?? path.basename(full, '.manifest.json'),
              type: parsed.type ?? 'model',
              manifestPath: path.relative(cwd, full).split(path.sep).join('/'),
              totalBytes: typeof parsed.metrics?.totalBytes === 'number' ? parsed.metrics.totalBytes : 0,
              files: parsed.files ?? {},
            });
          } catch {
            // skip unreadable manifest
          }
        }
      }
    };

    await walk(assetsDir);
    return {
      uri,
      mimeType: 'application/json',
      text:
        JSON.stringify(
          {
            exists: true,
            assetsDir,
            count: found.length,
            manifests: found,
          },
          null,
          2,
        ) + '\n',
    };
  }

  if (uri === 'stageblock://art-directions') {
    return {
      uri,
      mimeType: 'application/json',
      text:
        JSON.stringify(
          {
            cliVersion: CLI_VERSION,
            count: ART_DIRECTIONS.length,
            artDirections: ART_DIRECTIONS,
            slopChecklist: SLOP_CHECKLIST,
          },
          null,
          2,
        ) + '\n',
    };
  }

  throw new Error(
    `Unknown resource URI "${uri}". Available resources: ${MCP_RESOURCES.map((r) => r.uri).join(', ')}.`,
  );
}

async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<McpToolCallResult> {
  const def = TOOL_MAP.get(name);
  if (!def) {
    throw new Error(`Unknown tool "${name}".`);
  }
  assertAllowedKeys(name, args, def.inputSchema);

  if (name === 'create_project') {
    const dir = getReqString(args, 'dir');
    const template = getOptEnum<CreateTemplate>(args, 'template', [
      'blank',
      'minimal',
      'stylized',
      'architectural',
    ]);
    const world = getOptString(args, 'world');
    const direction = getOptString(args, 'direction');
    const cameraFraming = getOptEnum<CameraFramingPreset>(args, 'cameraFraming', [
      'ground-level',
      'eye-level',
      'low-drone',
    ]);
    const realism = getOptNumber(args, 'realism');
    const density = getOptNumber(args, 'density');
    const life = getOptNumber(args, 'life');
    const dials =
      realism !== undefined || density !== undefined || life !== undefined
        ? {
            ...(realism !== undefined ? { realism } : {}),
            ...(density !== undefined ? { density } : {}),
            ...(life !== undefined ? { life } : {}),
          }
        : undefined;
    const includeStarterMeshes = getOptBool(args, 'includeStarterMeshes');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const installSkill = getOptBool(args, 'installSkill');
    const force = getOptBool(args, 'force');

    const result = await createProject({
      dir,
      template,
      world,
      direction,
      dials,
      cameraFraming,
      includeStarterMeshes,
      profile,
      installSkill: installSkill ?? true,
      force,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'search_assets') {
    const query = getReqString(args, 'query');
    const sourceRaw = getOptString(args, 'source');
    const source = sourceRaw ? parseFetchSource(sourceRaw) : undefined;
    const type = getOptEnum<AssetType>(args, 'type', ASSET_TYPES) ?? 'model';
    const limit = getOptNumber(args, 'limit');
    const doFetch = getOptBool(args, 'fetch') ?? false;
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const res = getOptEnum<'1k' | '2k'>(args, 'res', ['1k', '2k']);
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const ktx2 = getOptBool(args, 'ktx2');
    const format = getOptEnum<AssetTextureFormat>(args, 'format', ['webp', 'ktx2']);
    const codec = getOptEnum<Ktx2Codec>(args, 'codec', ['etc1s', 'uastc']);
    const mood = getOptEnum<MoodPreset>(args, 'mood', MOOD_PRESETS);
    const nodeName = getOptString(args, 'nodeName');
    const largestMesh = getOptBool(args, 'largestMesh');
    const unlockBorder = getOptBool(args, 'unlockBorder');
    const maxTris = getOptNumber(args, 'maxTris');
    const height = getOptNumber(args, 'height');
    const maxDownloadMb = getOptNumber(args, 'maxDownloadMb');
    const timeoutMs = getOptNumber(args, 'timeoutMs');
    const cacheDir = getOptString(args, 'cacheDir');
    const assetName = getOptString(args, 'name');
    const seed = getOptNumber(args, 'seed');

    if (!doFetch) {
      const result = await searchAssets({
        source,
        query,
        type,
        limit,
        timeoutMs,
        env,
      });
      return makeToolSuccess(result as unknown as Record<string, unknown>);
    }

    const result = await fetchExternalAsset({
      source,
      query,
      type,
      res,
      outDir,
      profile,
      format,
      ktx2,
      codec,
      mood,
      nodeName,
      largestMesh,
      unlockBorder,
      maxTris,
      height,
      maxDownloadMb,
      timeoutMs,
      cacheDir,
      env,
      ...(assetName ? { name: assetName } : {}),
      ...(seed !== undefined ? { seed } : {}),
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'generate_3d_model') {
    const imagePath = getReqString(args, 'imagePath');
    const provider = getReqString(args, 'provider');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const height = getOptNumber(args, 'height');
    const maxTris = getOptNumber(args, 'maxTris');
    const maxTex = getOptNumber(args, 'maxTex');
    const mood = getOptEnum<MoodPreset>(args, 'mood', MOOD_PRESETS);
    const prompt = getOptString(args, 'prompt');
    const nodeName = getOptString(args, 'nodeName');
    const largestMesh = getOptBool(args, 'largestMesh');
    const unlockBorder = getOptBool(args, 'unlockBorder');
    const keepRaw = getOptBool(args, 'keepRaw');
    const pollIntervalMs = getOptNumber(args, 'pollIntervalMs');
    const timeoutMs = getOptNumber(args, 'timeoutMs');

    const result = await generateModel({
      imagePath,
      provider,
      outDir,
      name: assetName,
      height,
      maxTris,
      maxTex,
      mood,
      prompt,
      nodeName,
      largestMesh,
      unlockBorder,
      keepRaw,
      pollIntervalMs,
      timeoutMs,
      env,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'generate_pbr') {
    assertForbiddenMcpArg(
      args,
      'httpUrl',
      'httpUrl cannot be passed via MCP; configure STAGEBLOCK_IMAGE_URL on the server.',
    );
    const prompt = getReqString(args, 'prompt');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const provider = getOptEnum<ImageProviderName>(args, 'provider', IMAGE_PROVIDERS);
    const model = getOptString(args, 'model');
    const size = getOptNumber(args, 'size');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const format = getOptEnum<AssetTextureFormat>(args, 'format', ['webp', 'ktx2']);
    const ktx2 = getOptBool(args, 'ktx2');
    const codec = getOptEnum<Ktx2Codec>(args, 'codec', ['etc1s', 'uastc']);
    const seamMode = getOptEnum<PackPbrSeamMode>(args, 'seamMode', ['toroidal', 'masonry', 'none']);
    const normalStrength = getOptNumber(args, 'normalStrength');
    const roughnessMin = getOptNumber(args, 'roughnessMin');
    const roughnessMax = getOptNumber(args, 'roughnessMax');
    const metalness = getOptNumber(args, 'metalness');
    const mood = getOptEnum<MoodPreset>(args, 'mood', MOOD_PRESETS);
    const maxKb = getOptNumber(args, 'maxKb');
    const decal = getOptBool(args, 'decal');
    const chromaKey = getOptString(args, 'chromaKey');
    const inferenceMode = getOptEnum<PbrInferenceMode>(args, 'inferenceMode', ['auto', 'remote', 'local']);
    const keepRaw = getOptBool(args, 'keepRaw');
    const timeoutMs = getOptNumber(args, 'timeoutMs');
    const noCache = getOptBool(args, 'noCache');
    const cacheDir = getOptString(args, 'cacheDir');

    const result = await generatePbr({
      prompt,
      outDir,
      name: assetName,
      provider,
      model,
      size,
      profile,
      format,
      ktx2,
      codec,
      seamMode,
      normalStrength,
      roughnessMin,
      roughnessMax,
      metalness,
      mood,
      maxKb,
      decal,
      chromaKey,
      inferenceMode,
      keepRaw,
      timeoutMs,
      noCache,
      cacheDir,
      env,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'compile_pbr') {
    assertForbiddenMcpArg(
      args,
      'inferenceUrl',
      'inferenceUrl cannot be passed via MCP; configure STAGEBLOCK_PBR_INFERENCE_URL on the server.',
    );
    const albedoPath = getReqString(args, 'albedoPath');
    const heightPath = getOptString(args, 'heightPath');
    const delight = getOptBool(args, 'delight');
    const estimateNormals = getOptBool(args, 'estimateNormals');
    const decal = getOptBool(args, 'decal');
    const explicitAutoHeight = getOptBool(args, 'autoHeight');
    const autoHeight =
      explicitAutoHeight !== undefined
        ? explicitAutoHeight
        : !heightPath && !estimateNormals && !decal;

    const alphaPath = getOptString(args, 'alphaPath');
    const alphaTest = getOptNumber(args, 'alphaTest');
    const chromaKey = getOptString(args, 'chromaKey');
    const chromaTolerance = getOptNumber(args, 'chromaTolerance');
    const chromaFeather = getOptNumber(args, 'chromaFeather');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const size = getOptNumber(args, 'size');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const format = getOptEnum<AssetTextureFormat>(args, 'format', ['webp', 'ktx2']);
    const ktx2 = getOptBool(args, 'ktx2');
    const codec = getOptEnum<Ktx2Codec>(args, 'codec', ['etc1s', 'uastc']);
    const seamMode = getOptEnum<PackPbrSeamMode>(args, 'seamMode', ['toroidal', 'masonry', 'none']);
    const maxKb = getOptNumber(args, 'maxKb');
    const normalStrength = getOptNumber(args, 'normalStrength');
    const roughnessMin = getOptNumber(args, 'roughnessMin');
    const roughnessMax = getOptNumber(args, 'roughnessMax');
    const metalness = getOptNumber(args, 'metalness');
    const mood = getOptEnum<MoodPreset>(args, 'mood', MOOD_PRESETS);
    const inferenceMode = getOptEnum<PbrInferenceMode>(args, 'inferenceMode', [
      'auto',
      'remote',
      'local',
    ]);

    const result: PackPbrResult = await packPbr({
      albedoPath,
      heightPath,
      autoHeight,
      delight,
      estimateNormals,
      decal,
      alphaPath,
      alphaTest,
      chromaKey,
      chromaTolerance,
      chromaFeather,
      outDir,
      name: assetName,
      size,
      profile,
      format,
      ktx2,
      codec,
      seamMode,
      tile: seamMode !== undefined ? seamMode !== 'none' : undefined,
      maxKb,
      normalStrength,
      roughnessMin,
      roughnessMax,
      metalness,
      mood,
      inferenceMode,
      env,
    });

    const imageBlocks: McpContentBlock[] = [];
    let imagePreviewNote: string | undefined;
    const diffuseRel = result.manifest.files.diffuse;
    if (diffuseRel) {
      const lower = diffuseRel.toLowerCase();
      if (lower.endsWith('.webp') || lower.endsWith('.png')) {
        const diffuseFullPath = path.join(result.outputDir, diffuseRel);
        const st = await fs.stat(diffuseFullPath);
        if (st.size < MAX_INLINE_DIFFUSE_BYTES) {
          imageBlocks.push(
            await readImageBlock(
              diffuseFullPath,
              lower.endsWith('.png') ? 'image/png' : 'image/webp',
            ),
          );
        } else {
          imagePreviewNote = `Inline diffuse image preview omitted because ${diffuseRel} (${st.size} bytes) is >= 2 MB.`;
        }
      } else {
        imagePreviewNote = `Inline diffuse image preview omitted for "${diffuseRel}" (only .webp/.png < 2 MB are attached inline; .ktx2 requires GPU transcoding).`;
      }
    }

    const structured: Record<string, unknown> = {
      ...(result as unknown as Record<string, unknown>),
      ...(imagePreviewNote ? { imagePreviewNote } : {}),
    };
    return makeToolSuccess(structured, imageBlocks);
  }

  if (name === 'inspect_views') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    assertSafeNavigationUrl(url, { allowRemote: false, env });
    const outDir = getOptString(args, 'outDir') ?? '.stageblock/inspect';
    const sizeStr = getOptString(args, 'size') ?? '1280x720';
    const { width, height } = parseVideoSize(sizeStr);
    const perfDpr = getOptNumber(args, 'perfDpr');
    const views = getOptViews(args);
    const refImagePath = getOptString(args, 'refImagePath');
    const refsDir = getOptString(args, 'refsDir');
    const motionStrip = getOptBool(args, 'motionStrip');
    const motionFrames = getOptNumber(args, 'motionFrames');
    const contactSheet = getOptBool(args, 'contactSheet');
    const preserveRuns = getOptBool(args, 'preserveRuns');
    const isStudioScene = getOptBool(args, 'isStudioScene');
    const blueprintPath = getOptString(args, 'blueprintPath');
    const autoZoomDefects = getOptBool(args, 'autoZoomDefects');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;
    const waitMs = getOptNumber(args, 'waitMs');
    const includeImages = getOptBool(args, 'includeImages') ?? true;

    const result: InspectResult = await withSerializedBrowserUrl(url, () =>
      inspectScene({
        url,
        outDir,
        width,
        height,
        ...(perfDpr !== undefined ? { perfDpr } : {}),
        views,
        refImagePath,
        refsDir,
        motionStrip,
        motionFrames,
        contactSheet,
        preserveRuns,
        isStudioScene,
        blueprintPath,
        autoZoomDefects,
        reuseSession,
        waitMs,
      }),
    );

    const imageBlocks: McpContentBlock[] = [];
    if (includeImages) {
      for (const cap of result.captures) {
        imageBlocks.push(await readImageBlock(cap.path, 'image/png'));
      }
      for (const defect of result.defectCaptures ?? []) {
        imageBlocks.push(await readImageBlock(defect.path, 'image/png'));
      }
      if (result.comparePath) {
        imageBlocks.push(await readImageBlock(result.comparePath, 'image/png'));
      }
      if (result.visualCheck?.contactSheetPath) {
        imageBlocks.push(await readImageBlock(result.visualCheck.contactSheetPath, 'image/png'));
      }
    }

    return makeToolSuccess(result as unknown as Record<string, unknown>, imageBlocks);
  }

  if (name === 'audit_scene') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    assertSafeNavigationUrl(url, { allowRemote: false, env });
    const projectDir = getOptString(args, 'projectDir');
    const outDir = getOptString(args, 'outDir') ?? '.stageblock/audit';
    const sizeStr = getOptString(args, 'size') ?? '1280x720';
    const { width, height } = parseVideoSize(sizeStr);
    const perfDpr = getOptNumber(args, 'perfDpr');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;
    const waitMs = getOptNumber(args, 'waitMs');
    const includeImage = getOptBool(args, 'includeImage') ?? true;

    const inspectResult = await withSerializedBrowserUrl(url, () =>
      inspectScene({
        url,
        outDir,
        width,
        height,
        ...(perfDpr !== undefined ? { perfDpr } : {}),
        views: ['hero'],
        reuseSession,
        autoZoomDefects: false,
        waitMs,
      }),
    );

    let doctor: DoctorResult | undefined;
    if (projectDir) {
      doctor = await runDoctor({ dir: projectDir });
    }

    const heroCapture =
      inspectResult.captures.find((c) => c.view === 'hero') ?? inspectResult.captures[0];
    const heroImagePath = heroCapture ? heroCapture.path : null;

    const auditPass = Boolean(
      inspectResult.audit &&
        (inspectResult.audit as { pass?: unknown }).pass === true,
    );
    const doctorError = Boolean(doctor && doctor.status === 'ERROR');
    const doctorWarn = Boolean(doctor && doctor.status === 'WARN');

    const pass =
      !doctorError &&
      inspectResult.status !== 'FAIL' &&
      inspectResult.consoleErrors.length === 0 &&
      inspectResult.pageErrors.length === 0 &&
      auditPass;

    const status: 'OK' | 'WARN' | 'FAIL' =
      doctorError || inspectResult.status === 'FAIL'
        ? 'FAIL'
        : inspectResult.status === 'WARN' || doctorWarn || !auditPass
          ? 'WARN'
          : 'OK';

    const warnings = [
      ...(inspectResult.warnings ?? []),
      ...(doctor
        ? doctor.checks
            .filter((c) => c.status !== 'pass')
            .map((c) => `[doctor:${c.id}] ${c.message}`)
        : []),
    ];

    const structured: Record<string, unknown> = {
      status,
      url: inspectResult.url,
      pass,
      audit: inspectResult.audit,
      consoleErrors: inspectResult.consoleErrors,
      pageErrors: inspectResult.pageErrors,
      warnings,
      heroImagePath,
      ...(doctor ? { doctor } : {}),
    };

    const imageBlocks: McpContentBlock[] = [];
    if (includeImage && heroImagePath) {
      imageBlocks.push(await readImageBlock(heroImagePath, 'image/png'));
    }

    return makeToolSuccess(structured, imageBlocks);
  }

  if (name === 'compare_reference') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const refImagePathRaw = getReqString(args, 'refImagePath');
    const url = getOptString(args, 'url');
    const heroImagePathRaw = getOptString(args, 'heroImagePath');
    if (!heroImagePathRaw && !url) {
      throw new Error(
        'compare_reference requires either "heroImagePath" or "url" alongside "refImagePath".',
      );
    }
    if (!heroImagePathRaw && url) {
      assertSafeNavigationUrl(url, { allowRemote: false, env });
    }

    const outDir = path.resolve(getOptString(args, 'outDir') ?? '.stageblock/compare');
    const sizeStr = getOptString(args, 'size') ?? '1280x720';
    const { width, height } = parseVideoSize(sizeStr);
    const waitMs = getOptNumber(args, 'waitMs');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;
    const panelWidth = Math.round(getOptNumber(args, 'panelWidth') ?? 640);
    const panelHeight = Math.round(getOptNumber(args, 'panelHeight') ?? 480);

    if (!Number.isFinite(panelWidth) || panelWidth < 64) {
      throw new Error(`Invalid panelWidth (${panelWidth}); must be >= 64.`);
    }
    if (!Number.isFinite(panelHeight) || panelHeight < 64) {
      throw new Error(`Invalid panelHeight (${panelHeight}); must be >= 64.`);
    }

    const resolvedRefPath = path.resolve(refImagePathRaw);
    await fs.stat(resolvedRefPath);

    let resolvedHeroPath: string;
    let inspectResult: InspectResult | undefined;
    if (heroImagePathRaw) {
      resolvedHeroPath = path.resolve(heroImagePathRaw);
      await fs.stat(resolvedHeroPath);
    } else {
      inspectResult = await withSerializedBrowserUrl(url!, () =>
        inspectScene({
          url: url!,
          outDir,
          width,
          height,
          views: ['hero'],
          reuseSession,
          autoZoomDefects: false,
          waitMs,
        }),
      );
      const heroCap =
        inspectResult.captures.find((c) => c.view === 'hero') ?? inspectResult.captures[0];
      if (!heroCap) {
        throw new Error('inspectScene did not produce a hero.png capture for comparison.');
      }
      resolvedHeroPath = heroCap.path;
    }

    const compareOut = path.join(outDir, 'compare.png');
    const cmp = await composePerceptualCompare(
      resolvedHeroPath,
      resolvedRefPath,
      compareOut,
      panelWidth,
      panelHeight,
    );

    const structured: Record<string, unknown> = {
      status: inspectResult ? inspectResult.status : 'OK',
      comparePath: cmp.path,
      heroPath: resolvedHeroPath,
      refImagePath: resolvedRefPath,
      width: cmp.width,
      height: cmp.height,
      bytes: cmp.bytes,
      lumaDiffMean: cmp.metrics.lumaDiffMean,
      rgbDiffMean: cmp.metrics.rgbDiffMean,
      perceptualDiff: cmp.metrics,
      ...(inspectResult ? { inspect: inspectResult } : {}),
    };

    const imageBlock = await readImageBlock(cmp.path, 'image/png');
    return makeToolSuccess(structured, [imageBlock]);
  }

  if (name === 'record_video') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    assertForbiddenMcpArg(
      args,
      'ffmpegPath',
      'ffmpegPath cannot be passed via MCP; configure FFMPEG_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    assertSafeNavigationUrl(url, { allowRemote: false, env });
    const durationSec = getReqNumber(args, 'durationSec');
    const fps = getOptNumber(args, 'fps') ?? 30;
    const sizeStr = getOptString(args, 'size') ?? '1920x1080';
    const { width, height } = parseVideoSize(sizeStr);
    const loopOverlapSec = getOptNumber(args, 'loopOverlapSec') ?? 0;
    const audioPath = getOptString(args, 'audioPath');
    const outPath = getOptString(args, 'outPath') ?? 'output.mp4';
    const waitMs = getOptNumber(args, 'waitMs');

    const result = await withSerializedBrowserUrl(url, () =>
      recordSceneVideo({
        url,
        durationSec,
        fps,
        width,
        height,
        loopOverlapSec,
        audioPath,
        outPath,
        waitMs,
      }),
    );
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  // --- 7 CLI-Parity Tools ---
  if (name === 'fetch_geo') {
    assertForbiddenMcpArg(args, 'overpassUrl', 'overpassUrl cannot be passed via MCP.');
    assertForbiddenMcpArg(args, 'demUrl', 'demUrl cannot be passed via MCP.');
    const lat = getReqNumber(args, 'lat');
    const lon = getReqNumber(args, 'lon');
    const radiusMeters = getOptNumber(args, 'radiusMeters');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const provider = getOptEnum<GeoProviderKind>(args, 'provider', GEO_PROVIDERS);
    const demProvider = getOptEnum<DemProviderKind>(args, 'demProvider', DEM_PROVIDERS);
    const zoom = getOptNumber(args, 'zoom');
    const gridSize = getOptNumber(args, 'gridSize');
    const googleApiKey = getOptString(args, 'googleApiKey');
    const cesiumToken = getOptString(args, 'cesiumToken');
    const cesiumAssetId = getOptNumber(args, 'cesiumAssetId');
    const timeoutMs = getOptNumber(args, 'timeoutMs');

    const result = await fetchGeo({
      lat,
      lon,
      radiusMeters,
      outDir,
      name: assetName,
      provider,
      demProvider,
      zoom,
      gridSize,
      googleApiKey,
      cesiumToken,
      cesiumAssetId,
      timeoutMs,
      env,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'ingest_model') {
    const inputPath = getReqString(args, 'inputPath');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const height = getOptNumber(args, 'height');
    const maxTris = getOptNumber(args, 'maxTris');
    const maxTex = getOptNumber(args, 'maxTex');
    const mood = getOptEnum<MoodPreset>(args, 'mood', MOOD_PRESETS);
    const nodeName = getOptString(args, 'nodeName');
    const largestMesh = getOptBool(args, 'largestMesh');
    const unlockBorder = getOptBool(args, 'unlockBorder');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const format = getOptEnum<AssetTextureFormat>(args, 'format', ['webp', 'ktx2']);
    const ktx2 = getOptBool(args, 'ktx2');
    const codec = getOptEnum<Ktx2Codec>(args, 'codec', ['etc1s', 'uastc']);

    const result = await ingestAsset({
      inputPath,
      outDir,
      name: assetName,
      height,
      maxTris,
      maxTex,
      mood,
      nodeName,
      largestMesh,
      unlockBorder,
      profile,
      format,
      ktx2,
      codec,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'ingest_splat') {
    const inputPath = getReqString(args, 'inputPath');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const format = getOptEnum<SplatOutputFormat>(args, 'format', ['spz', 'splat']);
    const maxSplats = getOptNumber(args, 'maxSplats');
    const minAlpha = getOptNumber(args, 'minAlpha');
    const height = getOptNumber(args, 'height');
    const scale = getOptNumber(args, 'scale');
    const maxKb = getOptNumber(args, 'maxKb');
    const preserveOrigin = getOptBool(args, 'preserveOrigin');
    const flipY = getOptBool(args, 'flipY');

    const result = await ingestSplat({
      inputPath,
      outDir,
      name: assetName,
      format,
      maxSplats,
      minAlpha,
      height,
      scale,
      maxKb,
      preserveOrigin,
      flipY,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'pack_card') {
    const inputPath = getReqString(args, 'inputPath');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
    const size = getOptNumber(args, 'size');
    const bleedPx = getOptNumber(args, 'bleedPx');
    const alphaTest = getOptNumber(args, 'alphaTest');
    const chromaKey = getOptString(args, 'chromaKey');
    const chromaTolerance = getOptNumber(args, 'chromaTolerance');
    const chromaFeather = getOptNumber(args, 'chromaFeather');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const format = getOptEnum<AssetTextureFormat>(args, 'format', ['webp', 'ktx2']);
    const ktx2 = getOptBool(args, 'ktx2');
    const codec = getOptEnum<Ktx2Codec>(args, 'codec', ['etc1s', 'uastc']);
    const maxKb = getOptNumber(args, 'maxKb');

    const result = await packCard({
      inputPath,
      outDir,
      name: assetName,
      size,
      bleedPx,
      alphaTest,
      chromaKey,
      chromaTolerance,
      chromaFeather,
      profile,
      format,
      ktx2,
      codec,
      maxKb,
    });

    const imageBlocks: McpContentBlock[] = [];
    const lowerOut = result.outputPath.toLowerCase();
    if (lowerOut.endsWith('.webp') || lowerOut.endsWith('.png')) {
      const st = await fs.stat(result.outputPath);
      if (st.size < MAX_INLINE_DIFFUSE_BYTES) {
        imageBlocks.push(
          await readImageBlock(
            result.outputPath,
            lowerOut.endsWith('.png') ? 'image/png' : 'image/webp',
          ),
        );
      }
    }
    return makeToolSuccess(result as unknown as Record<string, unknown>, imageBlocks);
  }

  if (name === 'compress_ktx2') {
    const inputPath = getReqString(args, 'inputPath');
    const outDir = getOptString(args, 'outDir');
    const assetName = getOptString(args, 'name');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const codec = getOptEnum<Ktx2Codec>(args, 'codec', ['etc1s', 'uastc']);
    const size = getOptNumber(args, 'size');
    const normal = getOptBool(args, 'normal');
    const linear = getOptBool(args, 'linear');
    const flipY = getOptBool(args, 'flipY');
    const mipmaps = getOptBool(args, 'mipmaps');
    const maxKb = getOptNumber(args, 'maxKb');

    const result = await compressKtx2({
      inputPath,
      outDir,
      name: assetName,
      profile,
      codec,
      size,
      normal,
      linear,
      flipY,
      mipmaps,
      maxKb,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'doctor_project') {
    const dir = getOptString(args, 'dir') ?? cwd;
    const assetsDir = getOptString(args, 'assetsDir');
    const maxAssetsMb = getOptNumber(args, 'maxAssetsMb');
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const registryDir = getOptString(args, 'registryDir');
    const fix = getOptBool(args, 'fix');

    const result = await runDoctor({
      dir,
      assetsDir,
      maxAssetsMb,
      profile,
      registryDir,
      fix,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'add_blocks') {
    const blocks = getOptStringArray(args, 'blocks') ?? [];
    const all = getOptBool(args, 'all') ?? false;
    const dir = getOptString(args, 'dir') ?? cwd;
    const registryDir = getOptString(args, 'registryDir');
    const from = getOptString(args, 'from');
    const force = getOptBool(args, 'force');

    if (from) {
      if (/^https?:\/\//i.test(from.trim()) && env.STAGEBLOCK_MCP_ALLOW_REMOTE_BLOCKS !== '1') {
        throw new Error(
          'Remote block URLs in add_blocks are disabled in MCP by default. Pass a local directory path, or set STAGEBLOCK_MCP_ALLOW_REMOTE_BLOCKS=1 on the server.',
        );
      }
      const result = await installExternalBlocks({
        dir,
        blocks,
        from,
        force,
      });
      return makeToolSuccess(result as unknown as Record<string, unknown>);
    }

    const result = await addBlocks({
      blocks,
      all,
      dir,
      registryDir,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  // --- 4 Live Warm-Session Bridge Tools ---
  if (name === 'query_scene') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    const sizeStr = getOptString(args, 'size');
    const perfDpr = getOptNumber(args, 'perfDpr');
    const waitMs = getOptNumber(args, 'waitMs');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;

    return await withWarmBridgeSession(
      { url, sizeStr, perfDpr, waitMs, reuseSession, env },
      async ({ session, lease }) => {
        const hasQuery = await session.evaluate<boolean>(
          'Boolean(window.__stageblock && typeof window.__stageblock.getSceneGraph === "function")',
        );
        if (!hasQuery) {
          throw new Error(
            'window.__stageblock.getSceneGraph() is unavailable on the page. Sync Stage Kit lens.ts (v3.0+).',
          );
        }
        const sceneGraph = await session.evaluate<Record<string, unknown>>(
          'window.__stageblock.getSceneGraph()',
        );
        const structured: Record<string, unknown> = {
          status: 'OK',
          url,
          driver: session.driver,
          reusedSession: lease.reused,
          sceneGraph,
          consoleErrors: [...session.consoleErrors],
          pageErrors: [...session.pageErrors],
        };
        return makeToolSuccess(structured);
      },
    );
  }

  if (name === 'patch_scene') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    const patch = getReqObject(args, 'patch');
    const sizeStr = getOptString(args, 'size');
    const perfDpr = getOptNumber(args, 'perfDpr');
    const outDir = getOptString(args, 'outDir');
    const includeImage = getOptBool(args, 'includeImage') ?? true;
    const waitMs = getOptNumber(args, 'waitMs');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;

    return await withWarmBridgeSession(
      { url, sizeStr, perfDpr, waitMs, reuseSession, env },
      async ({ session, lease, captureScreenshotPng }) => {
        const hasPatch = await session.evaluate<boolean>(
          'Boolean(window.__stageblock && typeof window.__stageblock.patch === "function")',
        );
        if (!hasPatch) {
          throw new Error(
            'window.__stageblock.patch() is unavailable on the page. Sync Stage Kit lens.ts (v3.0+).',
          );
        }
        const patchResult = await session.evaluate<{ applied?: string[]; warnings?: string[] }>(
          `window.__stageblock.patch(${JSON.stringify(patch)})`,
        );

        const imageBlocks: McpContentBlock[] = [];
        let imagePath: string | undefined;
        if (includeImage) {
          const outFile = outDir ? path.join(path.resolve(outDir), 'patch.png') : undefined;
          const shot = await captureScreenshotPng(outFile);
          imagePath = shot.path;
          imageBlocks.push({
            type: 'image',
            data: shot.base64,
            mimeType: 'image/png',
          });
        }

        const structured: Record<string, unknown> = {
          status: 'OK',
          url,
          driver: session.driver,
          reusedSession: lease.reused,
          applied: patchResult?.applied ?? [],
          warnings: patchResult?.warnings ?? [],
          ...(imagePath ? { imagePath } : {}),
          consoleErrors: [...session.consoleErrors],
          pageErrors: [...session.pageErrors],
        };
        return makeToolSuccess(structured, imageBlocks);
      },
    );
  }

  if (name === 'inspect_entity') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    const entityName = getReqString(args, 'entityName');
    const margin = getOptNumber(args, 'margin');
    const sizeStr = getOptString(args, 'size');
    const perfDpr = getOptNumber(args, 'perfDpr');
    const outDir = getOptString(args, 'outDir');
    const includeImage = getOptBool(args, 'includeImage') ?? true;
    const waitMs = getOptNumber(args, 'waitMs');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;

    return await withWarmBridgeSession(
      { url, sizeStr, perfDpr, waitMs, reuseSession, env },
      async ({ session, lease, captureScreenshotPng }) => {
        const hasFocus = await session.evaluate<boolean>(
          'Boolean(window.__stageblock && typeof window.__stageblock.focusEntity === "function")',
        );
        if (!hasFocus) {
          throw new Error(
            'window.__stageblock.focusEntity() is unavailable on the page. Sync Stage Kit lens.ts (v3.0+).',
          );
        }

        const focusOpts = margin !== undefined ? { margin } : {};
        const camera = await session.evaluate<CameraPose | null>(
          `window.__stageblock.focusEntity(${JSON.stringify(entityName)}, ${JSON.stringify(focusOpts)})`,
        );
        if (!camera) {
          throw new Error(`Entity "${entityName}" was not found in the live scene.`);
        }

        // Gather matching entity metadata from getSceneGraph when available
        const entityMeta = await session.evaluate<Record<string, unknown> | null>(
          `(() => {
            if (!window.__stageblock || typeof window.__stageblock.getSceneGraph !== 'function') return null;
            const g = window.__stageblock.getSceneGraph();
            const entities = Array.isArray(g && g.entities) ? g.entities : [];
            const needle = ${JSON.stringify(entityName.trim().toLowerCase())};
            return entities.find((e) => typeof e.name === 'string' && e.name.toLowerCase() === needle)
              || entities.find((e) => typeof e.name === 'string' && e.name.toLowerCase().includes(needle))
              || null;
          })()`,
        );

        const imageBlocks: McpContentBlock[] = [];
        let imagePath: string | undefined;
        if (includeImage) {
          const slug = entityName
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'entity';
          const outFile = outDir ? path.join(path.resolve(outDir), `entity-${slug}.png`) : undefined;
          const shot = await captureScreenshotPng(outFile);
          imagePath = shot.path;
          imageBlocks.push({
            type: 'image',
            data: shot.base64,
            mimeType: 'image/png',
          });
        }

        const structured: Record<string, unknown> = {
          status: 'OK',
          url,
          driver: session.driver,
          reusedSession: lease.reused,
          entityName,
          camera,
          ...(entityMeta ? { entity: entityMeta } : {}),
          ...(imagePath ? { imagePath } : {}),
          consoleErrors: [...session.consoleErrors],
          pageErrors: [...session.pageErrors],
        };
        return makeToolSuccess(structured, imageBlocks);
      },
    );
  }

  if (name === 'validate_blueprint') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getReqString(args, 'url');
    const blueprintPathRaw = getOptString(args, 'blueprintPath');
    const inlineBlueprint = getOptObject(args, 'blueprint');
    const sizeStr = getOptString(args, 'size');
    const perfDpr = getOptNumber(args, 'perfDpr');
    const waitMs = getOptNumber(args, 'waitMs');
    const reuseSession = getOptBool(args, 'reuseSession') ?? true;

    let blueprintSpec: Record<string, unknown>;
    let resolvedBlueprintPath: string | undefined;
    if (inlineBlueprint) {
      blueprintSpec = inlineBlueprint;
    } else {
      const targetPath = path.resolve(cwd, blueprintPathRaw ?? path.join('.stageblock', 'blueprint.json'));
      if (!(await pathExists(targetPath))) {
        throw new Error(
          `Blueprint file not found at "${targetPath}". Pass "blueprintPath" or inline "blueprint" object.`,
        );
      }
      const parsed = JSON.parse(await fs.readFile(targetPath, 'utf8')) as unknown;
      if (!isPlainObject(parsed)) {
        throw new Error(`Blueprint file "${targetPath}" must contain a JSON object.`);
      }
      blueprintSpec = parsed;
      resolvedBlueprintPath = targetPath;
    }

    return await withWarmBridgeSession(
      { url, sizeStr, perfDpr, waitMs, reuseSession, env },
      async ({ session, lease }) => {
        const hasValidate = await session.evaluate<boolean>(
          'Boolean(window.__stageblock && typeof window.__stageblock.validateBlueprint === "function")',
        );
        if (!hasValidate) {
          throw new Error(
            'window.__stageblock.validateBlueprint() is unavailable on the page. Sync Stage Kit lens.ts (v3.0+).',
          );
        }
        const report = await session.evaluate<BlueprintValidationReport>(
          `window.__stageblock.validateBlueprint(${JSON.stringify(blueprintSpec)})`,
        );

        const structured: Record<string, unknown> = {
          status: report?.pass ? 'OK' : 'FAIL',
          pass: Boolean(report?.pass),
          url,
          driver: session.driver,
          reusedSession: lease.reused,
          ...(resolvedBlueprintPath ? { blueprintPath: resolvedBlueprintPath } : {}),
          report,
          consoleErrors: [...session.consoleErrors],
          pageErrors: [...session.pageErrors],
        };
        return makeToolSuccess(structured);
      },
    );
  }

  if (name === 'auto_fix_scene') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getOptString(args, 'url');
    if (url) {
      assertSafeNavigationUrl(url, { allowRemote: false, env });
    }
    const fixOpts = {
      url,
      specPath: getOptString(args, 'specPath'),
      dir: getOptString(args, 'dir') ?? cwd,
      write: getOptBool(args, 'write'),
      patchOut: getOptString(args, 'patchOut'),
      floatTolerance: getOptNumber(args, 'floatTolerance'),
      overlapTolerance: getOptNumber(args, 'overlapTolerance'),
    };
    const result = url
      ? await withSerializedBrowserUrl(url, () => runFixScene(fixOpts))
      : await runFixScene(fixOpts);
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'plan_world') {
    const world = getReqString(args, 'world');
    const direction = getOptString(args, 'direction');
    const cameraFraming = getOptEnum<CameraFramingPreset>(args, 'cameraFraming', [
      'ground-level',
      'eye-level',
      'low-drone',
    ]);
    const realism = getOptNumber(args, 'realism');
    const density = getOptNumber(args, 'density');
    const life = getOptNumber(args, 'life');
    const dials =
      realism !== undefined || density !== undefined || life !== undefined
        ? {
            ...(realism !== undefined ? { realism } : {}),
            ...(density !== undefined ? { density } : {}),
            ...(life !== undefined ? { life } : {}),
          }
        : undefined;
    const dir = getOptString(args, 'dir');
    const outPath = getOptString(args, 'outPath');
    const write = getOptBool(args, 'write');
    const result = await runPlanWorld({
      world,
      direction,
      dials,
      cameraFraming,
      dir,
      outPath,
      write,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'verify_scene') {
    assertForbiddenMcpArg(
      args,
      'chromePath',
      'chromePath cannot be passed via MCP; configure CHROME_PATH on the server.',
    );
    const url = getOptString(args, 'url');
    if (url) {
      assertSafeNavigationUrl(url, { allowRemote: false, env });
    }
    const verifyOpts = {
      url,
      candidateImage: getOptString(args, 'candidateImage'),
      goldenPath: getOptString(args, 'goldenPath'),
      updateGolden: getOptBool(args, 'updateGolden'),
      forceGolden: getOptBool(args, 'forceGolden'),
      outDir: getOptString(args, 'outDir'),
      size: getOptString(args, 'size'),
      waitMs: getOptNumber(args, 'waitMs'),
      minSsim: getOptNumber(args, 'minSsim'),
      minScore: getOptNumber(args, 'minScore'),
      maxDrawCalls: getOptNumber(args, 'maxDrawCalls'),
      maxPasses: getOptNumber(args, 'maxPasses'),
      blueprintPath: getOptString(args, 'blueprintPath'),
      refsDir: getOptString(args, 'refsDir'),
      strictVisual: getOptBool(args, 'strictVisual'),
      isStudioScene: getOptBool(args, 'isStudioScene'),
    };
    const result = url
      ? await withSerializedBrowserUrl(url, () => runVerifyScene(verifyOpts))
      : await runVerifyScene(verifyOpts);
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'fetch_refs') {
    const rawShots = args.shots;
    let shots: Record<string, string[]> | undefined;
    if (isPlainObject(rawShots)) {
      shots = {};
      for (const [k, v] of Object.entries(rawShots)) {
        if (Array.isArray(v)) {
          const list = v.filter((item): item is string => typeof item === 'string');
          if (list.length > 0) shots[k] = list;
        }
      }
    }
    const result = await fetchReferencePhotos({
      dir: getOptString(args, 'dir') ?? cwd,
      outDir: getOptString(args, 'outDir'),
      planPath: getOptString(args, 'planPath'),
      blueprintPath: getOptString(args, 'blueprintPath'),
      shots,
      perShot: getOptNumber(args, 'perShot'),
      width: getOptNumber(args, 'width'),
      rejectPath: getOptString(args, 'rejectPath'),
      timeoutMs: getOptNumber(args, 'timeoutMs'),
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  throw new Error(`Unknown tool "${name}".`);
}

export async function handleMcpRequest(
  request: unknown,
  options: { env?: NodeJS.ProcessEnv; cwd?: string } = {},
): Promise<JsonRpcResponse | null> {
  if (!isPlainObject(request)) {
    return jsonRpcError(null, -32600, 'Invalid Request: expected JSON object.');
  }

  const hasId = Object.prototype.hasOwnProperty.call(request, 'id') && request.id !== undefined;
  const rawId = hasId ? request.id : null;
  const id: string | number | null =
    typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null;

  if (request.jsonrpc !== '2.0' || typeof request.method !== 'string' || !request.method) {
    return jsonRpcError(id, -32600, 'Invalid Request: expected jsonrpc="2.0" and string method.');
  }

  const method = request.method;
  const params = isPlainObject(request.params) ? request.params : undefined;
  const cwd = options.cwd ?? process.cwd();

  // Notifications have no `id` and MUST NOT emit a response.
  if (!hasId) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion =
      params && typeof params.protocolVersion === 'string' ? params.protocolVersion : undefined;
    const protocolVersion =
      requestedVersion &&
      (MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;

    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: {
          name: 'stageblock',
          version: CLI_VERSION,
        },
      },
    };
  }

  if (method === 'ping') {
    return {
      jsonrpc: '2.0',
      id,
      result: {},
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        resources: MCP_RESOURCES,
      },
    };
  }

  if (method === 'resources/read') {
    if (!params || typeof params.uri !== 'string' || !params.uri.trim()) {
      return jsonRpcError(id, -32602, 'Invalid params: "uri" string is required for resources/read.');
    }
    try {
      const content = await readMcpResource(params.uri.trim(), cwd);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [content],
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return jsonRpcError(id, -32602, message);
    }
  }

  if (method === 'tools/call') {
    if (!params || typeof params.name !== 'string' || !params.name.trim()) {
      return jsonRpcError(id, -32602, 'Invalid params: "name" string is required for tools/call.');
    }

    const toolName = params.name;
    if (!TOOL_MAP.has(toolName)) {
      return jsonRpcError(id, -32602, `Unknown tool "${toolName}".`);
    }

    let toolArgs: Record<string, unknown> = {};
    if (params.arguments !== undefined) {
      if (!isPlainObject(params.arguments)) {
        return jsonRpcError(
          id,
          -32602,
          'Invalid params: "arguments" must be a JSON object when provided.',
        );
      }
      toolArgs = params.arguments;
    }

    try {
      const toolResult = await executeToolCall(
        toolName,
        toolArgs,
        options.env ?? process.env,
        cwd,
      );
      return {
        jsonrpc: '2.0',
        id,
        result: toolResult,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        jsonrpc: '2.0',
        id,
        result: makeToolError(message),
      };
    }
  }

  return jsonRpcError(id, -32601, `Method not found: "${method}".`);
}

export async function runMcpServer(options: McpServerOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const maxLineBytes = Math.max(1, Math.floor(options.maxLineBytes ?? 16 * 1024 * 1024));
  const maxConcurrentRequests = Math.max(1, Math.floor(options.maxConcurrentRequests ?? 4));

  const isStdout = output === process.stdout;
  const origLog = console.log;
  const origInfo = console.info;
  const origDebug = console.debug;

  if (isStdout) {
    console.log = (...args: unknown[]) => console.error(...args);
    console.info = (...args: unknown[]) => console.error(...args);
    console.debug = (...args: unknown[]) => console.error(...args);
  }

  const inFlight = new Set<Promise<void>>();
  const pendingQueue: string[] = [];
  let activeCount = 0;
  let drainWaiters: Array<() => void> = [];

  const writeResponse = (res: JsonRpcResponse): void => {
    output.write(`${JSON.stringify(res)}\n`);
  };

  const processLine = async (rawLine: string): Promise<void> => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      writeResponse(jsonRpcError(null, -32700, `Parse error: ${msg}`));
      return;
    }

    const response = await handleMcpRequest(parsed, { env, cwd });
    if (response !== null) {
      writeResponse(response);
    }
  };

  const pump = (): void => {
    while (activeCount < maxConcurrentRequests && pendingQueue.length > 0) {
      const nextLine = pendingQueue.shift()!;
      activeCount++;
      const p = processLine(nextLine)
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          writeResponse(jsonRpcError(null, -32603, `Internal error: ${msg}`));
        })
        .finally(() => {
          activeCount--;
          inFlight.delete(p);
          pump();
          if (activeCount === 0 && pendingQueue.length === 0 && drainWaiters.length > 0) {
            const waiters = drainWaiters.splice(0, drainWaiters.length);
            for (const wake of waiters) wake();
          }
        });
      inFlight.add(p);
    }
  };

  const enqueueLine = (rawLine: string): void => {
    if (!rawLine.trim()) return;
    pendingQueue.push(rawLine);
    pump();
  };

  let lineChunks: Buffer[] = [];
  let lineBytes = 0;
  let discardingOversized = false;

  const emitOversizedError = (): void => {
    writeResponse(
      jsonRpcError(
        null,
        -32600,
        `Invalid Request: JSON-RPC line exceeds maximum size of ${maxLineBytes} bytes.`,
      ),
    );
  };

  const consumeChunk = (chunk: Buffer | Uint8Array | string): void => {
    const buf =
      typeof chunk === 'string'
        ? Buffer.from(chunk, 'utf8')
        : Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);

    let offset = 0;
    while (offset < buf.length) {
      const nlIdx = buf.indexOf(0x0a, offset);
      if (discardingOversized) {
        if (nlIdx === -1) break;
        discardingOversized = false;
        offset = nlIdx + 1;
        continue;
      }

      if (nlIdx === -1) {
        const part = buf.subarray(offset);
        if (lineBytes + part.length > maxLineBytes) {
          lineChunks = [];
          lineBytes = 0;
          discardingOversized = true;
          emitOversizedError();
          break;
        }
        if (part.length > 0) {
          lineChunks.push(Buffer.from(part));
          lineBytes += part.length;
        }
        break;
      }

      const part = buf.subarray(offset, nlIdx);
      if (lineBytes + part.length > maxLineBytes) {
        lineChunks = [];
        lineBytes = 0;
        emitOversizedError();
        offset = nlIdx + 1;
        continue;
      }

      const full =
        lineChunks.length === 0
          ? part
          : Buffer.concat([...lineChunks, part], lineBytes + part.length);
      lineChunks = [];
      lineBytes = 0;
      const end = full.length > 0 && full[full.length - 1] === 0x0d ? full.length - 1 : full.length;
      if (end > 0) {
        enqueueLine(full.subarray(0, end).toString('utf8'));
      }
      offset = nlIdx + 1;
    }
  };

  const flushTail = (): void => {
    if (!discardingOversized && lineBytes > 0) {
      const full = Buffer.concat(lineChunks, lineBytes);
      lineChunks = [];
      lineBytes = 0;
      const end = full.length > 0 && full[full.length - 1] === 0x0d ? full.length - 1 : full.length;
      if (end > 0) {
        enqueueLine(full.subarray(0, end).toString('utf8'));
      }
    } else {
      lineChunks = [];
      lineBytes = 0;
      discardingOversized = false;
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      let finished = false;
      const onData = (chunk: Buffer | Uint8Array | string) => {
        consumeChunk(chunk);
      };
      const onEndOrClose = () => {
        if (finished) return;
        finished = true;
        cleanup();
        flushTail();
        resolve();
      };
      const onError = (err: Error) => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        input.off('data', onData);
        input.off('end', onEndOrClose);
        input.off('close', onEndOrClose);
        input.off('error', onError);
      };
      input.on('data', onData);
      input.on('end', onEndOrClose);
      input.on('close', onEndOrClose);
      input.on('error', onError);
    });

    if (activeCount > 0 || pendingQueue.length > 0) {
      await new Promise<void>((resolve) => {
        drainWaiters.push(resolve);
      });
    }
    await Promise.allSettled(inFlight);
  } finally {
    await closeAllWarmSessions();
    if (isStdout) {
      console.log = origLog;
      console.info = origInfo;
      console.debug = origDebug;
    }
  }
}
