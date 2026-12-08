import * as THREE from 'three';

export const FOG_COLOR = new THREE.Color(0x8396a2);
export const FOG_DENSITY = 0.0112;
// Overcast dawn sun breaking low over the ESE sea horizon
export const DAWN_SUN_DIR = new THREE.Vector3(0.8, 0.32, 0.5).normalize();

export interface SkySystem {
  skyMesh: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  update: (elapsed: number, cameraPos: THREE.Vector3) => void;
}

function createSkyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: DAWN_SUN_DIR.clone() },
      uZenithColor: { value: new THREE.Color(0x37495b) },
      uMidColor: { value: new THREE.Color(0x6b7e8d) },
      uHorizonColor: { value: FOG_COLOR.clone() },
      uDawnGlowColor: { value: new THREE.Color(0xdec7b4) },
      uCloudDark: { value: new THREE.Color(0x4c5d6d) },
      uCloudLight: { value: new THREE.Color(0xc2ced6) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uDawnGlowColor;
      uniform vec3 uCloudDark;
      uniform vec3 uCloudLight;

      varying vec3 vWorldDir;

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
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = rot * p * 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);

        // Smooth overcast dawn sky gradient
        vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.3, elev));
        sky = mix(sky, uZenithColor, smoothstep(0.24, 0.88, elev));

        // Soft diffused dawn break along the eastern horizon (subtle muted apricot-silver)
        float sunAlign = max(dot(dir, normalize(uSunDir)), 0.0);
        float horizonBand = exp(-elev * 5.2);
        float dawnSpread = pow(sunAlign, 2.4) * 0.6 + pow(sunAlign, 14.0) * 0.4;
        sky = mix(sky, uDawnGlowColor, clamp(dawnSpread * horizonBand * 1.15, 0.0, 0.72));

        // Layered Scottish overcast stratus cloud deck drifting slowly inland
        if (dir.y > 0.01) {
          vec2 cloudUV = dir.xz / (dir.y + 0.24);
          vec2 drift = vec2(-0.011, -0.008) * uTime;
          float c1 = fbm(cloudUV * 1.15 + drift);
          float c2 = fbm(cloudUV * 2.4 - drift * 1.35 + vec2(3.7, 1.9));
          float cloudDensity = smoothstep(0.3, 0.78, c1 * 0.68 + c2 * 0.32);

          float rim = pow(sunAlign, 2.0) * (1.0 - c1 * 0.6);
          vec3 cloudCol = mix(uCloudDark, uCloudLight, c2 * 0.76 + 0.18);
          cloudCol = mix(cloudCol, uDawnGlowColor * 1.08, rim * 0.55);

          float horizonFade = smoothstep(0.01, 0.16, elev);
          sky = mix(sky, cloudCol, cloudDensity * 0.72 * horizonFade);
        }

        // Seamless haze skirt locking into scene.fog
        float hazeBlend = 1.0 - smoothstep(-0.02, 0.12, dir.y);
        sky = mix(sky, uHorizonColor, hazeBlend * 0.92);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

export function createSkyAndLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): SkySystem {
  scene.fog = new THREE.FogExp2(FOG_COLOR.getHex(), FOG_DENSITY);
  scene.background = FOG_COLOR.clone();

  const skyGeo = new THREE.SphereGeometry(320, 32, 20);
  const skyMat = createSkyMaterial();
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  // Build PMREM environment map from the dawn sky for authentic overcast water/rock reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), createSkyMaterial());
  envScene.add(envSky);
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.85;
  pmrem.dispose();
  envSky.geometry.dispose();
  (envSky.material as THREE.Material).dispose();

  // Luminous cool overcast sky hemisphere ambient fill
  const hemi = new THREE.HemisphereLight(0xa6bccb, 0x2e392c, 1.38);
  scene.add(hemi);

  // Soft diffused overcast dawn key light breaking through low sea clouds
  const sunLight = new THREE.DirectionalLight(0xedd5c1, 1.85);
  sunLight.position.copy(DAWN_SUN_DIR).multiplyScalar(95);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 18;
  sunLight.shadow.camera.far = 185;
  const d = 50;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.045;
  scene.add(sunLight);

  // Cool sky-bounce fill from NW to keep shaded cliff crevices sculpted and legible
  const fillLight = new THREE.DirectionalLight(0x7895ae, 0.62);
  fillLight.position.set(-55, 32, -30);
  scene.add(fillLight);

  return {
    skyMesh,
    sunLight,
    update(elapsed: number, cameraPos: THREE.Vector3) {
      skyMat.uniforms.uTime.value = elapsed;
      skyMesh.position.copy(cameraPos);
    },
  };
}
