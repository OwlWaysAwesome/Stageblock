export {
  createStage,
  DEFAULT_MAX_DRAW_CALLS,
  DEFAULT_MIN_AVG_FPS,
  type OpticalPassOptions,
  type StageHandle,
  type StageOptions,
  type StageStats,
} from './stage';

export {
  createPhysicalSky,
  type PhysicalSkyHandle,
  type PhysicalSkyOptions,
  type SetTimeOptions,
} from './sky';

export {
  createInteriorPortalController,
  type InteriorLightSpec,
  type InteriorPortalHandle,
  type InteriorPortalOptions,
  type PortalZone,
} from './portal';

export {
  createCoupledRig,
  type CoupledRigHandle,
  type CoupledRigOptions,
  type RigPreset,
  type VolumetricShaftOptions,
} from './rig';

export {
  applySurfaceWeathering,
  ensureAoMapChannel,
  type CavityAoOptions,
  type FarWeatheringOptions,
  type HeightBandOptions,
  type MacroVariationOptions,
  type SlopeBlendOptions,
  type SpecularAAOptions,
  type SurfaceWeatheringOptions,
  type TriplanarOptions,
} from './weathering';

export {
  createWater,
  type WaterHandle,
  type WaterMode,
  type WaterOptions,
} from './water';

export {
  createFoliageCards,
  createVolumetricFoliage,
  loadVolumetricFoliage,
  type FoliageCardHandle,
  type FoliageCardMode,
  type FoliageCardOptions,
  type VolumetricFoliageHandle,
  type VolumetricFoliageOptions,
  type VolumetricFoliagePreset,
  type VolumetricFoliageTextures,
} from './foliage';

export {
  loadAssetManifest,
  loadPbrMaterial,
  loadFoliageCard,
  loadModel,
  resolveHdriUrl,
  resolveManifestRelativeUrl,
  type LoadedFoliageCard,
  type LoadedModel,
  type LoadedPbrMaterial,
  type LoadFoliageCardOptions,
  type LoadModelOptions,
  type LoadPbrMaterialOptions,
  type StageblockAssetManifest,
} from './assets';

export {
  attachDirectorLens,
  type AuditReport,
  type DirectorLensHandle,
  type DirectorLensOptions,
  type ExposureAudit,
  type FloatingIssue,
  type FramingAudit,
  type LensMode,
  type OverlapIssue,
  type StageblockGlobalAPI,
} from './lens';

export {
  createGaussianSplat,
  decodeDotSplatBuffer,
  decodeSpzBuffer,
  loadSplat,
  type GaussianSplatHandle,
  type GaussianSplatOptions,
  type ParsedSplatData,
  type SplatAssetManifest,
} from './splats';
