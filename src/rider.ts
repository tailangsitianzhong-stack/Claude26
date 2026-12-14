import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { twoBoneIK } from './ik';
import {
  anklePos, BB, cadence, FOREARM, FRONT_HUB_LOCAL, GRIP_LOCAL, HEAD_BOT, hipPos, HIP_X, REAR_HUB, SHIN, shoulderCenter,
  SHOULDER_X, THIGH, torsoAngle, UPPER_ARM, WHEEL_R, CRANK, PEDAL_X,
} from './riderpose';

export interface RiderPose {
  speed: number;       // m/s
  lean: number;        // -1..1 (rider's steering lean)
  airborne: boolean;
  alive: boolean;
}

const Y = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const TWO_PI = Math.PI * 2;

// ---------- shared geometry (built once) ----------
function paint(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex), n = g.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 5);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, _a.subVectors(b, a).normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return paint(g, hex);
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

const WHITE = 0xffffff, DARK = 0x2a2d33, GREY = 0x9aa0a8;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function buildShared() {
  // frame: painted in the rider's colour (vertex colour white => material tint), accessories dark
  const frame = mergeGeometries([
    tube(BB, V(0, 0.84, 0.20), 0.022, WHITE),                    // seat tube
    tube(V(0, 0.84, 0.20), V(0, 0.87, -0.39), 0.02, WHITE),      // top tube
    tube(BB, V(0, 0.79, -0.40), 0.026, WHITE),                   // down tube
    tube(V(0, 0.79, -0.40), V(0, 0.90, -0.40), 0.03, WHITE),     // head tube
    tube(V(0.055, 0.30, 0.10), V(0.04, REAR_HUB.y, REAR_HUB.z), 0.014, WHITE),
    tube(V(-0.055, 0.30, 0.10), V(-0.04, REAR_HUB.y, REAR_HUB.z), 0.014, WHITE),
    tube(V(0.02, 0.83, 0.20), V(0.04, REAR_HUB.y, REAR_HUB.z), 0.012, WHITE),
    tube(V(-0.02, 0.83, 0.20), V(-0.04, REAR_HUB.y, REAR_HUB.z), 0.012, WHITE),
    tube(V(0, 0.84, 0.20), V(0, 0.96, 0.21), 0.014, DARK),       // seat post
    box(0.11, 0.04, 0.27, 0, 0.985, 0.2, DARK),                  // saddle
  ])!;
  // steering assembly, origin at the head tube bottom
  const fork = mergeGeometries([
    tube(V(0.03, 0, 0), V(0.03, FRONT_HUB_LOCAL.y, FRONT_HUB_LOCAL.z), 0.013, DARK),
    tube(V(-0.03, 0, 0), V(-0.03, FRONT_HUB_LOCAL.y, FRONT_HUB_LOCAL.z), 0.013, DARK),
    tube(V(0, 0.02, 0.0), V(0, GRIP_LOCAL.y - 0.01, GRIP_LOCAL.z + 0.03), 0.017, DARK),             // stem
    tube(V(-GRIP_LOCAL.x, GRIP_LOCAL.y, GRIP_LOCAL.z + 0.03), V(GRIP_LOCAL.x, GRIP_LOCAL.y, GRIP_LOCAL.z + 0.03), 0.014, DARK), // bar
    tube(V(GRIP_LOCAL.x, GRIP_LOCAL.y, GRIP_LOCAL.z + 0.03), V(GRIP_LOCAL.x, GRIP_LOCAL.y, GRIP_LOCAL.z - 0.05), 0.017, GREY),   // hoods
    tube(V(-GRIP_LOCAL.x, GRIP_LOCAL.y, GRIP_LOCAL.z + 0.03), V(-GRIP_LOCAL.x, GRIP_LOCAL.y, GRIP_LOCAL.z - 0.05), 0.017, GREY),
  ])!;
  const spokes = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 6).rotateZ(Math.PI / 2), GREY),
    ...[0, 1, 2, 3].map((i) => paint(new THREE.BoxGeometry(0.008, WHEEL_R * 2 - 0.04, 0.012).rotateX((i * Math.PI) / 4), 0xd9dde2)),
  ])!;
  const crank = mergeGeometries([
    box(0.025, CRANK, 0.025, PEDAL_X - 0.035, CRANK / 2, 0, GREY),
    box(0.025, CRANK, 0.025, -(PEDAL_X - 0.035), -CRANK / 2, 0, GREY),
    paint(new THREE.CylinderGeometry(0.085, 0.085, 0.012, 8).rotateZ(Math.PI / 2).translate(0.045, 0, 0), 0x666b73),
  ])!;
  const limb = (rA: number, rB: number) => new THREE.CylinderGeometry(rB, rA, 1, 6);
  return {
    frame, fork, spokes, crank,
    tire: new THREE.TorusGeometry(WHEEL_R - 0.02, 0.025, 4, 18).rotateY(Math.PI / 2),
    pedal: new THREE.BoxGeometry(0.07, 0.02, 0.1),
    shoe: new THREE.BoxGeometry(0.09, 0.07, 0.27).translate(0, 0, -0.05),
    thigh: limb(0.075, 0.058), shin: limb(0.052, 0.04),
    upperArm: limb(0.048, 0.04), forearm: limb(0.04, 0.032),
    torso: new THREE.CylinderGeometry(0.15, 0.115, 1, 6),
    hips: new THREE.BoxGeometry(0.27, 0.16, 0.2),
    head: new THREE.IcosahedronGeometry(0.105, 0),
    helmet: new THREE.IcosahedronGeometry(0.145, 0).scale(1, 0.78, 1.18),
    glove: new THREE.BoxGeometry(0.075, 0.06, 0.1),
  };
}
let shared: ReturnType<typeof buildShared> | null = null;
const S = () => (shared ??= buildShared());

