import * as THREE from 'three';
import { getSmoothAlleyElevation } from './alleyLayout';

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float up = clamp(dir.y, 0.0, 1.0);

    // Deep midnight indigo zenith to misty slate-navy horizon
    vec3 zenith = vec3(0.012, 0.020, 0.044);
    vec3 horizon = vec3(0.036, 0.056, 0.105);
    vec3 col = mix(horizon, zenith, pow(up, 0.58));

    // Subtle distant cyan-magenta urban skyglow down the -Z alley direction
    float farDir = clamp(-dir.z, 0.0, 1.0);
    float lowBand = exp(-up * 5.2) * pow(farDir, 2.2);
    vec3 cyanGlow = vec3(0.03, 0.16, 0.24) * smoothstep(0.35, -0.35, dir.x);
    vec3 magentaGlow = vec3(0.20, 0.03, 0.14) * smoothstep(-0.35, 0.35, dir.x);
    col += (cyanGlow + magentaGlow) * lowBand * 0.72;

    // Soft drifting nocturnal raincloud wisps overhead
    vec2 cloudUv = dir.xz / (up + 0.28) * 1.4 + vec2(uTime * 0.012, uTime * 0.008);
    float c1 = noise(cloudUv);
    float c2 = noise(cloudUv * 2.3 + vec2(4.2, 1.7));
    float clouds = smoothstep(0.42, 0.85, c1 * 0.65 + c2 * 0.35);
    col += vec3(0.035, 0.052, 0.088) * clouds * smoothstep(0.04, 0.45, up) * 0.55;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const MIST_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const MIST_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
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
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(11.3, 7.9);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    // Soft oval fade so quad boundaries are completely invisible
    vec2 centered = (vUv - 0.5) * 2.0;
    float radial = 1.0 - smoothstep(0.18, 0.98, length(centered));

    // Gently drifting multi-octave mist curls
    vec2 flowUv = vUv * vec2(2.6, 1.8) + vec2(uTime * 0.055 + uSeed * 3.1, -uTime * 0.022 + uSeed);
    float wisps = fbm(flowUv);
    float wisps2 = fbm(flowUv * 1.65 - vec2(uTime * 0.032, uTime * 0.014));
    float density = smoothstep(0.26, 0.82, wisps * 0.6 + wisps2 * 0.4);

    // Stronger near bottom edge (ground-hugging midnight mist)
    float bottomWeight = smoothstep(1.0, 0.15, vUv.y);
    float alpha = radial * density * (0.45 + 0.55 * bottomWeight) * uOpacity;

    gl_FragColor = vec4(uColor, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface MistLayer {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  baseX: number;
  driftSpeed: number;
  phase: number;
}

export class AtmosphereSystem {
  public readonly group = new THREE.Group();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly mistLayers: MistLayer[] = [];

  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly rainSpeeds: Float32Array;
  private readonly rainCount = 520;

  constructor() {
    this.group.name = 'MidnightAtmosphere';

    // 1. Midnight sky dome
    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(95, 24, 16), this.skyMaterial);
    skyDome.renderOrder = -10;
    this.group.add(skyDome);

    // 2. Drifting midnight mist ribbons down the alley & cross-street
    const mistSpecs = [
      { z: 1.8, yOff: 0.65, w: 5.8, h: 1.9, color: 0x453127, opacity: 0.15, seed: 1.1 },
      { z: -1.6, yOff: 0.72, w: 6.2, h: 2.1, color: 0x4b3529, opacity: 0.18, seed: 2.4 },
      { z: -4.6, yOff: 0.85, w: 6.4, h: 2.4, color: 0x3f333a, opacity: 0.20, seed: 3.7 },
      { z: -8.2, yOff: 0.95, w: 6.6, h: 2.7, color: 0x2c394f, opacity: 0.23, seed: 5.2 },
      { z: -11.8, yOff: 1.1, w: 7.2, h: 3.0, color: 0x234259, opacity: 0.25, seed: 6.8 },
      { z: -15.0, yOff: 1.3, w: 8.0, h: 3.4, color: 0x294861, opacity: 0.28, seed: 8.1 },
      { z: -18.0, yOff: 1.5, w: 8.8, h: 3.8, color: 0x472a57, opacity: 0.29, seed: 9.6 },
      { z: -20.6, yOff: 1.8, w: 10.6, h: 4.3, color: 0x204f68, opacity: 0.30, seed: 11.3 },
      { z: -22.0, yOff: 2.2, w: 11.4, h: 4.8, color: 0x522352, opacity: 0.25, seed: 13.0 },
    ];

    const mistGeom = new THREE.PlaneGeometry(1, 1);

    for (let i = 0; i < mistSpecs.length; i++) {
      const ms = mistSpecs[i];
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSeed: { value: ms.seed },
          uColor: { value: new THREE.Color(ms.color) },
          uOpacity: { value: ms.opacity },
        },
        vertexShader: MIST_VERTEX_SHADER,
        fragmentShader: MIST_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(mistGeom, mat);
      const baseY = getSmoothAlleyElevation(ms.z) + ms.yOff;
      mesh.position.set(0, baseY, ms.z);
      mesh.scale.set(ms.w, ms.h, 1);
      mesh.renderOrder = 4;
      this.group.add(mesh);

      this.mistLayers.push({
        mesh,
        material: mat,
        baseX: (i % 2 === 0 ? -0.25 : 0.25),
        driftSpeed: 0.22 + (i % 3) * 0.08,
        phase: i * 1.37,
      });
    }

    // 3. Delicate midnight drizzle rain streaks (single LineSegments draw call)
    this.rainPositions = new Float32Array(this.rainCount * 6);
    this.rainSpeeds = new Float32Array(this.rainCount);

    for (let i = 0; i < this.rainCount; i++) {
      const x = (Math.random() - 0.5) * 6.2;
      const z = -22.0 + Math.random() * 32.0;
      const groundY = getSmoothAlleyElevation(z);
      const y = groundY + Math.random() * 9.5;
      const len = 0.24 + Math.random() * 0.22;

      const idx = i * 6;
      this.rainPositions[idx] = x;
      this.rainPositions[idx + 1] = y;
      this.rainPositions[idx + 2] = z;
      this.rainPositions[idx + 3] = x + 0.035;
      this.rainPositions[idx + 4] = y + len;
      this.rainPositions[idx + 5] = z - 0.025;

      this.rainSpeeds[i] = 7.5 + Math.random() * 4.5;
    }

    const rainGeom = new THREE.BufferGeometry();
    rainGeom.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));

    const rainMat = new THREE.LineBasicMaterial({
      color: 0x9bb8d6,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.rainLines = new THREE.LineSegments(rainGeom, rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.renderOrder = 5;
    this.group.add(this.rainLines);
  }

  /**
   * Generates a compact midnight-alley PMREM environment map so wet cobblestones,
   * roof tiles, and dark metal gutters catch warm amber + cool indigo/neon speculars.
   */
  public static createNightEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x070c16);

    // Overhead cool midnight-indigo sky slot glow
    const skyPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 24),
      new THREE.MeshBasicMaterial({ color: 0x182842, side: THREE.DoubleSide })
    );
    skyPanel.position.set(0, 9, 0);
    skyPanel.rotation.x = Math.PI / 2;
    envScene.add(skyPanel);

    // Soft warm amber lantern bounce strips along left and right storefronts
    const warmMat = new THREE.MeshBasicMaterial({ color: 0x8a4d1e, side: THREE.DoubleSide });
    const leftStrip = new THREE.Mesh(new THREE.PlaneGeometry(18, 1.8), warmMat);
    leftStrip.position.set(-6.0, 2.2, 0);
    leftStrip.rotation.y = Math.PI / 2;
    envScene.add(leftStrip);

    const rightStrip = new THREE.Mesh(new THREE.PlaneGeometry(18, 1.8), warmMat);
    rightStrip.position.set(6.0, 2.2, 0);
    rightStrip.rotation.y = -Math.PI / 2;
    envScene.add(rightStrip);

    // Very subtle distant twilight haze at -Z (real neon signs provide localized cyan-magenta)
    const farHaze = new THREE.Mesh(
      new THREE.PlaneGeometry(5.5, 4.5),
      new THREE.MeshBasicMaterial({ color: 0x1a263e, side: THREE.DoubleSide })
    );
    farHaze.position.set(0, 2.2, -12);
    envScene.add(farHaze);

    const renderTarget = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();

    // Dispose temporary env geometries/materials
    envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });

    return renderTarget.texture;
  }

  public update(elapsedTime: number, delta: number): void {
    this.skyMaterial.uniforms.uTime.value = elapsedTime;

    // Drift midnight mist slowly across the alley
    for (const m of this.mistLayers) {
      m.material.uniforms.uTime.value = elapsedTime;
      m.mesh.position.x = m.baseX + Math.sin(elapsedTime * m.driftSpeed + m.phase) * 0.55;
    }

    // Update falling rain streaks
    const pos = this.rainPositions;
    const dt = Math.min(delta, 0.05);
    const windX = -0.55 * dt;
    const windZ = 0.25 * dt;

    for (let i = 0; i < this.rainCount; i++) {
      const idx = i * 6;
      const dy = -this.rainSpeeds[i] * dt;

      let x = pos[idx] + windX;
      let y = pos[idx + 1] + dy;
      let z = pos[idx + 2] + windZ;

      const groundY = getSmoothAlleyElevation(z);
      if (y < groundY) {
        x = (Math.random() - 0.5) * 6.0;
        z = -22.0 + Math.random() * 32.0;
        y = getSmoothAlleyElevation(z) + 7.5 + Math.random() * 2.5;
      }

      const len = 0.28;
      pos[idx] = x;
      pos[idx + 1] = y;
      pos[idx + 2] = z;
      pos[idx + 3] = x + 0.032;
      pos[idx + 4] = y + len;
      pos[idx + 5] = z - 0.022;
    }

    (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}
