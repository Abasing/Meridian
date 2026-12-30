// MERIDIAN - tests/traffic.test.ts
// Ambient traffic fleet: determinism, spawn band, following/overlap invariants,
// fleet cap, movement, parked-car generation and despawn behavior.

import { describe, it, expect } from 'vitest';
import { buildWorldModel, type WorldModel } from '../src/sim/worldgen';
import {
  TrafficSystem,
  parkedCars,
  pedestrians,
  WalkingCrowd,
  TRAFFIC_FLEET_CAP,
  TRAFFIC_DESPAWN_M,
  TRAFFIC_MIN_GAP_M,
  TRAFFIC_KINDS,
} from '../src/sim/traffic';

// One shared world model — TrafficSystem only reads it, so every test can
// reuse the same instance built exactly like main.ts does.
let sharedWorld: WorldModel | null = null;
function world(): WorldModel {
  if (!sharedWorld) sharedWorld = buildWorldModel();
  return sharedWorld;
}

describe('TrafficSystem', () => {
  it('two systems stepped identically produce identical fleets', () => {
    const a = new TrafficSystem(world());
    const b = new TrafficSystem(world());
    for (let i = 0; i < 120; i++) {
      a.update(120 + i * 0.1, -40, 1 / 60, 0);
      b.update(120 + i * 0.1, -40, 1 / 60, 0);
    }
    const va = a.vehicles;
    const vb = b.vehicles;
    expect(va.length).toBe(vb.length);
    expect(va.length).toBeGreaterThan(0);
    for (let i = 0; i < va.length; i++) {
      expect(va[i].roadId).toBe(vb[i].roadId);
      expect(va[i].s).toBe(vb[i].s);
      expect(va[i].dir).toBe(vb[i].dir);
      expect(va[i].laneOffset).toBe(vb[i].laneOffset);
      expect(va[i].speedKmh).toBe(vb[i].speedKmh);
      expect(va[i].kind).toBe(vb[i].kind);
      expect(va[i].colorIdx).toBe(vb[i].colorIdx);
      expect(va[i].x).toBe(vb[i].x);
      expect(va[i].z).toBe(vb[i].z);
      expect(va[i].headingRad).toBe(vb[i].headingRad);
    }
    const aa = a.active();
    const ab = b.active();
    expect(aa.length).toBe(ab.length);
    for (let i = 0; i < aa.length; i++) {
      expect(aa[i].x).toBe(ab[i].x);
      expect(aa[i].z).toBe(ab[i].z);
    }
  });

  it('keeps every active vehicle inside the spawn/despawn band around the player', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 60; i++) t.update(0, 0, 0.25, 0);
    const agents = t.active();
    expect(agents.length).toBeGreaterThan(0);
    for (const a of agents) {
      const d = Math.hypot(a.x, a.z);
      expect(d).toBeLessThanOrEqual(1000);
    }
  });

  it('never overlaps vehicles sharing road, lane and direction', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 90; i++) t.update(0, 0, 0.25, 0);
    const vs = t.vehicles;
    expect(vs.length).toBeGreaterThan(0);
    const w = world();
    for (let i = 0; i < vs.length; i++) {
      for (let j = i + 1; j < vs.length; j++) {
        const a = vs[i], b = vs[j];
        if (a.roadId !== b.roadId) continue;
        if (a.dir !== b.dir) continue;
        if (Math.sign(a.laneOffset) !== Math.sign(b.laneOffset)) continue;
        const road = w.roads.get(a.roadId)!;
        let gap = Math.abs(a.s - b.s);
        if (road.def.closed) gap = Math.min(gap, road.spline.length - gap);
        expect(gap).toBeGreaterThanOrEqual(TRAFFIC_MIN_GAP_M - 1e-6);
      }
    }
  });

  it('respects the fleet cap and fills it near the city', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 80; i++) t.update(0, 0, 0.25, 0);
    expect(t.count).toBe(t.vehicles.length);
    expect(t.vehicles.length).toBeLessThanOrEqual(TRAFFIC_FLEET_CAP);
    expect(t.vehicles.length).toBe(TRAFFIC_FLEET_CAP); // city center has plenty of road
  });

  it('vehicles actually move: total travel grows once dt > 0', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 8; i++) t.update(0, 0, 0.25, 0);
    expect(t.vehicles.length).toBeGreaterThan(0);
    const snap = t.vehicles.map((v) => ({ v, s: v.s }));
    const progressBefore = t.vehicles.reduce((sum, v) => sum + v.dir * v.s, 0);
    for (let i = 0; i < 8; i++) t.update(0, 0, 0.25, 0);
    let moved = 0;
    for (const { v, s } of snap) moved += Math.abs(v.s - s);
    const progressAfter = t.vehicles.reduce((sum, v) => sum + v.dir * v.s, 0);
    expect(moved).toBeGreaterThan(60);
    expect(progressAfter).toBeGreaterThan(progressBefore);
    for (const v of t.vehicles) {
      const spec = TRAFFIC_KINDS[v.kind];
      expect(v.baseSpeedKmh).toBeGreaterThanOrEqual(spec.speedMinKmh);
      expect(v.baseSpeedKmh).toBeLessThanOrEqual(spec.speedMaxKmh);
    }
  });

  it('speeds stay within per-kind ranges', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 50; i++) t.update(200, -100, 0.25, 0);
    expect(t.vehicles.length).toBeGreaterThan(0);
    for (const v of t.vehicles) {
      const spec = TRAFFIC_KINDS[v.kind];
      expect(v.baseSpeedKmh).toBeGreaterThanOrEqual(spec.speedMinKmh);
      expect(v.baseSpeedKmh).toBeLessThanOrEqual(spec.speedMaxKmh);
      expect(['car', 'van', 'truck']).toContain(v.kind);
      expect(v.colorIdx).toBeGreaterThanOrEqual(0);
      expect(v.colorIdx).toBeLessThan(8);
      // right-hand traffic: direction and lane side agree
      if (v.dir === 1) expect(v.laneOffset).toBeGreaterThan(0);
      else expect(v.laneOffset).toBeLessThan(0);
    }
  });
});

