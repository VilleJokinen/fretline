// Cloud backup of personal songs (server side), on bun:sqlite and an in-memory blob store.

import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Accounts, type Me } from '../src/accounts/accounts.ts';
import { importSigner, newKeyPair } from '../src/accounts/cert.ts';
import { d1, type Db } from '../src/accounts/db.ts';
import { DevMailer } from '../src/accounts/mail.ts';
import { ROOM_LIMITS } from '../src/accounts/rooms.ts';
import { b64, BACKUP_LIMITS, Backups, sha256Hex } from '../src/backup/backup.ts';
import { handleBackup } from '../src/backup/routes.ts';
import type { Blobs } from '../src/takes.ts';
import { fakeD1 } from './d1-shim.ts';

const DAY = 24 * 3600_000;
const keys = await newKeyPair();

function memBlobs(): Blobs & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>();
  return {
    map,
    put: async (k, body) => void map.set(k, body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer())),
    get: async (k) => (map.has(k) ? { body: map.get(k)!, bytes: map.get(k)!.length } : null),
    delete: async (ks) => ks.forEach((k) => map.delete(k)),
    exists: async (k) => map.has(k),
  };
}

const enc = (s: string) => new TextEncoder().encode(s);

let now: number;
let db: Db;
let blobs: ReturnType<typeof memBlobs>;
let accounts: Accounts;
let backups: Backups;
let mailer: DevMailer;

async function signIn(email = 'ville@example.com') {
  await accounts.start(email, 'signin', 'ip', null);
  const code = /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  const r = await accounts.verify(email, code, { label: 't' }, 'ip');
  return { token: r.token, me: async () => (await accounts.session(r.token))! };
}

async function grant(me: Me, ent: { pro?: boolean; bandsUntil?: number | null }) {
  await accounts.setEntitlements(me.account.id, { pro: ent.pro ?? false, bandsUntil: ent.bandsUntil ?? null });
}

beforeEach(async () => {
  now = 1_800_000_000_000;
  db = d1(fakeD1());
  blobs = memBlobs();
  mailer = new DevMailer();
  accounts = new Accounts({
    db,
    mailer,
    signer: await importSigner('t', keys.privateKey),
    ipSalt: 's',
    now: () => now,
    exportExtra: async (id) => ({ backup: await new Backups(db, blobs, () => now).exportData(id) }),
    beforeDelete: (id) => new Backups(db, blobs, () => now).deleteAll(id),
  });
  backups = new Backups(db, blobs, () => now);
});

const song = (data: string, base: string | null = null, title = 'Glass Harbor') => ({
  title,
  artist: 'Me',
  format: 'json',
  fileName: 'glass-harbor.json',
  base,
  data: enc(data),
});

