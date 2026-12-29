// MERIDIAN - sim/flight.ts
// Air career challenges: gate courses (rings along a route at varying
// altitude) and precision landing scoring. Pure state machines.

import { Spline, clamp } from './math';

export interface FlightGate {
  x: number; y: number; z: number;
  radius: number;
  index: number;
}

export interface GateCourse {
  gates: FlightGate[];
  nextGate: number;
  elapsedS: number;
  finished: boolean;
  /** average gate clip speed bonus (m/s). */
  gateSpeeds: number[];
}

/** Build a gate course above a road spline: altitude follows terrain + profile. */
export function buildGateCourse(route: Spline, elev: Float32Array, gateCount: number,
  heightAboveGround: number, radius = 26): GateCourse {
  const gates: FlightGate[] = [];
  const len = route.length;
  for (let i = 1; i <= gateCount; i++) {
    const s = (i / (gateCount + 1)) * len;
    const p = route.pointAt(s);
    const spacing = len / Math.max(1, route.sampleCount - 1);
    const idx = clamp(Math.round(s / spacing), 0, elev.length - 1);
    // undulate gate altitude for variety
    const h = elev[idx] + heightAboveGround + Math.sin(i * 1.7) * 30;
    gates.push({ x: p.x, y: Math.max(elev[idx] + 22, h), z: p.y, radius, index: i - 1 });
  }
  return { gates, nextGate: 0, elapsedS: 0, finished: false, gateSpeeds: [] };
}

/**
 * Per-frame gate check.
 * @returns 'gate' when the next gate was cleared, 'finished' on the last one.
 */
export function tickGateCourse(c: GateCourse, x: number, y: number, z: number,
  speedMs: number, dtS: number): 'gate' | 'finished' | null {
  if (c.finished) return null;
  c.elapsedS += dtS;
  const g = c.gates[c.nextGate];
  if (!g) return null;
  const dist = Math.hypot(x - g.x, y - g.y, z - g.z);
  if (dist < g.radius) {
    c.gateSpeeds.push(speedMs);
    c.nextGate++;
    if (c.nextGate >= c.gates.length) {
      c.finished = true;
      return 'finished';
    }
    return 'gate';
  }
  return null;
}

/** Gate course score: time + smooth speed bonus. */
export function gateScore(c: GateCourse): number {
  const avgSpeed = c.gateSpeeds.length
    ? c.gateSpeeds.reduce((a, b) => a + b, 0) / c.gateSpeeds.length : 0;
  return Math.round(1200 + c.gates.length * 180 + avgSpeed * 8 - c.elapsedS * 4);
}

export interface LandingChallenge {
  x: number; z: number; radius: number;
  touchdownVsMs: number;
  centerDist: number;
  done: boolean;
}

export function makeLandingChallenge(airfield: { x: number; z: number }, radius = 60): LandingChallenge {
  return { x: airfield.x, z: airfield.z, radius, touchdownVsMs: 99, centerDist: 9999, done: false };
}

/** Record touchdown quality (call once when the aircraft first touches down). */
export function scoreLanding(l: LandingChallenge, vsMs: number, x: number, z: number): number {
  l.touchdownVsMs = vsMs;
  l.centerDist = Math.hypot(x - l.x, z - l.z);
  l.done = true;
  const zoneBonus = l.centerDist < l.radius ? 900 : l.centerDist < l.radius * 2 ? 300 : 0;
  const smoothBonus = vsMs < 1.0 ? 900 : vsMs < 2.0 ? 550 : vsMs < 3.5 ? 250 : 0;
  return zoneBonus + smoothBonus;
}
