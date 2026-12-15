import * as THREE from 'three';
import { Course } from './course';
import { World } from './world';
import { Player, tuning, CrashReason } from './player';
import { Input } from './input';
import { Sfx, STYLES, STYLE_IDS } from './audio/index';
import { cadence } from './riderpose';
import { LobbyClient, Net, sampleSnaps } from './net';
import { Ghosts, hueOf } from './ghosts';
import { RiderModel } from './rider';
import { FpvRig } from './fpv';
import { WindFx, windAmount } from './windfx';
import { Hazards } from './hazards';
import { HazardView } from './hazardview';
import { ROAD_HALF } from './course';
import { FLAG_AIR, FLAG_ALIVE, GOAL_M, Result } from '../shared/protocol';
import { Ranking } from './ranking';
import { MIN_DIST, type Period } from '../shared/leaderboard';
import { FOG_COLOR, makeGoalGate, makeMountains, makeSky } from './backdrop';

const params = new URLSearchParams(location.search);
const debug = params.has('debug');
const fixedSeed = params.has('seed') ? Number(params.get('seed')) | 0 : null;
const startS = Math.max(0, Number(params.get('start') ?? 0) || 0); // debug: begin far down the course
// ?room=NAME = friend room; ?relay=wss://... overrides the build-time relay URL
const friendRoom = (params.get('room') ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
const relayBase = (params.get('relay') ?? (import.meta.env.VITE_RELAY_URL as string | undefined) ?? '').replace(/\/$/, '');

if (params.has('eruda')) {
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/eruda';
  s.onload = () => (window as unknown as { eruda: { init(): void } }).eruda.init();
  document.head.appendChild(s);
}

const $ = (id: string) => document.getElementById(id)!;
const show = (id: string, on = true) => $(id).classList.toggle('hidden', !on);

// ---------- renderer / scene ----------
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

// first person: bars + gloved hands/forearms; ?cam=3 shows a third-person view of your own rider (debugging)
const thirdPerson = params.get('cam') === '3';
const fpv = new FpvRig(0.07);
camera.add(fpv.group);
const windFx = new WindFx();
camera.add(windFx.mesh);
let lastHeading = 0;
const selfModel = new RiderModel(0.07);
selfModel.group.visible = thirdPerson;
scene.add(selfModel.group);

const mountains = makeMountains(1);
scene.add(mountains);
const goalGate = makeGoalGate();
scene.add(goalGate);
const ghosts = new Ghosts();
const hazardView = new HazardView();
scene.add(hazardView.group);
let hazards: Hazards;
let thump = 0; // camera jolt from a tree landing nearby
const carDist = new Map<number, number>();
scene.add(ghosts.group);

// ---------- game state ----------
/**
 * title    -> menu
 * lobby    -> waiting for a random match
 * room     -> inside a race room before the start (matched: auto start, friend: everyone presses ready)
 * count    -> countdown before GO
 * play     -> riding (solo or race)
 * dead     -> solo game over screen
 * finished -> race: crossed the line, waiting for the others
 * results  -> race results
 */
type Phase = 'title' | 'lobby' | 'room' | 'count' | 'play' | 'dead' | 'finished' | 'results';
type Mode = 'solo' | 'race';
let phase: Phase = 'title';
let mode: Mode = 'solo';
let roomKind: 'match' | 'friend' = 'match';
let course: Course, world: World, player: Player;
let net: Net | null = null;
let lobby: LobbyClient | null = null;
let raceStart = 0;        // performance.now() at GO
let myTime = 0;           // ms, set on finish
let results: Result[] = [];
let overShownAt = 0;
let best = Number(localStorage.getItem('dh_best') || 0);

// solo ranking (needs the relay). Runs with debug course settings are not submitted.
const ranking = new Ranking(relayBase);
const rankable = !params.has('seed') && !params.has('start') && !params.has('hz');
// my entry in the ranking (one per player): its public id, to highlight the row
let myId = Number(localStorage.getItem('dh_myid') || 0);
const rememberId = (id: number) => { myId = id; localStorage.setItem('dh_myid', String(id)); };
// what the last solo run scored, for the "post to X" button
const lastRun = { dist: 0, weekRank: 0, allRank: 0 };

const nameInput = $('nameInput') as HTMLInputElement;
nameInput.value = localStorage.getItem('dh_name') || `rider${Math.floor(Math.random() * 900 + 100)}`;
const myName = () => {
  const n = nameInput.value.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 12) || 'rider';
  localStorage.setItem('dh_name', n);
  return n;
};

