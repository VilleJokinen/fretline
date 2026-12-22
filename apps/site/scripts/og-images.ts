/**
 * Open Graph images (1200 × 630 PNG) for link previews, drawn from an HTML template with Playwright so they
 * follow PRODUCT_NAME and the prices: rerun after a rename or a price change, and commit the files.
 *
 *   bun run site:og        writes apps/site/public/og/*.png and public/apple-touch-icon.png
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAUNCH_OFFER, PRICES, PRODUCT_NAME, price } from '../src/site.config.ts';

const OUT = join(import.meta.dirname, '../public/og');
const icon = readFileSync(join(import.meta.dirname, '../public/favicon.svg'), 'utf8');
const shot = (f: string) =>
  `data:image/png;base64,${readFileSync(join(import.meta.dirname, '../public/screenshots', f)).toString('base64')}`;

interface Card {
  file: string;
  kicker: string;
  title: string;
  sub: string;
  screenshot?: string;
}

const pro = price(LAUNCH_OFFER ? PRICES.proLaunch : PRICES.pro);
export const CARDS: Card[] = [
  {
    file: 'default',
    kicker: 'Tabs, takes and practice for bands',
    title: 'Write the song together, record your part, practise it until it’s tight.',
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

function html(c: Card): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; overflow: hidden; background: #121417; color: #e9ecef;
    font-family: 'Segoe UI', system-ui, Roboto, 'DejaVu Sans', sans-serif; display: flex; }
  .text { flex: 1 1 0; padding: 64px 56px 56px 72px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 16px; font-size: 30px; font-weight: 700; }
  .brand svg { width: 56px; height: 56px; }
  .kicker { margin-top: auto; color: #e69f00; font-size: 24px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; }
  h1 { margin-top: 14px; font-size: ${c.title.length > 60 ? 46 : 56}px; line-height: 1.12; letter-spacing: -.01em; }
  .sub { margin-top: 22px; font-size: 26px; color: #9aa3ad; }
  .shot { flex: 0 0 470px; position: relative; }
  .shot img { position: absolute; left: 0; top: 70px; height: 490px; border-radius: 14px 0 0 14px;
    border: 1px solid #2f343c; border-right: 0; box-shadow: 0 30px 80px rgba(0,0,0,.6); }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 8px; background: linear-gradient(90deg, #e69f00, #56b4e9); }
</style></head><body>
  <div class="text">
    <div class="brand">${icon.replace(/<\?xml[^>]*>/, '')}<span>${esc(PRODUCT_NAME)}</span></div>
    <div class="kicker">${esc(c.kicker)}</div>
    <h1>${esc(c.title)}</h1>
    <div class="sub">${esc(c.sub)}</div>
  </div>
  ${c.screenshot ? `<div class="shot"><img src="${shot(c.screenshot)}" alt=""></div>` : ''}
  <div class="bar"></div>
</body></html>`;
}

if (import.meta.main) {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const c of CARDS) {
    await page.setContent(html(c), { waitUntil: 'load' });
    await page.screenshot({ path: join(OUT, `${c.file}.png`), type: 'png' });
    console.log(`wrote og/${c.file}.png`);
  }
  // Home-screen icon for phones (iOS ignores SVG icons): the app icon at 180 × 180.
  const iconPage = await browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
  await iconPage.setContent(
    `<html><body style="margin:0;background:#121417">${icon.replace(/<\?xml[^>]*>/, '').replace('<svg ', '<svg width="180" height="180" ')}</body></html>`,
  );
  await iconPage.screenshot({ path: join(import.meta.dirname, '../public/apple-touch-icon.png'), type: 'png' });
  console.log('wrote apple-touch-icon.png');
  await browser.close();
}
