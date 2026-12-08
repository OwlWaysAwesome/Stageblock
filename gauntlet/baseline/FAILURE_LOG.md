# Stagecraft Day 1 Baseline Gauntlet — Telemetry & Failure Log

**Audit Date:** 2026-12-08  
**Harness:** Google Chrome (`ANGLE Metal Renderer: Apple M4`), `1280x720` (`dpr: 1`), `npx vite preview --port 4173 --strictPort`, sequential single-scene runs, 90-frame rAF telemetry capture.  
**Clean-Room Verification:** **3/3 PASS** — `three@0.174.0` pinned identically to `starter/package.json`, zero external packages/URLs/skills, `window.__BENCH_RENDERER__` intact, `npm run build` (`tsc --noEmit && vite build`) exits 0 across all 3 scenes.

---

## 1. Benchmark Telemetry Summary

| Metric | `01-pavilion` | `02-atrium` | `03-highland` | Combined / Avg |
|---|---:|---:|---:|---:|
| **Source Files (`src/**/*.ts`)** | 5 | 8 | 11 | **24 total** |
| **TypeScript LOC** | **2,685** | **2,397** | **3,670** | **8,752 total (2,917 avg)** |
| **Dist Raw Size (KB)** | 561.82 KB | 574.49 KB | 568.23 KB | 568.18 KB avg |
| **Dist Gzip Size (KB)** | 146.39 KB | 148.44 KB | 149.39 KB | 148.07 KB avg |
| **Avg FPS** | **60.01** | **60.00** | **60.00** | **60.00** |
| **p5 FPS (5th percentile)** | **59.52** | **59.88** | **59.88** | **59.76** |
| **Avg Frame Time (ms)** | 16.66 ms | 16.67 ms | 16.67 ms | 16.67 ms |
| **True Per-Frame Draw Calls** | **41** (1 pass) | **126** (16 passes)* | **32** (1 pass) | — |
| **Raw `info.render.calls`** | 41 | 1 *(OutputPass reset!)* | 32 | — |
| **True Per-Frame Triangles** | **204,744** | **8,468** *(4,254 main + 4,200 reflector)* | **407,122** | — |
| **Geometries (`info.memory`)** | 41 | 41 | 32 | — |
| **Textures (`info.memory`)** | 26 | 28 | 11 | — |
| **Shader Programs** | 18 | 20 | 28 | — |
| **JS / WebGL Console Errors** | 0** | 0** | 0** | **0** |
| **Clean-Room Pass** | PASS | PASS | PASS | **3/3 PASS** |

\* *Instrumentation Caveat (`02-atrium`):* `EffectComposer` (`RenderPass` + `UnrealBloomPass` + `OutputPass`) + planar `Reflector` calls `renderer.render()` **16 times per frame** (`42` calls / `4,200` tris for Reflector, `70` calls / `4,254` tris for Main RenderPass, `14` fullscreen post passes). Because `renderer.info.autoReset` defaults to `true`, reading `window.__BENCH_RENDERER__.info.render` after `composer.render()` reports only the final `OutputPass` (`1` call, `1` triangle). Any Stagecraft benchmark harness **must** sum across all render passes inside a frame.  
\*\* *Favicon 404:* Every scene logged 1 browser `404` for `/favicon.ico` inherited from `starter/index.html` (no `<link rel="icon">`). Zero application, shader, or WebGL errors occurred.

**Headline Boilerplate Tax:** Frontier Gemini 4 Neon burned **8,752 LOC** (~2,917 LOC/scene) hand-rolling procedural canvas noise textures (`1,389 LOC` across the three `textures.ts` files alone!), PMREM sky rigs, shadow setups, water shaders, mist/sunbeam shaders, and camera clamps — and **still hit a hard visual realism ceiling** in organic assets, material weathering, contact AO, and spatial/lighting coherence.

---

## 2. Brutally Honest Per-Scene Visual & Spatial Teardown

