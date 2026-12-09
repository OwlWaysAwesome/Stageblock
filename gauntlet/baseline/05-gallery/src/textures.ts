import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(16, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Wide-plank pale European white oak flooring with staggered butt joints,
 * subtle cathedral grain variation, hairline beveled plank seams, and satin matte finish.
 */
export function createOakFloorTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 1024;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(5012);

  const plankRows = 8;
  const plankH = size / plankRows;

  // Base fill (warm pale European oak)
  aCtx.fillStyle = '#cbb08a';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#868686';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const palettes: [number, number, number][] = [
    [206, 180, 144],
    [198, 170, 134],
    [212, 188, 154],
    [191, 163, 128],
    [202, 176, 140],
    [195, 169, 135],
  ];

  for (let row = 0; row < plankRows; row++) {
    const y0 = row * plankH;
    // Staggered butt joint per row
    const jointX = Math.floor(((row * 0.37 + 0.19) % 1) * size);
    const segments: [number, number][] = [
      [0, jointX],
      [jointX, size],
    ];

    for (const [xStart, xEnd] of segments) {
      const segW = xEnd - xStart;
      if (segW <= 0) continue;

      const base = palettes[Math.floor(rand() * palettes.length)];
      const toneShift = (rand() - 0.5) * 14;
      const r = Math.min(242, Math.max(175, base[0] + toneShift));
      const g = Math.min(228, Math.max(155, base[1] + toneShift * 0.92));
      const b = Math.min(205, Math.max(128, base[2] + toneShift * 0.85));

      aCtx.fillStyle = `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
      aCtx.fillRect(xStart, y0, segW, plankH);

      // Subtle per-plank satin roughness variation (0.44 - 0.58)
      const plankRough = Math.floor(112 + rand() * 34);
      rCtx.fillStyle = `rgb(${plankRough}, ${plankRough}, ${plankRough})`;
      rCtx.fillRect(xStart, y0, segW, plankH);

      const plankHeight = Math.floor(124 + rand() * 12);
      bCtx.fillStyle = `rgb(${plankHeight}, ${plankHeight}, ${plankHeight})`;
      bCtx.fillRect(xStart, y0, segW, plankH);

      // Clip to plank segment for wood grain
      aCtx.save();
      rCtx.save();
      bCtx.save();
      aCtx.beginPath();
      aCtx.rect(xStart, y0, segW, plankH);
      aCtx.clip();
      rCtx.beginPath();
      rCtx.rect(xStart, y0, segW, plankH);
      rCtx.clip();
      bCtx.beginPath();
      bCtx.rect(xStart, y0, segW, plankH);
      bCtx.clip();

      // Longitudinal fine wood fibers & soft cathedral wave
      const waveFreq = 0.004 + rand() * 0.004;
      const waveAmp = 4 + rand() * 9;
      const wavePhase = rand() * Math.PI * 2;
      const fiberCount = 46;

      for (let f = 0; f < fiberCount; f++) {
        const fy = y0 + (f / fiberCount) * plankH + (rand() - 0.5) * 3;
        const dark = rand() > 0.42;
        const alpha = 0.055 + rand() * 0.085;
        aCtx.strokeStyle = dark
          ? `rgba(102, 74, 44, ${alpha.toFixed(3)})`
          : `rgba(240, 224, 198, ${(alpha * 0.65).toFixed(3)})`;
        aCtx.lineWidth = 0.9 + rand() * 1.9;

        aCtx.beginPath();
        for (let x = xStart; x <= xEnd; x += 24) {
          const offset = Math.sin(x * waveFreq + wavePhase + f * 0.25) * waveAmp;
          const py = fy + offset;
          if (x === xStart) aCtx.moveTo(x, py);
          else aCtx.lineTo(x, py);
        }
        aCtx.stroke();

        // Subtle grain bump & roughness
        bCtx.strokeStyle = dark ? 'rgba(95, 95, 95, 0.16)' : 'rgba(155, 155, 155, 0.12)';
        bCtx.lineWidth = 1.0;
        bCtx.beginPath();
        for (let x = xStart; x <= xEnd; x += 32) {
          const offset = Math.sin(x * waveFreq + wavePhase + f * 0.25) * waveAmp;
          const py = fy + offset;
          if (x === xStart) bCtx.moveTo(x, py);
          else bCtx.lineTo(x, py);
        }
        bCtx.stroke();

        if (dark && rand() > 0.6) {
          rCtx.strokeStyle = 'rgba(165, 165, 165, 0.16)';
          rCtx.lineWidth = 1.4;
          rCtx.beginPath();
          for (let x = xStart; x <= xEnd; x += 32) {
            const offset = Math.sin(x * waveFreq + wavePhase + f * 0.25) * waveAmp;
            const py = fy + offset;
            if (x === xStart) rCtx.moveTo(x, py);
            else rCtx.lineTo(x, py);
          }
          rCtx.stroke();
        }
      }

      // Rare subtle pin knot
      if (rand() > 0.62 && segW > 180) {
        const kx = xStart + 40 + rand() * (segW - 80);
        const ky = y0 + 22 + rand() * (plankH - 44);
        const kr = 4 + rand() * 5;
        const grad = aCtx.createRadialGradient(kx, ky, 1, kx, ky, kr * 2.2);
        grad.addColorStop(0, 'rgba(110, 82, 54, 0.42)');
        grad.addColorStop(0.5, 'rgba(145, 114, 80, 0.16)');
        grad.addColorStop(1, 'rgba(145, 114, 80, 0)');
        aCtx.fillStyle = grad;
        aCtx.beginPath();
        aCtx.ellipse(kx, ky, kr * 2.4, kr * 1.1, 0, 0, Math.PI * 2);
        aCtx.fill();
      }

      aCtx.restore();
      rCtx.restore();
      bCtx.restore();
    }

    // Crisp micro-beveled horizontal plank seam
    aCtx.fillStyle = 'rgba(84, 62, 40, 0.68)';
    aCtx.fillRect(0, y0, size, 2.5);
    aCtx.fillStyle = 'rgba(242, 230, 210, 0.26)';
    aCtx.fillRect(0, y0 + 2.5, size, 1.4);

    rCtx.fillStyle = 'rgb(228, 228, 228)';
    rCtx.fillRect(0, y0, size, 2.8);

    bCtx.fillStyle = 'rgb(20, 20, 20)';
    bCtx.fillRect(0, y0, size, 2.8);

    // Vertical butt joint seam
    aCtx.fillStyle = 'rgba(84, 62, 40, 0.62)';
    aCtx.fillRect(jointX - 1, y0, 2.4, plankH);
    rCtx.fillStyle = 'rgb(228, 228, 228)';
    rCtx.fillRect(jointX - 1, y0, 2.6, plankH);
    bCtx.fillStyle = 'rgb(22, 22, 22)';
    bCtx.fillRect(jointX - 1, y0, 2.6, plankH);
  }

  return {
    map: configureTexture(albedoC, 4.5, 4.5, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 4.5, 4.5, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 4.5, 4.5, false, maxAnisotropy),
  };
}

/**
 * Tight quartersawn pale oak for the cantilevered gallery bench.
 */
export function createOakBenchTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(8821);

  aCtx.fillStyle = '#c9ac84';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#787878';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Subtle laminated stave bands
  const staves = 6;
  const staveH = size / staves;
  for (let i = 0; i < staves; i++) {
    const y0 = i * staveH;
    const shift = (rand() - 0.5) * 12;
    aCtx.fillStyle = `rgb(${(203 + shift) | 0}, ${(175 + shift * 0.9) | 0}, ${(138 + shift * 0.85) | 0})`;
    aCtx.fillRect(0, y0, size, staveH);

    // Fine straight quartersawn grain lines
    for (let g = 0; g < 30; g++) {
      const gy = y0 + (g / 30) * staveH;
      const dark = rand() > 0.38;
      aCtx.strokeStyle = dark
        ? `rgba(110, 78, 46, ${(0.06 + rand() * 0.08).toFixed(3)})`
        : `rgba(242, 226, 200, ${(0.04 + rand() * 0.06).toFixed(3)})`;
      aCtx.lineWidth = 0.8 + rand() * 1.4;
      aCtx.beginPath();
      aCtx.moveTo(0, gy);
      for (let x = 0; x <= size; x += 32) {
        aCtx.lineTo(x, gy + Math.sin(x * 0.015 + g) * 1.4);
      }
      aCtx.stroke();

      bCtx.strokeStyle = dark ? 'rgba(102,102,102,0.18)' : 'rgba(148,148,148,0.14)';
      bCtx.lineWidth = 1;
      bCtx.beginPath();
      bCtx.moveTo(0, gy);
      bCtx.lineTo(size, gy);
      bCtx.stroke();
    }

    aCtx.fillStyle = 'rgba(130, 102, 72, 0.16)';
    aCtx.fillRect(0, y0, size, 1);
  }

  return {
    map: configureTexture(albedoC, 1, 1, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 1, 1, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 1, 1, false, maxAnisotropy),
  };
}

/**
 * Matte off-white architectural lime plaster with delicate organic trowel clouding.
 */
export function createPlasterTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(3104);

  aCtx.fillStyle = '#f2efe9';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Soft seamless wrapped trowel clouds
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 28 + rand() * 75;
    const light = rand() > 0.5;
    const colA = light ? 'rgba(252, 250, 246, 0.055)' : 'rgba(218, 212, 202, 0.05)';
    const colR = light ? 'rgba(212, 212, 212, 0.08)' : 'rgba(242, 242, 242, 0.08)';
    const colB = light ? 'rgba(146, 146, 146, 0.09)' : 'rgba(110, 110, 110, 0.09)';

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + rad < 0 || x + ox - rad > size || y + oy + rad < 0 || y + oy - rad > size) {
          continue;
        }
        const gA = aCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, rad);
        gA.addColorStop(0, colA);
        gA.addColorStop(1, 'rgba(242, 239, 233, 0)');
        aCtx.fillStyle = gA;
        aCtx.beginPath();
        aCtx.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        aCtx.fill();

        const gR = rCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, rad);
        gR.addColorStop(0, colR);
        gR.addColorStop(1, 'rgba(220, 220, 220, 0)');
        rCtx.fillStyle = gR;
        rCtx.beginPath();
        rCtx.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        rCtx.fill();

        const gB = bCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, rad);
        gB.addColorStop(0, colB);
        gB.addColorStop(1, 'rgba(128, 128, 128, 0)');
        bCtx.fillStyle = gB;
        bCtx.beginPath();
        bCtx.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  // Ultra-fine plaster mineral grain
  const imgB = bCtx.getImageData(0, 0, size, size);
  const dataB = imgB.data;
  for (let i = 0; i < dataB.length; i += 4) {
    const n = (rand() - 0.5) * 14;
    const v = Math.min(255, Math.max(0, dataB[i] + n));
    dataB[i] = v;
    dataB[i + 1] = v;
    dataB[i + 2] = v;
  }
  bCtx.putImageData(imgB, 0, 0);

  return {
    map: configureTexture(albedoC, 3, 2, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 3, 2, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 3, 2, false, maxAnisotropy),
  };
}

/**
 * Matte honed architectural cast concrete for exhibition plinths.
 */
export function createConcreteTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(7731);

  aCtx.fillStyle = '#c2bfb8';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#cecece';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Subtle architectural formwork mottling
  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 18 + rand() * 68;
    const light = rand() > 0.48;
    const g = aCtx.createRadialGradient(x, y, 2, x, y, rad);
    g.addColorStop(0, light ? 'rgba(218, 215, 208, 0.08)' : 'rgba(148, 145, 138, 0.08)');
    g.addColorStop(1, 'rgba(194, 191, 184, 0)');
    aCtx.fillStyle = g;
    aCtx.beginPath();
    aCtx.arc(x, y, rad, 0, Math.PI * 2);
    aCtx.fill();

    const gR = rCtx.createRadialGradient(x, y, 2, x, y, rad);
    gR.addColorStop(0, light ? 'rgba(190, 190, 190, 0.12)' : 'rgba(235, 235, 235, 0.12)');
    gR.addColorStop(1, 'rgba(206, 206, 206, 0)');
    rCtx.fillStyle = gR;
    rCtx.beginPath();
    rCtx.arc(x, y, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  // Fine mineral aggregate flecks & occasional air-void micro-pits
  for (let i = 0; i < 1600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.6 + rand() * 1.4;
    const dark = rand() > 0.45;
    aCtx.fillStyle = dark ? 'rgba(116, 114, 108, 0.18)' : 'rgba(234, 232, 226, 0.16)';
    aCtx.fillRect(x, y, r, r);
  }

  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1.0 + rand() * 2.2;
    aCtx.fillStyle = 'rgba(98, 96, 90, 0.28)';
    aCtx.beginPath();
    aCtx.arc(x, y, r, 0, Math.PI * 2);
    aCtx.fill();

    bCtx.fillStyle = 'rgba(42, 42, 42, 0.55)';
    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();
  }

  return {
    map: configureTexture(albedoC, 1, 1, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 1, 1, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 1, 1, false, maxAnisotropy),
  };
}

/**
 * Carved dark volcanic basalt with subtle directional chisel striations and honed mineral flecks.
 */
export function createBasaltTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(4409);

  aCtx.fillStyle = '#33363b';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c4c4c4';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Subtle dark mineral veining & tonal depth
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 16 + rand() * 54;
    const light = rand() > 0.48;
    const g = aCtx.createRadialGradient(x, y, 1, x, y, rad);
    g.addColorStop(0, light ? 'rgba(88, 92, 98, 0.22)' : 'rgba(24, 26, 30, 0.24)');
    g.addColorStop(1, 'rgba(51, 54, 59, 0)');
    aCtx.fillStyle = g;
    aCtx.beginPath();
    aCtx.arc(x, y, rad, 0, Math.PI * 2);
    aCtx.fill();
  }

  // Hand-carved subtle directional tooling marks
  for (let i = 0; i < 560; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 14 + rand() * 40;
    const angle = (rand() - 0.5) * 0.28;
    const bright = rand() > 0.48;

    aCtx.strokeStyle = bright ? 'rgba(104, 108, 114, 0.18)' : 'rgba(22, 24, 28, 0.24)';
    aCtx.lineWidth = 1.4 + rand() * 2.4;
    aCtx.beginPath();
    aCtx.moveTo(x, y);
    aCtx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    aCtx.stroke();

    bCtx.strokeStyle = bright ? 'rgba(182, 182, 182, 0.34)' : 'rgba(64, 64, 64, 0.34)';
    bCtx.lineWidth = 1.6 + rand() * 2.2;
    bCtx.beginPath();
    bCtx.moveTo(x, y);
    bCtx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    bCtx.stroke();

    rCtx.strokeStyle = bright ? 'rgba(148, 148, 148, 0.28)' : 'rgba(222, 222, 222, 0.28)';
    rCtx.lineWidth = 1.6;
    rCtx.beginPath();
    rCtx.moveTo(x, y);
    rCtx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    rCtx.stroke();
  }

  // Fine volcanic basalt mineral pores & crystalline flecks
  for (let i = 0; i < 3600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 0.7 + rand() * 1.4;
    aCtx.fillStyle = rand() > 0.55 ? 'rgba(112, 116, 122, 0.26)' : 'rgba(18, 20, 23, 0.34)';
    aCtx.fillRect(x, y, s, s);
  }

  return {
    map: configureTexture(albedoC, 2, 2, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 2, 2, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 2, 2, false, maxAnisotropy),
  };
}

/**
 * Artisan celadon-ash stoneware ceramic glaze with iron flecks, wheel-throwing ribs,
 * and unglazed raw buff stoneware foot band at the base (v near 0).
 */
export function createCeramicTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(6190);

  // Note: Canvas y=0 corresponds to UV v=1 (top/rim of lathe), y=size corresponds to v=0 (base/foot)
  const glazeGrad = aCtx.createLinearGradient(0, 0, 0, size);
  glazeGrad.addColorStop(0.0, '#b9b5a6'); // warm pale ash lip
  glazeGrad.addColorStop(0.14, '#7d9289'); // pale celadon shoulder
  glazeGrad.addColorStop(0.42, '#496a68'); // deep mineral sea-celadon body
  glazeGrad.addColorStop(0.76, '#344f50'); // rich lower celadon
  glazeGrad.addColorStop(0.86, '#5c594f'); // glaze break / iron pooling
  glazeGrad.addColorStop(0.89, '#a5937b'); // unglazed raw stoneware foot
  glazeGrad.addColorStop(1.0, '#96846c');
  aCtx.fillStyle = glazeGrad;
  aCtx.fillRect(0, 0, size, size);

  // Roughness: glossy glaze over top 87%, matte unglazed stoneware on foot
  const roughGrad = rCtx.createLinearGradient(0, 0, 0, size);
  roughGrad.addColorStop(0.0, '#454545');
  roughGrad.addColorStop(0.18, '#282828');
  roughGrad.addColorStop(0.84, '#242424');
  roughGrad.addColorStop(0.88, '#c8c8c8');
  roughGrad.addColorStop(1.0, '#d8d8d8');
  rCtx.fillStyle = roughGrad;
  rCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Delicate vertical glaze-melt drips near upper shoulder
  for (let i = 0; i < 64; i++) {
    const x = rand() * size;
    const dripLen = 50 + rand() * 190;
    const w = 4 + rand() * 12;
    const g = aCtx.createLinearGradient(0, 0, 0, dripLen);
    g.addColorStop(0, 'rgba(205, 198, 182, 0.24)');
    g.addColorStop(0.65, 'rgba(130, 152, 142, 0.11)');
    g.addColorStop(1, 'rgba(73, 106, 104, 0)');
    aCtx.fillStyle = g;
    aCtx.fillRect(x, 0, w, dripLen);
  }

  // Subtle horizontal wheel-thrown turning lines
  for (let y = 0; y < size; y += 6) {
    const shade = Math.sin(y * 0.22) * 0.5 + 0.5;
    bCtx.fillStyle = `rgba(${(116 + shade * 24) | 0}, ${(116 + shade * 24) | 0}, ${(116 + shade * 24) | 0}, 0.35)`;
    bCtx.fillRect(0, y, size, 3);
  }

  // Authentic fine reduction-fired iron-oxide kiln micro-speckles across glaze
  for (let i = 0; i < 2600; i++) {
    const x = rand() * size;
    const y = rand() * size * 0.88;
    const rad = 0.35 + rand() * 0.75;
    aCtx.fillStyle = rand() > 0.25 ? 'rgba(58, 44, 34, 0.22)' : 'rgba(218, 214, 200, 0.12)';
    aCtx.beginPath();
    aCtx.arc(x, y, rad, 0, Math.PI * 2);
    aCtx.fill();
  }

  return {
    map: configureTexture(albedoC, 1, 1, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 1, 1, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 1, 1, false, maxAnisotropy),
  };
}

/**
 * Fine satin directional brushed architectural brass.
 */
export function createBrushedBrassTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);
  const rand = createSeededRandom(9207);

  aCtx.fillStyle = '#c49b49';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#4c4c4c';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const v = (rand() - 0.5) * 18;
    aCtx.fillStyle = `rgba(${(196 + v) | 0}, ${(155 + v * 0.85) | 0}, ${(73 + v * 0.65) | 0}, 0.48)`;
    aCtx.fillRect(0, y, size, 1);

    const rv = Math.min(115, Math.max(44, 72 + (rand() - 0.5) * 34));
    rCtx.fillStyle = `rgb(${rv | 0}, ${rv | 0}, ${rv | 0})`;
    rCtx.fillRect(0, y, size, 1);

    const bv = Math.min(165, Math.max(95, 128 + (rand() - 0.5) * 32));
    bCtx.fillStyle = `rgb(${bv | 0}, ${bv | 0}, ${bv | 0})`;
    bCtx.fillRect(0, y, size, 1);
  }

  return {
    map: configureTexture(albedoC, 2, 2, true, maxAnisotropy),
    roughnessMap: configureTexture(roughC, 2, 2, false, maxAnisotropy),
    bumpMap: configureTexture(bumpC, 2, 2, false, maxAnisotropy),
  };
}

/**
 * Minimalist gallery wall exhibition typography graphic (transparent background).
 */
export function createWallTitleTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 384);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(42, 39, 35, 0.82)';
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('EXHIBITION  05   /   GALLERY  NORTH', 48, 86);

  ctx.fillStyle = 'rgba(32, 30, 27, 0.88)';
  ctx.font = '300 68px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('FORM & EQUILIBRIUM', 44, 178);

  ctx.fillStyle = 'rgba(52, 48, 44, 0.62)';
  ctx.font = '400 26px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('Stone, Kiln-Glazed Stoneware & Precision Brass Kinematics', 48, 236);

  ctx.fillStyle = 'rgba(42, 39, 35, 0.35)';
  ctx.fillRect(48, 276, 120, 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crisp museum tombstone label texture for individual exhibition plinths.
 */
export function createPlinthLabelTexture(
  catalogNo: string,
  title: string,
  artist: string,
  medium: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#f3f1ec';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle hairline border
  ctx.strokeStyle = 'rgba(40, 38, 35, 0.16)';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

  ctx.fillStyle = 'rgba(72, 68, 62, 0.68)';
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText(catalogNo, 34, 52);

  ctx.fillStyle = '#201e1b';
  ctx.font = '500 34px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText(title, 34, 108);

  ctx.fillStyle = 'rgba(44, 41, 37, 0.82)';
  ctx.font = '400 24px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText(artist, 34, 152);

  ctx.fillStyle = 'rgba(76, 72, 66, 0.72)';
  ctx.font = '400 20px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  ctx.fillText(medium, 34, 204);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft rectangular contact shadow decal texture to anchor plinths & bench piers cleanly to the floor.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    size * 0.14,
    size * 0.5,
    size * 0.5,
    size * 0.5
  );
  grad.addColorStop(0.0, 'rgba(26, 21, 16, 0.36)');
  grad.addColorStop(0.55, 'rgba(26, 21, 16, 0.16)');
  grad.addColorStop(1.0, 'rgba(26, 21, 16, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
