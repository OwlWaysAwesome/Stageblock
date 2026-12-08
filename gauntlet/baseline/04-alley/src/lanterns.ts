import * as THREE from 'three';
import { ALLEY_HALF_WIDTH, STOREFRONT_BAYS } from './alleyLayout';
import { mergeIndexedGeometries } from './geomUtils';
import { createLanternTextures } from './textures';

interface SwayingLantern {
  pivot: THREE.Group;
  halo: THREE.Sprite;
  baseHaloScale: number;
  phase: number;
  freqX: number;
  freqZ: number;
  ampX: number;
  ampZ: number;
}

interface AlleyLight {
  light: THREE.PointLight;
  baseIntensity: number;
  baseX: number;
  baseZ: number;
  phase: number;
}

function createLanternLatheGeometry(radius: number, height: number, plumpness: number): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  const segs = 18;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0 = bottom, 1 = top
    const y = (t - 0.5) * height;
    const sinProfile = Math.sin(t * Math.PI);
    // Subtle ribbed bulge feel
    const rib = 1.0 + Math.sin(t * Math.PI * 10.0) * 0.025;
    const r = Math.max(0.032, radius * Math.pow(sinProfile, plumpness) * rib);
    points.push(new THREE.Vector2(r, y));
  }
  return new THREE.LatheGeometry(points, 18);
}

export class LanternSystem {
  public readonly group = new THREE.Group();
  private readonly lanterns: SwayingLantern[] = [];
  private readonly lights: AlleyLight[] = [];

