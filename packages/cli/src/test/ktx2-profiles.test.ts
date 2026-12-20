import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Document } from '@gltf-transform/core';
import { KHRTextureBasisu } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { createConfiguredIO } from '../ingest.js';
import { QUALITY_PROFILE_CONFIG, validateKtx2File } from '../ktx2.js';
import type {
  CompressKtx2Result,
  DoctorResult,
  IngestResult,
  PackCardResult,
  PackPbrResult,
  QualityProfile,
} from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

async function createPatternPng(
  outPath: string,
  width: number,
  height: number,
  channels: 3 | 4 = 3,
): Promise<void> {
  const raw = Buffer.allocUnsafe(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      const v = Math.round(
        128 +
          50 * Math.sin((x / width) * Math.PI * 4) * Math.cos((y / height) * Math.PI * 4),
      );
      raw[idx] = v;
      raw[idx + 1] = Math.min(255, Math.round(v * 0.92 + 12));
      raw[idx + 2] = Math.max(0, Math.round(v * 0.85));
      if (channels === 4) {
        const dx = x - width * 0.5;
        const dy = y - height * 0.5;
        raw[idx + 3] = dx * dx + dy * dy < (width * 0.36) ** 2 ? 255 : 0;
      }
    }
  }
  await sharp(raw, { raw: { width, height, channels } })
    .png({ compressionLevel: 1 })
    .toFile(outPath);
}

async function createTexturedGlb(outPath: string, texSize = 128): Promise<void> {
  const doc = new Document();
  const buffer = doc.createBuffer('main');

  const positions = new Float32Array([
    -1, 0, -1,
     1, 0, -1,
     1, 2, -1,
    -1, 2, -1,
  ]);
  const normals = new Float32Array([
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

  const rawPng = Buffer.allocUnsafe(texSize * texSize * 3);
  for (let i = 0; i < texSize * texSize; i++) {
    rawPng[i * 3] = (i * 13) & 255;
    rawPng[i * 3 + 1] = (i * 7) & 255;
    rawPng[i * 3 + 2] = (i * 29) & 255;
  }
  const pngBytes = await sharp(rawPng, {
    raw: { width: texSize, height: texSize, channels: 3 },
  })
    .png({ compressionLevel: 1 })
    .toBuffer();

  const albedoTex = doc
    .createTexture('base_tex')
    .setMimeType('image/png')
    .setImage(new Uint8Array(pngBytes));
  const normalTex = doc
    .createTexture('norm_tex')
    .setMimeType('image/png')
    .setImage(new Uint8Array(pngBytes));

  const mat = doc
    .createMaterial('stone_mat')
    .setBaseColorFactor([0.8, 0.78, 0.75, 1])
    .setRoughnessFactor(0.6)
    .setMetallicFactor(0.1)
    .setBaseColorTexture(albedoTex)
    .setNormalTexture(normalTex);

  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer))
    .setMaterial(mat);

  const mesh = doc.createMesh('panel').addPrimitive(prim);
  const node = doc.createNode('panel_node').setMesh(mesh);
  doc.createScene('Scene').addChild(node);

  const io = await createConfiguredIO();
  await io.write(outPath, doc);
}

function parsePureJson<T>(stdout: string, label: string): T {
  const trimmed = stdout.trim();
  assert.ok(
    trimmed.startsWith('{') && trimmed.endsWith('}'),
    `${label}: stdout must be pure JSON without Basis WASM log pollution, got:\n${stdout.slice(0, 300)}`,
  );
  return JSON.parse(trimmed) as T;
}

