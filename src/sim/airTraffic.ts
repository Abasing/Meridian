// MERIDIAN - sim/airTraffic.ts
// Civilian air traffic (spec §4 "Civilian aircraft where appropriate"): a few
// AI planes that live on the airfield network — takeoff roll, climb-out,
// cross-country cruise with banked turns, aligned final approach, landing
// rollout, and a pause on the apron before departing again. Pure sim (no
// three.js/DOM/physics); the game layer renders active() and may pass a
// groundY hook so cruise altitude clears the mountains.

import { Rng, clamp, wrapAnglePi } from './math';
import { AIRFIELDS } from './worldgen';

// ---------------------------------------------------------------- tuning

export const AIR_TRAFFIC_CAP = 3;
export const AT_CRUISE_AGL = 260;        // m above ground during cruise
export const AT_CLIMB_RATE = 4.5;        // m/s vertical during climb
export const AT_APPROACH_DIST_M = 2400;  // start the final approach here
export const AT_GLIDE_ANGLE = 3.2;       // degrees
export const AT_TURN_RATE = 0.10;        // rad/s max heading change
export const AT_BANK_GAIN = 3.4;         // bank deg per (rad/s) of turn
export const AT_PARK_S = [22, 44];       // apron pause before the next leg

const KIND_SPEC = {
  puddle:   { cruise: 58, vr: 27,  accel: 2.6, decel: 3.2, lenM: 9 },
  freighter: { cruise: 74, vr: 34, accel: 2.1, decel: 3.0, lenM: 15 },
} as const;

export type AtKind = keyof typeof KIND_SPEC;
export type AtState = 'roll' | 'climb' | 'cruise' | 'approach' | 'rollout' | 'parked';

export interface AmbientAircraft {
  id: number;
  kind: AtKind;
  state: AtState;
  x: number; y: number; z: number;
  vx: number; vz: number;
  /** nose direction (renderer rotation.y convention: atan2(vx, vz)) */
  yaw: number;
  pitch: number;   // rad, + = nose up
  bank: number;    // rad, + = right wing down
  speedMs: number;
  propPhase: number;
  airfieldIdx: number;
  destIdx: number;
}

export interface AirTrafficHooks {
  groundY: (x: number, z: number) => number;
}

interface Plane extends AmbientAircraft {
  targetSpeed: number;
  parkTimer: number;
  viaX: number; viaZ: number;
  useVia: boolean;
  finalYaw: number;
  /** cruise altitude (ASL) for the current leg */
  cruiseY: number;
}

/** Runway direction in world xz (matches props.ts hangar offset convention). */
export function runwayDir(idx: number): { dx: number; dz: number } {
  const af = AIRFIELDS[idx];
  return { dx: Math.cos(af.heading), dz: Math.sin(af.heading) };
}

export class AirTrafficSystem {
  private planes: Plane[] = [];
  private rng: Rng;
  private nextId = 1;
  private spawnTimer = 0;

  constructor(seed: number | bigint = 0x7a1e5eedn, private hooks?: AirTrafficHooks) {
    this.rng = new Rng(seed);
  }

  active(): readonly AmbientAircraft[] { return this.planes; }

  update(dtS: number): void {
    // staggered spawn so the sky isn't empty at boot but never identical
    this.spawnTimer -= dtS;
    if (this.planes.length < AIR_TRAFFIC_CAP && this.spawnTimer <= 0) {
      this.spawnTimer = 9 + this.rng.range(0, 14);
      this.spawnPlane();
    }
    for (const p of this.planes) this.stepPlane(p, dtS);
  }

