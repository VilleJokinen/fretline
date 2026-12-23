// Sync server logic on bun:sqlite (the Durable Object runs the same SQL on its own SQLite).

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { setFret, writtenBars } from '@fretline/song-core';
import { LIVE_PROTOCOL, LiveDoc, keysToObject, shareKeys, type ServerMsg } from '@fretline/song-core/live';
import { cleanPresence, expectHello, Hub, type Conn } from '../src/hub.ts';
import { LIMITS, Room, type Sql } from '../src/room.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

function sqlite(): Sql {
  const db = new Database(':memory:');
  return {
    exec: (q, ...b) => db.query(q).all(...b) as never,
    tx: (fn) => db.transaction(fn)(),
  };
}

const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });

class FakeConn implements Conn {
  inbox: ServerMsg[] = [];
  closed: number | null = null;
  state: Conn['state'] = null;
  send(m: ServerMsg) {
    this.inbox.push(structuredClone(m));
  }
  close(code: number) {
    this.closed = code;
  }
  take<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    const out = this.inbox.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[];
    this.inbox = this.inbox.filter((m) => m.t !== t);
    return out;
  }
}

async function setup() {
  let now = 1_000_000;
  const room = new Room(sqlite(), () => now);
  const ownerKey = await room.create(profile('ville'));
  const owner = (await room.member(ownerKey))!;
  const keys = shareKeys(baseSong());
  room.addSong(owner, 'song1', keysToObject(keys));
  const conns: FakeConn[] = [];
  const hub = new Hub(
    room,
    () => conns.filter((c) => c.closed === null),
    () => now,
  );
  const connect = async (key: string, have: Record<string, number> = { song1: 0 }, protocol = LIVE_PROTOCOL) => {
    const c = new FakeConn();
    conns.push(c);
    await hub.message(c, JSON.stringify({ t: 'hello', key, protocol, have }));
    return c;
  };
  return { room, hub, owner, ownerKey, keys, connect, tick: (ms: number) => (now += ms) };
}

describe('presence', () => {
  test('only a caret’s known fields pass, junk becomes null', () => {
    expect(cleanPresence({ barId: 'b1', trackId: 'gtr', unit: 5, string: 2, occurrence: 1, evil: '<script>' })).toEqual({
      barId: 'b1',
      trackId: 'gtr',
      unit: 5,
      string: 2,
      occurrence: 1,
    });
    expect(cleanPresence({ barId: 'x'.repeat(100), trackId: 'gtr', unit: 0, string: 1 })).toBeNull();
    expect(cleanPresence({ barId: 'b', trackId: 'gtr', unit: -1, string: 1 })).toBeNull();
    expect(cleanPresence('hi')).toBeNull();
  });
});

describe('members and invites', () => {
  test('an invite joins a new member as editor; the key authenticates', async () => {
    const { room, owner } = await setup();
    const inv = await room.invite(owner);
    const j = await room.join(inv.token, profile('mikko'));
    expect(j.member).toMatchObject({ name: 'mikko', role: 'editor' });
    expect((await room.member(j.key))?.id).toBe(j.member.id);
    expect(await room.member('x'.repeat(43))).toBeNull();
  });

  test('invites expire and run out', async () => {
    const { room, owner, tick } = await setup();
    const one = await room.invite(owner, { uses: 1 });
    await room.join(one.token, profile('a'));
    await expect(room.join(one.token, profile('b'))).rejects.toThrow(/expired|used up/);
    const late = await room.invite(owner, { days: 1 });
    tick(2 * 86_400_000);
    await expect(room.join(late.token, profile('c'))).rejects.toThrow(/expired/);
  });

  test('an invite never hands over an existing member, the owner least of all', async () => {
    const { room, owner, ownerKey } = await setup();
    const inv = await room.invite(owner, { role: 'viewer' });
    const viewer = await room.join(inv.token, profile('v'));
    // Profile ids are visible to every member: joining with the owner's id must not make an owner.
    await expect(room.join(inv.token, { ...profile('x'), id: owner.id })).rejects.toThrow(/already has this profile/);
    await expect(room.join(inv.token, { ...profile('x'), id: viewer.member.id })).rejects.toThrow(/already has this profile/);
    expect(
      room
        .members()
        .map((m) => [m.id, m.role, m.name])
        .sort(),
    ).toEqual(
      [
        [owner.id, 'owner', 'ville'],
        [viewer.member.id, 'viewer', 'v'],
      ].sort(),
    );
    expect((await room.member(ownerKey))?.role).toBe('owner');
  });

  test('removing a member revokes their keys; viewers cannot invite', async () => {
    const { room, owner } = await setup();
    const inv = await room.invite(owner, { role: 'viewer' });
    const j = await room.join(inv.token, profile('v'));
    await expect(room.invite(j.member)).rejects.toThrow(/Viewers/);
    expect(() => room.removeMember(j.member, owner.id)).toThrow(/owner/);
    room.removeMember(owner, j.member.id);
    expect(await room.member(j.key)).toBeNull();
  });

  test('leaving cancels the invites the member made, and nobody else’s', async () => {
    const { room, owner } = await setup();
    const owners = await room.invite(owner, { uses: 5 });
    const j = await room.join(owners.token, profile('e'));
    const theirs = await room.invite(j.member);
    room.removeMember(j.member, j.member.id);
    await expect(room.join(theirs.token, profile('back'))).rejects.toThrow(/expired or been used up/);
    await expect(room.join(owners.token, profile('other'))).resolves.toBeDefined();
  });
});

