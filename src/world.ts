import * as THREE from 'three';
import { Course, ROAD_HALF, STEP, CHUNK_LEN, ROWS, COLS, FEATURE_FULL, Kind } from './course';
import { mulberry32, valueNoise } from './rng';

const AHEAD = 6;                            // chunks kept in front of the rider
const BEHIND = 1;
const POLE_D = 5.4;                         // lateral position of roadside poles

interface Chunk { group: THREE.Group; base: THREE.Vector3; geoms: THREE.BufferGeometry[]; meshes: THREE.InstancedMesh[] }

const treeCone = new THREE.ConeGeometry(1.5, 4.2, 5).translate(0, 3.6, 0);
const treeTrunk = new THREE.CylinderGeometry(0.22, 0.3, 1.6, 5).translate(0, 0.8, 0);
const rockGeo = new THREE.IcosahedronGeometry(1, 0);
const poleGeo = new THREE.BoxGeometry(0.12, 1.0, 0.12).translate(0, 0.5, 0);
const matFoliage = new THREE.MeshLambertMaterial({ flatShading: true });
const matTrunk = new THREE.MeshLambertMaterial({ color: 0x5b4030, flatShading: true });
const matRock = new THREE.MeshLambertMaterial({ flatShading: true });
const matPole = new THREE.MeshLambertMaterial({ flatShading: true });
const logGeo = new THREE.CylinderGeometry(0.28, 0.28, 1, 7).rotateZ(Math.PI / 2); // axis along local x
const matLog = new THREE.MeshLambertMaterial({ color: 0x7a4f2b, flatShading: true });
const matObstacleRock = new THREE.MeshLambertMaterial({ color: 0x8a8478, flatShading: true });
const matTerrain = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

/**
 * Builds and recycles terrain / road / scenery chunks around the rider.
 * Geometry is stored relative to each chunk's base point, and chunks are positioned relative to a
 * moving `origin` ("floating origin"), so float32 precision never degrades however far you ride.
 */
export class World {
  readonly group = new THREE.Group();
  /** World-space point that maps to the scene origin. Updated whenever the rider enters a new chunk. */
  readonly origin = new THREE.Vector3();
  private chunks = new Map<number, Chunk>();
  private curChunk = -1;

  constructor(readonly course: Course) {}

  get chunkCount(): number { return this.chunks.size; }

  /** Free every chunk's GPU resources (used when a new run begins). */
  dispose(): void {
    for (const c of this.chunks.values()) {
      this.group.remove(c.group);
      c.geoms.forEach((g) => g.dispose());
      c.meshes.forEach((m) => m.dispose());
    }
    this.chunks.clear();
  }

  update(s: number): void {
    const cur = Math.floor(Math.max(0, s) / CHUNK_LEN);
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
    if (cur !== this.curChunk) {
      this.curChunk = cur;
      const b = this.chunks.get(cur)!.base;
      this.origin.copy(b);
      for (const c of this.chunks.values()) c.group.position.copy(c.base).sub(this.origin);
    }
  }

  /** Zone value in [0,1): low = open meadow, high = dense forest. Smoothly varies along the course. */
  private forestness(s: number): number {
    const n = valueNoise(s * 0.0045, 3.7, this.course.seed + 5);
    return Math.min(1, Math.max(0, (n - 0.25) * 1.8));
  }

