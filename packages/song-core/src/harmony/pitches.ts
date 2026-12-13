// Sounding pitches of a track in play order (docs/21, H1): the input to key and chord analysis
// and to the harmony line op. Guitar and bass pitch is tuning + capo + fret; keys are as written.

import { expand, type Expanded, type ExpandedBeat } from '../expand.ts';
import type { Bend, Song, Track } from '../schema.ts';
import { UNITS_PER_TICK } from '../timing.ts';
import { parsePitch } from '../tuning.ts';

export interface SoundingNote {
  midi: number;
  /** String (1 = highest) on guitar and bass. */
  s?: number;
  /** Fret on guitar and bass. */
  f?: number;
  tech?: string[];
  bend?: Bend;
  /** Continues the same pitch from the previous beat. */
  tie?: boolean;
}

export interface SoundingBeat {
  /** 0-based bar in the timeline that was analysed. */
  bar: number;
  sectionId: string;
  /** Start within the bar, ticks (960 per quarter; fractional for some tuplets). */
  tick: number;
  /** Length, ticks. */
  ticks: number;
  /** Start from the top of the timeline, units (exact for every tuplet). */
  start: number;
  /** Length, units. */
  units: number;
  /** JSON pointer of the authored beat. */
  path: string;
  /** Copy number within the beat's `times`. */
  copy: number;
  notes: SoundingNote[];
  /** Chord label on this beat, if any. */
  chord?: string;
}

export interface PitchOptions {
  /** Unroll section repeats (default false: written order, as the score shows it). */
  unrollRepeats?: boolean;
  /** A timeline from `expand`, to reuse across tracks. Overrides `unrollRepeats`. */
  expanded?: Expanded;
}

/** Tracks with pitch: guitar, bass and keys. */
export const isPitched = (t: Track): boolean => t.kind !== 'drums';

/** Sounding notes of one expanded beat. Dead notes (`x`) have no pitch and are left out. */
export function soundingNotes(track: Track, b: Pick<ExpandedBeat, 'notes' | 'pitches' | 'rest'>): SoundingNote[] {
  if (b.rest) return [];
  if (track.kind === 'keys') {
    const out: SoundingNote[] = [];
    for (const p of b.pitches ?? []) {
      const midi = parsePitch(p);
      if (midi !== null) out.push({ midi });
    }
    return out;
  }
  if (track.kind === 'drums') return [];
  const capo = track.capo ?? 0;
  const out: SoundingNote[] = [];
  for (const n of b.notes ?? []) {
    if (typeof n.f !== 'number') continue;
    const open = parsePitch(track.tuning?.[n.s - 1] ?? '');
    if (open === null) continue;
    const note: SoundingNote = { midi: open + capo + n.f, s: n.s, f: n.f };
    if (n.tech?.length) note.tech = n.tech;
    if (n.bend) note.bend = n.bend;
    if (n.tie) note.tie = true;
    out.push(note);
  }
  return out;
}

/**
 * A track's beats in timeline order with their sounding pitches. Rests and beats with no pitched
 * note (only dead notes) are left out, so gaps in `start` are rests. Unknown track: empty.
 */
export function trackPitches(song: Song, trackId: string, options: PitchOptions = {}): SoundingBeat[] {
  const track = song.tracks.find((t) => t.id === trackId);
  if (!track || !isPitched(track)) return [];
  const timeline = options.expanded ?? expand(song, { unrollRepeats: options.unrollRepeats ?? false });
  const out: SoundingBeat[] = [];
  for (const bar of timeline.bars) {
    const tb = bar.tracks[trackId];
    if (!tb) continue;
    let at = 0;
    for (const b of tb.beats) {
      const notes = soundingNotes(track, b);
      if (notes.length) {
        const beat: SoundingBeat = {
          bar: bar.index,
          sectionId: bar.sectionId,
          tick: at / UNITS_PER_TICK,
          ticks: b.units / UNITS_PER_TICK,
          start: bar.startUnits + at,
          units: b.units,
          path: b.src.path,
          copy: b.src.copy,
          notes,
        };
        if (b.chord) beat.chord = b.chord;
        out.push(beat);
      }
      at += b.units;
    }
  }
  return out;
}
