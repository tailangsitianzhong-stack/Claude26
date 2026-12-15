import { describe, expect, it } from 'vitest';
import { Course, Feature, CAR_AHEAD, ROAD_HALF, BOULDER_START } from '../src/course';
import { Player } from '../src/player';
import { Hazards, TREE, CAR, BOULDER, treeAngle, treeHits, treeTriggerDist, carD, boulderX, boulderLead, boulderHits, boulderDuration } from '../src/hazards';

const DT = 1 / 60;
const all = (c: Course, n = 300) => Array.from({ length: n }, (_, i) => c.chunkInfo(i).features).flat();

/** A tree on its own on calm road (before any generated hazard). */
const tree = (side: 1 | -1, s = 70): Feature => ({ type: 'tree', s, len: 6.6, d0: side * (ROAD_HALF + 1.6), d1: side * (ROAD_HALF + 1.6) - side * 6.6 });

/** Ride straight at a fixed lateral position d; optionally jump `jumpAt` m before the tree. */
function rideAt(v: number, d: number, f: Feature, jumpAt?: number) {
  const c = new Course(5), p = new Player(c, 0, d), hz = new Hazards(c);
  hz.inject(f);
  p.v = v;
  let hitWhileFalling = false;
  for (let t = 0; t < 12 && p.alive && p.s < f.s + 15; t += DT) {
    const { y, vy, grounded } = p; p.placeAt(p.s, d); p.y = y; p.vy = vy; p.grounded = grounded; p.v = v; p.lean = 0;
    const jump = jumpAt !== undefined && p.grounded && f.s - p.s < jumpAt && f.s - p.s > jumpAt - 1.5;
    p.step(DT, 0, jump);
    const r = hz.update(DT, { s: p.s, d: p.d, v: p.v, h: p.h, alive: p.alive });
    if (r.hit) {
      const st = hz.trees.get(f.s);
      if (st && !st.landed) hitWhileFalling = true;
      p.hit(r.hit);
    }
  }
  return { p, hitWhileFalling };
}

describe('falling trees', () => {
  it('fall from upright to flat, slowly at first', () => {
    expect(treeAngle(0)).toBe(0);
    expect(treeAngle(TREE.warn)).toBe(0);
    expect(treeAngle(TREE.warn + TREE.fall * 0.5)).toBeLessThan(Math.PI / 4);
    expect(treeAngle(TREE.warn + TREE.fall)).toBeCloseTo(Math.PI / 2, 6);
    expect(treeTriggerDist(25)).toBeGreaterThan(treeTriggerDist(10));
  });
  it('lie across most of the road but leave a gap on the far side', () => {
    for (const side of [-1, 1] as const) {
      const f = tree(side);
      expect(treeHits(f, Math.PI / 2, f.s, 0, 0)).toBe(true);          // centre of the road is blocked
      expect(treeHits(f, Math.PI / 2, f.s, -side * 3.5, 0)).toBe(false); // far side is clear
      expect(treeHits(f, Math.PI / 2, f.s, side * 2.5, 1.0)).toBe(false); // trunk can be jumped
      expect(treeHits(f, Math.PI / 2, f.s, side * -1.5, 1.0)).toBe(true); // crown cannot
    }
  });
  it('the hit area is tight: a rider passing just beside the crown or the trunk tip is not hit', () => {
    for (const side of [-1, 1] as const) {
      const f = tree(side);
      expect(treeHits(f, Math.PI / 2, f.s + 1.0, 0, 0)).toBe(false);    // 1 m beside the crown's centre line
      expect(treeHits(f, Math.PI / 2, f.s + 0.5, 0, 0)).toBe(true);     // right on it
      expect(treeHits(f, Math.PI / 2, f.s, side * -(f.len - f.d0 * side) - side * 0.9, 0)).toBe(false); // past the tip
    }
  });
  it('a steady rider is never hit while it is still falling (it lands ahead of them)', () => {
    for (const v of [8, 14, 20, 26, 32]) for (const side of [-1, 1] as const) {
      const r = rideAt(v, 0, tree(side));
      expect(r.hitWhileFalling).toBe(false);
      expect(r.p.crash).toBe('tree');            // riding straight into it
    }
  });
  it('can be dodged to the far side, or jumped where the trunk is', () => {
    for (const v of [12, 20, 28]) for (const side of [-1, 1] as const) {
      expect(rideAt(v, -side * 3.6, tree(side)).p.alive).toBe(true);
      expect(rideAt(v, side * 2.4, tree(side), Math.max(3, v * 0.3)).p.alive).toBe(true);
    }
  });
  it('are placed on the course away from other hazards and never near the goal', () => {
    const c = new Course(77), fs = all(c);
    const trees = fs.filter((f) => f.type === 'tree');
    expect(trees.length).toBeGreaterThan(12);
    for (const t of trees) for (const f of fs) if (f !== t && f.type !== 'car') expect(Math.abs(f.s - t.s)).toBeGreaterThan(6);
    const race = new Course(77, 2000);
    expect(all(race, 60).filter((f) => f.type === 'tree' || f.type === 'car').every((f) => f.s < 2000)).toBe(true);
    expect(JSON.stringify(all(new Course(77), 80))).toBe(JSON.stringify(all(c, 80)));
  });
});

