import { describe, expect, test } from 'bun:test';
import {
  clampCaret,
  deleteBeat,
  insertRest,
  setDuration,
  setTuplet,
  cycleBend,
  deleteNote,
  EditError,
  EditHistory,
  makeRest,
  materialize,
  moveCaret,
  setBeatProps,
  setFret,
  splitTimes,
  toggleTechnique,
  toggleTechniqueRange,
  toggleTie,
  writtenBars,
  type Caret,
} from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const at = (bar: number, beat: number, string: number, trackId = 'gtr'): Caret => ({ trackId, bar, beat, string });
const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');

/** 4/4, two bars of guitar: bar 1 = four quarter notes (one with times), bar 2 omitted; plus a bass on a pattern. */
function song(): Song {
  const s = baseSong();
  s.tracks.push({ id: 'bass', name: 'Bass', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
  s.patterns = { walk: { kind: 'bass', beats: [{ d: 4, notes: [{ s: 4, f: 0 }], times: 4 }] } };
  s.sections[0].bars = [
    {
      tracks: {
        gtr: {
          beats: [
            { d: 4, notes: [{ s: 6, f: 3 }], chord: 'G5', times: 3 },
            { d: 4, notes: [{ s: 5, f: 5, tech: ['pm'] }] },
          ],
        },
        bass: { pattern: 'walk' },
      },
    },
    { tracks: { bass: { pattern: 'walk' } } },
  ];
  expect(errors(s)).toEqual([]);
  return s;
}

describe('caret', () => {
  test('moves across beats and bars, and stops at the ends', () => {
    const s = song();
    expect(moveCaret(s, at(0, 3, 6), 'nextBeat')).toEqual(at(1, 0, 6));
    expect(moveCaret(s, at(1, 0, 6), 'prevBeat')).toEqual(at(0, 3, 6));
    expect(moveCaret(s, at(0, 0, 1), 'stringUp')).toBeNull();
    expect(moveCaret(s, at(0, 0, 6), 'stringDown')).toBeNull();
    expect(moveCaret(s, at(1, 0, 6), 'nextBeat')).toBeNull(); // omitted bar 2 = one whole rest
    expect(clampCaret(s, at(9, 9, 9))).toEqual(at(1, 0, 6));
  });
});

describe('copy-on-write', () => {
  test('splitTimes keeps the chord on the first copy only', () => {
    const beats = [{ d: 8, chord: 'E5', notes: [{ s: 6, f: 0 }], times: 5 }];
    expect(splitTimes(beats, 0, 2)).toEqual([
      { d: 8, chord: 'E5', notes: [{ s: 6, f: 0 }], times: 2 },
      { d: 8, notes: [{ s: 6, f: 0 }] },
      { d: 8, notes: [{ s: 6, f: 0 }], times: 2 },
    ]);
  });

  test('editing a copy of a times beat changes only that copy', () => {
    const r = setFret(song(), at(0, 1, 6), 5);
    expect(r.song.sections[0]!.bars[0]!.tracks!.gtr!.beats!.map((b) => b.notes![0]!.f)).toEqual([3, 5, 3, 5]);
    expect(errors(r.song)).toEqual([]);
  });

  test('a pattern bar gets its own beats by default, or edits the pattern with scope pattern', () => {
    const local = setFret(song(), at(1, 2, 4, 'bass'), 2);
    expect(local.song.patterns!.walk!.beats[0]!.times).toBe(4);
    expect(local.song.sections[0]!.bars[1]!.tracks!.bass!.pattern).toBeUndefined();
    expect(local.firstChangedBar).toBe(1);
    const shared = setFret(song(), at(1, 2, 4, 'bass'), 2, { scope: 'pattern' });
    expect(shared.song.sections[0]!.bars[1]!.tracks!.bass!.pattern).toBe('walk');
    expect(shared.firstChangedBar).toBe(0);
    expect(errors(local.song)).toEqual([]);
    expect(errors(shared.song)).toEqual([]);
  });

  test('typing into an omitted bar writes generated rests first', () => {
    const r = setFret(song(), at(1, 0, 3), 7);
    expect(r.song.sections[0]!.bars[1]!.tracks!.gtr).toEqual({ beats: [{ d: 1, notes: [{ s: 3, f: 7 }] }] });
  });

  test('a reused section reports its first occurrence as the first changed bar', () => {
    const s = song();
    s.sections.push({ id: 'b', name: 'B', bars: [{}] });
    s.arrangement = ['a', 'b', 'a'];
    expect(setFret(s, at(3, 3, 6), 2).firstChangedBar).toBe(0);
    expect(setFret(s, at(4, 0, 6), 2).firstChangedBar).toBe(1);
  });

  test('drum tracks are read-only', () => {
    const s = song();
    s.tracks.push({ id: 'dr', name: 'Drums', kind: 'drums' });
    expect(() => setFret(s, at(0, 0, 1, 'dr'), 1)).toThrow(EditError);
  });
});

describe('note ops', () => {
  test('setFret adds a note to a chord, replaces one, and checks the range', () => {
    let s = setFret(song(), at(0, 3, 4), 7).song;
    expect(s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.at(-1)!.notes).toEqual([
      { s: 4, f: 7 },
      { s: 5, f: 5, tech: ['pm'] },
    ]);
    s = setFret(s, at(0, 3, 5), 'x').song;
    expect(s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.at(-1)!.notes![1]).toEqual({ s: 5, f: 'x', tech: ['pm'] });
    expect(() => setFret(s, at(0, 0, 6), 25)).toThrow(EditError);
    expect(() => setFret(s, at(0, 0, 7), 1)).toThrow(EditError);
  });

  test('deleting the last note makes a rest and drops note-only beat properties', () => {
    let s = setBeatProps(song(), at(0, 3, 5), { pick: 'down', text: 'hit it' }).song;
    s = deleteNote(s, at(0, 3, 5)).song;
    expect(s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.at(-1)).toEqual({ d: 4, rest: true, text: 'hit it' });
    expect(() => setBeatProps(s, at(0, 3, 5), { pick: 'up' })).toThrow(EditError);
  });

  test('techniques toggle and exclude their siblings', () => {
    let s = toggleTechnique(song(), at(0, 3, 5), 'h').song;
    s = toggleTechnique(s, at(0, 3, 5), 'sl').song;
    expect(s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.at(-1)!.notes![0]!.tech).toEqual(['pm', 'sl']);
    s = toggleTechnique(s, at(0, 3, 5), 'pm').song;
    s = toggleTechnique(s, at(0, 3, 5), 'sl').song;
    expect(s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.at(-1)!.notes![0]).toEqual({ s: 5, f: 5 });
    expect(() => toggleTechnique(s, at(0, 3, 4), 'v')).toThrow(EditError);
  });

  test('bend cycles through presets and back to none', () => {
    let s = song();
    const seen: unknown[] = [];
    for (let i = 0; i < 5; i++) {
      s = cycleBend(s, at(0, 3, 5)).song;
      seen.push(s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.at(-1)!.notes![0]!.bend ?? null);
    }
    expect(seen.at(-1)).toBeNull();
    expect(new Set(seen.map((x) => JSON.stringify(x))).size).toBe(5);
  });

  test('tie takes the previous fret, and fret changes follow the tie chain', () => {
    let s = toggleTie(song(), at(0, 2, 6)).song; // copy 3 of 3 ties to copy 2
    expect(errors(s)).toEqual([]);
    s = setFret(s, at(0, 1, 6), 9).song;
    const frets = s.sections[0]!.bars[0]!.tracks!.gtr!.beats!.map((b) => b.notes![0]!.f);
    expect(frets).toEqual([3, 9, 9, 5]);
    expect(errors(s)).toEqual([]);
    s = deleteNote(s, at(0, 1, 6)).song;
    expect(errors(s)).toEqual([]);
    expect(() => toggleTie(song(), at(0, 0, 6))).toThrow(EditError);
  });

  test('makeRest clears ties that depended on the beat', () => {
    let s = toggleTie(song(), at(0, 2, 6)).song;
    s = makeRest(s, at(0, 1, 6)).song;
    expect(errors(s)).toEqual([]);
  });

  test('materialize is a no-op on a plain authored beat', () => {
    const s = setFret(song(), at(0, 1, 6), 5).song;
    expect(materialize(s, at(0, 1, 6)).song).toBe(s);
    expect(writtenBars(s)).toHaveLength(2);
  });
});

describe('history', () => {
  test('undo/redo restore snapshots; keyed edits coalesce until sealed', () => {
    const h = new EditHistory();
    const s0 = song();
    const c = at(0, 3, 5);
    const s1 = setFret(s0, c, 1).song;
    h.record({ before: s0, after: s1, caretBefore: c, caretAfter: c, label: 'fret', key: 'f' });
    const s2 = setFret(s1, c, 12).song;
    h.record({ before: s1, after: s2, caretBefore: c, caretAfter: c, label: 'fret', key: 'f' });
    h.seal();
    const s3 = toggleTechnique(s2, c, 'v').song;
    h.record({ before: s2, after: s3, caretBefore: c, caretAfter: c, label: 'vibrato', key: 'f' });
    expect(h.undo()!.song).toBe(s2);
    expect(h.undo()!.song).toBe(s0);
    expect(h.undo()).toBeNull();
    expect(h.redo()!.song).toBe(s2);
  });
});

describe('rhythm ops', () => {
  const gtr = (s: Song) => s.sections[0]!.bars[0]!.tracks!.gtr!.beats!;
  const shape = (s: Song) => gtr(s).map((b) => `${b.rest ? 'r' : b.notes![0]!.f}/${b.d}${'.'.repeat(b.dots ?? 0)}${b.tuplet ? 't' : ''}`);

  test('longer takes time from the next beats; shorter leaves rests after', () => {
    const r = setDuration(song(), at(0, 0, 6), 2);
    expect(shape(r.song)).toEqual(['3/2', '3/4', '5/4']);
    expect(r.dropped).toBe(1);
    const r2 = setDuration(song(), at(0, 0, 6), 8, 1);
    expect(shape(r2.song)).toEqual(['3/8.', 'r/16', '3/4', '3/4', '5/4']);
    expect(gtr(r2.song)[0]!.chord).toBe('G5');
    expect(() => setDuration(song(), at(0, 3, 5), 2)).toThrow(EditError);
  });

  test('insert pushes the bar end out, delete pads at the end', () => {
    const ins = insertRest(song(), at(0, 1, 6), 4);
    expect(shape(ins.song)).toEqual(['3/4', 'r/4', '3/4', '3/4']);
    expect(ins.dropped).toBe(1);
    const del = deleteBeat(song(), at(0, 0, 6));
    expect(shape(del.song)).toEqual(['3/4', '3/4', '5/4', 'r/4']);
  });

  test('tuplets: make a triplet group from a beat, and back', () => {
    let s = setDuration(song(), at(0, 0, 6), 8).song; // 3/8 r/8 3/4 3/4 5/4
    s = setTuplet(s, at(0, 0, 6), [3, 2]).song;
    expect(shape(s)).toEqual(['3/8t', 'r/8t', 'r/8t', '3/4', '3/4', '5/4']);
    expect(errors(s)).toEqual([]);
    expect(() => setDuration(s, at(0, 1, 6), 4)).toThrow(EditError);
    s = setTuplet(s, at(0, 2, 6), null).song;
    expect(shape(s)).toEqual(['3/8', 'r/8', '3/4', '3/4', '5/4']);
  });

  test('rhythm ops on an omitted bar work from its generated rests', () => {
    const r = setDuration(song(), at(1, 0, 6), 4);
    expect(r.song.sections[0]!.bars[1]!.tracks!.gtr!.beats!.map((b) => b.d)).toEqual([4, 2, 4]);
    expect(errors(r.song)).toEqual([]);
  });
});

describe('toggleTechniqueRange', () => {
  const chord = (): Song => {
    const s = baseSong();
    s.sections[0].bars = [
      {
        tracks: {
          gtr: {
            beats: [
              {
                d: 4,
                notes: [
                  { s: 6, f: 0, tech: ['pm'] },
                  { s: 5, f: 2, tech: ['pm'] },
                ],
                times: 4,
              },
            ],
          },
        },
      },
    ];
    return s;
  };
  const pms = (s: Song) =>
    (s.sections[0]!.bars[0]!.tracks!.gtr!.beats ?? []).flatMap((b) => b.notes ?? []).filter((n) => n.tech?.includes('pm')).length;

  test('removes palm mute from every note in the selection', () => {
    const r = toggleTechniqueRange(chord(), at(0, 0, 6), { trackId: 'gtr', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 3 } }, 'pm');
    expect(pms(r.song)).toBe(0);
    expect(errors(r.song)).toEqual([]);
  });
  test('adds it everywhere when some notes lack it', () => {
    const one = toggleTechnique(chord(), at(0, 1, 6), 'pm').song;
    const r = toggleTechniqueRange(one, at(0, 0, 6), { trackId: 'gtr', from: { bar: 0, beat: 0 }, to: { bar: 0, beat: 3 } }, 'pm');
    expect(pms(r.song)).toBe(8);
  });
});

test('palm mute on a chord follows the caret note across the beat', () => {
  const s = baseSong();
  s.sections[0].bars = [
    {
      tracks: {
        gtr: {
          beats: [
            {
              d: 4,
              notes: [
                { s: 6, f: 3, tech: ['pm'] },
                { s: 5, f: 5, tech: ['pm'] },
              ],
              times: 4,
            },
          ],
        },
      },
    },
  ];
  const off = toggleTechniqueRange(s, at(0, 1, 6), null, 'pm').song;
  const beats = off.sections[0]!.bars[0]!.tracks!.gtr!.beats!;
  expect(beats.map((b) => b.notes!.map((n) => n.tech?.length ?? 0))).toEqual([
    [1, 1],
    [0, 0],
    [1, 1],
    [1, 1],
  ]);
  const on = toggleTechniqueRange(off, at(0, 1, 5), null, 'pm').song;
  expect(on.sections[0]!.bars[0]!.tracks!.gtr!.beats![1]!.notes!.map((n) => n.tech)).toEqual([['pm'], ['pm']]);
});
