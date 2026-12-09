import * as THREE from 'three';
import { applySurfaceWeathering, type SurfaceWeatheringOptions } from '../stagecraft';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  armMap: THREE.Texture;
}

export interface GalleryMaterials {
  oakFloor: THREE.MeshStandardMaterial;
  oakBench: THREE.MeshStandardMaterial;
  plasterWall: THREE.MeshStandardMaterial;
  concretePlinth: THREE.MeshStandardMaterial;
  basaltStone: THREE.MeshStandardMaterial;
  brushedBrass: THREE.MeshPhysicalMaterial;
  machinedSteel: THREE.MeshStandardMaterial;
  darkBronzeReveal: THREE.MeshStandardMaterial;
  matteBlackMetal: THREE.MeshStandardMaterial;
  museumPlaque: THREE.MeshStandardMaterial;
  vitrineGlass: THREE.MeshPhysicalMaterial;
  skylightDiffuser: THREE.MeshStandardMaterial;
  dispose(): void;
}

function loadTexture(
  loader: THREE.TextureLoader,
  url: string,
  colorSpace: THREE.ColorSpace,
  repeat: [number, number],
  maxAnisotropy: number,
  tracked: THREE.Texture[],
): THREE.Texture {
  const tex = loader.load(url);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tracked.push(tex);
  return tex;
}

function loadPbrSet(
  loader: THREE.TextureLoader,
  basePath: string,
  id: string,
  repeat: [number, number],
  maxAnisotropy: number,
  tracked: THREE.Texture[],
): PbrTextureSet {
  const map = loadTexture(
    loader,
    `${basePath}/${id}_diff.webp`,
    THREE.SRGBColorSpace,
    repeat,
    maxAnisotropy,
    tracked,
  );
  const normalMap = loadTexture(
    loader,
    `${basePath}/${id}_nor_gl.webp`,
    THREE.NoColorSpace,
    repeat,
    maxAnisotropy,
    tracked,
  );
  const armMap = loadTexture(
    loader,
    `${basePath}/${id}_arm.webp`,
    THREE.NoColorSpace,
    repeat,
    maxAnisotropy,
    tracked,
  );
  return { map, normalMap, armMap };
}

/**
 * Gently grades a material's sampled albedo toward a target tint while preserving
 * its natural photographic micro-variation (no synthetic noise).
 */
function applyAlbedoGrade<T extends THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>(
  material: T,
  liftTargetHex: string,
  liftAmount: number,
  gain: number,
  weathering?: SurfaceWeatheringOptions,
): T {
  const targetColor = new THREE.Color(liftTargetHex);
  const keyTag = `sc_grade_${liftTargetHex}_${liftAmount.toFixed(2)}_${gain.toFixed(2)}`;

  material.customProgramCacheKey = () => keyTag;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGradeTarget = { value: targetColor };
    shader.uniforms.uGradeLift = { value: liftAmount };
    shader.uniforms.uGradeGain = { value: gain };

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform vec3 uGradeTarget;
uniform float uGradeLift;
uniform float uGradeGain;`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb * uGradeGain, uGradeTarget, uGradeLift);`,
      );
  };

  if (weathering) {
    applySurfaceWeathering(material, weathering);
  }
  return material;
}

