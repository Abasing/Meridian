// MERIDIAN - sim/surface.ts
// Surface & tire interaction: grip across every surface in the world.
// Snow/ice/wetness are first-class — the same road drives differently in a storm.

export enum SurfaceType {
  DryAsphalt = 0, WetAsphalt, Gravel, Dirt, Mud, Sand, Grass,
  FreshSnow, PackedSnow, Ice, Concrete,
}
export const SURFACE_COUNT = 11;

export enum TireCompound {
  Street = 0, Sport, Racing, Rally, Snow, Offroad, AllTerrain,
}
export const TIRE_COUNT = 7;

export function surfaceName(s: SurfaceType): string {
  return [
    'Dry Asphalt', 'Wet Asphalt', 'Gravel', 'Dirt', 'Mud', 'Sand', 'Grass',
    'Fresh Snow', 'Packed Snow', 'Ice', 'Concrete',
  ][s];
}

export function tireName(t: TireCompound): string {
  return ['Street', 'Sport', 'Racing Slick', 'Rally Gravel', 'Winter', 'Offroad', 'All-Terrain'][t];
}

// Base peak friction coefficient [surface][compound].
// Tuned: racing slicks on dry asphalt ~1.18; winter tires ~double street grip
// on snow; ice is brutal for everything.
const GRIP: readonly number[][] = [
  //                              Street Sport Racing Rally Snow  Offroad AllTerrain
  /* DryAsphalt */ [1.00, 1.10, 1.18, 0.95, 0.72, 0.82, 0.88],
  /* WetAsphalt */ [0.72, 0.78, 0.62, 0.72, 0.60, 0.62, 0.66],
  /* Gravel     */ [0.52, 0.50, 0.40, 0.72, 0.58, 0.62, 0.62],
  /* Dirt       */ [0.48, 0.46, 0.38, 0.68, 0.55, 0.66, 0.60],
  /* Mud        */ [0.34, 0.32, 0.26, 0.52, 0.46, 0.62, 0.50],
  /* Sand       */ [0.42, 0.40, 0.34, 0.52, 0.48, 0.56, 0.55],
  /* Grass      */ [0.38, 0.36, 0.30, 0.45, 0.42, 0.48, 0.45],
  /* FreshSnow  */ [0.26, 0.24, 0.18, 0.38, 0.52, 0.44, 0.42],
  /* PackedSnow */ [0.38, 0.36, 0.28, 0.52, 0.62, 0.50, 0.50],
  /* Ice        */ [0.10, 0.09, 0.07, 0.14, 0.22, 0.13, 0.14],
  /* Concrete   */ [0.92, 1.00, 1.06, 0.86, 0.66, 0.76, 0.80],
];

const ROLL_RES = [0.012, 0.016, 0.030, 0.038, 0.070, 0.055, 0.045, 0.090, 0.045, 0.012, 0.010];
const BUMPY   = [0.06, 0.08, 0.55, 0.60, 0.70, 0.45, 0.50, 0.25, 0.15, 0.05, 0.10];

export interface SurfaceState {
  base: SurfaceType;
  /** 0..1 water film proxy (rain/after-rain). */
  wetness: number;
  /** total snow depth on top of the base surface (m). */
  snowDepthM: number;
  /** 0..1 — 1 = fresh fluffy snow, 0 = compacted snow. */
  freshFraction: number;
  /** air/ground temperature (°C). */
  temperatureC: number;
  /** 0..1 — how deep the vehicle sits in liquid water (rivers). */
  waterImmersion?: number;
}

export function makeSurfaceState(base: SurfaceType = SurfaceType.DryAsphalt): SurfaceState {
  return { base, wetness: 0, snowDepthM: 0, freshFraction: 1, temperatureC: 15, waterImmersion: 0 };
}

export interface SurfaceResult {
  /** peak friction coefficient (dimensionless). */
  grip: number;
  rollingResistance: number;
  /** 0..1 — drives suspension shake / particle spawn. */
  bumpiness: number;
  /** extra longitudinal drag from pushing snow/sand/mud (N per 1000 kg). */
  plowResistance: number;
  /** hydrodynamic drag when immersed (N per 1000 kg) + buoyancy fraction. */
  waterDrag: number;
  /** 0..1 buoyant support while in water. */
  buoyancy: number;
  /** true if the tire would leave persistent deformation (tracks). */
  tracksMade: boolean;
}

/** Standing water + near-freezing wet road (black ice formation) adjust grip. */
export function wetGripAdjust(baseGrip: number, wetness: number, temperatureC: number): number {
  let g = baseGrip;
  g *= lerpSafe(1, 0.72, clamp01(wetness) * 0.8);
  // Near-freezing + standing water = black ice: grip trends toward the ice value.
  const iceRisk = clamp01((2.5 - temperatureC) / 5) * clamp01(wetness * 2);
  g = lerpSafe(g, 0.12, clamp01(iceRisk * 1.6));
  return g;
}

export function evaluateSurface(st: SurfaceState, compound: TireCompound, vehicleMassKg: number): SurfaceResult {
  const s = st.base as number, c = compound as number;
  let base = GRIP[s][c];

  // Snow covering the base surface: blend toward snow grip by depth.
  // <2cm dusting keeps most base grip; >12cm behaves fully as snow.
  const snowCover = clamp01(st.snowDepthM / 0.12);
  if (snowCover > 0) {
    const snowType = st.freshFraction > 0.5 ? SurfaceType.FreshSnow : SurfaceType.PackedSnow;
    base = lerpSafe(base, GRIP[snowType as number][c], snowCover);
  }

  // Wetness affects only the exposed (non-snow) part of the surface.
  if (snowCover < 1) {
    const exposed = 1 - snowCover;
    const wetBase = wetGripAdjust(GRIP[s][c], st.wetness, st.temperatureC);
    base = lerpSafe(base, wetBase, exposed);
  }

  // Low temperature hardens street tires slightly (all compounds affected mildly).
  base *= lerpSafe(0.90, 1.0, clamp01((st.temperatureC + 10) / 30));

  const immersion = clamp01(st.waterImmersion ?? 0);
  const r: SurfaceResult = {
    grip: base * (1 - immersion * 0.55), // tires lose contact in water
    rollingResistance: lerpSafe(ROLL_RES[s], 0.10, snowCover * 0.6),
    bumpiness: lerpSafe(BUMPY[s], 0.30, snowCover * 0.5),
    plowResistance: 0,
    waterDrag: immersion > 0 ? 850 + 2400 * immersion : 0,
    buoyancy: immersion * 0.55,
    tracksMade: false,
  };

  // Plow resistance: pushing snow/sand out of the way, scales with vehicle mass.
  if (st.base === SurfaceType.Sand && st.snowDepthM > 0.02) {
    r.plowResistance = clamp01(st.snowDepthM / 0.5) * 400;
  } else if (snowCover > 0.25) {
    const d = Math.max(0, st.snowDepthM - 0.03);
    r.plowResistance = Math.min(900, d * 9000 * (st.freshFraction > 0.5 ? 1.4 : 0.8));
  } else if (st.base === SurfaceType.Mud) {
    r.plowResistance = 150;
  }
  r.plowResistance *= vehicleMassKg / 1000;

  r.tracksMade =
    snowCover > 0.05 ||
    st.base === SurfaceType.Sand || st.base === SurfaceType.Dirt ||
    st.base === SurfaceType.Mud || st.base === SurfaceType.Gravel;

  return r;
}

// local helpers (avoid importing math to keep this module self-contained for tests)
function clamp01(v: number) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function lerpSafe(a: number, b: number, t: number) { return a + (b - a) * t; }
