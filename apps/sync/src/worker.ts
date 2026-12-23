// Cloudflare entry point: routes HTTP calls to one Durable Object per room and hands WebSockets
// to it with the hibernation API (idle connections cost nothing). See README.md for the API.

import { DurableObject, waitUntil } from 'cloudflare:workers';
import { expectHello, Hub, type Conn, type ConnState } from './hub.ts';
import { Room, RoomError, type Sql, type SqlValue } from './room.ts';
import { RoomApi } from './room-api.ts';
import { Notes } from './notes.ts';
import { Takes, type Blobs } from './takes.ts';
import { accountsFor, accountsForRooms, handleAccounts, type AccountsEnv } from './accounts/routes.ts';
import { d1 } from './accounts/db.ts';
import { gateRoomCall, indexRestored, leaveRoom, RoomIndex, roomHooks } from './accounts/rooms.ts';
import { accountsBackupKey, dumpAccounts } from './accounts/backup.ts';
import { snapshotIfDue, type BackupStore } from './backup.ts';
import { configFrom, type SyncVars } from './config.ts';
import { Billing } from './billing/billing.ts';
import { handleBilling, type BillingEnv } from './billing/routes.ts';
import { Backups } from './backup/backup.ts';
import { handleBackup } from './backup/routes.ts';
import { handleAdmin, type RoomAnswer } from './admin/admin.ts';
import { countWeeks, roomWeeks, weeksToCount, type RoomWeek } from './counts.ts';
import { health } from './ops/health.ts';
import { logged } from './ops/log.ts';
import { withSecurityHeaders } from './ops/headers.ts';

export interface Env extends AccountsEnv, BillingEnv, SyncVars {
  ROOMS: DurableObjectNamespace<RoomObject>;
  ALLOWED_ORIGINS?: string;
  JURISDICTION?: string;
  CREATE_TOKEN?: string;
  /** Support tools (src/admin/admin.ts, at least 32 characters) and the operator's /admin/ backup calls. Unset: neither answers. */
  ADMIN_TOKEN?: string;
  /** Takes' audio (R2). Without it the server keeps no takes. */
  TAKES?: R2Bucket;
  /** Daily snapshots of rooms and the accounts database (R2). Without it nothing is copied out. */
  BACKUPS?: R2Bucket;
}

function backups(bucket: R2Bucket): BackupStore {
  return {
    put: async (key, text) => {
      await bucket.put(key, text, { httpMetadata: { contentType: key.endsWith('.json') ? 'application/json' : 'text/plain' } });
    },
    get: async (key) => (await bucket.get(key))?.text() ?? null,
    stream: async (key) => (await bucket.get(key))?.body ?? null,
    list: async (prefix) => {
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
        keys.push(...page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return keys.sort();
    },
  };
}

/** Compare tokens without leaking how much matched. */
async function sameToken(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i]! ^ q[i]!;
  return d === 0;
}

/**
 * The operator's calls (README.md, "Backups and restore"): export, import, snapshot and restore a
 * room, rewind it in time, back up the accounts database. Bearer ADMIN_TOKEN; never for the app.
 */
