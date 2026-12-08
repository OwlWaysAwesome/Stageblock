import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fitShadowFrustum } from '../src/index.js';

describe('fitShadowFrustum()', () => {
  it('tightly encloses all target AABB corners in shadow NDC and preserves light direction', () => {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(15, 25, 10);
    sun.shadow.mapSize.set(1024, 1024);
    scene.add(sun, sun.target);

    const origDir = sun.position.clone().sub(sun.target.position).normalize();

    const heroA = new THREE.Mesh(new THREE.BoxGeometry(4, 6, 4));
    heroA.position.set(12, 3, -8);
    const heroB = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 5));
    heroB.position.set(18, 1, -4);
    scene.add(heroA, heroB);

    const result = fitShadowFrustum(sun, [heroA, heroB], {
      padding: 0.5,
      nearMargin: 1.0,
      farMargin: 2.0,
      texelSnap: true,
    });

    // Verify direction preserved
    const newDir = sun.position.clone().sub(sun.target.position).normalize();
    assert.ok(origDir.dot(newDir) > 0.9999, 'sun direction preserved');

    // Verify all 8 world corners project inside shadow NDC [-1, 1] x [-1, 1] x [-1, 1]
    const cam = result.camera;
    const viewProj = new THREE.Matrix4().multiplyMatrices(
      cam.projectionMatrix,
      cam.matrixWorldInverse,
    );
    const b = result.bounds;
    const corners = [
      new THREE.Vector3(b.min.x, b.min.y, b.min.z),
      new THREE.Vector3(b.min.x, b.min.y, b.max.z),
      new THREE.Vector3(b.min.x, b.max.y, b.min.z),
      new THREE.Vector3(b.min.x, b.max.y, b.max.z),
      new THREE.Vector3(b.max.x, b.min.y, b.min.z),
      new THREE.Vector3(b.max.x, b.min.y, b.max.z),
      new THREE.Vector3(b.max.x, b.max.y, b.min.z),
      new THREE.Vector3(b.max.x, b.max.y, b.max.z),
    ];

    for (const c of corners) {
      const ndc = c.clone().applyMatrix4(viewProj);
      assert.ok(ndc.x >= -1 && ndc.x <= 1, `corner ndc.x out of frustum: ${ndc.x}`);
      assert.ok(ndc.y >= -1 && ndc.y <= 1, `corner ndc.y out of frustum: ${ndc.y}`);
      assert.ok(ndc.z >= -1 && ndc.z <= 1, `corner ndc.z out of frustum: ${ndc.z}`);
    }

    // Frustum should be reasonably tight around the ~10m span (well under 30m)
    const width = cam.right - cam.left;
    const height = cam.top - cam.bottom;
    assert.ok(width > 8 && width < 22, `expected tight width, got ${width}`);
    assert.ok(height > 6 && height < 22, `expected tight height, got ${height}`);
    assert.ok(cam.near >= 0.1 && cam.far > cam.near);
  });

  it('handles empty targets safely without NaN', () => {
    const sun = new THREE.DirectionalLight();
    const res = fitShadowFrustum(sun, []);
    assert.ok(res.bounds.isEmpty());
    assert.ok(Number.isFinite(res.camera.left));
    assert.ok(Number.isFinite(res.camera.far));
  });
});
