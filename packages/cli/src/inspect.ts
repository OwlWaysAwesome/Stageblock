import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { delay, openCdpSession } from './cdp.js';
import { parseVideoSize } from './record.js';
import type { InspectResult, InspectViewCapture, InspectViewName } from './types.js';

export const DEFAULT_INSPECT_VIEWS: readonly InspectViewName[] = [
  'hero',
  'orbit-left',
  'orbit-right',
  'eye-level',
  'closeup',
  'sheet',
] as const;

const VALID_INSPECT_VIEWS = new Set<InspectViewName>(DEFAULT_INSPECT_VIEWS);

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
        `Invalid inspect view "${part}". Expected one of: ${DEFAULT_INSPECT_VIEWS.join(', ')}`,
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
  const size = options.width && options.height
    ? { width: options.width, height: options.height }
    : parseVideoSize(undefined);
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const perfDpr = Math.max(1, Math.min(3, options.perfDpr ?? 2));
  const outDir = path.resolve(options.outDir ?? '.stageblock/inspect');
  const views = options.views && options.views.length > 0 ? options.views : [...DEFAULT_INSPECT_VIEWS];
  const waitMs = Math.max(0, options.waitMs ?? 1500);

  if (options.refImagePath) {
    await fs.stat(path.resolve(options.refImagePath));
  }
  await fs.mkdir(outDir, { recursive: true });

  // Open session at Retina perfDpr so live rAF audit measures realistic desktop Retina GPU load
  const session = await openCdpSession(options.url, width, height, options.chromePath, perfDpr);
  const warnings: string[] = [];
  const captures: InspectViewCapture[] = [];
  let auditReport: Record<string, unknown> | null = null;
  let comparePath: string | undefined;
  let usedDeterministicStep = false;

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

    if (waitMs > 0) {
      await delay(waitMs);
    }

    const capabilities = await session.evaluate<{
      hasRenderFrame: boolean;
      hasSetView: boolean;
      hasResetView: boolean;
      hasBounds: boolean;
      hasSetLens: boolean;
    }>(`(() => ({
      hasRenderFrame: Boolean(window.__stageblock && typeof window.__stageblock.renderFrame === 'function'),
      hasSetView: Boolean(window.__stageblock && typeof window.__stageblock.setView === 'function'),
      hasResetView: Boolean(window.__stageblock && typeof window.__stageblock.resetView === 'function'),
      hasBounds: Boolean(window.__stageblock && typeof window.__stageblock.getSceneBounds === 'function'),
      hasSetLens: Boolean(window.__stageblock && typeof window.__stageblock.setLens === 'function'),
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

    const capturePng = async (view: InspectViewName): Promise<string> => {
      const shot = await session.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });
      const b64 = shot.data as string | undefined;
      if (!b64) {
        throw new Error(`CDP Page.captureScreenshot returned empty data for view "${view}"`);
      }
      const pngBuf = Buffer.from(b64, 'base64');
      const filePath = path.join(outDir, `${view}.png`);
      await fs.writeFile(filePath, pngBuf);
      captures.push({
        view,
        path: filePath,
        width,
        height,
        bytes: pngBuf.length,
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
      }
    } else if (views.some((v) => v !== 'hero' && v !== 'sheet')) {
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

    // Switch back to 1x DPR for deterministic exact-size PNG screenshots
    if (perfDpr !== 1) {
      await session.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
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
      } else if (cameraRig && capabilities?.hasSetView) {
        const pose = cameraRig[view];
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
        await composeSideBySideCompare(heroSrc, path.resolve(options.refImagePath), cmpOut);
        comparePath = cmpOut;
      }
    }
  } finally {
    await session.close();
  }

  const auditPass = auditReport ? Boolean(auditReport.pass) : false;
  const auditWarnings =
    auditReport && Array.isArray(auditReport.warnings)
      ? (auditReport.warnings as string[])
      : [];
  const hasErrors = session.consoleErrors.length > 0 || session.pageErrors.length > 0;
  const status: InspectResult['status'] =
    hasErrors || (auditReport !== null && !auditPass)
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
    captures,
    ...(comparePath ? { comparePath } : {}),
    audit: auditReport,
    consoleErrors: session.consoleErrors,
    pageErrors: session.pageErrors,
    rubric: ELITE_CRITIQUE_RUBRIC,
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  await fs.writeFile(
    path.join(outDir, 'inspection.json'),
    JSON.stringify(result, null, 2) + '\n',
    'utf8',
  );

  return result;
}
