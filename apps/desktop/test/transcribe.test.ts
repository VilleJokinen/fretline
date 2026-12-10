import { describe, expect, test } from 'bun:test';
import { BP_BINS, BP_MIDI_OFFSET, BP_RATE, frameCount, validate, type Activations } from '@fretline/song-core';
import { buildTimeline, type RawBar } from '../src/player/timeline.ts';
import { transcribeTake } from '../src/recording/transcribe.ts';

const RATE = 48000;

/** 4 bars of 4/4 at 120 BPM: 2 s each. */
const raw: RawBar[] = Array.from({ length: 4 }, (_, i) => ({
  masterBarIndex: i,
  startTick: i * 3840,
  endTick: (i + 1) * 3840,
  tempo: 120,
  tempoChanges: [],
  section: null,
  timeSignature: [4, 4],
}));
const timeline = buildTimeline(raw);

/** Plucks at song times (ms) on a take that starts at song time `startMs`. */
function take(startMs: number, notes: { ms: number; midi: number }[], lengthMs: number) {
  const samples = new Float32Array(Math.round((lengthMs / 1000) * RATE));
  for (const n of notes) {
    const hz = 440 * 2 ** ((n.midi - 69) / 12);
    const at = Math.round(((n.ms - startMs) / 1000) * RATE);
    for (let i = 0; i < RATE / 2 && at + i < samples.length; i++) {
      const t = i / RATE;
      samples[at + i]! += 0.4 * Math.exp(-t * 6) * Math.sin(2 * Math.PI * hz * t);
    }
  }
  return samples;
}

/** A stand-in for the model: activations from the known notes, late by `lagMs` like coarse frames. */
function fakeModel(notes: { ms: number; midi: number }[], startMs: number, lagMs: number) {
  return async (audio: Float32Array): Promise<Activations> => {
    const frames = frameCount(audio.length);
    const note = new Float32Array(frames * BP_BINS);
    const onset = new Float32Array(frames * BP_BINS);
    const frameOf = (ms: number) => Math.round((ms / 1000) * (BP_RATE / 256));
    for (const n of notes) {
      const s = frameOf(n.ms - startMs + lagMs);
      const k = n.midi - BP_MIDI_OFFSET;
      for (let f = s; f < s + 30 && f < frames; f++) note[f * BP_BINS + k] = 0.8;
      onset[s * BP_BINS + k] = 0.9;
    }
    return { frames, note, onset };
  };
}

describe('transcribeTake', () => {
  test('places notes on the song grid using the take onsets, and validates', async () => {
    const startMs = 1700; // the take starts a bit before bar 2
    // Quarter notes in bar 2 (2000 ms … 4000 ms), played 15 ms late.
    const notes = [0, 500, 1000, 1500].map((d, i) => ({ ms: 2000 + d + 15, midi: [45, 48, 50, 52][i]! }));
    const res = await transcribeTake({
      samples: take(startMs, notes, 3000),
      rate: RATE,
      startMs,
      timeline,
      kind: 'guitar',
      tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
      title: 'Test (Take 1 transcription)',
      activations: fakeModel(notes, startMs, 20),
    });
    expect(validate(res.song).ok).toBe(true);
    expect(res.found).toBe(4);
    expect(res.written).toBe(4);
    expect(res.firstBar).toBe(1);
    const beats = res.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!;
    expect(beats.map((b) => b.d)).toEqual([4, 4, 4, 4]);
    expect(res.song.meta.tags).toContain('draft');
  });
});
