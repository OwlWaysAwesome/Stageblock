---
name: stageblock
description: Autonomously direct, scaffold, hot-patch live via warm CDP, and ship studio-grade 60 FPS Three.js 3D worlds and exact real-world replicas using Stageblock v3.0 — 25 zero-dependency Stage Kit modules (including shaderHook, Declarative Scene IR scene.ts, spatial procedural audio.ts, camera sequencer.ts, ring-LOD world.ts, and <stageblock-viewer> viewer.ts), @stageblock/layout v3 (createSurfaceIndex, 5-point corner grounding, faceToward, distributeAlong), 20 stdio MCP tools + 4 MCP Resources, interactive ?lens=studio + diagnostic G-buffer modes (depth/normals/albedo/roughness), SAT OBB overlap checks, perceptual SSIM/Sobel/CIELAB diff heatmaps, executable .stageblock/blueprint.json validation, multi-provider PBR + global disk cache, OSM pitched roofs & procedural facades, Voronoi water caustics & Beer-Lambert absorption, 3D SH irradiance grids, full WebGPU/TSL weathering & post-FX parity, and async SH Gaussian Splats.
---

# Stageblock Operating Manual (`v3.0`)

Use Stageblock to turn a single user prompt (e.g., *"Use Stageblock to generate a 3D candy world"* or *"Build an exact replica of the Taj Mahal"*) into an **elite, portfolio-grade, 60 FPS interactive 3D world** — never stopping at a pass-1 greybox or flat "technical demo" even if `audit().pass === true`.

> **Core rule:** `window.__stageblock.audit().pass === true` checks **mechanical hygiene** (grounding, SAT OBB overlaps, exposure bounds, framing, FPS). **It does NOT measure artistic excellence or real-world fidelity.** You are NOT finished until your visual critique of **every** rendered angle in `stageblock inspect` scores **≥ 9/10 across all 10 rubric dimensions** and perceptual reference metrics pass cleanly.

---

## 1. Zero-Friction Bootstrap, Scene IR & Track Selection

Start any empty folder in one command:
```bash
npx stageblock create ./my-world --template stylized --profile showcase
# Templates: minimal | stylized | architectural
# Profiles (asset budgets): web (4 MB) | showcase (20 MB) | cinema (60 MB)
cd my-world && npm install
```
*(In an existing Vite project, use `stageblock init --dir . --profile showcase --install-skill && stageblock add --all --dir .`, which also copies Basis Universal transcoder files to `public/basis/`. To keep installed blocks aligned with newer CLI releases without losing local edits, run `stageblock sync` or `stageblock doctor --fix`.)*

### Declarative Scene IR (`scene.stageblock.json`) & `<stageblock-viewer>`
For rapid iteration, JSON-driven worlds, or 3-line embedding across React/Next.js/Vue/Svelte/Astro/HTML:
- Define a `version: 1` `StageblockSceneSpec` in `scene.stageblock.json` (`stage`, `sky` or `rig`, `terrain`, `water`, named `materials`, declarative `entities` with `placement`, `camera`, `lens`) and build it via `buildSceneFromSpec(spec)` (`./stageblock/scene`).
- Mutate lighting, exposure, LUT, sky time, camera, materials, and transforms live in `<100 ms` via `applyScenePatch(handle, patch)` or `window.__stageblock.patch(delta)`, and round-trip with `serializeSceneSpec(handle)`.
- Embed anywhere with `<stageblock-viewer spec="./scene.stageblock.json" quality="balanced" renderer="auto"></stageblock-viewer>` (`defineStageblockViewer()` from `./stageblock/viewer`), or compile to a static deployable bundle / single `.glb` via `stageblock export . --format bundle|glb`.

Before writing scene geometry, pick **Track A** or **Track B** and lock a visual anchor:

