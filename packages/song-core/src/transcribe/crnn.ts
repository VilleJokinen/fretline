/**
 * Note events from the optional guitar CRNN (Riley et al., ICASSP 2024: Kong et al.'s
 * high-resolution regression CRNN trained for guitar; docs/19 "Heavy models, measured"). A port of
 * `RegressionPostProcessor` and `note_detection_with_onset_offset_regress` from
 * qiuqiangkong/piano_transcription_inference (MIT), with its defaults, so the model can run
 * natively and this part stays testable without it.
 *
 * The model reads 16 kHz audio in 10 s segments that advance 5 s; each segment gives 1001 frames
 * at 100 per second. The joined output (`deframe`) keeps the first 3/4 of the first segment, the
 * middle half of the others and the last 3/4 of the last, so frame f is at f × 10 ms.
 */

import type { CleanOptions, Sensitivity } from './clean.ts';
import type { NoteEvent } from './notes.ts';

export const CRNN_RATE = 16_000;
export const CRNN_SEGMENT = 160_000;
export const CRNN_FPS = 100;
export const CRNN_BINS = 88;
/** Pitch of bin 0 (A0). */
export const CRNN_MIDI_OFFSET = 21;

/** The model's four outputs, joined over segments: frames × 88 each, row-major. */
export interface CrnnOutputs {
  model: 'crnn';
  frames: number;
  /** Regressed onset closeness (peaks at a note start), 0..1. */
  onset: Float32Array;
  /** Regressed offset closeness, 0..1. */
  offset: Float32Array;
  /** Probability that the pitch sounds in the frame. */
  frame: Float32Array;
  /** Velocity at the frame, 0..1. */
  velocity: Float32Array;
}

export interface CrnnDecodeOptions {
  /** Onset peaks below this are not notes (default 0.3, the authors' setting). */
  onsetThreshold?: number;
  offsetThreshold?: number;
  /** Frames below this end a note (default 0.1). */
  frameThreshold?: number;
  minMidi?: number;
  maxMidi?: number;
}

/** Segments the model runs on for `samples` samples at CRNN_RATE (padded to whole segments). */
export function crnnSegments(samples: number): number {
  const whole = Math.max(1, Math.ceil(samples / CRNN_SEGMENT));
  return whole === 1 ? 1 : 2 * whole - 1;
}

/**
 * Join per-segment outputs (segments × 1001 × 88) as the reference does: drop each segment's
 * extra last frame, then keep [0, 3/4) of the first, [1/4, 3/4) of the middle ones and [1/4, end)
 * of the last. One segment is kept whole.
 */
export function crnnDeframe(segs: Float32Array, segments: number, segFrames: number, bins = CRNN_BINS): Float32Array {
  if (segments === 1) return segs.slice(0, segFrames * bins);
  const n = segFrames - 1;
  const q = n / 4;
  const out = new Float32Array((n / 2) * (segments + 1) * bins);
  let at = 0;
  for (let s = 0; s < segments; s++) {
    const from = s === 0 ? 0 : q;
    const to = s === segments - 1 ? n : 3 * q;
    const src = segs.subarray((s * segFrames + from) * bins, (s * segFrames + to) * bins);
    out.set(src, at);
    at += src.length;
  }
  return out;
}

/**
 * Onset or offset peaks: frames over the threshold that rise for `neighbour` frames before and
 * fall for `neighbour` after, with the sub-frame shift of the peak (−0.5..0.5 frames).
 */
function peaks(reg: Float32Array, frames: number, bin: number, threshold: number, neighbour: number): Map<number, number> {
  const out = new Map<number, number>();
  const x = (f: number) => reg[f * CRNN_BINS + bin]!;
  for (let n = neighbour; n < frames - neighbour; n++) {
    if (x(n) <= threshold) continue;
    let mono = true;
    for (let i = 0; i < neighbour && mono; i++) if (x(n - i) < x(n - i - 1) || x(n + i) < x(n + i + 1)) mono = false;
    if (!mono) continue;
    const shift = x(n - 1) > x(n + 1) ? (x(n + 1) - x(n - 1)) / (x(n) - x(n + 1)) / 2 : (x(n + 1) - x(n - 1)) / (x(n) - x(n - 1)) / 2;
    out.set(n, Number.isFinite(shift) ? shift : 0);
  }
  return out;
}

/**
 * Notes from the CRNN's outputs. `amp` is the note's mean frame probability, `onset` its onset
 * peak (both 0..1, like Basic Pitch's), `velocity` the model's velocity at the onset.
 */
