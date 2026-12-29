import { describe, it, expect } from 'vitest';
import {
  DriftSession, grade, evaluateDriftEvent, DRIFT_GRADE_THRESHOLDS,
  type DriftSample,
} from '../src/sim/drift';

const DT = 1 / 60;

const slide = { speedKmh: 70, slipAngleDeg: 40 };                 // 56 pts/s on asphalt
const straight = { speedKmh: 80, slipAngleDeg: 0 };
const snowy = { speedKmh: 70, slipAngleDeg: 40, surfaceGrip: 0.35 };

function steps(s: DriftSession, n: number, sample: DriftSample, dt = DT): void {
  for (let i = 0; i < n; i++) s.step(dt, sample);
}

describe('DriftSession', () => {
  it('straight driving at speed never scores', () => {
    const s = new DriftSession();
    steps(s, 300, { speedKmh: 80, slipAngleDeg: 0 }); // 5s at 80 km/h, no slip
    expect(s.total).toBe(0);
    expect(s.pending).toBe(0);
    expect(s.active).toBe(false);
    expect(s.driftTimeS).toBe(0);
    expect(s.drifts).toBe(0);
    expect(s.forfeits).toBe(0);
  });

  it('sustained slide earns pending, banks cleanly, and grows the multiplier', () => {
    const s = new DriftSession();
    steps(s, 180, slide); // 3s at 40° / 70 km/h = 56 pts/s
    expect(s.active).toBe(true);
    expect(s.pending).toBeCloseTo(168, 0);
    expect(s.total).toBe(0); // nothing banked while the drift is live
    steps(s, 48, { speedKmh: 70, slipAngleDeg: 0 }); // straighten past the grace window
    expect(s.active).toBe(false);
    expect(s.pending).toBe(0);
    expect(s.total).toBe(185); // round(168 * 1.1)
    expect(s.bestDrift).toBe(185);
    expect(s.multiplier).toBeCloseTo(1.1, 5); // carried over: that's the chain
    expect(s.drifts).toBe(1);
    expect(s.driftTimeS).toBeCloseTo(3, 5);
  });

  it('grace window keeps a brief straightening alive, then cools down into a bank', () => {
    const s = new DriftSession();
    steps(s, 60, slide); // 1s
    steps(s, 24, straight); // 0.4s straight — inside the grace window
    expect(s.active).toBe(true);
    expect(s.total).toBe(0); // not banked yet
    expect(s.pending).toBeCloseTo(56, 0);
    expect(s.driftTimeS).toBeCloseTo(1, 5); // grace time is not drift time
    steps(s, 60, slide); // resume within the window
    expect(s.pending).toBeCloseTo(112, 0);
    expect(s.multiplier).toBeCloseTo(1, 5); // 2s total: no multiplier step yet
    steps(s, 48, straight); // 0.8s straight — grace expires
    expect(s.total).toBe(112);
    expect(s.active).toBe(false);
  });

  it('spin-out forfeits pending and resets the multiplier', () => {
    const s = new DriftSession();
    steps(s, 240, slide); // 4s: multiplier grew to 1.1
    expect(s.multiplier).toBeCloseTo(1.1, 5);
    expect(s.pending).toBeGreaterThan(0);
    s.step(DT, { speedKmh: 70, slipAngleDeg: 140 }); // past the spin threshold
    expect(s.pending).toBe(0);
    expect(s.multiplier).toBe(1);
    expect(s.total).toBe(0);
    expect(s.active).toBe(false);
    expect(s.forfeits).toBe(1);
  });

  it('crash forfeits pending', () => {
    const s = new DriftSession();
    steps(s, 120, slide); // 2s
    expect(s.pending).toBeCloseTo(112, 0);
    s.step(DT, { speedKmh: 60, slipAngleDeg: 30, crashed: true });
    expect(s.pending).toBe(0);
    expect(s.total).toBe(0);
    expect(s.active).toBe(false);
    expect(s.forfeits).toBe(1);
  });

  it('low grip earns less than asphalt at the same angle and speed', () => {
    const snow = new DriftSession();
    steps(snow, 180, snowy); // grip 0.35 > 0.3, so it still scores
    const asphalt = new DriftSession();
    steps(asphalt, 180, slide);
    expect(snow.active).toBe(true);
    expect(snow.pending).toBeGreaterThan(0);
    expect(snow.pending).toBeLessThan(asphalt.pending);
    expect(snow.pending).toBeCloseTo(asphalt.pending * 0.35, 0);
  });

  it('multiplier caps at 5', () => {
    const s = new DriftSession();
    for (let i = 0; i < 240; i++) s.step(0.5, slide); // 120s of sustained drifting
    expect(s.multiplier).toBe(5);
    expect(s.active).toBe(true);
    for (let i = 0; i < 40; i++) s.step(0.5, slide); // 20s more: stays capped
    expect(s.multiplier).toBe(5);
  });

  it('finish banks the in-flight drift and reports session totals', () => {
    const s = new DriftSession();
    steps(s, 120, slide); // 2s, still mid-drift
    const r = s.finish();
    expect(r.total).toBe(112);
    expect(r.bestDrift).toBe(112);
    expect(r.driftTimeS).toBeCloseTo(2, 5);
    const again = s.finish(); // idempotent
    expect(again.total).toBe(112);
    expect(again.bestDrift).toBe(112);
  });
});

