import { describe, it, expect, beforeEach } from 'vitest';
import {
  freshProfile, levelOf, reputationTier, canAffordLicense, grantLicense,
  canBuyVehicle, buyVehicle, sellVehicle, sellValue, repairVehicle, repairCost,
  buyUpgrade, addXp, applyWear, eventPayout,
} from '../src/sim/progression';
import { applyUpgrades, VEHICLE_SPECS, MAX_UPGRADE_LEVEL, freshUpgrades, upgradeCost } from '../src/sim/vehicleCatalog';
import type { EventDef } from '../src/sim/worldgen';
import { SaveManager, MemoryStorage, computeChecksum } from '../src/sim/save';

describe('progression: XP + licenses', () => {
  it('levels follow XP thresholds', () => {
    expect(levelOf(0)).toBe(0);
    expect(levelOf(999)).toBe(0);
    expect(levelOf(1000)).toBe(1);
    expect(levelOf(8100)).toBe(3);
    expect(levelOf(200000)).toBe(6);
  });

  it('licenses gate on level and fee, consume credits once', () => {
    const p = freshProfile();
    p.credits = 1000;
    expect(canAffordLicense(p, 'street')).toBe(false); // level too low
    addXp(p, 'ground', 1500);
    expect(canAffordLicense(p, 'street')).toBe(true);
    expect(grantLicense(p, 'street')).toBe(true);
    expect(p.credits).toBe(600);
    expect(grantLicense(p, 'street')).toBe(false); // already owned
  });
});

describe('progression: economy', () => {
  let p = freshProfile();
  beforeEach(() => { p = freshProfile(); p.credits = 100000; });

  it('buying a vehicle deducts price and adds ownership once', () => {
    p.licenses.street = true;
    expect(canBuyVehicle(p, 'titan_v8')).toBe(true);
    expect(buyVehicle(p, 'titan_v8')).toBe(true);
    expect(p.credits).toBe(100000 - 55000);
    expect(buyVehicle(p, 'titan_v8')).toBe(false); // already owned
    expect(p.vehicles).toHaveLength(2);
  });

  it('reputation gates expensive machines', () => {
    p.licenses.racing = true;
    addXp(p, 'ground', 3000);
    expect(canBuyVehicle(p, 'kagayaki_rs9')).toBe(false); // rep tier too low
    p.reputation.racer = 500;
    p.credits = 300000; // flagship is expensive
    expect(canBuyVehicle(p, 'kagayaki_rs9')).toBe(true);
  });

  it('sell value falls with wear and condition', () => {
    const v = p.vehicles[0];
    v.id = 'titan_v8';
    v.odometerKm = 0;
    expect(sellValue(v)).toBe(Math.round(55000 * 0.6));
    v.condition.engine = 0.5;
    expect(sellValue(v)).toBeLessThan(Math.round(55000 * 0.6));
    const p2 = freshProfile();
    expect(sellValue(p2.vehicles[0])).toBe(0); // starter car has no resale
  });

  it('cannot sell the last vehicle', () => {
    expect(sellVehicle(p, 0)).toBe(false);
  });

  it('repairs cost more when damaged and restore condition', () => {
    const v = p.vehicles[0];
    v.id = 'boreal_rs';
    v.condition = { engine: 0.5, susp: 0.4, tires: 0.3, body: 0.9 };
    const cost = repairCost(v);
    expect(cost).toBeGreaterThan(500);
    p.credits = cost + 10;
    expect(repairVehicle(p, 0)).toBe(true);
    expect(v.condition.engine).toBe(1);
    expect(p.credits).toBe(10);
  });

  it('upgrades cost credits, cap at max level', () => {
    const spec = VEHICLE_SPECS.get('tern_c40')!;
    const first = upgradeCost(spec, 'engine', 0);
    p.credits = first * 99;
    expect(buyUpgrade(p, 0, 'engine')).toBe(true);
    expect(p.vehicles[0].upgrades.engine).toBe(1);
    for (let i = 0; i < 10; i++) buyUpgrade(p, 0, 'engine');
    expect(p.vehicles[0].upgrades.engine).toBe(MAX_UPGRADE_LEVEL);
  });

  it('event payouts scale with tier and position', () => {
    const e: EventDef = { id: 'x', name: 'X', type: 'circuit', routeId: 'circuit', laps: 2, aiCount: 5, rewardTier: 2, licenseReq: 'street', description: '' };
    const first = eventPayout(e, 1);
    const third = eventPayout(e, 3);
    expect(first.credits).toBeGreaterThan(third.credits);
    expect(first.xp).toBeGreaterThan(third.xp);
  });

  it('wear reduces condition and flags service', () => {
    const v = p.vehicles[0];
    v.condition = { engine: 1, susp: 1, tires: 1, body: 1 };
    const needsService = applyWear(v, 20000, 2.5);
    expect(v.condition.tires).toBeLessThan(1);
    expect(v.odometerKm).toBeGreaterThan(19000);
    expect(needsService).toBe(true);
  });
});

