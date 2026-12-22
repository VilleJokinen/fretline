/**
 * Library backups for the browser build (docs/32-browser-version.md): one file holding every song the
 * user has, each as a song bundle (`.fretline`, see bundle.ts) with its takes and backing tracks.
 * A zip holding
 *
 *   backup.json              { format: "fretline.backup", version: 1, exportedAt, songs: [...] }
 *   songs/<n> <title>.fretline   one song bundle per song, stored as is
 *
 * Restoring imports each bundle like a shared song, so every check bundle.ts makes applies.
 * Also here: when to remind the user to back up, and the storage numbers shown in Settings.
 */
import { BUNDLE_EXT, bundleFileName, LIMITS } from './bundle.ts';
import { readZip, writeZip, type ByteSource, type ZipInput } from './zip.ts';
import { PRODUCT_NAME } from '../product.ts';

export const BACKUP_EXT = '.fretline-backup';
export const BACKUP_FORMAT = 'fretline.backup';
export const BACKUP_VERSION = 1;
/** Songs in one backup; far above any real library, it bounds what a hostile file can ask for. */
export const MAX_BACKUP_SONGS = 5000;

export const isBackupName = (name: string) => name.toLowerCase().endsWith(BACKUP_EXT);

export interface BackupSong {
  title: string;
  /** The song bundle's bytes. */
  bytes: Uint8Array;
  takes: number;
  backing: number;
}

export interface BackupListing {
  /** Where the song bundle is inside the backup. */
  file: string;
  title: string;
  takes: number;
  backing: number;
}

/** `Fretline backup 2026-12-21.fretline-backup` (local date). */
export function backupFileName(now = new Date()): string {
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `${PRODUCT_NAME} backup ${d}${BACKUP_EXT}`;
}

/** Build a backup in memory. Throws past 4 GB (the zip writer has no zip64). */
export function buildBackup(songs: BackupSong[], now = new Date()): Uint8Array {
  if (songs.length > MAX_BACKUP_SONGS) throw new Error(`a backup holds at most ${MAX_BACKUP_SONGS} songs`);
  const width = String(songs.length).length;
  const listed: BackupListing[] = songs.map((s, i) => ({
    file: `songs/${String(i + 1).padStart(width, '0')} ${bundleFileName(s.title)}`,
    title: s.title,
    takes: s.takes,
    backing: s.backing,
  }));
  const manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), songs: listed };
  const entries: ZipInput[] = [
    { name: 'backup.json', data: new TextEncoder().encode(JSON.stringify(manifest, null, 2) + '\n') },
    ...songs.map((s, i) => ({ name: listed[i]!.file, data: s.bytes })),
  ];
  return writeZip(entries, now);
}

export interface OpenedBackup {
  exportedAt: string | null;
  songs: (BackupListing & { read(): Promise<Uint8Array> })[];
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Check a backup and list its songs; each song bundle is read only when its `read` is called.
 * Only `songs/<name>.fretline` entries are ever read. Throws an Error with a message for the user.
 */
export async function openBackup(input: Uint8Array | ByteSource): Promise<OpenedBackup> {
  const entries = await readZip(input, MAX_BACKUP_SONGS + 1);
  const byName = new Map(entries.map((e) => [e.name, e]));
  if (byName.size !== entries.length) throw new Error('the backup has duplicate files');
  const manifestEntry = byName.get('backup.json');
  if (!manifestEntry) throw new Error(`not a ${PRODUCT_NAME} backup (backup.json is missing)`);
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(await manifestEntry.read(16 * 1024 * 1024)));
  } catch (e) {
    throw new Error(e instanceof SyntaxError ? 'backup.json is not valid JSON' : (e as Error).message, { cause: e });
  }
  if (!isObj(manifest) || manifest.format !== BACKUP_FORMAT) throw new Error(`not a ${PRODUCT_NAME} backup`);
  if (typeof manifest.version !== 'number' || manifest.version > BACKUP_VERSION)
    throw new Error(`the backup was made by a newer ${PRODUCT_NAME}; update the app to restore it`);
  const listed = Array.isArray(manifest.songs) ? manifest.songs.filter(isObj) : [];
  const meta = new Map(listed.filter((s) => typeof s.file === 'string').map((s) => [s.file as string, s]));
  const count = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : 0);
  const songs = entries
    .filter((e) => /^songs\/[^/\\]+$/.test(e.name) && e.name.toLowerCase().endsWith(BUNDLE_EXT) && !e.name.includes('\0'))
    .map((e) => {
      const m = meta.get(e.name) ?? {};
      const fallback = e.name.slice('songs/'.length, -BUNDLE_EXT.length).replace(/^\d+ /, '');
      return {
        file: e.name,
        title: typeof m.title === 'string' && m.title.trim() ? m.title.trim().slice(0, 120) : fallback,
        takes: count(m.takes),
        backing: count(m.backing),
        read: () => e.read(LIMITS.bundle),
      };
    });
  if (!songs.length) throw new Error('the backup has no songs');
  return { exportedAt: typeof manifest.exportedAt === 'string' ? manifest.exportedAt : null, songs };
}

