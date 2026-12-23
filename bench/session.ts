/// <reference lib="dom" />
// What builds up in one page over a long practice session: open, loop, play, edit, undo, record, close, again and again.
// Report only (docs/perf-baseline.md has the numbers).
//
//   VITE_TEST_SONGS=1 bun run build:web && bun bench/session.ts [--cycles 300] [--every 50] [--no-record] [--dist path]
//
// Counted after garbage collection: JS heap (MB), DOM nodes, event listeners, live audio nodes and contexts, running
// intervals, pending timeouts, live observers and open sockets.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const CYCLES = Number(opt('cycles') ?? 300);
const EVERY = Number(opt('every') ?? 50);
const RECORD = !args.includes('--no-record');
const DIST = resolve(opt('dist') ?? join(import.meta.dir, '../apps/desktop/dist'));
if (!existsSync(join(DIST, 'index.html'))) throw new Error(`No build at ${DIST}; run VITE_TEST_SONGS=1 bun run build:web first.`);

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const file = Bun.file(join(DIST, path === '/' ? '/index.html' : path));
    return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 });
  },
});

declare const window: Window & typeof globalThis & { fretline: any; __live: Record<string, number> }; // eslint-disable-line @typescript-eslint/no-explicit-any

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
const page = await context.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.addInitScript(() => {
  const intervals = new Set<unknown>();
  const timeouts = new Set<unknown>();
  const observers = new Set<object>();
  const sockets = new Set<WebSocket>();
  const si = window.setInterval.bind(window);
  const ci = window.clearInterval.bind(window);
  const st = window.setTimeout.bind(window);
  const ct = window.clearTimeout.bind(window);
  window.setInterval = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
    const id = si(fn, ms, ...a);
    intervals.add(id);
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = (id) => {
    intervals.delete(id!);
    ci(id as number);
  };
  window.setTimeout = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
    if (typeof fn !== 'function') return st(fn, ms, ...a);
    const id = st(() => {
      timeouts.delete(id);
      (fn as (...x: unknown[]) => void)(...a);
    }, ms);
    timeouts.add(id);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = (id) => {
    timeouts.delete(id!);
    ct(id as number);
  };
  for (const name of ['MutationObserver', 'ResizeObserver', 'IntersectionObserver'] as const) {
    const Base = window[name] as unknown as new (...a: unknown[]) => { observe(...a: unknown[]): void; disconnect(): void };
    (window as unknown as Record<string, unknown>)[name] = class extends Base {
      override observe(...a: unknown[]) {
        observers.add(this);
        super.observe(...a);
      }
      override disconnect() {
        observers.delete(this);
        super.disconnect();
      }
    };
  }
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(url: string | URL, p?: string | string[]) {
      super(url, p);
      const self = this as unknown as WebSocket;
      sockets.add(self);
      self.addEventListener('close', () => sockets.delete(self));
    }
  };
  const contexts: WeakRef<AudioContext>[] = [];
  const AC = window.AudioContext;
  window.AudioContext = class extends AC {
    constructor(o?: AudioContextOptions) {
      super(o);
      contexts.push(new WeakRef(this as unknown as AudioContext));
    }
  };
  Object.defineProperty(window, '__live', {
    get: () => ({
      intervals: intervals.size,
      timeouts: timeouts.size,
      observers: observers.size,
      sockets: sockets.size,
      openContexts: contexts.filter((c) => c.deref() && c.deref()!.state !== 'closed').length,
    }),
  });
  // A 110 Hz tone for a microphone, from one context.
  let tone: MediaStreamAudioDestinationNode | null = null;
  navigator.mediaDevices.getUserMedia = async () => {
    if (!tone) {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      osc.frequency.value = 110;
      tone = ctx.createMediaStreamDestination();
      osc.connect(tone);
      osc.start();
    }
    return tone.stream.clone();
  };
});

const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
await cdp.send('WebAudio.enable');
const audioNodes = new Set<string>();
const audioContexts = new Set<string>();
cdp.on('WebAudio.audioNodeCreated', (e) => audioNodes.add(e.node.nodeId));
cdp.on('WebAudio.audioNodeWillBeDestroyed', (e) => audioNodes.delete(e.nodeId));
cdp.on('WebAudio.contextCreated', (e) => audioContexts.add(e.context.contextId));
cdp.on('WebAudio.contextWillBeDestroyed', (e) => audioContexts.delete(e.contextId));