describe('upgrades have mechanical consequences', () => {
  const base = VEHICLE_SPECS.get('tern_c40')!;

  it('engine upgrade adds torque + redline', () => {
    const up = { ...freshUpgrades(), engine: 3 };
    const s = applyUpgrades(base, up);
    expect(s.engine.peakTorqueNm).toBeGreaterThan(base.engine.peakTorqueNm * 1.25);
    expect(s.engine.redlineRpm).toBe(base.engine.redlineRpm + 750);
  });

  it('turbo upgrade creates/strengthens boost', () => {
    const up = { ...freshUpgrades(), turbo: 2 };
    const s = applyUpgrades(base, up);
    expect(s.engine.turbo).not.toBeNull();
    expect(s.engine.turbo!.maxBoostBar).toBeGreaterThan(0.4);
  });

  it('suspension upgrade stiffens springs and shortens travel', () => {
    const up = { ...freshUpgrades(), susp: 4 };
    const s = applyUpgrades(base, up);
    expect(s.suspension.stiffness).toBeGreaterThan(base.suspension.stiffness * 1.5);
    expect(s.wheel.maxTravel).toBeLessThan(base.wheel.maxTravel);
  });

  it('tires upgrade changes compound (grip changes per surface)', () => {
    const up = { ...freshUpgrades(), tires: 3 };
    const s = applyUpgrades(base, up);
    expect(s.defaultTires).not.toBe(base.defaultTires);
  });

  it('weight reduction cuts mass', () => {
    const up = { ...freshUpgrades(), weight: 5 };
    const s = applyUpgrades(base, up);
    expect(s.massKg).toBeLessThan(base.massKg * 0.85);
  });
});

describe('reputation tiers', () => {
  it('advance at thresholds', () => {
    expect(reputationTier(0)).toBe(0);
    expect(reputationTier(70)).toBe(1);
    expect(reputationTier(2500)).toBe(5);
  });
});

describe('save system', () => {
  it('round-trips a profile through memory storage', async () => {
    const sm = new SaveManager(new MemoryStorage());
    const p = freshProfile();
    p.credits = 4242;
    addXp(p, 'ground', 3333);
    p.discoveries.push('ghost_town');
    await sm.save(p);
    const loaded = await sm.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.fromBackup).toBe(false);
    expect(loaded!.profile.credits).toBe(4242);
    expect(loaded!.profile.xp.ground).toBe(3333);
    expect(loaded!.profile.discoveries).toContain('ghost_town');
  });

  it('recovers from a corrupted current slot via backups', async () => {
    const storage = new MemoryStorage();
    const sm = new SaveManager(storage);
    const p = freshProfile();
    p.credits = 777;
    await sm.save(p);
    p.credits = 999;
    await sm.save(p); // backup1 now holds credits 777
    // corrupt the current record (flip a value without fixing checksum)
    const cur = await storage.get('profile:current');
    cur!.data.credits = 1;
    const loaded = await sm.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.profile.credits).toBe(777); // restored from backup
    expect(loaded!.fromBackup).toBe(true);
  });

  it('checksum detects tampering', () => {
    const p = freshProfile();
    const sum = computeChecksum(p);
    p.credits += 1000;
    expect(computeChecksum(p)).not.toBe(sum);
  });

  it('migration merge preserves unknown future fields', async () => {
    const storage = new MemoryStorage();
    const sm = new SaveManager(storage);
    const p = freshProfile();
    p.credits = 555;
    await sm.save(p);
    const rec = await storage.get('profile:current');
    // simulate a future-save field arriving in an old reader
    (rec!.data as unknown as Record<string, unknown>).someFutureField = 'x';
    rec!.checksum = computeChecksum(rec!.data);
    const loaded = await sm.load();
    expect(loaded!.profile.credits).toBe(555);
    expect((loaded!.profile as unknown as Record<string, unknown>).someFutureField).toBe('x');
  });

  it('autosave respects interval', async () => {
    const sm = new SaveManager(new MemoryStorage());
    const p = freshProfile();
    expect(sm.maybeAutosave(p, 0)).toBe(true);
    expect(sm.maybeAutosave(p, 10)).toBe(false);
    expect(sm.maybeAutosave(p, 46)).toBe(true);
  });
});
