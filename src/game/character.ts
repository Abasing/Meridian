// MERIDIAN - game/character.ts
// On-foot player character: procedural humanoid rig, kinematic terrain-following
// movement, walk-cycle animation.
//
// Directive §13 honesty note: this is a procedural walk cycle (sin-driven limb
// swing + bob + idle sway), NOT motion matching — no motion-matched assets
// exist in this project. It degrades gracefully by design: state transitions
// (idle/walk/run) blend via phase-continuity, look-at and IK land when assets
// do. Forward = +X rotated by heading around +Y (physics convention).

import * as THREE from 'three';

export interface FootInput {
  /** -1 back .. +1 forward */
  forward: number;
  /** -1 right .. +1 left (turn rate) */
  turn: number;
  sprint: boolean;
}

const WORLD_EDGE = 4850;

export class CharacterRig {
  readonly root = new THREE.Group();
  /** heading: radians from +X around +Y */
  heading = 0;
  private x = 0;
  private z = 0;
  private groundY = 0;
  private phase = 0;
  private torso: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private legL: THREE.Group;
  private legR: THREE.Group;
  private head: THREE.Group;
  private mats: THREE.Material[] = [];

  constructor(scene: THREE.Scene, x: number, z: number, heading = 0) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    const suit = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.85, metalness: 0.1 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9a17d, roughness: 0.7 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xe0a13a, roughness: 0.6, metalness: 0.3 });
    const pack = new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.9 });
    this.mats.push(suit, skin, accent, pack);

    const box = (w: number, h: number, d: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.castShadow = true;
      return mesh;
    };
    const joint = (parent: THREE.Object3D, y: number, z: number) => {
      const g = new THREE.Group();
      g.position.set(0, y, z);
      parent.add(g);
      return g;
    };

    // root sits at the ground; torso pivot at hip height 0.92
    this.torso = joint(this.root, 0, 0);
    const torsoMesh = box(0.42, 0.62, 0.24, suit);
    torsoMesh.position.y = 0.31;
    this.torso.add(torsoMesh);
    // racing-team stripe
    const stripe = box(0.44, 0.1, 0.26, accent);
    stripe.position.y = 0.5;
    this.torso.add(stripe);
    // backpack (expedition kit)
    const backpack = box(0.3, 0.4, 0.14, pack);
    backpack.position.set(0, 0.34, 0.16);
    this.torso.add(backpack);

    this.head = joint(this.torso, 0.66, 0);
    const headMesh = box(0.2, 0.22, 0.2, skin);
    headMesh.position.y = 0.1;
    this.head.add(headMesh);
    // helmet + visor
    const helmet = box(0.24, 0.12, 0.24, suit);
    helmet.position.y = 0.18;
    const visor = box(0.16, 0.05, 0.02, pack);
    visor.position.set(0, 0.1, -0.11);
    this.head.add(helmet, visor);

    // arms pivot at shoulders, hang down
    const mkArm = (side: number) => {
      const a = joint(this.torso, 0.56, 0);
      a.position.z = side * 0.28;
      const upper = box(0.11, 0.3, 0.11, suit);
      upper.position.y = -0.15;
      const fore = box(0.1, 0.28, 0.1, skin);
      fore.position.y = -0.42;
      a.add(upper, fore);
      return a;
    };
    this.armL = mkArm(-1);
    this.armR = mkArm(1);

    // legs pivot at hips
    const mkLeg = (side: number) => {
      const l = joint(this.torso, 0.02, 0);
      l.position.z = side * 0.12;
      const thigh = box(0.14, 0.42, 0.14, suit);
      thigh.position.y = -0.21;
      const shin = box(0.12, 0.42, 0.12, pack);
      shin.position.y = -0.6;
      const boot = box(0.13, 0.1, 0.22, accent);
      boot.position.set(0, -0.84, -0.04);
      l.add(thigh, shin, boot);
      return l;
    };
    this.legL = mkLeg(-1);
    this.legR = mkLeg(1);

    scene.add(this.root);
    this.root.position.set(x, 0, z);
  }

  get position(): { x: number; y: number; z: number } {
    return { x: this.x, y: this.groundY, z: this.z };
  }

  /**
   * Step the character. Returns distance walked this step (m).
   * @param terrainHeight ground height sampler (must match the world model)
   */
  step(dt: number, input: FootInput, terrainHeight: (x: number, z: number) => number): number {
    const turnRate = 2.4;
    this.heading += input.turn * turnRate * dt;
    const speed = input.forward * (input.sprint ? 6.8 : 3.4);
    const dx = Math.cos(this.heading) * speed * dt;
    const dz = -Math.sin(this.heading) * speed * dt;
    this.x = Math.max(-WORLD_EDGE, Math.min(WORLD_EDGE, this.x + dx));
    this.z = Math.max(-WORLD_EDGE, Math.min(WORLD_EDGE, this.z + dz));

    const moved = Math.abs(speed) > 0.05 && (Math.abs(dx) + Math.abs(dz)) > 1e-6;
    const sprinting = input.sprint && moved;
    if (moved) this.phase += Math.abs(speed) * dt * 2.4;
    else this.phase += dt * 1.2; // idle sway keeps phase alive

    this.groundY = terrainHeight(this.x, this.z);
    const bob = moved ? Math.abs(Math.sin(this.phase)) * 0.06 : Math.sin(this.phase * 0.8) * 0.012;
    this.root.position.set(this.x, this.groundY + bob, this.z);
    this.root.rotation.y = this.heading;

    // limb swing: legs oppose arms; sprint lengthens stride
    const swing = moved ? Math.sin(this.phase) * (sprinting ? 0.85 : 0.55) : Math.sin(this.phase * 0.8) * 0.045;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.armL.rotation.x = -swing * 0.8;
    this.armR.rotation.x = swing * 0.8;
    // lean into motion
    this.torso.rotation.x = moved ? (sprinting ? 0.12 : 0.06) : 0;
    this.head.rotation.y = Math.sin(this.phase * 0.35) * (moved ? 0.06 : 0.2); // scanning look-around
    return moved ? Math.hypot(dx, dz) : 0;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const m of this.mats) m.dispose();
  }
}
