/** Solo ranking: shared between the relay (validation, storage) and the game (display). */

/** Entries shown per list. */
export const LB_TOP = 100;
export const NAME_MAX = 12;
/** A run receipt (token) is valid this long. */
export const TOKEN_TTL_MS = 6 * 3600_000;
/** Fastest believable average speed for a whole run (m/s); real cruise is ~23, steep slopes ~28. */
export const MAX_AVG_SPEED = 40;
/** Records shorter than this are not worth ranking. */
export const MIN_DIST = 20;
export const MAX_DIST = 100_000;

export type Period = 'week' | 'all';
export interface ScoreRow { id: number; name: string; dist: number; at: number }
export interface BoardResponse { period: Period; rows: ScoreRow[]; total: number; resetsAt: number }
/** One entry per player: their best distance this week and all-time (names are the latest one they used). */
export interface SubmitResult {
  ok: true; id: number;
  weekRank: number; allRank: number; weekTotal: number; allTotal: number;
  weekBest: number; allBest: number;          // the player's recorded bests after this run
  newWeekBest: boolean; newAllBest: boolean;  // did this run improve them?
}
/** A player is told apart by a random secret kept on their device (no login): 32..64 hex characters. */
export const PID_RE = /^[0-9a-f]{32,64}$/;
export type SubmitError = { ok: false; error: 'token' | 'invalid' | 'toofast' | 'rate' };

const HOUR = 3600_000, DAY = 24 * HOUR, WEEK = 7 * DAY, JST = 9 * HOUR;
/** Weeks start Monday 00:00 Japan time. (1970-01-01 was a Thursday, 4 days after a Monday.) */
export function weekIndex(ms: number): number { return Math.floor((ms + JST - 4 * DAY) / WEEK); }
/** When the week containing `ms` ends (the next Monday 00:00 JST), in epoch ms. */
export function weekEnd(ms: number): number { return (weekIndex(ms) + 1) * WEEK - JST + 4 * DAY; }

/** Trim, drop control / invisible characters, cap the length. */
export function cleanName(s: unknown): string {
  const t = typeof s === 'string' ? s : '';
  // \p{C} = control/format/unassigned, \p{Z} = every kind of space and separator
  const flat = t.normalize('NFKC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  const out = Array.from(flat).slice(0, NAME_MAX).join('').trim();
  return out || 'rider';
}

/** Is a claimed distance plausible for the time since the run receipt was issued? */
export function checkScore(dist: unknown, elapsedMs: number): 'ok' | 'invalid' | 'toofast' {
  if (typeof dist !== 'number' || !Number.isInteger(dist) || dist < MIN_DIST || dist > MAX_DIST) return 'invalid';
  if (dist > MAX_AVG_SPEED * (elapsedMs / 1000) + 30) return 'toofast';
  return 'ok';
}
