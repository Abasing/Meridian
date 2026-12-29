import { describe, it, expect } from 'vitest';
import { Spline, Vec2 } from '../src/sim/math';
import { RaceSession, racingLineSpeed } from '../src/sim/racing';
import { EVENTS } from '../src/sim/worldgen';

function buildLoop(): Spline {
  // oval ~628m
  const pts: Vec2[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    pts.push(new Vec2(Math.cos(a) * 100, Math.sin(a) * 100));
  }
  return new Spline().build(pts, true);
}

describe('RaceSession', () => {
  it('creates checkpoints and grid, runs countdown', () => {
    const route = buildLoop();
    const e = EVENTS[0];
    const race = new RaceSession({ event: e, route }, 5);
    expect(race.checkpoints.length).toBeGreaterThan(2);
    expect(race.racers.length).toBe(1 + e.aiCount);
    expect(race.phase).toBe('countdown');
    race.updatePlayer(0, 0, 5000); // 5s countdown in one tick
    expect(race.phase).toBe('running');
  });

  it('player crossing all checkpoints completes a lap; laps complete the race', () => {
    const route = buildLoop();
    const e = EVENTS.find((ev) => ev.id === 'city_gp')!; // 3 laps
    const race = new RaceSession({ event: e, route }, 6);
    race.updatePlayer(0, 0, 10_000); // countdown over
    // teleport the player along the route through every checkpoint repeatedly
    for (let lap = 0; lap < 3; lap++) {
      for (const cp of race.checkpoints) {
        race.updatePlayer(cp.x, cp.z, 500);
        // move slightly so ds/moved logic registers
        race.updatePlayer(cp.x + 0.5, cp.z, 200);
      }
    }
    expect(race.phase).toBe('finished');
    expect(race.playerFinishPosition()).toBe(1);
    expect(race.player.finished).toBe(true);
  });

  it('AI opponents make progress while running', () => {
    const route = buildLoop();
    const e = EVENTS.find((ev) => ev.id === 'city_gp')!;
    const race = new RaceSession({ event: e, route }, 7);
    race.updatePlayer(0, 0, 4000);
    const p0 = race.racers[1].progress;
    for (let i = 0; i < 600; i++) race.stepAI(1 / 60);
    expect(race.racers[1].progress).toBeGreaterThan(p0);
    expect(race.racers[1].s).toBeLessThanOrEqual(route.length);
  });

  it('standings sort by finish time then progress', () => {
    const route = buildLoop();
    const e = EVENTS.find((ev) => ev.id === 'city_gp')!;
    const race = new RaceSession({ event: e, route }, 8);
    race.updatePlayer(0, 0, 4000);
    for (let i = 0; i < 1200; i++) race.stepAI(1 / 60);
    const st = race.standings();
    expect(st[0].progress).toBeGreaterThanOrEqual(st[st.length - 1].progress);
    expect(race.playerPosition()).toBeGreaterThanOrEqual(1);
  });

  it('racing line speed falls in corners and rises on straights', () => {
    const route = buildLoop();
    // corner: near the tightest curvature point; straight-ish: between control points
    let maxK = 0, maxKs = 0, minK = 1, minKs = 0;
    for (let i = 0; i < 100; i++) {
      const s = (i / 100) * route.length;
      const k = Math.abs(route.curvatureAt(s));
      if (k > maxK) { maxK = k; maxKs = s; }
      if (k < minK) { minK = k; minKs = s; }
    }
    const cornerSpeed = racingLineSpeed(route, maxKs);
    const straightSpeed = racingLineSpeed(route, minKs);
    expect(cornerSpeed).toBeLessThan(straightSpeed);
  });
});
