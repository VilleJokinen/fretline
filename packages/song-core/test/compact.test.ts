import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { compact, compactBeats, setFret, writtenBars, beatsAt, EditError, deleteNote, setDuration, type Caret } from '../src/edit/index.ts';
import { expand } from '../src/expand.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

/** The played timeline without source pointers: what compaction must not change. */
const timeline = (s: Song) =>
  JSON.stringify(
    expand(s, { unrollRepeats: true }).bars.map((b) =>
      Object.fromEntries(Object.entries(b.tracks).map(([id, t]) => [id, t.beats.map(({ src: _s, ...rest }) => rest)])),
    ),
  );

describe('compactBeats', () => {
  test('merges equal neighbours, keeps a chord on the first copy only', () => {
    const n = [{ s: 6, f: 0 }];
    expect(
      compactBeats([
        { d: 8, notes: n, chord: 'E5' },
        { d: 8, notes: n },
        { d: 8, notes: n, times: 2 },
        { d: 8, notes: n, chord: 'E5' },
        { d: 4, rest: true },
      ]),
    ).toEqual([
      { d: 8, notes: n, chord: 'E5', times: 4 },
      { d: 8, notes: n, chord: 'E5' },
      { d: 4, rest: true },
    ]);
  });

  test('never past 64 copies; different beats stay apart', () => {
    const out = compactBeats(Array.from({ length: 70 }, () => ({ d: 64, rest: true })));
    expect(out.map((b) => b.times)).toEqual([64, 6]);
    expect(
      compactBeats([
        { d: 8, notes: [{ s: 1, f: 1 }] },
        { d: 8, notes: [{ s: 1, f: 2 }] },
      ]),
    ).toHaveLength(2);
  });
});

describe('compact keeps the music', () => {
  const fixtures = loadFixtures('valid');
  for (const fx of fixtures) {
    test(fx.name, () => {
      const s = validate(fx.json).song!;
      const c = compact(s);
      expect(validate(c).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(timeline(c)).toBe(timeline(s));
      expect(compact(c)).toBe(c); // idempotent
    });
  }

  test('after random edits, compaction restores the small form and the same timeline', () => {
    const start = validate(fixtures.find((f) => f.name === 'riff-drop-c-sharp')!.json).song!;
    fc.assert(
      fc.property(
        fc.array(fc.record({ bar: fc.nat(10), beat: fc.nat(10), op: fc.nat(2), f: fc.nat(5) }), { minLength: 1, maxLength: 15 }),
        (steps) => {
          let s = start;
          for (const st of steps) {
            const bars = writtenBars(s);
            const bar = st.bar % bars.length;
            const caret: Caret = { trackId: 'gtr', bar, beat: st.beat % beatsAt(s, bars, 'gtr', bar).beats.length, string: 6 };
            try {
              s = st.op === 0 ? setFret(s, caret, st.f).song : st.op === 1 ? deleteNote(s, caret).song : setDuration(s, caret, 8).song;
            } catch (e) {
              if (!(e instanceof EditError)) throw e;
            }
          }
          const c = compact(s);
          expect(validate(c).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
          expect(timeline(c)).toBe(timeline(s));
          expect(JSON.stringify(c).length).toBeLessThanOrEqual(JSON.stringify(s).length);
        },
      ),
      { numRuns: 100, seed: 7 },
    );
  });
});
