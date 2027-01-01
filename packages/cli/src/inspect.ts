import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { delay, openCdpSession, type CdpSessionAdapter } from './cdp.js';
import { acquireWarmSession, type WarmSessionLease } from './cdpPool.js';
import { composePerceptualCompare } from './perceptualDiff.js';
import {
  analyzeFrameMetrics,
  composeContactSheet,
  computeMotionStripDiffs,
  evaluateVisualSlopFlags,
  formatVisualCheckMarkdown,
  listReferenceImages,
} from './visualCheck.js';
import type {
  BlueprintValidationReport,
  InspectDefectCapture,
  InspectMotionCapture,
  InspectResult,
  InspectViewCapture,
  InspectViewName,
  PerceptualDiffMetrics,
  VisualCheckRefSummary,
  VisualCheckShotSummary,
  VisualCheckSummary,
} from './types.js';

export const DEFAULT_INSPECT_VIEWS: readonly InspectViewName[] = [
  'hero',
  'orbit-left',
  'orbit-right',
  'eye-level',
  'closeup',
  'sheet',
] as const;

export const DIAGNOSTIC_INSPECT_VIEWS: readonly InspectViewName[] = [
  'depth',
  'normals',
  'albedo',
  'roughness',
] as const;

export const ALL_INSPECT_VIEWS: readonly InspectViewName[] = [
  ...DEFAULT_INSPECT_VIEWS,
  ...DIAGNOSTIC_INSPECT_VIEWS,
] as const;

const VALID_INSPECT_VIEWS = new Set<InspectViewName>(ALL_INSPECT_VIEWS);
const DIAGNOSTIC_VIEW_SET = new Set<InspectViewName>(DIAGNOSTIC_INSPECT_VIEWS);

export const ELITE_CRITIQUE_RUBRIC = [
  { id: 'silhouette', label: 'Silhouette & Massing Hierarchy', targetScore: 9 },
  { id: 'proportions', label: 'Scale, Proportions & Structural Accuracy', targetScore: 9 },
  { id: 'fidelity', label: 'Reference / Real-World Fidelity (Zero Hallucinations)', targetScore: 9 },
  { id: 'materials', label: 'Material Tactility & Specular/SSS Realism', targetScore: 9 },
  { id: 'closeup', label: 'Close-Up Macro Craft (Zero Boxy/Blurry Seams)', targetScore: 9 },
  { id: 'lighting', label: 'Lighting Contrast, Key/Fill/Rim & Exposure', targetScore: 9 },
  { id: 'atmosphere', label: 'Sky, Depth Layering & Aerial Atmosphere', targetScore: 9 },
  { id: 'organic', label: 'Organic Foliage / Sculpted Hero Detail', targetScore: 9 },
  { id: 'composition', label: 'Hero Framing & Foreground/Mid/Background Story', targetScore: 9 },
  { id: 'hygiene', label: 'Grounding, Zero Overlaps, 60 FPS & Zero Console Errors', targetScore: 9 },
] as const;

export interface BoxSummary {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
}

