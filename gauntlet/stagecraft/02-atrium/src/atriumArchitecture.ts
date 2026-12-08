import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { place, span, setStagecraftMeta } from '@stagecraft/layout';
import type { AtriumMaterials } from './materials';

export interface AtriumArchitectureHandle {
  root: THREE.Group;
  floorSlab: THREE.Mesh;
  westWall: THREE.Group;
  eastWall: THREE.Group;
  northWall: THREE.Group;
  southWall: THREE.Group;
  westNichePedestal: THREE.Mesh;
  eastNichePedestal: THREE.Mesh;
  piers: THREE.Group[];
  roofParts: THREE.Object3D[];
  colliders: THREE.Object3D[];
  shadowCasters: THREE.Object3D[];
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const FLOOR_TOP_Y = -0.1;
// 9.4m ceiling height frames the overhead skylight slot & mist shafts directly in hero view!
export const WALL_HEIGHT = 9.4; // spans world Y = -0.10 .. +9.30

class BatchBuilder {
  private buckets = new Map<
    THREE.Material,
    {
      material: THREE.Material;
      geoms: THREE.BufferGeometry[];
      castShadow: boolean;
      receiveShadow: boolean;
    }
  >();

  addBox(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const geom = new THREE.BoxGeometry(w, h, d);
    geom.translate(x, y, z);
    let bucket = this.buckets.get(material);
    if (!bucket) {
      bucket = { material, geoms: [], castShadow, receiveShadow };
      this.buckets.set(material, bucket);
    }
    bucket.geoms.push(geom);
  }

