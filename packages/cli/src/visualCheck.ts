import fs from 'node:fs/promises';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import type {
  VisualCheckRefSummary,
  VisualCheckShotSummary,
  VisualCheckSummary,
  VisualFrameMetrics,
} from './types.js';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;

function roundNum(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function escapeXml(raw: string): string {
  return String(raw).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

function truncateText(raw: string, maxChars: number): string {
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * Computes fast perceptual anti-slop metrics for an image using `sharp` (no browser required).
 */
export async function analyzeFrameMetrics(imagePath: string): Promise<VisualFrameMetrics> {
  const { data, info } = await sharp(imagePath)
    .rotate()
    .resize({ width: 480, withoutEnlargement: true })
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const n = w * h;
  if (n === 0) {
    return {
      width: 0,
      height: 0,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      clippedPct: 0,
      crushedPct: 0,
      greenPct: 0,
      greenHueSpread: null,
      greenLightSpread: null,
      topVsBottom: 0,
      bottomFlatness: 0,
      bottomLikeSky: false,
    };
  }

  let sumL = 0;
  let sumL2 = 0;
  let sumS = 0;
  let clipCount = 0;
  let crushCount = 0;

  const thirdH = Math.max(1, Math.floor(h / 3));
  const bottomStartY = h - thirdH;
  let topR = 0;
  let topG = 0;
  let topB = 0;
  let topL = 0;
  let topCount = 0;
  let botR = 0;
  let botG = 0;
  let botB = 0;
  let botL = 0;
  let botL2 = 0;
  let botCount = 0;

  const greenHues: number[] = [];
  const greenLs: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * info.channels;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const delta = mx - mn;
      const s = mx === 0 ? 0 : delta / mx;
      let hue = 0;
      if (delta !== 0) {
        if (mx === r) hue = ((g - b) / delta) % 6;
        else if (mx === g) hue = (b - r) / delta + 2;
        else hue = (r - g) / delta + 4;
        hue *= 60;
        if (hue < 0) hue += 360;
      }

      sumL += L;
      sumL2 += L * L;
      sumS += s;
      if (L > 0.985) clipCount++;
      if (L < 0.02) crushCount++;

      if (hue >= 65 && hue <= 165 && s > 0.2 && mx > 0.1) {
        greenHues.push(hue);
        greenLs.push(L);
      }

      if (y < thirdH) {
        topR += r;
        topG += g;
        topB += b;
        topL += L;
        topCount++;
      } else if (y >= bottomStartY) {
        botR += r;
        botG += g;
        botB += b;
        botL += L;
        botL2 += L * L;
        botCount++;
      }
    }
  }

  const meanL = sumL / n;
  const stdL = Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL));

  let greenHueSpread: number | null = null;
  let greenLightSpread: number | null = null;
  if (greenHues.length > n * 0.05) {
    const mH = greenHues.reduce((a, v) => a + v, 0) / greenHues.length;
    const mGL = greenLs.reduce((a, v) => a + v, 0) / greenLs.length;
    greenHueSpread = roundNum(
      Math.sqrt(greenHues.reduce((a, v) => a + (v - mH) ** 2, 0) / greenHues.length),
      1,
    );
    greenLightSpread = roundNum(
      Math.sqrt(greenLs.reduce((a, v) => a + (v - mGL) ** 2, 0) / greenLs.length),
      3,
    );
  }

  const meanTopL = topCount > 0 ? topL / topCount : meanL;
  const meanBotL = botCount > 0 ? botL / botCount : meanL;
  const botStd = botCount > 0 ? Math.sqrt(Math.max(0, botL2 / botCount - meanBotL * meanBotL)) : 0;

  let bottomLikeSky = false;
  if (topCount > 0 && botCount > 0 && botStd < 0.025) {
    const dr = topR / topCount - botR / botCount;
    const dg = topG / topCount - botG / botCount;
    const db = topB / topCount - botB / botCount;
    bottomLikeSky = Math.hypot(dr, dg, db) < 0.08;
  }

  return {
    width: w,
    height: h,
    brightness: roundNum(meanL, 3),
    contrast: roundNum(stdL, 3),
    saturation: roundNum(sumS / n, 3),
    clippedPct: roundNum((clipCount / n) * 100, 2),
    crushedPct: roundNum((crushCount / n) * 100, 2),
    greenPct: roundNum((greenHues.length / n) * 100, 1),
    greenHueSpread,
    greenLightSpread,
    topVsBottom: roundNum(meanTopL - meanBotL, 3),
    bottomFlatness: roundNum(botStd, 4),
    bottomLikeSky,
  };
}

