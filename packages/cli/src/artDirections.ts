import type { ArtDirectionPreset } from './types.js';

/**
 * 25 curated art-direction presets combining concrete sun/fill/fog/exposure values,
 * signature focal hooks, Wikimedia Commons reference queries, and explicit "kills it"
 * failure guardrails.
 *
 * The 21 outdoor/urban looks are adapted from StarKnightt/world-taste (MIT).
 * Four additional presets cover indoor galleries, product studios, underwater reefs,
 * and orbital/sci-fi bays so every Stageblock environment type stays first-class.
 */
export const ART_DIRECTIONS: readonly ArtDirectionPreset[] = [
  {
    id: 'golden-hour-coast',
    name: 'Golden hour coast',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['coast', 'coastal', 'beach', 'sea', 'ocean', 'cliff', 'lighthouse', 'harbor', 'bay', 'shore', 'cove'],
    sun: { elevationDeg: 6, azimuthDeg: 62, color: '#ffbf7a', intensity: 3.2 },
    fill: { skyColor: '#a9c4e8', groundColor: '#5a4636', intensity: 0.5 },
    fog: { sunColor: '#e6b98f', awayColor: '#a8b8cf', density: 0.006, valleyDensity: 0.0008 },
    exposure: 0.85,
    palette: ['#ffbf7a', '#2b6f7e', '#e5d4b5', '#2a2d30'],
    signature: 'A path of sun glint on the water leading toward the camera',
    referenceQueries: {
      hero: ['golden hour rocky coast', 'sunset sea stack', 'Big Sur sunset'],
      wide: ['coastal cliffs golden hour wide', 'ocean sunset shoreline'],
      closeup: ['wet coastal rocks tide pool sunset', 'sea foam sand shoreline'],
    },
    killsIt: [
      'water the same brightness as the sky',
      'no wet darkening where waves hit sand or rock',
    ],
  },
  {
    id: 'toon-countryside-afternoon',
    name: 'Toon countryside afternoon',
    environment: 'outdoor',
    lightingMood: 'noon',
    keywords: ['toon', 'anime', 'stylized', 'cel', 'ghibli', 'cartoon', 'candy', 'pastel', 'rice field', 'countryside'],
    sun: { elevationDeg: 35, azimuthDeg: 40, color: '#fff1d6', intensity: 2.6 },
    fill: { skyColor: '#9cc9ff', groundColor: '#6b7d3a', intensity: 0.7 },
    fog: { sunColor: '#e8f1fa', awayColor: '#cfe3f5', density: 0.004 },
    exposure: 0.95,
    palette: ['#5ea83b', '#6ab0f3', '#ffffff', '#c75242'],
    signature: 'Big stacked cumulus clouds and clean, readable foliage silhouettes',
    referenceQueries: {
      hero: ['Japanese countryside rice fields summer', 'green rural hills cumulus clouds'],
      wide: ['summer farmland valley clouds', 'rural village green fields'],
      closeup: ['wild grass wildflowers sunny meadow', 'wooden fence countryside path'],
    },
    killsIt: [
      'realistic noisy PBR textures mixed with flat toon shading',
      'clouds rendered as flat untextured sprites',
    ],
  },
  {
    id: 'misty-pine-valley-sunrise',
    name: 'Misty pine valley at sunrise',
    environment: 'outdoor',
    lightingMood: 'twilight',
    keywords: ['pine', 'mist', 'misty', 'valley', 'sunrise', 'foggy', 'pacific northwest', 'redwood', 'conifer', 'ridge'],
    sun: { elevationDeg: 4, azimuthDeg: -70, color: '#ffd2a1', intensity: 2.2 },
    fill: { skyColor: '#b8c9d9', groundColor: '#3a4436', intensity: 0.6 },
    fog: { sunColor: '#e2cbb8', awayColor: '#b8c6d4', density: 0.012, valleyDensity: 0.0024 },
    exposure: 0.9,
    palette: ['#2c4a46', '#c9d3d8', '#ffd2a1', '#4c5742'],
    signature: 'Layered valley mist pooling between ridges so each ridge reads paler than the one in front',
    referenceQueries: {
      hero: ['foggy pine valley sunrise', 'Pacific Northwest morning mist forest'],
      wide: ['misty mountain ridges dawn layers', 'conifer valley morning fog'],
      closeup: ['pine trees morning fog backlit', 'mossy forest floor dawn light'],
    },
    killsIt: [
      'one uniform fog density flattening foreground and background alike',
      'dark pine silhouettes with zero warm rim light',
    ],
  },
  {
    id: 'desert-sunset',
    name: 'Desert sunset',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['desert', 'dune', 'sand', 'red rock', 'mesa', 'butte', 'sahara', 'monument valley', 'arid', 'salt flat', 'mars'],
    sun: { elevationDeg: 3, azimuthDeg: 68, color: '#ff9a55', intensity: 3.5 },
    fill: { skyColor: '#8f8bc9', groundColor: '#7a4a2e', intensity: 0.45 },
    fog: { sunColor: '#e5a474', awayColor: '#9285a8', density: 0.005 },
    exposure: 0.85,
    palette: ['#a95632', '#5b527e', '#e8b97c', '#ff9a55'],
    signature: 'Long raking shadows across wind-rippled dunes with violet-blue shade on the unlit side',
    referenceQueries: {
      hero: ['Monument Valley sunset', 'red rock desert golden hour'],
      wide: ['sand dunes long shadows sunset', 'desert mesas dusk panorama'],
      closeup: ['wind rippled desert sand low sun', 'red sandstone cliff texture sunset'],
    },
    killsIt: [
      'neutral grey shadows instead of purple-blue sky fill',
      'smooth sand with no ripple detail near the camera',
    ],
  },
  {
    id: 'neon-night-street',
    name: 'Neon night street (after rain)',
    environment: 'urban',
    lightingMood: 'neon',
    keywords: ['neon', 'cyber', 'cyberpunk', 'tokyo', 'synthwave', 'blade runner', 'retrowave', 'night street', 'shinjuku'],
    sun: { elevationDeg: null, azimuthDeg: 115, color: '#7f94c9', intensity: 0.3 },
    fill: { skyColor: '#1b2140', groundColor: '#120d14', intensity: 0.25 },
    fog: { sunColor: '#3a2c54', awayColor: '#1d223c', density: 0.018 },
    exposure: 1.1,
    palette: ['#ff48b0', '#2ee6ff', '#ff9d3b', '#141724'],
    signature: 'Rain-slick asphalt puddles mirroring every glowing neon sign in broken vertical streaks',
    referenceQueries: {
      hero: ['rainy night street neon Tokyo', 'wet street reflections night neon'],
      wide: ['neon alley rain midnight', 'cyberpunk style city street night rain'],
      closeup: ['wet asphalt puddle neon reflection', 'rainy storefront glowing signage night'],
    },
    killsIt: [
      'dry matte roads in a rain scene',
      'every sign glowing the exact same brightness or hue',
      'crushed pure black shadow blobs with zero ambient bounce',
    ],
  },
  {
    id: 'tropical-island-noon',
    name: 'Tropical island noon',
    environment: 'outdoor',
    lightingMood: 'noon',
    keywords: ['tropical', 'island', 'palm', 'lagoon', 'turquoise', 'caribbean', 'maldives', 'atoll', 'cove'],
    sun: { elevationDeg: 70, azimuthDeg: 12, color: '#fff6e3', intensity: 3.6 },
    fill: { skyColor: '#8ec5ff', groundColor: '#d9c9a3', intensity: 0.6 },
    fog: { sunColor: '#dcedf8', awayColor: '#bddaf0', density: 0.002 },
    exposure: 0.8,
    palette: ['#32c2c0', '#0f4c81', '#f1e7cf', '#498b3f'],
    signature: 'Clear shallow turquoise water revealing sunlit sand and Voronoi caustics beneath',
    referenceQueries: {
      hero: ['tropical beach palm turquoise water', 'Maldives shallow water aerial'],
      wide: ['tropical island lagoon coastline', 'clear reef shoreline daylight'],
      closeup: ['clear turquoise water sand caustics', 'wet beach sand shells sunlight'],
    },
    killsIt: [
      'uniform flat water color with no shallow-to-deep absorption gradient',
      'palm canopies modeled as rigid cones or solid spheres',
    ],
  },
  {
    id: 'summer-festival-dusk',
    name: 'Summer festival at dusk',
    environment: 'urban',
    lightingMood: 'twilight',
    keywords: ['festival', 'lantern', 'shrine', 'torii', 'yatai', 'matsuri', 'market', 'bazaar', 'carnival'],
    sun: { elevationDeg: -2, azimuthDeg: 76, color: '#ff9a6b', intensity: 0.8 },
    fill: { skyColor: '#4c5c9c', groundColor: '#3a2a2a', intensity: 0.5 },
    fog: { sunColor: '#7a5a68', awayColor: '#484d72', density: 0.01 },
    exposure: 1.05,
    palette: ['#ff9c47', '#2b3e7c', '#c83e36', '#f6efe4'],
    signature: 'Strings of paper lanterns of uneven brightness glowing softly against a blue-hour sky',
    referenceQueries: {
      hero: ['Japanese summer festival lanterns dusk', 'yatai stalls evening lanterns'],
      wide: ['shrine lanterns twilight festival', 'paper lantern street dusk'],
      closeup: ['glowing paper lanterns close up dusk', 'wooden festival stall warm lights'],
    },
    killsIt: [
      'every lantern rendered at identical brightness and color',
      'pitch-black sky instead of deep twilight blue',
    ],
  },
  {
    id: 'jungle-trail',
    name: 'Jungle trail',
    environment: 'outdoor',
    lightingMood: 'noon',
    keywords: ['jungle', 'rainforest', 'canopy', 'fern', 'moss', 'vine', 'amazon', 'swamp', 'lush'],
    sun: { elevationDeg: 55, azimuthDeg: 34, color: '#fff0c8', intensity: 2.8 },
    fill: { skyColor: '#a7c49a', groundColor: '#2f2a1d', intensity: 0.55 },
    fog: { sunColor: '#b7c69f', awayColor: '#8aa083', density: 0.018 },
    exposure: 0.9,
    palette: ['#7fa43c', '#3c612e', '#1c2b18', '#5c4632'],
    signature: 'Dappled canopy light shafts and wet broad leaves framing the near foreground',
    referenceQueries: {
      hero: ['rainforest trail sun rays', 'Costa Rica jungle path morning'],
      wide: ['tropical rainforest canopy mist', 'dense jungle valley light shafts'],
      closeup: ['wet broad tropical leaves forest floor', 'mossy fallen log rainforest'],
    },
    killsIt: [
      'one uniform green hue across every plant',
      'missing canopy sunbeams or bare ground beneath dense foliage',
    ],
  },
  {
    id: 'mountain-valley-afternoon',
    name: 'Mountain valley ride (late afternoon)',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['mountain', 'alpine', 'meadow', 'highland', 'dolomites', 'valley', 'grassland', 'train', 'viaduct', 'hills'],
    sun: { elevationDeg: 18, azimuthDeg: 58, color: '#ffd9a3', intensity: 3.0 },
    fill: { skyColor: '#a3c3e6', groundColor: '#6b5a3a', intensity: 0.55 },
    fog: { sunColor: '#e2cba8', awayColor: '#9eb8d6', density: 0.004, valleyDensity: 0.0014 },
    exposure: 0.9,
    palette: ['#b59648', '#253c34', '#8ea8c7', '#e5ecf2'],
    signature: 'Rolling wind waves across tall golden grass with distant peaks fading blue',
    referenceQueries: {
      hero: ['alpine meadow late afternoon', 'Dolomites golden grass peaks'],
      wide: ['mountain valley late afternoon layers', 'golden grassland mountain range'],
      closeup: ['tall meadow grass backlit golden hour', 'alpine wildflowers rocks trail'],
    },
    killsIt: [
      'distant peaks as sharp and saturated as the foreground',
      'frozen grass or every blade swaying in identical sync',
    ],
  },
  {
    id: 'quiet-roadside-dawn',
    name: 'Quiet roadside at dawn',
    environment: 'urban',
    lightingMood: 'twilight',
    keywords: ['roadside', 'highway', 'motel', 'diner', 'gas station', 'empty road', 'dawn', 'suburban', 'outskirts'],
    sun: { elevationDeg: 2, azimuthDeg: -78, color: '#ffc8a8', intensity: 1.8 },
    fill: { skyColor: '#c4c9e0', groundColor: '#4a4744', intensity: 0.6 },
    fog: { sunColor: '#e4cec8', awayColor: '#b7bccf', density: 0.009 },
    exposure: 0.95,
    palette: ['#f0c6c4', '#7e838a', '#ffad54', '#2e333c'],
    signature: 'One solitary warm practical light anchoring an otherwise cool, quiet dawn frame',
    referenceQueries: {
      hero: ['empty road dawn morning light', 'roadside motel dawn quiet'],
      wide: ['rural highway sunrise fog', 'deserted town street early morning'],
      closeup: ['asphalt shoulder weeds dawn light', 'warm diner window twilight'],
    },
    killsIt: [
      'too many competing warm light sources diluting the focal anchor',
      'harsh high-angle midday contrast',
    ],
  },
  {
    id: 'snowy-village-morning',
    name: 'Snowy village morning',
    environment: 'outdoor',
    lightingMood: 'overcast',
    keywords: ['snow', 'snowy', 'winter', 'village', 'frost', 'ice', 'alps', 'hallstatt', 'cabin snow', 'paper snow'],
    sun: { elevationDeg: 12, azimuthDeg: 54, color: '#ffe2c4', intensity: 2.6 },
    fill: { skyColor: '#b7cdf0', groundColor: '#d7dfea', intensity: 0.7 },
    fog: { sunColor: '#ece7e3', awayColor: '#cdd9ea', density: 0.008 },
    exposure: 0.75,
    palette: ['#eef2f7', '#7fa1cc', '#ffb45f', '#3d2e24'],
    signature: 'Crisp blue shadows cast across white snow balanced against warm amber cottage windows',
    referenceQueries: {
      hero: ['snowy village morning winter light', 'Hallstatt winter morning'],
      wide: ['alpine snow village blue shadows', 'snow covered valley houses sunrise'],
      closeup: ['fresh snow roof timber eaves sunlight', 'warm lit window snowy porch'],
    },
    killsIt: [
      'grey shadows on snow instead of clear sky-blue shadows',
      'clipped featureless white snow blowing out surface relief',
    ],
  },
  {
    id: 'autumn-forest',
    name: 'Autumn forest',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['autumn', 'fall', 'maple', 'birch', 'foliage', 'october', 'orange leaves', 'woods'],
    sun: { elevationDeg: 25, azimuthDeg: 50, color: '#ffd59a', intensity: 2.8 },
    fill: { skyColor: '#b5c8dc', groundColor: '#5a3b22', intensity: 0.55 },
    fog: { sunColor: '#e2c392', awayColor: '#b2b9c2', density: 0.01 },
    exposure: 0.9,
    palette: ['#d97b29', '#a63327', '#d8b43e', '#594228'],
    signature: 'Backlit golden-amber leaves overhead paired with leaf-blanketed forest ground',
    referenceQueries: {
      hero: ['autumn forest path backlit', 'Vermont fall foliage morning'],
      wide: ['autumn woods golden hour ridge', 'beech maple forest fall'],
      closeup: ['fallen autumn leaves mossy log', 'backlit yellow birch leaves'],
    },
    killsIt: [
      'every tree colored the exact same flat orange',
      'bare green/brown ground under colorful autumn canopies',
    ],
  },
  {
    id: 'rainy-city-afternoon',
    name: 'Rainy city afternoon',
    environment: 'urban',
    lightingMood: 'overcast',
    keywords: ['rain', 'rainy', 'puddle', 'overcast', 'wet street', 'umbrella', 'drizzle', 'storm', 'monsoon', 'city'],
    sun: { elevationDeg: 45, azimuthDeg: 0, color: '#d8dde6', intensity: 1.2 },
    fill: { skyColor: '#aab4c3', groundColor: '#3d3f45', intensity: 0.9 },
    fog: { sunColor: '#b2bac6', awayColor: '#8d97a6', density: 0.012 },
    exposure: 1.0,
    palette: ['#5f6670', '#8d97a6', '#e6b830', '#2b2e35'],
    signature: 'Mirror-smooth puddles reflecting overcast stone facades and one crisp color accent',
    referenceQueries: {
      hero: ['rainy street afternoon reflections', 'overcast city puddles wet pavement'],
      wide: ['European city avenue rain overcast', 'wet cobblestone street rain'],
      closeup: ['rain puddle reflection sidewalk', 'wet asphalt curb storm drain'],
    },
    killsIt: [
      'sharp crisp sun shadows during an overcast rainstorm',
      'dry matte road surfaces without darkened porous edges',
    ],
  },
  {
    id: 'mediterranean-cliff-town',
    name: 'Sunlit cliffside town (Mediterranean)',
    environment: 'urban',
    lightingMood: 'noon',
    keywords: ['mediterranean', 'santorini', 'positano', 'amalfi', 'greece', 'terracotta', 'villa', 'courtyard', 'cliffside', 'whitewash'],
    sun: { elevationDeg: 40, azimuthDeg: 44, color: '#fff1dc', intensity: 3.4 },
    fill: { skyColor: '#7fb3ef', groundColor: '#e2d2b8', intensity: 0.6 },
    fog: { sunColor: '#e0eaf4', awayColor: '#c3dcf0', density: 0.0025 },
    exposure: 0.8,
    palette: ['#f2eee6', '#2c6eb5', '#c86a47', '#1d4c7a'],
    signature: 'Bright warm bounce light illuminating shaded corners of limewashed stone walls',
    referenceQueries: {
      hero: ['Positano cliffside town sunlight', 'Santorini street sunlit white walls'],
      wide: ['Mediterranean coastal town sea view', 'Amalfi coast terrace morning'],
      closeup: ['whitewashed stone wall blue door', 'terracotta roof bougainvillea sunlight'],
    },
    killsIt: [
      'muddy grey whitewashed walls',
      'dead flat shadows lacking warm bounce light',
    ],
  },
  {
    id: 'lakeside-cabin-evening',
    name: 'Lakeside cabin evening',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['lake', 'lakeside', 'cabin', 'dock', 'pier', 'pond', 'reflection', 'canoe', 'boat', 'lodge'],
    sun: { elevationDeg: 5, azimuthDeg: 70, color: '#ffb27a', intensity: 2.4 },
    fill: { skyColor: '#8fa7cf', groundColor: '#3a3328', intensity: 0.5 },
    fog: { sunColor: '#d9b08e', awayColor: '#8d9cb8', density: 0.006, valleyDensity: 0.0012 },
    exposure: 0.9,
    palette: ['#2c3f3d', '#ffb27a', '#6d7fa3', '#493524'],
    signature: 'A near-mirror lake reflection tying warm cabin window light to dark pines and twilight sky',
    referenceQueries: {
      hero: ['still lake reflection sunset cabin', 'Canadian lake evening cabin'],
      wide: ['mirror mountain lake dusk pines', 'wooden dock calm lake sunset'],
      closeup: ['weathered wooden dock lake shore evening', 'cabin warm window twilight'],
    },
    killsIt: [
      'water reflection mismatched with the sky or surrounding trees',
      'heavy choppy waves on a supposedly still lake',
    ],
  },
  {
    id: 'savanna-golden-grass',
    name: 'Savanna golden grass',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['savanna', 'serengeti', 'acacia', 'safari', 'africa', 'prairie', 'steppe', 'plain'],
    sun: { elevationDeg: 10, azimuthDeg: 65, color: '#ffc77d', intensity: 3.2 },
    fill: { skyColor: '#c9b9a0', groundColor: '#7a5a2e', intensity: 0.5 },
    fog: { sunColor: '#e9c389', awayColor: '#b9a88e', density: 0.006 },
    exposure: 0.85,
    palette: ['#c99e49', '#6e4e26', '#ffc77d', '#3e3322'],
    signature: 'An iconic spreading acacia silhouetted against a dusty low golden sun',
    referenceQueries: {
      hero: ['Serengeti sunset acacia', 'savanna golden hour grassland'],
      wide: ['African savanna wide landscape dusk', 'golden prairie low sun horizon'],
      closeup: ['dry golden grass backlit sunset', 'dusty dirt track savanna'],
    },
    killsIt: [
      'lush emerald green grass instead of dry golden straw',
      'dense crowded forest where openness sells the scale',
    ],
  },
  {
    id: 'volcanic-black-sand-beach',
    name: 'Volcanic black-sand beach',
    environment: 'outdoor',
    lightingMood: 'overcast',
    keywords: ['volcanic', 'basalt', 'black sand', 'iceland', 'reynisfjara', 'lava', 'obsidian', 'nordic'],
    sun: { elevationDeg: 15, azimuthDeg: 48, color: '#ffe0c2', intensity: 2.0 },
    fill: { skyColor: '#a7b2bf', groundColor: '#2b2a2a', intensity: 0.7 },
    fog: { sunColor: '#c5cbd1', awayColor: '#9da7b2', density: 0.01 },
    exposure: 1.0,
    palette: ['#2c2d30', '#eef3f5', '#6b7b86', '#4a5c3c'],
    signature: 'Bright lacy white sea foam curling across mirror-wet dark basalt sand',
    referenceQueries: {
      hero: ['Reynisfjara black sand beach', 'Iceland basalt coast foam'],
      wide: ['volcanic sea stacks overcast coast', 'basalt column cliffs ocean mist'],
      closeup: ['wet black sand pebbles foam lace', 'hexagonal basalt columns moss'],
    },
    killsIt: [
      'crushed pure black sand losing specular sheen and pebble grain',
      'straight foam bands detached from the shoreline contour',
    ],
  },
  {
    id: 'old-japanese-street-blue-hour',
    name: 'Old Japanese street at blue hour',
    environment: 'urban',
    lightingMood: 'twilight',
    keywords: ['japanese', 'kyoto', 'gion', 'takayama', 'pagoda', 'machiya', 'alley', 'bamboo', 'zen', 'temple'],
    sun: { elevationDeg: -4, azimuthDeg: 88, color: '#9fb0e6', intensity: 0.4 },
    fill: { skyColor: '#3c4f8c', groundColor: '#2a2420', intensity: 0.5 },
    fog: { sunColor: '#6b647d', awayColor: '#3c4870', density: 0.012 },
    exposure: 1.05,
    palette: ['#243463', '#ffae5c', '#3d3028', '#8d8b84'],
    signature: 'Warm lattice windows and paper lanterns glowing against deep cobalt blue-hour air',
    referenceQueries: {
      hero: ['Kyoto Gion blue hour', 'Takayama old town evening'],
      wide: ['Japanese wooden street dusk pagoda', 'traditional alley Kyoto twilight'],
      closeup: ['machiya lattice lantern blue hour', 'damp stone pavement lantern reflection'],
    },
    killsIt: [
      'pitch-black sky losing rich blue-hour skylight',
      'oversaturated neon-bright paper lanterns',
    ],
  },
  {
    id: 'wildflower-meadow-noon',
    name: 'Wildflower meadow, spring noon',
    environment: 'outdoor',
    lightingMood: 'noon',
    keywords: ['wildflower', 'flower', 'spring', 'poppy', 'daisy', 'garden', 'botanical', 'field', 'pasture'],
    sun: { elevationDeg: 60, azimuthDeg: 18, color: '#fffaf0', intensity: 3.0 },
    fill: { skyColor: '#9ccbff', groundColor: '#6a8a3a', intensity: 0.7 },
    fog: { sunColor: '#e6eff8', awayColor: '#c7ddf0', density: 0.003 },
    exposure: 0.85,
    palette: ['#5a9136', '#e8c435', '#7f5ab5', '#f5f2e9'],
    signature: 'Flowers clustered in natural sweeping drifts rather than even confetti scatter',
    referenceQueries: {
      hero: ['wildflower meadow spring sunlight', 'alpine flowers field close up'],
      wide: ['rolling spring meadow path hills', 'poppy daisy field sunny sky'],
      closeup: ['wildflowers meadow grass macro', 'weathered wooden fence wildflowers'],
    },
    killsIt: [
      'uniform confetti-like flower scattering with no natural clumps',
      'single flat flower color and uniform green stems',
    ],
  },
  {
    id: 'canyon-river-morning',
    name: 'Canyon river, morning',
    environment: 'outdoor',
    lightingMood: 'golden',
    keywords: ['canyon', 'gorge', 'river', 'zion', 'antelope', 'cliff', 'rapids', 'waterfall'],
    sun: { elevationDeg: 30, azimuthDeg: -58, color: '#ffe1b5', intensity: 3.0 },
    fill: { skyColor: '#9fc0e4', groundColor: '#8a5a3a', intensity: 0.65 },
    fog: { sunColor: '#e0c29e', awayColor: '#9fb4cb', density: 0.004, valleyDensity: 0.001 },
    exposure: 0.85,
    palette: ['#d17c42', '#5b4e78', '#3c7a62', '#ffe1b5'],
    signature: 'Warm sunlit sandstone bouncing orange indirect light onto the purple-blue shaded cliff wall',
    referenceQueries: {
      hero: ['Zion Narrows morning light', 'Antelope canyon warm bounce light'],
      wide: ['canyon river morning cliffs', 'red rock gorge emerald river'],
      closeup: ['layered canyon sandstone cliff wall', 'emerald river rapids smooth boulders'],
    },
    killsIt: [
      'both canyon walls lit identically with flat ambient',
      'pool-blue synthetic water instead of natural olive-emerald river tone',
    ],
  },
  {
    id: 'northern-lights-frozen-lake',
    name: 'Northern lights over a frozen lake',
    environment: 'outdoor',
    lightingMood: 'night',
    keywords: ['aurora', 'northern lights', 'borealis', 'frozen', 'arctic', 'glacier', 'tundra', 'lapland'],
    sun: { elevationDeg: null, azimuthDeg: 140, color: '#93afd9', intensity: 0.25 },
    fill: { skyColor: '#265c55', groundColor: '#182430', intensity: 0.45 },
    fog: { sunColor: '#1b3536', awayColor: '#14212e', density: 0.006 },
    exposure: 1.15,
    palette: ['#4be89a', '#5a428f', '#132138', '#bfd2e6'],
    signature: 'Soft translucent emerald-to-violet aurora curtains mirrored across cracked frozen lake ice',
    referenceQueries: {
      hero: ['aurora borealis frozen lake', 'northern lights reflection ice'],
      wide: ['Abisko winter aurora landscape', 'arctic night frozen river northern lights'],
      closeup: ['cracked lake ice night snow', 'aurora reflection dark ice'],
    },
    killsIt: [
      'pure dead-black sky without indigo atmospheric glow',
      'hard-edged opaque neon-green ribbons',
      'snow lit evenly bright like midday',
    ],
  },
  {
    id: 'gallery-museum-daylight',
    name: 'Museum gallery interior',
    environment: 'indoor',
    lightingMood: 'overcast',
    keywords: ['gallery', 'museum', 'interior', 'exhibition', 'room', 'atrium', 'hall', 'library', 'cathedral', 'loft', 'kitchen', 'office', 'cabin'],
    sun: { elevationDeg: 48, azimuthDeg: 32, color: '#fff5e6', intensity: 2.2 },
    fill: { skyColor: '#eae8e2', groundColor: '#c4b8a6', intensity: 0.68 },
    fog: { sunColor: '#e6e2da', awayColor: '#d4d0c8', density: 0.001 },
    exposure: 0.95,
    palette: ['#eceae4', '#c9b597', '#2e2b27', '#b88d4b'],
    signature: 'Crisp diagonal skylight louver shadows sweeping across pale oak planks and neutral off-white plaster',
    referenceQueries: {
      hero: ['contemporary art gallery skylight interior', 'minimalist museum room oak floor'],
      wide: ['architectural museum atrium daylight', 'plaster walls sculpture plinth gallery'],
      closeup: ['museum plinth ceramic sculpture daylight', 'pale oak plank floor plaster wall shadow'],
    },
    killsIt: [
      'muddy brown-tinted white ceilings from over-saturated bounce fill',
      'flat evenly lit walls with zero contact shadows or architectural reveals',
    ],
  },
  {
    id: 'clean-product-studio',
    name: 'Clean product studio',
    environment: 'studio',
    lightingMood: 'studio',
    keywords: ['studio', 'product', 'watch', 'sneaker', 'turntable', 'pedestal', 'cyclorama', 'showcase', 'car studio'],
    sun: { elevationDeg: 42, azimuthDeg: 38, color: '#fffcf7', intensity: 2.8 },
    fill: { skyColor: '#eef2f7', groundColor: '#c9cfd8', intensity: 0.72 },
    fog: { sunColor: '#eef0f4', awayColor: '#e6e9ef', density: 0.0 },
    exposure: 0.92,
    palette: ['#eef0f4', '#cfd4dc', '#1e2228', '#2f6feb'],
    signature: 'Sculpted softbox rim separation framing micro-beveled materials over a clean cyclorama sweep',
    referenceQueries: {
      hero: ['minimalist product photography studio lighting', 'watch macro studio cyclorama'],
      wide: ['curved white cyclorama studio interior', 'industrial design showcase plinth'],
      closeup: ['brushed metal bevel macro studio light', 'anisotropic metal reflection softbox'],
    },
    killsIt: [
      'unrequested volumetric fog, dust particles, or outdoor foliage',
      'sharp razor primitive edges with no bevel or studio rim light',
    ],
  },
  {
    id: 'underwater-coral-reef',
    name: 'Underwater coral reef',
    environment: 'underwater',
    lightingMood: 'underwater',
    keywords: ['underwater', 'submerged', 'coral', 'reef', 'abyss', 'atlantis', 'ocean floor', 'deep sea', 'kelp'],
    sun: { elevationDeg: 72, azimuthDeg: 10, color: '#8ee6e2', intensity: 2.4 },
    fill: { skyColor: '#2ea8b8', groundColor: '#10303e', intensity: 0.78 },
    fog: { sunColor: '#1b6d82', awayColor: '#0b2d3e', density: 0.032 },
    exposure: 0.95,
    palette: ['#186075', '#56d8c8', '#e27b5c', '#0b2738'],
    signature: 'Rippling surface caustic ribbons dancing over coral outcrops fading swiftly into teal depth haze',
    referenceQueries: {
      hero: ['coral reef underwater sunbeams caustics', 'clear turquoise reef fish sunlight'],
      wide: ['underwater coral garden depth haze', 'reef wall sunlit ocean blue'],
      closeup: ['sand caustics coral reef texture', 'brain coral staghorn underwater macro'],
    },
    killsIt: [
      'dry atmospheric sky dome visible straight through the water column',
      'distant rocks staying bright and red despite red-channel depth absorption',
    ],
  },
  {
    id: 'orbital-scifi-bay',
    name: 'Orbital sci-fi bay',
    environment: 'space',
    lightingMood: 'night',
    keywords: ['space', 'orbital', 'starship', 'asteroid', 'lunar', 'moon', 'sci-fi', 'station', 'nebula', 'exoplanet', 'hangar'],
    sun: { elevationDeg: 16, azimuthDeg: 52, color: '#f4f7ff', intensity: 3.6 },
    fill: { skyColor: '#365588', groundColor: '#161b26', intensity: 0.35 },
    fog: { sunColor: '#1a2640', awayColor: '#080c16', density: 0.002 },
    exposure: 1.0,
    palette: ['#3d4452', '#171c26', '#52b8ff', '#ff9642'],
    signature: 'Razor-sharp hard vacuum key light carved against cool planetshine fill and warm amber bay strips',
    referenceQueries: {
      hero: ['ISS cupola earth view orbital lighting', 'aerospace hangar bay industrial lights'],
      wide: ['spacecraft hull harsh sunlight shadow', 'lunar surface horizon contrast'],
      closeup: ['titanium spacecraft panel fasteners macro', 'industrial deck grating lighting'],
    },
    killsIt: [
      'heavy outdoor sky haze blurring hard orbital vacuum contrast',
      'flat untextured grey hull plates with no panel seams or roughness variation',
    ],
  },
] as const;

