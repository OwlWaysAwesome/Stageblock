export {
  createStage,
  DepthOfFieldPass,
  LutPass,
  createProceduralLutTexture,
  loadCubeLut,
  DEFAULT_MAX_DRAW_CALLS,
  DEFAULT_MIN_AVG_FPS,
  type CameraOverrideSpec,
  type DofPassOptions,
  type LutPassOptions,
  type LutPreset,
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
  type SkyCloudStyle,
  type SkyCloudsOptions,
} from './sky';

export {
  createCascadedShadows,
  type CsmHandle,
  type CsmOptions,
  type CsmSplitMode,
} from './csm';

export {
  createReflectionProbe,
  createProbeController,
  type ProbeControllerHandle,
  type ProbeControllerOptions,
  type ProbeIrradiance,
  type ProbeVolumeSpec,
  type ReflectionProbeHandle,
  type ReflectionProbeOptions,
} from './probes';

export {
  createTerrain,
  type TerrainCarveProfile,
  type TerrainHandle,
  type TerrainLayerSpec,
  type TerrainOptions,
  type TerrainSplineCarveSpec,
} from './terrain';

export {
  createParticleSystem,
  type ParticleEmitterShape,
  type ParticlePreset,
  type ParticleSystemHandle,
  type ParticleSystemOptions,
} from './fx';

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
  createSplineRiver,
  createWaterfall,
  type SplineRiverHandle,
  type SplineRiverOptions,
  type WaterHandle,
  type WaterMode,
  type WaterOptions,
  type WaterfallHandle,
  type WaterfallOptions,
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
  QUALITY_PROFILE_BUDGETS_MB,
  getDefaultKtx2Loader,
  getQualityProfileSettings,
  loadAssetManifest,
  loadFoliageCard,
  loadKtx2Texture,
  loadModel,
  loadPbrMaterial,
  resolveHdriUrl,
  resolveManifestFiles,
  resolveManifestRelativeUrl,
  type AssetProfileVariant,
  type AssetTextureFormat,
  type Ktx2Codec,
  type Ktx2Supercompression,
  type LoadedFoliageCard,
  type LoadedModel,
  type LoadedPbrMaterial,
  type LoadFoliageCardOptions,
  type LoadModelOptions,
  type LoadPbrMaterialOptions,
  type PhysicalMaterialOptions,
  type QualityProfile,
  type QualityProfileSettings,
  type StageblockAssetManifest,
} from './assets';

export {
  createMaterialRecipe,
  applySubsurfaceWrap,
  applySugarSparkle,
  type MaterialRecipeKind,
  type MaterialRecipeOptions,
  type SubsurfaceWrapOptions,
  type SugarSparkleOptions,
} from './materials';

export {
  attachDirectorLens,
  type AuditReport,
  type BoxSummary,
  type DirectorLensHandle,
  type DirectorLensOptions,
  type ExposureAudit,
  type FloatingIssue,
  type FramingAudit,
  type LensMode,
  type OverlapIssue,
  type SceneBoundsSummary,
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

export {
  createArchGeometry,
  createArch,
  getMoldingProfile,
  createMoldingGeometry,
  createMolding,
  createSplineSweepGeometry,
  createSplineSweep,
  csgBoolean,
  csgUnion,
  csgSubtract,
  csgIntersect,
  createCsgMesh,
  createBranchingTreeGeometry,
  createBranchingTree,
  type ArchProfileKind,
  type ArchOptions,
  type MoldingProfileKind,
  type MoldingOptions,
  type SweepProfileSpec,
  type SplineSweepOptions,
  type CsgOperation,
  type CsgOperand,
  type CsgOptions,
  type TreeStyle,
  type BranchingTreeOptions,
  type BranchingTreeGeometrySet,
} from './geo';

export {
  latLonToLocalMeters,
  localMetersToLatLon,
  decodeTerrariumPixel,
  parseOsmBuildingHeight,
  parseOverpassGeoContext,
  buildGeoTerrainGeometry,
  buildBuildingGeometry,
  createGeoContext,
  loadGeoContext,
  type GeoProviderKind,
  type DemProviderKind,
  type GeoBuildingFeature,
  type GeoRoadFeature,
  type GeoWaterFeature,
  type GeoDemGrid,
  type GeoTiles3dDescriptor,
  type GeoContextData,
  type GeoManifest,
  type DecodedPngImage,
  type GeoContextBuildOptions,
  type GeoContextHandle,
  type LoadGeoContextOptions,
} from './tiles';

export {
  isWebGpuBrowserApiAvailable,
  detectWebGpuCapability,
  createTslPbrMaterial,
  adaptStageHandleToWebGpu,
  createWebGpuStage,
  createForwardStage,
  attachWebGpuDirectorApi,
  type WebGpuBackendKind,
  type WebGpuAdapterInfo,
  type WebGpuCapabilityReport,
  type NavigatorGpuLike,
  type NavigatorWithGpuLike,
  type DetectWebGpuOptions,
  type TslPbrMaterialOptions,
  type TslMaterialResult,
  type WebGpuRendererLike,
  type WebGpuPostProcessingLike,
  type WebGpuStageHandle,
  type WebGpuStageOptions,
  type ForwardStageOptions,
  type ForwardStageResult,
  type WebGpuDirectorOptions,
} from './webgpu';
