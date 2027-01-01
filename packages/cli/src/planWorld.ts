import fs from 'node:fs/promises';
import path from 'node:path';
import { matchArtDirection } from './artDirections.js';
import type { ArtDirectionPreset, CameraFramingPreset, WorldDials } from './types.js';

export type WorldEnvironmentType = 'indoor' | 'outdoor' | 'urban' | 'underwater' | 'space' | 'studio';
export type WorldLightingMood = 'golden' | 'noon' | 'overcast' | 'twilight' | 'night' | 'studio' | 'neon' | 'underwater';
export type WorldWetness = 'dry' | 'damp' | 'rainy' | 'submerged';

export interface WorldDnaProfile {
  environment: WorldEnvironmentType;
  lightingMood: WorldLightingMood;
  wetness: WorldWetness;
  architecturalDensity: 'none' | 'low' | 'medium' | 'high';
  organicDensity: 'none' | 'low' | 'medium' | 'high';
  interactive: boolean;
  actionMotion: boolean;
  palette: {
    primary: string;
    secondary: string;
    accent: string;
    fogColor: string;
  };
}

export interface ProceduralPbrRecipe {
  role: string;
  pattern: 'fbm' | 'ridged' | 'voronoi' | 'bricks' | 'tiles' | 'wood' | 'brushed' | 'fabric';
  colorA: string;
  colorB: string;
  roughnessRange: [number, number];
  useParallax: boolean;
  usePuddles: boolean;
}

export interface WorldDeclareBlock {
  world: string;
  time: WorldLightingMood;
  heroShot: string;
  directionId: string;
  directionName: string;
  cameraFraming: CameraFramingPreset;
  dials: WorldDials;
}

export interface WorldBlueprint {
  version: 2;
  /** Matches `BlueprintSpec.subject` for `validate_blueprint`. */
  subject: string;
  generatedAt: string;
  declare: WorldDeclareBlock;
  artDirection: {
    id: string;
    name: string;
    sun: ArtDirectionPreset['sun'];
    fill: ArtDirectionPreset['fill'];
    fog: ArtDirectionPreset['fog'];
    exposure: number;
    palette: string[];
    signature: string;
    killsIt: string[];
  };
  referencePlan: Record<string, string[]>;
  worldDna: WorldDnaProfile;
  recommendedBlocks: string[];
  visualPipeline: {
    enable: string[];
    disable: string[];
  };
  proceduralPbrPalette: ProceduralPbrRecipe[];
  compositionZones: {
    foreground: string;
    hero: string;
    midground: string;
    backdrop: string;
  };
  cameraShots: Array<{
    name: string;
    purpose: string;
    fov: number;
  }>;
  /** Compatible with `validate_blueprint`. */
  realWorldDimensionsMeters: Record<string, number>;
  /** Macro scene extent metadata (kept separate from `realWorldDimensionsMeters` so hero bounds remain consistent). */
  worldExtentMeters?: Record<string, number>;
  /** Compatible with `validate_blueprint`. */
  materials: string[];
  /** Compatible with `validate_blueprint` — explicitly guards against off-vibe assets. */
  doNotHallucinate: string[];
  performanceBudget: {
    maxDrawCalls: number;
    maxTriangles: number;
    maxPasses: number;
    targetFps: number;
  };
}

export interface CompileWorldBlueprintOptions {
  dials?: Partial<WorldDials>;
  direction?: string;
  cameraFraming?: CameraFramingPreset;
}

export interface PlanWorldOptions extends CompileWorldBlueprintOptions {
  /** Natural-language world description (e.g. `"rainy Tokyo neon alley at midnight"`). */
  world: string;
  /** Optional project directory where `.stageblock/blueprint.json` should be written. */
  dir?: string;
  /** Optional explicit output file path (overrides `<dir>/.stageblock/blueprint.json`). */
  outPath?: string;
  /** Write `.stageblock/blueprint.json` to disk (default `true` when `dir` or `outPath` is given). */
  write?: boolean;
}

export interface PlanWorldResult {
  status: 'OK';
  blueprint: WorldBlueprint;
  writtenPath?: string;
}

export const DEFAULT_WORLD_DIALS: WorldDials = {
  realism: 6,
  density: 7,
  life: 6,
};

function clampDial(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(10, Math.round(value)));
}

