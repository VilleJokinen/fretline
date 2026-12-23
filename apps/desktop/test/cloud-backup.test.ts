// Cloud backup in the app against the real server code, in process: two devices, one account.

import { Database } from 'bun:sqlite';
import { beforeAll, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { Accounts } from '../../sync/src/accounts/accounts.ts';
import { importSigner, newKeyPair } from '../../sync/src/accounts/cert.ts';
import type { Db } from '../../sync/src/accounts/db.ts';
import { DevMailer } from '../../sync/src/accounts/mail.ts';
import { handleAccounts } from '../../sync/src/accounts/routes.ts';
import { BACKUP_LIMITS, Backups } from '../../sync/src/backup/backup.ts';
import { handleBackup } from '../../sync/src/backup/routes.ts';
import { httpAccountApi } from '../src/account/api.ts';
import type { LibraryBackend, SongEntry } from '../src/library/library.ts';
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

let acc: typeof import('../src/account/account.svelte.ts');
let bk: typeof import('../src/account/backup.svelte.ts');
beforeAll(async () => {
  acc = await import('../src/account/account.svelte.ts');
  bk = await import('../src/account/backup.svelte.ts');
});

function sqlite(): Db {
  const db = new Database(':memory:');
  return {
    all: async (q, ...b) => db.query(q).all(...b) as never,
    run: async (q, ...b) => ({ changes: db.query(q).run(...b).changes }),
    batch: async (stmts) => db.transaction(() => stmts.forEach(([q, ...b]) => db.query(q).run(...b)))(),
  };
}

/** A library in memory, like the browser one. */
class MemLibrary {
  files = new Map<string, { entry: SongEntry; data: Uint8Array }>();
  private n = 0;
  async list() {
    return [...this.files.values()].map((f) => f.entry);
  }
  async read(id: string) {
    return this.files.get(id) ?? null;
  }
  async add(name: string, data: Uint8Array): Promise<SongEntry> {
    const id = `L${++this.n}-${Math.random().toString(36).slice(2, 6)}`;
    const entry: SongEntry = {
      id,
      title: name.replace(/\.[^.]+$/, ''),
      tags: [],
      author: 'user',
      format: 'json',
      source: 'imported',
      addedAt: 0,
      fileName: name,
    };
    this.files.set(id, { entry, data });
    return entry;
  }
  async remove(id: string) {
    this.files.delete(id);
    return undefined;
  }
  async rename(id: string, title: string, artist?: string) {
    const f = this.files.get(id)!;
    f.entry = { ...f.entry, title, artist };
  }
  edit(id: string, text: string) {
    this.files.get(id)!.data = new TextEncoder().encode(text);
  }
  texts() {
    return [...this.files.values()].map((f) => `${f.entry.title}: ${new TextDecoder().decode(f.data)}`).sort();
  }
}

const SERVER = 'http://localhost:8787';

async function world() {
  const db = sqlite();
  const mailer = new DevMailer();
  const blobs = new Map<string, Uint8Array>();
  const store = {
    put: async (k: string, b: ReadableStream | Uint8Array) =>
      void blobs.set(k, b instanceof Uint8Array ? b : new Uint8Array(await new Response(b).arrayBuffer())),
    get: async (k: string) => (blobs.has(k) ? { body: blobs.get(k)!, bytes: blobs.get(k)!.length } : null),
    delete: async (ks: string[]) => ks.forEach((k) => blobs.delete(k)),
    exists: async (k: string) => blobs.has(k),
  };
  const accounts = new Accounts({ db, mailer, signer: await importSigner('dev', (await newKeyPair()).privateKey), ipSalt: 's' });
  const backups = new Backups(db, store);
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
  /** Backup calls that change the server: `PUT`, `DELETE`. */
  const writes: string[] = [];
  /** Runs before a backup call is answered. */
  const hook: { before?: (method: string) => void | Promise<void> } = {};
  const fetcher = async (url: string, init: RequestInit) => {
    const req = new Request(url, init);
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    if (parts[1] === 'backup') {
      if (req.method !== 'GET') writes.push(req.method);
      await hook.before?.(req.method);
    }
    return parts[1] === 'backup'
      ? handleBackup(req, parts, accounts, backups, json)
      : handleAccounts(req, parts, async () => accounts, json);
  };
  const device = async (kv = new MemoryStore(), library = new MemLibrary()) => {
    const account = new acc.Account(kv, new acc.MemoryTokens(), {
      server: () => SERVER,
      deviceLabel: 't',
      dev: true,
      api: (base) => httpAccountApi(base, fetcher),
    });
    await account.sendCode('ville@example.com');
    await account.verify(/^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!);
    await account.refresh(true);
    let refreshed = 0;
    const backup = new bk.CloudBackup({
      library: library as unknown as LibraryBackend,
      account,
      store: kv,
      refresh: async () => void refreshed++,
      api: (s) => bk.httpBackupApi(s, fetcher),
    });
    return { kv, library, account, backup, refreshed: () => refreshed };
  };
  const grantBands = async (bands = true) => {
    const id = (await db.all("SELECT id FROM accounts WHERE email = 'ville@example.com'"))[0]!.id as string;
    await accounts.setEntitlements(id, { pro: false, bandsUntil: bands ? Date.now() + 30 * 24 * 3600_000 : null });
  };
  return { device, grantBands, blobs, writes, hook };
}

test('without Bands nothing is backed up', async () => {
  const w = await world();
  const a = await w.device();
  await a.library.add('one.json', new TextEncoder().encode('{"v":1}'));
  expect(a.backup.available).toBe(false);
  await a.backup.backupNow();
  expect(w.blobs.size).toBe(0);
});

test('back up on one device, restore on a new one, then changes flow up', async () => {
  const w = await world();
  const a = await w.device();
  await w.grantBands();
  await a.account.refresh(true);
  expect(a.backup.available).toBe(true);
  const s1 = await a.library.add('one.json', new TextEncoder().encode('{"v":1}'));
  await a.library.add('two.json', new TextEncoder().encode('{"v":2}'));
  await a.backup.backupNow();
  expect(a.backup.error).toBe('');
  expect(a.backup.lastBackup).not.toBeNull();
  expect(w.blobs.size).toBe(2);

  // A new device (or a cleared browser): load() restores everything.
  const b = await w.device();
  await b.backup.load();
  expect(b.library.texts()).toEqual(['one: {"v":1}', 'two: {"v":2}']);
  expect(b.refreshed()).toBe(1);

  // An edit here goes up; an unchanged song isn't sent again.
  a.library.edit(s1.id, '{"v":11}');
  await a.backup.backupNow();
  const c = await w.device();
  await c.backup.load();
  expect(c.library.texts()).toContain('one: {"v":11}');
});

test('changed on two devices: both versions are kept', async () => {
  const w = await world();
  const a = await w.device();
  await w.grantBands();
  await a.account.refresh(true);
  const s = await a.library.add('song.json', new TextEncoder().encode('{"v":1}'));
  await a.backup.backupNow();
  const b = await w.device();
  await b.backup.load();
  const bs = (await b.library.list())[0]!;

  b.library.edit(bs.id, '{"v":"b"}');
  await b.backup.backupNow();
  a.library.edit(s.id, '{"v":"a"}');
  await a.backup.backupNow();
  expect(a.backup.notice).toMatch(/other device/);
  expect(a.library.texts()).toEqual(['song (other device): {"v":"b"}', 'song: {"v":"a"}']);

  // A third device gets both.
  const c = await w.device();
  await c.backup.load();
  expect(c.library.texts().map((t) => t.split(': ')[1])).toEqual(['{"v":"a"}', '{"v":"b"}']);
});

test('deleting a song deletes it from the backup; cleared storage does not', async () => {
  const w = await world();
  const a = await w.device();
  await w.grantBands();
  await a.account.refresh(true);
  const one = await a.library.add('one.json', new TextEncoder().encode('1'));
  await a.library.add('two.json', new TextEncoder().encode('2'));
  await a.library.add('three.json', new TextEncoder().encode('3'));
  await a.backup.backupNow();
  await a.library.remove(one.id);
  await a.backup.backupNow();
  const b = await w.device();
  await b.backup.load();
  expect(b.library.texts()).toEqual(['three: 3', 'two: 2']);

  // Every song gone at once (storage cleared under a kept settings store): nothing is deleted.
  for (const e of await a.library.list()) await a.library.remove(e.id);
  await a.backup.backupNow();
  await a.backup.restore();
  expect(a.library.texts()).toEqual(['three: 3', 'two: 2']);
});

test('a copy from another device keeps its title within what a song can store', async () => {
  const w = await world();
  const a = await w.device();
  await w.grantBands();
  await a.account.refresh(true);
  const s = await a.library.add(`${'x'.repeat(120)}.json`, new TextEncoder().encode('{"v":1}'));
  await a.backup.backupNow();
  const b = await w.device();
  await b.backup.load();
  b.library.edit((await b.library.list())[0]!.id, '{"v":"b"}');
  await b.backup.backupNow();
  a.library.edit(s.id, '{"v":"a"}');
  await a.backup.backupNow();
  const copy = (await a.library.list()).find((e) => e.title.endsWith(' (other device)'));
  expect(copy?.title).toHaveLength(120);
});

// ── The switch, and the list in Settings ────────────────────────────────────────────────────────

const enc = (s: string) => new TextEncoder().encode(s);

/** A world with Pro and one device whose songs `names` are backed up (contents = name). */
async function backedUp(...names: string[]) {
  const w = await world();
  const a = await w.device();
  await w.grantBands();
  await a.account.refresh(true);
  const ids: Record<string, string> = {};
  for (const n of names) ids[n] = (await a.library.add(`${n}.json`, enc(n))).id;
  await a.backup.load();
  await a.backup.backupNow();
  expect(a.backup.error).toBe('');
  w.writes.length = 0;
  return { w, a, ids };
}
type Dev = Awaited<ReturnType<Awaited<ReturnType<typeof world>>['device']>>;
/** What the server has, as the list in Settings shows it. */
async function listed(d: Dev) {
  await d.backup.refreshRows();
  const r = d.backup.rows!;
  const names = (x: { title: string }[]) => x.map((y) => y.title).sort();
  return { backed: names(r.backed), deleted: names(r.deleted), out: names(r.out) };
}

test('off sends nothing: no start-up run, no timer, no run on request, no deletions, also after a restart', async () => {
  const { w, a, ids } = await backedUp('one', 'two', 'three');
  await a.backup.turnOff(false);
  await a.library.add('four.json', enc('four'));
  a.library.edit(ids.one!, 'one changed');
  await a.library.remove(ids.two!);
  a.backup.schedule(0);
  await Bun.sleep(5);
  await a.backup.backupNow();
  await a.backup.restore();
  a.backup.schedule(0);
  await Bun.sleep(5);

  const again = await w.device(a.kv, a.library);
  await again.backup.load();
  again.backup.schedule(0);
  await Bun.sleep(5);
  await again.backup.backupNow();
  expect(again.backup.on).toBe(false);
  expect(w.writes).toEqual([]);
  expect((await listed(again)).backed).toEqual(['one', 'three', 'two']);
});

test('a new device with the backup off does not restore at start', async () => {
  const { w } = await backedUp('one');
  const kv = new MemoryStore();
  kv.set('cloudBackupChoices', { off: true });
  const b = await w.device(kv);
  await b.backup.load();
  expect(b.library.texts()).toEqual([]);
  // Turned on, it is a new device: the backup comes in, and what is here goes up.
  await b.library.add('mine.json', enc('mine'));
  await b.backup.turnOn();
  expect(b.library.texts()).toEqual(['mine: mine', 'one: one']);
  expect((await listed(b)).backed).toEqual(['mine', 'one']);
});

test('turning it off stops a run that is sending', async () => {
  const { w, a } = await backedUp('one');
  for (const n of ['two', 'three', 'four']) await a.library.add(`${n}.json`, enc(n));
  let off: Promise<void> | undefined;
  w.hook.before = (m) => {
    if (m === 'PUT') off ??= a.backup.turnOff(false);
  };
  await a.backup.backupNow();
  await off;
  expect(w.writes).toEqual(['PUT']);
  expect((await listed(a)).backed).toEqual(['one', 'two']);
});

test('turned off in another tab of the browser version: this one stops too', async () => {
  const { w, a } = await backedUp('one');
  const tab = await w.device(a.kv, a.library);
  await tab.backup.load();
  await a.backup.turnOff(false);
  await a.library.add('two.json', enc('two'));
  await tab.backup.backupNow();
  expect(w.writes).toEqual([]);
  expect(tab.backup.on).toBe(false);
});

test('off and delete: every copy is deleted, songs stay here, and on again puts back the same copies', async () => {
  const { w, a } = await backedUp('one', 'two');
  await a.backup.turnOff(true);
  expect(a.backup.notice).toMatch(/deleted from the backup.*30 days/);
  expect(await listed(a)).toEqual({ backed: [], deleted: ['one', 'two'], out: [] });
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);

  await a.backup.turnOn();
  expect(await listed(a)).toEqual({ backed: ['one', 'two'], deleted: [], out: [] });
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);
  expect(w.blobs.size).toBe(2);
});

