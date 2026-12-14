import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { twoBoneIK } from '../src/ik';
import {
  anklePos, BB, CRANK, FOREARM, GRIP_LOCAL, HEAD_BOT, hipPos, HIP_X, SHIN, shoulderCenter, SHOULDER_X, THIGH,
  torsoAngle, UPPER_ARM, cadence,
} from '../src/riderpose';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('twoBoneIK', () => {
  it('keeps both bones at their lengths and ends at the target when reachable', () => {
    const root = V(0, 1, 0), target = V(0.1, 0.4, -0.2);
    const joint = new THREE.Vector3(), end = new THREE.Vector3();
    twoBoneIK(root, target, 0.43, 0.43, V(0, 0, -1), joint, end);
    expect(joint.distanceTo(root)).toBeCloseTo(0.43, 5);
    expect(joint.distanceTo(end)).toBeCloseTo(0.43, 5);
    expect(end.distanceTo(target)).toBeLessThan(1e-9);
  });
  it('bends the knee toward the pole', () => {
    const joint = new THREE.Vector3(), end = new THREE.Vector3();
    twoBoneIK(V(0, 1, 0.2), V(0, 0.55, -0.1), 0.43, 0.43, V(0, 0, -1), joint, end);
    expect(joint.z).toBeLessThan(-0.1);
  });
  it('never stretches: an unreachable target is pulled back', () => {
    const joint = new THREE.Vector3(), end = new THREE.Vector3();
    twoBoneIK(V(0, 1, 0), V(0, -2, 0), 0.43, 0.43, V(0, 0, -1), joint, end);
    expect(end.distanceTo(V(0, 1, 0))).toBeLessThanOrEqual(0.86);
    expect(joint.distanceTo(end)).toBeCloseTo(0.43, 3);
  });
});

describe('rider fits the bike', () => {
  const hipOf = (side: 1 | -1, stand: number, tuck: number) => hipPos(stand, tuck).add(V(side * HIP_X, 0, 0));
  it('seated: the legs reach the pedals all the way round (no clamping)', () => {
    for (let i = 0; i < 360; i += 5) {
      const ph = (i * Math.PI) / 180;
      for (const side of [1, -1] as const) {
        const d = hipOf(side, 0, 0).distanceTo(anklePos(ph, side));
        expect(d).toBeLessThan(THIGH + SHIN - 0.005);
      }
    }
  });
  it('tucked and standing with level cranks: pedals are reachable', () => {
    for (const [stand, tuck] of [[0, 1], [1, 0]] as const) {
      for (const ph of [Math.PI / 2, (3 * Math.PI) / 2]) for (const side of [1, -1] as const) {
        expect(hipOf(side, stand, tuck).distanceTo(anklePos(ph, side))).toBeLessThan(THIGH + SHIN);
      }
    }
  });
  it('the hands reach the grips in every posture', () => {
    for (const [stand, tuck] of [[0, 0], [1, 0], [0, 1]] as const) {
      const sh = shoulderCenter(hipPos(stand, tuck), torsoAngle(stand, tuck));
      const grip = HEAD_BOT.clone().add(GRIP_LOCAL);
      const shoulder = sh.clone().add(V(SHOULDER_X, 0, 0));
      expect(shoulder.distanceTo(grip)).toBeLessThan(UPPER_ARM + FOREARM);
    }
  });
  it('the cranks turn about the bottom bracket and pedals stay one crank-length away', () => {
    const p = anklePos(1.2, 1);
    expect(Math.hypot(p.y - ANK(), p.z - 0.04 - BB.z)).toBeCloseTo(CRANK, 5);
  });
  it('pedals slower than speed would suggest at the top end', () => {
    expect(cadence(4)).toBeLessThan(cadence(12));
    expect(cadence(40)).toBe(1.7);
  });
});
function ANK(): number { return BB.y + 0.08; }

describe('first-person arms', () => {
  it('forearms always reach the grips (no gap at the glove) with room to spare', async () => {
    const { fpvArm, FPV_UPPER, FPV_FORE } = await import('../src/fpv');
    for (const side of [-1, 1]) for (let steer = -1; steer <= 1; steer += 0.25) for (const sway of [-1, 0, 1]) {
      const a = fpvArm(side, steer, sway);
      expect(a.end.distanceTo(a.target)).toBeLessThan(1e-3);
      const d = a.root.distanceTo(a.target);
      expect(d).toBeLessThan((FPV_UPPER + FPV_FORE) * 0.95);
      expect(d).toBeGreaterThan((FPV_UPPER + FPV_FORE) * 0.6);
      // elbow bends outward and down
      expect(a.joint.x * side).toBeGreaterThan(a.target.x * side);
    }
  });
});
