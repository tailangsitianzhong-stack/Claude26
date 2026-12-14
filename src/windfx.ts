import * as THREE from 'three';

/** 0 below ~40 km/h, 1 from ~95 km/h. */
export function windAmount(v: number): number {
  const t = Math.max(0, Math.min(1, (v - 11) / (26 - 11)));
  return t * t * (3 - 2 * t);
}

const N = 110;
const FAR = -70, NEAR = -1.5;

/**
 * Wind streaks rushing past the rider (in camera space). Each streak is a thin quad aligned with the
 * view axis, bright at the front and fading to nothing at the tail; additive, so it reads as air, not paint.
 * Kept away from the centre of the screen so the road stays clear.
 */
export class WindFx {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private col: Float32Array;
  private s: { a: number; r: number; z: number; len: number; w: number; b: number }[] = [];

  constructor() {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * 4 * 3);
    this.col = new Float32Array(N * 4 * 3);
    const idx: number[] = [];
    for (let i = 0; i < N; i++) {
      const o = i * 4;
      idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
      this.s.push(this.spawn({ a: 0, r: 0, z: 0, len: 0, w: 0, b: 0 }, FAR + Math.random() * (NEAR - FAR)));
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  private spawn(st: WindFx['s'][number], z: number) {
    // around the view axis, more to the sides and above than below (bars and road are down there)
    let a = Math.random() * Math.PI * 2;
    if (Math.sin(a) < -0.3 && Math.random() < 0.6) a = -a;
    st.a = a;
    st.r = 1.1 + Math.pow(Math.random(), 0.7) * 3.6;
    st.z = z;
    st.len = 0.6 + Math.random() * 1.2;
    st.w = 0.008 + Math.random() * 0.012;
    st.b = 0.5 + Math.random() * 0.5;
    return st;
  }

  /** v: speed (m/s). heading rate (rad/s) bends the streaks a little in turns. */
  update(dt: number, v: number, turn: number, enabled: boolean): void {
    const k = enabled ? windAmount(v) : 0;
    this.mesh.visible = k > 0.01;
    if (!this.mesh.visible) return;
    const p = this.pos, c = this.col;
    const stretch = v * 0.075;       // motion-blur length at this speed
    const drift = -turn * 1.5;       // in a right turn the air slides to the left
    for (let i = 0; i < N; i++) {
      const st = this.s[i];
      st.z += v * dt * 1.15;
      st.a += drift * dt / st.r * 0.5;
      if (st.z > NEAR) this.spawn(st, FAR + Math.random() * 20);
      const x = Math.cos(st.a) * st.r, y = Math.sin(st.a) * st.r * 0.8 + 0.2;
      // quad: head at z, tail at z - len (further away), width along the tangent
      const tx = -Math.sin(st.a) * st.w, ty = Math.cos(st.a) * st.w;
      const z0 = st.z, z1 = st.z - Math.min(st.len * stretch, 2 + -st.z * 0.6);
      const o = i * 12;
      p[o] = x - tx; p[o + 1] = y - ty; p[o + 2] = z0;
      p[o + 3] = x + tx; p[o + 4] = y + ty; p[o + 5] = z0;
      p[o + 6] = x - tx; p[o + 7] = y - ty; p[o + 8] = z1;
      p[o + 9] = x + tx; p[o + 10] = y + ty; p[o + 11] = z1;
      // fade in from the distance and out right at the lens
      const fadeIn = Math.min(1, Math.max(0, (st.z - FAR - 15) / 20)), fadeOut = Math.min(1, (NEAR - st.z) / 7);
      const a = k * st.b * fadeIn * fadeOut * 0.6;
      for (let j = 0; j < 2; j++) { c[o + j * 3] = a * 0.9; c[o + j * 3 + 1] = a * 0.95; c[o + j * 3 + 2] = a; }
      for (let j = 2; j < 4; j++) { c[o + j * 3] = 0; c[o + j * 3 + 1] = 0; c[o + j * 3 + 2] = 0; }
    }
    (this.mesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.mesh.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
}
