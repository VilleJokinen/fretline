// Property-based tests (docs/11-testing.md#property-based-tests).

import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { roundTrip } from '../src/roundtrip.ts';
import { barUnits, beatUnits } from '../src/timing.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const SIGNATURES: [number, number][] = [
  [4, 4],
  [3, 4],
  [7, 8],
  [6, 8],
  [5, 4],
  [2, 2],
  [12, 8],
];

/** Splits a bar into random plain/dotted durations that sum to it exactly. */
function arbBar(ts: [number, number]) {
  const total = barUnits(ts);
  const values = [1, 2, 4, 8, 16, 32].flatMap((d) => [{ d }, { d, dots: 1 }]);
  return fc.array(fc.nat(values.length - 1), { minLength: 1, maxLength: 40 }).map((picks) => {
    const beats: { d: number; dots?: number }[] = [];
    let left = total;
    for (const p of picks) {
      const v = values[p]!;
      const u = beatUnits(v);
      if (u <= left) {
        beats.push(v);
        left -= u;
      }
    }
    // Fill what's left with the largest plain values that fit (a dotted 32nd leaves a 64th).
    for (const d of [1, 2, 4, 8, 16, 32, 64]) {
      while (beatUnits({ d }) <= left) {
        beats.push({ d });
        left -= beatUnits({ d });
      }
    }
    return beats;
  });
}

const arbSong = fc
  .constantFrom(...SIGNATURES)
  .chain((ts) => fc.tuple(fc.constant(ts), fc.array(arbBar(ts), { minLength: 1, maxLength: 4 }), fc.integer({ min: 1, max: 4 })))
  .chain(([ts, bars, repeat]) =>
    fc
      .array(fc.tuple(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 0, max: 5 }), fc.boolean()), { minLength: 200, maxLength: 200 })
      .map((notes) => {
        let k = 0;
        const s = baseSong();
        s.timeSignature = ts;
        s.sections[0].repeat = repeat;
        s.sections[0].bars = bars.map((beats) => ({
          tracks: {
            gtr: {
              beats: beats.map((b) => {
                const [str, fret, rest] = notes[k++ % notes.length]!;
                return rest ? { ...b, rest: true } : { ...b, notes: [{ s: str, f: fret }] };
              }),
            },
          },
        }));
        return s;
      }),
  );

describe('properties', () => {
  test('random bars that sum to the bar length validate and round-trip', () => {
    fc.assert(
      fc.property(arbSong, (s) => {
        const r = validate(s);
        const errors = r.diagnostics.filter((d) => d.severity === 'error');
        expect(errors).toEqual([]);
        expect(roundTrip(r.song!)).toEqual([]);
        expect(r.expanded!.bars.length).toBe(s.sections[0].bars.length * s.sections[0].repeat);
      }),
      { numRuns: 60 },
    );
  });

  test('removing one beat from a bar always gives E010', () => {
    fc.assert(
      fc.property(arbSong, (s) => {
        const beats = s.sections[0].bars[0].tracks.gtr.beats;
        if (beats.length < 2) return;
        beats.pop();
        expect(validate(s).diagnostics.map((d) => d.code)).toContain('E010');
      }),
      { numRuns: 60 },
    );
  });

  test('ticks are additive', () => {
    fc.assert(
      fc.property(fc.constantFrom(1, 2, 4, 8, 16), (d) => {
        // Two halves make the whole; a dot adds half, a second dot a quarter.
        expect(beatUnits({ d: d * 2 }) * 2).toBe(beatUnits({ d }));
        expect(beatUnits({ d, dots: 1 })).toBe(beatUnits({ d }) + beatUnits({ d: d * 2 }));
        expect(beatUnits({ d, dots: 2 })).toBe(beatUnits({ d }) + beatUnits({ d: d * 2 }) + beatUnits({ d: d * 4 }));
      }),
    );
  });
});
