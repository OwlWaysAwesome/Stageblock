import type { StageHandle, StageOptions, StageQualityTier } from './stage';
import {
  attachDirectorLens,
  type DirectorLensHandle,
  type LensMode,
} from './lens';
import {
  buildSceneFromSpec,
  type BuiltSceneHandle,
  type ScenePatch,
  type ScenePatchResult,
  type StageblockSceneSpec,
} from './scene';
import {
  attachWebGpuDirectorApi,
  createForwardStage,
  type WebGpuStageHandle,
} from './webgpu';

export type StageblockViewerRendererMode = 'auto' | 'webgl2' | 'webgpu';

export const STAGEBLOCK_VIEWER_ATTRIBUTES = [
  'spec',
  'lens',
  'quality',
  'renderer',
] as const;

const VALID_QUALITY_TIERS = new Set<StageQualityTier>([
  'auto',
  'performance',
  'balanced',
  'cinema',
]);

const VALID_LENS_MODES = new Set<LensMode>([
  'sheet',
  'clay',
  'ortho',
  'bounds',
  'hud',
  'compare',
  'studio',
  'depth',
  'normals',
  'albedo',
  'roughness',
]);

const VALID_RENDERER_MODES = new Set<StageblockViewerRendererMode>([
  'auto',
  'webgl2',
  'webgpu',
]);

// Node-safe base class so importing viewer.ts in SSR/Node never throws ReferenceError
const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== 'undefined'
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

function parseQualityAttribute(raw: string | null): StageQualityTier | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase() as StageQualityTier;
  return VALID_QUALITY_TIERS.has(trimmed) ? trimmed : undefined;
}

function parseLensAttribute(raw: string | null): LensMode | null | undefined {
  if (raw === null) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '' || trimmed === 'none' || trimmed === 'off' || trimmed === 'false') {
    return null;
  }
  return VALID_LENS_MODES.has(trimmed as LensMode) ? (trimmed as LensMode) : undefined;
}

function parseRendererAttribute(raw: string | null): StageblockViewerRendererMode {
  if (!raw) return 'auto';
  const trimmed = raw.trim().toLowerCase() as StageblockViewerRendererMode;
  return VALID_RENDERER_MODES.has(trimmed) ? trimmed : 'auto';
}

function resolveBaseUrl(url: string): string | undefined {
  try {
    const origin =
      typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : 'http://localhost/';
    return new URL(url, origin).toString();
  } catch {
    return undefined;
  }
}

/**
 * Zero-dependency `<stageblock-viewer>` Web Component for embedding declarative
 * `StageblockSceneSpec` worlds in React, Next.js, Vue, Svelte, Astro, or plain HTML.
 *
 * Attributes:
 * - `spec`: URL to a `scene.stageblock.json` file or an inline JSON spec string
 * - `lens`: optional Director's Lens mode (`studio`, `sheet`, `depth`, `normals`, etc.)
 * - `quality`: `'auto' | 'performance' | 'balanced' | 'cinema'`
 * - `renderer`: `'auto' | 'webgl2' | 'webgpu'`
 */
export class StageblockViewerElement extends BaseHTMLElement {
  static get observedAttributes(): string[] {
    return [...STAGEBLOCK_VIEWER_ATTRIBUTES];
  }

  private _root: ShadowRoot | HTMLElement | null = null;
  private _viewport: HTMLDivElement | null = null;
  private _errorEl: HTMLDivElement | null = null;
  private _sceneHandle: BuiltSceneHandle | null = null;
  private _inlineLens: DirectorLensHandle | null = null;
  private _lastSpecInput: StageblockSceneSpec | string | null = null;
  private _disposeWebGpuDirector: (() => void) | null = null;
  private _resizeObserver: ResizeObserver | null = null;
  private _intersectionObserver: IntersectionObserver | null = null;
  private _isVisible = true;
  private _isConnected = false;
  private _loadGeneration = 0;

  constructor() {
    super();
    if (typeof document !== 'undefined') {
      this._initDom();
    }
  }

  get sceneHandle(): BuiltSceneHandle | null {
    return this._sceneHandle;
  }

  get stage(): StageHandle | null {
    return this._sceneHandle?.stage ?? null;
  }

  get spec(): string | null {
    return typeof this.getAttribute === 'function' ? this.getAttribute('spec') : null;
  }

