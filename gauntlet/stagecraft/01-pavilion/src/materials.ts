import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft';

export interface PavilionMaterials {
  travertineAshlar: THREE.MeshStandardMaterial;
  travertineCarved: THREE.MeshStandardMaterial;
  travertineDark: THREE.MeshStandardMaterial;
  bronzeBasin: THREE.MeshPhysicalMaterial;
  courtyardStone: THREE.MeshStandardMaterial;
  hillsideEarth: THREE.MeshStandardMaterial;
  cypressFoliage: THREE.MeshStandardMaterial;
  cypressBark: THREE.MeshStandardMaterial;
  dispose(): void;
}

interface TextureSet {
  diff?: THREE.Texture;
  nor: THREE.Texture;
  arm: THREE.Texture;
}

function loadTextureSet(
  loader: THREE.TextureLoader,
  basePath: string,
  id: string,
  anisotropy: number,
  includeDiffuse: boolean,
  tracked: THREE.Texture[],
): TextureSet {
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = anisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tracked.push(tex);
    return tex;
  };

  const diff = includeDiffuse
    ? configure(loader.load(`${basePath}/${id}/${id}_diff.webp`), true)
    : undefined;
  const nor = configure(loader.load(`${basePath}/${id}/${id}_nor_gl.webp`), false);
  const arm = configure(loader.load(`${basePath}/${id}/${id}_arm.webp`), false);
  arm.channel = 0;

  return { diff, nor, arm };
}