test('deleting the copies fails offline: the backup is off, and says the copies are still there', async () => {
  const { w, a } = await backedUp('one');
  w.hook.before = (m) => {
    if (m === 'DELETE') throw new Error('offline');
  };
  await a.backup.turnOff(true);
  expect(a.backup.on).toBe(false);
  expect(a.backup.error).toMatch(/^Backup is off, but the copies could not be deleted\. Can’t reach the server/);
  w.hook.before = undefined;
  expect((await listed(a)).backed).toEqual(['one']);
});

test('on again: changes made meanwhile here and elsewhere are all kept, nothing twice', async () => {
  const { w, a, ids } = await backedUp('same', 'here', 'there', 'both', 'gone');
  const b = await w.device();
  await b.backup.load();
  const onB = Object.fromEntries((await b.library.list()).map((e) => [e.title, e.id]));
  await a.backup.turnOff(false);

  a.library.edit(ids.here!, 'here, by a');
  a.library.edit(ids.both!, 'both, by a');
  await a.library.remove(ids.gone!);
  await a.library.add('new.json', enc('new'));
  b.library.edit(onB.there!, 'there, by b');
  b.library.edit(onB.both!, 'both, by b');
  await b.backup.backupNow();

  await a.backup.turnOn();
  expect(a.backup.error).toBe('');
  const texts = [
    'both (other device): both, by b',
    'both: both, by a',
    'here: here, by a',
    'new: new',
    'same: same',
    // The other device's newer copy comes in with Restore, as before.
    'there: there',
  ];
  expect(a.library.texts()).toEqual(texts);
  // Deleted here while off: the copy stays, now and after later runs.
  await a.backup.backupNow();
  expect((await listed(a)).backed).toContain('gone');
  expect(a.backup.rows!.backed.find((r) => r.title === 'gone')!.here).toBe(false);

  // A third device gets every version once.
  const c = await w.device();
  await c.backup.load();
  expect(
    c.library
      .texts()
      .map((t) => t.replace(/^.*?: /, ''))
      .sort(),
  ).toEqual(['both, by a', 'both, by b', 'gone', 'here, by a', 'new', 'same', 'there, by b']);
});

