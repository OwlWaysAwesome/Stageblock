# Stagecraft Milestone 3 — 8-Scene Showdown Benchmark & Honest Audit

**Audit Date:** 2026-12-08  
**Telemetry JSON:** [showdown_telemetry.json](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_telemetry.json)  
**Screenshots Directory:** [showdown_screenshots/](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots)

---

## 1. Verified Freeze & Methodology Summary

- **Framework Hard Freeze Verified:** `git diff v0.1.0-showdown -- packages/ registry/ skills/` returned **0 lines** (`freezeDiffLines: 0`). Zero mid-gauntlet edits were made to Stagecraft packages, registry data, templates, or skills; every workaround occurred strictly inside individual scene `src/` files.
- **Controlled Comparison Protocol:** All 8 scenes (4 Baseline clean-room Three.js scenes vs. 4 Stagecraft v0.1.0 scenes — 3 known benchmark prompts + 1 unseen holdout prompt `04-alley`) were authored under identical model (`gemini-4-neon-high`), identical polish-pass budget (1 initial build + 2 browser-inspected polish passes), and pinned `three@0.174.0` / `vite@6.2.2` / `typescript@5.8.2`.
- **Same-Session Hardware-Consistent Telemetry:** All 8 production builds (`npm run build` -> `tsc --noEmit && vite build`, **8/8 exit 0**) were served sequentially one at a time via `npx vite preview --port 4173 --strictPort` and audited in a **single Playwright + Google Chrome (`ANGLE Metal Renderer: Apple M4`) browser session** at `1280×720` (`devicePixelRatio: 1`), sampling **90 steady-state `requestAnimationFrame` frames** after asset/shader warmup (`2.2s` baselines; `3.5s` Stagecraft).
- **Apples-to-Apples Multi-Pass & Shadow Accounting:** Both tracks use the exact same nested-render-safe accumulator (`renderer.info.autoReset = false`, reset only at `renderDepth === 0`, summing `calls`, `triangles`, `passes`, and top-level `performance.now()` `cpuRenderMs` across every `renderer.render()` invocation per rAF). Consequently, draw calls and triangles for **both** Baseline and Stagecraft consistently include shadow-map passes + planar `Reflector` passes + main scene pass + post-processing passes (`GTAOPass` + `UnrealBloomPass` + `OutputPass`). *(Note: this explains why Baseline `01-pavilion` reports `101` true calls / `543k` tris here vs. `41` main-only calls in the Day 1 log — shadow-map draw calls are now counted identically on both sides.)*
- **Console Error Hygiene:** Standard browser `/favicon.ico` 404 (inherited from starter `index.html`, observed once on `baseline/01-pavilion` and verified by response URL) is excluded per protocol. All 8 scenes emitted **0 JS, TypeScript, shader, or WebGL errors**.

---

## 2. Full 8-Row Side-by-Side Benchmark Table

| Scene & Track | Scene LOC (`Files`) | Assets (MB) | Bundle Gzip (KB) | Avg / p5 FPS | rAF Frame (ms) | CPU Render (ms) | True Draw Calls (`Passes`) | True Triangles | Audit Pass (`Float / Ovlp`) | Chrome-Free `/` | Console Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|:---:|:---:|---:|
| **`01-pavilion` — Baseline** | 2,685 (`5`) | 0.00 | 144.66 | **60.00** / 59.52 | 16.67 | 1.06 | 101 (`1`) | 543,448 | N/A | Yes | 0 |
| **`01-pavilion` — Stagecraft** | **2,230** (`4`) | 3.44 | 212.95 | **60.00** / **59.88** | 16.67 | 1.30 | 181 (`22`) | 641,940 | **PASS** (`0 / 0`) | **Yes** | 0 |
| **`02-atrium` — Baseline** | 2,397 (`8`) | 0.00 | 146.76 | **60.00** / 59.88 | 16.67 | 1.06 | 116 (`16`) | 11,930 | N/A | **No** *(HUD)* | 0 |
| **`02-atrium` — Stagecraft** | **1,685** (`4`) | 2.54 | 208.79 | **60.00** / **59.88** | 16.67 | 2.00 | 289 (`22`) | 28,567 | **PASS** (`0 / 0`) | **Yes** | 0 |
| **`03-highland` — Baseline** | 3,670 (`11`) | 0.00 | 147.87 | **60.00** / 59.52 | 16.67 | 0.89 | 56 (`1`) | 649,754 | N/A | Yes | 0 |
| **`03-highland` — Stagecraft** | **2,310** (`5`) | 3.17 | 209.65 | **60.00** / **59.88** | 16.67 | **0.50** | 109 (`21`) | 889,047 | **PASS** (`0 / 0`) | **Yes** | 0 |
| **`04-alley` — Baseline** *(Holdout)* | 3,101 (`8`) | 0.00 | 143.14 | **60.00** / **59.88** | 16.67 | 3.89 | 1,071 (`4`) | 118,026 | N/A | Yes | 0 |
| **`04-alley` — Stagecraft** *(Holdout)* | **2,263** (`7`) | 6.72 | 208.10 | **47.79** / **29.94** | **20.92** | 3.80 | 1,300 (`23`) | 670,493 | **PASS** (`0 / 0`) | **Yes** | 0 |

