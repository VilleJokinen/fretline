// Cloudflare entry point: routes HTTP calls to one Durable Object per room and hands WebSockets
// to it with the hibernation API (idle connections cost nothing). See README.md for the API.

import { DurableObject } from 'cloudflare:workers';
import { Hub, type Conn, type ConnState } from './hub.ts';
import { checkProfile, Room, RoomError, type Sql, type SqlValue } from './room.ts';

export interface Env {
  ROOMS: DurableObjectNamespace<RoomObject>;
  ALLOWED_ORIGINS?: string;
  JURISDICTION?: string;
  CREATE_TOKEN?: string;
}

const MAX_BODY = 30_000_000;

function cors(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api' || parts[1] !== 'rooms') return json({ error: 'Not found.' }, 404, h);

    let id: DurableObjectId;
    if (parts.length === 2) {
      if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, h);
      if (env.CREATE_TOKEN && req.headers.get('Authorization') !== `Bearer ${env.CREATE_TOKEN}`)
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
    const fwd = new Request(req.url, req);
    fwd.headers.set('X-Room', id.toString());
    const res = await env.ROOMS.get(id).fetch(fwd);
    if (res.status === 101) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(h)) out.headers.set(k, v);
    return out;
  },
} satisfies ExportedHandler<Env>;

/** One room: its SQLite storage, its connections. */
export class RoomObject extends DurableObject<Env> {
  private readonly room: Room;
  private readonly hub: Hub;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql: Sql = {
      exec: (q, ...b) => ctx.storage.sql.exec(q, ...b).toArray() as Record<string, SqlValue>[],
      tx: (fn) => ctx.storage.transactionSync(fn),
    };
    this.room = new Room(sql);
    this.hub = new Hub(this.room, () => ctx.getWebSockets().map((ws) => this.conn(ws)));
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
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean); // api rooms <room> ...
    const roomId = req.headers.get('X-Room')!;
    try {
      if (parts.length === 2) return await this.create(req, roomId);
      if (!this.room.exists) return json({ error: 'No such room.' }, 404);
      const what = parts[3];
      if (what === 'ws' && req.method === 'GET') {
        if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426);
        const pair = new WebSocketPair();
        this.ctx.acceptWebSocket(pair[1]);
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      const body = await this.body(req);
      if (what === 'join' && req.method === 'POST') {
        const r = await this.room.join(body.invite, checkProfile(body.profile));
        return json({ room: roomId, key: r.key, member: r.member, songs: this.room.songs() });
      }
      const me = await this.room.auth(body.key);
      if (what === undefined && req.method === 'DELETE') {
        this.room.deleteAll(me);
        this.hub.closeAll();
        await this.ctx.storage.deleteAll();
        return json({ ok: true });
      }
      if (what === 'invites' && req.method === 'POST') return json(await this.room.invite(me, body));
      if (what === 'songs' && req.method === 'POST') {
        this.room.addSong(me, body.id, body.keys);
        this.hub.songChanged(String(body.id));
        return json({ ok: true });
      }
      if (what === 'songs' && req.method === 'DELETE' && parts[4]) {
        this.room.removeSong(me, parts[4]);
        this.hub.songChanged(parts[4], true);
        return json({ ok: true });
      }
      if (what === 'members' && req.method === 'DELETE' && parts[4]) {
        this.room.removeMember(me, parts[4]);
        this.hub.kick(parts[4]);
        return json({ ok: true });
      }
      if (what === 'me' && req.method === 'POST')
        return json({ member: this.room.rename(me, checkProfile({ ...(body.profile as object), id: me.id })) });
      return json({ error: 'Not found.' }, 404);
    } catch (e) {
      if (e instanceof RoomError) return json({ error: e.message }, e.status);
      throw e;
    }
  }

  private async body(req: Request): Promise<Record<string, unknown>> {
    const len = Number(req.headers.get('Content-Length') ?? 0);
    if (len > MAX_BODY) throw new RoomError(413, 'Too large.');
    const text = await req.text();
    if (text.length > MAX_BODY) throw new RoomError(413, 'Too large.');
    try {
      const v = text ? JSON.parse(text) : {};
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      throw new RoomError(400, 'Not JSON.');
    }
  }

  private async create(req: Request, roomId: string): Promise<Response> {
    const body = await this.body(req);
    const profile = checkProfile(body.profile);
    const key = await this.room.create(profile);
    const me = (await this.room.member(key))!;
    if (body.song && typeof body.song === 'object') {
      const s = body.song as { id?: unknown; keys?: unknown };
      this.room.addSong(me, s.id, s.keys);
    }
    const invite = await this.room.invite(me, {});
    return json({ room: roomId, key, member: me, invite });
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
