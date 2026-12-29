// MERIDIAN - physics/world.ts
// Rapier world wrapper: layers, ground management, fixed-timestep stepping.
// Rapier selected via measured benchmark (docs/OPEN_SOURCE_RESEARCH.md).

import RAPIER from '@dimforge/rapier3d-compat';

export const LAYER = {
  GROUND: 0,
  VEHICLE: 1,
  PROP: 2,
  AIRCRAFT: 3,
} as const;

export const DT = 1 / 120; // fixed physics timestep (Hz)
export const MAX_SUBSTEPS = 6;

export async function initRapier(): Promise<typeof RAPIER> {
  await RAPIER.init();
  return RAPIER;
}

export class PhysicsWorld {
  readonly rapier: typeof RAPIER;
  readonly world: RAPIER.World;

  constructor(rapier: typeof RAPIER, gravity = { x: 0, y: -9.81, z: 0 }) {
    this.rapier = rapier;
    this.world = new rapier.World(gravity);
    this.world.timestep = DT;
    // Rapier integrates collider friction per contact pair; our tire model
    // handles grip per-wheel dynamically (see physics/vehicle.ts).
  }

  step(): void {
    this.world.step();
  }

  /** Flat ground collider (temporary until heightfield chunks land). */
  addFlatGround(halfSize = 4000, topY = 0, friction = 1.0): RAPIER.Collider {
    const body = this.world.createRigidBody(this.rapier.RigidBodyDesc.fixed());
    const col = this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(halfSize, 0.5, halfSize)
        .setTranslation(0, topY - 0.5, 0)
        .setFriction(friction)
        .setCollisionGroups(groups(LAYER.GROUND, [LAYER.GROUND, LAYER.VEHICLE, LAYER.PROP, LAYER.AIRCRAFT])),
      body,
    );
    return col;
  }

  addBoxCollider(hx: number, hy: number, hz: number, x: number, y: number, z: number, layer = LAYER.PROP): RAPIER.Collider {
    const body = this.world.createRigidBody(this.rapier.RigidBodyDesc.fixed().setTranslation(x, y, z));
    return this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(hx, hy, hz)
        .setCollisionGroups(groups(layer, [LAYER.GROUND, LAYER.VEHICLE, LAYER.PROP, LAYER.AIRCRAFT])),
      body,
    );
  }
}

/** Rapier interaction groups: membership + filter in one u32. */
export function groups(self: number, collidesWith: readonly number[]): number {
  let filter = 0;
  for (const l of collidesWith) filter |= 1 << l;
  return ((self & 0xffff) << 16) | (filter & 0xffff);
}

export function stepWorldFixed(world: PhysicsWorld, frameDt: number, onStep?: () => void): number {
  let steps = 0;
  world.world.timestep = DT;
  // accumulator kept by caller via closure state if needed; simple: clamp to max
  const n = Math.min(MAX_SUBSTEPS, Math.round(frameDt / DT));
  for (let i = 0; i < n; i++) {
    onStep?.();
    world.step();
    steps++;
  }
  return steps;
}
