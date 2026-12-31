// MERIDIAN - sim/worldgen.ts
// The continent of Vantara: deterministic terrain, designed road network,
// regions, cities, airfields, discoveries, events and contracts.
// This module is the single source of truth consumed by rendering (chunk
// meshes), physics (heightfields/surfaces) and the career systems.
// Everything derives from WORLD_SEED — no network, fully reproducible.

import { Spline, Vec2, clamp, fbm2D, lerp, smoothStep } from './math';
import { ErosionField } from './erosion';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
import { SurfaceType } from './surface';

export const WORLD_SEED = 0x4d455249 | 0; // 'MERI'
export const WORLD_HALF = 4000; // 8km × 8km
export const SEA_LEVEL = 0;
export const CITY_ELEVATION = 12;
export const SNOWLINE = 430; // meters above which permanent snow
export const VETROST_SURFACE = 612; // frozen lake surface elevation

// ---------------------------------------------------------------- regions

export interface RegionDef {
  id: string;
  name: string;
  center: Vec2;
  radius: number;
  biome: 'city' | 'temperate' | 'forest' | 'mountain' | 'desert' | 'coast' | 'alpine';
}

export const REGIONS: readonly RegionDef[] = [
  { id: 'meridian_city', name: 'Meridian City', center: new Vec2(0, 0), radius: 1400, biome: 'city' },
  { id: 'aldermere', name: 'Aldermere Bay', center: new Vec2(-800, -2800), radius: 1800, biome: 'coast' },
  { id: 'verdanwood', name: 'Verdanwood Forest', center: new Vec2(-2600, 900), radius: 1900, biome: 'forest' },
  { id: 'cinderpeak', name: 'Cinderpeak Mountains', center: new Vec2(-200, 3100), radius: 2300, biome: 'mountain' },
  { id: 'oskaran', name: 'Oskaran Dunes', center: new Vec2(2900, 300), radius: 2100, biome: 'desert' },
  { id: 'greenfields', name: 'Greenfields', center: new Vec2(600, 1500), radius: 1400, biome: 'temperate' },
];

// ---------------------------------------------------------------- roads

export interface RoadDef {
  id: string;
  name: string;
  surface: SurfaceType;
  width: number; // meters, full width
  closed: boolean;
  /** control points (x east, z north). */
  ctrl: Array<[number, number]>;
}

// Designed network — every route here was placed by hand for character:
// switchbacks, coastal sweeps, a ring highway, technical rally stages.
export const ROADS: readonly RoadDef[] = [
  {
    id: 'ring', name: 'Meridian Ring Highway', surface: SurfaceType.DryAsphalt, width: 11, closed: true,
    ctrl: [
      [1950, 120], [1780, 780], [1350, 1330], [760, 1720], [80, 1870],
      [-640, 1740], [-1280, 1330], [-1660, 760], [-1800, 60], [-1660, -700],
      [-1280, -1260], [-720, -1640], [-40, -1790], [700, -1660], [1330, -1250],
      [1700, -640],
    ],
  },
  {
    id: 'n_pass', name: 'Cinderpeak Pass', surface: SurfaceType.DryAsphalt, width: 8.5, closed: false,
    ctrl: [
      [120, 1450], [220, 1800], [80, 2150], [-260, 2380], [-580, 2260],
      [-820, 2480], [-700, 2760], [-380, 2860], [-120, 3050], [-360, 3260],
      [-640, 3350], [-560, 3560],
    ],
  },
  {
    id: 'w_forest', name: 'Verdanwood Road', surface: SurfaceType.DryAsphalt, width: 8, closed: false,
    ctrl: [
      [-1650, 380], [-1950, 560], [-2100, 900], [-2300, 1200], [-2600, 1250],
      [-2800, 1000], [-3050, 1050], [-3250, 1300], [-3500, 1450],
    ],
  },
  {
    id: 'e_desert', name: 'Oskaran Highway', surface: SurfaceType.DryAsphalt, width: 10, closed: false,
    ctrl: [
      [1700, -180], [2100, -120], [2500, 40], [2900, 60], [3300, 220], [3560, 380],
    ],
  },
  {
    id: 's_coast', name: 'Aldermere Coast Road', surface: SurfaceType.DryAsphalt, width: 9, closed: false,
    ctrl: [
      [80, -1520], [-280, -1900], [-560, -2260], [-940, -2540], [-1400, -2760],
      [-1900, -2960], [-2400, -3060],
    ],
  },
  {
    id: 'circuit', name: 'Meridian Circuit', surface: SurfaceType.DryAsphalt, width: 12, closed: true,
    ctrl: [
      [620, 180], [780, 340], [760, 620], [560, 780], [300, 720],
      [180, 500], [260, 300], [420, 160],
    ],
  },
  {
    id: 'rally_forest', name: 'Verdanwood Rally Stage', surface: SurfaceType.Gravel, width: 6.5, closed: true,
    ctrl: [
      [-2250, 850], [-2480, 1050], [-2720, 980], [-2900, 1180], [-3120, 1120],
      [-3300, 900], [-3100, 700], [-2850, 760], [-2600, 640], [-2400, 700],
    ],
  },
  {
    id: 'rally_snow', name: 'Cinderpeak Rally Stage', surface: SurfaceType.PackedSnow, width: 6.5, closed: false,
    ctrl: [
      [-880, 2320], [-1050, 2560], [-890, 2800], [-1080, 3000], [-920, 3200],
      [-1100, 3400], [-960, 3560],
    ],
  },
  {
    id: 'rally_desert', name: 'Oskaran Rally Stage', surface: SurfaceType.Sand, width: 7, closed: true,
    ctrl: [
      [2600, 500], [2800, 700], [3100, 640], [3350, 800], [3560, 640],
      [3450, 420], [3200, 460], [2950, 380], [2700, 360],
    ],
  },
  {
    id: 'drag', name: 'Aldermere Drag Strip', surface: SurfaceType.Concrete, width: 14, closed: false,
    ctrl: [[-120, -900], [-120, -2100]],
  },
  {
    id: 'hillclimb', name: 'Cinderpeak Hillclimb', surface: SurfaceType.Gravel, width: 7, closed: false,
    ctrl: [[-950, 2100], [-780, 2450], [-980, 2750], [-700, 3050], [-880, 3300]],
  },
  {
    id: 'lake_road', name: 'Vetrost Lake Road', surface: SurfaceType.PackedSnow, width: 7, closed: true,
    ctrl: [
      [-380, 3060], [-120, 3180], [60, 3380], [-80, 3600], [-400, 3700],
      [-700, 3600], [-820, 3360], [-640, 3140],
    ],
  },
  {
    id: 'city_main', name: 'Meridian Boulevard', surface: SurfaceType.DryAsphalt, width: 10, closed: false,
    ctrl: [[-900, -100], [-300, -80], [300, -60], [900, -80]],
  },
  {
    id: 'city_cross', name: 'Foundry Street', surface: SurfaceType.DryAsphalt, width: 8, closed: false,
    ctrl: [[60, -1100], [80, -500], [100, 100], [80, 700], [60, 1250]],
  },
];

