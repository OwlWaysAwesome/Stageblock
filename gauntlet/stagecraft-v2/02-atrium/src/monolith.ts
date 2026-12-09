import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { place } from '@stagecraft/layout';
import type { AtriumMaterials } from './materials';

export const DAIS_CENTER_Z = -1.0;

export interface DaisAndMonolithHandle {
  daisBase: THREE.Mesh;
  daisBronzePlinth: THREE.Mesh;
  daisUpper: THREE.Mesh;
  daisPedestal: THREE.Mesh;
  steppingSlabs: THREE.Mesh[];
  heroRoot: THREE.Group;
  daisUplightCoords: Array<{ x: number; z: number }>;
  shadowCasters: THREE.Object3D[];
  dispose(): void;
}

function createBeveledSlabGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.03,
): THREE.ExtrudeGeometry {
  const hw = Math.max(0.05, width * 0.5 - bevel);
  const hd = Math.max(0.05, depth * 0.5 - bevel);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const innerH = Math.max(0.02, height - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerH,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });

  // Rotate from XY-extruded-Z to XZ-extruded-Y, centered in X/Z with bottom at local y = 0
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    const cx = (geo.boundingBox.min.x + geo.boundingBox.max.x) * 0.5;
    const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5;
    const minY = geo.boundingBox.min.y;
    geo.translate(-cx, -minY, -cz);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

