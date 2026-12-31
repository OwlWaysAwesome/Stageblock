import * as THREE from 'three';

// ---------------------------------------------------------------------------
// 1. 2D Metric Navigation Grid + A* Pathfinding with Line-of-Sight Smoothing
// ---------------------------------------------------------------------------

export interface NavigationGridOptions {
  /** World-space origin `[minX, minZ]` of cell `(0, 0)`. */
  origin?: [number, number];
  cols: number;
  rows: number;
  /** Size of each square cell in meters (default `1.0`). */
  cellSize?: number;
  /** Nominal ground Y elevation returned in world waypoints (default `0`). */
  groundY?: number;
}

export interface NavigationGridHandle {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly originX: number;
  readonly originZ: number;
  readonly groundY: number;
  isBlocked(col: number, row: number): boolean;
  setBlocked(col: number, row: number, blocked: boolean): void;
  worldToCell(x: number, z: number): [number, number];
  cellToWorld(col: number, row: number): THREE.Vector3;
  markObstacleBox(minX: number, minZ: number, maxX: number, maxZ: number, pad?: number): void;
  markObstacleCircle(x: number, z: number, radius: number): void;
  findPath(
    start: THREE.Vector3 | [number, number, number],
    goal: THREE.Vector3 | [number, number, number],
    opts?: { smooth?: boolean; maxIterations?: number },
  ): THREE.Vector3[] | null;
}

const NEIGHBORS_8: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

/**
 * Creates a fast deterministic 2D XZ metric navigation grid with A* pathfinding,
 * anti-corner-cutting diagonal traversal, and Bresenham line-of-sight path smoothing.
 */
