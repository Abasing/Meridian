import { describe, it, expect, beforeEach } from 'vitest';
import { evaluateAchievements, ACHIEVEMENTS } from '../src/sim/achievements';
import { advanceChampionships, claimChampionship, seriesProgress, CHAMPIONSHIPS, seriesForEvent } from '../src/sim/championships';
import { freshProfile, buyEquipment, repairCostFor, repaintVehicle, PAINT_PRICE, EQUIPMENT_SHOP } from '../src/sim/progression';

describe('achievements', () => {
  let p = freshProfile();
  beforeEach(() => { p = freshProfile(); });

  it('evaluates conditions against the profile', () => {
    p.credits = 150000;
    const got = evaluateAchievements(p);
    expect(got).toContain('credits_100k');
    expect(got).not.toContain('first_win');
  });

  it('does not re-unlock stored ids', () => {
    p.achievements = ['credits_100k'];
    p.credits = 150000;
    expect(evaluateAchievements(p)).not.toContain('credits_100k');
  });

  it('champion achievement follows completed series', () => {
    for (const e of ['city_gp', 'ring_sprint', 'coast_drag']) advanceChampionships(p, e);
    claimChampionship(p, 'ch_circuit');
    expect(evaluateAchievements(p)).toContain('champion_any');
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(14);
  });
});

describe('championships', () => {
  let p = freshProfile();
  beforeEach(() => { p = freshProfile(); });

  it('advance per event, complete on last stage', () => {
    expect(advanceChampionships(p, 'city_gp')).toHaveLength(0);
    expect(seriesProgress(p, 'ch_circuit')).toEqual({ done: 1, total: 3, claimed: false });
    advanceChampionships(p, 'ring_sprint');
    const done = advanceChampionships(p, 'coast_drag');
    expect(done.map((c) => c.id)).toContain('ch_circuit');
    // claimed only after claiming the bonus (999 flag set by claimChampionship)
    expect(seriesProgress(p, 'ch_circuit').claimed).toBe(false);
    claimChampionship(p, 'ch_circuit');
    expect(seriesProgress(p, 'ch_circuit').claimed).toBe(true);
  });

  it('claim pays once; re-claim rejected', () => {
    for (const e of CHAMPIONSHIPS[0].eventIds) advanceChampionships(p, e);
    const before = p.credits;
    const pay = claimChampionship(p, 'ch_circuit');
    expect(pay?.credits).toBe(12000);
    expect(p.credits).toBe(before + 12000);
    expect(claimChampionship(p, 'ch_circuit')).toBeNull();
  });

  it('an event can belong to several series', () => {
    expect(seriesForEvent('coast_drag').map((c) => c.id)).toContain('ch_circuit');
  });
});

describe('equipment + paint', () => {
  let p = freshProfile();
  beforeEach(() => { p = freshProfile(); p.credits = 50000; });

  it('equipment buys once and discounts repairs', () => {
    const v = p.vehicles[0];
    v.id = 'boreal_rs';
    v.condition = { engine: 0.4, susp: 0.4, tires: 0.4, body: 0.4 };
    const base = repairCostFor(p, v);
    expect(buyEquipment(p, 'tools')).toBe(true);
    expect(repairCostFor(p, v)).toBe(Math.round(base * 0.8));
    expect(buyEquipment(p, 'tools')).toBe(false); // owned
    expect(EQUIPMENT_SHOP.length).toBe(4);
  });

  it('repaint deducts price and applies color', () => {
    const before = p.credits;
    expect(repaintVehicle(p, 0, 0x123456)).toBe(true);
    expect(p.vehicles[0].paint).toBe(0x123456);
    expect(p.credits).toBe(before - PAINT_PRICE);
    // repainting again is allowed (color change, same price)
    const after1 = p.credits;
    expect(repaintVehicle(p, 0, 0x00ff00)).toBe(true);
    expect(p.vehicles[0].paint).toBe(0x00ff00);
    expect(p.credits).toBe(after1 - PAINT_PRICE);
  });

  it('equipment catalogue covers the four spec items', () => {
    for (const id of ['winch', 'fuelTank', 'tires', 'tools']) {
      expect(EQUIPMENT_SHOP.find((e) => e.id === id)).toBeTruthy();
    }
  });
});
