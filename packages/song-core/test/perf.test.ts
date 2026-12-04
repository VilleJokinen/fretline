// Validator performance targets (docs/04-validation.md#performance-target).
// The reference-PC numbers are the contract; CI runners are slower and noisier, so CI gets 3× headroom.

import { describe, expect, test } from 'bun:test';
import { generateLongSong } from '../../fixtures/scripts/generate-long.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

const slack = process.env.CI ? 3 : 1;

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
    expect(median(() => validate(json), 50)).toBeLessThan(5 * slack);
  });

  test('2000-bar, 8-track worst case validates in < 100 ms', () => {
    const song = generateLongSong();
    const r = validate(song);
    expect(r.ok).toBe(true);
    expect(r.expanded!.bars.length).toBe(2000);
    for (let i = 0; i < 5; i++) validate(song);
    Bun.gc(true);
    expect(median(() => validate(song), 15)).toBeLessThan(100 * slack);
  });
});
