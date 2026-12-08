import * as THREE from 'three';

export interface AtmosphereResult {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
}

const LightShaftShader = {
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;

    void main() {
      vUv = uv;
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      vec4 mvPos = viewMatrix * worldPos;
      vNormalView = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPos.xyz);
      gl_Position = projectionMatrix * mvPos;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uSeed;

    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = p * 2.04 + vec2(13.7, 7.3);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      // Wide silky horizontal feather so plane boundaries are completely invisible
      float edgeX = smoothstep(0.0, 0.38, vUv.x) * smoothstep(1.0, 0.62, vUv.x);

      // Vertical attenuation: luminous under skylight slot, softly feathering above dais/water
      float vy = clamp(vUv.y, 0.0001, 0.9999);
      float fadeTop = smoothstep(1.0, 0.82, vy);
      float fadeBot = smoothstep(0.0, 0.32, vy);
      float heightProfile = mix(0.35, 1.0, pow(vy, 0.82)) * fadeTop * fadeBot;

      // Subtle architectural skylight louver shaft striations
      float shafts = 0.76 + 0.24 * sin(vUv.x * 22.0 + uSeed * 2.1);

      // Slow downward drifting overcast mist wisps filtering down from the skylight
      vec2 mistUv1 = vec2(vUv.x * 3.4 + uSeed, vy * 2.4 + uTime * 0.032);
      vec2 mistUv2 = vec2(vUv.x * 6.5 - uTime * 0.014, vy * 4.2 + uTime * 0.048);
      float mist = fbm(mistUv1) * 0.65 + fbm(mistUv2) * 0.35;
      float mistMask = mix(0.58, 1.28, smoothstep(0.26, 0.76, mist));

      // Strong view-angle Fresnel fade so orbiting never reveals sharp flat planes
      float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0001, 1.0);
      float facing = pow(ndotv, 1.15);

      // Slight boost centered above the bronze monolith
      float centerFocus = mix(0.70, 1.28, exp(-vWorldPos.z * vWorldPos.z * 0.020));

      float alpha = edgeX * heightProfile * shafts * mistMask * facing * centerFocus * uOpacity;
      gl_FragColor = vec4(uColor * alpha, alpha);
    }
  `,
};

const LowMistShader = {
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vWorldPos;

    void main() {
      vUv = uv;
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPos.xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uSeed;

    varying vec2 vUv;
    varying vec3 vWorldPos;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = p * 2.02 + vec2(5.1, 11.4);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec2 centered = (vUv - 0.5) * 2.0;
      float radial = smoothstep(1.0, 0.15, length(centered));

      vec2 p1 = vWorldPos.xz * 0.14 + vec2(uTime * 0.022, -uTime * 0.015) + uSeed;
      vec2 p2 = vWorldPos.xz * 0.27 + vec2(-uTime * 0.016, uTime * 0.019) - uSeed;
      float n = fbm(p1) * 0.62 + fbm(p2) * 0.38;
      float wisp = smoothstep(0.36, 0.82, n);

      // Gentle grazing suppression so horizontal layer stays soft from low angles
      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float angleFade = smoothstep(0.02, 0.22, abs(viewDir.y));

      float alpha = radial * wisp * angleFade * uOpacity;
      gl_FragColor = vec4(uColor * alpha, alpha);
    }
  `,
};

const MoteShader = {
  vertexShader: /* glsl */ `
    attribute float aScale;
    attribute float aPhase;
    attribute float aSpeed;

    uniform float uTime;
    uniform float uPixelRatio;

    varying float vAlpha;
    varying float vWarmth;

    void main() {
      vec3 pos = position;

      // Lazy downward drift inside the skylight corridor, wrapping smoothly from y=16.2 to y=0.6
      float heightRange = 15.6;
      float yShift = mod(pos.y - 0.6 - uTime * aSpeed * 0.22, heightRange) + 0.6;
      pos.y = yShift;

      // Gentle slow horizontal mist swirl
      pos.x += sin(uTime * 0.28 + aPhase + pos.y * 0.25) * 0.38;
      pos.z += cos(uTime * 0.24 + aPhase * 1.3 + pos.y * 0.18) * 0.42;

      // Illuminate motes primarily within the cool skylight shaft volume
      float shaftX = smoothstep(3.4, 0.8, abs(pos.x));
      float shaftZ = smoothstep(11.8, 7.5, abs(pos.z));
      float verticalFade = smoothstep(0.6, 2.2, pos.y) * smoothstep(16.2, 13.8, pos.y);
      float twinkle = 0.68 + 0.32 * sin(uTime * 1.1 + aPhase * 4.0);

      vAlpha = shaftX * shaftZ * verticalFade * twinkle * 0.26;

      // Subtle warm tint on motes hovering low near the dais uplights
      float nearDais = smoothstep(4.2, 1.0, length(pos.xz)) * smoothstep(5.5, 1.2, pos.y);
      vWarmth = nearDais;

      vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
      gl_PointSize = clamp(aScale * uPixelRatio * (34.0 / max(-mvPosition.z, 1.0)), 1.4, 4.2);
      gl_Position = projectionMatrix * mvPosition;
    }
  `,
  fragmentShader: /* glsl */ `
    varying float vAlpha;
    varying float vWarmth;

    void main() {
      vec2 d = gl_PointCoord - vec2(0.5);
      float r = length(d) * 2.0;
      if (r > 1.0) discard;

      float softDot = pow(max(1.0 - r, 0.0001), 2.2);
      vec3 coolCol = vec3(0.76, 0.86, 0.96);
      vec3 warmCol = vec3(1.0, 0.76, 0.48);
      vec3 col = mix(coolCol, warmCol, vWarmth * 0.68);

      float alpha = softDot * vAlpha;
      gl_FragColor = vec4(col * alpha, alpha);
    }
  `,
};

