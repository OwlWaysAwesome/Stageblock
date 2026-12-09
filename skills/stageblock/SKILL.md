---
name: stageblock
description: Build, light, weather, lay out, and visually verify studio-grade Three.js 3D scenes using the Stageblock CLI, @stageblock/layout, copy-in Stage Kit modules, and Director's Lens (?lens=sheet + window.__stageblock.audit()).
---

# Stageblock Operating Manual (v0.2.1)

Use Stageblock to replace boilerplate Three.js setup, synthetic Canvas2D noise, floating props, and blind guess-and-check loops with real CC0 PBR assets, physically coupled lighting, semantic spatial placement, and single-shot multi-view verification.

## 1. Core Workflow

1. **Scaffold Stage Kit into the project** (pure Three.js TypeScript copied into `src/stageblock/`; `init` auto-generates `vite.config.ts` with `resolve.dedupe: ['three']` or warns if an existing Vite config lacks it):
   ```bash
   stageblock init --dir . --json
   stageblock add stage rig weathering water lens --dir . --json
   ```
2. **Fetch real CC0 assets from Poly Haven** (HDRIs, 1K WebP PBR texture sets with material synonym matching for terms like `travertine`/`brass`/`granite`/`timber`, and auto-decimated Meshopt `.glb` models):
   ```bash
   stageblock fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   stageblock fetch "travertine" --type texture --res 1k --out public/assets --json
   stageblock fetch "boulder" --type model --max-tris 4000 --height 1.8 --max-download-mb 40 --largest-mesh --out public/assets --json
   ```
   - **Download cap & mesh isolation**: `--max-download-mb 40` (default) aborts oversize assets before downloading and returns `{ status: "TOO_LARGE", alternatives }` (exit 0) with up to 5 smaller candidates. Use `--largest-mesh` or `--node <name>` on multi-mesh Poly Haven dioramas to isolate the hero mesh and strip loose debris before decimation; check `warnings` if output triangles overshoot `--max-tris` by >25%.
   - **Confidence cutoff**: `--type model` returns `{ status: "NO_MATCH", topCandidates }` (always populated with up to 5 candidates) instead of downloading a wrong prop. Broaden terms or fetch `--type texture` before building procedural geometry or ingesting a local `.glb`.
   - **Ingest any local `.glb`/`.gltf`** (normalizes `min.y = 0`, centers XZ, optional `--node <name>` / `--largest-mesh`, Meshopt-decimates with `lockBorder: true`, WebP-compresses textures, clamps PBR albedo/roughness, emits `.manifest.json`):
     ```bash
     stageblock ingest ./raw/hero.glb --name hero --height 3.2 --max-tris 10000 --largest-mesh --mood golden-hour --out public/assets --json
     ```
3. **Compose the scene**:
   - Boot with `createStage({ fov: 38 })` (`AgXToneMapping`, half-res `GTAOPass`, NaN-safe HDR sanitize before `UnrealBloomPass`, `MeshoptDecoder`-wired `gltfLoader`, multi-pass `stats`).
   - Light with `createCoupledRig(stage, { preset, hdriUrl, hemiIntensity })` so sky, PMREM IBL, directional sun, hemisphere fill, fog, and volumetric shafts share ONE `sunDirection` (calibrated `golden-hour` & `nocturnal-neon` presets).
   - Ground and scatter every object with `@stageblock/layout` (`place`, `align`, `span`, `embed`, `scatter` with `heightRange` & `maxSlopeDeg`), fit shadows with `fitShadowFrustum`, and guard the camera with `createObstacleSafeOrbit`.
   - Attach `attachDirectorLens(stage, { heroRoot, interiorSection })` (zero render overhead when `?lens` is absent).
4. **Verify in ONE pass with Director's Lens**:
   - Open `?lens=sheet` at `1280x720` to inspect **HERO + CLAY + TOP + FRONT + SIDE + HUD** in one screenshot.
   - Run `window.__stageblock.audit()` and fix any `floating`, `overlaps`, clipped `framing`, exposure (`clippedWhitePct` / `crushedBlackPct`), or `audit().warnings` until `audit.pass === true` and `audit.warnings.length === 0`.
   - Confirm default URL (no `?lens`) renders clean with zero chrome overlays and zero console/WebGL errors.

## 2. Art Direction, Look-Dev & Budget Rules

