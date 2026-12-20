import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Document } from '@gltf-transform/core';
import sharp from 'sharp';
import { generateModel } from '../generateModel.js';
import { createConfiguredIO } from '../ingest.js';
import type { AssetManifest, GenerateModelResult } from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

function cleanProviderEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'STAGEBLOCK_MODEL_PROVIDER',
    'MESHY_API_KEY',
    'MESHY_API_BASE',
    'TRIPO_API_KEY',
    'TRIPO_API_BASE',
    'HUNYUAN3D_API_KEY',
    'HUNYUAN3D_SECRET_ID',
    'HUNYUAN3D_SECRET_KEY',
    'HUNYUAN3D_API_BASE',
    'HUNYUAN3D_REGION',
  ]) {
    delete env[key];
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }
  return env;
}

async function createSyntheticPng(filePath: string): Promise<void> {
  const raw = Buffer.alloc(32 * 32 * 3);
  for (let i = 0; i < 32 * 32; i++) {
    raw[i * 3] = 180;
    raw[i * 3 + 1] = 120;
    raw[i * 3 + 2] = 80;
  }
  await sharp(raw, { raw: { width: 32, height: 32, channels: 3 } }).png().toFile(filePath);
}

async function createSyntheticGlbBuffer(): Promise<Buffer> {
  const doc = new Document();
  const buf = doc.createBuffer('main');
  const mat = doc
    .createMaterial('clay')
    .setBaseColorFactor([0.65, 0.55, 0.45, 1])
    .setRoughnessFactor(0.6);

  // Offset above origin so ingestAsset normalization (min.y === 0) is exercised
  const positions = new Float32Array([
    -0.5, 2.0, 0.5,
     0.5, 2.0, 0.5,
     0.5, 3.0, 0.5,
    -0.5, 3.0, 0.5,
    -0.5, 2.0, -0.5,
     0.5, 2.0, -0.5,
     0.5, 3.0, -0.5,
    -0.5, 3.0, -0.5,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    5, 4, 7, 5, 7, 6,
    3, 2, 6, 3, 6, 7,
    4, 5, 1, 4, 1, 0,
    1, 5, 6, 1, 6, 2,
    4, 0, 3, 4, 3, 7,
  ]);
  const posAcc = doc.createAccessor('POS').setType('VEC3').setArray(positions).setBuffer(buf);
  const idxAcc = doc.createAccessor('IDX').setType('SCALAR').setArray(indices).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setIndices(idxAcc).setMaterial(mat);
  const mesh = doc.createMesh('cube').addPrimitive(prim);
  const node = doc.createNode('cube_node').setMesh(mesh);
  const scene = doc.createScene('main').addChild(node);
  doc.getRoot().setDefaultScene(scene);

  const io = await createConfiguredIO();
  const u8 = await io.writeBinary(doc);
  return Buffer.from(u8);
}

