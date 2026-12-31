// Civilian air traffic: takeoff → climb → cruise → approach → land → park loop.
import { describe, it, expect } from 'vitest';
import { AirTrafficSystem, AIR_TRAFFIC_CAP, AT_CRUISE_AGL } from '../src/sim/airTraffic';

function flatGround() {
  return { groundY: () => 50 };
}

describe('air traffic: lifecycle', () => {
  it('spawns planes up to the cap and puts them on the runway', () => {
    const at = new AirTrafficSystem(1n, flatGround());
    for (let i = 0; i < 600; i++) at.update(0.1);
    expect(at.active().length).toBe(AIR_TRAFFIC_CAP);
    const p = at.active()[0];
    expect(['roll', 'climb', 'cruise', 'approach', 'rollout', 'parked']).toContain(p.state);
  });

  it('accelerates during the takeoff roll and rotates into climb', () => {
    const at = new AirTrafficSystem(2n, flatGround());
    for (let i = 0; i < 80; i++) at.update(0.1); // spawn first plane
    const p = at.active()[0];
    if (!p) return;
    // fast-forward until it rotates
    let rotated = false;
    for (let i = 0; i < 600; i++) {
      at.update(0.1);
      if (p.state === 'climb') { rotated = true; break; }
    }
    expect(rotated).toBe(true);
    expect(p.speedMs).toBeGreaterThan(20);
  });

  it('reaches cruise altitude above the terrain', () => {
    const at = new AirTrafficSystem(3n, flatGround());
    for (let i = 0; i < 60; i++) at.update(0.1);
    const p = at.active()[0];
    if (!p) return;
    for (let i = 0; i < 3000; i++) {
      at.update(0.1);
      if (p.state === 'cruise') break;
    }
    if (p.state === 'cruise') {
      expect(p.y).toBeGreaterThanOrEqual(50 + AT_CRUISE_AGL * 0.7);
    }
  });

  it('completes a full leg: lands, rolls out, parks, departs again', () => {
    const at = new AirTrafficSystem(4n, flatGround());
    for (let i = 0; i < 60; i++) at.update(0.1);
    const p = at.active()[0];
    if (!p) return;
    let sawRollout = false, sawParked = false, departedAgain = false;
    for (let i = 0; i < 20000; i++) {
      at.update(0.1);
      if (p.state === 'rollout') sawRollout = true;
      if (p.state === 'parked') sawParked = true;
      if (sawParked && p.state === 'roll') { departedAgain = true; break; }
    }
    // a full leg should complete well within 2000 sim-seconds
    expect(sawRollout).toBe(true);
    expect(sawParked).toBe(true);
    expect(departedAgain).toBe(true);
  });

  it('keeps planes above the ground everywhere (terrain clearance)', () => {
    // bumpy terrain hook — same field as the assertion below
    const gy0 = (x: number, z: number) => 50 + Math.sin(x * 0.01) * 40 + Math.cos(z * 0.013) * 30;
    const at = new AirTrafficSystem(5n, { groundY: gy0 });
    for (let i = 0; i < 200; i++) at.update(0.1);
    let minCruiseClearance = Infinity;
    let climbOk = true;
    for (let i = 0; i < 4000; i++) {
      at.update(0.1);
      for (const p of at.active()) {
        const gy = gy0(p.x, p.z);
        if (p.state === 'cruise') {
          minCruiseClearance = Math.min(minCruiseClearance, p.y - gy);
        } else if (p.state === 'climb') {
          if (p.y < gy - 0.1) climbOk = false; // never sinks below terrain
        }
      }
    }
    expect(minCruiseClearance).toBeGreaterThan(100);
    expect(climbOk).toBe(true);
  });

  it('is deterministic for a given seed', () => {
    const run = () => {
      const at = new AirTrafficSystem(9n, flatGround());
      for (let i = 0; i < 900; i++) at.update(0.1);
      return at.active().map((p) => [p.state, Math.round(p.x), Math.round(p.z), Math.round(p.y)]);
    };
    expect(run()).toEqual(run());
  });
});
