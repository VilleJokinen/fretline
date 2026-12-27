// Shared songs on accounts (docs/29): the app's sync client and shared-songs store against the
// real sync server code, in process (apps/sync/test/rooms-world.ts).

import { afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import type { Song } from '@fretline/song-core';
import { LIVE_PROTOCOL } from '@fretline/song-core/live';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';
import { DAY, world } from '../../sync/test/rooms-world.ts';
import {
  accountRooms,
  addToRoom,
  createShared,
  deviceShared,
  joinShared,
  listInvites,
  parseInvite,
  revokeInvite,
  ShareError,
  transferRoom,
  type Session,
  type SharedSong,
} from '../src/shared/client.ts';
import { MemoryStore } from '../src/settings/settings.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let mod: typeof import('../src/shared/shared.svelte.ts');
beforeAll(async () => {
  mod = await import('../src/shared/shared.svelte.ts');
});

const SERVER = 'http://localhost:8787';
const profile = (n: string) => ({ id: n.padEnd(16, '1'), name: n, color: '#e8a34c' });

let w: Awaited<ReturnType<typeof world>>;
const realFetch = globalThis.fetch;
beforeEach(async () => {
  w = await world();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => w.handle(new Request(url, init))) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const sessionOf = async (email: string): Promise<Session & { id: string }> => {
  const s = await w.signIn(email);
  return { server: SERVER, token: s.token, id: s.id };
};

async function rejects(p: Promise<unknown>, status: number): Promise<ShareError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ShareError);
    expect((e as ShareError).status).toBe(status);
    return e as ShareError;
  }
  throw new Error('expected a rejection');
}

/** Ville (Bands) shares a song; Mikko (free) joins. */
async function band() {
  const ville = await sessionOf('ville@example.com');
  await w.giveBands(ville.id);
  const mikko = await sessionOf('mikko@example.com');
  const { shared, link } = await createShared(SERVER, profile('ville'), baseSong(), undefined, ville);
  const [joined] = await joinShared(parseInvite(link)!, profile('mikko'), mikko);
  return { ville, mikko, shared, joined: joined!, link };
}

describe('client', () => {
  test('sharing needs an account with Bands; joining needs an account', async () => {
    await rejects(createShared(SERVER, profile('a'), baseSong()), 401);
    const a = await sessionOf('a@example.com');
    const e = await rejects(createShared(SERVER, profile('a'), baseSong(), undefined, a), 402);
    expect(e.message).toMatch(/Bands/);
    await w.giveBands(a.id);
    const { link } = await createShared(SERVER, profile('a'), baseSong(), undefined, a);
    await rejects(joinShared(parseInvite(link)!, profile('b')), 401);
    const b = await sessionOf('b@example.com');
    const [rec] = await joinShared(parseInvite(link)!, profile('b'), b);
    expect(rec).toMatchObject({ role: 'editor', server: SERVER });
    expect(rec!.me).toBeUndefined();
  });

  test('a session for another server is not sent', async () => {
    const a = await sessionOf('a@example.com');
    await w.giveBands(a.id);
    await rejects(createShared(SERVER, profile('a'), baseSong(), undefined, { ...a, server: 'https://elsewhere.example' }), 401);
  });

  test('a new device gets the account’s rooms, as the same member', async () => {
    const b = await band();
    const rooms = await accountRooms(b.mikko);
    expect(rooms).toEqual([{ room: b.shared.room, member: profile('mikko').id, role: 'editor' }]);
    // The new device has its own profile id; the record remembers the member id.
    const [rec] = await deviceShared(b.mikko, b.shared.room, profile('laptop'));
    expect(rec).toMatchObject({ id: b.shared.id, role: 'editor', me: profile('mikko').id });
  });

  test('the owner lists and revokes invites, and hands the room over', async () => {
    const b = await band();
    const invites = await listInvites(b.shared);
    expect(invites).toHaveLength(1);
    expect(await revokeInvite(b.shared, invites[0]!.id)).toEqual([]);
    const c = await sessionOf('c@example.com');
    await rejects(joinShared(parseInvite(b.link)!, profile('c'), c), 403);
    const members = await transferRoom(b.shared, profile('mikko').id);
    expect(members.find((m) => m.role === 'owner')!.id).toBe(profile('mikko').id);
    await rejects(listInvites(b.shared), 403);
  });
});

