import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { place } from '@stagecraft/layout';
import type { StageHandle } from './stagecraft';
import type { AtriumMaterials } from './materials';
import type { AtriumArchitectureHandle } from './atriumArchitecture';

export interface HeroMonolithHandle {
  heroRoot: THREE.Group;
  stoneDais: THREE.Group;
  bronzeMonolith: THREE.Group;
  steppingStones: THREE.Mesh[];
  uplightFixtures: THREE.Group[];
  shadowCasters: THREE.Object3D[];
  loadNicheVessels(): Promise<void>;
  dispose(): void;
}

function createExtrudedSlab(
  points: Array<[number, number]>,
  depth: number,
  bevelSize = 0.025,
  bevelThickness = 0.025,
  bevelSegments = 2,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, depth - bevelThickness * 2),
    bevelEnabled: true,
    bevelSegments,
    steps: 1,
    bevelSize,
    bevelThickness,
  });
  geom.translate(0, 0, -(depth - bevelThickness * 2) * 0.5);
  geom.computeVertexNormals();
  return geom;
}

function mergeGroupParts(
  parent: THREE.Group,
  parts: Array<{ geom: THREE.BufferGeometry; mat: THREE.Material; castShadow?: boolean; receiveShadow?: boolean }>,
  geometries: THREE.BufferGeometry[],
  prefix: string,
): void {
  const buckets = new Map<
    THREE.Material,
    { geoms: THREE.BufferGeometry[]; castShadow: boolean; receiveShadow: boolean }
  >();
  for (const p of parts) {
    let b = buckets.get(p.mat);
    if (!b) {
      b = {
        geoms: [],
        castShadow: p.castShadow ?? true,
        receiveShadow: p.receiveShadow ?? true,
      };
      buckets.set(p.mat, b);
    }
    b.geoms.push(p.geom);
  }
  let idx = 0;
  for (const [mat, b] of buckets.entries()) {
    const merged = mergeGeometries(b.geoms, false);
    for (const g of b.geoms) g.dispose();
    if (!merged) continue;
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `${prefix}_mesh_${idx++}`;
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    parent.add(mesh);
  }
}

/**
 * Builds the multi-tiered honed granite stone dais rising cleanly out of the shallow flooded floor.
 * Total height = 0.72m (world Y: -0.10 .. +0.62 when placed on floorSlab).
 */
function buildStoneDais(
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'stone_dais';

  const parts: Array<{ geom: THREE.BufferGeometry; mat: THREE.Material; castShadow?: boolean; receiveShadow?: boolean }> = [];
  const pushBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push({ geom: g, mat, castShadow, receiveShadow: true });
  };

  // Tier 1: Lower waterline dark granite apron (5.6m x 5.6m, local Y: 0 .. 0.26)
  pushBox(5.6, 0.26, 5.6, 0, 0.13, 0, materials.darkStoneTrim);

  // Tier 2 undercut shadow reveal riser (local Y: 0.26 .. 0.32)
  pushBox(4.42, 0.06, 4.42, 0, 0.29, 0, materials.darkStoneTrim);

  // Tier 2: Cantilevered middle honed granite terrace (4.68m x 4.68m, local Y: 0.32 .. 0.50)
  pushBox(4.68, 0.18, 4.68, 0, 0.41, 0, materials.daisStone);

  // Tier 3 undercut shadow reveal riser (local Y: 0.50 .. 0.56)
  pushBox(3.48, 0.06, 3.48, 0, 0.53, 0, materials.darkStoneTrim);

  // Tier 3: Upper sanctuary granite plinth deck (3.76m x 3.76m, local Y: 0.56 .. 0.72)
  pushBox(3.76, 0.16, 3.76, 0, 0.64, 0, materials.daisStone);

  // Flush recessed burnished bronze perimeter inlay frame around upper dais table
  const inlaySpan = 2.74;
  const inlayBar = 0.055;
  const inlayH = 0.012;
  const inlayY = 0.72 - inlayH * 0.4;
  for (const sign of [-1, 1] as const) {
    pushBox(inlaySpan, inlayH, inlayBar, 0, inlayY, sign * (inlaySpan * 0.5 - inlayBar * 0.5), materials.burnishedBronze, false);
    pushBox(inlayBar, inlayH, inlaySpan - inlayBar * 2, sign * (inlaySpan * 0.5 - inlayBar * 0.5), inlayY, 0, materials.burnishedBronze, false);
  }

  mergeGroupParts(group, parts, geometries, 'stone_dais');
  return group;
}

