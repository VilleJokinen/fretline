/**
 * Keeping songs safe in the browser build (docs/32-browser-version.md): the browser holds the library, so
 * clearing site data deletes it. This asks for persistent storage, warns once, backs the whole
 * library up to one file, restores it, and reminds the user now and then to back up.
 * Not used in the desktop app, whose library is a folder on disk.
 */
import type { App } from '../app.svelte.ts';
import type { KeyValueStore } from '../settings/settings.ts';
import type { SongEntry } from './library.ts';
import { openBundle } from './bundle.ts';
import {
  backupFileName,
  buildBackup,
  noteBackup,
  noteChange,
  openBackup,
  parseBackupState,
  reminderDue,
  requestPersist,
  storageStatus,
  type BackupSong,
  type BackupState,
  type StorageStatus,
} from './backup.ts';
import { blobSource, bytesSource, crc32 } from './zip.ts';

const KEY = 'backup';

/** Title and song file content: how a restore tells a song the library already has. */
const songKey = (title: string, bytes: Uint8Array) => `${title.trim().toLowerCase()}\0${bytes.length}\0${crc32(bytes)}`;

export class BackupSession {
  state = $state.raw<BackupState>({});
  storage = $state.raw<StorageStatus | null>(null);
  busy = $state<'backup' | 'restore' | null>(null);
  /** "Song 3 of 12" while a backup or restore runs. */
  progress = $state('');
  /** Put takes and backing tracks in the backup (they are most of its size). */
  withAudio = $state(true);
  /**
   * The notice above the library list: `warn` (songs live in this browser only; shown until
   * dismissed or backed up) or `remind` (no backup for a while). Not a toast, so it can't hide or
   * replace other messages.
   */
  notice = $state<'warn' | 'remind' | null>(null);

  constructor(
    private readonly app: App,
    private readonly store: KeyValueStore,
  ) {
    this.state = parseBackupState(store.get(KEY));
  }

  /** The user's own songs: what a backup holds. */
  get ownSongs(): SongEntry[] {
    return this.app.entries.filter((e) => e.source === 'imported');
  }

  private save(next: BackupState): void {
    this.state = next;
    this.store.set(KEY, next);
  }

  async refreshStorage(): Promise<void> {
    this.storage = await storageStatus();
  }

  /** At startup, once the library is listed: the warning until it is dismissed, or a reminder when one is due. */
  async start(now = Date.now()): Promise<void> {
    await this.refreshStorage();
    const own = this.ownSongs.length;
    if (!own) return;
    // Songs from before this existed count as not backed up from today.
    if (!this.state.lastBackupAt && !this.state.changedSince) this.save(noteChange(this.state, now));
    if (!this.state.warned) this.notice = 'warn';
    else if (reminderDue(this.state, now, own)) {
      this.save({ ...this.state, remindedAt: now });
      this.notice = 'remind';
    }
  }

  /** A song was added or changed (App.markOwnWrite). */
  noteChange(now = Date.now()): void {
    if (!this.state.changedSince) this.save(noteChange(this.state, now));
    if (!this.state.warned && this.notice !== 'warn') {
      this.notice = 'warn';
      void this.keep();
    }
  }

  /** Close the library notice. The warning is then never shown again; a reminder comes back when due. */
  dismiss(): void {
    if (this.notice === 'warn') this.save({ ...this.state, warned: true });
    this.notice = null;
  }

  /** Ask the browser to keep the library when it runs short of space. */
  async keep(): Promise<boolean> {
    const ok = await requestPersist();
    await this.refreshStorage();
    return ok;
  }

