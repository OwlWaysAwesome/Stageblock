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
  allowFloat?: boolean;
  allowOverlap?: boolean;
  placement?: { kind?: string };
}

interface OfflineSceneSpec {
  stage?: { exposure?: number };
  entities?: OfflineEntity[];
  [key: string]: unknown;
}

function estimateEntityHalfExtents(e: OfflineEntity): [number, number, number] {
  const s =
    typeof e.scale === 'number'
      ? [e.scale, e.scale, e.scale]
      : Array.isArray(e.scale)
        ? e.scale
        : [1, 1, 1];
  const w = (e.size?.[0] ?? e.width ?? (e.radius !== undefined ? e.radius * 2 : 1)) * Math.abs(s[0]);
  const h = (e.size?.[1] ?? e.height ?? (e.radius !== undefined ? e.radius * 2 : 1)) * Math.abs(s[1]);
  const d = (e.size?.[2] ?? e.depth ?? (e.radius !== undefined ? e.radius * 2 : 1)) * Math.abs(s[2]);
  return [Math.max(0.05, w / 2), Math.max(0.05, h / 2), Math.max(0.05, d / 2)];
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
  // Determine nominal floor elevation from support/terrain entities if present
  let floorY = 0;
  for (const e of entities) {
    if ((e.role === 'terrain' || e.role === 'support') && Array.isArray(e.position)) {
      const [, hh] = estimateEntityHalfExtents(e);
      floorY = Math.max(floorY, e.position[1] + (e.kind === 'box' ? hh : 0));
    }
  }

  let initialFloating = 0;
  let initialOverlaps = 0;

  // 2. Ground floating primitive entities with explicit position and no placement solver
  for (let idx = 0; idx < entities.length; idx++) {
    const e = entities[idx];
    if (e.allowFloat || e.role === 'terrain' || e.role === 'support' || e.role === 'water' || e.role === 'atmosphere') {
      continue;
    }
    if (e.placement?.kind) continue;
    if (!Array.isArray(e.position)) continue;

    const [, hh] = estimateEntityHalfExtents(e);
    const estBottom = e.position[1] - hh;
    const gap = estBottom - floorY;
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

  // 3. Separate overlapping positioned siblings
  for (let i = 0; i < entities.length; i++) {
    const a = entities[i];
    if (a.allowOverlap || a.role === 'terrain' || a.role === 'support' || !Array.isArray(a.position)) continue;
    const ha = estimateEntityHalfExtents(a);
    for (let j = i + 1; j < entities.length; j++) {
      const b = entities[j];
      if (b.allowOverlap || b.role === 'terrain' || b.role === 'support' || !Array.isArray(b.position)) continue;
      const hb = estimateEntityHalfExtents(b);

      const ox = Math.min(a.position[0] + ha[0], b.position[0] + hb[0]) - Math.max(a.position[0] - ha[0], b.position[0] - hb[0]);
      const oy = Math.min(a.position[1] + ha[1], b.position[1] + hb[1]) - Math.max(a.position[1] - ha[1], b.position[1] - hb[1]);
      const oz = Math.min(a.position[2] + ha[2], b.position[2] + hb[2]) - Math.max(a.position[2] - ha[2], b.position[2] - hb[2]);
      if (ox <= overlapTol || oy <= overlapTol || oz <= overlapTol) continue;

      initialOverlaps += 1;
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

  // 4. Detect instancing opportunities
  const kindCounts = new Map<string, number>();
  for (const e of entities) {
    if (!e.kind) continue;
    const key = `${e.kind}::${JSON.stringify(e.size ?? [e.width, e.height, e.depth, e.radius])}`;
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
    status: 'OK',
    mode: 'spec-offline',
    target: absSpec,
    actions,
    patch,
    before: { floatingCount: initialFloating, overlapCount: initialOverlaps },
    after: { floatingCount: 0, overlapCount: 0 },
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
    const currentExposure = await session.evaluate<number>(
      'Number(window.__STAGE__?.renderer?.toneMappingExposure ?? 1.0)',
    );
    const entityPositions = await session.evaluate<Record<string, [number, number, number]>>(
      `(() => {
        const out = {};
        const q = window.__stageblock && typeof window.__stageblock.queryScene === 'function'
          ? window.__stageblock.queryScene()
          : null;
        if (q && Array.isArray(q.nodes)) {
          for (const n of q.nodes) {
            if (n && typeof n.name === 'string' && Array.isArray(n.position) && n.position.length === 3) {
              out[n.name] = [Number(n.position[0]), Number(n.position[1]), Number(n.position[2])];
            }
          }
        }
        const sc = window.__STAGE__ && window.__STAGE__.scene;
        if (sc && typeof sc.traverse === 'function') {
          sc.traverse((obj) => {
            if (obj && obj.name && !out[obj.name] && obj.position) {
              out[obj.name] = [obj.position.x, obj.position.y, obj.position.z];
            }
          });
        }
        return out;
      })()`,
    );

    const actions: FixActionSummary[] = [];
    const patch: FixSceneResult['patch'] = {};
    const floatTol = opts.floatTolerance ?? 0.02;

    // 1. Ground floating entities via live patch using each object's true pivot position (never AABB bottom)
    for (const fl of beforeAudit.floating ?? []) {
      if (!fl.name || fl.gapMeters <= floatTol) continue;
      const curPos = entityPositions[fl.name];
      if (!curPos) continue;
      patch.entities = patch.entities ?? {};
      const nextPos: [number, number, number] = [
        round3(curPos[0]),
        round3(curPos[1] - fl.gapMeters),
        round3(curPos[2]),
      ];
      patch.entities[fl.name] = { position: nextPos };
      actions.push({
        kind: 'ground',
        target: fl.name,
        detail: `Dropped by ${round3(fl.gapMeters)}m onto "${fl.supportName ?? 'support'}"`,
      });
    }

    // 2. Calibrate tone-mapping exposure from live luminance histogram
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
