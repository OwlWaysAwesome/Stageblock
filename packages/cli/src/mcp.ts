import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import sharp from 'sharp';
import { runDoctor } from './doctor.js';
import {
  fetchExternalAsset,
  parseFetchSource,
  searchAssets,
} from './fetchers/index.js';
import { generateModel } from './generateModel.js';
import { generatePbr } from './generatePbr.js';
import { composeSideBySideCompare, inspectScene } from './inspect.js';
import { packPbr } from './packPbr.js';
import { parseVideoSize, recordSceneVideo } from './record.js';
import { createProject } from './scaffold.js';
import {
  ASSET_TYPES,
  FETCH_SOURCES,
  MODEL_PROVIDERS,
  MOOD_PRESETS,
  QUALITY_PROFILES,
  type AssetTextureFormat,
  type AssetType,
  type CreateTemplate,
  type DoctorResult,
  type InspectResult,
  type InspectViewName,
  type Ktx2Codec,
  type MoodPreset,
  type PackPbrResult,
  type PackPbrSeamMode,
  type PbrInferenceMode,
  type QualityProfile,
} from './types.js';
import { CLI_VERSION } from './version.js';

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
] as const;

const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const MAX_INLINE_DIFFUSE_BYTES = 2 * 1024 * 1024;
const VALID_INSPECT_VIEWS: readonly InspectViewName[] = [
  'hero',
  'orbit-left',
  'orbit-right',
  'eye-level',
  'closeup',
  'sheet',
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
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'create_project',
    description:
      'Scaffold a complete standalone Stageblock Vite + TypeScript 3D project with Stage Kit blocks, Basis transcoder, and SKILL.md.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Target directory path for the new Stageblock project.' },
        template: {
          type: 'string',
          enum: ['minimal', 'stylized', 'architectural'],
          description: 'Starter scene template.',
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
        maxTris: { type: 'number', description: 'Triangle decimation budget for 3D models.' },
        height: { type: 'number', description: 'Target real-world height in meters for 3D models.' },
        maxDownloadMb: { type: 'number', description: 'Maximum download size guard in MB.' },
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
      'Generate a seamless weathered PBR material using Nano Banana latest (Gemini image generation) and compile it via pack-pbr (--auto-height --delight --seam-mode toroidal). Returns status="UNAVAILABLE" with fallback="shader" when no image model is available.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed real-world surface description to synthesize.' },
        outDir: { type: 'string', description: 'Output directory (default: ./assets).' },
        name: { type: 'string', description: 'Output material identifier.' },
        model: { type: 'string', description: 'Optional Gemini/Nano Banana model ID override (default: gemini-nano-banana-3, with automatic fallback to 2.1 / 3.1-flash-image).' },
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
      'Capture headless multi-angle PNG screenshots and Director Lens audit telemetry from a running Stageblock scene URL.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL of the running Stageblock scene.' },
        outDir: { type: 'string', description: 'Directory for captured PNGs and inspection.json (default: .stageblock/inspect).' },
        size: { type: 'string', description: 'Capture dimensions WxH (default: 1280x720).' },
        views: {
          type: 'array',
          items: { type: 'string', enum: [...VALID_INSPECT_VIEWS] },
          description: 'Views to capture (default: all 6 views).',
        },
        refImagePath: { type: 'string', description: 'Optional reference image path to generate compare.png.' },
        waitMs: { type: 'number', description: 'Settle wait time in ms.' },
        chromePath: { type: 'string', description: 'Optional explicit Chrome/Chromium binary path.' },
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
        waitMs: { type: 'number', description: 'Settle wait time in ms.' },
        chromePath: { type: 'string', description: 'Optional explicit Chrome/Chromium binary path.' },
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
      'Compose a side-by-side HERO RENDER vs REFERENCE comparison PNG and compute deterministic pixel/luminance diff metrics.',
    inputSchema: {
      type: 'object',
      properties: {
        refImagePath: { type: 'string', description: 'Path to reference image.' },
        url: { type: 'string', description: 'Scene URL to capture hero.png when heroImagePath is omitted.' },
        heroImagePath: { type: 'string', description: 'Existing hero screenshot path (skips browser launch).' },
        outDir: { type: 'string', description: 'Output directory for compare.png (default: .stageblock/compare).' },
        size: { type: 'string', description: 'Browser viewport WxH when capturing from url (default: 1280x720).' },
        waitMs: { type: 'number', description: 'Settle wait time in ms when capturing from url.' },
        chromePath: { type: 'string', description: 'Optional explicit Chrome/Chromium binary path.' },
        panelWidth: { type: 'number', description: 'Width of each comparison panel in px (default: 800).' },
        panelHeight: { type: 'number', description: 'Height of comparison sheet in px (default: 600).' },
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
        chromePath: { type: 'string', description: 'Optional explicit Chrome/Chromium binary path.' },
        ffmpegPath: { type: 'string', description: 'Optional explicit FFmpeg binary path.' },
      },
      required: ['url', 'durationSec'],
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

async function computeImageDiffMetrics(
  heroPath: string,
  refPath: string,
  compareW: number,
  compareH: number,
): Promise<{ lumaDiffMean: number; rgbDiffMean: number }> {
  const w = Math.max(16, Math.min(512, Math.round(compareW)));
  const h = Math.max(16, Math.min(512, Math.round(compareH)));

  const [heroRaw, refRaw] = await Promise.all([
    sharp(heroPath).resize(w, h, { fit: 'fill' }).removeAlpha().toColorspace('srgb').raw().toBuffer(),
    sharp(refPath).resize(w, h, { fit: 'fill' }).removeAlpha().toColorspace('srgb').raw().toBuffer(),
  ]);

  const pixelCount = w * h;
  const expectedBytes = pixelCount * 3;
  if (heroRaw.length !== expectedBytes || refRaw.length !== expectedBytes) {
    throw new Error(
      `Unexpected RGB buffer size during image diff (expected ${expectedBytes}, got hero=${heroRaw.length}, ref=${refRaw.length}).`,
    );
  }
  let rgbDiffSum = 0;
  let lumaDiffSum = 0;

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 3;
    const hr = heroRaw[idx];
    const hg = heroRaw[idx + 1];
    const hb = heroRaw[idx + 2];

    const rr = refRaw[idx];
    const rg = refRaw[idx + 1];
    const rb = refRaw[idx + 2];

    rgbDiffSum += (Math.abs(hr - rr) + Math.abs(hg - rg) + Math.abs(hb - rb)) / (3 * 255);

    const hLum = (0.2126 * hr + 0.7152 * hg + 0.0722 * hb) / 255;
    const rLum = (0.2126 * rr + 0.7152 * rg + 0.0722 * rb) / 255;
    lumaDiffSum += Math.abs(hLum - rLum);
  }

  return {
    lumaDiffMean: Number((lumaDiffSum / pixelCount).toFixed(6)),
    rgbDiffMean: Number((rgbDiffSum / pixelCount).toFixed(6)),
  };
}

