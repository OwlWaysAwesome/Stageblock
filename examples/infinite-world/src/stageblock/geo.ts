import * as THREE from 'three';

// ============================================================================
// Shared Geometry Hygiene & Math Helpers (Three r174 .. r187+ compatible)
// ============================================================================

const TRI_AREA_EPS = 1e-10;

interface HygieneOptions {
  groundAtZero?: boolean;
  centerXZ?: boolean;
  recomputeNormals?: boolean;
  weldEpsilon?: number;
}

function isFiniteVec3(x: number, y: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

function computePlanarUv(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) {
    return [px, pz];
  }
  if (ax >= az) {
    return [pz, py];
  }
  return [px, py];
}

function sanitizeAndIndexGeometry(
  rawGeo: THREE.BufferGeometry,
  opts: HygieneOptions = {},
): THREE.BufferGeometry {
  const posAttr = rawGeo.getAttribute('position');
  if (!posAttr || posAttr.count === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    empty.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    empty.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    empty.setIndex(new THREE.Uint32BufferAttribute([], 1));
    empty.boundingBox = new THREE.Box3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0),
    );
    empty.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0);
    return empty;
  }

  const normAttr = rawGeo.getAttribute('normal');
  const uvAttr = rawGeo.getAttribute('uv');
  const srcIndex = rawGeo.getIndex();
  const triSourceCount = srcIndex
    ? Math.floor(srcIndex.count / 3)
    : Math.floor(posAttr.count / 3);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const vertexMap = new Map<string, number>();

  const eps = opts.weldEpsilon ?? 1e-5;
  const invPosScale = eps > 0 ? 1 / eps : 1e6;
  const invNormScale = 1e3;
  const invUvScale = 1e4;

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();

  const readIdx = (triVertIdx: number): number =>
    srcIndex ? srcIndex.getX(triVertIdx) : triVertIdx;

  const pushVertex = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
  ): number => {
    const qpx = Math.round(px * invPosScale);
    const qpy = Math.round(py * invPosScale);
    const qpz = Math.round(pz * invPosScale);
    const qnx = Math.round(nx * invNormScale);
    const qny = Math.round(ny * invNormScale);
    const qnz = Math.round(nz * invNormScale);
    const qu = Math.round(u * invUvScale);
    const qv = Math.round(v * invUvScale);
    const key = `${qpx},${qpy},${qpz}|${qnx},${qny},${qnz}|${qu},${qv}`;
    const existing = vertexMap.get(key);
    if (existing !== undefined) return existing;

    const idx = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    vertexMap.set(key, idx);
    return idx;
  };

  for (let t = 0; t < triSourceCount; t++) {
    const i0 = readIdx(t * 3);
    const i1 = readIdx(t * 3 + 1);
    const i2 = readIdx(t * 3 + 2);

    pA.fromBufferAttribute(posAttr, i0);
    pB.fromBufferAttribute(posAttr, i1);
    pC.fromBufferAttribute(posAttr, i2);

    if (
      !isFiniteVec3(pA.x, pA.y, pA.z) ||
      !isFiniteVec3(pB.x, pB.y, pB.z) ||
      !isFiniteVec3(pC.x, pC.y, pC.z)
    ) {
      continue;
    }

    e1.subVectors(pB, pA);
    e2.subVectors(pC, pA);
    faceN.crossVectors(e1, e2);
    const area2 = faceN.length();
    if (!Number.isFinite(area2) || area2 * 0.5 <= TRI_AREA_EPS) {
      continue;
    }
    faceN.divideScalar(area2);

    const triPts = [pA, pB, pC];
    const triSrcIdx = [i0, i1, i2];
    const outIdx: [number, number, number] = [0, 0, 0];

    for (let k = 0; k < 3; k++) {
      const si = triSrcIdx[k];
      const pt = triPts[k];

      let nx = faceN.x;
      let ny = faceN.y;
      let nz = faceN.z;
      if (normAttr && si < normAttr.count) {
        const sx = normAttr.getX(si);
        const sy = normAttr.getY(si);
        const sz = normAttr.getZ(si);
        const nLen = Math.hypot(sx, sy, sz);
        if (isFiniteVec3(sx, sy, sz) && nLen > 1e-6) {
          nx = sx / nLen;
          ny = sy / nLen;
          nz = sz / nLen;
        }
      }

      let u = 0;
      let v = 0;
      if (uvAttr && si < uvAttr.count) {
        const su = uvAttr.getX(si);
        const sv = uvAttr.getY(si);
        if (Number.isFinite(su) && Number.isFinite(sv)) {
          u = su;
          v = sv;
        } else {
          [u, v] = computePlanarUv(pt.x, pt.y, pt.z, nx, ny, nz);
        }
      } else {
        [u, v] = computePlanarUv(pt.x, pt.y, pt.z, nx, ny, nz);
      }

      outIdx[k] = pushVertex(pt.x, pt.y, pt.z, nx, ny, nz, u, v);
    }

    if (outIdx[0] !== outIdx[1] && outIdx[1] !== outIdx[2] && outIdx[2] !== outIdx[0]) {
      indices.push(outIdx[0], outIdx[1], outIdx[2]);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(new THREE.Uint32BufferAttribute(indices, 1));

  if (opts.recomputeNormals && indices.length >= 3) {
    out.computeVertexNormals();
    const nAttr = out.getAttribute('normal');
    for (let i = 0; i < nAttr.count; i++) {
      const x = nAttr.getX(i);
      const y = nAttr.getY(i);
      const z = nAttr.getZ(i);
      const len = Math.hypot(x, y, z);
      if (!isFiniteVec3(x, y, z) || len < 1e-6) {
        nAttr.setXYZ(i, 0, 1, 0);
      } else if (Math.abs(len - 1) > 1e-4) {
        nAttr.setXYZ(i, x / len, y / len, z / len);
      }
    }
  }

  if (positions.length >= 3 && (opts.centerXZ || opts.groundAtZero)) {
    out.computeBoundingBox();
    const box = out.boundingBox;
    if (box && !box.isEmpty()) {
      const dx = opts.centerXZ ? -((box.min.x + box.max.x) * 0.5) : 0;
      const dy = opts.groundAtZero ? -box.min.y : 0;
      const dz = opts.centerXZ ? -((box.min.z + box.max.z) * 0.5) : 0;
      if (Math.abs(dx) > 1e-7 || Math.abs(dy) > 1e-7 || Math.abs(dz) > 1e-7) {
        const pArr = out.getAttribute('position');
        for (let i = 0; i < pArr.count; i++) {
          pArr.setXYZ(i, pArr.getX(i) + dx, pArr.getY(i) + dy, pArr.getZ(i) + dz);
        }
        pArr.needsUpdate = true;
      }
    }
  }

  out.computeBoundingBox();
  out.computeBoundingSphere();

  if (positions.length === 0 || indices.length === 0) {
    out.boundingBox = new THREE.Box3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0),
    );
    out.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0);
  }

  return out;
}

function mergeIndexedGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const g of geos) {
    const pos = g.getAttribute('position');
    if (!pos || pos.count === 0) continue;
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const idx = g.getIndex();

    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (norm && i < norm.count) {
        normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      } else {
        normals.push(0, 1, 0);
      }
      if (uv && i < uv.count) {
        uvs.push(uv.getX(i), uv.getY(i));
      } else {
        uvs.push(0, 0);
      }
    }

    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        indices.push(idx.getX(i) + vertexOffset);
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices.push(i + vertexOffset);
      }
    }

    vertexOffset += pos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function polygonArea2D(pts: readonly THREE.Vector2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function dedupePolygon2D(pts: readonly THREE.Vector2[]): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (const p of pts) {
    if (out.length === 0 || p.distanceToSquared(out[out.length - 1]) > 1e-12) {
      out.push(p.clone());
    }
  }
  if (out.length > 1 && out[0].distanceToSquared(out[out.length - 1]) <= 1e-12) {
    out.pop();
  }
  return out;
}

