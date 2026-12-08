import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { UplightAnchor } from './architecture.ts';

export interface LightingResult {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
}

const WashShader = {
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewDir;

    void main() {
      vUv = uv;
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vNormalView = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPos.xyz);
      gl_Position = projectionMatrix * mvPos;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    uniform float uOpacity;
    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewDir;

    void main() {
      // Soft upward architectural uplight plume inside recessed niches
      float y = clamp(vUv.y, 0.0001, 0.9999);
      float x = abs(vUv.x - 0.5) * 2.0;

      // Narrow hot source at bottom spreading softly as it rises
      float spread = mix(0.28, 0.96, pow(y, 0.72));
      float horiz = smoothstep(spread, 0.0, x);
      float vert = smoothstep(0.0, 0.08, y) * pow(1.0 - y, 1.75);

      // Soft grazing fade so plane never pops sharply when viewed nearly edge-on
      float facing = smoothstep(0.08, 0.45, abs(dot(normalize(vNormalView), normalize(vViewDir))));

      float intensity = horiz * vert * facing * uOpacity;
      gl_FragColor = vec4(uColor * intensity, intensity);
    }
  `,
};

export function createAtriumLighting(uplightAnchors: UplightAnchor[]): LightingResult {
  const group = new THREE.Group();
  group.name = 'AtriumLighting';

  // =========================================================================
  // 1. COOL OVERCAST SKYLIGHT KEY & AMBIENT FILL
  // =========================================================================
  const skylightKey = new THREE.DirectionalLight(0xc6dcf2, 4.15);
  skylightKey.position.set(2.2, 24.5, 3.8);
  skylightKey.target.position.set(0, 1.2, -0.4);
  skylightKey.castShadow = true;
  skylightKey.shadow.mapSize.set(2048, 2048);
  skylightKey.shadow.camera.left = -14.5;
  skylightKey.shadow.camera.right = 14.5;
  skylightKey.shadow.camera.top = 18.0;
  skylightKey.shadow.camera.bottom = -18.0;
  skylightKey.shadow.camera.near = 2.0;
  skylightKey.shadow.camera.far = 36.0;
  skylightKey.shadow.bias = -0.0005;
  skylightKey.shadow.normalBias = 0.035;
  skylightKey.shadow.radius = 2.5;
  group.add(skylightKey);
  group.add(skylightKey.target);

  // Dedicated cool overcast skylight downlight bathing the bronze monolith crown & raised stone dais
  const zenithTarget = new THREE.Object3D();
  zenithTarget.position.set(0, 2.6, 0);
  group.add(zenithTarget);

  const zenithSpot = new THREE.SpotLight(0xc4ddf6, 130, 28, Math.PI * 0.28, 0.86, 1.65);
  zenithSpot.position.set(0.6, 17.6, 2.6);
  zenithSpot.target = zenithTarget;
  group.add(zenithSpot);

  // Soft cool-overcast sky vs dark wet basalt ground bounce
  const hemiLight = new THREE.HemisphereLight(0x9ab6d4, 0x1a1715, 0.92);
  group.add(hemiLight);

  // Overhead skylight light-well cool fills washing the splayed baffles & upper piers
  for (const zPos of [-5.2, 5.2]) {
    const skyFill = new THREE.PointLight(0xb4d0ee, 64, 26, 1.9);
    skyFill.position.set(0, 17.5, zPos);
    group.add(skyFill);
  }

  // =========================================================================
  // 2. WARM ARCHITECTURAL UPLIGHTS ON MONOLITH & HERO NICHES
  // =========================================================================
  const monolithTarget = new THREE.Object3D();
  monolithTarget.position.set(0, 3.6, 0);
  group.add(monolithTarget);

  const daisSpots: THREE.SpotLight[] = [];
  const daisSpotSpecs: Array<[number, number, number, number]> = [
    [-1.66, 0.88, 1.66, 20],
    [1.66, 0.88, 1.66, 20],
    [0.0, 0.88, -1.78, 16], // Subtle warm back-rim separation
  ];

  for (const [x, y, z, intensity] of daisSpotSpecs) {
    const spot = new THREE.SpotLight(0xffbe7a, intensity, 13.5, Math.PI * 0.28, 0.9, 2);
    spot.position.set(x, y, z);
    spot.target = monolithTarget;
    group.add(spot);
    daisSpots.push(spot);
  }

  // Hero warm point lights in the towering rear apse and flanking mid-nave niches
  const warmNicheLights: Array<[number, number, number, number, number]> = [
    [0, 2.4, -16.4, 34, 14.0],     // Rear towering central apse
    [-12.2, 2.4, -5.6, 22, 11.5],  // Left rear-mid niche
    [12.2, 2.4, -5.6, 22, 11.5],   // Right rear-mid niche
    [-12.2, 2.4, 5.6, 18, 11.0],   // Left front-mid niche
    [12.2, 2.4, 5.6, 18, 11.0],    // Right front-mid niche
  ];
  for (const [x, y, z, intensity, distance] of warmNicheLights) {
    const pt = new THREE.PointLight(0xffa452, intensity, distance, 2);
    pt.position.set(x, y, z);
    group.add(pt);
  }

  // =========================================================================
  // 3. PHYSICAL UPLIGHT FIXTURES, GLOWING LENSES & ARCHITECTURAL WALL WASHES
  // =========================================================================
  const housingGeos: THREE.BufferGeometry[] = [];
  const lensGeos: THREE.BufferGeometry[] = [];

  const washMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffa454) },
      uOpacity: { value: 0.34 },
    },
    vertexShader: WashShader.vertexShader,
    fragmentShader: WashShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const apseWashMat = washMat.clone();
  apseWashMat.uniforms['uOpacity'].value = 0.44;

  const pierWashMat = washMat.clone();
  pierWashMat.uniforms['uOpacity'].value = 0.22;

  for (const anchor of uplightAnchors) {
    const isWallAlignedX = Math.abs(anchor.normal.x) > 0.7 && anchor.kind === 'niche';
    const isPier = anchor.kind === 'pier';
    const w = anchor.kind === 'dais' ? 0.22 : isPier ? 0.14 : isWallAlignedX ? 0.18 : anchor.width * 0.72;
    const d = anchor.kind === 'dais' ? 0.22 : isPier ? 0.72 : isWallAlignedX ? anchor.width * 0.72 : 0.18;
    const h = anchor.kind === 'dais' ? 0.032 : isPier ? 0.045 : 0.07;

    // Dark recessed metal housing
    const hGeo = new THREE.BoxGeometry(w, h, d);
    hGeo.translate(anchor.position.x, anchor.position.y + h * 0.5, anchor.position.z);
    housingGeos.push(hGeo.toNonIndexed());
    hGeo.dispose();

    // Warm recessed slit lens flush atop the housing (sleek architectural proportions)
    const lW = anchor.kind === 'dais' ? w * 0.62 : isPier ? 0.06 : isWallAlignedX ? 0.07 : w * 0.8;
    const lD = anchor.kind === 'dais' ? d * 0.62 : isPier ? d * 0.74 : isWallAlignedX ? d * 0.8 : 0.07;
    const lGeo = new THREE.BoxGeometry(lW, 0.014, lD);
    lGeo.translate(anchor.position.x, anchor.position.y + h + 0.004, anchor.position.z);
    lensGeos.push(lGeo.toNonIndexed());
    lGeo.dispose();

    // Soft additive upward grazing wall-wash plume inside recessed niches & apse
    if (anchor.kind === 'niche' || anchor.kind === 'apse') {
      const washH = anchor.kind === 'apse' ? 9.8 : 7.6;
      const washW = anchor.kind === 'apse' ? 4.8 : anchor.width * 1.45;
      const washGeo = new THREE.PlaneGeometry(washW, washH);
      const washMesh = new THREE.Mesh(
        washGeo,
        anchor.kind === 'apse' ? apseWashMat : washMat
      );

      if (Math.abs(anchor.normal.x) > 0.7) {
        // Side wall niche (offset slightly off the back wall to avoid z-fighting)
        const sideSign = anchor.normal.x > 0 ? -1 : 1; // wall is at +/-13.5
        washMesh.position.set(
          sideSign * 13.38,
          anchor.position.y + washH * 0.5,
          anchor.position.z
        );
        washMesh.rotation.y = anchor.normal.x > 0 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        // Rear wall apse / lancet niche
        washMesh.position.set(
          anchor.position.x,
          anchor.position.y + washH * 0.5,
          -17.28
        );
      }

      washMesh.renderOrder = 1;
      group.add(washMesh);
    } else if (anchor.kind === 'pier') {
      // Subtle upward warm architectural grazing cone kissing the lower angled concrete pier face
      const pWashGeo = new THREE.PlaneGeometry(1.75, 4.2);
      const pWash = new THREE.Mesh(pWashGeo, pierWashMat);
      const sideSign = anchor.position.x < 0 ? -1 : 1;
      pWash.position.set(sideSign * 5.22, 2.45, anchor.position.z);
      pWash.rotation.order = 'YXZ';
      pWash.rotation.y = sideSign < 0 ? Math.PI / 2 : -Math.PI / 2;
      pWash.rotation.x = -0.167; // Matches inward pier batter (1.37m over 8.1m rise)
      pWash.renderOrder = 1;
      group.add(pWash);
    }
  }

  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x1a1816,
    roughness: 0.45,
    metalness: 0.85,
  });

  // HDR warm tungsten emissive lens (subtle amber bloom & crisp water reflection glints)
  const lensMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(2.05, 1.12, 0.44),
  });

  if (housingGeos.length > 0) {
    const mergedHousings = mergeGeometries(housingGeos, false);
    for (const g of housingGeos) g.dispose();
    const housingMesh = new THREE.Mesh(mergedHousings, housingMat);
    housingMesh.name = 'UplightHousings';
    group.add(housingMesh);
  }

  if (lensGeos.length > 0) {
    const mergedLenses = mergeGeometries(lensGeos, false);
    for (const g of lensGeos) g.dispose();
    const lensMesh = new THREE.Mesh(mergedLenses, lensMat);
    lensMesh.name = 'UplightLenses';
    group.add(lensMesh);
  }

  return {
    group,
    update(elapsedTime: number) {
      // Barely perceptible overcast sky luminance drift (natural moving cloud deck overhead)
      const cloudBreath = Math.sin(elapsedTime * 0.22) * 0.14 + Math.sin(elapsedTime * 0.11 + 1.3) * 0.08;
      skylightKey.intensity = 4.15 + cloudBreath;
      // Ultra-subtle warm uplight stability (static architectural fixtures with tiny micro-shimmer)
      const warmPulse = 1.0 + Math.sin(elapsedTime * 0.85) * 0.015;
      for (let i = 0; i < daisSpots.length; i++) {
        daisSpots[i].intensity = daisSpotSpecs[i][3] * warmPulse;
      }
    },
  };
}
