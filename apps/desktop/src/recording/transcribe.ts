/**
 * Transcribe a recorded take to a draft tab (docs/15 phase A2). The model (Basic Pitch, run natively)
 * gives note activations; song-core decodes them into notes, picks strings and frets and writes Song
 * JSON. Here: the audio plumbing, placing notes in song time, and tightening note starts with the
 * take's own onsets (the model works in 11.6 ms frames).
 */

import {
  attackDb,
  decayDb,
  BP_RATE,
  cleanNotes,
  OVERTONES,
  PRESETS,
  SENSITIVITIES,
  takeLevels,
  type CleanResult,
  type LeveledNote,
  type Sensitivity,
  type SensitivityPreset,
  buildDraft,
  decodeNotes,
  guideShift,
  parsePitch,
  pitchName,
  type ShiftCheck,
  pitchTrack,
  techniquesFromContour,
  bendOf,
  type Bend,
  type Activations,
  CRNN_PRESETS,
  CRNN_RATE,
  decodeCrnn,
  isCrnn,
  type CrnnOutputs,
  type CrnnPreset,
  type DraftBar,
  type DraftNote,
  type DraftResult,
  type NoteEvent,
} from '@fretline/song-core';
import { msToTick, tickToMs, type Timeline } from '../player/timeline.ts';
import { detectOnsets } from './onsets.ts';
import { resample } from './resample.ts';

export interface TranscribeTakeInput {
  /** The take's audio, mono. */
  samples: Float32Array;
  rate: number;
  /** Song time of the take's first sample, ms (start plus offset). */
  startMs: number;
  timeline: Timeline;
  kind: 'guitar' | 'bass';
  tuning: string[];
  tuningName?: string;
  frets?: number;
  /** Capo fret on the armed track (default 0). */
  capo?: number;
  /** Sensitivity preset (default Normal). */
  sensitivity?: Sensitivity;
  /**
   * Semitones the take sounds above the track's tuning (−1: guitar tuned a half step down).
   * The draft gets the shifted tuning, and the guide is shifted to match (default 0).
   */
  shift?: number;
  /** The armed track's notes in song ticks, to use the tab as a guide (omit to transcribe blind). */
  guide?: readonly { tick: number; midi: number; s?: number }[];
  title: string;
  description?: string;
  /** Runs Basic Pitch on mono audio at BP_RATE. */
  activations: (audio: Float32Array) => Promise<Activations>;
  /** Runs the optional guitar CRNN on mono audio at CRNN_RATE; when set, it is used instead. */
  crnn?: (audio: Float32Array) => Promise<CrnnOutputs>;
}

export interface TranscribeTakeResult extends DraftResult {
  /** Notes found (after the filters). */
  found: number;
  /** Notes each filter removed. */
  removed: CleanResult['removed'] | null;
}

/** Onsets this close to a model note start replace it, ms. */
const SNAP_MS = 40;
/** A found note this close to a tab note on the same pitch matches it, ms. */
const GUIDE_MS = 70;
/** Decoding when a tab guides it: lower onset threshold, short notes allowed. */
const GUIDED_DECODE = { onsetThreshold: 0.4, minNoteMs: 46 };
/** With a guide, notes the tab doesn't have need this much more onset than the preset asks. */
const UNGUIDED_ONSET = 0.1;

function matchGuide(guide: readonly GuideNote[], n: NoteEvent, used: Set<GuideNote>): GuideNote | null {
  let lo = 0;
  let hi = guide.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (guide[mid]!.ms < n.startMs - GUIDE_MS) lo = mid + 1;
    else hi = mid;
  }
  let best: GuideNote | null = null;
  for (let j = lo; j < guide.length && guide[j]!.ms <= n.startMs + GUIDE_MS; j++)
    if (guide[j]!.midi === n.midi && !used.has(guide[j]!) && (!best || Math.abs(guide[j]!.ms - n.startMs) < Math.abs(best.ms - n.startMs)))
      best = guide[j]!;
  return best;
}

