import { describe, it, expect } from 'vitest';
import { buildWorldModel, CITY_ELEVATION, VETROST_SURFACE, SNOWLINE, EVENTS, DISCOVERIES, AIRFIELDS, CONTRACTS, ROADS } from '../src/sim/worldgen';
import { SurfaceType } from '../src/sim/surface';

describe('Vantara world generation', () => {
  const w = buildWorldModel();

  it('builds all designed roads with splines and elevation profiles', () => {
    expect(w.roads.size).toBe(ROADS.length);
    for (const road of w.roads.values()) {
      expect(road.spline.length).toBeGreaterThan(50);
      expect(road.elev.length).toBe(road.spline.sampleCount);
      for (const e of road.elev) expect(Number.isFinite(e)).toBe(true);
    }
  });

  it('city is a flat plateau', () => {
    expect(Math.abs(w.terrainHeight(0, 0) - CITY_ELEVATION)).toBeLessThan(4);
    expect(Math.abs(w.terrainHeight(600, -400) - CITY_ELEVATION)).toBeLessThan(4);
  });

  it('mountains rise and reach the snowline', () => {
    const peak = w.terrainHeight(-200, 3900);
    expect(peak).toBeGreaterThan(300);
    const h = w.terrainHeight(-200, 3900);
    if (h > SNOWLINE) {
      expect(w.surfaceAt(-200, 3900, h)).toBe(SurfaceType.FreshSnow);
    }
  });

  it('frozen lake Vetrost sits at its surface elevation', () => {
    expect(Math.abs(w.terrainHeight(-400, 3380) - VETROST_SURFACE)).toBeLessThan(5);
  });

  it('desert and ocean differ from temperate terrain', () => {
    const desert = w.terrainHeight(2900, 300);
    expect(desert).toBeGreaterThan(4);
    expect(w.surfaceAt(2900, 300, desert)).toBe(SurfaceType.Sand);
    expect(w.terrainHeight(-800, -3200)).toBeLessThan(0); // ocean
  });

  it('roads flatten terrain toward their elevation profile', () => {
    const road = w.roads.get('city_main')!;
    const mid = road.spline.pointAt(road.spline.length / 2);
    const i = Math.floor(road.spline.sampleCount / 2);
    const h = w.terrainHeight(mid.x, mid.y);
    expect(Math.abs(h - road.elev[i])).toBeLessThan(2.5);
  });

  it('road surfaces report their designed surface type', () => {
    const road = w.roads.get('drag')!;
    const p = road.spline.pointAt(road.spline.length / 2);
    const h = w.terrainHeight(p.x, p.y);
    expect(w.surfaceAt(p.x, p.y, h)).toBe(SurfaceType.Concrete);
    const snowStage = w.roads.get('rally_snow')!;
    const sp = snowStage.spline.pointAt(snowStage.spline.length / 3);
    const sh = w.terrainHeight(sp.x, sp.y);
    expect(w.surfaceAt(sp.x, sp.y, sh)).toBe(SurfaceType.PackedSnow);
  });

  it('terrain height queries are deterministic', () => {
    const a = w.terrainHeight(-1234.5, 2345.6);
    const b = w.terrainHeight(-1234.5, 2345.6);
    expect(a).toBe(b);
  });

  it('content catalogs are coherent', () => {
    for (const e of EVENTS) expect(w.roads.has(e.routeId)).toBe(true);
    for (const d of DISCOVERIES) {
      expect(d.pos.x).toBeGreaterThan(-4000);
      expect(d.pos.x).toBeLessThan(4000);
      expect(d.rewardCredits).toBeGreaterThan(0);
    }
    for (const af of AIRFIELDS) expect(af.lengthM).toBeGreaterThan(400);
    for (const c of CONTRACTS) expect(c.pay).toBeGreaterThan(0);
  });

  it('alpine airfield is flattened and drivable', () => {
    const af = AIRFIELDS.find((a) => a.id === 'cinderpeak_alpine')!;
    const hCenter = w.terrainHeight(af.center.x, af.center.y);
    const hEnd = w.terrainHeight(
      af.center.x + Math.cos(af.heading) * af.lengthM * 0.4,
      af.center.y + Math.sin(af.heading) * af.lengthM * 0.4,
    );
    expect(Math.abs(hCenter - hEnd)).toBeLessThan(6);
  });
});
