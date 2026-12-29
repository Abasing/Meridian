// MERIDIAN - physics/aircraft.ts
// Aircraft entity: Rapier rigid body + sim/aero.ts forces + tricycle landing
// gear (raycast legs with spring/rolling friction) + takeoff/landing logic.

import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { computeAero, type AircraftConfig, type AeroState, type AeroResult } from '../sim/aero';
import type { PhysicsWorld } from './world';
import { clamp } from '../sim/math';

export interface FlightInput {
  throttle: number;   // 0..1
  elevator: number;   // -1..1 (positive = pull up)
  aileron: number;    // -1..1
  rudder: number;     // -1..1
  flaps: number;      // 0..1
  gearDown: boolean;
  brake: number;      // 0..1 (wheel brakes on ground)
}

export class AircraftEntity {
  readonly cfg: AircraftConfig;
  readonly body: RAPIER.RigidBody;
  private throttle = 0;      // spool-lagged actual throttle
  telemetry = {
    airspeedKmh: 0, altitudeM: 0, aoaDeg: 0, gLoad: 1, stallFactor: 0,
    vspeedMs: 0, headingDeg: 0, onGround: true, thrust: 0, overspeed: false,
    rpmOrSpool: 0,
  };
  crashDetected = false;

  constructor(world: PhysicsWorld, cfg: AircraftConfig, spawn: { x: number; y: number; z: number; heading: number }) {
    this.cfg = cfg;
    const r = world.rapier;
    this.body = world.world.createRigidBody(
      r.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .setCanSleep(false),
    );
    // fuselage-ish inertia (ellipsoid approx, yaw/roll dominant)
    const m = cfg.massKg;
    const ix = (m / 10) * 14, iy = (m / 10) * 22, iz = (m / 10) * 30;
    world.world.createCollider(
      r.ColliderDesc.capsule(4.5, 0.9)
        .setRotation({ x: 0, y: 0, z: 0, w: 1 })
        .setMassProperties(m, { x: 0, y: 0, z: 0 }, { x: ix, y: iy, z: iz }, { w: 1, x: 0, y: 0, z: 0 })
        .setFriction(0.3),
      this.body,
    );
    // align body +X to spawn heading (world Z-rotation trick: heading about Y)
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spawn.heading);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
  }

  get position(): { x: number; y: number; z: number } {
    const p = this.body.translation();
    return { x: p.x, y: p.y, z: p.z };
  }

  forwardVec(out = { x: 0, y: 0, z: 0 }): { x: number; y: number; z: number } {
    const q = this.body.rotation();
    out.x = 1 - 2 * (q.y * q.y + q.z * q.z);
    out.y = 2 * (q.x * q.y + q.w * q.z);
    out.z = 2 * (q.x * q.z - q.w * q.y);
    return out;
  }

  /** Y component of the body's up axis (1 = upright, -1 = flipped). */
  bodyUpY(): number {
    return this.upVec().y;
  }

  /** Y component of the body's right axis — wing-bank proxy for autopilots. */
  bodyUpVecZ(): number {
    const q = this.body.rotation();
    return 2 * (q.y * q.z - q.w * q.x);
  }

  upVec(): { x: number; y: number; z: number } {
    const q = this.body.rotation();
    return {
      x: 2 * (q.x * q.y - q.w * q.z),
      y: 1 - 2 * (q.x * q.x + q.z * q.z),
      z: 2 * (q.y * q.z + q.w * q.x),
    };
  }

  /** One physics step. heightAGL supplier lets terrain provide ground clearance. */
  step(world: PhysicsWorld, input: FlightInput, dt: number, heightAGLMeters: number, windWorld: { x: number; z: number; vertical: number }): void {
    const cfg = this.cfg;
    // throttle spool
    const target = input.throttle;
    const spoolRate = dt / Math.max(0.2, cfg.spoolS);
    this.throttle += clamp(target - this.throttle, -spoolRate, spoolRate);

    // body-frame state
    const q = this.body.rotation();
    const invQ = new THREE.Quaternion(-q.x, -q.y, -q.z, q.w);
    const lv = this.body.linvel();
    const worldVel = new THREE.Vector3(lv.x, lv.y, lv.z);
    // wind in world -> body
    const windBody = new THREE.Vector3(windWorld.x, windWorld.vertical, windWorld.z).applyQuaternion(invQ);
    const velBody = worldVel.clone().applyQuaternion(invQ);

    const av = this.body.angvel();
    const ratesBody = new THREE.Vector3(av.x, av.y, av.z).applyQuaternion(invQ);
    // map world rates into pitch/roll/yaw about body axes (approx via components)
    const state: AeroState = {
      velBody: { x: velBody.x, y: velBody.y, z: velBody.z },
      rates: { pitch: ratesBody.z, roll: -ratesBody.x, yaw: ratesBody.y },
      altitudeM: this.body.translation().y,
      heightAGL: heightAGLMeters,
      gearDown: input.gearDown,
      flaps: input.flaps,
      throttle: this.throttle,
      elevator: input.elevator, aileron: input.aileron, rudder: input.rudder,
      windWorld, windBody: { x: windBody.x, y: windBody.y, z: windBody.z },
      dt,
    };
    const aero: AeroResult = computeAero(cfg, state);

    // apply aero force: body->world
    const fBody = new THREE.Vector3(aero.force.x, aero.force.y, aero.force.z);
    const fWorld = fBody.applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
    // impulse form: Rapier addForce() PERSISTS across steps (see vehicle.ts)
    this.body.applyImpulse({ x: fWorld.x * dt, y: fWorld.y * dt, z: fWorld.z * dt }, true);

    // torque: pitch about body z (right axis), roll about body x (fwd), yaw about body y
    const tBody = new THREE.Vector3(-aero.torque.roll, aero.torque.yaw, aero.torque.pitch);
    const tWorld = tBody.applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
    this.body.applyTorqueImpulse({ x: tWorld.x * dt, y: tWorld.y * dt, z: tWorld.z * dt }, true);

    // gravity is applied by Rapier world.

    // ---- landing gear: three raycast legs (nose + two mains)
    const onGround = this.gearStep(world, input, dt);
    this.telemetry.onGround = onGround;

    // dihedral effect: gentle roll self-righting toward wings-level (world frame)
    {
      const q2 = this.body.rotation();
      const rightAxisY = 2 * (q2.y * q2.z - q2.w * q2.x);
      const bank = Math.asin(clamp(rightAxisY, -1, 1));
      const fwdV = this.forwardVec();
      const restoring = bank * this.cfg.massKg * 4.5 * dt; // N·m·s impulse
      this.body.applyTorqueImpulse({ x: fwdV.x * restoring, y: 0, z: fwdV.z * restoring }, true);
    }

    // hard-landing / crash detection
    const vy = lv.y;
    if (onGround && vy < -6.5 && !this.crashDetected) {
      this.crashDetected = true;
    }
    if (!onGround) this.crashDetected = false;

    // telemetry
    const p = this.body.translation();
    this.telemetry.airspeedKmh = aero.airspeed;
    this.telemetry.altitudeM = p.y;
    this.telemetry.aoaDeg = aero.aoaDeg;
    this.telemetry.gLoad = aero.gLoad;
    this.telemetry.stallFactor = aero.stallFactor;
    this.telemetry.vspeedMs = vy;
    this.telemetry.thrust = aero.thrust;
    this.telemetry.overspeed = aero.overspeed;
    this.telemetry.rpmOrSpool = cfg.jet ? this.throttle : clamp(aero.airspeed / 300, 0.2, 1) * 0.5 + this.throttle * 0.5;
    const fwd = this.forwardVec();
    this.telemetry.headingDeg = ((Math.atan2(fwd.z, fwd.x) * 180 / Math.PI) + 360) % 360;
  }

  private gearStep(world: PhysicsWorld, input: FlightInput, dt: number): boolean {
    const r = world.rapier;
    const q = this.body.rotation();
    const rotQ = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotQ);
    const p = this.body.translation();
    const gearLen = 1.7;
    let anyContact = false;
    const legs = [
      { x: 3.2, y: -0.7, z: 0, steer: true },   // nose
      { x: -0.4, y: -0.7, z: -2.2, steer: false },
      { x: -0.4, y: -0.7, z: 2.2, steer: false },
    ];
    for (const leg of legs) {
      const origin = new THREE.Vector3(leg.x, leg.y, leg.z).applyQuaternion(rotQ).add(new THREE.Vector3(p.x, p.y, p.z));
      const ray = new r.Ray(origin, { x: 0, y: -1, z: 0 });
      const hit = world.world.castRay(ray, gearLen + 0.35, true, undefined, undefined, undefined, this.body);
      if (!hit) continue;
      const compression = (gearLen + 0.35) - (hit.timeOfImpact ?? 0);
      if (compression <= 0) continue;
      anyContact = true;
      // spring force
      const springK = this.cfg.massKg * 9.81 / (gearLen * 0.4);
      const forceY = springK * compression + (-this.body.linvel().y) * this.cfg.massKg * 3.0; // near-critical damping, no bounce
      this.body.applyImpulseAtPoint({ x: 0, y: Math.max(0, forceY) * dt, z: 0 }, origin, true);
      // rolling friction / brakes / nosewheel steering on ground
      const lv = this.body.linvel();
      const fwd = this.forwardVec();
      const fwdSpeed = lv.x * fwd.x + lv.z * fwd.z;
      const brakeF = input.brake * this.cfg.massKg * 3.5;
      const roll = this.cfg.massKg * 0.25;
      const lat = -Math.abs(lv.x * up.z - lv.z * up.x) * this.cfg.massKg * 0.8;
      const along = -(brakeF + roll) * Math.sign(fwdSpeed);
      this.body.applyImpulse({ x: fwd.x * along * dt, y: 0, z: fwd.z * along * dt }, true);
      void lat; void leg; void dt;
    }
    return anyContact;
  }

  reset(pos: { x: number; y: number; z: number }, heading: number): void {
    this.body.setTranslation(pos, true);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
}
