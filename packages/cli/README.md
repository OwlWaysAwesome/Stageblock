# stageblock

CLI, asset pipeline, and copy-in Stage Kit registry for agent-native Three.js scenes.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/OwlWaysAwesome/Stageblock/blob/main/LICENSE)

## Install

```bash
npm install stageblock @stageblock/layout three
```

Or run directly with `npx`:

```bash
npx stageblock init --dir . --install-skill
npx stageblock add --all --dir .
```

## Commands

### `stageblock init` & `stageblock add`

Scaffolds copy-in Three.js Stage Kit TypeScript modules (`stage`, `rig`, `weathering`, `water`, `foliage`, `lens`, `index`) into `src/stageblock/`, writes `stageblock.json`, configures `resolve.dedupe: ['three']` in `vite.config.ts`, adds `"@stageblock/layout": "^0.3.0"` to `package.json` if absent, and optionally installs `.agents/skills/stageblock/SKILL.md`.

```bash
npx stageblock init --dir . --install-skill --json
npx stageblock add stage rig weathering foliage lens --dir . --json
```

### `stageblock fetch`

Fetches CC0 Poly Haven HDRIs, 1K/2K WebP PBR texture sets (`_diff.webp`, `_nor_gl.webp`, `_arm.webp`), and auto-decimated Meshopt `.glb` models within a configurable download budget (`--max-download-mb 40`, `--largest-mesh`, `--node <name>`).

```bash
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
npx stageblock fetch "boulder" --type model --max-tris 3000 --height 1.8 --largest-mesh --out public/assets --json
```

### `stageblock pack-card` & `stageblock pack-pbr`

Deterministic asset compilers for custom RGBA foliage/decal cutouts and seamless shadowless albedo + height PBR maps:

- `pack-card`: validates RGBA alpha, dilates opaque RGB outward into transparent pixels to prevent mipmap fringes, resizes cleanly, and writes cutout WebP + manifest (`alphaTest: 0.45`).
- `pack-pbr`: enforces Rec.709 grayscale height, runs 2-pass separable toroidal seam blending on albedo & height, synthesizes zero-DC-bias OpenGL tangent-space Scharr normals (`_nor_gl.webp`), and packs cavity AO + roughness + metalness into 4:4:4 `_arm.webp` drop-in compatible with `applySurfaceWeathering`.

```bash
npx stageblock pack-card ./raw/pine_bough.png --name pine_bough --out public/assets --json
npx stageblock pack-pbr --albedo ./raw/stone_albedo.png --height ./raw/stone_height.png --name stone --out public/assets --json
```

### `stageblock ingest`

Normalizes any local `.glb`/`.gltf` (`min.y = 0`, XZ centered, optional `--height <m>`), applies Meshopt decimation + WebP texture compression + PBR clamping, and emits a `.manifest.json`.

```bash
npx stageblock ingest ./raw/hero.glb --name hero --height 2.5 --max-tris 8000 --out public/assets --json
```

## Links

- Repository: [https://github.com/OwlWaysAwesome/Stageblock](https://github.com/OwlWaysAwesome/Stageblock)
- License: MIT
