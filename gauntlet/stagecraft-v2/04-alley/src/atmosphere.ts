import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import type { CoupledRigHandle } from './stagecraft';

export interface AtmosphereHandle {
  group: THREE.Group;
  update(elapsed: number): void;
  dispose(): void;
}

const MIST_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const MIST_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uBaseColor;
  uniform vec3 uWarmColor;
  uniform vec3 uNeonColor;
  uniform float uOpacity;
  uniform float uSeed;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    v += a * noise2(p); p = rot * p * 2.02 + vec2(13.1, 7.4); a *= 0.5;
    v += a * noise2(p); p = rot * p * 2.04 + vec2(5.7, 19.3); a *= 0.5;
    v += a * noise2(p);
    return v / 0.875;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float radial = 1.0 - smoothstep(0.2, 1.0, length(centered));
    float bottomSoft = smoothstep(0.0, 0.22, vUv.y);
    float topSoft = 1.0 - smoothstep(0.52, 1.0, vUv.y);

    vec2 driftUv = vec2(vUv.x * 2.5 + uTime * 0.05 + uSeed, vUv.y * 1.9 - uTime * 0.02);
    float wisp1 = fbm(driftUv);
    float wisp2 = fbm(driftUv * 1.85 - vec2(uTime * 0.036, -uSeed * 2.1));
    float density = smoothstep(0.26, 0.80, wisp1 * 0.65 + wisp2 * 0.35);

    float camDist = length(cameraPosition - vWorldPos);
    float nearFade = smoothstep(1.6, 4.4, camDist);

    float farMix = smoothstep(-4.5, -12.2, vWorldPos.z);
    float warmMix = (1.0 - farMix) * smoothstep(2.4, 0.2, abs(vWorldPos.x)) * 0.42;
    vec3 col = mix(uBaseColor, uNeonColor, farMix * 0.58);
    col = mix(col, uWarmColor, warmMix);

    float alpha = uOpacity * radial * bottomSoft * topSoft * density * nearFade;
    if (alpha <= 0.002) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const RAIN_VERTEX_SHADER = /* glsl */ `
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aEndpoint;

  uniform float uTime;
  uniform float uMinY;
  uniform float uSpanY;

  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float fall = mod(aPhase + uTime * aSpeed, 1.0);
    float dropY = uMinY + (1.0 - fall) * uSpanY;
    float streakLen = 0.22;

    // Fine slanted midnight drizzle
    pos.y = dropY - aEndpoint * streakLen;
    pos.x += aEndpoint * 0.022;
    pos.z -= aEndpoint * 0.028;

    vec4 wp = modelMatrix * vec4(pos, 1.0);
    float camDist = length(cameraPosition - wp.xyz);
    float nearFade = smoothstep(1.8, 4.5, camDist);
    float farFade = 1.0 - smoothstep(13.0, 23.0, camDist);
    float edgeFade = smoothstep(0.0, 0.14, fall) * (1.0 - smoothstep(0.84, 1.0, fall));

    vAlpha = (0.055 + 0.075 * (1.0 - aEndpoint)) * nearFade * farFade * edgeFade;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const RAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    gl_FragColor = vec4(uColor, vAlpha);
  }
`;

