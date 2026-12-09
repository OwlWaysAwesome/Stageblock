import v1TelemetryRaw from '../../../gauntlet/showdown_telemetry.json';
import v2TelemetryRaw from '../../../gauntlet/showdown_v2_telemetry.json';

export type SceneId = '03-highland' | '04-alley' | '01-pavilion' | '02-atrium' | '05-gallery';

export interface BaselineSceneTelemetry {
  sceneLoc: number;
  fileCount: number;
  bundleGzipKB: number;
  assetsMB: number;
  avgFps: number;
  p5Fps: number;
  rafFrameMs: number;
  cpuRenderMs: number;
  drawCalls: number;
  passes: number;
  triangles: number;
  chromeFree: boolean;
  consoleErrors: number;
}

export interface StageblockSceneTelemetry extends BaselineSceneTelemetry {
  audit: {
    pass: boolean;
    warnings: string[];
    budgetWarnings: string[];
    floatingCount: number;
    overlapsCount: number;
    framing: {
      visibleCornerRatio: number;
      viewportCoveragePct: number;
      clippedEdges: string[];
    };
  };
  screenshots: {
    sheetQuery: string;
  };
}

export interface V2SummaryTelemetry {
  baselineTotalSceneLoc: number;
  stagecraftV2TotalSceneLoc: number;
  sceneLocDeltaPct: number;
  baselineTotalFiles: number;
  stagecraftV2TotalFiles: number;
  baselineAvgBundleGzipKB: number;
  stagecraftV2AvgBundleGzipKB: number;
  stagecraftV2TotalAssetsMB: number;
  stagecraftV2AvgAssetsMB: number;
  baselineAvgFps: number;
  stagecraftV2AvgFps: number;
  stagecraftV2AuditPassRate: string;
  stagecraftV2ZeroWarningsRate: string;
  baselineChromeFreeRate: string;
  stagecraftV2ChromeFreeRate: string;
  totalConsoleErrorsAcrossAll10: number;
  totalConsoleWarningsAcrossAll10: number;
}

interface ShowdownV2Json {
  baseline: Record<SceneId, BaselineSceneTelemetry>;
  stagecraft_v2: Record<SceneId, StageblockSceneTelemetry>;
  summary: V2SummaryTelemetry;
}

interface ShowdownV1Json {
  stagecraft: {
    '04-alley': BaselineSceneTelemetry;
  };
}

const v2Data = v2TelemetryRaw as unknown as ShowdownV2Json;
const v1Data = v1TelemetryRaw as unknown as ShowdownV1Json;

export interface SceneMeta {
  id: SceneId;
  label: string;
  subtitle: string;
  takeaway: string;
  baselineHero: string;
  stageblockHero: string;
  stageblockSheet: string;
  baselineDemoUrl: string;
  stageblockDemoUrl: string;
  stageblockSheetUrl: string;
  baseline: BaselineSceneTelemetry;
  stageblock: StageblockSceneTelemetry;
}

const SCENE_DESCRIPTORS: Array<{
  id: SceneId;
  label: string;
  subtitle: string;
  takeaway: string;
}> = [
  {
    id: '03-highland',
    label: '03 Highland',
    subtitle: 'Overcast Scottish coastal headland, sea surf, cairn, and wind-bent pines',
    takeaway:
      'Decisive Stageblock win: depthSampler shoreline foam, maxSlopeDeg grounding, and CC0 mossy boulders cut Scene LOC by 29.8% at locked 60 FPS.',
  },
  {
    id: '04-alley',
    label: '04 Alley Holdout',
    subtitle: 'Unseen Holdout 1: rain-slicked midnight lantern steps and neon puddle reflections',
    takeaway:
      'Turnaround from v0.1: single half-res shared reflector, batching, and specularAA jumped 47.8 to 60.0 FPS and cut draw calls 1,300 to 334.',
  },
  {
    id: '01-pavilion',
    label: '01 Pavilion',
    subtitle: 'Golden-hour travertine colonnade, saucer dome oculus, and reflecting basin',
    takeaway:
      'Stageblock delivers coupled oculus sun shadows, travertine grain, and zero floating props in 13.1% fewer lines; Baseline holds sunset sky warmth.',
  },
  {
    id: '02-atrium',
    label: '02 Atrium',
    subtitle: 'Moody brutalist concrete hall, flooded floor, and patina bronze monolith',
    takeaway:
      'Clean canvas in 32.1% fewer lines plus section-cut orthographic sheets; Baseline still edges raw board-formed pier sharpness and dark contrast.',
  },
  {
    id: '05-gallery',
    label: '05 Gallery Holdout',
    subtitle: 'Unseen Holdout 2: minimalist plaster gallery, wide-plank oak, and vitrine brass',
    takeaway:
      'Clean museum viewport without UI clutter and louver skylight shadows; Baseline retains whiter coffered ceiling tone and lighter CPU budget.',
  },
];

export const SCENES: SceneMeta[] = SCENE_DESCRIPTORS.map((desc) => {
  const baseline = v2Data.baseline[desc.id];
  const stageblock = v2Data.stagecraft_v2[desc.id];
  const sheetQuery = stageblock.screenshots.sheetQuery || '?lens=sheet';
  return {
    ...desc,
    baselineHero: `./stills/base_${desc.id}_hero.webp`,
    stageblockHero: `./stills/sc2_${desc.id}_hero.webp`,
    stageblockSheet: `./stills/sc2_${desc.id}_sheet.webp`,
    baselineDemoUrl: `./demos/baseline/${desc.id}/index.html`,
    stageblockDemoUrl: `./demos/stagecraft-v2/${desc.id}/index.html`,
    stageblockSheetUrl: `./demos/stagecraft-v2/${desc.id}/index.html${sheetQuery}`,
    baseline,
    stageblock,
  };
});

export const SUMMARY: V2SummaryTelemetry = v2Data.summary;
export const ALLEY_V1 = v1Data.stagecraft['04-alley'];
export const ALLEY_V2 = v2Data.stagecraft_v2['04-alley'];

export function pctDelta(before: number, after: number): number {
  if (before === 0) return 0;
  return ((after - before) / before) * 100;
}

export function formatPassRate(raw: string): string {
  return raw.replace('/', ' of ');
}