  private spawnPlane(): void {
    const idx = this.rng.rangeInt(0, AIRFIELDS.length - 1);
    const kind: AtKind = this.rng.chance(0.65) ? 'puddle' : 'freighter';
    const af = AIRFIELDS[idx];
    const dir = runwayDir(idx);
    const spawnGround = this.hooks ? this.hooks.groundY(af.center.x, af.center.y) : 0;
    const p: Plane = {
      id: this.nextId++,
      kind,
      state: 'roll',
      x: af.center.x - dir.dx * af.lengthM * 0.4,
      z: af.center.y - dir.dz * af.lengthM * 0.4,
      y: spawnGround,
      vx: 0, vz: 0,
      yaw: Math.atan2(dir.dx, dir.dz),
      pitch: 0, bank: 0,
      speedMs: 0,
      propPhase: this.rng.range(0, Math.PI * 2),
      airfieldIdx: idx,
      destIdx: this.pickDest(idx),
      targetSpeed: 0,
      parkTimer: 0,
      viaX: 0, viaZ: 0,
      useVia: this.rng.chance(0.6),
      finalYaw: 0,
      cruiseY: spawnGround + AT_CRUISE_AGL,
    };
    // midpoint waypoint offset perpendicular to the departure leg
    if (p.useVia) {
      const side = this.rng.chance(0.5) ? 1 : -1;
      const mx = (af.center.x + AIRFIELDS[p.destIdx].center.x) / 2;
      const mz = (af.center.y + AIRFIELDS[p.destIdx].center.y) / 2;
      const nx = -dir.dz * side, nz = dir.dx * side;
      const off = this.rng.range(300, 900);
      p.viaX = mx + nx * off;
      p.viaZ = mz + nz * off;
    }
    this.planes.push(p);
  }

  private pickDest(from: number): number {
    let d = this.rng.rangeInt(0, AIRFIELDS.length - 1);
    if (d === from) d = (d + 1) % AIRFIELDS.length;
    return d;
  }

  private stepPlane(p: Plane, dtS: number): void {
    const spec = KIND_SPEC[p.kind];
    p.propPhase += dtS * (p.speedMs > 1 ? 42 : 0);

    switch (p.state) {
      case 'roll': {
        const dir = runwayDir(p.airfieldIdx);
        p.targetSpeed = spec.vr * 1.12;
        this.accelerate(p, spec.accel, dtS);
        p.x += dir.dx * p.speedMs * dtS;
        p.z += dir.dz * p.speedMs * dtS;
        p.y = this.groundAt(p.x, p.z);
        if (p.speedMs >= spec.vr) p.state = 'climb';
        break;
      }
      case 'climb': {
        p.targetSpeed = spec.cruise;
        this.accelerate(p, spec.accel, dtS);
        this.moveForward(p, dtS);
        const climbY = Math.min(p.cruiseY, p.y + AT_CLIMB_RATE * dtS);
        if (climbY >= p.cruiseY - 0.5) { p.y = p.cruiseY; p.state = 'cruise'; this.alignYawToTarget(p); }
        else p.y = climbY;
        // terrain floor: never sink into rising ground during the climb-out
        const floor = this.groundAt(p.x, p.z) + 6;
        if (p.y < floor) p.y = floor;
        p.pitch = clamp(AT_CLIMB_RATE / Math.max(p.speedMs, 10), 0, 0.16);
        break;
      }
      case 'cruise': {
        p.targetSpeed = spec.cruise;
        this.accelerate(p, 1.4, dtS);
        const tgt = this.currentTarget(p);
        this.turnToward(p, tgt.x, tgt.z, dtS);
        this.moveForward(p, dtS);
        const gy = this.groundAt(p.x, p.z);
        const wantY = Math.max(p.cruiseY, gy + AT_CRUISE_AGL * 0.75);
        p.y += clamp(wantY - p.y, -3 * dtS, 3.2 * dtS);
        p.pitch = clamp((wantY - p.y) * 0.05, -0.06, 0.06);
        // destination reached → begin approach
        const dest = AIRFIELDS[p.destIdx];
        const dDest = Math.hypot(dest.center.x - p.x, dest.center.y - p.z);
        if (dDest < AT_APPROACH_DIST_M) {
          p.state = 'approach';
          const dir = runwayDir(p.destIdx);
          // land INTO the runway direction that best matches our approach
          const brg = Math.atan2(p.vx || 0.01, p.vz || 0.01);
          const along = Math.atan2(dir.dx, dir.dz);
          p.finalYaw = Math.abs(wrapAnglePi(brg - along)) < Math.PI / 2 ? along : along + Math.PI;
        }
        break;
      }
      case 'approach': {
        const dest = AIRFIELDS[p.destIdx];
        // aim for the threshold: start of the runway in the landing direction
        const fx = Math.sin(p.finalYaw), fz = Math.cos(p.finalYaw);
        const thrX = dest.center.x - fx * (dest.lengthM / 2);
        const thrZ = dest.center.y - fz * (dest.lengthM / 2);
        this.turnToward(p, thrX, thrZ, dtS, AT_TURN_RATE * 0.6);
        p.targetSpeed = spec.vr * 1.25;
        this.accelerate(p, -1.0, dtS);
        this.moveForward(p, dtS);
        // glide slope to the threshold
        const dThr = Math.hypot(thrX - p.x, thrZ - p.z);
        const glideY = this.groundAt(thrX, thrZ) + Math.tan(AT_GLIDE_ANGLE * Math.PI / 180) * dThr;
        p.y += clamp(glideY - p.y, -2.6 * dtS, 1.5 * dtS);
        p.pitch = clamp((glideY - p.y) * 0.03, -0.1, 0.05);
        const gy = this.groundAt(p.x, p.z);
        if (dThr < dest.lengthM * 0.55 || p.y <= gy + 1.2) {
          p.state = 'rollout';
          p.y = gy;
          p.airfieldIdx = p.destIdx;
        }
        break;
      }
      case 'rollout': {
        const dir = runwayDir(p.airfieldIdx);
        p.vx = dir.dx; p.vz = dir.dz;
        this.accelerate(p, -spec.decel, dtS);
        p.x += dir.dx * p.speedMs * dtS;
        p.z += dir.dz * p.speedMs * dtS;
        p.y = this.groundAt(p.x, p.z);
        p.pitch = 0;
        if (p.speedMs <= 0.5) {
          p.speedMs = 0;
          p.state = 'parked';
          p.parkTimer = this.rng.range(AT_PARK_S[0], AT_PARK_S[1]);
        }
        break;
      }
      case 'parked': {
        p.parkTimer -= dtS;
        if (p.parkTimer <= 0) {
          // pick a new destination and line up for departure
          p.destIdx = this.pickDest(p.airfieldIdx);
          const dir = runwayDir(p.airfieldIdx);
          p.vx = dir.dx; p.vz = dir.dz;
          p.yaw = Math.atan2(dir.dx, dir.dz);
          p.useVia = this.rng.chance(0.6);
          if (p.useVia) {
            const af = AIRFIELDS[p.airfieldIdx];
            const dd = AIRFIELDS[p.destIdx];
            const side = this.rng.chance(0.5) ? 1 : -1;
            const mx = (af.center.x + dd.center.x) / 2;
            const mz = (af.center.y + dd.center.y) / 2;
            const off = this.rng.range(300, 900);
            p.viaX = mx - dir.dz * side * off;
            p.viaZ = mz + dir.dx * side * off;
          }
          p.state = 'roll';
          // re-plan cruise altitude for the new leg from the local ground
          p.cruiseY = this.groundAt(p.x, p.z) + AT_CRUISE_AGL;
        }
        break;
      }
    }
  }

