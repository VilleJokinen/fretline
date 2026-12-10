import { describe, expect, test } from 'bun:test';
import {
  addTrack,
  clampCaret,
  copyRange,
  DEFAULT_KEYS_ROW,
  EditError,
  keyAt,
  makeRest,
  moveCaret,
  pasteClip,
  pitchRow,
  removePitch,
  setDuration,
  setFret,
  togglePitch,
  transpose,
  type Caret,
} from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');
const midi = (name: string) => ({ C4: 60, E4: 64, G4: 67, Bb3: 58, C8: 108, A0: 21, D4: 62 })[name]!;
const at = (bar: number, beat: number, pitch: string): Caret => ({ trackId: 'pno', bar, beat, string: pitchRow(midi(pitch)) });
const beatsOf = (s: Song, bar = 0) => s.sections[0]!.bars[bar]!.tracks!.pno!.beats!;

/** Guitar plus keys: bar 1 = C major triad (times 2), Bb3, rest; bar 2 omits keys. */
function song(): Song {
  const s = baseSong();
  s.tracks.push({ id: 'pno', name: 'Piano', kind: 'keys' });
  s.sections[0].bars = [
    {
      tracks: {
        gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 0 }] }] },
        pno: {
          beats: [
            { d: 4, pitches: ['C4', 'E4', 'G4'], times: 2 },
            { d: 4, pitches: ['Bb3'] },
            { d: 4, rest: true },
          ],
        },
      },
    },
    { tracks: { gtr: { beats: [{ d: 1, rest: true }] } } },
  ];
  expect(errors(s)).toEqual([]);
  return s;
}

describe('keys rows', () => {
  test('row 1 is C8, ↑ goes up a semitone, the caret clamps to the keyboard', () => {
    const s = song();
    expect(keyAt({ ...at(0, 0, 'C4'), string: 1 })).toBe('C8');
    expect(keyAt({ ...at(0, 0, 'C4'), string: 88 })).toBe('A0');
    expect(keyAt(at(0, 0, 'C4'))).toBe('C4');
    expect(keyAt(moveCaret(s, at(0, 0, 'C4'), 'stringUp')!)).toBe('C#4');
    expect(keyAt(moveCaret(s, at(0, 0, 'C4'), 'stringDown')!)).toBe('B3');
    expect(moveCaret(s, at(0, 0, 'C8'), 'stringUp')).toBeNull();
    expect(clampCaret(s, { ...at(0, 0, 'C4'), string: 500 }).string).toBe(88);
    expect(DEFAULT_KEYS_ROW).toBe(pitchRow(60));
  });
});

describe('togglePitch / removePitch', () => {
  test('adds a pitch low to high, removes it again; a flat counts as its key', () => {
    let s = togglePitch(song(), at(0, 3, 'D4')).song;
    expect(beatsOf(s)[2]).toEqual({ d: 4, pitches: ['D4'] });
    s = togglePitch(s, at(0, 3, 'C4')).song;
    expect(beatsOf(s)[2]!.pitches).toEqual(['C4', 'D4']);
    expect(errors(s)).toEqual([]);
    // Bb3 is A#3's key: toggling that row removes it, leaving a rest.
    s = togglePitch(s, { ...at(0, 2, 'C4'), string: pitchRow(58) }).song;
    expect(beatsOf(s)[1]).toEqual({ d: 4, rest: true });
  });

  test('splits a beat with times so only that copy changes', () => {
    const r = togglePitch(song(), at(0, 1, 'E4'));
    expect(beatsOf(r.song).slice(0, 2)).toEqual([
      { d: 4, pitches: ['C4', 'E4', 'G4'] },
      { d: 4, pitches: ['C4', 'G4'] },
    ]);
  });

  test('writes into a bar where the track was omitted; removePitch leaves other keys', () => {
    let s = togglePitch(song(), at(1, 0, 'C4')).song;
    expect(beatsOf(s, 1)[0]!.pitches).toEqual(['C4']);
    expect(errors(s)).toEqual([]);
    s = removePitch(song(), at(0, 0, 'E4')).song;
    expect(beatsOf(s)[0]!.pitches).toEqual(['C4', 'G4']);
  });

  test('fret ops refuse on keys; key ops refuse on guitar', () => {
    expect(() => setFret(song(), at(0, 0, 'C4'), 3)).toThrow(EditError);
    expect(() => togglePitch(song(), { trackId: 'gtr', bar: 0, beat: 0, string: 1 })).toThrow(EditError);
  });

  test('makeRest clears the pitches', () => {
    const s = makeRest(song(), at(0, 2, 'C4')).song;
    expect(beatsOf(s)[1]).toEqual({ d: 4, rest: true });
    expect(errors(s)).toEqual([]);
  });
});

describe('transpose keys', () => {
  test('the caret note moves and the caret follows; a selection moves every pitch', () => {
    const r = transpose(song(), at(0, 2, 'Bb3'), null, 2);
    expect(beatsOf(r.song)[2]!.pitches).toEqual(['C4']); // the bar is written out beat by beat
    expect(keyAt(r.caret)).toBe('C4');
    const range = { trackId: 'pno', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 3 } };
    const s = transpose(song(), at(0, 0, 'C4'), range, 12).song;
    expect(beatsOf(s)[0]!.pitches).toEqual(['C5', 'E5', 'G5']);
    expect(errors(s)).toEqual([]);
  });

  test('refuses past the keyboard and with nothing under the caret', () => {
    const s = togglePitch(song(), at(0, 3, 'C8')).song;
    expect(() => transpose(s, at(0, 3, 'C8'), null, 1)).toThrow(/off the keyboard/);
    expect(() => transpose(song(), at(0, 3, 'C4'), null, 1)).toThrow(/No note/);
  });

  test('two notes landing on one key become one', () => {
    let s = togglePitch(song(), at(0, 3, 'C4')).song;
    s = togglePitch(s, at(0, 3, 'D4')).song;
    const range = { trackId: 'pno', from: { bar: 0, beat: 3 }, to: { bar: 0, beat: 3 } };
    // Only C4 moves (caret note), up 2 → D4, which the beat has.
    s = transpose(s, at(0, 3, 'C4'), null, 2).song;
    expect(beatsOf(s)[3]!.pitches).toEqual(['D4']);
    expect(beatsOf(transpose(s, at(0, 3, 'D4'), range, -2).song)[3]!.pitches).toEqual(['C4']);
  });
});

describe('rhythm, clipboard and tracks on keys', () => {
  test('durations, copy/paste keep the song valid; add a keys track', () => {
    let s = setDuration(song(), at(0, 1, 'C4'), 8).song;
    expect(errors(s)).toEqual([]);
    const clip = copyRange(s, { trackId: 'pno', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 1 } });
    s = pasteClip(s, at(1, 0, 'C4'), clip).song;
    expect(beatsOf(s, 1)[0]!.pitches).toEqual(['C4', 'E4', 'G4']);
    expect(errors(s)).toEqual([]);
    const r = addTrack(song(), 'keys');
    expect(r.song.tracks.at(-1)).toEqual({ id: 'keys', name: 'Keys', kind: 'keys' });
  });
});
