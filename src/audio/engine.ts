/**
 * Audio foundation: one context, three buses (music / sfx / ride) into a master compressor,
 * shared reverb + tempo delay sends, sidechain "duck" for the music, and shared noise buffers.
 * Everything takes explicit times so the same code renders in real time or offline (previews).
 */
export type Ctx = BaseAudioContext;

export interface AudioSettings { music: number; sfx: number; muted: boolean; style: StyleId }
export type StyleId = 'synthpop' | 'rock' | 'edm';

const KEY = 'dh_audio';
export function loadSettings(): AudioSettings {
  const def: AudioSettings = { music: 0.7, sfx: 0.9, muted: false, style: 'synthpop' };
  try {
    const s = { ...def, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    if (localStorage.getItem('dh_mute') === '1') s.muted = true; // older versions stored this separately
    return s;
  } catch { return def; }
}
export function saveSettings(s: AudioSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); localStorage.removeItem('dh_mute'); } catch { /* private mode */ }
}

export class Engine {
  readonly master: GainNode;
  /** music path: musicIn -> filter -> duck -> musicGain -> master */
  readonly musicIn: GainNode;
  readonly musicFilter: BiquadFilterNode;
  readonly duck: GainNode;
  readonly musicGain: GainNode;
  /** drums skip the sidechain duck but share the filter */
  readonly drumIn: GainNode;
  readonly drumFilter: BiquadFilterNode;
  readonly sfx: GainNode;
  readonly ride: GainNode;
  readonly reverbSend: GainNode;
  readonly delaySend: GainNode;
  readonly delay: DelayNode;
  readonly white: AudioBuffer;
  readonly pink: AudioBuffer;
  /** soft-clip curve for guitars */
  readonly driveCurve: Float32Array;

  /** `bake`: render the music for later playback: no master compressor (the live mix has one) and unity music gain. */
  constructor(readonly ctx: Ctx, settings: AudioSettings, opts: { bake?: boolean } = {}) {
    const c = ctx;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master = c.createGain();
    this.master.gain.value = settings.muted ? 0 : 1;
    if (opts.bake) this.master.connect(c.destination); else this.master.connect(comp).connect(c.destination);

    this.musicGain = c.createGain(); this.musicGain.gain.value = opts.bake ? 1 : settings.music * 0.55;
    this.musicGain.connect(this.master);
    this.duck = c.createGain(); this.duck.connect(this.musicGain);
    this.musicFilter = c.createBiquadFilter(); this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 18000; this.musicFilter.Q.value = 0.7;
    this.musicFilter.connect(this.duck);
    this.musicIn = c.createGain(); this.musicIn.connect(this.musicFilter);
    // drums go through the filter but around the duck
    this.drumIn = c.createGain();
    this.drumFilter = c.createBiquadFilter(); this.drumFilter.type = 'lowpass'; this.drumFilter.frequency.value = 18000;
    this.drumIn.connect(this.drumFilter).connect(this.musicGain);

    this.sfx = c.createGain(); this.sfx.gain.value = settings.sfx; this.sfx.connect(this.master);
    this.ride = c.createGain(); this.ride.gain.value = settings.sfx; this.ride.connect(this.master);

    // reverb: generated impulse response (stereo, ~2 s)
    const conv = c.createConvolver();
    conv.buffer = this.impulse(2.2, 2.8);
    this.reverbSend = c.createGain(); this.reverbSend.gain.value = 0.9;
    this.reverbSend.connect(conv).connect(this.musicGain);
    // tempo delay with a darkening feedback loop
    this.delay = c.createDelay(2);
    this.delay.delayTime.value = 0.32;
    const fb = c.createGain(); fb.gain.value = 0.34;
    const dlp = c.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 3200;
    this.delaySend = c.createGain(); this.delaySend.gain.value = 0.8;
    this.delaySend.connect(this.delay);
    this.delay.connect(dlp).connect(fb).connect(this.delay);
    const delayOut = c.createGain(); delayOut.gain.value = 0.55;
    dlp.connect(delayOut).connect(this.musicIn);

    this.white = this.noise(2, false);
    this.pink = this.noise(2, true);
    this.driveCurve = makeDrive(28);
  }

  setTempo(bpm: number): void { this.delay.delayTime.value = (60 / bpm) * 0.75; } // dotted eighth

  /** Low-pass the whole music mix (both paths). */
  setMusicCutoff(hz: number, t: number, tc = 0.15): void {
    this.musicFilter.frequency.setTargetAtTime(hz, t, tc);
    this.drumFilter.frequency.setTargetAtTime(hz, t, tc);
  }

  /** Sidechain pump: dip the (non-drum) music under each kick. */
  pump(t: number, depth: number, release: number): void {
    if (depth <= 0) return;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1 - depth, t);
    g.linearRampToValueAtTime(1, t + release);
  }

  setLevels(s: AudioSettings, t: number): void {
    this.master.gain.setTargetAtTime(s.muted ? 0 : 1, t, 0.03);
    this.musicGain.gain.setTargetAtTime(s.music * 0.55, t, 0.05);
    this.sfx.gain.setTargetAtTime(s.sfx, t, 0.05);
    this.ride.gain.setTargetAtTime(s.sfx, t, 0.05);
  }

  private noise(seconds: number, pink: boolean): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (!pink) { d[i] = w; continue; }
      // Paul Kellet's pink filter
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    }
    return buf;
  }

  private impulse(seconds: number, decay: number): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay) * 0.5;
    }
    return buf;
  }

  /** A looping noise source (started at t). */
  noiseSource(t: number, pink = false): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = pink ? this.pink : this.white;
    s.loop = true;
    s.start(t, Math.random() * 1.5);
    return s;
  }
}

export function makeDrive(k: number): Float32Array {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

export const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
