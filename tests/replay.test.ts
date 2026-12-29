// MERIDIAN - tests/replay.test.ts
import { describe, expect, it } from 'vitest';
import { ReplayPlayer, ReplayRecorder, type ReplayFrame } from '../src/sim/replay';

function frame(tMs: number, x: number, qw = 1, qy = 0): ReplayFrame {
  return { tMs, x, y: 0, z: 0, qx: 0, qy, qz: 0, qw };
}

describe('ReplayRecorder', () => {
  it('records and reports span', () => {
    const r = new ReplayRecorder(60000);
    for (let t = 0; t <= 1000; t += 100) r.record(frame(t, t / 100));
    expect(r.count).toBe(11);
    expect(r.spanMs).toBe(1000);
  });

  it('evicts frames older than the window', () => {
    const r = new ReplayRecorder(5000);
    for (let t = 0; t <= 10000; t += 500) r.record(frame(t, 0));
    expect(r.spanMs).toBeLessThanOrEqual(5000);
    expect(r.snapshot()[0].tMs).toBeGreaterThanOrEqual(5000);
  });

  it('clear() empties the buffer', () => {
    const r = new ReplayRecorder(60000);
    r.record(frame(0, 0));
    r.record(frame(100, 1));
    r.clear();
    expect(r.count).toBe(0);
    expect(r.spanMs).toBe(0);
  });

  it('snapshot is an independent copy', () => {
    const r = new ReplayRecorder(60000);
    r.record(frame(0, 1));
    const snap = r.snapshot();
    r.record(frame(100, 2));
    expect(snap.length).toBe(1);
    expect(r.count).toBe(2);
  });
});

describe('ReplayPlayer', () => {
  it('interpolates positions between frames', () => {
    const p = new ReplayPlayer([frame(0, 0), frame(1000, 100)]);
    const mid = p.update(500);
    expect(mid.pose.x).toBeCloseTo(50, 6);
    expect(mid.progress).toBeCloseTo(0.5, 6);
    expect(mid.done).toBe(false);
  });

  it('nlerp halfway between identity and 90° yaw lands near 45°', () => {
    const half = Math.SQRT1_2;
    const p = new ReplayPlayer([frame(0, 0, 1, 0), frame(1000, 0, half, half)]);
    const mid = p.update(500);
    // 45° yaw around Y: qy = sin(22.5°) ≈ 0.3827, qw = cos(22.5°) ≈ 0.9239
    expect(mid.pose.qy).toBeCloseTo(Math.sin(Math.PI / 8), 3);
    expect(mid.pose.qw).toBeCloseTo(Math.cos(Math.PI / 8), 3);
  });

  it('reaches done at the duration and clamps the pose to the last frame', () => {
    const p = new ReplayPlayer([frame(0, 0), frame(2000, 42)]);
    p.update(2500);
    const end = p.update(100);
    expect(end.done).toBe(true);
    expect(end.pose.x).toBeCloseTo(42, 6);
    expect(end.progress).toBe(1);
  });

  it('same frames + same dt sequence produce identical playback (determinism)', () => {
    const frames = [frame(0, 0), frame(500, 25, 1, 0.1), frame(1200, 80, 0.9, 0.4), frame(2000, 130)];
    const run = () => {
      const p = new ReplayPlayer(frames);
      const out: number[] = [];
      for (let t = 0; t < 2000; t += 100) {
        const { pose } = p.update(100);
        out.push(pose.x, pose.qy);
      }
      return out;
    };
    expect(run()).toEqual(run());
  });

  it('rejects a single-frame recording', () => {
    expect(() => new ReplayPlayer([frame(0, 0)])).toThrow();
  });
});
