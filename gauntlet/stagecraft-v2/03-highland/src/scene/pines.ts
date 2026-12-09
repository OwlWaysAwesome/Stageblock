import * as THREE from 'three';
import { mulberry32, safeMergeGeometries } from './geomUtils';

export interface CoastalPineTemplates {
  templates: THREE.Group[];
  dispose(): void;
}

function createTaperedTube(
  curve: THREE.CatmullRomCurve3,
  radiusStart: number,
  radiusEnd: number,
  tubularSegments: number,
  radialSegments: number,
  flareBase = false,
): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    curve.getPointAt(t, pt);

    let r = THREE.MathUtils.lerp(radiusStart, radiusEnd, Math.pow(t, 0.78));
    if (flareBase && t < 0.2) {
      const f = 1.0 - t / 0.2;
      r *= 1.0 + f * f * 0.7;
    }

    const N = frames.normals[i];
    const B = frames.binormals[i];

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const flute = flareBase && t < 0.25 ? 1.0 + 0.14 * Math.sin(theta * 5.0) * (1.0 - t * 4.0) : 1.0;

      vNorm
        .set(
          cosT * N.x + sinT * B.x,
          cosT * N.y + sinT * B.y,
          cosT * N.z + sinT * B.z,
        )
        .normalize();

      positions.push(
        pt.x + vNorm.x * r * flute,
        pt.y + vNorm.y * r * flute,
        pt.z + vNorm.z * r * flute,
      );
      normals.push(vNorm.x, vNorm.y, vNorm.z);
      uvs.push(u * 1.5, t * 3.5);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

/**
 * Builds a lush, smooth-shaded organic windswept Scots-pine needle cluster
 * using welded smooth vertex normals blended with soft radial crown normals
 * (eliminating faceted origami polygons while staying ultra-lean for 60 FPS).
 */
function createFeatheredNeedleCluster(
  center: THREE.Vector3,
  rx: number,
  ry: number,
  rz: number,
  windDir: THREE.Vector2,
  seed: number,
): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  // Keep indexed during displacement & smooth normal computation so shading is silky-soft!
  const geom = new THREE.SphereGeometry(1, 10, 7);
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const windAngle = Math.atan2(windDir.x, windDir.y);

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    let y = uy < 0 ? uy * 0.56 : uy;

    // Organic lobed bough tufts (smooth low-frequency lobes + fine needle edge breakup)
    const lobe =
      1.0 +
      0.24 * Math.sin(ux * 3.1 + p1) * Math.cos(uz * 2.9 + p2) +
      0.14 * Math.cos((ux - uz) * 4.7 + p3) +
      0.08 * Math.sin(uy * 5.2 + p2);

    let sx = ux * rx * lobe;
    let sy = y * ry * (0.9 + 0.16 * lobe);
    let sz = uz * rz * lobe;

    // Wind-sheared downwind streaming plume
    const alongWind = sx * windDir.x + sz * windDir.y;
    if (alongWind > 0) {
      sx += windDir.x * alongWind * 0.38;
      sz += windDir.y * alongWind * 0.38;
    }
    sy += Math.max(0, alongWind) * 0.05;

    pos.setXYZ(i, center.x + sx, center.y + sy, center.z + sz);

    // Painterly conifer self-shadowing: deep dark-green underside, cool misty pine tips on top
    const heightShade = THREE.MathUtils.clamp((uy + 0.78) / 1.55, 0, 1);
    const windRim = THREE.MathUtils.clamp(
      0.5 + 0.5 * Math.cos(Math.atan2(ux, uz) - windAngle),
      0,
      1,
    );
    const shade = 0.36 + heightShade * 0.62 + windRim * 0.14;
    colors[i * 3] = shade * 0.88;
    colors[i * 3 + 1] = shade * 1.06;
    colors[i * 3 + 2] = shade * 0.94;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  // Blend geometric smooth normals 50% toward soft upward-biased spherical canopy normals
  // so overcast dawn light wraps gently across the pine needles without hard polygon creases
  const norm = geom.getAttribute('normal') as THREE.BufferAttribute;
  const vN = new THREE.Vector3();
  const sN = new THREE.Vector3();
  for (let i = 0; i < norm.count; i++) {
    vN.fromBufferAttribute(norm, i);
    sN.set(
      (pos.getX(i) - center.x) / Math.max(rx, 0.1),
      ((pos.getY(i) - center.y) / Math.max(ry, 0.1)) * 0.85 + 0.38,
      (pos.getZ(i) - center.z) / Math.max(rz, 0.1),
    ).normalize();
    vN.lerp(sN, 0.52).normalize();
    norm.setXYZ(i, vN.x, vN.y, vN.z);
  }

  return geom;
}

