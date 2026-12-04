// Tick math. 960 ticks per quarter note.
//
// Tuplets such as 7:4 don't land on whole ticks (a 7:4 sixteenth is 137.14 ticks), so all
// comparisons use "units": 1 tick = 630 units, the least common multiple of every supported
// tuplet numerator (3, 5, 6, 7, 9). Every supported duration is an exact integer in units.

export const TICKS_PER_QUARTER = 960;
export const WHOLE_TICKS = TICKS_PER_QUARTER * 4;
export const UNITS_PER_TICK = 630;
export const UNITS_PER_QUARTER = TICKS_PER_QUARTER * UNITS_PER_TICK;

export const DURATIONS = [1, 2, 4, 8, 16, 32, 64] as const;
export const TUPLET_RATIOS = [
  [3, 2],
  [5, 4],
  [6, 4],
  [7, 4],
  [9, 8],
] as const;
export const TIME_SIGNATURE_DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;

export interface Rhythm {
  d: number;
  dots?: number;
  tuplet?: readonly [number, number] | number[];
}

export type TimeSignature = readonly [number, number] | number[];

export const isValidDuration = (d: number): boolean => (DURATIONS as readonly number[]).includes(d);

export const isValidTuplet = (t: readonly number[]): boolean => TUPLET_RATIOS.some(([n, d]) => t.length === 2 && t[0] === n && t[1] === d);

/** Duration of one beat in units. Assumes a valid duration, dots and tuplet. */
export function beatUnits(b: Rhythm): number {
  let u = (WHOLE_TICKS * UNITS_PER_TICK) / b.d;
  if (b.dots === 1) u = (u * 3) / 2;
  else if (b.dots === 2) u = (u * 7) / 4;
  if (b.tuplet) u = (u * b.tuplet[1]) / b.tuplet[0];
  return Math.round(u);
}

export const beatTicks = (b: Rhythm): number => beatUnits(b) / UNITS_PER_TICK;

export const barUnits = (ts: TimeSignature): number => (ts[0] * WHOLE_TICKS * UNITS_PER_TICK) / ts[1];

export const barTicks = (ts: TimeSignature): number => barUnits(ts) / UNITS_PER_TICK;

export const unitsToTicks = (u: number): number => u / UNITS_PER_TICK;

/** Units as quarter notes, rounded for display: 3360 ticks → 3.5. */
export const unitsToQuarters = (u: number): number => Math.round((u / UNITS_PER_QUARTER) * 1000) / 1000;

/** Seconds for a span of units at a quarter-note tempo. */
export const unitsToSeconds = (u: number, bpm: number): number => (u / UNITS_PER_QUARTER) * (60 / bpm);

const NOTE_NAMES: Record<number, string> = {
  1: 'whole note',
  2: 'half note',
  4: 'quarter note',
  8: 'eighth note',
  16: 'sixteenth note',
  32: 'thirty-second note',
  64: 'sixty-fourth note',
};

/**
 * Describe a span in musical words when it matches a single (optionally dotted) note value:
 * "an eighth note", "a dotted quarter note". Otherwise "1.25 quarter notes".
 */
export function describeUnits(u: number): string {
  for (const d of DURATIONS) {
    for (const dots of [0, 1]) {
      if (beatUnits({ d, dots }) === u) {
        const name = (dots ? 'dotted ' : '') + NOTE_NAMES[d];
        return (/^[aeiou]/.test(name) ? 'an ' : 'a ') + name;
      }
    }
  }
  const q = unitsToQuarters(u);
  return `${q} quarter note${q === 1 ? '' : 's'}`;
}

/**
 * Split a span into rests, longest first, for filling a bar where a track is silent.
 * Returns note values (d). Spans that aren't a sum of plain note values are rounded down to 64ths.
 */
export function restValuesFor(units: number): number[] {
  const out: number[] = [];
  let left = units;
  for (const d of DURATIONS) {
    const u = beatUnits({ d });
    while (left >= u) {
      out.push(d);
      left -= u;
    }
  }
  return out;
}
