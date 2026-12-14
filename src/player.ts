import { Course, CoursePoint, CHUNK_LEN } from './course';

/** Overall pace. Speeds, turn rates and grip are scaled together so the course feels the same, only faster. */
export const PACE = 1.25;
export const tuning = {
  slopeAccel: 38 * PACE,            // m/s^2 per unit of slope (downhill pull)
  drag: 0.0095 / PACE,              // quadratic air drag => terminal speed ~ 24 m/s on an average slope
  maxTurn: 1.0 * PACE,              // rad/s heading rate at full lean
  leanBuild: 1.7,     // lean/s while holding a side
  leanDecay: 2.6,     // lean/s while released
  assist: 0.6,        // 0..1 how much of the road's own bend the rider follows automatically
  gripLimit: 12 * PACE * PACE * 1.5, // m/s^2 lateral acceleration before the rider falls (speed x turn rate); +50% forgiving
  gravity: 16,
  jumpSpeed: 6,
};

export type CrashReason = 'turn' | 'offroad' | 'obstacle' | 'pit' | 'wall';
const EDGE_SLOW = 5.0;   // grass starts here
const EDGE_CRASH = 9.0;  // ditch
const RIDER_R = 0.35;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Rider in world space. Road coordinates (s along, d across) are derived by projecting onto the centerline.
 * Left/right hold builds up "lean"; lean * maxTurn is the heading rate. Turning too hard for the speed => crash.
 */
export class Player {
  x = 0; z = 0; y = 0; psi = 0;
  v = 4; vy = 0;
  s = 0; d = 0;
  lean = 0;
  grounded = true;
  alive = true;
  crash: CrashReason | null = null;
  crashSide = 1;
  crashTime = 0;
  /** lateral acceleration as a fraction of the grip limit (1 = falling over) */
  strain = 0;
  airTime = 0;
  private tmp: CoursePoint = { x: 0, y: 0, z: 0, psi: 0 };

  constructor(private course: Course, s = 0, d = 0) {
    this.placeAt(s, d);
  }

  placeAt(s: number, d: number): void {
    const c = this.course.sample(s, this.tmp);
    this.s = s; this.d = d;
    this.x = c.x + Math.cos(c.psi) * d;
    this.z = c.z + Math.sin(c.psi) * d;
    this.psi = c.psi;
    this.y = this.course.groundY(s, d);
    this.vy = 0; this.grounded = true;
  }

  /** Race mode: put the rider back on the road, a little before the crash and clear of hazards. */
  respawn(): void {
    const c = this.course;
    let s = Math.max(0, this.s - 12);
    const blocked = (x: number) => {
      if (c.featureHeight(x, 0) !== 0 || c.featureHeight(x + 6, 0) < 0) return true;
      const idx = Math.floor(x / CHUNK_LEN);
      return [idx, idx + 1].some((i) => c.chunkInfo(i).features.some((f) => (f.type === 'log' || f.type === 'rock') && Math.abs(f.s - x) < 5));
    };
    while (s > 0 && blocked(s)) s -= 2;
    this.placeAt(s, 0);
    this.v = 6; this.lean = 0; this.alive = true; this.crash = null; this.crashTime = 0; this.strain = 0; this.airTime = 0;
  }

  private die(reason: CrashReason): void {
    if (!this.alive) return;
    this.alive = false;
    this.crash = reason;
    this.crashSide = this.lean < 0 ? -1 : 1;
  }

  private project(): void {
    const c = this.course;
    for (let i = 0; i < 3; i++) {
      const p = c.sample(this.s, this.tmp);
      this.s = Math.max(0, this.s + (this.x - p.x) * Math.sin(p.psi) - (this.z - p.z) * Math.cos(p.psi));
    }
    const p = c.sample(this.s, this.tmp);
    this.d = (this.x - p.x) * Math.cos(p.psi) + (this.z - p.z) * Math.sin(p.psi);
  }

