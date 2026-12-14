import * as THREE from 'three';
import { Course } from './course';
import { FLAG_AIR, FLAG_ALIVE, RiderState } from '../shared/protocol';
import { Peer, sampleSnaps } from './net';
import { RiderModel } from './rider';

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

interface Ghost { model: RiderModel; name: string; tag: THREE.Sprite; st: RiderState | null }

/** What the audio needs to know about a nearby rider (position in world/render space). */
export interface Audible { id: string; pos: THREE.Vector3; v: number; pedalling: boolean; grounded: boolean; alive: boolean; dist: number }

/** Renders every remote rider from interpolated road-coordinate snapshots. */
export class Ghosts {
  readonly group = new THREE.Group();
  private riders = new Map<string, Ghost>();
  private lastNow = 0;

  private drop(g: Ghost): void {
    this.group.remove(g.model.group);
    g.model.dispose();
    g.tag.material.map?.dispose(); g.tag.material.dispose();
  }

  update(peers: Map<string, Peer>, course: Course, origin: THREE.Vector3, now: number, cam: THREE.Vector3): void {
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    for (const [id, r] of this.riders) {
      if (!peers.has(id)) { this.drop(r); this.riders.delete(id); }
    }
    for (const peer of peers.values()) {
      const st = sampleSnaps(peer.snaps, now);
      let r = this.riders.get(peer.id);
      if (r && r.name !== peer.name) { this.drop(r); this.riders.delete(peer.id); r = undefined; } // name arrived late
      if (!r) {
        const model = new RiderModel(hueOf(peer.id));
        const tag = label(peer.name);
        model.group.add(tag);
        r = { model, name: peer.name, tag, st: null };
        this.riders.set(peer.id, r);
        this.group.add(model.group);
      }
      r.model.group.visible = !!st;
      r.st = st;
      if (!st) continue;
      place(r.model.group, st, course, origin);
      const dist = r.model.group.position.distanceTo(cam);
      r.model.group.visible = dist < 280;                 // beyond the fog: don't draw at all
      r.model.setDetail(dist < 45);
      if (dist >= 280) continue;
      r.model.update(dt, { speed: st[5], lean: st[4], airborne: (st[6] & FLAG_AIR) !== 0, alive: (st[6] & FLAG_ALIVE) !== 0 });
    }
  }

  get count(): number { return this.riders.size; }

  /** Up to n riders within maxDist of the camera, nearest first. */
  audible(cam: THREE.Vector3, n = 3, maxDist = 40): Audible[] {
    const out: Audible[] = [];
    for (const [id, r] of this.riders) {
      if (!r.st || !r.model.group.visible) continue;
      const dist = r.model.group.position.distanceTo(cam);
      if (dist > maxDist) continue;
      out.push({ id, pos: r.model.group.position, v: r.st[5], pedalling: r.model.pedalling, grounded: (r.st[6] & FLAG_AIR) === 0, alive: (r.st[6] & FLAG_ALIVE) !== 0, dist });
    }
    return out.sort((a, b) => a.dist - b.dist).slice(0, n);
  }

  clear(): void {
    for (const r of this.riders.values()) this.drop(r);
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
