// Validation and conversion timings (docs/11-testing.md#performance-tests). Report only.
import { readFileSync } from 'node:fs';
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';
import { roundTrip } from '../packages/song-core/src/roundtrip.ts';
import { toAlphaTex } from '../packages/song-core/src/to-alphatex.ts';
import { validate } from '../packages/song-core/src/validate.ts';

function bench(name: string, fn: () => unknown, runs = 21) {
  for (let i = 0; i < 5; i++) fn();
  Bun.gc(true);
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    fn();
    t.push(performance.now() - a);
  }
  t.sort((a, b) => a - b);
  console.log(`${name.padEnd(36)} median ${t[runs >> 1]!.toFixed(2).padStart(8)} ms   min ${t[0]!.toFixed(2).padStart(8)} ms`);
}

const example = readFileSync(new URL('../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url), 'utf8');
const long = generateLongSong();
const exampleSong = validate(example).song!;
const longSong = validate(long).song!;

bench('validate: doc 03 example', () => validate(example));
bench('toAlphaTex: doc 03 example', () => toAlphaTex(exampleSong));
bench('roundTrip: doc 03 example', () => roundTrip(exampleSong));
bench('validate: 2000 bars x 8 tracks', () => validate(long), 11);
bench('toAlphaTex: 2000 bars x 8 tracks', () => toAlphaTex(longSong), 11);
bench('roundTrip: 2000 bars x 8 tracks', () => roundTrip(longSong), 5);
