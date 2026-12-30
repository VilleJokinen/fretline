/** Layout maths for the fretboard panel, free of canvas so it can be tested. */
import type { NoteTrack } from './noteTrack.ts';

export const MAX_FRET = 24;

/** Fret window shown: [lo, hi] inclusive, hi - lo >= MIN_SPAN. */
export interface FretRange {
  lo: number;
  hi: number;
}

export const MIN_SPAN = 5;

/** Fret range of the notes in the beats [from, to), padded by 2 frets; open strings keep fret 0 in view. */
export function fretRange(track: NoteTrack, from: number, to: number, maxFret = MAX_FRET): FretRange {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = Math.max(0, from); i < Math.min(to, track.beats.length); i++) {
    for (const n of track.beats[i]!.notes) {
      if (n.dead) continue;
      lo = Math.min(lo, n.fret);
      hi = Math.max(hi, n.fret);
    }
  }
  if (lo === Infinity) return { lo: 0, hi: Math.min(maxFret, 12) };
  lo = Math.max(0, lo - 2);
  hi = Math.min(maxFret, hi + 2);
  if (lo <= 2) lo = 0;
  if (hi - lo < MIN_SPAN) hi = Math.min(maxFret, lo + MIN_SPAN);
  if (hi - lo < MIN_SPAN) lo = Math.max(0, hi - MIN_SPAN);
  return { lo, hi };
}

/** The neck as it is drawn and clicked, in pixels. */
export interface Neck {
  /** Fret `lo` is behind the first line, or the nut. */
  left: number;
  right: number;
  /** The first and the last string's line. */
  top: number;
  bottom: number;
  /** The line at the far side of a fret; the one before the first is the nut or the window's edge. */
  edge(fret: number): number;
  /** Where a finger's note is drawn: in the middle of its fret, and an open string's beside the nut. */
  fretX(fret: number): number;
  stringY(string: number): number;
}

/** Left of the neck: room for an open string's note. */
const SIDE = 30;
const TOP = 16;
/** Six strings make a neck of 120 px. Four don't lie further apart than this. */
const HEIGHT = 120;
const MAX_GAP = 30;
/** Frets lie as on a guitar, closer and closer, as long as a note has room in the narrowest one. */
const NARROWEST = 22;

export function neck(width: number, range: FretRange, strings: number, flip: boolean): Neck {
  const [left, right] = [SIDE, width - SIDE];
  const first = Math.max(1, range.lo);
  const real = (fret: number) => 1 - 2 ** (-fret / 12);
  const share = (at: (fret: number) => number, fret: number) => (at(fret) - at(first - 1)) / (at(range.hi) - at(first - 1));
  const equal = (fret: number) => fret;
  const at = (right - left) * (1 - share(real, range.hi - 1)) < NARROWEST ? equal : real;
  const edge = (fret: number) => left + share(at, fret) * (right - left);
  const gap = Math.min(MAX_GAP, HEIGHT / Math.max(1, strings - 1));
  const top = TOP + (HEIGHT - gap * (strings - 1)) / 2;
  return {
    left,
    right,
    top,
    bottom: top + gap * (strings - 1),
    edge,
    fretX: (fret) => (fret < first ? SIDE / 2 : (edge(fret - 1) + edge(fret)) / 2),
    stringY: (string) => top + gap * (flip ? strings - string : string - 1),
  };
}

/** The string and the fret under a point: the nearest string, and the fret it is in (left of the nut: 0). Null off the neck. */
export function fretAtPoint(
  width: number,
  range: FretRange,
  strings: number,
  flip: boolean,
  x: number,
  y: number,
): { string: number; fret: number } | null {
  if (strings < 1) return null;
  const n = neck(width, range, strings, flip);
  if (x < 0 || x > n.right || y < n.top - TOP || y > n.bottom + TOP) return null;
  let string = 1;
  for (let s = 2; s <= strings; s++) if (Math.abs(n.stringY(s) - y) < Math.abs(n.stringY(string) - y)) string = s;
  let fret = Math.max(1, range.lo);
  if (x < n.left) return { string, fret: range.lo === 0 ? 0 : fret };
  while (fret < range.hi && x > n.edge(fret)) fret++;
  return { string, fret };
}

/** Frets that carry position dots. */
export const DOT_FRETS = [3, 5, 7, 9, 15, 17, 19, 21];
export const DOUBLE_DOT_FRETS = [12, 24];
