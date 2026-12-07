import { describe, expect, test } from 'bun:test';
import {
  afterRange,
  clearRange,
  copyRange,
  duplicateRange,
  EditError,
  pasteClip,
  rangeBeats,
  rangeOf,
  selectAround,
  type Caret,
} from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const at = (bar: number, beat: number, trackId = 'gtr'): Caret => ({ trackId, bar, beat, string: 1 });
const ok = (s: Song) => expect(validate(s).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
const n = (f: number, s = 6) => ({ d: 4, notes: [{ s, f }] });

/** Three 4/4 bars of quarter notes: frets 1-4, 5-8, then a rest bar; plus a 4-string bass. */
function song(): Song {
  const s = baseSong();
  s.tracks.push({ id: 'bass', name: 'Bass', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
  s.sections[0].bars = [
    { tracks: { gtr: { beats: [n(1), n(2), n(3), n(4)] } } },
    { tracks: { gtr: { beats: [n(5), n(6), n(7), n(8)] } } },
    {},
  ];
  return s;
}
const beats = (s: Song, bar: number) => s.sections[0]!.bars[bar]!.tracks?.gtr?.beats ?? [];
const frets = (s: Song, bar: number) => beats(s, bar).map((b) => (b.rest ? '-' : b.notes![0]!.f));

describe('ranges', () => {
  test('selectAround: the bar, then the whole section; rangeBeats counts', () => {
    const s = song();
    const bar = selectAround(s, at(1, 2), null);
    expect(bar).toEqual({ trackId: 'gtr', from: { bar: 1, beat: 0 }, to: { bar: 1, beat: 3 } });
    const sec = selectAround(s, at(1, 2), bar);
    expect(sec.from).toEqual({ bar: 0, beat: 0 });
    expect(sec.to.bar).toBe(2);
    expect(rangeBeats(s, bar)).toBe(4);
  });

  test('rangeOf orders the ends', () => {
    expect(rangeOf(at(1, 2), at(0, 3))).toEqual({ trackId: 'gtr', from: { bar: 0, beat: 3 }, to: { bar: 1, beat: 2 } });
  });

  test('copy keeps bars apart; paste overwrites bar for bar from the caret', () => {
    const clip = copyRange(song(), rangeOf(at(0, 2), at(1, 1)));
    expect(clip.segments.map((g) => g.map((b) => b.notes![0]!.f))).toEqual([
      [3, 4],
      [5, 6],
    ]);
    const r = pasteClip(song(), at(1, 2), clip);
    ok(r.song);
    // Bar 2 from beat 3: [3, 4] fills the rest of it; [5, 6] goes into bar 3 from its start.
    expect(frets(r.song, 1)).toEqual([5, 6, 3, 4]);
    expect(frets(r.song, 2)).toEqual([5, 6, '-']); // the empty bar's whole rest: what's left is a half rest
    expect(r.dropped).toBe(0);
  });

  test('a copied bar longer than the room left is cut at the barline; past the end is dropped', () => {
    const clip = copyRange(song(), rangeOf(at(0, 0), at(1, 3)));
    const r = pasteClip(song(), at(1, 2), clip);
    ok(r.song);
    expect(frets(r.song, 1)).toEqual([5, 6, 1, 2]);
    expect(frets(r.song, 2)).toEqual([5, 6, 7, 8]);
    expect(r.dropped).toBe(2); // frets 3 and 4 had no room before the barline
    expect(pasteClip(song(), at(2, 0), clip).dropped).toBe(4); // the second copied bar has no bar to go to
  });

  test('clear turns the beats into rests of the same length', () => {
    const r = clearRange(song(), rangeOf(at(0, 3), at(1, 0)));
    ok(r.song);
    expect(frets(r.song, 0)).toEqual([1, 2, 3, '-']);
    expect(frets(r.song, 1)).toEqual(['-', 6, 7, 8]);
  });

  test('duplicate pastes right after the selection', () => {
    const r = duplicateRange(song(), rangeOf(at(0, 0), at(0, 3)));
    ok(r.song);
    expect(frets(r.song, 1)).toEqual([1, 2, 3, 4]);
    expect(afterRange(song(), rangeOf(at(2, 0), at(2, 3)))).toBeNull();
    expect(() => duplicateRange(song(), rangeOf(at(2, 0), at(2, 3)))).toThrow(EditError);
  });

  test('pasting on another kind of track is refused; missing strings drop their notes', () => {
    const clip = copyRange(song(), rangeOf(at(0, 0), at(0, 0)));
    expect(() => pasteClip(song(), at(0, 0, 'bass'), clip)).toThrow(/guitar track/);
    const s = song();
    s.tracks.push({ id: 'g7', name: 'Seven', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2', 'B1'] });
    s.sections[0]!.bars[0]!.tracks!.g7 = {
      beats: [
        {
          d: 1,
          notes: [
            { s: 7, f: 0 },
            { s: 1, f: 0 },
          ],
        },
      ],
    };
    const seven = copyRange(s, { trackId: 'g7', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 0 } });
    const r = pasteClip(s, at(2, 0), seven);
    ok(r.song);
    expect(beats(r.song, 2)).toEqual([{ d: 1, notes: [{ s: 1, f: 0 }] }]);
    expect(r.dropped).toBe(1);
  });
});
