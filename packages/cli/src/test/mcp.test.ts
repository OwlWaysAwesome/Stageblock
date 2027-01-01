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
import { getWarmSessionCount } from '../cdpPool.js';
import { createConfiguredIO } from '../ingest.js';
import { MCP_RESOURCES, MCP_TOOLS, handleMcpRequest, runMcpServer } from '../mcp.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function resolveTestFfmpegPath(tmpDir: string): Promise<string | undefined> {
  try {
    await execFileAsync('ffmpeg', ['-version']);
    return undefined;
  } catch {
    const stubPath = path.join(tmpDir, 'mock-ffmpeg.mjs');
    await fs.writeFile(
      stubPath,
      `#!${process.execPath}
import fs from 'node:fs';
const outPath = process.argv[process.argv.length - 1];
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const buf = Buffer.concat(chunks);
if (buf.length < 8) {
  process.stderr.write('No video frame bytes received on stdin\\n');
  process.exit(2);
}
fs.writeFileSync(outPath, Buffer.concat([Buffer.from('MOCKMP4'), buf.subarray(0, 64)]));
`,
      { mode: 0o755 },
    );
    return stubPath;
  }
}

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
      let currentExposure = 1.0;
      let activeLens = null;

      function draw(t = 0) {
        const w = canvas.width;
        const h = canvas.height;
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, activeLens === 'depth' ? '#ffffff' : '#38bdf8');
        grad.addColorStop(0.65, activeLens === 'depth' ? '#888888' : '#cbd5e1');
        grad.addColorStop(1, activeLens === 'depth' ? '#111111' : '#475569');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        const shift = Math.sin(t * 2 + currentPos[0]) * 24;
        ctx.fillStyle = activeLens === 'sheet' ? '#f59e0b' : currentExposure > 1.1 ? '#334155' : '#0f172a';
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
        getSceneGraph() {
          return {
            entities: [
              {
                name: 'HeroPavilion',
                uuid: 'hero-1',
                type: 'Group',
                role: 'hero',
                visible: true,
                position: [0, 0, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                bounds: { min: [-1, 0, -1], max: [1, 2, 1], center: [0, 1, 0], size: [2, 2, 2] },
                meshCount: 1,
                materials: ['WhiteMarble'],
              },
            ],
            lights: [{ name: 'SunLight', type: 'DirectionalLight', color: '#fff0dd', intensity: 2.2, visible: true, position: [10, 15, 8] }],
            camera: { position: currentPos, target: currentTarget, fov: 40, near: 0.1, far: 500 },
            stats: { drawCalls: 4, triangles: 240, passes: 2, geometries: 1, textures: 0, programs: 1, rafFrameMs: 16, cpuRenderMs: 1.5, gpuRenderMs: null, pixelRatio: 1, avgFps: 60, p5Fps: 60 },
            materials: [{ name: 'WhiteMarble', uuid: 'mat-1', type: 'MeshStandardMaterial', color: '#ffffff', roughness: 0.4, metalness: 0, emissive: '#000000', emissiveIntensity: 0, hasMap: false, hasNormalMap: false, hasRoughnessMap: false, hasShaderHooks: true }],
          };
        },
        patch(delta) {
          const applied = [];
          if (delta && delta.stage && typeof delta.stage.exposure === 'number') {
            currentExposure = delta.stage.exposure;
            applied.push('stage.exposure');
          }
          if (delta && delta.camera && Array.isArray(delta.camera.position)) {
            currentPos = delta.camera.position;
            applied.push('camera');
          }
          draw(1.25);
          return { applied, warnings: [] };
        },
        focusEntity(name) {
          if (String(name).toLowerCase().includes('pavilion')) {
            currentPos = [2.5, 1.8, 3.2];
            currentTarget = [0, 1, 0];
            draw(1.25);
            return { position: currentPos, target: currentTarget };
          }
          return null;
        },
        findSafeCamera(desiredPos) {
          return desiredPos;
        },
        validateBlueprint(bp) {
          const expectedHeight = bp && bp.realWorldDimensionsMeters ? bp.realWorldDimensionsMeters.height : 2;
          const pass = Math.abs(2 - expectedHeight) <= Math.max(0.4, expectedHeight * 0.2);
          return {
            pass,
            subject: (bp && bp.subject) || 'Pavilion',
            checks: [
              {
                id: 'dimension:height',
                pass,
                expected: expectedHeight + 'm (±20%)',
                actual: '2m',
                message: pass ? 'height within tolerance' : 'height out of tolerance',
              },
            ],
            summary: pass ? '1/1 checks passed (PASS)' : '0/1 checks passed (FAIL)',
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
  it('exposes all 20 typed tools and 4 resources, advertises resources capability, handles notifications/errors, and drains on early stdin EOF', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-mcp-proto-'));
    const client = new StdioMcpClient();
    try {
      // 1) initialize across supported protocol versions + ping + notification silence
      const initRes = await client.request(1, 'initialize', { protocolVersion: '2025-06-18' });
      assert.equal(initRes.result?.protocolVersion, '2025-06-18');
      assert.deepEqual(initRes.result?.capabilities, {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
      });

      // Notification without id MUST NOT emit any response
      client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

      const pingRes = await client.request(2, 'ping');
      assert.deepEqual(pingRes.result, {});

      // 2) tools/list exposes exact 24 tools with strict typed schemas
      const listRes = await client.request(3, 'tools/list');
      const tools = listRes.result?.tools as Array<{
        name: string;
        inputSchema: { type: string; additionalProperties: boolean; required?: string[] };
      }>;
      assert.equal(tools.length, 24);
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
          'fetch_geo',
          'ingest_model',
          'ingest_splat',
          'pack_card',
          'compress_ktx2',
          'doctor_project',
          'add_blocks',
          'query_scene',
          'patch_scene',
          'inspect_entity',
          'validate_blueprint',
          'auto_fix_scene',
          'plan_world',
          'verify_scene',
          'fetch_refs',
        ],
      );
      const optionalOnlyTools = new Set([
        'doctor_project',
        'add_blocks',
        'auto_fix_scene',
        'verify_scene',
        'fetch_refs',
      ]);
      for (const tool of tools) {
        assert.equal(tool.inputSchema.type, 'object');
        assert.equal(tool.inputSchema.additionalProperties, false);
        if (!optionalOnlyTools.has(tool.name)) {
          assert.ok(
            Array.isArray(tool.inputSchema.required) && tool.inputSchema.required.length > 0,
            `Expected required fields on MCP tool "${tool.name}"`,
          );
        }
      }

      // 2b) resources/list exposes exact 5 stageblock://* resources
      const resList = await client.request(31, 'resources/list');
      const resources = resList.result?.resources as Array<{ uri: string; mimeType: string }>;
      assert.equal(resources.length, 5);
      assert.deepEqual(
        resources.map((r) => r.uri),
        [
          'stageblock://skill',
          'stageblock://blocks',
          'stageblock://blueprint',
          'stageblock://manifests',
          'stageblock://art-directions',
        ],
      );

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

      // 3b) MCP create_project with explicit world kind omits predefined starter meshes
      const customWorldDir = path.join(tmpDir, 'underwater-temple');
      const customResp = await client.request(6, 'tools/call', {
        name: 'create_project',
        arguments: {
          dir: customWorldDir,
          world: 'underwater coral temple',
          profile: 'showcase',
          installSkill: true,
        },
      });
      const customStruct = customResp.result?.structuredContent as {
        status: string;
        template: string;
        world?: string;
        includeStarterMeshes: boolean;
      };
      assert.equal(customStruct.status, 'OK');
      assert.equal(customStruct.template, 'blank');
      assert.equal(customStruct.world, 'underwater coral temple');
      assert.equal(customStruct.includeStarterMeshes, false);
      const customMain = await fs.readFile(path.join(customWorldDir, 'src', 'main.ts'), 'utf8');
      assert.ok(customMain.includes('World intent: underwater coral temple'));
      assert.ok(!customMain.includes('hero_block'));
      assert.ok(!customMain.includes('glazed-candy'));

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
        includeStarterMeshes: boolean;
        addedBlocks: string[];
      };
      assert.equal(createStruct.status, 'OK');
      assert.equal(createStruct.includeStarterMeshes, true);
      assert.equal(createStruct.addedBlocks.length, 34);
      await fs.access(path.join(projDir, 'stageblock.json'));
      for (const f of ['shaderHook.ts', 'scene.ts', 'audio.ts', 'sequencer.ts', 'world.ts', 'viewer.ts', 'tiles.ts', 'webgpu.ts']) {
        await fs.access(path.join(projDir, 'src', 'stageblock', f));
      }
    } finally {
      await client.close().catch(() => {});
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
              panelHeight: 272,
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
              panelHeight: 272,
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
              panelHeight: 272,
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

      // 5) compare_reference (different) -> 3-panel perceptual diff PNG (width === panelWidth * 3)
      const cmpDiff = messages.find((m) => m.id === 5)!;
      const cmpDiffStruct = cmpDiff.result?.structuredContent as {
        status: string;
        width: number;
        height: number;
        lumaDiffMean: number;
        rgbDiffMean: number;
        perceptualDiff?: {
          ssim: number;
          edgeIoU: number;
          paletteDeltaE: number;
          contrastDelta: number;
          overallScore: number;
        };
      };
      assert.equal(cmpDiffStruct.status, 'OK');
      assert.equal(cmpDiffStruct.width, 960);
      assert.equal(cmpDiffStruct.height, 272);
      assert.ok(cmpDiffStruct.rgbDiffMean > 0.3 && cmpDiffStruct.rgbDiffMean <= 1);
      assert.ok(cmpDiffStruct.lumaDiffMean >= 0 && cmpDiffStruct.lumaDiffMean <= 1);
      assert.ok(cmpDiffStruct.perceptualDiff, 'Expected perceptualDiff metrics from compare_reference');
      assert.ok(cmpDiffStruct.perceptualDiff.paletteDeltaE > 10);
      assertValidPngImageBlock((cmpDiff.result?.content as unknown[])[1]);

      // 6) compare_reference (identical)
      const cmpSame = messages.find((m) => m.id === 6)!;
      const cmpSameStruct = cmpSame.result?.structuredContent as {
        width: number;
        lumaDiffMean: number;
        rgbDiffMean: number;
        perceptualDiff?: {
          ssim: number;
          paletteDeltaE: number;
          overallScore: number;
        };
      };
      assert.equal(cmpSameStruct.width, 960);
      assert.equal(cmpSameStruct.lumaDiffMean, 0);
      assert.equal(cmpSameStruct.rgbDiffMean, 0);
      assert.ok(cmpSameStruct.perceptualDiff);
      assert.ok(cmpSameStruct.perceptualDiff.ssim >= 0.99);
      assert.equal(cmpSameStruct.perceptualDiff.paletteDeltaE, 0);
      assert.ok(cmpSameStruct.perceptualDiff.overallScore >= 95);

      // 7) regression: compare_reference with 1-channel grayscale PNG refImagePath
      const grayMeta = await sharp(grayRefPath).metadata();
      assert.equal(grayMeta.channels, 1);
      const cmpGray = messages.find((m) => m.id === 7)!;
      assert.equal(cmpGray.result?.isError, undefined);
      const cmpGrayStruct = cmpGray.result?.structuredContent as {
        status: string;
        width: number;
        lumaDiffMean: number;
        rgbDiffMean: number;
        perceptualDiff?: { ssim: number; overallScore: number };
      };
      assert.equal(cmpGrayStruct.status, 'OK');
      assert.equal(cmpGrayStruct.width, 960);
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
      assert.ok(cmpGrayStruct.perceptualDiff && Number.isFinite(cmpGrayStruct.perceptualDiff.ssim));
      assertValidPngImageBlock((cmpGray.result?.content as unknown[])[1]);

      // Verify handleMcpRequest honors unsupported protocol fallback and v3.0 catalog sizes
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
      assert.equal(MCP_TOOLS.length, 24);
      assert.equal(MCP_RESOURCES.length, 5);
    } finally {
      await mockSrv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves all 4 stageblock://* MCP resources via resources/read and executes CLI-parity tools (add_blocks, doctor_project, ingest_model, pack_card)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-mcp-res-'));
    try {
      // 1) resources/read for stageblock://skill and stageblock://blocks
      const skillRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'stageblock://skill' } },
        { cwd: tmpDir },
      );
      assert.ok(skillRes && 'result' in skillRes);
      const skillContents = (skillRes.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }).contents;
      assert.equal(skillContents.length, 1);
      assert.equal(skillContents[0].uri, 'stageblock://skill');
      assert.equal(skillContents[0].mimeType, 'text/markdown');
      assert.ok(skillContents[0].text.includes('Stageblock'));

      const blocksRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'stageblock://blocks' } },
        { cwd: tmpDir },
      );
      assert.ok(blocksRes && 'result' in blocksRes);
      const blocksCatalog = JSON.parse(
        (blocksRes.result as { contents: Array<{ text: string }> }).contents[0].text,
      ) as { cliVersion: string; count: number; blocks: Array<{ name: string; dependencies: string[] }> };
      assert.equal(blocksCatalog.cliVersion, '3.2.0');
      assert.equal(blocksCatalog.count, 34);
      const viewerEntry = blocksCatalog.blocks.find((b) => b.name === 'viewer');
      assert.deepEqual(viewerEntry?.dependencies, ['scene', 'webgpu']);

      // 2) resources/read for blueprint & manifests when absent -> clean fallback JSON
      const missingBpRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'stageblock://blueprint' } },
        { cwd: tmpDir },
      );
      assert.ok(missingBpRes && 'result' in missingBpRes);
      assert.equal(
        JSON.parse((missingBpRes.result as { contents: Array<{ text: string }> }).contents[0].text).exists,
        false,
      );

      const missingManRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'stageblock://manifests' } },
        { cwd: tmpDir },
      );
      assert.ok(missingManRes && 'result' in missingManRes);
      assert.equal(
        JSON.parse((missingManRes.result as { contents: Array<{ text: string }> }).contents[0].text).count,
        0,
      );

      // Populate blueprint + manifest in cwd and re-read
      await fs.mkdir(path.join(tmpDir, '.stageblock'), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, '.stageblock', 'blueprint.json'),
        JSON.stringify({ subject: 'McpPavilion', realWorldDimensionsMeters: { height: 6 } }, null, 2),
        'utf8',
      );
      await fs.mkdir(path.join(tmpDir, 'public', 'assets', 'stone'), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, 'public', 'assets', 'stone', 'stone.manifest.json'),
        JSON.stringify({
          id: 'stone',
          source: 'local',
          type: 'texture',
          license: 'CC0',
          files: { diffuse: 'stone_diff.webp' },
          metrics: { totalBytes: 2048 },
        }),
        'utf8',
      );

      const bpRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'stageblock://blueprint' } },
        { cwd: tmpDir },
      );
      assert.ok(bpRes && 'result' in bpRes);
      assert.equal(
        JSON.parse((bpRes.result as { contents: Array<{ text: string }> }).contents[0].text).subject,
        'McpPavilion',
      );

      const manRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'stageblock://manifests' } },
        { cwd: tmpDir },
      );
      assert.ok(manRes && 'result' in manRes);
      const manJson = JSON.parse(
        (manRes.result as { contents: Array<{ text: string }> }).contents[0].text,
      ) as { count: number; manifests: Array<{ id: string }> };
      assert.equal(manJson.count, 1);
      assert.equal(manJson.manifests[0].id, 'stone');

      // Unknown resource URI returns JSON-RPC -32602
      const unknownRes = await handleMcpRequest(
        { jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'stageblock://does-not-exist' } },
        { cwd: tmpDir },
      );
      assert.ok(unknownRes && 'error' in unknownRes);
      assert.equal(unknownRes.error.code, -32602);

      // 3) CLI-parity tools: add_blocks (transitive viewer deps) + doctor_project (with fix: true)
      const projDir = path.join(tmpDir, 'mcp-proj');
      await fs.mkdir(projDir, { recursive: true });
      await fs.writeFile(
        path.join(projDir, 'package.json'),
        JSON.stringify(
          { name: 'mcp-proj', dependencies: { three: '0.174.0', '@stageblock/layout': '^3.2.0' } },
          null,
          2,
        ),
        'utf8',
      );
      const addRes = await handleMcpRequest({
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: { name: 'add_blocks', arguments: { dir: projDir, blocks: ['viewer'] } },
      });
      assert.ok(addRes && 'result' in addRes);
      const addStruct = (addRes.result as { structuredContent: { status: string; added: Array<{ name: string }> } }).structuredContent;
      assert.equal(addStruct.status, 'OK');
      const addedNames = addStruct.added.map((a) => a.name);
      assert.ok(addedNames.includes('viewer'));
      assert.ok(addedNames.includes('scene'));
      assert.ok(addedNames.includes('webgpu'));
      assert.ok(addedNames.includes('shaderHook'));

      // Corrupt stage.ts & omit vite.config.ts, then repair via doctor_project({ fix: true })
      const stagePath = path.join(projDir, 'src', 'stageblock', 'stage.ts');
      await fs.writeFile(stagePath, '// drifted\n', 'utf8');
      const docWarnRes = await handleMcpRequest({
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'doctor_project', arguments: { dir: projDir } },
      });
      assert.ok(docWarnRes && 'result' in docWarnRes);
      assert.notEqual(
        (docWarnRes.result as { structuredContent: { status: string } }).structuredContent.status,
        'OK',
      );

      const docFixRes = await handleMcpRequest({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'doctor_project', arguments: { dir: projDir, fix: true } },
      });
      assert.ok(docFixRes && 'result' in docFixRes);
      const docFixStruct = (docFixRes.result as { structuredContent: { status: string } }).structuredContent;
      assert.equal(docFixStruct.status, 'OK');
      await fs.access(path.join(projDir, 'vite.config.ts'));

      // 4) CLI-parity tools: ingest_model & pack_card
      const rawGlbPath = path.join(tmpDir, 'raw_cube.glb');
      await fs.writeFile(rawGlbPath, await createSyntheticGlbBuffer());
      const ingestRes = await handleMcpRequest({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'ingest_model',
          arguments: { inputPath: rawGlbPath, outDir: path.join(tmpDir, 'ingested'), name: 'cube_mcp' },
        },
      });
      assert.ok(ingestRes && 'result' in ingestRes);
      assert.equal(
        (ingestRes.result as { structuredContent: { status: string; manifest: { id: string } } }).structuredContent.status,
        'OK',
      );

      const cardInput = path.join(tmpDir, 'leaf.png');
      const rawRgba = Buffer.alloc(32 * 32 * 4);
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          const i = (y * 32 + x) * 4;
          const inside = x >= 6 && x <= 25 && y >= 6 && y <= 25;
          rawRgba[i] = inside ? 70 : 0;
          rawRgba[i + 1] = inside ? 150 : 0;
          rawRgba[i + 2] = inside ? 60 : 0;
          rawRgba[i + 3] = inside ? 255 : 0;
        }
      }
      await sharp(rawRgba, { raw: { width: 32, height: 32, channels: 4 } }).png().toFile(cardInput);
      const cardRes = await handleMcpRequest({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'pack_card',
          arguments: { inputPath: cardInput, outDir: path.join(tmpDir, 'cards'), name: 'leaf_card', size: 32 },
        },
      });
      assert.ok(cardRes && 'result' in cardRes);
      assert.equal(
        (cardRes.result as { structuredContent: { status: string } }).structuredContent.status,
        'OK',
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invokes inspect_views, audit_scene, compare_reference(url), live warm-session bridge tools, record_video, and closes warm CDP sessions on shutdown', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-mcp-e2e-'));
    const sceneSrv = await startHttpServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(STAGEBLOCK_TEST_PAGE_HTML);
    });

    const testFfmpegPath = await resolveTestFfmpegPath(tmpDir);
    const client = new StdioMcpClient(
      testFfmpegPath ? { ...process.env, FFMPEG_PATH: testFfmpegPath } : process.env,
    );
    try {
      await client.request(1, 'initialize', { protocolVersion: '2025-03-26' });
      client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

      const refImg = path.join(tmpDir, 'ref.png');
      await createSolidPngFile(refImg, 320, 240, 60, 150, 220);

      // 1) inspect_views (including diagnostic G-buffer view "depth")
      const inspectRes = await client.request(
        2,
        'tools/call',
        {
          name: 'inspect_views',
          arguments: {
            url: sceneSrv.url,
            outDir: path.join(tmpDir, 'inspect-out'),
            size: '640x360',
            views: ['hero', 'orbit-left', 'sheet', 'depth'],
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
      assert.equal(inspectStruct.captures.length, 4);
      const inspectContent = inspectRes.result?.content as unknown[];
      assert.equal(inspectContent.length, 5); // 1 text + 4 inline PNGs
      assertValidPngImageBlock(inspectContent[1]);
      assertValidPngImageBlock(inspectContent[2]);
      assertValidPngImageBlock(inspectContent[3]);
      assertValidPngImageBlock(inspectContent[4]);

      // 2) audit_scene passing (reuses warm session)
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

      // 4) compare_reference via url -> 3-panel perceptual diff PNG (width === 360 * 3 = 1080)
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
        perceptualDiff?: { ssim: number; edgeIoU: number; paletteDeltaE: number; overallScore: number };
        inspect?: { status: string };
      };
      assert.equal(cmpUrlStruct.status, 'OK');
      assert.equal(cmpUrlStruct.inspect?.status, 'OK');
      assert.equal(cmpUrlStruct.width, 1080);
      assert.equal(cmpUrlStruct.height, 240);
      assert.ok(cmpUrlStruct.lumaDiffMean >= 0 && cmpUrlStruct.lumaDiffMean <= 1);
      assert.ok(cmpUrlStruct.rgbDiffMean >= 0 && cmpUrlStruct.rgbDiffMean <= 1);
      assert.ok(cmpUrlStruct.perceptualDiff && Number.isFinite(cmpUrlStruct.perceptualDiff.overallScore));
      assertValidPngImageBlock((cmpUrlRes.result?.content as unknown[])[1]);

      // 4b) Live warm-session bridge tools: query_scene -> patch_scene -> inspect_entity -> validate_blueprint
      const queryRes = await client.request(
        51,
        'tools/call',
        {
          name: 'query_scene',
          arguments: { url: sceneSrv.url, size: '640x360', waitMs: 50 },
        },
        60000,
      );
      assert.equal(queryRes.result?.isError, undefined);
      const queryStruct = queryRes.result?.structuredContent as {
        status: string;
        reusedSession: boolean;
        sceneGraph: { entities: Array<{ name: string }> };
      };
      assert.equal(queryStruct.status, 'OK');
      assert.equal(queryStruct.reusedSession, true);
      assert.equal(queryStruct.sceneGraph.entities[0].name, 'HeroPavilion');

      const patchRes = await client.request(
        52,
        'tools/call',
        {
          name: 'patch_scene',
          arguments: {
            url: sceneSrv.url,
            size: '640x360',
            patch: { stage: { exposure: 1.35 } },
            includeImage: true,
          },
        },
        60000,
      );
      assert.equal(patchRes.result?.isError, undefined);
      const patchStruct = patchRes.result?.structuredContent as {
        status: string;
        reusedSession: boolean;
        applied: string[];
      };
      assert.equal(patchStruct.status, 'OK');
      assert.equal(patchStruct.reusedSession, true);
      assert.ok(patchStruct.applied.includes('stage.exposure'));
      assertValidPngImageBlock((patchRes.result?.content as unknown[])[1]);

      const entityRes = await client.request(
        53,
        'tools/call',
        {
          name: 'inspect_entity',
          arguments: {
            url: sceneSrv.url,
            size: '640x360',
            entityName: 'HeroPavilion',
            includeImage: true,
          },
        },
        60000,
      );
      assert.equal(entityRes.result?.isError, undefined);
      const entityStruct = entityRes.result?.structuredContent as {
        status: string;
        reusedSession: boolean;
        entity?: { name: string };
      };
      assert.equal(entityStruct.status, 'OK');
      assert.equal(entityStruct.reusedSession, true);
      assert.equal(entityStruct.entity?.name, 'HeroPavilion');
      assertValidPngImageBlock((entityRes.result?.content as unknown[])[1]);

      const bpPassRes = await client.request(
        54,
        'tools/call',
        {
          name: 'validate_blueprint',
          arguments: {
            url: sceneSrv.url,
            size: '640x360',
            blueprint: { subject: 'Pavilion', realWorldDimensionsMeters: { height: 2 } },
          },
        },
        60000,
      );
      assert.equal(bpPassRes.result?.isError, undefined);
      assert.equal(
        (bpPassRes.result?.structuredContent as { status: string; pass: boolean }).pass,
        true,
      );

      // 5) record_video (uses system ffmpeg if present, or server FFMPEG_PATH shim when ffmpeg is absent)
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

      // 6) Verify in-process runMcpServer() closes warm CDP sessions deterministically on shutdown
      const inProcInput = new PassThrough();
      const inProcOutput = new PassThrough();
      let inProcRaw = '';
      inProcOutput.setEncoding('utf8');
      inProcOutput.on('data', (chunk: string) => {
        inProcRaw += chunk;
      });
      const inProcPromise = runMcpServer({ input: inProcInput, output: inProcOutput });
      inProcInput.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 70,
          method: 'tools/call',
          params: {
            name: 'query_scene',
            arguments: { url: sceneSrv.url, size: '640x360', waitMs: 50, reuseSession: true },
          },
        })}\n`,
      );
      inProcInput.end();
      await inProcPromise;
      const inProcMsg = JSON.parse(inProcRaw.trim()) as RpcMessage;
      assert.equal(
        (inProcMsg.result?.structuredContent as { status?: string })?.status,
        'OK',
      );
      assert.equal(
        getWarmSessionCount(),
        0,
        'runMcpServer() MUST close all warm CDP sessions cleanly on shutdown',
      );

      // Verify stageblock --help lists v3.0 commands
      const { stdout: helpOut } = await execFileAsync(process.execPath, [CLI_ENTRY, '--help']);
      assert.ok(helpOut.includes('stageblock fetch-geo'));
      assert.ok(helpOut.includes('stageblock mcp'));
      assert.ok(helpOut.includes('stageblock sync'));
      assert.ok(helpOut.includes('stageblock export'));
      assert.ok(helpOut.includes('stageblock cache'));
    } finally {
      await client.close().catch(() => {});
      await sceneSrv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
