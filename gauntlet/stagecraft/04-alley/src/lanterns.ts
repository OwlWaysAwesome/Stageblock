import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setStagecraftMeta } from '@stagecraft/layout';
import type { AlleyMaterials } from './materials';
import type { LanternMountPoint } from './architecture';

export interface LanternSystemHandle {
  group: THREE.Group;
  heroGroup: THREE.Group;
  lights: THREE.PointLight[];
  update(elapsed: number): void;
  dispose(): void;
}

interface AnimatedLantern {
  pivot: THREE.Group;
  phase: number;
  freq: number;
  amp: number;
  light?: THREE.PointLight;
  baseIntensity: number;
}

/**
 * Generates a realistic ribbed paper lantern (chochin) LatheGeometry with distinct
 * bamboo rib indentations and vertex colors encoding hot candlelit core luminance
 * tapering into rich burnt-orange/vermilion rims + dark horizontal bamboo ribs.
 */
function createRibbedLanternGeometry(style: 'tall' | 'oval' | 'gourd'): THREE.BufferGeometry {
  const height = style === 'tall' ? 0.56 : style === 'oval' ? 0.44 : 0.48;
  const maxRadius = style === 'tall' ? 0.145 : style === 'oval' ? 0.185 : 0.175;
  const ribCount = style === 'tall' ? 10 : 8;
  const steps = 44;

  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = -height * (1 - t);
    let profile: number;
    if (style === 'tall') {
      profile = Math.pow(Math.sin(t * Math.PI), 0.42);
    } else if (style === 'oval') {
      profile = Math.pow(Math.sin(t * Math.PI), 0.65);
    } else {
      const baseCurve = Math.pow(Math.sin(t * Math.PI), 0.58);
      const belly = 1.0 + 0.14 * Math.sin((t - 0.35) * Math.PI * 1.4);
      profile = baseCurve * belly;
    }

    const ribWave = Math.abs(Math.sin(t * Math.PI * ribCount));
    const ribIndent = 1.0 - (1.0 - ribWave) * 0.065 * Math.sin(t * Math.PI);
    const r = Math.max(0.055, maxRadius * profile * ribIndent);
    points.push(new THREE.Vector2(r, y));
  }

  const geo = new THREE.LatheGeometry(points, 20);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const t = THREE.MathUtils.clamp((py + height) / height, 0, 1);
    // Hot candlelit core slightly below center, deep warm amber-vermilion near top/bottom caps
    const core = Math.exp(-Math.pow((t - 0.48) * 2.15, 2.0));
    // Crisp dark horizontal bamboo rib rings silhouetted against the backlit paper
    const ribSin = Math.abs(Math.sin(t * Math.PI * ribCount));
    const ribMask = 0.24 + 0.76 * THREE.MathUtils.smoothstep(ribSin, 0.04, 0.34);

    // Encode rich warm HDR-ready tint into vertex color (applied directly to emissive via shader!)
    const r = THREE.MathUtils.lerp(0.42, 1.0, core) * ribMask;
    const g = THREE.MathUtils.lerp(0.11, 0.68, Math.pow(core, 1.25)) * ribMask;
    const b = THREE.MathUtils.lerp(0.015, 0.22, Math.pow(core, 1.9)) * ribMask;

    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Multiplies `totalEmissiveRadiance` by `vColor.rgb` (and adds subtle Fresnel edge darkening)
 * so the glowing paper lantern actually displays its candlelit core gradient and dark bamboo
 * ribs instead of uniform flat emissive fill under AgX tone mapping.
 */
function createBacklitPaperMaterial(
  baseHex: string,
  emissiveHex: string,
  emissiveIntensity: number,
  cacheKey: string,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(baseHex),
    emissive: new THREE.Color(emissiveHex),
    emissiveIntensity,
    vertexColors: true,
    roughness: 0.65,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      #ifdef USE_COLOR
        // Modulate emissive radiance with bamboo rib & core-falloff vertex colors + subtle limb darkening
        float limb = clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0);
        float limbGlow = mix(0.52, 1.18, pow(limb, 0.65));
        totalEmissiveRadiance *= vColor.rgb * limbGlow;
      #endif`,
    );
  };
  mat.customProgramCacheKey = () => cacheKey;
  return mat;
}

/**
 * Merges cord + top lacquered cap + bottom lacquered cap + hanging tassel into a single
 * hardware geometry per lantern style so each lantern uses only 2 draw calls instead of 6!
 */
