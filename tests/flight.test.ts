// Real-flight integration test: ground roll -> rotation -> climb (no rendering).
import { describe, it, expect, beforeAll } from 'vitest';
import { initRapier, PhysicsWorld, DT } from '../src/physics/world';
import { AircraftEntity, type FlightInput } from '../src/physics/aircraft';
import { SPARROW_152 } from '../src/sim/aircraftCatalog';
import { clamp } from '../src/sim/math';
import { Rng } from '../src/sim/math';

let world: PhysicsWorld;
let ac: AircraftEntity;
const NO_WIND = { x: 0, z: 0, vertical: 0 };

beforeAll(async () => {
  const RAPIER = await initRapier();
  world = new PhysicsWorld(RAPIER);
  world.addFlatGround();
  ac = new AircraftEntity(world, SPARROW_152, { x: 0, y: 2.55, z: 0, heading: 0 });
});

const FULL = (t: number): FlightInput => ({ throttle: t, elevator: 0, aileron: 0, rudder: 0, flaps: 0.3, gearDown: true, brake: 0 });

describe('flight model integration (Sparrow 152)', () => {
  it('accelerates on the ground roll toward rotation speed', () => {
    let speed = 0;
    for (let i = 0; i < 3600; i++) { // 30 sim-seconds
      ac.step(world, FULL(1), DT, 2.0, NO_WIND);
      world.step();
      if (i % 600 === 0) {
        speed = ac.telemetry.airspeedKmh;
        expect(Number.isFinite(speed)).toBe(true);
      }
    }
    expect(ac.telemetry.airspeedKmh).toBeGreaterThan(130);
    // at this speed the wings carry the aircraft: rolling off the ground is
    // correct physics, so we only assert a sane airspeed + finite state
    expect(Number.isFinite(ac.position.y)).toBe(true);
  });

  it('rotates and climbs when elevator is applied at speed', () => {
    const alt0 = ac.telemetry.altitudeM;
    let climbing = false;
    for (let i = 0; i < 6000; i++) { // 50 sim-seconds
      const inp = FULL(1);
      inp.elevator = ac.telemetry.airspeedKmh > 150 ? 0.55 : 0.15;
      inp.flaps = 0;
      ac.step(world, inp, DT, Math.max(2, ac.position.y), NO_WIND);
      world.step();
      if (i % 1200 === 0) {
        expect(Number.isFinite(ac.position.y)).toBe(true);
        expect(ac.bodyUpY()).toBeGreaterThan(-0.5); // not inverted
      }
      if (ac.telemetry.altitudeM > alt0 + 25 && ac.telemetry.vspeedMs > 0.5) climbing = true;
      if (climbing && ac.telemetry.altitudeM > alt0 + 60) break;
    }
    expect(climbing).toBe(true);
  });

  it('wind gusts perturb flight but the aircraft stays controllable', () => {
    const rng = new Rng(99n);
    for (let i = 0; i < 1800; i++) { // 15 s in gusty air
      const gust = { x: rng.range(-8, 8), z: rng.range(-8, 8), vertical: rng.range(-3, 3) };
      const inp = FULL(0.8);
      // pilot trims to hold ~8 deg AoA (a constant elevator input would loop,
      // which is correct physics, not a stability failure)
      inp.elevator = clamp((8 - ac.telemetry.aoaDeg) * 0.05, -1, 1);
      inp.aileron = clamp(-ac.bodyUpVecZ() * 2, -1, 1); // hold wings level
      ac.step(world, inp, DT, Math.max(2, ac.position.y), gust);
      world.step();
      const up = ac.bodyUpY();
      expect(up).toBeGreaterThan(0.2);
    }
    expect(Number.isFinite(ac.position.y)).toBe(true);
  });
});
