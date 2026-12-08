import * as THREE from 'three';

const container = document.getElementById('app') ?? document.body;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111318);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
camera.position.set(0, 1.5, 4);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
container.appendChild(renderer.domElement);

// Keep renderer exposed on window.__BENCH_RENDERER__ for automated FPS/draw-call benchmark capture.
(window as unknown as { __BENCH_RENDERER__?: THREE.WebGLRenderer }).__BENCH_RENDERER__ = renderer;

const geometry = new THREE.BoxGeometry(1, 1, 1);
const material = new THREE.MeshNormalMaterial();
const mesh = new THREE.Mesh(geometry, material);
scene.add(mesh);

function handleResize(): void {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', handleResize);

function animate(): void {
  requestAnimationFrame(animate);
  mesh.rotation.x += 0.008;
  mesh.rotation.y += 0.012;
  renderer.render(scene, camera);
}

animate();
