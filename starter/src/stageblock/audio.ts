import * as THREE from 'three';
import type { StageHandle } from './stage';
import type { PhysicalSkyHandle } from './sky';

export type WaterAudioKind = 'ocean-surf' | 'river' | 'waterfall';

export type AmbientAudioPreset = 'forest' | 'rain' | 'urban-night' | 'interior-room';

export type FootstepSurfaceKind = 'stone' | 'wood' | 'grass' | 'water' | 'gravel';

export interface WaterAudioZoneOptions {
  /** Optional unique identifier for later removal/updating (auto-assigned if omitted). */
  id?: string;
  /** World-space origin of the water emitter. */
  position: THREE.Vector3 | [number, number, number];
  /** Audible radius in meters (smooth rolloff out to `radius * 1.35`). */
  radius: number;
  /** Synthesized water sound profile. */
  kind: WaterAudioKind;
  /** Relative zone volume in `[0..2]` (default `0.55`). */
  volume?: number;
  /** Distance rolloff shaping exponent (default `1.25`). */
  falloff?: number;
}

export interface SkyWindCouplingOptions {
  /** Base stereo wind volume multiplier in `[0..2]` (default `0.42`). */
  baseVolume?: number;
  /** Gust modulation intensity in `[0..1.5]` (default `0.65`). */
  gustStrength?: number;
  /** Fallback nominal wind speed when sky has no animated clouds (default `0.02`). */
  fallbackWindSpeed?: number;
}

export type SkyWindCouplingTarget =
  | Pick<PhysicalSkyHandle, 'cloudUniforms'> & Partial<Pick<PhysicalSkyHandle, 'getTime'>>
  | {
      cloudUniforms?: Record<string, THREE.IUniform<unknown>>;
      getTime?: () => number;
      windSpeed?: number;
    };

export interface SoundscapeStageLike {
  camera: THREE.Camera;
  onTick?: StageHandle['onTick'];
}

export interface SoundscapeOptions {
  /** Master volume in `[0..1]` (default `0.65`). */
  masterVolume?: number;
  /** Start muted (default `false`). */
  muted?: boolean;
  /** Automatically subscribe to `stage.onTick` if present (default `true`). */
  autoTick?: boolean;
  /** Defer `AudioContext` creation/resume until first pointer/key/touch gesture (default `true`). */
  unlockOnGesture?: boolean;
  /** Optional DOM target for gesture unlock listeners (defaults to `window` in browsers). */
  gestureTarget?: EventTarget | null;
  /** Force muted/no-op headless mode (defaults to auto-detecting missing WebAudio or Node). */
  headless?: boolean;
  /** Attach a `THREE.AudioListener` to `stage.camera` once unlocked (default `true`). */
  attachListener?: boolean;
}

export interface SoundscapeHandle {
  /** Attached `THREE.AudioListener` when WebAudio is active in a browser (`null` in headless/pre-unlock). */
  readonly listener: THREE.AudioListener | null;
  /** Active WebAudio `AudioContext` (`null` in headless or before gesture unlock). */
  readonly context: AudioContext | null;
  /** True when running in Node or headless/no-WebAudio mode. */
  readonly isHeadless: boolean;
  /** True once WebAudio context has been created and resumed. */
  readonly isUnlocked: boolean;
  /** Couple procedural stereo wind synthesis to a `PhysicalSkyHandle` (returns unsubscribe callback). */
  coupleSkyWind(sky: SkyWindCouplingTarget, opts?: SkyWindCouplingOptions): () => void;
  /** Register a spatially attenuated procedural water zone (returns zone ID). */
  addWaterZone(opts: WaterAudioZoneOptions): string;
  /** Remove and stop a previously registered water zone by ID. */
  removeWaterZone(id: string): boolean;
  /** Add a procedural ambient soundscape layer (returns removal callback). */
  addAmbientPreset(preset: AmbientAudioPreset, volume?: number): () => void;
  /** Synthesize a one-shot procedural footstep transient for the given surface material. */
  triggerFootstep(
    surface?: FootstepSurfaceKind,
    opts?: { volume?: number; speed?: number },
  ): void;
  /** Set master output volume in `[0..1]`. */
  setMasterVolume(volume: number): void;
  /** Read current master output volume in `[0..1]`. */
  getMasterVolume(): number;
  /** Mute or unmute all soundscape output smoothly without clicks. */
  setMuted(muted: boolean): void;
  /** Read current muted state. */
  isMuted(): boolean;
  /** Manually attempt to create and unlock the WebAudio context (returns `true` if running). */
  unlock(): Promise<boolean>;
  /** Advance procedural LFOs, spatial zone attenuation, wind gusts, and forest birds. */
  update(dt: number, elapsed?: number): void;
  /** Stop all oscillators/buffers, detach listeners, and release WebAudio resources. */
  dispose(): void;
}

type AudioContextCtor = typeof AudioContext;

interface SharedNoiseBuffers {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
}