async function startMockServer(
  handler: (req: http.IncomingMessage, body: Buffer, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      handler(req, Buffer.concat(chunks), res);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;
  return {
    url,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function expectCliError(
  args: string[],
  env: NodeJS.ProcessEnv,
  expectedSubstring: RegExp | string,
): Promise<void> {
  await assert.rejects(
    execFileAsync(process.execPath, [CLI_ENTRY, ...args], { env }),
    (err: { code?: number; stdout?: string }) => {
      assert.equal(err.code, 1);
      const parsed = JSON.parse(err.stdout ?? '{}') as { status?: string; error?: string };
      assert.equal(parsed.status, 'ERROR');
      assert.ok(parsed.error, 'Expected JSON error message');
      if (typeof expectedSubstring === 'string') {
        assert.ok(
          parsed.error.includes(expectedSubstring),
          `Expected error to include "${expectedSubstring}", got: ${parsed.error}`,
        );
      } else {
        assert.match(parsed.error, expectedSubstring);
      }
      return true;
    },
  );
}

describe('stageblock generate-model', () => {
  it('fails fast with actionable env var errors for missing credentials, invalid provider, and missing image', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genmodel-fail-'));
    try {
      const imgPath = path.join(tmpDir, 'ref.png');
      await createSyntheticPng(imgPath);

      // Missing credentials via CLI --json
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'meshy', '--json'],
        cleanProviderEnv(),
        'MESHY_API_KEY',
      );
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'tripo', '--json'],
        cleanProviderEnv(),
        'TRIPO_API_KEY',
      );
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'hunyuan3d', '--json'],
        cleanProviderEnv(),
        /HUNYUAN3D_API_KEY.*HUNYUAN3D_SECRET_ID/,
      );
      // Half-configured Hunyuan3D TC3 credentials
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'hunyuan3d', '--json'],
        cleanProviderEnv({ HUNYUAN3D_SECRET_ID: 'only-id' }),
        'HUNYUAN3D_SECRET_KEY',
      );
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'hunyuan3d', '--json'],
        cleanProviderEnv({ HUNYUAN3D_SECRET_KEY: 'only-key' }),
        'HUNYUAN3D_SECRET_ID',
      );

      // Invalid provider
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'unknown-ai', '--json'],
        cleanProviderEnv(),
        /Unknown model provider/i,
      );

      // Missing image file (with valid creds so credential fast-fail passes and file check triggers)
      const missingImg = path.join(tmpDir, 'does_not_exist.png');
      await expectCliError(
        ['generate-model', missingImg, '--provider', 'meshy', '--json'],
        cleanProviderEnv({ MESHY_API_KEY: 'test-key' }),
        /not found/i,
      );

      // Programmatic API fast-fail checks
      await assert.rejects(
        generateModel({ imagePath: imgPath, provider: 'meshy', env: cleanProviderEnv() }),
        /MESHY_API_KEY/,
      );
      await assert.rejects(
        generateModel({ imagePath: imgPath, provider: 'tripo', env: cleanProviderEnv() }),
        /TRIPO_API_KEY/,
      );
      await assert.rejects(
        generateModel({
          imagePath: imgPath,
          provider: 'hunyuan3d',
          env: cleanProviderEnv({ HUNYUAN3D_SECRET_ID: 'id-only' }),
        }),
        /HUNYUAN3D_SECRET_KEY/,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('completes Meshy submit -> poll -> CDN download (without Authorization) -> ingest + --keep-raw and rejects 401', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genmodel-meshy-'));
    const glbBuf = await createSyntheticGlbBuffer();
    let pollCount = 0;
    let cdnAuthHeader: string | undefined = 'unset';
    let submitAuthHeader: string | undefined;
    let submitPayload: Record<string, unknown> | undefined;
    let force401 = false;

    const srv = await startMockServer((req, body, res) => {
      if (force401) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/openapi/v1/image-to-3d') {
        submitAuthHeader = req.headers.authorization;
        submitPayload = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ result: 'meshy-task-123' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/openapi/v1/image-to-3d/meshy-task-123') {
        pollCount++;
        if (pollCount === 1) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'meshy-task-123', status: 'IN_PROGRESS', progress: 50 }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'meshy-task-123',
            status: 'SUCCEEDED',
            model_urls: { glb: `${srv.url}/cdn/meshy-output.glb` },
          }),
        );
        return;
      }
      if (req.method === 'GET' && req.url === '/cdn/meshy-output.glb') {
        cdnAuthHeader = req.headers.authorization;
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
        res.end(glbBuf);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const imgPath = path.join(tmpDir, 'lantern.png');
      await createSyntheticPng(imgPath);
      const outDir = path.join(tmpDir, 'out');

      const { stdout } = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'generate-model',
          imgPath,
          '--provider',
          'meshy',
          '--out',
          outDir,
          '--name',
          'brass_lantern',
          '--height',
          '2.0',
          '--prompt',
          'aged brass lantern',
          '--poll-interval-ms',
          '10',
          '--keep-raw',
          '--json',
        ],
        {
          env: cleanProviderEnv({
            MESHY_API_KEY: 'meshy-secret-token',
            MESHY_API_BASE: srv.url,
          }),
        },
      );

      const result = JSON.parse(stdout) as GenerateModelResult;
      assert.equal(result.status, 'OK');
      assert.equal(result.provider, 'meshy');
      assert.equal(result.taskId, 'meshy-task-123');
      assert.equal(submitAuthHeader, 'Bearer meshy-secret-token');
      const capturedSubmit = submitPayload as Record<string, unknown> | undefined;
      assert.ok(capturedSubmit, 'Expected Meshy submit payload');
      assert.ok(String(capturedSubmit.image_url ?? '').startsWith('data:image/png;base64,'));
      assert.equal(capturedSubmit.texture_prompt, 'aged brass lantern');
      assert.equal(pollCount, 2);
      assert.equal(cdnAuthHeader, undefined, 'Pre-signed CDN download must not carry Authorization header');

      assert.equal(result.manifest.source, 'meshy');
      assert.equal(result.manifest.type, 'model');
      assert.equal(result.manifest.bounds?.min[1], 0);
      assert.ok(Math.abs((result.manifest.bounds?.size[1] ?? 0) - 2.0) < 0.02);
      assert.equal(result.manifest.metrics.triangles, 12);
      await fs.access(result.outputPath);
      await fs.access(result.manifestPath);
      assert.ok(result.rawPath && result.rawPath.endsWith('brass_lantern.raw.glb'));
      await fs.access(result.rawPath);

      const diskManifest = JSON.parse(await fs.readFile(result.manifestPath, 'utf8')) as AssetManifest;
      assert.equal(diskManifest.source, 'meshy');

      // 401 failure names MESHY_API_KEY
      force401 = true;
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'meshy', '--poll-interval-ms', '10', '--json'],
        cleanProviderEnv({
          MESHY_API_KEY: 'bad-token',
          MESHY_API_BASE: srv.url,
        }),
        'MESHY_API_KEY',
      );
    } finally {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('completes Tripo upload -> submit -> poll -> CDN download (without Authorization) -> ingest and rejects 401', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genmodel-tripo-'));
    const glbBuf = await createSyntheticGlbBuffer();
    let pollCount = 0;
    let cdnAuthHeader: string | undefined = 'unset';
    let force401 = false;

    const srv = await startMockServer((req, body, res) => {
      if (force401) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 2000, message: 'Unauthorized' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/upload') {
        assert.equal(req.headers.authorization, 'Bearer tripo-secret');
        assert.ok(body.length > 0);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 0, data: { image_token: 'tok-abc' } }));
        return;
      }
      if (req.method === 'POST' && req.url === '/task') {
        assert.equal(req.headers.authorization, 'Bearer tripo-secret');
        const payload = JSON.parse(body.toString('utf8')) as { type?: string; file?: { file_token?: string } };
        assert.equal(payload.type, 'image_to_model');
        assert.equal(payload.file?.file_token, 'tok-abc');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 0, data: { task_id: 'tripo-task-456' } }));
        return;
      }
      if (req.method === 'GET' && req.url === '/task/tripo-task-456') {
        pollCount++;
        if (pollCount === 1) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 0, data: { status: 'running' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            code: 0,
            data: {
              status: 'success',
              output: { pbr_model: `${srv.url}/cdn/tripo-model.glb` },
            },
          }),
        );
        return;
      }
      if (req.method === 'GET' && req.url === '/cdn/tripo-model.glb') {
        cdnAuthHeader = req.headers.authorization;
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
        res.end(glbBuf);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const imgPath = path.join(tmpDir, 'statue.png');
      await createSyntheticPng(imgPath);
      const outDir = path.join(tmpDir, 'out');

      const result = await generateModel({
        imagePath: imgPath,
        provider: 'tripo',
        outDir,
        name: 'stone_statue',
        pollIntervalMs: 10,
        env: cleanProviderEnv({
          TRIPO_API_KEY: 'tripo-secret',
          TRIPO_API_BASE: srv.url,
        }),
      });

      assert.equal(result.status, 'OK');
      assert.equal(result.provider, 'tripo');
      assert.equal(result.taskId, 'tripo-task-456');
      assert.equal(pollCount, 2);
      assert.equal(cdnAuthHeader, undefined);
      assert.equal(result.manifest.source, 'tripo');
      assert.equal(result.manifest.bounds?.min[1], 0);
      assert.equal(result.manifest.metrics.triangles, 12);

      force401 = true;
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'tripo', '--poll-interval-ms', '10', '--json'],
        cleanProviderEnv({
          TRIPO_API_KEY: 'bad-tripo',
          TRIPO_API_BASE: srv.url,
        }),
        'TRIPO_API_KEY',
      );
    } finally {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports Hunyuan3D Mode A (Bearer gateway) and Mode B (Tencent Cloud TC3) + auth errors', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-genmodel-hunyuan-'));
    const glbBuf = await createSyntheticGlbBuffer();

    let modeAPoll = 0;
    let modeACdnAuth: string | undefined = 'unset';
    let modeA401 = false;
    const modeASrv = await startMockServer((req, body, res) => {
      if (modeA401) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid API key' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/image-to-3d') {
        assert.equal(req.headers.authorization, 'Bearer hy-gw-key');
        const payload = JSON.parse(body.toString('utf8')) as { image_base64?: string };
        assert.ok(payload.image_base64 && payload.image_base64.length > 0);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ task_id: 'hy-mode-a-1' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/image-to-3d/hy-mode-a-1') {
        modeAPoll++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (modeAPoll === 1) {
          res.end(JSON.stringify({ status: 'RUN' }));
        } else {
          res.end(JSON.stringify({ status: 'SUCCEEDED', glb_url: `${modeASrv.url}/cdn/hy-a.glb` }));
        }
        return;
      }
      if (req.method === 'GET' && req.url === '/cdn/hy-a.glb') {
        modeACdnAuth = req.headers.authorization;
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
        res.end(glbBuf);
        return;
      }
      res.writeHead(404).end();
    });

    let modeBPoll = 0;
    let modeBCdnAuth: string | undefined = 'unset';
    let modeBAuthError = false;
    const seenTc3Headers: Array<{ action?: string; auth?: string }> = [];
    const modeBSrv = await startMockServer((req, _body, res) => {
      if (req.method === 'POST' && req.url === '/') {
        const action = String(req.headers['x-tc-action'] ?? '');
        const auth = String(req.headers.authorization ?? '');
        seenTc3Headers.push({ action, auth });
        if (modeBAuthError) {
          // Tencent Cloud returns Response.Error inside HTTP 200
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              Response: {
                Error: {
                  Code: 'AuthFailure.SignatureFailure',
                  Message: 'The provided credentials could not be validated.',
                },
                RequestId: 'req-fail',
              },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (action === 'SubmitHunyuanTo3DJob') {
          res.end(JSON.stringify({ Response: { JobId: 'tc3-job-789', RequestId: 'req-1' } }));
        } else if (action === 'QueryHunyuanTo3DJob') {
          modeBPoll++;
          if (modeBPoll === 1) {
            res.end(JSON.stringify({ Response: { Status: 'RUN', RequestId: 'req-2' } }));
          } else {
            res.end(
              JSON.stringify({
                Response: {
                  Status: 'DONE',
                  ResultFile3Ds: [{ Type: 'GLB', Url: `${modeBSrv.url}/cdn/hy-b.glb` }],
                  RequestId: 'req-3',
                },
              }),
            );
          }
        } else {
          res.writeHead(400).end();
        }
        return;
      }
      if (req.method === 'GET' && req.url === '/cdn/hy-b.glb') {
        modeBCdnAuth = req.headers.authorization;
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
        res.end(glbBuf);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const imgPath = path.join(tmpDir, 'vase.png');
      await createSyntheticPng(imgPath);

      // Mode A
      const resA = await generateModel({
        imagePath: imgPath,
        provider: 'hunyuan3d',
        outDir: path.join(tmpDir, 'out-a'),
        name: 'hy_vase_a',
        pollIntervalMs: 10,
        env: cleanProviderEnv({
          HUNYUAN3D_API_KEY: 'hy-gw-key',
          HUNYUAN3D_API_BASE: modeASrv.url,
        }),
      });
      assert.equal(resA.status, 'OK');
      assert.equal(resA.manifest.source, 'hunyuan3d');
      assert.equal(resA.manifest.bounds?.min[1], 0);
      assert.equal(resA.manifest.metrics.triangles, 12);
      assert.equal(modeACdnAuth, undefined);

      modeA401 = true;
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'hunyuan3d', '--poll-interval-ms', '10', '--json'],
        cleanProviderEnv({
          HUNYUAN3D_API_KEY: 'bad-hy-key',
          HUNYUAN3D_API_BASE: modeASrv.url,
        }),
        'HUNYUAN3D_API_KEY',
      );

      // Mode B TC3
      const { stdout: tc3Out } = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'generate-model',
          imgPath,
          '--provider',
          'hunyuan3d',
          '--out',
          path.join(tmpDir, 'out-b'),
          '--name',
          'hy_vase_b',
          '--poll-interval-ms',
          '10',
          '--json',
        ],
        {
          env: cleanProviderEnv({
            HUNYUAN3D_SECRET_ID: 'AKIDtest123',
            HUNYUAN3D_SECRET_KEY: 'secretkey456',
            HUNYUAN3D_API_BASE: modeBSrv.url,
          }),
        },
      );
      const resB = JSON.parse(tc3Out) as GenerateModelResult;
      assert.equal(resB.status, 'OK');
      assert.equal(resB.provider, 'hunyuan3d');
      assert.equal(resB.taskId, 'tc3-job-789');
      assert.equal(resB.manifest.source, 'hunyuan3d');
      assert.equal(resB.manifest.bounds?.min[1], 0);
      assert.equal(resB.manifest.metrics.triangles, 12);
      assert.equal(modeBCdnAuth, undefined);
      assert.ok(seenTc3Headers[0].auth?.startsWith('TC3-HMAC-SHA256 Credential=AKIDtest123/'));
      assert.equal(seenTc3Headers[0].action, 'SubmitHunyuanTo3DJob');
      assert.equal(seenTc3Headers[1].action, 'QueryHunyuanTo3DJob');

      // Mode B Response.Error auth failure inside HTTP 200
      modeBAuthError = true;
      await expectCliError(
        ['generate-model', imgPath, '--provider', 'hunyuan3d', '--poll-interval-ms', '10', '--json'],
        cleanProviderEnv({
          HUNYUAN3D_SECRET_ID: 'AKIDbad',
          HUNYUAN3D_SECRET_KEY: 'badsecret',
          HUNYUAN3D_API_BASE: modeBSrv.url,
        }),
        /HUNYUAN3D_SECRET_ID.*HUNYUAN3D_SECRET_KEY/,
      );
    } finally {
      await modeASrv.close();
      await modeBSrv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
