import { Engine, AudioSettings, StyleId, loadSettings, saveSettings } from './engine';
import { Music } from './music';
import { Ride, RideState } from './ride';
import { GhostVoices, GhostSound } from './ghostvoices';
import { HazardSfx, CarSound } from './hazardsfx';
import { STYLES, STYLE_IDS } from './songs';
import { bake, Baked, BakedPlayer } from './bake';
import { loadBaked, saveBaked } from './bakecache';

export type { StyleId, AudioSettings, RideState, GhostSound, CarSound };
export { STYLES, STYLE_IDS };

/** The scene the music should follow. */
export type Scene = 'menu' | 'race';

/**
 * Game-facing sound API. Everything is procedural WebAudio; the context is created on the first
 * user gesture (start()). Calls before that are ignored.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private e!: Engine;
  private music!: Music;
  private ride!: Ride;
  private ghostV!: GhostVoices;
  private hz!: HazardSfx;
  private player!: BakedPlayer;
  private bakeId = 0;
  private baked: Baked | null = null;
  private baking: StyleId | null = null;
  private timer = 0;
  readonly settings: AudioSettings = loadSettings();
  private scene: Scene = 'menu';

  get muted(): boolean { return this.settings.muted; }
  get started(): boolean { return !!this.ctx; }

  start(): void {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    this.e = new Engine(ctx, this.settings);
    this.music = new Music(this.e, this.settings.style);
    this.player = new BakedPlayer(this.e);
    this.ride = new Ride(this.e);
    this.ride.start(ctx.currentTime);
    this.ghostV = new GhostVoices(this.e);
    this.hz = new HazardSfx(this.e);
    this.music.go(this.scene === 'race' ? 'race' : 'calm', ctx.currentTime + 0.05);
    const tick = () => { if (ctx.state === 'running') this.music.scheduleUntil(ctx.currentTime + 0.15, ctx.currentTime); };
    this.timer = window.setInterval(tick, 25);
    tick();
    if (this.baked?.style === this.settings.style) this.music.setBaked(this.baked, this.player);
    else this.prebake();
  }

  /**
   * Get the race song of the current style ready as pre-rendered audio (from the device's cache, or rendered in the
   * background - no sound context needed, so the page can start this at load). Until it is ready the live synth plays;
   * `?nobake` turns this off, for comparing.
   */
  prebake(): void {
    if (new URLSearchParams(location.search).has('nobake')) return;
    const style = this.settings.style;
    if (this.baking === style || this.baked?.style === style) return;
    this.baking = style;
    const id = ++this.bakeId;
    void (async () => {
      try {
        let b = await loadBaked(style);
        if (!b) {
          await new Promise((r) => setTimeout(r, 1200)); // not cached: let the page settle before the heavy render
          if (id !== this.bakeId) return;
          b = await bake(style); void saveBaked(b);
        }
        if (id !== this.bakeId) return;
        this.baked = b; this.baking = null;
        if (this.ctx) this.music.setBaked(b, this.player);
      } catch { if (id === this.bakeId) this.baking = null; /* keep playing live */ }
    })();
  }

  private get t(): number { return this.ctx ? this.ctx.currentTime : 0; }

  // ---------- settings ----------
  setMuted(m: boolean): void { this.settings.muted = m; this.apply(); }
  setVolumes(music: number, sfx: number): void { this.settings.music = music; this.settings.sfx = sfx; this.apply(); }
  setStyle(id: StyleId): void {
    this.settings.style = id; this.apply();
    if (this.ctx) this.music.setStyle(id, this.t + 0.05);
    if (this.baked && this.baked.style !== id) this.baked = null;
    this.prebake();
  }
  private apply(): void {
    saveSettings(this.settings);
    if (this.ctx) this.e.setLevels(this.settings, this.t);
  }
  suspend(): void { void this.ctx?.suspend(); }
  resume(): void { void this.ctx?.resume(); }

  // ---------- music ----------
  /** Menus get the calm loop; 'race' starts the song from the top now. */
  setScene(s: Scene): void {
    if (s === this.scene && !(s === 'race' && this.music?.mode !== 'race')) return;
    this.scene = s;
    if (this.ctx) this.music.go(s === 'race' ? 'race' : 'calm', this.t + 0.02);
    if (this.ctx && s === 'menu') { this.ghostV.stop(this.t); this.hz.stop(this.t); }
  }
  /** Countdown of `secs` seconds; the song starts on GO. */
  countdown(secs: number): void { this.scene = 'race'; if (this.ctx) this.music.count(this.t + 0.02, secs); }
  beep(n: number): void { if (this.ctx) this.ride.count(this.t, n); }
  goal(): void { this.scene = 'menu'; if (this.ctx) this.music.fanfare(this.t + 0.02); }

  // ---------- riding ----------
  /** Every frame while riding (pass v = 0 / alive = false in menus to quiet the bike). */
  update(dt: number, st: RideState, air: boolean): void {
    if (!this.ctx) return;
    const t = this.t;
    this.ride.update(t, dt, st);
    this.music.setIntensity((st.v - 6) / 21);
    this.music.setAir(air && st.alive, t);
  }
  ghosts(list: GhostSound[]): void { if (this.ctx) this.ghostV.update(this.t, list); }
  cars(list: CarSound[]): void { if (this.ctx) this.hz.cars(this.t, list); }
  horn(id: number): void { if (this.ctx) this.hz.horn(this.t, id); }
  /** Falling tree sounds; vol from distance (0..1). */
  tree(stage: 'warn' | 'fall' | 'land', vol: number): void {
    if (!this.ctx || vol <= 0.01) return;
    if (stage === 'warn') this.hz.treeWarn(this.t, vol);
    else if (stage === 'fall') this.hz.treeFall(this.t, vol);
    else this.hz.treeLand(this.t, vol);
  }

  /** Rockfall sounds; vol from distance (0..1). */
  boulder(stage: 'roll' | 'pass', vol: number): void {
    if (!this.ctx || vol <= 0.01) return;
    if (stage === 'roll') this.hz.boulderRoll(this.t, vol); else this.hz.boulderPass(this.t, vol);
  }

  jump(v: number): void { if (this.ctx) this.ride.jump(this.t, v); }
  land(hard: number): void { if (this.ctx) this.ride.land(this.t, hard); }
  /** `respawn`: the race goes on after this (music resumes), otherwise the run is over. */
  crash(v: number, respawn = false): void {
    if (!this.ctx) return;
    this.ride.crash(this.t, v); this.music.crash(this.t, respawn);
    if (!respawn) this.scene = 'menu';
  }
  fall(respawn = false): void {
    if (!this.ctx) return;
    this.ride.fall(this.t); this.music.crash(this.t + 0.6, respawn);
    if (!respawn) this.scene = 'menu';
  }
  nice(): void { if (this.ctx) this.ride.nice(this.t); }

  dispose(): void { window.clearInterval(this.timer); void this.ctx?.close(); this.ctx = null; }
}
