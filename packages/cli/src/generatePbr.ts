import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  computeCacheKey,
  restoreFromCache,
  saveToCache,
  type CacheOptions,
} from './cache.js';
import { sanitizeId } from './ingest.js';
import { packPbr, type PackPbrOptions } from './packPbr.js';
import {
  assertSafeRemoteUrl,
  readResponseBufferWithLimit,
  shouldAttachEnvToken,
} from './security.js';
import type {
  AssetManifest,
  AssetTextureFormat,
  ImageProviderName,
  Ktx2Codec,
  MoodPreset,
  PackPbrResult,
  PackPbrSeamMode,
  PbrInferenceMode,
  QualityProfile,
} from './types.js';

export const DEFAULT_NANO_BANANA_MODEL = 'gemini-nano-banana-3';
export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-1';
export const NANO_BANANA_FALLBACK_MODELS: readonly string[] = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-2.5-flash-image',
] as const;
const DEFAULT_GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_OPENAI_API_BASE = 'https://api.openai.com/v1';

export interface MaterialPbrPriors {
  category: string;
  roughnessMin: number;
  roughnessMax: number;
  metalness: number;
  normalStrength: number;
}

export interface GeneratePbrOptions {
  /** Material surface description (e.g. "weathered coastal cedar bench planks with sun bleach and scuffs"). */
  prompt: string;
  /** Output directory for compiled PBR maps + manifest.json. */
  outDir: string;
  /** Material slug/name (auto-derived from prompt when omitted). */
  name?: string;
  /** Image generation provider (`'auto' | 'gemini' | 'openai' | 'http'`; default: STAGEBLOCK_IMAGE_PROVIDER or `'auto'`). */
  provider?: ImageProviderName;
  /** Image generation model ID (default: STAGEBLOCK_IMAGE_MODEL or provider default). */
  model?: string;
  /** Explicit API key / bearer token (overrides GEMINI_API_KEY / OPENAI_API_KEY / STAGEBLOCK_IMAGE_TOKEN). */
  apiKey?: string;
  /** Optional API base URL override for proxies/testing. */
  apiBaseUrl?: string;
  /** Optional explicit HTTP endpoint URL for `provider: 'http'` (defaults to STAGEBLOCK_IMAGE_URL). */
  httpUrl?: string;
  /** Square output resolution in px (default controlled by profile or 1024). */
  size?: number;
  profile?: QualityProfile;
  format?: AssetTextureFormat;
  ktx2?: boolean;
  codec?: Ktx2Codec;
  seamMode?: PackPbrSeamMode;
  normalStrength?: number;
  roughnessMin?: number;
  roughnessMax?: number;
  metalness?: number;
  mood?: MoodPreset;
  maxKb?: number;
  decal?: boolean;
  chromaKey?: string;
  inferenceMode?: PbrInferenceMode;
  /** Keep the raw generated albedo image alongside the compiled PBR set (default false). */
  keepRaw?: boolean;
  /** Bypass the content-addressed disk cache when true. */
  noCache?: boolean;
  /** Optional disk cache root override (defaults to STAGEBLOCK_CACHE_DIR or ~/.cache/stageblock). */
  cacheDir?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export interface GeneratePbrSuccessResult {
  status: 'OK';
  provider: 'nano-banana' | 'openai' | 'http';
  model: string;
  prompt: string;
  enhancedPrompt: string;
  outputDir: string;
  manifestPath: string;
  manifest: PackPbrResult['manifest'];
  pack: PackPbrResult;
  rawImagePath?: string;
  cached?: boolean;
  appliedPriors?: MaterialPbrPriors;
}

export interface GeneratePbrUnavailableResult {
  status: 'UNAVAILABLE';
  provider: 'nano-banana' | 'openai' | 'http';
  model: string;
  prompt: string;
  fallback: 'shader';
  reason: string;
  recommendation: string;
}

export type GeneratePbrResult = GeneratePbrSuccessResult | GeneratePbrUnavailableResult;

/**
 * Infers physically calibrated PBR roughness, metalness, and normal relief priors from
 * surface keywords in a material prompt when the caller omits explicit parameters.
 */
export function inferMaterialPbrPriors(prompt: string): MaterialPbrPriors {
  const p = prompt.toLowerCase();

  const isWet = /\b(wet|damp|rain|soaked|puddle|slick|waterlogged|dew)\b/.test(p);
  const isPolished = /\b(polished|mirror|glossy|shiny|lacquered|varnished|glazed|enamel)\b/.test(p);
  const isRusted = /\b(rust|rusted|rusty|corroded|oxidized|verdigris|tarnished)\b/.test(p);
  const isBrushed = /\b(brushed|satin|anodized|machined|patina)\b/.test(p);
  const isMatte = /\b(matte|chalky|flat|powdery|unpainted|raw)\b/.test(p);

  // 1. Metals
  const isMetal =
    /\b(brass|bronze|copper|gold|chrome|chromium|steel|iron|aluminum|aluminium|titanium|nickel|pewter|silver|zinc|tin|metal|metallic|galvanized|alloy)\b/.test(
      p,
    );
  if (isMetal) {
    if (isRusted) {
      return {
        category: 'rusted-metal',
        roughnessMin: 0.55,
        roughnessMax: 0.88,
        metalness: 0.45,
        normalStrength: 2.0,
      };
    }
    if (isPolished || /\b(chrome|chromium|mirror)\b/.test(p)) {
      return {
        category: 'polished-metal',
        roughnessMin: 0.06,
        roughnessMax: 0.22,
        metalness: 0.96,
        normalStrength: 0.8,
      };
    }
    if (/\b(cast iron|wrought iron|forged|hammered)\b/.test(p)) {
      return {
        category: 'forged-metal',
        roughnessMin: 0.38,
        roughnessMax: 0.68,
        metalness: 0.85,
        normalStrength: 1.8,
      };
    }
    if (isBrushed || /\b(brass|bronze|copper|steel|aluminum|aluminium|titanium|gold|silver)\b/.test(p)) {
      return {
        category: 'brushed-metal',
        roughnessMin: 0.22,
        roughnessMax: 0.42,
        metalness: 0.92,
        normalStrength: 1.2,
      };
    }
    return {
      category: 'metal',
      roughnessMin: 0.24,
      roughnessMax: 0.48,
      metalness: 0.88,
      normalStrength: 1.3,
    };
  }

  // 2. Wet surfaces (wet asphalt, rain-slick stone/cobble, wet wood)
  if (isWet) {
    if (/\b(asphalt|tarmac|road|pavement|street|cobble|cobblestone)\b/.test(p)) {
      return {
        category: 'wet-asphalt',
        roughnessMin: 0.14,
        roughnessMax: 0.48,
        metalness: 0.0,
        normalStrength: 1.8,
      };
    }
    return {
      category: 'wet-surface',
      roughnessMin: 0.12,
      roughnessMax: 0.45,
      metalness: 0.0,
      normalStrength: 1.6,
    };
  }

  // 3. Glazed ceramic, porcelain, polished marble/terrazzo/tile
  if (/\b(porcelain|ceramic|terrazzo|marble|travertine|granite|slate|tile|mosaic|jade|obsidian)\b/.test(p)) {
    if (isPolished || /\b(porcelain|ceramic|glazed)\b/.test(p)) {
      return {
        category: 'glazed-stone-ceramic',
        roughnessMin: 0.12,
        roughnessMax: 0.34,
        metalness: 0.0,
        normalStrength: 0.95,
      };
    }
    if (isMatte || /\b(slate|travertine)\b/.test(p)) {
      return {
        category: 'honed-stone',
        roughnessMin: 0.44,
        roughnessMax: 0.74,
        metalness: 0.0,
        normalStrength: 1.6,
      };
    }
    return {
      category: 'polished-stone',
      roughnessMin: 0.26,
      roughnessMax: 0.56,
      metalness: 0.0,
      normalStrength: 1.25,
    };
  }

  // 4. Plaster, stucco, limewash, drywall, matte paint
  if (/\b(plaster|stucco|limewash|whitewash|chalk|adobe|drywall|gypsum|render|wall paint)\b/.test(p)) {
    return {
      category: 'matte-plaster',
      roughnessMin: 0.78,
      roughnessMax: 0.95,
      metalness: 0.0,
      normalStrength: 1.35,
    };
  }

  // 5. Brick, masonry, terracotta, cobblestone
  if (/\b(brick|masonry|terracotta|cinderblock|cobble|cobblestone|flagstone|paver|shingle|roof tile)\b/.test(p)) {
    return {
      category: 'masonry',
      roughnessMin: 0.64,
      roughnessMax: 0.92,
      metalness: 0.0,
      normalStrength: 2.2,
    };
  }

  // 6. Asphalt, concrete, stone, rock
  if (/\b(asphalt|tarmac|road|pavement)\b/.test(p)) {
    return {
      category: 'asphalt',
      roughnessMin: 0.68,
      roughnessMax: 0.94,
      metalness: 0.0,
      normalStrength: 2.0,
    };
  }
  if (/\b(concrete|cement|limestone|sandstone|basalt|stone|rock|cliff|boulder|gravel|pebble)\b/.test(p)) {
    return {
      category: 'stone-concrete',
      roughnessMin: 0.62,
      roughnessMax: 0.92,
      metalness: 0.0,
      normalStrength: 1.9,
    };
  }

  // 7. Wood, timber, bark, bamboo
  if (/\b(wood|timber|cedar|oak|pine|walnut|teak|mahogany|birch|ash|plank|parquet|deck|decking|lumber|bamboo|bark|driftwood|plywood|shoji)\b/.test(p)) {
    if (isPolished) {
      return {
        category: 'lacquered-wood',
        roughnessMin: 0.20,
        roughnessMax: 0.44,
        metalness: 0.0,
        normalStrength: 1.2,
      };
    }
    if (/\b(bark|driftwood|charred|shou sugi)\b/.test(p)) {
      return {
        category: 'rough-bark-wood',
        roughnessMin: 0.74,
        roughnessMax: 0.96,
        metalness: 0.0,
        normalStrength: 2.4,
      };
    }
    return {
      category: 'weathered-wood',
      roughnessMin: 0.54,
      roughnessMax: 0.86,
      metalness: 0.0,
      normalStrength: 1.7,
    };
  }

  // 8. Fabric, leather, natural ground
  if (/\b(leather|suede)\b/.test(p)) {
    return {
      category: 'leather',
      roughnessMin: /\bsuede\b/.test(p) ? 0.72 : 0.36,
      roughnessMax: /\bsuede\b/.test(p) ? 0.94 : 0.68,
      metalness: 0.0,
      normalStrength: 1.4,
    };
  }
  if (/\b(velvet|wool|linen|cotton|fabric|cloth|canvas|carpet|rug|felt|burlap|tatami|woven|straw|thatch)\b/.test(p)) {
    return {
      category: 'fabric',
      roughnessMin: 0.82,
      roughnessMax: 0.98,
      metalness: 0.0,
      normalStrength: 1.5,
    };
  }
  if (/\b(mud|clay)\b/.test(p)) {
    return {
      category: 'mud-clay',
      roughnessMin: 0.34,
      roughnessMax: 0.82,
      metalness: 0.0,
      normalStrength: 1.8,
    };
  }
  if (/\b(soil|dirt|sand|moss|grass|turf|snow|forest floor|mulch|foliage|leaf|leaves)\b/.test(p)) {
    return {
      category: 'organic-ground',
      roughnessMin: 0.76,
      roughnessMax: 0.96,
      metalness: 0.0,
      normalStrength: 1.85,
    };
  }

  if (isPolished) {
    return {
      category: 'glossy-dielectric',
      roughnessMin: 0.14,
      roughnessMax: 0.38,
      metalness: 0.0,
      normalStrength: 1.1,
    };
  }
  if (isMatte) {
    return {
      category: 'matte-dielectric',
      roughnessMin: 0.74,
      roughnessMax: 0.95,
      metalness: 0.0,
      normalStrength: 1.5,
    };
  }

  return {
    category: 'default',
    roughnessMin: 0.45,
    roughnessMax: 0.88,
    metalness: 0.0,
    normalStrength: 1.6,
  };
}

export function buildSeamlessPbrPrompt(userPrompt: string, decal = false): string {
  const clean = userPrompt.trim();
  if (decal) {
    return (
      `Photorealistic isolated surface decal texture on a flat neutral background, straight-on orthographic view, ` +
      `flat even overcast diffuse lighting, zero cast shadows, sharp micro-detail and authentic real-world wear, ` +
      `no text unless explicitly requested, no watermark: ${clean}`
    );
  }
  return (
    `Seamless tileable PBR albedo material texture, straight-down orthographic top-down view, ` +
    `flat even overcast diffuse lighting, zero directional cast shadows, zero perspective distortion, ` +
    `photorealistic real-world wear, subtle weathering, micro-grain and surface imperfections, no watermark: ${clean}`
  );
}

function sanitizePbrOutputId(raw: string): string {
  const stem = path
    .basename(raw, path.extname(raw))
    .replace(/(_albedo|_diff|_diffuse|_col|_color)$/i, '');
  const clean = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'material';
}

function stripBase64DataUrl(raw: string): { b64: string; mimeType?: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(raw.trim());
  if (match) {
    return { mimeType: match[1], b64: match[2] };
  }
  return { b64: raw.trim() };
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: { mimeType?: string; data?: string };
        inline_data?: { mime_type?: string; data?: string };
        text?: string;
      }>;
    };
  }>;
  error?: { code?: number; message?: string; status?: string };
}

