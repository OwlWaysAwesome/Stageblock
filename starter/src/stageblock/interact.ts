import * as THREE from 'three';

export type InteractionTriggerKind = 'click' | 'hover' | 'proximity' | 'key';

export type InteractionActionSpec =
  | {
      type: 'toggleTransform';
      targetName?: string;
      positionDelta?: [number, number, number];
      rotationDelta?: [number, number, number];
      scaleTo?: [number, number, number];
      /** Easing animation duration in seconds (default `0.45`). */
      duration?: number;
    }
  | {
      type: 'toggleVisibility';
      targetName?: string;
    }
  | {
      type: 'toggleEmissive';
      targetName?: string;
      onColor?: THREE.ColorRepresentation;
      onIntensity?: number;
      offIntensity?: number;
    }
  | {
      type: 'teleportCamera';
      position: [number, number, number];
      target?: [number, number, number];
      duration?: number;
    }
  | {
      type: 'custom';
      eventName: string;
      payload?: Record<string, unknown>;
    };

export interface InteractionTriggerSpec {
  id: string;
  /** Scene entity name that owns or receives this interaction. */
  targetName: string;
  trigger: InteractionTriggerKind;
  /** Activation radius in meters for `'proximity'` triggers (default `3.0`). */
  radius?: number;
  /** KeyboardEvent.code (e.g. `'KeyE'`) for `'key'` triggers (optional `radius` also constrains activation distance). */
  key?: string;
  /** Human-readable tooltip/prompt label (e.g. `"Open Door [E]"`). */
  label?: string;
  /** Hover highlight emissive tint (default `'#386898'`). */
  highlightColor?: THREE.ColorRepresentation;
  /** Fire only once if true (default `false`). */
  once?: boolean;
  actions: InteractionActionSpec[];
}

export interface InteractionEvent {
  id: string;
  trigger: InteractionTriggerKind;
  targetName: string;
  active: boolean;
  eventName?: string;
  payload?: Record<string, unknown>;
}

export interface InteractionSystemOptions {
  scene: THREE.Scene;
  camera: THREE.Camera;
  domElement?: HTMLElement;
  /** Optional custom orbit/lookAt target vector to update when `teleportCamera` fires. */
  cameraTarget?: THREE.Vector3;
  triggers?: InteractionTriggerSpec[];
  /** Optional callback invoked when hovered/nearby prompt label changes (for UI HUDs). */
  onPromptChange?: (prompt: { id: string; label: string } | null) => void;
}

export interface InteractionSystemHandle {
  addTrigger(spec: InteractionTriggerSpec): void;
  removeTrigger(id: string): void;
  /** Programmatically fire a trigger by ID (great for scripted sequences and automated tests). */
  fire(id: string): boolean;
  getTriggerState(id: string): { active: boolean; fireCount: number } | null;
  on(eventName: string, listener: (event: InteractionEvent) => void): () => void;
  update(dt: number, actorPosition?: THREE.Vector3): void;
  dispose(): void;
}

interface ActiveTransformAnim {
  object: THREE.Object3D;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromRot: THREE.Euler;
  toRot: THREE.Euler;
  fromScale: THREE.Vector3;
  toScale: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface ActiveCameraAnim {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3 | null;
  toTarget: THREE.Vector3 | null;
  elapsed: number;
  duration: number;
}

interface SavedTransform {
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: THREE.Vector3;
}

function easeInOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/**
 * Declarative interaction and trigger graph for turning static Stageblock scenes into
 * playable, interactive worlds (click, hover highlight, proximity sensors, key prompts,
 * animated hinged/sliding doors, light switches, camera teleports, and custom events).
 */
export function createInteractionSystem(opts: InteractionSystemOptions): InteractionSystemHandle {
  const { scene, camera, domElement } = opts;
  const specs = new Map<string, InteractionTriggerSpec>();
  const states = new Map<string, { active: boolean; fireCount: number; insideProximity: boolean }>();
  const baseTransforms = new WeakMap<THREE.Object3D, SavedTransform>();
  const hoverSavedEmissive = new WeakMap<THREE.MeshStandardMaterial, { color: THREE.Color; intensity: number }>();
  const toggleSavedEmissive = new WeakMap<THREE.MeshStandardMaterial, THREE.Color>();
  const clonedMaterials = new Set<THREE.Material>();
  const activeAnims = new Map<THREE.Object3D, ActiveTransformAnim>();
  let activeCamAnim: ActiveCameraAnim | null = null;

  const listeners = new Map<string, Set<(e: InteractionEvent) => void>>();
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tmpWorldPos = new THREE.Vector3();
  const tmpLookDir = new THREE.Vector3();
  let lastActorPosition: THREE.Vector3 | null = null;

  let hoveredId: string | null = null;
  let hoveredObj: THREE.Object3D | null = null;
  let lastPromptKey = '';
  let pointerDownX = 0;
  let pointerDownY = 0;
  let hasPointerDown = false;

  const isWorldVisible = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  };