function pointInTri2D(
  p: THREE.Vector2,
  a: THREE.Vector2,
  b: THREE.Vector2,
  c: THREE.Vector2,
): boolean {
  const c1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const c2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
  const c3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

/** Ear-clipping triangulator for simple 2D polygons; returns CCW triangle index triples. */
function triangulatePolygon2D(rawPts: readonly THREE.Vector2[]): [number, number, number][] {
  const pts = dedupePolygon2D(rawPts);
  const n = pts.length;
  if (n < 3) return [];

  const ccw = polygonArea2D(pts) >= 0;
  const order = Array.from({ length: n }, (_, i) => (ccw ? i : n - 1 - i));
  const tris: [number, number, number][] = [];

  let guard = 0;
  const maxIter = n * n + 16;

  while (order.length > 3 && guard < maxIter) {
    guard++;
    let earFound = false;
    const m = order.length;

    for (let i = 0; i < m; i++) {
      const prev = order[(i - 1 + m) % m];
      const curr = order[i];
      const next = order[(i + 1) % m];

      const a = pts[prev];
      const b = pts[curr];
      const c = pts[next];

      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (cross <= 1e-10) continue;

      let containsOther = false;
      for (let j = 0; j < m; j++) {
        const testIdx = order[j];
        if (testIdx === prev || testIdx === curr || testIdx === next) continue;
        if (pointInTri2D(pts[testIdx], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (containsOther) continue;

      tris.push(ccw ? [prev, curr, next] : [prev, next, curr]);
      order.splice(i, 1);
      earFound = true;
      break;
    }

    if (!earFound) break;
  }

  if (order.length === 3) {
    const [i0, i1, i2] = order;
    tris.push(ccw ? [i0, i1, i2] : [i0, i2, i1]);
  }

  return tris;
}

function dedupePathPoints3D(points: readonly THREE.Vector3[], closed: boolean): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const pt of points) {
    if (!isFiniteVec3(pt.x, pt.y, pt.z)) continue;
    if (out.length === 0 || pt.distanceToSquared(out[out.length - 1]) > 1e-12) {
      out.push(pt.clone());
    }
  }
  if (closed && out.length > 2 && out[0].distanceToSquared(out[out.length - 1]) <= 1e-12) {
    out.pop();
  }
  return out;
}

interface Frame3D {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  binormal: THREE.Vector3;
}

/**
 * Rotation-Minimizing Frames (Bishop / Double-Reflection parallel transport)
 * avoiding Frenet-Serret 180° flips at vertical/inflection curves.
 */
function computeRotationMinimizingFrames(
  points: readonly THREE.Vector3[],
  closed: boolean,
): Frame3D[] {
  const n = points.length;
  if (n < 2) {
    throw new Error('[stageblock/geo] Sweep/molding path requires at least 2 distinct points.');
  }

  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const t = new THREE.Vector3();
    if (closed) {
      const prev = points[(i - 1 + n) % n];
      const next = points[(i + 1) % n];
      t.subVectors(next, prev);
    } else if (i === 0) {
      t.subVectors(points[1], points[0]);
    } else if (i === n - 1) {
      t.subVectors(points[n - 1], points[n - 2]);
    } else {
      t.subVectors(points[i + 1], points[i - 1]);
    }
    if (t.lengthSq() < 1e-14) {
      t.copy(i > 0 ? tangents[i - 1] : new THREE.Vector3(0, 1, 0));
    } else {
      t.normalize();
    }
    tangents.push(t);
  }

  const normals: THREE.Vector3[] = new Array(n);
  const binormals: THREE.Vector3[] = new Array(n);

  const t0 = tangents[0];
  const ref =
    Math.abs(t0.y) < 0.9
      ? new THREE.Vector3(0, 1, 0)
      : Math.abs(t0.x) < 0.9
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 0, 1);
  normals[0] = new THREE.Vector3().crossVectors(ref, t0).normalize();
  binormals[0] = new THREE.Vector3().crossVectors(t0, normals[0]).normalize();

  const v1 = new THREE.Vector3();
  const rLi = new THREE.Vector3();
  const tLi = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const qRot = new THREE.Quaternion();

  for (let i = 0; i < n - 1; i++) {
    v1.subVectors(points[i + 1], points[i]);
    const c1 = v1.lengthSq();
    const ni = normals[i];
    const ti = tangents[i];
    const tNext = tangents[i + 1];

    let nNext: THREE.Vector3;
    if (c1 > 1e-12) {
      const nDotV1 = (2 / c1) * v1.dot(ni);
      const tDotV1 = (2 / c1) * v1.dot(ti);
      rLi.copy(ni).addScaledVector(v1, -nDotV1);
      tLi.copy(ti).addScaledVector(v1, -tDotV1);
      v2.subVectors(tNext, tLi);
      const c2 = v2.lengthSq();
      if (c2 > 1e-12) {
        const rDotV2 = (2 / c2) * v2.dot(rLi);
        nNext = rLi.clone().addScaledVector(v2, -rDotV2);
      } else {
        nNext = rLi.clone();
      }
    } else {
      qRot.setFromUnitVectors(ti, tNext);
      nNext = ni.clone().applyQuaternion(qRot);
    }

    nNext.addScaledVector(tNext, -nNext.dot(tNext));
    if (nNext.lengthSq() < 1e-12) {
      qRot.setFromUnitVectors(ti, tNext);
      nNext.copy(ni).applyQuaternion(qRot);
      nNext.addScaledVector(tNext, -nNext.dot(tNext));
    }
    nNext.normalize();
    normals[i + 1] = nNext;
    binormals[i + 1] = new THREE.Vector3().crossVectors(tNext, nNext).normalize();
  }

  // Smooth closing twist correction for closed loops
  if (closed && n > 2) {
    // Transport last frame back to index 0 to measure seam angle
    const lastN = normals[n - 1];
    const lastT = tangents[n - 1];
    v1.subVectors(points[0], points[n - 1]);
    const c1 = v1.lengthSq();
    let wrappedN: THREE.Vector3;
    if (c1 > 1e-12) {
      rLi.copy(lastN).addScaledVector(v1, -(2 / c1) * v1.dot(lastN));
      tLi.copy(lastT).addScaledVector(v1, -(2 / c1) * v1.dot(lastT));
      v2.subVectors(t0, tLi);
      const c2 = v2.lengthSq();
      wrappedN =
        c2 > 1e-12
          ? rLi.clone().addScaledVector(v2, -(2 / c2) * v2.dot(rLi))
          : rLi.clone();
    } else {
      qRot.setFromUnitVectors(lastT, t0);
      wrappedN = lastN.clone().applyQuaternion(qRot);
    }
    wrappedN.addScaledVector(t0, -wrappedN.dot(t0)).normalize();

    const sinA = binormals[0].dot(wrappedN);
    const cosA = THREE.MathUtils.clamp(normals[0].dot(wrappedN), -1, 1);
    const errAngle = Math.atan2(sinA, cosA);

    if (Math.abs(errAngle) > 1e-5) {
      for (let i = 1; i < n; i++) {
        const theta = -errAngle * (i / n);
        qRot.setFromAxisAngle(tangents[i], theta);
        normals[i].applyQuaternion(qRot).normalize();
        binormals[i].crossVectors(tangents[i], normals[i]).normalize();
      }
    }
  }

  return points.map((p, i) => ({
    position: p.clone(),
    tangent: tangents[i],
    normal: normals[i],
    binormal: binormals[i],
  }));
}

/**
 * Builds a faceted/smooth swept mesh along precomputed 3D cross-section rings.
 * Each ring vertex is `ring[k] = Vector3`. Adjacent rings connect into quads.
 */