describe('songs', () => {
  test('free accounts cannot write but can read and delete; Pro can write', async () => {
    const u = await signIn();
    let me = await u.me();
    await expect(backups.putSong(me, 'A1', song('{}'))).rejects.toMatchObject({ status: 402 });
    await grant(me, { pro: true });
    me = await u.me();
    const s = await backups.putSong(me, 'A1', song('{"a":1}'));
    expect(s.hash).toBe(await sha256Hex(enc('{"a":1}')));
    await grant(me, { pro: false });
    me = await u.me();
    const got = await backups.getSong(me, 'A1');
    expect(new TextDecoder().decode(got.data)).toBe('{"a":1}');
    expect((await backups.list(me)).canWrite).toBe(false);
    await backups.deleteSong(me, 'A1');
    expect((await backups.list(me)).songs[0]!.deleted).toBe(now);
  });

  test('deleting everything needs no plan, touches one account, and keeps songs restorable for 30 days', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    for (const u of [a, b]) {
      await grant(await u.me(), { pro: true });
      await backups.putSong(await u.me(), 'S1', song('one'));
      await backups.putSong(await u.me(), 'S2', song('two'));
      await backups.putTake(await u.me(), 'S1', 't1', {}, enc('RIFF'), 4);
    }
    await backups.deleteSong(await a.me(), 'S2');
    const first = now;
    now += DAY;
    await grant(await a.me(), { pro: false });
    await backups.deleteSongs(await a.me());
    const l = await backups.list(await a.me());
    // A song deleted earlier keeps its own date.
    expect(Object.fromEntries(l.songs.map((s) => [s.id, s.deleted]))).toEqual({ S1: now, S2: first });
    expect(l.takes).toHaveLength(0);
    expect(new TextDecoder().decode((await backups.getSong(await a.me(), 'S1')).data)).toBe('one');
    const other = await backups.list(await b.me());
    expect(other.songs.every((s) => s.deleted === null)).toBe(true);
    expect(other.takes).toHaveLength(1);
    now += 31 * DAY;
    await backups.purge();
    expect((await backups.list(await a.me())).songs).toHaveLength(0);
    expect((await backups.list(await b.me())).songs).toHaveLength(2);
    expect(blobs.map.size).toBe(3);
  });

  test('the purge clears more than one batch in a run', async () => {
    const u = await signIn();
    const me = await u.me();
    await backups.list(me);
    for (let i = 0; i < 2300; i++)
      await db.run(
        `INSERT INTO backup_songs (account, id, title, format, file_name, hash, bytes, updated, deleted)
         VALUES (?, ?, 'T', 'json', 't.json', 'h', 1, 1, 1)`,
        me.account.id,
        `S${i}`,
      );
    await backups.purge();
    expect((await backups.list(me)).songs).toHaveLength(0);
  });

  test('Bands within its 7-day grace can write; after it cannot', async () => {
    const u = await signIn();
    await grant(await u.me(), { bandsUntil: now - ROOM_LIMITS.bandsGraceMs + DAY });
    await backups.putSong(await u.me(), 'A1', song('x'));
    now += 2 * DAY;
    await expect(backups.putSong(await u.me(), 'A1', song('y', await sha256Hex(enc('x'))))).rejects.toMatchObject({ status: 402 });
  });

  test('a write based on an old version is refused with the current hash', async () => {
    const u = await signIn();
    await grant(await u.me(), { pro: true });
    const me = await u.me();
    const v1 = await backups.putSong(me, 'A1', song('v1'));
    const v2 = await backups.putSong(me, 'A1', song('v2', v1.hash));
    const err = await backups.putSong(me, 'A1', song('v2-other', v1.hash)).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 409, extra: { hash: v2.hash } });
    // A new song where one already exists (base null) conflicts too.
    await expect(backups.putSong(me, 'A1', song('fresh'))).rejects.toMatchObject({ status: 409 });
  });

  test('quota counts songs and takes; a rewrite frees its old size', async () => {
    const u = await signIn();
    await grant(await u.me(), { pro: true });
    const me = await u.me();
    const big = 'x'.repeat(BACKUP_LIMITS.songBytes);
    await expect(backups.putSong(me, 'A1', song(big + 'x'))).rejects.toMatchObject({ status: 413 });
    const n = Math.floor(BACKUP_LIMITS.quotaPro / BACKUP_LIMITS.songBytes);
    for (let i = 0; i < n; i++) await backups.putSong(me, `S${i}`, song(big.slice(1) + String(i % 10)));
    await expect(backups.putSong(me, 'over', song(big))).rejects.toMatchObject({ status: 413 });
    // Rewriting an existing song with the same size fits.
    const s0 = (await backups.list(me)).songs.find((s) => s.id === 'S0')!;
    await backups.putSong(me, 'S0', song(big.slice(1) + 'z', s0.hash));
    await expect(backups.putTake(me, 'S0', 't1', { track: 'gtr' }, enc('RIFF'), 4)).rejects.toMatchObject({ status: 413 });
  });

  test('delete keeps the song restorable for 30 days, then the purge removes it', async () => {
    const u = await signIn();
    await grant(await u.me(), { pro: true });
    const me = await u.me();
    await backups.putSong(me, 'A1', song('v1'));
    await backups.putTake(me, 'A1', 't1', { track: 'gtr', name: 'Take 1' }, enc('RIFF....'), 8);
    await backups.deleteSong(me, 'A1');
    const l = await backups.list(me);
    expect(l.songs[0]!.deleted).toBe(now);
    expect(l.takes).toHaveLength(0);
    // Writing it again brings it back without a conflict.
    now += DAY;
    await backups.putSong(me, 'A1', song('v2', 'whatever'));
    await backups.deleteSong(me, 'A1');
    now += 31 * DAY;
    await backups.purge();
    expect((await backups.list(me)).songs).toHaveLength(0);
    expect(blobs.map.size).toBe(0);
  });

  test('ids are checked, and one account cannot read another', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    await grant(await a.me(), { pro: true });
    await backups.putSong(await a.me(), 'A1', song('secret'));
    await expect(backups.getSong(await b.me(), 'A1')).rejects.toMatchObject({ status: 404 });
    await expect(backups.putSong(await a.me(), '../x', song('x'))).rejects.toMatchObject({ status: 400 });
    const aid = (await a.me()).account.id;
    expect([...blobs.map.keys()].every((k) => k.startsWith(`backup/${aid}/`))).toBe(true);
  });
});

describe('takes', () => {
  test('a take needs its song, round-trips, and counts against the quota', async () => {
    const u = await signIn();
    await grant(await u.me(), { pro: true });
    const me = await u.me();
    await expect(backups.putTake(me, 'A1', 't1', {}, enc('RIFF'), 4)).rejects.toMatchObject({ status: 404 });
    await backups.putSong(me, 'A1', song('v1'));
    await backups.putTake(me, 'A1', 't1', { track: 'gtr' }, enc('RIFFdata'), 8);
    expect((await backups.list(me)).used).toBe(2 + 8);
    const t = await backups.getTake(me, 'A1', 't1');
    expect(t.bytes).toBe(8);
    await backups.deleteTake(me, 'A1', 't1');
    expect((await backups.list(me)).used).toBe(2);
  });
});

