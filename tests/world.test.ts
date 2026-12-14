import { describe, expect, it } from 'vitest';
import { Course } from '../src/course';
import { World } from '../src/world';

describe('World', () => {
  it('keeps a bounded number of chunks while riding far', () => {
    const w = new World(new Course(5));
    let maxChunks = 0;
    for (let s = 0; s < 20000; s += 6) { w.update(s); maxChunks = Math.max(maxChunks, w.chunkCount); }
    expect(maxChunks).toBeLessThanOrEqual(10);
  });
  it('re-bases the origin so chunk offsets stay small', () => {
    const w = new World(new Course(5));
    w.update(15000);
    for (const g of w.group.children) expect(Math.hypot(g.position.x, g.position.y, g.position.z)).toBeLessThan(600);
  });
});
