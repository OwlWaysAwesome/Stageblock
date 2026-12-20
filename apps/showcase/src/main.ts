import './style.css';
import {
  ALLEY_V1,
  ALLEY_V2,
  SCENES,
  SUMMARY,
  formatPassRate,
  pctDelta,
  type SceneId,
  type SceneMeta,
} from './data';

type ViewMode = 'compare' | 'live' | 'sheet';
type TrackId = 'baseline' | 'stageblock';
type V09ViewerMode = 'card' | 'live' | 'sheet';
type V10ViewerMode = 'card' | 'live' | 'sheet';

interface AppState {
  sceneId: SceneId;
  mode: ViewMode;
  splitPct: number;
  sheetLive: boolean;
  mobileTrack: TrackId;
  isDesktop: boolean;
  v09Mode: V09ViewerMode;
  v10Mode: V10ViewerMode;
}

const desktopMedia = window.matchMedia('(min-width: 900px)');

const state: AppState = {
  sceneId: '03-highland',
  mode: 'compare',
  splitPct: 50,
  sheetLive: false,
  mobileTrack: 'stageblock',
  isDesktop: desktopMedia.matches,
  v09Mode: 'card',
  v10Mode: 'card',
};

const V10_DEMO_URL = './demos/v10-geo-showcase/index.html';
const V10_SHEET_URL = './demos/v10-geo-showcase/index.html?lens=sheet';
const V10_WEBGPU_URL = './demos/v10-geo-showcase/index.html?renderer=webgpu';

const V10_FEATURES = [
  { name: 'stageblock mcp', detail: 'Stdio JSON-RPC server exposing all 8 tools + inline PNG screenshots' },
  { name: 'fetch-geo + tiles.ts', detail: 'Keyless OSM buildings/roads + Terrarium DEM + optional 3D Tiles fallback' },
  { name: 'webgpu.ts + TSL', detail: 'Opt-in three/webgpu forward stage + createTslPbrMaterial (?renderer=webgpu)' },
  { name: 'geo.ts + audit()', detail: 'Grounded Civic Monument inside 16-building city plaza (0 float, 0 overlap)' },
];

const V09_DEMO_URL = './demos/v09-living-world/index.html';
const V09_SHEET_URL = './demos/v09-living-world/index.html?lens=sheet';

const V09_FEATURES = [
  { name: 'terrain.ts', detail: '4-layer splatmap + spline-carved river gorge & plateau' },
  { name: 'water.ts', detail: 'Spline rivers + waterfall cascade + plunge pool foam' },
  { name: 'sky.ts', detail: 'Golden-hour Rayleigh/Mie sky + animated volumetric clouds' },
  { name: 'csm.ts', detail: '3-cascade directional shadows chained to sky.sunLight' },
  { name: 'probes.ts', detail: 'Sanctuary interior reflection probe + bounce light' },
  { name: 'fx.ts', detail: 'GPU instanced waterfall spray, fireflies & drifting leaves' },
  { name: 'stage.ts', detail: 'Linear-HDR Depth of Field + Kodak-Warm 3D LUT + KTX2' },
];

const WORKFLOW_STEPS = [
  {
    num: '01',
    name: 'Init',
    desc: 'Scaffold pure TypeScript Stage Kit modules into your project and wire Three.js Vite deduplication.',
    cmd: 'npx stageblock init --install-skill && npx stageblock add --all',
  },
  {
    num: '02',
    name: 'Fetch',
    desc: 'Pull CC0 HDRIs, 1K WebP PBR maps, and Meshopt-decimated GLBs inside a strict download budget.',
    cmd: 'npx stageblock fetch "overcast coastal sky" --type hdri --out assets',
  },
  {
    num: '03',
    name: 'Layout',
    desc: 'Ground hero props semantically on terrain slopes, fit shadow frustums tightly, and guard camera orbit.',
    cmd: 'place(cairn).on(terrain, { sink: 0.02, role: "hero" }); fitShadowFrustum(rig.sunLight, [cairn]);',
  },
  {
    num: '04',
    name: 'Audit',
    desc: 'Inspect Hero, Clay, Top, Front, and Side panels plus spatial floating, overlap, and FPS telemetry.',
    cmd: 'attachDirectorLens(stage, { heroRoot }); window.__stageblock.audit();',
  },
];

function getScene(id: SceneId): SceneMeta {
  return SCENES.find((s) => s.id === id) ?? SCENES[0];
}

function formatNum(val: number, decimals = 0): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function unmountAllIframes(container: HTMLElement | null): void {
  if (!container) return;
  const iframes = Array.from(container.querySelectorAll('iframe'));
  for (const frame of iframes) {
    try {
      frame.src = 'about:blank';
    } catch {
      // ignore cross-frame teardown errors
    }
    frame.remove();
  }
}

const appRoot = document.getElementById('app');
if (!appRoot) {
  throw new Error('Missing #app mount node');
}

