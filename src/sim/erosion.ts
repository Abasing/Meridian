// MERIDIAN - sim/erosion.ts
// Hydraulic + thermal erosion over a rectangular heightfield region.
// Deterministic (seeded droplets). Runs once at world build (~150-300ms),
// then lives as a bilinear-sampled Float32 grid.
//
// Hydraulic: droplet simulation (inertia, sediment capacity, erosion/deposition)
// after the well-known interactive technique — tuned for ridge-and-valley
// mountain terrain. Thermal: talus-slope relaxation passes for scree/cliffs.

import { clamp, Rng, lerp, fbm2D } from './math';

export interface ErosionParams {
  minX: number; minZ: number; maxX: number; maxZ: number;
  /** grid cells along the longest axis; cell size derives from this. */
  resolution: number;
  droplets: number;
  /** hydraulic tuning. */
  inertia: number;
  capacityFactor: number;
  erosionRate: number;
  depositionRate: number;
  evaporate: number;
  gravity: number;
  maxDropletLifetime: number;
  /** converts capacity units into meters of depth per erosion event. */
  depthScale: number;
  /** thermal tuning. */
  thermalPasses: number;
  /** slope above which material slides (talus angle). */
  talusAngle: number;
  thermalStrength: number;
  seed: number;
}

export interface ErosionRect {
  minX: number; minZ: number; maxX: number; maxZ: number;
  cols: number; rows: number; cell: number;
}

export class ErosionField {
  readonly rect: ErosionRect;
  private h: Float32Array; // eroded absolute heights

