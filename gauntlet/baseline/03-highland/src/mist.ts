import * as THREE from 'three';
import { createRng } from './noise.ts';
import { DAWN_SUN_DIR, FOG_COLOR, FOG_DENSITY } from './sky.ts';
import { WIND_DIR } from './terrain.ts';
import type { SceneTextures } from './textures.ts';

export interface AtmosphereSystem {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

export function createRollingSeaMist(textures: SceneTextures): AtmosphereSystem {
  const group = new THREE.Group();
  group.name = 'RollingSeaMistAndBirds';

  const rng = createRng(808421);

  // 1. Rolling sea mist (haar) rendered in 1 InstancedMesh draw call
  interface MistSpec {
    x: number;
    y: number;
    z: number;
    scaleX: number;
    scaleY: number;
    phase: number;
    speed: number;
    opacity: number;
    driftSpan: number;
  }

  const mistSpecs: MistSpec[] = [];

  // Layer 1: Low sea-skimming mist drifting inward over the cove water, jetty, & rocky shoreline
  for (let i = 0; i < 32; i++) {
    mistSpecs.push({
      x: -8 + rng() * 54,
      y: 1.4 + rng() * 3.0,
      z: -4 + rng() * 36,
      scaleX: 15 + rng() * 11,
      scaleY: 6.5 + rng() * 4.5,
      phase: rng(),
      speed: 0.015 + rng() * 0.011,
      opacity: 0.25 + rng() * 0.14,
      driftSpan: 22 + rng() * 14,
    });
  }

  // Layer 2: Mid-height cliff veils curling along the north & east basalt cliffs and sea stack
  for (let i = 0; i < 24; i++) {
    const eastSide = i % 3 === 0;
    const x = eastSide ? 16 + rng() * 36 : -34 + rng() * 72;
    const z = eastSide ? -14 + rng() * 36 : -36 + rng() * 28;
    mistSpecs.push({
      x,
      y: 5.0 + rng() * 8.0,
      z,
      scaleX: 20 + rng() * 14,
      scaleY: 9.5 + rng() * 6.0,
      phase: rng(),
      speed: 0.011 + rng() * 0.009,
      opacity: 0.24 + rng() * 0.14,
      driftSpan: 26 + rng() * 16,
    });
  }

  // Layer 3: High distant highland ridge haar
  for (let i = 0; i < 14; i++) {
    mistSpecs.push({
      x: -44 + rng() * 96,
      y: 11.5 + rng() * 8.5,
      z: -48 + rng() * 24,
      scaleX: 28 + rng() * 20,
      scaleY: 13 + rng() * 7.5,
      phase: rng(),
      speed: 0.009 + rng() * 0.008,
      opacity: 0.22 + rng() * 0.12,
      driftSpan: 32 + rng() * 18,
    });
  }

  const count = mistSpecs.length;
  const basePlane = new THREE.PlaneGeometry(1, 1, 1, 1);

  const origins = new Float32Array(count * 3);
  const scales = new Float32Array(count * 2);
  const params = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const s = mistSpecs[i];
    origins[i * 3] = s.x;
    origins[i * 3 + 1] = s.y;
    origins[i * 3 + 2] = s.z;
    scales[i * 2] = s.scaleX;
    scales[i * 2 + 1] = s.scaleY;
    params[i * 4] = s.phase;
    params[i * 4 + 1] = s.speed;
    params[i * 4 + 2] = s.opacity;
    params[i * 4 + 3] = s.driftSpan;
  }

