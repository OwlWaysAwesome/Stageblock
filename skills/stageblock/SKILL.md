---
name: stageblock
description: Autonomously direct, scaffold, hot-patch live via warm CDP, and ship studio-grade 60 FPS Three.js 3D worlds and exact real-world replicas using Stageblock v3.2 — 34 zero-dependency Stage Kit modules (including shadow-masked backlit foliage, sunlit-ground specular clamp, dual-color haze & valley mist, Blue Hour sky keyframe, setTimeScale, shaderHook, architecture, decals, controller, interact, studio, autofix, weather, physics, agents, scene.ts, audio.ts, sequencer.ts, world.ts, viewer.ts, and TSL thin-foliage/sunlit-ground helpers), @stageblock/layout v3, 25 art-direction presets + REALISM/DENSITY/LIFE dials, license-filtered real-photo reference collection strictly inside .stageblock/refs/, anti-slop visual diagnostics + contact sheets + 0.25x slow-mo strip, 24 stdio MCP tools + 5 MCP Resources, interactive ?lens=studio + diagnostic G-buffer modes, SAT OBB overlap checks, perceptual SSIM/Sobel/CIELAB diff heatmaps, executable .stageblock/blueprint.json validation, multi-provider PBR + global disk cache, OSM pitched roofs & procedural facades, Voronoi water caustics, 3D SH irradiance grids, and async SH Gaussian Splats.
---

# Stageblock Operating Manual (`v3.2`)

Use Stageblock to turn a single user prompt (e.g., *"Use Stageblock to generate a 3D candy world"* or *"Build an exact replica of the Taj Mahal"*) into an **elite, portfolio-grade, 60 FPS interactive 3D world** — never stopping at a pass-1 greybox or flat "technical demo" even if `audit().pass === true`.

> **Core rule:** `window.__stageblock.audit().pass === true` checks **mechanical hygiene** (grounding, SAT OBB overlaps, exposure bounds, framing, FPS). **It does NOT measure artistic excellence or real-world fidelity.** You are NOT finished until your visual critique of **every** rendered angle in `stageblock inspect` scores **≥ 9/10 across all 10 rubric dimensions**, zero hard anti-slop flags remain, and perceptual reference metrics pass cleanly.

---

## 0. Pre-Build Art Direction: `DECLARE`, Dials & Real-Photo References (`.stageblock/refs/`)

Before writing scene geometry, lock your **intent, dials, art direction, and references**:

1. **Plan with `DECLARE` + `REALISM / DENSITY / LIFE` Dials + 25 Art Directions:**
   Run `stageblock plan --world "<prompt>"` (or MCP `plan_world`, or read MCP Resource `stageblock://art-directions`). Tune the 3 explicit dials (`1..10`, defaults `realism: 6, density: 7, life: 6`):
   - **`realism`** (`<= 3` switches to stylized flat toning and disables POM/puddles; `>= 7` leans into physical PBR & weathering).
   - **`density`** (guides scatter richness, micro-prop layering, and hero/background silhouette count).
   - **`life`** (`>= 7` enables `audio` & `fx` ambient life unless a clean studio/gallery scene is declared).
   - **`--direction <id>`**: Choose or override from the **25 presets** (21 outdoor/urban + 4 non-outdoor: `gallery-museum-daylight`, `clean-product-studio`, `underwater-coral-reef`, `orbital-scifi-bay`).
   - **`--camera ground-level|eye-level|low-drone`**: Optional camera composition framing preset.
   ```bash
   npx stageblock plan --world "misty pine valley at sunrise" \
     --direction misty-pine-valley-sunrise --realism 7 --density 8 --life 7 --dir . --json
   ```
   This writes `.stageblock/blueprint.json` with a `declare` block, matched `artDirection`, `referencePlan`, and preset `killsIt` failure modes merged directly into `doNotHallucinate`.

2. **Collect License-Filtered Real-Photo References (Strictly Inside `.stageblock/`):**
   ```bash
   npx stageblock fetch-refs --from-blueprint .stageblock/blueprint.json --out .stageblock/refs --json
   ```
   - Fetches only **CC0 / Public Domain / CC BY / CC BY-SA** images from Wikimedia Commons (rejects NC/ND/unknown licenses, pins HTTPS hosts to `upload|thumb.wikimedia.org`, verifies JPEG/PNG/WebP magic bytes, writes `CREDITS.md` + `OBSERVATIONS.md`).
   - **Hard confinement:** Reference images MUST stay inside `.stageblock/` (default `.stageblock/refs/`, git-ignored via `**/.stageblock/refs/`). Never copy or save reference photos into `public/`, `dist/`, or `src/`.
   - Fill out **`.stageblock/refs/OBSERVATIONS.md`** with concrete silhouette, palette, material, and lighting takeaways before modeling. Delete unwanted shots by listing them in `REJECTED.txt`.

---

