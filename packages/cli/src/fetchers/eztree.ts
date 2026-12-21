import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { ingestAsset, sanitizeId } from '../ingest.js';
import { QUALITY_PROFILE_CONFIG } from '../ktx2.js';
import type { FetchResult } from '../types.js';
import type {
  AssetFetcherAdapter,
  ExternalFetchOptions,
  FetcherCandidate,
  FetcherSearchOptions,
  FetcherSearchResult,
} from './types.js';

function logProgress(msg: string): void {
  process.stderr.write(`[stageblock] ${msg}\n`);
}

function resToMaxPx(res: '1k' | '2k'): number {
  return res === '2k' ? 2048 : 1024;
}

export interface EzTreePresetEntry {
  id: string;
  presetName: string;
  species: 'oak' | 'ash' | 'aspen' | 'pine' | 'bush';
  sizeClass: 'small' | 'medium' | 'large' | 'shrub';
  defaultHeightMeters: number;
  categories: string[];
  tags: string[];
  estimatedBytes: number;
}

/**
 * Built-in presets from EZ-Tree (https://www.eztree.dev / @dgreenheck/ez-tree, MIT License).
 * Every preset generates a normalized, Meshopt-compressed PBR GLB grounded at y = 0.
 */
export const EZTREE_PRESETS: readonly EzTreePresetEntry[] = [
  {
    id: 'oak-small',
    presetName: 'Oak Small',
    species: 'oak',
    sizeClass: 'small',
    defaultHeightMeters: 5.5,
    categories: ['nature', 'tree', 'deciduous', 'oak'],
    tags: ['oak', 'tree', 'small', 'young', 'deciduous', 'broadleaf', 'coastal', 'japanese', 'park', 'courtyard', 'foliage', 'woodland'],
    estimatedBytes: 420_000,
  },
  {
    id: 'oak-medium',
    presetName: 'Oak Medium',
    species: 'oak',
    sizeClass: 'medium',
    defaultHeightMeters: 9.0,
    categories: ['nature', 'tree', 'deciduous', 'oak'],
    tags: ['oak', 'tree', 'medium', 'deciduous', 'broadleaf', 'shade', 'coastal', 'japanese', 'forest', 'park', 'hillside', 'foliage', 'woodland'],
    estimatedBytes: 560_000,
  },
  {
    id: 'oak-large',
    presetName: 'Oak Large',
    species: 'oak',
    sizeClass: 'large',
    defaultHeightMeters: 14.0,
    categories: ['nature', 'tree', 'deciduous', 'oak'],
    tags: ['oak', 'tree', 'large', 'old', 'ancient', 'hero', 'deciduous', 'broadleaf', 'shade', 'forest', 'canopy', 'foliage'],
    estimatedBytes: 740_000,
  },
  {
    id: 'ash-small',
    presetName: 'Ash Small',
    species: 'ash',
    sizeClass: 'small',
    defaultHeightMeters: 6.0,
    categories: ['nature', 'tree', 'deciduous', 'ash'],
    tags: ['ash', 'tree', 'small', 'deciduous', 'broadleaf', 'street', 'urban', 'garden', 'japanese', 'hillside', 'foliage'],
    estimatedBytes: 410_000,
  },
  {
    id: 'ash-medium',
    presetName: 'Ash Medium',
    species: 'ash',
    sizeClass: 'medium',
    defaultHeightMeters: 9.5,
    categories: ['nature', 'tree', 'deciduous', 'ash'],
    tags: ['ash', 'tree', 'medium', 'deciduous', 'broadleaf', 'avenue', 'park', 'forest', 'coastal', 'japanese', 'foliage'],
    estimatedBytes: 540_000,
  },
  {
    id: 'ash-large',
    presetName: 'Ash Large',
    species: 'ash',
    sizeClass: 'large',
    defaultHeightMeters: 13.5,
    categories: ['nature', 'tree', 'deciduous', 'ash'],
    tags: ['ash', 'tree', 'large', 'tall', 'deciduous', 'broadleaf', 'forest', 'canopy', 'foliage'],
    estimatedBytes: 710_000,
  },
  {
    id: 'aspen-small',
    presetName: 'Aspen Small',
    species: 'aspen',
    sizeClass: 'small',
    defaultHeightMeters: 5.8,
    categories: ['nature', 'tree', 'deciduous', 'aspen'],
    tags: ['aspen', 'birch', 'white', 'bark', 'tree', 'small', 'slender', 'autumn', 'grove', 'alpine', 'deciduous', 'foliage'],
    estimatedBytes: 390_000,
  },
  {
    id: 'aspen-medium',
    presetName: 'Aspen Medium',
    species: 'aspen',
    sizeClass: 'medium',
    defaultHeightMeters: 9.2,
    categories: ['nature', 'tree', 'deciduous', 'aspen'],
    tags: ['aspen', 'birch', 'white', 'bark', 'tree', 'medium', 'slender', 'autumn', 'grove', 'alpine', 'deciduous', 'forest', 'foliage'],
    estimatedBytes: 510_000,
  },
  {
    id: 'aspen-large',
    presetName: 'Aspen Large',
    species: 'aspen',
    sizeClass: 'large',
    defaultHeightMeters: 13.0,
    categories: ['nature', 'tree', 'deciduous', 'aspen'],
    tags: ['aspen', 'birch', 'white', 'bark', 'tree', 'large', 'tall', 'autumn', 'grove', 'alpine', 'deciduous', 'forest', 'foliage'],
    estimatedBytes: 660_000,
  },
  {
    id: 'pine-small',
    presetName: 'Pine Small',
    species: 'pine',
    sizeClass: 'small',
    defaultHeightMeters: 6.5,
    categories: ['nature', 'tree', 'evergreen', 'pine'],
    tags: ['pine', 'evergreen', 'conifer', 'spruce', 'fir', 'cedar', 'tree', 'small', 'coastal', 'japanese', 'alpine', 'winter', 'foliage'],
    estimatedBytes: 440_000,
  },
  {
    id: 'pine-medium',
    presetName: 'Pine Medium',
    species: 'pine',
    sizeClass: 'medium',
    defaultHeightMeters: 11.0,
    categories: ['nature', 'tree', 'evergreen', 'pine'],
    tags: ['pine', 'evergreen', 'conifer', 'spruce', 'fir', 'cedar', 'tree', 'medium', 'coastal', 'japanese', 'forest', 'alpine', 'winter', 'foliage'],
    estimatedBytes: 600_000,
  },
  {
    id: 'pine-large',
    presetName: 'Pine Large',
    species: 'pine',
    sizeClass: 'large',
    defaultHeightMeters: 16.0,
    categories: ['nature', 'tree', 'evergreen', 'pine'],
    tags: ['pine', 'evergreen', 'conifer', 'spruce', 'fir', 'cedar', 'tree', 'large', 'tall', 'forest', 'mountain', 'alpine', 'winter', 'foliage'],
    estimatedBytes: 790_000,
  },
  {
    id: 'bush-1',
    presetName: 'Bush 1',
    species: 'bush',
    sizeClass: 'shrub',
    defaultHeightMeters: 1.6,
    categories: ['nature', 'bush', 'shrub', 'foliage'],
    tags: ['bush', 'shrub', 'hedge', 'undergrowth', 'thicket', 'garden', 'coastal', 'plant', 'foliage', 'low'],
    estimatedBytes: 340_000,
  },
  {
    id: 'bush-2',
    presetName: 'Bush 2',
    species: 'bush',
    sizeClass: 'shrub',
    defaultHeightMeters: 2.1,
    categories: ['nature', 'bush', 'shrub', 'foliage'],
    tags: ['bush', 'shrub', 'hedge', 'undergrowth', 'thicket', 'garden', 'coastal', 'wide', 'plant', 'foliage'],
    estimatedBytes: 380_000,
  },
  {
    id: 'bush-3',
    presetName: 'Bush 3',
    species: 'bush',
    sizeClass: 'shrub',
    defaultHeightMeters: 1.4,
    categories: ['nature', 'bush', 'shrub', 'foliage'],
    tags: ['bush', 'shrub', 'hedge', 'undergrowth', 'compact', 'small', 'garden', 'plant', 'foliage'],
    estimatedBytes: 320_000,
  },
] as const;

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'in',
  'on',
  'for',
  'with',
  'and',
  'or',
  'style',
  '3d',
  'model',
  'eztree',
  'ez-tree',
  'ez',
]);

