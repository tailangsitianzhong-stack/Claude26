import { describe, expect, it } from 'vitest';
import { Course, Feature, spacingOf, spacingOk, COMBO_START, ROAD_HALF } from '../src/course';

const feats = (c: Course, n = 400) => Array.from({ length: n }, (_, i) => c.chunkInfo(i).features).flat().filter((f) => f.type !== 'car').sort((a, b) => a.s - b.s);
const SEEDS = Array.from({ length: 60 }, (_, i) => i * 37 + 1);

describe('hazard layout rules', () => {
  it('keeps the spacing rules for every neighbouring pair (all seeds)', () => {
    let pairs = 0;
    for (const seed of SEEDS) {
      const fs = feats(new Course(seed));
      for (let i = 1; i < fs.length; i++) {
        // compare against everything within 80 m behind, not just the previous one
        for (let j = i - 1; j >= 0 && fs[i].s - fs[j].s < 80; j--) {
          pairs++;
          const ok = spacingOk(spacingOf(fs[j]), spacingOf(fs[i]));
          if (!ok) throw new Error(`seed ${seed}: ${fs[j].type}@${fs[j].s.toFixed(0)} -> ${fs[i].type}@${fs[i].s.toFixed(0)} too close`);
        }
      }
    }
    expect(pairs).toBeGreaterThan(5000);
  });
  it('never puts a pit right after a pit, or anything in a ramp\'s landing zone', () => {
    for (const seed of SEEDS) {
      const fs = feats(new Course(seed));
      for (let i = 1; i < fs.length; i++) {
        const a = fs[i - 1], b = fs[i];
        if (a.type === 'pit' && b.type === 'pit') expect(b.s - (a.s + a.len)).toBeGreaterThanOrEqual(36);
        if (a.type === 'ramp' && !(b.type === 'pit' && b.s - a.s < 16)) expect(b.s - (a.s + a.len)).toBeGreaterThanOrEqual(40);
      }
    }
  });
  it('ramp+pit combos appear only after the combo start, and the pit is within reach of the lip', () => {
    let combos = 0;
    for (const seed of SEEDS) {
      const fs = feats(new Course(seed));
      for (let i = 0; i < fs.length - 1; i++) if (fs[i].type === 'ramp' && fs[i + 1].type === 'pit' && fs[i + 1].s - fs[i].s < 16) {
        combos++;
        expect(fs[i].s).toBeGreaterThanOrEqual(COMBO_START);
        expect(fs[i + 1].s - (fs[i].s + fs[i].len)).toBeLessThanOrEqual(8);
      }
    }
    expect(combos).toBeGreaterThan(20);
  });
  it('partly blocking logs always leave a gap of at least 1.2 m on the road', () => {
    for (const seed of SEEDS) for (const f of feats(new Course(seed))) {
      if (f.type !== 'log' || f.d1 - f.d0 > 9) continue;
      const left = Math.max(0, f.d0 + ROAD_HALF), right = Math.max(0, ROAD_HALF - f.d1);
      expect(Math.max(left, right)).toBeGreaterThanOrEqual(1.2 - 1e-6);
    }
  });
  it('still places a good mix of hazards', () => {
    const count: Record<string, number> = {};
    for (const f of feats(new Course(5), 1000)) count[f.type] = (count[f.type] ?? 0) + 1;
    for (const t of ['log', 'rock', 'ramp', 'pit', 'tree']) expect(count[t]).toBeGreaterThan(25);
  });
  it('is deterministic for a seed (any chunk order)', () => {
    const a = new Course(12345), b = new Course(12345);
    const fwd = JSON.stringify(Array.from({ length: 60 }, (_, i) => a.chunkInfo(i).features));
    const rev = JSON.stringify(Array.from({ length: 60 }, (_, i) => b.chunkInfo(59 - i).features).reverse());
    expect(rev).toBe(fwd);
  });
  it('keeps heavy hazards away from where an oncoming car passes', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const c = new Course(seed);
      const all: Feature[] = Array.from({ length: 400 }, (_, i) => c.chunkInfo(i).features).flat();
      const cars = all.filter((f) => f.type === 'car');
      for (const car of cars) for (const f of all) {
        if (f.type !== 'pit' && f.type !== 'ramp') continue;
        checked++;
        expect(Math.abs(f.s - (car.s + 150))).toBeGreaterThan(30);
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

import { Player } from '../src/player';

/** A perfect rider at constant speed: sidesteps rocks and partial logs, jumps pits and full-width logs. */
function perfectRun(seed: number, v: number, dt: number, to = 2600): { alive: boolean; s: number; crash: string | null } {
  const c = new Course(seed), p = new Player(c, 100, 0);
  const fs = feats(c, Math.ceil(to / 48) + 4);
  let lastJump = -9, t = 0;
  p.v = v;
  while (p.alive && p.s < to) {
    const ahead = fs.filter((f) => f.s - p.s > -3 && f.s - p.s < 14);
    let d = 0;
    for (const f of ahead) {
      if (f.type === 'rock') d = f.d0 > 0 ? -2 : 2;
      else if (f.type === 'log' && f.d1 - f.d0 < 9) d = (f.d0 + f.d1) / 2 > 0 ? -2.2 : 2.2;
    }
    const jumpNeeded = fs.some((f) => {
      const dist = f.s - p.s;
      if (f.type === 'pit') return dist > 0 && dist < Math.max(2.5, v * 0.16) + 1 && !fs.some((r) => r.type === 'ramp' && f.s - r.s > 0 && f.s - r.s < 16);
      if (f.type === 'log' && f.d1 - f.d0 > 9) return dist > 0 && dist < Math.max(2.2, v * 0.14);
      return false;
    });
    const { y, vy, grounded } = p;
    p.placeAt(p.s, d); p.y = y; p.vy = vy; p.grounded = grounded; p.v = v; p.lean = 0;
    const jump = jumpNeeded && p.grounded && t - lastJump > 1;
    if (jump) lastJump = t;
    p.step(dt, 0, jump);
    p.v = Math.max(p.v, v * 0.9);
    t += dt;
  }
  return { alive: p.alive, s: p.s, crash: p.crash };
}

describe('every course can be cleared', () => {
  it('a perfect rider at 18, 24 and 30 m/s survives 2.5 km on every seed', () => {
    const fails: string[] = [];
    for (const seed of SEEDS.slice(0, 40)) for (const v of [18, 24, 30]) {
      const r = perfectRun(seed, v, 1 / 60);
      if (!r.alive) fails.push(`seed ${seed} v${v}: ${r.crash} at ${r.s.toFixed(0)}`);
    }
    expect(fails).toEqual([]);
  });
});
