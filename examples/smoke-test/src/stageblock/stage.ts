import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const DEFAULT_MAX_DRAW_CALLS = 600;
export const DEFAULT_MIN_AVG_FPS = 55;

export interface StageStats {
  drawCalls: number;
  triangles: number;
  passes: number;
  geometries: number;
  textures: number;
  programs: number;
  rafFrameMs: number;
  cpuRenderMs: number;
  avgFps: number;
  p5Fps: number;
}

export interface OpticalPassOptions {
  /** Luma-weighted silver-halide film grain amplitude (default `0.028`). */
  grain?: number;
  /** Natural optical lens vignette strength (default `0.24`). */
  vignette?: number;
  /** Peripheral-only lateral chromatic aberration shift in UV units (default `0.0018`). */
  chroma?: number;
  /** Post-tone-mapping saturation multiplier (`1.0` neutral, `> 1` punchier stylized color; default `1.0`). */
  saturation?: number;
  /** Post-tone-mapping midtone contrast multiplier (`1.0` neutral; default `1.0`). */
  contrast?: number;
  /** Subtle warm/cool color balance shift in `[-0.25, 0.25]` (`> 0` warmer, `< 0` cooler; default `0.0`). */
  warmth?: number;
}

export interface CameraOverrideSpec {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface StageHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  /** Optional `GTAOPass` instance when `gtao: true` (null if GTAO was disabled at creation). */
  readonly gtaoPass: GTAOPass | null;
  /** Optional post-tone-mapping `opticalPass` when `optical` is enabled. */
  readonly opticalPass: ShaderPass | null;
  gltfLoader: GLTFLoader;
  stats: StageStats;
  /** Toggle GTAO pass cleanly without rebuilding `composer`. */
  setGtaoEnabled(enabled: boolean): void;
  /** Render the full post-processed Hero frame at (width, height) either to screen (target=null) or into a WebGLRenderTarget. Updates stats cleanly across all passes. */
  renderHero(target?: THREE.WebGLRenderTarget | null, width?: number, height?: number): void;
  /** Deterministically step simulation & render a single frame at exact `timeSec` (pauses live `rAF` cleanly for headless cinema capture). */
  renderFrame(timeSec: number): void;
  /** Register per-frame update callback; returns unsubscribe function. */
  onTick(fn: (dt: number, elapsed: number) => void): () => void;
  /** Override the main render hook (used by lens.ts when ?lens=sheet/clay/ortho is active). Pass null to restore default renderHero(). */
  setRenderOverride(fn: ((dt: number, elapsed: number) => void) | null): void;
  /** Temporarily override camera pose after tick callbacks (e.g. for deterministic multi-angle inspection). Pass null to restore normal camera control. */
  setCameraOverride(override: CameraOverrideSpec | null): void;
  /** Start the rAF loop. */
  start(): void;
  /** Pause the rAF loop without disposing renderer resources. */
  pause(): void;
  /** Cleanly dispose renderer, composer, targets, listeners. */
  dispose(): void;
}

export interface StageOptions {
  container?: HTMLElement;
  fov?: number;
  near?: number;
  far?: number;
  exposure?: number;
  maxDpr?: number;
  gtao?: boolean;
  gtaoScale?: number;
  bloom?: boolean;
  bloomThreshold?: number;
  bloomStrength?: number;
  bloomRadius?: number;
  /** Optional final cinema optical pass after `OutputPass` (luma-weighted grain, vignette, peripheral lateral chromatic aberration, saturation/contrast/warmth). */
  optical?: boolean | OpticalPassOptions;
  /** WebGL2 MSAA sample count for offscreen `EffectComposer` target (default `4` on WebGL2, `0` on WebGL1). */
  msaaSamples?: number;
  shadows?: boolean;
  toneMapping?: THREE.ToneMapping;
}

