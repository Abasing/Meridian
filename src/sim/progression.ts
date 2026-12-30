// MERIDIAN - sim/progression.ts
// Economy + careers + profile: XP tracks, licenses, reputation, championships,
// payouts and repair costs. Pure logic; the profile shape is the save schema.

import { clamp } from './math';
import { VEHICLE_ECONOMY, VEHICLE_SPECS, upgradeCost, type Upgrades, MAX_UPGRADE_LEVEL } from './vehicleCatalog';

export { upgradeCost };
import type { EventDef } from './worldgen';

export const XP_LEVELS = [0, 1000, 3000, 8000, 20000, 50000, 120000];

export type LicenseId = 'street' | 'racing' | 'rally' | 'drift' | 'air_student' | 'air_private' | 'air_commercial' | 'air_jet';

export interface LicenseReq {
  xpTrack: 'ground' | 'air';
  minLevel: number;
  fee: number;
}

export const LICENSE_REQS: Record<LicenseId, LicenseReq> = {
  street: { xpTrack: 'ground', minLevel: 1, fee: 400 },
  racing: { xpTrack: 'ground', minLevel: 2, fee: 2500 },
  rally: { xpTrack: 'ground', minLevel: 3, fee: 4000 },
  drift: { xpTrack: 'ground', minLevel: 2, fee: 1800 },
  air_student: { xpTrack: 'air', minLevel: 0, fee: 600 },
  air_private: { xpTrack: 'air', minLevel: 2, fee: 6500 },
  air_commercial: { xpTrack: 'air', minLevel: 4, fee: 14000 },
  air_jet: { xpTrack: 'air', minLevel: 5, fee: 26000 },
};

/** Position → payout multiplier (1st, 2nd, ...). */
export const POSITION_MULTIPLIERS = [1.0, 0.62, 0.42, 0.28, 0.2, 0.15, 0.12, 0.1];
const TIER_BASE: Record<number, number> = { 1: 900, 2: 2200, 3: 4200, 4: 7800 };
const TIER_XP: Record<number, number> = { 1: 150, 2: 300, 3: 480, 4: 900 };

export function eventPayout(e: EventDef, position: number, cleanBonus = true): { credits: number; xp: number } {
  const tier = e.rewardTier;
  const mult = POSITION_MULTIPLIERS[clamp(position - 1, 0, POSITION_MULTIPLIERS.length - 1)];
  let credits = Math.round(TIER_BASE[tier] * mult);
  if (position === 1 && cleanBonus) credits = Math.round(credits * 1.12);
  return { credits, xp: Math.round(TIER_XP[tier] * clamp(1.3 - (position - 1) * 0.18, 0.4, 1.3)) };
}

export function eventIsGround(e: EventDef): boolean {
  return e.type !== undefined;
}

// ---------------------------------------------------------------- profile

export interface OwnedVehicle {
  id: string;
  upgrades: Upgrades;
  /** 0..1 per subsystem; 1 = perfect. */
  condition: { engine: number; susp: number; tires: number; body: number };
  odometerKm: number;
  paint: number;
}

/** Journal photo: downscaled JPEG data URL + where/when it was taken. */
export interface PhotoEntry {
  data: string;
  x: number;
  z: number;
  timeH: number;
  label: string;
}

export interface Profile {
  version: number;
  name: string;
  credits: number;
  playtimeS: number;
  pos: { x: number; z: number };
  heading: number;
  vehicles: OwnedVehicle[];
  aircraft: Array<{ id: string; hours: number; condition: number }>;
  activeVehicle: number; // index into vehicles
  licenses: Record<LicenseId, boolean>;
  xp: { ground: number; air: number; expedition: number };
  reputation: { racer: number; pilot: number; explorer: number };
  championships: Record<string, number>; // seriesId -> stages completed
  records: Record<string, { bestTimeMs: number; bestPos: number }>;
  discoveries: string[];
  photos: PhotoEntry[];
  equipment: { winch: boolean; fuelTank: boolean; tires: boolean; tools: boolean };
  achievements: string[];
  worldTimeH: number;
}

// ---------------------------------------------------------------- equipment

