import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { readFileSync } from 'node:fs';
import {
  BACKUP_EXT,
  backupFileName,
  buildBackup,
  isBackupName,
  lastBackupLabel,
  noteBackup,
  noteChange,
  openBackup,
  parseBackupState,
  reminderDue,
  REMIND_AFTER_DAYS,
  REMIND_EVERY_DAYS,
  requestPersist,
  safariMayPurge,
  storageStatus,
} from '../src/library/backup.ts';
import { buildBundle, readBundle } from '../src/library/bundle.ts';
import { formatOf, type SongEntry } from '../src/library/library.ts';
import { writeZip } from '../src/library/zip.ts';
import { addTake, emptyTakes, serializeTakes, type Take } from '../src/recording/takes.ts';
import { encodeWav } from '../src/recording/wav.ts';
import { MemoryStore } from '../src/settings/settings.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

// The session and the app are rune modules: compile them the way Vite does.
plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let BackupSession: typeof import('../src/library/backupSession.svelte.ts').BackupSession;
let App: typeof import('../src/app.svelte.ts').App;
const g = globalThis as { window?: unknown; Element?: unknown };
const hadWindow = 'window' in g;
const hadElement = 'Element' in g;
beforeAll(async () => {
  g.window ??= globalThis;
  g.Element ??= class Element {};
  ({ BackupSession } = await import('../src/library/backupSession.svelte.ts'));
  ({ App } = await import('../src/app.svelte.ts'));
});
afterAll(() => {
  if (!hadWindow) delete g.window;
  if (!hadElement) delete g.Element;
});

