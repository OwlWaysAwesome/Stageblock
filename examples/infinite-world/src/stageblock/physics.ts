import * as THREE from 'three';

export type PhysicsShapeKind = 'sphere' | 'box';

export interface PhysicsBodyOptions {
  id?: string;
  shape?: PhysicsShapeKind;
  /** Sphere radius in meters (auto-inferred from mesh bounding box when omitted). */
  radius?: number;
  /** Half-extents `[hx, hy, hz]` for box shapes (auto-inferred from mesh bounding box when omitted). */
  halfExtents?: [number, number, number];
  /** Mass in kg (`0` = static immovable collider; default `1.0`). */
  mass?: number;
  /** Bounciness coefficient `[0..1]` (default `0.35`). */
  restitution?: number;
  /** Surface friction `[0..1]` (default `0.55`). */
  friction?: number;
  /** Exponential linear air drag per second (default `0.08`). */
  linearDamping?: number;
  /** Exponential angular drag per second (default `0.15`). */
  angularDamping?: number;
  /** Initial linear velocity `[vx, vy, vz]` in m/s. */
  velocity?: [number, number, number];
  /** Optional collision callback fired on contact impulses above threshold. */
  onCollide?: (other: PhysicsBodyHandle | null, impactSpeed: number) => void;
}

export interface PhysicsBodyHandle {
  readonly id: string;
  readonly mesh: THREE.Object3D | null;
  readonly shape: PhysicsShapeKind;
  readonly radius: number;
  readonly halfExtents: THREE.Vector3;
  readonly mass: number;
  readonly invMass: number;
  readonly isStatic: boolean;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly angularVelocity: THREE.Vector3;
  restitution: number;
  friction: number;
  applyImpulse(impulse: THREE.Vector3 | [number, number, number]): void;
  setVelocity(velocity: THREE.Vector3 | [number, number, number]): void;
  setPosition(position: THREE.Vector3 | [number, number, number]): void;
}

export interface PhysicsWorldOptions {
  /** Gravity vector in m/s^2 (default `[0, -9.81, 0]`). */
  gravity?: [number, number, number];
  /** Optional infinite static ground plane elevation (`null` disables floor; default `0`). */
  floorY?: number | null;
  /** Fixed simulation timestep in seconds (default `1 / 60`). */
  fixedTimeStep?: number;
  /** Solver substeps per fixed step for stable stacking (default `2`). */
  substeps?: number;
}

export interface PhysicsRaycastHit {
  body: PhysicsBodyHandle;
  distance: number;
  point: THREE.Vector3;
}

export interface PhysicsWorldHandle {
  addBody(mesh: THREE.Object3D | null, opts?: PhysicsBodyOptions): PhysicsBodyHandle;
  addStaticBox(
    min: THREE.Vector3 | [number, number, number],
    max: THREE.Vector3 | [number, number, number],
    id?: string,
  ): PhysicsBodyHandle;
  removeBody(bodyOrId: PhysicsBodyHandle | string): boolean;
  applyExplosion(origin: THREE.Vector3 | [number, number, number], radius: number, strength: number): number;
  /** Raycasts against dynamic physics bodies and applies a directional impulse to the closest hit. */
  raycastImpulse(
    origin: THREE.Vector3 | [number, number, number],
    direction: THREE.Vector3 | [number, number, number],
    force: number,
    maxDistance?: number,
  ): PhysicsRaycastHit | null;
  step(dt: number): void;
  getBodies(): PhysicsBodyHandle[];
  dispose(): void;
}