  set spec(value: string | null) {
    if (typeof this.setAttribute !== 'function') return;
    if (value === null) {
      this.removeAttribute('spec');
    } else {
      this.setAttribute('spec', value);
    }
  }

  get lens(): LensMode | null {
    const raw = typeof this.getAttribute === 'function' ? this.getAttribute('lens') : null;
    return parseLensAttribute(raw) ?? null;
  }

  set lens(value: LensMode | null) {
    if (typeof this.setAttribute !== 'function') return;
    if (value === null) {
      this.removeAttribute('lens');
    } else {
      this.setAttribute('lens', value);
    }
  }

  get quality(): StageQualityTier {
    const raw = typeof this.getAttribute === 'function' ? this.getAttribute('quality') : null;
    return parseQualityAttribute(raw) ?? 'balanced';
  }

  set quality(value: StageQualityTier) {
    if (typeof this.setAttribute !== 'function') return;
    this.setAttribute('quality', value);
  }

  get renderer(): StageblockViewerRendererMode {
    const raw = typeof this.getAttribute === 'function' ? this.getAttribute('renderer') : null;
    return parseRendererAttribute(raw);
  }

  set renderer(value: StageblockViewerRendererMode) {
    if (typeof this.setAttribute !== 'function') return;
    this.setAttribute('renderer', value);
  }

  private _initDom(): void {
    if (this._viewport || typeof document === 'undefined') return;

    if (typeof this.attachShadow === 'function') {
      this._root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `
        :host {
          display: block;
          position: relative;
          width: 100%;
          height: 100%;
          min-height: 240px;
          overflow: hidden;
          background: #0b0e14;
        }
        .sb-viewer-viewport {
          position: relative;
          width: 100%;
          height: 100%;
          overflow: hidden;
        }
        .sb-viewer-error {
          position: absolute;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: 20px;
          box-sizing: border-box;
          background: rgba(11, 14, 20, 0.92);
          color: #e2e8f0;
          font: 13px/1.45 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          text-align: center;
          z-index: 10;
        }
        .sb-viewer-error-title {
          font-weight: 600;
          color: #f87171;
          font-size: 14px;
        }
        .sb-viewer-error-msg {
          max-width: 480px;
          color: #cbd5e1;
          word-break: break-word;
        }
      `;
      this._root.appendChild(style);
    } else {
      this._root = this as unknown as HTMLElement;
    }

    const vp = document.createElement('div');
    vp.className = 'sb-viewer-viewport';
    this._root.appendChild(vp);
    this._viewport = vp;
  }

  private _clearError(): void {
    if (this._errorEl) {
      this._errorEl.remove();
      this._errorEl = null;
    }
  }

  private _showError(title: string, message: string): void {
    if (typeof document === 'undefined') return;
    this._initDom();
    if (!this._root) return;
    this._clearError();

    const box = document.createElement('div');
    box.className = 'sb-viewer-error';
    box.setAttribute('role', 'alert');

    const titleEl = document.createElement('div');
    titleEl.className = 'sb-viewer-error-title';
    titleEl.textContent = title;

    const msgEl = document.createElement('div');
    msgEl.className = 'sb-viewer-error-msg';
    msgEl.textContent = message;

    box.appendChild(titleEl);
    box.appendChild(msgEl);
    this._root.appendChild(box);
    this._errorEl = box;

    this._emitEvent('stageblock-error', { title, message });
  }

  private _emitEvent(name: string, detail: Record<string, unknown>): void {
    if (typeof CustomEvent === 'undefined' || typeof this.dispatchEvent !== 'function') return;
    try {
      this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
    } catch {
      // Ignore event dispatch errors in minimal DOM shims
    }
  }

  private _syncViewportSize(): void {
    if (!this._sceneHandle || !this._viewport) return;
    const rect = this._viewport.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const { stage } = this._sceneHandle;
    // Stages created by `createStage` manage their own DPR-aware renderer + composer + pass sizing
    // via ResizeObserver / window resize; avoid calling composer.setSize directly which fights it.
    if (stage.composer) {
      if (typeof window !== 'undefined' && typeof Event === 'function') {
        window.dispatchEvent(new Event('resize'));
      }
      return;
    }
    stage.camera.aspect = w / h;
    stage.camera.updateProjectionMatrix();
    if (typeof stage.renderer?.setSize === 'function') {
      stage.renderer.setSize(w, h, false);
    }
  }

