import { ClientMsg, LobbyMsg, Phase, Result, RiderState, SEND_HZ, ServerMsg } from '../shared/protocol';

export interface Snapshot { at: number; p: RiderState }
export interface Peer { id: string; name: string; ready: boolean; snaps: Snapshot[] }

const INTERP_DELAY = 150;   // ms: render peers slightly in the past so we can interpolate
const MAX_EXTRAP = 300;     // ms: how far to guess ahead when packets are late

/** Interpolated state of a peer at a given local time (null until we have data). */
export function sampleSnaps(snaps: Snapshot[], now: number): RiderState | null {
  if (snaps.length === 0) return null;
  const t = now - INTERP_DELAY;
  for (let i = snaps.length - 1; i > 0; i--) {
    const a = snaps[i - 1], b = snaps[i];
    if (a.at <= t && t <= b.at) {
      const k = (t - a.at) / Math.max(1, b.at - a.at);
      // flags come from the newer sample; numbers are linearly interpolated
      return a.p.map((v, j) => (j === 6 ? b.p[j] : v + (b.p[j] - v) * k)) as RiderState;
    }
  }
  const last = snaps[snaps.length - 1];
  if (t < snaps[0].at) return snaps[0].p;
  const dt = Math.min(MAX_EXTRAP, t - last.at) / 1000;
  const p = [...last.p] as RiderState;
  if (p[6] & 1) p[0] += p[5] * dt;
  return p;
}

export interface RoomEvents {
  welcome?: (m: { seed: number; phase: Phase; startIn: number | null; results: Result[] }) => void;
  start?: (startIn: number) => void;
  result?: (results: Result[]) => void;
  end?: (results: Result[]) => void;
  reset?: (seed: number) => void;
  change?: () => void; // someone joined / left / got ready
  closed?: (full: boolean) => void;
}

/** WebSocket client for one race room. Positions go out at SEND_HZ; incoming states are buffered per peer. */
export class Net {
  ws: WebSocket;
  id = '';
  readonly peers = new Map<string, Peer>();
  status: 'connecting' | 'online' | 'offline' | 'full' = 'connecting';
  meReady = false;
  private lastSend = 0;

  constructor(url: string, name: string, expect: number, on: RoomEvents) {
    const ws = (this.ws = new WebSocket(url));
    ws.onopen = () => this.send({ t: 'hello', name, expect });
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(e.data as string); } catch { return; }
      const now = performance.now();
      switch (m.t) {
        case 'welcome':
          this.id = m.id; this.status = 'online';
          this.peers.clear();
          for (const p of m.peers) this.peers.set(p.id, { ...p, ready: false, snaps: [] });
          on.welcome?.(m);
          on.change?.();
          break;
        case 'join': this.peers.set(m.id, { id: m.id, name: m.name, ready: false, snaps: [] }); on.change?.(); break;
        case 'leave': this.peers.delete(m.id); on.change?.(); break;
        case 'ready': {
          if (m.id === this.id) this.meReady = true;
          const p = this.peers.get(m.id); if (p) p.ready = true;
          on.change?.();
          break;
        }
        case 'full': this.status = 'full'; break;
        case 'start': on.start?.(m.startIn); break;
        case 'result': on.result?.(m.results); break;
        case 'end': on.end?.(m.results); break;
        case 'reset':
          this.meReady = false;
          for (const p of this.peers.values()) { p.ready = false; p.snaps = []; }
          on.reset?.(m.seed); on.change?.();
          break;
        case 'st': {
          const peer = this.peers.get(m.id);
          if (!peer) break;
          peer.snaps.push({ at: now, p: m.p });
          if (peer.snaps.length > 12) peer.snaps.shift();
          break;
        }
      }
    };
    ws.onclose = () => {
      if (this.status !== 'full') this.status = 'offline';
      this.peers.clear();
      on.closed?.(this.status === 'full');
    };
  }

  send(m: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Call every frame; actually transmits at SEND_HZ. */
  sendState(now: number, p: RiderState): void {
    if (this.status !== 'online' || now - this.lastSend < 1000 / SEND_HZ) return;
    this.lastSend = now;
    this.send({ t: 'st', p: p.map((v) => Math.round(v * 100) / 100) as RiderState });
  }

  close(): void { this.ws.onmessage = null; this.ws.onclose = null; this.ws.close(); }
}

/** Matchmaking queue. Calls back with a room id once enough riders are waiting. */
export class LobbyClient {
  private ws: WebSocket;
  constructor(url: string, onQueue: (n: number) => void, onMatch: (room: string, expect: number) => void, onFail: () => void) {
    const ws = (this.ws = new WebSocket(url));
    let matched = false;
    ws.onmessage = (e) => {
      let m: LobbyMsg;
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m.t === 'queue') onQueue(m.n);
      if (m.t === 'match') { matched = true; onMatch(m.room, m.expect); }
    };
    ws.onclose = () => { if (!matched) onFail(); };
  }
  cancel(): void { this.ws.onclose = null; this.ws.close(); }
}
