import * as THREE from 'three';
import { Course, ROAD_HALF, STEP } from './course';
import { mulberry32, valueNoise } from './rng';

const CHUNK_LEN = 48;                       // m
const ROWS = CHUNK_LEN / STEP;              // rows per chunk
const COLS = [-36, -24, -15, -9, -5, -ROAD_HALF, ROAD_HALF, 5, 9, 15, 24, 36]; // lateral vertex columns
const AHEAD = 6;                            // chunks kept in front of the rider
const BEHIND = 1;

interface Chunk { group: THREE.Group; geoms: THREE.BufferGeometry[]; meshes: THREE.InstancedMesh[] }

const treeCone = new THREE.ConeGeometry(1.5, 4.2, 5).translate(0, 3.6, 0);
const treeTrunk = new THREE.CylinderGeometry(0.22, 0.3, 1.6, 5).translate(0, 0.8, 0);
const matFoliage = new THREE.MeshLambertMaterial({ flatShading: true });
const matTrunk = new THREE.MeshLambertMaterial({ color: 0x5b4030, flatShading: true });
const matTerrain = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

/** Builds and recycles terrain / road / tree chunks around the rider. */
export class World {
  readonly group = new THREE.Group();
  private chunks = new Map<number, Chunk>();

  constructor(readonly course: Course) {}

  update(s: number): void {
    const cur = Math.floor(s / CHUNK_LEN);
    for (let i = Math.max(0, cur - BEHIND); i <= cur + AHEAD; i++) {
      if (!this.chunks.has(i)) this.chunks.set(i, this.buildChunk(i));
    }
    for (const [i, c] of this.chunks) {
      if (i < cur - BEHIND || i > cur + AHEAD + 2) {
        this.group.remove(c.group);
        c.geoms.forEach((g) => g.dispose());
        c.meshes.forEach((m) => m.dispose());
        this.chunks.delete(i);
      }
    }
  }

  private heightAt(row: number, d: number, base: number): number {
    return base + this.course.terrainOffset(row * STEP, d);
  }

  private buildChunk(idx: number): Chunk {
    const course = this.course;
    const s0 = idx * CHUNK_LEN;
    course.ensure(s0 + CHUNK_LEN + STEP * 3);
    const nC = COLS.length;
    // vertex grid
    const grid: THREE.Vector3[] = [];
    for (let r = 0; r <= ROWS; r++) {
      const s = s0 + r * STEP;
      const c = course.sample(s);
      const cos = Math.cos(c.psi), sin = Math.sin(c.psi);
      for (let k = 0; k < nC; k++) {
        const d = COLS[k];
        grid.push(new THREE.Vector3(c.x + cos * d, this.heightAt(s / STEP, d, c.y), c.z + sin * d));
      }
    }
    // non-indexed triangles with per-face colour => crisp low-poly look
    const pos: number[] = [], col: number[] = [];
    const color = new THREE.Color();
    const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, hex: THREE.Color) => {
      pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z); // counter-clockwise seen from above
      for (let i = 0; i < 3; i++) col.push(hex.r, hex.g, hex.b);
    };
    for (let r = 0; r < ROWS; r++) {
      const s = s0 + r * STEP;
      for (let k = 0; k < nC - 1; k++) {
        const mid = (COLS[k] + COLS[k + 1]) / 2;
        const a = Math.abs(mid);
        const n = valueNoise(s * 0.2 + k * 7, mid * 0.2, course.seed + 11);
        if (a < ROAD_HALF) color.setHex(Math.floor(s / 6) % 2 ? 0x6e6e78 : 0x64646e);
        else if (a < 5) color.setHex(0x9a8560);
        else if (a < 17) color.setHex(0x4f9a46).offsetHSL(0, 0, (n - 0.5) * 0.12);
        else color.setHex(0x7a7468).offsetHSL(0, 0, (n - 0.5) * 0.14);
        const i00 = r * nC + k, i01 = i00 + 1, i10 = i00 + nC, i11 = i10 + 1;
        const g = grid;
        const flip = ((r + k) & 1) === 0; // alternate diagonals for a faceted look
        if (flip) { push(g[i00], g[i10], g[i01], color); push(g[i01], g[i10], g[i11], color); }
        else { push(g[i00], g[i10], g[i11], color); push(g[i00], g[i11], g[i01], color); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, matTerrain);
    terrain.frustumCulled = false;

    // trees (instanced)
    const rng = mulberry32(course.seed * 7919 + idx * 104729);
    const n = 22;
    const cones = new THREE.InstancedMesh(treeCone, matFoliage, n);
    const trunks = new THREE.InstancedMesh(treeTrunk, matTrunk, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const tint = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const s = s0 + rng() * CHUNK_LEN;
      const side = rng() < 0.5 ? -1 : 1;
      const d = side * (8 + rng() * 22);
      const c = course.sample(s);
      p.set(c.x + Math.cos(c.psi) * d, c.y + course.terrainOffset(s, d) - 0.25, c.z + Math.sin(c.psi) * d);
      const k = 0.8 + rng() * 0.9;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28);
      sc.set(k, k * (0.9 + rng() * 0.5), k);
      m.compose(p, q, sc);
      cones.setMatrixAt(i, m);
      trunks.setMatrixAt(i, m);
      cones.setColorAt(i, tint.setHSL(0.33 + rng() * 0.05, 0.5, 0.2 + rng() * 0.1));
    }
    cones.instanceMatrix.needsUpdate = true;
    trunks.instanceMatrix.needsUpdate = true;
    if (cones.instanceColor) cones.instanceColor.needsUpdate = true;
    cones.frustumCulled = false;
    trunks.frustumCulled = false;

    const group = new THREE.Group();
    group.add(terrain, cones, trunks);
    this.group.add(group);
    return { group, geoms: [geo], meshes: [cones, trunks] };
  }
}
