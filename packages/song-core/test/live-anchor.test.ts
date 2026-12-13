// Carets kept through bandmates' edits, and undo of own changes only (docs/22).

import { describe, expect, test } from 'bun:test';
import { insertBar, setFret, type Caret } from '../src/edit/index.ts';
import {
  anchorOf,
  assignBarIds,
  barIdAt,
  writtenIndexesOf,
  caretAt,
  diff,
  flatten,
  project,
  revertOps,
  shareKeys,
} from '../src/live/index.ts';
import type { Song } from '../src/schema.ts';
import { baseSong } from './helpers.ts';

function twoBars(): Song {
  const s = baseSong();
  s.sections[0].bars[0].tracks.gtr.beats = [
    { d: 4, notes: [{ s: 6, f: 0 }] },
    { d: 4, notes: [{ s: 6, f: 1 }] },
    { d: 4, notes: [{ s: 6, f: 2 }] },
    { d: 4, notes: [{ s: 6, f: 3 }] },
  ];
  s.sections[0].bars.push(structuredClone(s.sections[0].bars[0]));
  let n = 0;
  return assignBarIds(s, () => `b${n++}`);
}

const caret = (bar: number, beat: number): Caret => ({ trackId: 'gtr', bar, beat, string: 6 });

describe('anchors', () => {
  test('a caret stays on its bar and beat when a bar is inserted before it', () => {
    const song = twoBars();
    const a = anchorOf(song, caret(1, 2))!;
    expect(a.barId).toBe('b1');
    let n = 0;
    const after = assignBarIds(insertBar(song, caret(0, 0), 'before').song, () => `n${n++}`);
    expect(caretAt(after, a)).toMatchObject({ bar: 2, beat: 2 });
  });

  test('a deleted bar has no caret', () => {
    const song = twoBars();
    expect(caretAt(song, { barId: 'gone', trackId: 'gtr', unit: 0, string: 6 })).toBeNull();
  });
});

describe('bar ids of written bars', () => {
  test('maps both ways; a repeated section shows the bar twice', () => {
    const song = twoBars();
    expect(barIdAt(song, 1)).toBe('b1');
    expect(barIdAt(song, 9)).toBeNull();
    expect(writtenIndexesOf(song, 'b0')).toEqual([0]);
    const a = structuredClone(song.sections[0]!);
    const b = { ...structuredClone(a), id: 'other', name: 'Other' };
    b.bars = [{ ...b.bars[0]!, id: 'b9' }];
    const abA: Song = { ...song, sections: [a, b], arrangement: [a.id, b.id, a.id] };
    expect(writtenIndexesOf(abA, 'b1')).toEqual([1, 4]);
    expect(barIdAt(abA, 2)).toBe('b9');
  });
});

describe('revertOps', () => {
  test('undoes own change but leaves what someone changed since', () => {
    const base = twoBars();
    const k0 = shareKeys(base);
    // Mine: bar 1 beat 1 and bar 2 beat 1.
    const mine = setFret(setFret(base, caret(0, 0), 5).song, caret(1, 0), 7).song;
    const k1 = project(mine, k0);
    // A bandmate then changes bar 2 beat 1 again.
    const theirs = setFret(mine, caret(1, 0), 9).song;
    const k2 = project(theirs, k1);
    const ops = revertOps(k1, k0, k2);
    const keys = new Map(k2);
    for (const op of ops)
      if (op.v === undefined || op.v === null) keys.delete(op.k);
      else keys.set(op.k, op.v);
    const changed = ops.map((o) => o.k);
    expect(changed.length).toBeGreaterThan(0);
    // Nothing of bar 2 (theirs now) is touched.
    const bar2 = [...k2.keys()].filter((k) => k.startsWith('note/b1/'));
    expect(changed.some((k) => bar2.includes(k))).toBe(false);
  });
});

describe('an edit measured from an older version (Claude via MCP)', () => {
  test('only what changed since the base goes out; a bandmate’s newer note stays', () => {
    const base = twoBars();
    const k0 = shareKeys(base);
    const bandmate = setFret(base, caret(1, 0), 9).song;
    const now = project(bandmate, k0);
    const claude = setFret(base, caret(0, 1), 4).song; // made from the base, without the bandmate's note
    const ops = diff(project(base, now), project(claude, now));
    const after = new Map(now);
    for (const op of ops)
      if (op.v === undefined) after.delete(op.k);
      else after.set(op.k, op.v);
    const song = flatten(after);
    const notes = (bar: number, beat: number) => song.sections[0]!.bars[bar]!.tracks!['gtr']!.beats![beat]!.notes!;
    expect(notes(0, 1).find((n) => n.s === 6)?.f).toBe(4);
    expect(notes(1, 0).find((n) => n.s === 6)?.f).toBe(9);
  });
});