export interface FindNotesInput {
  /** The take's audio, mono. */
  samples: Float32Array;
  rate: number;
  /** Model output: Basic Pitch's activations (take at BP_RATE) or the optional CRNN's (at CRNN_RATE). */
  act: Activations | CrnnOutputs;
  /** Pitch range kept, MIDI. */
  minMidi: number;
  maxMidi: number;
  /**
   * Decoding and filters (default: the Normal sensitivity for the model). Null: raw decoding only.
   * Must be a `CrnnPreset` for CRNN output, a `SensitivityPreset` for Basic Pitch's.
   */
  preset?: SensitivityPreset | CrnnPreset | null;
  /**
   * The tab the take was played against, ms from the take's first sample. Found notes that match
   * one (same pitch, close in time) pass every filter and keep the tab's string; the others must
   * pass the preset's filters as usual.
   */
  guide?: readonly GuideNote[];
  /** Look for bends and vibrato on single notes (default true). */
  techniques?: boolean;
}

export interface GuideNote {
  ms: number;
  midi: number;
  /** String, 1 = highest. */
  s?: number;
}

export type FoundNote = NoteEvent & { guided?: boolean; s?: number; bend?: Bend; vibrato?: boolean };

export interface FoundNotes {
  notes: FoundNote[];
  /** Notes each filter removed (null without filters). */
  removed: CleanResult['removed'] | null;
}

/** Notes in a take, ms from its first sample, with starts moved onto the take's own onsets. */
export function findNotes(i: FindNotesInput): FoundNotes {
  const act = i.act;
  const crnn = isCrnn(act);
  const preset = i.preset === undefined ? (crnn ? CRNN_PRESETS.normal : PRESETS.normal) : i.preset;
  const guide = preset && i.guide?.length ? [...i.guide].sort((a, b) => a.ms - b.ms) : null;
  const range = { minMidi: i.minMidi, maxMidi: i.maxMidi };
  const onsets = detectOnsets(i.samples, i.rate).map((o) => o.ms);
  let snapped: NoteEvent[];
  let minOnset: number;
  let minMs: number;
  if (crnn) {
    // The CRNN regresses note starts to well under a frame (10 ms): no snapping to onsets.
    const decode = { ...(preset as CrnnPreset | null)?.crnn };
    minOnset = (decode.onsetThreshold ?? 0.3) + UNGUIDED_ONSET;
    minMs = decode.minNoteMs ?? 0;
    if (guide) decode.onsetThreshold = Math.max(0.1, (decode.onsetThreshold ?? 0.3) - 0.1);
    snapped = decodeCrnn(act, { ...decode, ...range }).filter((n) => n.endMs - n.startMs >= (decode.minNoteMs ?? 0));
  } else {
    const bp = preset as SensitivityPreset | null;
    // With a guide, decode loosely: notes the tab confirms may be weak, the rest are checked below.
    const decode = guide ? { ...bp!.decode, ...GUIDED_DECODE } : bp?.decode;
    minOnset = (bp?.decode.onsetThreshold ?? 0.5) + UNGUIDED_ONSET;
    minMs = bp?.decode.minNoteMs ?? 58;
    const raw = decodeNotes(act, { ...decode, ...range });
    let k = 0;
    snapped = raw.map((n) => {
      while (k + 1 < onsets.length && onsets[k + 1]! <= n.startMs) k++;
      let start = n.startMs;
      let best = SNAP_MS;
      for (const o of [onsets[k], onsets[k + 1]]) {
        if (o !== undefined && Math.abs(o - n.startMs) < best) {
          best = Math.abs(o - n.startMs);
          start = o;
        }
      }
      return { ...n, startMs: start, endMs: Math.max(start + 1, n.endMs) };
    });
  }
  if (!preset) return { notes: snapped, removed: null };
  const levels = takeLevels(i.samples, i.rate);
  let leveled: LeveledNote[] = snapped.map((n) => ({ ...n, levelDb: attackDb(levels, n.startMs), decayDb: decayDb(levels, n.startMs) }));
  let unguided = 0;
  let overtones = 0;
  if (guide) {
    const used = new Set<GuideNote>();
    leveled = leveled.filter((n) => {
      const g = matchGuide(guide, n, used);
      if (g) {
        used.add(g);
        n.guided = true;
        if (g.s !== undefined) n.s = g.s;
        return true;
      }
      // Not in the tab: it needs a clearer attack than the preset asks of other notes.
      const ok = (n.onset ?? 0) >= minOnset && n.endMs - n.startMs >= minMs;
      if (!ok) unguided++;
      return ok;
    });
    // Not in the tab and an overtone of a tab note sounding then: a ghost.
    const guided = leveled.filter((n) => n.guided);
    leveled = leveled.filter((n) => {
      const ghost =
        !n.guided && guided.some((m) => OVERTONES.includes(n.midi - m.midi) && m.startMs <= n.startMs + 40 && m.endMs > n.startMs);
      if (ghost) overtones++;
      return !ghost;
    });
  }
  const res: FoundNotes = cleanNotes(leveled, preset.clean, levels);
  res.removed!.onset += unguided;
  res.removed!.harmonic += overtones;
  if (i.techniques !== false) {
    const before = res.notes.length;
    res.notes = addTechniques(res.notes, i.samples, i.rate, onsets);
    res.removed!.bend = before - res.notes.length;
  }
  return res;
}

