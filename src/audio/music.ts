import { Engine } from './engine';
import * as I from './instruments';
import { STYLES, Style, Section, Note, chordMidis, bassMidi, degToSemi } from './songs';
import type { StyleId } from './engine';
import type { Baked, BakedPlayer } from './bake';

export type MusicMode = 'off' | 'calm' | 'count' | 'race';
/** The three parts the race song is baked into: groove (kick, bass, harmony, arp, risers), drums on top (snare, claps, hats), and the lead melody. */
export type Layer = 'base' | 'drive' | 'lead';

/** Low-pass cutoff for a given intensity (0 = muffled, 1 = fully open). */
export function cutoffFor(intensity: number): number {
  const i = Math.max(0, Math.min(1, intensity));
  return 650 * Math.pow(18000 / 650, Math.pow(i, 0.75));
}

/** Total bars of the song before it loops (for tests / UI). */
export function songBars(s: Style): number { return s.order.reduce((n, sec) => n + sec.chords.length, 0); }

/**
 * Step sequencer. Everything is scheduled with explicit times via scheduleUntil(t), so the same
 * code runs in real time (called from a timer with a short look-ahead) and offline (previews/tests).
 *
 * Intensity (0..1, from speed) gates layers and opens the master low-pass, so going fast literally
 * makes the track bigger and brighter; the song itself moves through verse / build / chorus sections.
 */
export class Music {
  style: Style;
  mode: MusicMode = 'off';
  intensity = 0;
  private air = false;
  private nextT = 0;
  private sec = 0;      // index in order (or -1 for the calm loop)
  private bar = 0;
  private step = 0;
  /** queued mode changes, in time order */
  private pending: { mode: MusicMode; at: number; keep?: boolean }[] = [];
  private lastCut = -1;
  private holdCutUntil = 0;
  onSection?: (name: string) => void;
  /** Baking (offline): only these layers are played, at full intensity, with a fixed open filter. */
  layers: Layer[] | null = null;
  baking = false;
  /** A pre-rendered race song, when ready: the race plays from it instead of synthesizing live. */
  private baked: Baked | null = null;
  private player: BakedPlayer | null = null;
  private bakedOn = false;
  private lastPush = -1;

  constructor(readonly e: Engine, style: StyleId) {
    this.style = STYLES[style];
    e.setTempo(this.style.bpm);
  }

  get stepDur(): number { return 60 / this.style.bpm / 4; }
  get barDur(): number { return this.stepDur * 16; }
  get section(): Section { return this.mode === 'race' ? this.style.order[this.sec] : this.style.calm; }

  setStyle(id: StyleId, t: number): void {
    if (this.style.id === id) return;
    this.style = STYLES[id];
    this.e.setTempo(this.style.bpm);
    if (this.baked && this.baked.style !== id) { this.stopBaked(t, 0.05); this.baked = null; } // it was made for the old style
    // restart the current mode cleanly in the new style
    if (this.mode !== 'off') this.go(this.mode, t);
  }

  /** Switch mode at time t (positions reset to the start of the song / loop). */
  go(mode: MusicMode, t: number): void {
    this.pending = this.pending.filter((p) => p.at < t);
    this.pending.push({ mode, at: t });
  }

  setIntensity(v: number): void { this.intensity = Math.max(0, Math.min(1, v)); }

  /** Hand over a pre-rendered song (null = none): from the next race start on, it is played instead of synthesized. */
  setBaked(b: Baked | null, player: BakedPlayer | null): void { this.baked = b; this.player = player; }
  get usesBaked(): boolean { return this.bakedOn; }

  private startBaked(t: number, fromLoop: boolean): void {
    if (!this.baked || !this.player) return;
    this.player.start(this.baked, t, fromLoop ? this.baked.loopStart : 0);
    this.player.setIntensity(this.intensity, t, true);
    this.bakedOn = true; this.lastPush = this.intensity;
  }
  private stopBaked(t: number, fade = 0.1): void {
    if (!this.bakedOn) return;
    this.player?.stop(t, fade);
    this.bakedOn = false;
  }

  setAir(on: boolean, t: number): void {
    if (on === this.air) return;
    this.air = on;
    if (!on && this.mode === 'race') {
      // landing: the mix snaps back open with a hit
      I.kick(this.e, t, 0.9);
      if (this.intensity > 0.3) I.cymbal(this.e, t, 0.6);
      this.e.pump(t, this.style.sidechain * 0.8 + 0.2, this.stepDur * 3);
    }
    this.updateCut(t, true);
  }

