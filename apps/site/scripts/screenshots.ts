/**
 * Takes the site's screenshots from the real app (the browser build), so they can be retaken after
 * a UI change or a rename. Start the app first, then run from the repository root:
 *
 *   bun run dev:web                       # serves the app on http://localhost:5181
 *   bun run site:screenshots              # or: APP_URL=http://localhost:4173 bun run site:screenshots
 *
 * Writes apps/site/public/screenshots/{play,practice,takes,edit}.png, plus WebP copies (webp.ts). A fresh browser profile is used, so
 * nothing in your own library is touched. The app's working name is swapped for PRODUCT_NAME in the
 * page before each shot.
 */
import { chromium, type Page } from 'playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME, WORKING_NAME } from '../src/site.config.ts';
import { writeWebp } from './webp.ts';

const APP_URL = process.env.APP_URL ?? 'http://localhost:5181/';
const OUT = join(import.meta.dirname, '../public/screenshots');
const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/claude-m0-three-section-song.json');
const VIEWPORT = { width: 1440, height: 900 };

type FretlineWindow = { fretline: { score: unknown; soundFontReady: boolean; rec: { status: string; message: string } } };

async function ready(page: Page) {
  await page.waitForFunction(
    () => {
      const a = (window as unknown as FretlineWindow).fretline;
      return !!a?.score && a.soundFontReady;
    },
    null,
    { timeout: 30_000 },
  );
}

/** Swaps the working name for the product name in the visible page, hides toasts, and lets layout settle. */
async function tidy(page: Page) {
  await page.evaluate(
    ([from, to]) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeValue?.includes(from)) n.nodeValue = n.nodeValue.replaceAll(from, to);
      }
      document.title = document.title.replaceAll(from, to);
    },
    [WORKING_NAME, PRODUCT_NAME] as const,
  );
  await page.addStyleTag({ content: '.toast { display: none !important; }' });
  await page.waitForTimeout(600);
}

async function shot(page: Page, name: string) {
  await tidy(page);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log(`wrote ${name}.png`);
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: 'dark', deviceScaleFactor: 1 });
const page = await context.newPage();

// A steady 110 Hz tone stands in for the microphone, so a take can be recorded headless.
await page.addInitScript(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 110;
    const gain = ctx.createGain();
    gain.gain.value = 0.3;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    return dest.stream;
  };
});

await page.goto(APP_URL);
await page.locator('.songs .row').first().waitFor();
await ready(page);

// 1. Play: a demo song, a section looped at 70 %.
// It is offered on Home, where its button would play it; its row in All songs opens it.
await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'All songs' }).click();
await page.locator('.songs .row', { hasText: 'Glass Harbor' }).locator('.open').click();
await page.getByRole('heading', { name: 'Glass Harbor' }).waitFor();
await ready(page);
await page.getByRole('button', { name: /^(Pick|Loop) Verse 1/ }).click();
if (!(await page.evaluate(() => (window as unknown as { fretline: { loop: { enabled: boolean } | null } }).fretline.loop?.enabled)))
  await page.keyboard.press('l');
for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Slower' }).click();
await shot(page, 'play');

// 2. Focus with the speed trainer on.
await page.keyboard.press('t'); // trainer
await page.getByRole('button', { name: /^Focus/ }).click();
await page.waitForTimeout(1000);
await shot(page, 'practice');
await page.getByRole('button', { name: /^Exit/ }).first().click();

// 3. Takes: import a song, record a short take, open Tracks.
const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
song.meta.title = 'Harbour Lights';
song.meta.artist = 'Your band';
const chooser = page.waitForEvent('filechooser');
await page.keyboard.press('Control+o');
await (await chooser).setFiles({ name: 'song.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
await page.waitForFunction((t) => document.querySelector('h1, [role=heading]')?.textContent?.includes(t), song.meta.title as string);
await ready(page);
await page.keyboard.press('r');
await page.waitForTimeout(1500);
for (let take = 0; take < 2; take++) {
  await page.keyboard.press('Shift+R');
  await page.waitForFunction(() => (window as unknown as FretlineWindow).fretline.rec.status === 'recording');
  await page.waitForTimeout(4000);
  await page.keyboard.press('Shift+R');
  await page.waitForFunction(() => (window as unknown as FretlineWindow).fretline.rec.status === 'idle', null, { timeout: 15_000 });
}
await page.keyboard.press('Escape');
await page.getByRole('tab', { name: /^Tracks/ }).click();
await page.waitForTimeout(1500);
await shot(page, 'takes');

// 4. Edit: the guitar part of the imported song.
await page.getByRole('tab', { name: 'Play', exact: true }).click();
await page.getByRole('button', { name: 'Choose the track to edit' }).click();
await page.getByRole('menuitemradio').first().click();
await page.waitForTimeout(1000);
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await shot(page, 'edit');

await browser.close();
await writeWebp(OUT);
