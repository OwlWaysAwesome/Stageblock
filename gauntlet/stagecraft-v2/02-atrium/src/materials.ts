import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft';

export interface AtriumMaterials {
  wallConcrete: THREE.MeshStandardMaterial;
  pierConcrete: THREE.MeshStandardMaterial;
  darkStone: THREE.MeshStandardMaterial;
  weatheredBronze: THREE.MeshStandardMaterial;
  darkBronzeTrim: THREE.MeshStandardMaterial;
  warmUplightLens: THREE.MeshStandardMaterial;
  ready: Promise<void>;
  dispose(): void;
}

interface PbrMapSet {
  diff: THREE.Texture;
  nor: THREE.Texture;
  arm: THREE.Texture;
}

function loadTextureAsync(
  loader: THREE.TextureLoader,
  url: string,
  colorSpace: THREE.ColorSpace,
  maxAnisotropy: number,
): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = colorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = Math.min(8, maxAnisotropy);
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      (err) => reject(err),
    );
  });
}

async function loadPbrSet(
  loader: THREE.TextureLoader,
  basePath: string,
  id: string,
  maxAnisotropy: number,
): Promise<PbrMapSet> {
  const [diff, nor, arm] = await Promise.all([
    loadTextureAsync(loader, `${basePath}/${id}/${id}_diff.webp`, THREE.SRGBColorSpace, maxAnisotropy),
    loadTextureAsync(loader, `${basePath}/${id}/${id}_nor_gl.webp`, THREE.NoColorSpace, maxAnisotropy),
    loadTextureAsync(loader, `${basePath}/${id}/${id}_arm.webp`, THREE.NoColorSpace, maxAnisotropy),
  ]);
  return { diff, nor, arm };
}

function bindPbrMaps(
  mat: THREE.MeshStandardMaterial,
  maps: PbrMapSet,
  normalScale: number,
  aoIntensity: number,
  useMetalnessMap: boolean,
): void {
  mat.map = maps.diff;
  mat.normalMap = maps.nor;
  mat.normalScale.set(normalScale, normalScale);
  mat.aoMap = maps.arm;
  mat.aoMapIntensity = aoIntensity;
  mat.roughnessMap = maps.arm;
  if (useMetalnessMap) {
    mat.metalnessMap = maps.arm;
  }
  // ARM aoMap samples uv0 when procedural geometries lack uv1
  maps.arm.channel = 0;
  mat.needsUpdate = true;
}

