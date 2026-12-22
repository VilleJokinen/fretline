// First run without Claude (fresh profile): open a demo, loop a part and slow it down, guided by the
// loop-and-speed hint, which then stays away. Each Playwright test starts with empty storage.
import { expect, test, type Page } from '@playwright/test';

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const hint = (page: Page) => page.getByRole('note', { name: 'How to practise a part' });

test('a new user loops a section at 70 % in a few clicks, and the hint goes for good', async ({ page }) => {
  await page.goto('/');
  // The starter demo opens, not a technique sheet.
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('Glass Harbor');
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);

  await expect(hint(page)).toContainText('Practise a part');
  await page
    .getByRole('group', { name: /^Sections/ })
    .getByRole('button')
    .nth(1)
    .click();
  await expect(hint(page)).toContainText('Now loop it');
  await page.getByTitle(/^Toggle loop/).click();
  await expect(hint(page)).toContainText('Slow it down');
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Slower' }).click();
  await expect(hint(page)).toContainText('70 %');
  expect(await app(page, (a) => [a.speed, a.loop.enabled])).toEqual([0.7, true]);

  // Done once: not shown again, on this song or after a restart.
  await page.reload();
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await expect(hint(page)).toHaveCount(0);
});

test('Got it hides the hint for good', async ({ page }) => {
  await page.goto('/');
  await expect(hint(page)).toBeVisible({ timeout: 15_000 });
  await hint(page).getByRole('button', { name: 'Got it' }).click();
  await expect(hint(page)).toHaveCount(0);
  expect(await app(page, (a) => a.settings.display.practiceHint)).toBe(false);
});

test('the library starts with Open a demo song and Import a file, demos listed apart', async ({ page }) => {
  await page.goto('/');
  const library = page.locator('.library');
  await expect(library.getByText('Demo songs')).toBeVisible();
  await app(page, (a) => a.updateSettings((s: any) => (s.library.showExamples = false)));
  await expect(library.locator('.row')).toHaveCount(0);
  await expect(library.getByRole('button', { name: 'Import a file', exact: true })).toBeVisible();
  // A demo opens even with the demos hidden from the list.
  await app(page, (a) => a.open(a.entries.find((e: any) => e.title === 'Minimal')));
  await library.getByRole('button', { name: 'Open a demo song' }).click();
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('Glass Harbor');
});

test('a new user in a narrow window still sees the song list, over the demo', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto('/');
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  const library = page.locator('.library');
  await expect(library).toBeVisible();
  await expect(library.getByRole('button', { name: 'Open a demo song' })).toBeVisible();
  // Opening a song puts it away; it doesn't come back by itself.
  await library.locator('li', { hasText: 'Iron Gate Gallop' }).locator('.row').click();
  await expect(library).toHaveCount(0);
  await page.reload();
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await expect(library).toBeVisible(); // still no songs of their own: shown again at start
});
