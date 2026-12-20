# Stageblock (`v1.0`)

Stageblock is an agent-native Three.js toolkit (`three@0.174` through `three@latest`) for building photorealistic, 60 fps 3D environments, real-world GIS-grounded landmarks, architectural walkthroughs, and 1080p cinema loops — complete with a standard stdio MCP server (`stageblock mcp`), keyless OSM + DEM context (`fetch-geo` + `tiles.ts`), and an opt-in WebGPU + TSL forward path (`webgpu.ts`).

**Works best with Antigravity.** Stageblock pairs directly with Antigravity's skill system (`npx stageblock init --dir . --install-skill`), native image generation for single-image delit PBR textures and chroma-keyed cutouts, and visual browser verification via `?lens=sheet` and `window.__stageblock.audit()`.

## What Stageblock Gives You

- **3-tier asset pipeline (`stageblock` CLI):**
  - **Tier 1 (CC0 Scans):** Fetch Poly Haven HDRIs, 1K/2K WebP PBR texture sets, and Meshopt-decimated GLBs within configurable download budgets (`fetch`).
  - **Tier 2 (Delit AI Textures & Cutouts):** Turn a single flat, shadowless AI albedo into a pixel-locked, masonry-aligned WebP PBR set (`pack-pbr --auto-height --seam-mode masonry --max-kb`), and convert solid-background PNG/JPG cutouts into halo-free alpha cards (`pack-card --chroma-key #ff00ff`).
  - **Tier 3 (Opt-in Gaussian Splats):** Compress `.ply`, `.splat`, and `.spz` scans into compact Niantic `.spz` v2 assets (`ingest-splat`) that integrate with hardware depth testing and `stageblock doctor` budgets.
- **19 copy-in Stage Kit TypeScript modules (`src/stageblock/`):** Zero extra runtime dependencies beyond `three`. Includes WebGL2 MSAA post-processing, GTAO, Linear-HDR DOF, and 3D LUT optical grading (`stage.ts`), `MeshPhysicalMaterial` stylized/photoreal recipes (`materials.ts`), physical Rayleigh + Mie + Ozone skies with volumetric clouds (`sky.ts`), cascaded shadow maps (`csm.ts`), interior reflection probes (`probes.ts`), GPU instanced particles (`fx.ts`), procedural arches/moldings/CSG/trees (`geo.ts`), splatmap/spline-carved terrain (`terrain.ts`), real-world OSM + DEM + 3D Tiles context (`tiles.ts`), opt-in `three/webgpu` + TSL forward path (`webgpu.ts`), HDRI/stylized/studio lighting rigs (`rig.ts`), zero-pop portals (`portal.ts`), weathering (`weathering.ts`), spline rivers & waterfalls (`water.ts`), volumetric foliage (`foliage.ts`), manifest loaders (`assets.ts`), WebGL2 Gaussian Splats (`splats.ts`), and Director's Lens (`lens.ts`).
- **Stdio MCP Server (`stageblock mcp`):** Exposes 8 structured JSON-RPC 2.0 tools (`create_project`, `search_assets`, `generate_3d_model`, `compile_pbr`, `inspect_views`, `audit_scene`, `compare_reference`, `record_video`) returning typed `structuredContent` alongside inline rendered PNG screenshot blocks.
- **Real-World Geospatial & Photogrammetry Context (`fetch-geo` + `tiles.ts`):** Keyless OpenStreetMap building footprints/heights, roads, water, and Terrarium/Open-Elevation DEM terrain out of the box, with optional `GOOGLE_3D_TILES_API_KEY` / `CESIUM_ION_TOKEN` probing and automatic keyless OSM + DEM fallback.
- **Opt-In WebGPU + TSL Forward Path (`webgpu.ts`):** Runtime `detectWebGpuCapability()`, `createForwardStage()` (WebGL2 default; opt-in `?renderer=webgpu` or `preferWebGpu: true`), `createTslPbrMaterial()`, and `attachWebGpuDirectorApi()` alongside zero-regression WebGL2 Stage Kit modules.
- **Deterministic spatial layout (`@stageblock/layout`):** Semantic placement helpers (`place`, `align`, `span`, `embed`, `scatter`), tight directional shadow frustum fitting, and obstacle/ceiling-safe `OrbitControls`.
- **Autonomous multi-angle inspection & cinema export:** Scaffold a full project in one step (`stageblock create --template stylized --profile showcase`), capture 6 angles + side-by-side reference comparison (`stageblock inspect --ref .stageblock/reference.png`), audit quality-profile budgets (`web: 4 MB`, `showcase: 20 MB`, `cinema: 60 MB`) with `stageblock doctor`, enforce the 10-dimension `>= 9/10` Art-Director loop in `SKILL.md`, and render deterministic broadcast-safe 1080p H.264 High MP4 loops with `stageblock record`.

## Quick Start (`npx`)

From any Vite + TypeScript + Three.js project:

