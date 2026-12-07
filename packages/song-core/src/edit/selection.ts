// Range edits: a selection is a run of rendered beats on one track, from one (bar, beat) to
// another in written order. Copy keeps the beats bar by bar; paste overwrites from the caret,
// one copied bar into one target bar, so rhythm never crosses a barline. Like every edit, bars
// stay full: what doesn't fit is cut (and counted), and gaps become rests.

import type { Beat, Note, Song } from '../schema.ts';
import { beatsAt, trackOf, writtenBars } from './locate.ts';
import { close, fitToBar, open, runAt, sounding, sum, take } from './rhythm.ts';
import { EditError, type Caret, type EditResult } from './types.ts';

export interface BeatPos {
  bar: number;
  beat: number;
}

export interface Range {
  trackId: string;
  from: BeatPos;
  to: BeatPos;
}

/** Copied beats, one list per bar they came from. */
export interface Clip {
  kind: string;
  segments: Beat[][];
}

export interface RangeResult extends EditResult {
  /** Beats with notes that didn't fit (past the song's end, a bar's end, or a missing string). */
  dropped: number;
}

const before = (a: BeatPos, b: BeatPos) => a.bar < b.bar || (a.bar === b.bar && a.beat < b.beat);

/** The range between two carets on the same track, in written order. */
export function rangeOf(anchor: Caret, caret: Caret): Range {
  const [from, to] = before(caret, anchor) ? [caret, anchor] : [anchor, caret];
  return { trackId: caret.trackId, from: { bar: from.bar, beat: from.beat }, to: { bar: to.bar, beat: to.beat } };
}

/** Bar by bar: which beat indices of the range fall in each bar (tuplet groups taken whole). */
export function spans(song: Song, r: Range): { bar: number; first: number; last: number }[] {
  const bars = writtenBars(song);
  const out = [];
  for (let bar = r.from.bar; bar <= r.to.bar && bar < bars.length; bar++) {
    const beats = beatsAt(song, bars, r.trackId, bar).beats;
    const n = beats.length;
    // Tuplet groups are taken whole, so a copy or a clear never leaves half a group.
    const first = runAt(beats, bar === r.from.bar ? Math.min(r.from.beat, n - 1) : 0)[0];
    const last = runAt(beats, bar === r.to.bar ? Math.min(r.to.beat, n - 1) : n - 1)[1] - 1;
    out.push({ bar, first, last });
  }
  return out;
}

const plain = ({ units: _u, src: _s, ...b }: Beat & { units?: number; src?: unknown }): Beat => structuredClone(b) as Beat;

/** Copy the range's beats. */
export function copyRange(song: Song, r: Range): Clip {
  const bars = writtenBars(song);
  const kind = trackOf(song, r.trackId).kind;
  return {
    kind,
    segments: spans(song, r).map(({ bar, first, last }) =>
      beatsAt(song, bars, r.trackId, bar)
        .beats.slice(first, last + 1)
        .map(plain),
    ),
  };
}

/** A rest as long as the beat (tuplet kept, so tuplet groups stay whole). */
const restLike = (b: Beat): Beat => {
  const r: Beat = { d: b.d, rest: true };
  if (b.dots) r.dots = b.dots;
  if (b.tuplet) r.tuplet = b.tuplet;
  return r;
};

/** Turn the range's beats into rests of the same lengths (Delete, or the second half of Cut). */
export function clearRange(song: Song, r: Range): RangeResult {
  let s = song;
  let changed = 0;
  for (const { bar, first, last } of spans(song, r)) {
    const ctx = open(s, { trackId: r.trackId, bar, beat: first, string: 1 }, {});
    const beats = ctx.beats.map((b, i) => (i >= first && i <= last ? restLike(b) : b));
    s = close(ctx, beats, { trackId: r.trackId, bar, beat: first, string: 1 }, 0).song;
    changed++;
  }
  if (!changed) throw new EditError('Nothing is selected.');
  return { song: s, caret: { trackId: r.trackId, bar: r.from.bar, beat: r.from.beat, string: 1 }, firstChangedBar: r.from.bar, dropped: 0 };
}

/** Keep notes on strings the target track has; a beat left with none becomes a rest. */
function forStrings(beats: Beat[], strings: number): { beats: Beat[]; dropped: number } {
  let dropped = 0;
  const out = beats.map((b) => {
    if (!b.notes?.length) return b;
    const notes = b.notes.filter((n: Note) => n.s <= strings);
    if (notes.length === b.notes.length) return b;
    dropped++;
    if (notes.length) return { ...b, notes };
    const { notes: _n, pick: _p, tremolo: _t, whammy: _w, ...rest } = b;
    return { ...rest, rest: true };
  });
  return { beats: out, dropped };
}