interface InternalBody extends PhysicsBodyHandle {
  linearDamping: number;
  angularDamping: number;
  /** World-space orientation quaternion for oriented box colliders & rolling meshes. */
  quaternion: THREE.Quaternion;
  /** Local-space vector from mesh world pivot to collider center (handles base-anchored GLBs & beveled boxes). */
  localCenterOffset: THREE.Vector3;
  onCollide?: (other: PhysicsBodyHandle | null, impactSpeed: number) => void;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function syncBodyToMesh(body: InternalBody): void {
  if (!body.mesh) return;
  const rotOff = body.localCenterOffset.clone().applyQuaternion(body.quaternion);
  const targetWorldPos = body.position.clone().sub(rotOff);

  if (body.mesh.parent) {
    body.mesh.parent.updateMatrixWorld(true);
    const parentWorldQuat = body.mesh.parent.getWorldQuaternion(new THREE.Quaternion());
    body.mesh.quaternion.copy(parentWorldQuat.invert().multiply(body.quaternion)).normalize();
    body.mesh.position.copy(body.mesh.parent.worldToLocal(targetWorldPos));
  } else {
    body.mesh.quaternion.copy(body.quaternion);
    body.mesh.position.copy(targetWorldPos);
  }
}

/**
 * Computes tight local-space bounding box of `mesh` (unrotated) multiplied by world scale,
 * so a 45°-rotated thin wall keeps thin OBB half-extents instead of becoming an inflated world AABB.
 */
function computeLocalBoundsWithWorldScale(
  mesh: THREE.Object3D,
): { box: THREE.Box3; worldScale: THREE.Vector3 } {
  mesh.updateMatrixWorld(true);
  const worldScale = new THREE.Vector3();
  mesh.getWorldScale(worldScale);
  worldScale.set(Math.abs(worldScale.x), Math.abs(worldScale.y), Math.abs(worldScale.z));

  const invRoot = mesh.matrixWorld.clone().invert();
  const localBox = new THREE.Box3();
  const childMat = new THREE.Matrix4();
  const childBox = new THREE.Box3();

  mesh.traverse((node) => {
    const m = node as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    if (!m.geometry.boundingBox || m.geometry.boundingBox.isEmpty()) return;
    childMat.multiplyMatrices(invRoot, m.matrixWorld);
    childBox.copy(m.geometry.boundingBox).applyMatrix4(childMat);
    localBox.union(childBox);
  });

  if (!localBox.isEmpty()) {
    localBox.min.multiply(worldScale);
    localBox.max.multiply(worldScale);
  }
  return { box: localBox, worldScale };
}

/**
 * Zero-WASM deterministic rigid-body impulse physics world supporting dynamic spheres & boxes,
 * static OBB/AABB/plane colliders, gravity, stacking, restitution bounce, Coulomb friction,
 * rolling angular velocity, explosions, occluded raycast impulses, and parent-safe `THREE.Object3D` sync.
 */
export function createPhysicsWorld(opts?: PhysicsWorldOptions): PhysicsWorldHandle {
  const gravity = opts?.gravity ? new THREE.Vector3(...opts.gravity) : new THREE.Vector3(0, -9.81, 0);
  const floorY = opts?.floorY === undefined ? 0 : opts.floorY;
  const fixedDt = Math.max(1 / 240, opts?.fixedTimeStep ?? 1 / 60);
  const substeps = THREE.MathUtils.clamp(Math.round(opts?.substeps ?? 2), 1, 8);

  const bodies: InternalBody[] = [];
  let nextId = 1;
  let accumulator = 0;

  const tmpNormal = new THREE.Vector3();
  const tmpRelVel = new THREE.Vector3();
  const tmpTangent = new THREE.Vector3();
  const tmpAxis = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpInvQuat = new THREE.Quaternion();
  const tmpLocal = new THREE.Vector3();

  const resolveContact = (
    a: InternalBody,
    b: InternalBody | null,
    normal: THREE.Vector3, // points from B into A
    penetration: number,
  ) => {
    const invMassA = a.invMass;
    const invMassB = b ? b.invMass : 0;
    const invSum = invMassA + invMassB;
    if (invSum <= 0) return;

    // Positional Baumgarte projection to prevent sinking/jitter
    const slop = 0.002;
    const percent = 0.78;
    const corrMag = (Math.max(penetration - slop, 0) / invSum) * percent;
    a.position.addScaledVector(normal, corrMag * invMassA);
    if (b && !b.isStatic) {
      b.position.addScaledVector(normal, -corrMag * invMassB);
    }

    // Relative velocity along contact normal
    if (b) {
      tmpRelVel.copy(a.velocity).sub(b.velocity);
    } else {
      tmpRelVel.copy(a.velocity);
    }
    const velAlongNormal = tmpRelVel.dot(normal);
    if (velAlongNormal >= 0) return;

    const e = b ? Math.min(a.restitution, b.restitution) : a.restitution;
    // Suppress micro-bounces so resting bodies settle cleanly
    const effectiveE = Math.abs(velAlongNormal) < 0.35 ? 0 : e;
    const j = (-(1 + effectiveE) * velAlongNormal) / invSum;

    a.velocity.addScaledVector(normal, j * invMassA);
    if (b && !b.isStatic) {
      b.velocity.addScaledVector(normal, -j * invMassB);
    }

    // Tangential Coulomb friction
    tmpTangent.copy(tmpRelVel).addScaledVector(normal, -velAlongNormal);
    const tanLen = tmpTangent.length();
    if (tanLen > 1e-5) {
      tmpTangent.divideScalar(tanLen);
      const jtRaw = -tmpRelVel.dot(tmpTangent) / invSum;
      const mu = b ? Math.sqrt(a.friction * b.friction) : a.friction;
      const jt = THREE.MathUtils.clamp(jtRaw, -j * mu, j * mu);
      a.velocity.addScaledVector(tmpTangent, jt * invMassA);
      if (b && !b.isStatic) {
        b.velocity.addScaledVector(tmpTangent, -jt * invMassB);
      }

      // Rolling torque approximation for spheres
      if (a.shape === 'sphere' && !a.isStatic && a.radius > 1e-4) {
        tmpAxis.crossVectors(normal, a.velocity);
        a.angularVelocity.lerp(tmpAxis.multiplyScalar(1 / a.radius), 0.35);
      }
    }

    const impactSpeed = -velAlongNormal;
    if (impactSpeed > 0.4) {
      a.onCollide?.(b, impactSpeed);
      b?.onCollide?.(a, impactSpeed);
    }
  };

  const collidePair = (a: InternalBody, b: InternalBody) => {
    if (a.isStatic && b.isStatic) return;

    if (a.shape === 'sphere' && b.shape === 'sphere') {
      tmpNormal.copy(a.position).sub(b.position);
      const distSq = tmpNormal.lengthSq();
      const radSum = a.radius + b.radius;
      if (distSq >= radSum * radSum) return;
      const dist = Math.sqrt(distSq);
      if (dist > 1e-6) tmpNormal.divideScalar(dist);
      else tmpNormal.set(0, 1, 0);
      resolveContact(a, b, tmpNormal, radSum - dist);
      return;
    }

    if (a.shape === 'sphere' && b.shape === 'box') {
      // Transform sphere center into box B's oriented local frame (exact OBB sphere collision)
      tmpInvQuat.copy(b.quaternion).invert();
      tmpLocal.copy(a.position).sub(b.position).applyQuaternion(tmpInvQuat);

      const cx = THREE.MathUtils.clamp(tmpLocal.x, -b.halfExtents.x, b.halfExtents.x);
      const cy = THREE.MathUtils.clamp(tmpLocal.y, -b.halfExtents.y, b.halfExtents.y);
      const cz = THREE.MathUtils.clamp(tmpLocal.z, -b.halfExtents.z, b.halfExtents.z);
      tmpNormal.set(tmpLocal.x - cx, tmpLocal.y - cy, tmpLocal.z - cz);
      const distSq = tmpNormal.lengthSq();
      if (distSq >= a.radius * a.radius) return;
      const dist = Math.sqrt(distSq);
      if (dist > 1e-6) {
        tmpNormal.divideScalar(dist).applyQuaternion(b.quaternion).normalize();
        resolveContact(a, b, tmpNormal, a.radius - dist);
      } else {
        // Sphere center is inside the box: push out along the closest box face (never hardcode +Y)
        const dx = b.halfExtents.x - Math.abs(tmpLocal.x);
        const dy = b.halfExtents.y - Math.abs(tmpLocal.y);
        const dz = b.halfExtents.z - Math.abs(tmpLocal.z);
        let facePen: number;
        if (dx <= dy && dx <= dz) {
          tmpNormal.set(tmpLocal.x >= 0 ? 1 : -1, 0, 0);
          facePen = dx;
        } else if (dy <= dx && dy <= dz) {
          tmpNormal.set(0, tmpLocal.y >= 0 ? 1 : -1, 0);
          facePen = dy;
        } else {
          tmpNormal.set(0, 0, tmpLocal.z >= 0 ? 1 : -1);
          facePen = dz;
        }
        tmpNormal.applyQuaternion(b.quaternion).normalize();
        resolveContact(a, b, tmpNormal, facePen + a.radius);
      }
      return;
    }

    if (a.shape === 'box' && b.shape === 'sphere') {
      collidePair(b, a);
      return;
    }

    // Box vs Box: Separating Axis Theorem (6 face normals of OBB A & OBB B)
    const axesA = [
      new THREE.Vector3(1, 0, 0).applyQuaternion(a.quaternion),
      new THREE.Vector3(0, 1, 0).applyQuaternion(a.quaternion),
      new THREE.Vector3(0, 0, 1).applyQuaternion(a.quaternion),
    ];
    const axesB = [
      new THREE.Vector3(1, 0, 0).applyQuaternion(b.quaternion),
      new THREE.Vector3(0, 1, 0).applyQuaternion(b.quaternion),
      new THREE.Vector3(0, 0, 1).applyQuaternion(b.quaternion),
    ];
    const dVec = a.position.clone().sub(b.position);

    let minOverlap = Infinity;
    let bestAxis = axesA[1];
    let bestSign = 1;

    const testAxis = (axis: THREE.Vector3): boolean => {
      const projA =
        a.halfExtents.x * Math.abs(axis.dot(axesA[0])) +
        a.halfExtents.y * Math.abs(axis.dot(axesA[1])) +
        a.halfExtents.z * Math.abs(axis.dot(axesA[2]));
      const projB =
        b.halfExtents.x * Math.abs(axis.dot(axesB[0])) +
        b.halfExtents.y * Math.abs(axis.dot(axesB[1])) +
        b.halfExtents.z * Math.abs(axis.dot(axesB[2]));
      const distOnAxis = dVec.dot(axis);
      const overlap = projA + projB - Math.abs(distOnAxis);
      if (overlap <= 0) return false;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestAxis = axis;
        bestSign = distOnAxis >= 0 ? 1 : -1;
      }
      return true;
    };

    for (let k = 0; k < 3; k++) {
      if (!testAxis(axesA[k])) return;
    }
    for (let k = 0; k < 3; k++) {
      if (!testAxis(axesB[k])) return;
    }

    tmpNormal.copy(bestAxis).multiplyScalar(bestSign).normalize();
    resolveContact(a, b, tmpNormal, minOverlap);
  };

