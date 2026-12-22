import { describe, expect, test } from 'bun:test';
import {
  analyzeCalibration as analyze,
  calibrationProblem,
  CLICK_COUNT,
  clickOffsetsMs,
  clickSamples,
  findClick,
  needsConfirm,
  summarize,
} from '../src/recording/calibrate.ts';

const analyzeCalibration = (...a: Parameters<typeof analyze>) => analyze(...a).result;

const RATE = 48000;

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
}

/** A recording of `lenMs` with the clicks heard at `first + offset + latency` and noise of amplitude `noise`. */
function synth(opts: { lenMs: number; firstMs: number; latencyMs: number | number[]; noise?: number; gain?: number; skip?: number[] }) {
  const n = Math.round((opts.lenMs / 1000) * RATE);
  const out = new Float32Array(n);
  const r = rng(7);
  for (let i = 0; i < n; i++) out[i] = (opts.noise ?? 0) * 2 * r();
  const click = clickSamples(RATE, opts.gain ?? 0.5);
  clickOffsetsMs().forEach((o, k) => {
    if (opts.skip?.includes(k)) return;
    const lat = Array.isArray(opts.latencyMs) ? opts.latencyMs[k]! : opts.latencyMs;
    const at = Math.round(((opts.firstMs + o + lat) / 1000) * RATE);
    for (let j = 0; j < click.length; j++) if (at + j < n) out[at + j]! += click[j]!;
  });
  return out;
}

/** The recorder's view: frame 0 at recorder ms 0, host = recorder + 1000, output map 50. */
const raw = (samples: Float32Array) => ({
  samples,
  sampleRate: RATE,
  stamps: Array.from({ length: Math.floor(samples.length / 480) }, (_, k) => [k * 480, k * 10] as [number, number]),
  beganAtMs: 0,
  overruns: 0,
});
const mapping = { clockOffset: 1000, ctxAnchor: 123, outputMap: 50 };
// Frame 0 is at host 1000 = ctx ms 950. A click scheduled at ctx ms T heard at host T + 50.
const scheduledAt = (first: number) => clickOffsetsMs().map((o) => first + o);

