/**
 * Song library. In the browser build the library is the bundled fixtures plus
 * files imported by the user (kept in IndexedDB). The Tauri build replaces the
 * `LibraryBackend` with one that reads `<data dir>/library/` and watches it.
 */
import { toAlphaTex, validate, type Diagnostic, type Song } from '@fretline/song-core';
import { PRODUCT_NAME } from '../product.ts';
import type { LibrarySort } from '../settings/settings.ts';

export type SongFormat = 'json' | 'atex' | 'gp' | 'musicxml';
export type Author = 'claude' | 'user' | 'import';

export interface SongEntry {
  id: string;
  title: string;
  artist?: string;
  tags: string[];
  author: Author;
  format: SongFormat;
  /** shared: a shared song (docs/22), kept outside the library and edited live. */
  source: 'builtin' | 'imported' | 'shared';
  addedAt: number;
  difficulty?: number;
  /** Someone other than the author changed it (meta.editedBy), e.g. you edited a Claude song. */
  edited?: boolean;
  /**
   * Changes whenever the song's file does: its revision, size and date, as far as they are known. Missing
   * for a shared song without an offline copy. The entries on show may be older than their file, so only
   * library/summaries.svelte.ts goes by it.
   */
  stamp?: string;
  /** Stored file name (song.json, source.gp5, or the imported name in the browser build). */
  fileName?: string;
}

export interface Revision {
  revision: number;
  updatedAt?: string;
  updatedBy?: 'claude' | 'user';
  current: boolean;
}

export type LoadedSource =
  | { kind: 'tex'; tex: string; song?: Song; diagnostics: Diagnostic[] }
  | { kind: 'bytes'; bytes: Uint8Array }
  | { kind: 'invalid'; diagnostics: Diagnostic[] };

export interface LibraryBackend {
  list(): Promise<SongEntry[]>;
  read(id: string): Promise<{ entry: SongEntry; data: string | Uint8Array } | null>;
  add(name: string, data: Uint8Array): Promise<SongEntry>;
  /** Move to the trash. Resolves to a function that undoes it, when it can be undone. */
  remove(id: string): Promise<(() => Promise<void>) | undefined>;
  rename(id: string, title: string, artist?: string): Promise<void>;
  /**
   * Store a track's sound in a Song JSON song (`tracks[track].instrument`), as a new revision.
   * Missing where songs can't be rewritten; the app then keeps the choice in view state.
   */
  setInstrument?(id: string, track: number, instrument: string): Promise<void>;
  /**
   * Save a Song JSON song from the tab editor as a new revision and resolve to that revision.
   * Rejects with an error whose message starts with `E_CONFLICT` when the stored song is no
   * longer at `baseRevision`. `squash` is true for the second and later saves of one edit
   * session: those don't add a history entry (history keeps 20, docs/09).
   */
  /** Show the song's file in the file manager (desktop only). */
  reveal?(id: string): Promise<void>;
  saveSong?(id: string, json: string, baseRevision: number, squash: boolean): Promise<number>;
  /** `SongEntry.stamp` of the song as it is stored now; for Song JSON it starts with `<revision>:`. */
  stamp?(id: string): Promise<string | undefined>;
  /** A Song JSON song's revisions, newest first (the current file, then history/). Missing without history. */
  history?(id: string): Promise<Revision[]>;
  /** The text of an earlier revision from history/. */
  readRevision?(id: string, revision: number): Promise<string>;
  /** Songs changed on disk outside the app; `'*'` means rescan everything. */
  onChange?(fn: (ids: string[]) => void): void;
  /**
   * Save a song bundle (`.fretline`) where the user gets it: the export folder (`folder`, null =
   * the default) in the desktop app, a download in the browser. Resolves to where it went.
   */
  saveBundle?(fileName: string, bytes: Uint8Array, folder: string | null): Promise<string>;
  /**
   * Desktop app: build the bundle in the export folder from the song's files on disk, without
   * the takes' audio ever entering the webview. `takesJson` is the (filtered) takes index and
   * `files` the WAV files it names. Resolves to the file's path.
   */
  shareBundle?(req: ShareRequest): Promise<string>;
  /** Save an exported song (library/exportSong.ts) in the export folder, or as a download. Resolves to where it went. */
  saveExport?(fileName: string, bytes: Uint8Array, folder: string | null): Promise<string>;
}

