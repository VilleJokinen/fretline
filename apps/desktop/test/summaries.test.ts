// When the song list's summaries are made, kept and dropped (library/summaries.svelte.ts).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { join } from 'node:path';
import type { Song } from '@fretline/song-core';
import type { SongEntry } from '../src/library/library.ts';
import type { SongSummaries } from '../src/library/summaries.svelte.ts';
import { MemoryStore, SUMMARIES_KEY } from '../src/settings/settings.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let mod: typeof import('../src/library/summaries.svelte.ts');
let state: <T>(v: T) => { get(): T; set(v: T): void };
beforeAll(async () => {
  mod = await import('../src/library/summaries.svelte.ts');
  // Before there is a `window`, which makes alphaTab expect a whole browser.
  await import('../src/library/summary.ts');
  const code = compileModule('export const state = (v) => { let s = $state.raw(v); return { get: () => s, set: (x) => (s = x) }; };', {
    filename: 'state.svelte.js',
    generate: 'client',
  }).js.code;
  const file = join(import.meta.dir, `../node_modules/.state-${process.pid}.js`);
  await Bun.write(file, code);
  ({ state } = (await import(file)) as { state: typeof state });
  await Bun.file(file).delete();
});

const page = new EventTarget();
const realWindow = (globalThis as { window?: unknown }).window;
beforeEach(() => void ((globalThis as { window?: unknown }).window = page));
afterEach(() => void ((globalThis as { window?: unknown }).window = realWindow));

/** A library with files that can change, and an app that can be playing. */
function world(files: Record<string, { part: string; stamp: string }>, store = new MemoryStore()) {
  const playing = state(false);
  const reads: string[] = [];
  const w = {
    store,
    playing,
    reads,
    files,
    /** Runs before each file is handed over. */
    onRead: (_id: string): unknown => undefined,
    entries: () =>
      Object.entries(w.files).map(
        ([id, f]) => ({ id, title: 'Same title', format: 'json', source: 'imported', stamp: f.stamp }) as SongEntry,
      ),
    list: () => w.summaries.listed(w.entries()),
    parts: () => Object.keys(w.files).map((id) => w.summaries.of(id)?.parts[0]!.name ?? null),
    summaries: null as unknown as SongSummaries,
  };
  w.summaries = new mod.SongSummaries(
    store,
    {
      read: async (e) => {
        reads.push(e.id);
        const f = w.files[e.id];
        const file = f && { entry: { ...e, stamp: f.stamp }, data: JSON.stringify(song(f.part)) };
        await w.onRead(e.id);
        return file ?? null;
      },
      busy: () => playing.get(),
      drawing: () => false,
    },
    50,
  );
  return w;
}
const song = (part: string): Song => {
  const s = baseSong();
  return { ...s, sections: [{ ...s.sections[0], name: part }] };
};

async function until(ok: () => boolean, what = 'it') {
  for (let i = 0; i < 300; i++) {
    if (ok()) return;
    await Bun.sleep(10);
  }
  throw new Error(`${what} never happened`);
}
const settle = () => Bun.sleep(250);

/** Loaded, listed and started, as the app does. */
async function begin(w: ReturnType<typeof world>) {
  await w.summaries.load();
  w.list();
  w.summaries.start();
  return w;
}
const stored = (w: { store: MemoryStore }) =>
  (w.store.get(SUMMARIES_KEY) as { songs: Record<string, [string, unknown]> } | undefined)?.songs;

