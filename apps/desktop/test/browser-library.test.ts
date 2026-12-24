/**
 * BrowserLibrary (the browser build's library: bundled examples plus imports in IndexedDB),
 * against a small in-memory IndexedDB. Covers import, list order, rename, remove with undo
 * (the browser build has no trash folder), saves with revisions, conflicts and history.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME } from '../../../product-name.ts';

const FIXTURES = join(import.meta.dir, '../../../packages/fixtures');
const MINIMAL = readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8');

// builtins.ts uses Vite's import.meta.glob; stand in one example song.
mock.module('../src/library/builtins.ts', () => ({
  BUILTIN_FILES: { '../../../../packages/fixtures/valid/minimal.json': MINIMAL },
}));
const { BrowserLibrary } = await import('../src/library/library.ts');

/**
 * Just enough of IndexedDB for library.ts: one database, keyPath stores, async callbacks, and
 * transactions that run one after another and are undone by abort() (or `fullOnCommit`).
 */
function fakeIndexedDB() {
  const stores = new Map<string, Map<string, unknown>>();
  const clone = <T>(v: T): T => structuredClone(v);
  /** The browser runs out of space only when a transaction commits. */
  const full = { onCommit: false };
  let queue = Promise.resolve();
  const db = {
    createObjectStore(name: string) {
      stores.set(name, new Map());
    },
    transaction(name: string) {
      const data = stores.get(name)!;
      let aborted = false;
      const ran: (() => void)[] = [];
      const inTx = <T>(run: () => T) => {
        const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
        ran.push(() => {
          req.result = run();
          req.onsuccess?.();
        });
        return req;
      };
      const tx = {
        error: null as { name: string } | null,
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
        abort: () => void (aborted = true),
        objectStore: () => ({
          openCursor: () => {
            const req: { result?: unknown; onsuccess?: () => void } = {};
            const keys = [...data.keys()].sort();
            const step = () =>
              ran.push(() => {
                const key = keys.shift();
                req.result = key === undefined ? null : { value: clone(data.get(key)), continue: step };
                req.onsuccess?.();
              });
            step();
            return req;
          },
          getAll: () => inTx(() => [...data.values()].map(clone)),
          get: (id: string) => inTx(() => (data.has(id) ? clone(data.get(id)) : undefined)),
          put: (v: { id: string }) => inTx(() => void data.set(v.id, clone(v))),
          delete: (id: string) => inTx(() => void data.delete(id)),
        }),
      };
      queue = queue.then(async () => {
        const before = new Map(data);
        for (let r = ran.shift(); r && !aborted; r = ran.shift()) {
          await Promise.resolve();
          r();
        }
        if (full.onCommit && [...data].some(([k, v]) => before.get(k) !== v)) {
          tx.error = { name: 'QuotaExceededError' };
          aborted = true;
        }
        if (!aborted) return tx.oncomplete?.();
        data.clear();
        for (const [k, v] of before) data.set(k, v);
        tx.onabort?.();
      });
      return tx;
    },
    close() {},
  };
  return {
    stores,
    full,
    open() {
      const req: { result: typeof db; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void } = { result: db };
      queueMicrotask(() => {
        if (!stores.size) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

let idb: ReturnType<typeof fakeIndexedDB>;
beforeEach(() => {
  idb = fakeIndexedDB();
  (globalThis as { indexedDB?: unknown }).indexedDB = idb;
});

const bytes = (s: string) => new TextEncoder().encode(s);
const songJson = (title: string, revision?: number) => {
  const s = JSON.parse(MINIMAL);
  s.meta.title = title;
  if (revision === undefined) delete s.meta.revision;
  else s.meta.revision = revision;
  return JSON.stringify(s);
};
const titleOf = (data: string | Uint8Array) => JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)).meta.title;

describe('BrowserLibrary', () => {
  test('lists imports newest first, then the bundled examples', async () => {
    const lib = new BrowserLibrary();
    const a = await lib.add('first.json', bytes(songJson('First')));
    await Bun.sleep(2);
    const b = await lib.add('riff.gp5', new Uint8Array([1, 2, 3]));
    const list = await lib.list();
    expect(list.map((e) => e.id)).toEqual([b.id, a.id, 'builtin:minimal']);
    expect(list[0]).toMatchObject({ title: 'riff', format: 'gp', source: 'imported', author: 'import', fileName: 'riff.gp5' });
    expect(list[1]).toMatchObject({ title: 'First', format: 'json', fileName: 'first.json' });
    expect(list[2]).toMatchObject({ source: 'builtin' });
  });

  test('lists a song at a time, not every record and its old revisions at once', async () => {
    const lib = new BrowserLibrary();
    await lib.add('a.json', bytes(songJson('A')));
    const open = idb.open.bind(idb);
    idb.open = () => {
      const req = open();
      const transaction = req.result.transaction.bind(req.result);
      req.result.transaction = (name) => {
        const tx = transaction(name);
        const store = tx.objectStore();
        tx.objectStore = () => ({ ...store, getAll: () => expect.unreachable('list() read every record at once') });
        return tx;
      };
      return req;
    };
    expect((await lib.list()).map((e) => e.title)).toContain('A');
  });

  test('an entry’s stamp changes with its file, and only then', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('a.json', bytes(songJson('A', 1)));
    const gp = await lib.add('b.gp5', new Uint8Array([1, 2]));
    const stamps = async () => Object.fromEntries((await lib.list()).map((x) => [x.id, x.stamp]));
    const before = await stamps();
    expect(Object.values(before).every(Boolean)).toBe(true);
    expect(e.stamp).toBe(before[e.id]!);
    expect((await lib.read(e.id))!.entry.stamp).toBe(before[e.id]!);
    expect(await stamps()).toEqual(before);
    await lib.saveSong(e.id, songJson('B', 1), 1, false);
    const after = await stamps();
    expect(await lib.stamp(e.id)).toBe(after[e.id]!);
    expect(after[e.id]).toStartWith('2:');
    expect(await lib.stamp('NOPE')).toBeUndefined();
    expect(after[e.id]).not.toBe(before[e.id]);
    expect(after).toEqual({ ...before, [e.id]: after[e.id] });
    expect((await lib.read(gp.id))!.entry.stamp).toBe(after[gp.id]!);
  });

  test('refuses an unsupported file type and stores nothing', async () => {
    const lib = new BrowserLibrary();
    await expect(lib.add('notes.txt', bytes('hello'))).rejects.toThrow('Unsupported file type: notes.txt');
    await Bun.sleep(1);
    expect(idb.stores.get('files')?.size ?? 0).toBe(0);
  });

  test('reads imports as bytes and examples as text; unknown ids are null', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('a.json', bytes(songJson('Readable')));
    const r = await lib.read(e.id);
    expect(r?.data).toBeInstanceOf(Uint8Array);
    expect(titleOf(r!.data)).toBe('Readable');
    const b = await lib.read('builtin:minimal');
    expect(typeof b?.data).toBe('string');
    expect(await lib.read('NOPE')).toBeNull();
  });

  test('rename shows the new title for JSON and binary imports alike', async () => {
    const lib = new BrowserLibrary();
    const j = await lib.add('a.json', bytes(songJson('Old JSON')));
    const g = await lib.add('b.gp5', new Uint8Array([1]));
    await lib.rename(j.id, 'New JSON', 'Someone');
    await lib.rename(g.id, 'New GP', 'Band');
    const list = await lib.list();
    expect(list.find((e) => e.id === j.id)).toMatchObject({ title: 'New JSON' });
    expect(list.find((e) => e.id === g.id)).toMatchObject({ title: 'New GP', artist: 'Band' });
    // Unknown ids and unchanged names are no-ops, not errors.
    await lib.rename('NOPE', 'x');
    await lib.rename(g.id, 'New GP', 'Band');
  });

  test('renaming a Song JSON song renames the song itself, like the desktop app', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('riff.json', bytes(songJson('Riff Song')));
    await lib.rename(e.id, 'riff');
    expect((await lib.list()).find((x) => x.id === e.id)?.title).toBe('riff');
    expect(titleOf((await lib.read(e.id))!.data)).toBe('riff');
  });

  test('renaming a Song JSON song is a new revision with the old file in the history', async () => {
    const lib = new BrowserLibrary();
    const original = songJson('Riff', 3);
    const e = await lib.add('a.json', bytes(original));
    await lib.rename(e.id, '  Better Riff ', 'Me');
    const meta = async () => JSON.parse(new TextDecoder().decode((await lib.read(e.id))!.data as Uint8Array)).meta;
    expect(await meta()).toMatchObject({ title: 'Better Riff', artist: 'Me', revision: 4, updatedBy: 'user' });
    expect(Date.parse((await meta()).updatedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect(await lib.readRevision(e.id, 3)).toBe(original);
    // The same name again is not a new revision; an empty artist is removed.
    await lib.rename(e.id, 'Better Riff', 'Me');
    expect((await lib.history(e.id)).map((r) => r.revision)).toEqual([4, 3]);
    await lib.rename(e.id, 'Better Riff', '');
    expect(await meta()).not.toHaveProperty('artist');
    // An edit based on the revision before the rename doesn't overwrite it.
    await expect(lib.saveSong(e.id, songJson('Riff', 3), 3, false)).rejects.toThrow(/^E_CONFLICT/);
    for (let i = 0; i < 25; i++) await lib.rename(e.id, `T${i}`);
    expect(await lib.history(e.id)).toHaveLength(21);
  });

  test('a title that would make the song invalid is refused and changes nothing', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('a.json', bytes(songJson('Fine')));
    await expect(lib.rename(e.id, '   ')).rejects.toThrow('a title must be 1 to 120 characters');
    await expect(lib.rename(e.id, 'x'.repeat(121))).rejects.toThrow('a title must be 1 to 120 characters');
    expect(titleOf((await lib.read(e.id))!.data)).toBe('Fine');
  });

  test('a title saved after a rename (Song info, a restored revision) shows in the list', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('a.json', bytes(songJson('Old', 1)));
    const shown = async () => (await lib.list()).find((x) => x.id === e.id)?.title;
    await lib.rename(e.id, 'Renamed');
    await lib.saveSong(e.id, songJson('From Song info', 2), 2, false);
    expect(await shown()).toBe('From Song info');
    // Songs renamed by an older version have the name only on the record: they read with it, and a
    // save that leaves the title alone keeps it.
    const files = idb.stores.get('files')!;
    files.set(e.id, { ...(files.get(e.id) as object), title: 'Record only' });
    expect(titleOf((await lib.read(e.id))!.data)).toBe('Record only');
    await lib.saveSong(e.id, songJson('Record only', 3), 3, false);
    expect(await shown()).toBe('Record only');
    // Renaming it again writes the name into the song.
    await lib.rename(e.id, 'Healed');
    expect(titleOf((await lib.read(e.id))!.data)).toBe('Healed');
  });

  // Up to v0.13.0 a rename changed the record only, and the file kept the old title.
  test('a song renamed by an older version reads, saves and keeps its history under the new name', async () => {
    const lib = new BrowserLibrary();
    const original = songJson('Old name', 1);
    const e = await lib.add('a.json', bytes(original));
    const files = idb.stores.get('files')!;
    const record = () => files.get(e.id) as { bytes: Uint8Array };
    files.set(e.id, { ...record(), title: 'New name' });
    const read = async () => (await lib.read(e.id))!.data;
    expect(titleOf(await read())).toBe('New name');
    // Reading writes nothing.
    expect(new TextDecoder().decode(record().bytes)).toBe(original);
    await lib.saveSong(e.id, songJson('New name', 1), 1, false);
    expect(titleOf(record().bytes)).toBe('New name');
    expect(titleOf(await lib.readRevision(e.id, 1))).toBe('New name');
    // The file's earlier title can be given back.
    await lib.saveSong(e.id, songJson('Old name', 2), 2, false);
    expect((await lib.list()).find((x) => x.id === e.id)?.title).toBe('Old name');
    expect(titleOf(await read())).toBe('Old name');
  });

  test('remove takes the song out and the undo puts the same file back', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('keep.json', bytes(songJson('Keep Me')));
    const undo = await lib.remove(e.id);
    expect(undo).toBeFunction();
    expect(await lib.read(e.id)).toBeNull();
    expect((await lib.list()).some((x) => x.id === e.id)).toBe(false);
    await undo!();
    const back = await lib.read(e.id);
    expect(titleOf(back!.data)).toBe('Keep Me');
    expect(back!.entry).toMatchObject({ id: e.id, addedAt: e.addedAt, fileName: 'keep.json' });
  });

  test('examples and unknown ids are not removable', async () => {
    const lib = new BrowserLibrary();
    expect(await lib.remove('builtin:minimal')).toBeUndefined();
    expect(await lib.remove('NOPE')).toBeUndefined();
    expect((await lib.list()).map((e) => e.id)).toEqual(['builtin:minimal']);
  });

  test('saveSong bumps the revision and keeps the old version in the history', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('s.json', bytes(songJson('Saved')));
    expect(await lib.saveSong(e.id, songJson('Saved v2', 1), 1, false)).toBe(2);
    const stored = JSON.parse(new TextDecoder().decode((await lib.read(e.id))!.data as Uint8Array));
    expect(stored.meta).toMatchObject({ title: 'Saved v2', revision: 2 });
    expect(Date.parse(stored.meta.updatedAt)).toBeGreaterThan(Date.now() - 60_000);
    const h = await lib.history(e.id);
    expect(h.map((r) => [r.revision, r.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(titleOf(await lib.readRevision(e.id, 1))).toBe('Saved');
  });

  test('later saves of one edit session squash into the same history entry', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('s.json', bytes(songJson('Squash')));
    await lib.saveSong(e.id, songJson('Squash a', 1), 1, false);
    await lib.saveSong(e.id, songJson('Squash b', 2), 2, true);
    expect(await lib.saveSong(e.id, songJson('Squash c', 3), 3, true)).toBe(4);
    expect((await lib.history(e.id)).map((r) => r.revision)).toEqual([4, 1]);
  });

  test('a save based on an old revision is refused with E_CONFLICT and changes nothing', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('s.json', bytes(songJson('Conflict')));
    await lib.saveSong(e.id, songJson('Mine', 1), 1, false);
    await expect(lib.saveSong(e.id, songJson('Theirs', 1), 1, false)).rejects.toThrow(/^E_CONFLICT: song is at revision 2/);
    await Bun.sleep(1);
    expect(titleOf((await lib.read(e.id))!.data)).toBe('Mine');
  });

  test('history keeps the last 20 versions', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('s.json', bytes(songJson('Long')));
    for (let r = 1; r <= 25; r++) await lib.saveSong(e.id, songJson(`Long ${r}`, r), r, false);
    const h = await lib.history(e.id);
    expect(h).toHaveLength(21);
    expect(h[0]).toMatchObject({ revision: 26, current: true });
    expect(h.at(-1)!.revision).toBe(6);
    await expect(lib.readRevision(e.id, 5)).rejects.toThrow('revision 5 is no longer in the history');
  });

  test('a write the browser undoes at commit (no space left) is an error, and the old song stays', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('s.json', bytes(songJson('Kept', 1)));
    idb.full.onCommit = true;
    await expect(lib.saveSong(e.id, songJson('Lost', 1), 1, false)).rejects.toThrow(/no room left/);
    await expect(lib.add('t.json', bytes(songJson('New', 1)))).rejects.toThrow(/no room left/);
    expect(titleOf((await lib.read(e.id))!.data)).toBe('Kept');
    expect((await lib.list()).filter((x) => x.source === 'imported')).toHaveLength(1);
  });

  test('two tabs saving the same song at once: one of them gets E_CONFLICT', async () => {
    const [a, b] = [new BrowserLibrary(), new BrowserLibrary()];
    const e = await a.add('s.json', bytes(songJson('Both', 1)));
    const r = await Promise.allSettled([
      a.saveSong(e.id, songJson('Tab A', 1), 1, false),
      b.saveSong(e.id, songJson('Tab B', 1), 1, false),
    ]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
    expect(String((r[1] as PromiseRejectedResult).reason)).toContain('E_CONFLICT');
    expect(titleOf((await a.read(e.id))!.data)).toBe('Tab A');
  });

  test('only Song JSON can be saved; other formats have no history', async () => {
    const lib = new BrowserLibrary();
    const g = await lib.add('b.gp5', new Uint8Array([1]));
    await expect(lib.saveSong(g.id, songJson('x', 1), 1, false)).rejects.toThrow(`only ${PRODUCT_NAME} songs can be edited`);
    await expect(lib.saveSong('NOPE', songJson('x', 1), 1, false)).rejects.toThrow(`only ${PRODUCT_NAME} songs can be edited`);
    expect(await lib.history(g.id)).toEqual([]);
  });

  test('a removed and restored song keeps its history', async () => {
    const lib = new BrowserLibrary();
    const e = await lib.add('s.json', bytes(songJson('Hist')));
    await lib.saveSong(e.id, songJson('Hist 2', 1), 1, false);
    const undo = await lib.remove(e.id);
    expect(await lib.history(e.id)).toEqual([]);
    await undo!();
    expect((await lib.history(e.id)).map((r) => r.revision)).toEqual([2, 1]);
  });
});
