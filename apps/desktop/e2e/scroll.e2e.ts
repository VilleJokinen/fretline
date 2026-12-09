// Scrolling regressions: horizontal view must be freely scrollable, and edits must not reset the view.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page, view: 'page' | 'horizontal') {
  await page.goto('/');
  await page.evaluate(
    (v) => (window as any).fretline.updateSettings((s: any) => ((s.display.tabEditor = true), (s.display.defaultView = v))),
    view,
  );
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Scroll E2E';
  const sec = song.sections[0];
  const bars = sec.bars;
  while (sec.bars.length < 60) sec.bars.push(structuredClone(bars[sec.bars.length % bars.length]));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Scroll E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

test('horizontal view: a scrolled position sticks while paused', async ({ page }) => {
  await load(page, 'horizontal');
  const scroller = page.locator('.scroller');
  await scroller.evaluate((el) => (el.scrollLeft = 3000));
  await page.waitForTimeout(500);
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(2900);
  await scroller.evaluate((el) => (el.scrollLeft = 6000));
  await page.waitForTimeout(300);
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(5900);
});

for (const view of ['page', 'horizontal'] as const) {
  test(`${view} view: an edit keeps the scroll position`, async ({ page }) => {
    await load(page, view);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
    const scroller = page.locator('.scroller');
    // Put the caret far into the song, then edit there.
    for (let i = 0; i < 40; i++) await page.keyboard.press('Control+ArrowRight');
    await page.waitForTimeout(500);
    const pos = () => scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    const before = await pos();
    expect(before[0]! + before[1]!).toBeGreaterThan(300);
    const v = await page.evaluate(() => (window as any).fretline.renderVersion);
    await page.keyboard.press('5');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.renderVersion)).toBeGreaterThan(v);
    await page.waitForTimeout(500);
    const after = await pos();
    expect(Math.abs(after[0]! - before[0]!)).toBeLessThan(200);
    expect(Math.abs(after[1]! - before[1]!)).toBeLessThan(200);
  });
}
