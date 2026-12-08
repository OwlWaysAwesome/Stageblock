import * as THREE from 'three';
import { DAWN_SUN_DIR, FOG_COLOR, FOG_DENSITY } from './sky.ts';
import { getTerrainHeight, WATER_LEVEL } from './terrain.ts';

export interface WaterSystem {
  mesh: THREE.Mesh;
  update: (elapsed: number, lanternIntensity: number) => void;
}

export function createSeaCoveWater(lanternWorldPos: THREE.Vector3): WaterSystem {
  const segs = 160;
  const geom = new THREE.PlaneGeometry(2, 2, segs, segs);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const depths = new Float32Array(count);

  // Non-uniform grid warp: dense resolution in the cove/jetty area, stretching out to 260m horizon
  const centerX = 12;
  const centerZ = 14;
  const extent = 260;

  for (let i = 0; i < count; i++) {
    const ux = pos.getX(i); // [-1, 1]
    const uz = pos.getZ(i); // [-1, 1]

    const wx = centerX + Math.sign(ux) * Math.pow(Math.abs(ux), 1.58) * extent;
    const wz = centerZ + Math.sign(uz) * Math.pow(Math.abs(uz), 1.58) * extent;

    pos.setXYZ(i, wx, WATER_LEVEL, wz);

    // Sample seabed height inside terrain bounds; deeper open sea beyond
    const terrainH =
      Math.abs(wx) < 88 && Math.abs(wz) < 88 ? getTerrainHeight(wx, wz) : -6.5;
    depths[i] = Math.max(0, WATER_LEVEL - terrainH);
  }

  geom.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geom.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: DAWN_SUN_DIR.clone() },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
      uDeepColor: { value: new THREE.Color(0x0b171e) },
      uShallowColor: { value: new THREE.Color(0x1b3339) },
      uSkyReflectColor: { value: new THREE.Color(0x748999) },
      uDawnReflectColor: { value: new THREE.Color(0xdcc6b4) },
      uFoamColor: { value: new THREE.Color(0xcbd5da) },
      uLanternPos: { value: lanternWorldPos.clone() },
      uLanternColor: { value: new THREE.Color(0xffae58) },
      uLanternIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aDepth;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vWaveCrest;

      void main() {
        vec3 p = position;

        // Smooth wave shoaling: dampen vertical heave right at the shoreline
        float shoal = smoothstep(0.0, 2.2, aDepth);

        // Layered wind swells rolling inward from SE into the cove
        float w1 = sin(dot(p.xz, vec2(-0.24, -0.19)) + uTime * 1.15) * 0.13;
        float w2 = sin(dot(p.xz, vec2(-0.14, -0.36)) + uTime * 1.48 + 1.2) * 0.085;
        float w3 = sin(dot(p.xz, vec2(0.28, -0.22)) + uTime * 1.85 + 2.7) * 0.045;
        float w4 = sin(dot(p.xz, vec2(-0.55, -0.42)) + uTime * 2.4 + 0.5) * 0.025;

        float heave = (w1 + w2 + w3 + w4) * (0.18 + 0.82 * shoal);
        p.y += heave;

        vDepth = aDepth;
        vWaveCrest = heave;
        vec4 worldPos = modelMatrix * vec4(p, 1.0);
        vWorldPos = worldPos.xyz;

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uDawnReflectColor;
      uniform vec3 uFoamColor;
      uniform vec3 uLanternPos;
      uniform vec3 uLanternColor;
      uniform float uLanternIntensity;

      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vWaveCrest;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      // Multi-octave procedural wind-ripple height for analytic finite-difference normals
      float waveField(vec2 p, float t) {
        float h = 0.0;
        // Swells
        h += sin(dot(p, vec2(-0.24, -0.19)) + t * 1.15) * 0.14;
        h += sin(dot(p, vec2(-0.14, -0.36)) + t * 1.48 + 1.2) * 0.095;
        h += sin(dot(p, vec2(0.28, -0.22)) + t * 1.85 + 2.7) * 0.055;
        // Medium wind chop
        h += sin(dot(p, vec2(-0.78, -0.58)) + t * 2.55) * 0.032;
        h += sin(dot(p, vec2(-0.42, -0.94)) + t * 2.95 + 1.7) * 0.026;
        // Fine wind-driven capillary ripples
        vec2 windUV1 = p * 0.85 + vec2(0.45, 0.36) * t;
        vec2 windUV2 = p * 1.95 + vec2(-0.32, 0.58) * t;
        h += (noise(windUV1) - 0.5) * 0.075;
        h += (noise(windUV2) - 0.5) * 0.036;
        return h;
      }

      void main() {
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 V = toCam / max(camDist, 0.0001);

        // Dampen micro-ripple contrast subtly with distance to avoid distant aliasing shimmer
        float rippleFade = 1.0 - smoothstep(45.0, 165.0, camDist);
        float eps = mix(0.18, 0.09, rippleFade);
        float hC = waveField(vWorldPos.xz, uTime);
        float hX = waveField(vWorldPos.xz + vec2(eps, 0.0), uTime);
        float hZ = waveField(vWorldPos.xz + vec2(0.0, eps), uTime);

        vec3 N = normalize(vec3(
          (hC - hX) / eps * (0.55 + 0.55 * rippleFade),
          1.0,
          (hC - hZ) / eps * (0.55 + 0.55 * rippleFade)
        ));

        // Base dark Scottish sea color transitioning with depth
        float shallowT = exp(-vDepth * 0.85);
        vec3 waterBody = mix(uDeepColor, uShallowColor, shallowT * 0.85);

        // Schlick Fresnel reflection of overcast dawn sky
        float NdotV = max(dot(N, V), 0.0);
        float fresnel = 0.03 + 0.92 * pow(1.0 - NdotV, 4.4);

        vec3 R = reflect(-V, N);
        float sunReflect = max(dot(R, normalize(uSunDir)), 0.0);
        float horizonT = 1.0 - clamp(R.y * 2.4, 0.0, 1.0);
        vec3 skyRefl = mix(uSkyReflectColor * 0.72, uFogColor * 0.98, horizonT);
        skyRefl = mix(skyRefl, uDawnReflectColor, pow(sunReflect, 4.0) * 0.55 * horizonT);

        // Subtle diffused overcast dawn specular shimmer across wind ripples
        vec3 H = normalize(normalize(uSunDir) + V);
        float specBroad = pow(max(dot(N, H), 0.0), 34.0) * 0.24;
        float specTight = pow(max(dot(N, H), 0.0), 180.0) * 0.42 * rippleFade;
        vec3 sunSpec = uDawnReflectColor * (specBroad + specTight);

        // Warm shimmering reflection pool from the jetty storm lantern
        vec3 toLantern = uLanternPos - vWorldPos;
        float lanternDist = length(toLantern);
        vec3 L = toLantern / max(lanternDist, 0.001);
        vec3 Hl = normalize(L + V);
        float lanternAtten = 1.0 / (1.0 + lanternDist * lanternDist * 0.095);
        float lanternSpec = pow(max(dot(N, Hl), 0.0), 42.0) * 1.15 + pow(max(dot(N, Hl), 0.0), 150.0) * 1.65;
        float lanternDiffuse = max(dot(N, L), 0.0) * 0.14;
        vec3 lanternGlow = uLanternColor * (lanternSpec + lanternDiffuse) * lanternAtten * uLanternIntensity;

        // Combine dark body + Fresnel sky reflection + speculars
        vec3 color = mix(waterBody, skyRefl, clamp(fresnel * 0.88, 0.0, 0.92));
        color += sunSpec + lanternGlow;

        // Delicate, lacy, broken shoreline sea-foam (never a solid ribbon)
        float fLarge = noise(vWorldPos.xz * 1.2 + vec2(uTime * 0.18, -uTime * 0.14));
        float fMed = noise(vWorldPos.xz * 3.4 - vec2(uTime * 0.36, uTime * 0.28));
        float fFine = noise(vWorldPos.xz * 8.2 + vec2(uTime * 0.55, -uTime * 0.48));
        float lacyPattern = fLarge * 0.45 + fMed * 0.35 + fFine * 0.2;

        float wetEdgeFade = smoothstep(0.01, 0.14, vDepth);
        float wavePush = sin(vDepth * 7.5 - uTime * 2.1 + fLarge * 4.5) * 0.5 + 0.5;
        float nearShore = (1.0 - smoothstep(0.08, 0.65, vDepth - vWaveCrest * 0.9)) * wetEdgeFade;

        // Broken frothy edge + thin secondary retreating foam lace
        float edgeFroth = smoothstep(0.52, 0.82, nearShore * (0.45 + lacyPattern * 0.95));
        float retreatLace = smoothstep(0.68, 0.86, nearShore * wavePush * (0.4 + fFine * 0.9)) * 0.55;
        float chopFoam = smoothstep(0.155, 0.22, vWaveCrest + (fMed - 0.5) * 0.05) * 0.18 * rippleFade;
        float totalFoam = clamp((edgeFroth + retreatLace) * 0.48 + chopFoam, 0.0, 0.58);
        color = mix(color, uFoamColor, totalFoam);

        // Soft translucent feathering right at the waterline so shore edge blends into wet rock
        float alpha = clamp(smoothstep(0.0, 0.22, vDepth) * 0.96 + totalFoam * 0.35, 0.0, 0.985);

        // Match Three.js FogExp2 seamlessly
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(color, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geom, material);
  mesh.name = 'CoveWater';
  mesh.renderOrder = 1;

  return {
    mesh,
    update(elapsed: number, lanternIntensity: number) {
      material.uniforms.uTime.value = elapsed;
      material.uniforms.uLanternIntensity.value = lanternIntensity;
    },
  };
}