/** Notes starting this close together are a chord: no pitch track, ms. */
const CHORD_MS = 40;
/** Longest stretch of a note followed for a bend or vibrato, ms. */
const TRACK_MAX_MS = 2000;

/**
 * Bends and vibrato on single notes (docs/19, stage 6), from a pitch track that runs from the
 * attack to the next note that has a pick attack or is too far in pitch to be its bend. A bend's target (and, with a release, the return to the
 * start pitch) often shows up as a note of its own without a pick attack: those are merged into
 * the bent note.
 */
export function addTechniques(notes: FoundNote[], samples: Float32Array, rate: number, onsets: readonly number[]): FoundNote[] {
  const sorted = [...notes].sort((a, b) => a.startMs - b.startMs);
  const gone = new Set<FoundNote>();
  const picked = (ms: number) => onsets.some((o) => Math.abs(o - ms) <= 25);
  for (const [i, n] of sorted.entries()) {
    if (gone.has(n)) continue;
    if (sorted.some((m) => m !== n && !gone.has(m) && Math.abs(m.startMs - n.startMs) <= CHORD_MS)) continue;
    // Follow the note to the next one that is picked, or too far from it to be a bend.
    const next = sorted
      .slice(i + 1)
      .find((m) => m.startMs > n.startMs + CHORD_MS && (picked(m.startMs) || m.midi < n.midi - 1 || m.midi > n.midi + 5));
    const end = Math.min(next?.startMs ?? Infinity, n.startMs + TRACK_MAX_MS, (samples.length / rate) * 1000);
    if (end - n.startMs < 150) continue;
    const t = techniquesFromContour(pitchTrack(samples, rate, n.midi, n.startMs + 30, end - 15));
    if (t.vibrato) n.vibrato = true;
    const b = t.bend;
    if (!b) continue;
    n.bend = bendOf(b);
    const top = n.midi + Math.round(b.cents / 100);
    for (const m of sorted)
      if (
        m !== n &&
        !m.guided &&
        m.startMs > n.startMs + CHORD_MS &&
        m.startMs <= Math.max(b.endMs, b.peakMs) + 60 &&
        m.midi >= (b.release ? n.midi : n.midi + 1) &&
        m.midi <= top + 1
      ) {
        gone.add(m);
        n.endMs = Math.max(n.endMs, m.endMs);
      }
  }
  return notes.filter((n) => !gone.has(n));
}

/** Notes in a take at one sensitivity, ms from its first sample: the instrument's range, the guide. */
/** The armed track's tab in take time (ms from the take's first sample), shifted by `shift`. */
function guideMs(i: TranscribeTakeInput, shift = i.shift ?? 0): GuideNote[] | undefined {
  return i.guide?.map((g) => ({ ms: tickToMs(i.timeline, g.tick) - i.startMs, midi: g.midi + shift, s: g.s }));
}