function createExtrudedSteleGeometry(
  pts: Array<[number, number]>,
  depth: number,
  bevelThickness = 0.045,
  bevelSize = 0.035,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.08, depth - bevelThickness * 2),
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: 2,
  });

  geo.computeBoundingBox();
  if (geo.boundingBox) {
    const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5;
    const minY = geo.boundingBox.min.y;
    geo.translate(0, -minY, -cz);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

export function buildDaisAndMonolith(
  scene: THREE.Scene,
  basinFloor: THREE.Mesh,
  materials: AtriumMaterials,
): DaisAndMonolithHandle {
  const disposableGeos: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };

  // 1) Raised Multi-Tiered Brutalist Stone Dais
  const daisBase = new THREE.Mesh(
    track(createBeveledSlabGeometry(6.6, 0.40, 6.6, 0.03)),
    materials.darkStone,
  );
  daisBase.name = 'dais_base';
  daisBase.castShadow = true;
  daisBase.receiveShadow = true;
  scene.add(daisBase);
  place(daisBase).on(basinFloor, { x: 0, z: DAIS_CENTER_Z, sink: 0.01, role: 'support' });

  const daisBronzePlinth = new THREE.Mesh(
    track(createBeveledSlabGeometry(5.36, 0.06, 5.36, 0.012)),
    materials.darkBronzeTrim,
  );
  daisBronzePlinth.name = 'dais_bronze_plinth';
  daisBronzePlinth.castShadow = true;
  daisBronzePlinth.receiveShadow = true;
  scene.add(daisBronzePlinth);
  place(daisBronzePlinth).on(daisBase, { x: 0, z: DAIS_CENTER_Z, sink: 0.005, role: 'support' });

  const daisUpper = new THREE.Mesh(
    track(createBeveledSlabGeometry(5.10, 0.24, 5.10, 0.025)),
    materials.darkStone,
  );
  daisUpper.name = 'dais_upper';
  daisUpper.castShadow = true;
  daisUpper.receiveShadow = true;
  scene.add(daisUpper);
  place(daisUpper).on(daisBronzePlinth, { x: 0, z: DAIS_CENTER_Z, sink: 0.005, role: 'support' });

  const daisPedestal = new THREE.Mesh(
    track(createBeveledSlabGeometry(2.55, 0.18, 1.80, 0.02)),
    materials.darkStone,
  );
  daisPedestal.name = 'dais_pedestal';
  daisPedestal.castShadow = true;
  daisPedestal.receiveShadow = true;
  scene.add(daisPedestal);
  place(daisPedestal).on(daisUpper, { x: 0, z: DAIS_CENTER_Z, sink: 0.005, role: 'support' });

  // 2) Ceremonial Stone Stepping Slabs leading across the shallow dark flooded floor
  const steppingSlabs: THREE.Mesh[] = [];
  const stepZList = [3.35, 4.85, 6.35];
  const stepGeo = track(createBeveledSlabGeometry(2.25, 0.30, 0.90, 0.025));

  for (let i = 0; i < stepZList.length; i++) {
    const slab = new THREE.Mesh(stepGeo, materials.darkStone);
    slab.name = `stepping_slab_${i}`;
    slab.castShadow = true;
    slab.receiveShadow = true;
    scene.add(slab);
    place(slab).on(basinFloor, { x: 0, z: stepZList[i], sink: 0.01, role: 'support' });
    steppingSlabs.push(slab);
  }

  // 3) Hero: Weathered Cast-Bronze Split Monolith (role: 'hero')
  const heroRoot = new THREE.Group();
  heroRoot.name = 'bronze_monolith';

  // Cast-bronze beveled anchor collar base (local y = 0 to 0.22)
  const shoeH = 0.22;
  const shoe = new THREE.Mesh(
    track(createBeveledSlabGeometry(1.96, shoeH, 1.06, 0.025)),
    materials.darkBronzeTrim,
  );
  shoe.name = 'monolith_anchor_shoe';
  shoe.castShadow = true;
  shoe.receiveShadow = true;
  heroRoot.add(shoe);

  // Primary West Bronze Stele (tall tapered brutalist blade with angled skylight-catching crown)
  const westSteleGeo = track(
    createExtrudedSteleGeometry(
      [
        [-0.86, 0.0],
        [-0.10, 0.0],
        [-0.10, 4.18],
        [-0.72, 3.88],
        [-0.78, 2.45],
        [-0.86, 2.15],
      ],
      0.72,
      0.045,
      0.035,
    ),
  );
  const westStele = new THREE.Mesh(westSteleGeo, materials.weatheredBronze);
  westStele.name = 'monolith_stele_west';
  westStele.position.set(0, shoeH - 0.01, 0);
  westStele.castShadow = true;
  westStele.receiveShadow = true;
  heroRoot.add(westStele);

  // Companion East Bronze Stele (separated by 18cm luminous vertical cleft, stepped shoulder crown)
  const eastSteleGeo = track(
    createExtrudedSteleGeometry(
      [
        [0.10, 0.0],
        [0.84, 0.0],
        [0.84, 1.45],
        [0.74, 1.68],
        [0.68, 3.55],
        [0.10, 3.74],
      ],
      0.66,
      0.045,
      0.035,
    ),
  );
  const eastStele = new THREE.Mesh(eastSteleGeo, materials.weatheredBronze);
  eastStele.name = 'monolith_stele_east';
  eastStele.position.set(0, shoeH - 0.01, -0.02);
  eastStele.castShadow = true;
  eastStele.receiveShadow = true;
  heroRoot.add(eastStele);

  // Merge recessed cleft bridges & horizontal relief ribs into 1 cast-bronze detail mesh (fewer draw calls)
  const detailParts: THREE.BufferGeometry[] = [];
  for (const by of [1.55, 2.95]) {
    const g = new THREE.BoxGeometry(0.28, 0.14, 0.34);
    g.translate(0, by, -0.02);
    detailParts.push(g);
  }
  for (const ry of [1.25, 2.52, 3.40]) {
    const g = new THREE.BoxGeometry(0.62, 0.065, 0.78);
    g.translate(-0.46, ry, 0);
    detailParts.push(g);
  }
  for (const ry of [1.05, 2.18, 3.12]) {
    const g = new THREE.BoxGeometry(0.54, 0.065, 0.72);
    g.translate(0.43, ry, -0.02);
    detailParts.push(g);
  }
  const mergedDetails = mergeGeometries(detailParts, false);
  for (const g of detailParts) g.dispose();
  if (mergedDetails) {
    track(mergedDetails);
    const detailsMesh = new THREE.Mesh(mergedDetails, materials.darkBronzeTrim);
    detailsMesh.name = 'monolith_bronze_details';
    detailsMesh.castShadow = true;
    detailsMesh.receiveShadow = true;
    heroRoot.add(detailsMesh);
  }

  // Subtle architectural gallery yaw (-7°) so bronze facets & bevels catch raking skylight & uplight reflections
  heroRoot.rotation.y = THREE.MathUtils.degToRad(-7);

  // Ground monolith cleanly onto daisPedestal as our primary heroRoot
  scene.add(heroRoot);
  place(heroRoot).on(daisPedestal, { x: 0, z: DAIS_CENTER_Z, sink: 0.005, role: 'hero' });

  const daisUplightCoords = [
    { x: -1.92, z: DAIS_CENTER_Z + 1.92 },
    { x: 1.92, z: DAIS_CENTER_Z + 1.92 },
    { x: -1.92, z: DAIS_CENTER_Z - 1.92 },
    { x: 1.92, z: DAIS_CENTER_Z - 1.92 },
  ];

  const shadowCasters: THREE.Object3D[] = [
    daisBase,
    daisUpper,
    daisPedestal,
    ...steppingSlabs,
    heroRoot,
  ];

  function dispose(): void {
    for (const g of disposableGeos) {
      g.dispose();
    }
    disposableGeos.length = 0;
    scene.remove(daisBase);
    scene.remove(daisBronzePlinth);
    scene.remove(daisUpper);
    scene.remove(daisPedestal);
    scene.remove(heroRoot);
    for (const slab of steppingSlabs) scene.remove(slab);
  }

  return {
    daisBase,
    daisBronzePlinth,
    daisUpper,
    daisPedestal,
    steppingSlabs,
    heroRoot,
    daisUplightCoords,
    shadowCasters,
    dispose,
  };
}
