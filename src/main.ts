import * as THREE from 'three';
import { Course } from './course';
import { World } from './world';
import { Player, tuning, CrashReason } from './player';
import { Input } from './input';
import { Sfx } from './audio';
import { Net } from './net';
import { Ghosts } from './ghosts';
import { FLAG_AIR, FLAG_ALIVE } from '../shared/protocol';
import { FOG_COLOR, makeMountains, makeSky } from './backdrop';

const params = new URLSearchParams(location.search);
const debug = params.has('debug');
const fixedSeed = params.has('seed') ? Number(params.get('seed')) | 0 : null;
// online: ?room=NAME joins that room on the relay (?relay=wss://... overrides the build-time URL)
const roomName = (params.get('room') ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
const relayBase = params.get('relay') ?? (import.meta.env.VITE_RELAY_URL as string | undefined) ?? '';
const myName = localStorage.getItem('dh_name') || `rider${Math.floor(Math.random() * 900 + 100)}`;
localStorage.setItem('dh_name', myName);
const startS = Math.max(0, Number(params.get('start') ?? 0) || 0); // debug: begin far down the course

if (params.has('eruda')) {
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/eruda';
  s.onload = () => (window as unknown as { eruda: { init(): void } }).eruda.init();
  document.head.appendChild(s);
}

const $ = (id: string) => document.getElementById(id)!;
const canvas = $('game') as HTMLCanvasElement;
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
  grip.position.set(x, 0, 0);
  bars.add(grip);
}
bars.add(bar, stem);
bars.position.set(0, -0.5, -0.8);
camera.add(bars);

const mountains = makeMountains(1);
scene.add(mountains);

// ---------- run state ----------
type State = 'ready' | 'running' | 'dead';
let state: State = 'ready';
let roomSeed: number | null = null;
const ghosts = new Ghosts();
scene.add(ghosts.group);
const net = roomName && relayBase ? new Net(`${relayBase.replace(/\/$/, '')}/room/${roomName}`, myName) : null;
if (net) net.onWelcome = (seed) => { roomSeed = seed; newRun(); };
let course: Course, world: World, player: Player;
let overShownAt = 0;
let best = Number(localStorage.getItem('dh_best') || 0);

function newRun(): void {
  if (world) { scene.remove(world.group); world.dispose(); }
  const seed = roomSeed ?? fixedSeed ?? ((Math.random() * 0x7fffffff) | 0);
  course = new Course(seed);
  world = new World(course);
  scene.add(world.group);
  player = new Player(course, startS, 0);
  player.v = 4;
  pitch = -0.1; roll = 0; camDrop = 0;
  $('over').style.display = 'none';
}

