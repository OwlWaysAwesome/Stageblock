# stageblock

CLI, asset pipeline, manifest-driven 11-block Stage Kit registry (`three@0.174`..`three@latest`), project health checker, Tier 3 Gaussian Splat compiler, and headless 1080p cinema recorder for agent-native Three.js scenes (`v0.6.0`).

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

### `stageblock init` & `stageblock add`

Scaffolds copy-in Three.js Stage Kit TypeScript modules (`stage`, `rig`, `sky`, `portal`, `weathering`, `water`, `foliage`, `assets`, `splats`, `lens`, `index`) into `src/stageblock/`, writes `stageblock.json`, configures `resolve.dedupe: ['three']` in `vite.config.{ts,mts,js,mjs}`, adds `"@stageblock/layout": "^0.6.0"` to `package.json` if absent, and optionally installs `.agents/skills/stageblock/SKILL.md`. Running `stageblock add assets` automatically includes its block dependencies (`weathering`, `foliage`).

### `stageblock doctor`

Audits `stageblock.json` version sync, `package.json` dependencies (`three`, `@stageblock/layout`), Vite `resolve.dedupe`, Stage Kit block drift, and all `public/assets/**/*.manifest.json` files against the 4 MB asset budget.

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
