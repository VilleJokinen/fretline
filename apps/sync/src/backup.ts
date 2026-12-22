// Room backups (D5): a room's whole SQLite as newline-delimited JSON, written to R2 as a daily
// snapshot, served to the operator's restore script, and read back into an empty room. Pure
// logic over the room's `Sql`, so tests run it on bun:sqlite.
//
// A dump is one header line, one line per row ({"t": table, "r": row}) and an end line with the
// row count, so a cut-off file is refused rather than half restored. Each song (its row, keys and
// history) is read in one synchronous step: the song is consistent in the dump even though the
// writer awaits R2 between steps.

import { NOTES_SCHEMA } from './notes.ts';
import { RoomError, type Row, type Sql, type SqlValue } from './room.ts';
import { TAKES_SCHEMA } from './takes.ts';

export const DUMP_VERSION = 1;

/** Room-wide tables, then the per-song ones. */
const ROOM_TABLES = ['meta', 'members', 'devices', 'invites', 'takes', 'notes'] as const;
const SONG_TABLES = ['songs', 'state', 'log'] as const;
const TABLES = new Set<string>([...ROOM_TABLES, ...SONG_TABLES]);

export interface DumpHeader {
  fretline: 'room-backup';
  version: number;
  room: string;
  exported: number;
}

const line = (v: unknown) => JSON.stringify(v);

/**
 * The room as chunks of lines. Each chunk is read in one go (no awaits inside), so a consumer
 * that awaits between chunks still gets every song whole.
 */
export function* dumpRoom(sql: Sql, room: string, now: number): Generator<string[]> {
  sql.exec(TAKES_SCHEMA);
  sql.exec(NOTES_SCHEMA);
  let rows = 0;
  const header: DumpHeader = { fretline: 'room-backup', version: DUMP_VERSION, room, exported: now };
  const first = [line(header)];
  for (const t of ROOM_TABLES)
    for (const r of sql.exec(`SELECT * FROM ${t}`)) {
      first.push(line({ t, r }));
      rows++;
    }
  yield first;
  for (const { id: songId } of sql.exec('SELECT id FROM songs ORDER BY created, id')) {
    const id = songId as string;
    const out: string[] = [];
    const song = sql.exec('SELECT * FROM songs WHERE id = ?', id)[0];
    if (!song) continue; // removed between chunks
    out.push(line({ t: 'songs', r: song }));
    for (const r of sql.exec('SELECT * FROM state WHERE song = ? ORDER BY k', id)) out.push(line({ t: 'state', r }));
    for (const r of sql.exec('SELECT * FROM log WHERE song = ? ORDER BY seq', id)) out.push(line({ t: 'log', r }));
    rows += out.length;
    yield out;
  }
  yield [line({ end: true, rows })];
}

/** The whole dump as one string (tests, small rooms). */
export const dumpText = (sql: Sql, room: string, now: number) => [...dumpRoom(sql, room, now)].flat().join('\n') + '\n';

export interface Restored {
  /** The room id the dump came from. */
  from: string;
  rows: number;
  members: { id: string; role: string; account: string | null }[];
}

/**
 * Read a dump into this room, which must be empty unless `replace` (then its rows go first, in
 * the same transaction). All or nothing: a bad line, an unknown table or column, or a missing
 * end line leaves the room as it was.
 */
export function restoreRoom(sql: Sql, text: string, replace = false): Restored {
  sql.exec(TAKES_SCHEMA);
  sql.exec(NOTES_SCHEMA);
  const lines = text.split('\n').filter((l) => l.trim());
  let header: DumpHeader;
  try {
    header = JSON.parse(lines[0] ?? '') as DumpHeader;
  } catch {
    throw new RoomError(400, 'Not a room backup.');
  }
  if (header?.fretline !== 'room-backup') throw new RoomError(400, 'Not a room backup.');
  if (header.version !== DUMP_VERSION) throw new RoomError(400, `Backup version ${header.version} is not supported here.`);
  const end = JSON.parse(lines.at(-1) ?? '{}') as { end?: boolean; rows?: number };
  if (!end.end) throw new RoomError(400, 'The backup is cut off (no end line).');
  const body = lines.slice(1, -1).map((l) => JSON.parse(l) as { t: string; r: Row });
  if (body.length !== end.rows) throw new RoomError(400, `The backup is incomplete (${body.length} of ${end.rows} rows).`);
  const columns = new Map<string, Set<string>>();
  for (const t of TABLES) columns.set(t, new Set(sql.exec(`PRAGMA table_info(${t})`).map((c) => c.name as string)));
  for (const { t, r } of body) {
    if (!TABLES.has(t)) throw new RoomError(400, `Unknown table ${String(t).slice(0, 40)} in the backup.`);
    for (const c of Object.keys(r ?? {}))
      if (!columns.get(t)!.has(c)) throw new RoomError(400, `Unknown column ${t}.${c.slice(0, 40)} in the backup.`);
  }
  sql.tx(() => {
    if (replace) for (const t of TABLES) sql.exec(`DELETE FROM ${t}`);
    for (const t of TABLES)
      if (sql.exec(`SELECT 1 FROM ${t} LIMIT 1`).length)
        throw new RoomError(409, 'This room is not empty: restore only into an empty room.');
    for (const { t, r } of body) {
      const cols = Object.keys(r);
      sql.exec(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => r[c] as SqlValue));
    }
    // Takes' audio stays where it was in R2, under the room it was recorded in.
    if (!sql.exec("SELECT 1 FROM meta WHERE k = 'blobRoom'").length)
      sql.exec("INSERT INTO meta (k, v) VALUES ('blobRoom', ?)", header.room);
  });
  return {
    from: header.room,
    rows: body.length,
    members: sql.exec('SELECT id, role, account FROM members').map((m) => ({
      id: m.id as string,
      role: m.role as string,
      account: (m.account as string | null) ?? null,
    })),
  };
}

