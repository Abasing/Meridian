// MERIDIAN - sim/dynamicContracts.ts
// Daily procedural contracts (spec §4 custom-engineering list: "Dynamic
// contracts" + §3C "Long-distance expeditions"). Deterministic per day
// number: deliveries and recoveries sampled on the designed road network,
// photo shoots at remote discoveries, and multi-stop expeditions that chain
// three remote waypoints in order. Pure sim — no three.js/DOM imports.

import { Spline, Vec2, Rng, hash64 } from './math';
import { ROADS, DISCOVERIES, type ContractDef, type RoadDef, type DiscoveryDef } from './worldgen';

export const DAILY_CONTRACT_COUNT = 4;

/** Playtime day number (used as the rotation seed + UI label). */
export function dayOf(playtimeS: number): number {
  return Math.max(0, Math.floor(playtimeS / 86400));
}

interface RoadSample { def: RoadDef; spline: Spline; length: number }

const roadCache: RoadSample[] | null = null;

function getRoads(): RoadSample[] {
  if (roadCache) return roadCache;
  const out: RoadSample[] = [];
  for (const def of ROADS) {
    const spline = new Spline().build(def.ctrl.map(([x, z]) => new Vec2(x, z)), def.closed);
    out.push({ def, spline, length: spline.length });
  }
  return out;
}

function roadPoint(roads: RoadSample[], rng: Rng): { x: number; z: number; road: RoadSample; s: number } {
  const road = rng.pick(roads);
  const s = rng.range(road.length * 0.05, road.length * 0.95);
  const p = road.spline.pointAt(s);
  return { x: p.x, z: p.y, road, s };
}

const DELIVERY_TITLES = [
  ['Haul', 'engine blocks', 'crates of parts', 'a packed tool trailer', 'spare rotors', 'brewing equipment'],
  ['Run', 'conference crates', 'rally spares', 'orchard pallets', 'stage rigging'],
];
const RECOVERY_TITLES = [
  ['wanderer', 'survey truck', 'camper', 'flatbed', 'rally support van'],
];
const EXPEDITION_NAMES = [
  'Ridgeline Traverse', 'Three-Stack Run', 'High Pasture Loop', 'Stone Circuit',
  'Long Way Around', 'Farrow Trail', 'Cold Ridge Route',
];

/**
 * Contracts for `day`: 2 deliveries, 1 recovery, 1 multi-stop expedition
 * (photo shoots stay covered by the static board). Deterministic: same day
 * → same set, every player sees the same rotation.
 */
export function todaysContracts(day: number): ContractDef[] {
  const seed = hash64(`meridian-daily-${day}`);
  const rng = new Rng(seed);
  const roads = getRoads();
  const out: ContractDef[] = [];

  // ---- 2 deliveries: point-to-point over the road network
  for (let i = 0; i < 2; i++) {
    let a = roadPoint(roads, rng);
    let b = roadPoint(roads, rng);
    for (let tries = 0; tries < 8; tries++) {
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d >= 1200 && d <= 5200) break;
      b = roadPoint(roads, rng);
      if (tries === 3) a = roadPoint(roads, rng);
    }
    const distKm = Math.hypot(a.x - b.x, a.z - b.z) / 1000;
    const [verb, cargo] = rng.pick(DELIVERY_TITLES);
    out.push({
      id: `daily${day}_del${i}`,
      type: 'delivery',
      title: `${verb}: ${cargo} → ${b.road.def.name}`,
      from: new Vec2(a.x, a.z),
      to: new Vec2(b.x, b.z),
      pay: Math.round(900 + distKm * 620),
      xp: Math.round(110 + distKm * 90),
      description: `Daily job. ${Math.round(distKm)} km from the ${a.road.def.name} pickup — drive gently, damage docks the pay.`,
      daily: true,
    });
  }

  // ---- 1 recovery: a wreck at a remote discovery, towed to the city side
  {
    const remote = DISCOVERIES.filter((d) => d.category === 'ruin' || d.category === 'abandoned');
    const site = remote.length ? rng.pick(remote) : rng.pick(DISCOVERIES);
    const b = roadPoint(roads, rng);
    const distKm = Math.hypot(site.pos.x - b.x, site.pos.y - b.z) / 1000;
    out.push({
      id: `daily${day}_rec`,
      type: 'recovery',
      title: `Recovery: ${rng.pick(RECOVERY_TITLES)[1]} near ${site.name}`,
      from: new Vec2(site.pos.x, site.pos.y),
      to: new Vec2(b.x, b.z),
      pay: Math.round(2600 + distKm * 540),
      xp: Math.round(160 + distKm * 70),
      description: 'Off the daily rotation: something gave up out there. Hook it and bring it in. Wrecks punish rough driving.',
      daily: true,
    });
  }

  // ---- 1 expedition: three remote stops in order, big payout (spec §3C)
  {
    const pool = DISCOVERIES.filter((d) => d.category !== 'viewpoint');
    const picks: DiscoveryDef[] = [];
    for (let tries = 0; tries < 40 && picks.length < 3; tries++) {
      const cand = rng.pick(pool);
      if (picks.some((p) => Math.hypot(p.pos.x - cand.pos.x, p.pos.y - cand.pos.y) < 400)) continue;
      if (picks.some((p) => p.id === cand.id)) continue;
      picks.push(cand);
    }
    if (picks.length === 3) {
      const totalKm = picks.reduce((acc, p, i) =>
        i === 0 ? acc : acc + Math.hypot(p.pos.x - picks[i - 1].pos.x, p.pos.y - picks[i - 1].pos.y) / 1000, 0);
      const wps = picks.map((p) => ({ x: p.pos.x, z: p.pos.y }));
      out.push({
        id: `daily${day}_exp`,
        type: 'delivery',
        title: `Expedition: ${rng.pick(EXPEDITION_NAMES)}`,
        from: new Vec2(wps[0].x, wps[0].z),
        to: new Vec2(wps[2].x, wps[2].z),
        waypoints: wps,
        pay: Math.round(5200 + totalKm * 480),
        xp: Math.round(380 + totalKm * 60),
        description: `Three stops: ${picks.map((p) => p.name).join(' → ')}. Supplies for the survey teams at each. Long way — the tank helps.`,
        daily: true,
      });
    }
  }

  return out;
}