export function decodeCrnn(out: CrnnOutputs, opts: CrnnDecodeOptions = {}): (NoteEvent & { velocity: number })[] {
  const onTh = opts.onsetThreshold ?? 0.3;
  const offTh = opts.offsetThreshold ?? 0.3;
  const frTh = opts.frameThreshold ?? 0.1;
  const lo = Math.max(0, (opts.minMidi ?? CRNN_MIDI_OFFSET) - CRNN_MIDI_OFFSET);
  const hi = Math.min(CRNN_BINS - 1, (opts.maxMidi ?? CRNN_MIDI_OFFSET + CRNN_BINS - 1) - CRNN_MIDI_OFFSET);
  const F = out.frames;
  const at = (m: Float32Array, f: number, k: number) => m[f * CRNN_BINS + k]!;
  const notes: (NoteEvent & { velocity: number })[] = [];
  for (let k = lo; k <= hi; k++) {
    const on = peaks(out.onset, F, k, onTh, 2);
    if (!on.size) continue;
    const off = peaks(out.offset, F, k, offTh, 4);
    const emit = (bgn: number, fin: number, finShift: number) => {
      let sum = 0;
      for (let f = bgn; f <= fin; f++) sum += at(out.frame, f, k);
      notes.push({
        startMs: ((bgn + on.get(bgn)!) / CRNN_FPS) * 1000,
        endMs: ((fin + finShift) / CRNN_FPS) * 1000,
        midi: k + CRNN_MIDI_OFFSET,
        amp: sum / (fin - bgn + 1),
        onset: at(out.onset, bgn, k),
        velocity: at(out.velocity, bgn, k),
      });
    };
    // The reference tests `if bgn:`, so a note can't start at frame 0; peaks never sit there anyway.
    let bgn: number | null = null;
    let frameGone: number | null = null;
    let offsetAt: number | null = null;
    for (let i = 0; i < F; i++) {
      if (on.has(i)) {
        if (bgn !== null) {
          emit(bgn, Math.max(i - 1, 0), 0);
          frameGone = offsetAt = null;
        }
        bgn = i;
      }
      if (bgn === null || i <= bgn) continue;
      if (at(out.frame, i, k) <= frTh && frameGone === null) frameGone = i;
      if (off.has(i) && offsetAt === null) offsetAt = i;
      if (frameGone !== null) {
        const fin = offsetAt !== null && offsetAt - bgn > frameGone - offsetAt ? offsetAt : frameGone;
        emit(bgn, fin, off.get(fin) ?? 0);
        bgn = frameGone = offsetAt = null;
      } else if (i - bgn >= 600 || i === F - 1) {
        emit(bgn, i, off.get(i) ?? 0);
        bgn = frameGone = offsetAt = null;
      }
    }
  }
  return notes.sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
}

/** Decoding and filters for the CRNN at one sensitivity (the counterpart of `SensitivityPreset`). */
export interface CrnnPreset {
  crnn: CrnnDecodeOptions & { minNoteMs?: number };
  clean: CleanOptions;
}

/**
 * The CRNN's presets, tuned on the eval (scripts/transcribe-eval/heavy). Its notes need none of
 * Basic Pitch's level, overtone or retrigger filters (each cost F1 on GuitarSet). It does hear a
 * delay pedal's echoes as clear notes, and their attack level is often barely under the note
 * they repeat (other strings ring under them), so the echo filter takes a small drop but asks for
 * a delay to explain a fifth of the notes, which a take's own rhythmic repeats don't. Normal: delay
 * set 71.3 F1 (Basic Pitch + Normal 70.9), GuitarSet 93.1 (79.1), synthetic 95.1 (86.6).
 */
export const CRNN_PRESETS: Record<Sensitivity, CrnnPreset> = {
  strict: { crnn: { onsetThreshold: 0.4 }, clean: off({ echoDropDb: 0.5, echoMinShare: 0.2 }) },
  normal: { crnn: { onsetThreshold: 0.3 }, clean: off({ echoDropDb: 1, echoMinShare: 0.2 }) },
  loose: { crnn: { onsetThreshold: 0.2 }, clean: off({ echoDropDb: 2, echoMinShare: 0.2 }) },
};

/** Every filter off, then `on`. */
function off(on: Partial<CleanOptions>): CleanOptions {
  return {
    minAmpRel: 0,
    gateDb: Infinity,
    floorDb: -Infinity,
    maxDecayDb: Infinity,
    harmonicRatio: 0,
    harmonicLenRatio: 1,
    retriggerOnset: 0,
    maxPolyphony: 0,
    ...on,
  };
}

export function isCrnn(x: object): x is CrnnOutputs {
  return (x as CrnnOutputs).model === 'crnn';
}