const HALO_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aOpacity;

  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vOpacity;

  void main() {
    vColor = aColor;
    vOpacity = aOpacity;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvPos.z, 0.5);
    gl_PointSize = clamp(aSize * uPixelRatio * (340.0 / dist), 8.0, 220.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const HALO_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vOpacity;

  void main() {
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    float glow = exp(-r2 * 4.2) * (1.0 - r2);
    gl_FragColor = vec4(vColor * glow * vOpacity, glow * vOpacity);
  }
`;

export function createAlleyAtmosphere(
  rig: CoupledRigHandle,
  lanternCenters: THREE.Vector3[],
  pixelRatio: number,
): AtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'alley_atmosphere_group';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const mistMaterials: THREE.ShaderMaterial[] = [];
  const lights: THREE.PointLight[] = [];

  // 1) Local warm lantern practical point lights (deeper amber-orange, calibrated for dark weathered timber)
  const warmLightSpecs: Array<{ pos: [number, number, number]; color: string; intensity: number; distance: number }> = [
    { pos: [-1.05, 3.65, 5.2], color: '#ff5d14', intensity: 3.6, distance: 8.2 },
    { pos: [1.05, 3.55, 4.5], color: '#ff6b1a', intensity: 3.5, distance: 8.2 },
    { pos: [-1.05, 2.6, 0.65], color: '#ff5610', intensity: 4.8, distance: 9.2 },
    { pos: [1.05, 2.6, -0.35], color: '#ff6616', intensity: 4.6, distance: 9.2 },
    { pos: [-1.0, 2.1, -4.6], color: '#ff520e', intensity: 5.2, distance: 10.2 },
    { pos: [1.0, 2.1, -6.5], color: '#ff6216', intensity: 5.0, distance: 10.2 },
  ];

  const baseLightIntensities: number[] = [];
  for (let i = 0; i < warmLightSpecs.length; i++) {
    const spec = warmLightSpecs[i];
    const pt = new THREE.PointLight(spec.color, spec.intensity, spec.distance, 1.9);
    pt.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    pt.castShadow = false;
    group.add(pt);
    lights.push(pt);
    baseLightIntensities.push(spec.intensity);
  }

  // 2) Subtle distant cyan & magenta neon bounce lights illuminating the wet lower plaza & mist
  const cyanNeonLight = new THREE.PointLight('#0cd8ff', 7.8, 14.5, 1.75);
  cyanNeonLight.position.set(-1.35, 3.0, -10.4);
  group.add(cyanNeonLight);
  lights.push(cyanNeonLight);

  const magentaNeonLight = new THREE.PointLight('#ff1a94', 7.2, 14.0, 1.75);
  magentaNeonLight.position.set(1.38, 2.45, -10.5);
  group.add(magentaNeonLight);
  lights.push(magentaNeonLight);

  // 3) Coupled nocturnal volumetric moonlight/mist shafts through roof gap
  rig.addVolumetricShaft({
    origin: [-0.8, 7.4, -1.2],
    length: 10.2,
    topRadius: 0.72,
    bottomRadius: 2.25,
    color: '#5c88cc',
    opacity: 0.038,
    fresnelPower: 2.35,
  });
  rig.addVolumetricShaft({
    origin: [-0.85, 7.2, -7.2],
    length: 10.2,
    topRadius: 0.85,
    bottomRadius: 2.55,
    color: '#4e84cc',
    opacity: 0.045,
    fresnelPower: 2.25,
  });

  // 4) Drifting midnight mist ribbons down the alleyway (layer 2: excluded from Reflector & GTAO)
  const mistGeo = new THREE.PlaneGeometry(5.0, 2.4);
  geometries.push(mistGeo);

  const mistSpecs = [
    { z: 3.1, y: 1.75, opacity: 0.14, seed: 1.1 },
    { z: 0.1, y: 1.15, opacity: 0.19, seed: 3.4 },
    { z: -3.2, y: 0.88, opacity: 0.22, seed: 5.7 },
    { z: -6.4, y: 0.92, opacity: 0.24, seed: 8.2 },
    { z: -9.5, y: 1.18, opacity: 0.29, seed: 11.5 },
    { z: -12.3, y: 1.55, opacity: 0.36, seed: 14.8 },
  ];

  for (const spec of mistSpecs) {
    const mat = new THREE.ShaderMaterial({
      name: 'alley_midnight_mist',
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uBaseColor: { value: new THREE.Color('#192c4d') },
        uWarmColor: { value: new THREE.Color('#7a411f') },
        uNeonColor: { value: new THREE.Color('#226088') },
        uOpacity: { value: spec.opacity },
        uSeed: { value: spec.seed },
      },
      vertexShader: MIST_VERTEX_SHADER,
      fragmentShader: MIST_FRAGMENT_SHADER,
    });
    materials.push(mat);
    mistMaterials.push(mat);

    const plane = new THREE.Mesh(mistGeo, mat);
    plane.name = `alley_mist_${spec.z}`;
    plane.position.set(0, spec.y, spec.z);
    plane.renderOrder = 6;
    plane.layers.set(2);
    setStagecraftMeta(plane, { role: 'atmosphere', allowFloat: true, allowOverlap: true });
    group.add(plane);
  }

  // 5) Single-draw-call fine midnight drizzle streaks (layer 2)
  const dropCount = 300;
  const positions = new Float32Array(dropCount * 2 * 3);
  const phases = new Float32Array(dropCount * 2);
  const speeds = new Float32Array(dropCount * 2);
  const endpoints = new Float32Array(dropCount * 2);

  let rng = 133742;
  const rand = (): number => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  for (let i = 0; i < dropCount; i++) {
    const rx = (rand() - 0.5) * 4.4;
    const rz = -12.2 + rand() * 20.5;
    const phase = rand();
    const speed = 1.05 + rand() * 0.5;

    for (let e = 0; e < 2; e++) {
      const vi = i * 2 + e;
      positions[vi * 3] = rx;
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = rz;
      phases[vi] = phase;
      speeds[vi] = speed;
      endpoints[vi] = e;
    }
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  rainGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  rainGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  rainGeo.setAttribute('aEndpoint', new THREE.BufferAttribute(endpoints, 1));
  geometries.push(rainGeo);

  const rainMat = new THREE.ShaderMaterial({
    name: 'alley_rain_streaks',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uMinY: { value: 0.05 },
      uSpanY: { value: 6.4 },
      uColor: { value: new THREE.Color('#6f96c2') },
    },
    vertexShader: RAIN_VERTEX_SHADER,
    fragmentShader: RAIN_FRAGMENT_SHADER,
  });
  materials.push(rainMat);

  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.name = 'alley_midnight_rain';
  rainLines.frustumCulled = false;
  rainLines.renderOrder = 7;
  rainLines.layers.set(2);
  setStagecraftMeta(rainLines, { role: 'atmosphere', allowFloat: true, allowOverlap: true });
  group.add(rainLines);

  // 6) Single-draw-call misty glow halos around warm paper lanterns & distant cyan-magenta neon signs (layer 2)
  const haloPts: Array<{ pos: THREE.Vector3; size: number; color: THREE.Color; opacity: number }> = [];
  const warmHaloCol = new THREE.Color('#ff5e12');
  for (const c of lanternCenters) {
    haloPts.push({ pos: c, size: 1.55, color: warmHaloCol, opacity: 0.22 });
  }
  // Subtle distant cyan & magenta neon mist bloom halos
  haloPts.push({ pos: new THREE.Vector3(-1.58, 3.15, -11.0), size: 3.1, color: new THREE.Color('#14d8ff'), opacity: 0.17 });
  haloPts.push({ pos: new THREE.Vector3(1.58, 2.48, -11.0), size: 2.9, color: new THREE.Color('#ff1c98'), opacity: 0.16 });
  haloPts.push({ pos: new THREE.Vector3(-0.25, 3.78, -13.3), size: 3.2, color: new THREE.Color('#14d8ff'), opacity: 0.14 });

  const hPos = new Float32Array(haloPts.length * 3);
  const hSize = new Float32Array(haloPts.length);
  const hCol = new Float32Array(haloPts.length * 3);
  const hOp = new Float32Array(haloPts.length);
  for (let i = 0; i < haloPts.length; i++) {
    const h = haloPts[i];
    hPos[i * 3] = h.pos.x;
    hPos[i * 3 + 1] = h.pos.y;
    hPos[i * 3 + 2] = h.pos.z;
    hSize[i] = h.size;
    hCol[i * 3] = h.color.r;
    hCol[i * 3 + 1] = h.color.g;
    hCol[i * 3 + 2] = h.color.b;
    hOp[i] = h.opacity;
  }

  const haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute('position', new THREE.BufferAttribute(hPos, 3));
  haloGeo.setAttribute('aSize', new THREE.BufferAttribute(hSize, 1));
  haloGeo.setAttribute('aColor', new THREE.BufferAttribute(hCol, 3));
  haloGeo.setAttribute('aOpacity', new THREE.BufferAttribute(hOp, 1));
  geometries.push(haloGeo);

  const haloMat = new THREE.ShaderMaterial({
    name: 'alley_mist_halos',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: pixelRatio },
    },
    vertexShader: HALO_VERTEX_SHADER,
    fragmentShader: HALO_FRAGMENT_SHADER,
  });
  materials.push(haloMat);

  const haloPoints = new THREE.Points(haloGeo, haloMat);
  haloPoints.name = 'alley_lantern_mist_halos';
  haloPoints.frustumCulled = false;
  haloPoints.renderOrder = 8;
  haloPoints.layers.set(2);
  setStagecraftMeta(haloPoints, { role: 'atmosphere', allowFloat: true, allowOverlap: true });
  group.add(haloPoints);

  return {
    group,
    update(elapsed: number) {
      for (let i = 0; i < mistMaterials.length; i++) {
        mistMaterials[i].uniforms.uTime.value = elapsed;
      }
      rainMat.uniforms.uTime.value = elapsed;

      for (let i = 0; i < baseLightIntensities.length; i++) {
        const flicker =
          1.0 +
          0.045 * Math.sin(elapsed * (3.1 + i * 0.65) + i * 1.9) +
          0.025 * Math.cos(elapsed * (6.7 + i * 0.9) + i * 0.7);
        lights[i].intensity = baseLightIntensities[i] * flicker;
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const l of lights) l.dispose();
    },
  };
}