## 1. Zero-Friction Bootstrap, World Intent & Anti-Vibe-Collapse Rule

**CRITICAL — Do NOT inject predefined starter meshes into custom worlds:**
Pre-built template scenes (`stylized` candy plinths, `architectural` marble monoliths, `minimal` studio cube, or the `starter/` valley sanctuary) lock in a specific aesthetic and cause custom worlds to visually collapse when their vibe doesn't match.
- **When the user asks for a specific kind of world** (genre, mood, biome, era, architecture, sci-fi, underwater, desert, interior, stylized theme, or real-world replica): **ALWAYS** pass `--world "<kind>"` (or `--blank` / `--no-starter-meshes`, or MCP `create_project({ dir, world: "<kind>" })`). This creates a **clean, zero-predefined-mesh canvas** (`gtao: false`, `bloom: false`, `optical: false`) so you build strictly what the requested world calls for.
- **Only allow predefined starter meshes** (`--template minimal|stylized|architectural` without `--world` or `--blank`) when the user did **NOT** ask for a specific kind of world (e.g., generic sandbox/demo).
- **Never force pre-built resources onto a mismatched aesthetic:** Do not drop `eztree` oaks, grassy hills, `glazed-candy`, `polished-marble-sss`, or `kodak-warm` into a world whose style or biome disagrees with them — generate, fetch, or sculpt geometry, materials, and lighting that authentically belong to the requested world.

Start any empty folder in one command:
```bash
# Custom / specific world kind (RECOMMENDED — zero predefined starter meshes):
npx stageblock create ./my-world --world "cyberpunk rain alley" --profile showcase
# Or explicitly blank with no predefined meshes:
npx stageblock create ./my-world --blank --profile showcase

# Generic demo only (when NO specific world kind was requested — adds predefined starter meshes):
npx stageblock create ./my-demo --template minimal --profile showcase
# Templates: blank | minimal | stylized | architectural
# Profiles (asset budgets): web (4 MB) | showcase (20 MB) | cinema (60 MB)
cd my-world && npm install
```
*(In an existing Vite project, use `stageblock init --dir . --profile showcase --install-skill && stageblock add --all --dir .`, which also copies Basis Universal transcoder files to `public/basis/`. To keep installed blocks aligned with newer CLI releases without losing local edits, run `stageblock sync` or `stageblock doctor --fix`.)*

### Declarative Scene IR (`scene.stageblock.json`) & `<stageblock-viewer>`
For rapid iteration, JSON-driven worlds, or 3-line embedding across React/Next.js/Vue/Svelte/Astro/HTML:
- Define a `version: 1` `StageblockSceneSpec` in `scene.stageblock.json` (`stage`, `sky` or `rig`, `terrain`, `water`, named `materials`, declarative `entities` with `placement`, `camera`, `lens`) and build it via `buildSceneFromSpec(spec)` (`./stageblock/scene`).
- Mutate lighting, exposure, LUT, sky time, camera, materials, motion blur, and transforms live in `<100 ms` via `applyScenePatch(handle, patch)` or `window.__stageblock.patch(delta)`, and round-trip with `serializeSceneSpec(handle)`.
- Embed anywhere with `<stageblock-viewer spec="./scene.stageblock.json" quality="balanced" renderer="auto"></stageblock-viewer>` (`defineStageblockViewer()` from `./stageblock/viewer`), or compile to a static deployable bundle / single `.glb` via `stageblock export . --format bundle|glb`.

Before writing scene geometry, pick **Track A** or **Track B** and lock a visual anchor:

### Track A — Imagined / Stylized Worlds (e.g., *"3D candy world"*, *"floating sky city"*, *"cyberpunk alley"*, *"Mars research base"*)
1. **Generate a Concept Art Keyframe first** (via image generation) matching the exact desired mood, silhouette hierarchy, hero focal landmark, palette, and lighting drama.
2. Save it to **`.stageblock/reference.png`**.
3. Choose **only** the lighting, material, and grading foundations that fit that specific world:
   - **Lighting & Sky:** Pick the rig/sky/HDRI that matches the setting (`createPhysicalSky` for open outdoor worlds, `createCoupledRig({ hdriUrl, ... })` for custom HDRI/mood lighting, or custom local lights + `createIrradianceGrid` for windowless interiors/space/underwater). Do not assume daylight or golden hour unless the world calls for it.
   - **Materials (`./stageblock/materials`, `generate-pbr`, `weathering.ts`):** Generate/pack PBR textures tailored to the world's actual surfaces, or pick a matching `createMaterialRecipe(...)` ONLY when its physical class matches (e.g., `'glazed-candy'`/`'gummy'` for candy, `'weathered-concrete'`/`'wet-asphalt'`/`'rusted-iron'` for urban/industrial, `'polished-marble-sss'` for marble).
   - **Anti-aliasing & color:** Start with `msaaSamples: 4` and add `bloom`, `dof`, `lut`, `optical`, or `motionBlur` ONLY when justified by the scene's mood and camera motion.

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

