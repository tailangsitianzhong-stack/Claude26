import { mulberry32, valueNoise } from './rng';

/** Road half width (m). Whole road is 2*ROAD_HALF wide. */
export const ROAD_HALF = 3;
/** Distance between stored centerline samples / mesh rows (m). */
export const STEP = 2;
export const CHUNK_LEN = 48;                 // m
export const ROWS = CHUNK_LEN / STEP;        // mesh rows per chunk
/** Lateral mesh columns: road centre + edge lines, shoulder, grass, rock. */
export const COLS = [-36, -24, -15, -9, -5, -ROAD_HALF, -(ROAD_HALF - 0.25), -0.15, 0.15, ROAD_HALF - 0.25, ROAD_HALF, 5, 9, 15, 24, 36];
/** Obstacles/ramps are full width up to this lateral distance, then fade out by FEATURE_FADE. */
export const FEATURE_FULL = 5;
export const FEATURE_FADE = 9;
const KMAX = 1 / 55;                          // tightest curvature of the centerline (1/m)
export const RAMP_H = 2.4;                    // height of a jump ramp lip
export const PIT_DEPTH = 3;
/** No hazards before this distance, so every run starts calmly. */
const SAFE_START = 110;

export interface CoursePoint { x: number; y: number; z: number; psi: number }

export type FeatureType = 'log' | 'rock' | 'ramp' | 'pit' | 'tree' | 'car' | 'boulder';
export interface Feature {
  type: FeatureType;
  s: number;      // start distance (ramp/pit: first row), or centre for log/rock/tree; car: where it is triggered
  len: number;    // along-road length (ramp/pit), thickness (log), radius (rock), trunk length (tree), speed (car)
  d0: number; d1: number; // lateral extent (logs); rocks use d0 as centre; tree: base d0, tip d1; car: lane d0;
                          // boulder: s = where it crosses the road, len = radius, d0 = lateral spot it reaches when a steady rider
                          // arrives, d1 = rolling direction (+1 toward +d, -1 toward -d)
}
/** Roadside trees that fall across the road, and oncoming cars: none before these distances. */
export const TREE_START = 260, CAR_START = 320;
/** Rockfall: a boulder rolls across the road from the side. None before this distance. */
export const BOULDER_START = 300;
/** A car starts this far ahead of its trigger point and drives up the road toward the rider. */
export const CAR_AHEAD = 230;
type Pat = 'none' | 'log' | 'logfull' | 'rock' | 'ramp' | 'pit' | 'combo';
interface Plan { pat: Pat; r0: number; a: number; b: number; light2: Pat; l2row: number; l2a: number; l2b: number }
const HEAVY = new Set<Pat>(['pit', 'logfull', 'ramp', 'combo']);
const LONG_HEAVY = new Set<Pat>(['ramp', 'combo']);
/** Ramp+pit combos need ~60 km/h to clear, so they only appear once a rider has had time to get up to speed. */
export const COMBO_START = 400;
/** Where an oncoming car (triggered at s) meets a rider at normal speed. */
export const CAR_MEET = 150;

/** Gap rules between two hazards (in either order). Lengths are along the road; a log's `len` is its thickness. */
export function spacingOk(a: { type: string; s: number; len: number; full?: boolean }, b: { type: string; s: number; len: number; full?: boolean }): boolean {
  const [x, y] = a.s <= b.s ? [a, b] : [b, a];
  const after = (f: typeof a) => f.type === 'ramp' ? f.s + f.len + 30 : f.type === 'pit' || f.type === 'rock' ? f.s + f.len : f.type === 'tree' ? f.s + 3 : f.s + 1;
  const before = (f: typeof a) => f.type === 'rock' ? f.s - f.len : f.type === 'tree' ? f.s - 3 : f.s;
  const heavyEnd = x.type === 'pit' || x.type === 'ramp' || x.full === true;
  const need = x.type === 'ramp' ? 12 : heavyEnd ? 36 : 14;
  const needBefore = y.type === 'pit' || y.type === 'ramp' || y.full === true ? 24 : 0;
  // the pit of a ramp+pit combo belongs to the ramp: it is meant to be jumped over from the lip
  if (x.type === 'ramp' && y.type === 'pit' && y.s - x.s < 16) return true;
  return before(y) - after(x) >= Math.max(need, needBefore);
}

