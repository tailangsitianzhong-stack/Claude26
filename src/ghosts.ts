import * as THREE from 'three';
import { Course } from './course';
import { FLAG_ALIVE, RiderState } from '../shared/protocol';
import { Peer, sampleSnaps } from './net';

const wheelGeo = new THREE.TorusGeometry(0.34, 0.05, 4, 10).rotateY(Math.PI / 2);
const frameGeo = new THREE.BoxGeometry(0.06, 0.06, 1.0);
const bodyGeo = new THREE.BoxGeometry(0.36, 0.62, 0.26);
const headGeo = new THREE.IcosahedronGeometry(0.16, 0);
const darkMat = new THREE.MeshLambertMaterial({ color: 0x222428, flatShading: true });
const skinMat = new THREE.MeshLambertMaterial({ color: 0xf1c7a1, flatShading: true });

export function hueOf(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (h % 360) / 360;
}

function label(name: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(0,0,0,.45)';
  g.beginPath(); g.roundRect(4, 8, 248, 48, 24); g.fill();
  g.fillStyle = '#fff'; g.font = 'bold 30px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name.slice(0, 12), 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  s.scale.set(1.6, 0.4, 1);
  s.position.y = 2.15;
  return s;
}

/** A low-poly rider on a bike, facing -z, origin at the contact point. */
function makeRider(id: string, name: string): THREE.Group {
  const g = new THREE.Group();
  g.rotation.order = 'YXZ';
  const shirt = new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL(hueOf(id), 0.75, 0.55), flatShading: true });
  const w1 = new THREE.Mesh(wheelGeo, darkMat); w1.position.set(0, 0.34, -0.52);
  const w2 = new THREE.Mesh(wheelGeo, darkMat); w2.position.set(0, 0.34, 0.52);
  const frame = new THREE.Mesh(frameGeo, shirt); frame.position.set(0, 0.62, 0);
  const body = new THREE.Mesh(bodyGeo, shirt); body.position.set(0, 1.1, 0.05); body.rotation.x = -0.5;
  const head = new THREE.Mesh(headGeo, skinMat); head.position.set(0, 1.5, -0.18);
  g.add(w1, w2, frame, body, head, label(name));
  return g;
}

/** Renders every remote rider from interpolated road-coordinate snapshots. */
export class Ghosts {
  readonly group = new THREE.Group();
  private riders = new Map<string, { mesh: THREE.Group; name: string }>();

  update(peers: Map<string, Peer>, course: Course, origin: THREE.Vector3, now: number): void {
    for (const [id, r] of this.riders) {
      if (!peers.has(id)) { this.group.remove(r.mesh); this.riders.delete(id); }
    }
    for (const peer of peers.values()) {
      const st = sampleSnaps(peer.snaps, now);
      let r = this.riders.get(peer.id);
      if (r && r.name !== peer.name) { this.group.remove(r.mesh); r = undefined; } // name arrived late
      if (!r) { r = { mesh: makeRider(peer.id, peer.name), name: peer.name }; this.riders.set(peer.id, r); this.group.add(r.mesh); }
      r.mesh.visible = !!st;
      if (st) place(r.mesh, st, course, origin);
    }
  }

  get count(): number { return this.riders.size; }

  clear(): void {
    for (const r of this.riders.values()) this.group.remove(r.mesh);
    this.riders.clear();
  }
}

function place(m: THREE.Group, p: RiderState, course: Course, origin: THREE.Vector3): void {
  const [s, d, h, yaw, lean, , flags] = p;
  const c = course.sample(s);
  const y = course.groundY(s, d) + h;
  m.position.set(c.x + Math.cos(c.psi) * d - origin.x, y - origin.y, c.z + Math.sin(c.psi) * d - origin.z);
  m.rotation.y = -(c.psi + yaw);
  m.rotation.z = flags & FLAG_ALIVE ? -lean * 0.35 : (lean < 0 ? 1.4 : -1.4);
}
