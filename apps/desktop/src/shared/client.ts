// The app's side of the sync server (docs/22, apps/sync/README.md): the HTTP calls to make a
// song shared and to join one, and a live connection to one shared song.
//
// A connection keeps a LiveDoc. Own edits go out at once; batches from bandmates come in and
// update the song. When the connection drops, editing stops (shared songs are edited online
// only) and the connection retries; edits the server hadn't confirmed are sent again then, and
// the server skips any it already had.

import { isFlac } from '../recording/flac.ts';
import {
  BATCH_LIMITS,
  BATCH_TOO_BIG,
  LIVE_PROTOCOL,
  LiveDoc,
  keysToObject,
  randomId,
  shareKeys,
  type Batch,
  type ClientMsg,
  type Json,
  type Member,
  type Op,
  type Presence,
  type Profile,
  type ServerMsg,
  type Song,
  type NoteEdit,
  type NoteInfo,
  type TakeInfo,
  type UndoStep,
} from '@fretline/song-core';

/** A shared song as this device knows it (stored in the app's key-value store). */
export interface SharedSong {
  /** Local id, used for view state and the cache: `shared-<room>-<song>`. */
  id: string;
  server: string;
  room: string;
  song: string;
  /** This device's key for the room. A secret: never shown or logged. */
  key: string;
  title: string;
  artist?: string;
  role: Member['role'];
  addedAt: number;
  /** This device's member id in the room, when it differs from the profile id (another device of the same account). */
  me?: string;
  /** The last version (seq) of the song this device showed, and the newest it knows of: newer means changed. */
  seen?: number;
  latest?: number;
  /** Who changed it last (a name, and the member's id) and when, for "Mikko changed it 5 minutes ago". */
  changedBy?: string;
  changedById?: string;
  changedAt?: number;
  /** Another value each time the offline copy is another version of the song (`SongEntry.stamp`). Missing without a copy. */
  copy?: string;
  /** The band (room) as last seen: its owner, for the library's group heading. */
  band?: { owner: string; color: string; members: number };
  /** The name this device gives the band (room). Only here: nobody else sees it. */
  called?: string;
}

/** The title of a record whose song this device hasn't seen yet. */
export const UNTITLED = 'Shared song';

/** The signed-in account's session, for calls that need one (docs/29). */
export interface Session {
  server: string;
  token: string;
}

/** Errors the sync server gives: the status lets the app tell "needs Bands" from other failures. */
export class ShareError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export interface Invite {
  server: string;
  room: string;
  token: string;
  /** Who sent it and what it shares, for the Join dialog. Only in the link, never sent to the server. */
  from?: string;
  title?: string;
}

/**
 * The hosted sync server (accounts, Pro, Bands, shared songs), used while Settings → Advanced →
 * Sync server is empty. Set at build time by `VITE_SYNC_SERVER`: release builds get production's
 * address from CI, dev builds staging's from `apps/desktop/.env.development.local`. Empty when
 * unset, and then sign-in and sharing need an address typed in (docs/31 launch checklist).
 */
export const DEFAULT_SYNC_SERVER: string = String(import.meta.env?.VITE_SYNC_SERVER ?? '').trim();

/** Normalise a server address typed by the user (or the default): https, no trailing slash. */
export function serverUrl(input: string, fallback = DEFAULT_SYNC_SERVER): string {
  let s = (input.trim() || fallback.trim()).replace(/\/+$/, '');
  if (!s) throw new ShareError('Set the sync server address in Settings → Advanced first.');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  const u = new URL(s);
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))
    throw new ShareError('The sync server address must start with https://.');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

// The web build's root: GitHub Pages has no fallback for other paths, and the app reads the invite from the fragment.
// A dev server makes links to itself, so a bandmate's browser can open them locally.
const here = (globalThis as { location?: { origin: string; protocol: string } }).location;
const WEB_JOIN = import.meta.env?.DEV && here && /^https?:$/.test(here.protocol) ? `${here.origin}/` : 'https://fretline.villejokinen.fi/';

