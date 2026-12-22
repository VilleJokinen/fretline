// Cloud backup of personal songs (and optionally their takes) for signed-in Pro or Bands
// accounts. The list lives in D1, the bytes in R2 under `backup/<account>/…`, so deleting an
// account is one prefix. Writing needs Pro or Bands (with the 7-day grace); reading and deleting
// never do: a lapsed plan must not lock anyone out of their own songs, or keep them here.
//
// Conflicts: every song carries the SHA-256 of its bytes. A write names the hash it was based on
// (`base`); if the stored song has changed since, the write is refused with 409 and the stored
// hash, and the app keeps both versions.

import type { Me } from '../accounts/accounts.ts';
import { SCHEMA, type Db, type DbRow, type Stmt } from '../accounts/db.ts';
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
  quotaPro: 500_000_000,
  quotaBands: 5_000_000_000,
  /** Song contents included in one account export (the rest are listed). */
  exportInlineBytes: 40_000_000,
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
];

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

const songKey = (account: string, id: string) => `backup/${account}/songs/${id}`;
const takeKey = (account: string, song: string, take: string) => `backup/${account}/takes/${song}/${take}.wav`;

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

  /** Pro, or Bands within its grace. */
  canWrite(me: Me): boolean {
    const until = me.account.bandsUntil;
    return me.account.pro || (until !== null && until + ROOM_LIMITS.bandsGraceMs > this.now());
  }

  quota(me: Me): number {
    const until = me.account.bandsUntil;
    const bands = until !== null && until + ROOM_LIMITS.bandsGraceMs > this.now();
    return bands ? BACKUP_LIMITS.quotaBands : me.account.pro ? BACKUP_LIMITS.quotaPro : 0;
  }

  async used(account: string): Promise<number> {
    await this.schema();
    const s = await this.db.all('SELECT COALESCE(SUM(bytes), 0) AS n FROM backup_songs WHERE account = ?', account);
    const t = await this.db.all('SELECT COALESCE(SUM(bytes), 0) AS n FROM backup_takes WHERE account = ?', account);
    return Number(s[0]!.n) + Number(t[0]!.n);
  }

  private writable(me: Me): void {
    if (!this.canWrite(me)) throw new BackupError(402, 'Backup needs Pro or Bands. Your backed-up songs can still be restored.');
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
    const cur = await this.song(account, id);
    if (cur && !cur.deleted && cur.hash !== base) throw new BackupError(409, 'Changed on another device.', { hash: cur.hash });
    if (!cur) {
      const n = await this.db.all('SELECT COUNT(*) AS n FROM backup_songs WHERE account = ?', account);
      if (Number(n[0]!.n) >= BACKUP_LIMITS.songs) throw new BackupError(413, 'Too many songs in the backup.');
    }
    await this.room(me, u.data.length, cur?.bytes ?? 0);
    const hash = await sha256Hex(u.data);
    const now = this.now();
    if (hash !== cur?.hash) await this.store().put(songKey(account, id), u.data, u.data.length);
    await this.db.run(
      `INSERT INTO backup_songs (account, id, title, artist, format, file_name, hash, bytes, updated, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT (account, id) DO UPDATE SET title = excluded.title, artist = excluded.artist, format = excluded.format,
         file_name = excluded.file_name, hash = excluded.hash, bytes = excluded.bytes, updated = excluded.updated, deleted = NULL`,
      account,
      id,
      text(u.title, 200) || 'Untitled song',
      text(u.artist, 200) || null,
      format,
      fileName,
      hash,
      u.data.length,
      now,
    );
    return (await this.song(account, id))!;
  }

  async getSong(me: Me, idIn: unknown): Promise<{ song: BackupSong; data: Uint8Array }> {
    await this.schema();
    const id = checkId(idIn);
    const song = await this.song(me.account.id, id);
    if (!song) throw new BackupError(404, 'Not in the backup.');
    const blob = await this.store().get(songKey(me.account.id, id));
    if (!blob) throw new BackupError(404, 'Not in the backup.');
    return { song, data: await readAll(blob.body) };
  }

  /** Mark deleted (restorable for 30 days); its takes go now. Allowed without a plan. */
  async deleteSong(me: Me, idIn: unknown): Promise<void> {
    await this.schema();
    const id = checkId(idIn);
    const account = me.account.id;
    await this.dropTakes(account, id);
    await this.db.run('UPDATE backup_songs SET deleted = ? WHERE account = ? AND id = ? AND deleted IS NULL', this.now(), account, id);
  }

  /** Mark every song deleted, as `deleteSong` does for one. Allowed without a plan. */
  async deleteSongs(me: Me): Promise<void> {
    await this.schema();
    const account = me.account.id;
    const takes = await this.db.all('SELECT song, id FROM backup_takes WHERE account = ?', account);
    for (let i = 0; i < takes.length; i += 1000)
      await this.store().delete(takes.slice(i, i + 1000).map((t) => takeKey(account, t.song as string, t.id as string)));
    await this.db.batch([
      ['DELETE FROM backup_takes WHERE account = ?', account],
      ['UPDATE backup_songs SET deleted = ? WHERE account = ? AND deleted IS NULL', this.now(), account],
    ]);
  }

  private async dropTakes(account: string, song: string): Promise<void> {
    const takes = await this.db.all('SELECT id FROM backup_takes WHERE account = ? AND song = ?', account, song);
    if (!takes.length) return;
    await this.store().delete(takes.map((t) => takeKey(account, song, t.id as string)));
    await this.db.run('DELETE FROM backup_takes WHERE account = ? AND song = ?', account, song);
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
    const s = await this.song(account, song);
    if (!s || s.deleted) throw new BackupError(404, 'Back up the song first.');
    if (!Number.isFinite(bytes) || bytes <= 0) throw new BackupError(411, 'Length required.');
    if (bytes > BACKUP_LIMITS.takeBytes) throw new BackupError(413, 'This take is too large to back up.');
    const meta = JSON.stringify(metaIn ?? {});
    if (meta.length > 4000) throw new BackupError(400, 'Take info too large.');
    const old = (await this.db.all('SELECT bytes FROM backup_takes WHERE account = ? AND song = ? AND id = ?', account, song, take))[0];
    if (!old) {
      const n = await this.db.all('SELECT COUNT(*) AS n FROM backup_takes WHERE account = ? AND song = ?', account, song);
      if (Number(n[0]!.n) >= BACKUP_LIMITS.takesPerSong) throw new BackupError(413, 'Too many takes for this song.');
    }
    await this.room(me, bytes, (old?.bytes as number | undefined) ?? 0);
    await this.store().put(takeKey(account, song, take), body, bytes);
    const now = this.now();
    await this.db.run(
      `INSERT INTO backup_takes (account, song, id, meta, bytes, updated) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (account, song, id) DO UPDATE SET meta = excluded.meta, bytes = excluded.bytes, updated = excluded.updated`,
      account,
      song,
      take,
      meta,
      bytes,
      now,
    );
    return { song, id: take, meta: JSON.parse(meta) as Record<string, unknown>, bytes, updated: now };
  }

  async getTake(me: Me, songIn: unknown, takeIn: unknown): Promise<{ body: ReadableStream | Uint8Array; bytes: number }> {
    await this.schema();
    const song = checkId(songIn);
    const take = checkId(takeIn, 'take');
    const r = await this.db.all('SELECT 1 FROM backup_takes WHERE account = ? AND song = ? AND id = ?', me.account.id, song, take);
    const blob = r.length ? await this.store().get(takeKey(me.account.id, song, take)) : null;
    if (!blob) throw new BackupError(404, 'Not in the backup.');
    return blob;
  }

  async deleteTake(me: Me, songIn: unknown, takeIn: unknown): Promise<void> {
    await this.schema();
    const song = checkId(songIn);
    const take = checkId(takeIn, 'take');
    await this.store().delete([takeKey(me.account.id, song, take)]);
    await this.db.run('DELETE FROM backup_takes WHERE account = ? AND song = ? AND id = ?', me.account.id, song, take);
  }

  // ── GDPR and housekeeping ─────────────────────────────────────────────────────────────────

  /** For the account export: every song with its contents (base64), takes as a list. */
  async exportData(accountId: string): Promise<Record<string, unknown>> {
    await this.schema();
    const songs = (await this.db.all('SELECT * FROM backup_songs WHERE account = ? ORDER BY id', accountId)).map(toSong);
    const out: Record<string, unknown>[] = [];
    // A Worker has 128 MB of memory: past this, songs are listed without their contents.
    let inline = 0;
    let left = 0;
    for (const s of songs) {
      let data: Uint8Array | null = null;
      if (inline + s.bytes <= BACKUP_LIMITS.exportInlineBytes) {
        const blob = this.blobs ? await this.blobs.get(songKey(accountId, s.id)) : null;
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
    const songs = await this.db.all('SELECT id FROM backup_songs WHERE account = ?', accountId);
    const takes = await this.db.all('SELECT song, id FROM backup_takes WHERE account = ?', accountId);
    const keys = [
      ...songs.map((s) => songKey(accountId, s.id as string)),
      ...takes.map((t) => takeKey(accountId, t.song as string, t.id as string)),
    ];
    if (keys.length) {
      const store = this.store();
      for (let i = 0; i < keys.length; i += 1000) await store.delete(keys.slice(i, i + 1000));
    }
    await this.db.batch([
      ['DELETE FROM backup_takes WHERE account = ?', accountId],
      ['DELETE FROM backup_songs WHERE account = ?', accountId],
    ]);
  }

  /** Daily: songs deleted more than 30 days ago. In rounds: one account can delete thousands at once. */
  async purge(): Promise<void> {
    await this.schema();
    if (!this.blobs) return;
    for (let round = 0; round < 10; round++) {
      const old = await this.db.all(
        'SELECT account, id FROM backup_songs WHERE deleted IS NOT NULL AND deleted < ? LIMIT 1000',
        this.now() - BACKUP_LIMITS.deletedKeepMs,
      );
      if (!old.length) return;
      await this.blobs.delete(old.map((r) => songKey(r.account as string, r.id as string)));
      await this.db.batch(
        old.map((r): Stmt => ['DELETE FROM backup_songs WHERE account = ? AND id = ?', r.account as string, r.id as string]),
      );
    }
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
