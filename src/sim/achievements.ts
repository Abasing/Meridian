// MERIDIAN - sim/achievements.ts
// Achievement definitions + pure evaluation over the player profile.
// Called after payouts/discoveries; unlocked ids are stored on the profile.

import type { Profile } from './progression';

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  /** returns true when the profile satisfies the condition */
  test: (p: Profile) => boolean;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'first_win', name: 'Checkered Debut', desc: 'Win any event.', test: (p) => Object.values(p.records).some((r) => r.bestPos === 1) },
  { id: 'events_10', name: 'Regular Racer', desc: 'Finish 10 events.', test: (p) => Object.keys(p.records).length >= 10 },
  { id: 'events_25', name: 'Grid Veteran', desc: 'Finish 25 events.', test: (p) => Object.keys(p.records).length >= 25 },
  { id: 'discoveries_5', name: 'Off the Map', desc: 'Record 5 discoveries.', test: (p) => p.discoveries.length >= 5 },
  { id: 'discoveries_12', name: 'Cartographer', desc: 'Record 12 discoveries.', test: (p) => p.discoveries.length >= 12 },
  { id: 'first_flight', name: 'Wheels Up', desc: 'Log one hour of flight time.', test: (p) => p.aircraft.some((a) => a.hours >= 1) },
  { id: 'credits_100k', name: 'Sponsor Magnet', desc: 'Hold ₡100,000.', test: (p) => p.credits >= 100000 },
  { id: 'fleet_3', name: 'Small Empire', desc: 'Own 3 vehicles.', test: (p) => p.vehicles.length >= 3 },
  { id: 'fleet_6', name: 'The Collection', desc: 'Own 6 vehicles.', test: (p) => p.vehicles.length >= 6 },
  { id: 'licenses_all_ground', name: 'Fully Licensed', desc: 'Hold street, racing, rally and drift licenses.', test: (p) => p.licenses.street && p.licenses.racing && p.licenses.rally && p.licenses.drift },
  { id: 'jet_qualified', name: 'Jet Qualified', desc: 'Hold the air_jet license.', test: (p) => p.licenses.air_jet },
  { id: 'explorer_rep', name: 'Name on the Map', desc: 'Reach explorer reputation 450.', test: (p) => p.reputation.explorer >= 450 },
  { id: 'champion_any', name: 'Series Champion', desc: 'Complete any championship.', test: (p) => Object.values(p.championships).some((v) => v >= 999) },
  { id: 'odometer_1000', name: 'Road Warrior', desc: 'Drive 1,000 km total.', test: (p) => p.vehicles.reduce((a, v) => a + v.odometerKm, 0) >= 1000 },
  { id: 'max_upgrade', name: 'Master Tuner', desc: 'Max out any upgrade category.', test: (p) => p.vehicles.some((v) => (Object.values(v.upgrades) as number[]).some((lvl) => lvl >= 5)) },
  { id: 'landlord', name: 'Landlord', desc: 'Own any property.', test: (p) => (p.properties ?? []).length >= 1 },
  { id: 'estate_3', name: 'The Empire', desc: 'Own 3 properties across Vantara.', test: (p) => (p.properties ?? []).length >= 3 },
  { id: 'wing_formation', name: 'Wingman', desc: 'Pass the Sunbreak Formation Flight.', test: (p) => (p.records['wing_formation']?.bestPos ?? 0) === 1 },
];

/** Returns the ids newly satisfied but not yet stored on the profile. */
export function evaluateAchievements(p: Profile): string[] {
  const unlocked = new Set(p.achievements ?? []);
  const newly: string[] = [];
  for (const a of ACHIEVEMENTS) {
    if (!unlocked.has(a.id) && a.test(p)) newly.push(a.id);
  }
  return newly;
}
