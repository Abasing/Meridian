// MERIDIAN - audio/audio.ts
// Web Audio synthesis: engines respond to RPM/load/turbo (rotaries sound
// different: higher base frequency, smoother harmonics), tire slip, surface
// rumble, wind, aircraft prop/jet, weather ambience. No recorded loops —
// everything is generated so parameters can move continuously.

import type { Drivetrain } from '../sim/engine';
import { clamp } from '../sim/math';
import { FlybyVoice } from './flyby';

export interface EngineAudioParams {
  /** base firing frequency multiplier (rotary ~1.8, big V8 ~0.55). */
  pitchScale: number;
  /** harmonic brightness 0..1. */
  brightness: number;
  rotary: boolean;
  hasTurbo: boolean;
}

export class EngineVoice {
  private ctx: AudioContext;
  private out: GainNode;
  private osc1: OscillatorNode;
  private osc2: OscillatorNode;
  private sub: OscillatorNode;
  private noiseSrc: AudioBufferSourceNode;
  private noiseFilter: BiquadFilterNode;
  private noiseGain: GainNode;
  private turboOsc: OscillatorNode;
  private turboGain: GainNode;
  private masterGain: GainNode;
  private params: EngineAudioParams;
  private running = false;

  constructor(ctx: AudioContext, dest: AudioNode, params: EngineAudioParams) {
    this.ctx = ctx;
    this.params = params;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;
    this.out = this.masterGain;
    this.out.connect(dest);

    // core oscillator stack: fundamental + harmonic + sub
    this.osc1 = ctx.createOscillator();
    this.osc1.type = params.rotary ? 'sawtooth' : 'square';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'sawtooth';
    this.sub = ctx.createOscillator();
    this.sub.type = 'triangle';
    const osc1Gain = ctx.createGain(); osc1Gain.gain.value = 0.5;
    const osc2Gain = ctx.createGain(); osc2Gain.gain.value = 0.22 + params.brightness * 0.2;
    const subGain = ctx.createGain(); subGain.gain.value = 0.3;
    this.osc1.connect(osc1Gain).connect(this.masterGain);
    this.osc2.connect(osc2Gain).connect(this.masterGain);
    this.sub.connect(subGain).connect(this.masterGain);
    this.osc1.start(); this.osc2.start(); this.sub.start();

    // combustion/mechanical noise
    const len = ctx.sampleRate * 1;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseSrc = ctx.createBufferSource();
    this.noiseSrc.buffer = buf;
    this.noiseSrc.loop = true;
    this.noiseFilter = ctx.createBiquadFilter();
    this.noiseFilter.type = 'bandpass';
    this.noiseFilter.frequency.value = 900;
    this.noiseFilter.Q.value = 0.8;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;
    this.noiseSrc.connect(this.noiseFilter).connect(this.noiseGain).connect(this.masterGain);
    this.noiseSrc.start();

    // turbo whistle (tracks boost)
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain).connect(this.masterGain);
    this.turboOsc.start();
  }

  /** rpm 0..redline, load 0..1, boost 0..bar, distance factor 0..1 */
  update(rpm: number, load: number, boostBar: number, vol: number): void {
    const p = this.params;
    const f0 = clamp(rpm / 60 * p.pitchScale, 20, 900); // firing frequency
    const t = this.ctx.currentTime;
    const ramp = (param: AudioParam, v: number, tc = 0.03) => param.setTargetAtTime(v, t, tc);
    ramp(this.osc1.frequency, f0);
    ramp(this.osc2.frequency, f0 * (p.rotary ? 2.03 : 1.5)); // rotary's higher harmonic signature
    ramp(this.sub.frequency, f0 * 0.5);
    ramp(this.noiseFilter.frequency, 500 + f0 * 2.2);
    ramp(this.noiseGain.gain, (0.08 + load * 0.16) * (p.rotary ? 0.7 : 1));
    if (p.hasTurbo) {
      ramp(this.turboOsc.frequency, 900 + boostBar * 2600);
      ramp(this.turboGain.gain, boostBar * 0.06);
    } else {
      ramp(this.turboGain.gain, 0);
    }
    ramp(this.masterGain.gain, clamp(vol, 0, 1) * (0.22 + load * 0.1), 0.05);
    this.running = vol > 0.001;
  }

  dispose(): void {
    try {
      this.osc1.stop(); this.osc2.stop(); this.sub.stop();
      this.noiseSrc.stop(); this.turboOsc.stop();
    } catch { /* already stopped */ }
    this.out.disconnect();
  }

  get isRunning(): boolean { return this.running; }
}

