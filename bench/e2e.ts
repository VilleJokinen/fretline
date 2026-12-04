/// <reference lib="dom" />
// End-to-end timings of the web build in headless Chromium (docs/11-testing.md#performance-tests).
// Report only: CI runners and headless Chromium are not the reference PC. Use it to compare
// before/after a change on the same machine.
//
//   bun run build:web && bun bench/e2e.ts [--runs 5] [--profile out.cpuprofile] [--dist path]
//
// Measures, per run, from navigation start: library visible, first song rendered, SoundFont ready;
// then opening a generated 200-bar × 4-track Song JSON (open → rendered), switching back to a small
// song, 10 s of playback (main-thread long tasks, rAF frame gaps) and the JS heap.
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';
import { chromium, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const RUNS = Number(opt('runs') ?? 5);
const PROFILE = opt('profile');
const DIST = resolve(opt('dist') ?? join(import.meta.dir, '../apps/desktop/dist'));
if (!existsSync(join(DIST, 'index.html'))) throw new Error(`No build at ${DIST}; run bun run build:web first.`);

/** The doc 07 budget song: 200 played bars, 4 tracks. */
function song200x4(): string {
  const s = generateLongSong() as {
    meta: { title: string };
    tracks: { id: string }[];
    sections: { bars: { tracks: Record<string, unknown> }[] }[];
  };
  const keep = new Set(['gtr1', 'gtr2', 'bass', 'drums']);
  s.tracks = s.tracks.filter((t) => keep.has(t.id));
  s.sections = s.sections.slice(0, 4);
  for (const sec of s.sections) for (const b of sec.bars) for (const id of Object.keys(b.tracks)) if (!keep.has(id)) delete b.tracks[id];
  s.meta.title = 'Bench 200 Bars';
  return JSON.stringify(s);
}

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') path = '/index.html';
    const file = Bun.file(join(DIST, path));
    return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 });
  },
});
const URL_ = `http://localhost:${server.port}/`;

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'],
});

type App = {
  renderVersion: number;
  soundFontReady: boolean;
  entries: { id: string; title: string }[];
  current: { id: string } | null;
  playing: boolean;
  importFiles(f: File[]): Promise<void>;
  open(e: unknown): Promise<void>;
  playPause(): void;
};
declare const window: Window & { fretline: App; __bench: { longTasks: number[]; frames: number[]; recording: boolean } };

async function waitFor(page: Page, fn: string, timeout = 30_000): Promise<number> {
  const h = await page.waitForFunction(`(${fn}) ? performance.now() : 0`, undefined, { polling: 'raf', timeout });
  return (await h.jsonValue()) as number;
}

interface Run {
  libraryVisible: number;
  firstRender: number;
  soundFontReady: number;
  open200: number;
  switchSmall: number;
  reopen200: number;
  longTasks: number;
  longTaskMs: number;
  frameP99: number;
  frameMax: number;
  heapMB: number;
}

async function run(i: number): Promise<Run> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const b = { longTasks: [] as number[], frames: [] as number[], recording: false };
    (window as unknown as { __bench: typeof b }).__bench = b;
    new PerformanceObserver((l) => {
      if (b.recording) for (const e of l.getEntries()) b.longTasks.push(e.duration);
    }).observe({ type: 'longtask', buffered: false });
    let last = 0;
    const f = (t: number) => {
      if (b.recording && last) b.frames.push(t - last);
      last = t;
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await page.goto(URL_);
  const libraryVisible = await waitFor(page, `document.querySelector('.library li .row')`);
  const firstRender = await waitFor(page, `window.fretline && window.fretline.renderVersion > 0`);
  const soundFontReady = await waitFor(page, `window.fretline.soundFontReady`);

  // Import the 200-bar song (not timed), then time opening it from a small song.
  const text = song200x4();
  await page.evaluate(async (t: string) => {
    const before = window.fretline.renderVersion;
    await window.fretline.importFiles([new File([t], 'bench-200.json', { type: 'application/json' })]);
    while (window.fretline.renderVersion === before) await new Promise((r) => setTimeout(r, 5));
  }, text);
  const openTimed = (title: string) =>
    page.evaluate(async (title: string) => {
      const app = window.fretline;
      const e = app.entries.find((x: { title: string }) => x.title === title)!;
      const before = app.renderVersion;
      const t0 = performance.now();
      await app.open(e);
      while (app.renderVersion === before) await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t0;
    }, title);
  const switchSmall = await openTimed('Minimal');
  const open200 = await openTimed('Bench 200 Bars');
  await openTimed('Minimal');
  const reopen200 = await openTimed('Bench 200 Bars');

  const cdp = PROFILE && i === 0 ? await ctx.newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
    await cdp.send('Profiler.start');
  }
  await page.evaluate(() => {
    window.__bench.recording = true;
    window.fretline.playPause();
  });
  await page.waitForTimeout(10_000);
  const pb: { lt: number[]; frames: number[] } = await page.evaluate(() => {
    window.__bench.recording = false;
    window.fretline.playPause();
    return { lt: window.__bench.longTasks, frames: window.__bench.frames };
  });
  if (cdp) {
    const { profile } = await cdp.send('Profiler.stop');
    await Bun.write(PROFILE!, JSON.stringify(profile));
  }
  const heapMB = await page.evaluate(
    () => (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 2 ** 20,
  );
  await ctx.close();
  const frames = pb.frames.sort((a, b) => a - b);
  return {
    libraryVisible,
    firstRender,
    soundFontReady,
    open200,
    switchSmall,
    reopen200,
    longTasks: pb.lt.length,
    longTaskMs: pb.lt.reduce((a, b) => a + b, 0),
    frameP99: frames[Math.floor(frames.length * 0.99)] ?? 0,
    frameMax: frames[frames.length - 1] ?? 0,
    heapMB,
  };
}

const runs: Run[] = [];
for (let i = 0; i < RUNS; i++) runs.push(await run(i));
await browser.close();
server.stop();

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
console.log(`e2e (${RUNS} runs, median; ms unless noted)`);
for (const k of Object.keys(runs[0]!) as (keyof Run)[]) {
  console.log(
    `  ${k.padEnd(16)} ${median(runs.map((r) => r[k]))
      .toFixed(1)
      .padStart(9)}`,
  );
}
