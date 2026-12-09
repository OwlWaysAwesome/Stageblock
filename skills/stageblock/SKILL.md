---
name: stageblock
description: Build, light, weather, lay out, compile custom PBR/alpha cards, and visually verify studio-grade Three.js 3D scenes using Stageblock CLI, @stageblock/layout, copy-in Stage Kit modules, and Director's Lens (?lens=sheet + window.__stageblock.audit()).
---

# Stageblock Operating Manual (v0.3.0)

Use Stageblock to replace boilerplate Three.js setup, synthetic Canvas2D noise, floating props, and blind guess-and-check loops with real CC0 or compiled PBR assets, physically coupled lighting, semantic spatial placement, and single-shot multi-view verification.

## 1. Core Workflow & Hybrid Asset Pipeline

1. **Scaffold Stage Kit into the project** (pure Three.js TypeScript copied into `src/stageblock/`; `init` auto-generates `vite.config.ts` with `resolve.dedupe: ['three']` or warns if an existing Vite config lacks it):
   ```bash
   stageblock init --dir . --json
   stageblock add stage rig weathering water foliage lens --dir . --json
   ```
2. **Tier 1 — Try `stageblock fetch` first for free CC0 Poly Haven scans**:
   ```bash
   stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
   stageblock fetch "boulder" --type model --max-tris 4000 --height 1.8 --max-download-mb 40 --largest-mesh --out public/assets --json
   ```
   - **Download cap & mesh isolation**: `--max-download-mb 40` (default) aborts oversize assets before downloading and returns `{ status: "TOO_LARGE", alternatives }` (exit 0) with up to 5 smaller candidates. Use `--largest-mesh` or `--node <name>` on multi-mesh Poly Haven dioramas to isolate the hero mesh and check `warnings` if output triangles overshoot `--max-tris` by >25%.
   - **Confidence cutoff**: `--type model` returns `{ status: "NO_MATCH", topCandidates }` (always populated with up to 5 candidates) instead of downloading a wrong prop.
3. **Tier 2 — Hybrid `pack-card` / `pack-pbr` compiler on `NO_MATCH` or bespoke assets**:
   - When `fetch` returns `NO_MATCH` / `TOO_LARGE` or bespoke botanical foliage, decals, or custom architectural surfaces are needed, generate assets with your native image tool and compile deterministically:
     - **Alpha foliage / decal cards**: Generate an isolated `1024x1024` **true transparent RGBA PNG** under flat shadowless studio light, then compile with `stageblock pack-card` (opaque-to-transparent RGB edge dilation prevents pale mipmap halos and outputs `<name>.webp` + cutout manifest):
       ```bash
       stageblock pack-card ./raw/pine_bough.png --name pine_bough --out public/assets --json
       ```
     - **Seamless PBR surfaces**: Generate a flat, completely shadowless orthographic top-down **albedo** plus a **reference-locked grayscale height map** — **NEVER use raw AI-generated normal maps directly** (AI normal maps exhibit ~7–8° diagonal DC tangent tilt). Compile with `stageblock pack-pbr` for 2-pass separable toroidal seam blending, zero-DC-bias OpenGL Scharr `nor_gl`, and 4:4:4 `arm.webp` drop-in compatible with `applySurfaceWeathering`:
       ```bash
       stageblock pack-pbr --albedo ./raw/travertine_albedo.png --height ./raw/travertine_height.png --name honed_travertine --out public/assets --json
       ```
4. **Ingest any local `.glb`/`.gltf`** (normalizes `min.y = 0`, centers XZ, optional `--node <name>` / `--largest-mesh`, Meshopt-decimates with `lockBorder: true`, WebP-compresses textures, clamps PBR albedo/roughness, emits `.manifest.json`):
   ```bash
   stageblock ingest ./raw/hero.glb --name hero --height 3.2 --max-tris 10000 --largest-mesh --mood golden-hour --out public/assets --json
   ```
5. **Compose & Verify in ONE pass with Director's Lens**:
   - Boot with `createStage({ fov: 38 })`, light with `createCoupledRig`, ground/scatter with `@stageblock/layout` (`scatter()` forwards `customDepthMaterial` automatically for `createFoliageCards` cutout shadows), and attach `attachDirectorLens(stage, { heroRoot, interiorSection })`.
   - Open `?lens=sheet` at `1280x720` and run `window.__stageblock.audit()` until `audit.pass === true` and `audit.warnings.length === 0`.

## 2. Art Direction, Look-Dev & Budget Rules

- **Real-world scale & optics**: Model in real meters (1 unit = 1m). Use `fov: 38` (never wide fish-eye defaults) and `near >= 0.1`.
- **No synthetic Canvas2D noise textures**: Fetch CC0 Poly Haven 1K WebP PBR maps or compile via `pack-pbr`, and layer `applySurfaceWeathering` (`specularAA` on + auto `aoChannel: 0`, plus `triplanar`, `heightBand`, `slopeBlend`, `macroVariation`).
- **AgX Warm-Emissive Calibration**: Under `AgXToneMapping`, avoid pale salmon/peach desaturation on lanterns, lamps, and signs by using saturated deep red-orange/amber hues (`#ff4800`–`#ff6a10`), moderate `emissiveIntensity` (`1.2–2.2`) paired with warm local point/rect lights, and backlit paper attenuation for lanterns/shoji.
- **1-Reflector & 4 MB Asset Budget**: Keep total `public/assets/` within `1.5–4.0 MB`. Prefer ONE shared-plane `reflective-pool` (`reflectionScale: 0.5`; mark extra puddles `secondary: true`) to stay at 60 FPS and under `600` draw calls (`audit().warnings.length === 0`). Use `--max-tris 1500`–`2500` for densely scattered instanced props, or `createFoliageCards` + `scatter()` for botanicals.
- **Zero floating props or unprompted chrome**: Always ground with `place`/`embed`, tag roles (`setStageblockMeta`), verify `stage.stats`, and keep all diagnostic HUD strictly behind `?lens=...`.

