export type PresetId = 'golden' | 'alpine-noon' | 'misty-dawn' | 'twilight';

export type PresetLutId =
  | 'neutral'
  | 'kodak-warm'
  | 'cinema-teal-orange'
  | 'fuji-vivid'
  | 'noir-matte'
  | 'pastel-pixar';

export type PresetParticleId = 'dust-motes' | 'leaves' | 'mist' | 'fireflies';

export interface PresetCloudSettings {
  coverage: number;
  density: number;
  windSpeed: number;
  silverLining: number;
  tint: string;
  shadowColor?: string;
}

export interface AtmospherePreset {
  id: PresetId;
  label: string;
  skyTime: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  exposure: number;
  lutPreset: PresetLutId;
  lutIntensity: number;
  clouds: PresetCloudSettings;
  mistStartDist: number;
  mistEndDist: number;
  mistMaxOpacity: number;
  waterDeepColor: string;
  waterShallowColor: string;
  particlePreset: PresetParticleId;
  particleOpacity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  skyHorizonColor: string;
  skyTopColor: string;
  fogColor: string;
  fogDensity: number;
}

export const DEFAULT_PRESET: PresetId = 'golden';

export const PRESET_IDS: readonly PresetId[] = [
  'golden',
  'alpine-noon',
  'misty-dawn',
  'twilight',
] as const;

export const ATMOSPHERE_PRESETS: Record<PresetId, AtmospherePreset> = {
  golden: {
    id: 'golden',
    label: 'Golden',
    skyTime: 0.692,
    sunElevationDeg: 14.8,
    sunAzimuthDeg: 59.5,
    exposure: 1.02,
    lutPreset: 'kodak-warm',
    lutIntensity: 0.46,
    clouds: {
      coverage: 0.46,
      density: 1.15,
      windSpeed: 0.018,
      silverLining: 0.82,
      tint: '#fff3df',
    },
    mistStartDist: 68,
    mistEndDist: 215,
    mistMaxOpacity: 0.3,
    waterDeepColor: '#082238',
    waterShallowColor: '#196672',
    particlePreset: 'dust-motes',
    particleOpacity: 0.36,
    hemiSkyColor: '#7892c2',
    hemiGroundColor: '#42352a',
    hemiIntensity: 0.68,
    sunColor: '#ffb469',
    sunIntensity: 3.15,
    skyHorizonColor: '#f49952',
    skyTopColor: '#154088',
    fogColor: '#dba985',
    fogDensity: 0.0032,
  },
  'alpine-noon': {
    id: 'alpine-noon',
    label: 'Alpine Noon',
    skyTime: 0.36,
    sunElevationDeg: 61.5,
    sunAzimuthDeg: -7.5,
    exposure: 0.96,
    lutPreset: 'fuji-vivid',
    lutIntensity: 0.4,
    clouds: {
      coverage: 0.4,
      density: 1.04,
      windSpeed: 0.022,
      silverLining: 0.68,
      tint: '#ffffff',
    },
    mistStartDist: 72,
    mistEndDist: 215,
    mistMaxOpacity: 0.25,
    waterDeepColor: '#072a45',
    waterShallowColor: '#1a7a88',
    particlePreset: 'dust-motes',
    particleOpacity: 0.24,
    hemiSkyColor: '#a8ccf0',
    hemiGroundColor: '#686055',
    hemiIntensity: 0.86,
    sunColor: '#fff5e6',
    sunIntensity: 3.45,
    skyHorizonColor: '#b7d5ed',
    skyTopColor: '#1d5ab8',
    fogColor: '#c3d8e8',
    fogDensity: 0.0024,
  },
  'misty-dawn': {
    id: 'misty-dawn',
    label: 'Misty Dawn',
    skyTime: 0.052,
    sunElevationDeg: 9.2,
    sunAzimuthDeg: -66.0,
    exposure: 1.04,
    lutPreset: 'pastel-pixar',
    lutIntensity: 0.44,
    clouds: {
      coverage: 0.54,
      density: 1.2,
      windSpeed: 0.014,
      silverLining: 0.74,
      tint: '#ffe0ca',
      shadowColor: '#586687',
    },
    mistStartDist: 34,
    mistEndDist: 165,
    mistMaxOpacity: 0.48,
    waterDeepColor: '#10293d',
    waterShallowColor: '#36757f',
    particlePreset: 'dust-motes',
    particleOpacity: 0.22,
    hemiSkyColor: '#8d9ec7',
    hemiGroundColor: '#4b3f39',
    hemiIntensity: 0.66,
    sunColor: '#ffb580',
    sunIntensity: 2.55,
    skyHorizonColor: '#f1ab82',
    skyTopColor: '#1d396e',
    fogColor: '#d7b4a0',
    fogDensity: 0.0052,
  },
  twilight: {
    id: 'twilight',
    label: 'Twilight',
    skyTime: 0.875,
    sunElevationDeg: 21.8,
    sunAzimuthDeg: 100.0,
    exposure: 1.16,
    lutPreset: 'cinema-teal-orange',
    lutIntensity: 0.48,
    clouds: {
      coverage: 0.46,
      density: 1.1,
      windSpeed: 0.012,
      silverLining: 0.58,
      tint: '#bdd0f6',
      shadowColor: '#1a2645',
    },
    mistStartDist: 54,
    mistEndDist: 210,
    mistMaxOpacity: 0.38,
    waterDeepColor: '#041224',
    waterShallowColor: '#123e54',
    particlePreset: 'fireflies',
    particleOpacity: 0.58,
    hemiSkyColor: '#3a528a',
    hemiGroundColor: '#1d2433',
    hemiIntensity: 0.62,
    sunColor: '#adc6ff',
    sunIntensity: 1.55,
    skyHorizonColor: '#3b4a78',
    skyTopColor: '#09142c',
    fogColor: '#253357',
    fogDensity: 0.004,
  },
};

export function isPresetId(value: unknown): value is PresetId {
  return (
    value === 'golden' ||
    value === 'alpine-noon' ||
    value === 'misty-dawn' ||
    value === 'twilight'
  );
}

export function getPreset(id?: string | null): AtmospherePreset {
  if (id && isPresetId(id)) {
    return ATMOSPHERE_PRESETS[id];
  }
  return ATMOSPHERE_PRESETS[DEFAULT_PRESET];
}
