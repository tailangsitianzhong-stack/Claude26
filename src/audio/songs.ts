import type { StyleId } from './engine';
import type { BassKind, LeadKind } from './instruments';

/**
 * Songs as data. Pitches are major-scale degrees relative to the key's tonic (0 = do, 7 = do an octave up,
 * negatives go below), so every note is in key by construction. Chords are given by their root degree per bar.
 */
export const MAJOR = [0, 2, 4, 5, 7, 9, 11];
export function degToSemi(deg: number): number {
  const o = Math.floor(deg / 7), d = ((deg % 7) + 7) % 7;
  return o * 12 + MAJOR[d];
}

/** [step in bar (0..15), degree, length in 16ths] */
export type Note = [number, number, number];

export type DrumKind = 'none' | 'intro' | 'verse' | 'chorus' | 'build' | 'half';
export type CompKind = 'none' | 'pad' | 'stab' | 'chug' | 'strum' | 'pluck';
export interface Section {
  name: string;
  chords: number[];            // root degree per bar (length = number of bars)
  drums: DrumKind;
  bass: 'none' | 'verse' | 'chorus';
  comp: CompKind;
  arp?: boolean;
  melody?: Note[][];           // per bar (cycled)
  melodyVoice?: 'lead' | 'pluck';
  melodyVol?: number;
  melodyOctave?: number;
  riser?: 'section' | 'last2';
  energy: number;              // 0..1 musical intensity of this part
}
export interface DrumPattern { kick: string; snare: string; hat: string; open: string; clap?: string }
export interface Style {
  id: StyleId;
  label: string;
  bpm: number;
  key: number;                 // midi of the melody tonic
  lead: LeadKind;
  bassKind: BassKind;
  sidechain: number;           // 0..1 pump depth
  drums: Partial<Record<DrumKind, DrumPattern>>;
  bassPat: { verse: string; chorus: string };   // R root, O octave, F fifth, . rest (16 chars)
  order: Section[];
  loopFrom: number;
  calm: Section;               // title / lobby / results loop
  fanfare: Note[];
}

const rep = <T>(a: T[], n: number): T[] => Array.from({ length: n }, () => a).flat();