### Track A — Imagined / Stylized Worlds (e.g., *"3D candy world"*, *"floating sky city"*, *"cyberpunk alley"*)
1. **Generate a Concept Art Keyframe first** (via image generation) matching the exact desired mood, silhouette hierarchy, hero focal landmark, palette, and lighting drama.
2. Save it to **`.stageblock/reference.png`**.
3. Pick calibrated stylized/cinematic foundations:
   - **Lighting & Sky:** `createCoupledRig(stage, { preset: 'stylized-daylight' })` or `createPhysicalSky(stage, { time: 0.72, clouds: { enabled: true, style: 'volumetric' } })` + `createCascadedShadows(stage, { sourceLight: sky.sunLight, cascades: 3, fade: true })`.
   - **Materials (`./stageblock/materials`):** Use `createMaterialRecipe(...)` (`'glazed-candy'`, `'gummy'`, `'hard-candy'`, `'frosting'`, `'cotton-candy'`, `'sugar-sparkle'`, `'metallic-foil'`, `'architectural-glass'`, `'frosted-glass'`, `'polished-marble-sss'`) instead of flat `MeshStandardMaterial` plastic.
   - **Anti-aliasing & color:** Enable `msaaSamples: 4`, optional `dof`, `lut` (`'kodak-warm'`, `'cinema-teal-orange'`, `'fuji-vivid'`, `'noir-matte'`, `'pastel-pixar'`), and tuned `optical` grading (`saturation`, `contrast`, `warmth`, subtle `grain` & `vignette`).

### Track B — Real-World Replicas (e.g., *"Taj Mahal"*, *"Eiffel Tower"*, *"Tokyo alley"*, *"classic car"*)
**NEVER model real-world landmarks or objects from fuzzy memory.**
1. **Research & collect real references** (photos across front, 3/4, close-up, and interior views if applicable). Save the primary establishing reference photo to **`.stageblock/reference.png`**.
2. Write an **executable `.stageblock/blueprint.json`** before writing Three.js code:
   ```json
   {
     "subject": "Taj Mahal",
     "tolerancePct": 15,
     "realWorldDimensionsMeters": { "width": 95, "height": 73, "depth": 95 },
     "symmetry": "bilateral",
     "componentCounts": { "minaret": 4, "chhatri": 4, "arch": 2 },
     "requiredMaterials": ["marble", "sandstone"],
     "doNotHallucinate": [
       "NO exterior staircase climbing the front marble plinth (real plinth uses recessed side/interior stairs and blind arches)",
       "NO flat ceiling inside the vaulted central iwan"
     ]
   }
   ```
3. Verify every geometric invariant mechanically via `stageblock inspect --blueprint .stageblock/blueprint.json` (or MCP `validate_blueprint`) AND verify every `doNotHallucinate` invariant visually against the 3-panel perceptual heatmap **`compare.png`** (`HERO RENDER | REFERENCE | PERCEPTUAL DIFF HEATMAP`) on every pass.

---

## 2. Mandatory Autonomous Refinement Loop (Hard ≥ 9/10 Gate)

### Fast `<100 ms` Warm-CDP Live Bridge & `?lens=studio`
Avoid 10-second cold rebuilds when tuning lighting, exposure, sky time, materials, or entity placement:
- Use MCP live bridge tools (`query_scene`, `patch_scene`, `inspect_entity`, `validate_blueprint`) or `stageblock inspect --reuse-session` — backed by `cdpPool`, they reuse a warm headless Chrome session and return live diffs & PNGs in `<100 ms`.
- For human-in-the-loop visual polishing, open **`/?lens=studio`** (0 DOM emitted on default `/`) to click-pick meshes with wireframe outlines, adjust transforms/materials/exposure/bloom/LUT/sky time live, and click **"Copy Patch JSON"** to commit exact values back into code or `scene.stageblock.json`.
- Inspect geometry and PBR channels directly with single-pass diagnostic G-buffers: **`?lens=depth`**, **`?lens=normals`**, **`?lens=albedo`**, **`?lens=roughness`**.

Execute these **5 progressive stages**, running `stageblock inspect` after every stage and opening **all** captured PNGs (including any auto-zoomed `defect-<n>-<slug>.png` captures) with your image reader:

```bash
# Serve production build (preferred) or dev server, then inspect angles + diagnostic G-buffers + blueprint + perceptual diff
npm run build && npx vite preview --port 4173 --strictPort &
npx stageblock inspect --url http://localhost:4173/ --out .stageblock/inspect \
  --views hero,orbit-left,orbit-right,eye-level,closeup,sheet,depth,normals \
  --ref .stageblock/reference.png --blueprint .stageblock/blueprint.json --dpr 2 --json
```