/**
 * Structured anti-slop visual checklist used by `stageblock://art-directions`,
 * `SKILL.md`, and agent self-critique loops.
 */
export const SLOP_CHECKLIST = {
  light: [
    'Flat, even light with no clear dominant key/sun direction',
    'Shadows reading grey or black instead of carrying sky/bounce color',
    'God rays falling straight down during sunset (must follow sun angle)',
    'Bloom blowing out whites or glowing on non-emissive matte surfaces',
    'Ambient/fill light cranked up to hide darkness, washing out contrast',
  ],
  color: [
    'One uniform green across grass, trees, and bushes',
    'Saturation pushed high everywhere instead of one or two focal accents',
    'Far mountains/buildings as sharp and saturated as foreground subjects',
    'Ground albedo clashing with vegetation growing out of it',
  ],
  surfaces: [
    'Visible repeating texture tiling across terrain or wide facades',
    'Plastic water lacking depth absorption, reflections, or shoreline transitions',
    'Black tree trunks or dark alpha halos around cutout leaves',
    'Identical scalar roughness across wet, dry, worn, and dusty materials',
  ],
  placement: [
    'Objects floating above terrain or awkwardly sunk/clipping',
    'Trees, rocks, or props arranged in a visible grid or even spacing',
    'Everything sharing the same scale (missing big-next-to-small contrast)',
    'Empty foreground with nothing within a few meters of the camera',
    'Grass or flowers growing underwater, or ending in a hard circular cutout',
  ],
  motion: [
    'Feet sliding across the ground while planted',
    'Riders or carried props rigidly stuck on top instead of parented to joints',
    'Grass and trees frozen, or every clump swaying in identical phase sync',
    'Animation falling apart, popping, or clipping at 0.25x slow motion',
  ],
  frame: [
    'Camera pulled too high or too far so the scene reads as a blurry map',
    'HUD, debug text, FPS counters, or gizmos visible on default chrome-free /',
    'Downscaled or jagged render below display pixel ratio',
  ],
} as const;

