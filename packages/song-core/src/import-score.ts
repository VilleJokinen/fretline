// alphaTab Score → Song JSON: the converter behind "Edit a Guitar Pro / MusicXML song".
//
// Separate entry point (`@fretline/song-core/import-score`) like roundtrip.ts, so the core
// stays free of alphaTab. Works on any Score alphaTab can load (GP 3–8, MusicXML, alphaTex).
//
// What is kept: tracks (guitar, bass, drums, keys), tunings and capo, the first voice of the
// first staff, rhythm (durations, dots, tuplets), ties, the techniques Song JSON has tokens
// for, bends, whammy, dynamics, chord names, text, tempo and time signature changes, section
// names, repeats, alternate endings and jumps (the play order becomes the arrangement).
// What is not: further voices and staves, grace notes, lyrics, fingering, slides that
// alphaTab marks as pick slides, and anything else Song JSON has no field for. Each loss is
// counted in `warnings`.

import * as alphaTab from '@coderline/alphatab';
import {
  BEND_AMOUNTS,
  BEND_PRESETS,
  DEFAULT_INSTRUMENT,
  DRUM_PIECES,
  DYNAMICS,
  ID_PATTERNS,
  LIMITS,
  type InstrumentName,
  type TrackKind,
} from './constants.ts';
import type { Beat, Bend, Note, Section, Song, Track, Whammy } from './schema.ts';
import { barUnits, beatUnits, isValidDuration, isValidTuplet, restValuesFor, TIME_SIGNATURE_DENOMINATORS } from './timing.ts';
import { pitchName, STRING_COUNTS, KEYS_RANGE } from './tuning.ts';
import { validate, type ValidationResult } from './validate.ts';

const M = alphaTab.model;

export interface ImportOptions {
  /** Title when the file has none (usually the file name without extension). */
  title?: string;
}

export interface ImportResult {
  /** A song that passed `validate` without errors. */
  song: Song;
  /** What could not be carried over, one line each, most important first. */
  warnings: string[];
}