/** Feature -> what spacingOk needs. */
export function spacingOf(f: Feature): { type: string; s: number; len: number; full: boolean } {
  return { type: f.type === 'boulder' ? 'tree' : f.type, s: f.s, len: f.len, full: f.type === 'log' && f.d1 - f.d0 >= 2 * FEATURE_FULL - 0.01 };
}

export enum Kind { None = 0, Ramp = 1, Pit = 2 }
export interface ChunkInfo { features: Feature[]; rowH: Float32Array; rowKind: Uint8Array }

/**
 * Infinite downhill course, generated deterministically from a seed.
 * Heading psi: forward = (sin psi, 0, -cos psi), right = (cos psi, 0, sin psi).
 * Everything here (centerline, terrain, hazards) is a pure function of the seed, so all clients agree.
 */
export class Course {
  readonly seed: number;
  private xs = [0]; private ys = [0]; private zs = [0]; private psis = [0];
  private p: number[];
  private infos = new Map<number, ChunkInfo>();

  /** Race courses pass the goal distance: no hazards from just before the line onwards. */
  constructor(seed: number, readonly goal: number | null = null) {
    this.seed = seed;
    const r = mulberry32(seed);
    this.p = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  }

  curvature(s: number): number {
    const p = this.p;
    const raw = 0.55 * Math.sin(s * 0.011 + p[0]) + 0.3 * Math.sin(s * 0.027 + p[1]) + 0.25 * Math.sin(s * 0.0053 + p[2]);
    return KMAX * Math.max(-1, Math.min(1, raw * 1.3));
  }

  slope(s: number): number {
    return 0.09 + 0.035 * Math.sin(s * 0.008 + this.p[3]); // downhill gradient (m/m)
  }

  ensure(sMax: number): void {
    const need = Math.ceil(sMax / STEP) + 2;
    while (this.xs.length < need) {
      const i = this.xs.length - 1;
      const s = i * STEP;
      const psiMid = this.psis[i] + this.curvature(s + STEP / 2) * STEP / 2;
      this.xs.push(this.xs[i] + Math.sin(psiMid) * STEP);
      this.zs.push(this.zs[i] - Math.cos(psiMid) * STEP);
      this.ys.push(this.ys[i] - this.slope(s + STEP / 2) * STEP);
      this.psis.push(this.psis[i] + this.curvature(s + STEP / 2) * STEP);
    }
  }

  /** Centerline sample at distance s (linear interpolation). */
  sample(s: number, out: CoursePoint = { x: 0, y: 0, z: 0, psi: 0 }): CoursePoint {
    s = Math.max(0, s);
    this.ensure(s + STEP * 2);
    const f = s / STEP, i = Math.floor(f), t = f - i;
    out.x = this.xs[i] + (this.xs[i + 1] - this.xs[i]) * t;
    out.y = this.ys[i] + (this.ys[i + 1] - this.ys[i]) * t;
    out.z = this.zs[i] + (this.zs[i + 1] - this.zs[i]) * t;
    out.psi = this.psis[i] + (this.psis[i + 1] - this.psis[i]) * t;
    return out;
  }

  /** Terrain height offset (relative to the road surface) at lateral distance d from the centerline. */
  terrainOffset(s: number, d: number): number {
    const off = Math.abs(d) - ROAD_HALF;
    if (off <= 0) return 0;
    const n = valueNoise(s * 0.045, d * 0.07, this.seed) - 0.5;
    const ramp = Math.min(off / 8, 1);
    const side = d < 0 ? 1.25 : 0.9; // left side is steeper
    return off * off * 0.0045 * side + 0.15 * off * ramp + n * 5 * ramp;
  }

  // ------------------------------------------------------------------------------------------
  // Hazard layout. One main pattern per chunk plus an optional light one, with spacing rules so a
  // rider at normal speed can always clear everything (see tests/layout.test.ts):
  //  - "heavy" = pit, full-width log, ramp, ramp+pit combo (needs a jump or is a forced launch)
  //  - ramps/combos (long heavy) leave the whole next chunk empty: the landing zone
  //  - two heavy patterns never follow each other in adjacent chunks
  //  - the main pattern starts at row 4..6 so the previous chunk's light slot is >= 24 m away
  //  - the light slot (rock / partly blocking log) only exists when the main pattern is none
  //  - heavy hazards keep clear of where an oncoming car will pass
  // ------------------------------------------------------------------------------------------
  private plans = new Map<number, Plan>();

