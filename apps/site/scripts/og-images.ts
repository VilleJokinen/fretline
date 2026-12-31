/**
 * The pictures that are drawn and not taken from the app: the ones for link previews (Open Graph, 1200 × 630), which follow
 * PRODUCT_NAME and the prices, so run it again after a rename or a price change, and the wide picture at the top of the
 * Microsoft Store page. Colours, typeface and mark are the app's.
 *
 *   bun run site:og        writes apps/site/public/og/*.png and apps/desktop/msix/store-listing/hero-1920x1080.png
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { themeVars } from '../src/lib/theme.ts';
import { LAUNCH_OFFER, PRICES, PRODUCT_NAME, price } from '../src/site.config.ts';

const OUT = join(import.meta.dirname, '../public/og');
const HERO = join(import.meta.dirname, '../../desktop/msix/store-listing/hero-1920x1080.png');
const file = (path: string) => readFileSync(join(import.meta.dirname, '..', path));
const mark = file('public/mark.svg').toString('utf8');
const shot = (f: string) => `data:image/png;base64,${file(`public/screenshots/${f}`).toString('base64')}`;
const font = file('../desktop/src/theme/fonts/schibsted-grotesk-latin.woff2').toString('base64');

interface Card {
  file: string;
  kicker?: string;
  /** Several lines are the home page's three blocks. */
  title: string | string[];
  sub: string;
  screenshot?: string;
}

const pro = price(LAUNCH_OFFER ? PRICES.proLaunch : PRICES.pro);
export const CARDS: Card[] = [
  {
    file: 'default',
    title: ['Write the song together,', 'record your part,', 'practise it until it’s tight.'],
    sub: 'Free for Windows and the browser',
    screenshot: 'play.png',
  },
  {
    file: 'pricing',
    kicker: 'Pricing',
    title: 'Free to start. Your songs stay yours.',
    sub: `Pro ${pro} once · Bands ${price(PRICES.bandsYearly)} a year for the whole band`,
  },
  {
    file: 'guide',
    kicker: 'Guide',
    title: 'From download to your first take in half an hour.',
    sub: 'Getting started and audio tips',
    screenshot: 'takes.png',
  },
  { file: 'press', kicker: 'Press kit', title: 'Descriptions, screenshots and logo.', sub: 'Free to use', screenshot: 'edit.png' },
  { file: 'blog', kicker: 'Blog', title: `News from ${PRODUCT_NAME}`, sub: 'Releases, tips and stories', screenshot: 'practice.png' },
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const vars = Object.entries(themeVars('dark'))
  .map(([name, value]) => `${name}:${value}`)
  .join(';');
const page = (size: string, css: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face { font-family: 'Schibsted Grotesk'; font-weight: 400 900; src: url(data:font/woff2;base64,${font}) format('woff2'); }
  :root { ${vars} }
  * { box-sizing: border-box; margin: 0; }
  body { ${size}; overflow: hidden; position: relative; background: var(--frame); color: var(--ink);
    font-family: 'Schibsted Grotesk'; font-weight: 500; }
  ${css}
</style></head><body>${body}</body></html>`;

function html(c: Card): string {
  const blocks = Array.isArray(c.title);
  const title = blocks ? (c.title as string[]).map((line) => `<span>${esc(line)}</span>`).join('') : esc(c.title as string);
  const css = `
  .brand { position: absolute; left: 64px; top: 48px; display: flex; align-items: center; gap: 14px; font-size: 32px; font-weight: 800; }
  .brand svg { width: 52px; height: 52px; }
  .text { position: absolute; left: 72px; bottom: 64px; width: ${c.screenshot ? 520 : 1000}px; }
  .kicker, .sub { color: var(--dim); font-size: 28px; line-height: 1.35; }
  h1 { margin: 10px 0 20px; font-size: ${c.screenshot ? 58 : 84}px; font-weight: 800; line-height: 1.06; letter-spacing: -.03em; text-wrap: balance; }
  .shot { position: absolute; left: 640px; top: 116px; height: 640px; border-radius: 14px; box-shadow: 0 0 0 1px var(--raise), 0 30px 80px rgb(0 0 0 / .6); }
  .blocks { position: absolute; left: 72px; top: 132px; margin: 0; display: grid; gap: 7px; justify-items: start; font-size: 66px; line-height: 1.42; white-space: nowrap; }
  .blocks span { padding: 0 .42em .05em; border-radius: .2em; color: var(--on-paint); background: var(--part-blue); }
  .blocks span:nth-child(2) { margin-left: 2.4em; background: var(--part-coral); }
  .blocks span:nth-child(3) { margin-left: 3.3em; background: var(--part-yellow); }
  .blocks ~ .shot { left: 72px; top: 470px; width: 1056px; height: auto; }
  .aside { position: absolute; right: 72px; top: 55px; font-size: 26px; color: var(--dim); }`;
  const brand = `<div class="brand">${mark.replace(/<\?xml[^>]*>/, '')}<span>${esc(PRODUCT_NAME)}</span></div>`;
  const picture = c.screenshot ? `<img class="shot" src="${shot(c.screenshot)}" alt="">` : '';
  return page(
    'width: 1200px; height: 630px',
    css,
    blocks
      ? `${brand}<div class="aside">${esc(c.sub)}</div><h1 class="blocks">${title}</h1>${picture}`
      : `${picture}${brand}<div class="text"><div class="kicker">${esc(c.kicker ?? '')}</div><h1>${title}</h1><div class="sub">${esc(c.sub)}</div></div>`,
  );
}

/** The mark on six strings. No words, not even the name, and nothing that matters in the lower third: the Store writes there. */
function hero(): string {
  const css = `
  i { position: absolute; left: 0; right: 0; height: 3px; background: var(--key2); }
  svg { position: absolute; left: 720px; top: 200px; width: 480px; height: 480px; }`;
  const strings = [0, 1, 2, 3, 4, 5].map((n) => `<i style="top:${238 + n * 80}px"></i>`).join('');
  return page('width: 1920px; height: 1080px', css, strings + mark);
}

if (import.meta.main) {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const c of CARDS) {
    await tab.setContent(html(c), { waitUntil: 'load' });
    await tab.evaluate(() => document.fonts.ready);
    await tab.screenshot({ path: join(OUT, `${c.file}.png`), type: 'png' });
    console.log(`wrote og/${c.file}.png`);
  }
  await tab.setViewportSize({ width: 1920, height: 1080 });
  await tab.setContent(hero(), { waitUntil: 'load' });
  await tab.screenshot({ path: HERO, type: 'png' });
  console.log('wrote the Store picture');
  await browser.close();
}