const KEYWORD_CACHE = new Map<string, RegExp>();

function keywordRegex(phrase: string): RegExp {
  let re = KEYWORD_CACHE.get(phrase);
  if (!re) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    re = new RegExp(`(?<![a-z0-9])${escaped}(?:s|es|ed|ing)?(?![a-z0-9])`, 'i');
    KEYWORD_CACHE.set(phrase, re);
  }
  return re;
}

export function getArtDirectionById(id: string): ArtDirectionPreset | undefined {
  const norm = id.trim().toLowerCase();
  return ART_DIRECTIONS.find((p) => p.id === norm);
}

export function matchArtDirection(
  prompt: string,
  dna: {
    environment: ArtDirectionPreset['environment'];
    lightingMood: ArtDirectionPreset['lightingMood'];
    wetness?: 'dry' | 'damp' | 'rainy' | 'submerged';
  },
  explicitId?: string,
): ArtDirectionPreset {
  if (explicitId && explicitId.trim().length > 0) {
    const found = getArtDirectionById(explicitId);
    if (!found) {
      const validIds = ART_DIRECTIONS.map((p) => p.id).join(', ');
      throw new Error(`Unknown art direction "${explicitId}". Valid IDs: ${validIds}`);
    }
    return found;
  }

  const lower = prompt.toLowerCase();
  let best: ArtDirectionPreset = ART_DIRECTIONS[0];
  let bestScore = -Infinity;

  for (const preset of ART_DIRECTIONS) {
    let score = 0;
    if (preset.environment === dna.environment) score += 4;
    if (preset.lightingMood === dna.lightingMood) score += 3;
    if (dna.wetness === 'rainy' && (preset.id === 'rainy-city-afternoon' || preset.id === 'neon-night-street')) {
      score += 3;
    }
    for (const kw of preset.keywords) {
      if (keywordRegex(kw).test(lower)) {
        score += kw.includes(' ') ? 7 : 5;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = preset;
    }
  }

  return best;
}