export function createAtmosphere(pixelRatio: number): AtmosphereResult {
  const group = new THREE.Group();
  group.name = 'SkylightMistAndAtmosphere';

  const shaftMaterials: THREE.ShaderMaterial[] = [];

  // =========================================================================
  // 1. VOLUMETRIC OVERCAST SKYLIGHT LIGHT CURTAINS & FILTERING MIST
  // =========================================================================
  // Longitudinal curtains aligned along the skylight slot (tilted slightly to match key light)
  const longCurtainSpecs: Array<{ x: number; rotY: number; opacity: number; seed: number }> = [
    { x: -1.15, rotY: Math.PI / 2 + 0.04, opacity: 0.16, seed: 1.1 },
    { x: 0.0, rotY: Math.PI / 2, opacity: 0.20, seed: 3.7 },
    { x: 1.15, rotY: Math.PI / 2 - 0.04, opacity: 0.16, seed: 6.4 },
  ];

  const longGeo = new THREE.PlaneGeometry(21.5, 16.4, 1, 1);
  for (const spec of longCurtainSpecs) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0xb4cee8) },
        uOpacity: { value: spec.opacity },
        uSeed: { value: spec.seed },
      },
      vertexShader: LightShaftShader.vertexShader,
      fragmentShader: LightShaftShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    shaftMaterials.push(mat);

    const mesh = new THREE.Mesh(longGeo, mat);
    mesh.position.set(spec.x - 0.15, 9.2, -0.8);
    mesh.rotation.y = spec.rotY;
    mesh.rotation.z = 0.02; // Gentle downward skylight fall
    mesh.renderOrder = 2;
    group.add(mesh);
  }

  // Transverse soft mist curtains catching the light when viewing straight down the nave axis
  const crossGeo = new THREE.PlaneGeometry(7.2, 16.4, 1, 1);
  const crossZs = [-6.8, -2.0, 2.0, 6.4];
  for (let i = 0; i < crossZs.length; i++) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0xbcd6f0) },
        uOpacity: { value: i === 1 || i === 2 ? 0.24 : 0.16 },
        uSeed: { value: 10.2 + i * 2.9 },
      },
      vertexShader: LightShaftShader.vertexShader,
      fragmentShader: LightShaftShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    shaftMaterials.push(mat);

    const mesh = new THREE.Mesh(crossGeo, mat);
    mesh.position.set(0.0, 9.2, crossZs[i]);
    mesh.rotation.z = 0.0; // Strictly vertical to eliminate any angled plane edge
    mesh.renderOrder = 2;
    group.add(mesh);
  }

  // =========================================================================
  // 2. FAINT LOW-LYING MIST VEILS DRIFTING ABOVE THE FLOODED FLOOR
  // =========================================================================
  const mistMaterials: THREE.ShaderMaterial[] = [];
  const lowMistGeo = new THREE.PlaneGeometry(20.0, 26.0);
  const mistLayers: Array<{ y: number; opacity: number; seed: number }> = [
    { y: 0.42, opacity: 0.085, seed: 2.3 },
    { y: 1.25, opacity: 0.06, seed: 7.8 },
  ];

  for (const layer of mistLayers) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0x88a2bd) },
        uOpacity: { value: layer.opacity },
        uSeed: { value: layer.seed },
      },
      vertexShader: LowMistShader.vertexShader,
      fragmentShader: LowMistShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    mistMaterials.push(mat);

    const mesh = new THREE.Mesh(lowMistGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, layer.y, -0.5);
    mesh.renderOrder = 3;
    group.add(mesh);
  }

  // =========================================================================
  // 3. FLOATING MICRO-MIST / DUST MOTES INSIDE THE SKYLIGHT SHAFT
  // =========================================================================
  const moteCount = 420;
  const positions = new Float32Array(moteCount * 3);
  const scales = new Float32Array(moteCount);
  const phases = new Float32Array(moteCount);
  const speeds = new Float32Array(moteCount);

  // Deterministic pseudo-random distribution
  let s = 1337;
  const rand = (): number => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  for (let i = 0; i < moteCount; i++) {
    positions[i * 3] = (rand() - 0.5) * 6.4;
    positions[i * 3 + 1] = 0.6 + rand() * 15.6;
    positions[i * 3 + 2] = (rand() - 0.5) * 22.0;

    scales[i] = 0.45 + rand() * 1.15;
    phases[i] = rand() * Math.PI * 2;
    speeds[i] = 0.55 + rand() * 0.9;
  }

  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  moteGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  moteGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const moteMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
    },
    vertexShader: MoteShader.vertexShader,
    fragmentShader: MoteShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const motes = new THREE.Points(moteGeo, moteMat);
  motes.name = 'SkylightMistMotes';
  motes.renderOrder = 4;
  group.add(motes);

  return {
    group,
    update(elapsedTime: number) {
      for (const mat of shaftMaterials) {
        mat.uniforms['uTime'].value = elapsedTime;
      }
      for (const mat of mistMaterials) {
        mat.uniforms['uTime'].value = elapsedTime;
      }
      moteMat.uniforms['uTime'].value = elapsedTime;
    },
  };
}
