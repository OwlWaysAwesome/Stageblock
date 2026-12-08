import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft/weathering';

export interface HighlandMaterials {
  cliffTerrain: THREE.MeshStandardMaterial;
  cairnStone: THREE.MeshStandardMaterial;
  screeRock: THREE.MeshStandardMaterial;
  flagstone: THREE.MeshStandardMaterial;
  jettyPlank: THREE.MeshStandardMaterial;
  jettyPiling: THREE.MeshStandardMaterial;
  ironHardware: THREE.MeshStandardMaterial;
  mooringRope: THREE.MeshStandardMaterial;
  lanternGlass: THREE.MeshStandardMaterial;
  pineBark: THREE.MeshStandardMaterial;
  pineFoliage: THREE.MeshStandardMaterial;
  heatherGrass: THREE.MeshStandardMaterial;
  heatherBloom: THREE.MeshStandardMaterial;
  dispose(): void;
}

function loadPbrSet(
  loader: THREE.TextureLoader,
  basePath: string,
  maxAnisotropy: number,
  repeat: [number, number] = [1, 1],
): {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  armMap: THREE.Texture;
} {
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };

  const map = configure(loader.load(`${basePath}_diff.webp`), true);
  const normalMap = configure(loader.load(`${basePath}_nor_gl.webp`), false);
  const armMap = configure(loader.load(`${basePath}_arm.webp`), false);

  return { map, normalMap, armMap };
}

