import { DurableObject } from 'cloudflare:workers';
import {
  ClientMsg, COUNTDOWN_MS, FINISH_GRACE_MS, LOBBY_WAIT_MS, LobbyMsg, MAX_ROOM, MIN_RACE_MS, Phase,
  RACE_TIMEOUT_MS, Result, RiderState, ServerMsg,
} from '../../shared/protocol';

import { Leaderboard } from './leaderboard';
export { Leaderboard };

export interface Env { ROOMS: DurableObjectNamespace<Room>; LOBBY: DurableObjectNamespace<Lobby>; LEADERBOARD: DurableObjectNamespace<Leaderboard>; ADMIN_KEY?: string }

interface Att { id: string; name: string; hello: boolean; ready: boolean; win: number; count: number }
interface Race { phase: Phase; seed: number; startAt: number; expect: number; results: Result[] }

const MAX_MSG_BYTES = 512;
const MAX_MSGS_PER_SEC = 25;
/** A matched room starts even if not everyone arrived after this long. */
const ARRIVAL_WAIT_MS = 6_000;
const newSeed = () => (Math.random() * 0x7fffffff) | 0;

function upgrade(ctx: DurableObjectState, att: unknown): Response {
  const pair = new WebSocketPair();
  ctx.acceptWebSocket(pair[1]);
  pair[1].serializeAttachment(att);
  return new Response(null, { status: 101, webSocket: pair[0] });
}

/**
 * One room = one Durable Object. It relays positions and referees the race
 * (start time, finish order). Uses the WebSocket Hibernation API so idle rooms cost nothing.
 */
export class Room extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    if (this.open().length >= MAX_ROOM) {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ t: 'full' } satisfies ServerMsg));
      pair[1].close(4001, 'room full');
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const att: Att = { id: crypto.randomUUID().slice(0, 8), name: '', hello: false, ready: false, win: 0, count: 0 };
    return upgrade(this.ctx, att);
  }

  private open(): WebSocket[] {
    return this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.OPEN);
  }
  private players(except?: WebSocket): { ws: WebSocket; a: Att }[] {
    return this.open()
      .filter((w) => w !== except)
      .map((ws) => ({ ws, a: ws.deserializeAttachment() as Att }))
      .filter((p) => p.a?.hello);
  }

  private async race(): Promise<Race | undefined> { return this.ctx.storage.get<Race>('race'); }
  private async save(r: Race): Promise<void> { await this.ctx.storage.put('race', r); }

  private broadcast(from: WebSocket | null, msg: ServerMsg): void {
    const text = JSON.stringify(msg);
    for (const { ws } of this.players(from ?? undefined)) {
      try { ws.send(text); } catch { /* closing */ }
    }
  }

  private async startCountdown(r: Race): Promise<void> {
    r.phase = 'racing';
    r.startAt = Date.now() + COUNTDOWN_MS;
    r.results = [];
    await this.save(r);
    await this.ctx.storage.setAlarm(r.startAt + RACE_TIMEOUT_MS);
    this.broadcast(null, { t: 'start', startIn: COUNTDOWN_MS });
  }

  private async end(r: Race): Promise<void> {
    if (r.phase !== 'racing') return;
    r.phase = 'done';
    await this.save(r);
    await this.ctx.storage.deleteAlarm();
    this.broadcast(null, { t: 'end', results: r.results });
  }

  /** Private rooms: start when everyone present has pressed ready. */
  private async maybeStartPrivate(r: Race): Promise<void> {
    const ps = this.players();
    if (r.phase === 'waiting' && r.expect === 0 && ps.length > 0 && ps.every((p) => p.a.ready)) await this.startCountdown(r);
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > MAX_MSG_BYTES) return;
    const a = ws.deserializeAttachment() as Att;
    const sec = Math.floor(Date.now() / 1000);
    if (a.win !== sec) { a.win = sec; a.count = 0; }
    if (++a.count > MAX_MSGS_PER_SEC) { ws.serializeAttachment(a); return; }
    ws.serializeAttachment(a);

    let msg: ClientMsg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.t === 'st') {
      if (a.hello && Array.isArray(msg.p) && msg.p.length === 7 && msg.p.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        this.broadcast(ws, { t: 'st', id: a.id, p: msg.p as RiderState });
      }
      return;
    }

    if (msg.t === 'hello' && !a.hello) {
      a.hello = true;
      a.name = String(msg.name ?? '').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 12) || 'rider';
      ws.serializeAttachment(a);
      let r = await this.race();
      if (!r) {
        const expect = Math.max(0, Math.min(MAX_ROOM, Number(msg.expect) | 0));
        r = { phase: 'waiting', seed: newSeed(), startAt: 0, expect, results: [] };
        await this.save(r);
        if (expect > 0) await this.ctx.storage.setAlarm(Date.now() + ARRIVAL_WAIT_MS);
      }
      const peers = this.players(ws).map((p) => ({ id: p.a.id, name: p.a.name }));
      ws.send(JSON.stringify({
        t: 'welcome', id: a.id, seed: r.seed, peers, phase: r.phase,
        startIn: r.phase === 'racing' ? r.startAt - Date.now() : null, results: r.results,
      } satisfies ServerMsg));
      this.broadcast(ws, { t: 'join', id: a.id, name: a.name });
      if (r.phase === 'waiting' && r.expect > 0 && this.players().length >= r.expect) await this.startCountdown(r);
      return;
    }
    if (!a.hello) return;

    if (msg.t === 'ready') {
      const r = await this.race();
      if (!r) return;
      if (r.phase === 'done') {                 // rematch: fresh course for everyone
        r.phase = 'waiting'; r.seed = newSeed(); r.results = []; r.expect = 0;
        await this.save(r);
        for (const p of this.players()) { p.a.ready = false; p.ws.serializeAttachment(p.a); }
        this.broadcast(null, { t: 'reset', seed: r.seed });
      }
      if (r.phase !== 'waiting') return;
      a.ready = true;
      ws.serializeAttachment(a);
      this.broadcast(null, { t: 'ready', id: a.id });
      await this.maybeStartPrivate(r);
      return;
    }

    if (msg.t === 'fin') {
      const r = await this.race();
      if (!r || r.phase !== 'racing' || r.results.some((x) => x.id === a.id)) return;
      const elapsed = Date.now() - r.startAt;
      const time = Number(msg.time);
      // trust the client's clock, but only within what the server itself observed
      if (!Number.isFinite(time) || time < MIN_RACE_MS || time > elapsed + 2000) return;
      r.results.push({ id: a.id, name: a.name, time: Math.round(time) });
      r.results.sort((x, y) => x.time - y.time);
      await this.save(r);
      this.broadcast(null, { t: 'result', results: r.results });
      const ps = this.players();
      if (ps.every((p) => r.results.some((x) => x.id === p.a.id))) await this.end(r);
      else if (r.results.length === 1) await this.ctx.storage.setAlarm(Date.now() + FINISH_GRACE_MS);
    }
  }

  async alarm(): Promise<void> {
    const r = await this.race();
    if (!r) return;
    if (r.phase === 'waiting' && r.expect > 0 && this.players().length > 0) await this.startCountdown(r);
    else if (r.phase === 'racing') await this.end(r);
  }

  async webSocketClose(ws: WebSocket): Promise<void> { await this.left(ws); }
  async webSocketError(ws: WebSocket): Promise<void> { await this.left(ws); }

  private async left(ws: WebSocket): Promise<void> {
    const a = ws.deserializeAttachment() as Att | null;
    try { ws.close(1000, 'bye'); } catch { /* already closed */ }
    if (a?.hello) this.broadcast(ws, { t: 'leave', id: a.id });
    const rest = this.players(ws);
    if (rest.length === 0) { await this.ctx.storage.deleteAll(); return; } // empty room: forget everything
    const r = await this.race();
    if (!r) return;
    if (r.phase === 'racing' && r.results.length > 0 && rest.every((p) => r.results.some((x) => x.id === p.a.id))) await this.end(r);
    else await this.maybeStartPrivate(r);
  }
}

