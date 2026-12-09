import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft';

export interface AlleyMaterials {
  cobbleWet: THREE.MeshStandardMaterial;
  cobbleCurb: THREE.MeshStandardMaterial;
  stonePlinth: THREE.MeshStandardMaterial;
  darkTimber: THREE.MeshStandardMaterial;
  weatheredTrim: THREE.MeshStandardMaterial;
  roofTile: THREE.MeshStandardMaterial;
  agedPlaster: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  signSlate: THREE.MeshStandardMaterial;
  shojiWarm: THREE.MeshStandardMaterial;
  shojiDim: THREE.MeshStandardMaterial;
  norenIndigo: THREE.MeshStandardMaterial;
  norenBurgundy: THREE.MeshStandardMaterial;
  lanternRed: THREE.MeshStandardMaterial;
  lanternAmber: THREE.MeshStandardMaterial;
  lanternGold: THREE.MeshStandardMaterial;
  neonCyan: THREE.MeshStandardMaterial;
  neonMagenta: THREE.MeshStandardMaterial;
  dispose(): void;
}

interface PbrMapSet {
  diff: THREE.Texture;
  nor: THREE.Texture;
  arm: THREE.Texture;
}

function loadPbrSet(
  loader: THREE.TextureLoader,
  basePath: string,
  id: string,
  repeatX: number,
  repeatY: number,
  maxAniso: number,
): PbrMapSet {
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = Math.min(8, maxAniso);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };

  const diff = configure(loader.load(`${basePath}/${id}_diff.webp`), true);
  const nor = configure(loader.load(`${basePath}/${id}_nor_gl.webp`), false);
  const arm = configure(loader.load(`${basePath}/${id}_arm.webp`), false);

  return { diff, nor, arm };
}

/**
 * Injects backlit paper lantern shading (warm incandescent core, deep saturated top/bottom
 * falloff, subtle bamboo ribs & handmade washi paper grain) so lanterns glow rich warm
 * red-amber under AgX instead of washing into flat pale salmon.
 */
function applyBacklitLanternShader(
  mat: THREE.MeshStandardMaterial,
  coreColorHex: string,
  edgeColorHex: string,
  gain: number,
  cacheTag: string,
): THREE.MeshStandardMaterial {
  const coreColor = new THREE.Color(coreColorHex);
  const edgeColor = new THREE.Color(edgeColorHex);
  mat.customProgramCacheKey = () => `alley_lantern_${cacheTag}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLanternCore = { value: coreColor };
    shader.uniforms.uLanternEdge = { value: edgeColor };
    shader.uniforms.uLanternGain = { value: gain };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLanternUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvLanternUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uLanternCore;
uniform vec3 uLanternEdge;
uniform float uLanternGain;
varying vec2 vLanternUv;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float v = clamp(vLanternUv.y, 0.0, 1.0);
  float belly = sin(v * 3.14159265);
  float coreMask = pow(max(belly, 0.001), 1.45);
  // Fine horizontal bamboo ribs attenuate backlight cleanly
  float ribWave = 0.5 + 0.5 * cos(v * 3.14159265 * 14.0);
  float ribShadow = mix(1.0, 0.62, smoothstep(0.84, 0.99, ribWave));
  // Subtle vertical paper seam grain
  float seam = 0.94 + 0.06 * sin(vLanternUv.x * 62.8318);
  vec3 gradCol = mix(uLanternEdge, uLanternCore, coreMask);
  float intensityProfile = mix(0.28, 1.18, coreMask) * ribShadow * seam;
  totalEmissiveRadiance = gradCol * uLanternGain * intensityProfile;
}`,
      );
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Injects warm interior room gradient + paper edge vignetting on shoji sliding doors
 * so backlit shoji screens read as layered warm interior rooms instead of flat peach panels.
 */
