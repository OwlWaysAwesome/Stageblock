import fs from 'node:fs/promises';
import path from 'node:path';
import {
  Document,
  Logger,
  Mesh,
  Node,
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
import {
  MAX_KTX2_DIMENSION,
  QUALITY_PROFILE_CONFIG,
  encodeGlbTexturesToKtx2,
  maybeEnsureBasisTranscoderForOutDir,
} from './ktx2.js';
import { assertContainedPath } from './security.js';
import {
  ASSET_SOURCES,
  type AssetKtx2Info,
  type AssetLicense,
  type AssetManifest,
  type AssetSource,
  type AssetTextureFormat,
  type IngestResult,
  type Ktx2Codec,
  type MoodPreset,
  type QualityProfile,
} from './types.js';

export interface IngestOptions {
  inputPath: string;
  outDir: string;
  name?: string;
  height?: number;
  maxTris?: number;
  maxTex?: number;
  mood?: MoodPreset;
  nodeName?: string;
  largestMesh?: boolean;
  /** Relax Meshopt `lockBorder: true` simplification floor (explicit opt-in; default `false`). */
  unlockBorder?: boolean;
  source?: AssetSource;
  license?: AssetLicense;
  resolution?: string;
  profile?: QualityProfile;
  format?: AssetTextureFormat;
  ktx2?: boolean;
  codec?: Ktx2Codec;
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
  'stylized-daylight': {
    tint: [1.02, 1.0, 1.0],
    minLum: 0.04,
    maxLum: 0.94,
    minRoughness: 0.06,
  },
  'studio-showcase': {
    tint: [1.0, 1.0, 1.0],
    minLum: 0.04,
    maxLum: 0.92,
    minRoughness: 0.08,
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

function countMeshTriangles(mesh: Mesh | null): number {
  if (!mesh) return 0;
  let total = 0;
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
  return total;
}

export function countDocumentTriangles(doc: Document): number {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  let total = 0;

  if (scene) {
    scene.traverse((node) => {
      total += countMeshTriangles(node.getMesh());
    });
  } else {
    for (const mesh of doc.getRoot().listMeshes()) {
      total += countMeshTriangles(mesh);
    }
  }
  return total;
}

function countMeshNodes(scene: Scene): number {
  let count = 0;
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (mesh && mesh.listPrimitives().length > 0) {
      count++;
    }
  });
  return count;
}

function computeNodeOwnMeshMetrics(node: Node): {
  volume: number;
  surfaceArea: number;
  triangles: number;
} {
  const mesh = node.getMesh();
  if (!mesh || mesh.listPrimitives().length === 0) {
    return { volume: 0, surfaceArea: 0, triangles: 0 };
  }

  const m = node.getWorldMatrix();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const v: [number, number, number] = [0, 0, 0];

  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    if (!pos) continue;
    const count = pos.getCount();
    for (let i = 0; i < count; i++) {
      pos.getElement(i, v);
      const wx = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
      const wy = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13];
      const wz = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
      if (wz > maxZ) maxZ = wz;
    }
  }

  const triangles = countMeshTriangles(mesh);
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return { volume: 0, surfaceArea: 0, triangles };
  }

  const dx = Math.max(0, maxX - minX);
  const dy = Math.max(0, maxY - minY);
  const dz = Math.max(0, maxZ - minZ);
  return {
    volume: dx * dy * dz,
    surfaceArea: 2 * (dx * dy + dy * dz + dz * dx),
    triangles,
  };
}