  private currentTarget(p: Plane): { x: number; z: number } {
    if (p.useVia) {
      const d = Math.hypot(p.viaX - p.x, p.viaZ - p.z);
      if (d < 400) p.useVia = false;
      else return { x: p.viaX, z: p.viaZ };
    }
    const af = AIRFIELDS[p.destIdx];
    return { x: af.center.x, z: af.center.y };
  }

  private alignYawToTarget(p: Plane): void {
    const tgt = this.currentTarget(p);
    const want = Math.atan2(tgt.x - p.x, tgt.z - p.z);
    p.yaw = want;
    p.vx = Math.sin(p.yaw); p.vz = Math.cos(p.yaw);
  }

  private turnToward(p: Plane, tx: number, tz: number, dtS: number, rate = AT_TURN_RATE): void {
    const want = Math.atan2(tx - p.x, tz - p.z);
    const err = wrapAnglePi(want - p.yaw);
    const turn = clamp(err, -rate * dtS, rate * dtS);
    const prev = p.yaw;
    p.yaw = wrapAnglePi(p.yaw + turn);
    const applied = wrapAnglePi(p.yaw - prev) / Math.max(dtS, 1e-4);
    p.bank = clamp(applied * AT_BANK_GAIN * 0.01, -0.32, 0.32);
    p.vx = Math.sin(p.yaw); p.vz = Math.cos(p.yaw);
  }

  private moveForward(p: Plane, dtS: number): void {
    p.x += p.vx * p.speedMs * dtS;
    p.z += p.vz * p.speedMs * dtS;
  }

  private accelerate(p: Plane, accel: number, dtS: number): void {
    if (accel >= 0) p.speedMs = Math.min(p.targetSpeed, p.speedMs + accel * dtS);
    else p.speedMs = Math.max(0, p.speedMs + accel * dtS);
  }

  private groundAt(x: number, z: number): number {
    return this.hooks ? this.hooks.groundY(x, z) : 0;
  }
}
