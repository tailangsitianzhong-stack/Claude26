import { describe, expect, it } from 'vitest';
import { checkScore, cleanName, MAX_AVG_SPEED, MIN_DIST, NAME_MAX, PID_RE, weekEnd, weekIndex } from '../shared/leaderboard';

const jst = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) - 9 * 3600_000;

describe('week boundaries (Monday 00:00 JST)', () => {
  it('rolls over exactly at Monday midnight in Japan', () => {
    // 2026-12-14 is a Monday
    const mon = jst(2026, 12, 14);
    expect(weekIndex(mon)).toBe(weekIndex(mon + 3 * 86400_000));
    expect(weekIndex(mon - 1)).toBe(weekIndex(mon) - 1);
    expect(weekIndex(jst(2026, 12, 20, 23, 59))).toBe(weekIndex(mon));
    expect(weekIndex(jst(2026, 12, 21))).toBe(weekIndex(mon) + 1);
  });
  it('weekEnd is the next Monday 00:00 JST', () => {
    const t = jst(2026, 12, 16, 15, 30);
    expect(weekEnd(t)).toBe(jst(2026, 12, 21));
    expect(weekIndex(weekEnd(t))).toBe(weekIndex(t) + 1);
    expect(weekIndex(weekEnd(t) - 1)).toBe(weekIndex(t));
  });
});

describe('names', () => {
  it('trims, caps at 12 characters and removes control / invisible characters', () => {
    expect(cleanName('  taro  ')).toBe('taro');
    expect(cleanName('あ'.repeat(30))).toBe('あ'.repeat(NAME_MAX));
    expect(cleanName('a\u0000b‮c​d\ne')).toBe('a b c d e');
    expect(cleanName('')).toBe('rider');
    expect(cleanName('   ')).toBe('rider');
    expect(cleanName('​​')).toBe('rider');
    expect(cleanName(42)).toBe('rider');
    expect(cleanName(undefined)).toBe('rider');
    expect(cleanName('😀'.repeat(20))).toBe('😀'.repeat(NAME_MAX));
  });
});

describe('score plausibility', () => {
  it('accepts a normal run and rejects absurd ones', () => {
    expect(checkScore(1500, 70_000)).toBe('ok');           // ~21 m/s average
    expect(checkScore(MIN_DIST, 5_000)).toBe('ok');
    expect(checkScore(50_000, 60_000)).toBe('toofast');
    expect(checkScore(Math.floor(MAX_AVG_SPEED * 60) + 31, 60_000)).toBe('toofast');
    expect(checkScore(1000, 0)).toBe('toofast');
  });
  it('rejects non-integers, tiny, negative and huge values', () => {
    for (const v of [1.5, NaN, Infinity, -5, 0, MIN_DIST - 1, 1e9, '500', null, undefined]) expect(checkScore(v, 3_600_000)).toBe('invalid');
  });
});

describe('player id', () => {
  it('accepts a random hex secret and nothing else', () => {
    expect(PID_RE.test('a'.repeat(32))).toBe(true);
    expect(PID_RE.test('0123456789abcdef'.repeat(4))).toBe(true);
    for (const bad of ['', 'abc', 'A'.repeat(32), 'g'.repeat(32), 'a'.repeat(31), 'a'.repeat(65), 'legacy:石', ' ' + 'a'.repeat(32)]) expect(PID_RE.test(bad)).toBe(false);
  });
});
