// Real Rapier physics tests: the same entities the game uses, run headless.
import { describe, it, expect, beforeAll } from 'vitest';
import { initRapier, PhysicsWorld, DT } from '../src/physics/world';
import { VehicleEntity } from '../src/physics/vehicle';
import { STARTER_HATCH } from '../src/sim/vehicleCatalog';

let world: PhysicsWorld;
let car: VehicleEntity;

beforeAll(async () => {
  const RAPIER = await initRapier();
  world = new PhysicsWorld(RAPIER);
  world.addFlatGround();
  car = new VehicleEntity(world, STARTER_HATCH, { x: 0, y: 1.4, z: 0 });
  // settle
  const idle = { throttle: 0, brake: 0.2, steer: 0, handbrake: false };
  for (let i = 0; i < 240; i++) { car.step(DT, idle); world.step(); }
});

const DRIVE_INPUT = { throttle: 1, brake: 0, steer: 0, handbrake: false };

describe('vehicle physics (Rapier)', () => {
  it('settles onto suspension at ride height', () => {
    const p = car.position;
    // chassis center should be around wheel radius + suspension travel above ground
    expect(p.y).toBeGreaterThan(0.45);
    expect(p.y).toBeLessThan(1.2);
    expect(car.telemetry.wheelContacts).toBe(4);
  });

  it('accelerates forward under throttle', () => {
    const v0 = car.telemetry.speedKmh;
    for (let i = 0; i < 240; i++) { car.step(DT, DRIVE_INPUT); world.step(); }
    expect(car.telemetry.speedKmh).toBeGreaterThan(v0 + 20);
    expect(car.telemetry.gear).toBeGreaterThan(0);
  });

  it('brakes to a stop and holds still', () => {
    for (let i = 0; i < 480; i++) {
      car.step(DT, { throttle: 0, brake: 1, steer: 0, handbrake: false });
      world.step();
    }
    expect(car.telemetry.speedKmh).toBeLessThan(1);
    const p = car.position;
    for (let i = 0; i < 120; i++) {
      car.step(DT, { throttle: 0, brake: 1, steer: 0, handbrake: false });
      world.step();
    }
    const p2 = car.position;
    expect(Math.hypot(p2.x - p.x, p2.z - p.z)).toBeLessThan(0.5);
  });

  it('steering changes heading', () => {
    car.reset({ x: 0, y: 1.0, z: 0 });
    for (let i = 0; i < 120; i++) { car.step(DT, DRIVE_INPUT); world.step(); }
    const heading0 = Math.atan2(car.forwardVec().z, car.forwardVec().x);
    for (let i = 0; i < 180; i++) {
      car.step(DT, { throttle: 0.6, brake: 0, steer: 1, handbrake: false });
      world.step();
    }
    const heading1 = Math.atan2(car.forwardVec().z, car.forwardVec().x);
    let d = heading1 - heading0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    expect(Math.abs(d)).toBeGreaterThan(0.15); // turned meaningfully
    expect(Number.isFinite(car.position.y)).toBe(true);
    expect(Number.isFinite(car.telemetry.speedKmh)).toBe(true);
  });

  it('stays upright under normal driving (stability assists working)', () => {
    car.reset({ x: 0, y: 1.0, z: 0 });
    for (let i = 0; i < 600; i++) {
      const steer = Math.sin(i * DT * 1.5) * 0.6;
      car.step(DT, { throttle: 0.7, brake: 0, steer, handbrake: false });
      world.step();
      const up = car.bodyUpY(); // upright ~1, flipped ~-1
      expect(up).toBeGreaterThan(0.2);
    }
  });

  it('reset restores upright pose', () => {
    car.reset({ x: 0, y: 1.2, z: 0 });
    const q = car.rotationQuat;
    expect(Math.abs(q.w - 1)).toBeLessThan(0.01);
    expect(car.position.y).toBeCloseTo(1.2, 1);
  });
});
