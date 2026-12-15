import { Engine, AudioSettings, StyleId } from './engine';
import { Layer, Music, songBars } from './music';
import { STYLES } from './songs';

/**
 * Pre-rendered race music. Synthesizing the whole band live is the heaviest thing the audio thread does; on a phone
 * that is also busy drawing (and screen recording) it can fall behind, and the sound turns into stutter. So each
 * style's race song is rendered once, in the background, into three layers that are then just played back:
 *   base  kick, bass, harmony, arpeggio, risers
 *   drive snare, claps, hi-hats
 *   lead  the melody
 * Intensity (speed) fades the layers in and out, exactly like the live version gates them.
 */
export const LAYERS: Layer[] = ['base', 'drive', 'lead'];
/** 32 kHz keeps memory modest (about 21 MB per 70 s song with three stereo layers) and still reaches 16 kHz. */
export const BAKE_RATE = 32000;
/** Reverb / delay tail rendered past the end of the song, folded back onto the start of the loop. */
export const TAIL_SECS = 3;

export interface Baked {
  style: StyleId;
  stems: Record<Layer, AudioBuffer>;
  /** seconds: the song plays once from 0, then loops between these */
  loopStart: number;
  loopEnd: number;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Layer volumes for an intensity (0..1): the groove is always there, drums arrive early, the melody a bit later. */
export function stemGains(i: number): Record<Layer, number> {
  const x = Math.max(0, Math.min(1, i));
  return { base: 0.7 + 0.3 * x, drive: smooth(0.1, 0.3, x), lead: smooth(0.28, 0.42, x) * (0.75 + 0.25 * x) };
}

/** Where the loop starts and ends, in seconds, for a style. */
export function loopOf(style: StyleId): { loopStart: number; loopEnd: number } {
  const s = STYLES[style], bar = (60 / s.bpm) * 4;
  const before = s.order.slice(0, s.loopFrom).reduce((n, sec) => n + sec.chords.length, 0);
  return { loopStart: before * bar, loopEnd: songBars(s) * bar };
}

/** Add the part of `data` past `end` onto the samples starting at `start` (so the loop's reverb tail carries over the seam). Returns the trimmed copy. */
export function foldTail(data: Float32Array, start: number, end: number): Float32Array {
  const out = data.slice(0, end);
  const n = Math.min(data.length - end, end - start);
  for (let i = 0; i < n; i++) out[start + i] += data[end + i];
  return out;
}

async function renderStem(style: StyleId, layer: Layer, yieldToUi: () => Promise<void>): Promise<AudioBuffer> {
  const { loopStart, loopEnd } = loopOf(style);
  const sr = BAKE_RATE, len = Math.ceil((loopEnd + TAIL_SECS) * sr);
  const ctx = new OfflineAudioContext(2, len, sr);
  const settings: AudioSettings = { music: 1, sfx: 1, muted: false, style };
  const e = new Engine(ctx, settings, { bake: true });
  const m = new Music(e, style);
  m.baking = true; m.layers = [layer];
  m.setIntensity(1);
  m.go('race', 0);
  // Lay out the notes a few seconds at a time, letting the game breathe in between (thousands of nodes in one go would hitch it).
  // Nothing new starts after the end of the song; the tail just rings out.
  for (let t = 0; t < loopEnd; t += 0.5) {
    m.scheduleUntil(Math.min(t + 0.5, loopEnd));
    if (Math.round(t / 0.5) % 8 === 7) await yieldToUi();
  }
  const raw = await ctx.startRendering();
  const a = Math.round(loopStart * sr), b = Math.round(loopEnd * sr);
  const out = new AudioBuffer({ numberOfChannels: 2, length: b, sampleRate: sr });
  for (let ch = 0; ch < 2; ch++) out.copyToChannel(foldTail(raw.getChannelData(ch), a, b) as Float32Array<ArrayBuffer>, ch);
  return out;
}

/** Render every layer of a style's race song (one after the other, so the phone is never loaded with all of it at once). */
export async function bake(style: StyleId, yieldToUi: () => Promise<void> = () => new Promise((r) => setTimeout(r, 16))): Promise<Baked> {
  const stems = {} as Record<Layer, AudioBuffer>;
  // Offline renders run on their own thread, so on a multi-core phone the three layers can go at once (done sooner, same total work).
  if ((navigator.hardwareConcurrency ?? 2) >= 4) {
    const all = await Promise.all(LAYERS.map((l) => renderStem(style, l, yieldToUi)));
    LAYERS.forEach((l, k) => { stems[l] = all[k]; });
  } else {
    for (const l of LAYERS) { stems[l] = await renderStem(style, l, yieldToUi); await yieldToUi(); }
  }
  return { style, stems, ...loopOf(style) };
}

interface Voice { src: AudioBufferSourceNode; gain: GainNode }

/** Plays a Baked song into the engine's music buses and follows intensity. */
export class BakedPlayer {
  private voices: Voice[] = [];
  constructor(private e: Engine) {}

  /** Start at time t, `offset` seconds into the song (the intro plays once; then it loops). */
  start(b: Baked, t: number, offset = 0): void {
    this.stop(t, 0.02);
    const c = this.e.ctx;
    for (const l of LAYERS) {
      const src = c.createBufferSource();
      src.buffer = b.stems[l];
      src.loop = true; src.loopStart = b.loopStart; src.loopEnd = b.loopEnd;
      const gain = c.createGain(); gain.gain.value = 0;
      src.connect(gain).connect(l === 'drive' ? this.e.drumIn : this.e.musicIn);
      src.start(t, Math.min(offset, b.loopEnd - 0.01));
      this.voices.push({ src, gain });
    }
  }

  /** Fade each layer to its level for this intensity (`snap`: no smoothing, used right at the start). */
  setIntensity(i: number, t: number, snap = false): void {
    if (!this.voices.length) return;
    const g = stemGains(i);
    this.voices.forEach((v, k) => {
      const target = g[LAYERS[k]];
      if (snap) v.gain.gain.setValueAtTime(target, t); else v.gain.gain.setTargetAtTime(target, t, 0.12);
    });
  }

  stop(t: number, fade = 0.1): void {
    for (const v of this.voices) {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setTargetAtTime(0, t, fade / 3);
      v.src.stop(t + fade + 0.05);
    }
    this.voices = [];
  }
}