  basePlane.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  basePlane.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 2));
  basePlane.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));

  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uMistMap: { value: textures.mistTexture },
      uWindDir: { value: WIND_DIR.clone() },
      uMistColor: { value: new THREE.Color(0xc5d1d8) },
      uDawnTint: { value: new THREE.Color(0xe6d3c4) },
      uSunDir: { value: DAWN_SUN_DIR.clone() },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOrigin;
      attribute vec2 aScale;
      attribute vec4 aParams;

      uniform float uTime;
      uniform vec2 uWindDir;

      varying vec2 vUv;
      varying float vAlpha;
      varying float vPhase;
      varying vec3 vWorldPos;

      void main() {
        float phase = aParams.x;
        float speed = aParams.y;
        float maxOpacity = aParams.z;
        float driftSpan = aParams.w;

        // Seamless cyclic rolling drift along the coastal breeze
        float cycle = fract(phase + uTime * speed);
        float driftOffset = (cycle - 0.5) * driftSpan;

        vec3 center = aOrigin;
        center.x += uWindDir.x * driftOffset;
        center.z += uWindDir.y * driftOffset;
        // Subtle vertical rolling undulation
        center.y += sin(uTime * 0.35 + phase * 18.0) * 0.45;

        // Cylindrical/upright-biased camera-facing billboard so horizontal mist sheets stay level
        vec3 toCam = cameraPosition - center;
        float camDist = length(toCam);
        vec3 camRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
        vec3 camUp = normalize(mix(vec3(0.0, 1.0, 0.0), vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), 0.42));

        vec3 worldPos = center
          + camRight * (position.x * aScale.x)
          + camUp * (position.y * aScale.y);

        // Smooth lifecycle fade + close-camera fade so orbiting through mist is silky smooth
        float lifeFade = sin(cycle * 3.14159265);
        lifeFade = pow(max(lifeFade, 0.0), 1.35);
        float nearFade = smoothstep(5.5, 15.0, camDist);

        vUv = uv;
        vPhase = phase;
        vAlpha = maxOpacity * lifeFade * nearFade;
        vWorldPos = worldPos;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMistMap;
      uniform vec3 uMistColor;
      uniform vec3 uDawnTint;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vAlpha;
      varying float vPhase;
      varying vec3 vWorldPos;

      void main() {
        // Dual scrolling samples create slow internal churning wisps
        vec2 uv1 = vUv;
        vec2 uv2 = (vUv - 0.5) * 0.88 + 0.5 + vec2(sin(uTime * 0.06 + vPhase * 6.28) * 0.07, cos(uTime * 0.05 + vPhase * 4.0) * 0.05);

        float m1 = texture2D(uMistMap, uv1).a;
        float m2 = texture2D(uMistMap, clamp(uv2, 0.0, 1.0)).a;
        float edgeMask = smoothstep(0.5, 0.12, length(vUv - 0.5));
        float wisp = m1 * (0.68 + 0.45 * m2) * edgeMask;

        // Soft vertical feathering near water surface so mist never slices sharply into the sea
        float waterSoft = smoothstep(-0.1, 1.2, vWorldPos.y);
        float alpha = wisp * vAlpha * waterSoft;
        if (alpha < 0.004) discard;

        // Subtle forward-scattering dawn tint toward the ENE horizon
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float sunScatter = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0);
        vec3 col = mix(uMistColor, uDawnTint, sunScatter * 0.42);

        // Blend softly with distance fog
        float camDist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
        col = mix(col, uFogColor, clamp(fogFactor * 0.75, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mistMesh = new THREE.InstancedMesh(basePlane, mistMat, count);
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 4;

  // Identity matrices since positioning is handled cleanly in the vertex shader
  const identity = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    mistMesh.setMatrixAt(i, identity);
  }
  mistMesh.instanceMatrix.needsUpdate = true;
  group.add(mistMesh);

  // 2. Distant circling Scottish coastal gulls (subtle serene wildlife silhouettes)
  const birdCount = 6;
  const birdGeo = new THREE.BufferGeometry();
  // Clean twin swept gull wings + slender body
  const birdVerts = new Float32Array([
    // Left inner wing
    0, 0, 0.12, -0.34, 0.07, -0.02, 0, 0, -0.14,
    // Left outer wing
    -0.34, 0.07, -0.02, -0.72, -0.02, -0.12, -0.32, 0.04, -0.12,
    // Right inner wing
    0, 0, 0.12, 0, 0, -0.14, 0.34, 0.07, -0.02,
    // Right outer wing
    0.34, 0.07, -0.02, 0.32, 0.04, -0.12, 0.72, -0.02, -0.12,
  ]);
  birdGeo.setAttribute('position', new THREE.BufferAttribute(birdVerts, 3));
  birdGeo.computeVertexNormals();

  const birdMat = new THREE.MeshStandardMaterial({
    color: 0xd4dbe0,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });

  interface BirdOrbit {
    cx: number;
    cz: number;
    radiusX: number;
    radiusZ: number;
    altitude: number;
    speed: number;
    phase: number;
    scale: number;
  }

  const birds: BirdOrbit[] = [];
  for (let i = 0; i < birdCount; i++) {
    birds.push({
      cx: 12 + (rng() - 0.5) * 18,
      cz: 2 + (rng() - 0.5) * 20,
      radiusX: 11 + rng() * 14,
      radiusZ: 9 + rng() * 12,
      altitude: 15.5 + rng() * 9.5,
      speed: (0.12 + rng() * 0.08) * (i % 2 === 0 ? 1 : -1),
      phase: rng() * Math.PI * 2,
      scale: 0.75 + rng() * 0.45,
    });
  }

  const birdInst = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
  const birdDummy = new THREE.Object3D();
  group.add(birdInst);

  return {
    group,
    update(elapsed: number) {
      mistMat.uniforms.uTime.value = elapsed;

      for (let i = 0; i < birdCount; i++) {
        const b = birds[i];
        const a = b.phase + elapsed * b.speed;
        const x = b.cx + Math.cos(a) * b.radiusX;
        const z = b.cz + Math.sin(a) * b.radiusZ;
        const y = b.altitude + Math.sin(elapsed * 0.7 + b.phase) * 1.1;

        const vx = -Math.sin(a) * b.radiusX * b.speed;
        const vz = Math.cos(a) * b.radiusZ * b.speed;
        const heading = Math.atan2(vx, vz);
        const bank = (b.speed > 0 ? -0.22 : 0.22) + Math.sin(elapsed * 1.4 + b.phase) * 0.06;
        // Subtle gliding wing dihedral flex
        const flap = 1.0 + Math.sin(elapsed * 5.2 + b.phase * 3.0) * 0.24;

        birdDummy.position.set(x, y, z);
        birdDummy.rotation.set(0, heading, bank);
        birdDummy.scale.set(b.scale, b.scale * flap, b.scale);
        birdDummy.updateMatrix();
        birdInst.setMatrixAt(i, birdDummy.matrix);
      }
      birdInst.instanceMatrix.needsUpdate = true;
    },
  };
}
