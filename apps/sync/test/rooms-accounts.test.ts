// Band rooms on accounts (docs/29), against the in-process server in rooms-world.ts.

import { describe, expect, test } from 'bun:test';
import { LIVE_PROTOCOL } from '@fretline/song-core/live';
import { gateRoomCall, ROOM_LIMITS, roomHooks } from '../src/accounts/rooms.ts';
import { Hub, type Conn } from '../src/hub.ts';
import { Notes } from '../src/notes.ts';
import { DAY, profile, roomSql, songKeys, world } from './rooms-world.ts';

/** A room owned by a Bands account, with Mikko (free account) joined. */
async function band() {
  const w = await world();
  const ville = await w.signIn('ville@example.com');
  await w.giveBands(ville.id);
  const mikko = await w.signIn('mikko@example.com');
  const made = await w.share(ville.token);
  expect(made.status).toBe(200);
  const room = made.body.room as string;
  const joined = await w.join(room, made.body.invite.token, mikko.token, 'mikko');
  expect(joined.status).toBe(200);
  return {
    ...w,
    ville,
    mikko,
    room,
    villeKey: made.body.key as string,
    mikkoKey: joined.body.key as string,
    invite: made.body.invite.token as string,
  };
}

describe('making a room', () => {
  test('needs a session and Bands', async () => {
    const w = await world();
    expect((await w.call('POST', '/api/rooms', { profile: profile('x') })).status).toBe(401);
    const a = await w.signIn('a@example.com');
    const r = await w.share(a.token);
    expect(r.status).toBe(402);
    expect(r.body.error).toMatch(/Bands/);
    await w.giveBands(a.id);
    const ok = await w.share(a.token);
    expect(ok.status).toBe(200);
    expect(await w.index.roomsOf(a.id)).toEqual([{ room: ok.body.room, member: profile('ville').id, role: 'owner' }]);
  });

  test('Bands within its 7-day grace still makes rooms; after that it doesn’t', async () => {
    const w = await world();
    const a = await w.signIn('a@example.com');
    await w.accounts.setEntitlements(a.id, { pro: false, bandsUntil: w.now() - 6 * DAY });
    expect((await w.share(a.token)).status).toBe(200);
    w.tick(2 * DAY);
    expect((await w.share(a.token)).status).toBe(402);
  });

  test('rooms made per day are limited', async () => {
    const w = await world();
    const a = await w.signIn('a@example.com');
    await w.giveBands(a.id);
    for (let i = 0; i < ROOM_LIMITS.createsPerDay; i++) expect((await w.share(a.token)).status).toBe(200);
    expect((await w.share(a.token)).status).toBe(429);
  });

  test('a client can’t vouch for an account or a writable room itself', async () => {
    const w = await world();
    const a = await w.signIn('a@example.com');
    const r = await w.call(
      'POST',
      '/api/rooms',
      { profile: profile('x') },
      { session: a.token, headers: { 'X-Account': 'someone', 'X-Room-Writable': '1' } },
    );
    expect(r.status).toBe(402);
  });
});

