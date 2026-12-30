# Stageblock (v3.0)

Stageblock is an AI-native, WebGPU-ready Three.js 3D world engine and toolkit for building realistic, smooth 60 FPS 3D worlds, architectural scenes, and real-world places in the browser — with zero runtime npm dependencies outside `three`, 100% chrome-free default `/` viewports, and full compatibility from `three@0.174.0` through `three@latest`.

Instead of raw primitives and slow cold-rebuild loops, Stageblock pairs a **25-module zero-dep Stage Kit**, **`@stageblock/layout` v3**, a **Declarative Scene IR (`scene.stageblock.json`)**, a **live `<100 ms` warm-CDP bridge (`?lens=studio`)**, and a **20-tool + 4-Resource MCP v2 server** so both developers and AI agents iterate like a modern game engine.

## What's New in v3.0

- **Declarative Scene IR, Live Hot-Patch Bridge & `?lens=studio`:** Define entire scenes in JSON (`scene.stageblock.json` + `scene.ts`), hot-patch lighting, sky time, exposure, LUTs, materials, and entity transforms live in `<100 ms` via `window.__stageblock.patch()`, and inspect or edit visually in **`/?lens=studio`** (zero DOM overlays on default `/`). Includes single-pass diagnostic G-buffer views (`?lens=depth|normals|albedo|roughness`) and 15-axis SAT OBB overlap detection.
- **Autonomous AI Brain v2 (`stageblock mcp`):** Expands the stdio MCP server to **20 strictly typed tools + 4 MCP Resources** (`stageblock://skill`, `stageblock://blocks`, `stageblock://blueprint`, `stageblock://manifests`), including warm-CDP live bridge tools (`query_scene`, `patch_scene`, `inspect_entity`, `validate_blueprint`), collider-aware inspection cameras (`findSafeCamera`), auto-zoom defect captures (`defect-*.png`), executable `.stageblock/blueprint.json` assertions, and pure-Node + `sharp` **perceptual diff heatmaps** (`SSIM`, Sobel `edgeIoU`, CIELAB `paletteDeltaE`).
- **Composable Shader Hooks, WebGPU/TSL Parity & Async SH Splats:** Unified `shaderHook.ts` (`appendShaderHook` / `hasShaderHook`) chains `foliage`, `weathering`, `materials`, `terrain`, `sky`, and `csm` in any order with zero overwrites. `webgpu.ts` brings full TSL PBR weathering parity + `createTslPostProcessing()`, and `splats.ts` adds view-dependent `SH1`–`SH3` spherical harmonics and zero-dep inline `Blob` Web Worker depth sorting.
- **Living Worlds & `@stageblock/layout` v3:** Three new zero-dep world blocks — `audio.ts` (coupled spatial procedural WebAudio), `sequencer.ts` (Catmull-Rom camera/DOF/sky timelapse rails synced to `stageblock record`), and `world.ts` (reusable ring-LOD chunk streaming + walk/fly explorer) — plus `@stageblock/layout` v3 (`createSurfaceIndex` ~300× faster terrain queries, 5-point `footprint: 'corners'` slope grounding, `faceToward`, `distributeAlong`, and accelerated `scatter` / `createObstacleSafeOrbit`).
- **Real-World GIS & Rendering Realism:** `tiles.ts` synthesizes OSM pitched roofs (`gabled`, `hipped`, `pyramidal`), procedural architectural facade textures (`residential`, `commercial`, `historic`, `industrial`), and road curbs/lane markings; `sky.ts` & `rig.ts` deliver deep cobalt-to-amber twilight gradients (zero mid-sky mauve wash), dust-modulated sun shafts, and calibrated neutral off-white `gallery-matte` ceiling bounce; `water.ts` adds animated Voronoi caustics and Beer-Lambert depth absorption; `probes.ts` adds 3D SH interior irradiance bounce grids (`createIrradianceGrid`).
- **Multi-Provider PBR, Global Cache, `sync`, `export` & `<stageblock-viewer>`:** Route `generate-pbr` across `gemini` (Nano Banana 3), `openai` (`gpt-image-1`), or custom `http` endpoints with automatic semantic surface priors and a content-addressed global disk cache (`stageblock cache`). Keep projects drift-free with `stageblock sync` and `stageblock doctor --fix`, ship deployable bundles or compiled `.glb` files via `stageblock export`, and embed worlds in 3 lines with `<stageblock-viewer>`.

## Quick Start

Create a ready-to-run Vite + TypeScript + Three.js project in one command:

```bash
# Specific custom world (zero predefined starter meshes — build only what fits the world):
npx stageblock create ./my-world --world "cyberpunk rain alley" --profile showcase
# Or start with a generic demo scene (adds predefined template meshes):
npx stageblock create ./my-demo --template stylized --profile showcase
cd my-world
npm install
npm run dev
```

