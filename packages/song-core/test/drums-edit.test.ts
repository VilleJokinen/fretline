import { describe, expect, test } from 'bun:test';
import { DRUM_LANES, DRUM_PIECES } from '../src/constants.ts';
import {
  addTrack,
  clampCaret,
  clearRange,
  copyRange,
  DEFAULT_DRUM_LANE,
  deleteBeat,
  drumAt,
  EditError,
  laneOf,
  makeRest,
  moveCaret,
  pasteClip,
  removeDrum,
  setBeatProps,
  setDuration,
  setFret,
  toggleDrum,
  toggleDrumFlag,
  type Caret,
} from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');
const at = (bar: number, beat: number, piece: string): Caret => ({ trackId: 'dr', bar, beat, string: laneOf(piece) });
const beatsOf = (s: Song, bar = 0) => s.sections[0]!.bars[bar]!.tracks!.dr!.beats!;

/** Guitar plus drums: bar 1 = kick+hh, hh, snare+hh (times 2) in 4/4; bar 2 omits drums. */
function song(): Song {
  const s = baseSong();
  s.tracks.push({ id: 'dr', name: 'Drums', kind: 'drums' });
  s.sections[0].bars = [
    {
      tracks: {
        gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 0 }] }] },
        dr: {
          beats: [
            { d: 4, drums: ['hhClosed', 'kick'] },
            { d: 4, drums: ['hhClosed'] },
            { d: 4, drums: ['hhClosed', 'snare'], times: 2 },
          ],
        },
      },
    },
    { tracks: { gtr: { beats: [{ d: 1, rest: true }] } } },
  ];
  expect(errors(s)).toEqual([]);
  return s;
}

describe('drum lanes', () => {
  test('cover every drum piece exactly once', () => {
    expect([...DRUM_LANES].sort() as string[]).toEqual(Object.keys(DRUM_PIECES).sort());
  });

  test('the caret moves through the lanes and clamps to them', () => {
    const s = song();
    const c = at(0, 0, 'snare');
    expect(drumAt(c)).toBe('snare');
    expect(drumAt(moveCaret(s, c, 'stringDown')!)).toBe('snareRim');
    expect(drumAt(moveCaret(s, c, 'stringUp')!)).toBe('tomHigh');
    expect(moveCaret(s, { ...c, string: DRUM_LANES.length }, 'stringDown')).toBeNull();
    expect(clampCaret(s, { ...c, string: 99 }).string).toBe(DRUM_LANES.length);
    expect(DEFAULT_DRUM_LANE).toBe(laneOf('snare'));
  });
});

describe('toggleDrum', () => {
  test('adds a hit in lane order and removes it again', () => {
    const s0 = song();
    const s1 = toggleDrum(s0, at(0, 1, 'kick')).song;
    expect(beatsOf(s1)[1]!.drums).toEqual(['hhClosed', 'kick']);
    expect(errors(s1)).toEqual([]);
    const s2 = toggleDrum(s1, at(0, 1, 'kick')).song;
    expect(beatsOf(s2)[1]!.drums).toEqual(['hhClosed']);
  });

  test('removing the last hit makes a rest, and a hit on a rest replaces it', () => {
    const s0 = song();
    const s1 = toggleDrum(s0, at(0, 1, 'hhClosed')).song;
    expect(beatsOf(s1)[1]).toEqual({ d: 4, rest: true });
    const s2 = toggleDrum(s1, at(0, 1, 'crash')).song;
    expect(beatsOf(s2)[1]).toEqual({ d: 4, drums: ['crash'] });
    expect(errors(s2)).toEqual([]);
  });

  test('splits a beat with times so only that copy changes', () => {
    const r = toggleDrum(song(), at(0, 3, 'crash'));
    const beats = beatsOf(r.song);
    expect(beats.slice(2)).toEqual([
      { d: 4, drums: ['hhClosed', 'snare'] },
      { d: 4, drums: ['crash', 'hhClosed', 'snare'] },
    ]);
    expect(r.firstChangedBar).toBe(0);
  });

  test('writes into a bar where the track was omitted', () => {
    const r = toggleDrum(song(), at(1, 0, 'kick'));
    expect(beatsOf(r.song, 1)[0]!.drums).toEqual(['kick']);
    expect(errors(r.song)).toEqual([]);
  });

  test('refuses on a guitar track', () => {
    expect(() => toggleDrum(song(), { trackId: 'gtr', bar: 0, beat: 0, string: 1 })).toThrow(EditError);
  });

  test('fret ops refuse on a drum track', () => {
    expect(() => setFret(song(), at(0, 0, 'snare'), 3)).toThrow('Drums has no strings or frets.');
  });
});

