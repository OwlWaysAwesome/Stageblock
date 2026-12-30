import fs from 'node:fs/promises';
import path from 'node:path';
import { acquireWarmSession } from './cdpPool.js';

export interface FixSceneOptions {
  /** Live dev-server URL to audit, patch, and re-verify via CDP. */
  url?: string;
  /** Offline declarative `scene.stageblock.json` path to inspect and auto-fix. */
  specPath?: string;
  /** Project directory (used to auto-discover `scene.stageblock.json` if neither `url` nor `specPath` is given). */
  dir?: string;
  /** Write changes back to `specPath` in offline mode (default `false` unless explicitly enabled). */
  write?: boolean;
  /** Optional output path for the generated `ScenePatch` JSON file. */
  patchOut?: string;
  /** Minimum floating gap in meters before snapping down (default `0.02`). */
  floatTolerance?: number;
  /** Minimum overlap penetration in meters before separating (default `0.03`). */
  overlapTolerance?: number;
  /** Optional explicit Chromium binary path for live CDP mode. */
  chromePath?: string;
  /** Wait ms after page load before auditing in live mode (default `500`). */
  waitMs?: number;
}

export interface FixActionSummary {
  kind: 'ground' | 'separate' | 'exposure' | 'instancing_hint';
  target: string;
  detail: string;
}

export interface FixSceneResult {
  status: 'OK' | 'WARN';
  mode: 'live-cdp' | 'spec-offline';
  target: string;
  actions: FixActionSummary[];
  patch: {
    stage?: { exposure?: number };
    entities?: Record<string, { position?: [number, number, number] }>;
  };
  before?: {
    pass?: boolean;
    floatingCount: number;
    overlapCount: number;
    clippedWhitePct?: number;
    p50?: number;
  };
  after?: {
    pass?: boolean;
    floatingCount: number;
    overlapCount: number;
    clippedWhitePct?: number;
    p50?: number;
  };
  wroteSpec?: string;
  wrotePatch?: string;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface OfflineEntity {
  name?: string;
  kind?: string;
  role?: string;
  position?: [number, number, number];
  scale?: number | [number, number, number];
  size?: [number, number, number];
  width?: number;
  height?: number;
  depth?: number;
  radius?: number;
  params?: Record<string, unknown>;
  allowFloat?: boolean;
  allowOverlap?: boolean;
  placement?: Record<string, unknown>;
}

interface OfflineSceneSpec {
  stage?: { exposure?: number };
  terrain?: { baseHeight?: number };
  entities?: OfflineEntity[];
  [key: string]: unknown;
}

const BASE_ANCHORED_KINDS = new Set([
  'wall',
  'column',
  'staircase',
  'roof',
  'model',
  'tree',
  'arch',
  'pipe',
  'splat',
]);

function isNonPhysicalEntity(e: OfflineEntity): boolean {
  return (
    e.role === 'water' ||
    e.role === 'atmosphere' ||
    e.kind === 'area-light' ||
    e.kind === 'light' ||
    e.kind === 'group'
  );
}

function hasDeclarativePlacement(e: OfflineEntity): boolean {
  if (!e.placement || typeof e.placement !== 'object') return false;
  return (
    e.placement.on !== undefined ||
    e.placement.align !== undefined ||
    e.placement.embed !== undefined ||
    e.placement.groundY !== undefined ||
    typeof e.placement.kind === 'string'
  );
}

function estimateEntityHalfExtents(e: OfflineEntity): [number, number, number] {
  const s =
    typeof e.scale === 'number'
      ? [e.scale, e.scale, e.scale]
      : Array.isArray(e.scale) && e.scale.length === 3
        ? e.scale
        : [1, 1, 1];
  const p = e.params ?? {};
  const pSize = Array.isArray(p.size) && p.size.length >= 3 ? (p.size as number[]) : undefined;
  const pRadius = typeof p.radius === 'number' ? p.radius : e.radius;
  const pWidth =
    typeof p.width === 'number'
      ? p.width
      : typeof e.width === 'number'
        ? e.width
        : pSize?.[0] ?? e.size?.[0];
  const pHeight =
    typeof p.height === 'number'
      ? p.height
      : typeof e.height === 'number'
        ? e.height
        : pSize?.[1] ?? e.size?.[1];
  const pDepth =
    typeof p.depth === 'number'
      ? p.depth
      : typeof p.thickness === 'number'
        ? p.thickness
        : typeof p.run === 'number'
          ? p.run
          : typeof e.depth === 'number'
            ? e.depth
            : pSize?.[2] ?? e.size?.[2];

  const defaultW = pRadius !== undefined ? pRadius * 2 : e.kind === 'wall' || e.kind === 'roof' ? 6 : 1;
  const defaultH = pRadius !== undefined ? pRadius * 2 : e.kind === 'column' ? 4 : e.kind === 'wall' ? 3.2 : e.kind === 'staircase' ? 2.4 : e.kind === 'roof' ? 2 : 1;
  const defaultD = pRadius !== undefined ? pRadius * 2 : e.kind === 'wall' ? 0.25 : e.kind === 'roof' ? 8 : 1;

  const w = (pWidth ?? defaultW) * Math.abs(s[0]);
  const h = (pHeight ?? defaultH) * Math.abs(s[1]);
  const d = (pDepth ?? defaultD) * Math.abs(s[2]);
  return [Math.max(0.05, w / 2), Math.max(0.05, h / 2), Math.max(0.05, d / 2)];
}

function estimateEntityBounds(e: OfflineEntity): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} | null {
  if (!Array.isArray(e.position) || e.position.length !== 3) return null;
  const [hx, hy, hz] = estimateEntityHalfExtents(e);
  const baseAnchored = typeof e.kind === 'string' && BASE_ANCHORED_KINDS.has(e.kind);
  const [px, py, pz] = e.position;
  return {
    minX: px - hx,
    maxX: px + hx,
    minY: baseAnchored ? py : py - hy,
    maxY: baseAnchored ? py + hy * 2 : py + hy,
    minZ: pz - hz,
    maxZ: pz + hz,
  };
}

