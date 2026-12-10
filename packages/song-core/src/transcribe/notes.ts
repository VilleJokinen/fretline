/**
 * Note events from Basic Pitch's activations (docs/15 phase A2). A port of
 * `output_to_notes_polyphonic` from spotify/basic-pitch (Apache-2.0), with its defaults, so the
 * model can run anywhere (the desktop app runs it natively) and this part stays testable
 * without it.
 */

/** Model sample rate, hop and window (basic_pitch/constants.py). */
export const BP_RATE = 22050;
export const BP_HOP = 256;
export const BP_WINDOW = 43844;
/** Frames per model window and the overlap the windows share (half is dropped at each side). */
export const BP_WINDOW_FRAMES = 172;
export const BP_OVERLAP_FRAMES = 30;
/** Samples between window starts, and frames each window contributes after trimming. */
export const BP_WINDOW_HOP = BP_WINDOW - BP_OVERLAP_FRAMES * BP_HOP;
export const BP_KEPT_FRAMES = BP_WINDOW_FRAMES - BP_OVERLAP_FRAMES;
/** Pitch of bin 0 (A0) and the number of bins. */
export const BP_MIDI_OFFSET = 21;
export const BP_BINS = 88;

/**
 * Time of an output frame (after windows are trimmed and joined), ms from the first sample.
 * The audio is padded with half an overlap of silence first, so window w starts at
 * w·hop − overlap/2 and its first kept frame sits exactly at w·hop.
 */
export function frameMs(f: number): number {
  const w = Math.floor(f / BP_KEPT_FRAMES);
  const j = f - w * BP_KEPT_FRAMES;
  return ((w * BP_WINDOW_HOP + j * BP_HOP) / BP_RATE) * 1000;
}

/** Output frames for `samples` samples at BP_RATE. */
export function frameCount(samples: number): number {
  return Math.floor(samples / BP_HOP);
}

/** Model windows needed for `samples` samples (each window advances BP_WINDOW_HOP). */
export function windowCount(samples: number): number {
  return Math.max(1, Math.ceil((samples + (BP_OVERLAP_FRAMES / 2) * BP_HOP) / BP_WINDOW_HOP));
}

export interface Activations {
  /** Number of frames. */
  frames: number;
  /** frames × 88, row-major: probability that the pitch sounds in the frame. */
  note: Float32Array;
  /** frames × 88: probability that the pitch starts in the frame. */
  onset: Float32Array;
}

export interface NoteEvent {
  startMs: number;
  endMs: number;
  midi: number;
  /** Mean activation over the note, 0..1. */
  amp: number;
  /** Onset activation at the note's start, 0..1; 0 for notes found without an onset (melodia). */
  onset?: number;
}

export interface DecodeOptions {
  /** Onset peaks below this are not notes (Basic Pitch default 0.5). */
  onsetThreshold?: number;
  /** Frames below this end a note (default 0.3). */
  frameThreshold?: number;
  /** Shortest note, ms (default 58: a 16th at 260 BPM; Basic Pitch's 128 ms drops fast picking). */
  minNoteMs?: number;
  /** Pitch range kept, MIDI (the instrument's range). */
  minMidi?: number;
  maxMidi?: number;
  /** Add notes from leftover energy without an onset (Basic Pitch's "melodia trick", default true). */
  melodia?: boolean;
}

const ENERGY_TOL = 11;