describe('joining', () => {
  test('needs a signed-in account, and an account is one member', async () => {
    const b = await band();
    expect((await b.join(b.room, b.invite, undefined, 'anon')).status).toBe(401);
    // Mikko on a second device (another profile id) is still Mikko.
    const again = await b.join(b.room, b.invite, b.mikko.token, 'mikkolaptop');
    expect(again.status).toBe(200);
    expect(again.body.member.id).toBe(profile('mikko').id);
    expect(b.roomFor(b.room).room.members()).toHaveLength(2);
  });

  test('a stranger with an invite can’t take over a member who has no account yet', async () => {
    const w = await world();
    // A room made before accounts: its owner is tied to no account.
    const id = 'f'.repeat(64);
    const r = w.roomFor(id).room;
    const ownerKey = await r.create(profile('old'), null);
    const inv = await r.invite((await r.member(ownerKey))!, { role: 'viewer' });
    const x = await w.signIn('x@example.com');
    const res = await w.join(id, inv.token, x.token, 'old');
    expect(res.status).toBe(409);
    expect(res.body.key).toBeUndefined();
    expect(r.accountOf(profile('old').id)).toBeNull();
    expect(await w.index.roomsOf(x.id)).toEqual([]);
    // The real owner still links from their own device.
    const o = await w.signIn('old@example.com');
    const link = await w.call('POST', `/api/rooms/${id}/link`, { key: ownerKey }, { session: o.token });
    expect(link.status).toBe(200);
    expect(r.accountOf(profile('old').id)).toBe(o.id);
  });

  test('bad invites count against the IP', async () => {
    const b = await band();
    const c = await b.signIn('c@example.com');
    const d = await b.signIn('d@example.com');
    for (let i = 0; i < ROOM_LIMITS.failedJoinsPerIpHour; i++)
      expect((await b.join(b.room, 'x'.repeat(43), (i % 2 ? c : d).token, 'c', '9.9.9.9')).status).toBe(403);
    const blocked = await b.join(b.room, b.invite, c.token, 'c', '9.9.9.9');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Too many/);
    expect((await b.join(b.room, b.invite, c.token, 'c', '8.8.8.8')).status).toBe(200);
  });

  test('joins per account are limited', async () => {
    const b = await band();
    const room = b.roomFor(b.room).room;
    const { token } = await room.invite(
      room.members().find((m) => m.role === 'owner')!,
      { uses: 50 },
    );
    for (let i = 1; i < ROOM_LIMITS.joinsPerAccountHour; i++)
      expect((await b.join(b.room, token, b.mikko.token, 'mikko', `ip${i}`)).status).toBe(200);
    expect((await b.join(b.room, token, b.mikko.token, 'mikko', 'ipz')).status).toBe(429);
  });
});

describe('new device', () => {
  test('signing in on a new device gets a key for each of the account’s rooms', async () => {
    const b = await band();
    const fresh = await b.signIn('mikko@example.com');
    const rooms = await b.index.roomsOf(fresh.id);
    expect(rooms.map((r) => r.room)).toEqual([b.room]);
    const d = await b.call('POST', `/api/rooms/${b.room}/device`, {}, { session: fresh.token });
    expect(d.status).toBe(200);
    expect(d.body.member.id).toBe(profile('mikko').id);
    expect(d.body.songs).toEqual([{ id: 'song1', seq: 0 }]);
    expect(await b.roomFor(b.room).room.member(d.body.key)).toMatchObject({ id: profile('mikko').id });
    // Someone who isn't in the room gets nothing.
    const other = await b.signIn('other@example.com');
    expect((await b.call('POST', `/api/rooms/${b.room}/device`, {}, { session: other.token })).status).toBe(404);
    expect((await b.call('POST', `/api/rooms/${b.room}/device`, {})).status).toBe(401);
  });
});

describe('invites', () => {
  test('the owner lists and revokes them; a revoked link no longer works', async () => {
    const b = await band();
    const list = await b.call('POST', `/api/rooms/${b.room}/invites/list`, { key: b.villeKey });
    expect(list.status).toBe(200);
    expect(list.body.invites).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(b.invite);
    expect((await b.call('POST', `/api/rooms/${b.room}/invites/list`, { key: b.mikkoKey })).status).toBe(403);
    const id = list.body.invites[0].id;
    const after = await b.call('DELETE', `/api/rooms/${b.room}/invites/${id}`, { key: b.villeKey });
    expect(after.body.invites).toEqual([]);
    const c = await b.signIn('c@example.com');
    expect((await b.join(b.room, b.invite, c.token, 'c')).status).toBe(403);
  });

  test('invites made per room per day are limited', async () => {
    const b = await band();
    const room = b.roomFor(b.room).room;
    const owner = room.members().find((m) => m.role === 'owner')!;
    // The invite made with the room counted only against the room's open cap, not the daily one.
    for (let i = 0; i < ROOM_LIMITS.invitesPerRoomDay; i++) {
      expect((await b.call('POST', `/api/rooms/${b.room}/invites`, { key: b.villeKey })).status).toBe(200);
      for (const x of room.invites(owner)) room.revokeInvite(owner, x.id);
    }
    expect((await b.call('POST', `/api/rooms/${b.room}/invites`, { key: b.villeKey })).status).toBe(429);
  });
});