| Stage | Focus | Exit Check |
|---|---|---|
| **1. Greybox & Proportions** | True meter-scale massing, splatmap/carved terrain (`terrain.ts`), OSM roofs (`tiles.ts`), hero silhouette hierarchy, camera framing (`fov: 38..40`), executable `blueprint.json` verified via `validate_blueprint` + `sheet.png` ortho views. | Zero floating/SAT OBB overlaps, `blueprintReport.pass === true`. |
| **2. Hero Silhouettes & Assets** | Never ship raw `BoxGeometry` on hero structures — use `createBeveledBoxGeometry`, `createStructuralBeamGeometry` (`i-beam`/`h-beam`/`c-channel`/`w-beam`), `geo.ts` arches/moldings/sweeps/CSG, Image-to-3D (`generate-model`), or fetched GLBs. Ground wide props on slopes with `footprint: 'corners'` + `groundContactAo` or `createContactShadowDecal`. | Silhouettes and chamfered rims read unmistakably in `clay` & `normals` panels. |
| **3. Materials, Lighting & Atmosphere** | **One Lighting Truth**: NEVER stack a second `HemisphereLight` on top of `createPhysicalSky`/`createCoupledRig`. Wire `sky.skyTexture` into `createWater({ skyTexture: sky.skyTexture, caustics, depthAbsorption, depthSampler })`. Use `createIrradianceGrid` for interior bounce or calibrated `gallery-matte` for neutral off-white ceilings. Compose `foliage` + `weathering` + `sky.applyAerialMist` + `csm` in any order safely via `shaderHook.ts`. | Strong warm-key vs cool-shadow contrast (`p95 - p5 >= 0.35`), deep cobalt-to-amber twilight (zero mauve wash), verified `albedo`/`roughness` G-buffers. |
| **4. Micro-Storytelling & Living World** | Add `createProceduralGrassField()` (3D curved backlit grass/weeds), EZ-Tree forests (`createInstancedTreeFromModel`), `createSunShafts(..., { dustModulation, horizonFade })`, GPU particles (`fx.ts`), spatial procedural soundscapes (`audio.ts`), camera/timelapse rails (`sequencer.ts`), and chunk streaming/exploration (`world.ts`). | `eye-level.png` and `closeup.png` feel genuinely photographic, alive, and grounded. |
| **5. Adversarial Perceptual Diff & Retina Perf Polish** | Run `stageblock inspect --dpr 2 --ref .stageblock/reference.png --blueprint .stageblock/blueprint.json`. Inspect `perceptualDiff` (`ssim`, `edgeIoU`, `paletteDeltaE`, `contrastDelta`, `overallScore`), the 3-panel heatmap `compare.png`, and zero `defect-*.png` captures. Verify `passes <= 12`, `avgFps >= 55` at Retina DPR, and `warnings: []`. | `status === "OK"`, 0 warnings/errors, Retina 60 FPS, all 10 rubric scores ≥ 9/10. |

### The 10-Dimension Elite Critique Rubric (Score Honestly — Be Brutal)
1. **Silhouette & Massing Hierarchy** — Distinct primary, secondary, and tertiary forms; readable even in flat clay & `normals`.
2. **Scale, Proportions & Structural Accuracy** — Real-world meter scale; believable thickness, arches, roofs, joints, steps, railings.
3. **Reference / Real-World Fidelity** — Matches `.stageblock/reference.png` (`compare.png` heatmap + `perceptualDiff`) and `.stageblock/blueprint.json` with **zero hallucinated features**.
4. **Material Tactility & Specular/SSS Realism** — Distinct roughness contrast (`?lens=roughness`), crisp normal relief, SSS/clearcoat/sheen/sparkle where physically appropriate; zero plastic flat sheen.
5. **Close-Up Macro Craft (`closeup.png`)** — Zero blurry stretched UVs, exposed primitive seams, jagged low-poly curves, or paper-thin intersections.
6. **Lighting Contrast, Key/Fill/Rim & Exposure** — Rich dynamic range, clean darks + crisp highlights, zero washed-out haze or muddy flat fill; neutral off-white gallery ceilings.
7. **Sky, Depth Layering & Aerial Atmosphere** — Strong foreground/midground/background separation; deep twilight cobalt zenith into warm amber horizon, matched fog, volumetric clouds & dust-modulated sun shafts.
8. **Organic Foliage / Sculpted Hero Detail** — Natural irregular silhouettes, backlit translucency, variation in scale/hue/tilt.
9. **Hero Framing & Composition** — Balanced rule-of-thirds/axial framing, clear focal hook, zero cropped hero edges or clipped inspection cameras.
10. **Grounding, Performance & Runtime Hygiene** — `audit.pass === true`, `floating: []`, `overlaps: []`, `warnings: []`, `consoleErrors: []`, `pageErrors: []`, smooth 60 FPS, chrome-free `/` canvas.

