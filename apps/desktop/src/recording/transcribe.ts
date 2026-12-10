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
  PRESETS,
  takeLevels,
  type CleanResult,
  type Sensitivity,
  type SensitivityPreset,
  buildDraft,
  decodeNotes,
  parsePitch,
  type Activations,
  type DraftBar,
  type DraftNote,
  type DraftResult,
  type NoteEvent,
} from '@fretline/song-core';
import { msToTick, type Timeline } from '../player/timeline.ts';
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
  title: string;
  description?: string;
  /** Runs the model on mono audio at BP_RATE. */
  activations: (audio: Float32Array) => Promise<Activations>;
}

export interface TranscribeTakeResult extends DraftResult {
  /** Notes found (after the filters). */
  found: number;
  /** Notes each filter removed. */
  removed: CleanResult['removed'] | null;
}

/** Onsets this close to a model note start replace it, ms. */
const SNAP_MS = 40;

export interface FindNotesInput {
  /** The take's audio, mono. */
  samples: Float32Array;
  rate: number;
  /** Model output for the take resampled to BP_RATE. */
  act: Activations;
  /** Pitch range kept, MIDI. */
  minMidi: number;
  maxMidi: number;
  /** Decoding and filters (default: the Normal sensitivity). Null: raw Basic Pitch decoding only. */
  preset?: SensitivityPreset | null;
}

export interface FoundNotes {
  notes: NoteEvent[];
  /** Notes each filter removed (null without filters). */
  removed: CleanResult['removed'] | null;
}

/** Notes in a take, ms from its first sample, with starts moved onto the take's own onsets. */
export function findNotes(i: FindNotesInput): FoundNotes {
  const preset = i.preset === undefined ? PRESETS.normal : i.preset;
  const raw = decodeNotes(i.act, { ...preset?.decode, minMidi: i.minMidi, maxMidi: i.maxMidi });
  const onsets = detectOnsets(i.samples, i.rate).map((o) => o.ms);
  let k = 0;
  const snapped = raw.map((n) => {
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
  if (!preset) return { notes: snapped, removed: null };
  const levels = takeLevels(i.samples, i.rate);
  const leveled = snapped.map((n) => ({ ...n, levelDb: attackDb(levels, n.startMs), decayDb: decayDb(levels, n.startMs) }));
  return cleanNotes(leveled, preset.clean, levels);
}

export async function transcribeTake(i: TranscribeTakeInput): Promise<TranscribeTakeResult> {
  const audio = i.rate === BP_RATE ? i.samples : resample(i.samples, i.rate, BP_RATE);
  const act = await i.activations(audio);
  // The instrument's sounding range: open strings (with the capo) to the top fret.
  const capo = i.capo ?? 0;
  const midis = i.tuning.map((p) => (parsePitch(p) ?? 40) + capo);
  const frets = (i.frets ?? 24) - capo;
  const { notes: raw, removed } = findNotes({
    samples: i.samples,
    rate: i.rate,
    act,
    minMidi: Math.min(...midis),
    maxMidi: Math.max(...midis) + frets,
    preset: PRESETS[i.sensitivity ?? 'normal'],
  });
  const tick = (ms: number) => msToTick(i.timeline, i.startMs + ms);
  const notes: DraftNote[] = raw.map((n) => ({ startTick: tick(n.startMs), endTick: tick(n.endMs), midi: n.midi, amp: n.amp }));
  const bars: DraftBar[] = i.timeline.bars.map((b) => ({ tick: b.startTick, timeSignature: b.timeSignature, tempo: b.tempo }));
  const draft = buildDraft(notes, bars, {
    title: i.title,
    description: i.description,
    kind: i.kind,
    tuning: i.tuning,
    tuningName: i.tuningName,
    frets: i.frets,
    capo: i.capo,
  });
  return { ...draft, found: raw.length, removed };
}
