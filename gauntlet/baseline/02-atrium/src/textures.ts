import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context');
  }
  return [canvas, ctx];
}

// Deterministic hash for repeatable procedural textures
function hash2(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

// Tileable value noise with period (px, py)
function tileableNoise(
  u: number,
  v: number,
  px: number,
  py: number,
  seed: number
): number {
  const x = u * px;
  const y = v * py;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const ix0 = ((x0 % px) + px) % px;
  const iy0 = ((y0 % py) + py) % py;
  const ix1 = (ix0 + 1) % px;
  const iy1 = (iy0 + 1) % py;

  const n00 = hash2(ix0, iy0, seed);
  const n10 = hash2(ix1, iy0, seed);
  const n01 = hash2(ix0, iy1, seed);
  const n11 = hash2(ix1, iy1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileableFbm(
  u: number,
  v: number,
  basePx: number,
  basePy: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    sum += tileableNoise(u, v, px, py, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function configureRepeat(
  tex: THREE.CanvasTexture,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Cast-in-place brutalist architectural concrete with board formwork seams,
 * tie-rod cone holes, aggregate grain, subtle mineral staining, and roughness variation.
 */
export function createConcreteTextures(): PBRTextureSet {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const rows = 4; // 4 horizontal formwork panel courses per tile
  const cols = 2; // 2 vertical formwork panels per tile

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowIdx = Math.floor(v * rows);
    const rowFrac = (v * rows) - rowIdx;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const colIdx = Math.floor(u * cols);
      const colFrac = (u * cols) - colIdx;

      const idx = (y * size + x) * 4;

      // Multi-scale concrete mottling + fine mineral grit + vertical rain/mineral streaking
      const macro = tileableFbm(u, v, 4, 4, 4, 11);
      const mid = tileableFbm(u, v, 12, 12, 3, 27);
      const grit = tileableNoise(u, v, 96, 96, 53);
      const streak = tileableFbm(u, v * 0.25, 16, 4, 3, 89);

      // Slight per-panel batch tone shift (very authentic for architectural cast concrete)
      const panelShift = (hash2(colIdx, rowIdx, 701) - 0.5) * 14;

      // Horizontal & vertical formwork joints
      const hDist = Math.min(rowFrac, 1 - rowFrac) * (size / rows);
      const vDist = Math.min(colFrac, 1 - colFrac) * (size / cols);
      let seamMask = 0;
      if (hDist < 2.2) {
        seamMask = Math.max(seamMask, 1 - hDist / 2.2);
      }
      if (vDist < 1.8) {
        seamMask = Math.max(seamMask, (1 - vDist / 1.8) * 0.75);
      }

      // Subtle tie-rod cone holes (2 per formwork panel)
      let tieHole = 0;
      let tieRing = 0;
      const holeY = 0.5;
      const holeXs = [0.25, 0.75];
      for (const hx of holeXs) {
        const dx = (colFrac - hx) * (size / cols);
        const dy = (rowFrac - holeY) * (size / rows);
        const dist = Math.hypot(dx, dy);
        if (dist < 4.5) {
          tieHole = Math.max(tieHole, 1 - dist / 4.5);
        } else if (dist < 7.2) {
          tieRing = Math.max(tieRing, 1 - Math.abs(dist - 5.5) / 1.8);
        }
      }

      // Base cool brutalist grey-stone concrete tone
      let lum = 118 + (macro - 0.5) * 32 + (mid - 0.5) * 18 + (grit - 0.5) * 12 + panelShift;
      // Subtle vertical damp mineral streaks
      lum -= Math.max(0, streak - 0.56) * 34;
      // Darken seams & tie-rod cones
      lum -= seamMask * 38;
      lum -= tieHole * 52;
      lum += tieRing * 7;

      // Cool slate concrete chroma
      const r = Math.max(22, Math.min(220, lum * 0.96));
      const g = Math.max(24, Math.min(225, lum * 0.99));
      const b = Math.max(26, Math.min(232, lum * 1.03));

      cImg.data[idx] = r;
      cImg.data[idx + 1] = g;
      cImg.data[idx + 2] = b;
      cImg.data[idx + 3] = 255;

      // Bump height
      let bump = 132 + (mid - 0.5) * 52 + (grit - 0.5) * 44;
      bump -= seamMask * 95;
      bump -= tieHole * 115;
      bump += tieRing * 12;
      const bVal = Math.max(0, Math.min(255, bump));
      bImg.data[idx] = bVal;
      bImg.data[idx + 1] = bVal;
      bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;

      // Roughness: matte concrete (0.74 - 0.94) with slight smoother damp patches
      let rough = 212 + (grit - 0.5) * 26 - Math.max(0, streak - 0.58) * 78 + seamMask * 24;
      rough = Math.max(115, Math.min(248, rough));
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureRepeat(new THREE.CanvasTexture(cCanvas), 1, 1, true),
    bumpMap: configureRepeat(new THREE.CanvasTexture(bCanvas), 1, 1, false),
    roughnessMap: configureRepeat(new THREE.CanvasTexture(rCanvas), 1, 1, false),
  };
}

/**
 * Dark honed basalt/slate stone for the raised dais and stepping slabs.
 */
export function createBasaltStoneTextures(): PBRTextureSet {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const slabGrid = 4;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const gy = Math.floor(v * slabGrid);
    const fy = v * slabGrid - gy;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Staggered ashlar stone courses
      const uOff = (u + (gy % 2) * 0.5) % 1;
      const gx = Math.floor(uOff * slabGrid);
      const fx = uOff * slabGrid - gx;

      const idx = (y * size + x) * 4;
      const macro = tileableFbm(u, v, 5, 5, 4, 131);
      const vein = Math.abs(tileableFbm(u + macro * 0.14, v + macro * 0.14, 8, 8, 3, 197) - 0.5);
      const fine = tileableNoise(u, v, 80, 80, 211);

      const slabTone = (hash2(gx, gy, 307) - 0.5) * 10;

      const edgeX = Math.min(fx, 1 - fx) * (size / slabGrid);
      const edgeY = Math.min(fy, 1 - fy) * (size / slabGrid);
      const joint = Math.max(
        edgeX < 2.4 ? 1 - edgeX / 2.4 : 0,
        edgeY < 2.4 ? 1 - edgeY / 2.4 : 0
      );

      const veinHighlight = Math.max(0, 1 - vein * 14) * 16;
      let lum = 54 + (macro - 0.5) * 18 + (fine - 0.5) * 8 + slabTone + veinHighlight;
      lum -= joint * 28;

      cImg.data[idx] = Math.max(12, Math.min(130, lum * 0.94));
      cImg.data[idx + 1] = Math.max(14, Math.min(135, lum * 0.98));
      cImg.data[idx + 2] = Math.max(16, Math.min(144, lum * 1.05));
      cImg.data[idx + 3] = 255;

      const bump = Math.max(0, Math.min(255, 138 + (fine - 0.5) * 42 - joint * 110 + veinHighlight * 1.5));
      bImg.data[idx] = bump;
      bImg.data[idx + 1] = bump;
      bImg.data[idx + 2] = bump;
      bImg.data[idx + 3] = 255;

      // Honed damp stone: semi-glossy patches (0.36 - 0.68) catching skylight & warm uplights
      const rough = Math.max(84, Math.min(220, 128 + (macro - 0.5) * 54 + (fine - 0.5) * 24 + joint * 70));
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureRepeat(new THREE.CanvasTexture(cCanvas), 2, 2, true),
    bumpMap: configureRepeat(new THREE.CanvasTexture(bCanvas), 2, 2, false),
    roughnessMap: configureRepeat(new THREE.CanvasTexture(rCanvas), 2, 2, false),
  };
}

/**
 * Weathered patinated bronze with antique umber metal, burnished gold-copper
 * wear highlights, oxidized verdigris rain-streaks, and cast tectonic seams.
 */
export function createBronzeTextures(): PBRTextureSet {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);
  const [mCanvas, mCtx] = makeCanvas(size, size);

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const mImg = mCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size; // 0 = top, 1 = bottom
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const macro = tileableFbm(u, v, 5, 5, 4, 401);
      const streak = tileableFbm(u, v * 0.35, 18, 5, 4, 463);
      const brush = tileableNoise(u, v, 128, 16, 521);
      const pit = tileableNoise(u, v, 72, 72, 607);

      // Subtle horizontal cast-bronze pour seams (fine dark architectural shadow lines)
      const seamPos = (v * 4) % 1;
      const seamDist = Math.min(seamPos, 1 - seamPos) * (size / 4);
      const seam = seamDist < 1.3 ? 1 - seamDist / 1.3 : 0;

      // Restrained, authentic mineral verdigris patina concentrated near upper crown, seams & fine rain traces
      const crownWeather = Math.pow(Math.max(0, 1 - v * 1.35), 1.6) * 0.55;
      const patinaRaw = streak * 0.62 + macro * 0.28 + crownWeather + seam * 0.42;
      const patina = Math.max(0, Math.min(0.72, (patinaRaw - 0.78) * 2.4));

      // Burnished metallic antique bronze highlights catching skylight & warm uplight
      const burnish = Math.max(0, Math.min(1, (macro - 0.34) * 2.0)) * (1 - patina * 0.9);

      // Noble dark weathered architectural bronze (rich espresso-bronze with muted champagne-brass sheen)
      const baseR = 96 + burnish * 76 + (brush - 0.5) * 14;
      const baseG = 74 + burnish * 56 + (brush - 0.5) * 11;
      const baseB = 48 + burnish * 32 + (brush - 0.5) * 8;

      // Subtle muted mineral verdigris-slate patina (organic, never neon green)
      const patR = 72 + (macro - 0.5) * 14;
      const patG = 98 + (macro - 0.5) * 18;
      const patB = 88 + (macro - 0.5) * 16;

      const r = baseR * (1 - patina) + patR * patina;
      const g = baseG * (1 - patina) + patG * patina;
      const b = baseB * (1 - patina) + patB * patina;

      // Darken recessed seams and fine cast-bronze pitting
      const pitDark = pit < 0.08 ? (0.08 - pit) * 3.5 : 0;
      const shade = 1 - seam * 0.58 - pitDark * 0.36;

      cImg.data[idx] = Math.max(14, Math.min(240, r * shade));
      cImg.data[idx + 1] = Math.max(14, Math.min(240, g * shade));
      cImg.data[idx + 2] = Math.max(14, Math.min(240, b * shade));
      cImg.data[idx + 3] = 255;

      // Bump: subtle vertical cast grain, seams, and patina crust
      const bump = Math.max(
        0,
        Math.min(255, 128 + (brush - 0.5) * 28 + patina * 24 - seam * 100 - pitDark * 76)
      );
      bImg.data[idx] = bump;
      bImg.data[idx + 1] = bump;
      bImg.data[idx + 2] = bump;
      bImg.data[idx + 3] = 255;

      // Roughness: sleek burnished bronze (0.22), weathered bronze (0.42), matte patina (0.78)
      const rough = Math.max(
        54,
        Math.min(238, (100 - burnish * 46) * (1 - patina) + 202 * patina + seam * 38)
      );
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;

      // Metalness: rich metallic bronze (~0.94), mineral matte on patina (~0.25)
      const metal = Math.max(48, Math.min(248, 240 * (1 - patina) + 60 * patina - seam * 45));
      mImg.data[idx] = metal;
      mImg.data[idx + 1] = metal;
      mImg.data[idx + 2] = metal;
      mImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);

  return {
    map: configureRepeat(new THREE.CanvasTexture(cCanvas), 1, 1, true),
    bumpMap: configureRepeat(new THREE.CanvasTexture(bCanvas), 1, 1, false),
    roughnessMap: configureRepeat(new THREE.CanvasTexture(rCanvas), 1, 1, false),
    metalnessMap: configureRepeat(new THREE.CanvasTexture(mCanvas), 1, 1, false),
  };
}

/**
 * Mathematically seamless periodic water ripple normal map for calm flooded floor reflections.
 */
export function createWaterNormalTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);

  const heights = new Float32Array(size * size);
  const TAU = Math.PI * 2;

  // Periodic wave harmonics so wrapping at 0..1 is 100% seamless
  const waves: Array<[number, number, number, number]> = [
    [2, 1, 0.35, 0.4],
    [-1, 3, 0.28, 1.7],
    [3, -2, 0.22, 2.9],
    [5, 3, 0.14, 0.9],
    [-4, 5, 0.11, 4.1],
    [7, -4, 0.08, 2.2],
    [-6, -7, 0.06, 5.3],
    [9, 6, 0.04, 1.1],
  ];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0;
      for (const [kx, ky, amp, phase] of waves) {
        h += Math.sin(TAU * (u * kx + v * ky) + phase) * amp;
      }
      heights[y * size + x] = h;
    }
  }

  const strength = 1.65;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const dX = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * strength;

      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureRepeat(new THREE.CanvasTexture(canvas), 1, 1, false);
}

/**
 * Cool overcast sky strip texture seen through the overhead brutalist skylight slot.
 */
export function createOvercastSkyTexture(): THREE.CanvasTexture {
  const width = 256;
  const height = 512;
  const [canvas, ctx] = makeCanvas(width, height);
  const img = ctx.createImageData(width, height);

  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const idx = (y * width + x) * 4;

      const cloud1 = tileableFbm(u, v, 3, 6, 4, 811);
      const cloud2 = tileableFbm(u + 0.3, v + 0.1, 6, 12, 3, 919);

      // Soft brightness peak along center of the skylight slot
      const centerGlow = 1 - Math.abs(u - 0.5) * 0.35;
      const b = (0.72 + cloud1 * 0.24 + cloud2 * 0.1) * centerGlow;

      img.data[idx] = Math.min(255, Math.round(b * 184));
      img.data[idx + 1] = Math.min(255, Math.round(b * 204));
      img.data[idx + 2] = Math.min(255, Math.round(b * 224));
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
