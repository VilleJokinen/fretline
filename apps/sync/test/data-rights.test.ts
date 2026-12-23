// Export and deletion of a whole account (docs/28 §8), checked in the storage itself.

import { afterEach, describe, expect, test } from 'bun:test';
import { ADMIN, ALICE, dataWorld, deleteAccount, fullAccount, type DataWorld, type FullAccount } from './data-world.ts';
import { profile } from './rooms-world.ts';

let w: DataWorld;
afterEach(() => w.restore());
const set = async () => {
  w = await dataWorld();
  return fullAccount(w);
};

describe('the export', () => {
  test('has everything kept about the account', async () => {
    const a = await set();
    const { status, body } = await w.call('GET', '/api/account/export', { token: a.alice.token });
    expect(status).toBe(200);
    expect(body.account).toMatchObject({ id: a.alice.id, email: ALICE, pro: true });
    expect(body.sessions.map((s: { label: string }) => s.label).sort()).toEqual(['Browser (Firefox)', 'Windows app']);
    expect(body.purchases.map((p: { id: string }) => p.id).sort()).toEqual(['order_alice', 'sub_alice']);
    expect(body.polarCustomerIds).toEqual(['cus_alice']);
    expect(body.pendingCode).toMatchObject({ purpose: 'signin' });
    expect(body.recordingQuotaBytes).toBe(50_000_000_000);
    expect(body.rooms.map((r: { room: string }) => r.room).sort()).toEqual([a.owned.room, a.joined.room].sort());
    for (const r of body.rooms) {
      expect(r.member).toMatchObject({ id: profile('alice').id, name: 'alice' });
      expect(r.takes.map((t: { id: string }) => t.id)).toEqual(['alice-take']);
      expect(r.notes.map((n: { text: string }) => n.text)).toEqual(['faster here']);
      expect(r.edits).toBe(1);
      expect(r.devices).toHaveLength(1);
    }
    expect(body.rooms.find((r: { room: string }) => r.room === a.joined.room).invites).toHaveLength(1);
    expect(body.backup.songs.map((s: { id: string; data: string }) => [s.id, atob(s.data)])).toEqual([
      ['binned', '{"song":"binned"}'],
      ['kept', '{"song":"kept"}'],
    ]);
    expect(body.backup.takes.map((t: { id: string }) => t.id)).toEqual(['t1']);
    // Nothing that would let someone in, and nothing about the bandmates.
    const text = JSON.stringify(body);
    expect(text).not.toContain(a.alice.token);
    expect(text).not.toContain('bob@example.com');
    expect(text).not.toContain('bob-take');
  });

  test('support’s export is the same', async () => {
    const a = await set();
    const mine = (await w.call('GET', '/api/account/export', { token: a.alice.token })).body;
    const theirs = (await w.admin('/api/admin/export', { email: ALICE })).body;
    expect({ ...theirs, exported: '' }).toEqual({ ...mine, exported: '' });
  });
});