  /**
   * Crash: the track gets choked through the filter. Then it either falls back to the calm loop
   * or (race respawn) picks up again where it stopped.
   */
  crash(t: number, resume = false): void {
    if (this.mode !== 'race') return;
    this.mode = 'off';
    this.stopBaked(t + 0.12, resume ? 0.9 : 1.4); // the choked filter swallows it
    this.e.musicFilter.frequency.cancelScheduledValues(t);
    this.e.drumFilter.frequency.cancelScheduledValues(t);
    this.e.setMusicCutoff(160, t, 0.12);
    this.holdCutUntil = resume ? t + 1.3 : t + 2;
    this.pending = [resume ? { mode: 'race', at: t + 1.4, keep: true } : { mode: 'calm', at: t + 2.2 }];
  }

  /** Countdown: calm bed with a riser and a snare roll into GO at t + secs; the song starts on GO. */
  count(t: number, secs: number): void {
    this.go('count', t);
    const dur = Math.max(0.5, secs);
    I.riser(this.e, t, dur, 0.9);
    // roll: 8ths then 16ths, building in volume over the last 1.5 s
    const roll = Math.min(dur, 1.5), start = t + dur - roll;
    for (let x = 0, k = 0; x < roll - 0.02; k++) {
      const p = x / roll;
      I.snare(this.e, start + x, 0.25 + p * 0.6, 0.2);
      x += p < 0.5 ? this.stepDur * 2 : this.stepDur;
    }
    this.go('race', t + dur);
  }

  /** Goal: short fanfare in the style's lead voice, then the calm loop. */
  fanfare(t: number): void {
    this.mode = 'off';
    this.stopBaked(t, 0.08);
    const s = this.style, sd = 0.085;
    I.cymbal(this.e, t, 0.9); I.kick(this.e, t, 1);
    for (const [st, deg, len] of s.fanfare) {
      const m = s.key + degToSemi(deg);
      I.lead(this.e, t + st * sd, m, len * sd, s.lead, 0.9);
      I.lead(this.e, t + st * sd, m - 12, len * sd, s.lead, 0.4);
    }
    const end = t + 6 * sd;
    I.pad(this.e, end, chordMidis(s.key, 0), 2.2, 1.4, 3500);
    I.bass(this.e, end, bassMidi(s.key, 0), 1.6, s.bassKind, 1);
    I.cymbal(this.e, end, 0.7); I.kick(this.e, end, 1);
    this.e.setMusicCutoff(18000, t, 0.05);
    this.pending = [{ mode: 'calm', at: end + 2.6 }];
  }

  stop(t: number): void { this.mode = 'off'; this.pending = []; this.nextT = t; this.stopBaked(t, 0.1); }

  /** Schedule everything that starts before tEnd. `now` lets a realtime caller skip time it slept through. */
  scheduleUntil(tEnd: number, now = -Infinity): void {
    if (this.nextT < now) this.nextT = now + 0.02;
    while (this.nextT < tEnd) {
      const t = this.nextT;
      while (this.pending.length && this.pending[0].at <= t + 1e-6) {
        const p = this.pending.shift()!;
        this.mode = p.mode;
        if (this.mode !== 'race') this.stopBaked(t, 0.1);
        // resume after a crash: come back in at the top of the next section
        if (p.keep) { this.step = 0; this.bar = 0; if (++this.sec >= this.style.order.length) this.sec = this.style.loopFrom; }
        else { this.sec = 0; this.bar = 0; this.step = 0; }
        if (this.mode === 'race') {
          this.startBaked(t, !!p.keep);
          if (this.bakedOn) this.updateCut(t, true);
          else { I.cymbal(this.e, t, 0.8); this.onSection?.(this.section.name); }
        }
        this.updateCut(t, true);
      }
      if (this.mode === 'race' && this.bakedOn && Math.abs(this.intensity - this.lastPush) > 0.01) {
        this.player?.setIntensity(this.intensity, Math.max(t, now === -Infinity ? t : now));
        this.lastPush = this.intensity;
      }
      if (this.mode === 'off' || (this.mode === 'race' && this.bakedOn)) {
        // idle: jump straight to the pending change (or the end of the window)
        this.nextT = this.pending.length && this.pending[0].at < tEnd ? this.pending[0].at : tEnd;
        continue;
      }
      this.playStep(t);
      this.advance();
      this.nextT += this.stepDur;
      // mode changes happen on time, not on the next grid step
      if (this.pending.length && this.pending[0].at > t && this.pending[0].at < this.nextT) this.nextT = this.pending[0].at;
    }
    this.updateCut(tEnd - 0.1, false);
  }

