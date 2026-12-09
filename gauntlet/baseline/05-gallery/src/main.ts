import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildGalleryArchitecture } from './architecture';
import { setupGalleryLighting } from './environment';
import { buildCuratedExhibition } from './sculptures';

interface CameraPreset {
  id: string;
  label: string;
  position: THREE.Vector3;
  target: THREE.Vector3;
}

const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'overview',
    label: 'Overview',
    position: new THREE.Vector3(-1.82, 1.98, 5.95),
    target: new THREE.Vector3(0.16, 1.48, -1.2),
  },
  {
    id: 'basalt',
    label: 'Basalt Form',
    position: new THREE.Vector3(-1.55, 1.62, 0.35),
    target: new THREE.Vector3(-2.95, 1.48, -1.6),
  },
  {
    id: 'brass',
    label: 'Brass Vitrine',
    position: new THREE.Vector3(0.92, 1.54, -0.32),
    target: new THREE.Vector3(0.0, 1.44, -2.1),
  },
  {
    id: 'ceramic',
    label: 'Ceramic Vessel',
    position: new THREE.Vector3(1.82, 1.62, 0.45),
    target: new THREE.Vector3(2.95, 1.44, -1.3),
  },
  {
    id: 'bench',
    label: 'Bench View',
    position: new THREE.Vector3(0.0, 1.24, 2.55),
    target: new THREE.Vector3(0.0, 1.42, -1.8),
  },
];

const container = document.getElementById('app') ?? document.body;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeae6df);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.08,
  60
);
camera.position.copy(CAMERA_PRESETS[0].position);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

// Keep renderer exposed on window.__BENCH_RENDERER__ for automated FPS/draw-call benchmark capture.
(window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer }).__BENCH_RENDERER__ = renderer;

const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

// Lighting & procedural gallery PMREM environment
setupGalleryLighting(scene, renderer);

// Architecture: matte plaster walls, coffered skylight with louvers, wide-plank pale oak floor, cantilevered oak bench
const architecture = buildGalleryArchitecture(maxAnisotropy);
scene.add(architecture.group);

// Curated exhibition: three concrete plinths + basalt monolith, glazed ceramic vessel, kinetic brass sculpture in vitrine
const exhibition = buildCuratedExhibition(
  architecture.concreteMaterial,
  architecture.contactShadowTexture,
  maxAnisotropy
);
scene.add(exhibition.group);

// Smooth museum orbit controls
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.rotateSpeed = 0.62;
controls.zoomSpeed = 0.8;
controls.panSpeed = 0.55;
controls.minDistance = 1.15;
controls.maxDistance = 9.5;
controls.minPolarAngle = 0.28;
controls.maxPolarAngle = Math.PI * 0.485;
controls.target.copy(CAMERA_PRESETS[0].target);
controls.update();

// Smooth camera preset transition state
interface CameraTransition {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  startTime: number;
  duration: number;
}

let activeTransition: CameraTransition | null = null;
const buttons = new Map<string, HTMLButtonElement>();

function setActiveButton(id: string | null): void {
  buttons.forEach((btn, key) => {
    btn.classList.toggle('active', key === id);
  });
}

function goToPreset(preset: CameraPreset): void {
  activeTransition = {
    startPos: camera.position.clone(),
    endPos: preset.position.clone(),
    startTarget: controls.target.clone(),
    endTarget: preset.target.clone(),
    startTime: performance.now(),
    duration: 950,
  };
  setActiveButton(preset.id);
}

// Cancel automated preset glide immediately upon manual interaction
controls.addEventListener('start', () => {
  if (activeTransition) {
    activeTransition = null;
    setActiveButton(null);
  }
});

// Minimalist gallery header caption & floating preset bar
function buildMuseumHUD(): void {
  const caption = document.createElement('div');
  caption.className = 'gallery-caption';
  caption.innerHTML = `
    <div class="eyebrow">Gallery 05 &middot; Contemporary Material Studies</div>
    <div class="title">Form &amp; Equilibrium</div>
  `;
  container.appendChild(caption);

  const hud = document.createElement('nav');
  hud.className = 'gallery-hud';
  hud.setAttribute('aria-label', 'Gallery viewpoints');

  CAMERA_PRESETS.forEach((preset, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = preset.label;
    btn.title = `${preset.label} (Key ${idx + 1})`;
    if (idx === 0) btn.classList.add('active');
    btn.addEventListener('click', () => goToPreset(preset));
    buttons.set(preset.id, btn);
    hud.appendChild(btn);
  });

  container.appendChild(hud);
}

buildMuseumHUD();

window.addEventListener('keydown', (event: KeyboardEvent) => {
  const index = Number(event.key) - 1;
  if (index >= 0 && index < CAMERA_PRESETS.length) {
    goToPreset(CAMERA_PRESETS[index]);
  }
});

function handleResize(): void {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', handleResize);

const clock = new THREE.Clock();

function clampCameraInsideGallery(): void {
  camera.position.x = THREE.MathUtils.clamp(camera.position.x, -6.35, 6.35);
  camera.position.y = THREE.MathUtils.clamp(camera.position.y, 0.35, 4.55);
  camera.position.z = THREE.MathUtils.clamp(camera.position.z, -4.85, 6.45);

  controls.target.x = THREE.MathUtils.clamp(controls.target.x, -5.8, 5.8);
  controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.25, 3.6);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, -4.8, 4.5);
}

function animate(): void {
  requestAnimationFrame(animate);

  const elapsed = clock.getElapsedTime();

  if (activeTransition) {
    const t = Math.min(1, (performance.now() - activeTransition.startTime) / activeTransition.duration);
    // Smooth cubic ease-in-out
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.lerpVectors(activeTransition.startPos, activeTransition.endPos, eased);
    controls.target.lerpVectors(activeTransition.startTarget, activeTransition.endTarget, eased);
    if (t >= 1) {
      activeTransition = null;
    }
  }

  exhibition.update(elapsed);
  controls.update();
  clampCameraInsideGallery();
  renderer.render(scene, camera);
}

animate();
