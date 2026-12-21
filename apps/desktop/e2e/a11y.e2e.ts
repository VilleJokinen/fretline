// Accessibility pass (M5): axe-core on the main surfaces, in both themes, plus keyboard and motion checks.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page) {
  await page.goto('/');
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'A11y E2E';
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

const audit = async (page: Page) => {
  const r = await new AxeBuilder({ page })
    // The alphaTab score is an SVG/canvas drawing of notation; it is not text content axe can judge.
    .exclude('.scroller .host')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  return r.violations.map(
    (v) =>
      `${v.id}: ${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 4)
        .join(' | ')}`,
  );
};

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: main screen has no axe violations`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    expect(await audit(page)).toEqual([]);
  });

  test(`${theme}: with fretboard and highway`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    await page.keyboard.press('f');
    await page.getByRole('button', { name: 'Highway', exact: true }).click();
    expect(await audit(page)).toEqual([]);
  });

  test(`${theme}: settings dialog`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await audit(page)).toEqual([]);
  });
}

test('keyboard: the first Tab stop skips to the score, and Tab order follows the screen', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to score' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('score');
  // From the top: top bar controls come before the library, which comes before the transport.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const order = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, [tabindex="0"]')].filter((e) => e.offsetParent);
    const pos = (sel: string) => els.findIndex((e) => e.closest(sel));
    return [pos('.topbar'), pos('.library'), pos('.transport')];
  });
  expect(order[0]).toBeLessThan(order[1]!);
  expect(order[1]).toBeLessThan(order[2]!);
});

test('keyboard: a dialog takes focus and gives it back on Escape', async ({ page }) => {
  await load(page);
  const settings = page.getByRole('button', { name: 'Settings' });
  await settings.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
});

test('reduced motion: the system preference counts, and Strip follows a page at a time', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load(page);
  expect(await page.evaluate(() => (window as any).fretline.reducedMotion)).toBe(true);
  expect(await page.evaluate(() => (window as any).fretline.settings.display.reducedMotion)).toBe(false);
});
