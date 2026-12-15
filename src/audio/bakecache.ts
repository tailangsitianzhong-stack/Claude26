import type { Baked } from './bake';
import { LAYERS } from './bake';
import type { StyleId } from './engine';
import { STYLES } from './songs';

/**
 * Keeps the last baked song on the device (IndexedDB) so only the very first visit has to render it.
 * One slot: baking another style replaces it. Everything fails soft: no storage just means baking again next time.
 */
/** Bump when the instruments or the baking itself change in a way the song data would not show. */
export const BAKE_VERSION = 1;
const DB = 'dh_bake', STORE = 'song', KEY = 'current';

/** Changes whenever the song data or BAKE_VERSION does, so an old render is never reused. */
export function signature(style: StyleId): string {
  const json = JSON.stringify(STYLES[style]);
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) { h ^= json.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${BAKE_VERSION}:${style}:${h.toString(16)}`;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const wrap = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

interface Stored { sig: string; style: StyleId; loopStart: number; loopEnd: number; rate: number; length: number; stems: Record<string, ArrayBuffer[]> }

export async function loadBaked(style: StyleId): Promise<Baked | null> {
  try {
    const db = await open();
    const rec = (await wrap(db.transaction(STORE).objectStore(STORE).get(KEY))) as Stored | undefined;
    db.close();
    if (!rec || rec.sig !== signature(style)) return null;
    const stems = {} as Baked['stems'];
    for (const l of LAYERS) {
      const buf = new AudioBuffer({ numberOfChannels: 2, length: rec.length, sampleRate: rec.rate });
      rec.stems[l].forEach((ab, ch) => buf.copyToChannel(new Float32Array(ab), ch));
      stems[l] = buf;
    }
    return { style, stems, loopStart: rec.loopStart, loopEnd: rec.loopEnd };
  } catch { return null; }
}

export async function saveBaked(b: Baked): Promise<void> {
  try {
    const first = b.stems.base;
    const rec: Stored = {
      sig: signature(b.style), style: b.style, loopStart: b.loopStart, loopEnd: b.loopEnd, rate: first.sampleRate, length: first.length,
      stems: Object.fromEntries(LAYERS.map((l) => [l, [0, 1].map((ch) => b.stems[l].getChannelData(ch).slice().buffer)])),
    };
    const db = await open();
    await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).put(rec, KEY));
    db.close();
  } catch { /* storage full or blocked: bake again next time */ }
}
