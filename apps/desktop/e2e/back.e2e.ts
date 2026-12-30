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

/** On Home, with the last song loaded behind it. */
async function start(page: Page) {
  await page.goto('about:blank');
  await page.goto('/');
  await ready(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
}
const settings = (page: Page) => page.evaluate(() => ((window as any).fretline.settingsOpen = true));
/** A window that opens over a page too. */
const shortcuts = (page: Page) => page.evaluate(() => ((window as any).fretline.helpOpen = true));

test('Back goes from the song to the page, from All songs to Home, one step at a time, then leaves as before', async ({ page }) => {
  await start(page);
  const name = (n: string) => page.getByRole('heading', { level: 1, name: n });
  await page.getByRole('button', { name: 'Menu', exact: true }).tap();
  await expect.poll(() => layer(page)).toBe(1);
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => layer(page)).toBe(0);
  await songs.show(page);
  await expect.poll(() => layer(page)).toBe(1);
  await songs.opener(page, 'Iron Gate Gallop').tap();
  await expect(page.locator('.topbar')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(2);
  await settings(page);
  await expect.poll(() => layer(page)).toBe(3);
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.topbar')).toBeVisible();
  await page.goBack();
  await expect(name('All songs')).toBeVisible();
  await page.goBack();
  await expect(name('Home')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('Back in Settings goes from a part to its section, then to the page before', async ({ page }) => {
  await start(page);
  await songs.show(page);
  await expect.poll(() => layer(page)).toBe(1);
  await settings(page);
  const name = (level: number, n: string) => page.getByRole('heading', { level, name: n, exact: true });
  await expect(name(1, 'Settings')).toBeVisible();
  await page.evaluate(() => (window as any).fretline.openSettings('about/licences'));
  await expect(name(2, 'Licences')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(2);
  await page.goBack();
  await expect(name(2, 'About and updates')).toBeVisible();
  await page.goBack();
  await expect(name(1, 'All songs')).toBeVisible();
  await page.goBack();
  await expect(name(1, 'Home')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
});

test('closing with Escape or the button leaves nothing behind', async ({ page }) => {
  await start(page);
  const length = () => page.evaluate(() => history.length);
  await shortcuts(page);
  await expect.poll(() => layer(page)).toBe(1);
  const after = await length();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => layer(page)).toBe(0);
  await shortcuts(page);
  await expect.poll(() => layer(page)).toBe(1);
  await dialog(page).getByRole('button', { name: 'Close' }).first().click();
  await expect.poll(() => layer(page)).toBe(0);
  expect(await length()).toBe(after);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('a link with a #hash is not taken for Back', async ({ page }) => {
  await start(page);
  await shortcuts(page);
  await expect.poll(() => layer(page)).toBe(1);
  await page.evaluate(() => (location.hash = 'somewhere'));
  await page.waitForTimeout(200);
  await expect(dialog(page)).toHaveCount(1);
  expect(await page.evaluate(() => location.hash)).toBe('#somewhere');
});
