import { describe, expect, it } from 'vitest';
import { foldTail, loopOf, stemGains } from '../src/audio/bake';
import { signature } from '../src/audio/bakecache';
import { songBars } from '../src/audio/music';
import { STYLES, STYLE_IDS } from '../src/audio/songs';

describe('baked race music', () => {
  it('fades the layers in with speed: groove always, drums early, melody a little later', () => {
    let prev = stemGains(0);
    expect(prev.base).toBeGreaterThan(0.6);
    expect(prev.drive).toBe(0);
    expect(prev.lead).toBe(0);
    for (let i = 0.05; i <= 1.0001; i += 0.05) {
      const g = stemGains(i);
      for (const k of ['base', 'drive', 'lead'] as const) { expect(g[k]).toBeGreaterThanOrEqual(prev[k] - 1e-9); expect(g[k]).toBeLessThanOrEqual(1.0001); }
      prev = g;
    }
    expect(stemGains(0.2).drive).toBeGreaterThan(0);
    expect(stemGains(0.2).lead).toBe(0);
    expect(stemGains(1)).toEqual({ base: 1, drive: 1, lead: 1 });
    expect(stemGains(5).base).toBe(1);   // out-of-range intensity is clamped
    expect(stemGains(-3).drive).toBe(0);
  });
  it('loops over the part of the song after the intro, for every style', () => {
    for (const id of STYLE_IDS) {
      const s = STYLES[id], bar = (60 / s.bpm) * 4, { loopStart, loopEnd } = loopOf(id);
      expect(loopEnd).toBeCloseTo(songBars(s) * bar, 6);
      expect(loopStart).toBeGreaterThan(0);
      expect(loopStart).toBeLessThan(loopEnd);
      expect(loopEnd - loopStart).toBeGreaterThan(30);               // a long loop, not a short repeat
      expect(loopStart / bar).toBeCloseTo(Math.round(loopStart / bar), 6); // on a bar line
    }
  });
  it('folds the reverb tail past the end back onto the start of the loop', () => {
    const data = Float32Array.from([1, 1, 1, 1, 1, 1, 1, 1, 0.5, 0.25, 0.125]);   // song = first 8 samples, tail = last 3
    const out = foldTail(data, 2, 8);
    expect(out.length).toBe(8);
    expect(Array.from(out)).toEqual([1, 1, 1.5, 1.25, 1.125, 1, 1, 1]);
    // a tail longer than the loop itself is cut to fit
    expect(foldTail(Float32Array.from([1, 2, 3, 4, 5, 6]), 2, 4).length).toBe(4);
  });
  it('tells a changed song from an unchanged one (so an old render is never reused)', () => {
    const sigs = STYLE_IDS.map(signature);
    expect(new Set(sigs).size).toBe(sigs.length);
    expect(signature('rock')).toBe(signature('rock'));
  });
});
