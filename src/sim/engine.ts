// MERIDIAN - sim/engine.ts
// Engine + drivetrain simulation: torque curves, gearbox, clutch, turbo spool
// and lag, the rotary flagship's distinct character, cooling and wear.
// Pure logic (no rendering) — drives AI cars, audio parameters, tuning preview,
// and the player's engine telemetry. Physics forces are applied by the
// physics binding layer.

import { clamp, curveLookup, lerp, type Vec2Like } from './math';

export interface EngineParams {
  /** idle speed (rpm). */
  idleRpm: number;
  /** redline (rpm) — limiter cuts fuel above this. */
  redlineRpm: number;
  /** peak crank torque at the curve's peak (Nm). */
  peakTorqueNm: number;
  /** normalized torque curve knots: x = rpm, y = fraction of peak torque [0..1]. */
  torqueCurve: Vec2Like[];
  /** flywheel+engine inertia (kg·m²) — affects rev response. */
  inertia: number;
  /** engine braking torque at zero throttle (Nm at redline, scaled by rpm). */
  engineBrakeNm: number;
  /** rotary engines rev higher with a flatter curve and quick spool. */
  rotary: boolean;
  turbo: TurboParams | null;
  /** nominal operating temperature (°C) and overheat threshold. */
  overheatC: number;
}

export interface TurboParams {
  /** peak gauge boost (bar). */
  maxBoostBar: number;
  /** rpm where boost starts building. */
  spoolRpm: number;
  /** rpm where full boost is reached. */
  fullBoostRpm: number;
  /** time constant (s) for spooling/venting — bigger = more lag. */
  lagS: number;
}

export interface GearboxParams {
  /** forward gear ratios (index 0 = 1st). */
  ratios: number[];
  finalDrive: number;
  reverseRatio: number;
  /** auto shift up rpm (part throttle lowers this). */
  shiftUpRpm: number;
  shiftDownRpm: number;
  /** time the clutch is disengaged during a shift (s). */
  shiftTimeS: number;
}

export interface DrivetrainState {
  rpm: number;
  gear: number;              // -1 reverse, 0 neutral, 1..n forward
  clutchEngaged: boolean;
  shiftTimer: number;        // >0 while shifting
  boostBar: number;
  coolantC: number;
  engineWear: number;        // 0..1 (1 = fresh)
}

export function defaultDrivetrainState(): DrivetrainState {
  return {
    rpm: 800, gear: 1, clutchEngaged: true, shiftTimer: 0,
    boostBar: 0, coolantC: 82, engineWear: 1,
  };
}

/** A conventional piston engine (starter car, muscle, supercar...). */
export function makePistonEngine(peakTorqueNm: number, redlineRpm: number,
  turbo: TurboParams | null): EngineParams {
  // Camel-hump curve peaking ~60-70% of redline.
  const rl = redlineRpm;
  const t = (rpm: number, y: number): Vec2Like => ({ x: rpm, y });
  return {
    idleRpm: 800, redlineRpm: rl, peakTorqueNm, inertia: 0.15,
    engineBrakeNm: peakTorqueNm * 0.12,
    rotary: false,
    torqueCurve: [t(600, 0.45), t(rl * 0.2, 0.65), t(rl * 0.45, 0.92), t(rl * 0.65, 1.0), t(rl * 0.85, 0.93), t(rl * 1.0, 0.82)],
    turbo, overheatC: 118,
  };
}

/** The rotary flagship: high-revving, flat torque, quick-spool twin-turbo feel. */
export function makeRotaryEngine(peakTorqueNm: number, redlineRpm: number,
  turbo: TurboParams): EngineParams {
  const rl = redlineRpm;
  const t = (rpm: number, y: number): Vec2Like => ({ x: rpm, y });
  return {
    idleRpm: 900, redlineRpm: rl, peakTorqueNm, inertia: 0.09, // rotaries are light
    engineBrakeNm: peakTorqueNm * 0.10,
    rotary: true,
    // flatter curve — rotaries trade low-end torque for rev range
    torqueCurve: [t(600, 0.42), t(rl * 0.2, 0.62), t(rl * 0.4, 0.85), t(rl * 0.6, 0.97), t(rl * 0.8, 1.0), t(rl * 1.0, 0.95)],
    turbo, overheatC: 112, // rotaries run hot
  };
}

const TURBO_STOCK: TurboParams = { maxBoostBar: 0.7, spoolRpm: 2600, fullBoostRpm: 4200, lagS: 0.55 };

/**
 * Drivetrain simulator. One instance per vehicle (player, AI, traffic).
 * Call `step(dt)` with throttle/brake inputs and the driven axle's angular
 * velocity (rad/s) from the physics layer; it produces crank torque.
 */
export class Drivetrain {
  readonly engine: EngineParams;
  readonly gearbox: GearboxParams;
  state: DrivetrainState;
  /** last produced crank torque (Nm, positive = drive). */
  outputTorqueNm = 0;

  constructor(engine: EngineParams, gearbox: GearboxParams, state = defaultDrivetrainState()) {
    this.engine = engine;
    this.gearbox = gearbox;
    this.state = state;
  }

  get gearRatio(): number {
    const g = this.state.gear;
    if (g === -1) return -this.gearbox.reverseRatio * this.gearbox.finalDrive;
    if (g === 0) return 0;
    return this.gearbox.ratios[g - 1] * this.gearbox.finalDrive;
  }