export interface SceneBoundsSummary {
  hero: BoxSummary;
  content: BoxSummary;
  camera: {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export interface AuditDefectTarget {
  entity: string;
  reason: 'floating' | 'overlap' | 'untextured';
}

export interface InspectOptions {
  url: string;
  outDir?: string;
  width?: number;
  height?: number;
  /** Device pixel ratio for live performance audit (`2` tests real Retina GPU load; default `2`). Screenshots always capture cleanly at `width x height`. */
  perfDpr?: number;
  views?: InspectViewName[];
  refImagePath?: string;
  waitMs?: number;
  chromePath?: string;
  /** Reuse a persistent warm CDP session from `cdpPool` instead of cold-launching and closing Chrome. */
  reuseSession?: boolean;
  /** Automatically focus and capture close-ups of up to 3 floating/overlap/untextured audit offenders (default: `true`). */
  autoZoomDefects?: boolean;
  /** Optional path to `.stageblock/blueprint.json` to validate mechanically via `window.__stageblock.validateBlueprint()`. */
  blueprintPath?: string;
  /** Optional `.stageblock/refs` directory for multi-shot reference drift checks & contact sheet. */
  refsDir?: string;
  /** Capture an 8-frame `0.25x` slow-motion strip (`motion-0.png..motion-7.png`). */
  motionStrip?: boolean;
  /** Number of slow-motion strip frames (`2..16`, default `8`). */
  motionFrames?: number;
  /** Generate unified `contact-sheet.png` (auto-enabled when `refsDir` or `motionStrip` is set). */
  contactSheet?: boolean;
  /** Opt-in non-destructive history: write outputs inside a fresh `run-<timestamp>-<hex>/` subfolder. */
  preserveRuns?: boolean;
  /** Suppress `bottomFlatness` empty-foreground hard flags for intentional studio cyclorama scenes. */
  isStudioScene?: boolean;
}

export function parseInspectViews(raw?: string): InspectViewName[] {
  if (!raw || raw.trim().length === 0) {
    return [...DEFAULT_INSPECT_VIEWS];
  }
  const parts = raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const views: InspectViewName[] = [];
  const seen = new Set<InspectViewName>();
  for (const part of parts) {
    if (!VALID_INSPECT_VIEWS.has(part as InspectViewName)) {
      throw new Error(
        `Invalid inspect view "${part}". Expected one of: ${ALL_INSPECT_VIEWS.join(', ')}`,
      );
    }
    const v = part as InspectViewName;
    if (!seen.has(v)) {
      seen.add(v);
      views.push(v);
    }
  }
  if (views.length === 0) {
    return [...DEFAULT_INSPECT_VIEWS];
  }
  return views;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function slugifyEntity(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return clean || 'entity';
}

/**
 * Extracts up to `maxCount` unique offending entity names from a Director Lens `audit()` report
 * across floating gaps, solid overlaps, and untextured-plastic craft warnings.
 */
export function extractAuditDefectEntities(
  audit: Record<string, unknown> | null,
  maxCount = 3,
): AuditDefectTarget[] {
  if (!audit || maxCount <= 0) return [];
  const targets: AuditDefectTarget[] = [];
  const seen = new Set<string>();

  const pushUnique = (entity: unknown, reason: AuditDefectTarget['reason']): void => {
    if (targets.length >= maxCount) return;
    if (typeof entity !== 'string') return;
    const trimmed = entity.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ entity: trimmed, reason });
  };

  if (Array.isArray(audit.floating)) {
    const sorted = [...(audit.floating as Array<{ name?: unknown; gapMeters?: unknown }>)].sort(
      (a, b) => Number(b?.gapMeters ?? 0) - Number(a?.gapMeters ?? 0),
    );
    for (const item of sorted) {
      pushUnique(item?.name, 'floating');
    }
  }

  if (Array.isArray(audit.overlaps)) {
    const sorted = [
      ...(audit.overlaps as Array<{ a?: unknown; b?: unknown; depthMeters?: unknown }>),
    ].sort((x, y) => Number(y?.depthMeters ?? 0) - Number(x?.depthMeters ?? 0));
    for (const item of sorted) {
      pushUnique(item?.a, 'overlap');
      pushUnique(item?.b, 'overlap');
    }
  }

  if (Array.isArray(audit.warnings)) {
    for (const rawWarn of audit.warnings) {
      if (typeof rawWarn !== 'string') continue;
      const m =
        /untextured[^:]*detected\s*\(([^)]+)\)/i.exec(rawWarn) ??
        /untextured[^:]*?\((?!es\))([^)]+)\)/i.exec(rawWarn);
      if (!m || !m[1]) continue;
      for (const token of m[1].split(',')) {
        pushUnique(token, 'untextured');
      }
    }
  }

  return targets;
}

