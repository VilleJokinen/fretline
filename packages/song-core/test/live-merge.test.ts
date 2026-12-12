// How concurrent edits merge (docs/22 "What like Google Docs means for tab").

import { describe, expect, test } from 'bun:test';
import { deleteBar, getIn, insertBar, setFret, writtenBars, type Caret } from '../src/edit/index.ts';
import { between, LiveDoc, positionsFor, shareKeys, spread, type Batch, type Sequenced } from '../src/live/index.ts';
import type { Beat, Song } from '../src/schema.ts';
import { baseSong } from './helpers.ts';

function twoBarSong(): Song {
  const s = baseSong();
  s.sections[0].bars.push(structuredClone(s.sections[0].bars[0]));
  return s;
}

/** Two clients and a server; batches reach the server in the order `deliver` is called. */
function room(song: Song) {
  const keys = shareKeys(song);
  const a = new LiveDoc(keys, 0, { user: 'a' }, 'a');
  const b = new LiveDoc(keys, 0, { user: 'b' }, 'b');
  const log: Sequenced[] = [];
  const deliver = (batch: Batch | undefined) => {
    if (batch) log.push({ ...batch, seq: log.length + 1, at: 0 });
  };
  const sync = () => {
    for (const d of [a, b]) while (d.seq < log.length) d.receive(log[d.seq]!);
  };
  return { a, b, deliver, sync };
}

const at = (trackId: string, bar: number, beat: number, string: number): Caret => ({ trackId, bar, beat, string });
const beat0 = (s: Song, bar = 0): Beat => getIn(s, writtenBars(s)[bar]!.barPath + '/tracks/gtr/beats/0') as Beat;

describe('concurrent edits', () => {
  test('two people on different strings of the same beat: both kept', () => {
    const r = room(twoBarSong());
    const ea = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song);
    const eb = r.b.edit(setFret(r.b.song, at('gtr', 0, 0, 2), 7).song);
    r.deliver(ea?.batch);
    r.deliver(eb?.batch);
    r.sync();
    expect(JSON.stringify(r.a.song)).toBe(JSON.stringify(r.b.song));
    const notes = beat0(r.a.song).notes!.map((n) => [n.s, n.f]);
    expect(notes).toContainEqual([1, 5]);
    expect(notes).toContainEqual([2, 7]);
  });

  test('the same note: the change the server got last wins', () => {
    const r = room(twoBarSong());
    const ea = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song);
    const eb = r.b.edit(setFret(r.b.song, at('gtr', 0, 0, 1), 7).song);
    r.deliver(eb?.batch);
    r.deliver(ea?.batch);
    r.sync();
    expect(beat0(r.b.song).notes!.find((n) => n.s === 1)!.f).toBe(5);
    expect(JSON.stringify(r.a.song)).toBe(JSON.stringify(r.b.song));
  });

  test('a bar inserted before keeps a bandmate’s edit on the bar they meant', () => {
    const r = room(twoBarSong());
    const ea = r.a.edit(insertBar(r.a.song, at('gtr', 0, 0, 1), 'before').song);
    const eb = r.b.edit(setFret(r.b.song, at('gtr', 1, 0, 3), 9).song);
    r.deliver(ea?.batch);
    r.deliver(eb?.batch);
    r.sync();
    const s = r.a.song;
    expect(writtenBars(s)).toHaveLength(3);
    // b edited the second bar; after a's insert that bar is the third.
    expect(beat0(s, 2).notes!.find((n) => n.s === 3)!.f).toBe(9);
    expect(JSON.stringify(s)).toBe(JSON.stringify(r.b.song));
  });

  test('an edit to a bar someone deleted is dropped', () => {
    const r = room(twoBarSong());
    const ea = r.a.edit(deleteBar(r.a.song, at('gtr', 1, 0, 1)).song);
    const eb = r.b.edit(setFret(r.b.song, at('gtr', 1, 0, 3), 9).song);
    r.deliver(ea?.batch);
    r.deliver(eb?.batch);
    r.sync();
    expect(writtenBars(r.b.song)).toHaveLength(1);
    expect(JSON.stringify(r.a.song)).toBe(JSON.stringify(r.b.song));
  });

  test('offline edits are kept and shown at once', () => {
    const r = room(twoBarSong());
    const ea = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song)!;
    expect(beat0(r.a.song).notes![0]!.f).toBe(5);
    expect(r.a.pending).toHaveLength(1);
    r.deliver(ea.batch);
    r.sync();
    expect(r.a.pending).toHaveLength(0);
    expect(beat0(r.b.song).notes![0]!.f).toBe(5);
  });
});