test('off and on without changes sends nothing and doubles nothing', async () => {
  const { w, a } = await backedUp('one', 'two');
  await a.backup.turnOff(false);
  await a.backup.turnOn();
  expect(w.writes).toEqual([]);
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);
});

test('the other device backs up again after a delete, and on again here does not double', async () => {
  const { w, a } = await backedUp('one', 'two');
  const b = await w.device();
  await b.backup.load();
  await b.backup.backupNow();
  await a.backup.turnOff(true);
  await b.backup.backupNow();
  await a.backup.turnOn();
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);
  expect((await listed(a)).backed).toEqual(['one', 'two']);
});

test('the library vanished while off, or at once: copies stay, also once it has grown again', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  for (const off of [true, false]) {
    const { a } = await backedUp(...names);
    if (off) await a.backup.turnOff(false);
    for (const e of await a.library.list()) await a.library.remove(e.id);
    if (off) await a.backup.turnOn();
    else await a.backup.backupNow();
    expect((await listed(a)).backed).toEqual(names);
    // Enough new songs that six missing ones are under half of the map.
    for (let i = 0; i < 8; i++) await a.library.add(`new${i}.json`, enc(`new${i}`));
    await a.backup.backupNow();
    await a.backup.backupNow();
    expect((await listed(a)).backed).toHaveLength(14);
  }
});

