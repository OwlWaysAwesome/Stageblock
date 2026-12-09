import * as THREE from 'three';
import { applySurfaceWeathering } from '../stagecraft/weathering';

export interface HighlandMaterials {
  terrain: THREE.MeshStandardMaterial;
  cairnStone: THREE.MeshStandardMaterial;
  flagstone: THREE.MeshStandardMaterial;
  jettyWood: THREE.MeshStandardMaterial;
  jettyIron: THREE.MeshStandardMaterial;
  jettyRope: THREE.MeshStandardMaterial;
  lanternFlame: THREE.MeshStandardMaterial;
  lanternGlass: THREE.MeshPhysicalMaterial;
  pineBark: THREE.MeshStandardMaterial;
  pineNeedles: THREE.MeshStandardMaterial;
  heather: THREE.MeshStandardMaterial;
  tussockGrass: THREE.MeshStandardMaterial;
  ready: Promise<void>;
  dispose(): void;
}

interface PbrTextureTriplet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  armMap: THREE.Texture;
}

function loadPbrTriplet(
  loader: THREE.TextureLoader,
  basePath: string,
  stem: string,
  repeat: [number, number],
  maxAnisotropy: number,
  promises: Promise<void>[],
): PbrTextureTriplet {
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };

  let resolveDiff!: () => void;
  let resolveNorm!: () => void;
  let resolveArm!: () => void;
  promises.push(
    new Promise((r) => {
      resolveDiff = r;
    }),
    new Promise((r) => {
      resolveNorm = r;
    }),
    new Promise((r) => {
      resolveArm = r;
    }),
  );

  const map = configure(
    loader.load(
      `${basePath}/${stem}_diff.webp`,
      () => resolveDiff(),
      undefined,
      () => resolveDiff(),
    ),
    true,
  );
  const normalMap = configure(
    loader.load(
      `${basePath}/${stem}_nor_gl.webp`,
      () => resolveNorm(),
      undefined,
      () => resolveNorm(),
    ),
    false,
  );
  const armMap = configure(
    loader.load(
      `${basePath}/${stem}_arm.webp`,
      () => resolveArm(),
      undefined,
      () => resolveArm(),
    ),
    false,
  );

  return { map, normalMap, armMap };
}

