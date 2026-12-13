// Carets that survive bandmates' edits (docs/22): a caret is kept as "this bar, this time in
// it" instead of "bar 12, beat 3", so a bar inserted before it doesn't move it to another bar.

import { beatsAt, clampCaret, writtenBars } from '../edit/locate.ts';
import { getIn } from '../edit/tree.ts';
import type { Caret } from '../edit/types.ts';
import type { Bar, Song } from '../schema.ts';
import type { Presence } from './protocol.ts';

/** Where a caret is, by bar id and start unit. `occurrence` tells written repeats of the bar apart. */
export interface Anchor extends Presence {
  occurrence: number;
}

/** The anchor of a caret (null when the bar has no id). */
export function anchorOf(song: Song, caret: Caret): Anchor | null {
  const bars = writtenBars(song);
  const wb = bars[caret.bar];
  if (!wb) return null;
  const id = (getIn(song, wb.barPath) as Bar).id;
  if (!id) return null;
  let occurrence = 0;
  for (let i = 0; i < caret.bar; i++) if (bars[i]!.barPath === wb.barPath) occurrence++;
  let unit = 0;
  try {
    const { beats } = beatsAt(song, bars, caret.trackId, caret.bar);
    for (let i = 0; i < Math.min(caret.beat, beats.length); i++) unit += beats[i]!.units;
  } catch {
    /* track gone */
  }
  return { barId: id, trackId: caret.trackId, unit, string: caret.string, occurrence };
}

/** The caret for an anchor in `song`: the beat that covers its time, in the same written repeat if it still exists. Null when the bar is gone. */
export function caretAt(song: Song, a: Pick<Anchor, 'barId' | 'trackId' | 'unit' | 'string'> & { occurrence?: number }): Caret | null {
  const bars = writtenBars(song);
  const places: number[] = [];
  bars.forEach((wb, i) => {
    if ((getIn(song, wb.barPath) as Bar).id === a.barId) places.push(i);
  });
  if (!places.length || !song.tracks.some((t) => t.id === a.trackId)) return null;
  const bar = places[Math.min(a.occurrence ?? 0, places.length - 1)]!;
  const { beats } = beatsAt(song, bars, a.trackId, bar);
  let at = 0;
  let beat = 0;
  for (let i = 0; i < beats.length; i++) {
    if (at + beats[i]!.units > a.unit) {
      beat = i;
      break;
    }
    at += beats[i]!.units;
    beat = i;
  }
  return clampCaret(song, { trackId: a.trackId, bar, beat, string: a.string }, bars);
}

/** The id of a written bar (null when it has none). */
export function barIdAt(song: Song, written: number): string | null {
  const wb = writtenBars(song)[written];
  return wb ? ((getIn(song, wb.barPath) as Bar).id ?? null) : null;
}

/** Every written bar (index) that shows the bar with this id: more than one when its section repeats. */
export function writtenIndexesOf(song: Song, barId: string): number[] {
  const out: number[] = [];
  writtenBars(song).forEach((wb, i) => {
    if ((getIn(song, wb.barPath) as Bar).id === barId) out.push(i);
  });
  return out;
}
