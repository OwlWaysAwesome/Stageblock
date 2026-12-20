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
| **2. Hero Silhouettes & Assets** | Replace every primitive box/sphere placeholder on hero & midground objects with procedural `geo.ts` builders (arches, moldings, RMF spline sweeps, CSG booleans, branching trees), Image-to-3D (`generate-model`), external assets (`search`, `fetch --source`), or packed PBR/decals/cutouts (`ingest`, `pack-pbr`, `pack-card`, `ingest-splat`). | Silhouettes read unmistakably in `clay` panel of `sheet.png`. |
| **3. Materials, Lighting & Atmosphere** | Wire physical PBR maps (`loadPbrMaterial({ profile, physical })`), `createMaterialRecipe(...)`, `applySurfaceWeathering`, `createPhysicalSky` with `clouds`, `createCascadedShadows` (`csm.ts`), interior IBL probes (`probes.ts`), and `water.ts` (`reflective-pool`, `open-sea`, `spline-river`, `waterfall`). | Crisp shadows across distances, local interior reflections, volumetric depth. |
| **4. Micro-Storytelling & World Life** | Populate foreground/midground/background layers (`scatter()`, foliage, trim details, animated rivers/waterfalls, `createParticleSystem` `fireflies`/`spray`/`leaves`/`mist`, ground contact clues). | `eye-level.png` and `closeup.png` look rich and inhabited, never barren. |
| **5. Adversarial Critique & Polish** | Tune `dof` + `lut` + `optical` post stack and fix the top 3 weakest defects visible across ALL 6 PNGs (`hero.png`, `orbit-left.png`, `orbit-right.png`, `eye-level.png`, `closeup.png`, `sheet.png`) + `compare.png`. Repeat until **every** rubric item is **≥ 9/10**. | `status === "OK"`, 0 console/page errors, all 10 scores ≥ 9/10. |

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

1. **Tier 1 — External CC0 & Licensed Asset Fetchers (`search`, `fetch --source`):**
   - Sources: `polyhaven` (default; `hdri`, `texture`, `model`), `ambientcg` (`texture`, `hdri`, CC0), `sketchfab` (`model`, requires `SKETCHFAB_API_TOKEN`), `smithsonian` (`model`, uses `SMITHSONIAN_API_KEY` or `DEMO_KEY`).
   ```bash
   stageblock search "marble" --source ambientcg --type texture --limit 5 --json
   stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   stageblock fetch "terracotta" --source ambientcg --type texture --res 1k --profile showcase --ktx2 --out public/assets --json
   stageblock fetch "boulder" --type model --max-tris 4000 --height 1.8 --profile showcase --ktx2 --out public/assets --json
   ```
   - On `NO_MATCH`, switch immediately to Tier 2 (`generate-model`, `pack-pbr`, `geo.ts`).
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
- `stageblock mcp` — Start standard stdio JSON-RPC 2.0 MCP server exposing **8 tools** with structured JSON + inline PNG screenshot blocks:
  - `create_project`, `search_assets`, `generate_3d_model`, `compile_pbr`, `inspect_views`, `audit_scene`, `compare_reference`, `record_video`.