describe('remove and transfer', () => {
  test('removing a member drops them from the index and their keys', async () => {
    const b = await band();
    const r = await b.call('DELETE', `/api/rooms/${b.room}/members/${profile('mikko').id}`, { key: b.villeKey });
    expect(r.status).toBe(200);
    expect(await b.index.roomsOf(b.mikko.id)).toEqual([]);
    expect(await b.roomFor(b.room).room.member(b.mikkoKey)).toBeNull();
  });

  test('the owner hands over to a member with an account; Bands then follows the new owner', async () => {
    const b = await band();
    expect((await b.call('POST', `/api/rooms/${b.room}/owner`, { key: b.mikkoKey, member: profile('ville').id })).status).toBe(403);
    const t = await b.call('POST', `/api/rooms/${b.room}/owner`, { key: b.villeKey, member: profile('mikko').id });
    expect(t.status).toBe(200);
    expect(t.body.members.find((m: any) => m.role === 'owner').id).toBe(profile('mikko').id);
    expect((await b.index.roomsOf(b.mikko.id))[0]!.role).toBe('owner');
    // Mikko has no Bands: the room is read-only until Mikko subscribes.
    expect(await b.index.writable(b.room)).toBe(false);
    const edit = await b.call('POST', `/api/rooms/${b.room}/songs`, { key: b.villeKey, id: 'song2', keys: songKeys() });
    expect(edit.status).toBe(403);
    await b.giveBands(b.mikko.id);
    expect(await b.index.writable(b.room)).toBe(true);
  });

  test('a member without an account can’t be made owner', async () => {
    const b = await band();
    // An old member with no account (joined before accounts).
    const room = b.roomFor(b.room).room;
    const inv = await room.invite(room.members()[0]!, {});
    await room.join(inv.token, profile('old'));
    const t = await b.call('POST', `/api/rooms/${b.room}/owner`, { key: b.villeKey, member: profile('old').id });
    expect(t.status).toBe(400);
  });
});

describe('the songs list', () => {
  test('one call through the gate: every song and the members, for anyone in the room and nobody else', async () => {
    const b = await band();
    expect((await b.call('POST', `/api/rooms/${b.room}/songs`, { key: b.villeKey, id: 'song2', keys: songKeys() })).status).toBe(200);
    const room = b.roomFor(b.room).room;
    const ville = room.members().find((m) => m.role === 'owner')!;
    room.order(ville, LIVE_PROTOCOL, 'song2', { id: 'x', ops: [{ k: 'meta/title', v: 'New' }] });
    const list = (key?: string, id = b.room) => b.call('POST', `/api/rooms/${id}/songs/list`, { key });
    const r = await list(b.mikkoKey);
    expect(r.status).toBe(200);
    expect(r.body.songs).toEqual([
      { id: 'song1', seq: 0 },
      { id: 'song2', seq: 1, user: ville.id, at: b.now() },
    ]);
    expect(r.body.members).toEqual(room.members());
    // Account ids never leave the server.
    expect(JSON.stringify(r.body)).not.toContain(b.ville.id);
    expect((await list()).status).toBe(401);
    expect((await list('x'.repeat(43))).status).toBe(401);
    expect((await list(b.mikkoKey, 'e'.repeat(64))).status).toBe(404);
    // Listing adds nothing, and only the plain path adds a song.
    expect((await b.call('POST', `/api/rooms/${b.room}/songs/other`, { key: b.villeKey, id: 'song3', keys: songKeys() })).status).toBe(404);
    expect(room.songs()).toHaveLength(2);
    // Reading: still there when the room is read-only.
    b.tick(366 * DAY + 8 * DAY);
    expect((await list(b.mikkoKey)).status).toBe(200);
  });
});

