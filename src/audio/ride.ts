import { Engine } from './engine';

/**
 * The bike itself: wind, tyre roll and knobby buzz, freehub ratchet when coasting, chain when
 * pedalling, road seams, gravel crunch, grass swish and tyre scrub when cornering at the limit.
 * Plus one-shot sounds (jump, landing, crash, fall, countdown).
 */

export const WHEEL_R = 0.36;      // m (29er with tyre)
export const PAWLS = 24;          // freehub engagement points per wheel turn
export const CHAINRING = 32;
export const SEAM_EVERY = 12;     // m between road expansion joints

/** Freehub clicks per second while coasting at v m/s. */
export function freehubRate(v: number): number { return (Math.max(0, v) / (2 * Math.PI * WHEEL_R)) * PAWLS; }
/** Knobby tread buzz: tread blocks per second hitting the ground. */
export function treadRate(v: number): number { return (Math.max(0, v) / (2 * Math.PI * WHEEL_R)) * 30; }

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** How much of each surface is under the tyres at lateral offset d (road half width 3 m). */
export function surfaceMix(d: number): { road: number; gravel: number; grass: number } {
  const a = Math.abs(d);
  const grass = smooth(4.6, 5.4, a);
  const offRoad = smooth(2.85, 3.15, a);
  return { road: 1 - offRoad, gravel: offRoad * (1 - grass), grass };
}

export interface RideState {
  v: number; grounded: boolean; alive: boolean;
  pedalling: boolean; cadence: number;   // rev/s
  d: number; s: number; strain: number;
}

interface Loop { g: GainNode; f: BiquadFilterNode }

export class Ride {
  private wind!: Loop; private windHi!: Loop;
  private roll!: Loop; private rumble!: Loop;
  private tread!: OscillatorNode; private treadG!: GainNode;
  private hub!: OscillatorNode; private hubG!: GainNode;
  private chain!: GainNode; private chainAm!: OscillatorNode;
  private gravel!: Loop; private grass!: Loop; private grassLfo!: GainNode;
  private scrub!: Loop; private scrubTone!: OscillatorNode; private scrubToneG!: GainNode;
  private lastSeam = NaN;
  private grainT = 0;
  private started = false;

  constructor(readonly e: Engine, readonly out: AudioNode = e.ride) {}

