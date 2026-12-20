# Stageblock v1.0 · Infinite Procedural World (`examples/infinite-world`)

A seamless, deterministic, zero-asset procedural open world built with **Stageblock v1.0**. Explore rolling alpine meadows, mossy pine forests, stratified cliff walls, snow-dusted mountain ridges, winding water valleys, an Origin Sanctuary with local IBL reflections, and procedural stone landmarks stretching endlessly in every direction via ring-LOD chunk streaming.

## Stageblock v1.0 Blocks Used

- **Stage & Post-Processing (`stage.ts`, `webgpu.ts`)**: `createForwardStage` with AgX tone mapping, 4x MSAA, linear-HDR Depth of Field, UnrealBloom, procedural 3D LUT color grading (`kodak-warm`, `fuji-vivid`, `pastel-pixar`, `cinema-teal-orange`), optical finish, and isolated `?renderer=webgpu` + `createTslPbrMaterial` support.
- **Physical Sky & Atmosphere (`sky.ts`, `fx.ts`)**: `createPhysicalSky` (Rayleigh/Mie/Ozone scattering, volumetric clouds, PMREM IBL, world-space aerial mist) paired with `createParticleSystem` (`dust-motes`, `leaves`, `mist`, `fireflies`). Note: `sky.ts` replaces `rig.ts` to provide a single unified outdoor sky dome, sun light, and hemisphere bounce without duplicate lights.
- **Cascaded Shadows & Local Probes (`csm.ts`, `probes.ts`)**: 3-cascade `createCascadedShadows` (`maxFar: 180`) tracking the explorer across arbitrary coordinates, plus `createProbeController` capturing local reflections on the Origin Sanctuary's marble, glass, and bronze relic.
- **Procedural Geometry, Materials & Water (`geo.ts`, `materials.ts`, `weathering.ts`, `water.ts`)**: `createArch`, `createMolding`, `createSplineSweep`, `csgSubtract`, `createBranchingTreeGeometry`, `createMaterialRecipe` (`polished-marble-sss`, `architectural-glass`), `applySurfaceWeathering`, and `createWater` (`open-sea` per-water-chunk depth sampling).
- **Director's Lens (`lens.ts`, `webgpu.ts`)**: `attachDirectorLens` / `attachWebGpuDirectorApi` with `window.__stageblock.audit()`, `setView`, `resetView`, `teleport(x, z)`, `setPreset(id)`, `setMode(mode)`, and `getWorldStats()`.

## Quick Start

```bash
cd examples/infinite-world
npm install
npm run dev
```

Build and preview production output:

```bash
npm run build
npm run preview
```

Run the unit & integration test suite:

```bash
npm test
```

## Explorer Controls

| Input | Action |
|---|---|
| `W A S D` / Arrow Keys | Move forward / back / strafe |
| Click-drag or Click (PointerLock) | Look around |
| `Space` | Jump (Walk mode) / Ascend (Fly mode) |
| `C` or `Ctrl` | Descend (Fly mode) |
| `Shift` | Sprint / Boost (`1.85x` Walk, `3.2x` Fly) |
| `F` | Toggle between **Walk** (terrain-following, gravity, cliff sliding, shoreline wading) and **Fly** (3D free flight) |
| `H` | Show / Hide the minimal HUD |

## URL Query Parameters

| Parameter | Description |
|---|---|
| `?preset=golden\|alpine-noon\|misty-dawn\|twilight` | Select initial atmosphere preset (default `golden`) |
| `?x=<num>&z=<num>` | Spawn directly at world coordinates `(x, z)` |
| `?seed=<int>` | Override deterministic world generation seed (default `4219`) |
| `?mode=walk\|fly` | Start in `walk` (default) or `fly` mode |
| `?cam=wide\|hero\|closeup\|seam` | Override initial camera framing angle |
| `?clean=1` | Hide HUD chrome (`?hud=1` forces HUD visible even in headless browsers) |
| `?lens=sheet\|clay\|ortho\|bounds\|hud\|compare` | Activate Stageblock Director's Lens mode |
| `?renderer=webgpu` | Opt into the isolated WebGPU + TSL rendering path |

## Headless QA Commands

```bash
# Validate Stageblock setup & block parity
npx stageblock doctor --dir examples/infinite-world --json

# Serve production build and inspect origin, distant coordinates, and presets
npx --prefix examples/infinite-world vite preview --port 4173 --strictPort
npx stageblock inspect --url "http://localhost:4173/?clean=1"
npx stageblock inspect --url "http://localhost:4173/?x=800&z=-600&clean=1"
npx stageblock inspect --url "http://localhost:4173/?x=2000&z=1500&clean=1"
npx stageblock inspect --url "http://localhost:4173/?preset=twilight&clean=1"
```
