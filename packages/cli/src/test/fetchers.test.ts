import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflateRawSync } from 'node:zlib';
import { Document } from '@gltf-transform/core';
import sharp from 'sharp';
import { fetchExternalAsset, searchAssets } from '../fetchers/index.js';
import { createConfiguredIO } from '../ingest.js';
import type {
  AssetManifest,
  FetcherSearchResult,
  FetchSuccessResult,
  FetchTooLargeResult,
} from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const useDeflate = entry.deflate !== false;
    const payload = useDeflate ? deflateRawSync(entry.data) : entry.data;
    const method = useDeflate ? 8 : 0;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(entry.data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(entry.data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);

    localParts.push(lfh, payload);
    cdParts.push(cdh);
    offset += lfh.length + payload.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function cleanFetcherEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'AMBIENTCG_API_BASE',
    'SKETCHFAB_API_TOKEN',
    'SKETCHFAB_API_BASE',
    'SMITHSONIAN_API_KEY',
    'SMITHSONIAN_API_BASE',
    'SMITHSONIAN_REQUIRE_API_KEY',
  ]) {
    delete env[key];
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

async function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;
  return {
    url,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function createSolidPngBuffer(
  size: number,
  r: number,
  g: number,
  b: number,
): Promise<Buffer> {
  const raw = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    raw[i * 3] = r;
    raw[i * 3 + 1] = g;
    raw[i * 3 + 2] = b;
  }
  return sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}

async function createSyntheticGlbBuffer(label = 'box'): Promise<Buffer> {
  const doc = new Document();
  const buf = doc.createBuffer('buf');
  const mat = doc.createMaterial('mat').setBaseColorFactor([0.6, 0.5, 0.4, 1]).setRoughnessFactor(0.7);
  const pos = new Float32Array([
    -0.5, 1.0,  0.5,  0.5, 1.0,  0.5,  0.5, 2.0,  0.5, -0.5, 2.0,  0.5,
    -0.5, 1.0, -0.5,  0.5, 1.0, -0.5,  0.5, 2.0, -0.5, -0.5, 2.0, -0.5,
  ]);
  const idx = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    5, 4, 7, 5, 7, 6,
    3, 2, 6, 3, 6, 7,
    4, 5, 1, 4, 1, 0,
    1, 5, 6, 1, 6, 2,
    4, 0, 3, 4, 3, 7,
  ]);
  const posAcc = doc.createAccessor(`${label}_pos`).setType('VEC3').setArray(pos).setBuffer(buf);
  const idxAcc = doc.createAccessor(`${label}_idx`).setType('SCALAR').setArray(idx).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setIndices(idxAcc).setMaterial(mat);
  const mesh = doc.createMesh(label).addPrimitive(prim);
  const node = doc.createNode(`${label}_node`).setMesh(mesh);
  doc.getRoot().setDefaultScene(doc.createScene('main').addChild(node));

  const io = await createConfiguredIO();
  return Buffer.from(await io.writeBinary(doc));
}

function createSyntheticGltfZip(): Buffer {
  // Single triangle in separate .bin buffer packaged as scene.gltf + scene.bin
  const positions = new Float32Array([
    -0.5, 1.5, 0.0,
     0.5, 1.5, 0.0,
     0.0, 2.5, 0.0,
  ]);
  const indices = new Uint16Array([0, 1, 2]);
  const posBytes = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const idxBytes = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);
  const binBuf = Buffer.concat([posBytes, idxBytes]);

  const gltfJson = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'sketch_tri', mesh: 0 }],
    meshes: [
      {
        name: 'sketch_tri_mesh',
        primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
      },
    ],
    materials: [
      {
        name: 'sketch_mat',
        pbrMetallicRoughness: { baseColorFactor: [0.5, 0.6, 0.7, 1.0], roughnessFactor: 0.5 },
      },
    ],
    buffers: [{ uri: 'scene.bin', byteLength: binBuf.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
      { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [-0.5, 1.5, 0],
        max: [0.5, 2.5, 0],
      },
      {
        bufferView: 1,
        componentType: 5123,
        count: 3,
        type: 'SCALAR',
      },
    ],
  });

  return buildZipBuffer([
    { name: 'scene.gltf', data: Buffer.from(gltfJson, 'utf8') },
    { name: 'scene.bin', data: binBuf },
  ]);
}

