// What a call leaves behind when something fails halfway (D1, R2, a room), or two calls overlap.

import { describe, expect, mock, test } from 'bun:test';
import { LIVE_PROTOCOL } from '@fretline/song-core/live';
import { roomHooks } from '../src/accounts/rooms.ts';
import type { Conn } from '../src/hub.ts';
import { blobKey, TAKE_LIMITS } from '../src/takes.ts';
import { fakeD1 } from './d1-shim.ts';
import { profile, songKeys, world } from './rooms-world.ts';

const meta = { track: 'gtr', name: 'Take', startMs: 0, offsetMs: 0, durationMs: 3000 };
const wav = () => new Uint8Array(1000);

async function band() {
  const w = await world();
  const ville = await w.signIn('ville@example.com');
  const mikko = await w.signIn('mikko@example.com');
  await w.giveBands(ville.id);
  const { room, key, invite } = (await w.share(ville.token)).body as { room: string; key: string; invite: { token: string } };
  const mikkoKey = (await w.join(room, invite.token, mikko.token, 'mikko')).body.key as string;
  const r = w.roomFor(room);
  const owner = (await r.room.member(key))!;
  const got: unknown[] = [];
  const conn: Conn = {
    state: { member: profile('mikko').id, protocol: LIVE_PROTOCOL, subs: ['song1'] },
    send: (m) => got.push(m),
    close: () => {},
  };
  r.conns.push(conn);
  return { w, r, room, key, invite, mikkoKey, ville, mikko, owner, got };
}

/** The accounts database refuses writes while `down`. */
function failing(w: Awaited<ReturnType<typeof world>>) {
  const s = { down: false, times: Infinity };
  const { run, batch } = w.store;
  const gate = () => {
    if (s.down && s.times-- > 0) throw new Error('D1 is down');
  };
  w.store.run = async (q, ...b) => (gate(), run(q, ...b));
  w.store.batch = async (stmts) => (gate(), batch(stmts));
  return s;
}

describe('a removed member', () => {
  test('can’t come back with the invite link the band already shared', async () => {
    const b = await band();
    await b.w.call('DELETE', `/api/rooms/${b.room}/members/${profile('mikko').id}`, { key: b.key });
    expect((await b.w.join(b.room, b.invite.token, b.mikko.token, 'mikko')).status).toBe(403);
    // A new link lets them in again, when the owner wants that.
    const fresh = (await b.w.call('POST', `/api/rooms/${b.room}/invites`, { key: b.key })).body.token as string;
    expect((await b.w.join(b.room, fresh, b.mikko.token, 'mikko')).status).toBe(200);
  });

  test('someone leaving by themselves doesn’t break the band’s link', async () => {
    const b = await band();
    await b.w.call('DELETE', `/api/rooms/${b.room}/members/${profile('mikko').id}`, { key: b.mikkoKey });
    expect((await b.w.join(b.room, b.invite.token, b.mikko.token, 'mikko')).status).toBe(200);
  });
});

describe('takes being uploaded', () => {
  test('the song is removed meanwhile: the take is refused and its audio doesn’t stay', async () => {
    const b = await band();
    const put = b.w.blobs.put.bind(b.w.blobs);
    b.w.blobs.put = async (key, body) => {
      await put(key, body);
      await b.w.call('DELETE', `/api/rooms/${b.room}/songs/song1`, { key: b.key });
    };
    await expect(b.r.takes.add(b.owner, 'song1', 't1', meta, wav(), 1000)).rejects.toThrow('No such song');
    expect(b.w.blobs.data.size).toBe(0);
    expect(b.r.takes.usedBytes()).toBe(0);
  });

  test('many at once can’t go over the band’s quota', async () => {
    const b = await band();
    const size = TAKE_LIMITS.takeBytes;
    const quota = { quota: size * 2.5, roomMax: size * 2.5 };
    const out = await Promise.allSettled([1, 2, 3, 4, 5].map((n) => b.r.takes.add(b.owner, 'song1', `t${n}`, meta, wav(), size, quota)));
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(2);
    expect(b.r.takes.usedBytes()).toBe(size * 2);
    // A failed upload gives its room back.
    b.w.blobs.put = async () => {
      throw new Error('R2 is down');
    };
    const more = { quota: size * 3, roomMax: size * 3 };
    await expect(b.r.takes.add(b.owner, 'song1', 't8', meta, wav(), size, more)).rejects.toThrow('R2 is down');
    await expect(b.r.takes.add(b.owner, 'song1', 't8', meta, wav(), size, more)).rejects.toThrow('R2 is down');
  });
});

