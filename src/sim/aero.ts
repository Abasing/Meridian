// MERIDIAN - sim/aero.ts
// Aircraft aerodynamics (pure math): lift, drag, angle of attack, stall,
// control-surface moments, ground effect, prop/jet thrust with spool lag.
// The physics layer applies the returned force/torque to the rigid body.

import { clamp, airDensityISA, G } from './math';

export interface AircraftConfig {
  name: string;
  jet: boolean;
  massKg: number;
  /** wing area (m²). */
  wingArea: number;
  /** wingspan (m) — used for ground effect. */
  wingspan: number;
  /** mean aerodynamic chord (m). */
  chord: number;
  CL0: number;
  /** lift-curve slope per radian. */
  CLalpha: number;
  /** stall angle of attack (radians). */
  alphaStall: number;
  CD0: number;
  /** Oswald efficiency. */
  oswald: number;
  /** pitch/roll/yaw authority (N·m at V² = 1 (m/s)² per unit input). */
  pitchAuthority: number;
  rollAuthority: number;
  yawAuthority: number;
  maxThrustN: number;
  /** prop thrust fades with speed by this top speed; jets keep ~constant. */
  propVmax: number;
  /** turbofan spool time constant (s). */
  spoolS: number;
  flapCL: number;
  gearDrag: number;
  vneKmh: number;
}

export interface AeroState {
  /** velocity in BODY frame: x = forward, y = up, z = right (m/s). */
  velBody: { x: number; y: number; z: number };
  /** angular rates in BODY frame (rad/s): pitch, roll, yaw. */
  rates: { pitch: number; roll: number; yaw: number };
  altitudeM: number;
  heightAGL: number;
  gearDown: boolean;
  flaps: number; // 0..1
  throttle: number; // 0..1
  elevator: number; // -1..1 (pull positive)
  aileron: number;  // -1..1
  rudder: number;   // -1..1
  windWorld: { x: number; z: number; vertical: number };
  /** inverse body rotation applied to wind (wind in body frame). */
  windBody?: { x: number; y: number; z: number };
  dt: number;
}

export interface AeroResult {
  /** force in BODY frame (N): x fwd, y up, z right. */
  force: { x: number; y: number; z: number };
  /** torque in BODY frame (N·m): pitch (about right axis), roll, yaw. */
  torque: { pitch: number; roll: number; yaw: number };
  airspeed: number;
  aoaDeg: number;
  CL: number;
  stallFactor: number; // 0..1 (1 = fully stalled)
  thrust: number;
  density: number;
  gLoad: number;
  overspeed: boolean;
}

/**
 * One aerodynamic step. Body convention: +x forward, +y up, +z right;
 * positive AoA = nose above velocity vector (velocity coming from below).
 */
export function computeAero(cfg: AircraftConfig, st: AeroState): AeroResult {
  const rho = airDensityISA(st.altitudeM);
  // relative air velocity: body velocity minus wind (in body frame)
  const w = st.windBody ?? { x: 0, y: 0, z: 0 };
  const vx = st.velBody.x - w.x;
  const vy = st.velBody.y - w.y;
  const vz = st.velBody.z - w.z;
  const v = Math.hypot(vx, vy, vz);

  // angle of attack from vertical component
  const aoa = v > 1 ? Math.atan2(-vy, Math.max(1, vx)) : 0;
  const aoaDeg = aoa * 180 / Math.PI;
  const slip = v > 1 ? Math.atan2(vz, Math.max(1, vx)) : 0;

  // lift coefficient with stall
  const CLalphaEff = cfg.CLalpha + st.flaps * cfg.flapCL;
  let CL = cfg.CL0 + CLalphaEff * aoa;
  const stallProgress = clamp((Math.abs(aoa) - cfg.alphaStall) / (cfg.alphaStall * 0.6), 0, 1);
  if (stallProgress > 0) {
    // lift collapses toward 40% and becomes unstable
    const stalledCL = cfg.CL0 * 0.4 + CLalphaEff * cfg.alphaStall * Math.sign(aoa) * 0.35;
    CL = CL * (1 - stallProgress) + stalledCL * stallProgress;
  }
  const aspect = (cfg.wingspan * cfg.wingspan) / cfg.wingArea;

  // ground effect: below half-span, induced drag falls and lift rises slightly
  const geHeight = clamp(st.heightAGL / (cfg.wingspan * 0.5), 0, 1);
  const geFactor = 1 + 0.38 * (1 - geHeight) * (1 - geHeight);

  const q = 0.5 * rho * v * v;
  const CLeff = CL * geFactor; // ground effect modifies the effective lift
  const lift = q * cfg.wingArea * CLeff;
  const CDi = (CLeff * CLeff) / (Math.PI * aspect * cfg.oswald);
  let CD = cfg.CD0 + CDi * geFactor;
  if (st.gearDown) CD += cfg.gearDrag;
  CD += Math.abs(slip) * 0.25;
  const drag = q * cfg.wingArea * CD;
  const side = -q * cfg.wingArea * 0.35 * Math.sin(slip);

  // thrust along body +x
  let thrust = 0;
  if (cfg.jet) {
    thrust = cfg.maxThrustN * st.throttle * Math.pow(rho / 1.225, 0.7);
  } else {
    const fade = clamp(1 - (st.velBody.x / cfg.propVmax), 0.35, 1);
    thrust = cfg.maxThrustN * st.throttle * fade * (rho / 1.225);
  }

  // weight component helps force balance (caller adds gravity separately)
  const force = { x: thrust - drag * Math.sign(vx || 1), y: lift + side * 0, z: side };

  // control moments scale with dynamic pressure
  const qn = q * cfg.wingArea * cfg.chord;
  const authority = clamp(v / 25, 0, 1.6);
  const torque = {
    pitch: st.elevator * cfg.pitchAuthority * qn * authority,
    roll: st.aileron * cfg.rollAuthority * qn * authority,
    yaw: st.rudder * cfg.yawAuthority * qn * authority,
  };

  // natural stability: weathervane + pitch damping toward trim
  const pitchStability = -aoa * cfg.pitchAuthority * 0.45 * qn * authority;
  torque.pitch += pitchStability;
  // yaw weathervane opposes slip
  torque.yaw += -slip * cfg.yawAuthority * 0.6 * qn * authority;
  // stall buffet shake
  if (stallProgress > 0) {
    torque.pitch += (Math.random() - 0.5) * stallProgress * qn * 0.05;
    torque.roll += (Math.random() - 0.5) * stallProgress * qn * 0.06;
  }
  // angular damping
  torque.pitch -= st.rates.pitch * cfg.pitchAuthority * 0.35 * qn * authority;
  torque.roll -= st.rates.roll * cfg.rollAuthority * 0.5 * qn * authority;
  torque.yaw -= st.rates.yaw * cfg.yawAuthority * 0.6 * qn * authority;

  const gLoad = v > 2 ? lift / (cfg.massKg * G) : 0;
  return {
    force, torque, airspeed: v * 3.6, aoaDeg, CL: CLeff,
    stallFactor: stallProgress, thrust, density: rho,
    gLoad, overspeed: v * 3.6 > cfg.vneKmh,
  };
}