describe('ordering', () => {
  test('two clients converge through the hub; the author is stamped by the server', async () => {
    const s = await setup();
    const inv = await s.room.invite(s.owner);
    const mikko = await s.room.join(inv.token, profile('mikko'));
    const a = await s.connect(s.ownerKey);
    const b = await s.connect(mikko.key);
    const snapA = a.take('snapshot')[0]!;
    expect(snapA.seq).toBe(0);
    expect(a.take('welcome')[0]!.canEdit).toBe(true);

    const docA = new LiveDoc(new Map(Object.entries(snapA.keys)), 0, { user: s.owner.id }, 'a');
    const docB = new LiveDoc(new Map(Object.entries(b.take('snapshot')[0]!.keys)), 0, { user: mikko.member.id }, 'b');
    const t = docA.song.tracks[0]!.id;
    const ea = docA.edit(setFret(docA.song, { trackId: t, bar: 0, beat: 0, string: 1 }, 5).song)!;
    // b claims to be someone else: the server stamps the real member.
    const eb = docB.edit(setFret(docB.song, { trackId: t, bar: 0, beat: 0, string: 2 }, 7).song)!;
    await s.hub.message(a, JSON.stringify({ t: 'ops', song: 'song1', batch: ea.batch }));
    await s.hub.message(b, JSON.stringify({ t: 'ops', song: 'song1', batch: { ...eb.batch, author: { user: s.owner.id } } }));
    for (const [c, d] of [
      [a, docA],
      [b, docB],
    ] as const) {
      const batches = c.take('batch');
      expect(batches.map((m) => m.b.seq)).toEqual([1, 2]);
      expect(batches[1]!.b.author).toEqual({ user: mikko.member.id });
      for (const m of batches) expect(d.receive(m.b)).toBe(true);
    }
    expect(JSON.stringify(docA.song)).toBe(JSON.stringify(docB.song));
    expect(writtenBars(docA.song)[0]).toBeDefined();
  });

  test('a late joiner catches up from the log, a far-behind one gets a snapshot', async () => {
    const s = await setup();
    const a = await s.connect(s.ownerKey);
    const snap = a.take('snapshot')[0]!;
    const doc = new LiveDoc(new Map(Object.entries(snap.keys)), 0, { user: s.owner.id }, 'a');
    const t = doc.song.tracks[0]!.id;
    for (let f = 1; f <= 3; f++) {
      const e = doc.edit(setFret(doc.song, { trackId: t, bar: 0, beat: 0, string: 1 }, f).song)!;
      await s.hub.message(a, JSON.stringify({ t: 'ops', song: 'song1', batch: e.batch }));
    }
    const late = await s.connect(s.ownerKey, { song1: 1 });
    expect(late.take('batch').map((m) => m.b.seq)).toEqual([2, 3]);
    const fresh = await s.connect(s.ownerKey, { song1: 0 });
    expect(fresh.take('snapshot')[0]!.seq).toBe(3);
  });

  test('bad batches are rejected and change nothing', async () => {
    const s = await setup();
    const a = await s.connect(s.ownerKey);
    a.inbox = [];
    const send = (batch: unknown) => s.hub.message(a, JSON.stringify({ t: 'ops', song: 'song1', batch }));
    await send({ id: 'x:1', author: { user: 'z' }, ops: [{ k: 'meta/title', v: 7 }] });
    await send({ id: 'x:2', author: { user: 'z' }, ops: [{ k: 'evil', v: 1 }] });
    await send({ id: 'x:3', author: { user: 'z' }, ops: [] });
    await send({ id: 'x:4', author: { user: 'z' }, ops: [{ k: 'meta/title', v: 'ok', extra: 1 }] });
    expect(a.take('reject').map((r) => r.id)).toEqual(['x:1', 'x:2', 'x:3', 'x:4']);
    expect(s.room.seqOf('song1')).toBe(0);
  });

  describe('the size of an edit-log row', () => {
    /** `n` beats with 200 characters of text each, as ops. */
    const beats = (n: number, char: string) =>
      Array.from({ length: n }, (_, i) => ({ k: `beat/bar${i}/gtr/0`, v: { d: 4, text: char.repeat(200) } }));
    const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

    test('a small batch that replaces too much is rejected and changes nothing; smaller parts pass', async () => {
      const s = await setup();
      const ops = beats(36_000, 'x');
      s.room.addSong(s.owner, 'long', Object.fromEntries(ops.map((o) => [o.k, o.v])));
      const a = await s.connect(s.ownerKey, { long: 0 });
      const before = s.room.keysAt('long', 0);
      const size = s.room.dataBytes();
      a.inbox = [];
      const remove = ops.map(({ k }) => ({ k }));
      expect(bytes(remove)).toBeLessThan(LIMITS.batchBytes / 2);
      const send = (id: string, part: typeof remove) =>
        s.hub.message(a, JSON.stringify({ t: 'ops', song: 'long', batch: { id, ops: part } }));
      await send('all', remove);
      expect(a.take('reject')).toEqual([{ t: 'reject', song: 'long', id: 'all', reason: expect.stringMatching(/smaller parts/) }]);
      expect(a.take('batch')).toEqual([]);
      expect(s.room.seqOf('long')).toBe(0);
      expect(s.room.history('long')).toEqual([]);
      expect(s.room.dataBytes()).toBe(size);
      expect(s.room.keysAt('long', 0)).toEqual(before);

      await send('half 1', remove.slice(0, 18_000));
      await send('half 2', remove.slice(18_000));
      expect(a.take('batch').map((m) => m.b.seq)).toEqual([1, 2]);
      expect(s.room.keysAt('long', 2)).toEqual({});
      expect(s.room.keysAt('long', 0)).toEqual(before);
    });

    test('too many ops, or too long as JSON, get the same advice', async () => {
      const s = await setup();
      const order = (ops: ReturnType<typeof beats>) => s.room.order(s.owner, LIVE_PROTOCOL, 'song1', { id: 'b', ops }).msg;
      expect(order(beats(LIMITS.batchOps + 1, 'x'))).toMatchObject({
        t: 'reject',
        id: 'b',
        reason: expect.stringMatching(/smaller parts/),
      });
      expect(order(beats(20_000, 'x'))).toMatchObject({ t: 'reject', id: 'b', reason: expect.stringMatching(/smaller parts/) });
      expect(s.room.seqOf('song1')).toBe(0);
    });

    test('counted in UTF-8 bytes: a large batch passes, the same length in ♪ does not', async () => {
      const s = await setup();
      const plain = beats(15_000, 'x');
      const notes = beats(15_000, '♪');
      expect(JSON.stringify(notes).length).toBe(JSON.stringify(plain).length);
      expect(JSON.stringify(notes).length).toBeLessThan(LIMITS.batchBytes);
      expect(bytes(notes)).toBeGreaterThan(LIMITS.logRowBytes);
      const order = (id: string, ops: typeof plain) => s.room.order(s.owner, LIVE_PROTOCOL, 'song1', { id, ops });
      expect(order('notes', notes).msg).toMatchObject({ t: 'reject', reason: expect.stringMatching(/smaller parts/) });
      expect(s.room.seqOf('song1')).toBe(0);
      expect(order('plain', plain).ok).toBe(true);
      expect(s.room.seqOf('song1')).toBe(1);
    });
  });

  test('a batch sent again after a reconnect is not ordered twice', async () => {
    const s = await setup();
    const a = await s.connect(s.ownerKey);
    const batch = { id: 'c:1', author: { user: s.owner.id }, ops: [{ k: 'meta/title', v: 'Once' }] };
    await s.hub.message(a, JSON.stringify({ t: 'ops', song: 'song1', batch }));
    await s.hub.message(a, JSON.stringify({ t: 'ops', song: 'song1', batch }));
    expect(s.room.seqOf('song1')).toBe(1);
    expect(a.take('reject')[0]!.reason).toMatch(/Already/);
  });

  test('viewers and old clients can watch but not edit', async () => {
    const s = await setup();
    const inv = await s.room.invite(s.owner, { role: 'viewer' });
    const v = await s.room.join(inv.token, profile('viewer'));
    const c = await s.connect(v.key);
    expect(c.take('welcome')[0]!.canEdit).toBe(false);
    await s.hub.message(
      c,
      JSON.stringify({ t: 'ops', song: 'song1', batch: { id: 'v:1', author: {}, ops: [{ k: 'meta/title', v: 'x' }] } }),
    );
    expect(c.take('reject')[0]!.reason).toMatch(/Viewers/);
    const old = await s.connect(s.ownerKey, { song1: 0 }, LIVE_PROTOCOL - 1);
    expect(old.take('welcome')[0]!.canEdit).toBe(false);
  });

  test('unknown keys are turned away; removed members are disconnected', async () => {
    const s = await setup();
    const bad = await s.connect('y'.repeat(43));
    expect(bad.take('error')[0]!.code).toBe('auth');
    expect(bad.closed).toBe(4001);
    const inv = await s.room.invite(s.owner);
    const m = await s.room.join(inv.token, profile('gone'));
    const c = await s.connect(m.key);
    s.room.removeMember(s.owner, m.member.id);
    s.hub.kick(m.member.id);
    expect(c.closed).toBe(4003);
  });

  test('presence goes to the others following the song', async () => {
    const s = await setup();
    const a = await s.connect(s.ownerKey);
    const b = await s.connect(s.ownerKey);
    a.inbox = [];
    b.inbox = [];
    await s.hub.message(a, JSON.stringify({ t: 'presence', song: 'song1', at: { barId: 'x', trackId: 'gtr', unit: 0, string: 1 } }));
    expect(a.take('presence')).toEqual([]);
    expect(b.take('presence')[0]!.member).toBe(s.owner.id);
  });

  test('an edit whose predecessor the server doesn’t have is dropped, not ordered ahead of it', async () => {
    const s = await setup();
    const a = await s.connect(s.ownerKey);
    a.inbox = [];
    const send = (id: string, after?: string) =>
      s.hub.message(a, JSON.stringify({ t: 'ops', song: 'song1', batch: { id, ops: [{ k: 'meta/title', v: id }] }, after }));
    await send('b2', 'b1');
    expect(a.take('error').map((e) => e.code)).toEqual(['rate']);
    expect(s.room.seqOf('song1')).toBe(0);
    await send('b1');
    await send('b2', 'b1');
    expect(a.take('batch').map((m) => m.b.id)).toEqual(['b1', 'b2']);
  });

  test('a flood of messages is rate limited', async () => {
    const s = await setup();
    const a = await s.connect(s.ownerKey);
    a.inbox = [];
    for (let i = 0; i < 450; i++) await s.hub.message(a, JSON.stringify({ t: 'ping' }));
    expect(a.take('error').some((e) => e.code === 'rate')).toBe(true);
  });
});

