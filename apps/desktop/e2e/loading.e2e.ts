// Windows and menus are files of their own (components/onDemand.ts). While one is on its way, or when it doesn't come,
// the keys and buttons still do what they say. And the score doesn't wait for ever for its typeface.
import { expect, test, type Page, type Route } from '@playwright/test';
import * as songs from './songs.ts';

const app = <T>(page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; return ${code} })()`) as Promise<T>;
const open = async (page: Page) => {
  await songs.start(page);
  await expect.poll(() => app(page, '!!a?.score'), { timeout: 15_000 }).toBe(true);
};
/** Holds a file back until `release`. */
async function held(page: Page, file: RegExp) {
  let release = () => {};
  const until = new Promise<void>((r) => (release = r));
  await page.route(file, async (route: Route) => {
    await until;
    await route.continue();
  });
  return () => release();
}
const WINDOWS = /assets\/windows-.*\.js/;
const PANELS = /assets\/panels-.*\.js/;

test('what is typed before the search window is there ends up in it, not in the player', async ({ page }) => {
  const release = await held(page, WINDOWS);
  await open(page);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('solxo');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('o l');
  expect(await app(page, '[a.statsOpen, a.playing, !!a.loop, a.paletteOpen]')).toEqual([false, false, false, true]);
  release();
  await expect(page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox')).toHaveValue('solo l');
  await page.keyboard.press('Escape');
  await expect.poll(() => app(page, 'a.paletteOpen')).toBe(false);
  // The next time it starts empty.
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox')).toHaveValue('');
});

test('Escape gives up a window that is still loading, and the player gets its keys back', async ({ page }) => {
  const release = await held(page, WINDOWS);
  await open(page);
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  expect(await app(page, 'a.paletteOpen')).toBe(false);
  await page.keyboard.press('s');
  await expect.poll(() => app(page, 'a.statsOpen')).toBe(true);
  release();
  await page.waitForTimeout(300);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('a menu that comes after a click elsewhere stays away', async ({ page }) => {
  const release = await held(page, PANELS);
  await open(page);
  const more = page.getByRole('button', { name: /^More actions for / }).first();
  await more.click();
  expect(await app(page, '!!a.contextMenu.current')).toBe(true);
  await page.locator('.scroller').click({ position: { x: 200, y: 10 } });
  release();
  await page.waitForTimeout(300);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await more.click();
  await expect(page.getByRole('menu')).toBeVisible();
});

test('what can’t be loaded says so, and the same button works once the connection is back', async ({ page }) => {
  let offline = true;
  // Window: a file that others import. A browser may remember that one too when it fails (platform/chunks.ts).
  await page.route(/assets\/(panels|SettingsDialog|BackingView|Window)-.*\.js/, (route) => (offline ? route.abort() : route.continue()));
  await open(page);
  const toast = page.locator('.toast');
  const said = async () => {
    await expect(toast).toContainText('Couldn’t open that');
    await app(page, 'a.dismissToast()');
  };
  const more = page.getByRole('button', { name: /^More actions for / }).first();
  const settings = page.getByRole('button', { name: 'Settings' });
  const tracks = page.getByRole('tab', { name: 'Tracks', exact: true });
  await more.click();
  await said();
  await settings.click();
  await said();
  await tracks.click();
  await said();
  // Back in Play, where the keyboard reaches the score.
  expect(await app(page, 'a.mode')).toBe('play');
  await expect(page.locator('#score > .stage')).not.toHaveAttribute('inert');

  offline = false;
  await more.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await settings.click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await tracks.click();
  await expect(page.getByRole('region', { name: 'Backing tracks' })).toBeVisible();
  await expect(page.locator('#score > .stage')).toHaveAttribute('inert');
});

test('the score is drawn when its typeface doesn’t come', async ({ page }) => {
  const release = await held(page, /schibsted-grotesk.*\.woff2/);
  const start = Date.now();
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#score svg text').first()).toBeAttached({ timeout: 8_000 });
  // Three seconds of patience, and the time it takes to start.
  expect(Date.now() - start).toBeLessThan(8_000);
  release();
  await expect.poll(() => page.evaluate(() => document.fonts.check("14px 'Schibsted Grotesk Score'"))).toBe(true);
});
