import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createEnvironment } from './environment.ts';
import { createPavilion } from './pavilion.ts';
import { createOculusSunbeam } from './sunbeam.ts';

const container = document.getElementById('app') ?? document.body;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x201815);
scene.fog = new THREE.FogExp2(0xdc925e, 0.0112);

const camera = new THREE.PerspectiveCamera(
  44,
  window.innerWidth / window.innerHeight,
  0.2,
  300
);
camera.position.set(2.1, 5.2, 23.6);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Keep renderer exposed on window.__BENCH_RENDERER__ for automated FPS/draw-call benchmark capture.
(window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer }).__BENCH_RENDERER__ = renderer;

const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

// Golden-hour sun direction: low raking 17.5 deg cross-light from left-rear for sculpted flutes & radiant sky
const sunDirection = new THREE.Vector3(-0.92, 0.3, -0.24).normalize();

// 1. Golden-hour sky dome, PMREM IBL environment, plaza & Mediterranean hills
const environment = createEnvironment(renderer, sunDirection, anisotropy);
scene.add(environment.group);
scene.environment = environment.envMap;
scene.environmentIntensity = 0.52;

// 2. Monumental travertine pavilion (stepped plinth, 8 fluted columns, curved arches, ribbed dome, bronze basin)
const pavilion = createPavilion(sunDirection, anisotropy);
scene.add(pavilion.group);

// 3. Dramatic shaft of golden sunlight pouring through the central oculus onto the sunken bronze basin
const sunbeam = createOculusSunbeam(
  pavilion.oculusCenter.y,
  pavilion.oculusRadius,
  pavilion.basinWaterY
);
scene.add(sunbeam.group);

// 4. Golden-hour lighting rig (rich chiaroscuro so the oculus sunbeam & sunlit stone pop dramatically)
const sunLight = new THREE.DirectionalLight(0xffb058, 4.0);
sunLight.position.copy(sunDirection).multiplyScalar(36);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 75;
const shadowExtent = 15.5;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
sunLight.shadow.bias = -0.00045;
sunLight.shadow.normalBias = 0.025;
scene.add(sunLight);

// Cool twilight sky / warm sunlit travertine hemisphere fill for sculptural shadow depth
const hemiLight = new THREE.HemisphereLight(0x6e82b4, 0x8a5b34, 0.5);
scene.add(hemiLight);

// Subtle warm atmospheric bounce from the sunlit eastern terrace
const fillLight = new THREE.DirectionalLight(0xe4a270, 0.22);
fillLight.position.set(16, 6, 14);
scene.add(fillLight);

// 5. Smooth OrbitControls
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.rotateSpeed = 0.75;
controls.zoomSpeed = 0.85;
controls.panSpeed = 0.7;
controls.minDistance = 3.6;
controls.maxDistance = 42;
controls.maxPolarAngle = Math.PI * 0.86;
controls.target.set(0, 5.8, 0);
controls.update();

// Smooth keyboard camera presets (1: Hero, 2: Bronze Basin & Shaft, 3: Coffered Dome Look-Up, R: Reset)
interface CameraPreset {
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

const PRESETS: Record<string, CameraPreset> = {
  '1': { pos: new THREE.Vector3(2.1, 5.2, 23.6), target: new THREE.Vector3(0, 5.8, 0) },
  '2': { pos: new THREE.Vector3(0.35, 3.6, 5.4), target: new THREE.Vector3(0.35, 1.5, 0.0) },
  '3': { pos: new THREE.Vector3(-2.1, 2.1, 2.7), target: new THREE.Vector3(0, 10.8, 0) },
};

let activeTransition: CameraPreset | null = null;

controls.addEventListener('start', () => {
  activeTransition = null;
});

window.addEventListener('keydown', (e: KeyboardEvent) => {
  const key = e.key.toLowerCase();
  if (key === 'r' || key === '1') {
    activeTransition = PRESETS['1'];
  } else if (key === '2' || key === '3') {
    activeTransition = PRESETS[key];
  }
});

function handleResize(): void {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', handleResize);

const clock = new THREE.Clock();

function animate(): void {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (activeTransition) {
    const t = 1 - Math.exp(-delta * 4.5);
    camera.position.lerp(activeTransition.pos, t);
    controls.target.lerp(activeTransition.target, t);
    if (
      camera.position.distanceToSquared(activeTransition.pos) < 0.0008 &&
      controls.target.distanceToSquared(activeTransition.target) < 0.0008
    ) {
      camera.position.copy(activeTransition.pos);
      controls.target.copy(activeTransition.target);
      activeTransition = null;
    }
  }

  controls.update();
  const minCamY = Math.hypot(camera.position.x, camera.position.z) < 8.6 ? 1.55 : 0.65;
  if (camera.position.y < minCamY) {
    camera.position.y = minCamY;
  }
  environment.update(elapsed);
  pavilion.update(elapsed);
  sunbeam.update(elapsed);

  renderer.render(scene, camera);
}

animate();
