import { Course, Feature, CHUNK_LEN, CAR_AHEAD, ROAD_HALF } from './course';

/**
 * Moving hazards: roadside trees that topple across the road as you come, and oncoming cars.
 * Both are triggered by your own approach, so every rider meets them at the same places on the course
 * (online too) without any syncing. Pure logic here; drawing and sound read the state.
 */

export const TREE = {
  warn: 0.6,      // s of creaking and shaking before it goes
  fall: 1.0,      // s from upright to lying on the road
  lead: 7,        // m: it is down this far before a steady rider gets there
  trunkH: 0.6,    // height of the lying trunk (jumpable, like a log)
  crownH: 1.5,    // height of the lying crown (too high to jump)
  crownFrom: 0.55,// crown covers the tree from this fraction of its length to the tip
  trunkR: 0.32, crownR: 0.95,           // drawn size
  hitTrunk: 0.2, hitCrown: 0.6, hitRider: 0.25, // collision size: tighter than the drawing, so near misses are not deaths
};
/** Rockfall: a boulder waits beside the road, then rolls across it. */
export const BOULDER = {
  speed: 5,        // m/s sideways
  startOff: 6,     // m beyond the road edge where it waits and starts
  endOff: 14,      // m beyond the road edge where it is gone
  hitK: 0.8,       // collision radius = hitK * radius + TREE.hitRider (tighter than the drawing, like the tree)
  clear: 0.3,      // m the rider's feet must be above the top to clear it
};
/** Lateral position of a boulder at time t after it started rolling. */
export function boulderX(f: Feature, t: number): number {
  const dir = f.d1 >= 0 ? 1 : -1;
  return -dir * (ROAD_HALF + BOULDER.startOff) + dir * BOULDER.speed * Math.max(0, t);
}
/** Seconds from start to leaving the area (it has rolled `startOff + 2*ROAD_HALF + endOff`). */
export const boulderDuration = (): number => (BOULDER.startOff + 2 * ROAD_HALF + BOULDER.endOff) / BOULDER.speed;
/** Time a steady rider needs after the trigger: the boulder is then at lateral spot f.d0. */
export function boulderLead(f: Feature): number {
  const dir = f.d1 >= 0 ? 1 : -1;
  return ((f.d0 + dir * (ROAD_HALF + BOULDER.startOff)) * dir) / BOULDER.speed;
}
/** Where the rider has to be triggered from: the boulder reaches its spot as a steady rider arrives. */
export function boulderTriggerDist(f: Feature, v: number): number { return Math.max(4, v) * boulderLead(f); }
/** Is a rider at (s, d), feet h above the ground, hit by boulder f at lateral position bx? */
export function boulderHits(f: Feature, bx: number, s: number, d: number, h: number): boolean {
  const r = BOULDER.hitK * f.len + TREE.hitRider;
  return Math.hypot(s - f.s, d - bx) < r && h < 2 * f.len - BOULDER.clear;
}

export const CAR = { halfLen: 2.1, halfW: 0.9, height: 1.45, range: 40 };
const RIDER_R = 0.35, RIDER_H = 1.8;

/** Trigger distance for a rider at speed v: the tree has landed `lead` m before a steady rider arrives. */
export function treeTriggerDist(v: number): number { return Math.max(4, v) * (TREE.warn + TREE.fall) + TREE.lead; }

/** Lean of the tree from vertical (rad) at time t after the trigger. */
export function treeAngle(t: number): number {
  if (t <= TREE.warn) return 0;
  const u = Math.min(1, (t - TREE.warn) / TREE.fall);
  return (Math.PI / 2) * Math.pow(u, 2.2); // slow start, fast finish, like a real fall
}

/**
 * Is a rider at (s, d) with feet h above the ground hit by tree f leaning at angle `a`?
 * The trunk pivots at its base; the part near the tip is the crown (thicker, taller when lying).
 */
