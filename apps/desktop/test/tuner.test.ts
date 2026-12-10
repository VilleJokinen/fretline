import { describe, expect, test } from 'bun:test';
import { HOLD_MS, readTuner, TunerSmoother, tuningMidis } from '../src/recording/tuner.ts';

const STANDARD = tuningMidis(undefined, 'guitar');
const cents = (hz: number, c: number) => hz * 2 ** (c / 1200);

describe('readTuner', () => {
  test('names the note and the nearest open string', () => {
    const r = readTuner(cents(82.41, -12), STANDARD);
    expect(r.note).toBe('E2');
    expect(r.cents).toBeCloseTo(-12, 0);
    expect(r.string).toMatchObject({ number: 6, name: 'E2' });
    expect(r.string!.cents).toBeCloseTo(-12, 0);
  });

  test('a string tuned a semitone low reads against its own string, not the note below', () => {
    const r = readTuner(cents(110, -100), STANDARD);
    expect(r.note).toBe('G#2');
    expect(r.string?.name).toBe('A2');
    expect(r.string!.cents).toBeCloseTo(-100, 0);
  });

  test('uses the track tuning, and bass defaults', () => {
    const dropD = tuningMidis(['E4', 'B3', 'G3', 'D3', 'A2', 'D2'], 'guitar');
    expect(readTuner(73.42, dropD).string?.name).toBe('D2');
    expect(readTuner(41.2, tuningMidis(undefined, 'bass')).string).toMatchObject({ number: 4, name: 'E1' });
  });

  test('no string when far from all of them', () => {
    expect(readTuner(1000, STANDARD).string).toBeNull();
  });
});

describe('TunerSmoother', () => {
  test('median rejects one outlier and holds after the note stops', () => {
    const s = new TunerSmoother();
    let t = 0;
    for (const hz of [110, 110.2, 109.9, 113, 110.1]) s.push({ hz, clarity: 0.95 }, (t += 50));
    expect(s.current).toBeCloseTo(110.1, 1);
    s.push(null, (t += 50));
    expect(s.current).not.toBeNull();
    expect(s.stale(t + 300)).toBe(true);
    s.push(null, t + HOLD_MS + 100);
    expect(s.current).toBeNull();
  });

  test('a new note moves the reading at once; unclear readings are ignored', () => {
    const s = new TunerSmoother();
    s.push({ hz: 110, clarity: 0.95 }, 0);
    s.push({ hz: 110, clarity: 0.95 }, 50);
    s.push({ hz: 147, clarity: 0.95 }, 100);
    expect(s.current).toBe(147);
    s.push({ hz: 300, clarity: 0.5 }, 150);
    expect(s.current).toBe(147);
  });
});
