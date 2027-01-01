import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { inspectScene } from './inspect.js';
import { composePerceptualCompare } from './perceptualDiff.js';
import type { PerceptualDiffMetrics } from './types.js';

export interface VerifySceneOptions {
  /** Live HTTP(S) URL of the running Stageblock scene to capture and gate. */
  url?: string;
  /** Optional offline candidate PNG path (alternative to live `url` capture). */
  candidateImage?: string;
  /** Path to golden baseline PNG for visual regression diffing. */
  goldenPath?: string;
  /** When true, writes/updates `goldenPath` with the captured hero PNG and passes if audits pass. */
  updateGolden?: boolean;
  /** When true alongside `updateGolden`, overwrites `goldenPath` even if live audits fail (default `false`). */
  forceGolden?: boolean;
  /** Output directory for captures and diff heatmap (default `.stageblock/verify`). */
  outDir?: string;
  /** Minimum acceptable SSIM `[0..1]` against golden baseline (default `0.92`). */
  minSsim?: number;
  /** Minimum acceptable overall perceptual score `[0..100]` against golden baseline (default `85`). */
  minScore?: number;
  /** Maximum allowed draw calls from `audit().perf.drawCalls` (default `600`). */
  maxDrawCalls?: number;
  /** Maximum allowed render passes from `audit().perf.passes` (default `12`). */
  maxPasses?: number;
  /** Optional `.stageblock/blueprint.json` path to enforce mechanical blueprint checks. */
  blueprintPath?: string;
  /** Viewport size `WxH` (default `'1280x720'`). */
  size?: string;
  /** Optional explicit Chromium binary path. */
  chromePath?: string;
  /** Initial settle wait in ms (default `800`). */
  waitMs?: number;
  /** Optional `.stageblock/refs` directory forwarded to `inspectScene`. */
  refsDir?: string;
  /** When true in live-CDP mode, fail verification if `visualCheck.hardFlags` is non-empty. */
  strictVisual?: boolean;
  /** Suppress bottom-third flatness hard flag for intentional studio cyclorama scenes. */
  isStudioScene?: boolean;
}

export interface VerifyCheckEntry {
  id: string;
  pass: boolean;
  expected: string;
  actual: string;
  message: string;
}

