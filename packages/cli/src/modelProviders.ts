import crypto from 'node:crypto';
import {
  MODEL_PROVIDERS,
  type ModelProviderName,
} from './types.js';
import {
  assertSafeRemoteUrl,
  readResponseBufferWithLimit,
  stripUrlQuery,
} from './security.js';
import { CLI_VERSION } from './version.js';

export type { ModelProviderName };
export { MODEL_PROVIDERS };

const USER_AGENT = `Stageblock-CLI/${CLI_VERSION}`;
const DEFAULT_MESHY_BASE = 'https://api.meshy.ai';
const DEFAULT_TRIPO_BASE = 'https://api.tripo3d.ai/v2/openapi';
const DEFAULT_HUNYUAN_GATEWAY_BASE = 'https://api.hunyuan.tencent.com/v1';
const DEFAULT_HUNYUAN_TC3_BASE = 'https://ai3d.tencentcloudapi.com';
const DEFAULT_HUNYUAN_REGION = 'ap-guangzhou';
const HUNYUAN_TC3_SERVICE = 'ai3d';
const HUNYUAN_TC3_VERSION = '2025-05-13';

export interface ModelProviderRuntime {
  env: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

export interface ImageTo3DJobInput {
  imagePath: string;
  imageBuffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  ext: 'png' | 'jpg' | 'webp';
  prompt?: string;
  pollIntervalMs: number;
  timeoutMs: number;
}

export interface ImageTo3DOutput {
  provider: ModelProviderName;
  taskId: string;
  modelBuffer: Buffer;
  modelExt: '.glb' | '.gltf';
  sourceUrl?: string;
}

export interface ImageTo3DProviderAdapter {
  readonly name: ModelProviderName;
  readonly requiredEnvVars: readonly string[];
  validateCredentials(env: NodeJS.ProcessEnv): void;
  generate(input: ImageTo3DJobInput, runtime: ModelProviderRuntime): Promise<ImageTo3DOutput>;
}

function readEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const raw = env[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

function resolveBaseUrl(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  const override = readEnv(env, key);
  return stripTrailingSlashes(override ?? fallback);
}

export function parseModelProvider(value?: string): ModelProviderName {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(
      `Missing model provider. Pass --provider <${MODEL_PROVIDERS.join('|')}> or set STAGEBLOCK_MODEL_PROVIDER.`,
    );
  }
  const normalized = trimmed.toLowerCase();
  if ((MODEL_PROVIDERS as readonly string[]).includes(normalized)) {
    return normalized as ModelProviderName;
  }
  throw new Error(
    `Unknown model provider "${value}". Expected one of: ${MODEL_PROVIDERS.join(', ')}.`,
  );
}

function computeRemainingMs(
  deadline: number,
  provider: ModelProviderName,
  phase: string,
): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new Error(
      `Provider "${provider}" timed out during ${phase} after exceeding timeout budget.`,
    );
  }
  return Math.max(1, remaining);
}

async function sleepWithinDeadline(
  deadline: number,
  pollIntervalMs: number,
  provider: ModelProviderName,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  const remaining = computeRemainingMs(deadline, provider, 'polling');
  const waitMs = Math.min(pollIntervalMs, remaining);
  if (waitMs > 0) {
    await sleep(waitMs);
  }
  if (Date.now() >= deadline) {
    throw new Error(
      `Provider "${provider}" timed out while polling after exceeding timeout budget.`,
    );
  }
}

async function readResponseErrorText(res: Response): Promise<string> {
  try {
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed) return `HTTP ${res.status}`;
    return trimmed.length > 500 ? `${trimmed.slice(0, 500)}...` : trimmed;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  deadline: number,
  provider: ModelProviderName,
  phase: string,
): Promise<Response> {
  const remainingMs = computeRemainingMs(deadline, provider, phase);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(remainingMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error(
        `Provider "${provider}" timed out during ${phase}: ${err.message}`,
      );
    }
    throw err;
  }
}

