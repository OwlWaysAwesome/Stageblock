# Stageblock (v3.2)

Stageblock is an AI-native, WebGPU-ready Three.js 3D world engine and toolkit for building realistic, interactive, smooth 60 FPS 3D worlds, architectural scenes, and real-world places in the browser — with zero runtime npm dependencies outside `three`, 100% chrome-free default `/` viewports, and full compatibility from `three@0.174.0` through `three@latest`.

Instead of raw primitives and slow cold-rebuild loops, Stageblock pairs a **34-module zero-dep Stage Kit**, **`@stageblock/layout` v3**, a **Declarative Scene IR (`scene.stageblock.json`)**, a **live `<100 ms` warm-CDP + SSE hot-patch bridge (`?studio=1` / `?lens=studio`)**, and a **24-tool + 5-Resource MCP v2 server** so both developers and AI agents iterate like a modern game engine.

## What's New in v3.2

- **25 Art-Direction Presets, `DECLARE` Block & `REALISM / DENSITY / LIFE` Dials (`stageblock plan`):** Deterministic matching across 21 outdoor/urban presets + 4 non-outdoor presets (`gallery-museum-daylight`, `clean-product-studio`, `underwater-coral-reef`, `orbital-scifi-bay`), accessible via CLI flags (`--direction`, `--realism`, `--density`, `--life`, `--camera ground-level|eye-level|low-drone`) and the **`stageblock://art-directions`** MCP Resource.
- **License-Filtered Real-Photo References (`stageblock fetch-refs` / MCP `fetch_refs`):** Fetches CC0/PD/CC BY/CC BY-SA photographs from Wikimedia Commons with host pinning, magic-byte validation, `REJECTED.txt` filtering, `CREDITS.md`, and `OBSERVATIONS.md` — **strictly confined inside `.stageblock/` (default `.stageblock/refs/`)** and git-ignored so reference photos never leak into `public/`, `dist/`, or `src/`.
- **Anti-Slop Visual Diagnostics, Contact Sheets & `0.25x` Slow-Motion Strip (`stageblock inspect`):** Pure-`sharp` frame metrics (blank frame, flat bottom third with studio suppression, uniform green hue spread, clipping/crushing, oversaturation, ref drift, frozen slow-mo), dark-mode **`contact-sheet.png`** (shots grid + up to 12 refs + 8-frame `0.25x` slow-mo strip), `report.md`, and opt-in non-destructive `--history` run folders.
- **Outdoor Physical Lighting Upgrades (WebGL2 & WebGPU/TSL):** Shadow-masked backlit foliage translucency & sky-sheen clamping across all 5 `foliage.ts` builders (CSM-safe `RE_Direct` wrapper, default `on` with `shadowMaskedTranslucency: false` legacy toggle), `terrain.ts` `sunlitGround` grazing-specular suppression + `setSunDirection()`, `sky.ts` dual-color horizontal haze / analytic valley mist / dusk `setSunline()` / Blue Hour `t = 0.86` keyframe / `applyArtDirection()`, `stage.setTimeScale()`, and `createTslThinFoliageMaterial()` / `createTslSunlitGroundMaterial()` in `webgpu.ts`.
- **Expanded MCP v2 Server:** Now **24 tools** (adds `fetch_refs`) and **5 Resources** (adds `stageblock://art-directions`).

## What Was Added in v3.1

- **Vibe-Agnostic Scaffolding & World DNA Planner (`stageblock plan`):** `--world "<description>"` starts with a clean custom canvas (zero forced coastal/starter meshes) and auto-compiles `.stageblock/blueprint.json` with tailored blocks, selective visual-pipeline enable/disable lists, procedural PBR recipes, and anti-hallucination guardrails.
- **Parametric Architecture, CSG, Decals & Real Area Lights:** `architecture.ts` (walls with recessed openings/mullions, arches, staircases, fluted columns, pitched roofs, hanging pipes/cables, beveled boxes, pure-TS BSP CSG), `decals.ts` (8 procedural RGBA decal patterns + `DecalGeometry` projection), and `createAreaLight` (`RectAreaLight` + LTC tables + emissive panels in `rig.ts`).
- **Playable & Living Worlds:** Zero-WASM walkable FPS/TPS/Fly controller (`controller.ts`), declarative click/hover/proximity/key interaction triggers (`interact.ts`), deterministic rigid-body impulse physics (`physics.ts`), unified dynamic weather director (`weather.ts` — `clear`/`overcast`/`fog`/`rain`/`storm`/`snow` + lightning), and autonomous agents (`agents.ts` — A\* pathfinding, spline patrols/traffic, and single-draw-call 3D Reynolds boids).
- **Opt-In Rendering Realism & Massive Scale:** Seamless procedural PBR map synthesizer (`createProceduralPbrMaps`), steep POM `parallax` + rain `puddles` (`weathering.ts`), general-purpose `createPlanarReflector` + 3D SH3 indirect bounce GI (`createIrradianceProbeGrid`), `VolumetricFogPass`, `MotionBlurPass`, fused zero-extra-pass CAS `sharpen` + `anamorphic` glare, `createAutoLod`, and `createInstancedChunkCuller`.
- **Co-Editing, Self-Healing & Automated Regression Gates:** Interactive 3D gizmo overlay (`studio.ts` via `Ctrl+Shift+S` or `?studio=1`) with zero-reload SSE live hot-patch sync (`preview.ts` `/__stageblock/events`), autonomous self-healer (`stageblock fix` / MCP `auto_fix_scene`), and golden perceptual regression gate (`stageblock verify` / MCP `verify_scene`).
- **Zero-Friction Distribution:** Single-file standalone HTML export (`--format html`), drop-in React component export (`--format react`), consolidated `.glb` / static bundle export, instant `stageblock preview <file|dir>`, and shadcn-style community block installation (`stageblock add <block> --from <dir|url>`).

