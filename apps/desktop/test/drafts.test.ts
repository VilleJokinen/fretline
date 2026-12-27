// Drafts of Claude's edits to shared songs (docs/34): kept in this app until accepted or discarded.

import { beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { LiveDoc, shareKeys, type Song } from '@fretline/song-core';
import { MemoryStore } from '../src/settings/settings.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let mod: typeof import('../src/shared/drafts.svelte.ts');
beforeAll(async () => {
  mod = await import('../src/shared/drafts.svelte.ts');
});

const ID = 'shared-0123456789abcdef-AbC_-123xyZ0';
const bar = (f: number) => ({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f }] }] } } });
const frets = (s: Song) => s.sections.flatMap((x) => x.bars.map((b) => b.tracks?.['gtr']?.beats?.[0]?.notes?.[0]?.f));

function live(): LiveDoc {
  const s = {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'Jam' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: [{ id: 'a', name: 'A', bars: [bar(0), bar(1), bar(2)] }],
  } as unknown as Song;
  return new LiveDoc(shareKeys(s), 0, { user: 'u' }, 'c');
}

function withFret(s: Song, i: number, f: number): Song {
  const n = structuredClone(s);
  n.sections[0]!.bars[i]!.tracks!['gtr']!.beats![0]!.notes![0]!.f = f;
  return n;
}

describe('ClaudeDrafts', () => {
  test('edits stack into one draft that survives a restart', async () => {
    const store = new MemoryStore();
    const doc = live();
    const drafts = new mod.ClaudeDrafts(store);
    const read = doc.song;
    const r1 = drafts.add(ID, doc.song, doc.keys, read, withFret(read, 0, 5))!;
    expect(r1.changes.bars).toEqual([1]);
    const d1 = drafts.get(ID)!;
    const r2 = drafts.add(ID, doc.song, doc.keys, d1.song, withFret(d1.song, 2, 7))!;
    expect(r2.changes.bars).toEqual([1, 3]);
    expect(r2.draft!.rev).toBe(2);
    expect(r2.draft!.edits).toBe(2);
    expect(frets(r2.draft!.song)).toEqual([5, 1, 7]);
    expect(frets(doc.song)).toEqual([0, 1, 2]); // nothing went to the band

    const again = new mod.ClaudeDrafts(store);
    await again.load();
    expect(frets(again.get(ID)!.song)).toEqual([5, 1, 7]);
    expect(again.changes(ID)!.bars).toEqual([1, 3]);
  });

  test('an edit that changes nothing gives null and leaves no draft', () => {
    const doc = live();
    const drafts = new mod.ClaudeDrafts(new MemoryStore());
    expect(drafts.add(ID, doc.song, doc.keys, doc.song, structuredClone(doc.song))).toBeNull();
    expect(drafts.get(ID)).toBeUndefined();
  });

  test('a draft edited back to the band’s song is dropped', () => {
    const doc = live();
    const drafts = new mod.ClaudeDrafts(new MemoryStore());
    drafts.add(ID, doc.song, doc.keys, doc.song, withFret(doc.song, 1, 9));
    const d = drafts.get(ID)!;
    const r = drafts.add(ID, doc.song, doc.keys, d.song, withFret(d.song, 1, 1))!;
    expect(r.draft).toBeNull();
    expect(drafts.get(ID)).toBeUndefined();
  });

  test('remove records the outcome; a new draft clears it; forget drops both', () => {
    const doc = live();
    const drafts = new mod.ClaudeDrafts(new MemoryStore(), () => new Date('2026-12-21T10:00:00Z'));
    drafts.add(ID, doc.song, doc.keys, doc.song, withFret(doc.song, 0, 3));
    drafts.reviewing = ID;
    expect(drafts.viewing(ID)).toBe(true);
    drafts.remove(ID, 'discarded');
    expect(drafts.reviewing).toBeNull();
    expect(drafts.last[ID]).toEqual({ outcome: 'discarded', at: '2026-12-21T10:00:00.000Z' });
    drafts.add(ID, doc.song, doc.keys, doc.song, withFret(doc.song, 0, 4));
    expect(drafts.last[ID]).toBeUndefined();
    drafts.forget(ID);
    expect(drafts.get(ID)).toBeUndefined();
  });

  test('a discard can be taken back, unless Claude has started another draft', async () => {
    const doc = live();
    const store = new MemoryStore();
    const drafts = new mod.ClaudeDrafts(store);
    drafts.add(ID, doc.song, doc.keys, doc.song, withFret(doc.song, 0, 3));
    const d = drafts.get(ID)!;
    drafts.remove(ID, 'discarded');
    expect(drafts.restore(d)).toBe(true);
    expect(drafts.last[ID]).toBeUndefined();
    const again = new mod.ClaudeDrafts(store);
    await again.load();
    expect(frets(again.get(ID)!.song)).toEqual(frets(d.song));
    drafts.remove(ID, 'discarded');
    drafts.add(ID, doc.song, doc.keys, doc.song, withFret(doc.song, 0, 4));
    expect(drafts.restore(d)).toBe(false);
    expect(frets(drafts.get(ID)!.song)[0]).toBe(4);
  });

  test('a broken stored draft is ignored', async () => {
    const store = new MemoryStore();
    store.set('sharedDrafts', { [ID]: { songId: ID, base: { nope: 1 }, song: {} } });
    const drafts = new mod.ClaudeDrafts(store);
    await drafts.load();
    expect(drafts.get(ID)).toBeUndefined();
  });

  test('describeChanges', () => {
    expect(mod.describeChanges({ bars: [5, 6, 7, 8, 13], removedBars: 1, other: ['tempo 120 → 132'] })).toBe(
      'bars 5–8, 13 changed; 1 bar removed; tempo 120 → 132',
    );
    expect(mod.describeChanges({ bars: [2], removedBars: 0, other: [] })).toBe('bar 2 changed');
  });
});
