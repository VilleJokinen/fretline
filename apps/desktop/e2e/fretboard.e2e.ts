// Fretboard panel (M5): F toggles it, it follows the playback position, and it works with the browser build.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page) {
  await page.goto('/');
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Fretboard E2E';
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Fretboard E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

const litPixels = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('.fretboard canvas') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    // Pixels in the Okabe–Ito orange of string 1 (#E69F00) or any string colour within a small distance.
    const cols = [
      [230, 159, 0],
      [86, 180, 233],
      [240, 228, 66],
      [0, 158, 115],
      [204, 121, 167],
      [213, 94, 0],
    ];
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (cols.some(([r, g, b]) => Math.abs(d[i]! - r!) + Math.abs(d[i + 1]! - g!) + Math.abs(d[i + 2]! - b!) < 12)) n++;
    return n;
  });

test('F opens the fretboard and shows the notes at the cursor', async ({ page }) => {
  await load(page);
  await expect(page.locator('.fretboard')).toHaveCount(0);
  await page.keyboard.press('f');
  await expect(page.locator('.fretboard')).toBeVisible();
  await expect(page.locator('.fretboard [role=img]')).toHaveAttribute('aria-label', /string \d+/);
  await expect.poll(() => litPixels(page)).toBeGreaterThan(60);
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

test("Player's view flips the strings and the choice is remembered", async ({ page }) => {
  await load(page);
  await page.keyboard.press('f');
  await page.getByRole('button', { name: "Player's view" }).click();
  expect(await page.evaluate(() => (window as any).fretline.settings.display.fretboardFlip)).toBe(true);
  await page.reload();
  expect(await page.evaluate(() => (window as any).fretline.settings.display.fretboardFlip)).toBe(true);
  expect(await page.evaluate(() => (window as any).fretline.settings.display.fretboard)).toBe(true);
});