// ---------------------------------------------------------------- airfields

export interface AirfieldDef {
  id: string;
  name: string;
  center: Vec2;
  /** runway heading (radians, world). */
  heading: number;
  lengthM: number;
  widthM: number;
  surface: SurfaceType;
  /** true = found only through exploration. */
  hidden: boolean;
}

export const AIRFIELDS: readonly AirfieldDef[] = [
  { id: 'mc_intl', name: 'Meridian Intl', center: new Vec2(1250, 550), heading: Math.PI / 2, lengthM: 1600, widthM: 42, surface: SurfaceType.Concrete, hidden: false },
  { id: 'verdanwood_strip', name: 'Verdanwood Strip', center: new Vec2(-3350, 1500), heading: Math.PI / 5, lengthM: 650, widthM: 30, surface: SurfaceType.Grass, hidden: false },
  { id: 'cinderpeak_alpine', name: 'Cinderpeak Alpine', center: new Vec2(-560, 3620), heading: Math.PI / 2, lengthM: 900, widthM: 32, surface: SurfaceType.PackedSnow, hidden: false },
  { id: 'oskaran_sandstrip', name: 'Oskaran Sandstrip', center: new Vec2(3600, -400), heading: Math.PI / 4, lengthM: 1100, widthM: 34, surface: SurfaceType.Sand, hidden: true },
];

// ---------------------------------------------------------------- discoveries

export interface DiscoveryDef {
  id: string;
  name: string;
  pos: Vec2;
  radius: number;
  rewardCredits: number;
  rewardXp: number;
  category: 'landmark' | 'ruin' | 'nature' | 'viewpoint' | 'abandoned';
  blurb: string;
}

