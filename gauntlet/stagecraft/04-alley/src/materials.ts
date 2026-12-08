import * as THREE from 'three';
import { applySurfaceWeathering } from './stagecraft/weathering';

export interface AlleyMaterials {
  wetCobble: THREE.MeshStandardMaterial;
  wetStoneCurb: THREE.MeshStandardMaterial;
  darkTimber: THREE.MeshStandardMaterial;
  charredTimber: THREE.MeshStandardMaterial;
  roofTile: THREE.MeshStandardMaterial;
  plasterDark: THREE.MeshStandardMaterial;
  plasterSlate: THREE.MeshStandardMaterial;
  patinatedIron: THREE.MeshStandardMaterial;
  shojiWarm: THREE.MeshStandardMaterial;
  shojiAmber: THREE.MeshStandardMaterial;
  shojiDim: THREE.MeshStandardMaterial;
  norenIndigo: THREE.MeshStandardMaterial;
  norenBurgundy: THREE.MeshStandardMaterial;
  norenCharcoal: THREE.MeshStandardMaterial;
  neonCyan: THREE.MeshStandardMaterial;
  neonMagenta: THREE.MeshStandardMaterial;
  neonWarmWhite: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function loadPbrSet(
  loader: THREE.TextureLoader,
  basePath: string,
  id: string,
  repeat: [number, number] = [1, 1],
): { map: THREE.Texture; normalMap: THREE.Texture; armMap: THREE.Texture } {
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = 8;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };

  const map = configure(loader.load(`${basePath}/${id}_diff.webp`), true);
  const normalMap = configure(loader.load(`${basePath}/${id}_nor_gl.webp`), false);
  const armMap = configure(loader.load(`${basePath}/${id}_arm.webp`), false);
  return { map, normalMap, armMap };
}

/**
 * Adds organic backlit rice-paper & interior depth variation to shoji windows so they
 * read as softly lit wooden interiors (warmer center glow, darker upper shadows & paper grain)
 * rather than flat uniform emissive rectangles.
 */
function applyShojiInteriorShader(mat: THREE.MeshStandardMaterial, seed: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShojiSeed = { value: seed };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShojiWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vShojiWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uShojiSeed;
        varying vec3 vShojiWorldPos;
        float shojiHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float shojiNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(shojiHash(i), shojiHash(i + vec2(1.0, 0.0)), f.x),
            mix(shojiHash(i + vec2(0.0, 1.0)), shojiHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Warm interior lamp falloff + subtle rice-paper fiber variation + silhouetted interior shadow depth
        float paneZ = fract(vShojiWorldPos.z * 0.38 + uShojiSeed);
        float lampPool = exp(-pow((paneZ - 0.52) * 2.2, 2.0));
        float vertGrad = smoothstep(0.0, 1.0, fract(vShojiWorldPos.y * 0.32));
        float interiorWarmth = mix(0.42, 1.18, lampPool * (0.45 + 0.55 * (1.0 - abs(vertGrad - 0.45) * 1.4)));
        float paperFiber = 0.86 + 0.14 * shojiNoise(vShojiWorldPos.zy * 14.0);
        float softSilhouette = 0.72 + 0.28 * shojiNoise(vShojiWorldPos.zy * 1.3 + vec2(uShojiSeed * 3.1, 0.7));
        totalEmissiveRadiance *= interiorWarmth * paperFiber * softSilhouette;`,
      );
  };
  mat.customProgramCacheKey = () => `shoji-interior-${seed}`;
}

/**
 * Adds woven linen grain, darker damp bottom hem, and subtle Japanese shop crest band
 * to doorway noren curtains so they look like real hand-dyed cloth instead of flat planes.
 */
function applyNorenClothShader(mat: THREE.MeshStandardMaterial, accentHex: string): void {
  const accent = new THREE.Color(accentHex);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNorenAccent = { value: accent };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vNorenUv;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vNorenUv = uv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uNorenAccent;
        varying vec2 vNorenUv;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Fine linen cross-weave
        float weave = 0.94 + 0.06 * sin(vNorenUv.x * 110.0) * sin(vNorenUv.y * 140.0);
        // Subtle traditional circular kamon ring emblem in upper-center of each split curtain panel
        vec2 p = (vNorenUv - vec2(0.5, 0.54)) * vec2(1.0, 1.85);
        float d = length(p);
        float ring = smoothstep(0.24, 0.22, d) * smoothstep(0.15, 0.17, d);
        float hemBand = smoothstep(0.14, 0.12, vNorenUv.y) * smoothstep(0.06, 0.08, vNorenUv.y);
        // Damp darkening along bottom edge + subtle fold shading near top rod
        float dampBottom = mix(0.62, 1.0, smoothstep(0.0, 0.28, vNorenUv.y));
        float topFold = mix(0.76, 1.0, smoothstep(1.0, 0.86, vNorenUv.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, uNorenAccent, clamp(ring + hemBand * 0.6, 0.0, 1.0) * 0.55);
        diffuseColor.rgb *= weave * dampBottom * topFold;`,
      );
  };
  mat.customProgramCacheKey = () => `noren-cloth-${accentHex}`;
}

