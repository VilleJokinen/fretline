// Rhythm edits. Every bar stays exactly full: time freed by an edit becomes rests at that spot
// (or at the end of the bar), and time an edit needs is taken from the beats after it. Notes
// that lose their place are counted in `dropped`, so the UI can say what went.
//
// Tuplet runs (consecutive beats with the same ratio, which the validator requires to be whole
// groups) are taken or removed as a unit, and their beats' durations can only change by
// removing the tuplet first.

import type { Beat, Song } from '../schema.ts';
import { DURATIONS, barUnits, beatUnits, restValuesFor } from '../timing.ts';
import { validateSnapshot } from '../validate.ts';
import { firstBarUsing, locate } from './locate.ts';
import { materialize } from './materialize.ts';
import { getIn, setIn, updateIn } from './tree.ts';
import { EditError, type Caret, type EditOptions, type EditResult } from './types.ts';

export interface RhythmResult extends EditResult {
  /** Beats with notes that were removed to make room. */
  dropped: number;
}

const units = (b: Beat) => beatUnits(b);
export const sum = (bs: Beat[]) => bs.reduce((n, b) => n + units(b), 0);
const sameRatio = (a: Beat, b: Beat) => !!a.tuplet && !!b.tuplet && a.tuplet[0] === b.tuplet[0] && a.tuplet[1] === b.tuplet[1];
export const sounding = (b: Beat) => !b.rest && !!(b.notes?.length || b.drums?.length || b.pitches?.length);

/** [start, end) of the tuplet run around index i, or [i, i + 1] for a plain beat. */
export function runAt(beats: Beat[], i: number): [number, number] {
  if (!beats[i]?.tuplet) return [i, i + 1];
  let a = i;
  let z = i + 1;
  while (a > 0 && sameRatio(beats[a - 1]!, beats[i]!)) a--;
  while (z < beats.length && sameRatio(beats[z]!, beats[i]!)) z++;
  return [a, z];
}

/** Rests for a span, exact or an EditError. */
function rests(span: number): Beat[] {
  const ds = restValuesFor(span);
  const out: Beat[] = ds.map((d) => ({ d, rest: true }));
  if (sum(out) !== span) throw new EditError("That length can't be filled with rests.");
  return out;
}

/**
 * Take `need` units from the beats starting at index `from`: whole beats (whole tuplet runs) are
 * removed, and a partly taken one is replaced by rests for what's left of it.
 */
export function take(beats: Beat[], from: number, need: number): { beats: Beat[]; dropped: number } {
  const out = beats.slice(0, from);
  let dropped = 0;
  let j = from;
  while (need > 0 && j < beats.length) {
    const [, z] = runAt(beats, j);
    const run = beats.slice(j, z);
    const u = sum(run);
    dropped += run.filter(sounding).length;
    if (u <= need) need -= u;
    else {
      out.push(...rests(u - need));
      need = 0;
    }
    j = z;
  }
  if (need > 0) throw new EditError("It doesn't fit in the bar.");
  return { beats: [...out, ...beats.slice(j)], dropped };
}

/** Remove beats from the end (whole runs) until the bar is no longer than `total`, then pad with rests. */
export function fitToBar(beats: Beat[], total: number): { beats: Beat[]; dropped: number } {
  const out = [...beats];
  let dropped = 0;
  while (sum(out) > total) {
    const [a] = runAt(out, out.length - 1);
    dropped += out.splice(a).filter(sounding).length;
  }
  return { beats: [...out, ...rests(total - sum(out))], dropped };
}

/** Expand every `times` so each rendered beat is one entry (the chord stays on the first copy). */
export const explode = (beats: Beat[]): Beat[] =>
  beats.flatMap((b) => {
    const n = b.times ?? 1;
    if (n === 1) return [b];
    const { times: _t, chord, ...plain } = b;
    return Array.from({ length: n }, (_, k): Beat => (k === 0 && chord !== undefined ? { ...plain, chord } : { ...plain }));
  });

export interface BarCtx {
  song: Song;
  beatsPath: string;
  beats: Beat[];
  index: number;
  total: number;
  firstChangedBar: number;
}

/** Make the caret's bar (track) a plain list of beats, one per rendered beat. */
export function open(song: Song, caret: Caret, opts: EditOptions): BarCtx {
  const m = materialize(song, caret, opts);
  const beats = explode(getIn(m.song, m.beatsPath) as Beat[]);
  const loc = locate(m.song, caret, m.bars);
  return {
    song: m.song,
    beatsPath: m.beatsPath,
    beats,
    index: caret.beat,
    total: barUnits(loc.bar.timeSignature),
    firstChangedBar: firstBarUsing(m.bars, m.beatsPath),
  };
}

/** Ties that a rhythm edit broke (a tied note whose predecessor moved or went) lose their tie. */
export function repair(song: Song): Song {
  const text = JSON.stringify(song);
  if (!text.includes('"tie":true')) return song;
  for (const d of validateSnapshot(song).diagnostics) {
    if (d.code !== 'E042') continue;
    song = updateIn(song, d.path, (n) => {
      const { tie: _t, ...rest } = n as { tie?: boolean };
      return rest;
    });
  }
  return song;
}

