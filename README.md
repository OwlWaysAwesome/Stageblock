# Stageblock (v2.0)

Stageblock is a Three.js toolkit for building realistic, smooth 60 FPS 3D worlds, architectural scenes, and real-world places in the browser. It works great on its own from the command line, and it works even better when paired with AI coding agents like Antigravity.

Instead of giving you raw primitives that look flat and plastic, Stageblock handles the hard parts out of the box: cinematic game-engine lighting, Nano Banana 3 PBR textures, realistic 3D trees from EZ-Tree, sculpted rocks, animated grass, fast Retina rendering, and automated visual checks.

## What You Get in v2.0

- **Cinematic game-engine lighting out of the box:** Every scene starts with physical sky lighting, an automatic cool sky-bounce fill light, a grazing rim light, warm highlight halation, filmic color grading, and AgX tone mapping. It looks rich and dramatic on frame 1 without heavy setup.
- **Smooth 60 FPS on Retina displays:** Uses a fast 5-pass Dual-Kawase bloom fused into one final grading pass (7 total passes instead of 23), avoids double-MSAA waste, and skips distant texture detail fetches with branch-safe `textureGrad` LOD.
- **AI textures with Nano Banana 3 (`generate-pbr`):** Generate seamless, weathered PBR materials (color, normal, roughness, and ambient occlusion) for any surface, big or small, using `gemini-nano-banana-3` with automatic fallback to earlier Nano Banana models. If no image model is available, Stageblock falls back cleanly to built-in procedural weathering shaders.
- **Realistic 3D trees from EZ-Tree (`eztree.dev`):** Fetch any of 15 realistic tree and bush presets (Oak, Ash, Aspen, Pine, and Bushes) offline with zero API keys using `stageblock fetch --source eztree`. Render whole forests in 2 GPU draw calls with backlit leaves, wind motion, and dappled leaf shadows.
- **No plastic background props:** Includes sculpted coastal boulders and concrete tetrapods (`createSculptedRockGeometry`), real-world edge wear (`applyRealWorldWear`), 3D curved sunlit grass (`createProceduralGrassField`), and an automatic audit that flags untextured flat props down to 0.45 m.
- **Real-world maps and terrain (`fetch-geo`):** Pull real OpenStreetMap buildings, roads, water, and elevation data for any latitude and longitude with no API key required.
- **19 copy-in Stage Kit blocks (`src/stageblock/`):** Zero runtime dependencies outside of `three`. Includes WebGL2 post-processing, an opt-in WebGPU + TSL path, live sky-reflecting water, volumetric clouds, cascaded shadows, GPU particles, Gaussian Splats, and the Director Lens (`?lens=hud`, `?lens=sheet`).
- **Built-in MCP server (`stageblock mcp`):** Exposes 9 structured tools (`create_project`, `search_assets`, `generate_3d_model`, `generate_pbr`, `compile_pbr`, `inspect_views`, `audit_scene`, `compare_reference`, `record_video`) with inline PNG screenshots for AI agents.
- **Visual inspection and video export:** Capture 6 camera angles at Retina 2x DPR plus a side-by-side comparison against your reference image (`stageblock inspect`), verify asset budgets (`stageblock doctor`), and render smooth 1080p MP4 videos (`stageblock record`).

## Quick Start

Create a ready-to-run Vite + TypeScript + Three.js project in one command:

```bash
npx stageblock create ./my-world --template stylized --profile showcase
cd my-world
npm install
npm run dev
```

Or add Stageblock to an existing Vite + Three.js project:

```bash
npx stageblock init --dir . --profile showcase --install-skill
npx stageblock add --all --dir .
npm install three
```

### Common Commands

```bash
# Generate a seamless weathered PBR texture using Nano Banana 3 (requires GEMINI_API_KEY)
npx stageblock generate-pbr "weathered coastal cedar bench planks with sun bleach" --name bench_wood --profile showcase --out public/assets --json

# Turn any local AI image into a seamless PBR material (color + normal + ARM)
npx stageblock pack-pbr --albedo ./raw/concrete.png --auto-height --delight --seam-mode toroidal --name concrete --out public/assets --json

# Fetch realistic 3D trees and bushes from eztree.dev (offline, keyless, MIT license)
npx stageblock search "oak" --source eztree --type model --json
npx stageblock fetch "Oak Medium" --source eztree --type model --height 8.5 --seed 101 --name coastal_oak --out public/assets --json

# Fetch CC0 HDRIs, PBR scans, and 3D models from Poly Haven or ambientCG
npx stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
npx stageblock fetch "worn asphalt" --source polyhaven --type texture --res 2k --out public/assets --json

# Pull real-world OpenStreetMap buildings and terrain elevation
npx stageblock fetch-geo --lat 47.6062 --lon -122.3321 --radius 200 --out public/assets/geo --name plaza --json

# Run visual and performance checks at Retina 2x DPR
npx stageblock inspect --url http://localhost:4173/ --out .stageblock/inspect --ref .stageblock/reference.png --dpr 2 --json

# Check project health, synced blocks, and asset size budgets
npx stageblock doctor --dir . --json

# Export a smooth 1080p MP4 video loop
npx stageblock record --url http://localhost:4173/ --duration 12 --fps 30 --size 1920x1080 --loop-overlap 0.6 --out hero.mp4

# Start the stdio MCP server for AI agents
npx stageblock mcp
```

Open `/?lens=hud` in your browser to see live FPS, GPU render time, draw calls, and grounding checks, or `/?lens=sheet` for a multi-angle contact sheet. The default `/` view stays completely clean with zero UI overlays.

## Packages

- [`stageblock`](https://www.npmjs.com/package/stageblock) (`packages/cli/`): The CLI, MCP server, Nano Banana 3 PBR generator, EZ-Tree fetcher, asset compilers, and all 19 copy-in Stage Kit TypeScript blocks.
- [`@stageblock/layout`](https://www.npmjs.com/package/@stageblock/layout) (`packages/layout/`): Simple helpers for placing objects on surfaces (`place`, `align`, `span`, `embed`), natural Poisson-disk scattering (`scatter`), shadow frustum fitting, and collision-safe camera controls.
- [`skills/stageblock/SKILL.md`](skills/stageblock/SKILL.md): The step-by-step guide installed into projects via `--install-skill` so AI agents build scenes with realistic materials, trees, lighting, and 60 FPS performance.

## Local Development

```bash
git clone https://github.com/OwlWaysAwesome/Stageblock.git
cd Stageblock
npm install
npm run build
npm test
npm run starter:build
```

## License

Released under the [MIT License](LICENSE).
