import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import { mulberry32 } from './geomUtils';

export interface SeaMistHandle {
  mesh: THREE.InstancedMesh;
  update(elapsed: number): void;
  dispose(): void;
}

/**
 * Creates gentle animated rolling sea mist drifting softly over the cove water
 * and curling around the rocky cliff base and jetty pilings.
 * Rendered as a single InstancedMesh draw call, tagged `role: 'atmosphere'`
 * so GTAO and spatial audits ignore it cleanly.
 */
export function createRollingSeaMist(sunDirection: THREE.Vector3): SeaMistHandle {
  const rand = mulberry32(5509);
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  geometry.rotateX(-Math.PI / 2);

  const count = 20;
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seeds[i] = rand() * 100.0;
  }
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));

  const material = new THREE.ShaderMaterial({
    name: 'highland_sea_mist_shader',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uMistColor: { value: new THREE.Color('#b6c5cf') },
        uDawnTint: { value: new THREE.Color('#dfcfc2') },
        uSunDir: { value: sunDirection.clone().normalize() },
      },
    ]),
    vertexShader: /* glsl */ `
      attribute float aSeed;

      uniform float uTime;

      varying vec2 vUv;
      varying float vSeed;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      #include <common>
      #include <fog_pars_vertex>

      void main() {
        vUv = uv;
        vSeed = aSeed;

        vec4 localPos = vec4(position, 1.0);
        vec4 instWorld = modelMatrix * instanceMatrix * localPos;

        // Subtle vertical rolling undulation of the mist banks
        float bob = sin(uTime * 0.28 + aSeed + instWorld.x * 0.08) * 0.22;
        instWorld.y += bob;

        vWorldPos = instWorld.xyz;
        mat3 instMat3 = mat3(modelMatrix * instanceMatrix);
        vWorldNormal = normalize(instMat3 * normal);

        vec4 mvPosition = viewMatrix * instWorld;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uMistColor;
      uniform vec3 uDawnTint;
      uniform vec3 uSunDir;

      varying vec2 vUv;
      varying float vSeed;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      #include <common>
      #include <fog_pars_fragment>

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
        float a = 0.5;
        mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = rot * p * 2.03 + vec2(11.3, 19.7);
          a *= 0.5;
        }
        return v / 0.9375;
      }

      void main() {
        vec2 centered = vUv * 2.0 - 1.0;
        float r2 = dot(centered, centered);
        if (r2 >= 1.0) discard;

        // Smooth radial falloff so sheet edges are completely invisible
        float radial = pow(clamp(1.0 - r2, 0.0, 1.0), 2.1);

        // Domain-warped sea mist drifting gently onshore (-X / -Z)
        vec2 drift = vec2(uTime * 0.055, uTime * 0.042);
        vec2 p = vWorldPos.xz * 0.095 + drift + vec2(vSeed * 0.37, vSeed * 0.21);
        vec2 warp = vec2(
          fbm(p * 0.8 + vec2(3.1, 7.4)),
          fbm(p * 0.8 - vec2(5.2, 2.9))
        ) - 0.5;
        float wisp = fbm(p * 1.35 + warp * 1.45);
        float density = smoothstep(0.32, 0.78, wisp);

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max(length(toCam), 0.001);
        vec3 V = toCam / camDist;

        // Fade near camera and at ultra-steep grazing angles so planes never slice visibly
        float nearFade = smoothstep(2.0, 7.5, camDist);
        float angleFade = smoothstep(0.06, 0.36, abs(dot(normalize(vWorldNormal), V)));

        // Subtle forward scatter from overcast dawn horizon
        float dawnScatter = pow(clamp(dot(-V, normalize(uSunDir)), 0.0, 1.0), 3.0) * 0.35;
        vec3 col = mix(uMistColor, uDawnTint, dawnScatter);

        float alpha = radial * density * nearFade * angleFade * 0.23;
        if (alpha < 0.004) discard;

        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
      }
    `,
  });

  const inst = new THREE.InstancedMesh(geometry, material, count);
  inst.name = 'rolling_sea_mist';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.renderOrder = 4;
  inst.frustumCulled = false;

  // Curated layered mist placements hovering over cove water, around jetty pilings, and curling along cliff feet
  const placements: Array<{ x: number; y: number; z: number; sx: number; sz: number; tiltX: number; tiltZ: number }> = [
    // Low cove water mist hugging jetty & bay
    { x: 6.5, y: 0.45, z: 11.0, sx: 22, sz: 18, tiltX: 0.02, tiltZ: -0.02 },
    { x: 1.5, y: 0.65, z: 8.5, sx: 18, sz: 16, tiltX: 0.03, tiltZ: 0.01 },
    { x: 11.0, y: 0.85, z: 16.0, sx: 28, sz: 22, tiltX: -0.02, tiltZ: 0.02 },
    { x: 16.0, y: 1.25, z: 4.5, sx: 26, sz: 22, tiltX: 0.02, tiltZ: 0.03 },
    { x: 10.5, y: 1.5, z: -2.0, sx: 24, sz: 18, tiltX: 0.04, tiltZ: -0.02 },
    // Curling up the shoreline slope & flanking the cairn headland
    { x: -3.0, y: 1.4, z: 3.5, sx: 18, sz: 15, tiltX: 0.06, tiltZ: 0.04 },
    { x: -9.5, y: 2.6, z: 2.5, sx: 20, sz: 16, tiltX: 0.08, tiltZ: -0.05 },
    { x: 2.5, y: 2.1, z: -6.5, sx: 22, sz: 18, tiltX: 0.05, tiltZ: 0.03 },
    // Mid-height sea mist rolling across outer cove & cliff shoulders
    { x: 22.0, y: 2.4, z: -6.0, sx: 30, sz: 24, tiltX: 0.03, tiltZ: -0.03 },
    { x: -12.0, y: 4.8, z: -12.0, sx: 28, sz: 22, tiltX: 0.05, tiltZ: 0.05 },
    { x: -1.5, y: 5.2, z: -16.5, sx: 30, sz: 22, tiltX: 0.04, tiltZ: -0.03 },
    { x: 14.0, y: 3.6, z: -14.0, sx: 28, sz: 22, tiltX: 0.03, tiltZ: 0.02 },
    // Distant misty sea veil softening the horizon
    { x: 26.0, y: 1.8, z: 16.0, sx: 38, sz: 30, tiltX: 0.01, tiltZ: 0.01 },
    { x: -2.0, y: 1.1, z: 24.0, sx: 34, sz: 26, tiltX: -0.01, tiltZ: 0.02 },
    { x: 24.0, y: 4.5, z: 4.0, sx: 36, sz: 28, tiltX: 0.02, tiltZ: -0.02 },
    { x: -20.0, y: 6.5, z: -4.0, sx: 28, sz: 24, tiltX: 0.04, tiltZ: 0.06 },
    { x: 7.5, y: 2.2, z: 10.5, sx: 20, sz: 18, tiltX: 0.02, tiltZ: -0.01 },
    { x: -6.0, y: 3.8, z: -9.0, sx: 22, sz: 18, tiltX: 0.04, tiltZ: 0.03 },
    { x: 18.0, y: 5.8, z: -18.0, sx: 34, sz: 26, tiltX: 0.02, tiltZ: -0.02 },
    { x: -15.0, y: 8.5, z: -20.0, sx: 36, sz: 28, tiltX: 0.03, tiltZ: 0.03 },
  ];

  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const p = placements[i];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.tiltX, rand() * Math.PI * 2, p.tiltZ);
    dummy.scale.set(p.sx, 1, p.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;

  setStagecraftMeta(inst, {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
  });

  return {
    mesh: inst,
    update(elapsed: number) {
      material.uniforms.uTime.value = elapsed;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