/** Whether a song can be saved as one file: the browser version has the one way, the desktop app the other. */
export const savesBundles = (library: Pick<LibraryBackend, 'saveBundle' | 'shareBundle'>): boolean =>
  !!(library.saveBundle || library.shareBundle);

export interface ShareRequest {
  id: string;
  /** The song file's name inside the bundle (`song.json`, `source.gp`, ...). */
  songName: string;
  manifest: string;
  takesJson: string | null;
  files: string[];
  /** Backing clips.json (docs/26), or null to leave backing audio out. */
  backingJson?: string | null;
  /** Backing audio and peaks files clips.json names. */
  backingFiles?: string[];
  /** `<title>.fretline`. */
  fileName: string;
  folder: string | null;
}

export const IMPORT_EXTENSIONS = ['.gp', '.gp3', '.gp4', '.gp5', '.gpx', '.musicxml', '.xml', '.mxl', '.atex', '.json'];

const GP_EXTENSIONS = new Set(['.gp', '.gp3', '.gp4', '.gp5', '.gpx']);

export function formatOf(fileName: string): SongFormat | null {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = fileName.toLowerCase().slice(dot);
  if (ext === '.json') return 'json';
  if (ext === '.atex' || ext === '.tex') return 'atex';
  if (ext === '.musicxml' || ext === '.xml' || ext === '.mxl') return 'musicxml';
  // Exact list: a prefix match would take .gpg keys or .gpkg databases as Guitar Pro files.
  if (GP_EXTENSIONS.has(ext)) return 'gp';
  return null;
}

/**
 * The last songs prepared, by their JSON text: going back to a song skips validating and converting
 * it again (about a third of opening a long song). A hit is cloned, so no caller shares an object.
 */
const prepared: { text: string; src: LoadedSource }[] = [];
const PREPARED_KEEP = 3;

/** Turn stored song data into something the player can load. */
export function prepare(format: SongFormat, data: string | Uint8Array): LoadedSource {
  const text = () => (typeof data === 'string' ? data : new TextDecoder().decode(data));
  if (format === 'atex') return { kind: 'tex', tex: text(), diagnostics: [] };
  if (format === 'json') {
    const json = text();
    const i = prepared.findIndex((p) => p.text === json);
    if (i >= 0) {
      const [hit] = prepared.splice(i, 1);
      prepared.unshift(hit!);
      return structuredClone(hit!.src);
    }
    const result = validate(json);
    const src: LoadedSource =
      !result.ok || !result.song
        ? { kind: 'invalid', diagnostics: result.diagnostics }
        : { kind: 'tex', tex: toAlphaTex(result.song).tex, song: result.song, diagnostics: result.diagnostics };
    prepared.unshift({ text: json, src: structuredClone(src) });
    prepared.length = Math.min(prepared.length, PREPARED_KEEP);
    return src;
  }
  return { kind: 'bytes', bytes: typeof data === 'string' ? new TextEncoder().encode(data) : data };
}

/** Shown for a song whose JSON has no title (or doesn't parse), instead of its id. */
export const UNTITLED = 'Untitled song';

export function entryFromMeta(
  id: string,
  meta: Record<string, unknown>,
  format: SongFormat,
  source: SongEntry['source'],
  addedAt: number,
  fallbackTitle = UNTITLED,
): SongEntry {
  const author = meta.author;
  return {
    id,
    title: typeof meta.title === 'string' && meta.title ? meta.title : fallbackTitle,
    artist: typeof meta.artist === 'string' ? meta.artist : undefined,
    tags: Array.isArray(meta.tags) ? meta.tags.filter((t): t is string => typeof t === 'string') : [],
    author: author === 'claude' || author === 'user' || author === 'import' ? author : format === 'json' ? 'user' : 'import',
    format,
    source,
    addedAt,
    difficulty: typeof meta.difficulty === 'number' ? meta.difficulty : undefined,
    edited: Array.isArray(meta.editedBy) && meta.editedBy.some((x) => x !== author) ? true : undefined,
  };
}