describe('song summaries', () => {
  test('nothing is read before startup is over; then every song gets its own, whatever its title', async () => {
    const w = world({ a: { part: 'Verse', stamp: '1' }, b: { part: 'Chorus', stamp: '1' } });
    await w.summaries.load();
    w.list();
    await settle();
    expect(w.reads).toEqual([]);
    w.summaries.start();
    await until(() => w.parts().every(Boolean));
    expect(w.parts()).toEqual(['Verse', 'Chorus']);
    await until(() => !!stored(w)?.b, 'saving');
    // The next start shows them from the first list on, without reading a file.
    const next = world(w.files, w.store);
    await next.summaries.load();
    next.list();
    expect(next.parts()).toEqual(['Verse', 'Chorus']);
    next.summaries.start();
    await settle();
    expect(next.reads).toEqual([]);
  });

  test('a file changed outside the app, or another song under the same id, never shows the old one', async () => {
    const w = await begin(world({ a: { part: 'Verse', stamp: '1' } }));
    await until(() => !!w.parts()[0]);
    w.files = { a: { part: 'Solo', stamp: '2' } };
    w.list();
    expect(w.parts()).toEqual([null]);
    await until(() => !!w.parts()[0]);
    expect(w.parts()).toEqual(['Solo']);
    await until(() => stored(w)?.a?.[0] === '2', 'saving');

    // Changed while the app was closed.
    const next = world({ a: { part: 'Outro', stamp: '3' } }, w.store);
    await next.summaries.load();
    next.list();
    expect(next.parts()).toEqual([null]);

    // Gone, then back under its old id.
    w.files = {};
    w.list();
    expect(w.summaries.of('a')).toBeNull();
    w.files = { a: { part: 'Intro', stamp: '9' } };
    w.list();
    expect(w.parts()).toEqual([null]);
    await until(() => w.parts()[0] === 'Intro');
  });

  test('a song saved while its file is being read: the old version is thrown away', async () => {
    const w = world({ a: { part: 'Old', stamp: '1' } });
    const seen: unknown[] = [];
    w.onRead = () => {
      seen.push(w.parts()[0]);
      if (w.reads.length > 1) return;
      w.files = { a: { part: 'New', stamp: '2' } };
      w.summaries.changed('a');
    };
    await begin(w);
    await until(() => !!w.parts()[0]);
    expect(w.parts()).toEqual(['New']);
    expect(seen).toEqual([null, null]);
  });

  test('stops between two songs when Play is pressed, and goes on afterwards', async () => {
    const ids = ['a', 'b', 'c', 'd'];
    const w = world(Object.fromEntries(ids.map((id) => [id, { part: id, stamp: '1' }])));
    w.onRead = (id) => id === 'b' && w.playing.set(true);
    await begin(w);
    await until(() => w.reads.length === 2);
    await settle();
    // Not even the one whose file had been read.
    expect(w.parts()).toEqual(['a', null, null, null]);
    expect(w.reads).toEqual(['a', 'b']);
    // Nor is anything written.
    w.store.set = () => expect.unreachable('written while playing');
    w.summaries.changed('a');
    await Bun.sleep(300);
    expect(w.reads).toEqual(['a', 'b']);
    w.store.set = MemoryStore.prototype.set;
    w.onRead = () => undefined;
    w.playing.set(false);
    await until(() => w.parts().every(Boolean));
    expect(w.parts()).toEqual(ids);
    await until(() => Object.keys(stored(w) ?? {}).length === 4, 'saving');
  });

  test('waits while the user scrolls or types', async () => {
    const w = world({ a: { part: 'Verse', stamp: '1' } });
    const scrolling = setInterval(() => page.dispatchEvent(new Event('wheel')), 50);
    page.dispatchEvent(new Event('wheel'));
    await begin(w);
    page.dispatchEvent(new Event('wheel'));
    await Bun.sleep(600);
    clearInterval(scrolling);
    expect(w.reads).toEqual([]);
    await until(() => !!w.parts()[0]);
  });

  test('a shared song that changes live: the new shape follows at once, and nothing old stays while music plays', async () => {
    const w = await begin(world({ s: { part: 'Verse', stamp: 'x1' } }));
    await until(() => !!w.parts()[0]);
    w.files = { s: { part: 'on its way', stamp: 'x2' } };
    w.summaries.changed('s', { song: song('Chorus'), stamp: 'x2' });
    // A listing meanwhile doesn't blank it.
    w.list();
    expect(w.parts()).toEqual(['Verse']);
    await until(() => w.parts()[0] === 'Chorus');
    expect(w.reads).toEqual(['s']);
    w.summaries.changed('s', { song: song('Bridge'), stamp: 'x3' });
    w.playing.set(true);
    await settle();
    expect(w.parts()).toEqual([null]);
    w.summaries.changed('s', { song: song('Solo'), stamp: 'x4' });
    expect(w.parts()).toEqual([null]);
    w.playing.set(false);
    await until(() => w.parts()[0] === 'Solo');
  });

  test('a song that changes under the user’s hands doesn’t wait for them, nor for the songs that do', async () => {
    const w = await begin(world({ s: { part: 'Verse', stamp: 'x1' }, b: { part: 'Other', stamp: '1' } }));
    await until(() => w.parts().every(Boolean));
    page.dispatchEvent(new Event('keydown'));
    const typing = setInterval(() => page.dispatchEvent(new Event('keydown')), 50);
    try {
      w.summaries.changed('b');
      await Bun.sleep(150);
      w.summaries.changed('s', { song: song('Chorus'), stamp: 'x2' });
      await until(() => w.parts()[0] === 'Chorus');
      await Bun.sleep(400);
      expect(w.parts()).toEqual(['Chorus', null]);
    } finally {
      clearInterval(typing);
    }
    await until(() => w.parts()[1] === 'Other');
  });

  test('a file newer than the song at hand counts, not the song', async () => {
    const w = await begin(world({ a: { part: 'Verse', stamp: '1' } }));
    await until(() => !!w.parts()[0]);
    w.summaries.changed('a', { song: song('Opened'), stamp: '2' });
    w.files = { a: { part: 'Newer', stamp: '3' } };
    w.list();
    expect(w.parts()).toEqual([null]);
    await until(() => !!w.parts()[0]);
    expect(w.parts()).toEqual(['Newer']);
  });

  test('an unreadable song is left out, and not read again at the next start', async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      const w = world({ bad: { part: '', stamp: '1' }, gone: { part: 'x', stamp: '1' }, ok: { part: 'Verse', stamp: '1' } });
      w.onRead = (id) => {
        if (id === 'gone') throw new Error('the disk is gone');
      };
      const parse = JSON.parse(JSON.stringify(song('')));
      delete parse.sections;
      const read = w.summaries['host'].read;
      w.summaries['host'].read = async (e: SongEntry) => (e.id === 'bad' ? { entry: e, data: JSON.stringify(parse) } : read(e));
      await begin(w);
      await until(() => !!w.parts()[2]);
      expect(w.parts()).toEqual([null, null, 'Verse']);
      await until(() => !!stored(w)?.ok, 'saving');
      expect(stored(w)!.bad).toEqual(['1', null]);
      expect(stored(w)!.gone).toBeUndefined();
      const next = await begin(world(w.files, w.store));
      await until(() => next.reads.length > 0);
      await settle();
      expect(next.reads).toEqual(['gone']);
    } finally {
      console.warn = warn;
    }
  });

  test('with the Highway open the browser is never idle, and the songs still get done', async () => {
    const g = globalThis as { requestIdleCallback?: unknown };
    g.requestIdleCallback = (fn: () => void, o?: { timeout?: number }) => o?.timeout && setTimeout(fn, o.timeout);
    try {
      const w = await begin(world({ a: { part: 'Verse', stamp: '1' }, b: { part: 'Solo', stamp: '1' } }));
      await until(() => w.parts().every(Boolean));
      // Playing still stops it.
      w.playing.set(true);
      w.summaries.changed('a');
      await Bun.sleep(700);
      expect(w.parts()).toEqual([null, 'Solo']);
    } finally {
      delete g.requestIdleCallback;
    }
  });

  test('a saved song keeps its shape until the new one is there, also while the user goes on typing', async () => {
    const w = await begin(world({ a: { part: 'Verse', stamp: '1:9' } }));
    await until(() => !!w.parts()[0]);
    const typing = setInterval(() => page.dispatchEvent(new Event('keydown')), 50);
    try {
      let stamped = (_s: string | undefined) => {};
      w.files = { a: { part: 'Verse and more', stamp: '2:9' } };
      w.summaries.changed('a', { song: song('Verse and more'), stamp: new Promise((r) => (stamped = r)) });
      const seen = new Set<string | null>();
      const look = setInterval(() => seen.add(w.parts()[0]!), 5);
      // The watcher tells of the new file before its stamp is known here.
      w.list();
      await Bun.sleep(150);
      stamped('2:9');
      await until(() => w.parts()[0] === 'Verse and more');
      clearInterval(look);
      expect([...seen].slice(0, 2)).toEqual(['Verse', 'Verse and more'].slice(0, seen.size));
      expect(seen.has(null)).toBe(false);
      // Not read again.
      expect(w.reads).toEqual(['a']);
      await until(() => w.summaries['kept'].get('a')?.[0] === '2:9');
    } finally {
      clearInterval(typing);
    }
  });

  test('a file another program wrote right after a save decides', async () => {
    const w = await begin(world({ a: { part: 'Verse', stamp: '1:9' } }));
    await until(() => !!w.parts()[0]);
    w.files = { a: { part: 'Theirs', stamp: '3:9' } };
    // The file isn't at the saved revision any more.
    w.summaries.changed('a', { song: song('Mine'), stamp: Promise.resolve(undefined) });
    await until(() => w.parts()[0] === 'Theirs');
    // It was, but a listing tells of a newer one.
    let stamped = (_s: string | undefined) => {};
    w.summaries.changed('a', { song: song('Mine'), stamp: new Promise((r) => (stamped = r)) });
    w.files = { a: { part: 'Theirs again', stamp: '5:9' } };
    w.list();
    stamped('4:9');
    await until(() => w.parts()[0] === 'Theirs again');
    expect(w.summaries['kept'].get('a')?.[0]).toBe('5:9');
  });

  test('damaged and foreign entries are ignored and made again', async () => {
    const good = { parts: [{ name: 'Verse', share: 1, repeats: 1 }], key: null, tempo: 120, meter: [4, 4], bars: 1, lengthMs: 2000 };
    const songs = (a: unknown) => ({ v: 1, songs: { a, b: ['1', good] } });
    expect([...mod.parseSummaries(songs(['1', good])).keys()]).toEqual(['a', 'b']);
    for (const bad of [
      null,
      {},
      ['1'],
      [1, good],
      ['', good],
      ['1', { ...good, tempo: '120' }],
      ['1', { ...good, meter: [4] }],
      ['1', { ...good, parts: [{ name: 'x' }] }],
      ['1', { ...good, parts: [{ name: 'x', share: 1 }] }],
      ['1', { ...good, parts: [{ name: 'x', share: -0.1, repeats: 1 }] }],
      ['1', { ...good, parts: [{ name: 'x', share: 1.1, repeats: 1 }] }],
      ['1', { ...good, parts: [{ name: 'x', share: 1, repeats: 0 }] }],
      ['1', { ...good, key: 3 }],
    ])
      expect([...mod.parseSummaries(songs(bad)).keys()]).toEqual(['b']);
    for (const other of [undefined, null, 'x', [], { v: 2, songs: { a: ['1', good] } }, { v: 1 }, { v: 1, songs: [] }])
      expect(mod.parseSummaries(other).size).toBe(0);
    // A song's folder can have any of these names.
    const odd = JSON.parse(`{"v":1,"songs":{"__proto__":["1",${JSON.stringify(good)}]}}`);
    expect([...mod.parseSummaries(odd).keys()]).toEqual(['__proto__']);

    const store = new MemoryStore();
    store.set(SUMMARIES_KEY, { v: 2, songs: { a: ['1', { later: true }] } });
    const w = await begin(world({ a: { part: 'Verse', stamp: '1' } }, store));
    await until(() => w.parts()[0] === 'Verse');
  });

  test('another tab’s summaries stay in the store', async () => {
    const w = await begin(world({ a: { part: 'Verse', stamp: '1' } }));
    const good = ['1', { parts: [], key: null, tempo: 1, meter: [4, 4], bars: 1, lengthMs: 1 }];
    w.store.set(SUMMARIES_KEY, { v: 1, songs: { theirs: good } });
    await until(() => !!stored(w)?.a, 'saving');
    expect(stored(w)!.theirs as unknown).toEqual(good);
  });
});