## 2. Step-by-Step Need-Driven Visual Pipeline (Add ONLY What Is Needed)

Build worlds in strict layered order from clean fundamentals up. **Every visual effect below is OPT-IN: evaluate whether the requested world actually needs it before adding it. Nothing should be added unnecessarily.**

| Step | Technique | Add ONLY When Needed | Skip (Do NOT Add) When... | Stageblock API |
|---|---|---|---|---|
| **1** | **Procedural Noise & Procedural PBR Maps** | Organic landscapes, heightfields, weathered stone/wood/concrete, breaking UV tiling, or offline/custom-vibe tileable PBR sets (`fbm`, `ridged`, `voronoi`, `bricks`, `tiles`, `wood`, `brushed`, `fabric`). | Sterile/clean manufactured panels, smooth glass/mirrors, or crisp flat-graphic minimalism where noise looks dirty. | `createProceduralPbrMaps({ pattern, colorA, colorB, roughnessRange })` (`materials.ts`), `createTerrain(...)`, `applySurfaceWeathering(mat, { macroVariation, triplanar, edgeWear, rainStreaks })` |
| **2** | **Normal Maps** | Surfaces with visible micro/macro tactile relief (masonry, stone, wood grain, bark, fabric, brushed metal, soil). | Smooth glass, mirrors, untextured emissives, or intentionally flat cel-shaded / low-detail graphic styles. | `stageblock generate-pbr` / `pack-pbr --auto-height --estimate-normals`, `createProceduralPbrMaps().normalMap`, `loadPbrMaterial({ normalScale })`, `weathering` `distanceDetail` + `specularAA` |
| **3** | **Parallax Occlusion Mapping (POM)** | Close-up deep relief surfaces (cobblestones, brick masonry, carved stone, cracked mud, sci-fi deck grating) where normal maps alone read flat at grazing angles. | Smooth surfaces, distant background meshes (auto-fades beyond `fadeDistance`), or stylized flat-shaded worlds. | `applySurfaceWeathering(mat, { parallax: { heightMap, scale: 0.035, steps: 8, fadeDistance: 24 } })` (or `scene.ts` `proceduralPbr.parallaxScale`) |
| **4** | **Roughness Maps** | Surfaces with spatially varying specular response (damp stone, worn painted metal, scuffed timber, dusty glass). | Homogeneous materials where a single scalar `roughness` accurately represents the entire surface. | `pack-pbr` ARM / `roughnessMap` via `loadPbrMaterial(...)`, `createProceduralPbrMaps().roughnessMap`, `applySurfaceWeathering(mat, { rainStreaks, edgeWear })` |
| **5** | **Surface Wetness & Rain Puddles** | Rainy urban streets, damp stone courtyards, wet docks, muddy trails, or post-storm exteriors needing dark porous rims and mirror-smooth flat puddles. | Dry deserts, arid ruins, clean dry interiors, space stations, or sunny dry stylized scenes. | `applySurfaceWeathering(mat, { puddles: { coverage: 0.42, scale: 0.28, roughness: 0.05, darkening: 0.58 } })` |
| **6** | **Ambient Occlusion** | Grounding contact seams outdoors (`groundContactAo` / `createContactShadowDecal`), baked/procedural `aoMap` cavities, or screen-space `gtao: true` **strictly inside enclosed interiors**. | **NEVER** enable `gtao: true` on open outdoor landscapes, space, or minimal floating scenes (hurts FPS and darkens horizons). | `applySurfaceWeathering(mat, { groundContactAo, cavityAo })`, `ensureAoMapChannel`, `createContactShadowDecal`, or `createStage({ gtao: true })` (interiors only) |
| **7** | **HDRI Sky / Environment Lighting** | Outdoor worlds, sky-visible courtyards, or scenes requiring photographic IBL reflections matching a specific sky/studio mood. | Fully enclosed windowless interiors, caves, deep ocean, or outer space (use local lights, `createIrradianceGrid`, or a matching backdrop instead of an outdoor sky dome). | `stageblock fetch "<mood>" --type hdri` + `createCoupledRig(stage, { hdriUrl, hdriBackground })`, or `createPhysicalSky(stage, ...)` |
| **8** | **Soft Shadows** | Directional/key-lit scenes needing grounded depth: tight `fitShadowFrustum` for focused scenes, or `createCascadedShadows` for expansive outdoor worlds (`> 40 m`). | Small tabletop/interior scenes do NOT need CSM; disable `castShadow` on tiny micro-props, sky domes, and transparent volumes. | `createStage({ shadows: true })` (`PCFSoftShadowMap`), `fitShadowFrustum(...)`, `createCascadedShadows(stage, { sourceLight, cascades: 3, shadowRadius, fade: true })` |
| **9** | **Planar Reflections** | Prominent flat mirror-like surfaces: polished marble/terrazzo floors, wall mirrors, rain-slicked plazas, ice (`createPlanarReflector`), or calm reflecting pools (`createWater({ mode: 'reflective-pool' })`). | Rough terrain, choppy open ocean (`mode: 'open-sea'` reflects sky/HDRI cleanly without a mirror pass), or scenes with no flat reflector (avoids a full extra render pass). | `createPlanarReflector({ size, orientation, reflectivity, roughness })` (`probes.ts`), `createWater({ mode: 'reflective-pool', reflectionScale })`, or `createReflectionProbe` for non-planar reflections |
| **10** | **Subsurface Scattering (SSS)** | Thin, organic, waxy, or translucent materials (leaves, petals, marble, jade, wax, ice, snow, skin, candy/gummy, wave crests). | Opaque metals, dry concrete, brick, asphalt, dark stone, or matte painted wood. | `applySubsurfaceWrap(mat, ...)`, `createMaterialRecipe('polished-marble-sss' \| 'gummy' \| 'glazed-candy')`, `foliage.ts` backlit translucency |
| **11** | **Particles** | Physically motivated ambient life or weather (waterfall spray, forge embers, sunbeam dust motes, falling snow/rain, drifting leaves, fireflies). | Clean, calm, sterile, studio, or architectural scenes where floating particles feel gimmicky or distracting. | `createParticleSystem({ preset, count, shape, opacity, speed })` (`fx.ts`) |
| **12** | **Volumetric Lighting & Height Fog** | Directional light through haze/dust/steam (`createSunShafts` / `rig.addVolumetricShaft`) or scene-wide height-layered mist, neon smog, swamp fog, canyon haze, or underwater turbidity (`volumetricFog`). | Crisp vacuum/space, clean studio showcases, clear dry interiors, or flat-lit scenes where haze washes out contrast. | `createStage({ volumetricFog: { enabled: true, color, density, baseY, heightFalloff, lightDirection, scatterColor, scatterStrength, anisotropy, noiseStrength } })`, `createSunShafts(...)`, `rig.addVolumetricShaft(...)` |
| **13** | **Depth of Field (DOF)** | Macro/close-up hero storytelling or cinematic shots where shallow optical focus separates hero from background. | Wide architectural/GIS overviews or gameplay exploration where edge-to-edge clarity is required (defaults to `false`). | `createStage({ dof: { enabled: true, focusDistance, focusRange, aperture } })` or `stage.setDofFocus(heroRoot)` |
| **14** | **Motion Blur** | Fast camera flythroughs (`sequencer.ts`), racing, flight, or high-speed kinetic action where camera velocity should register optically. | Slow architectural orbits, static dioramas, product inspection, or reference-matching close-ups where crisp stillness is required (defaults to `false`). | `createStage({ motionBlur: { enabled: true, strength: 0.35, samples: 8, maxVelocity: 0.035 } })` or `stage.setMotionBlurEnabled(true)` |
| **15** | **Contrast-Adaptive Sharpening & Anamorphic Glare** | Subtle micro-detail crispness after MSAA/DOF (`sharpen: 0.15..0.35`, zero extra passes) or cinema horizontal streaks on neon/headlights/sun (`anamorphic: 0.25..0.55` when `bloom` is active). | Clean painterly/soft stylized looks (skip `sharpen`), or non-cinematic/daylight scenes without bright point highlights (skip `anamorphic`). | `createStage({ optical: { sharpen: 0.25, anamorphic: 0.35, anamorphicTint: '#88c0ff' } })` |

