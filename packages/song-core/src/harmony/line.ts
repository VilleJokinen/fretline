// Harmony line op (docs/21, H2): write a harmony to a guitar or bass line, on a new track or over
// an existing one. Like every edit op it returns a new song and refuses (EditError) what it
// can't do.
//
// Each source note moves by an interval in *scale steps* of its section's scale, so a 3rd is
// major or minor depending on where it falls (the "intelligent harmonizer" model). Notes outside
// the scale move in parallel with the note before them (or rest). Pedal tones are doubled at the
// unison. On strong beats the harmony is checked against the chord and the melody: a minor 2nd
// or 9th is flagged (W114), or with `chordAware` moved to the nearest chord tone. A phrase that
// leaves the target's range is flipped an octave as a whole. The line is then fingered for the
// target tuning with `fingerPassage`, keeping legato pairs on one string where it can.
//
// The core takes a list of voices, so three-part harmony is two voices with two targets.

import { BEND_AMOUNTS, BEND_PRESETS, LEGATO_TECHNIQUES, LIMITS, type BendPreset } from '../constants.ts';
import type { Diagnostic } from '../diagnostics.ts';
import { addTrack } from '../edit/tracks.ts';
import { beatsAt, trackOf, writtenBars } from '../edit/locate.ts';
import { close, open, repair, runAt, sounding, sum, take } from '../edit/rhythm.ts';
import { spans, type Range } from '../edit/selection.ts';
import { EditError } from '../edit/types.ts';
import type { ExpandedBar, ExpandedBeat } from '../expand.ts';
import type { Beat, Bend, Note, Song, Track } from '../schema.ts';
import { UNITS_PER_QUARTER, restValuesFor } from '../timing.ts';
import { fingerPassage, type FingerGroup } from '../transcribe/fingering.ts';
import { parsePitch } from '../tuning.ts';
import { validate } from '../validate.ts';
import { analyzeChords, type ChordSpan } from './chords.ts';
import { analyzeKeys, keyName, parseKey, scaleOf, type Key } from './key.ts';
import { PRODUCT_NAME } from '../product.ts';

// ── Options and result ──────────────────────────────────────────────────────────────────────

/** Where a voice is written. */
export type HarmonyTarget = { new: true; name?: string } | { track: string; overwrite?: boolean };

export interface HarmonyVoice {
  /** Diatonic interval: 3 = a 3rd (2 scale steps), 6 = a 6th, 8 = an octave, 1 = unison. Default 3. */
  interval?: number;
  /** A fixed interval in semitones instead (parallel, ignores the scale). */
  semitones?: number;
  /** Default "above". */
  direction?: 'above' | 'below';
  /** Where this voice goes; defaults to `HarmonizeOptions.target` for the first voice, a new track for the others. */
  target?: HarmonyTarget;
}

export interface HarmonizeOptions {
  /** The melody track (guitar or bass). */
  source: string;
  /** The editor selection on the source track, or whole bars (0-based, inclusive). Default: the whole song. */
  range?: Range | { fromBar: number; toBar: number };
  /** One voice per harmony line; the UI sends one. Default: a 3rd above. */
  voices?: HarmonyVoice[];
  /** Where the (first) voice goes. Default: a new track. */
  target?: HarmonyTarget;
  /** Key overrides: one key for every section ("Am"), or per section id. Unset: the song's keys, else inferred. */
  key?: string | Record<string, string>;
  /** Move strong-beat notes that clash with the chord to the nearest chord tone (default false: only flag). */
  chordAware?: boolean;
  /** Double pedal tones at the unison instead of harmonizing them (default true). */
  keepPedalTones?: boolean;
  /** Notes outside the scale: move in parallel with the previous note, or rest (default "parallel"). */
  chromatic?: 'parallel' | 'rest';
}