export function createHighlandMaterials(renderer: THREE.WebGLRenderer): HighlandMaterials {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const rockSet = loadPbrSet(loader, '/assets/mossy_rock/mossy_rock', maxAniso, [1, 1]);
  const woodSet = loadPbrSet(
    loader,
    '/assets/weathered_brown_planks/weathered_brown_planks',
    maxAniso,
    [1, 1],
  );

  // 1) Sculpted dark Scottish basalt/granite cliffs with wet tidal gloss + selective mossy ledges
  const cliffTerrain = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'highland_cliff_terrain_mat',
      color: new THREE.Color('#636b69'),
      map: rockSet.map,
      normalMap: rockSet.normalMap,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughnessMap: rockSet.armMap,
      aoMap: rockSet.armMap,
      aoMapIntensity: 0.88,
      roughness: 0.88,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.34, sharpness: 4.5 },
      heightBand: {
        level: 0.0,
        height: 1.1,
        tint: '#0c1215',
        roughness: 0.13,
        falloff: 0.45,
        darken: 0.34,
        tintStrength: 0.5,
      },
      slopeBlend: {
        topColor: '#2c3c24',
        topRoughness: 0.92,
        threshold: 0.83,
        sharpness: 5.8,
      },
      macroVariation: {
        scale: 0.09,
        strength: 0.3,
        roughnessJitter: 0.14,
      },
    },
  );

  // 2) Old weathered dry-stacked Scottish granite cairn
  const cairnStone = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'highland_cairn_stone_mat',
      color: new THREE.Color('#7f8783'),
      map: rockSet.map,
      normalMap: rockSet.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: rockSet.armMap,
      aoMap: rockSet.armMap,
      aoMapIntensity: 0.9,
      roughness: 0.88,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.88, sharpness: 4.0 },
      slopeBlend: {
        topColor: '#36492b',
        topRoughness: 0.93,
        threshold: 0.60,
        sharpness: 6.5,
      },
      macroVariation: {
        scale: 0.58,
        strength: 0.28,
        roughnessJitter: 0.12,
      },
    },
  );

  // 3) Coastal scree & mossy cliffside boulders (for instanced lean scree rocks)
  const screeRock = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'highland_scree_rock_mat',
      color: new THREE.Color('#666f6c'),
      map: rockSet.map,
      normalMap: rockSet.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: rockSet.armMap,
      roughness: 0.88,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.65, sharpness: 4.0 },
      heightBand: {
        level: 0.0,
        height: 0.95,
        tint: '#0d1316',
        roughness: 0.14,
        falloff: 0.4,
        darken: 0.36,
      },
      slopeBlend: {
        topColor: '#2d3f25',
        topRoughness: 0.92,
        threshold: 0.62,
        sharpness: 6.5,
      },
      macroVariation: {
        scale: 0.42,
        strength: 0.24,
      },
    },
  );

  // 4) Damp coastal path stepping flagstones
  const flagstone = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'highland_flagstone_mat',
      color: new THREE.Color('#77807d'),
      map: rockSet.map,
      normalMap: rockSet.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: rockSet.armMap,
      roughness: 0.72,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.95, sharpness: 4.0 },
      heightBand: {
        level: 0.0,
        height: 0.65,
        tint: '#141c1f',
        roughness: 0.2,
        darken: 0.48,
      },
      macroVariation: {
        scale: 0.48,
        strength: 0.22,
      },
    },
  );

  // 5) Salt-bleached weathered timber jetty deck planks & beams
  const jettyPlank = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'jetty_weathered_plank_mat',
      color: new THREE.Color('#8e8679'),
      map: woodSet.map,
      normalMap: woodSet.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: woodSet.armMap,
      aoMap: woodSet.armMap,
      aoMapIntensity: 0.82,
      roughness: 0.84,
      metalness: 0.0,
    }),
    {
      heightBand: {
        level: 0.0,
        height: 0.8,
        tint: '#111a18',
        roughness: 0.18,
        falloff: 0.35,
        darken: 0.38,
        tintStrength: 0.48,
      },
      slopeBlend: {
        topColor: '#485241',
        topRoughness: 0.9,
        threshold: 0.84,
        sharpness: 10.0,
      },
      macroVariation: {
        scale: 0.45,
        strength: 0.22,
        roughnessJitter: 0.12,
      },
    },
  );

  // 6) Timber pilings & tidal cross-braces
  const jettyPiling = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'jetty_piling_mat',
      color: new THREE.Color('#7a7266'),
      map: woodSet.map,
      normalMap: woodSet.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: woodSet.armMap,
      roughness: 0.88,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.65, sharpness: 4.0 },
      heightBand: {
        level: 0.0,
        height: 1.0,
        tint: '#0d1613',
        roughness: 0.14,
        falloff: 0.38,
        darken: 0.32,
        tintStrength: 0.55,
      },
      macroVariation: {
        scale: 0.48,
        strength: 0.2,
      },
    },
  );

  // 7) Forged iron hardware
  const ironHardware = new THREE.MeshStandardMaterial({
    name: 'jetty_iron_mat',
    color: new THREE.Color('#25282b'),
    roughness: 0.62,
    metalness: 0.76,
  });

  // 8) Damp weathered hemp mooring rope
  const mooringRope = new THREE.MeshStandardMaterial({
    name: 'jetty_rope_mat',
    color: new THREE.Color('#756a54'),
    roughness: 0.94,
    metalness: 0.0,
  });

  // 9) Warm overcast-dawn brass storm lantern glass glow
  const lanternGlass = new THREE.MeshStandardMaterial({
    name: 'jetty_lantern_glass_mat',
    color: new THREE.Color('#ffd89b'),
    emissive: new THREE.Color('#ff9636'),
    emissiveIntensity: 2.6,
    roughness: 0.22,
    metalness: 0.0,
  });

  // 10) Wind-sculpted coastal Scots pine bark
  const pineBark = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'coastal_pine_bark_mat',
      color: new THREE.Color('#5a483a'),
      map: woodSet.map,
      normalMap: woodSet.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: woodSet.armMap,
      roughness: 0.94,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.95, sharpness: 4.0 },
      slopeBlend: {
        topColor: '#32422b',
        topRoughness: 0.95,
        threshold: 0.72,
        sharpness: 6.0,
      },
      macroVariation: {
        scale: 0.55,
        strength: 0.24,
      },
    },
  );

  // 11) Deep moody wind-swept Scots pine needle clusters (uses vertexColors for crown depth AO)
  const pineFoliage = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'coastal_pine_foliage_mat',
      color: new THREE.Color('#1a2d1c'),
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
    {
      slopeBlend: {
        topColor: '#273d26',
        topRoughness: 0.84,
        threshold: 0.54,
        sharpness: 4.5,
      },
      macroVariation: {
        scale: 0.48,
        strength: 0.26,
      },
    },
  );

  // 12) Scottish coastal tussock grass & muted russet-purple highland heather
  const heatherGrass = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'highland_heather_grass_mat',
      color: new THREE.Color('#3a4728'),
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
    {
      macroVariation: {
        scale: 0.3,
        strength: 0.3,
      },
    },
  );

  const heatherBloom = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'highland_heather_bloom_mat',
      color: new THREE.Color('#5a434a'),
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
    {
      macroVariation: {
        scale: 0.32,
        strength: 0.28,
      },
    },
  );

  const allMaterials = [
    cliffTerrain,
    cairnStone,
    screeRock,
    flagstone,
    jettyPlank,
    jettyPiling,
    ironHardware,
    mooringRope,
    lanternGlass,
    pineBark,
    pineFoliage,
    heatherGrass,
    heatherBloom,
  ];
  const allTextures = [
    rockSet.map,
    rockSet.normalMap,
    rockSet.armMap,
    woodSet.map,
    woodSet.normalMap,
    woodSet.armMap,
  ];

  return {
    cliffTerrain,
    cairnStone,
    screeRock,
    flagstone,
    jettyPlank,
    jettyPiling,
    ironHardware,
    mooringRope,
    lanternGlass,
    pineBark,
    pineFoliage,
    heatherGrass,
    heatherBloom,
    dispose() {
      for (const m of allMaterials) m.dispose();
      for (const t of allTextures) t.dispose();
    },
  };
}
