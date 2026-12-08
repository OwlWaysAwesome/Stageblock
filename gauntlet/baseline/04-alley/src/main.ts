import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { AlleyArchitecture } from './alleyGeometry';
import { getSmoothAlleyElevation } from './alleyLayout';
import { AtmosphereSystem } from './atmosphere';
import { LanternSystem } from './lanterns';
import { PuddleSystem } from './puddles';
import { createSoftGlowTexture } from './textures';

const container = document.getElementById('app') ?? document.body;

const FOG_COLOR = new THREE.Color(0x080e1a);
const FOG_DENSITY = 0.029;

const scene = new THREE.Scene();
scene.background = FOG_COLOR.clone();
scene.fog = new THREE.FogExp2(FOG_COLOR.getHex(), FOG_DENSITY);

const camera = new THREE.PerspectiveCamera(
  48,
  window.innerWidth / window.innerHeight,
  0.1,
  160
);
const DEFAULT_CAM_POS = new THREE.Vector3(0.24, 3.65, 7.15);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.0, 1.72, -2.4);
camera.position.copy(DEFAULT_CAM_POS);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
container.appendChild(renderer.domElement);

// Keep renderer exposed on window.__BENCH_RENDERER__ for automated FPS/draw-call benchmark capture.
(window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer }).__BENCH_RENDERER__ = renderer;

// Procedural night-alley PMREM environment map for crisp wet specular reflections
scene.environment = AtmosphereSystem.createNightEnvironment(renderer);
scene.environmentIntensity = 0.58;

// Ambient midnight moonlight & subtle warm ground bounce
const hemiLight = new THREE.HemisphereLight(0x3a5b94, 0x261811, 0.88);
scene.add(hemiLight);

const moonLight = new THREE.DirectionalLight(0x6c96db, 1.12);
moonLight.position.set(-5.5, 16.5, 4.5);
moonLight.target.position.set(0, 1.0, -6.0);
moonLight.castShadow = true;
moonLight.shadow.mapSize.set(1024, 1024);
moonLight.shadow.camera.near = 2.0;
moonLight.shadow.camera.far = 42.0;
moonLight.shadow.camera.left = -12;
moonLight.shadow.camera.right = 12;
moonLight.shadow.camera.top = 18;
moonLight.shadow.camera.bottom = -18;
moonLight.shadow.bias = -0.0005;
scene.add(moonLight);
scene.add(moonLight.target);

// Shared radial glow texture for lantern halos and distant neon mist
const softGlowTex = createSoftGlowTexture();

// Build modular scene systems
const architecture = new AlleyArchitecture(softGlowTex);
scene.add(architecture.group);

const lanterns = new LanternSystem(softGlowTex);
scene.add(lanterns.group);

const puddles = new PuddleSystem(FOG_COLOR, FOG_DENSITY);
scene.add(puddles.group);

const atmosphere = new AtmosphereSystem();
scene.add(atmosphere.group);

// Smooth OrbitControls
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(DEFAULT_CAM_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.rotateSpeed = 0.75;
controls.panSpeed = 0.75;
controls.zoomSpeed = 0.85;
controls.minDistance = 2.0;
controls.maxDistance = 24.0;
controls.minPolarAngle = 0.14;
controls.maxPolarAngle = Math.PI * 0.52;
controls.update();

// Convenient 'R' shortcut to reset view to the hero alleyway framing
window.addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'r' || e.key === 'R') {
    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_CAM_TARGET);
    controls.update();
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

  const delta = clock.getDelta();
  const elapsed = clock.getElapsedTime();

  controls.update();

  // Keep camera above the descending cobbled steps and out of flanking timber storefronts
  const groundY = getSmoothAlleyElevation(camera.position.z);
  const minCamY = groundY + 0.42;
  if (camera.position.y < minCamY) {
    camera.position.y = minCamY;
  }
  const roofClearanceY = groundY + 7.4;
  if (camera.position.y < roofClearanceY && camera.position.z > -20.5 && camera.position.z < 10.5) {
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -1.72, 1.72);
  }
  controls.target.x = THREE.MathUtils.clamp(controls.target.x, -1.8, 1.8);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, -21.0, 9.5);

  architecture.update(elapsed);
  lanterns.update(elapsed);
  atmosphere.update(elapsed, delta);

  // Render crisp planar puddle reflections before main frame
  puddles.updateReflections(renderer, scene, camera, elapsed);

  renderer.render(scene, camera);
}

animate();
