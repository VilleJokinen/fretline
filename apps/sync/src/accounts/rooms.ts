// Band rooms on accounts (docs/29): the D1 index of rooms and their members, whether a room may
// be edited, and the gate in front of every room call. The Durable Object stays the source of
// truth for a room's members; the index is what an account needs without opening every room.

import { AccountError, type Accounts, type Me } from './accounts.ts';
import { SCHEMA, type Db, type Stmt } from './db.ts';

export const ROOM_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    owner TEXT,
    created INTEGER NOT NULL,
    legacy INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0
  )`,
  'CREATE INDEX IF NOT EXISTS rooms_owner ON rooms (owner)',
  `CREATE TABLE IF NOT EXISTS room_members (
    room TEXT NOT NULL,
    account TEXT NOT NULL,
    member TEXT NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY (room, account)
  )`,
  'CREATE INDEX IF NOT EXISTS room_members_account ON room_members (account)',
  'CREATE TABLE IF NOT EXISTS server_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
];

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export const ROOM_LIMITS = {
  /** After Bands ends, a room stays editable this long (Polar's payment retries). */
  bandsGraceMs: 7 * DAY,
  /** Rooms made before accounts stay editable this long after the server turned accounts on. */
  legacyGraceMs: 90 * DAY,
  createsPerDay: 10,
  roomsOwned: 100,
  invitesPerRoomDay: 30,
  joinsPerAccountHour: 20,
  joinsPerIpHour: 30,
  failedJoinsPerIpHour: 30,
  devicesPerDay: 50,
} as const;

export interface RoomInfo {
  room: string;
  member: string;
  role: string;
}

export class RoomIndex {
  private ready: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private schema(): Promise<void> {
    this.ready ??= this.db.batch([...SCHEMA, ...ROOM_SCHEMA].map((q): Stmt => [q])).catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  /** When this server turned accounts on (first use of the index). */
  async since(): Promise<number> {
    await this.schema();
    await this.db.run("INSERT INTO server_meta (k, v) VALUES ('accounts_since', ?) ON CONFLICT (k) DO NOTHING", String(this.now()));
    return Number((await this.db.all("SELECT v FROM server_meta WHERE k = 'accounts_since'"))[0]!.v);
  }

  /** Bands now, or within its grace period. */
  async hasBands(account: string): Promise<boolean> {
    const r = (await this.db.all('SELECT bands_until FROM accounts WHERE id = ?', account))[0];
    const until = (r?.bands_until as number | null | undefined) ?? null;
    return until !== null && until + ROOM_LIMITS.bandsGraceMs > this.now();
  }

  /** Whether a room may be edited: its owner has Bands, or it is an old room within its grace. */
  async writable(room: string): Promise<boolean> {
    await this.schema();
    const r = (await this.db.all('SELECT owner, legacy FROM rooms WHERE id = ?', room))[0];
    if (r?.owner && (await this.hasBands(r.owner as string))) return true;
    if (!r || r.legacy === 1) return this.now() < (await this.since()) + ROOM_LIMITS.legacyGraceMs;
    return false;
  }

  async ownedBy(account: string): Promise<number> {
    await this.schema();
    return Number((await this.db.all('SELECT COUNT(*) AS n FROM rooms WHERE owner = ?', account))[0]!.n);
  }

  async created(room: string, account: string, member: string): Promise<void> {
    await this.schema();
    await this.db.batch([
      [
        'INSERT INTO rooms (id, owner, created) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET owner = excluded.owner',
        room,
        account,
        this.now(),
      ],
      ['INSERT OR REPLACE INTO room_members (room, account, member, role) VALUES (?, ?, ?, ?)', room, account, member, 'owner'],
    ]);
  }

  /** A member is tied to an account (join, link, new device). Old rooms get a row on first sight. */
  async member(room: string, account: string, member: string, role: string): Promise<void> {
    await this.schema();
    await this.db.batch([
      ['INSERT INTO rooms (id, owner, created, legacy) VALUES (?, NULL, ?, 1) ON CONFLICT (id) DO NOTHING', room, this.now()],
      ['INSERT OR REPLACE INTO room_members (room, account, member, role) VALUES (?, ?, ?, ?)', room, account, member, role],
      ...(role === 'owner' ? [['UPDATE rooms SET owner = ? WHERE id = ?', account, room] as Stmt] : []),
    ]);
  }

  async removed(room: string, member: string): Promise<void> {
    await this.schema();
    await this.db.run('DELETE FROM room_members WHERE room = ? AND member = ?', room, member);
  }

  /** A member's role as the room reports it; an owner also becomes the room's owner account. */
  async role(room: string, member: string, role: string): Promise<void> {
    await this.schema();
    await this.db.run('UPDATE room_members SET role = ? WHERE room = ? AND member = ?', role, room, member);
    if (role !== 'owner') return;
    const acc = await this.accountOf(room, member);
    await this.db.run('UPDATE rooms SET owner = ? WHERE id = ?', acc, room);
  }

  async deleted(room: string): Promise<void> {
    await this.schema();
    await this.db.batch([
      ['DELETE FROM room_members WHERE room = ?', room],
      ['DELETE FROM rooms WHERE id = ?', room],
    ]);
  }

  async accountOf(room: string, member: string): Promise<string | null> {
    await this.schema();
    return (
      ((await this.db.all('SELECT account FROM room_members WHERE room = ? AND member = ?', room, member))[0]?.account as string) ?? null
    );
  }

  async roomsOf(account: string): Promise<RoomInfo[]> {
    await this.schema();
    const rows = await this.db.all('SELECT room, member, role FROM room_members WHERE account = ? ORDER BY room', account);
    return rows.map((r) => ({ room: r.room as string, member: r.member as string, role: r.role as string }));
  }
}

/** What the Worker needs to forward one room call. */
export interface RoomCall {
  room: string;
  /** Path after /api/rooms/:room ('' for the room itself, or create). */
  what: string;
  sub?: string;
  method: string;
  create: boolean;
  session: string | null;
  ip: string;
}

export interface Forwarded {
  status: number;
  body: Record<string, unknown>;
}

const READ_FAIL = (status: number, error: string) => ({ status, body: { error } });

/**
 * Check a room call against accounts (docs/29), then forward it with the trusted headers, and
 * keep the index in step with what the room answered. `forward` sends the call to the room with
 * the given extra headers.
 */
export async function gateRoomCall(
  call: RoomCall,
  accounts: Accounts,
  index: RoomIndex,
  forward: (headers: Record<string, string>) => Promise<Response>,
): Promise<Response> {
  const headers: Record<string, string> = { 'X-Accounts-On': '1' };
  const fail = (status: number, error: string) =>
    new Response(JSON.stringify(READ_FAIL(status, error).body), { status, headers: { 'Content-Type': 'application/json' } });
  const ipKey = await accounts.ipKey(call.ip);
  let me: Me | null = null;
  const needMe = async (message: string) => {
    me = await accounts.session(call.session);
    if (!me) throw new AccountError(401, message);
    headers['X-Account'] = me.account.id;
    return me;
  };
  try {
    if (call.create) {
      const m = await needMe('Sign in to share songs.');
      if (!(await index.hasBands(m.account.id))) return fail(402, 'Sharing songs needs Bands.');
      if ((await index.ownedBy(m.account.id)) >= ROOM_LIMITS.roomsOwned) return fail(403, 'You have too many shared rooms.');
      await accounts.limit([[`rooms:${m.account.id}`, DAY, ROOM_LIMITS.createsPerDay, 'Too many songs shared today. Try again tomorrow.']]);
      headers['X-Room-Writable'] = '1';
    } else {
      headers['X-Room-Writable'] = (await index.writable(call.room)) ? '1' : '0';
      if (call.what === 'join' && call.method === 'POST') {
        const m = await needMe('Sign in to join (it’s free).');
        if (await accounts.atLimit(`badjoin:${ipKey}`, HOUR, ROOM_LIMITS.failedJoinsPerIpHour))
          return fail(429, 'Too many tries. Try again in an hour.');
        await accounts.limit([
          [`join:${m.account.id}`, HOUR, ROOM_LIMITS.joinsPerAccountHour, 'Too many joins. Try again in an hour.'],
          [`joinip:${ipKey}`, HOUR, ROOM_LIMITS.joinsPerIpHour, 'Too many joins. Try again in an hour.'],
        ]);
      } else if (call.what === 'device' && call.method === 'POST') {
        const m = await needMe('Sign in first.');
        await accounts.limit([
          [`device:${m.account.id}`, DAY, ROOM_LIMITS.devicesPerDay, 'Too many new devices today. Try again tomorrow.'],
        ]);
      } else if (call.what === 'link' && call.method === 'POST') {
        await needMe('Sign in first.');
      } else if (call.what === 'invites' && call.method === 'POST' && !call.sub) {
        await accounts.limit([[`invites:${call.room}`, DAY, ROOM_LIMITS.invitesPerRoomDay, 'Too many invites today. Try again tomorrow.']]);
      }
    }
  } catch (e) {
    if (e instanceof AccountError) return fail(e.status, e.message);
    throw e;
  }

  const res = await forward(headers);
  if (res.status === 101) return res;
  const text = await res.text();
  const out = () => new Response(text, { status: res.status, headers: res.headers });
  if (call.what === 'join' && res.status === 403 && !call.create) {
    // A bad or used-up invite counts against the IP.
    await accounts.bump(`badjoin:${ipKey}`, HOUR);
  }
  if (!res.ok) return out();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return out();
  }
  const member = body.member as { id?: string; role?: string } | undefined;
  const acc = (me as Me | null)?.account.id;
  if (call.create && acc && member?.id) await index.created(String(body.room), acc, member.id);
  else if ((call.what === 'join' || call.what === 'device' || call.what === 'link') && acc && member?.id)
    await index.member(call.room, acc, member.id, member.role ?? 'editor');
  else if (call.what === 'members' && call.method === 'DELETE' && call.sub) await index.removed(call.room, call.sub);
  else if (call.what === '' && call.method === 'DELETE') await index.deleted(call.room);
  else if (call.what === 'owner' && call.method === 'POST') {
    // Roles in the index are a copy: take them all from the room's answer.
    const members = (body.members ?? []) as { id: string; role: string }[];
    for (const m of members) await index.role(call.room, m.id, m.role);
  }
  return out();
}

/** Ask one room to do something for an account (the Durable Object's /internal/ paths). */
export type RoomInternal = (room: string, what: 'revoke' | 'account-deleted', account: string) => Promise<Record<string, unknown>>;

/** Sign out everywhere and Delete account, across the account's rooms (docs/29 §6). */
export function roomHooks(index: RoomIndex, internal: RoomInternal) {
  return {
    async signedOutEverywhere(account: string): Promise<void> {
      for (const r of await index.roomsOf(account)) await internal(r.room, 'revoke', account);
    },
    async deleting(account: string): Promise<void> {
      for (const r of await index.roomsOf(account)) {
        const out = await internal(r.room, 'account-deleted', account);
        if (out.deleted) {
          await index.deleted(r.room);
          continue;
        }
        await index.removed(r.room, r.member);
        if (typeof out.owner === 'string') await index.role(r.room, out.owner, 'owner');
      }
    },
  };
}
