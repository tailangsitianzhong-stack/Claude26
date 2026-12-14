import * as THREE from 'three';
import { setLimb } from './rider';
import { twoBoneIK } from './ik';

const Y = new THREE.Vector3(0, 1, 0);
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
    b.position.set(0, -0.47, -0.78);
    this.group.add(b);
  }

  /** `steer` = lean (-1..1). `sway` adds a little vertical hand motion while pedalling. */
  update(steer: number, sway: number, alive: boolean): void {
    this.group.visible = alive;
    const b = this.bars;
    b.rotation.y = -steer * 0.25;
    b.position.y = -0.47 + sway * 0.006;
    const root = new THREE.Vector3(), tgt = new THREE.Vector3(), joint = new THREE.Vector3(), end = new THREE.Vector3(), pole = new THREE.Vector3();
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      // wrist position in camera space
      tgt.set(side * 0.17, 0.012, 0.07).applyAxisAngle(Y, b.rotation.y).add(b.position);
      root.set(side * 0.34, -0.95, 0.55); // shoulder: well below and behind the camera
      twoBoneIK(root, tgt, 0.8, 0.5, pole.set(side * 0.8, -0.4, 0.4), joint, end);
      setLimb(this.uppers[i], root, joint);
      setLimb(this.forearms[i], joint, end);
    }
  }
}