export function computeInspectionCameras(
  bounds: SceneBoundsSummary,
): Record<'orbit-left' | 'orbit-right' | 'eye-level' | 'closeup', CameraPose> {
  const hero = bounds.hero;
  const cx = hero.center[0];
  const cy = hero.center[1];
  const cz = hero.center[2];
  const sx = Math.max(0.5, hero.size[0]);
  const sy = Math.max(0.5, hero.size[1]);
  const sz = Math.max(0.5, hero.size[2]);
  const radius = Math.max(1.2, Math.hypot(sx, sy, sz) * 0.5);

  const camPos = bounds.camera.position;
  const dx = camPos[0] - cx;
  const dy = camPos[1] - cy;
  const dz = camPos[2] - cz;
  const baseHoriz = Math.max(radius * 1.45, Math.hypot(dx, dz));
  const baseAzimuth = Math.atan2(dx, dz);
  const baseElevOffset = Math.max(0.35, dy);

  const orbitAtAngle = (deltaDeg: number): CameraPose => {
    const az = baseAzimuth + (deltaDeg * Math.PI) / 180;
    return {
      position: [
        round3(cx + Math.sin(az) * baseHoriz),
        round3(Math.max(hero.min[1] + 0.85, cy + baseElevOffset)),
        round3(cz + Math.cos(az) * baseHoriz),
      ],
      target: [round3(cx), round3(cy), round3(cz)],
    };
  };

  // Human eye-level walkthrough vantage standing cleanly outside hero front
  const eyeDist = Math.max(radius * 1.35, baseHoriz * 0.88);
  const eyeY = hero.min[1] + 1.65;
  const eyePos: [number, number, number] = [
    round3(cx + Math.sin(baseAzimuth) * eyeDist),
    round3(eyeY),
    round3(cz + Math.cos(baseAzimuth) * eyeDist),
  ];
  const eyeTarget: [number, number, number] = [
    round3(cx),
    round3(Math.max(eyeY + 0.15, hero.min[1] + sy * 0.48)),
    round3(cz),
  ];

  // Macro close-up at ~45% distance to expose seams, normals, and material fidelity
  const closeDist = Math.max(1.4, Math.min(baseHoriz * 0.45, radius * 1.35));
  const closeAz = baseAzimuth + 0.28;
  const closePos: [number, number, number] = [
    round3(cx + Math.sin(closeAz) * closeDist),
    round3(hero.min[1] + Math.max(0.7, sy * 0.52)),
    round3(cz + Math.cos(closeAz) * closeDist),
  ];
  const closeTarget: [number, number, number] = [
    round3(cx),
    round3(hero.min[1] + sy * 0.44),
    round3(cz),
  ];

  return {
    'orbit-left': orbitAtAngle(-42),
    'orbit-right': orbitAtAngle(42),
    'eye-level': { position: eyePos, target: eyeTarget },
    closeup: { position: closePos, target: closeTarget },
  };
}