interface ImagenPredictResponse {
  predictions?: Array<{
    bytesBase64Encoded?: string;
    mimeType?: string;
  }>;
  error?: { code?: number; message?: string; status?: string };
}

interface OpenAiImagesResponse {
  data?: Array<{
    b64_json?: string;
    url?: string;
  }>;
  error?: { message?: string; type?: string; code?: string };
}

async function requestNanoBananaImage(opts: {
  prompt: string;
  model: string;
  apiKey: string;
  apiBaseUrl: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<{ bytes: Buffer; mimeType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  try {
    const isImagen = opts.model.toLowerCase().startsWith('imagen');
    const url = isImagen
      ? `${opts.apiBaseUrl}/models/${encodeURIComponent(opts.model)}:predict`
      : `${opts.apiBaseUrl}/models/${encodeURIComponent(opts.model)}:generateContent`;

    const body = isImagen
      ? {
          instances: [{ prompt: opts.prompt }],
          parameters: { sampleCount: 1, aspectRatio: '1:1' },
        }
      : {
          contents: [{ parts: [{ text: opts.prompt }] }],
          generationConfig: {
            responseModalities: ['IMAGE'],
          },
        };

    const res = await opts.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': opts.apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${res.statusText}${errText ? `: ${errText.slice(0, 240)}` : ''}`);
    }

    if (isImagen) {
      const json = (await res.json()) as ImagenPredictResponse;
      const pred = json.predictions?.[0];
      if (!pred?.bytesBase64Encoded) {
        throw new Error(json.error?.message || 'Imagen response contained no image bytes.');
      }
      return {
        bytes: Buffer.from(pred.bytesBase64Encoded, 'base64'),
        mimeType: pred.mimeType || 'image/png',
      };
    }

    const json = (await res.json()) as GeminiGenerateContentResponse;
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      const inline = part.inlineData ?? part.inline_data;
      if (inline?.data) {
        const mime =
          ('mimeType' in inline ? inline.mimeType : undefined) ??
          ('mime_type' in inline ? inline.mime_type : undefined) ??
          'image/png';
        return {
          bytes: Buffer.from(inline.data, 'base64'),
          mimeType: mime,
        };
      }
    }

    throw new Error(json.error?.message || 'Nano Banana response contained no inline image data.');
  } finally {
    clearTimeout(timer);
  }
}

