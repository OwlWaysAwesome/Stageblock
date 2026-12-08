---
name: stagecraft
description: Build, light, weather, lay out, and visually verify studio-grade Three.js 3D scenes using the Stagecraft CLI, @stagecraft/layout, copy-in Stage Kit modules, and Director's Lens (?lens=sheet + window.__stagecraft.audit()).
---

# Stagecraft Operating Manual

Use Stagecraft to replace boilerplate Three.js setup, synthetic Canvas2D noise, floating props, and blind guess-and-check loops with real CC0 PBR assets, physically coupled lighting, semantic spatial placement, and single-shot multi-view verification.

## 1. Core Workflow

1. **Scaffold Stage Kit into the project** (zero lock-in pure Three.js TypeScript copied into `src/stagecraft/`):
   ```bash
   stagecraft init --dir . --json
   stagecraft add stage rig weathering water lens --dir . --json
   ```
2. **Fetch real CC0 assets from Poly Haven** (HDRIs, 1K WebP PBR texture sets, and auto-decimated Meshopt `.glb` models):
   ```bash
   stagecraft fetch "golden sunset" --type hdri --res 1k --out public/assets --json
   stagecraft fetch "travertine stone" --type texture --res 1k --out public/assets --json
   stagecraft fetch "boulder" --type model --max-tris 4000 --height 1.8 --out public/assets --json
   ```
   - For densely scattered instanced props, use a tighter `--max-tris 1500`–`2500` budget (since main, shadow, and planar reflector passes multiply per-instance triangles quickly).
   - `--type model` enforces a strict confidence cutoff and returns `{ status: "NO_MATCH", topCandidates }` instead of downloading a wrong prop. When `NO_MATCH` occurs, first broaden your search terms (e.g. broader botanical, rock, or prop categories, or real CC0 PBR textures via `--type texture`) before falling back to clean procedural geometry or ingesting a local `.glb`.
   - **Ingest any local `.glb`/`.gltf`** (normalizes `min.y = 0`, centers XZ, Meshopt-decimates with `lockBorder: true`, WebP-compresses textures, clamps PBR albedo/roughness, emits `.manifest.json`):
     ```bash
     stagecraft ingest ./raw/hero.glb --name hero --height 3.2 --max-tris 10000 --mood golden-hour --out public/assets --json
     ```
3. **Compose the scene**:
   - Boot with `createStage({ fov: 38 })` (gives `AgXToneMapping`, half-res `GTAOPass`, NaN-safe HDR sanitize before `UnrealBloomPass`, `MeshoptDecoder`-wired `gltfLoader`, and multi-pass-accurate `stats`).
   - Light with `createCoupledRig(stage, { preset, hdriUrl })` so sky, PMREM IBL, directional sun, hemisphere fill, fog, and volumetric shafts share ONE `sunDirection`.
   - Ground and scatter every object with `@stagecraft/layout` (`place`, `align`, `span`, `embed`, `scatter`), fit shadows with `fitShadowFrustum`, and guard the camera with `createObstacleSafeOrbit`.
   - Attach `attachDirectorLens(stage, { heroRoot })` (zero render overhead when `?lens` is absent).
4. **Verify in ONE pass with Director's Lens**:
   - Open `?lens=sheet` at `1280x720` to inspect **HERO + CLAY + TOP + FRONT + SIDE + HUD** in a single screenshot.
   - Run `window.__stagecraft.audit()` in DevTools/browser evaluation and fix any `floating`, `overlaps`, clipped `framing`, or exposure (`clippedWhitePct` / `crushedBlackPct`) failures until `audit.pass === true`.
   - Confirm default URL (no `?lens`) renders clean with zero chrome overlays and zero console/WebGL errors.

## 2. Art Direction & Anti-Slop Rules

- **Real-world scale & optics**: Model in real meters (1 unit = 1m). Use `fov: 38` (never wide fish-eye defaults). Set `near >= 0.1` to preserve depth precision.
- **No synthetic Canvas2D noise textures**: Fetch CC0 Poly Haven 1K WebP PBR maps (`diff`, `nor_gl`, `arm`) and enhance large surfaces with `applySurfaceWeathering` (`triplanar`, `heightBand` capillary wetness/splash, `slopeBlend` moss/dust, `macroVariation` FBM breakup).
- **One coupled sun vector**: Always drive sky disc, shadows, water speculars (`rig.sunDirection`), and `rig.addVolumetricShaft(...)` from `createCoupledRig`. Never hand-rotate sunbeams independently of shadow direction.
- **Tight shadows & safe orbit**: Call `fitShadowFrustum(rig.sunLight, castTargets)` after layout so shadow maps never clip hero plazas or shimmer. Pass walls/piers/cliffs to `createObstacleSafeOrbit(..., { colliders, minFloorY })` so orbit drags never clip inside geometry.
- **Zero floating or ungrounded props**: Never guess Y offsets by eye. Use `place(obj).on(surface)` for architecture/props and `embed(obj).into(terrain, { depth })` for boulders, cairns, and pilings on slopes. Tag every major element's `role` via layout calls or `setStagecraftMeta`.
- **Measure real cost, not reset counters**: Check `stage.stats` (`cpuRenderMs`, `rafFrameMs`, `avgFps`, `p5Fps`, `drawCalls` across all `passes`). Keep Hero cleanly at 60 FPS with minimal draw calls via `scatter()` instancing.
- **Zero unprompted UI chrome**: Ship the default URL completely clean—HUD and diagnostic overlays belong strictly behind `?lens=...`.