function newRun(seed: number | null): void {
  if (world) { scene.remove(world.group); world.dispose(); }
  course = new Course(seed ?? fixedSeed ?? ((Math.random() * 0x7fffffff) | 0), mode === 'race' ? GOAL_M : null);
  world = new World(course);
  scene.add(world.group);
  player = new Player(course, mode === 'solo' ? startS : 0, 0);
  player.v = mode === 'solo' ? 4 : 0;
  pitch = -0.1; roll = 0; camDrop = 0;
  ghosts.clear();
  hazards = new Hazards(course);
  hazardView.clear();
  carDist.clear();
  // debug: ?hz=tree / ?hz=car / ?hz=boulder puts one right ahead of the start
  const hz = params.get('hz'), s0 = player.s;
  if (hz === 'tree') hazards.inject({ type: 'tree', s: s0 + 75, len: 6.6, d0: ROAD_HALF + 1.6, d1: ROAD_HALF + 1.6 - 6.6 });
  if (hz === 'boulder') hazards.inject({ type: 'boulder', s: s0 + 70, len: 0.8, d0: 0.3, d1: 1 });
  if (hz === 'car') hazards.inject({ type: 'car', s: s0 + 10, len: 11, d0: 0.6, d1: 0.6 });
}

function setPhase(p: Phase): void {
  phase = p;
  for (const id of ['title', 'lobby', 'wait', 'over', 'results', 'board']) show(id, false);
  show('count', p === 'count');
  const racing = mode === 'race' && (p === 'count' || p === 'play' || p === 'finished');
  show('race', racing);
  show('bar', racing);
  $('distLabel').textContent = racing ? 'm 残り' : 'm';
  show('hud', p === 'play' || p === 'dead' || p === 'count' || p === 'finished');
  if (p === 'title') show('title');
  if (p === 'lobby') show('lobby');
  if (p === 'room') { show('wait'); paintRoom(); }
  if (p === 'dead') show('over');
  if (p === 'results') { show('results'); paintResults(); }
  // music follows the screen
  if (p === 'title' || p === 'lobby' || p === 'room' || p === 'results') sfx.setScene('menu');
  if (p === 'play' && mode === 'solo') sfx.setScene('race');
  if (p === 'count') sfx.countdown(Math.max(0.5, (raceStart - performance.now()) / 1000));
  if (p === 'finished') sfx.goal();
}

// ---- ranking: submit at the end of a solo run, and the ranking screen ----
let runSeq = 0;
function submitRun(dist: number): void {
  const seq = ++runSeq, el = $('rankLine');
  lastRun.dist = dist; lastRun.weekRank = 0; lastRun.allRank = 0;
  if (dist < MIN_DIST) { el.textContent = `${MIN_DIST}m以上走るとランキングに載ります`; return; }
  el.textContent = '順位を送信中…';
  void ranking.submit(myName(), dist).then((r) => {
    if (seq !== runSeq) return; // a newer run already replaced this screen
    if (!r) { el.textContent = '順位を送信できませんでした'; return; }
    rememberId(r.id);
    lastRun.weekRank = r.weekRank; lastRun.allRank = r.allRank;
    const note = r.newAllBest ? '🎉 全期間ベスト更新!' : r.newWeekBest ? '🎉 今週ベスト更新!' : `あなたの今週ベスト ${r.weekBest} m`;
    el.replaceChildren(`今週 ${r.weekRank}位 / 全期間 ${r.allRank}位`, document.createElement('br'), note);
  });
}

/** "Brag on X": opens X's post screen with the result filled in (the player can edit it before posting). */
function shareToX(): void {
  const lines = [`DOWNHILL RIDEで ${lastRun.dist}m 走った!🚴💨`];
  if (lastRun.weekRank) lines.push(`今週 ${lastRun.weekRank}位 / 全期間 ${lastRun.allRank}位`);
  lines.push('#DownhillRide');
  const url = `https://x.com/intent/post?text=${encodeURIComponent(lines.join('\n'))}&url=${encodeURIComponent(location.origin + location.pathname)}`;
  window.open(url, '_blank', 'noopener');
}

