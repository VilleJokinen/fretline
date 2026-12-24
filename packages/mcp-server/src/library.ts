// The song library on disk (docs/09). One folder per song: `song.json` (Song JSON, owned jointly with
// the app and guarded by `meta.revision`) or `source.<ext>` + `meta.json` (imports, read-only here).

import type { Song } from '@fretline/song-core';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ulid } from 'ulid';
import { ToolError } from './errors.ts';
import { atomicWrite, exists, isTmp, readJson } from './fs.ts';
import { inside, songDir, ULID_RE } from './paths.ts';
import { HEARTBEAT_STALE_MS } from './runtime.ts';
import { PRODUCT_NAME } from './product.ts';

const HISTORY_KEEP = 20;
const TRASH_DAYS = 30;

export type SongKind = 'json' | 'import';

export interface SongSummary {
  id: string;
  title: string;
  artist?: string;
  tags: string[];
  difficulty?: number;
  author?: string;
  updatedAt: string;
  kind: SongKind;
  /** json | atex | gp | musicxml */
  format: string;
  revision?: number;
  /** A shared song (docs/22), open in Fretline: edits go to everyone in it, only while it's editable. */
  shared?: { editable: boolean; draft?: boolean };
}

/** A note pinned to a bar of a shared song (docs/22#notes), as the app lists it for Claude. */
export interface SharedNote {
  id: string;
  /** Written bar, 1-based (null when its bar was deleted). */
  bar: number | null;
  track?: string;
  text: string;
  /** Name of who wrote it ("You" = the user). */
  by: string;
  claude?: true;
  resolved?: true;
}

/** Claude's pending draft of a shared song, waiting for the user's review (docs/34). */
export interface SharedDraftInfo {
  pending: true;
  /** Written bars (1-based) the draft changes. */
  bars: number[];
  removedBars: number;
  /** Other changes: "tempo 120 → 132", "new track: Keys", … */
  other: string[];
  /** How many of Claude's edits are in it. */
  edits: number;
}

export type StoredSong =
  | {
      id: string;
      kind: 'json';
      revision: number;
      song: Song;
      notes?: SharedNote[];
      /** Shared songs: the song is Claude's pending draft, not yet the band's (docs/34). */
      draft?: SharedDraftInfo;
      /** Shared songs: what became of Claude's last draft. */
      lastDraft?: { outcome: 'accepted' | 'discarded'; at: string };
    }
  | { id: string; kind: 'import'; format: string; meta: Record<string, unknown> };

export interface LibraryOptions {
  now?: () => Date;
  maxWritesPerMinute?: number;
  /** How long an edit of a shared song waits for the app to report its outcome (ms). */
  sharedEditWaitMs?: number;
}

/** What the app made of one of Claude's shared-song edits (`claudeEdits` in the shared file). */
export interface SharedEditOutcome {
  id: string;
  ok: boolean;
  message: string;
  at?: string;
  /** The edit became (part of) a draft for the user to review, not a change for the band (docs/34). */
  drafted?: boolean;
}

function formatOf(file: string): string | undefined {
  const ext = file.toLowerCase().split('.').pop() ?? '';
  if (ext === 'json') return 'json';
  if (ext === 'atex' || ext === 'tex') return 'atex';
  if (ext === 'musicxml' || ext === 'xml' || ext === 'mxl') return 'musicxml';
  if (ext.startsWith('gp')) return 'gp';
  return undefined;
}

/** Shared songs (docs/22) live on a sync server; the app mirrors the open one to runtime/shared/. */
export const SHARED_RE = /^shared-[A-Za-z0-9_-]{1,56}$/;
export const isSharedId = (id: string): boolean => SHARED_RE.test(id);