const skinMat = new THREE.MeshLambertMaterial({ color: 0xf0c4a0, flatShading: true });
const shortsMat = new THREE.MeshLambertMaterial({ color: 0x23262e, flatShading: true });
const shoeMat = new THREE.MeshLambertMaterial({ color: 0xf2f2f2, flatShading: true });
const darkMat = new THREE.MeshLambertMaterial({ color: 0x1d1f24, flatShading: true });
const tireMat = new THREE.MeshLambertMaterial({ color: 0x1a1b1e, flatShading: true });
const spokeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

/** Orient a unit-height cylinder so it spans a -> b. */
export function setLimb(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  _b.subVectors(b, a);
  const len = _b.length() || 1e-6;
  m.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  m.quaternion.setFromUnitVectors(Y, _b.divideScalar(len));
  m.scale.y = len;
}

/** A low-poly rider on a bike: pedalling legs, hands on the bars, posture that follows speed and lean. */
export class RiderModel {
  readonly group = new THREE.Group();
  private mats: THREE.Material[] = [];
  private rearWheel = new THREE.Group();
  private front = new THREE.Group();
  private frontWheel = new THREE.Group();
  private crankG = new THREE.Group();
  private pedals: THREE.Mesh[] = [];
  private shoes: THREE.Mesh[] = [];
  private gloves: THREE.Mesh[] = [];
  private thighs: THREE.Mesh[] = []; private shins: THREE.Mesh[] = [];
  private uArms: THREE.Mesh[] = []; private fArms: THREE.Mesh[] = [];
  private torso: THREE.Mesh; private hips: THREE.Mesh; private head: THREE.Mesh; private helmet: THREE.Mesh;
  // animation state
  private phase = 0; private stand = 0; private tuck = 0; private steerA = 0; private spin = 0;

