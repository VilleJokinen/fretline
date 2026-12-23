// Cloud backup of personal songs (and optionally their takes) for signed-in Bands
// accounts. The list lives in D1, the bytes in R2 under `backup/<account>/…`, so deleting an
// account is one prefix. Writing needs Bands (with the 7-day grace; Pro is paid once and
// backup costs money every month); reading and deleting never do: a lapsed plan must not lock anyone out of their own songs, or keep them here.
//
// Conflicts: every song carries the SHA-256 of its bytes. A write names the hash it was based on
// (`base`); if the stored song has changed since, the write is refused with 409 and the stored
// hash, and the app keeps both versions.
//
// Two devices can write at once, and an upload takes seconds in which anything can change. So every
// upload is a file of its own, noted in `backup_files` first. When it is in R2, one transaction
// checks again that it may go in (same version as before, room left, song still there) and makes
// it the song's file. Files that lost, or were replaced, are deleted; whatever a stopped Worker
// left goes with the daily purge.

import type { Me } from '../accounts/accounts.ts';
import { SCHEMA, type Db, type DbRow, type DbValue, type Stmt } from '../accounts/db.ts';
import { ROOM_LIMITS } from '../accounts/rooms.ts';
import type { Blobs } from '../takes.ts';

const DAY = 24 * 3600_000;

export const BACKUP_LIMITS = {
  /** One song file (Song JSON is a few hundred KB; Guitar Pro files a few MB). */
  songBytes: 10_000_000,
  songs: 5000,
  /** One take's WAV, as for shared takes. */
  takeBytes: 90_000_000,
  takesPerSong: 200,
  /** Everything an account keeps: songs, takes, and deleted songs until they are purged. */
  quota: 5_000_000_000,
  /** Song contents included in one account export (the rest are listed). */
  exportInlineBytes: 40_000_000,
  /**
   * Uploads (songs and takes) one account may send. A first backup of the most songs there can be
   * (5000) fits in an hour; a larger one with takes carries on in the next.
   */
  uploadsPerHour: 6000,
  uploadsPerDay: 20_000,
  /** A deleted song can be restored this long, then it is purged. */
  deletedKeepMs: 30 * DAY,
} as const;

export const BACKUP_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS backup_songs (
    account TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT,
    format TEXT NOT NULL,
    file_name TEXT NOT NULL,
    hash TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    deleted INTEGER,
    PRIMARY KEY (account, id)
  )`,
  `CREATE TABLE IF NOT EXISTS backup_takes (
    account TEXT NOT NULL,
    song TEXT NOT NULL,
    id TEXT NOT NULL,
    meta TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    PRIMARY KEY (account, song, id)
  )`,
  // `take` is '' for the song itself; `state` is one of FILE.
  `CREATE TABLE IF NOT EXISTS backup_files (
    key TEXT PRIMARY KEY,
    account TEXT NOT NULL,
    song TEXT NOT NULL,
    take TEXT NOT NULL,
    state INTEGER NOT NULL,
    added INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS backup_files_song ON backup_files (account, song, take)',
];

const FILE = { uploading: 0, live: 1, unused: 2 } as const;

export class BackupError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface BackupSong {
  id: string;
  title: string;
  artist: string | null;
  format: string;
  fileName: string;
  hash: string;
  bytes: number;
  updated: number;
  /** When it was deleted; it is purged 30 days later. */
  deleted: number | null;
}

export interface BackupTake {
  song: string;
  id: string;
  meta: Record<string, unknown>;
  bytes: number;
  updated: number;
}

