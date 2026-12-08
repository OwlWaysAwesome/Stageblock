import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import {
  createConcreteTextures,
  createBasaltStoneTextures,
  createBronzeTextures,
  createWaterNormalTexture,
  createOvercastSkyTexture,
} from './textures.ts';
import { createAtriumEnvironment } from './environment.ts';
import { createBrutalistArchitecture } from './architecture.ts';
import { createBronzeMonolith } from './monolith.ts';
import { createFloodedFloor } from './water.ts';
import { createAtriumLighting } from './lighting.ts';
import { createAtmosphere } from './atmosphere.ts';

const container = document.getElementById('app') ?? document.body;

// ============================================================================
// SCENE & ATMOSPHERIC FOG
// ============================================================================
const fogColor = new THREE.Color(0x0a0d12);
const fogDensity = 0.022;

const scene = new THREE.Scene();
scene.background = fogColor;
scene.fog = new THREE.FogExp2(fogColor.getHex(), fogDensity);

// ============================================================================
// CAMERA
// ============================================================================
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  120
);
camera.position.set(1.85, 2.32, 13.7);

// ============================================================================
// RENDERER
// ============================================================================
const pixelRatio = Math.min(window.devicePixelRatio, 2);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.24;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Keep renderer exposed on window.__BENCH_RENDERER__ for automated FPS/draw-call benchmark capture.
(window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer }).__BENCH_RENDERER__ = renderer;

// ============================================================================
// POST-PROCESSING (HDR MSAA + SUBTLE ARCHITECTURAL BLOOM + OUTPUT PASS)
// ============================================================================
const composerTarget = new THREE.WebGLRenderTarget(
  Math.max(1, Math.floor(window.innerWidth * pixelRatio)),
  Math.max(1, Math.floor(window.innerHeight * pixelRatio)),
  {
    type: THREE.HalfFloatType,
    samples: 4,
  }
);

const composer = new EffectComposer(renderer, composerTarget);
composer.setPixelRatio(pixelRatio);
composer.setSize(window.innerWidth, window.innerHeight);

const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.30, // Restrained, atmospheric halation on skylight & warm uplights
  0.62,
  0.90  // Threshold above diffuse concrete so only emissive light sources bloom
);
composer.addPass(bloomPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

// ============================================================================
// ENVIRONMENT IBL & PROCEDURAL PBR TEXTURES
// ============================================================================
scene.environment = createAtriumEnvironment(renderer);
scene.environmentIntensity = 1.3;

const concreteTex = createConcreteTextures();
const stoneTex = createBasaltStoneTextures();
const bronzeTex = createBronzeTextures();
const waterNormalTex = createWaterNormalTexture();
const skyTex = createOvercastSkyTexture();

// ============================================================================
// BUILD SCENE MODULES
// ============================================================================
const architecture = createBrutalistArchitecture(concreteTex, stoneTex, skyTex);
scene.add(architecture.group);

const monolith = createBronzeMonolith(bronzeTex);
scene.add(monolith);

const floodedFloor = createFloodedFloor(waterNormalTex, fogColor, fogDensity);
scene.add(floodedFloor.mesh);

const lighting = createAtriumLighting(architecture.uplightAnchors);
scene.add(lighting.group);

const atmosphere = createAtmosphere(pixelRatio);
scene.add(atmosphere.group);

// ============================================================================
// ORBIT CONTROLS & INTERIOR CAMERA PRESETS
// ============================================================================
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.rotateSpeed = 0.72;
controls.zoomSpeed = 0.85;
controls.panSpeed = 0.65;
controls.minDistance = 4.0;
controls.maxDistance = 15.8;
controls.minPolarAngle = 0.24;
controls.maxPolarAngle = Math.PI * 0.492; // Stay gracefully above flooded floor
controls.target.set(0, 5.05, -1.75);
controls.update();

interface CameraPreset {
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

const presets: Record<string, CameraPreset> = {
  nave: {
    pos: new THREE.Vector3(1.85, 2.32, 13.7),
    target: new THREE.Vector3(0, 5.05, -1.75),
  },
  monolith: {
    pos: new THREE.Vector3(-4.1, 2.55, 5.4),
    target: new THREE.Vector3(0.05, 3.45, 0.0),
  },
  skylight: {
    pos: new THREE.Vector3(4.2, 1.85, 8.6),
    target: new THREE.Vector3(-0.3, 8.2, -1.5),
  },
  water: {
    pos: new THREE.Vector3(-1.35, 0.78, 10.8),
    target: new THREE.Vector3(0, 2.85, -0.5),
  },
};

let transitionActive = false;
let transitionElapsed = 0;
const transitionDuration = 1.35;
const startPos = new THREE.Vector3();
const startTarget = new THREE.Vector3();
const endPos = new THREE.Vector3();
const endTarget = new THREE.Vector3();

// Immediately yield camera glide back to the user on any manual pointer/wheel interaction
controls.addEventListener('start', () => {
  transitionActive = false;
});

const viewButtons = document.querySelectorAll<HTMLButtonElement>('#camera-views .hud-btn');
viewButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.view;
    if (!key || !(key in presets)) return;

    viewButtons.forEach((b) => b.classList.toggle('active', b === btn));

    const preset = presets[key];
    startPos.copy(camera.position);
    startTarget.copy(controls.target);
    endPos.copy(preset.pos);
    endTarget.copy(preset.target);
    transitionElapsed = 0;
    transitionActive = true;
  });
});

// ============================================================================
// RESIZE HANDLER
// ============================================================================
function handleResize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pr = Math.min(window.devicePixelRatio, 2);

  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  renderer.setPixelRatio(pr);
  renderer.setSize(width, height);

  composer.setPixelRatio(pr);
  composer.setSize(width, height);
  bloomPass.resolution.set(width, height);
}

window.addEventListener('resize', handleResize);

// ============================================================================
// ANIMATION LOOP (60 FPS)
// ============================================================================
const clock = new THREE.Clock();

function clampInteriorCamera(): void {
  controls.target.x = THREE.MathUtils.clamp(controls.target.x, -5.5, 5.5);
  controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.8, 10.5);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, -8.5, 6.5);

  camera.position.x = THREE.MathUtils.clamp(camera.position.x, -10.4, 10.4);
  camera.position.y = THREE.MathUtils.clamp(camera.position.y, 0.52, 14.5);
  camera.position.z = THREE.MathUtils.clamp(camera.position.z, -14.0, 14.2);
}

function animate(): void {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (transitionActive) {
    transitionElapsed += delta;
    const t = Math.min(1, transitionElapsed / transitionDuration);
    // Smooth cubic ease-in-out
    const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    camera.position.lerpVectors(startPos, endPos, ease);
    controls.target.lerpVectors(startTarget, endTarget, ease);

    if (t >= 1) {
      transitionActive = false;
    }
  }

  controls.update();
  clampInteriorCamera();

  floodedFloor.update(elapsed);
  lighting.update(elapsed);
  atmosphere.update(elapsed);

  composer.render();
}

animate();
