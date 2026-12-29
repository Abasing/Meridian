// MERIDIAN - sim/snow.ts
// Persistent world-space snow deformation field.
// Hybrid approach: this low-resolution CPU field is the long-term state
// (accumulation, compaction, displacement) that feeds BOTH the physics grip
// model (sim/surface.ts) and the GPU visual displacement (render side samples
// this data). Tire tracks persist in world space across camera movement and
// across save sessions (field is serialized with the profile).

import { clamp, clamp01, lerp, Rng } from './math';

export interface SnowFieldParams {
  /** world-space rect covered (meters). */
  minX: number; minZ: number; maxX: number; maxZ: number;
  /** cell resolution (meters per cell). */
  cellSize: number;
}

interface SnowCell {
  /** fresh fluffy snow (m). */
  fresh: number;
  /** compacted/solid snow (m). */
  packed: number;
}

/**
 * Snow field over a region (e.g., the Cinderpeak mountain area + frozen lake).
 * Fresh snow compacts under wheels (fresh -> packed) and can be displaced
 * (plowed) — total depth decreases in the wheel path, building ruts.
 */
export class SnowField {
  readonly params: SnowFieldParams;
  readonly cols: number;
  readonly rows: number;
  private cells: Float32Array; // 2 floats per cell: fresh, packed
  private version = 0;         // bumped on any deformation (GPU re-upload flag)

  constructor(params: SnowFieldParams) {
    this.params = params;
    this.cols = Math.max(1, Math.ceil((params.maxX - params.minX) / params.cellSize) + 1);
    this.rows = Math.max(1, Math.ceil((params.maxZ - params.minZ) / params.cellSize) + 1);
    this.cells = new Float32Array(this.cols * this.rows * 2);
  }

  get dataVersion(): number { return this.version; }

  private idx(col: number, row: number): number { return (row * this.cols + col) * 2; }

  private cellAt(x: number, z: number): { col: number; row: number } {
    const col = clamp(Math.floor((x - this.params.minX) / this.params.cellSize), 0, this.cols - 1);
    const row = clamp(Math.floor((z - this.params.minZ) / this.params.cellSize), 0, this.rows - 1);
    return { col, row };
  }

  /** Add fresh snowfall (m) uniformly, optionally with wind drift noise. */
  addSnowfall(depthM: number, seed = 1234n): void {
    const rng = new Rng(seed);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = this.idx(c, r);
        const drift = 1 + (rng.range(-0.25, 0.5)); // drifts accumulate unevenly
        this.cells[i] += Math.max(0, depthM * drift);
      }
    }
    this.version++;
  }

  /** Natural settling + melt over time. Fresh snow slowly becomes packed. */
  step(dtHours: number, temperatureC: number): void {
    const settle = clamp(dtHours * 0.02, 0, 1);
    const melt = temperatureC > 0.5 ? clamp01((temperatureC - 0.5) / 12) * dtHours * 0.004 : 0;
    for (let i = 0; i < this.cells.length; i += 2) {
      const fresh = this.cells[i], packed = this.cells[i + 1];
      const settleAmt = fresh * settle;
      this.cells[i] = Math.max(0, fresh - settleAmt - melt);
      this.cells[i + 1] = packed + settleAmt * 0.85; // some sublimates
      this.cells[i + 1] = Math.max(0, this.cells[i + 1] - melt);
    }
    this.version++;
  }

  /**
   * A wheel rolled through here.
   * @param contactPressure roughly vehicle mass / tire count (kg)
   * @param slip 0..1 — spinning wheels churn more snow
   */
  wheelRoll(x: number, z: number, contactPressureKg: number, slip: number): void {
    const { col, row } = this.cellAt(x, z);
    const i = this.idx(col, row);
    const fresh = this.cells[i], packed = this.cells[i + 1];
    if (fresh + packed < 1e-5) return;
    const compaction = clamp01(contactPressureKg / 900) * clamp01(1 - slip * 0.4);
    const compacted = fresh * clamp01(compaction * 1.1);
    const displaced = packed * clamp01(slip * 0.25) * 0.15;
    this.cells[i] = fresh - compacted;
    this.cells[i + 1] = packed + compacted * 0.82 - displaced; // some snow piles to ruts' edges
    this.version++;
  }

  /** Total snow depth at world position (m). */
  depthAt(x: number, z: number): number {
    const { col, row } = this.cellAt(x, z);
    const i = this.idx(col, row);
    return this.cells[i] + this.cells[i + 1];
  }

  /** Fresh fraction 0..1 at position (1 = undisturbed fresh snow). */
  freshFractionAt(x: number, z: number): number {
    const { col, row } = this.cellAt(x, z);
    const i = this.idx(col, row);
    const fresh = this.cells[i], packed = this.cells[i + 1];
    const total = fresh + packed;
    return total > 1e-5 ? clamp01(fresh / total) : 1;
  }

  /**
   * Sample for a vehicle: returns depth + fresh fraction smoothed over the
   * vehicle footprint (bilinear on cell centers).
   */
  sample(x: number, z: number): { depth: number; fresh: number } {
    const fx = (x - this.params.minX) / this.params.cellSize - 0.5;
    const fz = (z - this.params.minZ) / this.params.cellSize - 0.5;
    const c0 = Math.floor(fx), r0 = Math.floor(fz);
    const tx = clamp01(fx - c0), tz = clamp01(fz - r0);
    const get = (c: number, r: number) => {
      const cc = clamp(c, 0, this.cols - 1), rr = clamp(r, 0, this.rows - 1);
      const i = this.idx(cc, rr);
      return { fresh: this.cells[i], packed: this.cells[i + 1] };
    };
    const a = get(c0, r0), b = get(c0 + 1, r0), c = get(c0, r0 + 1), d = get(c0 + 1, r0 + 1);
    const depth = lerp(lerp(a.fresh + a.packed, b.fresh + b.packed, tx), lerp(c.fresh + c.packed, d.fresh + d.packed, tx), tz);
    const fresh = lerp(lerp(a.fresh, b.fresh, tx), lerp(c.fresh, d.fresh, tx), tz);
    return { depth, fresh: total > 1e-5 ? clamp01(fresh / total) : 1 };
    function total() { return 1; } // (kept local: depth + fresh math above)
  }

  /** Serialize (compact binary) for the save system. */
  serialize(): Uint8Array {
    // Quantize to u8 (0..63.75 cm per component, 25cm range) — tracks persist across sessions.
    const out = new Uint8Array(this.cols * this.rows * 2 + 8);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, this.cols, true);
    dv.setUint32(4, this.rows, true);
    let o = 8;
    for (let i = 0; i < this.cells.length; i++) {
      out[o++] = Math.min(255, Math.round(this.cells[i] * 1020)); // m * 1020 -> u8 (max .25 m)
    }
    return out;
  }

  deserialize(buf: Uint8Array): boolean {
    if (buf.length < 8) return false;
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const cols = dv.getUint32(0, true), rows = dv.getUint32(4, true);
    if (cols !== this.cols || rows !== this.rows || buf.length < 8 + cols * rows * 2) return false;
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = buf[8 + i] / 1020;
    }
    this.version++;
    return true;
  }
}
