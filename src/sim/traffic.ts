// MERIDIAN - sim/traffic.ts
// Ambient traffic for the open world: a small deterministic fleet of vehicles
// (cars, vans, trucks) that lives on the tarmac road network around the
// player. Vehicles drive on the right, queue behind slower traffic in their
// lane, u-turn (holding at the dead end until the opposite lane is clear) at
// open-road ends, wrap closed loops, and despawn when left far behind.
// Also hosts parkedCars(): a deterministic street-parking generator for the
// city region. Pure sim — no three.js, DOM or physics imports. The game layer
// calls update() each tick with the player position and renders active().

import { Rng, Vec2, clamp, hash64 } from './math';
import { SurfaceType } from './surface';
import type { Road, WorldModel } from './worldgen';

// ---------------------------------------------------------------- tuning

export const TRAFFIC_FLEET_CAP = 24;         // max ambient vehicles at once
export const TRAFFIC_SPAWN_MIN_M = 250;      // never spawn closer than this to the player
export const TRAFFIC_SPAWN_MAX_M = 700;      // spawn ring outer radius
export const TRAFFIC_DESPAWN_M = 900;        // drop vehicles beyond this distance
export const TRAFFIC_FOLLOW_GAP_M = 25;      // start matching the leader inside this arc gap
export const TRAFFIC_MIN_GAP_M = 10;         // hard minimum arc gap (covers a truck's length)
export const TRAFFIC_SPAWN_CLEARANCE_M = 30; // arc clearance required to spawn into a lane
export const TRAFFIC_SPAWN_ATTEMPTS_PER_TICK = 3;
export const TRAFFIC_SCAN_WINDOW = 240;      // road samples examined per spawn attempt
export const TRAFFIC_COLOR_COUNT = 8;
export const TRAFFIC_CORNER_LAT_ACC = 4.2;   // m/s^2 comfortable lateral acceleration
export const PARKED_EDGE_MARGIN_M = 1.0;     // parked car center inset from the road edge
export const PARKED_SPACING_M = 64;          // base spacing between parked cars

export type TrafficKind = 'car' | 'van' | 'truck';

export interface TrafficKindSpec {
  lengthM: number;
  widthM: number;
  speedMinKmh: number;
  speedMaxKmh: number;
}

export const TRAFFIC_KINDS: Readonly<Record<TrafficKind, TrafficKindSpec>> = {
  car:   { lengthM: 4.4, widthM: 1.8, speedMinKmh: 40, speedMaxKmh: 65 },
  van:   { lengthM: 5.6, widthM: 2.0, speedMinKmh: 35, speedMaxKmh: 55 },
  truck: { lengthM: 8.8, widthM: 2.4, speedMinKmh: 30, speedMaxKmh: 45 },
};

/** One ambient vehicle (sim state + cached world transform). */
export interface AmbientVehicle {
  /** Index into the system's drivable road list (stable per system). */
  roadIdx: number;
  roadId: string;
  /** +1 = along the spline tangent, -1 = against it. */
  dir: 1 | -1;
  /** Arc position along the road spline (meters). */
  s: number;
  /** Signed lateral offset from the centerline; positive = right of the tangent. */
  laneOffset: number;
  baseSpeedKmh: number;
  /** Effective (corner + traffic limited) speed for the current tick. */
  speedKmh: number;
  kind: TrafficKind;
  colorIdx: number;
  /** Cached world transform (x east, z north), refreshed every update(). */
  x: number;
  z: number;
  /** Sim-plane heading atan2(dz, dx) of travel; renderers map it with yawFor(cos, sin). */
  headingRad: number;
  /** True while queued at an open-road end waiting to u-turn. */
  held: boolean;
}

/** Render-facing snapshot of an ambient vehicle (objects are pooled/recycled). */
export interface TrafficAgent {
  x: number;
  z: number;
  headingRad: number;
  kind: TrafficKind;
  colorIdx: number;
  speedKmh: number;
}

/** A stationary parked vehicle placement along a city street. */
export interface ParkedVehicle {
  x: number;
  z: number;
  headingRad: number;
  kind: TrafficKind;
  colorIdx: number;
}

