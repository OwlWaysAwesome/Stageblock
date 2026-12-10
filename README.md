# Stageblock (`v0.6.0`)

Agent-native Three.js toolkit (`three@0.174` through `three@latest`) for studio-grade 3D architectural scenes: CC0 asset fetching, single-image delit AI PBR (`--auto-height`) & chroma-keyed card compilation (`--chroma-key`), opt-in compressed Tier 3 Gaussian Splats (`.spz`/`.splat`), manifest-driven runtime loading, physical time-of-day skies & walkable interior portals, long-range weathering & volumetric PBR foliage, custom multi-basin reflective water, single-shot multi-view verification, and deterministic 1080p H.264 cinema video recording.

## Quick Start (`npx`)

From any Vite + TypeScript + Three.js project:

```bash
# Scaffold all 11 Stage Kit modules into src/stageblock/, install SKILL.md, add @stageblock/layout, and configure Vite Three.js dedupe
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

Load any emitted `*.manifest.json` in one line via `./stageblock/assets` (`loadPbrMaterial`, `loadFoliageCard`, `loadModel`, `resolveHdriUrl`) or `./stageblock/foliage` (`loadVolumetricFoliage`), inspect `?lens=sheet` in the browser, and run `window.__stageblock.audit()` to verify exposure, geometry grounding, overlapping bounds, framing, and frame-time budgets in one pass.

## Published Packages

- [`stageblock`](https://www.npmjs.com/package/stageblock) ([packages/cli/](packages/cli/)) — CLI (`init`, `add`, `doctor`, `fetch`, `pack-card`, `pack-pbr`, `ingest`, `ingest-splat`, `record`) and bundled copy-in Stage Kit registry ([registry/blocks/](registry/blocks/))
- [`@stageblock/layout`](https://www.npmjs.com/package/@stageblock/layout) ([packages/layout/](packages/layout/)) — Deterministic semantic placement (`place`, `align`, `span`, `embed`, `scatter`), shadow frustum fitting, and obstacle/ceiling-safe OrbitControls
- [skills/stageblock/SKILL.md](skills/stageblock/SKILL.md) — Agent operating manual installed via `npx stageblock init --install-skill`
- [apps/showcase/](apps/showcase/) — Interactive 5-scene side-by-side showdown viewer (`Compare`, `Live 3D`, `Contact Sheet`)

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

- `packages/cli/` — `stageblock` CLI, Poly Haven client, glTF/GLB Meshopt ingest (`--unlock-border`), `pack-card` (`--chroma-key`), `pack-pbr` (`--auto-height`, `--seam-mode`, `--max-kb`), `ingest-splat` (`.ply`/`.splat`/`.spz` → `.spz` v2), `doctor`, and headless CDP → FFmpeg `record`
- `packages/layout/` — `@stageblock/layout` spatial engine (`anchor: 'origin'`, `boundsShape: 'cylinder'`, `excludeFromGtao`, `maxCeilingY` orbit) and tests
- `registry/blocks/` — 11 copy-in Stage Kit TypeScript modules (`stage.ts`, `rig.ts`, `sky.ts`, `portal.ts`, `weathering.ts`, `water.ts`, `foliage.ts`, `assets.ts`, `splats.ts`, `lens.ts`, `index.ts`)
- `skills/stageblock/` — Agent skill definition
- `apps/showcase/` & `scripts/bundle-demos.mjs` — Static deploy-ready launch showcase and demo bundler
- `examples/smoke-test/` — Multi-preset verification scenes (`golden-hour`, `nocturnal`, `gallery`, long-range `monument`, walkable `portal`, and Tier 3 `splat`)
- `gauntlet/` — Frozen 5-scene clean-room benchmark (`gauntlet/prompts.md`, `gauntlet/baseline/*`, `gauntlet/stagecraft/*`, `gauntlet/stagecraft-v2/*`, `gauntlet/SHOWDOWN_V2_RESULTS.md`)
- `starter/` — Pinned minimal Vite + TypeScript + Three.js starter template

## License

Released under the [MIT License](LICENSE).
