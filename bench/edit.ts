/// <reference lib="dom" />
// How long one edit to a very long song blocks the main thread, alone in edit mode, and what it is spent on.
// Report only (docs/perf-baseline.md has the numbers); bench/coop.ts measures the same with a band typing.
//
//   VITE_TEST_SONGS=1 bun run build:web && bun bench/edit.ts [--bars 1000] [--n 7] [--dist path] [--split]
//
// The song is `--bars` written bars × 8 tracks. Each edit waits until everything after the last one is done.
// `edit` is the longest main-thread task until the edit is drawn, `after` the longest one from then on (the song's check,
// its MIDI, saving) and `after from` when that one starts, counted from the edit. `all` is everything together.
// `--split` adds a CPU profile's time per part. It needs a build with names:
//   cd apps/desktop && bunx vite build --minify false --outDir <path>
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BARS = Number(opt('bars') ?? 1000);
const N = Number(opt('n') ?? 7);
const SPLIT = args.includes('--split');
const DIST = resolve(opt('dist') ?? join(import.meta.dir, '../apps/desktop/dist'));
if (!existsSync(join(DIST, 'index.html'))) throw new Error(`No build at ${DIST}; run VITE_TEST_SONGS=1 bun run build:web first.`);

/** A profile sample counts for the outermost of these functions it is in. */
const PARTS: Record<string, string> = {
  toAlphaTex: 'song to alphaTex',
  readScore: 'parse alphaTex',
  _postBinaryScore: 'encode for the worker',
  _handleWorkerMessage: 'bounds and results from the worker',
  loadMidiForScore: 'MIDI',
  emitLoaded: 'song loaded (Svelte)',
};

const song = generateLongSong() as { meta: { title: string }; sections: { repeat?: number }[] };
song.sections = song.sections.slice(0, Math.ceil(BARS / 25));
for (const s of song.sections) delete s.repeat;
song.meta.title = 'Bench Edit';

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const file = Bun.file(join(DIST, path === '/' ? '/index.html' : path));
    return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 });
  },
});
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })).newPage();
page.on('pageerror', (e) => console.error('page error:', e));

interface Log {
  long: { at: number; ms: number }[];
  drawn: number;
}
declare const window: Window & { fretline: any; __edit: Log }; // eslint-disable-line @typescript-eslint/no-explicit-any

await page.goto(`http://localhost:${server.port}/`);
await page.waitForFunction(() => window.fretline?.renderVersion > 0 && window.fretline.soundFontReady);
await page.evaluate(() => window.fretline.showSong?.());
await page.evaluate(async (text) => {
  const app = window.fretline;
  const log: Log = (window.__edit = { long: [], drawn: 0 });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => log.long.push({ at: e.startTime, ms: e.duration }))).observe({
    type: 'longtask',
  });
  const rendered = async (v: number) => {
    while (app.renderVersion === v || app.rendering) await new Promise((r) => setTimeout(r, 20));
  };
  let v = app.renderVersion;
  await app.importFiles([new File([text], 'bench-edit.json', { type: 'application/json' })]);
  await rendered(v);
  app.updateSettings((s: { display: { tabEditor: boolean } }) => (s.display.tabEditor = true));
  v = app.renderVersion;
  app.enterEdit(1);
  await rendered(v);
  app.player.onRendered.on(() => (log.drawn = performance.now()));
}, JSON.stringify(song));
await page.waitForTimeout(2000);

const cdp = await page.context().newCDPSession(page);
await cdp.send('Performance.enable');
const taskMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
const place = (bar: number) =>
  page.evaluate((bar) => {
    const app = window.fretline;
    app.editor.place({ trackId: 'gtr2', bar, beat: 0, string: 2 });
    app.editCaret = app.editor.caret;
  }, bar);

async function measure(what: string, act: (i: number) => Promise<unknown>): Promise<void> {
  const edit: number[] = [];
  const after: { at: number; ms: number }[] = [];
  const all: number[] = [];
  const drawn: number[] = [];
  if (SPLIT) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  for (let i = 0; i < N; i++) {
    const before = await taskMs();
    const from = await page.evaluate(() => {
      window.__edit.long.length = 0;
      return performance.now();
    });
    await act(i);
    // Drawn, and then quiet: the MIDI follows the drawing.
    await page.waitForFunction((from) => window.__edit.drawn > from, from);
    await page.waitForTimeout(2800);
    const log = await page.evaluate(() => window.__edit);
    const none = { at: from, ms: 0 };
    const most = (xs: Log['long']) => xs.reduce((a, b) => (b.ms > a.ms ? b : a), none);
    edit.push(most(log.long.filter((l) => l.at < log.drawn)).ms);
    const late = most(log.long.filter((l) => l.at >= log.drawn));
    after.push({ at: late.at - from, ms: late.ms });
    drawn.push(log.drawn - from);
    all.push((await taskMs()) - before);
  }
  console.log(
    `${what.padEnd(14)} edit ${median(edit).toFixed(0).padStart(5)} (max ${Math.max(...edit).toFixed(0)})   ` +
      `after ${median(after.map((a) => a.ms))
        .toFixed(0)
        .padStart(5)} from ${median(after.map((a) => a.at))
        .toFixed(0)
        .padStart(5)}   ` +
      `all ${median(all).toFixed(0).padStart(5)}   drawn after ${median(drawn).toFixed(0).padStart(5)}`,
  );
  if (!SPLIT) return;
  const { profile } = await cdp.send('Profiler.stop');
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const part = new Map<number, string>();
  const walk = (id: number, inside: string | undefined) => {
    const n = nodes.get(id)!;
    const name = n.callFrame.functionName;
    const here = inside ?? PARTS[name];
    if (here) part.set(id, here);
    else if (name === '(garbage collector)') part.set(id, 'garbage collection');
    else if (name !== '(idle)' && name !== '(program)') part.set(id, 'other');
    n.children?.forEach((c) => walk(c, here));
  };
  walk(profile.nodes[0]!.id, undefined);
  const sum = new Map<string, number>();
  profile.samples!.forEach((id, i) => {
    const p = part.get(id);
    if (p) sum.set(p, (sum.get(p) ?? 0) + profile.timeDeltas![i]! / 1000 / N);
  });
  for (const [p, ms] of [...sum].sort((a, b) => b[1] - a[1])) if (ms >= 1) console.log(`    ${p.padEnd(36)} ${ms.toFixed(0).padStart(5)}`);
  if (opt('profile')) await Bun.write(`${opt('profile')}-${what.replaceAll(' ', '-')}.cpuprofile`, JSON.stringify(profile));
}

console.log(`${song.sections.length * 25} bars × 8 tracks, median of ${N}, ms`);
const MID = Math.floor(BARS / 3);
// The first edits also compile the code: not reported as an edit.
await place(MID);
await measure('(warm-up)', (i) => page.keyboard.press(String((i % 8) + 1)));
await measure('note', async (i) => {
  await place(MID + (i % 4));
  await page.keyboard.press(String(((i * 3 + 1) % 8) + 1));
});
await place(MID);
await measure('insert a bar', () => page.evaluate(() => window.fretline.runEdit({ kind: 'insertBar', where: 'after' })));
await browser.close();
void server.stop(true);