export interface Pedestrian {
  x: number;
  z: number;
  /** facing: roughly toward the road (static layout) */
  headingRad: number;
  colorIdx: number;
  scale: number;
  /** walking state (WalkingCrowd consumes these) */
  roadIdx: number;
  /** arc position along the sidewalk path */
  s: number;
  /** sidewalk side: +1 right of tangent, -1 left */
  side: 1 | -1;
  /** walking direction along the road */
  dir: 1 | -1;
  /** walking speed m/s */
  speedMs: number;
  /** walk-cycle phase (radians) */
  phase: number;
  /** lateral dodge from the player (m, signed along road-perpendicular) */
  dodge: number;
}

export interface TrafficSystemOptions {
  /** Fleet cap (default TRAFFIC_FLEET_CAP). */
  cap?: number;
  /** Seed mixed into per-vehicle spawn RNGs (default 0). */
  seed?: number;
}

interface RoadSample {
  roadIdx: number;
  s: number;
  x: number;
  z: number;
  /** Unit tangent at the sample (used for the spawn "ahead" bias). */
  tx: number;
  tz: number;
}

// ---------------------------------------------------------------- system

export class TrafficSystem {
  /** Live fleet, oldest spawn first. Do not mutate externally. */
  readonly vehicles: AmbientVehicle[] = [];

  /** The world model this system drives on (read-only; also useful for renderers). */
  readonly world: WorldModel;
  private readonly cap: number;
  private readonly seed: number;
  /** Drivable (dry-asphalt) roads, indexed by AmbientVehicle.roadIdx. */
  private readonly roads: Road[] = [];
  private readonly roadLens: number[] = [];
  private readonly roadHash: number[] = [];
  private readonly laneWidth: number[] = [];
  /** Flat pool of road samples the spawn sweep walks through. */
  private readonly samples: RoadSample[] = [];
  private cursor = 0;
  private spawnCounter = 0;
  /** Reused per-(road,dir,lane) buckets for the car-following pass. */
  private buckets: AmbientVehicle[][] = [];
  private readonly agentPool: TrafficAgent[] = [];
  private readonly scratchP = new Vec2();
  private readonly scratchT = new Vec2();

  constructor(world: WorldModel, opts: TrafficSystemOptions = {}) {
    this.world = world;
    this.cap = Math.max(0, Math.floor(opts.cap ?? TRAFFIC_FLEET_CAP));
    this.seed = (opts.seed ?? 0) >>> 0;
    for (const road of world.roads.values()) {
      // Ambient traffic stays on tarmac; gravel/snow/sand stages are event venues.
      if (road.def.surface !== SurfaceType.DryAsphalt) continue;
      const idx = this.roads.length;
      this.roads.push(road);
      this.roadLens.push(road.spline.length);
      this.roadHash.push(Number(hash64(road.def.id) & 0xffffffffn));
      this.laneWidth.push(road.def.width * 0.25); // lane center of a two-way road
      const sp = road.spline;
      const n = sp.sampleCount;
      const last = road.def.closed ? n - 1 : n; // closed splines repeat the first point
      for (let i = 0; i < last; i++) {
        const p = sp.samplePos(i);
        const a = sp.samplePos(i > 0 ? i - 1 : last - 1);
        const b = sp.samplePos(i < n - 1 ? i + 1 : 1);
        const dx = b.x - a.x, dz = b.y - a.y;
        const l = Math.hypot(dx, dz);
        this.samples.push({
          roadIdx: idx,
          s: sp.sampleS(i),
          x: p.x,
          z: p.y,
          tx: l > 1e-9 ? dx / l : 1,
          tz: l > 1e-9 ? dz / l : 0,
        });
      }
    }
  }

  get count(): number { return this.vehicles.length; }