  /** Download every own song, with its takes and backing tracks unless `withAudio` is off, as one file. */
  async backupAll(): Promise<void> {
    if (this.busy) return;
    const own = this.ownSongs;
    if (!own.length) {
      this.app.notify('There are no songs of your own to back up yet.');
      return;
    }
    if (!this.app.library.saveBundle) return;
    this.busy = 'backup';
    const failed: string[] = [];
    try {
      const songs: BackupSong[] = [];
      const done: SongEntry[] = [];
      for (const [i, entry] of own.entries()) {
        this.progress = `Song ${i + 1} of ${own.length}`;
        try {
          const b = await this.app.backupBundle(entry, this.withAudio);
          songs.push({ title: entry.title, bytes: b.bytes, takes: b.takes, backing: b.backing });
          done.push(entry);
        } catch (e) {
          failed.push(`${entry.title} (${(e as Error).message})`);
        }
      }
      if (!songs.length) throw new Error(failed.join('; '));
      let bytes: Uint8Array;
      let audioLeftOut = false;
      try {
        bytes = buildBackup(songs);
      } catch (e) {
        // Past 4 GB: keep the songs and leave the audio out rather than save nothing.
        if (!this.withAudio) throw e;
        audioLeftOut = true;
        // Drop the big bundles before building the small ones.
        songs.length = 0;
        for (const entry of done) {
          const b = await this.app.backupBundle(entry, false);
          songs.push({ title: entry.title, bytes: b.bytes, takes: 0, backing: 0 });
        }
        bytes = buildBackup(songs);
      }
      const name = await this.app.library.saveBundle(backupFileName(), bytes, null);
      this.save({ ...noteBackup(this.state, Date.now()), warned: true });
      this.notice = null;
      const takes = audioLeftOut ? 0 : songs.reduce((n, s) => n + s.takes, 0);
      const what = `${songs.length === 1 ? '1 song' : `${songs.length} songs`}${takes ? ` and ${takes === 1 ? '1 take' : `${takes} takes`}` : ''}`;
      let msg = `Backed up ${what} to ${name}.`;
      if (audioLeftOut) msg += ' Takes and backing tracks were left out: with them the file would pass 4 GB.';
      if (failed.length) msg += ` Left out: ${failed.join(', ')}.`;
      this.app.notify(msg);
    } catch (e) {
      this.app.notify(`Couldn't back up: ${(e as Error).message}`);
    } finally {
      this.busy = null;
      this.progress = '';
    }
  }

  /** Add the songs of a backup file that the library doesn't already have. */
  async restore(file: Blob): Promise<void> {
    if (this.busy) return;
    this.busy = 'restore';
    const before = this.state.changedSince;
    let added = 0;
    let skipped = 0;
    const failed: string[] = [];
    try {
      const backup = await openBackup(blobSource(file));
      // The same song can be here more than once, with other takes.
      const have = new Map<string, Set<string>[]>();
      const note = (key: string, audio: Iterable<string>) => have.set(key, [...(have.get(key) ?? []), new Set(audio)]);
      for (const e of this.ownSongs) {
        const r = await this.app.library.read(e.id).catch(() => null);
        if (!r) continue;
        const bytes = typeof r.data === 'string' ? new TextEncoder().encode(r.data) : r.data;
        note(songKey(e.title, bytes), await this.app.audioFiles(e.id));
      }
      for (const [i, s] of backup.songs.entries()) {
        this.progress = `Song ${i + 1} of ${backup.songs.length}`;
        try {
          const bytes = await s.read();
          const opened = await openBundle(bytesSource(bytes));
          const key = songKey(opened.song.title, opened.song.bytes);
          // Its takes and backing tracks too: a copy without them must not cost the user theirs.
          const audio = [...opened.files, ...(opened.backing?.clips.map((c) => c.file) ?? [])];
          if (have.get(key)?.some((files) => audio.every((f) => files.has(f)))) {
            skipped++;
            continue;
          }
          await this.app.restoreBundle(bytes);
          note(key, audio);
          added++;
        } catch (e) {
          failed.push(`${s.title} (${(e as Error).message})`);
        }
      }
      await this.app.refreshLibrary();
      // Restored songs are as safe as the file they came from.
      this.save({ ...this.state, changedSince: before });
      const parts = [`Restored ${added === 1 ? '1 song' : `${added} songs`}`];
      if (skipped) parts.push(`${skipped} already in the library`);
      let msg = parts.join(', ') + '.';
      if (failed.length) msg += ` Couldn't restore: ${failed.join(', ')}.`;
      this.app.notify(msg);
    } catch (e) {
      const why = (e as Error).message;
      // What the zip reader says of a file that is something else, or cut short.
      this.app.notify(`Couldn't restore the backup: ${why === 'not a zip file' ? 'this file is not a backup, or it is damaged' : why}`);
    } finally {
      this.busy = null;
      this.progress = '';
      void this.refreshStorage();
    }
  }
}