  private _setupObservers(): void {
    if (typeof ResizeObserver !== 'undefined' && this._viewport && !this._resizeObserver) {
      this._resizeObserver = new ResizeObserver(() => {
        this._syncViewportSize();
      });
      this._resizeObserver.observe(this._viewport);
    }

    if (typeof IntersectionObserver !== 'undefined' && !this._intersectionObserver) {
      this._intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          const visible = entry.isIntersecting;
          if (visible === this._isVisible) return;
          this._isVisible = visible;
          if (this._sceneHandle) {
            if (visible) {
              this._sceneHandle.stage.start();
            } else {
              this._sceneHandle.stage.pause();
            }
          }
          this._emitEvent('stageblock-visibility', { visible });
        },
        { threshold: 0.01 },
      );
      this._intersectionObserver.observe(this as unknown as Element);
    }
  }

  private _teardownObservers(): void {
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this._intersectionObserver) {
      this._intersectionObserver.disconnect();
      this._intersectionObserver = null;
    }
  }

  connectedCallback(): void {
    this._isConnected = true;
    this._initDom();
    this._setupObservers();
    const rawSpec = this.spec;
    if (rawSpec && rawSpec.trim().length > 0) {
      void this.loadSpec(rawSpec);
    }
  }

  disconnectedCallback(): void {
    this._isConnected = false;
    this._teardownObservers();
    this.dispose();
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this._isConnected) return;

    if (name === 'lens' && this._sceneHandle) {
      const mode = parseLensAttribute(newValue);
      if (mode !== undefined) {
        const activeLens = this._sceneHandle.lens ?? this._inlineLens;
        if (activeLens) {
          activeLens.setLens(mode);
          return;
        }
        if (mode !== null) {
          try {
            const heroEntity = Array.from(this._sceneHandle.entities.values()).find(
              (obj) => (obj.userData?.stageblock as { role?: string } | undefined)?.role === 'hero',
            );
            this._inlineLens = attachDirectorLens(this._sceneHandle.stage, {
              heroRoot: heroEntity,
              defaultMode: mode,
              sky: this._sceneHandle.sky ?? undefined,
            });
            return;
          } catch {
            // Fall through to full reload if in-place lens attachment is unsupported
          }
        } else {
          return;
        }
      }
    }

    if (name === 'spec' || name === 'quality' || name === 'renderer' || name === 'lens') {
      const rawSpec = this.spec;
      if (rawSpec && rawSpec.trim().length > 0) {
        void this.loadSpec(rawSpec);
      } else if (name === 'spec') {
        this._lastSpecInput = null;
        this.dispose();
      } else if (this._lastSpecInput !== null) {
        void this.loadSpec(this._lastSpecInput);
      }
    }
  }

  /**
   * Loads and mounts a `StageblockSceneSpec` object, inline JSON string, or URL into this viewer.
   */
  async loadSpec(specOrUrl: StageblockSceneSpec | string): Promise<BuiltSceneHandle | null> {
    const gen = ++this._loadGeneration;
    const startedConnected = this._isConnected;
    this._lastSpecInput = specOrUrl;
    this._clearError();

    let parsedSpec: StageblockSceneSpec;
    let baseUrl: string | undefined;

    try {
      if (typeof specOrUrl === 'string') {
        const trimmed = specOrUrl.trim();
        if (!trimmed) {
          this._lastSpecInput = null;
          this.dispose();
          return null;
        }
        if (trimmed.startsWith('{')) {
          parsedSpec = JSON.parse(trimmed) as StageblockSceneSpec;
        } else {
          if (typeof fetch !== 'function') {
            throw new Error('Global fetch() is unavailable to load remote spec URL.');
          }
          const res = await fetch(trimmed);
          if (!res.ok) {
            throw new Error(`Failed to fetch scene spec "${trimmed}" (HTTP ${res.status}).`);
          }
          parsedSpec = (await res.json()) as StageblockSceneSpec;
          baseUrl = resolveBaseUrl(trimmed);
        }
      } else {
        parsedSpec = specOrUrl;
      }
    } catch (err) {
      if (gen === this._loadGeneration) {
        const msg = err instanceof Error ? err.message : String(err);
        this._showError('Failed to load Stageblock scene spec', msg);
      }
      return null;
    }

    if (gen !== this._loadGeneration || (startedConnected && !this._isConnected)) {
      return null;
    }

    // Dispose any previously mounted scene cleanly before creating the next one
    if (this._inlineLens) {
      this._inlineLens.dispose();
      this._inlineLens = null;
    }
    if (this._disposeWebGpuDirector) {
      this._disposeWebGpuDirector();
      this._disposeWebGpuDirector = null;
    }
    if (this._sceneHandle) {
      this._sceneHandle.dispose();
      this._sceneHandle = null;
    }
    if (this._viewport) {
      this._viewport.replaceChildren();
    }

    const rendererMode = this.renderer;
    const lensAttr = parseLensAttribute(
      typeof this.getAttribute === 'function' ? this.getAttribute('lens') : null,
    );
    const qualityAttr = parseQualityAttribute(
      typeof this.getAttribute === 'function' ? this.getAttribute('quality') : null,
    );

    let activeWebGpuStage: WebGpuStageHandle | null = null;
    const createStageFn =
      rendererMode === 'webgpu'
        ? async (stageOpts: StageOptions): Promise<StageHandle> => {
            const fwd = await createForwardStage({
              ...stageOpts,
              preferWebGpu: true,
              fallbackToWebGL: true,
              fallbackMode: 'webgl-stage',
            });
            if (fwd.stage.webglStage) {
              return fwd.stage.webglStage;
            }
            activeWebGpuStage = fwd.stage;
            return fwd.stage as unknown as StageHandle;
          }
        : undefined;

    try {
      const built = await buildSceneFromSpec(parsedSpec, {
        container: this._viewport ?? undefined,
        quality: qualityAttr,
        lensMode: lensAttr,
        attachLens: lensAttr !== undefined ? true : undefined,
        baseUrl,
        createStageFn,
        autoStart: false,
      });

      if (gen !== this._loadGeneration || (startedConnected && !this._isConnected)) {
        built.dispose();
        return null;
      }

      this._sceneHandle = built;
      if (activeWebGpuStage && !built.lens) {
        const heroEntity = Array.from(built.entities.values()).find(
          (obj) => (obj.userData?.stageblock as { role?: string } | undefined)?.role === 'hero',
        );
        this._disposeWebGpuDirector = attachWebGpuDirectorApi(activeWebGpuStage, {
          heroRoot: heroEntity,
        });
      }
      this._syncViewportSize();
      if (this._isVisible) {
        built.stage.start();
      }
      this._emitEvent('stageblock-ready', { handle: built });
      return built;
    } catch (err) {
      if (gen === this._loadGeneration) {
        const msg = err instanceof Error ? err.message : String(err);
        this._showError('Stageblock viewer initialization error', msg);
      }
      return null;
    }
  }

  /** Apply a live `ScenePatch` to the currently mounted scene. */
  patch(delta: ScenePatch): ScenePatchResult | null {
    if (!this._sceneHandle) return null;
    return this._sceneHandle.applyPatch(delta);
  }

  /** Cleanly cancel pending loads and dispose the active scene and WebGL resources. */
  dispose(): void {
    this._loadGeneration++;
    if (this._inlineLens) {
      this._inlineLens.dispose();
      this._inlineLens = null;
    }
    if (this._disposeWebGpuDirector) {
      this._disposeWebGpuDirector();
      this._disposeWebGpuDirector = null;
    }
    if (this._sceneHandle) {
      this._sceneHandle.dispose();
      this._sceneHandle = null;
    }
    if (this._viewport) {
      this._viewport.replaceChildren();
    }
    this._clearError();
  }
}

let defaultClassDefined = false;

/**
 * Registers `<stageblock-viewer>` (or a custom tag name) with `customElements`.
 * Safe no-op returning `false` in Node / SSR environments where `customElements` is undefined.
 */
export function defineStageblockViewer(tagName = 'stageblock-viewer'): boolean {
  if (typeof customElements === 'undefined' || typeof HTMLElement === 'undefined') {
    return false;
  }
  if (customElements.get(tagName)) {
    return true;
  }
  if (!defaultClassDefined) {
    defaultClassDefined = true;
    customElements.define(tagName, StageblockViewerElement);
    return true;
  }
  // Registering the same constructor under a second tag name throws NotSupportedError in browsers;
  // define a lightweight subclass so multiple tag names stay safe.
  class CustomStageblockViewerElement extends StageblockViewerElement {}
  customElements.define(tagName, CustomStageblockViewerElement);
  return true;
}
