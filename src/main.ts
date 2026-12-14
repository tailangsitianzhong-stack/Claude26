import * as THREE from 'three';
import { Course } from './course';
import { World } from './world';
import { Player, tuning } from './player';
import { Input } from './input';
import { FOG_COLOR, makeMountains, makeSky } from './backdrop';

const params = new URLSearchParams(location.search);
const debug = params.has('debug');
const seed = Number(params.get('seed') ?? 12345) | 0;

if (params.has('eruda')) {
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/eruda';
  s.onload = () => (window as unknown as { eruda: { init(): void } }).eruda.init();
  document.head.appendChild(s);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = makeSky();
scene.fog = new THREE.Fog(FOG_COLOR, 60, 230);
scene.add(new THREE.HemisphereLight(0xdcefff, 0x66724f, 1.5));
const sun = new THREE.DirectionalLight(0xfff0d0, 1.6);
sun.position.set(-0.6, 1, 0.4);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(78, 1, 0.1, 340);
camera.rotation.order = 'YXZ';
scene.add(camera);

// first-person handlebar
const bars = new THREE.Group();
const dark = new THREE.MeshLambertMaterial({ color: 0x23262b, flatShading: true });
const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.025, 0.025), dark);
const stem = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.3), dark);
stem.position.set(0, -0.01, 0.12);
for (const x of [-0.25, 0.25]) {
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 6), new THREE.MeshLambertMaterial({ color: 0xff7a2f }));
  grip.rotation.z = Math.PI / 2;
  grip.position.set(x * 1.0, 0, 0);
  bars.add(grip);
}
bars.add(bar, stem);
bars.position.set(0, -0.5, -0.8);
camera.add(bars);

const course = new Course(seed);
const world = new World(course);
scene.add(world.group);
const mountains = makeMountains(seed);
scene.add(mountains);
const player = new Player(course);
player.s = Math.max(0, Number(params.get('start') ?? 0) || 0); // debug: begin far down the course
const input = new Input(document.body, document.getElementById('zl')!, document.getElementById('zr')!);

let running = false;
const startEl = document.getElementById('start')!;
input.onFirstInput = () => {
  if (!running) { running = true; startEl.style.display = 'none'; }
};

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w / h < 1 ? 78 : 62; // portrait gets a taller field of view
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

if (debug) {
  document.getElementById('fps')!.style.display = 'block';
  import('lil-gui').then(({ default: GUI }) => {
    const gui = new GUI({ title: 'tuning', width: 220 });
    gui.add(tuning, 'accel', 0, 12, 0.1);
    gui.add(tuning, 'drag', 0.002, 0.03, 0.0005);
    gui.add(tuning, 'maxYaw', 0.1, 1.2, 0.01);
    gui.add(tuning, 'yawResponse', 1, 12, 0.1);
    gui.domElement.style.top = '64px';
    gui.close();
  });
}

const speedEl = document.getElementById('speed')!;
const distEl = document.getElementById('dist')!;
const fpsEl = document.getElementById('fps')!;
const pose = { x: 0, y: 0, z: 0, psi: 0, heading: 0 };
let last = performance.now(), fpsAcc = 0, fpsN = 0, bob = 0, pitch = -0.1;

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (running) player.step(dt, input.steer);
  world.update(player.s);

  player.pose(pose);
  bob += player.v * dt * 1.6;
  const shake = Math.min(1, player.v / 25);
  const o = world.origin; // floating origin: render relative to the current chunk
  camera.position.set(pose.x - o.x, pose.y - o.y + 1.45 + Math.sin(bob) * 0.015 * shake, pose.z - o.z);
  mountains.position.set(camera.position.x, camera.position.y - 15, camera.position.z);
  pitch += (-(course.slope(player.s) * 0.85) - 0.03 - pitch) * Math.min(1, dt * 3);
  camera.rotation.y = -pose.heading;
  camera.rotation.x = pitch;
  camera.rotation.z = -player.steerSmooth * 0.1 * shake;
  bars.rotation.y = -player.steerSmooth * 0.25;
  camera.fov = (window.innerWidth / window.innerHeight < 1 ? 78 : 62) + shake * 6;
  camera.updateProjectionMatrix();

  renderer.render(scene, camera);
  speedEl.textContent = String(Math.round(player.v * 3.6));
  distEl.textContent = String(Math.round(player.s));
  if (debug) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} fps  s=${player.s | 0}  chunks=${world.chunkCount}`; fpsAcc = 0; fpsN = 0; }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