const SanitizeHDRShader = {
  name: 'StageblockSanitizeHDRShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;

    float sanitizeChannel(float x) {
      // GLSL ES 1.00 / 3.00 portable NaN and +/-Inf check
      bool bad = !(x >= 0.0 || x < 0.0) || !(x > -65000.0 && x < 65000.0);
      return bad ? 0.0 : clamp(x, 0.0, 20.0);
    }

    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      c.r = sanitizeChannel(c.r);
      c.g = sanitizeChannel(c.g);
      c.b = sanitizeChannel(c.b);
      c.a = !(c.a >= 0.0 || c.a < 0.0) ? 1.0 : clamp(c.a, 0.0, 1.0);
      gl_FragColor = c;
    }
  `,
};

const BlitCopyShader = {
  name: 'StageblockBlitCopyShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      gl_FragColor = texture2D(tDiffuse, vUv);
    }
  `,
};

const OpticalFinishShader = {
  name: 'StageblockOpticalPassShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGrain: { value: 0.028 },
    uVignette: { value: 0.24 },
    uChroma: { value: 0.0018 },
    uSaturation: { value: 1.0 },
    uContrast: { value: 1.0 },
    uWarmth: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uChroma;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uWarmth;
    varying vec2 vUv;

    float sbOpticalHash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Peripheral-only lateral chromatic aberration (zero center blur)
      float edgeMask = smoothstep(0.08, 0.45, r2);
      vec2 caShift = centered * (uChroma * edgeMask * 2.2);
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;
      if (uChroma > 0.00001 && edgeMask > 0.001) {
        col.r = texture2D(tDiffuse, clamp(vUv + caShift, vec2(0.001), vec2(0.999))).r;
        col.b = texture2D(tDiffuse, clamp(vUv - caShift, vec2(0.001), vec2(0.999))).b;
      }

      // Optional single-pass optical color grading (warmth, contrast, saturation)
      if (abs(uWarmth) > 0.0001) {
        col *= vec3(1.0 + uWarmth, 1.0 + uWarmth * 0.15, 1.0 - uWarmth);
      }
      if (abs(uContrast - 1.0) > 0.0001) {
        col = (col - 0.5) * uContrast + 0.5;
      }
      if (abs(uSaturation - 1.0) > 0.0001) {
        float gradeLuma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(gradeLuma), col, uSaturation);
      }
      col = clamp(col, 0.0, 1.0);

      // Natural cos^4-inspired optical vignette
      if (uVignette > 0.0001) {
        float vig = clamp(1.0 - r2 * (uVignette * 2.1), 0.35, 1.0);
        col *= vig;
      }

      // Luma-weighted silver-halide grain (strongest in midtones, quiet in crushed blacks & specular whites)
      if (uGrain > 0.0001) {
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float midtoneWeight = 4.0 * luma * (1.0 - luma);
        float n = sbOpticalHash(gl_FragCoord.xy + fract(uTime * 17.13) * 197.3) - 0.5;
        col += vec3(n * uGrain * (0.35 + 0.65 * midtoneWeight));
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
    }
  `,
};

const ROLLING_WINDOW = 90;
const WARMUP_FRAMES = 10;

function readContainerSize(container: HTMLElement): { width: number; height: number } {
  if (container === document.body || container === document.documentElement) {
    return {
      width: Math.max(1, window.innerWidth),
      height: Math.max(1, window.innerHeight),
    };
  }
  return {
    width: Math.max(1, container.clientWidth || window.innerWidth),
    height: Math.max(1, container.clientHeight || window.innerHeight),
  };
}

export function createStage(opts: StageOptions = {}): StageHandle {
  const container = opts.container ?? document.body;
  const maxDpr = opts.maxDpr ?? 2;
  const shadowsEnabled = opts.shadows ?? true;
  const gtaoEnabled = opts.gtao ?? true;
  const gtaoScale = THREE.MathUtils.clamp(opts.gtaoScale ?? 0.5, 0.25, 1.0);
  const bloomEnabled = opts.bloom ?? true;

  let { width: viewportWidth, height: viewportHeight } = readContainerSize(container);
  let currentDpr = Math.min(window.devicePixelRatio || 1, maxDpr);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = opts.toneMapping ?? THREE.AgXToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(currentDpr);
  renderer.setSize(viewportWidth, viewportHeight, true);
  renderer.domElement.style.display = 'block';

  if (renderer.domElement.parentElement !== container) {
    container.appendChild(renderer.domElement);
  }

  const benchWindow = window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer };
  benchWindow.__BENCH_RENDERER__ = renderer;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    opts.fov ?? 38,
    viewportWidth / Math.max(viewportHeight, 1),
    opts.near ?? 0.1,
    opts.far ?? 500,
  );

  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  // --- Multi-pass-safe telemetry accumulator ---
  const stats: StageStats = {
    drawCalls: 0,
    triangles: 0,
    passes: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    rafFrameMs: 16.67,
    cpuRenderMs: 0,
    avgFps: 60,
    p5Fps: 60,
  };

  let renderDepth = 0;
  let accumCalls = 0;
  let accumTriangles = 0;
  let accumPasses = 0;
  let suppressTelemetry = false;
  let heroFlushedThisFrame = false;

  const origRender = renderer.render.bind(renderer);
  const origAutoReset = renderer.info.autoReset;
  renderer.info.autoReset = false;

  renderer.render = ((renderScene: THREE.Object3D, renderCamera: THREE.Camera) => {
    if (suppressTelemetry) {
      origRender(renderScene, renderCamera);
      return;
    }

    const isTopLevel = renderDepth === 0;
    if (isTopLevel) {
      renderer.info.reset();
    }
    renderDepth++;
    accumPasses++;
    try {
      origRender(renderScene, renderCamera);
    } finally {
      renderDepth--;
      if (isTopLevel) {
        accumCalls += renderer.info.render.calls;
        accumTriangles += renderer.info.render.triangles;
      }
    }
  }) as typeof renderer.render;

  function resetRenderAccumulators(): void {
    accumCalls = 0;
    accumTriangles = 0;
    accumPasses = 0;
  }

  function flushRenderStats(cpuMs: number): void {
    stats.drawCalls = accumCalls;
    stats.triangles = accumTriangles;
    stats.passes = accumPasses;
    stats.cpuRenderMs = cpuMs;
    stats.geometries = renderer.info.memory.geometries;
    stats.textures = renderer.info.memory.textures;
    stats.programs = renderer.info.programs ? renderer.info.programs.length : 0;
  }

  // --- NaN-Safe HDR EffectComposer Post Stack (with WebGL2 MSAA when available) ---
  const initialPixelW = Math.max(1, Math.round(viewportWidth * currentDpr));
  const initialPixelH = Math.max(1, Math.round(viewportHeight * currentDpr));
  const isWebGL2 = Boolean(renderer.capabilities.isWebGL2);
  const maxSamples = isWebGL2
    ? Math.max(0, (renderer.capabilities as { maxSamples?: number }).maxSamples ?? 4)
    : 0;
  const requestedSamples = opts.msaaSamples !== undefined ? Math.max(0, Math.round(opts.msaaSamples)) : 4;
  const resolvedSamples = isWebGL2 ? Math.min(requestedSamples, maxSamples) : 0;

  const composerTarget = new THREE.WebGLRenderTarget(initialPixelW, initialPixelH, {
    type: THREE.HalfFloatType,
    samples: resolvedSamples,
  });
  composerTarget.texture.name = 'StageblockComposer.rt1';

  const composer = new EffectComposer(renderer, composerTarget);
  composer.setPixelRatio(currentDpr);
  composer.setSize(viewportWidth, viewportHeight);

  let activeComposerW = viewportWidth;
  let activeComposerH = viewportHeight;
  let activeComposerDpr = currentDpr;

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let gtaoPass: GTAOPass | null = null;
  if (gtaoEnabled) {
    const gtaoW = Math.max(1, Math.round(initialPixelW * gtaoScale));
    const gtaoH = Math.max(1, Math.round(initialPixelH * gtaoScale));
    gtaoPass = new GTAOPass(scene, camera, gtaoW, gtaoH);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.65;
    gtaoPass.updateGtaoMaterial({
      radius: 0.45,
      distanceExponent: 1.5,
      thickness: 1.0,
      distanceFallOff: 1.0,
      scale: 1.0,
      samples: 12,
    });
    gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      radiusExponent: 2,
      rings: 2,
      samples: 12,
    });

    // Keep GTAO at scaled resolution whenever composer resizes
    const rawGtaoSetSize = gtaoPass.setSize.bind(gtaoPass);
    gtaoPass.setSize = (w: number, h: number) => {
      rawGtaoSetSize(
        Math.max(1, Math.round(w * gtaoScale)),
        Math.max(1, Math.round(h * gtaoScale)),
      );
    };

    // Version-safe GTAO prepass filter (works across three@0.174..0.187+ without touching renamed overrideVisibility):
    // Hides excludeFromGtao subtrees, atmosphere, alpha-cutout foliage, and non-depth-writing transparent volumes.
    const rawGtaoRender = gtaoPass.render.bind(gtaoPass);
    gtaoPass.render = (ren, writeBuf, readBuf, deltaTime, maskActive) => {
      const hiddenForGtao: THREE.Object3D[] = [];
      scene.traverse((obj) => {
        if (!obj.visible) return;
        const meta = obj.userData?.stageblock as
          | { role?: string; excludeFromGtao?: boolean }
          | undefined;
        if (
          meta?.excludeFromGtao === true ||
          meta?.role === 'atmosphere' ||
          meta?.role === 'foliage'
        ) {
          hiddenForGtao.push(obj);
          obj.visible = false;
          return;
        }
        if ((obj as THREE.Mesh).isMesh) {
          const mat = (obj as THREE.Mesh).material;
          const isTransparentNoDepth = Array.isArray(mat)
            ? mat.length > 0 && mat.every((m) => Boolean(m && m.transparent && m.depthWrite === false))
            : Boolean(mat && mat.transparent && mat.depthWrite === false);
          if (isTransparentNoDepth) {
            hiddenForGtao.push(obj);
            obj.visible = false;
          }
        }
      });
      try {
        rawGtaoRender(ren, writeBuf, readBuf, deltaTime, maskActive);
      } finally {
        for (let i = 0; i < hiddenForGtao.length; i++) {
          hiddenForGtao[i].visible = true;
        }
      }
    };

    composer.addPass(gtaoPass);
  }

  const sanitizePass = new ShaderPass(SanitizeHDRShader);
  composer.addPass(sanitizePass);

  let bloomPass: UnrealBloomPass | null = null;
  if (bloomEnabled) {
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initialPixelW, initialPixelH),
      opts.bloomStrength ?? 0.22,
      opts.bloomRadius ?? 0.45,
      opts.bloomThreshold ?? 1.15,
    );
    composer.addPass(bloomPass);
  }

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let opticalPass: ShaderPass | null = null;
  if (opts.optical) {
    const optCfg = typeof opts.optical === 'object' ? opts.optical : {};
    opticalPass = new ShaderPass(OpticalFinishShader);
    opticalPass.uniforms.uGrain.value = THREE.MathUtils.clamp(optCfg.grain ?? 0.028, 0, 0.25);
    opticalPass.uniforms.uVignette.value = THREE.MathUtils.clamp(optCfg.vignette ?? 0.24, 0, 1.0);
    opticalPass.uniforms.uChroma.value = THREE.MathUtils.clamp(optCfg.chroma ?? 0.0018, 0, 0.02);
    opticalPass.uniforms.uSaturation.value = THREE.MathUtils.clamp(optCfg.saturation ?? 1.0, 0, 2.5);
    opticalPass.uniforms.uContrast.value = THREE.MathUtils.clamp(optCfg.contrast ?? 1.0, 0.25, 2.5);
    opticalPass.uniforms.uWarmth.value = THREE.MathUtils.clamp(optCfg.warmth ?? 0.0, -0.25, 0.25);
    composer.addPass(opticalPass);
  }

  // Fullscreen triangle blit for copying composer.readBuffer -> external target cleanly
  const blitGeometry = new THREE.BufferGeometry();
  blitGeometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  blitGeometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2),
  );
  const blitMaterial = new THREE.ShaderMaterial({
    name: BlitCopyShader.name,
    uniforms: THREE.UniformsUtils.clone(BlitCopyShader.uniforms),
    vertexShader: BlitCopyShader.vertexShader,
    fragmentShader: BlitCopyShader.fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const blitScene = new THREE.Scene();
  const blitMesh = new THREE.Mesh(blitGeometry, blitMaterial);
  blitMesh.frustumCulled = false;
  blitScene.add(blitMesh);
  const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function ensureComposerSize(w: number, h: number, dpr: number): void {
    const reqW = Math.max(1, Math.round(w));
    const reqH = Math.max(1, Math.round(h));
    if (activeComposerW === reqW && activeComposerH === reqH && activeComposerDpr === dpr) {
      return;
    }
    activeComposerW = reqW;
    activeComposerH = reqH;
    activeComposerDpr = dpr;
    composer.setPixelRatio(dpr);
    composer.setSize(reqW, reqH);
  }

  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  let cameraOverride: CameraOverrideSpec | null = null;

  function applyCameraOverrideIfActive(): void {
    if (!cameraOverride) return;
    const [px, py, pz] = cameraOverride.position;
    const [tx, ty, tz] = cameraOverride.target;
    camera.position.set(px, py, pz);
    if (cameraOverride.fov !== undefined && Number.isFinite(cameraOverride.fov)) {
      if (Math.abs(camera.fov - cameraOverride.fov) > 1e-4) {
        camera.fov = THREE.MathUtils.clamp(cameraOverride.fov, 10, 120);
        camera.updateProjectionMatrix();
      }
    }
    camera.lookAt(tx, ty, tz);
    camera.updateMatrixWorld();
  }

  function renderHero(
    target?: THREE.WebGLRenderTarget | null,
    width?: number,
    height?: number,
  ): void {
    applyCameraOverrideIfActive();
    const prevRenderToScreen = composer.renderToScreen;
    const prevRenderTarget = renderer.getRenderTarget();
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);

    if (!target) {
      ensureComposerSize(viewportWidth, viewportHeight, currentDpr);
      composer.renderToScreen = true;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, viewportWidth, viewportHeight);
      renderer.autoClear = true;

      resetRenderAccumulators();
      const t0 = performance.now();
      composer.render(0);
      const cpuMs = performance.now() - t0;
      flushRenderStats(cpuMs);
      heroFlushedThisFrame = true;

      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      composer.renderToScreen = prevRenderToScreen;
      return;
    }

    const targetW = Math.max(1, Math.round(width ?? target.width));
    const targetH = Math.max(1, Math.round(height ?? target.height));
    const prevAspect = camera.aspect;
    const targetAspect = targetW / targetH;
    const aspectChanged = Math.abs(prevAspect - targetAspect) > 1e-4;

    if (aspectChanged) {
      camera.aspect = targetAspect;
      camera.updateProjectionMatrix();
    }

    ensureComposerSize(targetW, targetH, 1);
    composer.renderToScreen = false;
    renderer.setScissorTest(false);
    renderer.autoClear = true;

    resetRenderAccumulators();
    const t0 = performance.now();
    composer.render(0);
    const cpuMs = performance.now() - t0;
    flushRenderStats(cpuMs);
    heroFlushedThisFrame = true;

    // Bit-exact blit of tone-mapped sRGB output (in composer.readBuffer) into caller target.
    // Note: setRenderTarget(target) applies target.viewport in physical pixels automatically
    // without mutating renderer's screen _viewport.
    suppressTelemetry = true;
    try {
      blitMaterial.uniforms.tDiffuse.value = composer.readBuffer.texture;
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      origRender(blitScene, blitCamera);
    } finally {
      suppressTelemetry = false;
      renderer.setRenderTarget(prevRenderTarget);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      composer.renderToScreen = prevRenderToScreen;
      if (aspectChanged) {
        camera.aspect = prevAspect;
        camera.updateProjectionMatrix();
      }
    }
  }

  // --- Loop & rolling FPS telemetry ---
  const tickCallbacks = new Set<(dt: number, elapsed: number) => void>();
  let renderOverride: ((dt: number, elapsed: number) => void) | null = null;
  let rafId: number | null = null;
  let lastTimestamp = 0;
  let startTimestamp = 0;
  let lastManualTimeSec: number | null = null;
  let disposed = false;

  const frameWindowMs: number[] = [];
  let recordedFrames = 0;

  function recordFrameTiming(rawFrameMs: number): void {
    if (rawFrameMs <= 0) return;
    recordedFrames++;
    if (rawFrameMs <= 500) {
      stats.rafFrameMs = rawFrameMs;
    }
    if (recordedFrames <= WARMUP_FRAMES) return;
    if (rawFrameMs > 500) return;
    frameWindowMs.push(rawFrameMs);
    if (frameWindowMs.length > ROLLING_WINDOW) {
      frameWindowMs.shift();
    }
    const n = frameWindowMs.length;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += frameWindowMs[i];
    }
    const meanMs = sum / n;
    stats.avgFps = 1000 / Math.max(meanMs, 0.001);

    const sorted = frameWindowMs.slice().sort((a, b) => a - b);
    const idx95 = Math.min(n - 1, Math.floor(0.95 * (n - 1)));
    const p95FrameMs = sorted[idx95];
    stats.p5Fps = 1000 / Math.max(p95FrameMs, 0.001);
  }

  function tick(now: number): void {
    if (disposed) return;
    rafId = window.requestAnimationFrame(tick);

    if (startTimestamp === 0) {
      startTimestamp = now;
      lastTimestamp = now;
    }

    const rawMs = now - lastTimestamp;
    lastTimestamp = now;
    recordFrameTiming(rawMs);

    const dt = Math.min(Math.max(rawMs / 1000, 0), 0.1);
    const elapsed = (now - startTimestamp) / 1000;

    if (opticalPass) {
      opticalPass.uniforms.uTime.value = elapsed;
    }

    for (const fn of tickCallbacks) {
      fn(dt, elapsed);
    }
    applyCameraOverrideIfActive();

    heroFlushedThisFrame = false;
    if (renderOverride) {
      resetRenderAccumulators();
      const t0 = performance.now();
      renderOverride(dt, elapsed);
      const cpuMs = performance.now() - t0;
      if (!heroFlushedThisFrame) {
        flushRenderStats(cpuMs);
      }
    } else {
      renderHero();
    }
  }

  function handleResize(): void {
    if (disposed) return;
    const next = readContainerSize(container);
    const nextDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (
      next.width === viewportWidth &&
      next.height === viewportHeight &&
      nextDpr === currentDpr
    ) {
      return;
    }
    viewportWidth = next.width;
    viewportHeight = next.height;
    currentDpr = nextDpr;

    camera.aspect = viewportWidth / Math.max(viewportHeight, 1);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(viewportWidth, viewportHeight, true);
  }

  window.addEventListener('resize', handleResize);
  let resizeObserver: ResizeObserver | null = null;
  if (
    container !== document.body &&
    container !== document.documentElement &&
    typeof ResizeObserver !== 'undefined'
  ) {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
  }

  function onTick(fn: (dt: number, elapsed: number) => void): () => void {
    tickCallbacks.add(fn);
    return () => {
      tickCallbacks.delete(fn);
    };
  }

  function setRenderOverride(fn: ((dt: number, elapsed: number) => void) | null): void {
    renderOverride = fn;
  }

  function setCameraOverride(override: CameraOverrideSpec | null): void {
    cameraOverride = override
      ? {
          position: [override.position[0], override.position[1], override.position[2]],
          target: [override.target[0], override.target[1], override.target[2]],
          ...(override.fov !== undefined ? { fov: override.fov } : {}),
        }
      : null;
    applyCameraOverrideIfActive();
  }

  function setGtaoEnabled(enabled: boolean): void {
    if (gtaoPass) {
      gtaoPass.enabled = enabled;
    }
  }

  function pause(): void {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function renderFrame(timeSec: number): void {
    if (disposed) return;
    // Pause live rAF cleanly so offline frame stepping is 100% deterministic
    pause();

    const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
    const dt =
      lastManualTimeSec !== null ? Math.min(Math.max(safeTime - lastManualTimeSec, 0), 0.25) : 0;
    lastManualTimeSec = safeTime;

    if (opticalPass) {
      opticalPass.uniforms.uTime.value = safeTime;
    }

    for (const fn of tickCallbacks) {
      fn(dt, safeTime);
    }
    applyCameraOverrideIfActive();

    heroFlushedThisFrame = false;
    if (renderOverride) {
      resetRenderAccumulators();
      const t0 = performance.now();
      renderOverride(dt, safeTime);
      const cpuMs = performance.now() - t0;
      if (!heroFlushedThisFrame) {
        flushRenderStats(cpuMs);
      }
    } else {
      renderHero();
    }
  }

  // Expose deterministic renderFrame hook on window.__stageblock for `stageblock record`
  const stageWindow = window as unknown as {
    __stageblock?: Record<string, unknown>;
  };
  if (!stageWindow.__stageblock) {
    stageWindow.__stageblock = {
      renderFrame,
      getStats: () => ({ ...stats }),
    };
  } else {
    stageWindow.__stageblock.renderFrame = renderFrame;
  }

  function start(): void {
    if (disposed || rafId !== null) return;
    lastTimestamp = 0;
    startTimestamp = 0;
    lastManualTimeSec = null;
    recordedFrames = 0;
    frameWindowMs.length = 0;
    rafId = window.requestAnimationFrame(tick);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    window.removeEventListener('resize', handleResize);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }

    tickCallbacks.clear();
    renderOverride = null;

    // Restore original renderer methods
    renderer.render = origRender;
    renderer.info.autoReset = origAutoReset;

    if (gtaoPass) {
      gtaoPass.dispose();
      const gtaoCompat = gtaoPass as unknown as {
        gtaoMaterial?: THREE.Material;
        blendMaterial?: THREE.Material;
      };
      gtaoCompat.gtaoMaterial?.dispose();
      gtaoCompat.blendMaterial?.dispose();
    }
    sanitizePass.dispose();
    if (bloomPass) {
      bloomPass.dispose();
    }
    outputPass.dispose();
    if (opticalPass) {
      opticalPass.dispose();
    }
    composer.dispose();
    blitGeometry.dispose();
    blitMaterial.dispose();
    renderer.dispose();

    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
    if (benchWindow.__BENCH_RENDERER__ === renderer) {
      delete benchWindow.__BENCH_RENDERER__;
    }
  }

  return {
    renderer,
    scene,
    camera,
    composer,
    gtaoPass,
    opticalPass,
    gltfLoader,
    stats,
    setGtaoEnabled,
    renderHero,
    renderFrame,
    onTick,
    setRenderOverride,
    setCameraOverride,
    start,
    pause,
    dispose,
  };
}
