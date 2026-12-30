// MERIDIAN - render/impactFx.ts
// One-shot impact bursts: glass shards + plastic fragments on hard collisions.
// Small CPU-integrated Points pool (240 particles) — trivial cost, spawned
// rarely, integrated with gravity and lifetime fade.

import * as THREE from 'three';

const MAX = 240;

export class ImpactFx {
  private points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;   // seconds remaining
  private maxLife: Float32Array;
  private size: Float32Array;
  private head = 0;
  private geom: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX);
    this.size = new Float32Array(MAX);
    const col = new Float32Array(MAX * 3);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -9999; // parked
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geom.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    this.geom.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geom.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(MAX), 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {},
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * 260.0 / max(1.0, -mv.z);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          if (length(d) > 0.5) discard;
          gl_FragColor = vec4(vColor, vAlpha);
        }
      `,
    });
    this.points = new THREE.Points(this.geom, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /** Emit a burst. intensity ~0.4 (scrape) .. 1.5 (wall slam). */
  spawn(x: number, y: number, z: number, intensity: number, dirX = 0, dirZ = 0): void {
    const n = Math.min(26, Math.round(8 + intensity * 14));
    for (let k = 0; k < n; k++) {
      const i = this.head;
      this.head = (this.head + 1) % MAX;
      const glass = k % 2 === 0;
      // cone biased along the impact direction and upward
      const a = Math.random() * Math.PI * 2;
      const up = 0.4 + Math.random() * 0.7;
      const sp = (1.6 + Math.random() * 4.2) * Math.min(1.6, intensity);
      this.vel[i * 3] = dirX * sp * 0.5 + Math.cos(a) * sp * 0.45;
      this.vel[i * 3 + 1] = up * sp;
      this.vel[i * 3 + 2] = dirZ * sp * 0.5 + Math.sin(a) * sp * 0.45;
      this.pos[i * 3] = x + (Math.random() - 0.5) * 0.4;
      this.pos[i * 3 + 1] = y + 0.15 + Math.random() * 0.35;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
      this.maxLife[i] = this.life[i] = 0.5 + Math.random() * 0.7;
      this.size[i] = (glass ? 0.035 : 0.05) * (0.7 + Math.random() * 0.8);
      const col = this.geom.getAttribute('aColor') as THREE.BufferAttribute;
      if (glass) col.setXYZ(i, 0.81, 0.89, 0.93);
      else col.setXYZ(i, 0.10 + Math.random() * 0.08, 0.11 + Math.random() * 0.06, 0.13 + Math.random() * 0.06);
      col.needsUpdate = true;
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const alpha = this.geom.getAttribute('aAlpha') as THREE.BufferAttribute;
    let alive = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      alive = true;
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= 9.8 * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02) {
        // ground bounce, lose energy
        this.pos[i * 3 + 1] = 0.02;
        this.vel[i * 3 + 1] *= -0.32;
        this.vel[i * 3] *= 0.6;
        this.vel[i * 3 + 2] *= 0.6;
      }
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -9999;
        alpha.setX(i, 0);
        continue;
      }
      alpha.setX(i, Math.min(1, this.life[i] / this.maxLife[i] * 1.6));
    }
    if (alive) {
      (this.geom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      alpha.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geom.dispose();
    this.mat.dispose();
    this.points.removeFromParent();
  }
}
