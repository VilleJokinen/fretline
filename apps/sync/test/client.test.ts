// The app's SharedConnection against the real Room + Hub, over a fake in-memory WebSocket.

import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { insertBar, setFret, validate, type Op } from '@fretline/song-core';
import { BATCH_LIMITS, BATCH_TOO_BIG, keysToObject, shareKeys, type ServerMsg } from '@fretline/song-core/live';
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

async function setup(hubClock?: () => number) {
  const sql = sqlite();
  const room = new Room(sql, () => Date.now());
  const ownerKey = await room.create(profile('ville'));
  const owner = (await room.member(ownerKey))!;
  const song = baseSong();
  song.sections[0].bars.push(structuredClone(song.sections[0].bars[0]));
  room.addSong(owner, 'song1', keysToObject(shareKeys(song)));
  const { token } = await room.invite(owner, { role: 'editor' });
  const { key: bandKey } = await room.join(token, profile('band'));
  FakeSocket.live = [];
  const hub = new Hub(room, () => FakeSocket.live.filter((s) => s.readyState === 1).map((s) => s.conn), hubClock);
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
    const own: number[] = [];
    const notices: string[] = [];
    let socket: FakeSocket | null = null;
    const c = new SharedConnection(
      shared,
      profile(name),
      {
        song: (s, remote) => (remote ? seen : own).push(1),
        state: (s) => states.push(s),
        members: () => {},
        presence: () => {},
        notice: (m) => notices.push(m),
      },
      () => (socket = new FakeSocket(hub)) as unknown as WebSocket,
    );
    return { c, states, seen, own, notices, socket: () => socket! };
  };
  return { room, sql, ownerKey, bandKey, client };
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
    // The confirmed edit is told too, so this device's offline copy has it.
    expect(a.own).toHaveLength(1);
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

  test('five members editing at once all end up with the same song', async () => {
    const { room, bandKey, client } = await setup();
    const five = ['ann', 'ben', 'cat', 'dan', 'eve'].map((n) => client(bandKey, n));
    await until(() => five.every((x) => x.c.editable));
    // Everyone types in the same two bars before hearing about the others; each adds a bar as well.
    for (let round = 0; round < 6; round++) {
      for (const [i, { c }] of five.entries()) {
        c.edit(fret(c, (round + i) % 2, round + i));
        if (round === i) c.edit(insertBar(c.doc!.song, { bar: 1, trackId: 'gtr', beat: 0, string: 1 }, 'after').song);
      }
      // Some of it arrives, some is still on the way.
      if (round % 2) await flush();
    }
    // One misses the end of it, and types more before its connection is back.
    const eve = five[4]!;
    eve.c.edit(fret(eve.c, 0, 11));
    eve.socket().drop();
    five[0]!.c.edit(fret(five[0]!.c, 1, 12));
    const settled = () => five.every(({ c }) => c.state === 'online' && !c.doc!.pending.length && c.doc!.seq === room.seqOf('song1'));
    await until(settled, 4000);
    const songs = five.map(({ c }) => JSON.stringify(c.doc!.song));
    expect(new Set(songs).size).toBe(1);
    const song = JSON.parse(songs[0]!);
    expect(song.sections[0].bars).toHaveLength(7);
    expect(validate(song).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const { c } of five) c.close();
  });

  test('a change over the size limit is refused before it is sent, and nothing is left to send again', async () => {
    const { room, ownerKey, client } = await setup();
    const a = client(ownerKey, 'ville');
    await until(() => a.c.editable);
    const before = JSON.stringify(a.c.doc!.song);
    let sent = 0;
    const send = a.socket().send.bind(a.socket());
    a.socket().send = (s) => (sent++, send(s));
    const beats = (n: number, text: string): Op[] => Array.from({ length: n }, (_, i) => ({ k: `beat/x${i}/gtr/0`, v: { d: 4, text } }));
    // Too long, then too many. Without the check the first is over the server's message limit.
    expect(JSON.stringify(beats(25_000, 'x'.repeat(200))).length).toBeGreaterThan(5_000_000);
    expect(a.c.ops(beats(25_000, 'x'.repeat(200)))).toBe('tooBig');
    expect(a.c.ops(beats(BATCH_LIMITS.ops + 1, 'x'))).toBe('tooBig');
    expect(sent).toBe(0);
    expect(a.notices).toEqual(Array(2).fill(`An edit didn’t go through: ${BATCH_TOO_BIG}`));
    expect(a.c.doc!.pending).toEqual([]);
    expect(JSON.stringify(a.c.doc!.song)).toBe(before);
    // The next edit works as usual.
    a.c.edit(fret(a.c, 0, 9));
    await until(() => room.seqOf('song1') === 1 && a.c.doc!.pending.length === 0);
    expect(fretAt(a.c, 0)).toBe(9);
    a.c.close();
  });

  describe('edits past the server’s message limit', () => {
    const real = { ...SharedConnection.resend };
    afterEach(() => void Object.assign(SharedConnection.resend, real));

    /** A room whose rate limit runs 20 times as fast, with the app's pauses shortened to match. */
    async function fast() {
      SharedConnection.resend.pauseMs = real.pauseMs / 20;
      const start = Date.now();
      let extra = 0;
      const s = await setup(() => start + (Date.now() - start) * 20 + extra);
      const a = s.client(s.ownerKey, 'ville');
      const b = s.client(s.bandKey, 'band');
      await until(() => a.c.editable && b.c.editable);
      let n = 0;
      /** Edits as fast as they come, all to the title; partway the limit lets a few more through. */
      const burst = (count: number) => {
        for (let i = 0; i < count; i++) {
          if (i === count - 20) extra += 200;
          a.c.ops([{ k: 'meta/title', v: `Title ${++n}` }]);
        }
      };
      const titles = () =>
        s.sql.exec("SELECT ops FROM log WHERE song = 'song1' ORDER BY seq").map((r) => JSON.parse(r.ops as string)[0].v as string);
      const all = () => Array.from({ length: n }, (_, i) => `Title ${i + 1}`);
      const settled = () => !a.c.doc!.pending.length && b.c.doc!.seq === n;
      return { ...s, a, b, burst, titles, all, settled };
    }

    test('go again by themselves, each once and in order', async () => {
      const s = await fast();
      let dropped = 0;
      const got = s.a.socket().onmessage!;
      s.a.socket().onmessage = (e) => (e.data.includes('"rate"') && dropped++, got(e));
      s.burst(600);
      expect(s.titles().length).toBeLessThan(600);
      await until(() => dropped > 0);
      // Typing goes on meanwhile: it waits its turn.
      s.burst(1);
      await until(s.settled, 8000);
      expect(s.titles()).toEqual(s.all());
      expect(s.b.c.doc!.song.meta.title).toBe('Title 601');
      expect(s.a.states).toEqual(['connecting', 'online']);
      expect(s.a.notices).toEqual([]);
      // Back to normal: the next edit goes at once.
      s.burst(1);
      expect(s.titles()).toHaveLength(602);
      s.a.c.close();
      s.b.c.close();
    }, 15_000);

    test('and when the connection drops in the middle of it', async () => {
      const s = await fast();
      s.burst(900);
      s.a.socket().drop();
      await until(() => s.a.c.state === 'offline');
      await until(() => s.a.c.editable, 5000);
      // Over the limit again on the new connection, while the old edits are still going out.
      expect(s.a.c.doc!.pending.length).toBeGreaterThan(200);
      s.burst(500);
      await until(() => s.titles().length > 700, 5000);
      s.a.socket().drop();
      await until(s.settled, 12_000);
      expect(s.titles()).toEqual(s.all());
      expect(s.a.c.doc!.song.meta.title).toBe('Title 1400');
      expect(s.a.notices).toEqual([]);
      s.a.c.close();
      s.b.c.close();
    }, 25_000);
  });

  test('a bad key ends in gone', async () => {
    const { client } = await setup();
    const x = client('nope'.repeat(8), 'x');
    await until(() => x.c.state === 'gone');
    expect(x.c.editable).toBe(false);
  });
});