async function fixOfflineSpec(specPath: string, opts: FixSceneOptions): Promise<FixSceneResult> {
  const absSpec = path.resolve(specPath);
  const raw = await fs.readFile(absSpec, 'utf8');
  const spec = JSON.parse(raw) as OfflineSceneSpec;
  const floatTol = opts.floatTolerance ?? 0.02;
  const overlapTol = opts.overlapTolerance ?? 0.03;

  const actions: FixActionSummary[] = [];
  const entityPatches: Record<string, { position?: [number, number, number] }> = {};
  const stagePatch: { exposure?: number } = {};

  // 1. Exposure sanity calibration
  if (typeof spec.stage?.exposure === 'number') {
    if (spec.stage.exposure > 2.2) {
      const prev = spec.stage.exposure;
      spec.stage.exposure = 1.25;
      stagePatch.exposure = 1.25;
      actions.push({
        kind: 'exposure',
        target: 'stage.exposure',
        detail: `Clamped over-bright exposure from ${prev} to 1.25`,
      });
    } else if (spec.stage.exposure < 0.3) {
      const prev = spec.stage.exposure;
      spec.stage.exposure = 0.85;
      stagePatch.exposure = 0.85;
      actions.push({
        kind: 'exposure',
        target: 'stage.exposure',
        detail: `Raised under-exposed toneMappingExposure from ${prev} to 0.85`,
      });
    }
  }

  const entities = Array.isArray(spec.entities) ? spec.entities : [];

  // Collect explicit terrain/support surfaces so each entity grounds against the surface beneath its XZ footprint
  const baseTerrainY = typeof spec.terrain?.baseHeight === 'number' ? spec.terrain.baseHeight : 0;
  const supportSurfaces: Array<{
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    topY: number;
    isTerrain: boolean;
  }> = [];
  for (const e of entities) {
    if (e.role !== 'terrain' && e.role !== 'support') continue;
    const b = estimateEntityBounds(e);
    if (!b) continue;
    supportSurfaces.push({
      minX: b.minX,
      maxX: b.maxX,
      minZ: b.minZ,
      maxZ: b.maxZ,
      topY: b.maxY,
      isTerrain: e.role === 'terrain',
    });
  }

  const resolveSupportFloorY = (x: number, z: number, entityMinY: number): number => {
    let bestY: number | null = null;
    for (const s of supportSurfaces) {
      const coversXZ = s.isTerrain || (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ);
      if (!coversXZ) continue;
      if (s.topY <= entityMinY + 0.05) {
        if (bestY === null || s.topY > bestY) {
          bestY = s.topY;
        }
      }
    }
    return bestY ?? baseTerrainY;
  };

  let initialFloating = 0;

  // 2. Ground floating entities with explicit position and no declarative placement solver
  for (let idx = 0; idx < entities.length; idx++) {
    const e = entities[idx];
    if (e.allowFloat || e.role === 'terrain' || e.role === 'support' || isNonPhysicalEntity(e)) {
      continue;
    }
    if (hasDeclarativePlacement(e)) continue;
    const b = estimateEntityBounds(e);
    if (!b || !Array.isArray(e.position)) continue;

    const floorY = resolveSupportFloorY(e.position[0], e.position[2], b.minY);
    const gap = b.minY - floorY;
    if (gap > floatTol) {
      initialFloating += 1;
      const newY = round3(e.position[1] - gap);
      const name = e.name || `entity_${idx}`;
      e.position = [round3(e.position[0]), newY, round3(e.position[2])];
      entityPatches[name] = { position: [...e.position] };
      actions.push({
        kind: 'ground',
        target: name,
        detail: `Dropped by ${round3(gap)}m onto floor y=${round3(floorY)}`,
      });
    }
  }

  const countOverlaps = (): number => {
    let count = 0;
    for (let i = 0; i < entities.length; i++) {
      const a = entities[i];
      if (a.allowOverlap || a.role === 'terrain' || a.role === 'support' || isNonPhysicalEntity(a)) continue;
      const ba = estimateEntityBounds(a);
      if (!ba) continue;
      for (let j = i + 1; j < entities.length; j++) {
        const b = entities[j];
        if (b.allowOverlap || b.role === 'terrain' || b.role === 'support' || isNonPhysicalEntity(b)) continue;
        const bb = estimateEntityBounds(b);
        if (!bb) continue;
        const ox = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
        const oy = Math.min(ba.maxY, bb.maxY) - Math.max(ba.minY, bb.minY);
        const oz = Math.min(ba.maxZ, bb.maxZ) - Math.max(ba.minZ, bb.minZ);
        if (ox > overlapTol && oy > overlapTol && oz > overlapTol) count += 1;
      }
    }
    return count;
  };

  const initialOverlaps = countOverlaps();

  // 3. Separate overlapping positioned siblings (up to 3 relaxation passes)
  for (let pass = 0; pass < 3; pass++) {
    let movedThisPass = false;
    for (let i = 0; i < entities.length; i++) {
      const a = entities[i];
      if (a.allowOverlap || a.role === 'terrain' || a.role === 'support' || isNonPhysicalEntity(a)) continue;
      const ba = estimateEntityBounds(a);
      if (!ba || !Array.isArray(a.position)) continue;
      for (let j = i + 1; j < entities.length; j++) {
        const b = entities[j];
        if (b.allowOverlap || b.role === 'terrain' || b.role === 'support' || isNonPhysicalEntity(b)) continue;
        const bb = estimateEntityBounds(b);
        if (!bb || !Array.isArray(b.position)) continue;

        const ox = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
        const oy = Math.min(ba.maxY, bb.maxY) - Math.max(ba.minY, bb.minY);
        const oz = Math.min(ba.maxZ, bb.maxZ) - Math.max(ba.minZ, bb.minZ);
        if (ox <= overlapTol || oy <= overlapTol || oz <= overlapTol) continue;

        movedThisPass = true;
        const bName = b.name || `entity_${j}`;
        if (ox <= oz) {
          const dir = b.position[0] >= a.position[0] ? 1 : -1;
          const shift = round3(dir * (ox + 0.02));
          b.position = [round3(b.position[0] + shift), round3(b.position[1]), round3(b.position[2])];
          entityPatches[bName] = { position: [...b.position] };
          actions.push({
            kind: 'separate',
            target: bName,
            detail: `Separated from "${a.name || `entity_${i}`}" by ${shift}m along X`,
          });
        } else {
          const dir = b.position[2] >= a.position[2] ? 1 : -1;
          const shift = round3(dir * (oz + 0.02));
          b.position = [round3(b.position[0]), round3(b.position[1]), round3(b.position[2] + shift)];
          entityPatches[bName] = { position: [...b.position] };
          actions.push({
            kind: 'separate',
            target: bName,
            detail: `Separated from "${a.name || `entity_${i}`}" by ${shift}m along Z`,
          });
        }
      }
    }
    if (!movedThisPass) break;
  }

  // Re-measure actual post-fix floating & overlap counts instead of hardcoding zeros
  let afterFloating = 0;
  for (const e of entities) {
    if (e.allowFloat || e.role === 'terrain' || e.role === 'support' || isNonPhysicalEntity(e)) continue;
    if (hasDeclarativePlacement(e)) continue;
    const b = estimateEntityBounds(e);
    if (!b || !Array.isArray(e.position)) continue;
    const floorY = resolveSupportFloorY(e.position[0], e.position[2], b.minY);
    if (b.minY - floorY > floatTol) afterFloating += 1;
  }
  const afterOverlaps = countOverlaps();

  // 4. Detect instancing opportunities
  const kindCounts = new Map<string, number>();
  for (const e of entities) {
    if (!e.kind) continue;
    const key = `${e.kind}::${JSON.stringify(e.params ?? e.size ?? [e.width, e.height, e.depth, e.radius])}`;
    kindCounts.set(key, (kindCounts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of kindCounts) {
    if (count >= 6) {
      actions.push({
        kind: 'instancing_hint',
        target: key.split('::')[0],
        detail: `${count} identical entities detected — call optimizeStaticInstances() or scatter() to save ${count - 1} draw calls`,
      });
    }
  }

  const patch: FixSceneResult['patch'] = {};
  if (Object.keys(stagePatch).length > 0) patch.stage = stagePatch;
  if (Object.keys(entityPatches).length > 0) patch.entities = entityPatches;

  let wroteSpec: string | undefined;
  if (opts.write && actions.some((a) => a.kind !== 'instancing_hint')) {
    await fs.writeFile(absSpec, JSON.stringify(spec, null, 2) + '\n', 'utf8');
    wroteSpec = absSpec;
  }

  let wrotePatch: string | undefined;
  if (opts.patchOut) {
    const absPatch = path.resolve(opts.patchOut);
    await fs.mkdir(path.dirname(absPatch), { recursive: true });
    await fs.writeFile(absPatch, JSON.stringify(patch, null, 2) + '\n', 'utf8');
    wrotePatch = absPatch;
  }

  return {
    status: afterFloating === 0 && afterOverlaps === 0 ? 'OK' : 'WARN',
    mode: 'spec-offline',
    target: absSpec,
    actions,
    patch,
    before: { floatingCount: initialFloating, overlapCount: initialOverlaps },
    after: { floatingCount: afterFloating, overlapCount: afterOverlaps },
    wroteSpec,
    wrotePatch,
  };
}

interface LiveAuditSnapshot {
  pass: boolean;
  exposure: { p5: number; p50: number; p95: number; clippedWhitePct: number; crushedBlackPct: number };
  floating: Array<{ name: string; gapMeters: number; position: [number, number, number]; supportName: string | null }>;
  overlaps: Array<{ a: string; b: string; depthMeters: number }>;
}

interface LiveSceneEntityInfo {
  position: [number, number, number];
  bounds?: {
    min: [number, number, number];
    max: [number, number, number];
    center: [number, number, number];
  };
}

async function fixLiveUrl(url: string, opts: FixSceneOptions): Promise<FixSceneResult> {
  const lease = await acquireWarmSession({
    url,
    width: 1280,
    height: 720,
    perfDpr: 1,
    chromePath: opts.chromePath,
    reuse: true,
  });

  try {
    const session = lease.session;
    const deadline = Date.now() + 5000;
    let ready = false;
    while (Date.now() < deadline) {
      ready = await session.evaluate<boolean>('Boolean(window.__stageblock && window.__stageblock.audit)');
      if (ready) break;
      await delay(80);
    }
    if (!ready) {
      throw new Error(`window.__stageblock.audit() did not appear on "${url}".`);
    }
    if (!lease.reused && (opts.waitMs ?? 500) > 0) {
      await delay(opts.waitMs ?? 500);
    }

    const beforeAudit = await session.evaluate<LiveAuditSnapshot>(
      'window.__stageblock.audit()',
    );
    const liveGraph = await session.evaluate<{
      exposure: number;
      entities: Record<string, LiveSceneEntityInfo>;
    }>(
      `(() => {
        const entities = {};
        let exposure = 1.0;
        const g = window.__stageblock && typeof window.__stageblock.getSceneGraph === 'function'
          ? window.__stageblock.getSceneGraph()
          : null;
        if (g && typeof g === 'object') {
          if (g.stage && typeof g.stage.exposure === 'number' && Number.isFinite(g.stage.exposure)) {
            exposure = g.stage.exposure;
          }
          if (Array.isArray(g.entities)) {
            for (const n of g.entities) {
              if (n && typeof n.name === 'string' && Array.isArray(n.position) && n.position.length === 3) {
                entities[n.name] = {
                  position: [Number(n.position[0]), Number(n.position[1]), Number(n.position[2])],
                  ...(n.bounds && Array.isArray(n.bounds.min) && Array.isArray(n.bounds.max)
                    ? {
                        bounds: {
                          min: [Number(n.bounds.min[0]), Number(n.bounds.min[1]), Number(n.bounds.min[2])],
                          max: [Number(n.bounds.max[0]), Number(n.bounds.max[1]), Number(n.bounds.max[2])],
                          center: Array.isArray(n.bounds.center)
                            ? [Number(n.bounds.center[0]), Number(n.bounds.center[1]), Number(n.bounds.center[2])]
                            : [
                                (Number(n.bounds.min[0]) + Number(n.bounds.max[0])) * 0.5,
                                (Number(n.bounds.min[1]) + Number(n.bounds.max[1])) * 0.5,
                                (Number(n.bounds.min[2]) + Number(n.bounds.max[2])) * 0.5,
                              ],
                        },
                      }
                    : {}),
                };
              }
            }
          }
        }
        if (exposure === 1.0 && typeof window.__STAGE__?.renderer?.toneMappingExposure === 'number') {
          exposure = Number(window.__STAGE__.renderer.toneMappingExposure);
        }
        return { exposure, entities };
      })()`,
    );

    const currentExposure = Number.isFinite(liveGraph?.exposure) ? liveGraph.exposure : 1.0;
    const entityInfo = liveGraph?.entities ?? {};

    const actions: FixActionSummary[] = [];
    const patch: FixSceneResult['patch'] = {};
    const floatTol = opts.floatTolerance ?? 0.02;
    const overlapTol = opts.overlapTolerance ?? 0.03;

    // 1. Ground floating entities via live patch using each object's true pivot position from getSceneGraph()
    for (const fl of beforeAudit.floating ?? []) {
      if (!fl.name || fl.gapMeters <= floatTol) continue;
      const info = entityInfo[fl.name];
      if (!info) continue;
      patch.entities = patch.entities ?? {};
      const nextPos: [number, number, number] = [
        round3(info.position[0]),
        round3(info.position[1] - fl.gapMeters),
        round3(info.position[2]),
      ];
      info.position = [...nextPos];
      if (info.bounds) {
        info.bounds.min[1] -= fl.gapMeters;
        info.bounds.max[1] -= fl.gapMeters;
        info.bounds.center[1] -= fl.gapMeters;
      }
      patch.entities[fl.name] = { position: nextPos };
      actions.push({
        kind: 'ground',
        target: fl.name,
        detail: `Dropped by ${round3(fl.gapMeters)}m onto "${fl.supportName ?? 'support'}"`,
      });
    }

    // 2. Separate overlapping entities horizontally using getSceneGraph() world bounds
    for (const ov of beforeAudit.overlaps ?? []) {
      if (!ov.a || !ov.b || ov.depthMeters <= overlapTol) continue;
      const infoA = entityInfo[ov.a];
      const infoB = entityInfo[ov.b];
      if (!infoA?.bounds || !infoB?.bounds) continue;
      const ox = Math.min(infoA.bounds.max[0], infoB.bounds.max[0]) - Math.max(infoA.bounds.min[0], infoB.bounds.min[0]);
      const oz = Math.min(infoA.bounds.max[2], infoB.bounds.max[2]) - Math.max(infoA.bounds.min[2], infoB.bounds.min[2]);
      if (ox <= overlapTol || oz <= overlapTol) continue;

      patch.entities = patch.entities ?? {};
      if (ox <= oz) {
        const dir = infoB.bounds.center[0] >= infoA.bounds.center[0] ? 1 : -1;
        const shift = round3(dir * (ox + 0.02));
        const nextPos: [number, number, number] = [
          round3(infoB.position[0] + shift),
          round3(infoB.position[1]),
          round3(infoB.position[2]),
        ];
        infoB.position = [...nextPos];
        infoB.bounds.min[0] += shift;
        infoB.bounds.max[0] += shift;
        infoB.bounds.center[0] += shift;
        patch.entities[ov.b] = { position: nextPos };
        actions.push({
          kind: 'separate',
          target: ov.b,
          detail: `Separated from "${ov.a}" by ${shift}m along X`,
        });
      } else {
        const dir = infoB.bounds.center[2] >= infoA.bounds.center[2] ? 1 : -1;
        const shift = round3(dir * (oz + 0.02));
        const nextPos: [number, number, number] = [
          round3(infoB.position[0]),
          round3(infoB.position[1]),
          round3(infoB.position[2] + shift),
        ];
        infoB.position = [...nextPos];
        infoB.bounds.min[2] += shift;
        infoB.bounds.max[2] += shift;
        infoB.bounds.center[2] += shift;
        patch.entities[ov.b] = { position: nextPos };
        actions.push({
          kind: 'separate',
          target: ov.b,
          detail: `Separated from "${ov.a}" by ${shift}m along Z`,
        });
      }
    }

    // 3. Calibrate tone-mapping exposure from live luminance histogram
    const exp = beforeAudit.exposure;
    if (exp) {
      if (exp.clippedWhitePct > 2.0 || exp.p95 > 0.94) {
        const factor = exp.clippedWhitePct > 8 ? 0.72 : 0.84;
        const nextExp = round3(Math.max(0.25, Math.min(2.5, currentExposure * factor)));
        patch.stage = { ...(patch.stage ?? {}), exposure: nextExp };
        actions.push({
          kind: 'exposure',
          target: 'stage.exposure',
          detail: `Reduced exposure ${round3(currentExposure)} -> ${nextExp} (${exp.clippedWhitePct.toFixed(1)}% white clip)`,
        });
      } else if (exp.p50 < 0.08 && exp.p95 < 0.55) {
        const factor = exp.p50 < 0.04 ? 1.38 : 1.22;
        const nextExp = round3(Math.max(0.25, Math.min(2.5, currentExposure * factor)));
        patch.stage = { ...(patch.stage ?? {}), exposure: nextExp };
        actions.push({
          kind: 'exposure',
          target: 'stage.exposure',
          detail: `Raised exposure ${round3(currentExposure)} -> ${nextExp} (p50=${exp.p50.toFixed(2)})`,
        });
      }
    }

    if (actions.length > 0) {
      await session.evaluate(
        `(function(p){ if (window.__stageblock && window.__stageblock.patch) { window.__stageblock.patch(p); } })(${JSON.stringify(patch)})`,
      );
      await delay(120);
    }

    const afterAudit = await session.evaluate<LiveAuditSnapshot>(
      'window.__stageblock.audit()',
    );

    let wrotePatch: string | undefined;
    if (opts.patchOut) {
      const absPatch = path.resolve(opts.patchOut);
      await fs.mkdir(path.dirname(absPatch), { recursive: true });
      await fs.writeFile(absPatch, JSON.stringify(patch, null, 2) + '\n', 'utf8');
      wrotePatch = absPatch;
    }

    return {
      status: afterAudit.pass ? 'OK' : 'WARN',
      mode: 'live-cdp',
      target: url,
      actions,
      patch,
      before: {
        pass: beforeAudit.pass,
        floatingCount: beforeAudit.floating?.length ?? 0,
        overlapCount: beforeAudit.overlaps?.length ?? 0,
        clippedWhitePct: beforeAudit.exposure?.clippedWhitePct,
        p50: beforeAudit.exposure?.p50,
      },
      after: {
        pass: afterAudit.pass,
        floatingCount: afterAudit.floating?.length ?? 0,
        overlapCount: afterAudit.overlaps?.length ?? 0,
        clippedWhitePct: afterAudit.exposure?.clippedWhitePct,
        p50: afterAudit.exposure?.p50,
      },
      wrotePatch,
    };
  } finally {
    await lease.release();
  }
}

/**
 * Self-healing scene auto-fixer supporting both live CDP dev URLs (`--url`) and offline
 * declarative `scene.stageblock.json` specs (`--spec` or auto-discovered in `--dir`).
 */
export async function runFixScene(opts: FixSceneOptions): Promise<FixSceneResult> {
  if (opts.url) {
    return await fixLiveUrl(opts.url, opts);
  }
  const candidateSpec =
    opts.specPath ?? path.join(path.resolve(opts.dir ?? process.cwd()), 'scene.stageblock.json');
  return await fixOfflineSpec(candidateSpec, opts);
}
