// Undo in the tab editor (EditorSession): what Ctrl+Z / Ctrl+Shift+Z restore, and which outside
// changes it can and can't cross. The stack itself is tested in song-core's history.test.ts.

import { describe, expect, test } from 'bun:test';
import type { Song } from '@fretline/song-core';
import { EditorSession } from '../src/editor/editor.ts';

function song(): Song {
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'T' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: [{ id: 'a', name: 'A', bars: [{ tracks: { gtr: { beats: [{ d: 4, notes: [{ s: 6, f: 0 }], times: 4 }] } } }, {}] }],
  };
}
const fret = (s: Song, bar: number, beat: number, string: number) =>
  s.sections[0]!.bars[bar]!.tracks?.gtr?.beats?.[beat]?.notes?.find((n) => n.s === string)?.f;

describe('editor undo', () => {
  test('undo puts the caret back where the edit was made; redo where it ended', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'move', move: 'nextBar' });
    ed.run({ kind: 'digit', digit: 5 }, 0);
    const after = ed.caret;
    ed.run({ kind: 'move', move: 'prevBar' });
    expect(ed.run({ kind: 'undo' })).toMatchObject({ changedFrom: 0, caretMoved: true });
    expect(ed.caret).toMatchObject({ bar: 1, beat: 0, string: 6 });
    expect(fret(ed.song, 1, 0, 6)).toBeUndefined();
    ed.run({ kind: 'redo' });
    expect(ed.caret).toEqual(after);
    expect(fret(ed.song, 1, 0, 6)).toBe(5);
  });

  test('nothing to undo or redo changes nothing', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    const s = ed.song;
    expect(ed.run({ kind: 'undo' }).caretMoved).toBe(false);
    expect(ed.run({ kind: 'redo' }).caretMoved).toBe(false);
    expect(ed.song).toBe(s);
  });

  test('a new edit after undo means redo has nothing to bring back', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 3 }, 0);
    ed.run({ kind: 'undo' });
    ed.run({ kind: 'digit', digit: 7 }, 10_000);
    ed.run({ kind: 'redo' });
    expect(fret(ed.song, 0, 0, 6)).toBe(7);
  });

  test('a song replaced from outside (Claude wrote it) can’t be undone across', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 3 }, 0);
    const outside = { ...song(), tempo: 90 };
    ed.replaceSong(outside);
    expect(ed.history.canUndo).toBe(false);
    ed.run({ kind: 'undo' });
    expect(ed.song).toBe(outside);
  });

  test('a shared song adopted after a bandmate’s change keeps the undo steps', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'digit', digit: 3 }, 0);
    ed.adopt({ ...ed.song, tempo: 100 });
    expect(ed.history.canUndo).toBe(true);
  });

  test('a caret past the end of the song it undoes to is clamped into it', () => {
    const ed = new EditorSession(song(), 'gtr', { string: 6 });
    ed.run({ kind: 'insertBar', where: 'after' });
    ed.run({ kind: 'move', move: 'nextBar' });
    ed.run({ kind: 'move', move: 'nextBar' });
    expect(ed.caret.bar).toBe(2);
    // The undo step's caret is from before the bar was added; the song has 2 bars again.
    ed.run({ kind: 'undo' });
    expect(ed.song.sections[0]!.bars).toHaveLength(2);
    expect(ed.caret.bar).toBeLessThan(2);
  });
});
