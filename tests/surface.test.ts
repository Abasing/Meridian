import { describe, it, expect } from 'vitest';
import { evaluateSurface, makeSurfaceState, SurfaceType, TireCompound, wetGripAdjust } from '../src/sim/surface';

const gripOf = (base: SurfaceType, tire: TireCompound, opts: Partial<ReturnType<typeof makeSurfaceState>> = {}) =>
  evaluateSurface({ ...makeSurfaceState(base), ...opts }, tire, 1300).grip;

describe('surface grip model', () => {
  it('orders grip: dry asphalt > wet > packed snow > fresh snow > ice', () => {
    const g = {
      dry: gripOf(SurfaceType.DryAsphalt, TireCompound.Street),
      wet: gripOf(SurfaceType.WetAsphalt, TireCompound.Street),
      packed: gripOf(SurfaceType.PackedSnow, TireCompound.Street),
      fresh: gripOf(SurfaceType.FreshSnow, TireCompound.Street),
      ice: gripOf(SurfaceType.Ice, TireCompound.Street),
    };
    expect(g.dry).toBeGreaterThan(g.wet);
    expect(g.wet).toBeGreaterThan(g.packed);
    expect(g.packed).toBeGreaterThan(g.fresh);
    expect(g.fresh).toBeGreaterThan(g.ice);
    expect(g.ice).toBeLessThan(0.15);
  });

  it('winter tires beat street tires on snow; racing slicks are terrible on snow', () => {
    expect(gripOf(SurfaceType.PackedSnow, TireCompound.Snow))
      .toBeGreaterThan(gripOf(SurfaceType.PackedSnow, TireCompound.Street));
    expect(gripOf(SurfaceType.PackedSnow, TireCompound.Racing))
      .toBeLessThan(gripOf(SurfaceType.PackedSnow, TireCompound.Street));
  });

  it('racing slicks dominate dry asphalt, fade in wet', () => {
    expect(gripOf(SurfaceType.DryAsphalt, TireCompound.Racing))
      .toBeGreaterThan(gripOf(SurfaceType.DryAsphalt, TireCompound.Street));
    expect(gripOf(SurfaceType.WetAsphalt, TireCompound.Racing))
      .toBeLessThan(gripOf(SurfaceType.WetAsphalt, TireCompound.Street));
  });

  it('snow depth over asphalt blends toward snow grip progressively', () => {
    const dusting = gripOf(SurfaceType.DryAsphalt, TireCompound.Street, { snowDepthM: 0.02, freshFraction: 1 });
    const deep = gripOf(SurfaceType.DryAsphalt, TireCompound.Street, { snowDepthM: 0.2, freshFraction: 1 });
    expect(deep).toBeLessThan(dusting);
    expect(deep).toBeLessThan(0.35);
  });

  it('fresh snow is slipperier than compacted (ruts help)', () => {
    const fresh = gripOf(SurfaceType.DryAsphalt, TireCompound.Street, { snowDepthM: 0.15, freshFraction: 1 });
    const packed = gripOf(SurfaceType.DryAsphalt, TireCompound.Street, { snowDepthM: 0.15, freshFraction: 0 });
    expect(fresh).toBeLessThan(packed);
  });

  it('near-freezing wet road forms black ice risk', () => {
    const warm = wetGripAdjust(1.0, 1.0, 18);
    const freezing = wetGripAdjust(1.0, 1.0, 0.2);
    expect(freezing).toBeLessThan(warm);
    expect(freezing).toBeLessThan(0.3);
  });

  it('plow resistance appears only in deep snow/sand/mud and scales with mass', () => {
    const r = evaluateSurface({ ...makeSurfaceState(SurfaceType.DryAsphalt), snowDepthM: 0.25, freshFraction: 0.8 }, TireCompound.Street, 2000);
    expect(r.plowResistance).toBeGreaterThan(100);
    expect(r.tracksMade).toBe(true);
    const clean = evaluateSurface(makeSurfaceState(SurfaceType.DryAsphalt), TireCompound.Street, 1300);
    expect(clean.plowResistance).toBe(0);
    expect(clean.tracksMade).toBe(false);
  });
});

describe('water immersion', () => {
  it('immersed surfaces drag hard, lose grip, and buoy the car', () => {
    const st = makeSurfaceState(SurfaceType.Gravel);
    st.waterImmersion = 0.8;
    const r = evaluateSurface(st, TireCompound.Street, 1300);
    expect(r.waterDrag).toBeGreaterThan(2000); // N per 1000 kg — strong
    expect(r.buoyancy).toBeCloseTo(0.44, 2);
    const dry = makeSurfaceState(SurfaceType.Gravel);
    const rd = evaluateSurface(dry, TireCompound.Street, 1300);
    expect(r.grip).toBeLessThan(rd.grip * 0.6); // tires mostly off the ground
    expect(rd.waterDrag).toBe(0);
    expect(rd.buoyancy).toBe(0);
  });
});
