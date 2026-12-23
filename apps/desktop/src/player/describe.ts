/**
 * The tab in words, for screen readers: the drawn score is hidden from them, so this says where you
 * are in it and what the current bar holds.
 */
import type { ViewBeat } from '../views/noteTrack.ts';

const PITCHES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** "E A D G B E" from a tuning as alphaTab keeps it: MIDI numbers, highest string first. */
export function tuningWords(tuning: readonly number[]): string {
  return [...tuning]
    .reverse()
    .map((n) => PITCHES[n % 12])
    .join(' ');
}

/** "string 6 open; string 5 fret 2 and string 4 fret 2". String 1 is the highest, as in the tab. */
export function barNotes(beats: readonly ViewBeat[], startMs: number, endMs: number): string {
  return beats
    .filter((b) => b.ms >= startMs - 0.5 && b.ms < endMs - 0.5)
    .map((b) =>
      b.notes
        .filter((n) => !n.tie)
        .map((n) => `string ${n.string} ${n.dead ? 'muted' : n.fret === 0 ? 'open' : `fret ${n.fret}`}`)
        .join(' and '),
    )
    .filter(Boolean)
    .join('; ');
}
