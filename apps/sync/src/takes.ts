// Recorded takes of shared songs (docs/22#takes): the list in the room's SQLite, the audio in a
// blob store (R2 in production, a Map in tests). Every take is shared with the room; only the
// member who recorded it (or the owner) renames, nudges or deletes it.

import type { Member, TakeInfo } from '@fretline/song-core/live';
import { RoomError, type Row, type Sql } from './room.ts';

export const TAKE_LIMITS = {
  /** One take's audio (a 10-minute mono 48 kHz WAV is about 58 MB; the Workers free plan takes 100 MB bodies). */
  takeBytes: 90_000_000,
  /** All takes of a room. */
  roomBytes: 10_000_000_000,
  takesPerSong: 500,
} as const;

/** What the server needs from R2. */
export interface Blobs {
  put(key: string, body: ReadableStream | Uint8Array, bytes: number): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream | Uint8Array; bytes: number } | null>;
  delete(keys: string[]): Promise<void>;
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

export class Takes {
  constructor(
    private readonly sql: Sql,
    private readonly room: string,
    private readonly blobs: Blobs | null,
    private readonly now: () => number = () => Date.now(),
  ) {
    sql.exec(TAKES_SCHEMA);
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
  async add(by: Member, song: string, id: string, metaRaw: unknown, body: ReadableStream | Uint8Array, bytes: number): Promise<TakeInfo> {
    if (by.role === 'viewer') throw new RoomError(403, 'Viewers can’t add takes.');
    if (!TAKE_ID.test(id)) throw new RoomError(400, 'Bad take id.');
    if (!Number.isInteger(bytes) || bytes <= 44) throw new RoomError(411, 'The take’s size is needed.');
    if (bytes > TAKE_LIMITS.takeBytes) throw new RoomError(413, 'This take is too long to share (over 90 MB).');
    const meta = checkTakeMeta(metaRaw);
    if (this.sql.exec('SELECT 1 FROM takes WHERE song = ? AND id = ?', song, id).length)
      throw new RoomError(409, 'That take is already shared.');
    const count = Number(this.sql.exec('SELECT COUNT(*) AS n FROM takes WHERE song = ?', song)[0]!.n);
    if (count >= TAKE_LIMITS.takesPerSong) throw new RoomError(429, 'This song has too many takes. Delete some old ones first.');
    if (this.usedBytes() + bytes > TAKE_LIMITS.roomBytes)
      throw new RoomError(507, 'The shared takes are full (10 GB). Delete some old ones first.');
    await this.store().put(blobKey(this.room, song, id), body, bytes);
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

  async audio(song: string, id: string) {
    this.row(song, id);
    const got = await this.store().get(blobKey(this.room, song, id));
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
    await this.blobs?.delete([blobKey(this.room, song, id)]);
  }

  /** A song left the room (or the room was deleted): its takes go too. */
  async removeSong(song: string | null): Promise<void> {
    const rows = song ? this.sql.exec('SELECT song, id FROM takes WHERE song = ?', song) : this.sql.exec('SELECT song, id FROM takes');
    if (song) this.sql.exec('DELETE FROM takes WHERE song = ?', song);
    else this.sql.exec('DELETE FROM takes');
    const keys = rows.map((r) => blobKey(this.room, r.song as string, r.id as string));
    for (let i = 0; i < keys.length; i += 1000) await this.blobs?.delete(keys.slice(i, i + 1000));
  }
}
