// MERIDIAN - sim/math.ts
// Engine-agnostic math: vectors, arc-length Catmull-Rom splines, value noise,
// seeded RNG, curve lookup. Ported from the pre-pivot C++ kernel (same math).

export type f32 = number;

export interface Vec2Like { x: number; y: number; }

export class Vec2 {
  x: number; y: number;
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  set(x: number, y: number): this { this.x = x; this.y = y; return this; }
  clone(): Vec2 { return new Vec2(this.x, this.y); }
  add(o: Vec2Like): this { this.x += o.x; this.y += o.y; return this; }
  sub(o: Vec2Like): this { this.x -= o.x; this.y -= o.y; return this; }
  mul(s: number): this { this.x *= s; this.y *= s; return this; }
  dot(o: Vec2Like): number { return this.x * o.x + this.y * o.y; }
  cross(o: Vec2Like): number { return this.x * o.y - this.y * o.x; }
  length(): number { return Math.hypot(this.x, this.y); }
  distanceTo(o: Vec2Like): number { return Math.hypot(this.x - o.x, this.y - o.y); }
  normalized(out = new Vec2()): Vec2 {
    const l = this.length();
    return l > 1e-8 ? out.set(this.x / l, this.y / l) : out.set(0, 0);
  }
  static from(o: Vec2Like): Vec2 { return new Vec2(o.x, o.y); }
}

export class Vec3 {
  x: number; y: number; z: number;
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x: number, y: number, z: number): this { this.x = x; this.y = y; this.z = z; return this; }
  clone(): Vec3 { return new Vec3(this.x, this.y, this.z); }
  add(o: Vec3): this { this.x += o.x; this.y += o.y; this.z += o.z; return this; }
  sub(o: Vec3): this { this.x -= o.x; this.y -= o.y; this.z -= o.z; return this; }
  mul(s: number): this { this.x *= s; this.y *= s; this.z *= s; return this; }
  dot(o: Vec3): number { return this.x * o.x + this.y * o.y + this.z * o.z; }
  cross(o: Vec3, out = new Vec3()): Vec3 {
    return out.set(
      this.y * o.z - this.z * o.y,
      this.z * o.x - this.x * o.z,
      this.x * o.y - this.y * o.x,
    );
  }
  length(): number { return Math.hypot(this.x, this.y, this.z); }
  normalized(out = new Vec3()): Vec3 {
    const l = this.length();
    return l > 1e-8 ? out.set(this.x / l, this.y / l, this.z / l) : out.set(0, 0, 0);
  }
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothStep = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const remap = (v: number, a0: number, a1: number, b0: number, b1: number) =>
  b0 + (b1 - b0) * ((v - a0) / (a1 - a0));
export const degToRad = (d: number) => (d * Math.PI) / 180;
export const radToDeg = (r: number) => (r * 180) / Math.PI;
/** Body yaw angle (about +Y) that faces the body's +X along world (dx, dz). */
export const yawFor = (dx: number, dz: number) => Math.atan2(-dz, dx);
export const wrapAnglePi = (a: number) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};
export const G = 9.81;