function buildSweptRingGeometry(
  rings: THREE.Vector3[][],
  closed: boolean,
  capProfile2D: THREE.Vector2[] | null,
  capEnds: boolean,
  uvScale: [number, number] = [1, 1],
  smoothProfile = true,
  ringsStartU?: number[],
): THREE.BufferGeometry {
  const ringCount = rings.length;
  const profLen = rings[0].length;
  const segCount = closed ? ringCount : ringCount - 1;

  // Compute cumulative arc length if not given
  const uCoords =
    ringsStartU ??
    (() => {
      const arr = new Array<number>(ringCount + (closed ? 1 : 0));
      arr[0] = 0;
      const cPrev = new THREE.Vector3();
      const cCurr = new THREE.Vector3();
      const ringCenter = (r: THREE.Vector3[], out: THREE.Vector3) => {
        out.set(0, 0, 0);
        for (const p of r) out.add(p);
        out.divideScalar(r.length);
      };
      ringCenter(rings[0], cPrev);
      for (let i = 1; i < ringCount; i++) {
        ringCenter(rings[i], cCurr);
        arr[i] = arr[i - 1] + cCurr.distanceTo(cPrev);
        cPrev.copy(cCurr);
      }
      if (closed) {
        ringCenter(rings[0], cCurr);
        arr[ringCount] = arr[ringCount - 1] + cCurr.distanceTo(cPrev);
      }
      return arr;
    })();

  // Cumulative profile perimeter parameter v in [0, 1]
  const vCoords = new Array<number>(profLen + 1);
  vCoords[0] = 0;
  let perim = 0;
  for (let k = 0; k < profLen; k++) {
    const a = rings[0][k];
    const b = rings[0][(k + 1) % profLen];
    perim += a.distanceTo(b);
    vCoords[k + 1] = perim;
  }
  if (perim > 1e-8) {
    for (let k = 1; k <= profLen; k++) {
      vCoords[k] /= perim;
    }
  }

  // Verify ring winding vs centroid so normals always face outward
  let flipWinding = false;
  if (segCount > 0 && profLen >= 3) {
    const r0 = rings[0];
    const r1 = rings[1 % ringCount];
    const c0 = new THREE.Vector3();
    for (const p of r0) c0.add(p);
    c0.divideScalar(profLen);

    const a = r0[0];
    const b = r0[1];
    const c = r1[0];
    const nTest = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a));
    const outward = new THREE.Vector3().subVectors(a, c0);
    if (nTest.dot(outward) < 0) {
      flipWinding = true;
    }
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  if (smoothProfile) {
    const cols = profLen + 1;
    const rows = segCount + 1;
    for (let i = 0; i < rows; i++) {
      const rIdx = i % ringCount;
      const ring = rings[rIdx];
      const u = uCoords[i] * uvScale[0];
      for (let k = 0; k < cols; k++) {
        const pt = ring[k % profLen];
        positions.push(pt.x, pt.y, pt.z);
        uvs.push(u, vCoords[k] * uvScale[1]);
      }
    }
    for (let i = 0; i < segCount; i++) {
      for (let k = 0; k < profLen; k++) {
        const a = i * cols + k;
        const b = i * cols + (k + 1);
        const c = (i + 1) * cols + k;
        const d = (i + 1) * cols + (k + 1);
        if (!flipWinding) {
          indices.push(a, b, d, a, d, c);
        } else {
          indices.push(a, d, b, a, c, d);
        }
      }
    }
  } else {
    // Crisp split vertices per profile edge so faceted architectural moldings keep sharp edges
    for (let k = 0; k < profLen; k++) {
      const kNext = (k + 1) % profLen;
      const baseV = positions.length / 3;
      for (let i = 0; i <= segCount; i++) {
        const rIdx = i % ringCount;
        const p0 = rings[rIdx][k];
        const p1 = rings[rIdx][kNext];
        const u = uCoords[i] * uvScale[0];
        positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
        uvs.push(u, vCoords[k] * uvScale[1], u, vCoords[k + 1] * uvScale[1]);
      }
      for (let i = 0; i < segCount; i++) {
        const a = baseV + i * 2;
        const b = baseV + i * 2 + 1;
        const c = baseV + (i + 1) * 2;
        const d = baseV + (i + 1) * 2 + 1;
        if (!flipWinding) {
          indices.push(a, b, d, a, d, c);
        } else {
          indices.push(a, d, b, a, c, d);
        }
      }
    }
  }

  const sideGeo = new THREE.BufferGeometry();
  sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  sideGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  sideGeo.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  sideGeo.computeVertexNormals();

  if (!capEnds || closed || !capProfile2D || capProfile2D.length < 3) {
    return sanitizeAndIndexGeometry(sideGeo);
  }

  const capTris = triangulatePolygon2D(capProfile2D);
  if (capTris.length === 0) {
    return sanitizeAndIndexGeometry(sideGeo);
  }

  const getRingCenter = (ring: THREE.Vector3[]): THREE.Vector3 => {
    const c = new THREE.Vector3();
    for (const p of ring) c.add(p);
    return c.divideScalar(ring.length);
  };

  const buildCap = (
    ringPts: THREE.Vector3[],
    tangentRef: THREE.Vector3,
    expectedSign: number,
  ): THREE.BufferGeometry => {
    const capPos: number[] = [];
    const capNorm: number[] = [];
    const capUv: number[] = [];
    const capIdx: number[] = [];

    // Find first non-collinear triangle normal
    const capN = new THREE.Vector3(0, 0, 1);
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    for (const [ia, ib, ic] of capTris) {
      e1.subVectors(ringPts[ib], ringPts[ia]);
      e2.subVectors(ringPts[ic], ringPts[ia]);
      capN.crossVectors(e1, e2);
      if (capN.lengthSq() > 1e-12) {
        capN.normalize();
        break;
      }
    }
    const flipCap = capN.dot(tangentRef) * expectedSign < 0;
    if (flipCap) capN.negate();

    for (let k = 0; k < ringPts.length; k++) {
      const p = ringPts[k];
      const p2 = capProfile2D[k];
      capPos.push(p.x, p.y, p.z);
      capNorm.push(capN.x, capN.y, capN.z);
      capUv.push(p2.x * uvScale[0], p2.y * uvScale[1]);
    }
    for (const [ia, ib, ic] of capTris) {
      if (flipCap) {
        capIdx.push(ia, ic, ib);
      } else {
        capIdx.push(ia, ib, ic);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(capNorm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(capUv, 2));
    g.setIndex(new THREE.Uint32BufferAttribute(capIdx, 1));
    return g;
  };

  // Start cap points backward (-startTangent), end cap points forward (+endTangent)
  const startTangent = getRingCenter(rings[1 % ringCount]).sub(getRingCenter(rings[0]));
  const endTangent = getRingCenter(rings[ringCount - 1]).sub(
    getRingCenter(rings[Math.max(0, ringCount - 2)]),
  );
  const startCap = buildCap(rings[0], startTangent, -1);
  const endCap = buildCap(rings[ringCount - 1], endTangent, 1);
  return sanitizeAndIndexGeometry(mergeIndexedGeometries([sideGeo, startCap, endCap]));
}

// ============================================================================
// 1. Arches
// ============================================================================

export type ArchProfileKind =
  | 'semicircular'
  | 'pointed'
  | 'segmental'
  | 'horseshoe'
  | 'tudor';

export interface ArchOptions {
  span?: number;
  height?: number;
  depth?: number;
  thickness?: number;
  style?: ArchProfileKind;
  segments?: number;
  bevel?: number;
  includeKeystone?: boolean;
  includePiers?: boolean;
  material?: THREE.Material;
}

function sampleArchCurves(
  style: ArchProfileKind,
  span: number,
  thickness: number,
  segments: number,
): { inner: THREE.Vector2[]; outer: THREE.Vector2[]; archHeightOut: number } {
  const a = span * 0.5;
  const segs = Math.max(8, Math.round(segments));
  const inner: THREE.Vector2[] = [];
  const outer: THREE.Vector2[] = [];

  if (style === 'semicircular') {
    const rIn = a;
    const rOut = a + thickness;
    for (let i = 0; i <= segs; i++) {
      const theta = Math.PI * (1 - i / segs); // PI -> 0 (left to right)
      inner.push(new THREE.Vector2(Math.cos(theta) * rIn, Math.sin(theta) * rIn));
      outer.push(new THREE.Vector2(Math.cos(theta) * rOut, Math.sin(theta) * rOut));
    }
    return { inner, outer, archHeightOut: rOut };
  }

  if (style === 'pointed') {
    const hIn = span * 0.68;
    const d = (hIn * hIn - a * a) / (2 * a);
    const rIn = a + d;
    const rOut = rIn + thickness;
    const halfSegs = Math.max(4, Math.ceil(segs / 2));

    // Inner: left half (-a,0) -> (0,hIn), right half (0,hIn) -> (+a,0)
    const apexThetaIn = Math.acos(d / rIn);
    for (let i = 0; i <= halfSegs; i++) {
      const theta = Math.PI - apexThetaIn * (i / halfSegs);
      // Left arc center at (+d, 0)
      const x = d + Math.cos(theta) * rIn;
      const y = Math.sin(theta) * rIn;
      inner.push(new THREE.Vector2(x, y));
    }
    for (let i = 1; i <= halfSegs; i++) {
      const theta = apexThetaIn * (1 - i / halfSegs);
      // Right arc center at (-d, 0)
      const x = -d + Math.cos(theta) * rIn;
      const y = Math.sin(theta) * rIn;
      inner.push(new THREE.Vector2(x, y));
    }

    const apexThetaOut = Math.acos(THREE.MathUtils.clamp(d / rOut, -1, 1));
    for (let i = 0; i <= halfSegs; i++) {
      const theta = Math.PI - apexThetaOut * (i / halfSegs);
      outer.push(new THREE.Vector2(d + Math.cos(theta) * rOut, Math.sin(theta) * rOut));
    }
    for (let i = 1; i <= halfSegs; i++) {
      const theta = apexThetaOut * (1 - i / halfSegs);
      outer.push(new THREE.Vector2(-d + Math.cos(theta) * rOut, Math.sin(theta) * rOut));
    }

    const hOut = Math.sqrt(Math.max(0, rOut * rOut - d * d));
    return { inner, outer, archHeightOut: hOut };
  }

  if (style === 'segmental') {
    const hIn = span * 0.32;
    const d = (a * a - hIn * hIn) / (2 * hIn);
    const rIn = hIn + d;
    const rOut = rIn + thickness;

    const thetaLeftIn = Math.atan2(d, -a);
    const thetaRightIn = Math.atan2(d, a);
    for (let i = 0; i <= segs; i++) {
      const theta = THREE.MathUtils.lerp(thetaLeftIn, thetaRightIn, i / segs);
      inner.push(new THREE.Vector2(Math.cos(theta) * rIn, Math.sin(theta) * rIn - d));
    }

    const outerSpringX = a + thickness;
    const thetaLeftOut = Math.atan2(d, -outerSpringX);
    const thetaRightOut = Math.atan2(d, outerSpringX);
    outer.push(new THREE.Vector2(-outerSpringX, 0));
    for (let i = 0; i <= segs; i++) {
      const theta = THREE.MathUtils.lerp(thetaLeftOut, thetaRightOut, i / segs);
      const y = Math.max(0, Math.sin(theta) * rOut - d);
      outer.push(new THREE.Vector2(Math.cos(theta) * rOut, y));
    }
    outer.push(new THREE.Vector2(outerSpringX, 0));
    return { inner, outer, archHeightOut: rOut - d };
  }

  if (style === 'horseshoe') {
    const rIn = a * 1.15;
    const yCenter = Math.sqrt(rIn * rIn - a * a);
    const rOut = rIn + thickness;
    const startAngle = Math.PI + Math.asin(yCenter / rIn);
    const endAngle = -Math.asin(yCenter / rIn);

    for (let i = 0; i <= segs; i++) {
      const theta = THREE.MathUtils.lerp(startAngle, endAngle, i / segs);
      inner.push(
        new THREE.Vector2(
          Math.cos(theta) * rIn,
          Math.max(0, yCenter + Math.sin(theta) * rIn),
        ),
      );
    }

    const startOut = Math.PI + Math.asin(THREE.MathUtils.clamp(yCenter / rOut, -1, 1));
    const endOut = -Math.asin(THREE.MathUtils.clamp(yCenter / rOut, -1, 1));
    outer.push(new THREE.Vector2(-(a + thickness), 0));
    for (let i = 0; i <= segs; i++) {
      const theta = THREE.MathUtils.lerp(startOut, endOut, i / segs);
      outer.push(
        new THREE.Vector2(
          Math.cos(theta) * rOut,
          Math.max(0, yCenter + Math.sin(theta) * rOut),
        ),
      );
    }
    outer.push(new THREE.Vector2(a + thickness, 0));
    return { inner, outer, archHeightOut: yCenter + rOut };
  }

  // 'tudor': 4-centered depressed pointed arch
  const r1 = a * 0.28;
  const r2 = a * 2.4;
  const alpha = (56 * Math.PI) / 180;
  const c1x = a - r1;
  const c2x = c1x - (r2 - r1) * Math.cos(alpha);
  const c2y = -(r2 - r1) * Math.sin(alpha);
  const apexTheta = Math.acos(THREE.MathUtils.clamp(-c2x / r2, -1, 1));

  const qSegs = Math.max(3, Math.ceil(segs / 4));
  // Left haunch (-a,0) -> transition, left upper -> apex, right upper -> transition, right haunch -> (+a,0)
  for (let i = 0; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(Math.PI, Math.PI - alpha, i / qSegs);
    inner.push(new THREE.Vector2(-c1x + Math.cos(t) * r1, Math.sin(t) * r1));
  }
  for (let i = 1; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(Math.PI - alpha, Math.PI - apexTheta, i / qSegs);
    inner.push(new THREE.Vector2(-c2x + Math.cos(t) * r2, c2y + Math.sin(t) * r2));
  }
  for (let i = 1; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(apexTheta, alpha, i / qSegs);
    inner.push(new THREE.Vector2(c2x + Math.cos(t) * r2, c2y + Math.sin(t) * r2));
  }
  for (let i = 1; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(alpha, 0, i / qSegs);
    inner.push(new THREE.Vector2(c1x + Math.cos(t) * r1, Math.sin(t) * r1));
  }

  const r1Out = r1 + thickness;
  const r2Out = r2 + thickness;
  const apexThetaOut = Math.acos(THREE.MathUtils.clamp(-c2x / r2Out, -1, 1));
  for (let i = 0; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(Math.PI, Math.PI - alpha, i / qSegs);
    outer.push(new THREE.Vector2(-c1x + Math.cos(t) * r1Out, Math.sin(t) * r1Out));
  }
  for (let i = 1; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(Math.PI - alpha, Math.PI - apexThetaOut, i / qSegs);
    outer.push(new THREE.Vector2(-c2x + Math.cos(t) * r2Out, c2y + Math.sin(t) * r2Out));
  }
  for (let i = 1; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(apexThetaOut, alpha, i / qSegs);
    outer.push(new THREE.Vector2(c2x + Math.cos(t) * r2Out, c2y + Math.sin(t) * r2Out));
  }
  for (let i = 1; i <= qSegs; i++) {
    const t = THREE.MathUtils.lerp(alpha, 0, i / qSegs);
    outer.push(new THREE.Vector2(c1x + Math.cos(t) * r1Out, Math.sin(t) * r1Out));
  }

  const hOut = c2y + Math.sqrt(Math.max(0, r2Out * r2Out - c2x * c2x));
  return { inner, outer, archHeightOut: hOut };
}

function getArchSpringHeight(
  style: ArchProfileKind,
  span: number,
  height: number,
  thickness: number,
  includePiers: boolean,
): { pierH: number; archHeightOut: number } {
  const { archHeightOut } = sampleArchCurves(style, span, thickness, 16);
  const pierH = includePiers ? Math.max(0.25, height - archHeightOut) : 0;
  return { pierH, archHeightOut };
}

/**
 * Generates an indexed, beveled procedural architectural arch geometry grounded at `min.y === 0`.
 */
export function createArchGeometry(opts: ArchOptions = {}): THREE.BufferGeometry {
  const style: ArchProfileKind = opts.style ?? 'semicircular';
  const span = Math.max(0.4, opts.span ?? 2.4);
  const thickness = Math.max(0.08, opts.thickness ?? 0.36);
  const depth = Math.max(0.1, opts.depth ?? 0.6);
  const height = Math.max(0.5, opts.height ?? 3.2);
  const segments = Math.max(8, Math.round(opts.segments ?? 32));
  const bevel = Math.max(0, Math.min(opts.bevel ?? 0.02, Math.min(thickness, depth) * 0.25));
  const includePiers = opts.includePiers !== false;

  const { inner, outer } = sampleArchCurves(style, span, thickness, segments);
  const { pierH } = getArchSpringHeight(style, span, height, thickness, includePiers);

  const halfSpan = span * 0.5;
  const outerHalf = halfSpan + thickness;

  const contour: THREE.Vector2[] = [];
  if (includePiers) {
    contour.push(new THREE.Vector2(-outerHalf, 0));
  }
  for (const p of outer) {
    contour.push(new THREE.Vector2(p.x, p.y + pierH));
  }
  if (includePiers) {
    contour.push(new THREE.Vector2(outerHalf, 0));
    contour.push(new THREE.Vector2(halfSpan, 0));
  }
  for (let i = inner.length - 1; i >= 0; i--) {
    contour.push(new THREE.Vector2(inner[i].x, inner[i].y + pierH));
  }
  if (includePiers) {
    contour.push(new THREE.Vector2(-halfSpan, 0));
  }

  const shape = new THREE.Shape(dedupePolygon2D(contour));
  const extrudeDepth = Math.max(0.02, depth - bevel * 2);
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevel > 0 ? 2 : 0,
    curveSegments: 1,
  });

  // Re-map UVs cleanly in world meters
  const pos = raw.getAttribute('position');
  const norm = raw.getAttribute('normal');
  const uv = raw.getAttribute('uv');
  if (pos && norm && uv) {
    for (let i = 0; i < pos.count; i++) {
      const [u, v] = computePlanarUv(
        pos.getX(i),
        pos.getY(i),
        pos.getZ(i),
        norm.getX(i),
        norm.getY(i),
        norm.getZ(i),
      );
      uv.setXY(i, u, v);
    }
    uv.needsUpdate = true;
  }

  return sanitizeAndIndexGeometry(raw, {
    groundAtZero: true,
    centerXZ: true,
    weldEpsilon: 1e-5,
  });
}

