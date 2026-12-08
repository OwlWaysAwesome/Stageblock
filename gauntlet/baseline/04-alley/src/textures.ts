import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface EmissiveTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Wet cobbled stone texture set: dark rain-slicked basalt/granite cobblestones
 * with glossy puddle Sheen variations in roughnessMap and crisp bevels in bumpMap.
 */
export function createCobblestoneTextures(repeatX = 2, repeatY = 2): PBRTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;

  const rand = mulberry32(104729);

  // Dark wet mortar / rain-filled joints
  cCtx.fillStyle = '#0e1116';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#141414';
  bCtx.fillRect(0, 0, size, size);
  // Joints hold rainwater -> very low roughness (dark in roughnessMap)
  rCtx.fillStyle = '#181818';
  rCtx.fillRect(0, 0, size, size);

  const rows = 10;
  const rowH = size / rows;

  for (let row = 0; row < rows; row++) {
    const cols = 6 + (row % 2);
    const colW = size / cols;
    const offset = (row % 2) * (colW * 0.45);

    for (let col = -1; col <= cols; col++) {
      const jitterX = (rand() - 0.5) * 6;
      const jitterY = (rand() - 0.5) * 4;
      const x = col * colW + offset + jitterX;
      const y = row * rowH + jitterY;
      const w = colW - 6 - rand() * 4;
      const h = rowH - 6 - rand() * 3;
      const radius = 6 + rand() * 5;

      // Subtle cool wet slate / charcoal variation
      const baseLum = 28 + Math.floor(rand() * 24);
      const blueShift = Math.floor(rand() * 10);
      const warmTint = rand() > 0.72 ? Math.floor(rand() * 7) : 0;
      const r = baseLum + warmTint;
      const g = baseLum + Math.floor(blueShift * 0.4);
      const b = baseLum + blueShift + 4;

      const drawRoundedStone = (ctx: CanvasRenderingContext2D, sx: number, sy: number) => {
        ctx.beginPath();
        ctx.roundRect(sx + 3, sy + 3, w, h, radius);
        ctx.closePath();
      };

      // Wrap-around drawing for seamless tiling
      for (const wrapX of [-size, 0, size]) {
        const sx = x + wrapX;
        if (sx + w < -16 || sx > size + 16) continue;

        // Diffuse stone with crown highlight
        const grad = cCtx.createRadialGradient(
          sx + w * 0.45,
          y + h * 0.42,
          2,
          sx + w * 0.5,
          y + h * 0.5,
          Math.max(w, h) * 0.7
        );
        grad.addColorStop(0, `rgb(${r + 12}, ${g + 12}, ${b + 14})`);
        grad.addColorStop(0.75, `rgb(${r}, ${g}, ${b})`);
        grad.addColorStop(1, `rgb(${Math.max(10, r - 12)}, ${Math.max(10, g - 12)}, ${Math.max(12, b - 10)})`);

        drawRoundedStone(cCtx, sx, y);
        cCtx.fillStyle = grad;
        cCtx.fill();

        // Subtle stone speckle
        cCtx.fillStyle = `rgba(255,255,255,${(rand() * 0.04).toFixed(3)})`;
        cCtx.fillRect(sx + 8, y + 8, w * 0.5, h * 0.35);

        // Bump: domed stone top
        const bGrad = bCtx.createRadialGradient(
          sx + w * 0.5,
          y + h * 0.5,
          2,
          sx + w * 0.5,
          y + h * 0.5,
          Math.max(w, h) * 0.65
        );
        const peak = 185 + Math.floor(rand() * 55);
        bGrad.addColorStop(0, `rgb(${peak},${peak},${peak})`);
        bGrad.addColorStop(0.7, `rgb(${peak - 45},${peak - 45},${peak - 45})`);
        bGrad.addColorStop(1, 'rgb(45,45,45)');
        drawRoundedStone(bCtx, sx, y);
        bCtx.fillStyle = bGrad;
        bCtx.fill();

        // Roughness: wet stones are slick (40-105 out of 255)
        const roughVal = 45 + Math.floor(rand() * 65);
        drawRoundedStone(rCtx, sx, y);
        rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
        rCtx.fill();
      }
    }
  }

  // Glossy damp wet film blotches over the cobbles
  for (let i = 0; i < 18; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const rad = 32 + rand() * 75;
    const rGrad = rCtx.createRadialGradient(px, py, 2, px, py, rad);
    rGrad.addColorStop(0, 'rgba(18,18,18,0.68)');
    rGrad.addColorStop(1, 'rgba(18,18,18,0.0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(0, 0, size, size);
  }

  return {
    map: finalizeTexture(colorCanvas, true, repeatX, repeatY),
    bumpMap: finalizeTexture(bumpCanvas, false, repeatX, repeatY),
    roughnessMap: finalizeTexture(roughCanvas, false, repeatX, repeatY),
  };
}

