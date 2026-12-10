/**
 * Transcribe a recorded take to a draft tab (docs/15 phase A2). The model (Basic Pitch, run natively)
 * gives note activations; song-core decodes them into notes, picks strings and frets and writes Song
 * JSON. Here: the audio plumbing, placing notes in song time, and tightening note starts with the
 * take's own onsets (the model works in 11.6 ms frames).
 */

import {
  BP_RATE,
  buildDraft,
  decodeNotes,
  parsePitch,
  type Activations,
  type DraftBar,
  type DraftNote,
  type DraftResult,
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
  title: string;
  description?: string;
  /** Runs the model on mono audio at BP_RATE. */
  activations: (audio: Float32Array) => Promise<Activations>;
}

export interface TranscribeTakeResult extends DraftResult {
  /** Notes the model found. */
  found: number;
}

/** Onsets this close to a model note start replace it, ms. */
const SNAP_MS = 40;

export async function transcribeTake(i: TranscribeTakeInput): Promise<TranscribeTakeResult> {
  const audio = i.rate === BP_RATE ? i.samples : resample(i.samples, i.rate, BP_RATE);
  const act = await i.activations(audio);
  const midis = i.tuning.map((p) => parsePitch(p) ?? 40);
  const frets = i.frets ?? 24;
  const raw = decodeNotes(act, { minMidi: Math.min(...midis), maxMidi: Math.max(...midis) + frets });
  const onsets = detectOnsets(i.samples, i.rate).map((o) => o.ms);
  let k = 0;
  const notes: DraftNote[] = raw.map((n) => {
    while (k + 1 < onsets.length && onsets[k + 1]! <= n.startMs) k++;
    let start = n.startMs;
    let best = SNAP_MS;
    for (const o of [onsets[k], onsets[k + 1]]) {
      if (o !== undefined && Math.abs(o - n.startMs) < best) {
        best = Math.abs(o - n.startMs);
        start = o;
      }
    }
    const tick = (ms: number) => msToTick(i.timeline, i.startMs + ms);
    return { startTick: tick(start), endTick: tick(Math.max(start + 1, n.endMs)), midi: n.midi, amp: n.amp };
  });
  const bars: DraftBar[] = i.timeline.bars.map((b) => ({ tick: b.startTick, timeSignature: b.timeSignature, tempo: b.tempo }));
  const draft = buildDraft(notes, bars, {
    title: i.title,
    description: i.description,
    kind: i.kind,
    tuning: i.tuning,
    tuningName: i.tuningName,
    frets: i.frets,
  });
  return { ...draft, found: raw.length };
}
