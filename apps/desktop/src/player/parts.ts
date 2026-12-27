/** The part you play, and which others are shown with it: the button beside the song's name and its menu. */
import { tuningWords, type Song } from '@fretline/song-core';

export type PartKind = 'guitar' | 'bass' | 'drums' | 'keys';

export interface PartTrack {
  index: number;
  name: string;
  isPercussion: boolean;
  program: number;
  mine: boolean;
  shown: boolean;
}

/** What a track is played on: as the song says, or by its sound in a file that doesn't. */
export function partKind(t: Pick<PartTrack, 'index' | 'isPercussion' | 'program'>, song: Song | null): PartKind {
  const said = song?.tracks[t.index]?.kind;
  if (said) return said;
  if (t.isPercussion) return 'drums';
  if (t.program >= 24 && t.program <= 31) return 'guitar';
  return t.program >= 32 && t.program <= 39 ? 'bass' : 'keys';
}

/** "E standard", "Drop D, capo 2"; empty for drums and keys. */
export function tuningOf(player: { trackTuning(i: number): number[] | null; trackCapo(i: number): number } | null, t: PartTrack): string {
  const pitches = t.isPercussion ? null : player?.trackTuning(t.index);
  return pitches ? tuningWords(pitches, player!.trackCapo(t.index)) : '';
}

/** The part on the button: your own, the one that is drawn first; without one, what is drawn. */
export function myPart<T extends PartTrack>(tracks: readonly T[]): { track: T; more: number } | null {
  const mine = tracks.filter((t) => t.mine);
  const track = mine.find((t) => t.shown) ?? mine[0] ?? tracks.find((t) => t.shown) ?? tracks[0];
  return track ? { track, more: Math.max(0, mine.length - 1) } : null;
}

type Parts = { mine: Set<number>; shown: Set<number> };

/** Play this one: it is yours and is shown, and what was shown beside your part stays. */
export function playPart(tracks: readonly PartTrack[], index: number): Parts {
  const beside = tracks.filter((t) => t.shown && !t.mine && t.index !== index).map((t) => t.index);
  // Nothing was yours: what was shown was in its place.
  const keep = tracks.some((t) => t.mine) ? beside : [];
  return { mine: new Set([index]), shown: new Set([index, ...keep]) };
}

/** The others of a kind, for "Show bass too". */
export const othersOf = <T extends PartTrack>(tracks: readonly T[], kind: PartKind, song: Song | null): T[] =>
  tracks.filter((t) => t !== myPart(tracks)?.track && !t.mine && partKind(t, song) === kind);

export function showToo(tracks: readonly PartTrack[], which: readonly PartTrack[], on: boolean): Parts {
  const shown = new Set(tracks.filter((t) => t.shown).map((t) => t.index));
  for (const t of which) {
    if (on) shown.add(t.index);
    else shown.delete(t.index);
  }
  return { mine: new Set(tracks.filter((t) => t.mine).map((t) => t.index)), shown };
}
