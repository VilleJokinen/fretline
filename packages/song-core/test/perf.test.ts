// Validator performance targets (docs/04-validation.md#performance-target).
// The targets are wall-clock times on the reference PC. On any other machine, or on a busy one, a fixed
// millisecond budget fails for reasons that have nothing to do with the code (the 2000-bar case takes
// 75–90 ms on the dev laptop and 145–215 ms in a 4-core container, same commit). So the long-song budget
// here is relative: it is timed right after a calibration workload (JSON.parse of the same long
// song), so load and CPU speed hit both alike, and the ratio may be at most 3× the one in
// bench/baseline.json. That still fails on an algorithmic slowdown; the fine-grained gate (> 20 %
// against the PR base, same runner) is `bench/perf-gate.ts`, CI job `perf`.
//   PERF_STRICT=1  also asserts the doc 04 targets in milliseconds (run on the reference PC before a release)
// The medians are logged so drift stays visible.

import { describe, expect, test } from 'bun:test';
import baseline from '../../../bench/baseline.json';
import { generateLongSong } from '../../fixtures/scripts/generate-long.ts';
import type { Song } from '../src/schema.ts';
import { summaryOf } from '../src/summary.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

/** How far over the stored ratio a metric may go before this test fails. The perf job is the tight check. */
const ALLOWANCE = 3;
const strict = !!process.env.PERF_STRICT;

const long = generateLongSong();
const longJson = JSON.stringify(long);
const calibrate = () => JSON.parse(longJson);

/** Median ms per call over `runs` samples of `batch` calls, after a warm-up and a full GC. */
function median(fn: () => unknown, batch: number, runs: number): number {
  for (let i = 0; i < 5; i++) fn();
  Bun.gc(true);
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    for (let j = 0; j < batch; j++) fn();
    t.push((performance.now() - a) / batch);
  }
  return t.sort((x, y) => x - y)[runs >> 1]!;
}

/** The metric and the calibration back to back, so both see the same machine speed and load. */
function measure(fn: () => unknown, batch: number, runs: number): { ms: number; cal: number } {
  return { ms: median(fn, batch, runs), cal: median(calibrate, 1, 15) };
}

/** Best ratio of up to three measurements: a burst of load during one doesn't fail the test. */
function ratioCheck(name: keyof typeof baseline.ratios, fn: () => unknown, batch: number, runs: number, targetMs: number) {
  const limit = baseline.ratios[name] * ALLOWANCE;
  let best = { ms: Infinity, cal: 1, ratio: Infinity };
  for (let attempt = 0; attempt < 3 && best.ratio > limit; attempt++) {
    const m = measure(fn, batch, runs);
    if (m.ms / m.cal < best.ratio) best = { ...m, ratio: m.ms / m.cal };
  }
  console.info(
    `perf: ${name} median ${best.ms.toFixed(2)} ms, ${best.ratio.toFixed(3)}× calibration ` +
      `(baseline ${baseline.ratios[name].toFixed(3)}, limit ${limit.toFixed(3)}; doc 04 target ${targetMs} ms)`,
  );
  expect(best.ratio).toBeLessThan(limit);
  if (strict) expect(best.ms).toBeLessThan(targetMs);
}

describe('performance', () => {
  // Small enough that the doc 04 target itself has ~10× headroom on a slow, overloaded machine (0.4 ms
  // with six busy loops on four cores), so it stays absolute. A ratio to the long-song calibration is
  // noisy at this size (0.025–0.05 against a 0.02 baseline), so it is left to the perf job.
  test('doc 03 example validates in < 5 ms', () => {
    const json = JSON.stringify(loadFixtures('valid').find((f) => f.name === 'riff-drop-c-sharp')!.json);
    const ms = median(() => validate(json), 100, 15);
    console.info(`perf: validate:example median ${ms.toFixed(2)} ms (doc 04 target 5 ms)`);
    expect(ms).toBeLessThan(5);
  });

  // Under 1 ms on a laptop, so the target itself has room for a slow machine too.
  test('the summary of a 200-bar, 8-track song takes < 5 ms', () => {
    const song = { ...long, sections: (long.sections as unknown[]).slice(0, 4) } as unknown as Song;
    expect(summaryOf(song)!.bars).toBe(200);
    const ms = median(() => summaryOf(song), 10, 15);
    console.info(`perf: summary:200-bars median ${ms.toFixed(2)} ms (target 5 ms)`);
    expect(ms).toBeLessThan(5);
  });

  test('2000-bar, 8-track worst case validates in < 100 ms', () => {
    const r = validate(long);
    expect(r.ok).toBe(true);
    expect(r.expanded!.bars.length).toBe(2000);
    ratioCheck('validate:2000-bars', () => validate(long), 1, 11, 100);
  }, 60_000); // up to 3 × 16 validations of the long song plus calibration: generous for a busy runner
});