describe('removeDrum, accents, rests', () => {
  test('removeDrum takes the lane piece away and leaves other lanes alone', () => {
    const s = song();
    expect(beatsOf(removeDrum(s, at(0, 0, 'kick')).song)[0]!.drums).toEqual(['hhClosed']);
    expect(removeDrum(s, at(0, 0, 'crash')).song.sections[0]!.bars[0]).toEqual(s.sections[0]!.bars[0]!);
  });

  test('accent toggles on a beat and goes away with its last hit', () => {
    const s1 = toggleDrumFlag(song(), at(0, 1, 'hhClosed'), 'accent').song;
    expect(beatsOf(s1)[1]).toEqual({ d: 4, drums: ['hhClosed'], accent: true });
    expect(errors(s1)).toEqual([]);
    expect(beatsOf(toggleDrumFlag(s1, at(0, 1, 'hhClosed'), 'accent').song)[1]).toEqual({ d: 4, drums: ['hhClosed'] });
    expect(beatsOf(toggleDrum(s1, at(0, 1, 'hhClosed')).song)[1]).toEqual({ d: 4, rest: true });
  });

  test("a rest can't be accented", () => {
    const s = toggleDrum(song(), at(0, 1, 'hhClosed')).song;
    expect(() => toggleDrumFlag(s, at(0, 1, 'snare'), 'accent')).toThrow(EditError);
  });

  test('makeRest clears drums and accents', () => {
    const s1 = toggleDrumFlag(song(), at(0, 0, 'kick'), 'accent').song;
    const s2 = makeRest(s1, at(0, 0, 'kick')).song;
    expect(beatsOf(s2)[0]).toEqual({ d: 4, rest: true });
    expect(errors(s2)).toEqual([]);
  });

  test("beat props: text and dynamics work, guitar-only ones don't", () => {
    const s = setBeatProps(song(), at(0, 0, 'kick'), { text: 'fill', dynamic: 'f' }).song;
    expect(beatsOf(s)[0]).toMatchObject({ text: 'fill', dynamic: 'f' });
    expect(errors(s)).toEqual([]);
    expect(() => setBeatProps(song(), at(0, 0, 'kick'), { pick: 'down' })).toThrow(EditError);
  });
});

describe('rhythm and selection ops on drums', () => {
  test('durations, deletes, copy/paste and clear keep the song valid', () => {
    let s = song();
    s = setDuration(s, at(0, 0, 'kick'), 8).song;
    expect(errors(s)).toEqual([]);
    const r = deleteBeat(s, at(0, 0, 'kick'));
    expect(r.dropped).toBe(1);
    s = r.song;
    expect(errors(s)).toEqual([]);
    const range = { trackId: 'dr', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 2 } };
    const clip = copyRange(s, range);
    expect(clip.kind).toBe('drums');
    s = pasteClip(s, at(1, 0, 'kick'), clip).song;
    expect(beatsOf(s, 1).some((b) => b.drums?.includes('hhClosed'))).toBe(true);
    expect(errors(s)).toEqual([]);
    s = clearRange(s, range).song;
    expect(errors(s)).toEqual([]);
    expect(() => pasteClip(s, { trackId: 'gtr', bar: 0, beat: 0, string: 1 }, clip)).toThrow(EditError);
  });
});

describe('addTrack drums', () => {
  test('adds a drum track with no tuning', () => {
    const r = addTrack(song(), 'drums');
    expect(r.song.tracks.at(-1)).toEqual({ id: 'drums-2', name: 'Drums 2', kind: 'drums' });
    expect(r.trackId).toBe('drums-2');
  });
});