function takeNotes(
  i: TranscribeTakeInput,
  act: Activations | CrnnOutputs,
  sensitivity: Sensitivity,
  opts: { blind?: boolean; below?: number } = {},
): FoundNotes {
  // The instrument's sounding range: open strings (with the capo and the shift) to the top fret.
  const capo = i.capo ?? 0;
  const midis = i.tuning.map((p) => (parsePitch(p) ?? 40) + capo + (i.shift ?? 0));
  const frets = (i.frets ?? 24) - capo;
  return findNotes({
    samples: i.samples,
    rate: i.rate,
    act,
    minMidi: Math.min(...midis) - (opts.below ?? 0),
    maxMidi: Math.max(...midis) + frets,
    preset: isCrnn(act) ? CRNN_PRESETS[sensitivity] : PRESETS[sensitivity],
    guide: opts.blind ? undefined : guideMs(i),
  });
}

/**
 * Whether the take sounds shifted from the tab (tuned down, or a capo the track doesn't have):
 * the take's notes found blind, a 5th below the track's range included, against the unshifted tab.
 * Null without a guide, or when the take matches the tab as tuned.
 */
export function checkShift(i: TranscribeTakeInput, act: Activations | CrnnOutputs): ShiftCheck | null {
  if (!i.guide?.length) return null;
  const found = takeNotes({ ...i, shift: 0 }, act, 'normal', { blind: true, below: 7 }).notes;
  return guideShift(found, guideMs(i, 0)!);
}

/** Run the model on a take (resampled to its rate): the guitar CRNN when given, else Basic Pitch. */
export function takeActivations(
  i: Pick<TranscribeTakeInput, 'samples' | 'rate' | 'activations' | 'crnn'>,
): Promise<Activations | CrnnOutputs> {
  if (i.crnn) return i.crnn(i.rate === CRNN_RATE ? i.samples : resample(i.samples, i.rate, CRNN_RATE));
  return i.activations(i.rate === BP_RATE ? i.samples : resample(i.samples, i.rate, BP_RATE));
}

/** How many notes each sensitivity finds, for the preview before a draft is made. */
export function sensitivityCounts(i: TranscribeTakeInput, act: Activations | CrnnOutputs): Record<Sensitivity, number> {
  return Object.fromEntries(SENSITIVITIES.map((s) => [s, takeNotes(i, act, s).notes.length])) as Record<Sensitivity, number>;
}

/** Transcribe a take to a draft song. `act`: the model's output if it already ran. */
export async function transcribeTake(i: TranscribeTakeInput, act?: Activations | CrnnOutputs): Promise<TranscribeTakeResult> {
  act ??= await takeActivations(i);
  const { notes: raw, removed } = takeNotes(i, act, i.sensitivity ?? 'normal');
  const tick = (ms: number) => msToTick(i.timeline, i.startMs + ms);
  const notes: DraftNote[] = raw.map((n) => ({
    startTick: tick(n.startMs),
    endTick: tick(n.endMs),
    midi: n.midi,
    amp: n.amp,
    s: n.s,
    bend: n.bend,
    vibrato: n.vibrato,
  }));
  const bars: DraftBar[] = i.timeline.bars.map((b) => ({ tick: b.startTick, timeSignature: b.timeSignature, tempo: b.tempo }));
  const shift = i.shift ?? 0;
  const tuning = shift ? i.tuning.map((p) => pitchName((parsePitch(p) ?? 40) + shift)) : i.tuning;
  const shiftName = `${shift > 0 ? '+' : '−'}${Math.abs(shift)} semitone${Math.abs(shift) === 1 ? '' : 's'}`;
  const draft = buildDraft(notes, bars, {
    title: i.title,
    description: i.description,
    kind: i.kind,
    tuning,
    tuningName: shift ? `${i.tuningName ?? 'Track tuning'} ${shiftName}`.slice(0, 40) : i.tuningName,
    frets: i.frets,
    capo: i.capo,
  });
  return { ...draft, found: raw.length, removed };
}
