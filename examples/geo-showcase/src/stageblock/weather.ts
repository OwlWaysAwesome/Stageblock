import * as THREE from 'three';
import type { StageHandle } from './stage';

export type WeatherPreset = 'clear' | 'overcast' | 'fog' | 'rain' | 'storm' | 'snow';

export interface WeatherSkyRef {
  setTime?(hour: number): void;
  setClouds?(opts: { coverage?: number; density?: number; speed?: number }): void;
}

export interface WeatherParticleRef {
  mesh?: THREE.Object3D;
  setOpacity?(opacity: number): void;
  setSpeed?(speed: number): void;
}

export interface WeatherDirectorOptions {
  /** Initial weather preset (default `'clear'`). */
  initial?: WeatherPreset;
  /** Optional initial time-of-day in 24h hours `[0..24]` (default `14.5`). */
  timeOfDay?: number;
  /** Optional sky handle to synchronize cloud coverage, density, and solar hour. */
  sky?: WeatherSkyRef;
  /** Optional directional sun light whose intensity/color scales with overcast & storms. */
  sunLight?: THREE.DirectionalLight;
  /** Optional hemisphere fill light modulated smoothly by weather mood. */
  hemiLight?: THREE.HemisphereLight;
  /** Optional materials using `applySurfaceWeathering({ puddles })` whose `uScPuddleCov` animates smoothly with rain/drying. */
  puddleMaterials?: THREE.Material[];
  /** Optional rain particle system handle controlled automatically in `'rain'` / `'storm'`. */
  rainParticles?: WeatherParticleRef;
  /** Optional snow particle system handle controlled automatically in `'snow'`. */
  snowParticles?: WeatherParticleRef;
  /** Enable automatic volumetric fog sync on `stage` (default `true`). */
  driveVolumetricFog?: boolean;
  /** Base renderer exposure when weather is `'clear'` (default `stage.renderer.toneMappingExposure || 1.05`). */
  baseExposure?: number;
  /** Optional callback triggered whenever a storm lightning strike fires (great for thunder audio!). */
  onLightning?: (intensity: number) => void;
  /** Deterministic PRNG seed for storm lightning intervals (default `2026`). */
  seed?: number;
}

export interface WeatherState {
  preset: WeatherPreset;
  targetPreset: WeatherPreset;
  transitionProgress: number;
  timeOfDay: number;
  cloudCoverage: number;
  fogDensity: number;
  wetness: number;
  windSpeed: number;
  rainIntensity: number;
  snowIntensity: number;
  exposureScale: number;
  lightningFlash: number;
}

export interface WeatherDirectorHandle {
  /** Smoothly transition to a new weather preset over `transitionSec` seconds (default `4.0`). */
  setWeather(preset: WeatherPreset, transitionSec?: number): void;
  /** Smoothly transition time-of-day (`0..24`) over `transitionSec` seconds (default `0`). */
  setTimeOfDay(hour: number, transitionSec?: number): void;
  /** Manually trigger a realistic double-peak storm lightning flash immediately. */
  triggerLightning(peakIntensity?: number): void;
  /** Register an additional weathered material to receive live rain puddle wetness modulation. */
  registerPuddleMaterial(material: THREE.Material): void;
  /** Advance transitions, lightning decay, fog, wetness, and particles by `dt` seconds. */
  update(dt: number): WeatherState;
  getState(): WeatherState;
  dispose(): void;
}

interface WeatherTargetParams {
  cloudCoverage: number;
  cloudDensity: number;
  fogDensity: number;
  fogColor: THREE.Color;
  fogScatter: THREE.Color;
  wetness: number;
  windSpeed: number;
  rainIntensity: number;
  snowIntensity: number;
  sunScale: number;
  exposureScale: number;
}