  start(t: number): void {
    if (this.started) return;
    this.started = true;
    const e = this.e, c = e.ctx;
    const loop = (pink: boolean, type: BiquadFilterType, freq: number, q = 0.7): Loop => {
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = 0;
      e.noiseSource(t, pink).connect(f).connect(g).connect(this.out);
      return { f, g };
    };
    this.wind = loop(true, 'bandpass', 500, 0.6);
    this.windHi = loop(false, 'bandpass', 3200, 0.8);
    this.roll = loop(false, 'bandpass', 600, 1.2);
    this.rumble = loop(true, 'lowpass', 140, 0.8);
    this.gravel = loop(false, 'bandpass', 2600, 0.9);
    this.grass = loop(false, 'bandpass', 3400, 1.5);
    this.scrub = loop(false, 'bandpass', 1100, 5);

    // wind gusts: slow random amplitude wobble on the wind
    const gust = c.createOscillator(), gustG = c.createGain();
    gust.frequency.value = 0.37; gustG.gain.value = 0.25;
    gust.connect(gustG).connect(this.wind.g.gain); gust.start(t);

    // knobby tread buzz: narrow pulses at the tread-block rate, band-limited
    const pulses = this.pulseWave(32);
    this.tread = c.createOscillator(); this.tread.setPeriodicWave(pulses); this.tread.frequency.value = 50;
    const tf = c.createBiquadFilter(); tf.type = 'bandpass'; tf.frequency.value = 380; tf.Q.value = 0.9;
    this.treadG = c.createGain(); this.treadG.gain.value = 0;
    this.tread.connect(tf).connect(this.treadG).connect(this.out); this.tread.start(t);

    // freehub ratchet: an impulse train through two metallic resonances
    this.hub = c.createOscillator(); this.hub.setPeriodicWave(this.pulseWave(96)); this.hub.frequency.value = 20;
    this.hubG = c.createGain(); this.hubG.gain.value = 0;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    const r1 = c.createBiquadFilter(); r1.type = 'peaking'; r1.frequency.value = 3300; r1.Q.value = 6; r1.gain.value = 14;
    const r2 = c.createBiquadFilter(); r2.type = 'peaking'; r2.frequency.value = 6100; r2.Q.value = 8; r2.gain.value = 10;
    const top = c.createBiquadFilter(); top.type = 'lowpass'; top.frequency.value = 7500;
    this.hub.connect(hp).connect(r1).connect(r2).connect(top).connect(this.hubG).connect(this.out); this.hub.start(t);

    // chain: band-limited noise amplitude-modulated at the tooth-meshing rate
    const cf = c.createBiquadFilter(); cf.type = 'bandpass'; cf.frequency.value = 2300; cf.Q.value = 1.4;
    const am = c.createGain(); am.gain.value = 0.5;
    this.chainAm = c.createOscillator(); this.chainAm.type = 'triangle'; this.chainAm.frequency.value = 40;
    const amDepth = c.createGain(); amDepth.gain.value = 0.5;
    this.chainAm.connect(amDepth).connect(am.gain); this.chainAm.start(t);
    this.chain = c.createGain(); this.chain.gain.value = 0;
    e.noiseSource(t, false).connect(cf).connect(am).connect(this.chain).connect(this.out);

    // grass swish: random-ish amplitude from two slow oscillators
    this.grassLfo = c.createGain(); this.grassLfo.gain.value = 0;
    for (const fq of [2.3, 3.7]) { const o = c.createOscillator(); o.frequency.value = fq; o.connect(this.grassLfo); o.start(t); }
    this.grassLfo.connect(this.grass.g.gain);

    // tyre scrub: noisy resonance plus a wobbling squeak
    this.scrubTone = c.createOscillator(); this.scrubTone.type = 'sawtooth'; this.scrubTone.frequency.value = 720;
    const jitter = c.createOscillator(), jg = c.createGain(); jitter.frequency.value = 23; jg.gain.value = 40;
    jitter.connect(jg).connect(this.scrubTone.frequency); jitter.start(t);
    const sf = c.createBiquadFilter(); sf.type = 'bandpass'; sf.frequency.value = 1400; sf.Q.value = 3;
    this.scrubToneG = c.createGain(); this.scrubToneG.gain.value = 0;
    this.scrubTone.connect(sf).connect(this.scrubToneG).connect(this.out); this.scrubTone.start(t);
  }

  private pulseWave(n: number): PeriodicWave {
    const re = new Float32Array(n + 1), im = new Float32Array(n + 1);
    for (let k = 1; k <= n; k++) re[k] = 1;
    return this.e.ctx.createPeriodicWave(re, im, { disableNormalization: false });
  }