> **Anti-Early-Stop Rule:** If you have a subagent capability, invoke a fresh **Adversarial Art Director Critic** to inspect `.stageblock/inspect/*.png` independently and issue concrete defect tickets before deciding you are done.

---

## 3. Quality Profiles, Multi-Provider PBR, Global Cache & 3-Tier Asset Pipeline

### Quality Profiles (`QUALITY_PROFILE_BUDGETS_MB`)
| Profile | Total Asset Budget | Default PBR Size | Default Card Size | Default GLB Max Tris / Tex | Default KTX2 Codec |
|---|---|---|---|---|---|
| `web` | **4 MB** | 1024 px | 512 px | 12,000 tris / 1024 px | `etc1s` (`basislz`) |
| `showcase` | **20 MB** | 2048 px | 1024 px | 35,000 tris / 2048 px | `uastc` (`zstd`) |
| `cinema` | **60 MB** | 2048 px (4096 WebP) | 1024 px | 100,000 tris / 2048 px KTX2 | `uastc` (`zstd`) |

### Mandatory Texturing Rule — Image Generator First (Multi-Provider + Semantic Priors + Global Cache)
**Every visible surface created in Stageblock — hero architecture, terrain, roads, boulders, benches, railings, curbs, furniture, AND small props — MUST be textured using an image generator (defaulting to Nano Banana 3 / `gemini-nano-banana-3`):**
1. **Primary Path (Always Try First):**
   - Generate a flat-lit, orthographic, weathered albedo texture and compile via `pack-pbr --auto-height --delight --seam-mode toroidal`, OR call `stageblock generate-pbr` directly with multi-provider routing (`--provider auto|gemini|openai|http`):
     - **`gemini` (default):** Nano Banana 3 chain (`GEMINI_API_KEY`).
     - **`openai`:** OpenAI Images API `gpt-image-1` (`OPENAI_API_KEY`).
     - **`http`:** Custom JSON/image POST endpoint (`--http-url` / `STAGEBLOCK_IMAGE_URL`, e.g., local ComfyUI / Flux).
   - **Automatic Semantic Material Priors (`inferMaterialPbrPriors`):** Automatically calibrates `roughnessMin`, `roughnessMax`, `metalness`, and `normalStrength` from surface keywords (e.g., wet asphalt, brushed brass, matte plaster, weathered cedar) whenever not explicitly overridden.
   - **Content-Addressed Global Cache (`~/.cache/stageblock/` or `STAGEBLOCK_CACHE_DIR`):** Repeated prompts/profiles hit disk cache instantaneously (`cached: true`). Inspect or purge with `stageblock cache status|clear` or bypass with `--no-cache`.
   ```bash
   stageblock generate-pbr "weathered coastal cedar planks with hairline grain splits and salt scuffs" \
     --provider auto --name bench_wood --profile showcase --out public/assets --json
   ```
   - Pair every generated PBR texture with **`distanceDetail` (`textureGrad`)** in `applySurfaceWeathering()` so close-ups reveal crisp micro-grain while far surfaces stay alias-free.
2. **Strict Fallback (ONLY When No Image Model Is Available):**
   - If `generate-pbr` returns `status: "UNAVAILABLE"` (`fallback: "shader"`), fall back cleanly to Stageblock's **procedural architectural shaders** (`createMaterialRecipe(...)` + `applySurfaceWeathering(...)`, or `buildingStyle: 'procedural-facade'` for GIS context) — NEVER leave flat untextured solid colors on visible meshes (`lens.ts` flags untextured plastic down to `0.45 m`).

