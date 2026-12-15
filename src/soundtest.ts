import { renderMusic, renderRide, demoCues, toWav, levels } from './audio/preview';
import { Engine, StyleId, loadSettings } from './audio/engine';
import { Music, MusicMode } from './audio/music';
import { Ride } from './audio/ride';
import { GhostVoices } from './audio/ghostvoices';
import { HazardSfx } from './audio/hazardsfx';
import { STYLES, STYLE_IDS } from './audio/songs';

/**
 * Sound test bench (sound.html): every BGM style and every bike sound, with live controls.
 * Also exposes hooks so headless Chromium can render preview files.
 */

// ---------- headless hooks ----------
const b64 = (ab: ArrayBuffer) => {
  const bytes = new Uint8Array(ab); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const w = window as unknown as Record<string, unknown>;
w.__renderMusic = async (style: StyleId, seconds: number) => {
  const buf = await renderMusic(style, seconds, demoCues());
  const marks = [[0, 5], [8, 14], [20, 30], [30, 42], [42, 44], [50, 66], [66, 72]].map(([a, b]) => ({ a, b, ...levels(buf, a, Math.min(b, seconds)) }));
  return { wav: b64(toWav(buf)), marks };
};
w.__renderRide = async (seconds: number) => {
  const buf = await renderRide(seconds);
  return { wav: b64(toWav(buf)), marks: [levels(buf)] };
};

// ---------- UI ----------
document.title = 'Downhill — サウンドテスト';
const css = document.createElement('style');
css.textContent = `
body { margin: 0; font: 15px system-ui, sans-serif; background: #14263d; color: #fff; }
main { max-width: 520px; margin: 0 auto; padding: 14px; display: flex; flex-direction: column; gap: 14px; }
h1 { font-size: 20px; margin: 0; }
fieldset { border: 1px solid #ffffff33; border-radius: 12px; padding: 10px 12px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
legend { padding: 0 6px; opacity: .8; }
button { border: 0; border-radius: 999px; padding: 9px 14px; background: #2f7dff; color: #fff; font-weight: 700; font-size: 14px; }
button.on { background: #ff7a2f; }
label { display: flex; align-items: center; gap: 8px; width: 100%; }
label span { min-width: 92px; }
input[type=range] { flex: 1; accent-color: #ff7a2f; }
#now { font-size: 13px; opacity: .85; width: 100%; }
a { color: #9cf; }
`;
document.head.appendChild(css);
const app = document.getElementById('app')!;
app.innerHTML = `
<main>
  <h1>🔊 サウンドテスト</h1>
  <fieldset><legend>BGM スタイル</legend><div id="styles"></div></fieldset>
  <fieldset><legend>BGM 場面</legend>
    <button data-m="calm">メニュー</button><button data-m="count">カウントダウン→スタート</button>
    <button data-m="race">レース</button><button data-m="fanfare">ゴール</button><button data-m="crash">転倒(音楽)</button><button data-m="off">停止</button>
    <label><span>盛り上がり</span><input id="int" type="range" min="0" max="100" value="80" /></label>
    <label><span><input id="air" type="checkbox" /> 空中</span></label>
    <div id="now">—</div>
  </fieldset>
  <fieldset><legend>走行音</legend>
    <label><span>速度 <b id="vOut"></b></span><input id="v" type="range" min="0" max="25" step="0.5" value="12" /></label>
    <label><span>曲がり(グリップ)</span><input id="strain" type="range" min="0" max="100" value="0" /></label>
    <div><button data-surf="0" class="on">舗装</button> <button data-surf="4">砂利</button> <button data-surf="7">草</button></div>
    <div><button id="ped">ペダル漕ぎ</button> <button id="ride" class="on">走行中</button> <button id="ghost">ライバル通過</button></div>
  </fieldset>
  <fieldset><legend>効果音</legend>
    <button data-fx="jump">ジャンプ</button><button data-fx="land">着地</button><button data-fx="crash">転倒</button>
    <button data-fx="fall">落下</button><button data-fx="nice">ナイス</button><button data-fx="beep">ピッ</button><button data-fx="go">GO</button>
  </fieldset>
  <fieldset><legend>お邪魔ギミック</legend>
    <button data-fx="tree">倒れる木</button><button data-fx="car">対向車が通過</button><button data-fx="horn">クラクション</button><button data-fx="boulder">落石</button>
  </fieldset>
  <fieldset><legend>音量</legend>
    <label><span>BGM</span><input id="mv" type="range" min="0" max="100" value="70" /></label>
    <label><span>効果音</span><input id="sv" type="range" min="0" max="100" value="90" /></label>
  </fieldset>
  <fieldset><legend>試聴ファイル(WAV)</legend>
    <button id="dlSong">選択中のBGM 72秒</button><button id="dlRide">走行音デモ 26秒</button>
  </fieldset>
  <p><a href="./">← ゲームへ</a></p>
</main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const settings = loadSettings();
let style: StyleId = settings.style;
let ctx: AudioContext | null = null, e!: Engine, music!: Music, ride!: Ride, gv!: GhostVoices, hz!: HazardSfx;
let carT = -1;
const st = { v: 12, d: 0, pedalling: false, riding: true, strain: 0, air: false, s: 0, ghost: -1 };

function boot(): void {
  if (ctx) { void ctx.resume(); return; }
  ctx = new AudioContext();
  e = new Engine(ctx, { ...settings, muted: false });
  music = new Music(e, style);
  music.onSection = (n) => { $('now').textContent = `${STYLES[style].label} · ${n}`; };
  ride = new Ride(e); ride.start(ctx.currentTime);
  gv = new GhostVoices(e);
  hz = new HazardSfx(e);
  let last = ctx.currentTime;
  setInterval(() => {
    const t = ctx!.currentTime, dt = Math.max(0, t - last); last = t;
    music.setIntensity(Number($<HTMLInputElement>('int').value) / 100);
    music.setAir(st.air, t);
    music.scheduleUntil(t + 0.15, t);
    st.s += (st.riding ? st.v : 0) * dt;
    ride.update(t, dt, { v: st.riding ? st.v : 0, d: st.d, s: st.s, alive: st.riding, grounded: !st.air, pedalling: st.pedalling, cadence: Math.min(1.7, 0.45 + st.v * 0.09), strain: st.strain });
    if (carT >= 0) {
      // car drives past on the right at 11 m/s while we ride at the set speed
      carT += dt;
      const rel = 11 + (st.riding ? st.v : 0), z = -160 + carT * rel;
      hz.cars(t, [{ id: 1, x: 2.5, y: -0.6, z, speed: 11, radial: z < 0 ? rel : -rel }]);
      if (z > 60) { carT = -1; hz.stop(t); }
    }
    if (st.ghost >= 0) {
      st.ghost += dt;
      const z = 25 - st.ghost * 12;
      gv.update(t, [{ id: 'g', x: 2.5, y: 0, z, v: 20, pedalling: false, grounded: true, alive: true }]);
      if (z < -35) { st.ghost = -1; gv.stop(t); $('ghost').classList.remove('on'); }
    }
  }, 25);
}

const stylesEl = $('styles');
for (const id of STYLE_IDS) {
  const b = document.createElement('button');
  b.textContent = STYLES[id].label; b.dataset.s = id;
  if (id === style) b.classList.add('on');
  b.onclick = () => {
    style = id; boot();
    for (const x of stylesEl.children) x.classList.toggle('on', (x as HTMLElement).dataset.s === id);
    music.setStyle(id, ctx!.currentTime + 0.05);
    if (music.mode === 'off') music.go('race', ctx!.currentTime + 0.05);
  };
  stylesEl.appendChild(b);
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-m]')) b.onclick = () => {
  boot();
  const t = ctx!.currentTime + 0.05, m = b.dataset.m!;
  if (m === 'fanfare') music.fanfare(t);
  else if (m === 'crash') music.crash(t, true);
  else if (m === 'count') { music.count(t, 3); [3, 2, 1, 0].forEach((n, i) => ride.count(t + i, n)); }
  else if (m === 'off') music.stop(t);
  else music.go(m as MusicMode, t);
  $('now').textContent = `${STYLES[style].label} · ${m}`;
};
$('air').onchange = () => { st.air = $<HTMLInputElement>('air').checked; };
const vIn = $<HTMLInputElement>('v');
const paintV = () => { $('vOut').textContent = `${Math.round(st.v * 3.6)} km/h`; };
vIn.oninput = () => { st.v = Number(vIn.value); paintV(); }; paintV();
$<HTMLInputElement>('strain').oninput = (ev) => { st.strain = Number((ev.target as HTMLInputElement).value) / 100; };
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-surf]')) b.onclick = () => {
  boot(); st.d = Number(b.dataset.surf);
  for (const x of document.querySelectorAll('[data-surf]')) x.classList.toggle('on', x === b);
};
$('ped').onclick = () => { boot(); st.pedalling = !st.pedalling; $('ped').classList.toggle('on', st.pedalling); };
$('ride').onclick = () => { boot(); st.riding = !st.riding; $('ride').classList.toggle('on', st.riding); };
$('ghost').onclick = () => { boot(); st.ghost = 0; $('ghost').classList.add('on'); };
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-fx]')) b.onclick = () => {
  boot(); const t = ctx!.currentTime + 0.02;
  switch (b.dataset.fx) {
    case 'jump': ride.jump(t, st.v); break;
    case 'land': ride.land(t, 0.8); break;
    case 'crash': ride.crash(t, st.v); break;
    case 'fall': ride.fall(t); break;
    case 'nice': ride.nice(t); break;
    case 'beep': ride.count(t, 1); break;
    case 'go': ride.count(t, 0); break;
    case 'tree': hz.treeWarn(t, 1); hz.treeFall(t + 0.6, 1); hz.treeLand(t + 1.6, 1); break;
    case 'car': carT = 0; break;
    case 'boulder': hz.boulderRoll(t, 1); hz.boulderPass(t + 1.9, 1); break;
    case 'horn': hz.horn(t, 1); break;
  }
};
const vols = () => { if (ctx) e.setLevels({ ...settings, muted: false, music: Number($<HTMLInputElement>('mv').value) / 100, sfx: Number($<HTMLInputElement>('sv').value) / 100 }, ctx.currentTime); };
$('mv').oninput = vols; $('sv').oninput = vols;

const download = (buf: AudioBuffer, name: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toWav(buf)], { type: 'audio/wav' }));
  a.download = name; a.click();
};
$('dlSong').onclick = async () => { $('dlSong').textContent = '作成中…'; download(await renderMusic(style, 72, demoCues()), `bgm-${style}.wav`); $('dlSong').textContent = '選択中のBGM 72秒'; };
$('dlRide').onclick = async () => { $('dlRide').textContent = '作成中…'; download(await renderRide(26), 'ride.wav'); $('dlRide').textContent = '走行音デモ 26秒'; };
