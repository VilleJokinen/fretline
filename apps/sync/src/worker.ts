// Cloudflare entry point: routes HTTP calls to one Durable Object per room and hands WebSockets
// to it with the hibernation API (idle connections cost nothing). See README.md for the API.

import { DurableObject } from 'cloudflare:workers';
import { Hub, type Conn, type ConnState } from './hub.ts';
import { Room, type Sql, type SqlValue } from './room.ts';
import { RoomApi } from './room-api.ts';
import { Notes } from './notes.ts';
import { Takes, type Blobs } from './takes.ts';
import { accountsFor, accountsForRooms, handleAccounts, type AccountsEnv } from './accounts/routes.ts';
import { d1 } from './accounts/db.ts';
import { gateRoomCall, RoomIndex, roomHooks } from './accounts/rooms.ts';
import { Billing } from './billing/billing.ts';
import { handleBilling, type BillingEnv } from './billing/routes.ts';
import { Backups } from './backup/backup.ts';
import { handleBackup } from './backup/routes.ts';
import { handleAdmin } from './admin/admin.ts';
import { health } from './ops/health.ts';
import { logged } from './ops/log.ts';
import { withSecurityHeaders } from './ops/headers.ts';

export interface Env extends AccountsEnv, BillingEnv {
  ROOMS: DurableObjectNamespace<RoomObject>;
  ALLOWED_ORIGINS?: string;
  JURISDICTION?: string;
  CREATE_TOKEN?: string;
  /** Support tools (src/admin/admin.ts): at least 32 random characters. Unset: no admin routes. */
  ADMIN_TOKEN?: string;
  /** Takes' audio (R2). Without it the server keeps no takes. */
  TAKES?: R2Bucket;
}