/**
 * Builds a complete architectural arch `THREE.Group` with optional protruding keystone and impost caps.
 */
export function createArch(opts: ArchOptions = {}): THREE.Group {
  const style: ArchProfileKind = opts.style ?? 'semicircular';
  const span = Math.max(0.4, opts.span ?? 2.4);
  const thickness = Math.max(0.08, opts.thickness ?? 0.36);
  const depth = Math.max(0.1, opts.depth ?? 0.6);
  const height = Math.max(0.5, opts.height ?? 3.2);
  const includeKeystone = opts.includeKeystone !== false;
  const includePiers = opts.includePiers !== false;

  const mat =
    opts.material ??
    new THREE.MeshStandardMaterial({
      color: '#d8d0c3',
      roughness: 0.72,
      metalness: 0.02,
    });

  const group = new THREE.Group();
  group.name = `arch_${style}`;

  const bodyGeo = createArchGeometry(opts);
  const bodyMesh = new THREE.Mesh(bodyGeo, mat);
  bodyMesh.name = 'arch_body';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  bodyGeo.computeBoundingBox();
  const bodyBox = bodyGeo.boundingBox!;
  const { pierH } = getArchSpringHeight(style, span, height, thickness, includePiers);

  if (includeKeystone) {
    const kwTop = Math.max(0.18, thickness * 0.78);
    const kwBot = kwTop * 0.66;
    const kh = thickness * 1.18;
    const kd = depth + 0.08;
    const keyShape = new THREE.Shape([
      new THREE.Vector2(-kwBot * 0.5, -kh * 0.5),
      new THREE.Vector2(kwBot * 0.5, -kh * 0.5),
      new THREE.Vector2(kwTop * 0.5, kh * 0.5),
      new THREE.Vector2(-kwTop * 0.5, kh * 0.5),
    ]);
    const keyBevel = Math.min(0.015, kwBot * 0.1);
    const keyRaw = new THREE.ExtrudeGeometry(keyShape, {
      depth: kd - keyBevel * 2,
      bevelEnabled: keyBevel > 0,
      bevelThickness: keyBevel,
      bevelSize: keyBevel,
      bevelSegments: 1,
    });
    const keyGeo = sanitizeAndIndexGeometry(keyRaw, { centerXZ: true });
    const keyMesh = new THREE.Mesh(keyGeo, mat);
    keyMesh.name = 'arch_keystone';
    keyMesh.castShadow = true;
    keyMesh.receiveShadow = true;
    keyMesh.position.set(0, bodyBox.max.y - thickness * 0.45, 0);
    group.add(keyMesh);
  }

  if (includePiers && pierH > 0.25) {
    const capW = thickness + 0.1;
    const capH = Math.min(0.14, pierH * 0.25);
    const capD = depth + 0.08;
    const capGeo = sanitizeAndIndexGeometry(new THREE.BoxGeometry(capW, capH, capD));
    const pierCenterX = span * 0.5 + thickness * 0.5;
    for (const side of [-1, 1] as const) {
      const cap = new THREE.Mesh(capGeo, mat);
      cap.name = side < 0 ? 'arch_impost_left' : 'arch_impost_right';
      cap.castShadow = true;
      cap.receiveShadow = true;
      cap.position.set(side * pierCenterX, pierH - capH * 0.5, 0);
      group.add(cap);
    }
  }

  // Ensure group min.y === 0
  group.updateMatrixWorld(true);
  const gBox = new THREE.Box3().setFromObject(group);
  if (!gBox.isEmpty() && Math.abs(gBox.min.y) > 1e-6) {
    for (const child of group.children) {
      child.position.y -= gBox.min.y;
    }
  }

  group.userData.stageblock = { role: 'support' };
  return group;
}

// ============================================================================
// 2. Moldings
// ============================================================================

export type MoldingProfileKind =
  | 'cornice'
  | 'crown'
  | 'baseboard'
  | 'dado'
  | 'ogee'
  | 'cavetto'
  | 'torus-plinth';

export interface MoldingOptions {
  profile?: MoldingProfileKind | THREE.Vector2[];
  width?: number;
  height?: number;
  length?: number;
  path?: THREE.Vector3[] | THREE.Curve<THREE.Vector3>;
  closed?: boolean;
  segments?: number;
  material?: THREE.Material;
}

/**
 * Returns a clean 2D molding cross-section profile (`x`: outward projection, `y`: height from 0).
 */
export function getMoldingProfile(
  kind: MoldingProfileKind,
  width = 0.18,
  height = 0.24,
  segments = 16,
): THREE.Vector2[] {
  const w = Math.max(0.02, width);
  const h = Math.max(0.02, height);
  const segs = Math.max(4, Math.round(segments));
  const pts: THREE.Vector2[] = [];

  if (kind === 'cornice') {
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(w * 0.24, 0));
    pts.push(new THREE.Vector2(w * 0.24, h * 0.14));
    const coveSegs = Math.max(4, Math.round(segs * 0.45));
    for (let i = 1; i <= coveSegs; i++) {
      const t = i / coveSegs;
      const x = THREE.MathUtils.lerp(w * 0.24, w * 0.62, Math.sin(t * Math.PI * 0.5));
      const y = THREE.MathUtils.lerp(h * 0.14, h * 0.56, 1 - Math.cos(t * Math.PI * 0.5));
      pts.push(new THREE.Vector2(x, y));
    }
    pts.push(new THREE.Vector2(w * 0.94, h * 0.56));
    pts.push(new THREE.Vector2(w * 0.94, h * 0.72));
    pts.push(new THREE.Vector2(w, h * 0.84));
    pts.push(new THREE.Vector2(w, h));
    pts.push(new THREE.Vector2(0, h));
    return dedupePolygon2D(pts);
  }

  if (kind === 'crown') {
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(w * 0.18, 0));
    pts.push(new THREE.Vector2(w * 0.18, h * 0.15));
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const sCurve = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const x = THREE.MathUtils.lerp(w * 0.18, w * 0.84, t);
      const y = THREE.MathUtils.lerp(h * 0.15, h * 0.84, sCurve);
      pts.push(new THREE.Vector2(x, y));
    }
    pts.push(new THREE.Vector2(w, h * 0.84));
    pts.push(new THREE.Vector2(w, h));
    pts.push(new THREE.Vector2(0, h));
    return dedupePolygon2D(pts);
  }

  if (kind === 'baseboard') {
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(w, 0));
    pts.push(new THREE.Vector2(w, h * 0.72));
    pts.push(new THREE.Vector2(w * 0.76, h * 0.80));
    const capSegs = Math.max(4, Math.round(segs * 0.4));
    for (let i = 1; i <= capSegs; i++) {
      const theta = THREE.MathUtils.lerp(-Math.PI * 0.5, Math.PI * 0.5, i / capSegs);
      const x = w * 0.5 + Math.cos(theta) * (w * 0.24);
      const y = h * 0.88 + Math.sin(theta) * (h * 0.08);
      pts.push(new THREE.Vector2(x, y));
    }
    pts.push(new THREE.Vector2(w * 0.35, h));
    pts.push(new THREE.Vector2(0, h));
    return dedupePolygon2D(pts);
  }

  if (kind === 'dado') {
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(w * 0.55, 0));
    pts.push(new THREE.Vector2(w * 0.55, h * 0.18));
    for (let i = 0; i <= segs; i++) {
      const theta = THREE.MathUtils.lerp(-Math.PI * 0.5, Math.PI * 0.5, i / segs);
      pts.push(
        new THREE.Vector2(
          w * 0.55 + Math.cos(theta) * (w * 0.45),
          h * 0.5 + Math.sin(theta) * (h * 0.26),
        ),
      );
    }
    pts.push(new THREE.Vector2(w * 0.55, h * 0.82));
    pts.push(new THREE.Vector2(w * 0.55, h));
    pts.push(new THREE.Vector2(0, h));
    return dedupePolygon2D(pts);
  }

  if (kind === 'ogee') {
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(w, 0));
    pts.push(new THREE.Vector2(w, h * 0.16));
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const sCurve = t * t * (3 - 2 * t);
      pts.push(
        new THREE.Vector2(
          THREE.MathUtils.lerp(w, w * 0.28, sCurve),
          THREE.MathUtils.lerp(h * 0.16, h * 0.84, t),
        ),
      );
    }
    pts.push(new THREE.Vector2(w * 0.28, h));
    pts.push(new THREE.Vector2(0, h));
    return dedupePolygon2D(pts);
  }

  if (kind === 'cavetto') {
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(w * 0.24, 0));
    pts.push(new THREE.Vector2(w * 0.24, h * 0.14));
    for (let i = 1; i <= segs; i++) {
      const theta = THREE.MathUtils.lerp(Math.PI, Math.PI * 0.5, i / segs);
      const x = w - Math.cos(theta) * -(w * 0.76); // concave quarter ellipse from (0.24w, 0.14h) to (w, 0.86h)
      const t = i / segs;
      const cx = w * 0.24 + (1 - Math.cos(t * Math.PI * 0.5)) * (w * 0.76);
      const cy = h * 0.14 + Math.sin(t * Math.PI * 0.5) * (h * 0.72);
      void x;
      pts.push(new THREE.Vector2(cx, cy));
    }
    pts.push(new THREE.Vector2(w, h));
    pts.push(new THREE.Vector2(0, h));
    return dedupePolygon2D(pts);
  }

  // 'torus-plinth'
  pts.push(new THREE.Vector2(0, 0));
  pts.push(new THREE.Vector2(w, 0));
  pts.push(new THREE.Vector2(w, h * 0.42));
  const torSegs = Math.max(6, Math.round(segs * 0.6));
  for (let i = 0; i <= torSegs; i++) {
    const theta = THREE.MathUtils.lerp(-Math.PI * 0.5, Math.PI * 0.5, i / torSegs);
    pts.push(
      new THREE.Vector2(
        w * 0.62 + Math.cos(theta) * (w * 0.36),
        h * 0.66 + Math.sin(theta) * (h * 0.22),
      ),
    );
  }
  pts.push(new THREE.Vector2(w * 0.42, h));
  pts.push(new THREE.Vector2(0, h));
  return dedupePolygon2D(pts);
}

