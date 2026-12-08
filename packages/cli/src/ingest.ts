import fs from 'node:fs/promises';
import path from 'node:path';
import {
  Document,
  Logger,
  NodeIO,
  Primitive,
  Scene,
  getBounds,
  type Material,
  type vec3,
} from '@gltf-transform/core';
import { ALL_EXTENSIONS, Transmission } from '@gltf-transform/extensions';
import {
  dedup,
  meshopt,
  prune,
  quantize,
  simplify,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import type {
  AssetLicense,
  AssetManifest,
  AssetSource,
  IngestResult,
  MoodPreset,
} from './types.js';

export interface IngestOptions {
  inputPath: string;
  outDir: string;
  name?: string;
  height?: number;
  maxTris?: number;
  maxTex?: number;
  mood?: MoodPreset;
  source?: AssetSource;
  license?: AssetLicense;
  resolution?: string;
}

interface MoodTuning {
  tint: [number, number, number];
  minLum: number;
  maxLum: number;
  minRoughness: number;
}

const DEFAULT_TUNING: MoodTuning = {
  tint: [1, 1, 1],
  minLum: 0.04,
  maxLum: 0.92,
  minRoughness: 0.08,
};

const MOOD_TUNINGS: Record<MoodPreset, MoodTuning> = {
  'golden-hour': {
    tint: [1.03, 1.0, 0.96],
    minLum: 0.04,
    maxLum: 0.90,
    minRoughness: 0.10,
  },
  'overcast-mist': {
    tint: [0.98, 0.99, 1.02],
    minLum: 0.05,
    maxLum: 0.86,
    minRoughness: 0.18,
  },
  'nocturnal-neon': {
    tint: [0.96, 0.98, 1.04],
    minLum: 0.04,
    maxLum: 0.78,
    minRoughness: 0.08,
  },
  'gallery-matte': {
    tint: [1.0, 1.0, 1.0],
    minLum: 0.05,
    maxLum: 0.88,
    minRoughness: 0.25,
  },
};

let meshoptReadyPromise: Promise<void> | null = null;

async function ensureMeshoptReady(): Promise<void> {
  if (!meshoptReadyPromise) {
    meshoptReadyPromise = Promise.all([
      MeshoptDecoder.ready,
      MeshoptEncoder.ready,
      MeshoptSimplifier.ready,
    ]).then(() => undefined);
  }
  await meshoptReadyPromise;
}

export async function createConfiguredIO(): Promise<NodeIO> {
  await ensureMeshoptReady();
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.SILENT))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
}

function roundMetric(n: number): number {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return 0;
  return Math.round(n * 10000) / 10000;
}

function roundVec3(v: [number, number, number]): [number, number, number] {
  return [roundMetric(v[0]), roundMetric(v[1]), roundMetric(v[2])];
}

export function countDocumentTriangles(doc: Document): number {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  let total = 0;

  const countMesh = (mesh: ReturnType<ReturnType<Scene['listChildren']>[number]['getMesh']>) => {
    if (!mesh) return;
    for (const prim of mesh.listPrimitives()) {
      const mode = prim.getMode();
      const indices = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      const count = indices ? indices.getCount() : pos ? pos.getCount() : 0;
      if (mode === Primitive.Mode.TRIANGLES) {
        total += Math.floor(count / 3);
      } else if (
        mode === Primitive.Mode.TRIANGLE_STRIP ||
        mode === Primitive.Mode.TRIANGLE_FAN
      ) {
        total += Math.max(0, count - 2);
      }
    }
  };

  if (scene) {
    scene.traverse((node) => {
      countMesh(node.getMesh());
    });
  } else {
    for (const mesh of doc.getRoot().listMeshes()) {
      countMesh(mesh);
    }
  }
  return total;
}

function isTransmissiveMaterial(mat: Material): boolean {
  const transmission = mat.getExtension<Transmission>('KHR_materials_transmission');
  if (transmission && transmission.getTransmissionFactor() > 0) {
    return true;
  }
  const baseColor = mat.getBaseColorFactor();
  if (mat.getAlphaMode() === 'BLEND' && baseColor[3] < 0.85) {
    return true;
  }
  const name = mat.getName().toLowerCase();
  if (name.includes('glass') || name.includes('crystal')) {
    return true;
  }
  return false;
}

