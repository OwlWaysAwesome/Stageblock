import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

export type DecalPatternKind =
  | 'grime'
  | 'crack'
  | 'puddle_stain'
  | 'scorch'
  | 'road_stripe'
  | 'moss_patch'
  | 'poster'
  | 'grate';

export interface DecalTextureOptions {
  kind: DecalPatternKind;
  /** Square texture resolution in pixels (default `128`). */
  size?: number;
  /** Primary tint color (defaults per pattern). */
  color?: THREE.ColorRepresentation;
  /** Secondary accent color (defaults per pattern). */
  accentColor?: THREE.ColorRepresentation;
  /** Deterministic PRNG seed (default `1337`). */
  seed?: number;
}

function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2d(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2d(xi, yi, seed);
  const b = hash2d(xi + 1, yi, seed);
  const c = hash2d(xi, yi + 1, seed);
  const d = hash2d(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm2d(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2d(x * freq, y * freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / Math.max(norm, 1e-6);
}

const DEFAULT_DECAL_COLORS: Record<DecalPatternKind, [string, string]> = {
  grime: ['#2d2721', '#4a4035'],
  crack: ['#171615', '#3e3b37'],
  puddle_stain: ['#1b1f24', '#313942'],
  scorch: ['#121010', '#3d2a1f'],
  road_stripe: ['#e6d8a2', '#b8ab7a'],
  moss_patch: ['#3d542d', '#587039'],
  poster: ['#d9cfb8', '#8f3a2e'],
  grate: ['#292d33', '#49505a'],
};

/**
 * Synthesizes a deterministic procedural RGBA `THREE.DataTexture` decal map (works in both
 * browser and headless Node without `<canvas>`). Ideal for grime, cracks, road markings,
 * moss patches, scorch marks, posters, and ventilation grates.
 */
export function createDecalTexture(opts: DecalTextureOptions): THREE.DataTexture {
  const size = THREE.MathUtils.clamp(Math.round(opts.size ?? 128), 16, 1024);
  const seed = opts.seed ?? 1337;
  const [defA, defB] = DEFAULT_DECAL_COLORS[opts.kind];
  const colA = new THREE.Color(opts.color ?? defA);
  const colB = new THREE.Color(opts.accentColor ?? defB);
  const tmpColor = new THREE.Color();
  const data = new Uint8Array(size * size * 4);

  for (let py = 0; py < size; py++) {
    const v = (py + 0.5) / size;
    const ny = v * 2 - 1;
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const nx = u * 2 - 1;
      const rad = Math.hypot(nx, ny);
      const n1 = fbm2d(u * 6, v * 6, seed, 4);
      const n2 = fbm2d(u * 14 + 3.1, v * 14 - 2.4, seed + 97, 3);

      let alpha = 0;
      let blend = n2;

      switch (opts.kind) {
        case 'grime': {
          const edge = 1 - THREE.MathUtils.smoothstep(rad + (n1 - 0.5) * 0.45, 0.35, 0.96);
          alpha = THREE.MathUtils.clamp(edge * (0.45 + 0.55 * n2), 0, 1);
          break;
        }
        case 'crack': {
          // Sharp ridge-lines radiating from center with organic jitter
          const warpX = nx + (n1 - 0.5) * 0.38;
          const warpY = ny + (n2 - 0.5) * 0.38;
          const ridgeA = 1 - Math.min(1, Math.abs(warpX * 0.85 + warpY * 0.42) * 14);
          const ridgeB = 1 - Math.min(1, Math.abs(warpX * 0.35 - warpY * 0.92) * 16);
          const ridge = Math.max(ridgeA, ridgeB * 0.85);
          const radialMask = 1 - THREE.MathUtils.smoothstep(rad, 0.45, 0.95);
          alpha = THREE.MathUtils.clamp(Math.pow(Math.max(0, ridge), 1.4) * radialMask, 0, 1);
          blend = 1 - ridge;
          break;
        }
        case 'puddle_stain': {
          const blob = 1 - THREE.MathUtils.smoothstep(rad + (n1 - 0.5) * 0.4, 0.55, 0.88);
          const rim = Math.exp(-Math.pow((rad + (n1 - 0.5) * 0.35 - 0.68) * 10, 2));
          alpha = THREE.MathUtils.clamp(blob * 0.55 + rim * 0.38, 0, 0.92);
          blend = rim;
          break;
        }
        case 'scorch': {
          const blast = 1 - THREE.MathUtils.smoothstep(rad + (n1 - 0.5) * 0.32, 0.12, 0.94);
          alpha = THREE.MathUtils.clamp(Math.pow(blast, 1.25) * (0.65 + 0.35 * n2), 0, 1);
          blend = THREE.MathUtils.clamp(rad * 1.15, 0, 1);
          break;
        }
        case 'road_stripe': {
          const inX = Math.abs(nx) < 0.24 ? 1 : 0;
          const inY = Math.abs(ny) < 0.86 ? 1 : 0;
          const wear = THREE.MathUtils.smoothstep(n1 * 0.65 + n2 * 0.35, 0.22, 0.52);
          alpha = inX * inY * wear * 0.92;
          blend = n2;
          break;
        }
        case 'moss_patch': {
          const clump = THREE.MathUtils.smoothstep(n1 * 0.65 + n2 * 0.35 - rad * 0.55, 0.18, 0.44);
          alpha = THREE.MathUtils.clamp(clump * (1 - THREE.MathUtils.smoothstep(rad, 0.65, 0.98)), 0, 0.96);
          blend = n2;
          break;
        }
        case 'poster': {
          const border = Math.max(Math.abs(nx), Math.abs(ny));
          const torn = border + (n1 - 0.5) * 0.08;
          const rect = torn < 0.84 ? 1 : 0;
          const innerBand = Math.abs(ny + 0.2) < 0.22 && Math.abs(nx) < 0.62 ? 1 : 0;
          const lines = Math.abs(nx) < 0.62 && ny > 0.15 && ny < 0.68 && ((py % 8) < 3) ? 0.7 : 0;
          alpha = rect * (0.86 + 0.14 * n2);
          blend = Math.max(innerBand, lines);
          break;
        }
        case 'grate': {
          const border = Math.max(Math.abs(nx), Math.abs(ny));
          const frame = border < 0.92 && border > 0.78 ? 1 : 0;
          const bars = border <= 0.78 && (Math.abs(((u * 8) % 1) - 0.5) < 0.16 || Math.abs(((v * 3) % 1) - 0.5) < 0.08) ? 1 : 0;
          const hole = border <= 0.78 && !bars ? 0.82 : 0;
          alpha = Math.max(frame, bars, hole);
          blend = frame || bars ? 0.85 : 0.05;
          break;
        }
      }

      // Encode linear THREE.Color into sRGB bytes for the SRGBColorSpace DataTexture
      tmpColor.copy(colA).lerp(colB, blend).convertLinearToSRGB();

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(THREE.MathUtils.clamp(tmpColor.r, 0, 1) * 255);
      data[idx + 1] = Math.round(THREE.MathUtils.clamp(tmpColor.g, 0, 1) * 255);
      data[idx + 2] = Math.round(THREE.MathUtils.clamp(tmpColor.b, 0, 1) * 255);
      data[idx + 3] = Math.round(THREE.MathUtils.clamp(alpha, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export interface ProjectDecalOptions {
  /** World-space projection center point on the target mesh surface. */
  position: THREE.Vector3 | [number, number, number];
  /** World-space surface normal (oriented outward from the surface). */
  normal?: THREE.Vector3 | [number, number, number];
  /** Explicit Euler orientation override (if omitted, derived from `normal` + `roll`). */
  orientation?: THREE.Euler;
  /** Roll angle around surface normal in radians (default `0`). */
  roll?: number;
  /** Decal box dimensions `[width, height, depth]` in meters (default `[1, 1, 0.5]`). */
  size?: THREE.Vector3 | [number, number, number];
  /** Optional procedural pattern (used if `map` is not supplied). */
  pattern?: DecalPatternKind;
  /** Custom albedo/alpha decal texture (overrides `pattern`). */
  map?: THREE.Texture;
  color?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  seed?: number;
  name?: string;
}

export interface ProjectedDecalHandle {
  mesh: THREE.Mesh;
  dispose(): void;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function computeDecalOrientation(normal: THREE.Vector3, roll = 0): THREE.Euler {
  const n = normal.clone().normalize();
  if (n.lengthSq() < 1e-6) n.set(0, 1, 0);
  const up = Math.abs(n.y) > 0.98 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), n.clone().negate(), up);
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  if (roll !== 0) {
    const qRoll = new THREE.Quaternion().setFromAxisAngle(n, roll);
    q.premultiply(qRoll);
  }
  return new THREE.Euler().setFromQuaternion(q);
}

/**
 * Projects a polygon-offset decal cleanly onto any `THREE.Mesh` surface using `DecalGeometry`.
 * Tagged with `allowOverlap: true` and `excludeFromGtao: true` so Stageblock audits treat it properly.
 */
export function projectDecal(target: THREE.Mesh, opts: ProjectDecalOptions): ProjectedDecalHandle {
  target.updateMatrixWorld(true);
  const pos = toVec3(opts.position);
  const size = opts.size ? toVec3(opts.size) : new THREE.Vector3(1, 1, 0.5);
  const orientation = opts.orientation
    ? opts.orientation.clone()
    : computeDecalOrientation(opts.normal ? toVec3(opts.normal) : new THREE.Vector3(0, 1, 0), opts.roll ?? 0);

  const ownedTex = !opts.map
    ? createDecalTexture({
        kind: opts.pattern ?? 'grime',
        color: opts.color,
        accentColor: opts.accentColor,
        seed: opts.seed,
      })
    : null;
  const map = opts.map ?? ownedTex!;

  const geo = new DecalGeometry(target, pos, orientation, size);
  const mat = new THREE.MeshStandardMaterial({
    map,
    transparent: true,
    opacity: THREE.MathUtils.clamp(opts.opacity ?? 0.92, 0, 1),
    roughness: THREE.MathUtils.clamp(opts.roughness ?? (opts.pattern === 'puddle_stain' ? 0.14 : 0.84), 0.04, 1),
    metalness: THREE.MathUtils.clamp(opts.metalness ?? (opts.pattern === 'grate' ? 0.65 : 0.04), 0, 1),
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = opts.name ?? `decal_${opts.pattern ?? 'custom'}`;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.stageblock = {
    role: 'prop',
    allowOverlap: true,
    allowFloat: true,
    excludeFromGtao: true,
  };

  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      ownedTex?.dispose();
    },
  };
}

export interface DecalManagerOptions {
  /** Maximum live decals before oldest entries are evicted & disposed (default `128`). */
  maxDecals?: number;
  name?: string;
}

export interface DecalManagerHandle {
  group: THREE.Group;
  readonly count: number;
  project(target: THREE.Mesh, opts: ProjectDecalOptions): ProjectedDecalHandle;
  projectFromRay(
    origin: THREE.Vector3 | [number, number, number],
    direction: THREE.Vector3 | [number, number, number],
    targets: THREE.Object3D | THREE.Object3D[],
    opts?: Omit<ProjectDecalOptions, 'position' | 'normal'> & { maxDistance?: number },
  ): ProjectedDecalHandle | null;
  clear(): void;
  dispose(): void;
}

/**
 * Manages a pooled ring-buffer of projected surface decals with automatic eviction and disposal.
 */
export function createDecalManager(opts?: DecalManagerOptions): DecalManagerHandle {
  const maxDecals = Math.max(1, Math.round(opts?.maxDecals ?? 128));
  const group = new THREE.Group();
  group.name = opts?.name ?? 'stageblock_decals';
  const handles: ProjectedDecalHandle[] = [];
  const raycaster = new THREE.Raycaster();

  const evictIfNeeded = () => {
    while (handles.length >= maxDecals) {
      const oldest = handles.shift();
      if (oldest) {
        group.remove(oldest.mesh);
        oldest.dispose();
      }
    }
  };

  const project = (target: THREE.Mesh, pOpts: ProjectDecalOptions): ProjectedDecalHandle => {
    evictIfNeeded();
    const handle = projectDecal(target, pOpts);
    handles.push(handle);
    group.add(handle.mesh);
    return handle;
  };

  const normalMatrix = new THREE.Matrix3();
  const isChildOfGroup = (node: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = node;
    while (cur) {
      if (cur === group) return true;
      cur = cur.parent;
    }
    return false;
  };

  const projectFromRay: DecalManagerHandle['projectFromRay'] = (origin, direction, targets, pOpts) => {
    const o = toVec3(origin);
    const d = toVec3(direction).normalize();
    raycaster.set(o, d);
    raycaster.far = pOpts?.maxDistance ?? Infinity;
    const list = Array.isArray(targets) ? targets : [targets];
    const hits = raycaster.intersectObjects(list, true);
    for (const hit of hits) {
      const mesh = hit.object as THREE.Mesh;
      if (!mesh.isMesh || !hit.face) continue;
      if (isChildOfGroup(mesh)) continue;
      normalMatrix.getNormalMatrix(mesh.matrixWorld);
      const worldNormal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
      return project(mesh, {
        ...pOpts,
        position: hit.point,
        normal: worldNormal,
      });
    }
    return null;
  };

  const clear = () => {
    while (handles.length > 0) {
      const h = handles.pop();
      if (h) {
        group.remove(h.mesh);
        h.dispose();
      }
    }
  };

  return {
    group,
    get count() {
      return handles.length;
    },
    project,
    projectFromRay,
    clear,
    dispose: clear,
  };
}