### 01-pavilion — Golden-Hour Travertine Pavilion (`2,685 LOC`, 41 calls, 204.7k tris)
- **Hero:** [01-pavilion_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/baseline/screenshots/01-pavilion_hero.png)  
- **Inspect:** [01-pavilion_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/baseline/screenshots/01-pavilion_inspect.png)

**What Actually Works:**
- Classical architectural proportion and craftsmanship are genuinely strong for pure procedural Three.js: 8 fluted columns with Attic bases and volute capitals, curved stone arches with keystones and spandrel medallions, dentiled circular cornice, ribbed shallow dome, and a luminous Voronoi-caustic sunken bronze basin.
- Warm twilight-to-amber sky gradient and distance fog read well at Hero distance.

**What Still Fails (Even After 2 Polish Passes):**
1. **Play-Doh / Candle-Flame Cypresses:** Despite Pass 1 replacing smooth cones with "multi-tuft organic cypresses," every tree still reads as a flat olive-khaki clay blob pinched to a razor-sharp pencil tip on a bare stick trunk. Zero foliage card layering, zero backlit translucency, and **zero cast ground shadows** (they sit outside the `15.5m` directional shadow frustum).
2. **Smooth Brown-Mud Hillside & Hard Shadow-Frustum Clip (`inspect` view):** The surrounding hills look like untextured brown plastic mud with zero scrub, grass, rocks, or surface normal breakup. On the right edge of `01-pavilion_inspect.png`, the pavilion's cast shadow abruptly slices off along a straight line where `shadowExtent = 15.5` runs out—an instant realism breaker.
3. **Physically Impossible Sunbeam Angle (`hero` view):** The golden-hour directional sun sits at ~17.5° elevation casting long horizontal shadows across the right plaza, yet the volumetric oculus sunbeam falls nearly vertically straight down into the central basin (~60° off the actual sun vector!). Once spotted, the lighting looks faked.
4. **Arch-to-Capital Junctions & Stretched Dome/Plaza UVs (`inspect` view):** Curved arch spandrels overhang the square column abaci with boxy 90° step seams. The outer dome shows horizontal lathe-wrapped travertine banding instead of radial ashlar block courses, and the outer plaza tiles stretch linearly instead of laying radially.
5. **Zero Contact AO & CAD-Clean Sterility:** Every step, column base, dentil, and rim bollard is razor-sharp computer-generated stone with zero crevice ambient occlusion (no SSAO/GTAO), mortar dust, edge wear, or weathering.

---

### 02-atrium — Moody Brutalist Concrete Atrium (`2,397 LOC`, 126 true calls / 70 main, 8.5k tris)
- **Hero:** [02-atrium_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/baseline/screenshots/02-atrium_hero.png)  
- **Inspect:** [02-atrium_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/baseline/screenshots/02-atrium_inspect.png)

**What Actually Works:**
- **Strongest overall baseline** in mood, scale, and lighting drama. Cool overcast skylight vs. restrained warm architectural uplights creates believable tonal contrast.
- Real planar reflections (`Reflector`) with subtle normal-map ripple distortion anchor the monolithic space convincingly at only 4,254 main-pass triangles—proving architectural planes + real reflections outperform brute-force triangle counts.

