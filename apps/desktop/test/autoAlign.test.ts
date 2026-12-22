import { describe, expect, test } from 'bun:test';
import { autoAlign } from '../src/recording/autoAlign.ts';
import { detectOnsets, fft } from '../src/recording/onsets.ts';

const RATE = 48000;

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
}

interface Pluck {
  ms: number;
  freq: number;
  gain?: number;
}

/**
 * A synthetic direct guitar signal: each pluck is a few decaying harmonics with a 1 ms attack
 * and a short noise burst (the pick). Earlier notes keep ringing under later ones unless `cut`.
 */
function guitar(lenMs: number, plucks: Pluck[], opts: { noise?: number; cut?: boolean; seed?: number; rate?: number } = {}): Float32Array {
  const RATE = opts.rate ?? 48000;
  const n = Math.round((lenMs / 1000) * RATE);
  const out = new Float32Array(n);
  const r = rng(opts.seed ?? 3);
  for (let i = 0; i < n; i++) out[i] = (opts.noise ?? 0.001) * 2 * r();
  const sorted = [...plucks].sort((a, b) => a.ms - b.ms);
  sorted.forEach((p, idx) => {
    const start = Math.round((p.ms / 1000) * RATE);
    const next = opts.cut && sorted[idx + 1] ? Math.round((sorted[idx + 1]!.ms / 1000) * RATE) : n;
    const g = p.gain ?? 0.4;
    const attack = RATE / 1000;
    // Harmonic h is sin(2π·f·h·t) / h^1.3 · e^(−h·t), with the e^(−3t) envelope folded in. Stepped
    // by rotation and a per-sample decay factor rather than Math.sin/Math.exp per sample: same
    // signal (to ~1e-12), about 10× faster, which keeps this file well inside the test timeout.
    const H = 6;
    const cos = new Float64Array(H);
    const sin = new Float64Array(H);
    const re = new Float64Array(H);
    const im = new Float64Array(H);
    const decay = new Float64Array(H);
    for (let h = 1; h <= H; h++) {
      const w = (2 * Math.PI * p.freq * h) / RATE;
      cos[h - 1] = Math.cos(w);
      sin[h - 1] = Math.sin(w);
      re[h - 1] = 1 / h ** 1.3; // amplitude · cos(phase), phase 0 at the pluck
      im[h - 1] = 0; // amplitude · sin(phase): the sample value
      decay[h - 1] = Math.exp(-(h + 3) / RATE);
    }
    for (let i = start; i < Math.min(n, next, start + RATE * 2); i++) {
      let s = 0;
      for (let k = 0; k < H; k++) {
        s += im[k]!;
        const nr = (re[k]! * cos[k]! - im[k]! * sin[k]!) * decay[k]!;
        im[k] = (re[k]! * sin[k]! + im[k]! * cos[k]!) * decay[k]!;
        re[k] = nr;
      }
      if (i - start < RATE * 0.003) s += 0.6 * r();
      out[i]! += g * Math.min(1, (i - start) / attack) * s * 0.5;
    }
  });
  return out;
}

const FREQS = [82.4, 110, 146.8, 196, 246.9, 329.6];
/** A riff: 8ths at 120 bpm (250 ms) with some 16ths and rests, varied pitch and level. */
function riff(bars: number, firstMs = 500): number[] {
  const out: number[] = [];
  const pattern = [0, 250, 375, 500, 750, 1000, 1250, 1375, 1750]; // ms in a 2000 ms bar
  for (let b = 0; b < bars; b++) for (const p of pattern) out.push(firstMs + b * 2000 + p);
  return out;
}
const plucksAt = (times: number[], shift = 0, jitter = 0, seed = 11): Pluck[] => {
  const r = rng(seed);
  return times.map((t, i) => ({
    ms: t + shift + jitter * 2 * r(),
    freq: FREQS[i % FREQS.length]!,
    gain: 0.25 + (0.2 * ((i * 7) % 5)) / 4,
  }));
};

describe('fft', () => {
  test('a pure tone lands in its bin', () => {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
    fft(re, im);
    expect(Math.hypot(re[5]!, im[5]!)).toBeCloseTo(32, 6);
    expect(Math.hypot(re[6]!, im[6]!)).toBeLessThan(1e-9);
  });
});