- `stageblock fetch-geo --lat <deg> --lon <deg> [--radius 250] [--out public/assets/geo] [--name <id>] [--provider auto|osm|google-3dtiles|cesium-ion] [--dem-provider terrarium|open-elevation|flat] [--zoom 14] [--grid-size 65] [--json]` — Fetches real-world OSM buildings/roads/water + DEM elevation grid (`.geo.json` + `.manifest.json`), falling back cleanly to keyless OSM + Terrarium DEM when `GOOGLE_3D_TILES_API_KEY` / `CESIUM_ION_TOKEN` are absent.
- `stageblock create <dir> [--template minimal|stylized|architectural] [--profile web|showcase|cinema] [--no-skill] [--force] [--json]`
- `stageblock init [--dir <path>] [--profile web|showcase|cinema] [--install-skill] [--json]`
- `stageblock add <stage|rig|sky|csm|probes|terrain|tiles|fx|portal|weathering|water|foliage|assets|materials|splats|lens|geo|webgpu|index...> [--all] [--dir <path>] [--json]`
- `stageblock search <query> [--source polyhaven|ambientcg|sketchfab|smithsonian] [--type hdri|texture|model] [--limit <n>] [--timeout-ms <n>] [--json]`
- `stageblock fetch <query> [--source polyhaven|ambientcg|sketchfab|smithsonian] [--type hdri|texture|model] [--res 1k|2k] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--out <dir>] [--max-tris <n>] [--height <m>] [--mood <preset>] [--max-download-mb <n>] [--search-only] [--limit <n>] [--json]`
- `stageblock generate-model <image> --provider meshy|tripo|hunyuan3d [--out <dir>] [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--prompt <text>] [--keep-raw] [--json]`
- `stageblock ingest <input.glb|.gltf> [--out <dir>] [--name <id>] [--height <m>] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--node <name>] [--largest-mesh] [--unlock-border] [--json]`
- `stageblock pack-pbr --albedo <file> (--height <file> | --auto-height | --estimate-normals | --decal) [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--delight] [--estimate-normals] [--decal] [--alpha <file>] [--alpha-test <n>] [--chroma-key <hex>] [--inference-url <url>] [--inference-mode auto|remote|local] [--seam-mode toroidal|masonry|none] [--max-kb <n>] [--mood <preset>] [--json]`
- `stageblock pack-card <input> [--out <dir>] [--name <id>] [--size <px>] [--profile web|showcase|cinema] [--format webp|ktx2] [--ktx2] [--codec etc1s|uastc] [--max-kb <n>] [--chroma-key <hex>] [--json]`
- `stageblock compress-ktx2 <input> [--out <dir>] [--name <id>] [--profile web|showcase|cinema] [--codec etc1s|uastc] [--size <px>] [--max-kb <n>] [--normal] [--linear] [--flip-y] [--no-mipmaps] [--json]`
- `stageblock ingest-splat ...` (see Section 3)
- `stageblock doctor [--dir <path>] [--profile web|showcase|cinema] [--assets <dir>] [--max-assets-mb <n>] [--json]` — also validates `.ktx2` binaries & `public/basis/basis_transcoder.{js,wasm}`
- `stageblock inspect --url <url> [--out .stageblock/inspect] [--size 1280x720] [--views hero,orbit-left,orbit-right,eye-level,closeup,sheet] [--ref <image>] [--wait-ms 1500] [--json]`
- `stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080] [--loop-overlap 0.6] [--audio <wav>] [--out output.mp4] [--json]`

