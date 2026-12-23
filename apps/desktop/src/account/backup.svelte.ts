// Cloud backup of your own songs (Bands, signed in). Songs are backed up a few seconds
// after they change, and restored on a new device or after the browser's storage was cleared.
// Only library songs you added or wrote are backed up: not the built-in examples, not shared songs
// (those live on the server already). Take recordings are not backed up by the app yet.
//
// Conflicts keep both: every backed-up song remembers the hash it last matched on the server. If
// the server's copy changed since (another device), the server refuses the write, the other
// device's version is added here as a separate song, and this one is backed up as a new song.
//
// The switch is per device. Off sends nothing from here: no run, no timer, no deletions. The map of
// what was backed up is kept while it is off, so turning it on again updates the same copies. Songs
// deleted here meanwhile, and songs that vanished many at once (cleared storage), are never deleted
// from the backup: their copies stay in the list in Settings until deleted there.

import type { KeyValueStore } from '../settings/settings.ts';
import { MAX_TITLE, type LibraryBackend, type SongEntry } from '../library/library.ts';
import { AccountApiError, type Fetcher } from './api.ts';
import type { Account } from './account.svelte.ts';

export interface RemoteSong {
  id: string;
  title: string;
  artist: string | null;
  format: string;
  fileName: string;
  hash: string;
  bytes: number;
  updated: number;
  deleted: number | null;
}

export interface BackupList {
  songs: RemoteSong[];
  used: number;
  quota: number;
  canWrite: boolean;
}

export interface BackupApi {
  list(token: string): Promise<BackupList>;
  put(
    token: string,
    id: string,
    song: { title: string; artist?: string; format: string; fileName: string; base: string | null; data: string },
  ): Promise<RemoteSong>;
  get(token: string, id: string): Promise<{ song: RemoteSong; data: string }>;
  remove(token: string, id: string): Promise<void>;
  /** Delete every song in the backup. */
  removeAll(token: string): Promise<void>;
}

/** The server refused a write because its copy changed; `hash` is the server's. */
export class BackupConflict extends Error {
  constructor(readonly hash: string) {
    super('Changed on another device.');
  }
}

