// Properties: purchase, stacking repair discounts, rent accrual + collection.
import { describe, it, expect } from 'vitest';
import {
  freshProfile, buyProperty, isPropertyOwned, PROPERTIES,
  propertyRepairDiscount, PROPERTY_REPAIR_DISCOUNT_CAP,
  accruePropertyRent, collectPropertyRent, repairCostFor, totalRepairDiscount,
  repairCost, PROPERTY_COLLECT_RADIUS_M,
} from '../src/sim/progression';

describe('properties: purchase', () => {
  it('starts with nothing owned', () => {
    const p = freshProfile();
    expect(p.properties).toEqual([]);
    expect(p.rentBank).toBe(0);
    for (const def of PROPERTIES) expect(isPropertyOwned(p, def.id)).toBe(false);
  });

  it('buys a property the player can afford', () => {
    const p = freshProfile();
    p.credits = 30000;
    const def = PROPERTIES.find((d) => d.price <= 30000)!;
    expect(buyProperty(p, def.id)).toBe(true);
    expect(p.credits).toBe(30000 - def.price);
    expect(isPropertyOwned(p, def.id)).toBe(true);
  });

  it('rejects unaffordable purchases', () => {
    const p = freshProfile();
    expect(buyProperty(p, PROPERTIES[0].id)).toBe(false);
    expect(p.properties.length).toBe(0);
  });

  it('rejects double purchase and unknown ids', () => {
    const p = freshProfile();
    p.credits = 100000;
    const def = PROPERTIES[0];
    expect(buyProperty(p, def.id)).toBe(true);
    expect(buyProperty(p, def.id)).toBe(false);
    expect(buyProperty(p, 'not_a_property')).toBe(false);
    expect(p.properties.length).toBe(1);
  });
});

describe('properties: repair discount', () => {
  it('stacks per property and caps', () => {
    const p = freshProfile();
    p.properties = PROPERTIES.map((d) => d.id);
    const sum = PROPERTIES.reduce((a, d) => a + d.repairDiscount, 0);
    const expected = Math.min(sum, PROPERTY_REPAIR_DISCOUNT_CAP);
    expect(propertyRepairDiscount(p)).toBeCloseTo(expected, 6);
    expect(propertyRepairDiscount(p)).toBeLessThanOrEqual(PROPERTY_REPAIR_DISCOUNT_CAP);
  });

  it('multiplies with the tools discount in the final repair cost', () => {
    const p = freshProfile();
    p.credits = 100000;
    const v = p.vehicles[0];
    v.condition = { engine: 0.5, susp: 1, tires: 1, body: 0.5 };
    const base = repairCost(v);
    // tools only: 20% off
    p.equipment.tools = true;
    const withTools = repairCostFor(p, v);
    expect(withTools).toBe(Math.round(base * 0.8));
    // + one property (10%): 0.8 * 0.9
    const prop = PROPERTIES.find((d) => d.repairDiscount === 0.1)!;
    buyProperty(p, prop.id);
    const withBoth = repairCostFor(p, v);
    expect(withBoth).toBe(Math.round(base * 0.8 * 0.9));
    expect(withBoth).toBeLessThan(withTools);
  });

  it('no properties → identical to the base cost', () => {
    const p = freshProfile();
    const v = p.vehicles[0];
    v.condition = { engine: 0.5, susp: 1, tires: 1, body: 0.5 };
    expect(repairCostFor(p, v)).toBe(repairCost(v));
    expect(totalRepairDiscount(p)).toBe(0);
  });
});

describe('properties: rent economy', () => {
  it('accrues rent per km driven for owned properties only', () => {
    const p = freshProfile();
    accruePropertyRent(p, 10);
    expect(p.rentBank).toBe(0); // nothing owned
    p.credits = 100000;
    buyProperty(p, 'harbor_garage');
    const def = PROPERTIES.find((d) => d.id === 'harbor_garage')!;
    accruePropertyRent(p, 10);
    expect(p.rentBank).toBeCloseTo(def.rentPer10km, 6);
  });

  it('collects rent only when visiting an owned property', () => {
    const p = freshProfile();
    p.credits = 100000;
    buyProperty(p, 'verdanwood_outpost');
    const def = PROPERTIES.find((d) => d.id === 'verdanwood_outpost')!;
    accruePropertyRent(p, 100); // 10 × 10km
    expect(p.rentBank).toBeCloseTo(def.rentPer10km * 10, 6);
    // standing in the middle of nowhere: no collection
    expect(collectPropertyRent(p, 9999, 9999)).toBe(0);
    expect(p.credits).toBe(100000 - def.price);
    // standing at the property: banked into credits
    const got = collectPropertyRent(p, def.pos.x, def.pos.z);
    expect(got).toBe(Math.floor(def.rentPer10km * 10));
    expect(p.rentBank).toBeLessThan(1);
    expect(p.credits).toBe(100000 - def.price + got);
  });

  it('collection respects the visit radius', () => {
    const p = freshProfile();
    p.credits = 100000;
    buyProperty(p, 'harbor_garage');
    const def = PROPERTIES.find((d) => d.id === 'harbor_garage')!;
    accruePropertyRent(p, 50);
    const justOutside = PROPERTY_COLLECT_RADIUS_M + 25;
    expect(collectPropertyRent(p, def.pos.x + justOutside, def.pos.z)).toBe(0);
    expect(collectPropertyRent(p, def.pos.x + 30, def.pos.z)).toBeGreaterThan(0);
  });
});