### High-Leverage World-Building, Playability, Self-Healing & Delivery Blocks (Opt-In)
- **World DNA Planning (`stageblock plan --world "..."` / MCP `plan_world`)**: Run before coding (also runs automatically during `stageblock create --world "..."`) to compile `.stageblock/blueprint.json` with tailored blocks, selective visual pipeline enable/disable lists, procedural PBR recipes, and anti-hallucination rules.
- **Parametric Architecture, CSG & Projected Decals (`architecture.ts`, `decals.ts`)**: Never ship raw `BoxGeometry` walls or sterile surfaces — use `createWallWithOpenings`, `createArchway`, `createStaircase`, `createColumn`, `createRoof`, `createPipeOrCable`, `createBeveledBox`, `architectureCsgBoolean`, and `createDecalManager` / `projectDecal` (`grime`, `crack`, `puddle_stain`, `scorch`, `road_stripe`, `moss_patch`, `poster`, `grate`).
- **Playable Worlds (`controller.ts`, `interact.ts`)**: Add zero-WASM walkable FPS/TPS/Fly navigation (`createWalkController`) with wall sliding, stair step-up, and click-to-walk, plus declarative click/hover/proximity/key triggers (`createInteractionSystem`) for animated doors, lights, and camera teleports.
- **Human + Agent Co-Editing (`studio.ts`)**: Attach `attachDirectorStudio(stage)` (`Ctrl+Shift+S` or `?studio=1`) for 3D `TransformControls` gizmos, 1-click surface grounding, live atmosphere/optics sliders, camera shot bookmarks, and `POST /__stageblock/patch` sync.
- **Autonomous Self-Healing (`autofix.ts`, `stageblock fix`, MCP `auto_fix_scene`)**: Deterministically ground floating entities, separate sibling overlaps, calibrate exposure from luminance histograms, and batch identical static meshes via `optimizeStaticInstances`.
- **Engine-Level GI & Massive Scale (`probes.ts`, `world.ts`, `webgpu.ts`)**: Add 3D SH3 indirect bounce lighting indoors (`createIrradianceProbeGrid`), automatic distance LOD chains (`createAutoLod`), spatial frustum+distance culling for 100k+ props (`createInstancedChunkCuller`), and WebGPU TSL compute-particle/volumetric-fog plans.
- **Dynamic Weather, Real Area Lights, Physics & Autonomous Agents (`weather.ts`, `rig.ts`, `physics.ts`, `agents.ts`)**: Cross-fade `clear`/`overcast`/`fog`/`rain`/`storm`/`snow` + lightning in sync (`createWeatherDirector`), add true soft rectangular `RectAreaLight` panels (`createAreaLight` or declarative `kind: 'area-light'`), add zero-WASM impulse rigid-body dynamics (`createPhysicsWorld`), and populate worlds with A\* pathfinding (`createNavigationGrid`), spline patrols/traffic (`createPathFollower`), and single-draw-call 3D Reynolds boids (`createBoidsFlock`).
- **Zero-Friction Distribution & CI Regression Gate**: Share scenes via `stageblock export --format html` (single self-contained HTML file), `stageblock export --format react` (`StageblockScene.tsx`), `stageblock preview <file|dir>` (with live SSE `/__stageblock/events` hot-patch broadcast + `watchLivePatches`), community registries (`stageblock add <block> --from <dir|url>`), and automated visual/audit regression gating (`stageblock verify` / MCP `verify_scene`).

