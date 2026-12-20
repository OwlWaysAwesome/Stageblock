import type { ExplorerMode } from './controls.js';
import { ATMOSPHERE_PRESETS, PRESET_IDS, type PresetId } from './presets.js';
import type { BiomeId } from './worldGen.js';

export interface HudTelemetry {
  x: number;
  z: number;
  elevation: number;
  biome: BiomeId | string;
  activeChunks: number;
  fps: number;
}

export interface ExplorerHudOptions {
  container?: HTMLElement;
  initialMode: ExplorerMode;
  initialPreset: PresetId;
  backendLabel?: string;
  onModeToggle: () => void;
  onSelectPreset: (id: PresetId) => void;
}

export interface ExplorerHudHandle {
  isVisible(): boolean;
  setVisible(visible: boolean): void;
  toggle(): boolean;
  setMode(mode: ExplorerMode): void;
  setActivePreset(id: PresetId): void;
  update(telemetry: HudTelemetry, force?: boolean): void;
  dispose(): void;
}

const BIOME_LABELS: Record<string, string> = {
  'alpine-meadow': 'Alpine Meadow',
  'mossy-pine': 'Mossy Pine',
  'rocky-cliff': 'Rocky Cliff',
  'snow-ridge': 'Snow Ridge',
  'river-valley': 'River Valley',
};

export function shouldAutoHideHud(search = '', isWebdriver = false): boolean {
  const params = new URLSearchParams(search);
  if (params.get('hud') === '1') return false;
  if (params.get('clean') === '1') return true;
  if (params.has('lens') && (params.get('lens') ?? '').trim().length > 0) return true;
  if (isWebdriver) return true;
  return false;
}

function formatBiome(biome: string): string {
  return BIOME_LABELS[biome] ?? biome;
}