/**
 * Builds the hero weathered cast-bronze monolith:
 * a monumental split-cleft sculptural stele with beveled chamfers, tapered brutalist profile,
 * open vertical light slot bridged by burnished bronze tie-bars, and forged mounting plinth.
 * Total height = 4.68m (world Y: +0.62 .. +5.30).
 */
function buildBronzeMonolith(
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'bronze_monolith';

  const parts: Array<{ geom: THREE.BufferGeometry; mat: THREE.Material }> = [];

  // 1) Forged dark basalt & bronze mounting plinth collar (local Y: 0 .. 0.24)
  const plinthBase = new THREE.BoxGeometry(1.96, 0.14, 1.12);
  plinthBase.translate(0, 0.07, 0);
  parts.push({ geom: plinthBase, mat: materials.darkStoneTrim });

  const collar = new THREE.BoxGeometry(1.76, 0.1, 0.92);
  collar.translate(0, 0.19, 0);
  parts.push({ geom: collar, mat: materials.burnishedBronze });

  // 2) Solid cast-bronze lower core uniting both monolithic blades (local Y: 0.24 .. 1.32)
  const coreGeom = createExtrudedSlab(
    [
      [-0.84, 0.24],
      [0.84, 0.24],
      [0.79, 1.32],
      [-0.79, 1.32],
    ],
    0.8,
    0.032,
    0.032,
    2,
  );
  parts.push({ geom: coreGeom, mat: materials.weatheredBronze });

  // 3) Twin monumental tapered cast-bronze blades framing an open 0.21m vertical light cleft
  const leftBladeGeom = createExtrudedSlab(
    [
      [-0.79, 1.28],
      [-0.105, 1.28],
      [-0.095, 4.66],
      [-0.66, 4.48],
    ],
    0.74,
    0.036,
    0.036,
    2,
  );
  parts.push({ geom: leftBladeGeom, mat: materials.weatheredBronze });

  const rightBladeGeom = createExtrudedSlab(
    [
      [0.105, 1.28],
      [0.79, 1.28],
      [0.66, 4.32],
      [0.095, 4.56],
    ],
    0.74,
    0.036,
    0.036,
    2,
  );
  parts.push({ geom: rightBladeGeom, mat: materials.weatheredBronze });

  // 4) Recessed burnished-bronze inner cleft tie-blocks & vertical inner edge liners
  //    leaving open daylight/warm-apse slits through the heart of the monolith!
  for (const ty of [2.18, 3.38]) {
    const tie = new THREE.BoxGeometry(0.24, 0.14, 0.42);
    tie.translate(0, ty, 0);
    parts.push({ geom: tie, mat: materials.burnishedBronze });
  }
  for (const sign of [-1, 1] as const) {
    const liner = new THREE.BoxGeometry(0.03, 3.1, 0.62);
    liner.translate(sign * 0.1, 2.86, 0);
    parts.push({ geom: liner, mat: materials.burnishedBronze });
  }

  // 5) Horizontal cast-foundry structural tension bands along outer flanks
  const bandHeights = [1.32, 2.38, 3.44];
  for (const by of bandHeights) {
    const t = (by - 1.28) / 3.2;
    const halfW = THREE.MathUtils.lerp(0.81, 0.69, t);
    for (const sign of [-1, 1] as const) {
      const rib = new THREE.BoxGeometry(0.055, 0.065, 0.78);
      rib.translate(sign * halfW, by, 0);
      parts.push({ geom: rib, mat: materials.burnishedBronze });
    }
  }

  mergeGroupParts(group, parts, geometries, 'bronze_monolith');
  return group;
}

/**
 * Compact low-profile blackened-bronze architectural floor uplight fixture with frosted warm lens.
 */
