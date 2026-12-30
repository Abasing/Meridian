// MERIDIAN - sim/replay.ts
// Ring-buffer pose recorder + interpolated playback for the replay camera.
// Engine-agnostic (no three import): poses are raw x/y/z + quaternion.
// Quaternion blending uses normalized lerp (nlerp) — neighboring frames are
// close, so nlerp is visually identical to slerp and cheaper/safer.

export interface ReplayFrame {
  tMs: number;
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
}

export interface ReplayPose {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
}

const FRAME_FLOATS = 8;

/** Rolling window of poses covering at most maxDurationMs. */
export class ReplayRecorder {
  private buf: number[] = []; // flat [t,x,y,z,qx,qy,qz,qw] * n
  private maxDurationMs: number;

  constructor(maxDurationMs = 60000) {
    this.maxDurationMs = maxDurationMs;
  }

  record(f: ReplayFrame): void {
    this.buf.push(f.tMs, f.x, f.y, f.z, f.qx, f.qy, f.qz, f.qw);
    // evict from the front while the window is too long
    const tNewest = f.tMs;
    while (this.buf.length > FRAME_FLOATS && tNewest - this.buf[0] > this.maxDurationMs) {
      this.buf.splice(0, FRAME_FLOATS);
    }
  }

  clear(): void {
    this.buf.length = 0;
  }

  get count(): number {
    return this.buf.length / FRAME_FLOATS;
  }

  get spanMs(): number {
    if (this.buf.length < FRAME_FLOATS * 2) return 0;
    return this.buf[this.buf.length - FRAME_FLOATS] - this.buf[0];
  }

  /** Snapshot for playback (copy — recording continues independently). */
  snapshot(): ReplayFrame[] {
    const out: ReplayFrame[] = [];
    for (let i = 0; i < this.buf.length; i += FRAME_FLOATS) {
      out.push({
        tMs: this.buf[i], x: this.buf[i + 1], y: this.buf[i + 2], z: this.buf[i + 3],
        qx: this.buf[i + 4], qy: this.buf[i + 5], qz: this.buf[i + 6], qw: this.buf[i + 7],
      });
    }
    return out;
  }
}

function nlerp(a: ReplayFrame, b: ReplayFrame, t: number, out: ReplayPose): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  // nlerp with shortest-path sign fix
  let dot = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw;
  const s = dot < 0 ? -1 : 1;
  out.qx = a.qx + (b.qx * s - a.qx) * t;
  out.qy = a.qy + (b.qy * s - a.qy) * t;
  out.qz = a.qz + (b.qz * s - a.qz) * t;
  out.qw = a.qw + (b.qw * s - a.qw) * t;
  const len = Math.hypot(out.qx, out.qy, out.qz, out.qw) || 1;
  out.qx /= len; out.qy /= len; out.qz /= len; out.qw /= len;
}

/** Plays a recorded snapshot back at its original pace. */
export class ReplayPlayer {
  private frames: ReplayFrame[];
  private tMs: number;
  readonly durationMs: number;
  private pose: ReplayPose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };

  constructor(frames: ReplayFrame[]) {
    if (frames.length < 2) throw new Error('replay needs at least 2 frames');
    this.frames = frames;
    this.tMs = 0;
    this.durationMs = frames[frames.length - 1].tMs - frames[0].tMs;
  }

  /** Advance playback; returns the interpolated pose (reused object). */
  update(dtMs: number): { pose: ReplayPose; progress: number; done: boolean } {
    this.tMs += dtMs;
    const done = this.tMs >= this.durationMs;
    if (done) this.tMs = this.durationMs;
    const target = this.tMs; // relative time
    const f = this.frames;
    // binary search for the bracketing pair
    let lo = 0, hi = f.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (f[mid].tMs - f[0].tMs <= target) lo = mid; else hi = mid;
    }
    const a = f[lo], b = f[hi];
    const span = b.tMs - a.tMs;
    const t = span > 0 ? Math.min(1, Math.max(0, (target - (a.tMs - f[0].tMs)) / span)) : 0;
    nlerp(a, b, t, this.pose);
    return { pose: this.pose, progress: this.durationMs > 0 ? target / this.durationMs : 1, done };
  }

  /** Current playback time (ms). */
  seekMs(): number {
    return this.tMs;
  }

  /** Jump to an absolute playback time (ms from the recording start). */
  seek(targetMs: number): { pose: ReplayPose; progress: number; done: boolean } {
    this.tMs = Math.max(0, Math.min(this.durationMs, targetMs));
    return this.update(0);
  }
}
