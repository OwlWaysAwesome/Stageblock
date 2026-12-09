# @stageblock/layout

Deterministic spatial placement, seeded Poisson-disk scattering, tight directional shadow frustum fitting, and obstacle/ceiling-safe `OrbitControls` for Three.js (`v0.4.0`).

## Install

```bash
npm install @stageblock/layout three
```

## API

### Semantic Placement (`place`, `align`, `span`, `embed`)

Every helper updates world matrices cleanly and tags `userData.stageblock` metadata (`groundedOn`, `alignedTo`, `spannedBetween`, `embeddedIn`, plus optional `boundsShape: 'cylinder'` for circular terraces/columns) so spatial audits understand intentional architectural connections. Use `anchor: 'origin'` on `place()` / `embed()` when positioning asymmetric piers or cantilevered geometry by authored pivot instead of AABB center.

```ts
import { place, align, span, embed } from '@stageblock/layout';

place(plinth).on(terrain, { x: 0, z: 0, sink: 0.02, role: 'support', boundsShape: 'cylinder' });
place(pier).on(floor, { x: 4, z: -2, anchor: 'origin', role: 'support' });
align(bench).against(wall, { side: 'front', margin: 0.12, role: 'prop' });
span(lintel).between(pierLeft, pierRight, { scaleToFit: true, role: 'support' });
embed(boulder).into(terrain, { x: -4, z: 3, depth: 0.35, alignNormal: 0.5, role: 'prop' });
```

### Deterministic Poisson Scatter (`scatter`)

Fast Bridson Poisson-disk distribution with terrain raycast grounding, slope & elevation filtering (`heightRange`, `maxSlopeDeg`), exclusion boxes (`avoid`), path/spline clearances (`avoidSplines`), and automatic forwarding of `customDepthMaterial` / `customDistanceMaterial` onto generated `THREE.InstancedMesh` instances.

```ts
import { scatter } from '@stageblock/layout';

const foliage = scatter(foliageTemplate, { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, {
  count: 180,
  minSpacing: 0.65,
  seed: 42,
  surface: terrain,
  avoid: [courtyardWalls],
  heightRange: [0.2, 8.0],
  maxSlopeDeg: 32,
  scaleRange: [0.85, 1.2],
  yawJitter: true,
  role: 'foliage',
});
```

### Shadow Frustum Fitting & Safe Orbit (`fitShadowFrustum`, `createObstacleSafeOrbit`)

```ts
import { fitShadowFrustum, createObstacleSafeOrbit } from '@stageblock/layout';

fitShadowFrustum(sunLight, [heroGroup, foliage], { padding: 0.8, texelSnap: true });

const orbit = createObstacleSafeOrbit(camera, renderer.domElement, {
  target: { x: 0, y: 1.4, z: 0 },
  fov: 38,
  minFloorY: 0.4,
  maxCeilingY: 4.0,
  minPolarAngle: 0.25,
  colliders: [courtyardWalls],
  clearance: 0.45,
});
```

## Links

- Repository: [https://github.com/OwlWaysAwesome/Stageblock](https://github.com/OwlWaysAwesome/Stageblock)
- License: MIT