### 3-Tier Asset Pipeline
1. **Tier 1 — Asset Sources (`generate-pbr`, `fetch --source`, `search`):**
   - **Trees & Bushes (Default First-Choice):** **`eztree`** (`eztree.dev`, MIT, keyless, offline-ready, 15 presets, `--seed <n>` & `--height <m>`). Always instance 2–3 seed variants with `createInstancedTreeFromModel()`.
   - **HDRIs & 3D Models:** `polyhaven` (`hdri`, `model`, `texture`), `ambientcg` (`texture`), `sketchfab` (`model`, `SKETCHFAB_API_TOKEN`), `smithsonian` (`model`, `SMITHSONIAN_API_KEY` or `DEMO_KEY`).
   ```bash
   stageblock search "oak" --source eztree --type model --json
   stageblock fetch "Oak Medium" --source eztree --type model --height 8.5 --seed 101 --name coastal_oak --out public/assets --json
   stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   ```
2. **Tier 2 — Image-to-3D (`generate-model`), Delit PBR, KTX2 Compression (`compress-ktx2`, `pack-pbr`, `pack-card`, `ingest`):**
   - Default output format is `'webp'`; pass `--format ktx2` or `--ktx2` for Basis Universal `.ktx2` / `KHR_texture_basisu` compression (capped at 2048 px / 12 Mpix).
   ```bash
   stageblock compress-ktx2 ./raw/stone_albedo.png --profile showcase --codec uastc --out public/assets --json
   stageblock pack-pbr --albedo ./raw/sandstone.png --delight --estimate-normals --profile showcase --format ktx2 --name sandstone --out public/assets --json
   stageblock ingest ./raw/hero.glb --name hero --height 3.2 --profile showcase --ktx2 --out public/assets --json
   ```
3. **Tier 3 (Opt-In) — Compressed Gaussian Splats (`ingest-splat` + `splats.ts`):**
   ```bash
   stageblock ingest-splat ./raw/statue.ply --name statue --height 2.4 --max-splats 120000 --max-kb 1200 --out public/assets --json
   ```
   `splats.ts` decodes `SH1`–`SH3` spherical harmonics (rendering view-dependent SH1 highlights in the vertex shader) and offloads back-to-front sorting to a zero-dependency inline `Blob` Web Worker (`asyncSort: true`, staying synchronous on `update(camera, true)` for deterministic `renderFrame()` capture).

---

## 4. Complete v3.0 CLI, MCP v2 Server & Stage Kit (`25` Blocks) Cheat Sheet

### MCP v2 Server (`stageblock mcp`) — 20 Tools + 4 Resources
Start the standard stdio JSON-RPC 2.0 server (`npx stageblock mcp`) with warm-CDP session reuse and clean Chrome shutdown:
- **Core Pipeline Tools (9):** `create_project`, `search_assets`, `generate_3d_model`, `generate_pbr` (supports `provider`, `httpUrl`, `noCache`), `compile_pbr`, `inspect_views` (supports `reuseSession`, `autoZoomDefects`, `blueprintPath`, and `depth|normals|albedo|roughness` views), `audit_scene`, `compare_reference` (returns `perceptualDiff` + 3-panel heatmap `compare.png`), `record_video`.
- **CLI Parity Tools (7):** `fetch_geo`, `ingest_model`, `ingest_splat`, `pack_card`, `compress_ktx2`, `doctor_project` (supports `fix: true`), `add_blocks`.
- **Live Warm-CDP Bridge Tools (4, `<100 ms`):**
  - `query_scene` — returns live scene graph (`entities`, `lights`, `camera`, `stats`, `materials`).
  - `patch_scene` — mutates stage/sky/camera/entities/materials live via `window.__stageblock.patch()` and returns an instant updated hero PNG.
  - `inspect_entity` — calls `focusEntity(entityName)` and returns a tight close-up PNG + entity metadata/pose.
  - `validate_blueprint` — executes `.stageblock/blueprint.json` (or inline spec) against the live stage via `window.__stageblock.validateBlueprint()`.
- **MCP Resources (`resources/list`, `resources/read`):**
  - `stageblock://skill` — this operating manual (`SKILL.md`).
  - `stageblock://blocks` — JSON catalog of all 25 Stage Kit blocks.
  - `stageblock://blueprint` — active project `.stageblock/blueprint.json`.
  - `stageblock://manifests` — indexed `public/assets/**/*.manifest.json` inventory.