describe('when Bands lapses', () => {
  test('read-only: no edits, notes, invites or new members; reading, copying and leaving still work', async () => {
    const b = await band();
    b.tick(366 * DAY + 8 * DAY);
    expect(await b.index.writable(b.room)).toBe(false);
    const add = await b.call('POST', `/api/rooms/${b.room}/songs`, { key: b.villeKey, id: 'song2', keys: songKeys() });
    expect(add.status).toBe(403);
    expect(add.body.error).toMatch(/read-only/);
    expect((await b.call('POST', `/api/rooms/${b.room}/invites`, { key: b.villeKey })).status).toBe(403);
    const room = b.roomFor(b.room).room;
    expect(room.canEdit(room.members()[0]!, 9999)).toBe(false);
    const c = await b.signIn('c@example.com');
    expect((await b.join(b.room, b.invite, c.token, 'c')).status).toBe(403);
    // Mikko can still fetch members and history, and a new device still works.
    expect((await b.call('POST', `/api/rooms/${b.room}/members`, { key: b.mikkoKey })).status).toBe(200);
    expect((await b.call('POST', `/api/rooms/${b.room}/history/song1`, { key: b.mikkoKey })).status).toBe(200);
    const fresh = await b.signIn('mikko@example.com'); // the old session went idle long ago
    const dev = await b.call('POST', `/api/rooms/${b.room}/device`, {}, { session: fresh.token });
    expect(dev.body).toMatchObject({ readOnly: true });
    // Renewing unlocks it at once.
    await b.giveBands(b.ville.id);
    expect((await b.call('POST', `/api/rooms/${b.room}/songs`, { key: b.villeKey, id: 'song2', keys: songKeys() })).status).toBe(200);
  });

  test('the live connection says read-only and refuses ops', async () => {
    const b = await band();
    b.tick(400 * DAY);
    await b.call('POST', `/api/rooms/${b.room}/members`, { key: b.mikkoKey }); // any call updates the room's state
    const r = b.roomFor(b.room);
    const sent: any[] = [];
    const conn: Conn = { send: (m) => sent.push(m), close: () => {}, state: null };
    r.conns.push(conn);
    const hub = new Hub(r.room, () => r.conns, b.now, null, new Notes(roomSql()));
    await hub.message(conn, JSON.stringify({ t: 'hello', key: b.mikkoKey, protocol: 0, have: {} }));
    const welcome = sent.find((m) => m.t === 'welcome');
    expect(welcome.readOnly).toBe(true);
    expect(welcome.canEdit).toBe(false);
  });
});