describe('deleting the account', () => {
  test('leaves no email, account id or name, and keeps what belongs to the band', async () => {
    const a = await set();
    expect((await deleteAccount(w, a.alice)).status).toBe(200);
    expect(w.find(ALICE)).toEqual([]);
    expect(w.find(a.alice.id)).toEqual([]);
    expect(w.find('"name":"alice"')).toEqual([]);
    expect(w.sql('SELECT * FROM sessions WHERE account = ?', a.alice.id)).toEqual([]);
    for (const t of ['backup_songs', 'backup_takes', 'quotas', 'room_members'])
      expect(w.sql(`SELECT * FROM ${t} WHERE account = ?`, a.alice.id)).toEqual([]);
    expect([...w.takes.objects.keys()].filter((k) => k.startsWith('backup/'))).toEqual([]);

    // The purchases stay for the accounts, with Polar's ids only.
    expect(w.sql('SELECT id, account FROM purchases WHERE id LIKE ? ORDER BY id', '%alice')).toEqual([
      { id: 'order_alice', account: null },
      { id: 'sub_alice', account: null },
    ]);

    // The band alice owned is bob's now; contributions stay in both, without the account.
    const db = w.room(a.owned.room).db;
    expect(db.query('SELECT id, role FROM members').all()).toEqual([{ id: profile('bob').id, role: 'owner' }]);
    expect(w.sql('SELECT owner FROM rooms WHERE id = ?', a.owned.room)).toEqual([{ owner: a.bob.id }]);
    for (const r of [a.owned.room, a.joined.room]) {
      const room = w.room(r).db;
      expect(room.query("SELECT 1 FROM takes WHERE id = 'alice-take'").all()).toHaveLength(1);
      expect(room.query('SELECT 1 FROM notes').all()).toHaveLength(1);
      expect(room.query('SELECT 1 FROM log').all()).toHaveLength(1);
      expect(w.takes.objects.has(`${r}/song1/alice-take.wav`)).toBe(true);
      expect(room.query('SELECT 1 FROM invites WHERE by = ?').all(profile('alice').id)).toEqual([]);
    }
  });

  test('a band nobody else is in goes with it, recordings included', async () => {
    w = await dataWorld();
    const solo = await w.signIn(ALICE);
    await w.admin('/api/admin/grant', { email: ALICE, product: 'bands' });
    const { room, key } = await w.share(solo.token, 'alice');
    await w.upload(room, key, 't1');
    expect((await deleteAccount(w, solo)).status).toBe(200);
    expect(w.room(room).db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all()).toEqual([]);
    expect(w.takes.objects.size).toBe(0);
    expect(w.sql('SELECT * FROM rooms')).toEqual([]);
  });

  test('closes its open connections; the old sessions and room keys open nothing', async () => {
    const a = await set();
    await deleteAccount(w, a.alice);
    for (const s of a.sockets) {
      expect(s.closed).toBe(true);
      expect(s.sent.at(-1)!.t === 'error' || s.sent.at(-1)!.t === 'members').toBe(true);
      expect(s.sent.filter((m) => m.code === 'gone')).toHaveLength(1);
    }
    for (const token of [a.alice.token, a.second.token]) {
      expect((await w.call('GET', '/api/account', { token })).status).toBe(401);
      expect((await w.call('GET', '/api/account/export', { token })).status).toBe(401);
      expect((await w.call('GET', '/api/backup', { token })).status).toBe(401);
      expect((await w.call('POST', `/api/rooms/${a.joined.room}/device`, { token })).status).toBe(401);
      expect((await w.call('POST', '/api/rooms', { token, body: { profile: profile('alice') } })).status).toBe(401);
    }
    for (const [room, key] of [
      [a.owned.room, a.owned.key],
      [a.joined.room, a.aliceInJoined],
    ] as const) {
      expect((await w.call('POST', `/api/rooms/${room}/songs/list`, { body: { key } })).status).toBe(401);
      expect((await w.call('GET', `/api/rooms/${room}/takes/song1/alice-take`, { token: key })).status).toBe(401);
      expect((await w.upload(room, key, 'late')).status).toBe(401);
      const s = await w.socket(room, key);
      expect(s.sent).toMatchObject([{ t: 'error', code: 'auth' }]);
    }
    // The invite alice made went with them.
    const dave = await w.signIn('dave@example.com');
    const r = await w.call('POST', `/api/rooms/${a.joined.room}/join`, {
      token: dave.token,
      body: { invite: a.aliceInvite, profile: profile('dave') },
    });
    expect(r.status).toBe(403);
  });

  test('halfway: the account stays, and asking again finishes it', async () => {
    const a = await set();
    w.room(a.joined.room).down = true;
    expect((await deleteAccount(w, a.alice)).status).toBe(500);
    expect((await w.call('GET', '/api/account', { token: a.alice.token })).status).toBe(200);
    w.room(a.joined.room).down = false;
    w.takes.onDelete = () => {
      throw new Error('R2 is down');
    };
    expect((await deleteAccount(w, a.alice)).status).toBe(500);
    expect((await w.call('GET', '/api/account', { token: a.alice.token })).status).toBe(200);
    w.takes.onDelete = null;
    expect((await deleteAccount(w, a.alice)).status).toBe(200);
    expect(w.find(ALICE)).toEqual([]);
    expect(w.find(a.alice.id)).toEqual([]);
    expect([...w.takes.objects.keys()].filter((k) => k.startsWith('backup/'))).toEqual([]);
  });

  test('a band joined or shared while it runs doesn’t keep the account', async () => {
    const a = await set();
    const dave = await w.signIn('dave@example.com');
    await w.admin('/api/admin/grant', { email: 'dave@example.com', product: 'bands' });
    const third = await w.share(dave.token, 'dave');
    let during: { key: string; made: string } | null = null;
    w.takes.onDelete = async () => {
      w.takes.onDelete = null;
      // The rooms have been left; the account and its session are still there.
      const key = await w.join(third.room, third.invite.token, a.alice.token, 'alice');
      const made = await w.share(a.second.token, 'alice');
      during = { key, made: made.room };
    };
    expect((await deleteAccount(w, a.alice)).status).toBe(200);
    expect(during).not.toBeNull();
    expect(w.find(a.alice.id)).toEqual([]);
    expect(w.find('"name":"alice"')).toEqual([]);
    expect((await w.call('POST', `/api/rooms/${third.room}/songs/list`, { body: { key: during!.key } })).status).toBe(401);
    expect(w.sql('SELECT id FROM rooms WHERE id = ?', during!.made)).toEqual([]);
  });

  test('a join that was let in before the account went is undone', async () => {
    const a = await set();
    const dave = await w.signIn('dave@example.com');
    await w.admin('/api/admin/grant', { email: 'dave@example.com', product: 'bands' });
    const third = await w.share(dave.token, 'dave');
    const room = w.room(third.room);
    const fetch = room.object.fetch.bind(room.object);
    // The Worker has checked the session; the account goes before the room answers.
    room.object.fetch = async (req) => {
      room.object.fetch = fetch;
      expect((await deleteAccount(w, a.alice)).status).toBe(200);
      return fetch(req);
    };
    await w.join(third.room, third.invite.token, a.alice.token, 'alice').catch(() => {});
    expect(w.find(a.alice.id)).toEqual([]);
    expect(w.find('"name":"alice"')).toEqual([]);
  });

  test('a purchase event that arrives afterwards doesn’t bring the email back', async () => {
    const a = await set();
    await deleteAccount(w, a.alice);
    await w.polar('subscription.updated', a.bandsSub());
    await w.polar('subscription.canceled', { ...a.bandsSub(), status: 'canceled' });
    expect(w.find(ALICE)).toEqual([]);
    const again = await w.signIn(ALICE);
    expect((await w.call('GET', '/api/account', { token: again.token })).body.account).toMatchObject({ pro: false, bandsUntil: null });
  });

  test('a room restored from an older backup doesn’t bring the account back', async () => {
    const a = await set();
    const { body } = await w.admin(`/admin/rooms/${a.owned.room}/backup`);
    await deleteAccount(w, a.alice);
    const restored = await w.call('POST', `/admin/rooms/${a.owned.room}/restore`, {
      token: ADMIN,
      body: { snapshot: body.snapshot, replace: true },
    });
    expect(restored.status).toBe(200);
    expect(w.find(a.alice.id)).toEqual([]);
    expect(w.find('"name":"alice"')).toEqual([]);
    expect((await w.call('POST', `/api/rooms/${a.owned.room}/songs/list`, { body: { key: a.owned.key } })).status).toBe(401);
    expect(w.sql('SELECT owner FROM rooms WHERE id = ?', a.owned.room)).toEqual([{ owner: a.bob.id }]);
  });

  /** Snapshot the owned room, change the accounts, restore the snapshot over it. */
  const restoreAfter = async (a: FullAccount, change: () => unknown) => {
    const { body } = await w.admin(`/admin/rooms/${a.owned.room}/backup`);
    await change();
    const r = await w.admin(`/admin/rooms/${a.owned.room}/restore`, { snapshot: body.snapshot, replace: true });
    expect(r.status).toBe(200);
    return r.body.accountsMissing as { account: string; role: string }[];
  };
  const members = (room: string) =>
    (w.room(room).db.query('SELECT account, role FROM members ORDER BY role DESC').all() as { account: string | null; role: string }[]).map(
      (m) => [m.account, m.role],
    );

  test('restoring a room whose owner is gone and left only guests doesn’t delete it', async () => {
    const a = await set();
    // Bob is in from before accounts: a member without one.
    w.room(a.owned.room).db.run('UPDATE members SET account = NULL WHERE account = ?', [a.bob.id]);
    w.d1.raw.run('DELETE FROM room_members WHERE account = ?', [a.bob.id]);
    const missing = await restoreAfter(a, async () => {
      await deleteAccount(w, a.alice);
      expect(w.sql('SELECT id FROM rooms WHERE id = ?', a.owned.room)).toEqual([]);
      // As when support restores it later: the deleted room's object has been evicted since.
      w.rooms.delete(a.owned.room);
    });
    expect(missing).toMatchObject([{ account: a.alice.id, role: 'owner' }]);
    expect(members(a.owned.room)).toEqual([
      [a.alice.id, 'owner'],
      [null, 'editor'],
    ]);
    expect((await w.call('POST', `/api/rooms/${a.owned.room}/songs/list`, { body: { key: a.bobKey } })).status).toBe(200);
  });

  test('restoring a room when none of its accounts are there changes nothing', async () => {
    const a = await set();
    const missing = await restoreAfter(a, () => {
      // As after an accounts database that was recreated, or rolled back past both sign-ups.
      for (const id of [a.alice.id, a.bob.id]) {
        w.d1.raw.run('DELETE FROM sessions WHERE account = ?', [id]);
        w.d1.raw.run('UPDATE purchases SET account = NULL WHERE account = ?', [id]);
        w.d1.raw.run('DELETE FROM backup_takes WHERE account = ?', [id]);
        w.d1.raw.run('DELETE FROM backup_songs WHERE account = ?', [id]);
        w.d1.raw.run('DELETE FROM accounts WHERE id = ?', [id]);
      }
    });
    expect(missing.map((m) => m.account).sort()).toEqual([a.alice.id, a.bob.id].sort());
    expect(members(a.owned.room)).toEqual([
      [a.alice.id, 'owner'],
      [a.bob.id, 'editor'],
    ]);
    // Their other rooms are left alone too.
    expect(w.sql('SELECT room FROM room_members WHERE account = ?', a.alice.id)).toHaveLength(2);
  });

  test('restoring a room whose owner is gone hands it to an editor with an account', async () => {
    const a = await set();
    const missing = await restoreAfter(a, () => deleteAccount(w, a.alice));
    expect(missing).toEqual([]);
    expect(members(a.owned.room)).toEqual([[a.bob.id, 'owner']]);
    expect(w.sql('SELECT owner FROM rooms WHERE id = ?', a.owned.room)).toEqual([{ owner: a.bob.id }]);
  });

  test('server backups keep the account until they expire', async () => {
    const a = await set();
    await w.admin('/admin/accounts/backup');
    await w.admin(`/admin/rooms/${a.owned.room}/backup`);
    await deleteAccount(w, a.alice);
    const copies = [...w.backups.objects.values()].map((v) => new TextDecoder().decode(v)).join('\n');
    expect(copies).toContain(ALICE);
    // Recordings and backed-up songs are never copied there (privacy §8).
    expect(copies).not.toContain('{"song":"kept"}');
  });
});
