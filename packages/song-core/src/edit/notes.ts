// Note and beat-property edits. Each returns a new Song (structural sharing) and never
// leaves the song invalid: the property tests in test/edit-property.test.ts hold every op to that.

import { TECHNIQUES } from '../constants.ts';
import type { Beat, Bend, Note, Song } from '../schema.ts';
import type { ExpandedBar } from '../expand.ts';
import { firstBarUsing, locate, moveCaret, previousBeat, trackOf } from './locate.ts';
import { materialize } from './materialize.ts';
import { validateSnapshot } from '../validate.ts';
import { getIn, setIn, updateIn } from './tree.ts';
import { EditError, type Caret, type EditOptions, type EditResult } from './types.ts';

/** EditResult plus the written bars it was made with: valid for navigation while the rhythm is unchanged. */
type Step = EditResult & { bars: ExpandedBar[] };

/** Replace the beat under the caret with `fn(beat)`. */
function editBeat(song: Song, caret: Caret, opts: EditOptions, fn: (beat: Beat) => Beat, bars?: ExpandedBar[]): Step {
  const m = materialize(song, caret, opts, bars);
  const before = getIn(m.song, m.beatPath) as Beat;
  const after = fn(before);
  return { song: setIn(m.song, m.beatPath, after), caret, firstChangedBar: firstBarUsing(m.bars, m.beatPath), bars: m.bars };
}

function editNote(song: Song, caret: Caret, opts: EditOptions, fn: (note: Note) => Note, bars?: ExpandedBar[]): Step {
  return editBeat(
    song,
    caret,
    opts,
    (beat) => {
      const i = beat.notes?.findIndex((n) => n.s === caret.string) ?? -1;
      if (i < 0) throw new EditError(`No note on string ${caret.string} here.`);
      const notes = [...beat.notes!];
      notes[i] = fn(notes[i]!);
      return { ...beat, notes };
    },
    bars,
  );
}

const done = ({ bars: _b, ...r }: Step): EditResult => r;

const noteAt = (song: Song, caret: Caret): Note | undefined => locate(song, caret).beat.notes?.find((n) => n.s === caret.string);

/** The authored note under `caret`, read from `song` through `bars` (which may predate `song`'s note content). */
function noteVia(song: Song, bars: ExpandedBar[], caret: Caret): Note | undefined {
  const beat = locate(song, caret, bars).beat;
  if (!beat.src.path) return undefined; // generated rest
  return (getIn(song, beat.src.path) as Beat | undefined)?.notes?.find((n) => n.s === caret.string);
}

/**
 * Notes tied forward from the caret must keep the same fret: follow the tie chain and set it.
 * With fret null or "x", the first tied note loses its tie instead (the note it continued is gone).
 * Note edits never change the rhythm, so the step's bars stay valid for walking the beats.
 */
function fixTiesAfter(res: Step, fret: number | 'x' | null): Step {
  let cur = res.caret;
  for (let guard = 0; guard < 4096; guard++) {
    const next = moveCaret(res.song, cur, 'nextBeat', res.bars);
    if (!next) return res;
    const n = noteVia(res.song, res.bars, next);
    if (!n?.tie) return res;
    const untie = fret === null || fret === 'x';
    const step = untie
      ? editNote(res.song, next, {}, ({ tie: _t, ...rest }) => rest, res.bars)
      : editNote(res.song, next, {}, (note) => ({ ...note, f: fret }), res.bars);
    res = { ...step, caret: res.caret, firstChangedBar: Math.min(res.firstChangedBar, step.firstChangedBar) };
    if (untie) return res;
    cur = next;
  }
  return res;
}

const hasTie = (song: Song) =>
  song.sections.some((sec) =>
    sec.bars.some((b) => Object.values(b.tracks ?? {}).some((t) => t.beats?.some((x) => x.notes?.some((n) => n.tie)))),
  ) || Object.values(song.patterns ?? {}).some((p) => p.beats.some((x) => x.notes?.some((n) => n.tie)));

/** Paths of tied notes the validator rejects (E042), e.g. a tie at the start of a repeated section. */
function brokenTies(song: Song): string[] {
  if (!hasTie(song)) return [];
  return validateSnapshot(song)
    .diagnostics.filter((d) => d.code === 'E042')
    .map((d) => d.path);
}

