import { describe, expect, it } from 'vitest';
import { Course } from '../src/course';

describe('Course', () => {
  it('is deterministic for a given seed regardless of query order', () => {
    const a = new Course(42), b = new Course(42);
    const far = a.sample(5000);
    b.sample(10);
    const far2 = b.sample(5000);
    expect(far2).toEqual(far);
  });
  it('differs between seeds', () => {
    expect(new Course(1).sample(2000).x).not.toBeCloseTo(new Course(2).sample(2000).x, 3);
  });
  it('descends and never bends tighter than the limit', () => {
    const c = new Course(7);
    expect(c.sample(3000).y).toBeLessThan(c.sample(0).y - 100);
    for (let s = 0; s < 3000; s += 7) expect(Math.abs(c.curvature(s))).toBeLessThanOrEqual(1 / 55 + 1e-9);
  });
});