/**
 * Dark weathered charred-cedar timber planks (yakisugi / rain-darkened wood).
 */
export function createTimberTextures(repeatX = 1, repeatY = 1): PBRTextureSet {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const rand = mulberry32(42071);

  const plankCount = 8;
  const plankW = size / plankCount;

  cCtx.fillStyle = '#130f0d';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#202020';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#909090';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < plankCount; i++) {
    const x = i * plankW;
    const baseR = 30 + Math.floor(rand() * 14);
    const baseG = 22 + Math.floor(rand() * 10);
    const baseB = 18 + Math.floor(rand() * 8);

    cCtx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
    cCtx.fillRect(x + 2, 0, plankW - 4, size);

    const roughBase = 115 + Math.floor(rand() * 55);
    rCtx.fillStyle = `rgb(${roughBase},${roughBase},${roughBase})`;
    rCtx.fillRect(x + 2, 0, plankW - 4, size);

    bCtx.fillStyle = 'rgb(140,140,140)';
    bCtx.fillRect(x + 2, 0, plankW - 4, size);

    // Fine vertical wood grain fibers
    for (let s = 0; s < 36; s++) {
      const gx = x + 3 + rand() * (plankW - 6);
      const gw = 0.8 + rand() * 2.2;
      const dark = rand() > 0.45;
      cCtx.fillStyle = dark
        ? `rgba(8,6,5,${(0.16 + rand() * 0.28).toFixed(3)})`
        : `rgba(80,62,48,${(0.08 + rand() * 0.14).toFixed(3)})`;
      cCtx.fillRect(gx, 0, gw, size);

      bCtx.fillStyle = dark ? 'rgba(65,65,65,0.35)' : 'rgba(205,205,205,0.25)';
      bCtx.fillRect(gx, 0, gw, size);
    }

    // Damp rain streaks darker & glossier near bottom
    const rainGrad = cCtx.createLinearGradient(0, size * 0.55, 0, size);
    rainGrad.addColorStop(0, 'rgba(6,8,12,0)');
    rainGrad.addColorStop(1, 'rgba(6,8,12,0.42)');
    cCtx.fillStyle = rainGrad;
    cCtx.fillRect(x + 2, size * 0.55, plankW - 4, size * 0.45);

    const wetRoughGrad = rCtx.createLinearGradient(0, size * 0.55, 0, size);
    wetRoughGrad.addColorStop(0, 'rgba(35,35,35,0)');
    wetRoughGrad.addColorStop(1, 'rgba(35,35,35,0.65)');
    rCtx.fillStyle = wetRoughGrad;
    rCtx.fillRect(x + 2, size * 0.55, plankW - 4, size * 0.45);

    // Plank seam
    cCtx.fillStyle = '#070505';
    cCtx.fillRect(x, 0, 2.5, size);
    bCtx.fillStyle = '#0c0c0c';
    bCtx.fillRect(x, 0, 3, size);
  }

  return {
    map: finalizeTexture(colorCanvas, true, repeatX, repeatY),
    bumpMap: finalizeTexture(bumpCanvas, false, repeatX, repeatY),
    roughnessMap: finalizeTexture(roughCanvas, false, repeatX, repeatY),
  };
}

/**
 * Curved wet ceramic roof tiles (kawara) for overhanging eaves.
 */
