import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sanitizeId } from './ingest.js';
import { packPbr, type PackPbrOptions } from './packPbr.js';
import type {
  AssetTextureFormat,
  Ktx2Codec,
  MoodPreset,
  PackPbrResult,
  PackPbrSeamMode,
  PbrInferenceMode,
  QualityProfile,
} from './types.js';

export const DEFAULT_NANO_BANANA_MODEL = 'gemini-nano-banana-3';
export const NANO_BANANA_FALLBACK_MODELS: readonly string[] = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-2.5-flash-image',
] as const;
const DEFAULT_GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface GeneratePbrOptions {
  /** Material surface description (e.g. "weathered coastal cedar bench planks with sun bleach and scuffs"). */
  prompt: string;
  /** Output directory for compiled PBR maps + manifest.json. */
  outDir: string;
  /** Material slug/name (auto-derived from prompt when omitted). */
  name?: string;
  /** Image generation model ID (default: STAGEBLOCK_IMAGE_MODEL or "gemini-nano-banana-3" — Nano Banana 3). */
  model?: string;
  /** Explicit Gemini API key (defaults to GEMINI_API_KEY or GOOGLE_API_KEY). */
  apiKey?: string;
  /** Optional API base URL override for proxies/testing. */
  apiBaseUrl?: string;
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
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export interface GeneratePbrSuccessResult {
  status: 'OK';
  provider: 'nano-banana';
  model: string;
  prompt: string;
  enhancedPrompt: string;
  outputDir: string;
  manifestPath: string;
  manifest: PackPbrResult['manifest'];
  pack: PackPbrResult;
  rawImagePath?: string;
}

export interface GeneratePbrUnavailableResult {
  status: 'UNAVAILABLE';
  provider: 'nano-banana';
  model: string;
  prompt: string;
  fallback: 'shader';
  reason: string;
  recommendation: string;
}

export type GeneratePbrResult = GeneratePbrSuccessResult | GeneratePbrUnavailableResult;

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
      ? `${opts.apiBaseUrl}/models/${encodeURIComponent(opts.model)}:predict?key=${encodeURIComponent(opts.apiKey)}`
      : `${opts.apiBaseUrl}/models/${encodeURIComponent(opts.model)}:generateContent?key=${encodeURIComponent(opts.apiKey)}`;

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
      headers: { 'Content-Type': 'application/json' },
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

/**
 * Generates a photorealistic, seamless weathered texture via Nano Banana (Gemini latest image model)
 * and compiles it automatically through `packPbr` (`--auto-height --delight --seam-mode toroidal`).
 *
 * When no image model / API key is available (or rate-limited), returns `{ status: 'UNAVAILABLE', fallback: 'shader' }`
 * so callers fall back cleanly to Stageblock procedural architectural PBR shaders.
 */
export async function generatePbr(options: GeneratePbrOptions): Promise<GeneratePbrResult> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new Error('generatePbr requires a non-empty prompt.');
  }

  const explicitModel = (options.model ?? env.STAGEBLOCK_IMAGE_MODEL ?? '').trim();
  const candidateModels = explicitModel
    ? [explicitModel]
    : [...NANO_BANANA_FALLBACK_MODELS];
  const primaryModel = candidateModels[0];
  const apiKey = (options.apiKey ?? env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? '').trim();
  const apiBaseUrl = (options.apiBaseUrl ?? env.STAGEBLOCK_GEMINI_API_BASE ?? DEFAULT_GEMINI_API_BASE).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 60_000;

  if (!apiKey) {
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

  const enhancedPrompt = buildSeamlessPbrPrompt(prompt, Boolean(options.decal));
  let img: { bytes: Buffer; mimeType: string } | null = null;
  let usedModel = primaryModel;
  const errors: string[] = [];
  for (const candidateModel of candidateModels) {
    try {
      img = await requestNanoBananaImage({
        prompt: enhancedPrompt,
        model: candidateModel,
        apiKey,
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

  if (!img) {
    return {
      status: 'UNAVAILABLE',
      provider: 'nano-banana',
      model: primaryModel,
      prompt,
      fallback: 'shader',
      reason: `Nano Banana image generation unavailable (${errors.join(' | ')}).`,
      recommendation:
        'Fall back to Stageblock procedural architectural shaders (`createMaterialRecipe` + `applySurfaceWeathering` + `distanceDetail`).',
    };
  }
  const model = usedModel;

  const materialName = sanitizeId(options.name || prompt.split(/\s+/).slice(0, 4).join('_'));
  const ext = img.mimeType.includes('jpeg') || img.mimeType.includes('jpg') ? 'jpg' : 'png';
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
      normalStrength: options.normalStrength,
      roughnessMin: options.roughnessMin,
      roughnessMax: options.roughnessMax,
      metalness: options.metalness,
      mood: options.mood,
      maxKb: options.maxKb,
      decal: options.decal,
      chromaKey: options.chromaKey,
      inferenceMode: options.inferenceMode,
      env,
    };

    const pack = await packPbr(packOpts);

    let savedRawPath: string | undefined;
    if (options.keepRaw) {
      savedRawPath = path.join(pack.outputDir, `${materialName}_raw.${ext}`);
      await fs.copyFile(rawPath, savedRawPath);
    }

    return {
      status: 'OK',
      provider: 'nano-banana',
      model,
      prompt,
      enhancedPrompt,
      outputDir: pack.outputDir,
      manifestPath: pack.manifestPath,
      manifest: pack.manifest,
      pack,
      ...(savedRawPath ? { rawImagePath: savedRawPath } : {}),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