export const DISCOVERIES: readonly DiscoveryDef[] = [
  { id: 'ghost_town', name: 'Oskaran Ghost Town', pos: new Vec2(3150, -900), radius: 160, rewardCredits: 2400, rewardXp: 220, category: 'abandoned', blurb: 'A mining settlement the dunes swallowed whole.' },
  { id: 'meteor_crater', name: 'Skyfall Crater', pos: new Vec2(3400, 1200), radius: 220, rewardCredits: 2600, rewardXp: 240, category: 'nature', blurb: 'The crater that named the Oskaran "Star Field".' },
  { id: 'hot_springs', name: 'Cinder Springs', pos: new Vec2(300, 2500), radius: 130, rewardCredits: 1800, rewardXp: 180, category: 'nature', blurb: 'Steam vents that keep one road forever ice-free.' },
  { id: 'lighthouse', name: 'Aldermere Light', pos: new Vec2(-2600, -3300), radius: 130, rewardCredits: 2000, rewardXp: 200, category: 'landmark', blurb: 'Still lit, though no ships have come for years.' },
  { id: 'shipwreck', name: 'The Ferryn Maru', pos: new Vec2(-1500, -3450), radius: 140, rewardCredits: 2200, rewardXp: 210, category: 'abandoned', blurb: 'A freighter grounded a century ago, half-buried in sand.' },
  { id: 'old_mine', name: 'Cinder Mine No. 7', pos: new Vec2(-1500, 2900), radius: 140, rewardCredits: 2100, rewardXp: 200, category: 'abandoned', blurb: 'Timbers still creak in the mountain cold.' },
  { id: 'standing_stones', name: 'Verdanwood Stones', pos: new Vec2(-3000, 400), radius: 120, rewardCredits: 1900, rewardXp: 190, category: 'ruin', blurb: 'Older than any road, aligned to nobody knows what.' },
  { id: 'glacier_cave', name: 'Vetrost Blue Cave', pos: new Vec2(-900, 3750), radius: 130, rewardCredits: 2300, rewardXp: 220, category: 'nature', blurb: 'Ice arches over a spring that never freezes.' },
  { id: 'waterfall', name: 'Verdan Falls', pos: new Vec2(-1900, 1700), radius: 120, rewardCredits: 1700, rewardXp: 170, category: 'nature', blurb: 'The forest road was built just to reach it.' },
  { id: 'radio_mast', name: 'Northpoint Mast', pos: new Vec2(-200, 3900), radius: 110, rewardCredits: 1600, rewardXp: 160, category: 'landmark', blurb: 'Highest point in Vantara. The light blinks all night.' },
  { id: 'fishing_village', name: 'Molla Vik', pos: new Vec2(900, -3100), radius: 150, rewardCredits: 1800, rewardXp: 180, category: 'landmark', blurb: 'Twelve houses, one jetty, endless weather.' },
  { id: 'chapel_ruins', name: 'Greenfields Chapel', pos: new Vec2(1200, 1200), radius: 110, rewardCredits: 1500, rewardXp: 150, category: 'ruin', blurb: 'Roof gone, walls standing, bells long melted.' },
  { id: 'canyon_bridge', name: 'Kestrel Span', pos: new Vec2(-400, 1900), radius: 120, rewardCredits: 1900, rewardXp: 180, category: 'landmark', blurb: 'One lane, no railings, spectacular drop.' },
  { id: 'summit_cross', name: 'Cinderpeak Cross', pos: new Vec2(-700, 3950), radius: 110, rewardCredits: 2500, rewardXp: 240, category: 'viewpoint', blurb: 'On a clear night you can see the city glow.' },
  { id: 'stone_circle', name: 'Oskaran Circle', pos: new Vec2(2300, -350), radius: 110, rewardCredits: 1700, rewardXp: 170, category: 'ruin', blurb: 'Twelve stones, all leaning east.' },
  { id: 'ranger_cabin', name: 'Verdan Ranger Cabin', pos: new Vec2(-2800, 1700), radius: 100, rewardCredits: 1400, rewardXp: 150, category: 'landmark', blurb: 'Firewood stacked, stove cold, map on the wall.' },
  { id: 'cliff_view', name: 'Aldermere Headland', pos: new Vec2(-2000, -3250), radius: 120, rewardCredits: 1600, rewardXp: 160, category: 'viewpoint', blurb: 'The whole bay in one look.' },
  { id: 'sunken_plane', name: 'Downed Courier', pos: new Vec2(800, 2200), radius: 110, rewardCredits: 2000, rewardXp: 190, category: 'abandoned', blurb: 'A mail plane from before the highway existed.' },
  { id: 'border_monument', name: 'Eastmark Obelisk', pos: new Vec2(3900, 900), radius: 100, rewardCredits: 1500, rewardXp: 150, category: 'landmark', blurb: 'The dunes claim a meter of it every year.' },
  { id: 'salt_flats', name: 'Oskaran Salt Pan', pos: new Vec2(2600, -1500), radius: 200, rewardCredits: 1900, rewardXp: 180, category: 'nature', blurb: 'White forever, and faster than any strip.' },
];

// ---------------------------------------------------------------- events

export type EventType = 'circuit' | 'sprint' | 'timeTrial' | 'rally' | 'drift' | 'drag' | 'hillclimb' | 'offroad' | 'flight';

export interface EventDef {
  id: string;
  name: string;
  type: EventType;
  routeId: string;
  laps: number; // 0 = point-to-point
  aiCount: number;
  rewardTier: 1 | 2 | 3 | 4;
  licenseReq: 'none' | 'street' | 'racing' | 'rally' | 'drift' | 'air_student' | 'air_private';
  description: string;
  /** drift events: score to beat within durationS */
  targetScore?: number;
  durationS?: number;
  /** formation-flight events: score held formation with the AI leader */
  formation?: boolean;
}