  private rawPlan(idx: number): Plan {
    const s0 = idx * CHUNK_LEN;
    const rng = mulberry32(this.seed * 31337 + idx * 7919 + 17);
    const roll = rng(), pick = rng(), a = rng(), b = rng(), rowRoll = rng(), l2roll = rng(), l2pick = rng(), l2a = rng(), l2b = rng();
    const density = Math.min(0.85, 0.45 + s0 / 6000);
    let pat: Pat = 'none';
    if (roll < density) {
      if (pick < 0.22) pat = a < 0.3 ? 'logfull' : 'log';
      else if (pick < 0.42) pat = 'rock';
      else if (pick < 0.58) pat = 'ramp';
      else if (pick < 0.80) pat = 'pit';
      else pat = s0 >= COMBO_START ? 'combo' : 'pit';
    }
    const r0 = 4 + Math.floor(rowRoll * 3);
    const light2: Pat = l2roll < density * 0.55 ? (l2pick < 0.5 ? 'rock' : 'log') : 'none';
    return { pat, r0, a, b, light2, l2row: 13 + Math.floor(l2pick * 2), l2a, l2b };
  }

  /**
   * The plan actually used for a chunk, after the neighbour / car / goal rules. A chunk only depends on
   * the one before it, and only when that one holds a heavy pattern, so we walk back to the start of such
   * a run and build forward: the result never depends on the order chunks were asked for.
   */
  private plan(idx: number): Plan {
    const cached = this.plans.get(idx);
    if (cached) return cached;
    let lo = idx;
    while (lo > 0 && !this.plans.has(lo - 1) && HEAVY.has(this.rawPlan(lo - 1).pat)) lo--;
    let pl!: Plan;
    for (let i = lo; i <= idx; i++) pl = this.buildPlan(i);
    return pl;
  }

  private buildPlan(idx: number): Plan {
    const cached = this.plans.get(idx);
    if (cached) return cached;
    const pl = this.rawPlan(idx);
    const s0 = idx * CHUNK_LEN;
    if (s0 + pl.r0 * STEP < SAFE_START) { pl.pat = 'none'; pl.light2 = 'none'; }
    if (idx > 0) {
      const prev = this.plans.get(idx - 1)?.pat ?? 'none';  // (a missing previous plan was not heavy)
      if (LONG_HEAVY.has(prev)) { pl.pat = 'none'; pl.light2 = 'none'; }
      else if (HEAVY.has(prev) && HEAVY.has(pl.pat)) pl.pat = 'none';
    }
    if (HEAVY.has(pl.pat) && this.nearCarMeeting(s0 + pl.r0 * STEP + 8)) pl.pat = 'none';
    if (pl.pat !== 'none') pl.light2 = 'none';
    const end = s0 + (pl.pat === 'combo' ? pl.r0 + 10 : pl.pat === 'ramp' ? pl.r0 + 5 : pl.r0 + 3) * STEP;
    if (this.goal !== null && end + 12 > this.goal - 25) pl.pat = 'none';
    if (this.goal !== null && s0 + (pl.l2row + 2) * STEP + 12 > this.goal - 25) pl.light2 = 'none';
    this.plans.set(idx, pl);
    if (this.plans.size > 256) this.plans.delete(this.plans.keys().next().value as number);
    return pl;
  }

  /** The oncoming car triggered in chunk k (or null). Pure function of the seed, like everything else. */
  private carFor(k: number): Feature | null {
    if (k < 0) return null;
    const s0 = k * CHUNK_LEN;
    const rng = mulberry32(this.seed * 7177 + k * 1543 + 99);
    rng(); rng(); rng();
    const carRoll = rng(), carLane = rng(), carSpeed = rng();
    const phase = (this.seed >>> 3) % 5;
    const cs = s0 + 8 * STEP;
    if (k % 5 !== phase || cs < CAR_START || carRoll >= Math.min(0.75, 0.4 + s0 / 8000)) return null;
    if (this.goal !== null && cs + CAR_AHEAD >= this.goal - 60) return null;
    const lane = carLane < 0.7 ? 1.5 : carLane < 0.9 ? 0.6 : -0.2;
    return { type: 'car', s: cs, len: 9 + carSpeed * 5, d0: lane, d1: lane };
  }

