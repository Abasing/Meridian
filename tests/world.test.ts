import { describe, it, expect } from 'vitest';
import { SnowField } from '../src/sim/snow';
import { WeatherSystem, WeatherState } from '../src/sim/weather';

describe('SnowField (persistent tracks)', () => {
  const params = { minX: 0, minZ: 0, maxX: 100, maxZ: 100, cellSize: 2 };

  it('accumulates snowfall with drift variation', () => {
    const f = new SnowField(params);
    f.addSnowfall(0.1);
    const d = f.depthAt(50, 50);
    expect(d).toBeGreaterThan(0.05);
    expect(d).toBeLessThan(0.2);
  });

  it('wheel rolls compact fresh snow and leave persistent ruts', () => {
    const f = new SnowField(params);
    f.addSnowfall(0.15);
    const before = f.sample(50, 50);
    // drive the same rut repeatedly
    for (let i = 0; i < 30; i++) f.wheelRoll(50, 50, 350, 0.1);
    const after = f.sample(50, 50);
    expect(after.depth).toBeLessThan(before.depth); // displaced
    expect(after.fresh).toBeLessThan(before.fresh); // compacted
    // persistence: state does not recover without new snow/melt
    f.step(0.5, -8); // cold hour: no melt
    const later = f.sample(50, 50);
    expect(later.depth).toBeCloseTo(after.depth, 2);
    expect(later.fresh).toBeLessThan(before.fresh);
  });

  it('melt reduces depth when warm', () => {
    const f = new SnowField(params);
    f.addSnowfall(0.2);
    const d0 = f.depthAt(50, 50);
    f.step(4, 10);
    expect(f.depthAt(50, 50)).toBeLessThan(d0);
  });

  it('serialize round-trips compaction state', () => {
    const f = new SnowField(params);
    f.addSnowfall(0.12);
    for (let i = 0; i < 20; i++) f.wheelRoll(50, 50, 350, 0.1);
    const blob = f.serialize();
    const g = new SnowField(params);
    expect(g.deserialize(blob)).toBe(true);
    expect(g.depthAt(50, 50)).toBeCloseTo(f.depthAt(50, 50), 3);
    expect(g.freshFractionAt(50, 50)).toBeCloseTo(f.freshFractionAt(50, 50), 2);
  });
});

describe('WeatherSystem', () => {
  it('stays within valid states and transitions over time', () => {
    const w = new WeatherSystem(7n);
    const seen = new Set<WeatherState>();
    for (let t = 0; t < 8 * 3600; t += 5) {
      const s = w.step(5, 'temperate', 100, (t / 3600) % 24);
      expect(s.state).toBeGreaterThanOrEqual(0);
      expect(s.state).toBeLessThanOrEqual(WeatherState.Blizzard);
      seen.add(s.state);
      expect(s.wetness).toBeGreaterThanOrEqual(0);
      expect(s.wetness).toBeLessThanOrEqual(1);
      expect(s.temperatureC).toBeGreaterThan(-35);
      expect(s.temperatureC).toBeLessThan(45);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('mountain biome can snow; desert cannot blizzard', () => {
    const mountain = new WeatherSystem(11n);
    let snow = false;
    for (let t = 0; t < 12 * 3600; t += 5) {
      const s = mountain.step(5, 'mountain', 1400, t / 3600 % 24);
      if (s.snowfallRateMPerHour > 0) snow = true;
    }
    expect(snow).toBe(true);

    const desert = new WeatherSystem(11n);
    for (let t = 0; t < 12 * 3600; t += 5) {
      const s = desert.step(5, 'desert', 200, t / 3600 % 24);
      expect(s.state).not.toBe(WeatherState.Blizzard);
      expect(s.state).not.toBe(WeatherState.Snowfall);
    }
  });

  it('blizzard brings strong wind and fog', () => {
    const w = new WeatherSystem(3n);
    w.params.state = WeatherState.Blizzard;
    const s = w.step(30, 'mountain', 1400, 12);
    expect(s.windSpeed).toBeGreaterThan(8);
    expect(s.fogDensity).toBeGreaterThan(0.3);
  });
});
