import { describe, expect, test } from 'bun:test';
import { BP_BINS, BP_MIDI_OFFSET, BP_RATE, frameCount, validate, type Activations } from '@fretline/song-core';
import { buildTimeline, type RawBar } from '../src/player/timeline.ts';
import { checkShift, takeActivations, transcribeTake } from '../src/recording/transcribe.ts';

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

  test('the tab as a guide keeps a faint tab note, keeps its string, and drops an overtone', async () => {
    const startMs = 1700;
    const notes = [0, 500, 1000, 1500].map((d, i) => ({ ms: 2000 + d, midi: [45, 48, 50, 52][i]! }));
    const model = fakeModel(notes, startMs, 0);
    const activations = async (audio: Float32Array) => {
      const act = await model(audio);
      const frame = (ms: number) => Math.round(((ms - startMs) / 1000) * (BP_RATE / 256));
      // The third note is faint (weak onset), and the first has a strong octave ghost.
      act.onset[frame(3000) * BP_BINS + 50 - BP_MIDI_OFFSET] = 0.45;
      for (let f = frame(3000); f < frame(3000) + 30; f++) act.note[f * BP_BINS + 50 - BP_MIDI_OFFSET] = 0.45;
      for (let f = frame(2000); f < frame(2000) + 30; f++) act.note[f * BP_BINS + 57 - BP_MIDI_OFFSET] = 0.8;
      act.onset[frame(2000) * BP_BINS + 57 - BP_MIDI_OFFSET] = 0.9;
      return act;
    };
    const base = {
      samples: take(startMs, notes, 3000),
      rate: RATE,
      startMs,
      timeline,
      kind: 'guitar' as const,
      tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
      title: 'T',
      activations,
    };
    const blind = await transcribeTake(base);
    expect(blind.found).toBe(4); // 45, its ghost 57 (as loud, so kept), 48, 52: the faint 50 is lost
    // The tab: the four notes, the D3 (50) on string 5 fret 5.
    const guide = notes.map((n, i) => ({ tick: 3840 + i * 960, midi: n.midi, s: n.midi === 50 ? 5 : undefined }));
    const res = await transcribeTake({ ...base, guide });
    expect(res.found).toBe(4);
    expect(res.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!.flatMap((b) => b.notes ?? [])).toHaveLength(4);
    const played = res.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!.flatMap((b) => b.notes ?? []);
    expect(played.map((n) => `${n.s}:${n.f}`)).toContain('5:5');
    expect(validate(res.song).ok).toBe(true);
  });

  test("a take on a guitar tuned a half step down: found, and transcribed with the tab's frets", async () => {
    const startMs = 0;
    // The tab: 16 eighths over bars 1–2; the take sounds each a semitone lower.
    const tab = Array.from({ length: 16 }, (_, i) => ({ tick: i * 480, midi: [45, 48, 50, 52, 55, 57, 55, 52][i % 8]! }));
    const played = tab.map((t, i) => ({ ms: i * 250, midi: t.midi - 1 }));
    const input = {
      samples: take(startMs, played, 4500),
      rate: RATE,
      startMs,
      timeline,
      kind: 'guitar' as const,
      tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
      tuningName: 'Standard',
      title: 'T',
      guide: tab,
      activations: fakeModel(played, startMs, 0),
    };
    const act = await takeActivations(input);
    expect(checkShift(input, act)?.shift).toBe(-1);
    expect(checkShift({ ...input, guide: undefined }, act)).toBeNull();
    const res = await transcribeTake({ ...input, shift: -1 }, act);
    expect(res.song.tracks[0]!.tuning).toEqual(['D#4', 'A#3', 'F#3', 'C#3', 'G#2', 'D#2']);
    expect(res.song.tracks[0]!.tuningName).toBe('Standard −1 semitone');
    expect(res.written).toBeGreaterThanOrEqual(15); // the note at the very first sample can be lost
    expect(validate(res.song).ok).toBe(true);
  });
});