**What Still Fails (Even After 2 Polish Passes):**
1. **Unusable Interior Orbit / Pier Occlusion:** A standard 40–45° horizontal OrbitControls drag immediately rams the camera directly behind one of the massive foreground concrete piers, filling over half the viewport with a close-up concrete slab (because `clampInteriorCamera()` only clamps an outer room box and has zero pier-collision avoidance).
2. **Monolith Reads as Two Sharp Extruded Prisms (`inspect` view):** Up close, the hero weathered bronze monolith is just two crisp-edged rectangular boxes with a blurry streaky canvas texture—lacking sculptural relief, cast-metal micro-pitting, edge-wear specular breakup, or convincing verdigris accumulation in crevices. A harsh triangular highlight crease near its upper front face betrays flat box geometry, and its plinth edge casts a stark floating-looking dark rim.
3. **Uniform Checkerboard Concrete with Zero Waterline Dampness:** Every pier and niche wall repeats the exact same dry grey formwork grid with identical tie-hole dots all the way down into the flooded floor—zero dark capillary wet-concrete absorption band above the water, zero efflorescence/drip staining below the skylight, and zero corner contact AO.
4. **Harsh Bright Setback Ledges & Wall-Floor Light Leaks:** Angled pier mid-height setbacks catch bright flat specular bands without AO darkening; along recessed wall bases, bright hairline seams show where wall geometry meets the water plane.
5. **Visible Volumetric Mist Card Edge & Vinyl-Like Dais:** In `hero.png`, a faint straight diagonal plane edge is still visible in the mist curtain crossing the rear apse wall. Close up (`inspect.png`), the dais stone looks like blurry marble vinyl and the four corner uplights read as glowing flat square stickers rather than recessed fixtures with lenses/louvers.
6. **Unprompted HUD Overlay:** The bottom-left title and bottom-right camera preset buttons (`ATRIUM II` / `NAVE / MONOLITH / SKYLIGHT / WATERLINE`) were added unprompted—clean UI, but blind showdown captures should standardize chrome-free viewports.

---