describe('parkedCars', () => {
  it('is deterministic across calls and every car sits on a road edge', () => {
    const w = world();
    const p1 = parkedCars(w);
    const p2 = parkedCars(w);
    expect(p1.length).toBeGreaterThan(0);
    expect(p2).toEqual(p1);

    // far right edge of a two-way city road: perpendicular distance to the
    // nearest road centerline must be inside that road's half width
    for (const c of p1) {
      const near = w.nearestRoad(c.x, c.z);
      expect(near).not.toBeNull();
      expect(near!.dist).toBeLessThanOrEqual(near!.road.def.width * 0.5 + 0.01);
      expect(['car', 'van', 'truck']).toContain(c.kind);
    }
  });

  it('only parks on city-region streets', () => {
    const w = world();
    const parked = parkedCars(w);
    expect(parked.length).toBeGreaterThan(0);
    // every placement must be inside the Meridian City region radius
    for (const c of parked) {
      const d = Math.hypot(c.x, c.z);
      expect(d).toBeLessThan(1400);
    }
  });
});

describe('fleet turnover', () => {
  it('empties the fleet when the player teleports far from any road', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 30; i++) t.update(0, 0, 0.25, 0);
    expect(t.vehicles.length).toBeGreaterThan(0);
    // (3200, -2200) is open dune country: > 2 km from every road
    for (let i = 0; i < 6; i++) t.update(3200, -2200, 0.25, 0);
    expect(t.vehicles.length).toBe(0);
    expect(t.active().length).toBe(0);
  });

  it('despawns nothing while the player stays put', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 60; i++) t.update(0, 0, 0.25, 0);
    const count = t.vehicles.length;
    for (let i = 0; i < 20; i++) t.update(0, 0, 0.25, 0);
    expect(t.vehicles.length).toBeGreaterThanOrEqual(count - 2); // stable population
    expect(t.vehicles.length).toBeLessThanOrEqual(TRAFFIC_FLEET_CAP);
  });

  it('rebuilds the fleet around the player after a long relocation', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 30; i++) t.update(0, 0, 0.25, 0);
    const oldFleet = t.vehicles.map((v) => ({ x: v.x, z: v.z }));
    expect(oldFleet.length).toBeGreaterThan(0);
    // drive east to the Oskaran Highway approach
    for (let i = 0; i < 10; i++) t.update(3000, 0, 0.25, 0);
    expect(t.vehicles.length).toBeGreaterThan(0);
    for (const v of t.vehicles) {
      const dNew = Math.hypot(v.x - 3000, v.z - 0);
      expect(dNew).toBeLessThanOrEqual(TRAFFIC_DESPAWN_M + 10);
      for (const o of oldFleet) {
        const dOld = Math.hypot(v.x - o.x, v.z - o.z);
        expect(dOld).toBeGreaterThan(1); // no vehicle froze in place
      }
    }
  });
});