function entryFromSongJson(id: string, text: string, source: SongEntry['source'], addedAt: number, fallbackTitle?: string): SongEntry {
  let meta: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text) as { meta?: Record<string, unknown> };
    meta = parsed.meta ?? {};
  } catch {
    /* listed anyway; the validator reports it on open */
  }
  const revision = typeof meta.revision === 'number' ? meta.revision : '';
  return { ...entryFromMeta(id, meta, 'json', source, addedAt, fallbackTitle), stamp: `${revision}:${text.length}` };
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '');

/** Case-insensitive subsequence match score; higher is better, -1 means no match. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct;
  let score = 0;
  let pos = -1;
  for (const ch of q) {
    if (ch === ' ') continue;
    const next = t.indexOf(ch, pos + 1);
    if (next < 0) return -1;
    score += next === pos + 1 ? 5 : 1;
    pos = next;
  }
  return score;
}

/** The demo a new library opens with and the library's "Open a demo song" opens: short, with sections to loop. */
export const STARTER_DEMO_ID = 'builtin:claude-m0-three-section-song';

/** A bundled test song: a technique sheet (test fixture, no difficulty), hidden unless the developer setting is on. */
export function isTestSong(e: SongEntry): boolean {
  return e.source === 'builtin' && !e.difficulty;
}

/**
 * Order among the bundled examples: the starter demo, then the playable demos by difficulty,
 * then the technique sheets (test fixtures with no difficulty). Other songs rank 0.
 */
