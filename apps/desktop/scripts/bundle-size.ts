// Bundle budget for the web build (docs/11-testing.md#performance-tests, CI job `perf`).
//   bun run bench:bundle            build the web app into a temp folder and check it against bench/bundle-budget.json
//   bun run bench:bundle --update   rewrite the budget from this build
//
// Byte counts are deterministic, so unlike the timing gate this needs no repeats or base comparison. It fails when:
// - the JavaScript a cold start loads (the entry chunk with its static imports, and the score player with alphaTab)
//   grows more than 10 % past the budget, gzipped;
// - a module meant to load only on demand ends up in the startup chunks;
// - alphaTab is bundled more than once.
import { build, type Rollup } from 'vite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET = new URL('../../../bench/bundle-budget.json', import.meta.url);
const HEADROOM = 1.1;
const DESKTOP = join(import.meta.dir, '..');

/** Modules that must stay out of the startup chunks: they load when a feature is first used. */
const ON_DEMAND = [/node_modules\/onnxruntime-web\//, /node_modules\/spessasynth_(core|lib)\//, /song-core\/src\/import-score\.ts$/];

const outDir = mkdtempSync(join(tmpdir(), 'fretline-bundle-'));
let bundle: Rollup.OutputBundle = {};
const cwd = process.cwd();
process.chdir(DESKTOP);
try {
  await build({
    configFile: join(DESKTOP, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true },
    plugins: [
      {
        name: 'fretline-bundle-size',
        generateBundle(_o, b) {
          bundle = b;
        },
      },
    ],
  });
} finally {
  process.chdir(cwd);
  rmSync(outDir, { recursive: true, force: true });
}

const chunks = Object.values(bundle).filter((c): c is Rollup.OutputChunk => c.type === 'chunk');
const byName = new Map(chunks.map((c) => [c.fileName, c]));
/** A chunk and everything it imports statically. */
function closure(start: Rollup.OutputChunk[], skip = new Set<string>()): Rollup.OutputChunk[] {
  const seen = new Map<string, Rollup.OutputChunk>();
  const visit = (c: Rollup.OutputChunk | undefined) => {
    if (!c || seen.has(c.fileName) || skip.has(c.fileName)) return;
    seen.set(c.fileName, c);
    c.imports.forEach((n) => visit(byName.get(n)));
  };
  start.forEach(visit);
  return [...seen.values()];
}
const gzKB = (cs: Rollup.OutputChunk[]) => cs.reduce((a, c) => a + gzipSync(c.code).length, 0) / 1024;

const entry = closure(chunks.filter((c) => c.isEntry));
const playerChunk = chunks.find((c) => c.facadeModuleId?.endsWith('/src/player/AlphaTabPlayer.ts'));
if (!playerChunk) throw new Error('no chunk for src/player/AlphaTabPlayer.ts');
const player = closure([playerChunk], new Set(entry.map((c) => c.fileName)));

const measured: Record<string, number> = {
  'entry (gzip KB)': gzKB(entry),
  'player + alphaTab (gzip KB)': gzKB(player),
};

const problems: string[] = [];
const alphaTabCopies = chunks.filter((c) => Object.keys(c.modules).some((id) => id.endsWith('/alphaTab.core.mjs'))).length;
if (alphaTabCopies !== 1)
  problems.push(`alphaTab is bundled ${alphaTabCopies} times (expected once; see resolve.dedupe in vite.config.ts)`);
for (const c of [...entry, ...player])
  for (const id of Object.keys(c.modules))
    if (ON_DEMAND.some((re) => re.test(id))) problems.push(`${id.replace(/.*node_modules\//, '')} is in the startup chunk ${c.fileName}`);

if (process.argv.includes('--update')) {
  const rounded = Object.fromEntries(Object.entries(measured).map(([k, v]) => [k, Math.round(v)]));
  writeFileSync(BUDGET, JSON.stringify({ headroom: HEADROOM, budget: rounded }, null, 2) + '\n');
  console.log('bundle budget written', rounded);
} else {
  const { budget } = JSON.parse(readFileSync(BUDGET, 'utf8')) as { budget: Record<string, number> };
  for (const [k, v] of Object.entries(measured)) {
    const limit = budget[k]! * HEADROOM;
    console.log(`${k.padEnd(28)} ${v.toFixed(1).padStart(8)}  (budget ${budget[k]}, limit ${limit.toFixed(0)})`);
    if (v > limit) problems.push(`${k}: ${v.toFixed(1)} KB is over the limit of ${limit.toFixed(0)} KB`);
  }
}
if (problems.length) {
  console.error(`\nbundle size: FAILED\n  ${problems.join('\n  ')}`);
  console.error('If the growth is intended, run `bun run bench:bundle --update` and commit bench/bundle-budget.json.');
  process.exit(1);
}
console.log('bundle size: ok');