function applyBacklitShojiShader(
  mat: THREE.MeshStandardMaterial,
  innerColorHex: string,
  edgeColorHex: string,
  gain: number,
  cacheTag: string,
): THREE.MeshStandardMaterial {
  const innerColor = new THREE.Color(innerColorHex);
  const edgeColor = new THREE.Color(edgeColorHex);
  mat.customProgramCacheKey = () => `alley_shoji_${cacheTag}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShojiInner = { value: innerColor };
    shader.uniforms.uShojiEdge = { value: edgeColor };
    shader.uniforms.uShojiGain = { value: gain };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vShojiUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvShojiUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uShojiInner;
uniform vec3 uShojiEdge;
uniform float uShojiGain;
varying vec2 vShojiUv;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec2 centered = (vShojiUv - vec2(0.5, 0.44)) * 2.0;
  float dist = clamp(length(centered * vec2(0.85, 0.95)), 0.0, 1.25);
  float glow = pow(clamp(1.0 - dist * 0.68, 0.0, 1.0), 1.55);
  // Subtle interior room silhouette shadow at bottom third (wooden wainscot/counter)
  float lowerShade = smoothstep(0.05, 0.34, vShojiUv.y);
  float upperFalloff = 1.0 - smoothstep(0.72, 1.0, vShojiUv.y) * 0.42;
  vec3 shojiCol = mix(uShojiEdge, uShojiInner, glow);
  totalEmissiveRadiance = shojiCol * uShojiGain * (0.22 + 0.78 * glow) * (0.45 + 0.55 * lowerShade) * upperFalloff;
}`,
      );
  };
  mat.needsUpdate = true;
  return mat;
}

