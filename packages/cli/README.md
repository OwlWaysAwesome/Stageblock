# stageblock

The Stageblock CLI, MCP server, asset pipeline, and 19 copy-in Stage Kit modules for building realistic, 60 FPS Three.js 3D worlds (`v2.0.0`, works with `three@0.174` through `three@latest`).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/OwlWaysAwesome/Stageblock/blob/main/LICENSE)

## Install

```bash
npm install stageblock @stageblock/layout three
```

Or run directly with `npx`:

```bash
npx stageblock create ./my-world --template stylized --profile showcase
```

## Main Commands

- `stageblock create <dir>`: Creates a ready-to-run Vite + Three.js + Stageblock project with all 19 Stage Kit modules and `SKILL.md`.
- `stageblock init` / `stageblock add --all`: Adds Stageblock and the 19 Stage Kit blocks to an existing Vite project.
- `stageblock generate-pbr "<prompt>"`: Generates a seamless, weathered PBR texture set using Nano Banana 3 (`gemini-nano-banana-3`, with automatic fallback to earlier Nano Banana models) and compiles it through `pack-pbr`. Returns a clean shader fallback notice when no image model is available.
- `stageblock fetch "<query>" --source eztree|polyhaven|ambientcg|sketchfab|smithsonian`: Fetches realistic 3D trees and bushes offline from `eztree.dev` (15 species presets, MIT license), plus CC0 HDRIs, PBR textures, and 3D models.
- `stageblock pack-pbr` / `stageblock pack-card`: Turns local AI images into seamless PBR maps (`--auto-height --delight --seam-mode toroidal`) or clean alpha-cutout cards (`--chroma-key`).
- `stageblock ingest` / `stageblock ingest-splat` / `stageblock compress-ktx2`: Normalizes, grounds, and Meshopt/KTX2-compresses GLB models and Gaussian Splat scans.
- `stageblock fetch-geo`: Downloads keyless OpenStreetMap buildings, roads, water, and terrain elevation into a ready-to-load `.geo.json` manifest.
- `stageblock inspect`: Captures 6 angles at Retina 2x DPR, runs spatial/exposure/anti-plastic/FPS audits, and builds a side-by-side reference comparison image.
- `stageblock doctor`: Verifies project setup, synced blocks, manifests, and quality profile asset budgets (`web: 4 MB`, `showcase: 20 MB`, `cinema: 60 MB`).
- `stageblock record`: Renders deterministic 1080p H.264 MP4 video loops.
- `stageblock mcp`: Runs the stdio MCP server exposing 9 typed tools for AI agents.

## Links

- Repository: [https://github.com/OwlWaysAwesome/Stageblock](https://github.com/OwlWaysAwesome/Stageblock)
- License: MIT