export function httpBackupApi(base: string, fetcher: Fetcher = (url, init) => fetch(url, init)): BackupApi {
  async function call<T>(method: string, path: string, token: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetcher(`${base}/api/backup${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new AccountApiError('Can’t reach the server. Check your connection.', 0);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string; hash?: string; retryAfter?: number };
    if (res.status === 409 && typeof json.hash === 'string') throw new BackupConflict(json.hash);
    if (!res.ok) throw new AccountApiError(json.error ?? `The server said ${res.status}.`, res.status, json.retryAfter);
    return json as T;
  }
  return {
    list: (t) => call('GET', '', t),
    put: async (t, id, song) => (await call<{ song: RemoteSong }>('PUT', `/songs/${encodeURIComponent(id)}`, t, song)).song,
    get: (t, id) => call('GET', `/songs/${encodeURIComponent(id)}`, t),
    remove: async (t, id) => {
      await call('DELETE', `/songs/${encodeURIComponent(id)}`, t);
    },
    removeAll: async (t) => {
      await call('DELETE', '', t);
    },
  };
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const t = atob(s);
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}

export async function hashBytes(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function remoteId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return [...b]
    .map((x) => x.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 20);
}

/**
 * Per account: local song id → the backed-up song and the hash both last had. `keep`: the song is
 * gone from this device but its copy is not to be deleted.
 */
interface Saved {
  account: string;
  map: Record<string, { remote: string; hash: string; title: string; keep?: boolean }>;
  last: number | null;
}

/** This device's choices, whichever account is signed in. */
interface Choices {
  off: boolean;
  /** Accounts that were told the backup is on. */
  told: string[];
  /** Local songs kept out of the backup: their copy was deleted in Settings. */
  out: string[];
}

/** A backed-up song in Settings. `here`: the song is on this device. */
export interface BackupRow extends RemoteSong {
  here: boolean;
}

export interface BackupRows {
  backed: BackupRow[];
  /** Deleted copies the server still has. */
  deleted: BackupRow[];
  /** Songs here that are kept out of the backup; `deleted` while the server still has the old copy. */
  out: { id: string; title: string; deleted: number | null }[];
}

/** How long the server keeps a deleted copy (`BACKUP_LIMITS.deletedKeepMs`). */
export const DELETED_KEEP_DAYS = 30;

const KEY = 'cloudBackup';
const CHOICES_KEY = 'cloudBackupChoices';
const DELAY_MS = 15_000;
const GRACE_MS = 7 * 24 * 3600_000;

export interface BackupOptions {
  library: LibraryBackend;
  account: Account;
  store: KeyValueStore;
  /** Re-read the library after a restore. */
  refresh: () => Promise<void>;
  api?: (server: string) => BackupApi;
  now?: () => number;
}

export class CloudBackup {
  busy = $state(false);
  error = $state('');
  notice = $state('');
  lastBackup = $state<number | null>(null);
  used = $state(0);
  quota = $state(0);
  /** The server refused more uploads for now: nothing is sent before this time. */
  waitUntil = $state<number | null>(null);
  /** The switch in Settings, for this device. */
  on = $state(true);
  /** The backup's contents, once Settings asked for them. */
  rows = $state.raw<BackupRows | null>(null);

  private told = $state.raw<string[]>([]);
  private out = new Set<string>();
  /** The stored choices were read: until then nothing is sent and nobody is told anything. */
  private ready = $state(false);
  private loading: Promise<void> | null = null;
  /** Runs, restores and deletions change the same map: one at a time. */
  private queue: Promise<unknown> = Promise.resolve();

  private saved: Saved | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private readonly api: (server: string) => BackupApi;
  private readonly now: () => number;

  constructor(private readonly o: BackupOptions) {
    this.api = o.api ?? ((s) => httpBackupApi(s));
    this.now = o.now ?? (() => Date.now());
  }

  /** Signed in with Bands, or within its grace period. Pro alone does not include the backup. */
  get available(): boolean {
    const a = this.o.account;
    if (a.status !== 'signedIn') return false;
    const until = a.bandsUntil;
    return until !== null && until + GRACE_MS > this.now();
  }

  /** Has Pro but no Bands: Settings says why nothing is backed up. */
  get proOnly(): boolean {
    return this.o.account.pro && !this.available;
  }

  /** The backup is on and this account's owner hasn't been told so yet. */
  get untold(): boolean {
    const id = this.accountId();
    return this.ready && this.on && this.available && id !== null && !this.told.includes(id);
  }

  /** This device's songs have a copy in the account, so they aren't only here. */
  get keeping(): boolean {
    return this.ready && this.on && this.available && !this.error && this.lastBackup !== null;
  }

  dismissTold(): void {
    const id = this.accountId();
    if (!id || this.told.includes(id)) return;
    this.told = [...this.told, id];
    this.saveChoices();
  }

  private loaded(): Promise<void> {
    this.loading ??= (async () => {
      await Promise.all([this.o.store.load?.(KEY), this.o.store.load?.(CHOICES_KEY)]);
      this.readChoices();
      this.ready = true;
    })().catch((e: unknown) => {
      this.loading = null;
      throw e;
    });
    return this.loading;
  }

  private readChoices(): void {
    const c = (this.o.store.get(CHOICES_KEY) ?? {}) as Partial<Choices>;
    this.on = c.off !== true;
    this.told = Array.isArray(c.told) ? c.told : [];
    this.out = new Set(Array.isArray(c.out) ? c.out : []);
    if (!this.on) this.stop();
  }

  /** Still on? Read from the store, as another tab of the browser version may have turned it off. */
  private sending(): boolean {
    this.readChoices();
    return this.on;
  }

  private saveChoices(): void {
    this.o.store.set(CHOICES_KEY, { off: !this.on, told: this.told, out: [...this.out] } satisfies Choices);
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.again = false;
  }

  private exclusive<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => {});
    return next;
  }

  private accountId(): string | null {
    return this.o.account.accountId;
  }

  private state(): Saved | null {
    const id = this.accountId();
    if (!id) return null;
    if (this.saved?.account !== id) {
      const v = this.o.store.get(KEY) as Saved | null | undefined;
      this.saved = v && v.account === id && v.map && typeof v.map === 'object' ? v : { account: id, map: {}, last: null };
      this.lastBackup = this.saved.last;
      this.rows = null;
      this.used = this.quota = 0;
    }
    return this.saved;
  }

  private persist(): void {
    if (this.saved) this.o.store.set(KEY, this.saved);
  }

  /** At start and after sign-in: restore if this device has never backed up, then back up. */
  async load(): Promise<void> {
    await this.loaded();
    const s = this.state();
    if (!s || !this.on || !this.available) return;
    if (Object.keys(s.map).length === 0) await this.restore(true);
    this.schedule(1000);
  }

  /** Back up a little later (songs change in bursts while editing). */
  schedule(delay = DELAY_MS): void {
    if (!this.on || !this.available) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.backupNow(true);
      },
      Math.max(delay, (this.waitUntil ?? 0) - this.now()),
    );
  }

  private async session(): Promise<{ server: string; token: string } | null> {
    return this.o.account.session();
  }

  private fail(e: unknown, quiet: boolean): void {
    if (quiet && e instanceof AccountApiError && e.status === 0) return;
    this.error = e instanceof Error ? e.message : 'Backup failed.';
  }

  private async own(): Promise<SongEntry[]> {
    return (await this.o.library.list()).filter((e) => e.source === 'imported');
  }

  private static bytes(data: string | Uint8Array): Uint8Array {
    return typeof data === 'string' ? new TextEncoder().encode(data) : data;
  }

  /** Back up every changed song now. `quiet`: a background run shows no offline error. */
  async backupNow(quiet = false): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.exclusive(() => this.run(quiet)).finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        this.schedule(1000);
      }
    });
    return this.running;
  }

  private async run(quiet: boolean): Promise<void> {
    try {
      await this.loaded();
    } catch {
      return; // The choice could not be read: send nothing.
    }
    const sess = await this.session();
    const s = this.state();
    if (!sess || !s || !this.available || !this.sending()) return;
    const api = this.api(sess.server);
    this.busy = true;
    if (!quiet) this.error = this.notice = '';
    let added = 0;
    try {
      const remote = await api.list(sess.token);
      this.used = remote.used;
      this.quota = remote.quota;
      if (!remote.canWrite) {
        this.error = 'Backing up needs Bands.';
        return;
      }
      const byId = new Map(remote.songs.map((r) => [r.id, r]));
      const local = await this.own();
      await this.link(s, remote.songs, local);
      let sent = false;
      for (const entry of local) {
        if (this.out.has(entry.id)) continue;
        const read = await this.o.library.read(entry.id);
        if (!read) continue;
        const bytes = CloudBackup.bytes(read.data);
        const hash = await hashBytes(bytes);
        const m = s.map[entry.id];
        const r = m ? byId.get(m.remote) : undefined;
        // Unchanged here since the last backup: nothing to send (a newer copy from another
        // device comes in with Restore).
        if (m && r && !r.deleted && m.hash === hash && m.title === entry.title) continue;
        const body = {
          title: entry.title,
          artist: entry.artist,
          format: entry.format,
          fileName: entry.fileName ?? `song.${entry.format}`,
          data: toBase64(bytes),
        };
        // Turned off meanwhile: stop before sending more.
        if (!this.sending()) return;
        sent = true;
        try {
          const put = await api.put(sess.token, m?.remote ?? remoteId(), { ...body, base: m?.hash ?? null });
          s.map[entry.id] = { remote: put.id, hash: put.hash, title: entry.title };
        } catch (e) {
          if (!(e instanceof BackupConflict) || !m) throw e;
          // Changed here and on another device: keep both. Theirs comes in as its own song;
          // ours goes up as a new backed-up song.
          added += await this.bringIn(api, sess.token, m.remote, ' (other device)');
          // Should the next call be refused, a later run must not bring theirs in a second time.
          delete s.map[entry.id];
          this.persist();
          const put = await api.put(sess.token, remoteId(), { ...body, base: null });
          s.map[entry.id] = { remote: put.id, hash: put.hash, title: entry.title };
        }
        this.persist();
      }
      // Songs deleted here: delete them from the backup too (restorable there for 30 days).
      // Not when many or all are gone at once: that is cleared storage, not deleting. Those copies
      // are marked, so that they aren't taken for a few deletions once the library has grown again.
      const here = new Set((await this.own()).map((e) => e.id));
      if (!this.sending()) return;
      for (const [id, m] of Object.entries(s.map)) if (m.keep && here.has(id)) delete m.keep;
      const counted = Object.keys(s.map).filter((id) => !s.map[id]!.keep);
      const gone = counted.filter((id) => !here.has(id));
      if (here.size > 0 && gone.length <= Math.max(3, counted.length / 2)) {
        for (const id of gone) {
          if (!this.sending()) return;
          sent = true;
          await api.remove(sess.token, s.map[id]!.remote);
          delete s.map[id];
          this.persist();
        }
      } else for (const id of gone) s.map[id]!.keep = true;
      if (here.size > 0 && [...this.out].some((id) => !here.has(id))) {
        this.out = new Set([...this.out].filter((id) => here.has(id)));
        this.saveChoices();
      }
      this.waitUntil = null;
      s.last = this.lastBackup = this.now();
      this.persist();
      if (sent && this.rows) await this.show(await api.list(sess.token));
    } catch (e) {
      if (e instanceof AccountApiError && e.status === 429) {
        // Not a failure: what was sent is noted, and the next run carries on from there.
        const wait = (e.retryAfter ?? 3600) * 1000;
        this.waitUntil = this.now() + wait;
        this.schedule(wait);
      } else this.fail(e, quiet);
    } finally {
      if (added) {
        await this.o.refresh();
        this.notice = `${added} ${added === 1 ? 'song was' : 'songs were'} changed on another device too. Both versions are in your library.`;
      }
      this.busy = false;
    }
  }

  /** Download a backed-up song as a new library song mapped to it. */
  private async bringIn(api: BackupApi, token: string, id: string, suffix = ''): Promise<number> {
    const s = this.state()!;
    const { song, data } = await api.get(token, id);
    const entry = await this.o.library.add(song.fileName, fromBase64(data));
    // Within Song JSON's title limit: a longer one can't be written into the song.
    const title = song.title.slice(0, MAX_TITLE - suffix.length) + suffix;
    if (title !== entry.title || (song.artist ?? undefined) !== entry.artist)
      await this.o.library.rename(entry.id, title, song.artist ?? undefined);
    s.map[entry.id] = { remote: song.id, hash: song.hash, title };
    this.persist();
    return 1;
  }

  /**
   * Songs here that aren't tied to a backed-up one but are the same as one (title and contents): tie
   * them, instead of sending or restoring them a second time. For when the map was lost: another
   * account used this device in between.
   */
  private async link(s: Saved, remote: RemoteSong[], local: SongEntry[]): Promise<void> {
    const taken = new Set(Object.values(s.map).map((m) => m.remote));
    const free = remote.filter((r) => !r.deleted && !taken.has(r.id));
    for (const e of local) {
      if (!free.length) break;
      if (s.map[e.id]) continue;
      const maybe = free.filter((r) => r.title === e.title);
      if (!maybe.length) continue;
      const read = await this.o.library.read(e.id);
      if (!read) continue;
      const hash = await hashBytes(CloudBackup.bytes(read.data));
      const r = maybe.find((x) => x.hash === hash);
      if (!r) continue;
      free.splice(free.indexOf(r), 1);
      s.map[e.id] = { remote: r.id, hash, title: r.title };
      this.persist();
    }
  }

  /** Fill `rows` (and the space used) from the server's list. */
  private async show(remote: BackupList): Promise<void> {
    const s = this.state();
    if (!s) return;
    this.used = remote.used;
    this.quota = remote.quota;
    const local = await this.own();
    const ids = new Set(local.map((e) => e.id));
    const here = new Set(Object.entries(s.map).flatMap(([id, m]) => (ids.has(id) ? [m.remote] : [])));
    const outs = local.filter((e) => this.out.has(e.id));
    const deletedAt = new Map(remote.songs.map((r) => [r.id, r.deleted]));
    const outRemotes = new Set(outs.map((e) => s.map[e.id]?.remote));
    const rows = remote.songs.map((r) => ({ ...r, here: here.has(r.id) }));
    this.rows = {
      backed: rows.filter((r) => !r.deleted),
      deleted: rows.filter((r) => r.deleted && !outRemotes.has(r.id)),
      out: outs
        .map((e) => ({ id: e.id, title: e.title, deleted: deletedAt.get(s.map[e.id]?.remote ?? '') ?? null }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    };
  }

  /**
   * One job from Settings, after whatever is running; then the list is read again. Without a job, only
   * the list is read, and messages from an earlier job or background run stay.
   */
  private act(job?: (api: BackupApi, token: string, s: Saved) => Promise<void>): Promise<boolean> {
    return this.exclusive(async () => {
      this.busy = true;
      if (job) this.error = this.notice = '';
      try {
        await this.loaded();
        const sess = await this.session();
        const s = this.state();
        if (!sess || !s) return false;
        const api = this.api(sess.server);
        if (job) await job(api, sess.token, s);
        this.persist();
        await this.show(await api.list(sess.token));
        return true;
      } catch (e) {
        this.fail(e, !job);
        return false;
      } finally {
        this.busy = false;
      }
    });
  }

  /** Read the list for Settings. Works without a plan and with the backup off. */
  async refreshRows(): Promise<void> {
    await this.act();
  }

  /** Turn the backup off on this device, and delete every copy on the server if asked. */
  async turnOff(deleteCopies: boolean): Promise<void> {
    await this.loaded();
    this.on = false;
    this.stop();
    this.dismissTold();
    this.saveChoices();
    this.error = this.notice = '';
    // A run that was sending stops after the song it is on. The map stays: turned on again, the
    // same copies are used instead of new ones made.
    if (!deleteCopies) return;
    let deleted = false;
    await this.act(async (api, token) => {
      await api.removeAll(token);
      deleted = true;
    });
    if (deleted) {
      this.error = '';
      this.notice = `All copies are deleted from the backup. You can restore them for ${DELETED_KEEP_DAYS} days.`;
    } else this.error = `Backup is off, but the copies could not be deleted. ${this.error}`.trim();
  }

  /**
   * Turn the backup on again. Songs deleted here while it was off keep their copies, and changes
   * made here and elsewhere meanwhile go through the usual conflict rule. A device that never
   * backed up is treated as a new one: it restores first.
   */
  async turnOn(): Promise<void> {
    await this.loaded();
    const s = this.state();
    if (this.on || !s) return;
    await this.exclusive(async () => {
      const here = new Set((await this.own()).map((e) => e.id));
      for (const [id, m] of Object.entries(s.map)) if (!here.has(id)) m.keep = true;
      this.persist();
      this.on = true;
      this.dismissTold();
      this.saveChoices();
    });
    if (s.last === null && this.available) await this.restore(true);
    await this.backupNow();
  }

  /** Bring one backed-up (or deleted, still kept) song into the library. */
  async restoreOne(id: string): Promise<void> {
    let notice = '';
    await this.act(async (api, token, s) => {
      const { songs } = await api.list(token);
      const r = songs.find((x) => x.id === id);
      if (!r) throw new Error('This song is no longer in the backup.');
      const local = await this.own();
      await this.link(s, songs, local);
      const ids = new Set(local.map((e) => e.id));
      let suffix = '';
      for (const [localId, m] of Object.entries(s.map)) {
        if (m.remote !== id) continue;
        if (ids.has(localId)) {
          const read = await this.o.library.read(localId);
          if (read && (await hashBytes(CloudBackup.bytes(read.data))) === r.hash) {
            notice = `“${r.title}” is already on this device, unchanged.`;
            return;
          }
          // Ours changed since: theirs comes in beside it, and ours is backed up as a new song.
          suffix = ' (from backup)';
        }
        delete s.map[localId];
      }
      await this.bringIn(api, token, id, suffix);
      await this.o.refresh();
      notice = `Restored “${r.title}”.`;
    });
    if (!this.error) this.notice = notice;
  }

  /** Delete one copy. If its song is on this device, the song stays here and out of the backup. */
  async deleteOne(id: string): Promise<void> {
    const done = await this.act(async (api, token, s) => {
      const ids = new Set((await this.own()).map((e) => e.id));
      await api.remove(token, id);
      for (const [localId, m] of Object.entries(s.map)) {
        if (m.remote !== id) continue;
        if (ids.has(localId)) this.out.add(localId);
        else delete s.map[localId];
      }
      this.saveChoices();
    });
    if (done) this.notice = `Deleted from the backup. You can restore it for ${DELETED_KEEP_DAYS} days.`;
  }

  /** Back a song up again that was kept out of the backup. */
  async includeAgain(localId: string): Promise<void> {
    await this.loaded();
    this.out.delete(localId);
    this.saveChoices();
    await this.backupNow();
    if (!this.error) await this.refreshRows();
  }

  /**
   * Bring backed-up songs that are not on this device into the library. A song changed both
   * here and in the backup comes in as a second copy. `auto`: the first run on a new device.
   */
  restore(auto = false): Promise<void> {
    return this.exclusive(() => this.restoreAll(auto));
  }

  private async restoreAll(auto: boolean): Promise<void> {
    await this.loaded();
    const sess = await this.session();
    const s = this.state();
    if (!sess || !s) return;
    const api = this.api(sess.server);
    this.busy = true;
    this.error = this.notice = '';
    try {
      const remote = await api.list(sess.token);
      this.used = remote.used;
      this.quota = remote.quota;
      const entries = await this.own();
      await this.link(s, remote.songs, entries);
      const local = new Set(entries.map((e) => e.id));
      // Entries for songs no longer here (deleted, or storage cleared) can be restored again.
      for (const id of Object.keys(s.map)) if (!local.has(id)) delete s.map[id];
      const mapped = new Map(Object.entries(s.map).map(([localId, m]) => [m.remote, { localId, ...m }]));
      let n = 0;
      for (const r of remote.songs) {
        if (r.deleted) continue;
        const m = mapped.get(r.id);
        if (!m) n += await this.bringIn(api, sess.token, r.id);
        else if (m.hash !== r.hash) {
          // Ours is backed up as a new song on the next backup; theirs comes in beside it.
          delete s.map[m.localId];
          n += await this.bringIn(api, sess.token, r.id, ' (from backup)');
        }
      }
      this.persist();
      if (n) await this.o.refresh();
      if (this.rows) await this.show(remote);
      if (n || !auto)
        this.notice = n ? `Restored ${n} ${n === 1 ? 'song' : 'songs'} from your backup.` : 'Everything in your backup is already here.';
    } catch (e) {
      this.fail(e, auto);
    } finally {
      this.busy = false;
    }
  }
}
