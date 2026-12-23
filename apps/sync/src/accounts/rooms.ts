// Band rooms on accounts (docs/29): the D1 index of rooms and their members, whether a room may
// be edited, and the gate in front of every room call. The Durable Object stays the source of
// truth for a room's members; the index is what an account needs without opening every room.

import { configFrom, type SyncConfig } from '../config.ts';
import { AccountError, type Accounts, type Me } from './accounts.ts';
import { SCHEMA, type Db, type Stmt } from './db.ts';
import { ROOM_GONE } from '../room-api.ts';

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
  // D4: a band's own recording quota, set by hand (support) when it differs from TAKES_QUOTA_GB.
  'CREATE TABLE IF NOT EXISTS quotas (account TEXT PRIMARY KEY, takes_bytes INTEGER NOT NULL)',
];

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export const ROOM_LIMITS = {
  /** After Bands ends, a room stays editable this long (Polar's payment retries). */
  bandsGraceMs: 7 * DAY,
  /** Rooms made before accounts stay editable this long after the server turned accounts on. */
  legacyGraceMs: 90 * DAY,
  createsPerDay: 10,
  /** Default only: the server's ROOMS_PER_OWNER (config.ts) decides. */
  roomsOwned: 100,
  /** Take uploads per room (quota stops storage; this stops churn: R2 writes cost per call). */
  takeUploadsPerRoomDay: 300,
  /** Old versions fetched from history per room (each one replays the log). */
  versionsPerRoomHour: 300,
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

  /** A band's recording quota: its own (quotas table) or the server's. */
  async quotaOf(account: string, fallback: number): Promise<number> {
    await this.schema();
    const r = (await this.db.all('SELECT takes_bytes FROM quotas WHERE account = ?', account))[0];
    return r ? Number(r.takes_bytes) : fallback;
  }

  /**
   * The band quota for an upload to `room`: the owner's quota, and what this room may hold of it
   * (the quota less the owner's other rooms). Null for a room with no owner account.
   */
  async bandQuota(room: string, fallback: number): Promise<{ quota: number; roomMax: number; used: number } | null> {
    await this.schema();
    const owner = (await this.db.all('SELECT owner FROM rooms WHERE id = ?', room))[0]?.owner as string | null | undefined;
    if (!owner) return null;
    const quota = await this.quotaOf(owner, fallback);
    const others = Number(
      (await this.db.all('SELECT COALESCE(SUM(bytes), 0) AS n FROM rooms WHERE owner = ? AND id != ?', owner, room))[0]!.n,
    );
    return { quota, roomMax: quota - others, used: others };
  }

  /** The room's takes in bytes, as it last reported them. */
  async setBytes(room: string, bytes: number): Promise<void> {
    await this.schema();
    await this.db.run('UPDATE rooms SET bytes = ? WHERE id = ?', bytes, room);
  }

  /** A recording quota set by hand for this account, or null (GDPR export). */
  async ownQuota(account: string): Promise<number | null> {
    await this.schema();
    const r = (await this.db.all('SELECT takes_bytes FROM quotas WHERE account = ?', account))[0];
    return r ? Number(r.takes_bytes) : null;
  }

  /** Rooms an account owns, with what each holds (GDPR export, support). */
  async owned(account: string): Promise<{ room: string; bytes: number; created: number }[]> {
    await this.schema();
    const rows = await this.db.all('SELECT id, bytes, created FROM rooms WHERE owner = ? ORDER BY created', account);
    return rows.map((r) => ({ room: r.id as string, bytes: Number(r.bytes), created: Number(r.created) }));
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

  /** Members' roles as the room reports them; an owner also becomes the room's owner account. */
  async roles(room: string, members: { id: string; role: string }[]): Promise<void> {
    await this.schema();
    await this.db.batch(
      members.flatMap((m): Stmt[] => [
        ['UPDATE room_members SET role = ? WHERE room = ? AND member = ?', m.role, room, m.id],
        ...(m.role === 'owner'
          ? [
              [
                'UPDATE rooms SET owner = (SELECT account FROM room_members WHERE room = ? AND member = ?) WHERE id = ?',
                room,
                m.id,
                room,
              ] as Stmt,
            ]
          : []),
      ]),
    );
  }

  async deleted(room: string): Promise<void> {
    await this.schema();
    await this.db.batch([
      ['DELETE FROM room_members WHERE room = ?', room],
      ['DELETE FROM rooms WHERE id = ?', room],
    ]);
  }

  /**
   * A deleted account's own rows, apart from its memberships, which go room by room (roomHooks): its
   * recording quota, and ownership of a room the index still has under it.
   */
  async forgetAccount(account: string): Promise<void> {
    await this.schema();
    await this.db.batch([
      ['DELETE FROM quotas WHERE account = ?', account],
      ['UPDATE rooms SET owner = NULL WHERE owner = ?', account],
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
  /** History: a version (…/history/:song/:seq), not the list. */
  version?: boolean;
}

export interface Forwarded {
  status: number;
  body: Record<string, unknown>;
}

const READ_FAIL = (status: number, error: string) => ({ status, body: { error } });

/** The answers a room can give before it has checked the device key: bad key, bad JSON, no such song, too large. */
const MAYBE_NOBODY = new Set([400, 401, 404, 413]);

/** The room has already done its part: keep the index in step even when D1 fails for a moment. */
async function again(write: () => Promise<void>): Promise<void> {
  for (const wait of [50, 250]) {
    try {
      return await write();
    } catch {
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  await write();
}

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
  config: SyncConfig = configFrom(),
  /** Take an account out of its rooms (roomHooks' `deleting`). */
  leave: (account: string) => Promise<void> = async () => {},
): Promise<Response> {
  const headers: Record<string, string> = { 'X-Accounts-On': '1' };
  const fail = (status: number, error: string) =>
    new Response(JSON.stringify(READ_FAIL(status, error).body), { status, headers: { 'Content-Type': 'application/json' } });
  const ipKey = await accounts.ipKey(call.ip);
  let me: Me | null = null;
  // The room's own limits are counted before the room has checked the device key. A call it refused
  // without a good key gives its count back, or anyone who knows the room's id could use them up.
  let notAMember: (() => Promise<void>) | null = null;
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
      if ((await index.ownedBy(m.account.id)) >= config.roomsPerOwner)
        return fail(
          403,
          `You already share ${config.roomsPerOwner} songs, the most one account can. Stop sharing some you no longer need.`,
        );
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
        notAMember = await accounts.hold(
          `invites:${call.room}`,
          DAY,
          ROOM_LIMITS.invitesPerRoomDay,
          'Too many invites today. Try again tomorrow.',
        );
      } else if (call.what === 'takes' && call.method === 'PUT') {
        notAMember = await accounts.hold(
          `takes:${call.room}`,
          DAY,
          ROOM_LIMITS.takeUploadsPerRoomDay,
          'Too many takes shared today. Try again tomorrow.',
        );
      } else if (call.what === 'history' && call.method === 'POST' && call.sub && call.version) {
        notAMember = await accounts.hold(
          `versions:${call.room}`,
          HOUR,
          ROOM_LIMITS.versionsPerRoomHour,
          'Too many old versions opened. Try again in an hour.',
        );
      }
      if ((call.what === 'takes' && call.method === 'PUT') || (call.what === 'usage' && call.method === 'POST')) {
        // D4: a band's quota covers all the rooms its owner owns.
        const band = await index.bandQuota(call.room, config.takesQuotaBytes);
        if (band) {
          headers['X-Takes-Quota'] = String(band.quota);
          headers['X-Takes-Room-Max'] = String(band.roomMax);
        }
      }
    }
  } catch (e) {
    if (e instanceof AccountError) return fail(e.status, e.message);
    throw e;
  }

  const res = await forward(headers);
  if (res.status === 101) return res;
  if (notAMember && MAYBE_NOBODY.has(res.status)) await again(notAMember);
  const bytes = res.headers.get('X-Room-Bytes');
  if (bytes !== null && !call.create && Number.isFinite(Number(bytes))) await again(() => index.setBytes(call.room, Number(bytes)));
  // Deleted, but the index didn't hear of it then: it would count against the owner for good.
  if (res.headers.get(ROOM_GONE)) await again(() => index.deleted(call.room));
  // A take's audio (and anything else not JSON) passes through untouched: reading it as text would
  // corrupt the bytes and hold the whole file in memory. Only JSON answers are read further.
  if (!res.headers.get('Content-Type')?.includes('application/json')) return res;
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
  if (call.create && acc && member?.id) await again(() => index.created(String(body.room), acc, member.id!));
  else if ((call.what === 'join' || call.what === 'device' || call.what === 'link') && acc && member?.id)
    await again(() => index.member(call.room, acc, member.id!, member.role ?? 'editor'));
  else if (call.what === 'members' && call.method === 'DELETE' && call.sub) await again(() => index.removed(call.room, call.sub!));
  else if (call.what === '' && call.method === 'DELETE') await again(() => index.deleted(call.room));
  else if (call.what === 'owner' && call.method === 'POST') {
    // Roles in the index are a copy: take them all from the room's answer.
    const members = (body.members ?? []) as { id: string; role: string }[];
    await again(() => index.roles(call.room, members));
  }
  // The account was deleted while the room was answering: its deletion may have looked at the index
  // before the row above was there.
  if (acc && (call.create || call.what === 'join' || call.what === 'device' || call.what === 'link') && !(await accounts.exists(acc))) {
    await leave(acc);
    return fail(401, 'Signed out. Sign in again.');
  }
  return out();
}

/**
 * A room was restored from a backup (D5): put it back in the index with its members and bytes.
 * Restored under a new id, it replaces the old room there, or the old row would keep counting
 * against the band's quota. Never deletes the room. Returns the members whose account is gone and
 * who are still in it, for support to decide about.
 */
export async function indexRestored(
  index: RoomIndex,
  room: string,
  restored: { from?: string; members?: { id: string; role: string; account: string | null }[] },
  bytes: number | null,
  /** Whether an account is still there, and how to take a deleted one out of this room again. */
  accounts?: { exists(account: string): Promise<boolean>; leave(account: string): Promise<void> },
): Promise<{ member: string; account: string; role: string }[]> {
  if (restored.from && restored.from !== room) await index.deleted(restored.from);
  const members = (restored.members ?? []).filter((m) => m.account);
  for (const m of members) await index.member(room, m.account!, m.id, m.role);
  if (bytes !== null && Number.isFinite(bytes)) await index.setBytes(room, bytes);
  // A backup from before an account was deleted brings its member back. Only for a room restored
  // over itself: a copy on another server (a drill) has members whose accounts were never there.
  if (restored.from !== room || !accounts) return [];
  const gone: typeof members = [];
  for (const m of members) if (!(await accounts.exists(m.account!))) gone.push(m);
  // A missing account doesn't prove a deletion: the accounts database may be older than the room.
  // So they are taken out only if the room keeps an owner who has an account: its own, or (the
  // owner being one of the missing) another member with one. Else it could be handed to nobody
  // and deleted, or everyone taken out.
  const owner = members.find((m) => m.role === 'owner');
  if (!owner || gone.length === members.length) return gone.map((m) => ({ member: m.id, account: m.account!, role: m.role }));
  // The owner last, so that the room passes to someone whose account is there.
  gone.sort((a, b) => Number(a === owner) - Number(b === owner));
  for (const m of gone) await accounts.leave(m.account!);
  return [];
}

/** A deleted account's member leaves one room, and the index hears what the room did. */
export async function leaveRoom(index: RoomIndex, internal: RoomInternal, room: string, member: string, account: string): Promise<void> {
  const out = await internal(room, 'account-deleted', account);
  if (out.deleted) return again(() => index.deleted(room));
  // The owner first: until the member is off the list, a retry comes back to this room.
  if (typeof out.owner === 'string') await again(() => index.roles(room, [{ id: out.owner as string, role: 'owner' }]));
  await again(() => index.removed(room, member));
}

/** Ask one room to do something for an account (the Durable Object's /internal/ paths). Throws when the room fails. */
export type RoomInternal = (
  room: string,
  what: 'revoke' | 'account-deleted' | 'export',
  account: string,
) => Promise<Record<string, unknown>>;

/** Sign out everywhere and Delete account, across the account's rooms (docs/29 §6). */
export function roomHooks(index: RoomIndex, internal: RoomInternal) {
  return {
    async signedOutEverywhere(account: string): Promise<void> {
      const failed: unknown[] = [];
      for (const r of await index.roomsOf(account)) await internal(r.room, 'revoke', account).catch((e: unknown) => failed.push(e));
      if (failed.length) throw failed[0];
    },
    /** GDPR export (docs/28 §8): each room's data about the account, and the rooms it owns. */
    async exportData(account: string): Promise<Record<string, unknown>> {
      const owned = new Map((await index.owned(account)).map((o) => [o.room, o]));
      const rooms = [];
      for (const r of await index.roomsOf(account)) {
        const data = await internal(r.room, 'export', account);
        const o = owned.get(r.room);
        rooms.push({ room: r.room, role: r.role, ...(o ? { recordingsBytes: o.bytes, created: o.created } : {}), ...data });
      }
      const quota = await index.ownQuota(account);
      return { rooms, ...(quota === null ? {} : { recordingQuotaBytes: quota }) };
    },
    async deleting(account: string): Promise<void> {
      for (const r of await index.roomsOf(account)) await leaveRoom(index, internal, r.room, r.member, account);
    },
  };
}