function extractNodeSubtree(
  doc: Document,
  scene: Scene,
  target: Node,
  includeDescendants: boolean,
): void {
  // Dispose other scenes so prune() can reclaim discarded meshes/textures
  for (const s of doc.getRoot().listScenes()) {
    if (s !== scene) {
      s.dispose();
    }
  }

  const parentMap = new Map<Node, Node>();
  const recordParents = (parent: Node) => {
    for (const child of parent.listChildren()) {
      parentMap.set(child, parent);
      recordParents(child);
    }
  };
  for (const rootChild of scene.listChildren()) {
    recordParents(rootChild);
  }

  const keepNodes = new Set<Node>();
  const strictAncestors = new Set<Node>();

  keepNodes.add(target);
  if (includeDescendants) {
    target.traverse((n) => keepNodes.add(n));
  }

  let cur: Node | undefined = parentMap.get(target);
  while (cur) {
    keepNodes.add(cur);
    strictAncestors.add(cur);
    cur = parentMap.get(cur);
  }

  // Ancestors preserve world transform chain without leaking their own meshes
  for (const anc of strictAncestors) {
    anc.setMesh(null);
  }

  for (const rootChild of scene.listChildren()) {
    if (!keepNodes.has(rootChild)) {
      scene.removeChild(rootChild);
    }
  }
  for (const kept of keepNodes) {
    for (const child of kept.listChildren()) {
      if (!keepNodes.has(child)) {
        kept.removeChild(child);
      }
    }
  }
}

function findNodeByName(scene: Scene, queryName: string): Node {
  const nodes: Node[] = [];
  scene.traverse((n) => nodes.push(n));

  const exactNode = nodes.find((n) => n.getName() === queryName);
  if (exactNode) return exactNode;

  const exactMesh = nodes.find((n) => n.getMesh()?.getName() === queryName);
  if (exactMesh) return exactMesh;

  const lower = queryName.toLowerCase();
  const ciNode = nodes.find((n) => n.getName().toLowerCase() === lower);
  if (ciNode) return ciNode;

  const ciMesh = nodes.find((n) => n.getMesh()?.getName().toLowerCase() === lower);
  if (ciMesh) return ciMesh;

  const available = Array.from(
    new Set(
      nodes
        .flatMap((n) => [n.getName(), n.getMesh()?.getName() ?? ''])
        .filter((s) => s.length > 0),
    ),
  );
  throw new Error(
    `Node "${queryName}" not found in glTF scene. Available nodes/meshes: ${available.join(', ') || '(unnamed)'}`,
  );
}

function findLargestMeshNode(scene: Scene): Node | null {
  const candidates: Array<{
    node: Node;
    volume: number;
    surfaceArea: number;
    triangles: number;
  }> = [];

  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh || mesh.listPrimitives().length === 0) return;
    const metrics = computeNodeOwnMeshMetrics(node);
    candidates.push({ node, ...metrics });
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const maxVol = Math.max(a.volume, b.volume);
    if (maxVol > 1e-9 && Math.abs(a.volume - b.volume) > maxVol * 0.01) {
      return b.volume - a.volume;
    }
    const maxArea = Math.max(a.surfaceArea, b.surfaceArea);
    if (maxArea > 1e-9 && Math.abs(a.surfaceArea - b.surfaceArea) > maxArea * 0.01) {
      return b.surfaceArea - a.surfaceArea;
    }
    return b.triangles - a.triangles;
  });

  return candidates[0].node;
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
    const wrapper = doc.createNode('stageblock_root');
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

async function readExistingManifest(paths: string[]): Promise<Partial<AssetManifest> | null> {
  const seen = new Set<string>();
  for (const candidate of paths) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    try {
      const raw = await fs.readFile(resolved, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Partial<AssetManifest>;
      }
    } catch {
      // ignore missing or malformed manifest
    }
  }
  return null;
}