### Aggregate Comparison (4 Baselines vs. 4 Stagecraft)

| Aggregate Metric | Baseline (4 Scenes) | Stagecraft v0.1.0 (4 Scenes) | Delta / Takeaway |
|---|---:|---:|---|
| **Total Scene LOC** *(excl. `src/stagecraft/*`)* | 11,853 LOC (32 files) | **8,488 LOC** (20 files) | **−28.4%** (`−3,365 LOC`, fewer files in every scene) |
| **Avg JS+HTML Bundle (Gzip)** | 145.61 KB | 209.87 KB | **+64.26 KB** (`+44%` for AgX/GTAO/Bloom/Water/Lens/Layout stack) |
| **Total / Avg CC0 Media Assets** | 0.00 MB | 15.87 MB (**3.97 MB** avg) | Lean 1K HDRI + 1K WebP PBR + Meshopt GLBs (`2.54–6.72 MB/scene`) |
| **Steady-State Avg FPS (4-Scene Mean)** | **60.00 FPS** (4/4 locked) | 56.95 FPS (3/4 locked) | `01–03` locked at 60.0 FPS; holdout `04-alley` GPU-bound at **47.79 FPS** |
| **Automated Spatial & Exposure Audit** | None | **4/4 PASS** (`0` float, `0` overlap) | Every Stagecraft scene passed grounding, overlap, and exposure bounds |
| **Chrome-Free Default `/` Viewport** | 3/4 (`02-atrium` baked HUD) | **4/4** (`[]` lens overlays on `/`) | Director's Lens cleanly isolated behind `?lens=sheet` |
| **Runtime JS / WebGL Console Errors** | 0 | 0 | Clean builds and runtime execution on all 8 builds |

---

## 3. Brutally Honest Per-Scene Visual & Spatial Critique

### Scene 01 — `01-pavilion` (Golden-Hour Travertine Pavilion)
- **Baseline:** [base_01-pavilion_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_01-pavilion_hero.png) · [base_01-pavilion_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_01-pavilion_inspect.png)
- **Stagecraft:** [sc_01-pavilion_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_01-pavilion_hero.png) · [sc_01-pavilion_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_01-pavilion_inspect.png) · [sc_01-pavilion_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_01-pavilion_sheet.png)
- **Verdict:** **Split / Marginal Stagecraft Win on Material Craft & Spatial Grounding; Baseline Wins on Sky & Golden-Hour Drama.**
- **Where Stagecraft Clearly Wins:**
  - **Architectural Surface Craft & Contact AO:** Real CC0 `marble_01` + `sandstone_cracks` travertine veining on the fluted columns, Ionic volute capitals, curved archivolts, and keystones looks genuinely carved and weathered—especially up close in `sc_01-pavilion_inspect.png`. GTAO grounds every plinth riser, bench foot, and bronze brazier pedestal cleanly, while the dark slate flagstone courtyard with specular variation breaks up the sterile monochrome plaza of the baseline.
  - **Physically Coupled Lighting & Shadow Bounds:** Baseline's golden-hour sun cast horizontal shadows while its oculus sunbeam fell straight vertically (~60° physical mismatch) and hard-clipped its shadow frustum on the right plaza. Stagecraft coupled the oculus shaft, basin spotlight splash, and `fitShadowFrustum` shadows coherently (`58°` elevation), with `1.0` framing corner visibility, `0` floats, `0` overlaps, and locked `60.0 FPS` (`−16.9%` LOC).
