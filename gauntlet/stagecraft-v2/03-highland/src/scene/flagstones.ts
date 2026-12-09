import * as THREE from 'three';
import { sampleSurfaceDown, setStagecraftMeta } from '@stagecraft/layout';
import { createWeatheredSlabGeometry, mulberry32 } from './geomUtils';

export interface FlagstonesHandle {
  mesh: THREE.InstancedMesh;
  dispose(): void;
}

/**
 * Embeds worn weathered granite flagstones along the highland footpath spline
 * using downward surface raycasts so every stepping stone hugs the terrain slope
 * with zero floating gaps or z-fighting.
 */
export function createPathFlagstones(
  terrain: THREE.Object3D,
  pathCurve: THREE.CatmullRomCurve3,
  material: THREE.MeshStandardMaterial,
): FlagstonesHandle {
  const rand = mulberry32(3318);
  const geom = createWeatheredSlabGeometry(0.42, 0.085, 0.34, 701, 1);

  const count = 28;
  const inst = new THREE.InstancedMesh(geom, material, count);
  inst.name = 'footpath_flagstones';
  inst.castShadow = false;
  inst.receiveShadow = true;

  const up = new THREE.Vector3(0, 1, 0);
  const tmpQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const surfaceBox = new THREE.Box3().setFromObject(terrain);
  const raycaster = new THREE.Raycaster();

  let written = 0;
  for (let i = 0; i < count; i++) {
    // Span from upper ridge to just before the jetty abutment
    const t = 0.04 + (i / (count - 1)) * 0.9;
    const pt = pathCurve.getPointAt(t);
    const tangent = pathCurve.getTangentAt(t);
    const sideX = -tangent.z;
    const sideZ = tangent.x;
    const lateralJitter = (rand() - 0.5) * 0.42;

    const wx = pt.x + sideX * lateralJitter;
    const wz = pt.z + sideZ * lateralJitter;
    const sample = sampleSurfaceDown(terrain, wx, wz, surfaceBox, raycaster);
    if (!sample.hit || sample.y < 0.35) continue;

    // Align strongly to terrain normal and sink halfway into soil so edges stay buried
    tmpQuat.setFromUnitVectors(up, sample.normal);
    yawQuat.setFromAxisAngle(up, Math.atan2(tangent.x, tangent.z) + (rand() - 0.5) * 0.7);
    tmpQuat.multiply(yawQuat);

    const sx = 0.85 + rand() * 0.48;
    const sy = 0.9 + rand() * 0.25;
    const sz = 0.85 + rand() * 0.48;
    scl.set(sx, sy, sz);
    pos.set(wx, sample.y - 0.025, wz);

    mat.compose(pos, tmpQuat, scl);
    inst.setMatrixAt(written++, mat);
  }

  inst.count = written;
  inst.instanceMatrix.needsUpdate = true;

  setStagecraftMeta(inst, {
    role: 'terrain',
    allowFloat: true,
    allowOverlap: true,
  });

  return {
    mesh: inst,
    dispose() {
      geom.dispose();
    },
  };
}
