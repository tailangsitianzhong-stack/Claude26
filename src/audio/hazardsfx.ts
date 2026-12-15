import { Engine } from './engine';

/** Oncoming car, in listener (camera) space: -z ahead, +x right. `radial` > 0 when it is getting closer (m/s). */
export interface CarSound { id: number; x: number; y: number; z: number; speed: number; radial: number }

interface Voice { id: number | null; pan: PannerNode; e1: OscillatorNode; e2: OscillatorNode; eng: GainNode; tyre: GainNode }

/**
 * Sounds for the moving hazards: a creaking, crashing tree and cars with an engine you hear coming
 * (placed in 3D, Doppler-shifted) and a horn.
 */
export class HazardSfx {
  private voices: Voice[] = [];

  constructor(readonly e: Engine, slots = 2) {
    const c = e.ctx;
    for (let i = 0; i < slots; i++) {
      const pan = c.createPanner();
      pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = 6; pan.rolloffFactor = 1.1; pan.maxDistance = 250;
      pan.connect(e.ride);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 1.5;
      const eng = c.createGain(); eng.gain.value = 0;
      const e1 = c.createOscillator(); e1.type = 'sawtooth'; e1.frequency.value = 60;
      const e2 = c.createOscillator(); e2.type = 'square'; e2.frequency.value = 120;
      const g2 = c.createGain(); g2.gain.value = 0.35;
      // a little engine roughness
      const wob = c.createOscillator(), wg = c.createGain(); wob.frequency.value = 9; wg.gain.value = 3;
      wob.connect(wg); wg.connect(e1.frequency); wg.connect(e2.frequency);
      e1.connect(lp); e2.connect(g2).connect(lp); lp.connect(eng).connect(pan);
      e1.start(); e2.start(); wob.start();
      const tf = c.createBiquadFilter(); tf.type = 'bandpass'; tf.frequency.value = 700; tf.Q.value = 0.8;
      const tyre = c.createGain(); tyre.gain.value = 0;
      e.noiseSource(0, true).connect(tf).connect(tyre).connect(pan);
      this.voices.push({ id: null, pan, e1, e2, eng, tyre });
    }
  }

  private setPos(p: PannerNode, x: number, y: number, z: number, t: number): void {
    if (p.positionX) { p.positionX.setTargetAtTime(x, t, 0.03); p.positionY.setTargetAtTime(y, t, 0.03); p.positionZ.setTargetAtTime(z, t, 0.03); }
    else (p as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
  }

  cars(t: number, list: CarSound[]): void {
    const want = new Set(list.map((c) => c.id));
    for (const v of this.voices) if (v.id !== null && !want.has(v.id)) { v.id = null; v.eng.gain.setTargetAtTime(0, t, 0.1); v.tyre.gain.setTargetAtTime(0, t, 0.1); }
    for (const car of list) {
      let v = this.voices.find((x) => x.id === car.id);
      if (!v) { v = this.voices.find((x) => x.id === null); if (!v) continue; v.id = car.id; }
      this.setPos(v.pan, car.x, car.y, car.z, t);
      const doppler = 343 / (343 - Math.max(-60, Math.min(60, car.radial)));
      const f = (34 + car.speed * 2.6) * doppler;
      v.e1.frequency.setTargetAtTime(f, t, 0.05);
      v.e2.frequency.setTargetAtTime(f * 2, t, 0.05);
      v.eng.gain.setTargetAtTime(0.32, t, 0.15);
      v.tyre.gain.setTargetAtTime(0.18, t, 0.15);
    }
  }

  /** Two-tone horn from the car (falls back to the plain sfx bus if the car has no voice). */
  horn(t: number, id: number): void {
    const c = this.e.ctx, v = this.voices.find((x) => x.id === id);
    const out: AudioNode = v ? v.pan : this.e.sfx;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5, t + 0.02);
    g.gain.setValueAtTime(0.5, t + 0.22); g.gain.linearRampToValueAtTime(0.0001, t + 0.26);
    g.gain.setValueAtTime(0.0001, t + 0.33); g.gain.linearRampToValueAtTime(0.5, t + 0.35);
    g.gain.setValueAtTime(0.5, t + 0.75); g.gain.linearRampToValueAtTime(0.0001, t + 0.82);
    for (const f of [415, 520]) {
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f;
      o.connect(lp); o.start(t); o.stop(t + 0.85);
    }
    lp.connect(g).connect(out);
  }