let boardFrom: 'title' | 'over' = 'title', boardPeriod: Period = 'week', boardReq = 0;
function openBoard(from: 'title' | 'over'): void {
  boardFrom = from;
  show('title', false); show('over', false); show('hud', false); show('board');
  void loadBoard(boardPeriod);
}
async function loadBoard(period: Period): Promise<void> {
  boardPeriod = period;
  $('tabWeek').classList.toggle('on', period === 'week');
  $('tabAll').classList.toggle('on', period === 'all');
  const list = $('boardList'), info = $('boardInfo'), req = ++boardReq;
  const note = (t: string) => { list.replaceChildren(); const d = document.createElement('div'); d.className = 'empty'; d.textContent = t; list.append(d); };
  if (!ranking.enabled) { info.textContent = ''; note('オンラインサーバが設定されていません'); return; }
  info.textContent = ''; note('読み込み中…');
  try {
    const b = await ranking.board(period);
    if (req !== boardReq) return;
    const d = new Date(b.resetsAt);
    info.textContent = period === 'week'
      ? `${b.total}人 ・ 1人1件(ベスト記録)・ ${d.getMonth() + 1}月${d.getDate()}日 0時にリセット`
      : `${b.total}人 ・ 1人1件(ベスト記録)・ 上位${b.rows.length}位まで`;
    if (!b.rows.length) { note('まだ記録がありません。一番乗りになろう!'); return; }
    list.replaceChildren(...b.rows.map((r, i) => {
      const row = document.createElement('div');
      row.className = 'row' + (i < 3 ? ' top' : '') + (r.id === myId ? ' mine' : '');
      const rank = document.createElement('b'), name = document.createElement('span'), dist = document.createElement('span');
      rank.textContent = String(i + 1); name.textContent = r.name; dist.textContent = `${r.dist} m`;
      row.append(rank, name, dist);
      return row;
    }));
    list.scrollTop = 0;
  } catch {
    if (req !== boardReq) return;
    info.textContent = ''; note('読み込めませんでした。通信状況を確認してください');
  }
}
function closeBoard(): void {
  show('board', false);
  if (boardFrom === 'over' && phase === 'dead') { show('over'); show('hud'); } else show('title');
}

function leaveOnline(): void {
  lobby?.cancel(); lobby = null;
  net?.close(); net = null;
  ghosts.clear();
  $('net').textContent = '';
}

function toTitle(): void {
  leaveOnline();
  mode = 'solo';
  newRun(null);
  setPhase('title');
}

