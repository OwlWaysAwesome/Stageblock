import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Document, getBounds } from '@gltf-transform/core';
import { KHRMaterialsTransmission } from '@gltf-transform/extensions';
import sharp from 'sharp';
import {
  countDocumentTriangles,
  createConfiguredIO,
  ingestAsset,
} from '../ingest.js';
import type { AssetManifest, IngestResult } from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

/**
 * Generates a synthetic high-poly indexed UV sphere (~20,480 triangles)
 * displaced off-origin with a large uncompressed 2048x2048 PNG texture
 * and extreme PBR materials (pure white, pure black, and transmissive glass).
 */
async function createSyntheticHighPolyGlb(outPath: string): Promise<{
  triangles: number;
}> {
  const doc = new Document();
  const buffer = doc.createBuffer('main');

  const segU = 128;
  const segV = 80; // 128 * 80 * 2 = 20,480 triangles
  const radius = 2.0; // raw height = 4.0m
  const offsetX = 5.5;
  const offsetY = 3.2; // raw min.y = 1.2m
  const offsetZ = -4.0;

  const vertCount = (segU + 1) * (segV + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  let vi = 0;
  for (let v = 0; v <= segV; v++) {
    const phi = (v / segV) * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    for (let u = 0; u <= segU; u++) {
      const theta = (u / segU) * Math.PI * 2;
      const nx = sinPhi * Math.cos(theta);
      const ny = cosPhi;
      const nz = sinPhi * Math.sin(theta);

      positions[vi * 3] = nx * radius + offsetX;
      positions[vi * 3 + 1] = ny * radius + offsetY;
      positions[vi * 3 + 2] = nz * radius + offsetZ;

      normals[vi * 3] = nx;
      normals[vi * 3 + 1] = ny;
      normals[vi * 3 + 2] = nz;

      uvs[vi * 2] = u / segU;
      uvs[vi * 2 + 1] = v / segV;
      vi++;
    }
  }

  const indices = new Uint32Array(segU * segV * 6);
  let ii = 0;
  for (let v = 0; v < segV; v++) {
    for (let u = 0; u < segU; u++) {
      const a = v * (segU + 1) + u;
      const b = a + segU + 1;
      indices[ii++] = a;
      indices[ii++] = b;
      indices[ii++] = a + 1;
      indices[ii++] = b;
      indices[ii++] = b + 1;
      indices[ii++] = a + 1;
    }
  }

  // Create a 2048x2048 noisy PNG texture so compression is exercised meaningfully
  const texSize = 2048;
  const rawPixels = Buffer.allocUnsafe(texSize * texSize * 3);
  for (let y = 0; y < texSize; y++) {
    for (let x = 0; x < texSize; x++) {
      const idx = (y * texSize + x) * 3;
      rawPixels[idx] = (x * 7 + y * 3) & 255;
      rawPixels[idx + 1] = (x * 5 + y * 11) & 255;
      rawPixels[idx + 2] = ((x ^ y) * 13) & 255;
    }
  }
  const pngBuf = await sharp(rawPixels, {
    raw: { width: texSize, height: texSize, channels: 3 },
  })
    .png({ compressionLevel: 0 })
    .toBuffer();

  const texture = doc
    .createTexture('albedo_2k')
    .setMimeType('image/png')
    .setImage(new Uint8Array(pngBuf));

  // Opaque material with extreme blown-out albedo & near-zero roughness
  const blownMat = doc
    .createMaterial('blown_white')
    .setBaseColorFactor([1.0, 1.0, 1.0, 1.0])
    .setRoughnessFactor(0.01)
    .setMetallicFactor(0.0)
    .setBaseColorTexture(texture);

  // Opaque material with pure black albedo
  const darkMat = doc
    .createMaterial('crushed_black')
    .setBaseColorFactor([0.0, 0.0, 0.0, 1.0])
    .setRoughnessFactor(0.02);

  // Transmissive glass material that must preserve low roughness
  const transExt = doc.createExtension(KHRMaterialsTransmission);
  const glassMat = doc
    .createMaterial('window_glass')
    .setBaseColorFactor([0.95, 0.98, 1.0, 1.0])
    .setRoughnessFactor(0.02)
    .setExtension('KHR_materials_transmission', transExt.createTransmission().setTransmissionFactor(0.95));

  const posAcc = doc.createAccessor('POS').setType('VEC3').setArray(positions).setBuffer(buffer);
  const normAcc = doc.createAccessor('NORM').setType('VEC3').setArray(normals).setBuffer(buffer);
  const uvAcc = doc.createAccessor('UV').setType('VEC2').setArray(uvs).setBuffer(buffer);
  const idxAcc = doc.createAccessor('IDX').setType('SCALAR').setArray(indices).setBuffer(buffer);

  const spherePrim = doc
    .createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('NORMAL', normAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(idxAcc)
    .setMaterial(blownMat);

  // Tiny helper triangle inside the sphere bounds to keep darkMat & glassMat alive after prune()
  const triPos1 = doc
    .createAccessor('TPOS1')
    .setType('VEC3')
    .setArray(
      new Float32Array([
        offsetX - 0.1, offsetY, offsetZ,
        offsetX + 0.1, offsetY, offsetZ,
        offsetX, offsetY + 0.1, offsetZ,
      ]),
    )
    .setBuffer(buffer);
  const darkPrim = doc.createPrimitive().setAttribute('POSITION', triPos1).setMaterial(darkMat);

  const triPos2 = doc
    .createAccessor('TPOS2')
    .setType('VEC3')
    .setArray(
      new Float32Array([
        offsetX - 0.1, offsetY, offsetZ + 0.1,
        offsetX + 0.1, offsetY, offsetZ + 0.1,
        offsetX, offsetY + 0.1, offsetZ + 0.1,
      ]),
    )
    .setBuffer(buffer);
  const glassPrim = doc.createPrimitive().setAttribute('POSITION', triPos2).setMaterial(glassMat);

  const mesh = doc
    .createMesh('synthetic_sphere')
    .addPrimitive(spherePrim)
    .addPrimitive(darkPrim)
    .addPrimitive(glassPrim);

  const node = doc.createNode('sphere_node').setMesh(mesh);
  const scene = doc.createScene('main').addChild(node);
  doc.getRoot().setDefaultScene(scene);

  const io = await createConfiguredIO();
  await io.write(outPath, doc);

  return { triangles: segU * segV * 2 + 2 };
}

describe('stageblock ingest', () => {
  it('normalizes height & min.y=0, decimates with Meshopt, compresses WebP textures, clamps PBR, and emits valid manifest', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-ingest-'));
    try {
      const inputGlb = path.join(tmpDir, 'raw_sphere.glb');
      const outDir = path.join(tmpDir, 'out');
      const created = await createSyntheticHighPolyGlb(inputGlb);
      assert.equal(created.triangles, 20482);

      // Invoke via CLI binary with --json to verify end-to-end stdout contract
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'ingest',
        inputGlb,
        '--out',
        outDir,
        '--name',
        'test_orb',
        '--height',
        '2.5',
        '--max-tris',
        '4000',
        '--max-tex',
        '512',
        '--mood',
        'gallery-matte',
        '--json',
      ]);

      const result = JSON.parse(stdout) as IngestResult;
      assert.equal(result.status, 'OK');
      assert.equal(result.manifest.id, 'test_orb');
      assert.equal(result.manifest.source, 'local');
      assert.equal(result.manifest.type, 'model');
      assert.equal(result.manifest.license, 'custom');
      assert.equal(result.manifest.files.glb, 'test_orb.glb');

      // Check manifest on disk matches stdout
      const diskManifest = JSON.parse(
        await fs.readFile(result.manifestPath, 'utf8'),
      ) as AssetManifest;
      assert.deepEqual(diskManifest, result.manifest);

      // Check significant size & triangle reduction
      assert.ok(
        result.after.totalBytes < result.before.totalBytes * 0.25,
        `Expected strong size reduction: ${result.before.totalBytes} -> ${result.after.totalBytes}`,
      );
      assert.ok(
        result.after.triangles <= 4500 && result.after.triangles < result.before.triangles * 0.3,
        `Expected decimation from ${result.before.triangles} toward <=4000, got ${result.after.triangles}`,
      );

      // Reload compressed .glb to verify geometry, extensions, textures, bounds, and PBR clamping
      const io = await createConfiguredIO();
      const loadedDoc = await io.read(result.outputPath);

      const extNames = loadedDoc.getRoot().listExtensionsUsed().map((e) => e.extensionName);
      assert.ok(
        extNames.includes('EXT_meshopt_compression'),
        `Expected EXT_meshopt_compression, got ${extNames.join(', ')}`,
      );
      assert.ok(
        extNames.includes('EXT_texture_webp'),
        `Expected EXT_texture_webp, got ${extNames.join(', ')}`,
      );

      const textures = loadedDoc.getRoot().listTextures();
      assert.equal(textures.length, 1);
      assert.equal(textures[0].getMimeType(), 'image/webp');
      const imgBytes = textures[0].getImage();
      assert.ok(imgBytes, 'Expected embedded WebP image buffer');
      const imgMeta = await sharp(Buffer.from(imgBytes)).metadata();
      assert.equal(imgMeta.format, 'webp');
      assert.ok((imgMeta.width ?? 9999) <= 512 && (imgMeta.height ?? 9999) <= 512);

      // Verify exact post-ingest bounds
      const scene = loadedDoc.getRoot().getDefaultScene()!;
      const bbox = getBounds(scene);
      assert.ok(Math.abs(bbox.min[1]) < 1e-3, `Expected min.y === 0, got ${bbox.min[1]}`);
      const height = bbox.max[1] - bbox.min[1];
      assert.ok(Math.abs(height - 2.5) < 1e-2, `Expected height ~2.5m, got ${height}`);
      const cx = (bbox.min[0] + bbox.max[0]) * 0.5;
      const cz = (bbox.min[2] + bbox.max[2]) * 0.5;
      assert.ok(Math.abs(cx) < 1e-2 && Math.abs(cz) < 1e-2, `Expected XZ centered at 0, got (${cx}, ${cz})`);

      // Verify manifest bounds & anchors match
      assert.ok(result.manifest.bounds);
      assert.equal(result.manifest.bounds.min[1], 0);
      assert.ok(Math.abs(result.manifest.bounds.size[1] - 2.5) < 1e-2);
      assert.deepEqual(result.manifest.anchors?.bottomCenter, [0, 0, 0]);
      assert.ok(Math.abs((result.manifest.anchors?.topCenter[1] ?? 0) - 2.5) < 1e-2);

      // Verify PBR clamping
      const mats = new Map(loadedDoc.getRoot().listMaterials().map((m) => [m.getName(), m]));
      const white = mats.get('blown_white');
      assert.ok(white);
      const [wr, wg, wb] = white.getBaseColorFactor();
      const whiteLum = 0.2126 * wr + 0.7152 * wg + 0.722 * wb; // check clamped <= 0.92
      assert.ok(0.2126 * wr + 0.7152 * wg + 0.0722 * wb <= 0.9201, `White lum too high: ${whiteLum}`);
      assert.ok(white.getRoughnessFactor() >= 0.249, `Expected gallery-matte roughness >= 0.25, got ${white.getRoughnessFactor()}`);

      const black = mats.get('crushed_black');
      assert.ok(black);
      const [br, bg, bb] = black.getBaseColorFactor();
      assert.ok(0.2126 * br + 0.7152 * bg + 0.0722 * bb >= 0.0399, 'Black lum should be lifted >= 0.04');
      assert.ok(black.getRoughnessFactor() >= 0.249);

      const glass = mats.get('window_glass');
      assert.ok(glass);
      assert.ok(glass.getRoughnessFactor() <= 0.03, `Expected transmissive glass roughness preserved, got ${glass.getRoughnessFactor()}`);

      assert.equal(countDocumentTriangles(loadedDoc), result.after.triangles);

      // Also exercise programmatic ingestAsset directly without --height
      const directRes = await ingestAsset({
        inputPath: inputGlb,
        outDir: path.join(tmpDir, 'out2'),
        maxTris: 6000,
      });
      assert.equal(directRes.manifest.bounds?.min[1], 0);
      assert.ok(Math.abs((directRes.manifest.bounds?.size[1] ?? 0) - 4.0) < 0.05);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports --largest-mesh and --node extraction on a multi-mesh GLB and emits overshoot warnings', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-multimesh-'));
    try {
      const multiGlb = path.join(tmpDir, 'diorama.glb');
      const doc = new Document();
      const buffer = doc.createBuffer('buf');
      const mat = doc.createMaterial('stone').setBaseColorFactor([0.5, 0.5, 0.5, 1]).setRoughnessFactor(0.7);

      const addBoxMesh = (name: string, sx: number, sy: number, sz: number) => {
        const hx = sx / 2;
        const hy = sy / 2;
        const hz = sz / 2;
        const verts = new Float32Array([
          // Front
          -hx, -hy, hz,  hx, -hy, hz,  hx, hy, hz,  -hx, hy, hz,
          // Back
          -hx, -hy, -hz, -hx, hy, -hz, hx, hy, -hz,  hx, -hy, -hz,
          // Top
          -hx, hy, -hz,  -hx, hy, hz,  hx, hy, hz,   hx, hy, -hz,
          // Bottom
          -hx, -hy, -hz,  hx, -hy, -hz, hx, -hy, hz, -hx, -hy, hz,
          // Right
          hx, -hy, -hz,   hx, hy, -hz,  hx, hy, hz,   hx, -hy, hz,
          // Left
          -hx, -hy, -hz, -hx, -hy, hz, -hx, hy, hz,  -hx, hy, -hz,
        ]);
        const idx = new Uint16Array([
          0, 1, 2, 0, 2, 3,
          4, 5, 6, 4, 6, 7,
          8, 9, 10, 8, 10, 11,
          12, 13, 14, 12, 14, 15,
          16, 17, 18, 16, 18, 19,
          20, 21, 22, 20, 22, 23,
        ]);
        const posAcc = doc.createAccessor(`${name}_pos`).setType('VEC3').setArray(verts).setBuffer(buffer);
        const idxAcc = doc.createAccessor(`${name}_idx`).setType('SCALAR').setArray(idx).setBuffer(buffer);
        const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setIndices(idxAcc).setMaterial(mat);
        return doc.createMesh(name).addPrimitive(prim);
      };

      const heroMesh = addBoxMesh('hero_monolith_mesh', 2.0, 4.0, 2.0); // volume 16, 12 tris
      const heroNode = doc.createNode('hero_monolith').setMesh(heroMesh).setTranslation([0, 2, 0]);

      // Far-away loose debris planks that bloat full-scene width to ~18m
      const debrisParent = doc.createNode('debris_group').setTranslation([10, 0, 0]);
      const plankMesh = addBoxMesh('debris_plank_mesh', 0.8, 0.2, 0.4); // volume 0.064, 12 tris
      const plank1 = doc.createNode('debris_plank_1').setMesh(plankMesh).setTranslation([4, 0.1, 0]);
      const plank2 = doc.createNode('debris_plank_2').setMesh(plankMesh).setTranslation([-14, 0.1, 0]);
      debrisParent.addChild(plank1).addChild(plank2);

      // Add extra tiny disconnected debris boxes so total multi-mesh triangles (12*8 = 96) cannot simplify below --max-tris 20
      const extraNodes = [];
      for (let i = 0; i < 5; i++) {
        const pebble = doc
          .createNode(`pebble_${i}`)
          .setMesh(addBoxMesh(`pebble_mesh_${i}`, 0.25, 0.25, 0.25))
          .setTranslation([i * 1.5, 0.125, 3]);
        extraNodes.push(pebble);
      }

      const scene = doc.createScene('diorama').addChild(heroNode).addChild(debrisParent);
      for (const n of extraNodes) scene.addChild(n);
      doc.getRoot().setDefaultScene(scene);

      const io = await createConfiguredIO();
      await io.write(multiGlb, doc);

      // 1) --largest-mesh isolates hero_monolith (2 x 4 x 2m) and strips all debris
      const largestOut = path.join(tmpDir, 'largest-out');
      const { stdout: largestStdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'ingest',
        multiGlb,
        '--out',
        largestOut,
        '--name',
        'hero_only',
        '--largest-mesh',
        '--json',
      ]);
      const largestRes = JSON.parse(largestStdout) as IngestResult;
      assert.equal(largestRes.status, 'OK');
      assert.equal(largestRes.before.triangles, 96);
      assert.equal(largestRes.after.triangles, 12);
      assert.ok(Math.abs((largestRes.manifest.bounds?.size[0] ?? 0) - 2.0) < 0.05);
      assert.ok(Math.abs((largestRes.manifest.bounds?.size[1] ?? 0) - 4.0) < 0.05);
      assert.ok(Math.abs((largestRes.manifest.bounds?.size[2] ?? 0) - 2.0) < 0.05);

      // 2) --node debris_plank_1 extracts only the named plank (0.8 x 0.2 x 0.4m)
      const nodeOut = path.join(tmpDir, 'node-out');
      const { stdout: nodeStdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'ingest',
        multiGlb,
        '--out',
        nodeOut,
        '--name',
        'plank_only',
        '--node',
        'debris_plank_1',
        '--json',
      ]);
      const nodeRes = JSON.parse(nodeStdout) as IngestResult;
      assert.equal(nodeRes.status, 'OK');
      assert.equal(nodeRes.after.triangles, 12);
      assert.ok(Math.abs((nodeRes.manifest.bounds?.size[0] ?? 0) - 0.8) < 0.05);
      assert.ok(Math.abs((nodeRes.manifest.bounds?.size[1] ?? 0) - 0.2) < 0.05);
      assert.ok(Math.abs((nodeRes.manifest.bounds?.size[2] ?? 0) - 0.4) < 0.05);

      // 3) Multi-mesh --max-tris overshoot attaches warnings on both IngestResult & AssetManifest
      const overshootOut = path.join(tmpDir, 'overshoot-out');
      const overshootRes = await ingestAsset({
        inputPath: multiGlb,
        outDir: overshootOut,
        name: 'overshoot_diorama',
        maxTris: 20,
      });
      assert.ok(overshootRes.after.triangles > 20 * 1.25);
      assert.ok(Array.isArray(overshootRes.warnings) && overshootRes.warnings.length >= 1);
      assert.deepEqual(overshootRes.manifest.warnings, overshootRes.warnings);
      assert.ok(overshootRes.warnings[0].includes('--largest-mesh'));
      assert.ok(overshootRes.warnings[0].includes('20'));

      const diskManifest = JSON.parse(
        await fs.readFile(overshootRes.manifestPath, 'utf8'),
      ) as AssetManifest;
      assert.deepEqual(diskManifest.warnings, overshootRes.warnings);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves source/license/resolution on re-ingest and omits --largest-mesh hint when already passed', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-reingest-'));
    try {
      const assetDir = path.join(tmpDir, 'assets');
      await fs.mkdir(assetDir, { recursive: true });
      const glbPath = path.join(assetDir, 'boulder_sample.glb');
      const manifestPath = path.join(assetDir, 'boulder_sample.manifest.json');

      const doc = new Document();
      const buf = doc.createBuffer('buf');
      const mat = doc.createMaterial('rock').setBaseColorFactor([0.4, 0.4, 0.4, 1]).setRoughnessFactor(0.8);
      const makeBox = (name: string, s: number) => {
        const h = s / 2;
        const verts = new Float32Array([
          -h, -h, h,  h, -h, h,  h, h, h,  -h, h, h,
          -h, -h, -h, -h, h, -h, h, h, -h,  h, -h, -h,
          -h, h, -h,  -h, h, h,  h, h, h,   h, h, -h,
          -h, -h, -h,  h, -h, -h, h, -h, h, -h, -h, h,
          h, -h, -h,   h, h, -h,  h, h, h,   h, -h, h,
          -h, -h, -h, -h, -h, h, -h, h, h,  -h, h, -h,
        ]);
        const idx = new Uint16Array([
          0, 1, 2, 0, 2, 3,
          4, 5, 6, 4, 6, 7,
          8, 9, 10, 8, 10, 11,
          12, 13, 14, 12, 14, 15,
          16, 17, 18, 16, 18, 19,
          20, 21, 22, 20, 22, 23,
        ]);
        const pos = doc.createAccessor(`${name}_p`).setType('VEC3').setArray(verts).setBuffer(buf);
        const id = doc.createAccessor(`${name}_i`).setType('SCALAR').setArray(idx).setBuffer(buf);
        return doc.createMesh(name).addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos).setIndices(id).setMaterial(mat));
      };

      const hero = doc.createNode('hero').setMesh(makeBox('hero_box', 2.0)).setTranslation([0, 1, 0]);
      const extra = doc.createNode('extra').setMesh(makeBox('extra_box', 0.4)).setTranslation([3, 0.2, 0]);
      const scene = doc.createScene('scene').addChild(hero).addChild(extra);
      doc.getRoot().setDefaultScene(scene);

      const io = await createConfiguredIO();
      await io.write(glbPath, doc);

      // Write an existing Poly Haven CC0 manifest alongside the GLB
      await fs.writeFile(
        manifestPath,
        JSON.stringify(
          {
            id: 'boulder_sample',
            source: 'polyhaven',
            type: 'model',
            license: 'CC0',
            files: { glb: 'boulder_sample.glb' },
            metrics: { totalBytes: 100, resolution: '1k' },
          },
          null,
          2,
        ),
        'utf8',
      );

      // 1) Re-ingest in-place via CLI without source/license overrides -> preserves polyhaven / CC0 / 1k
      const { stdout: inPlaceOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'ingest',
        glbPath,
        '--out',
        assetDir,
        '--max-tex',
        '512',
        '--json',
      ]);
      const inPlaceRes = JSON.parse(inPlaceOut) as IngestResult;
      assert.equal(inPlaceRes.manifest.source, 'polyhaven');
      assert.equal(inPlaceRes.manifest.license, 'CC0');
      assert.equal(inPlaceRes.manifest.metrics.resolution, '1k');

      // 2) Re-ingest with --name into another dir -> preserves sibling manifest source/license/resolution
      const renamedOutDir = path.join(tmpDir, 'renamed');
      const renamedRes = await ingestAsset({
        inputPath: glbPath,
        outDir: renamedOutDir,
        name: 'boulder_renamed',
        maxTris: 4,
        largestMesh: true,
      });
      assert.equal(renamedRes.manifest.source, 'polyhaven');
      assert.equal(renamedRes.manifest.license, 'CC0');
      assert.equal(renamedRes.manifest.metrics.resolution, '1k');

      // 3) --largest-mesh overshoot warning must NOT suggest "--largest-mesh" again, and must suggest --unlock-border
      assert.ok(renamedRes.after.triangles > 4 * 1.25);
      assert.ok(Array.isArray(renamedRes.warnings) && renamedRes.warnings.length === 1);
      assert.ok(!renamedRes.warnings[0].includes('--largest-mesh'));
      assert.ok(renamedRes.warnings[0].includes('lockBorder'));
      assert.ok(renamedRes.warnings[0].includes('--unlock-border'));

      // 3b) --unlock-border boolean CLI flag parses cleanly and relaxes border locking on an open-border grid mesh
      const gridGlb = path.join(tmpDir, 'open_grid.glb');
      const gridDoc = new Document();
      const gridBuf = gridDoc.createBuffer('gbuf');
      const gridMat = gridDoc.createMaterial('ground').setRoughnessFactor(0.8);
      const segs = 32; // 32 * 32 * 2 = 2048 tris with 128 boundary edges
      const gVerts = new Float32Array((segs + 1) * (segs + 1) * 3);
      for (let z = 0; z <= segs; z++) {
        for (let x = 0; x <= segs; x++) {
          const i = (z * (segs + 1) + x) * 3;
          gVerts[i] = (x / segs - 0.5) * 4;
          gVerts[i + 1] = Math.sin(x * 0.4) * Math.cos(z * 0.4) * 0.25;
          gVerts[i + 2] = (z / segs - 0.5) * 4;
        }
      }
      const gIdx = new Uint16Array(segs * segs * 6);
      let gi = 0;
      for (let z = 0; z < segs; z++) {
        for (let x = 0; x < segs; x++) {
          const a = z * (segs + 1) + x;
          const b = a + segs + 1;
          gIdx[gi++] = a;
          gIdx[gi++] = b;
          gIdx[gi++] = a + 1;
          gIdx[gi++] = b;
          gIdx[gi++] = b + 1;
          gIdx[gi++] = a + 1;
        }
      }
      const gPos = gridDoc.createAccessor('gp').setType('VEC3').setArray(gVerts).setBuffer(gridBuf);
      const gInd = gridDoc.createAccessor('gi').setType('SCALAR').setArray(gIdx).setBuffer(gridBuf);
      const gMesh = gridDoc.createMesh('grid').addPrimitive(gridDoc.createPrimitive().setAttribute('POSITION', gPos).setIndices(gInd).setMaterial(gridMat));
      gridDoc.getRoot().setDefaultScene(gridDoc.createScene('s').addChild(gridDoc.createNode('gn').setMesh(gMesh)));
      await io.write(gridGlb, gridDoc);

      const lockedRes = await ingestAsset({
        inputPath: gridGlb,
        outDir: path.join(tmpDir, 'grid-locked'),
        name: 'grid_locked',
        maxTris: 60,
      });
      const { stdout: unlockedOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'ingest',
        gridGlb,
        '--out',
        path.join(tmpDir, 'grid-unlocked'),
        '--name',
        'grid_unlocked',
        '--max-tris',
        '60',
        '--unlock-border',
        '--json',
      ]);
      const unlockedRes = JSON.parse(unlockedOut) as IngestResult;
      assert.equal(unlockedRes.status, 'OK');
      assert.ok(
        unlockedRes.after.triangles < lockedRes.after.triangles,
        `Expected --unlock-border (${unlockedRes.after.triangles}) < lockBorder (${lockedRes.after.triangles})`,
      );

      // 4) Explicit source/license overrides still win over preserved manifest
      const overrideRes = await ingestAsset({
        inputPath: glbPath,
        outDir: path.join(tmpDir, 'override'),
        source: 'local',
        license: 'custom',
      });
      assert.equal(overrideRes.manifest.source, 'local');
      assert.equal(overrideRes.manifest.license, 'custom');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
