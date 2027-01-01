import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { StageHandle } from './stage';

export type StudioGizmoMode = 'translate' | 'rotate' | 'scale';

export interface StudioEntityDelta {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  visible?: boolean;
}

export interface StudioCameraBookmark {
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface StudioPatchSnapshot {
  stage?: {
    exposure?: number;
    bloomStrength?: number;
    volumetricFog?: { enabled?: boolean; density?: number; heightFalloff?: number; scatterStrength?: number };
    motionBlur?: { enabled?: boolean; strength?: number };
    optical?: { sharpen?: number; anamorphic?: number };
  };
  entities?: Record<string, StudioEntityDelta>;
  cameras?: Record<string, StudioCameraBookmark>;
}

export interface DirectorStudioOptions {
  /** Start with the studio overlay open immediately (default: auto-opens if `?studio=1` is in URL). */
  open?: boolean;
  /** Optional OrbitControls-compatible handle whose `enabled` flag is paused while dragging the 3D gizmo. */
  orbitControls?: { enabled: boolean; target?: THREE.Vector3 };
  /** Optional dev-server endpoint for one-click patch persistence (default `'/__stageblock/patch'`). */
  patchEndpoint?: string;
  /** Hotkey toggle: Ctrl+Shift+S (default `true`). */
  hotkey?: boolean;
  /** Callback fired whenever the human edits an entity or stage setting. */
  onPatchChange?: (patch: StudioPatchSnapshot) => void;
}

export interface DirectorStudioHandle {
  readonly isOpen: boolean;
  readonly selected: THREE.Object3D | null;
  readonly gizmoMode: StudioGizmoMode;
  open(): void;
  close(): void;
  toggle(): void;
  select(target: THREE.Object3D | string | null): THREE.Object3D | null;
  setGizmoMode(mode: StudioGizmoMode): void;
  /** Raycasts downward from the selected object's AABB bottom and snaps it flush to supporting geometry. */
  groundSelected(sink?: number): boolean;
  /** Captures the current camera pose as a named bookmark inside the patch snapshot. */
  captureShot(name: string): StudioCameraBookmark;
  /** Returns a clean JSON-serializable delta of all edits made during this studio session. */
  getPatch(): StudioPatchSnapshot;
  resetPatch(): void;
  /** Posts the current patch JSON to `patchEndpoint` (for live Vite dev-server / agent sync). */
  syncToServer(endpoint?: string): Promise<{ ok: boolean; status: number }>;
  dispose(): void;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function isHelperObject(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.__stageblockHelper || cur.name.startsWith('__Stageblock')) return true;
    cur = cur.parent;
  }
  return false;
}

