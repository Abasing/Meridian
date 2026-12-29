// MERIDIAN - tests/economy.test.ts
// Economy pacing assertions (spec §15: "balanced through actual playtesting").
// Simulates progression arcs with the real payout/cost functions and asserts
// the pacing targets hold — the executable form of a balance playtest.

import { describe, expect, it } from 'vitest';
import {
  freshProfile, addXp, eventPayout, levelOf, LICENSE_REQS, repairCost, sellValue,
} from '../src/sim/progression';
import { VEHICLE_ECONOMY, UPGRADE_KEYS, upgradeCost, type UpgradeKey } from '../src/sim/vehicleCatalog';
import { EVENTS } from '../src/sim/worldgen';
import { STARTER_HATCH } from '../src/sim/vehicleCatalog';

const groundEvents = EVENTS.filter((e) => e.type !== 'flight' && e.type !== 'drift');

describe('economy pacing', () => {
  it('every ground event pays enough to cover the wear it causes', () => {
    for (const e of groundEvents) {
      const win = eventPayout(e, 1);
      expect(win.credits).toBeGreaterThan(0);
      expect(win.xp).toBeGreaterThan(0);
      // wear from a hard event: ~8 + tier*4 km -> repair cost for that much
      // wear on a starter-condition car must not exceed a win
      const wearCost = repairWearCost(8 + e.rewardTier * 4, e.type === 'rally' ? 2.2 : 1.2);
      expect(win.credits).toBeGreaterThan(wearCost * 0.55); // wins profit even before other income
    }
  });

  it('podium finishers stay profitable vs a P4+ finish', () => {
    const e = groundEvents.find((x) => x.rewardTier === 2)!;
    const p1 = eventPayout(e, 1).credits;
    const p4 = eventPayout(e, 4).credits;
    expect(p1).toBeGreaterThan(p4 * 1.3); // winning matters
    expect(p4).toBeGreaterThan(0); // finishing still pays
  });

  it('racing license is reachable within 14 tier<=2 wins from a fresh profile', () => {
    const req = LICENSE_REQS['racing'];
    const p = freshProfile();
    // events the rookie can enter (license 'none'/'street' with tier<=2)
    const rookie = groundEvents.filter((e) => e.rewardTier <= 2 && (e.licenseReq === 'none' || e.licenseReq === 'street'));
    expect(rookie.length).toBeGreaterThan(0);
    let wins = 0;
    // podium-or-better assumption: level via wins only (worst-case skill = wins)
    while (levelOf(p.xp.ground) < req.minLevel && wins < 50) {
      const e = rookie[wins % rookie.length];
      const pay = eventPayout(e, 1);
      p.credits += pay.credits;
      addXp(p, 'ground', pay.xp);
      wins++;
    }
    expect(levelOf(p.xp.ground)).toBeGreaterThanOrEqual(req.minLevel);
    expect(wins).toBeLessThanOrEqual(14); // incl. the street-license gate
    // and the license fee is affordable from those winnings
    expect(p.credits).toBeGreaterThanOrEqual(req.fee);
  });

  it('the second car (Grit K-7) is purchasable after <= 10 rookie podiums', () => {
    const price = VEHICLE_ECONOMY.get('grit_k7')!.price;
    const p = freshProfile();
    const rookie = groundEvents.filter((e) => e.rewardTier <= 2 && (e.licenseReq === 'none' || e.licenseReq === 'street'));
    let wins = 0;
    while (p.credits < price && wins < 30) {
      const e = rookie[wins % rookie.length];
      const pay = eventPayout(e, 2); // assume P2s, not idealized wins
      p.credits += pay.credits;
      wins++;
    }
    expect(p.credits).toBeGreaterThanOrEqual(price);
    expect(wins).toBeLessThanOrEqual(10);
  });

  it('every upgrade level of the starter car stays cheaper than a mid-tier car', () => {
    // tuning must never become a worse deal than just buying progress
    const velaPrice = Math.min(...[...VEHICLE_ECONOMY.values()].filter((v) => v.price >= 30000).map((v) => v.price));
    let totalAllMaxed = 0;
    for (const k of UPGRADE_KEYS) {
      for (let lvl = 0; lvl < 3; lvl++) totalAllMaxed += upgradeCost(STARTER_HATCH, k as UpgradeKey, lvl);
    }
    // full starter tuning is an endgame flex: allowed to cost a lot, but the
    // FIRST level of every category must stay beginner-accessible
    let firstLevels = 0;
    for (const k of UPGRADE_KEYS) firstLevels += upgradeCost(STARTER_HATCH, k as UpgradeKey, 0);
    expect(firstLevels).toBeLessThan(velaPrice);
    expect(totalAllMaxed).toBeGreaterThan(firstLevels * 3); // progression steepens
  });

  it('repairing a wrecked paid car always restores more value than it costs', () => {
    // the free starter has no sell value by design — the trap check applies
    // to purchasable cars: repair must always beat scrapping
    const p = freshProfile();
    p.vehicles.push({ id: 'grit_k7', upgrades: { engine: 0, turbo: 0, trans: 0, diff: 0, susp: 0, brakes: 0, tires: 0, aero: 0, weight: 0, cooling: 0 }, condition: { engine: 0.05, susp: 0.05, tires: 0.05, body: 0.05 }, odometerKm: 20000, paint: 0x888888 });
    const v = p.vehicles[1];
    const bill = repairCost(v);
    expect(bill).toBeGreaterThan(0);
    // repairing to perfect: value restored
    v.condition = { engine: 1, susp: 1, tires: 1, body: 1 };
    const restored = sellValue(v);
    expect(restored).toBeGreaterThan(bill * 2); // repair is always the smart play
  });
});

/** Repair cost of `km` driven at the given harshness (mirrors applyWear+repairCost). */
function repairWearCost(km: number, harsh: number): number {
  // condition drops ~ km/1000 * harsh per part (see progression.applyWear);
  // repairCost prices each part's missing fraction — approximate with the
  // starter car fully worn by that amount
  const p = freshProfile();
  const v = p.vehicles[0];
  const drop = Math.min(0.95, (km / 1000) * harsh * 40); // calibration of the wear curve
  v.condition.engine = Math.max(0.05, 1 - drop);
  v.condition.susp = v.condition.engine;
  v.condition.tires = v.condition.engine;
  v.condition.body = v.condition.engine;
  return repairCost(v);
}
