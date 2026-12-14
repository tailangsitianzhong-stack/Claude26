import * as THREE from 'three';

const _along = new THREE.Vector3();
const _pole = new THREE.Vector3();

/**
 * Two-bone IK in 3D. Returns the joint (knee / elbow) position in `joint` and the point the end actually
 * reaches in `end` (the target, pulled back if it is out of reach so limbs never stretch).
 * `pole` says which way the joint should bend.
 */
export function twoBoneIK(
  root: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3,
  joint: THREE.Vector3, end: THREE.Vector3,
): void {
  _along.subVectors(target, root);
  let d = _along.length();
  if (d < 1e-6) { _along.set(0, -1, 0); d = 1e-6; } else _along.divideScalar(d);
  const eps = 1e-3;
  const dc = Math.min(l1 + l2 - eps, Math.max(Math.abs(l1 - l2) + eps, d));
  const a = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc);   // distance from root to the foot of the joint's perpendicular
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));    // height of the joint above the root-target line
  // pole vector, made perpendicular to the limb axis
  _pole.copy(pole).addScaledVector(_along, -pole.dot(_along));
  if (_pole.lengthSq() < 1e-8) _pole.set(0, 0, -1).addScaledVector(_along, _along.z);
  _pole.normalize();
  joint.copy(root).addScaledVector(_along, a).addScaledVector(_pole, h);
  end.copy(root).addScaledVector(_along, dc);
}
