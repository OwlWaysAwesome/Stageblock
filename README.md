# Stagecraft v0.1

Monorepo for **Stagecraft** and its clean-room 3D scene benchmark gauntlet.

## Repository Layout

- `starter/` — Pinned, minimal Vite + TypeScript + Three.js starter template (zero frameworks or custom helpers).
- `gauntlet/` — Locked benchmark prompts (`gauntlet/prompts.md`) and baseline scene evaluation directories (`gauntlet/baseline/`).
- `packages/` *(upcoming)* — Stagecraft core packages (npm workspace packages).
- `registry/` *(upcoming)* — Stagecraft asset and scene primitive registry.

## Day 1 Baseline Benchmark Overview

Day 1 establishes a clean-room baseline across three architectural and environmental Three.js prompts (`01-pavilion`, `02-atrium`, `03-highland`) using the exact pinned `starter/` template, blind neutral workers with zero custom 3D skills, one initial build pass, and strictly up to two browser polish passes at `1280x720`, followed by sequential hardware telemetry capture.

See [gauntlet/prompts.md](gauntlet/prompts.md) for the locked specification and verbatim prompts.

## Commands

```bash
npm run starter:dev
npm run starter:build
```
