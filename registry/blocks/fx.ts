import * as THREE from 'three';

export type ParticlePreset =
  | 'fireflies'
  | 'dust-motes'
  | 'leaves'
  | 'embers'
  | 'mist'
  | 'spray'
  | 'rain'
  | 'snow'
  | 'butterflies';

export type ParticleEmitterShape =
  | { kind: 'box'; center?: THREE.Vector3 | [number, number, number]; size?: [number, number, number] }
  | { kind: 'sphere'; center?: THREE.Vector3 | [number, number, number]; radius?: number }
  | { kind: 'disc'; center?: THREE.Vector3 | [number, number, number]; radius?: number }
  | { kind: 'spline'; points: Array<THREE.Vector3 | [number, number, number]>; radius?: number };

export interface ParticleSystemOptions {
  preset?: ParticlePreset; // default 'fireflies'
  count?: number; // default 180
  shape?: ParticleEmitterShape;
  color?: THREE.ColorRepresentation;
  secondaryColor?: THREE.ColorRepresentation;
  size?: number;
  sizeVariance?: number; // [0..1], default 0.45
  speed?: number; // default 1.0
  opacity?: number; // [0..1]
  turbulence?: number; // default 1.0
  wind?: THREE.Vector3 | [number, number, number];
  blending?: THREE.Blending;
  seed?: number; // default 42
  name?: string;
}

export interface ParticleSystemHandle {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.InstancedBufferGeometry;
  readonly material: THREE.ShaderMaterial;
  readonly count: number;
  update(dt: number, elapsed?: number): void;
  setOpacity(opacity: number): void;
  setWind(wind: THREE.Vector3 | [number, number, number]): void;
  dispose(): void;
}

interface PresetDefaults {
  id: number;
  color: string;
  secondaryColor: string;
  size: number;
  opacity: number;
  blending: THREE.Blending;
  defaultWind: [number, number, number];
  driftMargin: number;
  defaultVolumeHeight: number;
}

const PRESET_DEFAULTS: Record<ParticlePreset, PresetDefaults> = {
  fireflies: {
    id: 0,
    color: '#ffe87a',
    secondaryColor: '#9dff61',
    size: 0.18,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    defaultWind: [0.05, 0.02, 0.03],
    driftMargin: 2.2,
    defaultVolumeHeight: 2.6,
  },
  'dust-motes': {
    id: 1,
    color: '#fff2d1',
    secondaryColor: '#d9e6f5',
    size: 0.075,
    opacity: 0.46,
    blending: THREE.NormalBlending,
    defaultWind: [0.08, 0.01, 0.04],
    driftMargin: 1.5,
    defaultVolumeHeight: 4.0,
  },
  leaves: {
    id: 2,
    color: '#cc6a28',
    secondaryColor: '#759134',
    size: 0.28,
    opacity: 0.92,
    blending: THREE.NormalBlending,
    defaultWind: [0.45, -0.55, 0.18],
    driftMargin: 3.5,
    defaultVolumeHeight: 8.0,
  },
  embers: {
    id: 3,
    color: '#ff8c2b',
    secondaryColor: '#ff3614',
    size: 0.12,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    defaultWind: [0.18, 1.15, 0.1],
    driftMargin: 3.5,
    defaultVolumeHeight: 5.0,
  },
  mist: {
    id: 4,
    color: '#e1ebf2',
    secondaryColor: '#b9ccd9',
    size: 2.8,
    opacity: 0.2,
    blending: THREE.NormalBlending,
    defaultWind: [0.3, 0.05, 0.12],
    driftMargin: 4.0,
    defaultVolumeHeight: 2.0,
  },
  spray: {
    id: 5,
    color: '#eef8fc',
    secondaryColor: '#b8deea',
    size: 0.44,
    opacity: 0.56,
    blending: THREE.NormalBlending,
    defaultWind: [0.22, 0.35, 0.22],
    driftMargin: 3.5,
    defaultVolumeHeight: 2.5,
  },
  rain: {
    id: 6,
    color: '#c7dff2',
    secondaryColor: '#94b7d4',
    size: 0.46,
    opacity: 0.54,
    blending: THREE.NormalBlending,
    defaultWind: [0.35, -7.5, 0.15],
    driftMargin: 4.0,
    defaultVolumeHeight: 14.0,
  },
  snow: {
    id: 7,
    color: '#f4f8fc',
    secondaryColor: '#d4e5f7',
    size: 0.14,
    opacity: 0.85,
    blending: THREE.NormalBlending,
    defaultWind: [0.28, -0.75, 0.15],
    driftMargin: 3.5,
    defaultVolumeHeight: 12.0,
  },
  butterflies: {
    id: 8,
    color: '#f7a43b',
    secondaryColor: '#67c6eb',
    size: 0.3,
    opacity: 0.96,
    blending: THREE.NormalBlending,
    defaultWind: [0.12, 0.06, 0.08],
    driftMargin: 2.6,
    defaultVolumeHeight: 2.4,
  },
};

