import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { WATER_Y } from './architecture.ts';

export interface FloodedFloorResult {
  mesh: Reflector;
  update: (elapsedTime: number) => void;
}

const WaterReflectorShader = {
  name: 'FloodedAtriumWaterShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uNormalMap: { value: null },
    uTime: { value: 0 },
    uFogColor: { value: new THREE.Color(0x0a0d12) },
    uFogDensity: { value: 0.022 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorldPos;

    #include <common>
    #include <logdepthbuf_pars_vertex>

    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPosition.xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPosition;
      #include <logdepthbuf_vertex>
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform sampler2D uNormalMap;
    uniform float uTime;
    uniform vec3 uFogColor;
    uniform float uFogDensity;

    varying vec4 vUv;
    varying vec3 vWorldPos;

    #include <common>
    #include <logdepthbuf_pars_fragment>

    void main() {
      #include <logdepthbuf_fragment>

      vec2 p = vWorldPos.xz;

      // Dual counter-drifting subtle ambient water ripples
      vec2 uv1 = p * 0.085 + vec2(uTime * 0.009, uTime * 0.006);
      vec2 uv2 = p * 0.165 + vec2(-uTime * 0.007, uTime * 0.011);
      vec3 n1 = texture2D(uNormalMap, uv1).rgb * 2.0 - 1.0;
      vec3 n2 = texture2D(uNormalMap, uv2).rgb * 2.0 - 1.0;

      // Ultra-subtle concentric micro-ripples around the raised stone dais
      float distCenter = length(p);
      float ringWave = sin(distCenter * 3.8 - uTime * 0.95) * exp(-max(0.0, distCenter - 3.2) * 0.20);
      vec2 radialDir = p / max(distCenter, 0.001);

      vec2 rippleXZ = (n1.xy * 0.65 + n2.xy * 0.45) * 0.092 + radialDir * ringWave * 0.018;
      vec3 waterNormal = normalize(vec3(rippleXZ.x, 1.0, rippleXZ.y));

      // Perturbed planar reflection lookup (clamped cleanly inside viewport bounds)
      vec2 baseProj = vUv.xy / max(vUv.w, 0.0001);
      vec2 reflUv = clamp(baseProj + waterNormal.xz * 0.17, 0.002, 0.998);
      vec3 reflection = max(texture2D(tDiffuse, reflUv).rgb, vec3(0.0));

      // View angle & physical Schlick Fresnel for dark glassy water
      vec3 viewVec = cameraPosition - vWorldPos;
      float viewDist = length(viewVec);
      vec3 viewDir = viewVec / max(viewDist, 0.0001);
      float NdotV = clamp(dot(waterNormal, viewDir), 0.0, 0.9999);
      float fresnel = 0.08 + 0.92 * pow(max(1.0 - NdotV, 0.0001), 3.6);

      // Deep dark shallow-water body tint (slightly cool slate-obsidian)
      vec3 deepWaterColor = vec3(0.014, 0.020, 0.028);

      // Subtle contact darkening near dais edges & side walls (wet meniscus AO)
      vec2 daisDist = abs(p) - vec2(3.32, 3.32);
      float dDais = length(max(daisDist, 0.0));
      float daisAO = smoothstep(0.0, 0.9, dDais) * 0.32 + 0.68;

      float wallX = smoothstep(11.65, 10.4, abs(p.x));
      float wallZ = smoothstep(15.65, 14.4, abs(p.y));
      float wallAO = mix(0.62, 1.0, wallX * wallZ);

      // Combine dark shallow basin tint with tinted reflection
      float reflStrength = mix(0.54, 0.95, fresnel) * daisAO * wallAO;
      vec3 waterCol = mix(deepWaterColor, reflection * color, reflStrength);

      // Faint cool skylight specular glint across subtle ripples in central nave
      vec3 skyDir = normalize(vec3(-p.x * 0.06, 1.0, -p.y * 0.025));
      vec3 halfVec = normalize(skyDir + viewDir);
      float spec = pow(max(dot(waterNormal, halfVec), 0.0001), 72.0);
      float slotMask = smoothstep(5.4, 0.8, abs(p.x)) * smoothstep(14.6, 8.5, abs(p.y));
      waterCol += vec3(0.52, 0.66, 0.82) * spec * slotMask * 0.72;

      // Exponential squared atmospheric fog matching scene.fog
      float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDist * viewDist);
      waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

      // Slightly translucent at steep downward angles so submerged stone floor softly reads
      float alpha = mix(0.76, 0.98, fresnel);
      gl_FragColor = vec4(waterCol, alpha);

      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

export function createFloodedFloor(
  waterNormalMap: THREE.CanvasTexture,
  fogColor: THREE.Color,
  fogDensity: number
): FloodedFloorResult {
  const geo = new THREE.PlaneGeometry(27.2, 35.0);

  const reflector = new Reflector(geo, {
    color: 0xb6c4d2, // Dark obsidian-slate reflection tint preserving crisp skylight & architecture reflections
    textureWidth: 768,
    textureHeight: 768,
    clipBias: 0.003,
    multisample: 2,
    shader: WaterReflectorShader,
  });

  reflector.name = 'FloodedReflectiveFloor';
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = WATER_Y;

  const mat = reflector.material as THREE.ShaderMaterial;
  mat.transparent = true;
  mat.depthWrite = true;
  mat.uniforms['uNormalMap'].value = waterNormalMap;
  mat.uniforms['uFogColor'].value = fogColor.clone();
  mat.uniforms['uFogDensity'].value = fogDensity;

  return {
    mesh: reflector,
    update(elapsedTime: number) {
      mat.uniforms['uTime'].value = elapsedTime;
    },
  };
}
