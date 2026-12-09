import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import { createWater, type WaterHandle } from './stagecraft';
import type { AlleyMaterials } from './textures';

export interface AlleyGroundHandle {
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  puddleWater: WaterHandle;
  sampleGroundY(x: number, z: number): number;
  dispose(): void;
}

/**
 * Alley vertical elevation profile:
 * - Upper terrace: z >= 7.2 -> y = 1.65m
 * - Upper flight (5 steps): z in [4.0, 7.2], 0.64m run x 0.15m rise -> 1.65m down to 0.90m
 * - Mid landing: z in [2.2, 4.0] -> y = 0.90m
 * - Lower flight (6 steps): z in [-1.64, 2.2], 0.64m run x 0.15m rise -> 0.90m down to 0.00m
 * - Lower cobblestone plaza with recessed rain puddle basins: z <= -1.64 -> y around 0.00m
 */
export function sampleAlleyBaseY(z: number): number {
  if (z >= 7.2) return 1.65;

  if (z >= 4.0) {
    const idx = Math.floor((z - 4.0) / 0.64);
    const clamped = Math.min(4, Math.max(0, idx));
    return 0.9 + (clamped + 1) * 0.15;
  }

  if (z >= 2.2) return 0.9;

  if (z >= -1.64) {
    const idx = Math.floor((z - -1.64) / 0.64);
    const clamped = Math.min(5, Math.max(0, idx));
    return clamped * 0.15;
  }

  return 0.0;
}

/**
 * Organic recessed puddle basin heightfield in the lower plaza (z in [-12.5, -1.8]).
 * Negative values dip beneath waterLevel (0.016m) so ONE shared-plane Reflector naturally forms
 * irregular rain puddles surrounded by damp raised cobble crowns and side curbs.
 */
function sampleLowerPlazaRelief(x: number, z: number): number {
  const absX = Math.abs(x);

  const curbMask = THREE.MathUtils.smoothstep(absX, 1.9, 2.28);
  let y = 0.036 + curbMask * 0.056;

  if (z > -1.85 || z < -12.6) {
    return y;
  }

  const zFade =
    THREE.MathUtils.smoothstep(z, -12.4, -10.6) *
    (1.0 - THREE.MathUtils.smoothstep(z, -2.7, -1.9));

  // Wider organic rainwater puddle basins catching both overhead warm lanterns & distant cyan-magenta neon
  const lobe1 = Math.exp(-(((x + 0.1) / 1.68) ** 2 + ((z + 4.4) / 2.6) ** 2));
  const lobe2 = Math.exp(-(((x - 0.24) / 1.62) ** 2 + ((z + 7.9) / 2.55) ** 2));
  const lobe3 = Math.exp(-(((x + 0.35) / 1.2) ** 2 + ((z + 10.6) / 1.7) ** 2));

  const organicWarp =
    0.011 * Math.sin(x * 2.1 + z * 0.8) +
    0.008 * Math.cos(x * 3.4 - z * 1.9) +
    0.006 * Math.sin(x * 1.3 - z * 2.7);

  const basin = Math.min(1.0, lobe1 * 1.12 + lobe2 * 1.08 + lobe3 * 0.9);
  y -= basin * 0.095 * zFade * (1.0 - curbMask * 0.82);
  y += organicWarp * (1.0 - curbMask * 0.6);

  return y;
}

export function sampleAlleySurfaceY(x: number, z: number): number {
  const base = sampleAlleyBaseY(z);
  const absX = Math.abs(x);

  if (z <= -1.64) {
    return sampleLowerPlazaRelief(x, z);
  }

  const gutter = Math.exp(-(((absX - 2.02) / 0.18) ** 2)) * 0.022;
  const curbRise = THREE.MathUtils.smoothstep(absX, 2.14, 2.38) * 0.05;
  const cobbleCrown = 0.012 * Math.cos(Math.min(absX, 1.9) * 0.8);
  return base + cobbleCrown - gutter + curbRise;
}

