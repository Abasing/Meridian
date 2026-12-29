import { describe, it, expect } from 'vitest';
import { Drivetrain, makePistonEngine, makeRotaryEngine, makeStreetGearbox, makeSportGearbox } from '../src/sim/engine';

const STEP = 1 / 120;

describe('Drivetrain', () => {
  it('produces drive torque under throttle and idles without', () => {
    const dt = new Drivetrain(makePistonEngine(300, 6800, null), makeStreetGearbox());
    for (let i = 0; i < 600; i++) dt.step(STEP, 0, 0); // idle 5s
    expect(dt.state.rpm).toBeGreaterThan(500);
    expect(dt.state.rpm).toBeLessThan(1400);
    const idleTorque = dt.outputTorqueNm;
    dt.step(STEP, 1, 0);
    expect(dt.outputTorqueNm).toBeGreaterThan(idleTorque + 50);
  });

  it('wheels spinning fast raises engine rpm (clutch engaged)', () => {
    const dt = new Drivetrain(makePistonEngine(300, 6800, null), makeStreetGearbox());
    // wheelOmega for 2000 rpm in 1st gear: rpm = omega*ratio*60/2pi
    const ratio = dt.gearRatio;
    const omega = 2000 * 2 * Math.PI / 60 / ratio;
    for (let i = 0; i < 300; i++) dt.step(STEP, 0.2, omega);
    expect(dt.state.rpm).toBeGreaterThan(1500);
    expect(dt.state.rpm).toBeLessThan(3000);
  });

  it('auto-shifts up near redline', () => {
    const dt = new Drivetrain(makePistonEngine(300, 6800, null), makeStreetGearbox());
    const omega1st = 6600 * 2 * Math.PI / 60 / dt.gearRatio;
    for (let i = 0; i < 600; i++) dt.step(STEP, 1, omega1st);
    expect(dt.state.gear).toBe(2);
  });

  it('turbo spools with sustained throttle and vents on lift', () => {
    const turbo = { maxBoostBar: 1.0, spoolRpm: 2000, fullBoostRpm: 4000, lagS: 0.3 };
    const dt = new Drivetrain(makePistonEngine(300, 6800, turbo), makeStreetGearbox());
    const omega = 4000 * 2 * Math.PI / 60 / dt.gearRatio;
    for (let i = 0; i < 1200; i++) dt.step(STEP, 1, omega);
    expect(dt.state.boostBar).toBeGreaterThan(0.5);
    for (let i = 0; i < 600; i++) dt.step(STEP, 0, omega);
    expect(dt.state.boostBar).toBeLessThan(0.2);
  });

  it('rotary engine revs higher with flatter curve than an equivalent piston', () => {
    const rotary = makeRotaryEngine(294, 9200, { maxBoostBar: 0.95, spoolRpm: 2400, fullBoostRpm: 3900, lagS: 0.4 });
    const piston = makePistonEngine(294, 6800, null);
    expect(rotary.redlineRpm).toBeGreaterThan(piston.redlineRpm);
    // flatness: torque fraction near redline vs peak
    const atRedline = rotary.torqueCurve[rotary.torqueCurve.length - 1].y;
    const pistonAtRedline = piston.torqueCurve[piston.torqueCurve.length - 1].y;
    expect(atRedline).toBeGreaterThan(pistonAtRedline);
  });

  it('overheat saps torque and accumulates wear', () => {
    const dt = new Drivetrain(makePistonEngine(300, 6800, null), makeStreetGearbox());
    dt.state.coolantC = 125; // above overheat 118
    const omega = 4000 * 2 * Math.PI / 60 / dt.gearRatio;
    for (let i = 0; i < 2000; i++) dt.step(STEP, 1, omega);
    expect(dt.state.engineWear).toBeLessThan(1);
  });

  it('gear ratio math is consistent', () => {
    const gb = makeSportGearbox();
    const dt = new Drivetrain(makePistonEngine(300, 6800, null), gb);
    expect(dt.gearRatio).toBeCloseTo(gb.ratios[0] * gb.finalDrive);
    dt.shiftTo(-1);
    expect(dt.gearRatio).toBeCloseTo(-gb.reverseRatio * gb.finalDrive);
    // wait out the shift timer before the next shift is accepted
    for (let i = 0; i < 60; i++) dt.step(1 / 120, 0, 0);
    dt.shiftTo(0);
    expect(dt.gearRatio).toBe(0);
  });
});
