// The one form every window has (src/ui/Window.svelte, docs/38-design.md): where the focus goes, what stays while the
// content scrolls, and the app's own reduced motion switch.
import { expect, test, type Page } from '@playwright/test';
import { openSettings } from './modes.ts';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; ${code} })()`);

test.beforeEach(async ({ page }) => {
  await songs.start(page);
  await expect.poll(() => page.evaluate(() => !!(window as any).fretline?.score), { timeout: 15_000 }).toBe(true);
});

test('Settings opens with the focus on the open section', async ({ page }) => {
  await app(page, "a.openSettings('about');");
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('button', { name: 'About and updates' })).toBeFocused();
  await sections.getByRole('button', { name: 'Sound' }).click();
  await page.keyboard.press('Escape');
  await openSettings(page);
  await expect(sections.getByRole('button', { name: 'Sound' })).toBeFocused();
});

test('the button pressed again right after Escape opens the window again', async ({ page }) => {
  await page.keyboard.press('Control+b');
  const newSong = page.locator('#page').getByRole('button', { name: 'New song', exact: true });
  await newSong.click();
  const dialog = page.getByRole('dialog', { name: 'New song' });
  await expect(dialog).toBeVisible();
  // As early as it can be: when the focus is back, and before the browser says that the window closed.
  await newSong.evaluate((el: HTMLElement) => el.addEventListener('focus', () => el.click(), { once: true }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('in a small window the content scrolls, the heading and the buttons stay, and the focus starts on a control', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await app(page, 'a.openExport(a.current);');
  const dialog = page.getByRole('dialog', { name: /^Share / });
  // Asked to export: what saves it is in view, and the first control is a scroll away.
  const save = dialog.getByRole('button', { name: 'Save as Guitar Pro' });
  await expect(save).toBeFocused();
  await expect(save).toBeInViewport({ ratio: 1 });
  const first = dialog.getByRole('region', { name: 'With your band' }).getByRole('button').first();
  await first.focus();
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
});

test('Reduced motion in Settings reaches the parts that move by themselves', async ({ page }) => {
  await app(page, 'a.settingsOpen = true;');
  const knob = page.getByRole('switch', { name: /^Less motion/ });
  const seconds = () => knob.evaluate((el) => parseFloat(getComputedStyle(el, '::after').transitionDuration));
  expect(await seconds()).toBeGreaterThan(0);
  await knob.check();
  await expect.poll(seconds).toBe(0);
  // The parts' fades (Menu, Popup, Panel) hang on this too.
  await expect(page.locator('html')).toHaveAttribute('data-still', '');
  await knob.uncheck();
  await expect(page.locator('html')).not.toHaveAttribute('data-still');
});