export function createRoofTileTextures(repeatX = 3, repeatY = 2): PBRTextureSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const rand = mulberry32(9913);

  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  cCtx.fillStyle = '#11161f';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#1a1a1a';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#383838';
  rCtx.fillRect(0, 0, size, size);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const y = r * rh;
      const shade = 34 + Math.floor(rand() * 16);

      // Curved flute gradient across each wet slate-blue ceramic tile column
      const cg = cCtx.createLinearGradient(x, y, x + cw, y);
      cg.addColorStop(0, `rgb(${shade - 10},${shade - 4},${shade + 8})`);
      cg.addColorStop(0.45, `rgb(${shade + 18},${shade + 26},${shade + 42})`);
      cg.addColorStop(1, `rgb(${shade - 12},${shade - 6},${shade + 6})`);
      cCtx.fillStyle = cg;
      cCtx.fillRect(x, y + 2, cw - 1, rh - 2);

      // Horizontal overlap shadow
      cCtx.fillStyle = 'rgba(4,6,10,0.65)';
      cCtx.fillRect(x, y, cw, 3);

      // Bump flute
      const bg = bCtx.createLinearGradient(x, y, x + cw, y);
      bg.addColorStop(0, 'rgb(40,40,40)');
      bg.addColorStop(0.5, 'rgb(230,230,230)');
      bg.addColorStop(1, 'rgb(40,40,40)');
      bCtx.fillStyle = bg;
      bCtx.fillRect(x, y + 2, cw, rh - 2);
      bCtx.fillStyle = 'rgb(20,20,20)';
      bCtx.fillRect(x, y, cw, 3);

      // Wet glazed ceramic roughness (slick & glossy)
      const rv = 38 + Math.floor(rand() * 35);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(x, y, cw, rh);
    }
  }

  return {
    map: finalizeTexture(colorCanvas, true, repeatX, repeatY),
    bumpMap: finalizeTexture(bumpCanvas, false, repeatX, repeatY),
    roughnessMap: finalizeTexture(roughCanvas, false, repeatX, repeatY),
  };
}

/**
 * Warm backlit shoji / wooden kumiko lattice storefront windows.
 */
export function createShojiWindowTextures(): EmissiveTextureSet {
  const w = 512;
  const h = 512;
  const colorCanvas = document.createElement('canvas');
  const emissiveCanvas = document.createElement('canvas');
  colorCanvas.width = emissiveCanvas.width = w;
  colorCanvas.height = emissiveCanvas.height = h;

  const cCtx = colorCanvas.getContext('2d')!;
  const eCtx = emissiveCanvas.getContext('2d')!;
  const rand = mulberry32(7331);

  // Warm interior glow gradient (brighter amber-gold in center, warmer orange-amber at edges)
  const bg = eCtx.createRadialGradient(w * 0.5, h * 0.45, 24, w * 0.5, h * 0.5, w * 0.65);
  bg.addColorStop(0, '#ffd894');
  bg.addColorStop(0.5, '#f29f4b');
  bg.addColorStop(1, '#8c4119');
  eCtx.fillStyle = bg;
  eCtx.fillRect(0, 0, w, h);

  // Subtle paper fiber noise & faint interior shelves/bottles silhouette
  for (let i = 0; i < 400; i++) {
    eCtx.fillStyle = `rgba(255, 245, 220, ${(rand() * 0.05).toFixed(3)})`;
    eCtx.fillRect(rand() * w, rand() * h, 10 + rand() * 30, 1.5);
  }

  // Soft interior silhouette (counter & hanging lamp shadow)
  eCtx.fillStyle = 'rgba(42, 18, 8, 0.34)';
  eCtx.fillRect(0, h * 0.72, w, h * 0.28);
  eCtx.fillStyle = 'rgba(55, 22, 10, 0.22)';
  eCtx.fillRect(w * 0.14, h * 0.48, w * 0.16, h * 0.25);
  eCtx.fillRect(w * 0.68, h * 0.42, w * 0.2, h * 0.3);

  // Copy emissive glow to diffuse base
  cCtx.drawImage(emissiveCanvas, 0, 0);

  // Draw crisp dark wooden lattice mullions over BOTH diffuse and emissive (blocking glow on wood)
  const drawLattice = (ctx: CanvasRenderingContext2D, woodColor: string) => {
    ctx.fillStyle = woodColor;
    // Outer frame
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, h - 22, w, 22);
    ctx.fillRect(0, 0, 18, h);
    ctx.fillRect(w - 18, 0, 18, h);
    // Center sliding door stile
    ctx.fillRect(w * 0.5 - 9, 0, 18, h);
    // Lower kick panel (dark solid timber wainscot)
    ctx.fillRect(0, h * 0.74, w, h * 0.26);

    // Fine vertical & horizontal kumiko bars
    const vBars = 8;
    for (let i = 1; i < vBars; i++) {
      const vx = (w / vBars) * i;
      ctx.fillRect(vx - 3.5, 0, 7, h);
    }
    const hBars = 7;
    for (let j = 1; j < hBars; j++) {
      const hy = (h * 0.74 / hBars) * j;
      ctx.fillRect(0, hy - 3.5, w, 7);
    }
  };

  drawLattice(cCtx, '#1c1512');
  drawLattice(eCtx, '#000000');

  return {
    map: finalizeTexture(colorCanvas, true, 1, 1),
    emissiveMap: finalizeTexture(emissiveCanvas, true, 1, 1),
  };
}

