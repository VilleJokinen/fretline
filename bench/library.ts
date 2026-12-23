/// <reference lib="dom" />
// How the browser build behaves with a big library: songs with a few old revisions, tags and practice logs.
// Report only (docs/perf-baseline.md has the numbers).
//
//   VITE_TEST_SONGS=1 bun run build:web && bun bench/library.ts [--songs 50,300,1000] [--runs 3] [--history 5,0,mixed]
//                                       [--dist path]
//
// Times in ms, medians. `ready` is reload to the library list and the last open song shown; `list` one reading of the
// library; `records` reading every record and nothing else, `parsed` with each song parsed too, and `summaries` what
// reading one small stored entry per song would take; `blocked` the longest main-thread task while doing that; `heap` MB after garbage collection.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const SIZES = (opt('songs') ?? '50,300,1000').split(',').map(Number);
const RUNS = Number(opt('runs') ?? 3);
const DIST = resolve(opt('dist') ?? join(import.meta.dir, '../apps/desktop/dist'));
if (!existsSync(join(DIST, 'index.html'))) throw new Error(`No build at ${DIST}; run VITE_TEST_SONGS=1 bun run build:web first.`);

/** An ordinary song: 40 written bars, two guitars, bass and drums (about 100 kB), with old revisions. */
const VARIANTS = (opt('history') ?? '5').split(',');
const template = generateLongSong() as {
  meta: Record<string, unknown>;
  tracks: { id: string }[];
  sections: { repeat?: number; bars: { tracks: Record<string, unknown> }[] }[];
};
const KEEP = ['gtr1', 'gtr2', 'bass', 'drums'];
template.tracks = template.tracks.filter((t) => KEEP.includes(t.id));
template.sections = template.sections.slice(0, 2);
for (const s of template.sections) {
  delete s.repeat;
  s.bars = s.bars.slice(0, 20);
  for (const b of s.bars) b.tracks = Object.fromEntries(Object.entries(b.tracks).filter(([id]) => KEEP.includes(id)));
}
template.meta = { title: '@TITLE@', artist: '@ARTIST@', tags: ['@TAG@', 'practice'], author: 'user', revision: 6 };
const SONG = JSON.stringify(template, null, 2) + '\n';

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const file = Bun.file(join(DIST, path === '/' ? '/index.html' : path));
    return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 });
  },
});

declare const window: Window & { fretline: any; __long: number }; // eslint-disable-line @typescript-eslint/no-explicit-any

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

/** Old revisions of song `i`: a number for all, or `mixed`: half none, half one, and every 20th the full 20. */
const revisions = (variant: string, n: number) =>
  Array.from({ length: n }, (_, i) => (variant !== 'mixed' ? Number(variant) : i % 20 === 0 ? 20 : i % 2));

async function seed(page: Page, n: number, variant: string): Promise<void> {
  await page.evaluate(
    async ({ n, song, history }) => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const open = indexedDB.open('fretline', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'id' });
        open.onsuccess = () => res(open.result);
        open.onerror = () => rej(open.error);
      });
      const enc = new TextEncoder();
      for (let from = 0; from < n; from += 50) {
        const tx = db.transaction('files', 'readwrite');
        for (let i = from; i < Math.min(n, from + 50); i++) {
          const id = 'BENCH' + String(i).padStart(5, '0');
          const text = song
            .replace('@TITLE@', `Bench song ${String(i).padStart(4, '0')}`)
            .replace('@ARTIST@', `Artist ${i % 37}`)
            .replace('@TAG@', `set${i % 12}`);
          tx.objectStore('files').put({
            id,
            name: `bench-${i}.json`,
            format: 'json',
            bytes: enc.encode(text),
            title: `bench-${i}`,
            addedAt: Date.now() - i * 60_000,
            history: Array.from({ length: history[i]! }, (_, r) => ({ revision: r + 1, bytes: enc.encode(text) })),
          });
          if (i % 3 === 0)
            localStorage.setItem(`fretline.stats.${id}`, JSON.stringify({ t: new Date().toISOString(), e: 'play', ms: 60000 }) + '\n');
        }
        await new Promise((res, rej) => {
          tx.oncomplete = res;
          tx.onabort = () => rej(tx.error);
        });
      }
      db.close();
    },
    { n, song: SONG, history: revisions(variant, n) },
  );
}

/**
 * Time `body` in the page, and the longest main-thread task while it ran. Sent as source, which Playwright evaluates
 * past the page's content security policy (the page itself may not build functions from text).
 */
const timed = (page: Page, body: string) =>
  page.evaluate<{ ms: number; long: number }>(`(async (app) => {
    let long = 0;
    const seen = new PerformanceObserver((l) => l.getEntries().forEach((e) => (long = Math.max(long, e.duration))));
    seen.observe({ type: 'longtask' });
    const from = performance.now();
    ${body}
    const ms = performance.now() - from;
    await new Promise((r) => setTimeout(r, 100));
    seen.disconnect();
    return { ms, long };
  })(window.fretline)`);

