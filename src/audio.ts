/** Procedural sound (WebAudio): no asset files. Must be started from a user gesture. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private windGain!: GainNode; private windFilter!: BiquadFilterNode;
  private rumbleGain!: GainNode;
  private bgmGain!: GainNode;
  private noise!: AudioBuffer;
  private bgmStep = 0; private nextNote = 0;
  muted = localStorage.getItem('dh_mute') === '1';

  start(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);
    // shared looping noise
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type: BiquadFilterType, freq: number): [GainNode, BiquadFilterNode] => {
      const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return [g, f];
    };
    [this.windGain, this.windFilter] = loop('bandpass', 600);
    [this.rumbleGain] = loop('lowpass', 180);
    this.bgmGain = ctx.createGain(); this.bgmGain.gain.value = 0.05; this.bgmGain.connect(this.master);
    this.nextNote = ctx.currentTime + 0.2;
    window.setInterval(() => this.scheduleBgm(), 120);
  }

  /** Call every frame: continuous wind / road noise follow speed and ground contact. */
  update(speed: number, grounded: boolean, alive: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 22);
    this.windGain.gain.setTargetAtTime(alive ? 0.05 + k * 0.32 : 0.04, t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + k * 1400, t, 0.1);
    this.rumbleGain.gain.setTargetAtTime(alive && grounded ? 0.03 + k * 0.28 : 0, t, 0.06);
  }

  setMuted(m: boolean): void {
    this.muted = m;
    localStorage.setItem('dh_mute', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }
  suspend(): void { void this.ctx?.suspend(); }
  resume(): void { void this.ctx?.resume(); }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number): void {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  private burst(freq: number, dur: number, vol: number): void {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime, s = ctx.createBufferSource(); s.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(60, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + dur + 0.02);
  }

  jump(): void { this.tone('sine', 280, 620, 0.18, 0.25); }
  land(hard: number): void { this.tone('sine', 120, 45, 0.18, 0.4 * hard); this.burst(900, 0.15, 0.3 * hard); }
  crash(): void { this.burst(2400, 0.7, 0.9); this.tone('sawtooth', 200, 40, 0.5, 0.25); }
  fall(): void { this.tone('sine', 700, 60, 0.9, 0.3); }
  warn(): void { this.tone('square', 880, 880, 0.07, 0.07); }
  nice(): void { this.tone('triangle', 660, 990, 0.2, 0.2); }

  /** Gentle pentatonic arpeggio over a slow bass, scheduled slightly ahead of time. */
  private scheduleBgm(): void {
    const ctx = this.ctx; if (!ctx) return;
    const scale = [0, 2, 4, 7, 9], root = 220, beat = 0.24;
    while (this.nextNote < ctx.currentTime + 0.4) {
      const n = this.bgmStep++;
      const bar = Math.floor(n / 16), roots = [0, -3, -5, -2];
      const deg = scale[(n * 3 + (n >> 2)) % 5] + 12 * ((n >> 1) & 1);
      this.note(root * 2 ** ((roots[bar % 4] + deg) / 12), this.nextNote, beat * 0.9, 'triangle', 1);
      if (n % 4 === 0) this.note(root / 2 * 2 ** (roots[bar % 4] / 12), this.nextNote, beat * 3.5, 'sine', 1.6);
      this.nextNote += beat;
    }
  }
  private note(freq: number, t: number, dur: number, type: OscillatorType, vol: number): void {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.bgmGain); o.start(t); o.stop(t + dur + 0.05);
  }
}
