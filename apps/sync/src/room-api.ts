// One room's HTTP API (README.md), as the Durable Object serves it. Separate from the Durable
// Object so tests can run it on bun:sqlite.
//
// Headers only the Worker sets (it removes any a client sends; docs/29):
//   X-Room         the room id
//   X-Account      the signed-in account behind this call
//   X-Accounts-On  "1" when the server has accounts (members must be tied to one)
//   X-Room-Writable "0" when the owner has no Bands: the room is read-only
//   X-Takes-Quota, X-Takes-Room-Max  the band's recording quota, and what this room may hold
//                  of it (D4; on take uploads and usage, when the room has a band owner)
// Paths under /internal/ are only ever built by the Worker itself (account hooks, and the
// operator's /admin/ calls once the Worker has checked ADMIN_TOKEN).
//
// Answers that change the takes carry X-Room-Bytes (the room's takes in bytes), which the
// Worker copies to the accounts index so a band's total is known without opening every room.

import { dumpRoom, listSnapshots, readSnapshot, restoreFrom, textOf, writeSnapshot, type BackupStore, type Restored } from './backup.ts';
import type { Hub } from './hub.ts';
import type { Notes } from './notes.ts';
import type { Member } from '@fretline/song-core/live';
import { checkProfile, READ_ONLY, Room, RoomError, type Sql } from './room.ts';
import type { BandQuota, Takes } from './takes.ts';

/** What the operator's calls need beyond the room logic (the Durable Object supplies it). */
export interface RoomAdmin {
  sql: Sql;
  /** The BACKUPS bucket; null when the server has none. */
  store: BackupStore | null;
  /** Durable Object point-in-time recovery: restart the room as it was at `at` (ms). */
  rewind?: (at: number) => Promise<string>;
  /** Prune and snapshot now (what the daily alarm does). */
  upkeep?: () => Promise<Record<string, unknown>>;
}

/** The band's quota headers, or null (no band owner: the room's own limit applies). */
export function bandQuota(req: Request): BandQuota | null {
  const quota = Number(req.headers.get('X-Takes-Quota'));
  const roomMax = Number(req.headers.get('X-Takes-Room-Max'));
  if (!req.headers.has('X-Takes-Quota') || !Number.isFinite(quota) || !Number.isFinite(roomMax)) return null;
  return { quota, roomMax: Math.max(0, roomMax) };
}

const MAX_BODY = 30_000_000;

