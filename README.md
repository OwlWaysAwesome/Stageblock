# Stageblock (v0.3.0)

Agent-native Three.js toolkit for studio-grade 3D scene construction, CC0 asset fetching and deterministic PBR/alpha card compilation, physically coupled lighting, semantic spatial layout, and single-shot multi-view verification.

## Packages

- `stageblock` (`packages/cli/`) — CLI (`stageblock init`, `add`, `fetch`, `pack-card`, `pack-pbr`, `ingest`) and copy-in Stage Kit registry (`registry/blocks/`)
- `@stageblock/layout` (`packages/layout/`) — Deterministic semantic placement (`place`, `align`, `span`, `embed`, `scatter`), shadow frustum fitting, and obstacle-safe OrbitControls
- `skills/stageblock/SKILL.md` — Agent operating manual installed via `stageblock init --install-skill`

## Quick Start

```bash
# Scaffold Stage Kit modules and configure Three.js Vite deduplication
npx stageblock init --dir . --install-skill
npx stageblock add --all --dir .

# Fetch real CC0 HDRIs, 1K WebP PBR texture sets, and Meshopt-decimated GLBs
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
npx stageblock fetch "boulder" --type model --max-tris 3000 --height 1.8 --out public/assets --json

# Or compile custom RGBA cards and albedo+height PBR pairs deterministically
npx stageblock pack-card ./raw/pine_bough.png --name pine_bough --out public/assets --json
npx stageblock pack-pbr --albedo ./raw/stone_albedo.png --height ./raw/stone_height.png --name stone --out public/assets --json
```

Inspect `?lens=sheet` in the browser and call `window.__stageblock.audit()` to verify exposure, geometry grounding, overlapping bounds, framing, and frame-time budgets in a single pass.

## Repository Layout

- `packages/cli/` — `stageblock` CLI implementation and tests
- `packages/layout/` — `@stageblock/layout` library and tests
- `registry/blocks/` — Copy-in Stage Kit TypeScript modules (`stage.ts`, `rig.ts`, `weathering.ts`, `water.ts`, `foliage.ts`, `lens.ts`, `index.ts`)
- `skills/stageblock/` — Agent skill definition
- `examples/smoke-test/` — Dual-preset (golden-hour + nocturnal) verification scene
- `gauntlet/` — Frozen 5-scene clean-room benchmark (`gauntlet/prompts.md`, `gauntlet/baseline/*`, `gauntlet/stagecraft/*`, `gauntlet/stagecraft-v2/*`, `gauntlet/SHOWDOWN_V2_RESULTS.md`)
- `starter/` — Pinned minimal Vite + TypeScript + Three.js starter template

## Workspace Commands

```bash
npm install
npm run build --workspaces
npm run test --workspaces
```
