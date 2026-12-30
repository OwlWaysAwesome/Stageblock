import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const REGISTRY_DIR = path.join(REPO_ROOT, 'registry', 'blocks');

async function resolveThreeDir(): Promise<string> {
  const candidates = [
    path.join(REPO_ROOT, 'packages', 'layout', 'node_modules', 'three'),
    path.join(REPO_ROOT, 'node_modules', 'three'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'package.json'));
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(`Could not locate three package in: ${candidates.join(', ')}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ThreeNs = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ModNs = any;

function rewriteRelativeImportsToMjs(jsCode: string): string {
  return jsCode
    .replace(/(from\s+['"])(\.\/[^'"]+?)(?<!\.m?js)(['"])/g, '$1$2.mjs$3')
    .replace(/(import\s+['"])(\.\/[^'"]+?)(?<!\.m?js)(['"])/g, '$1$2.mjs$3');
}

function assertPositiveWinding(geo: ModNs, label: string, THREE: ThreeNs): void {
  assert.ok(geo && geo.isBufferGeometry, `${label}: not a BufferGeometry`);
  const idx = geo.getIndex();
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  assert.ok(idx && idx.count > 0, `${label}: expected non-empty indexed geometry`);
  assert.ok(pos && pos.count > 0, `${label}: empty position attribute`);
  assert.ok(norm && norm.count === pos.count, `${label}: missing/mismatched normal attribute`);
  assert.ok(uv && uv.count === pos.count, `${label}: missing/mismatched uv attribute`);

  for (const [attrName, attr] of [
    ['position', pos],
    ['normal', norm],
    ['uv', uv],
  ] as const) {
    for (let i = 0; i < attr.array.length; i++) {
      assert.ok(
        Number.isFinite(attr.array[i]),
        `${label}: non-finite value in ${attrName}[${i}]`,
      );
    }
  }

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const avgN = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();
  let checked = 0;

  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    const b = idx.getX(i + 1);
    const c = idx.getX(i + 2);
    p0.fromBufferAttribute(pos, a);
    p1.fromBufferAttribute(pos, b);
    p2.fromBufferAttribute(pos, c);
    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    faceN.crossVectors(e1, e2);
    if (faceN.lengthSq() <= 1e-12) continue;

    avgN.fromBufferAttribute(norm, a);
    nb.fromBufferAttribute(norm, b);
    nc.fromBufferAttribute(norm, c);
    avgN.add(nb).add(nc);
    if (avgN.lengthSq() <= 1e-10) continue;

    checked++;
    const dot = faceN.dot(avgN);
    assert.ok(
      dot > 0,
      `${label}: inverted triangle winding at tri ${i / 3} (dot=${dot})`,
    );
  }
  assert.ok(checked > 0, `${label}: no non-degenerate triangles checked`);
}

function makeStandardMockShader(): {
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
} {
  return {
    uniforms: {},
    vertexShader: [
      '#include <common>',
      'void main() {',
      '#include <beginnormal_vertex>',
      '#include <begin_vertex>',
      '#include <worldpos_vertex>',
      '#include <project_vertex>',
      '}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>',
      'void main() {',
      '#include <color_fragment>',
      '#include <map_fragment>',
      '#include <roughnessmap_fragment>',
      '#include <normal_fragment_maps>',
      '#include <aomap_fragment>',
      '#include <lights_fragment_end>',
      '#include <opaque_fragment>',
      '#include <fog_fragment>',
      '}',
    ].join('\n'),
  };
}

function buildMinimalSpzV2WithSh1(count: number): Uint8Array {
  const shDegree = 1;
  const shDim = 3; // SH1 has 3 basis bands * RGB = 9 bytes/splat
  const fractionalBits = 12;
  const scale = 1 << fractionalBits;
  const totalBytes =
    16 + count * 9 + count + count * 3 + count * 3 + count * 3 + count * shDim * 3;
  const buf = new Uint8Array(totalBytes);
  const dv = new DataView(buf.buffer);

  dv.setUint32(0, 0x5053474e, true); // "NGSP"
  dv.setUint32(4, 2, true); // v2
  dv.setUint32(8, count, true);
  dv.setUint8(12, shDegree);
  dv.setUint8(13, fractionalBits);

  let off = 16;
  // positions (3 x 24-bit signed little-endian per splat)
  for (let i = 0; i < count; i++) {
    const coords = [i * 0.5, 0.25, -i * 0.5];
    for (let a = 0; a < 3; a++) {
      const fixed = Math.round(coords[a] * scale);
      buf[off++] = fixed & 0xff;
      buf[off++] = (fixed >> 8) & 0xff;
      buf[off++] = (fixed >> 16) & 0xff;
    }
  }
  // alphas
  for (let i = 0; i < count; i++) buf[off++] = 240;
  // colors
  for (let i = 0; i < count * 3; i++) buf[off++] = 160;
  // scales
  for (let i = 0; i < count * 3; i++) buf[off++] = 140;
  // rotations (v2: 3 bytes)
  for (let i = 0; i < count * 3; i++) buf[off++] = 128;
  // SH1 coeffs (9 bytes per splat)
  for (let i = 0; i < count * shDim * 3; i++) {
    buf[off++] = i % 2 === 0 ? 192 : 64; // +0.5 and -0.5
  }

  return buf;
}

function createMinimalDomShim() {
  class MockStyle {
    [k: string]: string;
    cssText = '';
  }

  class MockElement {
    tagName: string;
    children: MockElement[] = [];
    parentElement: MockElement | null = null;
    style: MockStyle = new MockStyle();
    attributes = new Map<string, string>();
    listeners = new Map<string, Array<(e: unknown) => void>>();
    textContent = '';
    innerHTML = '';
    value = '';
    type = '';
    checked = false;
    min = '';
    max = '';
    step = '';
    placeholder = '';
    title = '';
    className = '';
    id = '';
    disabled = false;
    dataset: Record<string, string> = {};

    constructor(tagName: string) {
      this.tagName = tagName.toUpperCase();
    }

    appendChild(child: MockElement): MockElement {
      if (child.parentElement) {
        child.parentElement.removeChild(child);
      }
      child.parentElement = this;
      this.children.push(child);
      return child;
    }

    removeChild(child: MockElement): MockElement {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    }

    remove(): void {
      if (this.parentElement) {
        this.parentElement.removeChild(this);
      }
    }

    replaceChildren(...nodes: MockElement[]): void {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }

    setAttribute(k: string, v: string): void {
      this.attributes.set(k, String(v));
    }

    getAttribute(k: string): string | null {
      return this.attributes.get(k) ?? null;
    }

    addEventListener(ev: string, fn: (e: unknown) => void): void {
      const list = this.listeners.get(ev) ?? [];
      list.push(fn);
      this.listeners.set(ev, list);
    }

    removeEventListener(ev: string, fn: (e: unknown) => void): void {
      const list = this.listeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }

    dispatchEvent(ev: { type?: string }): boolean {
      const list = this.listeners.get(ev.type ?? '') ?? [];
      for (const fn of list) fn(ev);
      return true;
    }

    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
    }

    select(): void {}
  }

  const body = new MockElement('body');
  const documentShim = {
    body,
    documentElement: new MockElement('html'),
    createElement: (tag: string) => new MockElement(tag),
    execCommand: () => true,
  };
  const windowListeners = new Map<string, Array<(e: unknown) => void>>();
  const windowShim: Record<string, unknown> = {
    location: { search: '', href: 'http://localhost:4173/' },
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 1,
    getComputedStyle: () => ({ position: 'relative' }),
    addEventListener(ev: string, fn: (e: unknown) => void) {
      const list = windowListeners.get(ev) ?? [];
      list.push(fn);
      windowListeners.set(ev, list);
    },
    removeEventListener(ev: string, fn: (e: unknown) => void) {
      const list = windowListeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  return { MockElement, body, documentShim, windowShim };
}

describe('Stageblock v3.0 registry blocks suite', () => {
  let tmpDir = '';
  let THREE: ThreeNs;
  let shaderHookMod: ModNs;
  let foliageMod: ModNs;
  let weatheringMod: ModNs;
  let materialsMod: ModNs;
  let terrainMod: ModNs;
  let webgpuMod: ModNs;
  let splatsMod: ModNs;
  let sceneMod: ModNs;
  let lensMod: ModNs;
  let audioMod: ModNs;
  let sequencerMod: ModNs;
  let worldMod: ModNs;
  let tilesMod: ModNs;
  let probesMod: ModNs;
  let waterMod: ModNs;
  let viewerMod: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-v30-blocks-'));
    const threeSrcDir = await resolveThreeDir();
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
    await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'stageblock-v30-blocks-harness', private: true, type: 'module' }) + '\n',
      'utf8',
    );

    const entries = await fs.readdir(REGISTRY_DIR, { withFileTypes: true });
    const tsFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
      .map((e) => e.name)
      .sort();

    for (const file of tsFiles) {
      const source = await fs.readFile(path.join(REGISTRY_DIR, file), 'utf8');
      const transpiled = ts.transpileModule(source, {
        fileName: file,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          strict: true,
        },
      });
      const diagErrors = (transpiled.diagnostics ?? []).filter(
        (d) => d.category === ts.DiagnosticCategory.Error,
      );
      assert.equal(diagErrors.length, 0, `${file}: TS diagnostics: ${JSON.stringify(diagErrors)}`);
      const mjsName = file.replace(/\.ts$/, '.mjs');
      await fs.writeFile(
        path.join(tmpDir, mjsName),
        rewriteRelativeImportsToMjs(transpiled.outputText),
        'utf8',
      );
    }

    THREE = await import(
      pathToFileURL(path.join(tmpDir, 'node_modules', 'three', 'build', 'three.module.js')).href
    );
    const loadBlock = (name: string) =>
      import(pathToFileURL(path.join(tmpDir, `${name}.mjs`)).href);

    [
      shaderHookMod,
      foliageMod,
      weatheringMod,
      materialsMod,
      terrainMod,
      webgpuMod,
      splatsMod,
      sceneMod,
      lensMod,
      audioMod,
      sequencerMod,
      worldMod,
      tilesMod,
      probesMod,
      waterMod,
      viewerMod,
    ] = await Promise.all([
      loadBlock('shaderHook'),
      loadBlock('foliage'),
      loadBlock('weathering'),
      loadBlock('materials'),
      loadBlock('terrain'),
      loadBlock('webgpu'),
      loadBlock('splats'),
      loadBlock('scene'),
      loadBlock('lens'),
      loadBlock('audio'),
      loadBlock('sequencer'),
      loadBlock('world'),
      loadBlock('tiles'),
      loadBlock('probes'),
      loadBlock('water'),
      loadBlock('viewer'),
    ]);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('shaderHook.ts chains foliage, weathering, materials, terrain, and sky hooks in any order without clobbering', () => {
    // 1. Deduplication & cache key prefixing
    const baseMat = new THREE.MeshStandardMaterial({ color: '#c8c0b4' });
    let callsA = 0;
    let callsB = 0;
    shaderHookMod.appendShaderHook(baseMat, 'hook_a', (shader: ModNs) => {
      callsA++;
      shader.uniforms.uHookA = { value: 1 };
    });
    shaderHookMod.appendShaderHook(baseMat, 'hook_a', () => {
      callsA += 100; // Must be deduplicated
    });
    shaderHookMod.appendShaderHook(baseMat, 'hook_b', (shader: ModNs) => {
      callsB++;
      shader.uniforms.uHookB = { value: 2 };
    });
    assert.equal(shaderHookMod.hasShaderHook(baseMat), true);
    assert.equal(shaderHookMod.hasShaderHook(baseMat, 'hook_a'), true);
    assert.equal(shaderHookMod.hasShaderHook(baseMat, 'hook_b'), true);
    assert.equal(shaderHookMod.hasShaderHook(baseMat, 'missing'), false);

    const mockShader = makeStandardMockShader();
    baseMat.onBeforeCompile(mockShader, {} as ModNs);
    assert.equal(callsA, 1, 'Repeated cacheTag must be deduplicated');
    assert.equal(callsB, 1, 'Second chained hook must execute');
    assert.ok(baseMat.customProgramCacheKey().includes('stageblock:hook_a'));
    assert.ok(baseMat.customProgramCacheKey().includes('stageblock:hook_b'));
    baseMat.dispose();

    // 2. Forward & reverse order composition: weathering + materials SSS + foliage + sky mist
    for (const order of ['forward', 'reverse'] as const) {
      const mat = new THREE.MeshPhysicalMaterial({ color: '#8ab060', roughness: 0.65 });
      const leafMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      leafMesh.name = 'canopy_leaves';

      const applySkyMistSim = () =>
        shaderHookMod.appendShaderHook(mat, 'sky_mist_v1', (shader: ModNs) => {
          shader.uniforms.uSbMistMaxOpacity = { value: 0.45 };
          shader.vertexShader = shader.vertexShader.replace(
            '#include <common>',
            '#include <common>\nvarying vec3 vSbMistWorldPos;',
          );
        });
      const applyWeather = () =>
        weatheringMod.applySurfaceWeathering(mat, {
          macroVariation: { scale: 0.5, strength: 0.15 },
          groundContactAo: { groundY: 0, height: 0.5, strength: 0.4 },
        });
      const applySss = () => materialsMod.applySubsurfaceWrap(mat, { strength: 0.5 });
      const applyFoliage = () => foliageMod.upgradeTreeMaterials(leafMesh, { windStrength: 0.12 });

      if (order === 'forward') {
        applyWeather();
        applySss();
        applyFoliage();
        applySkyMistSim();
      } else {
        applySkyMistSim();
        applyFoliage();
        applySss();
        applyWeather();
      }

      const sh = makeStandardMockShader();
      mat.onBeforeCompile(sh, {} as ModNs);
      const key = mat.customProgramCacheKey();
      assert.ok(key.includes('stageblock:'), `${order}: expected stageblock-prefixed cache key`);
      assert.ok(key.includes('sky_mist_v1'), `${order}: sky mist key lost`);
      assert.ok(sh.vertexShader.includes('vSbMistWorldPos'), `${order}: sky mist vertex hook lost`);
      assert.ok(
        (mat.userData.__stageblockShaderHooks as string[]).length >= 3,
        `${order}: expected all composed hooks tracked in userData.__stageblockShaderHooks`,
      );
      mat.dispose();
      leafMesh.geometry.dispose();
    }

    // 3. Foliage grass + terrain register hooks cleanly via shaderHook
    const grass = foliageMod.createProceduralGrassField({
      instances: [new THREE.Matrix4()],
      bladesPerClump: 4,
      segments: 2,
    });
    assert.equal(shaderHookMod.hasShaderHook(grass.mesh.material), true);
    grass.dispose();

    const terrain = terrainMod.createTerrain({ size: [20, 20], segments: [8, 8] });
    assert.equal(shaderHookMod.hasShaderHook(terrain.material), true);
    terrain.dispose();
  });

  it('webgpu.ts exposes expanded TSL weathering options and createTslPostProcessing cleanly', async () => {
    assert.equal(typeof webgpuMod.createTslPbrMaterial, 'function');
    assert.equal(typeof webgpuMod.createTslPostProcessing, 'function');
    assert.equal(webgpuMod.isWebGpuBrowserApiAvailable(), false);

    const tslRes = await webgpuMod.createTslPbrMaterial({
      color: '#b8b2a6',
      roughness: 0.72,
      slopeTint: '#4f6d3e',
      triplanar: { scale: 0.5, sharpness: 4.0 },
      heightBand: { minY: 0, maxY: 1.4, color: '#3b352c', roughness: 0.25 },
      macroVariation: { scale: 0.35, strength: 0.2 },
      groundContactAo: { groundY: 0, height: 0.6, strength: 0.45 },
      edgeWear: { strength: 0.2, roughnessReduction: 0.12 },
      rainStreaks: { strength: 0.18, scale: 1.2 },
      sunBleach: { strength: 0.15 },
      aerialMist: { startDist: 40, endDist: 180, maxOpacity: 0.45, color: '#c4d2e4' },
    });
    assert.ok(tslRes.material && tslRes.material.isMaterial, 'expected a valid Three Material');
    assert.ok(tslRes.uniforms && tslRes.uniforms.baseColor, 'expected TSL uniforms map');
    assert.ok(Array.isArray(tslRes.features) && tslRes.features.length >= 6, 'expected active TSL weathering features');
    tslRes.setWeatheringStrength(0.6);
    tslRes.dispose();

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const mockRenderer = {
      render() {},
      renderAsync: async () => {},
    };
    const post = await webgpuMod.createTslPostProcessing(mockRenderer, scene, cam, {
      exposure: 1.1,
      vignette: 0.18,
      bloom: { enabled: true, strength: 0.25, threshold: 1.0, radius: 0.5 },
      grading: { saturation: 1.05, contrast: 1.04 },
    });
    assert.ok(post && typeof post.render === 'function' && typeof post.dispose === 'function');
    assert.ok(Array.isArray(post.stages) && post.stages.includes('pass'));
    post.setExposure(1.05);
    post.setVignette(0.15);
    post.setBloomStrength(0.2);
    post.dispose();
  });

  it('splats.ts decodes SPZ SH1 coefficients and handles sync/async worker fallback cleanly', async () => {
    const spzBytes = buildMinimalSpzV2WithSh1(6);
    const decoded = await splatsMod.decodeSpzBuffer(spzBytes);
    assert.equal(decoded.count, 6);
    assert.equal(decoded.shDegree, 1);
    assert.ok(decoded.shCoeffs instanceof Float32Array);
    assert.equal(decoded.shCoeffs.length, 6 * 9);
    assert.ok(Math.abs(decoded.shCoeffs[0] - 0.5) < 0.02);
    assert.ok(Math.abs(decoded.shCoeffs[1] + 0.5) < 0.02);

    // Dot-splat has shDegree 0
    const dotBuf = new Uint8Array(32 * 2);
    const dotDecoded = splatsMod.decodeDotSplatBuffer(dotBuf);
    assert.equal(dotDecoded.count, 2);
    assert.equal(dotDecoded.shDegree, 0);

    // SH1 GaussianSplat compiles vertex shader with SH1 evaluation & falls back safely to sync sort in Node
    const splatSh1 = splatsMod.createGaussianSplat(decoded, { asyncSort: true });
    assert.equal(splatSh1.count, 6);
    assert.ok(
      splatSh1.material.vertexShader.includes('tSh1') ||
        splatSh1.material.uniforms.tSh1?.value,
      'Expected SH1 texture binding for shDegree >= 1',
    );
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    cam.position.set(0, 1, 5);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const sorted = splatSh1.update(cam, true);
    assert.equal(sorted, true, 'Deterministic forced sort must run synchronously');
    splatSh1.dispose();

    // SH0 splat has zero SH1 texture overhead
    const splatSh0 = splatsMod.createGaussianSplat(dotDecoded, { asyncSort: false });
    assert.ok(!splatSh0.material.uniforms.tSh1?.value, 'SH0 splat should not allocate SH1 texture');
    splatSh0.dispose();
  });

  it('scene.ts builds, patches, serializes declarative specs and guards missing WebGPU stage methods', async () => {
    const spec = {
      version: 1 as const,
      name: 'v30-unit-courtyard',
      stage: { quality: 'balanced' as const, exposure: 1.0, bloom: true, bloomStrength: 0.2 },
      sky: { time: 0.72, clouds: { enabled: true, coverage: 0.4 } },
      terrain: { size: [30, 30] as [number, number], segments: [12, 12] as [number, number], maxHeight: 2, seed: 9 },
      water: { mode: 'open-sea' as const, waterLevel: -0.4, size: [30, 30] as [number, number] },
      materials: {
        stone: { recipe: 'weathered-concrete' as const, color: '#cbc4b8', roughness: 0.78 },
        metal: { color: '#8e7348', roughness: 0.35, metalness: 0.85 },
      },
      entities: [
        {
          name: 'plinth',
          kind: 'beveled-box' as const,
          materialRef: 'stone',
          role: 'support' as const,
          params: { width: 4, height: 0.5, depth: 4, bevel: 0.02 },
          placement: { groundY: 0 },
        },
        {
          name: 'hero_arch',
          kind: 'arch' as const,
          materialRef: 'stone',
          role: 'hero' as const,
          params: { style: 'semicircular', span: 2.0, height: 2.8 },
          placement: { on: { target: 'plinth', x: 0, z: 0 } },
        },
        {
          name: 'trim',
          kind: 'molding' as const,
          materialRef: 'stone',
          params: { profile: 'cornice', length: 2.0 },
          placement: { align: { target: 'plinth', side: 'front' as const, margin: 0.05 } },
        },
        {
          name: 'girder',
          kind: 'beam' as const,
          materialRef: 'metal',
          position: [2.5, 1, 0] as [number, number, number],
          params: { profile: 'i-beam', length: 2.2 },
        },
        {
          name: 'boulder',
          kind: 'rock' as const,
          materialRef: 'stone',
          params: { style: 'boulder', radius: 0.6, seed: 5 },
          placement: { embed: { target: 'terrain', depth: 0.1, x: -4, z: 3 } },
        },
        {
          name: 'tree_01',
          kind: 'tree' as const,
          position: [5, 0, -4] as [number, number, number],
          params: { style: 'oak', seed: 3, height: 4.5 },
          placement: { on: 'terrain' },
        },
        {
          name: 'props_group',
          kind: 'group' as const,
          position: [-2, 0, -2] as [number, number, number],
          children: [
            { name: 'crate', kind: 'box' as const, params: { size: [1, 1, 1] } },
            { name: 'pillar', kind: 'cylinder' as const, position: [1.5, 0.5, 0] as [number, number, number], params: { radius: 0.2, height: 1 } },
            { name: 'finial', kind: 'sphere' as const, position: [0, 1.2, 0] as [number, number, number], materialRef: 'metal', params: { radius: 0.25 } },
          ],
        },
      ],
      camera: {
        position: [7, 4, 9] as [number, number, number],
        target: [0, 1.4, 0] as [number, number, number],
        fov: 40,
      },
    };

    const built = await sceneMod.buildSceneFromSpec(spec);
    built.stage.scene.updateMatrixWorld(true);
    const plinthBox = new THREE.Box3().setFromObject(built.entities.get('plinth'));
    const archBox = new THREE.Box3().setFromObject(built.entities.get('hero_arch'));
    assert.ok(Math.abs(plinthBox.min.y) < 1e-3, 'plinth should sit at groundY = 0');
    assert.ok(
      Math.abs(archBox.min.y - plinthBox.max.y) < 0.02,
      'hero_arch should ground cleanly onto plinth top',
    );

    const patchRes = sceneMod.applyScenePatch(built, {
      stage: { exposure: 1.25, bloomStrength: 0.35, lut: 'kodak-warm', lutIntensity: 0.6, optical: { vignette: 0.2 } },
      sky: { time: 0.35 },
      camera: { position: [9, 5, 11], target: [0, 1.5, 0], fov: 36 },
      materials: { metal: { color: '#d4af37', roughness: 0.2 } },
      entities: { girder: { position: [3, 1.5, -1], visible: false, scale: 1.25 } },
    });
    assert.equal(patchRes.warnings.length, 0);
    assert.ok(Math.abs(built.stage.renderer.toneMappingExposure - 1.25) < 1e-4);
    assert.ok(Math.abs(built.sky.getTime() - 0.35) < 1e-4);
    assert.equal(built.entities.get('girder').visible, false);

    const serialized = sceneMod.serializeSceneSpec(built);
    const roundTripped = JSON.parse(JSON.stringify(serialized));
    assert.equal(roundTripped.version, 1);
    assert.ok(Math.abs(roundTripped.stage.exposure - 1.25) < 1e-3);
    assert.ok(Math.abs(roundTripped.sky.time - 0.35) < 1e-3);
    assert.equal(roundTripped.camera.fov, 36);
    assert.equal(roundTripped.materials.metal.color, '#d4af37');
    built.dispose();

    // WebGPU-style stage handle without WebGL-specific setLut/setDof*/setGtaoEnabled/gradePass
    const webgpuLikeStage = {
      renderer: { toneMappingExposure: 1.0, dispose() {} },
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 200),
      onTick: () => () => {},
      start() {},
      pause() {},
      dispose() {},
    };
    const wgBuilt = await sceneMod.buildSceneFromSpec(
      { version: 1, entities: [{ name: 'cube', kind: 'box' }] },
      { stage: webgpuLikeStage },
    );
    const wgPatch = sceneMod.applyScenePatch(wgBuilt, {
      stage: {
        exposure: 1.15,
        lut: 'kodak-warm',
        optical: { vignette: 0.2 },
        dof: { enabled: true, focusDistance: 5 },
        gtao: true,
      },
    });
    assert.ok(wgPatch.applied.includes('stage.exposure'));
    assert.ok(wgPatch.warnings.some((w: string) => w.includes('setLut')));
    assert.ok(wgPatch.warnings.some((w: string) => w.includes('optical')));
    assert.ok(wgPatch.warnings.some((w: string) => w.includes('setDofEnabled')));
    assert.ok(wgPatch.warnings.some((w: string) => w.includes('setGtaoEnabled')));
    wgBuilt.dispose();
  });

  it('lens.ts runs SAT OBB overlap checks, blueprint validation, G-buffer modes, and Studio mount/teardown', () => {
    // 1. SAT OBB overlap vs AABB false positives on 45-deg rotated parallel walls
    const wallGeo = new THREE.BoxGeometry(6, 2, 0.4);
    wallGeo.computeBoundingBox();
    const wallA = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial());
    const wallB = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial());
    wallA.rotation.y = Math.PI / 4;
    wallB.rotation.y = Math.PI / 4;
    wallA.position.set(0, 1, 0);
    // For rotation.y = +45deg, local +X (6m length) is (+cos,0,-sin) and local +Z (0.4m thickness) is (+sin,0,+cos).
    // Offset perpendicular to wall normal by 0.9m (> 0.4m thickness, while AABBs still overlap!).
    wallB.position.set(0.9 * Math.SQRT1_2, 1, 0.9 * Math.SQRT1_2);
    wallA.updateMatrixWorld(true);
    wallB.updateMatrixWorld(true);

    const aabbA = new THREE.Box3().setFromObject(wallA);
    const aabbB = new THREE.Box3().setFromObject(wallB);
    assert.equal(aabbA.intersectsBox(aabbB), true, 'AABBs should overlap on diagonal walls');
    const obbSep = lensMod.computeObbOverlapDepth(
      lensMod.extractOrientedBox(wallGeo.boundingBox, wallA.matrixWorld),
      lensMod.extractOrientedBox(wallGeo.boundingBox, wallB.matrixWorld),
    );
    assert.equal(obbSep, 0, 'SAT OBB check must report 0 overlap for separated rotated walls');

    // Move wallB perpendicular by 0.2m so the 0.4m thick walls intersect by ~0.2m
    wallB.position.set(0.2 * Math.SQRT1_2, 1, 0.2 * Math.SQRT1_2);
    wallB.updateMatrixWorld(true);
    const obbHit = lensMod.computeObbOverlapDepth(
      lensMod.extractOrientedBox(wallGeo.boundingBox, wallA.matrixWorld),
      lensMod.extractOrientedBox(wallGeo.boundingBox, wallB.matrixWorld),
    );
    assert.ok(obbHit > 0.15, `Expected positive OBB overlap depth, got ${obbHit}`);
    wallGeo.dispose();
    wallA.material.dispose();
    wallB.material.dispose();

    // 2. attachDirectorLens with minimal mock DOM & mock StageHandle
    const { MockElement, body, documentShim, windowShim } = createMinimalDomShim();
    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).window = windowShim;
    (globalThis as Record<string, unknown>).document = documentShim;

    try {
      const container = new MockElement('div');
      const canvas = new MockElement('canvas');
      container.appendChild(canvas);
      body.appendChild(container);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 100);
      camera.position.set(0, 3, 10);
      camera.lookAt(0, 1, 0);
      camera.updateMatrixWorld();

      const heroGroup = new THREE.Group();
      heroGroup.name = 'pavilion_hero';
      heroGroup.userData.stageblock = { role: 'hero' };
      const stoneMat = new THREE.MeshStandardMaterial({ name: 'limestone_block', color: '#cfc8bc', roughness: 0.75 });
      const colLeft = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.0, 0.6), stoneMat);
      colLeft.name = 'pillar_left';
      colLeft.position.set(-2.0, 1.5, 0);
      const colRight = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.0, 0.6), stoneMat);
      colRight.name = 'pillar_right';
      colRight.position.set(2.0, 1.5, 0);
      heroGroup.add(colLeft, colRight);
      scene.add(heroGroup);
      scene.updateMatrixWorld(true);

      let activeRenderOverride: ((dt: number, elapsed: number) => void) | null = null;
      let skyTime = 0.72;
      const mockStage = {
        scene,
        camera,
        renderer: {
          domElement: canvas,
          toneMapping: THREE.AgXToneMapping,
          toneMappingExposure: 1.0,
          clippingPlanes: [],
          getSize: (out: ModNs) => out.set(800, 600),
          getPixelRatio: () => 1,
          getRenderTarget: () => null,
          setRenderTarget() {},
          setViewport() {},
          setScissor() {},
          setScissorTest() {},
          getClearColor: (c: ModNs) => c.set('#000000'),
          getClearAlpha: () => 1,
          setClearColor() {},
          clear() {},
          render() {},
        },
        bloomPass: { strength: 0.2, threshold: 1.1, radius: 0.45, texture: null },
        gradePass: {
          uniforms: { uExposure: { value: 1.0 }, uBloomStrength: { value: 0.2 } },
          setBloom() {},
          setOpticalOptions() {},
        },
        stats: {
          drawCalls: 2,
          triangles: 24,
          passes: 2,
          geometries: 1,
          textures: 0,
          programs: 1,
          rafFrameMs: 16,
          cpuRenderMs: 2,
          gpuRenderMs: null,
          pixelRatio: 1,
          avgFps: 60,
          p5Fps: 60,
        },
        setLut() {},
        setLutIntensity() {},
        renderHero() {},
        renderFrame() {},
        onTick: () => () => {},
        setRenderOverride(fn: ((dt: number, elapsed: number) => void) | null) {
          activeRenderOverride = fn;
        },
        setCameraOverride() {},
      };

      const lens = lensMod.attachDirectorLens(mockStage, {
        heroRoot: heroGroup,
        defaultMode: null,
        sky: {
          getTime: () => skyTime,
          setTime: (t: number) => {
            skyTime = t;
          },
        },
      });

      // Default `/` view MUST emit zero overlay DOM elements
      assert.equal(container.children.length, 1, 'Default / view must remain 100% chrome-free');
      assert.equal(lens.getMode(), null);

      // Blueprint validation (pass + fail)
      const bpPass = lens.validateBlueprint({
        subject: 'Symmetric Pavilion',
        realWorldDimensionsMeters: { width: 4.6, height: 3.0 },
        tolerancePct: 15,
        componentCounts: { pillar: 2 },
        symmetry: { axis: 'x', maxOffsetRatio: 0.1 },
        requiredMaterials: ['limestone'],
      });
      assert.equal(bpPass.pass, true, `Expected blueprint pass, got: ${JSON.stringify(bpPass)}`);

      const bpFail = lens.validateBlueprint({
        subject: 'Wrong Pavilion',
        componentCounts: { pillar: 6 },
      });
      assert.equal(bpFail.pass, false);

      // Diagnostic G-buffer single-pass modes restore original material & toneMapping cleanly
      for (const mode of ['depth', 'normals', 'albedo', 'roughness'] as const) {
        lens.setLens(mode);
        assert.equal(lens.getMode(), mode);
        const renderFn = activeRenderOverride as ((dt: number, elapsed: number) => void) | null;
        assert.ok(renderFn, `${mode}: expected renderOverride`);
        renderFn(0.016, 1.0);
        assert.equal(colLeft.material, stoneMat, `${mode}: must restore original mesh material`);
        assert.equal(
          mockStage.renderer.toneMapping,
          THREE.AgXToneMapping,
          `${mode}: must restore toneMapping`,
        );
      }

      // Studio overlay mounts cleanly and tears down 100% on setLens(null)
      lens.setLens('studio');
      assert.ok(container.children.length > 1, 'Studio mode should mount overlay drawer DOM');
      const patchRes = lens.patch({ sky: { time: 0.4 }, stage: { exposure: 1.2 } });
      assert.ok(patchRes.applied.length >= 2);
      assert.ok(Math.abs(skyTime - 0.4) < 1e-4);

      lens.setLens(null);
      assert.equal(container.children.length, 1, 'setLens(null) must tear down all Studio DOM');

      lens.dispose();
      colLeft.geometry.dispose();
      colRight.geometry.dispose();
      stoneMat.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it('audio.ts runs headless-safely in Node and survives dispose() during pending AudioContext.resume()', async () => {
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const sound = audioMod.createSoundscape({ camera: cam });
    assert.equal(sound.isHeadless, true);
    assert.equal(sound.isUnlocked, false);
    const unsubWind = sound.coupleSkyWind({
      cloudUniforms: { uCloudWindOffset: { value: new THREE.Vector2() } },
    });
    const zoneId = sound.addWaterZone({ position: [2, 0, 0], radius: 12, kind: 'river', volume: 0.6 });
    const stopForest = sound.addAmbientPreset('forest', 0.3);
    sound.triggerFootstep('gravel');
    sound.setMasterVolume(0.7);
    sound.setMuted(true);
    sound.update(0.016);
    assert.equal(sound.getMasterVolume(), 0.7);
    assert.equal(sound.isMuted(), true);
    assert.equal(sound.removeWaterZone(zoneId), true);
    unsubWind();
    stopForest();
    sound.dispose();

    // Verify unlock-after-dispose race fix: dispose() called while ctx.resume() is pending
    let resolveResume!: () => void;
    const resumePending = new Promise<void>((res) => {
      resolveResume = res;
    });
    const makeParam = () => ({
      value: 0,
      cancelScheduledValues() {},
      setValueAtTime() {},
      setTargetAtTime() {},
    });
    class PendingResumeAudioContext {
      sampleRate = 22050;
      currentTime = 0;
      state = 'suspended';
      destination = { connect() {}, disconnect() {} };
      resume() {
        return resumePending.then(() => {
          this.state = 'running';
        });
      }
      close() {
        this.state = 'closed';
        return Promise.resolve();
      }
      createBuffer(ch: number, len: number, sr: number) {
        const chs = Array.from({ length: ch }, () => new Float32Array(len));
        return { duration: len / sr, getChannelData: (c: number) => chs[c] };
      }
      createGain() {
        return { gain: makeParam(), connect(d: unknown) { return d; }, disconnect() {} };
      }
    }

    const prevWin = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      AudioContext: PendingResumeAudioContext,
      addEventListener() {},
      removeEventListener() {},
    };
    try {
      const s2 = audioMod.createSoundscape(
        { camera: cam },
        { headless: false, attachListener: false, unlockOnGesture: false },
      );
      const unlockPromise = s2.unlock();
      s2.dispose(); // Dispose BEFORE resume() settles!
      resolveResume();
      const result = await unlockPromise;
      assert.equal(result, false, 'unlock() must resolve false without throwing after dispose()');
    } finally {
      if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWin;
    }
  });

  it('sequencer.ts performs deterministic Catmull-Rom seek and stage.onTick sync', () => {
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 200);
    const ticks: Array<(dt: number, elapsed: number) => void> = [];
    let lastDof = 0;
    let lastSky = 0;

    const seq = sequencerMod.createCameraSequencer(
      {
        camera: cam,
        setDofFocus: (d: number) => {
          lastDof = d;
        },
        onTick: (fn: (dt: number, elapsed: number) => void) => {
          ticks.push(fn);
          return () => {
            const idx = ticks.indexOf(fn);
            if (idx >= 0) ticks.splice(idx, 1);
          };
        },
      },
      {
        duration: 10,
        loop: true,
        ease: 'smoothstep',
        sky: {
          setTime: (t: number) => {
            lastSky = t;
          },
        },
        keyframes: [
          { time: 0, position: [0, 2, 10], target: [0, 1, 0], fov: 40, dofFocusDistance: 10, skyTime: 0.2 },
          { time: 5, position: [10, 4, 0], target: [0, 1, 0], fov: 50, dofFocusDistance: 6, skyTime: 0.7 },
          { time: 10, position: [0, 2, 10], target: [0, 1, 0], fov: 40, dofFocusDistance: 10, skyTime: 0.2 },
        ],
      },
    );

    const mid = seq.seek(5);
    assert.ok(Math.abs(mid.position.x - 10) < 1e-4);
    assert.ok(Math.abs(cam.fov - 50) < 1e-4);
    assert.ok(Math.abs(lastDof - 6) < 1e-4);
    assert.ok(Math.abs(lastSky - 0.7) < 1e-4);

    // Deterministic jump matching stage.renderFrame(0)
    ticks[0](0, 0);
    assert.ok(Math.abs(seq.getTime()) < 1e-4);
    assert.ok(Math.abs(cam.position.z - 10) < 1e-4);

    seq.pause();
    assert.equal(seq.isPlaying(), false);
    seq.play();
    assert.equal(seq.isPlaying(), true);
    seq.dispose();
    assert.equal(ticks.length, 0);
  });

  it('world.ts streams ring-LOD chunks within budget and drives Walk/Fly explorer locomotion', () => {
    const disposed: string[] = [];
    const streamer = worldMod.createChunkStreamer({
      chunkSize: 32,
      viewRadius: 2,
      lodRadii: [0, 1],
      maxBuildsPerFrame: 4,
      createChunk: (ctx: ModNs) => ({ key: ctx.key, lod: ctx.lod }),
      disposeChunk: (chunk: ModNs) => disposed.push(chunk.key),
    });

    streamer.update(0, 0);
    assert.equal(streamer.getStats().activeChunks, 4);
    assert.equal(streamer.getChunk(0, 0)?.lod, 0);

    streamer.streamAll(0, 0);
    assert.equal(streamer.getStats().activeChunks, 25);
    assert.equal(streamer.getChunk(1, 0)?.lod, 1);
    assert.equal(streamer.getChunk(2, 0)?.lod, 2);

    streamer.streamAll(32 * 8, 0);
    assert.ok(disposed.length >= 25);
    assert.equal(streamer.getChunk(8, 0)?.lod, 0);
    streamer.dispose();
    assert.equal(streamer.getStats().activeChunks, 0);

    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const explorer = worldMod.createExplorerController(
      { camera: cam },
      { sampleHeight: (x: number, _z: number) => (x > 6 ? -2 : 0), waterLevel: 0, mode: 'walk' },
    );
    explorer.teleport(0, 0);
    assert.ok(Math.abs(explorer.state.position.y - 1.72) < 1e-3);
    explorer.update(0.05, { forward: true, sprint: true });
    assert.ok(explorer.state.position.z < 0);

    explorer.teleport(8, 0);
    assert.equal(explorer.state.wading, true);
    assert.ok(Math.abs(explorer.state.position.y - (-0.55 + 1.72)) < 1e-3);

    explorer.setMode('fly');
    const preY = explorer.state.position.y;
    for (let i = 0; i < 10; i++) explorer.update(0.05, { up: true });
    assert.ok(explorer.state.position.y > preY + 1);
    explorer.dispose();
  });

  it('tiles.ts generates positive-winding gabled, hipped, and pyramidal roofs plus facades and curbs', () => {
    const footprints: Array<[string, Array<[number, number]>]> = [
      ['rect_ccw', [[-5, -4], [5, -4], [5, 4], [-5, 4]]],
      ['rect_cw', [[-5, -4], [-5, 4], [5, 4], [5, -4]]],
      ['concave_L', [[-5, -5], [5, -5], [5, 0], [0, 0], [0, 5], [-5, 5]]],
    ];

    for (const [fpName, fp] of footprints) {
      for (const roofShape of ['flat', 'gabled', 'hipped', 'pyramidal'] as const) {
        const geo = tilesMod.buildBuildingGeometry(fp, 12, 0, 0, {
          roofShape,
          roofHeightMeters: 3.2,
          storyHeightMeters: 3.0,
        });
        assertPositiveWinding(geo, `${fpName}_${roofShape}`, THREE);
        assert.ok(geo.groups.length >= 2, `${fpName}_${roofShape}: expected wall + roof material groups`);
        geo.dispose();
      }
    }

    const parsed = tilesMod.parseOverpassGeoContext(
      {
        elements: [
          { type: 'node', id: 1, lat: 37.774, lon: -122.419 },
          { type: 'node', id: 2, lat: 37.774, lon: -122.4189 },
          { type: 'node', id: 3, lat: 37.7741, lon: -122.4189 },
          { type: 'node', id: 4, lat: 37.7741, lon: -122.419 },
          {
            type: 'way',
            id: 100,
            nodes: [1, 2, 3, 4, 1],
            tags: { building: 'residential', 'roof:shape': 'gabled', 'roof:height': '3.5', height: '14' },
          },
        ],
      },
      { lat: 37.774, lon: -122.419 },
    );
    assert.equal(parsed.buildings.length, 1);
    assert.equal(parsed.buildings[0].roofShape, 'gabled');
    assert.equal(parsed.buildings[0].roofHeightMeters, 3.5);

    const ctx = tilesMod.createGeoContext(
      {
        version: 1,
        id: 'roof-test',
        origin: { lat: 37.774, lon: -122.419, radiusMeters: 50, elevationMeters: 0 },
        activeProvider: 'osm',
        fallbackUsed: false,
        dem: {
          provider: 'flat',
          gridSize: 3,
          extentMeters: 60,
          minElevationMeters: 0,
          maxElevationMeters: 0,
          originElevationMeters: 0,
          heightsMeters: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        },
        buildings: parsed.buildings,
        roads: [{ id: 'r1', highway: 'residential', widthMeters: 6, points: [[-20, 0], [20, 0]] }],
        water: [],
      },
      { buildingStyle: 'procedural-facade', roadCurbs: true },
    );
    assert.ok(ctx.root.children.length > 0);
    assert.ok(ctx.buildingsGroup.children.length > 0);
    assert.ok(ctx.roadsGroup.children.length > 0);
    ctx.dispose();
  });

  it('probes.ts createIrradianceGrid bakes, interpolates trilinearly, and drives bounceLight', () => {
    const mockStage = {
      renderer: { compile() {} },
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100),
    };
    const grid = probesMod.createIrradianceGrid(mockStage, {
      bounds: { min: [-4, 0, -4], max: [4, 4, 4] },
      counts: [2, 2, 2],
      transitionMeters: 2,
      customSampler: (pos: ModNs) => ({
        up: pos.x > 0 ? '#ffe0b0' : '#a0c8ff',
        down: '#4a3d33',
      }),
    });
    assert.equal(grid.probeCount, 8);
    grid.bake();
    assert.equal(grid.baked, true);

    const centerSample = grid.sampleAt(new THREE.Vector3(0, 2, 0));
    assert.equal(centerSample.weight, 1);
    assert.ok(centerSample.up.r > 0.5 && centerSample.up.b > 0.5, 'Expected blended trilinear irradiance');

    const farSample = grid.sampleAt(new THREE.Vector3(50, 2, 50));
    assert.equal(farSample.weight, 0);

    grid.update(new THREE.Vector3(0, 2, 0));
    assert.ok(grid.bounceLight && grid.bounceLight.intensity > 0);
    const helpers = grid.createDebugHelpers();
    assert.ok(helpers.children.length >= 8);
    grid.dispose();
  });

  it('water.ts configures Voronoi caustics and Beer-Lambert depth absorption uniforms', () => {
    const sea = waterMod.createWater({
      mode: 'open-sea',
      waterLevel: 0,
      size: [30, 30],
      depthSampler: (x: number, z: number) => -Math.max(0, (Math.hypot(x, z) - 3) * 0.4),
      caustics: { strength: 1.35, scale: 1.2, speed: 1.15 },
      depthAbsorption: { enabled: true, coefficient: 0.65, shallowTint: '#25b5b0' },
    });
    const mat = sea.mesh.material;
    assert.ok(mat.uniforms.uCausticsStrength, 'Expected uCausticsStrength uniform');
    assert.ok(Math.abs(mat.uniforms.uCausticsStrength.value - 1.35) < 1e-4);
    assert.ok(mat.uniforms.uAbsorptionCoeff, 'Expected Beer-Lambert uAbsorptionCoeff uniform');
    assert.ok(Math.abs(mat.uniforms.uAbsorptionCoeff.value - 0.65) < 1e-4);
    sea.update(0.016, 3.0);
    assert.ok(Math.abs(mat.uniforms.uTime.value - 3.0) < 1e-4);
    sea.dispose();
  });

  it('viewer.ts supports loadSpec() before connectedCallback(), customElements registration, and disconnect disposal', async () => {
    assert.equal(viewerMod.defineStageblockViewer(), false, 'Node defineStageblockViewer should return false');
    assert.deepEqual(viewerMod.StageblockViewerElement.observedAttributes, [
      'spec',
      'lens',
      'quality',
      'renderer',
    ]);

    // Programmatic loadSpec() BEFORE connectedCallback() must succeed (verifier fix #21.1)
    const el = new viewerMod.StageblockViewerElement();
    const built = await el.loadSpec({
      version: 1,
      entities: [{ name: 'widget_box', kind: 'box', position: [0, 0.5, 0] }],
    });
    assert.ok(built !== null, 'loadSpec before connectedCallback must return built scene handle');
    assert.equal(el.sceneHandle, built);
    assert.ok(built.entities.has('widget_box'));

    const patched = el.patch({ entities: { widget_box: { position: [2, 1, -1] } } });
    assert.ok(patched && patched.applied.includes('entities.widget_box.position'));

    el.connectedCallback();
    el.disconnectedCallback();
    assert.equal(el.sceneHandle, null, 'disconnectedCallback must dispose active scene');

    // Mock customElements registration idempotency & multi-tag safety
    const registry = new Map<string, unknown>();
    const prevEl = (globalThis as Record<string, unknown>).HTMLElement;
    const prevCe = (globalThis as Record<string, unknown>).customElements;
    (globalThis as Record<string, unknown>).HTMLElement = class {};
    (globalThis as Record<string, unknown>).customElements = {
      get: (tag: string) => registry.get(tag),
      define: (tag: string, ctor: unknown) => {
        for (const existing of registry.values()) {
          if (existing === ctor) throw new Error('NotSupportedError');
        }
        registry.set(tag, ctor);
      },
    };
    try {
      assert.equal(viewerMod.defineStageblockViewer(), true);
      assert.equal(viewerMod.defineStageblockViewer(), true);
      assert.equal(viewerMod.defineStageblockViewer('stageblock-viewer-alt'), true);
      assert.equal(registry.size, 2);
    } finally {
      if (prevEl === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
      else (globalThis as Record<string, unknown>).HTMLElement = prevEl;
      if (prevCe === undefined) delete (globalThis as Record<string, unknown>).customElements;
      else (globalThis as Record<string, unknown>).customElements = prevCe;
    }
  });

  it('stage.ts MotionBlurPass is opt-in, clamps options, bypasses static/ortho frames, activates on camera motion, and patches cleanly in scene.ts', async () => {
    const stageMod = await import(pathToFileURL(path.join(tmpDir, 'stage.mjs')).href);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 200);
    camera.position.set(0, 2, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const mb = new stageMod.MotionBlurPass(scene, camera, {
      strength: 99,
      samples: 99,
      maxVelocity: 99,
    });
    assert.equal(mb.strength, 1.5, 'strength must clamp to 1.5');
    assert.equal(mb.samples, 16, 'samples must clamp to 16');
    assert.equal(mb.maxVelocity, 0.12, 'maxVelocity must clamp to 0.12');

    mb.setOptions({ strength: 0.4, samples: 8, maxVelocity: 0.03 });
    assert.equal(mb.strength, 0.4);
    assert.equal(mb.samples, 8);
    assert.equal(mb.maxVelocity, 0.03);
    mb.setSize(640, 360);

    const mockRenderer = {
      autoClear: true,
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      getClearColor: (c: ModNs) => c.set(0x000000),
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
      render: () => {},
    };
    const rtRead = { width: 640, height: 360, texture: new THREE.Texture() };
    const rtWrite = { width: 640, height: 360, texture: new THREE.Texture() };

    // Frame 1: no previous view-projection history -> bypass cleanly
    mb.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(mb.material.uniforms.uBypass.value, 1.0);

    // Frame 2: stationary camera -> bypass cleanly
    mb.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(mb.material.uniforms.uBypass.value, 1.0);

    // Frame 3: camera moves smoothly -> activates motion blur
    camera.position.set(1.2, 2.0, 10.0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    mb.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(mb.material.uniforms.uBypass.value, 0.0);

    // resetHistory() -> next frame bypasses cleanly
    mb.resetHistory();
    camera.position.set(1.8, 2.0, 10.0);
    camera.updateMatrixWorld();
    mb.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(mb.material.uniforms.uBypass.value, 1.0);

    // Orthographic camera -> bypass cleanly
    mb.camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    mb.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(mb.material.uniforms.uBypass.value, 1.0);
    mb.dispose();

    // scene.ts supports motionBlur in StageblockSceneSpec + live ScenePatch
    const built = await sceneMod.buildSceneFromSpec({
      version: 1,
      stage: { motionBlur: { enabled: true, strength: 0.4, samples: 8 } },
      entities: [{ name: 'mb_box', kind: 'box', position: [0, 0.5, 0] }],
    });
    const patchRes = built.applyPatch({
      stage: { motionBlur: { enabled: false, strength: 0.2 } },
    });
    assert.ok(patchRes.applied.includes('stage.motionBlur'));
    built.dispose();
  });

  it('materials.ts createProceduralPbrMaps synthesizes all 8 seamless toroidal PBR patterns deterministically and binds cleanly', () => {
    const patterns = ['fbm', 'ridged', 'voronoi', 'bricks', 'tiles', 'wood', 'brushed', 'fabric'] as const;
    for (const pattern of patterns) {
      const pbrA = materialsMod.createProceduralPbrMaps({
        pattern,
        size: 64,
        seed: 2026,
        scale: 4,
        colorA: '#3b3733',
        colorB: '#c2bab0',
        roughnessRange: [0.3, 0.85],
        repeat: [2, 2],
      });
      const pbrB = materialsMod.createProceduralPbrMaps({
        pattern,
        size: 64,
        seed: 2026,
        scale: 4,
        colorA: '#3b3733',
        colorB: '#c2bab0',
        roughnessRange: [0.3, 0.85],
        repeat: [2, 2],
      });
      assert.equal(pbrA.pattern, pattern);
      assert.equal(pbrA.size, 64);
      assert.ok(pbrA.map.isDataTexture);
      assert.ok(pbrA.normalMap.isDataTexture);
      assert.ok(pbrA.roughnessMap.isDataTexture);
      assert.ok(pbrA.aoMap.isDataTexture);
      assert.ok(pbrA.heightMap.isDataTexture);
      assert.equal(pbrA.map.colorSpace, THREE.SRGBColorSpace);
      assert.equal(pbrA.normalMap.colorSpace, THREE.NoColorSpace);
      assert.deepEqual(pbrA.heightMap.image.data, pbrB.heightMap.image.data, `${pattern} must be deterministic`);

      // Verify non-flat height relief
      const hBytes = pbrA.heightMap.image.data as Uint8Array;
      let minH = 255;
      let maxH = 0;
      for (let i = 0; i < hBytes.length; i += 4) {
        if (hBytes[i] < minH) minH = hBytes[i];
        if (hBytes[i] > maxH) maxH = hBytes[i];
      }
      assert.ok(maxH - minH >= 20, `${pattern}: expected non-flat height variation, got range ${minH}..${maxH}`);

      const mat = new THREE.MeshStandardMaterial();
      pbrA.applyTo(mat, { normalScale: 1.25, aoMapIntensity: 0.9 });
      assert.equal(mat.map, pbrA.map);
      assert.equal(mat.normalMap, pbrA.normalMap);
      assert.equal(mat.roughnessMap, pbrA.roughnessMap);
      assert.equal(mat.aoMap, pbrA.aoMap);
      assert.equal(mat.aoMapIntensity, 0.9);
      mat.dispose();
      pbrA.dispose();
      pbrB.dispose();
    }
  });

  it('weathering.ts supports opt-in POM parallax and rain puddles with clean GLSL hook injection', () => {
    const pbr = materialsMod.createProceduralPbrMaps({ pattern: 'bricks', size: 32, seed: 7 });
    const mat = new THREE.MeshStandardMaterial();
    pbr.applyTo(mat);
    weatheringMod.applySurfaceWeathering(mat, {
      parallax: { heightMap: pbr.heightMap, scale: 0.04, steps: 10, fadeDistance: 20 },
      puddles: { coverage: 0.5, scale: 0.3, roughness: 0.05, darkening: 0.55 },
    });

    const wMeta = mat.userData.stageblockWeathering as { cacheKey: string; uniforms: Record<string, { value: unknown }> };
    assert.ok(wMeta.cacheKey.includes('pom'), `Expected pom in cacheKey, got ${wMeta.cacheKey}`);
    assert.ok(wMeta.cacheKey.includes('pud'), `Expected pud in cacheKey, got ${wMeta.cacheKey}`);
    assert.equal(wMeta.uniforms.uScPomMap.value, pbr.heightMap);
    assert.equal(wMeta.uniforms.uScPomSteps.value, 10);
    assert.equal(wMeta.uniforms.uScPuddleCov.value, 0.5);

    const fakeShader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\nvoid main() {\n#include <worldpos_vertex>\n}',
      fragmentShader: [
        '#include <common>',
        'void main() {',
        '#include <map_fragment>',
        '#include <color_fragment>',
        '#include <roughnessmap_fragment>',
        '#include <metalnessmap_fragment>',
        '#include <normal_fragment_maps>',
        '#include <aomap_fragment>',
        '}',
      ].join('\n'),
    };
    mat.onBeforeCompile(fakeShader as ModNs, {} as ModNs);
    assert.ok(fakeShader.fragmentShader.includes('scComputeParallaxOffset'));
    assert.ok(fakeShader.fragmentShader.includes('scPomOffset'));
    assert.ok(fakeShader.fragmentShader.includes('scPuddleMask'));
    assert.ok(fakeShader.fragmentShader.includes('scPuddleFlatN'));

    mat.dispose();
    pbr.dispose();
  });

  it('probes.ts createPlanarReflector supports horizontal/vertical reflectors, Fresnel/roughness/opacity updates, and safe disposal', () => {
    const floorRefl = probesMod.createPlanarReflector({
      size: [20, 14],
      orientation: 'horizontal',
      position: [0, 0.02, 0],
      reflectivity: 0.72,
      roughness: 0.12,
      opacity: 0.85,
      name: 'marble_floor_reflector',
    });
    assert.equal(floorRefl.mesh.name, 'marble_floor_reflector');
    assert.ok(Math.abs(floorRefl.mesh.rotation.x + Math.PI / 2) < 1e-6);
    assert.equal(floorRefl.mesh.userData.stageblock?.excludeFromGtao, true);
    assert.equal((floorRefl.mesh.material as ModNs).transparent, true);
    floorRefl.setReflectivity(0.95);
    floorRefl.setRoughness(0.02);
    floorRefl.setOpacity(1.0);
    assert.equal((floorRefl.mesh.material as ModNs).transparent, false);
    assert.equal((floorRefl.mesh.material as ModNs).uniforms.uReflectivity.value, 0.95);
    floorRefl.dispose();

    const wallMirror = probesMod.createPlanarReflector({
      size: { radius: 2.0 },
      orientation: 'vertical',
      fresnelPower: 0,
      reflectivity: 1.0,
    });
    assert.equal(wallMirror.mesh.rotation.x, 0);
    wallMirror.dispose();
  });

  it('stage.ts VolumetricFogPass, fused sharpen/anamorphic CinemaGradePass, and scene.ts proceduralPbr + volumetricFog work end-to-end', async () => {
    const stageMod = await import(pathToFileURL(path.join(tmpDir, 'stage.mjs')).href);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 300);
    camera.position.set(0, 3, 12);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld();

    const vfog = new stageMod.VolumetricFogPass(scene, camera, {
      density: 0.9,
      anisotropy: 0.99,
      noiseStrength: 2.0,
      color: '#182436',
      scatterColor: '#ff70c8',
    });
    assert.equal(vfog.density, 0.25, 'density must clamp to 0.25');
    assert.equal(vfog.anisotropy, 0.92, 'anisotropy must clamp to 0.92');
    assert.equal(vfog.noiseStrength, 1.0, 'noiseStrength must clamp to 1.0');

    vfog.setOptions({ density: 0.02, scatterStrength: 0.7, baseY: -1.0, heightFalloff: 0.15 });
    vfog.setTime(4.5);
    assert.equal(vfog.material.uniforms.uTime.value, 4.5);
    vfog.setSize(640, 360);

    const mockRenderer = {
      autoClear: true,
      toneMapping: THREE.AgXToneMapping,
      toneMappingExposure: 1.0,
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      getClearColor: (c: ModNs) => c.set(0x000000),
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
      render: () => {},
    };
    const rtRead = { width: 640, height: 360, texture: new THREE.Texture() };
    const rtWrite = { width: 640, height: 360, texture: new THREE.Texture() };

    vfog.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(vfog.material.uniforms.uBypass.value, 0.0);

    vfog.setOptions({ density: 0 });
    vfog.render(mockRenderer, rtWrite, rtRead, 0.016, false);
    assert.equal(vfog.material.uniforms.uBypass.value, 1.0);
    vfog.dispose();

    // CinemaGradePass opt-in sharpen + anamorphic uniforms
    const grade = new stageMod.CinemaGradePass({
      optical: { sharpen: 0.35, anamorphic: 0.5, anamorphicTint: '#66d9ff' },
    });
    assert.ok(Math.abs(grade.uniforms.uSharpen.value - 0.35) < 1e-6);
    assert.ok(Math.abs(grade.uniforms.uAnamorphic.value - 0.5) < 1e-6);
    grade.setOpticalOptions({ sharpen: 5.0, anamorphic: -1.0 });
    assert.equal(grade.uniforms.uSharpen.value, 1.0);
    assert.equal(grade.uniforms.uAnamorphic.value, 0.0);
    grade.dispose();

    // scene.ts builds proceduralPbr + POM + volumetricFog and live-patches volumetricFog
    const built = await sceneMod.buildSceneFromSpec({
      version: 1,
      stage: {
        volumetricFog: { enabled: true, density: 0.018, color: '#1b2638' },
        optical: { sharpen: 0.25, anamorphic: 0.3 },
      },
      materials: {
        cyber_paving: {
          proceduralPbr: {
            pattern: 'tiles',
            size: 32,
            scale: 4,
            colorA: '#1f232b',
            colorB: '#383f4d',
            parallaxScale: 0.03,
          },
          weathering: {
            puddles: { coverage: 0.45, roughness: 0.05 },
          },
        },
      },
      entities: [
        { name: 'alley_ground', kind: 'box', materialRef: 'cyber_paving', params: { size: [12, 0.4, 12] } },
      ],
    });
    const mat = built.materials.get('cyber_paving') as ModNs;
    assert.ok(mat && mat.map && mat.normalMap && mat.roughnessMap && mat.aoMap);
    assert.ok(mat.userData.stageblockWeathering?.cacheKey.includes('pom'));
    assert.ok(mat.userData.stageblockWeathering?.cacheKey.includes('pud'));
    const vfPatch = built.applyPatch({
      stage: { volumetricFog: { enabled: false, density: 0.01 } },
    });
    assert.ok(vfPatch.applied.includes('stage.volumetricFog'));
    built.dispose();
  });
});
