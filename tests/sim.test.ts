import { describe, it, expect } from 'vitest';
import { Spline, Rng, valueNoise2D, curveLookup, airDensityISA } from '../src/sim/math';
import { buildWorldModel } from '../src/sim/worldgen';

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
    const s = 42;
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

describe('river system', () => {
  it('riverInfo finds the channel and the water line descends lake → sea', () => {
    const w = buildWorldModel();
    const gorge = w.riverInfo(-550, 2800);
    expect(gorge).toBeTruthy();
    expect(gorge!.dist).toBeLessThan(7);
    expect(gorge!.waterY).toBeGreaterThan(300);
    expect(gorge!.waterY).toBeLessThan(612);
    const mouth = w.riverInfo(-120, -2250);
    expect(mouth).toBeTruthy();
    expect(mouth!.waterY).toBeLessThan(0); // below sea level
  });

  it('the channel is carved below its banks (away from bridge embankments)', () => {
    const w = buildWorldModel();
    // find a river point far from any road (road crossings are bridges)
    let point: { x: number; z: number } | null = null;
    for (let s = 0; s <= w.river.length; s += 12) {
      const p = w.river.pointAt(s);
      const ri = w.riverInfo(p.x, p.y);
      const near = w.nearestRoad(p.x, p.y);
      // outside the lake basin (waterY < 600) and far from roads (bridges)
      if (near && near.dist > 60 && ri && ri.waterY < 530) { point = { x: p.x, z: p.y }; break; }
    }
    expect(point).toBeTruthy();
    const ri = w.riverInfo(point!.x, point!.z)!;
    expect(ri.dist).toBeLessThan(7);
    const bed = w.terrainHeight(point!.x, point!.z);
    // probe banks in four directions — tight meanders can put the adjacent
    // channel east/west, so at least one cardinal side must rise above
    const banks = [30, -30].flatMap((d) => [
      w.terrainHeight(point!.x + d, point!.z),
      w.terrainHeight(point!.x, point!.z + d),
    ]);
    const highestBank = Math.max(...banks);
    expect(bed).toBeLessThan(ri.waterY); // water above the bed
    expect(highestBank).toBeGreaterThan(bed + 2); // banks rise above the channel
  });

  it('road crossings bridge above the water line', () => {
    const w = buildWorldModel();
    for (const road of w.roads.values()) {
      for (let i = 0; i < road.spline.sampleCount; i++) {
        const p = road.spline.samplePos(i);
        const ri = w.riverInfo(p.x, p.y);
        if (ri && ri.dist < 40) {
          expect(road.elev[i]).toBeGreaterThanOrEqual(ri.waterY + 0.7); // never underwater
        }
      }
    }
  });
});