/** Single global matchmaking queue. Matched players are handed a fresh room id and disconnected. */
export class Lobby extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const res = upgrade(this.ctx, { at: Date.now(), matched: false });
    await this.tick();
    return res;
  }

  private waiting(): { ws: WebSocket; at: number }[] {
    return this.ctx.getWebSockets()
      .filter((w) => w.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, ...(ws.deserializeAttachment() as { at: number; matched: boolean }) }))
      .filter((w) => !w.matched)
      .sort((x, y) => x.at - y.at);
  }

  private async tick(): Promise<void> {
    let q = this.waiting();
    const now = Date.now();
    while (q.length >= MAX_ROOM || (q.length >= 2 && now - q[0].at >= LOBBY_WAIT_MS)) {
      const group = q.slice(0, MAX_ROOM);
      const room = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      for (const g of group) {
        g.ws.serializeAttachment({ at: g.at, matched: true });
        g.ws.send(JSON.stringify({ t: 'match', room, expect: group.length } satisfies LobbyMsg));
        g.ws.close(1000, 'matched');
      }
      q = q.slice(group.length);
    }
    const text = JSON.stringify({ t: 'queue', n: q.length } satisfies LobbyMsg);
    for (const w of q) { try { w.ws.send(text); } catch { /* closing */ } }
    if (q.length >= 2) await this.ctx.storage.setAlarm(q[0].at + LOBBY_WAIT_MS);
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm(): Promise<void> { await this.tick(); }
  async webSocketMessage(): Promise<void> { /* clients never need to talk to the lobby */ }
  async webSocketClose(ws: WebSocket): Promise<void> {
    try { ws.close(1000, 'bye'); } catch { /* closed */ }
    await this.tick();
  }
  async webSocketError(ws: WebSocket): Promise<void> { await this.webSocketClose(ws); }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS', 'access-control-allow-headers': 'content-type, x-admin-key', 'access-control-max-age': '86400' };

/** Ranking API: browsers on other origins (the game on GitHub Pages) call it directly. */
async function rank(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  // read the body here and forward a fresh request: the storage object may answer without reading it,
  // which the runtime treats as an error
  let body: string | undefined;
  if (req.method === 'POST') {
    body = await req.text();
    if (body.length > 1000) return new Response('too large', { status: 413, headers: CORS });
  }
  const fwd = new Request(req.url, { method: req.method, headers: req.headers, body });
  const res = await env.LEADERBOARD.get(env.LEADERBOARD.idFromName('global')).fetch(fwd);
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9_-]{1,32})$/);
    if (m) return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    if (url.pathname === '/lobby') return env.LOBBY.get(env.LOBBY.idFromName('global')).fetch(req);
    if (url.pathname === '/rank' || url.pathname.startsWith('/rank/')) return rank(req, env);
    if (url.pathname === '/') return new Response('downhill relay ok', { headers: { 'content-type': 'text/plain' } });
    return new Response('not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
