import * as THREE from 'three';
import type { GalleryMaterials } from './materials';

export interface PlinthSpec {
  name: string;
  width: number;
  depth: number;
  height: number;
}

export interface PlinthBuildResult {
  group: THREE.Group;
  dispose(): void;
}

/**
 * Builds a single monolithic matte architectural concrete exhibition plinth
 * with a recessed dark shadow-toe base, crisp chamfered top deck, and an
 * understated museum identification plaque. Local origin rests flush at y = 0.
 */
export function createExhibitionPlinth(
  spec: PlinthSpec,
  materials: GalleryMaterials,
): PlinthBuildResult {
  const geometries: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const group = new THREE.Group();
  group.name = spec.name;

  const toeH = 0.036;
  const toeInset = 0.036;
  const bevel = 0.008;

  // 1. Recessed shadow-toe plinth base (y = 0 .. toeH)
  const toeGeo = trackGeo(
    new THREE.BoxGeometry(spec.width - toeInset * 2, toeH, spec.depth - toeInset * 2),
  );
  const toe = new THREE.Mesh(toeGeo, materials.darkBronzeReveal);
  toe.name = `${spec.name}_toe`;
  toe.position.y = toeH * 0.5;
  toe.castShadow = true;
  toe.receiveShadow = true;
  group.add(toe);

  // 2. Monolithic cast-concrete shaft (toeH .. spec.height - bevel)
  const mainH = spec.height - toeH - bevel;
  const mainGeo = trackGeo(new THREE.BoxGeometry(spec.width, mainH, spec.depth));
  const mainBody = new THREE.Mesh(mainGeo, materials.concretePlinth);
  mainBody.name = `${spec.name}_body`;
  mainBody.position.y = toeH + mainH * 0.5;
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  group.add(mainBody);

  // 3. Crisp chamfered top deck slab (ending flush at y = spec.height)
  const topCapGeo = trackGeo(
    new THREE.BoxGeometry(spec.width - bevel * 2, bevel, spec.depth - bevel * 2),
  );
  const topCap = new THREE.Mesh(topCapGeo, materials.concretePlinth);
  topCap.name = `${spec.name}_top_cap`;
  topCap.position.y = spec.height - bevel * 0.5;
  topCap.castShadow = true;
  topCap.receiveShadow = true;
  group.add(topCap);

  // 4. Understated museum identification plaque mounted cleanly on the front (+Z) face
  const plaqueW = 0.135;
  const plaqueH = 0.062;
  const plaqueD = 0.004;
  const plaqueFrameGeo = trackGeo(new THREE.BoxGeometry(plaqueW + 0.008, plaqueH + 0.008, plaqueD));
  const plaqueFrame = new THREE.Mesh(plaqueFrameGeo, materials.darkBronzeReveal);
  plaqueFrame.name = `${spec.name}_plaque_frame`;
  plaqueFrame.position.set(0, spec.height - 0.165, spec.depth * 0.5 + plaqueD * 0.5);
  plaqueFrame.castShadow = false;
  plaqueFrame.receiveShadow = true;
  group.add(plaqueFrame);

  const plaqueGeo = trackGeo(new THREE.BoxGeometry(plaqueW, plaqueH, 0.002));
  const plaque = new THREE.Mesh(plaqueGeo, materials.museumPlaque);
  plaque.name = `${spec.name}_plaque`;
  plaque.position.set(0, spec.height - 0.165, spec.depth * 0.5 + plaqueD + 0.001);
  plaque.castShadow = false;
  plaque.receiveShadow = true;
  group.add(plaque);

  return {
    group,
    dispose(): void {
      for (const g of geometries) {
        g.dispose();
      }
    },
  };
}
