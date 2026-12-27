/// <reference lib="dom" />
// End-to-end timings of the web build in headless Chromium (docs/11-testing.md#performance-tests).
// Report only: CI runners and headless Chromium are not the reference PC. Use it to compare
// before/after a change on the same machine.
//
//   bun run build:web && bun bench/e2e.ts [--runs 5] [--profile out.cpuprofile] [--dist path] [--net 20] [--cpu 4]
//
// --net <Mbit/s> throttles the network (with 40 ms round trips) and --cpu <n> slows the CPU n×, for a
// closer look at a first visit on an ordinary laptop and connection; localhost alone hides download time.
//
// Measures, per run, from navigation start: Home with its songs visible, first song rendered, SoundFont ready,
// and the bytes fetched by then; first playback sound (Play → the cursor moves, pressed as soon as a
// song is shown, so it includes loading the synth); then opening a generated 200-bar × 4-track and a
// 300-bar × 8-track Song JSON (open → rendered), switching back to a small song, an edit's
// keystroke → re-render on the 300-bar song, 10 s of playback (main-thread long tasks, rAF frame
// gaps) and the JS heap. docs/perf-baseline.md records the numbers.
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
const NET_MBPS = opt('net') ? Number(opt('net')) : undefined;
const CPU = opt('cpu') ? Number(opt('cpu')) : undefined;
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

/** The "long song" case: 300 played bars (6 sections × 25 bars, each twice), all 8 tracks. */
function song300x8(): string {
  const s = generateLongSong() as { meta: { title: string }; sections: unknown[] };
  s.sections = s.sections.slice(0, 6);
  s.meta.title = 'Bench 300 Bars';
  return JSON.stringify(s);
}

// Served like GitHub Pages serves the web build (.github/workflows/pages.yml): gzip for text, and
// cacheable for 10 minutes, so alphaTab's workers reuse the script the page already fetched.
const gzipped = new Map<string, Uint8Array<ArrayBuffer>>();
const server = Bun.serve({
  port: 0,
  async fetch(req) {
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') path = '/index.html';
    const file = Bun.file(join(DIST, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    const headers: Record<string, string> = { 'cache-control': 'max-age=600', 'content-type': file.type };
    if (/\.(js|mjs|css|html|json|svg|webmanifest)$/.test(path) && req.headers.get('accept-encoding')?.includes('gzip')) {
      let gz = gzipped.get(path);
      if (!gz) gzipped.set(path, (gz = Bun.gzipSync(new Uint8Array(await file.arrayBuffer()))));
      return new Response(gz, { headers: { ...headers, 'content-encoding': 'gzip' } });
    }
    return new Response(file, { headers });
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
  editing: boolean;
  player: { tickPosition: number } | null;
  updateSettings(fn: (s: { display: { tabEditor: boolean } }) => void): void;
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
  startupKB: number;
  firstSound: number;
  open300: number;
  edit300: number;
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
  const ctx = await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (NET_MBPS || CPU) {
    const c = await ctx.newCDPSession(page);
    if (NET_MBPS) {
      const bytes = (NET_MBPS * 1e6) / 8;
      await c.send('Network.enable');
      await c.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 40,
        downloadThroughput: bytes,
        uploadThroughput: bytes / 4,
      });
    }
    if (CPU) await c.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  }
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
  // Bytes over the wire, workers' fetches included (the SoundFont is fetched by alphaTab's synth worker).
  let wireBytes = 0;
  let counting = true;
  ctx.on('requestfinished', (r) =>
    r
      .sizes()
      .then((z) => counting && (wireBytes += z.responseBodySize + z.responseHeadersSize))
      .catch(() => {}),
  );
  await page.goto(URL_);
  // Home with its songs; the second is the list of versions before the start page, to compare with.
  const libraryVisible = await waitFor(page, `document.querySelector('.songs .rows .row, .library li .row')`);
  const firstRender = await waitFor(page, `window.fretline && window.fretline.renderVersion > 0`);
  // Not there in versions before the start page.
  await page.evaluate(() => (window.fretline as { showSong?: () => void }).showSong?.());
  // First playback: press Play as soon as the first song is shown, like an eager user.
  const firstSound = await page.evaluate(async () => {
    const app = window.fretline;
    const t0 = performance.now();
    app.playPause();
    while (!(app.player && app.player.tickPosition > 0 && app.playing)) await new Promise((r) => setTimeout(r, 2));
    const t = performance.now() - t0;
    app.playPause();
    return t;
  });
  const soundFontReady = await waitFor(page, `window.fretline.soundFontReady`);
  // Everything fetched by the time the song is shown and playable (gzipped where the server compresses).
  await page.waitForLoadState('networkidle');
  counting = false;
  const startupKB = wireBytes / 1024;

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

  // 300 bars × 8 tracks: open, then time keystroke → re-render for a few fret edits.
  const text300 = song300x8();
  await page.evaluate(async (t: string) => {
    const before = window.fretline.renderVersion;
    await window.fretline.importFiles([new File([t], 'bench-300.json', { type: 'application/json' })]);
    while (window.fretline.renderVersion === before) await new Promise((r) => setTimeout(r, 5));
  }, text300);
  await openTimed('Minimal');
  const open300 = await openTimed('Bench 300 Bars');
  await page.evaluate(() => window.fretline.updateSettings((s) => (s.display.tabEditor = true)));
  // Before the redesign's menus the word opened the list.
  const arrow = page.getByRole('button', { name: 'Choose the track to edit' });
  await ((await arrow.count()) ? arrow : page.getByRole('tab', { name: /^Edit/ })).click();
  await page.getByRole('menuitemradio').first().click();
  await page.waitForFunction(() => window.fretline.editing);
  // Into the middle of the song (bar 101), string 2.
  for (let b = 0; b < 100; b++) await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('ArrowDown');
  const edits: number[] = [];
  for (const key of ['3', '5', '7', '2', '9', '4', '6']) {
    await page.evaluate(() => {
      const w = window as unknown as { __edit: { t0: number; v: number } };
      w.__edit = { t0: 0, v: window.fretline.renderVersion };
      addEventListener('keydown', () => (w.__edit.t0 = performance.now()), { capture: true, once: true });
    });
    await page.keyboard.press(key);
    edits.push(
      await page.evaluate(async () => {
        const w = window as unknown as { __edit: { t0: number; v: number } };
        while (window.fretline.renderVersion === w.__edit.v) await new Promise((r) => requestAnimationFrame(r));
        return performance.now() - w.__edit.t0;
      }),
    );
    await page.keyboard.press('ArrowRight');
  }
  const edit300 = edits.sort((a, b) => a - b)[edits.length >> 1]!;
  await page.getByRole('tab', { name: 'Play', exact: true }).click();
  await openTimed('Bench 200 Bars');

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
    startupKB,
    firstSound,
    open200,
    open300,
    edit300,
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
