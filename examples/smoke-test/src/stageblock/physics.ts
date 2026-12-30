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
  /** Local-space vector from mesh.position pivot to collider center (handles base-anchored GLBs & beveled boxes). */
  localCenterOffset: THREE.Vector3;
  onCollide?: (other: PhysicsBodyHandle | null, impactSpeed: number) => void;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

/**
 * Zero-WASM deterministic rigid-body impulse physics world supporting dynamic spheres & boxes,
 * static AABB/plane colliders, gravity, stacking, restitution bounce, Coulomb friction,
 * rolling angular velocity, explosions, and automatic `THREE.Object3D` transform sync.
 */
export function createPhysicsWorld(opts?: PhysicsWorldOptions): PhysicsWorldHandle {
  const gravity = opts?.gravity ? new THREE.Vector3(...opts.gravity) : new THREE.Vector3(0, -9.81, 0);
  const floorY = opts?.floorY === undefined ? 0 : opts.floorY;
  const fixedDt = Math.max(1 / 240, opts?.fixedTimeStep ?? 1 / 60);
  const substeps = THREE.MathUtils.clamp(Math.round(opts?.substeps ?? 2), 1, 8);

  const bodies: InternalBody[] = [];
  const byId = new Map<string, InternalBody>();
  let nextId = 1;
  let accumulator = 0;

  const tmpNormal = new THREE.Vector3();
  const tmpRelVel = new THREE.Vector3();
  const tmpTangent = new THREE.Vector3();
  const tmpAxis = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();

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
      const cx = THREE.MathUtils.clamp(a.position.x, b.position.x - b.halfExtents.x, b.position.x + b.halfExtents.x);
      const cy = THREE.MathUtils.clamp(a.position.y, b.position.y - b.halfExtents.y, b.position.y + b.halfExtents.y);
      const cz = THREE.MathUtils.clamp(a.position.z, b.position.z - b.halfExtents.z, b.position.z + b.halfExtents.z);
      tmpNormal.set(a.position.x - cx, a.position.y - cy, a.position.z - cz);
      const distSq = tmpNormal.lengthSq();
      if (distSq >= a.radius * a.radius) return;
      const dist = Math.sqrt(distSq);
      if (dist > 1e-6) {
        tmpNormal.divideScalar(dist);
        resolveContact(a, b, tmpNormal, a.radius - dist);
      } else {
        tmpNormal.set(0, 1, 0);
        resolveContact(a, b, tmpNormal, a.radius);
      }
      return;
    }

    if (a.shape === 'box' && b.shape === 'sphere') {
      collidePair(b, a);
      return;
    }

    // Box vs Box (AABB minimum translation vector)
    const dx = a.position.x - b.position.x;
    const dy = a.position.y - b.position.y;
    const dz = a.position.z - b.position.z;
    const ox = a.halfExtents.x + b.halfExtents.x - Math.abs(dx);
    if (ox <= 0) return;
    const oy = a.halfExtents.y + b.halfExtents.y - Math.abs(dy);
    if (oy <= 0) return;
    const oz = a.halfExtents.z + b.halfExtents.z - Math.abs(dz);
    if (oz <= 0) return;

    if (oy <= ox && oy <= oz) {
      tmpNormal.set(0, dy >= 0 ? 1 : -1, 0);
      resolveContact(a, b, tmpNormal, oy);
    } else if (ox <= oz) {
      tmpNormal.set(dx >= 0 ? 1 : -1, 0, 0);
      resolveContact(a, b, tmpNormal, ox);
    } else {
      tmpNormal.set(0, 0, dz >= 0 ? 1 : -1);
      resolveContact(a, b, tmpNormal, oz);
    }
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

      // 2. Floor plane contacts
      if (floorY !== null) {
        for (const b of bodies) {
          if (b.isStatic) continue;
          const bottomOffset = b.shape === 'sphere' ? b.radius : b.halfExtents.y;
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

    // 4. Sync transforms to Three.js meshes (respecting base-anchored localCenterOffset)
    const rotatedOffset = new THREE.Vector3();
    for (const b of bodies) {
      if (!b.mesh || b.isStatic) continue;
      const angSpeed = b.angularVelocity.length();
      if (angSpeed > 1e-4) {
        tmpAxis.copy(b.angularVelocity).divideScalar(angSpeed);
        tmpQuat.setFromAxisAngle(tmpAxis, angSpeed * dt);
        b.mesh.quaternion.premultiply(tmpQuat).normalize();
      }
      rotatedOffset.copy(b.localCenterOffset).applyQuaternion(b.mesh.quaternion);
      b.mesh.position.copy(b.position).sub(rotatedOffset);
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
    const position = mesh ? mesh.position.clone() : new THREE.Vector3();
    const localCenterOffset = new THREE.Vector3();

    if (mesh) {
      mesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(mesh);
      if (!box.isEmpty()) {
        const size = box.getSize(new THREE.Vector3());
        const worldCenter = box.getCenter(new THREE.Vector3());
        const worldPos = mesh.getWorldPosition(new THREE.Vector3());
        const worldOffset = worldCenter.sub(worldPos);
        const invQuat = mesh.quaternion.clone().invert();
        localCenterOffset.copy(worldOffset).applyQuaternion(invQuat);
        position.copy(mesh.position).add(worldOffset);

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
        if (body.mesh) {
          const rotOff = body.localCenterOffset.clone().applyQuaternion(body.mesh.quaternion);
          body.mesh.position.copy(body.position).sub(rotOff);
        }
      },
    };

    bodies.push(body);
    byId.set(id, body);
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
      const id = typeof bodyOrId === 'string' ? bodyOrId : bodyOrId.id;
      const idx = bodies.findIndex((b) => b.id === id);
      if (idx === -1) return false;
      bodies.splice(idx, 1);
      byId.delete(id);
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
      const ray = new THREE.Ray(origin, dir);
      const hitPt = new THREE.Vector3();
      const sphere = new THREE.Sphere();
      const box = new THREE.Box3();
      const bestPoint = new THREE.Vector3();

      for (const b of bodies) {
        if (b.isStatic) continue;
        let hit: THREE.Vector3 | null = null;
        if (b.shape === 'sphere') {
          sphere.set(b.position, b.radius);
          hit = ray.intersectSphere(sphere, hitPt);
        } else {
          box.setFromCenterAndSize(b.position, b.halfExtents.clone().multiplyScalar(2));
          hit = ray.intersectBox(box, hitPt);
        }
        if (!hit) continue;
        const d = origin.distanceTo(hit);
        if (d < closestDist) {
          closestDist = d;
          closestBody = b;
          bestPoint.copy(hit);
        }
      }

      if (!closestBody) return null;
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
    },
    getBodies: () => [...bodies],
    dispose() {
      bodies.length = 0;
      byId.clear();
    },
  };
}
