// Pitch edits over a selection (or the note under the caret): transpose by semitones, and move
// notes to a neighbouring string at the same pitch. Rhythm never changes, so each bar is opened
// and closed as is; ties that no longer join the same pitch are dropped by close's repair.

import type { Beat, Note, Song } from '../schema.ts';
import { KEYS_RANGE, parsePitch, pitchName } from '../tuning.ts';
import { TECHNIQUES } from '../constants.ts';
import { locate, trackOf } from './locate.ts';
import { EXCLUSIVE, toggleTechnique } from './notes.ts';
import { close, open } from './rhythm.ts';
import { spans, type Range } from './selection.ts';
import { EditError, type Caret, type EditResult } from './types.ts';

interface Strings {
  /** Open-string MIDI pitch per string, 1-based like Note.s (index 0 unused). */
  open: number[];
  maxFret: number;
}

function stringsOf(song: Song, trackId: string): Strings {
  const t = trackOf(song, trackId);
  if (t.kind !== 'guitar' && t.kind !== 'bass') throw new EditError('Only guitar and bass tracks can be transposed here.');
  return { open: [0, ...(t.tuning ?? []).map((p) => parsePitch(p) ?? 0)], maxFret: t.frets ?? 24 };
}

/** A beat's notes after the edit; throw EditError to refuse the whole edit. */
type NotesFn = (notes: Note[], beat: Beat) => Note[];

/** Apply `fn` to every beat with notes in the range, bar by bar. Rhythm is left alone. */
function mapRange(song: Song, r: Range, fn: NotesFn): Song {
  let s = song;
  for (const { bar, first, last } of spans(song, r)) {
    const caret = { trackId: r.trackId, bar, beat: first, string: 1 };
    const ctx = open(s, caret, {});
    let changed = false;
    const beats = ctx.beats.map((b, i) => {
      if (i < first || i > last || b.rest || !b.notes?.length) return b;
      const notes = fn(b.notes, b);
      if (notes === b.notes) return b;
      changed = true;
      return { ...b, notes: [...notes].sort((x, y) => x.s - y.s) };
    });
    if (changed) s = close(ctx, beats, caret, 0).song;
  }
  return s;
}

const pointRange = (c: Caret): Range => ({ trackId: c.trackId, from: { bar: c.bar, beat: c.beat }, to: { bar: c.bar, beat: c.beat } });

/** Where the edit applies: the selection, or just the note under the caret. */
function target(caret: Caret, range: Range | null): { r: Range; only: number | null } {
  return range ? { r: range, only: null } : { r: pointRange(caret), only: caret.string };
}

/**
 * Transpose by `semitones`. A note stays on its string where the new fret fits; otherwise it moves
 * to the nearest free string that can play it. If any note has nowhere to go, nothing changes.
 * Dead notes (x) stay as they are.
 */
export function transpose(song: Song, caret: Caret, range: Range | null, semitones: number): EditResult {
  if (trackOf(song, caret.trackId).kind === 'keys') return transposeKeys(song, caret, range, semitones);
  const st = stringsOf(song, caret.trackId);
  const { r, only } = target(caret, range);
  let moved = 0;
  let caretString = caret.string;
  const s = mapRange(song, r, (notes) => {
    const mine = notes.filter((n) => n.f !== 'x' && (only === null || n.s === only));
    if (!mine.length) return notes;
    const pitchOf = (n: Note) => st.open[n.s]! + (n.f as number) + semitones;
    const fret = (n: Note, s: number) => pitchOf(n) - st.open[s]!;
    const playable = (n: Note, s: number) => s >= 1 && s < st.open.length && fret(n, s) >= 0 && fret(n, s) <= st.maxFret;
    // Notes that fit on their own string stay there; the rest take the nearest free string.
    const used = new Set(notes.filter((n) => !mine.includes(n) || playable(n, n.s)).map((n) => n.s));
    const to = new Map<Note, number>();
    for (const n of mine) {
      if (playable(n, n.s)) {
        to.set(n, n.s);
        continue;
      }
      const near = Array.from({ length: st.open.length * 2 }, (_, i) => n.s + (i % 2 ? -1 : 1) * Math.ceil((i + 1) / 2));
      const s = near.find((s) => !used.has(s) && playable(n, s));
      if (s === undefined)
        throw new EditError(`Can't transpose: no free string can play that note ${semitones > 0 ? 'higher' : 'lower'} (string ${n.s}).`);
      used.add(s);
      to.set(n, s);
    }
    moved += mine.length;
    return notes.map((n) => {
      const s = to.get(n);
      if (s === undefined) return n;
      if (only !== null) caretString = s;
      if (s === n.s) return { ...n, f: fret(n, s) };
      const { bend: _b, ...rest } = n; // a bend belongs to the string it was written on
      return { ...rest, s, f: fret(n, s) };
    });
  });
  if (!moved) throw new EditError(range ? 'No notes in the selection.' : 'No note under the caret.');
  return { song: s, caret: { ...caret, string: caretString }, firstChangedBar: r.from.bar };
}

/**
 * Move notes to the next string up (`-1`, toward string 1) or down (`+1`) at the same pitch,
 * as a guitarist re-fingers a phrase. Refused when a note's target string is missing, taken by
 * another note of the beat, or can't reach the pitch.
 */