### CLI (`stageblock`)
- `stageblock mcp` — Launch stdio MCP v2 server (20 tools + 4 Resources).
- `stageblock create <dir> [--template minimal|stylized|architectural] [--profile web|showcase|cinema] [--no-skill] [--force] [--json]`
- `stageblock init [--dir <path>] [--profile web|showcase|cinema] [--install-skill] [--json]`
- `stageblock add <blocks...> [--all] [--dir <path>] [--json]` — Install any of the **25 Stage Kit blocks** (with automatic transitive dependency resolution):
  `stage`, `rig`, `sky`, `csm`, `probes`, `terrain`, `tiles`, `fx`, `portal`, `weathering`, `water`, `foliage`, `assets`, `materials`, `splats`, `lens`, `geo`, `webgpu`, `shaderHook`, `scene`, `audio`, `sequencer`, `world`, `viewer`, `index`.
- `stageblock sync [--dir <path>] [--dry-run] [--force] [--blocks <csv>] [--registry <dir>] [--json]` — Detect & update drifted/missing `src/stageblock/*.ts` blocks, Basis transcoder files, and `stageblock.json` (protects local edits unless `--force`).
- `stageblock doctor [--dir <path>] [--fix] [--profile web|showcase|cinema] [--assets <dir>] [--max-assets-mb <n>] [--json]` — Audits project health, KTX2/Basis setup, and asset budgets; `--fix` repairs drifted blocks and Vite `three` dedupe automatically.
- `stageblock export <dir> [--format bundle|glb] [--out <path>] [--spec <path>] [--no-build] [--json]` — Exports a verified static deployable bundle (`export-manifest.json`) or compiles `scene.stageblock.json` / assets into a single normalized `.glb`.
- `stageblock cache <status|clear> [--cache-dir <dir>] [--namespace <name>] [--json]` — Inspect or clear the global content-addressed asset/PBR cache.
- `stageblock generate-pbr <prompt> [--provider auto|gemini|openai|http] [--http-url <url>] [--no-cache] [--cache-dir <dir>] [--out <dir>] [--name <id>] [--model gemini-nano-banana-3] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--seam-mode toroidal|masonry|none] [--json]`
- `stageblock fetch-geo --lat <deg> --lon <deg> [--radius 250] [--out public/assets/geo] [--name <id>] [--provider auto|osm|google-3dtiles|cesium-ion] [--dem-provider terrarium|open-elevation|flat] [--zoom 14] [--grid-size 65] [--json]`
- `stageblock search <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree] [--type hdri|texture|model] [--limit <n>] [--timeout-ms <n>] [--json]`
- `stageblock fetch <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree] [--type hdri|texture|model] [--name <id>] [--seed <n>] [--res 1k|2k] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--out <dir>] [--max-tris <n>] [--height <m>] [--mood <preset>] [--max-download-mb <n>] [--search-only] [--limit <n>] [--json]`
- `stageblock generate-model <image> --provider meshy|tripo|hunyuan3d [--out <dir>] [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--prompt <text>] [--keep-raw] [--json]`
- `stageblock ingest <input.glb|.gltf> [--out <dir>] [--name <id>] [--height <m>] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--node <name>] [--largest-mesh] [--unlock-border] [--json]`
- `stageblock pack-pbr --albedo <file> (--height <file> | --auto-height | --estimate-normals | --decal) [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--delight] [--estimate-normals] [--decal] [--alpha <file>] [--alpha-test <n>] [--chroma-key <hex>] [--inference-url <url>] [--inference-mode auto|remote|local] [--seam-mode toroidal|masonry|none] [--max-kb <n>] [--mood <preset>] [--json]`
- `stageblock pack-card <input> [--out <dir>] [--name <id>] [--size <px>] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--max-kb <n>] [--chroma-key <hex>] [--json]`
- `stageblock compress-ktx2 <input> [--out <dir>] [--name <id>] [--profile web|showcase|cinema] [--codec etc1s|uastc] [--size <px>] [--max-kb <n>] [--normal] [--linear] [--flip-y] [--no-mipmaps] [--json]`
- `stageblock ingest-splat <input.ply|.splat|.spz> [--out <dir>] [--name <id>] [--height <m>] [--max-splats <n>] [--max-kb <n>] [--json]`
- `stageblock inspect --url <url> [--out .stageblock/inspect] [--size 1280x720] [--views hero,orbit-left,orbit-right,eye-level,closeup,sheet,depth,normals,albedo,roughness] [--ref <image>] [--blueprint <path>] [--no-auto-zoom-defects] [--reuse-session] [--dpr 2] [--wait-ms 1500] [--json]`
- `stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080] [--loop-overlap 0.6] [--audio <wav>] [--out output.mp4] [--json]`

