// MERIDIAN - render/wildlifeMesh.ts
// Ambient wildlife rendering: instanced birds (flapping via per-instance
// phase attribute, same injection pattern as the walking crowd) and ground
// animals (deer/hare scale, leg-swing shader). Matrices rewritten per frame
// from the sim state; zero per-frame allocations.

import * as THREE from 'three';
import type { Flock, Animal } from '../sim/wildlife';

const BIRD_MAT = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.9 });
const ANIMAL_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
const DEER_COLOR = new THREE.Color(0x7a5c3a);
const HARE_COLOR = new THREE.Color(0x8d8477);

function birdGeometry(): THREE.BufferGeometry {
  // merged body + V wings; wing tips move via aPhase in the vertex shader
  const body = new THREE.BoxGeometry(0.16, 0.12, 0.5);
  const wing = new THREE.BoxGeometry(1.1, 0.03, 0.26);
  wing.translate(0, 0, 0);
  const parts = [body, wing.clone().translate(0.6, 0.06, 0.05), wing.clone().translate(-0.6, 0.06, 0.05)];
  // manual merge (keep zero-dep: concat attributes of equal layout)
  const total = parts.reduce((a, g) => a + g.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const idx: number[] = [];
  let vo = 0, io = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, vo * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, vo * 3);
    const gi = g.getIndex()!;
    for (let i = 0; i < gi.count; i++) idx.push(gi.getX(i) + vo);
    vo += g.getAttribute('position').count;
    io += gi.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

function animalGeometry(): THREE.BufferGeometry {
  // quadruped: body + head + 4 legs; legs swing via aPhase (x sign picks side)
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.BoxGeometry(0.5, 0.5, 1.1);
  body.translate(0, 0.65, 0);
  parts.push(body);
  const head = new THREE.BoxGeometry(0.26, 0.3, 0.5);
  head.translate(0, 0.95, 0.72);
  parts.push(head);
  for (const [lx, lz] of [[-0.18, 0.38], [0.18, 0.38], [-0.18, -0.38], [0.18, -0.38]]) {
    const leg = new THREE.BoxGeometry(0.11, 0.5, 0.11);
    leg.translate(lx, 0.28, lz);
    parts.push(leg);
  }
  const total = parts.reduce((a, g) => a + g.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const idx: number[] = [];
  let vo = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, vo * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, vo * 3);
    const gi = g.getIndex()!;
    for (let i = 0; i < gi.count; i++) idx.push(gi.getX(i) + vo);
    vo += g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

function injectSwing(mat: THREE.Material, mode: 'bird' | 'leg'): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPhase;\nattribute float aSide;\nuniform float uAmp;')
      .replace('#include <begin_vertex>', mode === 'bird'
        ? `#include <begin_vertex>
// wing flap: tips rise and fall with the instance phase
transformed.y += sin(aPhase) * abs(transformed.x) * 0.55 * uAmp;
transformed.x *= 1.0 - 0.18 * (1.0 - abs(sin(aPhase)));`
        : `#include <begin_vertex>
// leg scissor by side band
float mrdSwing = sin(aPhase + aSide * 3.14159);
transformed.y += abs(mrdSwing) * 0.03 * uAmp;
transformed.x += mrdSwing * 0.10 * uAmp * step(abs(transformed.y - 0.28), 0.3);`);
    shader.uniforms.uAmp = { value: 1 };
    mat.userData.uAmp = shader.uniforms.uAmp;
  };
  mat.customProgramCacheKey = () => `wildlife-${mode}`;
}

export class WildlifeRenderer {
  private birds: THREE.InstancedMesh;
  private animals: THREE.InstancedMesh;
  private animalCap: number;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(scene: THREE.Scene, birdTotal: number, animalCap: number) {
    const bg = birdGeometry();
    const bPhase = new Float32Array(birdTotal);
    bg.setAttribute('aPhase', new THREE.InstancedBufferAttribute(bPhase, 1));
    const bMat = BIRD_MAT.clone();
    injectSwing(bMat, 'bird');
    this.birds = new THREE.InstancedMesh(bg, bMat, birdTotal);
    this.birds.frustumCulled = false;
    this.birds.count = birdTotal;
    scene.add(this.birds);

    this.animalCap = animalCap;
    const ag = animalGeometry();
    const aPhase = new Float32Array(animalCap);
    const aSide = new Float32Array(animalCap);
    for (let i = 0; i < animalCap; i++) aSide[i] = i % 2;
    ag.setAttribute('aPhase', new THREE.InstancedBufferAttribute(aPhase, 1));
    ag.setAttribute('aSide', new THREE.InstancedBufferAttribute(aSide, 1));
    const aMat = ANIMAL_MAT.clone();
    injectSwing(aMat, 'leg');
    this.animals = new THREE.InstancedMesh(ag, aMat, animalCap);
    this.animals.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(animalCap * 3), 3);
    this.animals.frustumCulled = false;
    this.animals.count = 0;
    scene.add(this.animals);
  }

  update(flocks: readonly Flock[], animals: readonly Animal[]): void {
    // birds: one instance per flock bird, oriented along its velocity
    let bi = 0;
    for (const f of flocks) {
      for (const b of f.birds) {
        if (bi >= this.birds.count) break;
        const yaw = Math.atan2(b.vx, b.vz);
        this.e.set(0, yaw, 0);
        this.q.setFromEuler(this.e);
        this.v.set(b.x, b.y, b.z);
        this.s.set(1, 1, 1);
        this.m.compose(this.v, this.q, this.s);
        this.birds.setMatrixAt(bi, this.m);
        (this.birds.geometry.getAttribute('aPhase') as THREE.InstancedBufferAttribute).setX(bi, b.phase);
        bi++;
      }
    }
    this.birds.count = bi;
    this.birds.instanceMatrix.needsUpdate = true;
    (this.birds.geometry.getAttribute('aPhase') as THREE.InstancedBufferAttribute).needsUpdate = true;

    // animals: scale by kind (hare smaller), oriented along heading
    let ai = 0;
    for (const a of animals) {
      if (ai >= this.animalCap) break;
      const scale = a.kind === 'deer' ? 1 : 0.45;
      this.e.set(0, a.heading, 0);
      this.q.setFromEuler(this.e);
      this.v.set(a.x, a.y, a.z);
      this.s.set(scale, scale, scale);
      this.m.compose(this.v, this.q, this.s);
      this.animals.setMatrixAt(ai, this.m);
      this.animals.setColorAt(ai, a.kind === 'deer' ? DEER_COLOR : HARE_COLOR);
      (this.animals.geometry.getAttribute('aPhase') as THREE.InstancedBufferAttribute).setX(ai, a.phase);
      ai++;
    }
    this.animals.count = ai;
    this.animals.instanceMatrix.needsUpdate = true;
    (this.animals.geometry.getAttribute('aPhase') as THREE.InstancedBufferAttribute).needsUpdate = true;
    if (this.animals.instanceColor) this.animals.instanceColor.needsUpdate = true;
  }

  setVisible(v: boolean): void {
    this.birds.visible = v;
    this.animals.visible = v;
  }

  dispose(): void {
    this.birds.geometry.dispose();
    (this.birds.material as THREE.Material).dispose();
    this.animals.geometry.dispose();
    (this.animals.material as THREE.Material).dispose();
  }
}
