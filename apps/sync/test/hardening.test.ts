// D4 quotas, D5 pruning and backups, D8 GDPR export: on bun:sqlite, as the other room tests.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import type { Member, ServerMsg } from '@fretline/song-core/live';
import { BACKED_UP, dumpAccounts } from '../src/accounts/backup.ts';
import { indexRestored, roomHooks } from '../src/accounts/rooms.ts';
import {
  dumpRoom,
  dumpText,
  fingerprint,
  listSnapshots,
  readSnapshot,
  restoreFrom,
  restoreRoom,
  snapshotIfDue,
  writeSnapshot,
  type BackupStore,
} from '../src/backup.ts';
import { configFrom, sizeText } from '../src/config.ts';
import { Hub } from '../src/hub.ts';
import { Notes } from '../src/notes.ts';
import { RoomApi } from '../src/room-api.ts';
import { LIMITS, Room, ROOM_FULL, type Sql } from '../src/room.ts';
import { removeSong, signOutAll, songsIn } from '../scripts/room-edit.ts';
import { blobKey, Takes } from '../src/takes.ts';
import { DAY, MemBlobs, profile, roomSql, songKeys, world } from './rooms-world.ts';

const meta = { track: 'gtr', name: 'Take', startMs: 0, offsetMs: 0, durationMs: 3000 };
const wav = (n: number) => '\x07'.repeat(n);
/** A valid edit: the title or the tempo. */
const op = (n: number) => (n % 2 ? { k: 'meta/title', v: `Take ${n}` } : { k: 'song/tempo', v: 60 + (n % 100) });

/** Upload a take through the Worker's gate, as the app does. */
const putTake = (w: Awaited<ReturnType<typeof world>>, room: string, key: string, take: string, bytes: number, extra = {}) =>
  w.call('PUT', `/api/rooms/${room}/takes/song1/${take}`, undefined, {
    headers: { Authorization: `Bearer ${key}`, 'X-Take': JSON.stringify(meta), 'Content-Length': String(bytes), ...extra },
  });