export interface SongUpload {
  title: unknown;
  artist?: unknown;
  format: unknown;
  fileName: unknown;
  /** The hash this version was based on; null for a song the server should not have yet. */
  base: unknown;
  data: Uint8Array;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const FORMATS = new Set(['json', 'atex', 'gp', 'musicxml']);

export const checkId = (v: unknown, what = 'song'): string => {
  if (typeof v !== 'string' || !ID.test(v)) throw new BackupError(400, `Bad ${what} id.`);
  return v;
};

const text = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? v
        // eslint-disable-next-line no-control-regex -- strip control characters from titles
        .replace(/[\u0000-\u001f]/g, ' ')
        .trim()
        .slice(0, max)
    : '';

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const fileKey = (account: string, song: string, take: string) =>
  take ? `backup/${account}/takes/${song}/${take}/${crypto.randomUUID()}.wav` : `backup/${account}/songs/${song}/${crypto.randomUUID()}`;

/** SQL for the key of a song's (or take's) file, in a query over `s`. */
const liveKey = (song: string, take: string) =>
  `(SELECT key FROM backup_files f WHERE f.account = s.account AND f.song = ${song} AND f.take = ${take} AND f.state = ${FILE.live})`;

/**
 * List the files that have no row in `backup_files`: stored by a server from before the table, under
 * the names it used. Migration 0006 does this once, but the old server runs on until the new one is
 * deployed.
 */
const adoptFiles = (account?: string): Stmt[] =>
  [
    `SELECT 'backup/' || s.account || '/songs/' || s.id, s.account, s.id, '', ${FILE.live}, s.updated FROM backup_songs s
     WHERE NOT EXISTS (SELECT 1 FROM backup_files f WHERE f.account = s.account AND f.song = s.id AND f.take = '' AND f.state = ${FILE.live})`,
    `SELECT 'backup/' || s.account || '/takes/' || s.song || '/' || s.id || '.wav', s.account, s.song, s.id, ${FILE.live}, s.updated FROM backup_takes s
     WHERE NOT EXISTS (SELECT 1 FROM backup_files f WHERE f.account = s.account AND f.song = s.song AND f.take = s.id AND f.state = ${FILE.live})`,
  ].map((from): Stmt => [
    `INSERT OR IGNORE INTO backup_files (key, account, song, take, state, added) ${from}${account ? ' AND s.account = ?' : ''}`,
    ...(account ? [account] : []),
  ]);

/** Unlist the takes of an account's deleted songs, and retire their files. */
const DROP_TAKES = [
  `UPDATE backup_files SET state = ${FILE.unused} WHERE state = ${FILE.live} AND take != '' AND account = ?
     AND song IN (SELECT id FROM backup_songs WHERE account = ? AND deleted IS NOT NULL)`,
  'DELETE FROM backup_takes WHERE account = ? AND song IN (SELECT id FROM backup_songs WHERE account = ? AND deleted IS NOT NULL)',
];

const toSong = (r: DbRow): BackupSong => ({
  id: r.id as string,
  title: r.title as string,
  artist: (r.artist as string | null) ?? null,
  format: r.format as string,
  fileName: r.file_name as string,
  hash: r.hash as string,
  bytes: r.bytes as number,
  updated: r.updated as number,
  deleted: (r.deleted as number | null) ?? null,
});

const toTake = (r: DbRow): BackupTake => ({
  song: r.song as string,
  id: r.id as string,
  meta: JSON.parse(r.meta as string) as Record<string, unknown>,
  bytes: r.bytes as number,
  updated: r.updated as number,
});

export async function readAll(body: ReadableStream | Uint8Array): Promise<Uint8Array> {
  if (body instanceof Uint8Array) return body;
  return new Uint8Array(await new Response(body).arrayBuffer());
}

export class Backups {
  private ready: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly blobs: Blobs | null,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private schema(): Promise<void> {
    this.ready ??= this.db.batch([...SCHEMA, ...BACKUP_SCHEMA].map((q): Stmt => [q])).catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  private store(): Blobs {
    if (!this.blobs) throw new BackupError(503, 'This server has no storage for backups.');
    return this.blobs;
  }

  /** Bands within its grace. Pro alone does not include the backup. */
  canWrite(me: Me): boolean {
    const until = me.account.bandsUntil;
    return until !== null && until + ROOM_LIMITS.bandsGraceMs > this.now();
  }

  quota(me: Me): number {
    return this.canWrite(me) ? BACKUP_LIMITS.quota : 0;
  }

  async used(account: string): Promise<number> {
    await this.schema();
    const s = await this.db.all('SELECT COALESCE(SUM(bytes), 0) AS n FROM backup_songs WHERE account = ?', account);
    const t = await this.db.all('SELECT COALESCE(SUM(bytes), 0) AS n FROM backup_takes WHERE account = ?', account);
    return Number(s[0]!.n) + Number(t[0]!.n);
  }

  private writable(me: Me): void {
    if (!this.canWrite(me)) throw new BackupError(402, 'Backing up needs Bands. Your backed-up songs can still be restored.');
  }

  private async room(me: Me, adding: number, freeing = 0): Promise<void> {
    const used = await this.used(me.account.id);
    if (used - freeing + adding > this.quota(me))
      throw new BackupError(413, 'Your backup space is full. Delete old songs or takes from it.');
  }

  async list(me: Me): Promise<{ songs: BackupSong[]; takes: BackupTake[]; used: number; quota: number; canWrite: boolean }> {
    await this.schema();
    const id = me.account.id;
    const songs = (await this.db.all('SELECT * FROM backup_songs WHERE account = ? ORDER BY updated DESC', id)).map(toSong);
    const takes = (await this.db.all('SELECT * FROM backup_takes WHERE account = ? ORDER BY song, id', id)).map(toTake);
    return { songs, takes, used: await this.used(id), quota: this.quota(me), canWrite: this.canWrite(me) };
  }

  private async song(account: string, id: string): Promise<BackupSong | null> {
    const r = (await this.db.all('SELECT * FROM backup_songs WHERE account = ? AND id = ?', account, id))[0];
    return r ? toSong(r) : null;
  }

  async putSong(me: Me, idIn: unknown, u: SongUpload): Promise<BackupSong> {
    await this.schema();
    this.writable(me);
    const id = checkId(idIn);
    const account = me.account.id;
    const format = typeof u.format === 'string' && FORMATS.has(u.format) ? u.format : null;
    if (!format) throw new BackupError(400, 'Bad song format.');
    const fileName = text(u.fileName, 200) || `song.${format}`;
    if (u.data.length === 0) throw new BackupError(400, 'Empty song.');
    if (u.data.length > BACKUP_LIMITS.songBytes) throw new BackupError(413, 'This song is too large to back up.');
    const base = u.base === null || u.base === undefined ? null : typeof u.base === 'string' ? u.base : '';
    const hash = await sha256Hex(u.data);
    await this.db.batch(adoptFiles(account));
    const song: BackupSong = {
      id,
      title: text(u.title, 200) || 'Untitled song',
      artist: text(u.artist, 200) || null,
      format,
      fileName,
      hash,
      bytes: u.data.length,
      updated: this.now(),
      deleted: null,
    };
    let key: string | null = null;
    let stored = false;
    try {
      // Again when another device got in between: usually to refuse, as the song is not `base` any more.
      for (let tries = 0; tries < 5; tries++) {
        const cur = await this.song(account, id);
        if (cur && !cur.deleted && cur.hash !== base) throw new BackupError(409, 'Changed on another device.', { hash: cur.hash });
        if (!cur) {
          const n = await this.db.all('SELECT COUNT(*) AS n FROM backup_songs WHERE account = ?', account);
          if (Number(n[0]!.n) >= BACKUP_LIMITS.songs) throw new BackupError(413, 'Too many songs in the backup.');
        }
        await this.room(me, song.bytes, cur?.bytes ?? 0);
        if (cur && !cur.deleted && cur.hash === hash) {
          const r = await this.db.run(
            `UPDATE backup_songs SET title = ?, artist = ?, format = ?, file_name = ?, updated = ?
             WHERE account = ? AND id = ? AND hash = ? AND deleted IS NULL`,
            ...[song.title, song.artist, format, fileName, song.updated, account, id, hash],
          );
          if (r.changes) return song;
          continue;
        }
        key ??= await this.upload(account, id, '', u.data, song.bytes);
        const same = 'SELECT 1 FROM backup_songs WHERE account = ? AND id = ?';
        stored = await this.goLive(
          key,
          [
            cur ? `EXISTS (${same} AND hash = ? AND deleted IS ?)` : `NOT EXISTS (${same})`,
            ...(cur ? [account, id, cur.hash, cur.deleted] : [account, id]),
          ],
          [
            `? + (SELECT COALESCE(SUM(bytes), 0) FROM backup_songs WHERE account = ? AND id != ?)
               + (SELECT COALESCE(SUM(bytes), 0) FROM backup_takes WHERE account = ?) <= ?`,
            ...[song.bytes, account, id, account, this.quota(me)],
          ],
          ['(SELECT COUNT(*) FROM backup_songs WHERE account = ? AND id != ?) < ?', account, id, BACKUP_LIMITS.songs],
          [
            `INSERT INTO backup_songs (account, id, title, artist, format, file_name, hash, bytes, updated, deleted)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL FROM backup_files WHERE key = ? AND state = ${FILE.live}
             ON CONFLICT (account, id) DO UPDATE SET title = excluded.title, artist = excluded.artist, format = excluded.format,
               file_name = excluded.file_name, hash = excluded.hash, bytes = excluded.bytes, updated = excluded.updated, deleted = NULL`,
            ...[account, id, song.title, song.artist, format, fileName, hash, song.bytes, song.updated, key],
          ],
        );
        if (stored) return song;
      }
      throw new BackupError(503, 'This song is being saved on another device. Try again.');
    } finally {
      if (key && !stored) await this.discard(key);
      else if (key) await this.sweep(account, id);
    }
  }

  // ── Files ─────────────────────────────────────────────────────────────────────────────────

  /** Put bytes in R2 under a key of their own, not yet part of the backup. */
  private async upload(account: string, song: string, take: string, body: ReadableStream | Uint8Array, bytes: number): Promise<string> {
    const store = this.store();
    const key = fileKey(account, song, take);
    await this.db.run(
      'INSERT INTO backup_files (key, account, song, take, state, added) VALUES (?, ?, ?, ?, ?, ?)',
      ...[key, account, song, take, FILE.uploading, this.now()],
    );
    try {
      await store.put(key, body, bytes);
    } catch (e) {
      await this.discard(key);
      throw e;
    }
    return key;
  }

  /**
   * In one transaction: if the conditions still hold, make an uploaded file the one its song (or
   * take) has, retire the one before it, and write the row that lists it. False when they don't.
   */
  private async goLive(key: string, ...rest: [when: Stmt, room: Stmt, count: Stmt, write: Stmt]): Promise<boolean> {
    const write = rest.pop() as Stmt;
    const when = rest as Stmt[];
    await this.db.batch([
      [
        `UPDATE backup_files SET state = ${FILE.live} WHERE key = ? AND state = ${FILE.uploading} AND ${when.map(([q]) => q).join(' AND ')}`,
        key,
        ...when.flatMap(([, ...b]) => b),
      ],
      [
        `UPDATE backup_files SET state = ${FILE.unused} WHERE state = ${FILE.live} AND key != ? AND (account, song, take) IN
           (SELECT account, song, take FROM backup_files WHERE key = ? AND state = ${FILE.live})`,
        key,
        key,
      ],
      write,
    ]);
    const r = await this.db.all('SELECT state FROM backup_files WHERE key = ?', key);
    if (r.length) return r[0]!.state !== FILE.uploading;
    // Replaced and cleaned up already, or the account was deleted: then the file must go too.
    await this.discard(key);
    return true;
  }

  /** Delete a file that didn't go in. When that fails, the daily purge does it. */
  private async discard(key: string): Promise<void> {
    try {
      // It may have gone in after all: the transaction can commit and its answer still be lost.
      await this.db.run('UPDATE backup_files SET state = ? WHERE key = ? AND state = ?', FILE.unused, key, FILE.uploading);
      if ((await this.db.all('SELECT state FROM backup_files WHERE key = ?', key))[0]?.state === FILE.live) return;
      await this.store().delete([key]);
      await this.db.run('DELETE FROM backup_files WHERE key = ?', key);
    } catch {
      console.log('backup: a file is left for the purge');
    }
  }

  /** Delete the files a song no longer uses. When that fails, the daily purge does it. */
  private async sweep(account: string, song?: string): Promise<void> {
    try {
      const of = song === undefined ? ['account = ?', account] : ['account = ? AND song = ?', account, song];
      await this.deleteFiles(`${of[0]} AND state = ${FILE.unused}`, ...of.slice(1));
    } catch {
      console.log('backup: files are left for the purge');
    }
  }

  /** Delete the files a condition picks, then their rows. */
  private async deleteFiles(where: string, ...bindings: DbValue[]): Promise<void> {
    for (;;) {
      const keys = (await this.db.all(`SELECT key FROM backup_files WHERE ${where} LIMIT 1000`, ...bindings)).map((r) => r.key as string);
      if (!keys.length) return;
      await this.store().delete(keys);
      await this.db.batch(keys.map((k): Stmt => ['DELETE FROM backup_files WHERE key = ?', k]));
    }
  }

  /** The bytes behind one row that has its file's `key`. Read again when it was replaced meanwhile. */
  private async open(account: string, query: string, ...bindings: DbValue[]) {
    for (let tries = 0; tries < 3; tries++) {
      const row = (await this.db.all(query, ...bindings))[0];
      if (!row) break;
      const blob = typeof row.key === 'string' ? await this.store().get(row.key) : null;
      if (blob) return { row, blob };
      if (typeof row.key !== 'string') await this.db.batch(adoptFiles(account));
    }
    throw new BackupError(404, 'Not in the backup.');
  }

  async getSong(me: Me, idIn: unknown): Promise<{ song: BackupSong; data: Uint8Array }> {
    await this.schema();
    const id = checkId(idIn);
    const { row, blob } = await this.open(
      me.account.id,
      `SELECT s.*, ${liveKey('s.id', "''")} AS key FROM backup_songs s WHERE account = ? AND id = ?`,
      me.account.id,
      id,
    );
    return { song: toSong(row), data: await readAll(blob.body) };
  }

  /** Mark deleted (restorable for 30 days); its takes go now. Allowed without a plan. */
  async deleteSong(me: Me, idIn: unknown): Promise<void> {
    await this.schema();
    const id = checkId(idIn);
    const account = me.account.id;
    // First the song, so that a take still uploading finds it deleted.
    await this.db.batch([
      ...adoptFiles(account),
      ['UPDATE backup_songs SET deleted = ? WHERE account = ? AND id = ? AND deleted IS NULL', this.now(), account, id],
      ...DROP_TAKES.map((q): Stmt => [`${q} AND song = ?`, account, account, id]),
    ]);
    await this.sweep(account, id);
  }

  /** Mark every song deleted, as `deleteSong` does for one. Allowed without a plan. */
  async deleteSongs(me: Me): Promise<void> {
    await this.schema();
    const account = me.account.id;
    await this.db.batch([
      ...adoptFiles(account),
      ['UPDATE backup_songs SET deleted = ? WHERE account = ? AND deleted IS NULL', this.now(), account],
      ...DROP_TAKES.map((q): Stmt => [q, account, account]),
    ]);
    await this.sweep(account);
  }

  // ── Takes ─────────────────────────────────────────────────────────────────────────────────

  async putTake(
    me: Me,
    songIn: unknown,
    takeIn: unknown,
    metaIn: unknown,
    body: ReadableStream | Uint8Array,
    bytes: number,
  ): Promise<BackupTake> {
    await this.schema();
    this.writable(me);
    const song = checkId(songIn);
    const take = checkId(takeIn, 'take');
    const account = me.account.id;
    if (!Number.isFinite(bytes) || bytes <= 0) throw new BackupError(411, 'Length required.');
    if (bytes > BACKUP_LIMITS.takeBytes) throw new BackupError(413, 'This take is too large to back up.');
    const meta = JSON.stringify(metaIn ?? {});
    if (meta.length > 4000) throw new BackupError(400, 'Take info too large.');
    const check = async () => {
      const s = await this.song(account, song);
      if (!s || s.deleted) throw new BackupError(404, 'Back up the song first.');
      const old = (await this.db.all('SELECT bytes FROM backup_takes WHERE account = ? AND song = ? AND id = ?', account, song, take))[0];
      if (!old) {
        const n = await this.db.all('SELECT COUNT(*) AS n FROM backup_takes WHERE account = ? AND song = ?', account, song);
        if (Number(n[0]!.n) >= BACKUP_LIMITS.takesPerSong) throw new BackupError(413, 'Too many takes for this song.');
      }
      await this.room(me, bytes, (old?.bytes as number | undefined) ?? 0);
    };
    await check();
    const now = this.now();
    const key = await this.upload(account, song, take, body, bytes);
    let stored = false;
    try {
      stored = await this.goLive(
        key,
        ['EXISTS (SELECT 1 FROM backup_songs WHERE account = ? AND id = ? AND deleted IS NULL)', account, song],
        [
          `? + (SELECT COALESCE(SUM(bytes), 0) FROM backup_songs WHERE account = ?)
             + (SELECT COALESCE(SUM(bytes), 0) FROM backup_takes WHERE account = ? AND NOT (song = ? AND id = ?)) <= ?`,
          ...[bytes, account, account, song, take, this.quota(me)],
        ],
        [
          '(SELECT COUNT(*) FROM backup_takes WHERE account = ? AND song = ? AND id != ?) < ?',
          ...[account, song, take, BACKUP_LIMITS.takesPerSong],
        ],
        [
          `INSERT INTO backup_takes (account, song, id, meta, bytes, updated)
           SELECT ?, ?, ?, ?, ?, ? FROM backup_files WHERE key = ? AND state = ${FILE.live}
           ON CONFLICT (account, song, id) DO UPDATE SET meta = excluded.meta, bytes = excluded.bytes, updated = excluded.updated`,
          ...[account, song, take, meta, bytes, now, key],
        ],
      );
      if (!stored) {
        await check(); // says what changed during the upload
        throw new BackupError(503, 'The take could not be backed up just now. Try again.');
      }
    } finally {
      if (stored) await this.sweep(account, song);
      else await this.discard(key);
    }
    return { song, id: take, meta: JSON.parse(meta) as Record<string, unknown>, bytes, updated: now };
  }

  async getTake(me: Me, songIn: unknown, takeIn: unknown): Promise<{ body: ReadableStream | Uint8Array; bytes: number }> {
    await this.schema();
    const song = checkId(songIn);
    const take = checkId(takeIn, 'take');
    const { blob } = await this.open(
      me.account.id,
      `SELECT ${liveKey('s.song', 's.id')} AS key FROM backup_takes s WHERE account = ? AND song = ? AND id = ?`,
      ...[me.account.id, song, take],
    );
    return blob;
  }

  async deleteTake(me: Me, songIn: unknown, takeIn: unknown): Promise<void> {
    await this.schema();
    const song = checkId(songIn);
    const take = checkId(takeIn, 'take');
    const account = me.account.id;
    await this.db.batch([
      ...adoptFiles(account),
      ['DELETE FROM backup_takes WHERE account = ? AND song = ? AND id = ?', account, song, take],
      [
        `UPDATE backup_files SET state = ${FILE.unused} WHERE state = ${FILE.live} AND account = ? AND song = ? AND take = ?`,
        ...[account, song, take],
      ],
    ]);
    await this.sweep(account, song);
  }

  // ── GDPR and housekeeping ─────────────────────────────────────────────────────────────────

  /** For the account export: every song with its contents (base64), takes as a list. */
  async exportData(accountId: string): Promise<Record<string, unknown>> {
    await this.schema();
    await this.db.batch(adoptFiles(accountId));
    const rows = await this.db.all(
      `SELECT s.*, ${liveKey('s.id', "''")} AS key FROM backup_songs s WHERE account = ? ORDER BY id`,
      accountId,
    );
    const out: Record<string, unknown>[] = [];
    // A Worker has 128 MB of memory: past this, songs are listed without their contents.
    let inline = 0;
    let left = 0;
    for (const row of rows) {
      const s = toSong(row);
      let data: Uint8Array | null = null;
      if (inline + s.bytes <= BACKUP_LIMITS.exportInlineBytes) {
        const blob = this.blobs && typeof row.key === 'string' ? await this.blobs.get(row.key) : null;
        data = blob ? await readAll(blob.body) : null;
        if (data) inline += data.length;
      } else left++;
      out.push({ ...s, data: data ? b64(data) : null });
    }
    const takes = (await this.db.all('SELECT * FROM backup_takes WHERE account = ? ORDER BY song, id', accountId)).map(toTake);
    return {
      songs: out,
      takes,
      note:
        'Song contents are base64 (`data`). Take recordings are listed without their audio.' +
        (left
          ? ` ${left} songs are too many to include here: restore them in the app (Settings → Account → Cloud backup) or ask support.`
          : ''),
    };
  }

  /** Everything backed up for an account: rows and bytes (account deletion). */
  async deleteAll(accountId: string): Promise<void> {
    await this.schema();
    await this.db.batch(adoptFiles(accountId));
    await this.deleteFiles('account = ?', accountId);
    await this.db.batch([
      ['DELETE FROM backup_takes WHERE account = ?', accountId],
      ['DELETE FROM backup_songs WHERE account = ?', accountId],
    ]);
  }

  /** Daily: songs deleted more than 30 days ago, files nothing uses, and what an upload left after its account went. */
  async purge(): Promise<void> {
    await this.schema();
    if (!this.blobs) return;
    const before = this.now() - BACKUP_LIMITS.deletedKeepMs;
    await this.db.batch([
      ...adoptFiles(),
      [
        `UPDATE backup_files SET state = ${FILE.unused} WHERE state = ${FILE.live} AND EXISTS
           (SELECT 1 FROM backup_songs s WHERE s.account = backup_files.account AND s.id = backup_files.song AND s.deleted < ?)`,
        before,
      ],
      ['DELETE FROM backup_songs WHERE deleted < ?', before],
    ]);
    const gone = await this.db.all('SELECT DISTINCT account FROM backup_files WHERE account NOT IN (SELECT id FROM accounts)');
    for (const r of gone) await this.deleteAll(r.account as string);
    await this.deleteFiles(`state = ${FILE.unused} OR (state = ${FILE.uploading} AND added < ?)`, this.now() - DAY);
  }
}

export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(s: string): Uint8Array {
  const t = atob(s);
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}
