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

function createMockWebGLStageHandle(THREE: ThreeNs) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 300);
  camera.position.set(0, 6, 14);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const calls: string[] = [];
  const tickFns = new Set<(dt: number, elapsed: number) => void>();
  let cameraOverride: {
    position: [number, number, number];
    target: [number, number, number];
    fov?: number;
  } | null = null;

  // Intentionally omit readRenderTargetPixels and getScissorTest to verify
  // attachWebGpuDirectorApi never invokes WebGL-only renderer methods.
  const renderer = {
    domElement: undefined,
  };

  const stats = {
    drawCalls: 12,
    triangles: 4800,
    passes: 2,
    geometries: 4,
    textures: 2,
    programs: 3,
    rafFrameMs: 16.6,
    cpuRenderMs: 1.8,
    avgFps: 60,
    p5Fps: 58,
  };

  return {
    calls,
    handle: {
      renderer,
      scene,
      camera,
      composer: {},
      gtaoPass: null,
      dofPass: null,
      lutPass: null,
      opticalPass: null,
      gltfLoader: {},
      ktx2Loader: {},
      stats,
      setGtaoEnabled: () => {},
      setDofEnabled: () => {},
      setDofFocus: () => {},
      setDofOptions: () => {},
      setLut: () => {},
      setLutIntensity: () => {},
      renderHero: () => {
        calls.push('renderHero');
        if (cameraOverride) {
          camera.position.set(...cameraOverride.position);
          if (cameraOverride.fov !== undefined) {
            camera.fov = cameraOverride.fov;
            camera.updateProjectionMatrix();
          }
          camera.lookAt(...cameraOverride.target);
          camera.updateMatrixWorld(true);
        }
      },
      renderFrame: (timeSec: number) => {
        calls.push(`renderFrame:${timeSec}`);
        for (const fn of tickFns) fn(0.016, timeSec);
      },
      onTick: (fn: (dt: number, elapsed: number) => void) => {
        tickFns.add(fn);
        return () => tickFns.delete(fn);
      },
      setRenderOverride: () => {
        calls.push('setRenderOverride');
      },
      setCameraOverride: (override: typeof cameraOverride) => {
        cameraOverride = override;
        calls.push(override ? 'setCameraOverride:set' : 'setCameraOverride:clear');
        if (override) {
          camera.position.set(...override.position);
          if (override.fov !== undefined) {
            camera.fov = override.fov;
            camera.updateProjectionMatrix();
          }
          camera.lookAt(...override.target);
          camera.updateMatrixWorld(true);
        }
      },
      start: () => {
        calls.push('start');
      },
      pause: () => {
        calls.push('pause');
      },
      dispose: () => {
        calls.push('dispose');
      },
    },
  };
}

