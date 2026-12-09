import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { place } from '@stagecraft/layout';
import type { StageHandle } from './stagecraft';
import type { AlleyMaterials } from './textures';

export interface AlleyPropsHandle {
  group: THREE.Group;
  ready: Promise<void>;
  dispose(): void;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(normalized, false)!;
  for (const g of normalized) g.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function createAlleyProps(
  stage: StageHandle,
  terrain: THREE.Object3D,
  materials: AlleyMaterials,
): AlleyPropsHandle {
  const group = new THREE.Group();
  group.name = 'alley_props_group';

  const geometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  // --- 1) Carved Stone Lantern (Ishidoro) — merged into 2 meshes (stone body + warm ember core) ---
  const stoneLanternParts: THREE.BufferGeometry[] = [];
  const addTranslated = (g: THREE.BufferGeometry, x: number, y: number, z: number, rotY = 0) => {
    if (rotY !== 0) g.rotateY(rotY);
    g.translate(x, y, z);
    stoneLanternParts.push(g);
  };
  addTranslated(new THREE.BoxGeometry(0.46, 0.14, 0.46), 0, 0.07, 0);
  addTranslated(new THREE.CylinderGeometry(0.11, 0.135, 0.62, 8), 0, 0.45, 0);
  addTranslated(new THREE.BoxGeometry(0.42, 0.1, 0.42), 0, 0.81, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addTranslated(new THREE.BoxGeometry(0.05, 0.28, 0.05), sx * 0.14, 1.0, sz * 0.14);
    }
  }
  addTranslated(new THREE.ConeGeometry(0.38, 0.22, 4), 0, 1.25, 0, Math.PI / 4);
  addTranslated(new THREE.SphereGeometry(0.055, 10, 8), 0, 1.38, 0);

  const stoneLanternBodyGeo = trackGeo(mergeParts(stoneLanternParts));
  const stoneEmberGeo = trackGeo(new THREE.BoxGeometry(0.22, 0.24, 0.22));
  stoneEmberGeo.translate(0, 0.98, 0);

  function buildStoneLantern(name: string): THREE.Group {
    const lan = new THREE.Group();
    lan.name = name;
    const body = new THREE.Mesh(stoneLanternBodyGeo, materials.cobbleCurb);
    body.castShadow = true;
    body.receiveShadow = true;
    lan.add(body);

    const ember = new THREE.Mesh(stoneEmberGeo, materials.lanternAmber);
    lan.add(ember);
    return lan;
  }

