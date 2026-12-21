---
name: stageblock
description: Autonomously direct, scaffold, expose stdio MCP tools (`stageblock mcp`), fetch real-world OSM + DEM geospatial context (`fetch-geo` + `tiles.ts`), asset-source, generate Image-to-3D models, build procedural arches/moldings/sweeps/CSG/trees, sculpt splatmap/spline-carved terrain, render spline rivers/waterfalls, volumetric clouds, CSM shadows, interior IBL probes, GPU particles, DOF + 3D LUT post-processing, opt-in WebGPU + TSL (`webgpu.ts`), KTX2 compression & quality profiles, inspect across multiple angles, adversarially critique against concept/reference images, and refine elite studio-grade Three.js 3D worlds and exact real-world replicas using Stageblock v1.0 (19 Stage Kit modules + @stageblock/layout + CLI/MCP pipeline).
---

# Stageblock Operating Manual (`v1.0`)

Use Stageblock to turn a single user prompt (e.g., *"Use Stageblock to generate a 3D candy world"* or *"Build an exact replica of the Taj Mahal"*) into an **elite, portfolio-grade, 60 fps interactive 3D world** — never stopping at a pass-1 greybox or flat "technical demo" even if `audit().pass === true`.

> **Core rule:** `window.__stageblock.audit().pass === true` checks **mechanical hygiene** (grounding, overlaps, exposure bounds, framing, FPS). **It does NOT measure artistic excellence or real-world fidelity.** You are NOT finished until your visual critique of **every** rendered angle in `stageblock inspect` scores **≥ 9/10 across all 10 rubric dimensions**.

---

## 1. Zero-Friction Bootstrap & Track Selection

Start any empty folder in one command:
```bash
npx stageblock create ./my-world --template stylized --profile showcase
# Templates: minimal | stylized | architectural
# Profiles (asset budgets): web (4 MB) | showcase (20 MB) | cinema (60 MB)
cd my-world && npm install
```
*(In an existing Vite project, use `stageblock init --dir . --profile showcase --install-skill && stageblock add --all --dir .`, which also copies Basis Universal transcoder files to `public/basis/`.)*

Before writing scene geometry, pick **Track A** or **Track B** and lock a visual anchor:

### Track A — Imagined / Stylized Worlds (e.g., *"3D candy world"*, *"floating sky city"*, *"cyberpunk alley"*)
1. **Generate a Concept Art Keyframe first** (via image generation) matching the exact desired mood, silhouette hierarchy, hero focal landmark, palette, and lighting drama.
2. Save it to **`.stageblock/reference.png`**.
3. Pick calibrated stylized/cinematic foundations:
   - **Lighting & Sky:** `createCoupledRig(stage, { preset: 'stylized-daylight' })` or `createPhysicalSky(stage, { time: 0.71, clouds: { enabled: true, style: 'volumetric' } })` + `createCascadedShadows(stage, { sourceLight: sky.sunLight, cascades: 3, fade: true })`.
   - **Materials (`./stageblock/materials`):** Use `createMaterialRecipe(...)` (`'glazed-candy'`, `'gummy'`, `'hard-candy'`, `'frosting'`, `'cotton-candy'`, `'sugar-sparkle'`, `'metallic-foil'`, `'architectural-glass'`, `'frosted-glass'`, `'polished-marble-sss'`) instead of flat `MeshStandardMaterial` plastic.
   - **Anti-aliasing & color:** Enable `msaaSamples: 4`, optional `dof`, `lut` (`'kodak-warm'`, `'cinema-teal-orange'`, `'fuji-vivid'`, `'noir-matte'`, `'pastel-pixar'`), and tuned `optical` grading (`saturation`, `contrast`, `warmth`, subtle `grain` & `vignette`).

