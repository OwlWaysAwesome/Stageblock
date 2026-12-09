import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft/weathering';

export interface PavilionMaterials {
  travertineAshlar: THREE.MeshStandardMaterial;
  travertineCarved: THREE.MeshStandardMaterial;
  travertineDomeInterior: THREE.MeshStandardMaterial;
  bronzeBasin: THREE.MeshStandardMaterial;
  bronzeTrim: THREE.MeshStandardMaterial;
  courtyardPaving: THREE.MeshStandardMaterial;
  hillsideTerrain: THREE.MeshStandardMaterial;
  foliageGrass: THREE.MeshStandardMaterial;
  cypressFoliage: THREE.MeshStandardMaterial;
  cypressBark: THREE.MeshStandardMaterial;
  dispose: () => void;
}

interface TextureSet {
  diff?: THREE.Texture;
  nor: THREE.Texture;
  arm: THREE.Texture;
}

function loadTexture(
  loader: THREE.TextureLoader,
  url: string,
  isColor: boolean,
  maxAnisotropy: number,
  repeat: [number, number] = [1, 1],
): THREE.Texture {
  const tex = loader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

function loadTextureSet(
  loader: THREE.TextureLoader,
  baseDir: string,
  prefix: string,
  maxAnisotropy: number,
  options: { includeDiff?: boolean; repeat?: [number, number] } = {},
): TextureSet {
  const repeat = options.repeat ?? [1, 1];
  const includeDiff = options.includeDiff ?? true;
  return {
    diff: includeDiff
      ? loadTexture(loader, `${baseDir}/${prefix}_diff.webp`, true, maxAnisotropy, repeat)
      : undefined,
    nor: loadTexture(loader, `${baseDir}/${prefix}_nor_gl.webp`, false, maxAnisotropy, repeat),
    arm: loadTexture(loader, `${baseDir}/${prefix}_arm.webp`, false, maxAnisotropy, repeat),
  };
}

export function createPavilionMaterials(renderer: THREE.WebGLRenderer): PavilionMaterials {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const textures: THREE.Texture[] = [];

  const trackSet = (set: TextureSet): TextureSet => {
    if (set.diff) textures.push(set.diff);
    textures.push(set.nor, set.arm);
    return set;
  };

  // Real CC0 Poly Haven 1K WebP PBR maps
  const ashlarSet = trackSet(
    loadTextureSet(loader, '/assets/marble_01', 'marble_01', maxAniso),
  );
  const monolithicStoneSet = trackSet(
    loadTextureSet(loader, '/assets/sandstone_cracks', 'sandstone_cracks', maxAniso),
  );
  const pavingSet = trackSet(
    loadTextureSet(loader, '/assets/precast_stone_paving', 'precast_stone_paving', maxAniso, {
      repeat: [10, 10],
    }),
  );
  const castMetalSet = trackSet(
    loadTextureSet(loader, '/assets/rusty_metal_04', 'rusty_metal_04', maxAniso, {
      includeDiff: false,
    }),
  );

  // 1) Monumental Roman Travertine Ashlar (stepped plinth, spandrel arches, dome exterior, entablature)
  const travertineAshlar = new THREE.MeshStandardMaterial({
    name: 'mat_travertine_ashlar',
    color: new THREE.Color('#f0dec0'),
    map: ashlarSet.diff,
    normalMap: ashlarSet.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: ashlarSet.arm,
    aoMap: ashlarSet.arm,
    aoMapIntensity: 0.78,
    roughness: 0.85,
    metalness: 0.0,
  });
  applySurfaceWeathering(travertineAshlar, {
    triplanar: { scale: 0.34, sharpness: 4.5 },
    heightBand: {
      level: 0.0,
      height: 0.34,
      tint: '#625240',
      roughness: 0.74,
      darken: 0.74,
      tintStrength: 0.24,
    },
    macroVariation: { scale: 0.14, strength: 0.17, roughnessJitter: 0.08 },
  });

  // 2) Monolithic Carved Travertine (fluted column shafts, capitals, bases, ribs, mouldings, benches)
  const travertineCarved = new THREE.MeshStandardMaterial({
    name: 'mat_travertine_carved',
    color: new THREE.Color('#ebd8bc'),
    map: monolithicStoneSet.diff,
    normalMap: monolithicStoneSet.nor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: monolithicStoneSet.arm,
    aoMap: monolithicStoneSet.arm,
    aoMapIntensity: 0.6,
    roughness: 0.82,
    metalness: 0.0,
  });
  applySurfaceWeathering(travertineCarved, {
    triplanar: { scale: 0.48, sharpness: 4.0 },
    heightBand: {
      level: 0.94,
      height: 0.45,
      tint: '#786754',
      roughness: 0.76,
      darken: 0.8,
      tintStrength: 0.22,
    },
    macroVariation: { scale: 0.22, strength: 0.14, roughnessJitter: 0.07 },
  });

  // 3) Slightly warmer, subtly lighter interior dome soffit stone to carry golden bounce light
  const travertineDomeInterior = new THREE.MeshStandardMaterial({
    name: 'mat_travertine_dome_interior',
    color: new THREE.Color('#f2e3c8'),
    map: ashlarSet.diff,
    normalMap: ashlarSet.nor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: ashlarSet.arm,
    aoMap: ashlarSet.arm,
    aoMapIntensity: 0.55,
    roughness: 0.84,
    metalness: 0.0,
  });
  applySurfaceWeathering(travertineDomeInterior, {
    triplanar: { scale: 0.42, sharpness: 3.5 },
    macroVariation: { scale: 0.18, strength: 0.12, roughnessJitter: 0.06 },
  });

  // 4) Sunken Cast Bronze Basin — aged burnished Roman bronze with wet waterline & subtle verdigris
  const bronzeBasin = new THREE.MeshStandardMaterial({
    name: 'mat_bronze_basin',
    color: new THREE.Color('#a46e3b'),
    normalMap: castMetalSet.nor,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughnessMap: castMetalSet.arm,
    aoMap: castMetalSet.arm,
    aoMapIntensity: 0.6,
    roughness: 0.38,
    metalness: 0.9,
  });
  applySurfaceWeathering(bronzeBasin, {
    triplanar: { scale: 0.85, sharpness: 3.5 },
    heightBand: {
      level: 0.68,
      height: 0.24,
      tint: '#3c2614',
      roughness: 0.16,
      darken: 0.68,
      tintStrength: 0.3,
    },
    macroVariation: { scale: 0.55, strength: 0.16, roughnessJitter: 0.09 },
    specularAA: { strength: 1.1, wetRoughnessFloor: 0.16 },
  });

  // 5) Burnished Bronze Accents (basin medallions, oculus inner compression liner, urn bands)
  const bronzeTrim = new THREE.MeshStandardMaterial({
    name: 'mat_bronze_trim',
    color: new THREE.Color('#c2894a'),
    normalMap: castMetalSet.nor,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughnessMap: castMetalSet.arm,
    aoMap: castMetalSet.arm,
    aoMapIntensity: 0.45,
    roughness: 0.3,
    metalness: 0.94,
  });
  applySurfaceWeathering(bronzeTrim, {
    triplanar: { scale: 1.1, sharpness: 3.5 },
    macroVariation: { scale: 0.6, strength: 0.14, roughnessJitter: 0.08 },
    specularAA: { strength: 1.0 },
  });

  // 6) Weathered Mediterranean Courtyard Stone Paving (aged warm Roman limestone flags)
  const courtyardPaving = new THREE.MeshStandardMaterial({
    name: 'mat_courtyard_paving',
    color: new THREE.Color('#bfb5a2'),
    map: pavingSet.diff,
    normalMap: pavingSet.nor,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: pavingSet.arm,
    aoMap: pavingSet.arm,
    aoMapIntensity: 0.72,
    roughness: 0.89,
    metalness: 0.0,
  });
  applySurfaceWeathering(courtyardPaving, {
    triplanar: { scale: 0.22, sharpness: 5.0 },
    macroVariation: { scale: 0.085, strength: 0.22, roughnessJitter: 0.09 },
    specularAA: { strength: 1.2 },
  });

  // 7) Sun-baked Mediterranean Limestone Hillside Terrain
  const hillsideTerrain = new THREE.MeshStandardMaterial({
    name: 'mat_hillside_terrain',
    color: new THREE.Color('#8e7b62'),
    map: monolithicStoneSet.diff,
    normalMap: monolithicStoneSet.nor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: monolithicStoneSet.arm,
    aoMap: monolithicStoneSet.arm,
    aoMapIntensity: 0.75,
    roughness: 0.94,
    metalness: 0.0,
  });
  applySurfaceWeathering(hillsideTerrain, {
    triplanar: { scale: 0.36, sharpness: 3.5 },
    slopeBlend: {
      topColor: '#565a38',
      topRoughness: 0.95,
      threshold: 0.82,
      sharpness: 5.5,
    },
    macroVariation: { scale: 0.055, strength: 0.28, roughnessJitter: 0.08 },
  });

  // 8) Dry Golden-Hour Hillside Grass / Shrub Tufts
  const foliageGrass = new THREE.MeshStandardMaterial({
    name: 'mat_foliage_grass',
    color: new THREE.Color('#777044'),
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applySurfaceWeathering(foliageGrass, {
    macroVariation: { scale: 0.14, strength: 0.22, roughnessJitter: 0.06 },
  });

  // 9) Distant Mediterranean Cypress Trees (rich deep Tuscan olive-green foliage)
  const cypressFoliage = new THREE.MeshStandardMaterial({
    name: 'mat_cypress_foliage',
    color: new THREE.Color('#34452b'),
    normalMap: monolithicStoneSet.nor,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.92,
    metalness: 0.0,
  });
  applySurfaceWeathering(cypressFoliage, {
    triplanar: { scale: 1.4, sharpness: 2.5 },
    macroVariation: { scale: 0.35, strength: 0.28, roughnessJitter: 0.08 },
  });

  const cypressBark = new THREE.MeshStandardMaterial({
    name: 'mat_cypress_bark',
    color: new THREE.Color('#5a4738'),
    normalMap: monolithicStoneSet.nor,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughness: 0.92,
    metalness: 0.0,
  });
  applySurfaceWeathering(cypressBark, {
    triplanar: { scale: 1.2, sharpness: 3.0 },
    macroVariation: { scale: 0.4, strength: 0.16 },
  });

  const allMaterials: THREE.Material[] = [
    travertineAshlar,
    travertineCarved,
    travertineDomeInterior,
    bronzeBasin,
    bronzeTrim,
    courtyardPaving,
    hillsideTerrain,
    foliageGrass,
    cypressFoliage,
    cypressBark,
  ];

  return {
    travertineAshlar,
    travertineCarved,
    travertineDomeInterior,
    bronzeBasin,
    bronzeTrim,
    courtyardPaving,
    hillsideTerrain,
    foliageGrass,
    cypressFoliage,
    cypressBark,
    dispose() {
      for (const m of allMaterials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
