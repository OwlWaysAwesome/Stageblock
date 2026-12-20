# stageblock

CLI, asset pipeline, manifest-driven 19-block Stage Kit registry (`three@0.174`..`three@latest`), project scaffolder (`create`), stdio MCP server (`mcp`), real-world GIS context loader (`fetch-geo` + `tiles.ts`), opt-in WebGPU/TSL path (`webgpu.ts`), multi-angle visual inspector (`inspect`), quality-profile health checker (`doctor`), 3D model generator (`generate-model`), KTX2 compressor (`compress-ktx2`), Tier 3 Gaussian Splat compiler, and headless 1080p cinema recorder for agent-native Three.js scenes (`v1.0.0`).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/OwlWaysAwesome/Stageblock/blob/main/LICENSE)

## Install

```bash
npm install stageblock @stageblock/layout three
```

Or run directly with `npx`:

```bash
npx stageblock init --dir . --install-skill
npx stageblock add --all --dir .
npx stageblock doctor --dir . --json
```

## Commands

### `stageblock create`, `init`, & `add`

- `stageblock create <dir> [--template minimal|stylized|architectural] [--profile web|showcase|cinema]`: scaffolds a complete ready-to-run Vite + Three.js + Stageblock project with all 19 Stage Kit modules (`stage`, `rig`, `sky`, `portal`, `weathering`, `water`, `foliage`, `assets`, `materials`, `splats`, `lens`, `geo`, `csm`, `probes`, `terrain`, `fx`, `tiles`, `webgpu`, `index`), Vite `resolve.dedupe: ['three']`, and `SKILL.md`.
- `stageblock init` / `add`: initializes an existing Vite project, writes `stageblock.json` (`profile`), adds `"@stageblock/layout": "^1.0.0"`, and installs selected or `--all` blocks.

### `stageblock mcp`

Runs a standard stdio JSON-RPC 2.0 MCP server exposing 8 typed tools (`create_project`, `search_assets`, `generate_3d_model`, `compile_pbr`, `inspect_views`, `audit_scene`, `compare_reference`, `record_video`), returning structured JSON alongside inline rendered PNG/WebP screenshot blocks.

### `stageblock fetch-geo`

Fetches keyless OpenStreetMap building footprints/heights, roads, water, and Terrarium/Open-Elevation DEM elevation terrain into a self-contained `.geo.json` manifest loadable via `tiles.ts` (`loadGeoContext` / `createGeoContext`). Supports optional `GOOGLE_3D_TILES_API_KEY` and `CESIUM_ION_TOKEN` probing with clean keyless OSM + DEM fallback.

### `stageblock generate-model` & `stageblock compress-ktx2`

- `generate-model`: generates hero 3D models via configured providers (Meshy, Tripo, Hunyuan3D) and passes results directly through `ingest`.
- `compress-ktx2`: compresses PBR/texture assets to GPU-ready KTX2 using the bundled Basis transcoder (`public/basis/`).

### `stageblock inspect`

Captures 6 standardized camera angles (`hero`, `orbit-left`, `orbit-right`, `eye-level`, `closeup`, `sheet`) via headless Playwright / Chrome CDP, runs `window.__stageblock.audit()`, collects console/page errors, optionally builds a side-by-side `compare.png` (`--ref <image>`), and emits `inspection.json` with the 10-dimension critique rubric.

### `stageblock doctor`

Audits `stageblock.json` version/profile sync, `package.json` dependencies (`three`, `@stageblock/layout`), Vite `resolve.dedupe`, Stage Kit block drift, and all `public/assets/**/*.manifest.json` files against the selected quality profile budget (`web: 4 MB`, `showcase: 20 MB`, `cinema: 60 MB`).

### `stageblock fetch`

Fetches CC0 Poly Haven HDRIs, 1K/2K WebP PBR texture sets (`_diff.webp`, `_nor_gl.webp`, `_arm.webp`), and auto-decimated Meshopt `.glb` models within a configurable download budget (`--max-download-mb 40`, `--largest-mesh`, `--node <name>`, `--unlock-border`). Applies negative-tag penalties and head-material matching so clean metallic/concrete queries never fall back to rusty or patterned textures.

### `stageblock pack-card` & `stageblock pack-pbr`

Deterministic asset compilers for custom RGBA foliage/decal cutouts and seamless shadowless albedo + height PBR maps:

- `pack-card`: validates RGBA alpha — or keys solid-background AI cutouts via `--chroma-key <hex>` (e.g. `#ff00ff`) with spill suppression and alpha feathering — dilates opaque RGB outward into transparent pixels, resizes cleanly, and writes cutout WebP + manifest (`alphaTest: 0.45`) loadable via `loadFoliageCard()`.
- `pack-pbr`: supports `--auto-height` (pixel-locked multi-band height derivation from a single flat shadowless orthographic albedo, eliminating AI pixel drift), `--seam-mode toroidal|masonry|none` (mortar-aligned rolling avoids splitting brick/stone courses), and `--max-kb <n>` (auto-steps WebP quality/size to stay under budget), emitting zero-DC-bias Scharr `_nor_gl.webp` + `_arm.webp` drop-in compatible with `loadPbrMaterial()` and `loadVolumetricFoliage()`.

```bash
npx stageblock pack-card ./raw/fern_magenta.jpg --chroma-key #ff00ff --name fern_card --out public/assets --json
npx stageblock pack-pbr --albedo ./raw/red_sandstone.png --auto-height --name stone --seam-mode masonry --max-kb 350 --out public/assets --json
```

### `stageblock ingest` & `stageblock ingest-splat`

- `ingest`: normalizes any local `.glb`/`.gltf` (`min.y = 0`, XZ centered, optional `--height <m>`), applies Meshopt decimation (`lockBorder: true` by default; pass `--unlock-border` to relax border locking) + WebP texture compression + PBR clamping, and emits a `.manifest.json` loadable via `loadModel()`.
- `ingest-splat`: compiles static Gaussian Splat scans (`.ply`, `.splat`, `.spz`) into compact open-standard Niantic `.spz` v2 + manifest with floater pruning (`--min-alpha`), importance capping (`--max-splats`), height/ground normalization, and `--max-kb` budget stepping, loadable via `loadSplat()` in `splats.ts`.

### `stageblock record`

Streams deterministic `stage.renderFrame(timeSec)` PNG frames from Playwright / Chrome CDP directly into FFmpeg encoded with broadcast/social-safe H.264 High (`yuv420p`, `bt709`, `tv`, `-crf 18 -maxrate 16M -bufsize 32M -movflags +faststart`), with optional seamless `--loop-overlap <sec>` and `--audio <file>`.

```bash
npx stageblock record --url http://localhost:4173/ --duration 12 --fps 30 --size 1920x1080 --loop-overlap 0.6 --out hero.mp4
```

## Links

- Repository: [https://github.com/OwlWaysAwesome/Stageblock](https://github.com/OwlWaysAwesome/Stageblock)
- License: MIT