- **Where Baseline Held Up or Beat Stagecraft:**
  - **Sunset Sky & Atmospheric Color:** Baseline's custom twilight-cobalt-to-salmon-orange sunset sky with wispy clouds feels vastly more evocative than Stagecraft's `createCoupledRig` sky dome (`hdriBackground: false` + haze wash), which rendered as a flat uniform muted peach-tan backdrop across the entire upper half of the frame.
  - **Volumetric Sunbeam Punch & Basin Caustics:** Even after working around `rig.ts`'s `premultipliedAlpha` `alpha^2` bug, Stagecraft's oculus sunbeam reads softer and dustier than Baseline's unmistakable glowing amber pillar, and Baseline's overhead Voronoi water caustics pop more crisply.
  - **Cypresses & Plinth Risers:** Stagecraft's faceted low-poly octahedral cypresses read blocky up close in `inspect.png` (and the circular plinth steps look smooth/untextured compared to the richly veined columns).

---

### Scene 02 — `02-atrium` (Moody Brutalist Concrete Atrium)
- **Baseline:** [base_02-atrium_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_02-atrium_hero.png) · [base_02-atrium_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_02-atrium_inspect.png)
- **Stagecraft:** [sc_02-atrium_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_02-atrium_hero.png) · [sc_02-atrium_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_02-atrium_inspect.png) · [sc_02-atrium_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_02-atrium_sheet.png)
- **Verdict:** **Narrow Split — Stagecraft Wins on Material Fidelity, Clean Canvas, & Code Economy (`−29.7%` LOC); Baseline Wins on Cathedral Scale & Sculptural Contrast.**
- **Where Stagecraft Clearly Wins:**
  - **Zero UI Chrome & Photographic Textures:** Baseline stamped `ATRIUM II` + 4 camera preset buttons onto the landing view; Stagecraft ships a 100% chrome-free canvas with `?lens=sheet` tucked away. Stagecraft's concrete piers carry photographic board-formed weathering (`concrete` CC0 PBR), the monolith shows genuine pitted oxidized bronze normals + verdigris `slopeBlend` patina on upward ledges (plus CC0 `brass_vase_03.glb` tucked in the recessed wall niches visible in `inspect.png`), and the 3-point warm architectural cove uplights cast lush amber reflections across the dark reflective water.
  - **Lean Architecture:** `1,685 LOC` across 4 files vs. `2,397 LOC` across 8 files (`−29.7%` LOC), locked at `60.0 FPS` (`28.6k` tris, `2.54 MB` assets, `0` floats, `0` overlaps).
- **Where Baseline Held Up or Beat Stagecraft:**
  - **Monumental Scale & Composition:** Baseline's taller nave, deep coffered concrete skylight trusses, and lower camera framing deliver stronger *Blade Runner 2049* / Brutalist cathedral grandeur. Stagecraft's `9.4m` ceiling feels noticeably more compact, and its foreground stepping stone clips the bottom edge (`framing.visibleCornerRatio: 0.875`, `clippedEdges: ["bottom"]`).
  - **Dais Materiality & Monolith Specular Pop:** Baseline's dark veined granite dais with recessed linear floor lights looks sharper than Stagecraft's smoother matte grey concrete steps, and Baseline's darker mirror-bronze monolith holds deeper shadow contrast against the warm niche light (Stagecraft's upper monolith washes slightly chalky/dusty inside the bright volumetric skylight fog).
  - **Enclosed-Interior Sheet Limitation:** In `sc_02-atrium_sheet.png`, the orthographic `FRONT` and `SIDE` views sit *outside* the solid exterior concrete walls and therefore display only the exterior shell of the box rather than an interior architectural section.