/** The file can't become a Song JSON song; `message` is for the user. */
export class ImportError extends Error {
  constructor(
    message: string,
    readonly validation?: ValidationResult,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Counts a kind of loss; the total is reported once. `{n}` is the count; `{s}`, `{were}` and `{have}` agree with it. */
class Losses {
  private readonly counts = new Map<string, number>();
  private readonly order: string[] = [];
  add(what: string, n = 1) {
    if (!this.counts.has(what)) this.order.push(what);
    this.counts.set(what, (this.counts.get(what) ?? 0) + n);
  }
  lines(): string[] {
    return this.order.map((k) => {
      const n = this.counts.get(k)!;
      return k
        .replace('{n}', String(n))
        .replace('{s}', n === 1 ? '' : 's')
        .replace('{were}', n === 1 ? 'was' : 'were')
        .replace('{have}', n === 1 ? 'has' : 'have');
    });
  }
}

/**
 * Text from the score as plain text. alphaTab's MusicXML importer writes every space in titles,
 * artists and part names as a no-break space (U+00A0) and tabs as two; Song JSON keeps ordinary
 * spaces, so a title can be searched and matched as typed.
 */
const plain = (s: string | undefined | null): string => (s ?? '').replace(/[\u00a0\u2007\u202f]/g, ' ').trim();

const slug = (s: string, max: number): string => {
  const base = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base.slice(0, max).replace(/-+$/, '');
};

/** A unique id matching `pattern`, derived from `name`, falling back to `fallback`. */
function uniqueId(name: string, fallback: string, pattern: RegExp, max: number, used: Set<string>): string {
  let base = slug(name, max - 3);
  if (!base || !/^[a-z]/.test(base)) base = fallback;
  let id = base;
  for (let n = 2; used.has(id) || !pattern.test(id); n++) id = `${base}-${n}`.slice(0, max);
  used.add(id);
  return id;
}

// ── Instruments ─────────────────────────────────────────────────────────────

function instrumentFor(kind: TrackKind, program: number): InstrumentName {
  if (kind === 'drums') return 'drums';
  if (kind === 'guitar') {
    if (program >= 24 && program <= 31)
      return (
        [
          'nylon_guitar',
          'acoustic_guitar',
          'jazz_guitar',
          'clean_guitar',
          'muted_guitar',
          'overdrive_guitar',
          'distortion_guitar',
          'distortion_guitar',
        ] as const
      )[program - 24]!;
    return DEFAULT_INSTRUMENT.guitar;
  }
  if (kind === 'bass') {
    if (program === 32) return 'acoustic_bass';
    if (program === 33) return 'finger_bass';
    if (program === 34) return 'pick_bass';
    if (program === 35) return 'fretless_bass';
    if (program === 36 || program === 37) return 'slap_bass';
    if (program === 38 || program === 39) return 'synth_bass';
    return DEFAULT_INSTRUMENT.bass;
  }
  if (program >= 4 && program <= 5) return 'electric_piano';
  if (program >= 16 && program <= 23) return 'organ';
  if (program >= 40 && program <= 55) return 'strings';
  if (program >= 80 && program <= 87) return 'synth_lead';
  if (program >= 88 && program <= 95) return 'pad';
  return 'piano';
}

/** Which Song JSON kind a staff becomes; null when it can't be represented. */
function kindOf(track: alphaTab.model.Track, staff: alphaTab.model.Staff): TrackKind | null {
  if (staff.isPercussion) return 'drums';
  const program = track.playbackInfo.program;
  const strings = staff.tuning.length;
  if (strings === 0) return 'keys';
  // Guitar Pro files give every pitched track a guitar tuning, pianos and strings too. What tells
  // those apart is that they show no tablature and don't sound like a guitar or a bass.
  if (!staff.showTablature && (program < 24 || program > 39)) return 'keys';
  const bassProgram = program >= 32 && program <= 39;
  const lowest = Math.min(...staff.tuning);
  if (bassProgram || (strings <= 5 && lowest < 36)) {
    return strings >= STRING_COUNTS.bass.min && strings <= STRING_COUNTS.bass.max ? 'bass' : null;
  }
  if (strings >= STRING_COUNTS.guitar.min && strings <= STRING_COUNTS.guitar.max) return 'guitar';
  if (strings >= STRING_COUNTS.bass.min && strings <= STRING_COUNTS.bass.max) return 'bass';
  return null;
}

// ── Drums ───────────────────────────────────────────────────────────────────

/** GM percussion note → Song JSON drum piece. */
const DRUM_BY_MIDI: Record<number, string> = (() => {
  const m: Record<number, string> = {};
  for (const [name, n] of Object.entries(DRUM_PIECES)) m[n] = name;
  Object.assign(m, {
    35: 'kick',
    40: 'snare',
    39: 'snareRim',
    41: 'tomFloor',
    48: 'tomMid',
    59: 'ride',
    58: 'tomFloor',
    54: 'hhPedal',
    // Other GM hits are left out of the table: they are dropped and counted.
  });
  return m;
})();

// ── Rhythm ──────────────────────────────────────────────────────────────────

/** Song JSON note value of an alphaTab duration, or null when it has none (breve, 128th). */
const durationOf = (d: alphaTab.model.Duration): number | null => {
  const n = d as number;
  return isValidDuration(n) ? n : null;
};

interface DraftBeat {
  beat: Beat;
  /** Length in units. */
  units: number;
}

const restBeats = (units: number): DraftBeat[] => restValuesFor(units).map((d) => ({ beat: { d, rest: true }, units: beatUnits({ d }) }));

/**
 * Make a bar's beats add up to exactly `want` units: pad with rests (before the beats for a
 * pickup bar), or cut from the end. Tuplet groups that are not complete are flattened first
 * because the validator rejects them (E011).
 */
function fitBar(beats: DraftBeat[], want: number, anacrusis: boolean, losses: Losses): DraftBeat[] {
  // Incomplete tuplet groups: consecutive beats with the same ratio must fill whole spans.
  for (let i = 0; i < beats.length;) {
    const t = beats[i]!.beat.tuplet;
    if (!t) {
      i++;
      continue;
    }
    let j = i;
    let sum = 0;
    let smallest = 0;
    while (j < beats.length && beats[j]!.beat.tuplet && beats[j]!.beat.tuplet![0] === t[0] && beats[j]!.beat.tuplet![1] === t[1]) {
      sum += beats[j]!.units;
      smallest = Math.max(smallest, beats[j]!.beat.d);
      j++;
    }
    const span = beatUnits({ d: smallest }) * t[1];
    if (sum % span !== 0) {
      losses.add('{n} incomplete tuplet group{s} written as plain notes');
      for (let k = i; k < j; k++) {
        const b = beats[k]!.beat;
        delete b.tuplet;
        beats[k]!.units = beatUnits(b);
      }
    }
    i = j;
  }
  let total = beats.reduce((n, b) => n + b.units, 0);
  if (total === want) return beats;
  losses.add('{n} bar{s} with the wrong length {were} padded or cut to fit');
  if (total < want) {
    const pad = restBeats(want - total);
    const padded = anacrusis ? [...pad, ...beats] : [...beats, ...pad];
    total = padded.reduce((n, b) => n + b.units, 0);
    if (total === want) return padded;
    // The gap is not a sum of plain note values (odd tuplets): give up on this bar's notes.
    return restBeats(want);
  }
  const out: DraftBeat[] = [];
  let used = 0;
  for (const b of beats) {
    if (used + b.units > want) break;
    out.push(b);
    used += b.units;
  }
  return [...out, ...restBeats(want - used)];
}

// ── Notes and beats ─────────────────────────────────────────────────────────

const BEND_VALUE_MAX = LIMITS.bendMaxQuarterTones;

/** Rising offsets in 0–60, values clamped, at most 16 points. */
function cleanPoints(points: { offset: number; value: number }[], min: number, max: number): [number, number][] | null {
  const out: [number, number][] = [];
  let last = -1;
  for (const p of points) {
    const offset = Math.min(60, Math.max(0, Math.round(p.offset)));
    if (offset < last) continue;
    last = offset;
    const value = Math.min(max, Math.max(min, Math.round(p.value)));
    const prev = out.at(-1);
    if (prev && prev[0] === offset && prev[1] === value) continue; // to-alphatex pads with repeats
    out.push([offset, value]);
  }
  if (out.length > 16) out.length = 16;
  return out.length >= 2 ? out : null;
}

const presetFor = (v: number) => BEND_PRESETS.find((p) => BEND_AMOUNTS[p] === v);

function bendOf(n: alphaTab.model.Note): Bend | undefined {
  if (n.bendType === M.BendType.None || !n.bendPoints?.length) return undefined;
  const pts = cleanPoints(n.bendPoints, 0, BEND_VALUE_MAX);
  if (!pts) return undefined;
  const [a, b, c, d] = pts as [number, number][];
  if (pts.length === 2 && a![0] === 0 && b![0] === 60) {
    if (a![1] === 0 && presetFor(b![1])) return { type: presetFor(b![1])! };
    if (a![1] > 0 && a![1] === b![1] && presetFor(a![1])) return { type: 'prebend', amount: presetFor(a![1])! };
  }
  if (
    pts.length === 4 &&
    a![0] === 0 &&
    a![1] === 0 &&
    b![0] === 20 &&
    c![0] === 40 &&
    d![0] === 60 &&
    b![1] === c![1] &&
    d![1] === 0 &&
    presetFor(b![1])
  )
    return { type: 'bendRelease', amount: presetFor(b![1])! };
  return { type: 'custom', points: pts };
}

function whammyOf(beat: alphaTab.model.Beat): Whammy | undefined {
  if (!beat.whammyBarPoints?.length) return undefined;
  const pts = cleanPoints(beat.whammyBarPoints, LIMITS.whammyMin, LIMITS.whammyMax);
  if (!pts) return undefined;
  if (pts.length === 2 && pts[0]![0] === 0 && pts[0]![1] === 0 && pts[1]![0] === 60 && pts[1]![1] !== 0)
    return { type: 'dive', amount: pts[1]![1] };
  if (
    pts.length === 3 &&
    pts[0]![0] === 0 &&
    pts[0]![1] === 0 &&
    pts[1]![0] === 30 &&
    pts[2]![0] === 60 &&
    pts[2]![1] === 0 &&
    pts[1]![1] !== 0
  )
    return { type: 'dip', amount: pts[1]![1] };
  return { type: 'custom', points: pts };
}

function techniquesOf(n: alphaTab.model.Note, losses: Losses): string[] {
  const t: string[] = [];
  if (n.isPalmMute) t.push('pm');
  if (n.isLetRing) t.push('lr');
  if (n.isHammerPullOrigin) t.push('h');
  switch (n.slideOutType) {
    case M.SlideOutType.Legato:
      t.push('sl');
      break;
    case M.SlideOutType.Shift:
      t.push('ss');
      break;
    case M.SlideOutType.OutUp:
      t.push('slideOutUp');
      break;
    case M.SlideOutType.OutDown:
      t.push('slideOutDown');
      break;
    case M.SlideOutType.None:
      break;
    default:
      losses.add('{n} pick slide{s} left out');
  }
  if (n.slideInType === M.SlideInType.IntoFromBelow) t.push('slideInBelow');
  else if (n.slideInType === M.SlideInType.IntoFromAbove) t.push('slideInAbove');
  if (n.vibrato === M.VibratoType.Slight) t.push('v');
  else if (n.vibrato === M.VibratoType.Wide) t.push('vw');
  if (n.isGhost) t.push('g');
  if (n.accentuated === M.AccentuationType.Normal) t.push('ac');
  else if (n.accentuated === M.AccentuationType.Heavy) t.push('hac');
  if (n.isStaccato) t.push('st');
  switch (n.harmonicType) {
    case M.HarmonicType.Natural:
      t.push('nh');
      break;
    case M.HarmonicType.Artificial:
      t.push('ah');
      break;
    case M.HarmonicType.Pinch:
      t.push('ph');
      break;
    case M.HarmonicType.Tap:
      t.push('th');
      break;
    case M.HarmonicType.None:
      break;
    default:
      losses.add('{n} semi or feedback harmonic{s} written as plain notes');
  }
  // Left-hand taps are marked on the note, right-hand ones on the whole beat.
  if (n.isLeftHandTapped || n.beat.tap) t.push('tap');
  return t;
}

interface TrackCtx {
  track: Track;
  kind: TrackKind;
  staff: alphaTab.model.Staff;
  articulations: alphaTab.model.InstrumentArticulation[];
  /** Last dynamic written, so `dynamic` appears only where it changes. */
  dynamic: number;
}

function beatOf(b: alphaTab.model.Beat, ctx: TrackCtx, losses: Losses): DraftBeat | null {
  const rawD = durationOf(b.duration);
  if (b.graceType !== M.GraceType.None) {
    losses.add('{n} grace note{s} left out');
    return null;
  }
  if (rawD === null) {
    losses.add('{n} beat{s} shorter than a 64th or longer than a whole note {were} cut to fit the bar');
    return null;
  }
  const out: Beat = { d: rawD };
  if (b.dots === 1 || b.dots === 2) out.dots = b.dots;
  else if (b.dots > 2) losses.add('{n} beat{s} with more than 2 dots written with 2');
  if (b.dots > 2) out.dots = 2;
  if (b.tupletNumerator > 0 && b.tupletDenominator > 0) {
    const t: [number, number] = [b.tupletNumerator, b.tupletDenominator];
    if (isValidTuplet(t)) out.tuplet = t;
    else losses.add('{n} unusual tuplet{s} written as plain notes');
  }

  // Notes by kind.
  const notes = b.notes;
  if (ctx.kind === 'guitar' || ctx.kind === 'bass') {
    const count = ctx.staff.tuning.length;
    const list: Note[] = [];
    const seen = new Set<number>();
    for (const n of notes) {
      const s = count - n.string + 1;
      if (s < 1 || s > count || seen.has(s)) {
        losses.add('{n} note{s} that did not fit a string {were} left out');
        continue;
      }
      seen.add(s);
      const note: Note = { s, f: n.isDead ? 'x' : Math.max(0, n.fret) };
      if (typeof note.f === 'number' && note.f > (ctx.track.frets ?? 24)) {
        losses.add('{n} note{s} above the last fret {were} left out');
        continue;
      }
      if (n.isTieDestination && n.tieOrigin) {
        note.tie = true;
        note.f = n.tieOrigin.isDead ? 'x' : n.tieOrigin.fret;
      } else {
        const tech = techniquesOf(n, losses);
        if (tech.length) note.tech = tech;
        const bend = !n.isDead ? bendOf(n) : undefined;
        if (bend) note.bend = bend;
      }
      list.push(note);
    }
    list.sort((x, y) => x.s - y.s);
    if (list.length) out.notes = list;
    else out.rest = true;
  } else if (ctx.kind === 'drums') {
    const pieces: string[] = [];
    for (const n of notes) {
      const midi = ctx.articulations[n.percussionArticulation]?.outputMidiNumber;
      const piece = midi === undefined ? undefined : DRUM_BY_MIDI[midi];
      if (!piece) {
        losses.add('{n} drum hit{s} on instruments Song JSON has no name for {were} left out');
        continue;
      }
      if (!pieces.includes(piece)) pieces.push(piece);
    }
    if (pieces.length) out.drums = pieces;
    else out.rest = true;
    if (notes.some((n) => n.accentuated !== M.AccentuationType.None) && pieces.length) out.accent = true;
  } else {
    const pitches: number[] = [];
    for (const n of notes) {
      const midi = n.realValue;
      if (midi < KEYS_RANGE.min || midi > KEYS_RANGE.max) {
        losses.add('{n} key{s} outside the keyboard range {were} left out');
        continue;
      }
      if (!pitches.includes(midi)) pitches.push(midi);
    }
    pitches.sort((x, y) => x - y);
    if (pitches.length) out.pitches = pitches.map(pitchName);
    else out.rest = true;
  }

  if (!out.rest) {
    if (b.pickStroke === M.PickStroke.Down) out.pick = 'down';
    else if (b.pickStroke === M.PickStroke.Up) out.pick = 'up';
    const marks = b.tremoloPicking?.marks;
    if (marks && ctx.kind !== 'drums' && ctx.kind !== 'keys') {
      const tp = ([8, 16, 32] as const)[marks - 1];
      if (tp) out.tremolo = tp;
    }
    const wh = ctx.kind === 'guitar' || ctx.kind === 'bass' ? whammyOf(b) : undefined;
    if (wh) out.whammy = wh;
  }
  const dy = b.dynamics as number;
  if (dy !== ctx.dynamic && dy >= 0 && dy < DYNAMICS.length && !out.rest) {
    out.dynamic = DYNAMICS[dy];
    ctx.dynamic = dy;
  }
  const chord = plain(b.chord?.name);
  if (chord && chord.length <= 24 && !out.rest && ctx.kind !== 'drums') out.chord = chord;
  const text = plain(b.text);
  if (text) out.text = text.slice(0, 200);
  return { beat: out, units: beatUnits(out) };
}

/** Beats of one bar of one track; null when the bar is silent (one full-bar rest). */
function barBeats(bar: alphaTab.model.Bar | undefined, ctx: TrackCtx, want: number, anacrusis: boolean, losses: Losses): Beat[] | null {
  const voice = bar?.voices[0];
  const drafts: DraftBeat[] = [];
  if (voice && !voice.isEmpty) {
    for (const b of voice.beats) {
      const d = beatOf(b, ctx, losses);
      if (d) drafts.push(d);
    }
  }
  const fitted = fitBar(drafts, want, anacrusis, losses);
  if (fitted.every((d) => d.beat.rest && !d.beat.text)) return null;
  return fitted.map((d) => d.beat);
}

// ── Whole score ─────────────────────────────────────────────────────────────

interface Segment {
  /** Master bar indices, in order. */
  first: number;
  last: number;
  name: string;
}

export function scoreToSong(score: alphaTab.model.Score, options: ImportOptions = {}): ImportResult {
  const losses = new Losses();
  if (!score.tracks.length || !score.masterBars.length) throw new ImportError('the file has no tracks or bars');

  // Tracks.
  const trackCtx: TrackCtx[] = [];
  const ids = new Set<string>();
  let skipped = 0;
  let extraStaves = 0;
  for (const t of score.tracks) {
    const staff = t.staves[0];
    if (!staff) continue;
    const kind = kindOf(t, staff);
    if (!kind) {
      skipped++;
      continue;
    }
    if (trackCtx.length >= LIMITS.maxTracks) {
      skipped++;
      continue;
    }
    if (t.staves.length > 1) extraStaves++;
    const name = (plain(t.name) || plain(t.shortName)).slice(0, 40) || (kind === 'drums' ? 'Drums' : `Track ${trackCtx.length + 1}`);
    const track: Track = {
      id: uniqueId(
        name,
        kind === 'drums' ? 'drums' : kind === 'bass' ? 'bass' : kind === 'keys' ? 'keys' : 'gtr',
        ID_PATTERNS.track,
        24,
        ids,
      ),
      name,
      kind,
      instrument: instrumentFor(kind, t.playbackInfo.program),
    };
    if (kind === 'guitar' || kind === 'bass') {
      track.tuning = staff.tuning.map(pitchName);
      if (staff.capo > 0) track.capo = Math.min(12, staff.capo);
    }
    const volume = Math.min(1, Math.max(0, t.playbackInfo.volume / 16));
    const pan = Math.min(1, Math.max(-1, (t.playbackInfo.balance - 8) / 8));
    if (Math.abs(volume - 0.8) > 0.001) track.volume = Math.round(volume * 100) / 100;
    if (Math.abs(pan) > 0.001) track.pan = Math.round(pan * 100) / 100;
    trackCtx.push({ track, kind, staff, articulations: t.percussionArticulations ?? [], dynamic: 5 });
  }
  if (skipped)
    losses.add(`${skipped} track{s} left out (a string count Song JSON doesn't support, or more than ${LIMITS.maxTracks} tracks)`);
  if (extraStaves) losses.add('{n} track{s} {have} more than one staff; only the first is imported', extraStaves);
  if (!trackCtx.length)
    throw new ImportError('none of the tracks can be imported (Song JSON needs guitar with 6–8 strings, bass with 4–6, keys or drums)');

  // Play order, with repeats, endings and jumps as alphaTab plays them.
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    settings,
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  generator.generate();
  const played = generator.tickLookup.masterBars;
  const order = played.map((p) => p.masterBar.index);
  if (!order.length) throw new ImportError('the file has no playable bars');
  if (order.length > LIMITS.maxExpandedBars)
    throw new ImportError(`the song plays ${order.length} bars with its repeats; Song JSON allows ${LIMITS.maxExpandedBars}`);

  // Segments: runs of master bars that are always played together, in order. A section
  // starts a new one, and so does every jump (a run that doesn't continue at index + 1).
  const cuts = new Set<number>([0]);
  for (const mb of score.masterBars) if (mb.section) cuts.add(mb.index);
  order.forEach((idx, k) => {
    if (k === 0 || idx !== order[k - 1]! + 1) cuts.add(idx);
    if (k + 1 < order.length && order[k + 1] !== idx + 1) cuts.add(idx + 1);
  });
  cuts.add(order[order.length - 1]! + 1);
  const total = score.masterBars.length;
  // Master bars never played (an unreachable ending) are dropped from the song.
  const playedSet = new Set(order);
  const sorted = [...cuts].filter((c) => c <= total).sort((a, b) => a - b);
  const chunk = Math.max(16, Math.ceil(total / 60));
  const segments: Segment[] = [];
  const segmentAt = new Map<number, number>();
  const hasSections = score.masterBars.some((m) => m.section);
  let partNo = 0;
  for (let i = 0; i + 1 < sorted.length || (i < sorted.length && sorted[i]! < total); i++) {
    const start = sorted[i]!;
    const end = (sorted[i + 1] ?? total) - 1;
    if (start > end || !playedSet.has(start)) continue;
    // Cut the run where a bar was never played.
    let last = start;
    while (last < end && playedSet.has(last + 1)) last++;
    for (let a = start; a <= last;) {
      const b = Math.min(last, a + Math.min(LIMITS.maxSections, hasSections ? 64 : chunk) - 1);
      const text = plain(score.masterBars[a]!.section?.text);
      const name = text || (a === start && segments.length === 0 ? (hasSections ? 'Intro' : 'Part 1') : `Part ${++partNo + 1}`);
      segmentAt.set(a, segments.length);
      segments.push({ first: a, last: b, name: name.slice(0, 40) });
      a = b + 1;
    }
  }
  if (segments.length > LIMITS.maxSections) {
    throw new ImportError(
      `the song has ${segments.length} separate parts once its repeats and jumps are laid out; Song JSON allows ${LIMITS.maxSections}`,
    );
  }
  // Which segment each played master bar run belongs to, in play order.
  const sequence: number[] = [];
  for (let k = 0; k < order.length;) {
    const seg = segmentAt.get(order[k]!);
    if (seg === undefined) throw new ImportError('could not lay out the song’s repeats');
    sequence.push(seg);
    k += segments[seg]!.last - segments[seg]!.first + 1;
  }
  // Part names that repeat get a number; ids are unique.
  const sectionIds = new Set<string>();
  const nameCount = new Map<string, number>();
  const occurrences = new Map<number, number>();
  for (const s of sequence) occurrences.set(s, (occurrences.get(s) ?? 0) + 1);

  // Tempo and time signature per segment, from the first time it is played.
  const firstPlayed = new Map<number, number>();
  order.forEach((idx, k) => {
    if (!firstPlayed.has(idx)) firstPlayed.set(idx, k);
  });
  const tempoAt = (idx: number): number => {
    const p = played[firstPlayed.get(idx) ?? 0];
    const t = p?.tempoChanges[0]?.tempo ?? score.tempo;
    if (p && p.tempoChanges.length > 1) losses.add('{n} bar{s} with a tempo change inside the bar use the first tempo');
    return Math.min(400, Math.max(20, Math.round(t)));
  };
  const tsOf = (idx: number): Song['timeSignature'] => {
    const mb = score.masterBars[idx]!;
    const d = (TIME_SIGNATURE_DENOMINATORS as readonly number[]).includes(mb.timeSignatureDenominator) ? mb.timeSignatureDenominator : 4;
    if (d !== mb.timeSignatureDenominator) losses.add('{n} bar{s} with an unsupported time signature {were} written in 4/4 style');
    return [Math.min(32, Math.max(1, mb.timeSignatureNumerator)), d as Song['timeSignature'][1]];
  };

  const song: Song = {
    format: 'fretline.song',
    version: 1,
    meta: {
      title: (plain(score.title) || plain(options.title) || 'Imported song').slice(0, 120),
      author: 'import',
    },
    tempo: tempoAt(0),
    timeSignature: tsOf(0),
    tracks: trackCtx.map((c) => c.track),
    sections: [],
    arrangement: [],
  };
  const artist = plain(score.artist);
  if (artist) song.meta.artist = artist.slice(0, 120);

  // Sections in the order they are first played.
  const firstOrder = [...new Set(sequence)];
  const sectionOf = new Map<number, Section>();
  // What each bar should play at, for the carry-over check below.
  const meant = new Map<Section['bars'][number], { ts: Song['timeSignature']; tempo: number }>();
  let prevTempo = song.tempo;
  let prevTs = song.timeSignature;
  for (const si of firstOrder) {
    const seg = segments[si]!;
    const base = seg.name;
    const n = (nameCount.get(base) ?? 0) + 1;
    nameCount.set(base, n);
    const name = n === 1 ? base : `${base} ${n}`.slice(0, 40);
    const id = uniqueId(name, `part-${si + 1}`, ID_PATTERNS.section, 32, sectionIds);
    const section: Section = { id, name, bars: [] };
    const repeated = (occurrences.get(si) ?? 0) > 1;
    for (let idx = seg.first; idx <= seg.last; idx++) {
      const mb = score.masterBars[idx]!;
      const ts = tsOf(idx);
      const tempo = tempoAt(idx);
      const bar: Section['bars'][number] = {};
      const first = idx === seg.first;
      if (tempo !== prevTempo || (first && repeated && tempo !== song.tempo)) bar.tempo = tempo;
      if (
        ts[0] !== prevTs[0] ||
        ts[1] !== prevTs[1] ||
        (first && repeated && (ts[0] !== song.timeSignature[0] || ts[1] !== song.timeSignature[1]))
      )
        bar.timeSignature = ts;
      prevTempo = tempo;
      prevTs = ts;
      const want = barUnits(ts);
      const tracks: Record<string, { beats: Beat[] }> = {};
      for (const ctx of trackCtx) {
        const beats = barBeats(ctx.staff.bars[idx], ctx, want, mb.isAnacrusis, losses);
        if (beats) tracks[ctx.track.id] = { beats };
        if (ctx.staff.bars[idx]?.voices.slice(1).some((v) => !v.isEmpty)) losses.add('{n} bar{s} {have} a second voice that is left out');
      }
      if (Object.keys(tracks).length) bar.tracks = tracks;
      meant.set(bar, { ts, tempo });
      section.bars.push(bar);
    }
    sectionOf.set(si, section);
    song.sections.push(section);
  }
  // Arrangement: consecutive plays of one section fold into its repeat count.
  const arrangement: string[] = [];
  for (let k = 0; k < sequence.length;) {
    const si = sequence[k]!;
    let run = 1;
    while (k + run < sequence.length && sequence[k + run] === si) run++;
    const section = sectionOf.get(si)!;
    // `repeat` applies to the section wherever it is used: fold only when every play of it is
    // part of one run.
    if (run > 1 && run <= 16 && occurrences.get(si) === run) {
      section.repeat = run;
      arrangement.push(section.id);
    } else {
      for (let r = 0; r < run; r++) arrangement.push(section.id);
    }
    k += run;
  }
  // The arrangement is only needed when it differs from the sections in order.
  if (arrangement.length === song.sections.length && arrangement.every((id, i) => id === song.sections[i]!.id)) delete song.arrangement;
  else song.arrangement = arrangement;
  writeCarriedOver(song, meant);

  // Repair what the validator would refuse, then check.
  let result = validate(song);
  for (let pass = 0; pass < 3 && !result.ok; pass++) {
    let fixed = false;
    for (const d of result.diagnostics) {
      if (d.severity !== 'error') continue;
      if (d.code === 'E042') {
        const note = getPath(song, d.path) as Note | undefined;
        if (note?.tie) {
          delete note.tie;
          losses.add('{n} tie{s} at the start of a part or after a jump {were} written as new notes');
          fixed = true;
        }
      }
    }
    if (!fixed) break;
    result = validate(song);
  }
  if (!result.ok) {
    const first = result.diagnostics.find((d) => d.severity === 'error');
    throw new ImportError(`the converted song is not valid: ${first?.message ?? 'unknown error'}`, result);
  }
  return { song, warnings: losses.lines() };
}

/**
 * A bar without its own time signature takes the one before it in written order, and a bar
 * without its own tempo takes the one before it in played order. Sections are written in the
 * order they are first played, so a part played again after another one (a repeat or jump back)
 * would keep where that other part ended. Write the time signature or tempo out on each bar where
 * that differs from what the file has there.
 */
function writeCarriedOver(song: Song, meant: Map<Section['bars'][number], { ts: Song['timeSignature']; tempo: number }>): void {
  const byId = new Map(song.sections.map((s) => [s.id, s]));
  const entries = (song.arrangement ?? song.sections.map((s) => s.id)).map((id) => byId.get(id)!);
  let ts = song.timeSignature;
  for (const section of entries) {
    for (const bar of section.bars) {
      const want = meant.get(bar)!.ts;
      if (bar.timeSignature) ts = bar.timeSignature;
      else if (ts[0] !== want[0] || ts[1] !== want[1]) ts = bar.timeSignature = want;
    }
  }
  let tempo = song.tempo;
  for (const section of entries) {
    for (let pass = 0; pass < (section.repeat ?? 1); pass++) {
      for (const bar of section.bars) {
        const want = meant.get(bar)!.tempo;
        if (bar.tempo !== undefined) tempo = bar.tempo;
        else if (tempo !== want) tempo = bar.tempo = want;
      }
    }
  }
}

function getPath(root: unknown, ptr: string): unknown {
  let cur = root as Record<string, unknown> | undefined;
  for (const raw of ptr.split('/').slice(1)) {
    if (cur === undefined || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[raw.replace(/~1/g, '/').replace(/~0/g, '~')] as Record<string, unknown> | undefined;
  }
  return cur;
}