async function assertSafeGltfExternalUris(inputPath: string): Promise<void> {
  const buf = await fs.readFile(inputPath);
  const ext = path.extname(inputPath).toLowerCase();
  const isGlbMagic = buf.byteLength >= 4 && buf.readUInt32LE(0) === 0x46546c67;

  let jsonText: string | null = null;
  if (isGlbMagic || ext === '.glb') {
    if (buf.byteLength < 20) return;
    const chunkLen = buf.readUInt32LE(12);
    const chunkType = buf.readUInt32LE(16);
    if (chunkType === 0x4e4f534a && 20 + chunkLen <= buf.byteLength) {
      jsonText = buf.subarray(20, 20 + chunkLen).toString('utf8');
    }
  } else if (ext === '.gltf') {
    jsonText = buf.toString('utf8');
  } else {
    return;
  }

  if (!jsonText) return;
  let parsed: { buffers?: Array<{ uri?: unknown }>; images?: Array<{ uri?: unknown }> };
  try {
    parsed = JSON.parse(jsonText) as typeof parsed;
  } catch {
    return;
  }

  const baseDir = path.dirname(inputPath);
  const validateUri = async (rawUri: unknown, section: 'buffers' | 'images'): Promise<void> => {
    if (typeof rawUri !== 'string') return;
    if (/^data:/i.test(rawUri)) return;
    if (
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawUri) ||
      rawUri.startsWith('//') ||
      rawUri.startsWith('/') ||
      rawUri.startsWith('\\') ||
      path.isAbsolute(rawUri)
    ) {
      throw new Error(
        `Blocked glTF ${section} external URI "${rawUri}": only embedded data: URIs or relative paths inside "${baseDir}" are permitted.`,
      );
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawUri);
    } catch {
      throw new Error(`Blocked malformed percent-encoded glTF ${section} URI "${rawUri}".`);
    }

    if (
      decoded.includes('\0') ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded) ||
      decoded.startsWith('//') ||
      decoded.startsWith('/') ||
      decoded.startsWith('\\') ||
      path.isAbsolute(decoded)
    ) {
      throw new Error(
        `Blocked glTF ${section} external URI "${rawUri}": resolves outside allowed asset directory "${baseDir}".`,
      );
    }

    await assertContainedPath(baseDir, path.resolve(baseDir, rawUri), {
      allowEqual: false,
      label: `glTF ${section} URI`,
    });
    await assertContainedPath(baseDir, path.resolve(baseDir, decoded), {
      allowEqual: false,
      label: `glTF ${section} URI`,
    });
  };

  if (Array.isArray(parsed.buffers)) {
    for (const entry of parsed.buffers) {
      await validateUri(entry?.uri, 'buffers');
    }
  }
  if (Array.isArray(parsed.images)) {
    for (const entry of parsed.images) {
      await validateUri(entry?.uri, 'images');
    }
  }
}

