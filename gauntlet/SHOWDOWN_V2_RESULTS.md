# Stagecraft v0.2.0 (Milestone 5) — 10-Scene Showdown Benchmark & Honest Audit

**Audit Date:** 2026-12-09  
**Release Tag (Frozen):** `v0.2.0-showdown`  
**Telemetry JSON:** [showdown_v2_telemetry.json](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_telemetry.json)  
**Screenshots Directory:** [showdown_v2_screenshots/](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots)  
**v0.1.0 Historical Reference:** [SHOWDOWN_RESULTS.md](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/SHOWDOWN_RESULTS.md) · [showdown_telemetry.json](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_telemetry.json)

---

## 1. Verified Hard-Freeze & History-Preservation Summary

- **Framework Hard Freeze Verified:** `git diff v0.2.0-showdown -- packages/ registry/ skills/` returned **0 lines** (`freezeDiffLines: 0`). Zero mid-gauntlet modifications were made to Stagecraft packages, registry data, templates, or skills across all 5 v0.2.0 builds and polish passes.
- **v0.1.0 History Preservation Verified:** `git diff 0b24158 -- gauntlet/stagecraft/` returned **0 lines** (`v1HistoryDiffLines: 0`). All v0.1.0 scenes remain completely untouched for exact longitudinal comparison.
- **Production Build Hygiene:** All **10/10** production builds (`npm run build` -> `tsc --noEmit && vite build`) exited **0** with zero TypeScript errors across `gauntlet/baseline/{01..05}` and `gauntlet/stagecraft-v2/{01..05}`. Zero stray servers were left on ports `5171–5185` or `4173`.
- **Single-Session Hardware-Consistent Chrome Audit:** All 10 production builds were served sequentially one at a time (`npx vite preview --port 4173 --strictPort`) and measured inside a **single Python Playwright + Google Chrome (`ANGLE Metal Renderer: Apple M4`) browser session** at `1280×720` (`devicePixelRatio: 1`), sampling **90 steady-state `requestAnimationFrame` frames** after warmup (`2.5s` baselines; `3.5s` Stagecraft v0.2.0).
- **Apples-to-Apples Multi-Pass Accounting:** Both tracks use the exact same nested-render-safe accumulator (`renderer.info.autoReset = false`, reset only at `renderDepth === 0`), summing `drawCalls`, `triangles`, `passes`, and top-level `cpuRenderMs` across shadow maps, planar `Reflector` passes, main scene passes, and post-processing passes symmetrically.
- **Console Hygiene:** Excluding the single inherited starter `/favicon.ico` 404 on `baseline/01-pavilion` (verified by HTTP response URL), all **10/10** scenes emitted **0 JS/WebGL/shader console errors** and **0 console warnings** across default `/` and `?lens=sheet` views.

---

## 2. Full 10-Row Side-by-Side Benchmark Table