```bash
# One-command fresh project with all 19 Stage Kit modules + SKILL.md + Vite dedupe
npx stageblock create ./my-world --template stylized --profile showcase

# Or initialize inside an existing Vite + TypeScript + Three.js project
npx stageblock init --dir . --profile showcase --install-skill
npx stageblock add --all --dir .
npm install three

# Tier 1: Fetch CC0 HDRIs, 1K WebP PBR maps, and Meshopt-decimated GLBs from Poly Haven
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
npx stageblock fetch "boulder" --type model --max-tris 3000 --height 1.8 --largest-mesh --out public/assets --json

# Tier 2: Compile solid-background AI cutouts (--chroma-key) and single-image delit PBR (--auto-height + masonry + max-kb)
npx stageblock pack-card ./raw/fern_magenta.jpg --chroma-key #ff00ff --name fern_card --out public/assets --json
npx stageblock pack-pbr --albedo ./raw/red_sandstone.png --auto-height --name sandstone --seam-mode masonry --max-kb 350 --out public/assets --json

# Tier 3 (opt-in): Ingest static photogrammetry scans (.ply/.splat/.spz) into compact Niantic .spz v2
npx stageblock ingest-splat ./raw/statue.ply --name statue --height 2.4 --max-splats 120000 --max-kb 1200 --out public/assets --json

# Fetch real-world OSM buildings + DEM elevation terrain into a self-contained .geo.json manifest
npx stageblock fetch-geo --lat 47.6062 --lon -122.3321 --radius 200 --out public/assets/geo --name civic_plaza --json

# Start the stdio MCP server (8 tools with structured JSON + inline PNG screenshots)
npx stageblock mcp

# Verify Vite dedupe, synced Stage Kit blocks, manifest integrity, and profile asset budget
npx stageblock doctor --dir . --json

# Capture 6 multi-angle views + side-by-side reference comparison + audit() JSON + console errors
npx stageblock inspect --url http://localhost:4173/ --out .stageblock/inspect --ref .stageblock/reference.png --json

# Render deterministic broadcast-safe 1080p H.264 High video (with optional seamless loop & audio)
npx stageblock record --url http://localhost:4173/ --duration 12 --fps 30 --size 1920x1080 --loop-overlap 0.6 --out hero.mp4
```

Load any emitted `*.manifest.json` in one line via `./stageblock/assets` (`loadPbrMaterial`, `loadFoliageCard`, `loadModel`, `resolveHdriUrl`), `./stageblock/foliage` (`loadVolumetricFoliage`), or `./stageblock/splats` (`loadSplat`). Open `?lens=sheet` in the browser and run `window.__stageblock.audit()` to verify exposure, geometry grounding, overlapping bounds, framing, and frame-time budgets in a single pass.

## Published Packages

- [`stageblock`](https://www.npmjs.com/package/stageblock) ([packages/cli/](packages/cli/)): CLI (`init`, `add`, `doctor`, `fetch`, `pack-card`, `pack-pbr`, `ingest`, `ingest-splat`, `record`) and bundled copy-in Stage Kit registry ([registry/blocks/](registry/blocks/))
- [`@stageblock/layout`](https://www.npmjs.com/package/@stageblock/layout) ([packages/layout/](packages/layout/)): Deterministic semantic placement (`place`, `align`, `span`, `embed`, `scatter`), shadow frustum fitting, and obstacle/ceiling-safe OrbitControls
- [skills/stageblock/SKILL.md](skills/stageblock/SKILL.md): Agent operating manual installed via `npx stageblock init --install-skill`
- [apps/showcase/](apps/showcase/): Interactive 5-scene side-by-side showdown viewer (`Compare`, `Live 3D`, `Contact Sheet`)

## Local Clone & Monorepo Development

```bash
git clone https://github.com/OwlWaysAwesome/Stageblock.git
cd Stageblock

# Install dependencies, build both packages, and run fast offline unit/integration tests
npm install
npm run build
npm test

# Verify Three.js compatibility against both pinned 0.174.0 and three@latest
npm run test:three-compat

# Optional: run live Poly Haven API integration tests
npm run test:live

# Bundle all 10 frozen showdown scenes + 15 WebP stills and launch the interactive showcase
npm run bundle:demos
npm run showcase:dev
```

## Repository Layout

- `packages/cli/`: `stageblock` CLI (`mcp`, `fetch-geo`, `create`, `init`, `add`, `search`, `fetch`, `generate-model`, `ingest`, `ingest-splat`, `pack-card`, `pack-pbr`, `compress-ktx2`, `doctor`, `inspect`, `record`) and bundled copy-in Stage Kit registry ([registry/blocks/](registry/blocks/))
- `packages/layout/`: `@stageblock/layout` spatial engine (`anchor: 'origin'`, `boundsShape: 'cylinder'`, `excludeFromGtao`, `maxCeilingY` orbit) and tests
- `registry/blocks/`: 19 copy-in Stage Kit TypeScript modules (`stage.ts`, `rig.ts`, `sky.ts`, `csm.ts`, `probes.ts`, `terrain.ts`, `tiles.ts`, `fx.ts`, `geo.ts`, `portal.ts`, `weathering.ts`, `water.ts`, `foliage.ts`, `assets.ts`, `materials.ts`, `splats.ts`, `lens.ts`, `webgpu.ts`, `index.ts`)
- `skills/stageblock/`: Agent skill definition
- `apps/showcase/` & `scripts/bundle-demos.mjs`: Static deploy-ready launch showcase (v1.0 Geo + WebGPU, v0.9 Living World, 5-scene showdown) and demo bundler
- `examples/geo-showcase/`: v1.0 Real-World GIS (`tiles.ts`) + opt-in WebGPU/TSL (`?renderer=webgpu`) Civic Plaza showcase
- `examples/smoke-test/`: Multi-preset verification scenes (`golden-hour`, `nocturnal`, `gallery`, long-range `monument`, walkable `portal`, and Tier 3 `splat`)
- `gauntlet/`: Frozen 5-scene clean-room benchmark (`gauntlet/prompts.md`, `gauntlet/baseline/*`, `gauntlet/stagecraft/*`, `gauntlet/stagecraft-v2/*`, `gauntlet/SHOWDOWN_V2_RESULTS.md`)
- `starter/`: Pinned minimal Vite + TypeScript + Three.js starter template

## License

Released under the [MIT License](LICENSE).