/**
 * Generates an indexed procedural architectural molding geometry.
 * Grounded at `min.y === 0` centered at `x = 0, z = 0` when using default linear `length`,
 * or preserves caller coordinates verbatim when an explicit `path` is provided.
 */
export function createMoldingGeometry(opts: MoldingOptions = {}): THREE.BufferGeometry {
  const width = Math.max(0.02, opts.width ?? 0.18);
  const height = Math.max(0.02, opts.height ?? 0.24);
  const segments = Math.max(4, Math.round(opts.segments ?? 16));
  const closed = Boolean(opts.closed);

  const rawProfile = Array.isArray(opts.profile)
    ? dedupePolygon2D(opts.profile)
    : getMoldingProfile(opts.profile ?? 'cornice', width, height, segments);

  if (rawProfile.length < 3) {
    throw new Error('[stageblock/geo] Molding profile must contain at least 3 distinct points.');
  }

  const hasExplicitPath = opts.path !== undefined;
  let pathPoints: THREE.Vector3[];

  if (!opts.path) {
    const len = Math.max(0.05, opts.length ?? 4.0);
    pathPoints = [
      new THREE.Vector3(-len * 0.5, 0, 0),
      new THREE.Vector3(len * 0.5, 0, 0),
    ];
  } else if (Array.isArray(opts.path)) {
    pathPoints = dedupePathPoints3D(opts.path, closed);
  } else {
    const sampleCount = Math.max(8, segments * 2);
    pathPoints = [];
    for (let i = 0; i <= sampleCount; i++) {
      if (closed && i === sampleCount) break;
      pathPoints.push(opts.path.getPointAt(i / sampleCount));
    }
    pathPoints = dedupePathPoints3D(pathPoints, closed);
  }

  if (pathPoints.length < 2) {
    throw new Error('[stageblock/geo] Molding path must have at least 2 distinct points.');
  }

  // Compute upright mitered frames along the path
  const n = pathPoints.length;
  const upRef = new THREE.Vector3(0, 1, 0);
  const segTangents: THREE.Vector3[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = pathPoints[i];
    const p1 = pathPoints[(i + 1) % n];
    segTangents.push(new THREE.Vector3().subVectors(p1, p0).normalize());
  }

  const isMostlyPlanarXZ = segTangents.every((t) => Math.abs(t.dot(upRef)) < 0.92);
  const rings: THREE.Vector3[][] = [];

  if (isMostlyPlanarXZ) {
    const segSides = segTangents.map((t) =>
      new THREE.Vector3().crossVectors(t, upRef).normalize(),
    );

    for (let i = 0; i < n; i++) {
      const p = pathPoints[i];
      let sideDir: THREE.Vector3;
      let miterScale = 1;

      if (!closed && i === 0) {
        sideDir = segSides[0];
      } else if (!closed && i === n - 1) {
        sideDir = segSides[segSides.length - 1];
      } else {
        const prevIdx = (i - 1 + segSides.length) % segSides.length;
        const currIdx = i % segSides.length;
        const s0 = segSides[prevIdx];
        const s1 = segSides[currIdx];
        const sum = new THREE.Vector3().addVectors(s0, s1);
        if (sum.lengthSq() < 1e-10) {
          sideDir = s0.clone();
        } else {
          sideDir = sum.normalize();
          const denom = Math.max(0.3333, sideDir.dot(s0));
          miterScale = Math.min(3.0, 1 / denom);
        }
      }

      const ring: THREE.Vector3[] = [];
      for (const p2 of rawProfile) {
        ring.push(
          new THREE.Vector3(
            p.x + sideDir.x * (p2.x * miterScale),
            p.y + p2.y,
            p.z + sideDir.z * (p2.x * miterScale),
          ),
        );
      }
      rings.push(ring);
    }
  } else {
    // General 3D curve/polyline with RMF frames + clamped miter scale
    const frames = computeRotationMinimizingFrames(pathPoints, closed);
    for (let i = 0; i < n; i++) {
      const f = frames[i];
      let miterScale = 1;
      if (closed || (i > 0 && i < n - 1)) {
        const prevT = segTangents[(i - 1 + segTangents.length) % segTangents.length];
        const nextT = segTangents[i % segTangents.length];
        const halfCos = Math.sqrt(Math.max(0.11, (1 + prevT.dot(nextT)) * 0.5));
        miterScale = Math.min(3.0, 1 / halfCos);
      }
      const ring: THREE.Vector3[] = [];
      for (const p2 of rawProfile) {
        ring.push(
          new THREE.Vector3()
            .copy(f.position)
            .addScaledVector(f.normal, p2.x * miterScale)
            .addScaledVector(f.binormal, p2.y),
        );
      }
      rings.push(ring);
    }
  }

  const geo = buildSweptRingGeometry(rings, closed, rawProfile, !closed, [1, 1], false);
  if (!hasExplicitPath) {
    return sanitizeAndIndexGeometry(geo, { groundAtZero: true, centerXZ: true });
  }
  return geo;
}

/**
 * Builds an architectural molding `THREE.Mesh`.
 */
export function createMolding(opts: MoldingOptions = {}): THREE.Mesh {
  const geo = createMoldingGeometry(opts);
  const mat =
    opts.material ??
    new THREE.MeshStandardMaterial({
      color: '#e6dfd3',
      roughness: 0.65,
      metalness: 0.02,
    });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = typeof opts.profile === 'string' ? `molding_${opts.profile}` : 'molding_custom';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.stageblock = { role: 'support' };
  return mesh;
}

// ============================================================================
// 3. Spline Sweeps (Rotation-Minimizing Frames)
// ============================================================================

export type SweepProfileSpec =
  | THREE.Vector2[]
  | {
      kind: 'circle' | 'rect' | 'chamfer-rect' | 'star' | 'ribbed';
      radius?: number;
      width?: number;
      height?: number;
      sides?: number;
      bevel?: number;
      innerRadius?: number;
      ribs?: number;
    };

export interface SplineSweepOptions {
  path: THREE.Curve<THREE.Vector3> | THREE.Vector3[];
  profile?: SweepProfileSpec;
  tubularSegments?: number;
  closed?: boolean;
  taper?: number | ((t: number) => number);
  twistRad?: number;
  capEnds?: boolean;
  uvScale?: [number, number];
  material?: THREE.Material;
}

function buildSweepProfile2D(spec?: SweepProfileSpec): {
  pts: THREE.Vector2[];
  smooth: boolean;
} {
  if (Array.isArray(spec)) {
    const cleaned = dedupePolygon2D(spec);
    if (cleaned.length < 3) {
      throw new Error('[stageblock/geo] Custom sweep profile requires at least 3 distinct points.');
    }
    return { pts: cleaned, smooth: false };
  }

  const kind = spec?.kind ?? 'circle';
  if (kind === 'circle') {
    const r = Math.max(1e-4, spec?.radius ?? 0.08);
    const sides = Math.max(6, Math.round(spec?.sides ?? 16));
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    }
    return { pts, smooth: true };
  }

  if (kind === 'rect') {
    const hw = Math.max(1e-4, spec?.width ?? 0.16) * 0.5;
    const hh = Math.max(1e-4, spec?.height ?? 0.12) * 0.5;
    return {
      pts: [
        new THREE.Vector2(-hw, -hh),
        new THREE.Vector2(hw, -hh),
        new THREE.Vector2(hw, hh),
        new THREE.Vector2(-hw, hh),
      ],
      smooth: false,
    };
  }

  if (kind === 'chamfer-rect') {
    const hw = Math.max(1e-4, spec?.width ?? 0.18) * 0.5;
    const hh = Math.max(1e-4, spec?.height ?? 0.14) * 0.5;
    const b = Math.max(1e-4, Math.min(spec?.bevel ?? 0.025, Math.min(hw, hh) * 0.48));
    return {
      pts: [
        new THREE.Vector2(-hw + b, -hh),
        new THREE.Vector2(hw - b, -hh),
        new THREE.Vector2(hw, -hh + b),
        new THREE.Vector2(hw, hh - b),
        new THREE.Vector2(hw - b, hh),
        new THREE.Vector2(-hw + b, hh),
        new THREE.Vector2(-hw, hh - b),
        new THREE.Vector2(-hw, -hh + b),
      ],
      smooth: false,
    };
  }

  if (kind === 'star') {
    const outerR = Math.max(1e-4, spec?.radius ?? 0.12);
    const innerR = Math.max(1e-4, spec?.innerRadius ?? outerR * 0.48);
    const points = Math.max(3, Math.round(spec?.sides ?? 5));
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i / (points * 2)) * Math.PI * 2;
      pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    }
    return { pts, smooth: false };
  }

  // 'ribbed'
  const r = Math.max(1e-4, spec?.radius ?? 0.1);
  const ribs = Math.max(4, Math.round(spec?.ribs ?? 10));
  const amp = r * 0.16;
  const total = ribs * 4;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < total; i++) {
    const a = (i / total) * Math.PI * 2;
    const rr = r + Math.cos(a * ribs) * amp;
    pts.push(new THREE.Vector2(Math.cos(a) * rr, Math.sin(a) * rr));
  }
  return { pts, smooth: true };
}

/**
 * Generates an indexed 3D spline sweep using Rotation-Minimizing Frames (Bishop parallel transport).
 */
export function createSplineSweepGeometry(opts: SplineSweepOptions): THREE.BufferGeometry {
  const closed = Boolean(opts.closed);
  const capEnds = opts.capEnds !== false && !closed;
  const uvScale: [number, number] = opts.uvScale ?? [1, 1];
  const twistRad = opts.twistRad ?? 0;

  let curve: THREE.Curve<THREE.Vector3>;
  if (Array.isArray(opts.path)) {
    const clean = dedupePathPoints3D(opts.path, closed);
    if (clean.length < 2) {
      throw new Error('[stageblock/geo] Spline sweep path requires at least 2 distinct points.');
    }
    curve = new THREE.CatmullRomCurve3(clean, closed, 'centripetal', 0.5);
  } else {
    curve = opts.path;
  }

  const segs = Math.max(4, Math.round(opts.tubularSegments ?? 48));
  const samplePoints: THREE.Vector3[] = [];
  const tVals: number[] = [];

  for (let i = 0; i <= segs; i++) {
    if (closed && i === segs) break;
    const t = i / segs;
    tVals.push(t);
    samplePoints.push(curve.getPointAt(t));
  }

  const frames = computeRotationMinimizingFrames(samplePoints, closed);
  const { pts: baseProfile, smooth } = buildSweepProfile2D(opts.profile);

  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i < frames.length; i++) {
    const t = tVals[i];
    const f = frames[i];
    let scale = 1;
    if (typeof opts.taper === 'function') {
      scale = opts.taper(t);
    } else if (typeof opts.taper === 'number') {
      scale = THREE.MathUtils.lerp(1, opts.taper, t);
    }
    scale = Math.max(1e-4, Number.isFinite(scale) ? scale : 1);

    const twist = twistRad * t;
    const cosT = Math.cos(twist);
    const sinT = Math.sin(twist);

    const ring: THREE.Vector3[] = [];
    for (const p2 of baseProfile) {
      const rx = (p2.x * cosT - p2.y * sinT) * scale;
      const ry = (p2.x * sinT + p2.y * cosT) * scale;
      ring.push(
        new THREE.Vector3()
          .copy(f.position)
          .addScaledVector(f.normal, rx)
          .addScaledVector(f.binormal, ry),
      );
    }
    rings.push(ring);
  }

  return buildSweptRingGeometry(rings, closed, baseProfile, capEnds, uvScale, smooth);
}