  const isIgnoredOccluder = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible || cur.userData?.__stageblockHelper) return true;
      const meta = cur.userData?.stageblock as { role?: string } | undefined;
      if (meta?.role === 'atmosphere') return true;
      cur = cur.parent;
    }
    return false;
  };

  const isMaterialSharedOutsideSubtree = (
    mat: THREE.Material,
    subtreeRoot: THREE.Object3D,
  ): boolean => {
    let shared = false;
    scene.traverse((node) => {
      if (shared) return;
      const m = node as THREE.Mesh;
      if (!m.isMesh) return;
      let cur: THREE.Object3D | null = m;
      while (cur) {
        if (cur === subtreeRoot) return;
        cur = cur.parent;
      }
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.includes(mat)) {
        shared = true;
      }
    });
    return shared;
  };

  const ensureIsolatedMeshMaterials = (
    mesh: THREE.Mesh,
    subtreeRoot: THREE.Object3D,
  ): THREE.Material[] => {
    if (Array.isArray(mesh.material)) {
      let changed = false;
      const next = mesh.material.map((m) => {
        if (m && !clonedMaterials.has(m) && isMaterialSharedOutsideSubtree(m, subtreeRoot)) {
          const clone = m.clone();
          clonedMaterials.add(clone);
          changed = true;
          return clone;
        }
        return m;
      });
      if (changed) mesh.material = next;
      return next;
    }
    const m = mesh.material;
    if (m && !clonedMaterials.has(m) && isMaterialSharedOutsideSubtree(m, subtreeRoot)) {
      const clone = m.clone();
      clonedMaterials.add(clone);
      mesh.material = clone;
      return [clone];
    }
    return m ? [m] : [];
  };

  const emit = (name: string, event: InteractionEvent) => {
    const set = listeners.get(name);
    if (set) {
      for (const cb of set) cb(event);
    }
    const wildcard = listeners.get('*');
    if (wildcard) {
      for (const cb of wildcard) cb(event);
    }
  };

  const resolveObject = (name: string): THREE.Object3D | null => {
    return scene.getObjectByName(name) ?? null;
  };

  const applyHoverHighlight = (obj: THREE.Object3D | null, color?: THREE.ColorRepresentation) => {
    if (hoveredObj && hoveredObj !== obj) {
      hoveredObj.traverse((node) => {
        const m = node as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        if (!m.isMesh) return;
        for (const rawMat of mats) {
          const mat = rawMat as THREE.MeshStandardMaterial | undefined;
          if (mat && hoverSavedEmissive.has(mat)) {
            const saved = hoverSavedEmissive.get(mat)!;
            mat.emissive.copy(saved.color);
            mat.emissiveIntensity = saved.intensity;
            hoverSavedEmissive.delete(mat);
          }
        }
      });
    }
    hoveredObj = obj;
    if (obj) {
      const tint = new THREE.Color(color ?? '#386898');
      obj.traverse((node) => {
        const m = node as THREE.Mesh;
        if (!m.isMesh) return;
        const mats = ensureIsolatedMeshMaterials(m, obj);
        for (const rawMat of mats) {
          const mat = rawMat as THREE.MeshStandardMaterial | undefined;
          if (mat && mat.emissive && !hoverSavedEmissive.has(mat)) {
            hoverSavedEmissive.set(mat, { color: mat.emissive.clone(), intensity: mat.emissiveIntensity });
            mat.emissive.copy(tint);
            mat.emissiveIntensity = Math.max(mat.emissiveIntensity, 0.35);
          }
        }
      });
    }
  };

  const executeActions = (spec: InteractionTriggerSpec, nextActive: boolean) => {
    for (const action of spec.actions) {
      switch (action.type) {
        case 'toggleTransform': {
          const target = resolveObject(action.targetName ?? spec.targetName);
          if (!target) break;
          if (!baseTransforms.has(target)) {
            baseTransforms.set(target, {
              pos: target.position.clone(),
              rot: target.rotation.clone(),
              scale: target.scale.clone(),
            });
          }
          const base = baseTransforms.get(target)!;
          const toPos = base.pos.clone();
          const toRot = base.rot.clone();
          const toScale = base.scale.clone();
          if (nextActive) {
            if (action.positionDelta) {
              toPos.x += action.positionDelta[0];
              toPos.y += action.positionDelta[1];
              toPos.z += action.positionDelta[2];
            }
            if (action.rotationDelta) {
              toRot.x += action.rotationDelta[0];
              toRot.y += action.rotationDelta[1];
              toRot.z += action.rotationDelta[2];
            }
            if (action.scaleTo) {
              toScale.set(action.scaleTo[0], action.scaleTo[1], action.scaleTo[2]);
            }
          }
          const dur = Math.max(0, action.duration ?? 0.45);
          if (dur <= 0.001) {
            target.position.copy(toPos);
            target.rotation.copy(toRot);
            target.scale.copy(toScale);
            activeAnims.delete(target);
          } else {
            activeAnims.set(target, {
              object: target,
              fromPos: target.position.clone(),
              toPos,
              fromRot: target.rotation.clone(),
              toRot,
              fromScale: target.scale.clone(),
              toScale,
              elapsed: 0,
              duration: dur,
            });
          }
          break;
        }
        case 'toggleVisibility': {
          const target = resolveObject(action.targetName ?? spec.targetName);
          if (target) target.visible = !target.visible;
          break;
        }
        case 'toggleEmissive': {
          const target = resolveObject(action.targetName ?? spec.targetName);
          if (!target) break;
          const onCol = action.onColor !== undefined ? new THREE.Color(action.onColor) : null;
          const onInt = action.onIntensity ?? 2.2;
          const offInt = action.offIntensity ?? 0.0;
          target.traverse((node) => {
            const m = node as THREE.Mesh;
            if (!m.isMesh) return;
            const mats = ensureIsolatedMeshMaterials(m, target);
            for (const rawMat of mats) {
              const mat = rawMat as THREE.MeshStandardMaterial | undefined;
              if (!mat || !mat.emissive) continue;
              // Snapshot pre-hover baseline so clicking while hovered never saves the blue hover tint
              if (!toggleSavedEmissive.has(mat)) {
                const preHover = hoverSavedEmissive.get(mat);
                toggleSavedEmissive.set(mat, (preHover ? preHover.color : mat.emissive).clone());
              }
              const nextColor = nextActive
                ? (onCol ?? toggleSavedEmissive.get(mat) ?? mat.emissive).clone()
                : (toggleSavedEmissive.get(mat) ?? mat.emissive).clone();
              const nextIntensity = nextActive ? onInt : offInt;

              mat.emissive.copy(nextColor);
              mat.emissiveIntensity = nextIntensity;

              // If currently hovered, update saved hover baseline so mouseout preserves the toggled state
              if (hoverSavedEmissive.has(mat)) {
                hoverSavedEmissive.set(mat, { color: nextColor.clone(), intensity: nextIntensity });
              }
            }
          });
          break;
        }
        case 'teleportCamera': {
          const toPos = new THREE.Vector3(...action.position);
          const toTarget = action.target ? new THREE.Vector3(...action.target) : null;
          const dur = Math.max(0, action.duration ?? 0.6);
          if (dur <= 0.001) {
            camera.position.copy(toPos);
            if (toTarget) {
              if (opts.cameraTarget) opts.cameraTarget.copy(toTarget);
              camera.lookAt(toTarget);
            }
            activeCamAnim = null;
          } else {
            let fromTarget: THREE.Vector3 | null = null;
            if (toTarget) {
              if (opts.cameraTarget) {
                fromTarget = opts.cameraTarget.clone();
              } else {
                camera.updateMatrixWorld();
                camera.getWorldDirection(tmpLookDir);
                const dist = Math.max(1, camera.position.distanceTo(toTarget));
                fromTarget = camera.position.clone().addScaledVector(tmpLookDir, dist);
              }
            }
            activeCamAnim = {
              fromPos: camera.position.clone(),
              toPos,
              fromTarget,
              toTarget,
              elapsed: 0,
              duration: dur,
            };
          }
          break;
        }
        case 'custom': {
          emit(action.eventName, {
            id: spec.id,
            trigger: spec.trigger,
            targetName: spec.targetName,
            active: nextActive,
            eventName: action.eventName,
            payload: action.payload,
          });
          break;
        }
      }
    }
  };

  const fire = (id: string): boolean => {
    const spec = specs.get(id);
    const st = states.get(id);
    if (!spec || !st) return false;
    if (spec.once && st.fireCount > 0) return false;
    st.active = !st.active;
    st.fireCount += 1;
    executeActions(spec, st.active);
    emit(spec.id, {
      id: spec.id,
      trigger: spec.trigger,
      targetName: spec.targetName,
      active: st.active,
    });
    return true;
  };

  const findHitTrigger = (
    clientX: number,
    clientY: number,
    allowedKinds: InteractionTriggerKind[],
  ): { spec: InteractionTriggerSpec; obj: THREE.Object3D } | null => {
    if (!domElement) return null;
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    const candidates: Array<{ spec: InteractionTriggerSpec; obj: THREE.Object3D }> = [];
    for (const spec of specs.values()) {
      if (!allowedKinds.includes(spec.trigger)) continue;
      const obj = resolveObject(spec.targetName);
      if (obj && isWorldVisible(obj)) candidates.push({ spec, obj });
    }
    if (candidates.length === 0) return null;

    // Raycast against full scene so solid walls occlude interactive objects behind them
    const hits = raycaster.intersectObjects(scene.children, true);
    let firstValidHit: THREE.Intersection | null = null;
    for (const h of hits) {
      const m = h.object as THREE.Mesh;
      if (!m.isMesh) continue;
      if (isIgnoredOccluder(m)) continue;
      firstValidHit = h;
      break;
    }
    if (!firstValidHit) return null;

    let hitNode: THREE.Object3D | null = firstValidHit.object;
    while (hitNode) {
      // Respect allowedKinds priority order (e.g. ['hover', 'click'] picks hover first on pointermove)
      for (const kind of allowedKinds) {
        const found = candidates.find((c) => c.obj === hitNode && c.spec.trigger === kind);
        if (found) return found;
      }
      hitNode = hitNode.parent;
    }
    return null;
  };

  const clearHover = () => {
    const prevId = hoveredId;
    hoveredId = null;
    applyHoverHighlight(null);
    if (domElement) domElement.style.cursor = '';
    if (prevId) {
      const prevSpec = specs.get(prevId);
      const prevSt = states.get(prevId);
      if (prevSpec?.trigger === 'hover' && prevSt?.active && !prevSpec.once) {
        fire(prevId);
      }
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    hasPointerDown = true;
  };

  const onPointerMove = (e: PointerEvent) => {
    const found = findHitTrigger(e.clientX, e.clientY, ['hover', 'click']);
    if (found) {
      if (hoveredId !== found.spec.id) {
        if (hoveredId !== null) {
          clearHover();
        }
        hoveredId = found.spec.id;
        applyHoverHighlight(found.obj, found.spec.highlightColor);
        if (found.spec.trigger === 'hover') {
          const st = states.get(found.spec.id);
          if (st && !st.active) {
            fire(found.spec.id);
          }
        }
      }
      if (domElement) domElement.style.cursor = 'pointer';
    } else if (hoveredId !== null) {
      clearHover();
    }
  };

  const onClick = (e: MouseEvent) => {
    // Ignore OrbitControls camera drags (> 5px movement between pointerdown and click)
    if (hasPointerDown && Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 5) {
      hasPointerDown = false;
      return;
    }
    hasPointerDown = false;
    const found = findHitTrigger(e.clientX, e.clientY, ['click']);
    if (found) {
      fire(found.spec.id);
    }
  };

  const isEditableTarget = (target: EventTarget | null): boolean => {
    if (!target || typeof target !== 'object') return false;
    const el = target as { tagName?: string; isContentEditable?: boolean };
    const tag = (el.tagName ?? '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat || isEditableTarget(e.target)) return;
    const refPos = lastActorPosition ?? camera.position;
    for (const spec of specs.values()) {
      if (spec.trigger !== 'key' || !spec.key || spec.key !== e.code) continue;
      if (spec.radius !== undefined) {
        const obj = resolveObject(spec.targetName);
        if (!obj) continue;
        obj.getWorldPosition(tmpWorldPos);
        if (tmpWorldPos.distanceTo(refPos) > spec.radius) continue;
      }
      fire(spec.id);
    }
  };

  if (domElement && typeof window !== 'undefined') {
    domElement.addEventListener('pointerdown', onPointerDown);
    domElement.addEventListener('pointermove', onPointerMove);
    domElement.addEventListener('click', onClick);
    window.addEventListener('keydown', onKeyDown);
  }

  const addTrigger = (spec: InteractionTriggerSpec) => {
    specs.set(spec.id, spec);
    if (!states.has(spec.id)) {
      states.set(spec.id, { active: false, fireCount: 0, insideProximity: false });
    }
  };

  for (const t of opts.triggers ?? []) {
    addTrigger(t);
  }

  return {
    addTrigger,
    removeTrigger(id) {
      if (hoveredId === id) {
        clearHover();
      }
      specs.delete(id);
      states.delete(id);
    },
    fire,
    getTriggerState(id) {
      const st = states.get(id);
      return st ? { active: st.active, fireCount: st.fireCount } : null;
    },
    on(eventName, listener) {
      let set = listeners.get(eventName);
      if (!set) {
        set = new Set();
        listeners.set(eventName, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
      };
    },
    update(rawDt, actorPosition) {
      const dt = THREE.MathUtils.clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0, 0.1);
      if (actorPosition) {
        lastActorPosition = lastActorPosition ? lastActorPosition.copy(actorPosition) : actorPosition.clone();
      }
      const refPos = actorPosition ?? lastActorPosition ?? camera.position;

      // Advance object transform animations
      for (const [obj, anim] of activeAnims) {
        anim.elapsed += dt;
        const k = easeInOutCubic(anim.elapsed / Math.max(anim.duration, 1e-4));
        obj.position.lerpVectors(anim.fromPos, anim.toPos, k);
        obj.rotation.set(
          THREE.MathUtils.lerp(anim.fromRot.x, anim.toRot.x, k),
          THREE.MathUtils.lerp(anim.fromRot.y, anim.toRot.y, k),
          THREE.MathUtils.lerp(anim.fromRot.z, anim.toRot.z, k),
        );
        obj.scale.lerpVectors(anim.fromScale, anim.toScale, k);
        if (anim.elapsed >= anim.duration) {
          obj.position.copy(anim.toPos);
          obj.rotation.copy(anim.toRot);
          obj.scale.copy(anim.toScale);
          activeAnims.delete(obj);
        }
      }

      // Advance camera teleport animation
      if (activeCamAnim) {
        activeCamAnim.elapsed += dt;
        const k = easeInOutCubic(activeCamAnim.elapsed / Math.max(activeCamAnim.duration, 1e-4));
        camera.position.lerpVectors(activeCamAnim.fromPos, activeCamAnim.toPos, k);
        if (activeCamAnim.toTarget) {
          const look = activeCamAnim.fromTarget
            ? activeCamAnim.fromTarget.clone().lerp(activeCamAnim.toTarget, k)
            : activeCamAnim.toTarget;
          if (opts.cameraTarget) opts.cameraTarget.copy(look);
          camera.lookAt(look);
        }
        if (activeCamAnim.elapsed >= activeCamAnim.duration) {
          activeCamAnim = null;
        }
      }

      // Evaluate proximity triggers & active HUD prompt
      let bestPrompt: { id: string; label: string } | null = null;
      if (hoveredId) {
        const hs = specs.get(hoveredId);
        if (hs?.label) bestPrompt = { id: hs.id, label: hs.label };
      }

      for (const spec of specs.values()) {
        const st = states.get(spec.id);
        if (!st) continue;
        const obj = resolveObject(spec.targetName);
        if (!obj) continue;

        if (spec.trigger === 'proximity' || (spec.trigger === 'key' && spec.radius !== undefined)) {
          obj.getWorldPosition(tmpWorldPos);
          const dist = tmpWorldPos.distanceTo(refPos);
          const r = spec.radius ?? 3.0;
          const inside = dist <= r;
          if (spec.trigger === 'proximity' && inside !== st.insideProximity) {
            st.insideProximity = inside;
            if (inside || !spec.once) {
              fire(spec.id);
            }
          }
          if (inside && !bestPrompt && spec.label) {
            bestPrompt = { id: spec.id, label: spec.label };
          }
        }
      }

      const nextPromptKey = bestPrompt ? `${bestPrompt.id}:${bestPrompt.label}` : '';
      if (nextPromptKey !== lastPromptKey) {
        lastPromptKey = nextPromptKey;
        opts.onPromptChange?.(bestPrompt);
      }
    },
    dispose() {
      applyHoverHighlight(null);
      hoveredId = null;
      if (lastPromptKey !== '') {
        lastPromptKey = '';
        opts.onPromptChange?.(null);
      }
      if (domElement && typeof window !== 'undefined') {
        domElement.removeEventListener('pointerdown', onPointerDown);
        domElement.removeEventListener('pointermove', onPointerMove);
        domElement.removeEventListener('click', onClick);
        window.removeEventListener('keydown', onKeyDown);
        domElement.style.cursor = '';
      }
      for (const mat of clonedMaterials) {
        mat.dispose();
      }
      clonedMaterials.clear();
      activeAnims.clear();
      activeCamAnim = null;
      specs.clear();
      states.clear();
      listeners.clear();
    },
  };
}
