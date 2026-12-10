import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  encodeDotSplatBuffer,
  encodeSpzV2Buffer,
  parseDotSplatBuffer,
  parseSpzBuffer,
  SH_C0,
  type SplatCloudData,
} from '../ingestSplat.js';
import type { DoctorResult, IngestSplatResult } from '../types.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_ENTRY = path.resolve(__dirname, '../index.js');

function buildSyntheticPly(count: number, includeFloaters = true): Buffer {
  const props = [
    'x', 'y', 'z',
    'f_dc_0', 'f_dc_1', 'f_dc_2',
    'opacity',
    'scale_0', 'scale_1', 'scale_2',
    'rot_0', 'rot_1', 'rot_2', 'rot_3',
  ];
  const headerLines = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${count}`,
    ...props.map((p) => `property float ${p}`),
    'end_header',
    '',
  ];
  const headerBuf = Buffer.from(headerLines.join('\n'), 'ascii');
  const bodyBuf = Buffer.allocUnsafe(count * props.length * 4);
  const dv = new DataView(bodyBuf.buffer, bodyBuf.byteOffset, bodyBuf.byteLength);

  for (let i = 0; i < count; i++) {
    const base = i * props.length * 4;
    const t = i / Math.max(1, count - 1);
    const angle = t * Math.PI * 12;
    const radius = 0.6 + 0.35 * Math.sin(t * Math.PI * 3);
    const x = Math.cos(angle) * radius + 4.0; // shifted away from origin to test centering
    const y = t * 3.0 + 1.5; // elevated to test min.y=0 grounding
    const z = Math.sin(angle) * radius - 2.5;

    const rSrgb = 0.25 + 0.6 * t;
    const gSrgb = 0.45 + 0.3 * Math.sin(angle);
    const bSrgb = 0.75 - 0.5 * t;
    const f0 = (rSrgb - 0.5) / SH_C0;
    const f1 = (gSrgb - 0.5) / SH_C0;
    const f2 = (bSrgb - 0.5) / SH_C0;

    // Make every 10th splat a near-invisible floater (logit -6 -> alpha ~ 0.002)
    const opacityLogit = includeFloaters && i % 10 === 0 ? -6.0 : 2.2;
    const s = Math.log(0.045 + (i % 5) * 0.006);

    const vals = [x, y, z, f0, f1, f2, opacityLogit, s, s * 0.9, s * 1.1, 1, 0, 0, 0];
    for (let k = 0; k < vals.length; k++) {
      dv.setFloat32(base + k * 4, vals[k], true);
    }
  }

  return Buffer.concat([headerBuf, bodyBuf]);
}

describe('stageblock ingest-splat', () => {
  it('roundtrips SPZ v2 and .splat binary encoders/decoders accurately', () => {
    const cloud: SplatCloudData = {
      count: 3,
      positions: new Float32Array([0.5, 1.25, -0.75, -1.0, 0.0, 2.0, 0.0, 3.5, 0.25]),
      scales: new Float32Array([0.05, 0.08, 0.03, 0.12, 0.12, 0.12, 0.02, 0.04, 0.06]),
      rotations: new Float32Array([0, 0, 0, 1, 0, 0.7071, 0, 0.7071, 0.5, 0.5, 0.5, 0.5]),
      colors: new Uint8Array([220, 120, 60, 240, 40, 180, 90, 200, 100, 140, 230, 255]),
    };

    const spzBuf = encodeSpzV2Buffer(cloud);
    const decodedSpz = parseSpzBuffer(spzBuf);
    assert.equal(decodedSpz.count, 3);
    for (let i = 0; i < cloud.positions.length; i++) {
      assert.ok(Math.abs(decodedSpz.positions[i] - cloud.positions[i]) < 0.002);
    }
    for (let i = 0; i < cloud.scales.length; i++) {
      assert.ok(Math.abs(decodedSpz.scales[i] - cloud.scales[i]) / cloud.scales[i] < 0.1);
    }
    for (let i = 0; i < cloud.colors.length; i++) {
      assert.ok(Math.abs(decodedSpz.colors[i] - cloud.colors[i]) <= 4);
    }

    const dotSplat = encodeDotSplatBuffer(cloud);
    const decodedDot = parseDotSplatBuffer(dotSplat);
    assert.equal(decodedDot.count, 3);
    assert.ok(Math.abs(decodedDot.positions[1] - 1.25) < 1e-5);
    assert.equal(decodedDot.colors[0], 220);
  });

  it('ingests binary 3DGS .ply into compact .spz, prunes floaters, normalizes height/ground, hits --max-kb, and passes doctor', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-ingest-splat-'));
    try {
      const projectDir = path.join(tmpDir, 'scene');
      const assetsDir = path.join(projectDir, 'public', 'assets');
      await fs.mkdir(assetsDir, { recursive: true });
      await fs.writeFile(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'splat-scene', dependencies: { three: '0.174.0' } }, null, 2),
        'utf8',
      );
      await execFileAsync(process.execPath, [CLI_ENTRY, 'init', '--dir', projectDir, '--json']);
      await execFileAsync(process.execPath, [CLI_ENTRY, 'add', 'stage', '--dir', projectDir, '--json']);

      const plyPath = path.join(tmpDir, 'sculpture_scan.ply');
      await fs.writeFile(plyPath, buildSyntheticPly(1200, true));

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'ingest-splat',
        plyPath,
        '--name',
        'sculpture_scan',
        '--height',
        '2.4',
        '--max-splats',
        '800',
        '--max-kb',
        '10',
        '--out',
        assetsDir,
        '--json',
      ]);

      const res = JSON.parse(stdout) as IngestSplatResult;
      assert.equal(res.status, 'OK');
      assert.equal(res.format, 'spz');
      assert.equal(res.before.splats, 1200);
      assert.equal(res.prunedAlpha, 120); // every 10th splat pruned
      assert.ok(res.after.splats <= 800 && res.after.splats > 64);
      assert.ok(
        res.after.totalBytes <= 10 * 1024,
        `Expected <= 10 KB, got ${(res.after.totalBytes / 1024).toFixed(2)} KB`,
      );
      assert.ok(
        res.after.totalBytes < res.before.totalBytes * 0.25,
        `Expected >4x compression from PLY to SPZ`,
      );
      assert.equal(res.manifest.type, 'splat');
      assert.equal(res.manifest.files.splat, 'sculpture_scan.spz');
      assert.equal(res.manifest.splat?.format, 'spz');
      assert.ok(Math.abs((res.manifest.bounds?.size[1] ?? 0) - 2.4) < 0.05);
      assert.ok(Math.abs(res.manifest.bounds?.min[1] ?? 99) < 0.02);

      // Re-parse emitted .spz to prove spec validity
      const spzFile = await fs.readFile(res.outputPath);
      const reparsed = parseSpzBuffer(spzFile);
      assert.equal(reparsed.count, res.after.splats);

      // Verify stageblock doctor validates the splat manifest & counts its bytes cleanly
      const { stdout: docOut } = await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'doctor',
        '--dir',
        projectDir,
        '--json',
      ]);
      const doc = JSON.parse(docOut) as DoctorResult;
      assert.equal(doc.status, 'OK');
      assert.equal(doc.assets.count, 1);
      assert.equal(doc.assets.manifests[0].type, 'splat');
      assert.equal(doc.assets.manifests[0].totalBytes, res.after.totalBytes);

      // Verify .ksplat rejects cleanly with actionable hint
      const fakeKsplat = path.join(tmpDir, 'scan.ksplat');
      await fs.writeFile(fakeKsplat, Buffer.from('ksplat'));
      await assert.rejects(
        execFileAsync(process.execPath, [
          CLI_ENTRY,
          'ingest-splat',
          fakeKsplat,
          '--out',
          assetsDir,
          '--json',
        ]),
        (err: { stdout?: string; stderr?: string }) => {
          const parsedErr = JSON.parse(err.stdout ?? '{}') as { status?: string; error?: string };
          assert.equal(parsedErr.status, 'ERROR');
          assert.match(parsedErr.error ?? '', /Unsupported proprietary \.ksplat/i);
          return true;
        },
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