export const EVENTS: readonly EventDef[] = [
  { id: 'city_gp', name: 'Meridian City GP', type: 'circuit', routeId: 'circuit', laps: 3, aiCount: 5, rewardTier: 2, licenseReq: 'street', description: 'Three laps around the docks circuit. Walls are close.' },
  { id: 'ring_sprint', name: 'Ring Highway Sprint', type: 'sprint', routeId: 'ring', laps: 1, aiCount: 7, rewardTier: 2, licenseReq: 'street', description: 'One flying lap of the ring. Top speed matters.' },
  { id: 'boulevard_tt', name: 'Boulevard Time Attack', type: 'timeTrial', routeId: 'city_main', laps: 1, aiCount: 0, rewardTier: 1, licenseReq: 'none', description: 'Solo time trial through downtown.' },
  { id: 'forest_rally', name: 'Verdanwood Rally', type: 'rally', routeId: 'rally_forest', laps: 2, aiCount: 5, rewardTier: 3, licenseReq: 'rally', description: 'Two gravel stages between the trees.' },
  { id: 'snow_rally', name: 'Cinderpeak Snow Rally', type: 'rally', routeId: 'rally_snow', laps: 1, aiCount: 5, rewardTier: 3, licenseReq: 'rally', description: 'Point-to-point on compacted snow. Studs recommended.' },
  { id: 'desert_rally', name: 'Oskaran Desert Dash', type: 'rally', routeId: 'rally_desert', laps: 1, aiCount: 5, rewardTier: 3, licenseReq: 'rally', description: 'Sand, heat, and very long corners.' },
  { id: 'coast_drag', name: 'Aldermere Drag Nights', type: 'drag', routeId: 'drag', laps: 1, aiCount: 1, rewardTier: 1, licenseReq: 'street', description: 'Straight-line duel on the strip.' },
  { id: 'dock_drift', name: 'Dockside Drift Trials', type: 'drift', routeId: 'city_main', laps: 0, aiCount: 0, rewardTier: 1, licenseReq: 'drift', targetScore: 1500, durationS: 75, description: 'Chain slides through the docks within 75 seconds. Clean runs pay a bonus.' },
  { id: 'pass_drift', name: 'Pass Touge Drift', type: 'drift', routeId: 'n_pass', laps: 0, aiCount: 0, rewardTier: 3, licenseReq: 'drift', targetScore: 4500, durationS: 90, description: 'Mountain touge. Long linked corners — keep the angle alive.' },
  { id: 'cinder_hillclimb', name: 'Cinderpeak Hillclimb', type: 'hillclimb', routeId: 'hillclimb', laps: 1, aiCount: 0, rewardTier: 2, licenseReq: 'racing', description: 'Against the clock, up the mountain.' },
  { id: 'dune_endurance', name: 'Dunes Endurance', type: 'offroad', routeId: 'e_desert', laps: 1, aiCount: 4, rewardTier: 3, licenseReq: 'none', description: 'Full-length desert crossing against the field.' },
  { id: 'lake_gp', name: 'Vetrost Ice GP', type: 'circuit', routeId: 'lake_road', laps: 3, aiCount: 5, rewardTier: 3, licenseReq: 'rally', description: 'Three laps around the frozen lake. Bring courage.' },
  { id: 'alpine_gates', name: 'Alpine Gate Run', type: 'flight', routeId: 'n_pass', laps: 0, aiCount: 0, rewardTier: 3, licenseReq: 'air_student', description: 'Twelve gates threading the pass. Altitude discipline required.' },
  { id: 'coast_gates', name: 'Coastal Gate Run', type: 'flight', routeId: 's_coast', laps: 0, aiCount: 0, rewardTier: 2, licenseReq: 'air_student', description: 'Low-altitude gates over Aldermere Bay.' },
  { id: 'intl_landing', name: 'Meridian Intl Precision Landing', type: 'flight', routeId: 'city_main', laps: 0, aiCount: 0, rewardTier: 2, licenseReq: 'air_student', description: 'Take off from Meridian Intl, land back within the zone. Smooth touchdowns pay.' },
  { id: 'wing_formation', name: 'Sunbreak Formation Flight', type: 'flight', routeId: 'n_pass', laps: 0, aiCount: 1, rewardTier: 4, licenseReq: 'air_private', formation: true, targetScore: 3200, durationS: 100, description: 'Hold formation with the Meridian Demo Team leader along the pass. Inside the band builds the streak — fall out and it resets.' },
];

// ---------------------------------------------------------------- contracts

export type ContractType = 'delivery' | 'recovery' | 'photo';

export interface ContractDef {
  id: string;
  type: ContractType;
  title: string;
  from: Vec2;
  to: Vec2;
  pay: number;
  xp: number;
  description: string;
  /** expedition contracts: visit in order; from/to are the first/last legs */
  waypoints?: Array<{ x: number; z: number }>;
  /** true for procedurally generated daily contracts */
  daily?: boolean;
}

function v(x: number, z: number): Vec2 { return new Vec2(x, z); }

export const CONTRACTS: readonly ContractDef[] = [
  { id: 'del_parts', type: 'delivery', title: 'Parts run to Cinderpeak Alpine', from: v(1250, 550), to: v(-560, 3620), pay: 3200, xp: 160, description: 'Deliver engine parts across the pass. Damage comes out of your pay.' },
  { id: 'del_meds', type: 'delivery', title: 'Medical supplies to Molla Vik', from: v(0, 0), to: v(900, -3100), pay: 2400, xp: 120, description: 'Coast road, before nightfall preferred.' },
  { id: 'del_fuel', type: 'delivery', title: 'Fuel drums to Verdanwood Strip', from: v(0, -200), to: v(-3350, 1500), pay: 2800, xp: 140, description: 'Drive gently. Very gently.' },
  { id: 'rec_stuck', type: 'recovery', title: 'Recovery: truck in the dunes', from: v(2740, -700), to: v(0, 0), pay: 3600, xp: 200, description: 'A hauler buried axle-deep. Get it home.' },
  { id: 'rec_snow', type: 'recovery', title: 'Recovery: rally car off stage', from: v(-1000, 2900), to: v(-380, 3060), pay: 3000, xp: 180, description: 'Snow rally went wrong. Bring it down the mountain.' },
  { id: 'photo_bay', type: 'photo', title: 'Shoot: Aldermere Headland', from: v(-2000, -3250), to: v(-2000, -3250), pay: 1400, xp: 110, description: 'The magazine wants a sunset shot of the bay.' },
  { id: 'photo_stones', type: 'photo', title: 'Shoot: Verdanwood Stones', from: v(-3000, 400), to: v(-3000, 400), pay: 1400, xp: 110, description: 'Morning fog preferred.' },
];

// ---------------------------------------------------------------- world model

export interface Road {
  def: RoadDef;
  spline: Spline;
  /** smoothed elevation per spline sample (m). */
  elev: Float32Array;
}

export class WorldModel {
  readonly roads = new Map<string, Road>();
  private readonly bucketSize = 96; // meters
  /** global spatial buckets: bucketKey -> road sample refs */
  private buckets = new Map<number, Array<{ road: Road; i: number }>>();