async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
): Promise<McpToolCallResult> {
  const def = TOOL_MAP.get(name);
  if (!def) {
    throw new Error(`Unknown tool "${name}".`);
  }
  assertAllowedKeys(name, args, def.inputSchema);

  if (name === 'create_project') {
    const dir = getReqString(args, 'dir');
    const template = getOptEnum<CreateTemplate>(args, 'template', [
      'minimal',
      'stylized',
      'architectural',
    ]);
    const profile = getOptEnum<QualityProfile>(args, 'profile', QUALITY_PROFILES);
    const installSkill = getOptBool(args, 'installSkill');
    const force = getOptBool(args, 'force');

    const result = await createProject({
      dir,
      template,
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
    const maxTris = getOptNumber(args, 'maxTris');
    const height = getOptNumber(args, 'height');
    const maxDownloadMb = getOptNumber(args, 'maxDownloadMb');
    const assetName = getOptString(args, 'name');
    const seed = getOptNumber(args, 'seed');

    if (!doFetch) {
      const result = await searchAssets({
        source,
        query,
        type,
        limit,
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
      ktx2,
      maxTris,
      height,
      maxDownloadMb,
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
      keepRaw,
      pollIntervalMs,
      timeoutMs,
      env,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'generate_pbr') {
    const prompt = getReqString(args, 'prompt');
    const outDir = getOptString(args, 'outDir') ?? './assets';
    const assetName = getOptString(args, 'name');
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

    const result = await generatePbr({
      prompt,
      outDir,
      name: assetName,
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
      env,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  if (name === 'compile_pbr') {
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
    const url = getReqString(args, 'url');
    const outDir = getOptString(args, 'outDir') ?? '.stageblock/inspect';
    const sizeStr = getOptString(args, 'size') ?? '1280x720';
    const { width, height } = parseVideoSize(sizeStr);
    const views = getOptViews(args);
    const refImagePath = getOptString(args, 'refImagePath');
    const waitMs = getOptNumber(args, 'waitMs');
    const chromePath = getOptString(args, 'chromePath');
    const includeImages = getOptBool(args, 'includeImages') ?? true;

    const result: InspectResult = await inspectScene({
      url,
      outDir,
      width,
      height,
      views,
      refImagePath,
      waitMs,
      chromePath,
    });

    const imageBlocks: McpContentBlock[] = [];
    if (includeImages) {
      for (const cap of result.captures) {
        imageBlocks.push(await readImageBlock(cap.path, 'image/png'));
      }
      if (result.comparePath) {
        imageBlocks.push(await readImageBlock(result.comparePath, 'image/png'));
      }
    }

    return makeToolSuccess(result as unknown as Record<string, unknown>, imageBlocks);
  }

  if (name === 'audit_scene') {
    const url = getReqString(args, 'url');
    const projectDir = getOptString(args, 'projectDir');
    const outDir = getOptString(args, 'outDir') ?? '.stageblock/audit';
    const sizeStr = getOptString(args, 'size') ?? '1280x720';
    const { width, height } = parseVideoSize(sizeStr);
    const waitMs = getOptNumber(args, 'waitMs');
    const chromePath = getOptString(args, 'chromePath');
    const includeImage = getOptBool(args, 'includeImage') ?? true;

    const inspectResult = await inspectScene({
      url,
      outDir,
      width,
      height,
      views: ['hero'],
      waitMs,
      chromePath,
    });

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
    const refImagePathRaw = getReqString(args, 'refImagePath');
    const url = getOptString(args, 'url');
    const heroImagePathRaw = getOptString(args, 'heroImagePath');
    if (!heroImagePathRaw && !url) {
      throw new Error(
        'compare_reference requires either "heroImagePath" or "url" alongside "refImagePath".',
      );
    }

    const outDir = path.resolve(getOptString(args, 'outDir') ?? '.stageblock/compare');
    const sizeStr = getOptString(args, 'size') ?? '1280x720';
    const { width, height } = parseVideoSize(sizeStr);
    const waitMs = getOptNumber(args, 'waitMs');
    const chromePath = getOptString(args, 'chromePath');
    const panelWidth = Math.round(getOptNumber(args, 'panelWidth') ?? 800);
    const panelHeight = Math.round(getOptNumber(args, 'panelHeight') ?? 600);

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
      inspectResult = await inspectScene({
        url: url!,
        outDir,
        width,
        height,
        views: ['hero'],
        waitMs,
        chromePath,
      });
      const heroCap =
        inspectResult.captures.find((c) => c.view === 'hero') ?? inspectResult.captures[0];
      if (!heroCap) {
        throw new Error('inspectScene did not produce a hero.png capture for comparison.');
      }
      resolvedHeroPath = heroCap.path;
    }

    const compareOut = path.join(outDir, 'compare.png');
    const cmp = await composeSideBySideCompare(
      resolvedHeroPath,
      resolvedRefPath,
      compareOut,
      panelWidth,
      panelHeight,
    );
    const { lumaDiffMean, rgbDiffMean } = await computeImageDiffMetrics(
      resolvedHeroPath,
      resolvedRefPath,
      panelWidth,
      Math.max(32, panelHeight - 32),
    );

    const structured: Record<string, unknown> = {
      status: inspectResult ? inspectResult.status : 'OK',
      comparePath: cmp.path,
      heroPath: resolvedHeroPath,
      refImagePath: resolvedRefPath,
      width: cmp.width,
      height: cmp.height,
      bytes: cmp.bytes,
      lumaDiffMean,
      rgbDiffMean,
      ...(inspectResult ? { inspect: inspectResult } : {}),
    };

    const imageBlock = await readImageBlock(cmp.path, 'image/png');
    return makeToolSuccess(structured, [imageBlock]);
  }

  if (name === 'record_video') {
    const url = getReqString(args, 'url');
    const durationSec = getReqNumber(args, 'durationSec');
    const fps = getOptNumber(args, 'fps') ?? 30;
    const sizeStr = getOptString(args, 'size') ?? '1920x1080';
    const { width, height } = parseVideoSize(sizeStr);
    const loopOverlapSec = getOptNumber(args, 'loopOverlapSec') ?? 0;
    const audioPath = getOptString(args, 'audioPath');
    const outPath = getOptString(args, 'outPath') ?? 'output.mp4';
    const waitMs = getOptNumber(args, 'waitMs');
    const chromePath = getOptString(args, 'chromePath');
    const ffmpegPath = getOptString(args, 'ffmpegPath');

    const result = await recordSceneVideo({
      url,
      durationSec,
      fps,
      width,
      height,
      loopOverlapSec,
      audioPath,
      outPath,
      waitMs,
      chromePath,
      ffmpegPath,
    });
    return makeToolSuccess(result as unknown as Record<string, unknown>);
  }

  throw new Error(`Unknown tool "${name}".`);
}

export async function handleMcpRequest(
  request: unknown,
  options: { env?: NodeJS.ProcessEnv } = {},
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
      const toolResult = await executeToolCall(toolName, toolArgs, options.env ?? process.env);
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

    const response = await handleMcpRequest(parsed, { env });
    if (response !== null) {
      writeResponse(response);
    }
  };

  try {
    const rl = readline.createInterface({
      input,
      crlfDelay: Infinity,
    });

    await new Promise<void>((resolve, reject) => {
      rl.on('line', (line) => {
        const p = processLine(line).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          writeResponse(jsonRpcError(null, -32603, `Internal error: ${msg}`));
        });
        inFlight.add(p);
        void p.finally(() => {
          inFlight.delete(p);
        });
      });

      rl.on('error', reject);
      rl.on('close', () => resolve());
    });

    await Promise.allSettled(inFlight);
  } finally {
    if (isStdout) {
      console.log = origLog;
      console.info = origInfo;
      console.debug = origDebug;
    }
  }
}