function makeBadgeOverlaySvg(label: string, width: number, height: number): Buffer {
  const safeLabel = label.replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="0" y="0" width="${width}" height="32" fill="rgba(10,12,16,0.9)" />
    <text x="12" y="21" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="13" font-weight="700" letter-spacing="1.2" fill="#f8fafc">${safeLabel}</text>
  </svg>`;
  return Buffer.from(svg);
}

/**
 * Generates a matched two-column side-by-side comparison PNG (`HERO RENDER` left,
 * `REFERENCE` right) using `sharp` so vision critics can inspect proportions,
 * palette, and hallucinated/missing details directly.
 */
export async function composeSideBySideCompare(
  heroPngPath: string,
  refImagePath: string,
  outPath: string,
  panelW = 800,
  panelH = 600,
): Promise<{ path: string; width: number; height: number; bytes: number }> {
  const barH = 32;
  const imgH = panelH - barH;

  const [heroBuf, refBuf] = await Promise.all([
    sharp(heroPngPath)
      .resize(panelW, imgH, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer(),
    sharp(refImagePath)
      .resize(panelW, imgH, { fit: 'contain', background: { r: 11, g: 13, b: 18, alpha: 1 } })
      .png()
      .toBuffer(),
  ]);

  const totalW = panelW * 2;
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await sharp({
    create: {
      width: totalW,
      height: panelH,
      channels: 4,
      background: { r: 11, g: 13, b: 18, alpha: 1 },
    },
  })
    .composite([
      { input: makeBadgeOverlaySvg('HERO RENDER', panelW, barH), left: 0, top: 0 },
      { input: makeBadgeOverlaySvg('REFERENCE', panelW, barH), left: panelW, top: 0 },
      { input: heroBuf, left: 0, top: barH },
      { input: refBuf, left: panelW, top: barH },
    ])
    .png()
    .toFile(outPath);

  const stat = await fs.stat(outPath);
  return { path: outPath, width: totalW, height: panelH, bytes: stat.size };
}

export async function inspectScene(options: InspectOptions): Promise<InspectResult> {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const perfDpr = Math.max(1, Math.min(3, options.perfDpr ?? 2));
  const baseOutDir = path.resolve(options.outDir ?? '.stageblock/inspect');
  const runStamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = options.preserveRuns
    ? path.join(baseOutDir, `run-${runStamp}-${crypto.randomBytes(2).toString('hex')}`)
    : baseOutDir;
  const views = options.views && options.views.length > 0 ? options.views : [...DEFAULT_INSPECT_VIEWS];
  const waitMs = Math.max(0, options.waitMs ?? 1500);
  const autoZoomDefects = options.autoZoomDefects !== false;
  const reuseSession = Boolean(options.reuseSession);
  const wantMotionStrip = Boolean(options.motionStrip);
  const motionFrameCount = Math.max(2, Math.min(16, Math.round(options.motionFrames ?? 8)));
  const wantContactSheet = Boolean(options.contactSheet || options.refsDir || wantMotionStrip);

  if (options.refImagePath) {
    await fs.stat(path.resolve(options.refImagePath));
  }

  let blueprintSpec: unknown;
  if (options.blueprintPath) {
    const resolvedBlueprint = path.resolve(options.blueprintPath);
    const rawBlueprint = await fs.readFile(resolvedBlueprint, 'utf8');
    blueprintSpec = JSON.parse(rawBlueprint);
  }

  await fs.mkdir(outDir, { recursive: true });

  // Open or acquire warm CDP session at Retina perfDpr so live rAF audit measures realistic desktop Retina GPU load
  let lease: WarmSessionLease | null = null;
  let session: CdpSessionAdapter;
  let reusedSessionFlag = false;

  if (reuseSession) {
    lease = await acquireWarmSession({
      url: options.url,
      width,
      height,
      perfDpr,
      chromePath: options.chromePath,
      reuse: true,
    });
    session = lease.session;
    reusedSessionFlag = lease.reused;
  } else {
    session = await openCdpSession(options.url, width, height, options.chromePath, perfDpr);
  }

  const warnings: string[] = [];
  const captures: InspectViewCapture[] = [];
  const defectCaptures: InspectDefectCapture[] = [];
  const motionCaptures: InspectMotionCapture[] = [];
  let auditReport: Record<string, unknown> | null = null;
  let blueprintReport: BlueprintValidationReport | undefined;
  let comparePath: string | undefined;
  let perceptualDiff: PerceptualDiffMetrics | undefined;
  let usedDeterministicStep = false;
  let dprLowered = false;

  try {
    // Wait for window.__stageblock API and settle frames
    const deadline = Date.now() + Math.max(waitMs, 4000);
    let hasApi = false;
    while (Date.now() < deadline) {
      hasApi = await session.evaluate<boolean>(
        'Boolean(window.__stageblock && typeof window.__stageblock.audit === "function")',
      );
      if (hasApi) break;
      await delay(100);
    }

    if (waitMs > 0 && !reusedSessionFlag) {
      await delay(waitMs);
    }

    const capabilities = await session.evaluate<{
      hasRenderFrame: boolean;
      hasSetTimeScale: boolean;
      hasSetView: boolean;
      hasResetView: boolean;
      hasBounds: boolean;
      hasSetLens: boolean;
      hasFindSafeCamera: boolean;
      hasFocusEntity: boolean;
      hasValidateBlueprint: boolean;
    }>(`(() => ({
      hasRenderFrame: Boolean(window.__stageblock && typeof window.__stageblock.renderFrame === 'function'),
      hasSetTimeScale: Boolean(window.__stageblock && typeof window.__stageblock.setTimeScale === 'function'),
      hasSetView: Boolean(window.__stageblock && typeof window.__stageblock.setView === 'function'),
      hasResetView: Boolean(window.__stageblock && typeof window.__stageblock.resetView === 'function'),
      hasBounds: Boolean(window.__stageblock && typeof window.__stageblock.getSceneBounds === 'function'),
      hasSetLens: Boolean(window.__stageblock && typeof window.__stageblock.setLens === 'function'),
      hasFindSafeCamera: Boolean(window.__stageblock && typeof window.__stageblock.findSafeCamera === 'function'),
      hasFocusEntity: Boolean(window.__stageblock && typeof window.__stageblock.focusEntity === 'function'),
      hasValidateBlueprint: Boolean(window.__stageblock && typeof window.__stageblock.validateBlueprint === 'function'),
    }))()`);

    usedDeterministicStep = Boolean(capabilities?.hasRenderFrame);

    const stepAndFlush = async (timeSec = 1.25): Promise<void> => {
      if (capabilities?.hasRenderFrame) {
        await session.evaluate<void>(
          `(() => { window.__stageblock.renderFrame(${timeSec.toFixed(4)}); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))); })()`,
        );
      } else {
        await session.evaluate<void>(
          'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))',
        );
      }
    };

    const captureRawScreenshot = async (
      filePath: string,
      label: string,
    ): Promise<number> => {
      const shot = await session.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });
      const b64 = shot.data as string | undefined;
      if (!b64) {
        throw new Error(`CDP Page.captureScreenshot returned empty data for "${label}"`);
      }
      const pngBuf = Buffer.from(b64, 'base64');
      await fs.writeFile(filePath, pngBuf);
      return pngBuf.length;
    };

    const capturePng = async (view: InspectViewName): Promise<string> => {
      const filePath = path.join(outDir, `${view}.png`);
      const bytes = await captureRawScreenshot(filePath, `view "${view}"`);
      captures.push({
        view,
        path: filePath,
        width,
        height,
        bytes,
      });
      return filePath;
    };

    let cameraRig: Record<'orbit-left' | 'orbit-right' | 'eye-level' | 'closeup', CameraPose> | null =
      null;
    if (capabilities?.hasBounds) {
      const bounds = await session.evaluate<SceneBoundsSummary>(
        'window.__stageblock.getSceneBounds()',
      );
      if (bounds && bounds.hero && bounds.camera) {
        cameraRig = computeInspectionCameras(bounds);
        // Make orbit / eye-level / closeup vantages collider-safe via lens.ts v3 findSafeCamera()
        if (capabilities.hasFindSafeCamera) {
          for (const key of ['orbit-left', 'orbit-right', 'eye-level', 'closeup'] as const) {
            const pose = cameraRig[key];
            try {
              const safePos = await session.evaluate<[number, number, number] | null>(
                `window.__stageblock.findSafeCamera(${JSON.stringify(pose.position)}, ${JSON.stringify(pose.target)})`,
              );
              if (
                Array.isArray(safePos) &&
                safePos.length === 3 &&
                safePos.every((v) => typeof v === 'number' && Number.isFinite(v))
              ) {
                pose.position = [round3(safePos[0]), round3(safePos[1]), round3(safePos[2])];
              }
            } catch {
              // Keep computed pose if findSafeCamera throws
            }
          }
        }
      }
    } else if (views.some((v) => v !== 'hero' && v !== 'sheet' && !DIAGNOSTIC_VIEW_SET.has(v))) {
      warnings.push(
        'window.__stageblock.getSceneBounds() missing; re-sync Stage Kit lens.ts (v0.7.0+) for multi-angle orbit/eye-level/closeup captures.',
      );
    }

    // Run audit() against live Retina rAF stats BEFORE calling deterministic renderFrame() (which pauses rAF)
    if (hasApi) {
      auditReport = await session.evaluate<Record<string, unknown>>(
        'window.__stageblock.audit()',
      );
    } else {
      warnings.push('window.__stageblock.audit() was not found on the page.');
    }

    // Run executable blueprint assertions when --blueprint <path> is supplied
    if (options.blueprintPath) {
      if (capabilities?.hasValidateBlueprint) {
        blueprintReport = await session.evaluate<BlueprintValidationReport>(
          `window.__stageblock.validateBlueprint(${JSON.stringify(blueprintSpec)})`,
        );
      } else {
        warnings.push(
          'window.__stageblock.validateBlueprint() missing; re-sync Stage Kit lens.ts (v3.0+) to validate blueprint specs.',
        );
      }
    }

    // Switch back to 1x DPR for deterministic exact-size PNG screenshots
    if (perfDpr !== 1) {
      await session.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      dprLowered = true;
      await delay(120);
    }
    await stepAndFlush(1.25);

    let heroPngPath: string | undefined;

    for (const view of views) {
      if (view === 'hero') {
        if (capabilities?.hasSetLens) {
          await session.evaluate<void>('window.__stageblock.setLens(null)');
        }
        if (capabilities?.hasResetView) {
          await session.evaluate<void>('window.__stageblock.resetView()');
        }
        await stepAndFlush(1.25);
        heroPngPath = await capturePng('hero');
      } else if (view === 'sheet') {
        if (capabilities?.hasResetView) {
          await session.evaluate<void>('window.__stageblock.resetView()');
        }
        if (capabilities?.hasSetLens) {
          await session.evaluate<void>('window.__stageblock.setLens("sheet")');
        } else {
          warnings.push('window.__stageblock.setLens() missing; sheet capture mirrors current view.');
        }
        await stepAndFlush(1.25);
        await capturePng('sheet');
        if (capabilities?.hasSetLens) {
          await session.evaluate<void>('window.__stageblock.setLens(null)');
        }
      } else if (DIAGNOSTIC_VIEW_SET.has(view)) {
        if (capabilities?.hasResetView) {
          await session.evaluate<void>('window.__stageblock.resetView()');
        }
        if (capabilities?.hasSetLens) {
          await session.evaluate<void>(`window.__stageblock.setLens(${JSON.stringify(view)})`);
          await stepAndFlush(1.25);
          await capturePng(view);
          await session.evaluate<void>('window.__stageblock.setLens(null)');
        } else {
          warnings.push(
            `Skipped diagnostic view "${view}" because window.__stageblock.setLens() is unavailable.`,
          );
        }
      } else if (cameraRig && capabilities?.hasSetView) {
        const pose = cameraRig[view as 'orbit-left' | 'orbit-right' | 'eye-level' | 'closeup'];
        if (capabilities?.hasSetLens) {
          await session.evaluate<void>('window.__stageblock.setLens(null)');
        }
        await session.evaluate<void>(
          `window.__stageblock.setView(${JSON.stringify(pose.position)}, ${JSON.stringify(pose.target)})`,
        );
        await stepAndFlush(1.25);
        await capturePng(view);
      } else {
        warnings.push(`Skipped view "${view}" because setView/getSceneBounds is unavailable.`);
      }
    }

    // Auto-zoom close-up captures on up to 3 unique audit defect offenders
    if (autoZoomDefects && auditReport && capabilities?.hasFocusEntity) {
      const offenders = extractAuditDefectEntities(auditReport, 3);
      if (offenders.length > 0) {
        if (capabilities.hasSetLens) {
          await session.evaluate<void>('window.__stageblock.setLens(null)');
        }
        for (let i = 0; i < offenders.length; i++) {
          const offender = offenders[i];
          try {
            const pose = await session.evaluate<CameraPose | null>(
              `window.__stageblock.focusEntity(${JSON.stringify(offender.entity)}, { margin: 1.35 })`,
            );
            if (!pose) continue;
            await stepAndFlush(1.25);
            const slug = slugifyEntity(offender.entity);
            const defectPath = path.join(outDir, `defect-${i + 1}-${slug}.png`);
            const bytes = await captureRawScreenshot(defectPath, `defect "${offender.entity}"`);
            defectCaptures.push({
              entity: offender.entity,
              reason: offender.reason,
              path: defectPath,
              width,
              height,
              bytes,
              camera: pose,
            });
          } catch {
            // Skip defect capture cleanly if focusEntity throws on a removed/unfocusable object
          }
        }
      }
    }

    if (wantMotionStrip) {
      if (capabilities?.hasSetLens) {
        await session.evaluate<void>('window.__stageblock.setLens(null)');
      }
      if (capabilities?.hasResetView) {
        await session.evaluate<void>('window.__stageblock.resetView()');
      }
      if (capabilities?.hasRenderFrame) {
        for (let i = 0; i < motionFrameCount; i++) {
          const t = 1.25 + i * 0.04;
          await stepAndFlush(t);
          const motionPath = path.join(outDir, `motion-${i}.png`);
          const bytes = await captureRawScreenshot(motionPath, `motion-${i}`);
          motionCaptures.push({
            frame: i,
            view: `motion-${i}`,
            path: motionPath,
            width,
            height,
            bytes,
          });
        }
      } else {
        let timeScaleLowered = false;
        try {
          if (capabilities?.hasSetTimeScale) {
            await session.evaluate<void>('window.__stageblock.setTimeScale(0.25)');
            timeScaleLowered = true;
            await delay(350);
          } else {
            warnings.push('Slow-motion strip requested without renderFrame() or setTimeScale(); captured real-time frames.');
          }
          for (let i = 0; i < motionFrameCount; i++) {
            const motionPath = path.join(outDir, `motion-${i}.png`);
            const bytes = await captureRawScreenshot(motionPath, `motion-${i}`);
            motionCaptures.push({
              frame: i,
              view: `motion-${i}`,
              path: motionPath,
              width,
              height,
              bytes,
            });
            if (i < motionFrameCount - 1) await delay(120);
          }
        } finally {
          if (timeScaleLowered) {
            await session.evaluate<void>('window.__stageblock.setTimeScale(1)').catch(() => {});
          }
        }
      }
    }

    if (capabilities?.hasResetView) {
      await session.evaluate<void>('window.__stageblock.resetView()');
    }

    if (options.refImagePath) {
      const heroSrc = heroPngPath ?? path.join(outDir, 'hero.png');
      let canCompare = Boolean(heroPngPath);
      if (!canCompare) {
        try {
          await fs.access(heroSrc);
          canCompare = true;
        } catch {
          warnings.push('Skipped compare.png because "hero" view was not captured.');
        }
      }
      if (canCompare) {
        const cmpOut = path.join(outDir, 'compare.png');
        const cmp = await composePerceptualCompare(
          heroSrc,
          path.resolve(options.refImagePath),
          cmpOut,
        );
        comparePath = cmp.path;
        perceptualDiff = cmp.metrics;
      }
    }
  } finally {
    if (lease) {
      // Restore Retina DPR before returning the warm session to the pool
      if (dprLowered && perfDpr !== 1) {
        await session
          .send('Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: perfDpr,
            mobile: false,
          })
          .catch(() => {});
      }
      await lease.release();
    } else {
      await session.close();
    }
  }

  // Run pure-sharp anti-slop visual checks on non-diagnostic RGB captures
  let visualCheck: VisualCheckSummary | undefined;
  const rgbShotCaptures = captures.filter(
    (c) => c.view !== 'sheet' && !DIAGNOSTIC_VIEW_SET.has(c.view),
  );
  if (rgbShotCaptures.length > 0) {
    const shotSummaries: VisualCheckShotSummary[] = [];
    for (const c of rgbShotCaptures) {
      try {
        const metrics = await analyzeFrameMetrics(c.path);
        shotSummaries.push({ view: c.view, path: c.path, metrics });
      } catch (err) {
        warnings.push(
          `Skipped visualCheck metrics for "${c.view}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const refSummaries: VisualCheckRefSummary[] = [];
    if (options.refsDir) {
      const refEntries = await listReferenceImages(options.refsDir);
      for (const ref of refEntries) {
        try {
          const metrics = await analyzeFrameMetrics(ref.path);
          refSummaries.push({
            name: ref.name,
            path: ref.path,
            ...(ref.shot ? { shot: ref.shot } : {}),
            metrics,
          });
        } catch {
          // Skip unreadable reference image cleanly
        }
      }
    } else if (options.refImagePath) {
      const resolvedRef = path.resolve(options.refImagePath);
      try {
        const metrics = await analyzeFrameMetrics(resolvedRef);
        refSummaries.push({
          name: path.basename(resolvedRef),
          path: resolvedRef,
          metrics,
        });
      } catch {
        // Ignore unreadable single ref
      }
    }

    let motionDiffs: number[] | undefined;
    if (motionCaptures.length > 1) {
      motionDiffs = await computeMotionStripDiffs(motionCaptures.map((m) => m.path));
    }

    const bp =
      blueprintSpec && typeof blueprintSpec === 'object'
        ? (blueprintSpec as Record<string, unknown>)
        : null;
    const bpWorldDna =
      bp && typeof bp.worldDna === 'object' && bp.worldDna !== null
        ? (bp.worldDna as Record<string, unknown>)
        : null;
    const bpArtDir =
      bp && typeof bp.artDirection === 'object' && bp.artDirection !== null
        ? (bp.artDirection as Record<string, unknown>)
        : null;
    const inferredStudio =
      bpWorldDna?.environment === 'studio' ||
      bpArtDir?.id === 'clean-product-studio';

    const evaluated = evaluateVisualSlopFlags({
      shots: shotSummaries,
      references: refSummaries,
      motionDiffs,
      isStudioScene: options.isStudioScene ?? inferredStudio,
      refsRequestedDir: options.refsDir,
    });

    let contactSheetPath: string | undefined;
    if (wantContactSheet && shotSummaries.length > 0) {
      const sheetOut = path.join(outDir, 'contact-sheet.png');
      try {
        const auditPerf =
          auditReport && typeof auditReport.perf === 'object' && auditReport.perf !== null
            ? (auditReport.perf as Record<string, unknown>)
            : null;
        const fpsLabel =
          auditPerf && typeof auditPerf.avgFps === 'number' ? ` · ${auditPerf.avgFps.toFixed(0)} fps` : '';
        await composeContactSheet({
          outPath: sheetOut,
          title: 'Stageblock Visual Check',
          subtitle: `${options.url} · ${width}x${height} · ${session.driver}${fpsLabel}`,
          shots: shotSummaries,
          references: refSummaries,
          motionPaths: motionCaptures.map((m) => m.path),
          motionDiffs,
          hardFlags: evaluated.hardFlags,
          warnFlags: evaluated.warnFlags,
        });
        contactSheetPath = sheetOut;
      } catch (err) {
        warnings.push(
          `Failed to compose contact-sheet.png: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const reportPath = path.join(outDir, 'report.md');
    visualCheck = {
      shots: shotSummaries,
      references: refSummaries,
      referenceAverage: evaluated.referenceAverage,
      ...(motionDiffs ? { motionDiffs } : {}),
      hardFlags: evaluated.hardFlags,
      warnFlags: evaluated.warnFlags,
      ...(contactSheetPath ? { contactSheetPath } : {}),
      reportPath,
    };

    await fs.writeFile(
      reportPath,
      formatVisualCheckMarkdown(visualCheck, {
        url: options.url,
        size: `${width}x${height}`,
        driver: session.driver,
      }),
      'utf8',
    );

    for (const w of evaluated.warnFlags) {
      warnings.push(w);
    }
  }

  const auditPass = auditReport ? Boolean(auditReport.pass) : false;
  const auditWarnings =
    auditReport && Array.isArray(auditReport.warnings)
      ? (auditReport.warnings as string[])
      : [];
  const blueprintFailed = blueprintReport !== undefined && blueprintReport.pass === false;
  const hasErrors = session.consoleErrors.length > 0 || session.pageErrors.length > 0;
  const hasVisualHardFlags = Boolean(visualCheck && visualCheck.hardFlags.length > 0);
  const status: InspectResult['status'] =
    hasErrors || (auditReport !== null && !auditPass) || blueprintFailed || hasVisualHardFlags
      ? 'FAIL'
      : warnings.length > 0 || auditWarnings.length > 0 || auditReport === null
        ? 'WARN'
        : 'OK';

  const result: InspectResult = {
    status,
    url: options.url,
    outDir,
    size: `${width}x${height}`,
    driver: session.driver,
    usedDeterministicStep,
    ...(reuseSession ? { reusedSession: reusedSessionFlag } : {}),
    captures,
    ...(comparePath ? { comparePath } : {}),
    ...(perceptualDiff ? { perceptualDiff } : {}),
    ...(blueprintReport ? { blueprintReport } : {}),
    ...(defectCaptures.length > 0 ? { defectCaptures } : {}),
    audit: auditReport,
    consoleErrors: [...session.consoleErrors],
    pageErrors: [...session.pageErrors],
    rubric: ELITE_CRITIQUE_RUBRIC,
    ...(visualCheck ? { visualCheck } : {}),
    ...(motionCaptures.length > 0 ? { motionCaptures } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  await fs.writeFile(
    path.join(outDir, 'inspection.json'),
    JSON.stringify(result, null, 2) + '\n',
    'utf8',
  );

  return result;
}
