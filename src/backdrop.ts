import * as THREE from 'three';
import { mulberry32 } from './rng';

export const FOG_COLOR = 0xc4def5;

/** Vertical sky gradient used as the scene background. */
export function makeSky(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#5fa6ee');
  grad.addColorStop(0.55, '#a9d2f6');
  grad.addColorStop(1, '#d6eaf8');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A jagged low-poly mountain ring that follows the camera (never fogged, so it reads as distant). */
export function makeMountains(seed: number): THREE.Mesh {
  const rng = mulberry32(seed ^ 0x5eed);
  const N = 22, R = 290;
  const pos: number[] = [], col: number[] = [];
  const base = new THREE.Color(0x8aa6c6), peak = new THREE.Color(0xdfe9f4), tmp = new THREE.Color();
  const heights: number[] = [];
  for (let i = 0; i < N; i++) heights.push(28 + rng() * 40 + (i % 3 === 0 ? 20 : 0));
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2, am = (a0 + a1) / 2;
    const h = heights[i];
    const bl = [Math.cos(a0) * R, -30, Math.sin(a0) * R];
    const br = [Math.cos(a1) * R, -30, Math.sin(a1) * R];
    const tp = [Math.cos(am) * (R - 12), h, Math.sin(am) * (R - 12)];
    pos.push(...bl, ...tp, ...br);
    const shade = 0.9 + rng() * 0.15;
    tmp.copy(base).multiplyScalar(shade); col.push(tmp.r, tmp.g, tmp.b);
    tmp.copy(base).lerp(peak, 0.6).multiplyScalar(shade); col.push(tmp.r, tmp.g, tmp.b);
    tmp.copy(base).multiplyScalar(shade); col.push(tmp.r, tmp.g, tmp.b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide, depthWrite: false }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

/** Finish arch: two posts and a chequered GOAL banner spanning the road (origin = road centre). */
export function makeGoalGate(): THREE.Group {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 64;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 32; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#fff'; g.fillRect(x * 16, y * 16, 16, 16); }
  g.fillStyle = '#ff7a2f'; g.fillRect(176, 6, 160, 52);
  g.fillStyle = '#fff'; g.font = 'bold 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('GOAL', 256, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const gate = new THREE.Group();
  gate.rotation.order = 'YXZ';
  const post = new THREE.BoxGeometry(0.3, 4.6, 0.3).translate(0, 2.3, 0);
  const postMat = new THREE.MeshLambertMaterial({ color: 0xff7a2f, flatShading: true });
  for (const x of [-5.6, 5.6]) { const p = new THREE.Mesh(post, postMat); p.position.x = x; gate.add(p); }
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 1.4), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  banner.position.y = 4.0;
  gate.add(banner);
  return gate;
}
