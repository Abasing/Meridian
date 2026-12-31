// Wildlife: flocks, scatter/regroup, ground animals wander + flee + despawn.
import { describe, it, expect } from 'vitest';
import {
  WildlifeSystem, FLOCK_COUNT, FLOCK_BIRDS, ANIMAL_CAP,
  ANIMAL_FLEE_M, ANIMAL_DESPAWN_M,
} from '../src/sim/wildlife';

const HOOKS = {
  groundY: () => 10,
  biomeAt: () => 'wild' as const,
};

function player(x = 99999, z = 99999, y = 0, opts: Partial<{ airborne: boolean; fast: boolean }> = {}) {
  return { x, z, y, airborne: opts.airborne ?? false, fast: opts.fast ?? false };
}

describe('wildlife: flocks', () => {
  it('spawns the full flock set with birds', () => {
    const w = new WildlifeSystem(1n, HOOKS);
    w.setAnchorGround(() => 10);
    expect(w.flocks().length).toBe(FLOCK_COUNT);
    for (const f of w.flocks()) {
      expect(f.birds.length).toBe(FLOCK_BIRDS);
      expect(f.altitude).toBeGreaterThan(0);
      expect(f.radius).toBeGreaterThan(0);
    }
  });

  it('birds follow the circuit when the player is far', () => {
    const w = new WildlifeSystem(2n, HOOKS);
    w.setAnchorGround(() => 10);
    w.update(0.016, player()); // far away
    const f = w.flocks()[0];
    expect(f.state).toBe('circuit');
    // birds have world positions and velocity estimates
    const b = f.birds[0];
    expect(Number.isFinite(b.x) && Number.isFinite(b.z)).toBe(true);
    expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(1); // moving along the circuit
  });

  it('scatters when the player flies into the flock, then regroups', () => {
    const w = new WildlifeSystem(3n, HOOKS);
    w.setAnchorGround(() => 10);
    const f = w.flocks()[0];
    // warm up so birds sit on their circuit, then park the player at the
    // flock's live circuit position (not the anchor — the centroid orbits)
    w.update(0.016, player());
    const cx = f.anchorX + Math.cos(f.a) * f.radius;
    const cz = f.anchorZ + Math.sin(f.a) * f.radius;
    w.update(0.016, player(cx, cz, f.groundY + f.altitude, { airborne: true }));
    expect(f.state).toBe('scatter');
    // during scatter birds fly outward/upward
    const b0 = f.birds[0];
    const d0 = Math.hypot(b0.x - cx, b0.z - cz);
    w.update(1.0, player(cx, cz, f.groundY + f.altitude, { airborne: true }));
    const d1 = Math.hypot(b0.x - cx, b0.z - cz);
    expect(d1).toBeGreaterThan(d0);
    // after the regroup window with the player gone, back to circuit
    for (let i = 0; i < 20; i++) w.update(1.0, player());
    expect(f.state).toBe('circuit');
  });

  it('birds move away from the player while scattered', () => {
    const w = new WildlifeSystem(4n, HOOKS);
    w.setAnchorGround(() => 10);
    const f = w.flocks()[0];
    w.update(0.016, player());
    const cx = f.anchorX + Math.cos(f.a) * f.radius;
    const cz = f.anchorZ + Math.sin(f.a) * f.radius;
    w.update(0.016, player(cx, cz, f.groundY, { airborne: false }));
    expect(f.state).toBe('scatter');
    const b = f.birds[0];
    const before = Math.hypot(b.x - cx, b.z - cz);
    w.update(0.5, player(cx, cz, f.groundY));
    const after = Math.hypot(b.x - cx, b.z - cz);
    expect(after).toBeGreaterThanOrEqual(before); // bursting outward (or at least not homing in)
  });
});

describe('wildlife: ground animals', () => {
  it('spawns animals near the player in wild biomes', () => {
    const w = new WildlifeSystem(5n, HOOKS);
    for (let i = 0; i < 120; i++) w.update(0.1, player(0, 0));
    expect(w.animals().length).toBeGreaterThan(0);
    expect(w.animals().length).toBeLessThanOrEqual(ANIMAL_CAP);
  });

  it('does not spawn animals in the city biome', () => {
    const w = new WildlifeSystem(6n, { groundY: () => 5, biomeAt: () => 'city' });
    for (let i = 0; i < 200; i++) w.update(0.1, player(0, 0));
    expect(w.animals().length).toBe(0);
  });

  it('animals flee the player and calm down after they leave', () => {
    const w = new WildlifeSystem(7n, HOOKS);
    for (let i = 0; i < 120; i++) w.update(0.1, player(0, 0));
    expect(w.animals().length).toBeGreaterThan(0);
    // drive into the herd
    const a = w.animals()[0];
    w.update(0.016, player(a.x + 5, a.z, 0, { fast: true }));
    expect(a.state).toBe('flee');
    for (let i = 0; i < 30; i++) w.update(0.1, player(a.x, a.z, 0, { fast: true }));
    expect(a.speed).toBeGreaterThan(2);
    // leave: state calms
    for (let i = 0; i < 60; i++) w.update(0.5, player(a.x + ANIMAL_FLEE_M * 3 + 60, a.z));
    expect(a.state).toBe('wander');
  });

  it('fleeing animals move away from a fast car', () => {
    const w = new WildlifeSystem(8n, HOOKS);
    for (let i = 0; i < 120; i++) w.update(0.1, player(0, 0));
    const a = w.animals()[0];
    const carX = a.x + 20, carZ = a.z;
    const d0 = Math.hypot(a.x - carX, a.z - carZ);
    w.update(0.016, player(carX, carZ, 0, { fast: true }));
    w.update(1.0, player(carX, carZ, 0, { fast: true }));
    const d1 = Math.hypot(a.x - carX, a.z - carZ);
    expect(d1).toBeGreaterThan(d0);
  });

  it('despawns animals the player leaves behind', () => {
    const w = new WildlifeSystem(9n, HOOKS);
    for (let i = 0; i < 120; i++) w.update(0.1, player(0, 0));
    expect(w.animals().length).toBeGreaterThan(0);
    // teleport far away: old animals are culled, fresh spawns appear around
    // the new position — every survivor must be near the player
    const px = ANIMAL_DESPAWN_M * 3, pz = ANIMAL_DESPAWN_M * 3;
    for (let i = 0; i < 5; i++) w.update(1.0, player(px, pz));
    for (const a of w.animals()) {
      expect(Math.hypot(a.x - px, a.z - pz)).toBeLessThanOrEqual(ANIMAL_DESPAWN_M);
    }
  });

  it('is deterministic for a given seed (same spawn sequence)', () => {
    const mk = () => {
      const w = new WildlifeSystem(42n, HOOKS);
      for (let i = 0; i < 120; i++) w.update(0.1, player(100, 200));
      return w.animals().map((a) => [a.kind, Math.round(a.x), Math.round(a.z)]);
    };
    expect(mk()).toEqual(mk());
  });
});
