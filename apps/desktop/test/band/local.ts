// The sync server in this process: the same Room, Hub and RoomApi the Durable Object runs, on
// bun:sqlite.

import { Database } from 'bun:sqlite';
import { Hub, type Conn } from '../../../sync/src/hub.ts';
import { Notes } from '../../../sync/src/notes.ts';
import { RoomApi } from '../../../sync/src/room-api.ts';
import { Room, type Sql } from '../../../sync/src/room.ts';
import { Takes, type Blobs } from '../../../sync/src/takes.ts';
import type { Server } from './net.ts';
import { inspectSql, type Stored } from './stored.ts';

export interface LocalServer extends Server {
  inspect(): Stored;
  /** Every HTTP call made. */
  http: number;
}

export function localServer(now: () => number): LocalServer {
  const d = new Database(':memory:');
  const sql: Sql = { exec: (q, ...b) => d.query(q).all(...b) as never, tx: (fn) => d.transaction(fn)() };
  const audio = new Map<string, Uint8Array>();
  const blobs: Blobs = {
    put: async (key, body) => {
      audio.set(key, body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer()));
    },
    get: async (key) => (audio.has(key) ? { body: audio.get(key)!, bytes: audio.get(key)!.length } : null),
    delete: async (keys) => keys.forEach((k) => audio.delete(k)),
    exists: async (key) => audio.has(key),
  };
  const roomId = 'b'.repeat(64);
  const room = new Room(sql, now);
  const notes = new Notes(sql);
  const takes = new Takes(sql, () => roomId, blobs, now);
  const conns = new Set<Conn>();
  const hub = new Hub(
    room,
    () => [...conns],
    now,
    (song) => takes.list(song),
    notes,
  );
  const api = new RoomApi(room, hub, takes, notes, async () => {}, null, { sql, store: null }, now);
  const server: LocalServer = {
    http: 0,
    fetch: (async (input: string, init: RequestInit = {}) => {
      server.http++;
      const headers = new Headers(init.headers);
      headers.set('X-Room', roomId);
      if (init.body instanceof Uint8Array) headers.set('Content-Length', String(init.body.length));
      return api.handle(new Request(input, { ...init, headers }));
    }) as typeof fetch,
    open(_url, on) {
      // The socket's messages one at a time, as a Durable Object handles them.
      let queue = Promise.resolve();
      const conn: Conn = {
        state: null,
        send: (m) => on.message(JSON.stringify(m)),
        close: () => {
          conns.delete(conn);
          on.close();
        },
      };
      conns.add(conn);
      on.open();
      return {
        send: (data) => (queue = queue.then(() => hub.message(conn, data))),
        close: () => {
          if (!conns.delete(conn)) return;
          conn.state = null;
          hub.closed(conn);
        },
      };
    },
    inspect: () =>
      inspectSql(sql, () => Number(sql.exec('PRAGMA page_count')[0]!.page_count) * Number(sql.exec('PRAGMA page_size')[0]!.page_size)),
  };
  return server;
}
