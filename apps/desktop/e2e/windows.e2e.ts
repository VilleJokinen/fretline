// The one form every window has (src/ui/Window.svelte, docs/38-design.md): where the focus goes, what stays while the
// content scrolls, and the app's own reduced motion switch.
import { expect, test, type Page } from '@playwright/test';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; ${code} })()`);

test.beforeEach(async ({ page }) => {
  await songs.start(page);
  await expect.poll(() => page.evaluate(() => !!(window as any).fretline?.score), { timeout: 15_000 }).toBe(true);
});

test('Settings opens with the focus on the open section', async ({ page }) => {
  await app(page, "a.settingsPage = 'help'; a.settingsOpen = true;");
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('button', { name: 'Help' })).toBeFocused();
  await sections.getByRole('button', { name: 'Audio' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(sections.getByRole('button', { name: 'Audio' })).toBeFocused();
});

test('in a small window the content scrolls, the heading and the buttons stay, and the focus starts on a control', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await app(page, 'a.openExport(a.current);');
  const dialog = page.getByRole('dialog', { name: /^Export / });
  await expect(dialog.getByRole('radio').first()).toBeFocused();
  await dialog.getByRole('radio').last().focus();
  await expect(dialog.getByRole('radio').last()).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeInViewport({ ratio: 1 });
});

test('Reduced motion in Settings reaches the parts that move by themselves', async ({ page }) => {
  await app(page, 'a.settingsOpen = true;');
  const knob = page.getByRole('switch', { name: /^Reduced motion/ });
  const seconds = () => knob.evaluate((el) => parseFloat(getComputedStyle(el, '::after').transitionDuration));
  expect(await seconds()).toBeGreaterThan(0);
  await knob.check();
  await expect.poll(seconds).toBe(0);
  // The parts' fades (Menu, Popup, Panel) hang on this too.
  await expect(page.locator('html')).toHaveAttribute('data-still', '');
  await knob.uncheck();
  await expect(page.locator('html')).not.toHaveAttribute('data-still');
});
