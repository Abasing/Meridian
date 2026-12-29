// MERIDIAN - physics/vehicle.ts
// Vehicle entity: Rapier DynamicRayCastVehicleController + our drivetrain
// (sim/engine.ts) + surface-dependent grip (sim/surface.ts) + stability
// assists (formulas adopted from icurtis1/raycast-vehicle, MIT).
//
// Coordinate convention: physics forward = +X, up = +Y, right = -Z... actually
// right = +Z is "left"; we use axle = Z and steering sign consistent with that.

import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from './world';
import { LAYER } from './world';
import { Drivetrain, makePistonEngine, makeStreetGearbox, makeSportGearbox, defaultDrivetrainState, type EngineParams, type GearboxParams } from '../sim/engine';
import { evaluateSurface, makeSurfaceState, type SurfaceState, TireCompound } from '../sim/surface';
import { clamp, lerp } from '../sim/math';

export interface VehicleSpec {
  id: string;
  name: string;
  massKg: number;
  /** chassis half-extents (x=length/2, y=height/2, z=width/2). */
  halfExtents: { x: number; y: number; z: number };
  comOffsetY: number; // negative = lower (stability)
  wheel: { radius: number; width: number; restLength: number; maxTravel: number };
  suspension: { stiffness: number; dampingCompression: number; dampingRelaxation: number; maxForce: number };
  /** wheel connection points in chassis space [x, y, z] (FL, FR, RL, RR). */
  wheelConns: Array<[number, number, number]>;
  steerMax: number;
  brakeTorque: number;
  handbrakeTorque: number;
  engine: EngineParams;
  gearbox: GearboxParams;
  drivetrain: 'rwd' | 'fwd' | 'awd';
  defaultTires: TireCompound;
  /** downforce coefficient (N per (m/s)^2). */
  downforceCoeff: number;
  /** aerodynamic drag coefficient ~ F = cd*0.5*rho*A*v^2 collapsed. */
  dragCoeff: number;
}

export interface VehicleInput {
  throttle: number;    // 0..1
  brake: number;       // 0..1
  steer: number;       // -1..1 (positive = steer left around +Y)
  handbrake: boolean;
}

const BASE_FRICTION_SLIP = 2.6; // Rapier frictionSlip scale at grip=1.0

export class VehicleEntity {
  readonly spec: VehicleSpec;
  readonly body: RAPIER.RigidBody;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly drivetrain: Drivetrain;
  private surfaceState: SurfaceState;
  private tireCompound: TireCompound;

  // runtime state
  private steerAngle = 0;
  private airtime = 0;
  private landingScale = 1;
  private wheelSpin = [0, 0, 0, 0];

  // telemetry (HUD/audio consume)
  telemetry = {
    speedKmh: 0, rpm: 0, gear: 0, boost: 0, coolant: 82,
    slipRatio: 0, slipAngle: 0, wheelContacts: 4, suspensionLoads: [0, 0, 0, 0] as number[],
    lateralG: 0, longitudinalG: 0, engineLoad: 0,
  };

  constructor(world: PhysicsWorld, spec: VehicleSpec, spawn: { x: number; y: number; z: number }) {
    this.spec = spec;
    this.drivetrain = new Drivetrain(spec.engine, spec.gearbox, defaultDrivetrainState());
    this.surfaceState = makeSurfaceState();
    this.tireCompound = spec.defaultTires;

    const r = world.rapier;
    const he = spec.halfExtents;
    const bodyDesc = r.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y, spawn.z)
      .setCanSleep(false);
    this.body = world.world.createRigidBody(bodyDesc);
    // box inertia about COM (principal axes): m/12 * (sum of squared extents)
    const m = spec.massKg;
    const ix = (m / 12) * (Math.pow(2 * he.y, 2) + Math.pow(2 * he.z, 2));
    const iy = (m / 12) * (Math.pow(2 * he.x, 2) + Math.pow(2 * he.z, 2));
    const iz = (m / 12) * (Math.pow(2 * he.x, 2) + Math.pow(2 * he.y, 2));
    const colliderDesc = r.ColliderDesc.cuboid(he.x, he.y, he.z)
      .setMassProperties(m, { x: 0, y: spec.comOffsetY, z: 0 }, { x: ix, y: iy, z: iz }, { w: 1, x: 0, y: 0, z: 0 })
      .setFriction(0.4)
      .setCollisionGroups(((LAYER.VEHICLE & 0xffff) << 16) | (0xffff & 0xffff));
    world.world.createCollider(colliderDesc, this.body);