async function putTakeBody(w: Awaited<ReturnType<typeof world>>, room: string, key: string, take: string, bytes: number, extra = {}) {
  const res = await w.handle(
    new Request(`http://x/api/rooms/${room}/takes/song1/${take}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${key}`, 'X-Take': JSON.stringify(meta), 'Content-Length': String(bytes), ...extra },
      body: wav(bytes),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

describe('config', () => {
  test('defaults, overrides and ceilings', () => {
    const d = configFrom();
    expect(d).toEqual({ takesQuotaBytes: 10e9, membersPerRoom: 16, roomsPerOwner: 100, historyMs: 90 * DAY });
    const c = configFrom({ TAKES_QUOTA_GB: '25', MEMBERS_PER_ROOM: '99', ROOMS_PER_OWNER: 'x', HISTORY_DAYS: '30' });
    expect(c).toEqual({ takesQuotaBytes: 25e9, membersPerRoom: 32, roomsPerOwner: 100, historyMs: 30 * DAY });
    expect(sizeText(10e9)).toBe('10 GB');
    expect(sizeText(2.5e9)).toBe('2.5 GB');
    expect(sizeText(500e6)).toBe('500 MB');
    expect(sizeText(1000)).toBe('1 kB');
  });
});

describe('quotas (D4)', () => {
  test('a band’s quota covers all the rooms its owner owns', async () => {
    const w = await world({ TAKES_QUOTA_GB: '0.000001' }); // 1000 bytes
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    const b = (await w.share(v.token)).body;
    expect((await putTakeBody(w, a.room, a.key, 't1', 600)).status).toBe(200);
    expect((await w.index.bandQuota(b.room, 1000))?.used).toBe(600);
    // The other room has 400 bytes left of the band's 1000.
    const over = await putTakeBody(w, b.room, b.key, 't2', 600);
    expect(over.status).toBe(507);
    expect(over.body.error).toBe('Your band has used its 1 kB for recordings. Delete some old takes to share new ones.');
    expect((await putTakeBody(w, b.room, b.key, 't2', 400)).status).toBe(200);

    const usage = await w.call('POST', `/api/rooms/${b.room}/usage`, { key: b.key });
    expect(usage.body).toMatchObject({ scope: 'band', limit: 1000, used: 1000, takes: { count: 1, bytes: 400 } });

    // Deleting a take frees room for the whole band.
    expect((await w.call('DELETE', `/api/rooms/${a.room}/takes/song1/t1`, { key: a.key })).status).toBe(200);
    expect((await w.call('POST', `/api/rooms/${b.room}/usage`, { key: b.key })).body.used).toBe(400);
    expect((await putTakeBody(w, b.room, b.key, 't3', 600)).status).toBe(200);
  });

  test('a band can be given its own quota, and a client cannot raise its own', async () => {
    const w = await world({ TAKES_QUOTA_GB: '0.000001' });
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    const spoof = { 'X-Takes-Quota': '1000000000', 'X-Takes-Room-Max': '1000000000' };
    expect((await putTakeBody(w, a.room, a.key, 't1', 1500, spoof)).status).toBe(507);
    await w.store.run('INSERT INTO quotas (account, takes_bytes) VALUES (?, ?)', v.id, 2000);
    expect((await putTakeBody(w, a.room, a.key, 't1', 1500)).status).toBe(200);
    expect((await w.call('POST', `/api/rooms/${a.room}/usage`, { key: a.key })).body).toMatchObject({ limit: 2000, used: 1500 });
  });

  test('a room with no owner account has its own quota', async () => {
    const sql = roomSql();
    const room = new Room(sql);
    const takes = new Takes(sql, 'r1', new MemBlobs(), undefined, 2000);
    const me = (await room.member(await room.create(profile('ville'))))!;
    room.addSong(me, 'song1', songKeys());
    await takes.add(me, 'song1', 't1', meta, new Uint8Array(1500), 1500);
    await expect(takes.add(me, 'song1', 't2', meta, new Uint8Array(600), 600)).rejects.toThrow('used its 2 kB');
    const hub = new Hub(room, () => []);
    const api = new RoomApi(room, hub, takes, new Notes(sql));
    expect(api.usage(null)).toMatchObject({ scope: 'room', limit: 2000, used: 1500 });
  });

  test('people per room and rooms per owner follow the server’s settings', async () => {
    const w = await world({ MEMBERS_PER_ROOM: '2', ROOMS_PER_OWNER: '1' });
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    const second = await w.share(v.token);
    expect(second.status).toBe(403);
    expect(second.body.error).toContain('the most one account can');
    const b = await w.signIn('band@example.com');
    const c = await w.signIn('cello@example.com');
    expect((await w.join(a.room, a.invite.token, b.token, 'band')).status).toBe(200);
    const full = await w.join(a.room, a.invite.token, c.token, 'cello', '9.9.9.9');
    expect(full.status).toBe(403);
    expect(full.body.error).toContain('shared with 2 people already');
  });

  test('take uploads and old versions are rate limited per room', async () => {
    const w = await world();
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    for (let i = 0; i < 300; i++) await w.accounts.bump(`takes:${a.room}`, DAY);
    expect((await putTake(w, a.room, a.key, 'tx', 100)).status).toBe(429);
    for (let i = 0; i < 300; i++) await w.accounts.bump(`versions:${a.room}`, 3600_000);
    expect((await w.call('POST', `/api/rooms/${a.room}/history/song1/0`, { key: a.key })).status).toBe(429);
    expect((await w.call('POST', `/api/rooms/${a.room}/history/song1`, { key: a.key })).status).toBe(200);
  });

  test('a removed member can’t use up the room’s limits', async () => {
    const w = await world();
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    const m = await w.signIn('mikko@example.com');
    const gone = (await w.join(a.room, a.invite.token, m.token, 'mikko')).body;
    const url = `/api/rooms/${a.room}`;
    expect((await w.call('DELETE', `${url}/members/${gone.member.id}`, { key: a.key })).status).toBe(200);
    // One after another, and more at once than the limits allow.
    for (let i = 0; i < 40; i++) expect((await w.call('POST', `${url}/invites`, { key: gone.key })).status).toBe(401);
    await Promise.all(Array.from({ length: 400 }, () => w.call('POST', `${url}/invites`, { key: gone.key })));
    await Promise.all(Array.from({ length: 700 }, (_, i) => putTake(w, a.room, gone.key, `x${i}`, 10)));
    await Promise.all(Array.from({ length: 700 }, () => w.call('POST', `${url}/history/song1/0`, { key: gone.key })));

    // Refused before the key is even looked at: a song that isn't there, a body that isn't JSON.
    for (let i = 0; i < 310; i++) {
      expect((await w.call('PUT', `${url}/takes/nosong/t1`, undefined, { headers: { Authorization: 'Bearer x' } })).status).toBe(404);
      const bad = (path: string) => w.handle(new Request(`http://x${url}${path}`, { method: 'POST', body: '{' }));
      expect((await bad('/invites')).status).toBe(400);
      expect((await bad('/history/song1/0')).status).toBe(400);
    }

    expect((await w.call('POST', `${url}/invites`, { key: a.key })).status).toBe(200);
    expect((await putTakeBody(w, a.room, a.key, 't1', 100)).status).toBe(200);
    expect((await w.call('POST', `${url}/history/song1/0`, { key: a.key })).status).toBe(200);
    // A member's own calls still count.
    const n = Number((await w.store.all('SELECT n FROM rate WHERE k = ?', `invites:${a.room}`))[0]!.n);
    expect(n).toBe(1);
  });
});

// ── Pruning ────────────────────────────────────────────────────────────────────────────────

async function editedRoom(historyDays = 10) {
  let now = 1_800_000_000_000;
  const sql = roomSql();
  const room = new Room(sql, () => now, { historyMs: historyDays * DAY });
  const me = (await room.member(await room.create(profile('ville'))))!;
  const initial = songKeys();
  room.addSong(me, 'song1', initial);
  let n = 0;
  const edit = () => {
    n++;
    const r = room.order(me, 1, 'song1', { id: `b${n}`, ops: [op(n)] });
    if (!r.ok) throw new Error(JSON.stringify(r.msg));
  };
  return { sql, room, me, edit, initial, tick: (ms: number) => (now += ms) };
}

describe('pruning the edit log (D5)', () => {
  test('drops old batches but keeps the latest ones, the song and recent versions', async () => {
    const { sql, room, edit, tick } = await editedRoom();
    const total = LIMITS.keepBatches + 10;
    for (let i = 0; i < total; i++) edit();
    tick(11 * DAY);
    for (let i = 0; i < 5; i++) edit();
    const seq = room.seqOf('song1')!;
    const before = room.catchUp('song1', 0);
    const at20 = room.keysAt('song1', 20);
    const bytes = Number(sql.exec('SELECT logBytes FROM songs')[0]!.logBytes);

    const out = room.prune();
    // Old enough: the first `total` batches. Kept anyway: the latest keepBatches.
    const floor = seq - LIMITS.keepBatches;
    expect(out.batches).toBe(floor);
    expect(room.floorOf('song1')).toBe(floor);
    expect(Number(sql.exec('SELECT COUNT(*) AS n FROM log')[0]!.n)).toBe(LIMITS.keepBatches);
    expect(Number(sql.exec('SELECT logBytes FROM songs')[0]!.logBytes)).toBe(bytes - out.bytes);
    // The song itself is untouched.
    expect(room.catchUp('song1', 0)).toEqual(before);
    // Versions from the floor on still show; older ones say why they can't.
    expect(room.keysAt('song1', 20)).toEqual(at20);
    expect(() => room.keysAt('song1', floor - 1)).toThrow('older than the history kept (10 days)');
    // A client behind the floor gets a snapshot, one after it the batches it missed.
    expect(room.catchUp('song1', floor - 1).map((m: ServerMsg) => m.t)).toEqual(['snapshot']);
    expect(room.catchUp('song1', seq - 3).map((m: ServerMsg) => m.t)).toEqual(['batch', 'batch', 'batch']);
    // Nothing more to do the next day.
    expect(room.prune()).toEqual({ batches: 0, bytes: 0 });
    // History lists what is left.
    expect(room.history('song1', 60_000).at(-1)!.from).toBe(floor + 1);
  });

  test('keeps everything inside the window, however long', async () => {
    const { room, edit, tick } = await editedRoom();
    for (let i = 0; i < LIMITS.keepBatches + 50; i++) edit();
    tick(9 * DAY);
    expect(room.prune()).toEqual({ batches: 0, bytes: 0 });
    expect(room.floorOf('song1')).toBe(0);
  });

  test('keeps the latest batches of an old, quiet song', async () => {
    const { room, edit, tick, initial } = await editedRoom();
    for (let i = 0; i < 30; i++) edit();
    tick(400 * DAY);
    expect(room.prune().batches).toBe(0);
    expect(room.keysAt('song1', 0)).toEqual(initial);
  });

  test('a pruned song still takes new edits and a full log has room again', async () => {
    const { room, sql, edit, tick } = await editedRoom(1);
    for (let i = 0; i < LIMITS.keepBatches + 100; i++) edit();
    tick(2 * DAY);
    room.prune();
    edit();
    expect(room.seqOf('song1')).toBe(LIMITS.keepBatches + 101);
    const logBytes = Number(sql.exec('SELECT logBytes FROM songs')[0]!.logBytes);
    const real = Number(sql.exec('SELECT SUM(length(CAST(ops AS BLOB)) + length(CAST(prev AS BLOB))) AS n FROM log')[0]!.n);
    expect(logBytes).toBe(real);
  });
});

describe('the room’s own storage', () => {
  test('songs and history stop at the room’s limit, and removing a song makes room', async () => {
    const { room, sql, edit, initial } = await editedRoom();
    const owner = room.members()[0]!;
    room.addSong(owner, 'song2', initial);
    // As if the other song's history had filled the room.
    const fill = LIMITS.roomBytes - room.dataBytes() - 10;
    sql.exec("UPDATE songs SET logBytes = ? WHERE id = 'song2'", fill);
    const seq = room.seqOf('song1');
    expect(() => edit()).toThrow(ROOM_FULL);
    expect(room.seqOf('song1')).toBe(seq);
    expect(() => room.addSong(owner, 'song3', initial)).toThrow(ROOM_FULL);
    room.removeSong(owner, 'song2');
    edit();
    expect(room.seqOf('song1')).toBe(seq! + 1);
  });

  test('sizes count bytes as stored, not characters', async () => {
    const { room, sql } = await editedRoom();
    const owner = room.members()[0]!;
    room.addSong(owner, 'song2', { 'meta/title': 'ää' });
    expect(Number(sql.exec("SELECT bytes FROM songs WHERE id = 'song2'")[0]!.bytes)).toBe('meta/title'.length + 6);
  });
});

// ── Backups and restore ────────────────────────────────────────────────────────────────────

class MemStore implements BackupStore {
  data = new Map<string, string>();
  async put(k: string, t: string) {
    this.data.set(k, t);
  }
  async get(k: string) {
    return this.data.get(k) ?? null;
  }
  async stream(k: string) {
    const t = this.data.get(k);
    return t === undefined ? null : new Blob([t]).stream();
  }
  async list(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}

/** A room with a bit of everything: members, devices, an invite, edits, takes, notes. */
async function fullRoom(id = 'a'.repeat(64)) {
  const sql = roomSql();
  const blobs = new MemBlobs();
  const room = new Room(sql);
  const takes = new Takes(sql, () => room.blobRoom ?? id, blobs);
  const notes = new Notes(sql);
  const ownerKey = await room.create(profile('ville'), 'acct-ville');
  const owner = (await room.member(ownerKey))!;
  room.addSong(owner, 'song1', songKeys());
  room.addSong(owner, 'song2', songKeys());
  const inv = await room.invite(owner);
  const band = await room.join(inv.token, profile('band'), 'acct-band');
  for (let i = 1; i <= 25; i++) room.order(i % 2 ? owner : band.member, 1, i % 3 ? 'song1' : 'song2', { id: `b${i}`, ops: [op(i)] });
  await takes.add(band.member, 'song1', 't1', meta, new Uint8Array(500).fill(3), 500);
  notes.write(band.member, 'song1', { id: 'n1', bar: 'b1', text: 'Watch the bend' });
  await room.invite(owner, { role: 'viewer' });
  return { id, sql, room, takes, notes, blobs, ownerKey, owner, band };
}

function snapshotOf(room: Room, takes: Takes, notes: Notes) {
  return {
    members: room.members(),
    songs: room.songs(),
    song1: room.catchUp('song1', 0),
    song2: room.catchUp('song2', 0),
    v10: room.keysAt('song1', 10),
    history: room.history('song1'),
    takes: takes.list('song1'),
    notes: notes.list('song1'),
  };
}

describe('room backup and restore (D5)', () => {
  test('a dump restores into an empty room: same songs, history, people, takes, and device keys work', async () => {
    const src = await fullRoom();
    const text = dumpText(src.sql, src.id, 1);
    const sql = roomSql();
    const room = new Room(sql);
    const r = restoreRoom(sql, text);
    expect(r.from).toBe(src.id);
    expect(r.members.map((m) => m.account).sort()).toEqual(['acct-band', 'acct-ville']);
    const takes = new Takes(sql, () => room.blobRoom ?? 'b'.repeat(64), src.blobs);
    const notes = new Notes(sql);
    expect(snapshotOf(room, takes, notes)).toEqual(snapshotOf(src.room, src.takes, src.notes));
    expect((await room.member(src.ownerKey))?.id).toBe(src.owner.id);
    expect((await room.member(src.band.key))?.id).toBe(src.band.member.id);
    // Audio is still found under the room it was recorded in.
    expect(room.blobRoom).toBe(src.id);
    expect((await takes.audio('song1', 't1')).bytes).toBe(500);
    expect(src.blobs.data.has(blobKey(src.id, 'song1', 't1'))).toBe(true);
    // And the restored room carries on.
    expect(room.order(src.owner as Member, 1, 'song1', { id: 'after', ops: [op(99)] }).ok).toBe(true);
    expect(dumpText(sql, 'x', 1)).not.toBe(text);
  });

  test('refuses a cut-off dump, a dump with unknown columns, and a room that is not empty', async () => {
    const src = await fullRoom();
    const text = dumpText(src.sql, src.id, 1);
    const lines = text.trim().split('\n');
    const empty = () => {
      const sql = roomSql();
      new Room(sql);
      return sql;
    };
    expect(() => restoreRoom(empty(), lines.slice(0, -1).join('\n'))).toThrow('cut off');
    expect(() => restoreRoom(empty(), [...lines.slice(0, 3), ...lines.slice(4)].join('\n'))).toThrow('incomplete');
    const evil = lines.map((l) =>
      l.startsWith('{"t":"members"') ? l.replace('{"t":"members","r":{', '{"t":"members","r":{"x; DROP TABLE log":1,') : l,
    );
    expect(() => restoreRoom(empty(), evil.join('\n'))).toThrow('Unknown column');
    expect(() => restoreRoom(empty(), text.replace('"t":"notes"', '"t":"sqlite_master"'))).toThrow('Unknown table');
    expect(() => restoreRoom(src.sql, text)).toThrow('not empty');
    // A failed restore leaves the room as it was.
    const sql = empty();
    expect(() => restoreRoom(sql, lines.slice(0, -1).join('\n'))).toThrow();
    expect(sql.exec('SELECT COUNT(*) AS n FROM members')[0]!.n).toBe(0);
    // `replace` swaps a room's contents for the backup's.
    src.room.order(src.owner, 1, 'song1', { id: 'later', ops: [op(1234)] });
    restoreRoom(src.sql, text, true);
    expect(src.room.seqOf('song1')).toBe(JSON.parse(lines.find((l) => l.includes('"t":"songs"') && l.includes('song1'))!).r.seq);
  });

  test('one song can be taken out of a room, and everyone signed out of it (scripts/room-edit.ts)', async () => {
    const src = await fullRoom();
    const text = dumpText(src.sql, src.id, 1);
    expect(songsIn(text).map((s) => s.id)).toEqual(['song1', 'song2']);
    expect(songsIn(text).every((s) => s.title)).toBe(true);

    restoreRoom(src.sql, removeSong(text, 'song1'), true);
    expect(src.room.songs().map((s) => s.id)).toEqual(['song2']);
    for (const t of ['state', 'log', 'takes', 'notes']) expect(src.sql.exec(`SELECT 1 FROM ${t} WHERE song = 'song1'`)).toEqual([]);
    expect((await src.room.member(src.ownerKey))?.id).toBe(src.owner.id);
    expect(() => removeSong(text, 'nope')).toThrow('No song nope');
    expect(() => removeSong(text.trim().split('\n').slice(0, -1).join('\n'), 'song1')).toThrow('Not a complete');

    restoreRoom(src.sql, signOutAll(text), true);
    expect(await src.room.member(src.ownerKey).catch(() => null)).toBeNull();
    expect(src.sql.exec('SELECT 1 FROM invites')).toEqual([]);
    expect(src.room.songs()).toHaveLength(2);
    expect(src.room.members()).toHaveLength(2);
  });

  test('snapshots go to the store in parts with a manifest, and read back', async () => {
    const src = await fullRoom();
    const store = new MemStore();
    const dir = await writeSnapshot(src.sql, src.id, Date.UTC(2026, 11, 21, 3, 17), store);
    expect(dir).toBe(`rooms/${src.id}/2026-12-21T03-17-00-000Z/`);
    expect(store.data.has(`${dir}manifest.json`)).toBe(true);
    await writeSnapshot(src.sql, src.id, Date.UTC(2026, 11, 22), store);
    // An unfinished snapshot (no manifest) is never offered.
    await store.put(`rooms/${src.id}/2026-12-23T00-00-00-000Z/part-0000.ndjson`, 'x');
    const list = await listSnapshots(store, src.id);
    expect(list).toEqual([`rooms/${src.id}/2026-12-22T00-00-00-000Z/`, dir]);
    const sql = roomSql();
    const room = new Room(sql);
    await restoreFrom(sql, readSnapshot(store, list[1]!));
    expect(room.catchUp('song1', 0)).toEqual(src.room.catchUp('song1', 0));
  });

  /** `src` with `mb` MB of history on song1, 100 kB a version. */
  function longHistory(src: Awaited<ReturnType<typeof fullRoom>>, mb: number): number {
    const from = src.room.seqOf('song1')!;
    const to = from + mb * 10;
    const big = 'ä'.repeat(50_000);
    const ops = JSON.stringify([{ k: 'meta/title', v: big }]);
    const prev = JSON.stringify([['meta/title', JSON.stringify(big)]]);
    src.sql.tx(() => {
      for (let seq = from + 1; seq <= to; seq++)
        src.sql.exec(
          'INSERT INTO log (song, seq, id, author, at, ops, prev) VALUES (?, ?, ?, ?, ?, ?, ?)',
          'song1',
          seq,
          `long${seq}`,
          JSON.stringify({ user: src.owner.id }),
          seq,
          ops,
          prev,
        );
      src.sql.exec("UPDATE songs SET seq = ?, logBytes = logBytes + ? WHERE id = 'song1'", to, (to - from) * (ops.length + prev.length));
    });
    return to;
  }

  /** The most text one query gave back. */
  function watched(sql: Sql) {
    const most = { chars: 0 };
    const exec: Sql['exec'] = (q, ...b) => {
      const rows = sql.exec(q, ...b);
      let n = 0;
      for (const r of rows) for (const v of Object.values(r)) if (typeof v === 'string') n += v.length;
      most.chars = Math.max(most.chars, n);
      return rows;
    };
    return { most, sql: { exec, tx: sql.tx } as Sql };
  }

  test('a long history is copied and restored a few megabytes at a time', async () => {
    const src = await fullRoom();
    longHistory(src, 40);
    const store = new MemStore();
    const from = watched(src.sql);
    const dir = await writeSnapshot(from.sql, src.id, 1, store);
    // A Durable Object has 128 MB for everything, and a song's history can be 300 MB.
    expect(from.most.chars).toBeLessThan(4e6);
    const parts = [...store.data.values()].map((t) => t.length);
    expect(Math.max(...parts)).toBeLessThan(12e6);
    expect(parts.length).toBeGreaterThan(4);

    const to = roomSql();
    const room = new Room(to);
    let waiting = 0;
    let most = 0;
    const counted: Sql = {
      exec: (q, ...b) => {
        if (q.startsWith('INSERT INTO')) for (const v of b) waiting += String(v).length;
        return to.exec(q, ...b);
      },
      tx: (fn) => {
        waiting = 0;
        const r = to.tx(fn);
        most = Math.max(most, waiting);
        return r;
      },
    };
    await restoreFrom(counted, readSnapshot(store, dir));
    expect(most).toBeLessThan(4e6);
    const all = 'SELECT * FROM log ORDER BY song, seq';
    expect(Bun.hash(JSON.stringify(to.exec(all)))).toBe(Bun.hash(JSON.stringify(src.sql.exec(all))));
    expect(room.songs()).toEqual(src.room.songs());
  }, 30_000);

  test('a snapshot from before histories were split restores', async () => {
    const src = await fullRoom();
    longHistory(src, 10);
    // What the server wrote then: a song's row, keys and whole history in one part, however large.
    const l = (t: string, q: string, ...b: string[]) => src.sql.exec(q, ...b).map((r) => JSON.stringify({ t, r }));
    const first = [
      JSON.stringify({ fretline: 'room-backup', version: 1, room: src.id, exported: 1 }),
      ...['meta', 'members', 'devices', 'invites', 'takes', 'notes'].flatMap((t) => l(t, `SELECT * FROM ${t}`)),
    ];
    const songs = src.room
      .songs()
      .flatMap((s) => [
        ...l('songs', 'SELECT * FROM songs WHERE id = ?', s.id),
        ...l('state', 'SELECT * FROM state WHERE song = ? ORDER BY k', s.id),
        ...l('log', 'SELECT * FROM log WHERE song = ? ORDER BY seq', s.id),
      ]);
    const end = JSON.stringify({ end: true, rows: first.length - 1 + songs.length });
    const store = new MemStore();
    const dir = `rooms/${src.id}/2026-12-01T00-00-00-000Z/`;
    await store.put(`${dir}part-0000.ndjson`, [...first, ...songs].join('\n') + '\n');
    await store.put(`${dir}part-0001.ndjson`, end + '\n');
    await store.put(
      `${dir}manifest.json`,
      JSON.stringify({ room: src.id, exported: 1, parts: [`${dir}part-0000.ndjson`, `${dir}part-0001.ndjson`] }),
    );
    const sql = roomSql();
    const room = new Room(sql);
    await restoreFrom(sql, readSnapshot(store, dir));
    const takes = new Takes(sql, () => room.blobRoom ?? 'b'.repeat(64), src.blobs);
    expect(snapshotOf(room, takes, new Notes(sql))).toEqual(snapshotOf(src.room, src.takes, src.notes));
    expect(room.order(src.owner, 1, 'song1', { id: 'after', ops: [op(99)] }).ok).toBe(true);
  }, 30_000);

  test('a restore that fails late, or stops half way, changes nothing and can be tried again', async () => {
    const src = await fullRoom();
    longHistory(src, 10);
    const store = new MemStore();
    const dir = await writeSnapshot(src.sql, src.id, 1, store);
    const last = [...store.data.keys()]
      .filter((k) => k.includes('/part-'))
      .sort()
      .at(-1)!;
    const whole = store.data.get(last)!;

    const other = await fullRoom('c'.repeat(64));
    other.room.order(other.owner, 1, 'song1', { id: 'mine', ops: [op(41)] });
    const schema = () => other.sql.exec('SELECT type, name, tbl_name FROM sqlite_master ORDER BY type, name');
    const before = { print: fingerprint(other.sql), schema: schema(), room: snapshotOf(other.room, other.takes, other.notes) };
    const same = () => {
      expect(fingerprint(other.sql)).toBe(before.print);
      expect(schema()).toEqual(before.schema);
      expect(snapshotOf(other.room, other.takes, other.notes)).toEqual(before.room);
    };
    store.data.set(last, whole.trim().split('\n').slice(0, -1).join('\n'));
    await expect(restoreFrom(other.sql, readSnapshot(store, dir), true)).rejects.toThrow('cut off');
    same();
    store.data.delete(last);
    await expect(restoreFrom(other.sql, readSnapshot(store, dir), true)).rejects.toThrow('missing');
    same();

    // The server stopped in the middle: what it had read is left over, beside the room.
    const stuck = (async function* () {
      yield* readSnapshot(store, dir);
    })();
    store.stream = () => new Promise(() => {});
    void restoreFrom(other.sql, stuck, true);
    await Bun.sleep(5);
    expect(fingerprint(other.sql)).toBe(before.print);
    delete (store as { stream?: unknown }).stream;

    store.data.set(last, whole);
    await restoreFrom(other.sql, readSnapshot(store, dir), true);
    expect(schema()).toEqual(before.schema);
    expect(other.room.catchUp('song1', 0)).toEqual(src.room.catchUp('song1', 0));
  }, 30_000);

  test('edits during a copy are left for the next one; a song removed during it stops the copy', async () => {
    const src = await fullRoom();
    longHistory(src, 10);
    const seq = src.room.seqOf('song1')!;
    const chunks = dumpRoom(src.sql, src.id, 1);
    const lines: string[] = [];
    let n = 0;
    for (const c of chunks) {
      lines.push(...c);
      const r = src.room.order(src.owner, 1, 'song1', { id: `during${n}`, ops: [op(n++)] });
      expect(r.ok).toBe(true);
    }
    const sql = roomSql();
    const room = new Room(sql);
    restoreRoom(sql, lines.join('\n'));
    // The song as it was when its row was read, with exactly the history up to there.
    const at = room.seqOf('song1')!;
    expect(at).toBeGreaterThan(seq);
    expect(at).toBeLessThan(src.room.seqOf('song1')!);
    expect(sql.exec("SELECT MAX(seq) AS n FROM log WHERE song = 'song1'")[0]!.n).toBe(at);
    expect(room.keysAt('song1', at)).toEqual(src.room.keysAt('song1', at));

    const store = new MemStore();
    const put = store.put.bind(store);
    store.put = async (k, t) => {
      if (k.endsWith('part-0000.ndjson')) src.room.removeSong(src.owner, 'song1');
      await put(k, t);
    };
    await expect(writeSnapshot(src.sql, src.id, 2, store)).rejects.toThrow('Try again');
    expect(await listSnapshots(store, src.id)).toEqual([]);
  }, 30_000);

  test('takes whose audio is gone are unlisted after a restore', async () => {
    const src = await fullRoom();
    const text = dumpText(src.sql, src.id, 1);
    src.blobs.data.clear();
    const sql = roomSql();
    const room = new Room(sql);
    const takes = new Takes(sql, () => room.blobRoom ?? 'b'.repeat(64), src.blobs);
    const api = new RoomApi(room, new Hub(room, () => []), takes, new Notes(sql), undefined, null, { sql, store: null });
    const res = await api.handle(new Request('https://room/internal/admin/import', { method: 'POST', body: text }));
    expect(((await res.json()) as { missingAudio: unknown[] }).missingAudio).toEqual([{ song: 'song1', id: 't1', name: 'Take' }]);
    expect(takes.list('song1')).toEqual([]);
    expect(res.headers.get('X-Room-Bytes')).toBe('0');
  });

  test('a room restored under a new id replaces the old one in the accounts index', async () => {
    const w = await world();
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    expect((await putTakeBody(w, a.room, a.key, 't1', 300)).status).toBe(200);
    const text = dumpText(w.roomFor(a.room).sql, a.room, 1);
    const fresh = 'f'.repeat(64);
    const r = w.roomFor(fresh);
    const res = await r.api.handle(
      new Request('https://room/internal/admin/import', { method: 'POST', body: text, headers: { 'X-Room': fresh } }),
    );
    await indexRestored(w.index, fresh, (await res.json()) as never, Number(res.headers.get('X-Room-Bytes')));
    expect(await w.index.roomsOf(v.id)).toEqual([{ room: fresh, member: profile('ville').id, role: 'owner' }]);
    expect(await w.index.owned(v.id)).toMatchObject([{ room: fresh, bytes: 300 }]);
    expect(await w.index.writable(fresh)).toBe(true);
    // The old device key works in the restored room, through the gate.
    expect((await w.call('POST', `/api/rooms/${fresh}/usage`, { key: a.key })).body).toMatchObject({ scope: 'band', used: 300 });
  });

  test('the fingerprint changes with edits, people, takes and notes, not with nothing', async () => {
    const src = await fullRoom();
    const a = fingerprint(src.sql);
    expect(fingerprint(src.sql)).toBe(a);
    src.room.order(src.owner, 1, 'song1', { id: 'fp1', ops: [op(5)] });
    const b = fingerprint(src.sql);
    expect(b).not.toBe(a);
    src.notes.write(src.owner, 'song1', { id: 'n2', bar: 'b1', text: 'x' });
    const c = fingerprint(src.sql);
    expect(c).not.toBe(b);
    src.takes.update(src.band.member, 'song1', 't1', { name: 'Renamed' });
    const d = fingerprint(src.sql);
    expect(d).not.toBe(c);
    // Changes that keep every count and length the same.
    src.room.rename(src.owner, { ...profile('ville'), name: 'elliv' });
    const e = fingerprint(src.sql);
    expect(e).not.toBe(d);
    src.room.transfer(src.owner, src.band.member.id, false);
    expect(fingerprint(src.sql)).not.toBe(e);
  });

  test('daily snapshots: when the room changed, or a week after the last one', async () => {
    const src = await fullRoom();
    const store = new MemStore();
    const start = Date.UTC(2026, 11, 22, 3);
    const day = (n: number) => snapshotIfDue(src.sql, src.id, start + n * DAY, store);
    const stored = () => src.sql.exec("SELECT v FROM meta WHERE k = 'backup'")[0]!.v as string;
    // A server from before this check kept the previous record inside the new one, so it always differed.
    src.sql.exec("INSERT INTO meta (k, v) VALUES ('backup', ?)", `${start - DAY} 1:0:9|2:14|backup=${start - 2 * DAY} 1:0:9`);
    expect(await day(0)).toBe(`rooms/${src.id}/2026-12-22T03-00-00-000Z/`);
    // The new record doesn't hold the old one, and stays short (a time and seven hashes).
    for (let n = 1; n < 7; n++) expect(await day(n)).toBeNull();
    expect(await day(7)).not.toBeNull();
    expect(await day(8)).toBeNull();
    src.room.order(src.owner, 1, 'song1', { id: 'snap', ops: [op(5)] });
    expect(await day(9)).not.toBeNull();
    expect(await day(10)).toBeNull();
    expect(stored()).not.toContain('backup=');
    expect(stored().length).toBeLessThan(110);
    expect(await listSnapshots(store, src.id)).toHaveLength(3);
  });

  test('an edit made while a snapshot is being written gets into the next one', async () => {
    const src = await fullRoom();
    const store = new MemStore();
    const put = store.put.bind(store);
    store.put = async (k, text) => {
      if (k.endsWith('manifest.json')) src.room.order(src.owner, 1, 'song1', { id: 'meanwhile', ops: [op(7)] });
      await put(k, text);
    };
    const now = Date.UTC(2026, 11, 22);
    expect(await snapshotIfDue(src.sql, src.id, now, store)).not.toBeNull();
    store.put = put;
    expect(await snapshotIfDue(src.sql, src.id, now + DAY, store)).not.toBeNull();
    expect(await snapshotIfDue(src.sql, src.id, now + 2 * DAY, store)).toBeNull();
  });

  test('the operator’s export and import through the room API', async () => {
    const src = await fullRoom();
    const api = new RoomApi(src.room, new Hub(src.room, () => []), src.takes, src.notes, undefined, null, { sql: src.sql, store: null });
    const exported = await api.handle(new Request('https://room/internal/admin/export', { headers: { 'X-Room': src.id } }));
    const text = await exported.text();
    expect(text.split('\n')[0]).toContain('"room-backup"');

    const sql = roomSql();
    const room = new Room(sql);
    const takes = new Takes(sql, () => room.blobRoom ?? 'b'.repeat(64), src.blobs);
    const notes = new Notes(sql);
    const api2 = new RoomApi(room, new Hub(room, () => []), takes, notes, undefined, null, { sql, store: null });
    const res = await api2.handle(
      new Request('https://room/internal/admin/import', { method: 'POST', body: text, headers: { 'X-Room': 'b'.repeat(64) } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Room-Bytes')).toBe('500');
    expect(snapshotOf(room, takes, notes)).toEqual(snapshotOf(src.room, src.takes, src.notes));
    const again = await api2.handle(new Request('https://room/internal/admin/import', { method: 'POST', body: text }));
    expect(again.status).toBe(409);
    // Without the BACKUPS bucket, snapshots are refused plainly.
    const snap = await api2.handle(new Request('https://room/internal/admin/backup', { method: 'POST', body: '{}' }));
    expect(snap.status).toBe(501);
  });
});

describe('accounts backup (D5)', () => {
  test('the SQL dump rebuilds the accounts database', async () => {
    const w = await world();
    const v = await w.signIn("o'brien@example.com");
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    const b = await w.signIn('band@example.com');
    await w.join(a.room, a.invite.token, b.token, 'band');
    await w.store.run('INSERT INTO quotas (account, takes_bytes) VALUES (?, ?)', v.id, 5);
    const dump = await dumpAccounts(w.store, w.now());
    // Every table the server has is in the dump, except the ones that live minutes to days.
    const tables = await w.store.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
    for (const { name } of tables) if (name !== 'codes' && name !== 'rate') expect(BACKED_UP as readonly string[]).toContain(String(name));
    expect(dump).not.toContain('INTO codes');
    expect(dump).not.toContain('INTO rate');
    const fresh = new Database(':memory:');
    fresh.exec(dump);
    for (const t of ['accounts', 'sessions', 'rooms', 'room_members', 'server_meta', 'quotas']) {
      const want = await w.store.all(`SELECT * FROM ${t} ORDER BY rowid`);
      expect(fresh.query(`SELECT * FROM ${t} ORDER BY rowid`).all()).toEqual(want as never);
    }
    expect(fresh.query('SELECT email FROM accounts ORDER BY email').all()).toEqual([
      { email: 'band@example.com' },
      { email: "o'brien@example.com" },
    ]);
  });
});

describe('GDPR export and delete (D8)', () => {
  test('the export lists each room with the member, its takes, notes and edits; delete removes the member', async () => {
    const w = await world();
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    const b = await w.signIn('band@example.com');
    const joined = (await w.join(a.room, a.invite.token, b.token, 'band')).body;
    expect((await putTakeBody(w, a.room, joined.key, 't1', 300)).status).toBe(200);
    const r = w.roomFor(a.room);
    const bandMember = (await r.room.member(joined.key))!;
    r.notes.write(bandMember, 'song1', { id: 'n1', bar: 'b1', text: 'Louder here' });
    r.room.order(bandMember, 1, 'song1', { id: 'e1', ops: [op(1)] });

    const hooks = roomHooks(w.index, w.internal);
    const out = (await hooks.exportData(b.id)) as { rooms: Record<string, any>[] };
    expect(out.rooms).toHaveLength(1);
    expect(out.rooms[0]).toMatchObject({
      room: a.room,
      role: 'editor',
      member: { id: bandMember.id, name: 'band', role: 'editor' },
      edits: 1,
      takes: [{ id: 't1', song: 'song1', bytes: 300 }],
      notes: [{ id: 'n1', song: 'song1', text: 'Louder here' }],
    });
    // The owner's export also says what its rooms hold.
    const mine = (await hooks.exportData(v.id)) as { rooms: Record<string, any>[] };
    expect(mine.rooms[0]).toMatchObject({ role: 'owner', recordingsBytes: 300, takes: [], edits: 0 });

    await hooks.deleting(b.id);
    expect(r.room.members().map((m) => m.name)).toEqual(['ville']);
    expect(await r.room.member(joined.key)).toBeNull();
    expect((await hooks.exportData(b.id)).rooms).toEqual([]);
  });

  test('deleting the only member deletes the room, its takes’ audio included', async () => {
    const w = await world();
    const v = await w.signIn('ville@example.com');
    await w.giveBands(v.id);
    const a = (await w.share(v.token)).body;
    expect((await putTakeBody(w, a.room, a.key, 't1', 300)).status).toBe(200);
    expect(w.blobs.data.size).toBe(1);
    await roomHooks(w.index, w.internal).deleting(v.id);
    expect(w.blobs.data.size).toBe(0);
    expect(w.roomFor(a.room).room.exists).toBe(false);
  });
});
