import { describe, it, expect } from 'vitest';
import { computeAero, type AeroState } from '../src/sim/aero';
import { SPARROW_152, VANGUARD_T2, AIRCRAFT, AIRCRAFT_ECONOMY } from '../src/sim/aircraftCatalog';

const state = (over: Partial<AeroState> = {}): AeroState => ({
  velBody: { x: 30, y: 0, z: 0 },
  rates: { pitch: 0, roll: 0, yaw: 0 },
  altitudeM: 100, heightAGL: 100,
  gearDown: false, flaps: 0, throttle: 0,
  elevator: 0, aileron: 0, rudder: 0,
  windWorld: { x: 0, z: 0, vertical: 0 },
  dt: 1 / 60,
  ...over,
});

describe('aerodynamics', () => {
  it('lift rises with airspeed (level flight needs higher speed w/o AoA)', () => {
    const slow = computeAero(SPARROW_152, state({ velBody: { x: 20, y: 0, z: 0 } }));
    const fast = computeAero(SPARROW_152, state({ velBody: { x: 45, y: 0, z: 0 } }));
    expect(fast.force.y).toBeGreaterThan(slow.force.y * 3);
  });

  it('positive AoA generates lift; negative AoA generates downforce', () => {
    // descending slightly relative to nose = positive AoA
    const up = computeAero(SPARROW_152, state({ velBody: { x: 40, y: -6, z: 0 } }));
    const down = computeAero(SPARROW_152, state({ velBody: { x: 40, y: 6, z: 0 } }));
    expect(up.force.y).toBeGreaterThan(1000);
    expect(down.force.y).toBeLessThan(up.force.y);
  });

  it('stalls beyond the critical angle: lift collapses and buffet appears', () => {
    const nearStall = computeAero(SPARROW_152, state({ velBody: { x: 30, y: -7.5, z: 0 } }));
    const stalled = computeAero(SPARROW_152, state({ velBody: { x: 30, y: -18, z: 0 } }));
    expect(stalled.stallFactor).toBeGreaterThan(0.5);
    expect(nearStall.stallFactor).toBeLessThan(0.4);
    // stalled lift must be far below its unstalled equivalent at same AoA would be
    expect(stalled.CL).toBeLessThan(nearStall.CL * 0.9);
  });

  it('drag grows with speed; gear adds drag', () => {
    const slow = computeAero(SPARROW_152, state({ velBody: { x: 25, y: 0, z: 0 } }));
    const fast = computeAero(SPARROW_152, state({ velBody: { x: 50, y: 0, z: 0 } }));
    expect(Math.abs(fast.force.x)).toBeGreaterThan(Math.abs(slow.force.x) * 2);
    const clean = computeAero(SPARROW_152, state({ velBody: { x: 40, y: 0, z: 0 }, gearDown: false }));
    const dirty = computeAero(SPARROW_152, state({ velBody: { x: 40, y: 0, z: 0 }, gearDown: true }));
    expect(Math.abs(dirty.force.x)).toBeGreaterThan(Math.abs(clean.force.x));
  });

  it('ground effect reduces induced drag near the runway', () => {
    const high = computeAero(SPARROW_152, state({ velBody: { x: 40, y: -4, z: 0 }, heightAGL: 60 }));
    const low = computeAero(SPARROW_152, state({ velBody: { x: 40, y: -4, z: 0 }, heightAGL: 2 }));
    expect(low.CL).toBeGreaterThan(high.CL);
  });

  it('prop thrust fades with speed; jet thrust does not', () => {
    const propSlow = computeAero(SPARROW_152, state({ throttle: 1 }));
    const propFast = computeAero(SPARROW_152, state({ velBody: { x: 60, y: 0, z: 0 }, throttle: 1 }));
    expect(propFast.thrust).toBeLessThan(propSlow.thrust);
    const jetSlow = computeAero(VANGUARD_T2, state({ velBody: { x: 60, y: 0, z: 0 }, throttle: 1 }));
    const jetFast = computeAero(VANGUARD_T2, state({ velBody: { x: 200, y: 0, z: 0 }, throttle: 1 }));
    expect(jetFast.thrust).toBeCloseTo(jetSlow.thrust, -1);
  });

  it('air density falls with altitude (jets notice, wings too)', () => {
    const low = computeAero(VANGUARD_T2, state({ velBody: { x: 120, y: 0, z: 0 }, throttle: 1, altitudeM: 100 }));
    const high = computeAero(VANGUARD_T2, state({ velBody: { x: 120, y: 0, z: 0 }, throttle: 1, altitudeM: 9000 }));
    expect(high.thrust).toBeLessThan(low.thrust);
    expect(high.density).toBeLessThan(low.density);
  });

  it('control inputs create moments that scale with airspeed', () => {
    const slow = computeAero(SPARROW_152, state({ velBody: { x: 15, y: 0, z: 0 }, elevator: 1 }));
    const fast = computeAero(SPARROW_152, state({ velBody: { x: 45, y: 0, z: 0 }, elevator: 1 }));
    expect(Math.abs(fast.torque.pitch)).toBeGreaterThan(Math.abs(slow.torque.pitch));
  });

  it('trainer stalls gently later than the jet; catalog is complete', () => {
    expect(SPARROW_152.alphaStall).toBeGreaterThan(VANGUARD_T2.alphaStall);
    expect(AIRCRAFT.size).toBe(4);
    for (const eco of AIRCRAFT_ECONOMY.values()) {
      expect(eco.price).toBeGreaterThan(0);
    }
  });
});
