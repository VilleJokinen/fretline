// The support tools an incident needs (docs/36): sign an account out everywhere, sign everyone out
// of a room, take one song out of a room. Accounts, index and rooms on bun:sqlite.

import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { ServerMsg } from '@fretline/song-core/live';
import { roomHooks } from '../src/accounts/rooms.ts';
import { handleAdmin, type AdminDeps } from '../src/admin/admin.ts';
import { Backups } from '../src/backup/backup.ts';
import { Billing } from '../src/billing/billing.ts';
import type { Conn } from '../src/hub.ts';
import { profile, songKeys, world } from './rooms-world.ts';

const TOKEN = 'a'.repeat(20) + 'test-admin-token-xyz';
const meta = { track: 'gtr', name: 'Take', startMs: 0, offsetMs: 0, durationMs: 3000 };

/** A band of two in one room with two songs and a take on each, both members connected. */
async function band() {
  const w = await world();
  const ville = await w.signIn('ville@example.com');
  const mikko = await w.signIn('mikko@example.com');
  await w.giveBands(ville.id);
  const { room, key, invite } = (await w.share(ville.token)).body;
  const mikkoKey = (await w.join(room, invite.token, mikko.token, 'mikko')).body.key as string;
  await w.call('POST', `/api/rooms/${room}/songs`, { key, id: 'song2', keys: songKeys() }, { session: ville.token });
  const r = w.roomFor(room);
  const owner = (await r.room.member(key))!;
  for (const song of ['song1', 'song2']) await r.takes.add(owner, song, `t-${song}`, meta, new Uint8Array(1000), 1000);
  await w.index.setBytes(room, 2000);
  const connect = (who: string) => {
    const got: ServerMsg[] = [];
    const c = {
      got,
      closed: false,
      send: (m: ServerMsg) => void got.push(m),
      close: () => void (c.closed = true),
      state: null as Conn['state'],
    };
    c.state = { member: profile(who).id } as Conn['state'];
    r.conns.push(c);
    return c;
  };
  const deps: AdminDeps = {
    token: TOKEN,
    db: w.store,
    accounts: w.accounts,
    billing: new Billing(w.store),
    backups: new Backups(w.store, w.blobs),
    index: w.index,
    deletingRooms: async () => {},
    signOutRooms: (id) => roomHooks(w.index, w.internal).signedOutEverywhere(id),
    room: async (id, what, body) => {
      if (!w.rooms.has(id)) return null;
      const res = await w
        .roomFor(id)
        .api.handle(new Request(`https://room/internal/support/${what}`, { method: 'POST', body: JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    },
  };
  const answer = (req: Request) =>
    handleAdmin(req, new URL(req.url).pathname.split('/').filter(Boolean), deps, (b, s = 200) => Response.json(b, { status: s }));
  const admin = async (action: string, body: unknown, token = TOKEN) => {
    const res = await answer(
      new Request(`https://x/api/admin/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return { w, r, room: room as string, key: key as string, invite, mikkoKey, ville, mikko, connect, admin, answer };
}

const bytesOf = async (b: Awaited<ReturnType<typeof band>>) => (await b.w.index.owned(b.ville.id))[0]!.bytes;

test('a wrong token gets 404 and changes nothing', async () => {
  const b = await band();
  const wrong = TOKEN + 'x';
  for (const [action, body] of [
    ['signout', { email: 'ville@example.com' }],
    ['room', { room: b.room }],
    ['signout-room', { room: b.room, confirm: b.room }],
    ['remove-song', { room: b.room, song: 'song1', confirm: 'song1' }],
  ] as const)
    expect(await b.admin(action, body, wrong)).toEqual({ status: 404, body: { error: 'Not found.' } });
  expect(await b.w.accounts.session(b.ville.token)).not.toBeNull();
  expect(await b.r.room.member(b.key)).not.toBeNull();
  expect(b.r.room.songs()).toHaveLength(2);
});

describe('signout', () => {
  test('ends the account’s sessions and room keys; the others stay', async () => {
    const b = await band();
    const [v, m] = [b.connect('ville'), b.connect('mikko')];
    await b.w.signIn('ville@example.com');
    expect(await b.admin('signout', { email: 'Ville@example.com' })).toEqual({ status: 200, body: { sessions: 2, rooms: 1 } });
    expect(await b.w.accounts.session(b.ville.token)).toBeNull();
    expect(await b.r.room.member(b.key)).toBeNull();
    expect(v.closed).toBe(true);
    expect(v.got).toContainEqual(expect.objectContaining({ t: 'error', code: 'auth' }));
    expect(await b.w.accounts.session(b.mikko.token)).not.toBeNull();
    expect(await b.r.room.member(b.mikkoKey)).not.toBeNull();
    expect(m.closed).toBe(false);
    expect((await b.admin('signout', { email: 'nobody@example.com' })).status).toBe(404);
  });
});

describe('signout-room', () => {
  test('cancels every key and invite and disconnects everyone; members, songs and takes stay', async () => {
    const b = await band();
    const conns = [b.connect('ville'), b.connect('mikko')];
    const had = { members: 2, guests: 0, devices: 2, invites: 1 };
    expect((await b.admin('signout-room', { room: b.room })).status).toBe(400);
    expect((await b.admin('room', { room: b.room })).body).toMatchObject(had);
    expect(await b.admin('signout-room', { room: b.room, confirm: b.room })).toEqual({ status: 200, body: had });
    expect((await b.admin('room', { room: b.room })).body).toMatchObject({ members: 2, devices: 0, invites: 0 });
    for (const k of [b.key, b.mikkoKey]) expect(await b.r.room.member(k)).toBeNull();
    for (const c of conns) {
      expect(c.closed).toBe(true);
      expect(c.got).toContainEqual(expect.objectContaining({ t: 'error', code: 'auth' }));
    }
    expect(b.r.room.songs()).toHaveLength(2);
    expect(b.r.takes.usedBytes()).toBe(2000);
    // A member who is signed in gets a new key by themselves.
    expect((await b.w.call('POST', `/api/rooms/${b.room}/device`, {}, { session: b.mikko.token })).status).toBe(200);
  });
});

describe('remove-song', () => {
  test('takes the song, its takes and their audio, and tells the members', async () => {
    const b = await band();
    const m = b.connect('mikko');
    const about = await b.admin('room', { room: b.room });
    expect(about.body.songs.map((s: { id: string }) => s.id)).toEqual(['song1', 'song2']);
    const song = about.body.songs[0];
    expect(song).toEqual({ id: 'song1', title: expect.stringMatching(/./), takes: 1, bytes: 1000 });

    expect((await b.admin('remove-song', { room: b.room, song: 'song1' })).status).toBe(400);
    expect((await b.admin('remove-song', { room: b.room, song: 'song1', confirm: 'song2' })).status).toBe(400);
    expect(b.r.room.songs()).toHaveLength(2);

    const r = await b.admin('remove-song', { room: b.room, song: 'song1', confirm: 'song1' });
    expect(r).toEqual({ status: 200, body: { removed: song, used: 1000 } });
    expect(b.r.room.songs().map((s) => s.id)).toEqual(['song2']);
    for (const t of ['state', 'log', 'takes', 'notes']) expect(b.r.sql.exec(`SELECT 1 FROM ${t} WHERE song = 'song1'`)).toEqual([]);
    expect([...b.w.blobs.data.keys()].filter((k) => k.includes('song1'))).toEqual([]);
    expect(b.w.blobs.data.size).toBe(1);
    expect(m.got).toContainEqual({ t: 'song', id: 'song1', removed: true });
    expect(m.closed).toBe(false);
    expect(await bytesOf(b)).toBe(1000);
    expect((await b.admin('remove-song', { room: b.room, song: 'song1', confirm: 'song1' })).status).toBe(404);
  });

  test('an unknown room is 404', async () => {
    const b = await band();
    expect((await b.admin('remove-song', { room: 'nope', song: 'song1', confirm: 'song1' })).status).toBe(404);
    expect((await b.admin('room', {})).status).toBe(404);
  });
});

test('the script says what will go, and does it only with --yes', async () => {
  const b = await band();
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: b.answer });
  const run = async (...args: string[]) => {
    const p = Bun.spawn(['bun', join(import.meta.dir, '../scripts/admin.ts'), `http://127.0.0.1:${server.port}`, ...args], {
      env: { ...process.env, FRETLINE_ADMIN_TOKEN: TOKEN },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out, err };
  };
  try {
    const [song, room, account] = await Promise.all([
      run('remove-song', b.room, 'song1'),
      run('signout-room', b.room),
      run('signout', 'ville@example.com'),
    ]);
    for (const r of [song, room, account]) {
      expect(r.code).toBe(1);
      expect(r.err).toContain('Add --yes');
    }
    expect(song.err).toContain('(song1) from the room for everyone');
    expect(song.err).toContain('1 take(s)');
    expect(room.err).toContain('2 device key(s) of 2 member(s) and 1 invite(s)');
    expect(account.err).toContain('1 room(s)');
    expect(b.r.room.songs()).toHaveLength(2);
    expect(b.r.room.access()).toMatchObject({ devices: 2, invites: 1 });
    expect(await b.w.accounts.session(b.ville.token)).not.toBeNull();

    expect((await run('remove-song', b.room, 'song1', '--yes')).code).toBe(0);
    expect(b.r.room.songs().map((s) => s.id)).toEqual(['song2']);
    expect((await run('signout-room', b.room, '--yes')).code).toBe(0);
    expect(b.r.room.access().devices).toBe(0);
    expect((await run('signout', 'ville@example.com', '--yes')).code).toBe(0);
    expect(await b.w.accounts.session(b.ville.token)).toBeNull();
  } finally {
    await server.stop(true);
  }
}, 30_000);
