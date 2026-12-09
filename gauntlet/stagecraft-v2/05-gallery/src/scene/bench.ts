import * as THREE from 'three';
import type { GalleryMaterials } from './materials';

export interface BenchBuildResult {
  group: THREE.Group;
  dispose(): void;
}

/**
 * Creates a low cantilevered pale-oak museum bench (2.60m x 0.56m x 0.43m)
 * with paired beveled solid-oak seat planks separated by a central shadow reveal,
 * inset sculpted oak blade legs, and a recessed blackened-steel torsion spine.
 * Local origin rests flush at y = 0.
 */
export function createCantileveredOakBench(materials: GalleryMaterials): BenchBuildResult {
  const geometries: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const group = new THREE.Group();
  group.name = 'cantilevered_oak_bench';

  const totalLen = 2.6;
  const seatHeight = 0.43;
  const plankThick = 0.064;
  const plankDepth = 0.265;
  const centerGap = 0.024;
  const legHeight = seatHeight - plankThick; // 0.366
  const legOffsetX = 0.72; // leaves bold 0.58m cantilevers on each side
  const glideH = 0.008;

  // Helper to build a chamfered horizontal oak plank along X
  const buildBeveledPlank = (length: number, thick: number, depth: number): THREE.BufferGeometry => {
    const bevel = 0.006;
    const w = depth - bevel * 2;
    const h = thick - bevel * 2;
    const shape = new THREE.Shape();
    shape.moveTo(-w * 0.5, -h * 0.5);
    shape.lineTo(w * 0.5, -h * 0.5);
    shape.lineTo(w * 0.5, h * 0.5);
    shape.lineTo(-w * 0.5, h * 0.5);
    shape.closePath();

    const extrude = new THREE.ExtrudeGeometry(shape, {
      depth: length - bevel * 2,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 4,
    });
    // Center along Z, then rotate so extrusion length runs along X and width along Z
    extrude.translate(0, 0, -(length - bevel * 2) * 0.5);
    extrude.rotateY(Math.PI * 0.5);
    extrude.computeVertexNormals();
    return trackGeo(extrude);
  };

  // 1. Paired beveled pale-oak seat planks with central architectural shadow slot
  const plankGeo = buildBeveledPlank(totalLen, plankThick, plankDepth);
  for (const side of [-1, 1]) {
    const plank = new THREE.Mesh(plankGeo, materials.oakBench);
    plank.name = `bench_seat_plank_${side < 0 ? 'north' : 'south'}`;
    plank.position.set(0, seatHeight - plankThick * 0.5, side * (plankDepth * 0.5 + centerGap * 0.5));
    plank.castShadow = true;
    plank.receiveShadow = true;
    group.add(plank);
  }

  // 2. Recessed matte blackened-steel structural torsion spine & cross-ties under the planks
  const spineGeo = trackGeo(new THREE.BoxGeometry(1.94, 0.042, 0.14));
  const spine = new THREE.Mesh(spineGeo, materials.matteBlackMetal);
  spine.name = 'bench_steel_spine';
  spine.position.set(0, seatHeight - plankThick - 0.021, 0);
  spine.castShadow = true;
  spine.receiveShadow = true;
  group.add(spine);

  // Subtle cross-plates tying the two seat planks across the central reveal
  const tieGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.012, 0.44));
  for (const tx of [-1.05, 0, 1.05]) {
    const tie = new THREE.Mesh(tieGeo, materials.matteBlackMetal);
    tie.name = `bench_cross_tie_${tx}`;
    tie.position.set(tx, seatHeight - plankThick - 0.006, 0);
    tie.castShadow = false;
    tie.receiveShadow = true;
    group.add(tie);
  }

  // 3. Twin inset sculpted solid-oak blade legs (slightly tapered toward floor)
  const legTopD = 0.44;
  const legBotD = 0.38;
  const legThick = 0.088;
  const legMainH = legHeight - glideH;
  const legShape = new THREE.Shape();
  legShape.moveTo(-legBotD * 0.5, 0);
  legShape.lineTo(legBotD * 0.5, 0);
  legShape.lineTo(legTopD * 0.5, legMainH);
  legShape.lineTo(-legTopD * 0.5, legMainH);
  legShape.closePath();

  const legGeo = trackGeo(
    new THREE.ExtrudeGeometry(legShape, {
      depth: legThick - 0.008,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
    }),
  );
  legGeo.translate(0, 0, -(legThick - 0.008) * 0.5);
  legGeo.rotateY(Math.PI * 0.5);
  legGeo.computeVertexNormals();

  const glideGeo = trackGeo(new THREE.BoxGeometry(legThick - 0.018, glideH, legBotD - 0.03));

  for (const side of [-1, 1]) {
    const lx = side * legOffsetX;
    const leg = new THREE.Mesh(legGeo, materials.oakBench);
    leg.name = `bench_oak_leg_${side < 0 ? 'left' : 'right'}`;
    leg.position.set(lx, glideH, 0);
    leg.castShadow = true;
    leg.receiveShadow = true;
    group.add(leg);

    const glide = new THREE.Mesh(glideGeo, materials.darkBronzeReveal);
    glide.name = `bench_floor_glide_${side < 0 ? 'left' : 'right'}`;
    glide.position.set(lx, glideH * 0.5, 0);
    glide.castShadow = false;
    glide.receiveShadow = true;
    group.add(glide);
  }

  return {
    group,
    dispose(): void {
      for (const g of geometries) {
        g.dispose();
      }
    },
  };
}