### Track B — Real-World Replicas (e.g., *"Taj Mahal"*, *"Eiffel Tower"*, *"Tokyo alley"*, *"classic car"*)
**NEVER model real-world landmarks or objects from fuzzy memory.**
1. **Research & collect real references** (photos across front, 3/4, close-up, and interior views if applicable). Save the primary establishing reference photo to **`.stageblock/reference.png`**.
2. Write **`.stageblock/blueprint.json`** before writing Three.js code:
   ```json
   {
     "subject": "Taj Mahal",
     "realWorldDimensionsMeters": { "plinthWidth": 95, "plinthHeight": 7, "mainHeight": 73, "minaretHeight": 40 },
     "symmetry": "4-way radial / bilateral main axis",
     "componentCounts": { "minarets": 4, "chhatris": 4, "frontArchBays": 2 },
     "materials": ["Makrana white marble", "pietra dura floral inlay", "red sandstone flanking mosques", "carved jali screens"],
     "doNotHallucinate": [
       "NO exterior staircase climbing the front marble plinth (real plinth uses recessed side/interior stairs and blind arches)",
       "NO flat ceiling inside the vaulted central iwan"
     ]
   }
   ```
3. Verify every `doNotHallucinate` invariant against **`compare.png`** (side-by-side `HERO RENDER` vs `REFERENCE`) on every inspection pass.

---

## 2. Mandatory Autonomous Refinement Loop (Hard ≥ 9/10 Gate)

Execute these **5 progressive stages**, running `stageblock inspect` after every stage and opening **all** captured PNGs with your image reader:

```bash
# Serve production build (preferred) or dev server, then inspect 6 angles + optional reference compare
npm run build && npx vite preview --port 4173 --strictPort &
npx stageblock inspect --url http://localhost:4173/ --out .stageblock/inspect --ref .stageblock/reference.png --json
```

| Stage | Focus | Exit Check |
|---|---|---|
| **1. Greybox & Proportions** | True meter-scale massing, splatmap/carved terrain (`terrain.ts`), hero silhouette hierarchy, camera framing (`fov: 38..40`), `blueprint.json` invariants verified in `sheet.png` ortho views. | Zero floating/overlaps, proportions match reference. |
| **2. Hero Silhouettes & Assets** | Never ship raw `BoxGeometry` on hero structures — use `createBeveledBoxGeometry`, `createStructuralBeamGeometry` (`i-beam`/`h-beam`/`c-channel`/`w-beam`), `geo.ts` arches/moldings/sweeps/CSG, Image-to-3D (`generate-model`), or fetched GLBs. Ground columns/props with `groundContactAo` or `createContactShadowDecal`. | Silhouettes and chamfered rims read unmistakably in `clay` panel of `sheet.png`. |
| **3. Materials, Lighting & Atmosphere** | **One Lighting Truth**: NEVER stack a second `HemisphereLight` on top of `createPhysicalSky`/`createCoupledRig` (washes out shadow contrast). Wire `sky.skyTexture` directly into `createWater({ skyTexture: sky.skyTexture })` for live cloud & sunset reflections + GGX sun glitter. Use architectural recipes (`weathered-concrete`, `painted-steel`, `galvanized-metal`, `aged-timber`, `wet-asphalt`, `rusted-iron`) or `loadPbrMaterial` + `applySurfaceWeathering({ groundContactAo, edgeWear })`. | Strong warm-key vs cool-shadow contrast (`p95 - p5 >= 0.35`), sparkling coupled water, crisp clouds. |
| **4. Micro-Storytelling & Organic Life** | Use `createProceduralGrassField()` (single-draw-call 3D curved backlit grass/weeds with root AO & shadows) for foreground/midground grass and coastal weeds — NEVER paste unshadowed flat billboard stickers in the foreground. Keep `castShadow: false` on small ground foliage cards (`receiveShadow: true`). Add subtle GPU particles (`fx.ts`). | `eye-level.png` and `closeup.png` feel genuinely photographic and grounded, never pasted-on. |
| **5. Adversarial Reference Diff & Retina Perf Polish** | Run `stageblock inspect --dpr 2 --ref .stageblock/reference.png` and brutally diff `compare.png` on **5 axes**: (1) Camera focal length & composition match (`framingMode: 'architectural'` when base crops naturally), (2) Key-to-shadow contrast & color-temp split, (3) Hero material value/hue (e.g. pale slate steel vs brown rust), (4) Sky crispness & water glitter, (5) Foreground 3D organic grounding. Verify `passes <= 12`, `avgFps >= 55` at Retina DPR, and `warnings: []`. | `status === "OK"`, 0 warnings/errors, Retina 60 FPS, all 10 rubric scores ≥ 9/10. |