/**
 * Ribbed washi paper lantern (chochin) texture set.
 */
export function createLanternTextures(variant: 'amber' | 'vermilion'): EmissiveTextureSet {
  const w = 256;
  const h = 256;
  const colorCanvas = document.createElement('canvas');
  const emissiveCanvas = document.createElement('canvas');
  colorCanvas.width = emissiveCanvas.width = w;
  colorCanvas.height = emissiveCanvas.height = h;

  const cCtx = colorCanvas.getContext('2d')!;
  const eCtx = emissiveCanvas.getContext('2d')!;

  const grad = eCtx.createLinearGradient(0, 0, 0, h);
  if (variant === 'amber') {
    grad.addColorStop(0.0, '#7a3410');
    grad.addColorStop(0.18, '#ff9c38');
    grad.addColorStop(0.5, '#ffe199');
    grad.addColorStop(0.82, '#ff9630');
    grad.addColorStop(1.0, '#6e2c0c');
  } else {
    grad.addColorStop(0.0, '#5a130b');
    grad.addColorStop(0.18, '#e84922');
    grad.addColorStop(0.5, '#ff9947');
    grad.addColorStop(0.82, '#df3f1c');
    grad.addColorStop(1.0, '#4f100a');
  }
  eCtx.fillStyle = grad;
  eCtx.fillRect(0, 0, w, h);

  // Horizontal bamboo ribs
  const ribs = 14;
  for (let i = 1; i < ribs; i++) {
    const ry = (h / ribs) * i;
    eCtx.fillStyle = 'rgba(42, 16, 6, 0.42)';
    eCtx.fillRect(0, ry - 1, w, 2.2);
  }

  // Decorative traditional brush strokes / vertical seal markings on two opposite sides
  for (const cx of [w * 0.25, w * 0.75]) {
    eCtx.strokeStyle = 'rgba(26, 10, 6, 0.75)';
    eCtx.lineWidth = 4.5;
    eCtx.lineCap = 'round';
    // Stylized calligraphic glyph marks
    eCtx.beginPath();
    eCtx.moveTo(cx - 12, h * 0.34);
    eCtx.lineTo(cx + 12, h * 0.34);
    eCtx.moveTo(cx, h * 0.28);
    eCtx.lineTo(cx, h * 0.56);
    eCtx.moveTo(cx - 11, h * 0.46);
    eCtx.lineTo(cx + 11, h * 0.46);
    eCtx.moveTo(cx - 9, h * 0.56);
    eCtx.lineTo(cx + 9, h * 0.56);
    // Lower brush diamond
    eCtx.moveTo(cx, h * 0.63);
    eCtx.lineTo(cx - 10, h * 0.72);
    eCtx.moveTo(cx, h * 0.63);
    eCtx.lineTo(cx + 10, h * 0.72);
    eCtx.stroke();
  }

  // Dark lacquered collar bands at top and bottom
  eCtx.fillStyle = '#0e0a09';
  eCtx.fillRect(0, 0, w, h * 0.08);
  eCtx.fillRect(0, h * 0.92, w, h * 0.08);

  cCtx.drawImage(emissiveCanvas, 0, 0);

  return {
    map: finalizeTexture(colorCanvas, true, 1, 1),
    emissiveMap: finalizeTexture(emissiveCanvas, true, 1, 1),
  };
}

/**
 * Split cloth noren curtain texture with subtle linen weave and minimalist crest.
 */