---

## 3. Mandatory Autonomous Refinement Loop (Hard ≥ 9/10 Gate)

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
| **1. Greybox & Proportions** | True meter-scale massing matching the requested world (only add `terrain.ts` or `tiles.ts` if the world actually has terrain or real-world GIS context), hero silhouette hierarchy, camera framing (`fov: 38..40`), executable `blueprint.json` verified via `validate_blueprint` + `sheet.png` ortho views. | Zero floating/SAT OBB overlaps, `blueprintReport.pass === true`. |
| **2. Hero Silhouettes & Assets** | Never ship raw `BoxGeometry` on hero structures — use `createBeveledBoxGeometry`, `createStructuralBeamGeometry` (`i-beam`/`h-beam`/`c-channel`/`w-beam`), `geo.ts` arches/moldings/sweeps/CSG, Image-to-3D (`generate-model`), or fetched GLBs that match the requested world's vibe. Ground wide props on slopes with `footprint: 'corners'` + `groundContactAo` or `createContactShadowDecal`. | Silhouettes and chamfered rims read unmistakably in `clay` & `normals` panels. |
| **3. Materials, Lighting & Atmosphere** | Follow the Step-by-Step Visual Pipeline above (Steps 1–10): apply procedural noise/PBR maps, normal maps, POM parallax, roughness maps, puddles, AO, HDRI/sky lighting, soft shadows, planar reflections, and SSS **strictly where needed**. **One Lighting Truth**: NEVER stack a second `HemisphereLight` on top of `createPhysicalSky`/`createCoupledRig`. Compose shader hooks safely via `shaderHook.ts`. | Cohesive world-appropriate lighting contrast (`p95 - p5 >= 0.35` where dramatic light is intended), verified `albedo`/`roughness` G-buffers. |
| **4. Micro-Storytelling & Living World (Need-Driven Only)** | Add ONLY world-appropriate secondary details: foliage/grass/trees ONLY for vegetated worlds, particles (`fx.ts`) & volumetric shafts/fog (`sky.ts`/`rig.ts`/`stage.ts`) ONLY when physically motivated (Steps 11–12), DOF/motion blur/sharpen/anamorphic ONLY when suited to the camera & aesthetic (Steps 13–15), and spatial audio (`audio.ts`), camera rails (`sequencer.ts`), or chunk streaming (`world.ts`) ONLY when the scene benefits from them. | `eye-level.png` and `closeup.png` feel genuinely photographic, coherent to the requested vibe, and free of gimmicky clutter. |
| **5. Adversarial Perceptual Diff & Retina Perf Polish** | Run `stageblock inspect --dpr 2 --ref .stageblock/reference.png --blueprint .stageblock/blueprint.json`. Inspect `perceptualDiff` (`ssim`, `edgeIoU`, `paletteDeltaE`, `contrastDelta`, `overallScore`), the 3-panel heatmap `compare.png`, and zero `defect-*.png` captures. Verify `passes <= 12`, `avgFps >= 55` at Retina DPR, and `warnings: []`. | `status === "OK"`, 0 warnings/errors, Retina 60 FPS, all 10 rubric scores ≥ 9/10. |