function buildCoastalPineTemplate(
  name: string,
  barkMat: THREE.MeshStandardMaterial,
  needleMat: THREE.MeshStandardMaterial,
  windDir: THREE.Vector2,
  height: number,
  leanAmount: number,
  seed: number,
): { group: THREE.Group; geometries: THREE.BufferGeometry[] } {
  const rand = mulberry32(seed);
  const barkParts: THREE.BufferGeometry[] = [];
  const needleParts: THREE.BufferGeometry[] = [];
  const rawGeoms: THREE.BufferGeometry[] = [];

  const wx = windDir.x;
  const wz = windDir.y;
  const px = -wz;
  const pz = wx;

  // Dramatically wind-sculpted coastal pine trunk curving inland with gnarled S-bend
  const trunkPts = [
    new THREE.Vector3(0, 0.0, 0),
    new THREE.Vector3(
      wx * leanAmount * 0.18 + px * (rand() - 0.5) * 0.25,
      height * 0.22,
      wz * leanAmount * 0.18 + pz * (rand() - 0.5) * 0.25,
    ),
    new THREE.Vector3(
      wx * leanAmount * 0.58 + px * (rand() - 0.5) * 0.32,
      height * 0.5,
      wz * leanAmount * 0.58 + pz * (rand() - 0.5) * 0.32,
    ),
    new THREE.Vector3(
      wx * leanAmount * 1.02 + px * (rand() - 0.5) * 0.28,
      height * 0.78,
      wz * leanAmount * 1.02 + pz * (rand() - 0.5) * 0.28,
    ),
    new THREE.Vector3(wx * leanAmount * 1.44, height, wz * leanAmount * 1.44),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  const trunkGeo = createTaperedTube(trunkCurve, 0.24, 0.055, 11, 6, true);
  barkParts.push(trunkGeo);
  rawGeoms.push(trunkGeo);

  // Layered wind-flagged asymmetrical Scots pine boughs + multi-lobe smooth needle pads
  const branchSpecs = [
    { t: 0.42, len: 2.05, side: 0.58, up: 0.24, padRx: 1.18, padRy: 0.46, padRz: 0.96 },
    { t: 0.54, len: 2.38, side: -0.62, up: 0.34, padRx: 1.32, padRy: 0.52, padRz: 1.08 },
    { t: 0.66, len: 2.48, side: 0.22, up: 0.42, padRx: 1.42, padRy: 0.56, padRz: 1.15 },
    { t: 0.78, len: 2.05, side: -0.36, up: 0.46, padRx: 1.26, padRy: 0.5, padRz: 1.05 },
    { t: 0.9, len: 1.58, side: 0.3, up: 0.36, padRx: 1.15, padRy: 0.46, padRz: 0.96 },
  ];

  let padSeed = seed + 500;
  for (let i = 0; i < branchSpecs.length; i++) {
    const spec = branchSpecs[i];
    const origin = trunkCurve.getPointAt(spec.t);
    const dirX = wx * 0.95 + px * spec.side * 0.56;
    const dirZ = wz * 0.95 + pz * spec.side * 0.56;
    const dirLen = Math.hypot(dirX, dirZ) || 1;
    const bx = dirX / dirLen;
    const bz = dirZ / dirLen;

    const mid = new THREE.Vector3(
      origin.x + bx * spec.len * 0.54,
      origin.y + spec.up * 0.28 - 0.14,
      origin.z + bz * spec.len * 0.54,
    );
    const tip = new THREE.Vector3(
      origin.x + bx * spec.len,
      origin.y + spec.up,
      origin.z + bz * spec.len,
    );

    const bCurve = new THREE.CatmullRomCurve3([origin, mid, tip]);
    const bGeo = createTaperedTube(bCurve, 0.08 * (1.15 - spec.t * 0.38), 0.022, 5, 5, false);
    barkParts.push(bGeo);
    rawGeoms.push(bGeo);

    // Primary smooth tufted bough pad + staggered secondary sub-cluster for rich silhouette
    const mainPad = createFeatheredNeedleCluster(
      tip.clone().add(new THREE.Vector3(wx * 0.24, 0.12, wz * 0.24)),
      spec.padRx,
      spec.padRy,
      spec.padRz,
      windDir,
      padSeed++,
    );
    needleParts.push(mainPad);
    rawGeoms.push(mainPad);

    const subPad = createFeatheredNeedleCluster(
      mid.clone().add(new THREE.Vector3(wx * 0.15 + px * spec.side * 0.2, 0.22, wz * 0.15 + pz * spec.side * 0.2)),
      spec.padRx * 0.76,
      spec.padRy * 0.8,
      spec.padRz * 0.74,
      windDir,
      padSeed++,
    );
    needleParts.push(subPad);
    rawGeoms.push(subPad);
  }

  // Swept mature Scots pine crown umbrella cap
  const crownTop = trunkCurve.getPointAt(1.0);
  const capPad = createFeatheredNeedleCluster(
    crownTop.clone().add(new THREE.Vector3(wx * 0.48, 0.24, wz * 0.48)),
    1.52,
    0.52,
    1.26,
    windDir,
    padSeed++,
  );
  needleParts.push(capPad);
  rawGeoms.push(capPad);

  const barkMerged = safeMergeGeometries(barkParts, false);
  const needleMerged = safeMergeGeometries(needleParts, true);
  for (const g of rawGeoms) g.dispose();

  const barkMesh = new THREE.Mesh(barkMerged, barkMat);
  barkMesh.name = `${name}_trunk`;
  barkMesh.castShadow = true;
  barkMesh.receiveShadow = true;

  const needleMesh = new THREE.Mesh(needleMerged, needleMat);
  needleMesh.name = `${name}_needles`;
  needleMesh.castShadow = true;
  needleMesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = name;
  group.add(barkMesh, needleMesh);

  return { group, geometries: [barkMerged, needleMerged] };
}

export function createCoastalPineTemplates(
  barkMat: THREE.MeshStandardMaterial,
  needleMat: THREE.MeshStandardMaterial,
): CoastalPineTemplates {
  const windA = new THREE.Vector2(-0.85, -0.53).normalize();
  const windB = new THREE.Vector2(-0.72, -0.69).normalize();

  const pineA = buildCoastalPineTemplate(
    'coastal_pine_a',
    barkMat,
    needleMat,
    windA,
    4.9,
    2.5,
    6101,
  );
  const pineB = buildCoastalPineTemplate(
    'coastal_pine_b',
    barkMat,
    needleMat,
    windB,
    4.0,
    2.2,
    6207,
  );

  const allGeoms = [...pineA.geometries, ...pineB.geometries];

  return {
    templates: [pineA.group, pineB.group],
    dispose() {
      for (const g of allGeoms) g.dispose();
    },
  };
}