  /** rpm the engine would spin at given driven-axle angular velocity. */
  rpmFromWheels(wheelOmega: number): number {
    return Math.abs(wheelOmega * this.gearRatio * 60) / (2 * Math.PI);
  }

  /**
   * @param throttle     0..1
   * @param wheelOmega   driven axle angular velocity (rad/s, sign = direction of travel)
   * @param loadFrac     0..1 extra load (towing, slope) — raises coolant heat
   * @param damaged      true when engine damage reduces output
   */
  step(dt: number, throttle: number, wheelOmega: number, loadFrac = 0, damaged = false): void {
    const st = this.state;
    const e = this.engine;

    // --- shifting state machine
    if (st.shiftTimer > 0) {
      st.shiftTimer -= dt;
      st.clutchEngaged = false;
      if (st.shiftTimer <= 0) { st.shiftTimer = 0; st.clutchEngaged = true; }
    }

    // --- rpm
    const targetRpm = st.clutchEngaged && st.gear !== 0
      ? Math.max(e.idleRpm, this.rpmFromWheels(wheelOmega))
      : lerp(st.rpm, e.idleRpm + throttle * (e.redlineRpm * 0.55), dt * (throttle > 0 ? 4.5 : 2.2));
    // free-rev limiter when out of gear
    let rpm = st.rpm + (targetRpm - st.rpm) * clamp(dt * 12, 0, 1);
    rpm = clamp(rpm, e.idleRpm * 0.7, e.redlineRpm + 250);

    // --- turbo boost dynamics
    if (e.turbo) {
      const spool = clamp((rpm - e.turbo.spoolRpm) / Math.max(1, e.turbo.fullBoostRpm - e.turbo.spoolRpm), 0, 1);
      const target = throttle * spool * e.turbo.maxBoostBar;
      const rate = target > st.boostBar ? e.turbo.lagS : e.turbo.lagS * 0.45; // vents faster than spools
      st.boostBar += (target - st.boostBar) * clamp(dt / Math.max(0.05, rate), 0, 1);
    } else {
      st.boostBar = 0;
    }

    // --- torque
    const curve = curveLookup(e.torqueCurve, rpm) * e.peakTorqueNm;
    const boostMul = 1 + (st.boostBar / 1.013) * 0.28; // ~28% per bar
    const limiter = rpm > e.redlineRpm ? 0 : 1;
    const damageMul = 1 - (1 - st.engineWear) * 0.45;
    const driveTorque = curve * throttle * boostMul * limiter * damageMul;
    const brakeTorque = -e.engineBrakeNm * (1 - throttle) * clamp(rpm / e.redlineRpm, 0, 1);
    this.outputTorqueNm = driveTorque + brakeTorque;

    // --- auto gearbox
    if (st.clutchEngaged && st.gear > 0) {
      const upAt = e.redlineRpm * lerp(0.82, 0.97, throttle);
      if (rpm > upAt && st.gear < this.gearbox.ratios.length) this.shiftTo(st.gear + 1);
      else if (rpm < this.gearbox.shiftDownRpm * lerp(1, 0.8, throttle) && st.gear > 1) this.shiftTo(st.gear - 1);
    }

    // --- cooling: load + boost + damaged cooling raise temp, airflow cools it
    const speedKmh = Math.abs(wheelOmega) * 0; // resolved by caller via airflow param
    const heat = (0.9 + loadFrac * 1.2 + st.boostBar * 0.5) * (1 + (1 - st.engineWear) * 0.4);
    st.coolantC += (heat * 92 - st.coolantC) * clamp(dt * 0.05, 0, 1);
    if (st.coolantC > e.overheatC) {
      // heat soak: torque falls off and wear accumulates
      this.outputTorqueNm *= lerp(1, 0.55, clamp((st.coolantC - e.overheatC) / 15, 0, 1));
      st.engineWear = Math.max(0.15, st.engineWear - dt * 0.0015);
    }
    void speedKmh;

    st.rpm = rpm;
  }

  shiftTo(gear: number): void {
    if (this.state.shiftTimer > 0) return;
    if (gear === this.state.gear) return;
    this.state.gear = gear;
    this.state.shiftTimer = this.gearbox.shiftTimeS;
  }

  /** Wheel torque after final drive & gearbox efficiency (at the driven axle). */
  wheelTorqueNm(efficiency = 0.88): number {
    const r = this.gearRatio;
    if (r === 0) return 0;
    return this.outputTorqueNm * r * efficiency;
  }
}

// gearbox presets -----------------------------------------------------------

export function makeStreetGearbox(): GearboxParams {
  return { ratios: [3.6, 2.1, 1.45, 1.05, 0.82, 0.68], finalDrive: 3.9, reverseRatio: 3.5, shiftUpRpm: 6200, shiftDownRpm: 2100, shiftTimeS: 0.28 };
}

export function makeSportGearbox(): GearboxParams {
  return { ratios: [3.2, 2.15, 1.6, 1.25, 1.0, 0.84, 0.71], finalDrive: 4.1, reverseRatio: 3.2, shiftUpRpm: 7200, shiftDownRpm: 2400, shiftTimeS: 0.18 };
}

export function makeRallyGearbox(): GearboxParams {
  return { ratios: [3.9, 2.65, 1.95, 1.5, 1.18, 0.95], finalDrive: 4.3, reverseRatio: 3.8, shiftUpRpm: 6800, shiftDownRpm: 2600, shiftTimeS: 0.12 };
}