  flush(parent: THREE.Group, prefix: string, geometries: THREE.BufferGeometry[]): void {
    let idx = 0;
    for (const bucket of this.buckets.values()) {
      if (bucket.geoms.length === 0) continue;
      const merged = mergeGeometries(bucket.geoms, false);
      for (const g of bucket.geoms) g.dispose();
      if (!merged) continue;
      geometries.push(merged);
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.name = `${prefix}_batch_${idx++}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      parent.add(mesh);
    }
  }
}

function createBeveledExtrude(
  points: Array<[number, number]>,
  depth: number,
  bevelSize = 0.04,
  bevelThickness = 0.04,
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

/**
 * Builds an East or West perimeter brutalist wall with 3 monumental recessed wall niches,
 * dark stone sill copings, horizontal formwork reveals, recessed linear uplight troughs,
 * and a standalone central niche pedestal (merged per material for low draw calls).
 */
function buildSideWall(
  side: -1 | 1,
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): { group: THREE.Group; pedestal: THREE.Mesh } {
  const isWest = side === -1;
  const group = new THREE.Group();
  group.name = isWest ? 'west_wall' : 'east_wall';

  const batch = new BatchBuilder();
  const wallDepth = 2.0; // local X: -1.0 .. +1.0
  const wallLength = 22.8; // local Z: -11.4 .. +11.4
  const backThick = 0.8;
  const nicheDepth = wallDepth - backThick; // 1.20m deep

  const toInterior = isWest ? 1 : -1;
  const backCenterX = -toInterior * (wallDepth * 0.5 - backThick * 0.5);
  const frontCenterX = toInterior * (wallDepth * 0.5 - nicheDepth * 0.5);

  // 1) Continuous rear solid backing slab behind all niches
  batch.addBox(backThick, WALL_HEIGHT, wallLength, backCenterX, WALL_HEIGHT * 0.5, 0, materials.nicheConcrete);

  // 2) Full-height solid concrete wall piers framing the 3 niches at Z = -6.0, 0.0, +6.0
  const pierSpans: Array<[number, number]> = [
    [-11.4, -7.7],
    [-4.3, -1.7],
    [1.7, 4.3],
    [7.7, 11.4],
  ];
  for (const [z0, z1] of pierSpans) {
    batch.addBox(nicheDepth, WALL_HEIGHT, z1 - z0, frontCenterX, WALL_HEIGHT * 0.5, (z0 + z1) * 0.5, materials.wallConcrete);
  }

  // 3) Below-niche dado, sill coping, upper entablature, stepped jambs, and linear uplight troughs
  const nicheCenters = [-6.0, 0.0, 6.0];
  const nicheWidth = 3.4;
  const dadoH = 0.72;
  const nicheTopLocalY = 7.05; // tall 6.33m recessed niche opening
  const headerH = WALL_HEIGHT - nicheTopLocalY;

  let pedestal!: THREE.Mesh;

  for (let i = 0; i < nicheCenters.length; i++) {
    const nz = nicheCenters[i];

    batch.addBox(nicheDepth, dadoH, nicheWidth, frontCenterX, dadoH * 0.5, nz, materials.wallConcrete);
    batch.addBox(
      nicheDepth - 0.06,
      0.1,
      nicheWidth - 0.04,
      frontCenterX - toInterior * 0.02,
      dadoH + 0.05,
      nz,
      materials.darkStoneTrim,
    );
    batch.addBox(nicheDepth, headerH, nicheWidth, frontCenterX, nicheTopLocalY + headerH * 0.5, nz, materials.wallConcrete);

    // Stepped concrete side reveal jambs
    const jambW = 0.16;
    const jambD = 0.42;
    const jambX = toInterior * (wallDepth * 0.5 - jambD * 0.5 - 0.12);
    const jambH = nicheTopLocalY - (dadoH + 0.1);
    const jambY = dadoH + 0.1 + jambH * 0.5;
    batch.addBox(jambD, jambH, jambW, jambX, jambY, nz - nicheWidth * 0.5 + jambW * 0.5, materials.wallConcrete);
    batch.addBox(jambD, jambH, jambW, jambX, jambY, nz + nicheWidth * 0.5 - jambW * 0.5, materials.wallConcrete);

    // Recessed architectural linear uplight trough along niche rear
    const troughX = -toInterior * (wallDepth * 0.5 - backThick - 0.16);
    batch.addBox(0.18, 0.06, nicheWidth - 0.65, troughX, dadoH + 0.13, nz, materials.fixtureMetal, false, true);
    batch.addBox(0.08, 0.015, nicheWidth - 0.78, troughX, dadoH + 0.165, nz, materials.warmLensEmissive, false, false);

    // Central niche (Z = 0) gets a standalone named granite pedestal for the CC0 brass vessel
    if (i === 1) {
      const pedH = 0.92;
      const pedX = frontCenterX + toInterior * 0.1;
      const pedGeom = new THREE.BoxGeometry(0.72, pedH, 0.72);
      geometries.push(pedGeom);
      pedestal = new THREE.Mesh(pedGeom, materials.darkStoneTrim);
      pedestal.name = isWest ? 'west_niche_pedestal' : 'east_niche_pedestal';
      pedestal.position.set(pedX, dadoH + 0.1 + pedH * 0.5, nz);
      pedestal.castShadow = true;
      pedestal.receiveShadow = true;
      group.add(pedestal);
    }
  }

  // Horizontal brutalist architectural cornice reveal bands
  batch.addBox(0.14, 0.2, wallLength, toInterior * (wallDepth * 0.5 - 0.07), WALL_HEIGHT - 1.15, 0, materials.darkStoneTrim);

  batch.flush(group, group.name, geometries);
  return { group, pedestal };
}

/**
 * Builds the North Sanctuary Wall with colossal central apse niche behind the bronze monolith
 * plus two tall vertical flanking slit-niches.
 */
function buildNorthWall(
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'north_wall';
  const batch = new BatchBuilder();

  const wallWidth = 22.0;
  const wallDepth = 2.0;
  const backThick = 0.76;
  const nicheDepth = wallDepth - backThick;
  const backZ = -wallDepth * 0.5 + backThick * 0.5;
  const frontZ = wallDepth * 0.5 - nicheDepth * 0.5;

  batch.addBox(wallWidth, WALL_HEIGHT, backThick, 0, WALL_HEIGHT * 0.5, backZ, materials.nicheConcrete);

  const solidSpans: Array<[number, number]> = [
    [-11.0, -7.2],
    [-5.5, -3.1],
    [3.1, 5.5],
    [7.2, 11.0],
  ];
  for (const [x0, x1] of solidSpans) {
    batch.addBox(x1 - x0, WALL_HEIGHT, nicheDepth, (x0 + x1) * 0.5, WALL_HEIGHT * 0.5, frontZ, materials.wallConcrete);
  }

  // Central sanctuary apse niche (6.2m wide x 7.1m tall)
  const apseDadoH = 0.62;
  const apseTopY = 7.75;
  batch.addBox(6.2, apseDadoH, nicheDepth, 0, apseDadoH * 0.5, frontZ, materials.wallConcrete);
  batch.addBox(6.16, 0.1, nicheDepth - 0.06, 0, apseDadoH + 0.05, frontZ - 0.02, materials.darkStoneTrim);
  batch.addBox(6.2, WALL_HEIGHT - apseTopY, nicheDepth, 0, apseTopY + (WALL_HEIGHT - apseTopY) * 0.5, frontZ, materials.wallConcrete);

  const apseJambH = apseTopY - (apseDadoH + 0.1);
  const apseJambY = apseDadoH + 0.1 + apseJambH * 0.5;
  for (const sign of [-1, 1] as const) {
    batch.addBox(0.24, apseJambH, 0.52, sign * (3.1 - 0.12), apseJambY, frontZ + 0.22, materials.wallConcrete);
  }

  const apseTroughZ = backZ + backThick * 0.5 + 0.2;
  batch.addBox(5.1, 0.07, 0.2, 0, apseDadoH + 0.135, apseTroughZ, materials.fixtureMetal, false, true);
  batch.addBox(4.95, 0.015, 0.1, 0, apseDadoH + 0.175, apseTroughZ, materials.warmLensEmissive, false, false);

  // Flanking tall slit niches
  const slitDadoH = 0.8;
  const slitTopY = 7.15;
  for (const cx of [-6.35, 6.35]) {
    batch.addBox(1.7, slitDadoH, nicheDepth, cx, slitDadoH * 0.5, frontZ, materials.wallConcrete);
    batch.addBox(1.66, 0.08, nicheDepth - 0.06, cx, slitDadoH + 0.04, frontZ - 0.02, materials.darkStoneTrim);
    batch.addBox(1.7, WALL_HEIGHT - slitTopY, nicheDepth, cx, slitTopY + (WALL_HEIGHT - slitTopY) * 0.5, frontZ, materials.wallConcrete);
    batch.addBox(1.2, 0.06, 0.16, cx, slitDadoH + 0.11, apseTroughZ, materials.fixtureMetal, false, true);
    batch.addBox(1.1, 0.014, 0.08, cx, slitDadoH + 0.145, apseTroughZ, materials.warmLensEmissive, false, false);
  }

  // Horizontal cornice reveal
  batch.addBox(wallWidth, 0.2, 0.14, 0, WALL_HEIGHT - 1.15, wallDepth * 0.5 - 0.07, materials.darkStoneTrim);

  batch.flush(group, group.name, geometries);
  return group;
}

/**
 * Builds the South Entrance Wall behind the initial camera.
 */
function buildSouthWall(
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'south_wall';
  const batch = new BatchBuilder();

  const wallWidth = 22.0;
  const wallDepth = 1.9;
  const backThick = 0.75;
  const nicheDepth = wallDepth - backThick;
  const backZ = wallDepth * 0.5 - backThick * 0.5;
  const frontZ = -wallDepth * 0.5 + nicheDepth * 0.5;

  batch.addBox(wallWidth, WALL_HEIGHT, backThick, 0, WALL_HEIGHT * 0.5, backZ, materials.wallConcrete);
  batch.addBox(7.8, WALL_HEIGHT, nicheDepth, -7.1, WALL_HEIGHT * 0.5, frontZ, materials.wallConcrete);
  batch.addBox(7.8, WALL_HEIGHT, nicheDepth, 7.1, WALL_HEIGHT * 0.5, frontZ, materials.wallConcrete);
  batch.addBox(6.4, 0.68, nicheDepth, 0, 0.34, frontZ, materials.darkStoneTrim);
  batch.addBox(6.4, WALL_HEIGHT - 7.1, nicheDepth, 0, 7.1 + (WALL_HEIGHT - 7.1) * 0.5, frontZ, materials.wallConcrete);

  batch.flush(group, group.name, geometries);
  return group;
}

/**
 * Builds a massive battered/angled brutalist concrete pier emerging from the flooded floor
 * and leaning inward toward the central skylight nave.
 * Height accounts for 2 * bevelSize (0.11m) so its top sits 0.05m cleanly below the roof soffit
 * (zero AABB overlap!).
 */
function buildAngledPier(
  side: -1 | 1,
  index: number,
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = `${side === -1 ? 'pier_west' : 'pier_east'}_${index}`;

  const sx = side === -1 ? 1 : -1;
  const bevel = 0.05;
  // Total world height after bevel expansion = pierH + 2 * bevel = WALL_HEIGHT - 0.06
  const pierH = WALL_HEIGHT - 0.06 - bevel * 2;

  const profile: Array<[number, number]> = [
    [-1.12 * sx, 0.0],
    [0.54 * sx, 0.0],
    [1.62 * sx, pierH - 1.55],
    [1.86 * sx, pierH - 0.65],
    [1.86 * sx, pierH],
    [0.44 * sx, pierH],
    [-0.12 * sx, pierH - 1.9],
  ];
  if (sx < 0) profile.reverse();

  const pierGeom = createBeveledExtrude(profile, 1.24, bevel, bevel, 2);
  geometries.push(pierGeom);
  const mainMesh = new THREE.Mesh(pierGeom, materials.pierConcrete);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  mainMesh.name = `${group.name}_body`;
  group.add(mainMesh);

  // Sculptural waterline plinth collar + inner dark shadow flute merged into 1 draw call
  const collarProfile: Array<[number, number]> = [
    [-1.22 * sx, 0.0],
    [0.66 * sx, 0.0],
    [0.72 * sx, 0.42],
    [-1.16 * sx, 0.42],
  ];
  if (sx < 0) collarProfile.reverse();
  const collarGeom = createBeveledExtrude(collarProfile, 1.38, 0.032, 0.032, 2);

  const ribProfile: Array<[number, number]> = [
    [0.58 * sx, 0.68],
    [0.7 * sx, 0.68],
    [1.68 * sx, pierH - 1.65],
    [1.54 * sx, pierH - 1.65],
  ];
  if (sx < 0) ribProfile.reverse();
  const ribGeom = createBeveledExtrude(ribProfile, 0.24, 0.02, 0.02, 1);

  const mergedAccent = mergeGeometries([collarGeom, ribGeom], false);
  collarGeom.dispose();
  ribGeom.dispose();
  if (mergedAccent) {
    geometries.push(mergedAccent);
    const accentMesh = new THREE.Mesh(mergedAccent, materials.darkStoneTrim);
    accentMesh.castShadow = true;
    accentMesh.receiveShadow = true;
    group.add(accentMesh);
  }

  return group;
}

/**
 * Builds a side roof slab with brutalist underside coffer ribs (merged into 1 draw call)
 * and embedded span anchors along its inner skylight edge.
 */
function buildSideRoof(
  side: -1 | 1,
  baffleZPositions: number[],
  materials: AtriumMaterials,
  geometries: THREE.BufferGeometry[],
): { group: THREE.Group; anchors: THREE.Object3D[] } {
  const isWest = side === -1;
  const group = new THREE.Group();
  group.name = isWest ? 'roof_west' : 'roof_east';
  const batch = new BatchBuilder();

  const width = 8.85;
  const length = 22.8;
  const slabThick = 0.65;
  const cofferDrop = 0.56;

  batch.addBox(width, slabThick, length, 0, cofferDrop + slabThick * 0.5, 0, materials.roofConcrete);

  const toCenter = isWest ? 1 : -1;
  const innerEdgeLocalX = toCenter * (width * 0.5);
  batch.addBox(0.56, cofferDrop, length, innerEdgeLocalX - toCenter * 0.28, cofferDrop * 0.5, 0, materials.roofConcrete);
  batch.addBox(1.8, cofferDrop, length, -innerEdgeLocalX + toCenter * 0.9, cofferDrop * 0.5, 0, materials.roofConcrete);

  for (const rz of [-9.0, -6.0, -3.0, 0.0, 3.0, 6.0, 9.0]) {
    batch.addBox(width - 2.36, cofferDrop * 0.85, 0.54, toCenter * 0.62, cofferDrop - cofferDrop * 0.425, rz, materials.roofConcrete);
  }

  batch.flush(group, group.name, geometries);

  const anchors: THREE.Object3D[] = [];
  for (let i = 0; i < baffleZPositions.length; i++) {
    const anchor = new THREE.Object3D();
    anchor.name = `${group.name}_baffle_anchor_${i}`;
    anchor.position.set(innerEdgeLocalX, cofferDrop * 0.55 + slabThick * 0.3, baffleZPositions[i]);
    group.add(anchor);
    anchors.push(anchor);
  }

  return { group, anchors };
}

/**
 * Drifting luminous overcast mist motes inside the skylight shaft volume.
 */
function createSkylightMistMotes(): {
  points: THREE.Points;
  update: (elapsed: number) => void;
  dispose: () => void;
} {
  const count = 240;
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);

  let seed = 42071;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    const y = 0.65 + rand() * 8.4;
    const yFrac = (y - 0.65) / 8.4;
    const x = (rand() - 0.5) * (4.2 + (1 - yFrac) * 2.2) + yFrac * 0.7;
    const z = -0.6 + (rand() - 0.5) * (7.2 + (1 - yFrac) * 2.0) + yFrac * 0.9;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    phases[i] = rand() * Math.PI * 2;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const mat = new THREE.ShaderMaterial({
    name: 'AtriumMistMotesShader',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#c8dff2') },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uTime;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.22 + aPhase) * 0.16;
        p.y += cos(uTime * 0.14 + aPhase * 1.3) * 0.14;
        p.z += sin(uTime * 0.18 + aPhase * 0.7) * 0.16;

        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        float dist = max(-mvPos.z, 0.5);
        gl_PointSize = clamp(26.0 / dist, 1.5, 5.5);
        vAlpha = (0.14 + 0.09 * sin(uTime * 0.55 + aPhase)) * smoothstep(1.2, 4.0, dist) * smoothstep(22.0, 8.0, dist);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c);
        if (d > 0.5) discard;
        float soft = pow(1.0 - d * 2.0, 2.0);
        float a = vAlpha * soft;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });

  const points = new THREE.Points(geom, mat);
  points.name = 'skylight_mist_motes';
  points.frustumCulled = false;
  points.renderOrder = 6;
  setStagecraftMeta(points, {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
  });

  return {
    points,
    update(elapsed: number) {
      mat.uniforms.uTime.value = elapsed;
    },
    dispose() {
      geom.dispose();
      mat.dispose();
    },
  };
}

export function createAtriumArchitecture(materials: AtriumMaterials): AtriumArchitectureHandle {
  const root = new THREE.Group();
  root.name = 'atrium_architecture';

  const geometries: THREE.BufferGeometry[] = [];
  const lights: THREE.Light[] = [];
  const colliders: THREE.Object3D[] = [];
  const shadowCasters: THREE.Object3D[] = [];
  const roofParts: THREE.Object3D[] = [];

  // 1) Submerged Dark Concrete Basin Floor
  const floorGeom = new THREE.BoxGeometry(26.0, 0.4, 30.0);
  geometries.push(floorGeom);
  const floorSlab = new THREE.Mesh(floorGeom, materials.basinFloor);
  floorSlab.name = 'atrium_floor_basin';
  floorSlab.position.set(0, FLOOR_TOP_Y - 0.2, 0);
  floorSlab.receiveShadow = true;
  floorSlab.castShadow = false;
  setStagecraftMeta(floorSlab, { role: 'terrain' });
  root.add(floorSlab);

  // 2) Perimeter Brutalist Walls with Monumental Recessed Wall Niches
  const { group: westWall, pedestal: westNichePedestal } = buildSideWall(-1, materials, geometries);
  const { group: eastWall, pedestal: eastNichePedestal } = buildSideWall(1, materials, geometries);
  const northWall = buildNorthWall(materials, geometries);
  const southWall = buildSouthWall(materials, geometries);

  root.add(westWall, eastWall, northWall, southWall);
  place(westWall).on(floorSlab, { x: -10.0, z: 0, role: 'support' });
  place(eastWall).on(floorSlab, { x: 10.0, z: 0, role: 'support' });
  place(northWall).on(floorSlab, { x: 0, z: -12.46, role: 'support' });
  place(southWall).on(floorSlab, { x: 0, z: 12.46, role: 'support' });

  colliders.push(westWall, eastWall, northWall, southWall);
  shadowCasters.push(westWall, eastWall, northWall, southWall);

  // 3) 6 Massive Angled Concrete Piers flanking the flooded central nave
  const piers: THREE.Group[] = [];
  const pierZPositions = [-6.0, 0.0, 6.0];
  for (let i = 0; i < pierZPositions.length; i++) {
    const pz = pierZPositions[i];

    const westPier = buildAngledPier(-1, i, materials, geometries);
    root.add(westPier);
    place(westPier).on(floorSlab, { x: -5.85, z: pz, role: 'support' });
    piers.push(westPier);

    const eastPier = buildAngledPier(1, i, materials, geometries);
    root.add(eastPier);
    place(eastPier).on(floorSlab, { x: 5.85, z: pz, role: 'support' });
    piers.push(eastPier);
  }
  colliders.push(...piers);
  shadowCasters.push(...piers);

  // 4) Overhead Brutalist Coffered Roof with Extended Open Skylight Slot (X: -2.15..+2.15, Z: -8.6..+5.2)
  const baffleZPositions = [-7.2, -4.8, -2.4, 0.0, 2.4];
  const { group: roofWest, anchors: westAnchors } = buildSideRoof(-1, baffleZPositions, materials, geometries);
  const { group: roofEast, anchors: eastAnchors } = buildSideRoof(1, baffleZPositions, materials, geometries);

  const roofNorth = new THREE.Group();
  roofNorth.name = 'roof_north';
  const rnGeom = new THREE.BoxGeometry(4.2, 1.21, 4.85);
  geometries.push(rnGeom);
  const rnMesh = new THREE.Mesh(rnGeom, materials.roofConcrete);
  rnMesh.position.set(0, 0.605, 0);
  rnMesh.castShadow = true;
  rnMesh.receiveShadow = true;
  roofNorth.add(rnMesh);

  const roofSouth = new THREE.Group();
  roofSouth.name = 'roof_south';
  const rsGeom = new THREE.BoxGeometry(4.2, 1.21, 8.2);
  geometries.push(rsGeom);
  const rsMesh = new THREE.Mesh(rsGeom, materials.roofConcrete);
  rsMesh.position.set(0, 0.605, 0);
  rsMesh.castShadow = true;
  rsMesh.receiveShadow = true;
  roofSouth.add(rsMesh);

  root.add(roofWest, roofEast, roofNorth, roofSouth);
  place(roofWest).on(westWall, { x: -6.575, z: 0, role: 'support' });
  place(roofEast).on(eastWall, { x: 6.575, z: 0, role: 'support' });
  place(roofNorth).on(northWall, { x: 0, z: -11.04, role: 'support' });
  place(roofSouth).on(southWall, { x: 0, z: 9.31, role: 'support' });

  roofParts.push(roofWest, roofEast, roofNorth, roofSouth);
  shadowCasters.push(roofWest, roofEast, roofNorth, roofSouth);

  // 5) Concrete Skylight Louver Baffles spanned across the overhead skylight slot
  for (let i = 0; i < baffleZPositions.length; i++) {
    const baffleGroup = new THREE.Group();
    baffleGroup.name = `skylight_baffle_${i}`;

    const baffleGeom = new THREE.BoxGeometry(1.0, 0.62, 0.16);
    geometries.push(baffleGeom);
    const baffleMesh = new THREE.Mesh(baffleGeom, materials.roofConcrete);
    baffleMesh.rotation.x = THREE.MathUtils.degToRad(14);
    baffleMesh.castShadow = true;
    baffleMesh.receiveShadow = true;
    baffleGroup.add(baffleMesh);

    root.add(baffleGroup);
    span(baffleGroup).between(westAnchors[i], eastAnchors[i], {
      axis: 'x',
      scaleToFit: true,
      pad: 0.03,
      role: 'support',
    });
    roofParts.push(baffleGroup);
    shadowCasters.push(baffleGroup);
  }

  // 6) Moody Chiaroscuro Architectural Lighting:
  //    Focused Cool Overcast Skylight Pool + Even Linear Warm Niche & Monolith Grazing Uplights
  const addPointLight = (
    name: string,
    color: number,
    intensity: number,
    distance: number,
    decay: number,
    x: number,
    y: number,
    z: number,
  ): THREE.PointLight => {
    const light = new THREE.PointLight(color, intensity, distance, decay);
    light.name = name;
    light.position.set(x, y, z);
    light.castShadow = false;
    root.add(light);
    lights.push(light);
    return light;
  };

  // Focused cool overcast skylight SpotLight streaming down through the roof slot onto the monolith & dais
  const skylightSpot = new THREE.SpotLight(0xc8e0f5, 195, 24, 0.5, 0.86, 1.55);
  skylightSpot.name = 'skylight_overcast_pool';
  skylightSpot.position.set(1.25, WALL_HEIGHT + 0.1, 2.2);
  skylightSpot.target.position.set(0, 2.2, -0.6);
  skylightSpot.castShadow = false;
  root.add(skylightSpot);
  root.add(skylightSpot.target);
  lights.push(skylightSpot);

  // Broad, seamless architectural cove wash across the monumental North sanctuary apse (no narrow cone)
  addPointLight('uplight_north_apse_w', 0xff9e44, 11.5, 10.5, 1.9, -1.9, 1.15, -11.95);
  addPointLight('uplight_north_apse_c', 0xffa44d, 12.5, 11.0, 1.9, 0.0, 1.15, -11.95);
  addPointLight('uplight_north_apse_e', 0xff9e44, 11.5, 10.5, 1.9, 1.9, 1.15, -11.95);

  // Subtle warm grazing uplights inside the two flanking North vertical slit niches
  addPointLight('uplight_north_slit_w', 0xf6953e, 8.5, 8.0, 2.0, -6.35, 1.25, -11.95);
  addPointLight('uplight_north_slit_e', 0xf6953e, 8.5, 8.0, 2.0, 6.35, 1.25, -11.95);

  // Warm recessed wall niche uplights grazing upward along East & West gallery niches
  addPointLight('uplight_west_niche_mid', 0xff9d44, 16, 10.5, 1.9, -9.55, 1.35, 0.0);
  addPointLight('uplight_east_niche_mid', 0xff9d44, 16, 10.5, 1.9, 9.55, 1.35, 0.0);
  addPointLight('uplight_west_niche_north', 0xf6943c, 13.5, 9.5, 1.95, -9.55, 1.25, -6.0);
  addPointLight('uplight_east_niche_north', 0xf6943c, 13.5, 9.5, 1.95, 9.55, 1.25, -6.0);

  // Subtle warm monolith-grazing SpotLights positioned from the front dais corners
  for (const sign of [-1, 1] as const) {
    const monoSpot = new THREE.SpotLight(0xffb15c, 36, 10.5, 0.62, 0.92, 1.75);
    monoSpot.name = `uplight_monolith_${sign < 0 ? 'west' : 'east'}`;
    monoSpot.position.set(sign * 2.48, 0.48, 2.02);
    monoSpot.target.position.set(sign * 0.2, 2.95, -0.6);
    monoSpot.castShadow = false;
    root.add(monoSpot);
    root.add(monoSpot.target);
    lights.push(monoSpot);
  }

  // 7) Subtle drifting mist motes in the skylight beam
  const mistMotes = createSkylightMistMotes();
  root.add(mistMotes.points);

  return {
    root,
    floorSlab,
    westWall,
    eastWall,
    northWall,
    southWall,
    westNichePedestal,
    eastNichePedestal,
    piers,
    roofParts,
    colliders,
    shadowCasters,
    update(_dt: number, elapsed: number) {
      mistMotes.update(elapsed);
    },
    dispose() {
      mistMotes.dispose();
      for (const l of lights) l.dispose();
      for (const g of geometries) g.dispose();
    },
  };
}
