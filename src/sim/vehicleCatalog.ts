// MERIDIAN - sim/vehicleCatalog.ts
// Vehicle + aircraft catalog: physics specs (pure data) and economy data
// (prices, unlocks, upgrade tables). Upgrades map to REAL parameter changes
// via applyUpgrades() — a suspension upgrade changes suspension behavior,
// not a stat label.

import { makePistonEngine, makeRotaryEngine, makeStreetGearbox, makeSportGearbox, makeRallyGearbox, type EngineParams, type GearboxParams } from './engine';
import { TireCompound } from './surface';

export interface VehicleSpec {
  id: string;
  name: string;
  klass: 'compact' | 'pickup' | 'sport' | 'muscle' | 'rally' | 'super' | 'expedition' | 'flagship';
  massKg: number;
  halfExtents: { x: number; y: number; z: number };
  comOffsetY: number;
  wheel: { radius: number; width: number; restLength: number; maxTravel: number };
  suspension: { stiffness: number; dampingCompression: number; dampingRelaxation: number; maxForce: number };
  wheelConns: Array<[number, number, number]>;
  steerMax: number;
  brakeTorque: number;
  handbrakeTorque: number;
  engine: EngineParams;
  gearbox: GearboxParams;
  drivetrain: 'rwd' | 'fwd' | 'awd';
  defaultTires: TireCompound;
  downforceCoeff: number;
  dragCoeff: number;
  paint: number;
}

export const STARTER_HATCH: VehicleSpec = {
  id: 'tern_c40', name: 'Tern C40', klass: 'compact', massKg: 980,
  halfExtents: { x: 1.9, y: 0.55, z: 0.8 }, comOffsetY: -0.15,
  wheel: { radius: 0.31, width: 0.2, restLength: 0.35, maxTravel: 0.22 },
  suspension: { stiffness: 28, dampingCompression: 0.5, dampingRelaxation: 0.7, maxForce: 42000 },
  wheelConns: [[1.15, -0.2, -0.72], [1.15, -0.2, 0.72], [-1.15, -0.2, -0.72], [-1.15, -0.2, 0.72]],
  steerMax: 0.55, brakeTorque: 1600, handbrakeTorque: 2200,
  engine: makePistonEngine(165, 6400, null),
  gearbox: makeStreetGearbox(), drivetrain: 'fwd', defaultTires: TireCompound.Street,
  downforceCoeff: 0.55, dragCoeff: 0.42, paint: 0x3a7bd5,
};

export const FLAGSHIP_ROTARY: VehicleSpec = {
  id: 'kagayaki_rs9', name: 'Kagayaki RS-9', klass: 'flagship', massKg: 1290,
  halfExtents: { x: 2.15, y: 0.42, z: 0.85 }, comOffsetY: -0.22,
  wheel: { radius: 0.33, width: 0.26, restLength: 0.3, maxTravel: 0.18 },
  suspension: { stiffness: 42, dampingCompression: 0.75, dampingRelaxation: 0.95, maxForce: 60000 },
  wheelConns: [[1.34, -0.18, -0.78], [1.34, -0.18, 0.78], [-1.34, -0.18, -0.78], [-1.34, -0.18, 0.78]],
  steerMax: 0.5, brakeTorque: 3200, handbrakeTorque: 3600,
  engine: makeRotaryEngine(294, 9200, { maxBoostBar: 0.95, spoolRpm: 2400, fullBoostRpm: 3900, lagS: 0.4 }),
  gearbox: makeSportGearbox(), drivetrain: 'rwd', defaultTires: TireCompound.Sport,
  downforceCoeff: 1.7, dragCoeff: 0.36, paint: 0xc9302c,
};

