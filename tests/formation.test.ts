// Formation flight: leader pathing, band scoring, streak, grades.
import { describe, it, expect } from 'vitest';
import {
  FormationLeader, FormationSession, evaluateFormationEvent,
  FORMATION_NEAR_M, FORMATION_FAR_M, FORMATION_GRACE_S,
} from '../src/sim/formation';

function straightPath(n = 6, dx = 500, dy = 0): { x: number; y: number; z: number }[] {
  const pts = [];
  for (let i = 0; i < n; i++) pts.push({ x: i * dx, y: dy, z: 0 });
  return pts;
}

describe('formation leader', () => {
  it('advances along the path at the configured speed', () => {
    const l = new FormationLeader(straightPath(5, 1000), 90);
    l.update(1.0);
    expect(l.pose.x).toBeCloseTo(90, 0);
    expect(l.done).toBe(false);
  });

  it('reaches the end and reports done', () => {
    const l = new FormationLeader(straightPath(3, 100), 50); // 200 m total
    for (let i = 0; i < 20; i++) l.update(1.0);
    expect(l.done).toBe(true);
    expect(l.pose.x).toBeGreaterThanOrEqual(200 - 1e-6);
  });

  it('yaws along the path direction', () => {
    const path = [
      { x: 0, y: 500, z: 0 }, { x: 1000, y: 500, z: 0 }, // +x leg
      { x: 1000, y: 500, z: 1000 },                       // +z leg
    ];
    const l = new FormationLeader(path, 100);
    l.update(0.5);
    expect(Math.sin(l.pose.yaw)).toBeGreaterThan(0.99); // yaw=atan2(dx,dz): +x → sin≈1
    for (let i = 0; i < 40; i++) l.update(0.5);
    expect(Math.cos(l.pose.yaw)).toBeGreaterThan(0.99); // +z leg → cos≈1
  });
});

describe('formation session scoring', () => {
  it('scores nothing when out of the band', () => {
    const s = new FormationSession();
    s.begin(60);
    const leader = { x: 0, y: 500, z: 0, yaw: 0, pitch: 0, bank: 0 };
    const t = s.update(1.0, 5000, 500, 5000, leader);
    expect(t.score).toBe(0);
    expect(t.inBand).toBe(false);
  });

  it('accumulates score inside the band, faster when closer', () => {
    const s = new FormationSession();
    s.begin(60);
    const leader = { x: 0, y: 500, z: 0, yaw: 0, pitch: 0, bank: 0 };
    const close = s.update(1.0, FORMATION_NEAR_M, 500, 0, leader);
    const far = new FormationSession();
    far.begin(60);
    const t2 = far.update(1.0, FORMATION_FAR_M, 500, 0, leader);
    expect(close.score).toBeGreaterThan(0);
    expect(close.score).toBeGreaterThan(t2.score);
  });

  it('builds and resets the streak multiplier', () => {
    const s = new FormationSession();
    s.begin(120);
    const leader = { x: 0, y: 500, z: 0, yaw: 0, pitch: 0, bank: 0 };
    const inBandX = FORMATION_NEAR_M + 2; // band starts AT the near edge
    for (let i = 0; i < 12; i++) s.update(0.5, inBandX, 500, 0, leader); // 6s in-band
    expect(s.update(0.016, inBandX, 500, 0, leader).streak).toBeGreaterThan(1);
    // fall out past the grace window
    for (let i = 0; i < FORMATION_GRACE_S + 1; i++) s.update(1.0, 500, 500, 500, leader);
    expect(s.update(0.016, inBandX, 500, 0, leader).streak).toBe(1);
  });

  it('ends when the duration expires', () => {
    const s = new FormationSession();
    s.begin(5);
    const leader = { x: 0, y: 500, z: 0, yaw: 0, pitch: 0, bank: 0 };
    let last;
    for (let i = 0; i < 10; i++) last = s.update(1.0, 5, 500, 0, leader);
    expect(last!.done).toBe(true);
    expect(last!.timeLeftS).toBe(0);
  });

  it('grades by score ratio', () => {
    const s = new FormationSession();
    s.begin(60);
    const leader = { x: 0, y: 500, z: 0, yaw: 0, pitch: 0, bank: 0 };
    // sit dead-center of the band with max streak for the full duration
    for (let i = 0; i < 600; i++) s.update(0.1, FORMATION_NEAR_M + 1, 500, 0, leader);
    const grade = s.grade(3000);
    expect(['A', 'S', 'B']).toContain(grade);
    const ev = evaluateFormationEvent(s, 3000);
    expect(ev.passed).toBe(true);
    expect(ev.score).toBeGreaterThan(0);
  });
});