  private updateCut(t: number, force: boolean): void {
    if (this.baking) return;
    if (t < this.holdCutUntil) return;
    let f: number;
    if (this.mode === 'race') f = this.air ? 1100 : cutoffFor(0.25 + this.intensity * 0.75);
    else if (this.mode === 'count') f = 2600;
    else f = 2200;
    if (!force && Math.abs(f - this.lastCut) < this.lastCut * 0.04) return;
    this.lastCut = f;
    this.e.setMusicCutoff(f, Math.max(t, 0), this.air ? 0.08 : 0.25);
  }

  private advance(): void {
    if (++this.step < 16) return;
    this.step = 0;
    const sec = this.section;
    if (++this.bar < sec.chords.length) return;
    this.bar = 0;
    if (this.mode === 'race') {
      this.sec++;
      if (this.sec >= this.style.order.length) this.sec = this.style.loopFrom;
      this.onSection?.(this.section.name);
    }
  }

  private playStep(t: number): void {
    const e = this.e, s = this.style, sec = this.section, st = this.step, bar = this.bar;
    const race = this.mode === 'race';
    const I0 = race ? this.intensity : 0;
    const sd = this.stepDur, bd = this.barDur;
    const root = sec.chords[bar];
    const nextRoot = sec.chords[(bar + 1) % sec.chords.length];
    const chord = chordMidis(s.key, root, s.id === 'synthpop' && sec.energy < 1);
    const lastBar = bar === sec.chords.length - 1;
    const energy = sec.energy * (race ? 0.55 + 0.45 * I0 : 1);
    const L = (l: Layer) => !this.layers || this.layers.includes(l);

    // ---- section accents ----
    if (L('base')) {
      if (race && st === 0 && bar === 0 && sec.energy >= 0.75 && this.sec !== 0) I.cymbal(e, t, 0.7);
      if (race && st === 0 && sec.riser === 'section' && bar === 0) I.riser(e, t, sec.chords.length * bd, 0.8);
      if (race && st === 0 && sec.riser === 'last2' && bar === sec.chords.length - 2) I.riser(e, t, 2 * bd, 0.8);
    }

    // ---- drums ----
    const pat = race ? s.drums[sec.drums] : undefined;
    if (pat) {
      const on = (p: string | undefined) => !!p && p[st] === 'x';
      // build sections end in a snare roll
      const building = sec.riser && sec.drums === 'build';
      const rollBar = building && (lastBar || (sec.chords.length >= 4 && bar === sec.chords.length - 2));
      if (on(pat.kick) && L('base')) {
        I.kick(e, t, 1);
        e.pump(t, s.sidechain * (0.6 + 0.4 * I0), sd * 3.2);
      }
      if (rollBar) {
        const every = lastBar ? (st >= 8 ? 1 : 2) : 4;
        if (st % every === 0 && L('base')) I.snare(e, t, 0.3 + 0.6 * ((bar * 16 + st) / (sec.chords.length * 16)), 0.15);
      } else if (I0 > 0.12 && L('drive')) {
        if (on(pat.snare)) I.snare(e, t, 0.9);
        if (on(pat.clap)) I.clap(e, t, 0.9);
      }
      if (I0 > 0.28 && !rollBar && L('drive')) {
        if (on(pat.hat)) I.hat(e, t, (st % 4 === 0 ? 0.9 : 0.6) * (0.85 + Math.random() * 0.3), false, st % 2 ? 0.25 : -0.25);
      }
      if (I0 > 0.5 && on(pat.open) && L('drive')) I.hat(e, t, 0.7, true, 0.3);
      // rock: crash on the one in the chorus every other bar
      if (s.id === 'rock' && sec.drums === 'chorus' && st === 0 && bar % 2 === 0 && bar > 0 && I0 > 0.4 && L('drive')) I.cymbal(e, t, 0.45);
      // pre-drop gap: EDM build stops dead for the last beat
    }

    // ---- bass ----
    if (sec.bass !== 'none' && (!race || I0 > 0.05) && L('base')) {
      const p = s.bassPat[sec.bass];
      const c = p[st];
      if (c !== '.') {
        let len = 1; while (st + len < 16 && p[st + len] === '.') len++;
        len = Math.min(len, s.bassKind === 'sub' ? 2 : 3);
        // approach note into the next chord on the last 16th
        const r = st === 15 && nextRoot !== root ? nextRoot : root;
        const m = bassMidi(s.key, r) + (c === 'O' ? 12 : c === 'F' ? 7 : 0);
        I.bass(e, t, m, len * sd * 0.92, s.bassKind, 0.9);
      }
    }

    // ---- comping ----
    const gate = (x: string) => x[st] === 'x';
    const pcRoot = 40 + ((bassMidi(s.key, root) - 40) % 12 + 12) % 12; // power chords sit around E2..D#3
    if (L('base')) switch (sec.comp) {
      case 'pad':
        if (st === 0) I.pad(e, t, chord, bd * 0.98, race ? 0.9 : 0.8, race ? 1600 + 2600 * energy : 1300);
        break;
      case 'stab':
        if (gate('x..x..x...x.x...')) I.supersaw(e, t, chord.map((m) => m + 12), sd * (st === 0 ? 2.5 : 1.6), 0.9 + 0.3 * I0, 3000 + 5000 * I0);
        if (st === 0) I.pad(e, t, chord, bd, 0.5, 900);
        break;
      case 'chug':
        if (st % 2 === 0) {
          const accent = st === 0 || st === 6 || st === 12;
          I.powerChord(e, t, pcRoot, accent ? sd * 3 : sd * 1.2, accent ? 1 : 0.8, !accent);
        }
        break;
      case 'strum':
        if (st === 0) I.powerChord(e, t, pcRoot, sd * 5.5, 1.05);
        else if (st === 6) I.powerChord(e, t, pcRoot, sd, 0.8, true);
        else if (st === 8) I.powerChord(e, t, pcRoot, sd * 7.5, 1);
        break;
      case 'pluck':
        if (gate('x..x..x.x..x..x.')) I.pluck(e, t, chord[(st >> 1) % chord.length] + 12, sd * 1.5, 0.9, 0, 'sawtooth');
        break;
      default:
    }

    // ---- arpeggio (16ths in the race, 8ths in the calm loop) ----
    if (sec.arp && (race || st % 2 === 0) && L('base')) {
      const tones = [...chord, ...chord.map((m) => m + 12)];
      const order = [0, 1, 2, 3, 4, 3, 2, 1];
      const idx = order[(race ? st : st >> 1) % 8] % tones.length;
      const hasMel = !!sec.melody && I0 > 0.35;
      const v = (race ? 0.55 + 0.35 * I0 : 0.6) * (hasMel ? 0.6 : 1);
      I.pluck(e, t, tones[idx] + 12, sd * (race ? 1 : 2), v, st % 2 ? 0.35 : -0.35, s.id === 'edm' ? 'sawtooth' : 'square');
    }

    // ---- melody ----
    if (sec.melody && race && I0 > 0.3 && L('lead')) {
      const mbar: Note[] = sec.melody[bar % sec.melody.length];
      const oct = sec.melodyOctave ?? (s.id === 'rock' ? -1 : 0);
      for (const [nst, deg, len] of mbar) {
        if (nst !== st) continue;
        const m = s.key + oct * 12 + degToSemi(deg);
        const vol = (sec.melodyVol ?? 1) * (0.75 + 0.25 * I0);
        if (sec.melodyVoice === 'pluck') I.pluck(e, t, m, len * sd, vol * 1.3, 0, 'triangle');
        else {
          I.lead(e, t, m, len * sd * 0.95, s.lead, vol);
          // second chorus: octave double for lift
          if (sec.name.endsWith('2') && s.lead !== 'guitar') I.lead(e, t, m + 12, len * sd * 0.95, s.lead, vol * 0.35);
          if (sec.name.endsWith('2') && s.lead === 'guitar') I.lead(e, t, m - 12, len * sd * 0.95, s.lead, vol * 0.45);
        }
      }
    }
  }
}
