// Perf regression gate (docs/11-testing.md#performance-tests).
//   bun bench/perf-gate.ts            compare against bench/baseline.json, exit 1 on > 20 % regression
//   bun bench/perf-gate.ts --update   re-measure and rewrite bench/baseline.json
//
// Absolute milliseconds don't transfer between machines, so every metric is stored as a ratio to a calibration
// workload (JSON.parse of the 2000-bar song) measured in the same process. The ratio is what's compared.
// Each metric is the best of several rounds of medians, and a failing comparison is re-measured before it counts,
// because shared CI runners are noisy.
import { readFileSync, writeFileSync } from 'node:fs';
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';
import { toAlphaTex } from '../packages/song-core/src/to-alphatex.ts';
import { validate } from '../packages/song-core/src/validate.ts';

const BASELINE = new URL('./baseline.json', import.meta.url);
const THRESHOLD = 1.2;
const ATTEMPTS = 3;
const ROUNDS = 5;

function median(fn: () => unknown, runs: number): number {
  for (let i = 0; i < 5; i++) fn();
  Bun.gc(true);
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    fn();
    t.push(performance.now() - a);
  }
  return t.sort((a, b) => a - b)[runs >> 1]!;
}

const best = (fn: () => unknown, runs: number) => Math.min(...Array.from({ length: ROUNDS }, () => median(fn, runs)));

const example = readFileSync(new URL('../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url), 'utf8');
const long = generateLongSong();
const longSong = validate(long).song!;
const longJson = JSON.stringify(long);

function measure(): Record<string, number> {
  const calibration = best(() => JSON.parse(longJson), 15);
  const ms = {
    'validate:example': best(() => validate(example), 41),
    'validate:2000-bars': best(() => validate(long), 11),
    'toAlphaTex:2000-bars': best(() => toAlphaTex(longSong), 11),
  };
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(ms)) {
    out[k] = v / calibration;
    console.log(`${k.padEnd(24)} ${v.toFixed(2).padStart(8)} ms  ratio ${out[k]!.toFixed(3)}`);
  }
  console.log(`${'calibration'.padEnd(24)} ${calibration.toFixed(2).padStart(8)} ms`);
  return out;
}

if (process.argv.includes('--update')) {
  const ratios = measure();
  writeFileSync(BASELINE, JSON.stringify({ threshold: THRESHOLD, ratios }, null, 2) + '\n');
  console.log('baseline written');
  process.exit(0);
}

const baseline: { ratios: Record<string, number> } = JSON.parse(readFileSync(BASELINE, 'utf8'));
let failing: string[] = [];
for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  console.log(`\nattempt ${attempt}/${ATTEMPTS}`);
  const now = measure();
  failing = Object.entries(baseline.ratios)
    .filter(([k, base]) => now[k] === undefined || now[k]! > base * THRESHOLD)
    .map(
      ([k, base]) =>
        `${k}: ${now[k]?.toFixed(3)} vs baseline ${base.toFixed(3)} (+${(((now[k] ?? Infinity) / base - 1) * 100).toFixed(0)} %)`,
    );
  if (!failing.length) {
    console.log('\nperf gate: ok');
    process.exit(0);
  }
  console.log(`regression candidates:\n  ${failing.join('\n  ')}`);
}
console.error(`\nperf gate: FAILED after ${ATTEMPTS} attempts (limit +${Math.round((THRESHOLD - 1) * 100)} %)\n  ${failing.join('\n  ')}`);
console.error('If the slowdown is intended, run `bun run bench:update` and commit bench/baseline.json.');
process.exit(1);