const KEYWORD_REGEX_CACHE = new Map<string, RegExp>();

function keywordToRegex(word: string): RegExp {
  let re = KEYWORD_REGEX_CACHE.get(word);
  if (!re) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    // Match whole word(s) with common English inflections (plurals/participles) without matching unrelated substrings
    // (e.g. "marsh" won't match "mars", "terrain"/"train" won't match "rain", "mushrooms" won't match "room", "seamless" won't match "sea").
    re = new RegExp(`(?<![a-z0-9])${escaped}(?:s|es|ed|ing|y|ly)?(?![a-z0-9])`, 'i');
    KEYWORD_REGEX_CACHE.set(word, re);
  }
  return re;
}

function hasAny(text: string, words: string[]): boolean {
  return words.some((w) => keywordToRegex(w).test(text));
}

/**
 * Deterministically analyzes any natural-language world prompt and compiles a vibe-agnostic
 * `.stageblock/blueprint.json` ("World DNA") specifying *only* the Stage Kit blocks,
 * visual pipeline steps, procedural PBR recipes, scale zones, and anti-hallucination guardrails
 * needed for that specific world — zero hardcoded coastal/default mesh bias.
 */
export function compileWorldBlueprint(
  worldPrompt: string,
  opts?: CompileWorldBlueprintOptions,
): WorldBlueprint {
  const prompt = worldPrompt.trim() || 'custom 3D world';
  const lower = prompt.toLowerCase();
  const dials: WorldDials = {
    realism: clampDial(opts?.dials?.realism, DEFAULT_WORLD_DIALS.realism),
    density: clampDial(opts?.dials?.density, DEFAULT_WORLD_DIALS.density),
    life: clampDial(opts?.dials?.life, DEFAULT_WORLD_DIALS.life),
  };
  const cameraFraming: CameraFramingPreset = opts?.cameraFraming ?? 'ground-level';

  const isStudio = hasAny(lower, ['studio', 'product', 'watch', 'sneaker', 'turntable', 'showcase', 'car studio', 'white backdrop', 'minimalist pedestal']);
  const isUnderwater = hasAny(lower, ['underwater', 'submerged', 'coral', 'abyss', 'reef', 'atlantis', 'ocean floor', 'deep sea']);
  const isSpace = hasAny(lower, ['space', 'orbital', 'asteroid', 'lunar', 'moon', 'mars', 'sci-fi station', 'starship', 'nebula', 'exoplanet']);
  const isIndoor =
    !isStudio &&
    hasAny(lower, ['interior', 'room', 'gallery', 'museum', 'cabin', 'hall', 'cathedral', 'corridor', 'subway', 'kitchen', 'library', 'office', 'dungeon', 'temple interior', 'cave', 'bunker', 'loft']);
  const isUrban =
    !isIndoor &&
    !isStudio &&
    hasAny(lower, ['city', 'alley', 'street', 'plaza', 'cyber', 'cyberpunk', 'tokyo', 'neon', 'town', 'village', 'courtyard', 'station', 'downtown', 'noir', 'medieval street', 'market']);

  const environment: WorldEnvironmentType = isStudio
    ? 'studio'
    : isUnderwater
      ? 'underwater'
      : isSpace
        ? 'space'
        : isIndoor
          ? 'indoor'
          : isUrban
            ? 'urban'
            : 'outdoor';

  const isNeon = hasAny(lower, ['neon', 'cyber', 'cyberpunk', 'synthwave', 'hologram', 'blade runner', 'retrowave']);
  const isNight = hasAny(lower, ['night', 'midnight', 'moonlit', 'dark', 'noir']);
  const isTwilight = hasAny(lower, ['twilight', 'sunset', 'dusk', 'sunrise', 'dawn']);
  const isOvercast = hasAny(lower, ['overcast', 'fog', 'mist', 'storm', 'gloomy', 'cloudy', 'rain', 'snow', 'winter']);
  const isNoon = hasAny(lower, ['noon', 'midday', 'bright', 'desert', 'tropical', 'sunny']);

  const lightingMood: WorldLightingMood = isStudio
    ? 'studio'
    : isUnderwater
      ? 'underwater'
      : isNeon
        ? 'neon'
        : isNight
          ? 'night'
          : isTwilight
            ? 'twilight'
            : isOvercast
              ? 'overcast'
              : isNoon
                ? 'noon'
                : 'golden';

  const isRainy = hasAny(lower, ['rain', 'wet', 'puddle', 'storm', 'monsoon', 'slick']);
  const isDamp = hasAny(lower, ['mist', 'fog', 'swamp', 'moss', 'cave', 'harbor', 'coastal', 'marsh', 'dew']);
  const wetness: WorldWetness = isUnderwater ? 'submerged' : isRainy ? 'rainy' : isDamp ? 'damp' : 'dry';

  const isOrganicHeavy = hasAny(lower, ['forest', 'jungle', 'woods', 'garden', 'meadow', 'island', 'valley', 'mountain', 'swamp', 'botanical', 'park', 'oasis']);
  const isDesert = hasAny(lower, ['desert', 'dune', 'canyon', 'mars', 'wasteland', 'salt flat', 'monolith']);
  const isArchHeavy =
    isIndoor ||
    isUrban ||
    hasAny(lower, ['temple', 'ruin', 'castle', 'brutalist', 'tower', 'bridge', 'fortress', 'palace', 'cathedral', 'arch', 'monolith', 'station', 'corridor']);
  const interactive = hasAny(lower, ['walk', 'explore', 'playable', 'game', 'tour', 'interactive', 'door', 'fps', 'first-person', 'maze']);
  const actionMotion = hasAny(lower, ['race', 'chase', 'flying', 'speed', 'rollercoaster', 'drone', 'action', 'fast', 'sweep']);

  const architecturalDensity: WorldDnaProfile['architecturalDensity'] = isArchHeavy
    ? 'high'
    : isStudio || isSpace
      ? 'medium'
      : isOrganicHeavy
        ? 'low'
        : 'medium';

  const organicDensity: WorldDnaProfile['organicDensity'] = isOrganicHeavy
    ? 'high'
    : isStudio || isSpace || (isIndoor && !hasAny(lower, ['plant', 'greenhouse', 'botanical']))
      ? 'none'
      : isUrban || isDesert
        ? 'low'
        : 'medium';

  // Build vibe-appropriate palette
  const palette = isNeon
    ? { primary: '#1e2433', secondary: '#111520', accent: '#ff48b0', fogColor: '#131a2c' }
    : isUnderwater
      ? { primary: '#2d5c66', secondary: '#163844', accent: '#56d8c8', fogColor: '#0e3a4a' }
      : isDesert
        ? { primary: '#c98a5b', secondary: '#8c5332', accent: '#e8c499', fogColor: '#d9b58e' }
        : isStudio
          ? { primary: '#e6e8ec', secondary: '#cfd4dc', accent: '#2f6feb', fogColor: '#eef0f4' }
          : isSpace
            ? { primary: '#4a505c', secondary: '#242933', accent: '#52b8ff', fogColor: '#090d16' }
            : isIndoor
              ? { primary: '#c8bfb2', secondary: '#59483b', accent: '#e2a858', fogColor: '#2c2621' }
              : isNight
                ? { primary: '#2c3545', secondary: '#181e29', accent: '#f5b553', fogColor: '#101826' }
                : { primary: '#8e8476', secondary: '#4d5d44', accent: '#d99b52', fogColor: '#9fb4c7' };

  // Select ONLY needed Stage Kit blocks
  const blocks = new Set<string>(['stage', 'materials', 'weathering', 'lens']);
  if (environment === 'outdoor' || environment === 'urban') blocks.add('sky');
  if (environment === 'outdoor' && !isSpace) {
    blocks.add('terrain');
    blocks.add('csm');
  }
  if (architecturalDensity === 'high' || architecturalDensity === 'medium') {
    blocks.add('architecture');
  }
  if (isUrban || isIndoor || hasAny(lower, ['ruin', 'aged', 'gritty', 'worn', 'road', 'street', 'industrial', 'cyber'])) {
    blocks.add('decals');
  }
  if (organicDensity === 'high' || organicDensity === 'medium') {
    blocks.add('foliage');
  }
  if (hasAny(lower, ['water', 'river', 'lake', 'ocean', 'sea', 'harbor', 'pond', 'canal', 'coastal']) && !isUnderwater) {
    blocks.add('water');
  }
  if (wetness === 'rainy' || isIndoor || isStudio || hasAny(lower, ['mirror', 'marble', 'polished', 'glass', 'reflective'])) {
    blocks.add('probes');
  }
  if (isRainy || isUnderwater || isNeon || isSpace || hasAny(lower, ['dust', 'snow', 'ash', 'fire', 'spark', 'mist', 'fog', 'volumetric'])) {
    blocks.add('fx');
  }
  if (interactive) {
    blocks.add('controller');
    blocks.add('interact');
  }

  // Selective 15-step visual pipeline (enable vs disable)
  const enable: string[] = [
    'procedural-pbr-maps',
    'normal-roughness-ao-maps',
    'soft-shadows',
    'cinema-grade-tone-mapping',
  ];
  const disable: string[] = [];

  if (environment === 'outdoor' || environment === 'urban') {
    enable.push('hdri-physical-sky');
    disable.push('gtao-outdoor-avoidance');
  } else if (environment === 'indoor') {
    enable.push('gtao-contact-ao', 'irradiance-probe-gi');
    disable.push('outdoor-terrain-csm');
  } else if (environment === 'studio') {
    enable.push('studio-hdri-pmrem', 'planar-floor-reflection');
    disable.push('volumetric-fog', 'weather-particles', 'motion-blur', 'rain-puddles', 'foliage');
  }

  if (wetness === 'rainy') {
    enable.push('rain-puddles-weathering', 'planar-reflections', 'rain-particles');
  } else {
    disable.push('rain-puddles-weathering');
  }

  if (isNeon || isOvercast || isUnderwater || isNight || hasAny(lower, ['fog', 'mist', 'volumetric', 'shaft', 'god ray', 'atmosphere'])) {
    enable.push('volumetric-height-fog');
  } else if (!disable.includes('volumetric-fog')) {
    disable.push('volumetric-height-fog');
  }

  if (isNeon || isSpace || hasAny(lower, ['sci-fi', 'cinema', 'cyber', 'noir', 'headlight'])) {
    enable.push('bloom-emissive-halation', 'anamorphic-lens-glare');
  } else {
    disable.push('anamorphic-lens-glare');
  }

  if (architecturalDensity === 'high') {
    enable.push('parallax-occlusion-mapping', 'projected-surface-decals');
  }
  if (organicDensity === 'high' || hasAny(lower, ['leaf', 'foliage', 'jade', 'wax', 'marble', 'coral', 'ice', 'snow'])) {
    enable.push('subsurface-scattering');
  } else {
    disable.push('subsurface-scattering');
  }
  if (actionMotion) {
    enable.push('camera-motion-blur');
  } else if (!disable.includes('motion-blur')) {
    disable.push('camera-motion-blur');
  }

  // Procedural PBR palette tailored to the world
  const pbrPalette: ProceduralPbrRecipe[] = [];
  if (isUrban || isNeon) {
    pbrPalette.push(
      { role: 'asphalt_pavement', pattern: 'fbm', colorA: '#232730', colorB: '#12151b', roughnessRange: [0.22, 0.78], useParallax: false, usePuddles: wetness === 'rainy' },
      { role: 'facade_masonry', pattern: 'bricks', colorA: '#4c515c', colorB: '#252932', roughnessRange: [0.58, 0.88], useParallax: true, usePuddles: false },
      { role: 'metal_trim', pattern: 'brushed', colorA: '#5b6472', colorB: '#343b46', roughnessRange: [0.24, 0.48], useParallax: false, usePuddles: false },
    );
  } else if (isIndoor) {
    pbrPalette.push(
      { role: 'interior_floor', pattern: hasAny(lower, ['cabin', 'wood', 'loft']) ? 'wood' : 'tiles', colorA: palette.secondary, colorB: '#2e261f', roughnessRange: [0.25, 0.62], useParallax: true, usePuddles: false },
      { role: 'interior_wall', pattern: hasAny(lower, ['brutalist', 'concrete', 'bunker']) ? 'fbm' : 'bricks', colorA: palette.primary, colorB: '#9e968a', roughnessRange: [0.68, 0.92], useParallax: false, usePuddles: false },
      { role: 'soft_furnishing', pattern: 'fabric', colorA: '#7a7268', colorB: '#4f4942', roughnessRange: [0.8, 0.98], useParallax: false, usePuddles: false },
    );
  } else if (isStudio) {
    pbrPalette.push(
      { role: 'hero_metal', pattern: 'brushed', colorA: '#cfd6e0', colorB: '#8a94a6', roughnessRange: [0.14, 0.36], useParallax: false, usePuddles: false },
      { role: 'pedestal_surface', pattern: 'fbm', colorA: '#e4e7ec', colorB: '#ccd2db', roughnessRange: [0.18, 0.45], useParallax: false, usePuddles: false },
    );
  } else if (isDesert || isSpace) {
    pbrPalette.push(
      { role: 'ground_regolith', pattern: 'ridged', colorA: palette.primary, colorB: palette.secondary, roughnessRange: [0.72, 0.96], useParallax: true, usePuddles: false },
      { role: 'rock_monolith', pattern: 'voronoi', colorA: palette.secondary, colorB: '#2e2420', roughnessRange: [0.62, 0.92], useParallax: true, usePuddles: false },
    );
  } else {
    pbrPalette.push(
      { role: 'natural_ground', pattern: 'fbm', colorA: palette.primary, colorB: palette.secondary, roughnessRange: [0.65, 0.95], useParallax: false, usePuddles: wetness === 'rainy' },
      { role: 'stone_outcrop', pattern: 'voronoi', colorA: '#7a7670', colorB: '#46433f', roughnessRange: [0.6, 0.9], useParallax: true, usePuddles: false },
      { role: 'timber_accent', pattern: 'wood', colorA: '#7c5a3e', colorB: '#47301e', roughnessRange: [0.55, 0.84], useParallax: false, usePuddles: false },
    );
  }

  // Match concrete art-direction preset & apply expressive dial tuning
  const artDirectionPreset = matchArtDirection(
    prompt,
    { environment, lightingMood, wetness },
    opts?.direction,
  );

  if (dials.realism <= 3) {
    for (const item of ['parallax-occlusion-mapping', 'rain-puddles-weathering']) {
      const idx = enable.indexOf(item);
      if (idx !== -1) enable.splice(idx, 1);
      if (!disable.includes(item)) disable.push(item);
    }
    if (!enable.includes('stylized-flat-toning')) enable.push('stylized-flat-toning');
  }
  if (dials.life >= 7 && environment !== 'studio') {
    blocks.add('audio');
    blocks.add('fx');
  }

  // Guardrails against hallucinating off-vibe assets
  const doNotHallucinate: string[] = [];
  if (!hasAny(lower, ['coastal', 'lighthouse', 'harbor', 'island', 'beach', 'sea', 'ocean'])) {
    doNotHallucinate.push('coastal lighthouse, unrequested ocean/sand beach, or default starter diorama meshes');
  }
  if (organicDensity === 'none') {
    doNotHallucinate.push('unrequested trees, grass, or outdoor foliage');
  }
  if (environment === 'indoor' || environment === 'studio') {
    doNotHallucinate.push('unbounded outdoor horizon terrain or distant mountain peaks');
  }
  if (wetness === 'dry') {
    doNotHallucinate.push('wet rain puddles or glossy waterlogged floors');
  }
  for (const killer of artDirectionPreset.killsIt) {
    if (!doNotHallucinate.includes(killer)) {
      doNotHallucinate.push(killer);
    }
  }

  const referencePlan: Record<string, string[]> = {};
  for (const [shot, queries] of Object.entries(artDirectionPreset.referenceQueries)) {
    referencePlan[shot] = [...queries];
  }
  if (!referencePlan.hero) {
    referencePlan.hero = [prompt];
  } else if (prompt.length >= 6 && prompt.length <= 64 && !referencePlan.hero.includes(prompt)) {
    referencePlan.hero.unshift(prompt);
  }

  const realWorldDimensionsMeters: Record<string, number> =
    environment === 'studio'
      ? { heroWidth: 1.2, heroHeight: 0.9, heroDepth: 1.2 }
      : environment === 'indoor'
        ? { roomWidth: 12, roomDepth: 14, ceilingHeight: 4.2 }
        : environment === 'urban'
          ? { streetWidth: 10, facadeHeight: 16, blockDepth: 48 }
          : { heroWidth: 18, heroHeight: 14, heroDepth: 18 };

  const worldExtentMeters: Record<string, number> =
    environment === 'studio'
      ? { stageRadius: 6 }
      : environment === 'indoor'
        ? { roomWidth: 12, roomDepth: 14, ceilingHeight: 4.2 }
        : environment === 'urban'
          ? { streetWidth: 10, facadeHeight: 16, blockDepth: 48 }
          : { sceneRadius: 85, maxElevation: 28 };

  return {
    version: 2,
    subject: prompt,
    generatedAt: new Date().toISOString(),
    declare: {
      world: prompt,
      time: lightingMood,
      heroShot: `${cameraFraming} establishing view highlighting: ${artDirectionPreset.signature}`,
      directionId: artDirectionPreset.id,
      directionName: artDirectionPreset.name,
      cameraFraming,
      dials,
    },
    artDirection: {
      id: artDirectionPreset.id,
      name: artDirectionPreset.name,
      sun: { ...artDirectionPreset.sun },
      fill: { ...artDirectionPreset.fill },
      fog: { ...artDirectionPreset.fog },
      exposure: artDirectionPreset.exposure,
      palette: [...artDirectionPreset.palette],
      signature: artDirectionPreset.signature,
      killsIt: [...artDirectionPreset.killsIt],
    },
    referencePlan,
    worldDna: {
      environment,
      lightingMood,
      wetness,
      architecturalDensity,
      organicDensity,
      interactive,
      actionMotion,
      palette,
    },
    recommendedBlocks: [...blocks],
    visualPipeline: { enable, disable },
    proceduralPbrPalette: pbrPalette,
    compositionZones: {
      foreground:
        environment === 'studio'
          ? 'Clean seamless sweep / subtle reflective plinth edge leading eye to hero'
          : 'Grounded framing elements, surface decals/micro-props, and strong leading lines',
      hero: `Primary architectural or sculptural focal subject embodying "${prompt}" with multi-tier silhouette detail`,
      midground: 'Secondary supporting structures, lighting accents, and scale-giving props grounded via @stageblock/layout',
      backdrop:
        environment === 'indoor'
          ? 'Enclosing walls with recessed openings, practical light fixtures, and bounced GI fill'
          : environment === 'studio'
            ? 'Smooth cyclorama backdrop with controlled studio rim separation'
            : 'Atmospheric depth silhouettes faded cleanly into horizon/volumetric haze',
    },
    cameraShots: [
      { name: 'hero', purpose: '3/4 establishing hero composition with clear foreground/midground/backdrop depth', fov: environment === 'studio' ? 36 : 42 },
      { name: 'closeup', purpose: 'Macro material & craft verification (bevels, POM depth, decals, contact grounding)', fov: 35 },
      { name: 'establishing', purpose: 'Wide spatial overview confirming scale hierarchy and zero floating/clipping', fov: 50 },
      { name: 'reverse', purpose: 'Counter-angle verifying backfaces, lighting continuity, and enclosed boundaries', fov: 44 },
    ],
    realWorldDimensionsMeters,
    worldExtentMeters,
    materials: pbrPalette.map((p) => p.role),
    doNotHallucinate,
    performanceBudget: {
      maxDrawCalls: environment === 'studio' ? 120 : 450,
      maxTriangles: environment === 'studio' ? 250000 : 850000,
      maxPasses: 10,
      targetFps: 60,
    },
  };
}

/**
 * Compiles a vibe-agnostic World DNA blueprint for any prompt and optionally writes
 * `.stageblock/blueprint.json` inside the project directory.
 */
export async function runPlanWorld(opts: PlanWorldOptions): Promise<PlanWorldResult> {
  const blueprint = compileWorldBlueprint(opts.world, {
    dials: opts.dials,
    direction: opts.direction,
    cameraFraming: opts.cameraFraming,
  });
  const shouldWrite = opts.write !== undefined ? opts.write : Boolean(opts.dir || opts.outPath);

  let writtenPath: string | undefined;
  if (shouldWrite) {
    const dest = opts.outPath
      ? path.resolve(opts.outPath)
      : path.join(path.resolve(opts.dir ?? process.cwd()), '.stageblock', 'blueprint.json');
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, JSON.stringify(blueprint, null, 2) + '\n', 'utf8');
    writtenPath = dest;
  }

  return {
    status: 'OK',
    blueprint,
    writtenPath,
  };
}
