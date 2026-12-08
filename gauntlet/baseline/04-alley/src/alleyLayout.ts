export interface StepSpec {
  zStart: number; // higher Z (uphill edge)
  zEnd: number;   // lower Z (downhill edge)
  y: number;      // top surface elevation
}

export interface StorefrontBay {
  side: -1 | 1; // -1 = left (-X), +1 = right (+X)
  zCenter: number;
  width: number;
  baseY: number;
  height: number;
  eaveDepth: number;
  eaveHeight: number;
  windowGlow: number; // 0.0 - 1.0
  upperWindowGlow: number;
  hasNoren: boolean;
  norenColor: string;
  norenCrest: number;
  lanternCount: number;
  lanternVariant: 'amber' | 'vermilion';
  hasSignboard: boolean;
  hasCrates: boolean;
}

export const ALLEY_HALF_WIDTH = 2.35;
export const ALLEY_Z_TOP = 10.5;
export const ALLEY_Z_BOTTOM = -24.0;

/**
 * Flight 1: z = 4.5 down to -0.3 (6 steps, 0.8m deep, 0.2m drop each -> 2.4 -> 1.2)
 * Mid Landing: z = -0.3 down to -5.7 (y = 1.2)
 * Flight 2: z = -5.7 down to -10.5 (6 steps, 0.8m deep, 0.2m drop each -> 1.2 -> 0.0)
 * Lower Alley / Plaza: z = -10.5 down to -24.0 (y = 0.0)
 */
export const UPPER_Y = 2.4;
export const MID_Y = 1.2;
export const LOWER_Y = 0.0;

export const FLIGHT1_START_Z = 4.5;
export const FLIGHT1_STEPS = 6;
export const STEP_DEPTH = 0.8;
export const STEP_DROP = 0.2;
export const FLIGHT1_END_Z = FLIGHT1_START_Z - FLIGHT1_STEPS * STEP_DEPTH; // -0.3

export const FLIGHT2_START_Z = -5.7;
export const FLIGHT2_STEPS = 6;
export const FLIGHT2_END_Z = FLIGHT2_START_Z - FLIGHT2_STEPS * STEP_DEPTH; // -10.5

export function getSteps(): StepSpec[] {
  const steps: StepSpec[] = [];

  for (let i = 0; i < FLIGHT1_STEPS; i++) {
    const zStart = FLIGHT1_START_Z - i * STEP_DEPTH;
    const zEnd = zStart - STEP_DEPTH;
    const y = UPPER_Y - (i + 1) * STEP_DROP;
    steps.push({ zStart, zEnd, y });
  }

  for (let i = 0; i < FLIGHT2_STEPS; i++) {
    const zStart = FLIGHT2_START_Z - i * STEP_DEPTH;
    const zEnd = zStart - STEP_DEPTH;
    const y = MID_Y - (i + 1) * STEP_DROP;
    steps.push({ zStart, zEnd, y });
  }

  return steps;
}

/**
 * Smooth/stepped ground elevation of the alley walkway at a given Z coordinate.
 */
export function getAlleyElevation(z: number): number {
  if (z >= FLIGHT1_START_Z) return UPPER_Y;
  if (z > FLIGHT1_END_Z) {
    const idx = Math.floor((FLIGHT1_START_Z - z) / STEP_DEPTH);
    return Math.max(MID_Y, UPPER_Y - (idx + 1) * STEP_DROP);
  }
  if (z >= FLIGHT2_START_Z) return MID_Y;
  if (z > FLIGHT2_END_Z) {
    const idx = Math.floor((FLIGHT2_START_Z - z) / STEP_DEPTH);
    return Math.max(LOWER_Y, MID_Y - (idx + 1) * STEP_DROP);
  }
  return LOWER_Y;
}

/**
 * Continuous ramp elevation (useful for curbs, gutters, and storefront foundation slopes).
 */
export function getSmoothAlleyElevation(z: number): number {
  if (z >= FLIGHT1_START_Z) return UPPER_Y;
  if (z > FLIGHT1_END_Z) {
    const t = (FLIGHT1_START_Z - z) / (FLIGHT1_START_Z - FLIGHT1_END_Z);
    return UPPER_Y + (MID_Y - UPPER_Y) * t;
  }
  if (z >= FLIGHT2_START_Z) return MID_Y;
  if (z > FLIGHT2_END_Z) {
    const t = (FLIGHT2_START_Z - z) / (FLIGHT2_START_Z - FLIGHT2_END_Z);
    return MID_Y + (LOWER_Y - MID_Y) * t;
  }
  return LOWER_Y;
}

