// EditHistory (edit/history.ts): the undo stack behind Ctrl+Z in the tab editor and for shared songs.
// Snapshots are compared by identity, so plain tagged objects stand in for songs here.

import { describe, expect, test } from 'bun:test';
import { EditHistory } from '../src/edit/history.ts';
import type { Caret } from '../src/edit/types.ts';
import type { Song } from '../src/schema.ts';

const songs = Array.from({ length: 12 }, (_, i) => ({ tag: i }) as unknown as Song);
const S = (i: number) => songs[i]!;
const caret = (beat: number): Caret => ({ trackId: 'gtr', bar: 0, beat, string: 1 });
/** Step i → i + 1, caret moving from beat i to beat i + 1. */
const step = (i: number, key?: string) => ({
  before: S(i),
  after: S(i + 1),
  caretBefore: caret(i),
  caretAfter: caret(i + 1),
  label: `step ${i}`,
  key,
});
const tag = (s: Song | undefined) => (s as unknown as { tag: number } | undefined)?.tag;

describe('EditHistory', () => {
  test('empty: nothing to undo or redo', () => {
    const h = new EditHistory();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  test('undo and redo walk the steps with their songs, carets and labels', () => {
    const h = new EditHistory();
    h.record(step(0));
    h.record(step(1));
    expect(h.undo()).toEqual({ song: S(1), from: S(2), caret: caret(1), label: 'step 1' });
    expect(h.canRedo).toBe(true);
    expect(h.undo()).toEqual({ song: S(0), from: S(1), caret: caret(0), label: 'step 0' });
    expect(h.canUndo).toBe(false);
    expect(h.redo()).toEqual({ song: S(1), from: S(0), caret: caret(1), label: 'step 0' });
    expect(h.redo()).toEqual({ song: S(2), from: S(1), caret: caret(2), label: 'step 1' });
    expect(h.canRedo).toBe(false);
  });

  test('a new edit after undo drops what could be redone', () => {
    const h = new EditHistory();
    h.record(step(0));
    h.record(step(1));
    h.undo();
    h.record({ ...step(1), after: S(9), label: 'other' });
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
    expect(tag(h.undo()!.from)).toBe(9);
  });

  test('keyed steps merge only when each starts where the last ended', () => {
    const h = new EditHistory();
    h.record(step(0, 'fret'));
    h.record(step(1, 'fret'));
    h.record(step(2, 'fret'));
    const one = h.undo()!;
    expect(tag(one.song)).toBe(0);
    expect(tag(one.from)).toBe(3);
    expect(one.caret).toEqual(caret(0));
    expect(h.canUndo).toBe(false);
    // Redo brings the merged step back whole, caret at its end.
    expect(h.redo()).toMatchObject({ song: S(3), caret: caret(3) });

    // A different key, or a gap between snapshots, starts a new step.
    const g = new EditHistory();
    g.record(step(0, 'fret'));
    g.record(step(1, 'tempo'));
    g.record({ ...step(5, 'tempo') });
    expect([g.undo(), g.undo(), g.undo()].map((u) => tag(u!.song))).toEqual([5, 1, 0]);
    // Unkeyed steps never merge.
    const u = new EditHistory();
    u.record(step(0));
    u.record(step(1));
    expect(tag(u.undo()!.song)).toBe(1);
  });

  test('seal stops the next keyed step merging; so do undo and redo', () => {
    const h = new EditHistory();
    h.record(step(0, 'k'));
    h.seal();
    h.record(step(1, 'k'));
    expect(tag(h.undo()!.song)).toBe(1);
    // After an undo the next keyed record is its own step, even with the same key and snapshot.
    h.record(step(1, 'k'));
    expect(tag(h.undo()!.song)).toBe(1);
    expect(tag(h.undo()!.song)).toBe(0);
    h.redo();
    h.record(step(1, 'k'));
    expect(tag(h.undo()!.song)).toBe(1);
  });

  test('a seal is used up by the next record', () => {
    const h = new EditHistory();
    h.seal();
    h.record(step(0, 'k'));
    h.record(step(1, 'k'));
    expect(tag(h.undo()!.song)).toBe(0);
    expect(h.canUndo).toBe(false);
  });

  test('the oldest steps fall off past the limit', () => {
    const h = new EditHistory(3);
    for (let i = 0; i < 5; i++) h.record(step(i));
    const back: (number | undefined)[] = [];
    for (let u = h.undo(); u; u = h.undo()) back.push(tag(u.song));
    expect(back).toEqual([4, 3, 2]);
  });

  test('clear forgets both directions', () => {
    const h = new EditHistory();
    h.record(step(0));
    h.record(step(1));
    h.undo();
    h.clear();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });

  test('retarget: the next keyed step merges into the song the last one became', () => {
    // A shared song: the edit came back from the live model as a new object (bar ids added).
    const h = new EditHistory();
    h.record(step(0, 'k'));
    h.retarget(S(7));
    h.record({ ...step(7, 'k') });
    const u = h.undo()!;
    expect(tag(u.song)).toBe(0);
    expect(tag(u.from)).toBe(8);
    expect(h.canUndo).toBe(false);
    // Nothing to retarget on an empty stack.
    new EditHistory().retarget(S(1));
  });

  test('retargetUndone: redo starts from the song the undo was applied as', () => {
    const h = new EditHistory();
    h.record(step(0));
    h.undo();
    h.retargetUndone(S(6));
    expect(h.redo()).toMatchObject({ song: S(1), from: S(6) });
    new EditHistory().retargetUndone(S(1));
  });
});
