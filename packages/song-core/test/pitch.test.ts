import { describe, expect, test } from 'bun:test';
import { EditError, moveToString, rangeOf, transpose, type Caret } from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const at = (bar: number, beat: number, string = 1): Caret => ({ trackId: 'gtr', bar, beat, string });
const ok = (s: Song) => expect(validate(s).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

/** One 4/4 bar: a low E power chord, two single notes, a dead note. */
function song(): Song {
  const s = baseSong();
  s.sections[0].bars = [
    {
      tracks: {
        gtr: {
          beats: [
            {
              d: 4,
              chord: 'E5',
              notes: [
                { s: 6, f: 0 },
                { s: 5, f: 2 },
              ],
            },
            { d: 4, notes: [{ s: 6, f: 3, bend: { type: 'full' } }] },
            { d: 4, notes: [{ s: 1, f: 23 }] },
            { d: 4, notes: [{ s: 4, f: 'x' }] },
          ],
        },
      },
    },
  ];
  return s;
}
const beats = (s: Song) => s.sections[0]!.bars[0]!.tracks!.gtr!.beats!;

describe('transpose', () => {
  test('a selection moves every fretted note; dead notes and bends stay', () => {
    const r = transpose(song(), at(0, 0), rangeOf(at(0, 0), at(0, 3)), 1);
    ok(r.song);
    const b = beats(r.song);
    expect(b[0]!.notes).toEqual([
      { s: 5, f: 3 },
      { s: 6, f: 1 },
    ]);
    expect(b[1]!.notes).toEqual([{ s: 6, f: 4, bend: { type: 'full' } }]);
    expect(b[2]!.notes).toEqual([{ s: 1, f: 24 }]);
    expect(b[3]!.notes).toEqual([{ s: 4, f: 'x' }]);
  });

  test('a note past the last fret moves to the nearest free string (dropping its bend); nowhere to go refuses', () => {
    const r = transpose(song(), at(0, 1, 6), null, 24); // G2 + 24 = G4: fret 27 on string 6, 22 on string 5
    ok(r.song);
    expect(beats(r.song)[1]!.notes).toEqual([{ s: 5, f: 22 }]);
    expect(r.caret.string).toBe(5);
    expect(() => transpose(song(), at(0, 2, 1), null, 2)).toThrow(EditError); // past fret 24 on the top string
    expect(() => transpose(song(), at(0, 0, 6), null, -1)).toThrow(/no free string/); // below low E
    // Only the caret's note moves; B2 - 3 = G#2 would need string 6, which the chord's E holds.
    expect(() => transpose(song(), at(0, 0, 5), null, -3)).toThrow(/no free string/);
    expect(() => transpose(song(), at(0, 0, 3), null, 1)).toThrow(/No note under the caret/);
  });
});

describe('moveToString', () => {
  const power = (): Song => {
    const s = song();
    beats(s)[0]!.notes = [
      { s: 6, f: 5 },
      { s: 5, f: 7 },
    ]; // A5 on strings 6 and 5
    return s;
  };

  test('a selection moves up a string together at the same pitch', () => {
    const r = moveToString(power(), at(0, 0), rangeOf(at(0, 0), at(0, 0)), -1);
    ok(r.song);
    expect(beats(r.song)[0]!.notes).toEqual([
      { s: 4, f: 2 },
      { s: 5, f: 0 },
    ]);
  });

  test('the caret note moves and the caret follows; blocked moves explain', () => {
    const r = moveToString(power(), at(0, 0, 5), null, -1);
    expect(beats(r.song)[0]!.notes).toEqual([
      { s: 4, f: 2 },
      { s: 6, f: 5 },
    ]);
    expect(r.caret.string).toBe(4);
    expect(() => moveToString(power(), at(0, 0, 6), null, -1)).toThrow(/already has a note/);
    expect(() => moveToString(power(), at(0, 0, 6), null, 1)).toThrow(/no string below/);
    expect(() => moveToString(song(), at(0, 1, 6), null, -1)).toThrow(/can't play that pitch/); // G2 on A string
  });
});