export function hash64(data: string | Uint8Array, seed = 0xcbf29ce484222325n): bigint {
  // FNV-1a 64 over bytes (UTF-8 for strings)
  let h = seed;
  const bytes: Uint8Array =
    typeof data === 'string' ? new TextEncoder().encode(data) : data;
  for (let i = 0; i < bytes.length; i++) {
    h ^= BigInt(bytes[i]);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h;
}

// Deterministic xorshift64* RNG (same design as the C++ kernel).
export class Rng {
  private state: bigint;
  constructor(seed: number | bigint) {
    const s = typeof seed === 'number' ? BigInt(Math.floor(Math.abs(seed)) || 1) : seed;
    this.state = s === 0n ? 0x9e3779b97f4a7c15n : s;
  }
  next(): bigint {
    const M = 0xffffffffffffffffn;
    let x = this.state;
    x = (x ^ (x >> 12n)) & M;
    x = (x ^ (x << 25n)) & M;
    x = (x ^ (x >> 27n)) & M;
    this.state = x;
    return (x * 0x2545f4914f6cdd1dn) & M;
  }
  /** float in [lo, hi) */
  range(lo: number, hi: number): number {
    const v = Number(this.next() >> 11n) / 9007199254740992.0;
    return lo + (hi - lo) * v;
  }
  rangeInt(lo: number, hi: number): number {
    return lo + Number((this.next() >> 33n) % BigInt(hi - lo + 1));
  }
  chance(p: number): boolean { return this.range(0, 1) < p; }
  pick<T>(arr: readonly T[]): T { return arr[this.rangeInt(0, arr.length - 1)]; }
}

// --------------------------------------------------------------- Spline
// Arc-length parameterized Catmull-Rom spline through control points.

export interface SplineSample { pos: Vec2; s: number; heading: number; curvature: number; }

export class Spline {
  private controls: Vec2[] = [];
  private closed = false;
  private samples: SplineSample[] = [];
  private length_ = 0;

  build(controlPoints: Vec2Like[], isClosed: boolean): this {
    this.controls = controlPoints.map((p) => Vec2.from(p));
    this.closed = isClosed && this.controls.length >= 3;
    this.samples = [];
    this.length_ = 0;
    if (this.controls.length < 2) return this;

    const n = this.controls.length;
    const perSeg = 16;
    const segs = this.closed ? n : n - 1;
    let prev = this.evalCatmullRom(0);
    this.samples.push({ pos: prev.clone(), s: 0, heading: 0, curvature: 0 });
    for (let seg = 0; seg < segs; seg++) {
      for (let i = 1; i <= perSeg; i++) {
        const idx = seg + i / perSeg;
        const p = this.evalCatmullRom(idx);
        this.length_ += p.distanceTo(prev);
        this.samples.push({ pos: p, s: this.length_, heading: 0, curvature: 0 });
        prev = p;
      }
      if (this.closed && seg === segs - 1) {
        this.samples[this.samples.length - 1].pos = this.samples[0].pos.clone();
      }
    }
    // heading + discrete signed curvature per sample
    const m = this.samples.length;
    for (let i = 0; i < m; i++) {
      const a = this.samples[Math.max(0, i - 1)].pos;
      const b = this.samples[i].pos;
      const c = this.samples[Math.min(m - 1, i + 1)].pos;
      const d = c.clone().sub(a);
      if (d.length() > 1e-6) this.samples[i].heading = Math.atan2(d.y, d.x);
      const ab = b.distanceTo(a), bc = c.distanceTo(b), ca = c.distanceTo(a);
      const denom = ab * bc * ca;
      if (denom > 1e-8) {
        this.samples[i].curvature = (2 * (b.clone().sub(a).cross(c.clone().sub(b)))) / denom;
      }
    }
    if (this.closed && m > 2) {
      this.samples[m - 1].heading = this.samples[0].heading;
      this.samples[m - 1].curvature = this.samples[0].curvature;
    }
    return this;
  }

  get length(): number { return this.length_; }
  get sampleCount(): number { return this.samples.length; }
  get isClosedSpline(): boolean { return this.closed; }

  samplePos(i: number): Vec2 { return this.samples[i].pos; }
  sampleS(i: number): number { return this.samples[i].s; }

  private wrapS(s: number): number {
    if (this.closed && this.length_ > 0) s -= this.length_ * Math.floor(s / this.length_);
    return clamp(s, 0, this.length_);
  }

  private indexAt(s: number): number {
    // binary search
    let lo = 0, hi = this.samples.length - 1;
    const arr = this.samples;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].s < s) lo = mid + 1; else hi = mid;
    }
    return Math.max(1, lo);
  }

  pointAt(s: number, out = new Vec2()): Vec2 {
    if (!this.samples.length) return out.set(0, 0);
    s = this.wrapS(s);
    const i = this.indexAt(s);
    const a = this.samples[i - 1], b = this.samples[i];
    const span = b.s - a.s;
    const t = span > 1e-6 ? (s - a.s) / span : 0;
    return out.set(a.pos.x + (b.pos.x - a.pos.x) * t, a.pos.y + (b.pos.y - a.pos.y) * t);
  }

  tangentAt(s: number, out = new Vec2()): Vec2 {
    const eps = 2;
    const p0 = this.pointAt(s - eps, new Vec2());
    const p1 = this.pointAt(s + eps, new Vec2());
    const d = p1.sub(p0);
    const l = d.length();
    return l > 1e-8 ? out.set(d.x / l, d.y / l) : out.set(1, 0);
  }

  normalAt(s: number, out = new Vec2()): Vec2 {
    const t = this.tangentAt(s, new Vec2());
    return out.set(-t.y, t.x);
  }

  curvatureAt(s: number): number {
    if (!this.samples.length) return 0;
    const step = this.length_ / Math.max(1, this.samples.length - 1);
    const fi = this.wrapS(s) / step;
    let i0 = Math.floor(fi), i1 = i0 + 1;
    const m = this.samples.length;
    if (this.closed) { i0 = ((i0 % m) + m) % m; i1 = i1 % m; }
    i0 = Math.min(i0, m - 1); i1 = Math.min(i1, m - 1);
    return lerp(this.samples[i0].curvature, this.samples[i1].curvature, fi - Math.floor(fi));
  }

  headingAt(s: number): number {
    const t = this.tangentAt(s, new Vec2());
    return Math.atan2(t.y, t.x);
  }

  nearestS(p: Vec2Like): { s: number; distance: number } {
    let bestD = Infinity, bestS = 0;
    for (const sm of this.samples) {
      const d = sm.pos.distanceTo(p as Vec2Like);
      if (d < bestD) { bestD = d; bestS = sm.s; }
    }
    return { s: bestS, distance: bestD };
  }

  private evalCatmullRom(idx: number): Vec2 {
    const n = this.controls.length;
    const at = (i: number): Vec2 => {
      if (this.closed) return this.controls[((i % n) + n) % n];
      return this.controls[Math.min(Math.max(0, i), n - 1)];
    };
    const i0 = Math.floor(idx);
    const t = idx - i0;
    const p0 = at(i0 - 1), p1 = at(i0), p2 = at(i0 + 1), p3 = at(i0 + 2);
    const t2 = t * t, t3 = t2 * t;
    return new Vec2(
      0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    );
  }
}