function inferModelExtension(
  url: string,
  buffer: Buffer,
  fallbackExt: '.glb' | '.gltf' = '.glb',
): '.glb' | '.gltf' {
  // Binary glTF ("glTF" magic bytes)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x67 &&
    buffer[1] === 0x6c &&
    buffer[2] === 0x54 &&
    buffer[3] === 0x46
  ) {
    return '.glb';
  }
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.endsWith('.gltf')) return '.gltf';
    if (pathname.endsWith('.glb')) return '.glb';
  } catch {
    const lower = url.toLowerCase();
    if (lower.includes('.gltf')) return '.gltf';
    if (lower.includes('.glb')) return '.glb';
  }
  return fallbackExt;
}

async function downloadPreSignedModel(
  url: string,
  deadline: number,
  provider: ModelProviderName,
  runtime: ModelProviderRuntime,
  fallbackExt: '.glb' | '.gltf' = '.glb',
): Promise<{ buffer: Buffer; modelExt: '.glb' | '.gltf' }> {
  assertSafeRemoteUrl(url, {
    requireHttps: true,
    allowLoopback: true,
    allowPrivate: false,
    label: 'Pre-signed model URL',
  });
  const safeUrl = stripUrlQuery(url);
  // Never attach Authorization headers when downloading pre-signed CDN model URLs.
  const res = await fetchWithTimeout(
    runtime.fetchImpl,
    url,
    {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
      },
    },
    deadline,
    provider,
    'model download',
  );

  if (!res.ok) {
    const detail = await readResponseErrorText(res);
    throw new Error(
      `Provider "${provider}" failed to download model from ${safeUrl} (${res.status}): ${detail}`,
    );
  }

  const buffer = await readResponseBufferWithLimit(res, 250 * 1024 * 1024, 'model download');
  if (buffer.length === 0) {
    throw new Error(`Provider "${provider}" downloaded an empty model buffer from ${safeUrl}.`);
  }

  const modelExt = inferModelExtension(url, buffer, fallbackExt);
  return { buffer, modelExt };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

// ============================================================================
// Meshy Adapter
// ============================================================================