describe('the audio store is down', () => {
  test('removing a song changes nothing, and works when tried again', async () => {
    const b = await band();
    await b.r.takes.add(b.owner, 'song1', 't1', meta, wav(), 1000);
    const del = b.w.blobs.delete.bind(b.w.blobs);
    b.w.blobs.delete = async () => {
      throw new Error('R2 is down');
    };
    b.got.length = 0;
    await expect(b.w.call('DELETE', `/api/rooms/${b.room}/songs/song1`, { key: b.key })).rejects.toThrow('R2 is down');
    expect(b.r.room.songs()).toHaveLength(1);
    expect(b.r.takes.list('song1')).toHaveLength(1);
    b.w.blobs.delete = del;
    expect((await b.w.call('DELETE', `/api/rooms/${b.room}/songs/song1`, { key: b.key })).status).toBe(200);
    expect(b.w.blobs.data.size).toBe(0);
    expect(b.got).toContainEqual({ t: 'song', id: 'song1', removed: true });
  });

  test('deleting the room changes nothing, and works when tried again', async () => {
    const b = await band();
    await b.r.takes.add(b.owner, 'song1', 't1', meta, wav(), 1000);
    const del = b.w.blobs.delete.bind(b.w.blobs);
    b.w.blobs.delete = async () => {
      throw new Error('R2 is down');
    };
    await expect(b.w.call('DELETE', `/api/rooms/${b.room}`, { key: b.key })).rejects.toThrow('R2 is down');
    expect(b.r.room.exists).toBe(true);
    b.w.blobs.delete = del;
    expect((await b.w.call('DELETE', `/api/rooms/${b.room}`, { key: b.key })).status).toBe(200);
    expect(b.w.blobs.data.has(blobKey(b.room, 'song1', 't1'))).toBe(false);
  });

  test('a viewer who may not remove songs doesn’t cost the band its audio', async () => {
    const b = await band();
    await b.r.takes.add(b.owner, 'song1', 't1', meta, wav(), 1000);
    b.r.sql.exec("UPDATE members SET role = 'viewer' WHERE id = ?", profile('mikko').id);
    expect((await b.w.call('DELETE', `/api/rooms/${b.room}/songs/song1`, { key: b.mikkoKey })).status).toBe(403);
    expect((await b.w.call('DELETE', `/api/rooms/${b.room}`, { key: b.mikkoKey })).status).toBe(403);
    expect(b.w.blobs.data.size).toBe(1);
  });
});

describe('the accounts database is down', () => {
  test('for a moment: handing the room over still reaches the index', async () => {
    const b = await band();
    const d1 = failing(b.w);
    Object.assign(d1, { down: true, times: 1 });
    const r = await b.w.call('POST', `/api/rooms/${b.room}/owner`, { key: b.key, member: profile('mikko').id });
    expect(r.status).toBe(200);
    expect(await b.w.index.ownedBy(b.mikko.id)).toBe(1);
    expect(await b.w.index.ownedBy(b.ville.id)).toBe(0);
  });

  test('while an account is deleted: trying again hands its room over properly', async () => {
    const b = await band();
    const d1 = failing(b.w);
    d1.down = true;
    await expect(roomHooks(b.w.index, b.w.internal).deleting(b.ville.id)).rejects.toThrow('D1 is down');
    d1.down = false;
    await roomHooks(b.w.index, b.w.internal).deleting(b.ville.id);
    expect(await b.w.index.ownedBy(b.mikko.id)).toBe(1);
    expect(await b.w.index.roomsOf(b.ville.id)).toEqual([]);
  });

  test('while a room is deleted: the next call about it takes it off the owner’s quota and lists', async () => {
    const b = await band();
    await b.w.index.setBytes(b.room, 5000);
    const d1 = failing(b.w);
    d1.down = true;
    await b.w.call('DELETE', `/api/rooms/${b.room}`, { key: b.key }).catch(() => null);
    d1.down = false;
    expect(b.r.room.exists).toBe(false);
    // The app tries again, or a bandmate opens it.
    expect((await b.w.call('DELETE', `/api/rooms/${b.room}`, { key: b.key })).status).toBe(404);
    expect(await b.w.index.owned(b.ville.id)).toEqual([]);
    expect(await b.w.index.roomsOf(b.mikko.id)).toEqual([]);
  });
});

describe('one of an account’s rooms fails', () => {
  test('sign out everywhere still reaches the others, and says it failed', async () => {
    const b = await band();
    const second = (await b.w.share(b.ville.token)).body as { room: string; key: string };
    const bad = [b.room, second.room].sort()[0]!;
    const hooks = roomHooks(b.w.index, async (room, what, account) => {
      if (room === bad) throw new Error('room is down');
      return b.w.internal(room, what, account);
    });
    await expect(hooks.signedOutEverywhere(b.ville.id)).rejects.toThrow('room is down');
    const other = bad === b.room ? second : { room: b.room, key: b.key };
    expect(await b.w.roomFor(other.room).room.member(other.key)).toBeNull();
  });
});

