import { describe, expect, test } from 'bun:test';
import {
  CRNN_BINS,
  CRNN_MIDI_OFFSET,
  CRNN_PRESETS,
  cleanNotes,
  decodeCrnn,
  isCrnn,
  type CrnnOutputs,
  type LeveledNote,
} from '../src/index.ts';

/** Outputs with one note per entry: an onset peak, frames held, an offset peak. */
function outputs(frames: number, notes: { midi: number; on: number; off: number; peak?: number }[]): CrnnOutputs {
  const m = () => new Float32Array(frames * CRNN_BINS);
  const o: CrnnOutputs = { model: 'crnn', frames, onset: m(), offset: m(), frame: m(), velocity: m() };
  for (const n of notes) {
    const k = n.midi - CRNN_MIDI_OFFSET;
    // A regression bump around the onset: rises for 2 frames, peaks, falls (peak just after `on`).
    const p = n.peak ?? 0.9;
    [0.1, 0.4, 0.9, 0.5, 0.2].forEach((v, i) => (o.onset[(n.on - 2 + i) * CRNN_BINS + k] = (v * p) / 0.9));
    [0.1, 0.2, 0.3, 0.5, 0.8, 0.6, 0.4, 0.2, 0.1].forEach((v, i) => (o.offset[(n.off - 4 + i) * CRNN_BINS + k] = v));
    for (let f = n.on; f < n.off; f++) o.frame[f * CRNN_BINS + k] = 0.8;
    o.velocity[n.on * CRNN_BINS + k] = 0.6;
  }
  return o;
}

describe('decodeCrnn', () => {
  test('finds notes with sub-frame onsets and their ends', () => {
    const out = outputs(300, [
      { midi: 52, on: 20, off: 80 },
      { midi: 64, on: 100, off: 140 },
    ]);
    expect(isCrnn(out)).toBe(true);
    const notes = decodeCrnn(out);
    expect(notes.map((n) => n.midi)).toEqual([52, 64]);
    // Peak at frame 20 with neighbours 0.4 and 0.5: shift (0.5 − 0.4) / (0.9 − 0.4) / 2 = 0.1 frame.
    expect(notes[0]!.startMs).toBeCloseTo(201, 5);
    // The frame drops at 80 where the offset peaks (neighbours 0.5, 0.6: shift 0.1 / 0.3 / 2 frame).
    expect(notes[0]!.endMs).toBeCloseTo(801.667, 2);
    // Mean frame probability over frames 20–80, the last already off.
    expect(notes[0]!.amp).toBeCloseTo((0.8 * 60) / 61, 5);
    expect(notes[0]!.onset).toBeCloseTo(0.9, 5);
    expect(notes[0]!.velocity).toBeCloseTo(0.6, 5);
  });

  test('thresholds and range', () => {
    const out = outputs(200, [
      { midi: 45, on: 10, off: 50, peak: 0.35 },
      { midi: 90, on: 60, off: 90 },
    ]);
    expect(decodeCrnn(out).map((n) => n.midi)).toEqual([45, 90]);
    expect(decodeCrnn(out, { onsetThreshold: 0.4 }).map((n) => n.midi)).toEqual([90]);
    expect(decodeCrnn(out, { maxMidi: 88 }).map((n) => n.midi)).toEqual([45]);
  });

  test('a new onset on a sounding pitch ends the note before it', () => {
    const out = outputs(200, [{ midi: 60, on: 10, off: 100 }]);
    const k = 60 - CRNN_MIDI_OFFSET;
    [0.1, 0.4, 0.9, 0.5, 0.2].forEach((v, i) => (out.onset[(48 + i) * CRNN_BINS + k] = v));
    const notes = decodeCrnn(out);
    expect(notes).toHaveLength(2);
    expect(notes[0]!.endMs).toBeCloseTo(490, 5);
    expect(notes[1]!.startMs).toBeGreaterThan(500);
  });
});

describe('CRNN presets', () => {
  /** A take with a 350 ms delay: each played note and its echo 1 dB quieter. */
  function delayed(played: number[][]): LeveledNote[] {
    return played.flatMap(([ms, midi]) => [
      { startMs: ms!, endMs: ms! + 300, midi: midi!, amp: 0.8, levelDb: -20 },
      { startMs: ms! + 350, endMs: ms! + 650, midi: midi!, amp: 0.8, levelDb: -21.5 },
    ]);
  }
  const played = Array.from({ length: 12 }, (_, i) => [i * 800, 50 + (i % 5)]);

  test('drop the echoes of a delay', () => {
    const res = cleanNotes(delayed(played), CRNN_PRESETS.normal.clean, { loudDb: -20, floorDb: -70 });
    expect(res.notes).toHaveLength(12);
    expect(res.removed.echo).toBe(12);
  });

  test('keep rhythmic repeats that are a small share of the take', () => {
    // 40 notes, 6 of them repeated 350 ms later slightly quieter: a riff, not a delay.
    const notes: LeveledNote[] = Array.from({ length: 40 }, (_, i) => ({
      startMs: i * 237,
      endMs: i * 237 + 200,
      midi: 40 + ((i * 7) % 24),
      amp: 0.8,
      levelDb: -20,
    }));
    for (let i = 0; i < 6; i++) notes.push({ ...notes[i * 6]!, startMs: notes[i * 6]!.startMs + 350, levelDb: -21.5 });
    expect(cleanNotes(notes, CRNN_PRESETS.normal.clean, { loudDb: -20, floorDb: -70 }).removed.echo).toBe(0);
  });
});
