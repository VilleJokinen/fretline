/**
 * Every song's shape (parts, key, tempo, length) for the song list, kept in the store under
 * `songSummaries` (docs/09#song-summaries). A summary is shown only while the file it was made from
 * is still the one in the library, by the file's `stamp`. Missing ones are made one at a time while
 * the app is idle, by summary.ts, which loads when the first one is needed.
 */
import type { Song, SongSummary } from '@fretline/song-core';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { loadable } from '../platform/chunks.ts';
import { SUMMARIES_KEY, type KeyValueStore } from '../settings/settings.ts';
import type { SongEntry } from './library.ts';

/** Raise it when a summary's fields or the way they are worked out change: older ones are then made again. */
const VERSION = 1;
/** Written to the store at most this often. */
const SAVE_MS = 3000;
/** How long the user must have left the page alone: a song may take longer than a frame. */
const QUIET_MS = 300;
/** With the Highway or the Fretboard open every frame is taken, and the browser would never call the app idle. */
const IDLE_TIMEOUT_MS = 250;

/** The stamp of the file it was made from, and the summary: null when that file has none (it is damaged, or plays nothing). */
type Kept = [stamp: string, summary: SongSummary | null];

export interface SongAtHand {
  song: Song;
  /** The stamp of its file. Of a file just written it takes a moment to get; undefined when the file is another version already. */
  stamp: string | Promise<string | undefined>;
}

interface Job {
  id: string;
  /** The song itself, when the app has it at hand; else the file is read. */
  have?: SongAtHand;
  /** The stamp a listing gave while that of `have` wasn't known yet. */
  listed?: string;
  /** The song changed while this was on its way. */
  stale?: boolean;
}

