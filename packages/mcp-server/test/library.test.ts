import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolError } from '../src/errors.ts';
import { Library } from '../src/library.ts';
import { inside, songDir } from '../src/paths.ts';
import { fixture, tempRoot } from './helpers.ts';

let cleanup = () => {};
afterEach(() => cleanup());

function lib(opts = {}) {
  const t = tempRoot();
  cleanup = t.cleanup;
  return new Library(t.root, opts);
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ToolError).code;
  }
  return 'resolved';
};

describe('Library', () => {
  test('create stamps meta, get reads it back', async () => {
    const l = lib();
    const { id, revision } = await l.create(fixture('valid/minimal.json'));
    expect(revision).toBe(1);
    const s = await l.get(id);
    expect(s.kind).toBe('json');
    if (s.kind !== 'json') return;
    expect(s.revision).toBe(1);
    expect(s.song.meta.id).toBe(id);
    expect(s.song.meta.createdAt).toBeString();
    expect((await l.list()).map((x) => x.id)).toEqual([id]);
  });

  test('update bumps revision, keeps history, rejects stale base', async () => {
    const l = lib();
    const song = fixture('valid/minimal.json');
    const { id } = await l.create(song);
    const r2 = await l.update(id, 1, { ...song, tempo: 120 });
    expect(r2.revision).toBe(2);
    expect(await code(l.update(id, 1, song))).toBe('E_CONFLICT');
    expect(existsSync(join(l.root, 'library', id, 'history', '1.json'))).toBe(true);
    const s = await l.getJson(id);
    expect(s.song.tempo).toBe(120);
    expect(s.song.meta.createdAt).toBe(r2.song.meta.createdAt!);
  });

  test('history keeps the last 20 revisions', async () => {
    const l = lib({ maxWritesPerMinute: 100 });
    const song = fixture('valid/minimal.json');
    const { id } = await l.create(song);
    for (let rev = 1; rev <= 25; rev++) await l.update(id, rev, song);
    const hist = readdirSync(join(l.root, 'library', id, 'history')).sort((a, b) => parseInt(a) - parseInt(b));
    expect(hist.length).toBe(20);
    expect(hist[0]).toBe('6.json');
  });

  test('delete moves to trash; purge removes only old trash', async () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const l = lib({ now: () => now });
    const { id } = await l.create(fixture('valid/minimal.json'));
    await l.delete(id);
    expect(await code(l.get(id))).toBe('E_NOT_FOUND');
    expect(existsSync(join(l.root, 'trash', id, 'song.json'))).toBe(true);
    await l.purgeTrash();
    expect(existsSync(join(l.root, 'trash', id))).toBe(true);
    now = new Date('2026-02-15T00:00:00Z');
    await l.purgeTrash();
    expect(existsSync(join(l.root, 'trash', id))).toBe(false);
  });

  test('imports are listed but not editable', async () => {
    const l = lib();
    const id = '01JE8Q7Z3K5V9X2M4N6P8R0T1W';
    mkdirSync(join(l.root, 'library', id), { recursive: true });
    writeFileSync(join(l.root, 'library', id, 'source.gp'), 'x');
    writeFileSync(join(l.root, 'library', id, 'meta.json'), JSON.stringify({ title: 'Imported', author: 'import', tags: [] }));
    const [s] = await l.list();
    expect(s).toMatchObject({ id, title: 'Imported', kind: 'import', format: 'gp' });
    expect(await code(l.getJson(id))).toBe('E_NOT_JSON');
  });

  test('rate limit', async () => {
    const l = lib({ maxWritesPerMinute: 2 });
    const song = fixture('valid/minimal.json');
    await l.create(song);
    await l.create(song);
    expect(await code(l.create(song))).toBe('E_RATE_LIMIT');
  });

  test('ids are confined to the data dir', () => {
    expect(() => songDir('/data', '../settings')).toThrow(ToolError);
    expect(() => songDir('/data', '01je8q7z3k5v9x2m4n6p8r0t1w')).toThrow(ToolError);
    expect(() => inside('/data', '..', 'etc')).toThrow(ToolError);
    expect(songDir('/data', '01JE8Q7Z3K5V9X2M4N6P8R0T1W')).toContain('01JE8Q7Z3K5V9X2M4N6P8R0T1W');
  });
});
