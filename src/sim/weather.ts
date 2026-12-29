// MERIDIAN - sim/weather.ts
// Weather + environment state machine: states, transitions per biome,
// temperature model, wetness/snow accumulation, wind + gusts.
// Deterministic from seed so replays/world state are reproducible.

import { clamp, fbm2D, Rng, wrapAnglePi } from './math';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export enum WeatherState {
  Clear = 0, Cloudy, Overcast, Rain, Storm, Fog, Snowfall, Blizzard,
}

export const WEATHER_NAMES: Record<WeatherState, string> = {
  [WeatherState.Clear]: 'Clear',
  [WeatherState.Cloudy]: 'Cloudy',
  [WeatherState.Overcast]: 'Overcast',
  [WeatherState.Rain]: 'Rain',
  [WeatherState.Storm]: 'Thunderstorm',
  [WeatherState.Fog]: 'Fog',
  [WeatherState.Snowfall]: 'Snowfall',
  [WeatherState.Blizzard]: 'Blizzard',
};

export type BiomeClass = 'temperate' | 'mountain' | 'desert' | 'coast';

export interface WeatherParams {
  /** 0..1 cloud cover. */
  cloudiness: number;
  /** mm/h precipitation equivalent. */
  precipRate: number;
  /** fog density 0..1. */
  fogDensity: number;
  /** wind speed (m/s) + direction (rad). */
  windSpeed: number;
  windDirRad: number;
  temperatureC: number;
  state: WeatherState;
  intensity: number; // 0..1 severity of current state
}

export interface WeatherSample extends WeatherParams {
  /** surface wetness 0..1 (asphalt/dirt dry-out over time). */
  wetness: number;
  /** current snowfall rate (m/hour) if any. */
  snowfallRateMPerHour: number;
}

type TransitionRow = readonly [WeatherState, readonly WeatherState[]];
const TRANSITIONS: Record<BiomeClass, readonly TransitionRow[]> = {
  // Markov-ish weighted transition tables per biome class
  temperate: [
    [WeatherState.Clear, [WeatherState.Clear, WeatherState.Cloudy, WeatherState.Cloudy, WeatherState.Fog]],
    [WeatherState.Cloudy, [WeatherState.Clear, WeatherState.Overcast, WeatherState.Cloudy, WeatherState.Rain]],
    [WeatherState.Overcast, [WeatherState.Rain, WeatherState.Cloudy, WeatherState.Overcast, WeatherState.Fog]],
    [WeatherState.Rain, [WeatherState.Overcast, WeatherState.Storm, WeatherState.Cloudy, WeatherState.Rain]],
    [WeatherState.Storm, [WeatherState.Rain, WeatherState.Overcast]],
    [WeatherState.Fog, [WeatherState.Clear, WeatherState.Cloudy]],
    [WeatherState.Snowfall, [WeatherState.Cloudy, WeatherState.Overcast, WeatherState.Blizzard]],
    [WeatherState.Blizzard, [WeatherState.Snowfall, WeatherState.Overcast]],
  ],
  mountain: [
    [WeatherState.Clear, [WeatherState.Clear, WeatherState.Cloudy, WeatherState.Snowfall]],
    [WeatherState.Cloudy, [WeatherState.Snowfall, WeatherState.Overcast, WeatherState.Clear]],
    [WeatherState.Overcast, [WeatherState.Snowfall, WeatherState.Blizzard, WeatherState.Cloudy]],
    [WeatherState.Rain, [WeatherState.Snowfall, WeatherState.Overcast]],
    [WeatherState.Storm, [WeatherState.Snowfall, WeatherState.Overcast]],
    [WeatherState.Fog, [WeatherState.Clear, WeatherState.Snowfall]],
    [WeatherState.Snowfall, [WeatherState.Blizzard, WeatherState.Snowfall, WeatherState.Cloudy]],
    [WeatherState.Blizzard, [WeatherState.Snowfall, WeatherState.Blizzard, WeatherState.Overcast]],
  ],
  desert: [
    [WeatherState.Clear, [WeatherState.Clear, WeatherState.Clear, WeatherState.Cloudy]],
    [WeatherState.Cloudy, [WeatherState.Clear, WeatherState.Cloudy]],
    [WeatherState.Overcast, [WeatherState.Clear, WeatherState.Rain]],
    [WeatherState.Rain, [WeatherState.Clear, WeatherState.Overcast]],
    [WeatherState.Storm, [WeatherState.Clear]],
    [WeatherState.Fog, [WeatherState.Clear]],
    [WeatherState.Snowfall, [WeatherState.Clear]],
    [WeatherState.Blizzard, [WeatherState.Clear]],
  ],
  coast: [
    [WeatherState.Clear, [WeatherState.Clear, WeatherState.Cloudy, WeatherState.Fog]],
    [WeatherState.Cloudy, [WeatherState.Rain, WeatherState.Clear, WeatherState.Overcast]],
    [WeatherState.Overcast, [WeatherState.Rain, WeatherState.Storm, WeatherState.Cloudy]],
    [WeatherState.Rain, [WeatherState.Overcast, WeatherState.Storm, WeatherState.Cloudy]],
    [WeatherState.Storm, [WeatherState.Rain, WeatherState.Overcast]],
    [WeatherState.Fog, [WeatherState.Clear, WeatherState.Cloudy]],
    [WeatherState.Snowfall, [WeatherState.Cloudy]],
    [WeatherState.Blizzard, [WeatherState.Overcast]],
  ],
};

/**
 * Environment/weather simulator. One global instance; biome modulates the
 * local interpretation (temperature falls with altitude; desert never snows).
 */
export class WeatherSystem {
  params: WeatherParams;
  wetness = 0;
  private rng: Rng;
  private timeUntilChange = 600; // seconds
  private gustPhase = 0;