  /** Call every frame (or every offline tick) with the time window [t, t + dt). */
  update(t: number, dt: number, s: RideState): void {
    if (!this.started) return;
    const tc = 0.06;
    const v = s.alive ? s.v : 0;
    const k = Math.min(1, v / 27);
    const ground = s.grounded && s.alive ? 1 : 0;
    const mix = surfaceMix(s.d);
    const set = (p: AudioParam, x: number, c = tc) => p.setTargetAtTime(x, t, c);

    // wind ~ v^2, opens up with speed; a touch louder in the air (no tyre to mask it)
    set(this.wind.g.gain, 0.03 + 0.55 * k * k * (ground ? 1 : 1.25), 0.12);
    set(this.wind.f.frequency, 350 + 1300 * k, 0.12);
    set(this.windHi.g.gain, 0.12 * k * k * k, 0.12);

    // tyre on tarmac: soft roar + low rumble
    const roll = ground * Math.min(1, v / 17);
    set(this.roll.g.gain, roll * (0.1 * mix.road + 0.05 * mix.gravel));
    set(this.roll.f.frequency, 250 + 45 * v);
    set(this.rumble.g.gain, roll * (0.25 + 0.35 * mix.gravel + 0.25 * mix.grass));
    // knobby buzz is strongest on hard surfaces
    this.tread.frequency.setTargetAtTime(Math.max(5, treadRate(v)), t, 0.05);
    set(this.treadG.gain, roll * (0.05 * mix.road + 0.03 * mix.gravel) * (0.5 + 0.5 * k));

    // freehub: ticks when not pedalling and the wheel is turning (also in the air)
    const coasting = s.alive && !s.pedalling && v > 0.5;
    const rate = freehubRate(v);
    this.hub.frequency.setTargetAtTime(Math.max(2, rate), t, 0.03);
    // loud ticks when slow, a buzzing whirr when fast; quieter under the road noise
    set(this.hubG.gain, coasting ? 0.06 + 0.05 * (1 - k) : 0, 0.04);

    // chain whirr while pedalling
    this.chainAm.frequency.setTargetAtTime(Math.max(1, s.cadence * CHAINRING), t, 0.05);
    set(this.chain.gain, s.alive && s.pedalling ? 0.05 + 0.05 * Math.min(1, s.cadence / 1.5) : 0, 0.05);

    // surfaces
    set(this.gravel.g.gain, ground * mix.gravel * Math.min(1, v / 8) * 0.12);
    const grass = ground * mix.grass * Math.min(1, v / 8);
    set(this.grass.g.gain, grass * 0.1);
    set(this.grassLfo.gain, grass * 0.05);
    if (ground && mix.gravel > 0.2 && v > 1) this.grains(t, dt, v, mix.gravel);

    // road seams: front wheel, then rear wheel one wheelbase later
    const seam = Math.floor(s.s / SEAM_EVERY);
    if (!Number.isNaN(this.lastSeam) && seam !== this.lastSeam && ground && mix.road > 0.5 && v > 2) {
      const lag = 1.12 / Math.max(2, v);
      this.thump(t, 0.5 * Math.min(1, v / 12));
      this.thump(t + lag, 0.4 * Math.min(1, v / 12));
    }
    this.lastSeam = seam;

    // cornering at the grip limit: tyre scrub
    const sc = ground ? smooth(0.7, 1, s.strain) : 0;
    set(this.scrub.g.gain, sc * 0.35 * (0.4 + 0.6 * k), 0.03);
    set(this.scrubToneG.gain, sc * sc * 0.05, 0.03);
    this.scrubTone.frequency.setTargetAtTime(600 + 300 * s.strain, t, 0.05);
  }