test('the map was lost (another account used the device): the same songs are not doubled', async () => {
  const { w, a } = await backedUp('one', 'two');
  a.kv.set('cloudBackup', { account: 'someone-else', map: {}, last: 1 });
  const again = await w.device(a.kv, a.library);
  await again.backup.load();
  await again.backup.backupNow();
  expect(w.writes).toEqual([]);
  expect(again.library.texts()).toEqual(['one: one', 'two: two']);
  expect((await listed(again)).backed).toEqual(['one', 'two']);
});

test('the list: title, size, date, and whether the song is here; restoring one brings it back once', async () => {
  const { w, a, ids } = await backedUp('one', 'two');
  await a.backup.turnOff(false);
  await a.library.remove(ids.one!);
  await a.backup.refreshRows();
  const row = (t: string) => a.backup.rows!.backed.find((r) => r.title === t)!;
  expect(row('one')).toMatchObject({ title: 'one', bytes: 3, here: false });
  expect(row('one').updated).toBeGreaterThan(0);
  expect(row('two').here).toBe(true);

  await a.backup.restoreOne(row('one').id);
  expect(a.backup.notice).toBe('Restored “one”.');
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);
  expect(row('one').here).toBe(true);
  await a.backup.restoreOne(row('one').id);
  expect(a.backup.notice).toMatch(/already on this device/);
  expect(a.library.texts()).toHaveLength(2);

  // Changed here since: the backed-up version comes in beside it, and both are backed up once on again.
  a.library.edit(ids.two!, 'two changed');
  await a.backup.restoreOne(row('two').id);
  expect(a.library.texts()).toEqual(['one: one', 'two (from backup): two', 'two: two changed']);
  expect(w.writes).toEqual([]);
  await a.backup.turnOn();
  expect((await listed(a)).backed).toEqual(['one', 'two', 'two']);
});

