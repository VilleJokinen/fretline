// Shared songs on accounts (docs/29): the app's sync client and shared-songs store against the
// real sync server code, in process (apps/sync/test/rooms-world.ts).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';
import { DAY, world } from '../../sync/test/rooms-world.ts';
import {
  accountRooms,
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
  const app = {
    settings: { profile: p, sharing: { server: SERVER, createToken: '' } },
    account: { session: async () => session() },
    editing: false,
    current: null,
    editCaret: null,
    songData: null,
    entries: [],
    notify: (m: string) => void notices.push(m),
    refreshLibrary: async () => {},
    addSong: async (song: { meta: { title: string } }) => void added.push({ title: song.meta.title }),
    sharedForgotten: async () => {},
    sharedStateChanged: (_s: string, why?: string) => void (why && notices.push(why)),
  };
  return { app, notices, added };
}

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
