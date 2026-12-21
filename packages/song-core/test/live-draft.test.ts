// Drafts of Claude's edits to a shared song (docs/34): built without sending, accepted later on
// top of whatever the band did meanwhile.

import { describe, expect, test } from 'bun:test';
import { barRanges, changeOps, draftChanges, draftEdit, draftOverlap, LiveDoc, shareKeys } from '../src/live/index.ts';
import type { Song } from '../src/schema.ts';
import { baseSong } from './helpers.ts';

const bar = (f: number) => ({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f }] }] } } });
const frets = (s: Song) => s.sections.flatMap((x) => x.bars.map((b) => b.tracks?.['gtr']?.beats?.[0]?.notes?.[0]?.f));
const setFret = (s: Song, sec: number, b: number, f: number) => {
  s.sections[sec]!.bars[b]!.tracks!['gtr']!.beats![0]!.notes![0]!.f = f;
};

function live(): LiveDoc {
  const s = baseSong();
  s.sections[0].bars = [bar(0), bar(1)];
  s.sections.push({ id: 'b', name: 'B', bars: [bar(5)] });
  s.arrangement = ['a', 'b'];
  return new LiveDoc(shareKeys(s), 0, { user: 'u' }, 'c');
}

describe('draftEdit', () => {
  test('builds the draft without touching the live song', () => {
    const doc = live();
    const read = doc.song;
    const next = structuredClone(read);
    setFret(next, 0, 1, 9);
    const draft = draftEdit(read, read, next, doc.keys)!;
    expect(frets(draft)).toEqual([0, 9, 5]);
    expect(frets(doc.song)).toEqual([0, 1, 5]);
  });

  test('later edits stack on the draft', () => {
    const doc = live();
    const read = doc.song;
    const a = structuredClone(read);
    setFret(a, 0, 0, 3);
    const d1 = draftEdit(read, read, a, doc.keys)!;
    const b = structuredClone(d1); // Claude read the draft
    b.sections[1]!.bars.push(bar(7) as never);
    const d2 = draftEdit(d1, d1, b, doc.keys)!;
    expect(frets(d2)).toEqual([3, 1, 5, 7]);
  });

  test('an edit that changes nothing gives null', () => {
    const doc = live();
    const read = doc.song;
    expect(draftEdit(read, read, structuredClone(read), doc.keys)).toBeNull();
  });
});

describe('draftChanges', () => {
  test('lists changed and new bars, and song-wide changes', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    setFret(next, 0, 1, 9);
    next.sections[1]!.bars.push(bar(7) as never);
    next.tempo = 132;
    const draft = draftEdit(base, base, next, doc.keys)!;
    const c = draftChanges(base, draft, doc.keys);
    expect(c.bars).toEqual([2, 4]);
    expect(c.removedBars).toBe(0);
    expect(c.other).toEqual(['tempo 120 → 132']);
  });

  test('counts removed bars', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    next.sections[0]!.bars.pop();
    const draft = draftEdit(base, base, next, doc.keys)!;
    const c = draftChanges(base, draft, doc.keys);
    expect(c.removedBars).toBe(1);
    expect(c.bars).toEqual([]);
  });
});

describe('accepting a draft', () => {
  test('keeps a bandmate edit made meanwhile and reports no overlap', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    setFret(next, 1, 0, 8);
    const draft = draftEdit(base, base, next, doc.keys)!;
    const mikko = structuredClone(doc.song);
    setFret(mikko, 0, 0, 2);
    doc.local(changeOps(doc.song, mikko, doc.keys));
    expect(draftOverlap(base, draft, doc.keys, doc.song)).toEqual({ bars: [], other: false, count: 0 });
    doc.local(changeOps(base, draft, doc.keys));
    expect(frets(doc.song)).toEqual([2, 1, 8]);
  });

  test('reports where the band changed what the draft changes', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    setFret(next, 0, 1, 9);
    const draft = draftEdit(base, base, next, doc.keys)!;
    const mikko = structuredClone(doc.song);
    setFret(mikko, 0, 1, 4);
    doc.local(changeOps(doc.song, mikko, doc.keys));
    const o = draftOverlap(base, draft, doc.keys, doc.song);
    expect(o.bars).toEqual([2]);
    expect(o.count).toBe(1);
    doc.local(changeOps(base, draft, doc.keys));
    expect(frets(doc.song)).toEqual([0, 9, 5]);
  });

  test('a bar deleted meanwhile stays deleted', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    setFret(next, 1, 0, 8);
    const draft = draftEdit(base, base, next, doc.keys)!;
    const mikko = structuredClone(doc.song);
    mikko.sections[1]!.bars = [bar(6) as never]; // section B rewritten: its old bar is gone
    doc.local(changeOps(doc.song, mikko, doc.keys));
    doc.local(changeOps(base, draft, doc.keys));
    expect(frets(doc.song)).toEqual([0, 1, 6]);
  });
});

test('barRanges', () => {
  expect(barRanges([13, 5, 6, 7, 8])).toBe('5–8, 13');
  expect(barRanges([1])).toBe('1');
  expect(barRanges([])).toBe('');
});