describe('calibration', () => {
  test('recovers a constant latency to well under 1 ms', () => {
    // First click scheduled at ctx 1500 ms; arrives 14.3 ms late.
    const sched = scheduledAt(1500);
    const r = analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 1500 - 950, latencyMs: 14.3 })), mapping, sched)!;
    expect(r).not.toBeNull();
    expect(Math.abs(r.latencyMs - 14.3)).toBeLessThan(0.4);
    expect(r.offsetMs).toBe(-r.latencyMs);
    expect(r.spreadMs).toBeLessThan(0.3);
    expect(r.used).toBe(CLICK_COUNT);
    expect(r.noisy).toBe(false);
  });

  test('works for any click phase and in noise', () => {
    for (const lat of [3.1, 9.77, 27.5, 61.2, 140]) {
      const r = analyzeCalibration(raw(synth({ lenMs: 7500, firstMs: 551, latencyMs: lat, noise: 0.05 })), mapping, scheduledAt(1501))!;
      expect(Math.abs(r.latencyMs - lat)).toBeLessThan(0.5);
    }
  });

  test('a negative-ish early arrival still resolves (within the search window)', () => {
    const r = analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: -5 })), mapping, scheduledAt(1500))!;
    expect(Math.abs(r.latencyMs + 5)).toBeLessThan(0.5);
  });

  test('median ignores a click found at a wrong place', () => {
    const lat = Array.from({ length: CLICK_COUNT }, (_, k) => (k === 3 ? 90 : 10));
    const r = analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: lat })), mapping, scheduledAt(1500))!;
    expect(r.latencyMs).toBeCloseTo(10, 0);
    expect(r.used).toBe(CLICK_COUNT - 1);
  });

  test('jittery clicks report a large spread and are flagged noisy', () => {
    const lat = [10, 14, 7, 13, 8, 15, 6, 12, 9, 13];
    const r = analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: lat })), mapping, scheduledAt(1500))!;
    expect(r.spreadMs).toBeGreaterThan(2);
    expect(r.noisy).toBe(true);
  });

  test('silence or too few clicks gives no result', () => {
    expect(analyzeCalibration(raw(new Float32Array(RATE * 7)), mapping, scheduledAt(1500))).toBeNull();
    const few = synth({ lenMs: 7000, firstMs: 550, latencyMs: 10, skip: [0, 1, 2, 3, 4, 5] });
    expect(analyzeCalibration(raw(few), mapping, scheduledAt(1500))).toBeNull();
    // Noise only.
    expect(
      analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: 10, noise: 0.3, gain: 0 })), mapping, scheduledAt(1500)),
    ).toBeNull();
  });

  test('a clock offset between recorder and host does not change the result', () => {
    const sched = scheduledAt(1500);
    const a = analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: 20 })), mapping, sched)!;
    const b = analyzeCalibration(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: 20 })), { ...mapping, ctxAnchor: -9999 }, sched)!;
    expect(b.latencyMs).toBeCloseTo(a.latencyMs, 6);
  });

  test('findClick is null outside the recording', () => {
    expect(findClick(new Float32Array(100), RATE, 0, 5000)).toBeNull();
  });

  test('summarize drops outliers and needs five clicks', () => {
    const hit = (latencyMs: number) => ({ atMs: 0, latencyMs, prominence: 20 });
    const r = summarize([hit(10), hit(10.2), hit(9.8), hit(10), hit(10.1), hit(40), null, null])!;
    expect(r.used).toBe(5);
    expect(r.latencyMs).toBe(10);
    expect(summarize([hit(10), hit(10), hit(10), hit(10), null, null, null, null])).toBeNull();
  });

  test('latencies up to 400 ms (Bluetooth, badly reported output) are found', () => {
    for (const lat of [250, 390]) {
      const r = analyzeCalibration(raw(synth({ lenMs: 7500, firstMs: 550, latencyMs: lat, noise: 0.02 })), mapping, scheduledAt(1500))!;
      expect(Math.abs(r.latencyMs - lat)).toBeLessThan(0.5);
    }
  });

  test('a latency past the window never locks onto the previous click', () => {
    // 480 ms late: with an even 500 ms beat the previous click would sit 20 ms early in every window.
    // The uneven gaps leave nothing consistent to find.
    expect(analyzeCalibration(raw(synth({ lenMs: 7500, firstMs: 550, latencyMs: 480 })), mapping, scheduledAt(1500))).toBeNull();
  });

  test('the click gaps are uneven and never shorter than the search window', () => {
    const o = clickOffsetsMs();
    expect(o).toHaveLength(CLICK_COUNT);
    const gaps = o.slice(1).map((t, k) => t - o[k]!);
    expect(new Set(gaps).size).toBe(gaps.length);
    expect(Math.min(...gaps)).toBeGreaterThan(420);
  });

  test('each failure says what to try', () => {
    expect(calibrationProblem({ result: null, found: 0, total: 10 }, true)).toContain('heard nothing');
    expect(calibrationProblem({ result: null, found: 0, total: 10 }, false)).toContain('No clicks reached the input');
    expect(calibrationProblem({ result: null, found: 3, total: 10 }, false)).toContain('Only 3 of 10 clicks');
    expect(calibrationProblem({ result: null, found: 8, total: 10 }, false)).toContain('different delays');
    const few = analyze(raw(synth({ lenMs: 7000, firstMs: 550, latencyMs: 10, skip: [0, 1, 2, 3, 4, 5, 6] })), mapping, scheduledAt(1500));
    expect(few).toMatchObject({ result: null, found: 3, total: CLICK_COUNT });
  });

  test('replacement asks only when far from the stored offset', () => {
    const r = summarize(Array.from({ length: 8 }, () => ({ atMs: 0, latencyMs: 14, prominence: 20 })))!;
    expect(needsConfirm(undefined, r)).toBe(false);
    expect(needsConfirm(-12, r)).toBe(false);
    expect(needsConfirm(-5, r)).toBe(true);
    expect(needsConfirm(0, r)).toBe(true);
  });
});
