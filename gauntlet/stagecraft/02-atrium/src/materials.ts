import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft';

export interface AtriumMaterials {
  wallConcrete: THREE.MeshStandardMaterial;
  nicheConcrete: THREE.MeshStandardMaterial;
  pierConcrete: THREE.MeshStandardMaterial;
  roofConcrete: THREE.MeshStandardMaterial;
  basinFloor: THREE.MeshStandardMaterial;
  daisStone: THREE.MeshStandardMaterial;
  darkStoneTrim: THREE.MeshStandardMaterial;
  weatheredBronze: THREE.MeshStandardMaterial;
  burnishedBronze: THREE.MeshStandardMaterial;
  fixtureMetal: THREE.MeshStandardMaterial;
  warmLensEmissive: THREE.MeshStandardMaterial;
  ready: Promise<void>;
  dispose(): void;
}

interface PbrTextureSet {
  diff: THREE.Texture;
  nor: THREE.Texture;
  arm: THREE.Texture;
}

function loadPbrSet(
  loader: THREE.TextureLoader,
  basePath: string,
  id: string,
  anisotropy: number,
  pending: Promise<unknown>[],
  allTextures: THREE.Texture[],
): PbrTextureSet {
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = anisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    allTextures.push(tex);
    return tex;
  };

  const loadOne = (url: string, isColor: boolean): THREE.Texture => {
    let resolveDone!: () => void;
    pending.push(
      new Promise<void>((res) => {
        resolveDone = res;
      }),
    );
    const tex = loader.load(
      url,
      () => resolveDone(),
      undefined,
      () => resolveDone(),
    );
    return configure(tex, isColor);
  };

  return {
    diff: loadOne(`${basePath}/${id}_diff.webp`, true),
    nor: loadOne(`${basePath}/${id}_nor_gl.webp`, false),
    arm: loadOne(`${basePath}/${id}_arm.webp`, false),
  };
}