async function requestOpenAiImage(opts: {
  prompt: string;
  model: string;
  apiKey: string;
  apiBaseUrl: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<{ bytes: Buffer; mimeType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  try {
    const url = `${opts.apiBaseUrl}/images/generations`;
    const res = await opts.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model,
        prompt: opts.prompt,
        size: '1024x1024',
        n: 1,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${res.statusText}${errText ? `: ${errText.slice(0, 240)}` : ''}`);
    }

    const json = (await res.json()) as OpenAiImagesResponse;
    const first = json.data?.[0];
    if (first?.b64_json) {
      return {
        bytes: Buffer.from(first.b64_json, 'base64'),
        mimeType: 'image/png',
      };
    }
    if (first?.url) {
      assertSafeRemoteUrl(first.url, {
        requireHttps: true,
        allowLoopback: false,
        allowPrivate: false,
        label: 'OpenAI image URL',
      });
      const imgRes = await opts.fetchImpl(first.url, { signal: controller.signal });
      if (imgRes.url) {
        assertSafeRemoteUrl(imgRes.url, {
          requireHttps: true,
          allowLoopback: false,
          allowPrivate: false,
          label: 'OpenAI image redirect URL',
        });
      }
      if (!imgRes.ok) {
        throw new Error(`Failed to fetch OpenAI generated image URL (HTTP ${imgRes.status}).`);
      }
      const ct = imgRes.headers.get('content-type') || 'image/png';
      return {
        bytes: await readResponseBufferWithLimit(imgRes, 50 * 1024 * 1024, 'OpenAI generated image'),
        mimeType: ct,
      };
    }

    throw new Error(json.error?.message || 'OpenAI images response contained no b64_json or url.');
  } finally {
    clearTimeout(timer);
  }
}

async function requestCustomHttpImage(opts: {
  endpointUrl: string;
  prompt: string;
  rawPrompt: string;
  model?: string;
  size: number;
  decal: boolean;
  token?: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<{ bytes: Buffer; mimeType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (opts.token) {
      headers.Authorization = `Bearer ${opts.token}`;
    }

    const res = await opts.fetchImpl(opts.endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: opts.prompt,
        rawPrompt: opts.rawPrompt,
        size: opts.size,
        decal: opts.decal,
        ...(opts.model ? { model: opts.model } : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${res.statusText}${errText ? `: ${errText.slice(0, 240)}` : ''}`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      contentType.startsWith('image/png') ||
      contentType.startsWith('image/jpeg') ||
      contentType.startsWith('image/jpg') ||
      contentType.startsWith('image/webp')
    ) {
      const bytes = await readResponseBufferWithLimit(res, 50 * 1024 * 1024, 'HTTP image endpoint');
      if (bytes.byteLength === 0) {
        throw new Error('HTTP image endpoint returned empty image payload.');
      }
      return {
        bytes,
        mimeType: contentType.split(';')[0].trim(),
      };
    }

    const json = (await res.json()) as {
      imageBase64?: string;
      image_base64?: string;
      b64_json?: string;
      image?: string;
      mimeType?: string;
      data?: Array<{ b64_json?: string; imageBase64?: string }>;
      error?: string | { message?: string };
    };
    const rawB64 =
      json.imageBase64 ??
      json.image_base64 ??
      json.b64_json ??
      json.image ??
      json.data?.[0]?.b64_json ??
      json.data?.[0]?.imageBase64;
    if (typeof rawB64 === 'string' && rawB64.trim().length > 0) {
      const parsed = stripBase64DataUrl(rawB64);
      return {
        bytes: Buffer.from(parsed.b64, 'base64'),
        mimeType: parsed.mimeType ?? json.mimeType ?? 'image/png',
      };
    }

    const errMsg =
      typeof json.error === 'string' ? json.error : json.error?.message;
    throw new Error(
      errMsg || 'HTTP image endpoint returned neither raw image bytes nor { imageBase64 } JSON.',
    );
  } finally {
    clearTimeout(timer);
  }
}

function parseProviderName(raw?: string): ImageProviderName {
  if (!raw || !raw.trim()) return 'auto';
  const norm = raw.trim().toLowerCase();
  if (norm === 'auto' || norm === 'gemini' || norm === 'openai' || norm === 'http') {
    return norm;
  }
  if (norm === 'nano-banana') return 'gemini';
  throw new Error(
    `Invalid image provider "${raw}". Expected one of: auto, gemini, openai, http.`,
  );
}

/**
 * Generates a photorealistic, seamless weathered texture via Gemini (Nano Banana 3), OpenAI
 * (`gpt-image-1`), or a custom HTTP image endpoint (`STAGEBLOCK_IMAGE_URL`), applies material
 * keyword PBR priors when parameters are omitted, caches compiled outputs on disk, and compiles
 * maps through `packPbr` (`--auto-height --delight --seam-mode toroidal`).
 *
 * When no image provider / API key is available (or rate-limited), returns `{ status: 'UNAVAILABLE', fallback: 'shader' }`
 * so callers fall back cleanly to Stageblock procedural architectural PBR shaders.
 */
export async function generatePbr(options: GeneratePbrOptions): Promise<GeneratePbrResult> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new Error('generatePbr requires a non-empty prompt.');
  }

  const requestedProvider = parseProviderName(options.provider ?? env.STAGEBLOCK_IMAGE_PROVIDER);
  const explicitModel = (options.model ?? env.STAGEBLOCK_IMAGE_MODEL ?? '').trim();
  const timeoutMs = options.timeoutMs ?? 60_000;

  const geminiApiKey = (
    (requestedProvider === 'auto' || requestedProvider === 'gemini' ? options.apiKey : undefined) ??
    env.GEMINI_API_KEY ??
    env.GOOGLE_API_KEY ??
    ''
  ).trim();
  const openaiApiKey = (
    (requestedProvider === 'openai' ? options.apiKey : undefined) ??
    env.OPENAI_API_KEY ??
    ''
  ).trim();
  const httpEndpoint = (
    options.httpUrl ??
    (requestedProvider === 'http' ? options.apiBaseUrl : undefined) ??
    env.STAGEBLOCK_IMAGE_URL ??
    ''
  ).trim();
  if (httpEndpoint) {
    assertSafeRemoteUrl(httpEndpoint, {
      requireHttps: false,
      allowLoopback: true,
      allowPrivate: true,
      label: 'HTTP image endpoint',
    });
  }
  const explicitHttpKey = requestedProvider === 'http' ? options.apiKey : undefined;
  const allowEnvHttpToken = Boolean(
    httpEndpoint && shouldAttachEnvToken(httpEndpoint, env.STAGEBLOCK_IMAGE_URL),
  );
  const httpToken = (
    explicitHttpKey ??
    (allowEnvHttpToken ? env.STAGEBLOCK_IMAGE_TOKEN : undefined) ??
    ''
  ).trim();

  // Resolve active provider
  let activeProvider: 'gemini' | 'openai' | 'http';
  if (requestedProvider === 'auto') {
    if (geminiApiKey) {
      activeProvider = 'gemini';
    } else if (openaiApiKey) {
      activeProvider = 'openai';
    } else if (httpEndpoint) {
      activeProvider = 'http';
    } else {
      const primaryModel = explicitModel || DEFAULT_NANO_BANANA_MODEL;
      return {
        status: 'UNAVAILABLE',
        provider: 'nano-banana',
        model: primaryModel,
        prompt,
        fallback: 'shader',
        reason:
          'Missing GEMINI_API_KEY (or GOOGLE_API_KEY), OPENAI_API_KEY, or STAGEBLOCK_IMAGE_URL for PBR image generation.',
        recommendation:
          'Use an agent image-generator tool + `stageblock pack-pbr --auto-height --delight --seam-mode toroidal`, or fall back to Stageblock procedural shaders (`createMaterialRecipe` + `applySurfaceWeathering`).',
      };
    }
  } else {
    activeProvider = requestedProvider;
  }

  // Validate required credentials/URL for explicit provider before hitting cache/network
  if (activeProvider === 'gemini' && !geminiApiKey) {
    const primaryModel = explicitModel || DEFAULT_NANO_BANANA_MODEL;
    return {
      status: 'UNAVAILABLE',
      provider: 'nano-banana',
      model: primaryModel,
      prompt,
      fallback: 'shader',
      reason: 'Missing GEMINI_API_KEY (or GOOGLE_API_KEY) for Nano Banana 3 image generation.',
      recommendation:
        'Use an agent image-generator tool + `stageblock pack-pbr --auto-height --delight --seam-mode toroidal`, or fall back to Stageblock procedural shaders (`createMaterialRecipe` + `applySurfaceWeathering`).',
    };
  }
  if (activeProvider === 'openai' && !openaiApiKey) {
    const primaryModel = explicitModel || DEFAULT_OPENAI_IMAGE_MODEL;
    return {
      status: 'UNAVAILABLE',
      provider: 'openai',
      model: primaryModel,
      prompt,
      fallback: 'shader',
      reason: 'Missing OPENAI_API_KEY for OpenAI gpt-image-1 image generation.',
      recommendation:
        'Set OPENAI_API_KEY, switch --provider to gemini/http, or fall back to Stageblock procedural shaders (`createMaterialRecipe` + `applySurfaceWeathering`).',
    };
  }
  if (activeProvider === 'http' && !httpEndpoint) {
    return {
      status: 'UNAVAILABLE',
      provider: 'http',
      model: explicitModel || 'custom-http',
      prompt,
      fallback: 'shader',
      reason: 'Missing STAGEBLOCK_IMAGE_URL (or httpUrl) for custom HTTP image generation.',
      recommendation:
        'Set STAGEBLOCK_IMAGE_URL to a POST endpoint returning { imageBase64 } or raw image bytes, or fall back to Stageblock procedural shaders.',
    };
  }

  // Infer physically calibrated PBR priors and merge with caller overrides
  const priors = inferMaterialPbrPriors(prompt);
  const resolvedRoughMin = options.roughnessMin ?? priors.roughnessMin;
  const resolvedRoughMax = Math.max(
    resolvedRoughMin,
    options.roughnessMax ?? priors.roughnessMax,
  );
  const resolvedMetalness = options.metalness ?? priors.metalness;
  const resolvedNormalStrength = options.normalStrength ?? priors.normalStrength;
  const appliedPriors: MaterialPbrPriors = {
    category: priors.category,
    roughnessMin: resolvedRoughMin,
    roughnessMax: resolvedRoughMax,
    metalness: resolvedMetalness,
    normalStrength: resolvedNormalStrength,
  };

  const materialName = sanitizeId(options.name || prompt.split(/\s+/).slice(0, 4).join('_'));
  const outputId = sanitizePbrOutputId(materialName);
  const targetTexDir = path.join(path.resolve(options.outDir), outputId);
  const enhancedPrompt = buildSeamlessPbrPrompt(prompt, Boolean(options.decal));

  const providerLabel: 'nano-banana' | 'openai' | 'http' =
    activeProvider === 'gemini' ? 'nano-banana' : activeProvider;
  const primaryModel =
    explicitModel ||
    (activeProvider === 'gemini'
      ? DEFAULT_NANO_BANANA_MODEL
      : activeProvider === 'openai'
        ? DEFAULT_OPENAI_IMAGE_MODEL
        : 'custom-http');

  // Use disk cache unless disabled or mocked fetchImpl without explicit cacheDir/STAGEBLOCK_CACHE_DIR
  const hasExplicitCacheDir = Boolean(options.cacheDir || env.STAGEBLOCK_CACHE_DIR);
  const cacheEnabled = !options.noCache && (!options.fetchImpl || hasExplicitCacheDir);
  const cacheOpts: CacheOptions = {
    cacheDir: options.cacheDir,
    env,
  };
  const cacheKey = computeCacheKey('generate-pbr', {
    provider: activeProvider,
    model: primaryModel,
    prompt,
    name: outputId,
    size: options.size ?? null,
    profile: options.profile ?? null,
    format: options.format ?? null,
    ktx2: Boolean(options.ktx2),
    codec: options.codec ?? null,
    seamMode: options.seamMode ?? (options.decal ? 'none' : 'toroidal'),
    normalStrength: resolvedNormalStrength,
    roughnessMin: resolvedRoughMin,
    roughnessMax: resolvedRoughMax,
    metalness: resolvedMetalness,
    mood: options.mood ?? null,
    maxKb: options.maxKb ?? null,
    decal: Boolean(options.decal),
    chromaKey: options.chromaKey ?? null,
    keepRaw: Boolean(options.keepRaw),
  });

  if (cacheEnabled) {
    const restored = await restoreFromCache(cacheKey, targetTexDir, cacheOpts);
    if (restored.hit) {
      const manifestPath = path.join(targetTexDir, `${outputId}.manifest.json`);
      try {
        const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as AssetManifest;
        const meta = restored.meta ?? {};
        const cachedPack = meta.pack as PackPbrResult | undefined;
        const pack: PackPbrResult = cachedPack
          ? {
              ...cachedPack,
              outputDir: targetTexDir,
              manifestPath,
              manifest,
            }
          : {
              status: 'OK',
              albedoInputPath: path.join(targetTexDir, manifest.files.diffuse ?? ''),
              autoHeight: !options.decal,
              outputDir: targetTexDir,
              manifestPath,
              manifest,
              size: options.size ?? 1024,
              tiled: options.decal ? false : options.seamMode !== 'none',
              seamMode: options.seamMode ?? (options.decal ? 'none' : 'toroidal'),
              masonryDetected: false,
              normalMeanRGB: [128, 128, 255],
              seamBefore: {
                albedo: { leftRightMad: 0, topBottomMad: 0 },
                height: { leftRightMad: 0, topBottomMad: 0 },
              },
              seamAfter: {
                albedo: { leftRightMad: 0, topBottomMad: 0 },
                height: { leftRightMad: 0, topBottomMad: 0 },
              },
            };

        const rawFileName = typeof meta.rawFileName === 'string' ? meta.rawFileName : undefined;
        const rawImagePath = rawFileName ? path.join(targetTexDir, rawFileName) : undefined;
        const cachedModel = typeof meta.model === 'string' ? meta.model : primaryModel;
        const cachedProvider =
          meta.provider === 'nano-banana' || meta.provider === 'openai' || meta.provider === 'http'
            ? meta.provider
            : providerLabel;

        return {
          status: 'OK',
          provider: cachedProvider,
          model: cachedModel,
          prompt,
          enhancedPrompt,
          outputDir: targetTexDir,
          manifestPath,
          manifest,
          pack,
          cached: true,
          appliedPriors,
          ...(rawImagePath ? { rawImagePath } : {}),
        };
      } catch {
        // Fall through to regenerate if restored manifest was unreadable
      }
    }
  }

  let img: { bytes: Buffer; mimeType: string } | null = null;
  let usedModel = primaryModel;
  const errors: string[] = [];

  if (activeProvider === 'gemini') {
    const candidateModels = explicitModel
      ? [explicitModel]
      : [...NANO_BANANA_FALLBACK_MODELS];
    const apiBaseUrl = (
      options.apiBaseUrl ??
      env.STAGEBLOCK_GEMINI_API_BASE ??
      DEFAULT_GEMINI_API_BASE
    ).replace(/\/+$/, '');

    for (const candidateModel of candidateModels) {
      try {
        img = await requestNanoBananaImage({
          prompt: enhancedPrompt,
          model: candidateModel,
          apiKey: geminiApiKey,
          apiBaseUrl,
          timeoutMs,
          fetchImpl,
        });
        usedModel = candidateModel;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${candidateModel}: ${msg}`);
      }
    }
  } else if (activeProvider === 'openai') {
    const apiBaseUrl = (
      options.apiBaseUrl ??
      env.STAGEBLOCK_OPENAI_API_BASE ??
      DEFAULT_OPENAI_API_BASE
    ).replace(/\/+$/, '');
    try {
      img = await requestOpenAiImage({
        prompt: enhancedPrompt,
        model: primaryModel,
        apiKey: openaiApiKey,
        apiBaseUrl,
        timeoutMs,
        fetchImpl,
      });
      usedModel = primaryModel;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${primaryModel}: ${msg}`);
    }
  } else {
    try {
      img = await requestCustomHttpImage({
        endpointUrl: httpEndpoint,
        prompt: enhancedPrompt,
        rawPrompt: prompt,
        model: explicitModel || undefined,
        size: options.size ?? 1024,
        decal: Boolean(options.decal),
        token: httpToken || undefined,
        timeoutMs,
        fetchImpl,
      });
      usedModel = primaryModel;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`http: ${msg}`);
    }
  }

  if (!img) {
    return {
      status: 'UNAVAILABLE',
      provider: providerLabel,
      model: primaryModel,
      prompt,
      fallback: 'shader',
      reason: `${providerLabel} image generation unavailable (${errors.join(' | ')}).`,
      recommendation:
        'Fall back to Stageblock procedural architectural shaders (`createMaterialRecipe` + `applySurfaceWeathering` + `distanceDetail`).',
    };
  }
  const model = usedModel;

  const ext = img.mimeType.includes('jpeg') || img.mimeType.includes('jpg')
    ? 'jpg'
    : img.mimeType.includes('webp')
      ? 'webp'
      : 'png';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genpbr-'));
  try {
    const rawPath = path.join(tmpDir, `${materialName}.${ext}`);
    await fs.writeFile(rawPath, img.bytes);

    const packOpts: PackPbrOptions = {
      albedoPath: rawPath,
      autoHeight: !options.decal,
      delight: true,
      outDir: options.outDir,
      name: materialName,
      size: options.size,
      profile: options.profile,
      format: options.format,
      ktx2: options.ktx2,
      codec: options.codec,
      seamMode: options.seamMode ?? (options.decal ? 'none' : 'toroidal'),
      tile: options.decal ? false : options.seamMode !== 'none',
      normalStrength: resolvedNormalStrength,
      roughnessMin: resolvedRoughMin,
      roughnessMax: resolvedRoughMax,
      metalness: resolvedMetalness,
      mood: options.mood,
      maxKb: options.maxKb,
      decal: options.decal,
      chromaKey: options.chromaKey,
      inferenceMode: options.inferenceMode,
      env,
    };

    const pack = await packPbr(packOpts);

    let savedRawPath: string | undefined;
    let rawFileName: string | undefined;
    if (options.keepRaw) {
      rawFileName = `${outputId}_raw.${ext}`;
      savedRawPath = path.join(pack.outputDir, rawFileName);
      await fs.copyFile(rawPath, savedRawPath);
    }

    if (cacheEnabled) {
      try {
        await saveToCache(
          cacheKey,
          pack.outputDir,
          {
            namespace: 'generate-pbr',
            provider: providerLabel,
            model,
            prompt,
            enhancedPrompt,
            pack,
            appliedPriors,
            ...(rawFileName ? { rawFileName } : {}),
          },
          cacheOpts,
        );
      } catch {
        // Cache write failure is non-fatal
      }
    }

    return {
      status: 'OK',
      provider: providerLabel,
      model,
      prompt,
      enhancedPrompt,
      outputDir: pack.outputDir,
      manifestPath: pack.manifestPath,
      manifest: pack.manifest,
      pack,
      cached: false,
      appliedPriors,
      ...(savedRawPath ? { rawImagePath: savedRawPath } : {}),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
