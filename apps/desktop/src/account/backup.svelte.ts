// Cloud backup of your own songs (Pro or Bands, signed in). Songs are backed up a few seconds
// after they change, and restored on a new device or after the browser's storage was cleared.
// Only library songs you added or wrote are backed up: not the built-in examples, not shared songs
// (those live on the server already). Take recordings are not backed up by the app yet.
//
// Conflicts keep both: every backed-up song remembers the hash it last matched on the server. If
// the server's copy changed since (another device), the server refuses the write, the other
// device's version is added here as a separate song, and this one is backed up as a new song.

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
    const json = (await res.json().catch(() => ({}))) as { error?: string; hash?: string };
    if (res.status === 409 && typeof json.hash === 'string') throw new BackupConflict(json.hash);
    if (!res.ok) throw new AccountApiError(json.error ?? `The server said ${res.status}.`, res.status);
    return json as T;
  }
  return {
    list: (t) => call('GET', '', t),
    put: async (t, id, song) => (await call<{ song: RemoteSong }>('PUT', `/songs/${encodeURIComponent(id)}`, t, song)).song,
    get: (t, id) => call('GET', `/songs/${encodeURIComponent(id)}`, t),
    remove: async (t, id) => {
      await call('DELETE', `/songs/${encodeURIComponent(id)}`, t);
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

/** Per account: local song id → the backed-up song and the hash both last had. */
interface Saved {
  account: string;
  map: Record<string, { remote: string; hash: string; title: string }>;
  last: number | null;
}

const KEY = 'cloudBackup';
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

  /** Signed in with Pro, or Bands within its grace period. */
  get available(): boolean {
    const a = this.o.account;
    if (a.status !== 'signedIn') return false;
    const until = a.bandsUntil;
    return a.pro || (until !== null && until + GRACE_MS > this.now());
  }

  private accountId(): string | null {
    return this.o.account.cert?.sub ?? null;
  }

  private state(): Saved | null {
    const id = this.accountId();
    if (!id) return null;
    if (this.saved?.account !== id) {
      const v = this.o.store.get(KEY) as Saved | null | undefined;
      this.saved = v && v.account === id && v.map && typeof v.map === 'object' ? v : { account: id, map: {}, last: null };
      this.lastBackup = this.saved.last;
    }
    return this.saved;
  }

  private persist(): void {
    if (this.saved) this.o.store.set(KEY, this.saved);
  }

  /** At start and after sign-in: restore if this device has never backed up, then back up. */
  async load(): Promise<void> {
    await this.o.store.load?.(KEY);
    const s = this.state();
    if (!s || !this.available) return;
    if (Object.keys(s.map).length === 0) await this.restore(true);
    this.schedule(1000);
  }

  /** Back up a little later (songs change in bursts while editing). */
  schedule(delay = DELAY_MS): void {
    if (!this.available) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.backupNow(true);
    }, delay);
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
    this.running = this.run(quiet).finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        this.schedule(1000);
      }
    });
    return this.running;
  }

  private async run(quiet: boolean): Promise<void> {
    const sess = await this.session();
    const s = this.state();
    if (!sess || !s || !this.available) return;
    const api = this.api(sess.server);
    this.busy = true;
    if (!quiet) this.error = this.notice = '';
    try {
      const remote = await api.list(sess.token);
      this.used = remote.used;
      this.quota = remote.quota;
      if (!remote.canWrite) {
        this.error = 'Backup needs Pro or Bands.';
        return;
      }
      const byId = new Map(remote.songs.map((r) => [r.id, r]));
      const local = await this.own();
      let added = 0;
      for (const entry of local) {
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
        try {
          const put = await api.put(sess.token, m?.remote ?? remoteId(), { ...body, base: m?.hash ?? null });
          s.map[entry.id] = { remote: put.id, hash: put.hash, title: entry.title };
        } catch (e) {
          if (!(e instanceof BackupConflict) || !m) throw e;
          // Changed here and on another device: keep both. Theirs comes in as its own song;
          // ours goes up as a new backed-up song.
          added += await this.bringIn(api, sess.token, m.remote, ' (other device)');
          const put = await api.put(sess.token, remoteId(), { ...body, base: null });
          s.map[entry.id] = { remote: put.id, hash: put.hash, title: entry.title };
        }
        this.persist();
      }
      // Songs deleted here: delete them from the backup too (restorable there for 30 days).
      // Not when every song is gone at once: that is cleared storage, not deleting.
      const here = new Set((await this.own()).map((e) => e.id));
      const gone = Object.keys(s.map).filter((id) => !here.has(id));
      if (gone.length && here.size > 0 && gone.length <= Math.max(3, Object.keys(s.map).length / 2)) {
        for (const id of gone) {
          await api.remove(sess.token, s.map[id]!.remote);
          delete s.map[id];
        }
      }
      s.last = this.lastBackup = this.now();
      this.persist();
      if (added) {
        await this.o.refresh();
        this.notice = `${added} ${added === 1 ? 'song was' : 'songs were'} changed on another device too. Both versions are in your library.`;
      }
    } catch (e) {
      this.fail(e, quiet);
    } finally {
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
   * Bring backed-up songs that are not on this device into the library. A song changed both
   * here and in the backup comes in as a second copy. `auto`: the first run on a new device.
   */
  async restore(auto = false): Promise<void> {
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
      const local = new Set((await this.own()).map((e) => e.id));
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
      if (n || !auto)
        this.notice = n ? `Restored ${n} ${n === 1 ? 'song' : 'songs'} from your backup.` : 'Everything in your backup is already here.';
    } catch (e) {
      this.fail(e, auto);
    } finally {
      this.busy = false;
    }
  }
}