export function createNavigationGrid(opts: NavigationGridOptions): NavigationGridHandle {
  const cols = Math.max(2, Math.round(opts.cols));
  const rows = Math.max(2, Math.round(opts.rows));
  const cellSize = Math.max(0.1, opts.cellSize ?? 1.0);
  const originX = opts.origin?.[0] ?? -(cols * cellSize) / 2;
  const originZ = opts.origin?.[1] ?? -(rows * cellSize) / 2;
  const groundY = opts.groundY ?? 0;

  const blocked = new Uint8Array(cols * rows);
  const idx = (c: number, r: number) => r * cols + c;
  const inBounds = (c: number, r: number) => c >= 0 && c < cols && r >= 0 && r < rows;

  const isBlocked = (c: number, r: number): boolean => !inBounds(c, r) || blocked[idx(c, r)] !== 0;

  const setBlocked = (c: number, r: number, val: boolean): void => {
    if (!inBounds(c, r)) return;
    blocked[idx(c, r)] = val ? 1 : 0;
  };

  const worldToCell = (x: number, z: number): [number, number] => [
    THREE.MathUtils.clamp(Math.floor((x - originX) / cellSize), 0, cols - 1),
    THREE.MathUtils.clamp(Math.floor((z - originZ) / cellSize), 0, rows - 1),
  ];

  const cellToWorld = (c: number, r: number): THREE.Vector3 =>
    new THREE.Vector3(originX + (c + 0.5) * cellSize, groundY, originZ + (r + 0.5) * cellSize);

  const hasLineOfSight = (c0: number, r0: number, c1: number, r1: number): boolean => {
    let x0 = c0;
    let y0 = r0;
    const dx = Math.abs(c1 - c0);
    const dy = Math.abs(r1 - r0);
    const sx = c0 < c1 ? 1 : -1;
    const sy = r0 < r1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      if (isBlocked(x0, y0)) return false;
      if (x0 === c1 && y0 === r1) return true;
      const e2 = 2 * err;
      const stepX = e2 > -dy;
      const stepY = e2 < dx;
      if (stepX && stepY) {
        // Supercover anti-corner-cutting: disallow squeezing between diagonal corners
        if (isBlocked(x0 + sx, y0) || isBlocked(x0, y0 + sy)) return false;
      }
      if (stepX) {
        err -= dy;
        x0 += sx;
      }
      if (stepY) {
        err += dx;
        y0 += sy;
      }
    }
  };

  const findPath: NavigationGridHandle['findPath'] = (startRaw, goalRaw, fOpts) => {
    const startW = toVec3(startRaw);
    const goalW = toVec3(goalRaw);
    const [sc, sr] = worldToCell(startW.x, startW.z);
    const [gc, gr] = worldToCell(goalW.x, goalW.z);
    if (isBlocked(sc, sr) || isBlocked(gc, gr)) return null;

    const total = cols * rows;
    const gScore = new Float32Array(total).fill(Infinity);
    const fScore = new Float32Array(total).fill(Infinity);
    const cameFrom = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const inOpen = new Uint8Array(total);

    const startId = idx(sc, sr);
    const goalId = idx(gc, gr);
    const heuristic = (c: number, r: number) => Math.hypot(gc - c, gr - r);

    gScore[startId] = 0;
    fScore[startId] = heuristic(sc, sr);

    const openList: number[] = [startId];
    inOpen[startId] = 1;
    const maxIters = fOpts?.maxIterations ?? total * 4;
    let iters = 0;

    while (openList.length > 0 && iters++ < maxIters) {
      // Pick node with lowest fScore
      let bestPos = 0;
      let bestF = fScore[openList[0]];
      for (let i = 1; i < openList.length; i++) {
        const f = fScore[openList[i]];
        if (f < bestF) {
          bestF = f;
          bestPos = i;
        }
      }
      const cur = openList[bestPos];
      openList[bestPos] = openList[openList.length - 1];
      openList.pop();
      inOpen[cur] = 0;

      if (cur === goalId) {
        // Reconstruct cell path
        const cells: Array<[number, number]> = [];
        let node = cur;
        while (node !== -1) {
          cells.push([node % cols, Math.floor(node / cols)]);
          node = cameFrom[node];
        }
        cells.reverse();

        if (fOpts?.smooth !== false && cells.length > 2) {
          const smoothed: Array<[number, number]> = [cells[0]];
          let anchor = 0;
          while (anchor < cells.length - 1) {
            let furthest = anchor + 1;
            for (let probe = cells.length - 1; probe > anchor + 1; probe--) {
              if (hasLineOfSight(cells[anchor][0], cells[anchor][1], cells[probe][0], cells[probe][1])) {
                furthest = probe;
                break;
              }
            }
            smoothed.push(cells[furthest]);
            anchor = furthest;
          }
          return smoothed.map(([c, r]) => cellToWorld(c, r));
        }
        return cells.map(([c, r]) => cellToWorld(c, r));
      }

      closed[cur] = 1;
      const cc = cur % cols;
      const cr = Math.floor(cur / cols);

      for (const [dc, dr, stepCost] of NEIGHBORS_8) {
        const nc = cc + dc;
        const nr = cr + dr;
        if (isBlocked(nc, nr)) continue;
        // Prevent diagonal corner cutting
        if (dc !== 0 && dr !== 0 && (isBlocked(cc + dc, cr) || isBlocked(cc, cr + dr))) {
          continue;
        }
        const nid = idx(nc, nr);
        if (closed[nid]) continue;

        const tentativeG = gScore[cur] + stepCost;
        if (tentativeG < gScore[nid]) {
          cameFrom[nid] = cur;
          gScore[nid] = tentativeG;
          fScore[nid] = tentativeG + heuristic(nc, nr);
          if (!inOpen[nid]) {
            openList.push(nid);
            inOpen[nid] = 1;
          }
        }
      }
    }

    return null;
  };

  return {
    cols,
    rows,
    cellSize,
    originX,
    originZ,
    groundY,
    isBlocked,
    setBlocked,
    worldToCell,
    cellToWorld,
    markObstacleBox(minX, minZ, maxX, maxZ, pad = 0) {
      const loX = Math.min(minX, maxX) - pad;
      const hiX = Math.max(minX, maxX) + pad;
      const loZ = Math.min(minZ, maxZ) - pad;
      const hiZ = Math.max(minZ, maxZ) + pad;
      const rawC0 = Math.floor((loX - originX) / cellSize);
      const rawC1 = Math.floor((hiX - originX) / cellSize);
      const rawR0 = Math.floor((loZ - originZ) / cellSize);
      const rawR1 = Math.floor((hiZ - originZ) / cellSize);
      if (rawC1 < 0 || rawC0 >= cols || rawR1 < 0 || rawR0 >= rows) return;
      const c0 = Math.max(0, rawC0);
      const c1 = Math.min(cols - 1, rawC1);
      const r0 = Math.max(0, rawR0);
      const r1 = Math.min(rows - 1, rawR1);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          setBlocked(c, r, true);
        }
      }
    },
    markObstacleCircle(x, z, radius) {
      if (!(radius >= 0)) return;
      const rSq = radius * radius;
      const rawC0 = Math.floor((x - radius - originX) / cellSize);
      const rawC1 = Math.floor((x + radius - originX) / cellSize);
      const rawR0 = Math.floor((z - radius - originZ) / cellSize);
      const rawR1 = Math.floor((z + radius - originZ) / cellSize);
      if (rawC1 < 0 || rawC0 >= cols || rawR1 < 0 || rawR0 >= rows) return;
      const c0 = Math.max(0, rawC0);
      const c1 = Math.min(cols - 1, rawC1);
      const r0 = Math.max(0, rawR0);
      const r1 = Math.min(rows - 1, rawR1);
      for (let r = r0; r <= r1; r++) {
        const cellMinZ = originZ + r * cellSize;
        const cellMaxZ = cellMinZ + cellSize;
        const closestZ = Math.max(cellMinZ, Math.min(z, cellMaxZ));
        const dz = z - closestZ;
        for (let c = c0; c <= c1; c++) {
          const cellMinX = originX + c * cellSize;
          const cellMaxX = cellMinX + cellSize;
          const closestX = Math.max(cellMinX, Math.min(x, cellMaxX));
          const dx = x - closestX;
          if (dx * dx + dz * dz <= rSq) {
            setBlocked(c, r, true);
          }
        }
      }
    },
    findPath,
  };
}