describe('detectOnsets', () => {
  test('finds each pluck within 3 ms, over ringing notes', () => {
    const times = riff(4);
    const audio = guitar(9000, plucksAt(times));
    const found = detectOnsets(audio, RATE);
    expect(found.length).toBe(times.length);
    for (const t of times) {
      const near = found.reduce((a, o) => (Math.abs(o.ms - t) < Math.abs(a.ms - t) ? o : a));
      expect(Math.abs(near.ms - t)).toBeLessThan(3);
    }
  });

  test('a strummed chord is one onset, at its first string', () => {
    const plucks: Pluck[] = [];
    for (const at of [500, 1500, 2500]) FREQS.forEach((freq, k) => plucks.push({ ms: at + k * 4, freq, gain: 0.15 }));
    const found = detectOnsets(guitar(3500, plucks), RATE);
    expect(found.map((o) => Math.round(o.ms / 100) * 100)).toEqual([500, 1500, 2500]);
    for (const o of found) expect(Math.abs(o.ms - Math.round(o.ms / 100) * 100)).toBeLessThan(5);
  });

  test('quiet notes after loud ones are found (−15 dB)', () => {
    const times = [500, 1000, 1250, 1500, 2000, 2250, 2500];
    const plucks = times.map((ms, i) => ({ ms, freq: FREQS[i % 6]!, gain: i % 3 === 0 ? 0.5 : 0.09 }));
    const found = detectOnsets(guitar(3500, plucks), RATE);
    expect(found.length).toBe(times.length);
  });

  test('silence and low noise give no onsets', () => {
    expect(detectOnsets(new Float32Array(RATE), RATE)).toEqual([]);
    const noise = guitar(2000, [], { noise: 0.003 });
    expect(detectOnsets(noise, RATE).length).toBeLessThanOrEqual(1);
  });

  test('works on other sample rates', () => {
    const times = riff(2);
    const x = guitar(5000, plucksAt(times), { rate: 44100 });
    const found = detectOnsets(x, 44100);
    expect(found.length).toBe(times.length);
    for (let i = 0; i < times.length; i++) expect(Math.abs(found[i]!.ms - times[i]!)).toBeLessThan(3);
  });
});

describe('autoAlign', () => {
  const grid = riff(8);
  const lenMs = 18000;

  for (const late of [-120, -37, 0, 18, 64, 140]) {
    test(`a take ${late} ms off the grid comes back within 2 ms`, () => {
      const audio = guitar(lenMs, plucksAt(grid, late, 8));
      const res = autoAlign(detectOnsets(audio, RATE), grid);
      expect(res.ok).toBe(true);
      expect(Math.abs(res.deltaMs + late)).toBeLessThan(2);
      expect(res.confidence).toBeGreaterThan(0.9);
    });
  }

  test('loose playing (±15 ms) still finds the average', () => {
    const audio = guitar(lenMs, plucksAt(grid, 30, 15, 5));
    const res = autoAlign(detectOnsets(audio, RATE), grid);
    expect(res.ok).toBe(true);
    expect(Math.abs(res.deltaMs + 30)).toBeLessThan(5);
  });

  test('a take of part of the song is judged on that part only', () => {
    const part = grid.filter((t) => t > 6000 && t < 12000);
    const audio = guitar(lenMs, plucksAt(part, 22));
    const res = autoAlign(detectOnsets(audio, RATE), grid);
    expect(res.ok).toBe(true);
    expect(Math.abs(res.deltaMs + 22)).toBeLessThan(2);
  });

  test('a steady 16th riff picks the small shift, not one 16th away', () => {
    const sixteenths = Array.from({ length: 64 }, (_, i) => 500 + i * 125);
    const audio = guitar(9500, plucksAt(sixteenths, -10), { cut: true });
    const res = autoAlign(detectOnsets(audio, RATE), sixteenths);
    expect(res.ok).toBe(true);
    expect(Math.abs(res.deltaMs - 10)).toBeLessThan(2);
  });

  test('something else entirely is declined', () => {
    const r = rng(99);
    const random = Array.from({ length: 60 }, () => 500 + (r() + 0.5) * 16000).sort((a, b) => a - b);
    const audio = guitar(lenMs, plucksAt(random));
    const res = autoAlign(detectOnsets(audio, RATE), grid);
    expect(res.ok).toBe(false);
    expect(res.reason).toBeTruthy();
  });

  test('an empty take is declined', () => {
    const res = autoAlign([], grid);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('No notes');
  });

  test('too few notes is declined', () => {
    const few = grid.slice(0, 4);
    const res = autoAlign(
      few.map((ms) => ({ ms, strength: 1 })),
      grid,
    );
    expect(res.ok).toBe(false);
  });
});