/** A short digest of what the room holds: no new snapshot while it stays the same. */
export function fingerprint(sql: Sql): string {
  sql.exec(TAKES_SCHEMA);
  sql.exec(NOTES_SCHEMA);
  const q = (s: string) => Object.values(sql.exec(s)[0] ?? {}).join(':');
  return [
    q('SELECT COUNT(*), COALESCE(SUM(seq), 0), COALESCE(SUM(bytes), 0) FROM songs'),
    q('SELECT COUNT(*), COALESCE(SUM(length(name) + length(color) + length(role)), 0) FROM members'),
    q('SELECT COUNT(*) FROM devices'),
    q('SELECT COUNT(*), COALESCE(SUM(uses), 0) FROM invites'),
    q('SELECT COUNT(*), COALESCE(SUM(length(info)), 0) FROM takes'),
    q('SELECT COUNT(*), COALESCE(SUM(length(info)), 0), COALESCE(MAX(at), 0) FROM notes'),
    q("SELECT COALESCE(group_concat(k || '=' || v), '') FROM meta"),
  ].join('|');
}

// ── Snapshots in R2 ──────────────────────────────────────────────────────────────────────────

/** What a snapshot needs from R2 (the BACKUPS bucket; a Map in tests). */
export interface BackupStore {
  put(key: string, text: string): Promise<void>;
  get(key: string): Promise<string | null>;
  /** Keys under a prefix, sorted. */
  list(prefix: string): Promise<string[]>;
}

/** Parts of a snapshot stay well under what a Worker holds in memory at once. */
const PART_BYTES = 8_000_000;

export const snapshotPrefix = (room: string) => `rooms/${room}/`;
const stamp = (t: number) => new Date(t).toISOString().replace(/[:.]/g, '-');

/**
 * Write the room to `rooms/<room>/<time>/part-NNNN.ndjson` and then `manifest.json`; a snapshot
 * without its manifest is unfinished and is never restored.
 */
export async function writeSnapshot(sql: Sql, room: string, now: number, store: BackupStore): Promise<string> {
  const dir = `${snapshotPrefix(room)}${stamp(now)}/`;
  const parts: string[] = [];
  let buf: string[] = [];
  let size = 0;
  let rows = 0;
  const flush = async () => {
    if (!buf.length) return;
    const key = `${dir}part-${String(parts.length).padStart(4, '0')}.ndjson`;
    await store.put(key, buf.join('\n') + '\n');
    parts.push(key);
    buf = [];
    size = 0;
  };
  for (const chunk of dumpRoom(sql, room, now)) {
    for (const l of chunk) {
      buf.push(l);
      size += l.length + 1;
      rows++;
    }
    if (size >= PART_BYTES) await flush();
  }
  await flush();
  await store.put(`${dir}manifest.json`, JSON.stringify({ room, exported: now, parts, lines: rows }));
  return dir;
}

/** Finished snapshots of a room, newest first (the `rooms/<room>/<time>/` prefixes). */
export async function listSnapshots(store: BackupStore, room: string): Promise<string[]> {
  const keys = await store.list(snapshotPrefix(room));
  return keys
    .filter((k) => k.endsWith('/manifest.json'))
    .map((k) => k.slice(0, -'manifest.json'.length))
    .sort()
    .reverse();
}

/** A snapshot's dump text, from its manifest. */
export async function readSnapshot(store: BackupStore, dir: string): Promise<string> {
  const m = await store.get(`${dir}manifest.json`);
  if (!m) throw new RoomError(404, 'No such snapshot.');
  const { parts } = JSON.parse(m) as { parts: string[] };
  let text = '';
  for (const p of parts) {
    const t = await store.get(p);
    if (t === null) throw new RoomError(500, `Snapshot part ${p} is missing.`);
    text += t;
  }
  return text;
}
