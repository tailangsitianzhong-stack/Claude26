import { DurableObject } from 'cloudflare:workers';
import { ClientMsg, MAX_ROOM, RiderState, ServerMsg } from '../../shared/protocol';

export interface Env { ROOMS: DurableObjectNamespace<Room> }

interface Att { id: string; name: string; hello: boolean; win: number; count: number }

const MAX_MSG_BYTES = 512;
const MAX_MSGS_PER_SEC = 25;

/**
 * One room = one Durable Object. It only relays: no physics, no authority.
 * Uses the WebSocket Hibernation API so idle rooms cost nothing.
 */
export class Room extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    if (this.ctx.getWebSockets().length >= MAX_ROOM) {
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'full' } satisfies ServerMsg));
      server.close(4001, 'room full');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server);
    const att: Att = { id: crypto.randomUUID().slice(0, 8), name: '', hello: false, win: 0, count: 0 };
    server.serializeAttachment(att);
    return new Response(null, { status: 101, webSocket: client });
  }

  private async seed(): Promise<number> {
    let seed = await this.ctx.storage.get<number>('seed');
    if (seed === undefined) {
      seed = (Math.random() * 0x7fffffff) | 0;
      await this.ctx.storage.put('seed', seed);
    }
    return seed;
  }

  private broadcast(from: WebSocket | null, msg: ServerMsg): void {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === from) continue;
      const a = ws.deserializeAttachment() as Att | null;
      if (!a?.hello) continue;
      try { ws.send(text); } catch { /* socket already closing */ }
    }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > MAX_MSG_BYTES) return;
    const a = ws.deserializeAttachment() as Att;
    // crude per-socket rate limit (1 s window)
    const sec = Math.floor(Date.now() / 1000);
    if (a.win !== sec) { a.win = sec; a.count = 0; }
    if (++a.count > MAX_MSGS_PER_SEC) { ws.serializeAttachment(a); return; }

    let msg: ClientMsg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.t === 'hello' && !a.hello) {
      a.hello = true;
      a.name = String(msg.name ?? '').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 12) || 'rider';
      ws.serializeAttachment(a);
      const peers = this.ctx.getWebSockets()
        .filter((o) => o !== ws)
        .map((o) => o.deserializeAttachment() as Att | null)
        .filter((o): o is Att => !!o?.hello)
        .map((o) => ({ id: o.id, name: o.name }));
      ws.send(JSON.stringify({ t: 'welcome', id: a.id, seed: await this.seed(), peers } satisfies ServerMsg));
      this.broadcast(ws, { t: 'join', id: a.id, name: a.name });
      return;
    }
    ws.serializeAttachment(a);
    if (msg.t === 'st' && a.hello && Array.isArray(msg.p) && msg.p.length === 7 && msg.p.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      this.broadcast(ws, { t: 'st', id: a.id, p: msg.p as RiderState });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> { await this.left(ws); }
  async webSocketError(ws: WebSocket): Promise<void> { await this.left(ws); }

  private async left(ws: WebSocket): Promise<void> {
    const a = ws.deserializeAttachment() as Att | null;
    try { ws.close(1000, 'bye'); } catch { /* already closed */ }
    if (a?.hello) this.broadcast(ws, { t: 'leave', id: a.id });
    const others = this.ctx.getWebSockets().filter((o) => o !== ws && o.readyState === WebSocket.OPEN);
    if (others.length === 0) await this.ctx.storage.deleteAll(); // empty room: next visitors get a new course
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9_-]{1,32})$/);
    if (m) return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    if (url.pathname === '/') return new Response('downhill relay ok', { headers: { 'content-type': 'text/plain' } });
    return new Response('not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
