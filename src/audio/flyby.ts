// MERIDIAN - audio/flyby.ts
// Cinematic jet flyby voice: delay-line Doppler (the physically correct
// technique — ramping DelayNode.delayTime toward d/c shifts pitch by d/dt of
// distance automatically, no zipper artifacts), bearing panning, distance
// attenuation, and air-absorption lowpass (22 kHz·(12/d)^0.9 pattern from
// engine-sound-synth, MIT). No native Web Audio Doppler exists (removed from
// spec) — this is the manual implementation.

import { clamp } from '../sim/math';

const C_SOUND = 343; // m/s at sea level

export class FlybyVoice {
  private ctx: AudioContext;
  private panner: StereoPannerNode;
  private delay: DelayNode;
  private filter: BiquadFilterNode;
  private gain: GainNode;
  private out: GainNode;
  // two oscillators + noise make a passable turbine: shaft whine + core roar
  private whine: OscillatorNode;
  private whineGain: GainNode;
  private roarNoise: AudioBufferSourceNode;
  private roarFilter: BiquadFilterNode;
  private roarGain: GainNode;

  constructor(ctx: AudioContext, dest: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(dest);

    // Doppler delay line: the source signal runs through a delay of d/c;
    // as d changes, the effective playback rate shifts — real Doppler.
    this.delay = ctx.createDelay(2.0);
    this.delay.delayTime.value = 0.1;
    this.panner = ctx.createStereoPanner();
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 8000;
    this.gain = ctx.createGain();
    this.gain.gain.value = 1;
    this.delay.connect(this.filter).connect(this.gain).connect(this.panner).connect(this.out);

    // turbine whine: shaft-order harmonic stack (simplified: two sines)
    this.whine = ctx.createOscillator();
    this.whine.type = 'sine';
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0.12;
    const whine2 = ctx.createOscillator();
    whine2.type = 'sine';
    whine2.frequency.value = 0; // set with whine
    const whine2Gain = ctx.createGain();
    whine2Gain.gain.value = 0.06;
    this.whine.connect(this.whineGain).connect(this.delay);
    whine2.connect(whine2Gain).connect(this.delay);
    whine2.start();
    (this as unknown as { whine2: OscillatorNode }).whine2 = whine2;

    // core roar: bandpassed noise
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + (Math.random() * 2 - 1) * 0.12) * 0.995;
      d[i] = last * 2.2;
    }
    this.roarNoise = ctx.createBufferSource();
    this.roarNoise.buffer = buf;
    this.roarNoise.loop = true;
    this.roarFilter = ctx.createBiquadFilter();
    this.roarFilter.type = 'lowpass';
    this.roarFilter.frequency.value = 900;
    this.roarGain = ctx.createGain();
    this.roarGain.gain.value = 0.5;
    this.roarNoise.connect(this.roarFilter).connect(this.roarGain).connect(this.delay);
    this.roarNoise.start();
    this.whine.start();
  }

  /**
   * Per-frame update.
   * @param pos    source position relative to listener: {x fwd, y up, z right}
   * @param vel    source relative velocity (m/s, same axes)
   * @param spool  0..1 engine spool
   */
  update(pos: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }, spool: number): void {
    const t = this.ctx.currentTime;
    const dist = Math.max(1, Math.hypot(pos.x, pos.y, pos.z));

    // Doppler via delay-line: target delay = d/c; ramp rate-limited
    const targetDelay = clamp(dist / C_SOUND, 0.001, 1.9);
    this.delay.delayTime.setTargetAtTime(targetDelay, t, 0.05);

    // stereo pan from bearing (right positive)
    const bearing = Math.atan2(pos.z, Math.abs(pos.x) + 1);
    this.panner.pan.setTargetAtTime(clamp(bearing * 1.4, -1, 1), t, 0.05);

    // air absorption + distance attenuation
    this.filter.frequency.setTargetAtTime(clamp(22000 * Math.pow(12 / dist, 0.9), 300, 14000), t, 0.08);
    const att = clamp(60 / (dist * dist), 0, 1);
    this.out.gain.setTargetAtTime(att * 0.85, t, 0.06);

    // engine character: spool drives whine pitch + roar brightness
    const radial = (pos.x * vel.x + pos.y * vel.y + pos.z * vel.z) / dist; // m/s toward listener
    const doppler = clamp(1 + radial / C_SOUND, 0.6, 1.6); // informational; delay line does the real shift
    this.whine.frequency.setTargetAtTime((900 + spool * 3400) * doppler * 0.5, t, 0.1);
    (this as unknown as { whine2: OscillatorNode }).whine2.frequency.setTargetAtTime((1800 + spool * 6800) * doppler * 0.5, t, 0.1);
    this.roarFilter.frequency.setTargetAtTime(500 + spool * 3400, t, 0.1);
    this.roarGain.gain.setTargetAtTime(0.25 + spool * 0.55, t, 0.15);
    this.whineGain.gain.setTargetAtTime(0.05 + spool * 0.14, t, 0.15);
  }

  dispose(): void {
    try {
      this.whine.stop();
      (this as unknown as { whine2: OscillatorNode }).whine2?.stop();
      this.roarNoise.stop();
    } catch { /* stopped */ }
    this.out.disconnect();
  }
}