### The 10-Dimension Elite Critique Rubric (Score Honestly — Be Brutal)
1. **Silhouette & Massing Hierarchy** — Distinct primary, secondary, and tertiary forms; readable even in flat clay & `normals`.
2. **Scale, Proportions & Structural Accuracy** — Real-world meter scale; believable thickness, arches, roofs, joints, steps, railings.
3. **Reference / Real-World Fidelity** — Matches `.stageblock/reference.png` (`compare.png` heatmap + `perceptualDiff`) and `.stageblock/blueprint.json` with **zero hallucinated features** and **zero mismatched template leftovers**.
4. **Material Tactility & Specular/SSS Realism** — Distinct roughness contrast (`?lens=roughness`), crisp normal relief, SSS/clearcoat/sheen/sparkle only where physically appropriate; zero plastic flat sheen.
5. **Close-Up Macro Craft (`closeup.png`)** — Zero blurry stretched UVs, exposed primitive seams, jagged low-poly curves, or paper-thin intersections.
6. **Lighting Contrast, Key/Fill/Rim & Exposure** — Rich dynamic range fitting the requested world's mood, clean darks + crisp highlights, zero washed-out haze or muddy flat fill.
7. **Sky, Depth Layering & Atmosphere** — Strong foreground/midground/background separation and lighting/backdrop appropriate to the world (outdoor sky/HDRI, interior bounce, underwater, or space — no unnecessary fog/shafts).
8. **Organic Foliage / Sculpted Hero Detail** — Natural irregular silhouettes, variation in scale/hue/tilt, and sculpted hero details appropriate to the world's biome/theme.
9. **Hero Framing & Composition** — Balanced rule-of-thirds/axial framing, clear focal hook, zero cropped hero edges or clipped inspection cameras.
10. **Grounding, Performance & Runtime Hygiene** — `audit.pass === true`, `floating: []`, `overlaps: []`, `warnings: []`, `consoleErrors: []`, `pageErrors: []`, smooth 60 FPS, chrome-free `/` canvas.

> **Anti-Early-Stop Rule:** If you have a subagent capability, invoke a fresh **Adversarial Art Director Critic** to inspect `.stageblock/inspect/*.png` (including `contact-sheet.png` and `report.md`) independently and issue concrete defect tickets before deciding you are done.

### 6-Category Anti-Slop Checklist & 2-Fix-Rounds Cap
Inspect `contact-sheet.png` and `report.md` from `stageblock inspect --refs-dir .stageblock/refs --motion-strip --contact-sheet`. Cap iterative polish at **2 targeted fix rounds per defect** — if a defect persists after 2 rounds, rethink the underlying geometry/light architecture instead of nudging constants:
1. **Light** — Single sun/key direction; shadows carved cleanly by bounce/sky fill; no glowing leaves in shadow (`shadowMaskedTranslucency: true`); no plastic mirror sheen on rough turf/soil (`sunlitGround: true`).
2. **Color** — Hue variation across foliage (`greenHueSpread`), natural saturation (avoid oversaturated candy-neon greens outdoors), dual-color sun-vs-away atmospheric haze (`mistAwayColor`), no clipped whites or crushed shadow voids.
3. **Surfaces** — Macro variation breaks UV tiling; matte roughness where matte belongs; tactile normal relief & contact AO seams (`groundContactAo`).
4. **Placement** — Zero floating meshes, zero SAT OBB overlaps, grounded wide footprints on slopes (`footprint: 'corners'`), natural irregular clustering and scale/tilt jitter.
5. **Motion (`0.25x` Slow-Mo Rules)** — Capture with `--motion-strip` (uses `renderFrame(1.25 + i * 0.04)` or `stage.setTimeScale(0.25)` fallback). Verify animated characters, water, wind sway, clouds, and particles actually move across frames (no frozen slow-mo flag), no foot-sliding, no popping/teleporting, and coherent phase offsets.
6. **Frame** — Clean foreground/midground/background depth separation; bottom third is never flat void/untextured floor on non-studio scenes (`bottomFlatness` hard flag); clear focal landmark without cropped hero edges.

---

## 4. Quality Profiles, Multi-Provider PBR, Global Cache & 3-Tier Asset Pipeline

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
   - **Trees & Bushes (ONLY for worlds that actually have trees/vegetation):** **`eztree`** (`eztree.dev`, MIT, keyless, offline-ready, 15 presets, `--seed <n>` & `--height <m>`). Instance 2–3 seed variants with `createInstancedTreeFromModel()`.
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

## 5. Complete v3.2 CLI, MCP v2 Server & Stage Kit (`34` Blocks) Cheat Sheet