// ---------------------------------------------------------------------------
// 2. Spline Patrol / Traffic Path Follower
// ---------------------------------------------------------------------------

export interface PathFollowerOptions {
  waypoints: Array<THREE.Vector3 | [number, number, number]>;
  /** Travel speed in meters per second (default `3.2`). */
  speed?: number;
  /** Loop back smoothly to start (default `true`). */
  closed?: boolean;
  /** Reverse direction at ends when `closed === false` (default `true`). */
  pingPong?: boolean;
  /** Subtle roll banking intensity into turns (great for boats, drones, vehicles; default `0`). */
  bankFactor?: number;
  /** Vertical offset above curve/ground in meters (default `0`). */
  yOffset?: number;
  /** Optional ground height sampler to keep patrolling agents flush with terrain. */
  sampleGroundY?: (x: number, z: number) => number;
  /** Initial normalized progress along the path `[0..1]` (default `0`). */
  initialProgress?: number;
}

export interface PathFollowerHandle {
  readonly progress: number;
  speed: number;
  paused: boolean;
  setProgress(u: number): void;
  update(dt: number): THREE.Vector3;
}

/**
 * Drives any `THREE.Object3D` smoothly along a spline patrol, road lane, or flight route
 * with arc-length speed control, look-ahead tangent orientation, banking, and terrain grounding.
 */