| Scene & Track | Scene LOC (`Files`) | Assets (MB) | Bundle Gzip (KB) | Avg / p5 FPS | rAF / CPU (ms) | True Calls (`Passes`) | True Triangles | `audit().pass` (`Float / Ovlp`) | `audit()` Warns (`Main / Budget`) | Chrome-Free `/` | Console Errors |
|---|---:|---:|---:|---:|---:|---:|---:|:---:|:---:|:---:|---:|
| **`01-pavilion` — Baseline** | 2,685 (`5`) | 0.00 | 144.66 | **60.00** / 59.88 | 16.67 / **1.43** | 101 (`1`) | 543,448 | N/A | N/A | Yes | 0 |
| **`01-pavilion` — Stagecraft v0.2** | **2,334** (`5`) | 3.77 | 217.15 | **60.00** / **59.88** | 16.67 / 1.80 | 408 (`22`) | 750,729 | **PASS** (`0 / 0`) | **0** (`0 / 0`) | **Yes** | 0 |
| **`02-atrium` — Baseline** | 2,397 (`8`) | 0.00 | 146.76 | **60.01** / 59.52 | 16.66 / **0.89** | 116 (`16`) | 11,930 | N/A | N/A | **No** *(HUD)* | 0 |
| **`02-atrium` — Stagecraft v0.2** | **1,627** (`5`) | 2.67 | 212.58 | **60.00** / **59.88** | 16.67 / 1.70 | 434 (`22`) | 11,907 | **PASS** (`0 / 0`) | **0** (`0 / 0`) | **Yes** | 0 |
| **`03-highland` — Baseline** | 3,670 (`11`) | 0.00 | 147.87 | **60.00** / 59.88 | 16.67 / **0.58** | 56 (`1`) | 649,754 | N/A | N/A | Yes | 0 |
| **`03-highland` — Stagecraft v0.2** | **2,578** (`10`) | 3.40 | 213.38 | **60.00** / **59.88** | 16.67 / 1.00 | 121 (`21`) | 1,127,775 | **PASS** (`0 / 0`) | **0** (`0 / 0`) | **Yes** | 0 |
| **`04-alley` — Baseline** *(Holdout #1)* | 3,101 (`8`) | 0.00 | 143.14 | **60.00** / 59.52 | 16.67 / 4.06 | 1,071 (`4`) | 118,026 | N/A | N/A | Yes | 0 |
| **`04-alley` — Stagecraft v0.2** *(Holdout #1)* | **2,765** (`6`) | 3.70 | 213.35 | **60.00** / **59.88** | 16.67 / **2.30** | **334** (`22`) | 233,517 | **PASS** (`0 / 0`) | **0** (`0 / 0`) | **Yes** | 0 |
| **`05-gallery` — Baseline** *(Holdout #2)* | 2,616 (`5`) | 0.00 | 141.87 | **60.00** / 59.88 | 16.67 / **0.89** | 185 (`1`) | 76,506 | N/A | N/A | **No** *(HUD)* | 0 |
| **`05-gallery` — Stagecraft v0.2** *(Holdout #2)* | **2,310** (`6`) | 3.13 | 307.33\* | **60.00** / **59.88** | 16.67 / 3.00 | 415 (`21`) | 112,179 | **PASS** (`0 / 0`) | **0** (`0 / 0`) | **Yes** | 0 |

*\*Note: `sc2/05-gallery` imports Three.js `RectAreaLightUniformsLib` (large LTC float lookup tables) for soft architectural skylight/radiosity fill, adding ~94 KB gzip over the ~212–217 KB Stagecraft v0.2.0 baseline bundle.*

### 5-Scene Aggregate Comparison (Baseline vs. Stagecraft v0.2.0)

| Aggregate Metric | Baseline (5 Scenes) | Stagecraft v0.2.0 (5 Scenes) | Delta / Takeaway |
|---|---:|---:|---|
| **Total Scene LOC** *(excl. `src/stagecraft/*`)* | 14,469 LOC (`37` files) | **11,614 LOC** (`32` files) | **−19.7%** (`−2,855 LOC`; lower LOC in every single scene: `−10.8%` to `−32.1%`) |
| **Avg JS+HTML Bundle (Gzip)** | 144.86 KB | 232.76 KB (`214.12 KB` excl. `05` LTC) | +69 KB for standard AgX/GTAO/Bloom/Water/Lens/Layout stack (+165 KB w/ `RectAreaLight`) |
| **Total / Avg CC0 Media Assets** | 0.00 MB | 16.67 MB (**3.33 MB** avg) | Lean 1K HDRI + 1K WebP PBR + Meshopt GLBs (`2.67–3.77 MB/scene`; all `< 4 MB`) |
| **Steady-State Avg / p5 FPS** | **60.00** / 59.74 FPS (5/5 locked) | **60.00** / **59.88 FPS** (**5/5 locked**) | **Zero FPS regressions** — every Stagecraft v0.2.0 scene locks flat at `60.00 / 59.88 FPS` |
| **Automated Spatial & Budget Audit** | None | **5/5 PASS**, **5/5 Zero Warnings** | `0` floating, `0` overlaps, `0` budget warnings (`<= 434` calls across all 5 scenes) |
| **Chrome-Free Default `/` Viewport** | **3/5** (`02-atrium`, `05-gallery` HUD) | **5/5** (`0` DOM overlays on `/`) | Director's Lens cleanly isolated behind `?lens=sheet` / `?lens=sheet&section=1` |
| **Console Errors / Warnings (All 10)** | 0 / 0 | 0 / 0 | Clean builds and runtime execution on all 10 scenes |

---

## 3. Compact 4-Row `v0.1.0 -> v0.2.0` Progression Table (`01-pavilion` .. `04-alley`)

| Scene | Scene LOC (`v0.1 -> v0.2`) | Assets MB (`v0.1 -> v0.2`) | Avg / p5 FPS (`v0.1 -> v0.2`) | CPU ms (`v0.1 -> v0.2`) | True Calls (`v0.1 -> v0.2`) | Audit Pass / Warns (`v0.1 -> v0.2`) | Milestone 4 Backlog Fixes Directly Verified |
|---|---:|---:|---:|---:|---:|:---:|---|
| **`01-pavilion`** | 2,230 -> 2,334 (`+104`) | 3.44 -> 3.77 (`+0.33`) | 60.00/59.88 -> **60.00/59.88** | 1.30 -> 1.80 | 181 -> 408\* | PASS / N/A -> **PASS / 0** | `rig.ts` volumetric `alpha^2` fix + `hemiIntensity`; `ensureAoMapChannel` `uv1` fix; `init` `vite.config.ts` `three` dedupe; smooth cypresses & richer courtyard (`<600` call budget) |
| **`02-atrium`** | 1,685 -> **1,627** (`−58`) | 2.54 -> 2.67 (`+0.13`) | 60.00/59.88 -> **60.00/59.88** | 2.00 -> **1.70** (`−15%`) | 289 -> 434\* | PASS (`0.875` clip) -> **PASS (`1.0` framing) / 0** | **`interiorSection: true` (`?lens=sheet&section=1`)** slices enclosing walls/roof cleanly; `0.5×` shared-plane `reflective-pool` + layer-2 exclusion; fixed bottom framing clip & `alpha^2` mist |
| **`03-highland`** | 2,310 -> 2,578 (`+268`) | 3.17 -> 3.40 (`+0.23`) | 60.00/59.88 -> **60.00/59.88** | 0.50 -> 1.00 | 109 -> 121 | PASS / N/A -> **PASS / 0** | **`water.ts` `open-sea` `depthSampler` shoreline foam** (eliminated polka-dot crests!); **`scatter()` `heightRange` + `maxSlopeDeg`** (0 cliff-perched boulders!); **`fetch` 40MB `TOO_LARGE` cap** (prevented >3.5m hang on `pine_tree_01`) |
| **`04-alley`** *(Holdout #1)* | 2,263 -> 2,765 (`+502`) | 6.72 -> **3.70** (**−44.9%**) | **47.79/29.94 -> 60.00/59.88** (**+12.2 / +29.9 FPS!**) | 3.80 -> **2.30** (**−39.5%**) | **1,300 -> 334** (**−74.3%!**) | PASS / N/A -> **PASS / 0** | **`0.5×` single shared-plane puddle reflector** + **`600`-call perf budget** (sheet FPS `26.3 -> 60.0`!); **`specularAA`** eliminated wet-cobble fireflies; nocturnal AgX backlit paper shader; `--largest-mesh` + `ingest --max-tex 512` asset diet |
| **4-Scene Totals / Means** | 8,488 -> 9,304 (`+9.6%`) | 15.87 -> **13.54 MB** (**−14.7%**) | 56.95 -> **60.00 FPS** (**+3.05 avg**) | 1.90 -> **1.70 ms** (**−10.5%**) | 469.8 -> **324.2 avg** (**−31.0%**) | 4/4 -> **4/4 PASS, 0 Warns** | Every P0, P1, and P2 item from the Milestone 4 backlog landed and held under hard freeze |

*\*Note: `01-pavilion` (`181 -> 408`) and `02-atrium` (`289 -> 434`) have higher draw calls than v0.1.0 due to richer architectural sub-detail (64 dentils, frieze medallions, 4 urns/benches, bronze waterline bands, 4 motivated corner uplight housings) while staying comfortably inside the new `600`-call budget and locked at `60.00 / 59.88 FPS`.*

---

## 4. Brutally Honest Per-Scene Before vs. After Visual & Spatial Critique

### Scene 01 — `01-pavilion` (Golden-Hour Travertine Pavilion)
- **Baseline:** [base_01-pavilion_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_01-pavilion_hero.png) · [base_01-pavilion_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_01-pavilion_inspect.png)
- **Stagecraft v0.2.0:** [sc2_01-pavilion_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_01-pavilion_hero.png) · [sc2_01-pavilion_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_01-pavilion_inspect.png) · [sc2_01-pavilion_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_01-pavilion_sheet.png)
- **Verdict:** **Stagecraft v0.2.0 Wins on Architecture, Materials, Physical Coherence, Grounding, & LOC; Baseline Still Holds an Edge on Sunset Sky Drama & Sunbeam Punch.**
- **What Improved (`v0.1 -> v0.2`) & Where Stagecraft Beats Baseline:**
  - **Architectural Craft & Material Realism:** Real CC0 `marble_01` + `sandstone_cracks` travertine on the 8 fluted entasis columns, Ionic volute capitals, proud archivolts, 64 dentils, bronze frieze medallions, and 16-rib saucer dome with gleaming bronze oculus ring (`sc2_01-pavilion_inspect.png`) looks substantially more substantial and architectural than Baseline's smoother procedural stone. Warm limestone courtyard pavers (`precast_stone_paving`), 4 classical urns/benches, and organic vertex-ruffled cypresses (replacing v0.1's blocky faceted octahedra) elevate the terrace significantly.
  - **Physical Coherence & Spatial Hygiene:** Unlike Baseline (whose horizontal shadows contradict its straight-down oculus beam by ~60° and hard-clip on the right plaza), Stagecraft couples real oculus sunlight, volumetric shafts, basin specular bounce, and `fitShadowFrustum` coherently (`0` float, `0` overlap, `1.0` framing, `−13.1%` LOC, locked `60.0 FPS`).
- **Where Baseline Still Holds an Edge:**
  - **Golden-Hour Sky Gradient & Sunbeam Impact:** Even with `hdriBackground: false`, Stagecraft's procedural sky dome (`p50: 0.56`) still reads as a muted dusty mauve-to-peach haze across the upper half of the frame—nowhere near as evocative as Baseline's vivid cobalt-blue-to-salmon-orange sunset sky with wispy clouds. Because `rig.addVolumetricShaft` locks strictly to `-sunDirection` (forcing a steep `72°` sun elevation so the beam reaches the center basin), Stagecraft's shaft reads softer and shorter than Baseline's glowing amber pillar, and the brown hills behind the terrace still read slightly bare.

---

### Scene 02 — `02-atrium` (Moody Brutalist Concrete Atrium)
- **Baseline:** [base_02-atrium_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_02-atrium_hero.png) · [base_02-atrium_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_02-atrium_inspect.png)
- **Stagecraft v0.2.0:** [sc2_02-atrium_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_02-atrium_hero.png) · [sc2_02-atrium_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_02-atrium_inspect.png) · [sc2_02-atrium_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_02-atrium_sheet.png)
- **Verdict:** **Stagecraft v0.2.0 Wins on Clean Canvas, Material Weathering, Architectural Section Tooling, Grounding, & Code Economy (`−32.1%` LOC); Narrow Split on Brutalist Scale & Contrast (Baseline Still Slightly Edges Pier Formwork Crispness).**
- **What Improved (`v0.1 -> v0.2`) & Where Stagecraft Beats Baseline:**
  - **Breakthrough Interior Section Sheet (`?lens=sheet&section=1`):** In v0.1.0, `FRONT`/`SIDE` ortho panels showed only an opaque grey exterior concrete box. In `sc2_02-atrium_sheet.png`, `interiorSection: true` slices the roof and near walls cleanly to expose true architectural plan and interior elevations—directly enabling the cleaner framing (`visibleCornerRatio: 0.875 -> 1.0`, zero clipped edges).
  - **Chrome-Free Canvas & Material Craft:** Baseline still stamps `ATRIUM II` + 4 camera preset buttons onto `/`; Stagecraft ships a 100% pure canvas at **`1,627 LOC` (`−32.1%` vs Baseline's `2,397`)**, locked at `60.0 FPS` (`1.70ms` CPU). Up close in `sc2_02-atrium_inspect.png`, the pitted oxidized cast-bronze monolith with green verdigris patina on the angled top cut (`slopeBlend`), warm corner spotlight grazing, cracked concrete niche reliefs, and dark reflective flooded floor look authentically tactile (and `createObstacleSafeOrbit` cleanly kept the camera inside the colonnade without clipping through the nearest angled pier).
- **Where Baseline Still Holds an Edge:**
  - **Brutalist Pier Formwork & Dark Cathedral Contrast:** Stagecraft's shadowed foreground angled piers read slightly smooth/soft compared to Baseline's crisp board-formed tie-hole panel seams and sharp specular chamfers, and Baseline's darker nave + deeper coffered skylight trusses hold stronger dark-to-warm chiaroscuro contrast (Stagecraft's misty cool overcast fill lifts the rear apse wall slightly milky).

---

### Scene 03 — `03-highland` (Overcast Dawn Scottish Coastal Highland)
- **Baseline:** [base_03-highland_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_03-highland_hero.png) · [base_03-highland_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_03-highland_inspect.png)
- **Stagecraft v0.2.0:** [sc2_03-highland_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_03-highland_hero.png) · [sc2_03-highland_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_03-highland_inspect.png) · [sc2_03-highland_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_03-highland_sheet.png)
- **Verdict:** **Decisive Stagecraft v0.2.0 Win** (cleanest end-to-end sweep across atmosphere, water/terrain realism, spatial grounding, and code economy).
- **What Improved (`v0.1 -> v0.2`) & Where Stagecraft Beats Baseline:**
  - **Real Shoreline Surf Foam (`depthSampler`) & Clean Water Boundary:** Completely eliminated v0.1's mid-ocean polka-dot bug and exposed submerged water-plane straight edge. In `sc2_03-highland_inspect.png`, lacy white North Atlantic surf foam hugs the entire rocky cove organically alongside soft rolling coastal mist—closing the biggest edge Baseline held in v0.1.0.
  - **Slope-Safe Grounding & Landmark Craft:** Using `@stagecraft/layout`'s new native `heightRange` + `maxSlopeDeg` + `avoidSplines`, every CC0 mossy photogrammetry boulder (`boulder_mossy.glb`), heather sprig, and wind-bent Scots pine embeds cleanly with zero steep-cliff perchers (`0` float, `0` overlap, `1.0` framing). The staggered dry-stone cairn, battered stone jetty abutment, weathered timber planks, warm storm lantern, and `overcast_soil_puresky.hdr` sky crush Baseline's stylized low-poly cliffs and charcoal fog dome—all in **`2,578 LOC` vs `3,670` (`−29.8%`)** at locked **`60.0 FPS` (`1.00ms` CPU, `121` calls)**.
- **Where Baseline Holds a Minor Edge:**
  - **Pine Needle Foliage & Lantern Water Streak:** Because `pine_tree_01` tripped the new 40MB `TOO_LARGE` guardrail (913.7 MB — preventing v0.1's >3.5m hang!), Stagecraft's procedural Scots pines use smooth welded canopy tiers that read slightly more stylized up close (`inspect.png`) than Baseline's finer jagged needle clusters, and Baseline's orange lantern streak across the dark water reads slightly punchier (Stagecraft's rolling sea mist diffuses it).

---

### Scene 04 — `04-alley` (Unseen Holdout #1: Rain-Slicked Midnight Lantern Alleyway)
- **Baseline:** [base_04-alley_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_04-alley_hero.png) · [base_04-alley_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_04-alley_inspect.png)
- **Stagecraft v0.2.0:** [sc2_04-alley_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_04-alley_hero.png) · [sc2_04-alley_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_04-alley_inspect.png) · [sc2_04-alley_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_04-alley_sheet.png)
- **Verdict:** **Stagecraft v0.2.0 Wins Overall — Massive Turnaround from v0.1.0** (from losing mood & FPS at `47.8 FPS` / `1,300` calls to beating Baseline on material realism, architectural depth, CPU/draw-call efficiency, grounding, and LOC at locked `60.0 FPS`).
- **What Improved (`v0.1 -> v0.2`) & Where Stagecraft Beats Baseline:**
  - **Engineering & Performance Transformation:** Switching to a single `0.5×` shared-plane `reflective-pool` (`reflectionExcludeLayers: [2]`), batching static walls/eaves, instancing lanterns/noren, and enforcing `audit()`'s `600`-call budget slashed draw calls **−74.3%** (`1,300 -> 334`, **3.2× fewer than Baseline's `1,071`**), cut CPU time **−39.5%** (`3.80 -> 2.30ms`, **43% faster than Baseline's `4.06ms`**), shrunk assets **−44.9%** (`6.72 -> 3.70 MB`), and jumped frame rate from **`47.79 / 29.94 FPS` -> locked `60.00 / 59.88 FPS`** (including locked `60.0 FPS` in the 5-panel `?lens=sheet`!).
  - **Visual Turnaround (`specularAA` + Nocturnal AgX):** `specularAA` completely eliminated v0.1's wet-cobblestone pixel fireflies; the descending wet stone steps now gleam cleanly into a recessed lower plaza puddle reflecting crisp cyan-magenta neon signs and warm shoji glow. Real CC0 weathered timber, tiled overhanging eaves, stone foundation plinths, wooden barrels/crates, lacquered signboard, and a two-story far machiya backdrop deliver far stronger architectural realism than Baseline's smooth procedural boxes (`−10.8%` LOC, `0` float, `0` overlap).
- **Where Baseline Still Holds a Narrow Edge:**
  - **Lantern Emissive Punch & Foreground Puddle Hook:** Baseline's calligraphic red-orange lanterns and fiery amber shoji still burn slightly richer than Stagecraft's AgX-mapped salmon-vermilion paper lanterns, and Baseline's twin foreground + mid-landing organic puddles with animated raindrop ripples hook the viewer immediately at the bottom edge of the frame. Also, Stagecraft's right foreground timber wall still catches slightly bright moonlight compared to the darker left side, `framing.visibleCornerRatio` is `0.75` (`clippedEdges: ["top"]`), and tight lateral orbits in the narrow alley can pass close to non-collider hanging noren curtains/lanterns (`sc2_04-alley_inspect.png`).

---

### Scene 05 — `05-gallery` (NEW Unseen Holdout #2: Minimalist Contemporary Sculpture & Design Gallery)
- **Baseline:** [base_05-gallery_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_05-gallery_hero.png) · [base_05-gallery_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/base_05-gallery_inspect.png)
- **Stagecraft v0.2.0:** [sc2_05-gallery_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_05-gallery_hero.png) · [sc2_05-gallery_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_05-gallery_inspect.png) · [sc2_05-gallery_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_v2_screenshots/sc2_05-gallery_sheet.png)
- **Verdict:** **Stagecraft v0.2.0 Narrow Win on Tactile Materiality, Skylight Shadow Play, Clean Canvas, Section Tooling, & LOC; Baseline Holds Real Edges on Crisp Off-White Ceiling Tone, Airy Museum Framing, & Lean Bundle/CPU.**
- **Where Stagecraft v0.2.0 Wins:**
  - **Chrome-Free Museum Purity & Section Tooling:** Baseline baked a top-left exhibition caption (`GALLERY 05 · CONTEMPORARY MATERIAL STUDIES / Form & Equilibrium`) and a 5-pill bottom navigation bar onto `/` (`chromeFree: false`). Stagecraft ships a 100% chrome-free canvas with `?lens=sheet&section=1` cleanly slicing the enclosed gallery into architectural `TOP`/`FRONT`/`SIDE` elevations (`sc2_05-gallery_sheet.png`), passing `audit()` with `0` float, `0` overlap, `0` warnings, `1.0` framing, and `−11.7%` LOC (`2,310` vs `2,616`).
  - **Photographic Materials & Architectural Shadow Play:** Stagecraft's real CC0 wide-plank pale oak floor (`oak_wood_planks`), triplanar-mapped two-plank cantilevered oak bench, cast-concrete plinths (`white_plaster_02`), sculpted dark honed basalt monolith (`dark_rock`), authentic CC0 glazed blue-and-white ceramic vessel (`antique_ceramic_vase_01.glb`), anisotropic brushed-brass gimbal + meshing spur gears inside a low-iron museum glass vitrine (`sc2_05-gallery_inspect.png`), and crisp diagonal skylight louver shadows sweeping across both floor and back plaster wall feel genuinely museum-grade and more tactile than Baseline's smoother procedural surfaces.
- **Where Baseline Still Holds an Edge:**
  - **Crisp Off-White Ceiling Tone & Museum Airiness:** In `sc2_05-gallery_hero.png`, Stagecraft's matte ceiling soffit underside still tints noticeably warm taupe-brown (from `photo_studio_loft_hall.hdr` / floor bounce) against the crisp white walls, whereas Baseline's luminous off-white skylight coffer, delicate black architectural reveal lines, and visible right doorway alcove read airier and more unified as a white-cube gallery.
  - **Hero Piece Contrast & Runtime Weight:** Baseline's deeper-amber brass kinetic piece and saturated celadon vessel pop more immediately against the white wall in `hero.png` than Stagecraft's paler gold-brass gimbal (which shines better up close in `inspect.png`). Baseline is also leaner in bundle (`141.87 KB` vs `307.33 KB` gzip due to `RectAreaLightUniformsLib`) and CPU (`0.89ms` vs `3.00ms`), though both lock identically at `60.00 / 59.88 FPS`. Finally, steep upward orbits (~30°+) inside the 4.05m room press against the ceiling coffer soffit lip (at a ~15° elevation in `inspect.png`, obstacle-safe orbit frames cleanly).

---

### Overall Honest Scorecard (5-Scene Showdown — Stagecraft v0.2.0 vs. Clean-Room Baseline)

| Scene | Visual & Atmospheric Winner | Material & Prop Realism | Spatial & Technical Hygiene | Performance Winner | Scene LOC Winner |
|---|---|---|---|---|---|
| **`01-pavilion`** | **Split** *(Baseline: sunset sky/beam; SC v0.2: coupled sun/courtyard)* | **Stagecraft v0.2** | **Stagecraft v0.2** *(0 float/ovlp, coherent sun)* | Tie (`60.00 / 59.88 FPS`) | **Stagecraft v0.2** (`−13.1%`) |
| **`02-atrium`** | **Split** *(Baseline: pier formwork/contrast; SC v0.2: bronze patina/mist)* | **Stagecraft v0.2** | **Stagecraft v0.2** *(chrome-free `/`, section sheet)* | Tie (`60.00 / 59.88 FPS`) | **Stagecraft v0.2** (`−32.1%`) |
| **`03-highland`** | **Stagecraft v0.2** *(decisive)* | **Stagecraft v0.2** *(decisive)* | **Stagecraft v0.2** *(0 float/ovlp, depth foam)* | Tie (`60.00 / 59.88 FPS`) | **Stagecraft v0.2** (`−29.8%`) |
| **`04-alley`** *(Holdout #1)* | **Stagecraft v0.2** *(narrow; Baseline keeps fiery kanji/fg puddle)* | **Stagecraft v0.2** *(decisive)* | **Stagecraft v0.2** *(0 float/ovlp, specularAA)* | **Stagecraft v0.2** (`60 FPS`, `2.3` vs `4.1ms` CPU, `334` vs `1,071` calls) | **Stagecraft v0.2** (`−10.8%`) |
| **`05-gallery`** *(Holdout #2)* | **Split** *(Baseline: white ceiling/airiness; SC v0.2: louver shadows/craft)* | **Stagecraft v0.2** | **Stagecraft v0.2** *(chrome-free `/`, section sheet)* | Tie (`60.00 / 59.88 FPS`; Baseline leaner CPU/gzip) | **Stagecraft v0.2** (`−11.7%`) |

---

## 5. Launch Go / No-Go Verdict & Tiny v0.2.1 / v0.3 Polish Notes

### Verdict: **CLEAR GO FOR LAUNCH (`v0.2.0`)**

Stagecraft `v0.2.0` clears every engineering, visual, spatial, and performance gate under a verified hard freeze (`0` diff lines on `packages/`, `registry/`, `skills/`):
- **5/5 locked `60.00 / 59.88 FPS`** (eradicating v0.1.0's `47.8 FPS` holdout regression completely).
- **5/5 `audit().pass === true`** with **0 floating, 0 overlaps, 0 audit warnings, and 0 perf budget warnings** across 3 known benchmarks + 2 unseen holdout prompts (`nocturnal-neon` and `gallery-matte`).
- **5/5 chrome-free `/` canvases** (vs. `3/5` on Baselines), **0 console errors & 0 warnings across all 10 production builds**, **−19.7% total Scene LOC**, and lean **`3.33 MB` average CC0 media payload** (`−16.1%` vs. v0.1.0).
- Every single Milestone 4 P0/P1/P2 backlog fix was directly validated in live runs (`alpha^2` shafts, `depthSampler` shoreline foam, `interiorSection` sheets, `heightRange`/`maxSlopeDeg` scatter, 40MB `TOO_LARGE` fetch cap, `vite.config.ts` dedupe, `ensureAoMapChannel`, `specularAA`, nocturnal AgX guidance, and `0.5×` shared-plane reflectors + `600`-call budget).

### Tiny v0.2.1 Doc Fixes & v0.3 Polish Backlog (Observed Across Frozen v0.2.0 Runs)

All items below are minor polish notes surfaced in board logs (`#104–#135`) and this unified audit — **none block the `v0.2.0` launch**:

1. **`v0.2.1` `SKILL.md` 2-Line Signature Sync** *(hit by all 5 scenes)*:
   - Fix `SKILL.md` L80 from `interiorSection: { ceilingY: 3.8 }` -> `interiorSection: true` (matching `lens.ts`).
   - Fix `SKILL.md` L76 from `depthSampler: (x, z) => 0 - sampleHeight(x, z)` -> `depthSampler: (x, z) => sampleHeight(x, z)` (matching `water.ts`, which computes `waterLevel - sample(wx, wz)`).
2. **`v0.2.1` CLI `ingest` Metadata Preservation & Warning Hygiene** *(hit by `04-alley`)*:
   - Running `stagecraft ingest --max-tex 512` in-place on a previously fetched Poly Haven GLB overwrites manifest `source`/`license` from `polyhaven`/`CC0` to `local`/`custom`; preserve existing provenance fields when re-ingesting.
   - Suppress the `"try --largest-mesh"` hint when `--largest-mesh` was already passed (`wooden_barrels_01`).
3. **`v0.3` CLI `fetch` Metallic/Concrete Texture Synonyms & Meshopt Border Floor** *(hit by `01`, `03`, `04`, `05`)*:
   - Queries `"brass"`, `"brushed brass metal"`, `"bronze"`, and `"copper"` all matched `green_metal_rust`, `"bare metal"` matched diamond-tread `metal_plate`, and `"smooth concrete"` matched dark rusty `smooth_concrete_floor`. Tighten metallic/concrete synonyms and negative-tag exclusions (`rust`, `green`, `diamond`).
   - Optionally allow `--unlock-border` fallback when Meshopt `lockBorder: true` bottoms out far above `--max-tris` on scanned rocks (`boulder_01`: 7.3k–11.3k vs 1.8k–2k target).
4. **`v0.3` `lens.ts` Circular/Overhang Spatial Checks & `place()` Pivot Option** *(hit by `01`, `02`, `04`)*:
   - Support radial/cylinder overlap checks (or child-hull testing) so circular terraces (`01-pavilion`) don't trigger false AABB corner overlaps against radially clear rim props, and document separating elevated eaves from lower walls when merging static batches (`04-alley`).
   - Add an optional `alignOrigin?: boolean` mode (or document AABB-center alignment) in `place(obj).on(surface, { x, z })` for asymmetric extruded architectural piers (`02-atrium`).
5. **`v0.3` Rig Atmosphere & Interior Orbit Refinement** *(observed visually across `01`, `04`, `05`)*:
   - Upgrade `rig.ts`'s `hdriBackground: false` golden-hour sky shader to preserve a deeper cobalt-to-amber twilight zenith gradient without uniform haze wash (`01-pavilion`), and consider allowing a small angular offset for interior oculus shafts.
   - Neutralize default `gallery-matte` hemisphere `groundColor` / soffit bounce so overhead white plaster ceilings stay neutral off-white without requiring manual `RectAreaLight` (+94 KB gzip) compensation (`05-gallery`).
   - Clamp `createObstacleSafeOrbit` `minPolarAngle` gracefully in low-ceiling interiors (`05-gallery`) so steep upward drags never press the camera against a recessed skylight coffer lip.
