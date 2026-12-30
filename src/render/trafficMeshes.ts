// MERIDIAN - render/trafficMeshes.ts
// Cheap kinematic meshes for ambient traffic + parked cars. Instanced per
// kind with per-instance color; positions driven by sim/traffic.ts each frame.
// These are scenery: no physics bodies, no interior, 1 LOD.

import * as THREE from 'three';

const CAR_COLORS = [0x8a919c, 0x3d6fa8, 0x9d2f45, 0x2f6f4f, 0xc2701e, 0x5a5e66, 0xd8d4cc, 0x22303c];

interface KindShape { body: [number, number, number]; cabin: [number, number, number]; cabinY: number; wheelR: number; }

const SHAPES: Record<string, KindShape> = {
  car: { body: [4.3, 0.75, 1.75], cabin: [2.2, 0.6, 1.55], cabinY: 0.95, wheelR: 0.32 },
  van: { body: [5.2, 1.35, 1.95], cabin: [1.6, 0.7, 1.8], cabinY: 1.45, wheelR: 0.36 },
  truck: { body: [6.4, 1.5, 2.2], cabin: [1.9, 0.95, 2.05], cabinY: 1.6, wheelR: 0.45 },
};

export class TrafficRenderer {
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private group = new THREE.Group();
  private color = new THREE.Color();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);
  private pedMesh: THREE.InstancedMesh | null = null;
  private walkAmp = { value: 1 };

  constructor(scene: THREE.Scene) {
    for (const [kind, sh] of Object.entries(SHAPES)) {
      const geoms: THREE.BufferGeometry[] = [];
      // body box
      const body = new THREE.BoxGeometry(...sh.body);
      body.translate(0, sh.body[1] / 2 + 0.18, 0);
      geoms.push(body);
      // cabin box
      const cabin = new THREE.BoxGeometry(...sh.cabin);
      cabin.translate(-sh.body[0] * 0.1, sh.cabinY + sh.cabin[1] / 2 - 0.3, 0);
      geoms.push(cabin);
      // wheels (4 cylinders merged into one geometry)
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const w = new THREE.CylinderGeometry(sh.wheelR, sh.wheelR, 0.22, 10);
          w.rotateX(Math.PI / 2);
          w.translate(sx * sh.body[0] * 0.32, sh.wheelR, sz * (sh.body[2] / 2 - 0.02));
          geoms.push(w);
        }
      }
      const merged = TrafficRenderer.merge(geoms);
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.25 });
      const count = kind === 'truck' ? 8 : kind === 'van' ? 8 : 16;
      const inst = new THREE.InstancedMesh(merged, mat, count);
      inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
      inst.castShadow = true;
      inst.frustumCulled = false;
      inst.count = 0;
      this.meshes[kind] = inst;
      this.group.add(inst);
    }
    scene.add(this.group);
  }

  static merge(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
    // minimal non-indexed merge (no three-utils dependency)
    let total = 0;
    for (const g of geoms) { g.toNonIndexed(); total += g.getAttribute('position').count; }
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    let o = 0;
    for (const g of geoms) {
      const gp = g.getAttribute('position').array as Float32Array;
      pos.set(gp, o * 3);
      const gn = (g.getAttribute('normal')?.array ?? new Float32Array(gp.length)) as Float32Array;
      nor.set(gn, o * 3);
      o += g.getAttribute('position').count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    for (const g of geoms) g.dispose();
    return out;
  }

  /**
   * Sync instanced transforms with the traffic sim.
   * @param moving active ambient vehicles (headingRad = sim heading atan2(dz,dx))
   * @param parked stationary cars (rendered always, offset for free)
   */
  update(
    moving: readonly { x: number; z: number; headingRad: number; kind: string; colorIdx: number; y?: number }[],
    heightAt: (x: number, z: number) => number,
    parked?: readonly { x: number; z: number; headingRad: number; kind: string; colorIdx: number }[],
  ): void {
    const counts: Record<string, number> = {};
    const agents: Array<{ x: number; z: number; headingRad: number; kind: string; colorIdx: number; y?: number }> =
      parked?.length ? [...parked, ...moving] : [...moving];
    for (const a of agents) {
      const kind = SHAPES[a.kind] ? a.kind : 'car';
      const inst = this.meshes[kind];
      const i = counts[kind] ?? 0;
      if (i >= inst.instanceMatrix.count) continue;
      const y = a.y ?? heightAt(a.x, a.z);
      // sim heading atan2(dz,dx) -> yaw around +Y (forward +X)
      this.q.setFromAxisAngle(this.up, -a.headingRad);
      this.p.set(a.x, y, a.z);
      this.m.compose(this.p, this.q, this.s);
      inst.setMatrixAt(i, this.m);
      const col = CAR_COLORS[a.colorIdx % CAR_COLORS.length];
      this.color.setHex(col);
      inst.setColorAt(i, this.color);
      counts[kind] = i + 1;
    }
    for (const [kind, inst] of Object.entries(this.meshes)) {
      inst.count = counts[kind] ?? 0;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const inst of Object.values(this.meshes)) {
      inst.geometry.dispose();
      (inst.material as THREE.Material).dispose();
    }
    if (this.pedMesh) {
      this.pedMesh.geometry.dispose();
      (this.pedMesh.material as THREE.Material).dispose();
    }
    this.group.removeFromParent();
  }

  /**
   * Place the static sidewalk population once (deterministic layout from
   * sim/traffic.pedestrians). Static poses — an honest limitation until
   * walk-cycle instancing lands.
   */
  /**
   * Sync the walking crowd (per frame): walk-cycle shader (legs scissor,
   * arms counter-swing, bob) + per-instance transforms and phases.
   */
  syncPedestrians(
    walkers: readonly { x: number; z: number; headingRad: number; colorIdx: number; scale: number; phase: number }[],
    heightAt: (x: number, z: number) => number,
  ): void {
    if (!walkers.length) return;
    if (!this.pedMesh) {
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uWalkAmp = this.walkAmp;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uWalkAmp;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
float mrdSide = sign(position.x + 0.0001);
float mrdLeg = step(position.y, 0.64) * step(0.0, position.y);
float mrdArm = step(0.85, position.y) * step(0.17, abs(position.x)) * step(abs(position.x), 0.36);
float mrdSwing = sin(aPhase + mrdSide * 3.14159);
transformed.z += mrdSwing * 0.145 * mrdLeg * (1.0 - position.y / 0.64) * uWalkAmp;
transformed.z -= mrdSwing * 0.085 * mrdArm * uWalkAmp;
transformed.y += abs(sin(aPhase)) * 0.022 * uWalkAmp;
transformed.x += cos(aPhase + mrdSide) * 0.006 * uWalkAmp * mrdArm;`);
      };
      mat.customProgramCacheKey = () => 'meridian-ped-walk';
      const inst = new THREE.InstancedMesh(buildPedestrianGeometry(), mat, walkers.length);
      inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(walkers.length * 3), 3);
      inst.castShadow = true;
      inst.frustumCulled = false;
      inst.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(walkers.length), 1));
      const PED_COLORS = [0x3d4048, 0x5c4a3a, 0x2f4a5c, 0x54325a, 0x5c5c3a, 0x8a5c48, 0x36485e, 0x4a3d50];
      for (let i = 0; i < walkers.length; i++) {
        this.color.setHex(PED_COLORS[walkers[i].colorIdx % PED_COLORS.length]);
        inst.setColorAt(i, this.color);
      }
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.pedMesh = inst;
      this.group.add(inst);
    }
    const inst = this.pedMesh;
    const phaseAttr = inst.geometry.getAttribute('aPhase') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < walkers.length; i++) {
      const pd = walkers[i];
      this.q.setFromAxisAngle(this.up, -pd.headingRad);
      this.p.set(pd.x, heightAt(pd.x, pd.z), pd.z);
      this.s.set(pd.scale, pd.scale, pd.scale);
      this.m.compose(this.p, this.q, this.s);
      inst.setMatrixAt(i, this.m);
      phaseAttr.array[i] = pd.phase;
    }
    this.s.set(1, 1, 1);
    inst.instanceMatrix.needsUpdate = true;
    phaseAttr.needsUpdate = true;
  }
}

// module-level pedestrian geometry (built once, shared)
function buildPedestrianGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mk = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push(g);
  };
  mk(0.34, 0.52, 0.2, 0, 1.06, 0);   // torso
  mk(0.2, 0.22, 0.2, 0, 1.5, 0);     // head
  mk(0.12, 0.55, 0.13, -0.1, 0.36, 0); // left leg
  mk(0.12, 0.55, 0.13, 0.1, 0.36, 0);  // right leg
  mk(0.1, 0.42, 0.11, -0.24, 1.1, 0);  // left arm
  mk(0.1, 0.42, 0.11, 0.24, 1.1, 0);   // right arm
  return TrafficRenderer.merge(parts);
}