const clip = (s: string | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * An invite link. Everything is in the fragment (#…), which browsers never send to a web
 * server, so the invite token only reaches the sync server. The sender's name and the song's
 * title ride along for the bandmate's Join dialog; the server never sees them.
 */
export function inviteLink(inv: Invite): string {
  const p = new URLSearchParams({ s: inv.server, r: inv.room, i: inv.token });
  const from = clip(inv.from, 40);
  const title = clip(inv.title, 80);
  if (from) p.set('n', from);
  if (title) p.set('t', title);
  return `${WEB_JOIN}#${p.toString()}`;
}

/** Read an invite link (or just its #… part). Null when it isn't one. */
export function parseInvite(text: string): Invite | null {
  const t = text.trim();
  const hash = t.includes('#') ? t.slice(t.indexOf('#') + 1) : t;
  const p = new URLSearchParams(hash);
  const server = p.get('s');
  const room = p.get('r');
  const token = p.get('i');
  if (!server || !room || !token || !/^[0-9a-f]{64}$/.test(room) || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  try {
    const from = clip(p.get('n') ?? '', 40);
    const title = clip(p.get('t') ?? '', 80);
    return { server: serverUrl(server), room, token, ...(from ? { from } : {}), ...(title ? { title } : {}) };
  } catch {
    return null;
  }
}

/** Words for an error the sync server didn't explain: a proxy, an outage or the wrong address. */
export function syncStatusMessage(status: number): string {
  if (status === 404 || status === 405)
    return 'The sync server doesn’t know this. Check its address in Settings → Advanced, or update the server.';
  if (status === 429) return 'Too many requests to the sync server. Wait a minute and try again.';
  if (status >= 500) return `The sync server has a problem right now (${status}). Your songs are safe here; try again in a few minutes.`;
  return `The sync server refused the request (${status}).`;
}

async function call<T>(url: string, method: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch {
    throw new ShareError('Can’t reach the sync server. Check your connection and the server address.');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ShareError(json.error ?? syncStatusMessage(res.status), res.status);
  return json as T;
}

const bearer = (token: string | undefined): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

/** The session token to send to `server`, if the account lives there. */
const sessionFor = (server: string, session: Session | null | undefined) =>
  session && session.server === server ? session.token : undefined;

const sharedId = (room: string, song: string) => `shared-${room.slice(0, 16)}-${song}`;

/** Make a song shared: a new room on `server` holding it. Returns the record and an invite link. */
export async function createShared(
  server: string,
  profile: Profile,
  song: Song,
  createToken?: string,
  session?: Session | null,
): Promise<{ shared: SharedSong; link: string }> {
  const base = serverUrl(server);
  const songId = randomId(12);
  const r = await call<{ room: string; key: string; member: Member; invite: { token: string } }>(
    `${base}/api/rooms`,
    'POST',
    { profile, song: { id: songId, keys: keysToObject(shareKeys(song)) } },
    // With accounts the session is the credential; old servers still take a sharing code.
    bearer(sessionFor(base, session) ?? createToken),
  );
  const shared: SharedSong = {
    id: sharedId(r.room, songId),
    server: base,
    room: r.room,
    song: songId,
    key: r.key,
    title: song.meta.title,
    ...(song.meta.artist ? { artist: song.meta.artist } : {}),
    role: r.member.role,
    addedAt: Date.now(),
    ...(r.member.id !== profile.id ? { me: r.member.id } : {}),
  };
  return { shared, link: inviteLink({ server: base, room: r.room, token: r.invite.token, from: profile.name, title: song.meta.title }) };
}

/** A new invite link for a shared song. */
export async function newInvite(s: SharedSong, from?: string): Promise<string> {
  const r = await call<{ token: string }>(`${s.server}/api/rooms/${s.room}/invites`, 'POST', { key: s.key });
  return inviteLink({ server: s.server, room: s.room, token: r.token, from, title: s.title });
}

type RoomEntry = { room: string; key: string; member: Member; songs: { id: string; seq?: number }[]; readOnly?: boolean };

const recordsOf = (server: string, r: RoomEntry, profile: Profile): SharedSong[] =>
  r.songs.map((s) => ({
    id: sharedId(r.room, s.id),
    server,
    room: r.room,
    song: s.id,
    key: r.key,
    title: UNTITLED,
    role: r.member.role,
    addedAt: Date.now(),
    ...(r.member.id !== profile.id ? { me: r.member.id } : {}),
    ...(typeof s.seq === 'number' ? { latest: s.seq } : {}),
  }));

/**
 * Add a song to a band (room) this device is already in: the band's bandmates get it without a new
 * invite, and the room's owner's Bands covers it (docs/29). Returns its record.
 */
export async function addToRoom(base: SharedSong, song: Song, songId = randomId(12)): Promise<SharedSong> {
  await call<{ ok: true }>(`${base.server}/api/rooms/${base.room}/songs`, 'POST', {
    key: base.key,
    id: songId,
    keys: keysToObject(shareKeys(song)),
  });
  const { seen: _s, latest: _l, changedBy: _b, changedById: _i, changedAt: _a, artist: _r, copy: _c, ...rest } = base;
  return {
    ...rest,
    id: sharedId(base.room, songId),
    song: songId,
    title: song.meta.title,
    ...(song.meta.artist ? { artist: song.meta.artist } : {}),
    addedAt: Date.now(),
    seen: 0,
    latest: 0,
  };
}

/** Another song of a room this device has a key for: a record for it, same key and role. */
export function sibling(base: SharedSong, song: string, seq: number): SharedSong {
  const { seen: _s, changedBy: _b, changedById: _i, changedAt: _a, artist: _r, copy: _c, ...rest } = base;
  return { ...rest, id: sharedId(base.room, song), song, title: UNTITLED, addedAt: Date.now(), latest: seq };
}

/** Join with an invite: one record per song in the room. */
export async function joinShared(inv: Invite, profile: Profile, session?: Session | null): Promise<SharedSong[]> {
  const r = await call<RoomEntry>(
    `${inv.server}/api/rooms/${inv.room}/join`,
    'POST',
    { invite: inv.token, profile },
    bearer(sessionFor(inv.server, session)),
  );
  return recordsOf(inv.server, r, profile);
}

/** The rooms the signed-in account is in (docs/29 §5). */
export async function accountRooms(session: Session): Promise<{ room: string; member: string; role: Member['role'] }[]> {
  return (
    await call<{ rooms: { room: string; member: string; role: Member['role'] }[] }>(
      `${session.server}/api/account/rooms`,
      'GET',
      undefined,
      bearer(session.token),
    )
  ).rooms;
}

/** A key for this device in one of the account's rooms (signed in on a new device). */
export async function deviceShared(session: Session, room: string, profile: Profile): Promise<SharedSong[]> {
  const r = await call<RoomEntry>(`${session.server}/api/rooms/${room}/device`, 'POST', {}, bearer(session.token));
  return recordsOf(session.server, r, profile);
}

/** Tie this device's member (from before accounts) to the signed-in account. */
export const linkShared = (s: SharedSong, session: Session) =>
  call<{ member: Member }>(`${s.server}/api/rooms/${s.room}/link`, 'POST', { key: s.key }, bearer(sessionFor(s.server, session)));

export interface OpenInvite {
  id: string;
  role: Member['role'];
  uses: number;
  expires: number;
}

/** The id the server lists an invite link under (the start of its token's SHA-256), to tell which one is shown. */
export async function inviteIdOf(link: string): Promise<string | null> {
  const inv = parseInvite(link);
  if (!inv) return null;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inv.token));
  return [...new Uint8Array(d)]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

export const listInvites = async (s: SharedSong) =>
  (await call<{ invites: OpenInvite[] }>(`${s.server}/api/rooms/${s.room}/invites/list`, 'POST', { key: s.key })).invites;

export const revokeInvite = async (s: SharedSong, id: string) =>
  (await call<{ invites: OpenInvite[] }>(`${s.server}/api/rooms/${s.room}/invites/${id}`, 'DELETE', { key: s.key })).invites;

/** Hand the room to another member; this device becomes an editor. */
export const transferRoom = async (s: SharedSong, member: string) =>
  (await call<{ members: Member[] }>(`${s.server}/api/rooms/${s.room}/owner`, 'POST', { key: s.key, member })).members;

// ── Takes (docs/22#takes) ──────────────────────────────────────────────

const takeUrl = (s: SharedSong, take: string) => `${s.server}/api/rooms/${s.room}/takes/${s.song}/${take}`;

/** JSON for a header, which carries only ASCII safely: a name like “日本” would make `fetch` throw. */
export const headerJson = (v: unknown) =>
  JSON.stringify(v).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Upload a take's audio (FLAC, or WAV from a take the encoder can't read) with its details. */
export async function uploadTake(
  s: SharedSong,
  id: string,
  meta: Pick<TakeInfo, 'track' | 'name' | 'startMs' | 'offsetMs' | 'durationMs' | 'punch'>,
  audio: Uint8Array,
): Promise<TakeInfo> {
  // The server stores the bytes as they come; readers tell FLAC from WAV by the first bytes.
  const type = isFlac(audio) ? 'audio/flac' : 'audio/wav';
  let res: Response;
  try {
    res = await fetch(takeUrl(s, id), {
      method: 'PUT',
      headers: { Authorization: `Bearer ${s.key}`, 'X-Take': headerJson(meta), 'Content-Type': type },
      body: audio as BodyInit,
    });
  } catch {
    throw new ShareError('Can’t reach the sync server to share the take.');
  }
  const json = (await res.json().catch(() => ({}))) as TakeInfo & { error?: string };
  if (!res.ok) throw new ShareError(json.error ?? syncStatusMessage(res.status), res.status);
  return json;
}

/** A take's audio from the server: FLAC, or WAV for takes shared by older versions. */
export async function downloadTake(s: SharedSong, id: string): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(takeUrl(s, id), { headers: { Authorization: `Bearer ${s.key}` } });
  } catch {
    throw new ShareError('Can’t reach the sync server to fetch the take.');
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ShareError(json.error ?? syncStatusMessage(res.status), res.status);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export const updateTake = (s: SharedSong, id: string, patch: { name?: string; offsetMs?: number }) =>
  call<TakeInfo>(takeUrl(s, id), 'POST', { key: s.key, ...patch });

export const deleteTake = (s: SharedSong, id: string) => call<unknown>(takeUrl(s, id), 'DELETE', { key: s.key });

/** Recordings against the quota (D4): the band's (everything its owner shares) or, on a server without accounts, the song's. */
export interface RoomUsage {
  scope: 'band' | 'room';
  used: number;
  limit: number;
  takes: { count: number; bytes: number };
}

export const roomUsage = (s: SharedSong) => call<RoomUsage>(`${s.server}/api/rooms/${s.room}/usage`, 'POST', { key: s.key });

// ── History and members ──────────────────────────────────────────────────

export interface HistorySession {
  user: string;
  agent?: 'claude';
  from: number;
  to: number;
  start: number;
  end: number;
  batches: number;
}

const roomUrl = (s: SharedSong, ...rest: (string | number)[]) => [`${s.server}/api/rooms/${s.room}`, ...rest].join('/');

export const historyOf = (s: SharedSong) =>
  call<{ sessions: HistorySession[]; members: Member[] }>(roomUrl(s, 'history', s.song), 'POST', { key: s.key });

/** A song's newest version, who made it and when (no `user` while nobody has edited it since it was shared). */
export interface SongHead {
  id: string;
  seq: number;
  user?: string;
  agent?: 'claude';
  at?: number;
}

/**
 * Every song of a room with its newest version and last editor, in one call. Null from a server
 * older than this call: there the path means "add a song", which it refuses for having none
 * (400; 403 for a viewer or a read-only room), and the caller asks for each song's history.
 */
export async function songHeads(s: SharedSong): Promise<{ songs: SongHead[]; members: Member[] } | null> {
  try {
    const r = await call<{ songs: SongHead[]; members: Member[] }>(roomUrl(s, 'songs', 'list'), 'POST', { key: s.key });
    return Array.isArray(r.songs) && Array.isArray(r.members) ? r : null;
  } catch (e) {
    if (e instanceof ShareError && [400, 403, 405].includes(e.status)) return null;
    throw e;
  }
}

export const keysAt = (s: SharedSong, seq: number) =>
  call<{ keys: Record<string, Json> }>(roomUrl(s, 'history', s.song, seq), 'POST', { key: s.key });

export const removeMember = (s: SharedSong, id: string) => call<unknown>(roomUrl(s, 'members', id), 'DELETE', { key: s.key });

export const renameMe = (s: SharedSong, profile: Profile) => call<{ member: Member }>(roomUrl(s, 'me'), 'POST', { key: s.key, profile });

/**
 * Leave the room of a shared song, with all its songs. The owner can't leave: they take the song out
 * for everyone, and the last one (`others` false) takes the room with it.
 */
export async function leaveShared(s: SharedSong, profile: Profile, others = false): Promise<void> {
  if (s.role === 'owner') await call(others ? roomUrl(s, 'songs', s.song) : `${s.server}/api/rooms/${s.room}`, 'DELETE', { key: s.key });
  else await call(`${s.server}/api/rooms/${s.room}/members/${s.me ?? profile.id}`, 'DELETE', { key: s.key });
}

/** Delete a band (the owner): its songs, takes and notes go for everyone. */
export const deleteRoom = (s: SharedSong) => call<unknown>(roomUrl(s), 'DELETE', { key: s.key });

export type ConnectionState = 'connecting' | 'online' | 'offline' | 'gone';

export interface ConnectionHooks {
  /** The song changed: `remote` when a bandmate's batch (or a resync) did it. */
  song(song: Song, remote: boolean): void;
  /** Who made the newest version, when a batch says so; null after a snapshot, which doesn't. */
  author?(last: { user: string; agent?: 'claude'; at: number } | null): void;
  state(state: ConnectionState, why?: string): void;
  members(members: Member[], online: string[]): void;
  presence(member: string, at: Presence | null): void;
  /** A message for the user (a refused edit). */
  notice(message: string): void;
  /** The song's takes as the server lists them. */
  takes?(takes: TakeInfo[]): void;
  /** The song's notes as the server lists them (docs/22#notes). */
  notes?(notes: NoteInfo[]): void;
  /** Every song of the room with its newest version (on connecting). */
  roomSongs?(songs: { id: string; seq: number }[]): void;
  /** A song was added to the room, or another one was removed. */
  roomSong?(id: string, removed: boolean): void;
}

/**
 * Batch ids start with an id of this run of the app (one per profile object), so the server can
 * tell this device's edits from those of the same member's other devices. The number of the doc
 * follows, counted over all its connections, so no id repeats.
 */
const runs = new WeakMap<Profile, { id: string; docs: number }>();
function nextDoc(profile: Profile): string {
  let run = runs.get(profile);
  if (!run) runs.set(profile, (run = { id: randomId(8), docs: 0 }));
  return `${run.id}.${++run.docs}`;
}

/** A live connection to one shared song. */
export class SharedConnection {
  /**
   * Edits the server dropped for coming too fast go again at this pace, below what it takes (40 a
   * second, and up to 400 at once on a new connection). Tests speed it up.
   */
  static resend = { pauseMs: 1000, batches: 30, onConnect: 200 };
  /**
   * A socket can die without a word (asleep for an hour, a router that forgot it): it still looks
   * open and nothing more arrives. So we ping, and a socket that says nothing until the next ping
   * is due gets replaced. A large snapshot on a slow line also keeps the answer waiting, so each
   * replacement doubles the wait, until an answer gets through.
   */
  static heartbeat = { everyMs: 30_000, maxMs: 10 * 60_000 };

  state: ConnectionState = 'connecting';
  doc: LiveDoc | null = null;
  canEdit = false;
  /** The room's owner has no Bands: nobody edits (docs/29 §7). */
  readOnly = false;
  you: Member | null = null;
  /** When the next try to reconnect is due (ms since 1970), while offline. */
  retryAt: number | null = null;
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  /** Set while unconfirmed edits go again bit by bit; a new edit waits its turn behind them. */
  private resending: ReturnType<typeof setTimeout> | null = null;
  private beating: ReturnType<typeof setTimeout> | null = null;
  private beatMs = SharedConnection.heartbeat.everyMs;
  /** A ping went out and nothing has come in since. */
  private awaiting = false;
  /** Set once the song is left with edits still to send: called when they are through. */
  private whenSent: (() => void) | null = null;

  constructor(
    readonly shared: SharedSong,
    private readonly profile: Profile,
    private hooks: ConnectionHooks,
    private readonly socket: (url: string) => WebSocket = (url) => new WebSocket(url),
    /** Edits an earlier connection to this song didn't get through: they go first. */
    private carried: Batch[] = [],
  ) {
    this.connect();
  }

  /** Own edits the server hasn't confirmed. */
  get unsent(): Batch[] {
    return this.doc?.pending ?? this.carried;
  }

  /**
   * The song was left: stay connected until the server has `unsent`, then close. Nothing is shown
   * meanwhile, except that an edit didn't get through.
   */
  closeWhenSent(done: () => void): void {
    const { notice } = this.hooks;
    const tell = (m: string) => notice(`“${this.doc?.song.meta.title ?? this.shared.title}”: ${m}`);
    const nothing = () => {};
    const state = (s: ConnectionState, why?: string) => {
      if (s !== 'gone') return;
      tell(`Your last edits couldn’t be sent. ${why ?? ''}`.trim());
      done();
    };
    this.hooks = { song: nothing, state, members: nothing, presence: nothing, notice: tell };
    this.whenSent = done;
    this.presence(null);
    this.sent();
  }

  private sent(): void {
    if (!this.whenSent || this.unsent.length) return;
    this.close();
    this.whenSent();
  }

  /** Online and allowed to edit. */
  get editable(): boolean {
    return this.state === 'online' && this.canEdit && !!this.doc;
  }

  private setState(s: ConnectionState, why?: string): void {
    this.state = s;
    this.hooks.state(s, why);
  }

  private connect(): void {
    if (this.closed) return;
    this.retryAt = null;
    this.setState('connecting');
    const url = `${this.shared.server.replace(/^http/, 'ws')}/api/rooms/${this.shared.room}/ws`;
    let ws: WebSocket;
    try {
      ws = this.socket(url);
    } catch {
      this.dropped();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      const have = { [this.shared.song]: this.doc?.seq ?? 0 };
      this.send({ t: 'hello', key: this.shared.key, protocol: LIVE_PROTOCOL, have });
      this.awaiting = false;
      this.beatLater();
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.awaiting = false;
      try {
        this.onMessage(JSON.parse(String(e.data)) as ServerMsg);
      } catch (err) {
        console.error('shared: bad message', err);
      }
    };
    ws.onclose = () => {
      if (this.ws === ws) this.dropped();
    };
  }

  /**
   * Leave this socket and connect again, as after a drop. Closing a WebSocket waits for the server
   * to answer the close; without an answer (a dead network, say) the browser gives up after about
   * 10 s. Meanwhile the old socket sends nothing and the server may already count us as gone, so
   * waiting for its onclose would leave us "online" with edits queued unsent and without
   * bandmates' carets.
   */
  private restart(): void {
    const ws = this.ws;
    this.ws = null; // its onclose no longer counts
    ws?.close();
    this.dropped();
  }

  private beatLater(): void {
    this.stopBeating();
    this.beating = setTimeout(() => this.beat(), this.beatMs);
  }

  private beat(): void {
    if (this.awaiting) {
      this.beatMs = Math.min(SharedConnection.heartbeat.maxMs, this.beatMs * 2);
      this.restart();
      return;
    }
    // Closing, and the close never finished: nothing can be sent, so no answer will be missed either.
    if (!this.send({ t: 'ping' })) return this.restart();
    this.awaiting = true;
    this.beatLater();
  }

  private stopBeating(): void {
    if (this.beating) clearTimeout(this.beating);
    this.beating = null;
  }

  private dropped(): void {
    this.ws = null;
    this.stopResending();
    this.stopBeating();
    if (this.closed || this.state === 'gone') return;
    const wait = Math.min(30_000, 1000 * 2 ** this.retry++);
    this.retryAt = Date.now() + wait;
    this.timer = setTimeout(() => this.connect(), wait);
    this.setState('offline');
  }

  /**
   * Try again at once (the network is back, or the user asked), instead of waiting out the backoff.
   * A try already on its way started without a network, and may take minutes to give up: it is replaced.
   */
  reconnectNow(): void {
    if (this.closed || (this.state !== 'offline' && this.state !== 'connecting')) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stopBeating();
    this.retry = 0;
    const ws = this.ws;
    this.ws = null; // its onclose no longer counts
    ws?.close();
    this.connect();
  }

  /**
   * The device lost its network. The socket doesn't say so: it looks open, and even closing it can
   * hang until the network is back, so we would stay "online" with edits going nowhere. If the
   * server can be reached all the same, the next try finds it.
   */
  networkLost(): void {
    if (this.state === 'online' || this.state === 'connecting') this.restart();
  }

  private send(m: ClientMsg): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  /** Send the pending batch at `i`, naming the one before it so the server keeps their order. */
  private sendPending(i: number): void {
    const pending = this.doc!.pending;
    const before = pending[i - 1];
    this.send({ t: 'ops', song: this.shared.song, batch: pending[i]!, ...(before ? { after: before.id } : {}) });
  }

  /** Send the oldest `n` pending batches (the server skips those it has), and the rest after a pause. */
  private resend(n: number): void {
    this.stopResending();
    const count = this.doc?.pending.length ?? 0;
    for (let i = 0; i < Math.min(n, count); i++) this.sendPending(i);
    if (count > n) this.resendLater();
  }

  private resendLater(): void {
    this.stopResending();
    this.resending = setTimeout(() => this.resend(SharedConnection.resend.batches), SharedConnection.resend.pauseMs);
  }

  private stopResending(): void {
    if (this.resending) clearTimeout(this.resending);
    this.resending = null;
  }

  private onMessage(m: ServerMsg): void {
    switch (m.t) {
      case 'welcome':
        this.retry = 0;
        this.you = m.you;
        this.canEdit = m.canEdit;
        this.readOnly = !!m.readOnly;
        this.hooks.members(m.members, m.online);
        this.hooks.roomSongs?.(m.songs);
        if (!m.songs.some((s) => s.id === this.shared.song)) {
          this.setState('gone', 'This song is no longer shared.');
          this.close();
          return;
        }
        // Catch-up follows; then what we sent before the drop goes again (the server skips repeats).
        queueMicrotask(() => this.resend(SharedConnection.resend.onConnect));
        this.setState('online');
        return;
      case 'snapshot': {
        if (m.song !== this.shared.song) return;
        const old = this.doc;
        // A fresh prefix per doc: reusing one would repeat batch ids the server already ordered,
        // and it drops repeats as "Already applied." without a word.
        const doc = new LiveDoc(new Map(Object.entries(m.keys)), m.seq, { user: this.profile.id }, nextDoc(this.profile));
        const carried = this.carried;
        this.carried = [];
        const unsent = old?.pending ?? carried;
        if (unsent.length) doc.resume(unsent);
        this.doc = doc;
        this.hooks.song(doc.song, true);
        this.hooks.author?.(null);
        // A resync has sent them after `welcome` already; carried ones had no copy to go from then.
        if (carried.length) this.resend(SharedConnection.resend.onConnect);
        return;
      }
      case 'batch': {
        if (m.song !== this.shared.song || !this.doc) return;
        const sent = this.doc.pending[0];
        const own = sent?.id === m.b.id;
        if (!this.doc.receive(m.b)) {
          // A gap: start over, catching up from the last batch we have.
          this.restart();
          return;
        }
        // Our own batch confirmed: nothing new to show, but the offline copy follows it. Unless the
        // server left part of an undo or redo out (someone's change got there first): that shows now.
        const cut = own && m.b.ops.length < sent!.ops.length;
        this.hooks.song(this.doc.song, !own || cut);
        this.hooks.author?.({ user: m.b.author.user, ...(m.b.author.agent ? { agent: m.b.author.agent } : {}), at: m.b.at });
        if (cut) this.hooks.notice('A change made meanwhile stays as it is.');
        this.sent();
        return;
      }
      case 'reject':
        if (!this.doc) return;
        this.doc.reject(m.id);
        if (m.reason !== 'Already applied.') {
          this.hooks.notice(`An edit didn’t go through: ${m.reason}`);
          this.hooks.song(this.doc.song, true);
        }
        this.sent();
        return;
      case 'takes':
        if (m.song === this.shared.song) this.hooks.takes?.(m.takes);
        return;
      case 'notes':
        if (m.song === this.shared.song) this.hooks.notes?.(m.notes);
        return;
      case 'noteError':
        if (m.song === this.shared.song) this.hooks.notice(`The note didn’t go through: ${m.message}`);
        return;
      case 'members':
        this.hooks.members(m.members, m.online);
        return;
      case 'presence':
        if (m.song === this.shared.song) this.hooks.presence(m.member, m.at);
        return;
      case 'song':
        if (m.id === this.shared.song && m.removed) {
          this.setState('gone', 'This song is no longer shared.');
          this.close();
        } else if (m.id !== this.shared.song) this.hooks.roomSong?.(m.id, !!m.removed);
        return;
      case 'pong':
        this.beatMs = SharedConnection.heartbeat.everyMs;
        return;
      case 'error':
        if (m.code === 'auth' || m.code === 'gone') {
          this.setState('gone', m.message);
          this.close();
        } else if (m.code === 'rate') {
          // It dropped something of ours, without saying what: send what isn't confirmed again.
          if (this.doc?.pending.length) this.resendLater();
        } else this.hooks.notice(m.message);
        return;
    }
  }

  /**
   * Send a local edit (`after` was made from `this.doc.song`). Null when nothing changed or editing
   * isn't possible; 'tooBig' when the server would refuse it for its size: the user has been told and
   * `doc.song` is as it was.
   */
  edit(after: Song): UndoStep | 'tooBig' | null {
    if (!this.editable || !this.doc) return null;
    return this.push(this.doc.edit(after));
  }

  /** Send ops (an undo, a redo, Claude's edit); returns the step that undoes them, or as `edit`. */
  ops(ops: Op[], agent?: 'claude'): UndoStep | 'tooBig' | null {
    if (!this.editable || !this.doc) return null;
    return this.push(this.doc.local(ops, agent ? { user: this.profile.id, agent } : undefined));
  }

  /** Send an undo or redo's ops, which give way to a bandmate's change still on its way here. */
  revert(ops: Op[]): UndoStep | 'tooBig' | null {
    if (!this.editable || !this.doc) return null;
    return this.push(this.doc.revert(ops));
  }

  private push(r: { batch: Batch; undo: UndoStep } | null): UndoStep | 'tooBig' | null {
    if (!r) return null;
    const { ops, id } = r.batch;
    // Past the server's message limit there is no `reject`: the edit would stay on this screen only
    // and go out again after every reconnect.
    if (ops.length > BATCH_LIMITS.ops || JSON.stringify(ops).length > BATCH_LIMITS.json) {
      this.doc?.reject(id);
      this.hooks.notice(`An edit didn’t go through: ${BATCH_TOO_BIG}`);
      return 'tooBig';
    }
    if (!this.resending) this.sendPending(this.doc!.pending.length - 1);
    return r.undo;
  }

  presence(at: Presence | null): void {
    this.send({ t: 'presence', song: this.shared.song, at });
  }

  /** Add or change a note; false when offline. */
  note(note: NoteEdit): boolean {
    return this.state === 'online' && this.send({ t: 'note', song: this.shared.song, note });
  }

  deleteNote(id: string): boolean {
    return this.state === 'online' && this.send({ t: 'noteDelete', song: this.shared.song, id });
  }

  close(): void {
    this.closed = true;
    this.stopResending();
    this.stopBeating();
    if (this.timer) clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}

/**
 * Songs left while edits were still on their way (opening another song offline, say): their
 * connections stay until the server has them. Opening the song again takes the edits over.
 */
export class Unsent {
  private readonly waiting = new Map<string, SharedConnection>();

  /** Edits of left songs that the server hasn't confirmed. */
  get count(): number {
    let n = 0;
    for (const c of this.waiting.values()) n += c.unsent.length;
    return n;
  }

  /** Instead of `close()` when the user leaves a song. */
  release(conn: SharedConnection): void {
    const id = conn.shared.id;
    if (!conn.unsent?.length || conn.state === 'gone') return conn.close();
    this.waiting.set(id, conn);
    conn.closeWhenSent(() => this.waiting.delete(id));
  }

  /** Stop sending for a song, and return what a new connection to it has to send first. */
  take(id: string): Batch[] {
    const conn = this.waiting.get(id);
    if (!conn) return [];
    this.waiting.delete(id);
    const batches = conn.unsent;
    conn.close();
    return batches;
  }

  reconnectNow(): void {
    for (const c of this.waiting.values()) c.reconnectNow();
  }

  networkLost(): void {
    for (const c of this.waiting.values()) c.networkLost();
  }
}