  private buildChunk(idx: number): Chunk {
    const course = this.course;
    const s0 = idx * CHUNK_LEN;
    course.ensure(s0 + CHUNK_LEN + STEP * 3);
    const base = new THREE.Vector3();
    { const b = course.sample(s0); base.set(b.x, b.y, b.z); }
    const nC = COLS.length;
    const info = course.chunkInfo(idx);

    // vertex grid (relative to the chunk base)
    const grid: THREE.Vector3[] = [];
    for (let r = 0; r <= ROWS; r++) {
      const s = s0 + r * STEP;
      const c = course.sample(s);
      const cos = Math.cos(c.psi), sin = Math.sin(c.psi);
      for (let k = 0; k < nC; k++) {
        const d = COLS[k];
        grid.push(new THREE.Vector3(c.x + cos * d - base.x, c.y + course.terrainOffset(s, d) + (Math.abs(d) <= FEATURE_FULL ? info.rowH[r] : 0) - base.y, c.z + sin * d - base.z));
      }
    }

    // flat-coloured triangles => crisp low-poly look
    const pos: number[] = [], col: number[] = [];
    const color = new THREE.Color();
    const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, hex: THREE.Color) => {
      pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z); // counter-clockwise seen from above
      for (let i = 0; i < 3; i++) col.push(hex.r, hex.g, hex.b);
    };
    for (let r = 0; r < ROWS; r++) {
      const s = s0 + r * STEP;
      const dash = Math.floor(s / 4) % 2 === 0;
      for (let k = 0; k < nC - 1; k++) {
        const mid = (COLS[k] + COLS[k + 1]) / 2;
        const a = Math.abs(mid);
        const n = valueNoise(s * 0.2 + k * 7, mid * 0.2, course.seed + 11);
        const kind = info.rowKind[r] || info.rowKind[r + 1];
        if (a < FEATURE_FULL && kind === Kind.Ramp) color.setHex(0xb07a3c).offsetHSL(0, 0, (n - 0.5) * 0.08);
        else if (a < FEATURE_FULL && kind === Kind.Pit) color.setHex(0x2a2018);
        else if (a < 0.2) color.setHex(dash ? 0xe8e8e0 : 0x6a6a74);
        else if (a < ROAD_HALF - 0.25) color.setHex(Math.floor(s / 6) % 2 ? 0x6e6e78 : 0x64646e);
        else if (a < ROAD_HALF) color.setHex(0xdcdcd4);
        else if (a < 5) color.setHex(0x9a8560);
        else if (a < 17) color.setHex(0x4f9a46).offsetHSL(0, 0, (n - 0.5) * 0.12);
        else color.setHex(0x7a7468).offsetHSL(0, 0, (n - 0.5) * 0.14);
        const i00 = r * nC + k, i01 = i00 + 1, i10 = i00 + nC, i11 = i10 + 1;
        const g = grid;
        if (((r + k) & 1) === 0) { push(g[i00], g[i10], g[i01], color); push(g[i01], g[i10], g[i11], color); }
        else { push(g[i00], g[i10], g[i11], color); push(g[i00], g[i11], g[i01], color); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, matTerrain);
    terrain.frustumCulled = false;

    // scenery, deterministic per chunk
    const rng = mulberry32(course.seed * 7919 + idx * 104729);
    const forest = this.forestness(s0 + CHUNK_LEN / 2);
    const nTrees = Math.round(4 + forest * 34);
    const nRocks = Math.round(3 + (1 - forest) * 10);
    const nPoles = Math.floor(CHUNK_LEN / 12) * 2;
    const meshes: THREE.InstancedMesh[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
    const place = (s: number, d: number, lift: number) => {
      const c = course.sample(s);
      p.set(c.x + Math.cos(c.psi) * d - base.x, c.y + course.terrainOffset(s, d) + lift - base.y, c.z + Math.sin(c.psi) * d - base.z);
    };

    const cones = new THREE.InstancedMesh(treeCone, matFoliage, nTrees);
    const trunks = new THREE.InstancedMesh(treeTrunk, matTrunk, nTrees);
    for (let i = 0; i < nTrees; i++) {
      const s = s0 + rng() * CHUNK_LEN;
      const d = (rng() < 0.5 ? -1 : 1) * (10.5 + rng() * 22);
      place(s, d, -0.25);
      const k = 0.8 + rng() * 0.9;
      q.setFromAxisAngle(up, rng() * 6.28);
      sc.set(k, k * (0.9 + rng() * 0.5), k);
      m.compose(p, q, sc);
      cones.setMatrixAt(i, m); trunks.setMatrixAt(i, m);
      cones.setColorAt(i, tint.setHSL(0.31 + rng() * 0.07, 0.5, 0.18 + rng() * 0.12));
    }
    const rocks = new THREE.InstancedMesh(rockGeo, matRock, nRocks);
    for (let i = 0; i < nRocks; i++) {
      const s = s0 + rng() * CHUNK_LEN;
      const d = (rng() < 0.5 ? -1 : 1) * (10 + rng() * 20);
      place(s, d, 0.1);
      const k = 0.5 + rng() * 1.6;
      q.setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3));
      sc.set(k * 1.2, k * 0.8, k);
      m.compose(p, q, sc);
      rocks.setMatrixAt(i, m);
      rocks.setColorAt(i, tint.setHSL(0.08, 0.06, 0.38 + rng() * 0.15));
    }
    const poles = new THREE.InstancedMesh(poleGeo, matPole, nPoles);
    for (let i = 0; i < nPoles / 2; i++) {
      const s = s0 + 6 + i * 12;
      for (let side = 0; side < 2; side++) {
        place(s, (side ? 1 : -1) * POLE_D, 0);
        m.compose(p, q.identity(), sc.set(1, 1, 1));
        poles.setMatrixAt(i * 2 + side, m);
        poles.setColorAt(i * 2 + side, tint.setHex(i % 2 ? 0xffffff : 0xff7a2f));
      }
    }
    for (const im of [cones, trunks, rocks, poles]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.frustumCulled = false;
      meshes.push(im);
    }

    // hazards: logs and boulders sitting on the road (ramps/pits are part of the terrain mesh)
    const hazards: THREE.Mesh[] = [];
    for (const f of info.features) {
      if (f.type === 'log') {
        const mid = (f.d0 + f.d1) / 2, c = course.sample(f.s);
        const log = new THREE.Mesh(logGeo, matLog);
        log.scale.set(f.d1 - f.d0, 1, 1);
        log.rotation.y = -c.psi;
        log.position.set(c.x + Math.cos(c.psi) * mid - base.x, c.y + 0.28 - base.y, c.z + Math.sin(c.psi) * mid - base.z);
        hazards.push(log);
      } else if (f.type === 'rock') {
        const c = course.sample(f.s);
        const rock = new THREE.Mesh(rockGeo, matObstacleRock);
        rock.scale.set(f.len * 1.1, f.len * 0.95, f.len * 1.1);
        rock.rotation.set(0.4, f.s, 0.3);
        rock.position.set(c.x + Math.cos(c.psi) * f.d0 - base.x, c.y + f.len * 0.55 - base.y, c.z + Math.sin(c.psi) * f.d0 - base.z);
        hazards.push(rock);
      }
    }

    const group = new THREE.Group();
    group.add(terrain, ...meshes, ...hazards);
    group.position.copy(base).sub(this.origin);
    this.group.add(group);
    return { group, base, geoms: [geo], meshes };
  }
}
