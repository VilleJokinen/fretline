// Updating the server loses nothing, and an app that isn't updated is kept or told no politely: a
// room's storage and an app's messages as v0.10.0 made them (test/fixtures/upgrade), against
// today's server.

import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import type { ServerMsg } from '@fretline/song-core/live';
import { flatten } from '@fretline/song-core/live';
import { Hub, type Conn } from '../src/hub.ts';
import { Notes } from '../src/notes.ts';
import { Room, type Sql } from '../src/room.ts';
import { Takes } from '../src/takes.ts';
import { RoomApi } from '../src/room-api.ts';
import { profile, world } from './rooms-world.ts';

const old = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/upgrade/v0.10.0.json'), 'utf8')) as {
  ownerKey: string;
  bandKey: string;
  spare: string;
  owner: string;
  keys: Record<string, never>;
  unsent: { id: string };
  sql: string[];
};

function database() {
  const db = new Database(':memory:');
  for (const q of old.sql) db.run(q);
  const sql: Sql = { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
  return { db, sql };
}

/** The first beat's fret on the sixth string of the song these keys make. */
const fretOf = (keys: Record<string, unknown>) =>
  flatten(new Map(Object.entries(keys)) as never).sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.notes![0]!.f;

/** A day after the room was stored: its invites run for a week. */
const DAY_AFTER = 1798003080371 + 86_400_000;

const open = (sql: Sql) => {
  const room = new Room(sql, () => DAY_AFTER);
  return { room, notes: new Notes(sql), takes: new Takes(sql, () => 'room', null) };
};

/** A connection that says hello the way v0.10.0 does. */
async function connect(hub: Hub, key: string) {
  const got: ServerMsg[] = [];
  const conn: Conn = { state: null, send: (m) => got.push(structuredClone(m)), close: () => {} };
  await hub.message(conn, JSON.stringify({ t: 'hello', key, protocol: 1, have: { song1: 0 } }));
  return { conn, got, of: <T extends ServerMsg['t']>(t: T) => got.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[] };
}

const everything = (db: Database) =>
  (db.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(({ name }) => [
    name,
    db.query(`SELECT * FROM ${name}`).all(),
  ]);

describe('a room stored by v0.10.0', () => {
  test('keeps its members, song, history, note, take and invites', async () => {
    const { sql } = database();
    const { room, notes, takes } = open(sql);
    expect(room.exists).toBe(true);
    expect((await room.member(old.ownerKey))?.role).toBe('owner');
    expect((await room.member(old.bandKey))?.role).toBe('editor');
    expect(room.songs()).toEqual([{ id: 'song1', seq: 1 }]);
    expect(room.history('song1')).toMatchObject([{ user: old.owner, from: 1, to: 1 }]);
    expect(fretOf(room.keysAt('song1', 0))).toBe(0);
    expect(fretOf(room.keysAt('song1', 1))).toBe(7);
    expect(notes.list('song1').map((n) => n.text)).toEqual(['Slower here']);
    expect(takes.list('song1').map((t) => t.name)).toEqual(['Take 1']);
    expect((await room.join(old.spare, profile('late'))).member.role).toBe('editor');
  });

  test('is upgraded once: opening it again changes nothing', () => {
    const { db, sql } = database();
    open(sql);
    const schema = () => db.query('SELECT sql FROM sqlite_master ORDER BY name').all();
    const first = [schema(), everything(db)];
    open(sql);
    expect([schema(), everything(db)]).toEqual(first);
  });

  test('an upgrade cut off after its first column finishes the next time', () => {
    const { db, sql } = database();
    let alters = 0;
    const dies: Sql = {
      ...sql,
      exec: (q, ...b) => {
        if (q.startsWith('ALTER TABLE') && ++alters > 1) throw new Error('evicted');
        return sql.exec(q, ...b);
      },
    };
    expect(() => open(dies)).toThrow('evicted');
    const { room } = open(sql);
    expect(room.songs()).toEqual([{ id: 'song1', seq: 1 }]);
    expect(room.floorOf('song1')).toBe(0);
    expect(room.accountOf(old.owner)).toBeNull();
    expect((db.query('PRAGMA table_info(members)').all() as { name: string }[]).map((c) => c.name)).toContain('account');
  });

  test('takes an edit a v0.10.0 app still had to send', async () => {
    const { sql } = database();
    const { room, notes } = open(sql);
    const hub = new Hub(room, () => [], undefined, null, notes);
    const app = await connect(hub, old.ownerKey);
    expect(app.of('welcome')[0]).toMatchObject({ canEdit: true });
    expect(fretOf(app.of('snapshot')[0]!.keys)).toBe(7);
    await hub.message(app.conn, JSON.stringify({ t: 'ops', song: 'song1', batch: old.unsent }));
    expect(app.of('reject')).toEqual([]);
    expect(fretOf(room.keysAt('song1', 2))).toBe(9);
  });
});

describe('a v0.10.0 app against today’s server', () => {
  const request = (path: string, body: unknown) =>
    new Request(`https://sync.test${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  test('without accounts: shares a song and invites as before', async () => {
    const db = new Database(':memory:');
    const sql: Sql = { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
    const { room, notes, takes } = open(sql);
    const api = new RoomApi(room, new Hub(room, () => [], undefined, null, notes), takes, notes);
    const send = async (path: string, body: unknown) => {
      const req = request(path, body);
      req.headers.set('X-Room', 'r'.repeat(64));
      const res = await api.handle(req);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    const made = await send('/api/rooms', { profile: profile('ville'), song: { id: 'song1', keys: old.keys } });
    expect(made.status).toBe(200);
    const at = `/api/rooms/${made.body.room}`;
    const joined = await send(`${at}/join`, { invite: made.body.invite.token, profile: profile('mikko') });
    expect(joined.body.songs).toEqual([{ id: 'song1', seq: 0 }]);
    expect((await send(`${at}/invites`, { key: made.body.key })).status).toBe(200);
    expect((await send(`${at}/history/song1`, { key: made.body.key })).body.sessions).toEqual([]);
  });

  test('with accounts: new sharing is refused in words, and nothing is made', async () => {
    const w = await world();
    const made = await w.call('POST', '/api/rooms', { profile: profile('ville'), song: { id: 'song1', keys: old.keys } });
    expect(made).toEqual({ status: 401, body: { error: 'Sign in to share songs.' } });
    expect(w.rooms.size).toBe(0);
  });

  test('with accounts: a room from before them still opens and saves with the old keys', async () => {
    const w = await world();
    const id = 'e'.repeat(64);
    const r = w.roomFor(id);
    for (const table of ['meta', 'members', 'devices', 'invites', 'songs', 'state', 'log', 'notes', 'takes']) {
      for (const q of old.sql) if (q.startsWith(`INSERT INTO ${table} `)) r.sql.exec(q);
    }
    const history = await w.call('POST', `/api/rooms/${id}/history/song1`, { key: old.bandKey });
    expect(history.status).toBe(200);
    const join = await w.call('POST', `/api/rooms/${id}/join`, { invite: old.spare, profile: profile('late') });
    expect(join).toEqual({ status: 401, body: { error: 'Sign in to join (it’s free).' } });
    const hub = new Hub(r.room, () => [], undefined, null, r.notes);
    const app = await connect(hub, old.ownerKey);
    await hub.message(app.conn, JSON.stringify({ t: 'ops', song: 'song1', batch: old.unsent }));
    expect(app.of('reject')).toEqual([]);
    expect(r.room.seqOf('song1')).toBe(2);
  });
});