export function createPathFollower(
  object: THREE.Object3D,
  opts: PathFollowerOptions,
): PathFollowerHandle {
  const pts = opts.waypoints.map(toVec3);
  if (pts.length < 2) {
    pts.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0));
  }
  const closed = opts.closed !== false;
  const pingPong = opts.pingPong !== false;
  const bankFactor = opts.bankFactor ?? 0;
  const yOffset = opts.yOffset ?? 0;

  const curve = new THREE.CatmullRomCurve3(pts, closed, 'catmullrom', 0.4);
  const totalLen = Math.max(curve.getLength(), 0.01);

  let u = THREE.MathUtils.clamp(opts.initialProgress ?? 0, 0, 1);
  let dir = 1;
  let speed = Math.max(0, opts.speed ?? 3.2);
  let paused = false;

  const curPos = new THREE.Vector3();
  const aheadPos = new THREE.Vector3();
  const tanPrev = new THREE.Vector3();
  const tanCur = new THREE.Vector3();

  const applyPose = () => {
    curve.getPointAt(u, curPos);
    if (opts.sampleGroundY) {
      curPos.y = opts.sampleGroundY(curPos.x, curPos.z);
    }
    curPos.y += yOffset;
    object.position.copy(curPos);

    const lookStep = Math.min(0.02, 0.5 / totalLen);
    let uAhead = u + dir * lookStep;
    if (closed) {
      uAhead = ((uAhead % 1) + 1) % 1;
    } else {
      uAhead = THREE.MathUtils.clamp(uAhead, 0, 1);
    }
    curve.getPointAt(uAhead, aheadPos);
    if (opts.sampleGroundY) {
      aheadPos.y = opts.sampleGroundY(aheadPos.x, aheadPos.z);
    }
    aheadPos.y += yOffset;

    if (aheadPos.distanceToSquared(curPos) > 1e-6) {
      object.lookAt(aheadPos);
      if (bankFactor !== 0) {
        const uBack = closed ? (((u - dir * lookStep) % 1) + 1) % 1 : THREE.MathUtils.clamp(u - dir * lookStep, 0, 1);
        curve.getTangentAt(uBack, tanPrev);
        curve.getTangentAt(u, tanCur);
        const turnCrossY = tanPrev.x * tanCur.z - tanPrev.z * tanCur.x;
        object.rotateZ(THREE.MathUtils.clamp(turnCrossY * bankFactor * 6, -0.65, 0.65));
      }
    }
  };

  applyPose();

  return {
    get progress() {
      return u;
    },
    get speed() {
      return speed;
    },
    set speed(v: number) {
      speed = Math.max(0, v);
    },
    get paused() {
      return paused;
    },
    set paused(v: boolean) {
      paused = v;
    },
    setProgress(nextU) {
      u = closed ? ((nextU % 1) + 1) % 1 : THREE.MathUtils.clamp(nextU, 0, 1);
      applyPose();
    },
    update(rawDt) {
      const dt = THREE.MathUtils.clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0, 0.15);
      if (!paused && speed > 0) {
        const du = (speed * dt) / totalLen;
        u += dir * du;
        if (closed) {
          u = ((u % 1) + 1) % 1;
        } else if (u >= 1) {
          u = 1;
          if (pingPong) dir = -1;
        } else if (u <= 0) {
          u = 0;
          if (pingPong) dir = 1;
        }
        applyPose();
      }
      return curPos.clone();
    },
  };
}

// ---------------------------------------------------------------------------
// 3. 3D Instanced Reynolds Boids Flocking (Birds, Fish, Drones)
// ---------------------------------------------------------------------------

export interface BoidsFlockOptions {
  /** Number of autonomous agents in the flock (default `48`). */
  count?: number;
  /** Custom boid geometry (defaults to a sleek low-poly dart/bird silhouette). */
  geometry?: THREE.BufferGeometry;
  /** Custom boid material (defaults to matte dark slate). */
  material?: THREE.Material;
  boundsMin?: [number, number, number];
  boundsMax?: [number, number, number];
  minSpeed?: number;
  maxSpeed?: number;
  neighborRadius?: number;
  separationRadius?: number;
  separationWeight?: number;
  alignmentWeight?: number;
  cohesionWeight?: number;
  /** Optional spherical obstacles boids smoothly steer around. */
  obstacles?: Array<{ center: [number, number, number]; radius: number }>;
  scale?: number;
  seed?: number;
  name?: string;
}