/**
 * Discovers reference images both directly inside `refDir` and one subfolder level
 * deep (`refDir/<shot>/*`), matching `stageblock fetch-refs` output layout.
 */
export async function listReferenceImages(
  refDir: string,
): Promise<Array<{ name: string; path: string; shot?: string }>> {
  const resolved = path.resolve(refDir);
  let entries;
  try {
    entries = await fs.readdir(resolved, { withFileTypes: true });
  } catch {
    return [];
  }

  const found: Array<{ name: string; path: string; shot?: string }> = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(resolved, entry.name);
    if (entry.isFile() && IMAGE_EXT_RE.test(entry.name)) {
      found.push({ name: entry.name, path: full });
    } else if (entry.isDirectory()) {
      let subEntries;
      try {
        subEntries = await fs.readdir(full, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const sub of subEntries) {
        if (sub.name.startsWith('.')) continue;
        if (sub.isFile() && IMAGE_EXT_RE.test(sub.name)) {
          found.push({
            name: `${entry.name}/${sub.name}`,
            path: path.join(full, sub.name),
            shot: entry.name,
          });
        }
      }
    }
  }

  found.sort((a, b) => a.name.localeCompare(b.name));
  return found;
}

/**
 * Computes consecutive mean absolute green-channel differences (normalized `[0..1]`)
 * across a slow-motion strip to verify animation is visibly running.
 */
export async function computeMotionStripDiffs(framePaths: string[]): Promise<number[]> {
  if (framePaths.length < 2) return [];
  const w = 240;
  const h = 135;
  const buffers: Buffer[] = [];
  for (const fp of framePaths) {
    const buf = await sharp(fp)
      .resize(w, h, { fit: 'fill' })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer();
    buffers.push(buf);
  }

  const diffs: number[] = [];
  const pixelCount = w * h;
  for (let k = 1; k < buffers.length; k++) {
    const a = buffers[k - 1];
    const b = buffers[k];
    let sum = 0;
    for (let i = 1; i < a.length; i += 3) {
      sum += Math.abs(b[i] - a[i]);
    }
    diffs.push(roundNum(sum / pixelCount / 255, 4));
  }
  return diffs;
}

export interface EvaluateVisualSlopInput {
  shots: VisualCheckShotSummary[];
  references: VisualCheckRefSummary[];
  motionDiffs?: number[];
  isStudioScene?: boolean;
  refsRequestedDir?: string;
}

function computeReferenceAverage(
  refs: VisualCheckRefSummary[],
): VisualCheckSummary['referenceAverage'] {
  if (refs.length === 0) return null;
  return {
    brightness: roundNum(
      refs.reduce((acc, r) => acc + r.metrics.brightness, 0) / refs.length,
      3,
    ),
    contrast: roundNum(
      refs.reduce((acc, r) => acc + r.metrics.contrast, 0) / refs.length,
      3,
    ),
    saturation: roundNum(
      refs.reduce((acc, r) => acc + r.metrics.saturation, 0) / refs.length,
      3,
    ),
  };
}

