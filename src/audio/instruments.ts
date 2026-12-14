import { Engine, midiToFreq } from './engine';

/**
 * Synthesised instruments. Each call schedules one note/hit at time t and cleans up after itself.
 * Volumes are roughly normalised so 1 = "lead level".
 */

function adsr(g: AudioParam, t: number, peak: number, a: number, d: number, s: number, hold: number, r: number): number {
  g.setValueAtTime(0.0001, t);
  g.linearRampToValueAtTime(peak, t + a);
  g.setTargetAtTime(peak * s, t + a, d / 3);
  const off = t + Math.max(a, hold);
  g.setTargetAtTime(0.0001, off, r / 4);
  return off + r;
}

function osc(e: Engine, type: OscillatorType, freq: number, t: number, end: number, detuneCents = 0): OscillatorNode {
  const o = e.ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(freq, t); o.detune.value = detuneCents;
  o.start(t); o.stop(end + 0.05);
  return o;
}

function noiseHit(e: Engine, t: number, dur: number): AudioBufferSourceNode {
  const s = e.ctx.createBufferSource();
  s.buffer = e.white;
  s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  return s;
}

function panner(e: Engine, pan: number): AudioNode {
  if (typeof (e.ctx as { createStereoPanner?: unknown }).createStereoPanner !== 'function') return e.ctx.createGain();
  const p = e.ctx.createStereoPanner(); p.pan.value = pan; return p;
}

