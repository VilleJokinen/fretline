/**
 * A blank Song JSON song for the tab editor's New song dialog: one guitar or bass track,
 * one section of rest-filled bars. Every bar is written out, so the editor has beats to type on.
 */
import type { Song } from '../schema.ts';
import { barUnits, restValuesFor, type TimeSignature } from '../timing.ts';

export interface NewSongOptions {
  title: string;
  kind: 'guitar' | 'bass';
  /** String 1 (highest) first. */
  tuning: string[];
  tempo: number;
  timeSignature: TimeSignature;
  bars: number;
}

export const NEW_SONG_LIMITS = { tempo: { min: 20, max: 400 }, bars: { min: 1, max: 256 } } as const;

export function newSong(o: NewSongOptions): Song {
  const clamp = (v: number, r: { min: number; max: number }) => Math.max(r.min, Math.min(r.max, Math.round(v)));
  const id = o.kind === 'bass' ? 'bass' : 'gtr';
  const rests = restValuesFor(barUnits(o.timeSignature)).map((d) => ({ d, rest: true }));
  const bars = clamp(o.bars, NEW_SONG_LIMITS.bars);
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: o.title.trim().slice(0, 120) || 'Untitled', author: 'user', license: 'user-owned', revision: 1 },
    tempo: clamp(o.tempo, NEW_SONG_LIMITS.tempo),
    timeSignature: o.timeSignature,
    tracks: [{ id, name: o.kind === 'bass' ? 'Bass' : 'Guitar', kind: o.kind, tuning: [...o.tuning] }],
    sections: [
      { id: 'a', name: 'A', bars: Array.from({ length: bars }, () => ({ tracks: { [id]: { beats: rests.map((r) => ({ ...r })) } } })) },
    ],
  } as Song;
}