describe('Stageblock v1.0 webgpu.ts module', () => {
  let tmpDir = '';
  let THREE: ThreeNs;
  let webgpuMod: ModNs;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageblock-v10-blocks-'));
    const threeSrcDir = await resolveThreeDir();
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });
    await fs.symlink(threeSrcDir, path.join(tmpDir, 'node_modules', 'three'), 'dir');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'stageblock-v10-blocks-harness', private: true, type: 'module' }) +
        '\n',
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
      assert.equal(
        diagErrors.length,
        0,
        `${file}: unexpected TS diagnostics: ${JSON.stringify(diagErrors)}`,
      );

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
    webgpuMod = await import(pathToFileURL(path.join(tmpDir, 'webgpu.mjs')).href);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('isWebGpuBrowserApiAvailable and detectWebGpuCapability handle missing navigator, null/rejected adapters, and valid mock adapters', async () => {
    assert.equal(webgpuMod.isWebGpuBrowserApiAvailable(), false);
    assert.equal(webgpuMod.isWebGpuBrowserApiAvailable({}), false);
    assert.equal(webgpuMod.isWebGpuBrowserApiAvailable({ gpu: null }), false);
    assert.equal(webgpuMod.isWebGpuBrowserApiAvailable({ gpu: {} }), false);
    assert.equal(
      webgpuMod.isWebGpuBrowserApiAvailable({ gpu: { requestAdapter: async () => null } }),
      true,
    );

    const noNav = await webgpuMod.detectWebGpuCapability();
    assert.equal(noNav.supported, false);
    assert.equal(noNav.hasWebGL2Fallback, false);
    assert.match(noNav.reason, /not available/i);

    const nullAdapter = await webgpuMod.detectWebGpuCapability({
      navigator: { gpu: { requestAdapter: async () => null } },
    });
    assert.equal(nullAdapter.supported, false);
    assert.match(nullAdapter.reason, /null/i);

    const rejectedAdapter = await webgpuMod.detectWebGpuCapability({
      navigator: {
        gpu: {
          requestAdapter: async () => {
            throw new Error('Adapter blocked by policy');
          },
        },
      },
    });
    assert.equal(rejectedAdapter.supported, false);
    assert.match(rejectedAdapter.reason, /Adapter blocked by policy/i);

    const validAdapter = await webgpuMod.detectWebGpuCapability({
      powerPreference: 'high-performance',
      navigator: {
        gpu: {
          requestAdapter: async () => ({
            info: {
              vendor: 'MockGPU',
              architecture: 'gen-1',
              device: 'TestDevice',
              description: 'Mock WebGPU Adapter',
            },
          }),
        },
      },
    });
    assert.equal(validAdapter.supported, true);
    assert.deepEqual(validAdapter.adapterInfo, {
      vendor: 'MockGPU',
      architecture: 'gen-1',
      device: 'TestDevice',
      description: 'Mock WebGPU Adapter',
    });

    const legacyAdapterInfo = await webgpuMod.detectWebGpuCapability({
      navigator: {
        gpu: {
          requestAdapter: async () => ({
            requestAdapterInfo: async () => ({
              vendor: 'LegacyVendor',
              description: 'Async AdapterInfo',
            }),
          }),
        },
      },
    });
    assert.equal(legacyAdapterInfo.supported, true);
    assert.equal(legacyAdapterInfo.adapterInfo?.vendor, 'LegacyVendor');

    const failingAdapterInfo = await webgpuMod.detectWebGpuCapability({
      navigator: {
        gpu: {
          requestAdapter: async () => ({
            requestAdapterInfo: async () => {
              throw new Error('info denied');
            },
          }),
        },
      },
    });
    assert.equal(failingAdapterInfo.supported, true);
    assert.equal(failingAdapterInfo.adapterInfo, undefined);
  });

  it('createTslPbrMaterial constructs MeshStandardNodeMaterial and MeshPhysicalNodeMaterial with uniform setters and dispose', async () => {
    const stdRes = await webgpuMod.createTslPbrMaterial({
      color: '#b8b0a0',
      slopeTint: '#4d6b3c',
      weatheringStrength: 0.65,
      roughness: 0.7,
      metalness: 0.1,
    });
    assert.equal(stdRes.isPhysical, false);
    assert.equal(stdRes.material.isMeshStandardNodeMaterial, true);
    assert.ok(stdRes.material.colorNode, 'expected TSL colorNode');
    assert.ok(stdRes.material.roughnessNode, 'expected TSL roughnessNode');
    assert.ok(Math.abs(stdRes.uniforms.weatheringStrength.value - 0.65) < 1e-6);

    stdRes.setSlopeTint('#225588');
    const expectedTint = new THREE.Color('#225588');
    assert.ok(Math.abs(stdRes.uniforms.slopeTint.value.r - expectedTint.r) < 1e-5);
    assert.ok(Math.abs(stdRes.uniforms.slopeTint.value.g - expectedTint.g) < 1e-5);
    assert.ok(Math.abs(stdRes.uniforms.slopeTint.value.b - expectedTint.b) < 1e-5);

    stdRes.setWeatheringStrength(1.8);
    assert.equal(stdRes.uniforms.weatheringStrength.value, 1);
    stdRes.setWeatheringStrength(-0.4);
    assert.equal(stdRes.uniforms.weatheringStrength.value, 0);
    stdRes.setWeatheringStrength(0.5);
    stdRes.setWeatheringStrength(Number.NaN);
    assert.equal(stdRes.uniforms.weatheringStrength.value, 0.5);
    stdRes.setWeatheringStrength(Number.POSITIVE_INFINITY);
    assert.equal(stdRes.uniforms.weatheringStrength.value, 0.5);
    stdRes.dispose();

    const physRes = await webgpuMod.createTslPbrMaterial({
      color: '#f2eee6',
      clearcoat: 0.75,
      clearcoatRoughness: 0.2,
      ior: 1.52,
    });
    assert.equal(physRes.isPhysical, true);
    assert.equal(physRes.material.isMeshPhysicalNodeMaterial, true);
    assert.equal(physRes.material.clearcoat, 0.75);
    physRes.dispose();
  });

  it('createWebGpuStage and createForwardStage fall back cleanly in non-WebGPU environments', async () => {
    await assert.rejects(
      webgpuMod.createWebGpuStage({ fallbackToWebGL: false }),
      /WebGPU unavailable/i,
    );

    const mockA = createMockWebGLStageHandle(THREE);
    const stageA = await webgpuMod.createWebGpuStage({
      createWebGLStage: () => mockA.handle,
    });
    assert.equal(stageA.backend, 'webgl2');
    assert.equal(stageA.capability.supported, false);
    assert.equal(stageA.webglStage, mockA.handle);
    stageA.start();
    stageA.renderHero();
    stageA.renderFrame(1.5);
    stageA.pause();
    stageA.dispose();
    assert.deepEqual(mockA.calls, ['start', 'renderHero', 'renderFrame:1.5', 'pause', 'dispose']);

    const mockB = createMockWebGLStageHandle(THREE);
    const fwdDefault = await webgpuMod.createForwardStage({
      createWebGLStage: () => mockB.handle,
    });
    assert.equal(fwdDefault.backend, 'webgl2');
    assert.equal(fwdDefault.stage.backend, 'webgl2');
    assert.equal(fwdDefault.capability.supported, false);
    fwdDefault.stage.dispose();

    const mockC = createMockWebGLStageHandle(THREE);
    const fwdQueryFallback = await webgpuMod.createForwardStage({
      locationSearch: '?renderer=webgpu',
      createWebGLStage: () => mockC.handle,
    });
    assert.equal(fwdQueryFallback.backend, 'webgl2');
    assert.equal(fwdQueryFallback.stage.backend, 'webgl2');
    assert.equal(fwdQueryFallback.capability.supported, false);
    fwdQueryFallback.stage.dispose();

    const mockD = createMockWebGLStageHandle(THREE);
    const fwdOptOut = await webgpuMod.createForwardStage({
      preferWebGpu: false,
      locationSearch: '?renderer=webgpu',
      createWebGLStage: () => mockD.handle,
    });
    assert.equal(fwdOptOut.backend, 'webgl2');
    fwdOptOut.stage.dispose();
  });

  it('attachWebGpuDirectorApi installs window.__stageblock contract without calling WebGL-only renderer methods', async () => {
    const mock = createMockWebGLStageHandle(THREE);
    const adapted = webgpuMod.adaptStageHandleToWebGpu(mock.handle, {
      supported: false,
      reason: 'test',
      hasWebGL2Fallback: true,
    });

    // Terrain slab at y=0 (top surface at y=0)
    const terrain = new THREE.Mesh(
      new THREE.BoxGeometry(40, 1, 40),
      new THREE.MeshStandardMaterial(),
    );
    terrain.name = 'GroundTerrain';
    terrain.position.set(0, -0.5, 0);
    terrain.userData.stageblock = { role: 'terrain' };
    adapted.scene.add(terrain);

    // Grounded hero monument at y=0..4
    const hero = new THREE.Mesh(
      new THREE.BoxGeometry(2, 4, 2),
      new THREE.MeshStandardMaterial(),
    );
    hero.name = 'HeroMonument';
    hero.position.set(0, 2, 0);
    hero.userData.stageblock = {
      role: 'hero',
      relation: { kind: 'groundedOn', targetName: 'GroundTerrain' },
    };
    adapted.scene.add(hero);

    // Floating prop (2m above terrain)
    const prop = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial(),
    );
    prop.name = 'FloatingLantern';
    prop.position.set(4, 2.5, 0);
    prop.userData.stageblock = { role: 'prop' };
    adapted.scene.add(prop);

    const mockWindow: { __stageblock?: Record<string, unknown> } = {};
    const detach = webgpuMod.attachWebGpuDirectorApi(adapted, {
      heroRoot: hero,
      window: mockWindow,
    });

    const api = mockWindow.__stageblock as Record<string, (...args: unknown[]) => unknown>;
    assert.ok(api, 'expected window.__stageblock to be installed');
    assert.equal(typeof api.audit, 'function');
    assert.equal(typeof api.getStats, 'function');
    assert.equal(typeof api.setView, 'function');
    assert.equal(typeof api.resetView, 'function');
    assert.equal(typeof api.getSceneBounds, 'function');
    assert.equal(typeof api.renderFrame, 'function');
    assert.equal(typeof api.setLens, 'function');

    const failAudit = api.audit() as {
      pass: boolean;
      floating: Array<{ name: string; gapMeters: number }>;
      overlaps: unknown[];
      framing: { visibleCornerRatio: number };
    };
    assert.equal(failAudit.pass, false);
    assert.equal(failAudit.floating.length, 1);
    assert.equal(failAudit.floating[0].name, 'FloatingLantern');
    assert.ok(failAudit.floating[0].gapMeters > 1.9);

    // Ground the prop cleanly and verify audit passes
    prop.position.set(4, 0.5, 0);
    const passAudit = api.audit() as {
      pass: boolean;
      floating: unknown[];
      overlaps: unknown[];
    };
    assert.equal(passAudit.pass, true);
    assert.deepEqual(passAudit.floating, []);
    assert.deepEqual(passAudit.overlaps, []);

    const bounds = api.getSceneBounds() as {
      hero: { size: [number, number, number] };
      camera: { position: [number, number, number]; fov: number };
    };
    assert.deepEqual(bounds.hero.size, [2, 4, 2]);
    assert.equal(bounds.camera.fov, 42);

    api.setView([10, 8, 10], [0, 2, 0], { fov: 50 });
    assert.equal(adapted.camera.fov, 50);
    assert.deepEqual(adapted.camera.position.toArray(), [10, 8, 10]);

    api.resetView();
    assert.equal(adapted.camera.fov, 42);
    assert.deepEqual(adapted.camera.position.toArray(), [0, 6, 14]);

    api.renderFrame(2.5);
    assert.ok(mock.calls.includes('renderFrame:2.5'));

    api.setLens('bounds');
    assert.equal((api.audit() as { mode: string | null }).mode, 'bounds');
    api.setLens(null);
    assert.equal((api.audit() as { mode: string | null }).mode, null);

    const stats = api.getStats() as { drawCalls: number };
    assert.equal(stats.drawCalls, 12);

    detach();
    assert.equal(mockWindow.__stageblock, undefined);

    terrain.geometry.dispose();
    terrain.material.dispose();
    hero.geometry.dispose();
    hero.material.dispose();
    prop.geometry.dispose();
    prop.material.dispose();
    adapted.dispose();
  });
});
