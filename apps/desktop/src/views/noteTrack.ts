/**
 * Note model for the fretboard and highway views: every fretted note of one
 * track in played order (repeats expanded), with its time in song ms.
 *
 * Kept free of alphaTab types so it can be unit tested; AlphaTabPlayer reads
 * the raw beats from the score and calls {@link buildNoteTrack}.
 */
import { tickToMs, type Timeline } from '../player/timeline.ts';

/** A note as the views draw it. `string` is 1 = highest, like the tab and Song JSON. */
export interface ViewNote {
  string: number;
  fret: number;
  dead: boolean;
  /** Continues a tied note: drawn as a sustain, not a new hit. */
  tie: boolean;
}

export interface ViewBeat {
  ms: number;
  durMs: number;
  notes: ViewNote[];
}

export interface NoteTrack {
  trackIndex: number;
  /** Number of strings of the track's tuning. */
  strings: number;
  /** Beats with at least one note, in time order. */
  beats: ViewBeat[];
}

export interface RawBeat {
  /** Ticks from the start of the written bar. */
  tick: number;
  durTicks: number;
  /** `string` as alphaTab numbers it: 1 = lowest. */
  notes: { string: number; fret: number; dead: boolean; tie: boolean }[];
}

export interface RawPlayedBar {
  /** Start tick of this bar in played order. */
  startTick: number;
  beats: RawBeat[];
}

export function buildNoteTrack(trackIndex: number, strings: number, bars: RawPlayedBar[], tl: Timeline): NoteTrack {
  const byMs = new Map<number, ViewBeat>();
  for (const bar of bars) {
    for (const b of bar.beats) {
      if (!b.notes.length) continue;
      const start = bar.startTick + b.tick;
      const ms = tickToMs(tl, start);
      const durMs = Math.max(0, tickToMs(tl, start + b.durTicks) - ms);
      // Two voices on the same instant make one beat.
      const key = Math.round(ms * 1000);
      const beat = byMs.get(key) ?? { ms, durMs, notes: [] };
      beat.durMs = Math.max(beat.durMs, durMs);
      for (const n of b.notes) {
        const s = strings - n.string + 1;
        if (s < 1 || s > strings || n.fret < 0) continue;
        if (!beat.notes.some((x) => x.string === s)) beat.notes.push({ string: s, fret: n.fret, dead: n.dead, tie: n.tie });
      }
      if (beat.notes.length) byMs.set(key, beat);
    }
  }
  const beats = [...byMs.values()].sort((a, b) => a.ms - b.ms);
  for (const b of beats) b.notes.sort((x, y) => x.string - y.string);
  return { trackIndex, strings, beats };
}

/** Index of the beat sounding at `ms` (last one starting at or before it), or the first one before the song's first note; -1 for none. */
export function beatIndexAt(track: NoteTrack, ms: number): number {
  const beats = track.beats;
  if (!beats.length) return -1;
  let lo = 0;
  let hi = beats.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]!.ms <= ms + 0.5) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** First beat index starting at or after `ms`; `beats.length` when none. */
export function firstBeatFrom(track: NoteTrack, ms: number): number {
  const beats = track.beats;
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]!.ms < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A note as a small mark in a lane of Tracks: `at` is how far down, 0 to 1. */
export interface NoteMark {
  ms: number;
  at: number;
}

/** Cymbals and hi-hats above, snare and toms in the middle, the kick below. */
export function drumRow(midi: number): number {
  if (midi === 35 || midi === 36) return 1;
  return [42, 44, 46, 49, 51, 52, 53, 55, 57, 59].includes(midi) ? 0 : 0.5;
}

/** Each pitch's place between the highest and the lowest one played. */
export function byPitch(notes: { ms: number; pitch: number }[]): NoteMark[] {
  let [low, high] = [Infinity, -Infinity];
  for (const n of notes) {
    low = Math.min(low, n.pitch);
    high = Math.max(high, n.pitch);
  }
  return notes.map((n) => ({ ms: n.ms, at: high > low ? (high - n.pitch) / (high - low) : 0.5 }));
}
