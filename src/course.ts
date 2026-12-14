import { mulberry32, valueNoise } from './rng';

/** Road half width (m). Whole road is 2*ROAD_HALF wide. */
export const ROAD_HALF = 3;
/** Distance between stored centerline samples (m). */
export const STEP = 2;
const KMAX = 1 / 55; // tightest curvature of the centerline (1/m)

export interface CoursePoint { x: number; y: number; z: number; psi: number }

/**
 * Infinite downhill centerline, generated deterministically from a seed.
 * Heading psi: forward = (sin psi, 0, -cos psi), right = (cos psi, 0, sin psi).
 * Points are produced strictly in order, so every client gets identical data.
 */
export class Course {
  readonly seed: number;
  private xs = [0]; private ys = [0]; private zs = [0]; private psis = [0];
  private p: number[];

  constructor(seed: number) {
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
}
