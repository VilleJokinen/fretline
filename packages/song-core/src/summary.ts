// A song's shape in a few numbers, for lists that show many songs at once: its parts, key, tempo,
// meter and length.

import { expand, playedBarCount } from './expand.ts';
import { keyName, parseKey } from './harmony/key.ts';
import { songHistogram, sureKey } from './harmony/song-key.ts';
import { LIMITS } from './constants.ts';
import type { Song } from './schema.ts';
import { sectionRanges, spansOf } from './sections.ts';
import { unitsToSeconds } from './timing.ts';

export interface SongPart {
  /** The section's name as written. Empty for bars that belong to no section: all of them in a file without any. */
  name: string;
  /** Share of the played time, repeats included. The shares of a song add up to 1. */
  share: number;
  /** How many times in a row it is played, for "×4"; 1 when once. */
  repeats: number;
}

export interface SongSummary {
  /** In the order they play; repeats straight after each other are one part, as on the map. */
  parts: SongPart[];
  /** "Em", "Bb", "E dorian": the song's own key, else the one its notes leave no doubt about, else null. */
  key: string | null;
  /** Quarter notes per minute at the start. */
  tempo: number;
  /** Time signature at the start. */
  meter: [number, number];
  /** Bars played, repeats included. */
  bars: number;
  /** Played time at full speed. */
  lengthMs: number;
}

/** A played bar, as much of it as a summary needs. */
export interface SummaryBar {
  /** Name of the section that starts here, else null. */
  section: string | null;
  ms: number;
  tempo: number;
  meter: readonly number[];
}

const round5 = (x: number) => Math.round(x * 1e5) / 1e5;

/** Null for a song that plays nothing. */
export function summarize(bars: readonly SummaryBar[], key: string | null): SongSummary | null {
  let ms = 0;
  const ends = bars.map((b) => (ms += b.ms));
  const first = bars[0];
  if (!first || !(ms > 0 && ms < Infinity)) return null;
  const sections = sectionRanges(bars.map((b) => b.section));
  // Edges are rounded rather than shares, so that the shares still add up to 1 (five decimals: a
  // thousand of these are kept in storage).
  const parts = spansOf(sections, ends).map((s) => ({
    name: sections[s.sectionIndex]?.name ?? '',
    share: round5(round5(s.end) - round5(s.start)),
    repeats: sections[s.sectionIndex]?.repeats ?? 1,
  }));
  return { parts, key, tempo: first.tempo, meter: [first.meter[0]!, first.meter[1]!], bars: bars.length, lengthMs: Math.round(ms) };
}

/** The key the song itself names, with its own spelling of the tonic: "F# minor" is "F#m", "Gb" stays "Gb". */
function ownKey(text: string | undefined): string | null {
  const key = text ? parseKey(text) : null;
  if (!key) return null;
  const tonic = /[A-Ga-g][#b♯♭]?/.exec(text!)![0].replace('♯', '#').replace('♭', 'b');
  return keyName(key).replace(/^[A-G][#b]?/, tonic[0]!.toUpperCase() + tonic.slice(1));
}

function keyOf(song: Song): string | null {
  const own = ownKey(song.key);
  if (own) return own;
  const named = song.sections.map((s) => ownKey(s.key));
  const one = named.find((k) => k !== null);
  if (one && named.every((k) => k === one)) return one;
  const found = sureKey(songHistogram(song));
  // A section that names another key: no single one is the song's.
  return named.every((k) => k === null || k === found) ? found : null;
}

/**
 * The song's shape. For a song that passed validation; anything else gives a summary, null (it plays
 * nothing, or far more bars than a song may have) or an exception, but never takes long.
 */
export function summaryOf(song: Song): SongSummary | null {
  if (!(playedBarCount(song) <= LIMITS.maxExpandedBars)) return null;
  const { bars } = expand(song, { beats: false });
  return summarize(
    bars.map((b) => ({
      section: b.sectionStart ? b.sectionName : null,
      ms: unitsToSeconds(b.units, b.tempo) * 1000,
      tempo: b.tempo,
      meter: b.timeSignature,
    })),
    keyOf(song),
  );
}