export const STOREFRONT_BAYS: StorefrontBay[] = [
  // Left side (-X) from top (high Z) to bottom (low Z)
  {
    side: -1,
    zCenter: 7.4,
    width: 4.8,
    baseY: UPPER_Y,
    height: 6.2,
    eaveDepth: 1.05,
    eaveHeight: 2.75,
    windowGlow: 0.85,
    upperWindowGlow: 0.45,
    hasNoren: true,
    norenColor: '#1b2b42',
    norenCrest: 0,
    lanternCount: 2,
    lanternVariant: 'amber',
    hasSignboard: true,
    hasCrates: false,
  },
  {
    side: -1,
    zCenter: 2.3,
    width: 5.0,
    baseY: 1.6,
    height: 6.4,
    eaveDepth: 1.15,
    eaveHeight: 2.85,
    windowGlow: 0.95,
    upperWindowGlow: 0.25,
    hasNoren: true,
    norenColor: '#5c221d',
    norenCrest: 1,
    lanternCount: 3,
    lanternVariant: 'vermilion',
    hasSignboard: false,
    hasCrates: true,
  },
  {
    side: -1,
    zCenter: -2.9,
    width: 5.2,
    baseY: MID_Y,
    height: 6.1,
    eaveDepth: 1.1,
    eaveHeight: 2.75,
    windowGlow: 1.0,
    upperWindowGlow: 0.65,
    hasNoren: true,
    norenColor: '#192638',
    norenCrest: 2,
    lanternCount: 3,
    lanternVariant: 'amber',
    hasSignboard: true,
    hasCrates: true,
  },
  {
    side: -1,
    zCenter: -8.1,
    width: 5.0,
    baseY: 0.4,
    height: 6.4,
    eaveDepth: 1.05,
    eaveHeight: 2.8,
    windowGlow: 0.65,
    upperWindowGlow: 0.35,
    hasNoren: false,
    norenColor: '#242730',
    norenCrest: 0,
    lanternCount: 2,
    lanternVariant: 'vermilion',
    hasSignboard: false,
    hasCrates: true,
  },
  {
    side: -1,
    zCenter: -13.3,
    width: 5.2,
    baseY: LOWER_Y,
    height: 6.6,
    eaveDepth: 1.0,
    eaveHeight: 2.85,
    windowGlow: 0.85,
    upperWindowGlow: 0.55,
    hasNoren: true,
    norenColor: '#2b2038',
    norenCrest: 1,
    lanternCount: 2,
    lanternVariant: 'amber',
    hasSignboard: true,
    hasCrates: false,
  },
  {
    side: -1,
    zCenter: -18.2,
    width: 4.5,
    baseY: LOWER_Y,
    height: 7.2,
    eaveDepth: 0.9,
    eaveHeight: 2.9,
    windowGlow: 0.45,
    upperWindowGlow: 0.3,
    hasNoren: false,
    norenColor: '#1b2b42',
    norenCrest: 2,
    lanternCount: 1,
    lanternVariant: 'vermilion',
    hasSignboard: false,
    hasCrates: true,
  },

  // Right side (+X) staggered subtly for organic historic alleyway rhythm
  {
    side: 1,
    zCenter: 7.2,
    width: 5.0,
    baseY: UPPER_Y,
    height: 6.5,
    eaveDepth: 1.0,
    eaveHeight: 2.85,
    windowGlow: 0.7,
    upperWindowGlow: 0.55,
    hasNoren: false,
    norenColor: '#25313d',
    norenCrest: 2,
    lanternCount: 2,
    lanternVariant: 'vermilion',
    hasSignboard: false,
    hasCrates: false,
  },
  {
    side: 1,
    zCenter: 2.0,
    width: 5.1,
    baseY: 1.6,
    height: 6.0,
    eaveDepth: 1.12,
    eaveHeight: 2.7,
    windowGlow: 0.9,
    upperWindowGlow: 0.4,
    hasNoren: true,
    norenColor: '#1f2d3d',
    norenCrest: 0,
    lanternCount: 3,
    lanternVariant: 'amber',
    hasSignboard: true,
    hasCrates: false,
  },
  {
    side: 1,
    zCenter: -3.2,
    width: 5.1,
    baseY: MID_Y,
    height: 6.5,
    eaveDepth: 1.15,
    eaveHeight: 2.85,
    windowGlow: 0.95,
    upperWindowGlow: 0.7,
    hasNoren: true,
    norenColor: '#5e271e',
    norenCrest: 1,
    lanternCount: 3,
    lanternVariant: 'vermilion',
    hasSignboard: true,
    hasCrates: true,
  },
  {
    side: 1,
    zCenter: -8.3,
    width: 5.0,
    baseY: 0.4,
    height: 6.2,
    eaveDepth: 1.05,
    eaveHeight: 2.75,
    windowGlow: 0.85,
    upperWindowGlow: 0.3,
    hasNoren: true,
    norenColor: '#1b2b3d',
    norenCrest: 2,
    lanternCount: 2,
    lanternVariant: 'amber',
    hasSignboard: false,
    hasCrates: false,
  },
  {
    side: 1,
    zCenter: -13.5,
    width: 5.2,
    baseY: LOWER_Y,
    height: 6.8,
    eaveDepth: 1.0,
    eaveHeight: 2.85,
    windowGlow: 0.75,
    upperWindowGlow: 0.6,
    hasNoren: false,
    norenColor: '#40222e',
    norenCrest: 0,
    lanternCount: 2,
    lanternVariant: 'amber',
    hasSignboard: true,
    hasCrates: true,
  },
  {
    side: 1,
    zCenter: -18.4,
    width: 4.5,
    baseY: LOWER_Y,
    height: 7.4,
    eaveDepth: 0.92,
    eaveHeight: 2.9,
    windowGlow: 0.5,
    upperWindowGlow: 0.4,
    hasNoren: false,
    norenColor: '#1b2b42',
    norenCrest: 1,
    lanternCount: 1,
    lanternVariant: 'amber',
    hasSignboard: false,
    hasCrates: false,
  },
];
