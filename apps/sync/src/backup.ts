// Room backups (D5): a room's whole SQLite as newline-delimited JSON, written to R2 as a daily
// snapshot, served to the operator's restore script, and read back into an empty room. Pure
// logic over the room's `Sql`, so tests run it on bun:sqlite.
//
// A dump is one header line, one line per row ({"t": table, "r": row}) and an end line with the
// row count, so a cut-off file is refused rather than half restored. Each song is consistent in the
// dump: its row and keys are read in one synchronous step, and its history only up to that step.
//
// A room has 128 MB of memory, and one song's history can be 300 MB. So histories are read, written
// and restored a couple of megabytes at a time; the most held at once is one song's keys (24 MB).

import { NOTES_SCHEMA } from './notes.ts';
import { createRoomTables, RoomError, type Row, type Sql, type SqlValue } from './room.ts';
import { TAKES_SCHEMA } from './takes.ts';

export const DUMP_VERSION = 1;

/** Room-wide tables, then the per-song ones. */
const ROOM_TABLES = ['meta', 'members', 'devices', 'invites', 'takes'] as const;
const SONG_TABLES = ['notes', 'songs', 'state', 'log'] as const;
const TABLES = new Set<string>([...ROOM_TABLES, ...SONG_TABLES]);

export interface DumpHeader {
  fretline: 'room-backup';
  version: number;
  room: string;
  exported: number;
}

const line = (v: unknown) => JSON.stringify(v);

/** About how much of a table is read at once. */
const PAGE_CHARS = 2_000_000;

/** Lines in groups of about PAGE_CHARS. */
function* pages(lines: Iterable<string>): Generator<string[]> {
  let out: string[] = [];
  let size = 0;
  for (const l of lines) {
    out.push(l);
    size += l.length;
    if (size < PAGE_CHARS) continue;
    yield out;
    out = [];
    size = 0;
  }
  if (out.length) yield out;
}

/** A song's keys, read a few at a time so the rows and the lines are not both held whole. */
function* stateLines(sql: Sql, song: string): Generator<string> {
  for (let after = ''; ;) {
    const rows = sql.exec('SELECT * FROM state WHERE song = ? AND k > ? ORDER BY k LIMIT 200', song, after);
    for (const r of rows) yield line({ t: 'state', r });
    if (rows.length < 200) return;
    after = rows.at(-1)!.k as string;
  }
}

/** A song's history up to `last`, a page at a time. */
function* logPages(sql: Sql, song: string, last: number): Generator<string[]> {
  const about = () => JSON.stringify(sql.exec('SELECT created, floor FROM songs WHERE id = ?', song));
  const before = about();
  for (let from = -1; ;) {
    // The consumer awaited since the last page. Edits only add to the history, but a song removed
    // or pruned meanwhile would be half in the dump.
    if (about() !== before) throw new RoomError(409, 'A song was removed or pruned while the room was being copied. Try again.');
    const sizes = sql.exec(
      'SELECT seq, length(ops) + length(prev) AS n FROM log WHERE song = ? AND seq > ? AND seq <= ? ORDER BY seq LIMIT 2000',
      song,
      from,
      last,
    );
    if (!sizes.length) return;
    let to = from;
    let size = 0;
    for (const s of sizes) {
      to = Number(s.seq);
      size += Number(s.n);
      if (size >= PAGE_CHARS) break;
    }
    yield sql
      .exec('SELECT * FROM log WHERE song = ? AND seq > ? AND seq <= ? ORDER BY seq', song, from, to)
      .map((r) => line({ t: 'log', r }));
    from = to;
  }
}