  constructor(softGlowTex: THREE.CanvasTexture) {
    this.group.name = 'PaperLanterns';

    const amberTex = createLanternTextures('amber');
    const vermilionTex = createLanternTextures('vermilion');

    const amberMat = new THREE.MeshStandardMaterial({
      map: amberTex.map,
      emissive: new THREE.Color(0xff9c3b),
      emissiveMap: amberTex.emissiveMap,
      emissiveIntensity: 2.35,
      roughness: 0.72,
      metalness: 0.0,
    });

    const vermilionMat = new THREE.MeshStandardMaterial({
      map: vermilionTex.map,
      emissive: new THREE.Color(0xff5226),
      emissiveMap: vermilionTex.emissiveMap,
      emissiveIntensity: 2.25,
      roughness: 0.72,
      metalness: 0.0,
    });

    const capMat = new THREE.MeshStandardMaterial({
      color: 0x14100e,
      roughness: 0.48,
      metalness: 0.32,
    });

    const amberGeom = createLanternLatheGeometry(0.18, 0.44, 0.52);
    const vermilionGeom = createLanternLatheGeometry(0.155, 0.54, 0.44);
    const smallGeom = createLanternLatheGeometry(0.125, 0.31, 0.55);

    // Pre-build merged lantern hardware geometries (cord + top cap + bottom cap + tassel = 1 draw call!)
    const buildHardwareGeom = (bodyHeight: number, cordLen: number, scale: number): THREE.BufferGeometry => {
      const cord = new THREE.CylinderGeometry(0.007, 0.007, cordLen, 5);
      cord.translate(0, -cordLen * 0.5, 0);

      const centerY = -cordLen - bodyHeight * 0.5;
      const topCap = new THREE.CylinderGeometry(0.068 * scale, 0.078 * scale, 0.04 * scale, 10);
      topCap.translate(0, centerY + bodyHeight * 0.5 + 0.01, 0);

      const botCap = new THREE.CylinderGeometry(0.078 * scale, 0.068 * scale, 0.04 * scale, 10);
      botCap.translate(0, centerY - bodyHeight * 0.5 - 0.01, 0);

      const tassel = new THREE.CylinderGeometry(0.012 * scale, 0.025 * scale, 0.09 * scale, 6);
      tassel.translate(0, centerY - bodyHeight * 0.5 - 0.06, 0);

      const merged = mergeIndexedGeometries([cord, topCap, botCap, tassel]);
      cord.dispose();
      topCap.dispose();
      botCap.dispose();
      tassel.dispose();
      return merged;
    };

    const hwAmber = buildHardwareGeom(0.44, 0.26, 1.0);
    const hwVermilion = buildHardwareGeom(0.54, 0.24, 1.0);
    const hwSmall = buildHardwareGeom(0.31, 0.14, 0.72);

    const amberHaloMat = new THREE.SpriteMaterial({
      map: softGlowTex,
      color: 0xffa542,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const vermilionHaloMat = new THREE.SpriteMaterial({
      map: softGlowTex,
      color: 0xff5a2c,
      transparent: true,
      opacity: 0.40,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const addLantern = (
      anchorX: number,
      anchorY: number,
      anchorZ: number,
      variant: 'amber' | 'vermilion',
      size: 'standard' | 'small',
      index: number
    ) => {
      const pivot = new THREE.Group();
      pivot.position.set(anchorX, anchorY, anchorZ);

      const isSmall = size === 'small';
      const cordLen = isSmall ? 0.14 : variant === 'amber' ? 0.26 : 0.24;
      const bodyHeight = isSmall ? 0.31 : variant === 'amber' ? 0.44 : 0.54;
      const bodyCenterY = -cordLen - bodyHeight * 0.5;

      const bodyGeom = isSmall ? smallGeom : variant === 'amber' ? amberGeom : vermilionGeom;
      const bodyMat = variant === 'amber' ? amberMat : vermilionMat;
      const hwGeom = isSmall ? hwSmall : variant === 'amber' ? hwAmber : hwVermilion;

      const hw = new THREE.Mesh(hwGeom, capMat);
      pivot.add(hw);

      const body = new THREE.Mesh(bodyGeom, bodyMat);
      body.position.y = bodyCenterY;
      body.rotation.y = index * 1.1;
      pivot.add(body);

      const halo = new THREE.Sprite(variant === 'amber' ? amberHaloMat : vermilionHaloMat);
      const baseHaloScale = isSmall ? 0.85 : 1.32;
      halo.scale.set(baseHaloScale, baseHaloScale, 1);
      halo.position.y = bodyCenterY;
      pivot.add(halo);

      this.group.add(pivot);

      this.lanterns.push({
        pivot,
        halo,
        baseHaloScale,
        phase: index * 0.93 + anchorZ * 0.35,
        freqX: 1.15 + (index % 5) * 0.14,
        freqZ: 1.45 + (index % 4) * 0.17,
        ampX: isSmall ? 0.095 : 0.068,
        ampZ: isSmall ? 0.115 : 0.082,
      });
    };

    // 1. Storefront eave lanterns hanging gently under awnings
    let lanternIdx = 0;
    for (const bay of STOREFRONT_BAYS) {
      const count = bay.lanternCount;
      const span = bay.width * 0.68;
      const anchorX = bay.side * (ALLEY_HALF_WIDTH - bay.eaveDepth * 0.62);
      const anchorY = bay.baseY + bay.eaveHeight - 0.12;

      for (let i = 0; i < count; i++) {
        const frac = count === 1 ? 0 : i / (count - 1) - 0.5;
        const z = bay.zCenter + frac * span;
        addLantern(anchorX, anchorY, z, bay.lanternVariant, 'standard', lanternIdx++);
      }
    }

    // 2. Festive catenary lantern strings crossing gently overhead
    const stringConfigs = [
      { z: 2.15, leftY: 4.55, rightY: 4.45, sag: 0.42 },
      { z: -3.05, leftY: 4.1, rightY: 4.2, sag: 0.48 },
      { z: -8.15, leftY: 3.35, rightY: 3.3, sag: 0.45 },
    ];

    const wireMat = new THREE.MeshBasicMaterial({ color: 0x0b0c10 });
    const halfSpan = ALLEY_HALF_WIDTH - 0.35;

    for (const sc of stringConfigs) {
      const curvePts: THREE.Vector3[] = [];
      const steps = 16;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = THREE.MathUtils.lerp(-halfSpan, halfSpan, t);
        const y = THREE.MathUtils.lerp(sc.leftY, sc.rightY, t) - Math.sin(t * Math.PI) * sc.sag;
        curvePts.push(new THREE.Vector3(x, y, sc.z));
      }
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const cableGeom = new THREE.TubeGeometry(curve, 18, 0.011, 5, false);
      this.group.add(new THREE.Mesh(cableGeom, wireMat));

      // Hang 3 smaller glowing lanterns along the catenary curve
      for (const u of [0.27, 0.5, 0.73]) {
        const pt = curve.getPoint(u);
        const variant = lanternIdx % 3 === 0 ? 'vermilion' : 'amber';
        addLantern(pt.x, pt.y, pt.z, variant, 'small', lanternIdx++);
      }
    }

    // 3. Strategic warm PointLight clusters along the alley (keeps fragment cost lean for 60 FPS)
    const lightConfigs = [
      { x: -0.45, y: 4.25, z: 6.1, color: 0xff9d3d, intensity: 12.5, distance: 12.0 },
      { x: 0.45, y: 3.45, z: 1.7, color: 0xff8a32, intensity: 13.5, distance: 12.5 },
      { x: -0.3, y: 2.95, z: -3.1, color: 0xff983c, intensity: 15.0, distance: 13.0 },
      { x: 0.4, y: 2.35, z: -8.3, color: 0xff7e30, intensity: 12.5, distance: 12.0 },
      { x: -0.35, y: 2.0, z: -13.6, color: 0xff913a, intensity: 11.0, distance: 11.5 },
    ];

    lightConfigs.forEach((lc, idx) => {
      const light = new THREE.PointLight(lc.color, lc.intensity, lc.distance, 1.7);
      light.position.set(lc.x, lc.y, lc.z);
      this.group.add(light);
      this.lights.push({
        light,
        baseIntensity: lc.intensity,
        baseX: lc.x,
        baseZ: lc.z,
        phase: idx * 1.47,
      });
    });
  }

  public update(elapsedTime: number): void {
    // Gentle midnight breeze gust envelope
    const gust = 0.72 + 0.28 * Math.sin(elapsedTime * 0.42);

    for (const l of this.lanterns) {
      const wave = Math.sin(elapsedTime * l.freqZ + l.phase) * l.ampZ * gust;
      const secondary = Math.sin(elapsedTime * l.freqX * 1.37 + l.phase * 1.6) * l.ampX * gust;
      l.pivot.rotation.z = wave;
      l.pivot.rotation.x = secondary;

      // Subtle warm lantern glow breath
      const pulse = 1.0 + Math.sin(elapsedTime * 2.4 + l.phase * 2.1) * 0.045;
      const s = l.baseHaloScale * pulse;
      l.halo.scale.set(s, s, 1);
    }

    for (const al of this.lights) {
      const flicker =
        1.0 +
        Math.sin(elapsedTime * 2.7 + al.phase) * 0.045 +
        Math.sin(elapsedTime * 5.9 + al.phase * 2.3) * 0.02;
      al.light.intensity = al.baseIntensity * flicker;
      al.light.position.x = al.baseX + Math.sin(elapsedTime * 1.2 + al.phase) * 0.08;
      al.light.position.z = al.baseZ + Math.cos(elapsedTime * 1.0 + al.phase) * 0.05;
    }
  }
}