  /**
   * Advance the simulation one tick. dtS is clamped to [0, 0.5] s.
   * playerSpeedKmh slightly extends the despawn radius at high speed so the
   * player does not see vehicles pop out of existence while overtaking.
   */
  update(playerX: number, playerZ: number, dtS: number, playerSpeedKmh = 0): void {
    const dt = clamp(dtS, 0, 0.5);
    this.resolveFollowing();
    this.yieldToPlayer(playerX, playerZ);
    this.advance(dt);
    for (const v of this.vehicles) this.transform(v);
    this.despawn(playerX, playerZ, playerSpeedKmh);
    this.spawn(playerX, playerZ);
  }

  /**
   * Traffic brakes for the player when the player stands (or drives) in a
   * vehicle's path: ahead-distance based speed cap, reaching 0 at 6m. Uses
   * the cached transform from the previous tick (16 ms stale — fine).
   */
  private yieldToPlayer(px: number, pz: number): void {
    for (const v of this.vehicles) {
      if (v.held) continue;
      const dx = px - v.x;
      const dz = pz - v.z;
      const dist2 = dx * dx + dz * dz;
      if (dist2 > 3600) continue; // beyond 60m — ignore
      // direction of travel from cached heading
      const dirX = Math.cos(v.headingRad);
      const dirZ = Math.sin(v.headingRad);
      const ahead = dx * dirX + dz * dirZ;
      if (ahead <= 0) continue; // behind us
      const lateral = Math.abs(dx * dirZ - dz * dirX);
      if (lateral > 7) continue; // not in our path
      const cap = Math.max(0, (ahead - 6) * 0.55) * 3.6; // m of clearance -> km/h
      if (cap < v.speedKmh) v.speedKmh = cap;
    }
  }

