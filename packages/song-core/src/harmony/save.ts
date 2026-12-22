// Saving what the user corrected in the Harmonize dialog (docs/21, H3): a key per section and
// chord labels on the melody track's beats. Both are optional parts of the format; a song that
// never had them keeps working.

import { setBeatProps } from '../edit/notes.ts';
import { beatsAt, writtenBars } from '../edit/locate.ts';
import { EditError } from '../edit/types.ts';
import type { Song } from '../schema.ts';
import { parseKey } from './key.ts';
import { PRODUCT_NAME } from '../product.ts';

export interface HarmonyAnnotations {
  /** The track whose beats carry the chord labels (the melody the harmony follows). */
  track: string;
  /** Key per section id, written to `sections[].key`. Written as given ("Am"); refused when it isn't a key. */
  keys?: Record<string, string>;
  /** Chord labels: the bar (written order), where in it (units from the bar's start) and the symbol; "" removes the label. */
  chords?: { bar: number; offset: number; symbol: string }[];
}

/** Index of the beat of `track` in written bar `bar` that holds `offset` (units from the bar's start). */
function beatIndexAt(song: Song, track: string, bar: number, offset: number): number {
  const { beats } = beatsAt(song, writtenBars(song), track, bar);
  let at = 0;
  for (let i = 0; i < beats.length; i++) {
    if (at + beats[i]!.units > offset) return i;
    at += beats[i]!.units;
  }
  return beats.length - 1;
}

/** The chord labels now on the beats `saveHarmonyAnnotations` would write to ("" for none), to put them back later. */
export function chordLabelsAt(song: Song, track: string, at: { bar: number; offset: number }[]): string[] {
  return at.map((c) => beatsAt(song, writtenBars(song), track, c.bar).beats[beatIndexAt(song, track, c.bar, c.offset)]?.chord ?? '');
}

/**
 * A new song with the keys and chord labels written in. A chord whose offset isn't the start of a
 * beat on the track moves to the beat that contains it.
 */
export function saveHarmonyAnnotations(song: Song, a: HarmonyAnnotations): Song {
  let out = song;
  const keys = Object.entries(a.keys ?? {});
  if (keys.length) {
    for (const [id, k] of keys) {
      if (!out.sections.some((s) => s.id === id)) throw new EditError(`There is no section "${id}".`);
      if (!parseKey(k)) throw new EditError(`"${k}" isn't a key ${PRODUCT_NAME} can read (write it like Am, F#, E dorian).`);
    }
    out = { ...out, sections: out.sections.map((s) => (a.keys![s.id] !== undefined ? { ...s, key: a.keys![s.id]! } : s)) };
  }
  for (const c of a.chords ?? []) {
    const index = beatIndexAt(out, a.track, c.bar, c.offset);
    out = setBeatProps(out, { trackId: a.track, bar: c.bar, beat: index, string: 1 }, { chord: c.symbol.trim() || undefined }).song;
  }
  return out;
}