## 3. CLI & API Cheat Sheet

### CLI (`stageblock`)
- `stageblock init [--dir <path>] [--install-skill] [--json]`
- `stageblock add <stage|rig|weathering|water|foliage|lens|index...> [--all] [--dir <path>] [--json]`
- `stageblock fetch <query> --type <hdri|texture|model> [--res 1k|2k] [--max-tris <n>] [--height <m>] [--mood <preset>] [--max-download-mb 40] [--timeout-ms 30000] [--node <name>] [--largest-mesh] [--out <dir>] [--json]`
- `stageblock pack-card <input.png> [--name <id>] [--size 1024] [--bleed-px 12] [--alpha-test 0.45] [--out <dir>] [--json]`
- `stageblock pack-pbr --albedo <file> --height <file> [--name <id>] [--size 1024] [--normal-strength 2.2] [--roughness-min 0.45] [--roughness-max 0.88] [--metalness 0] [--no-tile] [--mood <preset>] [--out <dir>] [--json]`
- `stageblock ingest <file.glb|.gltf> [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--node <name>] [--largest-mesh] [--out <dir>] [--json]`

### Stage Kit (`./stageblock/*`)
```ts
// stage.ts
const stage = createStage({ container, fov: 38, exposure: 1.0, gtao: true, gtaoScale: 0.5, bloom: true, bloomThreshold: 1.15, bloomStrength: 0.22, shadows: true });

// rig.ts — calibrated presets: 'golden-hour' | 'overcast-mist' | 'nocturnal-neon' | 'gallery-matte'
const rig = createCoupledRig(stage, { preset: 'golden-hour', sunAzimuthDeg: 38, sunElevationDeg: 18, hemiIntensity: 0.45, hdriUrl: '/assets/sky.hdr' });
await rig.ready;

// weathering.ts — works identically with fetch --type texture and pack-pbr outputs
applySurfaceWeathering(material, {
  triplanar: { scale: 0.5, sharpness: 4.0 },
  heightBand: { level: 0.0, height: 0.65, tint: '#1f2326', roughness: 0.14, darken: 0.55 },
  slopeBlend: { topColor: '#4c5b3e', topRoughness: 0.88, threshold: 0.65 },
  macroVariation: { scale: 0.14, strength: 0.18 },
});

// foliage.ts — crossed/layered alpha cards with cutout customDepthMaterial & per-instance wind sway
const bough = createFoliageCards({ texture: pineTex, mode: 'layered', cards: 4, width: 1.3, height: 1.1, alphaTest: 0.45 });
stage.onTick((dt, elapsed) => bough.update(dt, elapsed));

// water.ts — 'reflective-pool' | 'open-sea'
const water = createWater({ mode: 'reflective-pool', waterLevel: 0, size: [18, 28], reflectionScale: 0.5, reflectionExcludeLayers: [2], sunDirection: rig.sunDirection });

// lens.ts — modes: ?lens=sheet | clay | ortho | bounds | hud; interiorSection slices ceiling/roof for ortho views
const lens = attachDirectorLens(stage, { heroRoot, interiorSection: true });
```

### Spatial Layout (`@stageblock/layout`)
```ts
place(prop).on(surface, { x: 2, z: -1, sink: 0.01, alignNormal: 0.2, role: 'prop' });
align(bench).against(wall, { side: 'front', margin: 0.15, role: 'prop' });
span(beam).between(pierA, pierB, { scaleToFit: true, role: 'support' });
embed(boulder).into(terrain, { x: -4, z: 3, depth: 0.35, alignNormal: 0.5, role: 'prop' });
const grass = scatter(bough.mesh, { minX: -15, maxX: 15, minZ: -15, maxZ: 15 }, {
  count: 800, minSpacing: 0.45, seed: 42, surface: terrain, avoid: [pavilion],
  avoidSplines: [{ curve: pathCurve, radius: 1.8 }], heightRange: [0.2, 8.0], maxSlopeDeg: 30, scaleRange: [0.75, 1.35], yawJitter: true, sink: 0.04, role: 'foliage',
});
fitShadowFrustum(rig.sunLight, [heroRoot, grass], { padding: 1.0, texelSnap: true });
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 2.0, z: 0 }, fov: 38, minFloorY: 0.4, colliders: [wallsGroup], clearance: 0.45,
});
```

## 4. Director's Lens Audit Checklist

| Mode / Call | What to Verify |
|---|---|
| `?lens=sheet` | **HERO** (16:9 look-dev), **CLAY** (pure geometry/shadow read), **TOP / FRONT / SIDE** (orthographic grounding, alignment, silhouette; uses `interiorSection` for interiors), **HUD** (`FPS`, `rAF ms`, `CPU ms`, multi-pass `calls`, `tris`, live float/overlap counts). |
| `?lens=clay` / `?lens=ortho` / `?lens=bounds` | Isolate shading/silhouette defects, check orthographic alignment, or visualize color-coded role `Box3Helper` bounds. |
| `window.__stageblock.audit()` | Returns `{ pass, exposure, floating, overlaps, framing, perf, warnings }`. Target: `floating.length === 0`, `overlaps.length === 0`, `warnings.length === 0`, `clippedWhitePct < 25`, `crushedBlackPct < 60`, `visibleCornerRatio >= 0.75`, `< 600` draw calls. |
