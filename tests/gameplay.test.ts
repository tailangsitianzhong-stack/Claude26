import { describe, expect, it } from 'vitest';
import { Course, CHUNK_LEN, ROWS, Feature, STEP } from '../src/course';
import { Player, tuning } from '../src/player';

const DT = 1 / 60;

function allFeatures(c: Course, chunks = 400): Feature[] {
  const out: Feature[] = [];
  for (let i = 0; i < chunks; i++) out.push(...c.chunkInfo(i).features);
  return out;
}
/** First feature of a type with no other hazard within `before` m ahead of it and `after` m behind it. */
function isolated(c: Course, type: Feature['type'], before: number, after: number): Feature {
  const all = allFeatures(c);
  const f = all.find((f) => f.type === type && all.every((g) => g === f || g.s + g.len < f.s - before || g.s > f.s + after));
  if (!f) throw new Error('no isolated ' + type);
  return f;
}

describe('hazard layout', () => {
  const c = new Course(2024);
  it('is deterministic and keeps the start safe', () => {
    const a = JSON.stringify(allFeatures(new Course(2024), 50));
    expect(JSON.stringify(allFeatures(new Course(2024), 50))).toBe(a);
    expect(allFeatures(c, 50).every((f) => f.s >= 100)).toBe(true);
  });
  it('keeps every ramp/pit inside its chunk with flat boundary rows', () => {
    for (let i = 0; i < 300; i++) {
      const info = c.chunkInfo(i);
      expect(info.rowH[0]).toBe(0);
      expect(info.rowH[ROWS]).toBe(0);
      for (const f of info.features) {
        expect(f.s).toBeGreaterThanOrEqual(i * CHUNK_LEN);
        expect(f.s + (f.type === 'ramp' || f.type === 'pit' ? f.len : 0)).toBeLessThanOrEqual((i + 1) * CHUNK_LEN);
      }
    }
  });
  it('gets denser with distance', () => {
    const near = allFeatures(c, 40).length, far = allFeatures(new Course(2024), 400).filter((f) => f.s > 15000).length / ((400 * CHUNK_LEN - 15000) / (40 * CHUNK_LEN));
    expect(far).toBeGreaterThan(near);
  });
});

describe('crash physics', () => {
  it('falls when holding a hard turn at very high speed (some courses; others fly off the road first)', () => {
    let turn = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const p = new Player(new Course(seed), 10, 0);
      for (let t = 0; t < 2.5 && p.alive; t += DT) { p.v = Math.max(p.v, 45); p.step(DT, 1, false); }
      if (p.crash === 'turn') turn++;
    }
    expect(turn).toBeGreaterThanOrEqual(2);
  });
  it('does not fall from the same input when slow', () => {
    const p = new Player(new Course(1), 10, 0);
    for (let t = 0; t < 0.8; t += DT) { p.v = 4; p.step(DT, 1, false); }
    expect(p.crash).not.toBe('turn');
  });
  it('coasts along the road for a few seconds without input (bends need some steering)', () => {
    const p = new Player(new Course(1), 0, 0);
    for (let t = 0; t < 4; t += DT) p.step(DT, 0, false);
    expect(p.alive).toBe(true);
    expect(Math.abs(p.d)).toBeLessThan(4);
  });
  it('crashes when it leaves the road far enough', () => {
    const p = new Player(new Course(1), 0, 0);
    p.d = 0;
    for (let t = 0; t < 10 && p.alive; t += DT) { p.v = Math.max(p.v, 8); p.step(DT, 1, false); if (p.strain > 0.95) p.lean = 0.3; }
    expect(p.alive).toBe(false);
  });
});

function ride(p: Player, until: (p: Player) => boolean, jumpWhen: (p: Player) => boolean, maxT = 12): void {
  for (let t = 0; t < maxT && p.alive && !until(p); t += DT) p.step(DT, 0, jumpWhen(p));
}

describe('obstacles', () => {
  const c = new Course(2024);
  it('a log kills a grounded rider but can be jumped', () => {
    const f = c.chunkInfo(0) && isolated(c, 'log', 25, 15);
    const mid = (f.d0 + f.d1) / 2;
    const a = new Player(c, f.s - 20, mid); a.v = 10;
    ride(a, (p) => p.s > f.s + 5, () => false);
    expect(a.crash).toBe('obstacle');
    const b = new Player(c, f.s - 20, mid); b.v = 10;
    ride(b, (p) => p.s > f.s + 5, (p) => f.s - p.s < 3.2 && p.grounded);
    expect(b.alive).toBe(true);
    expect(b.s).toBeGreaterThan(f.s + 5);
  });
  it('a pit kills a grounded rider but can be jumped', () => {
    const f = isolated(c, 'pit', 20, 15);
    const a = new Player(c, f.s - 18, 0); a.v = 10;
    ride(a, (p) => p.s > f.s + 10, () => false);
    expect(a.crash).toBe('pit');
    const b = new Player(c, f.s - 18, 0); b.v = 10;
    ride(b, (p) => p.s > f.s + 10, (p) => f.s - STEP - p.s < 3 && p.grounded);
    expect(b.alive).toBe(true);
  });
  it('a ramp launches the rider into the air', () => {
    const f = isolated(c, 'ramp', 20, 25);
    const p = new Player(c, f.s - 16, 0); p.v = 14;
    let flew = false;
    for (let t = 0; t < 5 && p.alive; t += DT) { p.step(DT, 0, false); if (!p.grounded) flew = true; if (p.s > f.s + 30) break; }
    expect(flew).toBe(true);
    expect(tuning.gravity).toBeGreaterThan(0);
  });
});

describe('race course', () => {
  it('has no hazards near or after the goal', () => {
    const c = new Course(2024, 2000);
    expect(allFeatures(c, 80).every((f) => f.s + f.len < 1975)).toBe(true);
    expect(allFeatures(new Course(2024), 80).some((f) => f.s > 1975)).toBe(true);
  });
});
