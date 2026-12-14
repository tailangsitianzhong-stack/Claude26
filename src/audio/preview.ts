import { Engine, StyleId, AudioSettings } from './engine';
import { Music } from './music';

/** Offline renders used by the sound test page and to make preview files. */
export interface Cue { at: number; intensity?: number; air?: boolean; crash?: boolean; fanfare?: boolean; count?: number }

export async function renderMusic(style: StyleId, seconds: number, cues: Cue[], sampleRate = 44100): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const settings: AudioSettings = { music: 1, sfx: 1, muted: false, style };
  const e = new Engine(ctx, settings);
  const m = new Music(e, style);
  m.go('calm', 0);
  const sorted = [...cues].sort((a, b) => a.at - b.at);
  let ci = 0;
  for (let t = 0; t < seconds; t += 0.05) {
    while (ci < sorted.length && sorted[ci].at <= t) {
      const c = sorted[ci++];
      if (c.count !== undefined) m.count(c.at, c.count);
      if (c.intensity !== undefined) m.setIntensity(c.intensity);
      if (c.air !== undefined) m.setAir(c.air, c.at);
      if (c.crash) m.crash(c.at);
      if (c.fanfare) m.fanfare(c.at);
    }
    m.scheduleUntil(t + 0.05);
  }
  return ctx.startRendering();
}

/** A ~70 s demo run: title loop, countdown, build-up from slow to flat-out, a jump, and the goal. */
export function demoCues(): Cue[] {
  const cues: Cue[] = [{ at: 0, intensity: 0 }, { at: 5, count: 3 }];
  for (let t = 8; t < 30; t += 0.5) cues.push({ at: t, intensity: 0.3 + 0.7 * (t - 8) / 22 });
  cues.push({ at: 42, air: true }, { at: 43.2, air: false }, { at: 66, fanfare: true });
  return cues;
}

export function toWav(buf: AudioBuffer): ArrayBuffer {
  const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate;
  const out = new ArrayBuffer(44 + n * ch * 2), v = new DataView(out);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { v.setInt16(o, Math.max(-1, Math.min(1, data[c][i])) * 32767, true); o += 2; }
  return out;
}

export function levels(buf: AudioBuffer, from = 0, to = buf.duration): { rms: number; peak: number } {
  const d = buf.getChannelData(0), a = Math.floor(from * buf.sampleRate), b = Math.min(d.length, Math.floor(to * buf.sampleRate));
  let s = 0, p = 0;
  for (let i = a; i < b; i++) { s += d[i] * d[i]; p = Math.max(p, Math.abs(d[i])); }
  return { rms: Math.sqrt(s / Math.max(1, b - a)), peak: p };
}

/** Scripted ride for the bike-sound preview (no music). */
export interface RideFrame { v: number; d: number; pedalling: boolean; grounded: boolean; strain: number; ghostZ?: number }
export function rideScript(t: number): RideFrame & { event?: 'jump' | 'land' | 'crash' } {
  const lerp = (a: number, b: number, x: number) => a + (b - a) * Math.max(0, Math.min(1, x));
  if (t < 4) return { v: lerp(3, 11, t / 4), d: 0, pedalling: true, grounded: true, strain: 0 };
  if (t < 10) return { v: lerp(11, 19, (t - 4) / 6), d: 0, pedalling: false, grounded: true, strain: 0, ghostZ: lerp(25, -30, (t - 5) / 5) };
  if (t < 13) return { v: 18, d: lerp(0, 4, (t - 10) * 2), pedalling: false, grounded: true, strain: 0 };
  if (t < 15) return { v: 18, d: lerp(4, 0, (t - 13) * 2), pedalling: false, grounded: true, strain: 0 };
  if (t < 16.1) return { v: 18, d: 0, pedalling: false, grounded: t < 15, strain: 0 };
  if (t < 20) return { v: 17, d: 0, pedalling: false, grounded: true, strain: t > 17 ? lerp(0.6, 0.97, (t - 17) / 2) : 0 };
  if (t < 22.5) return { v: 15, d: lerp(0, 6.5, (t - 20) * 2), pedalling: false, grounded: true, strain: 0 };
  return { v: t < 23 ? 15 : 0, d: 6.5, pedalling: false, grounded: true, strain: 0 };
}

export async function renderRide(seconds = 26, sampleRate = 44100): Promise<AudioBuffer> {
  const { Ride } = await import('./ride');
  const { GhostVoices } = await import('./ghostvoices');
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const e = new Engine(ctx, { music: 1, sfx: 1, muted: false, style: 'synthpop' });
  const ride = new Ride(e); ride.start(0);
  const gv = new GhostVoices(e);
  const dt = 1 / 60;
  let s = 0, alive = true, wasGrounded = true;
  for (let t = 0; t < seconds; t += dt) {
    const f = rideScript(t);
    if (alive && t >= 23) { alive = false; ride.crash(t, 15); }
    if (wasGrounded && !f.grounded) ride.jump(t, f.v);
    if (!wasGrounded && f.grounded && t > 15) ride.land(t, 0.8);
    wasGrounded = f.grounded;
    s += f.v * dt;
    ride.update(t, dt, { v: f.v, d: f.d, s, alive, pedalling: f.pedalling, cadence: Math.min(1.7, 0.45 + f.v * 0.09), grounded: f.grounded, strain: f.strain });
    gv.update(t, f.ghostZ !== undefined ? [{ id: 'g', x: 2.5, y: 0, z: f.ghostZ, v: 20, pedalling: false, grounded: true, alive: true }] : []);
  }
  return ctx.startRendering();
}