export const PICKUP: VehicleSpec = {
  id: 'grit_k7', name: 'Grit K-7', klass: 'pickup', massKg: 2050,
  halfExtents: { x: 2.4, y: 0.62, z: 0.95 }, comOffsetY: -0.1,
  wheel: { radius: 0.4, width: 0.3, restLength: 0.42, maxTravel: 0.26 },
  suspension: { stiffness: 26, dampingCompression: 0.55, dampingRelaxation: 0.7, maxForce: 70000 },
  wheelConns: [[1.5, -0.25, -0.85], [1.5, -0.25, 0.85], [-1.5, -0.25, -0.85], [-1.5, -0.25, 0.85]],
  steerMax: 0.5, brakeTorque: 2800, handbrakeTorque: 3200,
  engine: makePistonEngine(460, 4800, null),
  gearbox: makeStreetGearbox(), drivetrain: 'awd', defaultTires: TireCompound.AllTerrain,
  downforceCoeff: 0.3, dragCoeff: 0.62, paint: 0x6b7a52,
};

export const RALLY_AWD: VehicleSpec = {
  id: 'boreal_rs', name: 'Boreal RS', klass: 'rally', massKg: 1230,
  halfExtents: { x: 2.0, y: 0.5, z: 0.82 }, comOffsetY: -0.18,
  wheel: { radius: 0.33, width: 0.25, restLength: 0.38, maxTravel: 0.26 },
  suspension: { stiffness: 36, dampingCompression: 0.7, dampingRelaxation: 0.85, maxForce: 55000 },
  wheelConns: [[1.25, -0.2, -0.75], [1.25, -0.2, 0.75], [-1.25, -0.2, -0.75], [-1.25, -0.2, 0.75]],
  steerMax: 0.6, brakeTorque: 3000, handbrakeTorque: 4000,
  engine: makePistonEngine(420, 7000, { maxBoostBar: 1.1, spoolRpm: 2500, fullBoostRpm: 4000, lagS: 0.45 }),
  gearbox: makeRallyGearbox(), drivetrain: 'awd', defaultTires: TireCompound.Rally,
  downforceCoeff: 1.4, dragCoeff: 0.44, paint: 0x1f6feb,
};

export const MUSCLE: VehicleSpec = {
  id: 'titan_v8', name: 'Titan V8', klass: 'muscle', massKg: 1680,
  halfExtents: { x: 2.3, y: 0.5, z: 0.92 }, comOffsetY: -0.18,
  wheel: { radius: 0.36, width: 0.3, restLength: 0.32, maxTravel: 0.2 },
  suspension: { stiffness: 34, dampingCompression: 0.6, dampingRelaxation: 0.8, maxForce: 58000 },
  wheelConns: [[1.45, -0.2, -0.82], [1.45, -0.2, 0.82], [-1.45, -0.2, -0.82], [-1.45, -0.2, 0.82]],
  steerMax: 0.48, brakeTorque: 2600, handbrakeTorque: 3800,
  engine: makePistonEngine(640, 5900, null),
  gearbox: makeStreetGearbox(), drivetrain: 'rwd', defaultTires: TireCompound.Sport,
  downforceCoeff: 0.8, dragCoeff: 0.5, paint: 0x28282e,
};

export const SUPERCAR: VehicleSpec = {
  id: 'aurelia_sc1', name: 'Aurelia SC1', klass: 'super', massKg: 1420,
  halfExtents: { x: 2.25, y: 0.4, z: 0.98 }, comOffsetY: -0.24,
  wheel: { radius: 0.35, width: 0.32, restLength: 0.28, maxTravel: 0.16 },
  suspension: { stiffness: 52, dampingCompression: 0.85, dampingRelaxation: 1.0, maxForce: 68000 },
  wheelConns: [[1.4, -0.16, -0.88], [1.4, -0.16, 0.88], [-1.4, -0.16, -0.88], [-1.4, -0.16, 0.88]],
  steerMax: 0.46, brakeTorque: 4200, handbrakeTorque: 4200,
  engine: makePistonEngine(620, 8600, null),
  gearbox: makeSportGearbox(), drivetrain: 'awd', defaultTires: TireCompound.Racing,
  downforceCoeff: 2.6, dragCoeff: 0.34, paint: 0xd8b024,
};