  /** The Vetrost outflow river: lake → gorge → west of the city → the sea. */
  readonly river: Spline = new Spline();
  private riverSamples: Array<{ x: number; z: number; waterY: number; s: number }> = [];
  private riverBuckets = new Map<number, number[]>();
  private riverBucketSize = 64;
  private buildingRiver = false;

  constructor() {
    this.buildRiver();
    for (const def of ROADS) {
      const spline = new Spline().build(def.ctrl.map(([x, z]) => new Vec2(x, z)), def.closed);
      const road: Road = { def, spline, elev: new Float32Array(0) };
      this.roads.set(def.id, road);
    }
    this.computeRoadElevations();
    this.buildBuckets();
  }

  /**
   * Design the river path + water line. Water descends from just below the
   * frozen lake surface to the sea, following (a heavily smoothed version of)
   * the pre-carve terrain, clamped monotonic non-increasing — rivers flow one
   * way. Built FIRST so road elevations see the gorge carve and dip into
   * natural fords where they cross.
   */
  private buildRiver(): void {
    const pts: Vec2[] = [
      new Vec2(-400, 3300),  // lake outflow
      new Vec2(-550, 2800),  // gorge descent through the Cinderpeak foothills
      new Vec2(-380, 2300),
      new Vec2(-600, 1800),
      new Vec2(-420, 1300),
      new Vec2(-900, 800),   // west of downtown
      new Vec2(-1200, 300),
      new Vec2(-1450, -200),
      new Vec2(-1300, -800),
      new Vec2(-700, -1400),
      new Vec2(-350, -1800),
      new Vec2(-120, -2250), // river mouth at the sea
    ];
    this.river.build(pts, false);
    const L = this.river.length;
    // pre-carve terrain along the centerline (flag avoids recursion)
    this.buildingRiver = true;
    const raw: number[] = [];
    const step = 6;
    for (let s = 0; s <= L; s += step) {
      const p = this.river.pointAt(s);
      raw.push(this.baseTerrainHeight(p.x, p.y));
    }
    this.buildingRiver = false;
    // smooth heavily, clamp monotonic non-increasing, water = terrain - 0.4
    const n = raw.length;
    const win = 26;
    const smoothed: number[] = [];
    for (let i = 0; i < n; i++) {
      let sum = 0, cnt = 0;
      for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) { sum += raw[j]; cnt++; }
      smoothed[i] = sum / cnt;
    }
    for (let i = 1; i < n; i++) {
      if (smoothed[i] > smoothed[i - 1]) smoothed[i] = smoothed[i - 1]; // flows downhill only
    }
    // the mouth must reach the sea: blend the last stretch down to below sea level
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      if (t > 0.88) {
        smoothed[i] = lerp(smoothed[i], -2.5, smoothStep(clamp01((t - 0.88) / 0.12)));
      }
    }
    let idx = 0;
    for (let s = 0; s <= L; s += step, idx++) {
      const p = this.river.pointAt(s);
      const waterY = idx === 0 ? Math.min(smoothed[0] - 0.4, 608) : smoothed[idx] - 0.4;
      this.riverSamples.push({ x: p.x, z: p.y, waterY, s });
    }
    // buckets

    for (let i = 0; i < this.riverSamples.length; i++) {
      const sp = this.riverSamples[i];
      const key = this.riverBucketKey(sp.x, sp.z);
      let arr = this.riverBuckets.get(key);
      if (!arr) { arr = []; this.riverBuckets.set(key, arr); }
      arr.push(i);
    }
  }

  private riverBucketKey(x: number, z: number): number {
    const cx = Math.floor(x / this.riverBucketSize), cz = Math.floor(z / this.riverBucketSize);
    return ((cx & 0xffff) * 65536 + (cz & 0xffff)) & 0x7fffffff;
  }

  /** Nearest river sample info (null = far from the river). */
  riverInfo(x: number, z: number): { dist: number; waterY: number } | null {
    const cx = Math.floor(x / this.riverBucketSize), cz = Math.floor(z / this.riverBucketSize);
    let best = -1;
    let bestD = Infinity;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const key = this.riverBucketKey((cx + dx) * this.riverBucketSize, (cz + dz) * this.riverBucketSize);
        const arr = this.riverBuckets.get(key);
        if (!arr) continue;
        for (const i of arr) {
          const sp = this.riverSamples[i];
          const d = Math.hypot(sp.x - x, sp.z - z);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    }
    if (best < 0) return null;
    const sp = this.riverSamples[best];
    return { dist: bestD, waterY: sp.waterY };
  }

  /**
   * Road elevation profile: terrain height at the centerline, heavily smoothed
   * along the route so roads flow (no per-bump jitter) while still climbing
   * the real terrain. Done iteratively so roads also shape each other
   * (grade-separated feel comes free from order stability).
   */
  private computeRoadElevations(): void {
    const raw: Array<Float32Array> = [];
    for (const road of this.roads.values()) {
      const n = road.spline.sampleCount;
      const arr = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        arr[i] = this.baseTerrainHeight(road.spline.samplePos(i).x, road.spline.samplePos(i).y);
      }
      raw.push(arr);
    }
    // two smoothing passes with window ~ +/-24 samples (~50 m)
    for (const road of this.roads.values()) {
      const n = road.spline.sampleCount;
      const smoothed = new Float32Array(n);
      const src = raw.shift()!;
      const win = 24;
      for (let i = 0; i < n; i++) {
        let sum = 0, cnt = 0;
        for (let d = -win; d <= win; d++) {
          let j = i + d;
          if (road.def.closed) j = ((j % n) + n) % n;
          else j = clamp(j, 0, n - 1);
          sum += src[j]; cnt++;
        }
        smoothed[i] = sum / cnt;
      }
      // river crossings become BRIDGES: the smoothed profile can dip below
      // the water line inside a gorge — clamp back above it so crossings are
      // embankment bridges, never underwater fords
      for (let i = 0; i < n; i++) {
        const p = road.spline.samplePos(i);
        const ri = this.riverInfo(p.x, p.y);
        if (ri && ri.dist < 40 && smoothed[i] < ri.waterY + 0.8) {
          smoothed[i] = ri.waterY + 0.8;
        }
      }
      road.elev = smoothed;
    }
  }

  private buildBuckets(): void {
    const bs = this.bucketSize;
    for (const road of this.roads.values()) {
      for (let i = 0; i < road.spline.sampleCount; i++) {
        const p = road.spline.samplePos(i);
        const key = this.bucketKey(p.x, p.y, bs);
        let arr = this.buckets.get(key);
        if (!arr) { arr = []; this.buckets.set(key, arr); }
        arr.push({ road, i });
      }
    }
  }

  private bucketKey(x: number, z: number, size: number): number {
    const cx = Math.floor(x / size), cz = Math.floor(z / size);
    return (cx & 0xffff) * 65536 + (cz & 0xffff);
  }

  /** Nearest road to a world point; refined onto the local segment polyline. */
  nearestRoad(x: number, z: number): { road: Road; s: number; dist: number; elev: number } | null {
    const bs = this.bucketSize;
    const cx = Math.floor(x / bs), cz = Math.floor(z / bs);
    let best: { road: Road; i: number; dist: number } | null = null;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const key = this.bucketKey((cx + dx) * bs, (cz + dz) * bs, bs);
        const arr = this.buckets.get(key);
        if (!arr) continue;
        for (const ref of arr) {
          const p = ref.road.spline.samplePos(ref.i);
          const d = Math.hypot(p.x - x, p.y - z);
          if (!best || d < best.dist) best = { road: ref.road, i: ref.i, dist: d };
        }
      }
    }
    if (!best) return null;
    // refine: distance to the two segments adjacent to the nearest sample
    const road = best.road;
    const n = road.spline.sampleCount;
    const closed = road.def.closed;
    let bestDist = best.dist;
    let bestS = road.spline.sampleS(best.i);
    let bestElev = road.elev[best.i];
    const idx = (j: number) => closed ? ((j % n) + n) % n : clamp(j, 0, n - 1);
    for (const j of [best.i - 1, best.i]) {
      const a = road.spline.samplePos(idx(j));
      const b = road.spline.samplePos(idx(j + 1));
      const abx = b.x - a.x, abz = b.y - a.y;
      const len2 = abx * abx + abz * abz;
      if (len2 < 1e-9) continue;
      let t = ((x - a.x) * abx + (z - a.y) * abz) / len2;
      t = clamp01(t);
      const px = a.x + abx * t, pz = a.y + abz * t;
      const d = Math.hypot(px - x, pz - z);
      if (d < bestDist) {
        bestDist = d;
        const sa = road.spline.sampleS(idx(j));
        const sb = road.spline.sampleS(idx(j + 1));
        bestS = closed && j + 1 >= n ? road.spline.length * t : lerp(sa, sb, t);
        bestElev = lerp(road.elev[idx(j)], road.elev[idx(j + 1)], t);
      }
    }
    return { road, s: bestS, dist: bestDist, elev: bestElev };
  }

  // ------------------------------------------------------------ terrain

  /** Raw terrain height WITHOUT road flattening (used to design road profiles). */
  baseTerrainHeight(x: number, z: number): number {
    // continental base
    let h = 10 + fbm2D(WORLD_SEED, x * 0.00035, z * 0.00035, 4) * 55;

    // Verdanwood: erosion-carved hills inside the forest rect, blended by
    // region distance AND rect-edge fade (masks where city/coast terms would
    // disagree with the eroded field)
    if (this.erosionForest.inside(x, z)) {
      const dfv = Math.hypot(x - (-2600), z - 900);
      const fm = smoothStep(clamp01((1500 - dfv) / 500));
      const edge = Math.min(x - (-4500), -700 - x, z - (-1000), 2800 - z);
      const t = fm * clamp01(edge / 200) * 0.85;
      if (t > 0.001) h = lerp(h, this.erosionForest.sample(x, z), t);
    }

    // city plateau
    const dc = Math.hypot(x, z);
    const cityBlend = 1 - smoothStep(clamp01((dc - 1100) / 500));
    h = lerp(h, CITY_ELEVATION + fbm2D(WORLD_SEED ^ 7, x * 0.002, z * 0.002, 2) * 2, cityBlend);

    // mountains north: erosion-carved inside the Cinderpeak rect, analytic
    // (blended at the border) outside it
    const dm = Math.max(0, (z - 1800) / 1200);
    const mountainMask = smoothStep(clamp01(dm)) * (1 - 0.55 * smoothStep(clamp01((Math.abs(x) - 1200) / 1800)));
    let mountainH = this.mountainAnalytic(x, z);
    if (this.erosion.inside(x, z)) {
      const eroded = this.erosion.sample(x, z);
      const edge = Math.min(x - (-2600), 1800 - x, z - 1800, 4000 - z);
      const t = clamp01(edge / 240);
      mountainH = lerp(mountainH, eroded, t);
    }
    h += mountainMask * mountainH;

    // desert east (dunes)
    const dd = Math.max(0, (x - 2100) / 900);
    const desertMask = smoothStep(clamp01(dd));
    const dunes = Math.sin(x * 0.012 + fbm2D(WORLD_SEED ^ 55, x * 0.002, z * 0.002, 2) * 3)
      * Math.sin(z * 0.009 + 1.7) * 22 + fbm2D(WORLD_SEED ^ 66, x * 0.003, z * 0.003, 3) * 34;
    h = lerp(h, Math.max(4, 16 + dunes), desertMask);

    // Oskaran wadis: eroded dune field inside the desert rect, blended by
    // region distance AND rect-edge fade (fringe where the analytic blend
    // disagrees with the eroded field)
    if (this.erosionDesert.inside(x, z)) {
      const ddo = Math.hypot(x - 2900, z - 300);
      const dm2 = smoothStep(clamp01((1600 - ddo) / 600));
      const edge2 = Math.min(x - 800, 4000 - x, z - (-1800), 2400 - z);
      const t2 = dm2 * clamp01(edge2 / 200) * 0.9;
      if (t2 > 0.001) h = lerp(h, this.erosionDesert.sample(x, z), t2);
    }

    // river gorge: the channel is forced down to the water line (a real gorge
    // through the mountains), banks blend back over ~26 m. Runs BEFORE the
    // coast and lake blends so the mouth merges with the sea and the lake
    // basin stays intact. Roads crossing it dip into natural fords.
    if (!this.buildingRiver) {
      const ri = this.riverInfo(x, z);
      if (ri && ri.dist < 34) {
        const w = 7;
        const bedY = ri.waterY - 1.5;
        const target = bedY + 0.8 * Math.pow(Math.sin(Math.min(ri.dist, w) / w * Math.PI / 2), 2);
        const t = smoothStep(clamp01((ri.dist - w) / 26));
        h = lerp(target, h, t);
      }
    }

    // ocean south of coastline (curved coast)
    const coast = -2300 + fbm2D(WORLD_SEED ^ 77, x * 0.001, 99.7, 3) * 420;
    const sea = clamp01((coast - z) / 500);
    h = lerp(h, -26 + fbm2D(WORLD_SEED ^ 88, x * 0.004, z * 0.004, 2) * 6, sea);

    // frozen lake Vetrost: flat basin at the surface elevation
    const dl = Math.hypot(x - (-400), z - 3380);
    const lake = 1 - smoothStep(clamp01((dl - 420) / 200));
    h = lerp(h, VETROST_SURFACE, lake * mountainMask);

    // alpine airfield plateau (Cinderpeak) — carve a landing zone
    const af = AIRFIELDS[2];
    const daf = Math.hypot(x - af.center.x, z - af.center.y);
    h = lerp(h, Math.max(h, 590), 1 - smoothStep(clamp01((daf - 500) / 300)));

    // Oskaran salt pan: flat (masked by the desert region itself)
    const dsp = Math.hypot(x - 2600, z - (-1500));
    h = lerp(h, 11, (1 - smoothStep(clamp01((dsp - 500) / 300))) * desertMask);

    return h;
  }

  private afTrig = AIRFIELDS.map((af) => ({ af, c: Math.cos(-af.heading), s: Math.sin(-af.heading), base: 0 }));

  /** Raw mountain contribution (ridges), pre-erosion. */
  private mountainAnalytic(x: number, z: number): number {
    const ridge = 1 - Math.abs(fbm2D(WORLD_SEED ^ 21, x * 0.0011, z * 0.0011, 4) * 2 - 1);
    const ridgeFine = 1 - Math.abs(fbm2D(WORLD_SEED ^ 33, x * 0.004, z * 0.004, 3) * 2 - 1);
    return ridge * 520 + ridgeFine * 90 + 60;
  }

  // Hydraulic + thermal erosion over the Cinderpeak rect (built once, ~0.5s).
  // depthScale 0.1: valleys carve ~45m, peaks trim, scree stays craggy.
  private erosion = new ErosionField({
    minX: -2600, minZ: 1800, maxX: 1800, maxZ: 4000, resolution: 320,
    droplets: 60000, inertia: 0.08, capacityFactor: 1.2, erosionRate: 0.06,
    depositionRate: 0.14, evaporate: 0.02, gravity: 4, maxDropletLifetime: 42,
    thermalPasses: 6, talusAngle: 0.9, thermalStrength: 0.09, seed: 0x4d4552, depthScale: 0.1,
  }, (x, z) => this.mountainAnalytic(x, z));

  // Verdanwood forest hills: GENTLE erosion (gullies + light talus, not
  // canyons) over the forest rect. Heightfn replicates the continental base
  // exactly; region blend masks the rect edges where city/coast influence
  // would disagree with the sampled field.
  private erosionForest = new ErosionField({
    minX: -4500, minZ: -1000, maxX: -700, maxZ: 2800, resolution: 256,
    droplets: 30000, inertia: 0.06, capacityFactor: 1.0, erosionRate: 0.04,
    depositionRate: 0.18, evaporate: 0.03, gravity: 4, maxDropletLifetime: 36,
    thermalPasses: 3, talusAngle: 1.1, thermalStrength: 0.06, seed: 0x56414e, depthScale: 0.05,
  }, (x, z) => 10 + fbm2D(WORLD_SEED, x * 0.00035, z * 0.00035, 4) * 55);

  // Oskaran desert: erosion-carved wadis + rock outcrops over the dune field.
  // Heightfn replicates the dune target exactly (the lerp target of the
  // analytic desert blend); region+edge blend masks the rect fringe.
  private erosionDesert = new ErosionField({
    minX: 800, minZ: -1800, maxX: 4000, maxZ: 2400, resolution: 256,
    droplets: 36000, inertia: 0.1, capacityFactor: 1.1, erosionRate: 0.05,
    depositionRate: 0.16, evaporate: 0.04, gravity: 4, maxDropletLifetime: 38,
    thermalPasses: 4, talusAngle: 0.8, thermalStrength: 0.08, seed: 0x054b4d, depthScale: 0.08,
  }, (x, z) => Math.max(4,
    16 + Math.sin(x * 0.012 + fbm2D(WORLD_SEED ^ 55, x * 0.002, z * 0.002, 2) * 3)
      * Math.sin(z * 0.009 + 1.7) * 22 + fbm2D(WORLD_SEED ^ 66, x * 0.003, z * 0.003, 3) * 34));

  /**
   * Final terrain height INCLUDING road/airfield flattening.
   * DETERMINISTIC: depends only on (x, z) — never on query history.
   * (A road cache once made chunk geometry disagree with runtime queries by
   * tens of meters wherever two roads crossed.)
   */
  terrainHeight(x: number, z: number): number {
    let h = this.baseTerrainHeight(x, z);

    // airfield flattening (precomputed trig + base heights)
    for (const a of this.afTrig) {
      if (!a.base) a.base = this.baseTerrainHeight(a.af.center.x, a.af.center.y);
      const dx = x - a.af.center.x, dz = z - a.af.center.y;
      const lx = dx * a.c - dz * a.s, lz = dx * a.s + dz * a.c;
      const hw = a.af.widthM * 0.5, hl = a.af.lengthM * 0.5;
      if (Math.abs(lz) < hw + 40 && Math.abs(lx) < hl + 60) {
        const falloff = Math.min(
          1,
          Math.max(0, (Math.abs(lz) - hw) / 40),
          Math.max(0, (Math.abs(lx) - hl) / 60),
        );
        const w = 1 - smoothStep(falloff);
        if (w > 0) h = lerp(h, a.base, w);
      }
    }

    // road flattening: blend toward road elevation profile near the road
    const near = this.nearestRoad(x, z);
    if (near && near.dist < 55) {
      const half = near.road.def.width * 0.5;
      // inside the road: exact profile; shoulder: blend back to terrain over ~28m
      const w = 1 - smoothStep(clamp01((near.dist - half) / 28));
      if (w > 0) h = lerp(h, near.elev, w);
    }

    return h;
  }

  /** Surface type at a world position (for physics grip + rendering splat). */
  surfaceAt(x: number, z: number, h: number): SurfaceType {
    const near = this.nearestRoad(x, z);
    if (near && near.dist < near.road.def.width * 0.5) return near.road.def.surface;
    // frozen mountain river: the upper gorge is ice (drivable), lower reaches flow
    const ri = this.riverInfo(x, z);
    if (ri && ri.dist < 8 && ri.waterY > 540) return SurfaceType.Ice;
    // frozen lake Vetrost: ICE (drivable, brutal grip)
    if (Math.hypot(x - (-400), z - 3380) < 420 && h > VETROST_SURFACE - 3 && h < VETROST_SURFACE + 4) {
      return SurfaceType.Ice;
    }
    if (h < SEA_LEVEL + 0.5) return SurfaceType.Sand; // beach/sea floor
    for (const af of AIRFIELDS) {
      const dx = x - af.center.x, dz = z - af.center.y;
      const c = Math.cos(-af.heading), s = Math.sin(-af.heading);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lz) < af.widthM * 0.5 && Math.abs(lx) < af.lengthM * 0.5) return af.surface;
    }
    const region = this.regionAt(x, z);
    if (h > SNOWLINE) return SurfaceType.FreshSnow;
    switch (region?.biome) {
      case 'desert': return SurfaceType.Sand;
      case 'forest': return SurfaceType.Dirt;
      case 'mountain': return SurfaceType.Gravel;
      case 'coast': return SurfaceType.Grass;
      case 'city': return SurfaceType.Concrete;
      default: return SurfaceType.Grass;
    }
  }

  regionAt(x: number, z: number): RegionDef | null {
    let best: RegionDef | null = null, bestD = Infinity;
    for (const r of REGIONS) {
      const d = Math.hypot(x - r.center.x, z - r.center.y) / r.radius;
      if (d < 1 && d < bestD) { bestD = d; best = r; }
    }
    return best;
  }

  biomeClassAt(x: number, z: number): 'temperate' | 'mountain' | 'desert' | 'coast' {
    const r = this.regionAt(x, z);
    if (!r) return 'temperate';
    if (r.biome === 'mountain' || r.biome === 'alpine') return 'mountain';
    if (r.biome === 'desert') return 'desert';
    if (r.biome === 'coast') return 'coast';
    return 'temperate';
  }
}

/** Shared singleton (deterministic; cheap to rebuild, ~ms). */
export function buildWorldModel(): WorldModel {
  return new WorldModel();
}