function tokenize(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0 && !STOP_WORDS.has(t));
}

function scorePreset(entry: EzTreePresetEntry, query: string): { score: number; matched: string[] } {
  const qNorm = query.trim().toLowerCase();
  const qSlug = sanitizeId(query).replace(/_/g, '-');
  if (qNorm === entry.presetName.toLowerCase() || qSlug === entry.id) {
    return { score: 100, matched: [entry.id] };
  }

  const tokens = tokenize(query);
  if (tokens.length === 0) {
    // Generic empty/wildcard query returns balanced defaults favoring medium trees
    const base = entry.sizeClass === 'medium' ? 12 : entry.sizeClass === 'shrub' ? 9 : 10;
    return { score: base, matched: [entry.species] };
  }

  let score = 0;
  const matched: string[] = [];
  const tagSet = new Set(entry.tags);
  const catSet = new Set(entry.categories);

  for (const tok of tokens) {
    if (tok === entry.species) {
      score += 36;
      matched.push(tok);
    } else if (tok === entry.sizeClass) {
      score += 22;
      matched.push(tok);
    } else if (catSet.has(tok)) {
      score += 18;
      matched.push(tok);
    } else if (tagSet.has(tok)) {
      score += 14;
      matched.push(tok);
    } else if (entry.id.includes(tok) || entry.presetName.toLowerCase().includes(tok)) {
      score += 12;
      matched.push(tok);
    }
  }

  // Tie-breaker: prefer 'medium' when the user didn't specify small/large/bush
  const askedSize = tokens.some((t) =>
    ['small', 'young', 'large', 'tall', 'old', 'ancient', 'bush', 'shrub', 'hedge', '1', '2', '3'].includes(t),
  );
  if (score > 0 && !askedSize && entry.sizeClass === 'medium') {
    score += 4;
  }

  return { score, matched: Array.from(new Set(matched)) };
}

