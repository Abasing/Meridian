// MERIDIAN - sim/formation.ts
// Formation flight (spec §3B "Formation challenges against offline AI"): an
// AI leader flies a waypoint course; the player scores by holding formation —
// staying inside the band around the leader — while the leader runs the
// course. Pure sim; the game layer builds the path (from the gate-course
// route) and renders the leader.

import { clamp, wrapAnglePi } from './math';

// ---------------------------------------------------------------- tuning

export const FORMATION_NEAR_M = 14;   // inside this = full score
export const FORMATION_FAR_M = 55;    // outside this = out of formation
export const FORMATION_GRACE_S = 5;   // out-of-band seconds before the streak resets
export const FORMATION_BASE_RATE = 60;   // pts/s inside the near band
export const FORMATION_PROX_RATE = 45;   // extra pts/s scaled by proximity
export const FORMATION_STREAK_STEP = 0.25; // multiplier gain per 5 s in-band
export const FORMATION_STREAK_MAX = 4;

export interface LeaderPose {
  x: number; y: number; z: number;
  yaw: number; pitch: number; bank: number;
}

export interface FormationPathPoint { x: number; y: number; z: number }

/** AI leader: flies the path at constant speed, banking into turns. */
export class FormationLeader {
  private seg = 0;          // current segment index
  private segT = 0;         // meters traveled into the current segment
  private yaw = 0;
  private bank = 0;
  readonly pose: LeaderPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0 };
  private segLen: number[] = [];
  private totalLen = 0;
  done = false;

  constructor(private path: FormationPathPoint[], private speedMs = 88) {
    if (path.length < 2) throw new Error('formation leader path needs >= 2 points');
    for (let i = 0; i < path.length - 1; i++) {
      const l = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z);
      this.segLen.push(l);
      this.totalLen += l;
    }
    this.pose.x = path[0].x; this.pose.y = path[0].y; this.pose.z = path[0].z;
    this.updateYaw();
  }

  private updateYaw(): void {
    const a = this.path[this.seg], b = this.path[Math.min(this.seg + 1, this.path.length - 1)];
    this.yaw = Math.atan2(b.x - a.x, b.z - a.z);
  }

  update(dtS: number): void {
    if (this.done) return;
    this.segT += this.speedMs * dtS;
    while (this.segT > this.segLen[this.seg]) {
      this.segT -= this.segLen[this.seg];
      this.seg++;
      if (this.seg >= this.segLen.length) { this.seg = this.segLen.length - 1; this.segT = this.segLen[this.seg]; this.done = true; break; }
      this.updateYaw();
    }
    const a = this.path[this.seg], b = this.path[Math.min(this.seg + 1, this.path.length - 1)];
    const t = this.segLen[this.seg] > 1e-6 ? this.segT / this.segLen[this.seg] : 1;
    this.pose.x = a.x + (b.x - a.x) * t;
    this.pose.z = a.z + (b.z - a.z) * t;
    this.pose.y = a.y + (b.y - a.y) * t;
    // bank into heading changes; pitch tracks climb angle
    const prevYaw = this.pose.yaw;
    this.pose.yaw = this.yaw;
    const turnRate = wrapAnglePi(this.yaw - prevYaw) / Math.max(dtS, 1e-4);
    this.bank = clamp(this.bank + turnRate * 1.1 * dtS - this.bank * 1.4 * dtS, -0.42, 0.42);
    const dy = (b.y - a.y) * (this.speedMs / Math.max(this.segLen[this.seg], 1e-6));
    this.pose.pitch = clamp(Math.atan2(dy, this.speedMs), -0.25, 0.25);
  }
}

export type FormationGrade = 'D' | 'C' | 'B' | 'A' | 'S';

export interface FormationTick {
  score: number;
  distM: number;
  inBand: boolean;
  streak: number;
  timeLeftS: number;
  done: boolean;
}

export class FormationSession {
  private score = 0;
  private streak = 1;
  private inBandS = 0;
  private outS = 0;
  private timeLeft = 0;
  private running = false;

  begin(durationS: number): void {
    this.score = 0;
    this.streak = 1;
    this.inBandS = 0;
    this.outS = 0;
    this.timeLeft = durationS;
    this.running = true;
  }

  get active(): boolean { return this.running; }
  get elapsedScore(): number { return this.score; }

  update(dtS: number, px: number, py: number, pz: number, leader: LeaderPose): FormationTick {
    if (!this.running) {
      return { score: this.score, distM: Infinity, inBand: false, streak: this.streak, timeLeftS: 0, done: true };
    }
    this.timeLeft = Math.max(0, this.timeLeft - dtS);
    const d = Math.hypot(px - leader.x, py - leader.y, pz - leader.z);
    const inBand = d >= FORMATION_NEAR_M && d <= FORMATION_FAR_M;

    if (inBand) {
      this.outS = 0;
      this.inBandS += dtS;
      const prox = 1 - clamp((d - FORMATION_NEAR_M) / (FORMATION_FAR_M - FORMATION_NEAR_M), 0, 1);
      this.score += (FORMATION_BASE_RATE + FORMATION_PROX_RATE * prox) * this.streak * dtS;
      if (this.inBandS > 5) {
        this.inBandS -= 5;
        this.streak = Math.min(FORMATION_STREAK_MAX, this.streak + FORMATION_STREAK_STEP);
      }
    } else {
      this.outS += dtS;
      if (this.outS > FORMATION_GRACE_S) {
        this.streak = 1;
        this.inBandS = 0;
        this.outS = 0;
      }
    }

    if (this.timeLeft <= 0) this.running = false;
    return {
      score: this.score,
      distM: d,
      inBand,
      streak: this.streak,
      timeLeftS: this.timeLeft,
      done: !this.running,
    };
  }

  grade(targetScore: number): FormationGrade {
    const r = targetScore > 0 ? this.score / targetScore : 1;
    if (r >= 1.4) return 'S';
    if (r >= 1.1) return 'A';
    if (r >= 0.85) return 'B';
    if (r >= 0.6) return 'C';
    return 'D';
  }
}

export function evaluateFormationEvent(session: FormationSession, targetScore: number): {
  passed: boolean; score: number; grade: FormationGrade;
} {
  const score = session.elapsedScore;
  const g = session.grade(targetScore);
  return { passed: score >= targetScore * 0.85, score, grade: g };
}
