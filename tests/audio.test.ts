import { describe, it, expect } from 'vitest';
import { degToSemi, STYLES, STYLE_IDS, chordMidis, bassMidi } from '../src/audio/songs';
import { cutoffFor, songBars } from '../src/audio/music';
import { freehubRate, surfaceMix, treadRate } from '../src/audio/ride';
import { rideScript } from '../src/audio/preview';

describe('music theory helpers', () => {
  it('maps scale degrees to semitones across octaves', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(degToSemi)).toEqual([0, 2, 4, 5, 7, 9, 11, 12]);
    expect(degToSemi(-1)).toBe(-1);
    expect(degToSemi(-3)).toBe(-5);
    expect(degToSemi(9)).toBe(16);
  });
  it('voices chords in a fixed window below the melody', () => {
    for (const id of STYLE_IDS) {
      const s = STYLES[id];
      for (let r = 0; r < 7; r++) {
        const c = chordMidis(s.key, r);
        expect(c).toHaveLength(3);
        expect([...c].sort((a, b) => a - b)).toEqual(c);
        for (const m of c) { expect(m).toBeGreaterThanOrEqual(s.key - 17); expect(m).toBeLessThanOrEqual(s.key - 4); }
        const b = bassMidi(s.key, r);
        expect(b).toBeLessThan(c[0]);
        expect(b).toBeGreaterThanOrEqual(28);
      }
    }
  });
});

describe('songs', () => {
  for (const id of STYLE_IDS) {
    const s = STYLES[id];
    it(`${id}: patterns are one bar of 16ths`, () => {
      for (const p of Object.values(s.drums)) for (const row of [p!.kick, p!.snare, p!.hat, p!.open, p!.clap ?? '.'.repeat(16)]) expect(row).toHaveLength(16);
      expect(s.bassPat.verse).toHaveLength(16);
      expect(s.bassPat.chorus).toHaveLength(16);
    });
    it(`${id}: melodies fit their bars without overlapping notes`, () => {
      for (const sec of [...s.order, s.calm]) {
        expect(sec.chords.length).toBeGreaterThan(0);
        if (!sec.melody) continue;
        expect(sec.chords.length % sec.melody.length).toBe(0);
        for (const bar of sec.melody) {
          let end = 0;
          for (const [st, , len] of bar) {
            expect(st).toBeGreaterThanOrEqual(end);
            expect(len).toBeGreaterThan(0);
            end = st + len;
          }
          expect(end).toBeLessThanOrEqual(16);
        }
      }
    });
    it(`${id}: song is long enough before looping and the loop point is valid`, () => {
      expect(songBars(s)).toBeGreaterThanOrEqual(24);
      expect(s.loopFrom).toBeGreaterThanOrEqual(0);
      expect(s.loopFrom).toBeLessThan(s.order.length);
      expect(s.order.some((x) => x.energy >= 1)).toBe(true);
    });
  }
});

describe('intensity filter', () => {
  it('opens monotonically from muffled to full range', () => {
    expect(cutoffFor(0)).toBeCloseTo(650, 0);
    expect(cutoffFor(1)).toBeCloseTo(18000, 0);
    let prev = 0;
    for (let i = 0; i <= 20; i++) { const f = cutoffFor(i / 20); expect(f).toBeGreaterThan(prev); prev = f; }
    expect(cutoffFor(2)).toBe(cutoffFor(1));
  });
});

describe('ride sound helpers', () => {
  it('freehub clicks scale with wheel speed', () => {
    expect(freehubRate(0)).toBe(0);
    expect(freehubRate(-3)).toBe(0);
    expect(freehubRate(10)).toBeCloseTo(106, 0);
    expect(freehubRate(20)).toBeCloseTo(2 * freehubRate(10), 6);
    expect(treadRate(10)).toBeGreaterThan(freehubRate(10));
  });
  it('surface mix: road, gravel shoulder, grass; always sums to 1', () => {
    expect(surfaceMix(0).road).toBe(1);
    expect(surfaceMix(-2).road).toBe(1);
    expect(surfaceMix(4).gravel).toBeCloseTo(1, 5);
    expect(surfaceMix(-7).grass).toBe(1);
    for (let d = -9; d <= 9; d += 0.1) {
      const m = surfaceMix(d);
      expect(m.road + m.gravel + m.grass).toBeCloseTo(1, 6);
    }
  });
  it('preview ride script covers pedalling, coasting, jump and crash', () => {
    const at = (t: number) => rideScript(t);
    expect(at(2).pedalling).toBe(true);
    expect(at(6).pedalling).toBe(false);
    expect(at(15.5).grounded).toBe(false);
    expect(at(18.8).strain).toBeGreaterThan(0.8);
    expect(at(24).v).toBe(0);
  });
});