function clampLuminanceAndRoughness(doc: Document, mood?: MoodPreset): void {
  const tuning = mood ? MOOD_TUNINGS[mood] : DEFAULT_TUNING;
  const minLum = Math.max(0.04, tuning.minLum);
  const maxLum = Math.min(0.92, tuning.maxLum);
  const minRough = Math.max(0.08, tuning.minRoughness);

  for (const mat of doc.getRoot().listMaterials()) {
    const transmissive = isTransmissiveMaterial(mat);
    const [r0, g0, b0, a0] = mat.getBaseColorFactor();

    let r = Math.min(1, Math.max(0, r0 * tuning.tint[0]));
    let g = Math.min(1, Math.max(0, g0 * tuning.tint[1]));
    let b = Math.min(1, Math.max(0, b0 * tuning.tint[2]));

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum < minLum) {
      if (lum <= 1e-6) {
        r = minLum;
        g = minLum;
        b = minLum;
      } else {
        const scale = minLum / lum;
        r = Math.min(1, r * scale);
        g = Math.min(1, g * scale);
        b = Math.min(1, b * scale);
      }
    } else if (lum > maxLum) {
      const scale = maxLum / lum;
      r = Math.max(0, r * scale);
      g = Math.max(0, g * scale);
      b = Math.max(0, b * scale);
    }

    mat.setBaseColorFactor([r, g, b, a0]);

    if (!transmissive) {
      const rough = mat.getRoughnessFactor();
      if (rough < minRough) {
        mat.setRoughnessFactor(minRough);
      }
    }
  }
}

function sceneHasGeometry(scene: Scene): boolean {
  let hasMesh = false;
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (mesh && mesh.listPrimitives().length > 0) {
      hasMesh = true;
    }
  });
  return hasMesh;
}

function normalizeSceneBounds(
  doc: Document,
  scene: Scene,
  targetHeight?: number,
): {
  bounds: NonNullable<AssetManifest['bounds']>;
  anchors: NonNullable<AssetManifest['anchors']>;
} | null {
  if (!sceneHasGeometry(scene)) return null;

  const initial = getBounds(scene);
  if (
    !Number.isFinite(initial.min[0]) ||
    !Number.isFinite(initial.max[0]) ||
    !Number.isFinite(initial.min[1]) ||
    !Number.isFinite(initial.max[1])
  ) {
    return null;
  }

  const rawHeight = initial.max[1] - initial.min[1];
  const scale =
    targetHeight !== undefined && targetHeight > 0 && rawHeight > 1e-6
      ? targetHeight / rawHeight
      : 1;

  const cx = (initial.min[0] + initial.max[0]) * 0.5;
  const cz = (initial.min[2] + initial.max[2]) * 0.5;
  const minY = initial.min[1];

  const tx = -cx * scale;
  const ty = -minY * scale;
  const tz = -cz * scale;

  const needsTransform =
    Math.abs(scale - 1) > 1e-6 ||
    Math.abs(tx) > 1e-6 ||
    Math.abs(ty) > 1e-6 ||
    Math.abs(tz) > 1e-6;

  if (needsTransform) {
    const children = scene.listChildren();
    const wrapper = doc.createNode('stagecraft_root');
    for (const child of children) {
      scene.removeChild(child);
      wrapper.addChild(child);
    }
    wrapper.setScale([scale, scale, scale] as vec3);
    wrapper.setTranslation([tx, ty, tz] as vec3);
    scene.addChild(wrapper);
  }

  const finalBbox = getBounds(scene);
  const min = roundVec3([finalBbox.min[0], finalBbox.min[1], finalBbox.min[2]]);
  const max = roundVec3([finalBbox.max[0], finalBbox.max[1], finalBbox.max[2]]);
  const size = roundVec3([max[0] - min[0], max[1] - min[1], max[2] - min[2]]);

  const fcx = roundMetric((min[0] + max[0]) * 0.5);
  const fcy = roundMetric((min[1] + max[1]) * 0.5);
  const fcz = roundMetric((min[2] + max[2]) * 0.5);

  return {
    bounds: { size, min, max },
    anchors: {
      bottomCenter: [fcx, min[1], fcz],
      topCenter: [fcx, max[1], fcz],
      front: [fcx, fcy, max[2]],
      back: [fcx, fcy, min[2]],
    },
  };
}