export async function ingestAsset(options: IngestOptions): Promise<IngestResult> {
  const inputPath = path.resolve(options.inputPath);
  await assertSafeGltfExternalUris(inputPath);
  const outDir = path.resolve(options.outDir);
  const textureFormat: AssetTextureFormat =
    options.ktx2 || options.format === 'ktx2' ? 'ktx2' : 'webp';
  const profileCfg = options.profile ? QUALITY_PROFILE_CONFIG[options.profile] : undefined;
  const maxTris = options.maxTris ?? profileCfg?.maxTris ?? 12000;
  const rawMaxTex =
    options.maxTex ??
    (textureFormat === 'ktx2' ? profileCfg?.maxKtx2Tex : profileCfg?.maxTex) ??
    1024;
  const maxTex =
    textureFormat === 'ktx2' ? Math.min(rawMaxTex, MAX_KTX2_DIMENSION) : rawMaxTex;
  const id = sanitizeId(
    options.name ?? path.basename(inputPath, path.extname(inputPath)),
  );

  await fs.mkdir(outDir, { recursive: true });

  const beforeBytes = await computeInputBytes(inputPath);
  const io = await createConfiguredIO();

  const glbFilename = `${id}.glb`;
  const manifestFilename = `${id}.manifest.json`;
  const outputPath = path.join(outDir, glbFilename);
  const manifestPath = path.join(outDir, manifestFilename);
  const siblingInputManifestPath = path.join(
    path.dirname(inputPath),
    `${path.basename(inputPath, path.extname(inputPath))}.manifest.json`,
  );
  const existing = await readExistingManifest([manifestPath, siblingInputManifestPath]);

  const unlockBorder = Boolean(options.unlockBorder);
  const requestedCodec: Ktx2Codec = options.codec ?? profileCfg?.ktx2Codec ?? 'uastc';
  const requestedQuality = profileCfg?.ktx2Quality ?? 128;
  const requestedRdo = profileCfg?.rdoQualityLevel ?? 1.0;

  interface IngestAttempt {
    texSize: number;
    codec: Ktx2Codec;
    qualityLevel: number;
    rdoQualityLevel: number;
  }

  const attempts: IngestAttempt[] = [
    {
      texSize: maxTex,
      codec: requestedCodec,
      qualityLevel: requestedQuality,
      rdoQualityLevel: requestedRdo,
    },
  ];

  if (profileCfg) {
    const tex1024 = Math.min(maxTex, 1024);
    const tex512 = Math.min(maxTex, 512);
    if (textureFormat === 'ktx2') {
      if (requestedCodec === 'uastc') {
        attempts.push({
          texSize: maxTex,
          codec: 'uastc',
          qualityLevel: requestedQuality,
          rdoQualityLevel: Math.max(2.5, requestedRdo * 2.0),
        });
      }
      attempts.push({
        texSize: tex1024,
        codec: 'etc1s',
        qualityLevel: 128,
        rdoQualityLevel: requestedRdo,
      });
      attempts.push({
        texSize: tex512,
        codec: 'etc1s',
        qualityLevel: 80,
        rdoQualityLevel: requestedRdo,
      });
    } else {
      if (tex1024 < maxTex) {
        attempts.push({
          texSize: tex1024,
          codec: requestedCodec,
          qualityLevel: requestedQuality,
          rdoQualityLevel: requestedRdo,
        });
      }
      if (tex512 < tex1024 || tex512 < maxTex) {
        attempts.push({
          texSize: tex512,
          codec: requestedCodec,
          qualityLevel: requestedQuality,
          rdoQualityLevel: requestedRdo,
        });
      }
    }
  }

  let beforeTriangles = 0;
  let beforeTextures = 0;
  let afterTriangles = 0;
  let afterTextures = 0;
  let meshNodeCount = 0;
  let outSize = 0;
  let spatial: {
    bounds: NonNullable<AssetManifest['bounds']>;
    anchors: NonNullable<AssetManifest['anchors']>;
  } | null = null;
  let finalKtx2Meta: AssetKtx2Info | undefined;

  for (let aIdx = 0; aIdx < attempts.length; aIdx++) {
    const attempt = attempts[aIdx];
    const doc = await io.read(inputPath);
    doc.setLogger(new Logger(Logger.Verbosity.SILENT));

    if (aIdx === 0) {
      beforeTriangles = countDocumentTriangles(doc);
      beforeTextures = doc.getRoot().listTextures().length;
    }

    // 0) Optional node/mesh extraction BEFORE decimation, texture compression & normalization
    const activeScene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    let extracted = false;
    if (activeScene && options.nodeName) {
      const targetNode = findNodeByName(activeScene, options.nodeName);
      extractNodeSubtree(doc, activeScene, targetNode, true);
      extracted = true;
    }
    if (activeScene && options.largestMesh) {
      const largest = findLargestMeshNode(activeScene);
      if (largest) {
        extractNodeSubtree(doc, activeScene, largest, false);
        extracted = true;
      }
    }
    if (extracted) {
      await doc.transform(prune());
    }

    // 1) Quantize + weld + decimate if triangles > maxTris (lockBorder: true by default unless --unlock-border is passed)
    const preSimplifyTriangles = countDocumentTriangles(doc);
    if (preSimplifyTriangles > maxTris && maxTris > 0) {
      const ratio = Math.max(0.01, Math.min(1, maxTris / preSimplifyTriangles));
      await doc.transform(
        quantize(),
        weld(),
        simplify({
          simplifier: MeshoptSimplifier,
          ratio,
          error: unlockBorder ? 0.05 : 0.01,
          lockBorder: !unlockBorder,
        }),
      );
    }

    // 2) Compress textures to WebP or KTX2 capped at attempt.texSize
    if (doc.getRoot().listTextures().length > 0) {
      if (textureFormat === 'ktx2') {
        const ktxRes = await encodeGlbTexturesToKtx2(doc, {
          codec: attempt.codec,
          qualityLevel: attempt.qualityLevel,
          rdoQualityLevel: attempt.rdoQualityLevel,
          mipmaps: true,
          maxTex: attempt.texSize,
        });
        finalKtx2Meta = {
          codec: ktxRes.codec,
          supercompression: ktxRes.supercompression,
          mipmaps: ktxRes.mipmaps,
        };
      } else {
        await doc.transform(
          textureCompress({
            encoder: sharp,
            targetFormat: 'webp',
            resize: [attempt.texSize, attempt.texSize],
            quality: 82,
          }),
        );
      }
    } else if (textureFormat === 'ktx2') {
      finalKtx2Meta = {
        codec: attempt.codec,
        supercompression: attempt.codec === 'uastc' ? 'zstd' : 'basislz',
        mipmaps: true,
      };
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
    spatial = scene ? normalizeSceneBounds(doc, scene, options.height) : null;

    const bin = await io.writeBinary(doc);
    outSize = bin.byteLength;
    afterTriangles = countDocumentTriangles(doc);
    afterTextures = doc.getRoot().listTextures().length;
    meshNodeCount = scene ? countMeshNodes(scene) : doc.getRoot().listMeshes().length;

    const withinBudget = !profileCfg || outSize <= profileCfg.budgetBytes;
    if (withinBudget || aIdx === attempts.length - 1 || afterTextures === 0) {
      await fs.writeFile(outputPath, bin);
      break;
    }
  }

  const warnings: string[] = [];
  if (maxTris > 0 && afterTriangles > maxTris * 1.25) {
    if (unlockBorder) {
      warnings.push(
        `Simplified triangle count (${afterTriangles}) exceeded --max-tris ${maxTris} by >25% across ${meshNodeCount} mesh node(s) even with --unlock-border; consider tighter scatter counts or raising --max-tris.`,
      );
    } else if (options.largestMesh || meshNodeCount <= 1) {
      warnings.push(
        `Simplified triangle count (${afterTriangles}) exceeded --max-tris ${maxTris} by >25% across ${meshNodeCount} mesh node(s). Meshopt lockBorder simplification floor reached; retry with --unlock-border or consider tighter scatter counts / raising --max-tris.`,
      );
    } else {
      warnings.push(
        `Simplified triangle count (${afterTriangles}) exceeded --max-tris ${maxTris} by >25% across ${meshNodeCount} mesh node(s). Consider using --largest-mesh to isolate the primary mesh, passing --unlock-border to relax lockBorder, or tighter scatter counts.`,
      );
    }
  }
  if (profileCfg && outSize > profileCfg.budgetBytes) {
    warnings.push(
      `Ingested GLB (${(outSize / (1024 * 1024)).toFixed(2)} MB) exceeded ${profileCfg.profile} profile budget (${profileCfg.budgetMB} MB) at minimum texture tier.`,
    );
  }

  const preservedSource =
    typeof existing?.source === 'string' &&
    (ASSET_SOURCES as readonly string[]).includes(existing.source)
      ? (existing.source as AssetSource)
      : undefined;
  const preservedLicense =
    existing?.license === 'CC0' || existing?.license === 'MIT' || existing?.license === 'custom'
      ? existing.license
      : undefined;
  const resolution =
    options.resolution ??
    (typeof existing?.metrics?.resolution === 'string'
      ? existing.metrics.resolution
      : undefined);

  const manifest: AssetManifest = {
    id,
    source: options.source ?? preservedSource ?? 'local',
    type: 'model',
    license: options.license ?? preservedLicense ?? 'custom',
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    ...(textureFormat === 'ktx2' && finalKtx2Meta ? { ktx2: finalKtx2Meta } : {}),
    files: {
      glb: glbFilename,
    },
    metrics: {
      totalBytes: outSize,
      triangles: afterTriangles,
      textures: afterTextures,
      ...(resolution ? { resolution } : {}),
    },
    ...(spatial ? { bounds: spatial.bounds, anchors: spatial.anchors } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  if (textureFormat === 'ktx2') {
    await maybeEnsureBasisTranscoderForOutDir(outDir);
  }

  return {
    status: 'OK',
    inputPath,
    outputPath,
    manifestPath,
    manifest,
    ...(options.profile ? { profile: options.profile } : {}),
    ...(textureFormat === 'ktx2' ? { textureFormat: 'ktx2' as const } : {}),
    before: {
      totalBytes: beforeBytes,
      triangles: beforeTriangles,
      textures: beforeTextures,
    },
    after: {
      totalBytes: outSize,
      triangles: afterTriangles,
      textures: afterTextures,
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