function buildUplightFixture(
  index: number,
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = `dais_uplight_${index}`;

  const bodyGeom = new THREE.CylinderGeometry(0.1, 0.12, 0.16, 18);
  geometries.push(bodyGeom);
  const body = new THREE.Mesh(bodyGeom, materials.fixtureMetal);
  body.position.set(0, 0.08, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const bezelGeom = new THREE.CylinderGeometry(0.088, 0.098, 0.03, 18);
  geometries.push(bezelGeom);
  const bezel = new THREE.Mesh(bezelGeom, materials.burnishedBronze);
  bezel.position.set(0, 0.17, 0);
  group.add(bezel);

  const lensGeom = new THREE.CylinderGeometry(0.072, 0.072, 0.012, 18);
  geometries.push(lensGeom);
  const lens = new THREE.Mesh(lensGeom, materials.warmLensEmissive);
  lens.position.set(0, 0.184, 0);
  lens.castShadow = false;
  lens.receiveShadow = false;
  group.add(lens);

  return group;
}

export function createHeroMonolith(
  stage: StageHandle,
  materials: AtriumMaterials,
  arch: AtriumArchitectureHandle,
): HeroMonolithHandle {
  const heroRoot = new THREE.Group();
  heroRoot.name = 'atrium_hero_sanctuary';

  const geometries: THREE.BufferGeometry[] = [];
  const loadedVessels: THREE.Object3D[] = [];
  const shadowCasters: THREE.Object3D[] = [];

  const DAIS_Z = -0.6;

  // 1) Raised multi-tiered honed stone dais
  const stoneDais = buildStoneDais(materials, geometries);
  heroRoot.add(stoneDais);
  place(stoneDais).on(arch.floorSlab, { x: 0, z: DAIS_Z, role: 'hero' });
  shadowCasters.push(stoneDais);

  // 2) Hero weathered bronze monolith grounded squarely on top of the stone dais
  const bronzeMonolith = buildBronzeMonolith(materials, geometries);
  heroRoot.add(bronzeMonolith);
  place(bronzeMonolith).on(stoneDais, { x: 0, z: DAIS_Z, role: 'hero' });
  shadowCasters.push(bronzeMonolith);

  // 3) 4 subtle warm architectural uplight bollards grounded on the stone dais apron corners
  const uplightFixtures: THREE.Group[] = [];
  const uplightOffsets: Array<[number, number]> = [
    [-2.54, DAIS_Z - 2.54],
    [2.54, DAIS_Z - 2.54],
    [-2.54, DAIS_Z + 2.54],
    [2.54, DAIS_Z + 2.54],
  ];
  for (let i = 0; i < uplightOffsets.length; i++) {
    const [ux, uz] = uplightOffsets[i];
    const fixture = buildUplightFixture(i, materials, geometries);
    heroRoot.add(fixture);
    place(fixture).on(stoneDais, { x: ux, z: uz, role: 'prop' });
    uplightFixtures.push(fixture);
  }

  // 4) Monolithic approach stepping stones emerging from the shallow reflective water
  const steppingStones: THREE.Mesh[] = [];
  const stepZPositions = [3.08, 4.46];
  for (let i = 0; i < stepZPositions.length; i++) {
    const stepGeom = createExtrudedSlab(
      [
        [-1.16, 0.0],
        [1.16, 0.0],
        [1.16, 0.22],
        [-1.16, 0.22],
      ],
      0.92,
      0.015,
      0.015,
      1,
    );
    geometries.push(stepGeom);
    const stepMesh = new THREE.Mesh(stepGeom, materials.daisStone);
    stepMesh.name = `approach_step_stone_${i}`;
    stepMesh.castShadow = true;
    stepMesh.receiveShadow = true;
    arch.root.add(stepMesh);
    place(stepMesh).on(arch.floorSlab, { x: 0, z: stepZPositions[i], role: 'support' });
    steppingStones.push(stepMesh);
    shadowCasters.push(stepMesh);
  }

  // 5) Load CC0 Meshopt brass_vase_03.glb museum vessels into the central East & West wall niches
  async function loadNicheVessels(): Promise<void> {
    try {
      const gltf = await stage.gltfLoader.loadAsync('/assets/brass_vase_03.glb');
      const template = gltf.scene;
      template.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      const westVessel = template;
      westVessel.name = 'niche_vessel_west';
      arch.root.add(westVessel);
      place(westVessel).on(arch.westNichePedestal, { x: -9.5, z: 0.0, role: 'prop' });
      loadedVessels.push(westVessel);
      shadowCasters.push(westVessel);

      const eastVessel = template.clone(true);
      eastVessel.name = 'niche_vessel_east';
      eastVessel.rotation.y = Math.PI * 0.65;
      arch.root.add(eastVessel);
      place(eastVessel).on(arch.eastNichePedestal, { x: 9.5, z: 0.0, role: 'prop' });
      loadedVessels.push(eastVessel);
      shadowCasters.push(eastVessel);
    } catch (err) {
      console.warn('[02-atrium] Could not load brass_vase_03.glb:', err);
    }
  }

  return {
    heroRoot,
    stoneDais,
    bronzeMonolith,
    steppingStones,
    uplightFixtures,
    shadowCasters,
    loadNicheVessels,
    dispose() {
      for (const v of loadedVessels) {
        v.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            m.geometry?.dispose();
          }
        });
      }
      for (const g of geometries) g.dispose();
    },
  };
}