export function createAlleyMaterials(): AlleyMaterials {
  const loader = new THREE.TextureLoader();
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const trackSet = (set: { map: THREE.Texture; normalMap: THREE.Texture; armMap: THREE.Texture }) => {
    textures.push(set.map, set.normalMap, set.armMap);
    return set;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const cobbleSet = trackSet(loadPbrSet(loader, '/assets/cobblestone_floor_04', 'cobblestone_floor_04', [1, 1]));
  const stoneSet = trackSet(loadPbrSet(loader, '/assets/stone_brick_wall_001', 'stone_brick_wall_001', [1, 1]));
  const woodSet = trackSet(loadPbrSet(loader, '/assets/weathered_brown_planks', 'weathered_brown_planks', [1.5, 1.5]));
  const roofSet = trackSet(loadPbrSet(loader, '/assets/roof_tiles', 'roof_tiles', [2.4, 1.4]));
  const plasterSet = trackSet(loadPbrSet(loader, '/assets/red_plaster_weathered', 'red_plaster_weathered', [1, 1]));

  // Rain-slicked dark midnight cobblestones: high wet specularity catching warm lantern & cyan-magenta neon glints
  const wetCobble = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#545e6c'),
      map: cobbleSet.map,
      normalMap: cobbleSet.normalMap,
      normalScale: new THREE.Vector2(1.28, 1.28),
      roughnessMap: cobbleSet.armMap,
      metalnessMap: cobbleSet.armMap,
      roughness: 0.17,
      metalness: 0.11,
      envMapIntensity: 1.5,
    }),
  );
  applySurfaceWeathering(wetCobble, {
    triplanar: { scale: 0.56, sharpness: 4.5 },
    heightBand: {
      level: -0.05,
      height: 1.0,
      tint: '#0c1422',
      roughness: 0.08,
      darken: 0.54,
      tintStrength: 0.38,
    },
    macroVariation: { scale: 0.34, strength: 0.26, roughnessJitter: 0.14 },
  });

  // Dark wet dressed stone curbs, step nosings, and storefront plinths
  const wetStoneCurb = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#3f4754'),
      map: stoneSet.map,
      normalMap: stoneSet.normalMap,
      normalScale: new THREE.Vector2(1.08, 1.08),
      roughnessMap: stoneSet.armMap,
      roughness: 0.26,
      metalness: 0.06,
      envMapIntensity: 1.25,
    }),
  );
  applySurfaceWeathering(wetStoneCurb, {
    triplanar: { scale: 0.52, sharpness: 4.0 },
    heightBand: {
      level: 0.0,
      height: 0.65,
      tint: '#0f1722',
      roughness: 0.11,
      darken: 0.54,
      tintStrength: 0.38,
    },
    slopeBlend: {
      topColor: '#1b2822',
      topRoughness: 0.2,
      threshold: 0.72,
      sharpness: 6.0,
    },
    macroVariation: { scale: 0.26, strength: 0.2 },
  });

  // Dark weathered wet cedar timber for storefronts
  const darkTimber = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#281e18'),
      map: woodSet.map,
      normalMap: woodSet.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: woodSet.armMap,
      roughness: 0.42,
      metalness: 0.05,
      envMapIntensity: 1.0,
    }),
  );
  applySurfaceWeathering(darkTimber, {
    triplanar: { scale: 0.45, sharpness: 4.0 },
    heightBand: {
      level: 0.0,
      height: 1.5,
      tint: '#0f0e13',
      roughness: 0.18,
      darken: 0.56,
      tintStrength: 0.34,
    },
    macroVariation: { scale: 0.22, strength: 0.18 },
  });

  // Deep charred cedar (yakisugi) for posts, beams, lattice mullions, soffits, and eave fascia
  const charredTimber = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#191412'),
      map: woodSet.map,
      normalMap: woodSet.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: woodSet.armMap,
      roughness: 0.36,
      metalness: 0.08,
      envMapIntensity: 1.15,
    }),
  );
  applySurfaceWeathering(charredTimber, {
    triplanar: { scale: 0.5, sharpness: 4.5 },
    macroVariation: { scale: 0.24, strength: 0.14 },
  });

  // Rain-slicked dark charcoal-indigo roof tiles (rich wet sheen)
  const roofTile = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1e2736'),
      map: roofSet.map,
      normalMap: roofSet.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: roofSet.armMap,
      roughness: 0.2,
      metalness: 0.14,
      envMapIntensity: 1.5,
    }),
  );
  applySurfaceWeathering(roofTile, {
    slopeBlend: {
      topColor: '#121c2a',
      topRoughness: 0.12,
      threshold: 0.58,
      sharpness: 6.0,
    },
    macroVariation: { scale: 0.35, strength: 0.16 },
  });

  // Aged dark earthen plaster for upper storefront bays
  const plasterDark = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#2c282a'),
      map: plasterSet.map,
      normalMap: plasterSet.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: plasterSet.armMap,
      roughness: 0.68,
      metalness: 0.03,
      envMapIntensity: 0.8,
    }),
  );
  applySurfaceWeathering(plasterDark, {
    triplanar: { scale: 0.42, sharpness: 3.5 },
    heightBand: {
      level: 0.0,
      height: 2.2,
      tint: '#12131b',
      roughness: 0.36,
      darken: 0.62,
      tintStrength: 0.38,
    },
    macroVariation: { scale: 0.2, strength: 0.2 },
  });

  // Dark slate-navy aged plaster variant for alternating bays & distant cross-street facades
  const plasterSlate = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1f2734'),
      map: plasterSet.map,
      normalMap: plasterSet.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: plasterSet.armMap,
      roughness: 0.64,
      metalness: 0.05,
      envMapIntensity: 0.9,
    }),
  );
  applySurfaceWeathering(plasterSlate, {
    triplanar: { scale: 0.38, sharpness: 3.5 },
    macroVariation: { scale: 0.18, strength: 0.18 },
  });

  // Wet patinated cast iron
  const patinatedIron = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#161a22'),
      roughness: 0.26,
      metalness: 0.86,
      envMapIntensity: 1.4,
    }),
  );

  // Moody backlit shoji screens with organic warm interior depth & subtle paper grain
  const shojiWarm = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#a06c3c'),
      emissive: new THREE.Color('#d86c1c'),
      emissiveIntensity: 0.7,
      roughness: 0.56,
      metalness: 0.0,
    }),
  );
  applyShojiInteriorShader(shojiWarm, 1.3);

  const shojiAmber = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#86542d'),
      emissive: new THREE.Color('#b44d12'),
      emissiveIntensity: 0.46,
      roughness: 0.6,
      metalness: 0.0,
    }),
  );
  applyShojiInteriorShader(shojiAmber, 3.7);

  const shojiDim = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#182130'),
      emissive: new THREE.Color('#1f3554'),
      emissiveIntensity: 0.25,
      roughness: 0.16,
      metalness: 0.22,
      envMapIntensity: 1.55,
    }),
  );

  // Hand-dyed woven doorway noren curtains with subtle kamon emblem & damp bottom hem
  const norenIndigo = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#182840'),
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
  );
  applyNorenClothShader(norenIndigo, '#b8b09c');

  const norenBurgundy = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#4d1a20'),
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
  );
  applyNorenClothShader(norenBurgundy, '#d2b48c');

  const norenCharcoal = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1e222b'),
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
  );
  applyNorenClothShader(norenCharcoal, '#a69d8a');

  // Distant subtle cyan & magenta neon tubes
  const neonCyan = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#84f8ff'),
      emissive: new THREE.Color('#14dcfa'),
      emissiveIntensity: 3.3,
      roughness: 0.16,
      metalness: 0.0,
    }),
  );

  const neonMagenta = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ff8ad8'),
      emissive: new THREE.Color('#f82c9c'),
      emissiveIntensity: 3.2,
      roughness: 0.16,
      metalness: 0.0,
    }),
  );

  const neonWarmWhite = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffe0b0'),
      emissive: new THREE.Color('#ffaa48'),
      emissiveIntensity: 1.85,
      roughness: 0.25,
      metalness: 0.0,
    }),
  );

  return {
    wetCobble,
    wetStoneCurb,
    darkTimber,
    charredTimber,
    roofTile,
    plasterDark,
    plasterSlate,
    patinatedIron,
    shojiWarm,
    shojiAmber,
    shojiDim,
    norenIndigo,
    norenBurgundy,
    norenCharcoal,
    neonCyan,
    neonMagenta,
    neonWarmWhite,
    dispose() {
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
