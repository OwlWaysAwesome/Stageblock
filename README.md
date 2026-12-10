# Stageblock (`v0.6.0`)

Stageblock is an agent-native Three.js toolkit (`three@0.174` through `three@latest`) for building photorealistic, 60 fps 3D environments, architectural walkthroughs, and 1080p cinema loops without hand-rolling shaders, asset optimization scripts, or blind guess-and-check layouts.

**Works best with Antigravity.** Stageblock pairs directly with Antigravity's skill system (`npx stageblock init --dir . --install-skill`), native image generation for single-image delit PBR textures and chroma-keyed cutouts, and visual browser verification via `?lens=sheet` and `window.__stageblock.audit()`.

## What Stageblock Gives You

- **3-tier asset pipeline (`stageblock` CLI):**
  - **Tier 1 (CC0 Scans):** Fetch Poly Haven HDRIs, 1K/2K WebP PBR texture sets, and Meshopt-decimated GLBs within configurable download budgets (`fetch`).
  - **Tier 2 (Delit AI Textures & Cutouts):** Turn a single flat, shadowless AI albedo into a pixel-locked, masonry-aligned WebP PBR set (`pack-pbr --auto-height --seam-mode masonry --max-kb`), and convert solid-background PNG/JPG cutouts into halo-free alpha cards (`pack-card --chroma-key #ff00ff`).
  - **Tier 3 (Opt-in Gaussian Splats):** Compress `.ply`, `.splat`, and `.spz` scans into compact Niantic `.spz` v2 assets (`ingest-splat`) that integrate with hardware depth testing and `stageblock doctor` budgets.
- **11 copy-in Stage Kit TypeScript modules (`src/stageblock/`):** Zero extra runtime dependencies beyond `three`. Includes version-safe post-processing and GTAO (`stage.ts`), physical Rayleigh + Mie + Ozone time-of-day skies (`sky.ts`), HDRI/procedural lighting (`rig.ts`), zero-pop walkable exterior-to-interior portals (`portal.ts`), long-range masonry weathering and cavity AO (`weathering.ts`), custom multi-basin reflective pools (`water.ts`), volumetric backlit foliage (`foliage.ts`), manifest loaders (`assets.ts`), WebGL2 Gaussian Splats (`splats.ts`), and Director's Lens (`lens.ts`).
- **Deterministic spatial layout (`@stageblock/layout`):** Semantic placement helpers (`place`, `align`, `span`, `embed`, `scatter`), tight directional shadow frustum fitting, and obstacle/ceiling-safe `OrbitControls`.
- **Closed-loop visual verification & cinema export:** Inspect any scene with `?lens=sheet` (Hero, Clay, Top/Front/Side orthographic views, and live HUD), run `window.__stageblock.audit()` for automated exposure/grounding/overlap/FPS checks, audit project health with `stageblock doctor`, and render deterministic broadcast-safe 1080p H.264 High MP4 loops with `stageblock record`.

## Quick Start (`npx`)

From any Vite + TypeScript + Three.js project:

```bash
# Scaffold all 11 Stage Kit modules into src/stageblock/, install SKILL.md for Antigravity,
# add @stageblock/layout, and configure Vite Three.js dedupe
npx stageblock init --dir . --install-skill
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

# Verify Vite dedupe, synced Stage Kit blocks, manifest integrity, and 4 MB asset budget
npx stageblock doctor --dir . --json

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

- `packages/cli/`: `stageblock` CLI, Poly Haven client, glTF/GLB Meshopt ingest (`--unlock-border`), `pack-card` (`--chroma-key`), `pack-pbr` (`--auto-height`, `--seam-mode`, `--max-kb`), `ingest-splat` (`.ply`/`.splat`/`.spz` -> `.spz` v2), `doctor`, and headless CDP -> FFmpeg `record`
- `packages/layout/`: `@stageblock/layout` spatial engine (`anchor: 'origin'`, `boundsShape: 'cylinder'`, `excludeFromGtao`, `maxCeilingY` orbit) and tests
- `registry/blocks/`: 11 copy-in Stage Kit TypeScript modules (`stage.ts`, `rig.ts`, `sky.ts`, `portal.ts`, `weathering.ts`, `water.ts`, `foliage.ts`, `assets.ts`, `splats.ts`, `lens.ts`, `index.ts`)
- `skills/stageblock/`: Agent skill definition
- `apps/showcase/` & `scripts/bundle-demos.mjs`: Static deploy-ready launch showcase and demo bundler
- `examples/smoke-test/`: Multi-preset verification scenes (`golden-hour`, `nocturnal`, `gallery`, long-range `monument`, walkable `portal`, and Tier 3 `splat`)
- `gauntlet/`: Frozen 5-scene clean-room benchmark (`gauntlet/prompts.md`, `gauntlet/baseline/*`, `gauntlet/stagecraft/*`, `gauntlet/stagecraft-v2/*`, `gauntlet/SHOWDOWN_V2_RESULTS.md`)
- `starter/`: Pinned minimal Vite + TypeScript + Three.js starter template

## License

Released under the [MIT License](LICENSE).
