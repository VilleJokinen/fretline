// Drafts of Claude's edits to shared songs (docs/34). With review on, an edit Claude makes to the
// open shared song waits here, in this app only, until the user accepts it (then it goes to the
// band as one change labelled Claude's) or discards it. Nothing here talks to the sync server.

import { barRanges, draftChanges, draftEdit, validate, type DraftChanges, type KeyMap, type Song } from '@fretline/song-core';
import type { KeyValueStore } from '../settings/settings.ts';

export interface ClaudeDraft {
  songId: string;
  /** The live song when the draft started (bar ids assigned). */
  base: Song;
  /** base plus every drafted edit. */
  song: Song;
  /** +1 per drafted edit. */
  rev: number;
  /** How many of Claude's edits are in it. */
  edits: number;
  createdAt: string;
  updatedAt: string;
}

/** What happened to the last draft of a song, for Claude (`lastDraft` in the shared file). */
export interface DraftOutcome {
  outcome: 'accepted' | 'discarded';
  at: string;
}

const KEY = 'sharedDrafts';
const LAST_KEY = 'sharedDraftsLast';

const isSong = (s: unknown): s is Song => !!s && validate(s).song !== undefined;

function parse(v: unknown): Record<string, ClaudeDraft> {
  const out: Record<string, ClaudeDraft> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [id, d] of Object.entries(v as Record<string, Partial<ClaudeDraft>>)) {
    if (!d || d.songId !== id || !isSong(d.base) || !isSong(d.song)) continue;
    out[id] = {
      songId: id,
      base: d.base,
      song: d.song,
      rev: typeof d.rev === 'number' ? d.rev : 1,
      edits: typeof d.edits === 'number' ? d.edits : 1,
      createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
      updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
    };
  }
  return out;
}

/** True when a draft changes nothing (any longer). */
export const isEmptyChange = (c: DraftChanges): boolean => !c.bars.length && !c.removedBars && !c.other.length;

export class ClaudeDrafts {
  /** Pending drafts by shared song id. */
  all = $state.raw<Record<string, ClaudeDraft>>({});
  /** What became of each song's last draft. */
  last = $state.raw<Record<string, DraftOutcome>>({});
  /** The song whose draft is being reviewed, or null. */
  reviewing = $state<string | null>(null);
  /** While reviewing: the score shows the draft (true) or the band's current song (false). */
  showDraft = $state(true);
  private readonly changesMemo = new WeakMap<ClaudeDraft, DraftChanges>();

  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async load(): Promise<void> {
    await Promise.all([this.store.load?.(KEY), this.store.load?.(LAST_KEY)]);
    this.all = parse(this.store.get(KEY));
    const last = this.store.get(LAST_KEY);
    this.last = last && typeof last === 'object' ? (last as Record<string, DraftOutcome>) : {};
  }

  private save(): void {
    this.store.set(KEY, this.all);
    this.store.set(LAST_KEY, this.last);
  }

  get(id: string): ClaudeDraft | undefined {
    return this.all[id];
  }

  /** What the draft of `id` changes, compared with its base. */
  changes(id: string): DraftChanges | null {
    const d = this.all[id];
    if (!d) return null;
    let c = this.changesMemo.get(d);
    if (!c) this.changesMemo.set(d, (c = draftChanges(d.base, d.song)));
    return c;
  }

  /** Whether the score should show the draft of `id` now. */
  viewing(id: string | undefined): boolean {
    return !!id && this.reviewing === id && this.showDraft && !!this.all[id];
  }

  /**
   * Add one of Claude's edits (it read `base`, wrote `next`) to the draft of `songId`, starting
   * one from `live` if there is none. Returns the draft and its changes, or null when the edit
   * changes nothing. A draft that ends up changing nothing is dropped (`draft` null).
   */
  add(songId: string, live: Song, liveKeys: KeyMap, base: Song, next: Song): { draft: ClaudeDraft | null; changes: DraftChanges } | null {
    const old = this.all[songId];
    const onto = old?.song ?? live;
    const song = draftEdit(onto, base, next, liveKeys);
    if (!song) return null;
    const at = this.now().toISOString();
    const draft: ClaudeDraft = old
      ? { ...old, song, rev: old.rev + 1, edits: old.edits + 1, updatedAt: at }
      : { songId, base: live, song, rev: 1, edits: 1, createdAt: at, updatedAt: at };
    const changes = draftChanges(draft.base, draft.song, liveKeys);
    if (isEmptyChange(changes)) {
      this.remove(songId, 'discarded');
      return { draft: null, changes };
    }
    this.changesMemo.set(draft, changes);
    const { [songId]: _gone, ...lastRest } = this.last;
    this.last = lastRest;
    this.all = { ...this.all, [songId]: draft };
    this.save();
    return { draft, changes };
  }

  /** Drop the draft of `songId`, recording what became of it. */
  remove(songId: string, outcome: DraftOutcome['outcome']): void {
    const { [songId]: _gone, ...rest } = this.all;
    this.all = rest;
    this.last = { ...this.last, [songId]: { outcome, at: this.now().toISOString() } };
    if (this.reviewing === songId) this.reviewing = null;
    this.save();
  }

  /** Take back a discard. False when Claude has started another draft of the song meanwhile. */
  restore(draft: ClaudeDraft): boolean {
    if (this.all[draft.songId]) return false;
    const { [draft.songId]: _gone, ...last } = this.last;
    this.last = last;
    this.all = { ...this.all, [draft.songId]: draft };
    this.save();
    return true;
  }

  /** Forget everything about `songId` (the song was left or deleted here). */
  forget(songId: string): void {
    if (!this.all[songId] && !this.last[songId]) return;
    const { [songId]: _a, ...all } = this.all;
    const { [songId]: _b, ...last } = this.last;
    this.all = all;
    this.last = last;
    if (this.reviewing === songId) this.reviewing = null;
    this.save();
  }
}

/** "bars 5–8, 13 changed; tempo 120 → 132" for a draft's changes. */
export function describeChanges(c: DraftChanges): string {
  const parts: string[] = [];
  if (c.bars.length) parts.push(`${c.bars.length === 1 ? 'bar' : 'bars'} ${barRanges(c.bars)} changed`);
  if (c.removedBars) parts.push(`${c.removedBars} ${c.removedBars === 1 ? 'bar' : 'bars'} removed`);
  parts.push(...c.other);
  return parts.join('; ') || 'no visible change';
}
