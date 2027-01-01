# Third-Party Notices

Stageblock incorporates concepts, curated art-direction presets, anti-slop diagnostic heuristics, and shader-lighting patterns adapted from the following open-source project under the MIT License:

## `StarKnightt/world-taste`

- **Source:** https://github.com/StarKnightt/world-taste
- **Copyright:** Copyright (c) Prasenjit Nayak
- **License:** MIT License

What Stageblock v3.2.0 adapts natively from `world-taste`:
- 21 outdoor/urban art-direction preset profiles (sun/fill/fog values, signature palette, and failure modes), extended with 4 Stageblock non-outdoor presets (`gallery-museum-daylight`, `clean-product-studio`, `underwater-coral-reef`, `orbital-scifi-bay`) in `packages/cli/src/artDirections.ts`.
- Pre-build `DECLARE` block, `REALISM / DENSITY / LIFE` dials, and 6-category anti-slop critique heuristics (`light`, `color`, `surfaces`, `placement`, `motion`, `frame`).
- License-filtered Wikimedia Commons reference-photo collection workflow (confined strictly inside `.stageblock/refs/` in Stageblock) and `OBSERVATIONS.md` notes template.
- Contact-sheet layout, pixel anti-slop metrics, and `0.25x` slow-motion frame-strip verification (`packages/cli/src/visualCheck.ts`, `inspect.ts`, `stage.ts`).
- Shadow-masked backlit foliage translucency & sky-sheen clamp patterns (`registry/blocks/foliage.ts`), sunlit-ground specular veil suppression (`registry/blocks/terrain.ts`), dual-color horizontal haze / analytic valley mist / dusk sunline / Blue Hour `t = 0.86` keyframe (`registry/blocks/sky.ts`), and WebGPU/TSL thin-foliage & sunlit-ground helpers (`registry/blocks/webgpu.ts`).

### MIT License Text

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
