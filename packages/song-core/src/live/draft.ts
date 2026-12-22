// Drafts of Claude's edits to a shared song (docs/34): an edit that waits for review in the
// user's own app instead of going to the band. A draft is two songs, `base` (the live song when
// the draft started) and `song` (base plus every drafted edit). Nothing here talks to the sync
// server: accepting a draft is `changeOps(base, song, liveKeys)`, the same three-way merge as a
// direct edit.

import { writtenBars } from '../edit/locate.ts';
import { getIn } from '../edit/tree.ts';
import type { Bar, Song } from '../schema.ts';
import { changeOps } from './doc.ts';
import { flatten } from './flatten.ts';
import { assignBarIds } from './ids.ts';
import { applyOps, diff, ownerOf, project, sameJson, type KeyMap } from './keys.ts';

/**
 * Apply an edit (Claude read `base`, wrote `next`) on top of `onto` (the draft so far, or the
 * live song for the first edit) without sending anything. `prev` gives positions (the live keys).
 * Returns the new draft song, or null when the edit changes nothing.
 */
export function draftEdit(onto: Song, base: Song, next: Song, prev: KeyMap): Song | null {
  const ontoKeys = project(assignBarIds(onto), prev);
  const ops = changeOps(base, next, ontoKeys);
  if (!ops.length) return null;
  const song = flatten(applyOps(new Map(ontoKeys), ops));
  // The repair can undo an op (a beat that doesn't fit): what counts is whether the song changed.
  return diff(ontoKeys, project(song, ontoKeys)).length ? song : null;
}

/** What a draft changes, for the review strip and for Claude. */
export interface DraftChanges {
  /** Written bars (1-based) of the draft whose content or settings differ from base. */
  bars: number[];
  /** Bars of base that the draft removes. */
  removedBars: number;
  /** Changes that aren't bars: "tempo 120 → 132", "new track: Keys", … */
  other: string[];
}

const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v));

/** Bars and other changes between `base` and `draft` (both with bar ids). */
export function draftChanges(base: Song, draft: Song, prev?: KeyMap): DraftChanges {
  const from = project(assignBarIds(base), prev);
  const to = project(assignBarIds(draft), prev ?? from);
  const changedBars = new Set<string>();
  const changedPatterns = new Set<string>();
  const other: string[] = [];
  for (const op of diff(from, to)) {
    const owner = ownerOf(op.k);
    if (owner.startsWith('b:')) {
      // A bar that only moved (its position) is not a change to review.
      if (op.k.startsWith('bar/') && op.v !== undefined && from.has(op.k)) {
        const { pos: _a, ...a } = from.get(op.k) as Record<string, unknown>;
        const { pos: _b, ...b } = op.v as Record<string, unknown>;
        if (JSON.stringify(a) === JSON.stringify(b)) continue;
      }
      changedBars.add(owner.slice(2));
    } else if (owner.startsWith('p:')) changedPatterns.add(owner.slice(2));
    else other.push(describeKey(op.k, from.get(op.k), op.v));
  }
  const bars: number[] = [];
  writtenBars(draft).forEach((wb, i) => {
    const bar = getIn(draft, wb.barPath) as Bar;
    const usesPattern = Object.values(bar.tracks ?? {}).some((e) => e.pattern !== undefined && changedPatterns.has(e.pattern));
    if ((bar.id && changedBars.has(bar.id)) || usesPattern) bars.push(i + 1);
  });
  const draftIds = new Set(draft.sections.flatMap((s) => s.bars.map((b) => b.id)));
  const removedBars = base.sections.flatMap((s) => s.bars).filter((b) => b.id && !draftIds.has(b.id)).length;
  return { bars, removedBars, other: [...new Set(other.filter(Boolean))] };
}

function describeKey(k: string, before: unknown, after: unknown): string {
  const [kind, id] = k.split('/');
  const name = (v: unknown) => ((v as { name?: string } | undefined)?.name ?? id) as string;
  if (kind === 'song' || kind === 'meta') {
    if (after === undefined) return `${id} removed`;
    if (before === undefined) return `${id} ${str(after)}`;
    return `${id} ${str(before)} → ${str(after)}`;
  }
  if (kind === 'track') {
    if (before === undefined) return `new track: ${name(after)}`;
    if (after === undefined) return `track removed: ${name(before)}`;
    const { pos: _a, ...a } = before as Record<string, unknown>;
    const { pos: _b, ...b } = after as Record<string, unknown>;
    return JSON.stringify(a) === JSON.stringify(b) ? 'tracks reordered' : `track changed: ${name(after)}`;
  }
  if (kind === 'section') {
    if (before === undefined) return `new section: ${name(after)}`;
    if (after === undefined) return `section removed: ${name(before)}`;
    const { pos: _a, ...a } = before as Record<string, unknown>;
    const { pos: _b, ...b } = after as Record<string, unknown>;
    return JSON.stringify(a) === JSON.stringify(b) ? 'sections reordered' : `section changed: ${name(after)}`;
  }
  if (kind === 'arrangement') return 'arrangement changed';
  return '';
}

/**
 * Where the band changed what the draft changes since the draft started: keys the draft sets
 * whose live value no longer is base's. Returns the written bars (1-based, in `live`) and
 * whether any song-wide value (tempo, a track, …) is affected. Accepting overwrites those.
 */
export function draftOverlap(base: Song, draft: Song, live: KeyMap, liveSong: Song): { bars: number[]; other: boolean; count: number } {
  const from = project(assignBarIds(base), live);
  const to = project(assignBarIds(draft), live);
  const barIds = new Set<string>();
  let other = false;
  let count = 0;
  for (const op of diff(from, to)) {
    if (sameJson(live.get(op.k), from.get(op.k))) continue;
    // Both the band and the draft made it the same: nothing is overwritten.
    if (sameJson(live.get(op.k), op.v)) continue;
    count++;
    const owner = ownerOf(op.k);
    if (owner.startsWith('b:')) barIds.add(owner.slice(2));
    else other = true;
  }
  const bars: number[] = [];
  writtenBars(liveSong).forEach((wb, i) => {
    const id = (getIn(liveSong, wb.barPath) as Bar).id;
    if (id && barIds.has(id)) bars.push(i + 1);
  });
  return { bars, other, count };
}

/** "5–8, 13" for [5, 6, 7, 8, 13]. */
export function barRanges(bars: readonly number[]): string {
  const sorted = [...new Set(bars)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    out.push(j === i ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  return out.join(', ');
}