### Key Stage Kit APIs (`./stageblock/*` — 25 Zero-Dep Blocks)
```ts
// stage.ts — Fused CinemaGradePass (Sanitize + AgX + 3D LUT + Optical) + 0.5x Bloom + maxDpr 1.5 + adaptive governor
const stage = createStage({
  container, fov: 40, exposure: 1.05, quality: 'balanced',
  bloom: true, bloomScale: 0.5, bloomThreshold: 1.15, bloomStrength: 0.22,
  lut: { preset: 'kodak-warm', intensity: 0.25 },
  optical: { grain: 0.01, vignette: 0.14, chroma: 0.0005, saturation: 1.04, contrast: 1.04 },
  ktx2TranscoderPath: './basis/', shadows: true,
});

// shaderHook.ts — Safe composable shader injection (deduplicated & chained in any order across foliage/weathering/materials/terrain/sky/csm)
appendShaderHook(mat, 'custom_tint', (shader) => { /* ... */ });
hasShaderHook(mat, 'sky_mist_v1');

// sky.ts & rig.ts — Deep cobalt-to-amber twilight (no mauve wash), dust-modulated sun shafts, neutral gallery-matte ceiling bounce
const sky = createPhysicalSky(stage, {
  time: 0.72, mistStartDist: 60, mistEndDist: 280,
  clouds: { enabled: true, style: 'volumetric', coverage: 0.48, density: 1.35, windSpeed: 0.015, silverLining: 0.9 },
});
const shafts = createSunShafts(sky, { anchors: [[-6, 6, 4]], opacity: 0.10, dustModulation: 0.4, horizonFade: true, groundY: 0 });
const rig = createCoupledRig(stage, { preset: 'gallery-matte' }); // neutral off-white plaster ceilings without RectAreaLight LTC tables

// water.ts — Live sky reflections + GGX sun glitter + Voronoi caustics + Beer-Lambert depth absorption
// NOTE: depthSampler returns terrain elevation Y (water.ts computes depth = waterLevel - depthSampler(x, z))
const sea = createWater({
  mode: 'open-sea', waterLevel: -2.0, size: [960, 960],
  skyTexture: sky.skyTexture, sunDirection: sky.sunDirection, sunColor: sky.sunLight.color,
  depthSampler: (x, z) => terrain.sampleHeight(x, z),
  caustics: { strength: 1.2, scale: 1.1, speed: 0.9 },
  depthAbsorption: { enabled: true, coefficient: 0.5, shallowTint: '#2eb8b0' },
  fogUniforms: sky.mistUniforms, fogParsFragment: sky.mistParsFragment, fogFragment: sky.mistFragment,
});

// tiles.ts — OSM pitched roofs ('flat'|'gabled'|'hipped'|'pyramidal'), procedural facade textures, and road curbs/markings
const geoCtx = createGeoContext(geoData, { buildingStyle: 'procedural-facade', roadCurbs: true });
const roofedGeo = buildBuildingGeometry(footprint, 12, 0, 0, { roofShape: 'hipped', roofHeightMeters: 3.2, storyHeightMeters: 3.2 });

// probes.ts — Reflection probes + lightweight 3D SH/hemisphere interior irradiance bounce grid
const irrGrid = createIrradianceGrid(stage, { bounds: { min: [-8, 0, -8], max: [8, 5, 8] }, counts: [3, 2, 3], bounceIntensity: 0.45 });
irrGrid.bake();
// In onTick: irrGrid.update(stage.camera);

// webgpu.ts — Full TSL weathering parity + TSL post-processing (three@0.174..latest)
const { material: tslMat } = await createTslPbrMaterial({
  color: '#c8c2b8', triplanar: { scale: 0.5 }, macroVariation: { strength: 0.2 },
  groundContactAo: { groundY: 0, height: 0.45 }, edgeWear: { strength: 0.2 }, rainStreaks: { strength: 0.15 },
});
const tslPost = await createTslPostProcessing(webgpuRenderer, scene, camera, { exposure: 1.05, vignette: 0.16, bloom: { strength: 0.22 } });

// Living World Blocks: audio.ts, sequencer.ts, world.ts, scene.ts, viewer.ts
const sound = createSoundscape(stage);
sound.coupleSkyWind(sky);
sound.addWaterZone({ position: [0, 0, -10], radius: 18, kind: 'ocean-surf' });
sound.addAmbientPreset('forest', 0.35);

const seq = createCameraSequencer(stage, {
  duration: 12, loop: true, sky,
  keyframes: [
    { time: 0, position: [0, 4, 14], target: [0, 2, 0], skyTime: 0.68 },
    { time: 12, position: [12, 5, 10], target: [0, 2, 0], skyTime: 0.76 },
  ],
});

const streamer = createChunkStreamer({ chunkSize: 48, viewRadius: 3, lodRadii: [1, 2], maxBuildsPerFrame: 2, createChunk, disposeChunk });
const explorer = createExplorerController(stage, { sampleHeight: (x, z) => terrain.sampleHeight(x, z), waterLevel: -2, mode: 'walk' });

const built = await buildSceneFromSpec(sceneSpec, { container });
applyScenePatch(built, { sky: { time: 0.74 }, stage: { exposure: 1.08 } });
defineStageblockViewer(); // registers <stageblock-viewer> custom element

// lens.ts — Live bridge + ?lens=studio + G-buffer diagnostics + SAT OBB overlap audit + interiorSection: true
attachDirectorLens(stage, { heroRoot, sky, interiorSection: true, framingMode: 'architectural', referenceImageUrl: './.stageblock/reference.png' });
// window.__stageblock: { audit, setLens, getStats, setView, resetView, getSceneBounds, renderFrame,
//   getSceneGraph, patch, pick, focusEntity, findSafeCamera, validateBlueprint }
```