export function createAtriumMaterials(renderer: THREE.WebGLRenderer): AtriumMaterials {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const loader = new THREE.TextureLoader();
  const loadedTextures: THREE.Texture[] = [];

  // 1) Monolithic architectural concrete for outer atrium walls & recessed niches
  const wallConcrete = new THREE.MeshStandardMaterial({
    name: 'atrium_wall_concrete',
    color: new THREE.Color('#505860'),
    roughness: 0.90,
    metalness: 0.0,
  });

  // 2) Architectural poured concrete for massive angled piers, coffers & skylight baffles
  const pierConcrete = new THREE.MeshStandardMaterial({
    name: 'atrium_pier_concrete',
    color: new THREE.Color('#66707a'),
    roughness: 0.80,
    metalness: 0.0,
  });

  // 3) Dark honed slate / basalt stone for raised dais, stepping slabs, niche plinths & basin bed
  const darkStone = new THREE.MeshStandardMaterial({
    name: 'atrium_dark_stone',
    color: new THREE.Color('#424a52'),
    roughness: 0.50,
    metalness: 0.06,
  });

  // 4) Hero weathered patinated cast bronze for central monolith (gleaming dark cast-bronze + oxidized patina)
  const weatheredBronze = new THREE.MeshStandardMaterial({
    name: 'atrium_weathered_bronze',
    color: new THREE.Color('#946a3e'),
    roughness: 0.28,
    metalness: 0.90,
    envMapIntensity: 1.85,
  });

  // 5) Dark rubbed architectural bronze for dais reveal collar & uplight housings
  const darkBronzeTrim = new THREE.MeshStandardMaterial({
    name: 'atrium_dark_bronze_trim',
    color: new THREE.Color('#4f3b28'),
    roughness: 0.26,
    metalness: 0.88,
    envMapIntensity: 1.45,
  });

  // 6) AgX-calibrated warm architectural uplight optical diffuser lens
  const warmUplightLens = new THREE.MeshStandardMaterial({
    name: 'atrium_warm_uplight_lens',
    color: new THREE.Color('#2a1206'),
    emissive: new THREE.Color('#ff5a10'),
    emissiveIntensity: 2.1,
    roughness: 0.18,
    metalness: 0.0,
  });

  // Apply physically based world-space weathering right away (works seamlessly once textures bind)
  applySurfaceWeathering(wallConcrete, {
    triplanar: { scale: 0.19, sharpness: 4.5 },
    heightBand: {
      level: 0.0,
      height: 0.88,
      tint: '#0f1419',
      roughness: 0.15,
      falloff: 0.38,
      darken: 0.40,
      tintStrength: 0.40,
    },
    macroVariation: { scale: 0.09, strength: 0.19, roughnessJitter: 0.08 },
    specularAA: { strength: 1.0, wetRoughnessFloor: 0.15 },
    aoChannel: 0,
  });

  applySurfaceWeathering(pierConcrete, {
    triplanar: { scale: 0.36, sharpness: 4.8 },
    heightBand: {
      level: 0.0,
      height: 0.96,
      tint: '#0d1318',
      roughness: 0.14,
      falloff: 0.40,
      darken: 0.38,
      tintStrength: 0.42,
    },
    slopeBlend: {
      topColor: '#525b63',
      topRoughness: 0.90,
      threshold: 0.74,
      sharpness: 8.5,
    },
    macroVariation: { scale: 0.16, strength: 0.26, roughnessJitter: 0.10 },
    specularAA: { strength: 1.0, wetRoughnessFloor: 0.14 },
    aoChannel: 0,
  });

  applySurfaceWeathering(darkStone, {
    triplanar: { scale: 0.44, sharpness: 5.0 },
    heightBand: {
      level: 0.0,
      height: 0.34,
      tint: '#0b1014',
      roughness: 0.14,
      falloff: 0.18,
      darken: 0.44,
      tintStrength: 0.40,
    },
    macroVariation: { scale: 0.24, strength: 0.16, roughnessJitter: 0.06 },
    specularAA: { strength: 1.0, wetRoughnessFloor: 0.14 },
    aoChannel: 0,
  });

  applySurfaceWeathering(weatheredBronze, {
    triplanar: { scale: 0.56, sharpness: 4.0 },
    slopeBlend: {
      topColor: '#3f5f52',
      topRoughness: 0.62,
      threshold: 0.52,
      sharpness: 5.5,
    },
    heightBand: {
      level: 0.68,
      height: 0.65,
      tint: '#241a11',
      roughness: 0.26,
      falloff: 0.30,
      darken: 0.60,
      tintStrength: 0.36,
    },
    macroVariation: { scale: 0.40, strength: 0.24, roughnessJitter: 0.14 },
    specularAA: { strength: 1.0, wetRoughnessFloor: 0.16 },
    aoChannel: 0,
  });

  applySurfaceWeathering(darkBronzeTrim, {
    triplanar: { scale: 0.80, sharpness: 4.0 },
    macroVariation: { scale: 0.50, strength: 0.14, roughnessJitter: 0.06 },
    specularAA: { strength: 1.0, wetRoughnessFloor: 0.18 },
    aoChannel: 0,
  });

  const ready = Promise.all([
    loadPbrSet(loader, '/assets', 'cracked_concrete_wall', maxAniso),
    loadPbrSet(loader, '/assets', 'concrete_floor_worn_001', maxAniso),
    loadPbrSet(loader, '/assets', 'stone_tiles_02', maxAniso),
    loadPbrSet(loader, '/assets', 'rusty_metal_02', maxAniso),
  ])
    .then(([wallMaps, pierMaps, stoneMaps, bronzeMaps]) => {
      loadedTextures.push(
        wallMaps.diff,
        wallMaps.nor,
        wallMaps.arm,
        pierMaps.diff,
        pierMaps.nor,
        pierMaps.arm,
        stoneMaps.diff,
        stoneMaps.nor,
        stoneMaps.arm,
        bronzeMaps.diff,
        bronzeMaps.nor,
        bronzeMaps.arm,
      );

      bindPbrMaps(wallConcrete, wallMaps, 0.92, 0.88, false);
      bindPbrMaps(pierConcrete, pierMaps, 1.35, 0.92, false);
      bindPbrMaps(darkStone, stoneMaps, 0.86, 0.85, false);
      // Keep full metallic sheen on weathered bronze (rusty_metal_02_arm.b zeroes rust patches);
      // diffuse + normal + AO + roughness still drive rich pitted cast-bronze patina!
      bindPbrMaps(weatheredBronze, bronzeMaps, 1.18, 0.92, false);
      bindPbrMaps(darkBronzeTrim, bronzeMaps, 0.72, 0.85, false);
    })
    .catch((err) => {
      console.warn('[atrium/materials] Failed to load one or more PBR texture sets:', err);
    });

  function dispose(): void {
    for (const tex of loadedTextures) {
      tex.dispose();
    }
    loadedTextures.length = 0;
    wallConcrete.dispose();
    pierConcrete.dispose();
    darkStone.dispose();
    weatheredBronze.dispose();
    darkBronzeTrim.dispose();
    warmUplightLens.dispose();
  }

  return {
    wallConcrete,
    pierConcrete,
    darkStone,
    weatheredBronze,
    darkBronzeTrim,
    warmUplightLens,
    ready,
    dispose,
  };
}
