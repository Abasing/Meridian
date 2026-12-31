// MERIDIAN - sim/wildlife.ts
// Ambient wildlife for the open world (spec §4 "Include wildlife"): bird
// flocks that live over named landmarks, and ground animals (deer, hares)
// that wander the wild regions and flee the player. Pure sim — no three.js,
// DOM or physics imports. The game layer calls update() each tick with the
// active player position and renders flocks()/animals().

import { Rng, clamp, wrapAnglePi } from './math';

// ---------------------------------------------------------------- tuning

export const FLOCK_COUNT = 6;               // flocks alive at once
export const FLOCK_BIRDS = 14;              // birds per flock
export const FLOCK_ALTITUDE = [40, 90];     // m above the anchor ground
export const FLOCK_CIRCUIT_R = [140, 260];  // m circuit radius around the anchor
export const FLOCK_SPEED = [9, 15];         // m/s airspeed on the circuit
export const BIRD_SCATTER_M = 110;          // player inside this (air) → burst
export const BIRD_SCATTER_M_GROUND = 55;    // player inside this (car/foot) → burst
export const BIRD_REGROUP_S = 14;           // seconds to reform the circuit

export const ANIMAL_CAP = 12;               // ground animals alive at once
export const ANIMAL_SPAWN_MIN_M = 90;
export const ANIMAL_SPAWN_MAX_M = 320;
export const ANIMAL_DESPAWN_M = 520;
export const ANIMAL_FLEE_M = 42;            // threat radius (vehicle or on foot)
export const ANIMAL_CALM_M = 95;            // flee ends beyond this
export const ANIMAL_HOME_R = 160;           // wander keeps inside this radius

export type WildlifeBiome = 'wild' | 'city' | 'water';

/** One bird inside a flock (offsets are relative to the flock anchor path). */
export interface Bird {
  /** parameter along the flock's shared circuit (radians) */
  a: number;
  /** radial offset inside the formation */
  rx: number;
  rz: number;
  /** vertical bob offset */
  ry: number;
  phase: number;
  /** world position (updated by update()) */
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
}

export interface Flock {
  id: number;
  anchorX: number;
  anchorZ: number;
  groundY: number;
  radius: number;
  altitude: number;
  speed: number;
  /** circuit angular position of the flock (formation leader) */
  a: number;
  /** 1 = counter-clockwise, -1 = clockwise */
  dir: 1 | -1;
  state: 'circuit' | 'scatter';
  scatterT: number;
  birds: Bird[];
}

export interface Animal {
  id: number;
  kind: 'deer' | 'hare';
  x: number; y: number; z: number;
  heading: number;
  speed: number;
  targetSpeed: number;
  state: 'wander' | 'flee';
  homeX: number; homeZ: number;
  phase: number;
  /** seconds until the next wander-heading change */
  rethinkS: number;
}

export interface WildlifePlayerState {
  x: number; y: number; z: number;
  /** true when the player is flying (scatters birds from above) */
  airborne: boolean;
  /** fast movers (cars) spook animals at a wider radius */
  fast: boolean;
}

export interface WildlifeHooks {
  /** ground height at x,z (for animal placement) — provided by the game layer */
  groundY: (x: number, z: number) => number;
  /** biome classifier: wild regions spawn animals, city does not */
  biomeAt?: (x: number, z: number) => WildlifeBiome;
}

/** Fixed flock anchors across the world (verified landmark regions). */
const FLOCK_ANCHORS: ReadonlyArray<{ x: number; z: number }> = [
  { x: -3000, z: 400 },   // Verdanwood forest
  { x: -400, z: 3300 },   // Vetrost frozen lake
  { x: -2000, z: -3250 }, // Aldermere headland (coast)
  { x: 2600, z: -1500 },  // Oskaran salt pan
  { x: -560, z: 3620 },   // Cinderpeak Alpine
  { x: 1250, z: 550 },    // eastern hills
];

const FLOCK_SEED = 0xc0ffee5eedn;

export class WildlifeSystem {
  private _flocks: Flock[] = [];
  private _animals: Animal[] = [];
  private rng: Rng;
  private nextAnimalId = 1;
  private spawnTimer = 0;

  constructor(seed: number | bigint = 0x51ce3d1n, private hooks?: WildlifeHooks) {
    this.rng = new Rng(seed);
    this.initFlocks();
  }