### The 10-Dimension Elite Critique Rubric (Score Honestly — Be Brutal)
1. **Silhouette & Massing Hierarchy** — Distinct primary, secondary, and tertiary forms; readable even in flat clay.
2. **Scale, Proportions & Structural Accuracy** — Real-world meter scale; believable thickness, arches, joints, steps, railings.
3. **Reference / Real-World Fidelity** — Matches `.stageblock/reference.png` and `.stageblock/blueprint.json` with **zero hallucinated features**.
4. **Material Tactility & Specular/SSS Realism** — Distinct roughness contrast, crisp normal relief, SSS/clearcoat/sheen/sparkle where physically appropriate; zero plastic flat sheen.
5. **Close-Up Macro Craft (`closeup.png`)** — Zero blurry stretched UVs, exposed primitive seams, jagged low-poly curves, or paper-thin intersections.
6. **Lighting Contrast, Key/Fill/Rim & Exposure** — Rich dynamic range, clean darks + crisp highlights, zero washed-out haze or muddy flat fill.
7. **Sky, Depth Layering & Aerial Atmosphere** — Strong foreground/midground/background separation; matched horizon fog, volumetric clouds & sky gradient.
8. **Organic Foliage / Sculpted Hero Detail** — Natural irregular silhouettes, backlit translucency, variation in scale/hue/tilt.
9. **Hero Framing & Composition** — Balanced rule-of-thirds/axial framing, clear focal hook, zero cropped hero edges.
10. **Grounding, Performance & Runtime Hygiene** — `audit.pass === true`, `floating: []`, `overlaps: []`, `warnings: []`, `consoleErrors: []`, `pageErrors: []`, smooth 60 FPS, chrome-free `/` canvas.

> **Anti-Early-Stop Rule:** If you have a subagent capability, invoke a fresh **Adversarial Art Director Critic** to inspect `.stageblock/inspect/*.png` independently and issue concrete defect tickets before deciding you are done.

---

## 3. Quality Profiles, KTX2 Compression & 3-Tier Asset Pipeline

### Quality Profiles (`QUALITY_PROFILE_BUDGETS_MB`)
| Profile | Total Asset Budget | Default PBR Size | Default Card Size | Default GLB Max Tris / Tex | Default KTX2 Codec |
|---|---|---|---|---|---|
| `web` | **4 MB** | 1024 px | 512 px | 12,000 tris / 1024 px | `etc1s` (`basislz`) |
| `showcase` | **20 MB** | 2048 px | 1024 px | 35,000 tris / 2048 px | `uastc` (`zstd`) |
| `cinema` | **60 MB** | 2048 px (4096 WebP) | 1024 px | 100,000 tris / 2048 px KTX2 | `uastc` (`zstd`) |

### Mandatory Texturing Rule — Image Generator First (Nano Banana 3) for EVERY Surface
**Every visible surface created in Stageblock — hero architecture, terrain, roads, boulders, benches, railings, curbs, furniture, AND small props, no matter how big or small — MUST be textured using an image generator (preferably Nano Banana 3 / `gemini-nano-banana-3`):**
1. **Primary Path (Always Try First):**
   - If you have an agent image-generator tool (e.g. `image-generator` / Nano Banana 3), generate a flat-lit, orthographic, weathered albedo texture for **each material** and compile it via:
     ```bash
     stageblock pack-pbr --albedo ./raw/surface.png --auto-height --delight --seam-mode toroidal --profile showcase --name my_surface --out public/assets --json
     ```
   - Or call the built-in Nano Banana 3 CLI/MCP command directly (uses `GEMINI_API_KEY` + `gemini-nano-banana-3` by default, with automatic fallback to `gemini-nano-banana-2.1` / `gemini-3.1-flash-image` / `gemini-2.5-flash-image`):
     ```bash
     stageblock generate-pbr "weathered coastal cedar planks with hairline grain splits and salt scuffs" --name bench_wood --profile showcase --out public/assets --json
     ```
   - Pair every generated PBR texture with **`distanceDetail` (`textureGrad`)** in `applySurfaceWeathering()` so close-ups reveal crisp micro-grain while far surfaces stay lightweight and alias-free.