export function createHighlandMaterials(
  renderer: THREE.WebGLRenderer,
  waterLevel: number,
): HighlandMaterials {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loadPromises: Promise<void>[] = [];
  const allTextures: THREE.Texture[] = [];

  const registerTriplet = (t: PbrTextureTriplet): PbrTextureTriplet => {
    allTextures.push(t.map, t.normalMap, t.armMap);
    return t;
  };

  const darkRock = registerTriplet(
    loadPbrTriplet(loader, '/assets/dark_rock', 'dark_rock', [1, 1], maxAniso, loadPromises),
  );
  const mossyStone = registerTriplet(
    loadPbrTriplet(
      loader,
      '/assets/mossy_stone_wall',
      'mossy_stone_wall',
      [1, 1],
      maxAniso,
      loadPromises,
    ),
  );
  const weatheredWood = registerTriplet(
    loadPbrTriplet(
      loader,
      '/assets/weathered_brown_planks',
      'weathered_brown_planks',
      [1, 1],
      maxAniso,
      loadPromises,
    ),
  );
  const pineBark = registerTriplet(
    loadPbrTriplet(loader, '/assets/pine_bark', 'pine_bark', [1, 3], maxAniso, loadPromises),
  );

  // 1) Sculpted coastal highland terrain: rugged dark basalt cliffs + mossy olive-green terraces + wet dark tidal line
  const terrain = new THREE.MeshStandardMaterial({
    name: 'highland_terrain_mat',
    color: new THREE.Color('#b6bcc2'),
    map: darkRock.map,
    normalMap: darkRock.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    aoMap: darkRock.armMap,
    aoMapIntensity: 0.92,
    roughnessMap: darkRock.armMap,
    roughness: 0.94,
    metalness: 0.0,
    vertexColors: true,
  });
  applySurfaceWeathering(terrain, {
    triplanar: { scale: 0.16, sharpness: 3.4 },
    heightBand: {
      level: waterLevel - 0.15,
      height: 1.05,
      tint: '#0c1114',
      roughness: 0.28,
      darken: 0.34,
      tintStrength: 0.56,
      falloff: 0.44,
    },
    slopeBlend: {
      topColor: '#2a3820',
      topRoughness: 0.9,
      threshold: 0.77,
      sharpness: 6.8,
    },
    macroVariation: { scale: 0.065, strength: 0.32, roughnessJitter: 0.14 },
    specularAA: { strength: 1.15, wetRoughnessFloor: 0.24 },
  });

  // 2) Old weathered dry-stone cairn & jetty stone abutment
  const cairnStone = new THREE.MeshStandardMaterial({
    name: 'cairn_stone_mat',
    color: new THREE.Color('#a8b0b2'),
    map: mossyStone.map,
    normalMap: mossyStone.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    aoMap: mossyStone.armMap,
    aoMapIntensity: 0.92,
    roughnessMap: mossyStone.armMap,
    roughness: 0.92,
    metalness: 0.0,
  });
  applySurfaceWeathering(cairnStone, {
    triplanar: { scale: 0.62, sharpness: 3.5 },
    heightBand: {
      level: waterLevel - 0.15,
      height: 1.0,
      tint: '#12181a',
      roughness: 0.17,
      darken: 0.44,
      tintStrength: 0.42,
      falloff: 0.35,
    },
    slopeBlend: {
      topColor: '#3a4a2e',
      topRoughness: 0.9,
      threshold: 0.66,
      sharpness: 5.5,
    },
    macroVariation: { scale: 0.45, strength: 0.24, roughnessJitter: 0.1 },
    specularAA: { strength: 1.05, wetRoughnessFloor: 0.17 },
  });

  // 3) Embedded footpath granite flagstones
  const flagstone = new THREE.MeshStandardMaterial({
    name: 'path_flagstone_mat',
    color: new THREE.Color('#9ea6ab'),
    map: darkRock.map,
    normalMap: darkRock.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    aoMap: darkRock.armMap,
    aoMapIntensity: 0.8,
    roughnessMap: darkRock.armMap,
    roughness: 0.8,
    metalness: 0.0,
  });
  applySurfaceWeathering(flagstone, {
    triplanar: { scale: 0.78, sharpness: 4.0 },
    heightBand: {
      level: waterLevel,
      height: 0.95,
      tint: '#151c20',
      roughness: 0.2,
      darken: 0.54,
      tintStrength: 0.35,
    },
    macroVariation: { scale: 0.55, strength: 0.2 },
    specularAA: true,
  });

  // 4) Old weathered jetty timber (salt-bleached silver-brown top, wet dark algae tidal base)
  const jettyWood = new THREE.MeshStandardMaterial({
    name: 'jetty_wood_mat',
    color: new THREE.Color('#9a9083'),
    map: weatheredWood.map,
    normalMap: weatheredWood.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    aoMap: weatheredWood.armMap,
    aoMapIntensity: 0.9,
    roughnessMap: weatheredWood.armMap,
    roughness: 0.85,
    metalness: 0.0,
  });
  applySurfaceWeathering(jettyWood, {
    heightBand: {
      level: waterLevel - 0.1,
      height: 0.95,
      tint: '#141e19',
      roughness: 0.17,
      darken: 0.4,
      tintStrength: 0.54,
      falloff: 0.36,
    },
    slopeBlend: {
      topColor: '#48523f',
      topRoughness: 0.82,
      threshold: 0.89,
      sharpness: 10.0,
    },
    macroVariation: { scale: 0.36, strength: 0.22, roughnessJitter: 0.1 },
    specularAA: { strength: 1.1, wetRoughnessFloor: 0.17 },
  });

  // 5) Weathered forged iron for lantern frame, brackets & mooring cleats
  const jettyIron = new THREE.MeshStandardMaterial({
    name: 'jetty_iron_mat',
    color: new THREE.Color('#202427'),
    roughness: 0.58,
    metalness: 0.84,
  });
  applySurfaceWeathering(jettyIron, {
    macroVariation: { scale: 1.6, strength: 0.18, roughnessJitter: 0.14 },
    specularAA: true,
  });

  // 6) Damp braided hemp mooring rope
  const jettyRope = new THREE.MeshStandardMaterial({
    name: 'jetty_rope_mat',
    color: new THREE.Color('#6c604b'),
    roughness: 0.94,
    metalness: 0.0,
  });

  // 7) AgX-calibrated warm storm lantern flame (deep saturated red-orange)
  const lanternFlame = new THREE.MeshStandardMaterial({
    name: 'lantern_flame_mat',
    color: new THREE.Color('#ff4d06'),
    emissive: new THREE.Color('#ff4400'),
    emissiveIntensity: 2.05,
    roughness: 0.35,
    metalness: 0.0,
  });

  // 8) Salt-hazed lantern glass sleeve
  const lanternGlass = new THREE.MeshPhysicalMaterial({
    name: 'lantern_glass_mat',
    color: new THREE.Color('#ffc994'),
    emissive: new THREE.Color('#ff5a0e'),
    emissiveIntensity: 0.65,
    roughness: 0.22,
    metalness: 0.0,
    transmission: 0.55,
    transparent: true,
    opacity: 0.74,
    ior: 1.48,
  });

  // 9) Wind-bent coastal Scots pine bark (rich warm reddish-grey Scottish pine bark)
  const pineBarkMat = new THREE.MeshStandardMaterial({
    name: 'pine_bark_mat',
    color: new THREE.Color('#b09580'),
    map: pineBark.map,
    normalMap: pineBark.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    aoMap: pineBark.armMap,
    aoMapIntensity: 0.88,
    roughnessMap: pineBark.armMap,
    roughness: 0.92,
    metalness: 0.0,
  });
  applySurfaceWeathering(pineBarkMat, {
    slopeBlend: {
      topColor: '#3a4a30',
      topRoughness: 0.9,
      threshold: 0.68,
      sharpness: 6.0,
    },
    macroVariation: { scale: 0.55, strength: 0.18 },
    specularAA: true,
  });

  // 10) Deep Atlantic evergreen Scots pine needle crowns
  const pineNeedles = new THREE.MeshStandardMaterial({
    name: 'pine_needles_mat',
    color: new THREE.Color('#1d3124'),
    roughness: 0.84,
    metalness: 0.0,
    vertexColors: true,
  });
  applySurfaceWeathering(pineNeedles, {
    slopeBlend: {
      topColor: '#2d4434',
      topRoughness: 0.8,
      threshold: 0.62,
      sharpness: 4.5,
    },
    macroVariation: { scale: 0.38, strength: 0.24, roughnessJitter: 0.08 },
    specularAA: true,
  });

  // 11) Authentic earthy Scottish highland heather (double-sided feathery sprig clusters)
  const heather = new THREE.MeshStandardMaterial({
    name: 'highland_heather_mat',
    color: new THREE.Color('#5a4649'),
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  applySurfaceWeathering(heather, {
    macroVariation: { scale: 0.42, strength: 0.28 },
  });

  // 12) Wind-swept coastal sedge & tussock grass
  const tussockGrass = new THREE.MeshStandardMaterial({
    name: 'tussock_grass_mat',
    color: new THREE.Color('#4d5536'),
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  applySurfaceWeathering(tussockGrass, {
    macroVariation: { scale: 0.4, strength: 0.24 },
  });

  const allMaterials: THREE.Material[] = [
    terrain,
    cairnStone,
    flagstone,
    jettyWood,
    jettyIron,
    jettyRope,
    lanternFlame,
    lanternGlass,
    pineBarkMat,
    pineNeedles,
    heather,
    tussockGrass,
  ];

  return {
    terrain,
    cairnStone,
    flagstone,
    jettyWood,
    jettyIron,
    jettyRope,
    lanternFlame,
    lanternGlass,
    pineBark: pineBarkMat,
    pineNeedles,
    heather,
    tussockGrass,
    ready: Promise.all(loadPromises).then(() => undefined),
    dispose() {
      for (const m of allMaterials) m.dispose();
      for (const t of allTextures) t.dispose();
    },
  };
}
