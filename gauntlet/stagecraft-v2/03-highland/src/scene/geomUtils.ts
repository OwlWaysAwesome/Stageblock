import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an organic faceted angular highland granite slab / stone block
 * centered at origin with deterministic vertex displacement and flat-ish top/bottom faces.
 */
export function createWeatheredSlabGeometry(
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  detail = 1,
): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const base = new THREE.IcosahedronGeometry(1, detail);
  const geom = base.index ? base.toNonIndexed() : base;
  if (geom !== base) base.dispose();

  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const f1 = 2.1 + rand() * 1.1;
  const f2 = 3.2 + rand() * 1.4;

  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    // Flatten top and bottom gently so dry-stone courses seat naturally
    vy = Math.sign(vy) * Math.pow(Math.abs(vy), 0.78);

    const n =
      0.11 * Math.sin(vx * f1 + p1) * Math.cos(vz * f1 + p2) +
      0.08 * Math.sin((vx + vy) * f2 + p3) +
      0.06 * Math.cos((vz - vy) * 4.3 + p1 * 0.7);

    const scale = 1.0 + n;
    vx *= rx * scale;
    vy *= ry * (0.94 + 0.08 * Math.cos(vx * 3.1 + p2));
    vz *= rz * scale;

    pos.setXYZ(i, vx, vy, vz);
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * Normalizes attributes (non-indexed, position + normal + uv, optional color)
 * and merges an array of BufferGeometries safely, disposing intermediate copies.
 */
export function safeMergeGeometries(
  geometries: THREE.BufferGeometry[],
  keepVertexColors = false,
): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];
  for (const g of geometries) {
    const copy = g.index ? g.toNonIndexed() : g.clone();
    if (!copy.getAttribute('normal')) {
      copy.computeVertexNormals();
    }
    const count = copy.getAttribute('position').count;
    if (!copy.getAttribute('uv')) {
      copy.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (keepVertexColors) {
      if (!copy.getAttribute('color')) {
        const col = new Float32Array(count * 3);
        col.fill(1);
        copy.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
    } else if (copy.getAttribute('color')) {
      copy.deleteAttribute('color');
    }
    // Strip any extra attributes like uv1/tangent to keep merge uniform
    for (const key of Object.keys(copy.attributes)) {
      if (
        key !== 'position' &&
        key !== 'normal' &&
        key !== 'uv' &&
        !(keepVertexColors && key === 'color')
      ) {
        copy.deleteAttribute(key);
      }
    }
    normalized.push(copy);
  }

  const merged = mergeGeometries(normalized, false);
  for (const n of normalized) n.dispose();
  if (!merged) {
    throw new Error('[highland] Failed to merge geometries');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