  constructor(hue: number) {
    const sh = S();
    const jersey = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL(hue, 0.8, 0.5), flatShading: true });
    const frameMat = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL((hue + 0.5) % 1, 0.7, 0.5), vertexColors: true, flatShading: true });
    const helmetMat = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL((hue + 0.12) % 1, 0.7, 0.62), flatShading: true });
    this.mats.push(jersey, frameMat, helmetMat);
    const g = this.group;
    g.rotation.order = 'YXZ';

    g.add(new THREE.Mesh(sh.frame, frameMat));
    // wheels
    const wheel = (parent: THREE.Group) => { parent.add(new THREE.Mesh(sh.tire, tireMat), new THREE.Mesh(sh.spokes, spokeMat)); };
    wheel(this.rearWheel); this.rearWheel.position.copy(REAR_HUB); g.add(this.rearWheel);
    this.front.position.copy(HEAD_BOT);
    this.front.add(new THREE.Mesh(sh.fork, spokeMat));
    wheel(this.frontWheel); this.frontWheel.position.copy(FRONT_HUB_LOCAL); this.front.add(this.frontWheel);
    g.add(this.front);
    this.crankG.position.copy(BB); this.crankG.add(new THREE.Mesh(sh.crank, spokeMat)); g.add(this.crankG);

    for (let i = 0; i < 2; i++) {
      const pedal = new THREE.Mesh(sh.pedal, darkMat), shoe = new THREE.Mesh(sh.shoe, shoeMat);
      const thigh = new THREE.Mesh(sh.thigh, shortsMat), shin = new THREE.Mesh(sh.shin, skinMat);
      const ua = new THREE.Mesh(sh.upperArm, jersey), fa = new THREE.Mesh(sh.forearm, skinMat);
      const glove = new THREE.Mesh(sh.glove, darkMat);
      g.add(pedal, shoe, thigh, shin, ua, fa, glove);
      this.pedals.push(pedal); this.shoes.push(shoe); this.thighs.push(thigh); this.shins.push(shin);
      this.uArms.push(ua); this.fArms.push(fa); this.gloves.push(glove);
    }
    this.torso = new THREE.Mesh(sh.torso, jersey); this.torso.scale.x = 1.15;
    this.hips = new THREE.Mesh(sh.hips, shortsMat);
    this.head = new THREE.Mesh(sh.head, skinMat);
    this.helmet = new THREE.Mesh(sh.helmet, helmetMat);
    g.add(this.torso, this.hips, this.head, this.helmet);
    this.update(0, { speed: 0, lean: 0, airborne: false, alive: true });
  }

  /** Far away riders skip the small parts (hands, shoes, pedals, forearms): fewer draw calls with six riders. */
  setDetail(high: boolean): void {
    for (const m of [...this.pedals, ...this.shoes, ...this.gloves, ...this.fArms, this.hips, this.head]) m.visible = high;
  }

  /** Current crank angle (rad), used by the first-person view to sway the hands. */
  get crankPhase(): number { return this.phase; }
  /** Whether the legs are turning the cranks right now (sound: chain vs freehub). */
  pedalling = false;

  update(dt: number, p: RiderPose): void {
    const grounded = !p.airborne;
    const fast = p.speed > 13.5;
    // posture targets: seated pedalling < 13.5 m/s, tucked above, standing in the air
    const k = Math.min(1, dt * 5);
    const standT = p.alive && p.airborne ? 1 : 0;
    const tuckT = p.alive && grounded && fast ? 1 : 0;
    this.stand += (standT - this.stand) * k;
    this.tuck += (tuckT - this.tuck) * k;

    // cranks: pedal when slow and grounded, otherwise ease to level and coast
    const pedalling = p.alive && grounded && !fast && p.speed > 0.3;
    this.pedalling = pedalling;
    if (pedalling) this.phase += cadence(p.speed) * TWO_PI * dt;
    else if (p.alive) {
      const target = Math.PI / 2 + Math.round((this.phase - Math.PI / 2) / Math.PI) * Math.PI;
      this.phase += (target - this.phase) * Math.min(1, dt * 4);
    }
    this.phase %= TWO_PI * 4;
    this.crankG.rotation.x = -this.phase;

    // wheels
    this.spin -= (p.speed / WHEEL_R) * dt;
    this.spin %= TWO_PI;
    this.rearWheel.rotation.x = this.spin; this.frontWheel.rotation.x = this.spin;

    // steering follows the lean
    this.steerA += (p.lean * 0.3 - this.steerA) * Math.min(1, dt * 10);
    this.front.rotation.y = -this.steerA;

    // body
    const hip = hipPos(this.stand, this.tuck);
    let phi = torsoAngle(this.stand, this.tuck);
    if (!p.alive) phi = 1.45;
    const shC = shoulderCenter(hip, phi);
    setLimb(this.torso, hip, shC);
    this.torso.scale.set(1.15, this.torso.scale.y, 0.78);
    this.hips.position.set(0, hip.y - 0.01, hip.z + 0.01);
    this.head.position.set(0, shC.y + 0.15, shC.z - 0.09 - (p.alive ? 0 : 0.05));
    this.helmet.position.set(0, this.head.position.y + 0.04, this.head.position.z + 0.015);
    this.helmet.rotation.x = 0.0;

    const joint = new THREE.Vector3(), end = new THREE.Vector3(), root = new THREE.Vector3(), tgt = new THREE.Vector3(), pole = new THREE.Vector3();
    const dead = !p.alive;
    for (let i = 0; i < 2; i++) {
      const side = (i === 0 ? 1 : -1) as 1 | -1;
      // legs
      root.set(side * HIP_X, hip.y, hip.z);
      anklePos(this.phase, side, tgt);
      if (dead) tgt.set(side * 0.2, 0.5 + 0.2 * side, 0.3 - 0.3 * side);
      twoBoneIK(root, tgt, THIGH, SHIN, pole.set(side * 0.15, 0.2, -1), joint, end);
      setLimb(this.thighs[i], root, joint); setLimb(this.shins[i], joint, end);
      const pd = anklePos(this.phase, side).sub(new THREE.Vector3(0, 0.08, 0.04));
      this.pedals[i].position.copy(pd);
      this.shoes[i].position.set(end.x, end.y - 0.055, end.z + 0.0);
      this.shoes[i].rotation.x = dead ? 0.6 : 0.12;
      // arms
      root.set(side * SHOULDER_X, shC.y, shC.z);
      _a.copy(GRIP_LOCAL); _a.x *= side; _a.applyAxisAngle(Y, -this.steerA);
      tgt.copy(HEAD_BOT).add(_a);
      if (dead) tgt.set(side * 0.4, shC.y - 0.35, shC.z - 0.2);
      twoBoneIK(root, tgt, UPPER_ARM, FOREARM, pole.set(side * 0.7, -1, 0.3), joint, end);
      setLimb(this.uArms[i], root, joint); setLimb(this.fArms[i], joint, end);
      this.gloves[i].position.copy(end);
      this.gloves[i].rotation.y = -this.steerA;
    }
  }

  dispose(): void { for (const m of this.mats) m.dispose(); }
}