export function createNorenTexture(baseColor: string, crestIndex: number): THREE.CanvasTexture {
  const w = 128;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, w, h);

  // Subtle fabric weave
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 0; y < h; y += 3) {
    ctx.fillRect(0, y, w, 1);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let x = 0; x < w; x += 4) {
    ctx.fillRect(x, 0, 1, h);
  }

  // Rain-damp bottom darkening
  const damp = ctx.createLinearGradient(0, h * 0.7, 0, h);
  damp.addColorStop(0, 'rgba(0,0,0,0)');
  damp.addColorStop(1, 'rgba(0,0,0,0.38)');
  ctx.fillStyle = damp;
  ctx.fillRect(0, h * 0.7, w, h * 0.3);

  // White minimalist geometric mon crest
  ctx.strokeStyle = 'rgba(235, 226, 208, 0.82)';
  ctx.lineWidth = 4;
  const cx = w * 0.5;
  const cy = h * 0.52;

  ctx.beginPath();
  if (crestIndex % 3 === 0) {
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.moveTo(cx - 14, cy);
    ctx.lineTo(cx + 14, cy);
    ctx.moveTo(cx, cy - 14);
    ctx.lineTo(cx, cy + 14);
  } else if (crestIndex % 3 === 1) {
    ctx.arc(cx, cy, 24, 0, Math.PI * 2);
    ctx.moveTo(cx - 12, cy - 10);
    ctx.lineTo(cx + 12, cy - 10);
    ctx.moveTo(cx - 12, cy + 10);
    ctx.lineTo(cx + 12, cy + 10);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 14);
  } else {
    ctx.moveTo(cx, cy - 22);
    ctx.lineTo(cx + 22, cy);
    ctx.lineTo(cx, cy + 22);
    ctx.lineTo(cx - 22, cy);
    ctx.closePath();
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Glowing cyan or magenta neon sign texture for the distant cross-street backdrop.
 */
export function createNeonSignTexture(
  primaryHex: string,
  accentHex: string,
  glyphSeed: number,
  vertical = true
): THREE.CanvasTexture {
  const w = vertical ? 128 : 256;
  const h = vertical ? 384 : 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Dark housing background
  ctx.fillStyle = '#070a12';
  ctx.fillRect(0, 0, w, h);

  // Subtle ambient neon bleed inside box
  const glowGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.6);
  glowGrad.addColorStop(0, primaryHex + '55');
  glowGrad.addColorStop(1, '#070a1200');
  ctx.fillStyle = glowGrad;
  ctx.fillRect(0, 0, w, h);

  // Glowing neon border tube
  ctx.save();
  ctx.shadowColor = primaryHex;
  ctx.shadowBlur = 18;
  ctx.strokeStyle = primaryHex;
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.restore();

  // Stylized glowing neon glyphs
  const count = 4;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < count; i++) {
    const cx = vertical ? w * 0.5 : (w / (count + 1)) * (i + 1);
    const cy = vertical ? (h / (count + 1)) * (i + 1) : h * 0.5;
    const r = vertical ? 24 : 20;
    const col = i === 0 ? accentHex : primaryHex;

    const saved = glyphSeed + i * 31;
    const drawPass = (color: string, width: number, blur: number) => {
      const rLocal = mulberry32(saved);
      const pattern = Math.floor(rLocal() * 4);
      ctx.shadowColor = col;
      ctx.shadowBlur = blur;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      if (pattern === 0) {
        ctx.moveTo(cx - r, cy - r * 0.65);
        ctx.lineTo(cx + r, cy - r * 0.65);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.moveTo(cx - r * 0.75, cy + r * 0.2);
        ctx.lineTo(cx + r * 0.75, cy + r * 0.2);
      } else if (pattern === 1) {
        ctx.rect(cx - r * 0.7, cy - r * 0.7, r * 1.4, r * 1.15);
        ctx.moveTo(cx, cy - r * 0.7);
        ctx.lineTo(cx, cy + r);
      } else if (pattern === 2) {
        ctx.arc(cx, cy - r * 0.1, r * 0.65, 0, Math.PI * 1.65);
        ctx.moveTo(cx - r * 0.8, cy + r * 0.85);
        ctx.lineTo(cx + r * 0.8, cy + r * 0.85);
      } else {
        ctx.moveTo(cx - r * 0.75, cy - r * 0.7);
        ctx.lineTo(cx + r * 0.75, cy - r * 0.7);
        ctx.lineTo(cx - r * 0.35, cy + r * 0.85);
        ctx.moveTo(cx - r * 0.8, cy);
        ctx.lineTo(cx + r * 0.8, cy);
      }
      ctx.stroke();
    };

    drawPass(col, 8, 20);
    drawPass('#ffffff', 2.4, 4);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Smooth radial glow texture for lantern halos, neon atmosphere bloom, and mist wisps.
 */
export function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 0, size * 0.5, size * 0.5, size * 0.5);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 245, 225, 0.72)');
  grad.addColorStop(0.45, 'rgba(255, 220, 180, 0.24)');
  grad.addColorStop(0.78, 'rgba(255, 200, 160, 0.05)');
  grad.addColorStop(1.0, 'rgba(255, 200, 160, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Standing wooden andon lantern-signboard washi paper panel with ink brushwork & red seal.
 */
export function createAndonTexture(): EmissiveTextureSet {
  const w = 256;
  const h = 384;
  const colorCanvas = document.createElement('canvas');
  const emissiveCanvas = document.createElement('canvas');
  colorCanvas.width = emissiveCanvas.width = w;
  colorCanvas.height = emissiveCanvas.height = h;

  const cCtx = colorCanvas.getContext('2d')!;
  const eCtx = emissiveCanvas.getContext('2d')!;

  // Warm radial lantern-bulb interior glow gradient
  const grad = eCtx.createRadialGradient(w * 0.5, h * 0.45, 16, w * 0.5, h * 0.5, h * 0.58);
  grad.addColorStop(0.0, '#fff0c4');
  grad.addColorStop(0.42, '#ffb659');
  grad.addColorStop(0.85, '#c96722');
  grad.addColorStop(1.0, '#783412');
  eCtx.fillStyle = grad;
  eCtx.fillRect(0, 0, w, h);

  // Subtle horizontal washi paper fibers
  eCtx.fillStyle = 'rgba(255, 250, 235, 0.08)';
  for (let y = 8; y < h; y += 9) {
    eCtx.fillRect(10, y, w - 20, 1.5);
  }

  // Stylized bold black ink vertical calligraphy strokes
  eCtx.strokeStyle = '#180d08';
  eCtx.lineCap = 'round';
  eCtx.lineJoin = 'round';
  eCtx.lineWidth = 9;
  const cx = w * 0.5;
  eCtx.beginPath();
  // Top glyph
  eCtx.moveTo(cx - 28, h * 0.22);
  eCtx.lineTo(cx + 28, h * 0.22);
  eCtx.moveTo(cx, h * 0.16);
  eCtx.lineTo(cx, h * 0.36);
  eCtx.moveTo(cx - 20, h * 0.31);
  eCtx.lineTo(cx + 22, h * 0.31);
  // Middle glyph
  eCtx.moveTo(cx - 26, h * 0.46);
  eCtx.lineTo(cx + 26, h * 0.46);
  eCtx.moveTo(cx - 18, h * 0.46);
  eCtx.lineTo(cx - 18, h * 0.62);
  eCtx.lineTo(cx + 18, h * 0.62);
  eCtx.lineTo(cx + 18, h * 0.46);
  eCtx.moveTo(cx, h * 0.42);
  eCtx.lineTo(cx, h * 0.66);
  // Lower brushwork flourish
  eCtx.moveTo(cx - 22, h * 0.74);
  eCtx.lineTo(cx + 22, h * 0.74);
  eCtx.moveTo(cx + 4, h * 0.74);
  eCtx.lineTo(cx - 14, h * 0.85);
  eCtx.stroke();

  // Traditional vermilion hanko seal stamp
  eCtx.fillStyle = '#a82218';
  eCtx.fillRect(w * 0.72, h * 0.74, 24, 24);
  eCtx.strokeStyle = '#ffcf91';
  eCtx.lineWidth = 2;
  eCtx.strokeRect(w * 0.72 + 4, h * 0.74 + 4, 16, 16);

  // Copy to diffuse
  cCtx.drawImage(emissiveCanvas, 0, 0);

  // Dark wooden border mullions
  const drawBorder = (ctx: CanvasRenderingContext2D, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(0, 0, w, 14);
    ctx.fillRect(0, h - 14, w, 14);
    ctx.fillRect(0, 0, 14, h);
    ctx.fillRect(w - 14, 0, 14, h);
    ctx.fillRect(0, h * 0.12, w, 5);
    ctx.fillRect(0, h * 0.88, w, 5);
  };
  drawBorder(cCtx, '#1c1410');
  drawBorder(eCtx, '#000000');

  return {
    map: finalizeTexture(colorCanvas, true, 1, 1),
    emissiveMap: finalizeTexture(emissiveCanvas, true, 1, 1),
  };
}
