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
import { Backups } from '../../sync/src/backup/backup.ts';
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
  const fetcher = async (url: string, init: RequestInit) => {
    const req = new Request(url, init);
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts[1] === 'backup'
      ? handleBackup(req, parts, accounts, backups, json)
      : handleAccounts(req, parts, async () => accounts, json);
  };
  const device = async () => {
    const kv = new MemoryStore();
    const library = new MemLibrary();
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
    return { library, account, backup, refreshed: () => refreshed };
  };
  const grantPro = async () => {
    const id = (await db.all("SELECT id FROM accounts WHERE email = 'ville@example.com'"))[0]!.id as string;
    await accounts.setEntitlements(id, { pro: true, bandsUntil: null });
  };
  return { device, grantPro, blobs };
}

test('without Pro nothing is backed up', async () => {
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
  await w.grantPro();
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
  await w.grantPro();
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
  await w.grantPro();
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
  await w.grantPro();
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