interface SharedFile {
  v: 1;
  id: string;
  title?: string;
  /** The song's version on the sync server; revision = seq + 1 here. */
  seq: number;
  editable: boolean;
  song: Song;
  notes?: SharedNote[];
  /** Outcomes of Claude's latest edits, newest last (apps since 0.11.1; absent before). */
  claudeEdits?: SharedEditOutcome[];
  /** Claude's pending draft (apps with review, docs/34). */
  draft?: { rev: number; song: Song; bars?: number[]; removedBars?: number; other?: string[]; edits?: number };
  lastDraft?: { outcome: 'accepted' | 'discarded'; at: string };
  updatedAt?: string;
}

/**
 * Revisions of a shared song as handed to Claude: `seq + 1` for the band's song, and
 * `DRAFT_REV * draftRev + seq + 1` for Claude's pending draft, so the two never collide.
 */
const DRAFT_REV = 1_000_000;
const liveRevision = (f: SharedFile): number => f.seq + 1;
const draftRevision = (f: SharedFile): number | undefined => (f.draft ? DRAFT_REV * f.draft.rev + f.seq + 1 : undefined);

function draftInfo(d: NonNullable<SharedFile['draft']>): SharedDraftInfo {
  return {
    pending: true,
    bars: Array.isArray(d.bars) ? d.bars : [],
    removedBars: typeof d.removedBars === 'number' ? d.removedBars : 0,
    other: Array.isArray(d.other) ? d.other : [],
    edits: typeof d.edits === 'number' ? d.edits : 1,
  };
}

const revisionOf = (song: { meta?: { revision?: unknown } }): number =>
  typeof song.meta?.revision === 'number' && song.meta.revision >= 1 ? song.meta.revision : 1;

export class Library {
  private readonly now: () => Date;
  private readonly maxWrites: number;
  private readonly writes: number[] = [];
  /** Shared songs as read here, by revision: the base Claude's edit is measured from. */
  private readonly sharedSeen = new Map<string, Map<number, Song>>();
  private readonly sharedEditWaitMs: number;

  constructor(
    readonly root: string,
    options: LibraryOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.maxWrites = options.maxWritesPerMinute ?? 30;
    this.sharedEditWaitMs = options.sharedEditWaitMs ?? 6000;
  }

