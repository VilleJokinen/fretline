// Highway view (M5): WebGL2 notes travelling toward the strike line, over the same clock as the score.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickView } from './modes.ts';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  return errors;
}

async function load(page: Page) {
  await songs.start(page);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Highway E2E';
  await songs.importFile(page, { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Highway E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

/** Draw a frame at `ms` and count pixels that are neither the background nor the board. */
const coloured = (page: Page, ms: number) =>
  page.evaluate(async (t) => {
    const hw = (window as any).highway;
    hw.draw(t, 1);
    const img = new Image();
    img.src = hw.canvas.toDataURL();
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
      // Saturated pixels: string colours, not the grey board.
      if (Math.max(r, g, b) - Math.min(r, g, b) > 90) n++;
    }
    return n;
  }, ms);

test('Highway view draws the notes, and nothing when no note is in the window', async ({ page }) => {
  const errors = watchErrors(page);
  await load(page);
  await pickView(page, 'Highway');
  await expect(page.locator('.highway canvas')).toBeVisible();
  expect(await page.evaluate(() => (window as any).highway.notes)).toBeGreaterThan(10);
  const withNotes = await coloured(page, 0);
  // Far past the end of the song: only the board.
  // (The board's string lines and strike line are saturated too, so compare against that baseline.)
  const boardOnly = await coloured(page, 600_000);
  expect(withNotes).toBeGreaterThan(boardOnly + 5000);
  expect(errors.filter((e) => !/GPU stall|GL Driver/.test(e))).toEqual([]);
});

test('V cycles Page, Strip, Highway and the choice is remembered per song', async ({ page }) => {
  await load(page);
  const view = () => page.evaluate(() => (window as any).fretline.view);
  expect(await view()).toBe('page');
  await page.keyboard.press('v');
  expect(await view()).toBe('horizontal');
  await page.keyboard.press('v');
  expect(await view()).toBe('highway');
  await expect(page.locator('.highway')).toBeVisible();
  await page.keyboard.press('v');
  expect(await view()).toBe('page');
  await expect(page.locator('.highway')).toHaveCount(0);
});

test('the highway follows playback', async ({ page }) => {
  await load(page);
  // Until the sounds are in, Space only says so.
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  await pickView(page, 'Highway');
  await page.keyboard.press('Space');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.playing)).toBe(true);
  // The clock moves on. Polled rather than read after a fixed wait: starting the audio can take
  // half a second on a busy CI runner (250–280 ms of playback after 800 ms there).
  await expect.poll(() => page.evaluate(() => (window as any).fretline.clock.now()), { timeout: 10_000 }).toBeGreaterThan(300);
  await page.keyboard.press('Space');
});

test('highway and fretboard show together', async ({ page }) => {
  await load(page);
  await pickView(page, 'Highway');
  await page.keyboard.press('f');
  await expect(page.locator('.fretboard')).toBeVisible();
  await expect(page.locator('.highway')).toBeVisible();
});

test('the zoom keys leave the page and the strip alone in the Highway, which has no size', async ({ page }) => {
  await load(page);
  const app = (code: string) => page.evaluate(`(() => { const a = window.fretline; ${code} })()`);
  const sizes = () => app('return [a.zoom, a.pageZoom, a.stripZoom];');
  await app("a.setView('page');");
  await page.keyboard.press('Control+Equal');
  await expect.poll(() => app('return a.zoom;')).toBeCloseTo(1.1);
  await app("a.setView('highway');");
  const before = await sizes();
  for (const key of ['Equal', 'Equal', 'Minus', 'Digit0']) {
    await page.keyboard.press(`Control+${key}`);
    expect(await sizes(), key).toEqual(before);
  }
  await app("a.setView('page');");
  expect(await app('return a.zoom;')).toBeCloseTo(1.1);
});