/** Just enough of App for the shared-songs store. */
function fakeApp(session: () => Session | null, p = profile('mikko')) {
  const notices: string[] = [];
  const added: { title: string }[] = [];
  const summed: { id: string; song?: Song; stamp?: string }[] = [];
  const app = {
    settings: { profile: p, sharing: { server: SERVER, createToken: '' } },
    summaries: { changed: (id: string, have?: { song: Song; stamp: string }) => void summed.push({ id, ...have }) },
    account: { session: async () => session() },
    editing: false,
    current: null,
    editCaret: null,
    songData: null,
    entries: [],
    notify: (m: string) => void notices.push(m),
    refreshLibrary: async () => {},
    addSong: async (song: { meta: { title: string } }) => added.push({ title: song.meta.title }) > 0,
    sharedForgotten: async () => {},
    sharedStateChanged: (_s: string, why?: string) => void (why && notices.push(why)),
  };
  return { app, notices, added, summed };
}

/** The open song's connection. The store tells it the caret 100 ms after a change, which can be in a later test. */
const fakeConn = (is: object) => ({ presence() {}, close() {}, ...is }) as never;

describe('shared-songs store', () => {
  test('after signing in on a new device, the account’s shared songs arrive', async () => {
    const b = await band();
    const f = fakeApp(() => b.mikko, profile('laptop'));
    const store = new mod.SharedSongs(f.app as never, new MemoryStore());
    expect(await store.fromAccount()).toBe(1);
    expect(store.list).toEqual([expect.objectContaining({ id: b.shared.id, me: profile('mikko').id })]);
    // Nothing new the second time.
    expect(await store.fromAccount()).toBe(0);
  });

  test('a device from before accounts is tied to the account on sign-in', async () => {
    const b = await band();
    // Mikko's member is tied already; a legacy device of someone else is not, and fromAccount links it.
    const room = w.roomFor(b.shared.room).room;
    const owner = room.members().find((m) => m.role === 'owner')!;
    const { key } = await room.join((await room.invite(owner, {})).token, profile('olddevice'));
    const old: SharedSong = { ...b.joined, key, role: 'editor' };
    const store = new mod.SharedSongs(fakeApp(() => null).app as never, new MemoryStore());
    store['list'] = [old];
    const pekka = await sessionOf('pekka@example.com');
    (store as unknown as { app: ReturnType<typeof fakeApp>['app'] }).app.account.session = async () => pekka;
    await store.fromAccount();
    expect(await w.index.roomsOf(pekka.id)).toEqual([{ room: b.shared.room, member: profile('olddevice').id, role: 'editor' }]);
  });

  test('removed from a room: the last copy becomes a personal song', async () => {
    const b = await band();
    const f = fakeApp(() => b.mikko);
    const mem = new MemoryStore();
    const store = new mod.SharedSongs(f.app as never, mem);
    store['list'] = [b.joined];
    mem.set(`shared.cache.${b.joined.id}`, JSON.stringify(baseSong()));
    await w.call('DELETE', `/api/rooms/${b.shared.room}/members/${profile('mikko').id}`, { key: b.shared.key });
    await store['lostAccess'](b.joined.id, 'You were removed from this room.');
    expect(store.list).toEqual([]);
    expect(f.added).toEqual([{ title: `${baseSong().meta.title} (from shared)` }]);
    expect(f.notices.at(-1)).toMatch(/no longer in the band for “Shared song”.*Your last copy is open/);
  });

  test('signed out everywhere: a signed-in device gets a new key instead of a copy', async () => {
    const b = await band();
    const f = fakeApp(() => b.mikko);
    const store = new mod.SharedSongs(f.app as never, new MemoryStore());
    store['list'] = [b.joined];
    const fresh = await sessionOf('mikko@example.com');
    (f.app.account as { session: () => Promise<Session> }).session = async () => fresh;
    await store['lostAccess'](b.joined.id, 'Signed out everywhere: sign in again to keep editing.');
    expect(store.list).toHaveLength(1);
    expect(store.list[0]!.key).not.toBe(b.joined.key);
    expect(f.added).toEqual([]);
  });

  /** Mikko's store with the band's two songs, both cached here. */
  async function twoSongs(who: 'ville' | 'mikko' = 'mikko') {
    const b = await band();
    const second = await addToRoom(b.shared, baseSong());
    const f = fakeApp(() => b[who], profile(who));
    const mem = new MemoryStore();
    const store = new mod.SharedSongs(f.app as never, mem);
    const base = who === 'ville' ? b.shared : b.joined;
    store['list'] = [
      { ...base, title: 'One' },
      { ...second, key: base.key, role: base.role, title: 'Two' },
    ];
    for (const x of store.list) mem.set(`shared.cache.${x.id}`, JSON.stringify(baseSong()));
    return { ...b, ...f, second, store, mem, room: w.roomFor(b.shared.room).room };
  }

  test('the last copy stays here when the library can’t take it', async () => {
    const t = await twoSongs();
    (t.app as { addSong: unknown }).addSong = async () => false;
    await w.call('DELETE', `/api/rooms/${t.shared.room}/members/${profile('mikko').id}`, { key: t.shared.key });
    await t.store['lostAccess'](t.joined.id, 'You were removed from this room.');
    expect(t.store.list).toHaveLength(2);
    expect(await t.store.cached(t.joined.id)).not.toBeNull();
    expect(t.notices.at(-1)).toMatch(/couldn’t be saved/);
  });

  test('a song a bandmate takes out of the band leaves a copy', async () => {
    const t = await twoSongs();
    await t.store['roomSongChanged'](t.joined, t.second.song, true);
    expect(t.store.list.map((x) => x.title)).toEqual(['One']);
    expect(t.added).toHaveLength(1);
    expect(t.notices).toEqual(['“Two” was removed from the band. Your last copy is among your own songs.']);
  });

  test('the owner removes one song, not the band; the last one takes the room with it', async () => {
    const t = await twoSongs('ville');
    // One this device hasn't heard of counts too.
    const third = await addToRoom(t.shared, baseSong());
    await t.store.leave(t.shared.id);
    expect(new Set(t.room.songs().map((s) => s.id))).toEqual(new Set([t.second.song, third.song]));
    await t.store.leave(t.second.id);
    expect(t.room.songs()).toHaveLength(1);
    expect(t.store.list).toEqual([]);
    t.store['list'] = [third];
    await t.store.leave(third.id);
    expect(t.room.exists).toBe(false);
    expect(t.notices).toEqual([]);
  });

  test('leaving a band takes all its songs from this device', async () => {
    const t = await twoSongs();
    await t.store.leave(t.second.id);
    expect(t.room.members()).toHaveLength(1);
    expect(t.store.list).toEqual([]);
    expect(t.notices).toEqual([]);
  });

  test('a new key keeps the songs’ titles and markers', async () => {
    const t = await twoSongs();
    t.store['update'](t.joined.id, { seen: 3, latest: 3 });
    await t.store['lostAccess'](t.joined.id, 'Signed out everywhere: sign in again to keep editing.');
    expect(t.store.list.map((x) => x.title)).toEqual(['One', 'Two']);
    expect(t.store.list[0]).toMatchObject({ seen: 3 });
    expect(t.store.list[0]!.key).not.toBe(t.joined.key);
  });

  test('a library song that isn’t open can be shared (the library gives bytes)', async () => {
    const ville = await sessionOf('ville@example.com');
    await w.giveBands(ville.id);
    const f = fakeApp(() => ville, profile('ville'));
    const entry = { id: 'mine', title: 'Mine', format: 'json' };
    const moved: string[] = [];
    Object.assign(f.app, {
      library: { read: async () => ({ entry, data: new TextEncoder().encode(JSON.stringify(baseSong())) }) },
      moveToShared: async (e: { id: string }) => void moved.push(e.id),
    });
    const store = new mod.SharedSongs(f.app as never, new MemoryStore());
    store.startEntry = entry as never;
    await store.shareStarted();
    expect(store.error).toBeNull();
    expect(moved).toEqual(['mine']);
  });

  test('leaving a song keeps the newest version here, own edits included', async () => {
    const t = await twoSongs();
    const song = { ...baseSong(), meta: { ...baseSong().meta, title: 'Edited' } };
    t.store.conn = fakeConn({ shared: t.joined, doc: { seq: 4, song } });
    t.store.disconnect();
    expect(JSON.parse((await t.store.cached(t.joined.id))!).meta.title).toBe('Edited');
  });

  test('the offline copy has a stamp of its own for each version, which the song’s summary goes by', async () => {
    const t = await twoSongs();
    const stamp = (id: string) => t.store.entries().find((e) => e.id === id)!.stamp;
    // Copies from before there were stamps: one is given when the summary is first made.
    expect(stamp(t.joined.id)).toBeUndefined();
    const read = (await t.store.stampedCopy(t.store.entries()[0]!))!;
    expect(read.entry.stamp).toBe(stamp(t.joined.id)!);
    expect(JSON.parse(read.data).meta.title).toBe('Test');
    expect((await t.store.stampedCopy(t.store.entries()[0]!))!.entry.stamp).toBe(read.entry.stamp!);

    const song = { ...baseSong(), tempo: 90 };
    t.store.conn = fakeConn({ shared: t.joined, doc: { seq: 4, song } });
    t.store['writeCache'](t.joined.id, song);
    expect(stamp(t.joined.id)).not.toBe(read.entry.stamp);
    expect(t.summed).toEqual([{ id: t.joined.id, song, stamp: stamp(t.joined.id)! }]);
    // Not written yet, but the stamp is never handed out with the version before.
    expect(JSON.parse((await t.store.stampedCopy(t.store.entries()[0]!))!.data).tempo).toBe(90);
    // Leaving it stores the version that was summed up already.
    t.store.disconnect();
    expect(t.summed).toHaveLength(1);
    expect(t.mem.get('shared')).toContainEqual(expect.objectContaining({ id: t.joined.id, copy: t.summed[0]!.stamp }));
    // Without a copy there is nothing to go by.
    t.mem.set(`shared.cache.${t.second.id}`, null);
    expect(await t.store.stampedCopy(t.store.entries()[1]!)).toBeNull();
  });

  /** Two bands (two songs and one) in Mikko's list, all seen; Ville then edits one song of the first. Counts the calls. */
  async function markers() {
    const b = await band();
    const other = await createShared(SERVER, profile('ville'), baseSong(), undefined, b.ville);
    const [solo] = await joinShared(parseInvite(other.link)!, profile('mikko'), b.mikko);
    const second = await addToRoom(b.shared, baseSong());
    const f = fakeApp(() => b.mikko);
    const store = new mod.SharedSongs(f.app as never, new MemoryStore());
    const mine = (r: SharedSong): SharedSong => ({ ...r, key: b.joined.key, role: 'editor', seen: 0, latest: 0 });
    store['list'] = [mine(b.joined), mine(second), { ...solo!, seen: 0, latest: 0 }];
    const room = w.roomFor(b.shared.room).room;
    const ville = room.members().find((m) => m.role === 'owner')!;
    const edit = (id: string, agent?: 'claude') =>
      room.order(ville, LIVE_PROTOCOL, second.song, { id, ops: [{ k: 'meta/title', v: id }], author: { agent } });
    edit('one');
    const calls: string[] = [];
    const pass = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(url.split(/\/rooms\/[^/]+\//)[1]!.replace(/^history\/.*/, 'history'));
      return pass(url, init);
    }) as typeof fetch;
    const seen = () => store.list.map((x) => [store.isChanged(x), x.changedBy, x.changedAt]);
    return { ...b, store, second, solo: solo!, room, edit, calls, seen };
  }

  test('changed markers: one call per band, however many songs', async () => {
    const m = await markers();
    await m.store.checkChanges(true);
    expect(m.calls).toEqual(['songs/list', 'songs/list']);
    const changed = [true, 'ville', w.now()];
    expect(m.seen()).toEqual([[false, undefined, undefined], changed, [false, undefined, undefined]]);
    // At most every 2 minutes unless asked for.
    await m.store.checkChanges();
    expect(m.calls).toHaveLength(2);
    m.edit('two', 'claude');
    await m.store.checkChanges(true);
    expect(m.store.list[1]).toMatchObject({ seen: 0, latest: 2, changedBy: 'Claude (for ville)' });
    // The song open here needs no asking, nor does a band with nothing else in it.
    m.calls.length = 0;
    m.store.conn = fakeConn({ shared: { id: m.solo.id } });
    await m.store.checkChanges(true);
    expect(m.calls).toEqual(['songs/list']);
    // One band gone (or unreachable) doesn't stop the others.
    m.room.deleteAll(null);
    m.store.conn = null;
    m.calls.length = 0;
    await m.store.checkChanges(true);
    expect(m.calls).toEqual(['songs/list', 'songs/list']);
    expect(m.store.list).toHaveLength(3);
  });

  test('changed markers on a server without the songs list: each song’s history, the same result', async () => {
    const m = await markers();
    const pass = globalThis.fetch;
    // What a server from before the songs list answers: it takes the call for "add a song" and finds none.
    for (const [status, error] of [
      [400, 'Bad song id.'],
      [403, 'Viewers cannot add songs.'],
    ] as const) {
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        const res = await pass(url, init);
        return url.endsWith('/songs/list') ? Response.json({ error }, { status }) : res;
      }) as typeof fetch;
      m.calls.length = 0;
      m.edit(`edit ${status}`);
      await m.store.checkChanges(true);
      expect(m.calls).toEqual(['songs/list', 'history', 'history', 'songs/list', 'history']);
      expect(m.seen()).toEqual([
        [false, undefined, undefined],
        [true, 'ville', w.now()],
        [false, undefined, undefined],
      ]);
      expect(m.store.list[1]!.latest).toBe(m.room.seqOf(m.second.song)!);
    }
  });

  test('a band’s page: who changed what last, who is in it, also for the song that is open', async () => {
    const m = await markers();
    const { room } = m.shared;
    await m.store.checkChanges(true);
    expect(m.store.changes(room)).toEqual([expect.objectContaining({ who: 'ville', by: profile('ville').id, at: w.now() })]);
    const band = m.store.rooms.find((b) => b.room === room)!;
    expect(m.store.peopleIn(band).map((p) => [p.name, p.role, p.you])).toEqual([
      ['mikko', 'editor', true],
      ['ville', 'owner', false],
    ]);
    // The open song is asked about too when its band's page is there; what is seen of it stays as it was.
    m.store.conn = fakeConn({ shared: m.store.list[1], state: 'online' });
    const before = m.store.list[1]!;
    w.tick(60_000);
    m.edit('three', 'claude');
    m.calls.length = 0;
    await m.store.checkChanges(true, room);
    expect(m.calls).toEqual(['songs/list']);
    expect(m.store.list[1]).toMatchObject({
      changedBy: 'Claude (for ville)',
      changedAt: w.now(),
      latest: before.latest,
      seen: before.seen,
    });
    // An older answer that arrives late changes nothing.
    m.store['changedNow'](before.id, { user: 'x', at: 1 }, []);
    expect(m.store.list[1]!.changedBy).toBe('Claude (for ville)');
  });

  test('a name for the band is this device’s own, and new songs of the band get it', async () => {
    const t = await twoSongs();
    const { room } = t.shared;
    const name = () => t.store.rooms.find((b) => b.room === room)!.name;
    const calls: string[] = [];
    const pass = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => (calls.push(url), pass(url, init))) as typeof fetch;
    t.store.rename(room, '  Night Ferry ');
    expect(name()).toBe('Night Ferry');
    expect(calls).toEqual([]);
    expect(t.mem.get('shared')).toContainEqual(expect.objectContaining({ called: 'Night Ferry' }));
    t.store['add']([{ ...t.second, id: 'shared-new', song: 'new', key: t.joined.key }]);
    expect(t.store.list.map((x) => x.called)).toEqual(['Night Ferry', 'Night Ferry', 'Night Ferry']);
    t.store.rename(room, '');
    expect(name()).toBe('A band');
    expect(mod.bandName({ role: 'editor', band: { owner: 'Mika', color: '', members: 2 } })).toBe('Mika’s band');
  });

  test('one invite link per band to copy, until links are revoked', async () => {
    const t = await twoSongs('ville');
    const { room } = t.shared;
    const link = await t.store.linkTo(room);
    expect(await t.store.linkTo(room)).toBe(link);
    // The window of a band whose songs aren't open: its people, its links, its owner's say.
    t.store.manage(t.shared.id);
    await t.store.checkChanges(true, room);
    expect(t.store.targetPeople.map((p) => p.name).sort()).toEqual(['mikko', 'ville']);
    await t.store.loadInvites();
    for (const i of t.store.invites!) await t.store.revokeInvite(i.id);
    expect(await t.store.linkTo(room)).not.toBe(link);
    await t.store.removeMember(profile('mikko').id);
    expect(t.room.members().map((p) => p.name)).toEqual(['ville']);
    expect(t.store.targetPeople.map((p) => p.name)).toEqual(['ville']);
    expect(t.notices.filter((n) => !/open invite links stopped/.test(n))).toEqual([]);
  });

  test('a link is copied again only while it is as good as a new one', async () => {
    const start = Date.now();
    const at = (ms: number) => (w.tick(start + ms - Math.max(start, w.now())), setSystemTime(start + ms));
    w.tick(start - w.now());
    setSystemTime(start);
    try {
      const own = await twoSongs('ville');
      const { room } = own.shared;
      // Just made: the same one. Later the owner's app asks the server.
      const link = await own.store.linkTo(room);
      at(30_000);
      expect(await own.store.linkTo(room)).toBe(link);
      at(3_600_000);
      expect(await own.store.linkTo(room)).toBe(link);
      // Someone joined with it: no longer for 10 people.
      await joinShared(parseInvite(link)!, profile('pekka'), await sessionOf('pekka@example.com'));
      const second = await own.store.linkTo(room);
      expect(second).not.toBe(link);
      // Its week is nearly over.
      at(3_600_000 + 2 * DAY);
      const third = await own.store.linkTo(room);
      expect(third).not.toBe(second);
      // Closed on another device.
      at(2 * 3_600_000 + 2 * DAY);
      for (const i of await listInvites(own.shared)) await revokeInvite(own.shared, i.id);
      expect(await own.store.linkTo(room)).not.toBe(third);
      // An editor can't see the server's list, and can't close links: theirs is copied again for a day.
      const f = fakeApp(() => own.mikko);
      const mikko = new mod.SharedSongs(f.app as never, new MemoryStore());
      mikko['list'] = [own.joined];
      const theirs = await mikko.linkTo(room);
      at(2 * 3_600_000 + 2 * DAY + 30_000);
      expect(await mikko.linkTo(room)).toBe(theirs);
      at(3 * 3_600_000 + 2 * DAY);
      expect(await mikko.linkTo(room)).toBe(theirs);
      at(2 * 3_600_000 + 3 * DAY);
      expect(await mikko.linkTo(room)).not.toBe(theirs);
    } finally {
      setSystemTime();
    }
  });

  test('who may invite: not a listener, nor where this device is shut out', async () => {
    const t = await twoSongs();
    expect(t.store.mayInvite(t.store.list[0]!)).toBe(true);
    expect(t.store.mayInvite({ ...t.store.list[0]!, role: 'viewer' })).toBe(false);
    t.room.deleteAll(null);
    await t.store.checkChanges(true, t.shared.room);
    expect(t.store.mayInvite(t.store.list[0]!)).toBe(false);
  });

  test('the owner deletes the band for everyone', async () => {
    const t = await twoSongs('ville');
    expect(await t.store.deleteBand(t.shared.room)).toBe(true);
    expect(t.room.exists).toBe(false);
    expect(t.store.list).toEqual([]);
    expect(t.store.people).toEqual({});
  });

  test('a band the server doesn’t answer for, and one that shut this device out', async () => {
    const t = await twoSongs();
    const { room } = t.shared;
    const pass = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await t.store.checkChanges(true, room);
    expect(t.store.reach).toEqual({ [room]: 'away' });
    globalThis.fetch = pass;
    await t.store.checkChanges(true, room);
    expect(t.store.reach).toEqual({});
    t.room.deleteAll(null);
    await t.store.checkChanges(true, room);
    expect(t.store.reach).toEqual({ [room]: 'lost' });
  });

  test('read-only rooms say why editing is off', async () => {
    const b = await band();
    w.tick(400 * DAY);
    const e = await rejects(
      fetch(`${SERVER}/api/rooms/${b.shared.room}/invites`, { method: 'POST', body: JSON.stringify({ key: b.shared.key }) }).then(
        async (r) => {
          if (!r.ok) throw new ShareError(((await r.json()) as { error: string }).error, r.status);
        },
      ),
      403,
    );
    expect(e.message).toMatch(/read-only/);
  });
});

describe('the default sync server', () => {
  test('an empty address uses the default, which comes from VITE_SYNC_SERVER and is empty unless set', async () => {
    const { DEFAULT_SYNC_SERVER, serverUrl } = await import('../src/shared/client.ts');
    expect(DEFAULT_SYNC_SERVER).toBe((process.env.VITE_SYNC_SERVER ?? '').trim());
    if (!DEFAULT_SYNC_SERVER) expect(() => serverUrl('')).toThrow('Set the sync server address');
    expect(serverUrl('', 'https://sync.example.com/')).toBe('https://sync.example.com');
    expect(serverUrl('my.server', 'https://sync.example.com')).toBe('https://my.server');
    expect(() => serverUrl('', 'http://plain.example.com')).toThrow('https://');
  });
});