export interface HarmonizeResult {
  song: Song;
  /** The track each voice was written to, in voice order. */
  tracks: string[];
  /** Tracks the op created. */
  created: string[];
  /** W114 clashes and W115 dropped notes, pointing at the harmony track. */
  warnings: Diagnostic[];
  /** Harmony notes left out (out of range or unplayable on the target). */
  dropped: number;
  /** Beats with notes that an overwrite replaced on existing targets. */
  overwritten: number;
  /** The key used per section the range touches. */
  keys: { sectionId: string; key: string; source: 'option' | 'section' | 'song' | 'inferred' }[];
  /** First written bar that changed. */
  firstChangedBar: number;
}

// ── Pitch rules (pure, exported for tests and the MCP tool) ──────────────────────────────────

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** `midi` moved `steps` scale steps in `scale` (pitch classes), or null when it isn't in the scale. */
export function scaleStep(midi: number, steps: number, scale: number[]): number | null {
  const s = [...new Set(scale)].sort((a, b) => a - b);
  const deg = s.indexOf(mod(midi, 12));
  if (deg < 0) return null;
  const idx = deg + steps;
  const oct = Math.floor(midi / 12) + Math.floor(idx / s.length);
  return oct * 12 + s[mod(idx, s.length)]!;
}

/** Signed scale steps of a voice (a 3rd above = +2), or null for a semitone voice. */
export function voiceSteps(v: HarmonyVoice): number | null {
  if (v.semitones !== undefined) return null;
  const n = v.interval ?? 3;
  if (!Number.isInteger(n) || n < 1 || n > 15) throw new EditError(`Interval ${n} isn't one ${PRODUCT_NAME} can harmonize (1–15).`);
  return (v.direction === 'below' ? -1 : 1) * (n - 1);
}

/** Semitones of a voice in a major scale: the fallback when a phrase starts on a chromatic note. */
function plainSemitones(v: HarmonyVoice): number {
  const dir = v.direction === 'below' ? -1 : 1;
  if (v.semitones !== undefined) return dir * Math.abs(v.semitones);
  const steps = (v.interval ?? 3) - 1;
  return dir * ([0, 2, 4, 5, 7, 9, 11][steps % 7]! + 12 * Math.floor(steps / 7));
}

/** Track name for a voice: "Harmony (3rds)", "Harmony (6ths below)", "Harmony (+5 st)". */
export function voiceName(v: HarmonyVoice): string {
  const below = v.direction === 'below' ? ' below' : '';
  if (v.semitones !== undefined) return `Harmony (${v.direction === 'below' ? '−' : '+'}${Math.abs(v.semitones)} st)`;
  const n = v.interval ?? 3;
  const word =
    n === 1
      ? 'unison'
      : n === 8
        ? 'octaves'
        : n === 15
          ? '2 octaves'
          : `${n}${n === 2 || n === 9 ? 'nds' : n === 3 || n === 10 ? 'rds' : 'ths'}`;
  return `Harmony (${word}${n === 1 ? '' : below})`;
}

// ── Reading the source ──────────────────────────────────────────────────────────────────────

interface SourceEvent {
  bar: number;
  sectionId: string;
  /** Rendered beat index in the source bar. */
  beatIndex: number;
  beat: ExpandedBeat;
  /** Offset in the bar, units. */
  offset: number;
  /** Start from the top of the written timeline, units. */
  start: number;
  units: number;
  /** The note harmonized: the highest pitched note of the beat. */
  note: Note | null;
  midi: number | null;
  /** Dead-note-only beat: copied as a dead note. */
  dead: Note | null;
  strong: boolean;
}

interface Segment {
  bar: number;
  /** JSON pointer of the authored bar: a section the arrangement plays twice is written once. */
  barPath: string;
  /** Offset of the first beat in the bar, units. */
  offset: number;
  events: SourceEvent[];
}

const openPitches = (t: Track): number[] => (t.tuning ?? []).map((p) => (parsePitch(p) ?? 0) + (t.capo ?? 0));