export function evaluateVisualSlopFlags(input: EvaluateVisualSlopInput): {
  referenceAverage: VisualCheckSummary['referenceAverage'];
  hardFlags: string[];
  warnFlags: string[];
} {
  const { shots, references, motionDiffs, isStudioScene = false, refsRequestedDir } = input;
  const hardFlags: string[] = [];
  const warnFlags: string[] = [];

  const referenceAverage = computeReferenceAverage(references);

  for (const shot of shots) {
    const m = shot.metrics;
    const tag = `[${shot.view}]`;
    if (m.contrast < 0.025) {
      hardFlags.push(`${tag} Frame is almost one flat color (contrast ${m.contrast}). Blank or broken render.`);
      continue;
    }
    if (!isStudioScene && m.bottomFlatness < 0.012) {
      if (m.bottomLikeSky) {
        hardFlags.push(
          `${tag} Bottom third of the frame is empty and matches the sky (flatness ${m.bottomFlatness}). Camera may be under the terrain or ground is missing.`,
        );
      } else {
        hardFlags.push(
          `${tag} Bottom third of the frame is flat/untextured (flatness ${m.bottomFlatness}). Check foreground grounding and surface detail near camera.`,
        );
      }
    }
    if (m.contrast < 0.09) {
      warnFlags.push(`${tag} Low contrast (${m.contrast}). Lighting may be flat with no clear key/sun direction.`);
    }
    if (m.clippedPct > 6) {
      warnFlags.push(`${tag} ${m.clippedPct}% of pixels are blown-out white. Lower exposure or bloom.`);
    }
    if (m.crushedPct > 12) {
      warnFlags.push(`${tag} ${m.crushedPct}% of pixels are near black. Shadows may be crushed (raise sky/bounce fill).`);
    }
    if (
      m.greenPct > 15 &&
      m.greenHueSpread !== null &&
      m.greenHueSpread < 9 &&
      m.greenLightSpread !== null &&
      m.greenLightSpread < 0.07
    ) {
      warnFlags.push(
        `${tag} Foliage is one uniform green (hue spread ${m.greenHueSpread}°, light spread ${m.greenLightSpread}). Vary hue and brightness per plant and root-to-tip.`,
      );
    }
    if (m.saturation > 0.68) {
      warnFlags.push(`${tag} Very high saturation (${m.saturation}). Real scenes rarely push this hot outside neon.`);
    }
    const shotView = shot.view.toLowerCase();
    let matchedRefs = references.filter((r) => r.shot?.toLowerCase() === shotView);
    if (matchedRefs.length === 0 && shotView === 'hero') {
      matchedRefs = references.filter((r) => {
        const rs = r.shot?.toLowerCase();
        return rs === 'hero' || rs === 'overview';
      });
    }
    const useShotAverage = matchedRefs.length > 0;
    const compareAvg = useShotAverage ? computeReferenceAverage(matchedRefs) : referenceAverage;
    const refLabel = useShotAverage ? `reference average (${shot.view})` : 'reference average';

    if (compareAvg) {
      const db = m.brightness - compareAvg.brightness;
      const dc = m.contrast - compareAvg.contrast;
      const ds = m.saturation - compareAvg.saturation;
      if (Math.abs(db) > 0.12) {
        warnFlags.push(
          `${tag} ${db > 0 ? 'Brighter' : 'Darker'} than ${refLabel} (${m.brightness} vs ${compareAvg.brightness}).`,
        );
      }
      if (dc < -0.05) {
        warnFlags.push(
          `${tag} Flatter than ${refLabel} (contrast ${m.contrast} vs ${compareAvg.contrast}).`,
        );
      }
      if (Math.abs(ds) > 0.15) {
        warnFlags.push(
          `${tag} ${ds > 0 ? 'More' : 'Less'} saturated than ${refLabel} (${m.saturation} vs ${compareAvg.saturation}).`,
        );
      }
    }
  }

  if (refsRequestedDir && references.length === 0) {
    warnFlags.push(`No reference images found in "${refsRequestedDir}". Run "stageblock fetch-refs --from-blueprint .stageblock/blueprint.json".`);
  }

  if (motionDiffs && motionDiffs.length > 0) {
    const frozenCount = motionDiffs.filter((d) => d < 0.0008).length;
    if (frozenCount >= motionDiffs.length - 1) {
      warnFlags.push(
        'Slow-motion strip barely changes across frames. Ensure animation ticks with dt / setTimeScale or renderFrame(t).',
      );
    }
  }

  return { referenceAverage, hardFlags, warnFlags };
}

