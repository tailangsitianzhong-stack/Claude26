/**
 * Wire protocol between the game and the relay (JSON text frames).
 * Positions are sent in road coordinates; every client rebuilds the same course from the room seed.
 */
export const MAX_ROOM = 6;
export const SEND_HZ = 10;
/** Race length (m). */
export const GOAL_M = 2000;
/** Matchmaking: start once this many are waiting, or after LOBBY_WAIT_MS with at least 2. */
export const LOBBY_WAIT_MS = 10_000;
export const COUNTDOWN_MS = 4_000;
/** After the first finisher, the others get this long before results are final. */
export const FINISH_GRACE_MS = 45_000;
/** Hard cap on a race. */
export const RACE_TIMEOUT_MS = 6 * 60_000;
/** Fastest believable time (m / (m/s)) — anything quicker is rejected. */
export const MIN_RACE_MS = (GOAL_M / 40) * 1000;

/** Compact rider state: [s, d, h (height above ground), yaw (relative to road), lean, v, flags] */
export type RiderState = [number, number, number, number, number, number, number];
export const FLAG_ALIVE = 1;
export const FLAG_AIR = 2;

export type Phase = 'waiting' | 'racing' | 'done';
export interface Result { id: string; name: string; time: number }

export type ClientMsg =
  | { t: 'hello'; name: string; expect?: number }
  | { t: 'st'; p: RiderState }
  | { t: 'ready' }
  | { t: 'fin'; time: number };

export type ServerMsg =
  | { t: 'welcome'; id: string; seed: number; peers: { id: string; name: string }[]; phase: Phase; startIn: number | null; results: Result[] }
  | { t: 'join'; id: string; name: string }
  | { t: 'leave'; id: string }
  | { t: 'st'; id: string; p: RiderState }
  | { t: 'full' }
  | { t: 'ready'; id: string }
  | { t: 'start'; startIn: number }
  | { t: 'result'; results: Result[] }
  | { t: 'end'; results: Result[] }
  | { t: 'reset'; seed: number };

/** Lobby (matchmaking) messages. */
export type LobbyMsg =
  | { t: 'queue'; n: number }
  | { t: 'match'; room: string; expect: number };