describe('grade', () => {
  it('grade thresholds are monotonic (S > A > B > C > D)', () => {
    const t = DRIFT_GRADE_THRESHOLDS;
    expect(t.S).toBeGreaterThan(t.A);
    expect(t.A).toBeGreaterThan(t.B);
    expect(t.B).toBeGreaterThan(t.C);
    expect(t.C).toBeGreaterThan(t.D);
    expect(grade(0)).toBe('D');
    expect(grade(t.C - 1)).toBe('D');
    expect(grade(t.C)).toBe('C');
    expect(grade(t.B)).toBe('B');
    expect(grade(t.A)).toBe('A');
    expect(grade(t.S)).toBe('S');
    // sweeping the score upward, the grade never goes backwards
    let prev = t.D;
    for (let score = 0; score <= t.S + 1000; score += 137) {
      const g = grade(score);
      expect(DRIFT_GRADE_THRESHOLDS[g]).toBeGreaterThanOrEqual(prev);
      prev = DRIFT_GRADE_THRESHOLDS[g];
    }
  });
});

describe('evaluateDriftEvent', () => {
  it('passes on target and scales rewards with overshoot', () => {
    const def = { id: 'dock_drift', name: 'Dockside Drift', targetScore: 800, rewardTier: 2 as const };
    const a = new DriftSession();
    steps(a, 720, slide); // 12s: ~940 banked
    const ra = evaluateDriftEvent(a, def);
    expect(ra.passed).toBe(true);
    expect(ra.credits).toBeGreaterThan(0);
    expect(ra.xp).toBeGreaterThan(0);
    const b = new DriftSession();
    steps(b, 1440, slide); // 24s: deep past the target
    const rb = evaluateDriftEvent(b, def);
    expect(rb.passed).toBe(true);
    expect(rb.credits).toBeGreaterThan(ra.credits);
    expect(rb.xp).toBeGreaterThanOrEqual(ra.xp);
    // a fresh session with nothing scored fails and pays nothing
    const rf = evaluateDriftEvent(new DriftSession(), def);
    expect(rf.passed).toBe(false);
    expect(rf.credits).toBe(0);
    expect(rf.xp).toBe(0);
  });
});

describe('determinism', () => {
  it('same input sequence produces identical totals', () => {
    // one fixed-timestep script mixing drift, grace, spin-out, crash and snow
    const script: Array<{ n: number; sample: DriftSample }> = [
      { n: 120, sample: slide },
      { n: 30, sample: straight },   // 0.5s straight: inside the grace window
      { n: 120, sample: slide },
      { n: 1, sample: { speedKmh: 70, slipAngleDeg: 150 } },  // spin-out
      { n: 120, sample: slide },
      { n: 1, sample: { speedKmh: 60, slipAngleDeg: 30, crashed: true } },
      { n: 90, sample: slide },
      { n: 120, sample: snowy },
      { n: 48, sample: straight },   // cool down into a final bank
    ];
    const run = () => {
      const s = new DriftSession();
      for (const ph of script) steps(s, ph.n, ph.sample);
      return { s, r: s.finish() };
    };
    const A = run(), B = run();
    expect(B.s.total).toBe(A.s.total);
    expect(B.s.pending).toBe(A.s.pending);
    expect(B.s.multiplier).toBe(A.s.multiplier);
    expect(B.s.bestDrift).toBe(A.s.bestDrift);
    expect(B.s.driftTimeS).toBe(A.s.driftTimeS);
    expect(B.s.drifts).toBe(A.s.drifts);
    expect(B.s.forfeits).toBe(A.s.forfeits);
    expect(B.s.active).toBe(A.s.active);
    expect(B.r.total).toBe(A.r.total);
  });
});
