import * as THREE from 'three';
import { clamp, createRng, fbm2D } from './noise.ts';

export interface SceneTextures {
  terrainBump: THREE.CanvasTexture;
  terrainRoughness: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  woodAlbedo: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  woodRoughness: THREE.CanvasTexture;
  pineNeedleMap: THREE.CanvasTexture;
  mistTexture: THREE.CanvasTexture;
  lanternGlow: THREE.CanvasTexture;
}

function makeCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context');
  }
  return { canvas, ctx };
}

function makeTileableNoise(u: number, v: number, freq: number, seedOffset: number): number {
  // Periodic tiling by sampling 4D-like torus or blending shifted 2D fbm
  const ax = Math.cos(u * Math.PI * 2) * freq;
  const ay = Math.sin(u * Math.PI * 2) * freq;
  const bx = Math.cos(v * Math.PI * 2) * freq;
  const by = Math.sin(v * Math.PI * 2) * freq;
  return (
    fbm2D(ax + bx * 0.7 + seedOffset, ay + by * 0.7 - seedOffset, 4) * 0.65 +
    fbm2D(ax * 1.9 - by + seedOffset * 2.1, ay * 1.9 + bx, 3) * 0.35
  );
}

function createTerrainDetailTextures(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const { canvas: bumpCanvas, ctx: bCtx } = makeCanvas(size, size);
  const { canvas: roughCanvas, ctx: rCtx } = makeCanvas(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Layered rock strata + granular highland turf micro-relief
      const coarse = makeTileableNoise(u, v, 2.2, 11.3);
      const fine = makeTileableNoise(u, v, 6.4, 43.7);
      const strata = Math.sin(v * Math.PI * 10 + coarse * 2.2) * 0.18;
      const heightVal = clamp(0.5 + coarse * 0.34 + fine * 0.22 + strata, 0, 1);

      const idx = (y * size + x) * 4;
      const bv = Math.round(heightVal * 255);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;

      // High roughness baseline (damp highland moss & rock: 0.74 - 0.96)
      const rv = Math.round(clamp(0.84 + (0.5 - heightVal) * 0.22 - fine * 0.08, 0.62, 0.98) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(22, 22);

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(22, 22);

  return { bump, roughness };
}

function createRockBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = makeTileableNoise(u, v, 3.0, 5.1);
      const n2 = makeTileableNoise(u, v, 8.5, 29.4);
      // Angular basalt cleavage cracks
      const crack = Math.abs(makeTileableNoise(u, v, 4.2, 77.2));
      const fracture = crack < 0.09 ? -0.35 * (1 - crack / 0.09) : 0;
      const val = clamp(0.54 + n1 * 0.28 + n2 * 0.18 + fracture, 0, 1);

      const idx = (y * size + x) * 4;
      const c = Math.round(val * 255);
      img.data[idx] = c;
      img.data[idx + 1] = c;
      img.data[idx + 2] = c;
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function createWeatheredWoodTextures(): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 256;
  const { canvas: aCanvas, ctx: aCtx } = makeCanvas(w, h);
  const { canvas: bCanvas, ctx: bCtx } = makeCanvas(w, h);
  const { canvas: rCanvas, ctx: rCtx } = makeCanvas(w, h);

  const aImg = aCtx.createImageData(w, h);
  const bImg = bCtx.createImageData(w, h);
  const rImg = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      // Longitudinal salt-weathered timber fibers
      const warp = fbm2D(u * 4.0 + 3.1, v * 1.2 + 7.4, 3) * 0.35;
      const ring = Math.sin((u * 26 + warp * 8) * Math.PI * 2) * 0.5 + 0.5;
      const streak = fbm2D(u * 18.0 + 13.7, v * 2.5 + 1.9, 4) * 0.5 + 0.5;
      const saltBleach = clamp(fbm2D(u * 3.5 + 50, v * 3.5 + 12, 3) * 0.5 + 0.5, 0, 1);
      const dampPatch = clamp(fbm2D(u * 5.0 - 20, v * 2.2 + 31, 3) * 0.5 + 0.5, 0, 1);

      const grain = ring * 0.38 + streak * 0.62;
      // Base weathered driftwood grey-brown with damp dark streaks & mossy undertones
      const rBase = 98 + grain * 42 + saltBleach * 26 - dampPatch * 18;
      const gBase = 94 + grain * 38 + saltBleach * 24 - dampPatch * 14;
      const bBase = 84 + grain * 32 + saltBleach * 22 - dampPatch * 15;

      const idx = (y * w + x) * 4;
      aImg.data[idx] = Math.round(clamp(rBase, 24, 185));
      aImg.data[idx + 1] = Math.round(clamp(gBase, 24, 178));
      aImg.data[idx + 2] = Math.round(clamp(bBase, 22, 168));
      aImg.data[idx + 3] = 255;

      const bVal = Math.round(clamp(grain * 0.85 + 0.1, 0, 1) * 255);
      bImg.data[idx] = bVal;
      bImg.data[idx + 1] = bVal;
      bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;

      // Damp patches are slightly slicker (lower roughness)
      const roughVal = clamp(0.84 - dampPatch * 0.24 + (1 - grain) * 0.12, 0.45, 0.96);
      const rv = Math.round(roughVal * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;

  const bump = new THREE.CanvasTexture(bCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;

  const roughness = new THREE.CanvasTexture(rCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;

  return { albedo, bump, roughness };
}

function createPineNeedleTexture(): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rng = createRng(918273);

  ctx.clearRect(0, 0, size, size);

  // Draw organic layered Scots pine bough twigs & radiating blue-green needle clusters
  const drawBranch = (
    x0: number,
    y0: number,
    angle: number,
    len: number,
    thickness: number
  ) => {
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;

    // Twig core
    ctx.strokeStyle = '#3c2e24';
    ctx.lineWidth = thickness;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Dense paired needles fanning outward along twig
    const steps = Math.floor(len * 0.72);
    for (let i = 0; i < steps; i++) {
      const t = i / Math.max(1, steps - 1);
      const bx = x0 + (x1 - x0) * t;
      const by = y0 + (y1 - y0) * t;

      for (let side = -1; side <= 1; side += 2) {
        const needleCount = 2;
        for (let k = 0; k < needleCount; k++) {
          const spread = (0.42 + rng() * 0.65) * side;
          const nAngle = angle + spread + (rng() - 0.5) * 0.25;
          const nLen = (13 + rng() * 17) * (1 - t * 0.32);

          // Authentic muted Scottish Scots pine blue-spruce / dark boreal pine tones
          const tone = rng();
          const r = Math.round(52 + tone * 34);
          const g = Math.round(78 + tone * 44);
          const b = Math.round(64 + tone * 36);
          ctx.strokeStyle = `rgb(${r},${g},${b})`;
          ctx.lineWidth = 1.9 + rng() * 1.2;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(nAngle) * nLen, by + Math.sin(nAngle) * nLen);
          ctx.stroke();
        }
      }
    }
  };

  const cx = size * 0.5;
  const cy = size * 0.56;

  // Radial cluster of 7-9 overlapping needle sprays forming an airy organic bough pad
  const subAngles = [-2.55, -2.15, -1.78, -1.42, -1.05, -0.68, -0.25, 0.35, 2.75];
  for (const ang of subAngles) {
    const jitter = (rng() - 0.5) * 0.16;
    const len = 56 + rng() * 44;
    const ox = cx + (rng() - 0.5) * 20;
    const oy = cy + (rng() - 0.5) * 18;
    drawBranch(ox, oy, ang + jitter, len, 3.0);
  }

  // Fill center tufts so cluster has rich core silhouette
  for (let i = 0; i < 120; i++) {
    const a = rng() * Math.PI * 2;
    const dist = Math.pow(rng(), 0.7) * 58;
    const bx = cx + Math.cos(a) * dist;
    const by = cy + Math.sin(a) * dist * 0.85;
    const na = a + (rng() - 0.5) * 0.9;
    const nLen = 11 + rng() * 15;
    const shade = rng();
    ctx.strokeStyle = `rgb(${Math.round(46 + shade * 34)},${Math.round(70 + shade * 42)},${Math.round(56 + shade * 34)})`;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(na) * nLen, by + Math.sin(na) * nLen);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createMistTexture(): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const dy = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1)) * 2 - 1;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radial = clamp(1 - dist, 0, 1);
      const softRadial = radial * radial * (3 - 2 * radial);

      // Soft multi-lobe wispy cloud structure
      const n1 = fbm2D(dx * 2.2 + 4.1, dy * 2.2 - 3.7, 4) * 0.5 + 0.5;
      const n2 = fbm2D(dx * 4.5 - 8.2, dy * 3.2 + 6.4, 3) * 0.5 + 0.5;
      const alpha = clamp(softRadial * (0.45 + n1 * 0.45 + n2 * 0.25), 0, 1);

      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 255;
      img.data[idx + 2] = 255;
      img.data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createLanternGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    2,
    size * 0.5,
    size * 0.5,
    size * 0.5
  );
  grad.addColorStop(0.0, 'rgba(255, 232, 185, 1.0)');
  grad.addColorStop(0.22, 'rgba(255, 182, 102, 0.72)');
  grad.addColorStop(0.55, 'rgba(230, 132, 68, 0.22)');
  grad.addColorStop(1.0, 'rgba(200, 105, 50, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSceneTextures(renderer: THREE.WebGLRenderer): SceneTextures {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const terrain = createTerrainDetailTextures();
  const rockBump = createRockBumpTexture();
  const wood = createWeatheredWoodTextures();
  const pineNeedleMap = createPineNeedleTexture();
  const mistTexture = createMistTexture();
  const lanternGlow = createLanternGlowTexture();

  for (const t of [
    terrain.bump,
    terrain.roughness,
    rockBump,
    wood.albedo,
    wood.bump,
    wood.roughness,
    pineNeedleMap,
  ]) {
    t.anisotropy = maxAniso;
  }

  return {
    terrainBump: terrain.bump,
    terrainRoughness: terrain.roughness,
    rockBump,
    woodAlbedo: wood.albedo,
    woodBump: wood.bump,
    woodRoughness: wood.roughness,
    pineNeedleMap,
    mistTexture,
    lanternGlow,
  };
}
