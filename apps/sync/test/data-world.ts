// The real Worker (src/worker.ts) over fake bindings: D1 and each room's SQLite on bun:sqlite, R2
// as Maps. For tests that have to look at every place the server stores something.

import { Database } from 'bun:sqlite';
import { mock, spyOn } from 'bun:test';
import { LIVE_PROTOCOL } from '@fretline/song-core/live';
import { signWebhook } from '../src/billing/webhook.ts';
import { fakeD1 } from './d1-shim.ts';
import { profile, songKeys } from './rooms-world.ts';

void mock.module('cloudflare:workers', () => ({
  waitUntil: () => {},
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
// workerd's own; take uploads pipe through it.
(globalThis as Record<string, unknown>).FixedLengthStream ??= class {
  constructor() {
    return new TransformStream();
  }
};
(globalThis as Record<string, unknown>).WebSocketRequestResponsePair ??= class {};

const SECRET = 'whsec_' + btoa('test-secret-not-a-real-one-32byt');
export const ADMIN = 'support-token-of-at-least-32-characters';

export class Bucket {
  objects = new Map<string, Uint8Array>();
  /** Set to make every delete fail, or to run something while one is under way. */
  onDelete: (() => void | Promise<void>) | null = null;
  async put(key: string, body: ReadableStream | Uint8Array | string) {
    this.objects.set(key, new Uint8Array(await new Response(body as ConstructorParameters<typeof Response>[0]).arrayBuffer()));
  }
  async get(key: string) {
    const b = this.objects.get(key);
    if (!b) return null;
    return { body: new Response(new Uint8Array(b)).body!, size: b.length, text: async () => new TextDecoder().decode(b) };
  }
  async head(key: string) {
    return this.objects.has(key) ? {} : null;
  }
  async delete(keys: string | string[]) {
    await this.onDelete?.();
    for (const k of [keys].flat()) this.objects.delete(k);
  }
  async list({ prefix = '' }: { prefix?: string } = {}) {
    return { objects: [...this.objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
  }
}

export interface Socket {
  sent: { t: string; code?: string }[];
  closed: boolean;
  say(msg: unknown): Promise<void>;
}

type RoomObject = import('../src/worker.ts').RoomObject;

export async function dataWorld() {
  const { default: worker, RoomObject } = await import('../src/worker.ts');
  const mails: string[] = [];
  const logs = spyOn(console, 'log').mockImplementation((line: unknown) => void mails.push(String(line)));
  const d1 = fakeD1();
  d1.raw.run('PRAGMA foreign_keys = ON'); // as D1 has it
  const takes = new Bucket();
  const backups = new Bucket();
  const rooms = new Map<string, { object: RoomObject; db: Database; sockets: unknown[]; down: boolean }>();
  let made = 0;
  const env = {
    ACCOUNTS: d1,
    TAKES: takes,
    BACKUPS: backups,
    DEV: '1',
    MAIL_TRANSPORT: 'dev',
    JURISDICTION: 'none',
    ADMIN_TOKEN: ADMIN,
    POLAR_WEBHOOK_SECRET: SECRET,
    POLAR_PRODUCTS: 'pro-id=pro,bands-id=bands',
  } as Record<string, unknown>;

  const room = (id: string) => {
    let r = rooms.get(id);
    if (r) return r;
    const db = new Database(':memory:');
    const sockets: unknown[] = [];
    const ctx = {
      id: { toString: () => id },
      storage: {
        sql: { exec: (q: string, ...b: never[]) => ({ toArray: () => db.query(q).all(...b) }) },
        transactionSync: <T>(fn: () => T) => db.transaction(fn)(),
        getAlarm: async () => null,
        setAlarm: async () => {},
        deleteAlarm: async () => {},
        deleteAll: async () => {
          for (const t of db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
            db.run(`DROP TABLE ${t.name}`);
        },
      },
      getWebSockets: () => sockets,
      setWebSocketAutoResponse: () => {},
      acceptWebSocket: () => {},
    };
    r = { object: new RoomObject(ctx as never, env as never), db, sockets, down: false };
    rooms.set(id, r);
    return r;
  };
  env.ROOMS = {
    newUniqueId: () => String(++made).padStart(64, '0'),
    idFromString: (s: string) => {
      if (!/^[0-9a-f]{64}$/.test(s)) throw new Error('bad id');
      return s;
    },
    get: (id: { toString(): string }) => {
      const r = room(String(id));
      return {
        fetch: (req: Request) => (r.down ? Promise.resolve(Response.json({}, { status: 500 })) : r.object.fetch(req)),
      };
    },
  };

  let ips = 0;
  const call = async (
    method: string,
    path: string,
    o: { body?: unknown; raw?: Uint8Array | string; token?: string; headers?: Record<string, string> } = {},
  ) => {
    const body = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    const res = await worker.fetch(
      new Request(`https://sync.example${path}`, {
        method,
        headers: {
          'CF-Connecting-IP': `10.0.${ips >> 8}.${ips++ & 255}`,
          ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
          ...(typeof body === 'string' || body === undefined ? {} : { 'Content-Length': String(body.length) }),
          ...o.headers,
        },
        ...(body === undefined ? {} : { body: body as ConstructorParameters<typeof Request>[1] extends { body?: infer B } ? B : never }),
      }),
      env as never,
    );
    const text = await res.text();
    let json: Record<string, any> = {};
    try {
      json = JSON.parse(text) as Record<string, any>;
    } catch {
      /* audio */
    }
    return { status: res.status, body: json };
  };

  const mailedCode = () => /^\s+(\d{6})$/m.exec(mails.filter((m) => m.startsWith('[dev mail]')).at(-1)!)![1]!;

  const signIn = async (email: string, label = 'Windows app') => {
    await call('POST', '/api/auth/start', { body: { email } });
    const r = await call('POST', '/api/auth/verify', { body: { email, code: mailedCode(), device: { label } } });
    if (r.status !== 200) throw new Error(`sign-in: ${r.status} ${r.body.error}`);
    return { token: r.body.token as string, id: r.body.account.id as string, email };
  };

  /** A Polar webhook, signed. */
  const polar = async (type: string, data: Record<string, unknown>) => {
    const raw = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
    const id = `msg_${Math.random().toString(36).slice(2)}`;
    const ts = Math.floor(Date.now() / 1000);
    return call('POST', '/api/billing/polar', {
      raw,
      headers: { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': await signWebhook(SECRET, id, ts, raw) },
    });
  };

  const admin = (path: string, body: unknown = {}) => call('POST', path, { body, token: ADMIN });

  const share = async (token: string, who: string) => {
    const r = await call('POST', '/api/rooms', { token, body: { profile: profile(who), song: { id: 'song1', keys: songKeys() } } });
    if (r.status !== 200) throw new Error(`share: ${r.status} ${r.body.error}`);
    return r.body as { room: string; key: string; invite: { token: string } };
  };
  const join = async (roomId: string, invite: string, token: string, who: string) => {
    const r = await call('POST', `/api/rooms/${roomId}/join`, { token, body: { invite, profile: profile(who) } });
    if (r.status !== 200) throw new Error(`join: ${r.status} ${r.body.error}`);
    return r.body.key as string;
  };
  const upload = (roomId: string, key: string, take: string) =>
    call('PUT', `/api/rooms/${roomId}/takes/song1/${take}`, {
      token: key,
      raw: new Uint8Array(100).fill(7),
      headers: { 'X-Take': JSON.stringify({ track: 'gtr', name: `Take ${take}`, startMs: 0, durationMs: 1000 }) },
    });

  /** A live connection to a room, as the app makes one. */
  const socket = async (roomId: string, key: string): Promise<Socket> => {
    const r = room(roomId);
    let attached: unknown = null;
    const s: Socket = { sent: [], closed: false, say: async (msg) => r.object.webSocketMessage(ws as never, JSON.stringify(msg)) };
    const ws = {
      send: (m: string) => s.sent.push(JSON.parse(m) as Socket['sent'][number]),
      close: () => {
        s.closed = true;
        r.sockets.splice(r.sockets.indexOf(ws), 1);
      },
      serializeAttachment: (v: unknown) => (attached = v),
      deserializeAttachment: () => attached,
    };
    r.sockets.push(ws);
    await s.say({ t: 'hello', key, protocol: LIVE_PROTOCOL, have: { song1: 0 } });
    return s;
  };

  const rows = (db: Database) =>
    (db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).flatMap(({ name }) =>
      (db.query(`SELECT * FROM ${name}`).all() as Record<string, unknown>[]).map((r) => [name, r] as const),
    );
  /** Where `needle` is stored now: "d1.table", "room.table", "takes:key". Not the backups bucket. */
  const find = (needle: string): string[] => {
    const found = new Set<string>();
    for (const [t, r] of rows(d1.raw)) if (JSON.stringify(r).includes(needle)) found.add(`d1.${t}`);
    for (const { db } of rooms.values()) for (const [t, r] of rows(db)) if (JSON.stringify(r).includes(needle)) found.add(`room.${t}`);
    for (const [k, v] of takes.objects) if (k.includes(needle) || new TextDecoder().decode(v).includes(needle)) found.add(`takes:${k}`);
    return [...found].sort();
  };

  const sql = <T = Record<string, unknown>>(q: string, ...b: string[]) => d1.raw.query(q).all(...b) as T[];

  return {
    d1,
    takes,
    backups,
    rooms,
    room,
    call,
    signIn,
    mailedCode,
    polar,
    admin,
    share,
    join,
    upload,
    socket,
    find,
    sql,
    restore: () => logs.mockRestore(),
  };
}

export type DataWorld = Awaited<ReturnType<typeof dataWorld>>;

export const ALICE = 'alice.deletes@example.com';
const DAY = 24 * 3600_000;

/**
 * One account with everything an account can have: Pro and Bands bought through Polar, two
 * sessions, a band it owns (with a bandmate) and one it joined, takes, a note and edits in both,
 * an invite, cloud backup of songs (one deleted) and a take, a quota set by support, and a sign-in
 * code still waiting.
 */
export async function fullAccount(w: DataWorld) {
  const alice = await w.signIn(ALICE);
  const bob = await w.signIn('bob@example.com');
  const carol = await w.signIn('carol@example.com');
  const second = await w.signIn(ALICE, 'Browser (Firefox)');
  const customer = { id: 'cus_alice', email: ALICE, external_id: alice.id };
  const now = new Date().toISOString();
  await w.polar('order.paid', {
    id: 'order_alice',
    status: 'paid',
    billing_reason: 'purchase',
    customer_id: customer.id,
    customer,
    product_id: 'pro-id',
    modified_at: now,
    created_at: now,
  });
  const bandsSub = () => ({
    id: 'sub_alice',
    status: 'active',
    customer_id: customer.id,
    customer,
    product_id: 'bands-id',
    current_period_end: new Date(Date.now() + 365 * DAY).toISOString(),
    modified_at: new Date().toISOString(),
    created_at: now,
  });
  await w.polar('subscription.active', bandsSub());
  await w.admin('/api/admin/grant', { email: 'carol@example.com', product: 'bands' });

  const owned = await w.share(alice.token, 'alice');
  const bobKey = await w.join(owned.room, owned.invite.token, bob.token, 'bob');
  const joined = await w.share(carol.token, 'carol');
  const aliceInJoined = await w.join(joined.room, joined.invite.token, alice.token, 'alice');
  const invite = await w.call('POST', `/api/rooms/${joined.room}/invites`, { body: { key: aliceInJoined } });

  const sockets = [];
  for (const [r, key] of [
    [owned.room, owned.key],
    [joined.room, aliceInJoined],
  ] as const) {
    const s = await w.socket(r, key);
    await s.say({ t: 'ops', song: 'song1', batch: { id: 'edit-1', ops: [{ k: 'meta/title', v: 'Alice’s riff' }] } });
    await s.say({ t: 'note', song: 'song1', note: { id: 'note-1', bar: 'b1', text: 'faster here' } });
    sockets.push(s);
    await w.upload(r, key, 'alice-take');
  }
  await w.upload(owned.room, bobKey, 'bob-take');

  for (const id of ['kept', 'binned'])
    await w.call('PUT', `/api/backup/songs/${id}`, {
      token: alice.token,
      body: { title: `Song ${id}`, format: 'json', fileName: `${id}.json`, base: null, data: btoa(`{"song":"${id}"}`) },
    });
  await w.call('PUT', '/api/backup/takes/kept/t1', { token: alice.token, raw: new Uint8Array(100).fill(9) });
  await w.call('DELETE', '/api/backup/songs/binned', { token: alice.token });

  w.d1.raw.run('INSERT OR REPLACE INTO quotas (account, takes_bytes) VALUES (?, ?)', [alice.id, 50_000_000_000]);
  await w.call('POST', '/api/auth/start', { body: { email: ALICE } });

  return {
    alice,
    second,
    bob,
    carol,
    owned,
    joined,
    bobKey,
    aliceInJoined,
    aliceInvite: invite.body.token as string,
    sockets,
    customer,
    bandsSub,
  };
}

export type FullAccount = Awaited<ReturnType<typeof fullAccount>>;

/** Delete an account as the app does: a mailed code, then the call. */
export async function deleteAccount(w: DataWorld, who: { token: string; email: string }) {
  w.d1.raw.run("DELETE FROM rate WHERE k LIKE 'mail%'"); // as if a quarter of an hour passed
  await w.call('POST', '/api/auth/start', { token: who.token, body: { email: who.email, purpose: 'delete' } });
  return w.call('DELETE', '/api/account', { token: who.token, body: { code: w.mailedCode() } });
}
