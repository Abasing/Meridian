// MERIDIAN - render/weathering.ts
// Procedural aircraft weathering: per-aircraft scratch/streak/panel-line
// maps generated on a canvas and used as roughness + subtle albedo overlays.
// Scratches alter material properties (roughness up), not just color.
// Different seeds produce different service histories.

export interface WeatheringMaps {
  roughnessMap: Texture;
  map: Texture;
}

import * as THREE from 'three';
import { CanvasTexture, RepeatWrapping, type Texture } from 'three';
import { Rng } from '../sim/math';

export function makeWeatheringMaps(seed: number, intensity: number): WeatheringMaps {
  const W = 512, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  const rng = new Rng(seed);

  // base: mid roughness gray
  ctx.fillStyle = '#787878';
  ctx.fillRect(0, 0, W, H);

  // subtle blotches (faded paint patches)
  for (let i = 0; i < 26 * intensity; i++) {
    const g = Math.round(96 + rng.range(-26, 26));
    ctx.fillStyle = `rgba(${g},${g},${g},0.5)`;
    ctx.beginPath();
    ctx.ellipse(rng.range(0, W), rng.range(0, H), rng.range(14, 70), rng.range(10, 44), rng.range(0, Math.PI), 0, Math.PI * 2);
    ctx.fill();
  }

  // panel lines: vertical + horizontal seams (darker = smoother polish or oil)
  ctx.strokeStyle = 'rgba(40,40,44,0.85)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 9; i++) {
    const x = Math.round((i + rng.range(0.2, 0.8)) * W / 9);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + rng.range(-6, 6), H); ctx.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const y = Math.round((i + 0.5) * H / 6);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y + rng.range(-4, 4)); ctx.stroke();
  }

  // rivet rows along panel lines
  ctx.fillStyle = 'rgba(30,30,34,0.9)';
  for (let i = 0; i < 9; i++) {
    const x = Math.round((i + 0.5) * W / 9);
    for (let y = 8; y < H; y += 18) {
      ctx.fillRect(x - 1 + rng.range(-1, 1), y, 2, 2);
    }
  }

  // exhaust streaks: dark horizontal fades behind engines
  for (let i = 0; i < 5; i++) {
    const y = rng.range(0, H);
    const grad = ctx.createLinearGradient(0, y, W * 0.6, y + rng.range(-20, 20));
    grad.addColorStop(0, `rgba(20,18,16,${0.5 * intensity})`);
    grad.addColorStop(1, 'rgba(20,18,16,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y - rng.range(3, 9), W * 0.6, rng.range(6, 18));
  }

  // scratches: bright thin lines (bare metal = LOW roughness) + chipped paint
  for (let i = 0; i < 60 * intensity; i++) {
    const x0 = rng.range(0, W), y0 = rng.range(0, H);
    const a = rng.range(0, Math.PI * 2), l = rng.range(4, 26);
    ctx.strokeStyle = `rgba(${Math.round(150 + rng.range(0, 60))},${Math.round(150 + rng.range(0, 60))},${Math.round(155 + rng.range(0, 55))},${rng.range(0.5, 0.9)})`;
    ctx.lineWidth = rng.range(0.5, 1.2);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + Math.cos(a) * l, y0 + Math.sin(a) * l);
    ctx.stroke();
  }

  // oil streaks from panel junctions
  for (let i = 0; i < 8 * intensity; i++) {
    const x = rng.range(0, W), y = rng.range(0, H);
    const grad = ctx.createLinearGradient(x, y, x + rng.range(-8, 8), y + rng.range(30, 90));
    grad.addColorStop(0, 'rgba(24,20,14,0.55)');
    grad.addColorStop(1, 'rgba(24,20,14,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - 2, y, 4, rng.range(30, 90));
  }

  // dust on lower surfaces (bottom third)
  const dust = ctx.createLinearGradient(0, H * 0.6, 0, H);
  dust.addColorStop(0, 'rgba(90,80,60,0)');
  dust.addColorStop(1, `rgba(90,80,60,${0.4 * intensity})`);
  ctx.fillStyle = dust;
  ctx.fillRect(0, H * 0.6, W, H * 0.4);

  const rough = new CanvasTexture(c);
  // roughness maps are data — keep linear (default NoColorSpace is correct)
  rough.wrapS = rough.wrapT = RepeatWrapping;

  // albedo overlay: same canvas but desaturated + darker (multiply layer)
  const c2 = document.createElement('canvas');
  c2.width = W; c2.height = H;
  const ctx2 = c2.getContext('2d')!;
  ctx2.fillStyle = '#ffffff';
  ctx2.fillRect(0, 0, W, H);
  ctx2.globalAlpha = 0.55;
  ctx2.drawImage(c, 0, 0);
  const map = new CanvasTexture(c2);
  // albedo overlay — must be flagged sRGB or it darkens under color management
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = RepeatWrapping;

  return { roughnessMap: rough, map };
}