const meshyAdapter: ImageTo3DProviderAdapter = {
  name: 'meshy',
  requiredEnvVars: ['MESHY_API_KEY'],

  validateCredentials(env: NodeJS.ProcessEnv): void {
    if (!readEnv(env, 'MESHY_API_KEY')) {
      throw new Error(
        'Missing MESHY_API_KEY environment variable for provider "meshy". Set MESHY_API_KEY to your Meshy API key.',
      );
    }
  },

  async generate(
    input: ImageTo3DJobInput,
    runtime: ModelProviderRuntime,
  ): Promise<ImageTo3DOutput> {
    this.validateCredentials(runtime.env);
    const apiKey = readEnv(runtime.env, 'MESHY_API_KEY')!;
    const base = resolveBaseUrl(runtime.env, 'MESHY_API_BASE', DEFAULT_MESHY_BASE);
    const deadline = Date.now() + input.timeoutMs;

    const dataUri = `data:${input.mimeType};base64,${input.imageBuffer.toString('base64')}`;
    const submitBody: Record<string, unknown> = {
      image_url: dataUri,
      enable_pbr: true,
      ...(input.prompt ? { texture_prompt: input.prompt } : {}),
    };

    const submitRes = await fetchWithTimeout(
      runtime.fetchImpl,
      `${base}/openapi/v1/image-to-3d`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify(submitBody),
      },
      deadline,
      'meshy',
      'submit',
    );

    if (submitRes.status === 401 || submitRes.status === 403) {
      throw new Error(
        `Meshy authentication failed (HTTP ${submitRes.status}). Check your MESHY_API_KEY environment variable.`,
      );
    }
    if (!submitRes.ok) {
      const detail = await readResponseErrorText(submitRes);
      throw new Error(`Meshy submit failed (HTTP ${submitRes.status}): ${detail}`);
    }

    const submitJson = asRecord(await submitRes.json());
    const taskId =
      asNonEmptyString(submitJson?.result) ??
      asNonEmptyString(submitJson?.id) ??
      asNonEmptyString(submitJson?.task_id);
    if (!taskId) {
      throw new Error('Meshy submit response did not include a task ID.');
    }

    const pollUrl = `${base}/openapi/v1/image-to-3d/${encodeURIComponent(taskId)}`;
    while (true) {
      const pollRes = await fetchWithTimeout(
        runtime.fetchImpl,
        pollUrl,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'User-Agent': USER_AGENT,
          },
        },
        deadline,
        'meshy',
        'poll',
      );

      if (pollRes.status === 401 || pollRes.status === 403) {
        throw new Error(
          `Meshy authentication failed during poll (HTTP ${pollRes.status}). Check your MESHY_API_KEY environment variable.`,
        );
      }
      if (!pollRes.ok) {
        const detail = await readResponseErrorText(pollRes);
        throw new Error(`Meshy poll failed (HTTP ${pollRes.status}): ${detail}`);
      }

      const pollJson = asRecord(await pollRes.json());
      const status = (asNonEmptyString(pollJson?.status) ?? '').toUpperCase();

      if (status === 'SUCCEEDED') {
        const modelUrls = asRecord(pollJson?.model_urls);
        const glbUrl = asNonEmptyString(modelUrls?.glb);
        const gltfUrl = asNonEmptyString(modelUrls?.gltf);
        const downloadUrl = glbUrl ?? gltfUrl;
        if (!downloadUrl) {
          throw new Error(
            `Meshy task "${taskId}" succeeded but returned no model_urls.glb or model_urls.gltf.`,
          );
        }
        const fallbackExt: '.glb' | '.gltf' = glbUrl ? '.glb' : '.gltf';
        const { buffer, modelExt } = await downloadPreSignedModel(
          downloadUrl,
          deadline,
          'meshy',
          runtime,
          fallbackExt,
        );
        return {
          provider: 'meshy',
          taskId,
          modelBuffer: buffer,
          modelExt,
          sourceUrl: downloadUrl,
        };
      }

      if (
        status === 'FAILED' ||
        status === 'EXPIRED' ||
        status === 'CANCELED' ||
        status === 'CANCELLED'
      ) {
        const taskError = asRecord(pollJson?.task_error);
        const errObj = asRecord(pollJson?.error);
        const errMsg =
          asNonEmptyString(taskError?.message) ??
          asNonEmptyString(errObj?.message) ??
          asNonEmptyString(pollJson?.message) ??
          status;
        throw new Error(`Meshy task "${taskId}" ${status}: ${errMsg}`);
      }

      await sleepWithinDeadline(deadline, input.pollIntervalMs, 'meshy', runtime.sleep);
    }
  },
};

// ============================================================================
// Tripo Adapter
// ============================================================================

