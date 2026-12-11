import { describe, expect, test } from 'bun:test';
import { buildDraft, pitchTrack, techniquesFromContour, validate, type DraftBar, type PitchFrame } from '../src/index.ts';

/** A pitch track, every 10 ms, from a function of time (ms) to cents. */
const track = (ms: number, f: (t: number) => number | null): PitchFrame[] =>
  Array.from({ length: Math.round(ms / 10) }, (_, i) => ({ ms: i * 10, cents: f(i * 10) }));
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));

describe('techniquesFromContour', () => {
  test('a whole-step bend that holds, and a half-step bend and release', () => {
    const full = techniquesFromContour(track(700, (t) => 205 * ramp(t, 100, 220) + 3 * Math.sin(t / 30)));
    expect(full.bend).toMatchObject({ preset: 'full', release: false });
    expect(full.bend!.startMs).toBeGreaterThanOrEqual(90);
    const half = techniquesFromContour(track(900, (t) => 95 * (ramp(t, 100, 180) - ramp(t, 500, 580))));
    expect(half.bend).toMatchObject({ preset: 'half', release: true });
  });

  test('vibrato: a regular 5–6 Hz wobble; a steady note or a jump is neither', () => {
    expect(techniquesFromContour(track(900, (t) => 30 * Math.sin((2 * Math.PI * 5.5 * t) / 1000)))).toEqual({ vibrato: true });
    expect(techniquesFromContour(track(900, (t) => 4 * Math.sin(t / 7)))).toEqual({});
    // Locking onto another string 2 semitones up is a jump, not a glide.
    expect(techniquesFromContour(track(700, (t) => (t < 300 ? 0 : 200))).bend).toBeUndefined();
    expect(techniquesFromContour(track(60, () => 0))).toEqual({});
  });
});

describe('pitchTrack', () => {
  test('follows a sine gliding up a whole step', () => {
    const rate = 48000;
    const x = new Float32Array(rate);
    let ph = 0;
    for (let i = 0; i < x.length; i++) {
      const cents = 200 * ramp((i / rate) * 1000, 200, 400);
      ph += (2 * Math.PI * 220 * 2 ** (cents / 1200)) / rate;
      x[i] = 0.5 * Math.sin(ph);
    }
    const t = pitchTrack(x, rate, 57, 50, 800);
    const at = (ms: number) => t.find((f) => f.ms >= ms)!.cents!;
    // The window looks ~25 ms ahead, so mid-glide reads a little high.
    expect(Math.abs(at(100))).toBeLessThan(5);
    expect(Math.abs(at(300) - 100)).toBeLessThan(20);
    expect(Math.abs(at(600) - 200)).toBeLessThan(5);
    expect(techniquesFromContour(t).bend?.preset).toBe('full');
  });
});

describe('buildDraft with techniques', () => {
  test('writes bends and vibrato on the note, and validates', () => {
    const bars: DraftBar[] = [{ tick: 0, timeSignature: [4, 4], tempo: 120 }];
    const res = buildDraft(
      [
        { startTick: 0, endTick: 1900, midi: 64, bend: { type: 'full' } },
        { startTick: 1920, endTick: 3800, midi: 67, vibrato: true, bend: { type: 'bendRelease', amount: 'half' } },
      ],
      bars,
      { title: 'T', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] },
    );
    const notes = res.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!.flatMap((b) => b.notes ?? []);
    expect(notes[0]).toMatchObject({ bend: { type: 'full' } });
    expect(notes.find((n) => n.tech)).toMatchObject({ tech: ['v'], bend: { type: 'bendRelease', amount: 'half' } });
    expect(validate(res.song).ok).toBe(true);
  });
});