export function close(ctx: BarCtx, beats: Beat[], caret: Caret, dropped: number): RhythmResult {
  if (sum(beats) !== ctx.total) throw new EditError('Internal: bar length changed.');
  const written = setIn(ctx.song, ctx.beatsPath, beats);
  const song = repair(written);
  const n = beats.length;
  return {
    song,
    caret: { ...caret, beat: Math.max(0, Math.min(n - 1, caret.beat)) },
    firstChangedBar: song === written ? ctx.firstChangedBar : 0,
    dropped,
  };
}

/**
 * Set a beat's note value and dots. Longer takes time from the following beats; shorter leaves
 * rests right after it. A beat that would cross the barline is refused.
 */
export function setDuration(song: Song, caret: Caret, d: number, dots = 0, opts: EditOptions = {}): RhythmResult {
  if (!(DURATIONS as readonly number[]).includes(d) || dots < 0 || dots > 2)
    throw new EditError(`Unsupported duration 1/${d}${'.'.repeat(dots)}.`);
  const ctx = open(song, caret, opts);
  const beat = ctx.beats[ctx.index]!;
  if (beat.tuplet) throw new EditError('Remove the tuplet before changing this beat’s length.');
  const next: Beat = { ...beat, d };
  if (dots) next.dots = dots;
  else delete next.dots;
  const before = units(beat);
  const after = units(next);
  const start = sum(ctx.beats.slice(0, ctx.index));
  if (start + after > ctx.total) throw new EditError("It doesn't fit in the bar.");
  const list = [...ctx.beats];
  list[ctx.index] = next;
  if (after > before) {
    const t = take(list, ctx.index + 1, after - before);
    return close(ctx, t.beats, caret, t.dropped);
  }
  // Only plain rests after the beat: refill the bar's end in one go, so repeated splits read
  // ¼ ½ rather than ⅛ ¼ ⅛ ¼.
  const tail = list.slice(ctx.index + 1);
  if (tail.every(plainRest)) return close(ctx, [...list.slice(0, ctx.index + 1), ...rests(ctx.total - start - after)], caret, 0);
  list.splice(ctx.index + 1, 0, ...rests(before - after));
  return close(ctx, list, caret, 0);
}

const plainRest = (b: Beat) => !!b.rest && Object.keys(b).every((k) => k === 'd' || k === 'dots' || k === 'rest');

/** Insert a rest before the caret's beat; the bar's end makes room. */
export function insertRest(song: Song, caret: Caret, d: number, dots = 0, opts: EditOptions = {}): RhythmResult {
  const ctx = open(song, caret, opts);
  const [a] = runAt(ctx.beats, ctx.index);
  const rest: Beat = { d, rest: true };
  if (dots) rest.dots = dots;
  if (units(rest) > ctx.total) throw new EditError("It doesn't fit in the bar.");
  const list = [...ctx.beats.slice(0, a), rest, ...ctx.beats.slice(a)];
  const f = fitToBar(list, ctx.total);
  return close(ctx, f.beats, { ...caret, beat: a }, f.dropped);
}

/** Remove the caret's beat (its whole tuplet run); the bar is padded with rests at the end. */
export function deleteBeat(song: Song, caret: Caret, opts: EditOptions = {}): RhythmResult {
  const ctx = open(song, caret, opts);
  const [a, z] = runAt(ctx.beats, ctx.index);
  const dropped = ctx.beats.slice(a, z).filter(sounding).length;
  const list = [...ctx.beats.slice(0, a), ...ctx.beats.slice(z)];
  return close(ctx, [...list, ...rests(ctx.total - sum(list))], { ...caret, beat: a }, dropped);
}

/**
 * Turn the caret's beat into the first beat of a tuplet group of its note value (a triplet 8th
 * group spans two plain 8ths), taking the rest of the span from the following beats. With null,
 * the caret's tuplet run becomes plain beats of the same value, keeping the first ones' content.
 */
export function setTuplet(song: Song, caret: Caret, ratio: [number, number] | null, opts: EditOptions = {}): RhythmResult {
  const ctx = open(song, caret, opts);
  const beat = ctx.beats[ctx.index]!;
  if (ratio === null) {
    if (!beat.tuplet) return close(ctx, ctx.beats, caret, 0);
    const [a, z] = runAt(ctx.beats, ctx.index);
    const run = ctx.beats.slice(a, z);
    const span = sum(run);
    const plain: Beat[] = [];
    for (const b of run) {
      const { tuplet: _t, ...p } = b;
      if (sum(plain) + units(p) > span) break;
      plain.push(p);
    }
    const kept = [...plain, ...rests(span - sum(plain))];
    const dropped = run.slice(plain.length).filter(sounding).length;
    return close(ctx, [...ctx.beats.slice(0, a), ...kept, ...ctx.beats.slice(z)], { ...caret, beat: a }, dropped);
  }
  if (beat.tuplet) throw new EditError('This beat is already in a tuplet; remove it first.');
  if (beat.dots) throw new EditError('Remove the dot before making a tuplet.');
  const [num, den] = ratio;
  const group: Beat[] = [
    { ...beat, tuplet: [num, den] },
    ...Array.from({ length: num - 1 }, (): Beat => ({ d: beat.d, rest: true, tuplet: [num, den] })),
  ];
  const span = sum(group);
  const start = sum(ctx.beats.slice(0, ctx.index));
  if (start + span > ctx.total) throw new EditError("The tuplet group doesn't fit in the bar.");
  const list = [...ctx.beats];
  list.splice(ctx.index, 1, ...group);
  const t = take(list, ctx.index + group.length, span - units(beat));
  return close(ctx, t.beats, caret, t.dropped);
}
