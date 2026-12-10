---
name: stageblock
description: Build, light, weather, lay out, compile custom PBR/alpha cards (including single-image delit AI textures & chroma-keyed cutouts), ingest compressed Tier 3 Gaussian Splats (.spz/.splat), load asset manifests, render physical time-of-day skies & walkable interior portals, record deterministic 1080p H.264 cinema video, and visually verify studio-grade Three.js 3D scenes using Stageblock CLI, @stageblock/layout, copy-in Stage Kit modules, and Director's Lens (?lens=sheet + window.__stageblock.audit()).
---

# Stageblock Operating Manual (v0.6.0)

Use Stageblock to replace boilerplate Three.js setup, synthetic Canvas2D noise, floating props, manual PBR map wiring, and blind guess-and-check loops with real CC0 or compiled PBR assets, optional compressed Tier 3 Gaussian Splats, manifest-driven runtime loaders, physically coupled lighting & time-of-day skies, walkable exterior↔interior transitions, semantic spatial placement, deterministic offline cinema video recording, and single-shot multi-view verification.

## 1. Core Workflow & 3-Tier Asset Pipeline

1. **Scaffold Stage Kit into the project** (11 copy-in TypeScript modules compatible with `three@0.174` through `three@latest`; `init` auto-generates `vite.config.ts` with `resolve.dedupe: ['three']` or checks `vite.config.{ts,mts,js,mjs}`; `add assets` auto-includes `weathering` and `foliage`):
   ```bash
   stageblock init --dir . --install-skill --json
   stageblock add --all --dir . --json
   ```
2. **Tier 1 — Try `stageblock fetch` first for free CC0 Poly Haven scans**:
   ```bash
   stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
   stageblock fetch "boulder" --type model --max-tris 4000 --height 1.8 --max-download-mb 40 --largest-mesh --out public/assets --json
   ```
   - **Download cap & mesh isolation**: `--max-download-mb 40` (default) aborts oversize assets before downloading (`{ status: "TOO_LARGE", alternatives }`). Use `--largest-mesh` or `--node <name>` on multi-mesh Poly Haven dioramas.
   - **Triangle floor recovery (`--unlock-border`)**: Meshopt keeps `lockBorder: true` by default; pass `--unlock-border` (explicit opt-in) if `warnings` notes `lockBorder` floor overshoot >25%.
   - **Negative-tag & head-noun hygiene**: Clean `--type texture` queries (`"brushed brass"`, `"bare metal"`) return `NO_MATCH` instead of substituting rusty/patterned textures or mismatched materials.
3. **Tier 2 — Delit AI & Custom `pack-pbr` / `pack-card` Compiler on `NO_MATCH` or bespoke materials**:
   - **Recommended delit orthographic texture prompt recipe** (for Nano Banana / Gemini / Flux / native image-gen):
     > *"Orthographic top-down flat architectural photograph of `[material: e.g. hand-dressed red sandstone running-bond masonry]`, completely even flat overcast shadowless diffuse lighting, zero directional cast shadows, zero specular highlights, zero vignette, camera strictly perpendicular to surface, uniform even horizontal courses edge-to-edge, crisp natural micro-grain, 1:1 square."*
   - **Pixel-locked single-image PBR (`--auto-height`)**: Pass `--auto-height` with a single delit albedo to derive a deterministic multi-band height map with zero pixel drift (no second height generation needed). Use `--seam-mode masonry` for brick/stone courses so vertical seams roll onto mortar troughs instead of bisecting blocks, and `--max-kb <n>` to stay within the `4.0 MB` payload budget:
     ```bash
     stageblock pack-pbr --albedo ./raw/red_sandstone.png --auto-height --name red_sandstone --seam-mode masonry --max-kb 350 --out public/assets --json
     ```
     *(If you already have an authored/scanned height map, `--height <file>` remains fully supported and takes precedence.)*
   - **Alpha foliage / decal cards (native RGBA or solid-background `--chroma-key`)**: Generate an isolated `1024x1024` subject on true transparent RGBA PNG, **or** on a solid flat `#ff00ff` magenta backdrop with image generators that output opaque JPG/PNGs, and compile halo-free with `--chroma-key #ff00ff` (automatic spill suppression + alpha feathering + RGB edge dilation):
     ```bash
     stageblock pack-card ./raw/fern_magenta.jpg --chroma-key #ff00ff --name fern_card --out public/assets --json
     ```