describe('rooms made before accounts', () => {
  async function old() {
    const w = await world();
    await w.index.since();
    // Made on this server before accounts: a room with no index row and no accounts.
    const id = 'old'.padEnd(64, '0');
    const room = w.roomFor(id).room;
    const ownerKey = await room.create(profile('ville'));
    room.addSong((await room.member(ownerKey))!, 'song1', songKeys());
    const inv = await room.invite((await room.member(ownerKey))!, {});
    const { key: mikkoKey } = await room.join(inv.token, profile('mikko'));
    return { ...w, id, room, ownerKey, mikkoKey };
  }

  test('keep working with their device keys for 90 days, then read-only', async () => {
    const o = await old();
    expect((await o.call('POST', `/api/rooms/${o.id}/songs`, { key: o.ownerKey, id: 's2', keys: songKeys() })).status).toBe(200);
    o.tick(ROOM_LIMITS.legacyGraceMs + 1);
    expect((await o.call('POST', `/api/rooms/${o.id}/songs`, { key: o.ownerKey, id: 's3', keys: songKeys() })).status).toBe(403);
    // Songs are still readable.
    expect((await o.call('POST', `/api/rooms/${o.id}/history/song1`, { key: o.mikkoKey })).status).toBe(200);
  });

  test('linking ties members to accounts; the owner with Bands unlocks the room', async () => {
    const o = await old();
    const mikko = await o.signIn('mikko@example.com');
    const l = await o.call('POST', `/api/rooms/${o.id}/link`, { key: o.mikkoKey }, { session: mikko.token });
    expect(l.status).toBe(200);
    expect(await o.index.roomsOf(mikko.id)).toEqual([{ room: o.id, member: profile('mikko').id, role: 'editor' }]);
    // Linking twice is fine; another account on the same member is not.
    expect((await o.call('POST', `/api/rooms/${o.id}/link`, { key: o.mikkoKey }, { session: mikko.token })).status).toBe(200);
    const other = await o.signIn('other@example.com');
    expect((await o.call('POST', `/api/rooms/${o.id}/link`, { key: o.mikkoKey }, { session: other.token })).status).toBe(409);

    o.tick(ROOM_LIMITS.legacyGraceMs + 1);
    expect(await o.index.writable(o.id)).toBe(false);
    const ville = await o.signIn('ville@example.com');
    await o.giveBands(ville.id);
    expect((await o.call('POST', `/api/rooms/${o.id}/link`, { key: o.ownerKey }, { session: ville.token })).status).toBe(200);
    expect(await o.index.writable(o.id)).toBe(true);
  });
});

describe('account-wide', () => {
  test('sign out everywhere revokes the account’s room keys', async () => {
    const b = await band();
    const hooks = roomHooks(b.index, b.internal);
    await hooks.signedOutEverywhere(b.mikko.id);
    expect(await b.roomFor(b.room).room.member(b.mikkoKey)).toBeNull();
    expect(await b.roomFor(b.room).room.member(b.villeKey)).not.toBeNull();
    // Still a member: signing in again gets a new key.
    expect((await b.call('POST', `/api/rooms/${b.room}/device`, {}, { session: (await b.signIn('mikko@example.com')).token })).status).toBe(
      200,
    );
  });

  test('deleting the owner’s account passes the room on; with nobody left the room goes', async () => {
    const b = await band();
    const hooks = roomHooks(b.index, b.internal);
    await hooks.deleting(b.ville.id);
    const room = b.roomFor(b.room).room;
    expect(room.members()).toEqual([expect.objectContaining({ id: profile('mikko').id, role: 'owner' })]);
    expect(await b.index.roomsOf(b.ville.id)).toEqual([]);
    expect((await b.index.roomsOf(b.mikko.id))[0]!.role).toBe('owner');
    await hooks.deleting(b.mikko.id);
    expect(room.exists).toBe(false);
    expect(await b.index.roomsOf(b.mikko.id)).toEqual([]);
  });

  test('a member without an account is passed over for owner; editors before viewers', async () => {
    const b = await band();
    const room = b.roomFor(b.room).room;
    const owner = room.members().find((m) => m.role === 'owner')!;
    const inv = await room.invite(owner, { role: 'viewer' });
    await room.join(inv.token, profile('noacct'));
    const v = await b.signIn('viewer@example.com');
    await room.join((await room.invite(owner, { role: 'viewer' })).token, profile('viewer'), v.id);
    await roomHooks(b.index, b.internal).deleting(b.ville.id);
    expect(room.members().find((m) => m.role === 'owner')!.id).toBe(profile('mikko').id);
  });
});

describe('the gate passes answers through', () => {
  test('a take’s audio comes back byte for byte, with its headers', async () => {
    const b = await band();
    const audio = new Uint8Array(70_000).map((_, i) => (i * 31) & 0xff);
    const res = await gateRoomCall(
      { room: b.room, what: 'takes', sub: 'song1', method: 'GET', create: false, session: null, ip: '1.2.3.4' },
      b.accounts,
      b.index,
      async () => new Response(audio, { headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(audio.length) } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Length')).toBe(String(audio.length));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(audio);
  });
});
