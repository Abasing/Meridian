// MERIDIAN - sim/racing.ts
// Race sessions: checkpoints along a route, progress tracking, laps, AI
// opponents (racing-line followers with curvature-based speed profiles and
// light rubber-banding), positions, results. Pure sim — the game layer feeds
// the player car's world position each tick and renders the visuals.

import { Spline, clamp, lerp } from './math';
import type { EventDef } from './worldgen';

export interface Checkpoint {
  s: number;         // arc position along route
  x: number;
  z: number;
  radius: number;
}

export interface RacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  /** progress metric: laps * routeLength + s. */
  progress: number;
  lap: number;
  s: number;
  finished: boolean;
  finishTimeMs: number;
  /** AI control output (spline followers). */
  ai?: { laneOffset: number; targetSpeed: number; nextWaypoint: number };
}

export interface RaceOptions {
  event: EventDef;
  route: Spline;
  routeElev?: Float32Array;
  playerStartOffset?: number; // lateral lane offset for player
}

export type RacePhase = 'countdown' | 'running' | 'finished';

const CHECKPOINT_SPACING = 140; // meters

export class RaceSession {
  readonly event: EventDef;
  readonly route: Spline;
  readonly checkpoints: Checkpoint[];
  readonly racers: RacerState[] = [];
  phase: RacePhase = 'countdown';
  countdown = 3.999;
  elapsedMs = 0;
  totalLaps: number;
  nextCheckpointIdx = new Map<string, number>();

  private lapLength: number;

  constructor(opts: RaceOptions, _seed = 777) {
    this.event = opts.event;
    this.route = opts.route;
    this.totalLaps = opts.event.laps || 1;
    this.lapLength = this.route.length;

    // generate checkpoints along the route
    this.checkpoints = [];
    const spacing = opts.event.type === 'drag' ? 250 : CHECKPOINT_SPACING;
    for (let s = spacing; s < this.lapLength; s += spacing) {
      const p = this.route.pointAt(s);
      this.checkpoints.push({ s, x: p.x, z: p.y, radius: Math.max(14, opts.route.isClosedSpline ? 16 : 22) });
    }
    if (!opts.route.isClosedSpline) {
      const p = this.route.pointAt(this.lapLength);
      this.checkpoints.push({ s: this.lapLength, x: p.x, z: p.y, radius: 26 }); // finish gate
    }

    // grid: player + AI
    const player: RacerState = {
      id: 'player', name: 'You', isPlayer: true, progress: 0, lap: 1, s: 0,
      finished: false, finishTimeMs: 0,
    };
    this.racers.push(player);
    this.nextCheckpointIdx.set('player', 0);
    for (let i = 0; i < opts.event.aiCount; i++) {
      const lane = (i % 2 === 0 ? 1 : -1) * (1.6 + Math.floor(i / 2) * 1.4);
      this.racers.push({
        id: `ai_${i}`, name: AI_NAMES[i % AI_NAMES.length], isPlayer: false,
        progress: 0, lap: 1, s: 0, finished: false, finishTimeMs: 0,
        ai: { laneOffset: lane, targetSpeed: 0, nextWaypoint: 0 },
      });
      this.nextCheckpointIdx.set(`ai_${i}`, 0);
    }
  }

  get player(): RacerState { return this.racers[0]; }

  /** Player reports position each tick (also checks checkpoints + laps). */
  updatePlayer(x: number, z: number, dtMs: number): void {
    if (this.phase === 'countdown') {
      this.countdown -= dtMs / 1000;
      if (this.countdown <= 0) this.phase = 'running';
      return;
    }
    if (this.phase === 'finished') return;
    this.elapsedMs += dtMs;
    this.advance('player', x, z, dtMs);
  }

