# stageblock

CLI, asset pipeline, manifest-driven runtime registry, and project health checker for agent-native Three.js scenes (`v0.4.0`).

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

Scaffolds copy-in Three.js Stage Kit TypeScript modules (`stage`, `rig`, `weathering`, `water`, `foliage`, `assets`, `lens`, `index`) into `src/stageblock/`, writes `stageblock.json`, configures `resolve.dedupe: ['three']` in `vite.config.{ts,mts,js,mjs}`, adds `"@stageblock/layout": "^0.4.0"` to `package.json` if absent, and optionally installs `.agents/skills/stageblock/SKILL.md`. Running `stageblock add assets` automatically includes its block dependencies (`weathering`, `foliage`).

```bash
npx stageblock init --dir . --install-skill --json
npx stageblock add stage rig assets lens --dir . --json
```

### `stageblock doctor`

Audits `stageblock.json` version sync, `package.json` dependencies (`three`, `@stageblock/layout`), Vite `resolve.dedupe`, Stage Kit block drift, and all `public/assets/**/*.manifest.json` files against the 4 MB asset budget.

```bash
npx stageblock doctor --dir . --max-assets-mb 4 --json
```

### `stageblock fetch`

Fetches CC0 Poly Haven HDRIs, 1K/2K WebP PBR texture sets (`_diff.webp`, `_nor_gl.webp`, `_arm.webp`), and auto-decimated Meshopt `.glb` models within a configurable download budget (`--max-download-mb 40`, `--largest-mesh`, `--node <name>`, `--unlock-border`). Applies negative-tag penalties and head-material matching so clean metallic/concrete queries never fall back to rusty or patterned textures.

```bash
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
npx stageblock fetch "boulder" --type model --max-tris 3000 --height 1.8 --largest-mesh --out public/assets --json
```

### `stageblock pack-card` & `stageblock pack-pbr`

Deterministic asset compilers for custom RGBA foliage/decal cutouts and seamless shadowless albedo + height PBR maps:

- `pack-card`: validates RGBA alpha, dilates opaque RGB outward into transparent pixels to prevent mipmap fringes, resizes cleanly, and writes cutout WebP + manifest (`alphaTest: 0.45`) loadable via `loadFoliageCard()`.
- `pack-pbr`: enforces Rec.709 grayscale height, runs 2-pass separable toroidal seam blending on albedo & height, synthesizes zero-DC-bias OpenGL tangent-space Scharr normals (`_nor_gl.webp`), and packs cavity AO + roughness + metalness into 4:4:4 `_arm.webp` drop-in compatible with `loadPbrMaterial()` and `applySurfaceWeathering()`.

```bash
npx stageblock pack-card ./raw/pine_bough.png --name pine_bough --out public/assets --json
npx stageblock pack-pbr --albedo ./raw/stone_albedo.png --height ./raw/stone_height.png --name stone --out public/assets --json
```

### `stageblock ingest`

Normalizes any local `.glb`/`.gltf` (`min.y = 0`, XZ centered, optional `--height <m>`), applies Meshopt decimation (`lockBorder: true` by default; pass `--unlock-border` to relax border locking on open-border scans) + WebP texture compression + PBR clamping, and emits a `.manifest.json` loadable via `loadModel()`.

```bash
npx stageblock ingest ./raw/hero.glb --name hero --height 2.5 --max-tris 8000 --out public/assets --json
```

## Links

- Repository: [https://github.com/OwlWaysAwesome/Stageblock](https://github.com/OwlWaysAwesome/Stageblock)
- License: MIT
