// An edit made from an older copy of a shared song (Claude's, via the MCP server) applied on top
// of the live song: changeOps.

import { describe, expect, test } from 'bun:test';
import { changeOps, LiveDoc, project, shareKeys } from '../src/live/index.ts';
import type { Song } from '../src/schema.ts';
import { baseSong } from './helpers.ts';

const bar = (f: number) => ({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f }] }] } } });
const frets = (s: Song) => s.sections.flatMap((x) => x.bars.map((b) => b.tracks?.['gtr']?.beats?.[0]?.notes?.[0]?.f));

function live(): LiveDoc {
  const s = baseSong();
  s.sections[0].bars = [bar(0), bar(1)];
  s.sections.push({ id: 'b', name: 'B', bars: [bar(5)] });
  s.arrangement = ['a', 'b'];
  return new LiveDoc(shareKeys(s), 0, { user: 'u' }, 'c');
}

describe('changeOps', () => {
  test('new bars without ids land (a plain project of them throws)', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    next.sections[1]!.bars = [bar(7), bar(8), bar(9)]; // a rewritten section: no bar ids
    expect(() => project(next, doc.keys)).toThrow();
    doc.local(changeOps(base, next, doc.keys));
    expect(frets(doc.song)).toEqual([0, 1, 7, 8, 9]);
  });

  test('a copied bar keeps its own keys instead of merging with the original', () => {
    const doc = live();
    const base = doc.song;
    const next = structuredClone(base);
    const copy = structuredClone(next.sections[0]!.bars[0]!); // same id
    copy.tracks!['gtr']!.beats![0]!.notes![0]!.f = 3;
    next.sections[1]!.bars.push(copy);
    doc.local(changeOps(base, next, doc.keys));
    expect(frets(doc.song)).toEqual([0, 1, 5, 3]);
  });

  test('edits made meanwhile by others are kept', () => {
    const doc = live();
    const base = doc.song;
    const other = structuredClone(base);
    other.sections[0]!.bars[0]!.tracks!['gtr']!.beats![0]!.notes![0]!.f = 2;
    doc.local(changeOps(base, other, doc.keys)); // a bandmate's edit
    const next = structuredClone(base);
    next.sections[1]!.bars = [bar(7), bar(8)];
    doc.local(changeOps(base, next, doc.keys));
    expect(frets(doc.song)).toEqual([2, 1, 7, 8]);
  });
});