    this.controller = world.world.createVehicleController(this.body);
    for (const [cx, cy, cz] of spec.wheelConns) {
      this.controller.addWheel(
        { x: cx, y: cy, z: cz },
        { x: 0, y: -1, z: 0 },
        { x: 0, y: 0, z: 1 },
        spec.wheel.restLength,
        spec.wheel.radius,
      );
      const i = this.controller.numWheels() - 1;
      this.controller.setWheelSuspensionStiffness(i, spec.suspension.stiffness);
      this.controller.setWheelSuspensionCompression(i, spec.suspension.dampingCompression);
      this.controller.setWheelSuspensionRelaxation(i, spec.suspension.dampingRelaxation);
      this.controller.setWheelMaxSuspensionForce(i, spec.suspension.maxForce);
      this.controller.setWheelMaxSuspensionTravel(i, spec.wheel.maxTravel);
      this.controller.setWheelFrictionSlip(i, BASE_FRICTION_SLIP);
      this.controller.setWheelSideFrictionStiffness(i, 1.0);
    }
  }

  /** Surface under the vehicle (world streaming supplies this per region). */
  setSurfaceState(st: SurfaceState): void { this.surfaceState = st; }
  setTires(c: TireCompound): void { this.tireCompound = c; }
  get tires(): TireCompound { return this.tireCompound; }

  get position(): { x: number; y: number; z: number } {
    const p = this.body.translation();
    return { x: p.x, y: p.y, z: p.z };
  }

  get rotationQuat(): { x: number; y: number; z: number; w: number } {
    return this.body.rotation() as { x: number; y: number; z: number; w: number };
  }

  /** Forward vector in world space (physics forward = local +X). */
  forwardVec(out = { x: 0, y: 0, z: 0 }): { x: number; y: number; z: number } {
    const q = this.rotationQuat;
    // rotate (1,0,0) by quaternion: column 0 of the rotation matrix
    out.x = 1 - 2 * (q.y * q.y + q.z * q.z);
    out.y = 2 * (q.x * q.y + q.w * q.z);
    out.z = 2 * (q.x * q.z - q.w * q.y);
    return out;
  }

  /** Y component of the body's up axis (1 = upright, -1 = flipped). */
  bodyUpY(): number {
    const q = this.rotationQuat;
    return 1 - 2 * (q.x * q.x + q.z * q.z);
  }

  /** Per-frame physics update. Called inside the fixed-timestep loop before world.step(). */
  step(dt: number, input: VehicleInput): void {
    const spec = this.spec;
    const body = this.body;
    const v = body.linvel();
    const fwd = this.forwardVec();
    const forwardSpeed = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z;
    const rightSpeed = v.x * -fwd.z + v.z * fwd.x; // perpendicular in ground plane
    const wheelOmega = forwardSpeed / spec.wheel.radius;

    // --- surface grip this tick
    const surf = evaluateSurface(this.surfaceState, this.tireCompound, spec.massKg);

    // --- airborne tracking + landing grip fade (icurtis1)
    let contacts = 0;
    const loads = [0, 0, 0, 0];
    for (let i = 0; i < this.controller.numWheels(); i++) {
      if (this.controller.wheelIsInContact(i)) {
        contacts++;
        const f = this.controller.wheelSuspensionForce(i);
        loads[i] = f ?? 0;
      }
    }
    if (contacts === 0) this.airtime += dt;
    else {
      if (this.airtime > 0.15) this.landingScale = 0.4;
      this.airtime = 0;
    }
    this.landingScale = Math.min(1, this.landingScale + dt / 0.35 * 0.6);

    // --- steering: speed-sensitive, smoothed
    const speedFactor = 1 / (1 + Math.abs(forwardSpeed) * 0.042);
    const targetSteer = input.steer * spec.steerMax * (0.3 + 0.7 * speedFactor) * Math.sign(forwardSpeed >= 0 ? 1 : -1);
    this.steerAngle = lerp(this.steerAngle, targetSteer, clamp(dt * 9, 0, 1));

    // --- drivetrain
    const loadFrac = clamp(Math.abs(rightSpeed * 0), 0, 1); // slope load arrives later via world
    this.drivetrain.step(dt, input.throttle, wheelOmega, loadFrac);
    const axleTorque = this.drivetrain.wheelTorqueNm();
    const driven = spec.drivetrain === 'awd' ? 4 : 2;
    const perWheelForce = axleTorque / spec.wheel.radius / driven;

    // --- per-wheel application
    const staticLoad = (spec.massKg * 9.81) / 4;
    let frontLoad = loads[0] + loads[1];
    const nominalAxleLoad = (spec.massKg * 9.81) / 2;
    // anti-wheelie (icurtis1): clamp engine force by front load
    const antiWheelie = clamp(frontLoad / (nominalAxleLoad * 0.4), 0.35, 1);
    // reverse handling: torque sign follows forward direction when reversing gear engaged
    const driveForce = perWheelForce * antiWheelie * (this.drivetrain.state.gear === -1 ? -1 : 1);

    let slipAccum = 0;
    for (let i = 0; i < this.controller.numWheels(); i++) {
      const isFront = i < 2;
      const isDriven = spec.drivetrain === 'awd' ? true : (spec.drivetrain === 'rwd' ? i >= 2 : i < 2);

      // steering (Ackermann-lite: inner wheel slightly sharper)
      const steerBase = isFront ? this.steerAngle : 0;
      if (isFront) {
        const ackermann = Math.sign(steerBase) * 0.12; // rough differential steer
        this.controller.setWheelSteering(i, steerBase + ackermann * (i === 0 ? 1 : -1));
      }

      // engine force with load-cap (grip loss under spikes)
      let engForce = 0;
      if (isDriven && contacts > 0) {
        const load = loads[i] || staticLoad;
        const loadCap = Math.min(1, (2.0 * staticLoad) / Math.max(1, load));
        engForce = driveForce * loadCap;
      }
      this.controller.setWheelEngineForce(i, engForce);

      // brakes
      let brakeTq = input.brake * spec.brakeTorque;
      if (input.handbrake && i >= 2) brakeTq = spec.handbrakeTorque;
      this.controller.setWheelBrake(i, brakeTq);

      // grip: surface × compound; reduce lateral grip on handbrake (drift)
      let slip = BASE_FRICTION_SLIP * surf.grip;
      if (input.handbrake && i >= 2) slip *= 0.42;
      slip *= this.landingScale;
      // tire load sensitivity (icurtis1)
      const load = loads[i] || staticLoad;
      const loadScale = Math.min(1, (2.0 * staticLoad) / Math.max(1, load));
      slip *= loadScale;
      this.controller.setWheelFrictionSlip(i, slip);
      // side stiffness from compound behavior on surface (racing slicks slide more on gravel)
      this.controller.setWheelSideFrictionStiffness(i, clamp(0.85 + surf.grip * 0.15, 0.8, 1.1));

      // wheel spin for visuals + audio
      const contact = this.controller.wheelIsInContact(i);
      const spinOmega = contact ? wheelOmega : wheelOmega * 0.4 + (engForce / spec.wheel.radius) * 0.001;
      this.wheelSpin[i] += spinOmega * dt;
      slipAccum += Math.abs(forwardSpeed > 1 ? (spinOmega * spec.wheel.radius - forwardSpeed) / Math.max(1, Math.abs(forwardSpeed)) : 0);
    }

    // --- downforce + aero drag (chassis-level)
    // NOTE: Rapier's addForce() PERSISTS across steps; per-tick forces must be
    // applied as impulses (force * dt) or accumulated forces wreck the sim.
    const speed = Math.hypot(v.x, v.z);
    if (contacts > 0) {
      const df = spec.downforceCoeff * speed * speed * dt;
      body.applyImpulse({ x: 0, y: -df, z: 0 }, true);
    }
    const drag = spec.dragCoeff * speed * speed;
    if (speed > 0.1) {
      body.applyImpulse({ x: (-v.x / speed) * drag * dt, y: 0, z: (-v.z / speed) * drag * dt }, true);
    }

    // --- plow resistance (snow/sand/mud) as longitudinal force
    if (contacts > 0 && surf.plowResistance > 0) {
      const plow = surf.plowResistance * (contacts / 4) * dt;
      body.applyImpulse({ x: -fwd.x * plow, y: 0, z: -fwd.z * plow }, true);
    }

    // --- roll damping (icurtis1 pitch/roll spin bleed, adapted): oppose roll
    // RATE — extracts energy instead of the load-difference positive feedback
    // that could pump oscillations during suspension transients.
    if (contacts >= 2) {
      const av = body.angvel();
      const rollRate = av.x * fwd.x + av.z * fwd.z; // angular velocity about the forward axis
      const rollDampTorque = clamp(-rollRate * spec.massKg * 0.45, -9000, 9000); // Nm
      body.applyTorqueImpulse({ x: fwd.x * rollDampTorque * dt, y: 0, z: fwd.z * rollDampTorque * dt }, true);
      // bleed pitch rate too (anti-wheelie/anti-squat damping)
      const pitchRate = av.z * fwd.x - av.x * fwd.z; // about the right axis
      const pitchDampTorque = clamp(-pitchRate * spec.massKg * 0.3, -7000, 7000);
      const rightX = -fwd.z, rightZ = fwd.x;
      body.applyTorqueImpulse({ x: rightX * pitchDampTorque * dt, y: 0, z: rightZ * pitchDampTorque * dt }, true);
    }

    // --- controller integration (must be before world.step)
    this.controller.updateVehicle(dt);

    // --- telemetry
    this.telemetry.speedKmh = Math.abs(forwardSpeed) * 3.6;
    this.telemetry.rpm = this.drivetrain.state.rpm;
    this.telemetry.gear = this.drivetrain.state.gear;
    this.telemetry.boost = this.drivetrain.state.boostBar;
    this.telemetry.coolant = this.drivetrain.state.coolantC;
    this.telemetry.wheelContacts = contacts;
    this.telemetry.suspensionLoads = loads;
    this.telemetry.slipRatio = clamp(Math.abs(slipAccum / 4), 0, 3);
    this.telemetry.slipAngle = Math.abs(rightSpeed) > 0.5 ? clamp(Math.abs(Math.atan2(rightSpeed, Math.abs(forwardSpeed))) * 57.3, 0, 90) : 0;
    this.telemetry.lateralG = Math.abs(rightSpeed / Math.max(0.3, dt * 60) / 9.81) * 0.02;
    this.telemetry.longitudinalG = this.drivetrain.outputTorqueNm / 1000;
    this.telemetry.engineLoad = input.throttle;
  }

  /** Wheel world transform for mesh sync (position + suspension length). */
  wheelState(i: number): { conn: { x: number; y: number; z: number }; suspLen: number; steering: number; spin: number; contact: boolean; radius: number } {
    const conn = this.controller.wheelChassisConnectionPointCs(i) ?? { x: 0, y: 0, z: 0 };
    const suspLen = this.controller.wheelSuspensionLength(i) ?? this.spec.wheel.restLength;
    return {
      conn: { x: conn.x, y: conn.y, z: conn.z },
      suspLen,
      steering: this.controller.wheelSteering?.(i) ?? (i < 2 ? this.steerAngle : 0),
      spin: this.wheelSpin[i],
      contact: this.controller.wheelIsInContact(i),
      radius: this.spec.wheel.radius,
    };
  }

  reset(pos: { x: number; y: number; z: number }): void {
    this.body.setTranslation(pos, true);
    this.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
}

