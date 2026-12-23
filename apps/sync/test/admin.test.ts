// Support tools (src/admin/admin.ts) on bun:sqlite.

import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Accounts } from '../src/accounts/accounts.ts';
import { importSigner, newKeyPair } from '../src/accounts/cert.ts';
import { d1, type Db } from '../src/accounts/db.ts';
import { DevMailer } from '../src/accounts/mail.ts';
import { RoomIndex } from '../src/accounts/rooms.ts';
import { handleAdmin, type AdminDeps } from '../src/admin/admin.ts';
import { Backups } from '../src/backup/backup.ts';
import { Billing } from '../src/billing/billing.ts';
import type { Blobs } from '../src/takes.ts';
import { fakeD1 } from './d1-shim.ts';

const TOKEN = 'a'.repeat(20) + 'test-admin-token-xyz';
const keys = await newKeyPair();

let db: Db;
let accounts: Accounts;
let mailer: DevMailer;
let deps: AdminDeps;
let blobs: Map<string, Uint8Array>;
let roomsDeleted: string[];

beforeEach(async () => {
  db = d1(fakeD1());
  mailer = new DevMailer();
  blobs = new Map();
  const store: Blobs = {
    put: async (k, b) => void blobs.set(k, b as Uint8Array),
    get: async (k) => (blobs.has(k) ? { body: blobs.get(k)!, bytes: blobs.get(k)!.length } : null),
    delete: async (ks) => ks.forEach((k) => blobs.delete(k)),
    exists: async (k) => blobs.has(k),
  };
  const backups = new Backups(db, store);
  accounts = new Accounts({
    db,
    mailer,
    signer: await importSigner('t', keys.privateKey),
    ipSalt: 's',
    exportExtra: async (id) => ({ backup: await backups.exportData(id) }),
    beforeDelete: (id) => backups.deleteAll(id),
  });
  roomsDeleted = [];
  deps = {
    token: TOKEN,
    db,
    accounts,
    billing: new Billing(db),
    backups,
    index: new RoomIndex(db),
    deletingRooms: async (id) => void roomsDeleted.push(id),
  };
});

async function signIn(email = 'fan@example.com') {
  await accounts.start(email, 'signin', 'ip', null);
  const code = /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  return accounts.verify(email, code, { label: 'Browser' }, 'ip');
}

