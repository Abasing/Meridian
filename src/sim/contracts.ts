// MERIDIAN - sim/contracts.ts
// Expedition contract sessions: delivery (cargo integrity matters),
// recovery (hook the wreck, deliver it home), photo (frame the shot).
// Pure state machine — the game layer feeds position/damage each tick.

import type { ContractDef } from './worldgen';
import { clamp } from './math';

export type ContractPhase = 'toPickup' | 'toDropoff' | 'photo' | 'done';

export interface ContractSession {
  def: ContractDef;
  phase: ContractPhase;
  /** distance driven with cargo (km) — wear applies double while hauling. */
  cargoKm: number;
  damagePenalty: number; // credits docked at delivery
  elapsedS: number;
  /** expedition contracts: current leg index into def.waypoints */
  legIdx: number;
}

export function startContract(def: ContractDef): ContractSession {
  return {
    def,
    phase: def.type === 'photo' ? 'photo' : 'toPickup',
    cargoKm: 0,
    damagePenalty: 0,
    elapsedS: 0,
    legIdx: 0,
  };
}

/** Current expedition leg target (def.to for single-stop contracts). */
function legTarget(s: ContractSession): { x: number; z: number } {
  const wps = s.def.waypoints;
  if (wps && s.legIdx < wps.length) return wps[s.legIdx];
  return { x: s.def.to.x, z: s.def.to.y };
}

/**
 * Per-frame update.
 * @returns 'arrived' when the player reached the current objective,
 *          'photo' when a photo contract is within framing range,
 *          null otherwise.
 */
export function tickContract(s: ContractSession, x: number, z: number, dtS: number,
  bodyCondition: number, speedKmh: number): 'arrived' | 'photo' | null {
  if (s.phase === 'done') return null;
  s.elapsedS += dtS;
  const d = s.def;

  if (s.phase === 'photo') {
    // photo eligible when inside framing range; the game layer completes it on P
    const dist = Math.hypot(x - d.to.x, z - d.to.y);
    return dist < 170 ? 'photo' : null;
  }

  if (s.phase === 'toPickup') {
    if (Math.hypot(x - d.from.x, z - d.from.y) < 12) {
      s.phase = 'toDropoff';
      // expeditions whose first waypoint IS the pickup advance immediately
      const wps = d.waypoints;
      if (wps && s.legIdx < wps.length && Math.hypot(d.from.x - wps[s.legIdx].x, d.from.y - wps[s.legIdx].z) < 1) {
        s.legIdx++;
      }
      return 'arrived';
    }
    return null;
  }

  // toDropoff — expedition contracts walk their waypoint legs in order
  s.cargoKm += speedKmh * dtS / 3600;
  // hauling a wreck/cargo is hard on the car; body damage below 0.5 docks pay
  if (bodyCondition < 0.5) s.damagePenalty += 4 * dtS;
  const tgt = legTarget(s);
  if (Math.hypot(x - tgt.x, z - tgt.z) < 14) {
    const wps = d.waypoints;
    if (wps && s.legIdx < wps.length - 1) {
      s.legIdx++;
      return 'arrived';
    }
    s.phase = 'done';
    return 'arrived';
  }
  return null;
}

/** Final payout: base pay minus damage penalty and cargo distance wear bonus. */
export function contractPayout(s: ContractSession): { credits: number; xp: number; penalized: boolean } {
  const base = s.def.pay;
  const penalty = Math.min(base * 0.5, Math.round(s.damagePenalty));
  const credits = base - penalty;
  return {
    credits,
    xp: Math.round(s.def.xp * clamp(credits / base, 0.5, 1)),
    penalized: penalty > 0,
  };
}

/** HUD guidance: current objective point (waypoint leg for expeditions). */
export function contractObjective(s: ContractSession): { x: number; z: number; label: string } {
  if (s.phase === 'toPickup') return { x: s.def.from.x, z: s.def.from.y, label: 'Pick up' };
  if (s.phase === 'toDropoff') {
    const wps = s.def.waypoints;
    if (wps && s.legIdx < wps.length) {
      return { x: wps[s.legIdx].x, z: wps[s.legIdx].z, label: `Expedition ${s.legIdx + 1}/${wps.length}` };
    }
    return { x: s.def.to.x, z: s.def.to.y, label: 'Deliver' };
  }
  return { x: s.def.to.x, z: s.def.to.y, label: 'Photograph' };
}
