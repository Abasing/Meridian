// MERIDIAN - sim/aircraftCatalog.ts
// Air fleet data + economy. Distinct handling: trainer is stable and slow,
// jets are fast with spool lag.

import type { AircraftConfig } from './aero';

export const SPARROW_152: AircraftConfig = {
  name: 'Sparrow 152', jet: false, massKg: 780,
  wingArea: 16.2, wingspan: 10.2, chord: 1.6,
  CL0: 0.42, CLalpha: 5.0, alphaStall: 16 * Math.PI / 180,
  CD0: 0.032, oswald: 0.75,
  pitchAuthority: 2600, rollAuthority: 1500, yawAuthority: 650,
  maxThrustN: 4600, propVmax: 95, spoolS: 0.6, flapCL: 0.5, gearDrag: 0.012,
  vneKmh: 280,
};

export const KESTREL_SR: AircraftConfig = {
  name: 'Kestrel SR', jet: false, massKg: 1240,
  wingArea: 15.8, wingspan: 11.4, chord: 1.4,
  CL0: 0.28, CLalpha: 5.2, alphaStall: 15 * Math.PI / 180,
  CD0: 0.026, oswald: 0.8,
  pitchAuthority: 3800, rollAuthority: 2600, yawAuthority: 900,
  maxThrustN: 6800, propVmax: 130, spoolS: 0.55, flapCL: 0.45, gearDrag: 0.010,
  vneKmh: 420,
};

export const VANGUARD_T2: AircraftConfig = {
  name: 'Vanguard T-2', jet: true, massKg: 5200,
  wingArea: 24.5, wingspan: 11.0, chord: 2.2,
  CL0: 0.10, CLalpha: 4.4, alphaStall: 14 * Math.PI / 180,
  CD0: 0.024, oswald: 0.82,
  pitchAuthority: 22000, rollAuthority: 30000, yawAuthority: 8000,
  maxThrustN: 22000, propVmax: 0, spoolS: 2.2, flapCL: 0.35, gearDrag: 0.014,
  vneKmh: 950,
};

export const ZENITH_FX: AircraftConfig = {
  name: 'Zenith F/X', jet: true, massKg: 7400,
  wingArea: 27.8, wingspan: 10.6, chord: 2.6,
  CL0: 0.06, CLalpha: 4.2, alphaStall: 18 * Math.PI / 180,
  CD0: 0.021, oswald: 0.85,
  pitchAuthority: 34000, rollAuthority: 48000, yawAuthority: 12000,
  maxThrustN: 38000, propVmax: 0, spoolS: 1.9, flapCL: 0.3, gearDrag: 0.013,
  vneKmh: 1250,
};

export const AIRCRAFT: ReadonlyMap<string, AircraftConfig> = new Map([
  ['sparrow_152', SPARROW_152],
  ['kestrel_sr', KESTREL_SR],
  ['vanguard_t2', VANGUARD_T2],
  ['zenith_fx', ZENITH_FX],
]);

export interface AircraftEconomy { price: number; licenseReq: 'air_student' | 'air_private' | 'air_commercial' | 'air_jet'; blurb: string }

export const AIRCRAFT_ECONOMY: ReadonlyMap<string, AircraftEconomy> = new Map([
  ['sparrow_152', { price: 32000, licenseReq: 'air_student', blurb: 'Forgiving trainer. Where every pilot starts.' }],
  ['kestrel_sr', { price: 88000, licenseReq: 'air_private', blurb: 'Fast tourer with real cross-country legs.' }],
  ['vanguard_t2', { price: 260000, licenseReq: 'air_commercial', blurb: 'Jet trainer. Handle the spool, respect the speed.' }],
  ['zenith_fx', { price: 520000, licenseReq: 'air_jet', blurb: 'The sky belongs to whoever can hold it.' }],
]);
