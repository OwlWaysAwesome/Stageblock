import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createStoneCairn } from './cairn.ts';
import { createCoastalFoliage } from './foliage.ts';
import { createTimberJetty } from './jetty.ts';
import { createRollingSeaMist } from './mist.ts';
import { clamp } from './noise.ts';
import { createMossyBoulders } from './rocks.ts';
import { createSkyAndLighting } from './sky.ts';
import { createTerrainMesh, getTerrainHeight, WATER_LEVEL } from './terrain.ts';
import { createSceneTextures } from './textures.ts';
import { createSeaCoveWater } from './water.ts';

const container = document.getElementById('app') ?? document.body;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  46,
  window.innerWidth / window.innerHeight,
  0.25,
  520
);
// Hero coastal overlook: frames mossy highland slope, stone cairn, wind-bent Scots pines,
// weathered timber jetty with warm dawn storm lantern, dark wind-rippled cove, and misty cliffs.
camera.position.set(-16.2, 8.2, 29.2);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Keep renderer exposed on window.__BENCH_RENDERER__ for automated FPS/draw-call benchmark capture.
(window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer }).__BENCH_RENDERER__ = renderer;

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(2.8, 3.8, 3.5);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.rotateSpeed = 0.65;
controls.zoomSpeed = 0.85;
controls.panSpeed = 0.65;
controls.minDistance = 6.0;
controls.maxDistance = 88.0;
controls.minPolarAngle = 0.14;
controls.maxPolarAngle = Math.PI * 0.485;
controls.update();

// Synthesize procedural PBR textures
const textures = createSceneTextures(renderer);

// Build overcast dawn sky, PMREM reflections, fog, and lighting rig
const sky = createSkyAndLighting(scene, renderer);

// Build sculpted rocky Scottish highland terrain & coastal footpath
const terrainMesh = createTerrainMesh(textures);
scene.add(terrainMesh);

// Build weathered stone cairn on the rocky knoll beside the coastal path
const cairn = createStoneCairn(textures);
scene.add(cairn);

// Build weathered timber jetty jutting into the cove with hanging storm lantern
const jetty = createTimberJetty(textures);
scene.add(jetty.group);

// Build dark wind-rippled sea cove reflecting the dawn sky and jetty storm lantern
const water = createSeaCoveWater(jetty.lanternWorldPos);
scene.add(water.mesh);

// Build scattered mossy boulders, wet shoreline rocks, cliff outcrops, and path border stones
const boulders = createMossyBoulders(textures);
scene.add(boulders);

// Build wind-bent coastal Scots pines and highland heather/grass tufts
const foliage = createCoastalFoliage(textures);
scene.add(foliage.group);

// Build rolling sea mist (haar) and distant circling coastal gulls
const atmosphere = createRollingSeaMist(textures);
scene.add(atmosphere.group);

function enforceCameraClearance(): void {
  // Keep orbit target comfortably centered around the highland cove
  controls.target.x = clamp(controls.target.x, -34, 38);
  controls.target.z = clamp(controls.target.z, -32, 34);
  controls.target.y = clamp(controls.target.y, 0.5, 18);

  // Prevent camera from dipping below the sea surface or clipping through highland slopes
  const floorY =
    Math.abs(camera.position.x) < 86 && Math.abs(camera.position.z) < 86
      ? Math.max(WATER_LEVEL + 1.15, getTerrainHeight(camera.position.x, camera.position.z) + 1.4)
      : WATER_LEVEL + 1.15;

  if (camera.position.y < floorY) {
    camera.position.y = floorY;
  }
}

function handleResize(): void {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', handleResize);

let prevTime = performance.now();
let elapsed = 0;

function animate(now: number): void {
  requestAnimationFrame(animate);

  const dt = Math.min((now - prevTime) * 0.001, 0.05);
  prevTime = now;
  elapsed += dt;

  controls.update();
  enforceCameraClearance();

  sky.update(elapsed, camera.position);
  const lanternFlicker = jetty.update(elapsed);
  water.update(elapsed, lanternFlicker);
  foliage.update(elapsed);
  atmosphere.update(elapsed);

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