describe('oncoming cars', () => {
  const c = new Course(11);
  const cars = all(c).filter((f) => f.type === 'car');
  it('come regularly, well apart, never near the goal', () => {
    expect(cars.length).toBeGreaterThan(10);
    for (let i = 1; i < cars.length; i++) expect(cars[i].s - cars[i - 1].s).toBeGreaterThanOrEqual(5 * 48 - 1);
    const race = new Course(11, 2000);
    for (const f of all(race, 60)) if (f.type === 'car') expect(f.s + CAR_AHEAD).toBeLessThan(2000 - 60);
  });
  it('always leave room to pass on one side (road + shoulder)', () => {
    for (const f of cars) for (let s = f.s; s < f.s + CAR_AHEAD; s += 5) {
      const d = carD(c, f, s);
      const room = Math.max(5 - (d + CAR.halfW), (d - CAR.halfW) + 5);
      expect(room).toBeGreaterThan(2.2);
    }
  });
  it('hit a rider in their path, miss one who moves over; honk first', () => {
    const f: Feature = { type: 'car', s: 20, len: 11, d0: 1.5, d1: 1.5 };
    for (const [d, crash] of [[1.5, true], [-2.5, false]] as const) {
      const hz = new Hazards(c); hz.inject(f);
      let s = 0, hit: string | null = null, honk = false, pass = false;
      for (let t = 0; t < 20 && !hit && s < f.s + CAR_AHEAD + 20; t += DT) {
        s += 20 * DT;
        const r = hz.update(DT, { s, d: crash ? carD(c, f, hz.cars[0]?.s ?? s) : d, v: 20, h: 0, alive: true });
        hit = r.hit;
        if (r.events.some((e) => e.type === 'horn')) honk = true;
        if (r.events.some((e) => e.type === 'carPass')) pass = true;
      }
      expect(hit === 'car').toBe(crash);
      if (crash) expect(honk).toBe(true); else expect(pass).toBe(true);
    }
  });
});

describe('rockfall', () => {
  const c = new Course(21);
  const boulder = (dir: 1 | -1, spot = 0, len = 0.75, s = 80): Feature => ({ type: 'boulder', s, len, d0: spot, d1: dir });
  /** A rider at constant speed v and lateral position d (feet h above the ground) meets the boulder. */
  function meet(f: Feature, v: number, d: number, h = 0) {
    const hz = new Hazards(c); hz.inject(f);
    let s = 0, hit: string | null = null, started = false, passX: number | null = null;
    for (let t = 0; t < 12 && !hit && s < f.s + 20; t += DT) {
      s += v * DT;
      const r = hz.update(DT, { s, d, v, h, alive: true });
      hit = r.hit;
      for (const e of r.events) { if (e.type === 'boulderStart') started = true; if (e.type === 'boulderPass') passX = e.x; }
    }
    return { hit, started, passX };
  }
  it('rolls in from beside the road, across it, and out the other side', () => {
    for (const dir of [-1, 1] as const) {
      const f = boulder(dir);
      expect(Math.abs(boulderX(f, 0))).toBeCloseTo(ROAD_HALF + BOULDER.startOff, 6);
      expect(Math.sign(boulderX(f, 0))).toBe(-dir);
      expect(Math.sign(boulderX(f, boulderDuration()))).toBe(dir);
      expect(Math.abs(boulderX(f, boulderDuration()))).toBeGreaterThan(ROAD_HALF + 8);
    }
  });
  it('is at its target spot when a steady rider arrives, whatever the speed', () => {
    for (const v of [8, 14, 20, 26, 32]) for (const dir of [-1, 1] as const) {
      const f = boulder(dir, 0.6 * dir);
      expect(Math.abs((meet(f, v, 2.4).passX ?? 99) - (f.d0 - 2.4))).toBeLessThan(0.15); // lateral gap at the moment of passing
      expect(boulderX(f, boulderLead(f))).toBeCloseTo(f.d0, 6);
    }
  });
  it('hits a rider who stays in its path, at any speed', () => {
    for (const v of [8, 14, 20, 26, 32]) for (const dir of [-1, 1] as const) {
      const r = meet(boulder(dir, 0.5 * dir), v, 0);
      expect(r.started).toBe(true);
      expect(r.hit).toBe('boulder');
    }
  });
  it('misses a rider who moves over to either side, or jumps it', () => {
    for (const v of [8, 14, 20, 26, 32]) for (const dir of [-1, 1] as const) {
      const f = boulder(dir, 0.7 * dir);
      expect(meet(f, v, -2.4).hit).toBeNull();
      expect(meet(f, v, 2.4).hit).toBeNull();
      expect(meet(boulder(dir, 0, 0.6), v, 0, 1.0).hit).toBeNull(); // a small boulder can be jumped
    }
  });
  it('has a tighter hit area than it looks, and only reaches as high as the boulder', () => {
    const f = boulder(1, 0, 0.9);
    expect(boulderHits(f, 0, f.s, 0, 0)).toBe(true);
    expect(boulderHits(f, 0, f.s, 1.2, 0)).toBe(false);          // 1.2 m beside the centre
    expect(boulderHits(f, 0, f.s + 1.2, 0, 0)).toBe(false);
    expect(boulderHits(f, 0, f.s, 0, 1.6)).toBe(false);          // jumped high
  });
  it('appear on the course only where nothing else is close, and never near the goal', () => {
    let n = 0;
    for (const seed of [21, 77, 5, 1234]) {
      const course = new Course(seed), fs = all(course, 500).filter((f) => f.type !== 'car');
      for (const b of fs.filter((f) => f.type === 'boulder')) {
        n++;
        expect(b.s).toBeGreaterThanOrEqual(BOULDER_START);
        expect(Math.abs(b.d0)).toBeLessThanOrEqual(0.8 + 1e-9);
        for (const f of fs) if (f !== b) expect(Math.abs(f.s - b.s)).toBeGreaterThan(24);
      }
      const race = new Course(seed, 2000);
      expect(all(race, 60).filter((f) => f.type === 'boulder').every((f) => f.s < 2000 - 40)).toBe(true);
    }
    expect(n).toBeGreaterThan(20);
  });
});