test('deleting one copy keeps its song here and out of the backup until asked', async () => {
  const { w, a, ids } = await backedUp('one', 'two');
  await a.backup.refreshRows();
  await a.backup.deleteOne(a.backup.rows!.backed.find((r) => r.title === 'one')!.id);
  expect(await listed(a)).toEqual({ backed: ['two'], deleted: [], out: ['one'] });
  expect(a.backup.rows!.out[0]!.deleted).toBeGreaterThan(0);
  a.library.edit(ids.one!, 'one changed');
  await a.backup.backupNow();
  // Also after a restart.
  const again = await w.device(a.kv, a.library);
  await again.backup.load();
  await again.backup.backupNow();
  expect((await listed(again)).backed).toEqual(['two']);
  expect(again.library.texts()).toEqual(['one: one changed', 'two: two']);
  await again.backup.includeAgain(ids.one!);
  expect(await listed(again)).toEqual({ backed: ['one', 'two'], deleted: [], out: [] });
});

test('a copy whose song is gone can be deleted, and restored while the server keeps it', async () => {
  const { a, ids } = await backedUp('one', 'two');
  await a.backup.turnOff(false);
  await a.library.remove(ids.one!);
  await a.backup.turnOn();
  await a.backup.refreshRows();
  const id = a.backup.rows!.backed.find((r) => r.title === 'one')!.id;
  await a.backup.deleteOne(id);
  expect(await listed(a)).toEqual({ backed: ['two'], deleted: ['one'], out: [] });
  await a.backup.restoreOne(id);
  await a.backup.backupNow();
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);
  expect(await listed(a)).toEqual({ backed: ['one', 'two'], deleted: [], out: [] });
});

test('the plan has ended: the list, restoring and deleting still work', async () => {
  const { w, a, ids } = await backedUp('one', 'two');
  await w.grantBands(false);
  await a.account.refresh(true);
  expect(a.backup.available).toBe(false);
  await a.library.remove(ids.one!);
  expect((await listed(a)).backed).toEqual(['one', 'two']);
  const one = a.backup.rows!.backed.find((r) => r.title === 'one')!;
  await a.backup.restoreOne(one.id);
  expect(a.library.texts()).toEqual(['one: one', 'two: two']);
  await a.backup.deleteOne(one.id);
  expect(a.backup.error).toBe('');
  expect((await listed(a)).backed).toEqual(['two']);
  await a.backup.turnOff(true);
  expect((await listed(a)).backed).toEqual([]);
});

test('says once per account that the backup is on', async () => {
  const w = await world();
  const a = await w.device();
  await a.backup.load();
  expect(a.backup.untold).toBe(false);
  await w.grantBands();
  await a.account.refresh(true);
  expect(a.backup.untold).toBe(true);
  a.backup.dismissTold();
  expect(a.backup.untold).toBe(false);
  const again = await w.device(a.kv, a.library);
  await again.backup.load();
  expect(again.backup.untold).toBe(false);
});

test('the app says the same days as the server keeps deleted copies', () => {
  expect(bk.DELETED_KEEP_DAYS * 24 * 3600_000).toBe(BACKUP_LIMITS.deletedKeepMs);
});

test('told to slow down, it waits and then sends the rest', async () => {
  const w = await world();
  const a = await w.device();
  await w.grantBands();
  await a.account.refresh(true);
  for (const n of ['one', 'two', 'three']) await a.library.add(`${n}.json`, new TextEncoder().encode(`{"v":"${n}"}`));
  const limits = BACKUP_LIMITS as { uploadsPerHour: number };
  const was = limits.uploadsPerHour;
  limits.uploadsPerHour = 2;
  try {
    await a.backup.backupNow();
    expect(a.backup.error).toBe('');
    expect(a.backup.waitUntil).toBeGreaterThan(Date.now());
    expect(w.blobs.size).toBe(2);
  } finally {
    limits.uploadsPerHour = was;
  }
  await a.backup.backupNow();
  expect(a.backup.waitUntil).toBeNull();
  expect(w.blobs.size).toBe(3);
});