export function createAtriumMaterials(renderer: THREE.WebGLRenderer): AtriumMaterials {
  const loader = new THREE.TextureLoader();
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const pending: Promise<unknown>[] = [];
  const textures: THREE.Texture[] = [];

  const concretePierTex = loadPbrSet(
    loader,
    '/assets/concrete',
    'concrete',
    anisotropy,
    pending,
    textures,
  );
  const concreteFloorTex = loadPbrSet(
    loader,
    '/assets/concrete_floor',
    'concrete_floor',
    anisotropy,
    pending,
    textures,
  );
  const graniteTex = loadPbrSet(
    loader,
    '/assets/granite_tile',
    'granite_tile',
    anisotropy,
    pending,
    textures,
  );
  const bronzeTex = loadPbrSet(
    loader,
    '/assets/rusty_metal_02',
    'rusty_metal_02',
    anisotropy,
    pending,
    textures,
  );

  // Monumental perimeter cast-in-place brutalist concrete (clean architectural tone, damp base)
  const wallConcrete = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_wall_concrete',
      color: new THREE.Color('#646b73'),
      map: concretePierTex.diff,
      normalMap: concretePierTex.nor,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: concretePierTex.arm,
      aoMap: concretePierTex.arm,
      aoMapIntensity: 0.78,
      roughness: 0.9,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.24, sharpness: 4.5 },
      heightBand: {
        level: 0.0,
        height: 0.85,
        falloff: 0.36,
        tint: '#12181d',
        roughness: 0.14,
        darken: 0.45,
        tintStrength: 0.42,
      },
      macroVariation: { scale: 0.12, strength: 0.22, roughnessJitter: 0.08 },
    },
  );

  // Recessed niche backing raw concrete — subtle warm-neutral cast aggregate catching amber uplights
  const nicheConcrete = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_niche_concrete',
      color: new THREE.Color('#70757a'),
      map: concreteFloorTex.diff,
      normalMap: concreteFloorTex.nor,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: concreteFloorTex.arm,
      aoMap: concreteFloorTex.arm,
      aoMapIntensity: 0.72,
      roughness: 0.86,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.28, sharpness: 4.5 },
      heightBand: {
        level: 0.0,
        height: 0.65,
        falloff: 0.28,
        tint: '#14191e',
        roughness: 0.16,
        darken: 0.48,
        tintStrength: 0.35,
      },
      macroVariation: { scale: 0.14, strength: 0.18, roughnessJitter: 0.07 },
    },
  );

  // Massive angled brutalist concrete piers — crisp architectural formwork tone with glossy wet feet
  const pierConcrete = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_pier_concrete',
      color: new THREE.Color('#777f88'),
      map: concretePierTex.diff,
      normalMap: concretePierTex.nor,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: concretePierTex.arm,
      aoMap: concretePierTex.arm,
      aoMapIntensity: 0.8,
      roughness: 0.84,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.3, sharpness: 4.5 },
      heightBand: {
        level: 0.0,
        height: 0.92,
        falloff: 0.4,
        tint: '#10161c',
        roughness: 0.12,
        darken: 0.42,
        tintStrength: 0.42,
      },
      slopeBlend: {
        topColor: '#5c656e',
        topRoughness: 0.9,
        threshold: 0.78,
        sharpness: 7.0,
      },
      macroVariation: { scale: 0.16, strength: 0.2, roughnessJitter: 0.08 },
    },
  );

  // Overhead coffered ceiling and skylight baffles (cool dark concrete framing bright skylight)
  const roofConcrete = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_roof_concrete',
      color: new THREE.Color('#5a626b'),
      map: concretePierTex.diff,
      normalMap: concretePierTex.nor,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: concretePierTex.arm,
      aoMap: concretePierTex.arm,
      aoMapIntensity: 0.75,
      roughness: 0.92,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.24, sharpness: 4.0 },
      macroVariation: { scale: 0.12, strength: 0.18, roughnessJitter: 0.06 },
    },
  );

  // Submerged dark concrete flooded floor basin
  const basinFloor = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_basin_floor',
      color: new THREE.Color('#1d2329'),
      map: concreteFloorTex.diff,
      normalMap: concreteFloorTex.nor,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: concreteFloorTex.arm,
      aoMap: concreteFloorTex.arm,
      aoMapIntensity: 0.85,
      roughness: 0.24,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.35, sharpness: 4.0 },
      macroVariation: { scale: 0.18, strength: 0.2, roughnessJitter: 0.08 },
    },
  );

  // Raised honed dark architectural granite stone dais with glossy waterline capillary band
  const daisStone = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_dais_stone',
      color: new THREE.Color('#4f565d'),
      map: graniteTex.diff,
      normalMap: graniteTex.nor,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: graniteTex.arm,
      aoMap: graniteTex.arm,
      aoMapIntensity: 0.72,
      roughness: 0.44,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.48, sharpness: 5.0 },
      heightBand: {
        level: 0.0,
        height: 0.34,
        falloff: 0.15,
        tint: '#10151a',
        roughness: 0.1,
        darken: 0.42,
        tintStrength: 0.38,
      },
      macroVariation: { scale: 0.28, strength: 0.15, roughnessJitter: 0.06 },
    },
  );

  // Dark basalt-granite architectural trim, shadow reveals, and niche pedestals
  const darkStoneTrim = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_dark_stone_trim',
      color: new THREE.Color('#343a40'),
      map: graniteTex.diff,
      normalMap: graniteTex.nor,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: graniteTex.arm,
      aoMap: graniteTex.arm,
      aoMapIntensity: 0.78,
      roughness: 0.38,
      metalness: 0.0,
    }),
    {
      triplanar: { scale: 0.5, sharpness: 5.0 },
      heightBand: {
        level: 0.0,
        height: 0.28,
        falloff: 0.12,
        tint: '#0d1217',
        roughness: 0.1,
        darken: 0.46,
        tintStrength: 0.35,
      },
      macroVariation: { scale: 0.32, strength: 0.14, roughnessJitter: 0.05 },
    },
  );

  // Hero weathered cast-bronze monolith:
  // Uses neutral mottled CC0 stone/concrete_floor diffuse tinted to deep oxidized antique bronze
  // paired with CC0 rusty_metal_02 normal + ARM maps for authentic cast-metal pitting & patina roughness
  // (avoids bright orange iron-rust color splotches while staying 100% CC0 PBR).
  const weatheredBronze = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_weathered_bronze',
      color: new THREE.Color('#866b4b'),
      map: concreteFloorTex.diff,
      normalMap: bronzeTex.nor,
      normalScale: new THREE.Vector2(0.82, 0.82),
      roughnessMap: bronzeTex.arm,
      aoMap: bronzeTex.arm,
      aoMapIntensity: 0.72,
      roughness: 0.44,
      metalness: 0.88,
    }),
    {
      triplanar: { scale: 0.65, sharpness: 4.5 },
      heightBand: {
        level: 0.62,
        height: 0.68,
        falloff: 0.34,
        tint: '#241d16',
        roughness: 0.3,
        darken: 0.56,
        tintStrength: 0.36,
      },
      slopeBlend: {
        topColor: '#3f6659',
        topRoughness: 0.62,
        threshold: 0.64,
        sharpness: 5.5,
      },
      macroVariation: { scale: 0.48, strength: 0.22, roughnessJitter: 0.12 },
    },
  );

  // Burnished inner-cleft and foundry-rib bronze catching warm amber uplight & cool skylight rim glint
  const burnishedBronze = applySurfaceWeathering(
    new THREE.MeshStandardMaterial({
      name: 'atrium_burnished_bronze',
      color: new THREE.Color('#b68f5c'),
      map: concreteFloorTex.diff,
      normalMap: bronzeTex.nor,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughnessMap: bronzeTex.arm,
      aoMap: bronzeTex.arm,
      aoMapIntensity: 0.45,
      roughness: 0.26,
      metalness: 0.94,
    }),
    {
      triplanar: { scale: 0.85, sharpness: 4.0 },
      macroVariation: { scale: 0.55, strength: 0.14, roughnessJitter: 0.06 },
    },
  );

  // Blackened architectural bronze luminaire housing
  const fixtureMetal = new THREE.MeshStandardMaterial({
    name: 'atrium_fixture_metal',
    color: new THREE.Color('#221f1d'),
    roughness: 0.38,
    metalness: 0.85,
  });

  // Warm 2700K frosted uplight diffuser lens (delicate bloom glow without white clipping)
  const warmLensEmissive = new THREE.MeshStandardMaterial({
    name: 'atrium_warm_lens',
    color: new THREE.Color('#ffd6a0'),
    emissive: new THREE.Color('#ff9d42'),
    emissiveIntensity: 2.3,
    roughness: 0.22,
    metalness: 0.0,
  });

  const allMaterials: THREE.Material[] = [
    wallConcrete,
    nicheConcrete,
    pierConcrete,
    roofConcrete,
    basinFloor,
    daisStone,
    darkStoneTrim,
    weatheredBronze,
    burnishedBronze,
    fixtureMetal,
    warmLensEmissive,
  ];

  const ready = Promise.all(pending).then(() => undefined);

  return {
    wallConcrete,
    nicheConcrete,
    pierConcrete,
    roofConcrete,
    basinFloor,
    daisStone,
    darkStoneTrim,
    weatheredBronze,
    burnishedBronze,
    fixtureMetal,
    warmLensEmissive,
    ready,
    dispose() {
      for (const m of allMaterials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