describe('history', () => {
  const op = (title: string) => [{ k: 'meta/title', v: title }];
  test('sessions per member split by pauses, and the song as it was after any batch', async () => {
    const s = await setup();
    const { token } = await s.room.invite(s.owner);
    const band = (await s.room.join(token, profile('band'))).member;
    const send = (m: typeof band, id: string, title: string) =>
      expect(s.room.order(m, LIVE_PROTOCOL, 'song1', { id, ops: op(title) }).ok).toBe(true);
    send(s.owner, 'a1', 'One');
    s.tick(60_000);
    send(band, 'b1', 'Two');
    s.tick(60_000);
    send(s.owner, 'a2', 'Three');
    s.tick(60 * 60_000);
    send(s.owner, 'a3', 'Four');
    const h = s.room.history('song1');
    expect(h.map((x) => [x.user.slice(0, 4), x.from, x.to, x.batches])).toEqual([
      ['vill', 4, 4, 1],
      ['vill', 1, 3, 2],
      ['band', 2, 2, 1],
    ]);
    expect(s.room.keysAt('song1', 0)['meta/title']).toBe('Test');
    expect(s.room.keysAt('song1', 2)['meta/title']).toBe('Two');
    expect(s.room.keysAt('song1', 4)['meta/title']).toBe('Four');
    expect(() => s.room.keysAt('song1', 9)).toThrow('Bad version');
  });

  test('keys added later are gone in earlier versions', async () => {
    const s = await setup();
    expect(s.room.order(s.owner, LIVE_PROTOCOL, 'song1', { id: 'x', ops: [{ k: 'meta/artist', v: 'Band' }] }).ok).toBe(true);
    expect(s.room.order(s.owner, LIVE_PROTOCOL, 'song1', { id: 'y', ops: [{ k: 'meta/artist' }] }).ok).toBe(true);
    expect(s.room.keysAt('song1', 0)['meta/artist']).toBeUndefined();
    expect(s.room.keysAt('song1', 1)['meta/artist']).toBe('Band');
    expect(s.room.keysAt('song1', 2)['meta/artist']).toBeUndefined();
  });
});