/**
 * Paste a clip at the caret, overwriting. The first copied bar goes in from the caret's beat,
 * each further one into the next bar from its start. A copied bar longer than the room left is
 * cut at the barline; one shorter leaves the rest of the target bar as it was.
 */
export function pasteClip(song: Song, caret: Caret, clip: Clip): RangeResult {
  const track = trackOf(song, caret.trackId);
  if (track.kind !== clip.kind)
    throw new EditError(`These beats were copied from a ${clip.kind} track; paste them on a ${clip.kind} track.`);
  const strings = track.tuning?.length ?? 0;
  const nBars = writtenBars(song).length;
  let s = song;
  let dropped = 0;
  let firstChanged = caret.bar;
  for (let k = 0; k < clip.segments.length; k++) {
    const bar = caret.bar + k;
    const seg0 = clip.segments[k]!;
    if (bar >= nBars) {
      dropped += clip.segments.slice(k).flat().filter(sounding).length;
      break;
    }
    const at: Caret = { ...caret, bar, beat: k === 0 ? caret.beat : 0 };
    const ctx = open(s, at, {});
    const [index] = runAt(ctx.beats, at.beat);
    const room = ctx.total - sum(ctx.beats.slice(0, index));
    const strung = forStrings(seg0, strings);
    dropped += strung.dropped;
    let seg = strung.beats;
    if (sum(seg) > room) {
      const f = fitToBar(seg, room);
      dropped += f.dropped;
      seg = f.beats;
    }
    const t = take(ctx.beats, index, sum(seg));
    const beats = [...t.beats.slice(0, index), ...structuredClone(seg), ...t.beats.slice(index)];
    const r = close(ctx, beats, at, 0);
    s = r.song;
    firstChanged = Math.min(firstChanged, r.firstChangedBar);
  }
  return { song: s, caret, firstChangedBar: firstChanged, dropped };
}

/** Where a paste right after the range starts: the next beat, or the next bar's first. */
export function afterRange(song: Song, r: Range): Caret | null {
  const bars = writtenBars(song);
  const n = beatsAt(song, bars, r.trackId, r.to.bar).beats.length;
  const last = spans(song, r).at(-1)?.last ?? r.to.beat;
  if (last < n - 1) return { trackId: r.trackId, bar: r.to.bar, beat: last + 1, string: 1 };
  if (r.to.bar + 1 < bars.length) return { trackId: r.trackId, bar: r.to.bar + 1, beat: 0, string: 1 };
  return null;
}

/** Copy the range and paste it right after itself (overwriting what follows). */
export function duplicateRange(song: Song, r: Range): RangeResult {
  const at = afterRange(song, r);
  if (!at) throw new EditError('The selection ends the song; insert a bar after it first.');
  // A copy of whole bars goes bar for bar; a partial one continues from the next beat.
  return pasteClip(song, at, copyRange(song, r));
}

const sameRange = (a: Range, b: Range) =>
  a.trackId === b.trackId && a.from.bar === b.from.bar && a.from.beat === b.from.beat && a.to.bar === b.to.bar && a.to.beat === b.to.beat;

/**
 * Ctrl+A: the caret's bar, or when that bar is already the selection, every bar of the section
 * occurrence (the arrangement entry) the caret is in.
 */
export function selectAround(song: Song, caret: Caret, current: Range | null): Range {
  const bars = writtenBars(song);
  const last = (bar: number) => beatsAt(song, bars, caret.trackId, bar).beats.length - 1;
  const bar: Range = { trackId: caret.trackId, from: { bar: caret.bar, beat: 0 }, to: { bar: caret.bar, beat: last(caret.bar) } };
  if (!current || !sameRange(current, bar)) return bar;
  const occ = bars[caret.bar]?.occurrence;
  let a = caret.bar;
  let b = caret.bar;
  while (a > 0 && bars[a - 1]!.occurrence === occ) a--;
  while (b + 1 < bars.length && bars[b + 1]!.occurrence === occ) b++;
  return { trackId: caret.trackId, from: { bar: a, beat: 0 }, to: { bar: b, beat: last(b) } };
}

/** How many rendered beats the range covers. */
export function rangeBeats(song: Song, r: Range): number {
  return spans(song, r).reduce((n, s) => n + s.last - s.first + 1, 0);
}