4. **Tier 3 (Opt-In) — Compressed Gaussian Splats (`ingest-splat` + `splats.ts`)**:
   - Compile `.ply`, `.splat`, or `.spz` scans into compact open-standard Niantic `.spz` v2 + manifest (floater pruning, importance capping, height/ground normalization, `--max-kb` budget stepping, and `stageblock doctor` tracking):
     ```bash
     stageblock ingest-splat ./raw/scan.ply --name courtyard_statue --height 2.4 --max-splats 120000 --max-kb 1200 --out public/assets --json
     ```
   - **When to use Tier 3 Splats vs. Tier 1/2 PBR Meshes (strict guardrails):**
     - **USE splats (`splats.ts`)** for static real-world photogrammetry scans, distant photoreal horizon/cliff backdrops, or un-relightable organic subjects whose baked lighting already matches the scene mood.
     - **DO NOT use splats** for scenes needing dynamic Time-of-Day relighting (`sky.ts`), real-time cast/received shadows, planar mirror reflections under `< 100` draw calls, or shader-driven animation/cutaways — use PBR meshes + `pack-pbr --auto-height` delit textures instead.
5. **Ingest any local `.glb`/`.gltf`**:
   ```bash
   stageblock ingest ./raw/hero.glb --name hero --height 3.2 --max-tris 10000 --largest-mesh --mood golden-hour --out public/assets --json
   ```
6. **Compose, audit, & optionally record 1080p cinema video**:
   - Load manifests in 1 line via `assets.ts` (`loadPbrMaterial`, `loadFoliageCard`, `loadModel`, `resolveHdriUrl`), `foliage.ts` (`loadVolumetricFoliage`), or `splats.ts` (`loadSplat`).
   - Run `stageblock doctor --dir . --json` to verify Vite dedupe, synced blocks, manifest integrity (including `.spz`/`.splat`), and the `4.0 MB` payload budget.
   - Verify `?lens=sheet` at `1280x720` and `window.__stageblock.audit()` (`pass === true`, `0` floating, `0` overlaps, `0` warnings).
   - Capture deterministic broadcast-safe H.264 High MP4s (`yuv420p`, `bt709`, `tv`, `crf 18`, `faststart`) using `stageblock record`:
     ```bash
     stageblock record --url http://localhost:4173/ --duration 12 --fps 30 --size 1920x1080 --loop-overlap 0.6 --out hero.mp4
     ```

## 2. Art Direction, Look-Dev & Budget Rules

- **Real-world scale & optics**: Model in real meters (1 unit = 1m). Use `fov: 38` and `near >= 0.1`.
- **Long-range architectural realism (`100–175 m`)**: Layer `farWeathering` (dual-scale `3–18 m` patina + `normalFloor: 0.30`) and `cavityAo: { undersideStrength: 0.42 }` inside `applySurfaceWeathering` so distant masonry stays crisp without turning into smooth clay.
- **Shader-clipped & cutaway meshes**: Tag cutaway/discard meshes with `userData.stageblock.excludeFromGtao = true` (or toggle `stage.setGtaoEnabled(false)`) so `GTAOPass` never stamps dark AO ghosts onto the sky (`splats.ts` sets `excludeFromGtao: true` automatically).
- **Caller-owned `scene.environmentIntensity`**: `rig.ts` and `sky.ts` initialize `environmentIntensity` once and NEVER clobber it during PMREM refreshes—pair with `createInteriorPortalController()` for flicker-free exterior↔interior exposure and IBL transitions.
- **1-Reflector & 4 MB Asset Budget**: Pass custom multi-basin `geometry` (with optional `aEdgeDist` vertex attribute) into ONE `createWater({ mode: 'reflective-pool' })` call so cruciform channels + central basins share a single reflection pass. Keep total `public/assets/` within `4.0 MB` (`stageblock doctor`) and `< 600` draw calls (`< 100` indoors via portal culling).