export function treeHits(f: Feature, a: number, s: number, d: number, h: number): boolean {
  const side = Math.sign(f.d0);
  const x = (f.d0 - d) * side;           // lateral distance from the base toward the road
  const ds = Math.abs(s - f.s);
  const L = f.len, sinA = Math.sin(a), cosA = Math.cos(a);
  if (a < 0.08) {                         // standing: only the trunk itself
    return ds < TREE.hitTrunk + TREE.hitRider && Math.abs(x) < TREE.hitTrunk + TREE.hitRider && h < 6;
  }
  if (x < -TREE.hitRider || x > L * sinA + TREE.hitCrown * 0.4) return false;
  const u = Math.min(L, Math.max(0, x / sinA));  // point along the tree above the rider
  const crown = u > L * TREE.crownFrom;
  const r = crown ? TREE.hitCrown : TREE.hitTrunk;
  if (ds > r + TREE.hitRider) return false;
  if (a >= Math.PI / 2 - 1e-3) return h < (crown ? TREE.crownH : TREE.trunkH);
  const y = u * cosA;                     // height of that point while falling
  return y - r < h + RIDER_H && y + r > h;
}

/** Lateral position of a car at s: its lane, drifting toward the inside of bends like real drivers do. */
export function carD(course: Course, f: Feature, s: number): number {
  const k = course.curvature(s) * 55; // -1..1
  return Math.max(-2.2, Math.min(2.2, f.d0 + k * 0.9));
}

export interface TreeState { f: Feature; t: number; landed: boolean }
export interface BoulderState { f: Feature; t: number; passed: boolean }
export interface CarState { id: number; f: Feature; s: number; d: number; honked: boolean; passed: boolean }
export type HazardEvent =
  | { type: 'treeWarn'; f: Feature } | { type: 'treeFall'; f: Feature } | { type: 'treeLand'; f: Feature }
  | { type: 'boulderStart'; f: Feature } | { type: 'boulderPass'; f: Feature; x: number }
  | { type: 'carSpawn'; car: CarState } | { type: 'horn'; car: CarState } | { type: 'carPass'; car: CarState };

export interface RiderLike { s: number; d: number; v: number; h: number; alive: boolean }

export class Hazards {
  readonly trees = new Map<number, TreeState>();   // by s (unique per course)
  readonly boulders = new Map<number, BoulderState>(); // by s
  readonly cars: CarState[] = [];
  private triggeredCars = new Set<number>();
  private extra: Feature[] = [];
  private nextId = 1;

  constructor(readonly course: Course) {}

  /** Debug / tests: add a hazard that is not part of the generated course. */
  inject(f: Feature): void { this.extra.push(f); }

  private features(sFrom: number, sTo: number): Feature[] {
    const out: Feature[] = [];
    for (let i = Math.max(0, Math.floor(sFrom / CHUNK_LEN)); i <= Math.floor(sTo / CHUNK_LEN); i++) {
      for (const f of this.course.chunkInfo(i).features) if (f.type === 'tree' || f.type === 'car' || f.type === 'boulder') out.push(f);
    }
    for (const f of this.extra) if (f.s >= sFrom && f.s <= sTo) out.push(f);
    return out;
  }

  /** Trees near s that are standing, falling or down (for drawing). */
  treesNear(sFrom: number, sTo: number): { f: Feature; angle: number; t: number }[] {
    return this.features(sFrom, sTo).filter((f) => f.type === 'tree').map((f) => {
      const st = this.trees.get(f.s);
      return { f, angle: st ? treeAngle(st.t) : 0, t: st ? st.t : -1 };
    });
  }

  /** Boulders near s: waiting (t < 0), rolling or gone past (for drawing). */
  bouldersNear(sFrom: number, sTo: number): { f: Feature; x: number; t: number }[] {
    return this.features(sFrom, sTo).filter((f) => f.type === 'boulder').map((f) => {
      const st = this.boulders.get(f.s);
      return { f, x: boulderX(f, st ? st.t : 0), t: st ? st.t : -1 };
    });
  }