export function createAlleyMaterials(renderer: THREE.WebGLRenderer): AlleyMaterials {
  const loader = new THREE.TextureLoader();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const cobbleMaps = loadPbrSet(loader, '/assets/cobblestone_floor_04', 'cobblestone_floor_04', 2, 2, maxAniso);
  const woodMaps = loadPbrSet(loader, '/assets/dark_wooden_planks', 'dark_wooden_planks', 2, 2, maxAniso);
  const roofMaps = loadPbrSet(loader, '/assets/roof_tiles', 'roof_tiles', 2, 2, maxAniso);
  const plasterMaps = loadPbrSet(loader, '/assets/painted_plaster_wall', 'painted_plaster_wall', 2, 2, maxAniso);

  const textures: THREE.Texture[] = [
    cobbleMaps.diff, cobbleMaps.nor, cobbleMaps.arm,
    woodMaps.diff, woodMaps.nor, woodMaps.arm,
    roofMaps.diff, roofMaps.nor, roofMaps.arm,
    plasterMaps.diff, plasterMaps.nor, plasterMaps.arm,
  ];

  // 1) Wet rain-slicked cobblestones (steps & lower alley plaza)
  const cobbleWet = new THREE.MeshStandardMaterial({
    name: 'alley_cobble_wet',
    color: new THREE.Color('#707a88'),
    map: cobbleMaps.diff,
    normalMap: cobbleMaps.nor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: cobbleMaps.arm,
    aoMap: cobbleMaps.arm,
    aoMapIntensity: 0.78,
    metalnessMap: cobbleMaps.arm,
    metalness: 0.04,
    roughness: 0.36,
  });
  applySurfaceWeathering(cobbleWet, {
    triplanar: { scale: 0.52, sharpness: 4.5 },
    heightBand: {
      level: -0.05,
      height: 2.35,
      tint: '#131a24',
      roughness: 0.16,
      falloff: 0.65,
      darken: 0.64,
      tintStrength: 0.25,
    },
    macroVariation: { scale: 0.24, strength: 0.24, roughnessJitter: 0.09 },
    specularAA: { strength: 1.2, wetRoughnessFloor: 0.14 },
  });

  // 2) Damp dressed-stone step nosings, curbs & carved stone lanterns
  const cobbleCurb = new THREE.MeshStandardMaterial({
    name: 'alley_cobble_curb',
    color: new THREE.Color('#5a636e'),
    map: cobbleMaps.diff,
    normalMap: cobbleMaps.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: cobbleMaps.arm,
    aoMap: cobbleMaps.arm,
    aoMapIntensity: 0.82,
    roughness: 0.44,
    metalness: 0.03,
  });
  applySurfaceWeathering(cobbleCurb, {
    triplanar: { scale: 0.62, sharpness: 4.0 },
    heightBand: {
      level: 0.0,
      height: 0.45,
      tint: '#141c26',
      roughness: 0.18,
      darken: 0.62,
      tintStrength: 0.28,
    },
    slopeBlend: {
      topColor: '#253428',
      topRoughness: 0.68,
      threshold: 0.78,
      sharpness: 7.0,
    },
    macroVariation: { scale: 0.35, strength: 0.2 },
    specularAA: { strength: 1.05, wetRoughnessFloor: 0.14 },
  });

  // 3) Dark wet stone foundation plinths
  const stonePlinth = new THREE.MeshStandardMaterial({
    name: 'alley_stone_plinth',
    color: new THREE.Color('#424850'),
    map: cobbleMaps.diff,
    normalMap: cobbleMaps.nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: cobbleMaps.arm,
    aoMap: cobbleMaps.arm,
    aoMapIntensity: 0.84,
    roughness: 0.52,
    metalness: 0.02,
  });
  applySurfaceWeathering(stonePlinth, {
    triplanar: { scale: 0.58, sharpness: 4.0 },
    heightBand: {
      level: 0.0,
      height: 0.5,
      tint: '#11161d',
      roughness: 0.2,
      darken: 0.56,
      tintStrength: 0.3,
    },
    macroVariation: { scale: 0.3, strength: 0.18 },
    specularAA: true,
  });

  // 4) Deep dark weathered timber siding & shutters (charred wet cedar)
  const darkTimber = new THREE.MeshStandardMaterial({
    name: 'alley_dark_timber',
    color: new THREE.Color('#2a2018'),
    map: woodMaps.diff,
    normalMap: woodMaps.nor,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: woodMaps.arm,
    aoMap: woodMaps.arm,
    aoMapIntensity: 0.88,
    roughness: 0.52,
    metalness: 0.03,
  });
  applySurfaceWeathering(darkTimber, {
    triplanar: { scale: 0.55, sharpness: 4.5 },
    heightBand: {
      level: 0.0,
      height: 1.15,
      tint: '#120e0b',
      roughness: 0.2,
      falloff: 0.45,
      darken: 0.54,
      tintStrength: 0.34,
    },
    macroVariation: { scale: 0.28, strength: 0.24 },
    specularAA: { strength: 1.05, wetRoughnessFloor: 0.16 },
  });

  // 5) Charred oiled structural beams, posts, rafters, lattice
  const weatheredTrim = new THREE.MeshStandardMaterial({
    name: 'alley_weathered_trim',
    color: new THREE.Color('#221a15'),
    map: woodMaps.diff,
    normalMap: woodMaps.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: woodMaps.arm,
    aoMap: woodMaps.arm,
    aoMapIntensity: 0.78,
    roughness: 0.52,
    metalness: 0.04,
  });
  applySurfaceWeathering(weatheredTrim, {
    triplanar: { scale: 0.72, sharpness: 4.5 },
    heightBand: {
      level: 0.0,
      height: 0.85,
      tint: '#120e0b',
      roughness: 0.22,
      darken: 0.58,
      tintStrength: 0.26,
    },
    macroVariation: { scale: 0.34, strength: 0.16 },
    specularAA: true,
  });

  // 6) Rain-slicked clay/slate overhanging roof tiles
  const roofTile = new THREE.MeshStandardMaterial({
    name: 'alley_roof_tile',
    color: new THREE.Color('#3b444f'),
    map: roofMaps.diff,
    normalMap: roofMaps.nor,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: roofMaps.arm,
    aoMap: roofMaps.arm,
    aoMapIntensity: 0.85,
    roughness: 0.28,
    metalness: 0.06,
  });
  applySurfaceWeathering(roofTile, {
    triplanar: { scale: 0.65, sharpness: 5.0 },
    slopeBlend: {
      topColor: '#1b2633',
      topRoughness: 0.16,
      threshold: 0.5,
      sharpness: 6.0,
    },
    macroVariation: { scale: 0.26, strength: 0.2 },
    specularAA: { strength: 1.25, wetRoughnessFloor: 0.15 },
  });

  // 7) Darkened nocturnal weathered plaster upper walls
  const agedPlaster = new THREE.MeshStandardMaterial({
    name: 'alley_aged_plaster',
    color: new THREE.Color('#35363a'),
    map: plasterMaps.diff,
    normalMap: plasterMaps.nor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: plasterMaps.arm,
    aoMap: plasterMaps.arm,
    aoMapIntensity: 0.82,
    roughness: 0.76,
    metalness: 0.0,
  });
  applySurfaceWeathering(agedPlaster, {
    triplanar: { scale: 0.48, sharpness: 3.5 },
    heightBand: {
      level: 0.0,
      height: 1.1,
      tint: '#1c1b1a',
      roughness: 0.34,
      darken: 0.62,
      tintStrength: 0.3,
    },
    macroVariation: { scale: 0.22, strength: 0.22 },
    specularAA: true,
  });

  // 8) Wet wrought iron & copper downspouts, lantern caps, neon brackets
  const darkMetal = new THREE.MeshStandardMaterial({
    name: 'alley_dark_metal',
    color: new THREE.Color('#1c2128'),
    roughness: 0.28,
    metalness: 0.84,
  });

  // 9) Dark chalkboard / lacquer timber menu slate
  const signSlate = new THREE.MeshStandardMaterial({
    name: 'alley_sign_slate',
    color: new THREE.Color('#1c2024'),
    roughness: 0.42,
    metalness: 0.05,
  });

  // 10) Backlit warm shoji sliding doors (warm amber interior glow, vignette gradient, never peach)
  const shojiWarm = applyBacklitShojiShader(
    new THREE.MeshStandardMaterial({
      name: 'alley_shoji_warm',
      color: new THREE.Color('#2c180a'),
      emissive: new THREE.Color('#ff5508'),
      emissiveIntensity: 0.92,
      roughness: 0.76,
      metalness: 0.0,
    }),
    '#ff7418',
    '#7a1e04',
    1.15,
    'warm',
  );

  const shojiDim = applyBacklitShojiShader(
    new THREE.MeshStandardMaterial({
      name: 'alley_shoji_dim',
      color: new THREE.Color('#201309'),
      emissive: new THREE.Color('#d94608'),
      emissiveIntensity: 0.52,
      roughness: 0.8,
      metalness: 0.0,
    }),
    '#e85c10',
    '#4d1203',
    0.65,
    'dim',
  );

  // 11) Noren doorway curtains (wet woven indigo & deep crimson)
  const norenIndigo = new THREE.MeshStandardMaterial({
    name: 'alley_noren_indigo',
    color: new THREE.Color('#162338'),
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const norenBurgundy = new THREE.MeshStandardMaterial({
    name: 'alley_noren_burgundy',
    color: new THREE.Color('#471416'),
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // 12) AgX-calibrated backlit glowing paper lanterns (deep saturated red-orange/amber + bamboo ribs)
  const lanternRed = applyBacklitLanternShader(
    new THREE.MeshStandardMaterial({
      name: 'alley_lantern_red',
      color: new THREE.Color('#380800'),
      emissive: new THREE.Color('#ff2e00'),
      emissiveIntensity: 1.85,
      roughness: 0.56,
      metalness: 0.0,
    }),
    '#ff4400',
    '#730800',
    1.95,
    'red',
  );

  const lanternAmber = applyBacklitLanternShader(
    new THREE.MeshStandardMaterial({
      name: 'alley_lantern_amber',
      color: new THREE.Color('#3d1202'),
      emissive: new THREE.Color('#ff4c04'),
      emissiveIntensity: 1.75,
      roughness: 0.56,
      metalness: 0.0,
    }),
    '#ff620a',
    '#8c1800',
    1.85,
    'amber',
  );

  const lanternGold = applyBacklitLanternShader(
    new THREE.MeshStandardMaterial({
      name: 'alley_lantern_gold',
      color: new THREE.Color('#401a04'),
      emissive: new THREE.Color('#ff6208'),
      emissiveIntensity: 1.65,
      roughness: 0.58,
      metalness: 0.0,
    }),
    '#ff7d14',
    '#9e2600',
    1.72,
    'gold',
  );

  // 13) Subtle distant cyan-magenta neon tubes
  const neonCyan = new THREE.MeshStandardMaterial({
    name: 'alley_neon_cyan',
    color: new THREE.Color('#10a8cc'),
    emissive: new THREE.Color('#0ad8ff'),
    emissiveIntensity: 2.6,
    roughness: 0.18,
    metalness: 0.0,
  });

  const neonMagenta = new THREE.MeshStandardMaterial({
    name: 'alley_neon_magenta',
    color: new THREE.Color('#b81878'),
    emissive: new THREE.Color('#ff1894'),
    emissiveIntensity: 2.45,
    roughness: 0.18,
    metalness: 0.0,
  });

  const materials: THREE.Material[] = [
    cobbleWet,
    cobbleCurb,
    stonePlinth,
    darkTimber,
    weatheredTrim,
    roofTile,
    agedPlaster,
    darkMetal,
    signSlate,
    shojiWarm,
    shojiDim,
    norenIndigo,
    norenBurgundy,
    lanternRed,
    lanternAmber,
    lanternGold,
    neonCyan,
    neonMagenta,
  ];

  return {
    cobbleWet,
    cobbleCurb,
    stonePlinth,
    darkTimber,
    weatheredTrim,
    roofTile,
    agedPlaster,
    darkMetal,
    signSlate,
    shojiWarm,
    shojiDim,
    norenIndigo,
    norenBurgundy,
    lanternRed,
    lanternAmber,
    lanternGold,
    neonCyan,
    neonMagenta,
    dispose() {
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
