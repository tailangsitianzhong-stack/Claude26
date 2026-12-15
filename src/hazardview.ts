import * as THREE from 'three';
import { Course, ROAD_HALF } from './course';
import { Hazards, TREE, CAR, BOULDER, boulderDuration } from './hazards';

const matBark = new THREE.MeshLambertMaterial({ color: 0x5e3f28, flatShading: true });
const matNeedles = new THREE.MeshLambertMaterial({ color: 0x2f5d33, flatShading: true });
const matNeedlesDark = new THREE.MeshLambertMaterial({ color: 0x25492a, flatShading: true });
const matGlass = new THREE.MeshLambertMaterial({ color: 0x1c2833, flatShading: true });
const matTyre = new THREE.MeshLambertMaterial({ color: 0x15171a, flatShading: true });
const matLamp = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
const matRear = new THREE.MeshBasicMaterial({ color: 0xff3020 });
const matBoulder = new THREE.MeshLambertMaterial({ color: 0x827a6f, flatShading: true });
const boulderGeo = new THREE.IcosahedronGeometry(1, 1);
const CAR_COLORS = [0xd93a32, 0xf1f1ee, 0x2f6fd6, 0xf2c230, 0x2a2d33, 0x3d9a5a];

/** Glow sprite for headlights (drawn additive, no light sources needed). */
function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,250,225,1)'); gr.addColorStop(0.25, 'rgba(255,240,200,0.6)'); gr.addColorStop(1, 'rgba(255,230,180,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
let glowTex: THREE.Texture | null = null;

/** A tall roadside conifer that pivots at its base (local +y up, falls along local -x). */
function makeTree(len: number): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.3, len, 6).translate(0, len / 2, 0), matBark);
  g.add(trunk);
  const c0 = len * TREE.crownFrom;
  for (let i = 0; i < 3; i++) {
    const h = (len - c0) * 0.55, y = c0 + i * (len - c0) * 0.25;
    const r = TREE.crownR * (1.25 - i * 0.28);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6).translate(0, y + h / 2, 0), i % 2 ? matNeedlesDark : matNeedles);
    g.add(cone);
  }
  return g;
}

/** A small low-poly hatchback; front is local -z. */
function makeCar(color: number): THREE.Group {
  const g = new THREE.Group();
  const paint = new THREE.MeshLambertMaterial({ color, flatShading: true });
  const W = CAR.halfW * 2, L = CAR.halfLen * 2;
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, 0.62, L), paint); body.position.y = 0.58;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(W * 0.86, 0.55, L * 0.52), paint); cabin.position.set(0, 1.15, 0.25);
  const glassF = new THREE.Mesh(new THREE.BoxGeometry(W * 0.8, 0.46, 0.05), matGlass); glassF.position.set(0, 1.15, 0.25 - L * 0.26 - 0.01);
  const glassS = new THREE.Mesh(new THREE.BoxGeometry(W * 0.88, 0.4, L * 0.42), matGlass); glassS.position.set(0, 1.17, 0.3);
  g.add(body, cabin, glassF, glassS);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 8).rotateZ(Math.PI / 2), matTyre);
    w.position.set(sx * (W / 2 - 0.08), 0.32, sz * (L / 2 - 0.7));
    g.add(w);
  }
  if (!glowTex) glowTex = glowTexture();
  for (const sx of [-1, 1]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.04), matLamp); lamp.position.set(sx * 0.6, 0.7, -L / 2 - 0.01);
    const rear = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.04), matRear); rear.position.set(sx * 0.62, 0.72, L / 2 + 0.01);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    glow.scale.set(1.3, 1.3, 1); glow.position.set(sx * 0.6, 0.7, -L / 2 - 0.15);
    g.add(lamp, rear, glow);
  }
  return g;
}

/** A rough boulder (unit radius; the spin pivot is its centre). */
function makeBoulder(radius: number): THREE.Group {
  const g = new THREE.Group();
  const rock = new THREE.Mesh(boulderGeo, matBoulder);
  rock.scale.set(radius * 1.04, radius * 0.96, radius);
  g.add(rock);
  return g;
}

/** Draws the moving hazards near the rider. */
export class HazardView {
  readonly group = new THREE.Group();
  private trees = new Map<number, THREE.Group>();
  private cars = new Map<number, THREE.Group>();
  private boulders = new Map<number, THREE.Group>();

