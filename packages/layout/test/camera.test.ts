import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createObstacleSafeOrbit } from '../src/index.js';

function createMockDomElement(): HTMLElement {
  const listeners = new Map<string, Set<unknown>>();
  const docStub = {
    addEventListener(type: string, fn: unknown) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: unknown) {
      listeners.get(type)?.delete(fn);
    },
  };
  const el = {
    style: { touchAction: '' },
    clientWidth: 1280,
    clientHeight: 720,
    ownerDocument: docStub,
    addEventListener(type: string, fn: unknown) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: unknown) {
      listeners.get(type)?.delete(fn);
    },
    getRootNode() {
      return docStub;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
  };
  return el as unknown as HTMLElement;
}

describe('createObstacleSafeOrbit()', () => {
  it('applies cinematic defaults, prevents clipping behind collider walls, and clamps minFloorY', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
    camera.position.set(0, 2, 10);
    const dom = createMockDomElement();

    // Wall sitting across Z = 5 (front face at z = 4.9, back face at z = 5.1)
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(10, 6, 0.2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    wall.position.set(0, 2, 5);
    wall.updateMatrixWorld(true);

    const orbit = createObstacleSafeOrbit(camera, dom, {
      target: { x: 0, y: 2, z: 0 },
      colliders: [wall],
      clearance: 0.45,
      minFloorY: 0.5,
    });

    assert.equal(camera.fov, 38);
    assert.equal(orbit.controls.enableDamping, true);
    assert.equal(orbit.controls.dampingFactor, 0.06);

    // Wall face hit at distance 4.9 from target (0,2,0) along +Z => camera pulled to 4.9 - 0.45 = 4.45
    orbit.update();
    assert.ok(
      Math.abs(camera.position.z - 4.45) < 1e-3,
      `expected camera pulled to z=4.45, got ${camera.position.z}`,
    );

    // Clearing colliders lets camera stay at unobstructed distance
    orbit.setColliders([]);
    camera.position.set(0, 2, 10);
    orbit.update();
    assert.ok(camera.position.z > 9.5, `expected unobstructed z ~ 10, got ${camera.position.z}`);

    // minFloorY prevents camera from dipping underground
    camera.position.set(0, -1.5, 6);
    orbit.update();
    assert.ok(
      camera.position.y >= 0.5,
      `expected camera.y >= 0.5, got ${camera.position.y}`,
    );

    orbit.dispose();
  });

  it('clamps camera below maxCeilingY - clearance and applies minPolarAngle', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    camera.position.set(0, 3.9, 4);
    const dom = createMockDomElement();

    const orbit = createObstacleSafeOrbit(camera, dom, {
      target: { x: 0, y: 1.5, z: 0 },
      minFloorY: 0.4,
      maxCeilingY: 4.0,
      clearance: 0.45,
      minPolarAngle: 0.35,
    });

    assert.equal(orbit.controls.minPolarAngle, 0.35);

    // Ceiling is 4.0m with 0.45m clearance => camera.y must stay <= 3.55m
    camera.position.set(0, 3.95, 2.0);
    orbit.update();
    assert.ok(
      camera.position.y <= 3.55 + 1e-4,
      `expected camera.y <= 3.55, got ${camera.position.y}`,
    );

    orbit.dispose();
  });
});
