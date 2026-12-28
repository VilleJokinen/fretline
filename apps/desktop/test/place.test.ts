// Where what is typed in Edit's details goes when the caret or the song moved meanwhile.
import { describe, expect, test } from 'bun:test';
import type { Caret, Song } from '@fretline/song-core';
import { EditorSession } from '../src/editor/editor.ts';
import { editCommandFor, writes } from '../src/editor/keys.ts';
import { decimal, follow, placeNow, type PlaceScope } from '../src/editor/place.ts';

const bar = (f: number, more: object = {}) => ({
  ...more,
  tracks: { gtr: { beats: [0, 1, 2, 3].map((n) => ({ d: 4, notes: [{ s: 1, f: f + n }] })) } },
});
const song = (bars: object[], arrangement?: string[], more: object[] = []): Song =>
  ({
    format: 'fretline.song',
    version: 1,
    meta: { title: 'T', author: 'user', license: 'original' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: [{ id: 'a', name: 'A', bars }, { id: 'b', name: 'B', bars: [bar(9)] }, ...more],
    ...(arrangement && { arrangement }),
  }) as unknown as Song;
const at = (bar: number, beat = 0): Caret => ({ trackId: 'gtr', bar, beat, string: 1 });
const now = (was: Song, next: Song, c: Caret, scope: PlaceScope) => {
  const p = placeNow({ ed: null as unknown as EditorSession, song: was, at: c }, structuredClone(next), scope);
  return p && [p.bar, p.beat];
};

test('follow: before, after and inside what changed', () => {
  expect(follow([1, 2, 3], [1, 2, 3], 1)).toBe(1);
  expect(follow([1, 2, 3], [9, 1, 2, 3], 1)).toBe(2);
  expect(follow([1, 2, 3], [1, 2], 2)).toBeNull();
  expect(follow([1, 2, 3], [1, 8, 3], 1)).toBe(1);
  expect(follow([1, 2, 3, 4], [1, 3, 2, 4], 1)).toBe(2);
  expect(follow([1, 2, 3], [1, 7, 8, 3], 1)).toBeNull();
});

describe('placeNow', () => {
  const was = song([bar(0), bar(5)]);

  test('the same bar after one came before it, and none when it was deleted', () => {
    expect(now(was, song([bar(7), bar(0), bar(5)]), at(1), 'bar')).toEqual([2, 0]);
    expect(now(was, song([bar(0)]), at(1), 'bar')).toBeNull();
    // Another part took a bar more.
    expect(now(was, song([bar(1), bar(2), bar(0), bar(5)]), at(2), 'bar')).toEqual([4, 0]);
  });

  test('the same beat, also when its bar moved, and none when that can’t be told', () => {
    expect(now(was, song([bar(7), bar(0), bar(5)]), at(1, 2), 'beat')).toEqual([2, 2]);
    const fewer = bar(5);
    fewer.tracks.gtr.beats = [{ d: 2, notes: [{ s: 1, f: 1 }] }, fewer.tracks.gtr.beats[3]!];
    expect(now(was, song([bar(0), fewer]), at(1, 1), 'beat')).toBeNull();
    expect(now(was, song([bar(0), fewer]), at(1, 3), 'beat')).toEqual([1, 1]);
  });

  test('a part by its id, in the time it plays that was meant', () => {
    const twice = song([bar(0), bar(5)], ['a', 'b', 'a']);
    expect(now(twice, song([bar(0), bar(5)], ['b', 'a', 'b', 'a']), at(3), 'part')).toEqual([4, 0]);
    expect(now(twice, song([bar(0), bar(5)], ['b', 'a']), at(4), 'bar')).toEqual([2, 0]);
    const gone = song([bar(0)]);
    gone.sections.shift();
    expect(now(twice, gone, at(0), 'part')).toBeNull();
  });

  test('bars with ids of their own are found by them', () => {
    const mine = song([bar(0, { id: 'x' }), bar(0, { id: 'y' })]);
    expect(now(mine, song([bar(0, { id: 'y' }), bar(3, { id: 'z' })]), at(1), 'bar')).toEqual([0, 0]);
    expect(now(mine, song([bar(0, { id: 'x' })]), at(1), 'bar')).toBeNull();
  });

  test('without the track there is no beat, but the bar is still there', () => {
    const other = song([bar(0), bar(5)]);
    other.tracks[0]!.id = 'lead';
    for (const s of other.sections) for (const b of s.bars) b.tracks = { lead: b.tracks!.gtr! };
    expect(now(was, other, at(1, 1), 'beat')).toBeNull();
    expect(
      placeNow({ ed: null as unknown as EditorSession, song: song([bar(0, { id: 'x' })]), at: at(0) }, song([bar(1, { id: 'x' })]), 'bar')
        ?.bar,
    ).toBe(0);
  });
});

describe('runAt', () => {
  test('writes there in one step; the caret and the selection stay, and undo goes there', () => {
    const ed = new EditorSession(song([bar(0), bar(5)]), 'gtr', { bar: 0, beat: 1 });
    ed.run({ kind: 'extend', move: 'nextBeat' });
    const sel = ed.selection();
    ed.runAt({ kind: 'barTempo', bpm: 90 }, at(1));
    expect(ed.song.sections[0]!.bars.map((b) => b.tempo)).toEqual([undefined, 90]);
    expect(ed.caret).toMatchObject({ bar: 0, beat: 2 });
    expect(ed.selection()).toEqual(sel);
    ed.run({ kind: 'undo' });
    expect(ed.song.sections[0]!.bars[1]!.tempo).toBeUndefined();
    expect(ed.caret.bar).toBe(1);
    expect(ed.history.canUndo).toBe(false);
  });

  test('what can’t be done says why and changes nothing', () => {
    const ed = new EditorSession(song([bar(0), bar(5)]), 'gtr');
    const before = ed.song;
    expect(ed.runAt({ kind: 'barTempo', bpm: Number('fast') }, at(1)).message).toMatch(/20–400/);
    expect(ed.runAt({ kind: 'timeSignature', ts: [33, 8] }, at(1)).message).toMatch(/33\/8/);
    expect(ed.song).toBe(before);
    expect(ed.caret.bar).toBe(0);
  });

  test('removing a part or a bar offers to take it back', () => {
    const ed = new EditorSession(song([bar(0), bar(5)]), 'gtr');
    expect(ed.run({ kind: 'deleteBar' })).toMatchObject({ takesBack: true, message: 'Deleted a bar with 4 notes.' });
    const step = ed.history.last;
    expect(ed.run({ kind: 'removeSection' })).toMatchObject({ takesBack: true, message: 'Removed A with 4 notes.' });
    expect(ed.history.last).not.toBe(step);
    ed.run({ kind: 'undo' });
    expect(ed.history.last).toBe(step);
  });
});

test('decimal: numbers as people write them, and nothing else', () => {
  expect(['92', ' 92.5 ', '92,5', '007'].map(decimal)).toEqual([92, 92.5, 92.5, 7]);
  for (const no of ['', '1e2', '0x5a', '+92', '-92', '92.', '.5', '9 2', 'fast', 'Infinity', '1,000.5']) expect(decimal(no)).toBeNaN();
});

test('writes: only what moves, opens or copies, and undo, is harmless', () => {
  const key = (code: string, mods: object = {}, k = code) => {
    const cmd = editCommandFor({ key: k, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
    return cmd && writes(cmd);
  };
  const [ctrl, shift, alt] = [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }];
  const no = [
    key('ArrowLeft'),
    key('ArrowRight', shift),
    key('ArrowRight', alt),
    key('KeyZ', ctrl),
    key('KeyY', ctrl),
    key('KeyC', ctrl),
    key('KeyA', ctrl),
    key('KeyL', ctrl),
    key('KeyB', shift),
    key('Enter'),
    key('Escape'),
  ];
  expect(no).toEqual(no.map(() => false));
  const yes = [
    key('Digit5', {}, '5'),
    key('KeyX'),
    key('Insert'),
    key('Insert', shift),
    key('Insert', ctrl),
    key('Delete', ctrl),
    key('Delete', shift),
    key('Digit3', alt),
    key('ArrowUp', alt),
    key('ArrowUp', ctrl),
    key('KeyD', ctrl),
    key('KeyD', { ctrlKey: true, shiftKey: true }),
    key('KeyV', ctrl),
    key('KeyX', ctrl),
  ];
  expect(yes).toEqual(yes.map(() => true));
});