  private initFlocks(): void {
    const rng = new Rng(FLOCK_SEED);
    for (let i = 0; i < FLOCK_COUNT; i++) {
      const anchor = FLOCK_ANCHORS[i % FLOCK_ANCHORS.length];
      const birds: Bird[] = [];
      for (let b = 0; b < FLOCK_BIRDS; b++) {
        const ba = (b / FLOCK_BIRDS) * Math.PI * 2;
        birds.push({
          a: ba,
          rx: rng.range(-14, 14),
          rz: rng.range(-14, 14),
          ry: rng.range(-6, 6),
          phase: rng.range(0, Math.PI * 2),
          // spawn on the circuit so the first frame doesn't produce a
          // bogus huge velocity estimate from (0,0,0)
          x: anchor.x + Math.cos(ba) * 200,
          y: 0, z: anchor.z + Math.sin(ba) * 200,
          vx: 0, vy: 0, vz: 0,
        });
      }
      this._flocks.push({
        id: i,
        anchorX: anchor.x + rng.range(-120, 120),
        anchorZ: anchor.z + rng.range(-120, 120),
        groundY: 0, // filled by the game layer via setAnchorGround()
        radius: rng.range(FLOCK_CIRCUIT_R[0], FLOCK_CIRCUIT_R[1]),
        altitude: rng.range(FLOCK_ALTITUDE[0], FLOCK_ALTITUDE[1]),
        speed: rng.range(FLOCK_SPEED[0], FLOCK_SPEED[1]),
        a: rng.range(0, Math.PI * 2),
        dir: rng.chance(0.5) ? 1 : -1,
        state: 'circuit',
        scatterT: 0,
        birds,
      });
    }
  }

  /** Provide terrain heights for flock anchors (game layer after world build). */
  setAnchorGround(fn: (x: number, z: number) => number): void {
    for (const f of this._flocks) f.groundY = fn(f.anchorX, f.anchorZ);
  }

  flocks(): readonly Flock[] { return this._flocks; }
  animals(): readonly Animal[] { return this._animals; }

  update(dtS: number, player: WildlifePlayerState): void {
    this.updateFlocks(dtS, player);
    this.updateAnimals(dtS, player);
  }

  // -------------------------------------------------------------- birds

  private updateFlocks(dtS: number, player: WildlifePlayerState): void {
    for (const f of this._flocks) {
      const cxA = f.anchorX + Math.cos(f.a) * f.radius;
      const czA = f.anchorZ + Math.sin(f.a) * f.radius;
      const dPlayer = Math.hypot(player.x - cxA, player.z - czA, (player.y - (f.groundY + f.altitude)) * 0.6);
      const trigger = player.airborne ? BIRD_SCATTER_M : BIRD_SCATTER_M_GROUND;

      if (f.state === 'circuit' && dPlayer < trigger) {
        f.state = 'scatter';
        f.scatterT = 0;
      }
      if (f.state === 'scatter') {
        f.scatterT += dtS;
        if (f.scatterT > BIRD_REGROUP_S && dPlayer > trigger * 1.4) f.state = 'circuit';
      }

      if (f.state === 'circuit') {
        f.a += (f.speed / f.radius) * f.dir * dtS;
        const cx = f.anchorX + Math.cos(f.a) * f.radius;
        const cz = f.anchorZ + Math.sin(f.a) * f.radius;
        const cy = f.groundY + f.altitude;
        for (const b of f.birds) {
          b.a += dtS * 0.0; // formation holds relative param (leader carries it)
          const wob = Math.sin((f.a + b.a) * 3.0) * 6;
          const nx = cx + b.rx + Math.cos(f.a + b.a) * wob;
          const nz = cz + b.rz + Math.sin(f.a + b.a) * wob;
          const ny = cy + b.ry + Math.sin(f.a * 2 + b.phase) * 2.5;
          // velocity estimate for the renderer's heading
          const inv = 1 / Math.max(dtS, 1e-4);
          b.vx = (nx - b.x) * inv; b.vy = (ny - b.y) * inv; b.vz = (nz - b.z) * inv;
          b.x = nx; b.y = ny; b.z = nz;
          b.phase += dtS * (9 + f.speed * 0.4);
        }
      } else {
        // scatter: burst outward from the player, gain altitude, then rejoin
        for (const b of f.birds) {
          const dx = b.x - player.x, dz = b.z - player.z;
          const d = Math.max(Math.hypot(dx, dz), 1e-3);
          const panic = clamp(1 - d / (trigger * 2.2), 0.25, 1);
          const sp = 13 + panic * 22;
          b.vx = (dx / d) * sp + Math.sin(b.phase * 2.1) * 2;
          b.vz = (dz / d) * sp + Math.cos(b.phase * 1.7) * 2;
          b.vy = 4 + panic * 9;
          b.x += b.vx * dtS; b.y += b.vy * dtS; b.z += b.vz * dtS;
          b.phase += dtS * 18;
        }
      }
    }
  }