// ── Reminders ────────────────────────────────────────────────────────────

/** Kept in the settings store under `backup`. Times are ms since the epoch. */
export interface BackupState {
  lastBackupAt?: number;
  /** First change to the user's songs since the last backup; unset when everything is backed up. */
  changedSince?: number;
  /** When the last reminder was shown. */
  remindedAt?: number;
  /** The one-time "clearing browser data deletes your songs" warning was shown. */
  warned?: boolean;
}

const DAY = 86_400_000;
/** Remind once songs have gone this long without a backup... */
export const REMIND_AFTER_DAYS = 14;
/** ...and not again for this long after a reminder, whatever happens. */
export const REMIND_EVERY_DAYS = 14;

export function parseBackupState(v: unknown): BackupState {
  if (!isObj(v)) return {};
  const t = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined);
  const out: BackupState = {};
  if (t(v.lastBackupAt)) out.lastBackupAt = t(v.lastBackupAt);
  if (t(v.changedSince)) out.changedSince = t(v.changedSince);
  if (t(v.remindedAt)) out.remindedAt = t(v.remindedAt);
  if (v.warned === true) out.warned = true;
  return out;
}

/** A song was added, changed or recorded into. Keeps the first such time. */
export const noteChange = (s: BackupState, now: number): BackupState => (s.changedSince ? s : { ...s, changedSince: now });

export const noteBackup = (s: BackupState, now: number): BackupState => ({ ...s, lastBackupAt: now, changedSince: undefined });

/**
 * Whether to remind now: there are changes no backup has, the oldest is `REMIND_AFTER_DAYS` old,
 * and no reminder was shown in the last `REMIND_EVERY_DAYS`. Nothing to back up, nothing shown.
 */
export function reminderDue(s: BackupState, now: number, ownSongs: number): boolean {
  if (ownSongs === 0 || !s.changedSince) return false;
  if (now - s.changedSince < REMIND_AFTER_DAYS * DAY) return false;
  return !s.remindedAt || now - s.remindedAt >= REMIND_EVERY_DAYS * DAY;
}

/** "never", "today", "yesterday", "5 days ago", "3 weeks ago", or a date. */
export function lastBackupLabel(at: number | undefined, now = Date.now()): string {
  if (!at) return 'never';
  const days = Math.floor((now - at) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── Storage status ──────────────────────────────────────────────────────

export interface StorageStatus {
  /** Whether `navigator.storage` exists at all. */
  supported: boolean;
  /** The browser promised not to clear the site's data on its own (it still goes if the user clears it). */
  persisted: boolean;
  usage?: number;
  quota?: number;
}

type StorageLike = Partial<Pick<StorageManager, 'persisted' | 'persist' | 'estimate'>>;

export async function storageStatus(storage: StorageLike | undefined = globalThis.navigator?.storage): Promise<StorageStatus> {
  if (!storage?.persisted) return { supported: false, persisted: false };
  const persisted = await storage.persisted().catch(() => false);
  const est = await storage.estimate?.().catch(() => undefined);
  return { supported: true, persisted, usage: est?.usage, quota: est?.quota };
}

/** Ask the browser to keep the site's data. Resolves to whether it now does. */
export async function requestPersist(storage: StorageLike | undefined = globalThis.navigator?.storage): Promise<boolean> {
  if (!storage?.persist) return false;
  if (await storage.persisted?.().catch(() => false)) return true;
  return storage.persist().catch(() => false);
}

/**
 * Safari in a normal tab deletes a site's stored data after 7 days of using Safari without visiting
 * the site (WebKit's tracking prevention). A web app added to the Dock or Home Screen is exempt.
 */
export function safariMayPurge(userAgent: string, standalone: boolean): boolean {
  const safari =
    /Safari\//.test(userAgent) && /Version\//.test(userAgent) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Firefox/.test(userAgent);
  return safari && !standalone;
}

/** Running as an installed web app (Dock, Home Screen, an installed Chrome app). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}
