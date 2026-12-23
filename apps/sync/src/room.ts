// One room of the sync server: its members, device keys, invites, songs and their edit logs
// (docs/22). Pure logic over a synchronous SQL interface, so the same code runs in the Durable
// Object (its SQLite storage) and in tests (bun:sqlite).
//
// The server never repairs songs. It checks each op's shape (song-core `validOp`), puts every
// batch in one order per song, keeps the current keys and the log, and forwards batches. Every
// client flattens the same keys with the same song-core and so shows the same song.

import {
  BATCH_LIMITS,
  BATCH_TOO_BIG,
  LIVE_PROTOCOL,
  validOp,
  type Json,
  type Member,
  type Op,
  type Role,
  type Sequenced,
  type ServerMsg,
} from '@fretline/song-core/live';
import { PRODUCT_NAME } from '../../../product-name.ts';

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;

export interface Sql {
  exec(query: string, ...bindings: SqlValue[]): Row[];
  /** Run `fn` atomically. */
  tx<T>(fn: () => T): T;
}

export const LIMITS = {
  /** Ops in one batch (a large paste or a whole-song rewrite by Claude). */
  batchOps: BATCH_LIMITS.ops,
  /** Bytes of one batch's ops as JSON. */
  batchBytes: BATCH_LIMITS.json,
  /**
   * UTF-8 bytes of one batch's row in the edit log: its ops and what they replace. Cloudflare stores
   * at most 8 MB in a row (https://developers.cloudflare.com/durable-objects/platform/limits/, read
   * 2026-12-22) and the insert throws above that.
   */
  logRowBytes: 7_500_000,
  /** Bytes of one song's keys and values (a 1000-bar, 8-track song is about 6 MB). */
  songBytes: 24_000_000,
  songs: 200,
  /** Default people per room; the server's MEMBERS_PER_ROOM changes it (config.ts). */
  members: 16,
  invitesOpen: 20,
  /** Behind by more than this many batches, a client gets a snapshot instead. */
  catchUpBatches: 2_000,
  inviteDays: { default: 7, max: 30 },
  inviteUses: { default: 10, max: 50 },
  historySessions: 200,
  /** Bytes of one song's edit log (its history). A long band's year of editing is far below this. */
  logBytes: 300_000_000,
  /**
   * UTF-8 bytes of all songs and their history in one room. A Durable Object stores at most 10 GB
   * (https://developers.cloudflare.com/durable-objects/platform/limits/, read 2026-12-23); what is
   * left holds indexes, notes and the take list. 200 full songs are 4.8 GB.
   */
  roomBytes: 8_000_000_000,
  /** Default days of history kept (HISTORY_DAYS); older batches are pruned daily. */
  historyDays: 90,
  /** The latest batches of a song are always kept, however old: what a reconnecting client catches up from. */
  keepBatches: 2_000,
} as const;

/** Batches smaller than this in all are always sent as they are, however small the song. */
const CATCH_UP_BYTES = 100_000;

export interface RoomOptions {
  /** People in the room at most (MEMBERS_PER_ROOM). */
  members?: number;
  /** How long edit history is kept (HISTORY_DAYS), in ms. */
  historyMs?: number;
}

export const ROOM_FULL =
  'This shared band is out of space. Remove a song it no longer needs, or make a copy of this one and share that instead.';

/** Why a room refuses edits when its owner has no Bands (docs/29 §7). */
export const READ_ONLY = 'This band’s room is read-only: its owner needs Bands to edit again. You can still play and copy its songs.';

/** A pause longer than this ends an editing session in the history. */
export const SESSION_GAP_MS = 10 * 60_000;

export interface HistorySession {
  user: string;
  agent?: 'claude';
  /** First and last batch of the session. */
  from: number;
  to: number;
  start: number;
  end: number;
  batches: number;
}

/** A song's newest version and who made it, for the library's "changed" markers. */
export interface SongHead {
  id: string;
  seq: number;
  /** Who made the newest batch and when; absent while nobody has edited the song since it was shared. */
  user?: string;
  agent?: 'claude';
  at?: number;
}

/** The message was dropped: the client sends its unconfirmed edits again, in order, after a pause. */
export const SLOW_DOWN: ServerMsg = { t: 'error', code: 'rate', message: 'Slow down.' };

export class RoomError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ProfileIn {
  id: string;
  name: string;
  color: string;
}

const PROFILE_ID = /^[a-z0-9]{16}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const SONG_ID = /^[A-Za-z0-9_-]{1,40}$/;

export function checkProfile(p: unknown): ProfileIn {
  const r = (p ?? {}) as Record<string, unknown>;
  if (typeof r.id !== 'string' || !PROFILE_ID.test(r.id)) throw new RoomError(400, 'Bad profile id.');
  const name = typeof r.name === 'string' ? r.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
  const color = typeof r.color === 'string' && COLOR.test(r.color) ? r.color.toLowerCase() : '#888888';
  return { id: r.id, name: name || 'Bandmate', color };
}