### 03-highland — Misty Scottish Coastal Highland (`3,670 LOC`, 32 calls, 407.1k tris)
- **Hero:** [03-highland_hero.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/baseline/screenshots/03-highland_hero.png)  
- **Inspect:** [03-highland_inspect.png](file:///Users/rudrakshsaini/.gemini/antigravity/scratch/stagecraft/gauntlet/baseline/screenshots/03-highland_inspect.png)

**What Actually Works:**
- Complete prompt coverage and strong spatial restraint: the coastal footpath genuinely winds cleanly down to the jetty abutment without trees or grass poking through it, and the dark cove water with dawn sky reflection and warm amber lantern shimmer is atmospheric and readable.
- Best draw-call discipline of the three (32 calls, 60 FPS locked despite 407k triangles via heavy instancing).

**What Still Fails (Weakest Visual Quality Despite 53% More LOC Than Atrium!):**
1. **Smooth Marshmallow / Soap-Bar Boulders (`hero` & `inspect`):** Pass 2 welded icosahedron vertices to fix flat-shaded facets, which over-corrected into soft, smooth green-grey bars of soap! Zero fractured basalt planes, zero angular cliff scree, zero lichen/crevice micro-normal sharpness.
2. **Spiky Toothbrush Grass Tufts on Airbrushed Play-Doh Ground:** Even at 2,650 instanced tufts, individual dark spiky sea-urchin clumps sit isolated on top of a smooth blurry green-tan gradient hill with zero layered groundcover, zero mossy pebble/heather transition, and zero root contact AO.
3. **Stick-and-Cutout Scots Pines:** Uniform orange-brown tapered cylinder trunks/branches topped with flat dark-green alpha-cutout blobs—no gnarled bark displacement, no needle depth or wind-carved coastal silhouette, and obvious archetype repetition across the slope.
4. **Low-Poly Faceted Pyramid Plinth Under a Pancake-Stack Cairn (`hero` & `inspect`):** Right beneath the stone cairn sits a starkly visible **low-poly flat-faceted hexagonal green-grey pyramid** poking out of the smooth slope! The cairn itself looks like a symmetric Christmas-tree stack of smooth grey pancakes, with two stray thin white stone slivers clipping awkwardly out of the dirt beside its base (`inspect.png`).
5. **Airbrushed Cliff Backdrop & Uniform Ribbon Foam:** The background coastal cliff reads as a smooth misty ramp with faint smeared streaks rather than craggy columnar Scottish basalt cliffs and overhangs; shoreline foam is a uniform airbrushed white stripe hugging the water edge rather than broken surf/wet-rock foam around boulders.
6. **Clean Toy-Like Timber Jetty (`inspect` view):** Uniform grey planks join a flat grey rectangular shore slab with minimal weathered grain, zero plank warp/variation, zero mooring detail, and weak waterline wetness/barnacle transition on the pilings.

---

## 3. Pass 0 → Pass 2 Regressions & Wasted Polish Turns

Reading the baseline build and polish logs (`#7`, `#9`, `#11`, `#13`, `#15`, `#17`, `#18`, `#19`, `#21`) exposes the exact recurring failure modes that consumed 100% of the 2 allowed polish turns without ever reaching studio quality:

| Failure Class | Where It Happened | Polish Turns Burned | Root Cause |
|---|---|---|---|
| **Shader `NaN` → Black Screen via HDR Bloom** | `02-atrium` (Pass 0 → Pass 1) | **1 full turn** | `pow(0.0, ...)` inside custom water/mist/wash GLSL produced `NaN`s that corrupted `UnrealBloomPass` mip downsampling on ANGLE/Metal into a near-black frame. |
| **Shadow-Side Black Crush & Wrong Key Angle** | `03-highland` (Pass 0 → Pass 1) | **1 full turn** | Dawn sun placed behind the rear cliff put the entire foreground hillside, cairn, pines, and jetty into dark shadow crush; required full lighting/terrain/texture rescue. |
| **Camera Cropping, Column Blocking & Pier Occlusion** | `01-pavilion` (Pass 0 → 1 → 2), `02-atrium` (Pass 0 → 1 → 2) | **~1.5 turns across 2 scenes** | Blind spatial camera setup cropped the dome oculus, parked preset 2 behind a column, required 2 atrium framing passes, and STILL failed 45° user orbit occlusion. |
| **Procedural Material & Shader Trial-and-Error** | All 3 scenes (Pass 0 → 1 → 2) | **~2 turns across 3 scenes** | Bronze rendered orange-wood (Pass 0) then overly green (Pass 1); sine-dot caustics rewritten to Voronoi (Pass 2); sunbeam rebuilt twice; planar terrain UVs stretched on cliffs requiring Pass 2 world-space strata shader injection. |
| **Geometry Faceting ↔ Over-Smoothing Whiplash** | `03-highland` (Pass 1 → 2), `01-pavilion` (Pass 0 → 1 → 2) | **~1 turn** | Unwelded `IcosahedronGeometry` looked low-poly faceted → `mergeVertices` turned boulders into smooth soap bars; tubular dome coffers had to be rebuilt into rectangular beams; cairn plinth and jetty abutment floated/misaligned. |
| **Billboard / Card Seams & Oversized Particles** | `02-atrium` (Pass 0 → 1 → 2), `03-highland` (Pass 0 → 1) | **~1 turn** | Oversized orb dust motes, sharp angled mist-plane edges, and blocky sea-mist billboards required repeated alpha-feathering hacks. |

**Key Takeaway:** Without Stagecraft, frontier models spend **both** of their visual polish passes doing emergency triage (fixing NaNs, shadow crush, cropped cameras, stretched UVs, floating abutments, and awful procedural textures) — leaving **zero** budget for genuine cinematic look-dev.

---

## 4. Ranked Stagecraft v0.1 Leverage Matrix

Ranked empirically by **Blind Showdown visual leap per unit of engineering effort** against these 3 strong frontier baselines:

### Tier 1 — Undeniable Showdown Winners (Build First)
1. **High-Craft Multi-Channel PBR Material + Triplanar Weathering System & NaN-Safe Post Stack (GTAO/SSAO + ACES + Bloom)**  
   - **Why #1:** Attacks the #1 tell across **all 3 scenes** simultaneously. Real contact AO (GTAO/SSAO) immediately eliminates the floating CAD look on plinths, piers, rocks, and grass roots. Curated PBR material recipes (ashlar travertine, board-formed concrete with **wet capillary waterline band**, fractured wet basalt, patinated cast bronze with edge-wear) + built-in world-space triplanar mapping obliterate UV stretching and synthetic canvas-noise patterns. A built-in NaN-safe HDR bloom/tonemap pipeline permanently kills the Pass 0 `02-atrium` black-screen disaster.
2. **High-Craft Natural & Organic Asset Generators (Layered Foliage, Craggy Fractured Rocks, Sculpted Groundcover)**  
   - **Why #2:** Organic nature is where raw Three.js collapses catastrophically (`03-highland` burned 3,670 LOC and still looked like a 2005 prototype; `01-pavilion`'s Play-Doh cypresses dragged down an otherwise strong hero). Providing genuinely artistic multi-tier conifer/cypress branch+needle card assemblies (with backlit translucency), angular fractured-plane craggy boulders/cliffs (NOT smooth icosahedrons!), and dense continuous turf/heather/scree blending will create a night-and-day gap in the Blind Showdown.
3. **Physically Coupled Lighting, Sky/IBL & Volumetric Atmosphere Presets**  
   - **Why #3:** Coupling sun elevation/azimuth directly to Sky Dome + PMREM IBL + Directional Shadow Rig + Height Fog + **True Sun-Aligned Volumetric Shafts** eliminates `01-pavilion`'s 60° sunbeam contradiction, `03-highland`'s Pass 0 shadow-side black crush, and `02-atrium`'s hard mist-card edges in 15 lines of declarative config instead of ~800 LOC of fragile GLSL per scene.
4. **Spatial Grounding, Spline Clearance, Auto-Fit Shadows & Collision-Safe Camera Rig**  
   - **Why #4:** Declarative `groundOnTerrain(sink, alignNormal)`, spline path exclusion masks, automatic `fitShadowFrustum(bounds)` (fixing `01-pavilion`'s clipped right-side shadow box!), and obstacle-aware OrbitControls (fixing `02-atrium`'s pier-blocking 45° orbit and `01-pavilion`'s column-blocked preset!) eliminate almost every spatial/framing polish failure on Pass 0.
5. **Unified Water & Wet-Junction Primitive (Planar Reflections + Ocean Swell + Caustics + Shore Foam)**  
   - **Why #5:** Every single gauntlet scene required bespoke water (~600–800 LOC combined). One configurable Stagecraft water primitive (supporting planar reflection, Voronoi caustics, depth-based broken shoreline foam, and automatic wet-roughness darkening near `waterLevel`) delivers higher visual fidelity with ~90% less code.

### Explicitly LOWER-LEVERAGE Than Expected (Do NOT Over-Invest for v0.1)
- **Aggressive Draw-Call / Instancing Micro-Optimization:** All 3 raw Three.js baselines ALREADY run at **locked 60.0 FPS** (`p5 >= 59.5 FPS`) at 1280×720 on Apple M4 with 32–126 draw calls and up to 407k triangles. Squeezing draw calls further will be invisible in a Blind Showdown; spend that GPU headroom on **GTAO/SSAO, higher-res shadows/CSM, richer foliage/rock geometry, and sharper textures** instead!
- **Bundle-Size Micro-Shaving:** Raw baselines already sit at **146–149 KB gzipped** (`three@0.174.0` dominates). Keep Stagecraft clean, but shaving 10–20 KB won't win visual comparisons.
- **Thin Imperative Wrappers Over Basic Architectural Primitives:** Frontier models already build fluted columns, arches, coffers, and brutalist piers competently in raw Three.js. Generic DSL wrappers around `BoxGeometry`/`Mesh` add syntax overhead without visual lift unless they embed real craft (beveled edge wear, ashlar/triplanar UVs, contact AO, collision bounds).
- **Custom In-Scene HUD / Button Toolkits:** Easy for models to add, low visual impact, and risks skewing blind visual comparisons unless cleanly toggleable/hidden.
- **Benchmark Harness Fix (Mandatory Tooling Note):** Update Stagecraft's automated telemetry collector to hook multi-pass `renderer.render` totals rather than trusting post-frame `window.__BENCH_RENDERER__.info.render`, which silently reports `1` draw call / `1` triangle whenever `EffectComposer` + `OutputPass` is active.