export interface ComposeContactSheetOptions {
  outPath: string;
  title?: string;
  subtitle?: string;
  shots: VisualCheckShotSummary[];
  references: VisualCheckRefSummary[];
  motionPaths?: string[];
  motionDiffs?: number[];
  hardFlags: string[];
  warnFlags: string[];
}

function makeSvgOverlay(width: number, height: number, body: string): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
  return Buffer.from(svg, 'utf8');
}

function metricCaption(m: VisualFrameMetrics): string {
  const gNote = m.greenPct > 15 && m.greenHueSpread !== null ? ` · gΔ ${m.greenHueSpread}°` : '';
  return `bright ${m.brightness} · contrast ${m.contrast} · sat ${m.saturation}${gNote}`;
}

/**
 * Renders a unified dark-mode `contact-sheet.png` using pure `sharp` + XML-escaped SVG
 * overlays: header status/flags banner, captured shots grid, reference photos grid, and
 * an optional 8-frame `0.25x` slow-motion strip.
 */
export async function composeContactSheet(
  opts: ComposeContactSheetOptions,
): Promise<{ path: string; width: number; height: number; bytes: number }> {
  const pad = 28;
  const gap = 16;
  const cols = 3;
  const tileW = 400;
  const tileH = 225;
  const capH = 30;
  const cellH = tileH + capH;
  const sheetW = pad * 2 + cols * tileW + (cols - 1) * gap;

  const shownRefs = opts.references.slice(0, 12);
  const shownMotion = (opts.motionPaths ?? []).slice(0, 8);
  const shownFlags = [
    ...opts.hardFlags.slice(0, 6).map((t) => ({ text: `✕ ${t}`, color: '#ff8a7a' })),
    ...opts.warnFlags.slice(0, 8).map((t) => ({ text: `! ${t}`, color: '#f2c46d' })),
  ];
  const flagsExtraCount =
    Math.max(0, opts.hardFlags.length - 6) + Math.max(0, opts.warnFlags.length - 8);
  if (flagsExtraCount > 0) {
    shownFlags.push({ text: `…and ${flagsExtraCount} more flag(s) in report.md`, color: '#9aa2b1' });
  }
  if (shownFlags.length === 0) {
    shownFlags.push({
      text: '✓ No automatic anti-slop flags. Compare each shot visually against references.',
      color: '#8fd19e',
    });
  }

  const headerH = 66;
  const flagBoxH = 24 + shownFlags.length * 20;
  const sectionHeaderH = 34;

  let totalH = pad + headerH + flagBoxH + 16;
  const shotRows = Math.ceil(Math.max(1, opts.shots.length) / cols);
  totalH += sectionHeaderH + shotRows * cellH + Math.max(0, shotRows - 1) * gap + 20;

  let refRows = 0;
  if (shownRefs.length > 0) {
    refRows = Math.ceil(shownRefs.length / cols);
    totalH += sectionHeaderH + refRows * cellH + Math.max(0, refRows - 1) * gap + 20;
  }

  let motionTileW = 0;
  let motionTileH = 0;
  if (shownMotion.length > 0) {
    motionTileW = Math.floor((sheetW - pad * 2 - (shownMotion.length - 1) * 8) / shownMotion.length);
    motionTileH = Math.max(60, Math.round((motionTileW * 9) / 16));
    totalH += sectionHeaderH + motionTileH + 26 + 16;
  }
  totalH += pad;

  const composites: OverlayOptions[] = [];
  const svgParts: string[] = [];

  const title = escapeXml(opts.title ?? 'Stageblock Visual Check');
  const subtitle = escapeXml(
    opts.subtitle ?? `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
  );
  svgParts.push(
    `<text x="${pad}" y="${pad + 26}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="24" font-weight="700" fill="#eef0f5">${title}</text>`,
    `<text x="${pad}" y="${pad + 48}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="13" fill="#9aa2b1">${subtitle}</text>`,
  );

  const flagBoxY = pad + headerH;
  svgParts.push(
    `<rect x="${pad}" y="${flagBoxY}" width="${sheetW - pad * 2}" height="${flagBoxH}" rx="8" fill="#171a21" stroke="#282d39"/>`,
  );
  shownFlags.forEach((f, idx) => {
    const y = flagBoxY + 24 + idx * 20;
    svgParts.push(
      `<text x="${pad + 14}" y="${y}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12" fill="${f.color}">${escapeXml(truncateText(f.text, 145))}</text>`,
    );
  });

  let cursorY = flagBoxY + flagBoxH + 16;

  // Section 1: Captured Shots
  svgParts.push(
    `<text x="${pad}" y="${cursorY + 20}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12" font-weight="700" letter-spacing="1.4" fill="#9aa2b1">CAPTURED VIEWS (${opts.shots.length})</text>`,
  );
  cursorY += sectionHeaderH;

  for (let i = 0; i < opts.shots.length; i++) {
    const shot = opts.shots[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileW + gap);
    const y = cursorY + row * (cellH + gap);

    const tileBuf = await sharp(shot.path)
      .resize(tileW, tileH, { fit: 'cover' })
      .png()
      .toBuffer();
    svgParts.push(
      `<rect x="${x}" y="${y}" width="${tileW}" height="${cellH}" rx="6" fill="#171a21" stroke="#282d39"/>`,
      `<text x="${x + 10}" y="${y + tileH + 19}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" fill="#e6e9f0" font-weight="600">${escapeXml(truncateText(shot.view, 18))}</text>`,
      `<text x="${x + tileW - 10}" y="${y + tileH + 19}" text-anchor="end" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10.5" fill="#9aa2b1">${escapeXml(metricCaption(shot.metrics))}</text>`,
    );
    composites.push({ input: tileBuf, left: x, top: y });
  }
  cursorY += shotRows * cellH + Math.max(0, shotRows - 1) * gap + 20;

  // Section 2: Reference Photos
  if (shownRefs.length > 0) {
    svgParts.push(
      `<text x="${pad}" y="${cursorY + 20}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12" font-weight="700" letter-spacing="1.4" fill="#9aa2b1">REFERENCES (${opts.references.length}${opts.references.length > shownRefs.length ? `, showing ${shownRefs.length}` : ''})</text>`,
    );
    cursorY += sectionHeaderH;

    for (let i = 0; i < shownRefs.length; i++) {
      const ref = shownRefs[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = pad + col * (tileW + gap);
      const y = cursorY + row * (cellH + gap);

      const tileBuf = await sharp(ref.path)
        .rotate()
        .resize(tileW, tileH, { fit: 'cover' })
        .png()
        .toBuffer();
      svgParts.push(
        `<rect x="${x}" y="${y}" width="${tileW}" height="${cellH}" rx="6" fill="#171a21" stroke="#282d39"/>`,
        `<text x="${x + 10}" y="${y + tileH + 19}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" fill="#e6e9f0" font-weight="600">${escapeXml(truncateText(ref.name, 26))}</text>`,
        `<text x="${x + tileW - 10}" y="${y + tileH + 19}" text-anchor="end" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10.5" fill="#9aa2b1">${escapeXml(metricCaption(ref.metrics))}</text>`,
      );
      composites.push({ input: tileBuf, left: x, top: y });
    }
    cursorY += refRows * cellH + Math.max(0, refRows - 1) * gap + 20;
  }

  // Section 3: Slow-Motion Strip
  if (shownMotion.length > 0) {
    const avgDiff =
      opts.motionDiffs && opts.motionDiffs.length > 0
        ? roundNum(opts.motionDiffs.reduce((a, v) => a + v, 0) / opts.motionDiffs.length, 4)
        : null;
    const label = `SLOW MOTION · 0.25X${avgDiff !== null ? ` · AVG FRAME DELTA ${avgDiff}` : ''}`;
    svgParts.push(
      `<text x="${pad}" y="${cursorY + 20}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12" font-weight="700" letter-spacing="1.4" fill="#9aa2b1">${escapeXml(label)}</text>`,
    );
    cursorY += sectionHeaderH;

    for (let i = 0; i < shownMotion.length; i++) {
      const x = pad + i * (motionTileW + 8);
      const y = cursorY;
      const tileBuf = await sharp(shownMotion[i])
        .resize(motionTileW, motionTileH, { fit: 'cover' })
        .png()
        .toBuffer();
      const diffNote = i > 0 && opts.motionDiffs?.[i - 1] !== undefined ? ` Δ${opts.motionDiffs[i - 1]}` : '';
      svgParts.push(
        `<rect x="${x}" y="${y}" width="${motionTileW}" height="${motionTileH + 22}" rx="4" fill="#171a21" stroke="#282d39"/>`,
        `<text x="${x + 6}" y="${y + motionTileH + 15}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10" fill="#b8bfd0">${i + 1}${escapeXml(diffNote)}</text>`,
      );
      composites.push({ input: tileBuf, left: x, top: y });
    }
  }

  // Render SVG layer behind images (for card borders/backgrounds) and a text overlay above?
  // Cards sit cleanly with text below image bounds, so one base SVG layer below all image tiles avoids covering captions.
  const baseOverlay = makeSvgOverlay(sheetW, totalH, svgParts.join(''));
  const allOverlays: OverlayOptions[] = [{ input: baseOverlay, left: 0, top: 0 }, ...composites];

  await fs.mkdir(path.dirname(opts.outPath), { recursive: true });
  const info = await sharp({
    create: {
      width: sheetW,
      height: totalH,
      channels: 4,
      background: { r: 14, g: 16, b: 20, alpha: 1 },
    },
  })
    .composite(allOverlays)
    .png()
    .toFile(opts.outPath);

  return {
    path: opts.outPath,
    width: info.width,
    height: info.height,
    bytes: info.size,
  };
}

/**
 * Formats a concise human/agent-readable `report.md` summarizing visual anti-slop checks.
 */
export function formatVisualCheckMarkdown(summary: VisualCheckSummary, meta: { url: string; size: string; driver?: string }): string {
  const lines: string[] = [
    '# Stageblock Visual Check Report',
    '',
    `- URL: ${meta.url}`,
    `- Size: ${meta.size}${meta.driver ? ` (${meta.driver})` : ''}`,
    `- Views checked: ${summary.shots.map((s) => s.view).join(', ') || 'none'}`,
    `- References loaded: ${summary.references.length}`,
  ];
  if (summary.referenceAverage) {
    lines.push(
      `- Reference average: brightness ${summary.referenceAverage.brightness}, contrast ${summary.referenceAverage.contrast}, saturation ${summary.referenceAverage.saturation}`,
    );
  }
  if (summary.motionDiffs && summary.motionDiffs.length > 0) {
    lines.push(`- Slow-motion frame deltas: ${summary.motionDiffs.join(', ')}`);
  }
  lines.push('', '## Must Fix', '');
  if (summary.hardFlags.length > 0) {
    for (const f of summary.hardFlags) lines.push(`- ✕ ${f}`);
  } else {
    lines.push('- Nothing.');
  }
  lines.push('', '## Look At These', '');
  if (summary.warnFlags.length > 0) {
    for (const f of summary.warnFlags) lines.push(`- ! ${f}`);
  } else {
    lines.push('- Nothing flagged.');
  }
  lines.push(
    '',
    '## Next Steps',
    '',
    '1. Fix every **Must Fix** item first.',
    '2. Open `contact-sheet.png` (and `compare.png` if present) side by side with `.stageblock/refs/OBSERVATIONS.md`.',
    '3. Check every shot against the Anti-Slop Checklist in `SKILL.md` (Light, Color, Surfaces, Placement, Motion, Frame).',
    '4. Cap each system at **2 fix rounds** — if it still fails, switch approach or reference instead of looping.',
    '',
  );
  return lines.join('\n');
}
