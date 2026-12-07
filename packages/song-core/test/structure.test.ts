import { describe, expect, test } from 'bun:test';
import {
  deleteBar,
  duplicateBar,
  EditError,
  insertBar,
  MAX_SECTION_BARS,
  setBarMarker,
  setBarTempo,
  setTimeSignature,
  writtenBars,
  type Caret,
} from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const at = (bar: number, beat = 0): Caret => ({ trackId: 'gtr', bar, beat, string: 6 });
const ok = (s: Song) => expect(validate(s).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

/** Verse (2 bars, the second a tempo + meter change to 3/4) and Chorus (1 bar), played Verse Chorus Verse. */
function song(): Song {
  const s = baseSong();
  s.sections = [
    {
      id: 'v',
      name: 'Verse',
      bars: [
        { tracks: { gtr: { beats: [{ d: 4, notes: [{ s: 6, f: 3 }], times: 4 }] } } },
        { tempo: 100, timeSignature: [3, 4], marker: 'Turn', tracks: { gtr: { beats: [{ d: 4, notes: [{ s: 6, f: 5 }], times: 3 }] } } },
      ],
    },
    {
      id: 'c',
      name: 'Chorus',
      bars: [{ timeSignature: [4, 4], tracks: { gtr: { beats: [{ d: 2, notes: [{ s: 5, f: 2 }], times: 2 }] } } }],
    },
  ];
  s.arrangement = ['v', 'c', 'v'];
  return s;
}
const verse = (s: Song) => s.sections[0]!.bars;

describe('bar ops', () => {
  test('insert after: an empty bar in the section, everywhere the section is written; caret on it', () => {
    const r = insertBar(song(), at(0, 2));
    ok(r.song);
    expect(verse(r.song)).toHaveLength(3);
    expect(verse(r.song)[1]).toEqual({});
    expect(writtenBars(r.song)).toHaveLength(7);
    expect(r.caret).toMatchObject({ bar: 1, beat: 0 });
  });

  test('insert before a meter change takes the new meter', () => {
    const r = insertBar(song(), at(1), 'before');
    ok(r.song);
    expect(verse(r.song)[1]).toEqual({ timeSignature: [3, 4] });
    expect(r.caret.bar).toBe(1);
    expect(writtenBars(r.song)[1]!.timeSignature).toEqual([3, 4]);
  });

  test('duplicate copies the notes, not the marker or the tempo and meter changes', () => {
    const r = duplicateBar(song(), at(1));
    ok(r.song);
    expect(verse(r.song)[2]).toEqual({ tracks: { gtr: { beats: [{ d: 4, notes: [{ s: 6, f: 5 }], times: 3 }] } } });
    expect(writtenBars(r.song)[2]!.timeSignature).toEqual([3, 4]);
    expect(r.caret.bar).toBe(2);
  });

  test('delete moves the tempo and meter change on to the next bar', () => {
    const s = song();
    verse(s).push({ tracks: { gtr: { beats: [{ d: 4, rest: true, times: 3 }] } } });
    const r = deleteBar(s, at(1));
    ok(r.song);
    expect(r.dropped).toBe(3);
    expect(verse(r.song)).toHaveLength(2);
    expect(verse(r.song)[1]).toMatchObject({ tempo: 100, timeSignature: [3, 4] });
    expect(verse(r.song)[1]).not.toHaveProperty('marker');
    expect(r.caret.bar).toBe(1);
    expect(deleteBar(r.song, at(1)).caret.bar).toBe(0); // the section's last bar: caret to the one before
  });

  test("delete refuses a section's only bar; insert refuses a full section", () => {
    expect(() => deleteBar(song(), at(2))).toThrow(EditError);
    const s = song();
    s.sections[1]!.bars = Array.from({ length: MAX_SECTION_BARS }, () => ({}));
    expect(() => insertBar(s, at(2))).toThrow(/64 bars/);
  });

  test('tempo and marker set and clear', () => {
    let s = setBarTempo(song(), at(0), 90).song;
    expect(verse(s)[0]!.tempo).toBe(90);
    s = setBarTempo(s, at(0), null).song;
    expect(verse(s)[0]).not.toHaveProperty('tempo');
    expect(() => setBarTempo(s, at(0), 500)).toThrow(/20–400/);
    s = setBarMarker(s, at(0), '  Intro ').song;
    expect(verse(s)[0]!.marker).toBe('Intro');
    s = setBarMarker(s, at(0), '').song;
    expect(verse(s)[0]).not.toHaveProperty('marker');
  });
});

describe('time signature', () => {
  test('a shorter meter cuts the bar and later bars until the next change; Ctrl+Z material is counted', () => {
    const r = setTimeSignature(song(), at(0, 3), [2, 4]);
    ok(r.song);
    // Verse bar 1 is 2/4 now; bar 2 keeps its own 3/4; the chorus has its own 4/4.
    expect(verse(r.song)[0]).toEqual({
      timeSignature: [2, 4],
      tracks: {
        gtr: {
          beats: [
            { d: 4, notes: [{ s: 6, f: 3 }] },
            { d: 4, notes: [{ s: 6, f: 3 }] },
          ],
        },
      },
    });
    expect(r.dropped).toBe(2);
    expect(r.caret).toMatchObject({ bar: 0, beat: 0 });
  });

  test('a longer meter pads with rests; null returns to the meter before', () => {
    const r = setTimeSignature(song(), at(1), [4, 4]);
    ok(r.song);
    expect(verse(r.song)[1]).not.toHaveProperty('timeSignature'); // 4/4 is the meter before: no change stored
    expect(verse(r.song)[1]!.tracks!.gtr!.beats).toEqual([
      { d: 4, notes: [{ s: 6, f: 5 }] },
      { d: 4, notes: [{ s: 6, f: 5 }] },
      { d: 4, notes: [{ s: 6, f: 5 }] },
      { d: 4, rest: true },
    ]);
    const back = setTimeSignature(song(), at(1), null);
    expect(back.song).toEqual(r.song);
  });

  test('refuses a meter it can’t write and a section that would play in two meters', () => {
    expect(() => setTimeSignature(song(), at(0), [4, 3] as never)).toThrow(EditError);
    // Without the chorus's own 4/4, the second verse would start in 3/4 while the first is in 4/4.
    expect(() => setTimeSignature(song(), at(2), null)).toThrow(/break the song/);
  });
});
