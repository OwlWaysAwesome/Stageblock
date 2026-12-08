import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import { getAlleyElevation } from './alleyTerrain';

export interface MidnightAtmosphereHandle {
  group: THREE.Group;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const MIST_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const MIST_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColorWarm;
  uniform vec3 uColorCool;
  uniform float uOpacity;
  uniform float uSeed;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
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
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * noise2(p);
      p = p * 2.02 + vec2(13.7, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float edgeFade = 1.0 - smoothstep(0.18, 1.0, length(centered));
    float vertFade = smoothstep(0.0, 0.28, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));

    vec2 driftUv = vec2(vUv.x * 2.6 + uTime * 0.055 + uSeed, vUv.y * 1.8 - uTime * 0.015);
    float n1 = fbm(driftUv);
    float n2 = fbm(driftUv * 1.7 - vec2(uTime * 0.038, -uSeed * 2.1));
    float wisps = smoothstep(0.32, 0.84, n1 * 0.65 + n2 * 0.35);

    float alpha = wisps * edgeFade * vertFade * uOpacity;
    if (alpha < 0.002) discard;

    float coolMix = smoothstep(-2.0, -21.0, vWorldPos.z);
    vec3 col = mix(uColorWarm, uColorCool, coolMix);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function buildMidnightAtmosphere(): MidnightAtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'alley_midnight_atmosphere';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const mistUniforms: Array<{ uTime: { value: number } }> = [];

  // 1. Drifting translucent midnight mist layers floating above the lower steps & neon plaza
  const mistLayers: Array<{
    x: number;
    z: number;
    yOffset: number;
    w: number;
    h: number;
    opacity: number;
    seed: number;
    warm: string;
    cool: string;
  }> = [
    { x: 0.0, z: -2.6, yOffset: 0.95, w: 4.8, h: 2.1, opacity: 0.055, seed: 2.7, warm: '#98633a', cool: '#2a5a8a' },
    { x: 0.15, z: -7.2, yOffset: 1.05, w: 5.0, h: 2.4, opacity: 0.085, seed: 4.3, warm: '#8c5a44', cool: '#2478a8' },
    { x: -0.1, z: -11.8, yOffset: 1.15, w: 5.4, h: 2.7, opacity: 0.11, seed: 6.2, warm: '#6e5272', cool: '#2296c2' },
    { x: 0.0, z: -16.0, yOffset: 1.35, w: 7.4, h: 3.1, opacity: 0.125, seed: 8.5, warm: '#5c4c7e', cool: '#24a8d2' },
    { x: -1.6, z: -20.2, yOffset: 1.65, w: 9.2, h: 3.6, opacity: 0.14, seed: 11.4, warm: '#2aa4cc', cool: '#1cc2e6' },
    { x: 2.1, z: -21.0, yOffset: 1.75, w: 9.0, h: 3.6, opacity: 0.135, seed: 14.9, warm: '#b83c88', cool: '#cc3a92' },
  ];

  const mistGeo = new THREE.PlaneGeometry(1, 1);
  geometries.push(mistGeo);

  for (let i = 0; i < mistLayers.length; i++) {
    const cfg = mistLayers[i];
    const uniforms = {
      uTime: { value: 0 },
      uColorWarm: { value: new THREE.Color(cfg.warm) },
      uColorCool: { value: new THREE.Color(cfg.cool) },
      uOpacity: { value: cfg.opacity },
      uSeed: { value: cfg.seed },
    };
    mistUniforms.push(uniforms);

    const mat = new THREE.ShaderMaterial({
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    materials.push(mat);

    const sheet = new THREE.Mesh(mistGeo, mat);
    sheet.scale.set(cfg.w, cfg.h, 1);
    sheet.position.set(cfg.x, getAlleyElevation(cfg.z) + cfg.yOffset, cfg.z);
    sheet.renderOrder = 2;
    group.add(sheet);
  }

  // 2. Fine midnight rain streaks kept cleanly ahead of camera (z <= 4.8) in 1 draw call
  const dropCount = 220;
  const dropGeo = new THREE.PlaneGeometry(0.004, 0.26);
  const dropMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#a4c4e8'),
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  geometries.push(dropGeo);
  materials.push(dropMat);

  const rainMesh = new THREE.InstancedMesh(dropGeo, dropMat, dropCount);
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 3;

  const dropData: Array<{ x: number; y: number; z: number; speed: number; minY: number; maxY: number }> = [];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const dummy = new THREE.Object3D();
  for (let i = 0; i < dropCount; i++) {
    const z = THREE.MathUtils.lerp(4.6, -21.0, rand());
    const xSpread = z < -15.5 ? 5.2 : 1.85;
    const x = (rand() * 2 - 1) * xSpread;
    const minY = getAlleyElevation(z) + 0.08;
    const maxY = minY + 5.6;
    const y = THREE.MathUtils.lerp(minY, maxY, rand());
    const speed = 6.5 + rand() * 3.5;

    dropData.push({ x, y, z, speed, minY, maxY });
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, rand() * Math.PI, 0.04);
    dummy.scale.set(1, 0.8 + rand() * 0.45, 1);
    dummy.updateMatrix();
    rainMesh.setMatrixAt(i, dummy.matrix);
  }
  rainMesh.instanceMatrix.needsUpdate = true;
  group.add(rainMesh);

  setStagecraftMeta(group, { role: 'atmosphere', allowFloat: true, allowOverlap: true });

  return {
    group,
    update(dt: number, elapsed: number) {
      for (let i = 0; i < mistUniforms.length; i++) {
        mistUniforms[i].uTime.value = elapsed;
      }

      const clampedDt = Math.min(dt, 0.05);
      for (let i = 0; i < dropCount; i++) {
        const d = dropData[i];
        d.y -= d.speed * clampedDt;
        d.x += 0.28 * clampedDt;
        if (d.y < d.minY) {
          d.y = d.maxY;
          d.x -= 0.28 * ((d.maxY - d.minY) / d.speed);
        }
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(0, (i * 0.73) % Math.PI, 0.04);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        rainMesh.setMatrixAt(i, dummy.matrix);
      }
      rainMesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