export const EXPEDITION_TRUCK: VehicleSpec = {
  id: 'nomad_6x6', name: 'Nomad 6x6', klass: 'expedition', massKg: 3400,
  halfExtents: { x: 2.9, y: 0.85, z: 1.05 }, comOffsetY: -0.05,
  wheel: { radius: 0.5, width: 0.38, restLength: 0.5, maxTravel: 0.34 },
  suspension: { stiffness: 22, dampingCompression: 0.5, dampingRelaxation: 0.65, maxForce: 95000 },
  wheelConns: [[2.0, -0.35, -1.0], [2.0, -0.35, 1.0], [-1.4, -0.35, -1.0], [-1.4, -0.35, 1.0]],
  steerMax: 0.46, brakeTorque: 4200, handbrakeTorque: 4600,
  engine: makePistonEngine(720, 4400, null),
  gearbox: makeStreetGearbox(), drivetrain: 'awd', defaultTires: TireCompound.Offroad,
  downforceCoeff: 0.2, dragCoeff: 0.78, paint: 0xb3591e,
};

export const VEHICLE_SPECS: ReadonlyMap<string, VehicleSpec> = new Map(
  [STARTER_HATCH, FLAGSHIP_ROTARY, PICKUP, RALLY_AWD, MUSCLE, SUPERCAR, EXPEDITION_TRUCK].map((v) => [v.id, v]),
);

// ---------------------------------------------------------------- economy

export interface VehicleEconomy {
  price: number;
  /** reputation tier required to purchase (0 = always). */
  repReq: number;
  licenseReq: 'none' | 'street' | 'racing' | 'rally' | 'drift' | 'none_air' | 'air_private' | 'air_commercial' | 'air_jet';
  blurb: string;
}

export const VEHICLE_ECONOMY: ReadonlyMap<string, VehicleEconomy> = new Map([
  ['tern_c40', { price: 0, repReq: 0, licenseReq: 'none', blurb: 'Everyone starts somewhere. Yours starts here.' }],
  ['grit_k7', { price: 14500, repReq: 0, licenseReq: 'none', blurb: 'Honest AWD workhorse. Hauls, tows, survives.' }],
  ['vela_placeholder', { price: 38000, repReq: 1, licenseReq: 'street', blurb: 'Reserved' }],
  ['titan_v8', { price: 55000, repReq: 0, licenseReq: 'street', blurb: 'Torque is a lifestyle.' }],
  ['nomad_6x6', { price: 88000, repReq: 2, licenseReq: 'none', blurb: 'Six wheels of expedition confidence.' }],
  ['boreal_rs', { price: 62000, repReq: 2, licenseReq: 'rally', blurb: 'Built for stages, happiest sideways.' }],
  ['kagayaki_rs9', { price: 145000, repReq: 3, licenseReq: 'racing', blurb: 'Twin-rotor flagship. Revs like nothing else.' }],
  ['aurelia_sc1', { price: 210000, repReq: 4, licenseReq: 'racing', blurb: 'The fastest thing on Vantara roads.' }],
]);

// ---------------------------------------------------------------- upgrades

export type UpgradeKey = 'engine' | 'turbo' | 'trans' | 'diff' | 'susp' | 'brakes' | 'tires' | 'aero' | 'weight' | 'cooling';
export const UPGRADE_KEYS: readonly UpgradeKey[] = ['engine', 'turbo', 'trans', 'diff', 'susp', 'brakes', 'tires', 'aero', 'weight', 'cooling'];
export const MAX_UPGRADE_LEVEL = 5;

export interface Upgrades extends Record<UpgradeKey, number> {}

export function freshUpgrades(): Upgrades {
  return { engine: 0, turbo: 0, trans: 0, diff: 0, susp: 0, brakes: 0, tires: 0, aero: 0, weight: 0, cooling: 0 };
}

const CLASS_COST_MULT: Record<VehicleSpec['klass'], number> = {
  compact: 0.8, pickup: 1.0, sport: 1.3, muscle: 1.25, rally: 1.35, super: 1.8, expedition: 1.4, flagship: 1.6,
};

/** Cost to take `key` from level `level` to level+1 (credits). */
export function upgradeCost(spec: VehicleSpec, key: UpgradeKey, level: number): number {
  const base = spec.massKg * 0.9 + 2200;
  const keyMult: Record<UpgradeKey, number> = {
    engine: 2.4, turbo: 2.2, trans: 1.4, diff: 1.1, susp: 1.5,
    brakes: 1.2, tires: 0.9, aero: 1.3, weight: 1.6, cooling: 0.8,
  };
  return Math.round(base * keyMult[key] * CLASS_COST_MULT[spec.klass] * (level + 1) * 0.55);
}

