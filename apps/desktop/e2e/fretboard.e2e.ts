// Fretboard panel (M5): F toggles it, it follows the playback position, and it works with the browser build.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PART_COLORS, STRING_COLORS } from '../src/theme/theme.ts';
import { editTrack, pickView } from './modes.ts';
import { neck } from '../src/views/fretboardGeometry.ts';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page) {
  await songs.start(page);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Fretboard E2E';
  await songs.importFile(page, { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Fretboard E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

/** How much of the neck has one of these colours. */
const painted = (page: Page, colours: string[]) =>
  page.evaluate((hexes) => {
    const c = document.querySelector('.fretboard canvas') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const cols = hexes.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (cols.some(([r, g, b]) => Math.abs(d[i]! - r!) + Math.abs(d[i + 1]! - g!) + Math.abs(d[i + 2]! - b!) < 12)) n++;
    return n;
  }, colours);
const PARTS = Object.values(PART_COLORS.dark);

test('F opens the fretboard and shows the notes at the cursor', async ({ page }) => {
  await load(page);
  await expect(page.locator('.fretboard')).toHaveCount(0);
  await page.keyboard.press('f');
  await expect(page.locator('.fretboard')).toBeVisible();
  await expect(page.locator('.fretboard [role=img]')).toHaveAttribute('aria-label', /string \d+/);
  // In the colour of its part, or by string where the tab is.
  await expect.poll(() => painted(page, PARTS)).toBeGreaterThan(200);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabStringColors = true)));
  await expect.poll(() => painted(page, PARTS)).toBeLessThan(20);
  expect(await painted(page, [...STRING_COLORS])).toBeGreaterThan(200);
  await page.keyboard.press('f');
  await expect(page.locator('.fretboard')).toHaveCount(0);
});

test('the fretboard follows seeking and playback', async ({ page }) => {
  await load(page);
  await page.keyboard.press('f');
  const label = () => page.locator('.fretboard [role=img]').getAttribute('aria-label');
  const first = await label();
  // Jump to the last bar: a different beat pair.
  await page.evaluate(() => {
    const a = (window as any).fretline;
    a.seekBar(a.timeline.bars.length - 1);
  });
  await expect.poll(label).not.toBe(first);
});

test('Lowest string at the top flips the strings and the choice is remembered', async ({ page }) => {
  await load(page);
  await page.keyboard.press('f');
  await page.getByRole('button', { name: 'Lowest string at the top' }).click();
  expect(await page.evaluate(() => (window as any).fretline.settings.display.fretboardFlip)).toBe(true);
  await songs.reload(page);
  expect(await page.evaluate(() => (window as any).fretline.settings.display.fretboardFlip)).toBe(true);
  expect(await page.evaluate(() => (window as any).fretline.settings.display.fretboard)).toBe(true);
});

test('the search finds Lowest string at the top by its old name', async ({ page }) => {
  await load(page);
  // Closed, it is the fretboard that is found.
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill("player's view");
  await page.getByRole('option', { name: 'Fretboard' }).click();
  await expect(page.getByRole('region', { name: 'Fretboard' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill("player's view");
  await page.getByRole('option', { name: 'Lowest string at the top' }).click();
  await expect(page.getByRole('button', { name: 'Lowest string at the top' })).toHaveAttribute('aria-pressed', 'true');
});

test('in Edit a click writes the fret it is on, also with the lowest string at the top and under the strip', async ({ page }) => {
  await load(page);
  await page.keyboard.press('f');
  await editTrack(page);
  const img = page.locator('.fretboard [role=img]');
  await expect(img).toBeVisible();
  const strings = await page.evaluate(() => (window as any).fretline.editSong.tracks[0].tuning.length as number);
  for (const flip of [false, true]) {
    if (flip) {
      await pickView(page, 'Strip');
      await page.getByRole('button', { name: 'Lowest string at the top' }).click();
    }
    const width = (await img.boundingBox())!.width;
    const n = neck(width, { lo: 0, hi: 24 }, strings, flip);
    const [string, fret] = flip ? [strings, 7] : [2, 5];
    await img.click({ position: { x: n.fretX(fret), y: n.stringY(string) } });
    await expect(img).toHaveAttribute('aria-label', new RegExp(`string ${string} fret ${fret}(,|$)`));
  }
});