describe('Stageblock v0.9 KTX2 compression & quality profiles', () => {
  let tmpRoot = '';
  let albedoPath = '';
  let cardPngPath = '';
  let hugePngPath = '';
  let rawGlbPath = '';

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-ktx2-profiles-'));
    albedoPath = path.join(tmpRoot, 'stone_albedo.png');
    cardPngPath = path.join(tmpRoot, 'fern_card.png');
    hugePngPath = path.join(tmpRoot, 'huge_4000x3200.png');
    rawGlbPath = path.join(tmpRoot, 'panel.glb');

    await Promise.all([
      createPatternPng(albedoPath, 128, 128, 3),
      createPatternPng(cardPngPath, 128, 128, 4),
      sharp({
        create: {
          width: 4000,
          height: 3200, // 12,800,000 texels > 12,000,000 V25_MAX_SOURCE_TEXELS
          channels: 3,
          background: { r: 120, g: 165, b: 140 },
        },
      })
        .png({ compressionLevel: 1 })
        .toFile(hugePngPath),
      createTexturedGlb(rawGlbPath, 128),
    ]);
  });

  after(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('pack-pbr --format ktx2 enforces web/showcase/cinema profiles, emits valid KTX2 maps, and keeps --json clean', async () => {
    const profiles: Array<{
      profile: QualityProfile;
      expectedCodec: 'etc1s' | 'uastc';
      expectedSuper: 'basislz' | 'zstd';
    }> = [
      { profile: 'web', expectedCodec: 'etc1s', expectedSuper: 'basislz' },
      { profile: 'showcase', expectedCodec: 'uastc', expectedSuper: 'zstd' },
      { profile: 'cinema', expectedCodec: 'uastc', expectedSuper: 'zstd' },
    ];

    for (const spec of profiles) {
      const outDir = path.join(tmpRoot, `pbr_${spec.profile}`);
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'pack-pbr',
        '--albedo',
        albedoPath,
        '--auto-height',
        '--size',
        '128',
        '--format',
        'ktx2',
        '--profile',
        spec.profile,
        '--out',
        outDir,
        '--name',
        `stone_${spec.profile}`,
        '--json',
      ]);

      const res = parsePureJson<PackPbrResult>(stdout, `pack-pbr(${spec.profile})`);
      assert.equal(res.status, 'OK');
      assert.equal(res.profile, spec.profile);
      assert.equal(res.textureFormat, 'ktx2');
      assert.equal(res.manifest.profile, spec.profile);
      assert.equal(res.manifest.textureFormat, 'ktx2');
      assert.equal(res.manifest.ktx2?.codec, spec.expectedCodec);
      assert.equal(res.manifest.ktx2?.supercompression, spec.expectedSuper);
      assert.ok(res.manifest.files.diffuse?.endsWith('_diff.ktx2'));
      assert.ok(res.manifest.files.normal?.endsWith('_nor_gl.ktx2'));
      assert.ok(res.manifest.files.arm?.endsWith('_arm.ktx2'));
      assert.ok(
        res.manifest.metrics.totalBytes <= QUALITY_PROFILE_CONFIG[spec.profile].budgetBytes,
        `${spec.profile} payload exceeded budget`,
      );

      for (const rel of [res.manifest.files.diffuse!, res.manifest.files.normal!, res.manifest.files.arm!]) {
        const check = await validateKtx2File(path.join(res.outputDir, rel));
        assert.equal(check.valid, true, `${spec.profile} ${rel}: ${check.error ?? 'invalid'}`);
        assert.equal(check.width, 128);
        assert.equal(check.height, 128);
      }
    }
  });

  it('ingest --ktx2 --profile web embeds KHR_texture_basisu image/ktx2 textures and stays within budget', async () => {
    const outDir = path.join(tmpRoot, 'ingest_web_ktx2');
    const { stdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'ingest',
      rawGlbPath,
      '--out',
      outDir,
      '--name',
      'panel_ktx2',
      '--ktx2',
      '--profile',
      'web',
      '--json',
    ]);

    const res = parsePureJson<IngestResult>(stdout, 'ingest --ktx2');
    assert.equal(res.status, 'OK');
    assert.equal(res.profile, 'web');
    assert.equal(res.textureFormat, 'ktx2');
    assert.equal(res.manifest.textureFormat, 'ktx2');
    assert.equal(res.manifest.ktx2?.codec, 'etc1s');
    assert.ok(res.after.totalBytes <= QUALITY_PROFILE_CONFIG.web.budgetBytes);

    const io = await createConfiguredIO();
    const doc = await io.read(res.outputPath);
    const extNames = doc.getRoot().listExtensionsUsed().map((e) => e.extensionName);
    assert.ok(
      extNames.includes(KHRTextureBasisu.EXTENSION_NAME),
      `Expected KHR_texture_basisu extension, got: ${JSON.stringify(extNames)}`,
    );
    const textures = doc.getRoot().listTextures();
    assert.ok(textures.length >= 2);
    for (const tex of textures) {
      assert.equal(tex.getMimeType(), 'image/ktx2');
      assert.ok((tex.getImage()?.byteLength ?? 0) > 80);
    }
  });

  it('pack-card --format ktx2 emits a valid RGBA KTX2 foliage card and clean JSON stdout', async () => {
    const outDir = path.join(tmpRoot, 'card_ktx2');
    const { stdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'pack-card',
      cardPngPath,
      '--out',
      outDir,
      '--name',
      'fern_card',
      '--size',
      '128',
      '--format',
      'ktx2',
      '--profile',
      'web',
      '--json',
    ]);

    const res = parsePureJson<PackCardResult>(stdout, 'pack-card --format ktx2');
    assert.equal(res.status, 'OK');
    assert.equal(res.textureFormat, 'ktx2');
    assert.equal(res.manifest.textureFormat, 'ktx2');
    assert.ok(res.manifest.files.card?.endsWith('.ktx2'));
    const check = await validateKtx2File(res.outputPath);
    assert.equal(check.valid, true, check.error);
    assert.equal(check.width, 128);
    assert.equal(check.height, 128);
  });

  it('compress-ktx2 handles >12Mpix image downscale and GLB KTX2 re-compression with clean JSON', async () => {
    const imgOutDir = path.join(tmpRoot, 'compress_img');
    const { stdout: imgStdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'compress-ktx2',
      hugePngPath,
      '--out',
      imgOutDir,
      '--name',
      'huge_downscaled',
      '--profile',
      'cinema',
      '--json',
    ]);

    const imgRes = parsePureJson<CompressKtx2Result>(imgStdout, 'compress-ktx2 image');
    assert.equal(imgRes.status, 'OK');
    assert.equal(imgRes.mode, 'image');
    assert.ok((imgRes.width ?? 0) <= 2048 && (imgRes.height ?? 0) <= 2048);
    assert.ok((imgRes.width ?? 0) * (imgRes.height ?? 0) <= 12_000_000);
    const check = await validateKtx2File(imgRes.outputPath);
    assert.equal(check.valid, true, check.error);

    const glbOutDir = path.join(tmpRoot, 'compress_glb');
    const { stdout: glbStdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'compress-ktx2',
      rawGlbPath,
      '--out',
      glbOutDir,
      '--name',
      'panel_compressed',
      '--profile',
      'showcase',
      '--json',
    ]);
    const glbRes = parsePureJson<CompressKtx2Result>(glbStdout, 'compress-ktx2 glb');
    assert.equal(glbRes.status, 'OK');
    assert.equal(glbRes.mode, 'glb');
    assert.equal(glbRes.codec, 'uastc');
    assert.equal(glbRes.supercompression, 'zstd');
    assert.ok((glbRes.texturesEncoded ?? 0) >= 2);
    assert.ok(glbRes.manifestPath);
    await fs.access(glbRes.manifestPath);
  });

  it('doctor validates KTX2 files, checks public/basis/ transcoder, and enforces 4/20/60 MB profile budgets', async () => {
    const projectDir = path.join(tmpRoot, 'doctor_ktx2_proj');
    const assetsRootDir = path.join(projectDir, 'public', 'assets');
    await fs.mkdir(assetsRootDir, { recursive: true });
    await fs.writeFile(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ name: 'doctor-ktx2', dependencies: { three: '0.174.0' } }, null, 2),
      'utf8',
    );

    // 1) Pack a real KTX2 PBR set inside public/assets/stone
    const { stdout: packOut } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'pack-pbr',
      '--albedo',
      albedoPath,
      '--auto-height',
      '--seam-mode',
      'none',
      '--size',
      '64',
      '--format',
      'ktx2',
      '--profile',
      'web',
      '--out',
      assetsRootDir,
      '--name',
      'stone',
      '--json',
    ]);
    const packed = parsePureJson<PackPbrResult>(packOut, 'doctor fixture pack-pbr');
    const assetsDir = packed.outputDir;

    // 2) init copies public/basis/basis_transcoder.{js,wasm}; doctor should return OK
    await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
    await execFileAsync(process.execPath, [CLI_ENTRY, 'add', 'stage', '--dir', projectDir, '--json']);

    const { stdout: okOut } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'doctor',
      '--dir',
      projectDir,
      '--json',
    ]);
    const okRes = JSON.parse(okOut) as DoctorResult;
    assert.equal(okRes.status, 'OK', JSON.stringify(okRes.checks));
    assert.equal(okRes.checks.find((c) => c.id === 'ktx2-validation')?.status, 'pass');
    assert.equal(okRes.checks.find((c) => c.id === 'basis-transcoder')?.status, 'pass');

    // 3) Remove public/basis -> doctor warns (basis-transcoder: warn)
    await fs.rm(path.join(projectDir, 'public', 'basis'), { recursive: true, force: true });
    const { stdout: warnOut } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'doctor',
      '--dir',
      projectDir,
      '--json',
    ]);
    const warnRes = JSON.parse(warnOut) as DoctorResult;
    assert.equal(warnRes.status, 'WARN');
    assert.equal(warnRes.checks.find((c) => c.id === 'basis-transcoder')?.status, 'warn');

    // 4) Enforce 4 / 20 / 60 MB profile budgets via manifest totalBytes
    await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
    const manifestPath = path.join(assetsDir, 'stone.manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
      metrics: { totalBytes: number };
    };
    const origBytes = manifest.metrics.totalBytes;
    manifest.metrics.totalBytes = 10 * 1024 * 1024; // 10 MB (>4 MB web, <=20 MB showcase)
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    const { stdout: webOverOut } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'doctor',
      '--dir',
      projectDir,
      '--profile',
      'web',
      '--json',
    ]);
    const webOver = JSON.parse(webOverOut) as DoctorResult;
    assert.equal(webOver.assets.budgetMB, 4);
    assert.equal(webOver.checks.find((c) => c.id === 'asset-budget')?.status, 'warn');

    const { stdout: showcaseOkOut } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'doctor',
      '--dir',
      projectDir,
      '--profile',
      'showcase',
      '--json',
    ]);
    const showcaseOk = JSON.parse(showcaseOkOut) as DoctorResult;
    assert.equal(showcaseOk.assets.budgetMB, 20);
    assert.equal(showcaseOk.checks.find((c) => c.id === 'asset-budget')?.status, 'pass');

    manifest.metrics.totalBytes = 25 * 1024 * 1024; // 25 MB (>20 MB showcase, <=60 MB cinema)
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    const { stdout: cinemaOkOut } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'doctor',
      '--dir',
      projectDir,
      '--profile',
      'cinema',
      '--json',
    ]);
    const cinemaOk = JSON.parse(cinemaOkOut) as DoctorResult;
    assert.equal(cinemaOk.assets.budgetMB, 60);
    assert.equal(cinemaOk.checks.find((c) => c.id === 'asset-budget')?.status, 'pass');

    manifest.metrics.totalBytes = origBytes;
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    // 5) Corrupt a .ktx2 file -> doctor fails with ERROR & exit code 1
    await fs.writeFile(path.join(assetsDir, 'stone_diff.ktx2'), Buffer.from('not-a-valid-ktx2-file'));
    await assert.rejects(
      execFileAsync(process.execPath, [CLI_ENTRY, 'doctor', '--dir', projectDir, '--json']),
      (err: { code?: number; stdout?: string }) => {
        assert.equal(err.code, 1);
        const failRes = JSON.parse(err.stdout ?? '{}') as DoctorResult;
        assert.equal(failRes.status, 'ERROR');
        assert.equal(failRes.checks.find((c) => c.id === 'ktx2-validation')?.status, 'fail');
        return true;
      },
    );
  });
});
