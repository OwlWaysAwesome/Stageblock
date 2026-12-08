export {
  getStagecraftMeta,
  setStagecraftMeta,
  type PlacementRelation,
  type StagecraftMeta,
} from './types.js';

export {
  place,
  align,
  span,
  embed,
  sampleSurfaceDown,
  type PlaceOnOptions,
  type AlignSide,
  type AlignAgainstOptions,
  type SpanBetweenOptions,
  type EmbedIntoOptions,
  type SurfaceSample,
} from './place.js';

export {
  scatter,
  type ScatterBounds,
  type AvoidSpline,
  type ScatterOptions,
} from './scatter.js';

export {
  fitShadowFrustum,
  type FitShadowFrustumOptions,
  type FitShadowFrustumResult,
} from './shadows.js';

export {
  createObstacleSafeOrbit,
  type ObstacleSafeOrbitOptions,
  type ObstacleSafeOrbitHandle,
} from './camera.js';
