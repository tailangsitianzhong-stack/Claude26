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

export type FeatureType = 'log' | 'rock' | 'ramp' | 'pit' | 'tree' | 'car';
export interface Feature {
  type: FeatureType;
  s: number;      // start distance (ramp/pit: first row), or centre for log/rock/tree; car: where it is triggered
  len: number;    // along-road length (ramp/pit), thickness (log), radius (rock), trunk length (tree), speed (car)
  d0: number; d1: number; // lateral extent (logs); rocks use d0 as centre; tree: base d0, tip d1; car: lane d0
}
/** Roadside trees that fall across the road, and oncoming cars: none before these distances. */
export const TREE_START = 260, CAR_START = 320;
/** A car starts this far ahead of its trigger point and drives up the road toward the rider. */
export const CAR_AHEAD = 230;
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

  /** Hazards for one chunk: logs, rocks, ramps and pits, plus the per-row height they add to the road. */
  chunkInfo(idx: number): ChunkInfo {
    let info = this.infos.get(idx);
    if (info) return info;
    const s0 = idx * CHUNK_LEN;
    const rowH = new Float32Array(ROWS + 1);
    const rowKind = new Uint8Array(ROWS + 1);
    const features: Feature[] = [];
    const rng = mulberry32(this.seed * 31337 + idx * 7919 + 17);
    const density = Math.min(0.9, 0.4 + s0 / 5000);
    // two slots per chunk; every feature ends well before the chunk boundary
    for (const slotRow of [2, 15]) {
      const roll = rng(), pick = rng(), a = rng(), b = rng();
      if (s0 + slotRow * STEP < SAFE_START || roll > density) continue;
      if (this.goal !== null && s0 + slotRow * STEP + 20 > this.goal - 25) continue;
      const sc = s0 + slotRow * STEP;
      const addRamp = (ra: number) => {
        for (let i = 0; i <= 4; i++) { rowH[ra + i] = RAMP_H * i / 4; rowKind[ra + i] = Kind.Ramp; }
        features.push({ type: 'ramp', s: s0 + ra * STEP, len: 4 * STEP, d0: -FEATURE_FULL, d1: FEATURE_FULL });
      };
      const addPit = (pa: number) => {
        for (let i = 0; i < 2; i++) { rowH[pa + i] = -PIT_DEPTH; rowKind[pa + i] = Kind.Pit; }
        features.push({ type: 'pit', s: s0 + pa * STEP, len: 2 * STEP, d0: -FEATURE_FULL, d1: FEATURE_FULL });
      };
      if (pick < 0.28) {            // log lying across part (or all) of the road
        const full = a < 0.3;
        const w = full ? 2 * FEATURE_FULL : 2.8 + b * 2.4;
        const c = full ? 0 : (a - 0.65) * 2 * (ROAD_HALF - w / 2 + 2.5);
        features.push({ type: 'log', s: sc + 2, len: 0.55, d0: c - w / 2, d1: c + w / 2 });
      } else if (pick < 0.5) {      // boulder in the lane
        features.push({ type: 'rock', s: sc + 2, len: 0.7 + b * 0.5, d0: (a - 0.5) * 2 * (ROAD_HALF - 0.4), d1: 0 });
      } else if (pick < 0.65) {     // ramp on its own: fun, optional air time
        addRamp(slotRow);
      } else if (pick < 0.8) {      // pit you must jump
        addPit(slotRow + 1);
      } else {                      // ramp that launches you over a pit
        addRamp(slotRow);
        addPit(slotRow + 7);
      }
    }
    this.extraHazards(idx, s0, features);
    info = { features, rowH, rowKind };
    this.infos.set(idx, info);
    if (this.infos.size > 64) this.infos.delete(this.infos.keys().next().value as number);
    return info;
  }

  /**
   * Falling trees and oncoming cars come from their own random stream, so adding them did not move the
   * older hazards. A tree only goes where nothing else is within 8 m; cars can only start in every
   * fifth chunk, so they are at least ~240 m apart.
   */
  private extraHazards(idx: number, s0: number, features: Feature[]): void {
    const rng = mulberry32(this.seed * 7177 + idx * 1543 + 99);
    const treeRoll = rng(), treeSide = rng(), treeRow = rng(), carRoll = rng(), carLane = rng(), carSpeed = rng();
    const goalOk = (s: number, margin: number) => this.goal === null || s < this.goal - margin;
    // tree: first spot in the middle of the chunk with 6 m of clear road on both sides
    const treeP = Math.min(0.4, 0.2 + s0 / 12000);
    if (treeRoll < treeP) {
      const clear = (ts: number) => features.every((f) => f.s + (f.type === 'ramp' || f.type === 'pit' ? f.len : 0) < ts - 6.5 || f.s > ts + 6.5);
      const start = Math.floor(treeRow * 3);
      for (let k = 0; k < 7; k++) {
        const ts = s0 + (10 + ((start + k) % 7)) * STEP + 1;
        if (ts < TREE_START || !goalOk(ts, 40) || !clear(ts)) continue;
        const side = treeSide < 0.5 ? -1 : 1, len = 6.6;
        const base = side * (ROAD_HALF + 1.6);
        features.push({ type: 'tree', s: ts, len, d0: base, d1: base - side * len });
        break;
      }
    }
    // car
    const phase = (this.seed >>> 3) % 5;
    const cs = s0 + 8 * STEP;
    if (idx % 5 === phase && cs >= CAR_START && carRoll < Math.min(0.75, 0.4 + s0 / 8000) && goalOk(cs + CAR_AHEAD, 60)) {
      // most cars keep to their own lane (rider's right); some wander over the centre line
      const lane = carLane < 0.7 ? 1.5 : carLane < 0.9 ? 0.6 : -0.2;
      features.push({ type: 'car', s: cs, len: 9 + carSpeed * 5, d0: lane, d1: lane });
    }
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
