// MERIDIAN - game/settings.ts
// Scalable quality system: named presets + individual overrides, applied to
// renderer / shadows / clouds / weather particles / vegetation / view distance.
// Persisted through SaveManager (key `settings:quality`).
//
// Budgets (docs directive §11): everything scales Low -> Ultra. The benchmark
// HUD (game/benchmark.ts) validates the effect of each setting.

import * as THREE from 'three';
import type { RenderContext } from '../render/renderer';
import type { CloudLayer } from '../render/clouds';

export type QualityPresetName = 'low' | 'medium' | 'high' | 'ultra' | 'custom';

export interface QualitySettings {
  preset: QualityPresetName;
  /** shadow map resolution; 0 disables shadows */
  shadowRes: number;
  /** camera far plane + fog far (m) */
  viewDistance: number;
  /** volumetric cloud raymarch steps; 0 disables clouds */
  cloudSteps: number;
  /** precipitation particle fraction 0..1 */
  particles: number;
  /** vegetation/prop density fraction 0..1 (applies on next props rebuild) */
  vegetation: number;
  /** device pixel ratio cap */
  pixelRatio: number;
  /** terrain chunks per-frame build budget */
  terrainBudget: number;
}

export const PRESETS: Record<Exclude<QualityPresetName, 'custom'>, QualitySettings> = {
  low: {
    preset: 'low', shadowRes: 0, viewDistance: 1400, cloudSteps: 0,
    particles: 0.35, vegetation: 0.4, pixelRatio: 1, terrainBudget: 2,
  },
  medium: {
    preset: 'medium', shadowRes: 1024, viewDistance: 2000, cloudSteps: 24,
    particles: 0.6, vegetation: 0.7, pixelRatio: 1.25, terrainBudget: 4,
  },
  high: {
    preset: 'high', shadowRes: 2048, viewDistance: 2600, cloudSteps: 40,
    particles: 0.85, vegetation: 1.0, pixelRatio: 1.5, terrainBudget: 6,
  },
  ultra: {
    preset: 'ultra', shadowRes: 4096, viewDistance: 3400, cloudSteps: 64,
    particles: 1.0, vegetation: 1.25, pixelRatio: 2, terrainBudget: 8,
  },
};

export const DEFAULT_QUALITY: QualitySettings = { ...PRESETS.high };

const STORAGE_KEY = 'settings:quality';

export function loadQuality(saved: QualitySettings | null): QualitySettings {
  if (!saved || typeof saved.preset !== 'string') return { ...DEFAULT_QUALITY };
  // merge over defaults so new fields exist after updates
  const merged = { ...DEFAULT_QUALITY, ...saved };
  if (!PRESETS[merged.preset as Exclude<QualityPresetName, 'custom'>] && merged.preset !== 'custom') {
    merged.preset = 'high';
  }
  return merged;
}

export async function saveQuality(saves: import('../sim/save').SaveManager, q: QualitySettings): Promise<void> {
  await saves.setExtra(STORAGE_KEY, q);
}

export async function loadQualityFrom(saves: import('../sim/save').SaveManager): Promise<QualitySettings | null> {
  return saves.getExtra<QualitySettings>(STORAGE_KEY);
}

/** Everything the quality system can drive — implemented by the game shell. */
export interface QualityTargets {
  rc: RenderContext;
  clouds: CloudLayer | null;
  setParticleDensity(f: number): void;
  setVegetationDensity(f: number): void;
}

export function applyQuality(q: QualitySettings, t: QualityTargets): void {
  const { rc } = t;
  const dpr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
  rc.renderer.setPixelRatio(dpr);
  rc.renderer.setSize(window.innerWidth, window.innerHeight, false);

  // shadows
  rc.sun.castShadow = q.shadowRes > 0;
  if (q.shadowRes > 0 && rc.sun.shadow.mapSize.x !== q.shadowRes) {
    rc.sun.shadow.mapSize.set(q.shadowRes, q.shadowRes);
    rc.sun.shadow.map?.dispose();
    rc.sun.shadow.map = null;
  }

  // view distance: camera far + fog
  const cam = rc.camera as THREE.PerspectiveCamera;
  if (cam.far !== Math.max(4000, q.viewDistance * 2.2)) {
    cam.far = Math.max(4000, q.viewDistance * 2.2);
    cam.updateProjectionMatrix();
  }
  const fog = rc.scene.fog as THREE.Fog;
  if (fog && fog.far !== q.viewDistance) {
    fog.far = q.viewDistance;
    fog.near = q.viewDistance * 0.115; // keep current near/far ratio (300/2600)
  }

  // clouds
  if (t.clouds) {
    t.clouds.setQuality(q.cloudSteps, Math.max(24, Math.min(96, 24 + q.cloudSteps)));
    t.clouds.mesh.visible = q.cloudSteps > 0;
  }

  t.setParticleDensity(q.particles);
  t.setVegetationDensity(q.vegetation);
}

export function presetOf(q: QualitySettings): QualityPresetName {
  if (q.preset !== 'custom') return q.preset;
  return 'custom';
}

/** Mark as custom when an individual field diverges from its preset. */
export function setField(q: QualitySettings, field: keyof QualitySettings, value: number | string): QualitySettings {
  const next = { ...q, [field]: value } as QualitySettings;
  if (field !== 'preset') {
    const base = PRESETS[q.preset as Exclude<QualityPresetName, 'custom'>];
    if (!base) return next;
    let diverges = false;
    for (const k of Object.keys(next) as (keyof QualitySettings)[]) {
      if (k === 'preset') continue;
      if (next[k] !== base[k]) diverges = true;
    }
    next.preset = diverges ? 'custom' : q.preset;
  }
  return next;
}
