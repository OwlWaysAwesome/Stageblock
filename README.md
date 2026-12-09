# Stageblock (`v0.3.0`)

Agent-native Three.js toolkit for studio-grade 3D scene construction, CC0 asset fetching and deterministic PBR/alpha card compilation, physically coupled lighting, semantic spatial layout, and single-shot multi-view verification.

## Quick Start (`npx`)

From any Vite + TypeScript + Three.js project:

```bash
# Scaffold Stage Kit modules into src/stageblock/, install SKILL.md, add @stageblock/layout, and configure Vite Three.js dedupe
npx stageblock init --dir . --install-skill
npx stageblock add --all --dir .
npm install three

# Tier 1: Fetch CC0 HDRIs, 1K WebP PBR maps, and Meshopt-decimated GLBs from Poly Haven
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
npx stageblock fetch "boulder" --type model --max-tris 3000 --height 1.8 --largest-mesh --out public/assets --json

# Tier 2: Compile custom RGBA foliage/decal cutouts and shadowless albedo+height PBR pairs deterministically
npx stageblock pack-card ./raw/pine_bough.png --name pine_bough --out public/assets --json
npx stageblock pack-pbr --albedo ./raw/stone_albedo.png --height ./raw/stone_height.png --name stone --out public/assets --json
```

Inspect `?lens=sheet` in the browser and run `window.__stageblock.audit()` to verify exposure, geometry grounding, overlapping bounds, framing, and frame-time budgets in one pass.

## Published Packages

- [`stageblock`](https://www.npmjs.com/package/stageblock) ([packages/cli/](packages/cli/)) — CLI (`init`, `add`, `fetch`, `pack-card`, `pack-pbr`, `ingest`) and bundled copy-in Stage Kit registry ([registry/blocks/](registry/blocks/))
- [`@stageblock/layout`](https://www.npmjs.com/package/@stageblock/layout) ([packages/layout/](packages/layout/)) — Deterministic semantic placement (`place`, `align`, `span`, `embed`, `scatter`), shadow frustum fitting, and obstacle-safe OrbitControls
- [skills/stageblock/SKILL.md](skills/stageblock/SKILL.md) — Agent operating manual installed via `npx stageblock init --install-skill`
- [apps/showcase/](apps/showcase/) — Interactive 5-scene side-by-side showdown viewer (`Compare`, `Live 3D`, `Contact Sheet`)

## Local Clone & Monorepo Development

```bash
git clone https://github.com/OwlWaysAwesome/Stageblock.git
cd Stageblock

# Install dependencies, build both packages, and run all 33 unit/integration tests
npm install
npm run build --workspaces
npm run test --workspaces

# Bundle all 10 frozen showdown scenes + 15 WebP stills and launch the interactive showcase
npm run bundle:demos
npm run showcase:dev
```

## Repository Layout

- `packages/cli/` — `stageblock` CLI, Poly Haven client, glTF/GLB Meshopt ingest, and `pack-card` / `pack-pbr` compilers
- `packages/layout/` — `@stageblock/layout` spatial engine and tests
- `registry/blocks/` — Copy-in Stage Kit TypeScript modules (`stage.ts`, `rig.ts`, `weathering.ts`, `water.ts`, `foliage.ts`, `lens.ts`, `index.ts`)
- `skills/stageblock/` — Agent skill definition
- `apps/showcase/` & `scripts/bundle-demos.mjs` — Static deploy-ready launch showcase and demo bundler
- `examples/smoke-test/` — Dual-preset (`golden-hour` + `nocturnal-neon`) verification scene
- `gauntlet/` — Frozen 5-scene clean-room benchmark (`gauntlet/prompts.md`, `gauntlet/baseline/*`, `gauntlet/stagecraft/*`, `gauntlet/stagecraft-v2/*`, `gauntlet/SHOWDOWN_V2_RESULTS.md`)
- `starter/` — Pinned minimal Vite + TypeScript + Three.js starter template

## License

Released under the [MIT License](LICENSE).