2. **Strict Fallback (ONLY When No Image Model Is Available):**
   - If `generate-pbr` returns `status: "UNAVAILABLE"` (`fallback: "shader"`) or no image generator tool is available (or rate-limited), fall back cleanly to Stageblock's **procedural architectural shaders** (`createMaterialRecipe(...)` + `applySurfaceWeathering({ macroVariation, edgeWear, rainStreaks, sunBleach, groundContactAo })`) — NEVER leave flat untextured solid colors on any visible mesh (`lens.ts` flags untextured props down to `0.45 m`!).

1. **Tier 1 — Asset Sources (`generate-pbr`, `fetch --source`, `search`):**
   - **Textures (Strict Order):** (1) **Nano Banana latest** (`image-generator` + `pack-pbr --auto-height --delight --seam-mode toroidal`, or `stageblock generate-pbr`), (2) Stageblock procedural architectural PBR shaders (`createMaterialRecipe` + `applySurfaceWeathering`) when no image model is available, (3) optional CC0 2K scans via `polyhaven` / `ambientcg` when specifically matching a real-world photogrammetry scan.
   - **Trees & Bushes (Default First-Choice):** **`eztree`** (`eztree.dev` / `@dgreenheck/ez-tree`, MIT, keyless, offline-ready, 15 presets: Oak/Ash/Aspen/Pine Small/Medium/Large + Bush 1–3, supports `--seed <n>` & `--height <m>`).
   - **HDRIs & 3D Models:** `polyhaven` (`hdri`, `model`), `sketchfab` (`model`, requires `SKETCHFAB_API_TOKEN`), `smithsonian` (`model`, uses `SMITHSONIAN_API_KEY` or `DEMO_KEY`).
   ```bash
   # Nano Banana PBR texture generation (strict default for all surfaces, big or small):
   stageblock generate-pbr "cracked weathered Japanese concrete platform deck with moss seams" --name concrete_deck --profile showcase --out public/assets --json
   # Realistic 3D trees & bushes (eztree.dev -> normalized PBR GLB + manifest):
   stageblock search "oak" --source eztree --type model --json
   stageblock fetch "Oak Medium" --source eztree --type model --height 8.5 --seed 101 --name coastal_oak --out public/assets --json
   # HDRIs & 3D props:
   stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   stageblock fetch "boulder" --type model --max-tris 4000 --height 1.8 --profile showcase --ktx2 --out public/assets --json
   ```
   - **Trees Rule:** Whenever a scene needs realistic trees or bushes, **always fetch them from `--source eztree` first** (use 2–3 `--seed` variants and instance them with `createInstancedTreeFromModel()`), which automatically upgrades the EZ-Tree canopy with mip-sharpened alpha coverage, chlorophyll backlit SSS, waxy leaf cuticle sheen, wind flutter, and dappled cutout shadows!
2. **Tier 2 — Image-to-3D (`generate-model`), Delit PBR, KTX2 Texture Compression (`compress-ktx2`, `pack-pbr`, `pack-card`, `ingest`):**
   - Default output format remains `'webp'` unless `--format ktx2` or `--ktx2` is passed.
   - `compress-ktx2` converts standalone PNG/JPEG/WebP textures or `.glb` embedded textures (`KHR_texture_basisu`) offline via Basis Universal (`ktx2-encoder`, capped at 2048 px / 12 Mpix):
   ```bash
   stageblock compress-ktx2 ./raw/stone_albedo.png --profile showcase --codec uastc --out public/assets --json
   stageblock compress-ktx2 ./raw/stone_normal.png --normal --linear --profile showcase --out public/assets --json
   stageblock compress-ktx2 ./raw/prop.glb --profile web --out public/assets --json
   stageblock pack-pbr --albedo ./raw/sandstone.png --delight --estimate-normals --profile showcase --format ktx2 --name sandstone --out public/assets --json
   stageblock pack-card ./raw/fern.jpg --chroma-key #ff00ff --profile web --ktx2 --name fern_card --out public/assets --json
   stageblock ingest ./raw/hero.glb --name hero --height 3.2 --profile showcase --ktx2 --out public/assets --json
   ```
