import { ClientMsg, RiderState, SEND_HZ, ServerMsg } from '../shared/protocol';

export interface Snapshot { at: number; p: RiderState }
export interface Peer { id: string; name: string; snaps: Snapshot[] }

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
      // flags and alive state come from the newer sample; numbers are linearly interpolated
      return a.p.map((v, j) => (j === 6 ? b.p[j] : v + (b.p[j] - v) * k)) as RiderState;
    }
  }
  const last = snaps[snaps.length - 1];
  if (t < snaps[0].at) return snaps[0].p;
  // late: extrapolate along the road using the last speed
  const dt = Math.min(MAX_EXTRAP, t - last.at) / 1000;
  const p = [...last.p] as RiderState;
  if (p[6] & 1) p[0] += p[5] * dt;
  return p;
}

/** WebSocket client for the relay. Positions go out at SEND_HZ; incoming states are buffered per peer. */
export class Net {
  ws: WebSocket | null = null;
  id = '';
  seed: number | null = null;
  readonly peers = new Map<string, Peer>();
  status: 'connecting' | 'online' | 'offline' | 'full' = 'connecting';
  onWelcome?: (seed: number) => void;
  private lastSend = 0;

  constructor(private url: string, private name: string) { this.connect(); }

  private connect(): void {
    const ws = (this.ws = new WebSocket(this.url));
    ws.onopen = () => this.send({ t: 'hello', name: this.name });
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(e.data as string); } catch { return; }
      const now = performance.now();
      switch (m.t) {
        case 'welcome':
          this.id = m.id; this.seed = m.seed; this.status = 'online';
          this.peers.clear();
          for (const p of m.peers) this.peers.set(p.id, { ...p, snaps: [] });
          this.onWelcome?.(m.seed);
          break;
        case 'join': this.peers.set(m.id, { id: m.id, name: m.name, snaps: [] }); break;
        case 'leave': this.peers.delete(m.id); break;
        case 'full': this.status = 'full'; break;
        case 'st': {
          let peer = this.peers.get(m.id);
          if (!peer) { peer = { id: m.id, name: '?', snaps: [] }; this.peers.set(m.id, peer); }
          peer.snaps.push({ at: now, p: m.p });
          if (peer.snaps.length > 12) peer.snaps.shift();
          break;
        }
      }
    };
    ws.onclose = () => { if (this.status !== 'full') this.status = 'offline'; this.peers.clear(); };
  }

  private send(m: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Call every frame; actually transmits at SEND_HZ. */
  sendState(now: number, p: RiderState): void {
    if (this.status !== 'online' || now - this.lastSend < 1000 / SEND_HZ) return;
    this.lastSend = now;
    this.send({ t: 'st', p: p.map((v) => Math.round(v * 100) / 100) as RiderState });
  }

  close(): void { this.ws?.close(); }
}