export class TireVoice {
  private ctx: AudioContext;
  private src: AudioBufferSourceNode;
  private filter: BiquadFilterNode;
  private gain: GainNode;

  constructor(ctx: AudioContext, dest: AudioNode) {
    const len = ctx.sampleRate * 1;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.ctx = ctx;
    this.src = ctx.createBufferSource();
    this.src.buffer = buf;
    this.src.loop = true;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'bandpass';
    this.filter.frequency.value = 1200;
    this.filter.Q.value = 2.4;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.src.connect(this.filter).connect(this.gain).connect(dest);
    this.src.start();
  }

  /** slip 0..3, surfaceBumpiness 0..1, speed km/h */
  update(slip: number, bumpiness: number, speedKmh: number, vol: number): void {
    const t = this.ctx.currentTime;
    const squeal = clamp(slip - 0.35, 0, 2) / 2;
    this.filter.frequency.setTargetAtTime(700 + squeal * 1900 + bumpiness * 300, t, 0.05);
    this.gain.gain.setTargetAtTime(vol * (squeal * 0.5 + bumpiness * clamp(speedKmh / 140, 0, 1) * 0.28), t, 0.06);
  }
}

export class WindVoice {
  private ctx: AudioContext;
  private filter: BiquadFilterNode;
  private gain: GainNode;

  constructor(ctx: AudioContext, dest: AudioNode) {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { // brown-ish noise
      last = (last + (Math.random() * 2 - 1) * 0.04) * 0.995;
      d[i] = last * 3;
    }
    this.ctx = ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 500;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    src.connect(this.filter).connect(this.gain).connect(dest);
    src.start();
  }

  /** windSpeed m/s, cabinFactor 0(open car)..1(inside) */
  update(speedMs: number, weatherWindMs: number, cabinFactor: number): void {
    const t = this.ctx.currentTime;
    const v = clamp(speedMs / 60, 0, 1) * 0.5 + clamp(weatherWindMs / 20, 0, 1) * 0.2;
    this.filter.frequency.setTargetAtTime(300 + v * 900, t, 0.1);
    this.gain.gain.setTargetAtTime(v * (1 - cabinFactor * 0.75) * 0.5, t, 0.1);
  }
}

export class AircraftVoice {
  private ctx: AudioContext;
  private propGain: GainNode;
  private propOsc: OscillatorNode;
  private jetNoiseFilter: BiquadFilterNode;
  private jetNoiseGain: GainNode;
  private jetWhineOsc: OscillatorNode;
  private jetWhineGain: GainNode;

  constructor(ctx: AudioContext, dest: AudioNode) {
    this.ctx = ctx;
    // prop: pulsing harmonic stack
    this.propOsc = ctx.createOscillator();
    this.propOsc.type = 'sawtooth';
    const propFilter = ctx.createBiquadFilter();
    propFilter.type = 'lowpass';
    propFilter.frequency.value = 700;
    this.propGain = ctx.createGain();
    this.propGain.gain.value = 0;
    this.propOsc.connect(propFilter).connect(this.propGain).connect(dest);
    this.propOsc.start();
    // jet: filtered noise + turbine whine
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    this.jetNoiseFilter = ctx.createBiquadFilter();
    this.jetNoiseFilter.type = 'lowpass';
    this.jetNoiseFilter.frequency.value = 1400;
    this.jetNoiseGain = ctx.createGain();
    this.jetNoiseGain.gain.value = 0;
    src.connect(this.jetNoiseFilter).connect(this.jetNoiseGain).connect(dest);
    src.start();
    this.jetWhineOsc = ctx.createOscillator();
    this.jetWhineOsc.type = 'sine';
    this.jetWhineGain = ctx.createGain();
    this.jetWhineGain.gain.value = 0;
    this.jetWhineOsc.connect(this.jetWhineGain).connect(dest);
    this.jetWhineOsc.start();
  }