/**
 * Apply upgrades to a spec — every level has a mechanical consequence:
 *  engine: +9% peak torque / level, redline +250/level
 *  turbo:  bigger boost, faster spool (level 1 adds a turbo to NA engines)
 *  trans:  quicker shifts
 *  susp:   stiffer springs, more damping, shorter travel
 *  brakes: +12% torque/level
 *  tires:  compound ladder Street→Sport→Rally (grip changes per surface!)
 *  aero:   +downforce, −drag (trade-off handled by physics)
 *  weight: −4% mass/level
 *  cooling: higher overheat threshold, less wear
 */
export function applyUpgrades(spec: VehicleSpec, up: Upgrades): VehicleSpec {
  const s: VehicleSpec = structuredCloneCompat(spec);
  const massMul = Math.pow(0.96, up.weight);
  s.massKg = Math.round(s.massKg * massMul);

  const engine = { ...s.engine, torqueCurve: s.engine.torqueCurve.map((k) => ({ ...k })) };
  engine.peakTorqueNm *= Math.pow(1.09, up.engine);
  engine.redlineRpm += up.engine * 250;
  if (up.turbo > 0) {
    const prev = engine.turbo ?? { maxBoostBar: 0, spoolRpm: 3000, fullBoostRpm: 4800, lagS: 0.7 };
    engine.turbo = {
      maxBoostBar: prev.maxBoostBar + up.turbo * 0.28,
      spoolRpm: Math.max(1800, prev.spoolRpm - up.turbo * 180),
      fullBoostRpm: Math.max(3000, prev.fullBoostRpm - up.turbo * 150),
      lagS: Math.max(0.18, prev.lagS - up.turbo * 0.09),
    };
  } else {
    engine.turbo = spec.engine.turbo;
  }
  engine.overheatC = s.engine.overheatC + up.cooling * 6;
  s.engine = engine;

  s.gearbox = { ...s.gearbox, shiftTimeS: Math.max(0.07, s.gearbox.shiftTimeS - up.trans * 0.035) };

  s.suspension = {
    ...s.suspension,
    stiffness: s.suspension.stiffness * (1 + up.susp * 0.14),
    dampingCompression: s.suspension.dampingCompression * (1 + up.susp * 0.1),
    dampingRelaxation: s.suspension.dampingRelaxation * (1 + up.susp * 0.08),
  };
  s.wheel = { ...s.wheel, maxTravel: Math.max(0.1, s.wheel.maxTravel - up.susp * 0.016) };

  s.brakeTorque *= Math.pow(1.12, up.brakes);
  s.downforceCoeff *= Math.pow(1.18, up.aero);
  s.dragCoeff *= Math.pow(0.965, up.aero);

  // tire ladder: Street → Sport → Racing/AllTerrain by car class and level
  const ladder: Record<string, TireCompound[]> = {
    default: [TireCompound.Street, TireCompound.Street, TireCompound.Sport, TireCompound.Sport, TireCompound.Racing, TireCompound.Racing],
    rally: [TireCompound.Rally, TireCompound.Rally, TireCompound.Rally, TireCompound.Snow, TireCompound.Snow, TireCompound.Rally],
    expedition: [TireCompound.AllTerrain, TireCompound.AllTerrain, TireCompound.AllTerrain, TireCompound.Offroad, TireCompound.Offroad, TireCompound.Offroad],
  };
  const path = ladder[s.klass] ?? ladder.default;
  if (up.tires > 0) s.defaultTires = path[Math.min(MAX_UPGRADE_LEVEL, up.tires)];

  return s;
}

/** structuredClone is unavailable in some node configs; JSON roundtrip is fine
 *  because VehicleSpec is plain data. */
function structuredCloneCompat(spec: VehicleSpec): VehicleSpec {
  return JSON.parse(JSON.stringify(spec)) as VehicleSpec;
}