## 3. CLI & API Cheat Sheet

### CLI (`stageblock`)
- `stageblock init [--dir <path>] [--install-skill] [--json]`
- `stageblock add <stage|rig|sky|portal|weathering|water|foliage|assets|splats|lens|index...> [--all] [--dir <path>] [--json]`
- `stageblock doctor [--dir <path>] [--assets <dir>] [--max-assets-mb 4] [--json]`
- `stageblock fetch <query> --type <hdri|texture|model> [--res 1k|2k] [--max-tris <n>] [--height <m>] [--mood <preset>] [--max-download-mb 40] [--node <name>] [--largest-mesh] [--unlock-border] [--out <dir>] [--json]`
- `stageblock pack-card <input.png|.jpg> [--name <id>] [--size 1024] [--bleed-px 12] [--alpha-test 0.45] [--chroma-key <hex>] [--chroma-tolerance 0.26] [--chroma-feather 0.14] [--out <dir>] [--json]`
- `stageblock pack-pbr --albedo <file> (--height <file> | --auto-height) [--name <id>] [--size 1024] [--normal-strength 2.2] [--roughness-min 0.45] [--roughness-max 0.88] [--metalness 0] [--seam-mode toroidal|masonry|none] [--no-tile] [--max-kb <n>] [--mood <preset>] [--out <dir>] [--json]`
- `stageblock ingest <file.glb|.gltf> [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--node <name>] [--largest-mesh] [--unlock-border] [--out <dir>] [--json]`
- `stageblock ingest-splat <file.ply|.splat|.spz> [--name <id>] [--format spz|splat] [--max-splats 150000] [--min-alpha 0.05] [--height <m>] [--scale <n>] [--max-kb <n>] [--preserve-origin] [--flip-y] [--out <dir>] [--json]`
- `stageblock record --url <url> --duration <sec> [--fps 30] [--size 1920x1080] [--loop-overlap 0.6] [--audio <wav>] [--out output.mp4] [--chrome <path>] [--json]`