Or add Stageblock to an existing Vite + Three.js project:

```bash
npx stageblock init --dir . --profile showcase --install-skill
npx stageblock add --all --dir .
npm install three
```

### Embed Anywhere with `<stageblock-viewer>`

```html
<script type="module">
  import { defineStageblockViewer } from './src/stageblock/viewer';
  defineStageblockViewer();
</script>
<stageblock-viewer spec="./scene.stageblock.json" quality="balanced" renderer="auto"></stageblock-viewer>
```

### Common Commands

```bash
# Generate a seamless weathered PBR texture (auto: Nano Banana 3 / OpenAI / HTTP + semantic priors + global cache)
npx stageblock generate-pbr "weathered coastal cedar bench planks with sun bleach" \
  --provider auto --name bench_wood --profile showcase --out public/assets --json

# Turn any local AI image into a seamless PBR material (color + normal + ARM)
npx stageblock pack-pbr --albedo ./raw/concrete.png --auto-height --delight --seam-mode toroidal --name concrete --out public/assets --json

# Fetch realistic 3D trees and bushes from eztree.dev (offline, keyless, MIT license)
npx stageblock search "oak" --source eztree --type model --json
npx stageblock fetch "Oak Medium" --source eztree --type model --height 8.5 --seed 101 --name coastal_oak --out public/assets --json

# Fetch CC0 HDRIs, PBR scans, and 3D models from Poly Haven or ambientCG
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json

# Pull real-world OpenStreetMap buildings (with roof shapes/heights), roads, and DEM elevation
npx stageblock fetch-geo --lat 47.6062 --lon -122.3321 --radius 200 --out public/assets/geo --name plaza --json

# Run visual, G-buffer, blueprint, and perceptual-diff checks at Retina 2x DPR (with auto-zoom defect captures)
npx stageblock inspect --url http://localhost:4173/ --out .stageblock/inspect \
  --views hero,orbit-left,orbit-right,eye-level,closeup,sheet,depth,normals \
  --ref .stageblock/reference.png --blueprint .stageblock/blueprint.json --dpr 2 --json

# Keep installed Stage Kit blocks in sync, repair project health, or manage the global cache
npx stageblock sync --dir . --json
npx stageblock doctor --dir . --fix --json
npx stageblock cache status --json

# Export a self-contained static deployable bundle or compiled binary .glb
npx stageblock export . --format bundle --out ./dist-bundle --json
npx stageblock export . --format glb --spec ./scene.stageblock.json --out ./scene.glb --json

# Render a smooth 1080p MP4 video loop (synced with sequencer.ts camera/sky rails)
npx stageblock record --url http://localhost:4173/ --duration 12 --fps 30 --size 1920x1080 --loop-overlap 0.6 --out hero.mp4

# Start the stdio MCP v2 server (20 tools + 4 Resources + warm CDP bridge)
npx stageblock mcp
```

Open `/?lens=studio` for the interactive click-to-pick Studio inspector, `/?lens=hud` for live FPS/GPU/grounding telemetry, `/?lens=sheet` for a multi-angle contact sheet, or `/?lens=depth|normals|albedo|roughness` for single-pass diagnostic G-buffers. The default `/` view stays **100% chrome-free**.

## Packages

- [`stageblock`](https://www.npmjs.com/package/stageblock) (`packages/cli/`): The CLI (`create`, `init`, `add`, `sync`, `doctor --fix`, `export`, `cache`, `search`, `fetch`, `fetch-geo`, `generate-pbr`, `generate-model`, `pack-pbr`, `pack-card`, `compress-ktx2`, `ingest`, `ingest-splat`, `inspect`, `record`, `mcp`), MCP v2 server (20 tools + 4 Resources), perceptual diff engine, warm CDP pool, and all **25 copy-in Stage Kit TypeScript blocks**.
- [`@stageblock/layout`](https://www.npmjs.com/package/@stageblock/layout) (`packages/layout/`): Spatial constraint engine with `createSurfaceIndex` (grid/DDA triangle acceleration), `place` & `embed` (with 5-point `footprint: 'corners'` slope grounding), `align`, `span`, `faceToward`, `distributeAlong`, Poisson-disk `scatter`, shadow frustum fitting, and collision-safe `createObstacleSafeOrbit`.
- [`skills/stageblock/SKILL.md`](skills/stageblock/SKILL.md): The Stageblock v3.0 operating manual installed into projects via `--install-skill` (and served as `stageblock://skill` via MCP).

## Local Development

```bash
git clone https://github.com/OwlWaysAwesome/Stageblock.git
cd Stageblock
npm install
npm run build
npm test
npm run test:three-compat
npm run starter:build
```

## License

Released under the [MIT License](LICENSE).