describe('TrafficSystem: yields to the player', () => {
  it('brakes for a player standing in its path and stops short', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 40; i++) t.update(0, 0, 0.25, 0);
    expect(t.vehicles.length).toBeGreaterThan(0);
    // pick a moving vehicle and teleport the player 25m ahead of it
    const v = t.vehicles.find((x) => !x.held && x.speedKmh > 5)!;
    expect(v).toBeTruthy();
    const dirX = Math.cos(v.headingRad), dirZ = Math.sin(v.headingRad);
    const px = v.x + dirX * 25, pz = v.z + dirZ * 25;
    const speedBefore = v.speedKmh;
    t.update(px, pz, 0.25, 0);
    expect(v.speedKmh).toBeLessThan(speedBefore);
    // after settling a few ticks the vehicle should crawl/stop before the player
    for (let i = 0; i < 12; i++) t.update(px, pz, 0.25, 0);
    const dist = Math.hypot(v.x - px, v.z - pz);
    expect(v.speedKmh).toBeLessThan(12); // creeping, not cruising
    expect(dist).toBeGreaterThan(4); // never reaches the player
  });

  it('ignores the player standing well off to the side', () => {
    const t = new TrafficSystem(world());
    for (let i = 0; i < 40; i++) t.update(0, 0, 0.25, 0);
    const v = t.vehicles.find((x) => !x.held && x.speedKmh > 5)!;
    const dirX = Math.cos(v.headingRad), dirZ = Math.sin(v.headingRad);
    // 40m ahead but 30m to the side — outside the 7m path corridor
    const px = v.x + dirX * 40 - dirZ * 30, pz = v.z + dirZ * 40 + dirX * 30;
    const speedBefore = v.speedKmh;
    t.update(px, pz, 0.25, 0);
    expect(v.speedKmh).toBeCloseTo(speedBefore, 6);
  });
});

describe('pedestrians()', () => {
  it('deterministic across calls, all in the city, facing roads', () => {
    const a = pedestrians(world());
    const b = pedestrians(world());
    expect(a.length).toBeGreaterThan(10);
    expect(a).toEqual(b);
    for (const pd of a) {
      const region = world().regionAt(pd.x, pd.z);
      expect(region?.biome).toBe('city');
      expect(pd.scale).toBeGreaterThan(0.8);
      expect(pd.scale).toBeLessThan(1.2);
    }
  });

  it('keeps clear of parked cars (nobody stands inside a parking slot)', () => {
    const peds = pedestrians(world());
    const parked = parkedCars(world());
    for (const pd of peds) {
      for (const pv of parked) {
        expect(Math.hypot(pd.x - pv.x, pd.z - pv.z)).toBeGreaterThan(1.2);
      }
    }
  });
});

