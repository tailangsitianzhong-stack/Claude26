import { Course, ROAD_HALF, CoursePoint } from './course';

export const tuning = {
  accel: 4.0,        // m/s^2 gained from the slope
  drag: 0.0085,      // quadratic air drag => terminal speed ~ sqrt(accel/drag)
  maxYaw: 0.42,      // rad: how far the rider can point away from the road direction
  yawResponse: 4.5,  // 1/s: how quickly the heading follows the input
  edge: ROAD_HALF + 2.2, // soft wall (M1 only; crashing arrives in M3)
};

/** Rider state in path coordinates: s = distance along the road, d = lateral offset, yaw = heading relative to the road. */
export class Player {
  s = 0; d = 0; yaw = 0; v = 4;
  steerSmooth = 0;

  constructor(private course: Course) {}

  step(dt: number, steer: number): void {
    this.steerSmooth += (steer - this.steerSmooth) * Math.min(1, dt * 10);
    this.yaw += (this.steerSmooth * tuning.maxYaw - this.yaw) * Math.min(1, dt * tuning.yawResponse);
    this.v += (tuning.accel - tuning.drag * this.v * this.v) * dt;
    this.s += this.v * Math.cos(this.yaw) * dt;
    this.d += this.v * Math.sin(this.yaw) * dt;
    if (Math.abs(this.d) > tuning.edge) {
      this.d = Math.sign(this.d) * tuning.edge;
      this.v *= 1 - Math.min(1, dt * 1.5); // scrub speed on the verge
    }
  }

  /** World transform of the rider's eye. */
  pose(out: CoursePoint & { heading: number }): void {
    this.course.sample(this.s, out);
    const cos = Math.cos(out.psi), sin = Math.sin(out.psi);
    out.x += cos * this.d;
    out.z += sin * this.d;
    out.heading = out.psi + this.yaw;
  }
}
