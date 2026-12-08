import * as THREE from 'three';

export interface MaterialTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Deterministic pseudo-random generator for reproducible procedural textures.
 */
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

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  anisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates Roman travertine stone textures: horizontal mineral veining,
 * subtle porous pitting, warm ivory-limestone tones, and subtle ashlar joints.
 */
export function createTravertineTextures(
  anisotropy: number,
  options: {
    seed?: number;
    warmth?: number;
    darken?: number;
    ashlarRows?: number;
    ashlarCols?: number;
    repeatX?: number;
    repeatY?: number;
  } = {}
): MaterialTextureSet {
  const {
    seed = 101,
    warmth = 0,
    darken = 0,
    ashlarRows = 6,
    ashlarCols = 3,
    repeatX = 2,
    repeatY = 2,
  } = options;

  const size = 512;
  const rand = mulberry32(seed);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Base warm Roman travertine fill
  const baseR = Math.round(218 + warmth * 12 - darken * 26);
  const baseG = Math.round(203 + warmth * 6 - darken * 26);
  const baseB = Math.round(177 - warmth * 6 - darken * 24);
  cCtx.fillStyle = `rgb(${baseR}, ${baseG}, ${baseB})`;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = 'rgb(142, 142, 142)';
  bCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = 'rgb(186, 186, 186)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle ashlar stone block tonal variation
  if (ashlarRows > 0 && ashlarCols > 0) {
    const rowH = size / ashlarRows;
    const colW = size / ashlarCols;
    for (let row = 0; row < ashlarRows; row++) {
      const offset = (row % 2) * (colW * 0.5);
      for (let col = -1; col <= ashlarCols; col++) {
        const bx = col * colW + offset;
        const by = row * rowH;
        const delta = (rand() - 0.5) * 18;
        const r = Math.min(248, Math.max(120, Math.round(baseR + delta)));
        const g = Math.min(238, Math.max(112, Math.round(baseG + delta * 0.92)));
        const b = Math.min(218, Math.max(96, Math.round(baseB + delta * 0.8)));
        cCtx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.55)`;
        cCtx.fillRect(bx, by, colW, rowH);

        const roughVal = Math.round(172 + (rand() - 0.5) * 28);
        rCtx.fillStyle = `rgb(${roughVal}, ${roughVal}, ${roughVal})`;
        rCtx.fillRect(bx, by, colW, rowH);
      }
    }
  }

  // Horizontal sedimentary travertine veining bands
  for (let i = 0; i < 140; i++) {
    const y = rand() * size;
    const bandH = 1.2 + rand() * 8.5;
    const isLight = rand() > 0.48;
    const alpha = 0.04 + rand() * 0.11;
    if (isLight) {
      cCtx.fillStyle = `rgba(244, 235, 216, ${alpha})`;
    } else {
      cCtx.fillStyle = `rgba(148, 125, 96, ${alpha})`;
    }

    cCtx.beginPath();
    cCtx.moveTo(0, y);
    const waveAmp = 1.5 + rand() * 4.5;
    const waveFreq = (1 + Math.floor(rand() * 3)) * ((Math.PI * 2) / size);
    const phase = rand() * Math.PI * 2;
    for (let x = 0; x <= size; x += 16) {
      cCtx.lineTo(x, y + Math.sin(x * waveFreq + phase) * waveAmp);
    }
    for (let x = size; x >= 0; x -= 16) {
      cCtx.lineTo(x, y + bandH + Math.sin(x * waveFreq + phase + 0.3) * waveAmp);
    }
    cCtx.closePath();
    cCtx.fill();

    // Matching subtle bump ridge
    const bVal = isLight ? 156 : 126;
    bCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, ${alpha * 1.4})`;
    bCtx.fillRect(0, y, size, bandH * 0.6);
  }

  // Characteristic horizontal elongated travertine pores / cavities
  for (let i = 0; i < 1100; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 2 + rand() * 14;
    const h = 0.8 + rand() * 2.4;
    const depth = rand();

    cCtx.fillStyle = `rgba(104, 86, 65, ${0.12 + depth * 0.24})`;
    cCtx.beginPath();
    cCtx.ellipse(x, y, w * 0.5, h * 0.5, (rand() - 0.5) * 0.12, 0, Math.PI * 2);
    cCtx.fill();

    const bumpDark = Math.round(70 + (1 - depth) * 45);
    bCtx.fillStyle = `rgba(${bumpDark}, ${bumpDark}, ${bumpDark}, ${0.35 + depth * 0.4})`;
    bCtx.beginPath();
    bCtx.ellipse(x, y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.fillStyle = `rgba(235, 235, 235, ${0.35 + depth * 0.4})`;
    rCtx.beginPath();
    rCtx.ellipse(x, y, w * 0.55, h * 0.55, 0, 0, Math.PI * 2);
    rCtx.fill();
  }

  // Subtle mineral speckles
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 0.7 + rand() * 1.6;
    const light = rand() > 0.5;
    cCtx.fillStyle = light ? 'rgba(250, 244, 230, 0.14)' : 'rgba(122, 102, 78, 0.14)';
    cCtx.fillRect(x, y, s, s);
  }

  // Crisp subtle ashlar mortar joints
  if (ashlarRows > 0 && ashlarCols > 0) {
    const rowH = size / ashlarRows;
    const colW = size / ashlarCols;
    cCtx.strokeStyle = 'rgba(106, 90, 72, 0.34)';
    cCtx.lineWidth = 1.6;
    bCtx.strokeStyle = 'rgba(42, 42, 42, 0.75)';
    bCtx.lineWidth = 2.0;
    rCtx.strokeStyle = 'rgba(240, 240, 240, 0.7)';
    rCtx.lineWidth = 2.0;

    for (let row = 0; row < ashlarRows; row++) {
      const y = row * rowH;
      for (const ctx of [cCtx, bCtx, rCtx]) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(size, y);
        ctx.stroke();
      }
      const offset = (row % 2) * (colW * 0.5);
      for (let col = 0; col <= ashlarCols; col++) {
        const x = (col * colW + offset) % size;
        for (const ctx of [cCtx, bCtx, rCtx]) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + rowH);
          ctx.stroke();
        }
      }
    }
  }

  return {
    map: configureTexture(colorCanvas, repeatX, repeatY, true, anisotropy),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false, anisotropy),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false, anisotropy),
  };
}