3. **Tier 3 (Opt-In) — Compressed Gaussian Splats (`ingest-splat` + `splats.ts`):**
   ```bash
   stageblock ingest-splat ./raw/statue.ply --name statue --height 2.4 --max-splats 120000 --max-kb 1200 --out public/assets --json
   ```

---

## 4. Complete v1.0 CLI, MCP Server & Stage Kit (`19` Blocks) Cheat Sheet

### CLI (`stageblock`)
- `stageblock mcp` — Start standard stdio JSON-RPC 2.0 MCP server exposing **9 tools** with structured JSON + inline PNG screenshot blocks:
  - `create_project`, `search_assets`, `generate_3d_model`, `generate_pbr`, `compile_pbr`, `inspect_views`, `audit_scene`, `compare_reference`, `record_video`.
- `stageblock generate-pbr <prompt> [--out <dir>] [--name <id>] [--model gemini-nano-banana-3] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--seam-mode toroidal|masonry|none] [--json]` — Generates a seamless weathered PBR set via Nano Banana 3 + `pack-pbr` (`status: "UNAVAILABLE", fallback: "shader"` when no image model is configured).
- `stageblock fetch-geo --lat <deg> --lon <deg> [--radius 250] [--out public/assets/geo] [--name <id>] [--provider auto|osm|google-3dtiles|cesium-ion] [--dem-provider terrarium|open-elevation|flat] [--zoom 14] [--grid-size 65] [--json]` — Fetches real-world OSM buildings/roads/water + DEM elevation grid (`.geo.json` + `.manifest.json`), falling back cleanly to keyless OSM + Terrarium DEM when `GOOGLE_3D_TILES_API_KEY` / `CESIUM_ION_TOKEN` are absent.
- `stageblock create <dir> [--template minimal|stylized|architectural] [--profile web|showcase|cinema] [--no-skill] [--force] [--json]`
- `stageblock init [--dir <path>] [--profile web|showcase|cinema] [--install-skill] [--json]`
- `stageblock add <stage|rig|sky|csm|probes|terrain|tiles|fx|portal|weathering|water|foliage|assets|materials|splats|lens|geo|webgpu|index...> [--all] [--dir <path>] [--json]`
- `stageblock search <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree] [--type hdri|texture|model] [--limit <n>] [--timeout-ms <n>] [--json]`
- `stageblock fetch <query> [--source polyhaven|ambientcg|sketchfab|smithsonian|eztree] [--type hdri|texture|model] [--name <id>] [--seed <n>] [--res 1k|2k] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--out <dir>] [--max-tris <n>] [--height <m>] [--mood <preset>] [--max-download-mb <n>] [--search-only] [--limit <n>] [--json]`
- `stageblock generate-model <image> --provider meshy|tripo|hunyuan3d [--out <dir>] [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--prompt <text>] [--keep-raw] [--json]`
- `stageblock ingest <input.glb|.gltf> [--out <dir>] [--name <id>] [--height <m>] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--node <name>] [--largest-mesh] [--unlock-border] [--json]`
- `stageblock pack-pbr --albedo <file> (--height <file> | --auto-height | --estimate-normals | --decal) [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--delight] [--estimate-normals] [--decal] [--alpha <file>] [--alpha-test <n>] [--chroma-key <hex>] [--inference-url <url>] [--inference-mode auto|remote|local] [--seam-mode toroidal|masonry|none] [--max-kb <n>] [--mood <preset>] [--json]`
- `stageblock pack-card <input> [--out <dir>] [--name <id>] [--size <px>] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--max-kb <n>] [--chroma-key <hex>] [--json]`
- `stageblock compress-ktx2 <input> [--out <dir>] [--name <id>] [--profile web|showcase|cinema] [--codec etc1s|uastc] [--size <px>] [--max-kb <n>] [--normal] [--linear] [--flip-y] [--no-mipmaps] [--json]`
- `stageblock ingest-splat ...` (see Section 3)
- `stageblock doctor [--dir <path>] [--profile web|showcase|cinema] [--assets <dir>] [--max-assets-mb <n>] [--json]` — also validates `.ktx2` binaries & `public/basis/basis_transcoder.{js,wasm}`
- `stageblock inspect --url <url> [--out .stageblock/inspect] [--size 1280x720] [--views hero,orbit-left,orbit-right,eye-level,closeup,sheet] [--ref <image>] [--wait-ms 1500] [--json]`
- `stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080] [--loop-overlap 0.6] [--audio <wav>] [--out output.mp4] [--json]`