### MCP v2 Server (`stageblock mcp`) — 24 Tools + 5 Resources
Start the standard stdio JSON-RPC 2.0 server (`npx stageblock mcp`) with warm-CDP session reuse and clean Chrome shutdown:
- **Core Pipeline Tools (9):** `create_project` (supports `world`, `direction`, `dials`, `cameraFraming`, `includeStarterMeshes`, `template: blank|minimal|stylized|architectural`), `search_assets`, `generate_3d_model`, `generate_pbr` (supports `provider`, `httpUrl`, `inferenceMode`, `keepRaw`, `timeoutMs`, `noCache`), `compile_pbr`, `inspect_views` (supports `reuseSession`, `autoZoomDefects`, `blueprintPath`, `refsDir`, `motionStrip`, `motionFrames`, `contactSheet`, `preserveRuns`, `isStudioScene`, and `depth|normals|albedo|roughness` views), `audit_scene`, `compare_reference` (returns `perceptualDiff` + 3-panel heatmap `compare.png`), `record_video`.
- **CLI Parity Tools (8):** `fetch_refs` (license-filtered Wikimedia Commons collector strictly confined to `.stageblock/`), `fetch_geo`, `ingest_model`, `ingest_splat`, `pack_card`, `compress_ktx2`, `doctor_project` (supports `fix: true`), `add_blocks` (supports `from`, `force`, and transitive deps).
- **Live Warm-CDP & Autonomous Tools (7, `<100 ms`):**
  - `query_scene` — returns live scene graph (`entities`, `lights`, `camera`, `stats`, `materials`).
  - `patch_scene` — mutates stage/sky/camera/entities/materials live via `window.__stageblock.patch()` and returns an instant updated hero PNG.
  - `inspect_entity` — calls `focusEntity(entityName)` and returns a tight close-up PNG + entity metadata/pose.
  - `validate_blueprint` — executes `.stageblock/blueprint.json` (or inline spec) against the live stage via `window.__stageblock.validateBlueprint()`.
  - `plan_world` — compiles a vibe-agnostic World DNA `.stageblock/blueprint.json` with `declare`, `artDirection`, `dials`, and `referencePlan`.
  - `auto_fix_scene` — self-heals floating entities, sibling overlaps, and clipped/dark exposure on live URLs or offline `scene.stageblock.json`.
  - `verify_scene` — runs automated visual + audit regression checks (console/page errors, grounding, overlaps, budgets, blueprint, `strictVisual` anti-slop gate, and SSIM/perceptual golden diff).
- **MCP Resources (`resources/list`, `resources/read`):**
  - `stageblock://skill` — this operating manual (`SKILL.md`).
  - `stageblock://blocks` — JSON catalog of all 34 Stage Kit blocks.
  - `stageblock://blueprint` — active project `.stageblock/blueprint.json`.
  - `stageblock://manifests` — indexed `public/assets/**/*.manifest.json` inventory.
  - `stageblock://art-directions` — all 25 curated art-direction presets + 6-category `SLOP_CHECKLIST`.

### CLI (`stageblock`)
- `stageblock mcp` — Launch stdio MCP v2 server (24 tools + 5 Resources).
- `stageblock create <dir> [--template blank|minimal|stylized|architectural] [--world <kind>] [--direction <id>] [--realism <1-10>] [--density <1-10>] [--life <1-10>] [--camera ground-level|eye-level|low-drone] [--blank] [--no-starter-meshes] [--profile web|showcase|cinema] [--no-skill] [--force] [--json]`
- `stageblock init [--dir <path>] [--profile web|showcase|cinema] [--install-skill] [--json]`
- `stageblock plan --world "<prompt>" [--direction <id>] [--realism <1-10>] [--density <1-10>] [--life <1-10>] [--camera ground-level|eye-level|low-drone] [--dir <path>] [--out <path>] [--no-write] [--json]` — Compile a vibe-agnostic World DNA `.stageblock/blueprint.json` with `declare`, `artDirection`, and `referencePlan`.
- `stageblock fetch-refs [--from-blueprint <path> | --plan <path> | --shot <name> <query...>] [--out .stageblock/refs] [--per <n>] [--width 1600] [--reject <path>] [--timeout-ms <n>] [--json]` — Fetch license-filtered Wikimedia Commons reference photos strictly inside `.stageblock/`.
- `stageblock fix [--url <url> | --spec <path>] [--dir <path>] [--write] [--out <patch.json>] [--float-tolerance <m>] [--overlap-tolerance <m>] [--json]` — Autonomously self-heal floating props, sibling overlaps, and exposure.
- `stageblock verify [--url <url> | --candidate <png>] [--golden <png>] [--refs-dir <dir>] [--strict-visual] [--update-golden] [--min-ssim <n>] [--min-score <n>] [--blueprint <path>] [--size <WxH>] [--json]` — Run automated audit & perceptual visual regression gate.
- `stageblock preview [target] [--port <n>] [--host <addr>] [--json]` — Zero-config local HTTP + SSE hot-patch preview server for `scene.stageblock.json`, `.glb`/`.gltf`, or `dist/`.
- `stageblock add <blocks...> [--all] [--from <dir|url>] [--force] [--dir <path>] [--json]` — Install any of the **34 Stage Kit blocks** (with automatic transitive dependency resolution) or external community blocks:
  `stage`, `rig`, `sky`, `csm`, `probes`, `terrain`, `tiles`, `fx`, `portal`, `weathering`, `water`, `foliage`, `assets`, `materials`, `splats`, `lens`, `geo`, `webgpu`, `shaderHook`, `scene`, `audio`, `sequencer`, `world`, `viewer`, `architecture`, `decals`, `controller`, `interact`, `studio`, `autofix`, `weather`, `physics`, `agents`, `index`.
