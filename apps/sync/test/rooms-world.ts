// An in-process sync server with accounts (docs/29) on bun:sqlite: the Worker's gate, the D1
// index and the rooms. `handle` does what worker.ts does: strip trusted headers, gate, forward.

import { Database } from 'bun:sqlite';
import { keysToObject, shareKeys } from '@fretline/song-core/live';
import { Accounts } from '../src/accounts/accounts.ts';
import { importSigner, newKeyPair } from '../src/accounts/cert.ts';
import type { Db } from '../src/accounts/db.ts';
import { DevMailer } from '../src/accounts/mail.ts';
import { gateRoomCall, RoomIndex } from '../src/accounts/rooms.ts';
import { Hub, type Conn } from '../src/hub.ts';
import { Notes } from '../src/notes.ts';
import { RoomApi } from '../src/room-api.ts';
import { Room, type Sql } from '../src/room.ts';
import { Takes, type Blobs } from '../src/takes.ts';
import { configFrom, type SyncVars } from '../src/config.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

export const DAY = 24 * 3600_000;

function db(): Db {
  const d = new Database(':memory:');
  return {
    all: async (q, ...b) => d.query(q).all(...b) as never,
    run: async (q, ...b) => ({ changes: d.query(q).run(...b).changes }),
    batch: async (stmts) => d.transaction(() => stmts.forEach(([q, ...b]) => d.query(q).run(...b)))(),
  };
}

export function roomSql(): Sql {
  const d = new Database(':memory:');
  return { exec: (q, ...b) => d.query(q).all(...b) as never, tx: (fn) => d.transaction(fn)() };
}

const TRUSTED = ['X-Room', 'X-Account', 'X-Accounts-On', 'X-Room-Writable', 'X-Takes-Quota', 'X-Takes-Room-Max'];

/** R2 as a Map. */
export class MemBlobs implements Blobs {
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
export const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });
export const songKeys = () => keysToObject(shareKeys(baseSong()));

export async function world(vars: SyncVars = {}) {
  const config = configFrom(vars);
  const blobs = new MemBlobs();
  let now = 1_800_000_000_000;
  const clock = () => now;
  const store = db();
  const mailer = new DevMailer();
  const accounts = new Accounts({
    db: store,
    mailer,
    signer: await importSigner('t', (await newKeyPair()).privateKey),
    ipSalt: 's',
    now: clock,
  });
  const index = new RoomIndex(store, clock);
  const rooms = new Map<string, { room: Room; sql: Sql; takes: Takes; notes: Notes; api: RoomApi; conns: Conn[] }>();
  let n = 0;
  const roomFor = (id: string) => {
    let r = rooms.get(id);
    if (!r) {
      const sql = roomSql();
      const room = new Room(sql, clock, { members: config.membersPerRoom, historyMs: config.historyMs });
      const notes = new Notes(sql);
      const takes = new Takes(sql, () => room.blobRoom ?? id, blobs, clock, config.takesQuotaBytes);
      const conns: Conn[] = [];
      const hub = new Hub(
        room,
        () => conns,
        clock,
        (song) => takes.list(song),
        notes,
      );
      r = {
        room,
        sql,
        takes,
        notes,
        api: new RoomApi(room, hub, takes, notes, async () => {}, null, { sql, store: null }, clock),
        conns,
      };
      rooms.set(id, r);
    }
    return r;
  };
  const internal = async (room: string, what: string, account: string) =>
    (await (
      await roomFor(room).api.handle(new Request(`https://room/internal/${what}`, { method: 'POST', headers: { 'X-Account': account } }))
    ).json()) as Record<string, unknown>;
  /** One request to /api/rooms/... or /api/account/rooms, as the Worker handles it. */
  const handle = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const session = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? null;
    if (parts[1] === 'account' && parts[2] === 'rooms') {
      const me = await accounts.session(session);
      if (!me) return Response.json({ error: 'Signed out.' }, { status: 401 });
      return Response.json({ rooms: await index.roomsOf(me.account.id) });
    }
    const create = parts.length === 2;
    const id = create ? String(++n).padStart(64, '0') : parts[2]!;
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
    const send = async (extra: Record<string, string>) => {
      const fwd = new Request(req.url, { method: req.method, headers: req.headers, ...(body === undefined ? {} : { body }) });
      for (const k of TRUSTED) fwd.headers.delete(k);
      fwd.headers.set('X-Room', id);
      for (const [k, v] of Object.entries(extra)) fwd.headers.set(k, v);
      return roomFor(id).api.handle(fwd);
    };
    return gateRoomCall(
      {
        room: id,
        what: create ? '' : (parts[3] ?? ''),
        sub: parts[4],
        method: req.method,
        create,
        session,
        ip: req.headers.get('CF-Connecting-IP') ?? '1.2.3.4',
        version: parts[3] === 'history' && parts[5] !== undefined,
      },
      accounts,
      index,
      send,
      config,
    );
  };
  /** One HTTP call, with its JSON answer. */
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    opts: { session?: string; ip?: string; headers?: Record<string, string> } = {},
  ) => {
    const res = await handle(
      new Request(`http://x${path}`, {
        method,
        headers: {
          ...(opts.session ? { Authorization: `Bearer ${opts.session}` } : {}),
          'CF-Connecting-IP': opts.ip ?? '1.2.3.4',
          ...(opts.headers ?? {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  const code = () => /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  const signIn = async (email: string) => {
    await accounts.start(email, 'signin', email, null);
    const r = await accounts.verify(email, code(), {}, email);
    return { token: r.token, id: r.account.id };
  };
  const giveBands = (id: string, days = 365) => accounts.setEntitlements(id, { pro: false, bandsUntil: now + days * DAY });
  const share = async (session: string, who = 'ville') =>
    call('POST', '/api/rooms', { profile: profile(who), song: { id: 'song1', keys: songKeys() } }, { session });
  const join = (room: string, invite: string, session: string | undefined, who: string, ip?: string) =>
    call('POST', `/api/rooms/${room}/join`, { invite, profile: profile(who) }, { session, ...(ip ? { ip } : {}) });
  return {
    store,
    blobs,
    config,
    accounts,
    index,
    rooms,
    roomFor,
    internal,
    handle,
    call,
    signIn,
    giveBands,
    share,
    join,
    tick: (ms: number) => (now += ms),
    now: clock,
  };
}