function createSeededRng(seed: number): () => number {
  let state = (seed | 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967295;
  };
}

function toVec3(
  v: THREE.Vector3 | [number, number, number] | undefined,
  fallback: [number, number, number],
): THREE.Vector3 {
  if (!v) return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function sampleEmitterPoints(
  shape: ParticleEmitterShape,
  count: number,
  rng: () => number,
): { positions: Float32Array; min: THREE.Vector3; max: THREE.Vector3; volumeHeight: number } {
  const positions = new Float32Array(count * 3);
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  let volumeHeight = 4.0;

  if (shape.kind === 'box') {
    const center = toVec3(shape.center, [0, 0, 0]);
    const sx = Math.max(0.05, shape.size?.[0] ?? 14);
    const sy = Math.max(0.05, shape.size?.[1] ?? 4);
    const sz = Math.max(0.05, shape.size?.[2] ?? 14);
    volumeHeight = sy;
    for (let i = 0; i < count; i++) {
      const px = center.x + (rng() - 0.5) * sx;
      const py = center.y + (rng() - 0.5) * sy;
      const pz = center.z + (rng() - 0.5) * sz;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      min.min(new THREE.Vector3(px, py, pz));
      max.max(new THREE.Vector3(px, py, pz));
    }
  } else if (shape.kind === 'sphere') {
    const center = toVec3(shape.center, [0, 0, 0]);
    const radius = Math.max(0.05, shape.radius ?? 6);
    volumeHeight = radius * 2;
    for (let i = 0; i < count; i++) {
      const u = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const r = radius * Math.cbrt(rng());
      const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));
      const px = center.x + r * sinTheta * Math.cos(phi);
      const py = center.y + r * u;
      const pz = center.z + r * sinTheta * Math.sin(phi);
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      min.min(new THREE.Vector3(px, py, pz));
      max.max(new THREE.Vector3(px, py, pz));
    }
  } else if (shape.kind === 'disc') {
    const center = toVec3(shape.center, [0, 0, 0]);
    const radius = Math.max(0.05, shape.radius ?? 6);
    volumeHeight = Math.max(1.5, radius * 0.6);
    for (let i = 0; i < count; i++) {
      const angle = rng() * Math.PI * 2;
      const r = radius * Math.sqrt(rng());
      const px = center.x + Math.cos(angle) * r;
      const py = center.y + (rng() - 0.5) * 0.35;
      const pz = center.z + Math.sin(angle) * r;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      min.min(new THREE.Vector3(px, py, pz));
      max.max(new THREE.Vector3(px, py, pz));
    }
  } else {
    // spline
    if (!Array.isArray(shape.points) || shape.points.length < 2) {
      throw new Error('[stageblock/fx] spline emitter shape requires at least 2 points.');
    }
    const pts = shape.points.map((p) => toVec3(p, [0, 0, 0]));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    const radius = Math.max(0.05, shape.radius ?? 1.5);
    const samplePt = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      curve.getPointAt(rng(), samplePt);
      const u = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const r = radius * Math.cbrt(rng());
      const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));
      const px = samplePt.x + r * sinTheta * Math.cos(phi);
      const py = samplePt.y + r * u;
      const pz = samplePt.z + r * sinTheta * Math.sin(phi);
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      min.min(new THREE.Vector3(px, py, pz));
      max.max(new THREE.Vector3(px, py, pz));
    }
    volumeHeight = Math.max(2.0, max.y - min.y + radius * 2);
  }

  return { positions, min, max, volumeHeight };
}