/** Every song record read one at a time, as the list does; with `parse`, each song's JSON parsed too. */
const walk = (parse: boolean) =>
  `await new Promise((res) => { const o = indexedDB.open('fretline', 1);
     o.onsuccess = () => { const q = o.result.transaction('files').objectStore('files').openCursor();
       q.onsuccess = () => { const c = q.result; if (!c) { o.result.close(); return res(0); }
         ${parse ? 'JSON.parse(new TextDecoder().decode(c.value.bytes));' : ''} c.continue(); }; }; });`;

/** Until the app has drawn what the action changed. */
const DRAWN = 'await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));';
const SHOWN = 'while (app.rendering || !app.renderVersion) await new Promise((r) => setTimeout(r, 10));';

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] });
console.log(`song: ${(SONG.length / 1000).toFixed(0)} kB, median of ${RUNS}`);

for (const [n, variant] of SIZES.flatMap((n) => VARIANTS.map((v) => [n, v] as const))) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e));
  const url = `http://localhost:${server.port}/`;
  await page.goto(url);
  await page.waitForFunction(() => window.fretline?.renderVersion > 0);
  await seed(page, n, variant);
  await page.evaluate(() => localStorage.setItem('fretline.bench', '1'));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize')!.value / 1e6;
  };
  const results = new Map<string, number[]>();
  const add = (name: string, value: number) => results.set(name, [...(results.get(name) ?? []), value]);
  const act = async (name: string, body: string) => {
    const r = await timed(page, body);
    add(name, r.ms);
    add(`${name} blocked`, r.long);
  };

  await page.evaluate(async () => {
    const entries = await window.fretline.library.list();
    await new Promise((res) => {
      const open = indexedDB.open('bench-summaries', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('s', { keyPath: 'id' });
      open.onsuccess = () => {
        const tx = open.result.transaction('s', 'readwrite');
        for (const e of entries) tx.objectStore('s').put(JSON.parse(JSON.stringify(e)));
        tx.oncomplete = () => res(open.result.close());
      };
    });
  });

  for (let run = 0; run < RUNS; run++) {
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction((n) => window.fretline?.entries.length >= n && document.querySelector('button.row'), n, {
      polling: 'raf',
      timeout: 120_000,
    });
    add('list visible', await page.evaluate(() => performance.now()));
    await page.waitForFunction(() => window.fretline.current && window.fretline.renderVersion > 0 && !window.fretline.rendering, null, {
      polling: 'raf',
      timeout: 120_000,
    });
    add('ready', await page.evaluate(() => performance.now()));
    await page.waitForTimeout(1500);
    add('heap', await heap());
    add('DOM nodes', (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'Nodes')!.value);

    await act('list', 'await app.library.list();');
    await act('records', walk(false));
    await act('parsed', walk(true));
    await act(
      'summaries',
      `await new Promise((res) => { const o = indexedDB.open('bench-summaries', 1);
         o.onsuccess = () => { const q = o.result.transaction('s').objectStore('s').getAll(); q.onsuccess = () => { o.result.close(); res(0); }; }; });`,
    );
    await act('refresh', `await app.refreshLibrary(); ${DRAWN}`);
    await act(
      'open song',
      `const v = app.renderVersion; await app.open(app.entries.find((e) => e.id === 'BENCH${String(10 + run).padStart(5, '0')}'));
       while (app.renderVersion === v) await new Promise((r) => setTimeout(r, 10)); ${SHOWN}`,
    );
    await act('search key', `for (const q of ['s', 'so', 'song 00']) { app.query = q; ${DRAWN} } app.query = ''; ${DRAWN}`);
    await act(
      'scroll list',
      `let el = document.querySelector('button.row'); while (el && el.scrollHeight <= el.clientHeight) el = el.parentElement;
       if (el) { for (let y = 0; y <= el.scrollHeight; y += Math.max(400, el.scrollHeight / 40)) { el.scrollTop = y; ${DRAWN} } el.scrollTop = 0; }`,
    );
    await act(
      'save edit',
      `const id = app.current.id; const { data } = await app.library.read(id);
       const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
       const rev = JSON.parse(text).meta.revision; await app.library.saveSong(id, text, rev, false);`,
    );
    await act('rename', `await app.renameSong(app.entries.find((e) => e.id === app.current.id), 'Renamed ${run}'); ${DRAWN}`);
    add('heap after', await heap());
  }
  console.log(`\n${n} songs, history ${variant}`);
  for (const [name, values] of results) console.log(`  ${name.padEnd(20)} ${median(values).toFixed(0).padStart(7)}`);
  await context.close();
}
await browser.close();
void server.stop(true);