export function demoRank(e: SongEntry): number {
  if (e.source !== 'builtin') return 0;
  if (e.id === STARTER_DEMO_ID) return 1;
  return e.difficulty ? 1 + e.difficulty : 10;
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare;
/** Newest first; the bundled examples (addedAt 0) end up last, playable demos before technique sheets. */
const newest = (a: SongEntry, b: SongEntry) => b.addedAt - a.addedAt || demoRank(a) - demoRank(b);

/**
 * Order the list. Songs without what it goes by (never played, no difficulty, a key or tempo that isn't known) come
 * after the others, also with `reverse`; there, and among equals, the newest is first.
 */
export function sortEntries(
  entries: SongEntry[],
  sort: LibrarySort,
  lastPracticed: Record<string, number> = {},
  { reverse = false, shape }: { reverse?: boolean; shape?: (id: string) => { key: string | null; tempo: number } | null } = {},
): SongEntry[] {
  const turn = reverse ? -1 : 1;
  if (sort === 'newest') return [...entries].sort((a, b) => turn * newest(a, b));
  if (sort === 'title') return [...entries].sort((a, b) => turn * byName(a.title, b.title) || newest(a, b));
  if (sort === 'key') {
    const keys = new Map(entries.map((e) => [e, shape?.(e.id)?.key ?? null]));
    return [...entries].sort((a, b) => {
      const [x, y] = [keys.get(a)!, keys.get(b)!];
      return x === null || y === null ? Number(x === null) - Number(y === null) || newest(a, b) : turn * byKey(x, y) || newest(a, b);
    });
  }
  // The most lately played first, the easiest and the slowest first.
  const of = (e: SongEntry): number | undefined =>
    sort === 'practiced' ? lastPracticed[e.id] && -lastPracticed[e.id]! : sort === 'difficulty' ? e.difficulty : shape?.(e.id)?.tempo;
  const values = new Map(entries.map((e) => [e, of(e)]));
  return [...entries].sort((a, b) => {
    const [x, y] = [values.get(a), values.get(b)];
    return x === undefined || y === undefined
      ? Number(x === undefined) - Number(y === undefined) || newest(a, b)
      : turn * (x - y) || newest(a, b);
  });
}

/** "A♭", "A", "Am", "B♭": by letter, then flat, plain and sharp, then major before the others. */
function byKey(a: string, b: string): number {
  const parts = (k: string) => {
    const sign = k[1] === 'b' ? 0 : k[1] === '#' ? 2 : 1;
    return [k[0]!, sign, k.slice(sign === 1 ? 1 : 2)] as const;
  };
  const [x, y] = [parts(a), parts(b)];
  return x[0].localeCompare(y[0]) || x[1] - y[1] || x[2].localeCompare(y[2]);
}

/** The latest songs, for the start page: by when each was last played, or added if that was later. */
export function latestEntries(entries: SongEntry[], lastPracticed: Record<string, number>): SongEntry[] {
  const at = (e: SongEntry) => Math.max(e.addedAt, lastPracticed[e.id] ?? 0);
  return [...entries].sort((a, b) => at(b) - at(a) || newest(a, b));
}

/** Split a query into `#tag` filters and the free text that is fuzzy-matched. */
export function parseQuery(query: string): { tags: string[]; text: string } {
  const tags: string[] = [];
  const text = query
    .split(/\s+/)
    .filter((w) => {
      if (w.length > 1 && w.startsWith('#')) {
        tags.push(w.slice(1).toLowerCase());
        return false;
      }
      return true;
    })
    .join(' ')
    .trim();
  return { tags, text };
}

/** Tags typed as "riff, Drop C#": trimmed, de-duplicated ignoring case, at most 20 of 40 characters. */
export function parseTagInput(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const t = raw.trim().replace(/^#+/, '').trim().slice(0, 40);
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out.slice(0, 20);
}

/** Fuzzy search over title, artist and tags; `#tag` words must match a tag exactly (case-insensitive). */
export function searchLibrary(entries: SongEntry[], query: string): SongEntry[] {
  if (!query.trim()) return entries;
  const { tags, text } = parseQuery(query);
  const tagged = tags.length
    ? entries.filter((e) => {
        const own = e.tags.map((t) => t.toLowerCase());
        return tags.every((t) => own.includes(t));
      })
    : entries;
  if (!text) return tagged;
  return tagged
    .map((e) => ({ e, s: fuzzyScore(text, [e.title, e.artist ?? '', e.tags.join(' ')].join(' ')) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.e);
}

/** Every tag in the library with how many songs carry it, most used first. */
export function tagCounts(entries: SongEntry[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const e of entries) {
    const seen = new Set<string>();
    for (const raw of e.tags) {
      const t = raw.trim();
      const key = t.toLowerCase();
      if (!t || seen.has(key)) continue;
      seen.add(key);
      const c = counts.get(key);
      if (c) c.count++;
      else counts.set(key, { tag: t, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Add `#tag` to the query, or take it out if it is already there. */
export function toggleTagInQuery(query: string, tag: string): string {
  const { tags } = parseQuery(query);
  const key = tag.toLowerCase();
  const words = query.split(/\s+/).filter(Boolean);
  const next = tags.includes(key) ? words.filter((w) => w.toLowerCase() !== `#${key}`) : [...words, `#${tag}`];
  return next.join(' ');
}

/**
 * "New" badge (docs/07): songs Claude wrote stay marked until opened. `since`
 * is when the app first tracked this, so songs from before aren't all new.
 */
export interface NewSongs {
  since: number;
  opened: string[];
}

export function isNewSong(e: SongEntry, state: NewSongs): boolean {
  return e.author === 'claude' && e.source !== 'builtin' && e.addedAt > state.since && !state.opened.includes(e.id);
}

/** Record `id` as opened, dropping ids of songs that are gone or could never be new. */
export function markOpened(state: NewSongs, id: string, entries: SongEntry[]): NewSongs {
  const candidates = new Set(entries.filter((e) => isNewSong(e, { since: state.since, opened: [] })).map((e) => e.id));
  const opened = [...new Set([...state.opened, id])].filter((x) => candidates.has(x));
  return { since: state.since, opened };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = 'January February March April May June July August September October November December'.split(' ');

/** "today", "yesterday", "Monday", "last week", "2 weeks ago", "October", "March 2025": when a song was last played. */
export function playedLabel(at: number, now: number = Date.now()): string {
  const day = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const days = Math.max(0, day(now) - day(at));
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  const then = new Date(at);
  if (days < 7) return WEEKDAYS[then.getDay()]!;
  if (days < 14) return 'last week';
  if (days < 28) return `${Math.floor(days / 7)} weeks ago`;
  const month = MONTHS[then.getMonth()]!;
  // A month by its name alone is the last one of that name.
  return days < 330 ? month : `${month} ${then.getFullYear()}`;
}

// ── Browser backend ──────────────────────────────────────────────────────

interface StoredFile {
  id: string;
  name: string;
  format: SongFormat;
  bytes: Uint8Array;
  title: string;
  artist?: string;
  addedAt: number;
  /** Earlier Song JSON revisions (tab editor saves), oldest first, at most 20 like history/. */
  history?: { revision: number; bytes: Uint8Array }[];
}

const metaOfBytes = (bytes: Uint8Array): { revision?: unknown; updatedAt?: unknown; updatedBy?: unknown } => {
  try {
    return (JSON.parse(new TextDecoder().decode(bytes)) as { meta?: object }).meta ?? {};
  } catch {
    return {};
  }
};
const revisionEntry = (bytes: Uint8Array, current: boolean, revision?: number): Revision => {
  const m = metaOfBytes(bytes);
  return {
    revision: revision ?? (typeof m.revision === 'number' && m.revision >= 1 ? m.revision : 1),
    current,
    ...(typeof m.updatedAt === 'string' ? { updatedAt: m.updatedAt } : {}),
    ...(m.updatedBy === 'claude' || m.updatedBy === 'user' ? { updatedBy: m.updatedBy } : {}),
  };
};

/** Song JSON's limit for `meta.title` (docs/03). */
export const MAX_TITLE = 120;
/** Revisions kept in a song's history (docs/09). */
const HISTORY_KEEP = 20;

/**
 * Write a new title and artist into a Song JSON file, like the desktop app (`rename_song_json`): a
 * new revision, with the file as it was in the history. Null when the song already has them.
 */
function renameSongJson(f: StoredFile, title: string, artist?: string): Pick<StoredFile, 'bytes' | 'history'> | null {
  if (!title || title.length > MAX_TITLE) throw new Error(`a title must be 1 to ${MAX_TITLE} characters`);
  let song: { meta?: Record<string, unknown> };
  try {
    song = JSON.parse(new TextDecoder().decode(f.bytes)) as typeof song;
  } catch {
    throw new Error('the song is not valid JSON');
  }
  const meta = song?.meta;
  if (!meta || typeof meta !== 'object') throw new Error('the song has no meta');
  if (meta.title === title && meta.artist === artist) return null;
  const { revision } = revisionEntry(f.bytes, true);
  meta.title = title;
  if (artist) meta.artist = artist;
  else delete meta.artist;
  Object.assign(meta, { revision: revision + 1, updatedAt: new Date().toISOString(), updatedBy: 'user' });
  return {
    bytes: new TextEncoder().encode(JSON.stringify(song, null, 2) + '\n'),
    history: [...(f.history ?? []), { revision, bytes: f.bytes }].slice(-HISTORY_KEEP),
  };
}

/**
 * A song as the list names it. Up to v0.13.0 the browser build renamed a song on its record only,
 * so the file still holds the old title, and everything made from the file (sharing, export,
 * backup, the editor) would bring that title back. Reads go through this; the record itself is
 * rewritten only by the next save.
 */
function asNamed(f: StoredFile): StoredFile {
  // A record named after its file was never renamed: the title in the file counts.
  if (f.format !== 'json' || !f.title || f.title === baseName(f.name) || f.title.length > MAX_TITLE) return f;
  try {
    const song = JSON.parse(new TextDecoder().decode(f.bytes)) as { meta?: { title?: unknown } };
    if (!song.meta || typeof song.meta !== 'object' || song.meta.title === f.title) return f;
    song.meta.title = f.title;
    return { ...f, bytes: new TextEncoder().encode(JSON.stringify(song, null, 2) + '\n') };
  } catch {
    return f; // not JSON: the validator says so on open
  }
}

/** Why the browser refused a write, in words: a full disk is the one people meet. */
const storageError = (e: DOMException | null): Error =>
  e?.name === 'QuotaExceededError'
    ? new Error('this browser has no room left for songs. Free up disk space, or remove takes or backing tracks you no longer need')
    : (e ?? new Error('the browser stopped the write'));

/**
 * One transaction on the songs. `run` gets the store and hands its result to `done`; an exception in
 * it, or in a callback wrapped in `guard`, undoes everything. Resolves only when the transaction is
 * committed: a write that ran can still be undone at the end, when the browser is out of space.
 */
function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, done: (value: T) => void, guard: (fn: () => void) => () => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('fretline', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'id' });
    open.onerror = () => reject(storageError(open.error));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('files', mode);
      let value: T;
      let thrown: unknown;
      const guard = (fn: () => void) => () => {
        try {
          fn();
        } catch (e) {
          thrown = e;
          tx.abort();
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(value);
      };
      tx.onabort = () => {
        db.close();
        reject(thrown ?? storageError(tx.error));
      };
      guard(() => run(tx.objectStore('files'), (v) => (value = v), guard))();
    };
  });
}

const idb = <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  transact<T>(mode, (store, done) => {
    const req = fn(store);
    req.onsuccess = () => done(req.result);
  });

/**
 * Read a song and write what `change` makes of it (null: leave it) in one transaction, so another
 * tab can't save in between and be overwritten. An exception in `change` writes nothing.
 */
const changeFile = (id: string, change: (f: StoredFile | undefined) => StoredFile | null): Promise<void> =>
  transact<void>('readwrite', (store, _done, guard) => {
    const req = store.get(id) as IDBRequest<StoredFile | undefined>;
    req.onsuccess = guard(() => {
      const next = change(req.result);
      if (next) store.put(next);
    });
  });

function newId(): string {
  // Sortable enough for a local library: time prefix + random suffix.
  return Date.now().toString(36).toUpperCase().padStart(10, '0') + Math.random().toString(36).slice(2, 10).toUpperCase();
}

/** A short number for a text, another one for nearly any other text (32-bit FNV-1a). */
function textStamp(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Example songs bundled with the app (the fixtures), read-only. */
let builtinCache: Promise<Map<string, { entry: SongEntry; text: string }>> | null = null;
export function loadBuiltins(): Promise<Map<string, { entry: SongEntry; text: string }>> {
  builtinCache ??= (async () => {
    // One chunk holding every example (about 50 kB) instead of a request per file: each request
    // goes through Tauri's asset protocol, and the library can't show until all of them are in.
    const { BUILTIN_FILES } = await import('./builtins.ts');
    const map = new Map<string, { entry: SongEntry; text: string }>();
    for (const [path, text] of Object.entries(BUILTIN_FILES)) {
      const id = 'builtin:' + baseName(path.slice(path.lastIndexOf('/') + 1));
      // They change with the app, without a new revision.
      map.set(id, { entry: { ...entryFromSongJson(id, text, 'builtin', 0), stamp: textStamp(text) }, text });
    }
    return map;
  })();
  return builtinCache;
}

export class BrowserLibrary implements LibraryBackend {
  private loadBuiltins() {
    return loadBuiltins();
  }

  async list(): Promise<SongEntry[]> {
    const [builtins, imported] = await Promise.all([this.loadBuiltins(), this.listStored()]);
    const all = [...imported.sort((a, b) => b.addedAt - a.addedAt), ...[...builtins.values()].map((b) => b.entry)];
    return all;
  }

  /**
   * One record at a time: each holds the song and its old revisions, and `getAll` would have every
   * one of them in memory at once and hold the page while it unpacks them.
   */
  private listStored(): Promise<SongEntry[]> {
    return transact<SongEntry[]>('readonly', (store, done, guard) => {
      const out: SongEntry[] = [];
      const req = store.openCursor();
      req.onsuccess = guard(() => {
        const at = req.result;
        if (!at) return done(out);
        out.push(this.entryOf(at.value as StoredFile));
        at.continue();
      });
    });
  }

  private entryOf(f: StoredFile): SongEntry {
    if (f.format === 'json') {
      const e = {
        ...entryFromSongJson(f.id, new TextDecoder().decode(f.bytes), 'imported', f.addedAt, f.title || undefined),
        fileName: f.name,
      };
      return f.title && f.title !== baseName(f.name) ? { ...e, title: f.title } : e;
    }
    return {
      id: f.id,
      title: f.title,
      artist: f.artist,
      tags: [],
      author: 'import',
      format: f.format,
      source: 'imported',
      addedAt: f.addedAt,
      fileName: f.name,
      // The file itself never changes.
      stamp: String(f.bytes.length),
    };
  }

  async read(id: string) {
    const builtins = await this.loadBuiltins();
    const b = builtins.get(id);
    if (b) return { entry: b.entry, data: b.text };
    const f = await idb<StoredFile | undefined>('readonly', (s) => s.get(id));
    return f ? { entry: this.entryOf(f), data: asNamed(f).bytes } : null;
  }

  async add(name: string, data: Uint8Array): Promise<SongEntry> {
    const format = formatOf(name);
    if (!format) throw new Error(`Unsupported file type: ${name}`);
    const file: StoredFile = { id: newId(), name, format, bytes: data, title: baseName(name), addedAt: Date.now() };
    await idb('readwrite', (s) => s.put(file));
    return this.entryOf(file);
  }

  async remove(id: string): Promise<(() => Promise<void>) | undefined> {
    if (id.startsWith('builtin:')) return;
    const f = await idb<StoredFile | undefined>('readonly', (s) => s.get(id));
    if (!f) return;
    await idb('readwrite', (s) => s.delete(id));
    // No trash folder in the browser build: keep the file in memory for undo.
    return async () => {
      await idb('readwrite', (s) => s.put(f));
    };
  }

  /** A Song JSON song is renamed inside its file, as a new revision; other formats keep the name on the record. */
  async rename(id: string, title: string, artist?: string): Promise<void> {
    title = title.trim();
    artist = artist?.trim() || undefined;
    await changeFile(id, (stored) => {
      if (!stored) return null;
      const f = asNamed(stored);
      const renamed = f.format === 'json' ? renameSongJson(f, title, artist) : null;
      return !renamed && f.title === title && f.artist === artist ? null : { ...f, ...renamed, title, artist };
    });
  }

  /** Like the desktop app: the first save of an edit session keeps the old version in the song's history. */
  async saveSong(id: string, json: string, baseRevision: number, squash: boolean): Promise<number> {
    await changeFile(id, (file) => {
      if (!file || file.format !== 'json') throw new Error(`only ${PRODUCT_NAME} songs can be edited`);
      const f = asNamed(file);
      const old = (JSON.parse(new TextDecoder().decode(f.bytes)) as { meta?: { revision?: unknown; title?: unknown } }).meta;
      const stored = typeof old?.revision === 'number' && old.revision >= 1 ? old.revision : 1;
      if (stored !== baseRevision) throw new Error(`E_CONFLICT: song is at revision ${stored}, the edit is based on ${baseRevision}`);
      const song = JSON.parse(json) as { meta: Record<string, unknown> };
      song.meta.revision = stored + 1;
      song.meta.updatedAt = new Date().toISOString();
      const history = squash ? f.history : [...(f.history ?? []), { revision: stored, bytes: f.bytes }].slice(-HISTORY_KEEP);
      // A title changed by the save (Song info, a restored revision) replaces the record's name from an earlier rename.
      const title = typeof song.meta.title === 'string' && song.meta.title !== old?.title ? song.meta.title : f.title;
      return { ...f, title, history, bytes: new TextEncoder().encode(JSON.stringify(song, null, 2) + '\n') };
    });
    return baseRevision + 1;
  }

  async stamp(id: string): Promise<string | undefined> {
    const f = await idb<StoredFile | undefined>('readonly', (s) => s.get(id));
    return f && this.entryOf(f).stamp;
  }

  async history(id: string): Promise<Revision[]> {
    const f = await idb<StoredFile | undefined>('readonly', (s) => s.get(id));
    if (!f || f.format !== 'json') return [];
    return [revisionEntry(f.bytes, true), ...(f.history ?? []).map((h) => revisionEntry(h.bytes, false, h.revision)).reverse()];
  }

  async readRevision(id: string, revision: number): Promise<string> {
    const f = await idb<StoredFile | undefined>('readonly', (s) => s.get(id));
    const h = f?.history?.find((x) => x.revision === revision);
    if (!h) throw new Error(`revision ${revision} is no longer in the history`);
    return new TextDecoder().decode(h.bytes);
  }

  /** The browser build has no folders: the bundle is downloaded. */
  async saveBundle(fileName: string, bytes: Uint8Array): Promise<string> {
    return this.download(fileName, bytes, 'application/zip');
  }

  async saveExport(fileName: string, bytes: Uint8Array): Promise<string> {
    return this.download(fileName, bytes, 'application/octet-stream');
  }

  private download(fileName: string, bytes: Uint8Array, type: string): string {
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return fileName;
  }
}