function r2(bucket: R2Bucket): Blobs {
  return {
    put: async (key, body, bytes) => {
      const stream = body instanceof Uint8Array ? body : body.pipeThrough(new FixedLengthStream(bytes));
      await bucket.put(key, stream, { httpMetadata: { contentType: key.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream' } });
    },
    get: async (key) => {
      const o = await bucket.get(key);
      return o ? { body: o.body, bytes: o.size } : null;
    },
    delete: async (keys) => {
      if (keys.length) await bucket.delete(keys);
    },
  };
}

function cors(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Take',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** Headers the Worker sets for rooms; a client's own are dropped. */
const TRUSTED = ['X-Room', 'X-Account', 'X-Accounts-On', 'X-Room-Writable'];

/** Ask a room to act for an account (sign out everywhere, account deleted). */
async function internal(env: Env, room: string, what: string, account: string): Promise<Record<string, unknown>> {
  let id: DurableObjectId;
  try {
    id = env.ROOMS.idFromString(room);
  } catch {
    return {};
  }
  const res = await env.ROOMS.get(id).fetch(
    new Request(`https://room/internal/${what}`, { method: 'POST', headers: { 'X-Account': account } }),
  );
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const app = {
  async fetch(req: Request, env: Env): Promise<Response> {
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'api' && parts[1] === 'health' && parts.length === 2 && req.method === 'GET') {
      const r = await health(env);
      return json(r.body, r.status, { ...h, 'Cache-Control': 'no-store' });
    }
    if (parts[0] === 'api' && (parts[1] === 'auth' || parts[1] === 'account')) {
      const reply = (b: unknown, s = 200) => json(b, s, { ...h, 'Cache-Control': 'no-store' });
      const index = env.ACCOUNTS ? new RoomIndex(d1(env.ACCOUNTS)) : null;
      return handleAccounts(
        req,
        parts,
        () => accountsFor(env, env.TAKES ? r2(env.TAKES) : null),
        reply,
        index ? () => roomHooks(index, (room, what, account) => internal(env, room, what, account)) : undefined,
        async (route, accounts) => {
          if (route !== 'GET account/rooms' || !index) return null;
          const me = await accounts.auth(req.headers.get('Authorization')?.replace(/^Bearer /, ''));
          return reply({ rooms: await index.roomsOf(me.account.id) });
        },
      );
    }
    if (parts[0] === 'api' && parts[1] === 'backup') {
      const reply = (b: unknown, s = 200) => json(b, s, { ...h, 'Cache-Control': 'no-store' });
      const blobs = env.TAKES ? r2(env.TAKES) : null;
      const backups = env.ACCOUNTS ? new Backups(d1(env.ACCOUNTS), blobs) : null;
      if (!backups) return reply({ error: 'This server has no accounts.' }, 404);
      return handleBackup(req, parts, await accountsFor(env, blobs).catch(() => null), backups, reply);
    }
    // Support tools: no CORS headers, so no web page can call them.
    if (parts[0] === 'api' && parts[1] === 'admin') {
      const reply = (b: unknown, s = 200) => json(b, s, { 'Cache-Control': 'no-store' });
      const blobs = env.TAKES ? r2(env.TAKES) : null;
      const accounts = env.ACCOUNTS && env.ADMIN_TOKEN ? await accountsFor(env, blobs).catch(() => null) : null;
      if (!accounts || !env.ACCOUNTS) return handleAdmin(req, parts, null, reply);
      const db = d1(env.ACCOUNTS);
      const index = new RoomIndex(db);
      return handleAdmin(
        req,
        parts,
        {
          token: env.ADMIN_TOKEN,
          db,
          accounts,
          billing: new Billing(db),
          backups: new Backups(db, blobs),
          index,
          deletingRooms: (id) => roomHooks(index, (room, what, account) => internal(env, room, what, account)).deleting(id),
        },
        reply,
      );
    }
    // Server-to-server (Polar): no CORS headers.
    if (parts[0] === 'api' && parts[1] === 'billing') return handleBilling(req, parts, env);
    if (parts[0] !== 'api' || parts[1] !== 'rooms') return json({ error: 'Not found.' }, 404, h);

    const accounts = await accountsForRooms(env);
    // Fail closed: never fall back to the open rules of a server without accounts.
    if (accounts === 'unavailable') return json({ error: 'The server can’t check accounts right now. Try again later.' }, 503, h);
    let id: DurableObjectId;
    if (parts.length === 2) {
      if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, h);
      if (!accounts && env.CREATE_TOKEN && req.headers.get('Authorization') !== `Bearer ${env.CREATE_TOKEN}`)
        return json({ error: 'This server needs a sharing code to share songs.' }, 403, h);
      const ns =
        env.JURISDICTION && env.JURISDICTION !== 'none' ? env.ROOMS.jurisdiction(env.JURISDICTION as DurableObjectJurisdiction) : env.ROOMS;
      id = ns.newUniqueId();
    } else {
      try {
        id = env.ROOMS.idFromString(parts[2]!);
      } catch {
        return json({ error: 'No such room.' }, 404, h);
      }
    }
    const send = (extra: Record<string, string>) => {
      const fwd = new Request(req.url, req);
      // Only the Worker vouches for these (docs/29): never pass on a client's own.
      for (const k of TRUSTED) fwd.headers.delete(k);
      fwd.headers.set('X-Room', id.toString());
      for (const [k, v] of Object.entries(extra)) fwd.headers.set(k, v);
      return env.ROOMS.get(id).fetch(fwd);
    };
    const res = accounts
      ? await gateRoomCall(
          {
            room: id.toString(),
            what: parts.length === 2 ? '' : (parts[3] ?? ''),
            sub: parts[4],
            method: req.method,
            create: parts.length === 2,
            session: req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? null,
            ip: req.headers.get('CF-Connecting-IP') ?? 'local',
          },
          accounts,
          new RoomIndex(d1(env.ACCOUNTS!)),
          send,
        )
      : await send({});
    if (res.status === 101) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(h)) out.headers.set(k, v);
    return out;
  },

  /** Daily clean-up of the accounts database (docs/28 §7). */
  async scheduled(_c: ScheduledController, env: Env): Promise<void> {
    const accounts = await accountsFor(env).catch(() => null);
    await accounts?.purge();
    if (env.ACCOUNTS) await new Billing(d1(env.ACCOUNTS)).purge();
    if (env.ACCOUNTS) await new Backups(d1(env.ACCOUNTS), env.TAKES ? r2(env.TAKES) : null).purge();
  },
} satisfies ExportedHandler<Env>;

export default {
  fetch: async (req: Request, env: Env) => withSecurityHeaders(await logged(req, () => app.fetch(req, env))),
  scheduled: (c: ScheduledController, env: Env) => app.scheduled(c, env),
} satisfies ExportedHandler<Env>;

/** One room: its SQLite storage, its connections. */
export class RoomObject extends DurableObject<Env> {
  private readonly room: Room;
  private readonly hub: Hub;
  private readonly takes: Takes;
  private readonly notes: Notes;
  private readonly api: RoomApi;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql: Sql = {
      exec: (q, ...b) => ctx.storage.sql.exec(q, ...b).toArray() as Record<string, SqlValue>[],
      tx: (fn) => ctx.storage.transactionSync(fn),
    };
    this.room = new Room(sql);
    this.takes = new Takes(sql, ctx.id.toString(), env.TAKES ? r2(env.TAKES) : null);
    this.notes = new Notes(sql);
    this.hub = new Hub(
      this.room,
      () => ctx.getWebSockets().map((ws) => this.conn(ws)),
      undefined,
      env.TAKES ? (song) => this.takes.list(song) : null,
      this.notes,
    );
    this.api = new RoomApi(
      this.room,
      this.hub,
      this.takes,
      this.notes,
      () => ctx.storage.deleteAll(),
      () => {
        const pair = new WebSocketPair();
        ctx.acceptWebSocket(pair[1]);
        return new Response(null, { status: 101, webSocket: pair[0] });
      },
    );
  }

  private readonly conns = new WeakMap<WebSocket, Conn>();

  private conn(ws: WebSocket): Conn {
    let c = this.conns.get(ws);
    if (!c) this.conns.set(ws, (c = this.wrap(ws)));
    return c;
  }

  private wrap(ws: WebSocket): Conn {
    return {
      send: (m) => {
        try {
          ws.send(JSON.stringify(m));
        } catch {
          /* closed */
        }
      },
      close: (code, reason) => {
        try {
          ws.close(code, reason);
        } catch {
          /* closed */
        }
      },
      get state() {
        return (ws.deserializeAttachment() as ConnState | null) ?? null;
      },
      set state(s: ConnState | null) {
        try {
          ws.serializeAttachment(s);
        } catch {
          /* closed */
        }
      },
    };
  }

  override async fetch(req: Request): Promise<Response> {
    return this.api.handle(req);
  }

  override async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    await this.hub.message(this.conn(ws), msg);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    this.conn(ws).state = null;
    this.hub.closed(this.conn(ws));
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
