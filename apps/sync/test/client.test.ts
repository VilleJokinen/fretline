// The app's SharedConnection against the real Room + Hub, over a fake in-memory WebSocket.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { setFret } from '@fretline/song-core';
import { keysToObject, shareKeys, type ServerMsg } from '@fretline/song-core/live';
import { SharedConnection, type ConnectionState, type SharedSong } from '../../desktop/src/shared/client.ts';
import { Hub, type Conn } from '../src/hub.ts';
import { Room, type Sql } from '../src/room.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

function sqlite(): Sql {
  const db = new Database(':memory:');
  return { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
}

const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });
const flush = () => new Promise((r) => setTimeout(r, 0));
/** Let messages flow until `ok` holds (or fail after a while). */
async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** A WebSocket whose other end is a Hub connection. */
class FakeSocket {
  static live: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  conn: Conn;
  constructor(private readonly hub: Hub) {
    this.conn = {
      state: null,
      send: (m: ServerMsg) => {
        const data = JSON.stringify(m);
        setTimeout(() => !this.lost && this.onmessage?.({ data }), 0);
      },
      close: () => this.drop(false), // the server's close comes after what it sent
    };
    FakeSocket.live.push(this);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }
  send(s: string) {
    if (this.readyState === 1) void this.hub.message(this.conn, s);
  }
  lost = false;
  close() {
    this.drop();
  }
  /** The connection ends; `lost`: the network went away, so nothing in flight arrives. */
  drop(lost = true) {
    if (this.readyState === 3) return;
    this.lost = lost;
    this.readyState = 3;
    FakeSocket.live = FakeSocket.live.filter((s) => s !== this);
    this.hub.closed(this.conn);
    setTimeout(() => this.onclose?.(), 0);
  }
}

async function setup() {
  const room = new Room(sqlite(), () => Date.now());
  const ownerKey = await room.create(profile('ville'));
  const owner = (await room.member(ownerKey))!;
  const song = baseSong();
  song.sections[0].bars.push(structuredClone(song.sections[0].bars[0]));
  room.addSong(owner, 'song1', keysToObject(shareKeys(song)));
  const { token } = await room.invite(owner, { role: 'editor' });
  const { key: bandKey } = await room.join(token, profile('band'));
  FakeSocket.live = [];
  const hub = new Hub(room, () => FakeSocket.live.filter((s) => s.readyState === 1).map((s) => s.conn));
  const client = (key: string, name: string) => {
    const shared: SharedSong = {
      id: 'shared-x-song1',
      server: 'https://sync.test',
      room: 'r'.repeat(16),
      song: 'song1',
      key,
      title: 'T',
      role: 'editor',
      addedAt: 0,
    };
    const states: ConnectionState[] = [];
    const seen: number[] = [];
    let socket: FakeSocket | null = null;
    const c = new SharedConnection(
      shared,
      profile(name),
      {
        song: () => seen.push(1),
        state: (s) => states.push(s),
        members: () => {},
        presence: () => {},
        notice: () => {},
      },
      () => (socket = new FakeSocket(hub)) as unknown as WebSocket,
    );
    return { c, states, seen, socket: () => socket! };
  };
  return { room, ownerKey, bandKey, client };
}

const fret = (c: SharedConnection, bar: number, fret: number) => {
  const song = c.doc!.song;
  const track = song.tracks[0]!.id;
  return setFret(song, { bar, trackId: track, beat: 0, string: 1 }, fret).song;
};
const fretAt = (c: SharedConnection, bar: number) =>
  c.doc?.song.sections[0]?.bars[bar]?.tracks?.['gtr']?.beats?.[0]?.notes?.find((n) => n.s === 1)?.f;

describe('SharedConnection with the sync server', () => {
  test('two members see each other’s edits', async () => {
    const { ownerKey, bandKey, client } = await setup();
    const a = client(ownerKey, 'ville');
    const b = client(bandKey, 'band');
    await until(() => a.c.editable && b.c.editable);
    expect(a.c.state).toBe('online');
    expect(a.c.editable && b.c.editable).toBe(true);
    a.c.edit(fret(a.c, 0, 7));
    await until(() => fretAt(b.c, 0) === 7 && a.c.doc!.pending.length === 0);
    expect(fretAt(b.c, 0)).toBe(7);
    expect(a.c.doc!.pending).toHaveLength(0);
    expect(b.c.doc!.seq).toBe(a.c.doc!.seq);
  });

  test('a dropped member catches up and its unsent edit goes through once', async () => {
    const { ownerKey, bandKey, client } = await setup();
    const a = client(ownerKey, 'ville');
    const b = client(bandKey, 'band');
    await until(() => a.c.editable && b.c.editable);
    // b edits, then its connection drops before the echo arrives.
    b.c.edit(fret(b.c, 1, 3));
    b.socket().drop();
    a.c.edit(fret(a.c, 0, 5));
    await flush();
    expect(b.c.state).toBe('offline');
    expect(b.c.editable).toBe(false);
    // Reconnect (1 s backoff).
    await until(() => b.c.state === 'online' && b.c.doc!.pending.length === 0 && fretAt(b.c, 0) === 5 && fretAt(a.c, 1) === 3);
    expect(b.c.state).toBe('online');
    expect(fretAt(b.c, 0)).toBe(5);
    expect(fretAt(b.c, 1)).toBe(3);
    expect(fretAt(a.c, 1)).toBe(3);
    expect(b.c.doc!.pending).toHaveLength(0);
    expect(a.c.doc!.seq).toBe(b.c.doc!.seq);
    a.c.close();
    b.c.close();
  });

  test('a bad key ends in gone', async () => {
    const { client } = await setup();
    const x = client('nope'.repeat(8), 'x');
    await until(() => x.c.state === 'gone');
    expect(x.c.editable).toBe(false);
  });
});
