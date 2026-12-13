import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

describe('shared songs (docs/22)', () => {
  const ID = 'shared-0123456789abcdef-AbC_-123xyZ0';
  const put = (root: string, seq: number, title: string, editable = true, notes?: unknown[]) => {
    const song = fixture('valid/minimal.json');
    song.meta.title = title;
    mkdirSync(join(root, 'runtime', 'shared'), { recursive: true });
    writeFileSync(join(root, 'runtime', 'shared', `${ID}.json`), JSON.stringify({ v: 1, id: ID, seq, editable, song, notes }));
    return song;
  };

  test('the open shared song is listed and read, revision = seq + 1', async () => {
    const l = lib();
    put(l.root, 4, 'Band song');
    const list = await l.list();
    expect(list.map((s) => [s.id, s.title, s.revision, s.shared])).toEqual([[ID, 'Band song', 5, { editable: true }]]);
    const s = await l.get(ID);
    expect(s.kind === 'json' && s.revision).toBe(5);
  });

  test('an edit becomes a sharedEdit command with the version Claude read as its base', async () => {
    const l = lib();
    put(l.root, 4, 'Before');
    await l.get(ID);
    put(l.root, 6, 'A bandmate changed it'); // the song moved on meanwhile
    const next = fixture('valid/minimal.json');
    next.meta.title = 'Claude';
    await l.update(ID, 5, next);
    const dir = join(l.root, 'runtime', 'commands');
    const [file] = readdirSync(dir);
    const cmd = JSON.parse(readFileSync(join(dir, file!), 'utf8'));
    expect(cmd).toMatchObject({
      v: 1,
      cmd: 'sharedEdit',
      songId: ID,
      base: { meta: { title: 'Before' } },
      song: { meta: { title: 'Claude' } },
    });
  });

  test('notes come with the song; add_note becomes a sharedNote command; resolving needs a known note', async () => {
    const l = lib();
    const notes = [{ id: 'n1', bar: 2, text: 'Slower', by: 'Mikko' }];
    put(l.root, 1, 'X', true, notes);
    const s = await l.get(ID);
    expect(s.kind === 'json' && s.notes).toEqual(notes);
    await l.sharedNote(ID, { bar: 3, track: 'gtr', text: 'Palm-mute' });
    const dir = join(l.root, 'runtime', 'commands');
    const [file] = readdirSync(dir);
    expect(JSON.parse(readFileSync(join(dir, file!), 'utf8'))).toMatchObject({
      v: 1,
      cmd: 'sharedNote',
      songId: ID,
      bar: 3,
      track: 'gtr',
      text: 'Palm-mute',
    });
    expect(await code(l.sharedNote(ID, { resolve: 'nope' }))).toBe('E_NOT_FOUND');
    expect(await code(l.sharedNote(ID, { bar: 1, text: '  ' }))).toBe('E_INVALID');
    put(l.root, 1, 'X', false, notes);
    expect(await code(l.sharedNote(ID, { resolve: 'n1' }))).toBe('E_EDITING');
  });

  test('unknown base, offline song, not open, delete: refused', async () => {
    const l = lib();
    expect(await code(l.get(ID))).toBe('E_NOT_FOUND');
    put(l.root, 1, 'X');
    expect(await code(l.update(ID, 9, fixture('valid/minimal.json')))).toBe('E_CONFLICT');
    put(l.root, 1, 'X', false);
    expect(await code(l.update(ID, 2, fixture('valid/minimal.json')))).toBe('E_EDITING');
    expect(await code(l.delete(ID))).toBe('E_INVALID');
    expect(await code(l.get('shared-../../x'))).toBe('E_NOT_FOUND');
  });
});