interface WaterZoneEntry {
  id: string;
  position: THREE.Vector3;
  radius: number;
  kind: WaterAudioKind;
  volume: number;
  falloff: number;
  phase: number;
  // Runtime WebAudio nodes (created lazily on unlock)
  nodes?: {
    sources: AudioBufferSourceNode[];
    lowFilter: BiquadFilterNode;
    highFilter: BiquadFilterNode;
    lowGain: GainNode;
    highGain: GainNode;
    zoneGain: GainNode;
    panner: StereoPannerNode | null;
    all: AudioNode[];
  };
}

interface AmbientLayerEntry {
  id: number;
  preset: AmbientAudioPreset;
  volume: number;
  nextChirpTime: number;
  nodes?: {
    sources: AudioScheduledSourceNode[];
    primaryFilter: BiquadFilterNode;
    layerGain: GainNode;
    all: AudioNode[];
  };
}

interface SkyWindBinding {
  sky: SkyWindCouplingTarget;
  baseVolume: number;
  gustStrength: number;
  fallbackWindSpeed: number;
  prevOffset: THREE.Vector2 | null;
  smoothedSpeed: number;
  nodes?: {
    sources: AudioBufferSourceNode[];
    lowFilter: BiquadFilterNode;
    highFilter: BiquadFilterNode;
    rumbleFilter: BiquadFilterNode;
    lowGain: GainNode;
    highGain: GainNode;
    rumbleGain: GainNode;
    windGain: GainNode;
    panner: StereoPannerNode | null;
    all: AudioNode[];
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function toVec3(v: THREE.Vector3 | [number, number, number]): THREE.Vector3 {
  return Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : v.clone();
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getAudioContextConstructor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function detectHeadlessEnvironment(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  if (!getAudioContextConstructor()) {
    return true;
  }
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    if (/HeadlessChrome|PhantomJS/i.test(ua)) {
      return true;
    }
  }
  return false;
}

function crossfadeLoopTail(
  src: Float32Array,
  dst: Float32Array,
  length: number,
  fadeSamples: number,
): void {
  const f = Math.min(fadeSamples, Math.floor(length / 4), src.length - length);
  for (let i = 0; i < length; i++) {
    dst[i] = src[i];
  }
  for (let i = 0; i < f; i++) {
    const t = i / f;
    dst[i] = src[i] * t + src[length + i] * (1 - t);
  }
}

function createNoiseBuffers(ctx: AudioContext): SharedNoiseBuffers {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const durationSec = 4;
  const length = Math.floor(sampleRate * durationSec);
  const fadeSamples = Math.floor(sampleRate * 0.08);
  const totalLen = length + fadeSamples;
  const rand = mulberry32(0x57a6eb10);

  const white = ctx.createBuffer(2, length, sampleRate);
  const pink = ctx.createBuffer(2, length, sampleRate);
  const brown = ctx.createBuffer(2, length, sampleRate);
  const wTmp = new Float32Array(totalLen);
  const pTmp = new Float32Array(totalLen);
  const bTmp = new Float32Array(totalLen);

  for (let ch = 0; ch < 2; ch++) {
    const wData = white.getChannelData(ch);
    const pData = pink.getChannelData(ch);
    const bData = brown.getChannelData(ch);

    // Paul Kellet's 7-pole pink noise filter state
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let brownState = 0;

    for (let i = 0; i < totalLen; i++) {
      const w = rand() * 2 - 1;
      wTmp[i] = w * 0.7;

      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      const pSample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      pTmp[i] = clamp(pSample, -1, 1);

      // Leaky integrator for brown noise (naturally prevents DC drift)
      brownState = (brownState + 0.025 * w) / 1.02;
      bTmp[i] = clamp(brownState * 3.2, -1, 1);
    }

    crossfadeLoopTail(wTmp, wData, length, fadeSamples);
    crossfadeLoopTail(pTmp, pData, length, fadeSamples);
    crossfadeLoopTail(bTmp, bData, length, fadeSamples);
  }

  return { white, pink, brown };
}

function createStereoPannerSafe(ctx: AudioContext): StereoPannerNode | null {
  if (typeof ctx.createStereoPanner === 'function') {
    try {
      return ctx.createStereoPanner();
    } catch {
      return null;
    }
  }
  return null;
}

function createLoopingSource(
  ctx: AudioContext,
  buffer: AudioBuffer,
  playbackRate = 1.0,
  offsetSec = 0,
): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.playbackRate.value = playbackRate;
  const startOffset = buffer.duration > 0 ? ((offsetSec % buffer.duration) + buffer.duration) % buffer.duration : 0;
  src.start(0, startOffset);
  return src;
}

function stopAndDisconnectNodes(
  sources: AudioScheduledSourceNode[],
  nodes: AudioNode[],
): void {
  for (const s of sources) {
    try {
      s.stop();
    } catch {
      // Ignore already stopped sources
    }
    try {
      s.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
  for (const n of nodes) {
    try {
      n.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}

/**
 * Creates a zero-dependency procedural WebAudio soundscape coupled to a Stageblock stage.
 * Defers `AudioContext` creation/resume until first user gesture and operates as a clean
 * no-op in Node or headless Chrome so automated visual audits never emit console warnings.
 */
export function createSoundscape(
  stage: SoundscapeStageLike,
  opts: SoundscapeOptions = {},
): SoundscapeHandle {
  const isHeadless = opts.headless ?? detectHeadlessEnvironment();
  const unlockOnGesture = opts.unlockOnGesture ?? true;
  const attachListener = opts.attachListener ?? true;

  let masterVolume = clamp(opts.masterVolume ?? 0.65, 0, 1);
  let muted = Boolean(opts.muted);
  let disposed = false;
  let unlocked = false;
  let simTime = 0;
  let nextZoneId = 1;
  let nextAmbientId = 1;

  let ctx: AudioContext | null = null;
  let listener: THREE.AudioListener | null = null;
  let ownsContext = false;
  let masterGain: GainNode | null = null;
  let buffers: SharedNoiseBuffers | null = null;

  let windBinding: SkyWindBinding | null = null;
  const waterZones = new Map<string, WaterZoneEntry>();
  const ambientLayers = new Map<number, AmbientLayerEntry>();

  // Scratch vectors to avoid per-frame allocations
  const camWorldPos = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const toZone = new THREE.Vector3();
  const camQuat = new THREE.Quaternion();
  const stepRng = mulberry32(0x1337c0de);

  function applyMasterGain(immediate = false): void {
    if (!ctx || !masterGain) return;
    const target = muted ? 0 : masterVolume;
    const now = ctx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(now);
      if (immediate) {
        masterGain.gain.setValueAtTime(target, now);
      } else {
        masterGain.gain.setTargetAtTime(target, now, 0.035);
      }
    } catch {
      masterGain.gain.value = target;
    }
  }

  function buildWindNodes(binding: SkyWindBinding): void {
    if (!ctx || !masterGain || !buffers || binding.nodes) return;
    const lowSrc = createLoopingSource(ctx, buffers.pink, 0.92, 0.3);
    const highSrc = createLoopingSource(ctx, buffers.pink, 1.07, 1.9);
    const rumbleSrc = createLoopingSource(ctx, buffers.brown, 0.85, 0.8);

    const lowFilter = ctx.createBiquadFilter();
    lowFilter.type = 'bandpass';
    lowFilter.frequency.value = 260;
    lowFilter.Q.value = 1.4;

    const highFilter = ctx.createBiquadFilter();
    highFilter.type = 'bandpass';
    highFilter.frequency.value = 980;
    highFilter.Q.value = 2.2;

    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 140;
    rumbleFilter.Q.value = 0.7;

    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.35;
    const highGain = ctx.createGain();
    highGain.gain.value = 0.14;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.25;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.0001;
    windGain.gain.setTargetAtTime(binding.baseVolume, ctx.currentTime, 0.35);

    const panner = createStereoPannerSafe(ctx);

    lowSrc.connect(lowFilter).connect(lowGain).connect(windGain);
    highSrc.connect(highFilter).connect(highGain).connect(windGain);
    rumbleSrc.connect(rumbleFilter).connect(rumbleGain).connect(windGain);
    if (panner) {
      windGain.connect(panner).connect(masterGain);
    } else {
      windGain.connect(masterGain);
    }

    const all: AudioNode[] = [
      lowFilter,
      highFilter,
      rumbleFilter,
      lowGain,
      highGain,
      rumbleGain,
      windGain,
    ];
    if (panner) all.push(panner);

    binding.nodes = {
      sources: [lowSrc, highSrc, rumbleSrc],
      lowFilter,
      highFilter,
      rumbleFilter,
      lowGain,
      highGain,
      rumbleGain,
      windGain,
      panner,
      all,
    };
  }

  function buildWaterZoneNodes(zone: WaterZoneEntry): void {
    if (!ctx || !masterGain || !buffers || zone.nodes) return;

    const lowBuf = zone.kind === 'river' ? buffers.pink : buffers.brown;
    const highBuf = zone.kind === 'waterfall' ? buffers.white : buffers.pink;

    const lowSrc = createLoopingSource(ctx, lowBuf, zone.kind === 'ocean-surf' ? 0.82 : 1.0, zone.phase * 0.5);
    const highSrc = createLoopingSource(ctx, highBuf, zone.kind === 'river' ? 1.12 : 0.97, zone.phase * 1.1);

    const lowFilter = ctx.createBiquadFilter();
    const highFilter = ctx.createBiquadFilter();

    if (zone.kind === 'ocean-surf') {
      lowFilter.type = 'lowpass';
      lowFilter.frequency.value = 240;
      lowFilter.Q.value = 0.9;
      highFilter.type = 'bandpass';
      highFilter.frequency.value = 1050;
      highFilter.Q.value = 0.85;
    } else if (zone.kind === 'river') {
      lowFilter.type = 'bandpass';
      lowFilter.frequency.value = 540;
      lowFilter.Q.value = 1.1;
      highFilter.type = 'bandpass';
      highFilter.frequency.value = 1650;
      highFilter.Q.value = 1.5;
    } else {
      // waterfall
      lowFilter.type = 'lowpass';
      lowFilter.frequency.value = 260;
      lowFilter.Q.value = 0.8;
      highFilter.type = 'bandpass';
      highFilter.frequency.value = 1900;
      highFilter.Q.value = 0.65;
    }

    const lowGain = ctx.createGain();
    lowGain.gain.value = zone.kind === 'river' ? 0.42 : 0.68;
    const highGain = ctx.createGain();
    highGain.gain.value = zone.kind === 'waterfall' ? 0.45 : 0.28;

    const zoneGain = ctx.createGain();
    zoneGain.gain.value = 0;

    const panner = createStereoPannerSafe(ctx);

    lowSrc.connect(lowFilter).connect(lowGain).connect(zoneGain);
    highSrc.connect(highFilter).connect(highGain).connect(zoneGain);
    if (panner) {
      zoneGain.connect(panner).connect(masterGain);
    } else {
      zoneGain.connect(masterGain);
    }

    const all: AudioNode[] = [lowFilter, highFilter, lowGain, highGain, zoneGain];
    if (panner) all.push(panner);

    zone.nodes = {
      sources: [lowSrc, highSrc],
      lowFilter,
      highFilter,
      lowGain,
      highGain,
      zoneGain,
      panner,
      all,
    };
  }

  function buildAmbientLayerNodes(layer: AmbientLayerEntry): void {
    if (!ctx || !masterGain || !buffers || layer.nodes) return;

    const sources: AudioScheduledSourceNode[] = [];
    const all: AudioNode[] = [];
    const layerGain = ctx.createGain();
    layerGain.gain.value = 0.0001;
    layerGain.gain.setTargetAtTime(layer.volume, ctx.currentTime, 0.35);
    layerGain.connect(masterGain);
    all.push(layerGain);

    const primaryFilter = ctx.createBiquadFilter();
    all.push(primaryFilter);

    if (layer.preset === 'forest') {
      const rustleSrc = createLoopingSource(ctx, buffers.pink, 1.0, 0.6);
      primaryFilter.type = 'bandpass';
      primaryFilter.frequency.value = 920;
      primaryFilter.Q.value = 1.1;
      const rustleGain = ctx.createGain();
      rustleGain.gain.value = 0.28;
      rustleSrc.connect(primaryFilter).connect(rustleGain).connect(layerGain);
      sources.push(rustleSrc);
      all.push(rustleGain);
    } else if (layer.preset === 'rain') {
      const sheetSrc = createLoopingSource(ctx, buffers.pink, 1.04, 0.2);
      const mistSrc = createLoopingSource(ctx, buffers.white, 0.96, 1.4);
      const patterSrc = createLoopingSource(ctx, buffers.brown, 1.0, 2.3);

      primaryFilter.type = 'bandpass';
      primaryFilter.frequency.value = 2100;
      primaryFilter.Q.value = 0.65;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3400;

      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.value = 320;
      lp.Q.value = 0.9;

      const gSheet = ctx.createGain();
      gSheet.gain.value = 0.42;
      const gMist = ctx.createGain();
      gMist.gain.value = 0.14;
      const gPatter = ctx.createGain();
      gPatter.gain.value = 0.26;

      sheetSrc.connect(primaryFilter).connect(gSheet).connect(layerGain);
      mistSrc.connect(hp).connect(gMist).connect(layerGain);
      patterSrc.connect(lp).connect(gPatter).connect(layerGain);

      sources.push(sheetSrc, mistSrc, patterSrc);
      all.push(hp, lp, gSheet, gMist, gPatter);
    } else if (layer.preset === 'urban-night') {
      const bedSrc = createLoopingSource(ctx, buffers.brown, 0.9, 0.4);
      const airSrc = createLoopingSource(ctx, buffers.pink, 0.95, 1.7);
      const humOsc = ctx.createOscillator();
      humOsc.type = 'sine';
      humOsc.frequency.value = 60;
      humOsc.start();

      primaryFilter.type = 'lowpass';
      primaryFilter.frequency.value = 135;
      primaryFilter.Q.value = 0.7;

      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 480;
      airFilter.Q.value = 1.2;

      const gBed = ctx.createGain();
      gBed.gain.value = 0.55;
      const gAir = ctx.createGain();
      gAir.gain.value = 0.1;
      const gHum = ctx.createGain();
      gHum.gain.value = 0.018;

      bedSrc.connect(primaryFilter).connect(gBed).connect(layerGain);
      airSrc.connect(airFilter).connect(gAir).connect(layerGain);
      humOsc.connect(gHum).connect(layerGain);

      sources.push(bedSrc, airSrc, humOsc);
      all.push(airFilter, gBed, gAir, gHum);
    } else {
      // interior-room
      const toneSrc = createLoopingSource(ctx, buffers.brown, 0.85, 1.1);
      const airSrc = createLoopingSource(ctx, buffers.pink, 0.9, 2.5);

      primaryFilter.type = 'lowpass';
      primaryFilter.frequency.value = 190;
      primaryFilter.Q.value = 0.6;

      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 420;
      airFilter.Q.value = 1.4;

      const gTone = ctx.createGain();
      gTone.gain.value = 0.28;
      const gAir = ctx.createGain();
      gAir.gain.value = 0.06;

      toneSrc.connect(primaryFilter).connect(gTone).connect(layerGain);
      airSrc.connect(airFilter).connect(gAir).connect(layerGain);

      sources.push(toneSrc, airSrc);
      all.push(airFilter, gTone, gAir);
    }

    layer.nodes = {
      sources,
      primaryFilter,
      layerGain,
      all,
    };
  }

  function triggerForestBirdChirp(layerGain: GainNode): void {
    if (!ctx || muted || disposed) return;
    const now = ctx.currentTime;
    const notes = 2 + Math.floor(stepRng() * 2);
    const baseFreq = 2600 + stepRng() * 1400;

    for (let i = 0; i < notes; i++) {
      const t0 = now + i * (0.095 + stepRng() * 0.045);
      const dur = 0.065 + stepRng() * 0.04;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      const fStart = baseFreq * (0.92 + stepRng() * 0.16);
      const fEnd = fStart * (stepRng() > 0.5 ? 1.18 : 0.86);
      osc.frequency.setValueAtTime(fStart, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(400, fEnd), t0 + dur);

      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(0.032, t0 + dur * 0.25);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      osc.connect(env).connect(layerGain);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
      osc.onended = () => {
        try {
          osc.disconnect();
          env.disconnect();
        } catch {
          // Ignore cleanup errors
        }
      };
    }
  }

  function ensureAudioGraph(): boolean {
    if (disposed || isHeadless) return false;
    if (ctx && masterGain && buffers) return true;

    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return false;

    try {
      if (attachListener) {
        listener = new THREE.AudioListener();
        stage.camera.add(listener);
        ctx = listener.context;
        ownsContext = false;
      } else {
        ctx = new AudioCtx();
        ownsContext = true;
      }

      masterGain = ctx.createGain();
      masterGain.gain.value = muted ? 0 : masterVolume;
      if (listener) {
        masterGain.connect(listener.getInput());
      } else {
        masterGain.connect(ctx.destination);
      }

      buffers = createNoiseBuffers(ctx);

      // Materialize any layers registered before unlock
      if (windBinding) {
        buildWindNodes(windBinding);
      }
      for (const zone of waterZones.values()) {
        buildWaterZoneNodes(zone);
      }
      for (const layer of ambientLayers.values()) {
        buildAmbientLayerNodes(layer);
      }
      return true;
    } catch {
      // Gracefully fall back to silent no-op if browser blocks WebAudio construction
      ctx = null;
      masterGain = null;
      buffers = null;
      if (listener) {
        stage.camera.remove(listener);
        listener = null;
      }
      return false;
    }
  }

  async function unlock(): Promise<boolean> {
    if (disposed || isHeadless) return false;
    if (!ensureAudioGraph() || !ctx) return false;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
      if (disposed || !ctx) return false;
    }

    unlocked = ctx.state === 'running';
    if (unlocked) {
      removeGestureListeners();
      applyMasterGain(false);
    }
    return unlocked;
  }

  const gestureTarget: EventTarget | null =
    opts.gestureTarget !== undefined
      ? opts.gestureTarget
      : typeof window !== 'undefined'
        ? window
        : null;

  let gestureListenersAttached = false;
  const onUserGesture = (): void => {
    void unlock();
  };

  function attachGestureListeners(): void {
    if (isHeadless || !unlockOnGesture || !gestureTarget || gestureListenersAttached) return;
    gestureListenersAttached = true;
    gestureTarget.addEventListener('pointerdown', onUserGesture, { passive: true });
    gestureTarget.addEventListener('keydown', onUserGesture, { passive: true });
    gestureTarget.addEventListener('touchstart', onUserGesture, { passive: true });
  }

  function removeGestureListeners(): void {
    if (!gestureListenersAttached || !gestureTarget) return;
    gestureListenersAttached = false;
    gestureTarget.removeEventListener('pointerdown', onUserGesture);
    gestureTarget.removeEventListener('keydown', onUserGesture);
    gestureTarget.removeEventListener('touchstart', onUserGesture);
  }

  if (!isHeadless) {
    if (unlockOnGesture) {
      attachGestureListeners();
    } else {
      void unlock();
    }
  }

  function coupleSkyWind(
    sky: SkyWindCouplingTarget,
    coupleOpts: SkyWindCouplingOptions = {},
  ): () => void {
    if (disposed) return () => {};
    if (windBinding?.nodes) {
      stopAndDisconnectNodes(windBinding.nodes.sources, windBinding.nodes.all);
    }

    const binding: SkyWindBinding = {
      sky,
      baseVolume: clamp(coupleOpts.baseVolume ?? 0.42, 0, 2),
      gustStrength: clamp(coupleOpts.gustStrength ?? 0.65, 0, 1.5),
      fallbackWindSpeed: Math.max(0, coupleOpts.fallbackWindSpeed ?? 0.02),
      prevOffset: null,
      smoothedSpeed: Math.max(0, coupleOpts.fallbackWindSpeed ?? 0.02),
    };
    windBinding = binding;

    if (ctx && masterGain && buffers) {
      buildWindNodes(binding);
    }

    return () => {
      if (windBinding === binding) {
        if (binding.nodes) {
          stopAndDisconnectNodes(binding.nodes.sources, binding.nodes.all);
          binding.nodes = undefined;
        }
        windBinding = null;
      }
    };
  }

  let zoneSeq = 0;

  function addWaterZone(zoneOpts: WaterAudioZoneOptions): string {
    const seq = ++zoneSeq;
    const id = zoneOpts.id ?? `water_zone_${nextZoneId++}`;
    if (waterZones.has(id)) {
      removeWaterZone(id);
    }

    const entry: WaterZoneEntry = {
      id,
      position: toVec3(zoneOpts.position),
      radius: Math.max(0.5, zoneOpts.radius),
      kind: zoneOpts.kind,
      volume: clamp(zoneOpts.volume ?? 0.55, 0, 2),
      falloff: Math.max(0.25, zoneOpts.falloff ?? 1.25),
      phase: (seq * 1.6180339) % (Math.PI * 2),
    };
    waterZones.set(id, entry);

    if (!disposed && ctx && masterGain && buffers) {
      buildWaterZoneNodes(entry);
    }
    return id;
  }

  function removeWaterZone(id: string): boolean {
    const entry = waterZones.get(id);
    if (!entry) return false;
    if (entry.nodes) {
      stopAndDisconnectNodes(entry.nodes.sources, entry.nodes.all);
      entry.nodes = undefined;
    }
    waterZones.delete(id);
    return true;
  }

  function addAmbientPreset(preset: AmbientAudioPreset, volume = 0.35): () => void {
    if (disposed) return () => {};
    const id = nextAmbientId++;
    const entry: AmbientLayerEntry = {
      id,
      preset,
      volume: clamp(volume, 0, 2),
      nextChirpTime: simTime + 2.5 + stepRng() * 4.0,
    };
    ambientLayers.set(id, entry);

    if (ctx && masterGain && buffers) {
      buildAmbientLayerNodes(entry);
    }

    return () => {
      const existing = ambientLayers.get(id);
      if (!existing) return;
      if (existing.nodes) {
        stopAndDisconnectNodes(existing.nodes.sources, existing.nodes.all);
        existing.nodes = undefined;
      }
      ambientLayers.delete(id);
    };
  }

  function triggerFootstep(
    surface: FootstepSurfaceKind = 'stone',
    stepOpts: { volume?: number; speed?: number } = {},
  ): void {
    if (disposed || isHeadless || muted || !ctx || !masterGain || !buffers || ctx.state !== 'running') {
      return;
    }

    const now = ctx.currentTime;
    const speedMult = clamp(stepOpts.speed ?? 1.0, 0.5, 2.0);
    const vol = clamp(stepOpts.volume ?? 0.35, 0, 1.5) * (0.88 + stepRng() * 0.24);
    if (vol <= 1e-4) return;
    const pitchJitter = 0.9 + stepRng() * 0.2;

    if (surface === 'gravel') {
      // Multi-grain crunchy micro-impulses
      const grains = 4;
      for (let i = 0; i < grains; i++) {
        const t0 = now + i * (0.016 + stepRng() * 0.014);
        const dur = 0.028 + stepRng() * 0.02;
        const src = ctx.createBufferSource();
        src.buffer = buffers.white;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = (2100 + stepRng() * 2400) * pitchJitter;
        filter.Q.value = 2.6;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(Math.max(0.0002, vol * (0.55 - i * 0.08)), t0 + 0.004);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(filter).connect(env).connect(masterGain);
        src.start(t0, stepRng() * Math.max(0.1, buffers.white.duration - 0.1), dur + 0.01);
        src.onended = () => {
          try {
            src.disconnect();
            filter.disconnect();
            env.disconnect();
          } catch {
            // Ignore
          }
        };
      }
      return;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = surface === 'water' || surface === 'stone' ? buffers.white : buffers.pink;
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    let dur = 0.08;
    if (surface === 'stone') {
      dur = 0.055;
      filter.type = 'bandpass';
      filter.frequency.value = 1450 * pitchJitter;
      filter.Q.value = 1.9;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(Math.max(0.0002, vol * 0.72), now + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      // Subtle low stone heel thud
      const thud = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(118 * pitchJitter, now);
      thud.frequency.exponentialRampToValueAtTime(48, now + 0.045);
      thudGain.gain.setValueAtTime(Math.max(0.0002, vol * 0.42), now);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      thud.connect(thudGain).connect(masterGain);
      thud.start(now);
      thud.stop(now + 0.055);
      thud.onended = () => {
        try {
          thud.disconnect();
          thudGain.disconnect();
        } catch {
          // Ignore
        }
      };
    } else if (surface === 'wood') {
      dur = 0.095;
      filter.type = 'bandpass';
      filter.frequency.value = 340 * pitchJitter;
      filter.Q.value = 3.2;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(Math.max(0.0002, vol * 0.9), now + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      const knock = ctx.createOscillator();
      const knockGain = ctx.createGain();
      knock.type = 'triangle';
      knock.frequency.setValueAtTime(210 * pitchJitter, now);
      knock.frequency.exponentialRampToValueAtTime(95, now + 0.065);
      knockGain.gain.setValueAtTime(Math.max(0.0002, vol * 0.38), now);
      knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
      knock.connect(knockGain).connect(masterGain);
      knock.start(now);
      knock.stop(now + 0.08);
      knock.onended = () => {
        try {
          knock.disconnect();
          knockGain.disconnect();
        } catch {
          // Ignore
        }
      };
    } else if (surface === 'grass') {
      dur = 0.115;
      filter.type = 'bandpass';
      filter.frequency.value = (2100 + speedMult * 300) * pitchJitter;
      filter.Q.value = 1.1;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(Math.max(0.0002, vol * 0.46), now + 0.022);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    } else {
      // water splash
      dur = 0.18;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(850 * pitchJitter, now);
      filter.frequency.exponentialRampToValueAtTime(2700 * pitchJitter, now + 0.06);
      filter.frequency.exponentialRampToValueAtTime(1200 * pitchJitter, now + dur);
      filter.Q.value = 1.0;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(Math.max(0.0002, vol * 0.65), now + 0.014);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    }

    noiseSrc.connect(filter).connect(env).connect(masterGain);
    const offset = stepRng() * Math.max(0.1, (noiseSrc.buffer?.duration ?? 1) - dur - 0.05);
    noiseSrc.start(now, offset, dur + 0.02);
    noiseSrc.onended = () => {
      try {
        noiseSrc.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        // Ignore
      }
    };
  }

  function setMasterVolume(volume: number): void {
    masterVolume = clamp(Number.isFinite(volume) ? volume : 0, 0, 1);
    applyMasterGain(false);
  }

  function setMuted(nextMuted: boolean): void {
    muted = Boolean(nextMuted);
    applyMasterGain(false);
  }

  function update(dt: number, elapsed?: number): void {
    if (disposed) return;
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    if (elapsed !== undefined && Number.isFinite(elapsed)) {
      simTime = Math.max(0, elapsed);
    } else {
      simTime += safeDt;
    }

    if (isHeadless || !ctx || ctx.state !== 'running') {
      return;
    }

    const now = ctx.currentTime;
    stage.camera.updateMatrixWorld();
    stage.camera.getWorldPosition(camWorldPos);
    stage.camera.getWorldQuaternion(camQuat);
    camRight.set(1, 0, 0).applyQuaternion(camQuat).normalize();

    // 1. Update coupled sky wind synthesis
    if (windBinding && windBinding.nodes) {
      let instantSpeed = windBinding.fallbackWindSpeed;
      const uniforms = windBinding.sky.cloudUniforms;
      const offsetUniform = uniforms?.uCloudWindOffset?.value;
      if (offsetUniform && typeof (offsetUniform as THREE.Vector2).x === 'number') {
        const curOff = offsetUniform as THREE.Vector2;
        if (windBinding.prevOffset && safeDt > 1e-4) {
          const dist = Math.hypot(
            curOff.x - windBinding.prevOffset.x,
            curOff.y - windBinding.prevOffset.y,
          );
          instantSpeed = dist / safeDt;
        }
        if (!windBinding.prevOffset) {
          windBinding.prevOffset = new THREE.Vector2(curOff.x, curOff.y);
        } else {
          windBinding.prevOffset.set(curOff.x, curOff.y);
        }
      } else if (
        'windSpeed' in windBinding.sky &&
        typeof windBinding.sky.windSpeed === 'number'
      ) {
        instantSpeed = Math.max(0, windBinding.sky.windSpeed);
      }

      const speedAlpha = safeDt > 0 ? 1 - Math.exp(-3.0 * safeDt) : 1;
      windBinding.smoothedSpeed += (instantSpeed - windBinding.smoothedSpeed) * speedAlpha;

      // Normalize typical cloud UV wind speeds (0.01..0.08) into [0..1] energy factor
      const normalizedWind = clamp(windBinding.smoothedSpeed / 0.045, 0.15, 1.8);
      const coverage =
        typeof uniforms?.uCloudCoverage?.value === 'number'
          ? clamp(uniforms.uCloudCoverage.value, 0, 1)
          : 0.45;

      // Layered irrational-ratio LFO gusts for natural organic wind swells
      const gustWave =
        0.5 +
        0.28 * Math.sin(simTime * 0.37) +
        0.14 * Math.sin(simTime * 0.89 + 1.3) +
        0.08 * Math.sin(simTime * 1.73 + 2.7);
      const gust = 1.0 + (gustWave - 0.5) * windBinding.gustStrength;
      const energy = clamp(normalizedWind * (0.78 + coverage * 0.35) * gust, 0.08, 2.2);

      const n = windBinding.nodes;
      n.lowFilter.frequency.setTargetAtTime(175 + energy * 220, now, 0.12);
      n.lowFilter.Q.setTargetAtTime(1.1 + energy * 0.55, now, 0.15);
      n.highFilter.frequency.setTargetAtTime(640 + energy * 920, now, 0.12);
      n.highGain.gain.setTargetAtTime(clamp(0.06 + energy * 0.14, 0.02, 0.4), now, 0.12);
      n.windGain.gain.setTargetAtTime(
        clamp(windBinding.baseVolume * (0.45 + energy * 0.55), 0, 1.5),
        now,
        0.15,
      );
      if (n.panner) {
        n.panner.pan.setTargetAtTime(Math.sin(simTime * 0.23) * 0.28, now, 0.2);
      }
    }

    // 2. Update spatial water zones
    for (const zone of waterZones.values()) {
      const n = zone.nodes;
      if (!n) continue;

      toZone.subVectors(zone.position, camWorldPos);
      const dist = toZone.length();
      const maxRange = zone.radius * 1.35;
      let atten = 0;
      if (dist < maxRange) {
        const normDist = clamp(dist / zone.radius, 0, 1.35);
        const core = Math.max(0, 1 - normDist / 1.35);
        atten = Math.pow(core, zone.falloff);
      }

      const targetVol = zone.volume * atten;
      n.zoneGain.gain.setTargetAtTime(targetVol, now, 0.08);

      if (n.panner && dist > 1e-4) {
        const pan = clamp(toZone.dot(camRight) / dist, -0.85, 0.85);
        n.panner.pan.setTargetAtTime(pan, now, 0.08);
      }

      if (atten > 0.002) {
        if (zone.kind === 'ocean-surf') {
          // Rhythmic wave swell & trailing foam wash
          const waveCycle = simTime * 0.85 + zone.phase;
          const swell = 0.5 + 0.5 * Math.sin(waveCycle);
          const foamWash = Math.pow(0.5 + 0.5 * Math.sin(waveCycle - 0.85), 1.8);
          n.lowFilter.frequency.setTargetAtTime(160 + swell * 220, now, 0.1);
          n.lowGain.gain.setTargetAtTime(0.42 + swell * 0.48, now, 0.1);
          n.highFilter.frequency.setTargetAtTime(750 + foamWash * 1450, now, 0.1);
          n.highGain.gain.setTargetAtTime(0.08 + foamWash * 0.44, now, 0.1);
        } else if (zone.kind === 'river') {
          const babble = 0.5 + 0.5 * Math.sin(simTime * 2.1 + zone.phase) * Math.cos(simTime * 1.3);
          n.highFilter.frequency.setTargetAtTime(1300 + babble * 950, now, 0.08);
        } else {
          const surge = 0.5 + 0.5 * Math.sin(simTime * 0.65 + zone.phase);
          n.highFilter.frequency.setTargetAtTime(1650 + surge * 450, now, 0.12);
        }
      }
    }

    // 3. Update ambient layers (canopy sway & occasional forest birds)
    for (const layer of ambientLayers.values()) {
      if (!layer.nodes) continue;
      if (layer.preset === 'forest') {
        const sway = 0.5 + 0.5 * Math.sin(simTime * 0.42 + layer.id);
        layer.nodes.primaryFilter.frequency.setTargetAtTime(760 + sway * 480, now, 0.15);
        if (layer.nextChirpTime > simTime + 12) {
          layer.nextChirpTime = simTime + 2.5 + stepRng() * 4.0;
        }
        if (simTime >= layer.nextChirpTime) {
          layer.nextChirpTime = simTime + 4.5 + stepRng() * 6.5;
          triggerForestBirdChirp(layer.nodes.layerGain);
        }
      }
    }
  }

  let unsubTick: (() => void) | null = null;
  if (opts.autoTick !== false && typeof stage.onTick === 'function') {
    unsubTick = stage.onTick((dt, elapsed) => {
      update(dt, elapsed);
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    removeGestureListeners();
    if (unsubTick) {
      unsubTick();
      unsubTick = null;
    }

    if (windBinding?.nodes) {
      stopAndDisconnectNodes(windBinding.nodes.sources, windBinding.nodes.all);
      windBinding.nodes = undefined;
    }
    windBinding = null;

    for (const zone of waterZones.values()) {
      if (zone.nodes) {
        stopAndDisconnectNodes(zone.nodes.sources, zone.nodes.all);
        zone.nodes = undefined;
      }
    }
    waterZones.clear();

    for (const layer of ambientLayers.values()) {
      if (layer.nodes) {
        stopAndDisconnectNodes(layer.nodes.sources, layer.nodes.all);
        layer.nodes = undefined;
      }
    }
    ambientLayers.clear();

    if (masterGain) {
      try {
        masterGain.disconnect();
      } catch {
        // Ignore
      }
      masterGain = null;
    }

    if (listener) {
      stage.camera.remove(listener);
      listener = null;
    }

    if (ctx && ownsContext) {
      try {
        void ctx.close();
      } catch {
        // Ignore
      }
    }
    ctx = null;
    buffers = null;
    unlocked = false;
  }

  return {
    get listener() {
      return listener;
    },
    get context() {
      return ctx;
    },
    isHeadless,
    get isUnlocked() {
      return unlocked;
    },
    coupleSkyWind,
    addWaterZone,
    removeWaterZone,
    addAmbientPreset,
    triggerFootstep,
    setMasterVolume,
    getMasterVolume: () => masterVolume,
    setMuted,
    isMuted: () => muted,
    unlock,
    update,
    dispose,
  };
}
