# @stageblock/layout

Simple, deterministic 3D placement helpers, Poisson-disk scattering, shadow frustum fitting, and collision-safe OrbitControls for Three.js (`v2.0.0`, works with `three@0.174` through `three@latest`).

## Install

```bash
npm install @stageblock/layout three
```

## Main Helpers

- **Placement (`place`, `align`, `span`, `embed`):** Put objects flush onto floors or sloped terrain, line props up against walls, span beams between two supports, and embed rocks or trunks naturally into the ground.
- **Scattering (`scatter`):** Spread trees, rocks, grass, or props across terrain with natural minimum spacing, height and slope filters, and avoidance zones around hero objects or paths.
- **Shadows and Camera (`fitShadowFrustum`, `createObstacleSafeOrbit`):** Fit directional light shadow cameras tightly around your scene and keep user OrbitControls from clipping through floors, walls, or ceilings.

```ts
import { place, align, span, embed, scatter, fitShadowFrustum, createObstacleSafeOrbit } from '@stageblock/layout';

place(plinth).on(terrain, { x: 0, z: 0, sink: 0.02, role: 'support' });
align(bench).against(wall, { side: 'front', margin: 0.12, role: 'prop' });
span(beam).between(pierLeft, pierRight, { scaleToFit: true, role: 'support' });
embed(boulder).into(terrain, { x: -4, z: 3, depth: 0.35, alignNormal: 0.5, role: 'prop' });
```

## Links

- Repository: [https://github.com/OwlWaysAwesome/Stageblock](https://github.com/OwlWaysAwesome/Stageblock)
- License: MIT
