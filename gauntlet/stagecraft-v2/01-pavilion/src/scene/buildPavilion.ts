import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import { createWater, type WaterHandle } from '../stagecraft/water';
import type { CoupledRigHandle } from '../stagecraft/rig';
import type { PavilionMaterials } from '../materials';
import {
  PAVILION_DIMS,
  createBronzeBasinGeometry,
  createCapitalVoluteGeometry,
  createChamferedSquareBlockGeometry,
  createColumnBaseGeometry,
  createColumnCapitalBellGeometry,
  createCurvedArchBayGeometry,
  createCurvedArchivoltGeometry,
  createDomeCofferRingGeometry,
  createDomeRibGeometry,
  createEntablatureGeometry,
  createFlutedShaftGeometry,
  createKeystoneGeometry,
  createOculusBronzeLinerGeometry,
  createOculusCollarGeometry,
  createShallowDomeGeometry,
  createSteppedPlinthGeometry,
} from '../geometry/pavilionGeometry';

export interface PavilionBuildResult {
  heroRoot: THREE.Group;
  plinthMesh: THREE.Mesh;
  water: WaterHandle;
  oculusSpotLight: THREE.SpotLight;
  bounceLight: THREE.PointLight;
  dispose: () => void;
}

function makeMesh(
  name: string,
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geom, mat);
  m.name = name;
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