export function moveToString(song: Song, caret: Caret, range: Range | null, dir: -1 | 1): EditResult {
  const st = stringsOf(song, caret.trackId);
  const { r, only } = target(caret, range);
  let moved = 0;
  const s = mapRange(song, r, (notes) => {
    const picked = notes.filter((n) => n.f !== 'x' && (only === null || n.s === only));
    if (!picked.length) return notes;
    const stay = new Set(notes.filter((n) => !picked.includes(n)).map((n) => n.s));
    const out = notes.filter((n) => !picked.includes(n));
    for (const n of picked) {
      const to = n.s + dir;
      const f = st.open[n.s]! + (n.f as number) - (st.open[to] ?? NaN);
      if (to < 1 || to >= st.open.length) throw new EditError(`String ${n.s} has no string ${dir < 0 ? 'above' : 'below'} it.`);
      if (stay.has(to)) throw new EditError(`String ${to} already has a note there.`);
      if (!(f >= 0 && f <= st.maxFret)) throw new EditError(`String ${to} can't play that pitch.`);
      out.push({ ...n, s: to, f });
      moved++;
    }
    return out;
  });
  if (!moved) throw new EditError(range ? 'No notes in the selection.' : 'No note under the caret.');
  return { song: s, caret: only === null ? caret : { ...caret, string: caret.string + dir }, firstChangedBar: r.from.bar };
}

/**
 * Transpose keys: every pitch in the range (or the caret row's pitch) moves by `semitones`, spelled
 * with sharps. Refused when a pitch would leave the keyboard (A0–C8). The caret follows its pitch.
 */
function transposeKeys(song: Song, caret: Caret, range: Range | null, semitones: number): EditResult {
  const { r } = target(caret, range);
  // Keys rows run from C8 (row 1) down, so a pitch `semitones` higher is that many rows up.
  const caretMidi = KEYS_RANGE.max + 1 - caret.string;
  let moved = 0;
  let s = song;
  for (const { bar, first, last } of spans(song, r)) {
    const at = { trackId: r.trackId, bar, beat: first, string: 1 };
    const ctx = open(s, at, {});
    let changed = false;
    const beats = ctx.beats.map((b, i) => {
      if (i < first || i > last || b.rest || !b.pitches?.length) return b;
      const picked = (p: string) => range !== null || parsePitch(p) === caretMidi;
      if (!b.pitches.some(picked)) return b;
      const pitches = b.pitches.map((p) => {
        if (!picked(p)) return p;
        const m = parsePitch(p)! + semitones;
        if (m < KEYS_RANGE.min || m > KEYS_RANGE.max) throw new EditError(`Can't transpose: ${p} would go off the keyboard (A0–C8).`);
        moved++;
        return pitchName(m);
      });
      // Two notes landing on one key become one; keep each key's first spelling, low to high.
      const byKey = new Map<number, string>();
      for (const p of pitches) if (!byKey.has(parsePitch(p)!)) byKey.set(parsePitch(p)!, p);
      changed = true;
      return { ...b, pitches: [...byKey].sort((a, z) => a[0] - z[0]).map(([, p]) => p) };
    });
    if (changed) s = close(ctx, beats, at, 0).song;
  }
  if (!moved) throw new EditError(range ? 'No notes in the selection.' : 'No note under the caret.');
  return { song: s, caret: range ? caret : { ...caret, string: caret.string - semitones }, firstChangedBar: r.from.bar };
}

/** Techniques that apply to every note of a beat, not just the one under the caret. */
const BEAT_WIDE = new Set(['pm', 'lr']);

/**
 * Toggle a technique over a selection: if every note in it has the technique it comes off all of
 * them, otherwise it goes on all of them. With no selection this is the note under the caret,
 * except palm mute and let ring, which follow the caret's note across the whole beat.
 */
export function toggleTechniqueRange(song: Song, caret: Caret, range: Range | null, token: string): EditResult {
  let decider: Note | null = null;
  if (!range) {
    if (!BEAT_WIDE.has(token)) return toggleTechnique(song, caret, token);
    // Palm mute and let ring read as one mark over the beat's whole chord: toggling it on one string
    // while the others keep it would leave the tab saying "P.M." with the toolbar button off.
    const note = locate(song, caret).beat.notes?.find((n) => n.s === caret.string);
    if (!note) return toggleTechnique(song, caret, token);
    range = pointRange(caret);
    decider = note;
  }
  if (!(token in TECHNIQUES)) throw new EditError(`Unknown technique "${token}".`);
  stringsOf(song, caret.trackId); // guitar/bass only
  const group = EXCLUSIVE.find((g) => g.includes(token)) ?? [token];
  let all = true;
  let any = false;
  mapRange(song, range, (notes) => {
    for (const n of notes) {
      any = true;
      if (!n.tech?.includes(token)) all = false;
    }
    return notes;
  });
  if (!any) throw new EditError('No notes in the selection.');
  if (decider) all = !!decider.tech?.includes(token);
  const s = mapRange(song, range, (notes) =>
    notes.map((n) => {
      const { tech: _t, ...rest } = n;
      const tech = all ? (n.tech ?? []).filter((t) => t !== token) : [...(n.tech ?? []).filter((t) => !group.includes(t)), token];
      return tech.length ? { ...rest, tech } : rest;
    }),
  );
  return { song: s, caret, firstChangedBar: range.from.bar };
}