function createLanternHardwareGeometry(bodyH: number, cordLen: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const cord = new THREE.CylinderGeometry(0.006, 0.006, cordLen, 6);
  cord.translate(0, -cordLen * 0.5, 0);
  parts.push(cord);

  const topCap = new THREE.CylinderGeometry(0.072, 0.076, 0.04, 14);
  topCap.translate(0, -cordLen - 0.006, 0);
  parts.push(topCap);

  const botCap = new THREE.CylinderGeometry(0.074, 0.068, 0.04, 14);
  botCap.translate(0, -cordLen - bodyH + 0.006, 0);
  parts.push(botCap);

  const tassel = new THREE.ConeGeometry(0.016, 0.095, 8);
  tassel.translate(0, -cordLen - bodyH - 0.05, 0);
  parts.push(tassel);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

export function buildAlleyLanterns(
  mounts: LanternMountPoint[],
  mats: AlleyMaterials,
): LanternSystemHandle {
  const group = new THREE.Group();
  group.name = 'alley_paper_lanterns';

  const heroGroup = new THREE.Group();
  heroGroup.name = 'alley_hero_lanterns';
  setStagecraftMeta(heroGroup, { role: 'prop', allowFloat: true, allowOverlap: true });

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const geoTall = createRibbedLanternGeometry('tall');
  const geoOval = createRibbedLanternGeometry('oval');
  const geoGourd = createRibbedLanternGeometry('gourd');
  geometries.push(geoTall, geoOval, geoGourd);

  const hwTall = createLanternHardwareGeometry(0.56, 0.2);
  const hwOval = createLanternHardwareGeometry(0.44, 0.22);
  const hwGourd = createLanternHardwareGeometry(0.48, 0.19);
  geometries.push(hwTall, hwOval, hwGourd);

  // Rich backlit warm paper tones: hot golden-amber core, fiery vermilion edges, crisp dark bamboo ribs
  const paperGold = createBacklitPaperMaterial('#ffca68', '#ff9d2e', 3.4, 'lantern-gold');
  const paperAmber = createBacklitPaperMaterial('#ff9a3c', '#ff6e16', 3.3, 'lantern-amber');
  const paperVermilion = createBacklitPaperMaterial('#ff6e38', '#ee3b0c', 3.2, 'lantern-vermilion');
  materials.push(paperGold, paperAmber, paperVermilion);

  const animated: AnimatedLantern[] = [];
  const lights: THREE.PointLight[] = [];

  for (let i = 0; i < mounts.length; i++) {
    const m = mounts[i];
    const lanternRoot = new THREE.Group();
    lanternRoot.name = `paper_lantern_${i}`;
    lanternRoot.position.copy(m.position);

    const pivot = new THREE.Group();
    lanternRoot.add(pivot);

    const isTall = m.style === 'tall';
    const isOval = m.style === 'oval';
    const bodyGeo = isTall ? geoTall : isOval ? geoOval : geoGourd;
    const hwGeo = isTall ? hwTall : isOval ? hwOval : hwGourd;
    const bodyH = isTall ? 0.56 : isOval ? 0.44 : 0.48;
    const cordLen = isTall ? 0.2 : isOval ? 0.22 : 0.19;
    const paperMat =
      m.warmVariant === 'gold'
        ? paperGold
        : m.warmVariant === 'amber'
          ? paperAmber
          : paperVermilion;

    // 1 draw call for backlit ribbed paper body
    const bodyMesh = new THREE.Mesh(bodyGeo, paperMat);
    bodyMesh.position.y = -cordLen;
    bodyMesh.castShadow = false;
    bodyMesh.receiveShadow = false;
    pivot.add(bodyMesh);

    // 1 merged draw call for cord + lacquered wooden caps + hanging tassel
    const hwMesh = new THREE.Mesh(hwGeo, mats.charredTimber);
    hwMesh.castShadow = false;
    hwMesh.receiveShadow = false;
    pivot.add(hwMesh);

    let light: THREE.PointLight | undefined;
    let baseIntensity = 0;
    if (m.hasPointLight) {
      const color =
        m.warmVariant === 'gold' ? '#ffa640' : m.warmVariant === 'amber' ? '#ff7f22' : '#ff601c';
      baseIntensity = 10.2;
      light = new THREE.PointLight(color, baseIntensity, 11.0, 1.72);
      light.position.set(0, -cordLen - bodyH * 0.5, 0);
      pivot.add(light);
      lights.push(light);
    }

    if (m.position.z <= -0.5 && m.position.z >= -11.8) {
      heroGroup.add(lanternRoot);
    } else {
      group.add(lanternRoot);
    }
    animated.push({
      pivot,
      phase: i * 1.13 + (m.side > 0 ? 0.8 : 0),
      freq: 0.72 + (i % 4) * 0.11,
      amp: 0.052 + (i % 3) * 0.015,
      light,
      baseIntensity,
    });
  }

  setStagecraftMeta(group, { role: 'prop', allowFloat: true, allowOverlap: true });

  return {
    group,
    heroGroup,
    lights,
    update(elapsed: number) {
      const gust = 0.75 + 0.35 * Math.sin(elapsed * 0.35) + 0.15 * Math.sin(elapsed * 0.91);
      for (let i = 0; i < animated.length; i++) {
        const a = animated[i];
        const t = elapsed * a.freq + a.phase;
        a.pivot.rotation.z = Math.sin(t) * a.amp * gust;
        a.pivot.rotation.x = Math.cos(t * 0.78 + 0.5) * a.amp * 0.65 * gust;
        if (a.light) {
          const flicker =
            1.0 +
            0.055 * Math.sin(elapsed * 4.3 + a.phase * 2.0) +
            0.03 * Math.sin(elapsed * 9.7 + a.phase);
          a.light.intensity = a.baseIntensity * flicker;
        }
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const mat of materials) mat.dispose();
    },
  };
}
