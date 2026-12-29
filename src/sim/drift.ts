// MERIDIAN - sim/drift.ts
// Drift scoring for drift competitions and free-roam drift chains.
// A drift is live while the car carries real slip at speed on grippy enough
// surface; points accrue per second (angle x speed x grip), a chain multiplier
// grows the longer the drift is sustained, and a clean end banks pending
// points into the session total. A spin-out or crash forfeits the chain.
// Pure sim — the game layer feeds a telemetry sample each fixed tick and
// renders the visuals; no physics-engine or rendering knowledge in here.

import { clamp } from './math';

// ---------------------------------------------------------------- tuning

export const DRIFT_MIN_SPEED_KMH = 25;   // below this, sliding doesn't count
export const DRIFT_MIN_SLIP_DEG = 10;    // below this it's just cornering
export const DRIFT_SPINOUT_SLIP_DEG = 135; // beyond this the car has spun
export const DRIFT_MIN_GRIP = 0.3;       // ice/grass slides don't score
export const DRIFT_GRACE_S = 0.7;        // cool-down before a drift ends
export const DRIFT_SCORE_RATE = 0.02;    // pts/s = slip * speed * rate * grip
export const DRIFT_MULT_INTERVAL_S = 3;  // sustained seconds per multiplier step
export const DRIFT_MULT_STEP = 0.1;
export const DRIFT_MULT_CAP = 5.0;
const DRIFT_MULT_CAP_HUNDREDTHS = Math.round(DRIFT_MULT_CAP * 100); // exact cap for integer tracking

/** Telemetry sample the game layer feeds `DriftSession.step` each fixed tick. */
export interface DriftSample {
  speedKmh: number;
  /** angle between velocity direction and car heading; 0 = straight. */
  slipAngleDeg: number;
  /** 1.0 = dry asphalt; lower on snow/dirt/grass. */
  surfaceGrip?: number;
  /** hard impact this frame (caller-detected). Forfeits the chain. */
  crashed?: boolean;
}

/** Totals reported by `DriftSession.finish` and used for event scoring. */
export interface DriftResult {
  total: number;
  bestDrift: number;
  driftTimeS: number;
}

export interface DriftEventDef {
  id: string;
  name: string;
  /** banked session total required to pass. */
  targetScore: number;
  rewardTier: 1 | 2 | 3 | 4;
  /** soft time limit in seconds; the caller enforces it, this is informational. */
  timeLimitS?: number;
  description?: string;
}

export interface DriftEventResult {
  passed: boolean;
  credits: number;
  xp: number;
}

// ---------------------------------------------------------------- session

/**
 * Drift scoring session, stepped at a fixed timestep. Points accrue into
 * `pending` while a drift is live; a clean end banks `pending * multiplier`
 * into `total` (the multiplier carries over — that's the chain), while a
 * spin-out or crash forfeits pending and resets the multiplier. `active`
 * stays true through the grace cool-down and only flips false when the drift
 * actually banks or is forfeited.
 */
export class DriftSession {
  /** banked points (clean drift ends). */
  total = 0;
  /** unbanked points of the live drift. */
  pending = 0;
  /** chain multiplier: +0.1 per 3s of sustained drifting, capped, reset on forfeit. */
  get multiplier(): number { return this.multHundredths / 100; }
  /** best single bank. */
  bestDrift = 0;
  /** true while a drift is live (including its grace cool-down). */
  active = false;
  /** seconds spent actually drifting (grace cool-down doesn't count). */
  driftTimeS = 0;
  /** completed clean banks. */
  drifts = 0;
  /** drifts lost to spin-out or crash while a chain was live. */
  forfeits = 0;

  private graceS = 0;       // cool-down timer while below the thresholds
  private chainS = 0;       // sustained drift seconds in the current chain
  private nextMultAt = DRIFT_MULT_INTERVAL_S;
  private multHundredths = 100; // multiplier kept in hundredths: exact float math

