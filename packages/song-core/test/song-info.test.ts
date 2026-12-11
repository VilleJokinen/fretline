import { describe, expect, test } from 'bun:test';
import { EditError, setSongInfo, setSongTempo, setSongTimeSignature, setTimeSignature, type Caret } from '../src/edit/index.ts';
import { writtenBars } from '../src/edit/index.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const caret: Caret = { trackId: 'gtr', bar: 0, beat: 0, string: 6 };
const ok = (s: any) => expect(validate(s).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

describe('song info', () => {
  test('sets and clears artist and description, trims, leaves the rest', () => {
    const a = setSongInfo(baseSong(), caret, { title: '  New  ', artist: ' Me ', description: 'Slow  riff' }).song;
    expect(a.meta).toMatchObject({ title: 'New', artist: 'Me', description: 'Slow  riff', author: 'user' });
    const b = setSongInfo(a, caret, { artist: '', description: ' ' }).song;
    expect(b.meta.artist).toBeUndefined();
    expect(b.meta.description).toBeUndefined();
    expect(b.meta.title).toBe('New');
    ok(b);
  });
  test('refuses an empty title and over-long fields', () => {
    expect(() => setSongInfo(baseSong(), caret, { title: ' ' })).toThrow(EditError);
    expect(() => setSongInfo(baseSong(), caret, { title: 'x'.repeat(121) })).toThrow(EditError);
    expect(() => setSongInfo(baseSong(), caret, { description: 'x'.repeat(2001) })).toThrow(EditError);
    expect(() => setSongInfo(baseSong(), caret, { artist: 'x'.repeat(121) })).toThrow(EditError);
  });
});

describe('song tempo', () => {
  test('sets the starting tempo, keeps bar tempos', () => {
    const s = baseSong();
    s.sections[0].bars[0].tempo = 90;
    const r = setSongTempo(s, caret, 140.456).song;
    expect(r.tempo).toBe(140.46);
    expect(r.sections[0]!.bars[0]!.tempo).toBe(90);
    ok(r);
  });
  test('refuses out-of-range tempos', () => {
    for (const bpm of [19, 401, NaN]) expect(() => setSongTempo(baseSong(), caret, bpm)).toThrow(EditError);
  });
});

describe('song time signature', () => {
  test('changes the meter of inheriting bars and refits them', () => {
    const s = baseSong();
    s.sections[0].bars.push({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 2 }] }] } } });
    const r = setSongTimeSignature(s, caret, [3, 4]);
    expect(r.song.timeSignature).toEqual([3, 4]);
    expect(writtenBars(r.song).map((b) => b.timeSignature)).toEqual([
      [3, 4],
      [3, 4],
    ]);
    expect(r.dropped).toBe(2); // each whole note is cut at the new barline
    ok(r.song);
  });
  test('a bar with its own meter keeps it', () => {
    const s = baseSong();
    s.sections[0].bars.push({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 2 }] }] } } });
    const withOwn = setTimeSignature(s, { ...caret, bar: 1 }, [6, 8]).song;
    const r = setSongTimeSignature(withOwn, caret, [3, 4]).song;
    expect(writtenBars(r).map((b) => b.timeSignature)).toEqual([
      [3, 4],
      [6, 8],
    ]);
    ok(r);
  });
  test('refuses an unwritable meter', () => {
    expect(() => setSongTimeSignature(baseSong(), caret, [4, 3])).toThrow(EditError);
    expect(() => setSongTimeSignature(baseSong(), caret, [0, 4])).toThrow(EditError);
  });
});