describe('the Worker', () => {
  void mock.module('cloudflare:workers', () => ({
    waitUntil: () => {},
    DurableObject: class {
      constructor(
        readonly ctx: unknown,
        readonly env: unknown,
      ) {}
    },
  }));
  type Env = import('../src/worker.ts').Env;
  const load = async () => (await import('../src/worker.ts')).default;
  const bucket = (fail = false) => {
    const puts: string[] = [];
    const go = async () => {
      if (fail) throw new Error('R2 is down');
    };
    return {
      puts,
      put: async (k: string) => (await go(), void puts.push(k)),
      list: async () => (await go(), { objects: [], truncated: false }),
      delete: go,
      get: async () => (await go(), null),
      head: async () => (await go(), null),
    };
  };

  test('a daily clean-up that fails doesn’t stop the accounts backup', async () => {
    const worker = await load();
    const ACCOUNTS = fakeD1();
    const BACKUPS = bucket();
    const env = { ACCOUNTS, BACKUPS, TAKES: bucket(true), DEV: '1' } as unknown as Env;
    const at = Date.now();
    await worker.scheduled({ scheduledTime: at } as ScheduledController, env);
    // A song deleted long ago whose bytes can't be removed today.
    ACCOUNTS.raw.run(
      "INSERT INTO backup_songs (account, id, title, format, file_name, hash, bytes, updated, deleted) VALUES ('a', 's', 't', 'json', 'f', 'h', 1, 1, 1)",
    );
    BACKUPS.puts.length = 0;
    await worker.scheduled({ scheduledTime: at } as ScheduledController, env).catch(() => {});
    expect(BACKUPS.puts).toHaveLength(1);
  });

  test('an account isn’t deleted while one of its rooms couldn’t be told', async () => {
    const worker = await load();
    const { Accounts } = await import('../src/accounts/accounts.ts');
    const { RoomIndex } = await import('../src/accounts/rooms.ts');
    const { d1 } = await import('../src/accounts/db.ts');
    const ACCOUNTS = fakeD1();
    const db = d1(ACCOUNTS);
    const room = 'a'.repeat(64);
    let status = 500;
    const ROOMS = {
      idFromString: (s: string) => s,
      get: () => ({ fetch: async () => Response.json(status === 200 ? { ok: true, member: 'm', deleted: true } : {}, { status }) }),
    };
    const token = 'support-token-of-at-least-32-characters';
    const env = { ACCOUNTS, ROOMS, ADMIN_TOKEN: token, DEV: '1' } as unknown as Env;
    await new Accounts({ db, mailer: null, signer: { kid: 'x' } as never, ipSalt: 's' }).byEmail('a@example.com');
    await db.run("INSERT INTO accounts (id, email, created) VALUES ('abcdefghijklmnop', 'a@example.com', 1)");
    await new RoomIndex(db).created(room, 'abcdefghijklmnop', 'm');
    const remove = () =>
      worker.fetch(
        new Request('https://x/api/admin/delete', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({ email: 'a@example.com', confirm: 'a@example.com' }),
        }),
        env,
      );
    expect((await remove()).status).toBe(500);
    expect(await db.all('SELECT id FROM accounts')).toHaveLength(1);
    expect(await db.all('SELECT room FROM room_members')).toHaveLength(1);
    status = 200;
    expect((await remove()).status).toBe(200);
    expect(await db.all('SELECT id FROM accounts')).toHaveLength(0);
    expect(await db.all('SELECT id FROM rooms')).toHaveLength(0);
  });
});

describe('a long history', () => {
  test('is never read into memory whole', async () => {
    const b = await band();
    const key = Object.keys(songKeys()).find((k) => k === 'meta/title')!;
    const n = 30;
    for (let i = 0; i < n; i++) {
      const ops = Array.from({ length: 200 }, (_, j) => ({ k: key, v: `${i}-${j}`.padEnd(100, 'x') }));
      expect(b.r.room.order(b.owner, LIVE_PROTOCOL, 'song1', { id: `b${i}`, ops }).ok).toBe(true);
    }
    const whole = Number(b.r.sql.exec('SELECT SUM(length(ops)) AS n FROM log')[0]!.n);
    const exec = b.r.sql.exec;
    let most = 0;
    b.r.sql.exec = (q, ...v) => {
      const rows = exec(q, ...v);
      if (/FROM log/.test(q)) most = Math.max(most, JSON.stringify(rows).length);
      return rows;
    };
    // Far behind in bytes, not in batches: the song itself is smaller than what was done to it.
    const out = b.r.room.catchUp('song1', 1);
    expect(out.map((m) => m.t)).toEqual(['snapshot']);
    // A little behind: the batches, as before.
    expect(b.r.room.catchUp('song1', n - 1).map((m) => m.t)).toEqual(['batch']);
    expect(b.r.room.keysAt('song1', 0)[key]).toEqual(songKeys()[key]!);
    expect(most).toBeLessThan(whole / 5);
  });
});
