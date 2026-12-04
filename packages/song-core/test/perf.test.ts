// Validator performance targets (docs/04-validation.md#performance-target).
// The targets are a contract for the reference PC only. Wall-clock time on any other machine says little,
// so the budget is scaled by where the test runs:
//   PERF_STRICT=1  the doc 04 target as written (run this on the reference PC before a release)
//   CI set         3× (shared runners are slower and noisier)
//   otherwise      1.25× (dev machines vary; the 2000-bar case sits at 75–90 ms on the dev laptop,
//                  so the exact 100 ms limit fails on anything ~15 % slower)
// The medians are logged so drift stays visible before it trips a budget.

import { describe, expect, test } from 'bun:test';
import { generateLongSong } from '../../fixtures/scripts/generate-long.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

const slack = process.env.PERF_STRICT ? 1 : process.env.CI ? 3 : 1.25;

function median(fn: () => void, runs: number): number {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    fn();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

describe('performance', () => {
  test('doc 03 example validates in < 5 ms', () => {
    const json = JSON.stringify(loadFixtures('valid').find((f) => f.name === 'riff-drop-c-sharp')!.json);
    for (let i = 0; i < 20; i++) validate(json); // warm up
    const ms = median(() => validate(json), 50);
    console.info(`perf: doc 03 example median ${ms.toFixed(2)} ms (budget ${5 * slack} ms)`);
    expect(ms).toBeLessThan(5 * slack);
  });

  test('2000-bar, 8-track worst case validates in < 100 ms', () => {
    const song = generateLongSong();
    const r = validate(song);
    expect(r.ok).toBe(true);
    expect(r.expanded!.bars.length).toBe(2000);
    for (let i = 0; i < 5; i++) validate(song);
    Bun.gc(true);
    const ms = median(() => validate(song), 15);
    console.info(`perf: 2000-bar worst case median ${ms.toFixed(1)} ms (budget ${100 * slack} ms)`);
    expect(ms).toBeLessThan(100 * slack);
  }, 30_000); // ~21 validations of the long song: over bun's 5 s default on a slow shared runner
});