describe('stageblock external asset & PBR fetchers', () => {
  it('supports searchAssets() across polyhaven, ambientcg, sketchfab, and smithsonian', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-search-all-'));

    const acgSrv = await startMockServer((req, res) => {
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
                popularityScore: 1000,
                downloadFolders: {
                  default: {
                    downloadFiletypeCategories: {
                      zip: { downloads: [{ attribute: '1K-JPG', size: 123456, downloadLink: 'https://example.com/b.zip' }] },
                    },
                  },
                },
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    const sfSrv = await startMockServer((req, res) => {
      if (req.url?.startsWith('/search')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            results: [
              {
                uid: 'sf-uid-1',
                name: 'Ancient Lantern',
                license: { slug: 'cc0', label: 'CC0 Public Domain' },
                categories: [{ name: 'Architecture' }],
                tags: [{ name: 'lantern' }],
                archives: { gltf: { size: 50000 } },
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    const siSrv = await startMockServer((req, res) => {
      if (req.url?.startsWith('/search')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            response: {
              rows: [
                {
                  id: 'si-obj-1',
                  title: 'Woolly Mammoth Skeleton',
                  content: {
                    descriptiveNonRepeating: {
                      metadata_usage: { access: 'CC0' },
                      online_media: {
                        media: [
                          {
                            type: '3d_voyager',
                            usage: { access: 'CC0' },
                            resources: [
                              {
                                url: 'https://example.com/mammoth.glb',
                                attributes: { MODEL_FILE_TYPE: 'glb', DRACO_COMPRESSED: false, FILE_SIZE: 250000 },
                              },
                            ],
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    try {
      // 1) Poly Haven via mocked fetchImpl (zero live network)
      const phRes = await searchAssets({
        source: 'polyhaven',
        query: 'cobblestone',
        type: 'texture',
        cacheDir: path.join(tmpDir, 'ph-cache'),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              cobblestone_floor_01: {
                name: 'Cobblestone Floor 01',
                type: 1,
                categories: ['stone'],
                tags: ['cobblestone', 'floor'],
                download_count: 5000,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      assert.equal(phRes.status, 'OK');
      assert.equal(phRes.source, 'polyhaven');
      assert.equal(phRes.candidates[0].id, 'cobblestone_floor_01');

      // 2) ambientCG via CLI `stageblock search`
      const { stdout: acgOut } = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'search', 'bricks', '--source', 'ambientcg', '--type', 'texture', '--json'],
        { env: cleanFetcherEnv({ AMBIENTCG_API_BASE: acgSrv.url }) },
      );
      const acgRes = JSON.parse(acgOut) as FetcherSearchResult;
      assert.equal(acgRes.status, 'OK');
      assert.equal(acgRes.source, 'ambientcg');
      assert.equal(acgRes.candidates[0].id, 'Bricks052');
      assert.equal(acgRes.candidates[0].license, 'CC0');

      // 3) Sketchfab via CLI `stageblock search` (works unauthenticated)
      const { stdout: sfOut } = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'search', 'lantern', '--source', 'sketchfab', '--type', 'model', '--json'],
        { env: cleanFetcherEnv({ SKETCHFAB_API_BASE: sfSrv.url }) },
      );
      const sfRes = JSON.parse(sfOut) as FetcherSearchResult;
      assert.equal(sfRes.status, 'OK');
      assert.equal(sfRes.source, 'sketchfab');
      assert.equal(sfRes.candidates[0].id, 'sf-uid-1');
      assert.equal(sfRes.candidates[0].license, 'CC0');

      // 4) Smithsonian via CLI `stageblock search`
      const { stdout: siOut } = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'search', 'mammoth', '--source', 'smithsonian', '--type', 'model', '--json'],
        { env: cleanFetcherEnv({ SMITHSONIAN_API_BASE: siSrv.url }) },
      );
      const siRes = JSON.parse(siOut) as FetcherSearchResult;
      assert.equal(siRes.status, 'OK');
      assert.equal(siRes.source, 'smithsonian');
      assert.equal(siRes.candidates[0].id, 'si-obj-1');
      assert.equal(siRes.candidates[0].license, 'CC0');
    } finally {
      await acgSrv.close();
      await sfSrv.close();
      await siSrv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('ambientcg rejects --type model pre-HTTP, converts NormalDX->GL + ARM from .zip, fetches HDRI, and enforces TOO_LARGE', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-acg-'));
    let httpCalls = 0;

    const [colorPng, normalDxPng, aoPng, roughPng, metalPng] = await Promise.all([
      createSolidPngBuffer(64, 180, 140, 110),
      createSolidPngBuffer(64, 128, 40, 255), // NormalDX: G=40 -> after DX->GL flip G should become ~215
      createSolidPngBuffer(64, 220, 220, 220),
      createSolidPngBuffer(64, 150, 150, 150),
      createSolidPngBuffer(64, 10, 10, 10),
    ]);

    const texZip = buildZipBuffer([
      { name: 'WoodFloor041_1K-PNG_Color.png', data: colorPng },
      { name: 'WoodFloor041_1K-PNG_NormalDX.png', data: normalDxPng },
      { name: 'WoodFloor041_1K-PNG_AmbientOcclusion.png', data: aoPng },
      { name: 'WoodFloor041_1K-PNG_Roughness.png', data: roughPng },
      { name: 'WoodFloor041_1K-PNG_Metalness.png', data: metalPng },
    ]);

    const hdrBytes = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n\x80\x80\x80\x80', 'ascii');

    const srv = await startMockServer((req, res) => {
      httpCalls++;
      if (req.url?.startsWith('/full_json') && req.url.includes('type=Material')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            foundAssets: [
              {
                assetId: 'WoodFloor041',
                displayName: 'Wood Floor 041',
                dataType: 'Material',
                categories: ['Wood'],
                tags: ['wood', 'floor'],
                downloadFolders: {
                  default: {
                    downloadFiletypeCategories: {
                      zip: {
                        downloads: [
                          {
                            attribute: '1K-PNG',
                            size: texZip.length,
                            downloadLink: `${srv.url}/dl/WoodFloor041_1K-PNG.zip`,
                          },
                        ],
                      },
                    },
                  },
                },
              },
              {
                assetId: 'WoodFloor040',
                displayName: 'Wood Floor 040',
                dataType: 'Material',
                categories: ['Wood'],
                tags: ['wood'],
              },
            ],
          }),
        );
        return;
      }
      if (req.url?.startsWith('/full_json') && req.url.includes('type=HDRI')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            foundAssets: [
              {
                assetId: 'DaySky001',
                displayName: 'Day Sky 001',
                dataType: 'HDRI',
                categories: ['Sky'],
                tags: ['sky', 'day'],
                downloadFolders: {
                  default: {
                    downloadFiletypeCategories: {
                      hdr: {
                        downloads: [
                          {
                            attribute: '1K-HDR',
                            size: hdrBytes.length,
                            downloadLink: `${srv.url}/dl/DaySky001_1K.hdr`,
                          },
                        ],
                      },
                    },
                  },
                },
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/dl/WoodFloor041_1K-PNG.zip') {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(texZip);
        return;
      }
      if (req.url === '/dl/DaySky001_1K.hdr') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(hdrBytes);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      // 1) Pre-HTTP rejection of --type model
      await assert.rejects(
        fetchExternalAsset({
          source: 'ambientcg',
          query: 'wood',
          type: 'model',
          outDir: path.join(tmpDir, 'bad-out'),
          env: cleanFetcherEnv({ AMBIENTCG_API_BASE: srv.url }),
        }),
        /does not support --type model/i,
      );
      assert.equal(httpCalls, 0, 'ambientCG must reject --type model before making HTTP calls');

      // 2) Texture fetch + DX->GL green flip + ARM packing + manifest
      const texRes = await fetchExternalAsset({
        source: 'ambientcg',
        query: 'wood floor',
        type: 'texture',
        res: '1k',
        outDir: path.join(tmpDir, 'tex-out'),
        cacheDir: path.join(tmpDir, 'cache'),
        env: cleanFetcherEnv({ AMBIENTCG_API_BASE: srv.url }),
      });
      assert.equal(texRes.status, 'OK');
      assert.equal(texRes.manifest.source, 'ambientcg');
      assert.equal(texRes.manifest.type, 'texture');
      assert.equal(texRes.manifest.license, 'CC0');
      assert.ok(texRes.manifest.files.diffuse?.endsWith('_diff.webp'));
      assert.ok(texRes.manifest.files.normal?.endsWith('_nor_gl.webp'));
      assert.ok(texRes.manifest.files.arm?.endsWith('_arm.webp'));

      const norPath = path.join(texRes.outputDir, texRes.manifest.files.normal!);
      const { data: norData } = await sharp(norPath).raw().toBuffer({ resolveWithObject: true });
      // Original NormalDX G=40 -> inverted GL G=215
      assert.ok(
        norData[1] >= 210 && norData[1] <= 220,
        `Expected NormalDX G=40 flipped to GL ~215, got ${norData[1]}`,
      );

      // 3) HDRI fetch
      const hdriRes = await fetchExternalAsset({
        source: 'ambientcg',
        query: 'day sky',
        type: 'hdri',
        res: '1k',
        outDir: path.join(tmpDir, 'hdri-out'),
        cacheDir: path.join(tmpDir, 'cache'),
        env: cleanFetcherEnv({ AMBIENTCG_API_BASE: srv.url }),
      });
      assert.equal(hdriRes.status, 'OK');
      assert.equal(hdriRes.manifest.source, 'ambientcg');
      assert.equal(hdriRes.manifest.type, 'hdri');
      assert.equal(hdriRes.manifest.license, 'CC0');
      assert.ok(hdriRes.manifest.files.hdri?.endsWith('.hdr'));
      await fs.access(path.join(hdriRes.outputDir, hdriRes.manifest.files.hdri!));

      // 4) TOO_LARGE enforcement before zip download
      const tooLargeRes = await fetchExternalAsset({
        source: 'ambientcg',
        query: 'wood floor',
        type: 'texture',
        maxDownloadMb: 0.0001,
        outDir: path.join(tmpDir, 'large-out'),
        cacheDir: path.join(tmpDir, 'cache'),
        env: cleanFetcherEnv({ AMBIENTCG_API_BASE: srv.url }),
      });
      assert.equal(tooLargeRes.status, 'TOO_LARGE');
      assert.equal(tooLargeRes.source, 'ambientcg');
    } finally {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('sketchfab fast-fails without SKETCHFAB_API_TOKEN, handles 401, TOO_LARGE, and extracts .zip (no CDN Auth header) -> ingest', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-sf-'));
    const gltfZip = createSyntheticGltfZip();
    let httpCalls = 0;
    let force401 = false;
    let cdnAuthHeader: string | undefined = 'unset';
    let downloadEndpointAuth: string | undefined;

    const srv = await startMockServer((req, res) => {
      httpCalls++;
      if (force401) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Invalid token' }));
        return;
      }
      if (req.url?.startsWith('/search')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            results: [
              {
                uid: 'sf-model-1',
                name: 'Copper Compass',
                license: { slug: 'cc-by', label: 'CC Attribution' },
                categories: [{ name: 'Objects' }],
                tags: [{ name: 'compass' }],
              },
              {
                uid: 'sf-model-2',
                name: 'Pocket Compass',
                license: { slug: 'cc0', label: 'CC0' },
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/models/sf-model-1/download') {
        downloadEndpointAuth = req.headers.authorization;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            gltf: { url: `${srv.url}/cdn/sf-model-1.zip`, size: gltfZip.length },
          }),
        );
        return;
      }
      if (req.url === '/cdn/sf-model-1.zip') {
        cdnAuthHeader = req.headers.authorization;
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(gltfZip);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      // 1) Missing SKETCHFAB_API_TOKEN fast-fails BEFORE HTTP
      await assert.rejects(
        fetchExternalAsset({
          source: 'sketchfab',
          query: 'compass',
          type: 'model',
          outDir: path.join(tmpDir, 'no-token'),
          env: cleanFetcherEnv({ SKETCHFAB_API_BASE: srv.url }),
        }),
        /SKETCHFAB_API_TOKEN/,
      );
      assert.equal(httpCalls, 0, 'Sketchfab fetch must fast-fail before making HTTP calls');

      // 2) TOO_LARGE before zip download
      const tooLargeRes = await fetchExternalAsset({
        source: 'sketchfab',
        query: 'compass',
        type: 'model',
        maxDownloadMb: 0.0001,
        outDir: path.join(tmpDir, 'too-large'),
        env: cleanFetcherEnv({
          SKETCHFAB_API_BASE: srv.url,
          SKETCHFAB_API_TOKEN: 'sf-test-token',
        }),
      });
      assert.equal(tooLargeRes.status, 'TOO_LARGE');
      assert.equal(tooLargeRes.source, 'sketchfab');

      // 3) Valid download extracts .zip (scene.gltf + scene.bin), omits CDN Authorization, ingests -> .glb + manifest
      const outDir = path.join(tmpDir, 'out');
      const { stdout } = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'fetch', 'compass', '--source', 'sketchfab', '--type', 'model', '--out', outDir, '--json'],
        {
          env: cleanFetcherEnv({
            SKETCHFAB_API_BASE: srv.url,
            SKETCHFAB_API_TOKEN: 'sf-test-token',
          }),
        },
      );
      const okRes = JSON.parse(stdout) as FetchSuccessResult;
      assert.equal(okRes.status, 'OK');
      assert.equal(okRes.source, 'sketchfab');
      assert.equal(okRes.manifest.source, 'sketchfab');
      assert.equal(okRes.manifest.license, 'custom');
      assert.equal(okRes.manifest.bounds?.min[1], 0);
      assert.equal(okRes.manifest.metrics.triangles, 1);
      assert.equal(downloadEndpointAuth, 'Token sf-test-token');
      assert.equal(cdnAuthHeader, undefined, 'CDN download must not carry Authorization header');
      await fs.access(path.join(outDir, okRes.manifest.files.glb!));

      // 4) 401 names SKETCHFAB_API_TOKEN
      force401 = true;
      await assert.rejects(
        fetchExternalAsset({
          source: 'sketchfab',
          query: 'compass',
          type: 'model',
          outDir: path.join(tmpDir, 'auth-fail'),
          env: cleanFetcherEnv({
            SKETCHFAB_API_BASE: srv.url,
            SKETCHFAB_API_TOKEN: 'bad-token',
          }),
        }),
        /SKETCHFAB_API_TOKEN/,
      );
    } finally {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('smithsonian prefers non-Draco .glb, handles TOO_LARGE & missing FILE_SIZE, handles 429, and ingests CC0 .glb', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-si-'));
    const glbBuf = await createSyntheticGlbBuffer('fossil');
    let mode: 'normal' | 'missing_size' | 'rate_limit' = 'normal';
    let requestedFile = '';

    const srv = await startMockServer((req, res) => {
      if (mode === 'rate_limit') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'OVER_RATE_LIMIT' } }));
        return;
      }
      if (req.url?.startsWith('/search')) {
        const resList =
          mode === 'missing_size'
            ? [
                {
                  url: `${srv.url}/files/fossil-nosize.glb`,
                  attributes: { MODEL_FILE_TYPE: 'glb', DRACO_COMPRESSED: false },
                },
              ]
            : [
                {
                  url: `${srv.url}/files/fossil.obj`,
                  attributes: { MODEL_FILE_TYPE: 'obj', FILE_SIZE: 100 },
                },
                {
                  url: `${srv.url}/files/fossil-draco.glb`,
                  attributes: { MODEL_FILE_TYPE: 'glb', DRACO_COMPRESSED: true, FILE_SIZE: 100 },
                },
                {
                  url: `${srv.url}/files/fossil-std.glb`,
                  attributes: { MODEL_FILE_TYPE: 'glb', DRACO_COMPRESSED: false, FILE_SIZE: glbBuf.length },
                },
              ];

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            response: {
              rows: [
                {
                  id: 'si-fossil-1',
                  title: 'Triceratops Skull',
                  content: {
                    descriptiveNonRepeating: {
                      metadata_usage: { access: 'CC0' },
                      online_media: {
                        media: [
                          {
                            type: '3d_voyager',
                            usage: { access: 'CC0' },
                            resources: resList,
                          },
                        ],
                      },
                    },
                    indexedStructured: {
                      object_type: ['Fossils'],
                      topic: ['Paleontology', 'Dinosaurs'],
                    },
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      if (req.url === '/files/fossil-std.glb' || req.url === '/files/fossil-nosize.glb') {
        requestedFile = req.url;
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
        res.end(glbBuf);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      // 1) Normal fetch picks non-Draco GLB over Draco GLB and OBJ, pipes through ingestAsset
      const outDir = path.join(tmpDir, 'out');
      const okRes = await fetchExternalAsset({
        source: 'smithsonian',
        query: 'triceratops',
        type: 'model',
        outDir,
        env: cleanFetcherEnv({ SMITHSONIAN_API_BASE: srv.url }),
      });
      assert.equal(okRes.status, 'OK');
      assert.equal(requestedFile, '/files/fossil-std.glb');
      assert.equal(okRes.manifest.source, 'smithsonian');
      assert.equal(okRes.manifest.license, 'CC0');
      assert.equal(okRes.manifest.bounds?.min[1], 0);
      assert.equal(okRes.manifest.metrics.triangles, 12);
      const diskManifest = JSON.parse(await fs.readFile(okRes.manifestPath, 'utf8')) as AssetManifest;
      assert.equal(diskManifest.source, 'smithsonian');
      assert.equal(diskManifest.license, 'CC0');

      // 2) TOO_LARGE via declared FILE_SIZE
      const tooLargeRes = (await fetchExternalAsset({
        source: 'smithsonian',
        query: 'triceratops',
        type: 'model',
        maxDownloadMb: 0.0001,
        outDir: path.join(tmpDir, 'too-large-1'),
        env: cleanFetcherEnv({ SMITHSONIAN_API_BASE: srv.url }),
      })) as FetchTooLargeResult;
      assert.equal(tooLargeRes.status, 'TOO_LARGE');
      assert.equal(tooLargeRes.source, 'smithsonian');

      // 3) Missing FILE_SIZE still succeeds when within cap, and enforces TOO_LARGE on downloaded bytes when exceeded
      mode = 'missing_size';
      const noSizeOk = await fetchExternalAsset({
        source: 'smithsonian',
        query: 'triceratops',
        type: 'model',
        outDir: path.join(tmpDir, 'nosize-ok'),
        env: cleanFetcherEnv({ SMITHSONIAN_API_BASE: srv.url }),
      });
      assert.equal(noSizeOk.status, 'OK');
      assert.equal(requestedFile, '/files/fossil-nosize.glb');

      const noSizeLarge = await fetchExternalAsset({
        source: 'smithsonian',
        query: 'triceratops',
        type: 'model',
        maxDownloadMb: 0.0001,
        outDir: path.join(tmpDir, 'nosize-large'),
        env: cleanFetcherEnv({ SMITHSONIAN_API_BASE: srv.url }),
      });
      assert.equal(noSizeLarge.status, 'TOO_LARGE');

      // 4) 429 rate limit names SMITHSONIAN_API_KEY
      mode = 'rate_limit';
      await assert.rejects(
        fetchExternalAsset({
          source: 'smithsonian',
          query: 'triceratops',
          type: 'model',
          outDir: path.join(tmpDir, 'rate-limit'),
          env: cleanFetcherEnv({ SMITHSONIAN_API_BASE: srv.url }),
        }),
        /SMITHSONIAN_API_KEY/,
      );
    } finally {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('eztree searches 15 presets and generates normalized PBR GLB + manifest headlessly with --seed & --height', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-eztree-test-'));
    try {
      const searchRes = await searchAssets({
        source: 'eztree',
        query: 'coastal oak',
        type: 'model',
        limit: 5,
      });
      assert.equal(searchRes.status, 'OK');
      assert.equal(searchRes.source, 'eztree');
      assert.ok(searchRes.candidates.length >= 3);
      assert.equal(searchRes.candidates[0].id, 'oak-medium');
      assert.equal(searchRes.candidates[0].license, 'MIT');

      // Rejects non-model asset types cleanly
      await assert.rejects(
        searchAssets({ source: 'eztree', query: 'oak', type: 'texture' }),
        /does not support --type texture/i,
      );

      // Generates & ingests a real Meshopt-compressed PBR GLB grounded at y=0 at exact height
      const fetchRes = await fetchExternalAsset({
        source: 'eztree',
        query: 'Oak Small',
        type: 'model',
        height: 6.2,
        seed: 777,
        name: 'coastal_oak_test',
        outDir: path.join(tmpDir, 'assets'),
      });
      assert.equal(fetchRes.status, 'OK');
      assert.equal(fetchRes.source, 'eztree');
      assert.equal(fetchRes.manifest.id, 'coastal_oak_test');
      assert.equal(fetchRes.manifest.source, 'eztree');
      assert.equal(fetchRes.manifest.license, 'MIT');
      assert.ok(fetchRes.manifest.files.glb, 'expected glb in manifest');
      assert.ok((fetchRes.manifest.metrics.triangles ?? 0) > 500, 'expected non-trivial tree geometry');
      assert.ok(fetchRes.manifest.bounds, 'expected normalized bounds');
      assert.ok(Math.abs(fetchRes.manifest.bounds.min[1]) < 0.05, 'expected tree grounded at y=0');
      assert.ok(
        Math.abs(fetchRes.manifest.bounds.size[1] - 6.2) < 0.15,
        `expected tree height ~6.2m, got ${fetchRes.manifest.bounds.size[1]}`,
      );

      const glbPath = path.join(path.dirname(fetchRes.manifestPath), fetchRes.manifest.files.glb!);
      const stat = await fs.stat(glbPath);
      assert.ok(stat.size > 20_000, 'expected real textured GLB payload');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