/** On the 404 of a room that doesn't exist (any more), for the accounts index. */
export const ROOM_GONE = 'X-Room-Gone';

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export class RoomApi {
  constructor(
    private readonly room: Room,
    private readonly hub: Hub,
    private readonly takes: Takes,
    private readonly notes: Notes,
    /** Clear the room's whole storage once its tables are emptied. */
    private readonly wipe: () => Promise<void> = async () => {},
    /** Accept a WebSocket (the Durable Object's hibernation API). */
    private readonly upgrade: (() => Response) | null = null,
    private readonly admin: RoomAdmin | null = null,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The room's recordings against its quota (the band's, when the Worker passed one). */
  usage(band: BandQuota | null): Record<string, unknown> {
    const t = this.takes.usage();
    return {
      takes: t,
      data: this.room.dataBytes(),
      ...(band
        ? { scope: 'band', limit: band.quota, used: band.quota - band.roomMax + t.bytes }
        : { scope: 'room', limit: this.takes.quota, used: t.bytes }),
    };
  }

  private withBytes(res: Response): Response {
    res.headers.set('X-Room-Bytes', String(this.takes.usedBytes()));
    return res;
  }

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean); // api rooms <room> ...
    const roomId = req.headers.get('X-Room') ?? '';
    const account = req.headers.get('X-Account');
    const accountsOn = req.headers.get('X-Accounts-On') === '1';
    const writable = req.headers.get('X-Room-Writable');
    try {
      if (parts[0] === 'internal' && parts[1] === 'admin') return await this.adminCall(req, parts[2], roomId);
      if (parts[0] === 'internal' && parts[1] === 'support') return await this.support(req, parts[2]);
      if (parts[0] === 'internal') return await this.internal(parts[1], account);
      if (parts.length === 2) {
        if (writable !== null) this.room.writable = writable !== '0';
        return await this.create(req, roomId, account);
      }
      if (!this.room.exists) return json({ error: 'No such room.' }, 404, { [ROOM_GONE]: '1' });
      if (writable !== null) this.room.writable = writable !== '0';
      const what = parts[3];
      if (what === 'ws' && req.method === 'GET') {
        if (req.headers.get('Upgrade') !== 'websocket' || !this.upgrade) return json({ error: 'Expected a WebSocket.' }, 426);
        return this.upgrade();
      }
      if (what === 'takes' && parts[4] && parts[5]) return await this.take(req, parts[4], parts[5]);
      const body = await this.body(req);
      if (what === 'join' && req.method === 'POST') {
        if (accountsOn && !account) throw new RoomError(401, 'Sign in to join (it’s free).');
        const r = await this.room.join(body.invite, checkProfile(body.profile), account);
        this.hub.membersChanged();
        return json({ room: roomId, key: r.key, member: r.member, songs: this.room.songs(), readOnly: !this.room.writable });
      }
      if (what === 'device' && req.method === 'POST') {
        if (!account) throw new RoomError(401, 'Sign in first.');
        const r = await this.room.deviceFor(account);
        return json({ room: roomId, key: r.key, member: r.member, songs: this.room.songs(), readOnly: !this.room.writable });
      }
      const me = await this.room.auth(body.key);
      if (what === 'link' && req.method === 'POST') {
        if (!account) throw new RoomError(401, 'Sign in first.');
        return json({ member: this.room.link(me, account) });
      }
      if (what === undefined && req.method === 'DELETE') {
        this.room.mayDelete(me);
        await this.clear();
        return json({ ok: true });
      }
      // Listing is a POST like members: the device key goes in the body.
      if (what === 'invites' && req.method === 'POST' && parts[4] === 'list') return json({ invites: this.room.invites(me) });
      if (what === 'invites' && req.method === 'POST' && !parts[4]) return json(await this.room.invite(me, body));
      if (what === 'invites' && req.method === 'DELETE' && parts[4]) {
        this.room.revokeInvite(me, parts[4]);
        return json({ invites: this.room.invites(me) });
      }
      if (what === 'owner' && req.method === 'POST') {
        const members = this.room.transfer(me, body.member, accountsOn);
        this.hub.membersChanged();
        return json({ members });
      }
      if (what === 'songs' && req.method === 'POST' && parts[4] === 'list')
        return json({ songs: this.room.songHeads(), members: this.room.members() });
      if (what === 'songs' && req.method === 'POST' && !parts[4]) {
        this.room.addSong(me, body.id, body.keys);
        this.hub.songChanged(String(body.id));
        return json({ ok: true });
      }
      if (what === 'songs' && req.method === 'DELETE' && parts[4]) {
        await this.removeSong(me, parts[4]);
        return this.withBytes(json({ ok: true }));
      }
      if (what === 'usage' && req.method === 'POST') return this.withBytes(json(this.usage(bandQuota(req))));
      if (what === 'members' && req.method === 'DELETE' && parts[4]) {
        this.room.removeMember(me, parts[4]);
        this.hub.kick(parts[4]);
        return json({ ok: true });
      }
      if (what === 'history' && req.method === 'POST' && parts[4]) {
        if (parts[5] === undefined) return json({ sessions: this.room.history(parts[4]), members: this.room.members() });
        return json({ keys: this.room.keysAt(parts[4], Number(parts[5])) });
      }
      if (what === 'members' && req.method === 'POST') return json({ members: this.room.members() });
      if (what === 'me' && req.method === 'POST')
        return json({ member: this.room.rename(me, checkProfile({ ...(body.profile as object), id: me.id })) });
      return json({ error: 'Not found.' }, 404);
    } catch (e) {
      if (e instanceof RoomError) return json({ error: e.message }, e.status);
      throw e;
    }
  }

  /** Take a song out with its takes (audio too) and notes, and tell the members who are connected. */
  private async removeSong(by: Member | null, song: string): Promise<void> {
    this.room.mayRemoveSong(by);
    await this.takes.removeSong(song);
    this.room.removeSong(by, song);
    this.notes.removeSong(song);
    this.hub.songChanged(song, true);
  }

  /** Support tools about one room (admin/admin.ts, which has checked ADMIN_TOKEN). */
  private async support(req: Request, what: string | undefined): Promise<Response> {
    if (!this.room.exists) return json({ error: 'No such room.' }, 404);
    const songs = () =>
      this.room.songTitles().map((s) => {
        const takes = this.takes.list(s.id);
        return { ...s, takes: takes.length, bytes: takes.reduce((n, t) => n + t.bytes, 0) };
      });
    if (what === 'about') return json({ songs: songs(), ...this.room.access() });
    if (what === 'signout') {
      const had = this.room.access();
      this.room.signOutAll();
      for (const m of this.room.members()) this.hub.kick(m.id, false);
      return json(had);
    }
    if (what === 'remove-song') {
      const { song } = await this.body(req);
      const removed = songs().find((s) => s.id === song);
      if (!removed) return json({ error: 'No such song in this room.' }, 404);
      await this.removeSong(null, removed.id);
      return json({ removed, used: this.takes.usedBytes() });
    }
    return json({ error: 'Not found.' }, 404);
  }

  private async clear(): Promise<void> {
    await this.takes.removeSong(null);
    this.room.deleteAll(null);
    this.hub.closeAll();
    await this.wipe();
  }

  /** The operator's calls (README.md, "Backups and restore"); the Worker has checked ADMIN_TOKEN. */
  private async adminCall(req: Request, what: string | undefined, roomId: string): Promise<Response> {
    const a = this.admin;
    if (!a) return json({ error: 'Not found.' }, 404);
    if (what === 'export' && req.method === 'GET') {
      if (!this.room.exists) return json({ error: 'No such room.' }, 404);
      const chunks = dumpRoom(a.sql, roomId, this.now());
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        pull(c) {
          const n = chunks.next();
          if (n.done) c.close();
          else c.enqueue(enc.encode(n.value.join('\n') + '\n'));
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    const replace = new URL(req.url).searchParams.get('replace') === '1';
    if (what === 'import' && req.method === 'POST') {
      if (!req.body) throw new RoomError(400, 'Not a room backup.');
      return await this.restore(a.sql, textOf(req.body), replace);
    }
    const body = what === 'import' ? {} : await this.body(req);
    if (what === 'backup' && req.method === 'POST') {
      if (!a.store) throw new RoomError(501, 'This server has no BACKUPS bucket.');
      if (!this.room.exists) return json({ error: 'No such room.' }, 404);
      return json({ snapshot: await writeSnapshot(a.sql, roomId, this.now(), a.store) });
    }
    if (what === 'backups' && req.method === 'POST') {
      if (!a.store) throw new RoomError(501, 'This server has no BACKUPS bucket.');
      return json({ snapshots: await listSnapshots(a.store, String(body.room ?? roomId)) });
    }
    if (what === 'restore' && req.method === 'POST') {
      if (!a.store) throw new RoomError(501, 'This server has no BACKUPS bucket.');
      if (typeof body.snapshot !== 'string' || !/^rooms\/[0-9a-f]{1,64}\/[\w-]+\/$/.test(body.snapshot))
        throw new RoomError(400, 'Give the snapshot as rooms/<room>/<time>/.');
      return await this.restore(a.sql, readSnapshot(a.store, body.snapshot), body.replace === true);
    }
    if (what === 'rewind' && req.method === 'POST') {
      if (!a.rewind) throw new RoomError(501, 'Point-in-time recovery needs a Durable Object.');
      const at = Number(body.at);
      if (!Number.isFinite(at) || at > this.now() || at < this.now() - 30 * 86_400_000)
        throw new RoomError(400, 'Give `at` as a time (ms) within the last 30 days.');
      return json({ ok: true, bookmark: await a.rewind(at) });
    }
    if (what === 'upkeep' && req.method === 'POST') return json(a.upkeep ? await a.upkeep() : { pruned: this.room.prune() });
    return json({ error: 'Not found.' }, 404);
  }

  private restoring = false;

  private async restore(sql: Sql, dump: AsyncIterable<string>, replace: boolean): Promise<Response> {
    if (this.restoring) throw new RoomError(409, 'This room is already being restored.');
    this.restoring = true;
    try {
      return await this.restored(await restoreFrom(sql, dump, replace), replace);
    } finally {
      this.restoring = false;
    }
  }

  private async restored(r: Restored, replace: boolean): Promise<Response> {
    const missingAudio = await this.takes.dropMissing();
    if (replace) this.hub.reconnectAll();
    return this.withBytes(json({ ok: true, from: r.from, rows: r.rows, members: r.members, missingAudio }));
  }

  /** Account-wide changes, called by the Worker for each of the account's rooms. */
  private async internal(what: string | undefined, account: string | null): Promise<Response> {
    if (!account || !this.room.exists) return json({ ok: true, member: null, owner: null, deleted: false });
    if (what === 'export') {
      // GDPR export (docs/28 §8): what this room holds about the account's member.
      const d = this.room.accountData(account);
      if (!d) return json({ member: null });
      return json({ ...d, takes: this.takes.by(d.member.id), notes: this.notes.by(d.member.id), songs: this.room.songs().length });
    }
    if (what === 'revoke') {
      this.room.revokeAccount(account);
      const member = this.room.members().find((m) => this.room.accountOf(m.id) === account);
      if (member) this.hub.kick(member.id, false);
      return json({ ok: true });
    }
    if (what === 'account-deleted') {
      const r = this.room.accountDeleted(account);
      if (r.empty) {
        await this.clear();
        return json({ ok: true, member: r.member, owner: null, deleted: true });
      }
      if (r.member) this.hub.kick(r.member);
      return json({ ok: true, member: r.member, owner: r.owner, deleted: false });
    }
    return json({ error: 'Not found.' }, 404);
  }

  /** Takes: PUT uploads (meta in the X-Take header), GET downloads, POST renames or nudges, DELETE. */
  private async take(req: Request, song: string, id: string): Promise<Response> {
    if (this.room.seqOf(song) === null) return json({ error: 'No such song.' }, 404);
    const bearer = req.headers.get('Authorization')?.replace(/^Bearer /, '');
    if (req.method === 'PUT' || req.method === 'GET') {
      const me = await this.room.auth(bearer);
      if (req.method === 'GET') {
        const a = await this.takes.audio(song, id);
        // (The cast: DOM and Workers typings disagree on Uint8Array bodies; desktop tests typecheck this file too.)
        return new Response(a.body as unknown as ReadableStream, {
          headers: {
            'Content-Type': 'audio/wav',
            'Content-Length': String(a.bytes),
            'Cache-Control': 'private, max-age=31536000, immutable',
          },
        });
      }
      if (!this.room.writable) throw new RoomError(403, READ_ONLY);
      const metaText = req.headers.get('X-Take') ?? '';
      if (metaText.length > 4000) throw new RoomError(400, 'Bad take.');
      let meta: unknown;
      try {
        meta = JSON.parse(metaText);
      } catch {
        throw new RoomError(400, 'Bad take.');
      }
      if (!req.body) throw new RoomError(400, 'No audio.');
      const info = await this.takes.add(me, song, id, meta, req.body, Number(req.headers.get('Content-Length')), bandQuota(req));
      this.hub.takesChanged(song);
      return this.withBytes(json(info));
    }
    const body = await this.body(req);
    const me = await this.room.auth(body.key);
    if (req.method === 'POST') {
      if (!this.room.writable) throw new RoomError(403, READ_ONLY);
      const info = this.takes.update(me, song, id, body);
      this.hub.takesChanged(song);
      return json(info);
    }
    if (req.method === 'DELETE') {
      await this.takes.remove(me, song, id);
      this.hub.takesChanged(song);
      return this.withBytes(json({ ok: true }));
    }
    return json({ error: 'Method not allowed.' }, 405);
  }

  private async body(req: Request): Promise<Record<string, unknown>> {
    const len = Number(req.headers.get('Content-Length') ?? 0);
    if (len > MAX_BODY) throw new RoomError(413, 'Too large.');
    const text = await req.text();
    if (text.length > MAX_BODY) throw new RoomError(413, 'Too large.');
    try {
      const v = text ? JSON.parse(text) : {};
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      throw new RoomError(400, 'Not JSON.');
    }
  }

  private async create(req: Request, roomId: string, account: string | null): Promise<Response> {
    const body = await this.body(req);
    const profile = checkProfile(body.profile);
    const key = await this.room.create(profile, account);
    const me = (await this.room.member(key))!;
    if (body.song && typeof body.song === 'object') {
      const s = body.song as { id?: unknown; keys?: unknown };
      this.room.addSong(me, s.id, s.keys);
    }
    const invite = await this.room.invite(me, {});
    return json({ room: roomId, key, member: me, invite });
  }
}