describe('songs list', () => {
  test('each song’s newest version, who made it and when; still there after pruning', async () => {
    const s = await setup();
    const { token } = await s.room.invite(s.owner);
    const { member: band } = await s.room.join(token, profile('band'));
    const edit = (by: typeof band, song: string, id: string, agent?: 'claude') =>
      expect(s.room.order(by, LIVE_PROTOCOL, song, { id, ops: [{ k: 'meta/title', v: id }], author: { agent } }).ok).toBe(true);
    s.tick(1000);
    s.room.addSong(s.owner, 'song2', keysToObject(s.keys));
    s.room.addSong(s.owner, 'song3', keysToObject(s.keys));
    edit(s.owner, 'song1', 'a');
    s.tick(5000);
    edit(band, 'song1', 'b');
    s.tick(5000);
    edit(band, 'song2', 'c', 'claude');
    const heads = [
      { id: 'song1', seq: 2, user: band.id, at: 1_006_000 },
      { id: 'song2', seq: 1, user: band.id, agent: 'claude' as const, at: 1_011_000 },
      { id: 'song3', seq: 0 },
    ];
    expect(s.room.songHeads()).toEqual(heads);
    // It says what the newest editing session of each song says.
    for (const h of heads.slice(0, 2)) {
      const last = s.room.history(h.id)[0]!;
      expect({ id: h.id, seq: last.to, user: last.user, ...(last.agent ? { agent: last.agent } : {}), at: last.end } as object).toEqual(h);
    }
    // Upkeep keeps every song's latest batches, so the last editor stays known however old the edit.
    s.tick(1000 * 86_400_000);
    s.room.prune();
    expect(s.room.songHeads()).toEqual(heads);
  });
});

describe('a socket that never says hello', () => {
  const socket = () => {
    const closed: [number, string][] = [];
    const conn: Conn = { send: () => {}, close: (code, reason) => void closed.push([code, reason]), state: null };
    return { conn, closed };
  };

  test('is closed after a while, pings or not; one that said hello stays', async () => {
    const silent = socket();
    const member = socket();
    expectHello(silent.conn, 20);
    expectHello(member.conn, 20);
    await new Hub(new Room(sqlite()), () => []).message(silent.conn, '{"t":"ping"}');
    member.conn.state = { member: 'm', protocol: 1, subs: [] };
    expect(silent.closed).toEqual([]);
    await new Promise((r) => setTimeout(r, 60));
    expect(silent.closed).toEqual([[4008, 'hello']]);
    expect(member.closed).toEqual([]);
  });
});