  /**
   * Advance by dt for a rider. Returns what happened (for sound) and the crash, if the rider was hit.
   * `collide` = false after the finish line (cars and trees are then only scenery).
   */
  update(dt: number, r: RiderLike, collide = true): { events: HazardEvent[]; hit: 'tree' | 'car' | 'boulder' | null } {
    const events: HazardEvent[] = [];
    let hit: 'tree' | 'car' | 'boulder' | null = null;
    const course = this.course;
    for (const f of this.features(r.s - 40, r.s + CAR_AHEAD + 60)) {
      if (f.type === 'tree') {
        let st = this.trees.get(f.s);
        if (!st && r.alive && f.s - r.s > 0 && f.s - r.s < treeTriggerDist(r.v)) {
          st = { f, t: 0, landed: false };
          this.trees.set(f.s, st);
          events.push({ type: 'treeWarn', f });
        }
        if (st) {
          const before = st.t;
          st.t += dt;
          if (before <= TREE.warn && st.t > TREE.warn) events.push({ type: 'treeFall', f });
          if (!st.landed && st.t >= TREE.warn + TREE.fall) { st.landed = true; events.push({ type: 'treeLand', f }); }
        }
        if (collide && r.alive && !hit && treeHits(f, st ? treeAngle(st.t) : 0, r.s, r.d, r.h)) hit = 'tree';
      } else if (f.type === 'boulder') {
        let st = this.boulders.get(f.s);
        if (!st && r.alive && f.s - r.s > 0 && f.s - r.s < boulderTriggerDist(f, r.v)) {
          st = { f, t: 0, passed: false };
          this.boulders.set(f.s, st);
          events.push({ type: 'boulderStart', f });
        }
        if (st) {
          st.t += dt;
          const bx = boulderX(f, st.t);
          if (!st.passed && r.s >= f.s) { st.passed = true; events.push({ type: 'boulderPass', f, x: bx - r.d }); }
          if (collide && r.alive && !hit && st.t < boulderDuration() && boulderHits(f, bx, r.s, r.d, r.h)) hit = 'boulder';
        }
      } else if (f.type === 'car' && !this.triggeredCars.has(f.s) && r.s >= f.s && r.s < f.s + 60) {
        this.triggeredCars.add(f.s);
        const s = f.s + CAR_AHEAD;
        const car: CarState = { id: this.nextId++, f, s, d: carD(course, f, s), honked: false, passed: false };
        this.cars.push(car);
        events.push({ type: 'carSpawn', car });
      }
    }
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      c.s -= c.f.len * dt;
      c.d = carD(course, c.f, c.s);
      const ahead = c.s - r.s;
      if (ahead < -60) { this.cars.splice(i, 1); continue; }
      const inPath = Math.abs(r.d - c.d) < CAR.halfW + RIDER_R + 0.7;
      if (!c.honked && ahead > 0 && ahead < 70 && inPath && r.alive) { c.honked = true; events.push({ type: 'horn', car: c }); }
      if (!c.passed && ahead < 0) { c.passed = true; events.push({ type: 'carPass', car: c }); }
      if (collide && r.alive && !hit && Math.abs(ahead) < CAR.halfLen + RIDER_R && Math.abs(r.d - c.d) < CAR.halfW + RIDER_R && r.h < CAR.height) hit = 'car';
    }
    // forget trees far behind
    for (const [k, st] of this.trees) if (st.f.s < r.s - 300) this.trees.delete(k);
    for (const [k, st] of this.boulders) if (st.f.s < r.s - 300) this.boulders.delete(k);
    return { events, hit };
  }

  /** After a respawn: take away cars that would be on top of the rider. */
  clearCarsNear(s: number, range = 90): void {
    for (let i = this.cars.length - 1; i >= 0; i--) if (Math.abs(this.cars[i].s - s) < range) this.cars.splice(i, 1);
  }
}