### Key v0.9 Stage Kit APIs (`./stageblock/*`)
```ts
// stage.ts — WebGL2 MSAA + AgX + GTAO + Linear-HDR DepthOfFieldPass + Bloom + OutputPass + LutPass + OpticalFinish + KTX2Loader
const stage = createStage({
  container, fov: 40, exposure: 1.0, msaaSamples: 4, gtao: true, gtaoScale: 0.5,
  dof: { enabled: true, focusDistance: 16, focusRange: 10, aperture: 0.01, maxBlur: 0.006, samples: 12 },
  bloom: true, bloomThreshold: 1.15, bloomStrength: 0.22,
  lut: { preset: 'kodak-warm', intensity: 0.55 }, // 'neutral' | 'kodak-warm' | 'cinema-teal-orange' | 'fuji-vivid' | 'noir-matte' | 'pastel-pixar' | cubeUrl
  optical: { grain: 0.012, vignette: 0.16, chroma: 0.0008, saturation: 1.08, contrast: 1.04, warmth: 0.02 },
  ktx2TranscoderPath: './basis/',
  shadows: true,
});
// Runtime DOF / LUT controls: stage.setDofFocus(heroRoot); stage.setDofEnabled(true); stage.setLut('cinema-teal-orange', 0.7);

// sky.ts — Rayleigh/Mie/Ozone Time-of-Day + Volumetric/Stylized Clouds + aerial mist
const sky = createPhysicalSky(stage, {
  time: 0.71, mistStartDist: 48, mistEndDist: 165,
  clouds: { enabled: true, style: 'volumetric', coverage: 0.48, density: 1.2, windSpeed: 0.02, silverLining: 0.75 },
});
// Animate clouds in onTick: sky.update(dt, elapsed);

// csm.ts — 1..4 Cascade Directional Shadows (mirrors/mutes sky.sunLight, chains existing onBeforeCompile hooks)
const csm = createCascadedShadows(stage, {
  sourceLight: sky.sunLight, cascades: 3, maxFar: 110, mode: 'practical', shadowMapSize: 2048, fade: true,
});

// terrain.ts — Procedural heightfield + 4-layer splatmap (base, cliff triplanar, highland, carved path) + spline carving
const terrain = createTerrain({
  size: [110, 110], segments: [112, 112],
  carves: [{ points: riverPts, width: 4.0, depth: 1.5, mode: 'carve', profile: 'u-channel', splatChannel: 3 }],
});
const y = terrain.sampleHeight(x, z); // Fast deterministic grounding for water, trees, props, pavilion

// water.ts — reflective-pool | open-sea | spline-river | waterfall (coupled with sky.mistUniforms)
const river = createSplineRiver({
  points: riverPts, width: (t) => 3.0 + t, flowSpeed: 1.4,
  fogUniforms: sky.mistUniforms, fogParsFragment: sky.mistParsFragment, fogFragment: sky.mistFragment,
});
const waterfall = createWaterfall({
  top: cliffLip, bottom: plungeCenter, width: 3.0, plungePool: { radius: 3.6, foamIntensity: 1.1 },
  fogUniforms: sky.mistUniforms, fogParsFragment: sky.mistParsFragment, fogFragment: sky.mistFragment,
});

// probes.ts — Interior IBL CubeCamera + PMREM reflection & irradiance probes (box/sphere volume blending)
const probes = createProbeController(stage, {
  probes: [{ id: 'interior', position: [0, 3.0, 0], resolution: 128, volume: { kind: 'sphere', center: [0, 3, 0], radius: 6 } }],
  interiorBounceLight: warmHemiLight,
});
probes.bindObject(interiorGroup, 'interior');

// fx.ts — Single-draw-call GPU InstancedBufferGeometry particles
// Presets: 'fireflies' | 'dust-motes' | 'leaves' | 'embers' | 'mist' | 'spray' | 'rain' | 'snow' | 'butterflies'
// Shapes: 'box' | 'sphere' | 'disc' | 'spline'
const spray = createParticleSystem({ preset: 'spray', count: 140, shape: { kind: 'disc', center: plungeCenter, radius: 2.6 } });
const fireflies = createParticleSystem({ preset: 'fireflies', count: 120, shape: { kind: 'spline', points: riverPts, radius: 2.2 } });

// assets.ts — Profile-aware PBR/Card/GLB loading + KTX2Loader auto-wiring
const settings = getQualityProfileSettings('showcase'); // { budgetMB: 20, maxTexSize: 2048, ... }
const marble = await loadPbrMaterial('/assets/marble/marble.manifest.json', {
  profile: 'showcase', ktx2Loader: stage.ktx2Loader, physical: { clearcoat: 0.3 },
});

// geo.ts, materials.ts, lens.ts — Procedural architecture/trees, physical recipes, Director Lens
const arch = createArch({ style: 'semicircular', span: 3.6, height: 3.5, depth: 0.45, thickness: 0.34 });
const oakTree = createBranchingTree({ style: 'oak', seed: 42, height: 6.5, levels: 3 });
attachDirectorLens(stage, { heroRoot });

// tiles.ts — Real-world GIS context (offline geo.manifest.json or live keyless OSM + Terrarium DEM)
const geoCtx = await loadGeoContext({ url: './assets/geo/civic_plaza.manifest.json' });
stage.scene.add(geoCtx.root);
geoCtx.groundObject(heroRoot, 0, 0, 0.08);

// webgpu.ts — Opt-in WebGPU + TSL (?renderer=webgpu) with automatic WebGL2 fallback
const { backend, stage: fwdStage } = await createForwardStage({ container, fov: 40, shadows: true });
if (backend === 'webgpu') {
  const tslStone = await createTslPbrMaterial({ color: '#eee6d8', slopeTint: '#8d917e', weatheringStrength: 0.35 });
  attachWebGpuDirectorApi(fwdStage, { heroRoot });
} else {
  attachDirectorLens(fwdStage.webglStage!, { heroRoot });
}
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
- Keep draw calls `< 600` (`< 100` indoors via `portal.ts` culling) and assets within the chosen `--profile` budget (`web: 4 MB`, `showcase: 20 MB`, `cinema: 60 MB`).
- Tag cutaway/discard meshes with `userData.stageblock.excludeFromGtao = true` (also automatically hidden during `DepthOfFieldPass` depth prepass).
- Verify `stageblock doctor --dir . --json` reports `OK` before finishing.
