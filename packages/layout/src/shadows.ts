import * as THREE from 'three';

export interface FitShadowFrustumOptions {
  padding?: number;
  nearMargin?: number;
  farMargin?: number;
  texelSnap?: boolean;
}

export interface FitShadowFrustumResult {
  camera: THREE.OrthographicCamera;
  bounds: THREE.Box3;
  frustum: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    near: number;
    far: number;
  };
}

function setWorldPosition(obj: THREE.Object3D, worldPos: THREE.Vector3): void {
  if (obj.parent) {
    obj.parent.updateWorldMatrix(true, false);
    const local = worldPos.clone();
    obj.parent.worldToLocal(local);
    obj.position.copy(local);
  } else {
    obj.position.copy(worldPos);
  }
  obj.updateWorldMatrix(true, true);
}

/**
 * Tightly fits a `DirectionalLight`'s orthographic shadow camera frustum around
 * one or more target objects' combined world AABB, with optional texel snapping
 * to eliminate shadow shimmering.
 */
export function fitShadowFrustum(
  light: THREE.DirectionalLight,
  targets: THREE.Object3D | THREE.Object3D[],
  opts: FitShadowFrustumOptions = {},
): FitShadowFrustumResult {
  const list = Array.isArray(targets) ? targets : [targets];
  const worldBox = new THREE.Box3();
  const itemBox = new THREE.Box3();

  for (const target of list) {
    target.updateWorldMatrix(true, true);
    itemBox.setFromObject(target);
    if (!itemBox.isEmpty()) {
      worldBox.union(itemBox);
    }
  }

  const shadowCam = light.shadow.camera;
  if (worldBox.isEmpty()) {
    return {
      camera: shadowCam,
      bounds: worldBox,
      frustum: {
        left: shadowCam.left,
        right: shadowCam.right,
        top: shadowCam.top,
        bottom: shadowCam.bottom,
        near: shadowCam.near,
        far: shadowCam.far,
      },
    };
  }

  const padding = opts.padding ?? 0.5;
  const nearMargin = opts.nearMargin ?? 1.0;
  const farMargin = opts.farMargin ?? 2.0;
  const texelSnap = opts.texelSnap ?? true;

  light.updateWorldMatrix(true, false);
  light.target.updateWorldMatrix(true, false);

  const boxCenter = worldBox.getCenter(new THREE.Vector3());
  const sphere = worldBox.getBoundingSphere(new THREE.Sphere());

  const lightWorldPos = light.getWorldPosition(new THREE.Vector3());
  const targetWorldPos = light.target.getWorldPosition(new THREE.Vector3());
  const dirToLight = lightWorldPos.sub(targetWorldPos);
  const origDist = dirToLight.length();

  if (origDist < 1e-6) {
    dirToLight.set(0, 1, 0);
  } else {
    dirToLight.divideScalar(origDist);
  }

  // Ensure the light sits far enough along its direction so no target corner is behind near=0.
  const safeDist = Math.max(origDist, sphere.radius + nearMargin + 1.0);
  const nextLightWorldPos = boxCenter.clone().addScaledVector(dirToLight, safeDist);

  setWorldPosition(light.target, boxCenter);
  setWorldPosition(light, nextLightWorldPos);

  // Align shadow camera in world space to match Three.js DirectionalLightShadow rendering.
  shadowCam.position.copy(nextLightWorldPos);
  shadowCam.up.copy(light.up);
  shadowCam.lookAt(boxCenter);
  shadowCam.updateMatrixWorld(true);
  shadowCam.matrixWorldInverse.copy(shadowCam.matrixWorld).invert();

  // Transform all 8 AABB corners into light view space.
  const corners = [
    new THREE.Vector3(worldBox.min.x, worldBox.min.y, worldBox.min.z),
    new THREE.Vector3(worldBox.min.x, worldBox.min.y, worldBox.max.z),
    new THREE.Vector3(worldBox.min.x, worldBox.max.y, worldBox.min.z),
    new THREE.Vector3(worldBox.min.x, worldBox.max.y, worldBox.max.z),
    new THREE.Vector3(worldBox.max.x, worldBox.min.y, worldBox.min.z),
    new THREE.Vector3(worldBox.max.x, worldBox.min.y, worldBox.max.z),
    new THREE.Vector3(worldBox.max.x, worldBox.max.y, worldBox.min.z),
    new THREE.Vector3(worldBox.max.x, worldBox.max.y, worldBox.max.z),
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minDepth = Infinity;
  let maxDepth = -Infinity;

  for (const c of corners) {
    c.applyMatrix4(shadowCam.matrixWorldInverse);
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
    // Camera looks down -Z, so positive distance in front of camera is -c.z.
    const depth = -c.z;
    if (depth < minDepth) minDepth = depth;
    if (depth > maxDepth) maxDepth = depth;
  }

  let left = minX - padding;
  let right = maxX + padding;
  let bottom = minY - padding;
  let top = maxY + padding;
  const near = Math.max(0.1, minDepth - nearMargin);
  const far = Math.max(near + 1.0, maxDepth + farMargin);

  if (texelSnap) {
    const mapW = Math.max(1, light.shadow.mapSize.width || 1024);
    const mapH = Math.max(1, light.shadow.mapSize.height || 1024);
    const texelW = (right - left) / mapW;
    const texelH = (top - bottom) / mapH;
    if (texelW > 0 && Number.isFinite(texelW)) {
      left = Math.floor(left / texelW) * texelW;
      right = Math.ceil(right / texelW) * texelW;
    }
    if (texelH > 0 && Number.isFinite(texelH)) {
      bottom = Math.floor(bottom / texelH) * texelH;
      top = Math.ceil(top / texelH) * texelH;
    }
  }

  shadowCam.left = left;
  shadowCam.right = right;
  shadowCam.top = top;
  shadowCam.bottom = bottom;
  shadowCam.near = near;
  shadowCam.far = far;
  shadowCam.updateProjectionMatrix();

  return {
    camera: shadowCam,
    bounds: worldBox,
    frustum: { left, right, top, bottom, near, far },
  };
}