const sfx = new Sfx();
const muteEl = $('mute');
const paintMute = () => { muteEl.textContent = sfx.muted ? '🔇' : '🔊'; };
paintMute();
// stop the touch from also steering / starting a run
muteEl.addEventListener('pointerdown', (e) => { e.stopPropagation(); sfx.start(); sfx.setMuted(!sfx.muted); paintMute(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) sfx.suspend(); else if (state !== 'ready') sfx.resume(); });
const input = new Input(document.body, $('zl'), $('zr'));
input.onPress = () => {
  sfx.start();
  if (state === 'ready' && net && roomSeed === null) return; // wait for the room's course
  if (state === 'ready') {
    (navigator as unknown as { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen').catch(() => {}); state = 'running'; $('start').style.display = 'none'; }
  else if (state === 'dead' && performance.now() - overShownAt > 700) { newRun(); state = 'running'; }
};

const REASON: Record<CrashReason, string> = {
  turn: '急カーブを速いまま曲がりすぎた',
  offroad: 'コースから外れた',
  obstacle: '障害物に衝突した',
  pit: '穴に落ちた',
  wall: '段差に激突した',
};

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

if (debug) {
  $('fps').style.display = 'block';
  import('lil-gui').then(({ default: GUI }) => {
    const gui = new GUI({ title: 'tuning', width: 230 });
    gui.add(tuning, 'slopeAccel', 10, 80, 1);
    gui.add(tuning, 'drag', 0.002, 0.03, 0.0005);
    gui.add(tuning, 'maxTurn', 0.3, 2, 0.05);
    gui.add(tuning, 'leanBuild', 0.5, 5, 0.1);
    gui.add(tuning, 'leanDecay', 0.5, 8, 0.1);
    gui.add(tuning, 'assist', 0, 1, 0.05);
    gui.add(tuning, 'gripLimit', 4, 30, 0.5);
    gui.add(tuning, 'gravity', 6, 30, 0.5);
    gui.add(tuning, 'jumpSpeed', 2, 12, 0.1);
    gui.domElement.style.top = '64px';
    gui.close();
  });
}

const netEl = $('net');
const speedEl = $('speed'), distEl = $('dist'), fpsEl = $('fps'), vig = $('vignette'), msg = $('msg');
const pose = { x: 0, y: 0, z: 0, psi: 0, heading: 0 };
let last = performance.now(), fpsAcc = 0, fpsN = 0, bob = 0, pitch = -0.1, roll = 0, camDrop = 0, msgUntil = 0;

function showMsg(t: string, ms = 700) { msg.textContent = t; msg.style.opacity = '1'; msgUntil = performance.now() + ms; }
let wasGrounded = true, lastWarn = 0;
// adaptive resolution: drop the pixel ratio when the device cannot hold ~50 fps, creep back up when it can
let pr = Math.min(window.devicePixelRatio, 2), qAcc = 0, qN = 0, goodSecs = 0;

newRun();

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (state !== 'ready') {
    const jump = input.consumeJump();
    const wasAlive = player.alive, vyBefore = player.vy;
    player.step(dt, input.steer, jump);
    if (jump && wasGrounded && !player.grounded && player.alive) sfx.jump();
    if (state === 'running' && !player.alive) {
      state = 'dead';
      if (navigator.vibrate) navigator.vibrate(120);
      if (wasAlive) player.crash === 'pit' ? sfx.fall() : sfx.crash();
    }
    if (!wasGrounded && player.grounded && player.alive) {
      sfx.land(Math.min(1, Math.abs(vyBefore) / 8));
      if (navigator.vibrate && player.airTime > 0.3) navigator.vibrate(15);
      if (player.airTime > 0.6) { showMsg('NICE JUMP!'); sfx.nice(); }
    }
    if (player.alive && player.strain > 0.8 && now - lastWarn > 220) { sfx.warn(); lastWarn = now; }
    wasGrounded = player.grounded;
  }
  if (state === 'dead' && !$('over').style.display.includes('flex') && player.crashTime > 1.3) {
    const dist = Math.round(player.s - startS);
    if (dist > best) { best = dist; localStorage.setItem('dh_best', String(best)); }
    $('why').textContent = player.crash ? REASON[player.crash] : '';
    $('score').textContent = String(dist);
    $('best').textContent = `ベスト ${best} m`;
    $('over').style.display = 'flex';
    overShownAt = now;
  }
  world.update(player.s);
  if (net) {
    const road = course.sample(player.s);
    const yaw = Math.atan2(Math.sin(player.psi - road.psi), Math.cos(player.psi - road.psi));
    const h = player.y - course.groundY(player.s, player.d);
    if (state !== 'ready') net.sendState(now, [player.s, player.d, h, yaw, player.lean, player.v, (player.alive ? FLAG_ALIVE : 0) | (player.grounded ? 0 : FLAG_AIR)]);
    ghosts.update(net.peers, course, world.origin, now);
    netEl.textContent = net.status === 'online' ? `ONLINE ${roomName} · ${net.peers.size + 1}人`
      : net.status === 'full' ? 'ルームが満員です' : net.status === 'offline' ? 'オフライン(接続が切れました)' : '接続中…';
  }
  sfx.update(player.v, player.grounded, player.alive);
  if (state === 'running') {
    qAcc += dt; qN++;
    if (qAcc > 2) {
      const fps = qN / qAcc;
      const cap = Math.min(window.devicePixelRatio, 2);
      if (fps < 45 && pr > 1) { pr = Math.max(1, pr - 0.25); renderer.setPixelRatio(pr); goodSecs = 0; }
      else if (fps > 58 && pr < cap && ++goodSecs >= 3) { pr = Math.min(cap, pr + 0.25); renderer.setPixelRatio(pr); goodSecs = 0; }
      qAcc = 0; qN = 0;
    }
  }

  // ---- camera ----
  player.pose(pose);
  const o = world.origin; // floating origin: render relative to the current chunk
  bob += player.v * dt * 1.6;
  const shake = Math.min(1, player.v / 22) * (player.grounded && player.alive ? 1 : 0);
  const eye = 1.45 - camDrop;
  camera.position.set(pose.x - o.x, pose.y - o.y + eye + Math.sin(bob) * 0.015 * shake, pose.z - o.z);
  mountains.position.set(camera.position.x, camera.position.y - 15, camera.position.z);

  const pitchTarget = player.alive ? Math.atan2(player.vy, Math.max(4, player.v)) * 0.9 - 0.03 : -0.7;
  pitch += (pitchTarget - pitch) * Math.min(1, dt * (player.alive ? 4 : 2.5));
  const rollTarget = player.alive ? -player.lean * 0.12 * Math.min(1, player.v / 15) : player.crashSide * -1.35;
  roll += (rollTarget - roll) * Math.min(1, dt * (player.alive ? 8 : 4));
  if (!player.alive) camDrop += (1.0 - camDrop) * Math.min(1, dt * 3);
  camera.rotation.y = -pose.heading;
  camera.rotation.x = pitch;
  camera.rotation.z = roll;
  bars.rotation.y = -player.lean * 0.25;
  bars.visible = player.alive;
  const portrait = window.innerWidth / window.innerHeight < 1;
  camera.fov = (portrait ? 78 : 62) + shake * 6 + (player.grounded ? 0 : 3);
  camera.updateProjectionMatrix();

  renderer.render(scene, camera);

  // ---- HUD ----
  speedEl.textContent = String(Math.round(player.v * 3.6));
  distEl.textContent = String(Math.max(0, Math.round(player.s - startS)));
  const warn = player.alive ? Math.max(0, (player.strain - 0.6) / 0.4) : 0;
  vig.style.opacity = String(Math.min(1, warn));
  if (msgUntil && now > msgUntil) { msg.style.opacity = '0'; msgUntil = 0; }
  if (debug) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) {
      fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} fps pr=${pr} s=${player.s | 0} d=${player.d.toFixed(1)} strain=${player.strain.toFixed(2)} ${player.crash ?? ''}`;
      fpsAcc = 0; fpsN = 0;
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
