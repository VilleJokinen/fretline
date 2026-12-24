// First run without Claude (fresh profile): open a demo, loop a part and slow it down, guided by the
// loop-and-speed hint, which then stays away. Each Playwright test starts with empty storage.
import { expect, test, type Page } from '@playwright/test';
import * as songs from './songs.ts';

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const hint = (page: Page) => page.getByRole('note', { name: 'How to practise a part' });

/** What the page threw: an update loop in the hint would show up here and nowhere else. */
function errors(page: Page): string[] {
  const out: string[] = [];
  page.on('pageerror', (e) => out.push(String(e)));
  return out;
}
const ready = (page: Page) => expect.poll(() => app(page, (a) => !!a.score && a.soundFontReady), { timeout: 15_000 }).toBe(true);

test('a new user plays, loops a part and turns on the trainer, with the next step always on screen', async ({ page }) => {
  const thrown = errors(page);
  await songs.start(page);
  await ready(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await page.getByRole('button', { name: /^Pick Chorus 1/ }).click();
  // Space would pause the song now, so the hint doesn't ask for it.
  await expect(hint(page)).toContainText('Now loop it');
  await expect(hint(page)).not.toContainText('Space');
  await page.getByTitle(/^Toggle loop/).click();
  await expect(page.getByRole('button', { name: /^Loop Chorus 1/ })).toBeVisible();
  await page.getByRole('button', { name: 'Trainer' }).click();
  await expect(hint(page)).toContainText("That's it");
  await expect.poll(() => app(page, (a) => [a.playing, a.loop.enabled, !!a.trainer, a.speed < 1])).toEqual([true, true, true, true]);
  // The hint follows the speed from here on.
  await page.getByRole('button', { name: 'Slower' }).click();
  expect(thrown).toEqual([]);
});

test('the same with the keyboard only', async ({ page }) => {
  const thrown = errors(page);
  await songs.start(page);
  await ready(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to score' })).toBeFocused();
  await page.keyboard.press('Enter');
  const chorus = page.getByRole('button', { name: /^(Pick|Loop) Chorus 1/ });
  for (let i = 0; i < 12 && !(await chorus.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(chorus).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('l');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app(page, (a) => [a.playing, a.loop.enabled, a.speed])).toEqual([true, true, 0.95]);
  await expect(chorus).toBeFocused();
  await page.keyboard.press('t');
  await expect.poll(() => app(page, (a) => !!a.trainer)).toBe(true);
  expect(thrown).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

  test('the demo button uncovers the score, and the tips are there in words that fit a phone', async ({ page }) => {
    await songs.start(page);
    await ready(page);
    const library = page.locator('.library');
    await expect(library).toBeVisible();
    await expect(library.getByText('Or drop files')).toBeHidden();
    // The starter demo is already open behind the library: the button still has to do something.
    await library.getByRole('button', { name: 'Open a demo song' }).click();
    await expect(library).toHaveCount(0);
    await ready(page);
    await expect(hint(page)).toContainText('tap a part');
    await page.getByRole('button', { name: /^Pick Verse 1/ }).click();
    await expect(hint(page)).toContainText('press Loop, then play');
    await page.getByTitle(/^Toggle loop/).click();
    await expect(hint(page)).toContainText('⋮ menu');
    await expect(hint(page).locator('kbd')).toHaveCount(0);
    await page.getByRole('button', { name: 'Slower' }).click();
    await expect(hint(page)).toContainText('95 %');
  });

  test('a message with a button fits the screen', async ({ page }) => {
    await songs.start(page);
    await ready(page);
    await app(page, (a) =>
      a.notify('The built-in sounds are basic. Get fuller guitars and drums (31 MB, one time).', { label: 'Download', run: () => {} }),
    );
    const toast = (await page.locator('.toast').boundingBox())!;
    const button = page.locator('.toast button');
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(toast.x + toast.width);
    expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  });
});

test('Space before the sounds are in says so instead of playing silence', async ({ page }) => {
  let letGo = () => {};
  const held = new Promise<void>((r) => (letGo = r));
  await page.route(/sonivox\.sf2/, async (route) => {
    await held;
    await route.continue();
  });
  await songs.start(page);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect(page.getByText('The sounds are still loading')).toBeVisible();
  expect(await app(page, (a) => a.playing)).toBe(false);
  letGo();
  await ready(page);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
});

test('a new user loops a section at 70 % in a few clicks, and the hint goes for good', async ({ page }) => {
  await songs.start(page);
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
  await songs.reload(page);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await expect(hint(page)).toHaveCount(0);
});

test('Got it hides the hint for good', async ({ page }) => {
  await songs.start(page);
  await expect(hint(page)).toBeVisible({ timeout: 15_000 });
  await hint(page).getByRole('button', { name: 'Got it' }).click();
  await expect(hint(page)).toHaveCount(0);
  expect(await app(page, (a) => a.settings.display.practiceHint)).toBe(false);
});

test('the library starts with Open a demo song and Import a file, demos listed apart', async ({ page }) => {
  await songs.start(page);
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
  await songs.start(page);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  const library = page.locator('.library');
  await expect(library).toBeVisible();
  await expect(library.getByRole('button', { name: 'Open a demo song' })).toBeVisible();
  // Opening a song puts it away; it doesn't come back by itself.
  await library.locator('li', { hasText: 'Iron Gate Gallop' }).locator('.row').click();
  await expect(library).toHaveCount(0);
  await songs.reload(page);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await expect(library).toBeVisible(); // still no songs of their own: shown again at start
});
