/**
 * Where what is typed in a field of the details belongs (docs/07): the beat, bar or part the caret was on when the typing
 * began. Meanwhile the caret can move, and a bandmate or a connected program can change the song around it.
 */
import { beatsAt, clampCaret, writtenBars, type Bar, type Caret, type Song } from '@fretline/song-core';
import { sameValue, type EditorSession } from './editor.ts';

export interface EditPlace {
  ed: EditorSession;
  /** The song as it was then. */
  song: Song;
  at: Caret;
}
export type PlaceScope = 'part' | 'bar' | 'beat';

/** Where number `i` of a list is after the list changed. Null when it is gone, or when that can't be told. */
export function follow(was: readonly unknown[], now: readonly unknown[], i: number): number | null {
  let start = 0;
  while (start < was.length && start < now.length && sameValue(was[start], now[start])) start++;
  if (i < start) return i;
  let end = 0;
  while (end < was.length - start && end < now.length - start && sameValue(was.at(-1 - end), now.at(-1 - end))) end++;
  if (i >= was.length - end) return i + now.length - was.length;
  // In the part that changed: the same one somewhere else, or changed where it was.
  const moved = now.slice(start, now.length - end).findIndex((x) => sameValue(x, was[i]));
  if (moved >= 0) return start + moved;
  return was.length === now.length ? i : null;
}

/** The place in the song as it is now. Null when it is no longer there. */
export function placeNow({ song: was, at }: EditPlace, now: Song, scope: PlaceScope): Caret | null {
  if (was === now) return at;
  const from = writtenBars(was)[at.bar];
  const section = from && was.sections[from.sectionIndex];
  if (!from || !section) return null;
  const bars = writtenBars(now);
  const next = now.sections.find((s) => s.id === section.id);
  /** Which time it plays, of the times this part plays. */
  const time = new Set(
    writtenBars(was)
      .filter((b) => b.sectionId === section.id && b.occurrence < from.occurrence)
      .map((b) => b.occurrence),
  ).size;
  const pick = (is: (b: (typeof bars)[number], bar: Bar) => boolean): number | null => {
    const found = bars.filter((b) => is(b, now.sections[b.sectionIndex]!.bars[b.sectionBar]!));
    return found[Math.min(time, found.length - 1)]?.index ?? null;
  };

  let bar: number | null;
  const id = section.bars[from.sectionBar]?.id;
  if (scope === 'part') bar = pick((b) => b.sectionId === section.id && b.sectionBar === 0);
  // Bars of a band's song have names of their own.
  else if (id && now.sections.some((s) => s.bars.some((b) => b.id))) bar = pick((_, b) => b.id === id);
  else {
    const k = next ? follow(section.bars, next.bars, from.sectionBar) : null;
    bar = k === null ? null : pick((b) => b.sectionId === section.id && b.sectionBar === k);
  }
  if (bar === null) return null;
  if (!now.tracks.some((t) => t.id === at.trackId))
    return scope === 'beat' ? null : clampCaret(now, { trackId: now.tracks[0]!.id, bar, beat: 0, string: 1 });
  if (scope !== 'beat') return clampCaret(now, { ...at, bar });
  // What a beat is, not where it is written.
  const beats = (song: Song, i: number) => beatsAt(song, writtenBars(song), at.trackId, i).beats.map(({ src: _, ...beat }) => beat);
  const beat = follow(beats(was, at.bar), beats(now, bar), at.beat);
  return beat === null ? null : { ...at, bar, beat };
}

/** A number as people write it, 92 or 92.5 or 92,5; anything else is NaN. */
export const decimal = (text: string): number => (/^\d+(?:[.,]\d+)?$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : NaN);
