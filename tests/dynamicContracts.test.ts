// Dynamic daily contracts: determinism, distances, expedition legs.
import { describe, it, expect } from 'vitest';
import { todaysContracts, dayOf, DAILY_CONTRACT_COUNT } from '../src/sim/dynamicContracts';
import { startContract, tickContract, contractObjective, contractPayout } from '../src/sim/contracts';
import { DISCOVERIES } from '../src/sim/worldgen';

describe('daily contracts: generation', () => {
  it('produces the daily set deterministically', () => {
    const a = todaysContracts(7);
    const b = todaysContracts(7);
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
    expect(a.map((c) => c.title)).toEqual(b.map((c) => c.title));
  });

  it('rotates: different days get different boards', () => {
    const d1 = todaysContracts(1).map((c) => c.id).join(',');
    const d2 = todaysContracts(2).map((c) => c.id).join(',');
    const d9 = todaysContracts(9).map((c) => c.id).join(',');
    expect(d1).not.toBe(d2);
    expect(d2).not.toBe(d9);
  });

  it('has unique ids and sane payouts', () => {
    for (let day = 0; day < 12; day++) {
      const cs = todaysContracts(day);
      expect(cs.length).toBe(DAILY_CONTRACT_COUNT);
      const ids = new Set(cs.map((c) => c.id));
      expect(ids.size).toBe(cs.length);
      for (const c of cs) {
        expect(c.pay).toBeGreaterThan(500);
        expect(c.xp).toBeGreaterThan(50);
        expect(c.daily).toBe(true);
        expect(Number.isFinite(c.from.x) && Number.isFinite(c.from.y)).toBe(true);
        expect(Number.isFinite(c.to.x) && Number.isFinite(c.to.y)).toBe(true);
      }
    }
  });

  it('deliveries span a real distance (>= ~1.2 km)', () => {
    for (let day = 0; day < 12; day++) {
      for (const c of todaysContracts(day).filter((c) => c.type === 'delivery' && !c.waypoints)) {
        const d = Math.hypot(c.from.x - c.to.x, c.from.y - c.to.y);
        expect(d).toBeGreaterThanOrEqual(1100); // tolerance for the retry loop
      }
    }
  });

  it('recovery starts at a real discovery site', () => {
    for (let day = 0; day < 12; day++) {
      const rec = todaysContracts(day).find((c) => c.type === 'recovery')!;
      const atSite = DISCOVERIES.some((d) =>
        Math.hypot(d.pos.x - rec.from.x, d.pos.y - rec.from.y) < 5);
      expect(atSite).toBe(true);
    }
  });

  it('expedition chains three distinct remote waypoints', () => {
    for (let day = 0; day < 12; day++) {
      const exp = todaysContracts(day).find((c) => c.waypoints)!;
      expect(exp.waypoints!.length).toBe(3);
      const names = DISCOVERIES.filter((d) =>
        exp.waypoints!.some((w) => Math.hypot(w.x - d.pos.x, w.z - d.pos.y) < 5));
      expect(names.length).toBe(3);
      const ids = new Set(names.map((n) => n.id));
      expect(ids.size).toBe(3);
      for (let i = 1; i < 3; i++) {
        const d = Math.hypot(
          exp.waypoints![i].x - exp.waypoints![i - 1].x,
          exp.waypoints![i].z - exp.waypoints![i - 1].z,
        );
        expect(d).toBeGreaterThanOrEqual(400);
      }
    }
  });
});

describe('daily contracts: multi-leg expedition play', () => {
  it('walks the waypoint legs in order and pays out at the end', () => {
    const exp = todaysContracts(3).find((c) => c.waypoints)!;
    const s = startContract(exp);
    // arrive at the pickup (= first waypoint)
    let r = tickContract(s, exp.from.x, exp.from.y, 1, 1, 40);
    expect(r).toBe('arrived');
    expect(s.legIdx).toBe(1); // pickup IS waypoint 0 → next leg
    // drive to waypoint 1
    const w1 = exp.waypoints![1];
    let obj = contractObjective(s);
    expect(obj.x).toBeCloseTo(w1.x, 3);
    expect(obj.z).toBeCloseTo(w1.z, 3);
    expect(obj.label).toContain('2/3');
    r = tickContract(s, w1.x, w1.z, 1, 1, 40);
    expect(r).toBe('arrived');
    expect(s.legIdx).toBe(2);
    // waypoint 2 completes the contract
    const w2 = exp.waypoints![2];
    obj = contractObjective(s);
    expect(obj.label).toContain('3/3');
    r = tickContract(s, w2.x, w2.z, 1, 1, 40);
    expect(r).toBe('arrived');
    expect(s.phase).toBe('done');
    const pay = contractPayout(s);
    expect(pay.credits).toBe(exp.pay);
  });

  it('cargo wear accrues across expedition legs', () => {
    const exp = todaysContracts(5).find((c) => c.waypoints)!;
    const s = startContract(exp);
    tickContract(s, exp.from.x, exp.from.y, 10, 1, 120); // pickup at speed
    // a few seconds of hauling toward leg 1
    const w1 = exp.waypoints![1];
    for (let i = 0; i < 50; i++) tickContract(s, exp.from.x, exp.from.y, 0.1, 1, 100);
    expect(s.cargoKm).toBeGreaterThan(0.1); // 5 sim-seconds at 100 km/h = 139 m
    void w1;
  });

  it('dayOf derives the rotation day from playtime', () => {
    expect(dayOf(0)).toBe(0);
    expect(dayOf(86399)).toBe(0);
    expect(dayOf(86400)).toBe(1);
    expect(dayOf(86400 * 3.5)).toBe(3);
  });
});