// ======================= Synth-pop: bright, 140 BPM, D major =======================
const spVerse: Note[][] = [
  [[0, 2, 2], [2, 2, 2], [4, 4, 2], [6, 2, 2], [8, 0, 4], [12, 1, 4]],
  [[0, 1, 2], [2, 2, 2], [4, 1, 2], [6, -1, 6], [12, -3, 4]],
  [[0, 0, 2], [2, 0, 2], [4, 2, 2], [6, 4, 4], [10, 2, 2], [12, 0, 4]],
  [[0, -2, 4], [4, 0, 4], [8, 1, 8]],
  [[0, 2, 2], [2, 2, 2], [4, 4, 2], [6, 2, 2], [8, 0, 4], [12, 1, 4]],
  [[0, 1, 2], [2, 2, 2], [4, 1, 2], [6, -1, 6], [12, -3, 4]],
  [[0, 0, 2], [2, 0, 2], [4, 2, 2], [6, 4, 4], [10, 2, 2], [12, 0, 4]],
  [[0, 3, 4], [4, 2, 4], [8, 1, 8]],
];
const spChorus: Note[][] = [
  [[0, 5, 3], [3, 5, 3], [6, 4, 2], [8, 5, 4], [12, 7, 4]],
  [[0, 8, 3], [3, 7, 3], [6, 6, 2], [8, 4, 6], [14, 4, 2]],
  [[0, 4, 2], [2, 6, 2], [4, 7, 2], [6, 6, 4], [10, 4, 2], [12, 2, 4]],
  [[0, 5, 6], [6, 4, 2], [8, 2, 2], [10, 4, 2], [12, 5, 4]],
  [[0, 5, 3], [3, 5, 3], [6, 4, 2], [8, 5, 4], [12, 9, 4]],
  [[0, 8, 4], [4, 7, 2], [6, 8, 2], [8, 9, 4], [12, 8, 4]],
  [[0, 7, 8], [8, 4, 2], [10, 5, 2], [12, 6, 4]],
  [[0, 7, 12]],
];
const synthpop: Style = {
  id: 'synthpop', label: 'シンセポップ', bpm: 140, key: 74, lead: 'synth', bassKind: 'pluck', sidechain: 0.35,
  drums: {
    intro: { kick: 'x.......x.......', snare: '................', hat: '..x...x...x...x.', open: '................' },
    verse: { kick: 'x.....x.x.......', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', open: '..............x.' },
    chorus: { kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx', open: '..x...x...x...x.' },
    half: { kick: 'x.........x.....', snare: '........x.......', hat: 'x...x...x...x...', open: '................' },
    build: { kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', open: '................' },
  },
  bassPat: { verse: 'R.R.O.R.R.R.O.R.', chorus: 'R.ROR.ROR.ROR.RO' },
  order: [
    { name: 'intro', chords: [0, 3, 5, 4], drums: 'intro', bass: 'none', comp: 'pad', arp: true, energy: 0.4 },
    { name: 'A', chords: [0, 4, 5, 3, 0, 4, 5, 3], drums: 'verse', bass: 'verse', comp: 'pad', arp: true, melody: spVerse, melodyVol: 0.75, energy: 0.6 },
    { name: 'B', chords: [3, 4, 2, 5, 3, 4, 0, 4], drums: 'build', bass: 'verse', comp: 'pad', arp: true, riser: 'last2', energy: 0.75 },
    { name: 'chorus', chords: [3, 4, 2, 5, 3, 4, 0, 0], drums: 'chorus', bass: 'chorus', comp: 'pad', arp: true, melody: spChorus, energy: 1 },
    { name: 'chorus2', chords: [3, 4, 2, 5, 3, 4, 0, 0], drums: 'chorus', bass: 'chorus', comp: 'pad', arp: true, melody: spChorus, melodyOctave: 0, energy: 1 },
    { name: 'break', chords: [5, 3, 0, 4], drums: 'half', bass: 'verse', comp: 'pad', arp: true, energy: 0.5 },
  ],
  loopFrom: 1,
  calm: { name: 'calm', chords: [0, 3, 5, 4], drums: 'none', bass: 'none', comp: 'pad', arp: true, energy: 0.2 },
  fanfare: [[0, 0, 2], [2, 2, 2], [4, 4, 2], [6, 7, 10]],
};

// ======================= Guitar rock: driving, 150 BPM, E major =======================
const rkRiff: Note[][] = [
  [[0, 0, 2], [2, 0, 2], [4, 7, 2], [6, 0, 2], [8, 4, 2], [10, 0, 2], [12, 5, 2], [14, 4, 2]],
  [[0, 0, 2], [2, 0, 2], [4, 7, 2], [6, 0, 2], [8, 4, 2], [10, 0, 2], [12, 5, 2], [14, 4, 2]],
  [[0, 3, 2], [2, 3, 2], [4, 10, 2], [6, 3, 2], [8, 7, 2], [10, 3, 2], [12, 8, 2], [14, 7, 2]],
  [[0, 4, 2], [2, 4, 2], [4, 11, 2], [6, 4, 2], [8, 8, 2], [10, 4, 2], [12, 6, 2], [14, 8, 2]],
];
const rkChorus: Note[][] = [
  [[0, 4, 4], [4, 4, 2], [6, 5, 2], [8, 4, 4], [12, 2, 4]],
  [[0, 4, 4], [4, 1, 2], [6, 2, 2], [8, 1, 8]],
  [[0, 0, 2], [2, 2, 2], [4, 4, 4], [8, 5, 4], [12, 4, 4]],
  [[0, 3, 6], [6, 2, 2], [8, 0, 8]],
  [[0, 4, 4], [4, 4, 2], [6, 5, 2], [8, 7, 4], [12, 9, 4]],
  [[0, 8, 6], [6, 7, 2], [8, 6, 4], [12, 4, 4]],
  [[0, 5, 4], [4, 7, 4], [8, 5, 4], [12, 3, 4]],
  [[0, 4, 8], [8, 6, 4], [12, 8, 4]],
];
const rock: Style = {
  id: 'rock', label: 'ロック', bpm: 150, key: 76, lead: 'guitar', bassKind: 'drive', sidechain: 0,
  drums: {
    intro: { kick: 'x.x...x.x.x...x.', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', open: '................' },
    verse: { kick: 'x..x..x.x..x....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', open: '................' },
    chorus: { kick: 'x.x...x.x.x...x.', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', open: '..............x.' },
    half: { kick: 'x.........x.....', snare: '........x.......', hat: 'x.x.x.x.x.x.x.x.', open: '................' },
    build: { kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', open: '................' },
  },
  bassPat: { verse: 'R.R.R.R.R.R.R.R.', chorus: 'R.R.R.R.R.R.O.R.' },
  order: [
    { name: 'intro', chords: [0, 0, 3, 4], drums: 'intro', bass: 'chorus', comp: 'chug', melody: rkRiff, melodyOctave: -1, melodyVol: 0.8, energy: 0.8 },
    { name: 'verse', chords: [0, 0, 3, 3, 5, 5, 4, 4], drums: 'verse', bass: 'verse', comp: 'chug', energy: 0.6 },
    { name: 'pre', chords: [3, 4, 5, 4], drums: 'build', bass: 'verse', comp: 'strum', riser: 'section', energy: 0.75 },
    { name: 'chorus', chords: [0, 4, 5, 3, 0, 4, 3, 4], drums: 'chorus', bass: 'chorus', comp: 'strum', melody: rkChorus, melodyOctave: -1, energy: 1 },
    { name: 'chorus2', chords: [0, 4, 5, 3, 0, 4, 3, 4], drums: 'chorus', bass: 'chorus', comp: 'strum', melody: rkChorus, melodyOctave: -1, energy: 1 },
    { name: 'riff', chords: [0, 0, 3, 4], drums: 'chorus', bass: 'chorus', comp: 'chug', melody: rkRiff, melodyOctave: -1, melodyVol: 0.8, energy: 0.8 },
  ],
  loopFrom: 1,
  calm: { name: 'calm', chords: [0, 3, 5, 4], drums: 'none', bass: 'none', comp: 'pad', arp: true, energy: 0.2 },
  fanfare: [[0, 0, 2], [2, 4, 2], [4, 7, 2], [6, 9, 10]],
};

// ======================= EDM (progressive house): 128 BPM, C major, vi-IV-I-V =======================
const hookRhythm: [number, number][] = [[0, 3], [3, 3], [6, 2], [8, 2], [10, 2], [12, 2], [14, 2]];
const hook = (degs: number[]): Note[] => hookRhythm.map(([s, l], i) => [s, degs[i], l]);
const edmHook: Note[][] = [
  hook([9, 9, 8, 7, 8, 9, 7]), hook([8, 8, 7, 5, 7, 8, 5]), hook([7, 7, 6, 4, 6, 7, 4]), hook([6, 6, 7, 8, 9, 8, 6]),
  hook([9, 9, 8, 7, 8, 9, 7]), hook([8, 8, 7, 5, 7, 8, 5]), hook([7, 7, 6, 4, 6, 7, 4]), hook([8, 8, 9, 11, 9, 8, 7]),
];
const VI_IV_I_V = [5, 3, 0, 4];
const edm: Style = {
  id: 'edm', label: 'EDM', bpm: 128, key: 72, lead: 'saw', bassKind: 'sub', sidechain: 0.7,
  drums: {
    intro: { kick: 'x...x...x...x...', snare: '................', hat: '................', open: '..x...x...x...x.' },
    chorus: { kick: 'x...x...x...x...', snare: '................', clap: '....x.......x...', hat: 'xxxxxxxxxxxxxxxx', open: '..x...x...x...x.' },
    build: { kick: 'x...x...x...x...', snare: '................', hat: '..x...x...x...x.', open: '................' },
  },
  bassPat: { verse: '..R...R...R...R.', chorus: '..R.R.R...R.R.RO' },
  order: [
    { name: 'intro', chords: VI_IV_I_V, drums: 'intro', bass: 'verse', comp: 'pluck', energy: 0.5 },
    { name: 'build', chords: VI_IV_I_V, drums: 'build', bass: 'none', comp: 'pad', arp: true, riser: 'section', energy: 0.7 },
    { name: 'drop', chords: rep(VI_IV_I_V, 2), drums: 'chorus', bass: 'chorus', comp: 'stab', melody: edmHook, energy: 1 },
    { name: 'drop2', chords: rep(VI_IV_I_V, 2), drums: 'chorus', bass: 'chorus', comp: 'stab', melody: edmHook, melodyOctave: 0, energy: 1 },
    { name: 'breakdown', chords: rep(VI_IV_I_V, 2), drums: 'none', bass: 'none', comp: 'pad', arp: true, melody: edmHook, melodyVoice: 'pluck', energy: 0.35 },
    { name: 'build2', chords: VI_IV_I_V, drums: 'build', bass: 'none', comp: 'pad', arp: true, riser: 'section', energy: 0.7 },
  ],
  loopFrom: 2,
  calm: { name: 'calm', chords: VI_IV_I_V, drums: 'none', bass: 'none', comp: 'pad', arp: true, energy: 0.2 },
  fanfare: [[0, 0, 2], [2, 4, 2], [4, 7, 2], [6, 11, 10]],
};

export const STYLES: Record<StyleId, Style> = { synthpop, rock, edm };
export const STYLE_IDS: StyleId[] = ['synthpop', 'rock', 'edm'];

/** Chord tones (midi) voiced into a fixed window around the key, so chords move smoothly. */
export function chordMidis(key: number, rootDeg: number, seventh = false): number[] {
  const degs = seventh ? [rootDeg, rootDeg + 2, rootDeg + 4, rootDeg + 6] : [rootDeg, rootDeg + 2, rootDeg + 4];
  const lo = key - 17, hi = key - 4;
  return degs.map((d) => {
    let m = key - 12 + degToSemi(d);
    while (m > hi) m -= 12;
    while (m < lo) m += 12;
    return m;
  }).sort((a, b) => a - b);
}

export function bassMidi(key: number, rootDeg: number): number {
  let m = key - 36 + degToSemi(rootDeg);
  while (m > key - 26) m -= 12;
  while (m < key - 38) m += 12;
  return m;
}
