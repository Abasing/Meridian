// MERIDIAN - render/smokeFx.ts
// Engine-damage smoke: soft gray puffs rising from the hood, rate and darkness
// scale with engine damage. CPU-integrated Points pool (90 particles) — cheap,
// spawned continuously at a low rate.

import * as THREE from 'three';

const MAX = 90;

export class SmokeFx {
  private points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private size: Float32Array;
  private head = 0;
  private geom: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  private acc = 0;
  private emitter: { x: number; y: number; z: number; intensity: number; darkness: number } | null = null;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX);
    this.size = new Float32Array(MAX);
    const col = new Float32Array(MAX * 3);
    const alpha = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -9999;
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geom.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    this.geom.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geom.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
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
          gl_PointSize = aSize * 320.0 / max(1.0, -mv.z);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float soft = smoothstep(0.5, 0.12, length(d));
          gl_FragColor = vec4(vColor, vAlpha * soft);
        }
      `,
    });
    this.points = new THREE.Points(this.geom, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /** Set the active emitter; null stops emission (existing puffs fade out). */
  setEmitter(x: number, y: number, z: number, intensity: number, darkness: number): void {
    this.emitter = intensity > 0.01 ? { x, y, z, intensity, darkness } : null;
  }

  update(dt: number, windX = 0.6, windZ = 0.3): void {
    // emit
    if (this.emitter) {
      this.acc += dt * (4 + this.emitter.intensity * 10);
      while (this.acc >= 1) {
        this.acc -= 1;
        const i = this.head;
        this.head = (this.head + 1) % MAX;
        const e = this.emitter;
        this.pos[i * 3] = e.x + (Math.random() - 0.5) * 0.35;
        this.pos[i * 3 + 1] = e.y + 0.55 + Math.random() * 0.2;
        this.pos[i * 3 + 2] = e.z + (Math.random() - 0.5) * 0.35;
        this.vel[i * 3] = windX * 0.4 + (Math.random() - 0.5) * 0.4;
        this.vel[i * 3 + 1] = 1.1 + Math.random() * 0.7;
        this.vel[i * 3 + 2] = windZ * 0.4 + (Math.random() - 0.5) * 0.4;
        this.maxLife[i] = this.life[i] = 1.4 + Math.random() * 0.9;
        this.size[i] = 0.1 + Math.random() * 0.06;
        const g = 0.62 - e.darkness * 0.4;
        (this.geom.getAttribute('aColor') as THREE.BufferAttribute).setXYZ(i, g, g, g * 1.04);
      }
    }
    // integrate
    const alpha = this.geom.getAttribute('aAlpha') as THREE.BufferAttribute;
    const col = this.geom.getAttribute('aColor') as THREE.BufferAttribute;
    let alive = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      alive = true;
      this.life[i] -= dt;
      this.size[i] += dt * 0.4; // puffs expand as they rise
      this.vel[i * 3 + 1] += dt * 0.5; // buoyancy
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      alpha.setX(i, Math.sin(t * Math.PI) * 0.34);
      // dark puffs lighten as they disperse
      const c = col.getY(i);
      col.setXYZ(i, c + (1 - t) * 0.18, c + (1 - t) * 0.18, (c + (1 - t) * 0.18) * 1.04);
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -9999;
        alpha.setX(i, 0);
      }
    }
    if (alive) {
      (this.geom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.geom.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      alpha.needsUpdate = true;
      col.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geom.dispose();
    this.mat.dispose();
    this.points.removeFromParent();
  }
}