function isVisibleInHierarchy(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = (el.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

function findSelectableRoot(obj: THREE.Object3D, scene: THREE.Scene): THREE.Object3D {
  let cur: THREE.Object3D = obj;
  while (cur.parent && cur.parent !== scene) {
    if (cur.userData?.stageblock?.role) return cur;
    cur = cur.parent;
  }
  return cur;
}

/**
 * Attaches an interactive, zero-overhead-when-closed in-browser **Director Studio** overlay
 * with a 3D `TransformControls` gizmo (Translate/Rotate/Scale), 1-click surface grounding,
 * live atmosphere/optics sliders (Volumetric Fog, Motion Blur, CAS Sharpen, Anamorphic Glare),
 * camera shot bookmarking, and bi-directional `ScenePatch` JSON export/dev-server sync.
 * Toggle anytime with `Ctrl+Shift+S` or `?studio=1`.
 */
export function attachDirectorStudio(
  stage: StageHandle,
  opts?: DirectorStudioOptions,
): DirectorStudioHandle {
  const hasDom = typeof document !== 'undefined' && typeof window !== 'undefined';
  const urlOpen =
    hasDom &&
    (() => {
      try {
        const sp = new URLSearchParams(window.location.search);
        return sp.get('studio') === '1' || sp.get('studio') === 'true';
      } catch {
        return false;
      }
    })();

  let openState = Boolean(opts?.open ?? urlOpen);
  let selected: THREE.Object3D | null = null;
  let gizmoMode: StudioGizmoMode = 'translate';
  let patch: StudioPatchSnapshot = {};

  let transformControls: TransformControls | null = null;
  let gizmoHelperObj: THREE.Object3D | null = null;
  let panelEl: HTMLDivElement | null = null;
  let statusEl: HTMLDivElement | null = null;
  let selectedLabelEl: HTMLDivElement | null = null;

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const downDir = new THREE.Vector3(0, -1, 0);
  const tmpBox = new THREE.Box3();
  const tmpCenter = new THREE.Vector3();
  const tmpWorldPos = new THREE.Vector3();
  let pointerDownXY: { x: number; y: number } | null = null;

  const notifyChange = () => {
    opts?.onPatchChange?.(getPatch());
  };

  const recordEntityTransform = (obj: THREE.Object3D) => {
    const key = obj.name || obj.uuid;
    patch.entities = patch.entities ?? {};
    patch.entities[key] = {
      ...(patch.entities[key] ?? {}),
      position: [round3(obj.position.x), round3(obj.position.y), round3(obj.position.z)],
      rotation: [round3(obj.rotation.x), round3(obj.rotation.y), round3(obj.rotation.z)],
      scale: [round3(obj.scale.x), round3(obj.scale.y), round3(obj.scale.z)],
    };
    notifyChange();
  };

  const ensureGizmo = () => {
    if (!hasDom || transformControls || !stage.renderer?.domElement) return;
    try {
      const tc = new TransformControls(stage.camera, stage.renderer.domElement);
      tc.setMode(gizmoMode);
      tc.addEventListener('dragging-changed', (ev: { value: unknown }) => {
        if (opts?.orbitControls) {
          opts.orbitControls.enabled = !Boolean(ev.value);
        }
      });
      tc.addEventListener('objectChange', () => {
        if (selected) {
          recordEntityTransform(selected);
          updateSelectedLabel();
        }
      });
      // Three.js r169+ exposes getHelper(); earlier versions add TransformControls directly
      const helper =
        typeof (tc as unknown as { getHelper?: () => THREE.Object3D }).getHelper === 'function'
          ? (tc as unknown as { getHelper: () => THREE.Object3D }).getHelper()
          : (tc as unknown as THREE.Object3D);
      helper.name = '__StageblockStudioGizmo';
      helper.userData.__stageblockHelper = true;
      stage.scene.add(helper);
      transformControls = tc;
      gizmoHelperObj = helper;
    } catch {
      // Headless or non-DOM canvas fallback
    }
  };

  const detachGizmo = () => {
    if (opts?.orbitControls) {
      opts.orbitControls.enabled = true;
    }
    if (transformControls) {
      transformControls.detach();
      transformControls.dispose();
      transformControls = null;
    }
    if (gizmoHelperObj) {
      stage.scene.remove(gizmoHelperObj);
      gizmoHelperObj = null;
    }
  };

  const updateSelectedLabel = () => {
    if (!selectedLabelEl) return;
    if (!selected) {
      selectedLabelEl.textContent = 'Click any mesh in viewport to edit';
      return;
    }
    selectedLabelEl.textContent = `${selected.name || '(unnamed)'}  [${round3(selected.position.x)}, ${round3(selected.position.y)}, ${round3(selected.position.z)}]`;
  };

  const setStatus = (msg: string) => {
    if (statusEl) statusEl.textContent = msg;
  };

  const select = (target: THREE.Object3D | string | null): THREE.Object3D | null => {
    let resolved: THREE.Object3D | null = null;
    if (typeof target === 'string') {
      resolved =
        stage.scene.getObjectByName(target) ??
        stage.scene.getObjectByProperty('uuid', target) ??
        null;
    } else {
      resolved = target;
    }
    selected = resolved;
    if (openState && selected) {
      ensureGizmo();
      transformControls?.attach(selected);
    } else {
      transformControls?.detach();
    }
    updateSelectedLabel();
    return selected;
  };

  const setGizmoMode = (mode: StudioGizmoMode) => {
    gizmoMode = mode;
    transformControls?.setMode(mode);
  };

  const groundSelected = (sink = 0): boolean => {
    if (!selected) return false;
    stage.scene.updateMatrixWorld(true);
    tmpBox.setFromObject(selected);
    if (tmpBox.isEmpty()) return false;
    tmpBox.getCenter(tmpCenter);

    const supportMeshes: THREE.Object3D[] = [];
    stage.scene.traverse((node) => {
      if (node === selected || isHelperObject(node)) return;
      // Exclude descendants of selected object and invisible subtrees
      let p: THREE.Object3D | null = node;
      while (p) {
        if (p === selected || !p.visible) return;
        if (p.userData?.stageblock?.role === 'atmosphere') return;
        p = p.parent;
      }
      if ((node as THREE.Mesh).isMesh) {
        supportMeshes.push(node);
      }
    });
    if (supportMeshes.length === 0) return false;

    // Start near the bottom of the object to avoid hitting ceilings/overhangs above it,
    // falling back to a ray from above if the object is embedded below a surface.
    const bottomProbeY = tmpBox.min.y + 0.05;
    raycaster.set(new THREE.Vector3(tmpCenter.x, bottomProbeY, tmpCenter.z), downDir);
    raycaster.far = 200;
    let hits = raycaster.intersectObjects(supportMeshes, false);
    if (hits.length === 0) {
      raycaster.set(new THREE.Vector3(tmpCenter.x, tmpBox.max.y + 0.5, tmpCenter.z), downDir);
      hits = raycaster.intersectObjects(supportMeshes, false);
    }
    if (hits.length === 0) return false;

    const targetY = hits[0].point.y - sink;
    const deltaY = targetY - tmpBox.min.y;
    if (selected.parent && selected.parent !== stage.scene) {
      selected.getWorldPosition(tmpWorldPos);
      tmpWorldPos.y += deltaY;
      selected.parent.worldToLocal(tmpWorldPos);
      selected.position.copy(tmpWorldPos);
    } else {
      selected.position.y += deltaY;
    }
    selected.updateMatrixWorld(true);
    recordEntityTransform(selected);
    updateSelectedLabel();
    setStatus(`Grounded "${selected.name || 'object'}" (dY=${round3(deltaY)}m)`);
    return true;
  };

  const captureShot = (name: string): StudioCameraBookmark => {
    const targetVec = opts?.orbitControls?.target
      ? opts.orbitControls.target.clone()
      : new THREE.Vector3(0, 0, -5).applyQuaternion(stage.camera.quaternion).add(stage.camera.position);
    const bookmark: StudioCameraBookmark = {
      name,
      position: [round3(stage.camera.position.x), round3(stage.camera.position.y), round3(stage.camera.position.z)],
      target: [round3(targetVec.x), round3(targetVec.y), round3(targetVec.z)],
      fov: round3((stage.camera as THREE.PerspectiveCamera).fov ?? 45),
    };
    patch.cameras = patch.cameras ?? {};
    patch.cameras[name] = bookmark;
    notifyChange();
    setStatus(`Captured camera shot "${name}"`);
    return bookmark;
  };

  const getPatch = (): StudioPatchSnapshot => JSON.parse(JSON.stringify(patch)) as StudioPatchSnapshot;

  const resetPatch = () => {
    patch = {};
    notifyChange();
    setStatus('Patch cleared');
  };

  const syncToServer = async (endpoint?: string): Promise<{ ok: boolean; status: number }> => {
    const url = endpoint ?? opts?.patchEndpoint ?? '/__stageblock/patch';
    if (typeof fetch !== 'function') return { ok: false, status: 0 };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch, null, 2),
      });
      setStatus(res.ok ? `Synced patch to ${url}` : `Sync failed (HTTP ${res.status})`);
      return { ok: res.ok, status: res.status };
    } catch {
      setStatus(`Sync endpoint unreachable (${url})`);
      return { ok: false, status: 0 };
    }
  };

  // --- Interactive DOM Panel ---
  const buildPanel = () => {
    if (!hasDom || panelEl) return;
    const el = document.createElement('div');
    el.id = 'stageblock-director-studio';
    el.style.cssText = [
      'position:fixed',
      'top:12px',
      'right:12px',
      'width:276px',
      'max-height:calc(100vh - 24px)',
      'overflow-y:auto',
      'background:rgba(12,16,24,0.9)',
      'backdrop-filter:blur(10px)',
      'color:#e6edf7',
      'font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace',
      'border:1px solid rgba(148,163,184,0.28)',
      'border-radius:10px',
      'padding:12px',
      'z-index:99999',
      'box-shadow:0 12px 32px rgba(0,0,0,0.45)',
    ].join(';');

    const title = document.createElement('div');
    title.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-weight:700;color:#7dd3fc;';
    title.innerHTML = '<span>STAGEBLOCK STUDIO</span><span style="font-size:10px;opacity:0.7">Ctrl+Shift+S</span>';
    el.appendChild(title);

    selectedLabelEl = document.createElement('div');
    selectedLabelEl.style.cssText = 'padding:6px 8px;background:rgba(255,255,255,0.06);border-radius:6px;margin-bottom:8px;word-break:break-word;';
    el.appendChild(selectedLabelEl);
    updateSelectedLabel();

    const btnStyle = 'padding:4px 7px;background:#1e293b;color:#e2e8f0;border:1px solid rgba(148,163,184,0.3);border-radius:5px;cursor:pointer;font:inherit;';

    const gizmoRow = document.createElement('div');
    gizmoRow.style.cssText = 'display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;';
    for (const [m, label] of [
      ['translate', 'Move (W)'],
      ['rotate', 'Rotate (E)'],
      ['scale', 'Scale (R)'],
    ] as const) {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = btnStyle;
      b.onclick = () => {
        setGizmoMode(m);
        setStatus(`Gizmo: ${m}`);
      };
      gizmoRow.appendChild(b);
    }
    const groundBtn = document.createElement('button');
    groundBtn.textContent = 'Ground ↓';
    groundBtn.style.cssText = btnStyle + 'background:#0f766e;border-color:#14b8a6;';
    groundBtn.onclick = () => groundSelected(0);
    gizmoRow.appendChild(groundBtn);
    el.appendChild(gizmoRow);

    const addSlider = (label: string, min: number, max: number, step: number, initial: number, onInput: (v: number) => void) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'margin-bottom:6px;';
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:2px;font-size:11px;color:#cbd5e1;';
      const valSpan = document.createElement('span');
      valSpan.textContent = String(round3(initial));
      const labelSpan = document.createElement('span');
      labelSpan.textContent = label;
      head.appendChild(labelSpan);
      head.appendChild(valSpan);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(initial);
      input.style.cssText = 'width:100%;accent-color:#38bdf8;';
      input.oninput = () => {
        const v = Number(input.value);
        valSpan.textContent = String(round3(v));
        onInput(v);
      };
      wrap.appendChild(head);
      wrap.appendChild(input);
      el.appendChild(wrap);
    };

    addSlider('Exposure', 0.2, 2.4, 0.02, stage.renderer.toneMappingExposure ?? 1.0, (v) => {
      stage.renderer.toneMappingExposure = v;
      patch.stage = { ...(patch.stage ?? {}), exposure: round3(v) };
      notifyChange();
    });

    addSlider('Volumetric Fog', 0, 0.12, 0.002, stage.volumetricFogPass?.density ?? 0, (v) => {
      stage.setVolumetricFogEnabled?.(v > 0.0005);
      stage.setVolumetricFogOptions?.({ density: v });
      patch.stage = {
        ...(patch.stage ?? {}),
        volumetricFog: { ...(patch.stage?.volumetricFog ?? {}), enabled: v > 0.0005, density: round3(v) },
      };
      notifyChange();
    });

    addSlider('Motion Blur', 0, 1.0, 0.02, stage.motionBlurPass?.strength ?? 0, (v) => {
      stage.setMotionBlurEnabled?.(v > 0.005);
      stage.setMotionBlurOptions?.({ strength: v });
      patch.stage = {
        ...(patch.stage ?? {}),
        motionBlur: { ...(patch.stage?.motionBlur ?? {}), enabled: v > 0.005, strength: round3(v) },
      };
      notifyChange();
    });

    const initialSharpen = Number(
      (stage.gradePass?.uniforms as Record<string, { value?: number }> | undefined)?.uSharpen?.value ?? 0,
    );
    addSlider('CAS Sharpen', 0, 1.0, 0.02, Number.isFinite(initialSharpen) ? initialSharpen : 0, (v) => {
      stage.gradePass?.setOpticalOptions({ sharpen: v });
      patch.stage = {
        ...(patch.stage ?? {}),
        optical: { ...(patch.stage?.optical ?? {}), sharpen: round3(v) },
      };
      notifyChange();
    });

    const initialAnamorphic = Number(
      (stage.gradePass?.uniforms as Record<string, { value?: number }> | undefined)?.uAnamorphic?.value ?? 0,
    );
    addSlider('Anamorphic Glare', 0, 1.0, 0.02, Number.isFinite(initialAnamorphic) ? initialAnamorphic : 0, (v) => {
      stage.gradePass?.setOpticalOptions({ anamorphic: v });
      patch.stage = {
        ...(patch.stage ?? {}),
        optical: { ...(patch.stage?.optical ?? {}), anamorphic: round3(v) },
      };
      notifyChange();
    });

    const actionRow = document.createElement('div');
    actionRow.style.cssText = 'display:flex;gap:4px;margin-top:8px;flex-wrap:wrap;';

    const shotBtn = document.createElement('button');
    shotBtn.textContent = 'Save Shot';
    shotBtn.style.cssText = btnStyle;
    shotBtn.onclick = () => captureShot(`shot_${Object.keys(patch.cameras ?? {}).length + 1}`);
    actionRow.appendChild(shotBtn);

    const copyBtn = document.createElement('button');
    copyBtn.textContent = 'Copy Patch';
    copyBtn.style.cssText = btnStyle + 'background:#1d4ed8;border-color:#3b82f6;';
    copyBtn.onclick = async () => {
      const json = JSON.stringify(patch, null, 2);
      try {
        await navigator.clipboard.writeText(json);
        setStatus('Copied ScenePatch JSON to clipboard');
      } catch {
        setStatus('Clipboard blocked — inspect console');
      }
    };
    actionRow.appendChild(copyBtn);

    const syncBtn = document.createElement('button');
    syncBtn.textContent = 'Sync Server';
    syncBtn.style.cssText = btnStyle;
    syncBtn.onclick = () => void syncToServer();
    actionRow.appendChild(syncBtn);

    el.appendChild(actionRow);

    statusEl = document.createElement('div');
    statusEl.style.cssText = 'margin-top:8px;font-size:11px;color:#94a3b8;min-height:15px;';
    statusEl.textContent = 'Ready';
    el.appendChild(statusEl);

    document.body.appendChild(el);
    panelEl = el;
  };

  const destroyPanel = () => {
    if (panelEl) {
      panelEl.remove();
      panelEl = null;
      statusEl = null;
      selectedLabelEl = null;
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!openState || e.button !== 0) return;
    pointerDownXY = { x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!openState || !pointerDownXY || !stage.renderer?.domElement) return;
    const dx = Math.abs(e.clientX - pointerDownXY.x);
    const dy = Math.abs(e.clientY - pointerDownXY.y);
    pointerDownXY = null;
    if (dx > 5 || dy > 5) return; // Ignore orbit/gizmo drags

    const rect = stage.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, stage.camera);
    const hits = raycaster.intersectObjects(stage.scene.children, true);
    for (const h of hits) {
      if (isHelperObject(h.object) || !isVisibleInHierarchy(h.object)) continue;
      if ((h.object as THREE.Mesh).isMesh) {
        const root = findSelectableRoot(h.object, stage.scene);
        if (root.userData?.stageblock?.role === 'atmosphere') continue;
        select(root);
        return;
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (opts?.hotkey !== false && e.ctrlKey && e.shiftKey && e.code === 'KeyS') {
      e.preventDefault();
      toggle();
      return;
    }
    if (!openState) return;
    if (e.ctrlKey || e.metaKey || e.altKey || isEditableElement(e.target)) return;
    if (e.code === 'KeyW') setGizmoMode('translate');
    else if (e.code === 'KeyE') setGizmoMode('rotate');
    else if (e.code === 'KeyR') setGizmoMode('scale');
  };

  const open = () => {
    openState = true;
    buildPanel();
    ensureGizmo();
    if (selected) transformControls?.attach(selected);
  };

  const close = () => {
    openState = false;
    transformControls?.detach();
    if (opts?.orbitControls) {
      opts.orbitControls.enabled = true;
    }
    destroyPanel();
  };

  const toggle = () => {
    if (openState) close();
    else open();
  };

  if (hasDom) {
    window.addEventListener('keydown', onKeyDown);
    stage.renderer?.domElement?.addEventListener('pointerdown', onPointerDown);
    stage.renderer?.domElement?.addEventListener('pointerup', onPointerUp);
    if (openState) open();
  }

  return {
    get isOpen() {
      return openState;
    },
    get selected() {
      return selected;
    },
    get gizmoMode() {
      return gizmoMode;
    },
    open,
    close,
    toggle,
    select,
    setGizmoMode,
    groundSelected,
    captureShot,
    getPatch,
    resetPatch,
    syncToServer,
    dispose() {
      close();
      detachGizmo();
      if (hasDom) {
        window.removeEventListener('keydown', onKeyDown);
        stage.renderer?.domElement?.removeEventListener('pointerdown', onPointerDown);
        stage.renderer?.domElement?.removeEventListener('pointerup', onPointerUp);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Live Zero-Reload Human <-> Agent Hot-Patch Sync (SSE + Direct Patch Applier)
// ---------------------------------------------------------------------------

/**
 * Applies a `StudioPatchSnapshot` directly onto a live `StageHandle` (updating exposure,
 * bloom, volumetric fog, motion blur, cinema optics, and entity transforms/visibility in `<1 ms`
 * without reloading the page). Returns the count of applied mutations.
 */
export function applyStudioPatchToStage(
  stage: StageHandle,
  patch: StudioPatchSnapshot,
): { appliedCount: number; updatedEntities: string[] } {
  let appliedCount = 0;
  const updatedEntities: string[] = [];

  if (patch.stage) {
    if (typeof patch.stage.exposure === 'number' && stage.renderer) {
      stage.renderer.toneMappingExposure = patch.stage.exposure;
      appliedCount++;
    }
    if (typeof patch.stage.bloomStrength === 'number' && stage.bloomPass) {
      stage.bloomPass.strength = patch.stage.bloomStrength;
      const bloomActive = stage.bloomPass.enabled !== false && patch.stage.bloomStrength > 0.0001;
      stage.gradePass?.setBloom?.(
        bloomActive ? stage.bloomPass.texture : null,
        bloomActive ? patch.stage.bloomStrength : 0,
      );
      appliedCount++;
    }
    if (patch.stage.volumetricFog) {
      const vf = patch.stage.volumetricFog;
      if (typeof vf.enabled === 'boolean') stage.setVolumetricFogEnabled?.(vf.enabled);
      stage.setVolumetricFogOptions?.(vf);
      appliedCount++;
    }
    if (patch.stage.motionBlur) {
      const mb = patch.stage.motionBlur;
      if (typeof mb.enabled === 'boolean') stage.setMotionBlurEnabled?.(mb.enabled);
      stage.setMotionBlurOptions?.(mb);
      appliedCount++;
    }
    if (patch.stage.optical) {
      stage.gradePass?.setOpticalOptions(patch.stage.optical);
      appliedCount++;
    }
  }

  if (patch.entities && stage.scene) {
    for (const [name, delta] of Object.entries(patch.entities)) {
      const obj =
        stage.scene.getObjectByName(name) ??
        stage.scene.getObjectByProperty('uuid', name);
      if (!obj) continue;
      if (Array.isArray(delta.position) && delta.position.length === 3) {
        obj.position.set(delta.position[0], delta.position[1], delta.position[2]);
      }
      if (Array.isArray(delta.rotation) && delta.rotation.length === 3) {
        obj.rotation.set(delta.rotation[0], delta.rotation[1], delta.rotation[2]);
      }
      if (Array.isArray(delta.scale) && delta.scale.length === 3) {
        obj.scale.set(delta.scale[0], delta.scale[1], delta.scale[2]);
      }
      if (typeof delta.visible === 'boolean') {
        obj.visible = delta.visible;
      }
      obj.updateMatrixWorld(true);
      updatedEntities.push(name);
      appliedCount++;
    }
  }

  return { appliedCount, updatedEntities };
}

export interface LivePatchWatcherOptions {
  /** SSE stream URL (default `'/__stageblock/events'`). */
  eventsUrl?: string;
  /** Optional callback fired every time a remote patch is applied live. */
  onPatchApplied?: (patch: StudioPatchSnapshot, stats: { appliedCount: number; updatedEntities: string[] }) => void;
}

export interface LivePatchWatcherHandle {
  readonly connected: boolean;
  /** Programmatically apply a patch payload (also invoked automatically on SSE `'patch'` events). */
  apply(patch: StudioPatchSnapshot): { appliedCount: number; updatedEntities: string[] };
  dispose(): void;
}

/**
 * Subscribes a live Stageblock viewport to the preview server's SSE hot-patch stream
 * (`GET /__stageblock/events`) so AI agent patches or teammate gizmo drags apply instantaneously
 * with zero page reload.
 */
export function watchLivePatches(
  stage: StageHandle,
  opts?: LivePatchWatcherOptions,
): LivePatchWatcherHandle {
  const eventsUrl = opts?.eventsUrl ?? '/__stageblock/events';
  let connected = false;
  let source: EventSource | null = null;

  const apply = (patch: StudioPatchSnapshot) => {
    const res = applyStudioPatchToStage(stage, patch);
    opts?.onPatchApplied?.(patch, res);
    return res;
  };

  if (typeof EventSource === 'function') {
    try {
      source = new EventSource(eventsUrl);
      source.addEventListener('connected', () => {
        connected = true;
      });
      source.addEventListener('patch', (ev: Event) => {
        const msg = ev as MessageEvent<string>;
        try {
          const parsed = JSON.parse(msg.data) as StudioPatchSnapshot;
          apply(parsed);
        } catch {
          // ignore malformed event payload
        }
      });
      source.onerror = () => {
        connected = false;
      };
    } catch {
      source = null;
    }
  }

  return {
    get connected() {
      return connected;
    },
    apply,
    dispose() {
      connected = false;
      source?.close();
      source = null;
    },
  };
}