### Stage Kit (`./stageblock/*`)
```ts
// stage.ts — version-safe GTAO excludeFromGtao, optional opticalPass, deterministic renderFrame(timeSec)
const stage = createStage({
  container, fov: 38, exposure: 1.0, gtao: true, gtaoScale: 0.5,
  bloom: true, bloomThreshold: 1.15, bloomStrength: 0.22,
  optical: { grain: 0.025, vignette: 0.22, chroma: 0.0016 }, shadows: true,
});

// sky.ts — zero-asset physical Rayleigh + Mie + Ozone Time-of-Day + foreground-clear (>100m) aerial mist
const sky = createPhysicalSky(stage, { time: 0.72, mistStartDist: 100, mistEndDist: 260 });
sky.setTime(0.35, { immediateIbl: true }); // or { deferIbl: true } for live scrubbing

// assets.ts + weathering.ts — manifest PBR + long-range patina & analytical overhang cavity AO
const stone = await loadPbrMaterial('/assets/sandstone/sandstone.manifest.json', {
  weathering: {
    triplanar: { scale: 0.5 },
    farWeathering: { scale: 0.09, strength: 0.24, normalFloor: 0.30 },
    cavityAo: { undersideStrength: 0.42 },
  },
});
sky.applyAerialMist(stone.material);

// foliage.ts — volumetric ruffled PBR canopies (cypress | broadleaf) with backlit sun translucency
const cypress = await loadVolumetricFoliage('/assets/cypress_pbr/cypress_pbr.manifest.json', {
  preset: 'cypress', height: 6.5, sunDirection: sky.sunDirection, instances: treeMatrices,
});

// water.ts — single shared Reflector for custom multi-basin geometry + aEdgeDist + physical aerial mist
const pool = createWater({
  mode: 'reflective-pool', geometry: cruciformPoolGeo, waterLevel: 0.02, reflectionScale: 0.5,
  sunDirection: sky.sunDirection, fogUniforms: sky.mistUniforms,
  fogParsFragment: sky.mistParsFragment, fogFragment: sky.mistFragment,
});

// portal.ts — zero-pop walkable Exterior <-> Interior exposure, sun shadow cutoff, interior lights & culling
const portal = createInteriorPortalController(stage, {
  zones: [{ kind: 'box', box: { min: [-8, 0, -8], max: [8, 12, 8] }, transitionMeters: 3.0 }],
  sunLight: sky.sunLight, hemiLight: sky.hemiLight,
  interiorLights: [{ light: chamberSpot, maxIntensity: 24 }],
  exteriorOnly: [gardenGroup, pool.mesh],
});

// splats.ts — opt-in Tier 3 static photogrammetry / backdrop (.spz/.splat), 1 draw call, depth-tested & GTAO-safe
const scan = await loadSplat('/assets/courtyard_statue.manifest.json', { role: 'prop' });
place(scan.mesh).on(plinth, { x: 0, z: 0, role: 'prop' });
stage.scene.add(scan.mesh);

stage.onTick((dt, elapsed) => {
  portal.update(dt);
  cypress.update(dt, elapsed);
  pool.update(dt, elapsed);
  scan.update(stage.camera); // auto-throttled; pass force=true inside deterministic renderFrame()
});

// lens.ts — modes: ?lens=sheet | clay | ortho | bounds | hud
attachDirectorLens(stage, { heroRoot, interiorSection: true });
```

### Spatial Layout (`@stageblock/layout`)
```ts
place(pier).on(floor, { x: 4, z: -2, anchor: 'origin', sink: 0.01, role: 'support' });
place(terrace).on(terrain, { x: 0, z: 0, role: 'support', boundsShape: 'cylinder' });
align(bench).against(wall, { side: 'front', margin: 0.15, role: 'prop' });
span(beam).between(pierA, pierB, { scaleToFit: true, role: 'support' });
embed(boulder.object).into(terrain, { x: -4, z: 3, depth: 0.35, alignNormal: 0.5, role: 'prop' });
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 1.6, z: 0 }, fov: 38, minFloorY: 0.4, maxCeilingY: 4.0, minPolarAngle: 0.25, colliders: [wallsGroup], clearance: 0.45,
});
```

## 4. Director's Lens Audit Checklist

| Mode / Call | What to Verify |
|---|---|
| `?lens=sheet` | **HERO** (16:9 look-dev), **CLAY** (pure geometry/shadow read), **TOP / FRONT / SIDE** (orthographic grounding, alignment, silhouette; uses `interiorSection` for interiors), **HUD** (`FPS`, `rAF ms`, `CPU ms`, multi-pass `calls`, `tris`, live float/overlap counts). |
| `?lens=clay` / `?lens=ortho` / `?lens=bounds` | Isolate shading/silhouette defects, check orthographic alignment, or visualize color-coded role `Box3Helper` bounds. |
| `window.__stageblock.audit()` | Returns `{ pass, exposure, floating, overlaps, framing, perf, warnings }`. Target: `floating.length === 0`, `overlaps.length === 0`, `warnings.length === 0`, `clippedWhitePct < 25`, `crushedBlackPct < 60`, `visibleCornerRatio >= 0.75`, `< 600` draw calls. |