  step(dt: number, steer: number, jump: boolean): void {
    const T = tuning, course = this.course;
    if (!this.alive) { this.stepCrashed(dt); return; }

    // --- lean: holding a side builds it up, letting go relaxes it ---
    if (steer !== 0) {
      const rate = Math.sign(this.lean) === -steer ? T.leanBuild * 3 : T.leanBuild;
      this.lean = Math.max(-1, Math.min(1, this.lean + steer * rate * dt));
    } else {
      const dec = T.leanDecay * dt;
      this.lean = Math.abs(this.lean) <= dec ? 0 : this.lean - Math.sign(this.lean) * dec;
    }

    // --- heading: partly follows the road by itself, the rest is the rider's lean ---
    const road = course.sample(this.s, this.tmp);
    const err = wrap(road.psi - this.psi);
    const air = this.grounded ? 1 : 0.35;
    const omegaAssist = T.assist * (course.curvature(this.s) * this.v + Math.max(-0.6, Math.min(0.6, err * 1.5))) * air;
    const omega = omegaAssist + this.lean * T.maxTurn * air;
    this.strain = this.v * Math.abs(omega) / T.gripLimit;
    if (this.grounded && this.strain > 1) this.die('turn');
    this.psi += omega * dt;
    this.x += Math.sin(this.psi) * this.v * dt;
    this.z -= Math.cos(this.psi) * this.v * dt;
    this.project();

    // --- speed ---
    if (this.grounded) {
      this.v += (T.slopeAccel * course.slope(this.s) - T.drag * this.v * this.v) * dt;
      if (Math.abs(this.d) > EDGE_SLOW) this.v = Math.max(2, this.v - 9 * dt); // rough grass
    } else {
      this.v -= T.drag * this.v * this.v * dt * 0.5;
    }
    if (Math.abs(this.d) > EDGE_CRASH) this.die('offroad');

    // --- vertical motion ---
    const gy = course.groundY(this.s, this.d);
    if (this.grounded) {
      if (jump) {
        this.grounded = false; this.vy = T.jumpSpeed;
        this.y += this.vy * dt;
      } else {
        const ballistic = this.y + this.vy * dt - 0.5 * T.gravity * dt * dt;
        if (gy < ballistic - 0.03) {          // ground fell away faster than gravity: we are flying
          this.grounded = false;
          this.vy -= T.gravity * dt;
          this.y = ballistic;
        } else {
          this.vy = (gy - this.y) / dt;
          this.y = gy;
          this.airTime = 0;
        }
      }
    } else {
      this.vy -= T.gravity * dt;
      this.y += this.vy * dt;
      this.airTime += dt;
      if (this.y <= gy) {
        if (gy - this.y > 0.45) this.die('wall');
        else if (course.featureHeight(this.s, this.d) < -1) this.die('pit');
        else { this.y = gy; this.vy = 0; this.grounded = true; }
      }
    }
    if (this.alive && this.grounded && course.featureHeight(this.s, this.d) < -1.5) this.die('pit');

    // --- obstacles ---
    if (this.alive) this.collide();
  }

  private collide(): void {
    const idx = Math.floor(this.s / CHUNK_LEN);
    const ground = this.course.groundY(this.s, this.d);
    for (const i of [idx, idx + 1]) {
      for (const f of this.course.chunkInfo(i).features) {
        if (f.type === 'log') {
          if (Math.abs(this.s - f.s) < f.len / 2 + RIDER_R && this.d > f.d0 - RIDER_R && this.d < f.d1 + RIDER_R && this.y < ground + 0.56) this.die('obstacle');
        } else if (f.type === 'rock') {
          const ds = this.s - f.s, dd = this.d - f.d0;
          if (Math.hypot(ds, dd) < f.len * 0.95 + RIDER_R && this.y < ground + f.len * 1.1) this.die('obstacle');
        }
      }
    }
  }

  /** After a crash the rider slides to a stop. */
  private stepCrashed(dt: number): void {
    this.crashTime += dt;
    this.v = Math.max(0, this.v - 14 * dt);
    this.x += Math.sin(this.psi) * this.v * dt;
    this.z -= Math.cos(this.psi) * this.v * dt;
    this.project();
    this.y = Math.max(this.course.groundY(this.s, this.d), this.y - 9 * dt);
    this.strain = 0;
  }

  /** World transform of the rider (position of the feet + heading). */
  pose(out: CoursePoint & { heading: number }): void {
    out.x = this.x; out.y = this.y; out.z = this.z;
    out.psi = this.psi; out.heading = this.psi;
  }
}