/**
 * Builds a spline-swept `THREE.Mesh`.
 */
export function createSplineSweep(opts: SplineSweepOptions): THREE.Mesh {
  const geo = createSplineSweepGeometry(opts);
  const mat =
    opts.material ??
    new THREE.MeshStandardMaterial({
      color: '#c7b89c',
      roughness: 0.48,
      metalness: 0.15,
    });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'spline_sweep';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.stageblock = { role: 'prop' };
  return mesh;
}

// ============================================================================
// 4. CSG Boolean Operations (Pure-TS 3D BSP Tree)
// ============================================================================

export type CsgOperation = 'union' | 'subtract' | 'intersect';

export type CsgOperand =
  | THREE.BufferGeometry
  | THREE.Mesh
  | { geometry: THREE.BufferGeometry; matrix?: THREE.Matrix4 };

export interface CsgOptions {
  weldEpsilon?: number;
  recomputeNormals?: boolean;
  maxDepth?: number;
}

interface CsgVertex {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  uv: THREE.Vector2;
}

interface CsgPlane {
  normal: THREE.Vector3;
  w: number;
}

interface CsgPolygon {
  vertices: CsgVertex[];
  plane: CsgPlane;
}

const BSP_EPS = 1e-5;

function cloneVertex(v: CsgVertex): CsgVertex {
  return {
    pos: v.pos.clone(),
    normal: v.normal.clone(),
    uv: v.uv.clone(),
  };
}

function flipVertex(v: CsgVertex): CsgVertex {
  return {
    pos: v.pos.clone(),
    normal: v.normal.clone().negate(),
    uv: v.uv.clone(),
  };
}

function lerpVertex(a: CsgVertex, b: CsgVertex, t: number): CsgVertex {
  const pos = a.pos.clone().lerp(b.pos, t);
  const normal = a.normal.clone().lerp(b.normal, t);
  const len = normal.length();
  if (len > 1e-8) {
    normal.divideScalar(len);
  } else {
    normal.copy(a.normal);
  }
  const uv = a.uv.clone().lerp(b.uv, t);
  return { pos, normal, uv };
}

function makePlane(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): CsgPlane | null {
  const n = new THREE.Vector3()
    .subVectors(b, a)
    .cross(new THREE.Vector3().subVectors(c, a));
  const len = n.length();
  if (!Number.isFinite(len) || len <= 1e-9) return null;
  n.divideScalar(len);
  return { normal: n, w: n.dot(a) };
}

function flipPolygon(p: CsgPolygon): CsgPolygon {
  return {
    vertices: p.vertices.slice().reverse().map(flipVertex),
    plane: {
      normal: p.plane.normal.clone().negate(),
      w: -p.plane.w,
    },
  };
}

function splitPolygonByPlane(
  plane: CsgPlane,
  polygon: CsgPolygon,
  coplanarFront: CsgPolygon[],
  coplanarBack: CsgPolygon[],
  front: CsgPolygon[],
  back: CsgPolygon[],
): void {
  const COPLANAR = 0;
  const FRONT = 1;
  const BACK = 2;
  const SPANNING = 3;

  let polygonType = 0;
  const types: number[] = [];
  const verts = polygon.vertices;

  for (let i = 0; i < verts.length; i++) {
    const t = plane.normal.dot(verts[i].pos) - plane.w;
    const type = t < -BSP_EPS ? BACK : t > BSP_EPS ? FRONT : COPLANAR;
    polygonType |= type;
    types.push(type);
  }

  switch (polygonType) {
    case COPLANAR:
      if (plane.normal.dot(polygon.plane.normal) > 0) {
        coplanarFront.push(polygon);
      } else {
        coplanarBack.push(polygon);
      }
      break;
    case FRONT:
      front.push(polygon);
      break;
    case BACK:
      back.push(polygon);
      break;
    case SPANNING: {
      const f: CsgVertex[] = [];
      const b: CsgVertex[] = [];
      for (let i = 0; i < verts.length; i++) {
        const j = (i + 1) % verts.length;
        const ti = types[i];
        const tj = types[j];
        const vi = verts[i];
        const vj = verts[j];
        if (ti !== BACK) f.push(cloneVertex(vi));
        if (ti !== FRONT) b.push(cloneVertex(vi));
        if ((ti | tj) === SPANNING) {
          const denom = plane.normal.dot(new THREE.Vector3().subVectors(vj.pos, vi.pos));
          const t =
            Math.abs(denom) > 1e-12
              ? THREE.MathUtils.clamp((plane.w - plane.normal.dot(vi.pos)) / denom, 0, 1)
              : 0.5;
          const v = lerpVertex(vi, vj, t);
          f.push(v);
          b.push(cloneVertex(v));
        }
      }
      if (f.length >= 3) {
        front.push({
          vertices: f,
          plane: { normal: polygon.plane.normal.clone(), w: polygon.plane.w },
        });
      }
      if (b.length >= 3) {
        back.push({
          vertices: b,
          plane: { normal: polygon.plane.normal.clone(), w: polygon.plane.w },
        });
      }
      break;
    }
  }
}

class BspNode {
  plane: CsgPlane | null = null;
  front: BspNode | null = null;
  back: BspNode | null = null;
  polygons: CsgPolygon[] = [];

  constructor(polygons?: CsgPolygon[], maxDepth = 4096) {
    if (polygons && polygons.length > 0) {
      this.build(polygons, maxDepth);
    }
  }

  build(polygons: CsgPolygon[], maxDepth = 4096): void {
    const stack: Array<{ node: BspNode; polys: CsgPolygon[]; depth: number }> = [
      { node: this, polys: polygons.slice(), depth: 0 },
    ];

    while (stack.length > 0) {
      const { node, polys, depth } = stack.pop()!;
      if (polys.length === 0) continue;

      if (!node.plane) {
        // Choose middle polygon to keep tree balanced on ordered meshes
        const pick = polys[Math.floor(polys.length * 0.5)];
        node.plane = {
          normal: pick.plane.normal.clone(),
          w: pick.plane.w,
        };
      }

      if (depth >= maxDepth) {
        node.polygons.push(...polys);
        continue;
      }

      const frontList: CsgPolygon[] = [];
      const backList: CsgPolygon[] = [];

      for (let i = 0; i < polys.length; i++) {
        splitPolygonByPlane(
          node.plane,
          polys[i],
          node.polygons,
          node.polygons,
          frontList,
          backList,
        );
      }

      if (frontList.length > 0) {
        if (!node.front) node.front = new BspNode();
        stack.push({ node: node.front, polys: frontList, depth: depth + 1 });
      }
      if (backList.length > 0) {
        if (!node.back) node.back = new BspNode();
        stack.push({ node: node.back, polys: backList, depth: depth + 1 });
      }
    }
  }

  invert(): void {
    const stack: BspNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop()!;
      for (let i = 0; i < node.polygons.length; i++) {
        node.polygons[i] = flipPolygon(node.polygons[i]);
      }
      if (node.plane) {
        node.plane.normal.negate();
        node.plane.w = -node.plane.w;
      }
      const tmp = node.front;
      node.front = node.back;
      node.back = tmp;
      if (node.front) stack.push(node.front);
      if (node.back) stack.push(node.back);
    }
  }

  clipPolygons(polygons: CsgPolygon[]): CsgPolygon[] {
    const results: CsgPolygon[] = [];
    const stack: Array<{ node: BspNode; polys: CsgPolygon[] }> = [
      { node: this, polys: polygons },
    ];

    while (stack.length > 0) {
      const { node, polys } = stack.pop()!;
      if (polys.length === 0) continue;
      if (!node.plane) {
        results.push(...polys);
        continue;
      }

      const frontList: CsgPolygon[] = [];
      const backList: CsgPolygon[] = [];

      for (let i = 0; i < polys.length; i++) {
        splitPolygonByPlane(
          node.plane,
          polys[i],
          frontList,
          backList,
          frontList,
          backList,
        );
      }

      if (frontList.length > 0) {
        if (node.front) {
          stack.push({ node: node.front, polys: frontList });
        } else {
          results.push(...frontList);
        }
      }
      if (backList.length > 0) {
        if (node.back) {
          stack.push({ node: node.back, polys: backList });
        }
        // Polygons reaching a null back leaf are inside the solid and discarded
      }
    }

    return results;
  }

  clipTo(bsp: BspNode): void {
    const stack: BspNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.polygons.length > 0) {
        node.polygons = bsp.clipPolygons(node.polygons);
      }
      if (node.front) stack.push(node.front);
      if (node.back) stack.push(node.back);
    }
  }

  allPolygons(): CsgPolygon[] {
    const all: CsgPolygon[] = [];
    const stack: BspNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.polygons.length > 0) {
        all.push(...node.polygons);
      }
      if (node.front) stack.push(node.front);
      if (node.back) stack.push(node.back);
    }
    return all;
  }
}

function extractCsgPolygons(operand: CsgOperand): {
  polygons: CsgPolygon[];
  box: THREE.Box3;
} {
  let geo: THREE.BufferGeometry;
  let matrix: THREE.Matrix4 | undefined;

  if ((operand as THREE.Mesh).isMesh) {
    const mesh = operand as THREE.Mesh;
    mesh.updateMatrixWorld(true);
    geo = mesh.geometry;
    matrix = mesh.matrixWorld;
  } else if ((operand as THREE.BufferGeometry).isBufferGeometry) {
    geo = operand as THREE.BufferGeometry;
  } else {
    const wrapped = operand as { geometry: THREE.BufferGeometry; matrix?: THREE.Matrix4 };
    geo = wrapped.geometry;
    matrix = wrapped.matrix;
  }

  const posAttr = geo.getAttribute('position');
  const box = new THREE.Box3();
  if (!posAttr || posAttr.count === 0) {
    return { polygons: [], box };
  }

  const normAttr = geo.getAttribute('normal');
  const uvAttr = geo.getAttribute('uv');
  const idxAttr = geo.getIndex();
  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);

  const normalMat = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
  const polygons: CsgPolygon[] = [];

  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

    const p0 = new THREE.Vector3().fromBufferAttribute(posAttr, i0);
    const p1 = new THREE.Vector3().fromBufferAttribute(posAttr, i1);
    const p2 = new THREE.Vector3().fromBufferAttribute(posAttr, i2);
    if (matrix) {
      p0.applyMatrix4(matrix);
      p1.applyMatrix4(matrix);
      p2.applyMatrix4(matrix);
    }

    if (
      !isFiniteVec3(p0.x, p0.y, p0.z) ||
      !isFiniteVec3(p1.x, p1.y, p1.z) ||
      !isFiniteVec3(p2.x, p2.y, p2.z)
    ) {
      continue;
    }

    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    faceN.crossVectors(e1, e2);
    const area2 = faceN.length();
    if (!Number.isFinite(area2) || area2 * 0.5 <= TRI_AREA_EPS) {
      continue;
    }
    faceN.divideScalar(area2);

    const plane = makePlane(p0, p1, p2);
    if (!plane) continue;

    const srcIndices = [i0, i1, i2];
    const srcPts = [p0, p1, p2];
    const verts: CsgVertex[] = [];

    for (let k = 0; k < 3; k++) {
      const si = srcIndices[k];
      const nVec = faceN.clone();
      if (normAttr && si < normAttr.count) {
        const nx = normAttr.getX(si);
        const ny = normAttr.getY(si);
        const nz = normAttr.getZ(si);
        if (isFiniteVec3(nx, ny, nz) && Math.hypot(nx, ny, nz) > 1e-6) {
          nVec.set(nx, ny, nz);
          if (normalMat) nVec.applyMatrix3(normalMat);
          if (nVec.lengthSq() > 1e-10) {
            nVec.normalize();
          } else {
            nVec.copy(faceN);
          }
        }
      }

      const uvVec = new THREE.Vector2(0, 0);
      if (uvAttr && si < uvAttr.count) {
        const u = uvAttr.getX(si);
        const v = uvAttr.getY(si);
        if (Number.isFinite(u) && Number.isFinite(v)) {
          uvVec.set(u, v);
        }
      }

      box.expandByPoint(srcPts[k]);
      verts.push({ pos: srcPts[k], normal: nVec, uv: uvVec });
    }

    polygons.push({ vertices: verts, plane });
  }

  return { polygons, box };
}