  /**
   * Render-facing view of the fleet. Returns a fresh array whose entries are
   * pooled objects — valid until the next update()/active() call; copy if you
   * need to keep them.
   */
  active(): readonly TrafficAgent[] {
    const out: TrafficAgent[] = [];
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      let a = this.agentPool[i];
      if (!a) {
        a = { x: 0, z: 0, headingRad: 0, kind: 'car', colorIdx: 0, speedKmh: 0 };
        this.agentPool[i] = a;
      }
      a.x = v.x;
      a.z = v.z;
      a.headingRad = v.headingRad;
      a.kind = v.kind;
      a.colorIdx = v.colorIdx;
      a.speedKmh = v.speedKmh;
      out.push(a);
    }
    return out;
  }

  // ------------------------------------------------------------ following

  /**
   * Car-following within (road, direction, lane) groups: reset each vehicle's
   * effective speed to min(base, corner limit), then walk each group from the
   * front so followers match their leader inside the follow gap and overlap is
   * hard-clamped to the minimum gap. Closed loops also check the seam pair.
   */
  private resolveFollowing(): void {
    // per-vehicle nominal speed for this tick (curvature-limited)
    for (const v of this.vehicles) {
      const k = Math.abs(this.roads[v.roadIdx].spline.curvatureAt(v.s));
      const cornerKmh = Math.sqrt(TRAFFIC_CORNER_LAT_ACC / Math.max(k, 1e-4)) * 3.6;
      v.speedKmh = Math.min(v.baseSpeedKmh, cornerKmh);
    }

    const nb = this.roads.length * 4;
    if (this.buckets.length !== nb) {
      this.buckets = new Array(nb);
      for (let i = 0; i < nb; i++) this.buckets[i] = [];
    }
    for (const b of this.buckets) b.length = 0;
    for (const v of this.vehicles) {
      this.buckets[v.roadIdx * 4 + (v.dir > 0 ? 0 : 2) + (v.laneOffset > 0 ? 1 : 0)].push(v);
    }

    for (const b of this.buckets) {
      const n = b.length;
      if (n < 2) continue;
      const roadIdx = b[0].roadIdx;
      const L = this.roadLens[roadIdx];
      const closed = this.roads[roadIdx].def.closed;
      const eff = (v: AmbientVehicle) => (v.dir > 0 ? v.s : L - v.s);
      b.sort((a, c) => eff(a) - eff(c));

      // window chain, front to back: match speeds, hard-clamp overlaps
      for (let i = n - 2; i >= 0; i--) {
        const v = b[i], leader = b[i + 1];
        const gap = eff(leader) - eff(v);
        if (gap < TRAFFIC_FOLLOW_GAP_M) {
          v.speedKmh = Math.min(v.speedKmh, leader.held ? 0 : leader.speedKmh);
        }
        if (gap < TRAFFIC_MIN_GAP_M) {
          const e = Math.max(0, eff(leader) - TRAFFIC_MIN_GAP_M);
          v.s = v.dir > 0 ? e : L - e;
        }
      }

      if (closed) {
        // seam pair: the last vehicle follows the first one across the wrap
        const v = b[n - 1], leader = b[0];
        const gap = eff(leader) + L - eff(v);
        if (gap < TRAFFIC_FOLLOW_GAP_M) {
          v.speedKmh = Math.min(v.speedKmh, leader.held ? 0 : leader.speedKmh);
        }
        if (gap < TRAFFIC_MIN_GAP_M) {
          const e = eff(leader) + L - TRAFFIC_MIN_GAP_M;
          v.s = v.dir > 0 ? e : L - e;
        }
        // one clamp-only pass so the seam fix cannot push anyone into the
        // vehicle behind them (dense queues near the seam)
        for (let i = n - 2; i >= 0; i--) {
          const v = b[i], leader = b[i + 1];
          const gap = eff(leader) - eff(v);
          if (gap < TRAFFIC_MIN_GAP_M) {
            const e = Math.max(0, eff(leader) - TRAFFIC_MIN_GAP_M);
            v.s = v.dir > 0 ? e : L - e;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------- movement

  private advance(dt: number): void {
    for (const v of this.vehicles) {
      const len = this.roadLens[v.roadIdx];
      v.s += v.dir * (v.speedKmh / 3.6) * dt;
      if (this.roads[v.roadIdx].def.closed) {
        // loops wrap; the seam pair is handled by the following pass
        v.s = ((v.s % len) + len) % len;
        v.held = false;
      } else if (v.s > len || v.s < 0) {
        // dead end: u-turn into the opposite lane, waiting for it to clear
        const end = v.s > len ? len : 0;
        v.s = end;
        if (this.uturnClear(v, end)) {
          v.dir = v.dir > 0 ? -1 : 1;
          v.laneOffset = -v.laneOffset;
          v.held = false;
        } else {
          v.held = true; // queued at the end; followers see speed 0
        }
      } else {
        v.held = false;
      }
    }
  }

  /** True when the destination lane near the road end has room for a u-turn. */
  private uturnClear(v: AmbientVehicle, end: number): boolean {
    const destDir: 1 | -1 = v.dir > 0 ? -1 : 1;
    const atFarEnd = end === this.roadLens[v.roadIdx];
    for (const u of this.vehicles) {
      if (u === v || u.roadIdx !== v.roadIdx || u.dir !== destDir) continue;
      if (Math.sign(u.laneOffset) === Math.sign(v.laneOffset)) continue;
      const fromEnd = atFarEnd ? this.roadLens[v.roadIdx] - u.s : u.s;
      if (fromEnd < TRAFFIC_MIN_GAP_M) return false;
    }
    return true;
  }

  /** Refresh an vehicle's cached world transform from (road, s, lane, dir). */
  private transform(v: AmbientVehicle): void {
    const sp = this.roads[v.roadIdx].spline;
    sp.pointAt(v.s, this.scratchP);
    sp.tangentAt(v.s, this.scratchT);
    const t = this.scratchT, p = this.scratchP;
    // right of the tangent in the (x east, z north) plane is (tz, -tx)
    v.x = p.x + t.y * v.laneOffset;
    v.z = p.y - t.x * v.laneOffset;
    v.headingRad = Math.atan2(v.dir * t.y, v.dir * t.x);
  }

  // -------------------------------------------------------------- despawn

  private despawn(px: number, pz: number, playerSpeedKmh: number): void {
    const radius = TRAFFIC_DESPAWN_M + Math.max(0, playerSpeedKmh - 60) * 2;
    const r2 = radius * radius;
    let w = 0;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const dx = v.x - px, dz = v.z - pz;
      if (dx * dx + dz * dz <= r2) this.vehicles[w++] = v;
    }
    this.vehicles.length = w;
  }

  // ---------------------------------------------------------------- spawn

  /**
   * Fill the fleet up to the cap: sweep the road-sample pool from a rotating
   * cursor and spawn inside the ring [SPAWN_MIN, SPAWN_MAX] around the player,
   * preferring samples the road carries away from the player ("ahead" along
   * the road). Per-vehicle kind/speed/color come from a seeded RNG so spawns
   * are reproducible.
   */
  private spawn(px: number, pz: number): void {
    const pool = this.samples;
    if (pool.length === 0) return;
    const min2 = TRAFFIC_SPAWN_MIN_M * TRAFFIC_SPAWN_MIN_M;
    const max2 = TRAFFIC_SPAWN_MAX_M * TRAFFIC_SPAWN_MAX_M;
    for (let attempt = 0; attempt < TRAFFIC_SPAWN_ATTEMPTS_PER_TICK; attempt++) {
      if (this.vehicles.length >= this.cap) return;
      let picked = -1;
      let fallback = -1;
      for (let n = 0; n < TRAFFIC_SCAN_WINDOW; n++) {
        const i = this.cursor;
        this.cursor = (this.cursor + 1) % pool.length;
        const sm = pool[i];
        const dx = sm.x - px, dz = sm.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < min2 || d2 > max2) continue;
        if (fallback < 0) fallback = i;
        if (dx * sm.tx + dz * sm.tz > 0) { picked = i; break; } // ahead bias
      }
      if (picked < 0 && fallback < 0) return; // nothing in the ring this sweep
      if (picked < 0) picked = fallback;
      const sm = pool[picked];
      this.cursor = (picked + 1) % pool.length;
      const v = this.rollVehicle(sm);
      if (this.spawnClear(v)) {
        this.spawnCounter++;
        this.vehicles.push(v);
      }
    }
  }

  /** Roll a new vehicle at a sample (dir, kind, speed, color from a seeded RNG). */
  private rollVehicle(sm: RoadSample): AmbientVehicle {
    const seed = (this.seed ^ Math.imul(this.spawnCounter + 1, 0x9e3779b1) ^ this.roadHash[sm.roadIdx]) >>> 0;
    const rng = new Rng(seed);
    const len = this.roadLens[sm.roadIdx];
    const lane = this.laneWidth[sm.roadIdx];
    const dir: 1 | -1 = rng.chance(0.5) ? 1 : -1;
    const roll = rng.range(0, 1);
    const kind: TrafficKind = roll < 0.55 ? 'car' : roll < 0.8 ? 'van' : 'truck';
    const spec = TRAFFIC_KINDS[kind];
    const v: AmbientVehicle = {
      roadIdx: sm.roadIdx,
      roadId: this.roads[sm.roadIdx].def.id,
      dir,
      s: clamp(sm.s + rng.range(-6, 6), 0, len),
      laneOffset: dir > 0 ? lane : -lane,
      baseSpeedKmh: rng.range(spec.speedMinKmh, spec.speedMaxKmh),
      speedKmh: 0,
      kind,
      colorIdx: rng.rangeInt(0, TRAFFIC_COLOR_COUNT - 1),
      x: 0,
      z: 0,
      headingRad: 0,
      held: false,
    };
    v.speedKmh = v.baseSpeedKmh;
    this.transform(v);
    return v;
  }

  /** Clearance test against the live fleet (same-lane arc gap + world distance). */
  private spawnClear(v: AmbientVehicle): boolean {
    const L = this.roadLens[v.roadIdx];
    const closed = this.roads[v.roadIdx].def.closed;
    for (const u of this.vehicles) {
      const dx = u.x - v.x, dz = u.z - v.z;
      if (dx * dx + dz * dz < 100) return false; // 10 m: never spawn overlapping anyone
      if (u.roadIdx !== v.roadIdx || u.dir !== v.dir) continue;
      if (Math.sign(u.laneOffset) !== Math.sign(v.laneOffset)) continue;
      let gap = Math.abs(u.s - v.s);
      if (closed) gap = Math.min(gap, L - gap);
      if (gap < TRAFFIC_SPAWN_CLEARANCE_M) return false;
    }
    return true;
  }
}

// ---------------------------------------------------------------- parked

/**
 * Deterministic street parking for the city region: along every open,
 * dry-asphalt road whose whole route lies inside a city-biome region, place
 * stationary vehicles at seeded intervals on the far right edge (right-hand
 * traffic). Everything derives from the road id hash, so repeated calls
 * return identical results (no RNG drift).
 */
export function parkedCars(world: WorldModel): ParkedVehicle[] {
  const out: ParkedVehicle[] = [];
  const P = new Vec2(), T = new Vec2();
  for (const road of world.roads.values()) {
    if (road.def.closed || road.def.surface !== SurfaceType.DryAsphalt) continue;
    let inCity = true;
    for (const [cx, cz] of road.def.ctrl) {
      const region = world.regionAt(cx, cz);
      if (!region || region.biome !== 'city') { inCity = false; break; }
    }
    if (!inCity) continue;

    const rng = new Rng(hash64('parked:' + road.def.id));
    const sp = road.spline;
    const L = sp.length;
    const offset = road.def.width * 0.5 - PARKED_EDGE_MARGIN_M;
    const step = PARKED_SPACING_M + rng.range(0, 36);
    let s = rng.range(6, step);
    while (s < L - 8) {
      sp.pointAt(s, P);
      sp.tangentAt(s, T);
      const roll = rng.range(0, 1);
      const kind: TrafficKind = roll < 0.7 ? 'car' : roll < 0.92 ? 'van' : 'truck';
      out.push({
        x: P.x + T.y * offset,  // right edge of the road: (tz, -tx) * offset
        z: P.y - T.x * offset,
        headingRad: Math.atan2(T.y, T.x),
        kind,
        colorIdx: rng.rangeInt(0, TRAFFIC_COLOR_COUNT - 1),
      });
      s += step + rng.range(0, 20);
    }
  }
  return out;
}

export const PED_SPACING_M = 26;      // base spacing between pedestrians
export const PED_EDGE_MARGIN_M = 2.6; // beyond the road edge (walkway zone)
export const PED_CAP = 90;

/**
 * Deterministic sidewalk population: walkers standing along the edges of
 * city roads, facing traffic. Pure — same world, same people.
 */
export function pedestrians(world: WorldModel): Pedestrian[] {
  const out: Pedestrian[] = [];
  const P = new Vec2(), T = new Vec2();
  let roadIdx = 0;
  for (const road of world.roads.values()) {
    if (road.def.closed || road.def.surface !== SurfaceType.DryAsphalt) continue;
    let inCity = true;
    for (const [cx, cz] of road.def.ctrl) {
      const region = world.regionAt(cx, cz);
      if (!region || region.biome !== 'city') { inCity = false; break; }
    }
    if (!inCity) { roadIdx++; continue; }
    const rng = new Rng(hash64('ped:' + road.def.id));
    const sp = road.spline;
    const L = sp.length;
    const offset = road.def.width * 0.5 + PED_EDGE_MARGIN_M;
    const step = PED_SPACING_M + rng.range(0, 14);
    let s = rng.range(4, step);
    while (s < L - 6 && out.length < PED_CAP) {
      sp.pointAt(s, P);
      sp.tangentAt(s, T);
      // alternate sides; face the road (perpendicular to the tangent)
      const side: 1 | -1 = rng.chance(0.5) ? 1 : -1;
      const px = P.x + T.y * offset * side;
      const pz = P.y - T.x * offset * side;
      // face the road center: opposite the side offset direction
      const faceX = P.x - px, faceZ = P.y - pz;
      out.push({
        x: px,
        z: pz,
        headingRad: Math.atan2(faceZ, faceX) + rng.range(-0.5, 0.5),
        colorIdx: rng.rangeInt(0, TRAFFIC_COLOR_COUNT - 1),
        scale: rng.range(0.92, 1.1),
        roadIdx,
        s,
        side,
        dir: rng.chance(0.5) ? 1 : -1,
        speedMs: 0.8 + rng.range(0, 0.8),
        phase: rng.range(0, Math.PI * 2),
        dodge: 0,
      });
      s += step + rng.range(0, 10);
    }
    roadIdx++;
  }
  return out;
}

const WALK_STRIDE_M = 0.72; // arc distance per full walk cycle

/**
 * Turns the static sidewalk layout into a walking crowd: everyone advances
 * along their road's sidewalk, turns around at the ends, keeps their walk
 * cycle in sync with their stride. Deterministic. O(n) per tick, n = crowd.
 */
export class WalkingCrowd {
  readonly walkers: Pedestrian[];
  private roadList: Road[] = [];

  constructor(world: WorldModel, layout: Pedestrian[] = pedestrians(world)) {
    this.walkers = layout.map((p) => ({ ...p }));
    for (const road of world.roads.values()) {
      this.roadList.push(road);
    }
    this.refreshTransforms();
  }

  private playerX = Infinity;
  private playerZ = Infinity;

  /**
   * Advance the crowd. Player-aware: within 14 m walkers stop and face the
   * vehicle; within 5.5 m they sidestep away (dodge decays once clear).
   */
  update(dt: number, playerX?: number, playerZ?: number): void {
    if (playerX !== undefined && playerZ !== undefined) {
      this.playerX = playerX;
      this.playerZ = playerZ;
    }
    const d = Math.max(0, Math.min(0.5, dt));
    if (d <= 0) return;
    for (const w of this.walkers) {
      const road = this.roadList[w.roadIdx];
      if (!road) continue;
      const dxp = w.x - this.playerX;
      const dzp = w.z - this.playerZ;
      const distP = Math.hypot(dxp, dzp);
      const scared = distP < 14;
      if (!scared) {
        const L = road.spline.length;
        w.s += w.dir * w.speedMs * d;
        if (w.s >= L - 4) { w.s = L - 4; w.dir = -1; }
        if (w.s <= 4) { w.s = 4; w.dir = 1; }
        w.phase = (w.phase + (w.speedMs * d / WALK_STRIDE_M) * Math.PI * 2) % (Math.PI * 2);
        if (w.dodge !== 0) {
          const decay = Math.min(Math.abs(w.dodge), d * 1.6);
          w.dodge -= Math.sign(w.dodge) * decay;
        }
      } else if (distP < 5.5 && distP > 0.1) {
        // sidestep away, along the road-perpendicular that points away
        const road0 = road;
        const P = new Vec2(), T = new Vec2();
        road0.spline.pointAt(w.s, P);
        road0.spline.tangentAt(w.s, T);
        const perpX = T.y, perpZ = -T.x;
        const sideSign = (dxp * perpX + dzp * perpZ) >= 0 ? 1 : -1;
        const target = Math.max(Math.abs(w.dodge), 2.2);
        w.dodge += sideSign * Math.min(target - Math.abs(w.dodge), d * 3.2);
      }
    }
    this.refreshTransforms();
  }

  private refreshTransforms(): void {
    const P = new Vec2(), T = new Vec2();
    for (const w of this.walkers) {
      const road = this.roadList[w.roadIdx];
      if (!road) continue;
      const sp = road.spline;
      sp.pointAt(w.s, P);
      sp.tangentAt(w.s, T);
      const offset = (road.def.width * 0.5 + PED_EDGE_MARGIN_M) * w.side + w.dodge;
      w.x = P.x + T.y * offset;
      w.z = P.y - T.x * offset;
      // facing: toward the player when scared, else the walking direction
      const dxp = w.x - this.playerX;
      const dzp = w.z - this.playerZ;
      if (Math.hypot(dxp, dzp) < 14) {
        w.headingRad = Math.atan2(-dzp, -dxp);
      } else {
        const fx = T.x * w.dir, fz = T.y * w.dir;
        w.headingRad = Math.atan2(fz, fx);
      }
    }
  }
}