  const stepFixed = (dt: number) => {
    const subDt = dt / substeps;
    for (let s = 0; s < substeps; s++) {
      // 1. Integrate forces & velocities
      for (const b of bodies) {
        if (b.isStatic) continue;
        b.velocity.addScaledVector(gravity, subDt);
        const linDecay = Math.exp(-b.linearDamping * subDt);
        const angDecay = Math.exp(-b.angularDamping * subDt);
        b.velocity.multiplyScalar(linDecay);
        b.angularVelocity.multiplyScalar(angDecay);
        b.position.addScaledVector(b.velocity, subDt);
      }

      // 2. Floor plane contacts (using oriented world Y half-extent for rotated boxes)
      if (floorY !== null) {
        for (const b of bodies) {
          if (b.isStatic) continue;
          let bottomOffset: number;
          if (b.shape === 'sphere') {
            bottomOffset = b.radius;
          } else {
            const axX = new THREE.Vector3(1, 0, 0).applyQuaternion(b.quaternion);
            const axY = new THREE.Vector3(0, 1, 0).applyQuaternion(b.quaternion);
            const axZ = new THREE.Vector3(0, 0, 1).applyQuaternion(b.quaternion);
            bottomOffset =
              b.halfExtents.x * Math.abs(axX.y) +
              b.halfExtents.y * Math.abs(axY.y) +
              b.halfExtents.z * Math.abs(axZ.y);
          }
          const pen = floorY - (b.position.y - bottomOffset);
          if (pen > 0) {
            tmpNormal.set(0, 1, 0);
            resolveContact(b, null, tmpNormal, pen);
          }
        }
      }

      // 3. Pairwise body contacts
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          collidePair(bodies[i], bodies[j]);
        }
      }
    }

    // 4. Sync world transforms back to Three.js meshes (parent-safe & base-anchored)
    for (const b of bodies) {
      if (b.isStatic) continue;
      const angSpeed = b.angularVelocity.length();
      if (angSpeed > 1e-4) {
        tmpAxis.copy(b.angularVelocity).divideScalar(angSpeed);
        tmpQuat.setFromAxisAngle(tmpAxis, angSpeed * dt);
        b.quaternion.premultiply(tmpQuat).normalize();
      }
      syncBodyToMesh(b);
    }
  };

  const addBody = (mesh: THREE.Object3D | null, bOpts?: PhysicsBodyOptions): PhysicsBodyHandle => {
    const id = bOpts?.id ?? (mesh?.name ? `${mesh.name}_${nextId++}` : `body_${nextId++}`);
    const shape: PhysicsShapeKind = bOpts?.shape ?? 'box';
    const mass = Math.max(0, bOpts?.mass ?? 1.0);
    const isStatic = mass <= 0;

    let radius = bOpts?.radius ?? 0.5;
    const halfExtents = bOpts?.halfExtents
      ? new THREE.Vector3(...bOpts.halfExtents)
      : new THREE.Vector3(0.5, 0.5, 0.5);
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const localCenterOffset = new THREE.Vector3();

    if (mesh) {
      mesh.updateMatrixWorld(true);
      mesh.getWorldPosition(position);
      mesh.getWorldQuaternion(quaternion);
      const { box: localBox } = computeLocalBoundsWithWorldScale(mesh);
      if (!localBox.isEmpty()) {
        const size = localBox.getSize(new THREE.Vector3());
        localBox.getCenter(localCenterOffset);
        const worldOffset = localCenterOffset.clone().applyQuaternion(quaternion);
        position.add(worldOffset);

        if (bOpts?.halfExtents === undefined) {
          halfExtents.set(
            Math.max(0.02, size.x * 0.5),
            Math.max(0.02, size.y * 0.5),
            Math.max(0.02, size.z * 0.5),
          );
        }
        if (bOpts?.radius === undefined) {
          radius = Math.max(0.02, Math.max(size.x, size.y, size.z) * 0.5);
        }
      }
    }

    const velocity = bOpts?.velocity ? new THREE.Vector3(...bOpts.velocity) : new THREE.Vector3();
    const angularVelocity = new THREE.Vector3();

    const body: InternalBody = {
      id,
      mesh,
      shape,
      radius,
      halfExtents,
      mass,
      invMass: isStatic ? 0 : 1 / mass,
      isStatic,
      position,
      quaternion,
      velocity,
      angularVelocity,
      localCenterOffset,
      restitution: THREE.MathUtils.clamp(bOpts?.restitution ?? 0.35, 0, 1),
      friction: THREE.MathUtils.clamp(bOpts?.friction ?? 0.55, 0, 1),
      linearDamping: Math.max(0, bOpts?.linearDamping ?? 0.08),
      angularDamping: Math.max(0, bOpts?.angularDamping ?? 0.15),
      onCollide: bOpts?.onCollide,
      applyImpulse(imp) {
        if (body.isStatic) return;
        const v = toVec3(imp);
        body.velocity.addScaledVector(v, body.invMass);
      },
      setVelocity(v) {
        if (body.isStatic) return;
        body.velocity.copy(toVec3(v));
      },
      setPosition(p) {
        body.position.copy(toVec3(p));
        syncBodyToMesh(body);
      },
    };

    bodies.push(body);
    return body;
  };

  return {
    addBody,
    addStaticBox(minRaw, maxRaw, id) {
      const mn = toVec3(minRaw);
      const mx = toVec3(maxRaw);
      const center = mn.clone().add(mx).multiplyScalar(0.5);
      const half = mx.clone().sub(mn).multiplyScalar(0.5);
      const body = addBody(null, {
        id,
        shape: 'box',
        mass: 0,
        halfExtents: [Math.max(0.01, Math.abs(half.x)), Math.max(0.01, Math.abs(half.y)), Math.max(0.01, Math.abs(half.z))],
      });
      body.setPosition(center);
      return body;
    },
    removeBody(bodyOrId) {
      const idx =
        typeof bodyOrId === 'string'
          ? bodies.findIndex((b) => b.id === bodyOrId)
          : bodies.findIndex((b) => b === bodyOrId || b.id === bodyOrId.id);
      if (idx === -1) return false;
      bodies.splice(idx, 1);
      return true;
    },
    applyExplosion(originRaw, radius, strength) {
      const origin = toVec3(originRaw);
      const r = Math.max(0.1, radius);
      let affected = 0;
      for (const b of bodies) {
        if (b.isStatic) continue;
        const delta = b.position.clone().sub(origin);
        const dist = delta.length();
        if (dist >= r) continue;
        const dir = dist > 1e-4 ? delta.divideScalar(dist) : new THREE.Vector3(0, 1, 0);
        const falloff = 1 - dist / r;
        b.applyImpulse(dir.multiplyScalar(strength * falloff));
        affected++;
      }
      return affected;
    },
    raycastImpulse(originRaw, directionRaw, force, maxDistance = 100) {
      const origin = toVec3(originRaw);
      const dir = toVec3(directionRaw);
      const len = dir.length();
      if (len < 1e-6) return null;
      dir.divideScalar(len);

      let closestBody: InternalBody | null = null;
      let closestDist = maxDistance;
      const worldRay = new THREE.Ray(origin, dir);
      const localRay = new THREE.Ray();
      const hitPt = new THREE.Vector3();
      const sphere = new THREE.Sphere();
      const localBox = new THREE.Box3();
      const bestPoint = new THREE.Vector3();
      const invQ = new THREE.Quaternion();

      // Test ALL bodies including static walls so rays cannot blast dynamic objects through solid occluders
      for (const b of bodies) {
        let hit: THREE.Vector3 | null = null;
        if (b.shape === 'sphere') {
          sphere.set(b.position, b.radius);
          hit = worldRay.intersectSphere(sphere, hitPt);
        } else {
          invQ.copy(b.quaternion).invert();
          localRay.origin.copy(origin).sub(b.position).applyQuaternion(invQ);
          localRay.direction.copy(dir).applyQuaternion(invQ).normalize();
          localBox.min.copy(b.halfExtents).negate();
          localBox.max.copy(b.halfExtents);
          hit = localRay.intersectBox(localBox, hitPt);
          if (hit) {
            hit.applyQuaternion(b.quaternion).add(b.position);
          }
        }
        if (!hit) continue;
        const d = origin.distanceTo(hit);
        if (d < closestDist) {
          closestDist = d;
          closestBody = b;
          bestPoint.copy(hit);
        }
      }

      // Blocked by static wall/floor or missed all bodies
      if (!closestBody || closestBody.isStatic) return null;
      closestBody.applyImpulse(dir.clone().multiplyScalar(force));
      return { body: closestBody, distance: closestDist, point: bestPoint };
    },
    step(rawDt) {
      const dt = THREE.MathUtils.clamp(Number.isFinite(rawDt) ? rawDt : fixedDt, 0, 0.15);
      accumulator += dt;
      let guard = 0;
      while (accumulator >= fixedDt && guard < 6) {
        stepFixed(fixedDt);
        accumulator -= fixedDt;
        guard++;
      }
      // Drop excess backlog if substep guard hit so slow frames never accumulate unbounded debt
      if (guard >= 6 && accumulator > fixedDt) {
        accumulator = 0;
      }
    },
    getBodies: () => [...bodies],
    dispose() {
      bodies.length = 0;
    },
  };
}
