// Recorded takes of shared songs (docs/22#takes): the list in the room's SQLite, the audio in a
// blob store (R2 in production, a Map in tests). Every take is shared with the room; only the
// member who recorded it (or the owner) renames, nudges or deletes it.

import type { Member, TakeInfo } from '@fretline/song-core/live';
import { sizeText } from './config.ts';
import { RoomError, type Row, type Sql } from './room.ts';

export const TAKE_LIMITS = {
  /** One take's audio (a 10-minute mono 48 kHz WAV is about 58 MB; the Workers free plan takes 100 MB bodies). */
  takeBytes: 90_000_000,
  /** All takes of a room, by default (TAKES_QUOTA_GB). With accounts the band's quota covers all its rooms. */
  roomBytes: 10_000_000_000,
  takesPerSong: 500,
} as const;

/** What the server needs from R2. */
export interface Blobs {
  put(key: string, body: ReadableStream | Uint8Array, bytes: number): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream | Uint8Array; bytes: number } | null>;
  delete(keys: string[]): Promise<void>;
  /** Whether the audio is there (a restored room checks its takes). */
  exists(key: string): Promise<boolean>;
}

const TAKE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TRACK_ID = /^[A-Za-z0-9#-]{1,24}$/;
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const HOUR = 3_600_000;

export const TAKES_SCHEMA =
  'CREATE TABLE IF NOT EXISTS takes (song TEXT NOT NULL, id TEXT NOT NULL, by TEXT NOT NULL, bytes INTEGER NOT NULL, at INTEGER NOT NULL, info TEXT NOT NULL, PRIMARY KEY (song, id))';

/** The R2 key of a take's audio. Rooms are separated by prefix so deleting a room is one listing. */
export const blobKey = (room: string, song: string, take: string) => `${room}/${song}/${take}.wav`;

/** A take's metadata from a client, checked (unknown fields dropped). */
export function checkTakeMeta(raw: unknown): Pick<TakeInfo, 'track' | 'name' | 'startMs' | 'offsetMs' | 'durationMs' | 'punch'> {
  const m = (raw ?? {}) as Record<string, unknown>;
  if (typeof m.track !== 'string' || !TRACK_ID.test(m.track)) throw new RoomError(400, 'Bad track.');
  if (!num(m.startMs, -HOUR, 10 * HOUR) || !num(m.durationMs, 0, 10 * HOUR)) throw new RoomError(400, 'Bad take timing.');
  const name = typeof m.name === 'string' ? m.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  const out: ReturnType<typeof checkTakeMeta> = {
    track: m.track,
    name: name || 'Take',
    startMs: m.startMs,
    offsetMs: num(m.offsetMs, -HOUR, HOUR) ? m.offsetMs : 0,
    durationMs: m.durationMs,
  };
  const p = m.punch as Record<string, unknown> | undefined;
  if (p && typeof p === 'object' && num(p.from, 0, 1e6) && num(p.to, 0, 1e6) && typeof p.base === 'string' && TAKE_ID.test(p.base))
    out.punch = { from: Math.trunc(p.from), to: Math.trunc(p.to), base: p.base };
  return out;
}

/** The band's quota as the Worker passes it for one upload (docs/29: a band is its owner's rooms). */
export interface BandQuota {
  /** The band's quota in bytes. */
  quota: number;
  /** Bytes this room may hold in all: the quota less what the band's other rooms hold. */
  roomMax: number;
}

/** What the app shows when a band is out of room for recordings. */
export const quotaMessage = (quota: number) =>
  `Your band has used its ${sizeText(quota)} for recordings. Delete some old takes to share new ones.`;

export class Takes {
  constructor(
    private readonly sql: Sql,
    /** The room whose R2 prefix holds the audio (a restored room keeps its old one). */
    private readonly room: string | (() => string),
    private readonly blobs: Blobs | null,
    private readonly now: () => number = () => Date.now(),
    /** This room's own limit (TAKES_QUOTA_GB), used alone when the room has no band owner. */
    readonly quota: number = TAKE_LIMITS.roomBytes,
  ) {
    sql.exec(TAKES_SCHEMA);
  }

  private prefix(): string {
    return typeof this.room === 'string' ? this.room : this.room();
  }

  private store(): Blobs {
    if (!this.blobs) throw new RoomError(501, 'This server doesn’t keep takes.');
    return this.blobs;
  }

  list(song: string): TakeInfo[] {
    return this.sql
      .exec('SELECT info FROM takes WHERE song = ? ORDER BY at, id', song)
      .map((r: Row) => JSON.parse(r.info as string) as TakeInfo);
  }

  usedBytes(): number {
    return Number(this.sql.exec('SELECT COALESCE(SUM(bytes), 0) AS n FROM takes')[0]!.n);
  }

  /** How many takes the room keeps, and their bytes. */
  usage(): { count: number; bytes: number } {
    const r = this.sql.exec('SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM takes')[0]!;
    return { count: Number(r.n), bytes: Number(r.b) };
  }

  /** Takes a member recorded, for their GDPR export. */
  by(member: string): (TakeInfo & { song: string })[] {
    return this.sql
      .exec('SELECT song, info FROM takes WHERE by = ? ORDER BY at, id', member)
      .map((r: Row) => ({ song: r.song as string, ...(JSON.parse(r.info as string) as TakeInfo) }));
  }

  private row(song: string, id: string): TakeInfo {
    const r = this.sql.exec('SELECT info FROM takes WHERE song = ? AND id = ?', song, id)[0];
    if (!r) throw new RoomError(404, 'No such take.');
    return JSON.parse(r.info as string) as TakeInfo;
  }

  private mayChange(by: Member, t: TakeInfo): void {
    if (by.role === 'viewer' || (t.by !== by.id && by.role !== 'owner'))
      throw new RoomError(403, 'Only the person who recorded this take can change it.');
  }

  /** Store a new take's audio and list it. `songExists` guards against uploads to removed songs. */
  async add(
    by: Member,
    song: string,
    id: string,
    metaRaw: unknown,
    body: ReadableStream | Uint8Array,
    bytes: number,
    band: BandQuota | null = null,
  ): Promise<TakeInfo> {
    if (by.role === 'viewer') throw new RoomError(403, 'Viewers can’t add takes.');
    if (!TAKE_ID.test(id)) throw new RoomError(400, 'Bad take id.');
    if (!Number.isInteger(bytes) || bytes <= 44) throw new RoomError(411, 'The take’s size is needed.');
    if (bytes > TAKE_LIMITS.takeBytes) throw new RoomError(413, 'This take is too long to share (over 90 MB).');
    const meta = checkTakeMeta(metaRaw);
    if (this.sql.exec('SELECT 1 FROM takes WHERE song = ? AND id = ?', song, id).length)
      throw new RoomError(409, 'That take is already shared.');
    const count = Number(this.sql.exec('SELECT COUNT(*) AS n FROM takes WHERE song = ?', song)[0]!.n);
    if (count >= TAKE_LIMITS.takesPerSong) throw new RoomError(429, 'This song has too many takes. Delete some old ones first.');
    // A band's quota (its owner's, from the Worker) replaces the room's own.
    const max = band ? band.roomMax : this.quota;
    // Uploads still on their way count too, or several at once would all fit.
    if (this.usedBytes() + this.uploading + bytes > max) throw new RoomError(507, quotaMessage(band ? band.quota : this.quota));
    const key = blobKey(this.prefix(), song, id);
    this.uploading += bytes;
    try {
      await this.store().put(key, body, bytes);
    } finally {
      this.uploading -= bytes;
    }
    if (!this.hasSong(song)) {
      // Removed, or the whole room, while the audio was on its way.
      await this.store().delete([key]);
      throw new RoomError(404, 'No such song.');
    }
    const info: TakeInfo = { id, by: by.id, bytes, at: this.now(), ...meta };
    this.sql.exec(
      'INSERT INTO takes (song, id, by, bytes, at, info) VALUES (?, ?, ?, ?, ?, ?)',
      song,
      id,
      by.id,
      bytes,
      info.at,
      JSON.stringify(info),
    );
    return info;
  }

  private uploading = 0;

  private hasSong(song: string): boolean {
    // A deleted room has no tables at all.
    if (!this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'songs'").length) return false;
    return this.sql.exec('SELECT 1 FROM songs WHERE id = ?', song).length > 0;
  }

  async audio(song: string, id: string) {
    this.row(song, id);
    const got = await this.store().get(blobKey(this.prefix(), song, id));
    if (!got) throw new RoomError(404, 'The take’s audio is missing.');
    return got;
  }

  /** Rename or nudge a take. */
  update(by: Member, song: string, id: string, patch: { name?: unknown; offsetMs?: unknown }): TakeInfo {
    const t = this.row(song, id);
    this.mayChange(by, t);
    const next = { ...t };
    if (typeof patch.name === 'string') next.name = patch.name.replace(/\s+/g, ' ').trim().slice(0, 80) || t.name;
    if (num(patch.offsetMs, -HOUR, HOUR)) next.offsetMs = patch.offsetMs;
    this.sql.exec('UPDATE takes SET info = ? WHERE song = ? AND id = ?', JSON.stringify(next), song, id);
    return next;
  }

  async remove(by: Member, song: string, id: string): Promise<void> {
    const t = this.row(song, id);
    this.mayChange(by, t);
    this.sql.exec('DELETE FROM takes WHERE song = ? AND id = ?', song, id);
    await this.blobs?.delete([blobKey(this.prefix(), song, id)]);
  }

  /**
   * After a restore: unlist takes whose audio is gone (deleted after the backup, or kept in
   * another server's R2). Returns them. Without a blob store nothing is checked.
   */
  async dropMissing(): Promise<{ song: string; id: string; name: string }[]> {
    if (!this.blobs) return [];
    const gone: { song: string; id: string; name: string }[] = [];
    for (const r of this.sql.exec('SELECT song, id, info FROM takes')) {
      if (await this.blobs.exists(blobKey(this.prefix(), r.song as string, r.id as string))) continue;
      this.sql.exec('DELETE FROM takes WHERE song = ? AND id = ?', r.song as string, r.id as string);
      gone.push({ song: r.song as string, id: r.id as string, name: (JSON.parse(r.info as string) as TakeInfo).name });
    }
    return gone;
  }

  /**
   * The takes of a song (null: of the whole room) go, before the song does. Audio first: when the
   * store can't delete it now, the takes are still listed and the caller can try again.
   */
  async removeSong(song: string | null): Promise<void> {
    for (;;) {
      const rows = song
        ? this.sql.exec('SELECT song, id FROM takes WHERE song = ? LIMIT 1000', song)
        : this.sql.exec('SELECT song, id FROM takes LIMIT 1000');
      if (!rows.length) return;
      await this.blobs?.delete(rows.map((r) => blobKey(this.prefix(), r.song as string, r.id as string)));
      for (const r of rows) this.sql.exec('DELETE FROM takes WHERE song = ? AND id = ?', r.song as string, r.id as string);
    }
  }
}
