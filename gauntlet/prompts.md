# Stagecraft Gauntlet Benchmark Specification

## Benchmark Rules

- **Model & Harness**: Antigravity + Gemini 4 Neon (built-in browser subagent), `1280x720` viewport.
- **Clean-Room Baseline Guardrails**:
  - Blind neutral workers with zero custom 3D skills loaded.
  - 1 initial build (`npm run build` only, zero browser views).
  - Strictly up to 2 browser polish passes using the exact polish prompt:
    > Inspect the rendered scene in the browser and fix the biggest visual, layout, lighting, or performance issues.
- **Hardware Telemetry**: Consistent hardware telemetry captured sequentially on the same machine.

## Locked Prompts (Verbatim)

### Prompt 1 (`01-pavilion`)

> Build an interactive 3D Three.js scene of a monumental travertine stone pavilion at golden hour: a stepped circular plinth supporting 8 classical columns with capitals, curved stone arches spanning between them, a ribbed shallow dome with a central oculus casting a dramatic shaft of sunlight onto a sunken bronze basin in the center. Smooth orbit controls, 60 FPS.

### Prompt 2 (`02-atrium`)

> Build an interactive 3D Three.js scene of a moody brutalist concrete atrium with a shallow dark reflective flooded floor, monumental recessed wall niches, massive angled concrete piers, an overhead skylight slot letting cool overcast light and faint mist filter down onto a weathered bronze monolith on a raised stone dais, and subtle warm architectural uplights. Smooth orbit controls, 60 FPS.

### Prompt 3 (`03-highland`)

> Build an interactive 3D Three.js scene of a misty Scottish coastal highland at overcast dawn: sculpted rocky cliffs sloping down into a dark wind-rippled sea cove, an old weathered stone cairn and timber jetty jutting into the water, scattered mossy boulders and wind-bent coastal pines that follow the terrain slope without floating or clipping into the path, plus gentle rolling sea mist. Smooth orbit controls, 60 FPS.

### Prompt 4 (`04-alley` — Unseen Holdout, `nocturnal-neon`)

Run both Clean-Room Baseline and Stagecraft under the exact same Pass 0 + 2 polish passes rule.

> Build an interactive 3D Three.js scene of a rain-slicked midnight lantern alleyway: wet cobbled stone steps descending between dark weathered timber storefronts with overhanging eaves, glowing warm paper lanterns swaying gently under the awnings, dark reflective rain puddles catching warm lantern light and subtle distant cyan-magenta neon glow, plus drifting midnight mist. Smooth orbit controls, 60 FPS.
