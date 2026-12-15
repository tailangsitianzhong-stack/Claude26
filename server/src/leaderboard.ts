import { DurableObject } from 'cloudflare:workers';
import {
  BoardResponse, checkScore, cleanName, LB_TOP, Period, ScoreRow, SubmitError, SubmitResult, TOKEN_TTL_MS, weekEnd, weekIndex,
} from '../../shared/leaderboard';

interface LbEnv { ADMIN_KEY?: string }

/** Per-hour limits per client address. */
const LIMITS: Record<string, number> = { start: 60, submit: 30 };
/** Rows kept: current and recent weeks, plus the all-time best. */
const KEEP_ALL_TIME = 500;
const KEEP_WEEKS = 4;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/**
 * Solo ranking. One global Durable Object with SQLite storage.
 *  POST /rank/start            -> { token }                      (run receipt, single use)
 *  POST /rank/submit           { token, name, dist } -> ranks
 *  GET  /rank?period=week|all  -> top 100
 *  DELETE /rank/score/:id      (admin key header, optional)
 */
export class Leaderboard extends DurableObject<LbEnv> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: LbEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, dist INTEGER NOT NULL, at INTEGER NOT NULL, week INTEGER NOT NULL)`);
      this.sql.exec(`CREATE INDEX IF NOT EXISTS scores_dist ON scores (dist DESC, id)`);
      this.sql.exec(`CREATE INDEX IF NOT EXISTS scores_week ON scores (week, dist DESC, id)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS rl (key TEXT PRIMARY KEY, n INTEGER NOT NULL, win INTEGER NOT NULL)`);
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') ?? 'local';
    const now = Date.now();
    try {
      if (req.method === 'GET' && url.pathname === '/rank') return this.board(url.searchParams.get('period') === 'all' ? 'all' : 'week', now);
      if (req.method === 'POST' && url.pathname === '/rank/start') return this.start(ip, now);
      if (req.method === 'POST' && url.pathname === '/rank/submit') return await this.submit(req, ip, now);
      const del = url.pathname.match(/^\/rank\/score\/(\d+)$/);
      if (req.method === 'DELETE' && del) return this.remove(req, Number(del[1]));
    } catch (e) {
      return json({ ok: false, error: 'server', detail: String(e) }, 500);
    }
    return json({ ok: false, error: 'not found' }, 404);
  }

  /** Fixed-window counter: true if still under the limit. */
  private allow(kind: string, ip: string, now: number): boolean {
    const win = Math.floor(now / 3600_000), key = `${kind}:${ip}`;
    const row = this.sql.exec<{ n: number; win: number }>(`SELECT n, win FROM rl WHERE key = ?`, key).toArray()[0];
    if (!row || row.win !== win) { this.sql.exec(`INSERT OR REPLACE INTO rl (key, n, win) VALUES (?, 1, ?)`, key, win); return true; }
    if (row.n >= LIMITS[kind]) return false;
    this.sql.exec(`UPDATE rl SET n = n + 1 WHERE key = ?`, key);
    return true;
  }

  private start(ip: string, now: number): Response {
    if (!this.allow('start', ip, now)) return json({ ok: false, error: 'rate' } satisfies SubmitError, 429);
    this.sql.exec(`DELETE FROM tokens WHERE at < ?`, now - TOKEN_TTL_MS);
    this.sql.exec(`DELETE FROM rl WHERE win < ?`, Math.floor(now / 3600_000) - 2);
    const token = crypto.randomUUID().replace(/-/g, '');
    this.sql.exec(`INSERT INTO tokens (id, at) VALUES (?, ?)`, token, now);
    return json({ ok: true, token });
  }

  private async submit(req: Request, ip: string, now: number): Promise<Response> {
    if (!this.allow('submit', ip, now)) return json({ ok: false, error: 'rate' } satisfies SubmitError, 429);
    let body: { token?: unknown; name?: unknown; dist?: unknown };
    try {
      const text = await req.text();
      if (text.length > 600) return json({ ok: false, error: 'invalid' } satisfies SubmitError, 400);
      body = JSON.parse(text);
    } catch { return json({ ok: false, error: 'invalid' } satisfies SubmitError, 400); }
    const tok = typeof body.token === 'string' && /^[0-9a-f]{32}$/.test(body.token) ? body.token : '';
    const row = tok ? this.sql.exec<{ at: number }>(`SELECT at FROM tokens WHERE id = ?`, tok).toArray()[0] : undefined;
    if (!row || now - row.at > TOKEN_TTL_MS) return json({ ok: false, error: 'token' } satisfies SubmitError, 400);
    this.sql.exec(`DELETE FROM tokens WHERE id = ?`, tok);        // single use, whatever the outcome
    const verdict = checkScore(body.dist, now - row.at);
    if (verdict !== 'ok') return json({ ok: false, error: verdict } satisfies SubmitError, 400);
    const dist = body.dist as number, name = cleanName(body.name), week = weekIndex(now);
    this.sql.exec(`INSERT INTO scores (name, dist, at, week) VALUES (?, ?, ?, ?)`, name, dist, now, week);
    const id = this.sql.exec<{ id: number }>(`SELECT last_insert_rowid() AS id`).one().id;
    const count = (q: string, ...b: (string | number)[]) => this.sql.exec<{ c: number }>(q, ...b).one().c;
    const result: SubmitResult = {
      ok: true,
      id,
      weekRank: 1 + count(`SELECT COUNT(*) AS c FROM scores WHERE week = ? AND (dist > ? OR (dist = ? AND id < ?))`, week, dist, dist, id),
      allRank: 1 + count(`SELECT COUNT(*) AS c FROM scores WHERE dist > ? OR (dist = ? AND id < ?)`, dist, dist, id),
      weekTotal: count(`SELECT COUNT(*) AS c FROM scores WHERE week = ?`, week),
      allTotal: count(`SELECT COUNT(*) AS c FROM scores`),
    };
    // keep the table small: old weeks only survive if they are all-time top scores
    this.sql.exec(`DELETE FROM scores WHERE week < ? AND id NOT IN (SELECT id FROM scores ORDER BY dist DESC, id LIMIT ?)`, week - KEEP_WEEKS, KEEP_ALL_TIME);
    return json(result);
  }

  private board(period: Period, now: number): Response {
    const week = weekIndex(now);
    const rows = period === 'week'
      ? this.sql.exec<ScoreRow & Record<string, SqlStorageValue>>(`SELECT id, name, dist, at FROM scores WHERE week = ? ORDER BY dist DESC, id LIMIT ?`, week, LB_TOP).toArray()
      : this.sql.exec<ScoreRow & Record<string, SqlStorageValue>>(`SELECT id, name, dist, at FROM scores ORDER BY dist DESC, id LIMIT ?`, LB_TOP).toArray();
    const total = period === 'week'
      ? this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM scores WHERE week = ?`, week).one().c
      : this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM scores`).one().c;
    return json({ period, rows, total, resetsAt: weekEnd(now) } satisfies BoardResponse);
  }

  private remove(req: Request, id: number): Response {
    const key = this.env.ADMIN_KEY;
    const given = req.headers.get('x-admin-key') ?? '';
    // admin deletes are off unless a key is configured; compare in constant time
    let diff = key ? key.length ^ given.length : 1;
    if (key) for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ (given.charCodeAt(i) || 0);
    if (diff !== 0) return json({ ok: false, error: 'forbidden' }, 403);
    this.sql.exec(`DELETE FROM scores WHERE id = ?`, id);
    return json({ ok: true });
  }
}