describe('WalkingCrowd', () => {
  it('walkers advance along their sidewalk, deterministically', () => {
    const a = new WalkingCrowd(world());
    const b = new WalkingCrowd(world());
    expect(a.walkers.length).toBeGreaterThan(10);
    const x0 = a.walkers.map((w) => w.x);
    a.update(0.25); a.update(0.25);
    b.update(0.25); b.update(0.25);
    // positions changed
    let moved = 0;
    for (let i = 0; i < a.walkers.length; i++) {
      if (Math.abs(a.walkers[i].x - x0[i]) > 0.05) moved++;
      expect(a.walkers[i].x).toBeCloseTo(b.walkers[i].x, 9);
      expect(a.walkers[i].z).toBeCloseTo(b.walkers[i].z, 9);
    }
    expect(moved).toBeGreaterThan(a.walkers.length * 0.8);
  });

  it('walk phase advances with stride and stays in [0, 2π)', () => {
    const c = new WalkingCrowd(world());
    const p0 = c.walkers[0].phase;
    c.update(0.72 / c.walkers[0].speedMs); // exactly one stride
    const p1 = c.walkers[0].phase;
    expect(Math.abs((p1 - p0) % (Math.PI * 2))).toBeCloseTo(0, 5);
    for (const w of c.walkers) {
      expect(w.phase).toBeGreaterThanOrEqual(0);
      expect(w.phase).toBeLessThan(Math.PI * 2 + 1e-9);
    }
  });

  it('walkers stay near their roads and turn around at the ends', () => {
    const c = new WalkingCrowd(world());
    for (let i = 0; i < 600; i++) c.update(0.25); // ~2.5 min sim
    const roads = [...world().roads.values()];
    for (const w of c.walkers) {
      const road = roads[w.roadIdx];
      const near = world().nearestRoad(w.x, w.z) as { road: { def: { id: string } } };
      expect(near.road.def.id).toBe(road.def.id);
      expect(w.dir === 1 || w.dir === -1).toBe(true);
    }
  });
});

describe('WalkingCrowd: player awareness', () => {
  it('freezes and faces the player when the car is close, resumes after', () => {
    const c = new WalkingCrowd(world());
    const w = c.walkers[0];
    const s0 = w.s;
    // park the player right next to the walker
    for (let i = 0; i < 8; i++) c.update(0.25, w.x + 3, w.z + 3);
    expect(w.s).toBe(s0); // paused
    // heading faces the player
    const face = Math.atan2(-(w.z - (w.z + 3)), -(w.x - (w.x + 3)));
    expect(w.headingRad).toBeCloseTo(face, 5);
    // player leaves → walking resumes
    for (let i = 0; i < 6; i++) c.update(0.25, w.x + 600, w.z + 600);
    expect(w.s).not.toBe(s0);
  });

  it('sidesteps away when the car is nearly on top of the walker, then returns', () => {
    const c = new WalkingCrowd(world());
    const w = c.walkers[0];
    const d0 = w.dodge;
    for (let i = 0; i < 10; i++) c.update(0.25, w.x + 2, w.z + 2);
    expect(Math.abs(w.dodge)).toBeGreaterThan(0.5); // dodged
    expect(Math.abs(w.dodge)).toBeLessThanOrEqual(2.3);
    for (let i = 0; i < 20; i++) c.update(0.25, w.x + 500, w.z + 500);
    expect(Math.abs(w.dodge)).toBeLessThan(0.1); // settled back
    void d0;
  });

  it('stays deterministic with a player present', () => {
    const a = new WalkingCrowd(world());
    const b = new WalkingCrowd(world());
    for (let i = 0; i < 20; i++) {
      const px = 100 + i, pz = -50 + i * 2;
      a.update(0.25, px, pz);
      b.update(0.25, px, pz);
    }
    for (let i = 0; i < a.walkers.length; i++) {
      expect(a.walkers[i].x).toBeCloseTo(b.walkers[i].x, 9);
      expect(a.walkers[i].z).toBeCloseTo(b.walkers[i].z, 9);
    }
  });
});