### Spatial Layout (`@stageblock/layout` v3)
```ts
const surfaceIndex = createSurfaceIndex(terrain.mesh); // 2D CSR grid + 3D DDA raycast accelerator (~300x faster)
place(bench).on(terrain.mesh, { x: 4, z: -2, footprint: 'corners', surfaceIndex, alignNormal: 0.8, sink: 0.01, role: 'prop' });
faceToward(bench, [0, 0, 0], { lockPitch: true });
const lamps = distributeAlong(lampPost, roadCurve, {
  spacing: 12, lateralOffset: 3.6, alternateSides: true, alignTangent: true, surface: terrain.mesh, surfaceIndex, sink: 0.02, role: 'prop',
});
align(plinth).against(wall, { side: 'front', margin: 0.15, role: 'prop' });
span(beam).between(pierA, pierB, { scaleToFit: true, role: 'support' });
embed(boulder).into(terrain.mesh, { x: -4, z: 3, footprint: 'corners', surfaceIndex, depth: 0.25, alignNormal: 0.5, role: 'prop' });
const scattered = scatter(template, { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, {
  count: 48, minSpacing: 1.8, surface: terrain.mesh, surfaceIndex, heightRange: [0.1, 4.0], maxSlopeDeg: 28, avoid: [heroRoot],
});
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 1.5, z: 0 }, fov: 38, minFloorY: 0.4, maxCeilingY: 4.0, colliders: [walls], accelerateColliders: true, clearance: 0.45,
});
```

### Performance & Hygiene Guardrails
- Keep default `/` canvas **100% chrome-free** (all diagnostics and `?lens=studio` stay strictly behind `?lens=*`).
- Keep render passes `<= 12`, draw calls `<= 250` (hard budget `600`; `< 100` indoors via `portal.ts`), and `gpuRenderMs <= 14 ms` at Retina DPR (`stageblock inspect` audits at `dpr=2` by default).
- **Zero Untextured / Low-Poly Props (Big or Small)**: Texture every visible surface with `generate-pbr` / `pack-pbr` + `distanceDetail`, falling back to `createMaterialRecipe` + `applySurfaceWeathering` ONLY when no image generator is available. Never ship raw non-indexed origami shards (`createSculptedRockGeometry` replaces them).
- Never stack multiple `HemisphereLight`s or disable `receiveShadow` on foreground foliage; never spam `allowFloat: true` to bypass grounding audits; use `appendShaderHook` for all custom material shader hooks.
- Keep `gtao: false` on outdoor scenes (use `groundContactAo` + `createContactShadowDecal` instead); only enable `gtao: true` for enclosed interiors.
- Verify `stageblock doctor --dir . --json` reports `OK` (or run `stageblock doctor --dir . --fix` / `stageblock sync`) before finishing.
