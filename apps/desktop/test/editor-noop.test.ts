// Edits that change nothing: no undo step, and no change reported (so the app doesn't re-render,
// save a new revision or send an edit to a shared room for them).

import { describe, expect, test } from 'bun:test';
import type { Song } from '@fretline/song-core';
import { EditorSession, sameValue } from '../src/editor/editor.ts';
import type { EditCommand } from '../src/editor/keys.ts';

function song(): Song {
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'T' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: [
      {
        id: 'a',
        name: 'A',
        bars: [
          {
            tracks: {
              gtr: {
                beats: [
                  { d: 4, notes: [{ s: 6, f: 3 }] },
                  { d: 4, rest: true },
                  { d: 2, rest: true },
                ],
              },
            },
          },
          {},
        ],
      },
    ],
  };
}

const NOOPS: [string, EditCommand][] = [
  ['the same fret typed again', { kind: 'digit', digit: 3 }],
  ['transpose by 0', { kind: 'transpose', semitones: 0 }],
  ['no bend on an unbent note', { kind: 'setBend', bend: null }],
  ['no beat properties', { kind: 'beatProps', props: {} }],
  ['no bar tempo where there is none', { kind: 'barTempo', bpm: null }],
  ['no marker where there is none', { kind: 'barMarker', text: null }],
  ['no time signature change where there is none', { kind: 'timeSignature', ts: null }],
  ['no repeat where there is none', { kind: 'sectionRepeat', times: null }],
  ['the same section name', { kind: 'renameSection', name: 'A' }],
  ['the same song tempo', { kind: 'songTempo', bpm: 120 }],
  ['a song tempo that rounds to the same', { kind: 'songTempo', bpm: 120.001 }],
  ['the same title', { kind: 'songInfo', info: { title: 'T' } }],
  ['clearing an artist there is none of', { kind: 'songInfo', info: { artist: '' } }],
  ['the same song time signature', { kind: 'songTimeSignature', ts: [4, 4] }],
  ['the same track name', { kind: 'trackProps', trackId: 'gtr', props: { name: 'Guitar' } }],
  ['the same tuning', { kind: 'retune', trackId: 'gtr', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], keep: 'frets' }],
];

describe('edits that change nothing', () => {
  test.each(NOOPS)('%s: no undo step, no change', (_, cmd) => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    const before = ed.song;
    const out = ed.run(cmd, 1e9);
    expect(out.changedFrom).toBeNull();
    expect(ed.song).toBe(before);
    expect(ed.history.canUndo).toBe(false);
  });

  test('a no-op after a real edit leaves that edit as the one Ctrl+Z undoes', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'songTempo', bpm: 90 });
    ed.run({ kind: 'songTempo', bpm: 90 });
    ed.run({ kind: 'transpose', semitones: 0 });
    expect(ed.run({ kind: 'undo' }).changedFrom).toBe(0);
    expect(ed.song.tempo).toBe(120);
    expect(ed.history.canUndo).toBe(false);
  });

  test('a no-op keeps what can be redone', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'songTempo', bpm: 90 });
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'songTempo', bpm: 120 });
    expect(ed.history.canRedo).toBe(true);
    ed.run({ kind: 'redo' });
    expect(ed.song.tempo).toBe(90);
  });

  test('typing a two-digit fret over the same first digit is one undo step', () => {
    const s = song();
    s.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.notes![0]!.f = 1;
    const ed = new EditorSession(s, 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 1 }, 1000);
    expect(ed.history.canUndo).toBe(false);
    expect(ed.run({ kind: 'digit', digit: 2 }, 1100).changedFrom).toBe(0);
    expect(ed.song.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.notes![0]!.f).toBe(12);
    ed.run({ kind: 'undo' });
    expect(ed.song.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.notes![0]!.f).toBe(1);
    expect(ed.history.canUndo).toBe(false);
  });

  test('real edits are still recorded', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    expect(ed.run({ kind: 'digit', digit: 5 }, 0).changedFrom).toBe(0);
    expect(ed.history.canUndo).toBe(true);
  });
});

describe('sameValue', () => {
  test('compares JSON values by content, ignoring key order', () => {
    expect(sameValue({ a: 1, b: [1, { c: 'x' }] }, { b: [1, { c: 'x' }], a: 1 })).toBe(true);
    expect(sameValue([1, 2], [1, 2])).toBe(true);
    expect(sameValue(null, null)).toBe(true);
  });

  test('tells values apart', () => {
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameValue({ a: 1, b: 2 }, { a: 1, c: 2 })).toBe(false);
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false);
    expect(sameValue([1], { 0: 1 })).toBe(false);
    expect(sameValue({ a: null }, { a: {} })).toBe(false);
    expect(sameValue(1, '1')).toBe(false);
  });

  test('is fast on a long song when an edit shares the unchanged parts', () => {
    const big = song();
    const bar = big.sections[0]!.bars[0]!;
    big.sections = Array.from({ length: 200 }, (_, i) => ({
      id: `s${i}`,
      name: `S${i}`,
      bars: Array.from({ length: 10 }, () => structuredClone(bar)),
    }));
    const edited = { ...big, sections: big.sections.map((s, i) => (i === 199 ? { ...s, name: 'Changed' } : s)) };
    const t = performance.now();
    for (let i = 0; i < 100; i++) expect(sameValue(big, edited)).toBe(false);
    expect((performance.now() - t) / 100).toBeLessThan(5);
  });
});