## 3. CLI & API Cheat Sheet

### CLI (`stagecraft`)
- `stagecraft init [--dir <path>] [--install-skill] [--json]`
- `stagecraft add <stage|rig|weathering|water|lens|index...> [--all] [--dir <path>] [--json]`
- `stagecraft fetch <query> --type <hdri|texture|model> [--res 1k|2k] [--max-tris <n>] [--height <m>] [--mood <preset>] [--out <dir>] [--json]`
- `stagecraft ingest <file.glb|.gltf> [--name <id>] [--height <m>] [--max-tris <n>] [--max-tex <px>] [--mood <preset>] [--out <dir>] [--json]`

### Stage Kit (`./stagecraft/*`)
```ts
// stage.ts
const stage = createStage({ container, fov: 38, exposure: 1.0, gtao: true, gtaoScale: 0.5, bloom: true, bloomThreshold: 1.15, bloomStrength: 0.22, shadows: true });
// StageHandle: { renderer, scene, camera, composer, gltfLoader, stats, renderHero(target?, w?, h?), onTick(fn), setRenderOverride(fn), start(), dispose() }

// rig.ts — presets: 'golden-hour' | 'overcast-mist' | 'nocturnal-neon' | 'gallery-matte'
const rig = createCoupledRig(stage, { preset: 'golden-hour', sunAzimuthDeg: 38, sunElevationDeg: 18, hdriUrl: '/assets/sky.hdr' });
await rig.ready;
rig.addVolumetricShaft({ origin: [0, 8, 0], length: 12, topRadius: 1.2, bottomRadius: 3.4, opacity: 0.16 });

// weathering.ts — composable world-space PBR shader modifier
applySurfaceWeathering(material, {
  triplanar: { scale: 0.5, sharpness: 4.0 },
  heightBand: { level: 0.0, height: 0.65, tint: '#1f2326', roughness: 0.14, darken: 0.55 },
  slopeBlend: { topColor: '#4c5b3e', topRoughness: 0.88, threshold: 0.65 },
  macroVariation: { scale: 0.14, strength: 0.18 },
});

// water.ts — mode: 'reflective-pool' | 'open-sea'
const water = createWater({ mode: 'reflective-pool', waterLevel: 0, size: [18, 28], deepColor: '#0b141a', shallowColor: '#1b313b', roughness: 0.08, waveSpeed: 0.6, waveScale: 1.4, sunDirection: rig.sunDirection });
stage.scene.add(water.mesh);
stage.onTick((dt, elapsed) => water.update(dt, elapsed));

// lens.ts — modes: ?lens=sheet | clay | ortho | bounds | hud (zero overhead when unset)
const lens = attachDirectorLens(stage, { heroRoot });
// Runtime API: window.__stagecraft.{ audit(), setLens(mode | null), getStats() }
```

### Spatial Layout (`@stagecraft/layout`)
```ts
place(prop).on(surface, { x: 2, z: -1, sink: 0.01, alignNormal: 0.2, role: 'prop' });
align(bench).against(wall, { side: 'front', margin: 0.15, role: 'prop' });
span(beam).between(pierA, pierB, { scaleToFit: true, role: 'support' });
embed(boulder).into(terrain, { x: -4, z: 3, depth: 0.35, alignNormal: 0.5, role: 'prop' });
const grass = scatter(tuftMesh, { minX: -15, maxX: 15, minZ: -15, maxZ: 15 }, {
  count: 800, minSpacing: 0.45, seed: 42, surface: terrain, avoid: [pavilion],
  avoidSplines: [{ curve: pathCurve, radius: 1.8 }], slopeRange: [0, 32], scaleRange: [0.75, 1.35], yawJitter: true, sink: 0.04, role: 'foliage',
});
fitShadowFrustum(rig.sunLight, [heroRoot, propsGroup], { padding: 1.0, texelSnap: true });
const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
  target: { x: 0, y: 2.0, z: 0 }, fov: 38, minFloorY: 0.4, colliders: [wallsGroup], clearance: 0.45,
});
stage.onTick(() => orbit.update());
```

## 4. Director's Lens Audit Checklist

| Mode / Call | What to Verify |
|---|---|
| `?lens=sheet` | **HERO** (16:9 look-dev), **CLAY** (pure geometry/shadow read), **TOP / FRONT / SIDE** (orthographic grounding, alignment, silhouette), **HUD** (`FPS`, `rAF ms`, `CPU ms`, multi-pass `calls`, `tris`, live float/overlap counts). |
| `?lens=clay` / `?lens=ortho` / `?lens=bounds` | Isolate shading/silhouette defects, check orthographic alignment, or visualize color-coded role `Box3Helper` bounds. |
| `window.__stagecraft.audit()` | Returns `{ pass, exposure: { p5, p50, p95, clippedWhitePct, crushedBlackPct }, floating, overlaps, framing: { visibleCornerRatio, viewportCoveragePct, clippedEdges }, perf }`. Target: `floating.length === 0`, `overlaps.length === 0`, `clippedWhitePct < 25`, `crushedBlackPct < 60`, `visibleCornerRatio >= 0.75`. |