  /** jet=false: rpm + prop; jet=true: spool 0..1 */
  update(jet: boolean, rpmOrSpool: number, throttle: number, vol: number): void {
    const t = this.ctx.currentTime;
    if (jet) {
      this.propGain.gain.setTargetAtTime(0, t, 0.1);
      const whine = 500 + rpmOrSpool * 3400;
      this.jetWhineOsc.frequency.setTargetAtTime(whine, t, 0.15);
      this.jetNoiseFilter.frequency.setTargetAtTime(600 + rpmOrSpool * 5200, t, 0.15);
      this.jetNoiseGain.gain.setTargetAtTime(vol * (0.1 + rpmOrSpool * 0.32 + throttle * 0.08), t, 0.12);
      this.jetWhineGain.gain.setTargetAtTime(vol * 0.05 * rpmOrSpool, t, 0.12);
    } else {
      const f = 28 + rpmOrSpool * 95; // prop blade pass frequency
      this.propOsc.frequency.setTargetAtTime(f, t, 0.05);
      this.propGain.gain.setTargetAtTime(vol * (0.12 + throttle * 0.16), t, 0.08);
      this.jetNoiseGain.gain.setTargetAtTime(0, t, 0.1);
      this.jetWhineGain.gain.setTargetAtTime(0, t, 0.1);
    }
  }
}

/** Master audio system owned by the game; created on first user gesture. */
export class AudioSystem {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineVoice: EngineVoice | null = null;
  private tireVoice: TireVoice | null = null;
  private windVoice: WindVoice | null = null;
  private aircraftVoice: AircraftVoice | null = null;
  private flybyVoice: FlybyVoice | null = null;
  enabled = true;

