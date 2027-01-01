import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  Document,
  Logger,
  Node as GltfNode,
  getBounds,
  type Buffer as GltfBuffer,
  type Material as GltfMaterial,
  type NodeIO,
  type Primitive as GltfPrimitive,
} from '@gltf-transform/core';
import { KHRMaterialsEmissiveStrength } from '@gltf-transform/extensions';
import { dedup, mergeDocuments, meshopt, prune, unpartition } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import * as THREE from 'three';
import { runDoctor } from './doctor.js';
import { countDocumentTriangles, createConfiguredIO } from './ingest.js';
import { assertContainedPath } from './security.js';
import type {
  AssetManifest,
  ExportManifestAssetEntry,
  ExportSceneFormat,
  ExportSceneResult,
  QualityProfile,
} from './types.js';
import { CLI_VERSION } from './version.js';

const execFileAsync = promisify(execFile);

export interface ExportSceneOptions {
  /** Root directory of the Stageblock project to export. */
  projectDir: string;
  /** Export target format: `'bundle'` (static deployable folder) or `'glb'` (normalized single GLB). */
  format: ExportSceneFormat;
  /** Destination directory (for `'bundle'`) or `.glb` file path (for `'glb'`). */
  outPath?: string;
  /** Optional explicit path to a declarative `scene.stageblock.json` file (for `'glb'`). */
  sceneSpecPath?: string;
  /** Optional relative/absolute path to built `dist/` folder (for `'bundle'`; default `<projectDir>/dist`). */
  distDir?: string;
  /** When true in `'bundle'` mode, runs `npm run build` automatically if `dist/` does not exist. */
  runBuild?: boolean;
  /** Apply Meshopt compression to exported `.glb` (default: false for maximum DCC/AR compatibility). */
  compress?: boolean;
  /** Optional quality profile passed through to `runDoctor` in `'bundle'` mode. */
  profile?: QualityProfile;
  /** Optional registry directory override passed through to `runDoctor`. */
  registryDir?: string;
}

interface DeclarativeMaterialSpec {
  color?: string | number;
  roughness?: number;
  metalness?: number;
  emissive?: string | number;
  emissiveIntensity?: number;
  opacity?: number;
  doubleSided?: boolean;
  side?: 'front' | 'back' | 'double';
}

interface DeclarativeEntitySpec {
  name?: string;
  id?: string;
  kind?: string;
  type?: string;
  visible?: boolean;
  position?: [number, number, number];
  rotation?: [number, number, number] | [number, number, number, number];
  scale?: number | [number, number, number];
  size?: [number, number, number];
  width?: number;
  height?: number;
  depth?: number;
  radius?: number;
  radiusTop?: number;
  radiusBottom?: number;
  radialSegments?: number;
  segments?: number;
  params?: Record<string, unknown>;
  materialRef?: string;
  material?: string | DeclarativeMaterialSpec;
  manifestUrl?: string;
  glbPath?: string;
  glb?: string;
  url?: string;
  src?: string;
  children?: DeclarativeEntitySpec[];
}

interface DeclarativeSceneSpec {
  version?: number;
  name?: string;
  materials?: Record<string, DeclarativeMaterialSpec>;
  entities?: DeclarativeEntitySpec[];
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function classifyAssetExtension(relPath: string): string {
  const ext = path.extname(relPath).toLowerCase();
  switch (ext) {
    case '.html':
      return 'html';
    case '.js':
    case '.mjs':
      return 'js';
    case '.css':
      return 'css';
    case '.glb':
    case '.gltf':
      return 'glb';
    case '.ktx2':
      return 'ktx2';
    case '.webp':
    case '.png':
    case '.jpg':
    case '.jpeg':
      return 'image';
    case '.hdr':
    case '.exr':
      return 'hdri';
    case '.spz':
    case '.splat':
      return 'splat';
    case '.wasm':
      return 'wasm';
    case '.json':
      return 'json';
    default:
      return 'other';
  }
}

async function copyDirectoryRecursive(srcDir: string, dstDir: string): Promise<void> {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.stageblock' || entry.isSymbolicLink()) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, dstPath);
    }
  }
}

async function walkFilesSorted(rootDir: string): Promise<string[]> {
  const results: string[] = [];
  async function walk(cur: string, relPrefix: string): Promise<void> {
    const entries = await fs.readdir(cur, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        results.push(rel);
      }
    }
  }
  await walk(rootDir, '');
  return results;
}

