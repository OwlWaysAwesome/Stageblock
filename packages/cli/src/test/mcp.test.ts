import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Document } from '@gltf-transform/core';
import sharp from 'sharp';
import { createConfiguredIO } from '../ingest.js';
import { MCP_TOOLS, handleMcpRequest, runMcpServer } from '../mcp.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface RpcMessage {
  jsonrpc: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

class StdioMcpClient {
  private proc: ReturnType<typeof spawn>;
  private lines: RpcMessage[] = [];
  private waiters: Array<(msg: RpcMessage) => void> = [];
  private rawStdoutChunks: string[] = [];
  private stderrText = '';
  private buffer = '';

  constructor(env?: NodeJS.ProcessEnv) {
    this.proc = spawn(process.execPath, [CLI_ENTRY, 'mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: env ?? process.env,
    });

    this.proc.stdout!.setEncoding('utf8');
    this.proc.stdout!.on('data', (chunk: string) => {
      this.rawStdoutChunks.push(chunk);
      this.buffer += chunk;
      let nlIdx: number;
      while ((nlIdx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, nlIdx).trim();
        this.buffer = this.buffer.slice(nlIdx + 1);
        if (!line) continue;
        const parsed = JSON.parse(line) as RpcMessage;
        const waiter = this.waiters.shift();
        if (waiter) {
          waiter(parsed);
        } else {
          this.lines.push(parsed);
        }
      }
    });

    this.proc.stderr!.setEncoding('utf8');
    this.proc.stderr!.on('data', (chunk: string) => {
      this.stderrText += chunk;
    });
  }

  send(msg: Record<string, unknown>): void {
    this.proc.stdin!.write(`${JSON.stringify(msg)}\n`);
  }