/**
 * The forward walk in fixTiesAfter follows written order. Played order also wraps from the end of
 * a repeated section to its start, so anything that walk missed loses its tie here (the note keeps
 * its fret and is simply struck again).
 */
function repairTies(step: EditResult | Step): EditResult {
  const res = 'bars' in step ? done(step) : step;
  let song = res.song;
  for (const path of brokenTies(song))
    song = updateIn(song, path, (n) => {
      const { tie: _t, ...rest } = n as Note;
      return rest;
    });
  return song === res.song ? res : { ...res, song, firstChangedBar: 0 };
}

function checkTrack(song: Song, caret: Caret) {
  const t = trackOf(song, caret.trackId);
  if (t.kind !== 'guitar' && t.kind !== 'bass') throw new EditError(`${t.name} has no strings or frets.`);
  const strings = t.tuning?.length ?? 0;
  if (caret.string < 1 || caret.string > strings) throw new EditError(`String ${caret.string} doesn't exist on ${t.name}.`);
  return t;
}

/** Put a fret (or a dead note) on the caret's string. A rest becomes a note; an existing note keeps its techniques. */
export function setFret(song: Song, caret: Caret, fret: number | 'x', opts: EditOptions = {}): EditResult {
  const track = checkTrack(song, caret);
  const max = track.frets ?? 24;
  if (fret !== 'x' && (!Number.isInteger(fret) || fret < 0 || fret > max)) throw new EditError(`Fret ${fret} is out of range (0–${max}).`);
  const res = editBeat(song, caret, opts, (beat) => {
    const { rest: _r, ...b } = beat;
    const notes = [...(b.notes ?? [])];
    const i = notes.findIndex((n) => n.s === caret.string);
    if (i >= 0) {
      const { tie, ...old } = notes[i]!;
      // A tie only survives if the fret didn't change.
      notes[i] = tie && old.f === fret ? { ...old, tie } : { ...old, f: fret };
      // A dead note can't be bent.
      if (fret === 'x') delete notes[i]!.bend;
    } else notes.push({ s: caret.string, f: fret });
    notes.sort((a, z) => a.s - z.s);
    return { ...b, notes };
  });
  return repairTies(fixTiesAfter(res, fret));
}

const NOTE_ONLY_BEAT_PROPS = ['pick', 'tremolo', 'whammy'] as const;

/** Remove the note on the caret's string. The last note removed turns the beat into a rest. */
export function deleteNote(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  checkTrack(song, caret);
  if (!noteAt(song, caret)) return { song, caret, firstChangedBar: caret.bar };
  const res = editBeat(song, caret, opts, (beat) => {
    const notes = (beat.notes ?? []).filter((n) => n.s !== caret.string);
    if (notes.length) return { ...beat, notes };
    const { notes: _n, ...b } = beat;
    for (const k of NOTE_ONLY_BEAT_PROPS) delete b[k];
    return { ...b, rest: true };
  });
  return repairTies(fixTiesAfter(res, null));
}

/** Turn the whole beat into a rest. */
export function makeRest(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const before = locate(song, caret).beat;
  if (before.rest) return { song, caret, firstChangedBar: caret.bar };
  const strings = (before.notes ?? []).map((n) => n.s);
  let res = editBeat(song, caret, opts, (beat) => {
    const { notes: _n, drums: _d, pitches: _p, accent: _a, flam: _f, ...b } = beat;
    for (const k of NOTE_ONLY_BEAT_PROPS) delete b[k];
    return { ...b, rest: true };
  });
  for (const s of strings) {
    const step = fixTiesAfter({ ...res, caret: { ...caret, string: s } }, null);
    res = { ...step, firstChangedBar: Math.min(res.firstChangedBar, step.firstChangedBar) };
  }
  return repairTies({ ...res, caret });
}

/** Techniques that can't be on one note together. */
export const EXCLUSIVE: string[][] = [
  ['h', 'sl', 'ss'],
  ['slideInBelow', 'slideInAbove'],
  ['slideOutDown', 'slideOutUp'],
  ['v', 'vw'],
  ['nh', 'ah', 'ph', 'th'],
  ['ac', 'hac'],
];