export interface BoidsFlockHandle {
  mesh: THREE.InstancedMesh;
  readonly count: number;
  update(dt: number): void;
  getBoidPosition(index: number, target?: THREE.Vector3): THREE.Vector3;
  dispose(): void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Single-draw-call 3D Reynolds boids flocking simulation (separation, alignment, cohesion,
 * soft boundary steering, and obstacle avoidance) for ambient birds, fish schools, or drones.
 */
export function createBoidsFlock(opts?: BoidsFlockOptions): BoidsFlockHandle {
  const count = THREE.MathUtils.clamp(Math.round(opts?.count ?? 48), 2, 1024);
  const rand = seededRand(opts?.seed ?? 777);

  const bMin = new THREE.Vector3(...(opts?.boundsMin ?? [-18, 4, -18]));
  const bMax = new THREE.Vector3(...(opts?.boundsMax ?? [18, 16, 18]));
  const minSpeed = Math.max(0.2, opts?.minSpeed ?? 3.0);
  const maxSpeed = Math.max(minSpeed + 0.5, opts?.maxSpeed ?? 6.5);
  const neighborR = Math.max(0.5, opts?.neighborRadius ?? 4.5);
  const neighborRSq = neighborR * neighborR;
  const sepR = Math.max(0.2, opts?.separationRadius ?? 1.6);
  const sepRSq = sepR * sepR;
  const wSep = opts?.separationWeight ?? 1.8;
  const wAli = opts?.alignmentWeight ?? 1.0;
  const wCoh = opts?.cohesionWeight ?? 0.9;
  const scale = opts?.scale ?? 1.0;
  const obstacles = (opts?.obstacles ?? []).map((o) => ({
    center: new THREE.Vector3(...o.center),
    radius: Math.max(0.2, o.radius),
  }));

  const ownsGeo = !opts?.geometry;
  const ownsMat = !opts?.material;
  const geometry =
    opts?.geometry ??
    (() => {
      const g = new THREE.ConeGeometry(0.14, 0.55, 4);
      g.rotateX(Math.PI / 2); // align cone tip along +Z
      return g;
    })();
  const material =
    opts?.material ??
    new THREE.MeshStandardMaterial({ color: '#39414d', roughness: 0.65, metalness: 0.1 });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = opts?.name ?? 'stageblock_boids_flock';
  mesh.frustumCulled = false;

  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const pz = new Float32Array(count);
  const vx = new Float32Array(count);
  const vy = new Float32Array(count);
  const vz = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    px[i] = THREE.MathUtils.lerp(bMin.x, bMax.x, rand());
    py[i] = THREE.MathUtils.lerp(bMin.y, bMax.y, rand());
    pz[i] = THREE.MathUtils.lerp(bMin.z, bMax.z, rand());
    const ang = rand() * Math.PI * 2;
    const spd = THREE.MathUtils.lerp(minSpeed, maxSpeed, rand());
    vx[i] = Math.cos(ang) * spd;
    vy[i] = (rand() - 0.5) * 1.2;
    vz[i] = Math.sin(ang) * spd;
  }

  const dummy = new THREE.Object3D();
  const lookTarget = new THREE.Vector3();