/** Decode activations into notes, sorted by start time then pitch. */
export function decodeNotes(act: Activations, opts: DecodeOptions = {}): NoteEvent[] {
  const onsetT = opts.onsetThreshold ?? 0.5;
  const frameT = opts.frameThreshold ?? 0.3;
  const minLen = Math.round(((opts.minNoteMs ?? 58) / 1000) * (BP_RATE / BP_HOP));
  const lo = Math.max(0, (opts.minMidi ?? BP_MIDI_OFFSET) - BP_MIDI_OFFSET);
  const hi = Math.min(BP_BINS - 1, (opts.maxMidi ?? BP_MIDI_OFFSET + BP_BINS - 1) - BP_MIDI_OFFSET);
  const n = act.frames;
  const B = BP_BINS;
  const frames = new Float32Array(act.note.length);
  const onsets = new Float32Array(act.onset.length);
  for (let t = 0; t < n; t++)
    for (let k = lo; k <= hi; k++) {
      frames[t * B + k] = act.note[t * B + k]!;
      onsets[t * B + k] = act.onset[t * B + k]!;
    }

  // Inferred onsets: the smaller of the 1- and 2-frame rises of the frame activation, scaled to the onset max.
  let onsetMax = 0;
  let diffMax = 0;
  const diff = new Float32Array(frames.length);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < B; k++) {
      const i = t * B + k;
      if (onsets[i]! > onsetMax) onsetMax = onsets[i]!;
      if (t < 2) continue;
      const d = Math.max(0, Math.min(frames[i]! - frames[i - B]!, frames[i]! - frames[i - 2 * B]!));
      diff[i] = d;
      if (d > diffMax) diffMax = d;
    }
  if (diffMax > 0) for (let i = 0; i < onsets.length; i++) onsets[i] = Math.max(onsets[i]!, (onsetMax * diff[i]!) / diffMax);

  // Onset peaks over time per pitch, latest first (as Basic Pitch walks them).
  const peaks: [number, number][] = [];
  for (let t = 1; t < n - 1; t++)
    for (let k = 0; k < B; k++) {
      const v = onsets[t * B + k]!;
      if (v >= onsetT && v > onsets[(t - 1) * B + k]! && v > onsets[(t + 1) * B + k]!) peaks.push([t, k]);
    }
  peaks.sort((a, b) => b[0] - a[0] || b[1] - a[1]);

  const energy = Float32Array.from(frames);
  const clear = (from: number, to: number, k: number) => {
    for (let t = from; t < to; t++) {
      energy[t * B + k] = 0;
      if (k < B - 1) energy[t * B + k + 1] = 0;
      if (k > 0) energy[t * B + k - 1] = 0;
    }
  };
  const mean = (from: number, to: number, k: number) => {
    let s = 0;
    for (let t = from; t < to; t++) s += frames[t * B + k]!;
    return to > from ? s / (to - from) : 0;
  };
  const events: [number, number, number, number, number][] = [];
  for (const [start, k] of peaks) {
    if (start >= n - 1) continue;
    let i = start + 1;
    let quiet = 0;
    while (i < n - 1 && quiet < ENERGY_TOL) {
      quiet = energy[i * B + k]! < frameT ? quiet + 1 : 0;
      i++;
    }
    i -= quiet;
    if (i - start <= minLen) continue;
    clear(start, i, k);
    events.push([start, i, k, mean(start, i, k), onsets[start * B + k]!]);
  }

  if (opts.melodia ?? true) {
    for (;;) {
      let best = -1;
      let bestV = frameT;
      for (let i = 0; i < energy.length; i++)
        if (energy[i]! > bestV) {
          bestV = energy[i]!;
          best = i;
        }
      if (best < 0) break;
      const mid = Math.floor(best / B);
      const k = best % B;
      energy[best] = 0;
      let i = mid + 1;
      let quiet = 0;
      while (i < n - 1 && quiet < ENERGY_TOL) {
        quiet = energy[i * B + k]! < frameT ? quiet + 1 : 0;
        clear(i, i + 1, k);
        i++;
      }
      const end = i - 1 - quiet;
      i = mid - 1;
      quiet = 0;
      while (i > 0 && quiet < ENERGY_TOL) {
        quiet = energy[i * B + k]! < frameT ? quiet + 1 : 0;
        clear(i, i + 1, k);
        i--;
      }
      const start = i + 1 + quiet;
      if (end - start <= minLen) continue;
      events.push([start, end, k, mean(start, end, k), 0]);
    }
  }

  return events
    .map(([s, e, k, amp, onset]) => ({ startMs: frameMs(s), endMs: frameMs(e), midi: k + BP_MIDI_OFFSET, amp, onset }))
    .sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
}