  /** Feed one telemetry sample. dtS is the fixed timestep in seconds. */
  step(dtS: number, s: DriftSample): void {
    if (dtS <= 0) return;
    const slip = Math.abs(s.slipAngleDeg);
    const grip = s.surfaceGrip ?? 1;

    // spin-out or crash: the chain dies, nothing gets banked
    if (s.crashed || slip > DRIFT_SPINOUT_SLIP_DEG) {
      this.forfeit();
      return;
    }

    const drifting = s.speedKmh > DRIFT_MIN_SPEED_KMH
      && slip >= DRIFT_MIN_SLIP_DEG && slip <= DRIFT_SPINOUT_SLIP_DEG
      && grip > DRIFT_MIN_GRIP;

    if (drifting) {
      if (!this.active) this.active = true;
      this.graceS = 0;
      const rate = slip * s.speedKmh * DRIFT_SCORE_RATE * grip; // pts/s
      this.pending += rate * dtS;
      this.driftTimeS += dtS;
      this.chainS += dtS;
      // epsilon on the compare: fixed-timestep accumulation drifts a hair
      while (this.chainS >= this.nextMultAt - 1e-9) {
        this.multHundredths = Math.min(this.multHundredths + Math.round(DRIFT_MULT_STEP * 100), DRIFT_MULT_CAP_HUNDREDTHS);
        this.nextMultAt += DRIFT_MULT_INTERVAL_S;
      }
      return;
    }

    // below the thresholds: cool down before the drift ends and banks
    if (this.active) {
      this.graceS += dtS;
      if (this.graceS >= DRIFT_GRACE_S) this.endDrift();
    }
  }

  /** Finalize for scoring: banks any drift in flight (the run is over, there
   *  is nothing left to spin away) and reports the totals. Idempotent. */
  finish(): DriftResult {
    if (this.active || this.pending > 0) this.endDrift();
    return { total: this.total, bestDrift: this.bestDrift, driftTimeS: this.driftTimeS };
  }

  private endDrift(): void {
    this.bank();
    this.active = false;
    this.graceS = 0;
  }

  private bank(): number {
    if (this.pending <= 0) return 0;
    const banked = Math.round(this.pending * this.multiplier);
    this.total += banked;
    if (banked > this.bestDrift) this.bestDrift = banked;
    this.drifts++;
    this.pending = 0;
    return banked;
  }

  private forfeit(): void {
    if (this.active || this.pending > 0 || this.multiplier > 1) this.forfeits++;
    this.pending = 0;
    this.multHundredths = 100;
    this.chainS = 0;
    this.nextMultAt = DRIFT_MULT_INTERVAL_S;
    this.active = false;
    this.graceS = 0;
  }
}

// ---------------------------------------------------------------- scoring

export type DriftGrade = 'D' | 'C' | 'B' | 'A' | 'S';

/** Minimum banked total per grade (D is the floor). */
export const DRIFT_GRADE_THRESHOLDS: Record<DriftGrade, number> = {
  D: 0, C: 2000, B: 5000, A: 10000, S: 20000,
};

/** Competition grade for a banked session total. */
export function grade(total: number): DriftGrade {
  if (total >= DRIFT_GRADE_THRESHOLDS.S) return 'S';
  if (total >= DRIFT_GRADE_THRESHOLDS.A) return 'A';
  if (total >= DRIFT_GRADE_THRESHOLDS.B) return 'B';
  if (total >= DRIFT_GRADE_THRESHOLDS.C) return 'C';
  return 'D';
}

// tier bases mirror progression.ts's event tiers (eventPayout spirit)
const DRIFT_TIER_BASE: Record<number, number> = { 1: 900, 2: 2200, 3: 4200, 4: 7800 };
const DRIFT_TIER_XP: Record<number, number> = { 1: 120, 2: 260, 3: 480, 4: 900 };

/**
 * Score a drift event: passes when the banked session total reaches the
 * target. Rewards scale with how far past the target the run went (capped at
 * 2x); a passed run with no forfeited chains gets a 1.12x clean bonus, like
 * eventPayout's. Calls `finish()` on the session (banking any drift in
 * flight); deterministic.
 */
export function evaluateDriftEvent(session: DriftSession, def: DriftEventDef): DriftEventResult {
  const { total } = session.finish();
  const passed = total >= def.targetScore;
  const ratio = clamp(total / Math.max(1, def.targetScore), 0, 2); // overshoot factor
  const base = DRIFT_TIER_BASE[def.rewardTier] ?? DRIFT_TIER_BASE[1];
  const xpBase = DRIFT_TIER_XP[def.rewardTier] ?? DRIFT_TIER_XP[1];
  // failed runs pay a small consolation cut of what was actually scored
  let credits = Math.round(base * (passed ? 0.75 + 0.5 * Math.max(0, ratio - 1) : 0.2 * ratio));
  const xp = Math.round(xpBase * (passed ? clamp(0.6 + 0.4 * ratio, 0.6, 1.4) : 0.25 * ratio));
  if (passed && session.forfeits === 0) credits = Math.round(credits * 1.12); // clean run
  return { passed, credits, xp };
}