export function createPavilionMaterials(renderer: THREE.WebGLRenderer): PavilionMaterials {
  const loader = new THREE.TextureLoader();
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const marbleSet = loadTextureSet(loader, './assets', 'marble_01', anisotropy, true, textures);
  const sandstoneSet = loadTextureSet(
    loader,
    './assets',
    'sandstone_cracks',
    anisotropy,
    true,
    textures,
  );
  const stoneTilesSet = loadTextureSet(
    loader,
    './assets',
    'stone_tiles',
    anisotropy,
    true,
    textures,
  );
  const bronzeMetalSet = loadTextureSet(
    loader,
    './assets',
    'rusty_metal_04',
    anisotropy,
    false,
    textures,
  );

  // 1) Dressed ashlar Roman travertine (stepped plinth, arches, entablature, dome shell)
  const travertineAshlar = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'TravertineAshlar',
      color: new THREE.Color('#f2e2c8'),
      map: marbleSet.diff,
      normalMap: marbleSet.nor,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: marbleSet.arm,
      aoMap: marbleSet.arm,
      aoMapIntensity: 0.78,
      roughness: 0.8,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.34, sharpness: 4.5 },
      heightBand: {
        level: 0.0,
        height: 0.38,
        tint: '#564738',
        roughness: 0.88,
        falloff: 0.22,
        darken: 0.76,
        tintStrength: 0.26,
      },
      slopeBlend: {
        topColor: '#e7d6b8',
        topRoughness: 0.78,
        threshold: 0.84,
        sharpness: 6.0,
      },
      macroVariation: { scale: 0.14, strength: 0.14, roughnessJitter: 0.08 },
    },
  );
  materials.push(travertineAshlar);

  // 2) Fine carved Roman travertine harmonized with marble_01 tone (fluted columns, capitals, ribs, dentils, benches)
  // Cool ivory counter-tint neutralizes sandstone_cracks peach cast so all stone feels carved from one Tivoli quarry.
  const travertineCarved = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'TravertineCarved',
      color: new THREE.Color('#dce2e8'),
      map: sandstoneSet.diff,
      normalMap: sandstoneSet.nor,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: sandstoneSet.arm,
      aoMap: sandstoneSet.arm,
      aoMapIntensity: 0.65,
      roughness: 0.78,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.45, sharpness: 4.0 },
      heightBand: {
        level: 0.78,
        height: 0.26,
        tint: '#6e5e4b',
        roughness: 0.86,
        falloff: 0.16,
        darken: 0.84,
        tintStrength: 0.2,
      },
      macroVariation: { scale: 0.2, strength: 0.11, roughnessJitter: 0.06 },
    },
  );
  materials.push(travertineCarved);

  // 3) Warm umber-travertine accent (inlaid floor border, interior dome coffers, bench footings)
  const travertineDark = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'TravertineDarkAccent',
      color: new THREE.Color('#b6a288'),
      map: sandstoneSet.diff,
      normalMap: sandstoneSet.nor,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: sandstoneSet.arm,
      aoMap: sandstoneSet.arm,
      aoMapIntensity: 0.82,
      roughness: 0.74,
      metalness: 0.02,
    }),
    {
      triplanar: { scale: 0.52, sharpness: 4.0 },
      macroVariation: { scale: 0.24, strength: 0.14, roughnessJitter: 0.08 },
    },
  );
  materials.push(travertineDark);

  // 4) Burnished & patinated cast Roman bronze (sunken basin, rim medallions, oculus liner, brazier bowls)
  const bronzeBasin = applySurfaceWeathering(
    new THREE.MeshPhysicalMaterial({
      name: 'PatinatedCastBronze',
      color: new THREE.Color('#b87f40'),
      normalMap: bronzeMetalSet.nor,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: bronzeMetalSet.arm,
      aoMap: bronzeMetalSet.arm,
      aoMapIntensity: 0.65,
      metalness: 0.9,
      roughness: 0.34,
      clearcoat: 0.22,
      clearcoatRoughness: 0.22,
    }),
    {
      triplanar: { scale: 0.85, sharpness: 3.5 },
      heightBand: {
        level: 0.54,
        height: 0.16,
        tint: '#2a463a',
        roughness: 0.16,
        falloff: 0.09,
        darken: 0.68,
        tintStrength: 0.32,
      },
      macroVariation: { scale: 0.9, strength: 0.14, roughnessJitter: 0.1 },
    },
  );
  materials.push(bronzeBasin);

  // 5) Deep weathered Mediterranean slate flagstone courtyard for high contrast against cream travertine
  const courtyardStone = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'CourtyardFlagstone',
      color: new THREE.Color('#7c756c'),
      map: stoneTilesSet.diff,
      normalMap: stoneTilesSet.nor,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: stoneTilesSet.arm,
      aoMap: stoneTilesSet.arm,
      aoMapIntensity: 0.9,
      roughness: 0.86,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.32, sharpness: 4.0 },
      macroVariation: { scale: 0.09, strength: 0.22, roughnessJitter: 0.12 },
    },
  );
  materials.push(courtyardStone);

  // 6) Deep olive-terracotta Mediterranean hillside earth
  const hillsideEarth = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'MediterraneanHillside',
      color: new THREE.Color('#4f4a37'),
      map: sandstoneSet.diff,
      normalMap: sandstoneSet.nor,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: sandstoneSet.arm,
      aoMap: sandstoneSet.arm,
      aoMapIntensity: 0.8,
      roughness: 0.94,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.18, sharpness: 3.0 },
      slopeBlend: {
        topColor: '#484d31',
        topRoughness: 0.92,
        threshold: 0.72,
        sharpness: 5.0,
      },
      macroVariation: { scale: 0.055, strength: 0.26, roughnessJitter: 0.08 },
    },
  );
  materials.push(hillsideEarth);

  // 7) Deep Tuscan cypress foliage with vertex-AO inner crown shading
  const cypressFoliage = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'TuscanCypressFoliage',
      color: new THREE.Color('#3c4f2d'),
      vertexColors: true,
      normalMap: sandstoneSet.nor,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughness: 0.88,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 1.4, sharpness: 2.5 },
      slopeBlend: {
        topColor: '#4e5d34',
        topRoughness: 0.85,
        threshold: 0.58,
        sharpness: 4.0,
      },
      macroVariation: { scale: 0.5, strength: 0.22, roughnessJitter: 0.06 },
    },
  );
  materials.push(cypressFoliage);

  const cypressBark = new THREE.MeshStandardMaterial({
    name: 'TuscanCypressBark',
    color: new THREE.Color('#47392c'),
    normalMap: sandstoneSet.nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.92,
    metalness: 0.0,
  });
  materials.push(cypressBark);

  return {
    travertineAshlar,
    travertineCarved,
    travertineDark,
    bronzeBasin,
    courtyardStone,
    hillsideEarth,
    cypressFoliage,
    cypressBark,
    dispose() {
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
    },
  };
}