### Key Stage Kit APIs (`./stageblock/*` — v2.0 Lean & Cinematic Pipeline)
```ts
// stage.ts — Single fused CinemaGradePass (Sanitize + AgX + 3D LUT + Optical) + 0.5x Bloom + maxDpr 1.5 + adaptive governor
const stage = createStage({
  container, fov: 40, exposure: 1.05, quality: 'balanced', // maxDpr: 1.5, msaaSamples: 4, gtao: false outdoors
  bloom: true, bloomScale: 0.5, bloomThreshold: 1.15, bloomStrength: 0.22,
  lut: { preset: 'kodak-warm', intensity: 0.25 },
  optical: { grain: 0.01, vignette: 0.14, chroma: 0.0005, saturation: 1.04, contrast: 1.04 },
  ktx2TranscoderPath: './basis/',
  shadows: true,
});

// sky.ts — Pre-baked 1024x512 HDR equirectangular sky (~8Hz clouds, >20x faster) + crisp 0.53° solar disc + cirrus
const sky = createPhysicalSky(stage, {
  time: 0.72, mistStartDist: 60, mistEndDist: 280,
  clouds: { enabled: true, style: 'volumetric', coverage: 0.48, density: 1.35, windSpeed: 0.015, silverLining: 0.9 },
});
// Animate clouds in onTick: sky.update(dt, elapsed);

// csm.ts — 2 cascades for medium scenes (maxFar <= 100), 3 for vast landscapes (auto-dedupes per frame)
const csm = createCascadedShadows(stage, {
  sourceLight: sky.sunLight, maxFar: 95, mode: 'practical', shadowMapSize: 2048, fade: true,
});

// water.ts — Wire sky.skyTexture for live HDR cloud/sunset reflections + dual-lobe GGX sun glitter!
const sea = createWater({
  mode: 'open-sea', waterLevel: -8.5, size: [960, 960],
  skyTexture: sky.skyTexture, sunDirection: sky.sunDirection, sunColor: sky.sunLight.color,
  glitterStrength: 1.15, roughness: 0.12,
  fogUniforms: sky.mistUniforms, fogParsFragment: sky.mistParsFragment, fogFragment: sky.mistFragment,
});

// foliage.ts — True 3D curved backlit grass/weeds (with sunlight specular sheen) + airy sunlit branching trees with dappled cutout shadows!
const weeds = createProceduralGrassField({
  instances: clumpMatrices, bladesPerClump: 7, bladeHeight: 0.52,
  baseColor: '#26301a', tipColor: '#b5a358', sunDirection: sky.sunDirection, sunColor: sky.sunLight.color,
  translucency: 0.85, sunSpecular: 0.48, windStrength: 0.055,
});
const trees = createSunlitCanopyTree({
  leafTexture, instances: treeMatrices, height: 6.2, leafClusters: 76,
  sunDirection: sky.sunDirection, sunColor: sky.sunLight.color, translucency: 0.85,
});
const shafts = createSunShafts(sky, { anchors: [[-6, 6, 4], [-14, 7, 5]], opacity: 0.10 });

// geo.ts & materials.ts — Real-world worn/imperfect geometry (never CAD-perfect sharp public props!) + distance-scaled PBR micro-detail!
const rawSlat = createBeveledBoxGeometry(1.98, 0.032, 0.072, 0.005, 1);
const wornSlat = applyRealWorldWear(rawSlat, { edgeChip: 0.004, plankWarp: 0.005, surfaceUndulation: 0.002 });
const beamGeo = createStructuralBeamGeometry({ profile: 'i-beam', length: 8.4, height: 0.16, width: 0.10 });
const contactAo = createContactShadowDecal({ width: 1.4, depth: 0.9, shape: 'rounded-rect', opacity: 0.45 });
// Prefer photorealistic AI-generated (Nano Banana) flat-lit orthographic albedo textures compiled via `stageblock pack-pbr --auto-height --seam-mode toroidal`,
// enhanced with distance-scaled micro-detail (crisp pores/splinters up close, zero extra texture fetches at far distance):
const steelMat = createMaterialRecipe('painted-steel', { color: '#cbd0d3' });
applySurfaceWeathering(steelMat, {
  groundContactAo: { groundY: 1.05, height: 0.45 },
  edgeWear: { strength: 0.22 },
  rainStreaks: { strength: 0.20 },
  sunBleach: { strength: 0.14 },
  distanceDetail: { nearDist: 4.5, farDist: 22, scale: 4.2, albedoStrength: 0.16, normalStrength: 0.45 },
});

// lens.ts — Use framingMode: 'architectural' when foreground platforms/streets intentionally crop frame edges
attachDirectorLens(stage, { heroRoot, framingMode: 'architectural', referenceImageUrl: './.stageblock/reference.png' });
```