function toRange(song: Song, source: string, r: HarmonizeOptions['range']): Range {
  const n = writtenBars(song).length;
  if (r && 'trackId' in r) {
    if (r.trackId !== source) throw new EditError('The selection is on another track than the melody.');
    return r;
  }
  const from = r?.fromBar ?? 0;
  const to = r?.toBar ?? n - 1;
  if (!(from >= 0 && to < n && from <= to)) throw new EditError(`Bars ${from + 1}–${to + 1} aren't in the song (it has ${n}).`);
  return { trackId: source, from: { bar: from, beat: 0 }, to: { bar: to, beat: Number.MAX_SAFE_INTEGER } };
}

/** Strong beats: the downbeat, the middle of an even bar, each dotted beat of 6/8, 9/8, 12/8, and any note a beat or longer that starts on a beat. */
function isStrong(bar: ExpandedBar, offset: number, units: number): boolean {
  const [num, den] = bar.timeSignature as [number, number];
  const beat = (4 * UNITS_PER_QUARTER) / den;
  if (offset === 0) return true;
  if (den === 8 && num % 3 === 0 && num > 3) return offset % (3 * beat) === 0;
  if (offset % beat !== 0) return false;
  if (num % 2 === 0 && offset === (num / 2) * beat) return true;
  return units >= beat;
}

function readSource(song: Song, track: Track, r: Range): Segment[] {
  const bars = writtenBars(song);
  const opens = openPitches(track);
  const out: Segment[] = [];
  for (const { bar, first, last } of spans(song, r)) {
    const { bar: eb, beats } = beatsAt(song, bars, track.id, bar);
    let offset = sum(beats.slice(0, first));
    const seg: Segment = { bar, barPath: eb.barPath, offset, events: [] };
    for (let i = first; i <= last; i++) {
      const b = beats[i]!;
      let note: Note | null = null;
      let midi: number | null = null;
      let dead: Note | null = null;
      if (!b.rest)
        for (const n of b.notes ?? []) {
          if (n.f === 'x') {
            dead ??= n;
            continue;
          }
          const m = opens[n.s - 1]! + n.f;
          if (midi === null || m > midi) [note, midi] = [n, m];
        }
      seg.events.push({
        bar,
        sectionId: eb.sectionId,
        beatIndex: i,
        beat: b,
        offset,
        start: eb.startUnits + offset,
        units: b.units,
        note,
        midi,
        dead: note ? null : dead,
        strong: isStrong(eb, offset, b.units),
      });
      offset += b.units;
    }
    out.push(seg);
  }
  return out;
}

/**
 * The pedal tone of a passage: its lowest pitch when that pitch is at least a third of the notes,
 * played at least four times, between at least two other pitches. Null otherwise.
 */
