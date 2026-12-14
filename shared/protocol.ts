/**
 * Wire protocol between the game and the relay (JSON text frames).
 * Positions are sent in road coordinates; every client rebuilds the same course from the room seed.
 */
export const MAX_ROOM = 8;
export const SEND_HZ = 10;

/** Compact rider state: [s, d, h (height above ground), yaw (relative to road), lean, v, flags] */
export type RiderState = [number, number, number, number, number, number, number];
export const FLAG_ALIVE = 1;
export const FLAG_AIR = 2;

export type ClientMsg =
  | { t: 'hello'; name: string }
  | { t: 'st'; p: RiderState };

export type ServerMsg =
  | { t: 'welcome'; id: string; seed: number; peers: { id: string; name: string }[] }
  | { t: 'join'; id: string; name: string }
  | { t: 'leave'; id: string }
  | { t: 'st'; id: string; p: RiderState }
  | { t: 'full' };