const WEATHER_PRESETS: Record<WeatherPreset, WeatherTargetParams> = {
  clear: {
    cloudCoverage: 0.22,
    cloudDensity: 0.35,
    fogDensity: 0.0,
    fogColor: new THREE.Color('#9ab6d4'),
    fogScatter: new THREE.Color('#ffe2b8'),
    wetness: 0.0,
    windSpeed: 1.0,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    sunScale: 1.0,
    exposureScale: 1.0,
  },
  overcast: {
    cloudCoverage: 0.78,
    cloudDensity: 0.75,
    fogDensity: 0.009,
    fogColor: new THREE.Color('#8c96a4'),
    fogScatter: new THREE.Color('#c2ccd8'),
    wetness: 0.14,
    windSpeed: 1.8,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    sunScale: 0.45,
    exposureScale: 0.96,
  },
  fog: {
    cloudCoverage: 0.62,
    cloudDensity: 0.68,
    fogDensity: 0.032,
    fogColor: new THREE.Color('#a4b0bd'),
    fogScatter: new THREE.Color('#d8e2ec'),
    wetness: 0.22,
    windSpeed: 0.7,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    sunScale: 0.52,
    exposureScale: 0.98,
  },
  rain: {
    cloudCoverage: 0.88,
    cloudDensity: 0.85,
    fogDensity: 0.018,
    fogColor: new THREE.Color('#6a798c'),
    fogScatter: new THREE.Color('#9db1c7'),
    wetness: 0.58,
    windSpeed: 2.8,
    rainIntensity: 0.75,
    snowIntensity: 0.0,
    sunScale: 0.32,
    exposureScale: 0.92,
  },
  storm: {
    cloudCoverage: 0.98,
    cloudDensity: 0.96,
    fogDensity: 0.026,
    fogColor: new THREE.Color('#3b4657'),
    fogScatter: new THREE.Color('#7088a8'),
    wetness: 0.78,
    windSpeed: 5.2,
    rainIntensity: 1.0,
    snowIntensity: 0.0,
    sunScale: 0.2,
    exposureScale: 0.86,
  },
  snow: {
    cloudCoverage: 0.76,
    cloudDensity: 0.72,
    fogDensity: 0.019,
    fogColor: new THREE.Color('#c8d4e3'),
    fogScatter: new THREE.Color('#edf4ff'),
    wetness: 0.12,
    windSpeed: 2.1,
    rainIntensity: 0.0,
    snowIntensity: 0.9,
    sunScale: 0.58,
    exposureScale: 1.04,
  },
};

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Unified Dynamic Weather & Time-of-Day Director smoothly cross-fading `'clear'`,
 * `'overcast'`, `'fog'`, `'rain'`, `'storm'`, and `'snow'` across sky clouds, volumetric
 * height fog, weathered rain puddles (`uScPuddleCov`), weather particles, lighting,
 * wind speed, and procedural storm lightning flashes.
 */