export const EQUIPMENT_SHOP = [
  { id: 'winch', name: 'Recovery Winch', price: 9500, blurb: 'Right the car when flipped or beached (press H when nearly stopped).' },
  { id: 'tires', name: 'All-Terrain Tire Set', price: 6800, blurb: '+12% grip on gravel, dirt, mud and sand. Fitted to the active car.' },
  { id: 'tools', name: 'Roadside Tool Kit', price: 4500, blurb: 'Repairs cost 20% less.' },
  { id: 'fuelTank', name: 'Long-Range Fuel Tank', price: 6000, blurb: 'Hauling contracts take 30% less damage penalty.' },
] as const;

export function buyEquipment(p: Profile, id: string): boolean {
  const item = EQUIPMENT_SHOP.find((e) => e.id === id);
  if (!item || p.equipment[id as keyof typeof p.equipment]) return false;
  if (p.credits < item.price) return false;
  p.credits -= item.price;
  p.equipment[id as keyof typeof p.equipment] = true;
  return true;
}

/** Tools discount applied on top of the base repair cost. */
export function repairCostFor(p: Profile, v: OwnedVehicle): number {
  const base = repairCost(v);
  return p.equipment.tools ? Math.round(base * 0.8) : base;
}

/** Paint customization: ₡800 flat, updates the car's paint. */
export const PAINT_PRICE = 800;
export const PAINT_OPTIONS = [0x3a7bd5, 0xc9302c, 0xe0a13a, 0x2f6f4f, 0x7a3f9d, 0xe8e6e0, 0x28282e, 0xd8b024, 0xb3591e, 0x1f6feb];
export function repaintVehicle(p: Profile, index: number, paint: number): boolean {
  const v = p.vehicles[index];
  if (!v || p.credits < PAINT_PRICE) return false;
  p.credits -= PAINT_PRICE;
  v.paint = paint;
  return true;
}

export function freshProfile(name = 'Rookie'): Profile {
  return {
    version: 1,
    name,
    credits: 7500,
    playtimeS: 0,
    pos: { x: 0, z: 0 },
    heading: 0,
    vehicles: [{
      id: 'tern_c40',
      upgrades: { engine: 0, turbo: 0, trans: 0, diff: 0, susp: 0, brakes: 0, tires: 0, aero: 0, weight: 0, cooling: 0 },
      condition: { engine: 1, susp: 1, tires: 1, body: 1 },
      odometerKm: 34,
      paint: 0x3a7bd5,
    }],
    aircraft: [],
    activeVehicle: 0,
    licenses: {
      street: false, racing: false, rally: false, drift: false,
      air_student: false, air_private: false, air_commercial: false, air_jet: false,
    },
    xp: { ground: 0, air: 0, expedition: 0 },
    reputation: { racer: 0, pilot: 0, explorer: 0 },
    championships: {},
    records: {},
    discoveries: [],
  photos: [],
    equipment: { winch: false, fuelTank: false, tires: false, tools: false },
    achievements: [],
    worldTimeH: 9,
  };
}

export function levelOf(xp: number): number {
  let lvl = 0;
  for (let i = 0; i < XP_LEVELS.length; i++) if (xp >= XP_LEVELS[i]) lvl = i;
  return lvl;
}

export function reputationTier(rep: number): number {
  const tiers = [0, 60, 180, 450, 1000, 2200];
  let t = 0;
  for (let i = 0; i < tiers.length; i++) if (rep >= tiers[i]) t = i;
  return t;
}

// ---------------------------------------------------------------- actions

export function canAffordLicense(p: Profile, id: LicenseId): boolean {
  const req = LICENSE_REQS[id];
  return levelOf(req.xpTrack === 'ground' ? p.xp.ground : p.xp.air) >= req.minLevel
    && p.credits >= req.fee;
}

export function grantLicense(p: Profile, id: LicenseId): boolean {
  if (!canAffordLicense(p, id) || p.licenses[id]) return false;
  p.credits -= LICENSE_REQS[id].fee;
  p.licenses[id] = true;
  return true;
}