  private burst(t: number, type: BiquadFilterType, f0: number, f1: number, dur: number, vol: number, q = 1): void {
    const c = this.e.ctx, n = c.createBufferSource(); n.buffer = this.e.white;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(f).connect(g).connect(this.e.sfx); n.start(t, Math.random() * 1.5); n.stop(t + dur + 0.05);
  }

  /** Wood under strain: a low, stuttering creak with snaps. */
  treeWarn(t: number, vol: number): void {
    const c = this.e.ctx, o = c.createOscillator(), bp = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(70, t);
    for (let k = 0; k < 9; k++) o.frequency.setValueAtTime(55 + Math.random() * 60, t + k * 0.09);
    bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 4;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5 * vol, t + 0.15);
    g.gain.setTargetAtTime(0.0001, t + 0.7, 0.08);
    o.connect(bp).connect(g).connect(this.e.sfx); o.start(t); o.stop(t + 1.1);
    for (let k = 0; k < 4; k++) this.burst(t + 0.1 + Math.random() * 0.6, 'highpass', 2500, 1800, 0.03, 0.35 * vol, 1);
  }

  /** Branches rushing through the air. */
  treeFall(t: number, vol: number): void {
    const c = this.e.ctx, n = c.createBufferSource(); n.buffer = this.e.white;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9;
    f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(2600, t + 1);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4 * vol, t + 0.95);
    g.gain.setValueAtTime(0.0001, t + 1.02);
    n.connect(f).connect(g).connect(this.e.sfx); n.start(t); n.stop(t + 1.1);
  }

  /** The trunk hits the road. */
  treeLand(t: number, vol: number): void {
    const c = this.e.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(75, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.45);
    g.gain.setValueAtTime(1.0 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(g).connect(this.e.sfx); o.start(t); o.stop(t + 0.55);
    this.burst(t, 'lowpass', 2600, 200, 0.7, 0.6 * vol);
    for (let k = 0; k < 8; k++) this.burst(t + Math.random() * 0.4, 'bandpass', 1500 + Math.random() * 3000, 900, 0.05, 0.3 * vol, 3);
  }

  /** A boulder breaks loose: a rumble that swells, with heavy bumps as it tumbles down. */
  boulderRoll(t: number, vol: number): void {
    const c = this.e.ctx, n = c.createBufferSource(); n.buffer = this.e.white;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(140, t); lp.frequency.linearRampToValueAtTime(380, t + 1.6); lp.Q.value = 1.2;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1.1 * vol, t + 1.3); g.gain.setTargetAtTime(0.0001, t + 1.7, 0.25);
    n.connect(lp).connect(g).connect(this.e.sfx); n.start(t, Math.random() * 1.5); n.stop(t + 2.6);
    for (let k = 0; k < 9; k++) {
      const at = t + 0.08 + k * 0.17 + Math.random() * 0.06, o = c.createOscillator(), og = c.createGain();
      o.frequency.setValueAtTime(70 + Math.random() * 30, at); o.frequency.exponentialRampToValueAtTime(32, at + 0.14);
      og.gain.setValueAtTime((0.25 + k * 0.05) * vol, at); og.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
      o.connect(og).connect(this.e.sfx); o.start(at); o.stop(at + 0.2);
    }
  }

  /** The boulder goes by: a heavy rushing pass and one last thud. */
  boulderPass(t: number, vol: number): void {
    const c = this.e.ctx, n = c.createBufferSource(); n.buffer = this.e.white;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(320, t); bp.frequency.exponentialRampToValueAtTime(110, t + 0.6);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.9 * vol, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
    n.connect(bp).connect(g).connect(this.e.sfx); n.start(t, Math.random()); n.stop(t + 0.7);
    const o = c.createOscillator(), og = c.createGain();
    o.frequency.setValueAtTime(60, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.3);
    og.gain.setValueAtTime(0.6 * vol, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    o.connect(og).connect(this.e.sfx); o.start(t); o.stop(t + 0.35);
  }

  stop(t: number): void { this.cars(t, []); }
}
