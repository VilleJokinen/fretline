// Shared takes on bun:sqlite with an in-memory blob store.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { keysToObject, shareKeys, type ServerMsg } from '@fretline/song-core/live';
import { Hub, type Conn } from '../src/hub.ts';
import { Room, type Sql } from '../src/room.ts';
import { blobKey, TAKE_LIMITS, Takes, type Blobs } from '../src/takes.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

function sqlite(): Sql {
  const db = new Database(':memory:');
  return { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
}

class MemBlobs implements Blobs {
  data = new Map<string, Uint8Array>();
  async put(key: string, body: ReadableStream | Uint8Array) {
    this.data.set(key, body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer()));
  }
  async get(key: string) {
    const b = this.data.get(key);
    return b ? { body: b, bytes: b.length } : null;
  }
  async delete(keys: string[]) {
    for (const k of keys) this.data.delete(k);
  }
  async exists(key: string) {
    return this.data.has(key);
  }
}

const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });
const wav = (n = 1000) => new Uint8Array(n).fill(7);
const meta = { track: 'gtr', name: 'Take 1', startMs: 0, offsetMs: 0, durationMs: 3000, evil: 'x' };

async function setup() {
  const sql = sqlite();
  const room = new Room(sql);
  const blobs = new MemBlobs();
  const takes = new Takes(sql, 'room1', blobs);
  const owner = (await room.member(await room.create(profile('ville'))))!;
  room.addSong(owner, 'song1', keysToObject(shareKeys(baseSong())));
  const { token } = await room.invite(owner);
  const joined = await room.join(token, profile('band'));
  const band = joined.member;
  const bandKey = joined.key;
  const viewerInv = await room.invite(owner, { role: 'viewer' });
  const viewer = (await room.join(viewerInv.token, profile('view'))).member;
  return { sql, room, blobs, takes, owner, band, bandKey, viewer };
}

describe('takes', () => {
  test('upload lists the take with checked metadata and stores the audio', async () => {
    const { takes, band, blobs } = await setup();
    const info = await takes.add(band, 'song1', 't1', meta, wav(), 1000);
    expect(info).toMatchObject({ id: 't1', by: band.id, track: 'gtr', name: 'Take 1', bytes: 1000 });
    expect('evil' in info).toBe(false);
    expect(takes.list('song1')).toEqual([info]);
    expect(blobs.data.get(blobKey('room1', 'song1', 't1'))?.length).toBe(1000);
    expect((await takes.audio('song1', 't1')).bytes).toBe(1000);
  });

  test('only the recorder or the owner changes or deletes a take; viewers add nothing', async () => {
    const { takes, band, owner, viewer, room } = await setup();
    await takes.add(band, 'song1', 't1', meta, wav(), 1000);
    const { token } = await room.invite(owner);
    const other = (await room.join(token, profile('drums'))).member;
    expect(() => takes.update(other, 'song1', 't1', { name: 'mine' })).toThrow('Only the person');
    expect(takes.update(band, 'song1', 't1', { name: '  Solo  ', offsetMs: 12 })).toMatchObject({ name: 'Solo', offsetMs: 12 });
    await expect(takes.add(viewer, 'song1', 't2', meta, wav(), 1000)).rejects.toThrow('Viewers');
    await takes.remove(owner, 'song1', 't1');
    expect(takes.list('song1')).toEqual([]);
  });

  test('limits: size, duplicates, bad metadata, room quota', async () => {
    const { takes, band, sql } = await setup();
    await expect(takes.add(band, 'song1', 't1', meta, wav(), TAKE_LIMITS.takeBytes + 1)).rejects.toThrow('too long');
    await expect(takes.add(band, 'song1', '../x', meta, wav(), 1000)).rejects.toThrow('Bad take id');
    await expect(takes.add(band, 'song1', 't1', { ...meta, track: 'a/b' }, wav(), 1000)).rejects.toThrow('Bad track');
    await takes.add(band, 'song1', 't1', meta, wav(), 1000);
    await expect(takes.add(band, 'song1', 't1', meta, wav(), 1000)).rejects.toThrow('already');
    sql.exec('UPDATE takes SET bytes = ?', TAKE_LIMITS.roomBytes);
    await expect(takes.add(band, 'song1', 't2', meta, wav(), 1000)).rejects.toThrow('Your band has used its 10 GB for recordings');
  });

  test('removing a song deletes its takes and audio', async () => {
    const { takes, band, blobs } = await setup();
    await takes.add(band, 'song1', 't1', meta, wav(), 1000);
    await takes.removeSong('song1');
    expect(takes.list('song1')).toEqual([]);
    expect(blobs.data.size).toBe(0);
  });

  test('the take list follows catch-up and changes', async () => {
    const { room, takes, band, bandKey } = await setup();
    const inbox: ServerMsg[] = [];
    const conn: Conn = { state: null, send: (m) => inbox.push(structuredClone(m)), close: () => {} };
    const hub = new Hub(
      room,
      () => [conn],
      undefined,
      (s) => takes.list(s),
    );
    await takes.add(band, 'song1', 't1', meta, wav(), 1000);
    await hub.message(conn, JSON.stringify({ t: 'hello', key: bandKey, protocol: 1, have: { song1: 0 } }));
    const first = inbox.filter((m) => m.t === 'takes');
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ song: 'song1', takes: [{ id: 't1' }] });
    takes.update(band, 'song1', 't1', { name: 'Better' });
    hub.takesChanged('song1');
    expect(inbox.filter((m) => m.t === 'takes').at(-1)).toMatchObject({ takes: [{ name: 'Better' }] });
  });
});