async function call(action: string, body: unknown, o: { token?: string | null; method?: string; deps?: AdminDeps | null } = {}) {
  const token = o.token === undefined ? TOKEN : o.token;
  const req = new Request(`https://x/api/admin/${action}`, {
    method: o.method ?? 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: (o.method ?? 'POST') === 'POST' ? JSON.stringify(body) : undefined,
  });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
  const res = await handleAdmin(req, ['api', 'admin', action], o.deps === undefined ? deps : o.deps, json);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('auth', () => {
  test('no token, a wrong one, a short configured one, or no admin config: 404 for everything', async () => {
    await signIn();
    expect((await call('lookup', { email: 'fan@example.com' }, { token: null })).status).toBe(404);
    expect((await call('lookup', { email: 'fan@example.com' }, { token: TOKEN + 'x' })).status).toBe(404);
    expect((await call('lookup', { email: 'fan@example.com' }, { token: TOKEN.slice(0, -1) })).status).toBe(404);
    expect((await call('lookup', { email: 'fan@example.com' }, { deps: { ...deps, token: 'short' }, token: 'short' })).status).toBe(404);
    expect((await call('lookup', { email: 'fan@example.com' }, { deps: null })).status).toBe(404);
    expect((await call('lookup', {}, { method: 'GET' })).status).toBe(404);
    // A user's session token is not an admin token.
    const { token } = await signIn();
    expect((await call('lookup', { email: 'fan@example.com' }, { token })).status).toBe(404);
  });
});

describe('counts', () => {
  test('returns the totals; the token is needed like everywhere else', async () => {
    const totals = { weeks: [], failed: 0, partial: false };
    const asked: unknown[] = [];
    const withCounts: AdminDeps = { ...deps, counts: async (w) => (asked.push(w), totals) };
    expect(await call('counts', { weeks: 4 }, { deps: withCounts })).toEqual({ status: 200, body: totals });
    expect((await call('counts', {}, { deps: withCounts, token: null })).status).toBe(404);
    expect(asked).toEqual([4]);
  });
});

describe('support', () => {
  test('lookup shows the account, purchases, sessions, rooms and backup use', async () => {
    const { account } = await signIn();
    await deps.index.created('room1', account.id, 'm1');
    const r = await call('lookup', { email: ' Fan@Example.com ' });
    expect(r.status).toBe(200);
    expect((r.body.account as { id: string }).id).toBe(account.id);
    expect(r.body.rooms).toEqual([{ room: 'room1', member: 'm1', role: 'owner' }]);
    expect(r.body.sessions).toEqual([expect.objectContaining({ label: 'Browser' })]);
    expect(r.body.backup).toMatchObject({ songs: 0, used: 0, quota: 0 });
    expect((await call('lookup', { email: 'nobody@example.com' })).status).toBe(404);
  });

  test('grant and revoke Pro; a revoked Polar purchase stays revoked, a new grant gives it back', async () => {
    const { account } = await signIn();
    expect((await call('grant', { email: 'fan@example.com', product: 'pro' })).body.account).toMatchObject({ pro: true });
    expect((await call('revoke', { email: 'fan@example.com', product: 'pro' })).body).toMatchObject({
      changed: 1,
      account: { pro: false },
    });
    await call('grant', { email: 'fan@example.com', product: 'pro' });
    expect((await accounts.byEmail('fan@example.com'))!.account.pro).toBe(true);
    expect((await deps.billing.purchasesOf(account.id)).map((p) => p.status)).toEqual(['refunded', 'paid']);
  });

  test('grant Bands for some days; revoke ends it with no grace', async () => {
    const { account } = await signIn();
    const g = await call('grant', { email: 'fan@example.com', product: 'bands', days: 30 });
    const until = (g.body.account as { bandsUntil: number }).bandsUntil;
    expect(until).toBeGreaterThan(Date.now() + 29 * 24 * 3600_000);
    expect(await deps.index.hasBands(account.id)).toBe(true);
    await call('revoke', { email: 'fan@example.com', product: 'bands' });
    expect(await deps.index.hasBands(account.id)).toBe(false);
    expect((await call('grant', { email: 'fan@example.com', product: 'gold' })).status).toBe(400);
  });

  test('export matches the user’s own export', async () => {
    const { token } = await signIn();
    const own = await accounts.exportData((await accounts.session(token))!);
    const r = await call('export', { email: 'fan@example.com' });
    expect(r.status).toBe(200);
    expect({ ...r.body, exported: 0 }).toEqual(JSON.parse(JSON.stringify({ ...own, exported: 0 })));
  });

  test('delete needs the email repeated, then removes the account, its rooms hook and backup', async () => {
    const { account } = await signIn();
    await call('grant', { email: 'fan@example.com', product: 'bands' });
    const me = (await accounts.byEmail('fan@example.com'))!;
    await deps.backups.putSong(me, 'S1', {
      title: 't',
      format: 'json',
      fileName: 't.json',
      base: null,
      data: new TextEncoder().encode('{}'),
    });
    expect((await call('delete', { email: 'fan@example.com', confirm: 'other@example.com' })).status).toBe(400);
    expect((await call('delete', { email: 'fan@example.com', confirm: 'FAN@example.com' })).status).toBe(200);
    expect(await accounts.byEmail('fan@example.com')).toBeNull();
    // Twice: once before the account goes, once for anything joined while it was going.
    expect(roomsDeleted).toEqual([account.id, account.id]);
    expect(blobs.size).toBe(0);
    expect(await db.all('SELECT account FROM purchases')).toEqual([{ account: null }]);
  });

  test('logs name the action only', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    await signIn();
    await call('lookup', { email: 'fan@example.com' });
    await call('grant', { email: 'fan@example.com', product: 'pro' });
    const text = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(text).toContain('admin lookup');
    expect(text).not.toContain('fan@example.com');
    expect(text).not.toContain(TOKEN);
  });
});
