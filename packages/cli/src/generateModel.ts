import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ingestAsset, sanitizeId } from './ingest.js';
import {
  getModelProviderAdapter,
  parseModelProvider,
  type ImageTo3DJobInput,
  type ModelProviderName,
  type ModelProviderRuntime,
} from './modelProviders.js';
import type { GenerateModelResult, MoodPreset } from './types.js';

const DEFAULT_POLL_INTERVAL_MS = 3000;
const DEFAULT_TIMEOUT_MS = 300000;

export interface GenerateModelOptions {
  imagePath: string;
  provider?: ModelProviderName | string;
  outDir?: string;
  name?: string;
  height?: number;
  maxTris?: number;
  maxTex?: number;
  mood?: MoodPreset;
  nodeName?: string;
  largestMesh?: boolean;
  unlockBorder?: boolean;
  prompt?: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
  keepRaw?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveImageMimeAndExt(imagePath: string): {
  mimeType: ImageTo3DJobInput['mimeType'];
  ext: ImageTo3DJobInput['ext'];
} {
  const rawExt = path.extname(imagePath).toLowerCase();
  switch (rawExt) {
    case '.png':
      return { mimeType: 'image/png', ext: 'png' };
    case '.jpg':
    case '.jpeg':
      return { mimeType: 'image/jpeg', ext: 'jpg' };
    case '.webp':
      return { mimeType: 'image/webp', ext: 'webp' };
    default:
      throw new Error(
        `Unsupported reference image extension "${rawExt || '(none)'}" for "${imagePath}". Expected .png, .jpg, .jpeg, or .webp.`,
      );
  }
}

export async function generateModel(
  options: GenerateModelOptions,
): Promise<GenerateModelResult> {
  const env = options.env ?? process.env;

  // 1. Validate provider name & credentials immediately BEFORE reading image bytes or making network calls.
  const providerRaw = options.provider ?? env.STAGEBLOCK_MODEL_PROVIDER;
  const provider = parseModelProvider(providerRaw);
  const adapter = getModelProviderAdapter(provider);
  adapter.validateCredentials(env);

  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new Error(`Invalid pollIntervalMs (${pollIntervalMs}); must be a positive number.`);
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`Invalid timeoutMs (${timeoutMs}); must be a positive number.`);
  }

  // 2. Validate imagePath exists, is a regular file, and has an allowed extension.
  if (!options.imagePath || !options.imagePath.trim()) {
    throw new Error('Missing <image> path.');
  }
  const resolvedImagePath = path.resolve(options.imagePath);
  const { mimeType, ext } = resolveImageMimeAndExt(resolvedImagePath);

  let stat;
  try {
    stat = await fs.stat(resolvedImagePath);
  } catch {
    throw new Error(`Reference image not found: ${resolvedImagePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Reference image path is not a regular file: ${resolvedImagePath}`);
  }

  const imageBuffer = await fs.readFile(resolvedImagePath);
  if (imageBuffer.length === 0) {
    throw new Error(`Reference image file is empty: ${resolvedImagePath}`);
  }

  const outDir = path.resolve(options.outDir ?? './assets');
  const id = sanitizeId(
    options.name ?? path.basename(resolvedImagePath, path.extname(resolvedImagePath)),
  );

  // 3. Call provider adapter to generate the 3D model.
  const runtime: ModelProviderRuntime = {
    env,
    fetchImpl: options.fetchImpl ?? fetch,
    sleep: options.sleep ?? defaultSleep,
  };

  const generated = await adapter.generate(
    {
      imagePath: resolvedImagePath,
      imageBuffer,
      mimeType,
      ext,
      prompt: options.prompt,
      pollIntervalMs,
      timeoutMs,
    },
    runtime,
  );

  // 4. Write model buffer to temp dir (and optional raw output), then pipe into ingestAsset.
  let tmpDir: string | undefined;
  try {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-gen3d-'));
    const tmpModelPath = path.join(tmpDir, `${id}${generated.modelExt}`);
    await fs.writeFile(tmpModelPath, generated.modelBuffer);

    let rawPath: string | undefined;
    if (options.keepRaw) {
      await fs.mkdir(outDir, { recursive: true });
      rawPath = path.join(outDir, `${id}.raw${generated.modelExt}`);
      await fs.writeFile(rawPath, generated.modelBuffer);
    }

    // 5. Pipe into Stageblock's ingest pipeline.
    const ingestResult = await ingestAsset({
      inputPath: tmpModelPath,
      outDir,
      name: id,
      height: options.height,
      maxTris: options.maxTris ?? 12000,
      maxTex: options.maxTex ?? 1024,
      mood: options.mood,
      nodeName: options.nodeName,
      largestMesh: options.largestMesh,
      unlockBorder: options.unlockBorder,
      source: provider,
      license: 'custom',
    });

    // 6. Return GenerateModelResult.
    return {
      status: 'OK',
      provider,
      taskId: generated.taskId,
      imagePath: resolvedImagePath,
      outputPath: ingestResult.outputPath,
      manifestPath: ingestResult.manifestPath,
      manifest: ingestResult.manifest,
      ...(rawPath ? { rawPath } : {}),
      before: ingestResult.before,
      after: ingestResult.after,
      ...(ingestResult.warnings && ingestResult.warnings.length > 0
        ? { warnings: ingestResult.warnings }
        : {}),
    };
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}