async function computeInputBytes(inputPath: string): Promise<number> {
  const stat = await fs.stat(inputPath);
  if (inputPath.toLowerCase().endsWith('.glb')) {
    return stat.size;
  }
  // For .gltf, sum referenced external buffer & image files in the same directory tree
  let total = stat.size;
  try {
    const raw = JSON.parse(await fs.readFile(inputPath, 'utf8')) as {
      buffers?: Array<{ uri?: string }>;
      images?: Array<{ uri?: string }>;
    };
    const baseDir = path.dirname(inputPath);
    const seen = new Set<string>();
    const addUri = async (uri?: string) => {
      if (!uri || uri.startsWith('data:')) return;
      const decoded = decodeURIComponent(uri);
      const resolved = path.resolve(baseDir, decoded);
      if (seen.has(resolved)) return;
      seen.add(resolved);
      try {
        const s = await fs.stat(resolved);
        total += s.size;
      } catch {
        // ignore missing optional ref
      }
    };
    for (const b of raw.buffers ?? []) await addUri(b.uri);
    for (const img of raw.images ?? []) await addUri(img.uri);
  } catch {
    // fallback to single file size
  }
  return total;
}

export function sanitizeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'asset';
}

export async function ingestAsset(options: IngestOptions): Promise<IngestResult> {
  const inputPath = path.resolve(options.inputPath);
  const outDir = path.resolve(options.outDir);
  const maxTris = options.maxTris ?? 12000;
  const maxTex = options.maxTex ?? 1024;
  const id = sanitizeId(
    options.name ?? path.basename(inputPath, path.extname(inputPath)),
  );

  await fs.mkdir(outDir, { recursive: true });

  const beforeBytes = await computeInputBytes(inputPath);
  const io = await createConfiguredIO();
  const doc = await io.read(inputPath);
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));

  const beforeTriangles = countDocumentTriangles(doc);
  const beforeTextures = doc.getRoot().listTextures().length;

  // 1) Quantize + weld + decimate if triangles > maxTris with lockBorder: true and error: 0.01
  if (beforeTriangles > maxTris && maxTris > 0) {
    const ratio = Math.max(0.01, Math.min(1, maxTris / beforeTriangles));
    await doc.transform(
      quantize(),
      weld(),
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: 0.01,
        lockBorder: true,
      }),
    );
  }

  // 2) Compress textures to WebP capped at maxTex
  if (doc.getRoot().listTextures().length > 0) {
    await doc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [maxTex, maxTex],
        quality: 82,
      }),
    );
  }

  // 3) Clamp PBR luminance [0.04, 0.92], roughness floor >= 0.08, and apply optional mood
  clampLuminanceAndRoughness(doc, options.mood);

  // 4) Dedup, prune, and Meshopt compress
  await doc.transform(
    dedup(),
    prune(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );

  // 5) Normalize world bounds AFTER meshopt quantization so min.y === 0 and height === targetHeight exactly
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const spatial = scene ? normalizeSceneBounds(doc, scene, options.height) : null;

  const glbFilename = `${id}.glb`;
  const manifestFilename = `${id}.manifest.json`;
  const outputPath = path.join(outDir, glbFilename);
  const manifestPath = path.join(outDir, manifestFilename);

  await io.write(outputPath, doc);

  const outStat = await fs.stat(outputPath);
  const afterTriangles = countDocumentTriangles(doc);
  const afterTextures = doc.getRoot().listTextures().length;

  const manifest: AssetManifest = {
    id,
    source: options.source ?? 'local',
    type: 'model',
    license: options.license ?? 'custom',
    files: {
      glb: glbFilename,
    },
    metrics: {
      totalBytes: outStat.size,
      triangles: afterTriangles,
      textures: afterTextures,
      ...(options.resolution ? { resolution: options.resolution } : {}),
    },
    ...(spatial ? { bounds: spatial.bounds, anchors: spatial.anchors } : {}),
  };

  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    status: 'OK',
    inputPath,
    outputPath,
    manifestPath,
    manifest,
    before: {
      totalBytes: beforeBytes,
      triangles: beforeTriangles,
      textures: beforeTextures,
    },
    after: {
      totalBytes: outStat.size,
      triangles: afterTriangles,
      textures: afterTextures,
    },
  };
}