/** The room as chunks of lines, a few megabytes each; the consumer may await between them. */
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
  // Notes can be 1 MB a song: one song at a time.
  for (const { song } of sql.exec('SELECT DISTINCT song FROM notes ORDER BY song')) {
    const notes = sql.exec('SELECT * FROM notes WHERE song = ?', song!).map((r) => line({ t: 'notes', r }));
    rows += notes.length;
    yield notes;
  }
  for (const { id: songId } of sql.exec('SELECT id FROM songs ORDER BY created, id')) {
    const id = songId as string;
    const song = sql.exec('SELECT * FROM songs WHERE id = ?', id)[0];
    if (!song) continue; // removed between chunks
    // The keys are read now, all of them, before the consumer can await: an edit changes them.
    const state = [...pages(stateLines(sql, id))];
    rows++;
    yield [line({ t: 'songs', r: song })];
    for (let p = state.shift(); p; p = state.shift()) {
      rows += p.length;
      yield p;
    }
    for (const p of logPages(sql, id, Number(song.seq))) {
      rows += p.length;
      yield p;
    }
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

const stage = (t: string) => `restore_${t}`;

/**
 * Reads a dump into this room a line at a time, which must be empty unless `replace` (then its rows
 * go). The rows collect in tables of their own and take the room's place in `finish`, in one
 * transaction: a bad line, an unknown table or column, or a missing end line leaves the room as it was.
 */
class Restorer {
  private header: DumpHeader | null = null;
  private end: { rows?: number } | null = null;
  private rows = 0;
  private waiting: { t: string; r: Row }[] = [];
  private size = 0;
  private readonly columns = new Map<string, Set<string>>();

  constructor(
    private readonly sql: Sql,
    private readonly replace: boolean,
  ) {
    createRoomTables(sql); // a room deleted a moment ago has none
    sql.exec(TAKES_SCHEMA);
    sql.exec(NOTES_SCHEMA);
    this.mustBeEmpty();
    sql.tx(() => {
      this.drop(); // left by a restore that was cut short
      for (const t of TABLES) {
        this.columns.set(t, new Set(sql.exec(`PRAGMA table_info(${t})`).map((c) => c.name as string)));
        const made = sql.exec("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", t)[0]!.sql as string;
        sql.exec(made.replace(/^CREATE TABLE\s+\S+/i, `CREATE TABLE ${stage(t)}`));
      }
    });
  }

  private drop(): void {
    for (const t of TABLES) this.sql.exec(`DROP TABLE IF EXISTS ${stage(t)}`);
  }

  private mustBeEmpty(): void {
    if (this.replace) return;
    for (const t of TABLES)
      if (this.sql.exec(`SELECT 1 FROM ${t} LIMIT 1`).length)
        throw new RoomError(409, 'This room is not empty: restore only into an empty room.');
  }

  line(text: string): void {
    if (!text.trim()) return;
    let v: { t: string; r: Row; end?: boolean; rows?: number } & Partial<DumpHeader>;
    try {
      v = JSON.parse(text) as typeof v;
    } catch {
      throw new RoomError(400, this.header ? 'The backup has a damaged line.' : 'Not a room backup.');
    }
    if (!this.header) {
      if (v?.fretline !== 'room-backup') throw new RoomError(400, 'Not a room backup.');
      if (v.version !== DUMP_VERSION) throw new RoomError(400, `Backup version ${v.version} is not supported here.`);
      this.header = v as DumpHeader;
      return;
    }
    if (this.end) throw new RoomError(400, 'The backup goes on after its end line.');
    if (v?.end) {
      this.end = v;
      return;
    }
    const known = this.columns.get(v?.t);
    if (!known) throw new RoomError(400, `Unknown table ${String(v?.t).slice(0, 40)} in the backup.`);
    for (const c of Object.keys(v.r ?? {}))
      if (!known.has(c)) throw new RoomError(400, `Unknown column ${v.t}.${c.slice(0, 40)} in the backup.`);
    this.rows++;
    this.waiting.push({ t: v.t, r: v.r });
    this.size += text.length;
    if (this.size >= PAGE_CHARS) this.write();
  }

  private write(): void {
    this.sql.tx(() => {
      for (const { t, r } of this.waiting) {
        const cols = Object.keys(r);
        this.sql.exec(
          `INSERT INTO ${stage(t)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          ...cols.map((c) => r[c] as SqlValue),
        );
      }
    });
    this.waiting = [];
    this.size = 0;
  }

  finish(): Restored {
    const { sql, header } = this;
    if (!header) throw new RoomError(400, 'Not a room backup.');
    if (!this.end) throw new RoomError(400, 'The backup is cut off (no end line).');
    if (this.rows !== this.end.rows) throw new RoomError(400, `The backup is incomplete (${this.rows} of ${this.end.rows} rows).`);
    this.write();
    sql.tx(() => {
      this.mustBeEmpty();
      for (const t of TABLES) {
        const indexes = sql.exec("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL", t);
        sql.exec(`DROP TABLE ${t}`);
        sql.exec(`ALTER TABLE ${stage(t)} RENAME TO ${t}`);
        for (const i of indexes) sql.exec(i.sql as string);
      }
      // Takes' audio stays where it was in R2, under the room it was recorded in.
      if (!sql.exec("SELECT 1 FROM meta WHERE k = 'blobRoom'").length)
        sql.exec("INSERT INTO meta (k, v) VALUES ('blobRoom', ?)", header.room);
    });
    return {
      from: header.room,
      rows: this.rows,
      members: sql.exec('SELECT id, role, account FROM members').map((m) => ({
        id: m.id as string,
        role: m.role as string,
        account: (m.account as string | null) ?? null,
      })),
    };
  }

  abandon(): void {
    this.sql.tx(() => this.drop());
  }
}

/** Restore from a dump that arrives in pieces (see Restorer). One at a time per room. */
export async function restoreFrom(sql: Sql, dump: AsyncIterable<string>, replace = false): Promise<Restored> {
  const r = new Restorer(sql, replace);
  try {
    let rest = '';
    for await (const piece of dump) {
      const lines = piece.split('\n');
      if (lines.length > 1) {
        r.line(rest + lines[0]!);
        for (let i = 1; i < lines.length - 1; i++) r.line(lines[i]!);
        rest = '';
      }
      rest += lines.at(-1)!;
    }
    r.line(rest);
    return r.finish();
  } catch (e) {
    r.abandon();
    throw e;
  }
}

/** Restore from a whole dump (tests, small rooms). */
export function restoreRoom(sql: Sql, text: string, replace = false): Restored {
  const r = new Restorer(sql, replace);
  try {
    for (const l of text.split('\n')) r.line(l);
    return r.finish();
  } catch (e) {
    r.abandon();
    throw e;
  }
}

/** A 53-bit string hash (cyrb53): quick and synchronous, for noticing changes, not for security. */
function textHash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The `meta` row where the last snapshot's time and fingerprint are kept. */
const LAST = 'backup';

/**
 * A short digest of what the room holds: no new daily snapshot while it stays the same. Every edit
 * raises its song's `seq`, so keys and logs aren't read. Left out: the record of the last snapshot
 * (it changes with each one) and how much old history was pruned.
 */
export function fingerprint(sql: Sql): string {
  sql.exec(TAKES_SCHEMA);
  sql.exec(NOTES_SCHEMA);
  return (
    [
      'SELECT id, seq, bytes FROM songs ORDER BY id',
      'SELECT * FROM members ORDER BY id',
      'SELECT * FROM devices ORDER BY hash',
      'SELECT * FROM invites ORDER BY hash',
      'SELECT * FROM takes ORDER BY song, id',
      `SELECT * FROM meta WHERE k != '${LAST}' ORDER BY k`,
    ]
      .map((q) => textHash(JSON.stringify(sql.exec(q))))
      // Notes can be 1 MB a song: one song at a time.
      .concat(
        textHash(
          sql
            .exec('SELECT DISTINCT song FROM notes ORDER BY song')
            .map((s) => textHash(JSON.stringify(sql.exec('SELECT * FROM notes WHERE song = ? ORDER BY id', s.song!))))
            .join('.'),
        ),
      )
      .join('.')
  );
}

// ── Snapshots in R2 ──────────────────────────────────────────────────────────────────────────

/** What a snapshot needs from R2 (the BACKUPS bucket; a Map in tests). */
export interface BackupStore {
  put(key: string, text: string): Promise<void>;
  get(key: string): Promise<string | null>;
  /** A stored text in pieces, for parts too large to hold whole. */
  stream(key: string): Promise<ReadableStream<Uint8Array> | null>;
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
    }
    rows += chunk.length;
    if (size >= PART_BYTES) await flush();
  }
  await flush();
  await store.put(`${dir}manifest.json`, JSON.stringify({ room, exported: now, parts, lines: rows }));
  return dir;
}

/** An unchanged room gets a new snapshot this long after its last one. */
const UNCHANGED_MS = 7 * 86_400_000;

/**
 * The daily snapshot: written when the room changed since the last one, or a week after it even
 * when it didn't, so a live room always has a recent one. Returns its prefix, or null.
 */
export async function snapshotIfDue(sql: Sql, room: string, now: number, store: BackupStore): Promise<string | null> {
  // Taken before the snapshot: an edit made while it is being written counts as a change next time.
  const fp = fingerprint(sql);
  const last = sql.exec('SELECT v FROM meta WHERE k = ?', LAST)[0]?.v as string | undefined;
  const [lastAt, lastFp] = last ? [Number(last.split(' ')[0]), last.slice(last.indexOf(' ') + 1)] : [0, ''];
  if (fp === lastFp && now - lastAt < UNCHANGED_MS) return null;
  const dir = await writeSnapshot(sql, room, now, store);
  sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', LAST, `${now} ${fp}`);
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

/** Bytes as text, in the pieces they come in. */
export async function* textOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield dec.decode(value, { stream: true });
    }
    yield dec.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** A snapshot's dump, from its manifest, in pieces (for `restoreFrom`). */
export async function* readSnapshot(store: BackupStore, dir: string): AsyncGenerator<string> {
  const m = await store.get(`${dir}manifest.json`);
  if (!m) throw new RoomError(404, 'No such snapshot.');
  const { parts } = JSON.parse(m) as { parts: string[] };
  for (const p of parts) {
    const body = await store.stream(p);
    if (!body) throw new RoomError(500, `Snapshot part ${p} is missing.`);
    yield* textOf(body);
  }
}