---

### Scene 03 — `03-highland` (Overcast Dawn Scottish Coastal Highland)
- **Baseline:** [base_03-highland_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_03-highland_hero.png) · [base_03-highland_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_03-highland_inspect.png)
- **Stagecraft:** [sc_03-highland_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_03-highland_hero.png) · [sc_03-highland_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_03-highland_inspect.png) · [sc_03-highland_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_03-highland_sheet.png)
- **Verdict:** **Decisive Stagecraft Win** (strongest end-to-end visual + engineering uplift in the entire showdown).
- **Where Stagecraft Clearly Wins:**
  - **Photographic Outdoor Atmosphere & Silhouette:** Replacing Baseline's flat charcoal fog dome and play-doh green/grey blobs with `overcast_soil_puresky.hdr`, triplanar + wet-tidal + slope-moss weathered basalt cliffs, realistic undulating North Atlantic sea swells, CC0 photogrammetry mossy granite boulders (`boulder_01.glb`) + bracken ferns (`fern_02.glb`), and a proper sky-silhouetted horizon of wind-bent coastal pines + distant cove headland immediately elevates the scene from stylized low-poly game art to believable coastal illustration.
  - **Landmark Craft & Grounding:** The weathered timber jetty (CC0 wood planks, handrail, coiled mooring rope, seabed-rooted pilings & X-braces, flagstone stepping path climbing past the mossy dry-stone cairn) holds up cleanly across Hero, Top, Front, and Side views (`0` float, `0` overlap, `1.0` framing ratio).
  - **Best Code & CPU Efficiency:** **`2,310 LOC` vs. `3,670 LOC` (`−37.1%` LOC, `11 -> 5` files)** while running locked at **`60.0 FPS` (`0.50ms` CPU render — faster CPU time than Baseline's `0.89ms` despite 889k tris and 21 passes!)**.
- **Where Rough Edges Remain (Caught in `inspect.png` & `hero.png`):**
  - **Submerged Water-Plane Edge & Steep-Cliff Boulder (`sc_03-highland_inspect.png`):** Orbiting outward exposes a sharp straight diagonal boundary at the bottom of the frame where the submerged dark seabed slab / water plane meets open depth, and one mossy boulder below the cairn sits precariously perched on the near-vertical lower rock face.
  - **No Shoreline Foam & Faceted Pine Crowns:** Because `water.ts` `open-sea` `shoreFoam: true` produced polka-dot white blobs on mid-cove wave crests, foam had to be disabled—leaving Baseline with the cleaner shoreline surf band and stronger orange lantern water reflection. Additionally, because `fetch "pine tree"` stalled >3.5 min on an uncapped multi-100MB asset, the pines fell back to faceted octahedral crowns (great silhouette at distance, slightly low-poly up close vs. Baseline's finer needle clusters).

---

### Scene 04 — `04-alley` (Unseen Holdout: Rain-Slicked Midnight Lantern Alleyway)
- **Baseline:** [base_04-alley_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_04-alley_hero.png) · [base_04-alley_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/base_04-alley_inspect.png)
- **Stagecraft:** [sc_04-alley_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_04-alley_hero.png) · [sc_04-alley_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_04-alley_inspect.png) · [sc_04-alley_sheet.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/showdown_screenshots/sc_04-alley_sheet.png)
- **Verdict:** **Honest Split — Baseline Wins on Midnight Mood, Emissive Richness, Puddles, & Frame Rate (60 vs. 48 FPS); Stagecraft Wins on Material Realism, CC0 Props, Spatial Grounding, & Code Lean-ness (`−27.0%` LOC).**
- **Where Stagecraft Clearly Wins:**
  - **Tactile Materiality & Real Props:** Up close (`sc_04-alley_inspect.png`), Stagecraft's CC0 weathered dark timber planks, wet stone-brick storefront plinths, photogrammetry wooden barrels, rope-handled wooden crate, terracotta potted plant, wooden stool, and brass lantern look vastly more tactile and believable than Baseline's flat procedural boxes and smooth procedural wood grain—all spatially verified (`0` float, `0` overlap) with obstacle-safe orbiting and `−27.0%` less scene code (`2,263` vs. `3,101 LOC`).
- **Where Baseline Clearly Beat Stagecraft (Critical Holdout Lessons):**
  - **Nocturnal Mood & AgX Warm Emissive Desaturation:** Baseline's midnight alley feels dramatically darker, moodier, and more cinematic—blazing fiery-vermilion calligraphy lanterns, rich amber shoji glow, and deep indigo shadows. Under Stagecraft's AgX tone mapping + higher nocturnal env/fill intensity, warm lantern and shoji emissives desaturated into pastel salmon-peach and upper timber facades read overly lit/daylight-exposed.
  - **Wet Cobblestone Specular Aliasing ("Sparkle Noise"):** Combining high-frequency CC0 normal relief (`cobblestone_floor_04`) with low wet roughness created distracting high-frequency golden/pink pixel sparkle across the stepped cobbles, whereas Baseline's smoother wet-stone roughness produced clean, painterly light pools.
  - **Puddle Quality:** Baseline's three organic puddles (foreground + mid-landing + far neon plaza) with animated concentric raindrop ripples and rich neon/lantern reflections outperformed Stagecraft's smaller flat-dark central puddle.
  - **Performance Regression (`47.79 FPS` / `p5 29.94` vs. Baseline's locked `60.0 FPS`):** Two planar `Reflector` puddles + shadow map + GTAO + Bloom multiplied 171 geometries across **23 passes / 1,300 draw calls / 670.5k tris** (`6.72 MB` assets), pushing the Apple M4 GPU past the `16.67ms` budget (`20.92ms` steady-state rAF; dropping to `26.3 FPS` in 5-panel `?lens=sheet`). Baseline rendered `1,071` calls across only `4` passes / `118k` tris without GTAO/Bloom and stayed locked at `60.0 FPS`.

### Overall Honest Scorecard

| Scene | Visual & Atmospheric Winner | Material & Prop Realism | Spatial / Technical Hygiene | Performance Winner | Scene LOC Winner |
|---|---|---|---|---|---|
| `01-pavilion` | **Baseline** *(sky/sunbeam)* | **Stagecraft** | **Stagecraft** *(coupled sun, 0 float/ovlp)* | Tie (`60.0 FPS`) | **Stagecraft** (`−16.9%`) |
| `02-atrium` | **Baseline** *(scale/contrast)* | **Stagecraft** | **Stagecraft** *(chrome-free `/`, 0 float/ovlp)* | Tie (`60.0 FPS`) | **Stagecraft** (`−29.7%`) |
| `03-highland` | **Stagecraft** *(decisive)* | **Stagecraft** *(decisive)* | **Stagecraft** *(0 float/ovlp)* | **Stagecraft** (`60 FPS`, `0.50ms` CPU) | **Stagecraft** (`−37.1%`) |
| `04-alley` *(Holdout)* | **Baseline** *(mood/emissives/puddles)* | **Stagecraft** *(props/timber/stone)* | **Stagecraft** *(0 float/ovlp)* | **Baseline** (`60.0` vs. `47.8 FPS`) | **Stagecraft** (`−27.0%`) |

**Bottom Line:** Stagecraft v0.1.0 proved it reliably slashes scene boilerplate (**−28.4% LOC**, 4/4 spatial audit pass, 4/4 chrome-free `/`, 0 console errors) and delivers a generational leap in photographic material/prop fidelity (`03-highland` is a blowout win). However, the frozen run—and especially the unseen `04-alley` holdout—exposed exact, fixable v0.1.0 framework defects in volumetric shading, nocturnal AgX color management, wet-surface specular AA, water foam, CLI asset guardrails, and multi-reflector draw-call budgets.

---

## 4. Consolidated Stagecraft v0.2 Engineering Backlog

Every item below comes directly from real defects or workarounds encountered during the frozen `v0.1.0-showdown` runs (`#50, #56, #66, #69, #72, #74, #75, #78, #80, #82, #83, #85`) and this unified audit:

### P0 — Correctness & Visual Bugs
1. **`rig.ts` Volumetric Shaft `premultipliedAlpha` (`alpha^2` Dimming Bug)** *(hit by `01-pavilion` & `02-atrium`)*
   - **Root Cause:** `createVolumetricShaftMaterial` writes premultiplied `gl_FragColor = vec4(uColor * alpha, alpha)` with `blending: THREE.AdditiveBlending` while leaving `premultipliedAlpha: false`, causing WebGL (`GL_SRC_ALPHA, GL_ONE`) to multiply by `alpha` a second time (`alpha^2` -> ~0.7% brightness at default opacity `0.16`).
   - **Fix:** Either set `premultipliedAlpha: true` or output un-premultiplied `vec4(uColor, alpha)` cleanly, and verify default shaft opacities across golden-hour and overcast presets. Also expose `hemiIntensity` in `CoupledRigOptions` (currently omitted, forcing manual mutation of `rig.hemiLight.intensity`) and improve `hdriBackground: false` golden-hour sky-dome zenith-to-horizon contrast so fog doesn't wash out the blue zenith (`01-pavilion`).
2. **`water.ts` `open-sea` Polka-Dot `shoreFoam` Bug** *(hit by `03-highland`)*
   - **Root Cause:** `shoreFoam: true` on the `open-sea` preset generates speckled white polka-dot blotches across open-water wave crests instead of depth/shoreline-hugging surf foam.
   - **Fix:** Replace crest-noise blobs with real terrain-depth / shore-distance foam masking (or depth-buffer soft-shoreline intersection) so coastal scenes get believable surf bands without mid-ocean dots.
3. **`lens.ts` Multi-`InstancedMesh` Grounding Bug, Overhanging-Eave Overlap, & Interior Sheet Sections** *(hit by `01-pavilion`, `04-alley`, `02-atrium`)*
   - **Multi-`InstancedMesh` Float Check (`lens.ts:721`):** `runSpatialChecks()` only raycasts `ent.meshes[0]` when an entity contains multiple `InstancedMesh` children—causing false-positive floating alerts whenever a top part (e.g., bench seat) is added before its footing `InstancedMesh`. **Fix:** Compute the lowest `minY` across all child `InstancedMesh` instances (or union per-instance sub-boxes).
   - **Overhanging Architectural Eaves Overlap:** Sibling overlap checks use aggregate entity `Box3`, causing props tucked safely beneath storefront awnings/eaves to false-positive unless eaves are split into separate elevated `support` groups. **Fix:** Support narrow-phase per-child-mesh AABB testing for non-instanced multi-mesh `architecture`/`support` groups just as already done for `InstancedMesh`.
   - **Enclosed-Interior Ortho Sheet Views (`02-atrium`):** Orthographic `FRONT`/`SIDE` cameras in `?lens=sheet` sit outside opaque interior walls. **Fix:** Add an optional `interiorSection: true` camera/clipping-plane hint (or backface-only wall culling during ortho sheet renders) so enclosed interiors reveal their interior elevation cleanly.
4. **`init` Scaffold Missing Vite `resolve.dedupe: ['three']`** *(hit by all 4 Stagecraft scenes)*
   - **Root Cause:** Linking `@stagecraft/layout` via local `file:` dependency causes Vite to bundle a second copy of `three` and emit `WARNING: Multiple instances of Three.js being imported` (+ ~115 KB duplicate bundle bloat) until every scene manually adds `vite.config.ts` with `resolve: { dedupe: ['three'] }`.
   - **Fix:** Emit `vite.config.ts` with `resolve: { dedupe: ['three'] }` by default in `stagecraft init`.

### P1 — Asset Pipeline (`cli` `fetch`) & Layout API Guardrails
5. **`cli` `fetch` Uncapped Download Size, Multi-Mesh `--max-tris` Overshoot, & Empty `NO_MATCH` Candidates** *(hit by all 4 scenes)*
   - **Download Size Cap & Progress:** `fetch "pine tree" --type model` stalled >3.5 minutes downloading an uncapped multi-100MB Poly Haven asset with zero progress output (`03-highland`). **Fix:** Add a strict default download cap (e.g., `--max-download-mb 40`), streaming progress bar, and timeout with immediate lean alternative suggestions.
   - **Multi-Mesh Diorama `--max-tris` Floor & Sub-Node Isolation:** Requesting `--max-tris 1800–2500` returned 9,844 tris (`wooden_barrels_01`, 3.96m multi-piece debris diorama), 9,016 tris (`potted_plant_02`), 11,275 tris (`boulder_01`), and 4,207 tris (`rock_moss_set_01`) due to Meshopt `lockBorder` on multi-part geometry. **Fix:** Warn explicitly when post-decimation tri-count exceeds `--max-tris`, report bounding-box span & sub-node list, and add a `--node <name>` extractor or auto-filter multi-object dioramas when a single prop is queried.
   - **Search Fallback (`NO_MATCH`):** Queries like `"travertine"`, `"brass"`, `"copper"`, and `"mossy boulder"` returned `NO_MATCH` with empty `topCandidates: []` despite close matches (`boulder_01`, `rock_moss_set_02`, `granite_tile`, `rusty_metal_02`) existing in the catalog. **Fix:** Add material synonym expansion and always populate `topCandidates` with the top 5 fuzzy matches even on low-confidence misses.
6. **`@stagecraft/layout` `scatter()` Elevation `heightRange` Filter** *(hit by `03-highland`)*
   - **Gap:** `scatter()` lacks `heightRange: [minY, maxY]` and `maxSlopeDeg` filters, forcing coastal/mountain scenes to construct throwaway elevation-filtered raycast sub-meshes to prevent rocks/foliage from spawning underwater or on vertical cliff ledges (and still letting 1 boulder perch on a steep cliff face in `03-highland`).
   - **Fix:** Add native `heightRange?: [number, number]` and `maxSlopeDeg?: number` options to `scatter()`.
7. **`applySurfaceWeathering` + Procedural `aoMap` `uv1` Gotcha** *(hit by `01-pavilion`)*
   - Procedural Three.js geometries lack `uv1`, so attaching an `ARM` map as `aoMap` silently fails or breaks unless `arm.channel = 0` is set manually. **Fix:** Auto-set `aoMap.channel = 0` (or verify `uv1`) inside `loadPBR` / `applySurfaceWeathering` helper docs.

### P2 — Visual Craft & Performance Guidance for Nocturnal / Multi-Reflector Scenes
8. **AgX Warm Emissive Calibration & Nocturnal Rig Presets** *(learned from holdout `04-alley`)*
   - Under `AgXToneMapping`, mid-intensity orange/amber emissives (`#ff9944`) desaturate toward pastel peach-salmon, and default `nocturnal-neon` `envIntensity` over-illuminates dark timber facades.
   - **Fix:** Lower `nocturnal-neon` default `envIntensity` / `hemiIntensity`, add a documented **AgX Emissive Saturation Guide** in `SKILL.md` (pushing hue deeper red-orange with higher `emissiveIntensity` + `toneMapped` bloom threshold tuning, plus `onBeforeCompile` backlit paper shader pattern), and support optional `MeshStandardMaterial` roughness-filtering / normal-scale mip attenuation to prevent **wet-cobble high-frequency specular firefly aliasing** (`04-alley`).
9. **Multi-Reflector & Draw-Call Performance Budget Enforcement (`stage.ts` / `lens.ts`)** *(learned from holdout `04-alley`)*
   - On `04-alley`, two planar `Reflector` puddles + GTAO + Bloom multiplied 171 geometries across 23 passes (`1,300` draw calls) and dropped steady-state FPS from `60.0` to `47.79 FPS` (`26.3 FPS` in `?lens=sheet`).
   - **Fix:** Support half-resolution (`0.5×`) & frustum-culled or shared-plane puddle `Reflector` in `createWater('reflective-pool')`, skip secondary reflectors during 4-panel orthographic `?lens=sheet` views, and surface a `perf` budget warning in `audit()` when `drawCalls > 600` or `avgFps < 55`.