// ---------------- drums ----------------
export function kick(e: Engine, t: number, vol = 1, punch = 1): void {
  const c = e.ctx, g = c.createGain();
  const o = osc(e, 'sine', 160 * punch, t, t + 0.5);
  o.frequency.exponentialRampToValueAtTime(44, t + 0.12);
  g.gain.setValueAtTime(vol * 1.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
  o.connect(g).connect(e.drumIn);
  // beater click
  const n = noiseHit(e, t, 0.02), hp = c.createBiquadFilter(), ng = c.createGain();
  hp.type = 'highpass'; hp.frequency.value = 2500;
  ng.gain.setValueAtTime(vol * 0.25, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.015);
  n.connect(hp).connect(ng).connect(e.drumIn);
}

export function snare(e: Engine, t: number, vol = 1, rev = 0.25): void {
  const c = e.ctx;
  const n = noiseHit(e, t, 0.25), bp = c.createBiquadFilter(), g = c.createGain();
  bp.type = 'bandpass'; bp.frequency.value = 2200; bp.Q.value = 0.6;
  g.gain.setValueAtTime(vol * 0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
  n.connect(bp).connect(g).connect(e.drumIn);
  const r = c.createGain(); r.gain.value = rev; g.connect(r).connect(e.reverbSend);
  const o = osc(e, 'triangle', 200, t, t + 0.12), og = c.createGain();
  o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
  og.gain.setValueAtTime(vol * 0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
  o.connect(og).connect(e.drumIn);
}

export function clap(e: Engine, t: number, vol = 1): void {
  const c = e.ctx;
  const n = noiseHit(e, t, 0.3), bp = c.createBiquadFilter(), g = c.createGain();
  bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 1.1;
  g.gain.setValueAtTime(0.0001, t);
  for (const k of [0, 0.011, 0.022]) { g.gain.setValueAtTime(vol * 0.9, t + k); g.gain.exponentialRampToValueAtTime(0.05, t + k + 0.009); }
  g.gain.setValueAtTime(vol * 0.6, t + 0.033); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
  n.connect(bp).connect(g).connect(e.drumIn);
  const r = c.createGain(); r.gain.value = 0.35; g.connect(r).connect(e.reverbSend);
}

export function hat(e: Engine, t: number, vol = 1, open = false, pan = 0): void {
  const c = e.ctx, dur = open ? 0.28 : 0.04;
  const n = noiseHit(e, t, dur), hp = c.createBiquadFilter(), g = c.createGain();
  hp.type = 'highpass'; hp.frequency.value = open ? 7000 : 8500;
  g.gain.setValueAtTime(vol * (open ? 0.28 : 0.32), t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  n.connect(hp).connect(g).connect(panner(e, pan)).connect(e.drumIn);
}

export function cymbal(e: Engine, t: number, vol = 1): void {
  const c = e.ctx;
  const n = noiseHit(e, t, 1.8), hp = c.createBiquadFilter(), g = c.createGain();
  hp.type = 'highpass'; hp.frequency.value = 4200;
  g.gain.setValueAtTime(vol * 0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.7);
  n.connect(hp).connect(g).connect(e.drumIn);
  const r = c.createGain(); r.gain.value = 0.3; g.connect(r).connect(e.reverbSend);
}

/** White-noise sweep up into a drop / chorus. */
export function riser(e: Engine, t: number, dur: number, vol = 1): void {
  const c = e.ctx;
  const n = noiseHit(e, t, dur), bp = c.createBiquadFilter(), g = c.createGain();
  bp.type = 'bandpass'; bp.Q.value = 2.5;
  bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(7000, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol * 0.35, t + dur);
  g.gain.setValueAtTime(0.0001, t + dur + 0.01);
  n.connect(bp).connect(g).connect(e.drumIn);
  const r = c.createGain(); r.gain.value = 0.4; g.connect(r).connect(e.reverbSend);
}

// ---------------- bass ----------------
export type BassKind = 'pluck' | 'drive' | 'sub';
export function bass(e: Engine, t: number, midi: number, dur: number, kind: BassKind, vol = 1): void {
  const c = e.ctx, f = midiToFreq(midi);
  const lp = c.createBiquadFilter(), g = c.createGain();
  lp.type = 'lowpass'; lp.Q.value = kind === 'pluck' ? 7 : 2;
  const top = kind === 'pluck' ? 2400 : kind === 'drive' ? 1400 : 900;
  lp.frequency.setValueAtTime(top, t); lp.frequency.setTargetAtTime(kind === 'sub' ? 500 : 280, t + 0.01, 0.06);
  const end = adsr(g.gain, t, vol * (kind === 'sub' ? 0.42 : kind === 'drive' ? 0.34 : 0.5), 0.005, 0.15, kind === 'pluck' ? 0.35 : 0.7, dur, 0.06);
  const o1 = osc(e, 'sawtooth', f, t, end);
  if (kind === 'drive') {
    const ws = c.createWaveShaper(); ws.curve = e.driveCurve as Float32Array<ArrayBuffer>;
    const pre = c.createGain(); pre.gain.value = 1.8;
    o1.connect(pre).connect(ws).connect(lp);
  } else o1.connect(lp);
  lp.connect(g).connect(e.musicIn);
  // clean sub octave keeps the low end solid on phone speakers' harmonics too
  const sub = osc(e, 'sine', f / (kind === 'sub' ? 1 : 2) , t, end), sg = c.createGain();
  adsr(sg.gain, t, vol * (kind === 'sub' ? 0.55 : kind === 'drive' ? 0.16 : 0.3), 0.005, 0.2, 0.8, dur, 0.06);
  sub.connect(sg).connect(e.musicIn);
}

// ---------------- chords ----------------
export function pad(e: Engine, t: number, midis: number[], dur: number, vol = 1, bright = 1800): void {
  const c = e.ctx, lp = c.createBiquadFilter(), g = c.createGain();
  lp.type = 'lowpass'; lp.frequency.value = bright; lp.Q.value = 0.5;
  const end = adsr(g.gain, t, vol * 0.13, 0.12, 0.4, 0.8, dur, 0.5);
  const L = panner(e, -0.6), R = panner(e, 0.6);
  for (const m of midis) for (const det of [-9, 9]) osc(e, 'sawtooth', midiToFreq(m), t, end, det).connect(det < 0 ? L : R);
  L.connect(lp); R.connect(lp);
  lp.connect(g);
  g.connect(e.musicIn);
  const r = c.createGain(); r.gain.value = 0.5; g.connect(r).connect(e.reverbSend);
}

/** Detuned-saw chord stab (EDM drop / trance). */
export function supersaw(e: Engine, t: number, midis: number[], dur: number, vol = 1, cutoff = 5000): void {
  const c = e.ctx, lp = c.createBiquadFilter(), g = c.createGain();
  lp.type = 'lowpass'; lp.Q.value = 1.2;
  lp.frequency.setValueAtTime(cutoff, t); lp.frequency.setTargetAtTime(cutoff * 0.35, t + 0.02, 0.18);
  const end = adsr(g.gain, t, vol * 0.11, 0.008, 0.2, 0.55, dur, 0.12);
  const L = panner(e, -0.7), R = panner(e, 0.7);
  L.connect(lp); R.connect(lp);
  for (const m of midis) for (const det of [-16, 0, 16]) osc(e, 'sawtooth', midiToFreq(m), t, end, det + (Math.random() - 0.5) * 4).connect(det < 0 ? L : det > 0 ? R : lp);
  lp.connect(g).connect(e.musicIn);
  const r = c.createGain(); r.gain.value = 0.35; g.connect(r).connect(e.reverbSend);
  const d = c.createGain(); d.gain.value = 0.18; g.connect(d).connect(e.delaySend);
}

/** Distorted power chord (root, fifth, octave), double-tracked left/right like a real rhythm guitar. */
let chugSide = 0.7;
export function powerChord(e: Engine, t: number, root: number, dur: number, vol = 1, muted = false): void {
  const c = e.ctx;
  // open chords are double-tracked; palm-muted chugs alternate sides (half the voices, same width)
  const sides = muted ? [(chugSide = -chugSide)] : [-0.7, 0.7];
  for (const side of sides) {
    const pre = c.createGain(); pre.gain.value = 2.2;
    const ws = c.createWaveShaper(); ws.curve = e.driveCurve as Float32Array<ArrayBuffer>;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = muted ? 1500 : 5200;
    const body = c.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 2400; body.gain.value = 6; body.Q.value = 0.8;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 230; hp.Q.value = 0.7;
    const mid = c.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 900; mid.gain.value = 4; mid.Q.value = 0.9;
    const g = c.createGain();
    const end = muted ? adsr(g.gain, t, vol * 0.12, 0.003, 0.08, 0.25, Math.min(dur, 0.12), 0.05)
      : adsr(g.gain, t, vol * 0.1, 0.004, 0.5, 0.75, dur, 0.12);
    for (const iv of muted ? [0, 7] : [0, 7, 12]) osc(e, 'sawtooth', midiToFreq(root + iv), t, end, side * 6 + (Math.random() - 0.5) * 5).connect(pre);
    pre.connect(ws).connect(hp).connect(mid).connect(lp).connect(body).connect(g).connect(panner(e, side)).connect(e.musicIn);
  }
}

// ---------------- melodic ----------------
/** Short plucked synth for arpeggios; rings into the tempo delay. */
export function pluck(e: Engine, t: number, midi: number, dur: number, vol = 1, pan = 0, wave: OscillatorType = 'square'): void {
  const c = e.ctx, lp = c.createBiquadFilter(), g = c.createGain();
  lp.type = 'lowpass'; lp.Q.value = 3;
  lp.frequency.setValueAtTime(5200, t); lp.frequency.setTargetAtTime(700, t + 0.005, 0.07);
  const end = adsr(g.gain, t, vol * 0.12, 0.003, 0.12, 0.2, dur, 0.08);
  osc(e, wave, midiToFreq(midi), t, end).connect(lp);
  lp.connect(g).connect(panner(e, pan)).connect(e.musicIn);
  const d = c.createGain(); d.gain.value = 0.45; g.connect(d).connect(e.delaySend);
}

export type LeadKind = 'synth' | 'guitar' | 'saw';
/** Lead voice with delayed vibrato. Guitar slides into long notes and runs through an overdriven amp. */
export function lead(e: Engine, t: number, midi: number, dur: number, kind: LeadKind, vol = 1): void {
  const c = e.ctx, f = midiToFreq(midi), g = c.createGain();
  const end = adsr(g.gain, t, vol * (kind === 'guitar' ? 0.12 : 0.16), kind === 'guitar' ? 0.006 : 0.012, 0.25, kind === 'guitar' ? 0.7 : 0.75, dur, kind === 'guitar' ? 0.18 : 0.09);
  const vib = c.createOscillator(), vg = c.createGain();
  vib.frequency.value = kind === 'guitar' ? 5.2 : 5.8;
  vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(kind === 'guitar' ? 22 : 12, t + Math.min(0.35, dur * 0.6));
  vib.connect(vg); vib.start(t); vib.stop(end + 0.05);
  const voices: OscillatorNode[] = kind === 'synth'
    ? [osc(e, 'square', f, t, end), osc(e, 'sawtooth', f, t, end, 7)]
    : kind === 'saw' ? [osc(e, 'sawtooth', f, t, end, -10), osc(e, 'sawtooth', f, t, end, 10), osc(e, 'sawtooth', f * 2, t, end, 3)]
      : [osc(e, 'sawtooth', f, t, end), osc(e, 'square', f, t, end, 9)];
  for (const o of voices) {
    vg.connect(o.detune);
    if (kind === 'guitar' && dur > 0.25) { o.frequency.setValueAtTime(f * Math.pow(2, -2 / 12), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.07); }
  }
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = kind === 'guitar' ? 4500 : kind === 'saw' ? 6000 : 4800; lp.Q.value = 0.8;
  if (kind === 'guitar') {
    const pre = c.createGain(); pre.gain.value = 2.6;
    const ws = c.createWaveShaper(); ws.curve = e.driveCurve as Float32Array<ArrayBuffer>; ws.oversample = '2x';
    for (const o of voices) o.connect(pre);
    pre.connect(ws).connect(lp);
  } else for (const o of voices) o.connect(lp);
  lp.connect(g).connect(e.musicIn);
  const d = c.createGain(); d.gain.value = kind === 'guitar' ? 0.25 : 0.38; g.connect(d).connect(e.delaySend);
  const r = c.createGain(); r.gain.value = 0.35; g.connect(r).connect(e.reverbSend);
}