/** Bytes of a string as SQLite stores it (`length` counts UTF-16 units). */
const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** The part of a batch id that names the run of the app that made it (the app's `<run>.<doc>:<n>`). */
const deviceOf = (batch: string): string => batch.split(/[.:]/, 1)[0]!;

/** 32 random bytes, base64url. */
export function newToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function hash(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, role TEXT NOT NULL, joined INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, member TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, role TEXT NOT NULL, uses INTEGER NOT NULL, expires INTEGER NOT NULL, by TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS songs (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, bytes INTEGER NOT NULL, created INTEGER NOT NULL, logBytes INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS state (song TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (song, k))',
  // `prev`: each op's key as it was before, so the song can be shown as it was at any seq.
  'CREATE TABLE IF NOT EXISTS log (song TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL, ops TEXT NOT NULL, prev TEXT NOT NULL, PRIMARY KEY (song, seq))',
  'CREATE INDEX IF NOT EXISTS log_id ON log (song, id)',
];

/** The room's tables, made or brought up to date: in a new room, and in one whose storage a delete wiped. */
export function createRoomTables(sql: Sql): void {
  for (const q of SCHEMA) sql.exec(q);
  // docs/29: members are tied to accounts. Rooms made before that get the column here.
  if (!sql.exec('PRAGMA table_info(members)').some((c) => c.name === 'account')) sql.exec('ALTER TABLE members ADD COLUMN account TEXT');
  // Pruning: batches up to `floor` are gone; the song can be shown as it was at `floor` or later.
  if (!sql.exec('PRAGMA table_info(songs)').some((c) => c.name === 'floor'))
    sql.exec('ALTER TABLE songs ADD COLUMN floor INTEGER NOT NULL DEFAULT 0');
}

const toMember = (r: Row): Member => ({ id: r.id as string, name: r.name as string, color: r.color as string, role: r.role as Role });

export class Room {
  private readonly maxMembers: number;
  private readonly historyMs: number;

  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = () => Date.now(),
    opts: RoomOptions = {},
  ) {
    this.maxMembers = opts.members ?? LIMITS.members;
    this.historyMs = opts.historyMs ?? LIMITS.historyDays * 86_400_000;
    createRoomTables(sql);
  }

  /** False when the owner's Bands has lapsed (set by the Worker on every call; docs/29 §7). */
  get writable(): boolean {
    return this.sql.exec("SELECT v FROM meta WHERE k = 'writable'")[0]?.v !== '0';
  }

  set writable(v: boolean) {
    if (v === this.writable) return;
    this.sql.exec("INSERT INTO meta (k, v) VALUES ('writable', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", v ? '1' : '0');
  }

  private mustWrite(): void {
    if (!this.writable) throw new RoomError(403, READ_ONLY);
  }

  /** The account a member is tied to, if any. Never sent to clients. */
  accountOf(memberId: string): string | null {
    return (this.sql.exec('SELECT account FROM members WHERE id = ?', memberId)[0]?.account as string | null | undefined) ?? null;
  }

  private memberByAccount(account: string): Member | null {
    const r = this.sql.exec('SELECT * FROM members WHERE account = ?', account)[0];
    return r ? toMember(r) : null;
  }

  private async addDevice(member: string): Promise<string> {
    const key = newToken();
    this.sql.exec('INSERT INTO devices (hash, member, created) VALUES (?, ?, ?)', await hash(key), member, this.now());
    return key;
  }

  /** The room whose R2 prefix holds this room's takes: itself, or the room a backup came from. */
  get blobRoom(): string | null {
    return (this.sql.exec("SELECT v FROM meta WHERE k = 'blobRoom'")[0]?.v as string | undefined) ?? null;
  }

  get exists(): boolean {
    // After a delete, storage.deleteAll() has dropped the tables too, and the Durable Object can
    // stay alive until it is evicted: no `meta` table means no room.
    if (!this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").length) return false;
    return this.sql.exec("SELECT 1 FROM meta WHERE k = 'created'").length > 0;
  }

  // ── Members, devices, invites ────────────────────────────────────────────────────────────

  /** Make the room with its owner; returns the owner's device key. */
  async create(profile: ProfileIn, account: string | null = null): Promise<string> {
    if (this.exists) throw new RoomError(409, 'Room exists.');
    const key = newToken();
    const h = await hash(key);
    this.sql.tx(() => {
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('created', ?)", String(this.now()));
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('protocol', ?)", String(LIVE_PROTOCOL));
      this.sql.exec(
        'INSERT INTO members (id, name, color, role, joined, account) VALUES (?, ?, ?, ?, ?, ?)',
        profile.id,
        profile.name,
        profile.color,
        'owner',
        this.now(),
        account,
      );
      this.sql.exec('INSERT INTO devices (hash, member, created) VALUES (?, ?, ?)', h, profile.id, this.now());
    });
    return key;
  }

  /** The member a device key belongs to, or null. */
  async member(key: unknown): Promise<Member | null> {
    if (typeof key !== 'string' || key.length < 20 || key.length > 100) return null;
    const rows = this.sql.exec('SELECT m.* FROM devices d JOIN members m ON m.id = d.member WHERE d.hash = ?', await hash(key));
    return rows[0] ? toMember(rows[0]) : null;
  }

  async auth(key: unknown): Promise<Member> {
    const m = await this.member(key);
    if (!m) throw new RoomError(401, 'Unknown device key.');
    return m;
  }

  members(): Member[] {
    return this.sql.exec('SELECT * FROM members ORDER BY joined, id').map(toMember);
  }

  /** An invite link token. Owners invite anyone; editors invite editors and viewers. */
  async invite(
    by: Member,
    opts: { role?: unknown; uses?: unknown; days?: unknown } = {},
  ): Promise<{ token: string; expires: number; uses: number; role: Role }> {
    if (by.role === 'viewer') throw new RoomError(403, 'Viewers cannot invite.');
    this.mustWrite();
    const role: Role = opts.role === 'viewer' ? 'viewer' : 'editor';
    const clamp = (v: unknown, d: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? Math.min(v, max) : d);
    const uses = clamp(opts.uses, LIMITS.inviteUses.default, LIMITS.inviteUses.max);
    const days = clamp(opts.days, LIMITS.inviteDays.default, LIMITS.inviteDays.max);
    const expires = this.now() + days * 86_400_000;
    this.sql.exec('DELETE FROM invites WHERE expires < ? OR uses <= 0', this.now());
    const open = Number(this.sql.exec('SELECT COUNT(*) AS n FROM invites')[0]!.n);
    if (open >= LIMITS.invitesOpen) throw new RoomError(429, 'Too many open invites.');
    const token = newToken();
    this.sql.exec(
      'INSERT INTO invites (hash, role, uses, expires, by) VALUES (?, ?, ?, ?, ?)',
      await hash(token),
      role,
      uses,
      expires,
      by.id,
    );
    return { token, expires, uses, role };
  }

  /** Open invites (owner only): an id to revoke each by, never the token itself. */
  invites(by: Member): { id: string; role: Role; uses: number; expires: number }[] {
    if (by.role !== 'owner') throw new RoomError(403, 'Only the owner sees the invites.');
    this.sql.exec('DELETE FROM invites WHERE expires < ? OR uses <= 0', this.now());
    return this.sql.exec('SELECT hash, role, uses, expires FROM invites ORDER BY expires').map((r) => ({
      id: (r.hash as string).slice(0, 16),
      role: r.role as Role,
      uses: Number(r.uses),
      expires: Number(r.expires),
    }));
  }

  revokeInvite(by: Member, id: string): void {
    if (by.role !== 'owner') throw new RoomError(403, 'Only the owner can revoke invites.');
    if (!/^[0-9a-f]{16}$/.test(id)) throw new RoomError(400, 'Bad invite id.');
    this.sql.exec('DELETE FROM invites WHERE substr(hash, 1, 16) = ?', id);
  }

  /**
   * Join with an invite: a new device key. With an account (docs/29), an account that is already
   * a member gets a new device for that member; otherwise the profile becomes a new member. A
   * profile id already in the room is refused: ids are visible to every member.
   */
  async join(token: unknown, profile: ProfileIn, account: string | null = null): Promise<{ key: string; member: Member }> {
    if (typeof token !== 'string' || token.length > 100) throw new RoomError(400, 'Bad invite.');
    const h = await hash(token);
    const key = newToken();
    const kh = await hash(key);
    return this.sql.tx(() => {
      const inv = this.sql.exec('SELECT * FROM invites WHERE hash = ?', h)[0];
      if (!inv || Number(inv.expires) < this.now() || Number(inv.uses) <= 0)
        throw new RoomError(403, 'This invite has expired or been used up.');
      let id = profile.id;
      const mine = account ? this.memberByAccount(account) : null;
      const known = this.sql.exec('SELECT * FROM members WHERE id = ?', profile.id)[0];
      if (mine) {
        id = mine.id;
      } else if (known) {
        // Every member sees every profile id, so an id proves nothing: an invite never hands over
        // an existing member (it would give that member's role, the owner's included). The same
        // person on another device signs in (`mine` above) or uses their old device's key.
        throw new RoomError(409, 'Someone in this room already has this profile. Open the room on the device you joined with, or sign in.');
      } else {
        this.mustWrite();
        const n = Number(this.sql.exec('SELECT COUNT(*) AS n FROM members')[0]!.n);
        if (n >= this.maxMembers)
          throw new RoomError(403, `This song is shared with ${this.maxMembers} people already, the most it can have.`);
        this.sql.exec(
          'INSERT INTO members (id, name, color, role, joined, account) VALUES (?, ?, ?, ?, ?, ?)',
          profile.id,
          profile.name,
          profile.color,
          inv.role as string,
          this.now(),
          account,
        );
      }
      this.sql.exec('UPDATE invites SET uses = uses - 1 WHERE hash = ?', h);
      this.sql.exec('INSERT INTO devices (hash, member, created) VALUES (?, ?, ?)', kh, id, this.now());
      return { key, member: toMember(this.sql.exec('SELECT * FROM members WHERE id = ?', id)[0]!) };
    });
  }

  /** Tie a member who joined before accounts to the signed-in account (docs/29 §4). */
  link(by: Member, account: string): Member {
    const current = this.accountOf(by.id);
    if (current === account) return by;
    if (current) throw new RoomError(409, 'You are in this room with another account.');
    if (this.memberByAccount(account)) throw new RoomError(409, 'Your account is already in this room on another device.');
    this.sql.exec('UPDATE members SET account = ? WHERE id = ?', account, by.id);
    return by;
  }

  /** A new device key for the account's member (signed in on a new device; docs/29 §5). */
  async deviceFor(account: string): Promise<{ key: string; member: Member }> {
    const m = this.memberByAccount(account);
    if (!m) throw new RoomError(404, 'You are not in this room.');
    return { key: await this.addDevice(m.id), member: m };
  }

  /** The owner hands the room to another member; the old owner becomes an editor. */
  transfer(by: Member, to: unknown, needAccount: boolean): Member[] {
    if (by.role !== 'owner') throw new RoomError(403, 'Only the owner can hand the room over.');
    const target = typeof to === 'string' ? this.members().find((m) => m.id === to) : undefined;
    if (!target || target.id === by.id) throw new RoomError(400, 'Choose another member.');
    if (needAccount && !this.accountOf(target.id)) throw new RoomError(400, 'They need to sign in to an account first.');
    this.sql.tx(() => {
      this.sql.exec("UPDATE members SET role = 'editor' WHERE id = ?", by.id);
      this.sql.exec("UPDATE members SET role = 'owner' WHERE id = ?", target.id);
    });
    return this.members();
  }

  /** Sign out everywhere: the account's devices lose this room. */
  revokeAccount(account: string): void {
    const m = this.memberByAccount(account);
    if (m) this.sql.exec('DELETE FROM devices WHERE member = ?', m.id);
  }

  /** Who can get in: members, those of them without an account, device keys and invites. */
  access(): { members: number; guests: number; devices: number; invites: number } {
    const n = (q: string) => Number(this.sql.exec(`SELECT COUNT(*) AS n FROM ${q}`)[0]!.n);
    return { members: n('members'), guests: n('members WHERE account IS NULL'), devices: n('devices'), invites: n('invites') };
  }

  /** Every device key and invite stops working. Members, songs and takes stay. */
  signOutAll(): void {
    this.sql.tx(() => {
      for (const t of ['devices', 'invites']) this.sql.exec(`DELETE FROM ${t}`);
    });
  }

  /**
   * The account was deleted (docs/29 §6). Its member leaves; an owner's room passes to the
   * longest-standing member with an account, editors before viewers. `empty`: nobody to take
   * it over, so the caller deletes the room.
   */
  accountDeleted(account: string): { member: string | null; owner: string | null; empty: boolean } {
    const m = this.memberByAccount(account);
    if (!m) {
      // Already gone (a retry): the accounts index may not have heard who took over.
      const now = this.sql.exec("SELECT id FROM members WHERE role = 'owner'")[0];
      return { member: null, owner: (now?.id as string | undefined) ?? null, empty: false };
    }
    let owner: string | null = null;
    if (m.role === 'owner') {
      const next = this.sql.exec(
        "SELECT id FROM members WHERE id != ? AND account IS NOT NULL ORDER BY CASE role WHEN 'editor' THEN 0 ELSE 1 END, joined, id LIMIT 1",
        m.id,
      )[0];
      if (!next) return { member: m.id, owner: null, empty: true };
      owner = next.id as string;
    }
    this.sql.tx(() => {
      if (owner) this.sql.exec("UPDATE members SET role = 'owner' WHERE id = ?", owner);
      this.sql.exec('DELETE FROM devices WHERE member = ?', m.id);
      // Links they made stop working: nothing of theirs keeps letting people in.
      this.sql.exec('DELETE FROM invites WHERE by = ?', m.id);
      this.sql.exec('DELETE FROM members WHERE id = ?', m.id);
    });
    return { member: m.id, owner, empty: false };
  }

  /**
   * Remove a member (the owner removes anyone else; anyone removes themselves). Their keys stop
   * working, and so do the open invites when the owner removed them: a new link lets them back in.
   */
  removeMember(by: Member, id: string): void {
    if (id !== by.id && by.role !== 'owner') throw new RoomError(403, 'Only the owner can remove others.');
    if (id === by.id && by.role === 'owner') throw new RoomError(400, 'The owner deletes the room instead of leaving.');
    this.sql.tx(() => {
      // The band's links are in its chat, which the person being put out has read.
      if (id !== by.id) this.sql.exec('DELETE FROM invites');
      // Someone leaving takes only the links they made with them.
      else this.sql.exec('DELETE FROM invites WHERE by = ?', id);
      this.sql.exec('DELETE FROM devices WHERE member = ?', id);
      this.sql.exec('DELETE FROM members WHERE id = ?', id);
    });
  }

  /** Change your own name and colour. */
  rename(by: Member, profile: ProfileIn): Member {
    this.sql.exec('UPDATE members SET name = ?, color = ? WHERE id = ?', profile.name, profile.color, by.id);
    return { ...by, name: profile.name, color: profile.color };
  }

  /** Checked before a room's recordings go, which come first (room-api.ts). */
  mayDelete(by: Member): void {
    if (by.role !== 'owner') throw new RoomError(403, 'Only the owner can delete this.');
  }

  /** Delete everything (the owner; null when the Worker deletes a room nobody can take over). */
  deleteAll(by: Member | null): void {
    if (by) this.mayDelete(by);
    this.sql.tx(() => {
      for (const t of ['meta', 'members', 'devices', 'invites', 'songs', 'state', 'log']) this.sql.exec(`DELETE FROM ${t}`);
    });
  }

  // ── Songs ────────────────────────────────────────────────────────────────────────────────

  songs(): { id: string; seq: number }[] {
    return this.sql.exec('SELECT id, seq FROM songs ORDER BY created, id').map((r) => ({ id: r.id as string, seq: Number(r.seq) }));
  }

  songTitles(): { id: string; title: string }[] {
    return this.sql
      .exec("SELECT s.id, t.v FROM songs s LEFT JOIN state t ON t.song = s.id AND t.k = 'meta/title' ORDER BY s.created, s.id")
      .map((r) => ({ id: r.id as string, title: typeof r.v === 'string' ? String(JSON.parse(r.v)) : '' }));
  }

  /** Each song's newest version with its author and time: one log row per song, however long the history. */
  songHeads(): SongHead[] {
    return this.sql
      .exec('SELECT s.id, s.seq, l.author, l.at FROM songs s LEFT JOIN log l ON l.song = s.id AND l.seq = s.seq ORDER BY s.created, s.id')
      .map((r) => {
        const head: SongHead = { id: r.id as string, seq: Number(r.seq) };
        if (r.author === null || r.author === undefined) return head;
        const a = JSON.parse(r.author as string) as { user: string; agent?: 'claude' };
        return { ...head, user: a.user, ...(a.agent ? { agent: a.agent } : {}), at: Number(r.at) };
      });
  }

  /** Add a song with its first keys (seq 0). */
  addSong(by: Member, id: unknown, keys: unknown): void {
    if (by.role === 'viewer') throw new RoomError(403, 'Viewers cannot add songs.');
    this.mustWrite();
    if (typeof id !== 'string' || !SONG_ID.test(id)) throw new RoomError(400, 'Bad song id.');
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw new RoomError(400, 'Bad song keys.');
    const entries = Object.entries(keys as Record<string, Json>);
    if (entries.length > LIMITS.batchOps * 4) throw new RoomError(413, 'Song too large.');
    let bytes = 0;
    for (const [k, v] of entries) {
      if (!validOp({ k, v })) throw new RoomError(400, `Bad key ${k.slice(0, 80)}.`);
      bytes += utf8Bytes(k) + utf8Bytes(JSON.stringify(v));
    }
    if (bytes > LIMITS.songBytes) throw new RoomError(413, 'Song too large.');
    this.sql.tx(() => {
      if (this.sql.exec('SELECT 1 FROM songs WHERE id = ?', id).length) throw new RoomError(409, 'Song exists.');
      if (this.songs().length >= LIMITS.songs) throw new RoomError(403, 'Too many songs.');
      if (this.dataBytes() + bytes > LIMITS.roomBytes) throw new RoomError(413, ROOM_FULL);
      this.sql.exec('INSERT INTO songs (id, seq, bytes, created) VALUES (?, 0, ?, ?)', id, bytes, this.now());
      for (const [k, v] of entries) this.sql.exec('INSERT INTO state (song, k, v) VALUES (?, ?, ?)', id, k, JSON.stringify(v));
    });
  }

  /** Checked before a song's recordings go, which come first (room-api.ts). */
  mayRemoveSong(by: Member | null): void {
    if (by?.role === 'viewer') throw new RoomError(403, 'Viewers cannot remove songs.');
  }

  /** `by` null: the operator, on a report (docs/36). */
  removeSong(by: Member | null, id: string): void {
    this.mayRemoveSong(by);
    this.sql.tx(() => {
      for (const t of ['state', 'log']) this.sql.exec(`DELETE FROM ${t} WHERE song = ?`, id);
      this.sql.exec('DELETE FROM songs WHERE id = ?', id);
    });
  }

  seqOf(song: string): number | null {
    const r = this.sql.exec('SELECT seq FROM songs WHERE id = ?', song)[0];
    return r ? Number(r.seq) : null;
  }

  /** The oldest version the kept history can still show (0 until something was pruned). */
  floorOf(song: string): number {
    return Number(this.sql.exec('SELECT floor FROM songs WHERE id = ?', song)[0]?.floor ?? 0);
  }

  /** What a client that has seen up to `have` needs: the batches since, or a snapshot. */
  catchUp(song: string, have: number): ServerMsg[] {
    const seq = this.seqOf(song);
    if (seq === null) return [{ t: 'song', id: song, removed: true }];
    if (have > 0 && have === seq) return [];
    // Batches older than the floor were pruned: a client further behind gets a snapshot.
    if (have > 0 && have < seq && seq - have <= LIMITS.catchUpBatches && have >= this.floorOf(song) && !this.farBehind(song, have)) {
      return this.sql
        .exec('SELECT * FROM log WHERE song = ? AND seq > ? ORDER BY seq', song, have)
        .map((r) => ({ t: 'batch' as const, song, b: this.toSequenced(r) }));
    }
    const keys: Record<string, Json> = {};
    for (const r of this.sql.exec('SELECT k, v FROM state WHERE song = ? ORDER BY k', song))
      keys[r.k as string] = JSON.parse(r.v as string) as Json;
    return [{ t: 'snapshot', song, seq, keys }];
  }

  /**
   * Whether the batches since `have` are more to send than the song itself (whole-song rewrites, one
   * after another). The log can be larger than the memory a room has, and reading it would end it.
   */
  private farBehind(song: string, have: number): boolean {
    const n = Number(this.sql.exec('SELECT SUM(length(ops)) AS n FROM log WHERE song = ? AND seq > ?', song, have)[0]!.n);
    return n > CATCH_UP_BYTES && n > Number(this.sql.exec('SELECT bytes FROM songs WHERE id = ?', song)[0]!.bytes);
  }

  private toSequenced(r: Row): Sequenced {
    return {
      seq: Number(r.seq),
      id: r.id as string,
      author: JSON.parse(r.author as string),
      at: Number(r.at),
      ops: JSON.parse(r.ops as string),
    };
  }

  /** Whether a client speaking `protocol` may edit (an older or newer one may only watch). */
  canEdit(m: Member, protocol: number): boolean {
    return m.role !== 'viewer' && protocol === LIVE_PROTOCOL && this.writable;
  }

  /**
   * Order a batch: check it, give it the next sequence number, apply it to the song's keys and
   * log it. The author is the member the device key belongs to (an agent label is kept).
   * `after`: the client's own batch before this one, which must be in the log already, so that a
   * member's edits keep their order when the rate limit dropped one of them.
   */
  order(
    by: Member,
    protocol: number,
    song: unknown,
    batch: unknown,
    after?: unknown,
  ): { ok: true; msg: ServerMsg } | { ok: false; msg: ServerMsg } {
    const b = (batch ?? {}) as { id?: unknown; ops?: unknown; author?: { agent?: unknown }; since?: unknown };
    const id = typeof b.id === 'string' && b.id.length <= 80 ? b.id : '';
    const reject = (reason: string) => ({ ok: false as const, msg: { t: 'reject' as const, song: String(song).slice(0, 40), id, reason } });
    if (typeof song !== 'string' || this.seqOf(song) === null) return reject('No such song.');
    if (!id) return reject('Bad batch id.');
    // A client resends what it hadn't seen confirmed after a reconnect: never order a batch twice.
    if (this.sql.exec('SELECT 1 FROM log WHERE song = ? AND id = ?', song, id).length) return reject('Already applied.');
    if (!this.canEdit(by, protocol))
      return reject(
        by.role === 'viewer' ? 'Viewers cannot edit.' : !this.writable ? READ_ONLY : `Update ${PRODUCT_NAME} to edit this song.`,
      );
    if (!Array.isArray(b.ops) || b.ops.length === 0) return reject('Bad batch size.');
    if (b.ops.length > LIMITS.batchOps) return reject(BATCH_TOO_BIG);
    if (after !== undefined && !this.sql.exec('SELECT 1 FROM log WHERE song = ? AND id = ?', song, String(after)).length)
      return { ok: false, msg: SLOW_DOWN };
    const sent = b.ops as Op[];
    if (JSON.stringify(sent).length > LIMITS.batchBytes) return reject(BATCH_TOO_BIG);
    for (const op of sent) {
      if (!op || typeof op !== 'object' || typeof op.k !== 'string' || Object.keys(op).some((x) => x !== 'k' && x !== 'v') || !validOp(op))
        return reject('Bad op.');
    }
    // An undo or redo says what its sender had seen (`Batch.since`).
    const ops =
      typeof b.since === 'number' && Number.isInteger(b.since) && b.since >= 0 ? this.stillOwn(song, by.id, id, b.since, sent) : sent;
    const text = JSON.stringify(ops);
    const author = b.author?.agent === 'claude' ? { user: by.id, agent: 'claude' as const } : { user: by.id };
    return this.sql.tx(() => {
      const row = this.sql.exec('SELECT seq, bytes, logBytes FROM songs WHERE id = ?', song)[0]!;
      let bytes = Number(row.bytes);
      const prev = new Map<string, string | null>();
      for (const op of ops) {
        if (prev.has(op.k)) continue;
        const old = this.sql.exec('SELECT v FROM state WHERE song = ? AND k = ?', song, op.k)[0];
        if (!prev.has(op.k)) prev.set(op.k, old ? (old.v as string) : null);
      }
      // Size after the batch: every key it touches, as it ends up.
      const after = new Map<string, Json | undefined>();
      for (const op of ops) after.set(op.k, op.v);
      for (const [k, v] of after) {
        const old = prev.get(k);
        if (old !== null && old !== undefined) bytes -= utf8Bytes(k) + utf8Bytes(old);
        if (v !== undefined) bytes += utf8Bytes(k) + utf8Bytes(JSON.stringify(v));
      }
      if (bytes > LIMITS.songBytes) return reject('The song is at its size limit.');
      const prevText = JSON.stringify([...prev]);
      const authorText = JSON.stringify(author);
      // `prev` can be far larger than the ops: deleting a bar is one short op per note it held.
      if ([song, id, authorText, text, prevText].reduce((n, s) => n + utf8Bytes(s), 0) > LIMITS.logRowBytes) return reject(BATCH_TOO_BIG);
      const added = utf8Bytes(text) + utf8Bytes(prevText);
      const logBytes = Number(row.logBytes) + added;
      if (logBytes > LIMITS.logBytes) return reject('This song’s history is full. Make a copy and share that instead.');
      if (this.dataBytes() + bytes - Number(row.bytes) + added > LIMITS.roomBytes) return reject(ROOM_FULL);
      for (const op of ops) {
        if (op.v === undefined) this.sql.exec('DELETE FROM state WHERE song = ? AND k = ?', song, op.k);
        else this.sql.exec('INSERT OR REPLACE INTO state (song, k, v) VALUES (?, ?, ?)', song, op.k, JSON.stringify(op.v));
      }
      const seq = Number(row.seq) + 1;
      const at = this.now();
      this.sql.exec('UPDATE songs SET seq = ?, bytes = ?, logBytes = ? WHERE id = ?', seq, bytes, logBytes, song);
      this.sql.exec(
        'INSERT INTO log (song, seq, id, author, at, ops, prev) VALUES (?, ?, ?, ?, ?, ?, ?)',
        song,
        seq,
        id,
        authorText,
        at,
        text,
        prevText,
      );
      return { ok: true as const, msg: { t: 'batch' as const, song, b: { seq, id, author, at, ops } } };
    });
  }

  /**
   * The ops of an undo whose key nobody else has changed after `since`, newest writer first: not a
   * bandmate, and not the sender's other device. The sender chose them from what it had seen; a
   * change still on its way to it must win. All of them may go: the batch is still ordered, empty,
   * so the sender hears back.
   */
  private stillOwn(song: string, by: string, id: string, since: number, ops: Op[]): Op[] {
    const open = new Set(ops.map((op) => op.k));
    const theirs = new Set<string>();
    const seq = this.seqOf(song)!;
    // One batch at a time, and no further back than a client catches up by batches.
    for (let s = seq; s > Math.max(since, seq - LIMITS.catchUpBatches) && open.size; s--) {
      const r = this.sql.exec('SELECT id, author, ops FROM log WHERE song = ? AND seq = ?', song, s)[0];
      if (!r) break;
      const other = (JSON.parse(r.author as string) as { user: string }).user !== by || deviceOf(r.id as string) !== deviceOf(id);
      for (const op of JSON.parse(r.ops as string) as Op[]) if (open.delete(op.k) && other) theirs.add(op.k);
    }
    return theirs.size ? ops.filter((op) => !theirs.has(op.k)) : ops;
  }

  // ── History (docs/22#sync-history-undo-autosave) ─────────────────────────────────────────

  /**
   * Editing sessions, newest first: a member's batches with no pause over `gapMs` between them
   * (another member's batches in between don't split a session). `to` is the seq after it.
   */
  history(song: string, gapMs = SESSION_GAP_MS): HistorySession[] {
    if (this.seqOf(song) === null) throw new RoomError(404, 'No such song.');
    const open = new Map<string, HistorySession>();
    const out: HistorySession[] = [];
    for (const r of this.sql.exec('SELECT seq, author, at FROM log WHERE song = ? ORDER BY seq', song)) {
      const a = JSON.parse(r.author as string) as { user: string; agent?: 'claude' };
      const who = a.agent ? `${a.user}/${a.agent}` : a.user;
      const seq = Number(r.seq);
      const at = Number(r.at);
      const s = open.get(who);
      if (s && at - s.end <= gapMs) {
        s.to = seq;
        s.end = at;
        s.batches++;
      } else {
        const n: HistorySession = {
          user: a.user,
          ...(a.agent ? { agent: a.agent } : {}),
          from: seq,
          to: seq,
          start: at,
          end: at,
          batches: 1,
        };
        open.set(who, n);
        out.push(n);
      }
    }
    return out.sort((x, y) => y.to - x.to).slice(0, LIMITS.historySessions);
  }

  /** The song's keys as they were right after batch `seq` (0 = as it was shared). */
  keysAt(song: string, seq: number): Record<string, Json> {
    const now = this.seqOf(song);
    if (now === null) throw new RoomError(404, 'No such song.');
    if (!Number.isInteger(seq) || seq < 0 || seq > now) throw new RoomError(400, 'Bad version.');
    if (seq < this.floorOf(song))
      throw new RoomError(410, `That version is older than the history kept (${Math.round(this.historyMs / 86_400_000)} days).`);
    const keys = new Map<string, string>();
    for (const r of this.sql.exec('SELECT k, v FROM state WHERE song = ?', song)) keys.set(r.k as string, r.v as string);
    // One batch at a time: a long history doesn't fit in memory.
    for (let s = now; s > seq; s--)
      for (const [k, v] of JSON.parse(this.sql.exec('SELECT prev FROM log WHERE song = ? AND seq = ?', song, s)[0]!.prev as string) as [
        string,
        string | null,
      ][]) {
        if (v === null) keys.delete(k);
        else keys.set(k, v);
      }
    const out: Record<string, Json> = {};
    for (const [k, v] of keys) out[k] = JSON.parse(v) as Json;
    return out;
  }

  // ── Upkeep (D5) ──────────────────────────────────────────────────────────────────────────

  /**
   * Drop history nobody needs: batches older than the retention window, except each song's
   * latest `LIMITS.keepBatches` (what a reconnecting client catches up from). The song itself
   * lives in `state` and never depends on the log; the history can still show any version from
   * the new floor on. Also clears used-up invites. Returns what went.
   */
  prune(): { batches: number; bytes: number } {
    const cutoff = this.now() - this.historyMs;
    let batches = 0;
    let bytes = 0;
    this.sql.exec('DELETE FROM invites WHERE expires < ? OR uses <= 0', this.now());
    for (const s of this.sql.exec('SELECT id, seq, floor, logBytes FROM songs')) {
      const song = s.id as string;
      const keepFrom = Number(s.seq) - LIMITS.keepBatches;
      const upTo = this.sql.exec('SELECT MAX(seq) AS p FROM log WHERE song = ? AND at < ? AND seq <= ?', song, cutoff, keepFrom)[0]?.p;
      if (upTo === null || upTo === undefined || Number(upTo) <= Number(s.floor)) continue;
      const p = Number(upTo);
      this.sql.tx(() => {
        const gone = this.sql.exec(
          'SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(ops AS BLOB)) + length(CAST(prev AS BLOB))), 0) AS b FROM log WHERE song = ? AND seq <= ?',
          song,
          p,
        )[0]!;
        this.sql.exec('DELETE FROM log WHERE song = ? AND seq <= ?', song, p);
        this.sql.exec('UPDATE songs SET floor = ?, logBytes = MAX(0, logBytes - ?) WHERE id = ?', p, Number(gone.b), song);
        batches += Number(gone.n);
        bytes += Number(gone.b);
      });
    }
    return { batches, bytes };
  }

  /** Bytes of songs and their history (the room's own storage, apart from takes' audio). */
  dataBytes(): number {
    return Number(this.sql.exec('SELECT COALESCE(SUM(bytes + logBytes), 0) AS n FROM songs')[0]!.n);
  }

  /** What the room holds about one account's member, for its GDPR export (docs/28 §8). */
  accountData(account: string): {
    member: Member & { joined: number };
    edits: number;
    /** Devices holding a key to the room, and the invite links the member made that are still stored. */
    devices: { added: number }[];
    invites: { role: Role; uses: number; expires: number }[];
  } | null {
    const r = this.sql.exec('SELECT * FROM members WHERE account = ?', account)[0];
    if (!r) return null;
    const m = toMember(r);
    const edits = Number(this.sql.exec("SELECT COUNT(*) AS n FROM log WHERE json_extract(author, '$.user') = ?", m.id)[0]!.n);
    return {
      member: { ...m, joined: Number(r.joined) },
      edits,
      devices: this.sql
        .exec('SELECT created FROM devices WHERE member = ? ORDER BY created', m.id)
        .map((d) => ({ added: Number(d.created) })),
      invites: this.sql
        .exec('SELECT role, uses, expires FROM invites WHERE by = ? ORDER BY expires', m.id)
        .map((i) => ({ role: i.role as Role, uses: Number(i.uses), expires: Number(i.expires) })),
    };
  }
}
