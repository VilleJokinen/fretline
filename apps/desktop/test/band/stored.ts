// What a room holds, read from its SQLite: the same for bun:sqlite and a Durable Object.

import type { Sql } from '../../../sync/src/room.ts';

export interface Stored {
  /** Keys of each song, as JSON text. */
  state: Record<string, Record<string, string>>;
  log: { song: string; seq: number; id: string; by: string; ops: { k: string; v?: unknown }[] }[];
  /** Rows per table, and the size of the database. */
  rows: Record<string, number>;
  bytes: number;
}

const TABLES = ['meta', 'members', 'devices', 'invites', 'songs', 'state', 'log', 'takes', 'notes'];

export function inspectSql(sql: Sql, bytes: () => number): Stored {
  const state: Stored['state'] = {};
  for (const r of sql.exec('SELECT song, k, v FROM state ORDER BY song, k'))
    (state[r.song as string] ??= {})[r.k as string] = r.v as string;
  const rows: Stored['rows'] = {};
  for (const t of TABLES)
    if (sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", t).length)
      rows[t] = Number(sql.exec(`SELECT COUNT(*) AS n FROM ${t}`)[0]!.n);
  return {
    state,
    log: sql.exec('SELECT song, seq, id, author, ops FROM log ORDER BY song, seq').map((r) => ({
      song: r.song as string,
      seq: Number(r.seq),
      id: r.id as string,
      by: (JSON.parse(r.author as string) as { user: string }).user,
      ops: JSON.parse(r.ops as string),
    })),
    rows,
    bytes: bytes(),
  };
}

/** The SQL a room object ran, counted by the runtime (the run against `wrangler dev` only). */
export interface Meter {
  statements: number;
  /** As Cloudflare counts them (`rowsRead`, `rowsWritten`: index entries included). */
  rowsRead: number;
  rowsWritten: number;
}