export function findPedal(midis: number[]): number | null {
  if (midis.length < 6) return null;
  const low = Math.min(...midis);
  const count = midis.filter((m) => m === low).length;
  const others = new Set(midis.filter((m) => m !== low)).size;
  return count >= 4 && count >= midis.length / 3 && others >= 2 ? low : null;
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────

function restsFor(span: number): Beat[] {
  const out: Beat[] = restValuesFor(span).map((d) => ({ d, rest: true }));
  if (sum(out) !== span) throw new EditError("The harmony doesn't line up with the target track's rhythm there.");
  return out;
}

/** Put `seg` into `beats` at `offset` (units), overwriting what was there. */
function splice(beats: Beat[], offset: number, seg: Beat[]): { beats: Beat[]; at: number; overwritten: number } {
  let acc = 0;
  let j = 0;
  const head: Beat[] = [];
  while (j < beats.length) {
    const [, z] = runAt(beats, j);
    const u = sum(beats.slice(j, z));
    if (acc + u > offset) break;
    head.push(...beats.slice(j, z));
    acc += u;
    j = z;
  }
  let overwritten = 0;
  let rest = beats.slice(j);
  if (acc < offset) {
    // A beat (or tuplet run) straddles the start: it gives way to rests on both sides.
    const [, z] = runAt(beats, j);
    const run = beats.slice(j, z);
    overwritten += run.filter(sounding).length;
    head.push(...restsFor(offset - acc));
    rest = [...restsFor(acc + sum(run) - offset), ...beats.slice(z)];
  }
  const t = take(rest, 0, sum(seg));
  return { beats: [...head, ...seg, ...t.beats], at: head.length, overwritten: overwritten + t.dropped };
}

/** Bars (0-based, written order) where `trackId` has notes in the time `range` covers on its own track. */
export function hasNotesIn(song: Song, trackId: string, range: Range | { fromBar: number; toBar: number }, source?: string): number[] {
  trackOf(song, trackId);
  const src = 'trackId' in range ? range.trackId : (source ?? trackId);
  const r = toRange(song, src, range);
  const bars = writtenBars(song);
  const out: number[] = [];
  for (const { bar, first, last } of spans(song, r)) {
    const sb = beatsAt(song, bars, src, bar).beats;
    const from = sum(sb.slice(0, first));
    const to = from + sum(sb.slice(first, last + 1));
    let at = 0;
    for (const b of beatsAt(song, bars, trackId, bar).beats) {
      if (at < to && at + b.units > from && sounding(b)) {
        out.push(bar);
        break;
      }
      at += b.units;
    }
  }
  return out;
}

// ── The op ──────────────────────────────────────────────────────────────────────────────────

interface Placed {
  ev: SourceEvent;
  /** Harmony pitch, or null for a rest. */
  midi: number | null;
  tie: boolean;
  bend?: Bend;
  tech?: string[];
  clash?: string;
  /** Fingered note. */
  s?: number;
  f?: number;
  dropped?: boolean;
}

/** A preset bend amount in semitones (a quarter bend is half a semitone). */
const bendSemis = (p: BendPreset) => BEND_AMOUNTS[p] / 2;

/** The harmony bend for a source bend: target minus start, as the nearest preset (null: no bend left). */
function harmonyBend(bend: Bend, srcMidi: number, harmonyMidi: number, move: (m: number) => number | null): Bend | null {
  if (bend.type === 'custom') return bend;
  const preset = 'amount' in bend ? bend.amount : bend.type;
  const semis = bendSemis(preset as BendPreset);
  if (!Number.isInteger(semis)) return bend; // a quarter bend stays a quarter bend
  const target = move(srcMidi + semis);
  if (target === null) return bend;
  const quarter = (target - harmonyMidi) * 2;
  if (quarter <= 0) return null;
  const p = BEND_PRESETS.reduce((a, b) => (Math.abs(BEND_AMOUNTS[b] - quarter) < Math.abs(BEND_AMOUNTS[a] - quarter) ? b : a));
  return 'amount' in bend ? { ...bend, amount: p } : { type: p };
}

const NATURAL_HARMONIC_FRETS = new Set([3, 4, 5, 7, 9, 12, 16, 17, 19, 24]);

/**
 * Write a harmony line for `opts.source` (docs/21 "(a) Harmony line"). One undoable op: the
 * result's song has every voice written.
 */
export function harmonizeLine(song: Song, opts: HarmonizeOptions): HarmonizeResult {
  const source = trackOf(song, opts.source);
  if (source.kind !== 'guitar' && source.kind !== 'bass') throw new EditError('Harmonize works on guitar and bass tracks.');
  const voices = opts.voices?.length ? opts.voices : [{ interval: 3, direction: 'above' as const }];
  const range = toRange(song, source.id, opts.range);
  const segments = readSource(song, source, range);
  const events = segments.flatMap((s) => s.events);
  if (!events.some((e) => e.midi !== null)) throw new EditError('No notes to harmonize in the selection.');

  // Targets first, so a refusal comes before any work.
  const targets = voices.map((v, i) => v.target ?? (i === 0 ? opts.target : undefined) ?? { new: true as const });
  const newCount = targets.filter((t) => 'new' in t).length;
  if (song.tracks.length + newCount > LIMITS.maxTracks)
    throw new EditError(
      `A song can have at most ${LIMITS.maxTracks} tracks; this one has ${song.tracks.length}. Pick an existing track for the harmony.`,
    );
  const seen = new Set<string>();
  for (const t of targets) {
    if ('new' in t) continue;
    const tt = trackOf(song, t.track);
    if (tt.id === source.id) throw new EditError("The harmony can't go on the melody's own track.");
    if (tt.kind !== 'guitar' && tt.kind !== 'bass') throw new EditError(`"${tt.name}" isn't a guitar or bass track.`);
    if (seen.has(tt.id)) throw new EditError(`Two voices can't share "${tt.name}".`);
    seen.add(tt.id);
    if (!t.overwrite) {
      const busy = hasNotesIn(song, tt.id, range);
      if (busy.length)
        throw new EditError(
          `"${tt.name}" has notes in bar${busy.length > 1 ? 's' : ''} ${barList(busy)}. Overwrite them, or put the harmony on a new track.`,
        );
    }
  }

  // Scale per section.
  const keyed = analyzeKeys(song);
  const keyFor = new Map<string, { key: Key; source: HarmonizeResult['keys'][number]['source'] }>();
  for (const sec of keyed.sections) {
    const override = typeof opts.key === 'string' ? opts.key : opts.key?.[sec.sectionId];
    if (override !== undefined) {
      const k = parseKey(override);
      if (!k) throw new EditError(`"${override}" isn't a key ${PRODUCT_NAME} can read (write it like Am, F#, E dorian).`);
      keyFor.set(sec.sectionId, { key: k, source: 'option' });
    } else if (sec.key) keyFor.set(sec.sectionId, { key: sec.key, source: sec.source === 'none' ? 'inferred' : sec.source });
  }
  const chords = analyzeChords(song, { keys: keyed });
  const chordsByBar = new Map<number, ChordSpan[]>();
  for (const c of chords)
    if (c.root !== null && (c.source === 'label' || c.confidence >= 0.5))
      (chordsByBar.get(c.bar) ?? chordsByBar.set(c.bar, []).get(c.bar)!).push(c);
  const chordAt = (bar: number, start: number): ChordSpan | null =>
    chordsByBar.get(bar)?.find((c) => c.start <= start && start < c.start + c.units) ?? null;

  const pedal = opts.keepPedalTones === false ? null : findPedal(events.flatMap((e) => (e.midi === null ? [] : [e.midi])));

  // Phrases: split at rests, gaps between selected bars, and held notes (a half note or longer).
  const phrases: SourceEvent[][] = [];
  let cur: SourceEvent[] = [];
  let prevEnd = -1;
  for (const e of events) {
    const startsNew = e.midi === null || (cur.length && prevEnd !== e.start);
    if (startsNew && cur.length) {
      phrases.push(cur);
      cur = [];
    }
    if (e.midi !== null || e.dead) cur.push(e);
    prevEnd = e.start + e.units;
    if (e.midi !== null && e.units >= 2 * UNITS_PER_QUARTER) {
      phrases.push(cur);
      cur = [];
    }
  }
  if (cur.length) phrases.push(cur);

  const nBars = writtenBars(song).length;
  const tempoMs = 60000 / (song.tempo * UNITS_PER_QUARTER);
  let s = song;
  const tracks: string[] = [];
  const created: string[] = [];
  const warnings: Diagnostic[] = [];
  let dropped = 0;
  let overwritten = 0;

  voices.forEach((voice, vi) => {
    const steps = voiceSteps(voice);
    const move = (m: number, sectionId: string): number | null => {
      if (steps === null) return m + (voice.direction === 'below' ? -1 : 1) * Math.abs(voice.semitones!);
      const k = keyFor.get(sectionId);
      return k ? scaleStep(m, steps, scaleOf(k.key)) : null;
    };

    // Target track.
    const t = targets[vi]!;
    let target: Track;
    if ('new' in t) {
      const r = addTrack(s, source.kind as 'guitar' | 'bass', { name: t.name ?? voiceName(voice), tuning: source.tuning });
      s = r.song;
      const pan = source.pan ? -source.pan : vi % 2 ? -0.4 : 0.4;
      s = {
        ...s,
        tracks: s.tracks.map((x) =>
          x.id === r.trackId
            ? {
                ...x,
                role: 'lead' as const,
                pan,
                ...(source.instrument ? { instrument: source.instrument } : {}),
                ...(source.tuningName ? { tuningName: source.tuningName } : {}),
                ...(source.capo ? { capo: source.capo } : {}),
                ...(source.frets ? { frets: source.frets } : {}),
              }
            : x,
        ),
      };
      target = s.tracks.find((x) => x.id === r.trackId)!;
      created.push(target.id);
    } else target = trackOf(s, t.track);
    tracks.push(target.id);
    const opens = openPitches(target);
    const maxFret = (target.frets ?? 24) - (target.capo ?? 0);
    const lo = Math.min(...opens);
    const hi = Math.max(...opens) + maxFret;

    // 1. Pitches, phrase by phrase.
    const placed = new Map<SourceEvent, Placed>();
    for (const phrase of phrases) {
      let lastInterval: number | null = null;
      const out: Placed[] = [];
      for (let i = 0; i < phrase.length; i++) {
        const ev = phrase[i]!;
        if (ev.midi === null) {
          out.push({ ev, midi: null, tie: false });
          continue;
        }
        const m = ev.midi;
        let h: number | null;
        if (pedal !== null && m === pedal) h = m;
        else {
          h = move(m, ev.sectionId);
          if (h === null && opts.chromatic !== 'rest') {
            // Parallel with the note before it; at a phrase start, with the next scale note.
            let iv = lastInterval;
            for (let j = i + 1; iv === null && j < phrase.length; j++) {
              const n = phrase[j]!.midi;
              if (n === null || n === pedal) continue;
              const nh = move(n, phrase[j]!.sectionId);
              if (nh !== null) iv = nh - n;
            }
            h = m + (iv ?? plainSemitones(voice));
          } else if (h !== null) lastInterval = h - m;
        }
        out.push({ ev, midi: h, tie: !!ev.note?.tie });
      }
      // 2. Clashes on strong beats, against the chord and the melody.
      for (const p of out) {
        if (p.midi === null || !p.ev.strong || p.ev.midi === null || p.ev.midi === pedal) continue;
        const chord = chordAt(p.ev.bar, p.ev.start);
        const tones = chord?.tones ?? [];
        const rub = (a: number, b: number) => [1, 11].includes(mod(a - b, 12));
        const clashWith = (h: number) =>
          rub(h, p.ev.midi!)
            ? 'the melody'
            : tones.find((c) => !tones.includes(mod(h, 12)) && rub(h, c)) !== undefined
              ? chord!.symbol!
              : null;
        let why = clashWith(p.midi);
        if (why && opts.chordAware && tones.length) {
          const above = p.midi > p.ev.midi;
          let best: number | null = null;
          for (let d = 1; d <= 4 && best === null; d++)
            for (const c of [p.midi - d, p.midi + d])
              if (best === null && tones.includes(mod(c, 12)) && c !== p.ev.midi && above === c > p.ev.midi && !clashWith(c)) best = c;
          if (best !== null) {
            p.midi = best;
            why = null;
          }
        }
        if (why) p.clash = why;
      }
      // 3. Register: flip the whole phrase an octave when it leaves the target's range.
      const ms = out.flatMap((p) => (p.midi === null ? [] : [p.midi]));
      if (ms.length) {
        const outside = (shift: number) => ms.filter((m) => m + shift < lo || m + shift > hi).length;
        const pick = [0, -12, 12, -24, 24].reduce((a, b) => (outside(b) < outside(a) ? b : a), 0);
        if (pick) for (const p of out) if (p.midi !== null) p.midi += pick;
      }
      for (const p of out) placed.set(p.ev, p);
    }

    // Bends and techniques (needs the final pitches).
    for (const [ev, p] of placed) {
      if (p.midi === null || !ev.note) continue;
      const tech = ev.note.tech;
      if (ev.note.bend && ev.midi !== null) {
        const shift = p.midi - (move(ev.midi, ev.sectionId) ?? p.midi);
        const b = harmonyBend(ev.note.bend, ev.midi, p.midi, (m) => {
          const h = m === pedal ? m : move(m, ev.sectionId);
          return h === null ? null : h + shift;
        });
        if (b) p.bend = b;
      }
      if (tech?.length) p.tech = tech;
    }

    // 4. Fingering on the target tuning. Tied notes keep the previous note's string and fret.
    const played = events.filter((e) => {
      const p = placed.get(e);
      return p && p.midi !== null && !(p.tie && prevPlaced(placed, events, e)?.midi === p.midi);
    });
    const sameStrings = (target.tuning?.length ?? 0) === (source.tuning?.length ?? 0);
    const groups = (hints: Map<SourceEvent, number>): FingerGroup[] =>
      played.map((e) => ({
        ms: e.start * tempoMs,
        notes: [{ midi: placed.get(e)!.midi!, ...(hints.has(e) ? { s: hints.get(e)! } : sameStrings && e.note ? { s: e.note.s } : {}) }],
      }));
    let hints = new Map<SourceEvent, number>();
    let fingered = fingerPassage(groups(hints), opens, { frets: maxFret, alternatives: 0 });
    // Legato pairs (h, sl, ss) go on one string: hint the second note onto the first's string once.
    const legato = (i: number) =>
      played[i]!.note?.tech?.some((x) => LEGATO_TECHNIQUES.has(x)) &&
      i + 1 < played.length &&
      played[i + 1]!.start === played[i]!.start + played[i]!.units;
    const split = (f: typeof fingered) =>
      played
        .map((_, i) => i)
        .filter((i) => {
          const [a, b] = [f[i]!.notes[0], f[i + 1]?.notes[0]];
          return legato(i) && !!a && !!b && a.s !== b.s;
        });
    if (split(fingered).length) {
      hints = new Map();
      for (let i = 0; i < played.length; i++) {
        const a = fingered[i]!.notes[0];
        if (legato(i) && a) {
          hints.set(played[i]!, a.s);
          hints.set(played[i + 1]!, a.s);
        }
      }
      const again = fingerPassage(groups(hints), opens, { frets: maxFret, alternatives: 0 });
      if (split(again).length < split(fingered).length) fingered = again;
    }
    played.forEach((e, i) => {
      const p = placed.get(e)!;
      const n = fingered[i]!.notes[0];
      if (n) [p.s, p.f] = [n.s, n.f];
      else p.dropped = true;
    });
    for (const i of split(fingered)) {
      const p = placed.get(played[i]!)!;
      p.tech = p.tech?.filter((x) => !LEGATO_TECHNIQUES.has(x));
    }
    for (const e of events) {
      const p = placed.get(e);
      if (!p || p.midi === null || p.s !== undefined || p.dropped) continue;
      const prev = prevPlaced(placed, events, e);
      if (prev?.s !== undefined && prev.midi === p.midi) [p.s, p.f] = [prev.s, prev.f];
      else p.dropped = true;
    }

    // 5. Beats, bar by bar, spliced into the target.
    const written = new Set<string>();
    for (const seg of segments) {
      if (seg.bar >= nBars || written.has(`${seg.barPath} ${seg.offset}`)) continue;
      written.add(`${seg.barPath} ${seg.offset}`);
      const beats: Beat[] = [];
      const noteAt: { idx: number; p: Placed }[] = [];
      for (const ev of seg.events) {
        const b: Beat = { d: ev.beat.d };
        if (ev.beat.dots) b.dots = ev.beat.dots;
        if (ev.beat.tuplet) b.tuplet = ev.beat.tuplet;
        const p = placed.get(ev);
        let note: Note | null = null;
        if (p && p.midi !== null && !p.dropped && p.s !== undefined) {
          note = { s: p.s, f: p.f! };
          let tech = p.tech;
          if (tech?.includes('nh') && !NATURAL_HARMONIC_FRETS.has(p.f!)) tech = tech.filter((x) => x !== 'nh');
          if (tech?.length) note.tech = [...tech];
          if (p.bend && p.f! > 0) note.bend = p.bend;
          const prev = prevPlaced(placed, events, ev);
          if (p.tie && prev && prev.s === p.s && prev.f === p.f && !prev.dropped) note.tie = true;
        } else if (ev.dead && ev.dead.s <= opens.length) {
          note = { s: ev.dead.s, f: 'x', ...(ev.dead.tech?.length ? { tech: [...ev.dead.tech] } : {}) };
        }
        if (p?.dropped) dropped++;
        if (note) {
          b.notes = [note];
          for (const k of ['pick', 'tremolo', 'whammy', 'dynamic'] as const)
            if (ev.beat[k] !== undefined) (b as Record<string, unknown>)[k] = ev.beat[k];
          if (p && p.midi !== null) noteAt.push({ idx: beats.length, p });
        } else b.rest = true;
        beats.push(b);
      }
      const caret = { trackId: target.id, bar: seg.bar, beat: 0, string: 1 };
      const ctx = open(s, caret, {});
      const sp = splice(ctx.beats, seg.offset, beats);
      overwritten += sp.overwritten;
      s = close(ctx, sp.beats, caret, 0).song;
      for (const { idx, p } of noteAt) {
        const path = `${ctx.beatsPath}/${sp.at + idx}/notes/0`;
        if (p.clash)
          warnings.push({
            code: 'W114',
            severity: 'warning',
            message: `Harmony note clashes with ${p.clash} (a minor 2nd or 9th) on a strong beat.`,
            hint: 'Move it to a chord tone, or turn on "chord aware".',
            path,
            location: { track: target.id, bar: seg.bar + 1 },
          });
      }
      seg.events.forEach((ev, i) => {
        const p = placed.get(ev);
        if (p?.dropped)
          warnings.push({
            code: 'W115',
            severity: 'warning',
            message: `A harmony note was left out: ${target.name} can't play it there.`,
            hint: 'Try another interval or direction, or a target with more range.',
            path: `${ctx.beatsPath}/${sp.at + i}`,
            location: { track: target.id, bar: seg.bar + 1 },
          });
      });
    }
  });

  s = repair(s);
  const err = validate(s).diagnostics.find((d) => d.severity === 'error');
  if (err) throw new EditError(`That would break the song: ${err.message}`);
  const sectionsUsed = [...new Set(events.map((e) => e.sectionId))];
  return {
    song: s,
    tracks,
    created,
    warnings,
    dropped,
    overwritten,
    keys: sectionsUsed.flatMap((id) => {
      const k = keyFor.get(id);
      return k ? [{ sectionId: id, key: keyName(k.key), source: k.source }] : [];
    }),
    firstChangedBar: range.from.bar,
  };
}

function prevPlaced(placed: Map<SourceEvent, Placed>, events: SourceEvent[], e: SourceEvent): Placed | undefined {
  const i = events.indexOf(e);
  const prev = i > 0 ? events[i - 1] : undefined;
  return prev && prev.start + prev.units === e.start ? placed.get(prev) : undefined;
}

function barList(bars: number[]): string {
  const ranges: string[] = [];
  for (let i = 0; i < bars.length;) {
    let j = i;
    while (j + 1 < bars.length && bars[j + 1] === bars[j]! + 1) j++;
    ranges.push(i === j ? `${bars[i]! + 1}` : `${bars[i]! + 1}–${bars[j]! + 1}`);
    i = j + 1;
  }
  return ranges.join(', ');
}