- **Real-world scale & optics**: Model in real meters (1 unit = 1m). Use `fov: 38` (never wide fish-eye defaults) and `near >= 0.1`.
- **No synthetic Canvas2D noise textures**: Fetch CC0 Poly Haven 1K WebP PBR maps (`diff`, `nor_gl`, `arm`) and layer `applySurfaceWeathering` (default `specularAA` on + auto `aoChannel: 0` when UV2 is absent, plus `triplanar`, `heightBand`, `slopeBlend`, `macroVariation`).
- **AgX Warm-Emissive Calibration**: Under `AgXToneMapping`, avoid pale salmon/peach desaturation on lanterns, lamps, and signs by using saturated deep red-orange/amber hues (`#ff4800`–`#ff6a10`), moderate `emissiveIntensity` (`1.2–2.2`) paired with warm local point/rect lights, and backlit paper attenuation for lanterns/shoji.
- **1-Reflector & 4 MB Asset Budget**: Keep total `public/assets/` within `1.5–4.0 MB`. Prefer ONE shared-plane `reflective-pool` (`reflectionScale: 0.5`; mark any extra puddle `secondary: true` and exclude non-reflected layers via `reflectionExcludeLayers`) to stay at 60 FPS and under `600` draw calls (`audit().warnings.length === 0`). Use `--max-tris 1500`–`2500` for densely scattered instanced props.
- **One coupled sun vector & tight shadows**: Drive sky, shadows, water speculars (`rig.sunDirection`), and `rig.addVolumetricShaft(...)` from `createCoupledRig`. Call `fitShadowFrustum(rig.sunLight, castTargets)` after layout and pass colliders to `createObstacleSafeOrbit(..., { colliders, minFloorY })`.
- **Zero floating props or unprompted chrome**: Always ground with `place`/`embed`, tag roles (`setStageblockMeta`), verify `stage.stats`, and keep all diagnostic HUD strictly behind `?lens=...`.

## 3. CLI & API Cheat Sheet

### CLI (`stageblock`)
- `stageblock init [--dir <path>] [--install-skill] [--json]`
- `stageblock add <stage|rig|weathering|water|lens|index...> [--all] [--dir <path>] [--json]`
- `stageblock fetch <query> --type <hdri|texture|model> [--res 1k|2k] [--max-tris <n>] [--height <m>] [--mood <preset>] [--max-download-mb 40] [--timeout-ms 30000] [--node <name>] [--largest-mesh] [--out <dir>] [--json]`
- `stageblock ingest <file.glb|.gltf> [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--node <name>] [--largest-mesh] [--out <dir>] [--json]`

### Stage Kit (`./stageblock/*`)
```ts
// stage.ts
const stage = createStage({ container, fov: 38, exposure: 1.0, gtao: true, gtaoScale: 0.5, bloom: true, bloomThreshold: 1.15, bloomStrength: 0.22, shadows: true });

// rig.ts — calibrated presets: 'golden-hour' | 'overcast-mist' | 'nocturnal-neon' | 'gallery-matte'
const rig = createCoupledRig(stage, { preset: 'golden-hour', sunAzimuthDeg: 38, sunElevationDeg: 18, hemiIntensity: 0.45, hdriUrl: '/assets/sky.hdr' });
await rig.ready;
rig.addVolumetricShaft({ origin: [0, 8, 0], length: 12, topRadius: 1.2, bottomRadius: 3.4, opacity: 0.16 });

// weathering.ts — specularAA enabled by default, auto aoChannel: 0
applySurfaceWeathering(material, {
  triplanar: { scale: 0.5, sharpness: 4.0 },
  heightBand: { level: 0.0, height: 0.65, tint: '#1f2326', roughness: 0.14, darken: 0.55 },
  slopeBlend: { topColor: '#4c5b3e', topRoughness: 0.88, threshold: 0.65 },
  macroVariation: { scale: 0.14, strength: 0.18 },
});

// water.ts — 'reflective-pool' (reflectionScale: 0.5, secondary, reflectionExcludeLayers) | 'open-sea' (terrain / depthSampler shoreline foam)
const water = createWater({ mode: 'reflective-pool', waterLevel: 0, size: [18, 28], reflectionScale: 0.5, reflectionExcludeLayers: [2], sunDirection: rig.sunDirection });
const sea = createWater({ mode: 'open-sea', waterLevel: 0, size: [120, 120], terrain: islandMesh, depthSampler: (x, z) => sampleHeight(x, z), sunDirection: rig.sunDirection });
stage.onTick((dt, elapsed) => water.update(dt, elapsed));

// lens.ts — modes: ?lens=sheet | clay | ortho | bounds | hud; interiorSection slices ceiling/roof for ortho views
const lens = attachDirectorLens(stage, { heroRoot, interiorSection: true });
// Runtime API: window.__stageblock.{ audit(), setLens(mode | null), getStats() }
```

### Spatial Layout (`@stageblock/layout`)
```ts
place(prop).on(surface, { x: 2, z: -1, sink: 0.01, alignNormal: 0.2, role: 'prop' });
align(bench).against(wall, { side: 'front', margin: 0.15, role: 'prop' });
span(beam).between(pierA, pierB, { scaleToFit: true, role: 'support' });
embed(boulder).into(terrain, { x: -4, z: 3, depth: 0.35, alignNormal: 0.5, role: 'prop' });
const grass = scatter(tuftMesh, { minX: -15, maxX: 15, minZ: -15, maxZ: 15 }, {
  count: 800, minSpacing: 0.45, seed: 42, surface: terrain, avoid: [pavilion],
  avoidSplines: [{ curve: pathCurve, radius: 1.8 }], heightRange: [0.2, 8.0], maxSlopeDeg: 30, scaleRange: [0.75, 1.35], yawJitter: true, sink: 0.04, role: 'foliage',
});
fitShadowFrustum(rig.sunLight, [heroRoot, propsGroup], { padding: 1.0, texelSnap: true });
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