/**
 * Creates a single-draw-call GPU instanced particle system supporting 9 presets
 * (`fireflies`, `dust-motes`, `leaves`, `embers`, `mist`, `spray`, `rain`, `snow`, `butterflies`)
 * and 4 emitter shapes (`box`, `sphere`, `disc`, `spline`).
 */
export function createParticleSystem(opts: ParticleSystemOptions = {}): ParticleSystemHandle {
  const preset: ParticlePreset = opts.preset ?? 'fireflies';
  const defaults = PRESET_DEFAULTS[preset];
  const count = Math.max(1, Math.round(opts.count ?? 180));
  const seed = Math.round(opts.seed ?? 42);
  const size = Math.max(0.005, opts.size ?? defaults.size);
  const sizeVariance = THREE.MathUtils.clamp(opts.sizeVariance ?? 0.45, 0, 1);
  const speed = Math.max(0, opts.speed ?? 1.0);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? defaults.opacity, 0, 1);
  const turbulence = Math.max(0, opts.turbulence ?? 1.0);
  const blending = opts.blending ?? defaults.blending;
  const color = new THREE.Color(opts.color ?? defaults.color);
  const secondaryColor = new THREE.Color(opts.secondaryColor ?? defaults.secondaryColor);
  const wind = toVec3(opts.wind, defaults.defaultWind);

  const shape: ParticleEmitterShape = opts.shape ?? {
    kind: 'box',
    center: [0, defaults.defaultVolumeHeight * 0.5, 0],
    size: [14, defaults.defaultVolumeHeight, 14],
  };

  const rng = createSeededRng(seed);
  const { positions: seedPositions, min, max, volumeHeight } = sampleEmitterPoints(
    shape,
    count,
    rng,
  );

  const phaseSizes = new Float32Array(count * 4);
  const velocities = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const phase = rng();
    const scaleJitter = 1.0 + (rng() * 2 - 1) * sizeVariance;
    const colorMix = rng();
    const lifeOffset = rng();
    phaseSizes[i * 4] = phase;
    phaseSizes[i * 4 + 1] = Math.max(0.1, scaleJitter);
    phaseSizes[i * 4 + 2] = colorMix;
    phaseSizes[i * 4 + 3] = lifeOffset;

    // Random unit-ish vector per particle for directional jitter & spray bursts
    const theta = rng() * Math.PI * 2;
    const z = rng() * 2 - 1;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    velocities[i * 3] = r * Math.cos(theta);
    velocities[i * 3 + 1] = z;
    velocities[i * 3 + 2] = r * Math.sin(theta);
  }

  // Indexed unit quad geometry
  const geometry = new THREE.InstancedBufferGeometry();
  const basePos = new Float32Array([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0,
  ]);
  const baseUv = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  const baseIndex = [0, 1, 2, 0, 2, 3];

  geometry.setAttribute('position', new THREE.BufferAttribute(basePos, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(baseUv, 2));
  geometry.setIndex(baseIndex);
  geometry.setAttribute('aSeedPos', new THREE.InstancedBufferAttribute(seedPositions, 3));
  geometry.setAttribute('aPhaseSize', new THREE.InstancedBufferAttribute(phaseSizes, 4));
  geometry.setAttribute('aVel', new THREE.InstancedBufferAttribute(velocities, 3));
  geometry.instanceCount = count;

  // Compute boundingSphere over emitter volume + drift range
  const margin = defaults.driftMargin + size * 2.5 + wind.length() * 0.5;
  const center = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);
  const halfDiag = new THREE.Vector3().subVectors(max, min).multiplyScalar(0.5).length();
  const boundRadius = Math.max(1.0, halfDiag + margin);
  geometry.boundingSphere = new THREE.Sphere(center, boundRadius);
  geometry.boundingBox = new THREE.Box3(
    min.clone().addScalar(-margin),
    max.clone().addScalar(margin),
  );

  const useFog = blending !== THREE.AdditiveBlending;
  const uniforms: Record<string, THREE.IUniform<unknown>> = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uPreset: { value: defaults.id },
      uColor: { value: color },
      uSecondaryColor: { value: secondaryColor },
      uSize: { value: size },
      uSpeed: { value: speed },
      uOpacity: { value: opacity },
      uTurbulence: { value: turbulence },
      uWind: { value: wind },
      uVolumeHeight: { value: Math.max(1.0, volumeHeight) },
    },
  ]);

  const material = new THREE.ShaderMaterial({
    name: `${opts.name ?? `stageblock_fx_${preset}`}_material`,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending,
    fog: useFog,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute vec3 aSeedPos;
      attribute vec4 aPhaseSize;
      attribute vec3 aVel;

      uniform float uTime;
      uniform float uPreset;
      uniform float uSize;
      uniform float uSpeed;
      uniform float uTurbulence;
      uniform vec3 uWind;
      uniform float uVolumeHeight;

      varying vec2 vUv;
      varying float vAlphaFade;
      varying float vColorMix;
      varying float vPhase;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vUv = uv;
        float phase = aPhaseSize.x;
        float scaleMul = aPhaseSize.y;
        vColorMix = aPhaseSize.z;
        vPhase = phase;

        float t = uTime * uSpeed;
        float ph = phase * 6.2831853;
        float lifeOff = aPhaseSize.w;

        vec3 localCenter = aSeedPos;
        float quadScale = uSize * scaleMul;
        float alphaFade = 1.0;

        vec3 camRight = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
        vec3 camUp = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
        vec3 localQuad = ( camRight * position.x + camUp * position.y ) * quadScale;

        int pid = int( floor( uPreset + 0.5 ) );

        if ( pid == 0 ) {
          // fireflies: wandering orbital drift + pulsing glow
          float f1 = 0.55 + 0.45 * aVel.x;
          float f2 = 0.42 + 0.35 * aVel.z;
          vec3 drift = vec3(
            sin( t * f1 + ph ) * 0.9 + cos( t * 0.31 + ph * 1.7 ) * 0.45,
            sin( t * f2 + ph * 1.3 ) * 0.55 + sin( t * 0.22 + ph ) * 0.25,
            cos( t * f1 * 0.85 + ph * 2.1 ) * 0.9 + sin( t * 0.27 + ph ) * 0.45
          ) * uTurbulence;
          localCenter += drift + uWind * sin( t * 0.2 + ph ) * 0.5;
          float pulse = 0.35 + 0.65 * pow( 0.5 + 0.5 * sin( t * ( 1.8 + phase * 1.6 ) + ph * 2.0 ), 2.0 );
          alphaFade = pulse;
          localQuad *= ( 0.75 + 0.45 * pulse );
        } else if ( pid == 1 ) {
          // dust-motes: gentle floating Brownian shimmer
          vec3 drift = vec3(
            sin( t * 0.35 + ph ) * 0.5 + sin( t * 0.17 + ph * 2.3 ) * 0.35,
            sin( t * 0.28 + ph * 1.6 ) * 0.4,
            cos( t * 0.31 + ph * 1.9 ) * 0.5
          ) * uTurbulence;
          localCenter += drift + uWind * ( fract( t * 0.04 + lifeOff ) - 0.5 ) * 2.0;
          alphaFade = 0.5 + 0.5 * sin( t * 0.9 + ph * 3.0 );
        } else if ( pid == 2 ) {
          // leaves: cyclical falling with horizontal flutter + 3D tumbling quad
          float cycle = fract( t * ( 0.14 + 0.06 * phase ) + lifeOff );
          float fallSpan = max( uVolumeHeight, 3.0 );
          localCenter.y += ( 0.5 - cycle ) * fallSpan;
          localCenter.x += uWind.x * cycle * 2.4 + sin( t * 1.4 + ph ) * 0.75 * uTurbulence;
          localCenter.z += uWind.z * cycle * 2.4 + cos( t * 1.15 + ph * 1.4 ) * 0.75 * uTurbulence;
          alphaFade = smoothstep( 0.0, 0.14, cycle ) * ( 1.0 - smoothstep( 0.82, 1.0, cycle ) );

          float a1 = t * ( 1.8 + phase ) + ph;
          float a2 = t * ( 1.3 + aVel.x * 0.6 ) + ph * 1.7;
          vec3 bRight = normalize( vec3( cos( a1 ), sin( a2 ) * 0.65, sin( a1 ) ) );
          vec3 rawUp = cross( bRight, vec3( sin( a2 ), cos( a1 ) * 0.5, cos( a2 ) ) );
          vec3 bUp = length( rawUp ) > 1e-4
            ? normalize( rawUp )
            : normalize( cross( bRight, abs( bRight.x ) > 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
          localQuad = ( bRight * position.x + bUp * position.y ) * quadScale;
        } else if ( pid == 3 ) {
          // embers: rising updraft + swirling curl
          float cycle = fract( t * ( 0.28 + 0.16 * phase ) + lifeOff );
          float riseSpan = max( uVolumeHeight, 3.0 );
          localCenter.y += cycle * riseSpan * max( uWind.y, 0.6 );
          localCenter.x += uWind.x * cycle * 1.8 + sin( t * 2.6 + cycle * 6.0 + ph ) * 0.45 * uTurbulence;
          localCenter.z += uWind.z * cycle * 1.8 + cos( t * 2.3 + cycle * 5.0 + ph ) * 0.45 * uTurbulence;
          float flicker = 0.65 + 0.35 * sin( t * 9.0 + ph * 5.0 );
          alphaFade = smoothstep( 0.0, 0.12, cycle ) * ( 1.0 - smoothstep( 0.65, 1.0, cycle ) ) * flicker;
          localQuad *= mix( 1.1, 0.35, cycle );
        } else if ( pid == 4 ) {
          // mist: large slow billowing puffs
          float cycle = fract( t * 0.045 + lifeOff );
          localCenter += uWind * ( cycle - 0.5 ) * 6.0;
          localCenter.y += sin( t * 0.3 + ph ) * 0.35 * uTurbulence;
          localCenter.x += cos( t * 0.22 + ph * 1.3 ) * 0.6 * uTurbulence;
          alphaFade = smoothstep( 0.0, 0.25, cycle ) * ( 1.0 - smoothstep( 0.7, 1.0, cycle ) );
          localQuad *= mix( 0.85, 1.3, cycle );
        } else if ( pid == 5 ) {
          // spray: ballistic splash arc from emitter
          float cycle = fract( t * ( 0.55 + 0.25 * phase ) + lifeOff );
          vec3 burstVel = vec3( aVel.x * 1.35, abs( aVel.y ) * 2.1 + 1.2, aVel.z * 1.35 ) + uWind;
          float g = 4.2;
          localCenter += burstVel * cycle + vec3( 0.0, -0.5 * g * cycle * cycle, 0.0 );
          alphaFade = smoothstep( 0.0, 0.12, cycle ) * ( 1.0 - smoothstep( 0.55, 1.0, cycle ) );
          localQuad *= mix( 0.55, 1.45, cycle );
        } else if ( pid == 6 ) {
          // rain: fast downward velocity-aligned streak
          float cycle = fract( t * ( 1.15 + 0.3 * phase ) + lifeOff );
          float fallSpan = max( uVolumeHeight, 8.0 );
          vec3 fallVel = vec3( uWind.x * 0.45, min( uWind.y, -4.5 ), uWind.z * 0.45 );
          localCenter += vec3( fallVel.x, 0.0, fallVel.z ) * ( cycle - 0.5 ) * 1.4;
          localCenter.y += ( 0.5 - cycle ) * fallSpan;
          alphaFade = smoothstep( 0.0, 0.08, cycle ) * ( 1.0 - smoothstep( 0.88, 1.0, cycle ) );

          vec3 rainWorldCenter = ( modelMatrix * vec4( localCenter, 1.0 ) ).xyz;
          vec3 vDir = normalize( fallVel );
          vec3 toCam = normalize( cameraPosition - rainWorldCenter );
          vec3 vSide = normalize( cross( vDir, toCam ) + vec3( 0.0001, 0.0, 0.0 ) );
          localQuad = vSide * ( position.x * quadScale * 0.09 ) - vDir * ( position.y * quadScale * 1.35 );
        } else if ( pid == 7 ) {
          // snow: gentle drifting fall with cross-breeze sway
          float cycle = fract( t * ( 0.11 + 0.05 * phase ) + lifeOff );
          float fallSpan = max( uVolumeHeight, 6.0 );
          localCenter.y += ( 0.5 - cycle ) * fallSpan;
          localCenter.x += uWind.x * ( cycle - 0.5 ) * 4.0 + sin( t * 0.95 + ph ) * 0.65 * uTurbulence;
          localCenter.z += uWind.z * ( cycle - 0.5 ) * 4.0 + cos( t * 0.85 + ph * 1.5 ) * 0.65 * uTurbulence;
          alphaFade = smoothstep( 0.0, 0.12, cycle ) * ( 1.0 - smoothstep( 0.84, 1.0, cycle ) );
        } else {
          // butterflies: fluttering flight path + wing-flap fold along local X
          float w1 = 0.75 + 0.4 * aVel.x;
          float w2 = 0.6 + 0.35 * aVel.z;
          vec3 pNow = vec3(
            sin( t * w1 + ph ) * 1.35 + cos( t * 0.4 + ph ) * 0.45,
            sin( t * w2 * 1.4 + ph * 1.3 ) * 0.55 + abs( sin( t * 2.2 + ph ) ) * 0.25,
            cos( t * w1 * 0.9 + ph * 2.0 ) * 1.35
          ) * uTurbulence;
          vec3 pVel = vec3(
            cos( t * w1 + ph ) * w1 * 1.35,
            cos( t * w2 * 1.4 + ph * 1.3 ) * w2 * 0.77,
            -sin( t * w1 * 0.9 + ph * 2.0 ) * w1 * 1.2
          );
          localCenter += pNow + uWind * sin( t * 0.25 + ph ) * 0.5;
          vec3 fwd = normalize( pVel + vec3( 0.001, 0.0, 0.001 ) );
          vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), fwd ) + vec3( 0.001, 0.0, 0.0 ) );
          vec3 bUp = cross( fwd, side );

          float flap = sin( t * 14.0 + ph * 4.0 ) * 0.78;
          float wingSpan = position.x * cos( flap * 0.4 );
          float wingLift = abs( position.x ) * flap;
          localQuad = ( side * wingSpan + fwd * position.y + bUp * wingLift ) * quadScale;
        }

        vAlphaFade = alphaFade;

        vec3 worldCenter = ( modelMatrix * vec4( localCenter, 1.0 ) ).xyz;
        vec4 worldPosition = vec4( worldCenter + localQuad, 1.0 );
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uSecondaryColor;
      uniform float uOpacity;
      uniform float uPreset;

      varying vec2 vUv;
      varying float vAlphaFade;
      varying float vColorMix;
      varying float vPhase;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>

      void main() {
        #include <logdepthbuf_fragment>

        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        int pid = int( floor( uPreset + 0.5 ) );
        float shapeMask = 0.0;

        if ( pid == 0 ) {
          // fireflies: crisp hot core + soft halo
          float core = exp( -r * r * 14.0 );
          float halo = exp( -r * r * 4.2 ) * 0.55;
          shapeMask = clamp( core + halo, 0.0, 1.0 ) * smoothstep( 1.0, 0.65, r );
        } else if ( pid == 2 ) {
          // leaves: tapered oval leaf silhouette with subtle central vein
          vec2 lp = vec2( p.x * 1.45, p.y );
          float leafDist = length( lp + vec2( 0.0, -0.15 * lp.x * lp.x ) );
          shapeMask = 1.0 - smoothstep( 0.78, 0.96, leafDist );
        } else if ( pid == 6 ) {
          // rain: vertical tapered streak
          float sx = 1.0 - smoothstep( 0.2, 0.95, abs( p.x ) );
          float sy = 1.0 - smoothstep( 0.35, 1.0, abs( p.y ) );
          shapeMask = sx * sy;
        } else if ( pid == 8 ) {
          // butterflies: dual-wing silhouette
          float ax = abs( p.x );
          float wing = smoothstep( 0.04, 0.16, ax ) * ( 1.0 - smoothstep( 0.75, 0.98, length( vec2( ( ax - 0.45 ) * 1.4, p.y * 1.15 - 0.15 * ax ) ) ) );
          float lowerWing = smoothstep( 0.04, 0.15, ax ) * ( 1.0 - smoothstep( 0.55, 0.8, length( vec2( ( ax - 0.35 ) * 1.6, p.y * 1.4 + 0.35 ) ) ) );
          float body = ( 1.0 - smoothstep( 0.06, 0.13, ax ) ) * ( 1.0 - smoothstep( 0.45, 0.7, abs( p.y ) ) );
          shapeMask = clamp( max( max( wing, lowerWing ), body ), 0.0, 1.0 );
        } else if ( pid == 4 || pid == 5 ) {
          // mist / spray: ultra-soft radial puff
          shapeMask = pow( clamp( 1.0 - r, 0.0, 1.0 ), 1.85 );
        } else {
          // dust-motes, embers, snow: soft circular disc
          shapeMask = smoothstep( 1.0, 0.22, r );
        }

        float finalAlpha = shapeMask * vAlphaFade * uOpacity;
        if ( finalAlpha < 0.004 ) discard;

        vec3 baseCol = mix( uColor, uSecondaryColor, vColorMix );
        if ( pid == 0 || pid == 3 ) {
          // Hot core boost for additive fireflies & embers
          baseCol += vec3( 0.25 ) * smoothstep( 0.55, 0.0, r );
        }

        gl_FragColor = vec4( baseCol, finalAlpha );

        #include <fog_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? `stageblock_fx_${preset}`;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.stageblock = {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
    excludeFromGtao: true,
  };

  let simTime = 0;

  return {
    mesh,
    geometry,
    material,
    count,
    update(dt: number, elapsed?: number) {
      if (elapsed !== undefined && Number.isFinite(elapsed)) {
        simTime = elapsed;
      } else {
        simTime += dt;
      }
      material.uniforms.uTime.value = simTime;
    },
    setOpacity(nextOpacity: number) {
      material.uniforms.uOpacity.value = THREE.MathUtils.clamp(nextOpacity, 0, 1);
    },
    setWind(nextWind: THREE.Vector3 | [number, number, number]) {
      const target = material.uniforms.uWind.value as THREE.Vector3;
      if (Array.isArray(nextWind)) {
        target.set(nextWind[0], nextWind[1], nextWind[2]);
      } else {
        target.copy(nextWind);
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