function polygonsToGeometry(
  polygons: readonly CsgPolygon[],
  opts: CsgOptions = {},
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    const v0 = verts[0];
    for (let i = 1; i < verts.length - 1; i++) {
      const v1 = verts[i];
      const v2 = verts[i + 1];
      e1.subVectors(v1.pos, v0.pos);
      e2.subVectors(v2.pos, v0.pos);
      cross.crossVectors(e1, e2);
      if (cross.length() * 0.5 <= TRI_AREA_EPS) continue;

      for (const v of [v0, v1, v2]) {
        positions.push(v.pos.x, v.pos.y, v.pos.z);
        normals.push(v.normal.x, v.normal.y, v.normal.z);
        uvs.push(v.uv.x, v.uv.y);
      }
    }
  }

  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  raw.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  raw.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

  return sanitizeAndIndexGeometry(raw, {
    weldEpsilon: opts.weldEpsilon ?? 1e-5,
    recomputeNormals: opts.recomputeNormals ?? false,
  });
}

/**
 * Performs pure-TypeScript 3D BSP CSG boolean operations (`'union' | 'subtract' | 'intersect'`).
 */
export function csgBoolean(
  op: CsgOperation,
  a: CsgOperand,
  b: CsgOperand,
  opts: CsgOptions = {},
): THREE.BufferGeometry {
  const maxDepth = Math.max(8, Math.round(opts.maxDepth ?? 4096));
  const extA = extractCsgPolygons(a);
  const extB = extractCsgPolygons(b);

  if (extA.polygons.length === 0) {
    if (op === 'union' && extB.polygons.length > 0) {
      return polygonsToGeometry(extB.polygons, opts);
    }
    return polygonsToGeometry([], opts);
  }

  if (extB.polygons.length === 0 || !extA.box.intersectsBox(extB.box)) {
    if (op === 'subtract') {
      return polygonsToGeometry(extA.polygons, opts);
    }
    if (op === 'intersect') {
      return polygonsToGeometry([], opts);
    }
    return polygonsToGeometry([...extA.polygons, ...extB.polygons], opts);
  }

  const bspA = new BspNode(extA.polygons, maxDepth);
  const bspB = new BspNode(extB.polygons, maxDepth);

  if (op === 'union') {
    bspA.clipTo(bspB);
    bspB.clipTo(bspA);
    bspB.invert();
    bspB.clipTo(bspA);
    bspB.invert();
    bspA.build(bspB.allPolygons(), maxDepth);
  } else if (op === 'subtract') {
    bspA.invert();
    bspA.clipTo(bspB);
    bspB.clipTo(bspA);
    bspB.invert();
    bspB.clipTo(bspA);
    bspB.invert();
    bspA.build(bspB.allPolygons(), maxDepth);
    bspA.invert();
  } else {
    bspA.invert();
    bspB.clipTo(bspA);
    bspB.invert();
    bspA.clipTo(bspB);
    bspB.clipTo(bspA);
    bspA.build(bspB.allPolygons(), maxDepth);
    bspA.invert();
  }

  return polygonsToGeometry(bspA.allPolygons(), opts);
}

export function csgUnion(
  a: CsgOperand,
  b: CsgOperand,
  opts?: CsgOptions,
): THREE.BufferGeometry {
  return csgBoolean('union', a, b, opts);
}

export function csgSubtract(
  a: CsgOperand,
  b: CsgOperand,
  opts?: CsgOptions,
): THREE.BufferGeometry {
  return csgBoolean('subtract', a, b, opts);
}

export function csgIntersect(
  a: CsgOperand,
  b: CsgOperand,
  opts?: CsgOptions,
): THREE.BufferGeometry {
  return csgBoolean('intersect', a, b, opts);
}

