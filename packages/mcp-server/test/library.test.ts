import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  test('with an app that reports outcomes, an edit waits for its own and fails when it failed', async () => {
    const l = lib({ sharedEditWaitMs: 3000 });
    const file = join(l.root, 'runtime', 'shared', `${ID}.json`);
    const put2 = (seq: number, claudeEdits: unknown[]) => {
      const f = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...f, seq, claudeEdits }));
    };
    put(l.root, 4, 'Before');
    put2(4, []);
    await l.get(ID);
    const dir = join(l.root, 'runtime', 'commands');
    /** Plays the app: answers the next command with `ok`. */
    const answer = (ok: boolean, message: string) =>
      new Promise<void>((done) => {
        const t = setInterval(() => {
          const [cmdFile] = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : [];
          if (!cmdFile) return;
          const cmd = JSON.parse(readFileSync(join(dir, String(cmdFile)), 'utf8'));
          rmSync(join(dir, String(cmdFile)));
          put2(5, [
            { id: 'older', ok: true, message: 'x' },
            { id: cmd.editId, ok, message },
          ]);
          clearInterval(t);
          done();
        }, 20);
      });
    const next = fixture('valid/minimal.json');
    const [saved] = await Promise.all([l.update(ID, 5, next), answer(true, 'Applied 3 changes.')]);
    expect(saved.outcome).toMatchObject({ ok: true, message: 'Applied 3 changes.' });
    expect(saved.revision).toBe(6);
    const [failed] = await Promise.all([l.update(ID, 6, next).catch((e) => e), answer(false, 'Not a valid song.')]);
    expect(failed).toBeInstanceOf(ToolError);
    expect((failed as ToolError).message).toBe('Not a valid song.');
  });

  test('no outcome within the wait: the edit counts as sent', async () => {
    const l = lib({ sharedEditWaitMs: 50 });
    put(l.root, 4, 'Before');
    const file = join(l.root, 'runtime', 'shared', `${ID}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), claudeEdits: [] }));
    const saved = await l.update(ID, 5, fixture('valid/minimal.json'));
    expect(saved.outcome).toBeUndefined();
    expect(saved.revision).toBe(5);
  });

  test('a pending draft (docs/34) is what get reads, with its own revision; live reads the band’s song', async () => {
    const l = lib();
    const band = put(l.root, 4, 'Band song');
    const draftSong = fixture('valid/minimal.json');
    draftSong.meta.title = 'Draft';
    const file = join(l.root, 'runtime', 'shared', `${ID}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        v: 1,
        id: ID,
        seq: 4,
        editable: true,
        song: band,
        draft: { rev: 2, song: draftSong, bars: [3, 4], other: [], edits: 2 },
      }),
    );
    const d = await l.get(ID);
    expect(d.kind === 'json' && [d.song.meta.title, d.revision, d.draft]).toEqual([
      'Draft',
      2_000_005,
      { pending: true, bars: [3, 4], removedBars: 0, other: [], edits: 2 },
    ]);
    const live = await l.get(ID, { live: true });
    expect(live.kind === 'json' && [live.song.meta.title, live.revision]).toEqual(['Band song', 5]);
    expect((await l.list())[0]!.shared).toEqual({ editable: true, draft: true });
    // An edit from the draft's revision has the draft as its base, even after a restart (no memory).
    const fresh = new Library(l.root);
    const next = fixture('valid/minimal.json');
    next.meta.title = 'Draft 2';
    await fresh.update(ID, 2_000_005, next);
    const dir = join(l.root, 'runtime', 'commands');
    const cmd = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8'));
    expect(cmd.base.meta.title).toBe('Draft');
  });

  test('a drafted edit returns the draft’s revision and what it changes', async () => {
    const l = lib({ sharedEditWaitMs: 3000 });
    const band = put(l.root, 4, 'Band song');
    const file = join(l.root, 'runtime', 'shared', `${ID}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), claudeEdits: [] }));
    await l.get(ID);
    const dir = join(l.root, 'runtime', 'commands');
    const app = new Promise<void>((done) => {
      const t = setInterval(() => {
        const [cmdFile] = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : [];
        if (!cmdFile) return;
        const cmd = JSON.parse(readFileSync(join(dir, String(cmdFile)), 'utf8'));
        rmSync(join(dir, String(cmdFile)));
        writeFileSync(
          file,
          JSON.stringify({
            v: 1,
            id: ID,
            seq: 4,
            editable: true,
            song: band,
            draft: { rev: 1, song: cmd.song, bars: [2], other: [], edits: 1 },
            claudeEdits: [{ id: cmd.editId, ok: true, drafted: true, message: 'Drafted for review: bar 2 changed.' }],
          }),
        );
        clearInterval(t);
        done();
      }, 20);
    });
    const next = fixture('valid/minimal.json');
    next.meta.title = 'Claude';
    const [saved] = await Promise.all([l.update(ID, 5, next), app]);
    expect(saved.revision).toBe(1_000_005);
    expect(saved.outcome?.drafted).toBe(true);
    expect(saved.draft).toEqual({ pending: true, bars: [2], removedBars: 0, other: [], edits: 1 });
    // The band's song is unchanged; the last draft's fate shows once it is gone.
    writeFileSync(
      file,
      JSON.stringify({ v: 1, id: ID, seq: 4, editable: true, song: band, lastDraft: { outcome: 'discarded', at: '2026-12-21T10:00:00Z' } }),
    );
    const after = await l.get(ID);
    expect(after.kind === 'json' && [after.song.meta.title, after.revision, after.lastDraft?.outcome]).toEqual([
      'Band song',
      5,
      'discarded',
    ]);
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