  private advance(id: string, x: number, z: number, _dtMs: number): void {
    const r = this.racers.find((rc) => rc.id === id)!;
    const { s } = this.route.nearestS({ x, y: z } as { x: number; y: number });
    // lap progress: unwrap s against previous (handle closed loops)
    const prevS = r.s;
    let ds = s - prevS;
    if (this.route.isClosedSpline) {
      if (ds < -this.lapLength / 2) ds += this.lapLength;
      if (ds > this.lapLength / 2) ds -= this.lapLength;
    }
    r.s = clamp(r.s + ds, 0, this.lapLength);
    const moved = Math.abs(ds) > 0.01;

    // checkpoint detection
    const cpIdx = this.nextCheckpointIdx.get(id) ?? 0;
    if (moved && cpIdx < this.checkpoints.length) {
      const cp = this.checkpoints[cpIdx];
      if (Math.hypot(cp.x - x, cp.z - z) < cp.radius) {
        this.nextCheckpointIdx.set(id, cpIdx + 1);
        if (cpIdx + 1 >= this.checkpoints.length) {
          // crossed all checkpoints: lap complete (or finish for point-to-point)
          r.lap += 1;
          this.nextCheckpointIdx.set(id, 0);
          if (r.lap > this.totalLaps && !r.finished) {
            r.finished = true;
            r.finishTimeMs = this.elapsedMs;
            if (r.isPlayer) this.finishRace();
          }
        }
      }
    }
    r.progress = (r.lap - 1) * this.lapLength + r.s;
  }

  /** AI opponents advance along the racing line. */
  stepAI(dtS: number): void {
    if (this.phase !== 'running') return;
    for (const r of this.racers) {
      if (!r.ai || r.finished) continue;
      const skill = 0.86 + (parseFloat(r.id.slice(3)) % 5) * 0.035;
      // curvature-based target speed at a lookahead point
      const lookahead = 18 + (r.ai.targetSpeed * 0.55);
      const sAhead = (r.s + lookahead) % this.lapLength;
      const k = Math.abs(this.route.curvatureAt(sAhead));
      const vmax = Math.sqrt(Math.max(0.5, 8.2 * skill) / Math.max(0.0004, k)); // mu*g/k
      // rubber-band: trailing AI get a nudge, leading get slowed slightly
      const playerProgress = this.player.progress;
      const gap = (r.progress - playerProgress) / this.lapLength;
      const band = clamp(1 - gap * 0.14, 0.88, 1.1);
      r.ai.targetSpeed = lerp(r.ai.targetSpeed, vmax * band, clamp(dtS * 2.2, 0, 1));
      r.s += r.ai.targetSpeed * dtS;
      if (r.s >= this.lapLength) {
        r.s -= this.lapLength;
        r.lap += 1;
        if (r.lap > this.totalLaps && !r.finished) {
          r.finished = true;
          r.finishTimeMs = this.elapsedMs;
        }
      }
      r.progress = (r.lap - 1) * this.lapLength + r.s;
    }
  }

  /** Position (1-based) of the player right now. */
  playerPosition(): number {
    let pos = 1;
    for (const r of this.racers) {
      if (!r.isPlayer && r.progress > this.player.progress) pos++;
    }
    return pos;
  }

  private finishRace(): void {
    this.phase = 'finished';
    // let AI cross shortly after for final standings
  }

  /** Final standings sorted by finish time then progress. */
  standings(): RacerState[] {
    return [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTimeMs - b.finishTimeMs;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
  }

  playerFinishPosition(): number {
    return this.standings().findIndex((r) => r.isPlayer) + 1;
  }

  /** AI world transform for rendering (pos along route + lane offset). */
  aiTransform(r: RacerState): { x: number; z: number; heading: number } | null {
    if (!r.ai) return null;
    const s = clamp(r.s, 0, this.lapLength);
    const p = this.route.pointAt(s);
    const n = this.route.normalAt(s);
    const h = this.route.headingAt(s);
    return { x: p.x + n.x * r.ai.laneOffset, z: p.y + n.y * r.ai.laneOffset, heading: h };
  }
}

const AI_NAMES = ['M. Ferro', 'K. Talv', 'R. Okonkwo', 'S. Ito', 'D. Marek', 'L. Baird', 'J. Voss'];

/** Curvature-based speed profile helper (used by tuning preview + HUD hints). */
export function racingLineSpeed(route: Spline, s: number, mu = 1.0): number {
  const k = Math.abs(route.curvatureAt(s));
  return Math.sqrt((mu * 9.81) / Math.max(0.0004, k));
}