  /** Is s within reach of where an oncoming car will pass a rider at normal speed? */
  private nearCarMeeting(s: number): boolean {
    const k0 = Math.floor(s / CHUNK_LEN);
    for (let k = k0 - 6; k <= k0; k++) {
      const c = this.carFor(k);
      if (c && Math.abs(c.s + CAR_MEET - s) < 50) return true;
    }
    return false;
  }

  /** Hazards for one chunk: logs, rocks, ramps, pits, trees, cars, plus the per-row height they add to the road. */
  chunkInfo(idx: number): ChunkInfo {
    let info = this.infos.get(idx);
    if (info) return info;
    const s0 = idx * CHUNK_LEN;
    const rowH = new Float32Array(ROWS + 1);
    const rowKind = new Uint8Array(ROWS + 1);
    const features: Feature[] = [];
    const pl = this.plan(idx);
    const addRamp = (ra: number) => {
      for (let i = 0; i <= 4; i++) { rowH[ra + i] = RAMP_H * i / 4; rowKind[ra + i] = Kind.Ramp; }
      features.push({ type: 'ramp', s: s0 + ra * STEP, len: 4 * STEP, d0: -FEATURE_FULL, d1: FEATURE_FULL });
    };
    const addPit = (pa: number) => {
      for (let i = 0; i < 2; i++) { rowH[pa + i] = -PIT_DEPTH; rowKind[pa + i] = Kind.Pit; }
      features.push({ type: 'pit', s: s0 + pa * STEP, len: 2 * STEP, d0: -FEATURE_FULL, d1: FEATURE_FULL });
    };
    const addLog = (row: number, full: boolean, a: number, b: number) => {
      // partial logs always leave at least 1.2 m of road open (rider is 0.7 m wide)
      const w = full ? 2 * FEATURE_FULL : 2.8 + b * 0.8;
      const c = full ? 0 : (a - 0.5) * 2 * (ROAD_HALF - w / 2 + 1.2);
      features.push({ type: 'log', s: s0 + row * STEP + 2, len: 0.55, d0: c - w / 2, d1: c + w / 2 });
    };
    const addRock = (row: number, a: number, b: number) =>
      features.push({ type: 'rock', s: s0 + row * STEP + 2, len: 0.7 + b * 0.5, d0: (a - 0.5) * 2 * (ROAD_HALF - 0.4), d1: 0 });
    switch (pl.pat) {
      case 'log': addLog(pl.r0, false, pl.a, pl.b); break;
      case 'logfull': addLog(pl.r0, true, pl.a, pl.b); break;
      case 'rock': addRock(pl.r0, pl.a, pl.b); break;
      case 'ramp': addRamp(pl.r0); break;
      case 'pit': addPit(pl.r0 + 1); break;
      case 'combo': addRamp(pl.r0); addPit(pl.r0 + 7); break;
      default:
    }
    if (pl.light2 === 'rock') addRock(pl.l2row, pl.l2a, pl.l2b);
    else if (pl.light2 === 'log') addLog(pl.l2row, false, pl.l2a, pl.l2b);
    this.extraHazards(idx, s0, features);
    info = { features, rowH, rowKind };
    this.infos.set(idx, info);
    if (this.infos.size > 64) this.infos.delete(this.infos.keys().next().value as number);
    return info;
  }

