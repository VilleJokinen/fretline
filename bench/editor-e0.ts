// ADR-0009 spike: keystroke → repaint cost of the tab editor's render path, and caret hit testing.
// Report only, like bench/e2e.ts. Run on the reference PC to replace the cloud numbers in the ADR.
//
//   bun run dev:web            (in another terminal; serves apps/desktop/spike-editor.html)
//   bun bench/editor-e0.ts [--url http://localhost:5181] [--n 20]
//
// Per config: initial render, then n single-fret edits in the middle bar timed as
// toAlphaTex (convert) + AlphaTexImporter (parse) + renderScore with RenderHints (incremental),
// and up to 8 edits through api.tex (full, what the player does today).
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const URL = opt('url') ?? 'http://localhost:5181';
const N = Number(opt('n') ?? 20);

const configs = [
  { bars: 10, layout: 'page', lazy: true, allTracks: false },
  { bars: 100, layout: 'page', lazy: true, allTracks: false },
  { bars: 100, layout: 'page', lazy: false, allTracks: false },
  { bars: 100, layout: 'page', lazy: true, allTracks: true },
  { bars: 100, layout: 'horizontal', lazy: true, allTracks: false },
  { bars: 300, layout: 'page', lazy: true, allTracks: false },
  { bars: 300, layout: 'page', lazy: true, allTracks: true },
  { bars: 300, layout: 'horizontal', lazy: true, allTracks: true },
];

type Stats = { median: number; p95: number; max: number };
type Bench = {
  run(c: object): Promise<{ initial: number; convert: Stats; parse: Stats; incremental: Stats; fullTex: Stats }>;
  show(bars: number, layout: string): Promise<void>;
  clickTest(): { ok: number; bad: number; src: number; srcBad: number };
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`${URL}/spike-editor.html`);
await page.waitForFunction(() => 'bench' in window, null, { timeout: 60_000 });

console.log('bars layout     lazy tracks | convert parse  incr   = total p50 (p95) | full tex p50 (p95)');
for (const c of configs) {
  const r = await page.evaluate((c) => (window as unknown as { bench: Bench }).bench.run(c), { ...c, n: N });
  const total = r.convert.median + r.parse.median + r.incremental.median;
  const totalP95 = r.convert.p95 + r.parse.p95 + r.incremental.p95;
  console.log(
    `${String(c.bars).padStart(4)} ${c.layout.padEnd(10)} ${String(c.lazy).padEnd(5)} ${c.allTracks ? 'all' : '1  '}    | ` +
      `${r.convert.median.toFixed(1).padStart(6)} ${r.parse.median.toFixed(1).padStart(6)} ${r.incremental.median.toFixed(1).padStart(6)} = ` +
      `${total.toFixed(0).padStart(4)} (${totalP95.toFixed(0)}) | ${r.fullTex.median.toFixed(0).padStart(4)} (${r.fullTex.p95.toFixed(0)})`,
  );
}
for (const layout of ['page', 'horizontal']) {
  await page.evaluate(([l]) => (window as unknown as { bench: Bench }).bench.show(24, l), [layout] as const);
  console.log(
    `caret hit test, ${layout}:`,
    JSON.stringify(await page.evaluate(() => (window as unknown as { bench: Bench }).bench.clickTest())),
  );
}
await browser.close();
