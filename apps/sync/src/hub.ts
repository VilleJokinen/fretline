// The live side of a room: authenticated WebSocket connections, which songs each one follows,
// forwarding batches and carets. Transport-agnostic: the Durable Object wraps its hibernatable
// WebSockets as `Conn`s, tests use plain objects.

import type { ClientMsg, Member, Presence, ServerMsg, TakeInfo } from '@fretline/song-core/live';
import type { Notes } from './notes.ts';
import { READ_ONLY, RoomError, SLOW_DOWN, type Room } from './room.ts';

export interface ConnState {
  member: string;
  protocol: number;
  subs: string[];
}

export interface Conn {
  send(msg: ServerMsg): void;
  close(code: number, reason: string): void;
  /** Kept across hibernation (the Durable Object stores it as the socket's attachment). */
  state: ConnState | null;
}

const ID = /^[A-Za-z0-9_#-]{1,32}$/;
const int = (v: unknown, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

/** A caret as sent by a client, or null when it doesn't look like one (only known fields pass). */
export function cleanPresence(at: unknown): Presence | null {
  if (!at || typeof at !== 'object') return null;
  const a = at as Record<string, unknown>;
  if (typeof a.barId !== 'string' || !ID.test(a.barId) || typeof a.trackId !== 'string' || !ID.test(a.trackId)) return null;
  if (!int(a.unit, 1e9) || !int(a.string, 128)) return null;
  const out: Presence & { occurrence?: number } = {
    barId: a.barId,
    trackId: a.trackId,
    unit: a.unit as number,
    string: a.string as number,
  };
  if (int(a.occurrence, 10_000)) out.occurrence = a.occurrence as number;
  const to = a.to as Record<string, unknown> | undefined;
  if (to && typeof to === 'object' && typeof to.barId === 'string' && ID.test(to.barId) && int(to.unit, 1e9))
    out.to = { barId: to.barId, unit: to.unit as number };
  return out;
}

/** Messages per second a connection may send on average, and the burst it may save up. */
const RATE = { perSecond: 40, burst: 400 };
const MAX_MESSAGE = 5_000_000;

/** A socket that hasn't said hello this long after opening is closed. The app says it at once. */
export const HELLO_MS = 30_000;

/**
 * Close the connection unless it says hello in time. Counted from the open, so nothing sent
 * meanwhile (pings are answered without reaching the hub) keeps it open. The pending timer also
 * keeps a Durable Object from hibernating, and so losing it, until it has run.
 */
export function expectHello(conn: Conn, ms = HELLO_MS): void {
  setTimeout(() => {
    if (!conn.state) conn.close(4008, 'hello');
  }, ms);
}

export class Hub {
  private readonly buckets = new WeakMap<Conn, { tokens: number; at: number }>();

  constructor(
    private readonly room: Room,
    private readonly conns: () => Conn[],
    private readonly now: () => number = () => Date.now(),
    /** A song's takes, sent after catch-up (absent: the server keeps no takes). */
    private readonly takes: ((song: string) => TakeInfo[]) | null = null,
    /** Notes pinned to bars (absent: the server keeps no notes). */
    private readonly notes: Notes | null = null,
  ) {}

  private catchUp(conn: Conn, song: string, have: number): void {
    for (const out of this.room.catchUp(song, have)) conn.send(out);
    if (this.takes) conn.send({ t: 'takes', song, takes: this.takes(song) });
    if (this.notes) conn.send({ t: 'notes', song, notes: this.notes.list(song) });
  }

  private notesChanged(song: string): void {
    if (!this.notes) return;
    const msg: ServerMsg = { t: 'notes', song, notes: this.notes.list(song) };
    for (const c of this.conns()) if (c.state?.subs.includes(song)) c.send(msg);
  }

  /** A take was added, changed or deleted: everyone following the song gets the new list. */
  takesChanged(song: string): void {
    if (!this.takes) return;
    const msg: ServerMsg = { t: 'takes', song, takes: this.takes(song) };
    for (const c of this.conns()) if (c.state?.subs.includes(song)) c.send(msg);
  }

  private online(): string[] {
    return [...new Set(this.conns().flatMap((c) => (c.state ? [c.state.member] : [])))].sort();
  }

  /** Members changed over HTTP (join, transfer): tell everyone connected. */
  membersChanged(): void {
    this.broadcastMembers();
  }

  private broadcastMembers(): void {
    const msg: ServerMsg = { t: 'members', members: this.room.members(), online: this.online() };
    for (const c of this.conns()) if (c.state) c.send(msg);
  }

  private allow(conn: Conn): boolean {
    const t = this.now();
    const b = this.buckets.get(conn) ?? { tokens: RATE.burst, at: t };
    b.tokens = Math.min(RATE.burst, b.tokens + ((t - b.at) / 1000) * RATE.perSecond);
    b.at = t;
    this.buckets.set(conn, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  private memberOf(conn: Conn): Member | null {
    const id = conn.state?.member;
    return id ? (this.room.members().find((m) => m.id === id) ?? null) : null;
  }

  async message(conn: Conn, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) {
      conn.send({ t: 'error', code: 'size', message: 'Message too large.' });
      return;
    }
    if (!this.allow(conn)) {
      conn.send(SLOW_DOWN);
      return;
    }
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw) as ClientMsg;
    } catch {
      conn.send({ t: 'error', code: 'protocol', message: 'Not JSON.' });
      return;
    }
    if (!msg || typeof msg !== 'object') {
      conn.send({ t: 'error', code: 'protocol', message: 'Unknown message.' });
      return;
    }
    if (msg?.t === 'ping') {
      conn.send({ t: 'pong' });
      return;
    }
    if (msg?.t === 'hello') {
      const m = await this.room.member(msg.key);
      if (!m) {
        conn.send({ t: 'error', code: 'auth', message: 'Unknown device key: join again with an invite.' });
        conn.close(4001, 'auth');
        return;
      }
      const protocol = typeof msg.protocol === 'number' ? msg.protocol : 0;
      const have = msg.have && typeof msg.have === 'object' ? msg.have : {};
      const songs = this.room.songs();
      const subs = Object.keys(have).filter((id) => songs.some((s) => s.id === id));
      conn.state = { member: m.id, protocol, subs };
      conn.send({
        t: 'welcome',
        you: m,
        members: this.room.members(),
        online: this.online(),
        songs,
        canEdit: this.room.canEdit(m, protocol),
        ...(this.room.writable ? {} : { readOnly: true }),
      });
      for (const id of subs) this.catchUp(conn, id, Number(have[id]) || 0);
      this.broadcastMembers();
      return;
    }
    const m = this.memberOf(conn);
    if (!m || !conn.state) {
      conn.send({ t: 'error', code: 'auth', message: 'Say hello first.' });
      conn.close(4001, 'auth');
      return;
    }
    switch (msg.t) {
      case 'open': {
        if (typeof msg.song !== 'string' || this.room.seqOf(msg.song) === null) {
          conn.send({ t: 'song', id: String(msg.song).slice(0, 40), removed: true });
          return;
        }
        if (!conn.state.subs.includes(msg.song)) conn.state = { ...conn.state, subs: [...conn.state.subs, msg.song] };
        this.catchUp(conn, msg.song, Number(msg.have) || 0);
        return;
      }
      case 'close':
        conn.state = { ...conn.state, subs: conn.state.subs.filter((s) => s !== msg.song) };
        return;
      case 'ops': {
        const r = this.room.order(m, conn.state.protocol, msg.song, msg.batch, msg.after);
        if (!r.ok) {
          conn.send(r.msg);
          return;
        }
        for (const c of this.conns()) if (c.state?.subs.includes(msg.song)) c.send(r.msg);
        return;
      }
      case 'presence': {
        if (typeof msg.song !== 'string' || !conn.state.subs.includes(msg.song)) return;
        const out: ServerMsg = { t: 'presence', song: msg.song, member: m.id, at: cleanPresence(msg.at) };
        for (const c of this.conns()) if (c !== conn && c.state?.subs.includes(msg.song)) c.send(out);
        return;
      }
      case 'note':
      case 'noteDelete': {
        if (typeof msg.song !== 'string' || !conn.state.subs.includes(msg.song) || !this.notes) return;
        const id = msg.t === 'note' ? String(msg.note?.id ?? '') : String(msg.id);
        try {
          if (msg.t === 'note' && !this.room.writable) throw new RoomError(403, READ_ONLY);
          if (msg.t === 'note') this.notes.write(m, msg.song, msg.note);
          else this.notes.remove(m, msg.song, id);
        } catch (e) {
          if (!(e instanceof RoomError)) throw e;
          conn.send({ t: 'noteError', song: msg.song, id: id.slice(0, 64), message: e.message });
          return;
        }
        this.notesChanged(msg.song);
        return;
      }
      default:
        conn.send({ t: 'error', code: 'protocol', message: 'Unknown message.' });
    }
  }

  closed(_conn: Conn): void {
    this.broadcastMembers();
  }

  /** Disconnect a removed member's devices (or a signed-out account's) and tell the others. */
  kick(memberId: string, removed = true): void {
    for (const c of this.conns())
      if (c.state?.member === memberId) {
        c.send({
          t: 'error',
          code: removed ? 'gone' : 'auth',
          message: removed ? 'You were removed from this room.' : 'Signed out everywhere: sign in again to keep editing.',
        });
        c.close(4003, 'removed');
        c.state = null;
      }
    this.broadcastMembers();
  }

  /** The room was deleted: close everyone. */
  closeAll(): void {
    for (const c of this.conns()) {
      c.send({ t: 'error', code: 'gone', message: 'This room was deleted.' });
      c.close(4004, 'deleted');
      c.state = null;
    }
  }

  /** The room was restored from a backup: everyone reconnects and catches up from it. */
  reconnectAll(): void {
    for (const c of this.conns()) {
      c.close(1012, 'restored');
      c.state = null;
    }
  }

  /** A song was added or removed over HTTP: tell everyone. */
  songChanged(id: string, removed = false): void {
    for (const c of this.conns()) if (c.state) c.send(removed ? { t: 'song', id, removed } : { t: 'song', id });
  }
}

export { RoomError };