  /** Must be called from a user-gesture handler. Never throws — environments
   *  without audio devices (headless CI) must not break the game. */
  ensure(): void {
    if (this.ctx) return;
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
      this.engineVoice = new EngineVoice(this.ctx, this.master, { pitchScale: 1.0, brightness: 0.6, rotary: false, hasTurbo: false });
      this.tireVoice = new TireVoice(this.ctx, this.master);
      this.windVoice = new WindVoice(this.ctx, this.master);
      this.aircraftVoice = new AircraftVoice(this.ctx, this.master);
      this.flybyVoice = new FlybyVoice(this.ctx, this.master);
    } catch {
      // audio unavailable — game continues silently
      this.ctx = null;
    }
  }

  setEngineProfile(params: EngineAudioParams): void {
    if (!this.ctx) return;
    this.engineVoice?.dispose();
    this.engineVoice = new EngineVoice(this.ctx, this.master!, params);
  }

  updateFlyby(relPos: { x: number; y: number; z: number }, relVel: { x: number; y: number; z: number }, spool: number): void {
    if (!this.ctx || !this.enabled || !this.flybyVoice) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.flybyVoice.update(relPos, relVel, spool);
  }

  private crunchBuf: AudioBuffer | null = null;

  /**
   * Crash crunch: a low filtered noise slam + a metallic band ring.
   * intensity 0.4 (scrape) .. 1.5 (wall slam).
   */
  playCrunch(intensity: number): void {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume();
    if (!this.crunchBuf) {
      const len = Math.floor(ctx.sampleRate * 0.4);
      this.crunchBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.crunchBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 1.6);
        d[i] = (Math.random() * 2 - 1) * env;
      }
    }
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.crunchBuf;
    src.playbackRate.value = 0.5 + Math.random() * 0.2;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 240 + intensity * 340;
    const g = ctx.createGain();
    g.gain.value = Math.min(1, 0.35 + intensity * 0.4);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.master!);
    src.start(t0);
    // metallic ring on top for glass/plastic sparkle
    const src2 = ctx.createBufferSource();
    src2.buffer = this.crunchBuf;
    src2.playbackRate.value = 2.1 + Math.random() * 0.6;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2100 + Math.random() * 900;
    bp.Q.value = 3.5;
    const g2 = ctx.createGain();
    g2.gain.value = Math.min(0.5, 0.1 + intensity * 0.28);
    src2.connect(bp);
    bp.connect(g2);
    g2.connect(this.master!);
    src2.start(t0 + 0.02);
  }

  private stepBuf: AudioBuffer | null = null;

  /**
   * Procedural footstep: short filtered noise burst, pitched by surface
   * (hard = bright band, soft = low thud) with per-step rate variation.
   */
  playFootstep(hardSurface: boolean, vol = 1): void {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume();
    if (!this.stepBuf) {
      const len = Math.floor(ctx.sampleRate * 0.12);
      this.stepBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.stepBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.2);
        d[i] = (Math.random() * 2 - 1) * env;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = this.stepBuf;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = hardSurface ? 950 + Math.random() * 250 : 460 + Math.random() * 160;
    filt.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.value = (hardSurface ? 0.16 : 0.12) * vol;
    src.connect(filt);
    filt.connect(g);
    g.connect(this.master!);
    src.start();
  }

  /** Ambient bird chirp: short descending FM whistle, randomized per call. */
  playBirdChirp(vol = 1): void {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const base = 2100 + Math.random() * 1400;
    const g = ctx.createGain();
    const dur = 0.09 + Math.random() * 0.12;
    // frequency sweeps down (or up) — the classic two-note chirp shape
    const sweep = base * (0.55 + Math.random() * 0.25);
    osc.frequency.setValueAtTime(base, t0);
    osc.frequency.exponentialRampToValueAtTime(sweep, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.05 * vol, t0 + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master!);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  updateGame(dt: number, state: {
    engine?: { rpm: number; load: number; boost: number; vol: number };
    tires?: { slip: number; bumpiness: number; speedKmh: number; vol: number };
    wind?: { speedMs: number; weatherWindMs: number };
    aircraft?: { jet: boolean; spool: number; throttle: number; vol: number };
  }): void {
    void dt;
    if (!this.ctx || !this.enabled) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (state.engine && this.engineVoice) this.engineVoice.update(state.engine.rpm, state.engine.load, state.engine.boost, state.engine.vol);
    if (state.tires && this.tireVoice) this.tireVoice.update(state.tires.slip, state.tires.bumpiness, state.tires.speedKmh, state.tires.vol);
    if (state.wind && this.windVoice) this.windVoice.update(state.wind.speedMs, state.wind.weatherWindMs, 0.3);
    if (state.aircraft && this.aircraftVoice) this.aircraftVoice.update(state.aircraft.jet, state.aircraft.spool, state.aircraft.throttle, state.aircraft.vol);
  }

  dispose(): void {
    this.engineVoice?.dispose();
    this.ctx?.close();
    this.ctx = null;
  }
}

/** Convenience: build engine audio params from a drivetrain's engine. */
export function engineAudioParams(engine: { rotary: boolean; turbo: unknown }, peakTorqueNm: number): EngineAudioParams {
  return {
    pitchScale: engine.rotary ? 1.75 : clamp(peakTorqueNm / 420, 0.5, 1.2),
    brightness: engine.rotary ? 0.85 : 0.5,
    rotary: engine.rotary,
    hasTurbo: !!engine.turbo,
  };
}

export type { Drivetrain };
