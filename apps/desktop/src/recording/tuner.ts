/**
 * Tuner display logic (docs/15 phase A1). The pitch itself comes from the Rust recorder
 * (src-tauri/src/pitch.rs, YIN) with every level event; this turns it into a note, cents and the
 * nearest string of the armed track's tuning, and steadies the reading.
 */

import { GUITAR_TUNINGS, BASS_TUNINGS, parsePitch, pitchName } from '@fretline/song-core';

export interface PitchSample {
  hz: number;
  clarity: number;
}

export interface TunerString {
  /** 1 = highest string, as in tab. */
  number: number;
  name: string;
  /** Cents from the open string, negative = flat. */
  cents: number;
}

export interface TunerReading {
  hz: number;
  /** Nearest equal-tempered note (A4 = 440 Hz). */
  note: string;
  /** Cents from that note, −50…+50. */
  cents: number;
  /** The tuning's string nearest to the pitch, when one is within a fourth of it. */
  string: TunerString | null;
}

const A4 = 440;

export function midiOf(hz: number): number {
  return 69 + 12 * Math.log2(hz / A4);
}

/** String pitches as MIDI numbers, string 1 first. Falls back to standard tuning for the kind. */
export function tuningMidis(tuning: string[] | undefined, kind: string | undefined): number[] {
  const names = tuning?.length ? tuning : kind === 'bass' ? BASS_TUNINGS['Standard']! : GUITAR_TUNINGS['Standard E']!;
  return names.map((n) => parsePitch(n)).filter((m): m is number => m !== null);
}

export function readTuner(hz: number, strings: number[]): TunerReading {
  const m = midiOf(hz);
  const nearest = Math.round(m);
  let string: TunerString | null = null;
  let best = Infinity;
  strings.forEach((s, i) => {
    const c = (m - s) * 100;
    if (Math.abs(c) < Math.abs(best)) {
      best = c;
      string = { number: i + 1, name: pitchName(s), cents: c };
    }
  });
  // Further than a fourth from every open string: you're fretting or playing a harmonic.
  if (Math.abs(best) > 500) string = null;
  return { hz, note: pitchName(nearest), cents: (m - nearest) * 100, string };
}

/** Readings below this clarity are ignored (pick noise, chords, the note dying away). */
export const MIN_CLARITY = 0.85;
/** The last reading stays on screen this long after the pitch goes away, ms. */
export const HOLD_MS = 1500;
/** Readings kept for the median. At 20 per second, 0.25 s. */
const SPAN = 5;

/**
 * Median over the last few readings, so the needle doesn't jitter, restarted when the pitch
 * jumps (a new note) so it moves at once.
 */
export class TunerSmoother {
  private recent: number[] = [];
  private lastAt = -Infinity;
  current: number | null = null;

  push(p: PitchSample | null | undefined, now: number): number | null {
    if (p && p.clarity >= MIN_CLARITY && p.hz > 0) {
      const last = this.recent[this.recent.length - 1];
      if (last !== undefined && Math.abs(1200 * Math.log2(p.hz / last)) > 50) this.recent = [];
      this.recent.push(p.hz);
      if (this.recent.length > SPAN) this.recent.shift();
      this.lastAt = now;
      const sorted = [...this.recent].sort((a, b) => a - b);
      this.current = sorted[sorted.length >> 1]!;
    } else if (now - this.lastAt > HOLD_MS) {
      this.recent = [];
      this.current = null;
    }
    return this.current;
  }

  /** True while showing a held reading (no fresh pitch in the last ~0.2 s). */
  stale(now: number): boolean {
    return this.current !== null && now - this.lastAt > 200;
  }

  reset(): void {
    this.recent = [];
    this.lastAt = -Infinity;
    this.current = null;
  }
}
