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

/**
 * Horizontal position of a fret's centre, 0..1 across the window. Frets are
 * equal width (a diagram, not a scale drawing); fret 0 is the nut area left of fret `lo`.
 */
export function fretX(fret: number, range: FretRange): number {
  const slots = range.hi - range.lo + 1 + (range.lo === 0 ? 1 : 0);
  // With the nut shown, slot 0 is the open strings and fret n sits in slot n.
  const slot = range.lo === 0 ? fret : fret - range.lo;
  return (slot + 0.5) / slots;
}

/** Vertical position of a string, 0..1 from the top; `flip` puts the lowest string on top (player's view). */
export function stringY(string: number, strings: number, flip: boolean): number {
  const row = flip ? strings - string : string - 1;
  return (row + 0.5) / strings;
}

/** Frets that carry position dots. */
export const DOT_FRETS = [3, 5, 7, 9, 15, 17, 19, 21];
export const DOUBLE_DOT_FRETS = [12, 24];