## Quick Start

Create a ready-to-run Vite + TypeScript + Three.js project in one command:

```bash
# Specific custom world (zero predefined starter meshes + auto World DNA blueprint):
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
# Compile a vibe-agnostic World DNA .stageblock/blueprint.json with art direction & dials
npx stageblock plan --world "misty pine valley at sunrise" --realism 7 --density 8 --life 7 --dir . --json

# Fetch license-filtered real-photo references strictly inside .stageblock/refs/
npx stageblock fetch-refs --from-blueprint .stageblock/blueprint.json --out .stageblock/refs --json

# Generate a seamless weathered PBR texture (auto: Nano Banana 3 / OpenAI / HTTP + semantic priors + global cache)
npx stageblock generate-pbr "weathered cedar planks with sun bleach" \
  --provider auto --name bench_wood --profile showcase --out public/assets --json

# Turn any local AI image into a seamless PBR material (color + normal + ARM)
npx stageblock pack-pbr --albedo ./raw/concrete.png --auto-height --delight --seam-mode toroidal --name concrete --out public/assets --json

# Fetch CC0 HDRIs, PBR scans, 3D models (Poly Haven / ambientCG / EZ-Tree), or real-world OSM + DEM GIS data
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch-geo --lat 47.6062 --lon -122.3321 --radius 200 --out public/assets/geo --name plaza --json

# Autonomously self-heal floating objects, overlaps, and clipped exposure (live URL or declarative spec)
npx stageblock fix --url http://localhost:4173/ --json
npx stageblock fix --spec ./scene.stageblock.json --write --json

# Run visual, anti-slop, contact-sheet, 0.25x motion-strip, G-buffer, and blueprint inspection at Retina 2x DPR (pass --studio for studio cyclorama scenes)
npx stageblock inspect --url http://localhost:4173/ --out .stageblock/inspect \
  --views hero,orbit-left,orbit-right,eye-level,closeup,sheet,depth,normals \
  --ref .stageblock/reference.png --refs-dir .stageblock/refs --motion-strip --contact-sheet \
  --blueprint .stageblock/blueprint.json --dpr 2 --json

# CI Visual & Audit Regression Gate (fails non-zero on SSIM, grounding, overlap, draw-call, or strict visual-slop regressions)
npx stageblock verify --url http://localhost:4173/ --golden .stageblock/golden-hero.png --min-ssim 0.92 --strict-visual --json

# Instant zero-config preview server (with live SSE hot-patch sync for Director Studio)
npx stageblock preview ./scene.stageblock.json --port 4180

# Keep Stage Kit blocks in sync, install community blocks, or repair project health
npx stageblock sync --dir . --json
npx stageblock add my-block --from https://example.com/blocks --dir . --json
npx stageblock doctor --dir . --fix --json

# Export as a static bundle, compiled .glb, single-file standalone .html, or React component (.tsx)
npx stageblock export . --format bundle --out ./dist-bundle --json
npx stageblock export . --format glb --spec ./scene.stageblock.json --out ./scene.glb --json
npx stageblock export . --format html --out ./dist/standalone.html --json
npx stageblock export . --format react --out ./src/StageblockScene.tsx --json

# Render a smooth 1080p MP4 video loop (synced with sequencer.ts camera/sky rails)
npx stageblock record --url http://localhost:4173/ --duration 12 --fps 30 --size 1920x1080 --loop-overlap 0.6 --out hero.mp4

# Start the stdio MCP v2 server (24 tools + 5 Resources + warm CDP bridge)
npx stageblock mcp
```

Open `/?studio=1` (or press `Ctrl+Shift+S`) for the 3D gizmo Director Studio overlay, `/?lens=studio` for the click-to-pick inspector, `/?lens=hud` for live FPS/GPU/grounding telemetry, `/?lens=sheet` for a multi-angle contact sheet, or `/?lens=depth|normals|albedo|roughness` for single-pass diagnostic G-buffers. The default `/` view stays **100% chrome-free**.

## Packages

- [`stageblock`](https://www.npmjs.com/package/stageblock) (`packages/cli/`): The CLI (`create`, `plan`, `fetch-refs`, `init`, `add`, `sync`, `doctor --fix`, `fix`, `verify`, `preview`, `export`, `cache`, `search`, `fetch`, `fetch-geo`, `generate-pbr`, `generate-model`, `pack-pbr`, `pack-card`, `compress-ktx2`, `ingest`, `ingest-splat`, `inspect`, `record`, `mcp`), MCP v2 server (24 tools + 5 Resources), anti-slop visual diagnostics & contact sheets, perceptual diff engine, warm CDP pool, SSE hot-patch preview server, and all **34 copy-in Stage Kit TypeScript blocks**.
- [`@stageblock/layout`](https://www.npmjs.com/package/@stageblock/layout) (`packages/layout/`): Spatial constraint engine with `createSurfaceIndex` (grid/DDA triangle acceleration), `place` & `embed` (with 5-point `footprint: 'corners'` slope grounding), `align`, `span`, `faceToward`, `distributeAlong`, Poisson-disk `scatter`, shadow frustum fitting, and collision-safe `createObstacleSafeOrbit`.
- [`skills/stageblock/SKILL.md`](skills/stageblock/SKILL.md): The Stageblock operating manual installed into projects via `--install-skill` (and served as `stageblock://skill` via MCP).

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

Released under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for MIT attribution of concepts and presets adapted from `StarKnightt/world-taste`.