const tripoAdapter: ImageTo3DProviderAdapter = {
  name: 'tripo',
  requiredEnvVars: ['TRIPO_API_KEY'],

  validateCredentials(env: NodeJS.ProcessEnv): void {
    if (!readEnv(env, 'TRIPO_API_KEY')) {
      throw new Error(
        'Missing TRIPO_API_KEY environment variable for provider "tripo". Set TRIPO_API_KEY to your Tripo3D API key.',
      );
    }
  },

  async generate(
    input: ImageTo3DJobInput,
    runtime: ModelProviderRuntime,
  ): Promise<ImageTo3DOutput> {
    this.validateCredentials(runtime.env);
    const apiKey = readEnv(runtime.env, 'TRIPO_API_KEY')!;
    const base = resolveBaseUrl(runtime.env, 'TRIPO_API_BASE', DEFAULT_TRIPO_BASE);
    const deadline = Date.now() + input.timeoutMs;

    // 1. Upload image
    const form = new FormData();
    const blob = new Blob([new Uint8Array(input.imageBuffer)], { type: input.mimeType });
    form.append('file', blob, `image.${input.ext}`);

    const uploadRes = await fetchWithTimeout(
      runtime.fetchImpl,
      `${base}/upload`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': USER_AGENT,
        },
        body: form,
      },
      deadline,
      'tripo',
      'upload',
    );

    if (uploadRes.status === 401 || uploadRes.status === 403) {
      throw new Error(
        `Tripo authentication failed during upload (HTTP ${uploadRes.status}). Check your TRIPO_API_KEY environment variable.`,
      );
    }
    if (!uploadRes.ok) {
      const detail = await readResponseErrorText(uploadRes);
      throw new Error(`Tripo upload failed (HTTP ${uploadRes.status}): ${detail}`);
    }

    const uploadJson = asRecord(await uploadRes.json());
    const uploadData = asRecord(uploadJson?.data);
    const imageToken =
      asNonEmptyString(uploadData?.image_token) ??
      asNonEmptyString(uploadJson?.image_token);
    if (!imageToken) {
      throw new Error('Tripo upload response did not include data.image_token.');
    }

    // 2. Submit image_to_model task
    const taskRes = await fetchWithTimeout(
      runtime.fetchImpl,
      `${base}/task`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
          type: 'image_to_model',
          file: {
            type: input.ext,
            file_token: imageToken,
          },
        }),
      },
      deadline,
      'tripo',
      'submit',
    );

    if (taskRes.status === 401 || taskRes.status === 403) {
      throw new Error(
        `Tripo authentication failed during task submit (HTTP ${taskRes.status}). Check your TRIPO_API_KEY environment variable.`,
      );
    }
    if (!taskRes.ok) {
      const detail = await readResponseErrorText(taskRes);
      throw new Error(`Tripo task submit failed (HTTP ${taskRes.status}): ${detail}`);
    }

    const taskJson = asRecord(await taskRes.json());
    const taskData = asRecord(taskJson?.data);
    const taskId =
      asNonEmptyString(taskData?.task_id) ??
      asNonEmptyString(taskJson?.task_id);
    if (!taskId) {
      throw new Error('Tripo task response did not include data.task_id.');
    }

    // 3. Poll task status
    const pollUrl = `${base}/task/${encodeURIComponent(taskId)}`;
    while (true) {
      const pollRes = await fetchWithTimeout(
        runtime.fetchImpl,
        pollUrl,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'User-Agent': USER_AGENT,
          },
        },
        deadline,
        'tripo',
        'poll',
      );

      if (pollRes.status === 401 || pollRes.status === 403) {
        throw new Error(
          `Tripo authentication failed during poll (HTTP ${pollRes.status}). Check your TRIPO_API_KEY environment variable.`,
        );
      }
      if (!pollRes.ok) {
        const detail = await readResponseErrorText(pollRes);
        throw new Error(`Tripo poll failed (HTTP ${pollRes.status}): ${detail}`);
      }

      const pollJson = asRecord(await pollRes.json());
      const pollData = asRecord(pollJson?.data) ?? pollJson;
      const status = (asNonEmptyString(pollData?.status) ?? '').toLowerCase();

      if (status === 'success') {
        const output = asRecord(pollData?.output);
        const resultObj = asRecord(pollData?.result);
        const resultPbr = asRecord(resultObj?.pbr_model);
        const resultModel = asRecord(resultObj?.model);
        const downloadUrl =
          asNonEmptyString(output?.pbr_model) ??
          asNonEmptyString(output?.model) ??
          asNonEmptyString(resultPbr?.url) ??
          asNonEmptyString(resultModel?.url);
        if (!downloadUrl) {
          throw new Error(
            `Tripo task "${taskId}" succeeded but returned no output.pbr_model or output.model.`,
          );
        }

        const { buffer, modelExt } = await downloadPreSignedModel(
          downloadUrl,
          deadline,
          'tripo',
          runtime,
          '.glb',
        );
        return {
          provider: 'tripo',
          taskId,
          modelBuffer: buffer,
          modelExt,
          sourceUrl: downloadUrl,
        };
      }

      if (
        status === 'failed' ||
        status === 'cancelled' ||
        status === 'canceled' ||
        status === 'unknown' ||
        status === 'banned' ||
        status === 'expired'
      ) {
        const errMsg =
          asNonEmptyString(pollData?.message) ??
          asNonEmptyString(pollJson?.message) ??
          status;
        throw new Error(`Tripo task "${taskId}" failed (${status}): ${errMsg}`);
      }

      await sleepWithinDeadline(deadline, input.pollIntervalMs, 'tripo', runtime.sleep);
    }
  },
};

