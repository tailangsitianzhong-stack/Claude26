import { DurableObject } from 'cloudflare:workers';
import {
  BoardResponse, checkScore, cleanName, LB_TOP, PID_RE, Period, ScoreRow, SubmitError, SubmitResult, TOKEN_TTL_MS, weekEnd, weekIndex,
} from '../../shared/leaderboard';

interface LbEnv { ADMIN_KEY?: string }

/** Per-hour limits per client address. */
const LIMITS: Record<string, number> = { start: 60, submit: 30 };
/** Players kept: everyone active in the last KEEP_DAYS days, plus the all-time top KEEP_TOP. */
const KEEP_TOP = 500;
const KEEP_DAYS = 120;

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/**
 * Solo ranking. One global Durable Object with SQLite storage.
 *  POST /rank/start            -> { token }                      (run receipt, single use)
 *  POST /rank/submit           { token, pid, name, dist } -> ranks
 *  GET  /rank?period=week|all  -> top 100
 *  DELETE /rank/player/:id     (admin key header, optional)
 * One entry per player: `pid` is a random secret kept on the player's device; only its hash is stored. The entry
 * holds the best distance this week and the best of all time, and the latest name the player used.
 */
export class Leaderboard extends DurableObject<LbEnv> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: LbEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY AUTOINCREMENT, pid TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        all_dist INTEGER NOT NULL, all_at INTEGER NOT NULL, week INTEGER NOT NULL, week_dist INTEGER NOT NULL, week_at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE INDEX IF NOT EXISTS players_all ON players (all_dist DESC, all_at, id)`);
      this.sql.exec(`CREATE INDEX IF NOT EXISTS players_week ON players (week, week_dist DESC, week_at, id)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS rl (key TEXT PRIMARY KEY, n INTEGER NOT NULL, win INTEGER NOT NULL)`);
      this.migrateRuns(Date.now());
    });
  }

  /**
   * First version stored every run. Fold those into one entry per name (best run), marked `legacy:<name>`:
   * the first submit from a device using that name takes it over. The old table is kept as `scores_old`.
   */
  private migrateRuns(now: number): void {
    const has = this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'scores'`).one().c;
    if (!has) return;
    const week = weekIndex(now);
    this.sql.exec(`INSERT OR IGNORE INTO players (pid, name, all_dist, all_at, week, week_dist, week_at)
      SELECT 'legacy:' || name, name, MAX(dist), MAX(at), -1, 0, 0 FROM scores GROUP BY name`);
    this.sql.exec(`UPDATE players SET week = ?, week_dist = (SELECT MAX(dist) FROM scores s WHERE s.name = players.name AND s.week = ?),
      week_at = (SELECT MAX(at) FROM scores s WHERE s.name = players.name AND s.week = ?)
      WHERE pid LIKE 'legacy:%' AND EXISTS (SELECT 1 FROM scores s WHERE s.name = players.name AND s.week = ?)`, week, week, week, week);
    this.sql.exec(`ALTER TABLE scores RENAME TO scores_old`);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') ?? 'local';
    const now = Date.now();
    try {
      if (req.method === 'GET' && url.pathname === '/rank') return this.board(url.searchParams.get('period') === 'all' ? 'all' : 'week', now);
      if (req.method === 'POST' && url.pathname === '/rank/start') return this.start(ip, now);
      if (req.method === 'POST' && url.pathname === '/rank/submit') return await this.submit(req, ip, now);
      const del = url.pathname.match(/^\/rank\/(?:player|score)\/(\d+)$/);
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
    let body: { token?: unknown; pid?: unknown; name?: unknown; dist?: unknown };
    try {
      const text = await req.text();
      if (text.length > 600) return json({ ok: false, error: 'invalid' } satisfies SubmitError, 400);
      body = JSON.parse(text);
    } catch { return json({ ok: false, error: 'invalid' } satisfies SubmitError, 400); }
    if (typeof body.pid !== 'string' || !PID_RE.test(body.pid)) return json({ ok: false, error: 'invalid' } satisfies SubmitError, 400);
    const tok = typeof body.token === 'string' && /^[0-9a-f]{32}$/.test(body.token) ? body.token : '';
    const row = tok ? this.sql.exec<{ at: number }>(`SELECT at FROM tokens WHERE id = ?`, tok).toArray()[0] : undefined;
    if (!row || now - row.at > TOKEN_TTL_MS) return json({ ok: false, error: 'token' } satisfies SubmitError, 400);
    this.sql.exec(`DELETE FROM tokens WHERE id = ?`, tok);        // single use, whatever the outcome
    const verdict = checkScore(body.dist, now - row.at);
    if (verdict !== 'ok') return json({ ok: false, error: verdict } satisfies SubmitError, 400);
    const dist = body.dist as number, name = cleanName(body.name), week = weekIndex(now);
    const pid = await sha256(body.pid);

    type P = { id: number; all_dist: number; week: number; week_dist: number };
    const find = (col: string, v: string) => this.sql.exec<P & Record<string, SqlStorageValue>>(`SELECT id, all_dist, week, week_dist FROM players WHERE ${col} = ?`, v).toArray()[0];
    let p = find('pid', pid);
    if (!p) {
      // a legacy entry of the same name (from before one-entry-per-player) is taken over by this device
      const old = find('pid', 'legacy:' + name);
      if (old) { this.sql.exec(`UPDATE players SET pid = ? WHERE id = ?`, pid, old.id); p = old; }
    }
    let newAll = false, newWeek = false;
    if (!p) {
      this.sql.exec(`INSERT INTO players (pid, name, all_dist, all_at, week, week_dist, week_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, pid, name, dist, now, week, dist, now);
      newAll = newWeek = true;
    } else {
      newAll = dist > p.all_dist;
      newWeek = p.week !== week || dist > p.week_dist;
      this.sql.exec(`UPDATE players SET name = ? WHERE id = ?`, name, p.id);            // the latest name always wins
      if (newAll) this.sql.exec(`UPDATE players SET all_dist = ?, all_at = ? WHERE id = ?`, dist, now, p.id);
      if (newWeek) this.sql.exec(`UPDATE players SET week = ?, week_dist = ?, week_at = ? WHERE id = ?`, week, dist, now, p.id);
    }
    const me = this.sql.exec<{ id: number; all_dist: number; all_at: number; week_dist: number; week_at: number } & Record<string, SqlStorageValue>>(
      `SELECT id, all_dist, all_at, week_dist, week_at FROM players WHERE pid = ?`, pid).one();
    const count = (q: string, ...b: (string | number)[]) => this.sql.exec<{ c: number }>(q, ...b).one().c;
    // rank = 1 + players with a longer best, or the same best reached earlier
    const result: SubmitResult = {
      ok: true,
      id: me.id,
      weekRank: 1 + count(`SELECT COUNT(*) AS c FROM players WHERE week = ? AND (week_dist > ? OR (week_dist = ? AND (week_at < ? OR (week_at = ? AND id < ?))))`, week, me.week_dist, me.week_dist, me.week_at, me.week_at, me.id),
      allRank: 1 + count(`SELECT COUNT(*) AS c FROM players WHERE all_dist > ? OR (all_dist = ? AND (all_at < ? OR (all_at = ? AND id < ?)))`, me.all_dist, me.all_dist, me.all_at, me.all_at, me.id),
      weekTotal: count(`SELECT COUNT(*) AS c FROM players WHERE week = ?`, week),
      allTotal: count(`SELECT COUNT(*) AS c FROM players`),
      weekBest: me.week_dist, allBest: me.all_dist, newWeekBest: newWeek, newAllBest: newAll,
    };
    // keep the table small: long-inactive players only stay if they are all-time top
    this.sql.exec(`DELETE FROM players WHERE week_at < ? AND all_at < ? AND id NOT IN (SELECT id FROM players ORDER BY all_dist DESC, all_at, id LIMIT ?)`, now - KEEP_DAYS * 86400_000, now - KEEP_DAYS * 86400_000, KEEP_TOP);
    return json(result);
  }

  private board(period: Period, now: number): Response {
    const week = weekIndex(now);
    const rows = period === 'week'
      ? this.sql.exec<ScoreRow & Record<string, SqlStorageValue>>(`SELECT id, name, week_dist AS dist, week_at AS at FROM players WHERE week = ? ORDER BY week_dist DESC, week_at, id LIMIT ?`, week, LB_TOP).toArray()
      : this.sql.exec<ScoreRow & Record<string, SqlStorageValue>>(`SELECT id, name, all_dist AS dist, all_at AS at FROM players ORDER BY all_dist DESC, all_at, id LIMIT ?`, LB_TOP).toArray();
    const total = period === 'week'
      ? this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM players WHERE week = ?`, week).one().c
      : this.sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM players`).one().c;
    return json({ period, rows, total, resetsAt: weekEnd(now) } satisfies BoardResponse);
  }

  private remove(req: Request, id: number): Response {
    const key = this.env.ADMIN_KEY;
    const given = req.headers.get('x-admin-key') ?? '';
    // admin deletes are off unless a key is configured; compare in constant time
    let diff = key ? key.length ^ given.length : 1;
    if (key) for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ (given.charCodeAt(i) || 0);
    if (diff !== 0) return json({ ok: false, error: 'forbidden' }, 403);
    this.sql.exec(`DELETE FROM players WHERE id = ?`, id);
    return json({ ok: true });
  }
}