const enc = (s: string) => new TextEncoder().encode(s);
const SONG = readFileSync(new URL('../../../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url), 'utf8');
const songJson = (title: string) => {
  const s = JSON.parse(SONG);
  s.meta.title = title;
  return enc(JSON.stringify(s, null, 2) + '\n');
};
const DAY = 86_400_000;

function bundle(title: string): Uint8Array {
  return buildBundle({ song: { fileName: 'song.json', bytes: songJson(title), title }, takes: null, audio: new Map() });
}

describe('backup file', () => {
  test('round-trips every song bundle with its title and counts', async () => {
    const songs = [
      { title: 'Riff', bytes: bundle('Riff'), takes: 2, backing: 1 },
      { title: 'Ballad: "slow"', bytes: bundle('Ballad'), takes: 0, backing: 0 },
    ];
    const opened = await openBackup(buildBackup(songs, new Date('2026-12-21T10:00:00Z')));
    expect(opened.exportedAt).toBe('2026-12-21T10:00:00.000Z');
    expect(opened.songs.map((s) => [s.file, s.title, s.takes, s.backing])).toEqual([
      ['songs/1 Riff.fretline', 'Riff', 2, 1],
      ['songs/2 Ballad_ _slow_.fretline', 'Ballad: "slow"', 0, 0],
    ]);
    expect(await opened.songs[0]!.read()).toEqual(songs[0]!.bytes);
    expect((await readBundle(await opened.songs[1]!.read())).song.title).toBe('Ballad');
  });

  test('numbers files so songs with the same title stay apart', async () => {
    const songs = Array.from({ length: 12 }, () => ({ title: 'Same', bytes: bundle('Same'), takes: 0, backing: 0 }));
    const opened = await openBackup(buildBackup(songs));
    expect(new Set(opened.songs.map((s) => s.file)).size).toBe(12);
    expect(opened.songs[0]!.file).toBe('songs/01 Same.fretline');
  });

  test('rejects files that are not backups, or from a newer version', async () => {
    await expect(openBackup(bundle('x'))).rejects.toThrow(`not a ${PRODUCT_NAME} backup`);
    const newer = writeZip([{ name: 'backup.json', data: enc(JSON.stringify({ format: 'fretline.backup', version: 99 })) }]);
    await expect(openBackup(newer)).rejects.toThrow(`newer ${PRODUCT_NAME}`);
    const empty = writeZip([{ name: 'backup.json', data: enc(JSON.stringify({ format: 'fretline.backup', version: 1, songs: [] })) }]);
    await expect(openBackup(empty)).rejects.toThrow('no songs');
    const broken = writeZip([{ name: 'backup.json', data: enc('{') }]);
    await expect(openBackup(broken)).rejects.toThrow('not valid JSON');
  });

  test('reads only songs/<name>.fretline entries', async () => {
    const zip = writeZip([
      { name: 'backup.json', data: enc(JSON.stringify({ format: 'fretline.backup', version: 1 })) },
      { name: 'songs/2 Riff.fretline', data: bundle('Riff') },
      { name: 'songs/../evil.fretline', data: bundle('Evil') },
      { name: 'songs/nested/x.fretline', data: bundle('Nested') },
      { name: 'songs/notes.txt', data: enc('hi') },
      { name: 'other.fretline', data: bundle('Other') },
    ]);
    const opened = await openBackup(zip);
    // No manifest entry for it: the title comes from the file name.
    expect(opened.songs.map((s) => s.title)).toEqual(['Riff']);
  });

  test('file name and extension', () => {
    expect(backupFileName(new Date(2026, 0, 5))).toBe(`${PRODUCT_NAME} backup 2026-01-05.fretline-backup`);
    expect(isBackupName('My Backup.FRETLINE-BACKUP')).toBe(true);
    expect(isBackupName('song.fretline')).toBe(false);
    expect(BACKUP_EXT).toBe('.fretline-backup');
  });
});

describe('reminders', () => {
  const now = Date.UTC(2026, 11, 21);
  test('nothing to back up, nothing to remind', () => {
    expect(reminderDue({}, now, 0)).toBe(false);
    expect(reminderDue({ changedSince: now - 100 * DAY }, now, 0)).toBe(false);
    expect(reminderDue({ lastBackupAt: now - 100 * DAY }, now, 3)).toBe(false);
  });

  test(`after ${REMIND_AFTER_DAYS} days of changes, then at most every ${REMIND_EVERY_DAYS} days`, () => {
    const s = { changedSince: now - REMIND_AFTER_DAYS * DAY + 1 };
    expect(reminderDue(s, now, 1)).toBe(false);
    expect(reminderDue(s, now + 1, 1)).toBe(true);
    const reminded = { ...s, remindedAt: now };
    expect(reminderDue(reminded, now + (REMIND_EVERY_DAYS - 1) * DAY, 1)).toBe(false);
    expect(reminderDue(reminded, now + REMIND_EVERY_DAYS * DAY, 1)).toBe(true);
  });

  test('a backup clears the changes; the first change after it starts the clock', () => {
    let s = noteChange({}, 100);
    s = noteChange(s, 200);
    expect(s.changedSince).toBe(100);
    s = noteBackup(s, 300);
    expect(s).toEqual({ lastBackupAt: 300, changedSince: undefined });
    expect(noteChange(s, 400).changedSince).toBe(400);
  });

  test('stored state is checked', () => {
    expect(parseBackupState(null)).toEqual({});
    expect(parseBackupState({ lastBackupAt: 'x', changedSince: -1, remindedAt: 5, warned: 'yes' })).toEqual({ remindedAt: 5 });
    expect(parseBackupState({ lastBackupAt: 1, warned: true })).toEqual({ lastBackupAt: 1, warned: true });
  });

  test('last backup label', () => {
    expect(lastBackupLabel(undefined, now)).toBe('never');
    expect(lastBackupLabel(now - 1000, now)).toBe('today');
    expect(lastBackupLabel(now - DAY, now)).toBe('yesterday');
    expect(lastBackupLabel(now - 5 * DAY, now)).toBe('5 days ago');
    expect(lastBackupLabel(now - 21 * DAY, now)).toBe('3 weeks ago');
  });
});

describe('storage', () => {
  test('reports a browser without the Storage API', async () => {
    expect(await storageStatus(undefined)).toEqual({ supported: false, persisted: false });
    expect(await requestPersist(undefined)).toBe(false);
  });

  test('reads persistence and the estimate; asks only when not yet persisted', async () => {
    let asked = 0;
    let persisted = false;
    const storage = {
      persisted: async () => persisted,
      persist: async () => {
        asked++;
        persisted = true;
        return true;
      },
      estimate: async () => ({ usage: 10, quota: 100 }),
    };
    expect(await storageStatus(storage)).toEqual({ supported: true, persisted: false, usage: 10, quota: 100 });
    expect(await requestPersist(storage)).toBe(true);
    expect(await requestPersist(storage)).toBe(true);
    expect(asked).toBe(1);
  });

  test('a refusal or a failure is false, not an error', async () => {
    const storage = { persisted: async () => false, persist: () => Promise.reject(new Error('no')) };
    expect(await requestPersist(storage)).toBe(false);
  });
});

// ── Backing up and restoring a library through the app ─────────────────

/** A library in memory, like the browser one. */
function memoryLibrary() {
  const files = new Map<string, { entry: SongEntry; bytes: Uint8Array }>();
  let n = 0;
  return {
    files,
    saved: [] as { name: string; bytes: Uint8Array }[],
    async list() {
      return [...files.values()].map((f) => f.entry);
    },
    async read(id: string) {
      const f = files.get(id);
      return f ? { entry: f.entry, data: f.bytes } : null;
    },
    async add(name: string, bytes: Uint8Array) {
      const id = `S${++n}`;
      const format = formatOf(name)!;
      let title = name.replace(/\.[^.]+$/, '');
      if (format === 'json') title = JSON.parse(new TextDecoder().decode(bytes)).meta.title;
      const entry: SongEntry = { id, title, tags: [], author: 'user', format, source: 'imported', addedAt: n, fileName: name };
      files.set(id, { entry, bytes });
      return entry;
    },
    async remove(id: string) {
      files.delete(id);
      return undefined;
    },
    async rename(id: string, title: string) {
      const f = files.get(id);
      if (f) f.entry = { ...f.entry, title };
    },
    async saveBundle(fileName: string, bytes: Uint8Array) {
      this.saved.push({ name: fileName, bytes });
      return fileName;
    },
  };
}

function memoryRecorder() {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    read: async (song: string, file: string) => files.get(`${song}/${file}`) ?? null,
    write: async (song: string, file: string, bytes: Uint8Array) => void files.set(`${song}/${file}`, bytes.slice()),
    delete: async (song: string, file: string) => void files.delete(`${song}/${file}`),
  };
}

const take = (id: string): Take => ({
  id,
  name: `Take ${id}`,
  file: `${id}.wav`,
  createdAt: '2026-12-01T00:00:00.000Z',
  startMs: 0,
  offsetMs: 3,
  durationMs: 10,
});

/** The app's real backup and import code on a bare object: no player or DOM. */
function setup() {
  const library = memoryLibrary();
  const recorderBackend = memoryRecorder();
  const messages: string[] = [];
  const P = App.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const host: Record<string, unknown> = {
    library,
    recorderBackend,
    backing: null,
    current: null,
    entries: [] as SongEntry[],
    notify: (m: string) => void messages.push(m),
    markOwnWrite: () => {},
    async refreshLibrary() {
      host.entries = await library.list();
    },
  };
  for (const k of ['backupBundle', 'restoreBundle', 'bundleInMemory', 'importBundle', 'readTakes', 'readBacking', 'audioFiles'])
    host[k] = (...a: unknown[]) => P[k]!.apply(host, a);
  const session = new BackupSession(host as never, new MemoryStore());
  const refresh = async () => void (host.entries = await library.list());
  return { host, library, recorderBackend, messages, session, refresh };
}

async function addSong(s: ReturnType<typeof setup>, title: string, takes: string[] = []) {
  const e = await s.library.add('song.json', songJson(title));
  if (takes.length) {
    let index = emptyTakes();
    for (const t of takes) {
      index = addTake(index, '#0', take(t));
      await s.recorderBackend.write(e.id, `${t}.wav`, encodeWav({ sampleRate: 48_000, channels: [new Float32Array(48).fill(0.1)] }));
    }
    await s.recorderBackend.write(e.id, 'takes.json', enc(serializeTakes(index)));
  }
  return e;
}

describe('backing up the library', () => {
  test('backs up every own song with its takes, and restores them into an empty library', async () => {
    const a = setup();
    await addSong(a, 'First', ['T1', 'T2']);
    await addSong(a, 'Second');
    await a.refresh();
    await a.session.backupAll();
    expect(a.library.saved).toHaveLength(1);
    expect(a.library.saved[0]!.name).toEndWith(BACKUP_EXT);
    expect(a.messages.at(-1)).toMatch(/^Backed up 2 songs and 2 takes to /);
    expect(a.session.state.lastBackupAt).toBeGreaterThan(0);
    expect(a.session.state.changedSince).toBeUndefined();

    const b = setup();
    await b.session.restore(new Blob([a.library.saved[0]!.bytes as Uint8Array<ArrayBuffer>]));
    expect(b.messages.at(-1)).toBe('Restored 2 songs.');
    const titles = (await b.library.list()).map((e) => e.title).sort();
    expect(titles).toEqual(['First', 'Second']);
    const first = (await b.library.list()).find((e) => e.title === 'First')!;
    expect(b.recorderBackend.files.has(`${first.id}/T1.wav`)).toBe(true);
    expect(b.recorderBackend.files.has(`${first.id}/T2.wav`)).toBe(true);
    const index = JSON.parse(new TextDecoder().decode(b.recorderBackend.files.get(`${first.id}/takes.json`)));
    expect(index.tracks['#0'].takes.map((t: Take) => t.offsetMs)).toEqual([3, 3]);

    // Restoring the same file again adds nothing.
    await b.session.restore(new Blob([a.library.saved[0]!.bytes as Uint8Array<ArrayBuffer>]));
    expect(b.messages.at(-1)).toBe('Restored 0 songs, 2 already in the library.');
    expect(await b.library.list()).toHaveLength(2);
  });

  test('a song the library has without its takes comes back with them', async () => {
    const a = setup();
    // The same file imported twice, and played along to in the second one.
    await addSong(a, 'First');
    await addSong(a, 'First', ['T1']);
    await a.refresh();
    await a.session.backupAll();
    const file = () => new Blob([a.library.saved[0]!.bytes as Uint8Array<ArrayBuffer>]);

    const b = setup();
    await b.session.restore(file());
    expect([...b.recorderBackend.files.keys()].filter((k) => k.endsWith('/T1.wav'))).toHaveLength(1);

    // The browser's data was cleared, and the song imported by hand before the restore.
    const c = setup();
    await addSong(c, 'First');
    await c.refresh();
    await c.session.restore(file());
    expect(c.messages.at(-1)).toBe('Restored 1 song, 1 already in the library.');
    expect([...c.recorderBackend.files.keys()].filter((k) => k.endsWith('/T1.wav'))).toHaveLength(1);
    await c.session.restore(file());
    expect(c.messages.at(-1)).toBe('Restored 0 songs, 2 already in the library.');
  });

  test('without audio, the backup holds the songs only', async () => {
    const a = setup();
    await addSong(a, 'First', ['T1']);
    await a.refresh();
    a.session.withAudio = false;
    await a.session.backupAll();
    expect(a.messages.at(-1)).toMatch(/^Backed up 1 song to /);
    const opened = await openBackup(a.library.saved[0]!.bytes);
    expect((await readBundle(await opened.songs[0]!.read())).takes).toBeNull();
  });

  test('a damaged song in a backup is reported; the others are restored', async () => {
    const good = { title: 'Good', bytes: bundle('Good'), takes: 0, backing: 0 };
    const bad = { title: 'Bad', bytes: enc('not a zip at all'), takes: 0, backing: 0 };
    const b = setup();
    await b.session.restore(new Blob([buildBackup([bad, good]) as Uint8Array<ArrayBuffer>]));
    expect(b.messages.at(-1)).toMatch(/^Restored 1 song\. Couldn't restore: Bad \(/);
    expect((await b.library.list()).map((e) => e.title)).toEqual(['Good']);
  });

  test('nothing to back up says so; a file that is no backup is an error message', async () => {
    const a = setup();
    await a.session.backupAll();
    expect(a.messages.at(-1)).toBe('There are no songs of your own to back up yet.');
    await a.session.restore(new Blob([bundle('x') as Uint8Array<ArrayBuffer>]));
    expect(a.messages.at(-1)).toBe(`Couldn't restore the backup: not a ${PRODUCT_NAME} backup (backup.json is missing)`);
  });
});

describe('Safari storage purge', () => {
  const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
  const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';
  test('only Safari in a tab', () => {
    expect(safariMayPurge(SAFARI, false)).toBe(true);
    expect(safariMayPurge(SAFARI, true)).toBe(false);
    expect(safariMayPurge(CHROME, false)).toBe(false);
    expect(safariMayPurge(FIREFOX, false)).toBe(false);
  });
});

describe('the library notice', () => {
  test('warns on the first own song until dismissed, and never again', async () => {
    const a = setup();
    expect(a.session.notice).toBeNull();
    a.session.noteChange(1000);
    expect(a.session.notice).toBe('warn');
    expect(a.session.state.changedSince).toBe(1000);
    a.session.dismiss();
    expect(a.session.notice).toBeNull();
    expect(a.session.state.warned).toBe(true);
    a.session.noteChange(2000);
    expect(a.session.notice).toBeNull();
  });

  test('a backup also ends the warning; a due reminder shows at startup', async () => {
    const a = setup();
    await addSong(a, 'First');
    await a.refresh();
    a.session.noteChange(1000);
    await a.session.backupAll();
    expect(a.session.notice).toBeNull();
    expect(a.session.state.warned).toBe(true);
    a.session.noteChange(Date.now());
    await a.session.start(Date.now() + 15 * DAY);
    expect(a.session.notice).toBe('remind');
    a.session.dismiss();
    expect(a.session.state.warned).toBe(true);
    // Not again the next day.
    await a.session.start(Date.now() + 16 * DAY);
    expect(a.session.notice).toBeNull();
  });
});