/** Toggle a technique token on the note under the caret. Turning one on clears its exclusive siblings. */
export function toggleTechnique(song: Song, caret: Caret, token: string, opts: EditOptions = {}): EditResult {
  if (!(token in TECHNIQUES)) throw new EditError(`Unknown technique "${token}".`);
  checkTrack(song, caret);
  return done(
    editNote(song, caret, opts, (note) => {
      const has = note.tech?.includes(token);
      const group = EXCLUSIVE.find((g) => g.includes(token)) ?? [token];
      const tech = has ? note.tech!.filter((t) => t !== token) : [...(note.tech ?? []).filter((t) => !group.includes(t)), token];
      const { tech: _t, ...rest } = note;
      return tech.length ? { ...rest, tech } : rest;
    }),
  );
}

/** Set or clear (null) the bend on the note under the caret. */
export function setBend(song: Song, caret: Caret, bend: Bend | null, opts: EditOptions = {}): EditResult {
  checkTrack(song, caret);
  return done(
    editNote(song, caret, opts, ({ bend: _b, ...note }) => {
      if (bend && note.f === 'x') throw new EditError("A dead note can't be bent.");
      return bend ? { ...note, bend } : note;
    }),
  );
}

/** The order the bend key steps through. */
export const BEND_CYCLE: (Bend | null)[] = [
  { type: 'half' },
  { type: 'full' },
  { type: 'bendRelease', amount: 'full' },
  { type: 'prebend', amount: 'full' },
  null,
];

export function cycleBend(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const cur = JSON.stringify(noteAt(song, caret)?.bend ?? null);
  const i = BEND_CYCLE.findIndex((b) => JSON.stringify(b) === cur);
  return setBend(song, caret, BEND_CYCLE[(i + 1) % BEND_CYCLE.length]!, opts);
}

/**
 * Tie the note on the caret's string to the previous beat. Like Guitar Pro, the tied note takes
 * the previous note's fret, and notes tied onwards from it follow. Toggling again removes the tie.
 */
export function toggleTie(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  checkTrack(song, caret);
  const cur = noteAt(song, caret);
  if (cur?.tie) return done(editNote(song, caret, opts, ({ tie: _t, ...n }) => n));
  const prev = previousBeat(song, caret);
  const src = prev && !prev.rest ? prev.notes?.find((n) => n.s === caret.string) : undefined;
  if (!src || src.f === 'x') throw new EditError(`Nothing to tie to on string ${caret.string} in the previous beat.`);
  const res = editBeat(song, caret, opts, (beat) => {
    const { rest: _r, ...b } = beat;
    const notes = (b.notes ?? []).filter((n) => n.s !== caret.string);
    const old = b.notes?.find((n) => n.s === caret.string);
    notes.push({ ...(old ?? { s: caret.string }), f: src.f, tie: true });
    notes.sort((a, z) => a.s - z.s);
    return { ...b, notes };
  });
  const out = fixTiesAfter(res, src.f);
  const here = `${materialize(out.song, caret).beatPath}/notes/`;
  if (brokenTies(out.song).some((p) => p.startsWith(here)))
    throw new EditError(`Can't tie here: on the repeat, the note before it on string ${caret.string} is different.`);
  return repairTies(out);
}

export type BeatProps = Partial<Pick<Beat, 'chord' | 'pick' | 'tremolo' | 'dynamic' | 'text' | 'whammy'>>;

/** Set beat-level properties; a key set to undefined is removed. Note-only properties need a note. */
export function setBeatProps(song: Song, caret: Caret, props: BeatProps, opts: EditOptions = {}): EditResult {
  const t = trackOf(song, caret.trackId);
  if (t.kind !== 'guitar' && t.kind !== 'bass')
    for (const k of NOTE_ONLY_BEAT_PROPS) if (props[k] !== undefined) throw new EditError(`${k} only applies to guitar and bass tracks.`);
  return done(
    editBeat(song, caret, opts, (beat) => {
      const out: Beat = { ...beat };
      for (const [k, v] of Object.entries(props) as [keyof BeatProps, unknown][]) {
        if (v === undefined) delete out[k];
        else {
          if (beat.rest && (NOTE_ONLY_BEAT_PROPS as readonly string[]).includes(k)) throw new EditError(`A rest can't have ${k}.`);
          (out as Record<string, unknown>)[k] = v;
        }
      }
      return out;
    }),
  );
}