async function admin(req: Request, env: Env, parts: string[]): Promise<Response> {
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!env.ADMIN_TOKEN || !(await sameToken(bearer, env.ADMIN_TOKEN))) return json({ error: 'Not found.' }, 404);
  const index = env.ACCOUNTS ? new RoomIndex(d1(env.ACCOUNTS)) : null;
  if (parts[1] === 'accounts' && parts[2] === 'backup' && req.method === 'POST') {
    if (!env.ACCOUNTS || !env.BACKUPS) return json({ error: 'Needs the ACCOUNTS database and the BACKUPS bucket.' }, 501);
    const key = accountsBackupKey(Date.now());
    await env.BACKUPS.put(key, await dumpAccounts(d1(env.ACCOUNTS), Date.now()));
    return json({ ok: true, key });
  }
  if (parts[1] !== 'rooms') return json({ error: 'Not found.' }, 404);
  // POST /admin/rooms/import: restore a backup into a new room.
  const fresh = parts[2] === 'import' && parts.length === 3;
  let id: DurableObjectId;
  if (fresh) {
    const ns =
      env.JURISDICTION && env.JURISDICTION !== 'none' ? env.ROOMS.jurisdiction(env.JURISDICTION as DurableObjectJurisdiction) : env.ROOMS;
    id = ns.newUniqueId();
  } else {
    try {
      id = env.ROOMS.idFromString(parts[2] ?? '');
    } catch {
      return json({ error: 'No such room.' }, 404);
    }
  }
  const what = fresh ? 'import' : (parts[3] ?? '');
  const url = new URL(req.url);
  const fwd = new Request(`https://room/internal/admin/${what}${url.search}`, {
    method: req.method,
    headers: { 'X-Room': id.toString(), 'Content-Type': req.headers.get('Content-Type') ?? 'application/json' },
    ...(req.method === 'GET' ? {} : { body: req.body }),
  });
  const res = await env.ROOMS.get(id).fetch(fwd);
  if (!res.ok || !(what === 'import' || what === 'restore') || !index) return res;
  const body = (await res.json()) as Parameters<typeof indexRestored>[2];
  const room = id.toString();
  const bytes = res.headers.get('X-Room-Bytes');
  const accounts = await accountsFor(env, env.TAKES ? r2(env.TAKES) : null).catch(() => null);
  const accountsMissing = await indexRestored(
    index,
    room,
    body,
    bytes === null ? null : Number(bytes),
    accounts
      ? {
          exists: (id) => accounts.exists(id),
          // This room only: the account's other rooms weren't restored.
          leave: async (account) => {
            const member = body.members?.find((m) => m.account === account)?.id;
            if (member) await leaveRoom(index, (r, what, a) => internal(env, r, what, a), room, member, account);
          },
        }
      : undefined,
  );
  return json({ ...body, room, accountsMissing });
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
    exists: async (key) => (await bucket.head(key)) !== null,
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
const TRUSTED = ['X-Room', 'X-Account', 'X-Accounts-On', 'X-Room-Writable', 'X-Takes-Quota', 'X-Takes-Room-Max'];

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
  // Not "done": an account must not go while a room still has it.
  if (!res.ok) throw new Error(`room ${what} answered ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/** Take an account out of every room it is in, as its deletion does. */
const leaveRooms = (env: Env, index: RoomIndex) => (account: string) =>
  roomHooks(index, (room, what, id) => internal(env, room, what, id)).deleting(account);

/** A support call to one room (admin.ts has checked ADMIN_TOKEN). */
async function support(env: Env, room: string, what: string, body: Record<string, unknown>): Promise<RoomAnswer | null> {
  let id: DurableObjectId;
  try {
    id = env.ROOMS.idFromString(room);
  } catch {
    return null;
  }
  const res = await env.ROOMS.get(id).fetch(
    new Request(`https://room/internal/support/${what}`, { method: 'POST', body: JSON.stringify(body) }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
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
    if (parts[0] === 'admin') return admin(req, env, parts);
    if (parts[0] === 'api' && (parts[1] === 'auth' || parts[1] === 'account')) {
      const reply = (b: unknown, s = 200) => json(b, s, { ...h, 'Cache-Control': 'no-store' });
      const index = env.ACCOUNTS ? new RoomIndex(d1(env.ACCOUNTS)) : null;
      return handleAccounts(
        req,
        parts,
        () => accountsFor(env, env.TAKES ? r2(env.TAKES) : null, waitUntil),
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
          signOutRooms: (id) => roomHooks(index, (room, what, account) => internal(env, room, what, account)).signedOutEverywhere(id),
          room: (room, what, body) => support(env, room, what, body),
          exportRooms: (id) => roomHooks(index, (room, what, account) => internal(env, room, what, account)).exportData(id),
          counts: (weeks) =>
            countWeeks(
              db,
              async (room, from, n) => env.ROOMS.get(env.ROOMS.idFromString(room)).weekCounts(from, n),
              weeksToCount(weeks, configFrom(env).historyMs),
            ),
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
            version: parts[3] === 'history' && parts[5] !== undefined,
          },
          accounts,
          new RoomIndex(d1(env.ACCOUNTS!)),
          send,
          configFrom(env),
          leaveRooms(env, new RoomIndex(d1(env.ACCOUNTS!))),
        )
      : await send({});
    if (res.status === 101) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(h)) out.headers.set(k, v);
    return out;
  },

  /** Daily clean-up of the accounts database (docs/28 §7), then its backup to R2 (D5). */
  async scheduled(c: ScheduledController, env: Env): Promise<void> {
    const accounts = await accountsFor(env).catch(() => null);
    const db = env.ACCOUNTS ? d1(env.ACCOUNTS) : null;
    // Each step on its own: a clean-up that fails (R2, say) must not cost the day's backup.
    const steps = [
      () => accounts?.purge(),
      () => db && new Billing(db).purge(),
      () => db && new Backups(db, env.TAKES ? r2(env.TAKES) : null).purge(),
      async () => {
        if (db && env.BACKUPS) await env.BACKUPS.put(accountsBackupKey(c.scheduledTime), await dumpAccounts(db, c.scheduledTime));
      },
    ];
    const failed: unknown[] = [];
    for (const step of steps) {
      try {
        await step();
      } catch (e) {
        failed.push(e);
      }
    }
    // Still an error in Cloudflare's dashboard.
    if (failed.length) throw failed[0];
  },
} satisfies ExportedHandler<Env>;

