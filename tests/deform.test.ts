// MERIDIAN - tests/deform.test.ts
import { describe, expect, it } from 'vitest';
import { applyDents, dentSitesFor } from '../src/render/deform';

describe('damage deformation', () => {
  it('dent layouts are deterministic per vehicle', () => {
    const a = dentSitesFor('kagayaki_rs9', 0);
    const b = dentSitesFor('kagayaki_rs9', 0);
    const c = dentSitesFor('tern_c40', 0);
    expect(a).toEqual(b);
    expect(a[0]).not.toEqual(c[0]);
    expect(a.length).toBe(6);
  });

  it('vertices near a site push inward; far vertices stay put', () => {
    const sites = [{ x: 0, y: 0, z: 0.85, r: 0.5, depth: 0.1, dx: 0, dy: 0, dz: -1 }];
    // two vertices: one at the site center, one far away
    const orig = new Float32Array([0, 0, 0.85, 5, 5, 5]);
    const out = new Float32Array(orig.length);
    applyDents(orig, sites, 1, out);
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[1]).toBeCloseTo(0, 6);
    expect(out[2]).toBeCloseTo(0.85 - 0.1, 6); // pushed in by depth
    expect(out[3]).toBe(5);
    expect(out[4]).toBe(5);
    expect(out[5]).toBe(5);
  });

  it('displacement scales with level and repairs restore exactly', () => {
    const sites = dentSitesFor('tern_c40', 1);
    const orig = new Float32Array([1.2, 0.2, 0.7, -1.5, 0.1, -0.8, 0.4, 0.3, 0.9]);
    const half = new Float32Array(orig.length);
    const full = new Float32Array(orig.length);
    const repaired = new Float32Array(orig.length);
    applyDents(orig, sites, 0.5, half);
    applyDents(orig, sites, 1, full);
    applyDents(orig, sites, 0, repaired);
    // repaired == pristine exactly
    expect(Array.from(repaired)).toEqual(Array.from(orig));
    // monotonic displacement: full pushes at least as far as half
    const disp = (arr: Float32Array, i: number) =>
      Math.hypot(arr[i * 3] - orig[i * 3], arr[i * 3 + 1] - orig[i * 3 + 1], arr[i * 3 + 2] - orig[i * 3 + 2]);
    let mono = 0;
    for (let i = 0; i < 3; i++) {
      if (disp(full, i) >= disp(half, i) - 1e-9) mono++;
    }
    expect(mono).toBe(3);
  });

  it('same layout + level → identical deformation (determinism)', () => {
    const sites = dentSitesFor('vela_gt_s', 2);
    const orig = new Float32Array(300);
    for (let i = 0; i < 300; i++) orig[i] = Math.sin(i) * 2;
    const a = new Float32Array(300);
    const b = new Float32Array(300);
    applyDents(orig, sites, 0.7, a);
    applyDents(orig, sites, 0.7, b);
    expect(Array.from(a)).toEqual(Array.from(b));
  });
});
