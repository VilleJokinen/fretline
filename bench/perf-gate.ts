// Perf regression gate (docs/11-testing.md#performance-tests). Fails on a > 20 % regression.
//   bun bench/perf-gate.ts --against <dir>   CI: compare this checkout with another checkout of the repo (the PR base)
//   bun bench/perf-gate.ts                   local: compare with bench/baseline.json
//   bun bench/perf-gate.ts --update          local: re-measure and rewrite bench/baseline.json
//
// Shared CI runners differ in CPU and noise from run to run (the same code measured 27.7 and 38 relative to a
// fixed calibration loop on two runs), so a stored number can't be compared across them. In CI the gate therefore
// measures this checkout and the PR base in the same process, alternating between them round by round, so machine
// speed and drift cancel out. The stored baseline only serves local runs, where the machine is the same each time.
// Every metric is the best of several rounds of medians, and a failing comparison is re-measured before it counts.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';

const BASELINE = new URL('./baseline.json', import.meta.url);
const THRESHOLD = 1.2;
const ATTEMPTS = 3;
const ROUNDS = 5;

interface Impl {
  validate(input: unknown): { song?: unknown };
  toAlphaTex(song: unknown): unknown;
  /** The playback clock's anchor (apps/desktop/src/recording/timing.ts): read on every position event while playing. */
  AnchorEstimator: new (speed?: number) => { add(songMs: number, ctxMs: number): void; readonly anchor: number };
  /** Opening a stored song (apps/desktop/src/library/library.ts); going back to one is cached. */
  prepare(format: 'json', data: string): unknown;
}

async function load(root: string): Promise<Impl> {
  const dir = resolve(root, 'packages/song-core/src');
  return {
    validate: (await import(`${dir}/validate.ts`)).validate,
    toAlphaTex: (await import(`${dir}/to-alphatex.ts`)).toAlphaTex,
    AnchorEstimator: (await import(resolve(root, 'apps/desktop/src/recording/timing.ts'))).AnchorEstimator,
    prepare: (await import(resolve(root, 'apps/desktop/src/library/library.ts'))).prepare,
  };
}

const example = readFileSync(new URL('../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url), 'utf8');
const long = generateLongSong();
const longJson = JSON.stringify(long);

interface Metric {
  name: string;
  /** Calls per timed sample: sub-millisecond work is timed in batches so timer resolution and GC don't dominate. */
  batch: number;
  runs: number;
  fn(impl: Impl, longSong: unknown): () => unknown;
}
const metrics: Metric[] = [
  { name: 'validate:example', batch: 100, runs: 15, fn: (i) => () => i.validate(example) },
  { name: 'validate:2000-bars', batch: 1, runs: 11, fn: (i) => () => i.validate(long) },
  { name: 'toAlphaTex:2000-bars', batch: 1, runs: 11, fn: (i, s) => () => i.toAlphaTex(s) },
  // 15 s of playback position events (every ~5 ms), the anchor read after each, as backing and take players do.
  {
    name: 'anchor:3000-events',
    batch: 1,
    runs: 7,
    fn: (i) => () => {
      const a = new i.AnchorEstimator(1);
      let x = 0;
      for (let k = 0; k < 3000; k++) {
        a.add(k * 5, 1000 + k * 5 + ((k * 7919) % 13) / 4);
        x += a.anchor;
      }
      return x;
    },
  },
  // Going back to a song opened a moment ago (the same stored text).
  { name: 'reopen:2000-bars', batch: 1, runs: 7, fn: (i) => () => i.prepare('json', longJson) },
];

function median(fn: () => unknown, batch: number, runs: number): number {
  for (let i = 0; i < 5; i++) fn();
  Bun.gc(true);
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    for (let j = 0; j < batch; j++) fn();
    t.push((performance.now() - a) / batch);
  }
  return t.sort((a, b) => a - b)[runs >> 1]!;
}

const against = process.argv.includes('--against') ? process.argv[process.argv.indexOf('--against') + 1] : undefined;
const impls = [await load('.'), ...(against ? [await load(against)] : [])];
const songs = impls.map((i) => i.validate(long).song);

/** Best-of-rounds ms per implementation. Rounds alternate which implementation goes first. */
function measure(): number[][] {
  return metrics.map((m) => {
    const best = impls.map(() => Infinity);
    for (let r = 0; r < ROUNDS; r++) {
      const order = impls.map((_, k) => k);
      if (r % 2) order.reverse();
      for (const k of order) best[k] = Math.min(best[k]!, median(m.fn(impls[k]!, songs[k]), m.batch, m.runs));
    }
    return best;
  });
}

function calibration(): number {
  return median(() => JSON.parse(longJson), 1, 15);
}

function report(failing: string[], attempt: number) {
  if (failing.length) console.log(`regression candidates (attempt ${attempt}/${ATTEMPTS}):\n  ${failing.join('\n  ')}`);
}

const pct = (r: number) => `${r >= 1 ? '+' : ''}${((r - 1) * 100).toFixed(0)} %`;

if (process.argv.includes('--update')) {
  const cal = calibration();
  const ratios = Object.fromEntries(measure().map((ms, i) => [metrics[i]!.name, ms[0]! / cal]));
  writeFileSync(BASELINE, JSON.stringify({ threshold: THRESHOLD, ratios }, null, 2) + '\n');
  console.log('baseline written', ratios);
  process.exit(0);
}

const stored: { ratios: Record<string, number> } = against ? { ratios: {} } : JSON.parse(readFileSync(BASELINE, 'utf8'));
let failing: string[] = [];
for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  const cal = against ? 1 : calibration();
  const results = measure();
  failing = [];
  results.forEach((ms, i) => {
    const name = metrics[i]!.name;
    if (!against && stored.ratios[name] === undefined) {
      console.log(`${name.padEnd(24)} ${(ms[0]! / cal).toFixed(3)} (not in bench/baseline.json yet: run bun run bench:update)`);
      return;
    }
    const ratio = against ? ms[0]! / ms[1]! : ms[0]! / cal / stored.ratios[name]!;
    const detail = against
      ? `${ms[0]!.toFixed(3)} ms vs base ${ms[1]!.toFixed(3)} ms`
      : `${(ms[0]! / cal).toFixed(3)} vs baseline ${stored.ratios[name]!.toFixed(3)}`;
    console.log(`${name.padEnd(24)} ${detail}  (${pct(ratio)})`);
    if (!(ratio <= THRESHOLD)) failing.push(`${name}: ${detail} (${pct(ratio)})`);
  });
  if (!failing.length) {
    console.log('perf gate: ok');
    process.exit(0);
  }
  report(failing, attempt);
}
console.error(`\nperf gate: FAILED after ${ATTEMPTS} attempts (limit +${Math.round((THRESHOLD - 1) * 100)} %)\n  ${failing.join('\n  ')}`);
if (!against) console.error('If the slowdown is intended, run `bun run bench:update` and commit bench/baseline.json.');
process.exit(1);