function rankPresets(
  query: string,
  limit: number,
): Array<{ entry: EzTreePresetEntry; matchedTokens: string[]; candidate: FetcherCandidate }> {
  const scored = EZTREE_PRESETS.map((entry) => {
    const { score, matched } = scorePreset(entry, query);
    return {
      entry,
      matchedTokens: matched,
      candidate: {
        id: entry.id,
        name: entry.presetName,
        source: 'eztree' as const,
        type: 'model' as const,
        license: 'MIT' as const,
        score,
        categories: [...entry.categories],
        tags: [...entry.tags],
        estimatedBytes: entry.estimatedBytes,
      },
    };
  });

  scored.sort((a, b) => b.candidate.score - a.candidate.score || a.entry.id.localeCompare(b.entry.id));
  const positive = scored.filter((s) => s.candidate.score > 0);
  const list = positive.length > 0 ? positive : scored;
  return list.slice(0, Math.max(1, limit));
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexIntToLinearRgba(hex: number | undefined): [number, number, number, number] {
  const n = typeof hex === 'number' && Number.isFinite(hex) ? hex : 0xffffff;
  const r = srgbChannelToLinear(((n >> 16) & 0xff) / 255);
  const g = srgbChannelToLinear(((n >> 8) & 0xff) / 255);
  const b = srgbChannelToLinear((n & 0xff) / 255);
  return [r, g, b, 1.0];
}

interface EzTreeGeoArrays {
  verts: number[];
  normals: number[];
  indices: number[];
  uvs: number[];
}

interface EzTreeInstance {
  options: {
    seed: number;
    bark: {
      type: string;
      tint: number;
      textureScale?: { x: number; y: number };
    };
    leaves: {
      type: string;
      tint: number;
      alphaTest?: number;
    };
  };
  branches: EzTreeGeoArrays;
  leaves: EzTreeGeoArrays;
  loadPreset(name: string): void;
  generate(): void;
}

type EzTreeCtor = new () => EzTreeInstance;

let cachedTreeCtor: EzTreeCtor | null = null;
let cachedAssetsRoot: string | null = null;

function resolveEzTreeAssetsRoot(): string {
  if (cachedAssetsRoot) return cachedAssetsRoot;
  const req = createRequire(import.meta.url);
  const entryPath = req.resolve('@dgreenheck/ez-tree');
  // entryPath is .../node_modules/@dgreenheck/ez-tree/build/ez-tree.(es|umd).js
  const pkgRoot = path.resolve(path.dirname(entryPath), '..');
  cachedAssetsRoot = path.join(pkgRoot, 'src', 'lib', 'assets');
  return cachedAssetsRoot;
}

/**
 * Loads `@dgreenheck/ez-tree` safely in headless Node.js by providing a tiny,
 * scoped DOM `document.createElementNS` guard during module evaluation (since
 * ez-tree's `textures.js` invokes `THREE.TextureLoader.load` on import).
 */
async function loadEzTreeCtor(): Promise<EzTreeCtor> {
  if (cachedTreeCtor) return cachedTreeCtor;

  const g = globalThis as Record<string, unknown>;
  const hadDocument = 'document' in g;
  const prevDocument = g.document;

  if (!hadDocument || !prevDocument) {
    g.document = {
      createElementNS: () => ({
        addEventListener: () => {},
        removeEventListener: () => {},
        setAttribute: () => {},
        style: {},
      }),
    };
  }

  try {
    const mod = (await import('@dgreenheck/ez-tree')) as { Tree: EzTreeCtor };
    cachedTreeCtor = mod.Tree;
    return mod.Tree;
  } finally {
    if (!hadDocument) {
      delete g.document;
    } else {
      g.document = prevDocument;
    }
  }
}

async function packBarkOrmPng(aoPath: string, roughnessPath: string, maxTexPx: number): Promise<Uint8Array> {
  const aoImg = sharp(aoPath)
    .resize(maxTexPx, maxTexPx, { fit: 'inside', withoutEnlargement: true })
    .grayscale();
  const { data: aoData, info } = await aoImg.raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;

  const roughData = await sharp(roughnessPath)
    .resize(w, h, { fit: 'fill' })
    .grayscale()
    .raw()
    .toBuffer();

  // glTF 2.0 ORM channel convention: R = Ambient Occlusion, G = Roughness, B = Metallic (0 for bark)
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    rgb[i * 3] = aoData[i];
    rgb[i * 3 + 1] = roughData[i];
    rgb[i * 3 + 2] = 0;
  }

  const pngBuf = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .png({ compressionLevel: 6 })
    .toBuffer();
  return new Uint8Array(pngBuf);
}