  constructor(seed = 20261230n) {
    this.rng = new Rng(seed);
    this.params = {
      cloudiness: 0.15, precipRate: 0, fogDensity: 0.05,
      windSpeed: 3, windDirRad: this.rng.range(0, Math.PI * 2),
      temperatureC: 16, state: WeatherState.Clear, intensity: 0,
    };
  }

  /** Advance weather. worldTimeH = 0..24. */
  step(dtS: number, biome: BiomeClass, altitudeM: number, worldTimeH: number): WeatherSample {
    const p = this.params;

    // --- state transitions
    this.timeUntilChange -= dtS;
    if (this.timeUntilChange <= 0) {
      this.timeUntilChange = this.rng.range(240, 900);
      this.transition(biome);
    }

    // --- intensity ramps smoothly
    const targetIntensity = stateBaseIntensity(p.state);
    p.intensity += (targetIntensity - p.intensity) * clamp(dtS * 0.15, 0, 1);

    // --- cloudiness / precip / fog from state
    const target = stateTargets(p.state, biome);
    p.cloudiness += (target.cloud - p.cloudiness) * clamp(dtS * 0.1, 0, 1);
    p.precipRate += (target.precip - p.precipRate) * clamp(dtS * 0.2, 0, 1);
    p.fogDensity += (target.fog - p.fogDensity) * clamp(dtS * 0.08, 0, 1);
    p.windSpeed += (target.wind - p.windSpeed) * clamp(dtS * 0.05, 0, 1);
    p.windDirRad = wrapAnglePi(p.windDirRad + this.rng.range(-0.02, 0.02) * dtS * 0.1);

    // --- temperature: daily cycle - altitude - latitude class
    const dayCurve = Math.sin((worldTimeH - 6) / 24 * Math.PI * 2);
    const baseTemps: Record<BiomeClass, number> = { temperate: 16, mountain: 2, desert: 30, coast: 18 };
    const amp: Record<BiomeClass, number> = { temperate: 6, mountain: 5, desert: 12, coast: 4 };
    const altitudeLapse = -altitudeM * 0.0065; // ISA lapse rate
    const weatherDrop = p.state === WeatherState.Storm ? -4 : p.cloudiness > 0.7 ? -2 : 0;
    p.temperatureC = baseTemps[biome] + dayCurve * amp[biome] + altitudeLapse + weatherDrop;

    // --- wetness & snow
    const freezing = p.temperatureC <= 1;
    const rainWet = p.precipRate > 0 && !freezing ? clamp01(p.precipRate / 8) : 0;
    this.wetness = clamp01(this.wetness + (rainWet - this.wetness) * dtS * (rainWet > this.wetness ? 0.25 : 0.01));
    const snowfallRateMPerHour = p.precipRate > 0 && freezing
      ? p.precipRate * 0.0012 // mm/h -> m/h of fresh snow (rough)
      : 0;

    return {
      ...this.params,
      wetness: this.wetness,
      snowfallRateMPerHour,
    };
  }

  private transition(biome: BiomeClass): void {
    const table = TRANSITIONS[biome];
    const row = table.find((r) => r[0] === this.params.state);
    if (!row) return;
    const options = row[1] as WeatherState[];
    const next = this.rng.pick(options);
    this.params.state = next;
  }

  /** Turbulent wind vector (m/s) for aircraft — base wind + fbm gusts. */
  gustWind(timeS: number, altitudeM: number): { x: number; z: number; vertical: number } {
    this.gustPhase += 0.0;
    const g = fbm2D(777n, timeS * 0.08, altitudeM * 0.01, 3);
    const g2 = fbm2D(991n, timeS * 0.15, 7.3, 2);
    const speed = this.params.windSpeed * (0.8 + g * 0.9);
    const dir = this.params.windDirRad + (g2 - 0.5) * 0.6;
    return {
      x: Math.cos(dir) * speed,
      z: Math.sin(dir) * speed,
      vertical: (g - 0.5) * this.params.windSpeed * 0.35,
    };
  }
}

function stateBaseIntensity(s: WeatherState): number {
  switch (s) {
    case WeatherState.Clear: return 0;
    case WeatherState.Cloudy: return 0.2;
    case WeatherState.Overcast: return 0.4;
    case WeatherState.Rain: return 0.6;
    case WeatherState.Fog: return 0.45;
    case WeatherState.Snowfall: return 0.55;
    case WeatherState.Storm: return 0.85;
    case WeatherState.Blizzard: return 1.0;
  }
}

function stateTargets(s: WeatherState, biome: BiomeClass): { cloud: number; precip: number; fog: number; wind: number } {
  void biome; // biome-specific overrides arrive with regional weather blending
  switch (s) {
    case WeatherState.Clear: return { cloud: 0.08, precip: 0, fog: 0.04, wind: 2.5 };
    case WeatherState.Cloudy: return { cloud: 0.45, precip: 0, fog: 0.06, wind: 3.5 };
    case WeatherState.Overcast: return { cloud: 0.8, precip: 0, fog: 0.1, wind: 4 };
    case WeatherState.Rain: return { cloud: 0.9, precip: 6, fog: 0.16, wind: 6 };
    case WeatherState.Storm: return { cloud: 1.0, precip: 14, fog: 0.2, wind: 12 };
    case WeatherState.Fog: return { cloud: 0.5, precip: 0, fog: 0.75, wind: 1.5 };
    case WeatherState.Snowfall: return { cloud: 0.85, precip: 4, fog: 0.18, wind: 5 };
    case WeatherState.Blizzard: return { cloud: 1.0, precip: 11, fog: 0.55, wind: 14 };
  }
}
