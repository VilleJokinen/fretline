// Notes pinned to bars of shared songs (docs/22#notes): a small table in the room's SQLite.
// Anyone in the room (viewers too) can write a note and resolve or reopen any note; only the
// writer edits its text; the writer or the owner deletes it.

import type { Member, NoteEdit, NoteInfo } from '@fretline/song-core/live';
import { RoomError, type Row, type Sql } from './room.ts';

export const NOTE_LIMITS = {
  text: 2000,
  perSong: 500,
} as const;

const NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const BAR_ID = /^[A-Za-z0-9_#-]{1,32}$/;
const TRACK_ID = /^[A-Za-z0-9#-]{1,24}$/;

export const NOTES_SCHEMA =
  'CREATE TABLE IF NOT EXISTS notes (song TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, info TEXT NOT NULL, PRIMARY KEY (song, id))';

/** Trims a note's text; keeps line breaks (at most two in a row). */
function cleanText(v: unknown): string {
  if (typeof v !== 'string') throw new RoomError(400, 'Bad note text.');
  const t = v
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!t) throw new RoomError(400, 'A note needs some text.');
  if (t.length > NOTE_LIMITS.text) throw new RoomError(413, `Notes are at most ${NOTE_LIMITS.text} characters.`);
  return t;
}

export class Notes {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = () => Date.now(),
  ) {
    sql.exec(NOTES_SCHEMA);
  }

  list(song: string): NoteInfo[] {
    return this.sql
      .exec('SELECT info FROM notes WHERE song = ? ORDER BY at, id', song)
      .map((r: Row) => JSON.parse(r.info as string) as NoteInfo);
  }

  private get(song: string, id: string): NoteInfo | null {
    const r = this.sql.exec('SELECT info FROM notes WHERE song = ? AND id = ?', song, id)[0];
    return r ? (JSON.parse(r.info as string) as NoteInfo) : null;
  }

  private put(song: string, n: NoteInfo): void {
    this.sql.exec('INSERT OR REPLACE INTO notes (song, id, at, info) VALUES (?, ?, ?, ?)', song, n.id, n.at, JSON.stringify(n));
  }

  /** Adds a note (new id) or changes one. Returns the stored note. */
  write(by: Member, song: string, edit: NoteEdit): NoteInfo {
    const e = (edit ?? {}) as unknown as Record<string, unknown>;
    if (typeof e.id !== 'string' || !NOTE_ID.test(e.id)) throw new RoomError(400, 'Bad note id.');
    const old = this.get(song, e.id);
    const t = this.now();
    if (!old) {
      if (typeof e.bar !== 'string' || !BAR_ID.test(e.bar)) throw new RoomError(400, 'Bad bar.');
      if (e.track !== undefined && (typeof e.track !== 'string' || !TRACK_ID.test(e.track))) throw new RoomError(400, 'Bad track.');
      const n = Number(this.sql.exec('SELECT COUNT(*) AS n FROM notes WHERE song = ?', song)[0]!.n);
      if (n >= NOTE_LIMITS.perSong) throw new RoomError(413, `A song can have at most ${NOTE_LIMITS.perSong} notes.`);
      const note: NoteInfo = { id: e.id, bar: e.bar, text: cleanText(e.text), by: by.id, at: t };
      if (e.track) note.track = e.track;
      if (e.agent === 'claude') note.agent = 'claude';
      if (e.resolved === true) note.resolved = { by: by.id, at: t };
      this.put(song, note);
      return note;
    }
    const note: NoteInfo = { ...old };
    if (e.text !== undefined) {
      if (old.by !== by.id) throw new RoomError(403, 'Only whoever wrote a note can change its text.');
      const text = cleanText(e.text);
      if (text !== old.text) {
        note.text = text;
        note.edited = t;
      }
    }
    if (e.resolved === true && !old.resolved) note.resolved = { by: by.id, at: t };
    if (e.resolved === false) delete note.resolved;
    this.put(song, note);
    return note;
  }

  remove(by: Member, song: string, id: string): void {
    const old = this.get(song, id);
    if (!old) return;
    if (old.by !== by.id && by.role !== 'owner') throw new RoomError(403, 'Only whoever wrote a note, or the owner, can delete it.');
    this.sql.exec('DELETE FROM notes WHERE song = ? AND id = ?', song, id);
  }

  /** Notes a member wrote, for their GDPR export. */
  by(member: string): (NoteInfo & { song: string })[] {
    return this.sql
      .exec('SELECT song, info FROM notes ORDER BY at, id')
      .map((r: Row) => ({ song: r.song as string, ...(JSON.parse(r.info as string) as NoteInfo) }))
      .filter((n) => n.by === member);
  }

  /** A song (or, with null, the whole room) was deleted. */
  removeSong(song: string | null): void {
    if (song === null) this.sql.exec('DELETE FROM notes');
    else this.sql.exec('DELETE FROM notes WHERE song = ?', song);
  }
}