export default {
  fetch: async (req: Request, env: Env) => withSecurityHeaders(await logged(req, () => app.fetch(req, env))),
  scheduled: (c: ScheduledController, env: Env) => app.scheduled(c, env),
} satisfies ExportedHandler<Env>;

const HOUR = 3_600_000;
const UPKEEP_MS = 24 * HOUR;

/** One room: its SQLite storage, its connections. */
export class RoomObject extends DurableObject<Env> {
  private readonly room: Room;
  private readonly hub: Hub;
  private readonly takes: Takes;
  private readonly notes: Notes;
  private readonly api: RoomApi;

  private readonly sql: Sql;
  private armed = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql: Sql = {
      exec: (q, ...b) => ctx.storage.sql.exec(q, ...b).toArray() as Record<string, SqlValue>[],
      tx: (fn) => ctx.storage.transactionSync(fn),
    };
    this.sql = sql;
    // The app pings to notice a dead socket: answered without waking the room (no duration billed).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    const config = configFrom(env);
    this.room = new Room(sql, undefined, { members: config.membersPerRoom, historyMs: config.historyMs });
    const room = this.room;
    this.takes = new Takes(
      sql,
      () => room.blobRoom ?? ctx.id.toString(),
      env.TAKES ? r2(env.TAKES) : null,
      undefined,
      config.takesQuotaBytes,
    );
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
      async () => {
        await ctx.storage.deleteAlarm();
        await ctx.storage.deleteAll();
        this.armed = false;
      },
      () => {
        const pair = new WebSocketPair();
        ctx.acceptWebSocket(pair[1]);
        expectHello(this.conn(pair[1]));
        return new Response(null, { status: 101, webSocket: pair[0] });
      },
      {
        sql,
        store: env.BACKUPS ? backups(env.BACKUPS) : null,
        rewind: async (at) => {
          // Cloudflare's point-in-time recovery: the room restarts as it was at `at`.
          let bookmark: string;
          try {
            bookmark = await ctx.storage.getBookmarkForTime(at);
          } catch {
            throw new RoomError(501, 'Point-in-time recovery isn’t available on this server (wrangler dev has none).');
          }
          await ctx.storage.onNextSessionRestoreBookmark(bookmark);
          this.hub.reconnectAll();
          setTimeout(() => ctx.abort('rewound'), 0);
          return bookmark;
        },
        upkeep: () => this.upkeep(),
      },
    );
  }

  /** Keep one alarm set while the room exists: it runs the daily upkeep. */
  private async arm(): Promise<void> {
    if (this.armed) return;
    this.armed = true;
    if (!this.room.exists) return void (this.armed = false);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + UPKEEP_MS + Math.random() * HOUR);
  }

  /**
   * Daily (D5): prune history past its window, then snapshot the room to R2 when it changed, or
   * a week after the last snapshot even when it didn't, so a live room always has a recent one.
   */
  private async upkeep(): Promise<Record<string, unknown>> {
    const pruned = this.room.prune();
    const snapshot =
      this.env.BACKUPS && this.room.exists
        ? await snapshotIfDue(this.sql, this.ctx.id.toString(), Date.now(), backups(this.env.BACKUPS))
        : null;
    return { pruned, snapshot };
  }

  override async alarm(): Promise<void> {
    if (!this.room.exists) return;
    await this.upkeep();
    await this.ctx.storage.setAlarm(Date.now() + UPKEEP_MS);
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
    const res = await this.api.handle(req);
    await this.arm();
    return res;
  }

  /** Weekly numbers for the operator's totals (counts.ts), called by the Worker's admin route only. */
  async weekCounts(from: number, weeks: number): Promise<RoomWeek[]> {
    return this.room.exists ? roomWeeks(this.sql, from, weeks) : [];
  }

  override async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    await this.hub.message(this.conn(ws), msg);
    await this.arm();
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.gone(ws);
    // Answer the close: until then the browser keeps its socket in CLOSING, for about 10 s. The
    // runtime's own answer (web_socket_auto_reply_to_close) doesn't cover hibernating sockets.
    // 1005 means the close came without a code; it can't be sent.
    try {
      ws.close(code === 1005 ? 1000 : code, reason);
    } catch {
      /* already closed */
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.gone(ws);
  }

  private gone(ws: WebSocket): void {
    this.conn(ws).state = null;
    this.hub.closed(this.conn(ws));
  }
}
