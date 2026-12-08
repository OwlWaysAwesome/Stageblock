import * as THREE from 'three';
import { place } from '@stagecraft/layout';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export interface AlleyPropsResult {
  group: THREE.Group;
  items: THREE.Object3D[];
}

function enableShadowsAndWetness(root: THREE.Object3D, wetnessRoughnessCap = 0.65): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat && 'roughness' in mat) {
        const std = mat as THREE.MeshStandardMaterial;
        std.roughness = Math.min(std.roughness, wetnessRoughnessCap);
        std.envMapIntensity = Math.max(std.envMapIntensity ?? 1.0, 1.15);
      }
    }
  });
}

/**
 * Extracts a single intact wooden barrel from Poly Haven's `wooden_barrels_01.glb`,
 * normalizes its pivot to bottom-center (0, 0, 0), and scales to `targetHeight` meters.
 */
function extractSingleBarrel(
  gltfScene: THREE.Group,
  nodeName: string,
  targetHeight: number,
): THREE.Group | null {
  const found = gltfScene.getObjectByName(nodeName);
  if (!found) return null;

  const clone = found.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);

  const wrapper = new THREE.Group();
  wrapper.add(clone);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  if (size.y <= 0.001) return null;
  const s = targetHeight / size.y;
  clone.scale.setScalar(s);
  clone.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  wrapper.updateMatrixWorld(true);
  return wrapper;
}

/**
 * Loads all fetched CC0 Poly Haven Meshopt GLB props and grounds them onto the stepped
 * cobblestone landings with `@stagecraft/layout` `place(...).on(...)`, keeping clear
 * margins from storefront walls and pedestrian center path so zero overlaps occur.
 */
export async function loadAndPlaceAlleyProps(
  gltfLoader: GLTFLoader,
  alleyGround: THREE.Object3D,
): Promise<AlleyPropsResult> {
  const group = new THREE.Group();
  group.name = 'alley_cc0_props';
  const items: THREE.Object3D[] = [];

  const [barrelsGltf, crateGltf, plantGltf, stoolGltf, lanternGltf] = await Promise.all([
    gltfLoader.loadAsync('/assets/wooden_barrels_01.glb'),
    gltfLoader.loadAsync('/assets/wooden_crate_01.glb'),
    gltfLoader.loadAsync('/assets/potted_plant_02.glb'),
    gltfLoader.loadAsync('/assets/wooden_stool_02.glb'),
    gltfLoader.loadAsync('/assets/lantern_01.glb'),
  ]);

  // Configure vintage brass oil lantern glass to glow warmly
  lanternGltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat && mat.name.toLowerCase().includes('glass') && 'emissive' in mat) {
        const std = mat as THREE.MeshStandardMaterial;
        std.emissive = new THREE.Color('#ff9d3e');
        std.emissiveIntensity = 2.6;
        std.color = new THREE.Color('#ffe0ad');
      }
    }
  });

  // Helper to ground a prop cleanly on alleyGround with zero wall overlap (walls start at |x| = 2.45)
  const addPropOnGround = (
    obj: THREE.Object3D,
    name: string,
    x: number,
    z: number,
    rotY: number,
    scale = 1.0,
    sink = 0.008,
  ) => {
    obj.name = name;
    obj.scale.multiplyScalar(scale);
    obj.rotation.y = rotY;
    enableShadowsAndWetness(obj, 0.58);
    group.add(obj);
    place(obj).on(alleyGround, { x, z, sink, role: 'prop' });
    items.push(obj);
    return obj;
  };

  // --- 1. Mid landing (z in [-3.1, +0.9], y = 1.70) — Hero midground storytelling props ---
  // Wooden crate on left curb edge of mid landing (rotated parallel to wall so X width is ~0.75m -> x in [-2.0, -1.25])
  const midCrate = addPropOnGround(
    crateGltf.scene.clone(true),
    'prop_mid_crate_L',
    -1.66,
    -1.95,
    Math.PI * 0.5 + 0.06,
    0.82,
  );

  // Vintage brass oil lantern sitting squarely on top of the mid-landing wooden crate!
  const midOilLantern = lanternGltf.scene.clone(true);
  midOilLantern.name = 'prop_mid_oil_lantern';
  midOilLantern.rotation.y = 0.45;
  enableShadowsAndWetness(midOilLantern, 0.42);
  group.add(midOilLantern);
  place(midOilLantern).on(midCrate, { x: -1.62, z: -1.85, sink: 0.004, role: 'prop' });
  items.push(midOilLantern);

  // Potted plant flanking the right storefront threshold on mid landing
  addPropOnGround(plantGltf.scene.clone(true), 'prop_mid_plant_R', 1.72, -0.15, -0.6, 0.86);

  // Wooden noodle-shop stool tucked on right side of mid landing
  addPropOnGround(stoolGltf.scene.clone(true), 'prop_mid_stool_R', 1.74, -2.35, 0.38, 0.88);

  // Intact wooden sake barrel on left front of mid landing
  const barrelA = extractSingleBarrel(barrelsGltf.scene, 'wooden_barrels_01_barrel01', 0.74);
  if (barrelA) {
    addPropOnGround(barrelA, 'prop_mid_barrel_L', -1.72, 0.25, 0.5, 1.0);
  }

  // --- 2. Top landing (z in [6.0, 11.0], y = 2.60) — Foreground framing props ---
  const barrelTop = extractSingleBarrel(barrelsGltf.scene, 'wooden_barrels_01_barrel02', 0.72);
  if (barrelTop) {
    addPropOnGround(barrelTop, 'prop_top_barrel_R', 1.72, 6.75, -0.4, 1.0);
  }
  addPropOnGround(plantGltf.scene.clone(true), 'prop_top_plant_L', -1.72, 6.85, 1.1, 0.84);

  // --- 3. Lower-mid landing (z in [-12.0, -8.2], y = 0.80) ---
  const lowerCrate = addPropOnGround(
    crateGltf.scene.clone(true),
    'prop_lower_crate_R',
    1.66,
    -9.6,
    Math.PI * 0.5 - 0.08,
    0.8,
  );
  const lowerLantern = lanternGltf.scene.clone(true);
  lowerLantern.name = 'prop_lower_oil_lantern';
  lowerLantern.rotation.y = -0.7;
  enableShadowsAndWetness(lowerLantern, 0.42);
  group.add(lowerLantern);
  place(lowerLantern).on(lowerCrate, { x: 1.66, z: -9.55, sink: 0.004, role: 'prop' });
  items.push(lowerLantern);

  addPropOnGround(stoolGltf.scene.clone(true), 'prop_lower_stool_L', -1.74, -10.8, -0.5, 0.88);

  const barrelLower = extractSingleBarrel(barrelsGltf.scene, 'wooden_barrels_01_barrel01', 0.76);
  if (barrelLower) {
    addPropOnGround(barrelLower, 'prop_lower_barrel_L', -1.72, -9.05, 1.4, 1.0);
  }

  // --- 4. Bottom rain-slicked plaza corners (z ~ -16.8, y = 0.00) ---
  addPropOnGround(plantGltf.scene.clone(true), 'prop_plaza_plant_L', -3.1, -17.2, 0.3, 0.96);
  const barrelPlaza = extractSingleBarrel(barrelsGltf.scene, 'wooden_barrels_01_barrel02', 0.8);
  if (barrelPlaza) {
    addPropOnGround(barrelPlaza, 'prop_plaza_barrel_R', 3.0, -17.1, -0.9, 1.0);
  }

  return { group, items };
}