describe('rejects and resyncs', () => {
  test('a rejected batch disappears and the rest stays', () => {
    const r = room(twoBarSong());
    const one = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song)!;
    r.a.edit(setFret(r.a.song, at('gtr', 1, 0, 2), 3).song);
    r.a.reject(one.batch.id);
    expect(beat0(r.a.song).notes!.map((n) => n.s)).toEqual([6]);
    expect(beat0(r.a.song, 1).notes!.find((n) => n.s === 2)!.f).toBe(3);
  });

  test('resumed batches show at once and clear on their echo', () => {
    const r = room(twoBarSong());
    const e = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song)!;
    const fresh = new LiveDoc(r.a.confirmed, 0, { user: 'a' }, 'a2');
    fresh.resume(r.a.pending);
    expect(beat0(fresh.song).notes!.find((n) => n.s === 1)!.f).toBe(5);
    r.deliver(e.batch);
    fresh.receive({ ...e.batch, seq: 1, at: 0 });
    expect(fresh.pending).toHaveLength(0);
  });
});

describe('own-changes undo', () => {
  test('undo reverts my note but not a bandmate’s later change to it', () => {
    const r = room(twoBarSong());
    const mine = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song)!;
    r.deliver(mine.batch);
    r.sync();
    const theirs = r.b.edit(setFret(r.b.song, at('gtr', 0, 0, 1), 7).song)!;
    r.deliver(theirs.batch);
    r.sync();
    expect(r.a.undoOps(mine.undo)).toEqual([]);
  });

  test('undo reverts my note when nobody touched it since', () => {
    const r = room(twoBarSong());
    const before = JSON.stringify(r.a.song);
    const mine = r.a.edit(setFret(r.a.song, at('gtr', 0, 0, 1), 5).song)!;
    r.deliver(mine.batch);
    const other = r.b.edit(setFret(r.b.song, at('gtr', 1, 0, 2), 3).song)!;
    r.deliver(other.batch);
    r.sync();
    const undo = r.a.local(r.a.undoOps(mine.undo))!;
    r.deliver(undo.batch);
    r.sync();
    // My note is gone, theirs stays.
    expect(beat0(r.a.song).notes!.map((n) => n.s)).toEqual([6]);
    expect(beat0(r.a.song, 1).notes!.find((n) => n.s === 2)!.f).toBe(3);
    expect(JSON.stringify(r.a.song)).not.toBe(before);
    expect(JSON.stringify(r.a.song)).toBe(JSON.stringify(r.b.song));
  });
});

describe('positions', () => {
  test('between and spread keep order', () => {
    const ps = spread(100);
    for (let i = 1; i < ps.length; i++) expect(ps[i - 1]! < ps[i]!).toBe(true);
    let lo: string | null = null;
    let hi: string | null = 'i';
    for (let i = 0; i < 200; i++) {
      const m = between(lo, hi);
      if (lo !== null) expect(lo < m).toBe(true);
      expect(m < hi!).toBe(true);
      expect(m.endsWith('0')).toBe(false);
      if (i % 2) lo = m;
      else hi = m;
    }
  });

  test('positionsFor keeps what is in order and slots in the rest', () => {
    const old: Record<string, string> = { a: '2', b: '5', c: '8' };
    const out = positionsFor(['a', 'x', 'b', 'c'], (id) => old[id]);
    expect(out[0]).toBe('2');
    expect(out[2]).toBe('5');
    expect(out[3]).toBe('8');
    expect(out[1]! > '2' && out[1]! < '5').toBe(true);
    const moved = positionsFor(['c', 'a', 'b'], (id) => old[id]);
    expect(moved.slice(1)).toEqual(['2', '5']);
    expect(moved[0]! < '2').toBe(true);
  });
});