### Spatial Layout (`@stageblock/layout`)
```ts
place(pier).on(floor, { x: 4, z: -2, anchor: 'origin', sink: 0.01, role: 'support' });
place(terrace).on(terrain, { x: 0, z: 0, role: 'support', boundsShape: 'cylinder' });
align(bench).against(wall, { side: 'front', margin: 0.15, role: 'prop' });
span(beam).between(pierA, pierB, { scaleToFit: true, role: 'support' });
embed(prop).into(terrain, { x: -4, z: 3, depth: 0.25, alignNormal: 0.5, role: 'prop' });
const scattered = scatter(template, { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, {
  count: 30, minSpacing: 1.8, surface: terrain, heightRange: [0.1, 4.0], maxSlopeDeg: 28, avoid: [heroRoot],
});
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 1.5, z: 0 }, fov: 38, minFloorY: 0.4, maxCeilingY: 4.0, colliders: [walls], clearance: 0.45,
});
```

### Performance & Hygiene Guardrails
- Keep default `/` canvas **100% chrome-free** (all diagnostics stay under `?lens=*`).
- Keep render passes `<= 12`, draw calls `<= 250` (hard budget `600`; `< 100` indoors via `portal.ts`), and `gpuRenderMs <= 14 ms` at Retina DPR (`stageblock inspect` audits at `dpr=2` by default).
- **Zero Untextured / Low-Poly Props (Big or Small)**: Every visible surface in Stageblock — hero structures, roads, boulders, embankments, benches, posts, furniture, and small props — MUST be textured with Nano Banana latest (`generate-pbr` / `image-generator` + `pack-pbr --auto-height --delight --seam-mode toroidal`) + `distanceDetail` (`textureGrad`), falling back to procedural architectural shaders (`createMaterialRecipe` + `applySurfaceWeathering`) ONLY when no image generator is available. Never use flat untextured colors or non-indexed `DodecahedronGeometry`/`IcosahedronGeometry` origami shards (`createSculptedRockGeometry` replaces them).
- Never stack multiple `HemisphereLight`s or disable `receiveShadow` on foreground foliage; never spam `allowFloat: true` to bypass grounding audits.
- Keep `gtao: false` on outdoor scenes (use `groundContactAo` + `createContactShadowDecal` instead); only enable `gtao: true` for enclosed interiors.
- Verify `stageblock doctor --dir . --json` reports `OK` before finishing.
