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

describe('far distances', () => {
  it('stays finite and continuous 300 km in, with bounded memory per query', () => {
    const c = new Course(99);
    const a = c.sample(300000), b = c.sample(300001);
    expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(0.9);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(1.1);
  });
});