function buildPageSkeleton(): void {
  const locDeltaStr = `${SUMMARY.sceneLocDeltaPct.toFixed(1)}%`;
  const alleyCallsDelta = pctDelta(ALLEY_V1.drawCalls, ALLEY_V2.drawCalls).toFixed(1);
  const alleyAssetsDelta = pctDelta(ALLEY_V1.assetsMB, ALLEY_V2.assetsMB).toFixed(1);
  const alleyCpuDelta = pctDelta(ALLEY_V1.cpuRenderMs, ALLEY_V2.cpuRenderMs).toFixed(1);

  const workflowHtml = WORKFLOW_STEPS.map(
    (step) => `
      <div class="workflow-row">
        <div class="workflow-step">
          <span class="workflow-num">${step.num}</span>
          <span class="workflow-name">${step.name}</span>
        </div>
        <div class="workflow-body">
          <p class="workflow-desc">${step.desc}</p>
          <pre class="workflow-code"><code>${step.cmd}</code></pre>
        </div>
        <button type="button" class="copy-btn" data-copy-text="${step.cmd.replace(/"/g, '&quot;')}">
          Copy
        </button>
      </div>
    `,
  ).join('');

  const fullLedgerRows = SCENES.map((s) => {
    const locDelta = pctDelta(s.baseline.sceneLoc, s.stageblock.sceneLoc).toFixed(1);
    const chromeLabel = s.baseline.chromeFree ? 'Both clean' : 'Stageblock clean only';
    return `
      <tr>
        <td class="metric-name">${s.label}</td>
        <td class="num">${formatNum(s.baseline.sceneLoc)} vs ${formatNum(s.stageblock.sceneLoc)} (${locDelta}%)</td>
        <td class="num">${s.stageblock.assetsMB.toFixed(2)} MB</td>
        <td class="num">${s.baseline.avgFps.toFixed(1)} vs ${s.stageblock.avgFps.toFixed(1)}</td>
        <td class="num">${formatNum(s.baseline.drawCalls)} vs ${formatNum(s.stageblock.drawCalls)}</td>
        <td class="is-amber">${s.stageblock.audit.pass ? 'PASS' : 'FAIL'} (${s.stageblock.audit.warnings.length} warn)</td>
        <td>${chromeLabel}</td>
      </tr>
    `;
  }).join('');

  appRoot!.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <span class="brand-dot" aria-hidden="true"></span>
          <span>Stageblock</span>
          <span class="version-pill">v1.0.0</span>
        </div>
        <div class="topbar-right">
          <span class="topbar-tagline">Stageblock MCP · Real-World GIS · Opt-In WebGPU/TSL · Director Lens</span>
          <button type="button" class="install-pill" data-copy-text="npm i stageblock">
            <span>npm i stageblock</span>
            <span class="install-pill-action">Copy</span>
          </button>
        </div>
      </div>
    </header>

    <main class="page-shell">
      <section class="hero-stage" aria-label="Interactive Showdown Viewer">
        <div class="hero-header">
          <div class="hero-title-group">
            <h1 class="hero-title">5-Scene Clean-Room Showdown</h1>
            <p class="hero-sub" id="scene-subtitle"></p>
          </div>
          <div class="viewer-toolbar">
            <div class="scene-tabs" id="scene-tabs" role="tablist" aria-label="Benchmark Scenes"></div>
            <div class="mode-controls">
              <div class="segmented mobile-track-toggle" id="mobile-track-toggle" hidden>
                <button type="button" class="mode-btn" data-mobile-track="baseline">Baseline</button>
                <button type="button" class="mode-btn is-active" data-mobile-track="stageblock">Stageblock v0.2</button>
              </div>
              <div class="segmented" id="mode-switch" role="tablist" aria-label="Viewer Modes">
                <button type="button" class="mode-btn is-active" data-mode="compare">Compare</button>
                <button type="button" class="mode-btn" data-mode="live">Live 3D</button>
                <button type="button" class="mode-btn" data-mode="sheet">Contact Sheet</button>
              </div>
            </div>
          </div>
        </div>

        <div class="stage-frame" id="stage-frame">
          <div class="stage-body" id="stage-body"></div>
        </div>

        <div class="telemetry-strip" id="telemetry-strip"></div>
      </section>

      <section class="section-block" aria-labelledby="v10-heading">
        <div class="section-head">
          <div>
            <p class="section-kicker">v1.0 Real-World GIS + Stageblock MCP + WebGPU/TSL</p>
            <h2 class="section-title" id="v10-heading">Civic Plaza — OSM + DEM City Context &amp; Opt-In WebGPU</h2>
          </div>
          <div class="mode-controls">
            <div class="segmented" id="v10-mode-switch" role="tablist" aria-label="v1.0 Geo Showcase Modes">
              <button type="button" class="mode-btn is-active" data-v10-mode="card">Overview</button>
              <button type="button" class="mode-btn" data-v10-mode="live">Live 3D</button>
              <button type="button" class="mode-btn" data-v10-mode="sheet">Director Sheet</button>
            </div>
            <a
              class="copy-btn"
              href="${V10_WEBGPU_URL}"
              target="_blank"
              rel="noopener noreferrer"
              style="display:inline-flex;align-items:center;text-decoration:none;"
            >
              WebGPU (?renderer=webgpu)
            </a>
            <a
              class="copy-btn"
              href="${V10_DEMO_URL}"
              target="_blank"
              rel="noopener noreferrer"
              style="display:inline-flex;align-items:center;text-decoration:none;"
            >
              Open Standalone
            </a>
          </div>
        </div>

        <div class="stage-frame" id="v10-stage-frame" style="width:100%;aspect-ratio:16/9;">
          <div class="stage-body" id="v10-stage-body"></div>
        </div>

        <div class="telemetry-strip" style="margin-top:10px;">
          <div class="telemetry-items">
            <div class="telemetry-item">
              <span class="telemetry-k">Context</span>
              <span class="telemetry-v is-amber">16 OSM Buildings + 33x33 DEM</span>
            </div>
            <div class="telemetry-item">
              <span class="telemetry-k">Backends</span>
              <span class="telemetry-v">WebGL2 Default · WebGPU + TSL Opt-In</span>
            </div>
            <div class="telemetry-item">
              <span class="telemetry-k">MCP Server</span>
              <span class="telemetry-v">8 Stdio Tools + Inline PNGs</span>
            </div>
            <div class="telemetry-item">
              <span class="telemetry-k">Payload</span>
              <span class="telemetry-v">25.4 KB Offline Geo Manifest</span>
            </div>
          </div>
          <div class="telemetry-takeaway">
            Real-world GIS terrain &amp; city block context with WebGL2/WebGPU dual-backend forward stage
          </div>
        </div>
      </section>

      <section class="section-block" aria-labelledby="v09-heading">
        <div class="section-head">
          <div>
            <p class="section-kicker">v0.9 Living Worlds &amp; Studio Lighting</p>
            <h2 class="section-title" id="v09-heading">Cascading Sanctuary — All 7 v0.9 Modules Live</h2>
          </div>
          <div class="mode-controls">
            <div class="segmented" id="v09-mode-switch" role="tablist" aria-label="v0.9 Living World Modes">
              <button type="button" class="mode-btn is-active" data-v09-mode="card">Overview</button>
              <button type="button" class="mode-btn" data-v09-mode="live">Live 3D</button>
              <button type="button" class="mode-btn" data-v09-mode="sheet">Director Sheet</button>
            </div>
            <a
              class="copy-btn"
              href="${V09_DEMO_URL}"
              target="_blank"
              rel="noopener noreferrer"
              style="display:inline-flex;align-items:center;text-decoration:none;"
            >
              Open Standalone
            </a>
          </div>
        </div>

        <div class="stage-frame" id="v09-stage-frame" style="width:100%;aspect-ratio:16/9;">
          <div class="stage-body" id="v09-stage-body"></div>
        </div>

        <div class="telemetry-strip" style="margin-top:10px;">
          <div class="telemetry-items">
            <div class="telemetry-item">
              <span class="telemetry-k">Stack</span>
              <span class="telemetry-v is-amber">7 v0.9 Modules</span>
            </div>
            <div class="telemetry-item">
              <span class="telemetry-k">Shadows</span>
              <span class="telemetry-v">3-Cascade CSM</span>
            </div>
            <div class="telemetry-item">
              <span class="telemetry-k">Post</span>
              <span class="telemetry-v">HDR DOF + 3D LUT + MSAA 4x</span>
            </div>
            <div class="telemetry-item">
              <span class="telemetry-k">Assets</span>
              <span class="telemetry-v">Zero external media · Procedural + KTX2 ready</span>
            </div>
          </div>
          <div class="telemetry-takeaway">
            Interactive starter scene built with Stageblock v0.9 Stage Kit modules
          </div>
        </div>
      </section>

      <section class="section-block" aria-labelledby="aggregate-heading">
        <div class="section-head">
          <div>
            <p class="section-kicker">Audited Telemetry Ledger</p>
            <h2 class="section-title" id="aggregate-heading">5-Scene Aggregate and Honest Tradeoffs</h2>
          </div>
          <p class="section-note">Measured sequentially on Chrome ANGLE Apple M4 at 1280 by 720</p>
        </div>

        <div class="aggregate-strip">
          <div class="agg-cell">
            <div class="agg-label">Scene LOC Across 5 Scenes</div>
            <div class="agg-value is-amber">${formatNum(SUMMARY.baselineTotalSceneLoc)} to ${formatNum(SUMMARY.stagecraftV2TotalSceneLoc)}</div>
            <div class="agg-detail">${locDeltaStr} less authored boilerplate</div>
          </div>
          <div class="agg-cell">
            <div class="agg-label">Steady-State Frame Rate</div>
            <div class="agg-value">${formatPassRate(SUMMARY.stagecraftV2AuditPassRate)} at ${SUMMARY.stagecraftV2AvgFps.toFixed(1)} FPS</div>
            <div class="agg-detail">${SUMMARY.stagecraftV2AvgAssetsMB.toFixed(2)} MB average CC0 assets</div>
          </div>
          <div class="agg-cell">
            <div class="agg-label">Spatial Audit and Budget</div>
            <div class="agg-value is-amber">${formatPassRate(SUMMARY.stagecraftV2ZeroWarningsRate)} Zero Warnings</div>
            <div class="agg-detail">0 floating props, 0 overlaps</div>
          </div>
          <div class="agg-cell">
            <div class="agg-label">Chrome-Free Default Canvas</div>
            <div class="agg-value">${formatPassRate(SUMMARY.stagecraftV2ChromeFreeRate)} Stageblock</div>
            <div class="agg-detail">${formatPassRate(SUMMARY.baselineChromeFreeRate)} Baseline, ${SUMMARY.totalConsoleErrorsAcrossAll10} console errors</div>
          </div>
        </div>

        <div class="ledger-grid">
          <div class="table-wrap">
            <h3 class="ledger-title">04 Alley Holdout Turnaround (v0.1 to v0.2)</h3>
            <table class="ledger">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th class="num">v0.1.0</th>
                  <th class="num">v0.2.0</th>
                  <th class="num">Change</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="metric-name">Steady-State Avg FPS</td>
                  <td class="num">${ALLEY_V1.avgFps.toFixed(2)}</td>
                  <td class="num is-amber">${ALLEY_V2.avgFps.toFixed(2)}</td>
                  <td class="num">+${(ALLEY_V2.avgFps - ALLEY_V1.avgFps).toFixed(2)} FPS</td>
                </tr>
                <tr>
                  <td class="metric-name">Tail p5 FPS</td>
                  <td class="num">${ALLEY_V1.p5Fps.toFixed(2)}</td>
                  <td class="num is-amber">${ALLEY_V2.p5Fps.toFixed(2)}</td>
                  <td class="num">+${(ALLEY_V2.p5Fps - ALLEY_V1.p5Fps).toFixed(2)} FPS</td>
                </tr>
                <tr>
                  <td class="metric-name">Multi-Pass Draw Calls</td>
                  <td class="num">${formatNum(ALLEY_V1.drawCalls)}</td>
                  <td class="num is-amber">${formatNum(ALLEY_V2.drawCalls)}</td>
                  <td class="num">${alleyCallsDelta}%</td>
                </tr>
                <tr>
                  <td class="metric-name">CPU Render Time</td>
                  <td class="num">${ALLEY_V1.cpuRenderMs.toFixed(2)} ms</td>
                  <td class="num is-amber">${ALLEY_V2.cpuRenderMs.toFixed(2)} ms</td>
                  <td class="num">${alleyCpuDelta}%</td>
                </tr>
                <tr>
                  <td class="metric-name">CC0 Media Payload</td>
                  <td class="num">${ALLEY_V1.assetsMB.toFixed(2)} MB</td>
                  <td class="num is-amber">${ALLEY_V2.assetsMB.toFixed(2)} MB</td>
                  <td class="num">${alleyAssetsDelta}%</td>
                </tr>
              </tbody>
            </table>
          </div>

          <aside class="honesty-panel">
            <h3 class="ledger-title">Where Baseline Held Up</h3>
            <ul class="honesty-list">
              <li>
                <span class="honesty-scene">01 Pavilion</span>
                Baseline held warmer horizon-to-cobalt sunset color drama and a bolder vertical oculus sunbeam accent.
              </li>
              <li>
                <span class="honesty-scene">02 Atrium</span>
                Baseline concrete piers rendered sharper formwork seams and darker nave chiaroscuro contrast.
              </li>
              <li>
                <span class="honesty-scene">04 Alley</span>
                Baseline kept fiery crimson lantern kanji punch and twin foreground raindrop puddles at frame entry.
              </li>
              <li>
                <span class="honesty-scene">05 Gallery</span>
                Baseline kept a brighter neutral white ceiling coffer and leaner gzip bundle without LTC tables.
              </li>
            </ul>
          </aside>
        </div>

        <div class="table-wrap" style="margin-top: 28px;">
          <h3 class="ledger-title">Full 5-Scene Breakdown (Baseline vs Stageblock v0.2)</h3>
          <table class="ledger">
            <thead>
              <tr>
                <th>Scene</th>
                <th class="num">Scene LOC</th>
                <th class="num">CC0 Assets</th>
                <th class="num">Avg FPS</th>
                <th class="num">True Calls</th>
                <th>Spatial Audit</th>
                <th>Default Canvas</th>
              </tr>
            </thead>
            <tbody>${fullLedgerRows}</tbody>
          </table>
        </div>
      </section>

      <section class="section-block" aria-labelledby="workflow-heading">
        <div class="section-head">
          <div>
            <p class="section-kicker">Agent Workflow</p>
            <h2 class="section-title" id="workflow-heading">Four Steps From Empty Repo to Verified Scene</h2>
          </div>
          <p class="section-note">Zero runtime CAD WASM · Copy-in Stage Kit modules</p>
        </div>
        <div class="workflow-list">${workflowHtml}</div>
      </section>

      <footer class="footer">
        <span>Stageblock v1.0.0 · MIT License</span>
        <span>All benchmark telemetry imported directly from audited showdown JSON logs</span>
      </footer>
    </main>
  `;
}

function renderCompare(scene: SceneMeta, container: HTMLElement): void {
  const wrap = document.createElement('div');
  wrap.className = 'compare-wrap';

  const leftImg = document.createElement('img');
  leftImg.className = 'compare-img';
  leftImg.src = scene.baselineHero;
  leftImg.alt = `${scene.label} Baseline render`;
  leftImg.decoding = 'async';

  const rightLayer = document.createElement('div');
  rightLayer.className = 'compare-layer-right';

  const rightImg = document.createElement('img');
  rightImg.className = 'compare-img';
  rightImg.src = scene.stageblockHero;
  rightImg.alt = `${scene.label} Stageblock v0.2 render`;
  rightImg.decoding = 'async';
  rightLayer.appendChild(rightImg);

  const divider = document.createElement('div');
  divider.className = 'compare-divider';

  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'compare-handle';
  handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-label', 'Split comparison slider');
  handle.setAttribute('aria-valuemin', '0');
  handle.setAttribute('aria-valuemax', '100');
  handle.textContent = '<>';

  const leftBadge = document.createElement('span');
  leftBadge.className = 'corner-badge left';
  leftBadge.textContent = `Baseline · ${formatNum(scene.baseline.sceneLoc)} LOC`;

  const rightBadge = document.createElement('span');
  rightBadge.className = 'corner-badge right is-amber';
  rightBadge.textContent = `Stageblock v0.2 · ${formatNum(scene.stageblock.sceneLoc)} LOC`;

  const applySplit = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    state.splitPct = clamped;
    rightLayer.style.clipPath = `inset(0 0 0 ${clamped}%)`;
    divider.style.left = `${clamped}%`;
    handle.style.left = `${clamped}%`;
    handle.setAttribute('aria-valuenow', String(Math.round(clamped)));
  };

  applySplit(state.splitPct);

  let dragging = false;
  const updateFromClientX = (clientX: number) => {
    const rect = wrap.getBoundingClientRect();
    if (rect.width <= 0) return;
    applySplit(((clientX - rect.left) / rect.width) * 100);
  };

  wrap.addEventListener('pointerdown', (e) => {
    dragging = true;
    wrap.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  });

  wrap.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    updateFromClientX(e.clientX);
  });

  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    if (wrap.hasPointerCapture(e.pointerId)) {
      wrap.releasePointerCapture(e.pointerId);
    }
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);

  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      applySplit(state.splitPct - step);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      applySplit(state.splitPct + step);
    }
  });

  wrap.append(leftImg, rightLayer, divider, handle, leftBadge, rightBadge);
  container.appendChild(wrap);
}

function createLivePane(
  title: string,
  url: string,
  isAmber: boolean,
): HTMLDivElement {
  const pane = document.createElement('div');
  pane.className = 'live-pane';

  const badge = document.createElement('span');
  badge.className = `corner-badge left${isAmber ? ' is-amber' : ''}`;
  badge.textContent = title;

  const hint = document.createElement('span');
  hint.className = 'live-hint';
  hint.textContent = 'Drag to orbit · Scroll to zoom';

  const iframe = document.createElement('iframe');
  iframe.src = url;
  iframe.title = `${title} Interactive Three.js Scene`;
  iframe.setAttribute('loading', 'eager');

  pane.append(badge, iframe, hint);
  return pane;
}

function renderLive3D(scene: SceneMeta, container: HTMLElement): void {
  const grid = document.createElement('div');
  grid.className = 'live-grid';

  if (state.isDesktop) {
    grid.append(
      createLivePane('Baseline', scene.baselineDemoUrl, false),
      createLivePane('Stageblock v0.2', scene.stageblockDemoUrl, true),
    );
  } else if (state.mobileTrack === 'baseline') {
    grid.append(createLivePane('Baseline', scene.baselineDemoUrl, false));
  } else {
    grid.append(createLivePane('Stageblock v0.2', scene.stageblockDemoUrl, true));
  }

  container.appendChild(grid);
}

function renderContactSheet(scene: SceneMeta, container: HTMLElement): void {
  const wrap = document.createElement('div');
  wrap.className = 'stage-body';

  const badge = document.createElement('span');
  badge.className = 'corner-badge left is-amber';
  badge.textContent = state.sheetLive
    ? 'Live Director Lens (?lens=sheet)'
    : 'Director Lens Contact Sheet';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'corner-action';
  toggleBtn.textContent = state.sheetLive ? 'Show Static WebP' : 'Inspect Live ?lens=sheet';
  toggleBtn.addEventListener('click', () => {
    state.sheetLive = !state.sheetLive;
    renderStage();
  });

  if (state.sheetLive) {
    const iframe = document.createElement('iframe');
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = '0';
    iframe.style.display = 'block';
    iframe.src = scene.stageblockSheetUrl;
    iframe.title = `${scene.label} Live Director Lens Sheet`;
    wrap.append(iframe, badge, toggleBtn);
  } else {
    const img = document.createElement('img');
    img.className = 'sheet-img';
    img.src = scene.stageblockSheet;
    img.alt = `${scene.label} Stageblock Contact Sheet`;
    img.decoding = 'async';
    wrap.append(img, badge, toggleBtn);
  }

  container.appendChild(wrap);
}

function renderControls(): void {
  const scene = getScene(state.sceneId);
  const subEl = document.getElementById('scene-subtitle');
  if (subEl) subEl.textContent = scene.subtitle;

  const tabsEl = document.getElementById('scene-tabs');
  if (tabsEl) {
    tabsEl.innerHTML = '';
    for (const s of SCENES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `scene-tab${s.id === state.sceneId ? ' is-active' : ''}`;
      btn.textContent = s.label;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(s.id === state.sceneId));
      btn.addEventListener('click', () => {
        if (state.sceneId === s.id) return;
        state.sceneId = s.id;
        state.sheetLive = false;
        renderAll();
      });
      tabsEl.appendChild(btn);
    }
  }

  const modeBtns = document.querySelectorAll<HTMLButtonElement>('#mode-switch .mode-btn');
  for (const btn of modeBtns) {
    const m = btn.dataset.mode as ViewMode | undefined;
    btn.classList.toggle('is-active', m === state.mode);
  }

  const mobileToggle = document.getElementById('mobile-track-toggle');
  if (mobileToggle) {
    mobileToggle.hidden = !(state.mode === 'live' && !state.isDesktop);
    const trackBtns = mobileToggle.querySelectorAll<HTMLButtonElement>('[data-mobile-track]');
    for (const btn of trackBtns) {
      btn.classList.toggle('is-active', btn.dataset.mobileTrack === state.mobileTrack);
    }
  }
}

function renderStage(): void {
  const scene = getScene(state.sceneId);
  const frameEl = document.getElementById('stage-frame');
  const bodyEl = document.getElementById('stage-body');
  if (!frameEl || !bodyEl) return;

  unmountAllIframes(bodyEl);
  bodyEl.innerHTML = '';

  const isLiveDesktop = state.mode === 'live' && state.isDesktop;
  frameEl.classList.toggle('is-live-desktop', isLiveDesktop);

  if (state.mode === 'compare') {
    renderCompare(scene, bodyEl);
  } else if (state.mode === 'live') {
    renderLive3D(scene, bodyEl);
  } else {
    renderContactSheet(scene, bodyEl);
  }
}

function renderTelemetry(): void {
  const scene = getScene(state.sceneId);
  const stripEl = document.getElementById('telemetry-strip');
  if (!stripEl) return;

  const locDelta = pctDelta(scene.baseline.sceneLoc, scene.stageblock.sceneLoc).toFixed(1);
  const b = scene.baseline;
  const s = scene.stageblock;

  stripEl.innerHTML = `
    <div class="telemetry-items">
      <div class="telemetry-item">
        <span class="telemetry-k">FPS Avg and p5</span>
        <span class="telemetry-v is-amber">${s.avgFps.toFixed(1)} avg, ${s.p5Fps.toFixed(1)} p5</span>
      </div>
      <div class="telemetry-item">
        <span class="telemetry-k">True Calls</span>
        <span class="telemetry-v">${formatNum(b.drawCalls)} vs ${formatNum(s.drawCalls)}</span>
      </div>
      <div class="telemetry-item">
        <span class="telemetry-k">CPU Frame</span>
        <span class="telemetry-v">${b.cpuRenderMs.toFixed(2)} ms vs ${s.cpuRenderMs.toFixed(2)} ms</span>
      </div>
      <div class="telemetry-item">
        <span class="telemetry-k">Scene LOC</span>
        <span class="telemetry-v">${formatNum(b.sceneLoc)} to ${formatNum(s.sceneLoc)} (${locDelta}%)</span>
      </div>
      <div class="telemetry-item">
        <span class="telemetry-k">Assets</span>
        <span class="telemetry-v">${s.assetsMB.toFixed(2)} MB CC0</span>
      </div>
      <div class="telemetry-item">
        <span class="telemetry-k">Spatial Audit</span>
        <span class="telemetry-v is-amber">${s.audit.pass ? 'PASS' : 'FAIL'} · ${s.audit.floatingCount} float, ${s.audit.overlapsCount} overlap</span>
      </div>
    </div>
    <div class="telemetry-takeaway">${scene.takeaway}</div>
  `;
}

function renderV09Section(): void {
  const bodyEl = document.getElementById('v09-stage-body');
  if (!bodyEl) return;

  unmountAllIframes(bodyEl);
  bodyEl.innerHTML = '';

  const btns = document.querySelectorAll<HTMLButtonElement>('#v09-mode-switch .mode-btn');
  for (const btn of btns) {
    btn.classList.toggle('is-active', btn.dataset.v09Mode === state.v09Mode);
  }

  if (state.v09Mode === 'live') {
    bodyEl.appendChild(createLivePane('v0.9 Living World', V09_DEMO_URL, true));
    return;
  }

  if (state.v09Mode === 'sheet') {
    bodyEl.appendChild(createLivePane('v0.9 Director Lens (?lens=sheet)', V09_SHEET_URL, true));
    return;
  }

  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%',
    'height:100%',
    'padding:clamp(18px,3vw,34px)',
    'display:flex',
    'flex-direction:column',
    'justify-content:space-between',
    'gap:16px',
    'overflow-y:auto',
    'background:radial-gradient(ellipse 80% 70% at 25% 20%, rgba(245,158,11,0.16), transparent 60%), radial-gradient(ellipse 70% 60% at 85% 80%, rgba(56,189,248,0.12), transparent 60%), #090b10',
  ].join(';');

  const topRow = document.createElement('div');
  topRow.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;';
  topRow.innerHTML = `
    <div style="max-width:620px;">
      <div style="font-family:var(--font-mono);font-size:11px;color:var(--amber);letter-spacing:0.08em;text-transform:uppercase;margin-bottom:6px;">
        Interactive v0.9 Starter Showcase
      </div>
      <h3 style="margin:0 0 8px;font-size:clamp(18px,2vw,24px);letter-spacing:-0.02em;">
        Cascading Sanctuary · Golden-Hour Living World
      </h3>
      <p style="margin:0;font-size:13.5px;line-height:1.5;color:var(--text-muted);">
        Exercises all 7 Stageblock v0.9 capabilities in one scene: spline-carved 4-layer splatmap terrain,
        ballistic waterfall &amp; plunge pool, volumetric drifting clouds, 3-cascade CSM shadows,
        sanctuary interior reflection probe, GPU particles, and linear-HDR DOF + Kodak-Warm 3D LUT.
      </p>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
      <button type="button" class="mode-btn is-active" data-v09-launch="live" style="height:34px;padding:0 16px;border-radius:9px;">
        Launch Live 3D World
      </button>
      <button type="button" class="copy-btn" data-v09-launch="sheet" style="height:34px;">
        Inspect ?lens=sheet
      </button>
    </div>
  `;

  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;';
  for (const feat of V09_FEATURES) {
    const item = document.createElement('div');
    item.style.cssText = [
      'padding:11px 13px',
      'border-radius:10px',
      'border:1px solid var(--border)',
      'background:rgba(255,255,255,0.03)',
    ].join(';');
    item.innerHTML = `
      <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--amber);margin-bottom:4px;">${feat.name}</div>
      <div style="font-size:12px;line-height:1.4;color:var(--text-muted);">${feat.detail}</div>
    `;
    grid.appendChild(item);
  }

  card.append(topRow, grid);
  bodyEl.appendChild(card);
}

function renderV10Section(): void {
  const bodyEl = document.getElementById('v10-stage-body');
  if (!bodyEl) return;

  unmountAllIframes(bodyEl);
  bodyEl.innerHTML = '';

  const btns = document.querySelectorAll<HTMLButtonElement>('#v10-mode-switch .mode-btn');
  for (const btn of btns) {
    btn.classList.toggle('is-active', btn.dataset.v10Mode === state.v10Mode);
  }

  if (state.v10Mode === 'live') {
    bodyEl.appendChild(createLivePane('v1.0 Civic Plaza GIS', V10_DEMO_URL, true));
    return;
  }

  if (state.v10Mode === 'sheet') {
    bodyEl.appendChild(createLivePane('v1.0 Director Lens (?lens=sheet)', V10_SHEET_URL, true));
    return;
  }

  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%',
    'height:100%',
    'padding:clamp(18px,3vw,34px)',
    'display:flex',
    'flex-direction:column',
    'justify-content:space-between',
    'gap:16px',
    'overflow-y:auto',
    'background:radial-gradient(ellipse 80% 70% at 20% 25%, rgba(56,189,248,0.14), transparent 60%), radial-gradient(ellipse 70% 60% at 85% 75%, rgba(245,158,11,0.14), transparent 60%), #090b10',
  ].join(';');

  const topRow = document.createElement('div');
  topRow.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;';
  topRow.innerHTML = `
    <div style="max-width:640px;">
      <div style="font-family:var(--font-mono);font-size:11px;color:var(--amber);letter-spacing:0.08em;text-transform:uppercase;margin-bottom:6px;">
        Interactive v1.0 Real-World GIS + WebGPU Showcase
      </div>
      <h3 style="margin:0 0 8px;font-size:clamp(18px,2vw,24px);letter-spacing:-0.02em;">
        Civic Plaza · Keyless OSM + DEM Context &amp; Dual WebGL2 / WebGPU Forward Stage
      </h3>
      <p style="margin:0;font-size:13.5px;line-height:1.5;color:var(--text-muted);">
        Grounds a sculpted marble &amp; bronze Civic Monument inside a 33&times;33 hillside DEM terrain,
        16 surrounding OpenStreetMap buildings, road network, and reflecting basin via <code>tiles.ts</code>,
        with opt-in <code>three/webgpu</code> + TSL node materials via <code>?renderer=webgpu</code>.
      </p>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
      <button type="button" class="mode-btn is-active" data-v10-launch="live" style="height:34px;padding:0 16px;border-radius:9px;">
        Launch Live 3D World
      </button>
      <button type="button" class="copy-btn" data-v10-launch="sheet" style="height:34px;">
        Inspect ?lens=sheet
      </button>
    </div>
  `;

  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;';
  for (const feat of V10_FEATURES) {
    const item = document.createElement('div');
    item.style.cssText = [
      'padding:11px 13px',
      'border-radius:10px',
      'border:1px solid var(--border)',
      'background:rgba(255,255,255,0.03)',
    ].join(';');
    item.innerHTML = `
      <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--amber);margin-bottom:4px;">${feat.name}</div>
      <div style="font-size:12px;line-height:1.4;color:var(--text-muted);">${feat.detail}</div>
    `;
    grid.appendChild(item);
  }

  card.append(topRow, grid);
  bodyEl.appendChild(card);
}

function renderAll(): void {
  renderControls();
  renderStage();
  renderTelemetry();
  renderV10Section();
  renderV09Section();
}

function bindGlobalEvents(): void {
  const modeSwitch = document.getElementById('mode-switch');
  modeSwitch?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-mode]');
    const nextMode = target?.dataset.mode as ViewMode | undefined;
    if (!nextMode || nextMode === state.mode) return;
    state.mode = nextMode;
    state.sheetLive = false;
    renderAll();
  });

  const v10Switch = document.getElementById('v10-mode-switch');
  v10Switch?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-v10-mode]');
    const nextMode = target?.dataset.v10Mode as V10ViewerMode | undefined;
    if (!nextMode || nextMode === state.v10Mode) return;
    state.v10Mode = nextMode;
    renderV10Section();
  });

  const v10Body = document.getElementById('v10-stage-body');
  v10Body?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-v10-launch]');
    const nextMode = target?.dataset.v10Launch as V10ViewerMode | undefined;
    if (!nextMode) return;
    state.v10Mode = nextMode;
    renderV10Section();
  });

  const v09Switch = document.getElementById('v09-mode-switch');
  v09Switch?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-v09-mode]');
    const nextMode = target?.dataset.v09Mode as V09ViewerMode | undefined;
    if (!nextMode || nextMode === state.v09Mode) return;
    state.v09Mode = nextMode;
    renderV09Section();
  });

  const v09Body = document.getElementById('v09-stage-body');
  v09Body?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-v09-launch]');
    const nextMode = target?.dataset.v09Launch as V09ViewerMode | undefined;
    if (!nextMode) return;
    state.v09Mode = nextMode;
    renderV09Section();
  });

  const mobileToggle = document.getElementById('mobile-track-toggle');
  mobileToggle?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-mobile-track]');
    const nextTrack = target?.dataset.mobileTrack as TrackId | undefined;
    if (!nextTrack || nextTrack === state.mobileTrack) return;
    state.mobileTrack = nextTrack;
    renderAll();
  });

  desktopMedia.addEventListener('change', (e) => {
    if (state.isDesktop === e.matches) return;
    state.isDesktop = e.matches;
    if (state.mode === 'live') {
      renderAll();
    } else {
      renderControls();
    }
  });

  document.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-copy-text]');
    if (!btn) return;
    const text = btn.dataset.copyText;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // fallback not required if clipboard API fails in non-secure context
    }
    const actionSpan = btn.querySelector<HTMLElement>('.install-pill-action');
    const prevText = actionSpan ? actionSpan.textContent : btn.textContent;
    if (actionSpan) {
      actionSpan.textContent = 'Copied';
    } else {
      btn.textContent = 'Copied';
      btn.classList.add('is-copied');
    }
    window.setTimeout(() => {
      if (actionSpan) {
        actionSpan.textContent = prevText;
      } else {
        btn.textContent = prevText;
        btn.classList.remove('is-copied');
      }
    }, 1400);
  });
}

buildPageSkeleton();
bindGlobalEvents();
renderAll();