  async nextResponse(timeoutMs = 30000): Promise<RpcMessage> {
    if (this.lines.length > 0) {
      return this.lines.shift()!;
    }
    return await new Promise<RpcMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for MCP response. stderr:\n${this.stderrText}`));
      }, timeoutMs);
      this.waiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  }

  async request(
    id: number | string,
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 30000,
  ): Promise<RpcMessage> {
    this.send({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });
    while (true) {
      const msg = await this.nextResponse(timeoutMs);
      if (msg.id === id) return msg;
    }
  }

  async close(): Promise<{ code: number | null; rawStdout: string; stderr: string }> {
    this.proc.stdin!.end();
    const code = await new Promise<number | null>((resolve) => {
      if (this.proc.exitCode !== null) {
        resolve(this.proc.exitCode);
      } else {
        this.proc.once('close', resolve);
      }
    });
    return {
      code,
      rawStdout: this.rawStdoutChunks.join(''),
      stderr: this.stderrText,
    };
  }
}

async function startHttpServer(
  handler: (req: http.IncomingMessage, body: Buffer, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => handler(req, Buffer.concat(chunks), res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function createSolidPngFile(
  filePath: string,
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
): Promise<void> {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    raw[i * 3] = r;
    raw[i * 3 + 1] = g;
    raw[i * 3 + 2] = b;
  }
  await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(filePath);
}

async function createSyntheticGlbBuffer(): Promise<Buffer> {
  const doc = new Document();
  const buf = doc.createBuffer('main');
  const mat = doc
    .createMaterial('mat')
    .setBaseColorFactor([0.7, 0.55, 0.4, 1])
    .setRoughnessFactor(0.6);
  const positions = new Float32Array([
    -0.5, 1.0, 0.5, 0.5, 1.0, 0.5, 0.5, 2.0, 0.5, -0.5, 2.0, 0.5, -0.5, 1.0, -0.5, 0.5, 1.0, -0.5,
    0.5, 2.0, -0.5, -0.5, 2.0, -0.5,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3, 5, 4, 7, 5, 7, 6, 3, 2, 6, 3, 6, 7, 4, 5, 1, 4, 1, 0, 1, 5, 6, 1, 6, 2, 4, 0,
    3, 4, 3, 7,
  ]);
  const posAcc = doc.createAccessor('POS').setType('VEC3').setArray(positions).setBuffer(buf);
  const idxAcc = doc.createAccessor('IDX').setType('SCALAR').setArray(indices).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setIndices(idxAcc).setMaterial(mat);
  const mesh = doc.createMesh('cube').addPrimitive(prim);
  const node = doc.createNode('cube_node').setMesh(mesh);
  doc.getRoot().setDefaultScene(doc.createScene('main').addChild(node));
  const io = await createConfiguredIO();
  return Buffer.from(await io.writeBinary(doc));
}

function assertValidPngImageBlock(block: unknown): void {
  assert.ok(block && typeof block === 'object');
  const b = block as { type?: string; mimeType?: string; data?: string };
  assert.equal(b.type, 'image');
  assert.equal(b.mimeType, 'image/png');
  assert.ok(typeof b.data === 'string' && b.data.length > 32);
  const decoded = Buffer.from(b.data, 'base64');
  assert.ok(decoded.subarray(0, 8).equals(PNG_MAGIC), 'Expected valid PNG header in inline image');
}

const STAGEBLOCK_TEST_PAGE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Stageblock MCP Test Scene</title>
    <style>
      html, body, canvas { margin: 0; padding: 0; width: 100%; height: 100%; display: block; background: #1e293b; }
    </style>
  </head>
  <body>
    <canvas id="c" width="640" height="360"></canvas>
    <script>
      const canvas = document.getElementById('c');
      const ctx = canvas.getContext('2d');
      let currentPos = [4, 2.5, 6];
      let currentTarget = [0, 1, 0];
      let activeLens = null;

      function draw(t = 0) {
        const w = canvas.width;
        const h = canvas.height;
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#38bdf8');
        grad.addColorStop(0.65, '#cbd5e1');
        grad.addColorStop(1, '#475569');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        const shift = Math.sin(t * 2 + currentPos[0]) * 24;
        ctx.fillStyle = activeLens === 'sheet' ? '#f59e0b' : '#0f172a';
        ctx.fillRect(w * 0.35 + shift, h * 0.25, w * 0.3, h * 0.45);
      }
      draw(0);

      window.__stageblock = {
        renderFrame(t) {
          draw(t);
        },
        setView(pos, target) {
          currentPos = pos;
          currentTarget = target;
          draw(1.0);
        },
        resetView() {
          currentPos = [4, 2.5, 6];
          currentTarget = [0, 1, 0];
          draw(0);
        },
        setLens(mode) {
          activeLens = mode;
          draw(0);
        },
        getStats() {
          return { drawCalls: 4, triangles: 240, avgFps: 60 };
        },
        getSceneBounds() {
          return {
            hero: { min: [-1, 0, -1], max: [1, 2, 1], center: [0, 1, 0], size: [2, 2, 2] },
            content: { min: [-10, 0, -10], max: [10, 2, 10], center: [0, 1, 0], size: [20, 2, 20] },
            camera: { position: currentPos, target: currentTarget, fov: 40 },
          };
        },
        audit() {
          return {
            pass: true,
            mode: activeLens,
            exposure: { p5: 0.12, p50: 0.52, p95: 0.88, clippedWhitePct: 0, crushedBlackPct: 0 },
            floating: [],
            overlaps: [],
            framing: { visibleCornerRatio: 1, viewportCoveragePct: 45, clippedEdges: [] },
            perf: { drawCalls: 4, triangles: 240, avgFps: 60, budgetWarnings: [] },
            warnings: [],
          };
        },
      };
    </script>
  </body>
</html>`;

describe('stageblock mcp server', () => {
  it('exposes all 8 typed tools in tools/list, handles protocol versions/notifications/errors, and drains on early stdin EOF', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-mcp-proto-'));
    const client = new StdioMcpClient();
    try {
      // 1) initialize across supported protocol versions + ping + notification silence
      const initRes = await client.request(1, 'initialize', { protocolVersion: '2025-06-18' });
      assert.equal(initRes.result?.protocolVersion, '2025-06-18');
      assert.deepEqual(initRes.result?.capabilities, { tools: { listChanged: false } });

      // Notification without id MUST NOT emit any response
      client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

      const pingRes = await client.request(2, 'ping');
      assert.deepEqual(pingRes.result, {});

      // 2) tools/list exposes exact 9 tools with strict typed schemas
      const listRes = await client.request(3, 'tools/list');
      const tools = listRes.result?.tools as Array<{
        name: string;
        inputSchema: { type: string; additionalProperties: boolean; required?: string[] };
      }>;
      assert.equal(tools.length, 9);
      assert.deepEqual(
        tools.map((t) => t.name),
        [
          'create_project',
          'search_assets',
          'generate_3d_model',
          'generate_pbr',
          'compile_pbr',
          'inspect_views',
          'audit_scene',
          'compare_reference',
          'record_video',
        ],
      );
      for (const tool of tools) {
        assert.equal(tool.inputSchema.type, 'object');
        assert.equal(tool.inputSchema.additionalProperties, false);
        assert.ok(Array.isArray(tool.inputSchema.required) && tool.inputSchema.required.length > 0);
      }

      // 3) Unknown tool returns JSON-RPC -32602; domain error returns isError: true
      const unknownToolRes = await client.request(4, 'tools/call', {
        name: 'nonexistent_tool',
        arguments: {},
      });
      assert.equal(unknownToolRes.error?.code, -32602);

      const badArgsRes = await client.request(5, 'tools/call', {
        name: 'compare_reference',
        arguments: { refImagePath: path.join(tmpDir, 'missing.png') },
      });
      assert.equal(badArgsRes.result?.isError, true);
      const errStructured = badArgsRes.result?.structuredContent as { status?: string; error?: string };
      assert.equal(errStructured.status, 'ERROR');
      assert.ok(errStructured.error?.includes('heroImagePath'));

      const closed = await client.close();
      assert.equal(closed.code, 0);

      // Verify zero non-JSON bytes on stdout
      for (const line of closed.rawStdout.trim().split('\n')) {
        assert.doesNotThrow(() => JSON.parse(line));
      }

      // 4) Early stdin EOF drain: send async create_project then immediately end stdin
      const drainClient = new StdioMcpClient();
      const projDir = path.join(tmpDir, 'eof-drain-proj');
      drainClient.send({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05' },
      });
      drainClient.send({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'create_project',
          arguments: { dir: projDir, template: 'minimal', profile: 'web', installSkill: true },
        },
      });
      const drainClosed = await drainClient.close();
      assert.equal(drainClosed.code, 0);

      const drainLines = drainClosed.rawStdout
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as RpcMessage);
      assert.equal(drainLines.length, 2);
      const createMsg = drainLines.find((m) => m.id === 11);
      assert.ok(createMsg, 'Expected create_project response even after immediate stdin EOF');
      const createStruct = createMsg.result?.structuredContent as {
        status: string;
        addedBlocks: string[];
      };
      assert.equal(createStruct.status, 'OK');
      assert.equal(createStruct.addedBlocks.length, 19);
      await fs.access(path.join(projDir, 'stageblock.json'));
      await fs.access(path.join(projDir, 'src', 'stageblock', 'tiles.ts'));
      await fs.access(path.join(projDir, 'src', 'stageblock', 'webgpu.ts'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports injectable streams for compile_pbr (webp inline image + ktx2 note), search_assets, generate_3d_model, and compare_reference', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-mcp-tools-'));
    const glbBuf = await createSyntheticGlbBuffer();
    let meshyPolls = 0;

    const mockSrv = await startHttpServer((req, _body, res) => {
      if (req.url?.startsWith('/full_json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            foundAssets: [
              {
                assetId: 'Bricks052',
                displayName: 'Bricks 052',
                dataType: 'Material',
                categories: ['Bricks'],
                tags: ['brick', 'wall'],
                popularityScore: 900,
              },
            ],
          }),
        );
        return;
      }
      if (req.method === 'POST' && req.url === '/openapi/v1/image-to-3d') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ result: 'mcp-meshy-1' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/openapi/v1/image-to-3d/mcp-meshy-1') {
        meshyPolls++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (meshyPolls === 1) {
          res.end(JSON.stringify({ id: 'mcp-meshy-1', status: 'IN_PROGRESS', progress: 50 }));
        } else {
          res.end(
            JSON.stringify({
              id: 'mcp-meshy-1',
              status: 'SUCCEEDED',
              model_urls: { glb: `${mockSrv.url}/cdn/model.glb` },
            }),
          );
        }
        return;
      }
      if (req.method === 'GET' && req.url === '/cdn/model.glb') {
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
        res.end(glbBuf);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const albedoPath = path.join(tmpDir, 'stone_albedo.png');
      const refPath = path.join(tmpDir, 'ref.png');
      const heroPath = path.join(tmpDir, 'hero.png');
      const grayRefPath = path.join(tmpDir, 'gray_ref.png');
      await Promise.all([
        createSolidPngFile(albedoPath, 64, 64, 150, 140, 130),
        createSolidPngFile(refPath, 200, 150, 40, 120, 220),
        createSolidPngFile(heroPath, 200, 150, 220, 120, 40),
        sharp(Buffer.alloc(120 * 90, 128), { raw: { width: 120, height: 90, channels: 1 } })
          .toColorspace('b-w')
          .png()
          .toFile(grayRefPath),
      ]);

      // Test in-process runMcpServer with injectable streams
      const input = new PassThrough();
      const output = new PassThrough();
      let outRaw = '';
      output.setEncoding('utf8');
      output.on('data', (c: string) => {
        outRaw += c;
      });

      const serverPromise = runMcpServer({
        input,
        output,
        env: {
          ...process.env,
          AMBIENTCG_API_BASE: mockSrv.url,
          MESHY_API_KEY: 'test-meshy-key',
          MESHY_API_BASE: mockSrv.url,
        },
      });

      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'compile_pbr',
            arguments: {
              albedoPath,
              outDir: path.join(tmpDir, 'pbr-webp'),
              name: 'cobble_stone',
              size: 64,
            },
          },
        })}\n`,
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'compile_pbr',
            arguments: {
              albedoPath,
              outDir: path.join(tmpDir, 'pbr-ktx2'),
              name: 'cobble_ktx2',
              size: 64,
              format: 'ktx2',
            },
          },
        })}\n`,
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'search_assets',
            arguments: { query: 'bricks', source: 'ambientcg', type: 'texture', limit: 5 },
          },
        })}\n`,
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'generate_3d_model',
            arguments: {
              imagePath: albedoPath,
              provider: 'meshy',
              outDir: path.join(tmpDir, 'gen-out'),
              name: 'test_cube',
              pollIntervalMs: 10,
            },
          },
        })}\n`,
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'compare_reference',
            arguments: {
              heroImagePath: heroPath,
              refImagePath: refPath,
              outDir: path.join(tmpDir, 'cmp-diff'),
              panelWidth: 320,
              panelHeight: 240,
            },
          },
        })}\n`,
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'compare_reference',
            arguments: {
              heroImagePath: refPath,
              refImagePath: refPath,
              outDir: path.join(tmpDir, 'cmp-same'),
              panelWidth: 320,
              panelHeight: 240,
            },
          },
        })}\n`,
      );
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'compare_reference',
            arguments: {
              heroImagePath: heroPath,
              refImagePath: grayRefPath,
              outDir: path.join(tmpDir, 'cmp-gray'),
              panelWidth: 320,
              panelHeight: 240,
            },
          },
        })}\n`,
      );
      input.end();

      await serverPromise;

      const messages = outRaw
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as RpcMessage);
      assert.equal(messages.length, 7);

      // 1) compile_pbr WebP returns structured JSON + inline webp image block
      const pbrWebp = messages.find((m) => m.id === 1)!;
      assert.equal(pbrWebp.result?.isError, undefined);
      const pbrWebpStruct = pbrWebp.result?.structuredContent as {
        status: string;
        autoHeight: boolean;
        manifest: { files: { diffuse?: string } };
      };
      assert.equal(pbrWebpStruct.status, 'OK');
      assert.equal(pbrWebpStruct.autoHeight, true);
      assert.ok(pbrWebpStruct.manifest.files.diffuse?.endsWith('.webp'));
      const pbrWebpContent = pbrWebp.result?.content as Array<{
        type: string;
        mimeType?: string;
        data?: string;
      }>;
      assert.equal(pbrWebpContent.length, 2);
      assert.equal(pbrWebpContent[1].type, 'image');
      assert.equal(pbrWebpContent[1].mimeType, 'image/webp');
      assert.equal(
        Buffer.from(pbrWebpContent[1].data!, 'base64').subarray(0, 4).toString('ascii'),
        'RIFF',
      );

      // 2) compile_pbr KTX2 omits inline image block and adds JSON note
      const pbrKtx2 = messages.find((m) => m.id === 2)!;
      const pbrKtx2Struct = pbrKtx2.result?.structuredContent as {
        manifest: { files: { diffuse?: string } };
        imagePreviewNote?: string;
      };
      assert.ok(pbrKtx2Struct.manifest.files.diffuse?.endsWith('.ktx2'));
      assert.ok(pbrKtx2Struct.imagePreviewNote?.includes('.ktx2'));
      assert.equal((pbrKtx2.result?.content as unknown[]).length, 1);

      // 3) search_assets
      const searchMsg = messages.find((m) => m.id === 3)!;
      const searchStruct = searchMsg.result?.structuredContent as {
        status: string;
        candidates: Array<{ id: string }>;
      };
      assert.equal(searchStruct.status, 'OK');
      assert.equal(searchStruct.candidates[0].id, 'Bricks052');

      // 4) generate_3d_model
      const genMsg = messages.find((m) => m.id === 4)!;
      const genStruct = genMsg.result?.structuredContent as {
        status: string;
        manifest: { source: string; metrics: { triangles: number } };
      };
      assert.equal(genStruct.status, 'OK');
      assert.equal(genStruct.manifest.source, 'meshy');
      assert.equal(genStruct.manifest.metrics.triangles, 12);

      // 5) compare_reference (different)
      const cmpDiff = messages.find((m) => m.id === 5)!;
      const cmpDiffStruct = cmpDiff.result?.structuredContent as {
        status: string;
        width: number;
        height: number;
        lumaDiffMean: number;
        rgbDiffMean: number;
      };
      assert.equal(cmpDiffStruct.status, 'OK');
      assert.equal(cmpDiffStruct.width, 640);
      assert.equal(cmpDiffStruct.height, 240);
      assert.ok(cmpDiffStruct.rgbDiffMean > 0.3 && cmpDiffStruct.rgbDiffMean <= 1);
      assert.ok(cmpDiffStruct.lumaDiffMean >= 0 && cmpDiffStruct.lumaDiffMean <= 1);
      assertValidPngImageBlock((cmpDiff.result?.content as unknown[])[1]);

      // 6) compare_reference (identical)
      const cmpSame = messages.find((m) => m.id === 6)!;
      const cmpSameStruct = cmpSame.result?.structuredContent as {
        lumaDiffMean: number;
        rgbDiffMean: number;
      };
      assert.equal(cmpSameStruct.lumaDiffMean, 0);
      assert.equal(cmpSameStruct.rgbDiffMean, 0);

      // 7) regression: compare_reference with 1-channel grayscale PNG refImagePath
      const grayMeta = await sharp(grayRefPath).metadata();
      assert.equal(grayMeta.channels, 1);
      const cmpGray = messages.find((m) => m.id === 7)!;
      assert.equal(cmpGray.result?.isError, undefined);
      const cmpGrayStruct = cmpGray.result?.structuredContent as {
        status: string;
        lumaDiffMean: number;
        rgbDiffMean: number;
      };
      assert.equal(cmpGrayStruct.status, 'OK');
      assert.ok(
        Number.isFinite(cmpGrayStruct.lumaDiffMean) &&
          cmpGrayStruct.lumaDiffMean >= 0 &&
          cmpGrayStruct.lumaDiffMean <= 1,
      );
      assert.ok(
        Number.isFinite(cmpGrayStruct.rgbDiffMean) &&
          cmpGrayStruct.rgbDiffMean >= 0 &&
          cmpGrayStruct.rgbDiffMean <= 1,
      );
      assertValidPngImageBlock((cmpGray.result?.content as unknown[])[1]);

      // Verify handleMcpRequest honors unsupported protocol fallback
      const fallbackInit = await handleMcpRequest({
        jsonrpc: '2.0',
        id: 99,
        method: 'initialize',
        params: { protocolVersion: '1999-01-01' },
      });
      assert.ok(fallbackInit && 'result' in fallbackInit);
      assert.equal(
        (fallbackInit.result as { protocolVersion: string }).protocolVersion,
        '2025-03-26',
      );
      assert.equal(MCP_TOOLS.length, 9);
    } finally {
      await mockSrv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invokes inspect_views, audit_scene (including doctor ERROR -> FAIL), compare_reference(url), and record_video E2E over stdio', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-mcp-e2e-'));
    const sceneSrv = await startHttpServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(STAGEBLOCK_TEST_PAGE_HTML);
    });

    const client = new StdioMcpClient();
    try {
      await client.request(1, 'initialize', { protocolVersion: '2025-03-26' });
      client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

      const refImg = path.join(tmpDir, 'ref.png');
      await createSolidPngFile(refImg, 320, 240, 60, 150, 220);

      // 1) inspect_views
      const inspectRes = await client.request(
        2,
        'tools/call',
        {
          name: 'inspect_views',
          arguments: {
            url: sceneSrv.url,
            outDir: path.join(tmpDir, 'inspect-out'),
            size: '640x360',
            views: ['hero', 'orbit-left', 'sheet'],
            waitMs: 50,
            includeImages: true,
          },
        },
        60000,
      );
      assert.equal(inspectRes.result?.isError, undefined);
      const inspectStruct = inspectRes.result?.structuredContent as {
        status: string;
        captures: Array<{ view: string; path: string }>;
      };
      assert.equal(inspectStruct.status, 'OK');
      assert.equal(inspectStruct.captures.length, 3);
      const inspectContent = inspectRes.result?.content as unknown[];
      assert.equal(inspectContent.length, 4); // 1 text + 3 inline PNGs
      assertValidPngImageBlock(inspectContent[1]);
      assertValidPngImageBlock(inspectContent[2]);
      assertValidPngImageBlock(inspectContent[3]);

      // 2) audit_scene passing
      const auditOkRes = await client.request(
        3,
        'tools/call',
        {
          name: 'audit_scene',
          arguments: {
            url: sceneSrv.url,
            outDir: path.join(tmpDir, 'audit-ok'),
            size: '640x360',
            waitMs: 50,
          },
        },
        60000,
      );
      const auditOkStruct = auditOkRes.result?.structuredContent as {
        status: string;
        pass: boolean;
        heroImagePath: string;
      };
      assert.equal(auditOkStruct.status, 'OK');
      assert.equal(auditOkStruct.pass, true);
      await fs.access(auditOkStruct.heroImagePath);
      assertValidPngImageBlock((auditOkRes.result?.content as unknown[])[1]);

      // 3) audit_scene with broken projectDir -> doctor.status === 'ERROR' propagates to status === 'FAIL', pass === false
      const brokenProj = path.join(tmpDir, 'broken-proj');
      await fs.mkdir(path.join(brokenProj, 'public', 'assets'), { recursive: true });
      await fs.writeFile(
        path.join(brokenProj, 'public', 'assets', 'missing.manifest.json'),
        JSON.stringify({
          id: 'missing_box',
          source: 'local',
          type: 'model',
          license: 'custom',
          files: { glb: 'does_not_exist.glb' },
          metrics: { totalBytes: 128 },
        }),
        'utf8',
      );
      const auditFailRes = await client.request(
        4,
        'tools/call',
        {
          name: 'audit_scene',
          arguments: {
            url: sceneSrv.url,
            projectDir: brokenProj,
            outDir: path.join(tmpDir, 'audit-fail'),
            size: '640x360',
            waitMs: 50,
          },
        },
        60000,
      );
      const auditFailStruct = auditFailRes.result?.structuredContent as {
        status: string;
        pass: boolean;
        doctor?: { status: string };
      };
      assert.equal(auditFailStruct.doctor?.status, 'ERROR');
      assert.equal(auditFailStruct.status, 'FAIL');
      assert.equal(auditFailStruct.pass, false);

      // 4) compare_reference via url honoring panelWidth/panelHeight
      const cmpUrlRes = await client.request(
        5,
        'tools/call',
        {
          name: 'compare_reference',
          arguments: {
            url: sceneSrv.url,
            refImagePath: refImg,
            outDir: path.join(tmpDir, 'cmp-url'),
            size: '640x360',
            panelWidth: 360,
            panelHeight: 240,
            waitMs: 50,
          },
        },
        60000,
      );
      const cmpUrlStruct = cmpUrlRes.result?.structuredContent as {
        status: string;
        width: number;
        height: number;
        lumaDiffMean: number;
        rgbDiffMean: number;
        inspect?: { status: string };
      };
      assert.equal(cmpUrlStruct.status, 'OK');
      assert.equal(cmpUrlStruct.inspect?.status, 'OK');
      assert.equal(cmpUrlStruct.width, 720);
      assert.equal(cmpUrlStruct.height, 240);
      assert.ok(cmpUrlStruct.lumaDiffMean >= 0 && cmpUrlStruct.lumaDiffMean <= 1);
      assert.ok(cmpUrlStruct.rgbDiffMean >= 0 && cmpUrlStruct.rgbDiffMean <= 1);
      assertValidPngImageBlock((cmpUrlRes.result?.content as unknown[])[1]);

      // 5) record_video
      const outMp4 = path.join(tmpDir, 'clip.mp4');
      const recRes = await client.request(
        6,
        'tools/call',
        {
          name: 'record_video',
          arguments: {
            url: sceneSrv.url,
            durationSec: 0.25,
            fps: 4,
            size: '320x240',
            outPath: outMp4,
            waitMs: 50,
          },
        },
        60000,
      );
      assert.equal(recRes.result?.isError, undefined);
      const recStruct = recRes.result?.structuredContent as {
        status: string;
        outputPath: string;
        capturedFrames: number;
        totalBytes: number;
      };
      assert.equal(recStruct.status, 'OK');
      assert.ok(recStruct.capturedFrames >= 1);
      assert.ok(recStruct.totalBytes > 0);
      await fs.access(outMp4);

      const closed = await client.close();
      assert.equal(closed.code, 0);

      // Verify stageblock --help lists both fetch-geo and mcp
      const { stdout: helpOut } = await execFileAsync(process.execPath, [CLI_ENTRY, '--help']);
      assert.ok(helpOut.includes('stageblock fetch-geo'));
      assert.ok(helpOut.includes('stageblock mcp'));
    } finally {
      await sceneSrv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