// --------------------------------------------------------------- Noise

// Hot-path hash: pure 32-bit integer ops (BigInt is ~30x slower per call and
// terrain generation calls this millions of times).
function hashTo01(seed: number, xi: number, yi: number): number {
  let h = (seed | 0) ^ Math.imul(xi | 0, 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h ^ (yi | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise2D(seed: number, x: number, y: number): number {
  const xf = Math.floor(x), yf = Math.floor(y);
  const tx = smoothStep(x - xf), ty = smoothStep(y - yf);
  const v00 = hashTo01(seed, xf, yf), v10 = hashTo01(seed, xf + 1, yf);
  const v01 = hashTo01(seed, xf, yf + 1), v11 = hashTo01(seed, xf + 1, yf + 1);
  return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
}

export function fbm2D(seed: number, x: number, y: number, octaves: number,
  lacunarity = 2, gain = 0.5): number {
  let sum = 0, amp = 0.5, norm = 0, fx = x, fy = y;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D((seed + Math.imul(i, 7919)) | 0, fx, fy);
    norm += amp;
    fx *= lacunarity; fy *= lacunarity; amp *= gain;
  }
  return sum / (norm > 1e-6 ? norm : 1);
}

/** Piecewise-linear curve lookup over sorted knots. */
export function curveLookup(knots: readonly Vec2Like[], x: number): number {
  if (!knots.length) return 0;
  if (x <= knots[0].x) return knots[0].y;
  if (x >= knots[knots.length - 1].x) return knots[knots.length - 1].y;
  for (let i = 1; i < knots.length; i++) {
    if (x <= knots[i].x) {
      const a = knots[i - 1], b = knots[i];
      const span = b.x - a.x;
      const t = span > 1e-6 ? (x - a.x) / span : 0;
      return lerp(a.y, b.y, t);
    }
  }
  return knots[knots.length - 1].y;
}

/** ISA standard atmosphere density (kg/m^3) at altitude (m). */
export function airDensityISA(altitudeM: number): number {
  let f = 1 - 2.25577e-5 * altitudeM;
  if (f < 0.1) f = 0.1;
  return 1.225 * Math.pow(f, 4.256);
}