  /**
   * Falling trees (rows 8..14, only where the spacing rules allow) and oncoming cars. A tree is a dodge
   * or a jump, so it follows the same gaps as other hazards; cars use their own schedule.
   */
  private extraHazards(idx: number, s0: number, features: Feature[]): void {
    const rng = mulberry32(this.seed * 7177 + idx * 1543 + 99);
    const treeRoll = rng(), treeSide = rng(), treeRow = rng();
    const treeP = Math.min(0.4, 0.2 + s0 / 12000);
    if (treeRoll < treeP) {
      const start = Math.floor(treeRow * 7);
      for (let k = 0; k < 7; k++) {
        const ts = s0 + (8 + ((start + k) % 7)) * STEP + 1;
        if (ts < TREE_START || (this.goal !== null && ts >= this.goal - 40) || this.nearCarMeeting(ts)) continue;
        if (idx > 0 && LONG_HEAVY.has(this.plan(idx - 1).pat)) break; // that ramp's landing zone
        if (!features.every((f) => f.type === 'car' || spacingOk(spacingOf(f), { type: 'tree', s: ts, len: 6.6, full: false }))) continue;
        const side = treeSide < 0.5 ? -1 : 1, len = 6.6;
        const base = side * (ROAD_HALF + 1.6);
        features.push({ type: 'tree', s: ts, len, d0: base, d1: base - side * len });
        break;
      }
    }
    const car = this.carFor(idx);
    if (car) features.push(car);
    this.boulderFor(idx, s0, features);
  }

  /**
   * Rockfall. Only in a chunk that is otherwise empty (no main pattern, no light slot, no tree), never in a
   * ramp's landing zone, and in rows 10..13 so the next chunk's first hazard is >= 24 m behind it. It follows
   * the same gap rules as a tree. Like a tree it is a dodge or a jump, never a forced hit.
   */
  private boulderFor(idx: number, s0: number, features: Feature[]): void {
    const pl = this.plan(idx);
    if (pl.pat !== 'none' || pl.light2 !== 'none' || features.some((f) => f.type !== 'car')) return;
    if (idx > 0 && LONG_HEAVY.has(this.plan(idx - 1).pat)) return;
    const rng = mulberry32(this.seed * 9161 + idx * 2477 + 5);
    const roll = rng(), row = rng(), where = rng(), dirRoll = rng(), size = rng();
    const bs = s0 + (10 + Math.floor(row * 4)) * STEP + 1;
    if (bs < BOULDER_START || roll >= Math.min(0.4, 0.2 + s0 / 10000)) return;
    if ((this.goal !== null && bs >= this.goal - 40) || this.nearCarMeeting(bs)) return;
    features.push({ type: 'boulder', s: bs, len: 0.6 + size * 0.3, d0: (where - 0.5) * 1.6, d1: dirRoll < 0.5 ? -1 : 1 });
  }

  /** Extra height from ramps/pits at distance s (interpolated between rows, exactly like the mesh). */
  featureHeight(s: number, d: number): number {
    const idx = Math.floor(Math.max(0, s) / CHUNK_LEN);
    const info = this.chunkInfo(idx);
    const r = (s - idx * CHUNK_LEN) / STEP;
    const i = Math.min(ROWS - 1, Math.max(0, Math.floor(r))), t = Math.min(1, Math.max(0, r - i));
    const h = info.rowH[i] + (info.rowH[i + 1] - info.rowH[i]) * t;
    const a = Math.abs(d);
    const w = a <= FEATURE_FULL ? 1 : a < FEATURE_FADE ? 1 - (a - FEATURE_FULL) / (FEATURE_FADE - FEATURE_FULL) : 0;
    return h * w;
  }

  /** Terrain offset interpolated across mesh columns, so physics matches what is drawn. */
  private terrainLerp(s: number, d: number): number {
    if (Math.abs(d) <= ROAD_HALF) return 0;
    if (d <= COLS[0]) return this.terrainOffset(s, COLS[0]);
    if (d >= COLS[COLS.length - 1]) return this.terrainOffset(s, COLS[COLS.length - 1]);
    let k = 0;
    while (COLS[k + 1] < d) k++;
    const t = (d - COLS[k]) / (COLS[k + 1] - COLS[k]);
    const a = this.terrainOffset(s, COLS[k]), b = this.terrainOffset(s, COLS[k + 1]);
    return a + (b - a) * t;
  }

  /** Ground height (world y) at road coordinates (s, d). */
  groundY(s: number, d: number): number {
    const c = this.sample(s);
    return c.y + this.terrainLerp(s, d) + this.featureHeight(s, d);
  }
}