// ============================================================================
// Hunyuan3D Adapter (Mode A: Bearer Gateway, Mode B: Tencent Cloud TC3-HMAC-SHA256)
// ============================================================================

function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer | string, msg: string): Buffer {
  return crypto.createHmac('sha256', key).update(msg, 'utf8').digest();
}

function signTencentCloudTc3(params: {
  secretId: string;
  secretKey: string;
  host: string;
  canonicalUri: string;
  service: string;
  action: string;
  payload: string;
  timestamp: number;
}): { authorization: string } {
  const date = new Date(params.timestamp * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${params.host}\n` +
    `x-tc-action:${params.action.toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const hashedPayload = sha256Hex(params.payload);

  const canonicalRequest = [
    'POST',
    params.canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    hashedPayload,
  ].join('\n');

  const credentialScope = `${date}/${params.service}/tc3_request`;
  const stringToSign = [
    'TC3-HMAC-SHA256',
    String(params.timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const secretDate = hmacSha256(Buffer.from(`TC3${params.secretKey}`, 'utf8'), date);
  const secretService = hmacSha256(secretDate, params.service);
  const secretSigning = hmacSha256(secretService, 'tc3_request');
  const signature = hmacSha256(secretSigning, stringToSign).toString('hex');

  const authorization =
    `TC3-HMAC-SHA256 Credential=${params.secretId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return { authorization };
}

function pickResultFileUrl(
  files: unknown,
): { url: string; fallbackExt: '.glb' | '.gltf' } | null {
  if (!Array.isArray(files) || files.length === 0) return null;

  const normalized = files
    .map((entry) => asRecord(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== null)
    .map((entry) => ({
      type: (asNonEmptyString(entry.Type) ?? asNonEmptyString(entry.type) ?? '').toUpperCase(),
      url: asNonEmptyString(entry.Url) ?? asNonEmptyString(entry.url),
    }))
    .filter((item): item is { type: string; url: string } => Boolean(item.url));

  if (normalized.length === 0) return null;

  const glb =
    normalized.find((f) => f.type === 'GLB') ??
    normalized.find((f) => f.url.toLowerCase().includes('.glb'));
  if (glb) return { url: glb.url, fallbackExt: '.glb' };

  const gltf =
    normalized.find((f) => f.type === 'GLTF') ??
    normalized.find((f) => f.url.toLowerCase().includes('.gltf'));
  if (gltf) return { url: gltf.url, fallbackExt: '.gltf' };

  return { url: normalized[0].url, fallbackExt: '.glb' };
}

async function callHunyuanTc3Action(params: {
  base: string;
  region: string;
  secretId: string;
  secretKey: string;
  action: string;
  body: Record<string, unknown>;
  deadline: number;
  runtime: ModelProviderRuntime;
}): Promise<Record<string, unknown>> {
  const parsedUrl = new URL(params.base);
  const host = parsedUrl.host;
  const canonicalUri = parsedUrl.pathname && parsedUrl.pathname.length > 0 ? parsedUrl.pathname : '/';
  const payload = JSON.stringify(params.body);
  const timestamp = Math.floor(Date.now() / 1000);

  const { authorization } = signTencentCloudTc3({
    secretId: params.secretId,
    secretKey: params.secretKey,
    host,
    canonicalUri,
    service: HUNYUAN_TC3_SERVICE,
    action: params.action,
    payload,
    timestamp,
  });

  const res = await fetchWithTimeout(
    params.runtime.fetchImpl,
    params.base,
    {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json; charset=utf-8',
        Host: host,
        'X-TC-Action': params.action,
        'X-TC-Timestamp': String(timestamp),
        'X-TC-Version': HUNYUAN_TC3_VERSION,
        'X-TC-Region': params.region,
        'User-Agent': USER_AGENT,
      },
      body: payload,
    },
    params.deadline,
    'hunyuan3d',
    params.action,
  );

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `Hunyuan3D TC3 authentication failed (HTTP ${res.status}). Check HUNYUAN3D_SECRET_ID and HUNYUAN3D_SECRET_KEY.`,
    );
  }
  if (!res.ok) {
    const detail = await readResponseErrorText(res);
    throw new Error(
      `Hunyuan3D TC3 ${params.action} failed (HTTP ${res.status}): ${detail}`,
    );
  }

  const json = asRecord(await res.json());
  const response = asRecord(json?.Response);
  if (!response) {
    throw new Error(
      `Hunyuan3D TC3 ${params.action} returned malformed JSON without Response object.`,
    );
  }

  const apiError = asRecord(response.Error);
  if (apiError) {
    const code = asNonEmptyString(apiError.Code) ?? 'UnknownError';
    const message = asNonEmptyString(apiError.Message) ?? code;
    if (
      code.startsWith('AuthFailure') ||
      code.toLowerCase().includes('auth') ||
      code.toLowerCase().includes('signature')
    ) {
      throw new Error(
        `Hunyuan3D TC3 authentication failed (${code}): ${message}. Verify HUNYUAN3D_SECRET_ID and HUNYUAN3D_SECRET_KEY.`,
      );
    }
    throw new Error(`Hunyuan3D TC3 ${params.action} error (${code}): ${message}`);
  }

  return response;
}

async function generateHunyuanModeA(
  input: ImageTo3DJobInput,
  runtime: ModelProviderRuntime,
  apiKey: string,
): Promise<ImageTo3DOutput> {
  const base = resolveBaseUrl(
    runtime.env,
    'HUNYUAN3D_API_BASE',
    DEFAULT_HUNYUAN_GATEWAY_BASE,
  );
  const deadline = Date.now() + input.timeoutMs;

  const submitRes = await fetchWithTimeout(
    runtime.fetchImpl,
    `${base}/image-to-3d`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({
        image_base64: input.imageBuffer.toString('base64'),
        mime_type: input.mimeType,
        ...(input.prompt ? { prompt: input.prompt } : {}),
      }),
    },
    deadline,
    'hunyuan3d',
    'submit',
  );

  if (submitRes.status === 401 || submitRes.status === 403) {
    throw new Error(
      `Hunyuan3D authentication failed (HTTP ${submitRes.status}). Check your HUNYUAN3D_API_KEY environment variable.`,
    );
  }
  if (!submitRes.ok) {
    const detail = await readResponseErrorText(submitRes);
    throw new Error(`Hunyuan3D submit failed (HTTP ${submitRes.status}): ${detail}`);
  }

  const submitJson = asRecord(await submitRes.json());
  const submitData = asRecord(submitJson?.data);
  const taskId =
    asNonEmptyString(submitJson?.task_id) ??
    asNonEmptyString(submitJson?.job_id) ??
    asNonEmptyString(submitJson?.id) ??
    asNonEmptyString(submitData?.task_id) ??
    asNonEmptyString(submitData?.job_id) ??
    asNonEmptyString(submitData?.id);
  if (!taskId) {
    throw new Error('Hunyuan3D submit response did not include task_id, job_id, or id.');
  }

  const pollUrl = `${base}/image-to-3d/${encodeURIComponent(taskId)}`;
  while (true) {
    const pollRes = await fetchWithTimeout(
      runtime.fetchImpl,
      pollUrl,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': USER_AGENT,
        },
      },
      deadline,
      'hunyuan3d',
      'poll',
    );

    if (pollRes.status === 401 || pollRes.status === 403) {
      throw new Error(
        `Hunyuan3D authentication failed during poll (HTTP ${pollRes.status}). Check your HUNYUAN3D_API_KEY environment variable.`,
      );
    }
    if (!pollRes.ok) {
      const detail = await readResponseErrorText(pollRes);
      throw new Error(`Hunyuan3D poll failed (HTTP ${pollRes.status}): ${detail}`);
    }

    const pollJson = asRecord(await pollRes.json());
    const pollData = asRecord(pollJson?.data);
    const status = (
      asNonEmptyString(pollJson?.status) ??
      asNonEmptyString(pollJson?.Status) ??
      asNonEmptyString(pollData?.status) ??
      ''
    ).toUpperCase();

    if (status === 'SUCCEEDED' || status === 'DONE' || status === 'SUCCESS') {
      const glbUrl =
        asNonEmptyString(pollJson?.glb_url) ??
        asNonEmptyString(pollData?.glb_url);
      const modelUrl =
        asNonEmptyString(pollJson?.model_url) ??
        asNonEmptyString(pollData?.model_url);
      const resultFile = pickResultFileUrl(
        pollJson?.ResultFile3Ds ?? pollJson?.result_file_3ds ?? pollData?.ResultFile3Ds,
      );

      const downloadUrl = glbUrl ?? modelUrl ?? resultFile?.url;
      if (!downloadUrl) {
        throw new Error(
          `Hunyuan3D task "${taskId}" succeeded but returned no model_url, glb_url, or ResultFile3Ds.`,
        );
      }

      const { buffer, modelExt } = await downloadPreSignedModel(
        downloadUrl,
        deadline,
        'hunyuan3d',
        runtime,
        resultFile?.fallbackExt ?? '.glb',
      );
      return {
        provider: 'hunyuan3d',
        taskId,
        modelBuffer: buffer,
        modelExt,
        sourceUrl: downloadUrl,
      };
    }

    if (
      status === 'FAILED' ||
      status === 'FAIL' ||
      status === 'ERROR' ||
      status === 'EXPIRED' ||
      status === 'CANCELED' ||
      status === 'CANCELLED'
    ) {
      const errMsg =
        asNonEmptyString(pollJson?.error) ??
        asNonEmptyString(pollJson?.message) ??
        asNonEmptyString(pollJson?.ErrorMessage) ??
        asNonEmptyString(pollData?.error) ??
        status;
      throw new Error(`Hunyuan3D task "${taskId}" failed (${status}): ${errMsg}`);
    }

    await sleepWithinDeadline(deadline, input.pollIntervalMs, 'hunyuan3d', runtime.sleep);
  }
}

async function generateHunyuanModeB(
  input: ImageTo3DJobInput,
  runtime: ModelProviderRuntime,
  secretId: string,
  secretKey: string,
): Promise<ImageTo3DOutput> {
  const base = resolveBaseUrl(
    runtime.env,
    'HUNYUAN3D_API_BASE',
    DEFAULT_HUNYUAN_TC3_BASE,
  );
  const region = readEnv(runtime.env, 'HUNYUAN3D_REGION') ?? DEFAULT_HUNYUAN_REGION;
  const deadline = Date.now() + input.timeoutMs;

  const submitResponse = await callHunyuanTc3Action({
    base,
    region,
    secretId,
    secretKey,
    action: 'SubmitHunyuanTo3DJob',
    body: {
      ImageBase64: input.imageBuffer.toString('base64'),
      ...(input.prompt ? { Prompt: input.prompt } : {}),
    },
    deadline,
    runtime,
  });

  const jobId = asNonEmptyString(submitResponse.JobId);
  if (!jobId) {
    throw new Error('Hunyuan3D TC3 SubmitHunyuanTo3DJob did not return Response.JobId.');
  }

  while (true) {
    const queryResponse = await callHunyuanTc3Action({
      base,
      region,
      secretId,
      secretKey,
      action: 'QueryHunyuanTo3DJob',
      body: { JobId: jobId },
      deadline,
      runtime,
    });

    const status = (asNonEmptyString(queryResponse.Status) ?? '').toUpperCase();
    if (status === 'DONE' || status === 'SUCCEEDED' || status === 'SUCCESS') {
      const picked = pickResultFileUrl(queryResponse.ResultFile3Ds);
      if (!picked) {
        throw new Error(
          `Hunyuan3D TC3 job "${jobId}" completed (DONE) without ResultFile3Ds URLs.`,
        );
      }

      const { buffer, modelExt } = await downloadPreSignedModel(
        picked.url,
        deadline,
        'hunyuan3d',
        runtime,
        picked.fallbackExt,
      );
      return {
        provider: 'hunyuan3d',
        taskId: jobId,
        modelBuffer: buffer,
        modelExt,
        sourceUrl: picked.url,
      };
    }

    if (status === 'FAIL' || status === 'FAILED' || status === 'ERROR') {
      const errMsg =
        asNonEmptyString(queryResponse.ErrorMessage) ??
        asNonEmptyString(queryResponse.ErrorCode) ??
        status;
      throw new Error(`Hunyuan3D TC3 job "${jobId}" failed (${status}): ${errMsg}`);
    }

    await sleepWithinDeadline(deadline, input.pollIntervalMs, 'hunyuan3d', runtime.sleep);
  }
}

const hunyuan3dAdapter: ImageTo3DProviderAdapter = {
  name: 'hunyuan3d',
  requiredEnvVars: ['HUNYUAN3D_API_KEY', 'HUNYUAN3D_SECRET_ID', 'HUNYUAN3D_SECRET_KEY'],

  validateCredentials(env: NodeJS.ProcessEnv): void {
    const apiKey = readEnv(env, 'HUNYUAN3D_API_KEY');
    if (apiKey) return;

    const secretId = readEnv(env, 'HUNYUAN3D_SECRET_ID');
    const secretKey = readEnv(env, 'HUNYUAN3D_SECRET_KEY');

    if (secretId && secretKey) return;

    if (secretId && !secretKey) {
      throw new Error(
        'Missing HUNYUAN3D_SECRET_KEY environment variable for provider "hunyuan3d" (HUNYUAN3D_SECRET_ID is set). Set HUNYUAN3D_SECRET_KEY or HUNYUAN3D_API_KEY.',
      );
    }
    if (!secretId && secretKey) {
      throw new Error(
        'Missing HUNYUAN3D_SECRET_ID environment variable for provider "hunyuan3d" (HUNYUAN3D_SECRET_KEY is set). Set HUNYUAN3D_SECRET_ID or HUNYUAN3D_API_KEY.',
      );
    }
    throw new Error(
      'Missing credentials for provider "hunyuan3d": set HUNYUAN3D_API_KEY (and optional HUNYUAN3D_API_BASE) or both HUNYUAN3D_SECRET_ID and HUNYUAN3D_SECRET_KEY.',
    );
  },

  async generate(
    input: ImageTo3DJobInput,
    runtime: ModelProviderRuntime,
  ): Promise<ImageTo3DOutput> {
    this.validateCredentials(runtime.env);

    // Mode A (Bearer API key) takes precedence over Mode B (Tencent Cloud TC3) when both are set.
    const apiKey = readEnv(runtime.env, 'HUNYUAN3D_API_KEY');
    if (apiKey) {
      return generateHunyuanModeA(input, runtime, apiKey);
    }

    const secretId = readEnv(runtime.env, 'HUNYUAN3D_SECRET_ID')!;
    const secretKey = readEnv(runtime.env, 'HUNYUAN3D_SECRET_KEY')!;
    return generateHunyuanModeB(input, runtime, secretId, secretKey);
  },
};

// ============================================================================
// Pluggable Registry
// ============================================================================

const adapterRegistry = new Map<ModelProviderName, ImageTo3DProviderAdapter>([
  [meshyAdapter.name, meshyAdapter],
  [tripoAdapter.name, tripoAdapter],
  [hunyuan3dAdapter.name, hunyuan3dAdapter],
]);

export function registerModelProviderAdapter(adapter: ImageTo3DProviderAdapter): void {
  adapterRegistry.set(adapter.name, adapter);
}

export function getModelProviderAdapter(name: ModelProviderName): ImageTo3DProviderAdapter {
  const adapter = adapterRegistry.get(name);
  if (!adapter) {
    throw new Error(
      `No adapter registered for model provider "${name}". Registered providers: ${Array.from(adapterRegistry.keys()).join(', ')}.`,
    );
  }
  return adapter;
}