  /** Individual stones popping under the tyre. */
  private grains(t: number, dt: number, v: number, amount: number): void {
    const rate = (10 + v * 4) * amount;
    this.grainT += dt * rate;
    while (this.grainT >= 1) {
      this.grainT -= 1;
      const at = t + Math.random() * dt, c = this.e.ctx;
      const n = c.createBufferSource(); n.buffer = this.e.white;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200 + Math.random() * 3800; f.Q.value = 3;
      const g = c.createGain(); const vol = 0.08 + Math.random() * 0.12;
      g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.012 + Math.random() * 0.02);
      n.connect(f).connect(g).connect(this.out);
      n.start(at, Math.random() * 1.5); n.stop(at + 0.05);
    }
  }

  private thump(t: number, vol: number): void {
    const c = this.e.ctx;
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.07);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + 0.1);
    this.burst(t, 'bandpass', 900, 0.03, vol * 0.4, this.out);
  }

  // ---------------- one-shots (sfx bus) ----------------
  private burst(t: number, type: BiquadFilterType, freq: number, dur: number, vol: number, out: AudioNode = this.e.sfx, sweepTo?: number, q = 1): void {
    const c = this.e.ctx, n = c.createBufferSource(); n.buffer = this.e.white;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(f).connect(g).connect(out); n.start(t, Math.random() * 1.5); n.stop(t + dur + 0.02);
  }
  private tone(t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, out: AudioNode = this.e.sfx): void {
    const c = this.e.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.02);
  }
  /** Small metal parts: a few inharmonic partials that ring briefly. */
  private clank(t: number, vol: number, base = 520, dur = 0.35): void {
    for (const [r, a] of [[1, 1], [2.76, 0.6], [5.4, 0.4], [8.9, 0.25]]) this.tone(t, 'sine', base * r, base * r * 0.995, dur / Math.sqrt(r), vol * a * 0.25);
  }
  private rattle(t: number, n: number, vol: number, spread = 0.12): void {
    for (let i = 0; i < n; i++) this.burst(t + Math.random() * spread, 'bandpass', 2500 + Math.random() * 3500, 0.015, vol * (0.5 + Math.random() * 0.5), this.e.sfx, undefined, 6);
  }

  /** Bunny hop: fork/shock unloading clunk and a rising whoosh. */
  jump(t: number, v: number): void {
    this.tone(t, 'sine', 130, 70, 0.08, 0.35);
    this.burst(t, 'bandpass', 500, 0.35, 0.35 * (0.5 + Math.min(1, v / 20)), this.e.sfx, 2400, 1.2);
    this.rattle(t + 0.02, 3, 0.18, 0.06);
  }

  /** Landing: tyres slap, suspension bottoms, chain slaps the stay. */
  land(t: number, hard: number): void {
    const h = Math.max(0.15, Math.min(1, hard));
    this.tone(t, 'sine', 110, 38, 0.22, 0.7 * h);
    this.burst(t, 'lowpass', 1800, 0.16, 0.45 * h, this.e.sfx, 200);
    this.tone(t + 0.07, 'sine', 95, 40, 0.15, 0.45 * h); // rear wheel
    this.rattle(t + 0.01, 3 + Math.round(h * 6), 0.3 * h);
    if (h > 0.6) this.clank(t + 0.02, 0.3 * h, 610, 0.25);
  }

  /** Crash: body hits the ground, bike scrapes along and clatters. */
  crash(t: number, v: number): void {
    const k = 0.5 + 0.5 * Math.min(1, v / 22);
    this.tone(t, 'sine', 120, 32, 0.4, 0.9 * k);
    this.burst(t, 'lowpass', 1200, 0.3, 0.8 * k, this.e.sfx, 120);
    // scrape: wobbling band of noise that slows down
    const c = this.e.ctx, n = c.createBufferSource(); n.buffer = this.e.white;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(2600, t + 0.05); f.frequency.exponentialRampToValueAtTime(700, t + 1.1);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5 * k, t + 0.08);
    g.gain.setTargetAtTime(0.0001, t + 0.3, 0.3);
    const wob = c.createOscillator(), wg = c.createGain(); wob.frequency.value = 13; wg.gain.value = 0.15 * k;
    wob.connect(wg).connect(g.gain); wob.start(t); wob.stop(t + 1.6);
    n.connect(f).connect(g).connect(this.e.sfx); n.start(t, Math.random()); n.stop(t + 1.6);
    // clatter: frame and parts bounce
    this.clank(t + 0.03, 0.7 * k, 480, 0.6);
    this.clank(t + 0.32, 0.4 * k, 690, 0.4);
    this.clank(t + 0.55, 0.25 * k, 560, 0.3);
    this.rattle(t + 0.03, 10, 0.35 * k, 0.6);
    this.tone(t + 0.35, 'sine', 90, 40, 0.15, 0.35 * k);
  }

  /** Falling into a pit: air rushing, then a distant thud. */
  fall(t: number): void {
    this.burst(t, 'bandpass', 2200, 0.9, 0.35, this.e.sfx, 300, 1);
    this.tone(t, 'sine', 500, 90, 0.8, 0.12);
    this.tone(t + 0.85, 'sine', 90, 30, 0.35, 0.6);
    this.burst(t + 0.85, 'lowpass', 600, 0.3, 0.4, this.e.sfx, 80);
    this.rattle(t + 0.87, 5, 0.12, 0.3);
  }

  /** Countdown beep (n > 0) and GO (n = 0). */
  count(t: number, n: number): void {
    const f = n > 0 ? 880 : 1760;
    this.tone(t, 'square', f, f, n > 0 ? 0.12 : 0.45, 0.07);
    this.tone(t, 'sine', f, f, n > 0 ? 0.15 : 0.6, 0.18);
  }

  /** Reward chime (nice jump, near miss). */
  nice(t: number): void {
    this.tone(t, 'triangle', 1318.5, 1318.5, 0.25, 0.18);
    this.tone(t + 0.07, 'triangle', 1975.5, 1975.5, 0.35, 0.16);
    this.tone(t + 0.07, 'sine', 3951, 3951, 0.25, 0.04);
  }
}