function wake(): void {
  sfx.start();
  (navigator as unknown as { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen').catch(() => {});
}

// ---------- online ----------
function joinRoom(room: string, expect: number, kind: 'match' | 'friend'): void {
  mode = 'race';
  roomKind = kind;
  results = [];
  setPhase('room');
  net = new Net(`${relayBase}/room/${room}`, myName(), expect, {
    welcome: (m) => {
      newRun(m.seed);
      if (m.phase === 'racing') $('waitInfo').textContent = 'レース中です。終わるまで少し待ってください';
      paintRoom();
    },
    start: (startIn) => {
      newRun(course.seed);
      raceStart = performance.now() + startIn;
      myTime = 0; results = [];
      setPhase('count');
    },
    result: (r) => { results = r; if (phase === 'results') paintResults(); },
    end: (r) => { results = r; if (phase !== 'room') setPhase('results'); },
    reset: (seed) => { newRun(seed); if (phase !== 'room') setPhase('room'); },
    change: () => { if (phase === 'room') paintRoom(); },
    closed: (full) => {
      if (phase === 'title') return;
      net = null;
      alert(full ? 'ルームが満員でした' : '接続が切れました');
      toTitle();
    },
  });
}

function startMatchmaking(): void {
  if (!relayBase) { alert('オンラインサーバが設定されていません'); return; }
  wake();
  mode = 'race';
  setPhase('lobby');
  $('lobbyInfo').textContent = '接続中…';
  show('lobbyHint', false);
  const t0 = performance.now();
  lobby = new LobbyClient(`${relayBase}/lobby`,
    (n) => {
      $('lobbyInfo').textContent = `待機中 ${n}人(2人以上で10秒後、6人で即スタート)`;
      show('lobbyHint', n < 2 && performance.now() - t0 > 20000);
    },
    (room, expect) => { lobby = null; joinRoom(room, expect, 'match'); },
    () => { lobby = null; alert('サーバに接続できませんでした'); toTitle(); });
  setTimeout(() => { if (phase === 'lobby') show('lobbyHint'); }, 20000);
}

function paintRoom(): void {
  if (!net) return;
  const rows = [`<div class="mine"><span>${esc(myName())}</span><span>${roomKind === 'friend' ? (net.meReady ? '準備OK' : '…') : ''}</span></div>`];
  for (const p of net.peers.values()) rows.push(`<div><span>${esc(p.name)}</span><span>${roomKind === 'friend' ? (p.ready ? '準備OK' : '…') : ''}</span></div>`);
  $('waitList').innerHTML = rows.join('');
  if (roomKind === 'friend') {
    $('waitTitle').textContent = `フレンド戦: ${friendRoom}`;
    if (!$('waitInfo').textContent?.startsWith('レース中')) $('waitInfo').textContent = '全員が「準備OK」を押すとスタート';
    show('btnReady', !net.meReady);
  } else {
    $('waitTitle').textContent = 'まもなくスタート';
    $('waitInfo').textContent = `${net.peers.size + 1}人で対戦します`;
    show('btnReady', false);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (ms: number) => { const s = ms / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; };

function paintResults(): void {
  const mine = results.findIndex((r) => r.id === net?.id);
  $('resTitle').textContent = mine >= 0 ? `${mine + 1}位!` : '結果';
  $('resList').innerHTML = results.length
    ? results.map((r, i) => `<div class="${r.id === net?.id ? 'mine' : ''}"><span>${i + 1}. ${esc(r.name)}</span><span>${fmt(r.time)}</span></div>`).join('')
    : '<div><span>ゴールした人はいませんでした</span></div>';
  $('resInfo').textContent = phase === 'results' ? '' : 'ほかのプレイヤーを待っています…';
  $('btnAgain').textContent = roomKind === 'friend' ? 'もう一度(同じ部屋)' : 'もう一度対戦';
}

// ---------- buttons ----------
const tap = (id: string, fn: () => void) => $(id).addEventListener('click', (e) => { e.stopPropagation(); fn(); });
if (friendRoom) { $('btnFriend').textContent = `フレンド戦: ${friendRoom}`; show('btnFriend'); }
tap('btnSolo', () => { wake(); mode = 'solo'; myName(); newRun(null); if (rankable) ranking.begin(); setPhase('play'); });
tap('btnOnline', startMatchmaking);
tap('btnFriend', () => { if (!relayBase) return alert('オンラインサーバが設定されていません'); wake(); joinRoom(friendRoom, 0, 'friend'); });
tap('btnLobbyCancel', toTitle);
tap('btnReady', () => net?.send({ t: 'ready' }));
tap('btnWaitLeave', toTitle);
tap('btnRetry', () => { newRun(null); if (rankable) ranking.begin(); setPhase('play'); });
tap('btnOverTitle', toTitle);
tap('btnBoard', () => openBoard('title'));
tap('btnOverBoard', () => openBoard('over'));
tap('btnShare', shareToX);
tap('btnBoardBack', closeBoard);
tap('tabWeek', () => void loadBoard('week'));
tap('tabAll', () => void loadBoard('all'));
tap('btnResTitle', toTitle);
tap('btnAgain', () => {
  if (roomKind === 'friend' && net) { net.send({ t: 'ready' }); setPhase('room'); }
  else { leaveOnline(); startMatchmaking(); }
});

// ---------- audio / input ----------
const sfx = new Sfx();
sfx.prebake(); // load (or, the first time, render) the race music in the background while the title screen is up
const muteEl = $('mute');
const paintMute = () => { muteEl.textContent = sfx.muted ? '🔇' : '🔊'; };
const styleBtn = $('btnStyle'), volMusic = $('volMusic') as HTMLInputElement, volSfx = $('volSfx') as HTMLInputElement;
const paintSound = () => {
  styleBtn.textContent = `BGM: ${STYLES[sfx.settings.style].label} ▸`;
  volMusic.value = String(Math.round(sfx.settings.music * 100));
  volSfx.value = String(Math.round(sfx.settings.sfx * 100));
};
paintSound();
tap('btnStyle', () => {
  sfx.start();
  const i = STYLE_IDS.indexOf(sfx.settings.style);
  sfx.setStyle(STYLE_IDS[(i + 1) % STYLE_IDS.length]);
  if (sfx.muted) { sfx.setMuted(false); paintMute(); }
  paintSound();
});
for (const el of [volMusic, volSfx]) {
  el.addEventListener('pointerdown', () => sfx.start());
  el.addEventListener('input', () => sfx.setVolumes(Number(volMusic.value) / 100, Number(volSfx.value) / 100));
}
paintMute();
muteEl.addEventListener('pointerdown', (e) => { e.stopPropagation(); sfx.start(); sfx.setMuted(!sfx.muted); paintMute(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) sfx.suspend(); else if (phase !== 'title') sfx.resume(); });
const input = new Input(document.body, $('zl'), $('zr'));
input.onPress = () => { sfx.start(); };

const REASON: Record<CrashReason, string> = {
  turn: '急カーブを速いまま曲がりすぎた',
  offroad: 'コースから外れた',
  obstacle: '障害物に衝突した',
  pit: '穴に落ちた',
  wall: '段差に激突した',
  tree: '倒れてきた木にぶつかった',
  car: '車とぶつかった',
  boulder: '落石にぶつかった',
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
    gui.domElement.style.top = '140px';
    gui.close();
  });
}

let fovKick = 0;
const speedFx = $('speedfx');
const speedEl = $('speed'), distEl = $('dist'), fpsEl = $('fps'), vig = $('vignette'), msg = $('msg');
const pose = { x: 0, y: 0, z: 0, psi: 0, heading: 0 };
let last = performance.now(), fpsAcc = 0, fpsN = 0, bob = 0, pitch = -0.1, roll = 0, camDrop = 0, msgUntil = 0;
// "swipe up to jump" coaching: shown at the start and before the first obstacles, until you have jumped a few times
const hintEl = $('swipehint');
let jumpsEver = Number(localStorage.getItem('dh_jumps') || 0), runTime = 0;
function hintWanted(): boolean {
  if (jumpsEver >= 3 || !player.alive || (phase !== 'play')) return false;
  if (runTime < 7) return true;
  for (const i of [Math.floor(player.s / 48), Math.floor(player.s / 48) + 1]) {
    for (const f of course.chunkInfo(i).features) {
      if (f.type !== 'car' && f.type !== 'boulder' && f.s > player.s && f.s - player.s < 40) return true;
    }
  }
  return false;
}
function showMsg(t: string, ms = 700) { msg.textContent = t; msg.style.opacity = '1'; msgUntil = performance.now() + ms; }
let wasGrounded = true, lastCount = -1, lastLandFx = 0;
// adaptive resolution: drop the pixel ratio when the device cannot hold ~50 fps, creep back up when it can
let pr = Math.min(window.devicePixelRatio, 2), qAcc = 0, qN = 0, goodSecs = 0;
const barDots = new Map<string, HTMLElement>();

newRun(null);
setPhase('title');
// debug-only handle for automated browser tests
if (debug) (window as unknown as { __dbg: unknown }).__dbg = { get player() { return player; }, get phase() { return phase; } };

function updateRaceHud(now: number): void {
  if (!net) return;
  // standings: finished riders first (by time), then everyone else by distance
  const riders: { id: string; s: number; done: boolean }[] = [{ id: net.id, s: player.s, done: myTime > 0 }];
  for (const p of net.peers.values()) {
    const st = sampleSnaps(p.snaps, now);
    riders.push({ id: p.id, s: st ? st[0] : 0, done: results.some((r) => r.id === p.id) });
  }
  const rankOf = (id: string) => {
    const fin = results.findIndex((r) => r.id === id);
    if (fin >= 0) return fin + 1;
    const me = riders.find((r) => r.id === id)!;
    return results.length + 1 + riders.filter((r) => !r.done && r.id !== id && r.s > me.s).length;
  };
  const elapsed = Math.max(0, (myTime || now - raceStart));
  $('rank').textContent = `${rankOf(net.id)}位 / ${riders.length}人`;
  $('raceSub').textContent = fmt(elapsed);
  // progress bar
  const barEl = $('bar');
  const seen = new Set<string>();
  for (const r of riders) {
    seen.add(r.id);
    let dot = barDots.get(r.id);
    if (!dot) {
      dot = document.createElement('div');
      dot.className = 'dot' + (r.id === net.id ? ' me' : '');
      if (r.id !== net.id) dot.style.background = `hsl(${hueOf(r.id) * 360},75%,55%)`;
      barEl.appendChild(dot); barDots.set(r.id, dot);
    }
    dot.style.top = `${(1 - Math.min(1, r.s / GOAL_M)) * 100}%`;
  }
  for (const [id, dot] of barDots) if (!seen.has(id)) { dot.remove(); barDots.delete(id); }
}

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const riding = phase === 'play' || phase === 'dead' || phase === 'finished';

  // countdown -> GO
  if (phase === 'count') {
    const left = Math.ceil((raceStart - now) / 1000);
    if (left !== lastCount) { lastCount = left; $('count').textContent = left > 0 ? String(left) : 'GO!'; sfx.beep(Math.max(0, left)); }
    if (now >= raceStart) { setPhase('play'); showMsg('GO!', 600); }
  }

  if (riding) {
    const jump = input.consumeJump();
    const wasAlive = player.alive, vyBefore = player.vy, vBefore = player.v;
    const steer = phase === 'finished' ? 0 : input.steer;
    player.step(dt, steer, phase === 'finished' ? false : jump);
    if (phase === 'finished') player.v = Math.max(0, player.v - 8 * dt); // coast to a stop past the line
    if (jump && wasGrounded && !player.grounded && player.alive) {
      sfx.jump(player.v);
      jumpsEver++; localStorage.setItem('dh_jumps', String(jumpsEver));
    }
    runTime = phase === 'play' ? runTime + dt : 0;
    hintEl.classList.toggle('on', hintWanted());
    // falling trees, oncoming cars
    const hr = hazards.update(dt, { s: player.s, d: player.d, v: player.v, h: player.h, alive: player.alive }, phase === 'play');
    if (hr.hit) player.hit(hr.hit);
    for (const ev of hr.events) {
      if (ev.type === 'horn') sfx.horn(ev.car.id);
      else if (ev.type === 'boulderStart') sfx.boulder('roll', Math.max(0, Math.min(1, 1.25 - Math.abs(ev.f.s - player.s) / 90)));
      else if (ev.type === 'boulderPass') { sfx.boulder('pass', Math.max(0.25, 1 - Math.abs(ev.x) / 6)); if (navigator.vibrate && Math.abs(ev.x) < 2.5) navigator.vibrate(25); }
      else if (ev.type === 'treeWarn' || ev.type === 'treeFall' || ev.type === 'treeLand') {
        const dist = Math.abs(ev.f.s - player.s);
        const vol = Math.max(0, Math.min(1, 1.25 - dist / 90));
        sfx.tree(ev.type === 'treeWarn' ? 'warn' : ev.type === 'treeFall' ? 'fall' : 'land', vol);
        if (ev.type === 'treeLand' && dist < 50) { thump = Math.max(thump, 1 - dist / 50); if (navigator.vibrate && dist < 25) navigator.vibrate(30); }
      }
    }
    if (wasAlive && !player.alive) {
      if (navigator.vibrate) navigator.vibrate(120);
      const respawns = mode === 'race';
      player.crash === 'pit' ? sfx.fall(respawns) : sfx.crash(vBefore, respawns);
      if (mode === 'race') showMsg(player.crash ? REASON[player.crash] : '転倒!', 1200);
    }
    // landing effects: only for a real flight, and never twice in a row
    if (!wasGrounded && player.grounded && player.alive && player.airTime > 0.12 && now - lastLandFx > 250) {
      lastLandFx = now;
      sfx.land(Math.min(1, Math.abs(vyBefore) / 8));
      if (navigator.vibrate && player.airTime > 0.3) navigator.vibrate(15);
      if (player.airTime > 0.6) { showMsg('NICE JUMP!'); sfx.nice(); }
    }
    wasGrounded = player.grounded;

    if (mode === 'race') {
      if (!player.alive && player.crashTime > 1.2) { player.respawn(); hazards.clearCarsNear(player.s); pitch = -0.1; roll = 0; camDrop = 0; }
      if (phase === 'play' && player.s >= GOAL_M) {
        myTime = now - raceStart;
        net?.send({ t: 'fin', time: Math.round(myTime) });
        setPhase('finished');
        showMsg(`GOAL! ${fmt(myTime)}`, 2500);
        setTimeout(() => { if (phase === 'finished') { show('results'); paintResults(); } }, 2500);
      }
    } else if (phase === 'play' && !player.alive && player.crashTime > 1.3) {
      const dist = Math.round(player.s - startS);
      if (dist > best) { best = dist; localStorage.setItem('dh_best', String(best)); }
      $('why').textContent = player.crash ? REASON[player.crash] : '';
      $('score').textContent = String(dist);
      $('best').textContent = `ベスト ${best} m`;
      $('rankLine').textContent = '';
      lastRun.dist = dist; lastRun.weekRank = 0; lastRun.allRank = 0;
      setPhase('dead');
      if (rankable && ranking.enabled) submitRun(dist);
      overShownAt = now;
    }
  }
  void overShownAt;
  if (!riding) hintEl.classList.remove('on');
  world.update(player.s);

  if (net) {
    const road = course.sample(player.s);
    const yaw = Math.atan2(Math.sin(player.psi - road.psi), Math.cos(player.psi - road.psi));
    const h = player.y - course.groundY(player.s, player.d);
    if (riding || phase === 'count') net.sendState(now, [player.s, player.d, h, yaw, player.lean, player.v, (player.alive ? FLAG_ALIVE : 0) | (player.grounded ? 0 : FLAG_AIR)]);
    ghosts.update(net.peers, course, world.origin, now, camera.position);
    sfx.ghosts(ghosts.audible(camera.position).map((a) => {
      const l = a.pos.clone().applyMatrix4(camera.matrixWorldInverse);
      return { id: a.id, x: l.x, y: l.y, z: l.z, v: a.v, pedalling: a.pedalling, grounded: a.grounded, alive: a.alive };
    }));
    $('net').textContent = net.status === 'online' ? `ONLINE · ${net.peers.size + 1}人` : '接続中…';
    if (mode === 'race' && (phase === 'play' || phase === 'finished' || phase === 'count')) updateRaceHud(now);
  }
  sfx.update(dt, {
    v: riding ? player.v : 0, grounded: player.grounded, alive: riding && player.alive,
    pedalling: riding && selfModel.pedalling, cadence: cadence(player.v), d: player.d, s: player.s, strain: player.strain,
  }, riding && !player.grounded && player.airTime > 0.25);
  if (phase === 'play') {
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
  const shake = Math.min(1, player.v / 27) * (player.grounded && player.alive ? 1 : 0);
  const eye = 1.45 - camDrop;
  // wind: streaks, wider view, a fine high-speed tremor
  const gust = player.alive && riding ? windAmount(player.v) : 0;
  const turnRate = dt > 0 ? Math.atan2(Math.sin(pose.heading - lastHeading), Math.cos(pose.heading - lastHeading)) / dt : 0;
  lastHeading = pose.heading;
  windFx.update(dt, player.v, turnRate, riding && player.alive && !thirdPerson);
  const buzz = gust * (player.grounded ? 1 : 0.3);
  camera.position.set(pose.x - o.x, pose.y - o.y + eye + Math.sin(bob) * 0.015 * shake + Math.sin(now * 0.071) * Math.sin(now * 0.053) * 0.006 * buzz + Math.sin(now * 0.09) * 0.05 * thump, pose.z - o.z);
  thump = Math.max(0, thump - dt * 2.5);
  mountains.position.set(camera.position.x, camera.position.y - 15, camera.position.z);
  goalGate.visible = mode === 'race';
  if (goalGate.visible) {
    const g = course.sample(GOAL_M);
    goalGate.position.set(g.x - o.x, g.y - o.y, g.z - o.z);
    goalGate.rotation.y = -g.psi;
  }

  const pitchTarget = player.alive ? Math.atan2(player.vy, Math.max(4, player.v)) * 0.9 - 0.03 : -0.7;
  pitch += (pitchTarget - pitch) * Math.min(1, dt * (player.alive ? 4 : 2.5));
  const rollTarget = player.alive ? -player.lean * 0.12 * Math.min(1, player.v / 15) : player.crashSide * -1.35;
  roll += (rollTarget - roll) * Math.min(1, dt * (player.alive ? 8 : 4));
  if (!player.alive) camDrop += (1.0 - camDrop) * Math.min(1, dt * 3);
  camera.rotation.y = -pose.heading;
  camera.rotation.x = pitch;
  camera.rotation.z = roll + Math.sin(now * 0.047) * 0.0025 * buzz;
  fpv.update(player.lean, Math.sin(selfModel.crankPhase * 2) * Math.min(1, 2 / (1 + player.v / 6)), player.alive && !thirdPerson);
  selfModel.group.position.set(pose.x - o.x, pose.y - o.y, pose.z - o.z);
  selfModel.group.rotation.y = -pose.heading;
  selfModel.group.rotation.z = player.alive ? -player.lean * 0.35 : (player.crashSide < 0 ? 1.4 : -1.4);
  selfModel.update(dt, { speed: player.v, lean: player.lean, airborne: !player.grounded, alive: player.alive });
  if (thirdPerson) {
    const f = { x: Math.sin(pose.heading), z: -Math.cos(pose.heading) };
    const back = params.has('side') ? 0.2 : 3.2, lat = params.has('side') ? 3.0 : 0.9;
    camera.position.set(selfModel.group.position.x - f.x * back + Math.cos(pose.heading) * lat, selfModel.group.position.y + (params.has('side') ? 1.0 : 1.7), selfModel.group.position.z - f.z * back + Math.sin(pose.heading) * lat);
    camera.lookAt(selfModel.group.position.x, selfModel.group.position.y + 0.85, selfModel.group.position.z);
    camera.rotation.z = 0;
  }
  const portrait = window.innerWidth / window.innerHeight < 1;
  fovKick += (gust * 9 - fovKick) * Math.min(1, dt * 3);
  camera.fov = (portrait ? 78 : 62) + shake * 6 + (player.grounded ? 0 : 3) + fovKick;
  speedFx.style.opacity = String(gust * 0.9);
  camera.updateProjectionMatrix();

  // moving hazards: draw, and place the cars' engines around the listener
  hazardView.update(hazards, course, o, player.s, now);
  camera.updateMatrixWorld();
  const carSounds = [];
  for (const car of hazards.cars) {
    const c = course.sample(car.s);
    const wp = new THREE.Vector3(c.x + Math.cos(c.psi) * car.d - o.x, c.y + 0.8 - o.y, c.z + Math.sin(c.psi) * car.d - o.z);
    const dist = wp.distanceTo(camera.position);
    const prev = carDist.get(car.id) ?? dist;
    carDist.set(car.id, dist);
    if (dist > 220) continue;
    const l = wp.applyMatrix4(camera.matrixWorldInverse);
    carSounds.push({ id: car.id, x: l.x, y: l.y, z: l.z, speed: car.f.len, radial: dt > 0 ? (prev - dist) / dt : 0 });
  }
  sfx.cars(riding ? carSounds : []);

  renderer.render(scene, camera);

  // ---- HUD ----
  speedEl.textContent = String(Math.round(player.v * 3.6));
  distEl.textContent = mode === 'race' ? String(Math.max(0, Math.round(GOAL_M - player.s))) : String(Math.max(0, Math.round(player.s - startS)));
  const warn = player.alive && phase === 'play' ? Math.max(0, (player.strain - 0.6) / 0.4) : 0;
  vig.style.opacity = String(Math.min(1, warn));
  if (msgUntil && now > msgUntil) { msg.style.opacity = '0'; msgUntil = 0; }
  if (debug) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) {
      fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} fps pr=${pr} ${phase} s=${player.s | 0} d=${player.d.toFixed(1)} strain=${player.strain.toFixed(2)} ${player.crash ?? ''}`;
      fpsAcc = 0; fpsN = 0;
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