  // ------------------------------------------------------------- animals

  private updateAnimals(dtS: number, player: WildlifePlayerState): void {
    const biome = this.hooks?.biomeAt;

    // spawn: keep the population near the player, in wild biomes only
    this.spawnTimer -= dtS;
    if (this._animals.length < ANIMAL_CAP && this.spawnTimer <= 0) {
      this.spawnTimer = 1.2;
      this.trySpawnAnimal(player, biome);
    }

    // despawn far animals
    for (let i = this._animals.length - 1; i >= 0; i--) {
      const a = this._animals[i];
      const d = Math.hypot(a.x - player.x, a.z - player.z);
      if (d > ANIMAL_DESPAWN_M) this._animals.splice(i, 1);
    }

    const threatR = player.fast ? ANIMAL_FLEE_M * 1.6 : ANIMAL_FLEE_M;

    for (const a of this._animals) {
      const dx = a.x - player.x, dz = a.z - player.z;
      const d = Math.hypot(dx, dz);

      if (d < threatR && a.state !== 'flee') {
        a.state = 'flee';
        a.targetSpeed = a.kind === 'deer' ? 15 : 11;
      } else if (d > ANIMAL_CALM_M && a.state === 'flee') {
        a.state = 'wander';
        a.targetSpeed = a.kind === 'deer' ? 1.1 : 0.8;
      }

      if (a.state === 'flee' && d > 1e-3) {
        // run directly away from the threat, with slight zigzag
        const zig = Math.sin(a.phase * 1.4) * 0.35;
        const away = Math.atan2(-dz, dx) + zig;
        a.heading = wrapAnglePi(away);
        // don't flee too far from home: bend back when beyond the home radius
        const hd = Math.hypot(a.x - a.homeX, a.z - a.homeZ);
        if (hd > ANIMAL_HOME_R * 1.5) {
          const back = Math.atan2(-(a.homeZ - a.z), a.homeX - a.x);
          a.heading = wrapAnglePi(away * 0.5 + back * 0.5);
        }
      } else if (a.state === 'wander') {
        a.rethinkS -= dtS;
        if (a.rethinkS <= 0) {
          a.rethinkS = 2 + this.rng.range(0, 4);
          if (this.rng.chance(0.25)) a.targetSpeed = 0; // graze
          else a.targetSpeed = a.kind === 'deer' ? this.rng.range(0.6, 1.5) : this.rng.range(0.4, 1.1);
          const hd = Math.hypot(a.x - a.homeX, a.z - a.homeZ);
          if (hd > ANIMAL_HOME_R) {
            a.heading = wrapAnglePi(Math.atan2(-(a.homeZ - a.z), a.homeX - a.x) + this.rng.range(-0.7, 0.7));
          } else {
            a.heading = wrapAnglePi(a.heading + this.rng.range(-1.4, 1.4));
          }
        }
      }

      // accelerate toward target speed (fleeing ramps up fast)
      const accel = a.state === 'flee' ? 9 : 2.2;
      const dv = clamp(a.targetSpeed - a.speed, -accel * dtS, accel * dtS);
      a.speed += dv;
      if (a.speed > 0.05) {
        a.x += Math.cos(a.heading) * a.speed * dtS;
        a.z += -Math.sin(a.heading) * a.speed * dtS;
      }
      a.phase += dtS * (a.state === 'flee' ? 11 : 3.2);
      if (this.hooks) a.y = this.hooks.groundY(a.x, a.z);
    }
  }

  private trySpawnAnimal(player: WildlifePlayerState, biome?: (x: number, z: number) => WildlifeBiome): void {
    const kind: Animal['kind'] = this.rng.chance(0.6) ? 'deer' : 'hare';
    for (let attempt = 0; attempt < 6; attempt++) {
      const ang = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(ANIMAL_SPAWN_MIN_M, ANIMAL_SPAWN_MAX_M);
      const x = player.x + Math.cos(ang) * r;
      const z = player.z + Math.sin(ang) * r;
      if (biome && biome(x, z) !== 'wild') continue;
      const deer = kind === 'deer';
      this._animals.push({
        id: this.nextAnimalId++,
        kind,
        x, z,
        y: this.hooks ? this.hooks.groundY(x, z) : 0,
        heading: this.rng.range(0, Math.PI * 2),
        speed: 0,
        targetSpeed: 0,
        state: 'wander',
        homeX: x, homeZ: z,
        phase: this.rng.range(0, Math.PI * 2),
        rethinkS: this.rng.range(0, 2),
        ...(deer ? {} : {}),
      });
      return;
    }
  }
}