  update(hz: Hazards, course: Course, origin: THREE.Vector3, riderS: number, now: number): void {
    // trees
    const seen = new Set<number>();
    for (const t of hz.treesNear(riderS - 60, riderS + 320)) {
      seen.add(t.f.s);
      let m = this.trees.get(t.f.s);
      if (!m) { m = makeTree(t.f.len); this.trees.set(t.f.s, m); this.group.add(m); }
      const side = Math.sign(t.f.d0);
      const c = course.sample(t.f.s);
      m.position.set(c.x + Math.cos(c.psi) * t.f.d0 - origin.x, course.groundY(t.f.s, t.f.d0) - 0.1 - origin.y, c.z + Math.sin(c.psi) * t.f.d0 - origin.z);
      m.rotation.order = 'YXZ';
      m.rotation.y = -c.psi;
      // a slight lean toward the road gives it away; then it shakes, then it goes
      let a = Math.max(t.angle, 0.07);
      if (t.t >= 0 && t.t < TREE.warn) a += Math.sin(now * 0.045) * 0.035 * (t.t / TREE.warn);
      if (t.t >= TREE.warn + TREE.fall && t.t < TREE.warn + TREE.fall + 0.35) a -= Math.sin((t.t - TREE.warn - TREE.fall) / 0.35 * Math.PI) * 0.05; // small bounce
      m.rotation.z = side * a;
    }
    for (const [k, m] of this.trees) if (!seen.has(k)) { this.group.remove(m); this.dispose(m); this.trees.delete(k); }

    // boulders: waiting beside the road, then rolling across it
    const rocks = new Set<number>();
    for (const b of hz.bouldersNear(riderS - 60, riderS + 320)) {
      if (b.t > boulderDuration()) continue; // gone
      rocks.add(b.f.s);
      let m = this.boulders.get(b.f.s);
      if (!m) { m = makeBoulder(b.f.len); this.boulders.set(b.f.s, m); this.group.add(m); }
      const c = course.sample(b.f.s), R = b.f.len;
      const x0 = -(b.f.d1 >= 0 ? 1 : -1) * (ROAD_HALF + BOULDER.startOff);
      const hop = b.t > 0 ? Math.abs(Math.sin(b.x * 1.7)) * 0.07 : 0; // small bounces as it rolls
      m.position.set(c.x + Math.cos(c.psi) * b.x - origin.x, course.groundY(b.f.s, b.x) + R * 0.85 + hop - origin.y, c.z + Math.sin(c.psi) * b.x - origin.z);
      m.rotation.order = 'YXZ';
      m.rotation.y = -c.psi;
      m.rotation.z = -(b.x - x0) / R + 0.6;                           // rolling: turns with the distance covered
    }
    for (const [k, m] of this.boulders) if (!rocks.has(k)) { this.group.remove(m); this.dispose(m); this.boulders.delete(k); }

    // cars
    const live = new Set<number>();
    for (const car of hz.cars) {
      live.add(car.id);
      let m = this.cars.get(car.id);
      if (!m) { m = makeCar(CAR_COLORS[car.id % CAR_COLORS.length]); this.cars.set(car.id, m); this.group.add(m); }
      const c = course.sample(car.s);
      const y = (s: number) => course.sample(s).y + Math.max(0, course.featureHeight(s, car.d));
      m.position.set(c.x + Math.cos(c.psi) * car.d - origin.x, y(car.s) - origin.y, c.z + Math.sin(c.psi) * car.d - origin.z);
      m.rotation.order = 'YXZ';
      m.rotation.y = -c.psi + Math.PI;                      // facing back up the road, toward the rider
      m.rotation.x = Math.atan2(y(car.s - 1.5) - y(car.s + 1.5), 3); // nose up the hill
      m.rotation.z = 0;
    }
    for (const [k, m] of this.cars) if (!live.has(k)) { this.group.remove(m); this.dispose(m); this.cars.delete(k); }
  }

  private dispose(m: THREE.Object3D): void {
    m.traverse((o) => {
      if (o instanceof THREE.Mesh) { if (o.geometry !== boulderGeo) o.geometry.dispose(); if (!([matBark, matNeedles, matNeedlesDark, matGlass, matTyre, matLamp, matRear, matBoulder] as THREE.Material[]).includes(o.material)) (o.material as THREE.Material).dispose(); }
      if (o instanceof THREE.Sprite) o.material.dispose();
    });
  }

  clear(): void { for (const m of [...this.trees.values(), ...this.cars.values(), ...this.boulders.values()]) { this.group.remove(m); this.dispose(m); } this.trees.clear(); this.cars.clear(); this.boulders.clear(); }
}
