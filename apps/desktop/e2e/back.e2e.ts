// On a phone, Back closes the top window, menu or sheet and leaves no history entries behind.
import { expect, test, type Page } from '@playwright/test';
import * as songs from './songs.ts';

test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

const ready = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => !!(window as any).fretline?.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);
const layer = (page: Page) => page.evaluate(() => history.state?.layer ?? 0);
const dialog = (page: Page) => page.locator('dialog[open]');

/** Start with the library over the demo put away. */
async function start(page: Page) {
  await page.goto('about:blank');
  await songs.start(page);
  await ready(page);
  await page.locator('.library').getByRole('button', { name: 'Open a demo song' }).click();
  await expect(page.locator('.library')).toHaveCount(0);
  await expect.poll(() => layer(page)).toBe(0);
}
const settings = (page: Page) => page.evaluate(() => ((window as any).fretline.settingsOpen = true));

test('Back closes one layer at a time, then leaves as before', async ({ page }) => {
  await start(page);
  await page.locator('.topbar button').first().click();
  await expect.poll(() => layer(page)).toBe(1);
  await settings(page);
  await expect.poll(() => layer(page)).toBe(2);
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.library')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.library')).toHaveCount(0);
  expect(await layer(page)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('closing with Escape or the button leaves nothing behind', async ({ page }) => {
  await start(page);
  const length = () => page.evaluate(() => history.length);
  await settings(page);
  await expect.poll(() => layer(page)).toBe(1);
  const after = await length();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => layer(page)).toBe(0);
  await settings(page);
  await expect.poll(() => layer(page)).toBe(1);
  await dialog(page).getByRole('button', { name: 'Close' }).first().click();
  await expect.poll(() => layer(page)).toBe(0);
  expect(await length()).toBe(after);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('a link with a #hash is not taken for Back', async ({ page }) => {
  await start(page);
  await settings(page);
  await expect.poll(() => layer(page)).toBe(1);
  await page.evaluate(() => (location.hash = 'somewhere'));
  await page.waitForTimeout(200);
  await expect(dialog(page)).toHaveCount(1);
  expect(await page.evaluate(() => location.hash)).toBe('#somewhere');
});