describe('GDPR', () => {
  test('the account export has the songs with contents; deleting the account deletes the backup', async () => {
    const u = await signIn();
    await grant(await u.me(), { pro: true });
    const me = await u.me();
    await backups.putSong(me, 'A1', song('{"song":1}'));
    await backups.putTake(me, 'A1', 't1', { track: 'gtr' }, enc('RIFF'), 4);
    const exp = (await accounts.exportData(me)) as { backup: { songs: { id: string; data: string }[]; takes: unknown[] } };
    expect(exp.backup.songs[0]!.data).toBe(b64(enc('{"song":1}')));
    expect(exp.backup.takes).toHaveLength(1);
    // Past the inline cap, songs are listed without contents.
    const cap = (BACKUP_LIMITS as { exportInlineBytes: number }).exportInlineBytes;
    (BACKUP_LIMITS as { exportInlineBytes: number }).exportInlineBytes = 0;
    const capped = (await new Backups(db, blobs, () => now).exportData(me.account.id)) as {
      songs: { data: string | null }[];
      note: string;
    };
    (BACKUP_LIMITS as { exportInlineBytes: number }).exportInlineBytes = cap;
    expect(capped.songs[0]!.data).toBeNull();
    expect(capped.note).toMatch(/1 songs are too many/);
    await accounts.start('ville@example.com', 'delete', 'ip', me);
    const code = /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
    await accounts.deleteAccount(me, code, 'ip');
    expect(blobs.map.size).toBe(0);
    expect(await db.all('SELECT * FROM backup_songs')).toHaveLength(0);
    expect(await db.all('SELECT * FROM backup_takes')).toHaveLength(0);
  });
});

describe('HTTP', () => {
  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const req = new Request(`https://x/api/backup${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
    });
    const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
    const res = await handleBackup(req, new URL(req.url).pathname.split('/').filter(Boolean), accounts, backups, json);
    return { status: res.status, res };
  };

  test('every call needs a session', async () => {
    for (const [m, p] of [
      ['GET', ''],
      ['DELETE', ''],
      ['PUT', '/songs/A1'],
      ['GET', '/songs/A1'],
      ['DELETE', '/songs/A1'],
      ['PUT', '/takes/A1/t1'],
      ['GET', '/takes/A1/t1'],
      ['DELETE', '/takes/A1/t1'],
    ] as const) {
      expect((await call(null, m, p, m === 'PUT' ? {} : undefined)).status).toBe(401);
      expect((await call('not-a-real-session-token-at-all', m, p)).status).toBe(401);
    }
  });

  test('put, list, get, conflict and a take over HTTP; nothing personal is logged', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const u = await signIn();
    await grant(await u.me(), { pro: true });
    const put = await call(u.token, 'PUT', '/songs/A1', {
      title: 'T',
      format: 'json',
      fileName: 't.json',
      base: null,
      data: b64(enc('{}')),
    });
    expect(put.status).toBe(200);
    const { song: s } = (await put.res.json()) as { song: { hash: string } };
    const list = (await (await call(u.token, 'GET', '')).res.json()) as { songs: unknown[]; quota: number };
    expect(list.songs).toHaveLength(1);
    expect(list.quota).toBe(BACKUP_LIMITS.quotaPro);
    const got = (await (await call(u.token, 'GET', '/songs/A1')).res.json()) as { data: string };
    expect(got.data).toBe(b64(enc('{}')));
    const conflict = await call(u.token, 'PUT', '/songs/A1', {
      title: 'T',
      format: 'json',
      fileName: 't.json',
      base: null,
      data: b64(enc('[]')),
    });
    expect(conflict.status).toBe(409);
    expect(((await conflict.res.json()) as { hash: string }).hash).toBe(s.hash);
    const take = await call(u.token, 'PUT', '/takes/A1/t1', enc('RIFFxxxx'), { 'X-Take': '{"track":"gtr"}', 'Content-Length': '8' });
    expect(take.status).toBe(200);
    const wav = await call(u.token, 'GET', '/takes/A1/t1');
    expect(new Uint8Array(await wav.res.arrayBuffer())).toEqual(enc('RIFFxxxx'));
    expect(wav.res.headers.get('Content-Type')).toBe('audio/wav');
    expect((await call(u.token, 'DELETE', '')).status).toBe(200);
    expect((await backups.list(await u.me())).songs[0]!.deleted).toBe(now);
    const logged = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(logged).not.toContain(u.token);
    expect(logged).not.toContain('ville@example.com');
  });
});
