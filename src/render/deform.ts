// MERIDIAN - render/deform.ts
// Vehicle body damage: seeded dent sites + vertex displacement.
// Pure math on position arrays (no three dependency) so it's unit-testable.
// Level 0 = pristine; level 1 = fully dented. Repairs restore exactly.

import { Rng, hash64 } from '../sim/math';

export interface DentSite {
  /** site center (mesh-local) */
  x: number;
  y: number;
  z: number;
  /** influence radius (m) */
  r: number;
  /** max push-in depth at level 1 (m) */
  depth: number;
  /** push direction (unit-ish) */
  dx: number;
  dy: number;
  dz: number;
}

export interface Deformable {
  orig: Float32Array;
  sites: DentSite[];
}

/** Deterministic dent layout for a vehicle (same car → same dents). */
export function dentSitesFor(specId: string, partIdx: number, count = 6): DentSite[] {
  const rng = new Rng(hash64(`${specId}:dents:${partIdx}`));
  const sites: DentSite[] = [];
  for (let i = 0; i < count; i++) {
    // sites along the body length, on either flank or the hood line
    const x = rng.range(-0.75, 0.75);
    const y = rng.range(-0.1, 0.28);
    const zSign = rng.chance(0.5) ? 1 : -1;
    const z = zSign * rng.range(0.55, 0.95);
    const depth = rng.range(0.05, 0.13);
    // push inward: toward the body center, slightly down
    const dx = -x * 0.25;
    const dy = -0.45;
    const dz = -zSign * 0.85;
    const len = Math.hypot(dx, dy, dz) || 1;
    sites.push({
      x: x * 2.05, y: y * 0.8, z: z * 0.85,
      r: rng.range(0.42, 0.8),
      depth,
      dx: dx / len, dy: dy / len, dz: dz / len,
    });
  }
  return sites;
}

/**
 * Displace positions by the dent sites (scaled by level).
 * Writes into `out` (may be `orig`'s backing attribute array); `orig` stays
 * untouched so repairs can restore exactly.
 */
export function applyDents(orig: Float32Array, sites: DentSite[], level: number, out: Float32Array): void {
  out.set(orig);
  if (level <= 0) return;
  for (const s of sites) {
    const r2 = s.r * s.r;
    for (let i = 0; i < orig.length; i += 3) {
      const dx = orig[i] - s.x;
      const dy = orig[i + 1] - s.y;
      const dz = orig[i + 2] - s.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const falloff = 1 - Math.sqrt(d2) / s.r; // 1 at center → 0 at edge
      const push = s.depth * level * falloff * falloff;
      out[i] += s.dx * push;
      out[i + 1] += s.dy * push;
      out[i + 2] += s.dz * push;
    }
  }
}
