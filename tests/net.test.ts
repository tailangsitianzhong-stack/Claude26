import { describe, expect, it } from 'vitest';
import { sampleSnaps, Snapshot } from '../src/net';
import { RiderState } from '../shared/protocol';

const st = (s: number, alive = 1): RiderState => [s, 0, 0, 0, 0, 10, alive];

describe('sampleSnaps', () => {
  const snaps: Snapshot[] = [{ at: 1000, p: st(0) }, { at: 1100, p: st(1) }, { at: 1200, p: st(2) }];
  it('returns null without data', () => expect(sampleSnaps([], 0)).toBeNull());
  it('interpolates 150 ms in the past', () => expect(sampleSnaps(snaps, 1300)![0]).toBeCloseTo(1.5));
  it('extrapolates with speed when packets are late, but only up to 300 ms', () => {
    expect(sampleSnaps(snaps, 1450)![0]).toBeCloseTo(2 + 10 * 0.1);
    expect(sampleSnaps(snaps, 5000)![0]).toBeCloseTo(2 + 10 * 0.3);
  });
  it('does not move a crashed rider', () => {
    const dead: Snapshot[] = [{ at: 0, p: st(5, 0) }];
    expect(sampleSnaps(dead, 2000)![0]).toBe(5);
  });
});