export function createCsgMesh(
  op: CsgOperation,
  a: CsgOperand,
  b: CsgOperand,
  material?: THREE.Material,
  opts?: CsgOptions,
): THREE.Mesh {
  const geo = csgBoolean(op, a, b, opts);
  const mat =
    material ??
    new THREE.MeshStandardMaterial({
      color: '#d8d2c7',
      roughness: 0.55,
      metalness: 0.05,
    });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `csg_${op}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.stageblock = { role: 'prop' };
  return mesh;
}

// ============================================================================
// 5. Branching Trees
// ============================================================================

export type TreeStyle = 'oak' | 'pine' | 'willow' | 'birch' | 'deadwood';

export interface BranchingTreeOptions {
  seed?: number;
  style?: TreeStyle;
  height?: number;
  trunkRadius?: number;
  levels?: number;
  branchFactor?: number;
  spreadAngle?: number;
  gnarl?: number;
  radialSegments?: number;
  leafClusters?: boolean;
  barkMaterial?: THREE.Material;
  leafMaterial?: THREE.Material;
  leafColor?: THREE.ColorRepresentation;
}

export interface BranchingTreeGeometrySet {
  bark: THREE.BufferGeometry;
  foliage: THREE.BufferGeometry | null;
  twigTips: THREE.Vector3[];
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface TreeStyleConfig {
  trunkHeightRatio: number;
  spreadAngle: number;
  gnarl: number;
  droop: number;
  taperRate: number;
  lengthDecay: number;
  leafColor: string;
  leafScale: [number, number, number];
}

const TREE_STYLE_CONFIGS: Record<TreeStyle, TreeStyleConfig> = {
  oak: {
    trunkHeightRatio: 0.38,
    spreadAngle: 0.68,
    gnarl: 0.28,
    droop: -0.04,
    taperRate: 0.64,
    lengthDecay: 0.72,
    leafColor: '#3f6e33',
    leafScale: [1.15, 0.85, 1.15],
  },
  pine: {
    trunkHeightRatio: 0.85,
    spreadAngle: 1.08,
    gnarl: 0.08,
    droop: -0.18,
    taperRate: 0.52,
    lengthDecay: 0.56,
    leafColor: '#254a29',
    leafScale: [1.25, 0.58, 1.25],
  },
  willow: {
    trunkHeightRatio: 0.34,
    spreadAngle: 0.76,
    gnarl: 0.34,
    droop: -0.58,
    taperRate: 0.6,
    lengthDecay: 0.78,
    leafColor: '#567c3b',
    leafScale: [0.75, 1.45, 0.75],
  },
  birch: {
    trunkHeightRatio: 0.48,
    spreadAngle: 0.46,
    gnarl: 0.16,
    droop: 0.12,
    taperRate: 0.62,
    lengthDecay: 0.68,
    leafColor: '#5f8b3e',
    leafScale: [0.95, 0.9, 0.95],
  },
  deadwood: {
    trunkHeightRatio: 0.42,
    spreadAngle: 0.64,
    gnarl: 0.44,
    droop: 0.06,
    taperRate: 0.62,
    lengthDecay: 0.7,
    leafColor: '#4c5e3a',
    leafScale: [1, 1, 1],
  },
};

function buildTaperedBranchTube(
  points: readonly THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegments: number,
  flareBase: boolean,
): THREE.BufferGeometry {
  const frames = computeRotationMinimizingFrames(points, false);
  const segs = Math.max(4, radialSegments);
  const profilePts: THREE.Vector2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    profilePts.push(new THREE.Vector2(Math.cos(a), Math.sin(a)));
  }

  const rings: THREE.Vector3[][] = [];
  const n = frames.length;
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0;
    let r = THREE.MathUtils.lerp(rStart, rEnd, t);
    if (flareBase && t < 0.28) {
      const flareT = 1 - t / 0.28;
      r *= 1 + 0.48 * flareT * flareT;
    }
    r = Math.max(0.004, r);

    const f = frames[i];
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < segs; k++) {
      const p2 = profilePts[k];
      let radScale = r;
      if (flareBase && t < 0.22) {
        const rootLobe = 1 + 0.16 * (1 - t / 0.22) * Math.cos((k / segs) * Math.PI * 2 * 5);
        radScale *= rootLobe;
      }
      ring.push(
        new THREE.Vector3()
          .copy(f.position)
          .addScaledVector(f.normal, p2.x * radScale)
          .addScaledVector(f.binormal, p2.y * radScale),
      );
    }
    rings.push(ring);
  }

  return buildSweptRingGeometry(rings, false, profilePts, true, [1, 1], true);
}

function buildLeafTuftAtTip(
  tip: THREE.Vector3,
  radius: number,
  scale: [number, number, number],
  rng: () => number,
): THREE.BufferGeometry {
  // Deterministic low-poly faceted geodesic tuft (2-3 overlapping perturbed octahedron/icosahedron lobes)
  const subGeos: THREE.BufferGeometry[] = [];
  const lobeCount = 2;

  for (let l = 0; l < lobeCount; l++) {
    const base = new THREE.IcosahedronGeometry(radius * (l === 0 ? 1.0 : 0.72), 1);
    const pos = base.getAttribute('position');
    const offset =
      l === 0
        ? new THREE.Vector3(0, 0, 0)
        : new THREE.Vector3(
            (rng() - 0.5) * radius * 0.85,
            (rng() - 0.35) * radius * 0.6,
            (rng() - 0.5) * radius * 0.85,
          );

    const rot = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI),
    );
    const v = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const jitter = 0.82 + 0.34 * ((Math.sin(v.x * 9.1 + v.y * 5.7 + l) + 1) * 0.5);
      v.multiplyScalar(jitter);
      v.applyQuaternion(rot);
      v.set(v.x * scale[0], v.y * scale[1], v.z * scale[2]);
      v.add(offset).add(tip);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    base.computeVertexNormals();
    subGeos.push(sanitizeAndIndexGeometry(base));
  }

  return mergeIndexedGeometries(subGeos);
}

/**
 * Generates deterministic procedural branching tree bark and foliage `BufferGeometry` sets.
 */
export function createBranchingTreeGeometry(
  opts: BranchingTreeOptions = {},
): BranchingTreeGeometrySet {
  const seed = opts.seed ?? 42;
  const style: TreeStyle = opts.style ?? 'oak';
  const cfg = TREE_STYLE_CONFIGS[style];
  const rng = createMulberry32(seed);

  const totalHeight = Math.max(1.0, opts.height ?? 5.5);
  const trunkRadius = Math.max(0.04, opts.trunkRadius ?? totalHeight * 0.042);
  const levels = Math.max(1, Math.min(5, Math.round(opts.levels ?? 3)));
  const branchFactor = Math.max(2, Math.min(5, Math.round(opts.branchFactor ?? 3)));
  const spreadAngle = opts.spreadAngle ?? cfg.spreadAngle;
  const gnarl = Math.max(0, Math.min(1, opts.gnarl ?? cfg.gnarl));
  const radialSegments = Math.max(5, Math.round(opts.radialSegments ?? 8));
  const wantLeaves = style !== 'deadwood' && opts.leafClusters !== false;

  const barkGeos: THREE.BufferGeometry[] = [];
  const twigTips: THREE.Vector3[] = [];

  const sampleCurvedSegment = (
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    steps: number,
    droopAmt: number,
    gnarlAmt: number,
  ): { pts: THREE.Vector3[]; endDir: THREE.Vector3 } => {
    const pts: THREE.Vector3[] = [start.clone()];
    const cur = start.clone();
    const d = dir.clone().normalize();
    const stepLen = length / steps;

    for (let s = 1; s <= steps; s++) {
      d.x += (rng() - 0.5) * gnarlAmt * 0.55;
      d.y += droopAmt / steps + (rng() - 0.5) * gnarlAmt * 0.25;
      d.z += (rng() - 0.5) * gnarlAmt * 0.55;
      d.normalize();
      cur.addScaledVector(d, stepLen);
      pts.push(cur.clone());
    }
    return { pts, endDir: d };
  };

  if (style === 'pine') {
    // Tall central leader trunk + whorled tier branches
    const trunkLen = totalHeight * cfg.trunkHeightRatio;
    const trunkSteps = 8;
    const { pts: trunkPts } = sampleCurvedSegment(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0),
      trunkLen,
      trunkSteps,
      0,
      gnarl * 0.4,
    );
    barkGeos.push(
      buildTaperedBranchTube(
        trunkPts,
        trunkRadius,
        trunkRadius * 0.16,
        radialSegments,
        true,
      ),
    );

    const tiers = Math.max(3, levels + 2);
    for (let tier = 0; tier < tiers; tier++) {
      const frac = 0.24 + (tier / Math.max(1, tiers - 1)) * 0.72;
      const idx = Math.min(trunkPts.length - 1, Math.floor(frac * (trunkPts.length - 1)));
      const anchor = trunkPts[idx];
      const tierRadius = trunkRadius * (1 - frac * 0.75) * 0.45;
      const branchLen = totalHeight * 0.36 * (1 - frac * 0.68);
      const count = tier === tiers - 1 ? 3 : branchFactor + 1;
      const azOffset = rng() * Math.PI * 2;

      for (let b = 0; b < count; b++) {
        const az = azOffset + (b / count) * Math.PI * 2 + (rng() - 0.5) * 0.35;
        const dir = new THREE.Vector3(
          Math.sin(spreadAngle) * Math.cos(az),
          Math.cos(spreadAngle) + (frac > 0.7 ? 0.35 : -0.1),
          Math.sin(spreadAngle) * Math.sin(az),
        ).normalize();

        const { pts: bPts, endDir } = sampleCurvedSegment(
          anchor,
          dir,
          branchLen,
          4,
          cfg.droop * (1 - frac * 0.5),
          gnarl,
        );
        barkGeos.push(
          buildTaperedBranchTube(
            bPts,
            tierRadius,
            tierRadius * 0.24,
            Math.max(5, radialSegments - 2),
            false,
          ),
        );
        twigTips.push(bPts[bPts.length - 1].clone());

        if (levels >= 2) {
          const mid = bPts[Math.floor(bPts.length * 0.6)];
          for (const side of [-1, 1] as const) {
            const subDir = endDir
              .clone()
              .applyAxisAngle(new THREE.Vector3(0, 1, 0), side * 0.55)
              .normalize();
            const { pts: sPts } = sampleCurvedSegment(
              mid,
              subDir,
              branchLen * 0.52,
              3,
              -0.08,
              gnarl * 0.6,
            );
            barkGeos.push(
              buildTaperedBranchTube(
                sPts,
                tierRadius * 0.45,
                tierRadius * 0.14,
                5,
                false,
              ),
            );
            twigTips.push(sPts[sPts.length - 1].clone());
          }
        }
      }
    }
    twigTips.push(trunkPts[trunkPts.length - 1].clone());
  } else {
    // Recursive branching for oak, willow, birch, deadwood
    const trunkLen = totalHeight * cfg.trunkHeightRatio;
    const { pts: trunkPts, endDir: trunkDir } = sampleCurvedSegment(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0),
      trunkLen,
      6,
      0,
      gnarl * 0.55,
    );
    barkGeos.push(
      buildTaperedBranchTube(
        trunkPts,
        trunkRadius,
        trunkRadius * cfg.taperRate,
        radialSegments,
        true,
      ),
    );

    const growBranch = (
      origin: THREE.Vector3,
      parentDir: THREE.Vector3,
      length: number,
      radius: number,
      depth: number,
    ): void => {
      const steps = depth === 1 ? 4 : 3;
      const { pts, endDir } = sampleCurvedSegment(
        origin,
        parentDir,
        length,
        steps,
        cfg.droop * (depth >= levels ? 1.4 : 0.6),
        gnarl,
      );
      const endRadius = radius * cfg.taperRate;
      const segs = Math.max(5, radialSegments - depth);
      barkGeos.push(buildTaperedBranchTube(pts, radius, endRadius, segs, false));

      const tip = pts[pts.length - 1];
      if (depth >= levels) {
        twigTips.push(tip.clone());
        return;
      }

      // Build perpendicular basis around endDir for fanning child branches
      const ref =
        Math.abs(endDir.y) < 0.9
          ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(1, 0, 0);
      const uAxis = new THREE.Vector3().crossVectors(ref, endDir).normalize();
      const vAxis = new THREE.Vector3().crossVectors(endDir, uAxis).normalize();
      const baseAz = rng() * Math.PI * 2;

      for (let i = 0; i < branchFactor; i++) {
        const az = baseAz + (i / branchFactor) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const tilt = spreadAngle * (0.75 + rng() * 0.45);
        const childDir = new THREE.Vector3()
          .addScaledVector(endDir, Math.cos(tilt))
          .addScaledVector(uAxis, Math.sin(tilt) * Math.cos(az))
          .addScaledVector(vAxis, Math.sin(tilt) * Math.sin(az))
          .normalize();

        const spawnPt =
          i === 0 && pts.length > 2
            ? pts[pts.length - 2]
            : tip;

        growBranch(
          spawnPt,
          childDir,
          length * cfg.lengthDecay * (0.86 + rng() * 0.24),
          endRadius * 0.86,
          depth + 1,
        );
      }
    };

    const crownStart = trunkPts[trunkPts.length - 1];
    const primaryCount = branchFactor;
    const baseAz = rng() * Math.PI * 2;
    const ref = new THREE.Vector3(1, 0, 0);
    const uAxis = new THREE.Vector3().crossVectors(ref, trunkDir).normalize();
    const vAxis = new THREE.Vector3().crossVectors(trunkDir, uAxis).normalize();

    for (let i = 0; i < primaryCount; i++) {
      const az = baseAz + (i / primaryCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const tilt = spreadAngle * (0.65 + rng() * 0.35);
      const dir = new THREE.Vector3()
        .addScaledVector(trunkDir, Math.cos(tilt))
        .addScaledVector(uAxis, Math.sin(tilt) * Math.cos(az))
        .addScaledVector(vAxis, Math.sin(tilt) * Math.sin(az))
        .normalize();

      const spawn = i === 0 && trunkPts.length > 2 ? trunkPts[trunkPts.length - 2] : crownStart;
      growBranch(
        spawn,
        dir,
        trunkLen * cfg.lengthDecay * 1.15,
        trunkRadius * cfg.taperRate * 0.82,
        1,
      );
    }
  }

  let bark = sanitizeAndIndexGeometry(mergeIndexedGeometries(barkGeos));
  bark.computeBoundingBox();
  const minY = bark.boundingBox && !bark.boundingBox.isEmpty() ? bark.boundingBox.min.y : 0;

  if (Math.abs(minY) > 1e-6) {
    const pArr = bark.getAttribute('position');
    for (let i = 0; i < pArr.count; i++) {
      pArr.setY(i, pArr.getY(i) - minY);
    }
    pArr.needsUpdate = true;
    bark.computeBoundingBox();
    bark.computeBoundingSphere();
    for (const tip of twigTips) {
      tip.y -= minY;
    }
  }

  let foliage: THREE.BufferGeometry | null = null;
  if (wantLeaves && twigTips.length > 0) {
    const tuftRadius = Math.max(0.22, totalHeight * 0.095);
    const tuftGeos = twigTips.map((tip) =>
      buildLeafTuftAtTip(tip, tuftRadius * (0.8 + rng() * 0.4), cfg.leafScale, rng),
    );
    foliage = sanitizeAndIndexGeometry(mergeIndexedGeometries(tuftGeos));
  }

  return { bark, foliage, twigTips };
}

/**
 * Builds a complete deterministic procedural branching tree `THREE.Group`.
 */
export function createBranchingTree(opts: BranchingTreeOptions = {}): THREE.Group {
  const style: TreeStyle = opts.style ?? 'oak';
  const cfg = TREE_STYLE_CONFIGS[style];
  const { bark, foliage } = createBranchingTreeGeometry(opts);

  const barkMat =
    opts.barkMaterial ??
    new THREE.MeshStandardMaterial({
      color: style === 'birch' ? '#d8d4c8' : '#5e4736',
      roughness: 0.9,
      metalness: 0.0,
    });

  const group = new THREE.Group();
  group.name = `tree_${style}`;

  const barkMesh = new THREE.Mesh(bark, barkMat);
  barkMesh.name = 'tree_bark';
  barkMesh.castShadow = true;
  barkMesh.receiveShadow = true;
  group.add(barkMesh);

  if (foliage) {
    const leafMat =
      opts.leafMaterial ??
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(opts.leafColor ?? cfg.leafColor),
        roughness: 0.78,
        metalness: 0.0,
      });
    const foliageMesh = new THREE.Mesh(foliage, leafMat);
    foliageMesh.name = 'tree_foliage';
    foliageMesh.castShadow = true;
    foliageMesh.receiveShadow = true;
    group.add(foliageMesh);
  }

  group.userData.stageblock = { role: 'foliage', boundsShape: 'cylinder' };
  return group;
}