export interface SummaryHost {
  /** The song's file as it is now, with its entry; null when there is none (a shared song without an offline copy). */
  read(entry: SongEntry): Promise<{ entry: SongEntry; data: string | Uint8Array } | null>;
  /** Music plays or a take is recorded. Reactive. */
  busy(): boolean;
  /** The score is being drawn: that goes first. */
  drawing(): boolean;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

const isPart = (p: unknown) =>
  isObj(p) && typeof p.name === 'string' && isNum(p.share) && p.share >= 0 && p.share <= 1 && isNum(p.repeats) && p.repeats >= 1;

function isSummary(x: unknown): x is SongSummary {
  return (
    isObj(x) &&
    Array.isArray(x.parts) &&
    x.parts.every((p) => isPart(p)) &&
    (x.key === null || typeof x.key === 'string') &&
    Array.isArray(x.meter) &&
    x.meter.length === 2 &&
    [x.tempo, x.bars, x.lengthMs, ...(x.meter as unknown[])].every(isNum)
  );
}

/** The summaries in the store. What is damaged, or from another version of the app, is left out. */
export function parseSummaries(stored: unknown): Map<string, Kept> {
  if (!isObj(stored) || stored.v !== VERSION || !isObj(stored.songs)) return new Map();
  return new Map(
    Object.entries(stored.songs).filter(
      (e): e is [string, Kept] =>
        Array.isArray(e[1]) && typeof e[1][0] === 'string' && e[1][0] !== '' && (e[1][1] === null || isSummary(e[1][1])),
    ),
  );
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** WebKit (macOS, Linux) has no requestIdleCallback. */
const idle = () =>
  new Promise<void>((done) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(() => done(), { timeout: IDLE_TIMEOUT_MS }) : setTimeout(done, 50),
  );

export class SongSummaries {
  /** Only summaries of the songs as they are now. Reading one is reactive for that song. */
  private readonly shown = new SvelteMap<string, SongSummary>();
  private kept = new Map<string, Kept>();
  /** The library's entries as last listed. */
  private entries = new Map<string, SongEntry>();
  /** Songs to do: those that changed first, then the rest in the library's order. */
  private readonly first = new Map<string, Job>();
  private readonly rest = new Map<string, Job>();
  private now: Job | null = null;
  /** Counts the times all summaries were made that could be. A list sorted by them goes by this, so that no row moves with each one. */
  settled = $state(0);
  private started = false;
  private running = false;
  private readonly unsaved = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private touchedAt = -Infinity;

  constructor(
    private readonly store: KeyValueStore,
    private readonly host: SummaryHost,
    private readonly saveMs = SAVE_MS,
  ) {}

  /** The song's shape, or null while it isn't known (a new song, a song just changed, a file without one). */
  of(id: string): SongSummary | null {
    return this.shown.get(id) ?? null;
  }

  /** Read what is stored. Before the first `listed`, so that a list shows it from its first paint. */
  async load(): Promise<void> {
    await this.store.load?.(SUMMARIES_KEY).catch((e) => console.warn('no stored summaries', e));
    this.kept = parseSummaries(this.store.get(SUMMARIES_KEY));
  }

  /** Startup is over: from here on missing summaries are made. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const touched = () => (this.touchedAt = performance.now());
    for (const type of ['wheel', 'scroll', 'touchmove', 'pointerdown', 'keydown'])
      window.addEventListener(type, touched, { passive: true, capture: true });
    $effect.root(() => {
      $effect(() => {
        if (this.host.busy()) this.hideWaiting();
        else {
          void this.run();
          if (this.unsaved.size) this.saveSoon();
        }
      });
    });
  }

  /** The library was read: `all` is every song in it, with the stamps of their files. */
  listed(all: readonly SongEntry[]): void {
    const queue = this.entries.size ? this.first : this.rest;
    this.entries = new Map(all.map((e) => [e.id, e]));
    for (const { id, stamp } of all) {
      // On its way already, from this very version of the song.
      const job = this.first.get(id) ?? (this.now?.id === id && !this.now.stale ? this.now : undefined);
      if (job?.have && typeof job.have.stamp !== 'string') {
        job.listed = stamp;
        continue;
      }
      if (stamp && job?.have?.stamp === stamp) continue;
      const kept = this.kept.get(id);
      if (stamp && kept?.[0] === stamp) this.show(id, kept[1]);
      else {
        this.shown.delete(id);
        if (this.now?.id === id) this.now.stale = true;
        if (this.first.has(id)) this.first.set(id, { id });
        else if (!this.rest.has(id)) queue.set(id, { id });
      }
    }
    for (const id of [...this.kept.keys(), ...this.shown.keys(), ...this.first.keys(), ...this.rest.keys()])
      if (!this.entries.has(id)) this.forget(id);
    void this.run();
  }

  /** The app has a library song at hand with its stamp (it was just opened): use it if the summary is missing. */
  opened({ id, stamp }: SongEntry, song?: Song): void {
    if (stamp && this.kept.get(id)?.[0] !== stamp) this.changed(id, song && { song, stamp });
  }

  /**
   * The song changed. Its old summary goes at once, except when the new song comes along (`have`):
   * then the new one is a moment away and takes the old one's place, unless music plays meanwhile.
   */
  changed(id: string, have?: SongAtHand): void {
    if (this.now?.id === id) this.now.stale = true;
    this.rest.delete(id);
    this.first.set(id, { id, have });
    if (this.kept.delete(id)) this.saveSoon(id);
    if (!have || this.host.busy()) this.shown.delete(id);
    void this.run();
  }

  private forget(id: string): void {
    if (this.now?.id === id) this.now.stale = true;
    this.first.delete(id);
    this.rest.delete(id);
    this.shown.delete(id);
    if (this.kept.delete(id)) this.saveSoon(id);
  }

  private show(id: string, summary: SongSummary | null): void {
    if (!summary) this.shown.delete(id);
    else if (this.shown.get(id) !== summary) this.shown.set(id, summary);
  }

  /** What waits may wait for long: nothing old stays on show till then. */
  private hideWaiting(): void {
    for (const id of [...this.first.keys(), ...(this.now ? [this.now.id] : [])]) this.shown.delete(id);
  }

  /** The next moment between two frames, for work shorter than one. False when music plays. */
  private async pause(): Promise<boolean> {
    if (this.host.busy()) return false;
    await idle();
    return !this.host.busy();
  }

  private atHand(): Job | undefined {
    return [...this.first.values()].find((j) => j.have);
  }

  /** Waits until the app has nothing to do. False when music started meanwhile, or a song at hand came in, which goes first. */
  private readonly quiet = async (): Promise<boolean> => {
    for (;;) {
      if (this.host.busy() || this.atHand()) return false;
      await idle();
      const wait = QUIET_MS - (performance.now() - this.touchedAt);
      if (wait > 0) await sleep(wait);
      else if (this.host.drawing()) await sleep(QUIET_MS);
      else return !this.host.busy();
    }
  };

  private async run(): Promise<void> {
    if (this.running || !this.started) return;
    this.running = true;
    const worked = this.first.size + this.rest.size > 0;
    try {
      while (this.first.size || this.rest.size) {
        // A song at hand takes about a millisecond: it needn't wait for the user to stop typing.
        if (!(await (this.atHand() ? this.pause() : this.quiet()))) {
          if (this.host.busy()) break;
          continue;
        }
        const queue = this.first.size ? this.first : this.rest;
        const job = this.atHand() ?? [...queue.values()][0];
        if (!job) continue;
        queue.delete(job.id);
        this.now = job;
        const made = await this.make(job);
        this.now = null;
        // Changed or gone meanwhile: a new job is waiting, or none is needed.
        if (job.stale) continue;
        // Listed meanwhile with another stamp: another program was there too, so the file decides.
        if (made && job.listed && job.listed !== made[0]) this.changed(job.id);
        else if (made) this.keep(job.id, made);
        else if (made === undefined) queue.set(job.id, job);
        else this.shown.delete(job.id);
        // A song being edited by the band changes many times a second.
        if (job.have) await sleep(QUIET_MS);
      }
    } catch (e) {
      // The part of the app that does this didn't load (offline): the next change or listing tries again.
      if (this.now && !this.now.stale) this.first.set(this.now.id, this.now);
      this.now = null;
      this.hideWaiting();
      console.warn('song summaries are put off', e);
    } finally {
      this.running = false;
      // Not read here: `start` runs this in an effect.
      if (!this.first.size && !this.rest.size) untrack(() => (worked || !this.settled) && this.settled++);
    }
  }

  /** Null: there is nothing to make it from now. Undefined: it has to wait. */
  private async make(job: Job): Promise<Kept | null | undefined> {
    const { summaryOfSong, summaryOfFile } = await loadable(() => import('./summary.ts'));
    if (job.have) {
      const stamp = await job.have.stamp;
      if (this.host.busy()) return undefined;
      if (stamp) return [stamp, summaryOfSong(job.have.song)];
      job.have = undefined;
      this.shown.delete(job.id);
    }
    if (this.host.busy()) return undefined;
    const entry = this.entries.get(job.id);
    const file = entry && (await this.host.read(entry).catch((e) => void console.warn('no summary: the song can’t be read', e)));
    if (!file?.entry.stamp) return null;
    if (!(await this.quiet())) return undefined;
    const summary = await summaryOfFile(file.entry.format, file.data, this.quiet);
    return summary === undefined ? undefined : [file.entry.stamp, summary];
  }

  private keep(id: string, kept: Kept): void {
    this.kept.set(id, kept);
    this.show(id, kept[1]);
    this.saveSoon(id);
  }

  private saveSoon(id?: string): void {
    if (id) this.unsaved.add(id);
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      void this.quiet().then((ok) => ok && this.save());
    }, this.saveMs);
  }

  /** Only the songs that changed here are written over what is there: another tab may have added its own. */
  private save(): void {
    const songs = parseSummaries(this.store.get(SUMMARIES_KEY));
    for (const id of this.unsaved) {
      const kept = this.kept.get(id);
      if (kept) songs.set(id, kept);
      else songs.delete(id);
    }
    this.unsaved.clear();
    this.store.set(SUMMARIES_KEY, { v: VERSION, songs: Object.fromEntries(songs) });
  }
}