export interface VerifySceneResult {
  status: 'PASS' | 'FAIL';
  pass: boolean;
  mode: 'live-cdp' | 'image-diff';
  outDir: string;
  heroPath?: string;
  goldenPath?: string;
  goldenUpdated?: boolean;
  diffHeatmapPath?: string;
  perceptualMetrics?: PerceptualDiffMetrics;
  checks: VerifyCheckEntry[];
  failures: string[];
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Automated Visual & Audit Regression Gate (`stageblock verify` / MCP `verify_scene`).
 * Combines headless Chrome scene capture, mechanical grounding/overlap/console-error audits,
 * draw-call/pass performance budgets, optional blueprint assertions, and SSIM perceptual diffing
 * against a golden baseline snapshot.
 */
export async function runVerifyScene(opts: VerifySceneOptions): Promise<VerifySceneResult> {
  const outDir = path.resolve(opts.outDir ?? path.join(process.cwd(), '.stageblock', 'verify'));
  await fs.mkdir(outDir, { recursive: true });

  const minSsim = opts.minSsim ?? 0.92;
  const minScore = opts.minScore ?? 85;
  const maxDrawCalls = opts.maxDrawCalls ?? 600;
  const maxPasses = opts.maxPasses ?? 12;

  const checks: VerifyCheckEntry[] = [];
  let heroPath: string | undefined;
  let mode: VerifySceneResult['mode'];

  if (opts.url) {
    mode = 'live-cdp';
    const sizeStr = (opts.size ?? '1280x720').trim().toLowerCase();
    const sizeMatch = /^(\d+)x(\d+)$/.exec(sizeStr);
    if (!sizeMatch) {
      throw new Error(`Invalid --size value "${opts.size}". Expected WxH (e.g. "1280x720").`);
    }
    const width = Math.max(160, Number(sizeMatch[1]));
    const height = Math.max(120, Number(sizeMatch[2]));

    const inspectRes = await inspectScene({
      url: opts.url,
      outDir,
      views: ['hero'],
      width,
      height,
      waitMs: opts.waitMs ?? 1500,
      chromePath: opts.chromePath,
      blueprintPath: opts.blueprintPath,
      refsDir: opts.refsDir,
      autoZoomDefects: false,
      ...(opts.isStudioScene !== undefined ? { isStudioScene: opts.isStudioScene } : {}),
    });

    heroPath = inspectRes.captures.find((c) => c.view === 'hero')?.path;

    const consoleCount = inspectRes.consoleErrors.length;
    checks.push({
      id: 'console-errors',
      pass: consoleCount === 0,
      expected: '0 console errors',
      actual: `${consoleCount} error(s)`,
      message: consoleCount === 0 ? 'Zero console errors' : inspectRes.consoleErrors.slice(0, 3).join('; '),
    });

    const pageErrCount = inspectRes.pageErrors.length;
    checks.push({
      id: 'page-errors',
      pass: pageErrCount === 0,
      expected: '0 uncaught page errors',
      actual: `${pageErrCount} error(s)`,
      message: pageErrCount === 0 ? 'Zero uncaught page errors' : inspectRes.pageErrors.slice(0, 3).join('; '),
    });

    if (inspectRes.audit) {
      const auditObj = inspectRes.audit as Record<string, unknown>;
      const floatingCount = Array.isArray(auditObj.floating) ? auditObj.floating.length : 0;
      checks.push({
        id: 'grounding',
        pass: floatingCount === 0,
        expected: '0 floating entities',
        actual: `${floatingCount} floating`,
        message: floatingCount === 0 ? 'All entities grounded cleanly' : `${floatingCount} floating object(s) detected`,
      });

      const overlapCount = Array.isArray(auditObj.overlaps) ? auditObj.overlaps.length : 0;
      checks.push({
        id: 'overlaps',
        pass: overlapCount === 0,
        expected: '0 unintended overlaps',
        actual: `${overlapCount} overlap(s)`,
        message: overlapCount === 0 ? 'Zero unintended overlaps' : `${overlapCount} overlapping pair(s) detected`,
      });

      const perf = (auditObj.perf && typeof auditObj.perf === 'object' ? auditObj.perf : {}) as Record<string, unknown>;
      const drawCalls = typeof perf.drawCalls === 'number' ? perf.drawCalls : 0;
      checks.push({
        id: 'draw-calls',
        pass: drawCalls <= maxDrawCalls,
        expected: `<= ${maxDrawCalls} draw calls`,
        actual: `${drawCalls} draw calls`,
        message: drawCalls <= maxDrawCalls ? 'Draw calls within budget' : `Draw call budget exceeded (${drawCalls} > ${maxDrawCalls})`,
      });

      const passes = typeof perf.passes === 'number' ? perf.passes : 0;
      checks.push({
        id: 'render-passes',
        pass: passes <= maxPasses,
        expected: `<= ${maxPasses} render passes`,
        actual: `${passes} pass(es)`,
        message: passes <= maxPasses ? 'Render passes within budget' : `Render pass budget exceeded (${passes} > ${maxPasses})`,
      });
    } else {
      checks.push({
        id: 'audit-bridge',
        pass: false,
        expected: 'window.__stageblock.audit() available',
        actual: 'missing',
        message: 'window.__stageblock.audit() did not return an audit report (ensure attachDirectorLens() is active and threw no errors).',
      });
    }

    if (opts.strictVisual) {
      const hardFlags = inspectRes.visualCheck?.hardFlags ?? [];
      checks.push({
        id: 'visual-slop',
        pass: hardFlags.length === 0,
        expected: '0 visual hard flags',
        actual: `${hardFlags.length} hard flag(s)`,
        message:
          hardFlags.length === 0
            ? 'Zero hard anti-slop visual flags'
            : hardFlags.slice(0, 3).join('; '),
      });
    }

    if (opts.blueprintPath) {
      if (inspectRes.blueprintReport) {
        checks.push({
          id: 'blueprint',
          pass: Boolean(inspectRes.blueprintReport.pass),
          expected: 'all blueprint assertions pass',
          actual: inspectRes.blueprintReport.summary,
          message: inspectRes.blueprintReport.summary,
        });
      } else {
        checks.push({
          id: 'blueprint',
          pass: false,
          expected: 'window.__stageblock.validateBlueprint() executed',
          actual: 'unavailable',
          message: `Blueprint "${opts.blueprintPath}" was requested, but window.__stageblock.validateBlueprint() did not return a report.`,
        });
      }
    }
  } else if (opts.candidateImage) {
    mode = 'image-diff';
    heroPath = path.resolve(opts.candidateImage);
    if (!(await pathExists(heroPath))) {
      throw new Error(`Candidate image not found: "${heroPath}".`);
    }
    if (!opts.goldenPath) {
      throw new Error('stageblock verify --candidate <image.png> requires --golden <golden.png>.');
    }
  } else {
    throw new Error('stageblock verify requires either --url <url> or --candidate <image.png>.');
  }

  let goldenPath = opts.goldenPath ? path.resolve(opts.goldenPath) : undefined;
  let goldenUpdated = false;
  let diffHeatmapPath: string | undefined;
  let perceptualMetrics: PerceptualDiffMetrics | undefined;

  if (goldenPath && heroPath) {
    if (opts.updateGolden) {
      const preGoldenAuditsPassed = checks.every((c) => c.pass);
      if (!preGoldenAuditsPassed && !opts.forceGolden) {
        checks.push({
          id: 'golden-baseline',
          pass: false,
          expected: 'pre-golden audits pass before updating baseline',
          actual: 'blocked (audits failed)',
          message: `Refused to overwrite golden baseline at ${goldenPath} because pre-golden checks failed. Fix failures or pass --force-golden.`,
        });
      } else {
        await fs.mkdir(path.dirname(goldenPath), { recursive: true });
        await fs.copyFile(heroPath, goldenPath);
        goldenUpdated = true;
        checks.push({
          id: 'golden-baseline',
          pass: true,
          expected: 'baseline written',
          actual: goldenPath,
          message: `Updated golden baseline at ${goldenPath}`,
        });
      }
    } else if (!(await pathExists(goldenPath))) {
      checks.push({
        id: 'golden-baseline',
        pass: false,
        expected: `golden PNG exists at ${goldenPath}`,
        actual: 'missing',
        message: `Golden baseline "${goldenPath}" not found. Re-run with --update-golden to create it.`,
      });
    } else {
      const diffOut = path.join(outDir, 'verify-diff.png');
      const meta = await sharp(heroPath).metadata();
      const srcW = meta.width ?? 1280;
      const srcH = meta.height ?? 720;
      const panelW = 640;
      const panelH = Math.max(96, Math.round((panelW * srcH) / Math.max(1, srcW)) + 32);
      const cmp = await composePerceptualCompare(heroPath, goldenPath, diffOut, panelW, panelH);
      diffHeatmapPath = cmp.path;
      perceptualMetrics = cmp.metrics;

      checks.push({
        id: 'golden-ssim',
        pass: cmp.metrics.ssim >= minSsim,
        expected: `SSIM >= ${minSsim}`,
        actual: `SSIM ${cmp.metrics.ssim.toFixed(4)}`,
        message:
          cmp.metrics.ssim >= minSsim
            ? `Visual similarity passed (SSIM=${cmp.metrics.ssim.toFixed(4)})`
            : `Visual regression detected: SSIM ${cmp.metrics.ssim.toFixed(4)} < ${minSsim}`,
      });

      checks.push({
        id: 'golden-score',
        pass: cmp.metrics.overallScore >= minScore,
        expected: `overallScore >= ${minScore}`,
        actual: `overallScore ${cmp.metrics.overallScore.toFixed(1)}`,
        message:
          cmp.metrics.overallScore >= minScore
            ? `Perceptual score passed (${cmp.metrics.overallScore.toFixed(1)}/100)`
            : `Perceptual score regression: ${cmp.metrics.overallScore.toFixed(1)} < ${minScore}`,
      });
    }
  }

  const failures = checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.message}`);
  const pass = failures.length === 0;

  return {
    status: pass ? 'PASS' : 'FAIL',
    pass,
    mode,
    outDir,
    heroPath,
    goldenPath,
    ...(goldenUpdated ? { goldenUpdated } : {}),
    ...(diffHeatmapPath ? { diffHeatmapPath } : {}),
    ...(perceptualMetrics ? { perceptualMetrics } : {}),
    checks,
    failures,
  };
}
