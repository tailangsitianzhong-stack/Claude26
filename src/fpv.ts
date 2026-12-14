import * as THREE from 'three';
import { setLimb } from './rider';
import { twoBoneIK } from './ik';

const Y = new THREE.Vector3(0, 1, 0);

/** Arm geometry in camera space. The shoulder must stay well within reach of the grips (checked by a test). */
export const FPV_UPPER = 0.62, FPV_FORE = 0.6;
const BAR_POS = new THREE.Vector3(0, -0.47, -0.78);
const _t = new THREE.Vector3();

/** Shoulder, elbow, wrist (reached) and wrist target for one arm. side: -1 left, 1 right. */
export function fpvArm(side: number, steer: number, sway: number, out = {
  root: new THREE.Vector3(), joint: new THREE.Vector3(), end: new THREE.Vector3(), target: new THREE.Vector3(),
}) {
  const yaw = -steer * 0.25;
  // wrist = back of the glove, on the grip
  out.target.set(side * 0.17, 0.012, 0.07).applyAxisAngle(Y, yaw).add(_t.copy(BAR_POS).setY(BAR_POS.y + sway * 0.006));
  out.root.set(side * 0.3, -0.8, 0.28); // shoulder: below and just behind the camera
  twoBoneIK(out.root, out.target, FPV_UPPER, FPV_FORE, _t.set(side * 0.8, -0.5, 0.2), out.joint, out.end);
  return out;
}
const dark = new THREE.MeshLambertMaterial({ color: 0x23262b, flatShading: true });
const grey = new THREE.MeshLambertMaterial({ color: 0x8c929a, flatShading: true });
const skin = new THREE.MeshLambertMaterial({ color: 0xf0c4a0, flatShading: true });
const glove = new THREE.MeshLambertMaterial({ color: 0x1d1f24, flatShading: true });
const grip = new THREE.MeshLambertMaterial({ color: 0xff7a2f, flatShading: true });

/**
 * What the rider sees of themselves: handlebar, gloved hands and forearms. The forearms are anchored just
 * below the screen edge, so they stretch and swing with the bars like real arms.
 */
export class FpvRig {
  readonly group = new THREE.Group();
  private bars = new THREE.Group();
  private hands: THREE.Group[] = [];
  private forearms: THREE.Mesh[] = [];
  private uppers: THREE.Mesh[] = [];
  private sleeves: THREE.MeshLambertMaterial;
  private arm = fpvArm(1, 0, 0);

  constructor(hue: number) {
    this.sleeves = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL(hue, 0.8, 0.5), flatShading: true });
    const b = this.bars;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.36, 6).rotateZ(Math.PI / 2), dark);
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.3), dark); stem.position.set(0, -0.01, 0.12);
    b.add(bar, stem);
    for (const side of [-1, 1]) {
      const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.13, 6).rotateX(Math.PI / 2), grey);
      hood.position.set(side * 0.17, 0.0, -0.05);
      b.add(hood);
      const hand = new THREE.Group();
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.06, 0.12), glove); palm.position.set(0, 0.03, 0);
      const knuckles = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.035, 0.05), glove); knuckles.position.set(0, 0.015, -0.07);
      const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.03, 0.07), glove); thumb.position.set(-side * 0.04, 0.045, -0.02);
      const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.015, 0.03), grip); cuff.position.set(0, 0.04, 0.065);
      hand.add(palm, knuckles, thumb, cuff);
      hand.position.set(side * 0.17, 0.012, 0.0);
      b.add(hand);
      this.hands.push(hand);
      const ua = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.05, 1, 6), this.sleeves);
      const fa = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.04, 1, 6), skin);
      this.uppers.push(ua); this.forearms.push(fa);
      this.group.add(ua, fa);
    }
    b.position.copy(BAR_POS);
    this.group.add(b);
  }

  /** `steer` = lean (-1..1). `sway` adds a little vertical hand motion while pedalling. */
  update(steer: number, sway: number, alive: boolean): void {
    this.group.visible = alive;
    const b = this.bars;
    b.rotation.y = -steer * 0.25;
    b.position.y = BAR_POS.y + sway * 0.006;
    for (let i = 0; i < 2; i++) {
      const a = fpvArm(i === 0 ? -1 : 1, steer, sway, this.arm);
      setLimb(this.uppers[i], a.root, a.joint);
      // end on the wrist target itself: the forearm always meets the glove
      setLimb(this.forearms[i], a.joint, a.target);
    }
  }
}