  const syncMatrices = () => {
    for (let i = 0; i < count; i++) {
      dummy.position.set(px[i], py[i], pz[i]);
      lookTarget.set(px[i] + vx[i], py[i] + vy[i], pz[i] + vz[i]);
      dummy.lookAt(lookTarget);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  syncMatrices();

  return {
    mesh,
    get count() {
      return count;
    },
    update(rawDt) {
      const dt = THREE.MathUtils.clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0.001, 0.08);
      const marginX = Math.min(2.5, Math.max(0.05, (bMax.x - bMin.x) * 0.35));
      const marginY = Math.min(2.5, Math.max(0.05, (bMax.y - bMin.y) * 0.35));
      const marginZ = Math.min(2.5, Math.max(0.05, (bMax.z - bMin.z) * 0.35));
      const turnForce = 12.0;

      for (let i = 0; i < count; i++) {
        const ix = px[i];
        const iy = py[i];
        const iz = pz[i];

        let sepX = 0, sepY = 0, sepZ = 0;
        let aliX = 0, aliY = 0, aliZ = 0;
        let cohX = 0, cohY = 0, cohZ = 0;
        let neighbors = 0;

        for (let j = 0; j < count; j++) {
          if (i === j) continue;
          const dx = px[j] - ix;
          const dy = py[j] - iy;
          const dz = pz[j] - iz;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq > neighborRSq || dSq < 1e-8) continue;

          neighbors++;
          aliX += vx[j];
          aliY += vy[j];
          aliZ += vz[j];
          cohX += px[j];
          cohY += py[j];
          cohZ += pz[j];

          if (dSq < sepRSq) {
            const inv = 1 / dSq;
            sepX -= dx * inv;
            sepY -= dy * inv;
            sepZ -= dz * inv;
          }
        }

        let ax = sepX * wSep;
        let ay = sepY * wSep;
        let az = sepZ * wSep;

        if (neighbors > 0) {
          const invN = 1 / neighbors;
          ax += (aliX * invN - vx[i]) * wAli + (cohX * invN - ix) * wCoh;
          ay += (aliY * invN - vy[i]) * wAli + (cohY * invN - iy) * wCoh;
          az += (aliZ * invN - vz[i]) * wAli + (cohZ * invN - iz) * wCoh;
        }

        // Soft containment within bounds (clamped per-axis so narrow boxes remain symmetric)
        if (ix < bMin.x + marginX) ax += turnForce;
        if (ix > bMax.x - marginX) ax -= turnForce;
        if (iy < bMin.y + marginY) ay += turnForce;
        if (iy > bMax.y - marginY) ay -= turnForce;
        if (iz < bMin.z + marginZ) az += turnForce;
        if (iz > bMax.z - marginZ) az -= turnForce;

        // Spherical obstacle repulsion
        for (const obs of obstacles) {
          const dx = ix - obs.center.x;
          const dy = iy - obs.center.y;
          const dz = iz - obs.center.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          const avoidR = obs.radius + 1.5;
          if (dSq < avoidR * avoidR && dSq > 1e-6) {
            const d = Math.sqrt(dSq);
            const push = ((avoidR - d) / avoidR) * 22.0;
            ax += (dx / d) * push;
            ay += (dy / d) * push;
            az += (dz / d) * push;
          }
        }

        vx[i] += ax * dt;
        vy[i] += ay * dt;
        vz[i] += az * dt;

        const spd = Math.hypot(vx[i], vy[i], vz[i]);
        if (spd > maxSpeed) {
          const s = maxSpeed / spd;
          vx[i] *= s;
          vy[i] *= s;
          vz[i] *= s;
        } else if (spd < minSpeed && spd > 1e-5) {
          const s = minSpeed / spd;
          vx[i] *= s;
          vy[i] *= s;
          vz[i] *= s;
        }

        px[i] += vx[i] * dt;
        py[i] += vy[i] * dt;
        pz[i] += vz[i] * dt;
      }

      syncMatrices();
    },
    getBoidPosition(index, target) {
      const i = THREE.MathUtils.clamp(index, 0, count - 1);
      return (target ?? new THREE.Vector3()).set(px[i], py[i], pz[i]);
    },
    dispose() {
      mesh.parent?.remove(mesh);
      mesh.dispose();
      if (ownsGeo) geometry.dispose();
      if (ownsMat) material.dispose();
    },
  };
}