/**
 * Generates radial opus sectile classical floor textures for the stylobate deck.
 */
export function createOpusSectileFloorTextures(anisotropy: number): MaterialTextureSet {
  const size = 1024;
  const half = size / 2;
  const rand = mulberry32(307);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#cfc0a7';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(148, 148, 148)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(156, 156, 156)';
  rCtx.fillRect(0, 0, size, size);

  // Concentric inlaid stone rings (normalised to stylobate radius 6.84m -> half = 512px)
  const rings: Array<{ r: number; fill: string; rough: number }> = [
    { r: 0.99, fill: '#cbb99d', rough: 168 },
    { r: 0.92, fill: '#b89f7d', rough: 150 },
    { r: 0.88, fill: '#d6c8b0', rough: 142 },
    { r: 0.72, fill: '#6e5e4f', rough: 120 },
    { r: 0.68, fill: '#d8cab2', rough: 138 },
    { r: 0.45, fill: '#bfaa8a', rough: 145 },
    { r: 0.41, fill: '#5d4d3f', rough: 118 },
    { r: 0.37, fill: '#d5c6ae', rough: 142 },
  ];

  for (const ring of rings) {
    cCtx.beginPath();
    cCtx.arc(half, half, ring.r * half, 0, Math.PI * 2);
    cCtx.fillStyle = ring.fill;
    cCtx.fill();

    rCtx.beginPath();
    rCtx.arc(half, half, ring.r * half, 0, Math.PI * 2);
    rCtx.fillStyle = `rgb(${ring.rough}, ${ring.rough}, ${ring.rough})`;
    rCtx.fill();
  }

  // 16 radial marble rays & 32 outer stone slabs
  const drawRadialSectors = (
    rInner: number,
    rOuter: number,
    count: number,
    alternateTint: boolean
  ) => {
    for (let i = 0; i < count; i++) {
      const a0 = (i / count) * Math.PI * 2;
      const a1 = ((i + 1) / count) * Math.PI * 2;
      const delta = (rand() - 0.5) * 14 + (alternateTint && i % 2 === 0 ? -12 : 6);
      cCtx.beginPath();
      cCtx.arc(half, half, rOuter * half, a0, a1);
      cCtx.arc(half, half, rInner * half, a1, a0, true);
      cCtx.closePath();
      cCtx.fillStyle =
        delta > 0
          ? `rgba(242, 232, 212, ${Math.min(0.28, delta / 55)})`
          : `rgba(92, 74, 56, ${Math.min(0.24, -delta / 55)})`;
      cCtx.fill();

      // Grout seams
      for (const [ctx, stroke, width] of [
        [cCtx, 'rgba(84, 70, 56, 0.42)', 2.0],
        [bCtx, 'rgba(54, 54, 54, 0.72)', 2.6],
        [rCtx, 'rgba(235, 235, 235, 0.7)', 2.4],
      ] as const) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(half + Math.cos(a0) * rInner * half, half + Math.sin(a0) * rInner * half);
        ctx.lineTo(half + Math.cos(a0) * rOuter * half, half + Math.sin(a0) * rOuter * half);
        ctx.stroke();
      }
    }
  };

  drawRadialSectors(0.45, 0.68, 16, true);
  drawRadialSectors(0.72, 0.88, 32, false);
  drawRadialSectors(0.92, 0.99, 32, false);

  // Ring seam circles
  for (const r of [0.37, 0.41, 0.45, 0.68, 0.72, 0.88, 0.92, 0.99]) {
    for (const [ctx, stroke, width] of [
      [cCtx, 'rgba(82, 68, 54, 0.46)', 2.2],
      [bCtx, 'rgba(50, 50, 50, 0.78)', 2.8],
      [rCtx, 'rgba(230, 230, 230, 0.72)', 2.4],
    ] as const) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(half, half, r * half, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Fine stone grain & wear across the floor
  for (let i = 0; i < 4500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 0.8 + rand() * 3.0;
    cCtx.fillStyle = rand() > 0.5 ? 'rgba(246, 237, 220, 0.08)' : 'rgba(104, 86, 66, 0.08)';
    cCtx.fillRect(x, y, rad, rad * 0.7);
  }

  const map = configureTexture(colorCanvas, 1, 1, true, anisotropy);
  const bumpMap = configureTexture(bumpCanvas, 1, 1, false, anisotropy);
  const roughnessMap = configureTexture(roughCanvas, 1, 1, false, anisotropy);
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.wrapS = bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

  return { map, bumpMap, roughnessMap };
}

/**
 * Generates cast antiqued bronze textures with subtle burnished highlights
 * and faint verdigris patina settled in recessed grain.
 */
export function createBronzeTextures(anisotropy: number): MaterialTextureSet {
  const size = 512;
  const rand = mulberry32(709);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Rich warm cast bronze base
  cCtx.fillStyle = '#6c5033';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(132, 132, 132)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(96, 96, 96)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle lathe-turned horizontal bronze sheen & tonal mottling
  for (let i = 0; i < 180; i++) {
    const y = rand() * size;
    const h = 1 + rand() * 5;
    const warm = rand() > 0.35;
    cCtx.fillStyle = warm
      ? `rgba(168, 128, 76, ${0.06 + rand() * 0.1})`
      : `rgba(54, 38, 24, ${0.08 + rand() * 0.12})`;
    cCtx.fillRect(0, y, size, h);

    const rVal = warm ? 74 : 138;
    rCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.2)`;
    rCtx.fillRect(0, y, size, h);
  }

  // Delicate oxidized verdigris & aged patina blotches
  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 4 + rand() * 22;
    const isVerdigris = rand() > 0.58;
    const grad = cCtx.createRadialGradient(x, y, 0, x, y, rad);
    if (isVerdigris) {
      grad.addColorStop(0, 'rgba(66, 98, 84, 0.22)');
      grad.addColorStop(1, 'rgba(66, 98, 84, 0)');
    } else {
      grad.addColorStop(0, 'rgba(186, 144, 86, 0.16)');
      grad.addColorStop(1, 'rgba(186, 144, 86, 0)');
    }
    cCtx.fillStyle = grad;
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    if (isVerdigris) {
      rCtx.fillStyle = 'rgba(195, 195, 195, 0.22)';
      rCtx.beginPath();
      rCtx.arc(x, y, rad * 0.75, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  // Cast metal micro-pitting
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 0.8 + rand() * 2.2;
    const bright = rand() > 0.5;
    bCtx.fillStyle = bright ? 'rgba(165, 165, 165, 0.26)' : 'rgba(92, 92, 92, 0.28)';
    bCtx.fillRect(x, y, s, s);
  }

  return {
    map: configureTexture(colorCanvas, 2, 2, true, anisotropy),
    bumpMap: configureTexture(bumpCanvas, 2, 2, false, anisotropy),
    roughnessMap: configureTexture(roughCanvas, 2, 2, false, anisotropy),
  };
}

/**
 * Generates warm Mediterranean dry earth / limestone terrace ground texture.
 */
export function createGroundTextures(anisotropy: number): MaterialTextureSet {
  const size = 512;
  const rand = mulberry32(919);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#a99172';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(128, 128, 128)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(225, 225, 225)';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 480; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 26;
    const pick = rand();
    cCtx.fillStyle =
      pick < 0.35
        ? 'rgba(130, 114, 82, 0.14)'
        : pick < 0.7
          ? 'rgba(182, 158, 122, 0.14)'
          : 'rgba(104, 98, 68, 0.12)';
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    const bv = Math.round(100 + rand() * 60);
    bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.18)`;
    bCtx.beginPath();
    bCtx.arc(x, y, r * 0.7, 0, Math.PI * 2);
    bCtx.fill();
  }

  for (let i = 0; i < 3200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.5;
    cCtx.fillStyle = rand() > 0.5 ? 'rgba(208, 186, 150, 0.16)' : 'rgba(92, 76, 56, 0.18)';
    cCtx.fillRect(x, y, s, s);
  }

  return {
    map: configureTexture(colorCanvas, 18, 18, true, anisotropy),
    bumpMap: configureTexture(bumpCanvas, 18, 18, false, anisotropy),
    roughnessMap: configureTexture(roughCanvas, 18, 18, false, anisotropy),
  };
}