function numOr(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function vec3From(val: unknown): [number, number, number] | null {
  if (!Array.isArray(val) || val.length < 3) return null;
  const x = Number(val[0]);
  const y = Number(val[1]);
  const z = Number(val[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function parseColorFactor(colorVal: string | number | undefined, opacity = 1): [number, number, number, number] {
  const alpha = Math.max(0, Math.min(1, Number.isFinite(opacity) ? opacity : 1));
  if (colorVal === undefined) return [0.78, 0.78, 0.78, alpha];
  try {
    const c = new THREE.Color(colorVal);
    return [c.r, c.g, c.b, alpha];
  } catch {
    return [0.78, 0.78, 0.78, alpha];
  }
}

function threeGeometryToGltfPrimitive(
  doc: Document,
  buffer: GltfBuffer,
  geometry: THREE.BufferGeometry,
  material: GltfMaterial,
): GltfPrimitive {
  try {
    const posAttr = geometry.getAttribute('position');
    if (!posAttr) {
      throw new Error('Procedural geometry is missing POSITION attribute.');
    }
    const posArray = new Float32Array(posAttr.array.length);
    posArray.set(posAttr.array as Float32Array);
    const posAcc = doc.createAccessor().setType('VEC3').setArray(posArray).setBuffer(buffer);

    const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setMaterial(material);

    if (!geometry.getAttribute('normal')) {
      geometry.computeVertexNormals();
    }
    const normAttr = geometry.getAttribute('normal');
    if (normAttr) {
      const normArray = new Float32Array(normAttr.array.length);
      normArray.set(normAttr.array as Float32Array);
      const normAcc = doc.createAccessor().setType('VEC3').setArray(normArray).setBuffer(buffer);
      prim.setAttribute('NORMAL', normAcc);
    }

    const uvAttr = geometry.getAttribute('uv');
    if (uvAttr) {
      const uvArray = new Float32Array(uvAttr.array.length);
      uvArray.set(uvAttr.array as Float32Array);
      const uvAcc = doc.createAccessor().setType('VEC2').setArray(uvArray).setBuffer(buffer);
      prim.setAttribute('TEXCOORD_0', uvAcc);
    }

    const indexAttr = geometry.getIndex();
    if (indexAttr) {
      const maxIndex = posAttr.count - 1;
      const idxArray =
        maxIndex <= 65535
          ? new Uint16Array(indexAttr.array.length)
          : new Uint32Array(indexAttr.array.length);
      idxArray.set(indexAttr.array as ArrayLike<number>);
      const idxAcc = doc.createAccessor().setType('SCALAR').setArray(idxArray).setBuffer(buffer);
      prim.setIndices(idxAcc);
    }

    return prim;
  } finally {
    geometry.dispose();
  }
}

function applyTransformToNode(node: GltfNode, ent: DeclarativeEntitySpec): void {
  const pos = vec3From(ent.position);
  if (pos) {
    node.setTranslation(pos);
  }
  if (Array.isArray(ent.rotation)) {
    if (ent.rotation.length === 4) {
      const q = ent.rotation.map(Number) as [number, number, number, number];
      if (q.every(Number.isFinite)) {
        node.setRotation(q);
      }
    } else if (ent.rotation.length >= 3) {
      const rx = Number(ent.rotation[0]);
      const ry = Number(ent.rotation[1]);
      const rz = Number(ent.rotation[2]);
      if (Number.isFinite(rx) && Number.isFinite(ry) && Number.isFinite(rz)) {
        const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
        node.setRotation([quat.x, quat.y, quat.z, quat.w]);
      }
    }
  }
  if (typeof ent.scale === 'number' && Number.isFinite(ent.scale)) {
    node.setScale([ent.scale, ent.scale, ent.scale]);
  } else {
    const sc = vec3From(ent.scale);
    if (sc) {
      node.setScale(sc);
    }
  }
}

async function resolveGlbReference(
  ref: string,
  searchRoots: string[],
): Promise<string | null> {
  const cleanRef = ref.trim().replace(/^\/+/, '');
  const candidates: string[] = [];
  if (path.isAbsolute(ref)) {
    candidates.push(ref);
  }
  for (const root of searchRoots) {
    candidates.push(path.resolve(root, cleanRef));
    candidates.push(path.resolve(root, ref));
  }

  for (const cand of candidates) {
    if (!(await pathExists(cand))) continue;
    if (cand.toLowerCase().endsWith('.manifest.json')) {
      try {
        const manifest = JSON.parse(await fs.readFile(cand, 'utf8')) as AssetManifest;
        if (manifest.files?.glb) {
          const glbPath = path.resolve(path.dirname(cand), manifest.files.glb);
          if (await pathExists(glbPath)) return glbPath;
        }
      } catch {
        // continue searching
      }
    } else if (cand.toLowerCase().endsWith('.glb') || cand.toLowerCase().endsWith('.gltf')) {
      return cand;
    }
  }
  return null;
}

async function mergeGlbIntoParentNode(
  io: NodeIO,
  targetDoc: Document,
  parentNode: GltfNode,
  glbPath: string,
): Promise<void> {
  const srcDoc = await io.read(glbPath);
  const scenesBefore = new Set(targetDoc.getRoot().listScenes());
  mergeDocuments(targetDoc, srcDoc);

  const addedScenes = targetDoc.getRoot().listScenes().filter((s) => !scenesBefore.has(s));
  for (const mergedScene of addedScenes) {
    for (const child of [...mergedScene.listChildren()]) {
      mergedScene.removeChild(child);
      parentNode.addChild(child);
    }
    mergedScene.dispose();
  }
}

function buildProceduralGeometry(ent: DeclarativeEntitySpec): THREE.BufferGeometry | null {
  const kind = (ent.kind ?? ent.type ?? '').toLowerCase();
  const params = ent.params ?? {};
  const sizeVec = vec3From(ent.size) ?? vec3From(params.size);

  if (
    kind === 'box' ||
    kind === 'beveled-box' ||
    kind === 'beam' ||
    kind === 'molding' ||
    kind === 'arch'
  ) {
    const w = numOr(ent.width ?? params.width ?? (kind === 'beam' ? params.length : undefined), sizeVec ? sizeVec[0] : 1);
    const h = numOr(ent.height ?? params.height, sizeVec ? sizeVec[1] : 1);
    const d = numOr(ent.depth ?? params.depth ?? params.thickness, sizeVec ? sizeVec[2] : 1);
    return new THREE.BoxGeometry(Math.max(0.01, w), Math.max(0.01, h), Math.max(0.01, d));
  }

  if (kind === 'column') {
    const baseRadius = numOr(ent.radius ?? params.radius, 0.28);
    const rTop = numOr(ent.radiusTop ?? params.radiusTop, baseRadius * 0.88);
    const rBot = numOr(ent.radiusBottom ?? params.radiusBottom, baseRadius);
    const h = Math.max(0.01, numOr(ent.height ?? params.height, sizeVec ? sizeVec[1] : 4));
    const segs = Math.max(
      6,
      Math.round(numOr(ent.radialSegments ?? ent.segments ?? params.radialSegments ?? params.segments, 24)),
    );
    const geo = new THREE.CylinderGeometry(Math.max(0.001, rTop), Math.max(0.001, rBot), h, segs);
    geo.translate(0, h / 2, 0);
    return geo;
  }

  if (kind === 'cylinder' || kind === 'pillar') {
    const baseRadius = numOr(ent.radius ?? params.radius, 0.5);
    const rTop = numOr(ent.radiusTop ?? params.radiusTop, baseRadius);
    const rBot = numOr(ent.radiusBottom ?? params.radiusBottom, baseRadius);
    const h = numOr(ent.height ?? params.height, sizeVec ? sizeVec[1] : 1);
    const segs = Math.max(
      6,
      Math.round(numOr(ent.radialSegments ?? ent.segments ?? params.radialSegments ?? params.segments, 24)),
    );
    return new THREE.CylinderGeometry(Math.max(0.001, rTop), Math.max(0.001, rBot), Math.max(0.01, h), segs);
  }

  if (kind === 'sphere' || kind === 'rock' || kind === 'orb') {
    const r = numOr(ent.radius ?? params.radius, sizeVec ? sizeVec[0] * 0.5 : 0.5);
    const segs = Math.max(8, Math.round(numOr(ent.segments ?? params.segments, 20)));
    return new THREE.SphereGeometry(Math.max(0.01, r), segs, Math.max(6, Math.round(segs * 0.75)));
  }

  if (kind === 'wall') {
    const w = Math.max(0.2, numOr(ent.width ?? params.width, sizeVec ? sizeVec[0] : 6));
    const h = Math.max(0.2, numOr(ent.height ?? params.height, sizeVec ? sizeVec[1] : 3.2));
    const t = Math.max(0.04, numOr(ent.depth ?? params.depth ?? params.thickness, sizeVec ? sizeVec[2] : 0.25));
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(w / 2, h);
    shape.lineTo(-w / 2, h);
    shape.closePath();
    const openings = Array.isArray(params.openings) ? (params.openings as Array<Record<string, unknown>>) : [];
    for (const op of openings) {
      const ow = Math.min(Math.max(Number(op.width ?? 1.2), 0.15), w - 0.12);
      const oy = THREE.MathUtils.clamp(Number(op.y ?? (op.kind === 'door' ? 0.002 : 0.95)), 0.002, Math.max(0.002, h - 0.2));
      const oh = Math.min(Math.max(Number(op.height ?? 1.4), 0.15), h - oy - 0.05);
      const ox = THREE.MathUtils.clamp(Number(op.x ?? 0), -w / 2 + ow / 2 + 0.04, w / 2 - ow / 2 - 0.04);
      const hole = new THREE.Path();
      hole.moveTo(ox - ow / 2, oy);
      hole.lineTo(ox + ow / 2, oy);
      hole.lineTo(ox + ow / 2, oy + oh);
      hole.lineTo(ox - ow / 2, oy + oh);
      hole.closePath();
      shape.holes.push(hole);
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
    geo.translate(0, 0, -t / 2);
    geo.computeVertexNormals();
    return geo;
  }

  if (kind === 'staircase') {
    const w = Math.max(0.4, numOr(ent.width ?? params.width, sizeVec ? sizeVec[0] : 1.2));
    const h = Math.max(0.3, numOr(ent.height ?? params.height, sizeVec ? sizeVec[1] : 2.4));
    const steps = Math.max(2, Math.min(60, Math.round(numOr(params.steps, Math.ceil(h / 0.18)))));
    const run = Math.max(numOr(params.run, h * 1.45), steps * 0.22);
    const rise = h / steps;
    const tread = run / steps;
    // Extrude step side-profile along X so the staircase is a single watertight BufferGeometry
    const profile = new THREE.Shape();
    profile.moveTo(0, 0);
    profile.lineTo(run, 0);
    profile.lineTo(run, h);
    for (let i = steps - 1; i >= 0; i--) {
      profile.lineTo(i * tread, (i + 1) * rise);
      profile.lineTo(i * tread, i * rise);
    }
    profile.closePath();
    const geo = new THREE.ExtrudeGeometry(profile, { depth: w, bevelEnabled: false });
    // Rotate so profile X -> +Z (run), profile Y -> +Y (rise), extrude Z -> X (width centered)
    geo.translate(0, 0, -w / 2);
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }

  if (kind === 'roof') {
    const oh = Math.max(0, numOr(params.overhang, 0.35));
    const w = Math.max(0.4, numOr(ent.width ?? params.width, sizeVec ? sizeVec[0] : 6)) + oh * 2;
    const d = Math.max(0.4, numOr(ent.depth ?? params.depth, sizeVec ? sizeVec[2] : 8)) + oh * 2;
    const h = Math.max(0.15, numOr(ent.height ?? params.height, sizeVec ? sizeVec[1] : 2.0));
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    geo.translate(0, 0, -d / 2);
    geo.computeVertexNormals();
    return geo;
  }

  if (kind === 'pipe') {
    const rawPts = Array.isArray(params.points)
      ? (params.points as unknown[])
          .filter((pt): pt is [number, number, number] => Array.isArray(pt) && pt.length >= 3)
          .map((pt) => new THREE.Vector3(Number(pt[0]), Number(pt[1]), Number(pt[2])))
      : [new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 0, 0)];
    const radius = Math.max(0.005, numOr(ent.radius ?? params.radius, 0.05));
    const pts = rawPts.length >= 2 ? rawPts : [new THREE.Vector3(), new THREE.Vector3(1, 0, 0)];
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(curve, Math.max(8, pts.length * 10), radius, 10, false);
  }

  if (kind === 'area-light') {
    const w = Math.max(0.05, numOr(ent.width ?? params.width, 2.4));
    const h = Math.max(0.05, numOr(ent.height ?? params.height, 1.2));
    return new THREE.BoxGeometry(w, h, 0.04);
  }

  if (kind === 'plane' || kind === 'floor' || kind === 'ground') {
    const w = numOr(ent.width ?? params.width, sizeVec ? sizeVec[0] : 10);
    const d = numOr(ent.depth ?? params.depth, sizeVec ? sizeVec[2] : 10);
    const geom = new THREE.PlaneGeometry(Math.max(0.01, w), Math.max(0.01, d));
    geom.rotateX(-Math.PI / 2);
    return geom;
  }

  return null;
}

async function exportBundleFormat(
  options: ExportSceneOptions,
  projectDir: string,
): Promise<ExportSceneResult> {
  const distDir = path.resolve(projectDir, options.distDir ?? 'dist');
  const outPath = path.resolve(options.outPath ?? path.join(projectDir, 'export', 'bundle'));

  const relOutFromDist = path.relative(distDir, outPath);
  if (
    distDir === outPath ||
    (relOutFromDist && !relOutFromDist.startsWith('..') && !path.isAbsolute(relOutFromDist))
  ) {
    throw new Error(
      `Export output path "${outPath}" cannot be inside the source dist directory "${distDir}".`,
    );
  }

  if (!(await pathExists(distDir))) {
    if (options.runBuild) {
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      await execFileAsync(npmCmd, ['run', 'build'], { cwd: projectDir });
    }
    if (!(await pathExists(distDir))) {
      throw new Error(
        `Built dist directory not found at "${distDir}". Run "npm run build" in "${projectDir}" first or pass runBuild: true.`,
      );
    }
  }

  await fs.rm(outPath, { recursive: true, force: true });
  await copyDirectoryRecursive(distDir, outPath);

  const doctor = await runDoctor({
    dir: projectDir,
    profile: options.profile,
    registryDir: options.registryDir,
  });

  const relFiles = (await walkFilesSorted(outPath)).filter((rel) => rel !== 'export-manifest.json');
  const assets: ExportManifestAssetEntry[] = [];
  let totalBytes = 0;
  let totalGzipBytes = 0;

  for (const rel of relFiles) {
    const full = path.join(outPath, ...rel.split('/'));
    const raw = await fs.readFile(full);
    const gz = zlib.gzipSync(raw, { level: 6 });
    totalBytes += raw.byteLength;
    totalGzipBytes += gz.byteLength;
    assets.push({
      path: rel,
      bytes: raw.byteLength,
      gzipBytes: gz.byteLength,
      type: classifyAssetExtension(rel),
    });
  }

  const warnings: string[] = [];
  const hasIndexHtml = relFiles.includes('index.html');
  if (!hasIndexHtml) {
    warnings.push('Exported bundle does not contain an index.html entry file at the root.');
  }
  for (const check of doctor.checks) {
    if (check.status !== 'pass') {
      warnings.push(`[doctor:${check.id}] ${check.message}`);
    }
  }

  const manifestPath = path.join(outPath, 'export-manifest.json');
  const exportManifest = {
    version: 1,
    format: 'bundle' as const,
    cliVersion: CLI_VERSION,
    exportedAt: new Date().toISOString(),
    projectDir,
    entryHtml: hasIndexHtml ? 'index.html' : null,
    totalBytes,
    totalGzipBytes,
    fileCount: assets.length,
    doctorStatus: doctor.status,
    assetBudget: {
      profile: doctor.profile,
      totalMB: doctor.assets.totalMB,
      budgetMB: doctor.assets.budgetMB,
    },
    assets,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
  await fs.writeFile(manifestPath, JSON.stringify(exportManifest, null, 2) + '\n', 'utf8');

  const status: ExportSceneResult['status'] =
    doctor.status === 'ERROR' || warnings.length > 0 ? 'WARN' : 'OK';

  return {
    status,
    format: 'bundle',
    projectDir,
    outPath,
    manifestPath,
    totalBytes,
    fileCount: assets.length,
    assets,
    doctor,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

async function exportGlbFormat(
  options: ExportSceneOptions,
  projectDir: string,
): Promise<ExportSceneResult> {
  let outPath = path.resolve(options.outPath ?? path.join(projectDir, 'export', 'scene.glb'));
  if (!outPath.toLowerCase().endsWith('.glb')) {
    outPath = path.join(outPath, 'scene.glb');
  }

  // Locate declarative scene.stageblock.json if provided or present in standard project paths
  let resolvedSpecPath: string | null = null;
  if (options.sceneSpecPath) {
    const explicit = path.resolve(projectDir, options.sceneSpecPath);
    if (!(await pathExists(explicit))) {
      throw new Error(`Scene spec file not found: "${explicit}"`);
    }
    resolvedSpecPath = explicit;
  } else {
    const candidates = [
      path.join(projectDir, 'scene.stageblock.json'),
      path.join(projectDir, 'public', 'scene.stageblock.json'),
      path.join(projectDir, 'src', 'scene.stageblock.json'),
    ];
    for (const c of candidates) {
      if (await pathExists(c)) {
        resolvedSpecPath = c;
        break;
      }
    }
  }

  const io = await createConfiguredIO();
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.SILENT));
  const mainBuffer = doc.createBuffer('main');
  const rootScene = doc.createScene('stageblock_scene');
  doc.getRoot().setDefaultScene(rootScene);

  const warnings: string[] = [];
  const materialCache = new Map<string, GltfMaterial>();

  const getOrCreateMaterial = (
    key: string,
    spec?: DeclarativeMaterialSpec,
  ): GltfMaterial => {
    const cached = materialCache.get(key);
    if (cached) return cached;
    const mat = doc.createMaterial(key);
    const opacity = numOr(spec?.opacity, 1);
    mat.setBaseColorFactor(parseColorFactor(spec?.color, opacity));
    mat.setRoughnessFactor(Math.max(0.04, Math.min(1, numOr(spec?.roughness, 0.65))));
    mat.setMetallicFactor(Math.max(0, Math.min(1, numOr(spec?.metalness, 0.0))));
    if (spec?.emissive !== undefined) {
      const [er, eg, eb] = parseColorFactor(spec.emissive, 1);
      const strength = Math.max(0, numOr(spec.emissiveIntensity, 1));
      if (strength > 1) {
        mat.setEmissiveFactor([er, eg, eb]);
        const emissiveExt = doc.createExtension(KHRMaterialsEmissiveStrength);
        const emissiveStrength = emissiveExt.createEmissiveStrength().setEmissiveStrength(strength);
        mat.setExtension('KHR_materials_emissive_strength', emissiveStrength);
      } else {
        mat.setEmissiveFactor([er * strength, eg * strength, eb * strength]);
      }
    }
    if (opacity < 0.999) {
      mat.setAlphaMode('BLEND');
    }
    if (spec?.doubleSided || spec?.side === 'double') {
      mat.setDoubleSided(true);
    }
    materialCache.set(key, mat);
    return mat;
  };

  if (resolvedSpecPath) {
    const spec = JSON.parse(await fs.readFile(resolvedSpecPath, 'utf8')) as DeclarativeSceneSpec;
    const specDir = path.dirname(resolvedSpecPath);
    const searchRoots = [
      specDir,
      projectDir,
      path.join(projectDir, 'public'),
      path.join(projectDir, 'public', 'assets'),
    ];
    const specMaterials = spec.materials ?? {};

    const resolveEntityMaterial = (ent: DeclarativeEntitySpec, fallbackName: string): GltfMaterial => {
      if (typeof ent.materialRef === 'string' && ent.materialRef.trim()) {
        const refKey = ent.materialRef.trim();
        return getOrCreateMaterial(refKey, specMaterials[refKey]);
      }
      if (typeof ent.material === 'string' && ent.material.trim()) {
        const refKey = ent.material.trim();
        return getOrCreateMaterial(refKey, specMaterials[refKey]);
      }
      if (ent.material && typeof ent.material === 'object') {
        return getOrCreateMaterial(`${fallbackName}_mat`, ent.material);
      }
      return getOrCreateMaterial('stageblock_default');
    };

    let autoIdx = 0;
    const addEntity = async (
      ent: DeclarativeEntitySpec,
      parent: GltfNode | null,
    ): Promise<void> => {
      if (ent.visible === false) return;
      autoIdx++;
      const nodeName = ent.name || ent.id || `entity_${autoIdx}`;
      const node = doc.createNode(nodeName);
      applyTransformToNode(node, ent);

      const kind = (ent.kind ?? ent.type ?? '').toLowerCase();
      const paramManifestUrl =
        typeof ent.params?.manifestUrl === 'string' ? ent.params.manifestUrl : undefined;
      const paramGlb =
        typeof ent.params?.glbPath === 'string'
          ? ent.params.glbPath
          : typeof ent.params?.url === 'string'
            ? ent.params.url
            : undefined;
      const glbRef =
        ent.glbPath ?? ent.glb ?? ent.manifestUrl ?? ent.url ?? ent.src ?? paramManifestUrl ?? paramGlb;

      if (kind === 'model' || kind === 'glb' || (!kind && glbRef)) {
        if (!glbRef) {
          warnings.push(`Skipped model entity "${nodeName}" because no manifestUrl/glbPath was provided.`);
        } else {
          const resolvedGlb = await resolveGlbReference(glbRef, searchRoots);
          if (!resolvedGlb) {
            warnings.push(`Referenced GLB asset "${glbRef}" for entity "${nodeName}" was not found.`);
          } else {
            await mergeGlbIntoParentNode(io, doc, node, resolvedGlb);
          }
        }
      } else if (kind === 'group') {
        // container node; children added below
      } else {
        const geom = buildProceduralGeometry(ent);
        if (geom) {
          const mat = resolveEntityMaterial(ent, nodeName);
          const prim = threeGeometryToGltfPrimitive(doc, mainBuffer, geom, mat);
          const mesh = doc.createMesh(nodeName).addPrimitive(prim);
          node.setMesh(mesh);
        } else if (kind && kind !== 'splat') {
          warnings.push(`Entity "${nodeName}" uses unsupported static GLB kind "${kind}"; exported as empty transform node.`);
        }
      }

      if (Array.isArray(ent.children)) {
        for (const child of ent.children) {
          await addEntity(child, node);
        }
      }

      if (parent) {
        parent.addChild(node);
      } else {
        rootScene.addChild(node);
      }
    };

    for (const ent of spec.entities ?? []) {
      await addEntity(ent, null);
    }
  } else {
    // Fallback: collect all .glb assets under public/assets/
    const assetsDir = path.join(projectDir, 'public', 'assets');
    const glbFiles: string[] = [];
    if (await pathExists(assetsDir)) {
      const allFiles = await walkFilesSorted(assetsDir);
      for (const rel of allFiles) {
        if (rel.toLowerCase().endsWith('.glb')) {
          glbFiles.push(path.join(assetsDir, ...rel.split('/')));
        }
      }
    }

    if (glbFiles.length === 0) {
      throw new Error(
        `No scene.stageblock.json or public/assets/**/*.glb files found in "${projectDir}" for GLB export.`,
      );
    }

    for (const glbFile of glbFiles) {
      const stem = path.basename(glbFile, path.extname(glbFile));
      const wrapper = doc.createNode(stem);
      await mergeGlbIntoParentNode(io, doc, wrapper, glbFile);
      rootScene.addChild(wrapper);
    }
  }

  // Normalize buffers (single binary buffer required by GLB), deduplicate, and prune unused resources
  await doc.transform(unpartition(), dedup(), prune());

  if (options.compress) {
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  }

  // Count mesh nodes and triangles in the finalized GLB
  let meshCount = 0;
  rootScene.traverse((n) => {
    const mesh = n.getMesh();
    if (mesh && mesh.listPrimitives().length > 0) {
      meshCount++;
    }
  });
  const triangles = countDocumentTriangles(doc);

  // Sanity-check computed scene bounds (non-fatal warning if scene is completely empty)
  const bounds = getBounds(rootScene);
  if (meshCount === 0 || !Number.isFinite(bounds.min[0])) {
    warnings.push('Exported GLB contains 0 mesh primitives.');
  }

  const bin = await io.writeBinary(doc);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, bin);

  return {
    status: warnings.length > 0 ? 'WARN' : 'OK',
    format: 'glb',
    projectDir,
    outPath,
    totalBytes: bin.byteLength,
    fileCount: 1,
    meshCount,
    triangles,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

async function exportHtmlFormat(
  options: ExportSceneOptions,
  projectDir: string,
): Promise<ExportSceneResult> {
  const outPath = path.resolve(options.outPath ?? path.join(projectDir, 'dist', 'stageblock-standalone.html'));
  const distDir = path.resolve(projectDir, options.distDir ?? 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');

  const resolveSpecCandidate = async (): Promise<string | null> => {
    if (options.sceneSpecPath) {
      const fromProject = path.resolve(projectDir, options.sceneSpecPath);
      if (await pathExists(fromProject)) return fromProject;
      const fromCwd = path.resolve(options.sceneSpecPath);
      if (await pathExists(fromCwd)) return fromCwd;
      return fromProject;
    }
    const defaults = [
      path.join(projectDir, 'scene.stageblock.json'),
      path.join(projectDir, 'public', 'scene.stageblock.json'),
      path.join(projectDir, 'src', 'scene.stageblock.json'),
    ];
    for (const candidate of defaults) {
      if (await pathExists(candidate)) return candidate;
    }
    return null;
  };

  const specCandidate = await resolveSpecCandidate();

  let html: string;
  const warnings: string[] = [];

  if (!options.sceneSpecPath && (await pathExists(indexHtmlPath))) {
    // Inline built CSS and JS assets from dist/ into a single self-contained HTML bundle
    let raw = await fs.readFile(indexHtmlPath, 'utf8');
    // Inline <link ... rel="stylesheet" ... href="..."> regardless of attribute order
    const linkRe = /<link\b[^>]*\/?>/gi;
    const linkMatches = [...raw.matchAll(linkRe)];
    for (const m of linkMatches) {
      const tag = m[0];
      if (!/\brel=["']stylesheet["']/i.test(tag)) continue;
      const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(tag);
      if (!hrefMatch) continue;
      const rawHref = hrefMatch[1].trim();
      if (/^(?:https?:|data:|\/\/)/i.test(rawHref)) continue;
      const href = rawHref.replace(/^\.\//, '').replace(/^\//, '');
      const assetPath = await assertContainedPath(distDir, path.resolve(distDir, href), {
        allowEqual: false,
        label: 'Export HTML stylesheet asset',
      });
      if (await pathExists(assetPath)) {
        const css = (await fs.readFile(assetPath, 'utf8')).replace(/<\/style>/gi, '<\\/style>');
        // Replacer function avoids String.prototype.replace interpreting $& / $' / $$ in minified bundles
        raw = raw.replace(tag, () => `<style>\n${css}\n</style>`);
      }
    }
    // Inline <script type="module" ... src="..."></script>
    const scriptRe = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/gi;
    const scriptMatches = [...raw.matchAll(scriptRe)];
    for (const m of scriptMatches) {
      const rawSrc = m[1].trim();
      if (/^(?:https?:|data:|\/\/)/i.test(rawSrc)) continue;
      const src = rawSrc.replace(/^\.\//, '').replace(/^\//, '');
      const assetPath = await assertContainedPath(distDir, path.resolve(distDir, src), {
        allowEqual: false,
        label: 'Export HTML script asset',
      });
      if (await pathExists(assetPath)) {
        const js = (await fs.readFile(assetPath, 'utf8')).replace(/<\/script>/gi, '<\\/script>');
        // Replacer function avoids String.prototype.replace expanding `$&` in minified Rollup/Vite bundles
        raw = raw.replace(m[0], () => `<script type="module">\n${js}\n</script>`);
      }
    }
    html = raw;
  } else if (specCandidate && (await pathExists(specCandidate))) {
    // Standalone zero-build HTML viewer embedding declarative scene.stageblock.json
    const specJson = await fs.readFile(specCandidate, 'utf8');
    const safeJson = specJson.replace(/<\/script>/gi, '<\\/script>');
    html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Stageblock Standalone Scene</title>
  <style>html,body,#app{margin:0;width:100%;height:100%;overflow:hidden;background:#0d1117;font-family:system-ui,sans-serif;}</style>
  <script type="importmap">
  {"imports":{"three":"https://unpkg.com/three@0.174.0/build/three.module.js","three/addons/":"https://unpkg.com/three@0.174.0/examples/jsm/"}}
  </script>
</head>
<body>
  <div id="app"></div>
  <script id="stageblock-scene-spec" type="application/json">${safeJson}</script>
  <script type="module">
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
    import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
    RectAreaLightUniformsLib.init();
    const spec = JSON.parse(document.getElementById('stageblock-scene-spec').textContent || '{}');
    const app = document.getElementById('app');
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = spec.stage?.exposure ?? 1.05;
    app.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(spec.stage?.background ?? '#141a24');
    const camera = new THREE.PerspectiveCamera(spec.camera?.fov ?? 42, window.innerWidth / window.innerHeight, 0.1, 500);
    if (Array.isArray(spec.camera?.position)) camera.position.set(...spec.camera.position);
    else camera.position.set(8, 5, 10);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    if (Array.isArray(spec.camera?.target)) { controls.target.set(...spec.camera.target); controls.update(); }
    scene.add(new THREE.HemisphereLight(0xbcd6ff, 0x2d2a26, 0.9));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    sun.position.set(10, 16, 12);
    scene.add(sun);
    const matMap = new Map();
    function makeMat(m) {
      if (typeof m === 'string' && matMap.has(m)) return matMap.get(m);
      const src = m && typeof m === 'object' ? m : {};
      const side = src.side === 'double' ? THREE.DoubleSide : src.side === 'back' ? THREE.BackSide : THREE.FrontSide;
      const opacity = typeof src.opacity === 'number' ? src.opacity : 1;
      const matOpts = {
        color: src.color ?? '#8b95a5',
        roughness: src.roughness ?? 0.68,
        metalness: src.metalness ?? 0.08,
        side,
        opacity,
        transparent: Boolean(src.transparent || opacity < 0.999),
      };
      if (src.emissive !== undefined) {
        matOpts.emissive = new THREE.Color(src.emissive);
        matOpts.emissiveIntensity = typeof src.emissiveIntensity === 'number' ? src.emissiveIntensity : 1;
      }
      return new THREE.MeshStandardMaterial(matOpts);
    }
    for (const [k, m] of Object.entries(spec.materials || {})) {
      matMap.set(k, makeMat(m));
    }
    function buildEntityObj(e) {
      const p = e.params || {};
      const matRef = e.materialRef ?? (typeof e.material === 'string' ? e.material : undefined);
      const mat = matRef && matMap.has(matRef) ? matMap.get(matRef) : makeMat(e.material);
      let obj;
      if (e.kind === 'group') {
        obj = new THREE.Group();
      } else if (e.kind === 'area-light') {
        const g = new THREE.Group();
        const w = p.width ?? e.width ?? 2.4, h = p.height ?? e.height ?? 1.2;
        const col = new THREE.Color(p.color ?? '#fff4e6');
        g.add(new THREE.RectAreaLight(col, p.intensity ?? 4.5, w, h));
        if (p.showPanel !== false) {
          const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: '#111', emissive: col, emissiveIntensity: p.panelEmissiveIntensity ?? 2.4, side: THREE.DoubleSide }));
          panel.rotation.y = Math.PI; panel.position.z = 0.008;
          g.add(panel);
        }
        obj = g;
      } else if (e.kind === 'wall') {
        const w = p.width ?? e.width ?? 6, h = p.height ?? e.height ?? 3.2, t = p.thickness ?? p.depth ?? e.depth ?? 0.25;
        const s = new THREE.Shape();
        s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.closePath();
        for (const op of (p.openings || [])) {
          const ow = Math.min(Math.max(Number(op.width ?? 1.2), 0.15), Math.max(0.15, w - 0.12));
          const oy = Math.min(Math.max(0.002, Number(op.y ?? (op.kind === 'door' ? 0.002 : 0.95))), Math.max(0.002, h - 0.2));
          const oh = Math.min(Math.max(Number(op.height ?? 1.4), 0.15), Math.max(0.15, h - oy - 0.05));
          const maxOx = Math.max(0, w / 2 - ow / 2 - 0.06);
          const ox = Math.max(-maxOx, Math.min(maxOx, Number(op.x ?? 0)));
          const hole = new THREE.Path();
          hole.moveTo(ox - ow / 2, oy); hole.lineTo(ox + ow / 2, oy); hole.lineTo(ox + ow / 2, oy + oh); hole.lineTo(ox - ow / 2, oy + oh); hole.closePath();
          s.holes.push(hole);
        }
        const geo = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
        geo.translate(0, 0, -t / 2);
        obj = new THREE.Mesh(geo, mat);
      } else if (e.kind === 'staircase') {
        const g = new THREE.Group();
        const w = p.width ?? e.width ?? 1.2, h = p.height ?? e.height ?? 2.4;
        const steps = Math.max(2, Math.round(p.steps ?? Math.ceil(h / 0.18)));
        const run = p.run ?? h * 1.45, rise = h / steps, tread = run / steps;
        for (let i = 0; i < steps; i++) {
          const sh = (i + 1) * rise;
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, sh, tread + 0.01), mat);
          m.position.set(0, sh / 2, (i + 0.5) * tread);
          g.add(m);
        }
        obj = g;
      } else if (e.kind === 'column') {
        const h = p.height ?? e.height ?? 4, r = p.radius ?? e.radius ?? 0.28;
        const geo = new THREE.CylinderGeometry(r * 0.88, r, h, 24);
        geo.translate(0, h / 2, 0);
        obj = new THREE.Mesh(geo, mat);
      } else if (e.kind === 'roof') {
        const oh = p.overhang ?? 0.35;
        const w = (p.width ?? e.width ?? 6) + oh * 2, d = (p.depth ?? e.depth ?? 8) + oh * 2, h = p.height ?? e.height ?? 2;
        const s = new THREE.Shape();
        s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
        const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
        geo.translate(0, 0, -d / 2);
        obj = new THREE.Mesh(geo, mat);
      } else if (e.kind === 'pipe') {
        const rawPts = Array.isArray(p.points) && p.points.length >= 2 ? p.points : [[0, 0, 0], [2, 0, 0]];
        const pts = rawPts.map((v) => new THREE.Vector3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0));
        const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 10), p.radius ?? e.radius ?? 0.05, 10, false);
        obj = new THREE.Mesh(geo, mat);
      } else {
        const sz = Array.isArray(p.size) ? p.size : Array.isArray(e.size) ? e.size : null;
        let geo;
        if (e.kind === 'sphere') geo = new THREE.SphereGeometry(p.radius ?? e.radius ?? 0.6, 24, 18);
        else if (e.kind === 'cylinder') geo = new THREE.CylinderGeometry(p.radiusTop ?? p.radius ?? e.radius ?? 0.5, p.radiusBottom ?? p.radius ?? e.radius ?? 0.5, p.height ?? e.height ?? 1.5, 24);
        else if (e.kind === 'plane') { geo = new THREE.PlaneGeometry(sz?.[0] ?? p.width ?? e.width ?? 20, sz?.[2] ?? sz?.[1] ?? p.depth ?? e.depth ?? 20); geo.rotateX(-Math.PI / 2); }
        else geo = new THREE.BoxGeometry(sz?.[0] ?? p.width ?? e.width ?? 1, sz?.[1] ?? p.height ?? e.height ?? 1, sz?.[2] ?? p.depth ?? e.depth ?? 1);
        obj = new THREE.Mesh(geo, mat);
      }
      if (e.name) obj.name = e.name;
      if (Array.isArray(e.position)) obj.position.set(e.position[0] ?? 0, e.position[1] ?? 0, e.position[2] ?? 0);
      if (Array.isArray(e.rotation)) {
        if (e.rotation.length === 4) obj.quaternion.set(e.rotation[0], e.rotation[1], e.rotation[2], e.rotation[3]);
        else obj.rotation.set(e.rotation[0] ?? 0, e.rotation[1] ?? 0, e.rotation[2] ?? 0);
      }
      if (typeof e.scale === 'number') obj.scale.setScalar(e.scale);
      else if (Array.isArray(e.scale)) obj.scale.set(e.scale[0] ?? 1, e.scale[1] ?? 1, e.scale[2] ?? 1);
      if (typeof e.visible === 'boolean') obj.visible = e.visible;
      if (Array.isArray(e.children)) {
        for (const ch of e.children) obj.add(buildEntityObj(ch));
      }
      return obj;
    }
    for (const e of (spec.entities || [])) {
      scene.add(buildEntityObj(e));
    }
    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
    (function loop() { requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); })();
  </script>
</body>
</html>
`;
  } else {
    throw new Error(
      `No built dist/index.html or scene.stageblock.json found in "${projectDir}" for standalone HTML export.`,
    );
  }

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, html, 'utf8');
  const bytes = Buffer.byteLength(html, 'utf8');

  return {
    status: warnings.length > 0 ? 'WARN' : 'OK',
    format: 'html',
    projectDir,
    outPath,
    totalBytes: bytes,
    fileCount: 1,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

async function exportReactFormat(
  options: ExportSceneOptions,
  projectDir: string,
): Promise<ExportSceneResult> {
  const outPath = path.resolve(options.outPath ?? path.join(projectDir, 'src', 'StageblockScene.tsx'));
  let blocksRel = 'src/stageblock';
  try {
    const cfgRaw = await fs.readFile(path.join(projectDir, 'stageblock.json'), 'utf8');
    const cfg = JSON.parse(cfgRaw) as { blocksDir?: string };
    if (typeof cfg.blocksDir === 'string' && cfg.blocksDir.trim()) {
      blocksRel = cfg.blocksDir.trim();
    }
  } catch {
    // default to src/stageblock
  }
  const absBlocksDir = path.resolve(projectDir, blocksRel);
  let importPath = path.relative(path.dirname(outPath), absBlocksDir).split(path.sep).join('/');
  if (!importPath.startsWith('.')) {
    importPath = `./${importPath}`;
  }

  const componentSrc = `import React, { useEffect, useRef } from 'react';
import {
  buildSceneFromSpec,
  applyScenePatch,
  attachDirectorStudio,
  type BuiltSceneHandle,
  type ScenePatch,
  type StageblockSceneSpec,
  type StudioPatchSnapshot,
} from '${importPath}';

export interface StageblockSceneProps {
  /** Declarative Stageblock scene spec object. */
  spec: StageblockSceneSpec;
  /** Optional live ScenePatch applied reactively whenever it changes. */
  patch?: ScenePatch | null;
  /** Enable interactive in-browser Director Studio overlay (Ctrl+Shift+S). */
  studio?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onReady?: (handle: BuiltSceneHandle) => void;
  onStudioPatchChange?: (patch: StudioPatchSnapshot) => void;
}

/**
 * Drop-in React wrapper generated by Stageblock CLI (\`stageblock export --format react\`).
 * Handles full WebGL/WebGPU lifecycle, live declarative patching, Director Studio co-editing,
 * and strict GPU resource disposal on unmount.
 */
export const StageblockScene: React.FC<StageblockSceneProps> = ({
  spec,
  patch,
  studio = false,
  className,
  style,
  onReady,
  onStudioPatchChange,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<BuiltSceneHandle | null>(null);
  const patchRef = useRef<ScenePatch | null | undefined>(patch);
  patchRef.current = patch;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let cancelled = false;
    let studioHandle: ReturnType<typeof attachDirectorStudio> | null = null;

    void buildSceneFromSpec(spec, { container: el }).then((built) => {
      if (cancelled) {
        built.dispose();
        return;
      }
      handleRef.current = built;
      if (patchRef.current) {
        applyScenePatch(built, patchRef.current);
      }
      if (studio) {
        studioHandle = attachDirectorStudio(built.stage, {
          open: true,
          onPatchChange: onStudioPatchChange,
        });
      }
      built.stage.start();
      onReady?.(built);
    });

    return () => {
      cancelled = true;
      studioHandle?.dispose();
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [spec, studio]);

  useEffect(() => {
    if (patch && handleRef.current) {
      applyScenePatch(handleRef.current, patch);
    }
  }, [patch]);

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden', ...style }}
    />
  );
};

export default StageblockScene;
`;

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, componentSrc, 'utf8');
  const bytes = Buffer.byteLength(componentSrc, 'utf8');

  return {
    status: 'OK',
    format: 'react',
    projectDir,
    outPath,
    totalBytes: bytes,
    fileCount: 1,
  };
}

/**
 * Exports a Stageblock project as a static deployable `'bundle'`, consolidated `'glb'`,
 * single-file standalone `'html'`, or drop-in `'react'` TypeScript component.
 */
export async function exportProject(options: ExportSceneOptions): Promise<ExportSceneResult> {
  const projectDir = path.resolve(options.projectDir);
  if (options.format === 'bundle') {
    return await exportBundleFormat(options, projectDir);
  }
  if (options.format === 'glb') {
    return await exportGlbFormat(options, projectDir);
  }
  if (options.format === 'html') {
    return await exportHtmlFormat(options, projectDir);
  }
  if (options.format === 'react') {
    return await exportReactFormat(options, projectDir);
  }
  throw new Error(
    `Unsupported export format "${String(options.format)}". Expected "bundle", "glb", "html", or "react".`,
  );
}