// ---------------------------------------------------------------- catalog (v0: three vehicles to prove feel differences)

export const STARTER_HATCH: VehicleSpec = {
  id: 'tern_c40', name: 'Tern C40', massKg: 980,
  halfExtents: { x: 1.9, y: 0.55, z: 0.8 }, comOffsetY: -0.15,
  wheel: { radius: 0.31, width: 0.2, restLength: 0.35, maxTravel: 0.22 },
  suspension: { stiffness: 28, dampingCompression: 0.5, dampingRelaxation: 0.7, maxForce: 42000 },
  wheelConns: [[1.15, -0.2, -0.72], [1.15, -0.2, 0.72], [-1.15, -0.2, -0.72], [-1.15, -0.2, 0.72]],
  steerMax: 0.55, brakeTorque: 1600, handbrakeTorque: 2200,
  engine: makePistonEngine(165, 6400, null),
  gearbox: makeStreetGearbox(), drivetrain: 'fwd', defaultTires: TireCompound.Street,
  downforceCoeff: 0.55, dragCoeff: 0.42,
};

export const FLAGSHIP_ROTARY: VehicleSpec = {
  id: 'kagayaki_rs9', name: 'Kagayaki RS-9', massKg: 1290,
  halfExtents: { x: 2.15, y: 0.42, z: 0.85 }, comOffsetY: -0.22,
  wheel: { radius: 0.33, width: 0.26, restLength: 0.3, maxTravel: 0.18 },
  suspension: { stiffness: 42, dampingCompression: 0.75, dampingRelaxation: 0.95, maxForce: 60000 },
  wheelConns: [[1.34, -0.18, -0.78], [1.34, -0.18, 0.78], [-1.34, -0.18, -0.78], [-1.34, -0.18, 0.78]],
  steerMax: 0.5, brakeTorque: 3200, handbrakeTorque: 3600,
  engine: makeRotaryEngineRef(),
  gearbox: makeSportGearbox(), drivetrain: 'rwd', defaultTires: TireCompound.Sport,
  downforceCoeff: 1.7, dragCoeff: 0.36,
};

// rotary engine params for the flagship (kept explicit for clarity)
function makeRotaryEngineRef(): EngineParams {
  return {
    idleRpm: 900, redlineRpm: 9200, peakTorqueNm: 294, inertia: 0.09,
    engineBrakeNm: 30, rotary: true,
    torqueCurve: [
      { x: 600, y: 0.42 }, { x: 1840, y: 0.62 }, { x: 3680, y: 0.85 },
      { x: 5520, y: 0.97 }, { x: 7360, y: 1.0 }, { x: 9200, y: 0.95 },
    ],
    turbo: { maxBoostBar: 0.95, spoolRpm: 2400, fullBoostRpm: 3900, lagS: 0.4 },
    overheatC: 112,
  };
}