export function createGalleryMaterials(renderer: THREE.WebGLRenderer): GalleryMaterials {
  const loader = new THREE.TextureLoader();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const trackedTextures: THREE.Texture[] = [];
  const trackedMaterials: THREE.Material[] = [];

  const trackMat = <T extends THREE.Material>(m: T): T => {
    trackedMaterials.push(m);
    return m;
  };

  // 1. Warm wide-plank pale oak flooring (CC0 oak_wood_planks, clear grain & natural plank seams)
  const oakFloorSet = loadPbrSet(
    loader,
    '/assets/oak_wood_planks',
    'oak_wood_planks',
    [5.0, 4.4],
    maxAniso,
    trackedTextures,
  );
  const oakFloor = trackMat(
    applyAlbedoGrade(
      new THREE.MeshStandardMaterial({
        name: 'mat_pale_oak_floor',
        map: oakFloorSet.map,
        normalMap: oakFloorSet.normalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: oakFloorSet.armMap,
        aoMap: oakFloorSet.armMap,
        aoMapIntensity: 0.55,
        roughness: 0.56,
        metalness: 0.0,
        envMapIntensity: 0.72,
      }),
      '#e2cda9',
      0.2,
      1.32,
      {
        macroVariation: { scale: 0.14, strength: 0.06, roughnessJitter: 0.04 },
        specularAA: { strength: 1.0 },
        aoChannel: 0,
      },
    ),
  );

  // 2. Low cantilevered pale oak bench (warmer satin-oiled European oak distinct from paler oak floor)
  const oakBenchSet = loadPbrSet(
    loader,
    '/assets/oak_wood_planks',
    'oak_wood_planks',
    [1, 1],
    maxAniso,
    trackedTextures,
  );
  const oakBench = trackMat(
    applyAlbedoGrade(
      new THREE.MeshStandardMaterial({
        name: 'mat_pale_oak_bench',
        map: oakBenchSet.map,
        normalMap: oakBenchSet.normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughnessMap: oakBenchSet.armMap,
        aoMap: oakBenchSet.armMap,
        aoMapIntensity: 0.54,
        roughness: 0.46,
        metalness: 0.0,
        envMapIntensity: 0.92,
      }),
      '#cfa974',
      0.08,
      1.04,
      {
        triplanar: { scale: 0.72, sharpness: 6.0 },
        macroVariation: { scale: 0.42, strength: 0.055 },
        specularAA: { strength: 1.0 },
        aoChannel: 0,
      },
    ),
  );

  // 3. Matte off-white gallery plaster walls (CC0 painted_plaster_wall, warm museum off-white)
  const plasterSet = loadPbrSet(
    loader,
    '/assets/painted_plaster_wall',
    'painted_plaster_wall',
    [1, 1],
    maxAniso,
    trackedTextures,
  );
  const plasterWall = trackMat(
    applyAlbedoGrade(
      new THREE.MeshStandardMaterial({
        name: 'mat_gallery_plaster',
        map: plasterSet.map,
        normalMap: plasterSet.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughnessMap: plasterSet.armMap,
        aoMap: plasterSet.armMap,
        aoMapIntensity: 0.42,
        roughness: 0.93,
        metalness: 0.0,
        envMapIntensity: 0.42,
      }),
      '#ede8de',
      0.56,
      1.16,
      {
        triplanar: { scale: 0.28, sharpness: 4.0 },
        macroVariation: { scale: 0.16, strength: 0.045, roughnessJitter: 0.02 },
        specularAA: { strength: 0.9 },
        aoChannel: 0,
      },
    ),
  );

  // 4. Matte architectural concrete exhibition plinths (CC0 white_plaster_02 microcement/cast concrete)
  const concreteSet = loadPbrSet(
    loader,
    '/assets/white_plaster_02',
    'white_plaster_02',
    [1, 1],
    maxAniso,
    trackedTextures,
  );
  const concretePlinth = trackMat(
    applyAlbedoGrade(
      new THREE.MeshStandardMaterial({
        name: 'mat_concrete_plinth',
        map: concreteSet.map,
        normalMap: concreteSet.normalMap,
        normalScale: new THREE.Vector2(0.38, 0.38),
        roughnessMap: concreteSet.armMap,
        aoMap: concreteSet.armMap,
        aoMapIntensity: 0.62,
        roughness: 0.89,
        metalness: 0.0,
        envMapIntensity: 0.48,
      }),
      '#b7b3aa',
      0.24,
      1.04,
      {
        triplanar: { scale: 0.78, sharpness: 4.5 },
        macroVariation: { scale: 0.45, strength: 0.08, roughnessJitter: 0.04 },
        specularAA: { strength: 1.0 },
        aoChannel: 0,
      },
    ),
  );

  // 5. Carved dark basalt stone sculpture (CC0 dark_rock — honed obsidian-basalt sheen)
  const basaltSet = loadPbrSet(
    loader,
    '/assets/dark_rock',
    'dark_rock',
    [1, 1],
    maxAniso,
    trackedTextures,
  );
  const basaltStone = trackMat(
    applySurfaceWeathering(
      new THREE.MeshStandardMaterial({
        name: 'mat_carved_basalt',
        color: new THREE.Color('#6a6a70'),
        map: basaltSet.map,
        normalMap: basaltSet.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: basaltSet.armMap,
        aoMap: basaltSet.armMap,
        aoMapIntensity: 0.65,
        roughness: 0.48,
        metalness: 0.06,
        envMapIntensity: 1.35,
      }),
      {
        triplanar: { scale: 1.25, sharpness: 3.8 },
        slopeBlend: {
          topColor: '#36363c',
          topRoughness: 0.34,
          threshold: 0.7,
          sharpness: 6.0,
        },
        macroVariation: { scale: 1.1, strength: 0.12, roughnessJitter: 0.06 },
        specularAA: { strength: 1.1 },
        aoChannel: 0,
      },
    ),
  );

  // 6. Rich lustrous brushed-brass mechanical sculpture (clean anisotropic machined gold-brass)
  const brushedBrass = trackMat(
    new THREE.MeshPhysicalMaterial({
      name: 'mat_brushed_brass',
      color: new THREE.Color('#d89e36'),
      metalness: 0.96,
      roughness: 0.24,
      anisotropy: 0.85,
      anisotropyRotation: Math.PI * 0.25,
      clearcoat: 0.14,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.75,
    }),
  );

  // 7. Oil-rubbed machined gunmetal steel (high contrast against brushed brass)
  const machinedSteel = trackMat(
    new THREE.MeshStandardMaterial({
      name: 'mat_machined_steel',
      color: new THREE.Color('#23262b'),
      metalness: 0.88,
      roughness: 0.3,
      envMapIntensity: 1.2,
    }),
  );

  // 8. Architectural dark bronze reveal (shadow-gap baseboard, doorway jamb, sculpture mount)
  const darkBronzeReveal = trackMat(
    new THREE.MeshStandardMaterial({
      name: 'mat_dark_bronze_reveal',
      color: new THREE.Color('#1f1d1b'),
      metalness: 0.45,
      roughness: 0.58,
      envMapIntensity: 0.75,
    }),
  );

  // 9. Matte anodized black aluminum (vitrine channel, bench torsion spine, track rails)
  const matteBlackMetal = trackMat(
    new THREE.MeshStandardMaterial({
      name: 'mat_matte_black_metal',
      color: new THREE.Color('#17181a'),
      metalness: 0.52,
      roughness: 0.52,
      envMapIntensity: 0.85,
    }),
  );

  // 10. Satin warm-grey anodized museum title plaques (understated, never bright white sticker)
  const museumPlaque = trackMat(
    new THREE.MeshStandardMaterial({
      name: 'mat_museum_plaque',
      color: new THREE.Color('#a4a097'),
      metalness: 0.3,
      roughness: 0.55,
      envMapIntensity: 0.75,
    }),
  );

  // 11. Razor-clear low-iron Starphire museum vitrine glass (zero milky haze, crisp speculars)
  const vitrineGlass = trackMat(
    new THREE.MeshPhysicalMaterial({
      name: 'mat_museum_vitrine_glass',
      color: new THREE.Color('#e6f3f1'),
      metalness: 0.0,
      roughness: 0.03,
      ior: 1.52,
      reflectivity: 0.96,
      transparent: true,
      opacity: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.65,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // 12. Soft diffused overhead architectural skylight glass
  const skylightDiffuser = trackMat(
    new THREE.MeshStandardMaterial({
      name: 'mat_skylight_diffuser',
      color: new THREE.Color('#f7f4ec'),
      emissive: new THREE.Color('#fff9ef'),
      emissiveIntensity: 1.12,
      roughness: 0.9,
      metalness: 0.0,
    }),
  );

  function dispose(): void {
    for (const mat of trackedMaterials) {
      mat.dispose();
    }
    for (const tex of trackedTextures) {
      tex.dispose();
    }
  }

  return {
    oakFloor,
    oakBench,
    plasterWall,
    concretePlinth,
    basaltStone,
    brushedBrass,
    machinedSteel,
    darkBronzeReveal,
    matteBlackMetal,
    museumPlaque,
    vitrineGlass,
    skylightDiffuser,
    dispose,
  };
}