  // --- 2) Standing Wooden A-Frame Menu Signboard (dark slate board + oiled timber frame + tiny warm header glow) ---
  function buildWoodenSignboard(name: string): THREE.Group {
    const sb = new THREE.Group();
    sb.name = name;

    const frameParts: THREE.BufferGeometry[] = [];
    const slateParts: THREE.BufferGeometry[] = [];

    const addFrame = (g: THREE.BufferGeometry, x: number, y: number, z: number, rotX = 0) => {
      if (rotX !== 0) g.rotateX(rotX);
      g.translate(x, y, z);
      frameParts.push(g);
    };

    // Front & rear angled legs + crossbars
    for (const side of [-1, 1]) {
      const tilt = side * -0.17;
      const zOff = side * 0.1;
      for (const lx of [-0.24, 0.24]) {
        addFrame(new THREE.BoxGeometry(0.045, 0.96, 0.045), lx, 0.46, zOff, tilt);
      }
      addFrame(new THREE.BoxGeometry(0.5, 0.045, 0.04), 0, 0.82, zOff * 0.55, tilt);
      addFrame(new THREE.BoxGeometry(0.5, 0.045, 0.04), 0, 0.22, zOff * 1.4, tilt);
    }
    addFrame(new THREE.BoxGeometry(0.56, 0.055, 0.1), 0, 0.94, 0);

    const fSlate = new THREE.BoxGeometry(0.45, 0.58, 0.022);
    fSlate.rotateX(-0.17);
    fSlate.translate(0, 0.52, 0.095);
    slateParts.push(fSlate);

    const bSlate = new THREE.BoxGeometry(0.45, 0.58, 0.022);
    bSlate.rotateX(0.17);
    bSlate.translate(0, 0.52, -0.095);
    slateParts.push(bSlate);

    const frameMesh = new THREE.Mesh(trackGeo(mergeParts(frameParts)), materials.weatheredTrim);
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    sb.add(frameMesh);

    const slateMesh = new THREE.Mesh(trackGeo(mergeParts(slateParts)), materials.signSlate);
    slateMesh.receiveShadow = true;
    sb.add(slateMesh);

    // Subtle tiny glowing warm menu lamp strip under top hood (not a giant peach slab)
    const lampStripGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.04, 0.028));
    lampStripGeo.rotateX(-0.17);
    lampStripGeo.translate(0, 0.76, 0.065);
    const lampStrip = new THREE.Mesh(lampStripGeo, materials.lanternGold);
    sb.add(lampStrip);

    return sb;
  }

  // --- 3) Ceramic Umbrella Stand with Furled Oiled-Paper Umbrellas + Dark Weathered Timber Bench ---
  function buildUmbrellaStand(name: string): THREE.Group {
    const stand = new THREE.Group();
    stand.name = name;

    const potGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.12, 0.5, 14));
    potGeo.translate(0, 0.25, 0);
    const pot = new THREE.Mesh(potGeo, materials.signSlate);
    pot.castShadow = true;
    pot.receiveShadow = true;
    stand.add(pot);

    const umbParts: THREE.BufferGeometry[] = [];
    const addUmb = (tiltX: number, tiltZ: number, ox: number, oz: number) => {
      const shaft = new THREE.CylinderGeometry(0.012, 0.012, 0.78, 6);
      shaft.translate(0, 0.56, 0);
      shaft.rotateX(tiltX);
      shaft.rotateZ(tiltZ);
      shaft.translate(ox, 0, oz);
      umbParts.push(shaft);

      const cloth = new THREE.ConeGeometry(0.055, 0.56, 8);
      cloth.rotateX(Math.PI);
      cloth.translate(0, 0.5, 0);
      cloth.rotateX(tiltX);
      cloth.rotateZ(tiltZ);
      cloth.translate(ox, 0, oz);
      umbParts.push(cloth);
    };
    addUmb(0.14, 0.1, 0.02, 0.02);
    addUmb(-0.12, -0.12, -0.02, -0.02);

    const umbMesh = new THREE.Mesh(trackGeo(mergeParts(umbParts)), materials.norenBurgundy);
    umbMesh.castShadow = true;
    stand.add(umbMesh);

    return stand;
  }

  function buildTimberBench(name: string): THREE.Group {
    const bench = new THREE.Group();
    bench.name = name;
    const parts: THREE.BufferGeometry[] = [];
    const addBox = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(g);
    };
    // Seat planks + leg trestles + stretcher bar
    addBox(0.38, 0.055, 1.15, 0, 0.44, 0);
    addBox(0.32, 0.42, 0.07, 0, 0.21, -0.44);
    addBox(0.32, 0.42, 0.07, 0, 0.21, 0.44);
    addBox(0.08, 0.06, 0.84, 0, 0.16, 0);

    const mesh = new THREE.Mesh(trackGeo(mergeParts(parts)), materials.darkTimber);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bench.add(mesh);
    return bench;
  }

  // Place custom hero props cleanly on landings & lower plaza curb
  const stoneLanternLeft = buildStoneLantern('stone_lantern_lower_left');
  group.add(stoneLanternLeft);
  place(stoneLanternLeft).on(terrain, { x: -1.86, z: -2.65, sink: 0.015, role: 'prop' });

  const stoneLanternRight = buildStoneLantern('stone_lantern_lower_right');
  group.add(stoneLanternRight);
  place(stoneLanternRight).on(terrain, { x: 1.88, z: -7.95, sink: 0.015, role: 'prop' });

  const signboardMid = buildWoodenSignboard('menu_signboard_mid_right');
  signboardMid.rotation.y = -0.35;
  group.add(signboardMid);
  place(signboardMid).on(terrain, { x: 1.72, z: 3.1, sink: 0.01, role: 'prop' });

  const umbrellaStand = buildUmbrellaStand('umbrella_stand_upper_right');
  group.add(umbrellaStand);
  place(umbrellaStand).on(terrain, { x: 1.98, z: 7.42, sink: 0.012, role: 'prop' });

  const timberBench = buildTimberBench('timber_bench_lower_right');
  group.add(timberBench);
  place(timberBench).on(terrain, { x: 1.96, z: -6.35, sink: 0.012, role: 'prop' });

  // --- 3) Load CC0 Poly Haven GLB Props (wooden_barrels_01 & wooden_crate_01) ---
  function prepLoadedModel(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of matList) {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.color.multiplyScalar(0.58);
            m.roughness = Math.min(m.roughness, 0.36);
            m.needsUpdate = true;
            ownedMaterials.push(m);
          }
        }
      }
    });
  }

  const ready = Promise.all([
    stage.gltfLoader.loadAsync('/assets/wooden_barrels_01.glb'),
    stage.gltfLoader.loadAsync('/assets/wooden_crate_01.glb'),
  ])
    .then(([barrelGltf, crateGltf]) => {
      const barrelTemplate = barrelGltf.scene;
      prepLoadedModel(barrelTemplate);

      const crateTemplate = crateGltf.scene;
      prepLoadedModel(crateTemplate);

      const barrel1 = barrelTemplate.clone(true);
      barrel1.name = 'sake_barrel_lower_left_a';
      barrel1.rotation.y = 0.4;
      group.add(barrel1);
      place(barrel1).on(terrain, { x: -1.85, z: -6.2, sink: 0.015, role: 'prop' });

      const barrel2 = barrelTemplate.clone(true);
      barrel2.name = 'sake_barrel_lower_left_b';
      barrel2.scale.setScalar(0.88);
      barrel2.rotation.y = 1.9;
      group.add(barrel2);
      place(barrel2).on(terrain, { x: -1.82, z: -7.08, sink: 0.015, role: 'prop' });

      const barrel3 = barrelTemplate.clone(true);
      barrel3.name = 'sake_barrel_upper_left';
      barrel3.scale.setScalar(0.92);
      barrel3.rotation.y = -0.8;
      group.add(barrel3);
      place(barrel3).on(terrain, { x: -1.86, z: 7.45, sink: 0.015, role: 'prop' });

      const crate1 = crateTemplate.clone(true);
      crate1.name = 'delivery_crate_lower_right';
      crate1.scale.setScalar(0.76);
      crate1.rotation.y = Math.PI / 2 + 0.04;
      group.add(crate1);
      place(crate1).on(terrain, { x: 1.92, z: -4.15, sink: 0.012, role: 'prop' });

      const crate2 = crateTemplate.clone(true);
      crate2.name = 'delivery_crate_mid_left';
      crate2.scale.setScalar(0.68);
      crate2.rotation.y = Math.PI / 2 - 0.06;
      group.add(crate2);
      place(crate2).on(terrain, { x: -1.94, z: 3.1, sink: 0.012, role: 'prop' });
    })
    .catch((err) => {
      console.warn('[alley/props] Failed to load CC0 GLB props:', err);
    });

  return {
    group,
    ready,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
    },
  };
}