- `stageblock sync [--dir <path>] [--dry-run] [--force] [--blocks <csv>] [--registry <dir>] [--json]` — Detect & update drifted/missing `src/stageblock/*.ts` blocks, Basis transcoder files, and `stageblock.json` (protects local edits unless `--force`).
- `stageblock doctor [--dir <path>] [--fix] [--profile web|showcase|cinema] [--assets <dir>] [--max-assets-mb <n>] [--json]` — Audits project health, KTX2/Basis setup, and asset budgets; `--fix` repairs drifted blocks and Vite `three` dedupe automatically.
- `stageblock export <dir> [--format bundle|glb|html|react] [--out <path>] [--spec <path>] [--no-build] [--json]` — Exports a verified static deployable bundle, consolidated `.glb`, standalone single-file `.html`, or drop-in React `<StageblockScene />` component.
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
- `stageblock inspect --url <url> [--out .stageblock/inspect] [--size 1280x720] [--views hero,orbit-left,orbit-right,eye-level,closeup,sheet,depth,normals,albedo,roughness] [--ref <image>] [--refs-dir <dir>] [--motion-strip] [--motion-frames <n>] [--contact-sheet] [--history] [--studio] [--blueprint <path>] [--no-auto-zoom-defects] [--reuse-session] [--dpr 2] [--wait-ms 1500] [--json]`
- `stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080] [--loop-overlap 0.6] [--audio <wav>] [--out output.mp4] [--json]`

### Key Stage Kit APIs (`./stageblock/*` — 34 Zero-Dep Blocks)
```ts
// stage.ts — Fused CinemaGradePass + setTimeScale(0.25) slow-mo + opt-in Bloom/DOF/MotionBlur/GTAO
const stage = createStage({
  container, fov: 40, exposure: 1.0, quality: 'balanced',
  bloom: false,
  motionBlur: false, // opt-in: { enabled: true, strength: 0.35, samples: 8, maxVelocity: 0.035 }
  ktx2TranscoderPath: './basis/', shadows: true,
});
stage.setTimeScale?.(0.25); // slow-motion simulation accumulator (clamped [0..4])

// shaderHook.ts — Safe composable shader injection (deduplicated & chained in any order)
appendShaderHook(mat, 'custom_tint', (shader) => { /* ... */ });
hasShaderHook(mat, 'sky_mist_v2');

// sky.ts & rig.ts — Dual-color sun-vs-away haze, analytic valley mist, Blue Hour t=0.86 keyframe, dusk sunline, applyArtDirection
const sky = createPhysicalSky(stage, {
  time: 0.72, mistStartDist: 60, mistEndDist: 280,
  mistAwayColor: '#4f6492', valleyMistDensity: 0.004, valleyMistFalloff: 0.045, sunlineY: null,
  clouds: { enabled: true, style: 'volumetric', coverage: 0.48, density: 1.35, windSpeed: 0.015, silverLining: 0.9 },
});
sky.setSunline(18, 24);
sky.applyArtDirection({ sun: { elevationDeg: 14, color: '#ffc080' }, fog: { awayColor: '#4f6492', valleyDensity: 0.003 } });
const shafts = createSunShafts(sky, { anchors: [[-6, 6, 4]], opacity: 0.10, dustModulation: 0.4, horizonFade: true, groundY: 0 });
const rig = createCoupledRig(stage, { preset: 'gallery-matte' });

// foliage.ts & terrain.ts — Shadow-masked backlit translucency (default true across all 5 builders; pass shadowMaskedTranslucency: false for legacy)
// plus sunlitGround specular veil suppression + setSunDirection()
const terrain = createTerrain({ size: [120, 120], sunlitGround: { specularScale: 0.32, sunLift: 0.22 } });
terrain.setSunDirection(sky.sunDirection);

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
const tslLeaf = await createTslThinFoliageMaterial({ mode: 'leaf', transmit: 0.36, wrap: 0.4, skySheen: 0.22 });
const tslGround = await createTslSunlitGroundMaterial({ specularScale: 0.32, sunLift: 0.22 });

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