export function createExplorerHud(opts: ExplorerHudOptions): ExplorerHudHandle {
  const host = opts.container ?? document.body;
  const search = typeof window !== 'undefined' && window.location ? window.location.search : '';
  const isWebdriver = typeof navigator !== 'undefined' && navigator.webdriver === true;
  let visible = !shouldAutoHideHud(search, isWebdriver);
  let disposed = false;
  let lastDomUpdateMs = -Infinity;

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    .inf-hud-root {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 40;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      color: rgba(244, 247, 250, 0.92);
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }
    .inf-hud-panel {
      pointer-events: auto;
      background: rgba(11, 15, 22, 0.54);
      backdrop-filter: blur(14px) saturate(1.18);
      -webkit-backdrop-filter: blur(14px) saturate(1.18);
      border: 1px solid rgba(255, 255, 255, 0.13);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
      border-radius: 12px;
    }
    .inf-hud-telemetry {
      position: absolute;
      top: 16px;
      left: 16px;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 8px 14px;
      pointer-events: none;
      font-size: 11.5px;
      letter-spacing: 0.015em;
    }
    .inf-hud-metric {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .inf-hud-k {
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: rgba(210, 222, 236, 0.56);
      font-weight: 600;
    }
    .inf-hud-v {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 11.5px;
      font-weight: 500;
      color: rgba(248, 250, 252, 0.94);
      white-space: nowrap;
    }
    .inf-hud-sep {
      width: 1px;
      height: 22px;
      background: rgba(255, 255, 255, 0.12);
    }
    .inf-hud-controls-wrap {
      position: absolute;
      right: 16px;
      bottom: 16px;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 7px;
    }
    .inf-hud-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px;
    }
    .inf-hud-divider {
      width: 1px;
      height: 20px;
      background: rgba(255, 255, 255, 0.12);
      margin: 0 2px;
    }
    .inf-hud-btn {
      appearance: none;
      border: 1px solid transparent;
      background: rgba(255, 255, 255, 0.05);
      color: rgba(232, 239, 247, 0.82);
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 500;
      letter-spacing: 0.01em;
      padding: 6px 10px;
      border-radius: 8px;
      cursor: pointer;
      transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
      white-space: nowrap;
    }
    .inf-hud-btn:hover {
      background: rgba(255, 255, 255, 0.13);
      color: #ffffff;
    }
    .inf-hud-btn[data-active='true'] {
      background: rgba(255, 214, 158, 0.18);
      border-color: rgba(255, 214, 158, 0.48);
      color: #ffe8c7;
      font-weight: 600;
    }
    .inf-hud-mode-btn {
      min-width: 72px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      background: rgba(125, 196, 255, 0.14);
      border-color: rgba(125, 196, 255, 0.34);
      color: #dbeeff;
      font-weight: 600;
    }
    .inf-hud-mode-btn[data-mode='fly'] {
      background: rgba(134, 239, 172, 0.16);
      border-color: rgba(134, 239, 172, 0.4);
      color: #dcfce7;
    }
    .inf-hud-hints {
      font-size: 10.5px;
      letter-spacing: 0.02em;
      color: rgba(236, 242, 248, 0.62);
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
      padding: 0 4px;
    }
  `;
  document.head.appendChild(styleEl);

  const root = document.createElement('div');
  root.className = 'inf-hud-root';
  root.style.display = visible ? 'block' : 'none';

  // Top-left telemetry pill
  const telemetryEl = document.createElement('div');
  telemetryEl.className = 'inf-hud-panel inf-hud-telemetry';

  const makeMetric = (label: string, initial: string): { wrap: HTMLDivElement; val: HTMLSpanElement } => {
    const wrap = document.createElement('div');
    wrap.className = 'inf-hud-metric';
    const k = document.createElement('span');
    k.className = 'inf-hud-k';
    k.textContent = label;
    const val = document.createElement('span');
    val.className = 'inf-hud-v';
    val.textContent = initial;
    wrap.appendChild(k);
    wrap.appendChild(val);
    return { wrap, val };
  };

  const makeSep = (): HTMLDivElement => {
    const d = document.createElement('div');
    d.className = 'inf-hud-sep';
    return d;
  };

  const mCoords = makeMetric('Coords', '0.0, 0.0');
  const mElev = makeMetric('Elev', '0.0 m');
  const mBiome = makeMetric('Biome', 'Alpine Meadow');
  const mChunks = makeMetric('Chunks', '49');
  const mFps = makeMetric(opts.backendLabel ? `FPS (${opts.backendLabel})` : 'FPS', '60');

  telemetryEl.append(
    mCoords.wrap,
    makeSep(),
    mElev.wrap,
    makeSep(),
    mBiome.wrap,
    makeSep(),
    mChunks.wrap,
    makeSep(),
    mFps.wrap,
  );
  root.appendChild(telemetryEl);

  // Bottom-right control bar
  const controlsWrap = document.createElement('div');
  controlsWrap.className = 'inf-hud-controls-wrap';

  const bar = document.createElement('div');
  bar.className = 'inf-hud-panel inf-hud-bar';

  const stopCanvasPointer = (el: HTMLElement): void => {
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('pointerup', (e) => e.stopPropagation());
  };
  stopCanvasPointer(bar);

  const modeBtn = document.createElement('button');
  modeBtn.type = 'button';
  modeBtn.className = 'inf-hud-btn inf-hud-mode-btn';
  modeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    opts.onModeToggle();
  });
  bar.appendChild(modeBtn);

  const div1 = document.createElement('div');
  div1.className = 'inf-hud-divider';
  bar.appendChild(div1);

  const presetButtons = new Map<PresetId, HTMLButtonElement>();
  for (const id of PRESET_IDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inf-hud-btn';
    btn.textContent = ATMOSPHERE_PRESETS[id].label;
    btn.dataset.preset = id;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onSelectPreset(id);
    });
    presetButtons.set(id, btn);
    bar.appendChild(btn);
  }

  const div2 = document.createElement('div');
  div2.className = 'inf-hud-divider';
  bar.appendChild(div2);

  const hideBtn = document.createElement('button');
  hideBtn.type = 'button';
  hideBtn.className = 'inf-hud-btn';
  hideBtn.textContent = 'Hide [H]';
  hideBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setVisible(false);
  });
  bar.appendChild(hideBtn);

  const hints = document.createElement('div');
  hints.className = 'inf-hud-hints';
  hints.textContent =
    'WASD / Arrows Move · Drag or Click Look · Space Jump/Up · C Down · Shift Sprint · F Walk/Fly · H HUD';

  controlsWrap.append(bar, hints);
  root.appendChild(controlsWrap);
  host.appendChild(root);

  function setMode(mode: ExplorerMode): void {
    modeBtn.dataset.mode = mode;
    modeBtn.textContent = mode === 'fly' ? 'Fly [F]' : 'Walk [F]';
  }

  function setActivePreset(activeId: PresetId): void {
    for (const [id, btn] of presetButtons) {
      btn.dataset.active = id === activeId ? 'true' : 'false';
    }
  }

  function setVisible(next: boolean): void {
    visible = next;
    root.style.display = visible ? 'block' : 'none';
  }

  function toggle(): boolean {
    setVisible(!visible);
    return visible;
  }

  function update(telemetry: HudTelemetry, force = false): void {
    if (disposed || !visible) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - lastDomUpdateMs < 100) return;
    lastDomUpdateMs = now;

    mCoords.val.textContent = `${telemetry.x.toFixed(1)}, ${telemetry.z.toFixed(1)}`;
    mElev.val.textContent = `${telemetry.elevation.toFixed(1)} m`;
    mBiome.val.textContent = formatBiome(telemetry.biome);
    mChunks.val.textContent = String(telemetry.activeChunks);
    mFps.val.textContent = `${Math.max(0, Math.round(telemetry.fps))}`;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    root.remove();
    styleEl.remove();
  }

  setMode(opts.initialMode);
  setActivePreset(opts.initialPreset);

  return {
    isVisible: () => visible,
    setVisible,
    toggle,
    setMode,
    setActivePreset,
    update,
    dispose,
  };
}
