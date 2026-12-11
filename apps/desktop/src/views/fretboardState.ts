/** Which beats the fretboard shows at a given song time, and which fret window. */
import { barIndexAtMs, type Timeline } from '../player/timeline.ts';
import { fretRange, type FretRange } from './fretboardGeometry.ts';
import { beatIndexAt, firstBeatFrom, type NoteTrack } from './noteTrack.ts';

/** Beat sounding at `ms` (filled) and the one after it (hollow); -1 where there is none. */
export function beatsAt(track: NoteTrack, ms: number): { cur: number; next: number } {
  const i = beatIndexAt(track, ms);
  const b = track.beats[i];
  if (b && ms < b.ms + Math.max(b.durMs, 1)) return { cur: i, next: i + 1 < track.beats.length ? i + 1 : -1 };
  const n = firstBeatFrom(track, ms);
  return { cur: -1, next: n < track.beats.length ? n : -1 };
}

/** Fret window for the section playing at `ms` (whole song before the first marker). */
export function rangeAt(track: NoteTrack, tl: Timeline, ms: number, cache: Map<number, FretRange>): FretRange {
  const bar = tl.bars[barIndexAtMs(tl, ms)];
  const si = bar?.sectionIndex ?? -1;
  const hit = cache.get(si);
  if (hit) return hit;
  const sec = tl.sections[si];
  const t0 = sec ? tl.bars[sec.firstBar]!.startMs : 0;
  const t1 = sec ? tl.bars[sec.lastBar]!.endMs : tl.totalMs;
  const from = firstBeatFrom(track, t0);
  const to = firstBeatFrom(track, t1);
  const r = fretRange(track, from, to);
  cache.set(si, r);
  return r;
}