  private async songFile(dir: string): Promise<{ file: string; format: string } | undefined> {
    if (await exists(join(dir, 'song.json'))) return { file: 'song.json', format: 'json' };
    const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.startsWith('source.') && !isTmp(n)).sort();
    for (const n of names) {
      const format = formatOf(n);
      if (format) return { file: n, format };
    }
    return undefined;
  }

  /**
   * When the app last wrote its heartbeat, if that was too long ago: Fretline was closed or crashed,
   * and what it left in runtime/shared is no longer open. Undefined while it runs (or never ran).
   */
  private async appGoneSince(): Promise<string | undefined> {
    const hb = await readJson<{ updatedAt?: unknown }>(join(this.root, 'runtime', 'app.json'));
    const at = typeof hb?.updatedAt === 'string' ? Date.parse(hb.updatedAt) : NaN;
    if (!Number.isFinite(at) || this.now().getTime() - at <= HEARTBEAT_STALE_MS) return undefined;
    return hb!.updatedAt as string;
  }

  /** E_NOT_FOUND for a shared song that isn't open, saying why when it's because Fretline isn't running. */
  private async sharedNotOpen(id: string, what: string): Promise<ToolError> {
    const gone = await this.appGoneSince();
    return new ToolError(
      'E_NOT_FOUND',
      gone
        ? `${PRODUCT_NAME} stopped responding at ${gone} (closed or crashed), so shared song ${id} isn't open. ${what}`
        : `Shared song ${id} isn't open in ${PRODUCT_NAME}. ${what}`,
      {
        hint: gone
          ? `Ask the user to restart ${PRODUCT_NAME} and open the song (under Songs, among its band’s songs), then call get_song again.`
          : `Ask the user to open it in ${PRODUCT_NAME} (under Songs, among its band’s songs) and stay online, then call get_song again.`,
      },
    );
  }

  private async sharedFile(id: string): Promise<SharedFile | undefined> {
    if (!isSharedId(id)) return undefined;
    if (await this.appGoneSince()) return undefined;
    const f = await readJson<SharedFile>(inside(this.root, 'runtime', 'shared', `${id}.json`));
    return f && f.v === 1 && f.id === id && f.song && typeof f.seq === 'number' ? f : undefined;
  }

  private sharedSummary(f: SharedFile): SongSummary {
    const meta = (f.song.meta ?? {}) as Record<string, unknown>;
    const s: SongSummary = {
      id: f.id,
      title: typeof meta.title === 'string' ? meta.title : (f.title ?? '(untitled)'),
      tags: [],
      updatedAt: f.updatedAt ?? this.now().toISOString(),
      kind: 'json',
      format: 'json',
      revision: draftRevision(f) ?? liveRevision(f),
      shared: { editable: f.editable, ...(f.draft ? { draft: true } : {}) },
    };
    if (typeof meta.artist === 'string') s.artist = meta.artist;
    return s;
  }

  async summary(id: string): Promise<SongSummary | undefined> {
    if (isSharedId(id)) {
      const f = await this.sharedFile(id);
      return f && this.sharedSummary(f);
    }
    const dir = songDir(this.root, id);
    const found = await this.songFile(dir);
    if (!found) return undefined;
    const path = join(dir, found.file);
    const json = found.format === 'json';
    const doc = json ? await readJson<{ meta?: Record<string, unknown> }>(path) : undefined;
    const meta = (json ? doc?.meta : await readJson<Record<string, unknown>>(join(dir, 'meta.json'))) ?? {};
    const mtime = (await stat(path).catch(() => null))?.mtime ?? this.now();
    const s: SongSummary = {
      id,
      title: typeof meta.title === 'string' ? meta.title : '(untitled)',
      tags: Array.isArray(meta.tags) ? meta.tags.filter((t): t is string => typeof t === 'string') : [],
      updatedAt: typeof meta.updatedAt === 'string' ? meta.updatedAt : mtime.toISOString(),
      kind: json ? 'json' : 'import',
      format: found.format,
    };
    if (typeof meta.artist === 'string') s.artist = meta.artist;
    if (typeof meta.difficulty === 'number') s.difficulty = meta.difficulty;
    if (typeof meta.author === 'string') s.author = meta.author;
    if (json && doc) s.revision = revisionOf(doc);
    return s;
  }

  async list(): Promise<SongSummary[]> {
    const ids = (await readdir(join(this.root, 'library')).catch(() => [] as string[])).filter((n) => ULID_RE.test(n));
    const all = await Promise.all(ids.map((id) => this.summary(id).catch(() => undefined)));
    // Files a closed or crashed app left behind are not open songs.
    const gone = await this.appGoneSince();
    const shared = (gone ? [] : await readdir(join(this.root, 'runtime', 'shared')).catch(() => [] as string[]))
      .filter((n) => n.endsWith('.json'))
      .map((n) => n.slice(0, -5))
      .filter(isSharedId);
    const sharedAll = await Promise.all(shared.map((id) => this.summary(id).catch(() => undefined)));
    return [...sharedAll, ...all].filter((s): s is SongSummary => !!s).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /**
   * A song. For a shared song with a pending draft of Claude's (docs/34) this is the draft, so
   * Claude's next edit builds on it; `live` gives the band's song instead.
   */
  async get(id: string, opts: { live?: boolean } = {}): Promise<StoredSong> {
    if (isSharedId(id)) {
      const f = await this.sharedFile(id);
      if (!f) throw await this.sharedNotOpen(id, 'Claude can only read and edit the shared song that is open.');
      const draft = !opts.live && f.draft?.song ? f.draft : undefined;
      const revision = draft ? draftRevision(f)! : liveRevision(f);
      const song = draft ? draft.song : f.song;
      const seen = this.sharedSeen.get(id) ?? new Map<number, Song>();
      seen.set(revision, song);
      while (seen.size > 20) seen.delete(seen.keys().next().value!);
      this.sharedSeen.set(id, seen);
      return {
        id,
        kind: 'json',
        revision,
        song,
        notes: Array.isArray(f.notes) ? f.notes : [],
        ...(f.draft ? { draft: draftInfo(f.draft) } : {}),
        ...(!f.draft && f.lastDraft ? { lastDraft: f.lastDraft } : {}),
      };
    }
    const dir = songDir(this.root, id);
    const found = await this.songFile(dir);
    if (!found) throw notFound(id);
    if (found.format !== 'json') {
      return { id, kind: 'import', format: found.format, meta: (await readJson(join(dir, 'meta.json'))) ?? {} };
    }
    const song = await readJson<Song>(join(dir, found.file));
    if (!song || typeof song !== 'object') throw new ToolError('E_IO', `song.json of ${id} is not readable JSON.`);
    return { id, kind: 'json', revision: revisionOf(song), song };
  }

  /** A JSON song, or E_NOT_JSON for imports (they can't be edited until converted). */
  async getJson(id: string): Promise<Extract<StoredSong, { kind: 'json' }>> {
    const s = await this.get(id);
    if (s.kind !== 'json') {
      throw new ToolError('E_NOT_JSON', `Song ${id} is an imported ${s.format} file, not Song JSON, so it can't be edited.`, {
        hint: `Ask the user to open it in ${PRODUCT_NAME} and choose Edit: that makes an editable copy, "<title> (editable)", with its own id (list_songs). Or write a new song with create_song.`,
      });
    }
    return s;
  }

  private takeWriteSlot() {
    const t = this.now().getTime();
    while (this.writes.length && t - this.writes[0]! > 60_000) this.writes.shift();
    if (this.writes.length >= this.maxWrites) {
      throw new ToolError('E_RATE_LIMIT', `Write limit reached (${this.maxWrites} per minute). Wait a minute before writing again.`);
    }
    this.writes.push(t);
  }

  private stamp(song: Song, id: string, revision: number, createdAt: string): Song {
    const now = this.now().toISOString();
    return { ...song, meta: { ...song.meta, id, revision, createdAt, updatedAt: now, updatedBy: 'claude' } };
  }

  async create(song: Song): Promise<{ id: string; revision: number; song: Song }> {
    this.takeWriteSlot();
    const id = ulid(this.now().getTime());
    const stamped = this.stamp(song, id, 1, this.now().toISOString());
    await io(() => atomicWrite(join(songDir(this.root, id), 'song.json'), json(stamped)));
    return { id, revision: 1, song: stamped };
  }

  /**
   * Change the open shared song: the app sends what changed between the version Claude read
   * (`baseRevision`) and `song`, so bandmates' edits since then are kept (docs/09#commands).
   */
  async updateShared(
    id: string,
    baseRevision: number,
    song: Song,
  ): Promise<{
    id: string;
    revision: number;
    song: Song;
    outcome?: SharedEditOutcome;
    draft?: SharedDraftInfo;
    unconfirmed?: true;
    editId?: string;
  }> {
    const f = await this.sharedFile(id);
    if (!f) throw await this.sharedNotOpen(id, 'Claude can only edit the shared song that is open; nothing was sent.');
    if (!f.editable)
      throw new ToolError(
        'E_EDITING',
        `This shared song can’t be edited right now: ${PRODUCT_NAME} is offline or the user can only listen to it.`,
      );
    const base =
      this.sharedSeen.get(id)?.get(baseRevision) ??
      (draftRevision(f) === baseRevision ? f.draft!.song : liveRevision(f) === baseRevision ? f.song : undefined);
    if (!base)
      throw new ToolError(
        'E_CONFLICT',
        `Revision ${baseRevision} of this shared song isn't one this server handed out (it is now ${draftRevision(f) ?? liveRevision(f)}). Nothing was sent.`,
        {
          revision: draftRevision(f) ?? liveRevision(f),
          hint: 'Call get_song for the current song and re-apply only your change to it; bandmates may have changed it meanwhile.',
        },
      );
    this.takeWriteSlot();
    const now = this.now();
    const editId = ulid(now.getTime());
    await io(() =>
      atomicWrite(
        join(this.root, 'runtime', 'commands', `${editId}.json`),
        JSON.stringify({ v: 1, cmd: 'sharedEdit', songId: id, editId, base, song, createdAt: now.toISOString() }),
      ),
    );
    // Apps that report outcomes list them in the shared file: wait for this edit's, so a change
    // that didn't land is an error here, not a mystery on the next read.
    if (!Array.isArray(f.claudeEdits)) return { id, revision: baseRevision, song };
    const outcome = await this.sharedOutcome(id, editId);
    if (outcome && !outcome.ok) throw new ToolError('E_INVALID', outcome.message, { editId });
    const after = await this.sharedFile(id);
    if (outcome?.drafted && after?.draft) {
      // The draft as it is now is what Claude's next edit starts from.
      const revision = draftRevision(after)!;
      const seen = this.sharedSeen.get(id) ?? new Map<number, Song>();
      seen.set(revision, after.draft.song);
      this.sharedSeen.set(id, seen);
      return { id, revision, song: after.draft.song, outcome, draft: draftInfo(after.draft) };
    }
    return {
      id,
      revision: after ? liveRevision(after) : baseRevision,
      song,
      ...(outcome ? { outcome } : { unconfirmed: true as const, editId }),
    };
  }

  /** The app's outcome for edit `editId`, once it's in the shared file (undefined after the wait). */
  private async sharedOutcome(id: string, editId: string): Promise<SharedEditOutcome | undefined> {
    const end = Date.now() + this.sharedEditWaitMs;
    for (;;) {
      const f = await this.sharedFile(id);
      const found = f?.claudeEdits?.find((e) => e?.id === editId);
      if (found) return found;
      if (Date.now() >= end) return undefined;
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  /**
   * Pin a note to a written bar (1-based) of the open shared song, or resolve one by id: the app
   * sends it to everyone, marked as written by Claude (docs/22#notes).
   */
  async sharedNote(id: string, note: { bar: number; track?: string; text: string } | { resolve: string }): Promise<void> {
    const f = await this.sharedFile(id);
    if (!f) throw await this.sharedNotOpen(id, 'Notes go only to the shared song that is open; nothing was sent.');
    if (!f.editable)
      throw new ToolError('E_EDITING', `${PRODUCT_NAME} is offline from this shared song right now, so notes can’t be sent.`);
    if ('resolve' in note) {
      if (!f.notes?.some((n) => n.id === note.resolve))
        throw new ToolError('E_NOT_FOUND', `No note ${note.resolve} in this song. Call get_song for its notes.`);
    } else {
      if (!note.text.trim()) throw new ToolError('E_INVALID', 'A note needs some text.');
      if (note.text.length > 2000) throw new ToolError('E_INVALID', 'Notes are at most 2000 characters.');
    }
    this.takeWriteSlot();
    const now = this.now();
    await io(() =>
      atomicWrite(
        join(this.root, 'runtime', 'commands', `${ulid(now.getTime())}.json`),
        JSON.stringify({ v: 1, cmd: 'sharedNote', songId: id, ...note, createdAt: now.toISOString() }),
      ),
    );
  }

  /** Replace a JSON song. `baseRevision` must match the stored revision. */
  async update(
    id: string,
    baseRevision: number,
    song: Song,
  ): Promise<{
    id: string;
    revision: number;
    song: Song;
    outcome?: SharedEditOutcome;
    draft?: SharedDraftInfo;
    unconfirmed?: true;
    editId?: string;
  }> {
    if (isSharedId(id)) return this.updateShared(id, baseRevision, song);
    const current = await this.getJson(id);
    checkRevision(current.revision, baseRevision, current.song.meta);
    this.takeWriteSlot();
    const dir = songDir(this.root, id);
    const revision = current.revision + 1;
    const createdAt = current.song.meta?.createdAt ?? this.now().toISOString();
    const stamped = this.stamp(song, id, revision, createdAt);
    await io(async () => {
      await atomicWrite(join(dir, 'history', `${current.revision}.json`), json(current.song));
      await this.pruneHistory(dir);
      await atomicWrite(join(dir, 'song.json'), json(stamped));
    });
    return { id, revision, song: stamped };
  }

  private async pruneHistory(dir: string) {
    const revs = (await readdir(join(dir, 'history')).catch(() => [] as string[]))
      .map((n) => /^(\d+)\.json$/.exec(n)?.[1])
      .filter((n): n is string => !!n)
      .map(Number)
      .sort((a, b) => a - b);
    for (const r of revs.slice(0, Math.max(0, revs.length - HISTORY_KEEP))) {
      await rm(join(dir, 'history', `${r}.json`), { force: true });
    }
  }

  /** Move to trash/ (recoverable for 30 days). */
  async delete(id: string): Promise<{ id: string; title: string }> {
    if (isSharedId(id))
      throw new ToolError(
        'E_INVALID',
        `Shared songs are left or deleted in ${PRODUCT_NAME} (under Songs, among the band’s songs), not by Claude.`,
      );
    const dir = songDir(this.root, id);
    const s = await this.summary(id);
    if (!s) throw notFound(id);
    this.takeWriteSlot();
    const trash = inside(this.root, 'trash');
    await io(async () => {
      await mkdir(trash, { recursive: true });
      let dest = join(trash, id);
      if (await exists(dest)) dest = join(trash, `${id}-${ulid()}`);
      await rename(dir, dest);
      await atomicWrite(join(dest, 'deleted.json'), json({ deletedAt: this.now().toISOString() }));
    });
    return { id, title: s.title };
  }

  /** Remove trashed songs deleted more than 30 days ago (only those with a deleted.json marker). */
  async purgeTrash(): Promise<void> {
    const trash = join(this.root, 'trash');
    for (const name of await readdir(trash).catch(() => [] as string[])) {
      const marker = await readJson<{ deletedAt?: string }>(join(trash, name, 'deleted.json'));
      const at = marker?.deletedAt ? Date.parse(marker.deletedAt) : NaN;
      if (Number.isFinite(at) && this.now().getTime() - at > TRASH_DAYS * 86_400_000) {
        await rm(join(trash, name), { recursive: true, force: true });
      }
    }
  }
}

export function checkRevision(current: number, base: number, meta?: { updatedBy?: unknown; updatedAt?: unknown }) {
  if (current === base) return;
  const by = meta?.updatedBy === 'user' ? 'the user' : meta?.updatedBy === 'claude' ? 'an earlier MCP call' : undefined;
  const at = typeof meta?.updatedAt === 'string' ? meta.updatedAt : undefined;
  throw new ToolError(
    'E_CONFLICT',
    `Song changed since revision ${base} (now ${current}${by ? `, saved by ${by}` : ''}${at ? ` at ${at}` : ''}). Nothing was saved.`,
    {
      revision: current,
      ...(by ? { updatedBy: meta!.updatedBy } : {}),
      ...(at ? { updatedAt: at } : {}),
      hint:
        base > current
          ? `Revision ${base} never existed; use the revision get_song returns.`
          : "Call get_song for the current song and re-apply only your change to it, keeping what changed meanwhile. Don't resend your old copy with the new revision: that would undo those changes.",
    },
  );
}

const notFound = (id: string) => new ToolError('E_NOT_FOUND', `No song with id ${id}.`, { hint: 'Call list_songs to find the id.' });

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

async function io<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError('E_IO', (e as Error).message);
  }
}