export function buildPavilion(
  materials: PavilionMaterials,
  rig: CoupledRigHandle,
): PavilionBuildResult {
  const heroRoot = new THREE.Group();
  heroRoot.name = 'pavilion_hero';

  const geometries: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const D = PAVILION_DIMS;
  const dummy = new THREE.Object3D();

  // 1) Monumental 4-step circular travertine plinth + stylobate deck + sunken basin recess
  const plinthGeom = track(createSteppedPlinthGeometry());
  const plinthMesh = makeMesh('pavilion_stepped_plinth', plinthGeom, materials.travertineAshlar);
  heroRoot.add(plinthMesh);

  // 2) Sunken Cast Bronze Basin + 8 rim rosette bosses
  const basinGeom = track(createBronzeBasinGeometry());
  const basinMesh = makeMesh('pavilion_bronze_basin', basinGeom, materials.bronzeBasin);
  heroRoot.add(basinMesh);

  const bossGeom = track(new THREE.TorusGeometry(0.065, 0.022, 10, 20));
  bossGeom.rotateX(Math.PI / 2);
  const basinBosses = new THREE.InstancedMesh(bossGeom, materials.bronzeTrim, D.NUM_COLUMNS);
  basinBosses.name = 'pavilion_basin_rosettes';
  basinBosses.castShadow = true;
  basinBosses.receiveShadow = true;
  for (let i = 0; i < D.NUM_COLUMNS; i++) {
    const theta = i * ((Math.PI * 2) / D.NUM_COLUMNS);
    dummy.position.set(Math.sin(theta) * 2.91, D.BASIN_RIM_Y + 0.012, Math.cos(theta) * 2.91);
    dummy.rotation.set(0, theta, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    basinBosses.setMatrixAt(i, dummy.matrix);
  }
  basinBosses.instanceMatrix.needsUpdate = true;
  heroRoot.add(basinBosses);

  // Subtle bronze architectural inlay ring set flush into the travertine stylobate floor
  const inlayGeom = track(new THREE.RingGeometry(4.26, 4.38, 72));
  inlayGeom.rotateX(-Math.PI / 2);
  const inlayMesh = makeMesh('pavilion_floor_bronze_inlay', inlayGeom, materials.bronzeTrim, false, true);
  inlayMesh.position.y = D.STYLOBATE_Y + 0.004;
  heroRoot.add(inlayMesh);

  // 3) 8 Classical Fluted Columns with Square Plinths, Attic Bases, Capitals & Abacus Slabs
  const colPlinthGeom = track(createChamferedSquareBlockGeometry(0.96, 0.18, 0.022));
  const colBaseGeom = track(createColumnBaseGeometry());
  const colShaftGeom = track(createFlutedShaftGeometry());
  const colCapBellGeom = track(createColumnCapitalBellGeometry());
  const colAbacusGeom = track(createChamferedSquareBlockGeometry(1.04, 0.15, 0.024));
  const colVoluteGeom = track(createCapitalVoluteGeometry());

  const instPlinths = new THREE.InstancedMesh(colPlinthGeom, materials.travertineCarved, D.NUM_COLUMNS);
  const instBases = new THREE.InstancedMesh(colBaseGeom, materials.travertineCarved, D.NUM_COLUMNS);
  const instShafts = new THREE.InstancedMesh(colShaftGeom, materials.travertineCarved, D.NUM_COLUMNS);
  const instCapBells = new THREE.InstancedMesh(colCapBellGeom, materials.travertineCarved, D.NUM_COLUMNS);
  const instAbaci = new THREE.InstancedMesh(colAbacusGeom, materials.travertineCarved, D.NUM_COLUMNS);
  const instVolutes = new THREE.InstancedMesh(colVoluteGeom, materials.travertineCarved, D.NUM_COLUMNS * 2);

  instPlinths.name = 'pavilion_column_plinths';
  instBases.name = 'pavilion_column_bases';
  instShafts.name = 'pavilion_column_shafts';
  instCapBells.name = 'pavilion_column_capitals';
  instAbaci.name = 'pavilion_column_abaci';
  instVolutes.name = 'pavilion_column_volutes';

  for (const inst of [instPlinths, instBases, instShafts, instCapBells, instAbaci, instVolutes]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
  }

  for (let i = 0; i < D.NUM_COLUMNS; i++) {
    const theta = D.COL_ANGLE_OFFSET + i * ((Math.PI * 2) / D.NUM_COLUMNS);
    const cx = Math.sin(theta) * D.COL_RADIUS;
    const cz = Math.cos(theta) * D.COL_RADIUS;

    dummy.rotation.set(0, theta, 0);
    dummy.scale.set(1, 1, 1);

    // Square plinth block on stylobate (y = 0.84 -> 1.02)
    dummy.position.set(cx, D.STYLOBATE_Y, cz);
    dummy.updateMatrix();
    instPlinths.setMatrixAt(i, dummy.matrix);

    // Attic moulded base (y = 1.02 -> 1.32)
    dummy.position.set(cx, D.COL_PLINTH_TOP_Y, cz);
    dummy.updateMatrix();
    instBases.setMatrixAt(i, dummy.matrix);

    // 20-flute entasis shaft (y = 1.32 -> 4.44)
    dummy.position.set(cx, D.COL_BASE_TOP_Y, cz);
    dummy.updateMatrix();
    instShafts.setMatrixAt(i, dummy.matrix);

    // Classical flaring capital bell (y = 4.44 -> 4.80)
    dummy.position.set(cx, D.COL_SHAFT_TOP_Y, cz);
    dummy.updateMatrix();
    instCapBells.setMatrixAt(i, dummy.matrix);

    // Moulded square abacus (y = 4.79 -> 4.94)
    dummy.position.set(cx, D.ARCH_SPRING_Y - 0.15, cz);
    dummy.updateMatrix();
    instAbaci.setMatrixAt(i, dummy.matrix);

    // Twin tangential Ionic/Composite volute bolsters flanking each capital beneath the abacus
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (let s = 0; s < 2; s++) {
      const radialOff = s === 0 ? 0.34 : -0.34;
      dummy.position.set(
        cx + sinT * radialOff,
        D.ARCH_SPRING_Y - 0.21,
        cz + cosT * radialOff,
      );
      dummy.rotation.set(0, theta, 0);
      dummy.updateMatrix();
      instVolutes.setMatrixAt(i * 2 + s, dummy.matrix);
    }
  }

  for (const inst of [instPlinths, instBases, instShafts, instCapBells, instAbaci, instVolutes]) {
    inst.instanceMatrix.needsUpdate = true;
    heroRoot.add(inst);
  }

  // 4) 8 Curved Stone Arches spanning cleanly between adjacent columns (centered at 0, 45, 90, ... deg)
  const archBayGeom = track(createCurvedArchBayGeometry());
  const archivoltGeom = track(createCurvedArchivoltGeometry());
  const keystoneGeom = track(createKeystoneGeometry());

  const instArchBays = new THREE.InstancedMesh(archBayGeom, materials.travertineAshlar, D.NUM_COLUMNS);
  const instArchivolts = new THREE.InstancedMesh(archivoltGeom, materials.travertineCarved, D.NUM_COLUMNS);
  const instKeystones = new THREE.InstancedMesh(keystoneGeom, materials.travertineCarved, D.NUM_COLUMNS);

  instArchBays.name = 'pavilion_arch_bays';
  instArchivolts.name = 'pavilion_archivolts';
  instKeystones.name = 'pavilion_keystones';

  for (const inst of [instArchBays, instArchivolts, instKeystones]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
  }

  const archCrownY = D.ARCH_SPRING_Y + D.ARCH_RISE + 0.14;
  for (let i = 0; i < D.NUM_COLUMNS; i++) {
    const theta = i * ((Math.PI * 2) / D.NUM_COLUMNS);
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, theta, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    instArchBays.setMatrixAt(i, dummy.matrix);
    instArchivolts.setMatrixAt(i, dummy.matrix);

    // Proud tapered keystone at the crown of each arch
    dummy.position.set(Math.sin(theta) * D.COL_RADIUS, archCrownY, Math.cos(theta) * D.COL_RADIUS);
    dummy.rotation.set(0, theta, 0);
    dummy.updateMatrix();
    instKeystones.setMatrixAt(i, dummy.matrix);
  }
  instArchBays.instanceMatrix.needsUpdate = true;
  instArchivolts.instanceMatrix.needsUpdate = true;
  instKeystones.instanceMatrix.needsUpdate = true;
  heroRoot.add(instArchBays, instArchivolts, instKeystones);

  // 5) Circular Entablature + 64 Classical Dentil Blocks + 8 Bronze Frieze Medallions
  const entabGeom = track(createEntablatureGeometry());
  const entabMesh = makeMesh('pavilion_entablature', entabGeom, materials.travertineAshlar);
  heroRoot.add(entabMesh);

  const dentilCount = 64;
  const dentilGeom = track(new THREE.BoxGeometry(0.14, 0.11, 0.18));
  const instDentils = new THREE.InstancedMesh(dentilGeom, materials.travertineCarved, dentilCount);
  instDentils.name = 'pavilion_cornice_dentils';
  instDentils.castShadow = true;
  instDentils.receiveShadow = true;
  for (let i = 0; i < dentilCount; i++) {
    const theta = (i / dentilCount) * Math.PI * 2;
    dummy.position.set(Math.sin(theta) * 6.32, D.ENTAB_BASE_Y + 0.455, Math.cos(theta) * 6.32);
    dummy.rotation.set(0, theta, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    instDentils.setMatrixAt(i, dummy.matrix);
  }
  instDentils.instanceMatrix.needsUpdate = true;
  heroRoot.add(instDentils);

  const friezeMedallionGeom = track(new THREE.CylinderGeometry(0.11, 0.12, 0.06, 20));
  friezeMedallionGeom.rotateX(Math.PI / 2);
  const instFriezeMedallions = new THREE.InstancedMesh(
    friezeMedallionGeom,
    materials.bronzeTrim,
    D.NUM_COLUMNS,
  );
  instFriezeMedallions.name = 'pavilion_frieze_medallions';
  instFriezeMedallions.castShadow = true;
  instFriezeMedallions.receiveShadow = true;
  for (let i = 0; i < D.NUM_COLUMNS; i++) {
    const theta = D.COL_ANGLE_OFFSET + i * ((Math.PI * 2) / D.NUM_COLUMNS);
    dummy.position.set(Math.sin(theta) * 6.21, D.ENTAB_BASE_Y + 0.335, Math.cos(theta) * 6.21);
    dummy.rotation.set(0, theta, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    instFriezeMedallions.setMatrixAt(i, dummy.matrix);
  }
  instFriezeMedallions.instanceMatrix.needsUpdate = true;
  heroRoot.add(instFriezeMedallions);

  // 6) Ribbed Shallow Dome Shell + 16 Exterior Ribs + 16 Interior Vault Ribs + 2 Coffer Rings + Oculus Collar & Bronze Liner
  const domeGeom = track(createShallowDomeGeometry());
  const domeMesh = makeMesh('pavilion_shallow_dome', domeGeom, materials.travertineAshlar);
  heroRoot.add(domeMesh);

  const ribCount = 16; // 8 primary over columns + 8 secondary over arch crowns
  const extRibGeom = track(createDomeRibGeometry('exterior'));
  const intRibGeom = track(createDomeRibGeometry('interior'));
  const instExtRibs = new THREE.InstancedMesh(extRibGeom, materials.travertineCarved, ribCount);
  const instIntRibs = new THREE.InstancedMesh(intRibGeom, materials.travertineDomeInterior, ribCount);
  instExtRibs.name = 'pavilion_dome_exterior_ribs';
  instIntRibs.name = 'pavilion_dome_interior_ribs';
  instExtRibs.castShadow = true;
  instExtRibs.receiveShadow = true;
  instIntRibs.castShadow = true;
  instIntRibs.receiveShadow = true;

  for (let i = 0; i < ribCount; i++) {
    const theta = i * ((Math.PI * 2) / ribCount);
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, theta, 0);
    // Primary ribs (odd indices align with columns at 22.5 + k*45) slightly bolder than secondary ribs
    const isPrimary = i % 2 === 1;
    dummy.scale.set(isPrimary ? 1.15 : 0.88, 1, 1);
    dummy.updateMatrix();
    instExtRibs.setMatrixAt(i, dummy.matrix);
    instIntRibs.setMatrixAt(i, dummy.matrix);
  }
  instExtRibs.instanceMatrix.needsUpdate = true;
  instIntRibs.instanceMatrix.needsUpdate = true;
  heroRoot.add(instExtRibs, instIntRibs);

  const cofferRing1 = makeMesh(
    'pavilion_dome_coffer_ring_lower',
    track(createDomeCofferRingGeometry(0.34)),
    materials.travertineDomeInterior,
  );
  const cofferRing2 = makeMesh(
    'pavilion_dome_coffer_ring_upper',
    track(createDomeCofferRingGeometry(0.68)),
    materials.travertineDomeInterior,
  );
  heroRoot.add(cofferRing1, cofferRing2);

  const oculusCollarGeom = track(createOculusCollarGeometry());
  const oculusCollarMesh = makeMesh('pavilion_oculus_collar', oculusCollarGeom, materials.travertineCarved);
  heroRoot.add(oculusCollarMesh);

  const oculusBronzeGeom = track(createOculusBronzeLinerGeometry());
  const oculusBronzeMesh = makeMesh('pavilion_oculus_bronze_liner', oculusBronzeGeom, materials.bronzeTrim);
  heroRoot.add(oculusBronzeMesh);

  // Tag the complete monumental pavilion assembly as the primary hero grounded on the courtyard terrace
  setStagecraftMeta(heroRoot, {
    role: 'hero',
    relation: { kind: 'groundedOn', targetName: 'courtyard_terrace', sink: 0.04 },
  });

  // 7) Calm sun-lit reflective water pool inside the sunken bronze basin (1-Reflector budget!)
  const water = createWater({
    mode: 'reflective-pool',
    waterLevel: D.WATER_LEVEL,
    size: { radius: D.WATER_RADIUS },
    deepColor: '#221a0f',
    shallowColor: '#8c5d26',
    roughness: 0.04,
    waveSpeed: 0.22,
    waveScale: 2.0,
    caustics: true,
    shoreFoam: false,
    reflectionScale: 0.5,
    reflectionExcludeLayers: [2],
    sunDirection: rig.sunDirection,
    sunColor: rig.sunLight.color,
    opacity: 0.9,
  });

  // 8) Concentrated golden sunlight SpotLight channeled through the central oculus onto the sunken bronze basin
  const dropY = D.OCULUS_Y - D.WATER_LEVEL;
  const horizScale = dropY / Math.max(rig.sunDirection.y, 0.2);
  const strikeX = -rig.sunDirection.x * horizScale;
  const strikeZ = -rig.sunDirection.z * horizScale;

  const oculusSpotLight = new THREE.SpotLight('#ffba5c', 62.0, 16.5, 0.34, 0.62, 1.35);
  oculusSpotLight.name = 'pavilion_oculus_spotlight';
  oculusSpotLight.position.set(0, D.OCULUS_Y + 0.35, 0);
  oculusSpotLight.target.position.set(strikeX, D.WATER_LEVEL, strikeZ);
  oculusSpotLight.castShadow = false;

  // 9) Warm golden radiosity bounce light from the sunlit bronze basin up into the ribbed dome soffit
  const bounceLight = new THREE.PointLight('#ffa947', 9.5, 14.5, 1.75);
  bounceLight.name = 'pavilion_basin_sun_bounce';
  bounceLight.position.set(
    THREE.MathUtils.clamp(strikeX, -1.6, 1.6),
    D.WATER_LEVEL + 0.72,
    THREE.MathUtils.clamp(strikeZ, -1.6, 1.6),
  );
  bounceLight.castShadow = false;

  return {
    heroRoot,
    plinthMesh,
    water,
    oculusSpotLight,
    bounceLight,
    dispose() {
      water.dispose();
      oculusSpotLight.dispose();
      bounceLight.dispose();
      for (const g of geometries) g.dispose();
    },
  };
}
