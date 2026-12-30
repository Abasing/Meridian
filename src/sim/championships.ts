// MERIDIAN - sim/championships.ts
// Championship series: ordered sets of existing events. Finishing an event
// that belongs to a series advances that series; completing all stages pays a
// bonus (claimed once — stages set to 999 marks a finished championship).

import type { Profile } from './progression';
import { clamp } from './math';

export interface ChampionshipDef {
  id: string;
  name: string;
  blurb: string;
  eventIds: readonly string[];
  bonusCredits: number;
  bonusRep: number;
}

export const CHAMPIONSHIPS: readonly ChampionshipDef[] = [
  {
    id: 'ch_circuit', name: 'Meridian Circuit Championship',
    blurb: 'Street racing, the way the city likes it: fast, tight, loud.',
    eventIds: ['city_gp', 'ring_sprint', 'coast_drag'],
    bonusCredits: 12000, bonusRep: 240,
  },
  {
    id: 'ch_rally', name: 'Vantara Rally Trophy',
    blurb: 'Three stages, three surfaces: gravel, snow, sand.',
    eventIds: ['forest_rally', 'snow_rally', 'desert_rally'],
    bonusCredits: 15000, bonusRep: 300,
  },
  {
    id: 'ch_ice', name: 'Cinderpeak Ice Challenge',
    blurb: 'The mountain does not care about your grip levels.',
    eventIds: ['lake_gp', 'cinder_hillclimb', 'dune_endurance'],
    bonusCredits: 14000, bonusRep: 280,
  },
];

export function seriesForEvent(eventId: string): ChampionshipDef[] {
  return CHAMPIONSHIPS.filter((c) => c.eventIds.includes(eventId));
}

/** Advance every series containing this event. Returns series just COMPLETED
 *  (bonus not yet claimed — the UI claims it via claimChampionship). */
export function advanceChampionships(p: Profile, eventId: string): ChampionshipDef[] {
  const completed: ChampionshipDef[] = [];
  for (const c of seriesForEvent(eventId)) {
    const cur = p.championships[c.id] ?? 0;
    if (cur >= c.eventIds.length) continue; // finished already
    const done = cur + 1;
    p.championships[c.id] = done;
    if (done >= c.eventIds.length) completed.push(c);
  }
  return completed;
}

/** Claim the completion bonus (idempotent — 999 means claimed). */
export function claimChampionship(p: Profile, id: string): { credits: number; rep: number } | null {
  const c = CHAMPIONSHIPS.find((x) => x.id === id);
  if (!c) return null;
  const cur = p.championships[id] ?? 0;
  if (cur !== c.eventIds.length) return null; // not finished, or already claimed (999)
  p.championships[id] = 999;
  p.credits += c.bonusCredits;
  return { credits: c.bonusCredits, rep: c.bonusRep };
}

/** Stage index (1-based) the player is on, for UI display. */
export function seriesProgress(p: Profile, id: string): { done: number; total: number; claimed: boolean } {
  const c = CHAMPIONSHIPS.find((x) => x.id === id);
  if (!c) return { done: 0, total: 0, claimed: false };
  const cur = p.championships[id] ?? 0;
  return { done: clamp(cur, 0, c.eventIds.length), total: c.eventIds.length, claimed: cur >= 999 };
}