export function canBuyVehicle(p: Profile, vehicleId: string): boolean {
  const eco = VEHICLE_ECONOMY.get(vehicleId);
  if (!eco) return false;
  if (p.vehicles.some((v) => v.id === vehicleId)) return false;
  if (p.credits < eco.price) return false;
  if (reputationTier(p.reputation.racer + p.reputation.explorer + p.reputation.pilot) < eco.repReq) return false;
  if (eco.licenseReq.startsWith('air')) return true; // aircraft gating via air licenses below
  return p.licenses[eco.licenseReq as LicenseId] || eco.licenseReq === 'none';
}

export function buyVehicle(p: Profile, vehicleId: string): boolean {
  if (!canBuyVehicle(p, vehicleId)) return false;
  const eco = VEHICLE_ECONOMY.get(vehicleId)!;
  p.credits -= eco.price;
  p.vehicles.push({
    id: vehicleId,
    upgrades: { engine: 0, turbo: 0, trans: 0, diff: 0, susp: 0, brakes: 0, tires: 0, aero: 0, weight: 0, cooling: 0 },
    condition: { engine: 1, susp: 1, tires: 1, body: 1 },
    odometerKm: 0,
    paint: VEHICLE_SPECS.get(vehicleId)?.paint ?? 0x888888,
  });
  return true;
}

/** Sell value: 60% base, minus wear and odometer. */
export function sellValue(v: OwnedVehicle): number {
  const price = VEHICLE_ECONOMY.get(v.id)?.price ?? 0;
  if (price === 0) return 0;
  const cond = (v.condition.engine + v.condition.susp + v.condition.tires + v.condition.body) / 4;
  const wear = clamp(1 - v.odometerKm / 40000, 0.7, 1);
  return Math.round(price * 0.6 * cond * wear);
}

export function sellVehicle(p: Profile, index: number): boolean {
  if (index <= 0 && p.vehicles.length === 1) return false; // never lose last car
  const v = p.vehicles[index];
  if (!v) return false;
  p.credits += sellValue(v);
  p.vehicles.splice(index, 1);
  if (p.activeVehicle >= p.vehicles.length) p.activeVehicle = p.vehicles.length - 1;
  return true;
}

export function repairCost(v: OwnedVehicle): number {
  const price = VEHICLE_ECONOMY.get(v.id)?.price ?? 10000;
  const damage = 1 - (v.condition.engine + v.condition.susp + v.condition.tires + v.condition.body) / 4;
  return Math.round(price * 0.08 * damage + 120);
}

export function repairVehicle(p: Profile, index: number): boolean {
  const v = p.vehicles[index];
  if (!v) return false;
  const cost = p.equipment.tools ? Math.round(repairCost(v) * 0.8) : repairCost(v);
  if (p.credits < cost) return false;
  p.credits -= cost;
  v.condition = { engine: 1, susp: 1, tires: 1, body: 1 };
  return true;
}

export function buyUpgrade(p: Profile, vehicleIndex: number, key: keyof Upgrades): boolean {
  const v = p.vehicles[vehicleIndex];
  const spec = v ? VEHICLE_SPECS.get(v.id) : undefined;
  if (!v || !spec) return false;
  if (v.upgrades[key] >= MAX_UPGRADE_LEVEL) return false;
  const cost = upgradeCost(spec, key, v.upgrades[key]);
  if (p.credits < cost) return false;
  p.credits -= cost;
  v.upgrades[key] += 1;
  return true;
}

export function addXp(p: Profile, track: 'ground' | 'air' | 'expedition', amount: number): void {
  p.xp[track] += Math.round(amount);
}

export function addReputation(p: Profile, kind: 'racer' | 'pilot' | 'explorer', amount: number): void {
  p.reputation[kind] += Math.round(amount);
}

/** Apply wear from driving; returns true if any subsystem crossed a service threshold. */
export function applyWear(v: OwnedVehicle, km: number, harshness: number): boolean {
  const wear = km * harshness * 0.00002;
  v.condition.engine = clamp(v.condition.engine - wear * 0.8, 0.15, 1);
  v.condition.susp = clamp(v.condition.susp - wear * 1.2, 0.2, 1);
  v.condition.tires = clamp(v.condition.tires - wear * 1.6, 0.25, 1);
  v.odometerKm += km;
  return v.condition.tires < 0.45 || v.condition.engine < 0.5;
}