await page.goto(`http://localhost:${server.port}/`);
await page.waitForFunction(() => window.fretline?.renderVersion > 0 && window.fretline.soundFontReady);

const riff = JSON.parse(readFileSync(join(import.meta.dir, '../packages/fixtures/valid/riff-drop-c-sharp.json'), 'utf8')) as {
  meta: { title: string };
};
const SONGS = 4;
for (let i = 0; i < SONGS; i++) {
  riff.meta.title = `Session ${i}`;
  await page.evaluate(async (text) => {
    await window.fretline.importFiles([new File([text], 'session.json', { type: 'application/json' })]);
  }, JSON.stringify(riff));
}
await page.evaluate(() => window.fretline.updateSettings((s: { display: { tabEditor: boolean } }) => (s.display.tabEditor = true)));

const settle = () =>
  page.waitForFunction(() => window.fretline.score && !window.fretline.rendering, null, { timeout: 20_000, polling: 50 });

async function cycle(i: number): Promise<void> {
  await page.evaluate(
    (title) => {
      const app = window.fretline;
      return app.open(app.entries.find((e: { title: string }) => e.title === title));
    },
    `Session ${i % SONGS}`,
  );
  await settle();
  await page.evaluate(() => {
    window.fretline.setLoop(0, 1);
    window.fretline.playPause();
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    window.fretline.stop();
    window.fretline.clearLoop();
    window.fretline.enterEdit(0);
  });
  await settle();
  await page.keyboard.press(String((i % 8) + 1));
  await page.waitForTimeout(100);
  await page.evaluate(() => window.fretline.runEdit({ kind: 'undo' }));
  await page.keyboard.press(String((i % 7) + 2));
  await page.evaluate(() => window.fretline.exitEdit());
  await settle();
  if (RECORD) {
    await page.evaluate(async () => {
      const rec = window.fretline.rec;
      await rec.setOpen(true);
      if (!rec.input) await rec.openInput();
      await rec.toggleRecord();
    });
    await page.waitForFunction(() => window.fretline.rec.status === 'recording', null, { timeout: 10_000 });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.fretline.rec.toggleRecord());
    await page.waitForFunction(() => window.fretline.rec.status === 'idle', null, { timeout: 10_000 });
    await page.evaluate(async () => {
      window.fretline.stop();
      await window.fretline.rec.setOpen(false);
    });
  }
  // A window opened and closed.
  await page.evaluate(() => window.fretline.openHistory());
  await page.waitForTimeout(50);
  await page.keyboard.press('Escape');
}

const count = async () => {
  await page.waitForTimeout(3000);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const get = (n: string) => metrics.find((m) => m.name === n)!.value;
  return {
    heapMB: +(get('JSHeapUsedSize') / 1e6).toFixed(1),
    nodes: get('Nodes'),
    listeners: get('JSEventListeners'),
    audioNodes: audioNodes.size,
    audioContexts: audioContexts.size,
    ...(await page.evaluate(() => window.__live)),
    ...(await page.evaluate(async () => ({
      takes: Object.values(window.fretline.rec.takes.tracks as Record<string, { takes: unknown[] }>).reduce(
        (n, t) => n + t.takes.length,
        0,
      ),
      storageMB: +(((await navigator.storage.estimate()).usage ?? 0) / 1e6).toFixed(1),
    }))),
  };
};

const rows: Record<string, unknown>[] = [];
const report = async (at: number) => {
  const row = { cycle: at, ...(await count()) };
  rows.push(row);
  console.log(JSON.stringify(row));
};
const from = Date.now();
for (let i = 0; i < CYCLES; i++) {
  await cycle(i);
  if (i === SONGS - 1 || (i + 1) % EVERY === 0) await report(i + 1);
}
console.log(`${CYCLES} cycles in ${((Date.now() - from) / 60000).toFixed(1)} min`);
console.table(rows);
await browser.close();
void server.stop(true);
