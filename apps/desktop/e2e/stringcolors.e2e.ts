// String colours in the tab (M5): fret numbers take their string's colour, and it can be switched off again.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page) {
  await page.goto('/');
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Colours E2E';
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

/** Distinct fill colours of the text in the rendered tab. */
const fills = (page: Page) =>
  page.evaluate(() => {
    const out = new Set<string>();
    for (const t of document.querySelectorAll('.scroller svg text')) {
      const f = (t as SVGElement).getAttribute('fill') ?? getComputedStyle(t).fill;
      if (f && /^\d+$/.test(t.textContent?.trim() ?? '')) out.add(f.toLowerCase());
    }
    return [...out];
  });

test('fret numbers take their string colour when the setting is on', async ({ page }) => {
  await load(page);
  const plain = await fills(page);
  expect(plain.length).toBeLessThanOrEqual(2);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabStringColors = true)));
  await expect.poll(async () => (await fills(page)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabStringColors = false)));
  await expect.poll(async () => (await fills(page)).length, { timeout: 10_000 }).toBeLessThanOrEqual(2);
});

test('the colours survive a theme change and stay readable', async ({ page }) => {
  await load(page);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabStringColors = true)));
  await expect.poll(async () => (await fills(page)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
  const dark = await fills(page);
  await page.evaluate(() => (window as any).fretline.setTheme('light'));
  // The score re-renders on a theme change, so the tab is briefly empty: wait for the new colours.
  await expect
    .poll(async () => {
      const now = await fills(page);
      return now.length >= 3 && now.join() !== dark.join();
    })
    .toBe(true);
});