export function createWeatherDirector(
  stage: StageHandle,
  opts?: WeatherDirectorOptions,
): WeatherDirectorHandle {
  const initial: WeatherPreset = opts?.initial ?? 'clear';
  const rand = mulberry32(opts?.seed ?? 2026);
  const puddleMats = new Set<THREE.Material>(opts?.puddleMaterials ?? []);
  const driveFog = opts?.driveVolumetricFog !== false;

  const baseExposure = opts?.baseExposure ?? (stage.renderer?.toneMappingExposure || 1.05);
  const baseSunIntensity = opts?.sunLight?.intensity ?? 2.8;
  const baseHemiIntensity = opts?.hemiLight?.intensity ?? 0.9;

  const fromParams: WeatherTargetParams = {
    cloudCoverage: WEATHER_PRESETS[initial].cloudCoverage,
    cloudDensity: WEATHER_PRESETS[initial].cloudDensity,
    fogDensity: WEATHER_PRESETS[initial].fogDensity,
    fogColor: WEATHER_PRESETS[initial].fogColor.clone(),
    fogScatter: WEATHER_PRESETS[initial].fogScatter.clone(),
    wetness: WEATHER_PRESETS[initial].wetness,
    windSpeed: WEATHER_PRESETS[initial].windSpeed,
    rainIntensity: WEATHER_PRESETS[initial].rainIntensity,
    snowIntensity: WEATHER_PRESETS[initial].snowIntensity,
    sunScale: WEATHER_PRESETS[initial].sunScale,
    exposureScale: WEATHER_PRESETS[initial].exposureScale,
  };
  let targetPreset: WeatherPreset = initial;
  let transElapsed = 1;
  let transDuration = 1;
  let curSunScale = WEATHER_PRESETS[initial].sunScale;
  let curCloudDensity = WEATHER_PRESETS[initial].cloudDensity;

  let curHour = ((opts?.timeOfDay ?? 14.5) % 24 + 24) % 24;
  let fromHour = curHour;
  let targetHour = curHour;
  let hourElapsed = 1;
  let hourDuration = 1;

  let lightningFlash = 0;
  let lightningTimer = 3.5 + rand() * 5.0;
  let lightningLight: THREE.DirectionalLight | null = null;

  const curFogColor = WEATHER_PRESETS[initial].fogColor.clone();
  const curScatterColor = WEATHER_PRESETS[initial].fogScatter.clone();

  const state: WeatherState = {
    preset: initial,
    targetPreset: initial,
    transitionProgress: 1,
    timeOfDay: curHour,
    cloudCoverage: WEATHER_PRESETS[initial].cloudCoverage,
    fogDensity: WEATHER_PRESETS[initial].fogDensity,
    wetness: WEATHER_PRESETS[initial].wetness,
    windSpeed: WEATHER_PRESETS[initial].windSpeed,
    rainIntensity: WEATHER_PRESETS[initial].rainIntensity,
    snowIntensity: WEATHER_PRESETS[initial].snowIntensity,
    exposureScale: WEATHER_PRESETS[initial].exposureScale,
    lightningFlash: 0,
  };

  const applyToWorld = () => {
    if (opts?.sky) {
      opts.sky.setTime?.(state.timeOfDay);
      opts.sky.setClouds?.({
        coverage: state.cloudCoverage,
        density: curCloudDensity,
        speed: 0.35 + state.windSpeed * 0.25,
      });
    }

    if (driveFog) {
      const enableFog = state.fogDensity > 0.0008;
      stage.setVolumetricFogEnabled?.(enableFog);
      if (enableFog) {
        stage.setVolumetricFogOptions?.({
          density: state.fogDensity,
          color: curFogColor,
          scatterColor: curScatterColor,
          noiseStrength: THREE.MathUtils.clamp(0.18 + state.windSpeed * 0.08, 0.15, 0.65),
        });
      }
    }

    for (const mat of puddleMats) {
      const meta = mat.userData?.stageblockWeathering as
        | { uniforms?: Record<string, { value: unknown }> }
        | undefined;
      if (meta?.uniforms?.uScPuddleCov) {
        meta.uniforms.uScPuddleCov.value = state.wetness;
      }
    }

    if (opts?.rainParticles) {
      if (opts.rainParticles.mesh) opts.rainParticles.mesh.visible = state.rainIntensity > 0.02;
      opts.rainParticles.setOpacity?.(state.rainIntensity * 0.72);
      opts.rainParticles.setSpeed?.(1.0 + state.windSpeed * 0.25);
    }

    if (opts?.snowParticles) {
      if (opts.snowParticles.mesh) opts.snowParticles.mesh.visible = state.snowIntensity > 0.02;
      opts.snowParticles.setOpacity?.(state.snowIntensity * 0.85);
      opts.snowParticles.setSpeed?.(0.5 + state.windSpeed * 0.15);
    }

    if (opts?.sunLight) {
      opts.sunLight.intensity = baseSunIntensity * curSunScale;
    }
    if (opts?.hemiLight) {
      opts.hemiLight.intensity = baseHemiIntensity * (0.65 + 0.35 * curSunScale) + lightningFlash * 0.9;
    }
    if (stage.renderer) {
      stage.renderer.toneMappingExposure = baseExposure * state.exposureScale + lightningFlash * 0.22;
    }

    if (lightningFlash > 0.01) {
      if (!lightningLight && stage.scene) {
        lightningLight = new THREE.DirectionalLight('#d8eaff', 0);
        lightningLight.name = 'stageblock_weather_lightning';
        lightningLight.position.set(18, 42, -12);
        stage.scene.add(lightningLight);
      }
      if (lightningLight) lightningLight.intensity = lightningFlash * 6.5;
    } else if (lightningLight) {
      lightningLight.intensity = 0;
    }
  };

  const triggerLightning = (peakIntensity = 1.0) => {
    lightningFlash = THREE.MathUtils.clamp(peakIntensity, 0.2, 1.5);
    opts?.onLightning?.(lightningFlash);
  };

  const update = (rawDt: number): WeatherState => {
    const dt = THREE.MathUtils.clamp(Number.isFinite(rawDt) ? rawDt : 1 / 60, 0, 0.2);

    if (transElapsed < transDuration) {
      transElapsed = Math.min(transDuration, transElapsed + dt);
    }
    const rawT = transDuration > 1e-4 ? transElapsed / transDuration : 1;
    const t = rawT * rawT * (3 - 2 * rawT); // smoothstep

    const b = WEATHER_PRESETS[targetPreset];
    state.transitionProgress = t;
    if (t >= 0.999) {
      state.preset = targetPreset;
    }
    state.targetPreset = targetPreset;
    state.cloudCoverage = THREE.MathUtils.lerp(fromParams.cloudCoverage, b.cloudCoverage, t);
    curCloudDensity = THREE.MathUtils.lerp(fromParams.cloudDensity, b.cloudDensity, t);
    state.fogDensity = THREE.MathUtils.lerp(fromParams.fogDensity, b.fogDensity, t);
    state.wetness = THREE.MathUtils.lerp(fromParams.wetness, b.wetness, t);
    state.windSpeed = THREE.MathUtils.lerp(fromParams.windSpeed, b.windSpeed, t);
    state.rainIntensity = THREE.MathUtils.lerp(fromParams.rainIntensity, b.rainIntensity, t);
    state.snowIntensity = THREE.MathUtils.lerp(fromParams.snowIntensity, b.snowIntensity, t);
    state.exposureScale = THREE.MathUtils.lerp(fromParams.exposureScale, b.exposureScale, t);
    curSunScale = THREE.MathUtils.lerp(fromParams.sunScale, b.sunScale, t);
    curFogColor.lerpColors(fromParams.fogColor, b.fogColor, t);
    curScatterColor.lerpColors(fromParams.fogScatter, b.fogScatter, t);

    if (hourElapsed < hourDuration) {
      hourElapsed = Math.min(hourDuration, hourElapsed + dt);
      const ht = hourDuration > 1e-4 ? hourElapsed / hourDuration : 1;
      curHour = ((THREE.MathUtils.lerp(fromHour, targetHour, ht) % 24) + 24) % 24;
    }
    state.timeOfDay = curHour;

    // Storm procedural lightning
    if (targetPreset === 'storm' && t > 0.5) {
      lightningTimer -= dt;
      if (lightningTimer <= 0) {
        triggerLightning(0.85 + rand() * 0.45);
        lightningTimer = 4.0 + rand() * 7.5;
      }
    }
    if (lightningFlash > 0) {
      lightningFlash = Math.max(0, lightningFlash - dt * 4.8);
    }
    state.lightningFlash = lightningFlash;

    applyToWorld();
    return { ...state };
  };

  applyToWorld();

  return {
    setWeather(preset, transitionSec = 4.0) {
      // Snapshot current live interpolated state so interrupted transitions never pop
      fromParams.cloudCoverage = state.cloudCoverage;
      fromParams.cloudDensity = curCloudDensity;
      fromParams.fogDensity = state.fogDensity;
      fromParams.fogColor.copy(curFogColor);
      fromParams.fogScatter.copy(curScatterColor);
      fromParams.wetness = state.wetness;
      fromParams.windSpeed = state.windSpeed;
      fromParams.rainIntensity = state.rainIntensity;
      fromParams.snowIntensity = state.snowIntensity;
      fromParams.sunScale = curSunScale;
      fromParams.exposureScale = state.exposureScale;

      targetPreset = preset;
      transDuration = Math.max(0, transitionSec);
      transElapsed = transDuration <= 0 ? 1 : 0;
      if (transDuration <= 0) {
        update(0);
      }
    },
    setTimeOfDay(hour, transitionSec = 0) {
      fromHour = curHour;
      targetHour = hour;
      hourDuration = Math.max(0, transitionSec);
      hourElapsed = hourDuration <= 0 ? 1 : 0;
      if (hourDuration <= 0) {
        curHour = ((hour % 24) + 24) % 24;
        state.timeOfDay = curHour;
        applyToWorld();
      }
    },
    triggerLightning,
    registerPuddleMaterial(material) {
      puddleMats.add(material);
    },
    update,
    getState: () => ({ ...state }),
    dispose() {
      if (lightningLight) {
        lightningLight.parent?.remove(lightningLight);
        lightningLight = null;
      }
      puddleMats.clear();
    },
  };
}
