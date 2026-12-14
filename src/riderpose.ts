import * as THREE from 'three';

/**
 * Geometry of the bike and rider, in bike-local metres. The bike faces -z, x is right, the origin is on the
 * ground between the wheels. Pure functions here are shared by the model and the unit tests.
 */
export const WHEEL_R = 0.34;
export const BB = new THREE.Vector3(0, 0.30, 0.10);          // bottom bracket (crank centre)
export const REAR_HUB = new THREE.Vector3(0, WHEEL_R, 0.52);
export const HEAD_BOT = new THREE.Vector3(0, 0.78, -0.41);   // steering pivot (front group origin)
export const FRONT_HUB_LOCAL = new THREE.Vector3(0, -0.44, -0.11); // relative to HEAD_BOT
export const GRIP_LOCAL = new THREE.Vector3(0.21, 0.17, -0.06);    // right grip relative to HEAD_BOT
export const CRANK = 0.17;
export const PEDAL_X = 0.11;
export const ANKLE_UP = 0.08;
export const THIGH = 0.43, SHIN = 0.43;
export const UPPER_ARM = 0.29, FOREARM = 0.27;
export const TORSO = 0.5;
export const HIP_X = 0.09, SHOULDER_X = 0.19;

export const HIP_SEATED = new THREE.Vector3(0, 1.03, 0.20);
export const HIP_STAND = new THREE.Vector3(0, 1.10, 0.08);
export const HIP_TUCK = new THREE.Vector3(0, 0.97, 0.25);
/** Torso angle from vertical (rad): upright-ish when seated, low when tucked. */
export const PHI_SEATED = 0.9, PHI_STAND = 0.95, PHI_TUCK = 1.25;

/** Pedal centre. Right pedal at `phase`, left pedal half a turn later. Top of the stroke is phase 0. */
export function pedalPos(phase: number, side: 1 | -1, out = new THREE.Vector3()): THREE.Vector3 {
  const th = phase + (side < 0 ? Math.PI : 0);
  return out.set(side * PEDAL_X, BB.y + CRANK * Math.cos(th), BB.z - CRANK * Math.sin(th));
}

/** Ankle target for a pedal position. */
export function anklePos(phase: number, side: 1 | -1, out = new THREE.Vector3()): THREE.Vector3 {
  pedalPos(phase, side, out);
  out.y += ANKLE_UP; out.z += 0.04;
  return out;
}

/** Hip joint centre for a posture blend (stand and tuck are 0..1; tuck wins when both are set). */
export function hipPos(stand: number, tuck: number, out = new THREE.Vector3()): THREE.Vector3 {
  out.copy(HIP_SEATED).lerp(HIP_STAND, stand).lerp(HIP_TUCK, tuck);
  return out;
}
export function torsoAngle(stand: number, tuck: number): number {
  const a = PHI_SEATED + (PHI_STAND - PHI_SEATED) * stand;
  return a + (PHI_TUCK - a) * tuck;
}
export function shoulderCenter(hip: THREE.Vector3, phi: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(hip.x, hip.y + TORSO * Math.cos(phi), hip.z - TORSO * Math.sin(phi));
}

/** Pedalling cadence (rev/s) for a given speed (m/s). Capped: nobody spins out at 60 km/h. */
export function cadence(speed: number): number {
  return Math.min(1.7, 0.45 + speed * 0.09);
}