export function createAlleyGround(
  materials: AlleyMaterials,
  sunDirection: THREE.Vector3,
): AlleyGroundHandle {
  const group = new THREE.Group();
  group.name = 'alley_ground_group';

  const geometries: THREE.BufferGeometry[] = [];

  // 1) Continuous sculpted cobblestone ground mesh
  const width = 11.4;
  const minZ = -14.8;
  const maxZ = 12.6;
  const length = maxZ - minZ;
  const segX = 72;
  const segZ = 180;

  const groundGeo = new THREE.PlaneGeometry(width, length, segX, segZ);
  groundGeo.rotateX(-Math.PI / 2);

  const posAttr = groundGeo.getAttribute('position') as THREE.BufferAttribute;
  const centerZ = (minZ + maxZ) * 0.5;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i) + centerZ;
    posAttr.setZ(i, z);

    let y: number;
    if (Math.abs(x) > 2.45) {
      y = sampleAlleyBaseY(z) + 0.04;
    } else {
      y = sampleAlleySurfaceY(x, z);
    }
    posAttr.setY(i, y);
  }
  groundGeo.computeVertexNormals();
  geometries.push(groundGeo);

  const terrainMesh = new THREE.Mesh(groundGeo, materials.cobbleWet);
  terrainMesh.name = 'alley_ground';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  setStagecraftMeta(terrainMesh, { role: 'terrain' });
  group.add(terrainMesh);

  // 2) Crisp dressed-stone step nosing blocks (1 single InstancedMesh)
  const stepZStarts = [
    // Upper 5 steps (z = 4.0 to 7.2)
    6.56, 5.92, 5.28, 4.64, 4.0,
    // Lower 6 steps (z = -1.64 to 2.2)
    1.56, 0.92, 0.28, -0.36, -1.0, -1.64,
  ];
  const stepHeights = [
    1.65, 1.5, 1.35, 1.2, 1.05,
    0.9, 0.75, 0.6, 0.45, 0.3, 0.15,
  ];

  const nosingGeo = new THREE.BoxGeometry(4.14, 0.16, 0.22);
  geometries.push(nosingGeo);
  const nosingInst = new THREE.InstancedMesh(nosingGeo, materials.cobbleCurb, stepZStarts.length);
  nosingInst.name = 'alley_step_nosings';
  nosingInst.castShadow = true;
  nosingInst.receiveShadow = true;
  const mat4 = new THREE.Matrix4();
  for (let i = 0; i < stepZStarts.length; i++) {
    mat4.makeTranslation(0, stepHeights[i] - 0.07, stepZStarts[i] + 0.1);
    nosingInst.setMatrixAt(i, mat4);
  }
  nosingInst.instanceMatrix.needsUpdate = true;
  setStagecraftMeta(nosingInst, { role: 'terrain', allowOverlap: true });
  group.add(nosingInst);

  // 3) Stepped stone drainage curbs (1 single InstancedMesh)
  const curbSegments: Array<{ z0: number; z1: number; y: number }> = [
    { z0: 7.2, z1: 11.8, y: 1.69 },
    { z0: 4.0, z1: 7.2, y: 1.35 },
    { z0: 2.2, z1: 4.0, y: 0.94 },
    { z0: -1.64, z1: 2.2, y: 0.52 },
    { z0: -12.4, z1: -1.64, y: 0.085 },
  ];

  const curbBlockGeo = new THREE.BoxGeometry(0.24, 0.18, 1.0);
  geometries.push(curbBlockGeo);
  const curbInst = new THREE.InstancedMesh(curbBlockGeo, materials.cobbleCurb, curbSegments.length * 2);
  curbInst.name = 'alley_drainage_curbs';
  curbInst.castShadow = true;
  curbInst.receiveShadow = true;

  let curbIdx = 0;
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  for (const seg of curbSegments) {
    const len = seg.z1 - seg.z0;
    const midZ = (seg.z0 + seg.z1) * 0.5;
    for (const side of [-1, 1]) {
      pos.set(side * 2.24, seg.y, midZ);
      quat.identity();
      if (seg.z0 === 4.0 && seg.z1 === 7.2) {
        quat.setFromEuler(new THREE.Euler(Math.atan2(-0.75, 3.2), 0, 0));
      } else if (seg.z0 === -1.64 && seg.z1 === 2.2) {
        quat.setFromEuler(new THREE.Euler(Math.atan2(-0.9, 3.84), 0, 0));
      }
      scale.set(1, 1, len);
      mat4.compose(pos, quat, scale);
      curbInst.setMatrixAt(curbIdx++, mat4);
    }
  }
  curbInst.instanceMatrix.needsUpdate = true;
  setStagecraftMeta(curbInst, { role: 'terrain', allowOverlap: true });
  group.add(curbInst);

  // 4) ONE shared-plane reflective rain puddle pool in the lower plaza (reflectionScale: 0.5)
  const puddleWater = createWater({
    mode: 'reflective-pool',
    waterLevel: 0.016,
    size: [4.45, 10.8],
    deepColor: '#040710',
    shallowColor: '#0c1828',
    roughness: 0.036,
    waveSpeed: 0.44,
    waveScale: 2.5,
    caustics: false,
    shoreFoam: false,
    reflectionScale: 0.5,
    reflectionExcludeLayers: [2],
    sunDirection,
    sunColor: '#88b4ff',
    opacity: 0.97,
  });
  puddleWater.mesh.name = 'alley_rain_puddles';
  puddleWater.mesh.position.set(0, 0.016, -7.1);
  group.add(puddleWater.mesh);

  return {
    group,
    terrainMesh,
    puddleWater,
    sampleGroundY: sampleAlleySurfaceY,
    dispose() {
      puddleWater.dispose();
      for (const g of geometries) g.dispose();
    },
  };
}
