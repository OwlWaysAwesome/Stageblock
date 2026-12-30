export {
  getStageblockMeta,
  setStageblockMeta,
  type PlacementRelation,
  type StageblockMeta,
} from './types.js';

export {
  createSurfaceIndex,
  type SurfaceIndex,
  type SurfaceIndexOptions,
  type SurfaceRaycastHit,
} from './spatialIndex.js';

export {
  place,
  align,
  span,
  embed,
  sampleSurfaceDown,
  faceToward,
  distributeAlong,
  type PlacementAnchor,
  type PlacementFootprint,
  type PlaceOnOptions,
  type AlignSide,
  type AlignAgainstOptions,
  type SpanBetweenOptions,
  type EmbedIntoOptions,
  type SurfaceSample,
  type FaceTowardTarget,
  type FaceTowardOptions,
  type DistributeAlongOptions,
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
