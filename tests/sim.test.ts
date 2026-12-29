import { describe, it, expect } from 'vitest';
import { Spline, Rng, valueNoise2D, curveLookup, airDensityISA } from '../src/sim/math';

describe('Spline', () => {
  it('interpolates control points and computes length', () => {
    const sp = new Spline().build([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }, { x: 300, y: 0 }], false);
    expect(sp.length).toBeGreaterThan(280);
    expect(sp.length).toBeLessThan(310);
    const mid = sp.pointAt(sp.length / 2);
    expect(Math.abs(mid.y)).toBeLessThan(5);
    expect(Math.abs(mid.x - 150)).toBeLessThan(15);
  });

  it('closed loop returns to start', () => {
    const sp = new Spline().build([
      { x: 0, y: 0 }, { x: 100, y: 10 }, { x: 150, y: 100 },
      { x: 50, y: 160 }, { x: -60, y: 90 }, { x: -40, y: 20 },
    ], true);
    const end = sp.pointAt(sp.length);
    const start = sp.pointAt(0);
    expect(end.distanceTo(start)).toBeLessThan(1);
  });

  it('curvature sign: right turn negative (heading decreases for clockwise)', () => {
    // simple arc: points curving left (counterclockwise)
    const sp = new Spline().build([{ x: 0, y: 0 }, { x: 50, y: 20 }, { x: 100, y: 60 }], false);
    const k = sp.curvatureAt(sp.length / 2);
    expect(k).toBeGreaterThan(0); // turning left => positive curvature
  });

  it('nearestS finds closest sample', () => {
    const sp = new Spline().build([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }], false);
    const { s, distance } = sp.nearestS({ x: 100, y: 8 });
    expect(Math.abs(s - 100)).toBeLessThan(10);
    expect(distance).toBeCloseTo(8, 0);
  });
});

describe('Rng + noise determinism', () => {
  it('same seed -> same sequence', () => {
    const a = new Rng(12345n), b = new Rng(12345n);
    for (let i = 0; i < 10; i++) expect(a.next()).toBe(b.next());
  });
  it('noise is stable per coordinate', () => {
    const s = 42n;
    expect(valueNoise2D(s, 1.5, 2.5)).toBe(valueNoise2D(s, 1.5, 2.5));
    expect(valueNoise2D(s, 1.5, 2.5)).not.toBe(valueNoise2D(s, 5.5, 8.5));
  });
});

describe('curveLookup + atmosphere', () => {
  it('interpolates within knots and clamps outside', () => {
    const knots = [{ x: 0, y: 0.4 }, { x: 100, y: 1.0 }, { x: 200, y: 0.8 }];
    expect(curveLookup(knots, 50)).toBeCloseTo(0.7);
    expect(curveLookup(knots, -50)).toBeCloseTo(0.4);
    expect(curveLookup(knots, 300)).toBeCloseTo(0.8);
  });
  it('air density decreases with altitude', () => {
    expect(airDensityISA(0)).toBeCloseTo(1.225, 2);
    expect(airDensityISA(3000)).toBeLessThan(airDensityISA(0));
    expect(airDensityISA(11000)).toBeLessThan(airDensityISA(3000));
  });
});
