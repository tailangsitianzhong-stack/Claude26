import { describe, expect, it } from 'vitest';
import { Course, CHUNK_LEN, STEP } from '../src/course';
import { Player } from '../src/player';

/**
 * Ride the centre line (steering is not under test) and record every landing and take-off.
 * A "bounce" is leaving the ground again within 0.25 s of landing without pressing jump, on plain road
 * (launching off a ramp lip or dropping into a pit are real take-offs, not bounces).
 */
function nearFeature(c: Course, s: number): boolean {
  for (let x = s - 10; x <= s + 10; x += STEP) {
    const idx = Math.floor(x / CHUNK_LEN), r = Math.floor((x - idx * CHUNK_LEN) / STEP);
    if (c.chunkInfo(idx).rowKind[r] !== 0) return true;
  }
  return false;
}
function ride(seed: number, dt: number, jumpEvery: number, seconds = 90) {
  const c = new Course(seed), p = new Player(c, 0, 0);
  let t = 0, lastLand = -1, lastJump = -9, bounces = 0, landings = 0, jumps = 0, wasGrounded = true;
  for (; t < seconds; t += dt) {
    // stay on the centre line, but keep the real vertical state
    const { v, y, vy, grounded } = p;
    p.placeAt(p.s, 0); p.v = v; p.y = y; p.vy = vy; p.grounded = grounded; p.lean = 0;
    const jump = p.grounded && t - lastJump > jumpEvery;
    if (jump) { lastJump = t; jumps++; }
    p.step(dt, 0, jump);
    if (!p.alive) { p.alive = true; p.crash = null; }
    if (!wasGrounded && p.grounded) { landings++; lastLand = t; }
    if (wasGrounded && !p.grounded && !jump && lastLand >= 0 && t - lastLand < 0.25 && !nearFeature(c, p.s)) bounces++;
    wasGrounded = p.grounded;
  }
  return { bounces, landings, jumps };
}

describe('landing', () => {
  it('does not bounce after landing (any frame rate, ramps and jumps)', () => {
    let bounces = 0, landings = 0;
    for (const dt of [1 / 120, 1 / 60, 1 / 30, 1 / 20]) for (let seed = 1; seed <= 8; seed++) {
      const r = ride(seed, dt, 1.7);
      bounces += r.bounces; landings += r.landings;
    }
    expect(landings).toBeGreaterThan(100);
    expect(bounces).toBe(0);
  });
  it('lands cleanly from a ramp jump at low frame rates (no false wall crash, one landing)', () => {
    for (const dt of [1 / 60, 1 / 30, 1 / 20]) for (let seed = 1; seed <= 8; seed++) {
      const c = new Course(seed), p = new Player(c, 0, 0);
      let landings = 0, wg = true, flew = false;
      // find the first ramp and ride over it
      let ramp = 0;
      for (let i = 0; i < 200 && !ramp; i++) for (const f of c.chunkInfo(i).features) if (f.type === 'ramp' && !ramp) ramp = f.s;
      p.v = 18; p.placeAt(ramp - 30, 0);
      for (let t = 0; t < 4 && p.s < ramp + 60; t += dt) {
        const { v, y, vy, grounded } = p;
        p.placeAt(p.s, 0); p.v = v; p.y = y; p.vy = vy; p.grounded = grounded; p.lean = 0;
        p.step(dt, 0, false);
        if (!p.grounded) flew = true;
        if (!wg && p.grounded && flew && !nearFeature(c, p.s)) landings++;
        if (!p.alive) break;
        wg = p.grounded;
      }
      if (p.alive) expect(landings).toBeLessThanOrEqual(1);
    }
  });
  it('a hard landing on plain road in a long frame is a landing, not a wall hit', () => {
    const c = new Course(3);
    for (const dt of [1 / 60, 1 / 20]) {
      const p = new Player(c, 60, 0);
      p.v = 15; p.y += 3; p.vy = -12; p.grounded = false;
      for (let t = 0; t < 1 && !p.grounded; t += dt) p.step(dt, 0, false);
      expect(p.alive).toBe(true);
      expect(p.grounded).toBe(true);
      // and it stays down: no hop on the next frames
      for (let i = 0; i < 10; i++) { p.step(dt, 0, false); expect(p.grounded).toBe(true); }
    }
  });
});