  constructor(params: ErosionParams, baseHeight: (x: number, z: number) => number) {
    const w = params.maxX - params.minX;
    const hSpan = params.maxZ - params.minZ;
    const cell = Math.max(w, hSpan) / params.resolution;
    const cols = Math.round(w / cell) + 1;
    const rows = Math.round(hSpan / cell) + 1;
    this.rect = { minX: params.minX, minZ: params.minZ, maxX: params.maxX, maxZ: params.maxZ, cols, rows, cell };

    // seed grid from the raw base terrain
    const heights = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        heights[r * cols + c] = baseHeight(params.minX + c * cell, params.minZ + r * cell);
      }
    }

    // thermal first: relax to talus angles, then carve valleys
    this.thermal(params, heights, cols, rows, cell, 0.7);
    this.hydraulic(params, heights, cols, rows);
    // Erosion flattens micro-relief by design — re-inject deterministic rocky
    // detail (two noise scales), scaled by slope so valleys stay smooth and
    // ridges/cliffs get craggy. This is the standard macro-erosion +
    // micro-detail composition used in terrain toolchains.
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = params.minX + c * cell, wz = params.minZ + r * cell;
        const i = r * cols + c;
        const gx = heights[Math.max(0, i - 1)] - heights[Math.min(heights.length - 1, i + 1)];
        const gz = heights[Math.max(0, i - cols)] - heights[Math.min(heights.length - 1, i + cols)];
        const slope = clamp(Math.hypot(gx, gz) / cell, 0, 1.4);
        const crag = fbm2D(params.seed ^ 91, wx * 0.02, wz * 0.02, 3) - 0.5;
        const mid = fbm2D(params.seed ^ 131, wx * 0.008, wz * 0.008, 3) - 0.5;
        heights[i] += crag * 34 * slope + mid * 10;
      }
    }
    this.h = heights;
  }

  private hydraulic(p: ErosionParams, h: Float32Array, cols: number, rows: number): void {
    const rng = new Rng(p.seed);
    const idx = (c: number, r: number) => r * cols + c;
    const getH = (c: number, r: number) =>
      (c < 0 || r < 0 || c >= cols || r >= rows) ? Infinity : h[idx(c, r)];

    for (let d = 0; d < p.droplets; d++) {
      // spawn anywhere inside (keep 2-cell border so edge normals stay valid)
      let c = rng.rangeInt(2, cols - 3);
      let r = rng.rangeInt(2, rows - 3);
      let dx = 0, dy = 0;
      let speed = 1;
      let water = 1;
      let sediment = 0;
      let life = p.maxDropletLifetime;

      while (life-- > 0) {
        // gradient of bilinear cell
        const c1 = c + (dx < 0 ? -1 : 1), r1 = r + (dy < 0 ? -1 : 1);
        const hPrev = getH(c, r);
        const hC1 = getH(c1, r), hR1 = getH(c, r1);
        if (!Number.isFinite(hPrev) || !Number.isFinite(hC1) || !Number.isFinite(hR1)) break;
        const gx = hC1 - hPrev;
        const gy = hR1 - hPrev;

        // move FIRST, then read the arrival cell's height — the old code
        // deposited the origin cell's height into the arrival cell,
        // teleporting meters of elevation across the map
        c = c1; r = r1;
        const hHere = getH(c, r);
        dx = dx * p.inertia - gx * (1 - p.inertia);
        dy = dy * p.inertia - gy * (1 - p.inertia);
        const len = Math.hypot(dx, dy);
        if (len === 0) { // random nudge on flat ground
          const a = rng.range(0, Math.PI * 2);
          dx = Math.cos(a); dy = Math.sin(a);
        } else { dx /= len; dy /= len; }

        // downhill acceleration (canonical droplet form)
        // speed clamped: cliff gradients would give absurd kinetic energy
        speed = Math.min(8, Math.sqrt(Math.max(0, speed * speed + (gx * gx + gy * gy) * p.gravity * 0.001)));
        water *= 1 - p.evaporate;
        if (speed <= 0) break;

        const slope = Math.max(0, -(gx + gy));
        const capacity = clamp(slope * 4, 0, 1) * speed * water * p.capacityFactor;

        if (sediment > capacity) {
          // deposit surplus at the arrival cell. amount MUST be >= 0: the old
          // Math.min(toDeposit, -hHere) went negative on positive-height
          // cells, so every deposit event zeroed the cell it landed on.
          const amount = Math.max(0, (sediment - capacity) * p.depositionRate * p.depthScale);
          h[idx(c, r)] = hHere + amount;
          sediment -= amount;
        } else {
          // erode, limited by local slope so droplets cannot dig holes
          // Per-event removal is scaled to meters of depth (depthScale) and
          // capped — cliffs give droplets enormous capacity, and uncapped
          // millions of events strip mountains to bedrock.
          const toErode = Math.min(
            (capacity - sediment) * p.erosionRate * p.depthScale,
            0.5,
          );
          if (toErode > 0) {
            for (let dr = -1; dr <= 1; dr++) {
              for (let dc = -1; dc <= 1; dc++) {
                const cc = clamp(c + dc, 0, cols - 1);
                const rr = clamp(r + dr, 0, rows - 1);
                const i = idx(cc, rr);
                const w = 1 - (Math.abs(dc) + Math.abs(dr)) * 0.25;
                const take = toErode * w;
                const canTake = Math.max(0, h[i] - take);
                const removed = h[i] - canTake;
                h[i] = canTake;
                sediment += removed;
              }
            }
          }
        }
        if (water < 0.01) break;
      }
    }
  }

  private thermal(p: ErosionParams, h: Float32Array, cols: number, rows: number, cell: number, strengthMul = 1): void {
    void cell;
    const idx = (c: number, r: number) => r * cols + c;
    const talus = p.talusAngle * cell;
    const passes = Math.max(1, Math.round(p.thermalPasses * strengthMul));
    for (let pass = 0; pass < passes; pass++) {
      const delta = new Float32Array(cols * rows);
      for (let r = 1; r < rows - 1; r++) {
        for (let c = 1; c < cols - 1; c++) {
          const hi = h[idx(c, r)];
          let excess = 0;
          const neighbors = [
            [c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1],
          ] as const;
          for (const [nc, nr] of neighbors) {
            const d = hi - h[idx(nc, nr)];
            if (d > talus) excess += d - talus;
          }
          if (excess > 0) {
            for (const [nc, nr] of neighbors) {
              const d = hi - h[idx(nc, nr)];
              if (d > talus) {
                const move = ((d - talus) / excess) * excess * 0.5 * p.thermalStrength;
                delta[idx(c, r)] -= move;
                delta[idx(nc, nr)] += move;
              }
            }
          }
        }
      }
      for (let i = 0; i < h.length; i++) h[i] += delta[i];
    }
  }

  /** Bilinear eroded height at world position (only meaningful inside rect). */
  sample(x: number, z: number): number {
    const { minX, minZ, cols, rows, cell } = this.rect;
    const fx = clamp((x - minX) / cell, 0, cols - 1.001);
    const fz = clamp((z - minZ) / cell, 0, rows - 1.001);
    const c0 = Math.floor(fx), r0 = Math.floor(fz);
    const tx = fx - c0, tz = fz - r0;
    const i00 = r0 * cols + c0, i10 = i00 + 1, i01 = i00 + cols, i11 = i01 + 1;
    return lerp(
      lerp(this.h[i00], this.h[i10], tx),
      lerp(this.h[i01], this.h[i11], tx),
      tz,
    );
  }

  inside(x: number, z: number): boolean {
    const { minX, minZ, maxX, maxZ } = this.rect;
    return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  }

  /** Height-difference statistics for tests: roughness proxy. */
  roughness(): number {
    let sum = 0;
    const { cols, rows } = this.rect;
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        sum += Math.abs(this.h[r * cols + c] - this.h[r * cols + c - 1]);
      }
    }
    return sum / ((rows - 2) * (cols - 2));
  }
}