async function loadResizedTextureBuffer(
  filePath: string,
  mime: 'image/jpeg' | 'image/png',
  maxTexPx: number,
): Promise<Uint8Array> {
  let pipeline = sharp(filePath).resize(maxTexPx, maxTexPx, {
    fit: 'inside',
    withoutEnlargement: true,
  });
  pipeline = mime === 'image/png' ? pipeline.png({ compressionLevel: 6 }) : pipeline.jpeg({ quality: 88 });
  const buf = await pipeline.toBuffer();
  return new Uint8Array(buf);
}

/**
 * Generates an EZ-Tree specimen headlessly and serializes it to a standard PBR glTF Binary (.glb)
 * containing indexed `eztree_branches` (PBR bark maps) and `eztree_leaves` (alpha-cutout foliage cards).
 */
export async function buildEzTreeGlb(options: {
  presetName: string;
  seed?: number;
  maxTexPx?: number;
}): Promise<{
  glbBuffer: Uint8Array;
  seedUsed: number;
  barkType: string;
  leafType: string;
  branchTriangles: number;
  leafTriangles: number;
}> {
  const TreeCtor = await loadEzTreeCtor();
  const tree = new TreeCtor();
  tree.loadPreset(options.presetName);
  if (typeof options.seed === 'number' && Number.isFinite(options.seed)) {
    tree.options.seed = Math.floor(options.seed);
    tree.generate();
  }

  const assetsRoot = resolveEzTreeAssetsRoot();
  const barkType = (tree.options.bark?.type || 'oak').toLowerCase();
  const leafType = (tree.options.leaves?.type || 'oak').toLowerCase();
  const maxTexPx = Math.max(256, options.maxTexPx ?? 1024);

  const barkColorPath = path.join(assetsRoot, 'bark', `${barkType}_color_1k.jpg`);
  const barkNormalPath = path.join(assetsRoot, 'bark', `${barkType}_normal_1k.jpg`);
  const barkRoughPath = path.join(assetsRoot, 'bark', `${barkType}_roughness_1k.jpg`);
  const barkAoPath = path.join(assetsRoot, 'bark', `${barkType}_ao_1k.jpg`);
  const leafColorPath = path.join(assetsRoot, 'leaves', `${leafType}_color.png`);

  const [barkColorBytes, barkNormalBytes, barkOrmBytes, leafColorBytes] = await Promise.all([
    loadResizedTextureBuffer(barkColorPath, 'image/jpeg', maxTexPx),
    loadResizedTextureBuffer(barkNormalPath, 'image/jpeg', maxTexPx),
    packBarkOrmPng(barkAoPath, barkRoughPath, maxTexPx),
    loadResizedTextureBuffer(leafColorPath, 'image/png', maxTexPx),
  ]);

  const doc = new Document();
  const buffer = doc.createBuffer('eztree');
  const scene = doc.createScene(options.presetName);

  // 1) Branches & Trunk Mesh (bake textureScale into UVs + flip V to glTF top-left convention)
  const scaleX = tree.options.bark?.textureScale?.x ?? 1;
  const scaleY = tree.options.bark?.textureScale?.y ?? 1;
  const invScaleY = scaleY !== 0 ? 1 / scaleY : 1;
  const rawBranchUvs = tree.branches.uvs;
  const branchUvs = new Float32Array(rawBranchUvs.length);
  for (let i = 0; i < rawBranchUvs.length; i += 2) {
    branchUvs[i] = rawBranchUvs[i] * scaleX;
    branchUvs[i + 1] = 1.0 - rawBranchUvs[i + 1] * invScaleY;
  }

  const barkBaseTex = doc
    .createTexture(`eztree_bark_${barkType}_color`)
    .setMimeType('image/jpeg')
    .setImage(barkColorBytes);
  const barkNormTex = doc
    .createTexture(`eztree_bark_${barkType}_normal`)
    .setMimeType('image/jpeg')
    .setImage(barkNormalBytes);
  const barkOrmTex = doc
    .createTexture(`eztree_bark_${barkType}_orm`)
    .setMimeType('image/png')
    .setImage(barkOrmBytes);

  const barkMat = doc
    .createMaterial('eztree_bark')
    .setBaseColorFactor(hexIntToLinearRgba(tree.options.bark?.tint))
    .setBaseColorTexture(barkBaseTex)
    .setNormalTexture(barkNormTex)
    .setNormalScale(1.15)
    .setMetallicRoughnessTexture(barkOrmTex)
    .setOcclusionTexture(barkOrmTex)
    .setOcclusionStrength(0.95)
    .setMetallicFactor(0.0)
    .setRoughnessFactor(0.94);

  const branchPrim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor('branch_pos').setType('VEC3').setArray(new Float32Array(tree.branches.verts)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor('branch_norm').setType('VEC3').setArray(new Float32Array(tree.branches.normals)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor('branch_uv').setType('VEC2').setArray(branchUvs).setBuffer(buffer))
    .setIndices(doc.createAccessor('branch_idx').setType('SCALAR').setArray(new Uint32Array(tree.branches.indices)).setBuffer(buffer))
    .setMaterial(barkMat);

  const branchMesh = doc.createMesh('eztree_branches').addPrimitive(branchPrim);
  const branchNode = doc.createNode('eztree_branches').setMesh(branchMesh);
  scene.addChild(branchNode);

  // 2) Leaves Cutout Mesh (flip V to glTF top-left convention so stems attach accurately)
  const rawLeafUvs = tree.leaves.uvs;
  const leafUvs = new Float32Array(rawLeafUvs.length);
  for (let i = 0; i < rawLeafUvs.length; i += 2) {
    leafUvs[i] = rawLeafUvs[i];
    leafUvs[i + 1] = 1.0 - rawLeafUvs[i + 1];
  }

  const leafBaseTex = doc
    .createTexture(`eztree_leaves_${leafType}_color`)
    .setMimeType('image/png')
    .setImage(leafColorBytes);

  const leafMat = doc
    .createMaterial('eztree_leaves')
    .setBaseColorFactor(hexIntToLinearRgba(tree.options.leaves?.tint))
    .setBaseColorTexture(leafBaseTex)
    .setAlphaMode('MASK')
    .setAlphaCutoff(tree.options.leaves?.alphaTest ?? 0.5)
    .setDoubleSided(true)
    .setMetallicFactor(0.0)
    .setRoughnessFactor(0.68);

  if (tree.leaves.verts.length > 0 && tree.leaves.indices.length > 0) {
    const leafPrim = doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor('leaf_pos').setType('VEC3').setArray(new Float32Array(tree.leaves.verts)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor('leaf_norm').setType('VEC3').setArray(new Float32Array(tree.leaves.normals)).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', doc.createAccessor('leaf_uv').setType('VEC2').setArray(leafUvs).setBuffer(buffer))
      .setIndices(doc.createAccessor('leaf_idx').setType('SCALAR').setArray(new Uint32Array(tree.leaves.indices)).setBuffer(buffer))
      .setMaterial(leafMat);

    const leafMesh = doc.createMesh('eztree_leaves').addPrimitive(leafPrim);
    const leafNode = doc.createNode('eztree_leaves').setMesh(leafMesh);
    scene.addChild(leafNode);
  }

  const io = new NodeIO();
  const glbBuffer = await io.writeBinary(doc);

  return {
    glbBuffer,
    seedUsed: tree.options.seed,
    barkType,
    leafType,
    branchTriangles: Math.floor(tree.branches.indices.length / 3),
    leafTriangles: Math.floor(tree.leaves.indices.length / 3),
  };
}

export async function searchEzTree(options: FetcherSearchOptions): Promise<FetcherSearchResult> {
  const limit = options.limit ?? 10;
  const ranked = rankPresets(options.query, limit);
  return {
    status: 'OK',
    source: 'eztree',
    type: 'model',
    query: options.query,
    candidates: ranked.map((r) => r.candidate),
  };
}

export async function fetchEzTree(options: ExternalFetchOptions): Promise<FetchResult> {
  const ranked = rankPresets(options.query, 5);
  const top = ranked[0];
  if (!top || top.candidate.score <= 0) {
    return {
      status: 'NO_MATCH',
      source: 'eztree',
      query: options.query,
      type: options.type,
      topCandidates: ranked.map((r) => ({
        id: r.candidate.id,
        name: r.candidate.name,
        score: r.candidate.score,
        matchedTokens: r.matchedTokens,
        categories: r.candidate.categories,
        tags: r.candidate.tags,
      })),
    };
  }

  const preset = top.entry;
  const res = options.res ?? '1k';
  const outDir = path.resolve(options.outDir);
  const profileCfg = options.profile ? QUALITY_PROFILE_CONFIG[options.profile] : undefined;
  const isKtx2 = Boolean(options.ktx2 || options.format === 'ktx2');
  const maxTexForModel = profileCfg
    ? Math.min(resToMaxPx(res), isKtx2 ? profileCfg.maxKtx2Tex : profileCfg.maxTex)
    : resToMaxPx(res);

  const targetHeight = options.height ?? preset.defaultHeightMeters;
  const slugBase = options.name
    ? sanitizeId(options.name)
    : options.seed !== undefined
      ? sanitizeId(`${preset.id}_${Math.floor(options.seed)}`)
      : sanitizeId(preset.id);

  logProgress(
    `generating EZ-Tree "${preset.presetName}" (${preset.id}, height=${targetHeight}m${options.seed !== undefined ? `, seed=${Math.floor(options.seed)}` : ''})...`,
  );

  const built = await buildEzTreeGlb({
    presetName: preset.presetName,
    seed: options.seed,
    maxTexPx: maxTexForModel,
  });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-eztree-'));
  try {
    const rawGlbPath = path.join(tmpDir, `${slugBase}.glb`);
    await fs.writeFile(rawGlbPath, built.glbBuffer);

    // Keep full leaf quad fidelity by default (Meshopt simplifier can drop disconnected leaf quads if forced too low)
    const totalRawTris = built.branchTriangles + built.leafTriangles;
    const effectiveMaxTris = options.maxTris ?? Math.max(totalRawTris, profileCfg?.maxTris ?? 45000);

    const ingestRes = await ingestAsset({
      inputPath: rawGlbPath,
      outDir,
      name: slugBase,
      height: targetHeight,
      maxTris: effectiveMaxTris,
      maxTex: maxTexForModel,
      mood: options.mood,
      nodeName: options.nodeName,
      largestMesh: options.largestMesh,
      unlockBorder: options.unlockBorder,
      source: 'eztree',
      license: 'MIT',
      resolution: res,
      profile: options.profile,
      format: options.format,
      ktx2: options.ktx2,
      codec: options.codec,
    });

    return {
      status: 'OK',
      source: 'eztree',
      query: options.query,
      matchedId: ingestRes.manifest.id,
      manifestPath: ingestRes.manifestPath,
      outputDir: outDir,
      manifest: ingestRes.manifest,
      rawBytes: built.glbBuffer.byteLength,
      beforeTriangles: ingestRes.before.triangles,
      ...(ingestRes.warnings ? { warnings: ingestRes.warnings } : {}),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export const eztreeAdapter: AssetFetcherAdapter = {
  source: 'eztree',
  supportedTypes: ['model'],
  requiredEnvVars: [],
  search: searchEzTree,
  fetch: fetchEzTree,
};
